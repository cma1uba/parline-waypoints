import { reddit } from '@devvit/web/server';

export const createPost = async () => {
  return await reddit.submitCustomPost({
    title: 'Parline-Waypoints — Daily Puzzle',
    entry: 'game',
  });
};
