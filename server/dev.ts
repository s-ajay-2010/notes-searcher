import { serve } from '@hono/node-server';
import { app } from './app.js';
import { databaseConfig, getDb } from './db.js';

const port = Number(process.env.API_PORT ?? 8787);
await getDb(); // create schema + seed before the first request
serve({ fetch: app.fetch, port, hostname: '127.0.0.1' }, () => {
  console.log(`API on http://localhost:${port}/api  (database: ${databaseConfig().url})`);
});
