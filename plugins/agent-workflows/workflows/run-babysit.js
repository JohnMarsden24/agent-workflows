export const meta = {
  name: 'run-babysit',
  description: 'Gets each pull request it is given ready for review, one round at a time',
  whenToUse:
    'Run the agent-workflows:setup skill first. Started by the agent-workflows babysit skill, and by the triage and dependabot workflows, with the pull requests to babysit. Started with no pull requests, do not call Workflow: tell the user to run /agent-workflows:babysit.',
  phases: [{ title: 'Babysit', detail: 'up to 5 rounds for each pull request' }],
};

const MAX_ROUNDS = 5;
const MAX_REVIEWS = 3;
const FINISHED = ['ready', 'blocked'];
const MODES = ['local', 'cloud'];

const ROUND = {
  type: 'object',
  required: ['outcome', 'codeChanged', 'summary'],
  properties: {
    outcome: { type: 'string', enum: [...FINISHED, 'pushed', 'asked', 'rerun', 'waiting'] },
    codeChanged: { type: 'boolean' },
    summary: {
      type: 'string',
      description: 'what you did this round and what is left, in at most three plain sentences',
    },
    humanTodo: {
      type: 'string',
      description: 'what the user still has to do, for example approve; empty when nothing',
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

const CLEANED = {
  type: 'object',
  required: ['status'],
  properties: {
    status: { type: 'string', enum: ['removed', 'missing', 'refused'] },
    reason: { type: 'string', description: "when refused: git's message" },
  },
};

const UNATTENDED =
  'You run unattended inside a workflow, and your final answer goes back to it, which decides what happens next. Put no URLs in your answer.';

const ownPath = (pr) => typeof pr.worktree === 'string' && pr.worktree.startsWith('/');
const worktreePath = (pr) =>
  ownPath(pr) ? pr.worktree : `.claude/worktrees/agent-workflows-pr-${pr.number}`;
const worktree = (pr) =>
  ownPath(pr)
    ? `\`${pr.worktree}\``
    : `\`${worktreePath(pr)}\` at the top of the repository, from \`git rev-parse --show-toplevel\``;

const requestStep = (repo, number, reviewers) =>
  reviewers.length
    ? `
3. Ask for reviews. When the repository's own \`AGENTS.md\` or \`CLAUDE.md\` says who reviews pull requests, ask them; otherwise ask ${reviewers.map((r) => `\`${r}\``).join(', ')}. Leave out the pull request's author and anyone already asked, and run \`gh pr edit ${number} --repo ${repo} --add-reviewer <login or org/team>\` once for each of the rest. A request GitHub refuses does not stop the handoff: say in the comment who could not be asked and why.`
    : '';

const shepherd = (
  repo,
  pr,
  reviewers = [],
  number = pr.number,
) => `You run one round of getting pull request ${number} in ${repo}, the repository in your working folder, ready for review. ${UNATTENDED} When only a human can settle something, hand off as blocked and say what they must decide. The task below gives the mode: in local mode you make the code changes, in cloud mode Copilot cloud agent makes them.

Follow the repository's instructions and skills. When they say to ask a person for something and the answers in the task don't give it, hand off as blocked with that question; never guess it. Humans approve and merge: never merge, enable auto-merge or push to the base branch. Keep scratch files, such as a comment or pull request body, in a folder from \`mktemp -d\`, and delete it when you're done.

## Get to work

1. Read the pull request: \`gh pr view ${number} --repo ${repo}\` with its checks, reviews, comments and review threads (\`gh api graphql\` on \`pullRequest.reviewThreads\` gives each thread's \`id\` and \`isResolved\`).
2. When Copilot cloud agent is working on it (\`gh agent-task list\` shows its task still running), wait for it as Wait says. If it is still working after that, return waiting. A task in state \`waiting_for_user\` has paused until someone approves a tool or answers it in Copilot's session: hand off as blocked and say that.
3. Leave the repository's main checkout as it is. In local mode, and in cloud mode when you run checks yourself, use the worktree for the pull request's branch at ${worktree(pr)}. Create it from the remote branch if it is missing, and bring it up to date if it is there. Install dependencies inside the worktree as the repository says, and keep its dependency folders its own. Run checks on the runtime versions the repository pins, in files such as \`.nvmrc\`, \`.node-version\`, \`.tool-versions\` or the \`engines\` and \`packageManager\` fields, using the version manager on this machine. When you can't, say which versions you used.
4. Read the base branch's rules: \`gh api repos/${repo}/rules/branches/<base>\` and its branch protection. They say which checks block and which reviews must arrive.

## Find what is in the way

- **Conflicts** need a rebase onto the base branch. When you cannot see how to resolve one with confidence, hand off and say what a human must decide.
- **Review threads.** For each unresolved thread, read it and the code. It needs a change when the code, tests or docs support it. Otherwise reply with a short technical reason and resolve it.
- **Comments.** Every request a person made in a comment or review since your last handoff comment needs a change, or a line in your handoff comment that says why not.
- **Local review findings.** When the task lists them, check each against the code. The valid ones need a change; note why you skipped any.
- **Failing checks.** Read the logs. Look at the latest run of the same check on the base branch: if it fails the same way, it is not this pull request's failure, so record it for the handoff. A check that reports on other checks can fail only because runs it reads were still in progress, as its logs or comment say: wait for those runs to finish and rerun it, each time it fails that way. Those reruns are not flaky reruns. A failure is flaky when its logs show a cause in neither the diff nor the base branch, such as a runner or network error, a time limit or a test that passes locally. Rerun a flaky run once with \`gh run rerun <id> --repo ${repo} --failed\`. A run that has already been rerun after it failed is a real failure. Any other failure needs a change.
- **Held runs.** Unless the repository lets them start on their own, GitHub holds the workflow runs on commits Copilot pushes until someone with write access starts them. A held run ends \`action_required\` and shows no check: \`gh run list --repo ${repo} --commit <head sha> --json databaseId,name,conclusion\`. Start each with \`gh run rerun <id> --repo ${repo}\`, unless \`gh pr diff ${number} --repo ${repo} --name-only\` lists a file under \`.github/\`: then leave the runs held and hand off as blocked, so the user reads the change before CI runs it. When GitHub refuses the rerun, hand off as blocked: a human approves the runs from the merge box.

## Make the changes

**Local mode.** Make every change in the worktree, rebase for conflicts and run the affected checks. Push all of this round's changes in one push to the pull request's own branch, with \`--force-with-lease\` after a rebase. Resolve the threads you fixed.

**Cloud mode.** Push nothing. Post one comment that starts with \`@copilot\` and lists every change, each with what to do and why: conflicts first ("merge the base branch and resolve the conflicts"), then threads, comments, findings and failing checks with the cause from their logs. Copilot pushes to the pull request's branch. In a later round, resolve each thread its change fixes.

\`@copilot\` starts a Copilot task, so it appears only at the start of that one comment.

## Wait

Wait for what this round started, up to 30 minutes in all, then return. The next round reads the results.

- **Copilot.** Run this as one Bash command with a timeout of 600000 ms, repeated until its task on this pull request finishes or pauses:
  \`for i in $(seq 18); do gh agent-task list --limit 50 --json repository,pullRequestNumber,completedAt,state -q '[.[] | select(.repository == "${repo}" and .pullRequestNumber == ${number} and .completedAt == null and .state != "waiting_for_user")] | length' | grep -qx 0 && break; sleep 30; done\`
- **Checks.** Run this as one Bash command with a timeout of 600000 ms, repeated until they finish:
  \`for i in $(seq 18); do gh pr checks ${number} --repo ${repo} --json bucket -q '[.[] | select(.bucket == "pending")] | length' | grep -qx 0 && break; sleep 30; done\`

## Hand off

The pull request is ready for review when all of these are true:

- It has no merge conflicts.
- Every review thread is replied to and resolved, and every comment request is handled.
- No workflow run on the current head is held, and every check that blocks it is green there, except a check that fails the same way on the base branch and a check waiting on a human approval.
- Every automated review the rules ask for has arrived on the current head. A review that starts when the pull request leaves draft arrives after step 2 below.
- Every claim in the title and description is true of the diff and the checks.

When it is ready:

1. Update every stale claim in the title and description. Keep the author's wording for the rest.
2. Take it out of draft with \`gh pr ready ${number} --repo ${repo}\`. That can start an automatic review; if the rules ask for it, wait for it and handle what it finds before step 3.${requestStep(repo, number, reviewers)}
${reviewers.length ? 4 : 3}. Post one comment: ${reviewers.length ? 'who you asked to review, ' : ''}the check results, or that no check ran on the current head when none did, failures that also happen on the base branch, the local review result the task gives and anything a human still has to decide.

Hand off as ready only in a round where neither you nor Copilot changed the code, so the workflow can review new code first. After a push, return pushed or asked, unless the task says this is the last round.

When the task says this is the last round and the pull request is not ready, post one comment that says what a human needs to do, and leave it in draft. Do the same when you are blocked.${reviewers.length ? ' Ask nobody to review a pull request you leave in draft or hand off as blocked.' : ''}

Leave the worktree in place: the workflow removes it after the handoff.

## Answer

Return one outcome:

- ready: you handed it off as ready.
- blocked: you handed it off because a human must act.
- pushed: you pushed changes and waited for their checks.
- asked: you asked Copilot for changes and waited for it.
- rerun: you reran flaky or held checks and waited for them.
- waiting: you changed nothing and checks, reviews or Copilot are still running.

Set codeChanged when source code or tests changed on the branch in this round, by you or by Copilot, not only docs, CI config or lockfiles.`;

const reviewer = (
  repo,
  pr,
  number = pr.number,
) => `You are the independent reviewer of pull request ${number} in ${repo}, the repository in your working folder. ${UNATTENDED} You have not seen how the change was built; judge it only by the work it was meant to deliver, the repository's instructions and the code.

1. Read the work it is meant to deliver: its title and description, and any ticket key or Dependabot alert they name. Write down each behaviour it promises, including the edge cases and failure cases it names. The issue tracker is read only.
2. Read the current head of its branch: the diff from \`gh pr diff ${number} --repo ${repo}\`, and the code in the worktree at ${worktree(pr)} when it exists, or on the fetched remote branch, read with \`git show\`, when it doesn't. Then read the code it calls and the code that calls it, so you judge each behaviour on its real path.
3. For each promised behaviour, show from the code that it holds. When it doesn't, name the input that breaks it. Check missing and null values, errors and rejected promises, and the order of async work.
4. For each promised behaviour, find the test that would fail without this change. A missing test, or one that passes either way, is a finding when it leaves a promised behaviour unprotected.
5. You may run focused tests in that worktree on the runtime versions the repository pins. Change no files and make no commits. Leave the repository's main checkout as it is.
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

const isPr = (pr) => Number.isInteger(pr?.number) && pr.number > 0 && MODES.includes(pr.mode);

const repo =
  typeof input?.repo === 'string' && /^[\w.-]+\/[\w.-]+$/.test(input.repo) ? input.repo : '';
const prs = Array.isArray(input?.prs) ? input.prs.filter(isPr) : [];
if (prs.length === 0 || !repo) {
  return {
    started: false,
    next: 'This workflow was started without pull requests or a repository, so it did nothing. Say so in one line and tell the user to run /agent-workflows:babysit.',
  };
}

const reviewWith = input.reviewer && typeof input.reviewer === 'object' ? input.reviewer : {};
const reviewModel =
  typeof reviewWith.model === 'string' && reviewWith.model.trim()
    ? reviewWith.model.trim()
    : undefined;
const reviewCommand =
  typeof reviewWith.command === 'string' && reviewWith.command.trim()
    ? reviewWith.command.trim()
    : '';
const reviewing = Boolean(reviewModel || reviewCommand);
const requestReviewers = (Array.isArray(input.requestReviewers) ? input.requestReviewers : [])
  .filter((r) => typeof r === 'string')
  .map((r) => r.trim().replace(/^@/, ''))
  .filter((r) => /^[\w.-]+(\/[\w.-]+)?$/.test(r));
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

function reviewText(review, rounds) {
  if (!review) return reviewing ? 'No local review ran.' : NO_REVIEW;
  if (review.verdict === 'approve') {
    return `The local reviewer${by(review)} approved after ${rounds} round(s).`;
  }
  return `The local reviewer${by(review)} still had ${review.findings.length} finding(s) after ${rounds} round(s).`;
}

async function review(pr, round) {
  if (!reviewing) return null;
  const r = await agent(`${reviewer(repo, pr)}${viaCommand}`, {
    label: `review #${pr.number} (${round})`,
    phase: 'Babysit',
    model: reviewModel,
    schema: REVIEW,
  });
  if (!r || r.verdict === 'not-run') return null;
  return passed(r) ? { ...r, verdict: 'approve' } : r;
}

async function rounds(pr) {
  let localReview = typeof pr.localReview === 'string' ? pr.localReview : null;
  let reviews = 0;
  let pending = null;
  let last = null;

  if (pr.review === true) {
    reviews = 1;
    pending = await review(pr, reviews);
    if (pending) localReview = reviewText(pending, reviews);
  }

  for (let round = 1; round <= MAX_ROUNDS; round++) {
    const final = round === MAX_ROUNDS;
    const findings =
      pending?.verdict === 'needs-attention'
        ? `\n\nThe local reviewer's findings to check:\n${JSON.stringify(pending.findings, null, 2)}`
        : '';
    last = await agent(
      `${shepherd(repo, pr, requestReviewers)}\n\n## Task\n\nWork in ${pr.mode} mode. This is round ${round} of ${MAX_ROUNDS}.${
        final ? ' It is the last round: hand off either way.' : ''
      }\n\nLocal review result for the handoff comment: ${localReview ?? reviewText(null)}${findings}${answered}`,
      { label: `babysit #${pr.number} round ${round}`, phase: 'Babysit', schema: ROUND },
    );
    if (last?.outcome !== 'waiting') pending = null;
    if (!last) {
      return {
        number: pr.number,
        outcome: 'failed',
        rounds: round,
        summary: 'The shepherd stopped without an answer.',
      };
    }
    if (FINISHED.includes(last.outcome)) {
      return {
        number: pr.number,
        outcome: last.outcome,
        rounds: round,
        summary: last.summary,
        humanTodo: last.humanTodo ?? '',
        localReview,
      };
    }
    if (!final && last.codeChanged && reviews < MAX_REVIEWS) {
      reviews++;
      pending = await review(pr, reviews);
      if (pending) localReview = reviewText(pending, reviews);
    }
  }

  return {
    number: pr.number,
    outcome: 'blocked',
    rounds: MAX_ROUNDS,
    summary: `${last.summary} It used all ${MAX_ROUNDS} rounds.`,
    humanTodo: last.humanTodo ?? '',
    localReview,
  };
}

phase('Babysit');
log(`Babysitting ${prs.length} pull request(s) in ${repo}, up to ${MAX_ROUNDS} rounds each.`);
async function cleanUp(pr) {
  const cleaned = await agent(
    `Remove the worktree at ${worktree(pr)} in ${repo}, the repository in your working folder. ${UNATTENDED} When \`git worktree list\` doesn't show it, return missing. Otherwise run \`git worktree remove <path>\` once, without \`--force\`, and return removed, or refused with git's message when it fails. Run nothing else.`,
    { label: `clean up #${pr.number}`, phase: 'Babysit', schema: CLEANED },
  );
  return cleaned?.status === 'removed' || cleaned?.status === 'missing'
    ? ''
    : `Remove the worktree at ${worktreePath(pr)} by hand: ${cleaned?.reason || 'the workflow could not remove it'}.`;
}

async function babysit(pr) {
  const result = await rounds(pr);
  const leftover = await cleanUp(pr);
  if (!leftover) return result;
  return { ...result, humanTodo: [result.humanTodo, leftover].filter(Boolean).join(' ') };
}

const results = await pipeline(prs, babysit);

return {
  started: true,
  repo,
  results: results.map(
    (result, i) =>
      result ?? {
        number: prs[i].number,
        outcome: 'failed',
        summary: 'The workflow lost this pull request.',
      },
  ),
  next: 'Report one row per pull request: number, outcome, what the user still has to do. Give no URLs.',
};
