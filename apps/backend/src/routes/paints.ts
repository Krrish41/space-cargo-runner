import { Router } from 'express';
import { asPilot } from '../lib/auth';
import { cleanHash, collectPayments, takePayment } from '../lib/paints';
import { toOwnProfile } from '../lib/players';
import { prisma } from '../lib/prisma';

/** Paints that only SCR can buy. The player pays on the chain, and the server looks there. */
const router = Router();

/** POST /api/paints/find -> the pilot, with the paints of payments that the server had not heard of. */
router.post('/find', asPilot('Could not look for payments', async (_req, res, pilot) => {
  res.json({ success: true, user: toOwnProfile(await collectPayments(pilot)) });
}));

/** POST /api/paints/pay { hash } -> the pilot with the paint, or `waiting` while the network has not confirmed it. */
router.post('/pay', asPilot('Could not check the payment', async (req, res, pilot) => {
  const hash = cleanHash(req.body.hash);
  if (!hash) {
    res.status(400).json({ success: false, message: 'This is not a transaction.' });
    return;
  }
  const payment = await takePayment(pilot, hash);
  if (payment.state === 'waiting') res.json({ success: true, waiting: true });
  else if (payment.state === 'refused') res.status(payment.other ? 409 : 400).json({ success: false, message: payment.message });
  else res.json({ success: true, paint: payment.paint, user: toOwnProfile(payment.user) });
}));

/** POST /api/paints/wear { paint } -> puts a bought paint on the ship. An empty one takes it off. */
router.post('/wear', asPilot('Could not change the paint', async (req, res, pilot) => {
  const { paint } = req.body;
  if (typeof paint !== 'string' || (paint !== '' && !pilot.paints.includes(paint))) {
    res.status(400).json({ success: false, message: 'This paint is not yours yet.' });
    return;
  }
  const user = await prisma.user.update({ where: { id: pilot.id }, data: { paint }, include: { ship: true } });
  res.json({ success: true, user: toOwnProfile(user) });
}));

export default router;
