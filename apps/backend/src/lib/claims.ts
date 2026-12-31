import type { Prisma, RewardClaim } from '@prisma/client';
import { readClaimNonce, tokenContract } from './chain';
import { prisma } from './prisma';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Early rows have the address in small letters. */
export const sameWallet = (address: string) => ({ equals: address, mode: 'insensitive' }) as const;

/** Signed for the contract in use. After a new one is deployed, older signatures work nowhere, and their claims are signed again. */
export const signedForContract = () => ({ signature: { not: '' }, contract: tokenContract() });

/**
 * Brings the claims of this wallet in line with the contract. A nonce below the
 * contract's has been used.
 *
 * Until December 2026 the admin could reject a claim after it was signed. Its credits
 * went back, but the signature stayed good. If it was used after all, the credits are
 * taken again here. If it could still be used, it becomes the pilot's open claim again.
 * Returns the credits that are missing for that, or 0.
 */
export async function settle(tx: Prisma.TransactionClient, userId: string, wallet: string, nonce: number): Promise<number> {
  await tx.rewardClaim.updateMany({
    where: { walletAddress: sameWallet(wallet), nonce: { lt: nonce }, ...signedForContract(), status: 'approved', claimed: false },
    data: { claimed: true },
  });
  const refunded = await tx.rewardClaim.findMany({
    where: { walletAddress: sameWallet(wallet), nonce: { lte: nonce }, ...signedForContract(), status: 'rejected', claimed: false },
    orderBy: { createdAt: 'asc' },
  });
  for (const claim of refunded) {
    const sameNonce = await tx.rewardClaim.count({
      where: { walletAddress: sameWallet(wallet), nonce: claim.nonce, status: 'approved', OR: [{ signature: '' }, signedForContract()] },
    });
    if (sameNonce > 0) {
      // Another claim took this nonce, and only one of the two can ever be used.
      if (claim.nonce < nonce) await tx.rewardClaim.update({ where: { id: claim.id }, data: { claimed: true } });
      continue;
    }
    const { coins } = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { coins: true } });
    const used = claim.nonce < nonce;
    if (!used && coins < claim.amount) return claim.amount - coins;
    await tx.user.update({ where: { id: userId }, data: { coins: Math.max(0, coins - claim.amount) } });
    await tx.rewardClaim.update({ where: { id: claim.id }, data: { status: 'approved', claimed: used } });
  }
  return 0;
}

/**
 * A signature works only for the wallet it was made for, and cannot be taken back. So
 * the same credits must never be signed for a second wallet, and the admin's approval is
 * for one wallet only. Returns an unfinished withdrawal to another wallet than this one.
 */
export async function openForOtherWallet(userId: string, wallet: string): Promise<RewardClaim | null> {
  const where: Prisma.RewardClaimWhereInput = {
    userId,
    claimed: false,
    OR: [signedForContract(), { status: { in: ['pending', 'approved'] } }],
    NOT: { walletAddress: sameWallet(wallet) },
  };
  const claims = await prisma.rewardClaim.findMany({ where, select: { walletAddress: true }, distinct: ['walletAddress'] });
  if (claims.length === 0) return null;
  for (const { walletAddress } of claims) {
    const nonce = await readClaimNonce(walletAddress);
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${userId} FOR UPDATE`;
      await settle(tx, userId, walletAddress, nonce);
    });
  }
  return prisma.rewardClaim.findFirst({ where });
}

export const finishFirst = ({ amount, walletAddress }: RewardClaim) =>
  `Your withdrawal of ${amount} credits belongs to wallet ${walletAddress.slice(0, 6)}...${walletAddress.slice(-4)}. Finish it with that wallet first.`;

/**
 * Whether the node has not seen the latest claims of this wallet yet. Its nonce is then
 * too low, and a claim signed with it could never be used. Only looks one day back.
 */
export async function nodeLagsBehind(tx: Prisma.TransactionClient, wallet: string, nonce: number): Promise<boolean> {
  const yesterday = new Date(Date.now() - DAY_MS);
  const newer = await tx.rewardClaim.count({
    where: {
      walletAddress: sameWallet(wallet),
      ...signedForContract(),
      AND: [
        { OR: [{ createdAt: { gte: yesterday } }, { signedAt: { gte: yesterday } }] },
        { OR: [{ claimed: true, nonce: { gte: nonce } }, { claimed: false, nonce: { gt: nonce } }] },
      ],
    },
  });
  return newer > 0;
}
