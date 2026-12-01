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
import { playGameSound } from './gameAudio';
import {
  getCareerObstacleCells,
  getMovingBlockCells,
  getRotatingProjectileCells,
  isTimingGateOpen,
  simulateCareerSlide,
  simulateSlide,
  type CellType,
  type Direction,
  type Point,
} from '../shared/parlineEngine';
import type {
  CareerInitResponse,
  CareerLevelSummary,
  CareerSubmitResponse,
} from '../shared/api';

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

const ARROWS: Record<Direction, string> = {
  UP: '↑',
  DOWN: '↓',
  LEFT: '←',
  RIGHT: '→',
};

const levelPositions = Array.from({ length: 20 }, (_, index) => {
  const rowFromBottom = Math.floor(index / 4);
  return {
    level: index + 1,
    gridRow: 5 - rowFromBottom,
    gridColumn: rowFromBottom % 2 === 0 ? (index % 4) + 1 : 4 - (index % 4),
  };
});

type RunState = {
  position: Point;
  grid: CellType[][];
  waypoints: Point[];
  directions: Direction[];
  moveTimesMs: number[];
  brokenBlocks: number[];
  history: Array<{
    position: Point;
    grid: CellType[][];
    waypoints: Point[];
    directions: Direction[];
    moveTimesMs: number[];
    brokenBlocks: number[];
  }>;
};

type BoardEffect = {
  type: 'wall' | 'edge' | 'goal' | 'teleport';
  sequence: number;
};

function makeRun(level: CareerLevelSummary): RunState {
  return {
    position: level.start,
    grid: level.grid,
    waypoints: [],
    directions: [],
    moveTimesMs: [],
    brokenBlocks: [],
    history: [],
  };
}

function formatTime(timeMs: number): string {
  const seconds = Math.floor(timeMs / 1000);
  return `${Math.floor(seconds / 60)
    .toString()
    .padStart(2, '0')}:${(seconds % 60).toString().padStart(2, '0')}`;
}

export function App() {
  const [data, setData] = useState<CareerInitResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [practiceMode, setPracticeMode] = useState(false);
  const [selected, setSelected] = useState(1);
  const [selectedChapter, setSelectedChapter] = useState<1 | 2>(1);
  const [screen, setScreen] = useState<'map' | 'play' | 'result'>('map');
  const [run, setRun] = useState<RunState | null>(null);
  const runRef = useRef<RunState | null>(null);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [result, setResult] = useState<CareerSubmitResponse | null>(null);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [animationMs, setAnimationMs] = useState(0);
  const [animating, setAnimating] = useState(false);
  const [gameOver, setGameOver] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [boardEffect, setBoardEffect] = useState<BoardEffect | null>(null);
  const startedAtRef = useRef(0);
  const busyRef = useRef(false);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const effectSequenceRef = useRef(0);
  const effectTimerRef = useRef<number | null>(null);

  const setCurrentRun = useCallback((next: RunState) => {
    runRef.current = next;
    setRun(next);
  }, []);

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

  useEffect(() => {
    let active = true;
    void fetch('/api/career/init')
      .then(async (response) => {
        if (!response.ok)
          throw new Error(`Could not load career (HTTP ${response.status})`);
        return (await response.json()) as CareerInitResponse;
      })
      .then((payload) => {
        if (!active) return;
        setData(payload);
        setPracticeMode(!payload.userId);
        const nextSelected =
          payload.levels.find((level) => level.unlocked && !level.cleared)
            ?.level ?? 1;
        setSelected(nextSelected);
        setSelectedChapter(nextSelected > 20 ? 2 : 1);
      })
      .catch((loadError: unknown) => {
        if (active)
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Unable to load career mode'
          );
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [loadAttempt]);

  useEffect(() => {
    if (screen !== 'play' || submitting || gameOver) return;
    const timer = window.setInterval(
      () => setElapsedMs(Date.now() - startedAtRef.current),
      selected > 20 ? 80 : 1000
    );
    return () => window.clearInterval(timer);
  }, [gameOver, screen, selected, submitting]);

  const submit = useCallback(
    async (
      level: CareerLevelSummary,
      directions: Direction[],
      moveTimesMs: number[]
    ) => {
      if (busyRef.current) return;
      busyRef.current = true;
      setSubmitting(true);
      setError('');
      const timeMs = Math.max(0, Date.now() - startedAtRef.current);
      try {
        if (!data?.userId || practiceMode) {
          const currentLevel = data?.levels.find(
            (item) => item.level === level.level
          );
          const record = {
            level: level.level,
            moves: directions.length,
            timeMs,
            turnDirections: directions,
            moveTimesMs,
          };
          const isNewClear = !currentLevel?.cleared;
          const clearedCount = (data?.clearedCount ?? 0) + Number(isNewClear);
          const practiceResult: CareerSubmitResponse = {
            type: 'career-submit',
            level: record,
            clearedCount,
            par: level.par,
            parComparison:
              directions.length < level.par
                ? 'UNDER_PAR'
                : directions.length === level.par
                  ? 'AT_PAR'
                  : 'OVER_PAR',
          };
          setPracticeMode(true);
          playGameSound('complete', soundEnabled);
          setResult(practiceResult);
          setElapsedMs(timeMs);
          setData((current) =>
            current
              ? {
                  ...current,
                  clearedCount,
                  levels: current.levels.map((item) =>
                    item.level === level.level
                      ? { ...item, cleared: true, best: record }
                      : item.level === level.level + 1
                        ? { ...item, unlocked: true }
                        : item
                  ),
                }
              : current
          );
          setScreen('result');
          return;
        }

        const response = await fetch('/api/career/submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            level: level.level,
            moves: directions,
            moveTimesMs,
            timeMs,
          }),
        });
        const body = (await response.json()) as
          CareerSubmitResponse | { message?: string };
        if (!response.ok)
          throw new Error(
            'message' in body && body.message
              ? body.message
              : 'Could not save career level'
          );
        setResult(body as CareerSubmitResponse);
        playGameSound('complete', soundEnabled);
        setElapsedMs(timeMs);
        setData((current) =>
          current
            ? {
                ...current,
                clearedCount: (body as CareerSubmitResponse).clearedCount,
                levels: current.levels.map((item) =>
                  item.level === level.level
                    ? {
                        ...item,
                        cleared: true,
                        best: (body as CareerSubmitResponse).level,
                        unlocked: true,
                      }
                    : item.level === level.level + 1
                      ? { ...item, unlocked: true }
                      : item
                ),
              }
            : current
        );
        setScreen('result');
      } catch (submitError) {
        setError(
          submitError instanceof Error
            ? submitError.message
            : 'Could not save career level'
        );
      } finally {
        setSubmitting(false);
        busyRef.current = false;
      }
    },
    [data, practiceMode, soundEnabled]
  );

  const move = useCallback(
    (direction: Direction) => {
      if (
        !data ||
        !runRef.current ||
        screen !== 'play' ||
        busyRef.current ||
        gameOver
      )
        return;
      const level = data.levels[selected - 1];
      if (!level) return;
      const current = runRef.current;
      if (
        current.position.r === level.goal.r &&
        current.position.c === level.goal.c
      )
        return;

      const moveTimeMs = Date.now() - startedAtRef.current;
      const slide =
        level.chapter === 2
          ? simulateCareerSlide(
              current.position,
              direction,
              current.grid,
              level,
              moveTimeMs,
              current.brokenBlocks
            )
          : {
              ...simulateSlide(
                current.position,
                direction,
                current.grid,
                level.goal
              ),
              brokenBlocks: current.brokenBlocks,
            };
      if (slide.status === 'NO_OP') {
        return;
      }
      playGameSound('slide', soundEnabled);

      const snapshot = {
        position: current.position,
        grid: current.grid,
        waypoints: current.waypoints,
        directions: current.directions,
        moveTimesMs: current.moveTimesMs,
        brokenBlocks: current.brokenBlocks,
      };
      const next: RunState = {
        position: slide.position,
        grid: slide.nextGrid,
        waypoints: [...current.waypoints, slide.position],
        directions: [...current.directions, direction],
        moveTimesMs: [...current.moveTimesMs, moveTimeMs],
        brokenBlocks: slide.brokenBlocks,
        history: [...current.history, snapshot],
      };
      const duration = Math.max(100, slide.traversedPath.length * 52);
      const teleported = Boolean(slide.teleports?.length);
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
          busyRef.current = false;
          void submit(level, next.directions, next.moveTimesMs);
        } else if (teleported) {
          playGameSound('teleport', soundEnabled);
          showBoardEffect('teleport');
          busyRef.current = false;
        } else {
          playGameSound('wall', soundEnabled);
          showBoardEffect('wall');
          busyRef.current = false;
        }
      }, duration);
    },
    [
      data,
      gameOver,
      screen,
      selected,
      setCurrentRun,
      showBoardEffect,
      soundEnabled,
      submit,
    ]
  );

  useEffect(() => {
    const keyHandler = (event: KeyboardEvent) => {
      const direction = KEYS[event.key];
      if (!direction) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
      )
        return;
      event.preventDefault();
      move(direction);
    };
    window.addEventListener('keydown', keyHandler, true);
    return () => window.removeEventListener('keydown', keyHandler, true);
  }, [move]);

  const startLevel = useCallback(
    (level: CareerLevelSummary) => {
      if (!level.unlocked) {
        setError(`Complete Level ${level.level - 1} to unlock this route`);
        window.setTimeout(() => setError(''), 2400);
        return;
      }
      startedAtRef.current = Date.now();
      setElapsedMs(0);
      setError('');
      setFeedback('');
      setGameOver(false);
      setResult(null);
      setSelected(level.level);
      setSelectedChapter(level.chapter);
      setCurrentRun(makeRun(level));
      setScreen('play');
    },
    [setCurrentRun]
  );

  const undo = () => {
    if (!runRef.current || busyRef.current) return;
    const current = runRef.current;
    const previous = current.history.at(-1);
    if (!previous) return;
    setCurrentRun({ ...previous, history: current.history.slice(0, -1) });
  };

  const reset = useCallback(() => {
    if (!data || busyRef.current) return;
    const level = data.levels[selected - 1];
    if (!level) return;
    startedAtRef.current = Date.now();
    setElapsedMs(0);
    setError('');
    setFeedback('');
    setGameOver(false);
    setCurrentRun(makeRun(level));
  }, [data, selected, setCurrentRun]);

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

  if (!data) {
    return (
      <main className="career-shell career-loading" aria-live="polite">
        {loading ? (
          <span className="loading-mark" aria-label="Loading career" />
        ) : (
          <section className="career-load-error">
            <p className="eyebrow">CAREER UNAVAILABLE</p>
            <h1>Could not load your journey</h1>
            <p>{error || 'The career service did not return level data.'}</p>
            <button
              className="career-start-button career-result-next"
              onClick={() => {
                setError('');
                setLoading(true);
                setLoadAttempt((attempt) => attempt + 1);
              }}
            >
              Try again
            </button>
          </section>
        )}
      </main>
    );
  }

  if (screen === 'play' && run) {
    const level = data.levels[selected - 1]!;
    const careerLevel = level;
    const activeMovingCells =
      level.chapter === 2 ? getMovingBlockCells(careerLevel, elapsedMs) : [];
    const activeRotatingCells =
      level.chapter === 2
        ? level.rotatingObstacles.flatMap((obstacle) => {
            const cells = getCareerObstacleCells(careerLevel, elapsedMs);
            return cells.filter(
              (point) =>
                Math.abs(point.r - obstacle.center.r) +
                  Math.abs(point.c - obstacle.center.c) <=
                obstacle.armLength
            );
          })
        : [];
    const activeProjectileCells =
      level.chapter === 2
        ? getRotatingProjectileCells(careerLevel, elapsedMs)
        : [];
    return (
      <main className="game-shell game-shell-immersive career-play-shell">
        <div className="game-frame">
          <header className="game-nav">
            <button
              className="career-play-back"
              onClick={() => setScreen('map')}
              aria-label="Back to career map"
            >
              ‹
            </button>
            <span className="career-play-kicker">
              CHAPTER {level.chapter} ·{' '}
              {level.chapter === 1 ? 'FIRST LIGHT' : 'CLOCKWORK CIRCUIT'}
              {practiceMode ? ' · PRACTICE' : ''}
            </span>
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
                <p className="eyebrow">GAME MENU</p>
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
                  Slide until a wall stops you. Avoid the board edge and reach
                  the goal.
                </p>
              </section>
            )}
            <span className="career-play-lives">
              {result ? '✓' : '◆'} {level.level}
            </span>
          </header>
          <section className="level-heading">
            <p className="level-overline">
              LEVEL {level.level.toString().padStart(2, '0')} <span>·</span>{' '}
              DIFFICULTY ⚡ {level.difficulty}
            </p>
            <h1>
              {level.chapter === 2 ? 'Read the rhythm' : 'Find the route'}
            </h1>
            <div className="level-hud">
              <span>
                MOVE <b>{run.directions.length.toString().padStart(2, '0')}</b>
                <i>/</i> PAR <b>{level.par.toString().padStart(2, '0')}</b>
              </span>
              <span className="hud-time">{formatTime(elapsedMs)}</span>
            </div>
            {level.chapter === 2 && (
              <p className="mechanic-legend">
                {level.movingBlocks.length > 0 && <span>◆ Moving</span>}
                {level.rotatingObstacles.length > 0 && <span>✣ Rotating</span>}
                {level.rotatingProjectiles.length > 0 && (
                  <span>✦ Projectile</span>
                )}
                {level.teleportPairs.length > 0 && <span>⟡ Teleports</span>}
                {level.breakableBlocks.length > 0 && <span>▧ Breakable</span>}
                {level.timingGates.length > 0 && (
                  <span>
                    ◉ Gate ·{' '}
                    {level.timingGates.some((gate) =>
                      isTimingGateOpen(gate, elapsedMs)
                    )
                      ? 'OPEN'
                      : 'CLOSED'}
                  </span>
                )}
              </p>
            )}
          </section>

          <div className="board-stage">
            <div
              className={`board-wrap ${feedback ? 'board-wrap-alert' : ''}`}
              onPointerDown={handlePointerDown}
              onPointerUp={handlePointerUp}
              onPointerCancel={() => {
                swipeStartRef.current = null;
              }}
              role="application"
              aria-label="Career puzzle board"
              style={{
                aspectRatio: `${level.cols} / ${level.rows}`,
                gridTemplateColumns: `repeat(${level.cols}, minmax(0, 1fr))`,
                gridTemplateRows: `repeat(${level.rows}, minmax(0, 1fr))`,
              }}
            >
              {level.grid.map((row, r) =>
                row.map((_initialCell, c) => {
                  const cell = run.grid[r]?.[c] ?? 'EMPTY';
                  const isStart = level.start.r === r && level.start.c === c;
                  const isGoal = level.goal.r === r && level.goal.c === c;
                  const isPlayer = run.position.r === r && run.position.c === c;
                  const moving = activeMovingCells.some(
                    (point) => point.r === r && point.c === c
                  );
                  const rotating = activeRotatingCells.some(
                    (point) => point.r === r && point.c === c
                  );
                  const projectile = activeProjectileCells.some(
                    (point) => point.r === r && point.c === c
                  );
                  const projectileCenter = level.rotatingProjectiles.some(
                    (item) => item.center.r === r && item.center.c === c
                  );
                  const teleportPairIndex = level.teleportPairs.findIndex(
                    ({ first, second }) =>
                      (first.r === r && first.c === c) ||
                      (second.r === r && second.c === c)
                  );
                  const teleportLabel =
                    teleportPairIndex >= 0
                      ? level.teleportPairs[teleportPairIndex]!.first.r === r &&
                        level.teleportPairs[teleportPairIndex]!.first.c === c
                        ? 'A'
                        : 'B'
                      : null;
                  const breakableIndex = level.breakableBlocks.findIndex(
                    (point) => point.r === r && point.c === c
                  );
                  const breakable =
                    breakableIndex >= 0 &&
                    !run.brokenBlocks.includes(breakableIndex);
                  const gate = level.timingGates.find(
                    (item) => item.position.r === r && item.position.c === c
                  );
                  const gateOpen = gate
                    ? isTimingGateOpen(gate, elapsedMs)
                    : false;
                  return (
                    <div
                      className={[
                        'board-cell',
                        cell === 'WALL' ? 'cell-wall' : '',
                        moving ? 'cell-moving-block' : '',
                        rotating ? 'cell-rotating-block' : '',
                        projectile ? 'cell-rotating-projectile' : '',
                        projectileCenter ? 'cell-projectile-center' : '',
                        teleportLabel ? 'cell-teleport-port' : '',
                        breakable ? 'cell-breakable-block' : '',
                        gate
                          ? gateOpen
                            ? 'cell-gate-open'
                            : 'cell-gate-closed'
                          : '',
                      ].join(' ')}
                      key={`${r}-${c}`}
                      style={{ gridRow: r + 1, gridColumn: c + 1 }}
                      title={
                        moving
                          ? 'Moving block'
                          : rotating
                            ? 'Rotating obstacle'
                            : projectile
                              ? 'Rotating projectile'
                              : teleportLabel
                                ? `Teleport port ${teleportLabel}`
                                : breakable
                                  ? 'Breakable block'
                                  : gate
                                    ? `Timing gate ${gateOpen ? 'open' : 'closed'}`
                                    : undefined
                      }
                    >
                      {cell === 'WALL' && <span className="wall-mark" />}
                      {moving && <span className="moving-block-mark">◆</span>}
                      {rotating && (
                        <span className="rotating-block-mark">✣</span>
                      )}
                      {projectile && (
                        <span className="rotating-projectile-mark">✦</span>
                      )}
                      {projectileCenter && (
                        <span className="projectile-center-mark">⊙</span>
                      )}
                      {teleportLabel && (
                        <span className="teleport-port-mark">
                          {teleportLabel}
                        </span>
                      )}
                      {breakable && (
                        <span className="breakable-block-mark">▧</span>
                      )}
                      {gate && (
                        <span className="timing-gate-mark">
                          {gateOpen ? '◉' : '⊗'}
                        </span>
                      )}
                      {isStart && !isPlayer && (
                        <span className="start-mark">S</span>
                      )}
                      {isGoal && (
                        <span className="goal-mark" aria-label="Goal" />
                      )}
                    </div>
                  );
                })
              )}
              <span
                className={`player-node player-node-flying player-node-facing-${(run.directions.at(-1) ?? 'UP').toLowerCase()}`}
                aria-label="Player"
                style={{
                  left: `${((run.position.c + 0.5) / level.cols) * 100}%`,
                  top: `${((run.position.r + 0.5) / level.rows) * 100}%`,
                  transform: `translate(-50%, -50%) rotate(${
                    { UP: 0, RIGHT: 90, DOWN: 180, LEFT: 270 }[
                      run.directions.at(-1) ?? 'UP'
                    ]
                  }deg)`,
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
              {feedback && <div className="board-feedback">{feedback}</div>}
              {submitting && (
                <div className="board-feedback board-feedback-sync">
                  SAVING ROUTE…
                </div>
              )}
            </div>
          </div>

          <footer className="game-bottom-bar">
            <button
              className="bottom-action"
              onClick={reset}
              disabled={
                run.directions.length === 0 ||
                submitting ||
                animating ||
                gameOver
              }
            >
              <span className="bottom-action-icon">↻</span>
              <span>Restart</span>
            </button>
            <div className="bottom-dpad" aria-label="Directional controls">
              {(['LEFT', 'UP', 'DOWN', 'RIGHT'] as Direction[]).map(
                (direction) => (
                  <button
                    key={direction}
                    onClick={() => move(direction)}
                    aria-label={`Slide ${direction.toLowerCase()}`}
                    disabled={submitting || animating || gameOver}
                  >
                    {ARROWS[direction]}
                  </button>
                )
              )}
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
            </button>
          </footer>
        </div>
        {error && (
          <div className="career-play-error">
            <p>{error}</p>
            {run.position.r === level.goal.r &&
              run.position.c === level.goal.c &&
              !practiceMode && (
                <button
                  className="career-result-map"
                  onClick={() =>
                    void submit(level, run.directions, run.moveTimesMs)
                  }
                  disabled={submitting}
                >
                  Retry saving result
                </button>
              )}
          </div>
        )}
        {gameOver && (
          <div
            className="game-over-overlay"
            role="dialog"
            aria-modal="true"
            aria-labelledby="career-game-over-title"
          >
            <section className="game-over-panel">
              <span className="game-over-mark" aria-hidden="true">
                ↗
              </span>
              <p className="eyebrow">ROUTE TERMINATED</p>
              <h2 id="career-game-over-title">Edge collision</h2>
              <p>
                The character reached the board edge. Restart this level and
                plot a different route.
              </p>
              <button className="button button-primary" onClick={reset}>
                ↻ Restart level
              </button>
              <button
                className="game-over-secondary"
                onClick={() => {
                  setGameOver(false);
                  setScreen('map');
                }}
              >
                Back to Journey
              </button>
            </section>
          </div>
        )}
      </main>
    );
  }

  if (screen === 'result' && result) {
    const level = data.levels[selected - 1]!;
    return (
      <main className="career-shell career-result-shell">
        <section className="career-result-card">
          <div className="career-result-mark">✓</div>
          <p className="eyebrow">LEVEL {level.level} CLEARED</p>
          <h1>Route complete</h1>
          {run && (
            <RouteReveal
              rows={level.rows}
              cols={level.cols}
              start={level.start}
              goal={level.goal}
              grid={level.grid}
              directions={result.level.turnDirections}
              waypointOverrides={run.waypoints}
            />
          )}
          <div className="career-result-stats">
            <div>
              <span>MOVES</span>
              <strong>{result.level.moves}</strong>
            </div>
            <div>
              <span>PAR</span>
              <strong>{result.par}</strong>
            </div>
            <div>
              <span>TIME</span>
              <strong>{formatTime(result.level.timeMs)}</strong>
            </div>
          </div>
          <p className="career-result-delta">
            {result.parComparison.replaceAll('_', ' ')}
          </p>
          {practiceMode && (
            <p className="career-result-delta">
              Practice run · progress lasts for this session only
            </p>
          )}
          <button
            className="career-start-button career-result-next"
            onClick={() => {
              const next = data.levels[selected];
              if (next) startLevel(next);
              else setScreen('map');
            }}
          >
            {selected < 40 ? 'Play next level' : 'Back to chapter'}
          </button>
          <button
            className="career-result-map"
            onClick={() => setScreen('map')}
          >
            View journey map
          </button>
        </section>
      </main>
    );
  }

  const selectedChapterLevels = data.levels.filter(
    (level) => level.chapter === selectedChapter
  );
  const chapterTarget =
    selectedChapterLevels.find((level) => level.unlocked && !level.cleared) ??
    selectedChapterLevels.find((level) => level.unlocked) ??
    selectedChapterLevels[0]!;
  const displayedLevel =
    data.levels[selected - 1]?.chapter === selectedChapter
      ? data.levels[selected - 1]!
      : chapterTarget;

  return (
    <main className="career-shell">
      <div className="career-frame">
        <header className="career-header">
          <button
            className="career-back"
            onClick={() => history.back()}
            aria-label="Back"
          >
            ‹
          </button>
          <div className="career-title">
            <h1>Journey</h1>
            <div className="chapter-switcher" aria-label="Career chapters">
              {data.chapters.map((chapter) => (
                <button
                  className={
                    selectedChapter === chapter.number ? 'chapter-active' : ''
                  }
                  key={chapter.number}
                  onClick={() => {
                    setSelectedChapter(chapter.number);
                    const firstLevel = data.levels.find(
                      (item) =>
                        item.level >= chapter.firstLevel &&
                        item.level <= chapter.lastLevel &&
                        item.unlocked &&
                        !item.cleared
                    );
                    const lastUnlocked = data.levels.findLast(
                      (item) =>
                        item.level >= chapter.firstLevel &&
                        item.level <= chapter.lastLevel &&
                        item.unlocked
                    );
                    const target = firstLevel ?? lastUnlocked;
                    if (target) setSelected(target.level);
                    setError('');
                  }}
                  aria-pressed={selectedChapter === chapter.number}
                >
                  {chapter.number}. {chapter.title}
                </button>
              ))}
            </div>
          </div>
          <span className="career-profile">
            <span>♥</span> {data.clearedCount}
          </span>
        </header>

        <section
          className="career-map-section"
          aria-label={`Chapter ${selectedChapter} levels`}
        >
          <div className="career-map">
            <svg
              className="career-route"
              viewBox="0 0 400 500"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {levelPositions.slice(0, -1).map((position, index) => {
                const next = levelPositions[index + 1];
                if (!next) return null;
                const x1 = 50 + (position.gridColumn - 1) * 100;
                const y1 = 50 + (position.gridRow - 1) * 100;
                const x2 = 50 + (next.gridColumn - 1) * 100;
                const y2 = 50 + (next.gridRow - 1) * 100;
                const level = data.levels[index + (selectedChapter - 1) * 20]!;
                return (
                  <line
                    className={level.cleared ? 'career-route-open' : ''}
                    key={position.level}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                  />
                );
              })}
            </svg>
            {levelPositions.map(
              ({ level: chapterLevel, gridRow, gridColumn }) => {
                const level = chapterLevel + (selectedChapter - 1) * 20;
                const item = data.levels[level - 1]!;
                return (
                  <button
                    className={[
                      'career-level',
                      item.cleared
                        ? 'career-level-cleared'
                        : item.unlocked
                          ? 'career-level-current'
                          : 'career-level-locked',
                      selected === level ? 'career-level-selected' : '',
                    ].join(' ')}
                    key={level}
                    style={{ gridRow, gridColumn }}
                    onClick={() => {
                      setSelected(level);
                      if (item.unlocked) startLevel(item);
                      else
                        setError(
                          `Level ${level} unlocks after the earlier routes.`
                        );
                    }}
                    aria-label={`Level ${level}${item.cleared ? ', cleared' : item.unlocked ? ', available' : ', locked'}`}
                  >
                    {item.cleared ? '✓' : level}
                  </button>
                );
              }
            )}
          </div>
        </section>

        <section className="career-chapter-card">
          <p>CHAPTER {selectedChapter}</p>
          <h2>{selectedChapter === 1 ? 'First Light' : 'Clockwork Circuit'}</h2>
          <span>
            Levels {(selectedChapter - 1) * 20 + 1} to {selectedChapter * 20}
          </span>
          <span>
            {
              data.levels.filter(
                (item) => item.chapter === selectedChapter && item.cleared
              ).length
            }{' '}
            cleared
          </span>
          <small>
            {displayedLevel.cleared
              ? `Level ${displayedLevel.level} cleared`
              : `Level ${displayedLevel.level} · ${displayedLevel.unlocked ? 'Ready to play' : 'Locked'}`}
          </small>
          <small className="career-difficulty">
            DIFFICULTY <b>⚡ {displayedLevel.difficulty}</b>
          </small>
          <button
            className="career-start-button career-result-next"
            onClick={() => {
              if (chapterTarget.unlocked) startLevel(chapterTarget);
              else
                setError('Clear all First Light routes to unlock Chapter 2.');
            }}
            disabled={!chapterTarget.unlocked}
          >
            {chapterTarget.unlocked
              ? `PLAY ${chapterTarget.level}`
              : 'CLEAR CHAPTER 1 TO UNLOCK'}
          </button>
        </section>

        {error && <p className="career-notice">{error}</p>}

        <nav className="career-tabs" aria-label="Game sections">
          <button onClick={() => history.back()}>
            <span>⌂</span>Home
          </button>
          <button className="career-tab-active" aria-current="page">
            <span>⌁</span>Journey
          </button>
          <button onClick={() => location.reload()}>
            <span>▦</span>Daily
          </button>
          <button>
            <span>♜</span>Arena
          </button>
          <button>
            <span>♧</span>Creators
          </button>
        </nav>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
