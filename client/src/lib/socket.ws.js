// Cloudflare Worker / Durable Object transport. Implements the same minimal
// surface as ./socket.js's socket.io client (`socket.connected/.connect/.on/
// .off/.emit`, plus the promise-wrapping `emit()` ack helper) so
// useGameRoom.js and every UI component work unmodified against either.
//
// game:create / game:peek need no live connection, so they're plain fetch()
// calls. Every other event rides one WebSocket per game room, opened lazily
// the first time game:join is called (mirrors the client's actual call
// order: peek always precedes join, and game:create happens before any
// gameId/room exists at all).

const RAW_URL = import.meta.env.VITE_SERVER_URL || window.location.origin;
const HTTP_ORIGIN = RAW_URL.replace(/\/$/, '');
const WS_ORIGIN = HTTP_ORIGIN.replace(/^http/, 'ws');
const ACK_TIMEOUT_MS = 8000;
const NETWORK_ERROR = { ok: false, error: 'Server did not respond. Check your connection.' };

const listeners = new Map(); // event -> Set<fn>
const pending = new Map(); // id -> resolve fn

let currentWs = null; // the active per-game WebSocket, once joined
let wsGameId = null;
let nextId = 1;

function on(event, cb) {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event).add(cb);
}

function off(event, cb) {
  listeners.get(event)?.delete(cb);
}

function fire(event, data) {
  listeners.get(event)?.forEach((cb) => cb(data));
}

function onMessage(ev) {
  let msg;
  try {
    msg = JSON.parse(ev.data);
  } catch {
    return;
  }
  if (msg.id) {
    const resolve = pending.get(msg.id);
    if (resolve) {
      pending.delete(msg.id);
      resolve(msg.data ?? { ok: false, error: 'Empty response.' });
    }
    return;
  }
  if (msg.event) fire(msg.event, msg.data);
}

function openWs(gameId) {
  if (currentWs && wsGameId === gameId && currentWs.readyState === WebSocket.OPEN) {
    return Promise.resolve(currentWs);
  }
  if (currentWs) {
    try {
      currentWs.close();
    } catch {
      /* already closed */
    }
    currentWs = null;
  }
  wsGameId = gameId;

  return new Promise((resolve, reject) => {
    const socket = new WebSocket(`${WS_ORIGIN}/ws/games/${gameId}`);
    let settled = false;

    socket.addEventListener('open', () => {
      currentWs = socket;
      settled = true;
      resolve(socket);
    });
    socket.addEventListener('message', onMessage);
    socket.addEventListener('close', () => {
      if (currentWs === socket) {
        currentWs = null;
        fire('disconnect');
      }
      if (!settled) {
        settled = true;
        reject(new Error('WebSocket failed to open'));
      }
    });
    socket.addEventListener('error', () => {
      /* the close event that follows handles cleanup/rejection */
    });
  });
}

function sendAndWait(event, payload, timeoutMs = ACK_TIMEOUT_MS) {
  return new Promise((resolve) => {
    if (!currentWs || currentWs.readyState !== WebSocket.OPEN) {
      resolve(NETWORK_ERROR);
      return;
    }
    const id = String(nextId++);
    const timer = setTimeout(() => {
      pending.delete(id);
      resolve(NETWORK_ERROR);
    }, timeoutMs);
    pending.set(id, (data) => {
      clearTimeout(timer);
      resolve(data);
    });
    currentWs.send(JSON.stringify({ id, event, data: payload }));
  });
}

async function httpRequest(method, path, body) {
  try {
    const res = await fetch(HTTP_ORIGIN + path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => null);
    return data ?? { ok: false, error: 'Empty response.' };
  } catch {
    return NETWORK_ERROR;
  }
}

async function joinAndSend(payload) {
  try {
    await openWs(payload.gameId);
  } catch {
    return NETWORK_ERROR;
  }
  return sendAndWait('game:join', payload);
}

export const socket = {
  get connected() {
    return !currentWs || currentWs.readyState === WebSocket.OPEN;
  },
  connect() {
    // No-op: there's nothing to eagerly connect to before a gameId is
    // known. The real WebSocket opens lazily on the first game:join.
    queueMicrotask(() => fire('connect'));
  },
  on,
  off,
  emit(event, payload) {
    // Fire-and-forget, only used for game:leave. Silently no-ops if no
    // socket is open yet — nothing to leave.
    if (currentWs && currentWs.readyState === WebSocket.OPEN) {
      currentWs.send(JSON.stringify({ event, data: payload }));
    }
  },
};

export function emit(event, payload) {
  if (event === 'game:create') return httpRequest('POST', '/api/games', payload);
  if (event === 'game:peek') return httpRequest('GET', `/api/games/${payload.gameId}`);
  if (event === 'game:join') return joinAndSend(payload);
  return sendAndWait(event, payload);
}
