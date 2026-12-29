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

async function planSelection(findAnswer) {
  const labels = [];
  const agent = async (_prompt, { label }) => {
    labels.push(label);
    return label === 'find tickets' ? findAnswer : null;
  };
  const pipeline = (items, fn) => Promise.all(items.map(fn));
  const result = await workflow(
    { tracker: TRACKER, mode: 'local', repo: 'owner/repo', select: 'my tickets in progress' },
    agent,
    () => {},
    pipeline,
  );
  return { result, labels };
}

test('an expired session reports the error and the access method without researching', async () => {
  const { result, labels } = await planSelection({
    total: 0,
    keys: [],
    error: 'The MCP session has expired.',
  });
  assert.deepEqual(labels, ['find tickets']);
  assert.deepEqual(result.search, { error: 'The MCP session has expired.', tracker: TRACKER });
  assert.match(result.next, new RegExp(TRACKER));
  assert.doesNotMatch(result.next, /No tickets matched/);
});

test('a find step with no answer is reported as a failed search', async () => {
  const { result, labels } = await planSelection(null);
  assert.deepEqual(labels, ['find tickets']);
  assert.equal(result.search.tracker, TRACKER);
  assert.ok(result.search.error);
  assert.doesNotMatch(result.next, /No tickets matched/);
});

test('a search that runs and matches nothing says no tickets matched', async () => {
  const { result } = await planSelection({ total: 0, keys: [] });
  assert.match(result.next, /^No tickets matched/);
});
