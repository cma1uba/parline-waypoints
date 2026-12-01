import type { CareerLevelData, Direction, LevelData } from './parlineEngine';

export type InitResponse = {
  type: 'init';
  postId: string;
  count: number;
  username: string;
};

export type IncrementResponse = {
  type: 'increment';
  postId: string;
  count: number;
};

export type DecrementResponse = {
  type: 'decrement';
  postId: string;
  count: number;
};

export type SolvedRecord = {
  seed: string;
  userId: string;
  username: string;
  moves: number;
  timeMs: number;
  turnDirections: Direction[];
};

export type StreakRecord = {
  currentStreak: number;
  lastDate: string | null;
};

export type LeaderboardEntry = {
  rank: number;
  username: string;
  moves: number;
  timeMs: number;
};

export type ParlineInitResponse = {
  type: 'init';
  postId: string | null;
  userId: string | null;
  username: string | null;
  seed: string;
  level: Omit<LevelData, 'solutionPath'>;
  solved: SolvedRecord | null;
  streak: StreakRecord;
  solvers: number;
  leaderboard: LeaderboardEntry[];
};

export type SubmitResponse = {
  rank: number | null;
  streak: StreakRecord;
  par: number;
  moves: number;
  parComparison: 'UNDER_PAR' | 'AT_PAR' | 'OVER_PAR';
  bestRun: SolvedRecord;
  leaderboard: LeaderboardEntry[];
  solvers: number;
};

export type ShareCommentResponse = {
  status: 'success';
  commentId: string;
};

export type CareerLevelRecord = {
  level: number;
  moves: number;
  timeMs: number;
  turnDirections: Direction[];
  moveTimesMs?: number[];
};

export type CareerLevelSummary = Omit<CareerLevelData, 'solutionPath'> & {
  level: number;
  unlocked: boolean;
  cleared: boolean;
  best: CareerLevelRecord | null;
};

export type CareerInitResponse = {
  type: 'career-init';
  userId: string | null;
  username: string | null;
  chapters: Array<{
    number: 1 | 2;
    title: string;
    firstLevel: number;
    lastLevel: number;
  }>;
  levels: CareerLevelSummary[];
  clearedCount: number;
};

export type CareerSubmitResponse = {
  type: 'career-submit';
  level: CareerLevelRecord;
  clearedCount: number;
  par: number;
  parComparison: 'UNDER_PAR' | 'AT_PAR' | 'OVER_PAR';
};
