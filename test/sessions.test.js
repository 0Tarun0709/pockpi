import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { listSessions, openSession } from '../extensions/pocket/sessions.ts';

test('lists live registrations once per Pi process and session, preferring the gateway', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pockpi-sessions-'));
  const workers = [];
  try {
    for (const info of [
      { processId: 1, piSessionId: 'old-session', gateway: false },
      { processId: 1, piSessionId: 'old-session', gateway: true },
      { processId: 2, piSessionId: 'old-session', gateway: false },
      { processId: 3, piSessionId: 'idle-session', gateway: false },
    ]) {
      workers.push(await openSession(dir, (_req, res) => res.end(JSON.stringify({ name: 'Pi', project: 'project', directory: '/project', busy: false, waiting: false, ...info }))));
    }
    const sessions = await listSessions(dir);
    assert.equal(sessions.length, 3);
    assert.equal(sessions[0].id, workers[1].id);
    assert.ok(sessions.some(session => session.id === workers[3].id));
    assert.equal('processId' in sessions[0], false);
    workers[3].close();
    const remaining = await listSessions(dir);
    assert.equal(remaining.length, 2);
  } finally {
    for (const worker of workers) worker.close();
    await rm(dir, { recursive: true, force: true });
  }
});
