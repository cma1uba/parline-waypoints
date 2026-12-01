import './index.css';

import { requestExpandedMode } from '@devvit/web/client';
import {
  StrictMode,
  useEffect,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createRoot } from 'react-dom/client';
import type { ParlineInitResponse } from '../shared/api';

function prettyDate(seed: string): string {
  return new Intl.DateTimeFormat('en', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${seed}T00:00:00.000Z`));
}

export function Splash() {
  const [puzzle, setPuzzle] = useState<ParlineInitResponse | null>(null);
  const [error, setError] = useState('');
  const [launching, setLaunching] = useState(false);
  const [screen, setScreen] = useState<'intro' | 'lobby' | 'career'>('intro');
  const [selectedLevel, setSelectedLevel] = useState(1);
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    void fetch('/api/init')
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(
            `Could not load today’s puzzle (HTTP ${response.status})`
          );
        }
        return (await response.json()) as ParlineInitResponse;
      })
      .then((data) => {
        if (active) setPuzzle(data);
      })
      .catch((loadError: unknown) => {
        if (active) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : 'Unable to load today’s puzzle.'
          );
        }
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => setScreen('lobby'), 1800);
    return () => window.clearTimeout(timer);
  }, []);

  const launch = async (event: ReactMouseEvent<HTMLButtonElement>) => {
    setLaunching(true);
    setError('');
    try {
      await requestExpandedMode(event.nativeEvent, 'game');
    } catch (launchError) {
      setLaunching(false);
      setError(
        launchError instanceof Error
          ? launchError.message
          : 'Could not open the daily challenge. Please try again.'
      );
    }
  };

  const launchCareer = async (event: ReactMouseEvent<HTMLButtonElement>) => {
    setLaunching(true);
    setError('');
    try {
      await requestExpandedMode(event.nativeEvent, 'career');
    } catch (launchError) {
      setLaunching(false);
      setError(
        launchError instanceof Error
          ? launchError.message
          : 'Could not open Career mode. Please try again.'
      );
    }
  };

  const showComingSoon = (mode: string) => {
    setNotice(`${mode} is coming soon.`);
    window.setTimeout(() => setNotice(''), 2400);
  };

  const levelPositions = Array.from({ length: 20 }, (_, index) => {
    const level = index + 1;
    const rowFromBottom = Math.floor(index / 4);
    return {
      level,
      gridRow: 5 - rowFromBottom,
      gridColumn: rowFromBottom % 2 === 0 ? (index % 4) + 1 : 4 - (index % 4),
    };
  });

  if (screen === 'career') {
    return (
      <main className="career-shell">
        <div className="career-frame">
          <header className="career-header">
            <button
              className="career-back"
              onClick={() => setScreen('lobby')}
              aria-label="Back to game modes"
            >
              ‹
            </button>
            <div className="career-title">
              <h1>Journey</h1>
              <button
                className="chapter-select"
                onClick={() => showComingSoon('More chapters')}
              >
                Chapter 1 <span>·</span> First Light <b>⌄</b>
              </button>
            </div>
            <span className="career-profile" aria-label="Current streak">
              <span>♥</span> {puzzle?.streak.currentStreak ?? 0}
            </span>
          </header>

          <section className="career-map-section" aria-label="Chapter levels">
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
                  return (
                    <line
                      className={index === 0 ? 'career-route-open' : ''}
                      key={position.level}
                      x1={x1}
                      y1={y1}
                      x2={x2}
                      y2={y2}
                    />
                  );
                })}
              </svg>
              {levelPositions.map(({ level, gridRow, gridColumn }) => {
                const isCurrent = level === 1;
                const isSelected = selectedLevel === level;
                return (
                  <button
                    className={[
                      'career-level',
                      isCurrent
                        ? 'career-level-current'
                        : 'career-level-locked',
                      isSelected ? 'career-level-selected' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    key={level}
                    style={{ gridRow, gridColumn }}
                    onClick={() => {
                      setSelectedLevel(level);
                      if (level !== 1) {
                        setNotice(
                          `Level ${level} unlocks after the earlier routes.`
                        );
                        window.setTimeout(() => setNotice(''), 2400);
                      }
                    }}
                    aria-label={`Level ${level}${isCurrent ? ', next level' : ', locked'}`}
                    aria-current={isSelected ? 'step' : undefined}
                  >
                    {level}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="career-chapter-card">
            <p>CHAPTER 1</p>
            <h2>First Light</h2>
            <span>Levels 1 to 20</span>
            <span>0 cleared</span>
            <small>
              {selectedLevel === 1
                ? 'Your journey starts here'
                : `Level ${selectedLevel} · Complete earlier routes to unlock`}
            </small>
            <button
              className="career-start-button"
              disabled
              title="Career level gameplay is coming soon"
            >
              CAREER LEVELS COMING SOON
            </button>
          </section>

          {notice && <p className="career-notice">{notice}</p>}

          <nav className="career-tabs" aria-label="Game sections">
            <button onClick={() => setScreen('lobby')}>
              <span>⌂</span>Home
            </button>
            <button className="career-tab-active" aria-current="page">
              <span>⌁</span>Journey
            </button>
            <button onClick={launch} disabled={!puzzle || launching}>
              <span>▦</span>Daily
            </button>
            <button onClick={() => showComingSoon('Arena')}>
              <span>♜</span>Arena
            </button>
            <button onClick={() => showComingSoon('Creators')}>
              <span>♧</span>Creators
            </button>
          </nav>
        </div>
      </main>
    );
  }

  if (screen === 'intro') {
    return (
      <main className="title-screen" aria-label="Parline-Waypoints">
        <div className="title-screen-grid" aria-hidden="true">
          <span className="title-route title-route-one" />
          <span className="title-route title-route-two" />
          <span className="title-node title-node-start">S</span>
          <span className="title-node title-node-capacitor">✦</span>
          <span className="title-node title-node-goal">◎</span>
        </div>
        <div className="title-screen-content">
          <span className="title-emblem" aria-hidden="true">
            P<span />
          </span>
          <p className="eyebrow">DAILY WAYPOINT PUZZLE</p>
          <h1>
            PARLINE
            <span>WAYPOINTS</span>
          </h1>
          <div className="title-loading-track">
            <span />
          </div>
          <p className="title-caption">SLIDE. STOP. SOLVE.</p>
          <button className="title-skip" onClick={() => setScreen('lobby')}>
            Skip intro <span aria-hidden="true">→</span>
          </button>
        </div>
        <div className="title-screen-footer">
          <span>PUZZLE SYSTEM ONLINE</span>
          <span>
            {puzzle
              ? prettyDate(puzzle.seed).toUpperCase()
              : 'LOADING DAILY GRID'}
          </span>
        </div>
      </main>
    );
  }

  return (
    <main className="lobby-shell">
      <div className="lobby-frame">
        <header className="lobby-header">
          <div className="lobby-brand">
            <span className="brand-glyph" aria-hidden="true">
              P<span />
            </span>
            <div>
              <p className="eyebrow">PARLINE SYSTEMS</p>
              <h1>WAYPOINTS</h1>
            </div>
          </div>
          <span className="lobby-profile" aria-label="Player profile">
            <span>✦</span>
            {puzzle?.streak.currentStreak ?? 0}
          </span>
        </header>

        <section className="lobby-feature">
          <div className="lobby-feature-copy">
            <p className="eyebrow">UP NEXT · DAILY CHALLENGE</p>
            <strong className="lobby-par">
              {puzzle ? puzzle.level.par : '—'}
            </strong>
            <p className="lobby-feature-date">
              {puzzle ? prettyDate(puzzle.seed) : 'Loading today’s level'}
            </p>
            <span className="lobby-feature-meta">
              <i /> {puzzle?.solved ? 'RESULT SAVED' : 'NEW GRID READY'}
            </span>
          </div>
          <div className="lobby-mini-board" aria-hidden="true">
            {puzzle?.level.grid.map((row, r) =>
              row.map((cell, c) => {
                const start =
                  puzzle.level.start.r === r && puzzle.level.start.c === c;
                const goal =
                  puzzle.level.goal.r === r && puzzle.level.goal.c === c;
                return (
                  <span
                    className={[
                      'mini-cell',
                      cell === 'WALL' ? 'mini-wall' : '',
                      start ? 'mini-start' : '',
                      goal ? 'mini-goal' : '',
                    ].join(' ')}
                    key={`${r}-${c}`}
                  />
                );
              })
            )}
          </div>
        </section>

        <button
          className="lobby-continue"
          onClick={launch}
          disabled={!puzzle || launching}
        >
          <span className="continue-play-icon">▶</span>
          {launching
            ? 'Opening challenge…'
            : puzzle?.solved
              ? 'View today’s result'
              : 'Play daily challenge'}
          <span className="continue-arrow">→</span>
        </button>

        <section className="lobby-modes">
          <div className="lobby-section-heading">
            <h2>GAME MODES</h2>
            <span>CHOOSE YOUR ROUTE</span>
          </div>
          <button
            className="mode-row"
            onClick={launchCareer}
            disabled={launching}
          >
            <span className="mode-icon mode-icon-career">⌁</span>
            <span className="mode-copy">
              <b>Career mode</b>
              <small>Progress through a series of waypoint routes</small>
            </span>
            <span className="mode-tag">JOURNEY</span>
            <span className="mode-chevron">›</span>
          </button>
          <button
            className="mode-row"
            onClick={launch}
            disabled={!puzzle || launching}
          >
            <span className="mode-icon mode-icon-daily">▦</span>
            <span className="mode-copy">
              <b>Daily challenge</b>
              <small>One shared puzzle, refreshed every day</small>
            </span>
            <span className="mode-tag">TODAY</span>
            <span className="mode-chevron">›</span>
          </button>
          <button
            className="mode-row"
            onClick={() => showComingSoon('Puzzle creator')}
          >
            <span className="mode-icon mode-icon-create">＋</span>
            <span className="mode-copy">
              <b>Make a puzzle</b>
              <small>Build a route and share it with players</small>
            </span>
            <span className="mode-badge">SOON</span>
            <span className="mode-chevron">›</span>
          </button>
          <button
            className="mode-row"
            onClick={() => showComingSoon('Community puzzles')}
          >
            <span className="mode-icon mode-icon-community">◇</span>
            <span className="mode-copy">
              <b>Community puzzles</b>
              <small>Play routes created by other players</small>
            </span>
            <span className="mode-badge">SOON</span>
            <span className="mode-chevron">›</span>
          </button>
        </section>

        {error && <p className="inline-error lobby-error">{error}</p>}
        {notice && <p className="lobby-notice">{notice}</p>}

        <footer className="lobby-footer">
          <span>DAILY SEED {puzzle?.seed ?? '—'}</span>
          <span>
            SLIDE <i /> STOP <i /> SOLVE
          </span>
        </footer>
      </div>
    </main>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Splash />
  </StrictMode>
);
