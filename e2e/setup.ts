import { PrismaClient } from '@prisma/client';
import { E2E_DATABASE_URL } from '../scripts/test-env.mjs';

/**
 * Forgets what would use up the limits for this run: the withdrawals of earlier runs, because new ones
 * would wait for the admin, and the counted attempts, because every run has the same addresses.
 */
export default async function setup() {
  const prisma = new PrismaClient({ datasourceUrl: E2E_DATABASE_URL });
  await prisma.rewardClaim.deleteMany();
  await prisma.hitCount.deleteMany();
  await prisma.$disconnect();
}
