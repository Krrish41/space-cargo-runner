import { PrismaClient } from '@prisma/client';
import { E2E_DATABASE_URL } from '../scripts/test-env.mjs';

/** Forgets the withdrawals of earlier runs. They would use up the daily limit of all pilots, and new ones would wait for the admin. */
export default async function setup() {
  const prisma = new PrismaClient({ datasourceUrl: E2E_DATABASE_URL });
  await prisma.rewardClaim.deleteMany();
  await prisma.$disconnect();
}
