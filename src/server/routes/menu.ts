import { Hono } from 'hono';
import type { UiResponse } from '@devvit/web/shared';
import { context, reddit, redis } from '@devvit/web/server';
import { createPost } from '../core/post';

export const menu = new Hono();

menu.post('/post-create', async (c) => {
  try {
    const post = await createPost();

    return c.json<UiResponse>(
      {
        navigateTo: `https://reddit.com/r/${context.subredditName}/comments/${post.id}`,
      },
      200
    );
  } catch (error) {
    console.error(`Error creating post: ${error}`);
    return c.json<UiResponse>(
      {
        showToast: 'Failed to create post',
      },
      400
    );
  }
});

menu.post('/daily-challenge-reset', async (c) => {
  const { userId, username, subredditName } = context;
  if (!userId || !username) {
    return c.json<UiResponse>({ showToast: 'Sign in to reset your challenge' }, 401);
  }

  try {
    const subreddit = await reddit.getSubredditByName(subredditName);
    const moderators = await subreddit.getModerators({ username, limit: 1 });
    const [moderator] = await moderators.get(1);
    if (!moderator || moderator.username.toLowerCase() !== username.toLowerCase()) {
      return c.json<UiResponse>(
        { showToast: 'Only subreddit moderators can reset a test session' },
        403
      );
    }

    const seed = new Date().toISOString().slice(0, 10);
    await Promise.all([
      redis.del(
        `parline:daily-session:${seed}:${userId}`,
        `parline:daily-score:${seed}:${userId}`
      ),
      redis.zRem(`parline:daily-lb:${seed}`, [userId]),
    ]);

    return c.json<UiResponse>({
      showToast: 'Your Daily Challenge has been reset for today',
    });
  } catch (error) {
    console.error('Error resetting moderator Daily Challenge session:', error);
    return c.json<UiResponse>(
      { showToast: 'Could not reset your Daily Challenge' },
      500
    );
  }
});

menu.post('/example-form', async (c) => {
  return c.json<UiResponse>(
    {
      showForm: {
        name: 'exampleForm',
        form: {
          title: 'Example form',
          fields: [{ name: 'message', label: 'Message', type: 'string' }],
        },
      },
    },
    200
  );
});
