// Local server. On Vercel, api/index.js exports the same handler.
import { createServer } from 'node:http';
import { handler, CONTRACT } from './handler.js';

const PORT = Number(process.env.PORT || 3000);
createServer(handler).listen(PORT, () => console.log(`ProofMatch on http://localhost:${PORT} contract=${CONTRACT}`));
