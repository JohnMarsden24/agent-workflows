---
name: dependabot
description:
  'Fixes the open Dependabot alerts in the repository this session is in, in pull requests ready for
  review. Use when someone asks to fix Dependabot or security alerts.'
metadata:
  version: 3.1.0
  originRepository: JohnMarsden24/agent-workflows
---

# Dependabot

You orchestrate: workflows read the alerts and the code, and you show their results to the user and
start the next one. `plan-dependabot` finds the alerts and groups them into fixes, you confirm the
plan once, and `run-dependabot` fixes them unattended.

## 1. Check the setup

Run the `agent-workflows:setup` skill. Go on only when it hands back the repository and your
settings.

## 2. Plan the fixes

Write the scope the user's request gives, such as a severity, package or ecosystem, as one line, so
"fix all critical alerts" gives "critical alerts only". With no scope, leave it out. The workflow
applies the repository's own rules on which alerts are in scope.

Call the Workflow tool with `name: "agent-workflows:plan-dependabot"` and these `args`, with the
repository from setup and "Agents run" from setup's settings:

```json
{
  "mode": "local | cloud",
  "repo": "<owner/repo>",
  "scope": "<the scope>"
}
```

Tell the user it reads the alerts in the background and that `/workflows` shows its progress.

## 3. Confirm

The workflow returns the fixes, most severe and oldest first, each with its alerts and a mode. It
gives the alerts in scope, how many are already covered by an open pull request, how many it listed
and the repository rule it applied to the scope, or why it couldn't read them. When it left fixes
out, or there are more uncovered alerts than it listed, say how many. When it applied a repository
rule, say which in one line.

Show one numbered table: alert numbers, severity, package, manifests and mode. Ask once which fixes
to make, all of them by default. The user can move a fix between `local` and `cloud` here.

When the plan returns `questions`, things the repository's instructions say to ask a person for, ask
each one in the same message, once for the whole run. Keep each answer word for word.

## 4. Start the workflow

Pass setup's Review setting as `reviewer`: `{ "command": "<the command>" }` for a command,
`{ "model": "<the model ID>" }` for a model, or `{}` for `none`. Pass setup's Request reviews from
setting as `requestReviewers`: its logins and teams as a list of strings, or `[]` for `none`.

Call the Workflow tool with `name: "agent-workflows:run-dependabot"` and these `args`:

```json
{
  "repo": "<owner/repo>",
  "reviewer": { "command": "<the command>" },
  "requestReviewers": ["octocat", "my-org/web-reviewers"],
  "answers": [{ "question": "<a question from the plan>", "answer": "<the user's answer>" }],
  "fixes": [
    {
      "mode": "local | cloud",
      "alerts": [
        { "number": 42, "ghsa": "GHSA-xxxx-xxxx-xxxx", "package": "<name>", "severity": "high" }
      ]
    }
  ]
}
```

Tell the user it runs in the background, that `/workflows` shows its progress, and that each fix is
handed off to them as a pull request, ready for review or with what's blocking it. Merging it closes
its alerts.

While the workflow is getting its pull requests ready, an event about one of them, such as a failed
check or a new review comment, gets the reply that the workflow is handling it, and no changes.

## 5. Report

When it finishes, report one row per fix: alert numbers, pull request number, outcome and what the
user still has to do. For a blocked fix, give the upstream constraint. Give no URLs.
