export type Direction = 'UP' | 'DOWN' | 'LEFT' | 'RIGHT';

export type Point = {
  r: number;
  c: number;
};

export type CellType = 'EMPTY' | 'WALL' | 'CAPACITOR';

export type SlideStatus = 'MOVED' | 'GOAL' | 'OUT_OF_BOUNDS' | 'NO_OP';

export type SlideResult = {
  status: SlideStatus;
  position: Point;
  nextGrid: CellType[][];
  traversedPath: Point[];
};

export type LevelData = {
  seed: string;
  rows: number;
  cols: number;
  start: Point;
  goal: Point;
  grid: CellType[][];
  par: number;
  solutionPath: Point[];
};

export type DailyChallengeTwist = {
  id: 'WALL_SURGE' | 'WIDE_FIELD' | 'LONG_ROUTE';
  name: string;
  description: string;
};

export type MovingBlock = {
  path: Point[];
  periodMs: number;
  phaseMs: number;
};

export type RotatingObstacle = {
  center: Point;
  armLength: number;
  rotationMs: number;
  phaseMs: number;
};

export type TimingGate = {
  position: Point;
  periodMs: number;
  openMs: number;
  phaseMs: number;
};

export type RotatingProjectile = {
  center: Point;
  orbit: Point[];
  periodMs: number;
  phaseMs: number;
};

export type TeleportPair = {
  first: Point;
  second: Point;
};

export type CareerLevelMechanics = {
  movingBlocks: MovingBlock[];
  rotatingObstacles: RotatingObstacle[];
  breakableBlocks: Point[];
  timingGates: TimingGate[];
  rotatingProjectiles: RotatingProjectile[];
  teleportPairs: TeleportPair[];
};

export type CareerLevelData = LevelData &
  CareerLevelMechanics & {
    difficulty: number;
    chapter: 1 | 2;
  };

export type CareerSlideResult = SlideResult & {
  brokenBlocks: number[];
  teleports?: Array<{ from: Point; to: Point }>;
};

export type CareerRuntimeLevel = CareerLevelMechanics & {
  goal: Point;
};

const DIRECTIONS: Record<Direction, Point> = {
  UP: { r: -1, c: 0 },
  DOWN: { r: 1, c: 0 },
  LEFT: { r: 0, c: -1 },
  RIGHT: { r: 0, c: 1 },
};

const GENERATION_ATTEMPT_CAP = 1000;

export function createRng(seed: string): () => number {
  let state = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    state = Math.imul(state ^ seed.charCodeAt(index), 16777619);
  }

  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function samePoint(left: Point, right: Point): boolean {
  return left.r === right.r && left.c === right.c;
}

function stateKey(position: Point, grid: CellType[][]): string {
  return `${position.r},${position.c}|${JSON.stringify(grid)}`;
}

export function simulateSlide(
  pos: Point,
  dir: Direction,
  grid: CellType[][],
  goal: Point
): SlideResult {
  let position = { ...pos };
  const nextGrid = grid;

  if (samePoint(position, goal)) {
    return { status: 'GOAL', position, nextGrid, traversedPath: [] };
  }

  const delta = DIRECTIONS[dir];
  let moved = false;
  const traversedPath: Point[] = [];

  while (true) {
    const nextPosition = {
      r: position.r + delta.r,
      c: position.c + delta.c,
    };

    if (
      nextPosition.r < 0 ||
      nextPosition.r >= grid.length ||
      nextPosition.c < 0 ||
      nextPosition.c >= (grid[0]?.length ?? 0)
    ) {
      return {
        status: 'OUT_OF_BOUNDS',
        position,
        nextGrid,
        traversedPath,
      };
    }

    if (samePoint(nextPosition, goal)) {
      traversedPath.push(nextPosition);
      return {
        status: 'GOAL',
        position: nextPosition,
        nextGrid,
        traversedPath,
      };
    }

    const cell = nextGrid[nextPosition.r]?.[nextPosition.c];
    if (cell === 'WALL') {
      if (!moved) {
        return { status: 'NO_OP', position, nextGrid, traversedPath };
      }

      return { status: 'MOVED', position, nextGrid, traversedPath };
    }

    position = nextPosition;
    moved = true;
    traversedPath.push(position);
  }
}

function phaseAt(timeMs: number, phaseMs: number, periodMs: number): number {
  return (((timeMs + phaseMs) % periodMs) + periodMs) % periodMs;
}

export function isTimingGateOpen(gate: TimingGate, elapsedMs: number): boolean {
  return phaseAt(elapsedMs, gate.phaseMs, gate.periodMs) < gate.openMs;
}

export function getMovingBlockCells(
  level: CareerRuntimeLevel,
  elapsedMs: number
): Point[] {
  return level.movingBlocks.flatMap((block) => {
    if (block.path.length === 0) return [];
    const stepDuration = block.periodMs / block.path.length;
    const index = Math.floor(
      phaseAt(elapsedMs, block.phaseMs, block.periodMs) / stepDuration
    );
    const position = block.path[index];
    return position ? [position] : [];
  });
}

export function getCareerObstacleCells(
  level: CareerRuntimeLevel,
  elapsedMs: number
): Point[] {
  const cells = getMovingBlockCells(level, elapsedMs);
  for (const obstacle of level.rotatingObstacles) {
    const quarterTurnMs = obstacle.rotationMs / 4;
    const rotation = Math.floor(
      phaseAt(elapsedMs, obstacle.phaseMs, obstacle.rotationMs) / quarterTurnMs
    );
    const directions = [
      { r: -1, c: 0 },
      { r: 0, c: 1 },
      { r: 1, c: 0 },
      { r: 0, c: -1 },
    ];
    const direction = directions[rotation]!;
    for (let distance = 1; distance <= obstacle.armLength; distance += 1) {
      cells.push({
        r: obstacle.center.r + direction.r * distance,
        c: obstacle.center.c + direction.c * distance,
      });
    }
  }

  return cells;
}

export function getRotatingProjectileCells(
  level: CareerRuntimeLevel,
  elapsedMs: number
): Point[] {
  return level.rotatingProjectiles.flatMap((projectile) => {
    if (projectile.orbit.length === 0) return [];
    const stepDuration = projectile.periodMs / projectile.orbit.length;
    const index = Math.floor(
      phaseAt(elapsedMs, projectile.phaseMs, projectile.periodMs) / stepDuration
    );
    const position = projectile.orbit[index];
    return position ? [position] : [];
  });
}

export function simulateCareerSlide(
  pos: Point,
  dir: Direction,
  grid: CellType[][],
  level: CareerRuntimeLevel,
  elapsedMs: number,
  brokenBlocks: number[] = [],
  cellDurationMs = 52
): CareerSlideResult {
  let position = { ...pos };
  const traversedPath: Point[] = [];
  const nextBrokenBlocks = [...brokenBlocks];
  const delta = DIRECTIONS[dir];
  const intactBreakableIndexes = new Set(
    level.breakableBlocks
      .map((point, index) => ({ point, index }))
      .filter(({ index }) => !nextBrokenBlocks.includes(index))
      .map(({ index }) => index)
  );
  const teleports: Array<{ from: Point; to: Point }> = [];
  let teleportPairUsed = false;
  let elapsedCells = 0;
  let moved = false;

  if (samePoint(position, level.goal)) {
    return {
      status: 'GOAL',
      position,
      nextGrid: grid,
      traversedPath,
      brokenBlocks: nextBrokenBlocks,
    };
  }

  while (true) {
    const nextPosition = {
      r: position.r + delta.r,
      c: position.c + delta.c,
    };
    if (
      nextPosition.r < 0 ||
      nextPosition.r >= grid.length ||
      nextPosition.c < 0 ||
      nextPosition.c >= (grid[0]?.length ?? 0)
    ) {
      return {
        status: 'OUT_OF_BOUNDS',
        position,
        nextGrid: grid,
        traversedPath,
        brokenBlocks: nextBrokenBlocks,
        ...(teleports.length > 0 ? { teleports } : {}),
      };
    }
    if (samePoint(nextPosition, level.goal)) {
      traversedPath.push(nextPosition);
      return {
        status: 'GOAL',
        position: nextPosition,
        nextGrid: grid,
        traversedPath,
        brokenBlocks: nextBrokenBlocks,
        ...(teleports.length > 0 ? { teleports } : {}),
      };
    }

    const arrivalMs = elapsedMs + (elapsedCells + 1) * cellDurationMs;
    const breakableIndex = level.breakableBlocks.findIndex(
      (point, index) =>
        intactBreakableIndexes.has(index) && samePoint(point, nextPosition)
    );
    if (grid[nextPosition.r]?.[nextPosition.c] === 'WALL') {
      return {
        status: moved ? 'MOVED' : 'NO_OP',
        position,
        nextGrid: grid,
        traversedPath,
        brokenBlocks: nextBrokenBlocks,
        ...(teleports.length > 0 ? { teleports } : {}),
      };
    }
    if (breakableIndex >= 0) {
      nextBrokenBlocks.push(breakableIndex);
      return {
        status: 'MOVED',
        position,
        nextGrid: grid,
        traversedPath,
        brokenBlocks: nextBrokenBlocks,
        ...(teleports.length > 0 ? { teleports } : {}),
      };
    }

    const dynamicBlock =
      getCareerObstacleCells(level, arrivalMs).some((point) =>
        samePoint(point, nextPosition)
      ) ||
      getRotatingProjectileCells(level, arrivalMs).some((point) =>
        samePoint(point, nextPosition)
      );
    const closedGate = level.timingGates.some(
      (gate) =>
        samePoint(gate.position, nextPosition) &&
        !isTimingGateOpen(gate, arrivalMs)
    );
    if (dynamicBlock || closedGate) {
      return {
        status: moved ? 'MOVED' : 'NO_OP',
        position,
        nextGrid: grid,
        traversedPath,
        brokenBlocks: nextBrokenBlocks,
        ...(teleports.length > 0 ? { teleports } : {}),
      };
    }

    const teleportPair = teleportPairUsed
      ? undefined
      : level.teleportPairs.find(
          ({ first, second }) =>
            samePoint(first, nextPosition) || samePoint(second, nextPosition)
        );
    if (teleportPair) {
      const destination = samePoint(teleportPair.first, nextPosition)
        ? teleportPair.second
        : teleportPair.first;
      const destinationBlocked =
        grid[destination.r]?.[destination.c] === 'WALL' ||
        level.breakableBlocks.some(
          (point, index) =>
            intactBreakableIndexes.has(index) && samePoint(point, destination)
        ) ||
        getCareerObstacleCells(level, arrivalMs).some((point) =>
          samePoint(point, destination)
        ) ||
        getRotatingProjectileCells(level, arrivalMs).some((point) =>
          samePoint(point, destination)
        ) ||
        level.timingGates.some(
          (gate) =>
            samePoint(gate.position, destination) &&
            !isTimingGateOpen(gate, arrivalMs)
        );
      if (destinationBlocked) {
        return {
          status: moved ? 'MOVED' : 'NO_OP',
          position,
          nextGrid: grid,
          traversedPath,
          brokenBlocks: nextBrokenBlocks,
          ...(teleports.length > 0 ? { teleports } : {}),
        };
      }

      position = { ...destination };
      traversedPath.push(nextPosition, position);
      teleports.push({ from: nextPosition, to: position });
      teleportPairUsed = true;
      moved = true;
      elapsedCells += 1;
      if (samePoint(position, level.goal)) {
        return {
          status: 'GOAL',
          position,
          nextGrid: grid,
          traversedPath,
          brokenBlocks: nextBrokenBlocks,
          teleports,
        };
      }
      continue;
    }

    position = nextPosition;
    moved = true;
    traversedPath.push(position);
    elapsedCells += 1;
  }
}

export function solvePuzzle(
  start: Point,
  goal: Point,
  initialGrid: CellType[][],
  maxDepth = 12
): Point[] | null {
  if (samePoint(start, goal)) {
    return [];
  }
  if (maxDepth < 0) {
    return null;
  }

  type SearchState = {
    position: Point;
    grid: CellType[][];
    path: Point[];
    depth: number;
  };

  const initialState: SearchState = {
    position: { ...start },
    grid: initialGrid,
    path: [],
    depth: 0,
  };
  const queue: SearchState[] = [initialState];
  const visited = new Set([stateKey(initialState.position, initialState.grid)]);
  const directions = Object.keys(DIRECTIONS) as Direction[];

  for (let queueIndex = 0; queueIndex < queue.length; queueIndex += 1) {
    const current = queue[queueIndex]!;
    if (current.depth >= maxDepth) {
      continue;
    }

    for (const direction of directions) {
      const result = simulateSlide(
        current.position,
        direction,
        current.grid,
        goal
      );

      if (result.status === 'GOAL') {
        return [...current.path, result.position];
      }
      if (result.status !== 'MOVED') {
        continue;
      }

      const key = stateKey(result.position, result.nextGrid);
      if (visited.has(key)) {
        continue;
      }

      visited.add(key);
      queue.push({
        position: result.position,
        grid: result.nextGrid,
        path: [...current.path, result.position],
        depth: current.depth + 1,
      });
    }
  }

  return null;
}

function createFallbackLevel(
  seed: string,
  rows: number,
  cols: number
): LevelData {
  const grid = Array.from({ length: rows }, () =>
    Array<CellType>(cols).fill('EMPTY')
  );
  const start = { r: 0, c: 0 };
  const goal =
    cols > 1
      ? { r: 0, c: cols - 1 }
      : rows > 1
        ? { r: rows - 1, c: 0 }
        : { ...start };
  if (rows > 1 && cols > 1) {
    grid[1]![0] = 'WALL';
  }
  const solutionPath = solvePuzzle(start, goal, grid) ?? [];

  return {
    seed,
    rows,
    cols,
    start,
    goal,
    grid,
    par: solutionPath.length,
    solutionPath,
  };
}

export function generateDailyLevel(
  dateSeed: string,
  rows = 9,
  cols = 7,
  minMoves = 6,
  maxMoves = 10,
  wallProbability = 0.19
): LevelData {
  if (!Number.isInteger(rows) || rows < 1) {
    throw new RangeError('rows must be a positive integer');
  }
  if (!Number.isInteger(cols) || cols < 1) {
    throw new RangeError('cols must be a positive integer');
  }
  if (!Number.isInteger(minMoves) || minMoves < 0) {
    throw new RangeError('minMoves must be a non-negative integer');
  }
  if (!Number.isInteger(maxMoves) || maxMoves < minMoves) {
    throw new RangeError(
      'maxMoves must be an integer greater than or equal to minMoves'
    );
  }
  if (
    typeof wallProbability !== 'number' ||
    !Number.isFinite(wallProbability) ||
    wallProbability <= 0 ||
    wallProbability >= 1
  ) {
    throw new RangeError(
      'wallProbability must be greater than 0 and less than 1'
    );
  }

  const rng = createRng(dateSeed);
  const cellCount = rows * cols;

  for (let attempt = 0; attempt < GENERATION_ATTEMPT_CAP; attempt += 1) {
    if (cellCount < 2) {
      break;
    }

    const startIndex = Math.floor(rng() * cellCount);
    let goalIndex = Math.floor(rng() * (cellCount - 1));
    if (goalIndex >= startIndex) {
      goalIndex += 1;
    }

    const start = { r: Math.floor(startIndex / cols), c: startIndex % cols };
    const goal = { r: Math.floor(goalIndex / cols), c: goalIndex % cols };
    const grid = Array.from({ length: rows }, () =>
      Array<CellType>(cols).fill('EMPTY')
    );
    const emptyCells: Point[] = [];

    for (let cellIndex = 0; cellIndex < cellCount; cellIndex += 1) {
      const point = {
        r: Math.floor(cellIndex / cols),
        c: cellIndex % cols,
      };
      if (samePoint(point, start) || samePoint(point, goal)) {
        continue;
      }

      const roll = rng();
      if (roll < wallProbability) {
        grid[point.r]![point.c] = 'WALL';
      } else {
        emptyCells.push(point);
      }
    }

    for (const cellType of ['WALL'] as const) {
      if (
        grid.some((row) => row.includes(cellType)) ||
        emptyCells.length === 0
      ) {
        continue;
      }

      const emptyIndex = Math.floor(rng() * emptyCells.length);
      const [point] = emptyCells.splice(emptyIndex, 1);
      if (point) {
        grid[point.r]![point.c] = cellType;
      }
    }

    const solutionPath = solvePuzzle(start, goal, grid, maxMoves);
    if (
      solutionPath !== null &&
      solutionPath.length >= minMoves &&
      solutionPath.length <= maxMoves
    ) {
      return {
        seed: dateSeed,
        rows,
        cols,
        start,
        goal,
        grid,
        par: solutionPath.length,
        solutionPath,
      };
    }
  }

  return createFallbackLevel(dateSeed, rows, cols);
}

const DAILY_CHALLENGE_TWISTS: readonly DailyChallengeTwist[] = [
  {
    id: 'WALL_SURGE',
    name: 'Wall Surge',
    description: 'More walls crowd every board.',
  },
  {
    id: 'WIDE_FIELD',
    name: 'Wide Field',
    description: 'Every board stretches one row and column wider.',
  },
  {
    id: 'LONG_ROUTE',
    name: 'Long Route',
    description: 'Boards demand at least one extra waypoint.',
  },
];

export function getDailyChallengeTwist(dateSeed: string): DailyChallengeTwist {
  const rng = createRng(`${dateSeed}-daily-twist`);
  const index = Math.floor(rng() * DAILY_CHALLENGE_TWISTS.length);
  return DAILY_CHALLENGE_TWISTS[index]!;
}

export function getDailyChallengeLevel(
  dateSeed: string,
  round: number
): LevelData {
  if (!Number.isSafeInteger(round) || round < 1) {
    throw new RangeError('Daily Challenge round must be a positive integer');
  }

  const twist = getDailyChallengeTwist(dateSeed);
  const stage = Math.min(3, Math.floor((round - 1) / 4));
  const wideField = twist.id === 'WIDE_FIELD' ? 1 : 0;
  const longRoute = twist.id === 'LONG_ROUTE' ? 1 : 0;
  const wallSurge = twist.id === 'WALL_SURGE' ? 0.06 : 0;
  const minMoves = 6 + stage + longRoute;

  return generateDailyLevel(
    `${dateSeed}-challenge-${round}`,
    9 + stage + wideField,
    7 + stage + wideField,
    minMoves,
    10 + stage + longRoute,
    Math.min(0.32, 0.19 + stage * 0.025 + wallSurge)
  );
}

export function generateCareerLevel(level: number): CareerLevelData {
  if (!Number.isInteger(level) || level < 1 || level > 40) {
    throw new RangeError('Career level must be an integer from 1 to 40');
  }
  if (level > 20) {
    return generateSecondChapterLevel(level);
  }

  const stage = Math.floor((level - 1) / 5);
  const rows = 7 + stage;
  const cols = 5 + stage;
  const difficulty = level;
  const minMoves = 2 + Math.floor((level - 1) / 4);
  const maxMoves = Math.min(12, minMoves + 4);
  const wallProbability = 0.14 + (level - 1) * 0.008;
  const generated = generateDailyLevel(
    `parline-career-first-light-${level.toString().padStart(2, '0')}`,
    rows,
    cols,
    minMoves,
    maxMoves,
    wallProbability
  );

  return {
    ...generated,
    difficulty,
    chapter: 1,
    movingBlocks: [],
    rotatingObstacles: [],
    breakableBlocks: [],
    timingGates: [],
    rotatingProjectiles: [],
    teleportPairs: [],
  };
}

function pointKey(point: Point): string {
  return `${point.r},${point.c}`;
}

function getRouteTiles(level: LevelData): Point[] {
  const cells: Point[] = [];
  let position = level.start;

  for (const waypoint of level.solutionPath) {
    const delta = {
      r: Math.sign(waypoint.r - position.r),
      c: Math.sign(waypoint.c - position.c),
    };
    while (!samePoint(position, waypoint)) {
      position = { r: position.r + delta.r, c: position.c + delta.c };
      cells.push(position);
    }
  }

  return cells;
}

function shuffled<T>(items: T[], rng: () => number): T[] {
  const result = [...items];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = Math.floor(rng() * (index + 1));
    [result[index], result[swapIndex]] = [result[swapIndex]!, result[index]!];
  }
  return result;
}

function findMovingPath(
  candidates: Point[],
  reserved: Set<string>
): Point[] | null {
  const available = new Set(
    candidates.filter((point) => !reserved.has(pointKey(point))).map(pointKey)
  );
  const directions = [
    { r: 0, c: 1 },
    { r: 1, c: 0 },
  ];

  for (const key of available) {
    const separator = key.indexOf(',');
    const r = Number(key.slice(0, separator));
    const c = Number(key.slice(separator + 1));
    for (const delta of directions) {
      const path = [1, 2, 3].map((distance) => ({
        r: r + delta.r * distance,
        c: c + delta.c * distance,
      }));
      if (path.every((point) => available.has(pointKey(point)))) {
        return [{ r, c }, path[0]!, path[1]!];
      }
    }
  }
  return null;
}

function findProjectileOrbit(
  grid: CellType[][],
  routeKeys: Set<string>,
  reserved: Set<string>
): { center: Point; orbit: Point[] } | null {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  for (let r = 1; r < rows - 1; r += 1) {
    for (let c = 1; c < cols - 1; c += 1) {
      const center = { r, c };
      const orbit = [
        { r: r - 1, c },
        { r, c: c + 1 },
        { r: r + 1, c },
        { r, c: c - 1 },
      ];
      if (
        [center, ...orbit].every(
          (point) =>
            grid[point.r]?.[point.c] === 'EMPTY' &&
            !routeKeys.has(pointKey(point)) &&
            !reserved.has(pointKey(point))
        )
      ) {
        return { center, orbit };
      }
    }
  }
  return null;
}

function generateCareerBaseLevel(
  seed: string,
  rows: number,
  cols: number,
  minMoves: number,
  maxMoves: number,
  wallProbability: number
): LevelData | null {
  const rng = createRng(seed);
  const cellCount = rows * cols;

  for (let attempt = 0; attempt < 160; attempt += 1) {
    const startIndex = Math.floor(rng() * cellCount);
    let goalIndex = Math.floor(rng() * (cellCount - 1));
    if (goalIndex >= startIndex) goalIndex += 1;
    const start = { r: Math.floor(startIndex / cols), c: startIndex % cols };
    const goal = { r: Math.floor(goalIndex / cols), c: goalIndex % cols };
    const grid = Array.from({ length: rows }, () =>
      Array<CellType>(cols).fill('EMPTY')
    );
    const emptyCells: Point[] = [];

    for (let index = 0; index < cellCount; index += 1) {
      const point = { r: Math.floor(index / cols), c: index % cols };
      if (samePoint(point, start) || samePoint(point, goal)) continue;
      if (rng() < wallProbability) grid[point.r]![point.c] = 'WALL';
      else emptyCells.push(point);
    }

    if (!grid.some((row) => row.includes('WALL'))) {
      const point = emptyCells[Math.floor(rng() * emptyCells.length)];
      if (point) grid[point.r]![point.c] = 'WALL';
    }

    const solutionPath = solvePuzzle(start, goal, grid, maxMoves);
    if (
      solutionPath &&
      solutionPath.length >= minMoves &&
      solutionPath.length <= maxMoves
    ) {
      return {
        seed,
        rows,
        cols,
        start,
        goal,
        grid,
        par: solutionPath.length,
        solutionPath,
      };
    }
  }

  return null;
}

function generateSecondChapterLevel(level: number): CareerLevelData {
  const chapterLevel = level - 20;
  const stage = Math.floor((chapterLevel - 1) / 5);
  const rows = 8 + stage;
  const cols = 6 + stage;
  const minMoves = 6 + Math.floor((chapterLevel - 1) / 5);
  const maxMoves = Math.min(14, minMoves + 3);
  const wallProbability = 0.17 + (chapterLevel - 1) * 0.006;
  const seed = `parline-career-second-circuit-${chapterLevel.toString().padStart(2, '0')}`;
  let generated: LevelData | null = null;
  for (let retry = 0; retry < 12 && !generated; retry += 1) {
    generated = generateCareerBaseLevel(
      retry === 0 ? seed : `${seed}-retry-${retry - 1}`,
      rows,
      cols,
      minMoves,
      maxMoves,
      wallProbability
    );
  }
  if (!generated) {
    throw new Error(
      `Could not generate Career level ${level} within its par range`
    );
  }
  const rng = createRng(`${seed}-mechanics`);
  const routeCells = getRouteTiles(generated);
  const routeKeys = new Set(routeCells.map(pointKey));
  const candidateCells = shuffled(
    generated.grid.flatMap((row, r) =>
      row.flatMap((cell, c) =>
        cell === 'EMPTY' &&
        !samePoint({ r, c }, generated.start) &&
        !samePoint({ r, c }, generated.goal) &&
        !routeKeys.has(`${r},${c}`)
          ? [{ r, c }]
          : []
      )
    ),
    rng
  );
  const reserved = new Set<string>();
  const movingBlocks: MovingBlock[] = [];
  const rotatingObstacles: RotatingObstacle[] = [];
  const breakableBlocks: Point[] = [];
  const timingGates: TimingGate[] = [];
  const rotatingProjectiles: RotatingProjectile[] = [];
  const teleportPairs: TeleportPair[] = [];

  const movingPath = findMovingPath(candidateCells, reserved);
  if (movingPath) {
    movingBlocks.push({
      path: movingPath,
      periodMs: 1800 + stage * 250,
      phaseMs: Math.floor(rng() * 1800),
    });
    movingPath.forEach((point) => reserved.add(pointKey(point)));
  }

  if (chapterLevel >= 5) {
    const rotatingCandidates = generated.grid.flatMap((row, r) =>
      row.flatMap((cell, c) =>
        cell === 'EMPTY' &&
        !samePoint({ r, c }, generated.start) &&
        !samePoint({ r, c }, generated.goal)
          ? [{ r, c }]
          : []
      )
    );
    for (const center of shuffled(rotatingCandidates, rng)) {
      if (reserved.has(pointKey(center))) continue;
      const arms = [
        { r: center.r - 1, c: center.c },
        { r: center.r + 1, c: center.c },
        { r: center.r, c: center.c - 1 },
        { r: center.r, c: center.c + 1 },
      ];
      if (
        arms.every(
          (point) =>
            point.r >= 0 &&
            point.r < rows &&
            point.c >= 0 &&
            point.c < cols &&
            generated.grid[point.r]?.[point.c] === 'EMPTY' &&
            !samePoint(point, generated.start) &&
            !samePoint(point, generated.goal) &&
            !reserved.has(pointKey(point))
        )
      ) {
        rotatingObstacles.push({
          center,
          armLength: 1,
          rotationMs: 3200 + stage * 400,
          phaseMs: Math.floor(rng() * 3200),
        });
        reserved.add(pointKey(center));
        arms.forEach((point) => reserved.add(pointKey(point)));
        break;
      }
    }
  }

  if (chapterLevel >= 8) {
    const breakable = candidateCells.find(
      (point) => !reserved.has(pointKey(point))
    );
    if (breakable) {
      breakableBlocks.push(breakable);
      reserved.add(pointKey(breakable));
    }
  }

  if (chapterLevel >= 1) {
    const gateCell = routeCells.find(
      (point) =>
        !samePoint(point, generated.goal) &&
        !samePoint(point, generated.start) &&
        generated.grid[point.r]?.[point.c] === 'EMPTY'
    );
    if (gateCell) {
      const periodMs = 3600;
      timingGates.push({
        position: gateCell,
        periodMs,
        openMs: 1450,
        phaseMs: Math.floor(rng() * periodMs),
      });
    }
  }

  if (chapterLevel >= 12) {
    const projectile = findProjectileOrbit(generated.grid, routeKeys, reserved);
    if (projectile) {
      rotatingProjectiles.push({
        ...projectile,
        periodMs: 2600 + stage * 300,
        phaseMs: Math.floor(rng() * 2600),
      });
      reserved.add(pointKey(projectile.center));
      projectile.orbit.forEach((point) => reserved.add(pointKey(point)));
    }
  }

  if (chapterLevel >= 8) {
    const portCandidates = shuffled(
      generated.grid.flatMap((row, r) =>
        row.flatMap((cell, c) => {
          const point = { r, c };
          return cell === 'EMPTY' &&
            !samePoint(point, generated.start) &&
            !samePoint(point, generated.goal) &&
            !routeKeys.has(pointKey(point)) &&
            !reserved.has(pointKey(point))
            ? [point]
            : [];
        })
      ),
      rng
    );
    const first = portCandidates[0];
    const second = portCandidates.find(
      (point) =>
        first !== undefined &&
        Math.abs(point.r - first.r) + Math.abs(point.c - first.c) >= 3
    );
    if (first && second) {
      teleportPairs.push({ first, second });
      reserved.add(pointKey(first));
      reserved.add(pointKey(second));
    }
  }

  return {
    ...generated,
    difficulty: level,
    chapter: 2,
    movingBlocks,
    rotatingObstacles,
    breakableBlocks,
    timingGates,
    rotatingProjectiles,
    teleportPairs,
  };
}
