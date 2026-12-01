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
import type {
  DailyChallengeInitResponse,
  DailyChallengeLeaderboardEntry,
  DailyChallengeSolveResponse,
} from '../shared/api';
import { DAILY_CHALLENGE_DURATION_MS } from '../shared/dailyChallenge';
import { getDailyChallengeLevel, simulateSlide } from '../shared/parlineEngine';
import type { CellType, Direction, Point } from '../shared/parlineEngine';
import { playGameSound } from './gameAudio';

type DailyLevel = NonNullable<DailyChallengeInitResponse['level']>;

type Snapshot = {
  position: Point;
  grid: CellType[][];
  waypoints: Point[];
  directions: Direction[];
};

type RunState = Snapshot & {
  history: Snapshot[];
};

type BoardEffect = {
  type: 'wall' | 'edge' | 'goal';
  sequence: number;
};

const DIRECTIONS: Direction[] = ['LEFT', 'UP', 'DOWN', 'RIGHT'];
const ARROWS: Record<Direction, string> = {
  UP: '↑',
  DOWN: '↓',
  LEFT: '←',
  RIGHT: '→',
};
const KEYS: Record<string, Direction> = {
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

function initialRun(level: DailyLevel): RunState {
  return {
    position: level.start,
    grid: level.grid,
    waypoints: [],
    directions: [],
    history: [],
  };
}

function formatClock(timeMs: number): string {
  const totalSeconds = Math.ceil(timeMs / 1000);
  return `${Math.floor(totalSeconds / 60)
    .toString()
    .padStart(2, '0')}:${(totalSeconds % 60).toString().padStart(2, '0')}`;
}

function prettyDate(seed: string): string {
  return new Intl.DateTimeFormat('en', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${seed}T00:00:00.000Z`));
}

export function DailyChallenge() {
  const [challenge, setChallenge] = useState<DailyChallengeInitResponse | null>(
    null
  );
  const [level, setLevel] = useState<DailyLevel | null>(null);
  const [run, setRun] = useState<RunState | null>(null);
  const runRef = useRef<RunState | null>(null);
  const [round, setRound] = useState(1);
  const [puzzlesSolved, setPuzzlesSolved] = useState(0);
  const [leaderboard, setLeaderboard] = useState<
    DailyChallengeLeaderboardEntry[]
  >([]);
  const [participants, setParticipants] = useState(0);
  const [rank, setRank] = useState<number | null>(null);
  const [remainingMs, setRemainingMs] = useState(DAILY_CHALLENGE_DURATION_MS);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [ended, setEnded] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [error, setError] = useState('');
  const [failedMoves, setFailedMoves] = useState<Direction[] | null>(null);
  const [animationMs, setAnimationMs] = useState(0);
  const [animating, setAnimating] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [boardEffect, setBoardEffect] = useState<BoardEffect | null>(null);
  const deadlineRef = useRef(0);
  const busyRef = useRef(false);
  const endedRef = useRef(false);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const effectSequenceRef = useRef(0);
  const effectTimerRef = useRef<number | null>(null);

  const showBoardEffect = useCallback((type: BoardEffect['type']) => {
    if (effectTimerRef.current !== null) {
      window.clearTimeout(effectTimerRef.current);
    }
    setBoardEffect({ type, sequence: ++effectSequenceRef.current });
    effectTimerRef.current = window.setTimeout(() => {
      setBoardEffect(null);
      effectTimerRef.current = null;
    }, 420);
  }, []);

  useEffect(
    () => () => {
      if (effectTimerRef.current !== null) {
        window.clearTimeout(effectTimerRef.current);
      }
    },
    []
  );

  const setCurrentRun = useCallback((next: RunState | null) => {
    runRef.current = next;
    setRun(next);
  }, []);

  const applyChallenge = useCallback(
    (payload: DailyChallengeInitResponse) => {
      setChallenge(payload);
      setRound(payload.round);
      setPuzzlesSolved(payload.puzzlesSolved);
      setLeaderboard(payload.leaderboard);
      setParticipants(payload.participants);
      setRank(payload.rank);
      setRemainingMs(payload.remainingMs);
      deadlineRef.current = Date.now() + payload.remainingMs;
      endedRef.current = payload.ended;
      setEnded(payload.ended);
      setLevel(payload.level);
      setCurrentRun(payload.level ? initialRun(payload.level) : null);
    },
    [setCurrentRun]
  );

  const refreshFinalLeaderboard = useCallback(async () => {
    try {
      const response = await fetch('/api/daily-challenge/init');
      if (!response.ok) {
        throw new Error(
          `Could not refresh leaderboard (HTTP ${response.status})`
        );
      }
      const payload = (await response.json()) as DailyChallengeInitResponse;
      setPuzzlesSolved(payload.puzzlesSolved);
      setLeaderboard(payload.leaderboard);
      setParticipants(payload.participants);
      setRank(payload.rank);
    } catch (refreshError) {
      setError(
        refreshError instanceof Error
          ? refreshError.message
          : 'Could not refresh the final leaderboard.'
      );
    }
  }, []);

  const finishChallenge = useCallback(() => {
    if (endedRef.current) return;
    endedRef.current = true;
    busyRef.current = false;
    setEnded(true);
    setRemainingMs(0);
    void refreshFinalLeaderboard();
  }, [refreshFinalLeaderboard]);

  useEffect(() => {
    let active = true;
    void fetch('/api/daily-challenge/init')
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(
            `Could not start Daily Challenge (HTTP ${response.status})`
          );
        }
        return (await response.json()) as DailyChallengeInitResponse;
      })
      .then((payload) => {
        if (active) applyChallenge(payload);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Unable to start the Daily Challenge.'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [applyChallenge]);

  useEffect(() => {
    if (!challenge || ended) return;
    const timer = window.setInterval(() => {
      const next = Math.max(0, deadlineRef.current - Date.now());
      setRemainingMs(next);
      if (next === 0) finishChallenge();
    }, 100);
    return () => window.clearInterval(timer);
  }, [challenge, ended, finishChallenge]);

  const completePuzzle = useCallback(
    async (moves: Direction[], currentRound: number) => {
      if (!challenge || endedRef.current) {
        finishChallenge();
        return;
      }

      if (!challenge.userId) {
        playGameSound('complete', soundEnabled);
        const nextRound = currentRound + 1;
        const nextLevel = getDailyChallengeLevel(challenge.seed, nextRound);
        setPuzzlesSolved((count) => count + 1);
        setRound(nextRound);
        setLevel(nextLevel);
        setCurrentRun(initialRun(nextLevel));
        setError('');
        setFailedMoves(null);
        busyRef.current = false;
        return;
      }

      setSubmitting(true);
      setError('');
      try {
        const response = await fetch('/api/daily-challenge/solve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            seed: challenge.seed,
            round: currentRound,
            moves,
          }),
        });
        const body = (await response.json()) as
          DailyChallengeSolveResponse | { message?: string };
        if (!response.ok) {
          if (
            'message' in body &&
            body.message?.toLowerCase().includes('expired')
          ) {
            finishChallenge();
            return;
          }
          if (
            response.status === 409 &&
            'message' in body &&
            body.message?.toLowerCase().includes('already submitted')
          ) {
            const latest = await fetch('/api/daily-challenge/init');
            if (!latest.ok) {
              throw new Error(
                `Could not resume challenge after submission (HTTP ${latest.status})`
              );
            }
            applyChallenge((await latest.json()) as DailyChallengeInitResponse);
            return;
          }
          throw new Error(
            'message' in body && body.message
              ? body.message
              : 'Could not record this puzzle.'
          );
        }

        const solved = body as DailyChallengeSolveResponse;
        playGameSound('complete', soundEnabled);
        setRound(solved.round);
        setPuzzlesSolved(solved.puzzlesSolved);
        setLeaderboard(solved.leaderboard);
        setParticipants(solved.participants);
        setRank(solved.rank);
        setRemainingMs(solved.remainingMs);
        deadlineRef.current = Date.now() + solved.remainingMs;
        endedRef.current = solved.ended;
        setEnded(solved.ended);
        setLevel(solved.level);
        setCurrentRun(solved.level ? initialRun(solved.level) : null);
        setFailedMoves(null);
        setError('');
        if (!solved.level) {
          endedRef.current = true;
          setEnded(true);
        }
      } catch (submitError) {
        setError(
          submitError instanceof Error
            ? submitError.message
            : 'Could not record this puzzle.'
        );
        setFailedMoves(moves);
      } finally {
        setSubmitting(false);
        busyRef.current = false;
      }
    },
    [applyChallenge, challenge, finishChallenge, setCurrentRun, soundEnabled]
  );

  const move = useCallback(
    (direction: Direction) => {
      if (
        !level ||
        !runRef.current ||
        (runRef.current.position.r === level.goal.r &&
          runRef.current.position.c === level.goal.c) ||
        ended ||
        endedRef.current ||
        submitting ||
        busyRef.current ||
        gameOver ||
        failedMoves !== null
      ) {
        return;
      }

      const current = runRef.current;
      const slide = simulateSlide(
        current.position,
        direction,
        current.grid,
        level.goal
      );
      if (slide.status === 'NO_OP') return;
      playGameSound('slide', soundEnabled);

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
      busyRef.current = true;
      setAnimating(true);
      window.setTimeout(() => {
        setAnimating(false);
        if (slide.status === 'OUT_OF_BOUNDS') {
          playGameSound('edge', soundEnabled);
          showBoardEffect('edge');
          setGameOver(true);
          busyRef.current = false;
        } else if (slide.status === 'GOAL') {
          playGameSound('goal', soundEnabled);
          showBoardEffect('goal');
          void completePuzzle(next.directions, round);
        } else {
          playGameSound('wall', soundEnabled);
          showBoardEffect('wall');
          busyRef.current = false;
        }
      }, duration);
    },
    [
      completePuzzle,
      ended,
      failedMoves,
      gameOver,
      level,
      round,
      setCurrentRun,
      showBoardEffect,
      soundEnabled,
      submitting,
    ]
  );

  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      ) {
        return;
      }
      const direction = KEYS[event.key];
      if (!direction) return;
      event.preventDefault();
      move(direction);
    };
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, [move]);

  const undo = () => {
    if (!runRef.current || busyRef.current || submitting || ended || gameOver) {
      return;
    }
    const current = runRef.current;
    const previous = current.history.at(-1);
    if (!previous) return;
    setCurrentRun({
      ...previous,
      history: current.history.slice(0, -1),
    });
    setError('');
    setFailedMoves(null);
  };

  const reset = () => {
    if (!level || busyRef.current || submitting || ended) return;
    setGameOver(false);
    setCurrentRun(initialRun(level));
    setError('');
    setFailedMoves(null);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    swipeStartRef.current = { x: event.clientX, y: event.clientY };
  };

  const handlePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
    move(
      Math.abs(dx) > Math.abs(dy)
        ? dx > 0
          ? 'RIGHT'
          : 'LEFT'
        : dy > 0
          ? 'DOWN'
          : 'UP'
    );
  };

  if (loading) {
    return (
      <main className="game-shell game-shell-immersive">
        <div className="loading-mark" aria-label="Starting timed challenge" />
      </main>
    );
  }

  if (!challenge) {
    return (
      <main className="game-shell game-shell-immersive">
        <section className="error-card">
          <p className="eyebrow">DAILY CHALLENGE UNAVAILABLE</p>
          <h1>Could not start the challenge</h1>
          <p>{error}</p>
          <button
            className="button button-primary"
            onClick={() => location.reload()}
          >
            Try again
          </button>
        </section>
      </main>
    );
  }

  const progress = (remainingMs / challenge.durationMs) * 100;
  if (ended || !level || !run) {
    return (
      <main className="game-shell game-shell-immersive timed-daily-shell">
        <section className="timed-result-panel" aria-live="polite">
          <p className="eyebrow">
            DAILY CHALLENGE · {prettyDate(challenge.seed)}
          </p>
          <p className="daily-result-twist">
            TODAY&apos;S TWIST: <strong>{challenge.twist.name}</strong>
          </p>
          <div className="timed-result-icon">⌛</div>
          <h1>Time’s up</h1>
          <p className="timed-result-score">
            You solved <strong>{puzzlesSolved}</strong>{' '}
            {puzzlesSolved === 1 ? 'puzzle' : 'puzzles'}
          </p>
          <p className="timed-result-rank">
            {challenge.userId
              ? rank
                ? `Your rank today: #${rank}`
                : 'Your score is not ranked yet'
              : 'Sign in to appear on today’s leaderboard'}
          </p>
          {error && <p className="inline-error">{error}</p>}
          <div className="timed-leaderboard">
            <header>
              <h2>Today’s rankings</h2>
              <span>{participants} PLAYERS</span>
            </header>
            {leaderboard.length === 0 ? (
              <p className="empty-leaderboard">
                No ranked scores yet. Be the first to compete!
              </p>
            ) : (
              <ol>
                {leaderboard.map((entry) => (
                  <li
                    className={entry.isYou ? 'timed-leaderboard-you' : ''}
                    key={`${entry.rank}-${entry.username}`}
                  >
                    <span className="timed-rank">
                      {entry.rank.toString().padStart(2, '0')}
                    </span>
                    <span className="timed-name">
                      {entry.username}
                      {entry.isYou ? ' (you)' : ''}
                    </span>
                    <strong>
                      {entry.puzzlesSolved}{' '}
                      {entry.puzzlesSolved === 1 ? 'puzzle' : 'puzzles'}
                    </strong>
                  </li>
                ))}
              </ol>
            )}
          </div>
          <p className="timed-tiebreak">
            Rankings are based on puzzles solved; equal scores are ordered by
            who reached their score first.
          </p>
          <button
            className="button button-quiet"
            onClick={() => location.reload()}
          >
            Close challenge
          </button>
        </section>
      </main>
    );
  }

  return (
    <main className="game-shell game-shell-immersive timed-daily-shell">
      <div className="game-frame">
        <header className="game-nav">
          <div className="game-nav-brand" aria-label="Parline-Waypoints">
            <span className="game-back-mark">‹</span>
            <span>PARLINE</span>
          </div>
          <div className="game-nav-actions">
            <span className="timed-round">PUZZLE {round}</span>
            <button
              className="game-menu-button"
              onClick={() => setMenuOpen((open) => !open)}
              aria-label={menuOpen ? 'Close game menu' : 'Open game menu'}
              aria-expanded={menuOpen}
              aria-haspopup="dialog"
            >
              <span aria-hidden="true">{menuOpen ? '×' : '☰'}</span>
            </button>
            {menuOpen && (
              <section
                className="game-menu-panel"
                role="dialog"
                aria-label="Game menu"
              >
                <p className="eyebrow">CHALLENGE MENU</p>
                <button
                  className="game-menu-sound"
                  onClick={() => {
                    const next = !soundEnabled;
                    setSoundEnabled(next);
                    playGameSound('toggle', next);
                  }}
                  aria-pressed={soundEnabled}
                >
                  <span className="game-menu-sound-icon" aria-hidden="true">
                    {soundEnabled ? '🔊' : '🔇'}
                  </span>
                  <span>
                    <strong>Sound effects</strong>
                    <small>{soundEnabled ? 'On' : 'Off'}</small>
                  </span>
                  <span className="game-menu-switch" aria-hidden="true">
                    <i className={soundEnabled ? 'game-menu-switch-on' : ''} />
                  </span>
                </button>
                <p className="game-menu-hint">
                  Solve as many sliding puzzles as you can before the
                  five-minute timer ends.
                </p>
              </section>
            )}
          </div>
        </header>

        <section className="level-heading timed-heading">
          <p className="level-overline">
            DAILY SPRINT <span>·</span>{' '}
            {prettyDate(challenge.seed).toUpperCase()}
          </p>
          <div className="timed-daily-meta">
            <p className="timed-twist-card">
              <span>DAILY TWIST</span>
              <strong>{challenge.twist.name}</strong>
              <small>{challenge.twist.description}</small>
            </p>
            <p className="timed-stage">
              FIELD {level.cols} × {level.rows}
              <span>·</span>
              STAGE {Math.min(4, Math.floor((round - 1) / 4) + 1)}
            </p>
          </div>
          <h1>Solve as many as you can</h1>
          <div className="timed-scorebar">
            <div>
              <span>PUZZLES SOLVED</span>
              <strong>{puzzlesSolved}</strong>
            </div>
            <div className="timed-countdown" aria-live="off">
              <span>TIME LEFT</span>
              <strong className={remainingMs <= 30_000 ? 'timed-urgent' : ''}>
                {formatClock(remainingMs)}
              </strong>
            </div>
          </div>
          <div
            className="timed-progress"
            role="progressbar"
            aria-label="Time remaining"
            aria-valuemin={0}
            aria-valuemax={challenge.durationMs}
            aria-valuenow={remainingMs}
          >
            <span
              style={{ width: `${Math.max(0, Math.min(100, progress))}%` }}
            />
          </div>
          {!challenge.userId && (
            <p className="timed-practice-note">
              Practice run · sign in to join the leaderboard
            </p>
          )}
        </section>

        <div className="board-stage timed-board-stage">
          <div
            className="board-wrap timed-board"
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => {
              swipeStartRef.current = null;
            }}
            role="application"
            aria-label="Daily timed puzzle board. Swipe or use the arrow keys to slide."
            tabIndex={0}
            style={{
              aspectRatio: `${level.cols} / ${level.rows}`,
              gridTemplateColumns: `repeat(${level.cols}, minmax(0, 1fr))`,
              gridTemplateRows: `repeat(${level.rows}, minmax(0, 1fr))`,
            }}
          >
            {level.grid.map((row, r) =>
              row.map((_cell, c) => {
                const cell = run.grid[r]?.[c] ?? 'EMPTY';
                const isStart = level.start.r === r && level.start.c === c;
                const isGoal = level.goal.r === r && level.goal.c === c;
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
              className="player-node player-node-flying"
              aria-label="Player"
              style={{
                left: `${((run.position.c + 0.5) / level.cols) * 100}%`,
                top: `${((run.position.r + 0.5) / level.rows) * 100}%`,
                transitionDuration: `${animationMs}ms`,
              }}
            >
              ▲
            </span>
            {boardEffect && (
              <span
                key={boardEffect.sequence}
                className={`board-impact board-impact-${boardEffect.type}`}
                aria-hidden="true"
              />
            )}
            {submitting && (
              <div className="board-feedback board-feedback-sync">
                LOADING NEXT PUZZLE…
              </div>
            )}
          </div>
        </div>

        <footer className="game-bottom-bar timed-controls">
          <button
            className="bottom-action"
            onClick={reset}
            disabled={run.directions.length === 0 || submitting || animating}
          >
            <span className="bottom-action-icon">↻</span>
            <span>Restart</span>
          </button>
          <div className="bottom-dpad" aria-label="Directional controls">
            {DIRECTIONS.map((direction) => (
              <button
                key={direction}
                onClick={() => move(direction)}
                aria-label={`Slide ${direction.toLowerCase()}`}
                disabled={
                  submitting || animating || ended || failedMoves !== null
                }
              >
                {ARROWS[direction]}
              </button>
            ))}
          </div>
          <button
            className="bottom-action bottom-action-right"
            onClick={undo}
            disabled={run.history.length === 0 || submitting || animating}
          >
            <span className="bottom-action-icon">↶</span>
            <span>Undo</span>
          </button>
        </footer>
        {error && <p className="inline-error timed-error">{error}</p>}
        {failedMoves && (
          <button
            className="button button-primary retry-submit"
            onClick={() => {
              busyRef.current = true;
              void completePuzzle(failedMoves, round);
            }}
            disabled={submitting || ended}
          >
            Retry recording puzzle
          </button>
        )}
        {gameOver && (
          <div
            className="game-over-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="timed-game-over-title"
          >
            <section className="game-over-panel">
              <span className="game-over-mark" aria-hidden="true">
                ↗
              </span>
              <p className="eyebrow">PUZZLE FAILED</p>
              <h2 id="timed-game-over-title">Edge collision</h2>
              <p>This puzzle does not count. Restart it and keep your timer.</p>
              <button className="button button-primary" onClick={reset}>
                Restart puzzle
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
    <DailyChallenge />
  </StrictMode>
);
