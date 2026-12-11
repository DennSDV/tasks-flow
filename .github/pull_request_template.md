> Before opening a PR, read [CONTRIBUTING.md](../CONTRIBUTING.md) and [AGENTS.md](../AGENTS.md);
> commit messages use Conventional Commits (`type(scope): subject`), and emoji are forbidden.
> This repository no longer accepts external content contributions: skin additions, pet additions, community plugin index registration, and agent preset inclusion have all moved to their own repositories ([dsh-skins](https://github.com/zhu1090093659/dsh-skins) / [dsh-pet](https://github.com/zhu1090093659/dsh-pet) / [dsh-community-plugins](https://github.com/zhu1090093659/dsh-community-plugins) / [dsh-presets](https://github.com/zhu1090093659/dsh-presets)); PRs submitted to this repository under these categories are auto-closed and redirected to the matching repository.
> Standard policy: all other changes (fixes / enhancements / brand-new features / documentation / tests / maintenance) are not accepted as direct PRs; please open an Issue first to discuss them. The repository owner, bots, and write-access collaborators (maintainers) are exempt from this restriction and may submit any change directly.
> Standard policy: documentation-only PRs (title starting with `docs:` or the "Documentation only" box checked) are not accepted and are auto-closed; please open an Issue first to discuss documentation changes (the repository owner, bots, and write-access collaborators are exempt).
> **Temporary open window (from 2026-10-27): the standard policy above is suspended — apart from the four kinds of content contributions, external PRs are no longer auto-closed and can be submitted directly; documentation-only PRs are accepted too. See the "Temporary Open Window" section of CONTRIBUTING.md for how to restore it.**
## Summary

<!-- Describe in one or two sentences what changed and why. -->

## Affected Packages

<!-- Check the packages this change touches; a script-only change (maintenance) may leave them all unchecked and say so. -->

- [ ] Task board `packages/dsh-tasks-flow`
- [ ] Right panel `packages/dsh-aionui-panel`
- [ ] SSH remote operations `packages/dsh-ssh`
- [ ] Pets ([dsh-pet](https://github.com/zhu1090093659/dsh-pet) repository)
- [ ] Preset center ([dsh-presets](https://github.com/zhu1090093659/dsh-presets) repository)
- [ ] Skins / Skin Center ([dsh-skins](https://github.com/zhu1090093659/dsh-skins) repository)
- [ ] Aggregate package / settings `packages/dsh-web-all` / `packages/dsh-web-settings`
- [ ] Other (please specify)

## PR Category

<!-- Required. Check the category that best matches this PR (multiple choices allowed); it drives the automatic assignment to a collaborator. Note: this repository no longer accepts external content contributions — skins / Skin Center, the community plugin index, and preset additions have all moved to their own repositories (dsh-skins / dsh-community-plugins / dsh-presets), and a PR checking these categories is auto-closed and redirected; the feature changes under "Plugin features" and the "Maintenance / other" category are not accepted either and are auto-closed, so please open an Issue instead. The repository owner and write-access collaborators (maintainers) are exempt. -->

- [ ] Skin / Skin Center (new skin submission, skin styling) — moved to the [dsh-skins](https://github.com/zhu1090093659/dsh-skins) repository; submissions here are auto-closed and redirected
- [ ] Plugin features (task board / right panel / remote Web UI / SSH / settings / aggregate package)
- [ ] Community plugin index — moved to the [dsh-community-plugins](https://github.com/zhu1090093659/dsh-community-plugins) repository; submissions here are auto-closed and redirected
- [ ] Presets / Preset Center — moved to the [dsh-presets](https://github.com/zhu1090093659/dsh-presets) repository; submissions here are auto-closed and redirected
- [ ] Maintenance / other

## PR Type

<!-- Check every applicable type; the four kinds of content contributions (new skin submission / new pet submission / community plugin index / new preset inclusion) are all submitted in their own repositories. -->

- [ ] User-facing feature or behavior change
- [ ] Bug fix
- [ ] Visual fix (fixes of UI / visual issues)
- [ ] Enhancement / optimization (improvements to existing features, performance / experience optimization)
- [ ] New skin submission (content contribution, submitted in the [dsh-skins](https://github.com/zhu1090093659/dsh-skins) repository; submissions here are auto-closed and redirected)
- [ ] New pet submission (content contribution, submitted in the [dsh-pet](https://github.com/zhu1090093659/dsh-pet) repository; submissions here are auto-closed and redirected)
- [ ] New preset inclusion (content contribution, submitted in the [dsh-presets](https://github.com/zhu1090093659/dsh-presets) repository; submissions here are auto-closed and redirected)
- [ ] Maintenance / refactoring

<!-- Documentation-only PRs are not accepted and are auto-closed; please open an Issue to discuss documentation changes. -->

## Latest Codebase Confirmation

- [ ] I developed on the latest `dev` branch, or I rebased / merged the latest `dev` before committing.

Sync command:

<!-- Example: git fetch origin && git rebase origin/dev -->

## Test Evidence & Upstream Sync

<!-- Required. A PR missing any of the evidence below is not accepted; text-only changes need no screenshot, but must provide test evidence. -->

- [ ] I provided evidence of my own local testing (the commands executed / test results / runtime screenshots).
- [ ] I synced the latest upstream `dev` branch (`git fetch origin && git rebase origin/dev`) and attached evidence that the tests pass again after the sync (screenshots for visual / user-visible changes).

## Visual Fix Requirements

<!-- Required only when the PR Type checks "Visual fix"; a text-only change may skip this section. -->

- [ ] I provided a screenshot of the finished fix (the finished state or a before/after comparison).
- [ ] The AI model used for the fix supports image input (a multimodal model); this item counts as satisfied when no AI coding was used.

<!-- Visual fixes made with a text-only model (such as deepseek-chat / deepseek-reasoner / gpt-3.5, which do not support image input) are not accepted; please fill in the multimodal model you used in the "AI Coding Disclosure" section. -->

## AI Coding Disclosure

<!-- Required. Check one item, and the model / tool fields must not be left empty. -->

- [ ] Fully AI-coded: all programming changes were produced by AI and are reviewed / accepted by the contributor.
- [ ] Partially AI-assisted: AI helped write or modify some of the programming changes.
- [ ] No AI coding assistance was used.

AI model used:

<!-- Required when AI was used; fill in N/A otherwise. Example: DeepSeek, GPT-5, Claude Sonnet 4. -->

Coding agent tool used:

<!-- Required when AI was used; fill in N/A otherwise. Example: DeepSeek Harness, Codex, Claude Code, Cursor. -->

## Repo Rules

<!-- These are hard rules of this repository; confirm each one. -->

- [ ] I did not modify the official DSH source code and built only on the official NPM SDK (`@deepseek-ai/*`).
- [ ] I added no tsconfig `extends` / `paths` / `references` pointing at a DSH source checkout.
- [ ] Every new package directory is named with the `dsh-` prefix (for example `packages/dsh-xxx`).
- [ ] No new or modified file contains any emoji character.
- [ ] When a package README changes, its single English `README.md` is kept in sync and `pnpm docs:check` passes.

## Contributor Copyright

<!-- Optional. If this PR contributes a plugin or a preset, you may append a row to the copyright table at the end of the project README ("Sources and Copyright") declaring your own copyright (the package / source / copyright columns, following the format of the existing rows); without a declaration the existing copyright attribution stays. -->

## New Agent Preset

<!-- Presets have moved to the dsh-presets repository. This repository no longer accepts preset PRs: a PR submitted here is auto-closed and redirected. See the CONTRIBUTING.md and presets/README.md of that repository for the submission checklist. -->

## Local Validation

Commands executed:

```bash
# Example: pnpm build inside the changed package directory, plus aggregate:check when the aggregate package is involved
pnpm build
```

Result summary:

<!-- Failures must be stated too. Do not leave this empty. -->

## Local Feature Evidence

<!--
Required for user-facing feature or behavior changes.
Attach a screenshot or a short video showing:
- the plugin loaded locally comes from this PR / the latest code
- the feature is enabled / configured (when applicable)
- it was used successfully and the visible result is shown
- for features involving an agent loop, the follow-up / result feedback
-->

Evidence:

<!-- Paste a GitHub image / video attachment, a Markdown image, or a direct image / video link. Purely internal changes (no user-visible change) may fill in N/A. -->
