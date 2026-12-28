-- Manual migration for the admin panel, moderation, and tunable game config.
-- Safe to run once against the Neon Postgres database used by the backend.
-- Idempotent: uses IF NOT EXISTS / IF EXISTS guards where possible.
--
-- Apply with either:
--   psql "$DATABASE_URL" -f prisma/migrations/manual_admin_and_config.sql
-- or run the equivalent `npx prisma db push` after `prisma generate`
-- (db push will diff the schema.prisma automatically).

-- 1. User: role + banned flag, plus helpful indexes for leaderboard/analytics.
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "role" TEXT NOT NULL DEFAULT 'player';
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "banned" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "User_highScore_idx" ON "User" ("highScore");
CREATE INDEX IF NOT EXISTS "User_createdAt_idx" ON "User" ("createdAt");

-- 2. GameSession: indexes for weekly leaderboard + analytics queries.
CREATE INDEX IF NOT EXISTS "GameSession_userId_idx" ON "GameSession" ("userId");
CREATE INDEX IF NOT EXISTS "GameSession_createdAt_idx" ON "GameSession" ("createdAt");

-- The final score of a run. Runs saved before this column existed have 0.
ALTER TABLE "GameSession" ADD COLUMN IF NOT EXISTS "score" INTEGER NOT NULL DEFAULT 0;

-- 3. RewardClaim: moderation status.
ALTER TABLE "RewardClaim" ADD COLUMN IF NOT EXISTS "status" TEXT NOT NULL DEFAULT 'approved';
CREATE INDEX IF NOT EXISTS "RewardClaim_userId_idx" ON "RewardClaim" ("userId");
CREATE INDEX IF NOT EXISTS "RewardClaim_status_idx" ON "RewardClaim" ("status");

-- 4. GameConfig: singleton row of admin-tunable settings.
CREATE TABLE IF NOT EXISTS "GameConfig" (
  "id" TEXT PRIMARY KEY DEFAULT 'singleton',
  "shieldUpgradeBaseCost" INTEGER NOT NULL DEFAULT 150,
  "fuelUpgradeBaseCost" INTEGER NOT NULL DEFAULT 125,
  "minClaimAmount" INTEGER NOT NULL DEFAULT 100,
  "coinToTokenRate" INTEGER NOT NULL DEFAULT 1,
  "difficultySpeedScale" DOUBLE PRECISION NOT NULL DEFAULT 1,
  "difficultySpawnScale" DOUBLE PRECISION NOT NULL DEFAULT 1,
  "maintenanceMode" BOOLEAN NOT NULL DEFAULT false,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO "GameConfig" ("id", "updatedAt") VALUES ('singleton', CURRENT_TIMESTAMP) ON CONFLICT ("id") DO NOTHING;

-- 5. Keys, tickets, air time and reviewed withdrawals (December 2026).
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "airtimeSeconds" DOUBLE PRECISION NOT NULL DEFAULT 60;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "airtimeAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "reviewClaims" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "hadKey" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "GameSession" ADD COLUMN IF NOT EXISTS "seconds" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "RewardClaim" ADD COLUMN IF NOT EXISTS "note" TEXT NOT NULL DEFAULT '';
ALTER TABLE "RewardClaim" ADD COLUMN IF NOT EXISTS "tokenAmount" TEXT NOT NULL DEFAULT '';
ALTER TABLE "RewardClaim" ADD COLUMN IF NOT EXISTS "signedAt" TIMESTAMP(3);
ALTER TABLE "GameConfig" ADD COLUMN IF NOT EXISTS "instantPayoutPilot" INTEGER NOT NULL DEFAULT 1000;
ALTER TABLE "GameConfig" ADD COLUMN IF NOT EXISTS "instantPayoutTotal" INTEGER NOT NULL DEFAULT 10000;

CREATE TABLE IF NOT EXISTS "PilotKey" (
  "hash" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "PilotKey_userId_idx" ON "PilotKey" ("userId");

CREATE TABLE IF NOT EXISTS "RunTicket" (
  "id" TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "seed" INTEGER NOT NULL,
  "speedScale" DOUBLE PRECISION NOT NULL,
  "spawnScale" DOUBLE PRECISION NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "RunTicket_userId_createdAt_idx" ON "RunTicket" ("userId", "createdAt");
