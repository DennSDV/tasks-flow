# PR Draft: Task-Level Execution Targets for the Task Board (filled in per the repository PR template)

> A one-off record kept for the archive. Issue #256 and PR #257 have been created with the content of this document
> (https://github.com/zhu1090093659/dsh-web-ui/pull/257, branch
> feat/task-board-execution-targets); the final PR description on GitHub is authoritative.

## Summary

Add task-level execution targets to the task board (dsh-task-board): every task can pin three settings - the workspace, the mode (agent preset) and the permissions (sandbox preset) - and the ExecutionService applies them before sending the prompt when the task runs; leaving them empty falls back to the runtime defaults (the most recent workspace / the deployed preset / the session default).
A target that cannot be honored (a missing workspace, a non-blank session, a locked preset, a permission command nobody claims) fails before the prompt is sent and the reason is written into the execution record, so a task never quietly runs with settings that were not asked for.
This is an enhancement of an existing plugin's execution capability (not a new package and not a brand-new plugin), and under the scope rules of CONTRIBUTING it can be submitted as a PR directly. The matching issue: #256 "Task board: task-level execution targets - workspace / mode / permissions (a subset of and an extension to #125)", and the commit subject ends with (#256).

## Scope Justification

This PR is classified under the acceptance scope of CONTRIBUTING as "fix + enhancement / optimization" rather than a brand-new feature:

1. **A correctness fix (bug fix)**: a task execution takes the "most recently used workspace" (recentWorkspaceId), so in a multi-workspace switching scenario the task runs in the wrong project directory - which is exactly the correctness problem recorded as P1 in #125. This PR lets a task pin its workspace, validates the existence before the execution and reports an error when it is invalid, which fixes the user-visible defect "the task runs in the wrong directory".
2. **An enhancement of an existing capability**: the mode and the permissions are not a new feature surface but a parameterization of the existing "real execution" capability - previously the user had to switch the session preset by hand and change the permissions by hand before every execution, and this PR turns those two steps into optional task configuration; all three fields are optional, the default behavior is exactly the current one, and the data model stays backward compatible (the key dsh.taskBoard.v1 and the old data are unchanged).
3. **Restrained boundaries**: no new package, no change to the DSH source, no new storage channel and no new runtime service; everything reuses the existing contracts of the official SDK (workspaces.connectWorkspace / agentPresets.select / session.command); the rest of the scope of #125 (the ledger host-ization, archiving, the agent entry point) is deliberately left out of this PR.

## Affected Packages

- [x] Task board packages/dsh-task-board
- [ ] Git graph packages/dsh-git-graph
- [ ] Right panel packages/dsh-aionui-panel
- [ ] Remote Web UI packages/dsh-remote-web-ui
- [ ] SSH remote operations packages/dsh-ssh
- [ ] Live token statistics packages/dsh-live-stats
- [ ] Pet packages/dsh-pet
- [ ] Skins / skin center packages/dsh-skins / packages/skins
- [ ] Aggregate package / settings packages/dsh-web-ui-all / packages/dsh-web-ui-settings
- [ ] Other (please specify)

## PR Type

- [x] A user-facing feature or behavior change
- [ ] Bug fix
- [x] Enhancement / optimization (an improvement of an existing feature, a performance or experience optimization)
- [ ] Documentation only
- [ ] Maintenance / refactoring

## Latest Codebase Confirmation

- [x] I developed on top of the latest main branch, or I rebased / merged the latest main before committing.

Sync command: git fetch origin && git pull --ff-only (already run: a7716d8 -> 3647a33, the working tree matches origin/main). Related issue: #256.

## AI Coding Disclosure

- [x] Fully AI-coded: all programming changes were produced by the AI and accepted / reviewed by the contributor.

The AI model used: DeepSeek (the deepseek-chat series)

The coding agent tool used: DeepSeek Harness

## Repo Rules

- [x] The official DSH source was not modified; the development was based only on the official NPM SDK (@deepseek-ai/*).
- [x] No tsconfig extends / paths / references pointing at a DSH source checkout were added.
- [x] A new package directory is named with the dsh- prefix (no new package was added this time).
- [x] All new / modified files contain no emoji character (the whole-tree scan with the same semantics as in ci.yml passes).
- [x] When a package README is changed, the English/Chinese triplet is maintained in step (README.md / README.zh.md / README.i18n.yaml) and pnpm docs:check is run (it passed, the pairing hash was re-recorded).

## Contributor Copyright

N/A (no new plugin / skin added, the existing copyright attribution is kept).

## Community Plugin Index

N/A.

## Local Validation

The commands that were run:

```bash
pnpm typecheck
pnpm gallery:check && pnpm skin-center:check && pnpm community:check
pnpm build
pnpm test
pnpm test:scripts
pnpm runtime-deps:check && pnpm aggregate:check
pnpm docs:check
# the whole-tree emoji scan (with the same semantics as the inline script in ci.yml)
pnpm --filter @linxin666/dsh-client-ui-task-board test
```

Result summary:

- typecheck / build / gallery:check / skin-center:check / community:check / runtime-deps:check / aggregate:check / docs:check: all pass.
- pnpm test: dsh-task-board passes 153/153; the only failure in the whole repository is one case in dsh-pet, a pre-existing Windows platform problem (registry.test.ts asserts a POSIX path in codexPetsDir, the Linux CI is not affected, it is unrelated to this change, and the git working tree did not touch dsh-pet).
- pnpm test:scripts: 81/83 pass; the 2 failures are both pre-existing Windows platform problems (the symlink EPERM of dsh-skin use needs administrator rights; sync-shared.test.mjs filters Windows backslash paths with the /src/client/ forward slash), the Linux CI is not affected, and both are unrelated to this change.
- the whole-tree emoji scan: passes.

## Local Feature Evidence

Evidence: to be added - a screenshot has to be attached after a round of manual verification in the local GUI (the repository owner self-reviews the PR with no hard screenshot gate, but it is filled in as CONTRIBUTING requires). The verification path:

1. The local web profile is already linked to this repository (web-ui-all -> dsh-task-board), and packages/dsh-task-board has been built with pnpm build.
2. Restart dsh web (the host-side announcement copy change needs a restart; the client bundle loads on a page refresh).
3. Board -> create task: the three dropdowns Workspace / Mode / Permissions appear; after pinning all three, run the task; verify that the execution session lands in the specified workspace, that the list row shows the specified preset and that the session permission selector shows the specified permission; take one screenshot of a valid combination (such as full access) and one of a failure scenario (such as pinning a deleted workspace).

## PR Evidence Supplement Checklist (PR #257)

### 1. Preparation (one-off)

1. Confirm the local build: packages/dsh-task-board has been built with pnpm build (this PR includes it).
2. Restart dsh web: quit the current dsh web process and start it again (the host-side announcement copy needs a restart; the client bundle loads after a page refresh). Note: the restart breaks the current conversation page, which comes back after the refresh (the session data is persisted); if the port changes after the restart, the same-origin localStorage change makes the old tasks temporarily invisible, so confirm that the port is the same as before (locally 127.0.0.1:11488).
3. Refresh the page and confirm that the "Task board" entry in the sidebar is still there and that the task ledger is still there.

### 2. Feature verification (against the verification path of the PR description)

1. The create-task dialog: the three dropdowns Workspace / Mode / Permissions appear; the workspace lists all workspaces, the mode lists the agent preset names (a broken preset is greyed out), and the permissions list Session default / Read only / Workspace writable / Full access.
2. After pinning the three, click run: the execution session lands under the specified workspace; the session list row shows the specified preset; the permission selector at the top of the session shows the specified permission; the card ends up Done / Failed.
3. The "Execution settings" section of the detail page can be edited and cleared; after a page refresh the pins are still there.
4. Failure scenario (an optional bonus): pin the task to a deleted workspace and then run it; the card ends up "Failed" and the execution record shows the reason task workspace is not available.

### 3. Screenshot list

At least 4 screenshots (Win+Shift+S or a browser screenshot, png/jpg both work):

1. The create-task dialog (the three dropdowns in one frame).
2. The "Execution settings" section of the task detail page.
3. A successful run: the card state plus the execution session in the session list landing in the specified workspace, with the correct preset name.
4. The failure scenario: the card "Failed" plus the failure reason in the execution record.

### 4. Paste them into the PR

1. Open the PR #257 page and click the edit button in the top right of the description area.
2. Drag the screenshots in behind the "Evidence:" of the "Local Feature Evidence" section; GitHub uploads them automatically and generates user-attachments links (the regex of the contribution-rules bot accepts this kind of link).
3. Save the description; the bot re-validates after the PR is edited.

### 5. Expected result

- CI (Ubuntu) is all green (the 3 local Windows platform failures do not exist in CI).
- The contribution-rules bot validation passes (after the evidence is filled in).
- Wait for the repository owner to review and merge.

### 6. Final state (2026-08-16)

The user has provided a screenshot of the create-task dialog measured on a real instance, submitted as
docs/pr-evidence/tb-newtask-execution-targets.png (the screenshot shows: Workspace=dsh-web-ui,
Mode=deployed default, Permissions=workspace writable), and it is linked into the evidence section of PR #257. All the PR checks turned green:
CI checks success, Enforce PR Contribution Rules success (the most recent run),
mergeable_state=clean. The remaining action: the repository owner reviews and merges.
