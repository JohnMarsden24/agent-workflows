export const meta = {
  name: 'post-questions',
  description: 'Posts the triage questions the user approved as comments on their issue tracker tickets',
  whenToUse:
    'Run the agent-workflows:setup skill first. Started by the agent-workflows triage skill with the comments the user approved. Started with no comments, do not call Workflow: tell the user to run /agent-workflows:triage.',
  phases: [{ title: 'Post', detail: 'one comment per ticket, word for word' }],
};

const KEY = /^[A-Za-z0-9][\w.-]*$/;
const toKey = (k) => (typeof k === 'string' ? k.trim().replace(/^#/, '') : '');

const POSTED = {
  type: 'object',
  required: ['posted'],
  properties: {
    posted: { type: 'boolean' },
    reason: { type: 'string', description: 'when not posted: why' },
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

const tracker = typeof input?.tracker === 'string' ? input.tracker.trim() : '';
const comments = Array.isArray(input?.comments)
  ? input.comments
      .map((c) => ({ ...c, key: toKey(c?.key) }))
      .filter(
      (c) =>
        typeof c?.key === 'string' &&
        KEY.test(c.key) &&
        typeof c.text === 'string' &&
        c.text.trim(),
    )
  : [];
if (!tracker || comments.length === 0) {
  return {
    started: false,
    next: 'This workflow was started without approved comments or an issue tracker access method, so it did nothing. Say so in one line.',
  };
}

const results = await pipeline(comments, async (c) => {
  const done = await agent(
    `Post one comment on ticket ${c.key} in ${tracker}. The comment's text is this JSON string, word for word: ${JSON.stringify(c.text)}. Post it once, and change nothing else in the tracker: no edits, labels, assignments or transitions.`,
    { label: `post ${c.key}`, phase: 'Post', schema: POSTED },
  );
  return {
    key: c.key,
    posted: done?.posted === true,
    reason: done ? (done.reason ?? '') : 'The agent stopped without an answer.',
  };
});

return {
  started: true,
  results: results.map((r, i) => r ?? { key: comments[i].key, posted: false, reason: 'lost' }),
  next: 'Report one line per ticket: key and whether its comment was posted, with the reason when not.',
};
