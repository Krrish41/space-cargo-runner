import { Router } from 'express';
import { asPilot } from '../lib/auth';
import { getGameConfig } from '../lib/config';
import { toOwnProfile } from '../lib/players';
import { prisma } from '../lib/prisma';

const router = Router();

router.post('/upgrade', asPilot('Upgrade failed', async (req, res, pilot) => {
  const { stat, level: from } = req.body;
  if (stat !== 'shield' && stat !== 'fuel') {
    res.status(400).json({ success: false, message: 'Invalid upgrade' });
    return;
  }
  const column = stat === 'shield' ? 'shieldLevel' : 'fuelLevel';
  const config = await getGameConfig();
  const baseCost = stat === 'shield' ? config.shieldUpgradeBaseCost : config.fuelUpgradeBaseCost;

  const bought = await prisma.$transaction(async (tx) => {
    // Two clicks at once wait for each other here, so the second one sees the new level and balance.
    await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${pilot.id} FOR UPDATE`;
    const { coins, ship } = await tx.user.findUniqueOrThrow({ where: { id: pilot.id }, include: { ship: true } });
    const level = ship?.[column] ?? 1;
    // The browser says which level it saw. If the ship is past it, this upgrade is already bought and only the answer got lost.
    if (Number.isInteger(from) && from < level) return true;
    if (coins < level * baseCost) return false;
    await tx.user.update({ where: { id: pilot.id }, data: { coins: { decrement: level * baseCost } } });
    await tx.ship.upsert({ where: { userId: pilot.id }, create: { userId: pilot.id, [column]: level + 1 }, update: { [column]: level + 1 } });
    return true;
  }, { maxWait: 10_000, timeout: 15_000 });
  if (!bought) {
    res.status(400).json({ success: false, message: 'Not enough credits' });
    return;
  }

  const updated = await prisma.user.findUniqueOrThrow({ where: { id: pilot.id }, include: { ship: true } });
  res.json({ success: true, user: toOwnProfile(updated) });
}));

export default router;
