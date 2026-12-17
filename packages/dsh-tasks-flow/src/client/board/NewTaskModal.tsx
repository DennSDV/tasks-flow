/**
 * New-task modal: title + description + the prompt that execution will send.
 * Creates through the Host and closes only after the Host confirms it.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import { isTasksFlowExtensionPayload, type TasksFlowComposeDraftOptions, type TasksFlowExtensionPayload } from '../../core/extension.ts'
import { resolveCardTargets, type CardTargetSource } from '../../core/card-defaults.ts'
import { expectedResultRequired } from '../../core/card-kind.ts'
import { cardScopeOf } from '../../core/card-number.ts'
import { isValidCron, nextRunAtMs } from '../../core/schedule.ts'
import { parseFreezeRequest } from '../../core/freeze-snapshot.ts'
import { effectiveTaskPermission } from '../../core/subtask.ts'
import { collectKnownTags, TASK_PERMISSIONS, ALL_TASK_PRIORITIES, type ScheduleMode, type TaskPermission, type TaskRecord, type TaskTag, type TagInheritanceMode, type TaskPriority } from '../../core/tasks.ts'
import { carriesRunPrompt, CHILD_TASK_TYPES, taskTypeOf, typeHintKeyOfType } from '../../core/task-type.ts'
import { buildParseReportSections, EXTRA_SECTION_PREFIX, formatParseReportNotes, parseParseReport, parseReportSectionLabel, renderParseReportSections, type ParseReportLanguage, type ParseReportLabels, type ParseReportSection } from '../../core/parse-report.ts'
import { normalizeLanguageCode } from '../../core/parse-language.ts'
import type { TasksFlowParseAnalysis } from '../../core/parse-analysis.ts'
import { normalizeSkillSelection } from '../../core/skill-selection.ts'
import type { TaskType } from '../../core/tasks.ts'
import { t, dictionary, type TasksFlowKey } from '../locales.ts'
import { SCHEDULE_PRESETS } from '../schedule-presets.ts'
import { defaultZonedInputValue, nextRunLabel, parseZonedInput, runCapOption, zonedInputValue, zoneChoices } from '../schedule-zone.ts'
import { CollapsibleSection, ModalShell, TaskContentFields, TaskTagFields, cleanTags } from './TaskForm.tsx'
import { ExpandableTextarea } from './ExpandableTextarea.tsx'
import { AttachmentField, type AttachmentSelection } from './AttachmentField.tsx'
import { CardNumber } from './CardNumber.tsx'
import { dedupeAttachments, type TaskAttachment } from '../../core/attachment.ts'
import { OVERLAY_EXIT_MS, type OverlayPhase } from './overlay.tsx'
import { formatHostTimestamp } from './TaskCard.tsx'
import { readParseModelPreference, writeParseModelPreference } from './parse-model-pref.ts'
import { readDocumentLanguage } from '../user-language.ts'
import { ParseReportView, type ParseReportSectionView } from './ParseReportView.tsx'
import { inheritPresetLabel, presetChoiceRows, presetLabel } from './preset-label.ts'
import { ReasoningEffortField } from './ReasoningEffortField.tsx'
import { PRIORITY_KEY } from './priority-key.ts'
import { modelDisplayLabel, reconcileReasoningEffort } from './model-options.ts'
import { TasksFlowSeatBoundary, useTasksFlowSeats } from '../seats.tsx'
import { useTasksFlowSkillCatalog } from '../skill-catalog.ts'
import { SkillPickerField } from './SkillPickerField.tsx'
import css from '../board.module.css'

/**
 * The kinds the picker of the new-card dialog offers.
 *
 * A root card may be a feature (it owns a list of tasks), a bug (a standalone
 * card that follows the board's shared workflow), a research card (a
 * standalone card whose result is an answer about the project, not a change to
 * it) or an experiment card (a standalone card that tries a change out in a
 * checkout of its own and throws it away, leaving the answer behind).
 */
const PICKER_TYPES: readonly TaskType[] = ['feature', 'bug', 'research', 'experiment']

export interface NewTaskModalProps {
  controller: BoardController
  onClose: () => void
  /** Optional task template to clone/duplicate from. */
  initialTask?: TaskRecord
  /**
   * Workspace the board's project filter has selected (#1536): a task created
   * while a project is open belongs to that project unless the user changes it.
   */
  defaultWorkspaceId?: string
  /** Optional callback after successful duplication (e.g. to archive source). */
  onDuplicateSuccess?: (sourceTaskId: string) => Promise<void>
  /**
   * Task the new card becomes a subtask of ("add subtask" from its detail
   * view). The execution targets start from the parent's and the create action
   * carries the parent link; unset targets inherit again at run time.
   */
  parentTask?: TaskRecord
  /** Which leg of the enter/exit motion pair the surface is on. */
  phase?: OverlayPhase
}

/**
 * Mark one staged attachment row: the upload state and the failure reason.
 */
function markStaged(
  selection: AttachmentSelection,
  id: string,
  patch: { pending?: boolean; error?: string },
): AttachmentSelection {
  return {
    ...selection,
    staged: selection.staged.map(staged => staged.id === id ? { ...staged, ...patch } : staged),
  }
}

/** New-task form overlay. */
export function NewTaskModal({ controller, onClose, initialTask, defaultWorkspaceId, onDuplicateSuccess, parentTask, phase }: NewTaskModalProps) {
  const isDuplicate = initialTask !== undefined
  // The kind of the card being created. A copy keeps the kind of its source,
  // and a fresh root card is a feature or a bug — the operator picks which one.
  // A card created under a feature is NOT fixed: a feature owns a task, a
  // research card and a bug card, and the operator names which one it is.
  const sourceType = initialTask === undefined ? undefined : taskTypeOf(initialTask)
  const fixedType: TaskType | undefined = isDuplicate ? sourceType : undefined
  // The kinds the picker offers at this position: the four root kinds for a
  // root card, and the three kinds a feature owns for a card under one.
  const pickerTypes: readonly TaskType[] = parentTask === undefined ? PICKER_TYPES : CHILD_TASK_TYPES
  const [cardType, setCardType] = useState<TaskType>(fixedType ?? (parentTask === undefined ? 'feature' : 'task'))
  // The kind the parse of a pasted note named. The kind of a card belongs to
  // the operator: the parse proposes one, the operator takes it or names
  // another, and the parse never picks by itself and never overwrites a kind
  // the operator named by hand.
  const [parsedKind, setParsedKind] = useState<TaskType | undefined>(undefined)
  // Whether the operator has named the kind by hand. After that the proposal
  // of the parse has nothing left to offer.
  const [kindChosenByHand, setKindChosenByHand] = useState(false)
  // Whether the operator has named the permission by hand. The kind of a card
  // brings a permission of its own (a research card works read-only), so a
  // kind named by hand re-resolves the permission - unless the operator has
  // already named one, which then wins.
  const [permissionByHand, setPermissionByHand] = useState(false)
  // Whether the card being created carries a run prompt. A feature is a
  // container: it is not run on its own, it only runs the tasks inside it, so
  // it has no run prompt and the field is not offered for it.
  const hasRunPrompt = carriesRunPrompt(cardType)
  // Whether the card must state what a correct outcome looks like. A research
  // card is a QUESTION to the project and an experiment card is a CLAIM about
  // what happens: the expected result is that question or claim written down.
  // Without it the run has no yardstick, so the dialog asks for it before the
  // card may be created — the same rule the create path of the Host enforces.
  const expectedResultMandatory = expectedResultRequired(cardType)
  const [title, setTitle] = useState(initialTask?.title ?? '')
  const [description, setDescription] = useState(initialTask?.description ?? '')
  const [prompt, setPrompt] = useState(initialTask?.prompt ?? '')
  // What a correct outcome looks like. The Host hands this text to the running
  // model, so the run can judge its own work and check every requirement.
  const [expectedResult, setExpectedResult] = useState(initialTask?.expectedResult ?? '')
  // Whether the run of this card is asked to write down what it produced. A
  // new card asks for it by default; a duplicate keeps what its source card
  // asked for; a task of a feature asks for it as its feature does — the
  // feature's own settings are the defaults of every task inside it.
  const [reportResults, setReportResults] = useState(initialTask?.reportResults ?? (parentTask?.reportResults ?? true))
  // The four execution targets this dialog opens on, resolved by the one rule
  // the Host create path also uses (core/card-defaults.ts): what the card is
  // created from (a duplicate's source, a subtask's parent) first, the board's
  // new-card defaults second, blank when neither supplies a value. Resolving it
  // from the SAME function the ledger uses is what keeps the dialog from
  // drifting from what a create without an explicit choice stores.
  // The card this one is created from: the parent of a card under a feature, or
  // the source of a copy.
  const source: CardTargetSource | undefined = parentTask !== undefined
    ? { kind: 'parent', task: parentTask }
    : initialTask !== undefined ? { kind: 'duplicate', task: initialTask } : undefined
  const [seed] = useState(() => {
    // The KIND of the card takes part in the resolution: a card of a kind that
    // brings a permission of its own (a research card works read-only, an
    // experiment card writes in a checkout of its own) takes that permission
    // when nothing else supplies one. The Host resolves the same seed with the
    // same rule, so the dialog and the ledger cannot drift.
    const resolved = resolveCardTargets(controller.getSnapshot().host?.cardDefaults, source, undefined, fixedType ?? cardType)
    // A feature that states a binding leaves its tasks unbound: the launch
    // resolves the binding along the ancestor chain (core/subtask.ts), and a
    // task that carried a binding of its own would have to carry the human
    // confirmation that goes with it. The picker therefore opens on "inherit
    // the parent", which is exactly what the task will run under.
    if (parentTask !== undefined && effectiveTaskPermission(parentTask) !== undefined) {
      return { ...resolved, permission: '' }
    }
    return resolved
  })
  // A subtask starts from its parent's execution contract (issue: subtask
  // inheritance); each picker below still overrides it for this card. The
  // permission stays UNSET unless a default supplies one: leaving it empty is
  // what makes the Host inherit the parent's binding together with its human
  // confirmation, while picking a value pins this card's own binding and
  // re-arms the gate. A parent's permission never travels here at all.
  const [workspaceId, setWorkspaceId] = useState(initialTask?.workspaceId ?? parentTask?.workspaceId ?? defaultWorkspaceId ?? '')
  // Whether the card being created works in the project of a feature. A card
  // under a feature is a task, and a task works where its feature works: it
  // has no project of its own to choose, so the dialog offers no project
  // picker for it and the create sends no project at all. A copy of a task
  // keeps its place under its feature and is therefore in the same case.
  const workspaceInherited = parentTask !== undefined
    || (isDuplicate && sourceType === 'task' && initialTask?.parentId !== undefined)
  // The card whose lineage decides the project of the card being created: the
  // feature the operator opened, or the feature a copied task hung under. The
  // Host resolves the project from that chain (core/use-cases/task-create.ts);
  // the dialog mirrors the same rule so an operator learns it before the create
  // is sent, not as a refusal from the Host after the fact.
  const lineageCard = parentTask
    ?? (isDuplicate && sourceType === 'task' && initialTask?.parentId !== undefined
      ? controller.getSnapshot().tasks.find(task => task.id === initialTask.parentId)
      : undefined)
  // Whether the card being created will name a project: a card under a feature
  // takes it from the feature's chain, and a root card takes it from this
  // picker. A card whose lineage names no project has none to inherit, and such
  // a card is refused by the board, so the dialog asks for it here.
  const projectChosen = workspaceInherited
    ? (lineageCard === undefined ? '' : cardScopeOf(controller.getSnapshot().tasks, lineageCard)) !== ''
    : workspaceId.trim() !== ''
  const [mode, setMode] = useState(seed.mode)
  const [permission, setPermission] = useState(seed.permission)
  const [model, setModel] = useState(seed.model)

  /**
   * Name the kind of the card being created.
   *
   * The kind brings a permission of its own (a research card works read-only,
   * an experiment card writes in a checkout of its own), so a kind named by
   * hand re-resolves the permission with the same rule the Host uses - unless
   * the operator named a permission by hand, which then wins.
   *
   * @param kind - the kind the operator named.
   */
  const chooseKind = (kind: TaskType): void => {
    setCardType(kind)
    setKindChosenByHand(true)
    if (permissionByHand) return
    const resolved = resolveCardTargets(controller.getSnapshot().host?.cardDefaults, source, undefined, kind)
    // A feature that states a binding leaves the cards inside it unbound: the
    // launch resolves the binding along the ancestor chain (core/subtask.ts).
    const parentBinding = parentTask === undefined ? undefined : effectiveTaskPermission(parentTask)
    setPermission(parentBinding === undefined ? resolved.permission : '')
  }
  // The effort belongs to the model pin: the resolved seed carries the source
  // card's pair and applies the configured default level only while the final
  // model IS the configured default model; '' follows the model/Host default.
  const [reasoningEffort, setReasoningEffort] = useState(seed.reasoningEffort)
  // The skills every run of this card is told to load. They are named here, at
  // the moment the card is born, so the operator does not have to open the
  // card afterwards and set them in a second step; a copy keeps the skills of
  // its source, and a fresh card starts with none.
  const [skills, setSkills] = useState<string[]>(initialTask?.skills ?? [])
  // The roster of the deployment's skills, read for the project and the preset
  // this card would run with. It is a Host fact: the browser never invents a
  // skill, so the picker offers exactly what the board answered.
  const skillRoster = useTasksFlowSkillCatalog(
    workspaceId === '' ? undefined : workspaceId,
    mode === '' ? undefined : mode,
  )
  const inheritedPermission = parentTask === undefined ? undefined : effectiveTaskPermission(parentTask)
  // Later runs of this card continue in the previous run's session: a task of a
  // feature continues as its feature does, a copy keeps what its source card
  // asked for.
  const [reuseSession, setReuseSession] = useState(initialTask?.reuseSession ?? parentTask?.reuseSession ?? false)
  // The providers' own create-time configuration. What each of them wants
  // written into the new card's `integrations` is held in a ref, not in state:
  // it is read once, when the card is created, so reporting a draft never
  // re-renders this dialog and the provider's own state stays the one place
  // that says what it currently shows.
  const seats = useTasksFlowSeats()
  const composeDrafts = useRef(new Map<string, TasksFlowExtensionPayload | undefined>())
  const composeErrors = useRef(new Map<string, string>())
  const [composeSummaries, setComposeSummaries] = useState<Record<string, string>>({})
  const [composeError, setComposeError] = useState<string | undefined>(undefined)
  const [submitAttempt, setSubmitAttempt] = useState(0)
  // Stable for the life of the dialog: a provider keys its reporting effect on
  // it, so it must not change identity on every render.
  const contribute = useCallback((extensionId: string, payload: TasksFlowExtensionPayload | undefined, options?: TasksFlowComposeDraftOptions): void => {
    composeDrafts.current.set(extensionId, payload)
    const nextError = options?.error?.trim()
    if (nextError !== undefined && nextError !== '') composeErrors.current.set(extensionId, nextError)
    else composeErrors.current.delete(extensionId)
    if (composeErrors.current.size === 0) {
      setComposeError(prev => {
        if (prev !== undefined) setError(current => (current === prev ? undefined : current))
        return undefined
      })
    }
    const nextSummary = options?.summary?.trim() ?? ''
    setComposeSummaries(current => {
      const prev = current[extensionId] ?? ''
      if (prev === nextSummary) return current
      const next = { ...current }
      if (nextSummary === '') delete next[extensionId]
      else next[extensionId] = nextSummary
      return next
    })
  }, [])
  const [scheduleEnabled, setScheduleEnabled] = useState(initialTask?.schedule?.enabled ?? false)
  const [scheduleMode, setScheduleMode] = useState<ScheduleMode>(initialTask?.schedule?.mode ?? 'cron')
  const [scheduleCron, setScheduleCron] = useState(initialTask?.schedule?.cron ?? '')
  // A duplicate keeps the original card's plan; a fresh one-shot defaults to
  // the next hour, so the field never opens on a past instant.
  const [scheduleAt, setScheduleAt] = useState<string>(() => initialTask?.schedule?.mode === 'once' && initialTask.schedule.at !== undefined
    ? zonedInputValue(initialTask.schedule.at, initialTask.schedule.timeZone)
    : defaultZonedInputValue(Date.now(), initialTask?.schedule?.timeZone))
  const [scheduleMaxRunsChoice, setScheduleMaxRunsChoice] = useState<string>(() => runCapOption(initialTask?.schedule?.maxRuns))
  const [scheduleMaxRunsText, setScheduleMaxRunsText] = useState<string>(initialTask?.schedule?.maxRuns === undefined ? '' : String(initialTask.schedule.maxRuns))
  // '' means "follow the Host zone" (store no zone), which is the default a
  // user gets unless they pick one explicitly.
  const [scheduleZone, setScheduleZone] = useState(initialTask?.schedule?.timeZone ?? '')
  const [scheduleError, setScheduleError] = useState<string | undefined>(undefined)
  const [freezeText, setFreezeText] = useState('')
  const [freezeError, setFreezeError] = useState<string | undefined>(undefined)
  const [handoverText, setHandoverText] = useState(
    initialTask?.handover?.references !== undefined ? initialTask.handover.references.join('\n') : '',
  )
  const [tags, setTags] = useState<TaskTag[]>(initialTask?.tags ?? [])
  // Which of this card's labels its own subtasks inherit. A new card starts
  // at "all": handing the labels down is the point of putting them on the
  // parent. A card that never declared a mode (one written before the field
  // existed) hands nothing down, and the form says so.
  const [tagInheritance, setTagInheritance] = useState<TagInheritanceMode>(initialTask?.tagInheritance ?? 'all')
  // The triage rank the card is born with. The operator picks it right here,
  // so ranking a card never takes the detour of finding it on the board
  // afterwards and opening it; a copy keeps the rank of its source, and a
  // blank pick means "not ranked" - the card is created exactly as it was
  // before the creation surface offered the choice.
  const [priority, setPriority] = useState<TaskPriority | ''>(initialTask?.priority ?? '')
  // The card's attachments: what a duplicated card already carries, plus the
  // files staged locally. A staged file is a local preview until the card is
  // SAVED: the upload happens on save, never on selection.
  const [attachments, setAttachments] = useState<AttachmentSelection>({
    persisted: initialTask?.attachments ?? [],
    staged: [],
  })
  const [attachmentError, setAttachmentError] = useState<string | undefined>(undefined)
  const [archiveOriginal, setArchiveOriginal] = useState(true)
  const [error, setError] = useState<string | undefined>(undefined)
  const [pending, setPending] = useState(false)
  const [options, setOptions] = useState(controller.getSnapshot().executionOptions)
  // "Parse pasted text" (issue #1540) exists only when the deployment carries a
  // parse face; the section stays hidden otherwise.
  const [canParse] = useState(controller.getSnapshot().canParseTask === true)
  const [parseText, setParseText] = useState('')
  // Issue #1621: start from the model this browser used last, not from the
  // roster's first entry; '' is the Host default and stays valid.
  const [parseModel, setParseModel] = useState(() => readParseModelPreference())
  const [parsePending, setParsePending] = useState(false)
  const [parseError, setParseError] = useState<string | undefined>(undefined)
  const parseAbort = useRef<AbortController | undefined>(undefined)
  // The structured analysis the last parse returned, kept for the feature
  // container proposal it may carry. Everything else the parse found is
  // reviewed inside the editable report below, never written into the form.
  const [analysis, setAnalysis] = useState<TasksFlowParseAnalysis | undefined>(undefined)
  // The editable report of the last parse: the proposed field values and the
  // analysis sections as one plain-text block. The operator rewords it and
  // adds their own sections; only "Add to fields" maps it onto the form.
  const [reportSections, setReportSections] = useState<ParseReportSection[] | undefined>(undefined)
  // The language of the note the last parse read: the report shows the
  // sections in that language by default, and the English wording of the same
  // work rides beside it, so the operator can read either one. The model
  // names the language it used; an answer that names none leaves the report
  // without a badge.
  const [noteLanguage, setNoteLanguage] = useState('')
  // The operator's edits, per section and per wording: switching a section
  // to its other wording never loses what was written into either one.
  const [reportEdits, setReportEdits] = useState<Record<string, Partial<Record<ParseReportLanguage, string>>>>({})
  // Which wording each section shows: the wording of the note by default,
  // the English one after a click on the toggle of that section.
  const [sectionLanguages, setSectionLanguages] = useState<Record<string, ParseReportLanguage>>({})
  // The short mode of the report: only the sections that carry a field of
  // the card stay visible, the rest (risks, proposals, the definition of
  // done) is hidden until the operator asks for the full report again.
  const [shortReport, setShortReport] = useState(false)
  // The operator's own columns, typed under the report.
  const [extraColumns, setExtraColumns] = useState('')
  // The report text as it stood at the last apply, per take on the report:
  // while one still matches, the form says the fields are up to date with it.
  const [appliedReports, setAppliedReports] = useState<Readonly<{ selected?: string; english?: string }>>({})
  // The fold of the parse region. It starts closed like the other regions;
  // applying the report closes it again (see applyReport) so the operator
  // moves on with the fields the report just filled.
  const [parseOpen, setParseOpen] = useState(false)
  // Bumped by the apply step: the viewport then rides to the triage rank once
  // the fold's exit leg has settled the layout (see the effect below).
  const [revealRank, setRevealRank] = useState(0)
  const rankFieldRef = useRef<HTMLLabelElement | null>(null)
  // The feature container the operator accepted from the analysis. Nothing is
  // created while the form is open: the feature card is created at submit,
  // and the work card is nested under it as a task. `createdId` remembers a
  // feature a previous submit already created, so a retry never duplicates it.
  const [featurePlan, setFeaturePlan] = useState<{ title: string; reason: string; createdId?: string } | undefined>(undefined)
  const models = options.models ?? []
  // A pinned target may have disappeared from the runtime (workspace deleted,
  // preset removed) — especially when the form starts from a subtask's parent.
  // Keep it selectable as a stale row, so the field shows what the create
  // action will actually send instead of silently displaying the default.
  const workspaceKnown = workspaceId === '' || options.workspaces.some(item => item.workspaceId === workspaceId)
  const modeKnown = mode === '' || options.presets.some(item => item.id === mode)
  const modelKnown = model === '' || models.some(item => item.id === model)

  // The workspace list and preset roster arrive from the runtime after mount;
  // follow them so the pickers never freeze on an empty snapshot.
  useEffect(
    () => controller.subscribe(() => {
      const snapshot = controller.getSnapshot()
      setOptions(snapshot.executionOptions)
    }),
    [controller],
  )

  // The model roster arrives asynchronously. A remembered model the deployment
  // no longer offers falls back to the Host default; an empty value is the
  // Host-default choice and is never overwritten by the roster (issue #1621).
  useEffect(() => {
    if (parseModel === '' || models.length === 0) return
    if (models.some(option => option.id === parseModel)) return
    setParseModel('')
    writeParseModelPreference('')
  }, [parseModel, options.models])

  /**
   * Bring the triage rank to the top of the dialog after the apply step
   * folded the parse region away. The fold keeps its body mounted through the
   * exit leg (`usePresence`) and only gives its space back the moment
   * presence unmounts it; scrolling while the body still fills the layout
   * aims at a position the collapse is about to move, and a duration guess
   * cannot beat React's render scheduling. So the move waits on the fold
   * node actually leaving the dialog's scroll body and scrolls once the
   * settled layout is what the browser measures; the timer is only a
   * failsafe. Reopening the region first cancels the move.
   */
  useEffect(() => {
    if (revealRank === 0 || parseOpen) return
    const node = rankFieldRef.current
    const body = node?.parentElement ?? null
    if (node === null || body === null) return
    const reveal = (): void => {
      if (node.isConnected && typeof node.scrollIntoView === 'function') node.scrollIntoView({ block: 'start' })
    }
    // The parse region's one semantic anchor: while it is mounted, the fold
    // still occupies its height and the layout below it is pre-collapse.
    const settled = (): boolean => body.querySelector('[data-dsh-part="ai-parse"]') === null
    if (settled()) { reveal(); return }
    const observer = new MutationObserver(() => {
      if (!settled()) return
      observer.disconnect()
      reveal()
    })
    observer.observe(body, { childList: true, subtree: true })
    const failsafe = window.setTimeout(() => {
      observer.disconnect()
      if (settled()) reveal()
    }, OVERLAY_EXIT_MS * 3)
    return () => { observer.disconnect(); window.clearTimeout(failsafe) }
  }, [revealRank, parseOpen])

  /**
   * The section labels of the report, in the language the dialog shows. The
   * same set renders and re-reads one report, so the snapshot travels with
   * the text rather than being rebuilt on every render.
   *
   * The labels are the board's own words: the wording of the note is the
   * operator's, the labels stay in the language of the interface, and the
   * English wording of a section is labelled in English.
   *
   * @param language - the wording the labels are read for: the wording of
   *   the note, or the English one.
   * @returns the label set of that wording.
   */
  const buildReportLabels = (language: ParseReportLanguage): ParseReportLabels => {
    const read = (key: TasksFlowKey): string => language === 'en' ? dictionary()[key] : t(key)
    return {
      title: read('new.aiReport.fieldTitle'),
      type: read('new.aiReport.fieldType'),
      expectedResult: read('new.aiReport.fieldExpected'),
      skills: read('new.aiAnalysis.skills'),
      tools: read('new.aiAnalysis.tools'),
      description: read('new.aiReport.fieldDescription'),
      prompt: read('new.aiReport.fieldPrompt'),
      context: read('new.aiAnalysis.context'),
      constraints: read('new.aiAnalysis.constraints'),
      dependencies: read('new.aiAnalysis.dependencies'),
      risks: read('new.aiAnalysis.risks'),
      unknowns: read('new.aiAnalysis.unknowns'),
      suggestions: read('new.aiAnalysis.suggestions'),
      definitionOfDone: read('new.aiAnalysis.definitionOfDone'),
      kinds: language === 'en'
        ? {
            feature: dictionary()['type.feature'],
            task: dictionary()['type.task'],
            bug: dictionary()['type.bug'],
            research: dictionary()['type.research'],
            experiment: dictionary()['type.experiment'],
          }
        : {
            feature: t('type.feature'),
            task: t('type.task'),
            bug: t('type.bug'),
            research: t('type.research'),
            experiment: t('type.experiment'),
          },
    }
  }

  /**
   * The shape of this form as the parse sees it: the kind the card will get
   * (fixed by position for a subtask or a copy) and the cards around it (the
   * feature a task nests under, the source a copy started from). The model
   * reads it as prompt context; the Host bounds it at the request gate.
   */
  const buildParseContext = () => {
    const parentKind = parentTask === undefined ? undefined : taskTypeOf(parentTask)
    const sourceKind = initialTask === undefined ? undefined : sourceType
    return {
      type: fixedType ?? cardType,
      ...(parentTask === undefined || parentKind === undefined
        ? {}
        : { parent: { type: parentKind, title: parentTask.title } }),
      ...(initialTask === undefined || sourceKind === undefined
        ? {}
        : { source: { type: sourceKind, title: initialTask.title } }),
    }
  }

  const runParse = async (): Promise<void> => {
    const text = parseText.trim()
    if (text === '') {
      setParseError(t('new.aiParseEmpty'))
      return
    }
    const abort = new AbortController()
    parseAbort.current = abort
    setParsePending(true)
    setParseError(undefined)
    // The language of the interface travels with the request as a fallback
    // for a note whose language cannot be told. The wording of the report
    // itself follows the note the operator pasted: the model reads the note,
    // answers in its language, and names that language back to the board.
    const language = normalizeLanguageCode(readDocumentLanguage())
    try {
      // The form's current targets and shape travel with the note: the Host
      // reads the skill roster of the project and preset the card would run
      // with, resolves the workspace id to a path itself, and hands the model
      // the kind and the surrounding cards as context.
      const draft = await controller.parseTaskDraft({
        text,
        ...(parseModel === '' ? {} : { model: parseModel }),
        ...(workspaceId === '' ? {} : { workspaceId }),
        ...(mode === '' ? {} : { mode }),
        ...(language === '' ? {} : { language }),
        context: buildParseContext(),
      }, abort.signal)
      // The parse never fills the form: it answers with one editable report —
      // the proposed values with their field names, the analysis sections,
      // room for the operator's own columns below — and the "add" buttons
      // are the step that maps the (edited) report onto the form.
      // A kind without a run prompt (a feature is a container, never run)
      // gets no prompt section: the board drops a feature's prompt anyway,
      // so proposing one is noise the operator would have to delete.
      const noteDraft = hasRunPrompt ? draft : { ...draft, prompt: '' }
      const englishDraft = draft.english === undefined
        ? undefined
        : hasRunPrompt ? draft.english : { ...draft.english, prompt: '' }
      setNoteLanguage(draft.language ?? '')
      setReportSections(buildParseReportSections(noteDraft, englishDraft, buildReportLabels('note'), buildReportLabels('en')))
      setReportEdits({})
      setSectionLanguages({})
      setShortReport(false)
      setExtraColumns('')
      setAppliedReports({})
      // A fresh parse replaces the whole previous review: the analysis, and a
      // feature plan accepted from the OLD analysis (the form returns to the
      // standalone kind it proposed from).
      setAnalysis(draft.analysis)
      if (featurePlan !== undefined) {
        setFeaturePlan(undefined)
        setCardType('feature')
      }
    } catch (parseFailure) {
      // A cancelled parse reports nothing: the user asked for it to stop.
      if (!abort.signal.aborted) setParseError(parseFailure instanceof Error ? parseFailure.message : String(parseFailure))
    } finally {
      parseAbort.current = undefined
      setParsePending(false)
    }
  }

  /**
   * The sections of the report as they stand now: the wording of the parse
   * with the operator's edits on top of it.
   *
   * @returns the sections of the report.
   */
  const reportSectionsWithEdits = (): ParseReportSection[] => (reportSections ?? []).map(section => ({
    ...section,
    note: reportEdits[section.key]?.note ?? section.note,
    en: reportEdits[section.key]?.en ?? section.en,
  }))

  /**
   * The report text of one take on it, together with the labels to read it
   * back by. "Selected": each section in the wording the operator sees —
   * the English one where they toggled it, the wording of the note
   * elsewhere — carried under the note-side labels: the label is how the
   * grammar finds the section, the body is what the card carries, so a
   * section switched to English lands in the field in English while the
   * report stays one readable text. "English": the whole report in the
   * English wording under the English labels. The operator's own columns
   * have no second wording and ride as they were typed.
   *
   * @param target - which take on the report to render.
   * @returns the report text and the labels it is read back by.
   */
  const reportTextFor = (target: 'selected' | 'english'): { text: string; labels: ParseReportLabels } => {
    const labels = buildReportLabels(target === 'english' ? 'en' : 'note')
    const extras = parseParseReport(extraColumns, buildReportLabels('note')).extras
    const extraSections: ParseReportSection[] = extras.map(extra => ({
      key: `${EXTRA_SECTION_PREFIX}${extra.label}`,
      label: extra.label,
      required: false,
      note: extra.items.map(item => `- ${item}`).join('\n'),
      en: extra.items.map(item => `- ${item}`).join('\n'),
      translated: false,
    }))
    if (target === 'english') {
      return { text: renderParseReportSections([...reportSectionsWithEdits(), ...extraSections], 'en', labels), labels }
    }
    const selected = reportSectionsWithEdits().map(section => ({
      ...section,
      note: sectionLanguages[section.key] === 'en' ? section.en : section.note,
    }))
    return { text: renderParseReportSections([...selected, ...extraSections], 'note', labels), labels }
  }

  /**
   * Map the (edited) report onto the form, each section in the wording it
   * shows: the known sections fill their fields, the suggested skills join
   * the operator's own pick, the kind becomes a proposal the operator takes
   * or overrules, and everything that is not a field — facets, the
   * operator's own columns — is appended to the description as a labelled
   * block so it persists with the card. Empty sections leave their field
   * untouched: a report section the operator deleted is them leaving that
   * field alone, not a request to erase it. The feature proposal is not a
   * field and keeps its own accept action.
   *
   * @param target - which take on the report to add: each section in the
   *   wording it shows, or the whole report in English.
   */
  const applyReport = (target: 'selected' | 'english'): void => {
    if (reportSections === undefined) return
    const { text, labels } = reportTextFor(target)
    const parsed = parseParseReport(text, labels)
    if (parsed.title !== '') setTitle(parsed.title)
    if (parsed.expectedResult !== '') setExpectedResult(parsed.expectedResult)
    if (parsed.prompt !== '' && hasRunPrompt) setPrompt(parsed.prompt)
    const notes = formatParseReportNotes(parsed, labels, t('new.aiAnalysis.blockHeading'))
    if (parsed.description !== '' || notes !== '') {
      const text = [parsed.description, notes].filter(part => part !== '').join('\n\n')
      setDescription(text)
    }
    if (parsed.skills.length > 0) {
      // The Host already filtered the suggested skills against the roster;
      // the shared normalizer dedupes and caps the union with the pick.
      const suggested = parsed.skills
      setSkills(current => normalizeSkillSelection([...current, ...suggested]) ?? [])
    }
    // The kind the report names is still only a proposal: the kind of a card
    // belongs to the operator, and a kind named by hand or fixed by position
    // has nothing left to propose.
    const namedKind = parsed.type as TaskType
    if (fixedType === undefined && !kindChosenByHand && parsed.type !== '' && pickerTypes.includes(namedKind)) {
      setParsedKind(namedKind)
    }
    // Only the take just added matches the form now: the other marker goes
    // away with the fields it replaced.
    setAppliedReports({ selected: target === 'selected' ? text : undefined, english: target === 'english' ? text : undefined })
    // The report has mapped onto the form, so its region is done: fold it
    // away and queue the move to the triage rank. Both start from this same
    // click — the collapse commits synchronously, the scroll follows on the
    // fold's exit leg (see the effect) so it lands on the settled layout and
    // never fights the animation.
    setParseOpen(false)
    setRevealRank(tick => tick + 1)
  }

  /**
   * Create the task through the Host, then optionally start it.
   * @param runAfterCreate - true for the "create and run" action: the task is
   * committed either way, and a refused start opens the task instead of
   * reporting the creation as failed.
   */
  const submit = async (runAfterCreate: boolean): Promise<void> => {
    // A card of a kind that must state an expected result cannot be created
    // without one: the dialog says so before anything is sent, so the
    // operator sees the rule where the field is, not as a refusal from the
    // Host after the fact.
    if (expectedResultMandatory && expectedResult.trim() === '') {
      setError(t('new.expectedResultRequired'))
      return
    }
    // A card works in a project, so the dialog names one before anything is
    // sent: the board no longer substitutes a default or the last used project
    // for a card that names none (core/card-project.ts). A card under a feature
    // is covered by the same rule through its feature, so it is never asked.
    if (!projectChosen) {
      // Two shapes, two sentences: a root card has a picker to use, while a card
      // under a card has none — the project it is missing belongs to the card it
      // hangs under, and that is where the operator has to set it.
      setError(t(workspaceInherited ? 'new.workspaceParentMissing' : 'new.workspaceRequired'))
      return
    }
    if (scheduleEnabled) {
      if (scheduleMode === 'once') {
        const at = parseZonedInput(scheduleAt, scheduleZone === '' ? hostTimeZone : scheduleZone)
        if (at === undefined || at <= Date.now()) {
          setScheduleError(t('detail.schedule.atInvalid'))
          return
        }
      } else {
        const cron = scheduleCron.trim()
        if (cron === '' || !isValidCron(cron)) {
          setScheduleError(t('detail.schedule.invalid'))
          return
        }
        if (scheduleMaxRunsChoice === 'custom') {
          const cap = Number(scheduleMaxRunsText.trim())
          if (scheduleMaxRunsText.trim() === '' || !Number.isInteger(cap) || cap < 1) {
            setScheduleError(t('detail.schedule.maxRunsInvalid'))
            return
          }
        }
      }
    }
    // Optional continuation-card snapshot: parse the freeze block through the
    // T2 gate (structure + redaction + taint + size); a malformed block stops
    // submission with the parser's error instead of creating a plain task.
    let freeze: Parameters<typeof controller.createTaskConfirmed>[0]['freeze'] = undefined
    if (freezeText.trim() !== '') {
      const parsed = parseFreezeRequest(freezeText)
      if (!parsed.ok) {
        setFreezeError(parsed.error.message)
        return
      }
      freeze = { ...parsed.snapshot, ...(parsed.warnings.includes('redacted') ? { redacted: true } : {}) }
    }
    // Optional handover bundle: non-empty reference lines attach the picked
    // triplet (workspace/mode/permission above) plus the references.
    const references = handoverText.split('\n').map(line => line.trim()).filter(line => line !== '')
    const handover = references.length === 0 ? undefined : {
      references,
      // The bundle of a task under a feature names no project of its own: the
      // card runs in the project of its feature, and the bundle must not send
      // the run anywhere else.
      workspaceId: workspaceInherited || workspaceId === '' ? undefined : workspaceId,
      mode: mode === '' ? undefined : mode,
      permission: permission === '' ? undefined : permission as TaskPermission,
    }
    // Blank rows never reach the wire: the protocol rejects a tag with an
    // empty name, and an empty list is expressed by omitting the field.
    const tagList = cleanTags(tags)
    setSubmitAttempt(count => count + 1)
    const blockingError = [...composeErrors.current.values()][0]
    if (blockingError !== undefined) {
      setComposeError(blockingError)
      setError(blockingError)
      return
    }
    setComposeError(undefined)
    // What the providers reported for THIS card, through the board's own payload
    // gate: one unusable entry is dropped and named, never allowed to stop the
    // create, and a dialog no provider feeds sends no `integrations` key at all
    // so its create input is the one it always sent.
    const integrations: Record<string, TasksFlowExtensionPayload> = {}
    for (const [extensionId, draft] of composeDrafts.current) {
      if (draft === undefined) continue
      if (!isTasksFlowExtensionPayload(draft)) {
        console.warn(`[dsh-tasks-flow] dropped the ${extensionId} new-card draft: not an extension payload, or over the size limit`)
        continue
      }
      integrations[extensionId] = draft
    }
    setPending(true)
    // The staged files are uploaded NOW, because the card is being saved: the
    // upload is what turns a local file into a stored object the card can
    // reference. A card the user abandons never uploads anything.
    const uploaded: TaskAttachment[] = []
    for (const staged of attachments.staged) {
      setAttachments(current => markStaged(current, staged.id, { pending: true, error: undefined }))
      try {
        const attachment = await controller.uploadAttachment(staged.file, staged.kind)
        if (attachment === undefined) throw new Error(t('new.attachments.unavailable'))
        uploaded.push(attachment)
      } catch (uploadError) {
        const message = uploadError instanceof Error ? uploadError.message : String(uploadError)
        setAttachments(current => markStaged(current, staged.id, { pending: false, error: message }))
        setPending(false)
        setError(message)
        return
      }
    }
    // The feature container the parse proposed and the operator accepted is
    // created NOW, at submit — nothing reaches the ledger while the form is
    // open. A retry after a failed card create reuses the feature this
    // attempt already created, so the board never gains a duplicate.
    let plannedParentId: string | undefined
    if (featurePlan !== undefined && fixedType === undefined && !isDuplicate) {
      let featureId = featurePlan.createdId
      if (featureId === undefined) {
        const feature = await controller.createTaskConfirmed({
          title: featurePlan.title,
          type: 'feature',
          // A feature carries no run prompt, exactly as the form's own
          // feature submit sends none; the reason is its description, blank
          // when the proposal named none.
          prompt: '',
          description: featurePlan.reason,
          ...(workspaceId === '' ? {} : { workspaceId }),
        })
        if (feature === undefined) {
          setPending(false)
          setError(controller.getSnapshot().transportError ?? t('new.required'))
          return
        }
        featureId = feature.id
        setFeaturePlan(current => current === undefined ? undefined : { ...current, createdId: featureId })
      }
      plannedParentId = featureId
    }
    const task = await controller.createTaskConfirmed({
      title,
      description,
      // A feature carries no run prompt, so the card is created without one:
      // the field is not offered for it and the payload never carries a value
      // the card cannot use.
      prompt: hasRunPrompt ? prompt : '',
      // A blank expectation is OMITTED, never sent as an empty value: a card
      // without one runs exactly as it did before the field existed.
      ...(expectedResult.trim() === '' ? {} : { expectedResult }),
      // The report request is stored only when it is asked for: a card that
      // does not ask for a report runs exactly as it did before the field
      // existed. A card of a feature STATES its own choice, so a box the
      // operator cleared is not overruled by the feature's own setting.
      ...(reportResults
        ? { reportResults: true }
        : parentTask?.reportResults === true ? { reportResults: false } : {}),
      // The triage rank the card is born with. It rides with the card into the
      // ledger, so the operator does not have to find the new card on the
      // board and rank it in a second step; a blank pick keeps the card
      // unranked, and the card's own detail view still offers the choice
      // afterwards (that path is unchanged).
      ...(priority === '' ? {} : { priority }),
      // The skills every run of this card is told to load. An empty pick is
      // OMITTED, never sent as an empty list: a card that names no skill runs
      // exactly as it did before the field existed.
      ...(skills.length === 0 ? {} : { skills }),
      // The parent link: a card created under a feature, a copy of a task
      // that stays a task of the same feature, or the work card nested under
      // the feature the accepted analysis plan creates at this submit.
      ...(plannedParentId !== undefined
        ? { parentId: plannedParentId }
        : parentTask !== undefined
          ? { parentId: parentTask.id }
          : isDuplicate && sourceType === 'task' && initialTask?.parentId !== undefined
            ? { parentId: initialTask.parentId }
            : {}),
      // The kind of the new card: a root card is a feature or a bug, and a
      // card under a feature is always a task.
      type: cardType,
      freeze,
      handover,
      // A cleared picker is OMITTED, never sent as an empty value: absence is
      // how "no pin, resolved at run time" is stored, so blanking a field the
      // dialog opened prefilled really unpins it. This dialog never sends
      // `applyCardDefaults` — the prefill above is the whole feature here. A
      // card under a feature sends no project at all: it works in the project
      // of its feature, whatever this dialog would have picked.
      ...(workspaceInherited || workspaceId === '' ? {} : { workspaceId }),
      ...(mode === '' ? {} : { mode }),
      ...(permission === '' ? {} : { permission: permission as TaskPermission }),
      ...(model === '' ? {} : { model }),
      ...(reasoningEffort === '' ? {} : { reasoningEffort }),
      // The reuse of the previous run's session, stated the same way: a card of
      // a feature says whether it continues in its own session, so a box the
      // operator cleared is not overruled by the feature's own setting.
      ...(reuseSession
        ? { reuseSession: true }
        : parentTask?.reuseSession === true ? { reuseSession: false } : {}),
      ...(Object.keys(integrations).length === 0 ? {} : { integrations }),
      ...(tagList.length > 0 ? { tags: tagList } : {}),
      // The inheritance mode is stated explicitly: it says what the card's
      // own subtasks are given, and a card that states it is the only kind
      // that hands anything down.
      ...(tagInheritance === undefined ? {} : { tagInheritance }),
      ...(attachments.persisted.length + uploaded.length > 0
        // The storage is content-addressed: the same content uploaded twice
        // answers with one identifier, and the card may claim it once.
        ? { attachments: dedupeAttachments([...attachments.persisted, ...uploaded]) }
        : {}),
      schedule: scheduleEnabled
        ? scheduleMode === 'once'
          ? {
              enabled: true,
              mode: 'once' as const,
              at: parseZonedInput(scheduleAt, scheduleZone === '' ? hostTimeZone : scheduleZone)!,
              ...(scheduleZone === '' ? {} : { timeZone: scheduleZone }),
            }
          : {
              enabled: true,
              mode: 'cron' as const,
              cron: scheduleCron.trim(),
              ...(scheduleMaxRunsChoice === 'unlimited' ? {} : {
                maxRuns: scheduleMaxRunsChoice === 'custom' ? Number(scheduleMaxRunsText.trim()) : Number(scheduleMaxRunsChoice),
              }),
              ...(scheduleZone === '' ? {} : { timeZone: scheduleZone }),
            }
        : undefined,
    })
    if (task === undefined) {
      setPending(false)
      setError(controller.getSnapshot().transportError ?? t('new.required'))
      return
    }
    if (isDuplicate && archiveOriginal && initialTask !== undefined) {
      if (onDuplicateSuccess !== undefined) {
        await onDuplicateSuccess(initialTask.id)
      } else {
        await controller.archiveTask(initialTask.id)
      }
    }
    if (runAfterCreate) {
      // The task exists from here on, so a refused start (a permission above
      // the session default, a pinned target that went stale) must not read as
      // a failed creation: open the task, whose detail view owns the
      // confirmation step and the refusal message.
      const started = await controller.runTask(task.id)
      if (!started) controller.openTask(task.id)
    }
    onClose()
  }

  // Next-run preview for the armed plan (creation-time only), computed in the
  // selected zone so it matches what the Host will arm. A one-shot's next run
  // IS its planned instant; a recurring rule resolves its next occurrence.
  const hostTimeZone = controller.getSnapshot().host?.scheduler.timeZone
  const scheduleTimeZone = scheduleZone === '' ? hostTimeZone : scheduleZone
  const scheduleNextRun = !scheduleEnabled
    ? undefined
    : scheduleMode === 'once'
      ? parseZonedInput(scheduleAt, scheduleTimeZone)
      : scheduleCron.trim() !== '' && isValidCron(scheduleCron)
        ? nextRunAtMs(scheduleCron, Date.now(), scheduleTimeZone)
        : undefined

  const modalTitle = parentTask !== undefined
    ? t('new.subtaskTitle')
    : isDuplicate ? t('new.duplicateTitle') : t('board.new')

  // Agent-preset picker rows: the four built-in presets first, then every other
  // roster row (user presets), each labelled with its default/unavailable
  // suffixes by the one row builder the settings card's default-preset field
  // also renders through. The inherit option names the preset a run actually
  // lands on when the card pins nothing.
  const presetRows = presetChoiceRows(options.presets)
  const inheritLabel = inheritPresetLabel(options.presets)
  const selectedPreset = options.presets.find(preset => preset.id === mode)
  const modeLabel = mode === '' ? inheritLabel : selectedPreset === undefined ? mode : presetLabel(selectedPreset)
  const workspaceLabel = workspaceId === ''
    ? t('new.workspacePick')
    : options.workspaces.find(item => item.workspaceId === workspaceId)?.title ?? workspaceId
  const permissionLabel = permission === ''
    ? inheritedPermission === undefined
      ? t('exec.permission.default')
      : t('exec.permission.inheritParent', { permission: t(`exec.permission.${inheritedPermission}` as TasksFlowKey) })
    : t(`exec.permission.${permission}` as TasksFlowKey)
  // The pinned model is shown in the shared display form, so a model two
  // providers publish stays tellable apart in the collapsed line too. A
  // route the roster does not describe keeps its own id: the display never
  // invents a provider for a route it cannot resolve.
  const modelLabel = model === ''
    ? t('exec.model.default')
    : modelDisplayLabel(models.find(item => item.id === model) ?? { id: model })
  // The effort is part of the model pin, so a pinned one rides the model's own
  // summary entry instead of standing as a region-level value of its own.
  const modelSummary = reasoningEffort === '' ? modelLabel : `${modelLabel} · ${reasoningEffort}`
  // Collapsed-region summaries: what each closed region currently holds, so a
  // collapse never hides the configuration without a trace.
  // A host-default model adds only the long parenthetical name to the
  // collapsed line, so it is summarized only once it is actually pinned.
  const executionSummary = [
    // A card under a feature names no project of its own, so the collapsed
    // line does not claim one either.
    ...(workspaceInherited ? [] : [workspaceLabel]),
    modeLabel,
    permissionLabel,
    ...(model === '' ? [] : [modelSummary]),
  ].join(' · ')
  // The collapsed line of the attachment region: how many objects the card
  // will carry once it is saved.
  const attachmentCount = attachments.persisted.length + attachments.staged.length
  const attachmentSummary = attachmentCount === 0
    ? t('new.summary.none')
    : t('new.summary.attachmentCount', { count: String(attachmentCount) })
  const tagCount = cleanTags(tags).length
  const labelsSummary = tagCount === 0 ? t('new.summary.none') : t('new.summary.labelCount', { count: String(tagCount) })
  const runSummaryParts = [
    ...(reuseSession ? [t('exec.reuseSession')] : []),
    ...Object.values(composeSummaries),
  ]
  const runSummary = runSummaryParts.length > 0 ? runSummaryParts.join(' · ') : t('new.summary.none')
  // What the registered providers contribute to this dialog, read once so the
  // run region can tell a deployment without a provider (nothing to wrap) from
  // one that registered rows here.
  const composeSeat = seats.composeSection({
    contribute,
    ...(initialTask?.integrations === undefined ? {} : { initialIntegrations: initialTask.integrations }),
    submitAttempt,
  })
  const handoverSummary = freezeText.trim() !== '' || handoverText.trim() !== ''
    ? t('new.summary.filled')
    : t('new.summary.none')
  const scheduleSummary = !scheduleEnabled
    ? t('new.summary.scheduleOff')
    : scheduleMode === 'once'
      ? `${t('detail.schedule.mode.once')} · ${scheduleAt.replace('T', ' ')}`
      : scheduleCron.trim() === ''
        ? t('new.summary.none')
        : [
            scheduleCron.trim(),
            ...(scheduleMaxRunsChoice === 'unlimited'
              ? []
              : [t('detail.schedule.maxRunsValue', {
                  count: scheduleMaxRunsChoice === 'custom' ? scheduleMaxRunsText : scheduleMaxRunsChoice,
                })]),
          ].join(' · ')
  const parseSummary = parseText.trim() === '' ? t('new.summary.none') : t('new.summary.filled')

  // The sections of the report as the operator sees them: each in the
  // wording it is shown in, and the label of the language that wording
  // belongs to. The short mode keeps only the sections that carry a field
  // of the card; the rest stay one click away.
  const reportViews: ParseReportSectionView[] = reportSectionsWithEdits().map(section => {
    const language = sectionLanguages[section.key] ?? 'note'
    const labels = buildReportLabels(language)
    return {
      key: section.key,
      label: parseReportSectionLabel(section, labels),
      required: section.required,
      language,
      text: language === 'en' ? section.en : section.note,
      translated: section.translated,
    }
  })
  const visibleReportViews = shortReport ? reportViews.filter(view => view.required) : reportViews
  // The report carries an English wording of its own when at least one
  // section has a second wording that differs: a report whose English side
  // repeats the wording of the note has one wording, not two — and for such
  // a note the "Add in English" button would only repeat the report, so it
  // stays hidden (the operator's rule for card #313).
  const reportHasEnglish = reportViews.some(view => view.translated)
  // Which take on the report the form already carries: each hint shows
  // while the text of that take still matches the one that was added.
  const appliedFlags: Readonly<{ selected: boolean; english: boolean }> = {
    selected: appliedReports.selected !== undefined && appliedReports.selected === reportTextFor('selected').text,
    english: appliedReports.english !== undefined && appliedReports.english === reportTextFor('english').text,
  }

  // The feature container the analysis proposes, offered only where accepting
  // it means something: a fresh root card whose kind is still feature. A
  // subtask already has its feature, a copy keeps its place, and a standalone
  // kind (bug, research, experiment) cannot nest under one.
  const featureProposal = analysis?.feature
  const featureProposalOffered = featureProposal !== undefined
    && fixedType === undefined
    && cardType === 'feature'
    && featurePlan === undefined

  return (
    <ModalShell
      ariaLabel={modalTitle}
      title={modalTitle}
      error={error}
      pending={pending}
      submitLabel={t('new.submit')}
      onSubmit={() => { void submit(false) }}
      onClose={onClose}
      phase={phase}
      secondaryAction={{ label: t('new.createAndRun'), onSubmit: () => { void submit(true) } }}
    >
      {canParse && (
        <CollapsibleSection
          title={t('new.section.parse')}
          summary={parseSummary}
          open={parseOpen}
          onOpenChange={setParseOpen}
          forceOpen={parseError !== undefined}
        >
          <section className={css.aiParse} data-dsh-part="ai-parse">
            <span className={css.fieldLabel}>{t('new.aiParse')}</span>
            <p className={css.fieldHint}>{t('new.aiParseHint')}</p>
            <ExpandableTextarea
              className={css.input}
              rows={3}
              value={parseText}
              placeholder={t('new.aiParsePlaceholder')}
              spellCheck={false}
              onChange={event => { setParseText(event.target.value); setParseError(undefined) }}
            />
            <div className={css.aiParseRow}>
              <select
                className={css.select}
                value={parseModel}
                aria-label={t('new.aiParseModel')}
                onChange={event => {
                  setParseModel(event.target.value)
                  writeParseModelPreference(event.target.value)
                }}
              >
                <option value="">{t('exec.model.default')}</option>
                {models.map(option => (
                  <option key={option.id} value={option.id}>{modelDisplayLabel(option)}</option>
                ))}
              </select>
              {parsePending
                ? (
                  <button type="button" className={css.ghostButton} onClick={() => { parseAbort.current?.abort() }}>
                    {t('new.aiParseCancel')}
                  </button>
                  )
                : (
                  <button
                    type="button"
                    className={css.ghostButton}
                    disabled={parseText.trim() === ''}
                    onClick={() => { void runParse() }}
                  >
                    {t('new.aiParseRun')}
                  </button>
                  )}
            </div>
            {parseError !== undefined && <p className={css.formError}>{parseError}</p>}
            {/* The bilingual review of the parse: one block per proposed
                value, each with a toggle that shows the English wording and
                back where the two wordings differ, a short mode that keeps
                only the fields of the card, and the buttons that add the
                report — as selected, each section in the wording it shows,
                or all in English. It lives inside the parse region; nothing
                touches the form before a button is pressed. */}
            {reportSections !== undefined && (
              <ParseReportView
                sections={visibleReportViews}
                short={shortReport}
                applied={appliedFlags}
                noteBadge={noteLanguage.toUpperCase()}
                english={reportHasEnglish}
                onToggleShort={() => { setShortReport(current => !current) }}
                onEdit={(key, language, text) => {
                  setReportEdits(current => ({ ...current, [key]: { ...current[key], [language]: text } }))
                }}
                onToggleLanguage={key => {
                  setSectionLanguages(current => ({
                    ...current,
                    [key]: current[key] === 'en' ? 'note' : 'en',
                  }))
                }}
                onApply={target => { applyReport(target) }}
              />
            )}
            {/* The operator's own columns: a free block under the report,
                read with the report grammar, so a column of their own
                survives into the description of the card. */}
            {reportSections !== undefined && (
              <div className={css.aiReportExtras}>
                <span className={css.fieldLabel}>{t('new.aiReport.extras')}</span>
                <textarea
                  className={css.input}
                  rows={3}
                  value={extraColumns}
                  aria-label={t('new.aiReport.extras')}
                  placeholder={t('new.aiReport.placeholder')}
                  spellCheck={false}
                  onChange={event => { setExtraColumns(event.target.value) }}
                />
              </div>
            )}
            {/* The feature container the parse proposes. Accepting it turns
                this form into "a task under a new feature"; the feature card
                itself is created only when the operator submits. */}
            {featureProposalOffered && featureProposal !== undefined && (
              <p className={css.fieldHint}>
                {t('new.aiAnalysis.featureProposal', { title: featureProposal.title })}
                {featureProposal.reason !== '' && (
                  <> {t('new.aiAnalysis.featureReason', { reason: featureProposal.reason })}</>
                )}
                {' '}
                <button
                  type="button"
                  className={css.ghostButton}
                  onClick={() => {
                    setFeaturePlan({ title: featureProposal.title, reason: featureProposal.reason })
                    setCardType('task')
                  }}
                >
                  {t('new.aiAnalysis.featureApply')}
                </button>
              </p>
            )}
          </section>
        </CollapsibleSection>
      )}

      {parentTask !== undefined && (
        <>
          <p className={css.detailText} data-dsh-part="subtask-inherit">
            {t('detail.parent')}: <CardNumber task={parentTask} />{parentTask.title} · {t('new.subtaskInherit')}
          </p>
        </>
      )}

      {/* The kind of the card. A root card is a feature (it owns a list of
          tasks), a bug (a standalone card that follows the board's shared
          workflow), a research card (a standalone card whose result is an
          answer about the project) or an experiment card (a standalone card
          that tries a change out and throws it away); a card created under a
          feature is always a task, so the choice is not offered there. */}
      {/* The accepted feature plan: the card will be created as a task under
          the new feature, so the kind picker is replaced by this statement.
          Once a submit already created the feature, the plan cannot be
          cancelled — the card exists and the work card will nest under it. */}
      {featurePlan !== undefined && (
        <section className={css.field}>
          <span className={css.fieldLabel}>{t('new.type')}</span>
          <p className={css.fieldHint}>
            {featurePlan.createdId === undefined
              ? t('new.aiAnalysis.featurePlanned', { title: featurePlan.title })
              : t('new.aiAnalysis.featureCreated', { title: featurePlan.title })}
            {featurePlan.createdId === undefined && (
              <>
                {' '}
                <button
                  type="button"
                  className={css.ghostButton}
                  onClick={() => { setFeaturePlan(undefined); setCardType('feature') }}
                >
                  {t('new.aiAnalysis.featureCancel')}
                </button>
              </>
            )}
          </p>
        </section>
      )}
      {fixedType === undefined && featurePlan === undefined && (
        <section className={css.field} data-dsh-part="new-card-type">
          <span className={css.fieldLabel}>{t('new.type')}</span>
          <p className={css.fieldHint}>{t(parentTask === undefined ? 'new.typeHint' : 'new.childTypeHint')}</p>
          <div className={css.typeChoices} role="group" aria-label={t('new.type')}>
            {pickerTypes.map(option => (
              <button
                key={option}
                type="button"
                className={css.typeChoice}
                data-dsh-part="new-card-type-choice"
                data-type={option}
                aria-pressed={cardType === option}
                onClick={() => { chooseKind(option) }}
              >
                <span className={css.typeChoiceLabel}>{t(`type.${option}` as TasksFlowKey)}</span>
                <span className={css.typeChoiceHint}>
                  {t(typeHintKeyOfType(option) as TasksFlowKey)}
                </span>
              </button>
            ))}
          </div>
          {/* The proposal of the parse. It is offered, never applied: the
              operator names the kind of the card, and the parse only says
              which kind the note looked like. A kind named by hand is the
              answer — the proposal disappears with it. */}
          {parsedKind !== undefined && !kindChosenByHand && (
            <p className={css.fieldHint} data-dsh-part="new-card-type-proposal">
              {t('new.aiParseKindProposal', { kind: t(`type.${parsedKind}` as TasksFlowKey) })}
              {' '}
              <button
                type="button"
                className={css.ghostButton}
                data-dsh-part="new-card-type-proposal-apply"
                onClick={() => { chooseKind(parsedKind) }}
              >
                {t('new.aiParseKindApply')}
              </button>
            </p>
          )}
        </section>
      )}
      {/* The triage rank the card is born with. The picker sits outside the
          collapsible regions, so it is visible for every kind of card (a
          feature, a task under a feature, a bug) and a copy: ranking a card is
          a single step, not a second trip to the board afterwards. */}
      <label className={css.field} data-dsh-part="new-card-priority" ref={rankFieldRef}>
        <span className={css.fieldLabel}>{t('new.priority')}</span>
        <select
          className={css.select}
          value={priority}
          data-priority={priority === '' ? 'none' : priority}
          onChange={event => { setPriority(event.target.value as TaskPriority | '') }}
        >
          <option value="">{t('priority.none')}</option>
          {ALL_TASK_PRIORITIES.map(value => (
            <option key={value} value={value}>{t(PRIORITY_KEY[value])}</option>
          ))}
        </select>
        <span className={css.fieldHint}>{t('new.priorityHint')}</span>
      </label>

      {/* The skills every run of this card is told to load. The picker sits
          outside the collapsible regions, next to the triage rank, so the
          operator names the skills while the card is born instead of opening
          the new card afterwards and setting them in a second step. A feature
          is a container: it is not run on its own, so it names no skill. */}
      {hasRunPrompt && (
        <SkillPickerField
          skills={skillRoster}
          selected={skills}
          pending={pending}
          onChange={next => { setSkills([...next]) }}
        />
      )}

      <CollapsibleSection title={t('new.section.content')} defaultOpen>
        <TaskContentFields
          title={title}
          description={description}
          prompt={prompt}
          showPrompt={hasRunPrompt}
          expectedResult={expectedResult}
          reportResults={reportResults}
          expectedResultRequired={expectedResultMandatory}
          onTitleChange={value => { setTitle(value); setError(undefined) }}
          onDescriptionChange={setDescription}
          onPromptChange={setPrompt}
          onExpectedResultChange={value => { setExpectedResult(value); setError(undefined) }}
          onReportResultsChange={setReportResults}
        />
        {isDuplicate && (
          <label className={css.scheduleToggle}>
            <input
              type="checkbox"
              checked={archiveOriginal}
              onChange={event => { setArchiveOriginal(event.target.checked) }}
            />
            <span>{t('new.archiveOriginal')}</span>
          </label>
        )}
      </CollapsibleSection>

      <CollapsibleSection title={t('new.section.labels')} summary={labelsSummary}>
        <TaskTagFields
          tags={tags}
          knownTags={collectKnownTags(controller.getSnapshot().tasks)}
          inheritance={tagInheritance}
          onInheritanceChange={setTagInheritance}
          onChange={setTags}
        />
      </CollapsibleSection>

      <CollapsibleSection
        title={t('new.section.attachments')}
        summary={attachmentSummary}
        forceOpen={attachmentError !== undefined}
      >
        <AttachmentField
          selection={attachments}
          onChange={setAttachments}
          limits={controller.getSnapshot().host?.attachmentLimits}
          disabled={pending}
          onError={message => { setAttachmentError(message) }}
        />
        {attachmentError !== undefined && <p className={css.formError}>{attachmentError}</p>}
      </CollapsibleSection>

      <CollapsibleSection
        title={t('new.section.execution')}
        summary={executionSummary}
        // The project is the one field of this region a card cannot do without,
        // so the region stays open while the card has none: a folded picker must
        // not hide the reason the create is blocked.
        forceOpen={!projectChosen}
      >
        {/* A card under a feature has no project of its own: it works in the
            project of its feature, so the picker is not offered for it. */}
        {!workspaceInherited && (
          <label className={css.field}>
            <span className={css.fieldLabel}>{t('new.workspace')}</span>
            <select
              className={css.select}
              value={workspaceId}
              onChange={event => { setWorkspaceId(event.target.value) }}
            >
              <option value="">{t('new.workspacePick')}</option>
              {!workspaceKnown && <option value={workspaceId}>{workspaceId}{t('exec.mode.removed')}</option>}
              {options.workspaces.map(workspace => (
                <option key={workspace.workspaceId} value={workspace.workspaceId}>{workspace.title}</option>
              ))}
            </select>
            {!projectChosen && <p className={css.fieldHint}>{t('new.workspaceRequired')}</p>}
          </label>
        )}
        {/* A card under a card is given no picker — its project is the one its
            lineage names — so when that lineage names none the reason has to be
            said here, where the region is open to show it. */}
        {workspaceInherited && !projectChosen && (
          <p className={css.fieldHint}>{t('new.workspaceParentMissing')}</p>
        )}

        <label className={css.field}>
          <span className={css.fieldLabel}>{t('new.agentPreset')}</span>
          <select
            className={css.select}
            value={mode}
            onChange={event => { setMode(event.target.value) }}
          >
            <option value="">{inheritLabel}</option>
            {!modeKnown && <option value={mode}>{mode}{t('exec.mode.removed')}</option>}
            {presetRows.builtin.length > 0 && (
              <optgroup label={t('exec.mode.builtinGroup')}>
                {presetRows.builtin.map(row => (
                  <option key={row.id} value={row.id} disabled={row.disabled}>{row.label}</option>
                ))}
              </optgroup>
            )}
            {presetRows.custom.length > 0 && (
              <optgroup label={t('exec.mode.customGroup')}>
                {presetRows.custom.map(row => (
                  <option key={row.id} value={row.id} disabled={row.disabled}>{row.label}</option>
                ))}
              </optgroup>
            )}
          </select>
        </label>

        <label className={css.field}>
          <span className={css.fieldLabel}>{t('new.permission')}</span>
          <select
            className={css.select}
            value={permission}
            onChange={event => { setPermission(event.target.value); setPermissionByHand(true) }}
          >
            <option value="">{inheritedPermission === undefined
              ? t('exec.permission.default')
              : t('exec.permission.inheritParent', { permission: t(`exec.permission.${inheritedPermission}` as TasksFlowKey) })}</option>
            {TASK_PERMISSIONS.map(id => (
              <option key={id} value={id}>{t(`exec.permission.${id}` as TasksFlowKey)}</option>
            ))}
          </select>
        </label>

        <label className={css.field}>
          <span className={css.fieldLabel}>{t('new.model')}</span>
          <select
            className={css.select}
            value={model}
            onChange={event => {
              // The effort belongs to the model: switching to a model that
              // cannot honor the picked level drops it instead of carrying it.
              const next = event.target.value
              setModel(next)
              setReasoningEffort(current => reconcileReasoningEffort(models, next, current))
            }}
          >
            <option value="">{t('exec.model.default')}</option>
            {!modelKnown && <option value={model}>{model}{t('exec.model.unknown')}</option>}
            {models.map(item => (
              <option key={item.id} value={item.id}>{modelDisplayLabel(item)}</option>
            ))}
          </select>
        </label>

        <ReasoningEffortField
          models={models}
          modelId={model}
          value={reasoningEffort}
          pending={pending}
          onChange={setReasoningEffort}
        />
      </CollapsibleSection>

      <CollapsibleSection
        title={t('new.section.run')}
        summary={runSummary}
        defaultOpen={initialTask?.integrations !== undefined && Object.keys(initialTask.integrations).length > 0 && composeSeat !== null && composeSeat !== undefined}
        forceOpen={composeError !== undefined}
        keepMounted={composeSeat !== null && composeSeat !== undefined}
      >
        <label className={css.scheduleToggle}>
          <input
            type="checkbox"
            checked={reuseSession}
            onChange={event => { setReuseSession(event.target.checked) }}
          />
          <span>{t('exec.reuseSession')}</span>
        </label>
        <p className={css.detailText}>{t('exec.reuseSessionHint')}</p>
        {/* A provider's own create-time configuration belongs in the region
            that decides how this card runs, so its rows read after the run
            switches instead of opening a region of the board's own. A page
            whose providers register nothing renders nothing extra, and one
            provider that throws while rendering is isolated here rather than
            taking the dialog's other fields with it. */}
        {composeSeat !== null && composeSeat !== undefined && (
          <TasksFlowSeatBoundary>{composeSeat}</TasksFlowSeatBoundary>
        )}
      </CollapsibleSection>

      <CollapsibleSection
        title={t('new.section.handover')}
        summary={handoverSummary}
        forceOpen={freezeError !== undefined}
      >
        <label className={css.field}>
          <span className={css.fieldLabel}>{t('new.freeze')}</span>
          <ExpandableTextarea
            className={css.input}
            rows={3}
            value={freezeText}
            placeholder={t('new.freezePlaceholder')}
            spellCheck={false}
            onChange={event => { setFreezeText(event.target.value); setFreezeError(undefined) }}
          />
        </label>
        {freezeError !== undefined && <p className={css.formError}>{freezeError}</p>}

        <label className={css.field}>
          <span className={css.fieldLabel}>{t('new.handover')}</span>
          <ExpandableTextarea
            className={css.input}
            rows={3}
            value={handoverText}
            placeholder={t('new.handoverPlaceholder')}
            spellCheck={false}
            onChange={event => { setHandoverText(event.target.value) }}
          />
        </label>
      </CollapsibleSection>

      <CollapsibleSection
        title={t('new.section.schedule')}
        summary={scheduleSummary}
        forceOpen={scheduleError !== undefined}
      >
        <label className={css.scheduleToggle}>
          <input
            type="checkbox"
            checked={scheduleEnabled}
            onChange={event => {
              setScheduleEnabled(event.target.checked)
              if (!event.target.checked) setScheduleError(undefined)
            }}
          />
          <span>{t('detail.schedule.enable')}</span>
        </label>
        {scheduleEnabled && (
          <>
            <label className={css.scheduleZone}>
              <span>{t('detail.schedule.mode')}</span>
              <select
                className={css.schedulePreset}
                value={scheduleMode}
                aria-label={t('detail.schedule.mode')}
                onChange={event => { setScheduleMode(event.target.value as ScheduleMode); setScheduleError(undefined) }}
              >
                <option value="cron">{t('detail.schedule.mode.cron')}</option>
                <option value="once">{t('detail.schedule.mode.once')}</option>
              </select>
            </label>
            {scheduleMode === 'once' ? (
              <label className={css.scheduleZone}>
                <span>{t('detail.schedule.at')}</span>
                <input
                  className={css.input}
                  type="datetime-local"
                  value={scheduleAt}
                  aria-label={t('detail.schedule.at')}
                  title={t('detail.schedule.atHint')}
                  onChange={event => { setScheduleAt(event.target.value); setScheduleError(undefined) }}
                />
              </label>
            ) : (
              <>
            <div className={css.scheduleRow}>
              <input
                className={`${css.input} ${css.scheduleInput}${scheduleError !== undefined ? ` ${css.scheduleInputInvalid}` : ''}`}
                value={scheduleCron}
                placeholder="0 9 * * *"
                spellCheck={false}
                aria-label={t('detail.schedule.cron')}
                onChange={event => { setScheduleCron(event.target.value); setScheduleError(undefined) }}
              />
              <select
                className={css.schedulePreset}
                value=""
                aria-label={t('detail.schedule.presets')}
                onChange={event => {
                  if (event.target.value === '') return
                  setScheduleCron(event.target.value)
                  setScheduleError(undefined)
                }}
              >
                <option value="">{t('detail.schedule.presets')}…</option>
                {SCHEDULE_PRESETS.map(preset => (
                  <option key={preset.cron} value={preset.cron}>{t(preset.label)}</option>
                ))}
              </select>
            </div>
                <label className={css.scheduleZone}>
                  <span>{t('detail.schedule.maxRuns')}</span>
                  <select
                    className={css.schedulePreset}
                    value={scheduleMaxRunsChoice}
                    aria-label={t('detail.schedule.maxRuns')}
                    onChange={event => {
                      setScheduleMaxRunsChoice(event.target.value)
                      setScheduleError(undefined)
                      if (event.target.value === 'custom') {
                        setScheduleMaxRunsText(initialTask?.schedule?.maxRuns === undefined ? '' : String(initialTask.schedule.maxRuns))
                      }
                    }}
                  >
                    <option value="unlimited">{t('detail.schedule.maxRunsUnlimited')}</option>
                    <option value="1">{t('detail.schedule.maxRunsValue', { count: '1' })}</option>
                    <option value="2">{t('detail.schedule.maxRunsValue', { count: '2' })}</option>
                    <option value="custom">{t('detail.schedule.maxRunsCustom')}</option>
                  </select>
                </label>
                {scheduleMaxRunsChoice === 'custom' && (
                  <label className={css.scheduleZone}>
                    <span>{t('detail.schedule.maxRuns')}</span>
                    <input
                      className={css.input}
                      type="number"
                      min={1}
                      step={1}
                      value={scheduleMaxRunsText}
                      aria-label={t('detail.schedule.maxRuns')}
                      onChange={event => { setScheduleMaxRunsText(event.target.value); setScheduleError(undefined) }}
                    />
                  </label>
                )}
              </>
            )}
            {scheduleError !== undefined && <p className={css.formError}>{scheduleError}</p>}
            <label className={css.scheduleZone}>
              <span>{t('detail.schedule.timeZone')}</span>
              <select
                className={css.schedulePreset}
                value={scheduleZone}
                aria-label={t('detail.schedule.timeZone')}
                title={scheduleMode === 'once' ? t('detail.schedule.zoneOnceHint') : t('detail.schedule.timeZoneHint')}
                onChange={event => { setScheduleZone(event.target.value); setScheduleError(undefined) }}
              >
                {zoneChoices(hostTimeZone, initialTask?.schedule?.timeZone).map(choice => (
                  <option key={choice.id === '' ? '__host' : choice.id} value={choice.id}>{choice.label}</option>
                ))}
              </select>
            </label>
            {scheduleError === undefined && scheduleNextRun !== undefined && (
              <p className={css.scheduleMeta}>
                {t('detail.schedule.nextRun')}{' '}
                {nextRunLabel(scheduleNextRun, scheduleTimeZone, formatHostTimestamp, Date.now())}
              </p>
            )}
          </>
        )}
      </CollapsibleSection>
    </ModalShell>
  )
}
