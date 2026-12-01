import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createRng,
  getCareerObstacleCells,
  generateCareerLevel,
  generateDailyLevel,
  isTimingGateOpen,
  simulateCareerSlide,
  simulateSlide,
  solvePuzzle,
  type CareerLevelData,
  type CellType,
} from '../src/shared/parlineEngine.ts';

test('createRng and daily generation are deterministic', () => {
  const firstRng = createRng('2026-11-29');
  const secondRng = createRng('2026-11-29');
  assert.deepEqual(
    Array.from({ length: 5 }, () => firstRng()),
    Array.from({ length: 5 }, () => secondRng())
  );
  assert.deepEqual(
    generateDailyLevel('2026-11-29'),
    generateDailyLevel('2026-11-29')
  );
});

test('a slide traces through cells and stops before walls', () => {
  const grid: CellType[][] = [['EMPTY', 'EMPTY', 'WALL', 'EMPTY']];

  assert.deepEqual(
    simulateSlide({ r: 0, c: 0 }, 'RIGHT', grid, { r: 0, c: 3 }),
    {
      status: 'MOVED',
      position: { r: 0, c: 1 },
      nextGrid: grid,
      traversedPath: [{ r: 0, c: 1 }],
    }
  );
  const blocked = simulateSlide({ r: 0, c: 1 }, 'RIGHT', grid, { r: 0, c: 3 });
  assert.equal(blocked.status, 'NO_OP');
  assert.deepEqual(blocked.traversedPath, []);
});

test('capacitors are passable and do not change the grid', () => {
  const grid: CellType[][] = [['EMPTY', 'EMPTY', 'CAPACITOR', 'EMPTY']];
  const result = simulateSlide({ r: 0, c: 0 }, 'RIGHT', grid, { r: 0, c: 3 });

  assert.equal(result.status, 'GOAL');
  assert.deepEqual(result.position, { r: 0, c: 3 });
  assert.deepEqual(result.traversedPath, [
    { r: 0, c: 1 },
    { r: 0, c: 2 },
    { r: 0, c: 3 },
  ]);
  assert.deepEqual(result.nextGrid, grid);
  assert.equal(grid[0]?.[2], 'CAPACITOR');
});

test('hitting a board edge ends the run at the last in-bounds tile', () => {
  const grid: CellType[][] = [['EMPTY', 'EMPTY', 'EMPTY']];
  const result = simulateSlide({ r: 0, c: 0 }, 'RIGHT', grid, { r: 1, c: 0 });

  assert.equal(result.status, 'OUT_OF_BOUNDS');
  assert.deepEqual(result.position, { r: 0, c: 2 });
  assert.deepEqual(result.traversedPath, [
    { r: 0, c: 1 },
    { r: 0, c: 2 },
  ]);

  const wallGrid: CellType[][] = [['EMPTY', 'EMPTY', 'WALL', 'EMPTY']];
  const wallStop = simulateSlide({ r: 0, c: 0 }, 'RIGHT', wallGrid, {
    r: 0,
    c: 3,
  });
  assert.equal(wallStop.status, 'MOVED');
  assert.deepEqual(wallStop.position, { r: 0, c: 1 });
});

test('an immediate board-edge collision is terminal, while a blocked wall is a no-op', () => {
  const grid: CellType[][] = [['EMPTY', 'EMPTY', 'WALL']];

  assert.equal(
    simulateSlide({ r: 0, c: 0 }, 'RIGHT', grid, { r: 0, c: 1 }).status,
    'GOAL'
  );
  assert.equal(
    simulateSlide({ r: 0, c: 0 }, 'LEFT', grid, { r: 0, c: 2 }).status,
    'OUT_OF_BOUNDS'
  );
  assert.equal(
    simulateSlide({ r: 0, c: 1 }, 'RIGHT', grid, { r: 1, c: 0 }).status,
    'NO_OP'
  );
});

test('BFS returns the shortest waypoint path and respects its depth limit', () => {
  const grid: CellType[][] = [
    ['EMPTY', 'WALL', 'EMPTY'],
    ['EMPTY', 'EMPTY', 'EMPTY'],
    ['WALL', 'EMPTY', 'EMPTY'],
  ];
  const start = { r: 0, c: 0 };
  const goal = { r: 1, c: 2 };
  const solution = solvePuzzle(start, goal, grid);

  assert.deepEqual(solution, [{ r: 1, c: 0 }, goal]);
  assert.equal(solvePuzzle(start, goal, grid, 1), null);
});

test('generated levels expose a solvable path and matching par', () => {
  const level = generateDailyLevel('2026-11-29');
  const shortestPath = solvePuzzle(
    level.start,
    level.goal,
    level.grid,
    level.par
  );

  assert.ok(shortestPath);
  assert.equal(level.par, level.solutionPath.length);
  assert.equal(shortestPath.length, level.par);
  assert.ok(level.par >= 6 && level.par <= 10);
  assert.ok(level.grid.flat().includes('WALL'));
  assert.ok(!level.grid.flat().includes('CAPACITOR'));
});

test('career levels increase in board and obstacle difficulty deterministically', () => {
  const careerLevels = Array.from({ length: 20 }, (_, index) =>
    generateCareerLevel(index + 1)
  );

  careerLevels.forEach((level, index) => {
    const levelNumber = index + 1;
    const expectedStage = Math.floor((levelNumber - 1) / 5);
    const minMoves = 2 + Math.floor((levelNumber - 1) / 4);
    const maxMoves = Math.min(12, minMoves + 4);

    assert.equal(level.difficulty, levelNumber);
    assert.equal(level.rows, 7 + expectedStage);
    assert.equal(level.cols, 5 + expectedStage);
    assert.ok(level.par >= minMoves && level.par <= maxMoves);
    assert.ok(level.grid.flat().filter((cell) => cell === 'WALL').length >= 1);
    assert.deepEqual(level, generateCareerLevel(levelNumber));
    assert.deepEqual(
      solvePuzzle(level.start, level.goal, level.grid, level.par),
      level.solutionPath
    );
  });

  assert.ok(
    careerLevels[19]!.grid.flat().filter((cell) => cell === 'WALL').length >
      careerLevels[0]!.grid.flat().filter((cell) => cell === 'WALL').length
  );
  assert.ok(careerLevels[19]!.par > careerLevels[0]!.par);
});

test('Career Part Two generates 20 progressive levels with all obstacle types', () => {
  const secondChapter = Array.from({ length: 20 }, (_, index) =>
    generateCareerLevel(index + 21)
  );

  secondChapter.forEach((level, index) => {
    const chapterLevel = index + 1;
    const minMoves = 6 + Math.floor((chapterLevel - 1) / 5);
    const maxMoves = Math.min(14, minMoves + 3);

    assert.equal(level.chapter, 2);
    assert.equal(level.difficulty, chapterLevel + 20);
    assert.ok(level.par >= minMoves && level.par <= maxMoves);
    assert.equal(level.movingBlocks.length, 1);
    assert.equal(level.timingGates.length, 1);
    assert.deepEqual(level, generateCareerLevel(chapterLevel + 20));
  });

  assert.ok(
    secondChapter.slice(4).every((level) => level.rotatingObstacles.length > 0)
  );
  assert.ok(
    secondChapter.slice(7).every((level) => level.breakableBlocks.length > 0)
  );
  assert.ok(secondChapter[19]!.par > secondChapter[0]!.par);
  assert.ok(secondChapter[19]!.rows > secondChapter[0]!.rows);
  assert.ok(secondChapter[19]!.cols > secondChapter[0]!.cols);
});

test('real-time gates open and close deterministically during career slides', () => {
  const level: CareerLevelData = {
    seed: 'timing-test',
    rows: 1,
    cols: 5,
    start: { r: 0, c: 0 },
    goal: { r: 1, c: 0 },
    grid: [['EMPTY', 'EMPTY', 'EMPTY', 'EMPTY', 'WALL']],
    par: 1,
    solutionPath: [{ r: 0, c: 3 }],
    difficulty: 21,
    chapter: 2,
    movingBlocks: [],
    rotatingObstacles: [],
    breakableBlocks: [],
    timingGates: [
      {
        position: { r: 0, c: 1 },
        periodMs: 100,
        openMs: 50,
        phaseMs: 60,
      },
    ],
  };

  assert.equal(isTimingGateOpen(level.timingGates[0]!, 0), false);
  assert.equal(isTimingGateOpen(level.timingGates[0]!, 40), true);
  assert.deepEqual(getCareerObstacleCells(level, 0), []);

  const rotatingLevel: CareerLevelData = {
    ...level,
    rotatingObstacles: [
      {
        center: { r: 2, c: 2 },
        armLength: 1,
        rotationMs: 400,
        phaseMs: 0,
      },
    ],
  };
  assert.deepEqual(getCareerObstacleCells(rotatingLevel, 0), [{ r: 1, c: 2 }]);
  assert.deepEqual(getCareerObstacleCells(rotatingLevel, 100), [
    { r: 2, c: 3 },
  ]);

  const closed = simulateCareerSlide(
    level.start,
    'RIGHT',
    level.grid,
    level,
    60
  );
  assert.equal(closed.status, 'NO_OP');
  assert.deepEqual(closed.position, level.start);

  const open = simulateCareerSlide(level.start, 'RIGHT', level.grid, level, 0);
  assert.equal(open.status, 'MOVED');
  assert.deepEqual(open.position, { r: 0, c: 3 });
});

test('breakable blocks need a hit and are restored by resetting run state', () => {
  const level: CareerLevelData = {
    seed: 'breakable-test',
    rows: 1,
    cols: 5,
    start: { r: 0, c: 0 },
    goal: { r: 1, c: 0 },
    grid: [['EMPTY', 'EMPTY', 'EMPTY', 'EMPTY', 'WALL']],
    par: 1,
    solutionPath: [{ r: 0, c: 3 }],
    difficulty: 28,
    chapter: 2,
    movingBlocks: [],
    rotatingObstacles: [],
    breakableBlocks: [{ r: 0, c: 1 }],
    timingGates: [],
  };

  const firstHit = simulateCareerSlide(
    level.start,
    'RIGHT',
    level.grid,
    level,
    0
  );
  assert.deepEqual(firstHit.brokenBlocks, [0]);
  assert.deepEqual(firstHit.position, level.start);

  const afterBreak = simulateCareerSlide(
    firstHit.position,
    'RIGHT',
    level.grid,
    level,
    100,
    firstHit.brokenBlocks
  );
  assert.deepEqual(afterBreak.brokenBlocks, [0]);
  assert.deepEqual(afterBreak.position, { r: 0, c: 3 });

  const afterReset = simulateCareerSlide(
    level.start,
    'RIGHT',
    level.grid,
    level,
    100
  );
  assert.deepEqual(afterReset.brokenBlocks, [0]);
  assert.deepEqual(afterReset.position, level.start);
});
