# Parline-Waypoints

Parline-Waypoints is a daily sliding-waypoint puzzle built with React,
TypeScript, Vite, and Devvit Web. Each day, players get a five-minute sprint to
solve as many deterministic boards as possible and compete on a
server-verified leaderboard.

## How to play

Slide from the start waypoint in one of four directions. The character glides
across the board until a wall or board edge is reached:

- Walls stop the slide on the tile immediately before the block.
- Hitting the board edge ends the attempt. The character animates to the last
  in-bounds tile and the run is over; restart to try again. Edge collisions
  cannot be submitted as solved runs.
- Only wall blocks obstruct movement; capacitor cells, if present in legacy
  level data, are passable and do not change.
- Reach the goal to finish the run.

Use the arrow keys or **WASD** on desktop, swipe on the board, or tap the
directional pad. The character faces the last played direction and the trace
marks each stopping waypoint. **Undo** restores the previous waypoint.
**Reset** restores the starting position. The par is the minimum number of
valid slides needed to reach the goal. Optional synthesized movement, impact,
edge, and completion sounds can be muted with the speaker button; audio starts
after the first gameplay interaction to comply with browser autoplay rules.

## Daily timed challenge

The daily challenge lasts five minutes. Boards are generated deterministically
from the UTC date and a sequential round number, so each player gets the same
board sequence and daily twist. The twist is one of **Wall Surge** (denser
obstacles), **Wide Field** (larger boards), or **Long Route** (a higher minimum
waypoint count). Board size, wall density, and target route length increase
every four puzzles, up to a capped final stage. Solve a board to advance
immediately; an edge collision ends only that board, and it does not add to the
score. Use arrow keys or WASD, swipe, or tap the directional controls. Restart
and Undo are available while time remains.

Authenticated sessions start on the server and resume with the same deadline
after a refresh. Each submitted board is regenerated and replayed on the server
before the score advances. Anonymous players can play a local practice sprint,
but need to sign in to appear on the leaderboard.
The date-based twist and round-based difficulty are shared helpers, so the
client and server always generate matching boards and apply identical solve
verification.

The end-of-session leaderboard ranks players by the number of puzzles solved.
Players tied on puzzle count are ordered by who reached that score first. Daily
session progress and ranking records are stored in Devvit Redis.

The shared engine in `src/shared/parlineEngine.ts` uses a seeded, pure
TypeScript PRNG to generate the boards. It generates candidate wall layouts and
runs breadth-first search (BFS) over player positions; the shortest waypoint
path is available as each puzzle's par for development and testing. The client
does not receive the solution path.

## Career chapters and difficulty

Career levels are generated deterministically by level number in the shared
engine, so the server and client always use the same board. **Chapter 1: First
Light** contains levels 1–20 and ramps up par, wall density, and board
dimensions.

**Chapter 2: Clockwork Circuit** adds levels 21–40 and introduces new
obstacles progressively:

- Moving blocks patrol a short loop and block a slide when they occupy its
  route.
- Rotating obstacles sweep their arms through a quarter-turn cycle.
- Rotating projectiles orbit a marked core and stop the character if they
  occupy a tile as it is reached.
- Paired teleportation ports instantly transfer the character to the matching
  port, then the slide continues in the same direction. A portal pair can only
  activate once during a single slide.
- Breakable blocks stop the character on impact, then remain cleared until
  reset; Undo restores the previous obstacle state.
- Timing gates cycle open and closed in real time. Wait for an opening, then
  commit to the slide. Gate timing is based on the run clock and checked by the
  server from the submitted move times.

Later chapter 2 routes add portals and rotating projectiles to the moving blocks,
rotating obstacles, breakable blocks, and timed gates. The HUD identifies the
active obstacle types and whether a timing gate is open.
Use either chapter selector on the Journey screen; chapter 2 unlocks after
clearing chapter 1. Both the obstacle layouts and their timing phases are
seeded, so every player gets the same challenge. Players can undo or restart
without permanently changing the generated board.

## Local development and playtest

Requirements: Node.js 24 or newer and npm.

```sh
npm install
npm run test:unit
npm run test:types
npm run lint
npm run build
```

For a Devvit Web playtest:

1. Authenticate once with `npm run login` (or `devvit login`).
2. Set the development subreddit in the `dev.subreddit` field in `devvit.json`
   to a subreddit where the app can be installed and tested.
3. Run:

   ```sh
   npm run dev
   ```

4. Follow the Devvit CLI prompts to open the playtest post. The moderator menu
   action **Create Parline-Waypoints post** and the app-install trigger also
   create a post using the game entrypoint. To restart your own five-minute
   challenge during testing, use the moderator menu action **Reset my Daily
   Challenge (today)**. It removes only the moderator's session and leaderboard
   entry for the current UTC date.

The daily seed uses the current UTC date, so the generated level changes at
UTC midnight. The engine's focused checks can also be run directly with
`npx tsx --test tools/parlineEngine.test.ts`.

## Project scripts

- `npm run dev` — start a Devvit playtest.
- `npm run build` — build the web client and server.
- `npm run test:unit` — run puzzle engine checks.
- `npm run test:types` — type-check the client, server, and shared modules.
- `npm run lint` — lint TypeScript and TSX source.
- `npm run deploy` — type-check, lint, then upload the app.
- `npm run launch` — deploy and publish the app.
