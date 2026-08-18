import { io } from 'socket.io-client';

import * as wsTransport from './socket.ws.js';

// Same-origin by default. In dev, Vite proxies /socket.io to the Node server.
// Set VITE_SERVER_URL at build time to point at a separately hosted server.
const URL = import.meta.env.VITE_SERVER_URL || undefined;
// Set VITE_TRANSPORT=ws to talk to the Cloudflare Worker/Durable Object
// backend (worker/) instead of the socket.io server. Default preserves the
// exact original behavior.
const USE_WS = import.meta.env.VITE_TRANSPORT === 'ws';

const socketio = io(URL, {
  autoConnect: false,
  transports: ['websocket', 'polling'],
});

export const socket = USE_WS ? wsTransport.socket : socketio;

/** Promise wrapper around the active transport's acknowledgements. */
export function emit(event, payload) {
  if (USE_WS) return wsTransport.emit(event, payload);
  return new Promise((resolve) => {
    socketio.timeout(8000).emit(event, payload, (err, res) => {
      if (err) resolve({ ok: false, error: 'Server did not respond. Check your connection.' });
      else resolve(res ?? { ok: false, error: 'Empty response.' });
    });
  });
}
