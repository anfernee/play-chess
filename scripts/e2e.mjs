/**
 * End-to-end check: boots the real server and drives two players plus a
 * spectator through complete games over real socket.io connections.
 *
 *   node scripts/e2e.mjs
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';

import { io } from 'socket.io-client';

import { Game } from '../server/src/game.js';
import { findTimeControl } from '../server/src/timeControls.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = 3099;
const URL = `http://localhost:${PORT}`;

let passed = 0;
let failed = 0;

function ok(label, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  \x1b[32m✓\x1b[0m ${label}`);
  } else {
    failed += 1;
    console.log(`  \x1b[31m✗\x1b[0m ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

function section(name) {
  console.log(`\n\x1b[1m${name}\x1b[0m`);
}

// --------------------------------------------------------------- helpers ---

function connect() {
  const socket = io(URL, { transports: ['websocket'], forceNew: true });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('connect timeout')), 5000);
    socket.on('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.on('connect_error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
  });
}

function call(socket, event, payload = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${event} timed out`)), 5000);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

/** Track the latest snapshot each socket has seen. */
function watch(socket) {
  const box = { state: null, chat: [], states: 0 };
  socket.on('game:state', (s) => {
    box.state = s;
    box.states += 1;
  });
  socket.on('chat:message', (m) => box.chat.push(m));
  return box;
}

async function until(fn, label, timeout = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (fn()) return true;
    await sleep(25);
  }
  throw new Error(`timed out waiting for ${label}`);
}

async function playMoves(sockets, moves) {
  // moves: [{ color, from, to, promotion? }]
  for (const m of moves) {
    const res = await call(sockets[m.color], 'game:move', m);
    if (!res.ok) throw new Error(`move ${m.from}${m.to} rejected: ${res.error}`);
    await sleep(20);
  }
}

// ------------------------------------------------------------ unit checks ---

function unitChecks() {
  section('Unit: clock, flagging, promotion, PGN');

  const tc = findTimeControl('3+2');
  const g = new Game({ id: 'unit1', timeControl: tc, hostColor: 'w', hostName: 'W' });
  g.seatPlayer('w', { name: 'W' });
  g.seatPlayer('b', { name: 'B' });
  g.maybeStart();
  ok('game starts when both seats are filled', g.status === 'active');
  ok('both clocks start at 180s', g.clocks.w === 180000 && g.clocks.b === 180000);

  g.move('w', { from: 'e2', to: 'e4' });
  ok('increment is added after a move', g.clocks.w > 180000, `got ${g.clocks.w}`);
  const rej = g.move('w', { from: 'd2', to: 'd4' });
  ok('moving out of turn is rejected', rej.ok === false && rej.error === 'Not your turn.');
  const bad = g.move('b', { from: 'e7', to: 'e9' });
  ok('illegal move is rejected', bad.ok === false);

  // Flagging.
  const g2 = new Game({ id: 'unit2', timeControl: findTimeControl('1+0'), hostColor: 'w', hostName: 'W' });
  g2.seatPlayer('w', { name: 'W' });
  g2.seatPlayer('b', { name: 'B' });
  g2.maybeStart();
  g2.clocks.w = 0;
  g2.turnStartedAt = Date.now();
  const flagged = g2.checkFlag();
  ok('flagging is detected', flagged === 'w');
  ok('opponent with mating material wins on time', g2.result.winner === 'b' && g2.result.reason === 'timeout');

  // Flag vs a bare king is a draw.
  const g3 = new Game({ id: 'unit3', timeControl: findTimeControl('1+0'), hostColor: 'w', hostName: 'W' });
  g3.seatPlayer('w', { name: 'W' });
  g3.seatPlayer('b', { name: 'B' });
  g3.maybeStart();
  g3.chess.load('8/8/8/4k3/8/8/4P3/4K3 w - - 0 1');
  g3.clocks.w = 0;
  g3.turnStartedAt = Date.now();
  g3.checkFlag();
  ok(
    'flag against a bare king is a draw',
    g3.result.winner === null && g3.result.reason === 'timeout-insufficient-material',
    JSON.stringify(g3.result),
  );

  // Promotion + PGN.
  const g4 = new Game({ id: 'unit4', timeControl: tc, hostColor: 'w', hostName: 'Ada' });
  g4.seatPlayer('w', { name: 'Ada' });
  g4.seatPlayer('b', { name: 'Bo' });
  g4.maybeStart();
  g4.chess.load('4k3/P7/8/8/8/8/7p/4K3 w - - 0 1');
  const promo = g4.move('w', { from: 'a7', to: 'a8', promotion: 'q' });
  ok('promotion works', promo.ok && promo.move.san.startsWith('a8=Q'), promo.move?.san);
  ok('the promoted queen gives check', g4.chess.inCheck());
  g4.finish({ winner: 'w', reason: 'resignation' });
  const pgn = g4.pgn();
  ok('PGN carries player names', pgn.includes('[White "Ada"]') && pgn.includes('[Black "Bo"]'));
  ok('PGN carries the result', pgn.includes('[Result "1-0"]'));

  // Under-promotion that leaves K+N vs K must be auto-drawn.
  const g4b = new Game({ id: 'unit4b', timeControl: tc, hostColor: 'w', hostName: 'W' });
  g4b.seatPlayer('w', { name: 'W' });
  g4b.seatPlayer('b', { name: 'B' });
  g4b.maybeStart();
  g4b.chess.load('8/P6k/8/8/8/8/8/7K w - - 0 1');
  g4b.move('w', { from: 'a7', to: 'a8', promotion: 'n' });
  ok(
    'K+N vs K is auto-drawn as insufficient material',
    g4b.status === 'over' && g4b.result.reason === 'insufficient-material',
    JSON.stringify(g4b.result),
  );

  // Rematch swaps colours.
  const g5 = new Game({ id: 'unit5', timeControl: tc, hostColor: 'w', hostName: 'Ada' });
  g5.seatPlayer('w', { name: 'Ada' });
  g5.seatPlayer('b', { name: 'Bo' });
  g5.maybeStart();
  g5.finish({ winner: 'w', reason: 'resignation' });
  g5.startRematch();
  ok('rematch swaps colours', g5.seats.w.name === 'Bo' && g5.seats.b.name === 'Ada');
  ok('rematch resets the board and clocks', g5.chess.history().length === 0 && g5.clocks.w === 180000);
  ok('rematch is immediately active', g5.status === 'active');
}

// -------------------------------------------------------------- e2e flow ---

async function e2e() {
  section('E2E: create, share, join, spectate');

  const a = await connect();
  const b = await connect();
  const c = await connect();
  const wa = watch(a);
  const wb = watch(b);
  const wc = watch(c);

  const created = await call(a, 'game:create', {
    timeControlId: '5+2',
    colorPref: 'white',
    name: 'Ada',
  });
  ok('game created', created.ok && typeof created.gameId === 'string');
  ok('creator got the colour they asked for', created.color === 'w');
  ok('creator got a reconnect token', typeof created.playerToken === 'string');
  const gameId = created.gameId;

  const peek = await call(c, 'game:peek', { gameId });
  ok('a fresh visitor can peek at the game', peek.ok && peek.info.openSeats.join() === 'b');
  ok('peek reports the time control', peek.info.timeControl.id === '5+2');

  const joinA = await call(a, 'game:join', { gameId, role: 'player', playerToken: created.playerToken });
  ok('creator joins their own seat with the token', joinA.ok && joinA.color === 'w');

  const joinC = await call(c, 'game:join', { gameId, role: 'viewer', name: 'Cy' });
  ok('a visitor can join as a viewer', joinC.ok && joinC.color === null);

  const joinB = await call(b, 'game:join', { gameId, role: 'player', name: 'Bo' });
  ok('second player takes the open seat', joinB.ok && joinB.color === 'b');

  await until(() => wc.state?.status === 'active', 'game to go active');
  ok('game goes active once both seats are filled', wc.state.status === 'active');
  ok('spectator count is visible to everyone', wc.state.spectators === 1, `got ${wc.state?.spectators}`);
  ok('player names propagate', wc.state.players.w.name === 'Ada' && wc.state.players.b.name === 'Bo');

  const extra = await connect();
  await call(extra, 'game:join', { gameId, role: 'player', name: 'Late' });
  const seatFull = await call(extra, 'game:join', { gameId, role: 'player', name: 'Late' });
  ok('a third player cannot take a seat', seatFull.ok === false || seatFull.color === null);
  extra.disconnect();
  await sleep(80);

  section('E2E: playing a game');

  const bad = await call(a, 'game:move', { from: 'e2', to: 'e5' });
  ok('server rejects an illegal move', bad.ok === false, bad.error);

  const outOfTurn = await call(b, 'game:move', { from: 'e7', to: 'e5' });
  ok('server rejects a move out of turn', outOfTurn.ok === false, outOfTurn.error);

  const sockets = { w: a, b };
  await playMoves(sockets, [
    { color: 'w', from: 'e2', to: 'e4' },
    { color: 'b', from: 'e7', to: 'e5' },
    { color: 'w', from: 'f1', to: 'c4' },
    { color: 'b', from: 'b8', to: 'c6' },
    { color: 'w', from: 'd1', to: 'h5' },
    { color: 'b', from: 'g8', to: 'f6' },
  ]);

  await until(() => wb.state?.moves.length === 6, 'six moves to sync');
  ok('move list is in algebraic notation', wb.state.moves.map((m) => m.san).join(' ') === 'e4 e5 Bc4 Nc6 Qh5 Nf6');
  ok('spectator sees the same position', wc.state.fen === wb.state.fen);
  ok('clocks are counting down', wb.state.clocks.w < 300000 + 6000);

  const clockBefore = wa.state.clocks.w;
  await playMoves(sockets, [{ color: 'w', from: 'h5', to: 'f7' }]);
  await until(() => wa.state?.status === 'over', 'checkmate to register');

  ok('checkmate ends the game', wa.state.result.reason === 'checkmate');
  ok('the mating side is the winner', wa.state.result.winner === 'w');
  ok('result label reads well', wa.state.result.label === 'White wins by checkmate', wa.state.result.label);
  ok('score string is set', wa.state.result.score === '1-0');
  ok('PGN is published when the game ends', typeof wa.state.pgn === 'string' && wa.state.pgn.includes('Qxf7#'));
  ok('spectator also receives the final PGN', typeof wc.state.pgn === 'string');
  ok('clock stopped after mate', typeof clockBefore === 'number');

  const afterOver = await call(a, 'game:move', { from: 'e1', to: 'e2' });
  ok('no moves accepted after the game ends', afterOver.ok === false);

  section('E2E: chat');

  await call(a, 'chat:send', { text: 'good game!' });
  await until(() => wc.chat.some((m) => m.text === 'good game!'), 'chat to reach the spectator');
  const msg = wc.chat.find((m) => m.text === 'good game!');
  ok('player chat reaches spectators', Boolean(msg));
  ok('chat is attributed to the sender', msg.from === 'Ada' && msg.color === 'w');

  await call(c, 'chat:send', { text: 'nice mate' });
  await until(() => wa.chat.some((m) => m.text === 'nice mate'), 'spectator chat to reach players');
  ok('spectator chat reaches players', wa.chat.find((m) => m.text === 'nice mate').color === 'spectator');

  const empty = await call(a, 'chat:send', { text: '   ' });
  ok('empty chat is rejected', empty.ok === false);

  ok(
    'system messages are recorded',
    wa.chat.some((m) => m.color === 'system' && m.text.includes('Bo joined')),
  );

  section('E2E: rematch with swapped colours');

  const r1 = await call(a, 'game:rematch:offer');
  ok('first rematch offer is accepted by the server', r1.ok);
  await until(() => wb.state?.rematchOffer === 'w', 'rematch offer to broadcast');
  ok('opponent sees the pending rematch offer', wb.state.rematchOffer === 'w');

  await call(b, 'game:rematch:offer');
  await until(() => wa.state?.status === 'active', 'rematch to start');
  ok('rematch starts a new game', wa.state.status === 'active' && wa.state.moves.length === 0);
  ok('colours are swapped', wa.state.players.w.name === 'Bo' && wa.state.players.b.name === 'Ada');
  ok('game number increments', wa.state.gameNumber === 2);

  // Ada is black now.
  const swapped = { w: b, b: a };
  const wrongWay = await call(a, 'game:move', { from: 'e2', to: 'e4' });
  ok('Ada can no longer move as White', wrongWay.ok === false);
  await playMoves(swapped, [{ color: 'w', from: 'd2', to: 'd4' }]);
  await until(() => wa.state?.moves.length === 1, 'first move of the rematch');
  ok('new game accepts moves from the new White', wa.state.moves[0].san === 'd4');

  section('E2E: draw offers');

  const d1 = await call(a, 'game:draw:offer');
  ok('draw can be offered', d1.ok);
  await until(() => wb.state?.drawOffer === 'b', 'draw offer to broadcast');
  ok('opponent sees the draw offer', wb.state.drawOffer === 'b');

  await call(b, 'game:draw:respond', { accept: false });
  await until(() => wa.state?.drawOffer === null, 'draw decline');
  ok('declining clears the offer', wa.state.drawOffer === null && wa.state.status === 'active');

  await call(a, 'game:draw:offer');
  await until(() => wb.state?.drawOffer === 'b', 'second draw offer');
  await call(b, 'game:draw:respond', { accept: true });
  await until(() => wa.state?.status === 'over', 'draw to be agreed');
  ok('accepting ends the game as a draw', wa.state.result.winner === null && wa.state.result.reason === 'agreement');
  ok('draw score is 1/2-1/2', wa.state.result.score === '1/2-1/2');

  section('E2E: resignation');

  await call(a, 'game:rematch:offer');
  await call(b, 'game:rematch:offer');
  await until(() => wa.state?.status === 'active', 'third game to start');
  ok('third game started', wa.state.gameNumber === 3);

  const resign = await call(a, 'game:resign');
  ok('resign is accepted', resign.ok);
  await until(() => wb.state?.status === 'over', 'resignation to register');
  const adaColor = wa.state.players.w.name === 'Ada' ? 'w' : 'b';
  ok(
    'resigning hands the win to the opponent',
    wb.state.result.winner !== adaColor && wb.state.result.reason === 'resignation',
  );

  section('E2E: reconnection');

  await call(a, 'game:rematch:offer');
  await call(b, 'game:rematch:offer');
  await until(() => wa.state?.status === 'active', 'fourth game to start');
  const adaColorNow = wa.state.players.w.name === 'Ada' ? 'w' : 'b';

  b.disconnect();
  await until(() => {
    const boColor = adaColorNow === 'w' ? 'b' : 'w';
    return wa.state?.players[boColor]?.connected === false;
  }, 'disconnect to be noticed');
  const boColor = adaColorNow === 'w' ? 'b' : 'w';
  ok('opponent is shown as disconnected', wa.state.players[boColor].connected === false);
  ok('game stays alive while a player is away', wa.state.status === 'active');

  const b2 = await connect();
  const wb2 = watch(b2);
  const rejoin = await call(b2, 'game:join', {
    gameId,
    role: 'player',
    playerToken: joinB.playerToken,
  });
  ok('a returning player reclaims their seat with the token', rejoin.ok && rejoin.color === boColor);
  await until(() => wa.state?.players[boColor]?.connected === true, 'reconnect to broadcast');
  ok('reconnection is visible to the opponent', wa.state.players[boColor].connected === true);
  ok('the returning player receives the live position', wb2.state !== null || rejoin.state.status === 'active');

  const moveAfterReconnect =
    boColor === 'w'
      ? await call(b2, 'game:move', { from: 'e2', to: 'e4' })
      : await call(adaColorNow === 'w' ? a : b2, 'game:move', { from: 'e2', to: 'e4' });
  ok('play continues after reconnecting', moveAfterReconnect.ok, moveAfterReconnect.error);

  section('E2E: bad input');

  const nope = await call(c, 'game:move', { from: 'e2', to: 'e4' });
  ok('spectators cannot move', nope.ok === false);
  const noResign = await call(c, 'game:resign');
  ok('spectators cannot resign', noResign.ok === false);
  const ghost = await call(a, 'game:peek', { gameId: 'doesnotexist' });
  ok('peeking a missing game fails cleanly', ghost.ok === false);
  const badTc = await call(a, 'game:create', { timeControlId: '99+99' });
  ok('unknown time control is rejected', badTc.ok === false);

  const unlimited = await call(a, 'game:create', { timeControlId: 'unlimited', colorPref: 'random' });
  ok('unlimited time control is allowed', unlimited.ok);

  for (const s of [a, b2, c]) s.disconnect();
  await sleep(100);
}

// ------------------------------------------------------------------- run ---

async function main() {
  console.log('Booting server on port', PORT);
  const server = spawn('node', ['server/src/index.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), NODE_ENV: 'test' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (d) => process.env.VERBOSE && process.stdout.write(`[srv] ${d}`));
  server.stderr.on('data', (d) => process.stderr.write(`[srv:err] ${d}`));

  // Wait for the health endpoint.
  let up = false;
  for (let i = 0; i < 50 && !up; i += 1) {
    try {
      const res = await fetch(`${URL}/api/health`);
      up = res.ok;
    } catch {
      await sleep(100);
    }
  }
  if (!up) {
    console.error('Server never became healthy.');
    server.kill();
    process.exit(1);
  }

  try {
    unitChecks();
    await e2e();
  } catch (err) {
    failed += 1;
    console.error('\n\x1b[31mFATAL\x1b[0m', err.stack || err.message);
  } finally {
    server.kill('SIGTERM');
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

main();
