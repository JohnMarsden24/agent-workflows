import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const AsyncFunction = (async () => {}).constructor;
const WORKFLOWS = new URL('../plugins/agent-workflows/workflows/', import.meta.url);

const ANSWERS = [
  ['build ', { outcome: 'built', branch: 'fix', worktree: '/tmp/wt', summary: 'Built.' }],
  ['publish ', { number: 7 }],
  ['babysit #', { outcome: 'ready', codeChanged: false, summary: 'Handed off.' }],
  ['clean up ', { status: 'removed' }],
];

async function run(name, args, prompts = []) {
  const source = await readFile(new URL(`${name}.js`, WORKFLOWS), 'utf8');
  const script = new AsyncFunction(
    'args',
    'agent',
    'workflow',
    'pipeline',
    'phase',
    'log',
    source.replace('export const meta', 'const meta'),
  );
  const agent = async (prompt, { label }) => {
    prompts.push({ label, prompt });
    return ANSWERS.find(([prefix]) => label.startsWith(prefix))?.[1] ?? null;
  };
  const workflow = (called, calledArgs) =>
    run(called.replace('agent-workflows:', ''), calledArgs, prompts);
  const pipeline = (items, fn) => Promise.all(items.map(fn));
  await script(args, agent, workflow, pipeline, () => {}, () => {});
  return prompts;
}

const shepherdPrompt = (prompts) => prompts.find((p) => p.label.startsWith('babysit #')).prompt;
const babysit = (requestReviews) =>
  run('run-babysit', { repo: 'o/r', requestReviews, prs: [{ number: 7, mode: 'local' }] }).then(
    shepherdPrompt,
  );
const request = (reviewer) => `\`gh pr edit 7 --repo o/r --add-reviewer ${reviewer}\``;

test('a ready handoff requests each reviewer in its own call between leaving draft and the comment', async () => {
  const prompt = await babysit(['alex_acme', 'octocat', 'my-org/web-team']);
  const ready = prompt.indexOf('gh pr ready 7');
  const comment = prompt.indexOf('Post one comment: the check results');
  for (const reviewer of ['alex_acme', 'octocat', 'my-org/web-team']) {
    const at = prompt.indexOf(request(reviewer));
    assert.ok(ready < at && at < comment, `${reviewer} is requested after gh pr ready`);
  }
  assert.match(prompt, /repository's instructions say who reviews, request those reviewers instead/);
  assert.match(prompt, /Leave out the pull request's author/);
  assert.match(prompt, /Note each request GitHub refuses and its reason, then go on to the next/);
  assert.match(prompt, /Name each reviewer GitHub refused in step 3 and its reason, and say the same in humanTodo/);
});

test('none requests nobody', async () => {
  const prompt = await babysit([]);
  assert.doesNotMatch(prompt, /--add-reviewer/);
  assert.match(prompt, /^3\. Post one comment: the check results/m);
});

test('a reviewer that is not a GitHub login or team is left out of the command', async () => {
  const prompt = await babysit(['octocat; rm -rf ~', '$(whoami)', 'octocat']);
  assert.ok(prompt.includes(request('octocat')));
  assert.doesNotMatch(prompt, /rm -rf|whoami/);
});

for (const [name, args] of [
  ['run-triage', { tracker: 'GitHub Issues', tickets: [{ key: '8', route: 'local' }] }],
  ['run-dependabot', { fixes: [{ mode: 'local', alerts: [{ number: 1 }] }] }],
]) {
  test(`${name} passes the reviewers to babysit`, async () => {
    const prompts = await run(name, { ...args, repo: 'o/r', requestReviews: ['octocat'] });
    assert.ok(shepherdPrompt(prompts).includes(request('octocat')));
  });
}
