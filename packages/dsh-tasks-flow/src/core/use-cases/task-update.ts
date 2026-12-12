/**
 * Update-task use case: apply an editable-field patch (title/description/
 * prompt plus the execution targets workspaceId/mode/permission) with a
 * fresh updatedAt. Pure ledger transition (no persistence or notify — the
 * controller orchestrates those).
 *
 * An explicit `undefined` in the patch clears the field (the task falls
 * back to the runtime default); an unknown permission string is ignored so
 * stale UI can never persist a value the execution service rejects.
 */
import { freezeOf, hasOpenExecution, isGateMode, isTaskPermission, isTaskPriority, isTagInheritanceMode, normalizeTags, normalizeTargetId, type TaskRecord, type TaskPermission, type TaskPriority, type TaskTag, type TagInheritanceMode } from '../tasks.ts'
import { isCardIsolationMode, type CardIsolationMode } from '../branch-isolation.ts'
import { cardScopeOf, freeCardNumber } from '../card-number.ts'
import { normalizeAttachments, type TaskAttachment } from '../attachment.ts'
import { normalizeSkillSelection } from '../skill-selection.ts'
import { isReviewLevel, reviewLevelFromGateMode, type GateMode, type ReviewLevel } from '../review-level.ts'
import { applyTagInheritance } from '../tag-inheritance.ts'
import { carriesRunPrompt, taskTypeOf } from '../task-type.ts'
import { featureWorkspaceSource } from '../feature-workspace.ts'
import { DEFAULT_TEST_AUTO_FIX, isTestMode, normalizeTestAutoFix, testModeFromLegacy, type TestMode } from '../test-gate.ts'
import type { FreezeSnapshot } from '../freeze-snapshot.ts'
import type { TaskHandoverInput } from '../handover.ts'

/**
 * Editable fields on a task (the update patch surface). `freeze` replaces the
 * continuation-card snapshot (restamping frozenAt); an explicit null clears it.
 *
 * The review level rides the patch as {@link TaskRecord.reviewLevel}; the
 * retired `needReviewMode` stays accepted for one release cycle and is
 * translated into the level (`auto` -> `full`, `manual` -> `manual`), so a
 * caller that has not reloaded keeps updating cards correctly. When a patch
 * names both, the level wins.
 */
export type TaskUpdatePatch = Partial<Pick<TaskRecord, 'title' | 'description' | 'prompt' | 'expectedResult' | 'reportResults' | 'needTest' | 'needTestMode' | 'testMode' | 'testAutoFix' | 'needReview' | 'reviewLevel' | 'workspaceId' | 'mode' | 'permission' | 'model' | 'reasoningEffort' | 'reuseSession'>> & {
  /**
   * The retired review gate mode, still accepted on this patch for one
   * release cycle: `auto` becomes the `full` level and `manual` stays
   * manual, unless the same patch also names a `reviewLevel`.
   */
  needReviewMode?: GateMode
  freeze?: FreezeSnapshot & { redacted?: boolean } | null
  /** Replaces the handover bundle (restamping bundledAt); an explicit null clears it. */
  handover?: TaskHandoverInput | null
  /**
   * Replaces the task's labels (issue #1521). Unlike the content fields, tags
   * stay editable after the first run: they classify the task and shape the
   * NEXT execution prompt, they are not the record of what already ran. An
   * explicit null (or a list that normalizes to nothing) clears them.
   */
  tags?: TaskTag[] | null
  /**
   * Replaces the skills this card names for its runs: the kebab-case names of
   * the skills every run of the card is told to load.
   *
   * The names shape the NEXT execution prompt, they are not the record of what
   * already ran, so they stay editable after the first run — like the labels
   * do. An explicit null (or a list that repairs to nothing) clears them.
   */
  skills?: string[] | null
  /**
   * Replaces the card's label-inheritance mode: which of its labels its
   * subtasks receive. An explicit null clears the mode (the card then hands
   * nothing down, which is what a card without the field did before).
   *
   * The mode is not card content in the frozen sense - it says nothing about
   * what a run does, only about what the children are given - so it stays
   * editable after the first run, like the labels themselves.
   */
  tagInheritance?: TagInheritanceMode | null
  /**
   * Replaces the card's triage priority (schema v17). The ranking is advisory:
   * it says how urgently the operator wants the card worked on and changes no
   * run, move or gate, so it stays editable after the first run like the
   * labels. An explicit null clears it back to "not ranked".
   */
  priority?: TaskPriority | null
  /**
   * Replaces the card's isolation request (schema v18): how the next run of
   * this card is supposed to be isolated. An explicit null clears the request
   * back to the default (no isolation).
   *
   * The request is a card setting, not card content: it says where the NEXT
   * run happens, not what the run is asked to do, so it stays editable while a
   * run is open, like the workflow gates.
   */
  isolationMode?: CardIsolationMode | null
  /**
   * Replaces the card's attachments (issue #1979).
   *
   * The attachments freeze WITH the card content: they are part of what the
   * card hands to its execution, so an executed or archived card keeps the
   * ones it ran with, exactly as it keeps the prompt it ran with. An explicit
   * null clears them; a present array replaces the whole set.
   */
  attachments?: TaskAttachment[] | null
}

/**
 * The fields that freeze with the first run. Split by what keeps them honest:
 *
 * - The CONTENT fields stay editable between runs because every execution
 *   record captures the prompt/title snapshot it was opened with (see
 *   `startExecution`), so a post-run edit changes only the next run, never
 *   the audit trail.
 * - The ATTACHMENTS freeze at the first run and stay frozen: they are binary
 *   references the record does not snapshot, and a card whose first run
 *   already consumed an image keeps that image — the record of what ran
 *   stays what it was. `canEditTaskAttachments` owns that boundary.
 */
export const TASK_CONTENT_FIELDS = ['title', 'description', 'prompt'] as const
/**
 * The expected result is card content as well: it is part of what the card
 * hands to its execution, so it is edited under the same gate as the prompt
 * (never under an open execution, never on an archived card).
 */
export const TASK_EXPECTED_RESULT_FIELD = 'expectedResult' as const
/**
 * The report opt-in is card content as well: it says what the card asks its
 * execution to write down, so it is edited under the same gate as the prompt
 * (never under an open execution, never on an archived card).
 */
export const TASK_REPORT_RESULTS_FIELD = 'reportResults' as const
export const TASK_FROZEN_FIELDS = [...TASK_CONTENT_FIELDS, TASK_EXPECTED_RESULT_FIELD, TASK_REPORT_RESULTS_FIELD, 'attachments'] as const

/**
 * Whether an update patch touches any task-content field.
 *
 * The run prompt counts only for the kinds that carry one: a feature is a
 * container, it is not run on its own, so a patch that names a prompt for a
 * feature touches nothing that is frozen and changes nothing at all.
 * @param patch - the patch to inspect.
 * @param task - the card the patch addresses; without it the prompt counts.
 * @returns whether the patch touches frozen content.
 */
export function hasContentPatch(patch: TaskUpdatePatch, task?: TaskRecord): boolean {
  if (task !== undefined && !carriesRunPrompt(taskTypeOf(task))) {
    return (TASK_FROZEN_FIELDS as readonly string[]).some(field => field !== 'prompt' && field in patch)
  }
  return (TASK_FROZEN_FIELDS as readonly string[]).some(field => field in patch)
}

/**
 * Whether a task's content may still be edited: the task must be on-board
 * (not archived) and must not have an open execution. Settled history does
 * NOT lock the card: new execution records carry the prompt/title snapshot
 * they were opened with (`promptSnapshot`/`titleSnapshot`), so a
 * post-run edit changes only the next run, never the audit trail. The run,
 * not the column, stays the trigger: a card parked in 'running' by hand has
 * nothing recorded yet and stays editable, and a card mid-run is locked
 * until its execution settles.
 */
export function canEditTaskContent(task: TaskRecord): boolean {
  return task.archivedAt === undefined && !hasOpenExecution(task)
}

/**
 * Whether a task's attachments may still be edited: unlike the content
 * fields, attachments are NOT captured on the execution record, so they keep
 * the historical boundary — editable until the first run opens, frozen for
 * every executed or archived card afterwards. The record of what ran keeps
 * referencing exactly what ran.
 */
export function canEditTaskAttachments(task: TaskRecord): boolean {
  return task.archivedAt === undefined && task.executions.length === 0
}

/** Keep an unknown permission string from entering the ledger. */
function normalizePermission(
  current: TaskPermission | undefined,
  value: TaskPermission | undefined,
): TaskPermission | undefined {
  if (value === undefined) return undefined
  return isTaskPermission(value) ? value : current
}

/**
 * Apply an update across the ledger. Tasks that do not match the id are left
 * untouched; the matched task receives the patch plus a fresh updatedAt.
 *
 * A card under a feature does not own its workspace: it works in the project
 * of its feature, so a patch that names another workspace changes nothing and
 * the card keeps the workspace of its feature.
 * @param tasks - current ledger.
 * @param id - the task to update.
 * @param patch - editable-field changes.
 * @param now - clock instant (ms epoch).
 */
export function applyUpdateTask(
  tasks: readonly TaskRecord[],
  id: string,
  patch: TaskUpdatePatch,
  now: number,
): readonly TaskRecord[] {
  // The feature the edited card belongs to: a card under a feature is a task,
  // and a task works in the project of its feature — it has no project of its
  // own to change. The lookup is done ONCE, on the card being edited, and not
  // per card of the ledger.
  const edited = tasks.find(task => task.id === id)
  const feature = edited === undefined ? undefined : featureWorkspaceSource(tasks, edited)
  let patched = tasks.map(task => {
    if (task.id !== id) return task
    const { freeze: freezePatch, handover: handoverPatch, tags: tagsPatch, skills: skillsPatch, attachments: attachmentsPatch, tagInheritance: tagInheritancePatch, priority: priorityPatch, isolationMode: isolationModePatch, prompt: promptPatch, ...rest } = patch
    const workspaceId = 'workspaceId' in patch ? normalizeTargetId(patch.workspaceId) : undefined
    const mode = 'mode' in patch ? normalizeTargetId(patch.mode) : undefined
    const permission = 'permission' in patch ? normalizePermission(task.permission, patch.permission) : undefined
    const model = 'model' in patch ? normalizeTargetId(patch.model) : undefined
    const reasoningEffort = 'reasoningEffort' in patch ? normalizeTargetId(patch.reasoningEffort) : undefined
    const next: TaskRecord = { ...task, ...rest, updatedAt: now }
    // Content fields normalize like creation does (trimmed); an explicit
    // undefined keeps the current value — content cannot be cleared.
    for (const field of TASK_CONTENT_FIELDS) {
      if (field === 'prompt') {
        // The run prompt belongs to the kinds that are run on their own: a
        // feature is a container, it is not run itself, so it carries no run
        // prompt. A patch that names one changes nothing, and a prompt left
        // over from before the card became a feature is cleared.
        if (!carriesRunPrompt(taskTypeOf(task))) {
          next.prompt = ''
          continue
        }
        if (!('prompt' in patch)) continue
        next.prompt = promptPatch === undefined ? task.prompt : promptPatch.trim()
        continue
      }
      if (!(field in patch)) continue
      const value = patch[field]
      next[field] = value === undefined ? task[field] : value.trim()
    }
    // The expected result follows the content convention with one addition:
    // it is trimmed like the other content fields, an absent key keeps the
    // current value, and blank text CLEARS the field — a card with no
    // expectation hands the model nothing to judge itself against, and a
    // leftover empty section would say nothing useful.
    if ('expectedResult' in patch) {
      const value = patch.expectedResult
      const trimmed = value === undefined ? undefined : value.trim()
      next.expectedResult = value === undefined ? task.expectedResult : trimmed === '' ? undefined : trimmed
    }
    // The report opt-in follows the boolean convention of the other flags:
    // an absent key leaves the current value alone, an explicit undefined
    // keeps it as well, and a real boolean turns the report request on or off.
    if ('reportResults' in patch) {
      const value = patch.reportResults
      next.reportResults = value === undefined ? task.reportResults : value === true
    }
    // The two workflow gates follow the flag convention: an absent key leaves
    // the current value alone, an explicit undefined keeps it as well, and a
    // real boolean turns the gate on or off. The mode beside it is a closed
    // pair: a name this build does not know leaves the current mode alone, so
    // a stale caller can never clear a mode the operator picked.
    if ('needTest' in patch) {
      const value = patch.needTest
      next.needTest = value === undefined ? task.needTest : value === true
    }
    if ('needTestMode' in patch) {
      const value = patch.needTestMode
      next.needTestMode = value === undefined ? task.needTestMode : isGateMode(value) ? value : task.needTestMode
    }
    // The test gate of the card: the mode the board takes its test stage in,
    // and the number of automatic fixes it may spend on a red test.
    //
    // The mode is the card's own gate, and the OLD pair of fields says the
    // same thing in the old way. The two are kept in step: a patch that names
    // the mode writes it, and the old pair is rewritten from it; a patch that
    // names the old pair is read as the mode it means (the migration rules),
    // and the mode is written from that. So a card written before the change
    // and a card written after it mean the same thing to the board.
    if (touchesTestGate(patch)) {
      const mode = effectiveTestMode(task, patch)
      next.testMode = mode
      next.needTest = mode !== 'off'
      next.needTestMode = mode === 'auto' ? 'auto' : 'manual'
      // The number of automatic fixes is meaningful only in the automatic
      // mode: the other modes carry none, so a card that leaves the automatic
      // mode does not keep a counter nobody may spend.
      next.testAutoFix = mode === 'auto'
        ? (normalizeTestAutoFix(patch.testAutoFix) ?? normalizeTestAutoFix(task.testAutoFix) ?? DEFAULT_TEST_AUTO_FIX)
        : undefined
    }
    if ('needReview' in patch) {
      const value = patch.needReview
      next.needReview = value === undefined ? task.needReview : value === true
    }
    // The review level of the card. The patch may name it directly, or
    // through the retired `needReviewMode` a stale caller still sends; the
    // level it names wins over the translated mode. An explicit undefined
    // clears the level back to the default, a name this build does not know
    // leaves the current level alone, and an absent key changes nothing.
    // The retired field itself is never stored: the record carries a level.
    if ('reviewLevel' in patch || 'needReviewMode' in patch) {
      next.reviewLevel = effectiveReviewLevel(task, patch)
      // The retired field rides in through the patch spread above; the
      // record carries a level now, never the old mode.
      delete next.needReviewMode
    }
    // null (or a vanished key value) clears the snapshot; a present object
    // replaces it with a fresh frozenAt stamp.
    next.freeze = freezePatch == null ? undefined : freezeOf(freezePatch, now)
    // Handover follows the same null-clears convention, restamping bundledAt.
    next.handover = handoverPatch == null ? undefined : { ...handoverPatch, bundledAt: now }
    // Tags use the same convention: a present array replaces the set (after
    // repair), an explicit null or a fully-invalid list clears it.
    if ('tags' in patch) next.tags = tagsPatch == null ? undefined : normalizeTags(tagsPatch)
    // The skills follow the tag convention: a present array replaces the set
    // (after repair), an explicit null or a fully-invalid list clears it, so
    // the card names no skill and its prompt says nothing about skills.
    if ('skills' in patch) next.skills = skillsPatch == null ? undefined : normalizeSkillSelection(skillsPatch)
    // The inheritance mode follows the tag convention: an explicit null (or
    // an absent value) clears the mode - the card then hands nothing down -
    // while a mode this build does not know leaves the current one alone.
    if ('tagInheritance' in patch) {
      const value = tagInheritancePatch
      if (value == null) next.tagInheritance = undefined
      else if (isTagInheritanceMode(value)) next.tagInheritance = value
    }
    // The triage priority follows the same convention: an explicit null (or an
    // absent value) clears the ranking, while a name this build does not know
    // leaves the current one alone, so a stale caller can never overwrite a
    // rank the operator set.
    if ('priority' in patch) {
      if (priorityPatch == null) next.priority = undefined
      else if (isTaskPriority(priorityPatch)) next.priority = priorityPatch
    }
    // The isolation request follows the same convention: an explicit null (or
    // an absent value) clears the request back to the default, while a mode
    // this build does not know leaves the current one alone, so a stale
    // caller can never change where the next run happens.
    if ('isolationMode' in patch) {
      if (isolationModePatch == null) next.isolationMode = undefined
      else if (isCardIsolationMode(isolationModePatch)) next.isolationMode = isolationModePatch
    }
    // Attachments follow the same convention: a present array replaces the
    // whole set (after repair), an explicit null clears it.
    if ('attachments' in patch) next.attachments = attachmentsPatch == null ? undefined : normalizeAttachments(attachmentsPatch)
    // The permission confirmation binds the exact permission value: a change
    // of the pinned permission or of the handover bundle re-arms the gate
    // (blocking confirm-then-swap escalation). handover was destructured out
    // of rest above, so the stamp survives only when explicitly kept.
    if (('permission' in patch && patch.permission !== undefined && patch.permission !== task.permission) || 'handover' in patch) {
      next.permissionConfirmedAt = undefined
    }
    // Session reuse is a boolean opt-in; false (or an explicit null from a
    // caller that needs to clear it) returns the task to one session per run.
    if ('reuseSession' in patch) next.reuseSession = patch.reuseSession === true ? true : undefined
    // The workspace of a card under a feature is NOT its own: the card works
    // in the project of its feature, so a patch that names another workspace
    // changes nothing and the stored value stays the feature's own. A card
    // without a feature above it (a root card, a standalone kind) keeps the
    // ordinary rule: the patch names the project, or clears it.
    if (feature !== undefined) next.workspaceId = feature.workspaceId
    else if (workspaceId !== undefined || 'workspaceId' in patch) next.workspaceId = workspaceId
    if (mode !== undefined || 'mode' in patch) next.mode = mode
    if (permission !== undefined || 'permission' in patch) next.permission = permission
    if (model !== undefined || 'model' in patch) next.model = model
    // The effort is bound to the model route above it: blank text (or an
    // explicit undefined) returns the card to the model's own default level,
    // and only the launch decides whether the value can be sent at all.
    if (reasoningEffort !== undefined || 'reasoningEffort' in patch) next.reasoningEffort = reasoningEffort
    return next
  })
  // A card that changes its project keeps its number only while that number is
  // still free in the project it moves into: the number identifies a card
  // inside its project, so two cards of one project must never carry one
  // number. The card that already lived in that project keeps the number it
  // has always shown; the one that moves in is numbered again there.
  //
  // The project a card is counted in is the one it names, or the one of the
  // card it hangs under: clearing the workspace of a card therefore does not
  // move it out of its project, it hands it back to the project of its parent.
  const before = tasks.find(task => task.id === id)
  const moved = patched.find(task => task.id === id)
  if (before !== undefined && moved !== undefined) {
    const scopeBefore = cardScopeOf(tasks, before)
    const scopeAfter = cardScopeOf(patched, moved)
    if (scopeBefore !== scopeAfter) {
      const number = freeCardNumber(patched, scopeAfter, moved.number, moved.id)
      if (number !== moved.number) {
        patched = patched.map(task => task.id === id ? { ...task, number } : task)
      }
    }
  }
  // The labels of a card are the labels its children read: changing them (or
  // the mode that says how they are passed down) re-derives the children's
  // labels in the same transition, so the board never shows a child that
  // still carries a label its parent dropped.
  if ('tags' in patch || 'tagInheritance' in patch) return applyTagInheritance(patched, now)
  return patched
}

/**
 * The review level a card ends up with after a patch.
 *
 * The patch may name the level directly or through the retired
 * `needReviewMode` a stale caller still sends; the named level wins over
 * the translated mode. The card's CURRENT level (read through the migration
 * rules, so a card that still carries only the old mode reads as the level
 * that mode means) is the base of every decision:
 *
 * - a patch that names a known level decides it;
 * - a patch that names only the old mode asks for the level that mode
 *   means (`auto` -> `full`, `manual` -> `manual`);
 * - an explicit `undefined` under either key leaves the current level
 *   alone — clearing is a named level's business, below;
 * - a name this build does not know leaves the current level alone, so a
 *   stale caller can never clear a level the operator picked, and a
 *   clearing patch (an explicit `undefined` under the level key alone)
 *   returns the card to stating no level at all.
 *
 * @param task - the card the patch is applied to.
 * @param patch - the patch to read.
 * @returns the level the card ends up with.
 */
function effectiveReviewLevel(task: TaskRecord, patch: TaskUpdatePatch): ReviewLevel | undefined {
  if ('reviewLevel' in patch) {
    if (patch.reviewLevel === undefined) {
      // Cleared on purpose when the level is the only thing said about the
      // review gate; a stale `needReviewMode` beside it still speaks.
      if (!('needReviewMode' in patch)) return undefined
    } else if (isReviewLevel(patch.reviewLevel)) {
      return patch.reviewLevel
    } else {
      return task.reviewLevel
    }
  }
  if ('needReviewMode' in patch && isGateMode(patch.needReviewMode)) {
    return reviewLevelFromGateMode(patch.needReviewMode)
  }
  return task.reviewLevel
}

/**
 * Whether a patch says anything about the card's test gate.
 *
 * The gate is one field now (`testMode`) and it used to be two (`needTest` and
 * `needTestMode`), so a patch may touch it under either name.
 *
 * @param patch - the patch to read.
 * @returns whether the patch names the test gate.
 */
function touchesTestGate(patch: TaskUpdatePatch): boolean {
  return 'testMode' in patch || 'testAutoFix' in patch || 'needTest' in patch || 'needTestMode' in patch
}

/**
 * The test mode a card ends up with.
 *
 * The gate is one field now (`testMode`) and it used to be two (`needTest` and
 * `needTestMode`), so a patch may touch it under either name. The card's
 * CURRENT mode is the base of every decision here, and the patch is applied
 * on top of it:
 *
 * - a patch that names the mode decides it;
 * - a patch that turns the old flag off asks for no test at all;
 * - a patch that turns the old flag on asks for the manual mode, unless the
 *   card was already automatic or the patch names the automatic mode.
 *
 * @param task - the card the patch is applied to.
 * @param patch - the patch to read.
 * @returns the mode the card ends up with.
 */
function effectiveTestMode(task: TaskRecord, patch: TaskUpdatePatch): TestMode {
  const current = task.testMode ?? testModeFromLegacy({ needTest: task.needTest, needTestMode: task.needTestMode })
  if ('testMode' in patch && isTestMode(patch.testMode)) return patch.testMode
  if ('needTest' in patch) {
    // An explicit undefined keeps the current flag: only a real false turns
    // the stage off.
    if (patch.needTest === undefined) return current
    if (patch.needTest !== true) return 'off'
    const named = 'needTestMode' in patch && isGateMode(patch.needTestMode) ? patch.needTestMode : undefined
    if (named !== undefined) return named === 'auto' ? 'auto' : 'manual'
    return current === 'auto' ? 'auto' : 'manual'
  }
  if ('needTestMode' in patch && isGateMode(patch.needTestMode)) {
    if (patch.needTestMode === 'auto') return 'auto'
    // The manual mode on a card that had no test at all is still a test: the
    // operator named the mode, so the card asks for the stage.
    return current === 'off' ? 'manual' : 'manual'
  }
  return current
}
