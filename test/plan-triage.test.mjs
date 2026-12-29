import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const source = await readFile(
  new URL('../plugins/agent-workflows/workflows/plan-triage.js', import.meta.url),
  'utf8',
);
const AsyncFunction = (async () => {}).constructor;
const workflow = new AsyncFunction(
  'args',
  'agent',
  'log',
  'pipeline',
  source.replace('export const meta', 'const meta'),
);

const TRACKER = 'Jira through the Atlassian MCP server';

async function planSelection(find) {
  const calls = [];
  const agent = async (prompt, options) => {
    calls.push({ prompt, ...options });
    return options.label === 'find tickets' ? find() : null;
  };
  const pipeline = (items, fn) => Promise.all(items.map(fn));
  const result = await workflow(
    { tracker: TRACKER, mode: 'local', repo: 'owner/repo', select: 'my tickets in progress' },
    agent,
    () => {},
    pipeline,
  );
  return { result, calls, labels: calls.map((c) => c.label) };
}

test('an expired session reports the error and the access method without researching', async () => {
  const { result, calls, labels } = await planSelection(() => ({
    total: 0,
    keys: [],
    error: 'The MCP session has expired.',
  }));
  assert.deepEqual(labels, ['find tickets']);
  assert.equal(calls[0].schema.properties.error.type, 'string');
  assert.match(calls[0].prompt, /access was refused or the session has expired/);
  assert.match(calls[0].prompt, /as the error/);
  assert.deepEqual(result.search, { error: 'The MCP session has expired.', tracker: TRACKER });
  assert.match(result.next, new RegExp(TRACKER));
  assert.match(result.next, /Then stop: there is no plan to confirm or build/);
  assert.doesNotMatch(result.next, /No tickets matched/);
});

test('a find step that throws is reported as a failed search', async () => {
  const { result, labels } = await planSelection(() => {
    throw new Error('MCP server atlassian needs authentication');
  });
  assert.deepEqual(labels, ['find tickets']);
  assert.deepEqual(result.search, {
    error: 'MCP server atlassian needs authentication',
    tracker: TRACKER,
  });
  assert.match(result.next, new RegExp(TRACKER));
  assert.match(result.next, /restore access/);
});

test('a find step with no answer is reported as a failed search', async () => {
  const { result, labels } = await planSelection(() => null);
  assert.deepEqual(labels, ['find tickets']);
  assert.equal(result.search.tracker, TRACKER);
  assert.ok(result.search.error);
  assert.doesNotMatch(result.next, /No tickets matched/);
});

test('a search that runs and matches nothing says no tickets matched', async () => {
  const { result } = await planSelection(() => ({ total: 0, keys: [] }));
  assert.match(result.next, /^No tickets matched/);
});

test('a search that reports matches but returns no usable keys is reported as a failed search', async () => {
  const { result, labels } = await planSelection(() => ({ total: 3, keys: [] }));
  assert.deepEqual(labels, ['find tickets']);
  assert.deepEqual(result.plan, []);
  assert.equal(result.search.tracker, TRACKER);
  assert.match(result.search.error, /3 matching tickets/);
  assert.doesNotMatch(result.next, /No tickets matched/);
});
