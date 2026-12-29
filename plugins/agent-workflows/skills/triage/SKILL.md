---
name: triage
description:
  'Takes the issue tracker tickets for the repository this session is in to pull requests ready for
  review, built locally or by Copilot cloud agent. Use when someone asks to triage, pick up or work
  tickets or issues from Jira, Linear, GitHub Issues or another tracker.'
metadata:
  version: 4.0.0
  originRepository: JohnMarsden24/agent-workflows
---

# Triage

You orchestrate: workflows read the issue tracker and the code, and you show their results to the user and start
the next one. `plan-triage` researches the tickets and routes each one, you confirm the plan once,
and `run-triage` builds them unattended. `post-questions` posts the questions the user approves in
step 7, the only writes to the tracker. Everything happens in the repository setup hands back; tickets for
other repositories are left out.

## 1. Check the setup

Run the `agent-workflows:setup` skill. Go on only when it hands back the repository and your
settings with a Tracker that is not `none`. Use its access method for the whole run.

## 2. Plan the tickets

The user's request sets the tickets: keys it lists, or a selection it describes, such as "unassigned
tickets" or "my tickets in progress". Pass a description as one selection, in the user's words; the
workflow turns it into a query for the tracker. Ask how to pick them only when the request gives neither:

- the current sprint, cycle or iteration of their board, from setup's settings,
- by label,
- by status,
- or a query in the tracker's own syntax they give, such as JQL.

Call the Workflow tool with `name: "agent-workflows:plan-triage"` and these `args`, with the
repository from setup, and the Tracker and "Agents run" from setup's settings:

```json
{
  "tracker": "<the tracker and how setup says this session reads it>",
  "mode": "local | cloud",
  "repo": "<owner/repo>",
  "scope": "<the project, team, board or repository from the Tracker setting>",
  "keys": ["<a ticket key, such as ABC-123 or #42>"],
  "select": "<the selection, when there are no keys>"
}
```

Tell the user it researches each ticket in the background and that `/workflows` shows its progress.

## 3. Wait for the plan

The workflow returns one row per ticket with a route:

| Route          | Meaning                                                               |
| -------------- | --------------------------------------------------------------------- |
| `local`        | "Agents run" is `local`.                                              |
| `copilot`      | "Agents run" is `cloud`.                                              |
| `unsure`       | It may belong in another repository. The row says why.                |
| `needs-answer` | The ticket doesn't say what to build. The row carries the question.   |
| `skip`         | A pull request or Copilot task already works on it.                   |
| `done`         | A merged pull request already delivers it. The user moves it to Done. |

Tickets that belong in another repository are not in the plan. The workflow returns them as
`elsewhere`.

When it returns a `search` with an `error`, the tracker could not be searched, which is not the same
as no tickets matching. Say that triage could not read the tracker, the access method it tried and
the error, and ask the user to check that access, for example by signing back in. Don't ask for
another selection.

When it returns a `search` with more matching tickets than it planned, say how many, for example
"Planning 20 of 143 matching tickets." When it reports tickets it left out, name them. When it
returns tickets `elsewhere`, say how many in one line, for example "Left out 4 tickets that belong
in other repositories," and name them only when the user asks.

## 4. Confirm

Show one numbered table: key, summary, route and reason. Ask once: run the `local` and `copilot`
tickets, or change the plan. The user can drop tickets, move one between `local` and `copilot`, or
move an `unsure` one to either. When the user changes it, show the new table and ask again. When
they correct the selection, in their words or as a query, plan again from step 2.

When the plan returns `questions`, things the repository's instructions say to ask a person for, ask
each one in the same message, once for the whole run. Keep each answer word for word.

## 5. Start the build

Pass setup's Review setting as `reviewer`: `{ "command": "<the command>" }` for a command,
`{ "model": "<the model ID>" }` for a model, or `{}` for `none`.

Call the Workflow tool with `name: "agent-workflows:run-triage"` and these `args`, with the
confirmed `local` and `copilot` rows:

```json
{
  "tracker": "<the tracker and how setup says this session reads it>",
  "repo": "<owner/repo>",
  "reviewer": { "command": "<the command>" },
  "answers": [{ "question": "<a question from the plan>", "answer": "<the user's answer>" }],
  "tickets": [
    {
      "key": "<the ticket key>",
      "route": "local | copilot",
      "base": "<base branch, only when the row has one>",
      "notes": "<the row's notes, word for word, when it has some>"
    }
  ]
}
```

Tell the user it runs in the background, that `/workflows` shows its progress, that Copilot tickets
are waited on for up to 45 minutes, and that each pull request is handed off to them, ready for
review or with what's blocking it.

While the workflow is getting its pull requests ready, an event about one of them, such as a failed
check or a new review comment, gets the reply that the workflow is handling it, and no changes.

## 6. Report

When it finishes, report one row per ticket, the `unsure`, `needs-answer`, `skip` and `done` ones
included: key, pull request number, outcome and what the user still has to do. Give no URLs.

## 7. Post the questions

Each blocked and `needs-answer` ticket comes back with a question and a suggested answer. Draft one
comment for each: the question, then "Suggested answer:" and the suggestion. Show the drafts and ask
once which to post; the user can edit any. Call the Workflow tool with
`name: "agent-workflows:post-questions"` and these `args`, with only the approved comments, word for
word:

```json
{
  "tracker": "<the tracker and how setup says this session reads it>",
  "comments": [{ "key": "<the ticket key>", "text": "<the approved comment>" }]
}
```

When it finishes, say which comments were posted.
