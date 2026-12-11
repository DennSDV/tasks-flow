# ISSUE_TRIAGE — Issue Classification Standard and Handling Flow

This file defines the Issue label system, classification standard, and handling flow of the dsh-web repository, for the shared use of maintainers and contributors. The goal is to make every open Issue searchable, claimable, and traceable.

## Label System

| Label | Meaning | When to apply it |
| --- | --- | --- |
| `bug` | The feature does not behave as expected, an error occurs, or there is a compatibility problem | There is a clear failure symptom or reproduction steps |
| `enhancement` | A new feature request or a suggestion to improve an existing feature | It requests a new capability or a better experience |
| `documentation` | Documentation improvement (README / docs / comments) | Content is missing, outdated, or unclear |
| `question` | A usage question, neither a defect nor a feature request | It needs an answer to "how do I use it / why" |
| `good first issue` | An entry task suitable for a new contributor | Small scope, clear acceptance criteria, no dependency on deep context |
| `duplicate` | A duplicate of an existing Issue | The content is the same as, or heavily overlaps with, an existing open/closed Issue |
| `help wanted` | Community help is needed | A maintainer confirmed that external PRs are accepted and there is no schedule yet |
| `invalid` | Not a problem of this repository, or not reproducible | An environment problem, a false report, or missing information that cannot be followed up on |
| `wontfix` | Explicitly not going to be done | Out of the repository scope (for example it would require modifying the DSH core) or rejected after discussion |

Label names match the GitHub defaults, and no temporary labels are created inside the repository; a new label must be registered in `ISSUE_TEMPLATE` and in this document at the same time.

## Classification Flow

After a new Issue is created, handle it in this order:

1. **Duplicate check**: search the `duplicate` label and title keywords; if it duplicates an existing open/closed Issue, apply `duplicate` and close it, commenting with the link to the original Issue.
2. **Determine the type**: judge `bug` / `enhancement` / `documentation` / `question` from the title prefix and the body template, and apply the matching label.
3. **Request missing information**: when a Bug report body lacks reproduction steps, environment information, screenshots, a smoke test, or code references, comment asking the author to supply them, and keep the `question` or `bug` label while waiting for a reply.
4. **Entry task**: append `good first issue` to a task with small scope and clear acceptance; do not add it to tasks that touch the deep plugin architecture or would require modifying the DSH core.
5. **Open for claiming**: append `help wanted` to a task that is confirmed open to community help and has no maintainer schedule; do not add it to a task already claimed by a maintainer or planned for a schedule.

## Closing Standard

An Issue may be closed as soon as any one of the conditions below is met, and closing must always come with an explanatory comment:

- **Implemented**: the feature has been merged into main (local development and remote PRs are merged into the `dev` integration branch first, and into `main` after the tests pass) and released; the comment names the commit / merge / version number;
- **Duplicate**: the comment includes the link to the original Issue;
- **Answered**: a `question` type Issue has a conclusion, and the comment gives the answer;
- **Outdated**: the feature or mechanism it depends on has changed and no longer applies;
- **Out of scope**: it would require modifying the DSH core source or is not this repository's responsibility; the comment explains why (the `wontfix` label can be used).

The closing reason is recorded through the GitHub `completed` / `not_planned` states, so it stays traceable. When an author believes the closure is wrong, they can say so in the comments and a maintainer re-evaluates.

## Maintainer Quick Reference

```sh
# Apply labels (several, comma-separated)
gh issue edit <n> -R DennSDV/tasks-flow --add-label "bug,good first issue"

# Close with an explanation (completed / not_planned)
gh api -X PATCH repos/DennSDV/tasks-flow/issues/<n> \
  -f state=closed -f state_reason=completed
gh issue comment <n> -R DennSDV/tasks-flow --body "explanation"

# List the open Issues that still need classification
gh issue list -R DennSDV/tasks-flow --state open \
  --json number,title,labels --jq '.[] | select(.labels|length==0)'
```

## Automation

The automation workflows pre-screen, assign, and can close Issues automatically when an Issue is created, without human confirmation; the author can request a reopen through a comment, which a maintainer evaluates:

- `.github/workflows/auto-assign-issues.yml`: triggered when a new Issue is created, excluding pull request payloads, and it uniformly replaces the assignee of every Issue with the collaborator `Aa728848`; it does not read the PR category routing and has no owner fallback;
- `.github/workflows/stale-assignment.yml`: checks the open items every day, but it only handles PRs carrying a `pull_request` payload; a PR assigned to a collaborator that has had no comment or review activity from them for more than 14 days is handed over to the repository owner, while Issues do not take part in that escalation;
- `.github/workflows/issue-dedup.yml`: automatically applies the `duplicate` label to a suspected duplicate Issue, comments with the link to the original Issue, and closes it (`not_planned`); the author can reply explaining the difference to request a reopen;
- `.github/workflows/issue-template-enforcer.yml`: when the required parts of a Bug report (including screenshots, a smoke test, and referenced code) are missing or invalid, or the Issue has no `bug` label, it automatically comments an explanation and closes it (`not_planned`); a complete supplement can request a reopen;
- The automation only does the pre-screening; the final decision on manual label completion and on "reopen / do not reopen" is made by a maintainer.

## Contributor Guide

- Before opening an Issue, search the labels and keywords to confirm there is no duplicate;
- This repository does not accept direct PR submissions from external contributors: all four kinds of content contributions have moved to their own repositories (see the "PR Scope" section of [CONTRIBUTING.md](CONTRIBUTING.md)), and other changes such as plugin features should be discussed first through an Issue and handled by a maintainer. The repository is currently in a temporary open window: apart from the four redirect categories above, external PRs are not closed; see the "Temporary Open Window" section of [CONTRIBUTING.md](CONTRIBUTING.md) for how to restore the previous behavior.
- Submit with the [Issue template](.github/ISSUE_TEMPLATE/standard_issue.yml); a Bug report is submitted with the "Bug report" form, which automatically applies the `bug` label, and it must include reproduction steps, environment information, screenshots, a smoke test, and referenced code;
- To claim a task, prefer picking a `good first issue` or `help wanted` one and leave a comment;
- If the problem still exists after an Issue is closed, reopen it and add the latest information instead of opening a new Issue that repeats the description.
