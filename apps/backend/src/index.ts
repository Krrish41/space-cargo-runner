import 'dotenv/config';
import { createServer } from './app';
import { describeWithdrawals } from './lib/chain';
import { prisma } from './lib/prisma';

const { server, io } = createServer();
const PORT = parseInt(process.env.PORT || '3001', 10);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Server listening on port ${PORT}`);
  describeWithdrawals().then(console.log, () => console.error('Withdrawals do not work: GAME_SERVER_PRIVATE_KEY is not a valid key.'));
});

// Render sends SIGTERM on every deploy. Let running requests finish first.
const shutdown = () => {
  io.close(() => {
    prisma.$disconnect().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(0), 10_000).unref();
};
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
