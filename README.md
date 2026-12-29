# agent-workflows

Agents can do useful work. Getting them to do it shouldn't need a new tool or a new process.

Ask Claude Code in your own words and get back pull requests ready for review:

- "Triage unassigned to do tickets"
- "Fix critical Dependabot alerts"
- "Babysit my open pull requests"

That's all it takes. There are no commands to learn, nothing to add to your repos and nothing else
to install. It uses the GitHub CLI and issue tracker access you already have.

> **Claude Code only.** It runs on Claude Code's
> [dynamic workflows](https://code.claude.com/docs/en/workflows).

## What you get

### Triage

Describe the tickets you want worked on, from Jira, Linear, GitHub Issues or whichever tracker your
team uses. Get back pull requests.

It reads each ticket, works out which repo it belongs to and skips anything already in progress or
shipped. It builds the rest on your machine or hands them to Copilot cloud agent. When a ticket
isn't clear enough to build, it drafts a question for the reporter with a suggested answer, and
posts it once you approve it.

### Dependabot

Say which alerts you want fixed. Get back pull requests.

It finds the open alerts nobody is working on yet, most severe first, and makes one pull request per
package. Merging it closes the alerts.

### Babysit

Get your open pull requests ready for review.

It works through review comments, failing checks and conflicts until each pull request is ready for
review, then hands it off with a comment saying what's left. It covers your own pull requests and
the ones Copilot opened for you.

Triage and Dependabot babysit every pull request they open, so you only pick up work that's ready
for review.

## How it works

You ask, it shows you a plan and you confirm once. Your Claude Code session only orchestrates.
Workflows do the research, building, reviewing and babysitting in the background, `/workflows` shows
their progress and you get one report at the end.

Agents write the code on your machine in git worktrees, or Copilot cloud agent writes it, whichever
you pick at setup. When code changes, a reviewer on a different Claude model checks it before it's
handed to you.

Every run ends with a handoff: a pull request handed to you, ready to review and merge or with a
comment saying what's left.

GitHub holds CI runs on Copilot's commits until someone approves them. Babysit approves them with
your GitHub account, so CI can run code you haven't read. If the change touches `.github/`, babysit
leaves the runs for you to approve. If you don't want that for a repo, leave it out of your
settings.

## Get started

```text
/plugin marketplace add JohnMarsden24/agent-workflows
/plugin install agent-workflows@agent-workflows
```

Restart Claude Code in auto mode, with `claude --permission-mode auto` or Shift+Tab, then ask for
what you want. The first time, it finds your issue tracker and board and asks whether agents run on
your machine or in Copilot. Run `/agent-workflows:setup` to change them later.

You need:

- Claude Code in auto mode. In other modes every `git push` and `gh` call asks for permission, and
  the run stops at the first one.
- The [GitHub CLI](https://cli.github.com/), signed in.
- For triage, a way to read your issue tracker: an MCP server or CLI for it, such as the Atlassian
  MCP server or `jira` CLI for Jira, the Linear MCP server, or the GitHub CLI for GitHub Issues.

## Make it fit your repo

Agents follow your repo's own `AGENTS.md`, `CLAUDE.md` and skills for how to build, test, name
branches and title pull requests. To change how they work in a repo, add a line there. You don't
need to change the plugin.

The plugin changes none of your Claude Code settings, and uninstalling it removes it completely,
settings included.
