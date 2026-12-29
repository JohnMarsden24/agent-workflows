export const meta = {
  name: 'plan-triage',
  description:
    'Researches issue tracker tickets for this repository and routes each one to a local build, Copilot or a question',
  whenToUse:
    'Run the agent-workflows:setup skill first. Started by the agent-workflows triage skill with the tickets to plan. Started with no tickets, do not call Workflow: tell the user to run /agent-workflows:triage.',
  phases: [
    { title: 'Find', detail: 'list the tickets that match the selection' },
    {
      title: 'Research',
      detail: 'read each ticket, check it belongs to this repository and find any work in progress',
    },
  ],
};

const MAX_TICKETS = 20;
const MODES = ['local', 'cloud'];
const KEY = /^[A-Za-z0-9][\w.-]*$/;
const toKey = (k) => (typeof k === 'string' ? k.trim().replace(/^#/, '') : '');
const REPO = /^[\w.-]+\/[\w.-]+$/;
const BELONGS = ['yes', 'no', 'unsure'];

const ORDER = 'highest priority first, then by rank or manual order where the tracker has one';

const FOUND = {
  type: 'object',
  required: ['total', 'keys'],
  properties: {
    total: { type: 'integer', minimum: 0, description: 'how many tickets match it' },
    keys: { type: 'array', items: { type: 'string' }, description: 'the first keys, in its order' },
    error: {
      type: 'string',
      description: "when the query couldn't run: what the tracker or tool said, in one sentence",
    },
  },
};

const RESEARCH = {
  type: 'object',
  required: ['summary', 'belongs', 'covered', 'question'],
  properties: {
    summary: { type: 'string', description: "the ticket's summary" },
    status: { type: 'string', description: "the ticket's status" },
    belongs: {
      type: 'string',
      enum: BELONGS,
      description: 'whether the work it asks for is built in this repository',
    },
    why: {
      type: 'string',
      description: 'with no or unsure: the evidence, in one sentence',
    },
    covered: {
      type: 'string',
      description:
        'the open pull request or the running Copilot task working on it, for example "pull request 42"; empty when none',
    },
    shipped: {
      type: 'string',
      description:
        'when nothing is open on it: the merged pull request that already delivers what it asks for, for example "pull request 47"; empty when none',
    },
    question: {
      type: 'string',
      description: 'the one question that would settle what to build; empty when clear',
    },
    suggestion: {
      type: 'string',
      description:
        'with a question: the answer you recommend and why, from the ticket and the code',
    },
    ask: {
      type: 'array',
      items: { type: 'string' },
      description:
        "what the repository's instructions or skills say to ask a person for that this work needs and doesn't give, each as one question; empty when nothing",
    },
    base: { type: 'string', description: 'the base branch, only when the ticket names one' },
    notes: {
      type: 'string',
      description:
        'what an engineer should know before starting, from the code: files involved, related pull requests, constraints; at most three sentences',
    },
  },
};

const readOnly = (tracker) =>
  `You run unattended inside a workflow, and your final answer goes back to it. The issue tracker is ${tracker}; read it that way. The tracker and GitHub are read only for you: read, never comment, edit, label, assign or transition. Change no files. Put no URLs in your answer.`;

const research = (key, repo, tracker) =>
  `Research ticket ${key} for triage in ${repo}, the repository in your working folder, so a person can decide who builds it. ${readOnly(tracker)}

1. Read the ticket: summary, description, acceptance criteria, comments, components, labels and links.
2. Decide whether the work it asks for is built in this repository. The repository's own instructions and skills come first: when they say what it owns or how to tell, follow them. Otherwise read its code. Answer no when the work belongs in another repository, and unsure when the evidence doesn't settle it. When it belongs here, note what an engineer should know before starting: the files involved, related pull requests and constraints in the code.
3. Check whether work on it is already in progress: an open pull request that names its key in its title or description, or links it, such as \`Fixes #${key}\` for a GitHub issue, \`gh pr list --repo ${repo} --state open --search "${key}" --json number,title\`, or a Copilot agent task for ${repo} with its key in its pull request title, \`gh agent-task list --limit 100 --json state,pullRequestTitle,repository\`. When nothing is open on it, check whether a merged pull request that names its key already delivers what it asks for: \`gh pr list --repo ${repo} --state merged --search "${key}" --json number,title\`. Name it as shipped.
4. Decide whether an engineer could start from the ticket as written: it says what to build. When it doesn't, write the one question that would settle it, and the answer you would suggest, with the reason from the ticket or the code. A good suggestion lets the reporter reply "yes".
5. List what the repository's instructions or skills say to ask a person for that building this ticket needs and the ticket doesn't give, such as a release branch or a reviewer to request. Write each as one question. Leave the list empty when there is nothing.

Read the code as it is on origin's default branch, which setup has fetched, for example with \`git grep <pattern> origin/<default branch>\` and \`git show origin/<default branch>:<path>\`. Leave the working files and the current branch as they are.

Leave the routing to the workflow.`;

let input = args;
if (typeof input === 'string') {
  try {
    input = JSON.parse(input);
  } catch {
    input = null;
  }
}

const tracker = typeof input?.tracker === 'string' ? input.tracker.trim() : '';
const mode = MODES.includes(input?.mode) ? input.mode : null;
const repo = typeof input?.repo === 'string' && REPO.test(input.repo) ? input.repo : '';
const keys = Array.isArray(input?.keys) ? input.keys.map(toKey).filter((k) => KEY.test(k)) : [];
const select = typeof input?.select === 'string' ? input.select.trim() : '';
const scope = typeof input?.scope === 'string' ? input.scope.trim() : '';

if (!tracker || !mode || !repo || (keys.length === 0 && !select)) {
  return {
    started: false,
    next: 'This workflow was started without tickets, a repository, an issue tracker access method or a mode, so it did nothing. Say so in one line and tell the user to run /agent-workflows:triage.',
  };
}

const scoped = scope
  ? `Scope it to ${scope} unless the selection names another project, team or board. When it names a board, that is the user's board, for a selection that names their board or its sprint, cycle or iteration.`
  : '';

let found = keys;
let search = null;
if (found.length === 0) {
  let listed = null;
  let failure = '';
  try {
    listed = await agent(
      `Find the tickets that match this selection: "${select}". ${readOnly(tracker)}
Write the selection as one query in the tracker's own syntax, such as JQL for Jira or a search for GitHub Issues.${scoped ? ` ${scoped}` : ''} Leave out closed and done tickets unless the selection asks for them. Order the results ${ORDER}, unless the selection asks for another order.
Run it once, asking for the first ${MAX_TICKETS} keys and the total that match. Return the total and those keys in the query's order. When the query can't run, for example because access was refused or the session has expired, return what the tracker or tool said as the error, with a total of 0 and no keys.`,
      { label: 'find tickets', phase: 'Find', schema: FOUND },
    );
  } catch (err) {
    failure = String(err?.message ?? err)
      .trim()
      .slice(0, 200);
  }
  const error = typeof listed?.error === 'string' ? listed.error.trim() : failure;
  found = (listed?.keys ?? []).map(toKey).filter((k) => KEY.test(k));
  const total = listed?.total ?? found.length;
  let why = error;
  if (!why && !listed) why = 'The search stopped without an answer.';
  if (!why && total > 0 && found.length === 0) {
    why = `The search reported ${total} matching tickets but returned no usable keys.`;
  }
  if (why) {
    return {
      started: true,
      repo,
      plan: [],
      dropped: [],
      elsewhere: [],
      search: { error: why, tracker },
      next: `The tracker could not be searched for "${select}". The access method tried was ${tracker}, and the search reported ${JSON.stringify(why.replace(/\.$/, ''))}. Say so in one line, naming that access method, and ask the user to restore access, such as by signing back in, before they run triage again. Then stop: there is no plan to confirm or build.`,
    };
  }
  search = { total };
}
found = [...new Set(found)];
const capped = found.slice(MAX_TICKETS);
found = found.slice(0, MAX_TICKETS);
if (capped.length > 0) {
  log(`Planning the first ${MAX_TICKETS} tickets; left out ${capped.join(', ')}.`);
}
if (search) {
  search.planned = found.length;
  log(`Planning ${found.length} of ${search.total} matching tickets.`);
}
if (found.length === 0) {
  return {
    started: true,
    plan: [],
    dropped: capped,
    elsewhere: [],
    search,
    next: `No tickets matched "${select}". Say so and ask the user for another selection.`,
  };
}

function route(key, r) {
  const row = { key, summary: r.summary, status: r.status ?? '' };
  if (r.covered) return { ...row, route: 'skip', reason: `Already in progress: ${r.covered}.` };
  if (r.shipped) return { ...row, route: 'done', reason: `Already shipped in ${r.shipped}.` };
  if (r.belongs === 'unsure') {
    return { ...row, route: 'unsure', reason: r.why || 'It may not belong in this repository.' };
  }
  if (r.question) {
    return {
      ...row,
      route: 'needs-answer',
      question: r.question,
      suggestion: r.suggestion ?? '',
      reason: 'The ticket does not say what to build.',
    };
  }
  return {
    ...row,
    ...(r.base ? { base: r.base } : {}),
    ...(r.notes ? { notes: r.notes } : {}),
    route: mode === 'local' ? 'local' : 'copilot',
    reason: mode === 'local' ? 'Agents run locally.' : 'Agents run in the cloud.',
  };
}

const unfinished = (key) => ({
  key,
  route: 'needs-answer',
  question: 'Research stopped without an answer. What should be built?',
  suggestion: '',
  reason: 'The research did not finish.',
});

log(`Researching ${found.length} ticket(s) for ${repo}.`);
const researched = await pipeline(found, (key) =>
  agent(research(key, repo, tracker), {
    label: `research ${key}`,
    phase: 'Research',
    schema: RESEARCH,
  }),
);

const plan = [];
const elsewhere = [];
researched.forEach((r, i) => {
  const key = found[i];
  if (!r) plan.push(unfinished(key));
  else if (r.belongs === 'no') elsewhere.push({ key, summary: r.summary, why: r.why ?? '' });
  else plan.push(route(key, r));
});
if (elsewhere.length > 0) {
  log(`Dropped ${elsewhere.length} ticket(s) that belong in other repositories.`);
}
const kept = new Set(plan.map((row) => row.key));
const questions = [
  ...new Set(
    researched
      .filter((r, i) => r && kept.has(found[i]))
      .flatMap((r) => (Array.isArray(r.ask) ? r.ask : []))
      .filter((q) => typeof q === 'string' && q.trim())
      .map((q) => q.trim()),
  ),
];

return {
  started: true,
  repo,
  plan,
  dropped: capped,
  elsewhere,
  questions,
  search,
  next: 'Show the plan and confirm it, as step 4 of the triage skill says.',
};
