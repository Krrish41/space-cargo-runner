import { ethers } from 'ethers';
import { Router } from 'express';
import { readClaimNonce } from '../lib/chain';
import { getGameConfig } from '../lib/config';
import { isUuid } from '../lib/players';
import { prisma } from '../lib/prisma';

const router = Router();

const EIP712_TYPES = {
  Reward: [
    { name: 'player', type: 'address' },
    { name: 'amount', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
  ],
};

/**
 * POST /api/rewards/sign { userId, amount }
 *
 * Takes the credits and returns a signature the player uses to mint tokens. The
 * contract accepts one signature per nonce, so while a claim is unused the same
 * claim is returned again instead of taking more credits.
 */
router.post('/sign', async (req, res) => {
  const { userId, amount } = req.body;
  if (!isUuid(userId) || !Number.isSafeInteger(amount) || amount <= 0) {
    res.status(400).json({ error: 'Missing or invalid userId or amount' });
    return;
  }

  const serverKey = process.env.GAME_SERVER_PRIVATE_KEY;
  const contractAddress = process.env.TOKEN_CONTRACT_ADDRESS;
  if (!serverKey || !contractAddress) {
    console.error('GAME_SERVER_PRIVATE_KEY or TOKEN_CONTRACT_ADDRESS is not set');
    res.status(503).json({ error: 'Withdrawals are not available right now' });
    return;
  }

  try {
    const config = await getGameConfig();
    if (config.maintenanceMode) {
      res.status(503).json({ error: 'Withdrawals are paused for maintenance' });
      return;
    }

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) {
      res.status(404).json({ error: 'Pilot not found' });
      return;
    }
    if (user.banned) {
      res.status(403).json({ error: 'This pilot is banned' });
      return;
    }
    const wallet = user.walletAddress;
    if (!wallet) {
      res.status(400).json({ error: 'Link a wallet first' });
      return;
    }

    const nonce = await readClaimNonce(wallet);

    // Claims with a lower nonce than the contract's have been used.
    await prisma.rewardClaim.updateMany({
      where: { walletAddress: wallet, nonce: { lt: nonce }, status: { not: 'rejected' }, claimed: false },
      data: { claimed: true },
    });

    const openClaim = {
      where: { userId, walletAddress: wallet, nonce, claimed: false, status: 'approved', signature: { not: '' } },
      orderBy: { createdAt: 'desc' as const },
    };
    const open = await prisma.rewardClaim.findFirst(openClaim);
    const respond = (claim: { amount: number; tokenAmount: string; signature: string; reissued: boolean; coins: number }) =>
      res.json({
        success: true,
        amount: claim.amount,
        tokenAmount: claim.tokenAmount,
        nonce,
        signature: claim.signature,
        walletAddress: wallet,
        remainingCoins: claim.coins,
        reissued: claim.reissued,
      });

    const sign = async (coins: number) => {
      const tokenAmount = ethers.parseEther(String(coins * config.coinToTokenRate));
      const domain = {
        name: 'SpaceCargoToken',
        version: '1',
        chainId: parseInt(process.env.CHAIN_ID || '34', 10),
        verifyingContract: contractAddress,
      };
      const signature = await new ethers.Wallet(serverKey).signTypedData(domain, EIP712_TYPES, { player: wallet, amount: tokenAmount, nonce });
      return { tokenAmount: tokenAmount.toString(), signature };
    };

    if (open) {
      respond({ amount: open.amount, coins: user.coins, reissued: true, ...(await sign(open.amount)) });
      return;
    }

    if (amount < config.minClaimAmount) {
      res.status(400).json({ error: `Minimum withdrawal is ${config.minClaimAmount} credits` });
      return;
    }

    // Sign first: if signing fails, no credits have been taken.
    const signed = await sign(amount);
    const result = await prisma.$transaction(async (tx) => {
      // The row lock makes a second request wait here, then find the claim made by the first.
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
      if (await tx.rewardClaim.findFirst(openClaim)) return 'exists' as const;
      const paid = await tx.user.updateMany({ where: { id: userId, coins: { gte: amount } }, data: { coins: { decrement: amount } } });
      if (paid.count === 0) return 'poor' as const;
      await tx.rewardClaim.create({ data: { userId, walletAddress: wallet, amount, nonce, signature: signed.signature } });
      return 'paid' as const;
    });
    if (result === 'poor') {
      res.status(400).json({ error: 'Not enough credits', available: user.coins });
      return;
    }
    if (result === 'exists') {
      res.status(409).json({ error: 'A withdrawal is already being prepared. Try again in a moment.' });
      return;
    }
    respond({ amount, coins: user.coins - amount, reissued: false, ...signed });
  } catch (error) {
    console.error('Reward signing error:', error);
    res.status(500).json({ error: 'Could not prepare the withdrawal. No credits were taken.' });
  }
});

/** The caller's last claims. */
router.get('/history/:userId', async (req, res) => {
  if (!isUuid(req.params.userId)) {
    res.status(400).json({ error: 'Invalid userId' });
    return;
  }
  try {
    const claims = await prisma.rewardClaim.findMany({
      where: { userId: req.params.userId },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: { id: true, amount: true, status: true, claimed: true, createdAt: true },
    });
    res.json({ claims });
  } catch (error) {
    console.error('Claim history error:', error);
    res.status(500).json({ error: 'Failed to fetch claim history' });
  }
});

export default router;
