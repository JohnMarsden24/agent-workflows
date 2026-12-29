export const meta = {
  name: 'plan-dependabot',
  description:
    "Finds this repository's open Dependabot alerts in scope that nothing covers yet and groups them into fixes",
  whenToUse:
    'Run the agent-workflows:setup skill first. Started by the agent-workflows dependabot skill with the repository and scope to plan. Started with no repository, do not call Workflow: tell the user to run /agent-workflows:dependabot.',
  phases: [{ title: 'Find', detail: 'list the open alerts that nothing covers yet' }],
};

const MAX_ALERTS = 40;
const MAX_FIXES = 20;
const MODES = ['local', 'cloud'];
const REPO = /^[\w.-]+\/[\w.-]+$/;
const SEVERITY = ['critical', 'high', 'medium', 'low'];

const FOUND = {
  type: 'object',
  required: ['alerts', 'inScope', 'covered'],
  properties: {
    alerts: {
      type: 'array',
      items: {
        type: 'object',
        required: ['number', 'severity', 'created', 'package', 'manifest'],
        properties: {
          number: { type: 'integer', minimum: 1 },
          ghsa: { type: 'string' },
          severity: { type: 'string', enum: SEVERITY },
          created: { type: 'string', description: 'created_at, as GitHub gives it' },
          package: { type: 'string' },
          ecosystem: { type: 'string' },
          manifest: { type: 'string' },
        },
      },
    },
    inScope: { type: 'integer', minimum: 0, description: 'open alerts in scope' },
    covered: {
      type: 'integer',
      minimum: 0,
      description: 'of those, the ones an open pull request covers',
    },
    applied: {
      type: 'string',
      description:
        "the repository's own rule on which alerts are in scope, when you applied one, in one sentence",
    },
    ask: {
      type: 'array',
      items: { type: 'string' },
      description:
        "what the repository's instructions or skills say to ask a person for that this work needs and doesn't give, each as one question; empty when nothing",
    },
    error: { type: 'string', description: "when the alerts can't be read: why" },
  },
};

let input = args;
if (typeof input === 'string') {
  try {
    input = JSON.parse(input);
  } catch {
    input = null;
  }
}

const mode = MODES.includes(input?.mode) ? input.mode : null;
const scope = typeof input?.scope === 'string' && input.scope.trim() ? input.scope.trim() : '';
const repo = typeof input?.repo === 'string' && REPO.test(input.repo) ? input.repo : '';
if (!mode || !repo) {
  return {
    started: false,
    next: 'This workflow was started without a mode or a repository, so it did nothing. Say so in one line and tell the user to run /agent-workflows:dependabot.',
  };
}

const f = await agent(
  `List the open Dependabot alerts in ${repo}, the repository in your working folder, that are in scope and that nothing covers yet. The user's scope is: ${scope || 'every open alert'}. When the repository's instructions or skills say which alerts are in scope, such as the packages, manifests or folders a team owns, apply that too and use any skill they name for it.
Read the alerts with \`gh api --paginate 'repos/${repo}/dependabot/alerts?state=open'\`. A repository can have thousands, so filter in the shell with jq and let only the result reach you. Keep any scratch files in a folder from \`mktemp -d\` and delete it when you're done. An alert is covered when an open pull request from \`gh pr list --repo ${repo} --state open --limit 1000 --json body,headRefName\` fixes it: its body says "Fixes Dependabot alert #<number>", matching the whole number, or names the alert's GHSA ID, or its head branch is Dependabot's own update of the same package in the manifest's folder, such as \`dependabot/npm_and_yarn/<folder>/<package>-<version>\`. Match those in the shell too.
Return the uncovered alerts in scope, most severe first and then oldest first, at most ${MAX_ALERTS}, with the counts of alerts in scope and of those covered. GitHub is read only for you, and you change no files.
Also list what the repository's instructions or skills say to ask a person for that a fix for these alerts needs and the alerts don't give. Write each as one question, and leave the list empty when there is nothing.`,
  { label: 'find alerts', phase: 'Find', schema: FOUND },
);

if (!f || f.error) {
  return {
    started: true,
    repo,
    plan: [],
    alerts: { error: f?.error || 'The search stopped without an answer.' },
    dropped: [],
    next: 'Say why the alerts could not be read, in one line.',
  };
}

const rank = (s) => SEVERITY.indexOf(s);
const listed = f.alerts.filter((a) => Number.isInteger(a?.number) && rank(a.severity) >= 0);
const groups = new Map();
const folder = (manifest) => manifest.replace(/[^/]*$/, '') || './';
for (const a of listed) {
  const id = `${a.package}\n${folder(a.manifest)}`;
  const fix = groups.get(id) ?? {
    mode,
    package: a.package,
    folder: folder(a.manifest),
    manifests: [],
    severity: a.severity,
    oldest: a.created,
    alerts: [],
  };
  if (rank(a.severity) < rank(fix.severity)) fix.severity = a.severity;
  if (a.created < fix.oldest) fix.oldest = a.created;
  if (!fix.manifests.includes(a.manifest)) fix.manifests.push(a.manifest);
  fix.alerts.push({
    number: a.number,
    ...(a.ghsa ? { ghsa: a.ghsa } : {}),
    package: a.package,
    severity: a.severity,
  });
  groups.set(id, fix);
}

const fixes = [...groups.values()].sort(
  (a, b) => rank(a.severity) - rank(b.severity) || (a.oldest < b.oldest ? -1 : 1),
);
const dropped = fixes.slice(MAX_FIXES).map((d) => ({
  package: d.package,
  alerts: d.alerts.map((a) => a.number),
}));
if (dropped.length > 0) log(`Planning the first ${MAX_FIXES} fixes; left out ${dropped.length}.`);

return {
  started: true,
  repo,
  plan: fixes.slice(0, MAX_FIXES).map(({ oldest, ...fix }) => fix),
  alerts: {
    inScope: f.inScope,
    covered: f.covered,
    listed: listed.length,
    ...(f.applied ? { applied: f.applied } : {}),
  },
  dropped,
  questions: [
    ...new Set(
      (Array.isArray(f.ask) ? f.ask : [])
        .filter((q) => typeof q === 'string' && q.trim())
        .map((q) => q.trim()),
    ),
  ],
  next: 'Show the plan and confirm it, as step 3 of the dependabot skill says.',
};
