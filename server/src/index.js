import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import fs from 'node:fs';

import express from 'express';
import cors from 'cors';
import { Server } from 'socket.io';

import { attachSocket } from './socket.js';
import { TIME_CONTROLS } from './timeControls.js';
import { store } from './store.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 3001);
const CLIENT_ORIGIN = process.env.CLIENT_ORIGIN || 'http://localhost:5173';

const app = express();
app.use(cors({ origin: CLIENT_ORIGIN === '*' ? true : CLIENT_ORIGIN.split(',') }));
app.use(express.json());

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, games: store.size, uptime: process.uptime() });
});

app.get('/api/time-controls', (_req, res) => {
  res.json({ timeControls: TIME_CONTROLS });
});

app.get('/api/game/:id', (req, res) => {
  const game = store.get(req.params.id);
  if (!game) {
    res.status(404).json({ ok: false, error: 'Game not found.' });
    return;
  }
  res.json({ ok: true, state: game.snapshot() });
});

// In production the built client is served from the same origin as the socket.
const clientDist = path.resolve(__dirname, '../../client/dist');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get(/^\/(?!api\/|socket\.io\/).*/, (_req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: CLIENT_ORIGIN === '*' ? true : CLIENT_ORIGIN.split(','), methods: ['GET', 'POST'] },
});

attachSocket(io);

server.listen(PORT, () => {
  console.log(`[chess] server listening on http://localhost:${PORT}`);
  if (!fs.existsSync(clientDist)) {
    console.log(`[chess] dev mode — run the Vite client separately (expected at ${CLIENT_ORIGIN})`);
  }
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    console.log(`\n[chess] ${sig} received, shutting down`);
    io.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}
