import cors from 'cors';
import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import { countInDatabase, rateLimit } from './lib/rateLimit';
import adminRouter from './routes/admin';
import { boardRouter } from './routes/board';
import paintsRouter from './routes/paints';
import { playersRouter } from './routes/players';
import rewardsRouter from './routes/rewards';
import shipRouter from './routes/ship';

const MINUTE = 60_000;

export function createServer() {
  const app = express();
  const server = http.createServer(app);
  // Render's proxy uses a connection again for up to 75 seconds. If the server closes it first, that request fails with a 502.
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;
  const io = new Server(server, {
    cors: { origin: '*', methods: ['GET', 'POST'] },
    // Browsers only listen here, so nothing large has a reason to arrive.
    maxHttpBufferSize: 10_000,
  });

  // Render and Vercel put one proxy in front of the app; without this every visitor shares one IP.
  app.set('trust proxy', 1);
  app.disable('x-powered-by');
  app.use(cors({ maxAge: 86_400 }));
  // Only the steering log of a long run is larger than a few hundred bytes.
  app.use('/api/user/sync', express.json({ limit: '300kb' }));
  app.use(express.json({ limit: '20kb' }));

  app.get('/api/health', (_req, res) => {
    // Render and Vercel each set one of these. It shows which commit is live.
    const commit = process.env.RENDER_GIT_COMMIT ?? process.env.VERCEL_GIT_COMMIT_SHA;
    res.json({ ok: true, commit: commit?.slice(0, 7) });
  });

  app.use('/api/admin/login', rateLimit({ max: 10, windowMs: 15 * MINUTE }, countInDatabase('login', 15 * MINUTE)));
  app.use('/api/admin', adminRouter);

  // Counted apart, so reading the leaderboard never stops anybody from saving a run.
  const boardLimit = rateLimit({ max: 120, windowMs: MINUTE });
  for (const path of ['/api/config', '/api/leaderboard', '/api/feed']) app.use(path, boardLimit);
  app.use('/api', boardRouter);

  const playerLimit = rateLimit({ max: 120, windowMs: MINUTE });
  app.use('/api', playerLimit, playersRouter(io));
  app.use('/api/ship', shipRouter);
  app.use('/api/rewards', rewardsRouter);
  app.use('/api/paints', paintsRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ success: false, message: 'Not found' });
  });

  // Broken JSON and other body errors end here instead of printing a stack trace to the caller.
  app.use((error: { status?: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = error.status && error.status < 500 ? error.status : 500;
    if (status === 500) console.error('Request failed:', error);
    res.status(status).json({ success: false, message: status === 500 ? 'Server error' : 'Invalid request' });
  });

  return { app, server, io };
}
