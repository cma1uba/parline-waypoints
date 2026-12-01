import './index.css';

import {
  StrictMode,
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createRoot } from 'react-dom/client';
import { RouteReveal } from './route-reveal';
import {
  simulateSlide,
  type CellType,
  type Direction,
  type Point,
} from '../shared/parlineEngine';
import type {
  LeaderboardEntry,
  ParlineInitResponse,
  ShareCommentResponse,
  SolvedRecord,
  StreakRecord,
  SubmitResponse,
} from '../shared/api';

type Snapshot = {
  position: Point;
  grid: CellType[][];
  waypoints: Point[];
  directions: Direction[];
};

type RunState = Snapshot & {
  history: Snapshot[];
};

const DIRECTION_KEYS: Record<string, Direction> = {
  ArrowUp: 'UP',
  w: 'UP',
  W: 'UP',
  ArrowDown: 'DOWN',
  s: 'DOWN',
  S: 'DOWN',
  ArrowLeft: 'LEFT',
  a: 'LEFT',
  A: 'LEFT',
  ArrowRight: 'RIGHT',
  d: 'RIGHT',
  D: 'RIGHT',
};

const ARROWS: Record<Direction, string> = {
  UP: '↑',
  DOWN: '↓',
  LEFT: '←',
  RIGHT: '→',
};

function initialRun(level: ParlineInitResponse['level']): RunState {
  return {
    position: level.start,
    grid: level.grid,
    waypoints: [],
    directions: [],
    history: [],
  };
}

function formatTime(timeMs: number): string {
  const totalSeconds = Math.floor(timeMs / 1000);
  return `${Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, '0')}:${(totalSeconds % 60).toString().padStart(2, '0')}`;
}

function prettyDate(seed: string): string {
  const date = new Date(`${seed}T00:00:00.000Z`);
  return new Intl.DateTimeFormat('en', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(date);
}

export function App() {
  const [data, setData] = useState<ParlineInitResponse | null>(null);
  const [run, setRun] = useState<RunState | null>(null);
  const runRef = useRef<RunState | null>(null);
  const [result, setResult] = useState<SubmitResponse | null>(null);
  const [bestRecord, setBestRecord] = useState<SolvedRecord | null>(null);
  const [failedRun, setFailedRun] = useState<Direction[] | null>(null);
  const [victoryOpen, setVictoryOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [streak, setStreak] = useState<StreakRecord>({
    currentStreak: 0,
    lastDate: null,
  });
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([]);
  const [solvers, setSolvers] = useState(0);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [shared, setShared] = useState(false);
  const [isReplaying, setIsReplaying] = useState(false);
  const [replayIndex, setReplayIndex] = useState(0);
  const [animationMs, setAnimationMs] = useState(0);
  const [animating, setAnimating] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [error, setError] = useState('');
  const startedAtRef = useRef(0);
  const busyRef = useRef(false);
  const replayTokenRef = useRef(0);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  const setCurrentRun = useCallback((next: RunState) => {
    runRef.current = next;
    setRun(next);
  }, []);

  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const response = await fetch('/api/init');
        if (!response.ok) {
          throw new Error(`Could not load puzzle (HTTP ${response.status})`);
        }
        const payload = (await response.json()) as ParlineInitResponse;
        if (!active) return;

        setData(payload);
        setLeaderboard(payload.leaderboard);
        setSolvers(payload.solvers);
        setStreak(payload.streak);
        setCurrentRun(initialRun(payload.level));
        if (payload.solved) {
          setBestRecord(payload.solved);
          setVictoryOpen(true);
          setElapsedMs(payload.solved.timeMs);
        } else {
          startedAtRef.current = Date.now();
        }
      } catch (loadError) {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Unable to load today’s puzzle.'
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    };

    void load();
    return () => {
      active = false;
    };
  }, [setCurrentRun]);

  useEffect(() => {
    if (!data || bestRecord || result || isReplaying || gameOver) return;
    const interval = window.setInterval(() => {
      setElapsedMs(Date.now() - startedAtRef.current);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [bestRecord, data, gameOver, isReplaying, result]);

  const submitRun = useCallback(
    async (directions: Direction[]) => {
      if (!data) return;
      const timeMs = Math.max(0, Date.now() - startedAtRef.current);
      setElapsedMs(timeMs);
      if (!data.userId) {
        setBestRecord({
          seed: data.seed,
          userId: '',
          username: data.username ?? 'Guest',
          moves: directions.length,
          timeMs,
          turnDirections: directions,
        });
        setVictoryOpen(true);
        setError('Practice result only. Sign in to save scores or share.');
        busyRef.current = false;
        return;
      }

      setSubmitting(true);
      setError('');

      try {
        const response = await fetch('/api/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            seed: data.seed,
            moves: directions,
            timeMs,
          }),
        });
        const body = (await response.json()) as
          SubmitResponse | { message?: string };
        if (!response.ok) {
          throw new Error(
            'message' in body && body.message
              ? body.message
              : 'Could not save your result.'
          );
        }

        const submission = body as SubmitResponse;
        setFailedRun(null);
        setResult(submission);
        setBestRecord(submission.bestRun);
        setVictoryOpen(true);
        setStreak(submission.streak);
        setLeaderboard(submission.leaderboard);
        setSolvers(submission.solvers);
      } catch (submitError) {
        setFailedRun(directions);
        setError(
          submitError instanceof Error
            ? submitError.message
            : 'Could not save your result.'
        );
      } finally {
        setSubmitting(false);
        busyRef.current = false;
      }
    },
    [data]
  );

  const move = useCallback(
    (direction: Direction, replaying = false) => {
      if (!data || !runRef.current || bestRecord || submitting || gameOver)
        return;
      if (busyRef.current && !replaying) return;

      const current = runRef.current;
      if (
        current.position.r === data.level.goal.r &&
        current.position.c === data.level.goal.c
      ) {
        return;
      }
      const slide = simulateSlide(
        current.position,
        direction,
        current.grid,
        data.level.goal
      );
      if (slide.status === 'NO_OP') {
        return;
      }

      const snapshot: Snapshot = {
        position: current.position,
        grid: current.grid,
        waypoints: current.waypoints,
        directions: current.directions,
      };
      const next: RunState = {
        position: slide.position,
        grid: slide.nextGrid,
        waypoints: [...current.waypoints, slide.position],
        directions: [...current.directions, direction],
        history: [...current.history, snapshot],
      };
      const duration = Math.max(100, slide.traversedPath.length * 52);
      setAnimationMs(duration);
      setCurrentRun(next);

      if (!replaying) {
        busyRef.current = true;
        setAnimating(true);
        window.setTimeout(() => {
          setAnimating(false);
          if (slide.status === 'OUT_OF_BOUNDS') {
            setGameOver(true);
            busyRef.current = false;
          } else if (slide.status === 'GOAL') {
            void submitRun(next.directions);
          } else {
            busyRef.current = false;
          }
        }, duration);
      }
    },
    [bestRecord, data, gameOver, setCurrentRun, submitRun, submitting]
  );

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      ) {
        return;
      }

      const direction = DIRECTION_KEYS[event.key];
      if (!direction) return;
      event.preventDefault();
      move(direction);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [move]);

  useEffect(
    () => () => {
      replayTokenRef.current += 1;
    },
    []
  );

  const reset = useCallback(() => {
    if (!data || bestRecord || submitting || busyRef.current) return;
    setGameOver(false);
    busyRef.current = false;
    startedAtRef.current = Date.now();
    setElapsedMs(0);
    setError('');
    setCurrentRun(initialRun(data.level));
  }, [bestRecord, data, setCurrentRun, submitting]);

  const undo = useCallback(() => {
    if (
      !runRef.current ||
      bestRecord ||
      submitting ||
      busyRef.current ||
      gameOver
    )
      return;
    const current = runRef.current;
    const previous = current.history.at(-1);
    if (!previous) return;
    setCurrentRun({
      ...previous,
      history: current.history.slice(0, -1),
    });
  }, [bestRecord, gameOver, setCurrentRun, submitting]);

  const startReplay = useCallback(async () => {
    if (!data || !bestRecord) return;
    const token = ++replayTokenRef.current;
    setVictoryOpen(false);
    setIsReplaying(true);
    setReplayIndex(0);
    setCurrentRun(initialRun(data.level));

    for (let index = 0; index < bestRecord.turnDirections.length; index += 1) {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 650);
      });
      if (replayTokenRef.current !== token || !runRef.current) return;

      const current = runRef.current;
      const direction = bestRecord.turnDirections[index]!;
      const slide = simulateSlide(
        current.position,
        direction,
        current.grid,
        data.level.goal
      );
      if (slide.status === 'MOVED' || slide.status === 'GOAL') {
        const duration = Math.max(100, slide.traversedPath.length * 52);
        setAnimationMs(duration);
        setCurrentRun({
          position: slide.position,
          grid: slide.nextGrid,
          waypoints: [...current.waypoints, slide.position],
          directions: [...current.directions, direction],
          history: [],
        });
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, duration);
        });
      }
      setReplayIndex(index + 1);
    }

    if (replayTokenRef.current === token) setIsReplaying(false);
  }, [bestRecord, data, setCurrentRun]);

  const stopReplay = useCallback(() => {
    replayTokenRef.current += 1;
    setIsReplaying(false);
  }, []);

  const shareResult = useCallback(async () => {
    if (!data || !bestRecord) return;
    setSharing(true);
    setError('');
    try {
      const response = await fetch('/api/share-comment', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          seed: data.seed,
          moveCount: bestRecord.moves,
          par: result?.par ?? data.level.par,
          turnDirections: bestRecord.turnDirections,
        }),
      });
      const body = (await response.json()) as
        ShareCommentResponse | { message?: string };
      if (!response.ok) {
        throw new Error(
          'message' in body && body.message
            ? body.message
            : 'Could not share your result.'
        );
      }
      setShared(true);
    } catch (shareError) {
      setError(
        shareError instanceof Error
          ? shareError.message
          : 'Could not share your result.'
      );
    } finally {
      setSharing(false);
    }
  }, [bestRecord, data, result]);

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    swipeStartRef.current = { x: event.clientX, y: event.clientY };
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start) return;

    const deltaX = event.clientX - start.x;
    const deltaY = event.clientY - start.y;
    if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 24) return;
    move(
      Math.abs(deltaX) > Math.abs(deltaY)
        ? deltaX > 0
          ? 'RIGHT'
          : 'LEFT'
        : deltaY > 0
          ? 'DOWN'
          : 'UP'
    );
  };

  if (loading) {
    return (
      <main className="game-shell">
        <div className="loading-mark" aria-label="Loading puzzle" />
      </main>
    );
  }
  if (!data || !run) {
    return (
      <main className="game-shell">
        <section className="error-card">
          <p className="eyebrow">SYSTEM NOTICE</p>
          <h1>Signal unavailable</h1>
          <p>{error || 'The puzzle could not be loaded.'}</p>
          <button
            className="button button-primary"
            onClick={() => location.reload()}
          >
            Retry
          </button>
        </section>
      </main>
    );
  }

  const directionsForReplay = bestRecord?.turnDirections ?? [];
  const facingDirection = run.directions.at(-1) ?? 'UP';
  const facingRotation: Record<Direction, number> = {
    UP: 0,
    RIGHT: 90,
    DOWN: 180,
    LEFT: 270,
  };
  const parDelta = (result?.moves ?? bestRecord?.moves ?? 0) - data.level.par;

  return (
    <main className="game-shell game-shell-immersive">
      <div className="game-frame">
        <header className="game-nav">
          <div className="game-nav-brand" aria-label="Parline-Waypoints">
            <span className="game-back-mark">‹</span>
            <span>PARLINE</span>
          </div>
          <div className="game-nav-actions">
            <span className="game-lives" title="Daily streak">
              <span aria-hidden="true">♥</span> {streak.currentStreak}
            </span>
            <button
              className="game-icon-button"
              onClick={() => setRulesOpen(true)}
              aria-label="Show controls and rules"
            >
              <span className="settings-glyph" aria-hidden="true">
                ☷
              </span>
            </button>
          </div>
        </header>

        <section className="level-heading">
          <p className="level-overline">
            DAILY CHALLENGE <span>·</span> {prettyDate(data.seed).toUpperCase()}
          </p>
          <h1>{bestRecord ? 'Route complete' : 'Today’s route'}</h1>
          <div className="level-hud">
            <span>
              MOVE{' '}
              <b>
                {(bestRecord?.moves ?? run.directions.length)
                  .toString()
                  .padStart(2, '0')}
              </b>
              <i>/</i> PAR <b>{data.level.par.toString().padStart(2, '0')}</b>
            </span>
            <span className="hud-time">{formatTime(elapsedMs)}</span>
          </div>
        </section>

        <div className="board-stage">
          <div
            className="board-wrap"
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => {
              swipeStartRef.current = null;
            }}
            role="application"
            aria-label="Puzzle board. Swipe or use the arrow keys to slide."
            tabIndex={0}
            style={{
              aspectRatio: `${data.level.cols} / ${data.level.rows}`,
              gridTemplateColumns: `repeat(${data.level.cols}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${data.level.rows}, minmax(0, 1fr))`,
            }}
          >
            {data.level.grid.map((row, r) =>
              row.map((_initialCell, c) => {
                const cell = run.grid[r]?.[c] ?? 'EMPTY';
                const isStart =
                  data.level.start.r === r && data.level.start.c === c;
                const isGoal =
                  data.level.goal.r === r && data.level.goal.c === c;
                const isPlayer = run.position.r === r && run.position.c === c;
                return (
                  <div
                    className={`board-cell ${cell === 'WALL' ? 'cell-wall' : ''} ${isStart ? 'cell-start' : ''} ${isGoal ? 'cell-goal' : ''}`}
                    key={`${r}-${c}`}
                    style={{ gridRow: r + 1, gridColumn: c + 1 }}
                  >
                    {cell === 'WALL' && <span className="wall-mark" />}
                    {isStart && !isPlayer && (
                      <span className="start-mark">S</span>
                    )}
                    {isGoal && <span className="goal-mark" aria-label="Goal" />}
                  </div>
                );
              })
            )}
            <span
              className={`player-node player-node-flying player-node-facing-${facingDirection.toLowerCase()} ${
                bestRecord &&
                run.position.r === data.level.goal.r &&
                run.position.c === data.level.goal.c
                  ? 'player-node-won'
                  : ''
              }`}
              aria-label="Player"
              style={{
                left: `${((run.position.c + 0.5) / data.level.cols) * 100}%`,
                top: `${((run.position.r + 0.5) / data.level.rows) * 100}%`,
                transform: `translate(-50%, -50%) rotate(${facingRotation[facingDirection]}deg)`,
                transitionDuration: `${animationMs}ms`,
              }}
            >
              ▲
            </span>
            {submitting && (
              <div className="board-feedback board-feedback-sync">
                SYNCING RESULT…
              </div>
            )}
            {isReplaying && (
              <button
                className="replay-board-control"
                onClick={stopReplay}
                aria-label="Stop replay"
              >
                Ⅱ REPLAYING {replayIndex}/{directionsForReplay.length} · STOP
              </button>
            )}
          </div>
        </div>

        {!bestRecord ? (
          <footer className="game-bottom-bar">
            <button
              className="bottom-action"
              onClick={reset}
              disabled={run.directions.length === 0 || submitting || animating}
            >
              <span className="bottom-action-icon">↻</span>
              <span>Restart</span>
              <kbd>R</kbd>
            </button>
            <div className="bottom-dpad" aria-label="Directional controls">
              <button
                onClick={() => move('LEFT')}
                aria-label="Slide left"
                disabled={submitting || animating || gameOver}
              >
                ←
              </button>
              <button
                onClick={() => move('UP')}
                aria-label="Slide up"
                disabled={submitting || animating || gameOver}
              >
                ↑
              </button>
              <button
                onClick={() => move('DOWN')}
                aria-label="Slide down"
                disabled={submitting || animating || gameOver}
              >
                ↓
              </button>
              <button
                onClick={() => move('RIGHT')}
                aria-label="Slide right"
                disabled={submitting || animating || gameOver}
              >
                →
              </button>
            </div>
            <button
              className="bottom-action bottom-action-right"
              onClick={undo}
              disabled={
                run.history.length === 0 || submitting || animating || gameOver
              }
            >
              <span className="bottom-action-icon">↶</span>
              <span>Undo</span>
              <kbd>U</kbd>
            </button>
          </footer>
        ) : victoryOpen ? (
          <div
            className="victory-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="victory-title"
          >
            <section className="victory-panel">
              <div className="victory-topline">
                <div className="victory-icon">✓</div>
                <div>
                  <p className="eyebrow">WAYPOINT REACHED</p>
                  <h2 id="victory-title">Route complete</h2>
                </div>
                <div className="victory-score">
                  <strong>{bestRecord.moves}</strong>
                  <span>MOVES</span>
                </div>
                <button
                  className="modal-close"
                  onClick={() => setVictoryOpen(false)}
                  aria-label="Close result"
                >
                  ×
                </button>
              </div>
              <RouteReveal
                rows={data.level.rows}
                cols={data.level.cols}
                start={data.level.start}
                goal={data.level.goal}
                grid={data.level.grid}
                directions={bestRecord.turnDirections}
              />
              <div className="result-facts">
                <div>
                  <span>PAR DELTA</span>
                  <strong className={parDelta < 0 ? 'score-better' : ''}>
                    {parDelta > 0 ? '+' : ''}
                    {parDelta === 0 ? 'EVEN' : parDelta}
                  </strong>
                </div>
                <div>
                  <span>TIME</span>
                  <strong>{formatTime(bestRecord.timeMs)}</strong>
                </div>
                <div>
                  <span>STREAK</span>
                  <strong>✦ {streak.currentStreak} DAYS</strong>
                </div>
                {result?.rank !== null && result?.rank !== undefined && (
                  <div>
                    <span>RANK</span>
                    <strong>#{result.rank}</strong>
                  </div>
                )}
              </div>

              {error && <p className="inline-error">{error}</p>}

              <div className="victory-actions">
                <button
                  className="button button-primary"
                  onClick={shareResult}
                  disabled={sharing || shared || !data.userId}
                >
                  {!data.userId
                    ? 'Sign in to share'
                    : shared
                      ? '✓ Shared to Comments'
                      : sharing
                        ? 'Posting…'
                        : '↗ Share to Comments'}
                </button>
                <button
                  className="button button-quiet"
                  onClick={isReplaying ? stopReplay : startReplay}
                  disabled={directionsForReplay.length === 0}
                >
                  {isReplaying
                    ? `Ⅱ Stop Replay · ${replayIndex}/${directionsForReplay.length}`
                    : '▷ Replay Path (Slow)'}
                </button>
              </div>

              <div
                className="replay-sequence"
                aria-label="Recorded turn sequence"
              >
                {directionsForReplay.map((direction, index) => (
                  <span
                    className={
                      isReplaying && replayIndex === index + 1
                        ? 'replay-turn replay-turn-active'
                        : 'replay-turn'
                    }
                    key={`${direction}-${index}`}
                  >
                    <b>{index + 1}</b>
                    {ARROWS[direction]}
                  </span>
                ))}
                <span className="replay-target">🎯</span>
              </div>

              <div className="leaderboard">
                <div className="leaderboard-heading">
                  <h3>Today’s leaderboard</h3>
                  <span>
                    {solvers} SOLVER{solvers === 1 ? '' : 'S'}
                  </span>
                </div>
                {leaderboard.length === 0 ? (
                  <p className="empty-leaderboard">
                    You’re the first on the board.
                  </p>
                ) : (
                  <ol>
                    {leaderboard.slice(0, 10).map((entry) => (
                      <li
                        className={
                          entry.username === bestRecord.username
                            ? 'leaderboard-self'
                            : ''
                        }
                        key={`${entry.rank}-${entry.username}`}
                      >
                        <span className="leader-rank">
                          {entry.rank.toString().padStart(2, '0')}
                        </span>
                        <span className="leader-name">{entry.username}</span>
                        <span className="leader-moves">
                          {entry.moves} MOVES
                        </span>
                        <span className="leader-time">
                          {formatTime(entry.timeMs)}
                        </span>
                      </li>
                    ))}
                  </ol>
                )}
              </div>
            </section>
          </div>
        ) : (
          <button
            className="button button-quiet view-result-button"
            onClick={() => {
              if (isReplaying) stopReplay();
              setVictoryOpen(true);
            }}
          >
            View today’s result · {bestRecord.moves} moves
          </button>
        )}

        {error && !bestRecord && <p className="inline-error">{error}</p>}
        {failedRun && !bestRecord && (
          <button
            className="button button-primary retry-submit"
            onClick={() => {
              busyRef.current = true;
              void submitRun(failedRun);
            }}
            disabled={submitting}
          >
            Retry result submission
          </button>
        )}

        <footer className="game-footer">
          <span>
            PARLINE SYSTEMS <i /> DAILY SEED {data.seed}
          </span>
          <span>SLIDE. STOP. SOLVE.</span>
        </footer>

        {gameOver && !bestRecord && (
          <div
            className="game-over-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="game-over-title"
          >
            <section className="game-over-panel">
              <span className="game-over-mark" aria-hidden="true">
                ↗
              </span>
              <p className="eyebrow">ROUTE TERMINATED</p>
              <h2 id="game-over-title">Edge collision</h2>
              <p>
                The character reached the board edge. Restart the route and try
                a different direction.
              </p>
              <button className="button button-primary" onClick={reset}>
                ↻ Restart route
              </button>
            </section>
          </div>
        )}

        {rulesOpen && (
          <div
            className="rules-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="rules-title"
            onClick={() => setRulesOpen(false)}
          >
            <section
              className="rules-panel"
              onClick={(event) => event.stopPropagation()}
            >
              <button
                className="modal-close"
                onClick={() => setRulesOpen(false)}
                aria-label="Close controls"
              >
                ×
              </button>
              <p className="eyebrow">HOW TO PLAY</p>
              <h2 id="rules-title">Slide. Stop. Solve.</h2>
              <p>
                Slide in a direction until a block or the board edge stops you.
                Reach the goal in as few moves as possible.
              </p>
              <p className="rules-controls">
                SWIPE THE BOARD <span>·</span> ARROWS / WASD
              </p>
              <button
                className="button button-primary"
                onClick={() => setRulesOpen(false)}
              >
                Back to puzzle
              </button>
            </section>
          </div>
        )}
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
