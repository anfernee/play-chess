# Online Chess

Play chess with a friend over a shareable link. One player picks a time control
and a colour, the app mints a unique URL, and whoever opens it can take the open
seat or watch the game live.

- **React + Vite** client, **chess.js** for rules, **react-chessboard** for the board
- **Node + Express + socket.io** server, authoritative over every move and clock
- Games live in the server's memory (no database)

## Quick start

```bash
npm install
npm run dev
```

Open http://localhost:5173. Create a game, copy the link, and open it in a second
browser (or an incognito window) to be the opponent. A third window can watch.

The Vite dev server proxies `/api` and `/socket.io` to the Node server on port
3001, so everything works from one origin with no CORS setup.

## Production

```bash
npm start          # builds the client, then serves it from the Node server
```

The server serves `client/dist` when it exists, so a single process on one port
handles the app and the websocket. Set `PORT` to change the port.

| Variable          | Default                 | Purpose                                                |
| ----------------- | ----------------------- | ------------------------------------------------------ |
| `PORT`            | `3001`                  | Server port                                             |
| `CLIENT_ORIGIN`   | `http://localhost:5173` | Allowed CORS origin(s), comma-separated, or `*`         |
| `VITE_SERVER_URL` | _(same origin)_         | Build-time: point the client at a separately hosted API |

To run the client and server on different hosts, build with
`VITE_SERVER_URL=https://api.example.com` and start the server with
`CLIENT_ORIGIN=https://app.example.com`.

## Tests

```bash
npm run test:e2e
```

Boots the real server and drives two players plus a spectator through complete
games over real socket connections: joining, illegal moves, checkmate, chat,
draw offers, resignation, rematch with swapped colours, and reconnection.
72 assertions, no mocks.

## How it works

### The server owns the game

The client never decides anything. Every move is sent to the server, replayed
against the server's own `chess.js` instance, and rejected if it is illegal or
out of turn. The server then broadcasts a full snapshot to everyone in the room.
A client that somehow gets out of sync is corrected on the next snapshot.

Clocks work the same way. The server records when the current turn started and
subtracts elapsed time when the move lands, adding the increment. A 250 ms loop
flags any game whose clock has run out. Flagging against an opponent who cannot
possibly mate (bare king, K+B, K+N) is scored as a draw, per FIDE.

### Seats and reconnection

Creating a game mints a **player token**, stored in the browser's
`localStorage` under the game id. The token — not the socket — owns the seat, so
refreshing the page, losing Wi-Fi, or closing the laptop lid and coming back all
resume the same game with the same clock.

It also means colour is never cached on the connection: a rematch swaps the
seats, and each player is told their new colour privately over `game:you`.

### Joining

Opening a game link shows a choice:

- **Play** — takes the open seat, if there is one
- **Watch** — joins as a spectator; spectators see the live board, move list and
  chat, and can talk, but cannot move or resign

The spectator count is broadcast to everyone.

## Cloudflare (Workers + Pages)

`worker/` is a second, independent backend for the same client: a Cloudflare
Worker with one Durable Object per game room, replacing socket.io with raw
WebSockets (socket.io's protocol doesn't run on Workers). `server/` is
untouched and still works as a normal Node deployment target — pick either.

The client picks its transport at build time via `VITE_TRANSPORT`:

| `VITE_TRANSPORT` | Backend                          | Default |
| ----------------- | --------------------------------- | ------- |
| unset (default)    | `server/` over socket.io          | ✓       |
| `ws`               | `worker/` over raw WebSockets     |         |

```bash
npm run dev:ws        # worker (:8787) + client (:5173) wired to it, locally
npm run deploy:worker  # wrangler deploy, from worker/
npm run deploy         # deploys the worker, then builds and deploys the client to Pages
```

`npm run deploy` (`scripts/deploy.mjs`) requires `wrangler login` first. It deploys
the worker, pulls the live `*.workers.dev` URL out of wrangler's output, builds the
client against it, and deploys `client/dist` to a Cloudflare Pages project (default
name `chess-app`, override with `PAGES_PROJECT=...`). That name must match the
`.pages.dev` origin listed in `worker/wrangler.jsonc`'s `CLIENT_ORIGIN`, or CORS will
reject the deployed client — update it and rerun if you change the project name.

Deploying the client to Cloudflare Pages manually:

```bash
VITE_TRANSPORT=ws VITE_SERVER_URL=https://<your-worker>.workers.dev \
  npm run build --workspace client
npx wrangler pages deploy client/dist
```

`worker/` reuses `server/src/game.js` and `server/src/timeControls.js`
unmodified via relative import — the game rules live in one place. Since a
Durable Object can be evicted from memory between moves (that's what makes
it cheap), the DO persists the full game state to its own storage after
every action and replays it on wake, and swaps the 250ms clock-flag poll for
a scheduled Alarm that fires at the exact moment a clock would run out.

## Layout

```
server/src/
  index.js          Express + socket.io bootstrap, static hosting, health check
  socket.js         All socket events; the only place that talks to clients
  game.js           Game class — rules, clocks, results, PGN. No I/O.
  store.js          In-memory Map of games, with idle sweeping
  timeControls.js   The catalogue of supported time controls

worker/src/
  index.js          Stateless routes (create/peek/time-controls) + WS upgrade
  game-room.js       GameRoom Durable Object — one per game, mirrors socket.js

client/src/
  pages/Lobby.jsx       Create a game
  pages/GameRoom.jsx    The game screen
  hooks/useGameRoom.js  Socket lifecycle: peek -> join -> live state
  components/           Board, Clock, PlayerBar, MoveList, Chat, JoinScreen, …
  lib/                  Transport (socket.io or ws, by VITE_TRANSPORT), storage, time controls

scripts/e2e.mjs     End-to-end test suite (exercises server/, over socket.io)
```

## Socket protocol

All client events take an acknowledgement callback that resolves to
`{ ok: true, ... }` or `{ ok: false, error }`.

| Client → server        | Payload                                     |
| ---------------------- | ------------------------------------------- |
| `game:create`          | `{ timeControlId, colorPref, name }`        |
| `game:peek`            | `{ gameId }`                                |
| `game:join`            | `{ gameId, role, name, playerToken }`       |
| `game:move`            | `{ from, to, promotion }`                   |
| `game:resign`          | —                                           |
| `game:draw:offer`      | —                                           |
| `game:draw:respond`    | `{ accept }`                                |
| `game:rematch:offer`   | —                                           |
| `game:rematch:decline` | —                                           |
| `chat:send`            | `{ text }`                                  |
| `game:leave`           | —                                           |

| Server → client | Payload                                        |
| --------------- | ---------------------------------------------- |
| `game:state`    | Full snapshot: FEN, moves, clocks, players, …  |
| `game:you`      | `{ color }` — sent privately to each player    |
| `chat:message`  | One message                                    |

## Known limits

- `server/`: one process, games held in memory — a restart clears them and it
  can't scale horizontally without moving state into Redis or similar.
  (`worker/` doesn't have this limit: each game is its own Durable Object.)
- No accounts, ratings, or move takebacks.
- Disconnected players are shown as offline but keep their seat; the clock keeps
  running, so they lose on time if they never come back.
