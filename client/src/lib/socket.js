import { io } from 'socket.io-client';

// Same-origin by default. In dev, Vite proxies /socket.io to the Node server.
// Set VITE_SERVER_URL at build time to point at a separately hosted server.
const URL = import.meta.env.VITE_SERVER_URL || undefined;

export const socket = io(URL, {
  autoConnect: false,
  transports: ['websocket', 'polling'],
});

/** Promise wrapper around socket.io acknowledgements. */
export function emit(event, payload) {
  return new Promise((resolve) => {
    socket.timeout(8000).emit(event, payload, (err, res) => {
      if (err) resolve({ ok: false, error: 'Server did not respond. Check your connection.' });
      else resolve(res ?? { ok: false, error: 'Empty response.' });
    });
  });
}
