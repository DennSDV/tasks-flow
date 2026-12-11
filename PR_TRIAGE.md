# PR_TRIAGE — PR Classification and Approval Routing

This file defines the automatic classification and dispatch routing mechanism for PRs in the dsh-web repository: after a PR is opened, `.github/workflows/auto-assign-pr-reviewers.yml` classifies it based on the category checked in the PR description (the `PR Category` section), the changed files, and the title, and automatically sets the matching collaborator as the assignee and requests their review, corresponding to the automatic dispatch of Issues in [ISSUE_TRIAGE.md](ISSUE_TRIAGE.md).

## Routing Configuration

The mapping from categories to approvers lives in `.github/pr-review-routes.json`:

| Field | Description |
| --- | --- |
| `routes[].name` | The unique name of the category; it appears in the routing logs and the comments |
| `routes[].label` | The display name of the category |
| `routes[].types` | The list of labels of the checked items in the "PR Category" field of the PR description; any checked item matches |
| `routes[].authors` | The list of PR author login names; the author matching any of them matches (an optional dimension, used for scenarios that need a handover by author) |
| `routes[].paths` | The list of changed-file globs (`*` does not cross directories, `**` crosses them); any matching file matches |
| `routes[].title` | A title regular expression (case-insensitive), optional |
| `routes[].reviewers` | The list of GitHub user names; when matched, review is requested from these users |
| `routes[].assignees` | The list of GitHub user names; when matched, these users are set as the PR assignees (optional) |

Matching rule: a match occurs when any of `authors`, `types`, `paths`, and `title` matches; several categories can match at the same time, and the assignees and reviewers are each the union of the matches; the PR author themselves is filtered out (to avoid self-review; a route matched only by the author contributes an empty set and is taken over by the other matching routes), and draft PRs do not trigger anything. The workflow reads the configuration from the base branch (a PR cannot modify its own routing), and skips it with a warning when the read fails.

## Current Routes

| name | Category | Checked item | Assignee / approver |
| --- | --- | --- | --- |
| `plugins` | Plugin features (task board / right panel / remote Web UI / SSH / settings / aggregate package) | Plugin features (task board / right panel / remote Web UI / SSH / settings / aggregate package) | zhu1090093659 |
| `maintenance` | Maintenance / other | Maintenance / other | zhu1090093659 |

A PR that matches no category falls back to `defaultRoute`, which goes to zhu1090093659.

Skins / Skin Center, the community plugin index, and presets have no route: those three kinds of content contributions have moved to their own repositories, so a PR of these three kinds submitted to this repository is closed by `.github/workflows/reject-non-content-pr.yml` and redirected to [dsh-skins](https://github.com/zhu1090093659/dsh-skins) / [dsh-community-plugins](https://github.com/zhu1090093659/dsh-community-plugins) / [dsh-presets](https://github.com/zhu1090093659/dsh-presets); a PR that checks the "new pet inclusion" type is likewise redirected to [dsh-pet](https://github.com/zhu1090093659/dsh-pet). The workflow recognizes the checked items by the label prefix in the template, and the template may append explanatory text after the label. This repository no longer accepts any external content contribution; external PRs are closed by that workflow and pointed at the matching separate repository or Issue. The repository is currently in a temporary open window: apart from the four redirect categories above, external PRs are not closed; see the "Temporary Open Window" section of [CONTRIBUTING.md](CONTRIBUTING.md) for how to restore the previous behavior.

Adding a category: append an entry to `routes` and keep this table in sync; routing purely by title only needs `title`, for example `{"name": "community", "title": "^community", "reviewers": ["zhu1090093659"]}`; routing by category only needs `types`, whose value is the label of the checked item in the "PR Category" field of the PR description (it must match the template), for example `{"name": "<category name>", "types": ["<PR category checked item label>"], "assignees": ["<user name>"], "reviewers": ["<user name>"]}`; routing by author handover only needs `authors`: `{"name": "maintainer", "authors": ["Aa728848"], "reviewers": ["zhu1090093659"]}` (not enabled currently).

## Automated Behavior

- Trigger: `opened` / `reopened` / `synchronize` / `ready_for_review` of `pull_request_target`;
- On a match it calls `pulls.requestReviewers` to request a review, and calls `issues.addAssignees` to set the users in `assignees` as the PR assignees;
- On `opened` it also publishes a category routing comment (the assignees and the reviewers);
- On no match it sets no assignee, requests no reviewer, and only logs.

## Merge Gates

`dev` and `main` branch protection: the required status checks are `CI checks` / `plugin-mount` / `Validate PR contribution evidence` (GitHub Actions, with strict turned off); **the number of required human approvals is 0** — once the checks are green, a collaborator with write permission (such as Aa728848) can merge the PR on their own (including a PR they submitted), without waiting for a maintainer approval; maintainers can still add a review at any time.

## Maintainer Quick Reference

```sh
# Request a review manually
gh pr edit <n> -R DennSDV/tasks-flow --add-reviewer Aa728848

# Show the changed files of a PR
gh api repos/DennSDV/tasks-flow/pulls/<n>/files --jq '.[].filename'
```
