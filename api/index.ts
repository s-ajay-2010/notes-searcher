// Vercel serverless entry. vercel.json rewrites /api/* here; the Hono app routes on the original path.
import { app } from '../server/app.js';

const handler = (req: Request) => app.fetch(req);

export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const PATCH = handler;
export const DELETE = handler;
