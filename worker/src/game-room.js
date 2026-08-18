import { DurableObject } from 'cloudflare:workers';

import { Game } from '../../server/src/game.js';
import { findTimeControl } from '../../server/src/timeControls.js';

const STORAGE_KEY = 'game';
const IDLE_MS = 3 * 60 * 60 * 1000; // matches server/src/store.js's sweep threshold

function sanitizeName(name, fallback) {
  const clean = String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 24);
  return clean || fallback;
}

/** Everything mutable on `Game` that isn't derivable from the PGN. */
function serializeGame(game) {
  return {
    id: game.id,
    timeControl: game.timeControl,
    status: game.status,
    result: game.result,
    createdAt: game.createdAt,
    lastActivityAt: game.lastActivityAt,
    clocks: game.clocks,
    turnStartedAt: game.turnStartedAt,
    seats: game.seats,
    chat: game.chat,
    drawOffer: game.drawOffer,
    rematchOffer: game.rematchOffer,
    gameNumber: game.gameNumber,
    hostColor: game.hostColor,
    hostName: game.hostName,
    pgn: game.chess.pgn(),
  };
}

function deserializeGame(data) {
  const game = new Game({
    id: data.id,
    timeControl: data.timeControl,
    hostColor: data.hostColor,
    hostName: data.hostName,
  });
  if (data.pgn) game.chess.loadPgn(data.pgn);
  Object.assign(game, {
    status: data.status,
    result: data.result,
    createdAt: data.createdAt,
    lastActivityAt: data.lastActivityAt,
    clocks: data.clocks,
    turnStartedAt: data.turnStartedAt,
    seats: data.seats,
    chat: data.chat,
    drawOffer: data.drawOffer,
    rematchOffer: data.rematchOffer,
    gameNumber: data.gameNumber,
  });
  return game;
}

/**
 * One game room. A single DO instance (looked up by gameId) owns one `Game`,
 * every socket connected to it, and the clock/idle alarm. Mirrors
 * server/src/socket.js's event handlers one-for-one, over hibernatable
 * WebSockets instead of socket.io rooms.
 */
export class GameRoom extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.ctx = ctx;
    this.env = env;
    this.game = null;
    this.sessions = new Map(); // ws -> { token: string|null }  (null token => spectator)
    this.colorSockets = { w: null, b: null }; // current live socket per seat

    ctx.blockConcurrencyWhile(async () => {
      const stored = await ctx.storage.get(STORAGE_KEY);
      if (stored) this.game = deserializeGame(stored);

      // Hibernation preserves the sockets but not this class's fields, so
      // rebuild session bookkeeping from whatever survived.
      for (const ws of ctx.getWebSockets()) {
        const attachment = ws.deserializeAttachment() || {};
        this.sessions.set(ws, attachment);
        if (!this.game || !attachment.token) continue;
        const color = this.game.findSeatByToken(attachment.token);
        if (color) {
          this.game.seats[color].connected = true;
          this.colorSockets[color] = ws;
        }
      }
    });
  }

  // ------------------------------------------------------- RPC (Worker) ---

  async createGame(id, { timeControlId, colorPref, name } = {}) {
    if (this.game) return { ok: false, error: 'Game already exists.' };
    const tc = findTimeControl(timeControlId);
    if (!tc) return { ok: false, error: 'Unknown time control.' };
    const pref = ['white', 'black', 'random'].includes(colorPref) ? colorPref : 'random';
    const hostColor = pref === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : pref === 'white' ? 'w' : 'b';
    const hostName = sanitizeName(name, hostColor === 'w' ? 'White' : 'Black');

    this.game = new Game({ id, timeControl: tc, hostColor, hostName });
    const token = this.game.seatPlayer(hostColor, { name: hostName });
    await this.#persist();

    return { ok: true, gameId: id, color: hostColor, playerToken: token };
  }

  async peek() {
    if (!this.game) return { ok: false, error: 'Game not found. It may have expired.' };
    const snap = this.game.snapshot();
    return {
      ok: true,
      info: {
        id: this.game.id,
        timeControl: this.game.timeControl,
        status: this.game.status,
        openSeats: this.game.openSeats(),
        players: snap.players,
        spectators: this.game.spectators.size,
      },
    };
  }

  async fetch(request) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    this.sessions.set(server, {});
    return new Response(null, { status: 101, webSocket: client });
  }

  // ---------------------------------------------------- hibernation API ---

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const { id, event, data } = msg || {};
    const reply = (payload) => {
      if (id) ws.send(JSON.stringify({ id, data: payload }));
    };

    if (event === 'game:join') return this.#handleJoin(ws, data, reply);
    if (event === 'game:leave') return this.#handleLeave(ws);

    const session = this.sessions.get(ws) || {};
    switch (event) {
      case 'game:move':
        return this.#handleMove(ws, session, data, reply);
      case 'game:resign':
        return this.#handleResign(session, reply);
      case 'game:draw:offer':
        return this.#handleDrawOffer(session, reply);
      case 'game:draw:respond':
        return this.#handleDrawRespond(session, data, reply);
      case 'game:rematch:offer':
        return this.#handleRematchOffer(session, reply);
      case 'game:rematch:decline':
        return this.#handleRematchDecline(session, reply);
      case 'chat:send':
        return this.#handleChat(ws, session, data, reply);
      default:
        return reply({ ok: false, error: 'Unknown event.' });
    }
  }

  async webSocketClose(ws) {
    await this.#handleLeave(ws);
  }

  async webSocketError(ws) {
    await this.#handleLeave(ws);
  }

  async alarm() {
    if (!this.game) return;

    if (Date.now() >= this.game.lastActivityAt + IDLE_MS) {
      for (const ws of this.ctx.getWebSockets()) {
        try {
          ws.close(1000, 'Game expired');
        } catch {
          /* already closed */
        }
      }
      await this.ctx.storage.deleteAll();
      this.game = null;
      this.sessions.clear();
      this.colorSockets = { w: null, b: null };
      return;
    }

    if (this.game.checkFlag()) {
      this.#system(this.game.result.label);
      await this.#persist();
      this.#broadcastState();
    }
    await this.#rescheduleAlarm();
  }

  // ------------------------------------------------------------ actions ---

  async #handleJoin(ws, payload = {}, reply) {
    if (!this.game) {
      reply({ ok: false, error: 'Game not found. It may have expired.' });
      return;
    }
    const game = this.game;

    const existingColor = game.findSeatByToken(payload.playerToken);
    let color = null;
    let token = payload.playerToken || null;

    if (existingColor) {
      color = existingColor;
      game.seats[color].connected = true;
      this.colorSockets[color] = ws;
    } else if (payload.role === 'player') {
      const open = game.openSeats();
      if (open.length === 0) {
        reply({ ok: false, error: 'Both seats are taken. You can still watch.', seatsFull: true });
        return;
      }
      color = open[0];
      token = game.seatPlayer(color, {
        name: sanitizeName(payload.name, color === 'w' ? 'White' : 'Black'),
      });
      this.colorSockets[color] = ws;
    } else {
      game.spectators.set(ws, { name: sanitizeName(payload.name, 'Spectator') });
    }

    const attachment = { token: color ? token : null };
    this.sessions.set(ws, attachment);
    ws.serializeAttachment(attachment);

    const started = game.maybeStart();
    await this.#persist();
    await this.#rescheduleAlarm();

    reply({ ok: true, color, playerToken: color ? token : null, state: game.snapshot() });

    if (color && !existingColor) {
      this.#system(`${game.seats[color].name} joined as ${color === 'w' ? 'White' : 'Black'}.`);
    } else if (color && existingColor) {
      this.#system(`${game.seats[color].name} reconnected.`);
    }
    if (started) this.#system('Both players are here — game on.');
    this.#broadcastState();
  }

  async #handleLeave(ws) {
    const session = this.sessions.get(ws);
    this.sessions.delete(ws);
    if (!this.game) return;
    const game = this.game;
    const color = session?.token ? game.findSeatByToken(session.token) : null;

    if (color && this.colorSockets[color] === ws) {
      game.seats[color].connected = false;
      this.colorSockets[color] = null;
      this.#system(`${game.seats[color].name} disconnected.`);
    } else if (!color) {
      game.spectators.delete(ws);
    }
    game.touch();
    await this.#persist();
    this.#broadcastState();
  }

  #requirePlayer(session, reply) {
    if (!this.game) {
      reply({ ok: false, error: 'You are not in a game.' });
      return null;
    }
    const color = session?.token ? this.game.findSeatByToken(session.token) : null;
    if (!color) {
      reply({ ok: false, error: 'Spectators cannot do that.' });
      return null;
    }
    return [this.game, color];
  }

  async #handleMove(ws, session, payload = {}, reply) {
    const found = this.#requirePlayer(session, reply);
    if (!found) return;
    const [game, color] = found;
    const res = game.move(color, { from: payload.from, to: payload.to, promotion: payload.promotion });
    if (!res.ok) {
      reply({ ok: false, error: res.error, state: game.snapshot() });
      ws.send(JSON.stringify({ event: 'game:state', data: game.snapshot() }));
      return;
    }
    await this.#persist();
    await this.#rescheduleAlarm();
    reply({ ok: true, san: res.move.san });
    if (game.status === 'over') this.#system(game.result.label);
    this.#broadcastState();
  }

  async #handleResign(session, reply) {
    const found = this.#requirePlayer(session, reply);
    if (!found) return;
    const [game, color] = found;
    if (!game.resign(color)) {
      reply({ ok: false, error: 'Nothing to resign.' });
      return;
    }
    await this.#persist();
    await this.#rescheduleAlarm();
    reply({ ok: true });
    this.#system(game.result.label);
    this.#broadcastState();
  }

  async #handleDrawOffer(session, reply) {
    const found = this.#requirePlayer(session, reply);
    if (!found) return;
    const [game, color] = found;
    const before = game.status;
    const name = game.seats[color].name;
    if (!game.offerDraw(color)) {
      reply({ ok: false, error: 'Cannot offer a draw right now.' });
      return;
    }
    await this.#persist();
    await this.#rescheduleAlarm();
    reply({ ok: true });
    if (game.status === 'over' && before === 'active') this.#system('Draw agreed.');
    else this.#system(`${name} offers a draw.`);
    this.#broadcastState();
  }

  async #handleDrawRespond(session, payload = {}, reply) {
    const found = this.#requirePlayer(session, reply);
    if (!found) return;
    const [game, color] = found;
    if (!game.respondDraw(color, Boolean(payload.accept))) {
      reply({ ok: false, error: 'No draw offer to respond to.' });
      return;
    }
    await this.#persist();
    await this.#rescheduleAlarm();
    reply({ ok: true });
    this.#system(payload.accept ? 'Draw agreed.' : 'Draw offer declined.');
    this.#broadcastState();
  }

  async #handleRematchOffer(session, reply) {
    const found = this.#requirePlayer(session, reply);
    if (!found) return;
    const [game, color] = found;
    const name = game.seats[color]?.name || 'A player';
    if (!game.offerRematch(color)) {
      reply({ ok: false, error: 'Cannot offer a rematch right now.' });
      return;
    }
    await this.#persist();
    await this.#rescheduleAlarm();
    reply({ ok: true });
    this.#system(game.status === 'active' ? 'Rematch! Colours swapped.' : `${name} wants a rematch.`);
    this.#broadcastState();
  }

  async #handleRematchDecline(session, reply) {
    const found = this.#requirePlayer(session, reply);
    if (!found) return;
    const [game] = found;
    game.declineRematch();
    await this.#persist();
    reply({ ok: true });
    this.#system('Rematch declined.');
    this.#broadcastState();
  }

  async #handleChat(ws, session, payload = {}, reply) {
    if (!this.game) {
      reply({ ok: false, error: 'You are not in a game.' });
      return;
    }
    const trimmed = String(payload.text ?? '').trim();
    if (!trimmed) {
      reply({ ok: false, error: 'Empty message.' });
      return;
    }
    const color = session?.token ? this.game.findSeatByToken(session.token) : null;
    const from = color ? this.game.seats[color].name : this.game.spectators.get(ws)?.name || 'Spectator';
    const message = this.game.addChat({ from, color: color || 'spectator', text: trimmed });
    await this.#persist();
    this.#broadcast('chat:message', message);
    reply({ ok: true });
  }

  // -------------------------------------------------------------- infra ---

  async #persist() {
    if (!this.game) return;
    await this.ctx.storage.put(STORAGE_KEY, serializeGame(this.game));
  }

  async #rescheduleAlarm() {
    if (!this.game) {
      await this.ctx.storage.deleteAlarm();
      return;
    }
    const idleAt = this.game.lastActivityAt + IDLE_MS;
    if (this.game.status !== 'active') {
      await this.ctx.storage.setAlarm(idleAt);
      return;
    }
    const turn = this.game.chess.turn();
    if (this.game.clocks[turn] === null) {
      await this.ctx.storage.setAlarm(idleAt);
      return;
    }
    const flagAt = Date.now() + this.game.remaining(turn);
    await this.ctx.storage.setAlarm(Math.min(flagAt, idleAt));
  }

  #broadcast(event, data) {
    const msg = JSON.stringify({ event, data });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
      } catch {
        /* socket gone, will be cleaned up by webSocketClose */
      }
    }
  }

  #broadcastState() {
    this.#broadcast('game:state', this.game.snapshot());
    // Colour is never cached on a socket — told privately here since a
    // rematch swaps seats and a stale colour would be wrong.
    for (const color of ['w', 'b']) {
      const ws = this.colorSockets[color];
      if (!ws) continue;
      try {
        ws.send(JSON.stringify({ event: 'game:you', data: { color } }));
      } catch {
        /* socket gone, will be cleaned up by webSocketClose */
      }
    }
  }

  #system(text) {
    const message = this.game.addChat({ from: 'System', color: 'system', text });
    this.#broadcast('chat:message', message);
  }
}
