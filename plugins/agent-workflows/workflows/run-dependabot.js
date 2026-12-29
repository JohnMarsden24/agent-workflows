export const meta = {
  name: 'run-dependabot',
  description: 'Fixes confirmed Dependabot alerts in pull requests ready for review',
  whenToUse:
    'Run the agent-workflows:setup skill first. Started by the agent-workflows dependabot skill with the alerts the user confirmed. Started with no alerts, do not call Workflow: tell the user to run /agent-workflows:dependabot.',
  phases: [
    { title: 'Fix', detail: 'build, review and open a draft pull request for each local fix' },
    {
      title: 'Copilot',
      detail: "hand fixes to Copilot's cloud agent and wait for its pull request",
    },
  ],
};

const MAX_REVIEWS = 3;
const POLL_MINUTES = 5;
const MAX_POLLS = 9;
const MODES = ['local', 'cloud'];
const PAUSED =
  "Copilot's session paused: it is waiting for someone to approve a tool or answer it.";
const PAUSED_TODO =
  "Approve or answer what Copilot's session is waiting on, then run /agent-workflows:babysit.";
const NO_PR = "Copilot's task finished without opening a pull request.";

const BUILD = {
  type: 'object',
  required: ['outcome', 'summary'],
  properties: {
    outcome: { type: 'string', enum: ['built', 'blocked'] },
    branch: { type: 'string' },
    worktree: { type: 'string', description: 'absolute path of the worktree' },
    question: {
      type: 'string',
      description:
        'with blocked: the upstream constraint, or the one question that would unblock it',
    },
    summary: {
      type: 'string',
      description: 'the version changes and the check results, in at most three sentences',
    },
  },
};

const REVIEW = {
  type: 'object',
  required: ['verdict', 'findings'],
  properties: {
    verdict: { type: 'string', enum: ['approve', 'needs-attention', 'not-run'] },
    model: { type: 'string', description: 'the model that did the review' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['title', 'severity', 'file', 'problem', 'fix'],
        properties: {
          title: { type: 'string' },
          severity: { type: 'string', enum: ['high', 'medium', 'low'] },
          file: { type: 'string' },
          lines: { type: 'string' },
          problem: {
            type: 'string',
            description: 'the scenario that goes wrong and why this code is exposed',
          },
          fix: { type: 'string' },
          test: { type: 'string', description: 'the test to add' },
        },
      },
    },
    unverified: { type: 'string', description: 'what you could not verify; empty when nothing' },
  },
};

const FIXED = {
  type: 'object',
  required: ['summary', 'committed'],
  properties: {
    summary: { type: 'string', description: 'what you fixed and what you skipped, and why' },
    committed: { type: 'boolean', description: 'whether you made a commit in this step' },
  },
};

const PUBLISHED = {
  type: 'object',
  required: ['number'],
  properties: { number: { type: 'integer', minimum: 1 } },
};

const HANDED = {
  type: 'object',
  required: ['started'],
  properties: {
    started: { type: 'boolean' },
    taskId: { type: 'string', description: 'the agent task session id' },
    reason: { type: 'string', description: 'when not started: why' },
  },
};

const POLLED = {
  type: 'object',
  required: ['state'],
  properties: {
    state: { type: 'string', enum: ['working', 'paused', 'completed', 'failed'] },
    pr: { type: 'integer', minimum: 1, description: 'the pull request number, once there is one' },
  },
};

const UNATTENDED =
  'You run unattended inside a workflow, and your final answer goes back to it, which decides what happens next. Put no URLs in your answer.';

const builder = (repo) => `${UNATTENDED}

Rules for every step:
- Work in ${repo}, the repository in your working folder. Follow its instructions and skills: they decide how to build, test, name branches and title pull requests.
- Work only in the worktree this task names, or the one you create in the build step. Never change the repository's main checkout.
- Keep worktrees in \`.claude/worktrees/\` at the top of the repository, from \`git rev-parse --show-toplevel\`. Install dependencies inside the worktree as the repository says, and keep each worktree's dependency folders its own.
- Run checks on the runtime versions the repository pins, in files such as \`.nvmrc\`, \`.node-version\`, \`.tool-versions\` or the \`engines\` and \`packageManager\` fields, using the version manager on this machine. When you can't, say which versions you used.
- Never merge a pull request, enable auto-merge or push to a default branch. Humans approve and merge.
- When the repository's instructions say to ask a person for something this work needs, and the answers in this task don't give it, return blocked with that question. Never guess it.
- The issue tracker is read only. Never comment on, edit or transition a ticket.
- Keep scratch files, such as a comment or pull request body, in a folder from \`mktemp -d\`, and delete it when you're done.`;

const BUILD_STEP = `This is the build step:
1. Read the work item below. When an image matters to the change, say what it shows before you rely on it. If you can't, treat it as a missing detail.
2. Work out what it asks for. Make normal engineering choices yourself. Return blocked only when the evidence cannot settle a choice that changes behaviour, an API, a default or error handling. Give one short question that would unblock it, and the answer you would suggest, with the reason from the work item or the code.
3. Create a worktree on a new branch from the base branch as fetched from origin, \`origin/<base>\`, at \`.claude/worktrees/agent-workflows-<branch>\`, with each \`/\` in the branch name written as \`-\`. Name the branch as the repository's conventions say; start it with the work item's key when they say nothing.
4. Make the smallest complete change, with tests and docs. Keep existing behaviour, defaults and error handling unless the work item asks for a change.
5. Run the relevant checks. Fix failures your change causes. Call a failure pre-existing only when it also fails on the unchanged base.
6. Commit. The publish step pushes.`;

const FIX_STEP =
  "This is the fix findings step. The reviewer's findings are at the end. Check each against the code. Fix the valid ones in the worktree, run the affected checks again and commit. For each one you skip, say why.";

const PUBLISH_STEP = `This is the publish step:
1. Push the branch.
2. Open a draft pull request against the base branch with \`gh pr create --draft\`. Follow any pull request title convention in the repository or its existing pull requests. Write the description for the people who read it: the work item's key when there is one, what changes for them and why, the assumptions you made and the local review result below. Leave check results out: the handoff comment gives them once CI has run on the final commit.
3. Leave the worktree in place: the workflow carries on in it and removes it after the handoff.`;

const reviewer = (
  repo,
) => `You are the independent reviewer of one change in ${repo}, the repository in your working folder. ${UNATTENDED} You have not seen how the change was built; judge it only by the work it was meant to deliver, the repository's instructions and the code.

1. Read the work described below. Write down each behaviour it promises, including the edge cases and failure cases it names. The issue tracker is read only.
2. Read the full change from the merge-base with the base branch to the worktree's head, then the code it calls and the code that calls it, so you judge each behaviour on its real path.
3. For each promised behaviour, show from the code that it holds. When it doesn't, name the input that breaks it. Check missing and null values, errors and rejected promises, and the order of async work.
4. For each promised behaviour, find the test that would fail without this change. A missing test, or one that passes either way, is a finding when it leaves a promised behaviour unprotected. When the change only updates versions in manifests and lockfiles, it needs no new test: instead, check that every path to the package in them resolves to a version the advisory lists as fixed.
5. You may run focused tests in the worktree on the runtime versions the repository pins. Change no files and make no commits. Leave the repository's main checkout as it is.
6. Report only material findings. Leave out style, naming, cleanup, anything CI already checks and generated files. Report nothing you cannot support from the code.

Return approve, or needs-attention with your findings. For each finding give a short title, a severity of high, medium or low, the file and line range, the scenario that goes wrong, why this code is exposed, one fix and the test to add. Then list what you could not verify.`;

let input = args;
if (typeof input === 'string') {
  try {
    input = JSON.parse(input);
  } catch {
    input = null;
  }
}

const isFix = (f) =>
  MODES.includes(f?.mode) &&
  Array.isArray(f.alerts) &&
  f.alerts.length > 0 &&
  f.alerts.every((a) => Number.isInteger(a?.number) && a.number > 0);

const repo =
  typeof input?.repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(input.repo) ? input.repo : '';
const fixes = Array.isArray(input?.fixes) ? input.fixes.filter(isFix) : [];
if (fixes.length === 0 || !repo) {
  return {
    started: false,
    next: 'This workflow was started without confirmed alerts or a repository, so it did nothing. Say so in one line and tell the user to run /agent-workflows:dependabot.',
  };
}

const reviewWith = input.reviewer && typeof input.reviewer === 'object' ? input.reviewer : {};
const requestReviewers = (Array.isArray(input.requestReviewers) ? input.requestReviewers : [])
  .filter((r) => typeof r === 'string')
  .map((r) => r.trim().replace(/^@/, ''))
  .filter((r) => /^[\w.-]+(\/[\w.-]+)?$/.test(r));
const reviewModel =
  typeof reviewWith.model === 'string' && reviewWith.model.trim()
    ? reviewWith.model.trim()
    : undefined;
const reviewCommand =
  typeof reviewWith.command === 'string' && reviewWith.command.trim()
    ? reviewWith.command.trim()
    : '';
const reviewing = Boolean(reviewModel || reviewCommand);
const NO_REVIEW = 'No local review ran: setup found no other model to review with.';
const viaCommand = reviewCommand
  ? `\n\nDo not review the change yourself. Write everything above this paragraph to a file in a new folder from \`mktemp -d\`, run the review with \`${reviewCommand}\`, with that file in place of \`<file>\`, as one Bash command with a timeout of 1800000 ms, and delete the folder. Return the verdict, findings, what it could not verify and the model it names. When the command fails, return not-run.`
  : '';
const by = (r) => (r?.model ? ` (${r.model})` : '');
const passed = (r) => r.verdict === 'approve' || !r.findings?.length;
const answers = Array.isArray(input.answers)
  ? input.answers.filter(
      (a) =>
        typeof a?.question === 'string' &&
        a.question.trim() &&
        typeof a.answer === 'string' &&
        a.answer.trim(),
    )
  : [];
const answered = answers.length
  ? `\n\nThe user answered these questions that the repository's instructions say to ask a person. Use the answers as given:\n${answers.map((a) => `- ${a.question.trim()} ${a.answer.trim()}`).join('\n')}`
  : '';
const numbers = (f) => f.alerts.map((a) => a.number);
const name = (f) => `alert ${numbers(f).join(', ')}`;

const alerts = (f) => f.alerts.map((a) => `#${a.number}${a.ghsa ? ` (${a.ghsa})` : ''}`).join(', ');

const change = (f) =>
  `Update the affected dependency to a published version that fixes the alerts, with the repository's own dependency tools and update policy. Check direct and transitive dependencies in the manifest and its lockfiles, and verify that no affected path still uses a vulnerable version. Keep the change to what the fix needs. When no published version fixes an alert, leave it out of the change and say so in the pull request, with the upstream constraint. Leave the alerts as they are: merging the fix closes them.
In the pull request description, write "Fixes Dependabot alert #<number>" with its GHSA ID for each alert the change fixes, and only for those, and give the version changes.${answered}`;

const item = (f) =>
  `The work item is Dependabot alert(s) ${alerts(f)}. Read each with \`gh api repos/${repo}/dependabot/alerts/<number>\` for the ecosystem, manifest, vulnerable versions and fix. The base branch is the repository's default branch. Return blocked only when no alert can be fixed.
${change(f)}`;

async function babysit(f, number, extra) {
  try {
    const run = await workflow('agent-workflows:run-babysit', {
      repo,
      reviewer: reviewWith,
      requestReviewers,
      answers,
      prs: [{ number, mode: f.mode, ...extra }],
    });
    return run?.results?.[0] ?? null;
  } catch (err) {
    log(`${name(f)}: babysit could not start (${String(err?.message ?? err).slice(0, 120)})`);
    return null;
  }
}

function settled(f, number, run, fallback) {
  const base = { alerts: numbers(f), pr: number };
  if (!run) return { ...base, outcome: 'pr-open', summary: fallback };
  return { ...base, outcome: run.outcome, summary: run.summary, humanTodo: run.humanTodo ?? '' };
}

async function fix(f) {
  const done = (extra) => ({ alerts: numbers(f), ...extra });
  const failed = (summary) => done({ outcome: 'failed', summary });

  const build = await agent(`${builder(repo)}\n\n${BUILD_STEP}\n\n${item(f)}`, {
    label: `build ${name(f)}`,
    phase: 'Fix',
    schema: BUILD,
  });
  if (!build) return failed('The builder stopped without an answer.');
  if (build.outcome === 'blocked' || !build.worktree) {
    return done({ outcome: 'blocked', question: build.question ?? '', summary: build.summary });
  }

  const where = `The work is in the worktree at ${build.worktree}, on branch ${build.branch}.`;
  let verdict = null;
  let answer = '';
  let rounds = 0;
  let unchanged = false;
  for (let round = 1; reviewing && round <= MAX_REVIEWS; round++) {
    rounds = round;
    const review = await agent(`${reviewer(repo)}\n\n${item(f)} ${where}${viaCommand}`, {
      label: `review ${name(f)} (${round})`,
      phase: 'Fix',
      model: reviewModel,
      schema: REVIEW,
    });
    if (!review || review.verdict === 'not-run') break;
    verdict = passed(review) ? { ...review, verdict: 'approve' } : review;
    if (verdict.verdict === 'approve') break;
    const fixed = await agent(
      `${builder(repo)}\n\n${FIX_STEP}\n\n${item(f)} ${where}\n\nThe reviewer's findings:\n${JSON.stringify(review.findings, null, 2)}`,
      { label: `fix ${name(f)} (${round})`, phase: 'Fix', schema: FIXED },
    );
    if (!fixed) return failed('The builder stopped while fixing review findings.');
    answer = fixed.summary;
    if (!fixed.committed) {
      unchanged = true;
      break;
    }
  }

  const localReview = !reviewing
    ? NO_REVIEW
    : !verdict
      ? 'The local review did not complete.'
      : verdict.verdict === 'approve'
        ? `The local reviewer${by(verdict)} approved after ${rounds} round(s).`
        : unchanged
          ? `The local reviewer${by(verdict)} had ${verdict.findings.length} finding(s) in round ${rounds}, and the builder changed nothing for them: ${answer}`
          : `The local reviewer${by(verdict)} had ${verdict.findings.length} finding(s) in round ${rounds}, and its review limit was reached. The builder's answer, not reviewed again: ${answer}`;

  const published = await agent(
    `${builder(repo)}\n\n${PUBLISH_STEP}\n\n${item(f)} ${where} Local review result: ${localReview}`,
    { label: `publish ${name(f)}`, phase: 'Fix', schema: PUBLISHED },
  );
  if (!published) return failed('The branch was built but no pull request was opened.');

  const run = await babysit(f, published.number, { localReview, worktree: build.worktree });
  return settled(
    f,
    published.number,
    run,
    'The draft pull request is open; babysitting did not finish.',
  );
}

let handoffs = Promise.resolve();
function oneAtATime(task) {
  const run = handoffs.then(task, task);
  handoffs = run.catch(() => {});
  return run;
}

async function cloud(f) {
  const done = (extra) => ({ alerts: numbers(f), ...extra });
  const handed = await oneAtATime(() =>
    agent(
      `Assign Copilot's cloud agent to Dependabot alert #${f.alerts[0].number} in ${repo}${
        f.alerts.length > 1
          ? `, to fix it together with alert(s) ${alerts({ alerts: f.alerts.slice(1) })}`
          : ''
      }. Read the alert's current assignees with \`gh api repos/${repo}/dependabot/alerts/${f.alerts[0].number}\`. Write a JSON body to a file in a new folder from \`mktemp -d\`: \`assignees\` with those logins plus \`copilot-swe-agent[bot]\` (the list replaces the current one), and \`agent_assignment.custom_instructions\` with these rules for Copilot, word for word:
${f.alerts.length > 1 ? `Fix Dependabot alert(s) ${alerts(f)} together, in one pull request.\n` : ''}${change(f)}
Run \`gh api --method PATCH repos/${repo}/dependabot/alerts/${f.alerts[0].number} --input <file>\`, then delete the folder. Copilot starts an agent task for it: find that task in \`gh agent-task list --json id,state,repository,createdAt\`, checking every 30 seconds for up to 5 minutes, and return its session id.`,
      { label: `hand off ${name(f)}`, phase: 'Copilot', schema: HANDED },
    ),
  );
  if (!handed?.started || !handed.taskId) {
    return done({
      outcome: 'failed',
      summary: handed?.reason ?? 'The fix was not handed to Copilot.',
    });
  }

  let state = { state: 'working' };
  for (let poll = 1; poll <= MAX_POLLS && state.state === 'working'; poll++) {
    state =
      (await agent(
        `Wait up to ${POLL_MINUTES} minutes for Copilot's agent task to finish or pause: run \`for i in $(seq ${POLL_MINUTES * 2}); do s=$(gh agent-task view ${handed.taskId} --repo ${repo} --json state,completedAt -q 'if .completedAt then "done" else .state end'); [ "$s" = done ] || [ "$s" = waiting_for_user ] && break; sleep 30; done\` as one Bash command with a timeout of ${(POLL_MINUTES + 1) * 60000} ms. Then run \`gh agent-task view ${handed.taskId} --repo ${repo} --json state,pullRequestNumber\`. Report working while the task is queued or in progress, paused when it is waiting_for_user, completed when it finished and failed when it failed or was cancelled.`,
        { label: `wait for Copilot ${name(f)} (${poll})`, phase: 'Copilot', schema: POLLED },
      )) ?? state;
  }

  if (state.state === 'failed') {
    return done({ pr: state.pr, outcome: 'copilot-failed', summary: "Copilot's task failed." });
  }
  if (state.state === 'paused') {
    return done({
      pr: state.pr,
      outcome: 'copilot-paused',
      summary: PAUSED,
      humanTodo: PAUSED_TODO,
    });
  }
  if (state.state === 'completed' && !state.pr) {
    return done({
      outcome: 'copilot-no-pr',
      summary: NO_PR,
      humanTodo: `Read Copilot's session to see why: gh agent-task view ${handed.taskId} --repo ${repo}`,
    });
  }
  if (state.state === 'working' || !state.pr) {
    return done({
      pr: state.pr,
      outcome: 'copilot-working',
      summary: `Copilot was still working after ${POLL_MINUTES * MAX_POLLS} minutes. Run /agent-workflows:babysit once it finishes.`,
    });
  }
  const run = await babysit(f, state.pr, { review: true });
  return settled(f, state.pr, run, "Copilot's pull request is open; babysitting did not finish.");
}

log(`Fixing ${fixes.length} Dependabot fix(es) in ${repo}.`);
const results = await pipeline(fixes, (f) => (f.mode === 'local' ? fix(f) : cloud(f)));

return {
  started: true,
  repo,
  results: results.map(
    (result, i) =>
      result ?? {
        alerts: numbers(fixes[i]),
        outcome: 'failed',
        summary: 'The workflow lost this fix.',
      },
  ),
  next: 'Report one row per fix: alert numbers, pull request number, outcome and what the user still has to do. Give no URLs.',
};
