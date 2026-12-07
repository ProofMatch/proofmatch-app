// Local server. On Vercel, api/index.js exports the same handler.
import { createServer } from 'node:http';
import { handlerFromEnv } from './handler.js';

const PORT = Number(process.env.PORT || 3000);
createServer(handlerFromEnv()).listen(PORT, () => console.log(`ProofMatch on http://localhost:${PORT} contract=${process.env.PROOFMATCH_CONTRACT}`));
