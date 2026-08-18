import { TIME_CONTROLS } from '../../server/src/timeControls.js';
import { makeGameId } from '../../server/src/game.js';

export { GameRoom } from './game-room.js';

function corsOrigin(requestOrigin, allowed) {
  if (allowed === '*') return '*';
  const list = allowed.split(',').map((s) => s.trim());
  return list.includes(requestOrigin) ? requestOrigin : list[0];
}

function json(data, { status = 200, cors } = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors },
  });
}

/** Mint a game id, retrying on the (astronomically unlikely) chance of a collision. */
async function createGameWithRetry(env, payload) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = makeGameId();
    const stub = env.GAME_ROOM.getByName(id);
    const res = await stub.createGame(id, payload);
    if (res.ok || res.error !== 'Game already exists.') return res;
  }
  return { ok: false, error: 'Could not allocate a game id. Please try again.' };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get('Origin') || '';
    const allowed = env.CLIENT_ORIGIN || '*';
    const cors = {
      'Access-Control-Allow-Origin': corsOrigin(origin, allowed),
      'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type',
      Vary: 'Origin',
    };

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    if (url.pathname === '/api/health' && request.method === 'GET') {
      return json({ ok: true }, { cors });
    }

    if (url.pathname === '/api/time-controls' && request.method === 'GET') {
      return json({ timeControls: TIME_CONTROLS }, { cors });
    }

    if (url.pathname === '/api/games' && request.method === 'POST') {
      const payload = await request.json().catch(() => ({}));
      const res = await createGameWithRetry(env, payload);
      return json(res, { status: res.ok ? 200 : 400, cors });
    }

    const peekMatch = url.pathname.match(/^\/api\/games\/([a-z0-9]+)$/i);
    if (peekMatch && request.method === 'GET') {
      const stub = env.GAME_ROOM.getByName(peekMatch[1]);
      const res = await stub.peek();
      return json(res, { status: res.ok ? 200 : 404, cors });
    }

    // WebSocket upgrades aren't subject to CORS preflight, only the Upgrade check.
    const wsMatch = url.pathname.match(/^\/ws\/games\/([a-z0-9]+)$/i);
    if (wsMatch) {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Expected WebSocket', { status: 426, headers: cors });
      }
      const stub = env.GAME_ROOM.getByName(wsMatch[1]);
      return stub.fetch(request);
    }

    return json({ ok: false, error: 'Not found' }, { status: 404, cors });
  },
};
