# Agent Note: Card skills for the task board

Status: implemented

## Problem

A card's run prompt tells the model what to do, but the deployment may already ship reusable skill instructions that every run of some cards must follow (a review discipline, a domain procedure, a repository convention). Before this decision the board had no way to name them: a run applied only whatever the preset and the operator happened to inject, and an operator who wanted a skill in play had to paste instructions into each prompt by hand. The board also cannot know what skills a given deployment actually has: the skill registry lives on the Host, scoped to the agent preset and the project, and the browser must not invent or cache skill names of its own.

## Decision

A card carries `TaskRecord.skills`: a list of kebab-case names, at most 8 per card. The board loads nothing and evaluates nothing: it stores the names and communicates them to the run prompt as one section inside the single board-instruction block, right after the labels section — "load each of them with the `skill` tool BEFORE you start working, and follow their instructions", then one line per skill. A card that names no skills gets the byte-for-byte unchanged prompt, so the field costs nothing when unused.

The selectable list is a Host fact. The board reads the deployment's skill registry (`ctx.skills`) in the acquire scope of the preset the card's run would use (`ctx.agentPresets.acquireScope(mode)`) and in the card project's `cwd`; the preset scope is taken for the duration of the read and released immediately after. A preset that the deployment does not have does not break the read: the global layer is read, which is exactly what a run without the preset would see. A deployment without a skill registry returns an empty list. The browser only ever receives the list through `GET /api/tasks-flow/skill-catalog` (`workspaceId`, `mode`), and skills the model cannot invoke itself (`modelInvocable: false`) are filtered out of the catalog: a skill that cannot be loaded on request is not worth asking for.

The picker is a multi-select dropdown panel, not a single-value toggle: a card may need several skills, the panel stays open while selecting, and clearing the last skill clears the field. The panel is a dialog (`role="dialog"`, portalled and positioned at the trigger) with its own filter input — substring match on the skill name, case-insensitive — closing on `Escape` and on outside click. Each row shows the skill's brief description from the deployment registry, so the operator reads what the skill is about while choosing. The trigger displays the chosen names comma-separated rather than a count, and an empty field reads "no skills selected". A skill the card names but the deployment no longer has stays visible and marked: the card still instructs runs to load it, and the operator must see that the skill is gone rather than watch the choice silently disappear.

The field sits both in the open-card panel (next to model and reasoning effort) and in the create form (`NewTaskInput.skills`). It shows in the create form only for card kinds that carry a run prompt; a feature is a container with no run prompt of its own, so it has neither the field nor any skill inheritance — the feature defaults carry execution settings, and the skill list is the card's own decision. Like labels, the field is not frozen content: it speaks about future runs, so it stays editable after the first execution.

On the wire the gate (`protocol.ts`) accepts only a well-formed list at create and update; an empty list is never sent — clearing is expressed as field absence at creation and explicit `null` at update. Load-time repair in `store.ts` truncates the stored list, drops duplicates and invalid names, and clears the field when nothing usable remains. Card import and export carry the list with the card.

## Alternatives considered

**A single-value menu instead of a multi-select dialog.** Rejected twice over: a card legitimately needs more than one skill, and a menu cannot contain a text field — the real deployment registry is long enough that the operator needs to filter it by name while choosing.

**Silently dropping stale skill names from the picker.** Rejected: the field is an instruction to future runs, so hiding the fact that a named skill left the deployment would make the card lie about what it asks for; the row stays visible and marked instead.

**The board loading or validating skills itself.** Rejected: the board is not the execution environment — the skill registry is scoped per preset and per project, and what a run can load is decided at run time by the model's `skill` tool. Storing names and instructing the prompt keeps one authority.

**Inheriting skills from the feature, like other execution defaults.** Rejected: the feature's settings are the defaults of how its tasks run, while a skill list is a decision about the card's work itself; a feature also has no run prompt, so it has nothing to instruct.

**Offering non-invocable skills in the catalog.** Rejected: a `modelInvocable: false` skill cannot be loaded by the run on request, so asking the model to load it would only produce a failed step.

## Consequences

- The run prompt of a skill-less card is byte-for-byte unchanged, so existing prompts, tests and caches are unaffected by the field's existence.
- A card can keep naming a skill the deployment lost; runs of it will be told to load something that is not there, and only the marked picker row tells the operator — the board never blocks or rewrites the list at run time.
- The catalog answer depends on the preset scope and the project read at the moment of the request; a deployment where the preset is missing degrades to the global skill layer rather than erroring.
- The create form's surface grows one field per prompt-carrying kind, and the feature surface stays unchanged by design.
- The live contract of the field now lives in the merged card-defaults contract, `packages/dsh-tasks-flow/docs/features/card-defaults.md`, section "Скилы карточки".
