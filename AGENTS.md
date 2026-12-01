# Parline-Waypoints — Agent Contract

We are building **Parline-Waypoints**, a daily sliding-waypoint puzzle game on **Devvit Web** (React + TypeScript + Vite + Tailwind + Express/Hono + Redis).

## Rules & Constraints

- All backend API routes must live under `/api/`.
- Use `@devvit/web/server` (`redis`, `reddit`, `context`) on the server and `@devvit/web/client` (`requestExpandedMode`) on the client.
- Do NOT rely on `localStorage` for persistent game state or user progress across versions; store player progress, streaks, and leaderboards in Devvit Redis.
- Do NOT use Node `fs`, native modules, WebSockets, or streaming responses.
- Keep the shared puzzle engine pure TypeScript so both client and server can import it without DOM dependencies.
- Keep desktop web and mobile swipe/keyboard controls responsive and crisp.
