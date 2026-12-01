import { Hono } from 'hono';
import { context, redis, reddit } from '@devvit/web/server';
import {
  generateCareerLevel,
  generateDailyLevel,
  getDailyChallengeLevel,
  getDailyChallengeTwist,
  simulateCareerSlide,
  simulateSlide,
  type CareerLevelData,
  type Direction,
  type LevelData,
  type Point,
} from '../../shared/parlineEngine';
import {
  DAILY_CHALLENGE_DURATION_MS,
  dailyChallengeRankScore,
} from '../../shared/dailyChallenge';
import type {
  DecrementResponse,
  IncrementResponse,
  LeaderboardEntry,
  ParlineInitResponse,
  ShareCommentResponse,
  CareerInitResponse,
  CareerLevelRecord,
  CareerLevelSummary,
  CareerSubmitResponse,
  StreakRecord,
  SubmitResponse,
  SolvedRecord,
  DailyChallengeInitResponse,
  DailyChallengeLeaderboardEntry,
  DailyChallengeSolveResponse,
} from '../../shared/api';

type ErrorResponse = {
  status: 'error';
  message: string;
};

const DIRECTIONS: ReadonlySet<string> = new Set([
  'UP',
  'DOWN',
  'LEFT',
  'RIGHT',
]);
const MAX_SUBMITTED_MOVES = 1000;
const MAX_TIME_MS = 999_999_999;
const TIME_SCORE_FACTOR = 1_000_000_000;
const MAX_TRANSACTION_ATTEMPTS = 5;
const DAILY_CHALLENGE_KEY_TTL_SECONDS = 48 * 60 * 60;

type DailyChallengeSession = {
  seed: string;
  startedAtMs: number;
  expiresAtMs: number;
  round: number;
  puzzlesSolved: number;
  username: string;
};

type DailyChallengeScore = {
  username: string;
  puzzlesSolved: number;
  timeToScoreMs: number;
};

export const api = new Hono();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isDateSeed(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }

  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function readStreak(value: string | undefined): StreakRecord {
  if (!value) {
    return { currentStreak: 0, lastDate: null };
  }

  const parsed: unknown = JSON.parse(value);
  if (
    !isRecord(parsed) ||
    typeof parsed.currentStreak !== 'number' ||
    typeof parsed.lastDate !== 'string'
  ) {
    throw new Error('Stored streak record has an invalid shape');
  }

  return {
    currentStreak: parsed.currentStreak,
    lastDate: parsed.lastDate,
  };
}

function readSolvedRecord(value: string | undefined): SolvedRecord | null {
  if (!value) {
    return null;
  }

  const parsed: unknown = JSON.parse(value);
  if (
    !isRecord(parsed) ||
    typeof parsed.seed !== 'string' ||
    typeof parsed.userId !== 'string' ||
    typeof parsed.username !== 'string' ||
    typeof parsed.moves !== 'number' ||
    typeof parsed.timeMs !== 'number' ||
    !Array.isArray(parsed.turnDirections) ||
    !parsed.turnDirections.every(
      (direction) => typeof direction === 'string' && DIRECTIONS.has(direction)
    )
  ) {
    throw new Error('Stored solved record has an invalid shape');
  }

  return parsed as SolvedRecord;
}

function serializeLevel(level: LevelData): Omit<LevelData, 'solutionPath'> {
  const { solutionPath: _solutionPath, ...publicLevel } = level;
  return publicLevel;
}

const CAREER_LEVEL_COUNT = 40;

function readCareerProgress(value: string | undefined): CareerLevelRecord[] {
  if (!value) return [];
  const parsed: unknown = JSON.parse(value);
  if (!Array.isArray(parsed)) {
    throw new Error('Stored career progress has an invalid shape');
  }

  return parsed.filter((entry): entry is CareerLevelRecord => {
    if (!isRecord(entry)) return false;
    return (
      typeof entry.level === 'number' &&
      Number.isInteger(entry.level) &&
      entry.level >= 1 &&
      entry.level <= CAREER_LEVEL_COUNT &&
      typeof entry.moves === 'number' &&
      typeof entry.timeMs === 'number' &&
      Array.isArray(entry.turnDirections) &&
      (entry.moveTimesMs === undefined ||
        (Array.isArray(entry.moveTimesMs) &&
          entry.moveTimesMs.every(
            (time) => typeof time === 'number' && Number.isSafeInteger(time)
          ))) &&
      entry.turnDirections.every(
        (direction) =>
          typeof direction === 'string' && DIRECTIONS.has(direction)
      )
    );
  });
}

function isBetterCareerRun(
  candidate: CareerLevelRecord,
  existing: CareerLevelRecord
): boolean {
  return (
    candidate.moves < existing.moves ||
    (candidate.moves === existing.moves && candidate.timeMs < existing.timeMs)
  );
}

async function getLeaderboard(seed: string): Promise<LeaderboardEntry[]> {
  const rankedMembers = await redis.zRange(`parline:lb:${seed}`, 0, 9);
  const entries = await Promise.all(
    rankedMembers.map(async ({ member }, index) => {
      const record = readSolvedRecord(
        await redis.get(`parline:solved:${seed}:${member}`)
      );
      if (!record) {
        return null;
      }

      return {
        rank: index + 1,
        username: record.username,
        moves: record.moves,
        timeMs: record.timeMs,
      };
    })
  );

  return entries.filter((entry): entry is LeaderboardEntry => entry !== null);
}

function readDailyChallengeSession(
  value: string | undefined
): DailyChallengeSession | null {
  if (!value) return null;
  const parsed: unknown = JSON.parse(value);
  if (
    !isRecord(parsed) ||
    typeof parsed.seed !== 'string' ||
    typeof parsed.startedAtMs !== 'number' ||
    typeof parsed.expiresAtMs !== 'number' ||
    typeof parsed.round !== 'number' ||
    typeof parsed.puzzlesSolved !== 'number' ||
    typeof parsed.username !== 'string'
  ) {
    throw new Error('Stored Daily Challenge session has an invalid shape');
  }
  return parsed as DailyChallengeSession;
}

function readDailyChallengeScore(
  value: string | undefined
): DailyChallengeScore | null {
  if (!value) return null;
  const parsed: unknown = JSON.parse(value);
  if (
    !isRecord(parsed) ||
    typeof parsed.username !== 'string' ||
    typeof parsed.puzzlesSolved !== 'number' ||
    typeof parsed.timeToScoreMs !== 'number'
  ) {
    throw new Error('Stored Daily Challenge score has an invalid shape');
  }
  return parsed as DailyChallengeScore;
}

function dailyChallengeScoreKey(seed: string, userId: string): string {
  return `parline:daily-score:${seed}:${userId}`;
}

function dailyChallengeSessionKey(seed: string, userId: string): string {
  return `parline:daily-session:${seed}:${userId}`;
}

function dailyChallengeLeaderboardKey(seed: string): string {
  return `parline:daily-lb:${seed}`;
}

async function getDailyChallengeLeaderboard(
  seed: string,
  userId: string | null
): Promise<{
  entries: DailyChallengeLeaderboardEntry[];
  participants: number;
}> {
  const key = dailyChallengeLeaderboardKey(seed);
  const [rankedMembers, participants] = await Promise.all([
    redis.zRange(key, 0, 9, { by: 'rank' }),
    redis.zCard(key),
  ]);
  const entries = await Promise.all(
    rankedMembers.map(async ({ member }, index) => {
      const score = readDailyChallengeScore(
        await redis.get(dailyChallengeScoreKey(seed, member))
      );
      if (!score) return null;
      return {
        rank: index + 1,
        username: score.username,
        puzzlesSolved: score.puzzlesSolved,
        timeToScoreMs: score.timeToScoreMs,
        isYou: member === userId,
      };
    })
  );
  return {
    entries: entries.filter(
      (entry): entry is DailyChallengeLeaderboardEntry => entry !== null
    ),
    participants,
  };
}

function nextStreak(previous: StreakRecord, seed: string): StreakRecord {
  if (previous.lastDate === seed) {
    return previous;
  }

  const yesterday = new Date(`${seed}T00:00:00.000Z`);
  yesterday.setUTCDate(yesterday.getUTCDate() - 1);
  const yesterdaySeed = yesterday.toISOString().slice(0, 10);

  return {
    currentStreak:
      previous.lastDate === yesterdaySeed ? previous.currentStreak + 1 : 1,
    lastDate: seed,
  };
}

function isBetterRun(candidate: SolvedRecord, existing: SolvedRecord): boolean {
  return (
    candidate.moves < existing.moves ||
    (candidate.moves === existing.moves && candidate.timeMs < existing.timeMs)
  );
}

function verifyRun(
  moves: Direction[],
  level: LevelData
): { position: Point; grid: LevelData['grid'] } | null {
  let position = level.start;
  let grid = level.grid;
  let reachedGoal = false;

  for (let index = 0; index < moves.length; index += 1) {
    if (reachedGoal) {
      return null;
    }

    const result = simulateSlide(position, moves[index]!, grid, level.goal);
    if (result.status === 'OUT_OF_BOUNDS' || result.status === 'NO_OP') {
      return null;
    }
    if (result.status === 'GOAL') {
      reachedGoal = true;
      position = result.position;
      grid = result.nextGrid;
      if (index !== moves.length - 1) {
        return null;
      }
      continue;
    }

    position = result.position;
    grid = result.nextGrid;
  }

  return reachedGoal ? { position, grid } : null;
}

function verifyCareerRun(
  moves: Direction[],
  moveTimesMs: number[] | undefined,
  level: CareerLevelData,
  totalTimeMs: number
): { position: Point; grid: LevelData['grid'] } | null {
  if (level.chapter === 1) {
    return verifyRun(moves, level);
  }
  if (
    !moveTimesMs ||
    moveTimesMs.length !== moves.length ||
    moveTimesMs.some(
      (time, index) =>
        !Number.isSafeInteger(time) ||
        time < 0 ||
        time > totalTimeMs ||
        (index > 0 && time < moveTimesMs[index - 1]!)
    )
  ) {
    return null;
  }

  let position = level.start;
  let grid = level.grid;
  let brokenBlocks: number[] = [];

  for (let index = 0; index < moves.length; index += 1) {
    const result = simulateCareerSlide(
      position,
      moves[index]!,
      grid,
      level,
      moveTimesMs[index]!,
      brokenBlocks
    );
    if (result.status === 'OUT_OF_BOUNDS' || result.status === 'NO_OP') {
      return null;
    }

    position = result.position;
    grid = result.nextGrid;
    brokenBlocks = result.brokenBlocks;
    if (result.status === 'GOAL' && index !== moves.length - 1) {
      return null;
    }
  }

  return position.r === level.goal.r && position.c === level.goal.c
    ? { position, grid }
    : null;
}

api.get('/daily-challenge/init', async (c) => {
  const seed = new Date().toISOString().slice(0, 10);
  const userId = context.userId ?? null;
  const username = context.username ?? null;
  const twist = getDailyChallengeTwist(seed);
  const now = Date.now();
  let session: DailyChallengeSession | null = null;
  let score: DailyChallengeScore | null = null;
  let rank: number | null = null;

  try {
    if (userId) {
      const sessionKey = dailyChallengeSessionKey(seed, userId);
      for (let attempt = 0; attempt < MAX_TRANSACTION_ATTEMPTS; attempt += 1) {
        const transaction = await redis.watch(sessionKey);
        session = readDailyChallengeSession(await redis.get(sessionKey));
        if (session) {
          await transaction.unwatch();
          break;
        }

        const startedAtMs = Date.now();
        session = {
          seed,
          startedAtMs,
          expiresAtMs: startedAtMs + DAILY_CHALLENGE_DURATION_MS,
          round: 1,
          puzzlesSolved: 0,
          username: username ?? 'Player',
        };
        await transaction.multi();
        await transaction.set(sessionKey, JSON.stringify(session));
        await transaction.expire(sessionKey, DAILY_CHALLENGE_KEY_TTL_SECONDS);
        const result = await transaction.exec();
        if (result.length > 0) break;
        session = null;
      }

      if (!session) {
        return c.json<ErrorResponse>(
          {
            status: 'error',
            message: 'Could not start the Daily Challenge; please retry',
          },
          409
        );
      }
      const [scoreValue, userRank] = await Promise.all([
        redis.get(dailyChallengeScoreKey(seed, userId)),
        redis.zRank(dailyChallengeLeaderboardKey(seed), userId),
      ]);
      score = readDailyChallengeScore(scoreValue);
      rank = userRank === undefined ? null : userRank + 1;
    } else {
      session = {
        seed,
        startedAtMs: now,
        expiresAtMs: now + DAILY_CHALLENGE_DURATION_MS,
        round: 1,
        puzzlesSolved: 0,
        username: 'Guest',
      };
    }

    const leaderboard = await getDailyChallengeLeaderboard(seed, userId);
    const ended = Date.now() >= session.expiresAtMs;
    const level = ended
      ? null
      : serializeLevel(getDailyChallengeLevel(seed, session.round));
    return c.json<DailyChallengeInitResponse>({
      type: 'daily-challenge-init',
      seed,
      twist,
      userId,
      username,
      round: session.round,
      level,
      puzzlesSolved: score?.puzzlesSolved ?? session.puzzlesSolved,
      durationMs: DAILY_CHALLENGE_DURATION_MS,
      remainingMs: Math.max(0, session.expiresAtMs - Date.now()),
      ended,
      rank,
      participants: leaderboard.participants,
      leaderboard: leaderboard.entries,
    });
  } catch (error) {
    console.error('API Daily Challenge Init Error:', error);
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Failed to start Daily Challenge' },
      500
    );
  }
});

api.post('/daily-challenge/solve', async (c) => {
  const userId = context.userId;
  if (!userId) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Sign in to enter the Daily leaderboard' },
      401
    );
  }

  let payload: unknown;
  try {
    payload = await c.req.json<unknown>();
  } catch {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Request body must be valid JSON' },
      400
    );
  }
  if (!isRecord(payload)) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Request body must be an object' },
      400
    );
  }

  const { seed, round, moves } = payload;
  if (
    !isDateSeed(seed) ||
    seed !== new Date().toISOString().slice(0, 10) ||
    !Number.isSafeInteger(round) ||
    (round as number) < 1 ||
    !Array.isArray(moves) ||
    moves.length === 0 ||
    moves.length > MAX_SUBMITTED_MOVES ||
    !moves.every(
      (direction) => typeof direction === 'string' && DIRECTIONS.has(direction)
    )
  ) {
    return c.json<ErrorResponse>(
      {
        status: 'error',
        message: 'Invalid daily challenge seed, round, or moves',
      },
      400
    );
  }

  const directions = moves as Direction[];
  const roundNumber = round as number;
  const level = getDailyChallengeLevel(seed, roundNumber);
  const verification = verifyRun(directions, level);
  if (
    !verification ||
    verification.position.r !== level.goal.r ||
    verification.position.c !== level.goal.c
  ) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Puzzle was not solved with a legal route' },
      400
    );
  }

  const sessionKey = dailyChallengeSessionKey(seed, userId);
  const scoreKey = dailyChallengeScoreKey(seed, userId);
  const leaderboardKey = dailyChallengeLeaderboardKey(seed);
  let completedSession: DailyChallengeSession | null = null;
  let completedScore: DailyChallengeScore | null = null;

  try {
    let committed = false;
    for (let attempt = 0; attempt < MAX_TRANSACTION_ATTEMPTS; attempt += 1) {
      const transaction = await redis.watch(
        sessionKey,
        scoreKey,
        leaderboardKey
      );
      const session = readDailyChallengeSession(await redis.get(sessionKey));
      const now = Date.now();
      if (!session || session.seed !== seed) {
        await transaction.unwatch();
        return c.json<ErrorResponse>(
          { status: 'error', message: 'Daily Challenge session not found' },
          409
        );
      }
      if (now >= session.expiresAtMs) {
        await transaction.unwatch();
        return c.json<ErrorResponse>(
          { status: 'error', message: 'Daily Challenge time has expired' },
          409
        );
      }
      if (session.round !== roundNumber) {
        await transaction.unwatch();
        return c.json<ErrorResponse>(
          { status: 'error', message: 'This puzzle was already submitted' },
          409
        );
      }

      const puzzlesSolved = session.puzzlesSolved + 1;
      const timeToScoreMs = Math.min(
        DAILY_CHALLENGE_DURATION_MS,
        now - session.startedAtMs
      );
      completedScore = {
        username: context.username ?? session.username,
        puzzlesSolved,
        timeToScoreMs,
      };
      completedSession = {
        ...session,
        username: completedScore.username,
        round: roundNumber + 1,
        puzzlesSolved,
      };

      await transaction.multi();
      await transaction.set(sessionKey, JSON.stringify(completedSession));
      await transaction.set(scoreKey, JSON.stringify(completedScore));
      await transaction.zAdd(leaderboardKey, {
        member: userId,
        score: dailyChallengeRankScore(puzzlesSolved, timeToScoreMs),
      });
      await transaction.expire(sessionKey, DAILY_CHALLENGE_KEY_TTL_SECONDS);
      await transaction.expire(scoreKey, DAILY_CHALLENGE_KEY_TTL_SECONDS);
      await transaction.expire(leaderboardKey, DAILY_CHALLENGE_KEY_TTL_SECONDS);
      const result = await transaction.exec();
      if (result.length > 0) {
        committed = true;
        break;
      }
    }

    if (!committed || !completedSession || !completedScore) {
      return c.json<ErrorResponse>(
        { status: 'error', message: 'Could not record puzzle; please retry' },
        409
      );
    }

    const [leaderboard, userRank] = await Promise.all([
      getDailyChallengeLeaderboard(seed, userId),
      redis.zRank(leaderboardKey, userId),
    ]);
    const now = Date.now();
    const ended = now >= completedSession.expiresAtMs;
    return c.json<DailyChallengeSolveResponse>({
      type: 'daily-challenge-solved',
      seed,
      twist: getDailyChallengeTwist(seed),
      round: completedSession.round,
      level: ended
        ? null
        : serializeLevel(getDailyChallengeLevel(seed, completedSession.round)),
      puzzlesSolved: completedScore.puzzlesSolved,
      remainingMs: Math.max(0, completedSession.expiresAtMs - now),
      ended,
      rank: userRank === undefined ? null : userRank + 1,
      participants: leaderboard.participants,
      leaderboard: leaderboard.entries,
    });
  } catch (error) {
    console.error(`API Daily Challenge Solve Error for user ${userId}:`, error);
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Failed to record Daily Challenge puzzle' },
      500
    );
  }
});

api.get('/init', async (c) => {
  try {
    const seed = new Date().toISOString().slice(0, 10);
    const userId = context.userId ?? null;
    const username = context.username ?? null;
    const level = generateDailyLevel(seed);
    const [solvedValue, streakValue, solversValue, leaderboard] =
      await Promise.all([
        userId
          ? redis.get(`parline:solved:${seed}:${userId}`)
          : Promise.resolve(undefined),
        userId
          ? redis.get(`parline:streak:${userId}`)
          : Promise.resolve(undefined),
        redis.get(`parline:solvers:${seed}`),
        getLeaderboard(seed),
      ]);

    const solved = readSolvedRecord(solvedValue);
    const streak = readStreak(streakValue);

    return c.json<ParlineInitResponse>({
      type: 'init',
      postId: context.postId ?? null,
      userId,
      username,
      seed,
      level: serializeLevel(level),
      solved,
      streak,
      solvers: Number.parseInt(solversValue ?? '0', 10) || 0,
      leaderboard,
    });
  } catch (error) {
    console.error('API Init Error:', error);
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Failed to initialize Parline-Waypoints' },
      500
    );
  }
});

api.post('/submit', async (c) => {
  const userId = context.userId;
  if (!userId) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Sign in to submit a solved run' },
      401
    );
  }

  let payload: unknown;
  try {
    payload = await c.req.json<unknown>();
  } catch {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Request body must be valid JSON' },
      400
    );
  }

  if (!isRecord(payload)) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Request body must be an object' },
      400
    );
  }

  const { seed, moves, timeMs } = payload;
  if (
    !isDateSeed(seed) ||
    !Array.isArray(moves) ||
    moves.length === 0 ||
    moves.length > MAX_SUBMITTED_MOVES ||
    !moves.every(
      (direction) => typeof direction === 'string' && DIRECTIONS.has(direction)
    ) ||
    typeof timeMs !== 'number' ||
    !Number.isSafeInteger(timeMs) ||
    timeMs < 0 ||
    timeMs > MAX_TIME_MS
  ) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Invalid seed, moves, or timeMs' },
      400
    );
  }
  if (seed !== new Date().toISOString().slice(0, 10)) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Only today’s puzzle can be submitted' },
      400
    );
  }

  const directions = moves as Direction[];
  const level = generateDailyLevel(seed);
  const verification = verifyRun(directions, level);
  if (
    !verification ||
    verification.position.r !== level.goal.r ||
    verification.position.c !== level.goal.c
  ) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Run did not reach the goal legally' },
      400
    );
  }

  const username = context.username ?? 'anonymous';
  const candidate: SolvedRecord = {
    seed,
    userId,
    username,
    moves: directions.length,
    timeMs,
    turnDirections: directions,
  };
  const solvedKey = `parline:solved:${seed}:${userId}`;
  const streakKey = `parline:streak:${userId}`;
  const solversKey = `parline:solvers:${seed}`;
  const leaderboardKey = `parline:lb:${seed}`;
  let storedRecord: SolvedRecord | null = null;
  let streak: StreakRecord | null = null;
  let committed = false;

  try {
    for (let attempt = 0; attempt < MAX_TRANSACTION_ATTEMPTS; attempt += 1) {
      const transaction = await redis.watch(
        solvedKey,
        streakKey,
        solversKey,
        leaderboardKey
      );
      const [solvedValue, streakValue] = await Promise.all([
        redis.get(solvedKey),
        redis.get(streakKey),
      ]);
      const previousRecord = readSolvedRecord(solvedValue);
      const previousStreak = readStreak(streakValue);
      const isFirstSolve = previousRecord === null;
      const improvesBest =
        previousRecord === null || isBetterRun(candidate, previousRecord);
      storedRecord = improvesBest ? candidate : previousRecord;
      streak = nextStreak(previousStreak, seed);

      await transaction.multi();
      if (improvesBest) {
        await transaction.set(solvedKey, JSON.stringify(storedRecord));
        await transaction.zAdd(leaderboardKey, {
          member: userId,
          score: storedRecord.moves * TIME_SCORE_FACTOR + storedRecord.timeMs,
        });
      }
      await transaction.set(streakKey, JSON.stringify(streak));
      if (isFirstSolve) {
        await transaction.incrBy(solversKey, 1);
      }

      const result = await transaction.exec();
      if (result.length > 0) {
        committed = true;
        break;
      }
    }

    if (!committed || !storedRecord || !streak) {
      return c.json<ErrorResponse>(
        { status: 'error', message: 'Run submission conflicted; please retry' },
        409
      );
    }

    const [rank, leaderboard, solversValue] = await Promise.all([
      redis.zRank(leaderboardKey, userId),
      getLeaderboard(seed),
      redis.get(solversKey),
    ]);

    return c.json<SubmitResponse>({
      rank: rank === undefined ? null : rank + 1,
      streak,
      par: level.par,
      moves: directions.length,
      parComparison:
        directions.length < level.par
          ? 'UNDER_PAR'
          : directions.length === level.par
            ? 'AT_PAR'
            : 'OVER_PAR',
      bestRun: storedRecord,
      leaderboard,
      solvers: Number.parseInt(solversValue ?? '0', 10) || 0,
    });
  } catch (error) {
    console.error(`API Submit Error for user ${userId}:`, error);
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Failed to save solved run' },
      500
    );
  }
});

api.post('/share-comment', async (c) => {
  if (!context.userId) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Sign in to share a result' },
      401
    );
  }
  if (!context.postId) {
    return c.json<ErrorResponse>(
      {
        status: 'error',
        message: 'A current Parline-Waypoints post is required',
      },
      400
    );
  }

  let payload: unknown;
  try {
    payload = await c.req.json<unknown>();
  } catch {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Request body must be valid JSON' },
      400
    );
  }

  if (!isRecord(payload)) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Request body must be an object' },
      400
    );
  }

  const { seed, moveCount, par, turnDirections } = payload;
  if (
    !isDateSeed(seed) ||
    !Number.isSafeInteger(moveCount) ||
    (moveCount as number) < 0 ||
    (moveCount as number) > MAX_SUBMITTED_MOVES ||
    !Number.isSafeInteger(par) ||
    (par as number) < 0 ||
    !Array.isArray(turnDirections) ||
    turnDirections.length !== moveCount ||
    !turnDirections.every(
      (direction) => typeof direction === 'string' && DIRECTIONS.has(direction)
    )
  ) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Invalid share summary' },
      400
    );
  }
  if (seed !== new Date().toISOString().slice(0, 10)) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Only today’s result can be shared' },
      400
    );
  }

  const arrows: Record<Direction, string> = {
    UP: '⬆️',
    DOWN: '⬇️',
    LEFT: '⬅️',
    RIGHT: '➡️',
  };
  try {
    const solved = readSolvedRecord(
      await redis.get(`parline:solved:${seed}:${context.userId}`)
    );
    if (!solved) {
      return c.json<ErrorResponse>(
        { status: 'error', message: 'Solve today’s puzzle before sharing' },
        409
      );
    }

    const level = generateDailyLevel(seed);
    if (
      moveCount !== solved.moves ||
      par !== level.par ||
      JSON.stringify(turnDirections) !== JSON.stringify(solved.turnDirections)
    ) {
      return c.json<ErrorResponse>(
        {
          status: 'error',
          message: 'Share summary does not match your saved result',
        },
        400
      );
    }

    const turns = solved.turnDirections.map((direction) => arrows[direction]);
    const text = [
      `Parline-Waypoints: ${solved.moves} moves (par: ${level.par})`,
      `${turns.length > 0 ? `${turns.join(' ')} ` : ''}🎯`,
    ].join('\n');
    const comment = await reddit.submitComment({
      id: context.postId,
      text,
    });

    return c.json<ShareCommentResponse>({
      status: 'success',
      commentId: comment.id,
    });
  } catch (error) {
    console.error(`API Share Comment Error for post ${context.postId}:`, error);
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Failed to post result comment' },
      500
    );
  }
});

api.get('/career/init', async (c) => {
  try {
    const userId = context.userId ?? null;
    let progress: CareerLevelRecord[] = [];

    if (userId) {
      try {
        progress = readCareerProgress(
          await redis.get(`parline:career:${userId}`)
        );
      } catch (error) {
        console.error(
          `API Career Init Progress Error for user ${userId}:`,
          error
        );
      }
    }

    const progressByLevel = new Map(
      progress.map((record) => [record.level, record])
    );
    const clearedCount = progress.length;

    const levels: CareerLevelSummary[] = Array.from(
      { length: CAREER_LEVEL_COUNT },
      (_, index) => {
        const level = index + 1;
        const generatedLevel = generateCareerLevel(level);
        const { solutionPath: _solutionPath, ...publicLevel } = generatedLevel;
        const best = progressByLevel.get(level) ?? null;
        return {
          level,
          ...publicLevel,
          unlocked: level <= clearedCount + 1,
          cleared: best !== null,
          best,
        };
      }
    );

    return c.json<CareerInitResponse>({
      type: 'career-init',
      userId,
      username: context.username ?? null,
      chapters: [
        {
          number: 1,
          title: 'First Light',
          firstLevel: 1,
          lastLevel: 20,
        },
        {
          number: 2,
          title: 'Clockwork Circuit',
          firstLevel: 21,
          lastLevel: 40,
        },
      ],
      levels,
      clearedCount,
    });
  } catch (error) {
    console.error('API Career Init Error:', error);
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Failed to initialize career mode' },
      500
    );
  }
});

api.post('/career/submit', async (c) => {
  const userId = context.userId;
  if (!userId) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Sign in to complete career levels' },
      401
    );
  }

  let payload: unknown;
  try {
    payload = await c.req.json<unknown>();
  } catch {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Request body must be valid JSON' },
      400
    );
  }

  if (!isRecord(payload)) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Request body must be an object' },
      400
    );
  }

  const { level, moves, moveTimesMs, timeMs } = payload;
  if (
    !Number.isSafeInteger(level) ||
    (level as number) < 1 ||
    (level as number) > CAREER_LEVEL_COUNT ||
    !Array.isArray(moves) ||
    moves.length === 0 ||
    moves.length > MAX_SUBMITTED_MOVES ||
    !moves.every(
      (direction) => typeof direction === 'string' && DIRECTIONS.has(direction)
    ) ||
    typeof timeMs !== 'number' ||
    !Number.isSafeInteger(timeMs) ||
    timeMs < 0 ||
    timeMs > MAX_TIME_MS
  ) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Invalid career level, moves, or timeMs' },
      400
    );
  }

  const levelNumber = level as number;
  const directions = moves as Direction[];
  const generatedLevel = generateCareerLevel(levelNumber);
  const normalizedMoveTimes =
    Array.isArray(moveTimesMs) &&
    moveTimesMs.every(
      (time): time is number =>
        typeof time === 'number' && Number.isSafeInteger(time)
    )
      ? moveTimesMs
      : undefined;
  const verification = verifyCareerRun(
    directions,
    normalizedMoveTimes,
    generatedLevel,
    timeMs as number
  );
  if (
    !verification ||
    verification.position.r !== generatedLevel.goal.r ||
    verification.position.c !== generatedLevel.goal.c
  ) {
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Run did not reach the career goal legally' },
      400
    );
  }

  const progressKey = `parline:career:${userId}`;
  try {
    let storedProgress: CareerLevelRecord[] = [];
    let committed = false;

    for (let attempt = 0; attempt < MAX_TRANSACTION_ATTEMPTS; attempt += 1) {
      const transaction = await redis.watch(progressKey);
      storedProgress = readCareerProgress(await redis.get(progressKey));
      const highestCleared = storedProgress.reduce(
        (highest, record) => Math.max(highest, record.level),
        0
      );

      if (levelNumber > highestCleared + 1) {
        await transaction.unwatch();
        return c.json<ErrorResponse>(
          {
            status: 'error',
            message: 'Complete the previous career level first',
          },
          409
        );
      }

      const existing = storedProgress.find(
        (record) => record.level === levelNumber
      );
      const candidate: CareerLevelRecord = {
        level: levelNumber,
        moves: directions.length,
        timeMs,
        turnDirections: directions,
        ...(normalizedMoveTimes ? { moveTimesMs: normalizedMoveTimes } : {}),
      };
      const nextProgress = existing
        ? storedProgress.map((record) =>
            record.level === levelNumber && isBetterCareerRun(candidate, record)
              ? candidate
              : record
          )
        : [...storedProgress, candidate].sort(
            (left, right) => left.level - right.level
          );

      await transaction.multi();
      await transaction.set(progressKey, JSON.stringify(nextProgress));
      const result = await transaction.exec();
      if (result.length > 0) {
        storedProgress = nextProgress;
        committed = true;
        break;
      }
    }

    if (!committed) {
      return c.json<ErrorResponse>(
        {
          status: 'error',
          message: 'Career submission conflicted; please retry',
        },
        409
      );
    }

    const storedRecord = storedProgress.find(
      (record) => record.level === levelNumber
    );
    if (!storedRecord) {
      throw new Error('Career record missing after transaction');
    }

    return c.json<CareerSubmitResponse>({
      type: 'career-submit',
      level: storedRecord,
      clearedCount: storedProgress.length,
      par: generatedLevel.par,
      parComparison:
        directions.length < generatedLevel.par
          ? 'UNDER_PAR'
          : directions.length === generatedLevel.par
            ? 'AT_PAR'
            : 'OVER_PAR',
    });
  } catch (error) {
    console.error(`API Career Submit Error for user ${userId}:`, error);
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Failed to save career progress' },
      500
    );
  }
});

api.post('/increment', async (c) => {
  const { postId } = context;
  if (!postId) {
    return c.json<ErrorResponse>(
      {
        status: 'error',
        message: 'postId is required',
      },
      400
    );
  }

  try {
    const count = await redis.incrBy('count', 1);
    return c.json<IncrementResponse>({
      count,
      postId,
      type: 'increment',
    });
  } catch (error) {
    console.error(`API Increment Error for post ${postId}:`, error);
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Failed to update counter' },
      500
    );
  }
});

api.post('/decrement', async (c) => {
  const { postId } = context;
  if (!postId) {
    return c.json<ErrorResponse>(
      {
        status: 'error',
        message: 'postId is required',
      },
      400
    );
  }

  try {
    const count = await redis.incrBy('count', -1);
    return c.json<DecrementResponse>({
      count,
      postId,
      type: 'decrement',
    });
  } catch (error) {
    console.error(`API Decrement Error for post ${postId}:`, error);
    return c.json<ErrorResponse>(
      { status: 'error', message: 'Failed to update counter' },
      500
    );
  }
});
