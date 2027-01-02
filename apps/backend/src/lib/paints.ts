import { ethers } from 'ethers';
import { readReceipt, TOKEN_CONTRACT } from './chain';
import { lockPilot } from './players';
import type { UserWithShip } from './players';
import { prisma } from './prisma';

/**
 * Paints for the ship, paid in SCR. Same list as packages/shared/src/paints.ts (a test compares the two).
 * The amount of a payment alone says which paint it is for, so a price never changes, and a new
 * paint gets a price that was never used.
 */
export const PAINTS = [
  { id: 'steel', price: 100 },
  { id: 'aurora', price: 250 },
  { id: 'ember', price: 500 },
] as const;
export const BURN_ADDRESS = '0x000000000000000000000000000000000000dEaD';

const TRANSFER = ethers.id('Transfer(address,address,uint256)');
const HASH = /^0x[0-9a-f]{64}$/;
const PATIENT = { maxWait: 10_000, timeout: 15_000 };

const isAddress = (value: string, address: string) => value.toLowerCase() === address.toLowerCase();
const inTopic = (address: string) => ethers.zeroPadValue(address, 32).toLowerCase();
const paintFor = (amount: bigint) => PAINTS.find(({ price }) => ethers.parseEther(String(price)) === amount);

export const cleanHash = (value: unknown): string | null => {
  const hash = typeof value === 'string' ? value.toLowerCase() : '';
  return HASH.test(hash) ? hash : null;
};

export type Payment =
  | { state: 'waiting' }
  /** `other`: it can still be good, but for another pilot or wallet. */
  | { state: 'refused'; message: string; other?: boolean }
  | { state: 'paid'; paint: string; user: UserWithShip };

/** Asks the chain about a payment, and gives the paint to the pilot. The same payment counts once, however often it is sent. */
export async function takePayment(pilot: UserWithShip, hash: string): Promise<Payment> {
  const wallet = pilot.walletAddress;
  if (!wallet) return { state: 'refused', message: 'Link the wallet that paid first.', other: true };
  const receipt = await readReceipt(hash);
  if (!receipt) return { state: 'waiting' };
  if (receipt.status !== '0x1') return { state: 'refused', message: 'The payment failed on the chain. No SCR left your wallet.' };

  const burns = receipt.logs.filter(({ address, topics }) =>
    isAddress(address, TOKEN_CONTRACT) && topics[0] === TRANSFER && topics[2]?.toLowerCase() === inTopic(BURN_ADDRESS));
  if (burns.length === 0) return { state: 'refused', message: 'This transaction is not a payment for a paint.' };
  const own = burns.filter(({ topics }) => topics[1].toLowerCase() === inTopic(wallet));
  if (own.length === 0) return { state: 'refused', message: 'This payment came from another wallet than the one of your pilot.', other: true };
  const paint = own.map(({ data }) => paintFor(BigInt(data))).find(Boolean);
  if (!paint) return { state: 'refused', message: 'No paint has this price.' };

  return prisma.$transaction(async (tx): Promise<Payment> => {
    await lockPilot(tx, pilot.id);
    const used = await tx.paintPayment.findUnique({ where: { hash } });
    if (used && used.userId !== pilot.id) return { state: 'refused', message: 'This payment was used by another pilot.', other: true };
    const user = await tx.user.findUniqueOrThrow({ where: { id: pilot.id }, include: { ship: true } });
    if (used) return { state: 'paid', paint: used.paint, user };
    await tx.paintPayment.create({ data: { hash, userId: pilot.id, walletAddress: wallet, paint: paint.id } });
    const paints = [...new Set([...user.paints, paint.id])];
    return { state: 'paid', paint: paint.id, user: await tx.user.update({ where: { id: pilot.id }, data: { paints, paint: paint.id }, include: { ship: true } }) };
  }, PATIENT);
}

/**
 * Payments of this wallet that nobody has told the server about, for example because the page was closed
 * right after the press in the wallet. The node searches only a few hours of the chain at a time, so the
 * explorer is asked. It is only a hint: each payment is then checked on the chain like any other.
 */
async function findPayments(wallet: string): Promise<string[]> {
  const url = new URL('/api', process.env.EXPLORER_URL || 'https://explorer.securechain.ai');
  url.search = String(new URLSearchParams({
    module: 'account', action: 'tokentx', address: wallet, contractaddress: TOKEN_CONTRACT, sort: 'desc', page: '1', offset: '100',
  }));
  const answer = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const { result } = (await answer.json()) as { result?: unknown };
  const transfers = Array.isArray(result) ? (result as Record<string, unknown>[]) : [];
  return transfers.flatMap(({ hash, from, to, value }) => {
    const clean = cleanHash(hash);
    const fits = clean && isAddress(String(from), wallet) && isAddress(String(to), BURN_ADDRESS) && /^\d+$/.test(String(value)) && paintFor(BigInt(String(value)));
    return fits ? [clean] : [];
  });
}

/** Looks for forgotten payments and gives the pilot their paints. Returns the pilot as they are afterwards. */
export async function collectPayments(pilot: UserWithShip): Promise<UserWithShip> {
  if (!pilot.walletAddress || PAINTS.every(({ id }) => pilot.paints.includes(id))) return pilot;
  const found = await findPayments(pilot.walletAddress).catch((error) => {
    console.warn('The explorer did not answer:', String(error));
    return [];
  });
  if (found.length === 0) return pilot;
  const known = new Set((await prisma.paintPayment.findMany({ where: { hash: { in: found } }, select: { hash: true } })).map(({ hash }) => hash));
  let now = pilot;
  for (const hash of found.filter((one) => !known.has(one)).reverse()) {
    const payment = await takePayment(now, hash);
    if (payment.state === 'paid') now = payment.user;
  }
  return now;
}
