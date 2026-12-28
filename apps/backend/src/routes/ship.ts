import { Router } from 'express';
import { getGameConfig } from '../lib/config';
import { isUuid, toOwnProfile } from '../lib/players';
import { prisma } from '../lib/prisma';

const router = Router();

router.post('/upgrade', async (req, res) => {
  const { userId, stat } = req.body;
  if (!isUuid(userId) || (stat !== 'shield' && stat !== 'fuel')) {
    res.status(400).json({ success: false, message: 'Invalid pilot or upgrade' });
    return;
  }
  const column = stat === 'shield' ? 'shieldLevel' : 'fuelLevel';

  try {
    const config = await getGameConfig();
    const baseCost = stat === 'shield' ? config.shieldUpgradeBaseCost : config.fuelUpgradeBaseCost;

    const user = await prisma.user.findUnique({ where: { id: userId }, include: { ship: true } });
    if (!user?.ship) {
      res.status(404).json({ success: false, message: 'Pilot not found' });
      return;
    }
    const level = user.ship[column];
    const cost = level * baseCost;

    // Both updates carry their condition, so two clicks at once cannot spend the same credits twice.
    const bought = await prisma.$transaction(async (tx) => {
      const paid = await tx.user.updateMany({ where: { id: userId, coins: { gte: cost } }, data: { coins: { decrement: cost } } });
      if (paid.count === 0) return false;
      const raised = await tx.ship.updateMany({ where: { userId, [column]: level }, data: { [column]: { increment: 1 } } });
      if (raised.count === 0) throw new Error('Upgrade level changed during purchase');
      return true;
    });
    if (!bought) {
      res.status(400).json({ success: false, message: 'Not enough credits' });
      return;
    }

    const updated = await prisma.user.findUniqueOrThrow({ where: { id: userId }, include: { ship: true } });
    res.json({ success: true, user: toOwnProfile(updated) });
  } catch (error) {
    console.error('Upgrade error:', error);
    res.status(500).json({ success: false, message: 'Upgrade failed' });
  }
});

export default router;
