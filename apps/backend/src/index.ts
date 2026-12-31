import 'dotenv/config';
import { createServer } from './app';
import { describeWithdrawals } from './lib/chain';
import { prisma } from './lib/prisma';
import { fillSeasons } from './lib/seasons';

const { server, io } = createServer();
const PORT = parseInt(process.env.PORT || '3001', 10);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Server listening on port ${PORT}`);
  void describeWithdrawals().then(({ message }) => console.log(message));
  // Players need not wait for it, and if it fails, the next start does it.
  fillSeasons().catch((error) => console.error('Could not fill the season board:', error));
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
