import { ethers } from 'ethers';

const MAX_AGE_MS = 10 * 60 * 1000;

/** Same text as walletLinkMessage in packages/shared/src/scoring.ts (a test compares the two). */
export function walletLinkMessage(address: string, publicId: string, issuedAt: number): string {
  return [
    'Space Cargo Runner: link this wallet to my pilot.',
    'This costs nothing and does not send a transaction.',
    '',
    `Wallet: ${address.toLowerCase()}`,
    `Pilot: ${publicId}`,
    `Issued: ${new Date(issuedAt).toISOString()}`,
  ].join('\n');
}

/** True only if `signature` was made by `address` for this pilot within the last ten minutes. */
export function provesWalletOwnership(
  address: string,
  publicId: string,
  issuedAt: unknown,
  signature: unknown,
  now = Date.now()
): boolean {
  if (typeof issuedAt !== 'number' || !Number.isFinite(issuedAt) || typeof signature !== 'string') return false;
  if (Math.abs(now - issuedAt) > MAX_AGE_MS) return false;
  try {
    const signer = ethers.verifyMessage(walletLinkMessage(address, publicId, issuedAt), signature);
    return signer.toLowerCase() === address.toLowerCase();
  } catch {
    return false;
  }
}
