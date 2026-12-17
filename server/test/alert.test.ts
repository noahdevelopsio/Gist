import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALERTS_PER_HOUR, ntfyAlert } from '../src/alert.ts';

function recorder() {
  const sent: { title: string; priority: string }[] = [];
  const send = (async (_url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    sent.push({ title: headers.Title, priority: headers.Priority });
    return new Response('{}');
  }) as typeof fetch;
  return { sent, send };
}

test('a burst of report alerts never uses up the alerts for suspensions', () => {
  const { sent, send } = recorder();
  const alert = ntfyAlert('https://ntfy.example/topic', null, () => 0, send);
  for (let i = 0; i < ALERTS_PER_HOUR.report + 5; i++) alert('report', 'report', '');
  assert.equal(sent.length, ALERTS_PER_HOUR.report, 'report alerts are capped');

  alert('suspension', 'suspension', '');
  assert.deepEqual(sent.at(-1), { title: 'suspension', priority: 'urgent' });
});

test('alert budgets refill after an hour', () => {
  const { sent, send } = recorder();
  let now = 0;
  const alert = ntfyAlert('https://ntfy.example/topic', null, () => now, send);
  for (let i = 0; i <= ALERTS_PER_HOUR.suspension; i++) alert('suspension', 's', '');
  assert.equal(sent.length, ALERTS_PER_HOUR.suspension);
  now = 60 * 60 * 1000 + 1;
  alert('suspension', 's', '');
  assert.equal(sent.length, ALERTS_PER_HOUR.suspension + 1);
});
