# AGENTS.md — dsh-tasks-flow

The package rules do not live here, but in the plugin project root:
`D:\AI\DSH_Plugins\tasks-flow\AGENTS.md` (moved out of this file on 2026-12-09).
The detailed contract of each capability lives in `D:\AI\DSH_Plugins\tasks-flow\docs\features\`
(one file per feature); the root `AGENTS.md` is a short map with links to them.

The reason: the project root is the place from which DSH reads the agent instructions for this
workspace. The monorepo clone sits in the nested `tasks-flow-web/` folder
and has its own `AGENTS.md`, so the package rules were never read there.

The phased card workflow (isolation per card → review → sync with the base → test →
merge → `done`, who does what on each phase and why a red test has nothing to roll back)
is described in the root `AGENTS.md`, section "Phased card workflow", and in detail in
`D:\AI\DSH_Plugins\tasks-flow\docs\features\branch-isolation.md`,
`auto-review.md`, `auto-verification.md` and `card-phase-interface.md`.

Cloning the repository into the project root is forbidden: its `AGENTS.md` would overwrite these instructions.
