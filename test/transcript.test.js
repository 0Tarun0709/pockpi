import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Transcript, historyHead } from '../extensions/pocket/transcript.ts';

const poll = (transcript, previous, streaming) => transcript.snapshot(new URLSearchParams({
  transcript: previous.transcript, revision: previous.revision, after: previous.after,
}), streaming);
const user = n => ({ role: 'user', text: `Prompt ${n}` });

test('opens a 1,000-turn transcript without traversing older history and pages in order', () => {
  const entries = new Map();
  const append = entry => {
    const i = entries.size;
    entries.set(String(i), { ...entry, id: String(i), parentId: i === 0 ? null : String(i - 1) });
  };
  for (let n = 1; n <= 1000; n++) {
    append({ type: 'custom', customType: 'pi-pocket-prompt', data: { via: 'local' } });
    append({ type: 'message', message: { role: 'user', content: user(n).text } });
    append({ type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', id: `tool-${n}`, name: 'read' }, { type: 'thinking', thinking: 'private' }] } });
    append({ type: 'message', message: { role: 'toolResult', toolCallId: `tool-${n}`, content: [{ type: 'text', text: 'result' }] } });
  }
  let lookups = 0;
  const transcript = new Transcript(historyHead({
    getLeafEntry: () => entries.get('3999'),
    getEntry: id => { lookups++; return entries.get(id); },
    getBranch: () => assert.fail('Should not load the full branch'),
  }));
  assert.equal(lookups, 0);
  const first = transcript.snapshot(new URLSearchParams());
  assert.equal(lookups, 120);
  const users = messages => messages.filter(m => m.role === 'user');
  assert.deepEqual(users(first.history), Array.from({ length: 30 }, (_, i) => user(971 + i)));
  assert.equal(first.history[0].role, 'source');
  assert.equal(first.history.at(-1).state, 'done');
  assert.doesNotMatch(JSON.stringify(first), /private/);
  assert.equal(poll(transcript, first).history, undefined);
  assert.equal(poll(transcript, first).messages, undefined);
  assert.equal(lookups, 120);
  const all = users(first.history);
  for (let before = first.before; before;) {
    const page = transcript.older(before);
    assert.equal(page.messages[0].role, 'source');
    all.unshift(...users(page.messages));
    before = page.before;
  }
  assert.deepEqual(all, Array.from({ length: 1000 }, (_, i) => user(i + 1)));
});

test('delta replaces streaming text and includes finalized tools even across skipped polls', () => {
  const transcript = new Transcript();
  transcript.push(user(1));
  const first = transcript.snapshot(new URLSearchParams());
  const tool = { role: 'tool', id: 'one', name: 'read', state: 'running' };
  transcript.push(tool);
  const partial = { role: 'assistant', text: 'Draft' };
  transcript.changed();
  const update = poll(transcript, first, partial);
  assert.equal(update.from, 1);
  assert.equal(update.after, 1);
  assert.deepEqual(update.messages, [tool, partial]);
  tool.state = 'done';
  tool.output = 'result';
  transcript.changed(tool);
  const final = { role: 'assistant', text: 'Final' };
  transcript.push(final);
  const completed = poll(transcript, update);
  assert.deepEqual(completed.messages, [tool, final]);
  assert.equal(completed.after, 3);
  assert.deepEqual(poll(transcript, first).messages, [tool, final]);
  assert.equal(poll(transcript, completed).messages, undefined);
});
