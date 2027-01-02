import type { Prisma, RewardClaim } from '@prisma/client';
import { ethers } from 'ethers';
import { Router } from 'express';
import { asPilot } from '../lib/auth';
import { readClaimNonce, TOKEN_CONTRACT } from '../lib/chain';
import { finishFirst, nodeLagsBehind, sameWallet, settle, openForOtherWallet } from '../lib/claims';
import { getGameConfig } from '../lib/config';
import type { GameConfigValues } from '../lib/config';
import { MAX_INT } from '../lib/players';
import { prisma } from '../lib/prisma';

/**
 * Withdrawals: credits become a signed claim, and the player uses it to mint tokens.
 *
 * A signature cannot be taken back, because the contract accepts it for as long as
 * its nonce is unused. So a claim is signed only once it is approved:
 *
 *   small amounts                 approved at once
 *   new pilots, large amounts     pending -> the admin approves (or rejects, credits come back)
 *
 * A pilot has one open claim at a time. While its signature is unused the same claim
 * is handed out again instead of taking more credits.
 */
const router = Router();

const DAY_MS = 24 * 60 * 60 * 1000;

const EIP712_TYPES = {
  Reward: [
    { name: 'player', type: 'address' },
    { name: 'amount', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
  ],
};

const unfinished = (userId: string): Prisma.RewardClaimWhereInput => ({ userId, claimed: false, status: { in: ['pending', 'approved'] } });

const openClaimOf = (tx: Prisma.TransactionClient, userId: string) =>
  tx.rewardClaim.findFirst({ where: unfinished(userId), orderBy: { createdAt: 'desc' } });

const tokensFor = (coins: number, { coinToTokenRate }: GameConfigValues) => ethers.parseEther(String(coins * coinToTokenRate)).toString();

/** Why the admin has to look at this withdrawal first, or '' if nobody has to. */
async function reasonForReview(tx: Prisma.TransactionClient, pilot: { id: string; reviewClaims: boolean; createdAt: Date }, amount: number, config: GameConfigValues) {
  if (pilot.reviewClaims) return 'Every withdrawal of this pilot is checked';
  // One good run could be handed in by any number of new pilots, so they do not get tokens at once.
  if (pilot.createdAt.getTime() > Date.now() - DAY_MS) return 'The pilot is less than a day old';
  // Withdrawals of different pilots wait for each other here. Otherwise each would miss the others in the sums below.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(34)`;
  // Claims with a note were checked by the admin, so they do not count here.
  const today = { status: 'approved', note: '', createdAt: { gte: new Date(Date.now() - DAY_MS) } };
  const sum = async (where: Prisma.RewardClaimWhereInput) => (await tx.rewardClaim.aggregate({ where, _sum: { amount: true } }))._sum.amount ?? 0;
  if ((await sum({ ...today, userId: pilot.id })) + amount > config.instantPayoutPilot) return 'Over the daily limit of one pilot';
  if ((await sum(today)) + amount > config.instantPayoutTotal) return 'Over the daily limit of all pilots';
  return '';
}

/** POST /api/rewards/sign { amount } -> a signed claim, or `review: true` if the admin has to approve it first. */
router.post('/sign', asPilot('Could not prepare the withdrawal. Try again.', async (req, res, pilot) => {
  const refuse = (status: number, message: string) => void res.status(status).json({ success: false, message });
  const { amount } = req.body;
  if (!Number.isSafeInteger(amount) || amount <= 0) return refuse(400, 'Missing or invalid amount');

  const serverKey = process.env.GAME_SERVER_PRIVATE_KEY;
  if (!serverKey) {
    console.error('GAME_SERVER_PRIVATE_KEY is not set');
    return refuse(503, 'Withdrawals are not available right now');
  }
  const config = await getGameConfig();
  if (config.maintenanceMode) return refuse(503, 'Withdrawals are paused for maintenance');
  if (pilot.banned) return refuse(403, 'This pilot is banned');
  const wallet = pilot.walletAddress;
  if (!wallet) return refuse(400, 'Link a wallet first');

  const elsewhere = await openForOtherWallet(pilot.id, wallet);
  if (elsewhere) return refuse(409, finishFirst(elsewhere));
  const nonce = await readClaimNonce(wallet);

  const sign = async (tokenAmount: string) => {
    const domain = {
      name: 'SpaceCargoToken',
      version: '1',
      chainId: parseInt(process.env.CHAIN_ID || '34', 10),
      verifyingContract: TOKEN_CONTRACT,
    };
    const signature = await new ethers.Wallet(serverKey).signTypedData(domain, EIP712_TYPES, { player: wallet, amount: tokenAmount, nonce });
    return { tokenAmount, signature };
  };

  const result = await prisma.$transaction(async (tx): Promise<string | { claim: RewardClaim; reissued: boolean }> => {
    // The row lock makes a second request wait here, then find the claim made by the first.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${pilot.id} FOR UPDATE`;
    if (await nodeLagsBehind(tx, wallet, nonce)) return 'The blockchain is still catching up. Try again in a minute.';
    const missing = await settle(tx, pilot.id, wallet, nonce);
    if (missing > 0) return `Your last withdrawal has to be finished first. You need ${missing} more credits for it.`;

    const open = await openClaimOf(tx, pilot.id);
    if (open) return { claim: open, reissued: true };
    if (amount < config.minClaimAmount) return `Minimum withdrawal is ${config.minClaimAmount} credits`;

    if (amount > MAX_INT) return 'Not enough credits';
    const paid = await tx.user.updateMany({ where: { id: pilot.id, coins: { gte: amount } }, data: { coins: { decrement: amount } } });
    if (paid.count === 0) return 'Not enough credits';
    const note = await reasonForReview(tx, pilot, amount, config);
    const claim = await tx.rewardClaim.create({
      data: { userId: pilot.id, walletAddress: wallet, amount, tokenAmount: tokensFor(amount, config), nonce, signature: '', note, status: note ? 'pending' : 'approved' },
    });
    return { claim, reissued: false };
  }, { maxWait: 10_000, timeout: 15_000 });
  if (typeof result === 'string') return refuse(400, result);

  const { claim, reissued } = result;
  const { coins: remainingCoins } = await prisma.user.findUniqueOrThrow({ where: { id: pilot.id }, select: { coins: true } });
  if (claim.status === 'pending') {
    res.json({ success: true, review: true, amount: claim.amount, remainingCoins, reissued });
    return;
  }

  // The signature leaves the server only if the claim is still approved at this moment, and not signed for another wallet.
  const signed = await sign(claim.tokenAmount || tokensFor(claim.amount, config));
  const released = await prisma.rewardClaim.updateMany({
    where: { id: claim.id, status: 'approved', claimed: false, OR: [{ signature: '' }, { walletAddress: sameWallet(wallet) }] },
    data: { tokenAmount: signed.tokenAmount, signature: signed.signature, contract: TOKEN_CONTRACT, signedAt: new Date(), nonce, walletAddress: wallet },
  });
  if (released.count === 0) return refuse(409, 'This withdrawal has just changed. Try again.');
  res.json({ success: true, review: false, amount: claim.amount, contract: TOKEN_CONTRACT, nonce, walletAddress: wallet, remainingCoins, reissued, ...signed });
}));

/** GET /api/rewards/open -> the withdrawal that is not finished yet and how many wait behind it, or null, and the credits: a rejected one gives them back. */
router.get('/open', asPilot('Failed to load the withdrawal', async (_req, res, pilot) => {
  let claim = await openClaimOf(prisma, pilot.id);
  if (claim?.signature && claim.contract === TOKEN_CONTRACT) {
    // Signed, so it may have been used in the meantime. If the node does not answer, show it as it is.
    const { id, walletAddress, nonce } = claim;
    const next = await readClaimNonce(walletAddress).catch(() => nonce);
    if (next > nonce) {
      await prisma.rewardClaim.update({ where: { id }, data: { claimed: true } });
      // Older ones can still be waiting, from before a new contract was deployed.
      claim = await openClaimOf(prisma, pilot.id);
    }
  }
  res.json({
    success: true,
    coins: pilot.coins,
    claim: claim && {
      amount: claim.amount,
      tokenAmount: claim.tokenAmount || tokensFor(claim.amount, await getGameConfig()),
      status: claim.status,
      createdAt: claim.createdAt,
      more: (await prisma.rewardClaim.count({ where: unfinished(pilot.id) })) - 1,
    },
  });
}));

export default router;
