import { createServer } from '../src/app';

/** The entry for Vercel, which runs the whole server as one function (vercel.json). Everywhere else it is src/index.ts. */
const { server } = createServer();

export default server;
