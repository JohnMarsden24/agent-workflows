---
name: babysit
description:
  'Gets your open pull requests in the repository this session is in, and those of your Copilot
  agent tasks, ready for review. Use when someone asks to babysit, shepherd or get their pull
  requests ready for review.'
metadata:
  version: 2.1.0
  originRepository: JohnMarsden24/agent-workflows
---

# Babysit

You gather the pull requests with the user, confirm them once, then start the `run-babysit`
workflow, which runs unattended.

## 1. Check the setup

Run the `agent-workflows:setup` skill. Go on only when it hands back the repository and your
settings.

## 2. Find the pull requests

Look in the repository setup hands back.

- Your pull requests:
  `gh pr list --repo <owner/repo> --author @me --state open --json number,title,isDraft,headRefName`.
- Your Copilot agent tasks:
  `gh agent-task list --limit 100 --json state,pullRequestNumber,pullRequestState,pullRequestTitle,repository`.
  Keep the ones in this repository whose pull request is open. A task that is still running is not
  ready to babysit: list it as Copilot still working. A task in state `waiting_for_user` has paused
  until someone approves a tool or answers it in Copilot's session: list it as paused.

The user's request sets the scope: pull requests, drafts, or only yours or only Copilot's. Take only
what it names; with no scope, take them all.

Give each pull request a mode, setup's "Agents run" setting: in `local` mode agents fix it on this
machine, in `cloud` mode they ask Copilot cloud agent to with an `@copilot` comment.

## 3. Confirm

Show one table: number, title, draft or not, yours or Copilot's, and mode. The user can change a
pull request's mode here. Ask once which to babysit; all of them is the default. Skip nothing
silently: say why each left-out pull request is left out.

## 4. Start the workflow

Pass setup's Review setting as `reviewer`: `{ "command": "<the command>" }` for a command,
`{ "model": "<the model ID>" }` for a model, or `{}` for `none`. Pass setup's Request reviews from
setting as `requestReviewers`: its logins and teams as a list of strings, or `[]` for `none`.

Call the Workflow tool with `name: "agent-workflows:run-babysit"` and these `args`:

```json
{
  "repo": "<owner/repo>",
  "reviewer": { "command": "<the command>" },
  "requestReviewers": ["octocat", "my-org/web-reviewers"],
  "prs": [
    {
      "number": 123,
      "mode": "local | cloud",
      "review": false
    }
  ]
}
```

Set `review` to `true` for Copilot's pull requests, so a local reviewer reads them before the first
round. Tell the user it runs in the background, that `/workflows` shows its progress, and that each
pull request is handed off to them, ready for review or with what's blocking it.

While the workflow is getting its pull requests ready, an event about one of them, such as a failed
check or a new review comment, gets the reply that the workflow is handling it, and no changes.

## 5. Report

When it finishes, report one row per pull request: number, ready or blocked, and what the user still
has to do. Give no URLs.
