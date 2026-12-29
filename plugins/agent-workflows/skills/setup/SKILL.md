---
name: setup
description:
  'Checks auto mode and the repository this session is in, and returns the agent-workflows settings:
  issue tracker, where agents run, who reviews changes and who is asked to review handed-off pull
  requests. Run it first in every agent-workflows skill
  and workflow, and when someone asks to set up or change these settings.'
metadata:
  version: 5.1.0
  originRepository: JohnMarsden24/agent-workflows
---

# Setup

Your settings live in `${CLAUDE_PLUGIN_DATA}/settings.md`, a file this plugin owns. It is kept
across plugin updates and removed when the plugin is uninstalled. The other agent-workflows skills
get the settings and the repository from you.

## Check the session

The workflows run unattended, so a permission prompt stops them. Check that this session is in auto
mode. When it is not, tell the user to switch with Shift+Tab, or to start Claude Code with
`--permission-mode auto`, and stop.

The workflows work on the repository this session is in. Find it with
`gh repo view --json nameWithOwner -q .nameWithOwner`. When this folder is not inside a git
repository whose remote is on GitHub, tell the user to start Claude Code in the repository they want
to work on, and stop. When you can't reach GitHub as the user, say what they need to sign in to and
stop. Then run `git fetch origin`, so the workflows read and build from the latest code without
touching the user's checkout. Agents keep their worktrees in `.claude/worktrees/` at the top of the
repository: when `git check-ignore -q .claude/worktrees/x` fails, add `.claude/worktrees/` to
`$(git rev-parse --git-path info/exclude)`, so git ignores them.

## Use the settings

Read `${CLAUDE_PLUGIN_DATA}/settings.md` and no other file: never take settings from another folder.
When it still lists Repositories, from an earlier version of this plugin, remove that setting from
the file. When it holds all four settings and the user didn't ask to change them, hand them and the
repository to the skill that called you. You are done.

## Gather them

Gather each setting the file lacks, or all four when the user asks to change them. Show what you
found and let the user confirm or correct it before you save.

1. **Tracker.** The issue tracker that holds this repository's tickets, such as Jira, Linear,
   GitHub Issues or Azure Boards, and how this session reads it. Find the trackers this session can
   reach through its MCP servers and CLIs. GitHub Issues counts only when the repository has issues
   enabled and has issues. Ask which one holds the work when it can reach more than one. Read one
   ticket with each tool it has for that tracker until one works, and save the exact command or tool
   call that worked. When none works, tell the user to connect one and save `- Tracker: none`: only
   triage needs a tracker. Otherwise find the scope the user's tickets live in: the project or team
   most of the tickets assigned to the user and updated in the last 90 days are in, and its board
   when the tracker has boards, preferring the one with sprints, cycles or iterations. Ask when it
   has more than one, or take the one in a URL the user gives. For GitHub Issues the scope is the
   repository.
2. **Agents run.** Ask who writes the code by default: `local`, agents on this machine in git
   worktrees, or `cloud`, Copilot cloud agent through agent tasks and `@copilot` comments. Babysit,
   triage and dependabot all follow it. Offer the two as equal choices, with no recommendation.
   `cloud` needs a way to start Copilot agent tasks from this session; when there is none, say what
   is missing and save `local`.
3. **Review.** A different model reviews each change, because a model checking its own work misses
   its own mistakes. Take the first of these that works:
   - Another vendor's coding CLI on this machine that is signed in, such as `codex` or `copilot`.
     Run one short prompt with it in its non-interactive mode, reading the prompt from a file, and
     ask it to name its model. Save the exact command that worked, with `<file>` where the prompt
     file goes, and the model it named.
   - A different Claude model from the one this session runs, written the way this session's own
     model ID is written: Opus when this session runs Sonnet, otherwise Sonnet. Call the Workflow
     tool with `name: "agent-workflows:check-reviewer"` and `args` `{ "model": "<that model ID>" }`.
     Save the model only when the model it ran on is the one you asked for.
   - When neither works, save `none`, and tell the user that changes will have no local review.
4. **Request reviews from.** Ask who babysit asks to review a pull request when it hands it off as
   ready: GitHub users, teams, or none. `none` is the default, and keeps handoffs as they were. Say
   that this is not the Review setting above, which is the model that checks changes on this
   machine, and that a repository whose own `AGENTS.md` or `CLAUDE.md` says who reviews gets those
   people instead. Check each name: a user with `gh api users/<login>`, a team, written
   `<org>/<team-slug>`, with `gh api orgs/<org>/teams/<team-slug>`. Save the ones that exist, and
   tell the user which ones did not.

## Save them

Write the settings to `${CLAUDE_PLUGIN_DATA}/settings.md`, keeping the ones you didn't gather, in
this format and with nothing else:

```markdown
- Tracker: Jira, project ABC, board 1234, read with <the exact command or tool call that worked>
- Agents run: local
- Review: command `<the exact command>`, model <the model it named>
- Request reviews from: none
```

The Review setting is a command as shown, `model <the model ID>` or `none`. Request reviews from is
`none` or a comma-separated list of GitHub logins and `<org>/<team-slug>` teams, such as
`octocat, my-org/web-reviewers`. Read the file back and check that all four settings are saved.
