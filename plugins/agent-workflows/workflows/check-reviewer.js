export const meta = {
  name: 'check-reviewer',
  description: 'Checks that a review agent runs on the model it is given',
  whenToUse:
    'Started by the agent-workflows setup skill with the model to check. Started with no model, do not call Workflow: tell the user to run /agent-workflows:setup.',
  phases: [{ title: 'Check', detail: 'one short agent on the model' }],
};

const RAN = {
  type: 'object',
  required: ['model'],
  properties: { model: { type: 'string', description: 'the exact model ID you run on' } },
};

let input = args;
if (typeof input === 'string') {
  try {
    input = JSON.parse(input);
  } catch {
    input = null;
  }
}

const model = typeof input?.model === 'string' ? input.model.trim() : '';
if (!model) {
  return {
    started: false,
    next: 'This workflow was started without a model, so it did nothing. Say so in one line.',
  };
}

const ran = await agent(
  'Return the exact model ID you run on, as your system prompt gives it. Use no tools.',
  { label: 'check model', phase: 'Check', model, schema: RAN },
);

return {
  started: true,
  asked: model,
  ran: ran?.model ?? '',
  next: 'Save the model as the reviewer only when the model it ran on is the one you asked for.',
};
