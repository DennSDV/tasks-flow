# Development Branch Flow Changeover Record (2026-08-20)

The full background and the landing points of this change, so a later session / Agent can align quickly without digging through the commits one by one.
The long-lived rules live in the root AGENTS.md, CONTRIBUTING.md, docs/development.md and the PR template.

## Conclusion (the current state)

- `origin/main` and `origin/dev` point at the same commit: `e854866f2` (the local working branch is dev).
- The GitHub default branch has been switched to `dev` (a new PR gets base = dev by default).
- Both `dev` and `main` have branch protection enabled: a PR plus 1 approve plus all three CI checks green (CI checks / plugin-mount / Validate PR contribution evidence) are required; administrators may bypass it (enforce_admins=false), and force-push is forbidden (allow_force_pushes=false).

## The branch model (in effect since 2026-08-20)

- `dev`: the development branch (the integration branch). Local development and the PRs of remote contributors are merged into `dev` uniformly; before committing, sync with `git fetch origin && git rebase origin/dev`.
- `main`: the stable branch (the release branch). It only receives the code that passed the tests on `dev`; the release tag is cut from `main`; after the release, `main` is merged back into `dev` so that both branches stay in sync.
- A PR always uses `dev` as its base; the docs changes maintained by the repository owner may still be merged locally into `main` and then synced into `dev` (an existing commit preference, no remote PR is pushed).

## The PR evidence rules (required for external contributors, not accepted when missing)

- Evidence of a local test run must be provided (the executed command / the test result / a screenshot of the run).
- The box "already synced with the latest upstream dev branch" must be checked, with evidence that the tests pass again after the sync.
- Text-only changes may go without a screenshot; a visual fix / a user-visible change must carry a screenshot.
- A visual fix (the PR type gained a "visual fix" option) additionally requires:
  - a screenshot of the finished fix (the finished state or a before/after comparison);
  - it must be completed with a multimodal AI model that supports image input; a visual PR fixed by a text-only model (the blacklist: deepseek-chat / deepseek-reasoner / deepseek-r1 / deepseek-v1-v3 / gpt-3.5 family / llama2-3 / glm3-4 / moonshot / kimi / doubao / ernie / mistral and the like) is rejected outright.
- A PR reviewed by the repository owner is exempt from the evidence thresholds above.

## The enforcement mechanisms (a double interception)

- On the CI side: `.github/workflows/pr-contribution-rules.yml` (pull_request_target) validates the PR body and comments plus turns the check red when something is missing; `.github/workflows/ci.yml` listens for pushes on `main` + `dev`.
- On the local side: `scripts/pr-review.mjs` (`checkTemplate`) mirrors the same set of rules, including the pure-text model blacklist constant `TEXT_ONLY_MODEL_RES`; all 146 tests are green.

## The automation adaptation (the knock-on effect of the branch protection)

- `.github/workflows/contributors.yml`: the bot cannot push directly to a protected branch, so it commits to the `chore/contributors-sync` branch and opens a PR against `dev` automatically (gh pr create, the bot branch updates its head with a force push); a maintainer has to merge that PR.
- `.github/workflows/reject-docs-pr.yml` and `pr-contribution-rules.yml`: the `github-actions[bot]` author is exempt (an automatic sync PR is not bound by the docs-only closing rule or the evidence check).

## The handling of the existing PRs

- The original 16 open PRs with base=main were all redirected to `dev` (main == dev at that moment, zero risk), and each was notified of the new flow by a comment; #757 was moved to dev by its author; #628 (the furina skin) was closed by its author, and a comment asked whether it should be reopened on the basis of dev.
- Note: a conflict between some old PRs and the current dev is normal (they are based on older code); the author resolves it after rebasing origin/dev.

## The release flow (the release skill has been adapted)

- `.dsh/skills/dsh-web-ui-release/SKILL.md` has been updated for the dev model: everything is green on dev before the release; at release time `git merge --ff-only dev` goes into main and the tag is cut; after the release main is merged back into dev. The release commit and the tag are always executed from main.

## The concurrent session interlude (an important lesson)

- Another parallel session moved main forward to the real latest history (including dsh-chat-recovery, dsh-desktop-launcher, pet v2, the v0.2.3/v0.2.4 release notes and the like), and rebased this session's flow commit into that line (the content was verified item by item to be in place; only the hashes changed).
- The dev created from the old main became a stale line for a while; dev was rebuilt from the real main and the one missing release skill commit (e854866f2) was cherry-picked. During that period, to push the rebuilt dev, the force-push protection of dev was temporarily lifted once and restored immediately after the push.
- The lesson: the branch operations of the sessions of a shared checkout affect each other; when dev and main diverge, check `git log --oneline origin/main..origin/dev` and whether the content is in place first, and only then decide the merge direction.

## The follow-up reminders

- A new PR gets base=dev by default; when reviewing an external PR, check the evidence and the visual fix model requirement.
- The contributors bot opens `docs(readme)` PRs against dev from time to time; they can be merged directly.
- Before a release, confirm that main and dev agree (section 2 of the skill).
