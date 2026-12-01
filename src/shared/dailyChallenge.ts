export const DAILY_CHALLENGE_DURATION_MS = 5 * 60 * 1000;
const DAILY_CHALLENGE_SCORE_BASE = 1_000_000;

export function dailyChallengeRankScore(
  puzzlesSolved: number,
  timeToScoreMs: number
): number {
  return -puzzlesSolved * DAILY_CHALLENGE_SCORE_BASE + timeToScoreMs;
}
