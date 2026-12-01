# Parline-Waypoints

Parline-Waypoints is a daily sliding-waypoint puzzle built with React,
TypeScript, Vite, and Devvit Web. Each day has one shared tactical grid and a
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
valid slides needed to reach the goal.

## Daily levels and par

The shared engine in `src/shared/parlineEngine.ts` uses a seeded, pure
TypeScript PRNG to generate a deterministic board from a UTC date seed
(`YYYY-MM-DD`). The same seed and generation settings always produce the same
level on both client and server.

The engine generates candidate wall layouts and runs a breadth-first search
(BFS) over player positions. BFS returns the shortest waypoint path; its length
is the level's par. Candidate generation selects a solvable board within the
configured move range, with a deterministic fallback if it reaches its attempt
limit.

The client does not receive the solution path. On completion, the server
regenerates the seeded level and replays the submitted directions before
recording a result. Scores are ordered by move count and then elapsed time.
Player records, streaks, solver totals, and leaderboards are stored in Devvit
Redis. Authenticated players can save results and share them to the post;
anonymous players can still play a local practice run.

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
- Breakable blocks stop the character on impact, then remain cleared until
  reset; Undo restores the previous obstacle state.
- Timing gates cycle open and closed in real time. Wait for an opening, then
  commit to the slide. Gate timing is based on the run clock and checked by the
  server from the submitted move times.

The HUD identifies the active obstacle types and whether a timing gate is open.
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
   create a post using the game entrypoint.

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
