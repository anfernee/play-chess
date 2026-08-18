import { store } from './store.js';
import { findTimeControl, TIME_CONTROLS } from './timeControls.js';

const TICK_MS = 250;

function room(gameId) {
  return `game:${gameId}`;
}

function sanitizeName(name, fallback) {
  const clean = String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 24);
  return clean || fallback;
}

export function attachSocket(io) {
  const broadcast = (game) => {
    io.to(room(game.id)).emit('game:state', game.snapshot());
    // Seats can move (a rematch swaps colours), so each player is told which
    // side they are on privately, alongside the shared snapshot.
    for (const color of ['w', 'b']) {
      const sid = game.seats[color]?.socketId;
      if (sid) io.to(sid).emit('game:you', { color });
    }
  };

  const system = (game, text) => {
    const message = game.addChat({ from: 'System', color: 'system', text });
    io.to(room(game.id)).emit('chat:message', message);
  };

  // Single loop that flags any game whose clock has run out.
  const ticker = setInterval(() => {
    for (const game of store.games.values()) {
      if (game.status !== 'active') continue;
      const flagged = game.checkFlag();
      if (flagged) {
        system(game, game.result.label);
        broadcast(game);
      }
    }
  }, TICK_MS);
  ticker.unref?.();

  const sweeper = setInterval(() => store.sweep(), 10 * 60 * 1000);
  sweeper.unref?.();

  io.on('connection', (socket) => {
    socket.data.gameId = null;
    socket.data.playerToken = null; // null => spectator

    const currentGame = () => (socket.data.gameId ? store.get(socket.data.gameId) : null);

    // Colour is always derived from the seat token, never cached on the socket:
    // a rematch swaps seats and a cached colour would go stale.
    const colorIn = (game) => game?.findSeatByToken(socket.data.playerToken) ?? null;

    /** @returns {[game, color] | null} */
    const requirePlayer = (cb) => {
      const game = currentGame();
      if (!game) {
        cb?.({ ok: false, error: 'You are not in a game.' });
        return null;
      }
      const color = colorIn(game);
      if (!color) {
        cb?.({ ok: false, error: 'Spectators cannot do that.' });
        return null;
      }
      return [game, color];
    };

    // ------------------------------------------------------------- create ---

    socket.on('game:create', (payload = {}, cb) => {
      const tc = findTimeControl(payload.timeControlId);
      if (!tc) {
        cb?.({ ok: false, error: 'Unknown time control.' });
        return;
      }
      const pref = ['white', 'black', 'random'].includes(payload.colorPref) ? payload.colorPref : 'random';
      const hostColor = pref === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : pref === 'white' ? 'w' : 'b';
      const hostName = sanitizeName(payload.name, hostColor === 'w' ? 'White' : 'Black');

      const game = store.create({ timeControl: tc, hostColor, hostName });
      const token = game.seatPlayer(hostColor, { name: hostName });

      cb?.({ ok: true, gameId: game.id, color: hostColor, playerToken: token });
    });

    // --------------------------------------------------------------- peek ---

    socket.on('game:peek', ({ gameId } = {}, cb) => {
      const game = store.get(gameId);
      if (!game) {
        cb?.({ ok: false, error: 'Game not found. It may have expired.' });
        return;
      }
      cb?.({
        ok: true,
        info: {
          id: game.id,
          timeControl: game.timeControl,
          status: game.status,
          openSeats: game.openSeats(),
          players: game.snapshot().players,
          spectators: game.spectators.size,
        },
      });
    });

    // --------------------------------------------------------------- join ---

    socket.on('game:join', (payload = {}, cb) => {
      const game = store.get(payload.gameId);
      if (!game) {
        cb?.({ ok: false, error: 'Game not found. It may have expired.' });
        return;
      }

      // Leave any previous game first.
      if (socket.data.gameId && socket.data.gameId !== game.id) leaveCurrent();

      const existingColor = game.findSeatByToken(payload.playerToken);
      let color = null;

      if (existingColor) {
        // Reconnecting player reclaims their seat.
        color = existingColor;
        game.seats[color].connected = true;
        game.seats[color].socketId = socket.id;
      } else if (payload.role === 'player') {
        const open = game.openSeats();
        if (open.length === 0) {
          cb?.({ ok: false, error: 'Both seats are taken. You can still watch.', seatsFull: true });
          return;
        }
        color = open[0];
        const token = game.seatPlayer(color, {
          name: sanitizeName(payload.name, color === 'w' ? 'White' : 'Black'),
        });
        payload.playerToken = token;
        game.seats[color].socketId = socket.id;
      }

      socket.data.gameId = game.id;
      socket.data.playerToken = color ? game.seats[color].token : null;
      socket.join(room(game.id));

      if (color === null) {
        game.spectators.set(socket.id, { name: sanitizeName(payload.name, 'Spectator') });
      }

      const started = game.maybeStart();

      cb?.({
        ok: true,
        color,
        playerToken: color ? game.seats[color].token : null,
        state: game.snapshot(),
      });

      if (color && !existingColor) {
        system(game, `${game.seats[color].name} joined as ${color === 'w' ? 'White' : 'Black'}.`);
      } else if (color && existingColor) {
        system(game, `${game.seats[color].name} reconnected.`);
      }
      if (started) system(game, 'Both players are here — game on.');
      broadcast(game);
    });

    // --------------------------------------------------------------- move ---

    socket.on('game:move', (payload = {}, cb) => {
      const found = requirePlayer(cb);
      if (!found) return;
      const [game, color] = found;
      const res = game.move(color, {
        from: payload.from,
        to: payload.to,
        promotion: payload.promotion,
      });
      if (!res.ok) {
        cb?.({ ok: false, error: res.error, state: game.snapshot() });
        // Re-sync the offender so their board snaps back.
        socket.emit('game:state', game.snapshot());
        return;
      }
      cb?.({ ok: true, san: res.move.san });
      if (game.status === 'over') system(game, game.result.label);
      broadcast(game);
    });

    // ------------------------------------------------------------ resign ---

    socket.on('game:resign', (_payload, cb) => {
      const found = requirePlayer(cb);
      if (!found) return;
      const [game, color] = found;
      if (!game.resign(color)) {
        cb?.({ ok: false, error: 'Nothing to resign.' });
        return;
      }
      cb?.({ ok: true });
      system(game, game.result.label);
      broadcast(game);
    });

    // -------------------------------------------------------------- draws ---

    socket.on('game:draw:offer', (_payload, cb) => {
      const found = requirePlayer(cb);
      if (!found) return;
      const [game, color] = found;
      const before = game.status;
      const name = game.seats[color].name;
      if (!game.offerDraw(color)) {
        cb?.({ ok: false, error: 'Cannot offer a draw right now.' });
        return;
      }
      cb?.({ ok: true });
      if (game.status === 'over' && before === 'active') system(game, 'Draw agreed.');
      else system(game, `${name} offers a draw.`);
      broadcast(game);
    });

    socket.on('game:draw:respond', ({ accept } = {}, cb) => {
      const found = requirePlayer(cb);
      if (!found) return;
      const [game, color] = found;
      if (!game.respondDraw(color, Boolean(accept))) {
        cb?.({ ok: false, error: 'No draw offer to respond to.' });
        return;
      }
      cb?.({ ok: true });
      system(game, accept ? 'Draw agreed.' : 'Draw offer declined.');
      broadcast(game);
    });

    // ------------------------------------------------------------ rematch ---

    socket.on('game:rematch:offer', (_payload, cb) => {
      const found = requirePlayer(cb);
      if (!found) return;
      const [game, color] = found;
      const name = game.seats[color]?.name || 'A player';
      if (!game.offerRematch(color)) {
        cb?.({ ok: false, error: 'Cannot offer a rematch right now.' });
        return;
      }
      cb?.({ ok: true });
      system(game, game.status === 'active' ? 'Rematch! Colours swapped.' : `${name} wants a rematch.`);
      broadcast(game);
    });

    socket.on('game:rematch:decline', (_payload, cb) => {
      const found = requirePlayer(cb);
      if (!found) return;
      const [game] = found;
      game.declineRematch();
      cb?.({ ok: true });
      system(game, 'Rematch declined.');
      broadcast(game);
    });

    // --------------------------------------------------------------- chat ---

    socket.on('chat:send', ({ text } = {}, cb) => {
      const game = currentGame();
      if (!game) {
        cb?.({ ok: false, error: 'You are not in a game.' });
        return;
      }
      const trimmed = String(text ?? '').trim();
      if (!trimmed) {
        cb?.({ ok: false, error: 'Empty message.' });
        return;
      }
      const color = colorIn(game);
      const from = color
        ? game.seats[color].name
        : game.spectators.get(socket.id)?.name || 'Spectator';
      const message = game.addChat({ from, color: color || 'spectator', text: trimmed });
      io.to(room(game.id)).emit('chat:message', message);
      cb?.({ ok: true });
    });

    // -------------------------------------------------------------- leave ---

    function leaveCurrent() {
      const game = currentGame();
      if (!game) {
        socket.data.gameId = null;
        socket.data.playerToken = null;
        return;
      }
      const color = colorIn(game);
      if (color && game.seats[color]?.socketId === socket.id) {
        game.seats[color].connected = false;
        game.seats[color].socketId = null;
        system(game, `${game.seats[color].name} disconnected.`);
      } else if (!color) {
        game.spectators.delete(socket.id);
      }
      socket.leave(room(game.id));
      game.touch();
      broadcast(game);
      socket.data.gameId = null;
      socket.data.playerToken = null;
    }

    socket.on('game:leave', (_payload, cb) => {
      leaveCurrent();
      cb?.({ ok: true });
    });

    socket.on('disconnect', () => leaveCurrent());
  });

  return () => {
    clearInterval(ticker);
    clearInterval(sweeper);
  };
}

export { TIME_CONTROLS };
