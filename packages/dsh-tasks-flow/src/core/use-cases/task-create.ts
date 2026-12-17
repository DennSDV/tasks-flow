/**
 * Create-task use case: mint a new task from user input, rejecting a blank
 * title and any parent link the lineage gate refuses. Pure ledger transition
 * (no persistence or notify - the controller orchestrates those), so it is
 * unit-testable without any runtime face.
 */
import { cardScopeOf, freeCardNumber } from '../card-number.ts'
import { CARD_PROJECT_REQUIRED } from '../card-project.ts'
import { expectedResultRequired } from '../card-kind.ts'
import { isValidCron, isValidTimeZone, nextRunAtMs, resolveHostTimeZone } from '../schedule.ts'
import { DEFAULT_SUBTASK_DEPTH, effectiveTaskPermission, normalizeSubtaskDepth, taskDepth } from '../subtask.ts'
import { resolveCardTargets, typeDefaultsOf, type CardDefaults } from '../card-defaults.ts'
import { featureTaskSettings } from '../feature-defaults.ts'
import { DEFAULT_REVIEW_LEVEL, migrateReviewLevel, type ReviewLevel } from '../review-level.ts'
import { testModeFromLegacy } from '../test-gate.ts'
import { applyTagInheritance } from '../tag-inheritance.ts'
import { canOwnChildren, carriesRunPrompt, childTaskTypes, isAllowedTaskType, taskTypeOf } from '../task-type.ts'
import { createTask, isTaskPermission, isTaskType, normalizeTargetId, normalizeTaskPriority, withSchedule, type NewTaskInput, type TaskRecord, type TaskType } from '../tasks.ts'

/** Result of a create transition: the new task (when accepted) + the next ledger. */
export interface CreateTaskResult {
  /** The minted task, or undefined when the input was rejected. */
  task: TaskRecord | undefined
  /** The next ledger; identical reference when rejected. */
  tasks: readonly TaskRecord[]
  /** Why the input was rejected; absent when a task was minted. */
  error?: string
}

/**
 * Apply a create against the current ledger. Returns the new task and the
 * appended ledger, or the unchanged ledger when the title is blank or the
 * requested parent link is refused.
 *
 * The execution targets resolve through {@link resolveCardTargets}: what the
 * caller sent wins, then the parent's own pins, then - only when the caller
 * opted in with `applyCardDefaults` - the deployment's configured new-card
 * defaults. Without the flag the resolution sees no defaults at all, which is
 * exactly the inline parent inheritance this path has always applied.
 *
 * The workspace is not part of that resolution, because a card is never given a
 * project of nobody's choosing (see `core/card-project.ts`): a card under a
 * feature does not choose its project at all - it works where its feature works,
 * and the value it stores is the project of its lineage whatever the caller sent
 * (see `core/feature-workspace.ts`); a root card stores the project its caller
 * named, and a create that names none is refused rather than sent to the
 * deployment's default or most recently used project.
 * @param tasks - current ledger.
 * @param input - raw user input (title/description/prompt + optional schedule/parent).
 * @param now - clock instant (ms epoch).
 * @param id - minted task id.
 * @param maxSubtaskDepth - deployment subtask depth limit.
 * @param hostTimeZone - zone a rule that stores no zone of its own follows.
 * @param cardDefaults - the deployment's new-card defaults, read live at creation.
 */
export function applyCreateTask(
  tasks: readonly TaskRecord[],
  input: NewTaskInput,
  now: number,
  id: string,
  maxSubtaskDepth: number = DEFAULT_SUBTASK_DEPTH,
  hostTimeZone: string = resolveHostTimeZone(),
  cardDefaults?: CardDefaults,
): CreateTaskResult {
  if (input.title.trim() === '') return { task: undefined, tasks, error: 'title is required' }
  const limit = normalizeSubtaskDepth(maxSubtaskDepth)
  let parent: TaskRecord | undefined
  // The kind of the new card is decided here, in one place: the position
  // decides the SET of kinds a card may have (a root card is a feature, a
  // defect, a research card or an experiment card; a card under a feature is a
  // task, a research card or a bug card). The caller may state the kind, but
  // never a kind its position does not allow.
  let type: TaskType
  if (input.parentId !== undefined) {
    parent = tasks.find(task => task.id === input.parentId)
    if (parent === undefined) return { task: undefined, tasks, error: 'parent task not found' }
    if (parent.archivedAt !== undefined) return { task: undefined, tasks, error: 'parent task is archived' }
    // Only a feature owns a list of cards. A task is a leaf and the experiment
    // card stands on its own, so neither can be the parent of a new card. The
    // kind rule is checked before the depth limit: a card that cannot hang
    // under this parent at all is refused for that reason, not for a depth the
    // operator never reached.
    if (!canOwnChildren(taskTypeOf(parent))) {
      return { task: undefined, tasks, error: 'a task cannot own subtasks; an experiment card is standalone' }
    }
    if (taskDepth(tasks, parent.id) + 1 > limit) {
      return { task: undefined, tasks, error: `subtask depth limit (${limit}) exceeded` }
    }
    // A card under a feature may be a task, a research card or a bug card, and
    // it keeps the kind it was born with: a caller that names one of the three
    // gets that kind, and a caller that names none gets a task, exactly as it
    // did before the set grew.
    const allowed = childTaskTypes(taskTypeOf(parent))
    if (input.type !== undefined && !allowed.includes(input.type)) {
      return { task: undefined, tasks, error: 'a card under a feature must be a task, a research card or a bug' }
    }
    type = input.type ?? 'task'
  } else {
    // A root card is a feature, a defect, a research card or an experiment
    // card — the position decides the SET of kinds a root card may have. A
    // task without a feature above it would be a leaf with no owner, so it is
    // refused here, and a kind this build does not know is refused too: no
    // rule of this build can read it, so no rule of this build may store it.
    const requested: unknown = input.type
    if (requested !== undefined && !isTaskType(requested)) {
      return { task: undefined, tasks, error: 'unknown card kind' }
    }
    type = requested ?? 'feature'
    // The one exception to the position rule: the board's OWN creation path
    // may place a root task — the test-infrastructure bootstrap card (design
    // 2026-12-13 §4.4). The flag is board-internal (core/tasks.ts): no wire
    // surface states it, so this line opens nothing to a caller.
    if (!isAllowedTaskType(type, false) && !(type === 'task' && input.boardOwned === true)) {
      return { task: undefined, tasks, error: 'a task must hang under a feature' }
    }
  }
  // The kind of the card may make a field obligatory. A research card is a
  // QUESTION to the project and an experiment card is a CLAIM about what
  // happens: the expected result is that question or claim written down.
  // Without it the run has no yardstick and neither the answer nor the
  // finding can be judged, so such a card that states none is refused here —
  // the same refusal the create dialog shows before the card is even sent.
  if (expectedResultRequired(type) && (input.expectedResult ?? '').trim() === '') {
    return { task: undefined, tasks, error: `a ${type} card must state its expected result: that text is the question the card answers` }
  }
  // The execution targets resolve through the one shared rule: the caller's own
  // choice, then the parent's own pins (never its permission, see
  // core/card-defaults.ts), then the deployment's new-card defaults — and only
  // when the caller asked for them, so a create that never opts in stores
  // exactly what it sent, as it always has.
  const seed = resolveCardTargets(
    input.applyCardDefaults === true ? cardDefaults : undefined,
    parent === undefined ? undefined : { kind: 'parent', task: parent },
    { mode: input.mode, permission: input.permission, model: input.model, reasoningEffort: input.reasoningEffort },
    type,
  )
  // A card created under a feature starts from that feature's own execution
  // settings: they ARE the defaults of every task inside it
  // (core/feature-defaults.ts). A setting the feature says nothing about keeps
  // the ordinary way of a new card.
  const featureSettings = parent === undefined ? undefined : featureTaskSettings(parent)
  // The permission of a feature is NOT copied onto its tasks: a card that
  // carries a binding must carry the human confirmation that goes with it, or
  // the run would wait for a confirmation nobody gave. The launch resolves the
  // binding along the ancestor chain instead (core/subtask.ts). A feature that
  // states a binding therefore leaves its tasks unbound — and the deployment's
  // own default does not stand in for it either, because a task that pinned
  // that default would run under it instead of the feature's own binding.
  const featureBinding = parent === undefined ? undefined : effectiveTaskPermission(parent)
  const permission = input.permission ?? (featureBinding === undefined ? seed.permission : '')
  // The two workflow gates and the report request are stated settings of the
  // card, so they travel from the feature the way every other setting does.
  const needTest = input.needTest ?? featureSettings?.needTest
  const needTestMode = input.needTestMode ?? featureSettings?.needTestMode
  // The test gate of the new card: what the caller states wins, then what the
  // feature states, and a card that states nothing asks for no test at all.
  const testMode = input.testMode ?? featureSettings?.testMode ?? testModeFromLegacy({ needTest, needTestMode })
  const testAutoFix = input.testAutoFix ?? featureSettings?.testAutoFix
  const needReview = input.needReview ?? featureSettings?.needReview
  // The level of the new card's review: what the caller states wins, then
  // what the feature states, and a card that states nothing starts at the
  // default level — so a new card's review is light unless somebody said
  // otherwise.
  const reviewLevel: ReviewLevel = migrateReviewLevel(input) ?? featureSettings?.reviewLevel ?? DEFAULT_REVIEW_LEVEL
  // The reuse of the previous run's session is a stated setting too: a task of
  // a feature continues in its own session exactly as the feature does.
  const reuseSession = input.reuseSession ?? featureSettings?.reuseSession
  // The kind of the card brings its own defaults: a research card works
  // read-only, an experiment card works in a checkout of its own, and both
  // owe the board an account of what they found. What the caller stated
  // explicitly wins over them.
  const kindDefaults = typeDefaultsOf(type)
  const isolationMode = input.isolationMode ?? featureSettings?.isolationMode ?? kindDefaults.isolationMode
  // The project the card lands in is normalized BEFORE the number is minted:
  // the stored card keeps the trimmed id, so the counter has to count the very
  // same project - otherwise a padded id (' ws-1 ') would mint the number in a
  // project of its own and land the card in another one, where the number it
  // carries may already be taken.
  //
  // A card under a feature does NOT choose its project: it works where its
  // feature works, and that is the case whether the caller named a workspace
  // (another one included) or named none at all. A model that rarely passes a
  // workspace and a model that passes the wrong one therefore get the same
  // card - the one that runs inside its feature. The project is read up the
  // whole chain, so a card hung under a card that names none still lands in
  // the project of the nearest card above it that does.
  //
  // A root card names the project its CALLER stated, and nothing else stands
  // in for it: no board default, no workspace of the session that asked, no
  // most recently used project (core/card-project.ts). A card whose work has
  // no project would run wherever the deployment last touched, so a create
  // that names none is refused here - the one point every writer passes.
  const workspaceId = parent === undefined
    ? normalizeTargetId(input.workspaceId)
    : (cardScopeOf(tasks, parent) || undefined)
  if (workspaceId === undefined) return { task: undefined, tasks, error: CARD_PROJECT_REQUIRED }
  // The scope the card is counted in is the project it names: every card now
  // names one, and a card under a feature is counted in the feature's project
  // through the value it stores.
  const scope = workspaceId
  const effective: NewTaskInput = {
    ...input,
    type,
    // A feature carries no run prompt: it is not run on its own, it only runs
    // the tasks inside it. The prompt a caller sent is dropped here, so no
    // surface (the board's dialog, an agent tool, a provider) can store one.
    prompt: carriesRunPrompt(type) ? input.prompt : '',
    // The report is asked for unless the caller said otherwise: the answer of
    // a research card and the finding of an experiment card ARE the result, and
    // a task of a feature reports as its feature does.
    reportResults: input.reportResults ?? featureSettings?.reportResults ?? kindDefaults.reportResults,
    // The gates of the feature travel with its tasks: the stage a task passes
    // through is the stage the feature set for it.
    ...(needTest === undefined ? {} : { needTest }),
    ...(needTestMode === undefined ? {} : { needTestMode }),
    // The test gate travels with the card: the mode the board takes its test
    // stage in, and the number of automatic fixes it may spend on a red test.
    testMode,
    ...(testMode === 'auto' && testAutoFix !== undefined ? { testAutoFix } : {}),
    ...(needReview === undefined ? {} : { needReview }),
    reviewLevel,
    // The isolation request of the kind: an experiment card always works in a
    // checkout of its own, and a research card reads the project as it is.
    ...(isolationMode === undefined ? {} : { isolationMode }),
    workspaceId,
    mode: seed.mode,
    permission: isTaskPermission(permission) ? permission : undefined,
    model: seed.model,
    reasoningEffort: seed.reasoningEffort,
    reuseSession,
    // The triage rank the card is born with. A known name rides along, so the
    // operator never has to open the card to rank it; an unknown name loses
    // itself, so the card is simply "not ranked" rather than broken.
    priority: normalizeTaskPriority(input.priority),
    // The number is minted here, from the project the card is counted in (the
    // one it names, or the one of the card it hangs under), so a caller never
    // states one and a card of another project never advances this project's
    // counter. The number is the next FREE one of that project, so two cards
    // of one project never carry the same number.
    number: freeCardNumber(tasks, scope, undefined),
  }
  let task = createTask(effective, now, id)
  // Arm the requested schedule (new-task dialog). The Host wire gate already
  // rejects a malformed enabled plan; this arm re-checks it so a direct caller
  // (a test or an embedder) cannot persist an unusable rule either.
  const requested = input.schedule
  if (requested?.enabled === true) {
    const requestedZone = requested.timeZone
    // An unusable zone is refused rather than silently reinterpreted as the
    // Host zone: the caller asked for a specific wall clock.
    if (requestedZone !== undefined && !isValidTimeZone(requestedZone)) {
      return { task: undefined, tasks, error: 'invalid schedule time zone' }
    }
    if (requested.mode === 'once') {
      const at = requested.at
      if (at === undefined || !Number.isInteger(at) || at <= now) {
        return { task: undefined, tasks, error: 'invalid schedule instant' }
      }
      task = withSchedule(task, {
        enabled: true,
        mode: 'once',
        at,
        timeZone: requestedZone,
        nextRunAt: at,
        runCount: 0,
      }, now)
    } else {
      const cron = (requested.cron ?? '').trim()
      if (cron !== '' && isValidCron(cron)) {
        const maxRuns = requested.maxRuns
        if (maxRuns !== undefined && (!Number.isInteger(maxRuns) || maxRuns < 1)) {
          return { task: undefined, tasks, error: 'invalid schedule run cap' }
        }
        const zone = requestedZone ?? hostTimeZone
        const nextRunAt = nextRunAtMs(cron, now, zone)
        if (nextRunAt !== undefined) {
          task = withSchedule(task, { enabled: true, mode: 'cron', cron, maxRuns, timeZone: requestedZone, nextRunAt, runCount: 0 }, now)
        }
      }
    }
  }
  // The new card's labels are re-derived from its parent right away: a subtask
  // created under a parent that hands its labels down carries them from the
  // start, and a root card is unaffected.
  const ledger = applyTagInheritance([...tasks, task], now)
  return { task: ledger.find(candidate => candidate.id === task.id) ?? task, tasks: ledger }
}
