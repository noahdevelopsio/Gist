import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Activity } from '../src/activity.ts';

const HOUR = 60 * 60 * 1000;

test('activity keeps the peak and chat count for the last 24 hours only', () => {
  let now = 0;
  const activity = new Activity(() => now);
  activity.online(5);
  activity.chatStarted();
  activity.chatStarted();
  now = 3 * HOUR;
  activity.online(2);
  activity.chatStarted();
  assert.deepEqual(activity.last24h(), { peak: 5, chats: 3 });

  now = 25 * HOUR;
  assert.deepEqual(activity.last24h(), { peak: 2, chats: 1 }, 'the first hour has dropped out');
});
