import { Router } from 'express';
import { asPilot } from '../lib/auth';
import { getGameConfig } from '../lib/config';
import { toOwnProfile } from '../lib/players';
import { prisma } from '../lib/prisma';

const router = Router();

router.post('/upgrade', asPilot('Upgrade failed', async (req, res, pilot) => {
  const { stat } = req.body;
  if ((stat !== 'shield' && stat !== 'fuel') || !pilot.ship) {
    res.status(400).json({ success: false, message: 'Invalid upgrade' });
    return;
  }
  const column = stat === 'shield' ? 'shieldLevel' : 'fuelLevel';
  const config = await getGameConfig();
  const level = pilot.ship[column];
  const cost = level * (stat === 'shield' ? config.shieldUpgradeBaseCost : config.fuelUpgradeBaseCost);

  // Both updates carry their condition, so two clicks at once cannot spend the same credits twice.
  const bought = await prisma.$transaction(async (tx) => {
    const paid = await tx.user.updateMany({ where: { id: pilot.id, coins: { gte: cost } }, data: { coins: { decrement: cost } } });
    if (paid.count === 0) return false;
    const raised = await tx.ship.updateMany({ where: { userId: pilot.id, [column]: level }, data: { [column]: { increment: 1 } } });
    if (raised.count === 0) throw new Error('Upgrade level changed during purchase');
    return true;
  });
  if (!bought) {
    res.status(400).json({ success: false, message: 'Not enough credits' });
    return;
  }

  const updated = await prisma.user.findUniqueOrThrow({ where: { id: pilot.id }, include: { ship: true } });
  res.json({ success: true, user: toOwnProfile(updated) });
}));

export default router;
