/**
 * Task detail: the full view of one task — content, prompt, execution
 * history — and the only place execution can be triggered. Also offers
 * delete (with confirmation), manual status moves, and a jump to the
 * execution's session transcript.
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { BoardController, ControllerSnapshot } from '../../core/controller.ts'
import type { TasksFlowExtensionActionRequest, TasksFlowExtensionDispatch } from '../../core/extension.ts'
import { useTasksFlowSeats } from '../seats.tsx'
import { isValidCron } from '../../core/schedule.ts'
import { ALL_TASK_PRIORITIES, MANUAL_STATUSES, TASK_PERMISSIONS, canMoveTask, hasOpenExecution, tagTone, DEFAULT_GATE_MODE, type GateMode, type ScheduleMode, type TaskPermission, type TaskPriority, type TaskRecord, type TaskStatus } from '../../core/tasks.ts'
import { canEditTaskContent } from '../../core/use-cases/task-update.ts'
import { requiresPermissionConfirmation } from '../../core/handover.ts'
import { DEFAULT_SUBTASK_DEPTH, directSubtasks, taskDepth } from '../../core/subtask.ts'
import { canOwnChildren, carriesRunPrompt, featureCardOf, taskTypeOf } from '../../core/task-type.ts'
import { relatedCardsOf } from '../../core/related.ts'
import type { FeatureSpendReport, SpendKinds } from '../../core/feature-spend.ts'
import { durationParts, type DurationUnit } from '../../core/duration-format.ts'
import { formatTokenCount } from '../../core/token-format.ts'
import { t, type TasksFlowKey } from '../locales.ts'
import { attachmentImageUrl } from '../host-api.ts'
import { formatAttachmentBytes } from './AttachmentField.tsx'
import { CardNumber } from './CardNumber.tsx'
import { cardNumberTitle } from './card-view.ts'
import { SCHEDULE_PRESETS } from '../schedule-presets.ts'
import { budgetLabel, defaultZonedInputValue, endedLabel, nextRunLabel, parseZonedInput, runCapOption, skippedLabel, zonedInputValue, zoneChoices } from '../schedule-zone.ts'
import css from '../board.module.css'
import { ConfirmDialog } from './ConfirmDialog.tsx'
import { CreateBugButton } from './CreateBugControl.tsx'
import { EditTaskModal, EditTagsModal } from './EditTaskModal.tsx'
import { FoldSection } from './FoldSection.tsx'
import { IconClose, IconDots, IconPlus } from './icons.tsx'
import { LinkRelatedModal } from './LinkRelatedModal.tsx'
import { LinkSubtaskModal } from './LinkSubtaskModal.tsx'
import { NewTaskModal } from './NewTaskModal.tsx'
import { useDialog, usePresence, type OverlayPhase } from './overlay.tsx'
import { inheritPresetLabel, presetLabel } from './preset-label.ts'
import { ReasoningEffortField } from './ReasoningEffortField.tsx'
import { RunResultsSection } from './RunResults.tsx'
import { modelDisplayLabel, reconcileReasoningEffort } from './model-options.ts'
import { formatHostTimestamp, formatTime } from './TaskCard.tsx'
import { STATUS_KEY } from './status-key.ts'
import { PRIORITY_KEY } from './priority-key.ts'
import { groupSubtasks, isSubtaskGroupFolded, readSubtaskGroupFolds, subtaskCompletionTime, subtaskGroupFoldKey, writeSubtaskGroupFolds, type SubtaskGroupFolds } from './subtask-groups.ts'
import { TaskHint, descriptionHintText, useTaskHint } from './task-hint.tsx'
import { ClampedMarkdown } from './ClampedMarkdown.tsx'
import { EXECUTION_RESULT_KEY, ExecutionLog } from './ExecutionLog.tsx'

/** One choice of a compact action menu. */
interface ActionMenuItem {
  /** Stable identity of the choice (the status id, or an action name). */
  key: string
  label: string
  disabled: boolean
  title?: string
  /** Priority name: paints the choice's own color dot in front of the label. */
  swatch?: TaskPriority
  /** Whether this choice is the value currently in effect (menu check mark). */
  selected?: boolean
  onSelect: () => void
}

/**
 * A compact action menu: one trigger on the panel's control track, the choices
 * only while it is open, Escape or an outside press to close, and focus back on
 * the trigger afterwards. The panel's dialog owns Escape on `document` in the
 * capture phase, so the menu answers from the window leg of the same event —
 * otherwise the press would close the whole detail view under the menu.
 *
 * The trigger is a text button by default and an icon-only button when the
 * caller passes a glyph: a row that carries a run button next to it needs a
 * menu that costs a single square of the row, and the label then names the
 * menu for assistive technology instead of painting on the surface.
 */
function ActionMenu({ label, items, disabled, icon, trigger, triggerClassName, triggerDataPriority }: {
  label: string
  items: readonly ActionMenuItem[]
  disabled: boolean
  /** Glyph of an icon-only trigger; absent paints the text label. */
  icon?: ReactNode
  /** Custom trigger face painted instead of the text label (the label still names the menu). */
  trigger?: ReactNode
  /** Class for a custom trigger; without it the trigger wears the ghost button. */
  triggerClassName?: string
  /** Optional data-priority attribute on a custom trigger (the caption pill's rank). */
  triggerDataPriority?: string
}) {
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement | null>(null)
  const triggerRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const menuId = useId()

  /** Close the menu; a keyboard user gets the trigger back instead of the document body. */
  const close = useCallback((restoreFocus: boolean): void => {
    setOpen(false)
    if (restoreFocus) triggerRef.current?.focus()
  }, [])

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
      triggerRef.current?.focus()
    }
    const onPointerDown = (event: Event): void => {
      const root = rootRef.current
      if (root !== null && event.target instanceof Node && root.contains(event.target)) return
      setOpen(false)
    }
    window.addEventListener('keydown', onKeyDown, true)
    document.addEventListener('mousedown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      document.removeEventListener('mousedown', onPointerDown, true)
    }
  }, [open])

  // Focus lands on the first usable choice, so the menu is usable without a
  // mouse and Tab never has to walk the panel behind it.
  useEffect(() => {
    if (!open) return
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]),[role="menuitemradio"]:not([disabled])')?.focus()
  }, [open])

  return (
    <div className={css.menuRoot} ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className={icon !== undefined ? css.iconButton : trigger !== undefined ? (triggerClassName ?? css.ghostButton) : css.ghostButton}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={icon !== undefined || trigger !== undefined ? label : undefined}
        title={icon !== undefined || trigger !== undefined ? label : undefined}
        data-priority={triggerDataPriority}
        disabled={disabled}
        onClick={() => { setOpen(!open) }}
      >
        {trigger ?? (icon ?? label)}
        {icon === undefined && trigger === undefined && <span className={css.menuChevron} data-open={open} aria-hidden="true" />}
      </button>
      {open && (
        <div ref={menuRef} id={menuId} className={css.menuPanel} role="menu" aria-label={label}>
          {items.map(item => (
            <button
              key={item.key}
              type="button"
              // A menu whose items are values of one parameter is a radio group:
              // the item in effect is marked, the rest stay plain commands.
              role={item.selected === undefined ? 'menuitem' : 'menuitemradio'}
              aria-checked={item.selected === true || undefined}
              className={css.menuItem}
              data-selected={item.selected === true || undefined}
              disabled={item.disabled}
              title={item.title}
              onClick={() => { close(true); item.onSelect() }}
            >
              {item.swatch === undefined ? null : <span className={css.menuSwatch} data-priority={item.swatch} aria-hidden="true" />}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * The one-line echo of the closed defaults block: the targets a feature pins.
 * A feature that pins nothing says so in one line instead of listing blanks.
 * @param task - the feature whose pins are echoed.
 * @param options - the execution-target rosters the pickers draw from.
 * @returns the summary line the closed fold row carries.
 */
function defaultsSummary(task: TaskRecord, options: ControllerSnapshot['executionOptions']): string {
  const parts: string[] = []
  const workspaceId = task.workspaceId ?? ''
  if (workspaceId !== '') {
    const workspace = options.workspaces.find(item => item.workspaceId === workspaceId)
    parts.push(workspace?.title ?? workspaceId)
  }
  const mode = task.mode ?? ''
  if (mode !== '') {
    const preset = options.presets.find(item => item.id === mode)
    parts.push(preset === undefined ? mode : presetLabel(preset))
  }
  const model = task.model ?? ''
  if (model !== '') {
    const row = (options.models ?? []).find(item => item.id === model)
    parts.push(row === undefined ? model : modelDisplayLabel(row))
  }
  return parts.length === 0 ? t('detail.defaults.summary.none') : parts.join(' · ')
}

/** The execution-target editor: workspace / mode / permission pickers. */
function ExecutionSettingsSection({ controller, task, pending, executionOptions }: {
  controller: BoardController
  task: TaskRecord
  pending: boolean
  /** Picker option sets, owned by the detail overlay's snapshot. */
  executionOptions: ControllerSnapshot['executionOptions']
}) {
  const options = executionOptions
  const models = options.models ?? []
  const workspaceId = task.workspaceId ?? ''
  const mode = task.mode ?? ''
  const permission = task.permission ?? ''
  const model = task.model ?? ''
  const reasoningEffort = task.reasoningEffort ?? ''
  // A pinned target may disappear from the runtime (workspace deleted,
  // preset removed); keep it selectable as a stale row instead of silently
  // dropping it, so the user sees exactly what the task will ask for.
  const workspaceKnown = workspaceId === '' || options.workspaces.some(item => item.workspaceId === workspaceId)
  const modeKnown = mode === '' || options.presets.some(item => item.id === mode)
  const modelKnown = model === '' || models.some(item => item.id === model)
  // One line for the closed fold: which switches are on.
  const advancedOn: string[] = []
  if (task.reuseSession === true) advancedOn.push(t('detail.settings.summary.reuseSession'))
  const advancedSummary = advancedOn.length === 0 ? t('detail.settings.summary.none') : advancedOn.join(' · ')
  // The report request is card content (it says what the run is asked to write
  // down), so it follows the content gate: a card with an open run cannot
  // change it, and an archived card has no settings block at all.
  const contentLocked = !canEditTaskContent(task)
  return (
    <section className={css.detailSection}>
      <h4>{t('detail.executionSettings')}</h4>
      <p className={css.detailText} title={t('exec.hint')}>{t('exec.hint.short')}</p>
      <label className={css.field}>
        <span className={css.fieldLabel}>{t('new.workspace')}</span>
        <select
          className={css.select}
          value={workspaceId}
          disabled={pending}
          onChange={event => { controller.updateTask(task.id, { workspaceId: event.target.value }) }}
        >
          <option value="">{t('exec.workspace.recent')}</option>
          {!workspaceKnown && <option value={workspaceId}>{workspaceId}{t('exec.mode.removed')}</option>}
          {options.workspaces.map(workspace => (
            <option key={workspace.workspaceId} value={workspace.workspaceId}>{workspace.title}</option>
          ))}
        </select>
      </label>
      <label className={css.field}>
        <span className={css.fieldLabel}>{t('new.agentPreset')}</span>
        <select
          className={css.select}
          value={mode}
          disabled={pending}
          onChange={event => { controller.updateTask(task.id, { mode: event.target.value }) }}
        >
          <option value="">{inheritPresetLabel(options.presets)}</option>
          {!modeKnown && <option value={mode}>{mode}{t('exec.mode.removed')}</option>}
          {options.presets.map(preset => (
            <option key={preset.id} value={preset.id} disabled={preset.broken !== undefined}>
              {presetLabel(preset)}
              {preset.isDefault ? t('exec.mode.defaultSuffix') : ''}
              {preset.broken !== undefined ? t('exec.mode.brokenSuffix') : ''}
            </option>
          ))}
        </select>
      </label>
      <label className={css.field}>
        <span className={css.fieldLabel}>{t('new.permission')}</span>
        <select
          className={css.select}
          value={permission}
          disabled={pending}
          onChange={event => { controller.updateTask(task.id, { permission: event.target.value === '' ? undefined : event.target.value as TaskPermission }) }}
        >
          <option value="">{t('exec.permission.default')}</option>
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
          disabled={pending}
          onChange={event => {
            // The effort is part of this pin: switching to a model that cannot
            // honor the stored level clears it in the same action instead of
            // leaving a value the next run would have to reject. The empty
            // string carries a clear across the JSON transport, where an
            // `undefined` value would lose the key entirely; the ledger
            // normalizes blank targets back to "pinned nothing".
            const next = event.target.value
            const effort = reconcileReasoningEffort(models, next, reasoningEffort)
            controller.updateTask(task.id, {
              model: next,
              ...(effort === reasoningEffort ? {} : { reasoningEffort: effort }),
            })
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
        onChange={effort => { controller.updateTask(task.id, { reasoningEffort: effort }) }}
      />
      {/* The report request rides with the launch parameters: it says what the
          run of this card is asked to write down, so it belongs to the same
          block as the workspace, preset and model the run uses. The full
          explanation rides the tooltip, the way the other long hints of this
          column do; only one line is on the surface. */}
      <label className={css.scheduleToggle} title={t('new.reportResultsHint')}>
        <input
          type="checkbox"
          checked={task.reportResults === true}
          disabled={pending || contentLocked}
          onChange={event => { controller.updateTask(task.id, { reportResults: event.target.checked }) }}
        />
        <span>{t('new.reportResults')}</span>
      </label>
      <p className={css.detailMeta}>{t('new.reportResultsHintShort')}</p>
      {contentLocked && <p className={css.detailMeta}>{t('detail.reportResultsLocked')}</p>}
      {/* The two workflow gates. The card says which stage its work waits for
          after the run, and who takes that stage: the board itself (auto) or
          the operator by hand (manual). They are card settings rather than
          card content — they say what happens AFTER a run, not what the run
          is asked to do — so they stay editable while a run is open. */}
      <div className={css.gateBlock} data-dsh-part="card-gates">
        <span className={css.gateTitle}>{t('detail.gates.title')}</span>
        <div className={css.gateRow}>
          <label className={css.scheduleToggle} title={t('detail.gates.needTestHint')}>
            <input
              type="checkbox"
              checked={task.needTest === true}
              disabled={pending}
              onChange={event => { controller.updateTask(task.id, { needTest: event.target.checked }) }}
            />
            <span>{t('detail.gates.needTest')}</span>
          </label>
          <select
            className={css.schedulePreset}
            value={task.needTestMode ?? DEFAULT_GATE_MODE}
            disabled={pending}
            aria-label={t('detail.gates.needTestMode')}
            onChange={event => { controller.updateTask(task.id, { needTestMode: event.target.value as GateMode }) }}
          >
            <option value="auto">{t('detail.gates.mode.auto')}</option>
            <option value="manual">{t('detail.gates.mode.manual')}</option>
          </select>
        </div>
        <div className={css.gateRow}>
          <label className={css.scheduleToggle} title={t('detail.gates.needReviewHint')}>
            <input
              type="checkbox"
              checked={task.needReview === true}
              disabled={pending}
              onChange={event => { controller.updateTask(task.id, { needReview: event.target.checked }) }}
            />
            <span>{t('detail.gates.needReview')}</span>
          </label>
          <select
            className={css.schedulePreset}
            value={task.needReviewMode ?? DEFAULT_GATE_MODE}
            disabled={pending}
            aria-label={t('detail.gates.needReviewMode')}
            onChange={event => { controller.updateTask(task.id, { needReviewMode: event.target.value as GateMode }) }}
          >
            <option value="auto">{t('detail.gates.mode.auto')}</option>
            <option value="manual">{t('detail.gates.mode.manual')}</option>
          </select>
        </div>
        <p className={css.detailMeta}>{t('detail.gates.hintShort')}</p>
      </div>
      <FoldSection title={t('detail.settings.run')} summary={advancedSummary}>
        <label className={css.scheduleToggle} title={t('exec.reuseSessionHint')}>
          <input
            type="checkbox"
            checked={task.reuseSession === true}
            disabled={pending}
            onChange={event => { controller.updateTask(task.id, { reuseSession: event.target.checked }) }}
          />
          <span>{t('exec.reuseSession')}</span>
        </label>
        <p className={css.detailMeta}>{t('exec.reuseSessionHint.short')}</p>
      </FoldSection>
    </section>
  )
}

/**
 * The scheduled-runs editor. A one-shot has one planned instant; a recurring
 * rule has a cron expression, an optional run cap, and a zone. The editor
 * shows the rule's own state (next target, run counter, stop/skip record) and
 * can cancel a future plan.
 */
function ScheduleSection({ controller, task, pending }: { controller: BoardController; task: TaskRecord; pending: boolean }) {
  const schedule = task.schedule
  const hostTimeZone = controller.getSnapshot().host?.scheduler.timeZone
  // The rule's own zone; '' means "follow the Host zone" (no stored zone).
  const [zone, setZone] = useState<string>(schedule?.timeZone ?? '')
  const [mode, setMode] = useState<ScheduleMode>(schedule?.mode ?? 'cron')
  const [cron, setCron] = useState(schedule?.cron ?? '0 9 * * *')
  const [atText, setAtText] = useState<string>(() => schedule?.at === undefined
    ? defaultZonedInputValue(Date.now(), schedule?.timeZone ?? hostTimeZone)
    : zonedInputValue(schedule.at, schedule?.timeZone ?? hostTimeZone))
  const [maxRunsChoice, setMaxRunsChoice] = useState<string>(() => runCapOption(schedule?.maxRuns))
  const [maxRunsText, setMaxRunsText] = useState<string>(schedule?.maxRuns === undefined ? '' : String(schedule.maxRuns))
  const [enabled, setEnabled] = useState(schedule?.enabled ?? false)
  const [nextRunAt, setNextRunAt] = useState<number | undefined>(schedule?.nextRunAt)
  const [lastTriggeredAt, setLastTriggeredAt] = useState<number | undefined>(schedule?.lastTriggeredAt)
  const [error, setError] = useState<string | undefined>(undefined)
  // One clock reading per render pass, so the absolute and relative halves of
  // the label always describe the same instant.
  const now = Date.now()

  // Keep the editor in sync when the task record changes underneath (the
  // schedule rolls forward as runs trigger, ends at its budget, or is edited
  // elsewhere).
  useEffect(() => {
    setMode(schedule?.mode ?? 'cron')
    setCron(schedule?.cron ?? '0 9 * * *')
    setZone(schedule?.timeZone ?? '')
    setAtText(schedule?.at === undefined
      ? defaultZonedInputValue(Date.now(), schedule?.timeZone ?? hostTimeZone)
      : zonedInputValue(schedule.at, schedule?.timeZone ?? hostTimeZone))
    setMaxRunsChoice(runCapOption(schedule?.maxRuns))
    setMaxRunsText(schedule?.maxRuns === undefined ? '' : String(schedule.maxRuns))
    setEnabled(schedule?.enabled ?? false)
    setNextRunAt(schedule?.nextRunAt)
    setLastTriggeredAt(schedule?.lastTriggeredAt)
    setError(undefined)
  }, [task.id, hostTimeZone, schedule?.mode, schedule?.enabled, schedule?.cron, schedule?.at, schedule?.timeZone, schedule?.nextRunAt, schedule?.lastTriggeredAt, schedule?.maxRuns])

  /** Validate + persist the current cron text (Enter or blur). */
  const saveCron = (value: string): void => {
    const trimmed = value.trim()
    setCron(trimmed)
    if (trimmed === '' || !isValidCron(trimmed)) {
      setError(t('detail.schedule.invalid'))
      return
    }
    setError(undefined)
    controller.setSchedule(task.id, { mode: 'cron', cron: trimmed })
  }

  /** Validate + persist the one-shot's planned instant. */
  const saveAt = (value: string): void => {
    setAtText(value)
    const at = parseZonedInput(value, effectiveZone)
    if (at === undefined || at <= now) {
      setError(t('detail.schedule.atInvalid'))
      return
    }
    setError(undefined)
    controller.setSchedule(task.id, { mode: 'once', at })
  }

  /** Switch the kind of plan, persisting a usable target for the new kind. */
  const changeMode = (next: ScheduleMode): void => {
    if (next === 'once') {
      const at = parseZonedInput(atText, effectiveZone)
      if (at === undefined || at <= now) {
        setError(t('detail.schedule.atInvalid'))
        return
      }
      setMode('once')
      setError(undefined)
      controller.setSchedule(task.id, { mode: 'once', at })
      return
    }
    const trimmed = cron.trim()
    if (trimmed === '' || !isValidCron(trimmed)) {
      setError(t('detail.schedule.invalid'))
      return
    }
    setMode('cron')
    setError(undefined)
    controller.setSchedule(task.id, { mode: 'cron', cron: trimmed })
  }

  /**
   * Change the rule's zone. `''` clears the stored zone, which is how a user
   * returns a rule to following the Host zone. A one-shot's instant is
   * absolute, so only its rendered wall clock follows the new zone; a cron
   * rule's wall clock itself moves with the zone.
   */
  const changeZone = (value: string): void => {
    setZone(value)
    setError(undefined)
    if (mode === 'once' && schedule?.at !== undefined) {
      setAtText(zonedInputValue(schedule.at, value === '' ? hostTimeZone : value))
      controller.setSchedule(task.id, { mode: 'once', timeZone: value === '' ? null : value })
      return
    }
    controller.setSchedule(task.id, { timeZone: value === '' ? null : value })
  }

  /** Change the recurring rule's run cap (unlimited, a preset, or a custom value). */
  const applyMaxRuns = (choice: string): void => {
    setMaxRunsChoice(choice)
    setError(undefined)
    if (choice === 'unlimited') {
      controller.setSchedule(task.id, { maxRuns: null })
      return
    }
    if (choice === 'custom') {
      setMaxRunsText(schedule?.maxRuns === undefined ? '' : String(schedule.maxRuns))
      return
    }
    controller.setSchedule(task.id, { maxRuns: Number(choice) })
  }

  /** Persist a custom run cap; a non-positive or fractional value is refused. */
  const saveCustomMaxRuns = (value: string): void => {
    setMaxRunsText(value)
    const parsed = Number(value.trim())
    if (value.trim() === '' || !Number.isInteger(parsed) || parsed < 1) {
      setError(t('detail.schedule.maxRunsInvalid'))
      return
    }
    setError(undefined)
    controller.setSchedule(task.id, { maxRuns: parsed })
  }

  /** Arm/disarm the schedule (arming first persists the edited plan). */
  const toggleEnabled = (next: boolean): void => {
    if (next && mode === 'once') {
      const at = parseZonedInput(atText, effectiveZone)
      if (at === undefined || at <= now) {
        setError(t('detail.schedule.atInvalid'))
        return
      }
      setError(undefined)
      const submitted = controller.setSchedule(task.id, { mode: 'once', at, enabled: true })
      if (submitted && !controller.isHostBacked()) setEnabled(true)
      return
    }
    const trimmed = cron.trim()
    if (next && (trimmed === '' || !isValidCron(trimmed))) {
      setError(t('detail.schedule.invalid'))
      return
    }
    setError(undefined)
    const submitted = controller.setSchedule(task.id, {
      enabled: next,
      ...(next && trimmed !== schedule?.cron ? { cron: trimmed } : {}),
    })
    if (submitted && !controller.isHostBacked()) setEnabled(next)
  }

  /** Drop every future trigger without touching the card's execution history. */
  const cancelSchedule = (): void => {
    setError(undefined)
    const submitted = controller.setSchedule(task.id, { enabled: false })
    if (submitted && !controller.isHostBacked()) setEnabled(false)
  }

  const applyPreset = (preset: string): void => {
    if (preset === '') return
    setCron(preset)
    setMode('cron')
    setError(undefined)
    controller.setSchedule(task.id, { mode: 'cron', cron: preset })
  }

  // The zone the rule's wall clock is actually read in: its own when set,
  // otherwise the Host zone. The preview must use the same one the Host will.
  const effectiveZone = zone === '' ? hostTimeZone : zone
  const nextLabel = !enabled || nextRunAt === undefined
    ? t('detail.schedule.notScheduled')
    : nextRunAt <= now
      ? t('detail.schedule.dueSoon')
      : nextRunLabel(nextRunAt, effectiveZone, formatHostTimestamp, now)
  const lastLabel = lastTriggeredAt === undefined ? '—' : formatHostTimestamp(lastTriggeredAt, effectiveZone)
  // The rule's own stored zone rides the list even when this runtime's
  // inventory does not carry it, so opening the editor cannot rewrite it.
  const zones = zoneChoices(hostTimeZone, schedule?.timeZone)
  // The ledger's own view of the budget and stop record: derived here rather
  // than tracked in local state, so the display cannot drift from the Host.
  const budget = schedule === undefined ? undefined : budgetLabel(schedule)
  const ended = schedule === undefined ? undefined : endedLabel(schedule)
  const skipped = schedule === undefined ? undefined : skippedLabel(schedule)
  // One line for the closed fold: whether the rule is armed, what it will do,
  // and when — or, when it already finished or was skipped, the ledger's own
  // reason. The editor itself is unchanged inside the fold.
  const plannedAt = mode === 'once' ? parseZonedInput(atText, effectiveZone) : undefined
  const planLabel = mode === 'once'
    ? t('detail.schedule.summary.planOnce', { time: plannedAt === undefined ? '—' : formatHostTimestamp(plannedAt, effectiveZone) })
    : t('detail.schedule.summary.planCron', { cron: cron.trim() === '' ? '—' : cron.trim() })
  // The row itself carries only the next instant; the rule that produced it is
  // the fold's tooltip, so a narrow panel clips the row without losing the rule.
  const scheduleHint = enabled && ended === undefined
    ? t('detail.schedule.summary.onFull', { plan: planLabel, next: nextLabel })
    : undefined
  const scheduleSummary = ended !== undefined
    ? t('detail.schedule.ended', { reason: ended })
    : enabled
      ? t('detail.schedule.summary.on', { next: nextLabel })
      : skipped !== undefined
        ? t('detail.schedule.skipped', { reason: skipped })
        : t('detail.schedule.summary.off')

  return (
    <FoldSection title={t('detail.schedule')} summary={scheduleSummary} hint={scheduleHint}>
      <label className={css.scheduleToggle}>
        <input
          type="checkbox"
          checked={enabled}
          disabled={pending}
          onChange={event => { toggleEnabled(event.target.checked) }}
        />
        <span>{t('detail.schedule.enable')}</span>
      </label>
      <label className={css.scheduleZone}>
        <span>{t('detail.schedule.mode')}</span>
        <select
          className={css.schedulePreset}
          value={mode}
          disabled={pending}
          aria-label={t('detail.schedule.mode')}
          onChange={event => { changeMode(event.target.value as ScheduleMode) }}
        >
          <option value="cron">{t('detail.schedule.mode.cron')}</option>
          <option value="once">{t('detail.schedule.mode.once')}</option>
        </select>
      </label>
      {mode === 'once' ? (
        <label className={css.scheduleZone}>
          <span>{t('detail.schedule.at')}</span>
          <input
            className={css.input}
            type="datetime-local"
            value={atText}
            disabled={pending}
            aria-label={t('detail.schedule.at')}
            title={t('detail.schedule.atHint')}
            onChange={event => { setAtText(event.target.value); setError(undefined) }}
            onBlur={() => { saveAt(atText) }}
          />
        </label>
      ) : (
        <>
      <div className={css.scheduleRow}>
        <input
          className={`${css.input} ${css.scheduleInput}${error !== undefined ? ` ${css.scheduleInputInvalid}` : ''}`}
          value={cron}
          disabled={pending}
          placeholder="0 9 * * *"
          spellCheck={false}
          aria-label={t('detail.schedule.cron')}
          onChange={event => { setCron(event.target.value); setError(undefined) }}
          onBlur={() => { saveCron(cron) }}
          onKeyDown={event => { if (event.key === 'Enter') saveCron(cron) }}
        />
        <select
          className={css.schedulePreset}
          value=""
          disabled={pending}
          aria-label={t('detail.schedule.presets')}
          onChange={event => { applyPreset(event.target.value) }}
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
              value={maxRunsChoice}
              disabled={pending}
              aria-label={t('detail.schedule.maxRuns')}
              onChange={event => { applyMaxRuns(event.target.value) }}
            >
              <option value="unlimited">{t('detail.schedule.maxRunsUnlimited')}</option>
              <option value="1">{t('detail.schedule.maxRunsValue', { count: '1' })}</option>
              <option value="2">{t('detail.schedule.maxRunsValue', { count: '2' })}</option>
              <option value="custom">{t('detail.schedule.maxRunsCustom')}</option>
            </select>
          </label>
          {maxRunsChoice === 'custom' && (
            <label className={css.scheduleZone}>
              <span>{t('detail.schedule.maxRuns')}</span>
              <input
                className={css.input}
                type="number"
                min={1}
                step={1}
                value={maxRunsText}
                disabled={pending}
                aria-label={t('detail.schedule.maxRuns')}
                onChange={event => { setMaxRunsText(event.target.value) }}
                onBlur={() => { saveCustomMaxRuns(maxRunsText) }}
              />
            </label>
          )}
        </>
      )}
      {/* A list is used instead of a free-text field so only zones the Host can
          also resolve are offered; the Host zone entry clears the stored value. */}
      <label className={css.scheduleZone}>
        <span>{t('detail.schedule.timeZone')}</span>
        <select
          className={css.schedulePreset}
          value={zone}
          disabled={pending}
          aria-label={t('detail.schedule.timeZone')}
          title={mode === 'once' ? t('detail.schedule.zoneOnceHint') : t('detail.schedule.timeZoneHint')}
          onChange={event => { changeZone(event.target.value) }}
        >
          {zones.map(choice => (
            <option key={choice.id === '' ? '__host' : choice.id} value={choice.id}>{choice.label}</option>
          ))}
        </select>
      </label>
      {error !== undefined && <p className={css.formError}>{error}</p>}
      <p className={css.scheduleMeta}>
        {t('detail.schedule.nextRun')} {nextLabel}
        {' · '}{t('detail.schedule.lastTriggered')} {lastLabel}
      </p>
      {budget !== undefined && <p className={css.scheduleMeta}>{budget}</p>}
      {ended !== undefined && <p className={css.scheduleMeta}>{ended}</p>}
      {ended === undefined && skipped !== undefined && <p className={css.scheduleMeta}>{skipped}</p>}
      {enabled && (
        <button type="button" className={css.ghostButton} disabled={pending} onClick={cancelSchedule}>
          {t('detail.schedule.cancel')}
        </button>
      )}
    </FoldSection>
  )
}

/**
 * One task of the feature's own list: its title, the moment it settled, the
 * run control, the row menu and the card's triage rank.
 *
 * The row previews the task's description in a hover bubble, and the trigger
 * of that bubble is the question mark right after the title. The trigger is a
 * control of its own on purpose: a bubble that opened under the whole row
 * would cover the row's own buttons (the run control, the menu) while the
 * pointer travels across them, and it would appear on every pass of the
 * pointer. The list shows titles only, so the description has no other home
 * here: the feature's window is where the operator reads what a task is
 * about, and the bubble carries that text without adding a column to the
 * list.
 *
 * The row also wears the card's triage rank: the number takes the rank's
 * ink and a dot in the rank's color stands next to it, so the operator reads
 * the urgency of the queue without opening a card. The dot is the picker:
 * pressing it offers the five ranks and writes the choice through the
 * ordinary update action, which is how a task card's rank is saved.
 */
function OwnedTaskRow({ controller, child, childPending, settled, archived, pending, timeZone }: {
  controller: BoardController
  /** The task this row stands for. */
  child: TaskRecord
  /** The task is busy with a launch of its own. */
  childPending: boolean
  /** The task sits in a settled group (done or failed), so the row offers the bug button. */
  settled: boolean
  /** The owning card is archived, so the row offers no action. */
  archived: boolean
  /** The owning card awaits a Host response. */
  pending: boolean
  /** Host IANA zone, for the settled time. */
  timeZone?: string
}) {
  // The bubble with the task's description. It opens from the question mark
  // next to the title, and only while the pointer rests there.
  const hintText = useMemo(() => descriptionHintText(child.description), [child.description])
  const hint = useTaskHint(hintText)
  const triggerRef = useRef<HTMLButtonElement | null>(null)

  /**
   * The ranks this row offers: the five names, most urgent first, and the way
   * back to "not ranked" for a card that carries a rank already.
   */
  const priorityItems: ActionMenuItem[] = ALL_TASK_PRIORITIES.map(priority => ({
    key: priority,
    label: t(PRIORITY_KEY[priority]),
    disabled: false,
    title: t('priority.hint'),
    swatch: priority,
    selected: child.priority === priority,
    onSelect: () => { controller.updateTask(child.id, { priority }) },
  }))
  if (child.priority !== undefined) {
    priorityItems.push({
      key: 'none',
      label: t('priority.none'),
      disabled: false,
      title: t('priority.hint'),
      onSelect: () => { controller.updateTask(child.id, { priority: null }) },
    })
  }

  return (
    <li
      className={css.subtaskRow}
      data-dsh-part="subtask-row"
      data-priority={child.priority}
    >
      <TaskHint hint={hint.hint} />
      {/* The title and the hint's trigger stand together: the trigger follows
          the text it belongs to, so the reader sees which task the bubble
          describes. */}
      <span className={css.subtaskTitle}>
        <button
          type="button"
          className={`${css.linkButton} ${css.subtaskTitleButton}`}
          // The name is cut to a single line in the row, so the full name
          // stays one hover away; the card itself carries it in full.
          title={child.title}
          onClick={() => { controller.openTask(child.id) }}
        >
          <CardNumber task={child} />{child.title}
        </button>
        {/* A task without a description has nothing to preview, so it carries
            no trigger at all. */}
        {hintText !== '' && (
          <button
            ref={triggerRef}
            type="button"
            className={css.hintTrigger}
            aria-label={t('detail.description')}
            data-dsh-part="subtask-hint"
            onMouseEnter={() => { hint.hover(triggerRef.current) }}
            onMouseLeave={hint.leave}
            onFocus={() => { hint.focus(triggerRef.current) }}
            onBlur={hint.leave}
          >
            ?
          </button>
        )}
      </span>
      {/* The rank of the card: a dot in the rank's own color, and the picker
          that writes the next rank. An archived card shows its rank but
          offers no choice: the ledger refuses the write. */}
      {archived
        ? <span className={css.priorityMark} data-priority={child.priority ?? 'none'} aria-hidden="true" />
        : (
          <ActionMenu
            label={t('detail.priority')}
            items={priorityItems}
            disabled={pending || childPending}
            trigger={<span className={css.priorityMark} data-priority={child.priority ?? 'none'} aria-hidden="true" />}
            triggerClassName={css.priorityTrigger}
            triggerDataPriority={child.priority ?? 'none'}
          />
        )}
      {/* A finished task of the list offers the bug button where the
          settlement stamp stood: the stamp's reading moves into the button's
          own hint, so the row carries the button and not both. */}
      {settled && (
        <CreateBugButton
          controller={controller}
          source={child}
          timeLabel={t('card.time.settled', { time: formatTime(subtaskCompletionTime(child), timeZone) })}
        />
      )}
      {!archived && (
        <>
          {/* A task of the list is started from the list itself:
              the run button of the row runs exactly this task,
              so the operator never has to open it first. */}
          <button
            type="button"
            className={css.linkButton}
            disabled={pending || childPending || hasOpenExecution(child)}
            title={hasOpenExecution(child) ? t('detail.subtasks.runLock') : undefined}
            onClick={() => { void controller.rerunTask(child.id) }}
          >
            {child.executions.length === 0 ? t('detail.run') : t('detail.rerun')}
          </button>
          {/* Detach is the rare action of a row, so it lives
              behind the row menu: the three dots open it and
              the menu carries the detach item. */}
          <ActionMenu
            label={t('detail.more')}
            icon={<IconDots size={14} />}
            disabled={pending}
            items={[
              {
                key: 'detach',
                label: t('detail.subtasks.detach'),
                disabled: hasOpenExecution(child),
                title: hasOpenExecution(child) ? t('detail.subtasks.runningLock') : undefined,
                onSelect: () => { void controller.setParent(child.id, null) },
              },
            ]}
          />
        </>
      )}
    </li>
  )
}

/**
 * The tasks a feature owns: the direct children grouped by their status, and
 * the actions that grow or prune that list. Every gate here mirrors the Host
 * lineage gate for affordance only; the Host re-checks the action.
 *
 * The list is grouped by status so a reader sees the shape of the tree at a
 * glance, and every group folds away on its own. The `done` group is ordered
 * by completion time, newest first: the subtask that finished last is the
 * one at the top of the group.
 *
 * Only a feature owns a list of tasks. A task and a bug are leaves: they own
 * nothing, and their own section is the related-cards block instead.
 */
function OwnedTasksSection({ controller, task, pending, archived, snapshot }: {
  controller: BoardController
  task: TaskRecord
  pending: boolean
  archived: boolean
  /** Detail-overlay snapshot; the overlay already re-renders on every notify. */
  snapshot: ControllerSnapshot
}) {
  const [showAdd, setShowAdd] = useState(false)
  const [showLink, setShowLink] = useState(false)
  // Which groups the reader folded away. The choice is scoped to this card and
  // kept in browser storage, so it survives closing the detail view.
  const [foldedGroups, setFoldedGroups] = useState<SubtaskGroupFolds>(() => readSubtaskGroupFolds(globalThis.localStorage))
  const addPresence = usePresence(showAdd)
  const linkPresence = usePresence(showLink)
  const tasks = snapshot.tasks
  const children = directSubtasks(tasks, task.id)
  const groups = groupSubtasks(children)
  const timeZone = snapshot.host?.scheduler.timeZone
  const limit = snapshot.host?.maxSubtaskDepth ?? DEFAULT_SUBTASK_DEPTH
  // A new task is a leaf, so it fits whenever one more level is allowed.
  const canAddChild = taskDepth(tasks, task.id) + 1 <= limit
  const editable = !archived && !pending
  /** Fold or unfold one group of this card's tasks. */
  const toggleGroup = (status: TaskStatus): void => {
    setFoldedGroups(current => {
      const next = {
        ...current,
        [subtaskGroupFoldKey(task.id, status)]: !isSubtaskGroupFolded(current, task.id, status),
      }
      writeSubtaskGroupFolds(globalThis.localStorage, next)
      return next
    })
  }
  return (
    <section className={css.detailSection} data-dsh-part="subtasks">
      <h4>{t('detail.subtasks')}</h4>
      {/* The kind of the card, stated on the card: a feature owns a list of
          tasks, a task is its leaf, a bug stands on its own. */}
      <p className={css.detailText} data-dsh-part="card-type">
        {t('detail.type')}: {t(`type.${taskTypeOf(task)}` as TasksFlowKey)}
      </p>
      {children.length === 0
        ? <p className={css.detailText}>{t('detail.subtasks.empty')}</p>
        : (
          <div className={css.subtaskGroups}>
            {groups.map(group => {
              const folded = isSubtaskGroupFolded(foldedGroups, task.id, group.status)
              const listId = `subtask-group-${task.id}-${group.status}`
              return (
                <div key={group.status} className={css.subtaskGroup} data-subtask-group={group.status}>
                  <div className={css.subtaskGroupHeader}>
                    <span className={css.statusBadge} data-status={group.status}>{t(STATUS_KEY[group.status])}</span>
                    <span className={css.subtaskGroupCount}>{group.items.length}</span>
                    <button
                      type="button"
                      className={css.linkButton}
                      aria-expanded={!folded}
                      aria-controls={listId}
                      onClick={() => { toggleGroup(group.status) }}
                    >
                      {folded ? t('detail.subtasks.expand') : t('detail.subtasks.collapse')}
                    </button>
                  </div>
                  {!folded && (
                    <ul className={css.subtaskList} id={listId}>
                      {group.items.map(child => (
                        <OwnedTaskRow
                          key={child.id}
                          controller={controller}
                          child={child}
                          childPending={snapshot.pendingTaskIds.includes(child.id)}
                          // A task of a settled group (done or failed) offers
                          // the bug button: its run is over, so a defect
                          // found in it is what the operator may record now.
                          settled={group.status === 'done' || group.status === 'failed'}
                          archived={archived}
                          pending={pending}
                          timeZone={timeZone}
                        />
                      ))}
                    </ul>
                  )}
                </div>
              )
            })}
          </div>
        )}
      {!archived && (canAddChild
        ? (controller.isHostBacked()
          ? (
            <div className={css.subtaskAddRow}>
              <button type="button" className={css.ghostButton} disabled={!editable} onClick={() => { setShowAdd(true) }}>
                <IconPlus size={14} />
                {t('detail.subtasks.add')}
              </button>
              <button type="button" className={css.ghostButton} disabled={!editable} onClick={() => { setShowLink(true) }}>
                {t('detail.subtasks.link')}
              </button>
            </div>
            )
          : <p className={css.detailMeta}>{t('detail.subtasks.hostOnly')}</p>)
        : <p className={css.detailMeta}>{t('detail.subtasks.depthLimit', { depth: String(limit) })}</p>)}
      {addPresence.mounted && (
        <NewTaskModal controller={controller} parentTask={task} phase={addPresence.phase} onClose={() => { setShowAdd(false) }} />
      )}
      {linkPresence.mounted && (
        <LinkSubtaskModal controller={controller} parent={task} phase={linkPresence.phase} onClose={() => { setShowLink(false) }} />
      )}
    </section>
  )
}

/**
 * The related-cards block of a card: the cards this card is logically related
 * to.
 *
 * The relation is INFORMATION ONLY. It says that the cards belong to the same
 * piece of work, so that a run of this card may take the linked card's
 * functionality and context into account; it grants no power, so the linked
 * card is never started, never moved and never given a task of its own
 * because of the link. The block therefore offers exactly two actions: link
 * an existing card, and unlink one.
 */
function RelatedSection({ controller, task, pending, archived, snapshot }: {
  controller: BoardController
  task: TaskRecord
  pending: boolean
  archived: boolean
  /** Detail-overlay snapshot; the overlay already re-renders on every notify. */
  snapshot: ControllerSnapshot
}) {
  const [showLink, setShowLink] = useState(false)
  const linkPresence = usePresence(showLink)
  const related = relatedCardsOf(snapshot.tasks, task)
  const editable = !archived && !pending
  return (
    <section className={css.detailSection} data-dsh-part="related">
      <h4>{t('detail.related')}</h4>
      {/* The kind of the card, stated on the card: a feature owns a list of
          tasks, a task is its leaf, a bug stands on its own. */}
      <p className={css.detailText} data-dsh-part="card-type">
        {t('detail.type')}: {t(`type.${taskTypeOf(task)}` as TasksFlowKey)}
      </p>
      {/* What the kind of the card means for it: a task runs once and owns no
          task of its own, a bug stands on its own. */}
      <p className={css.detailText}>
        {t((taskTypeOf(task) === 'bug' ? 'new.typeBugHint' : 'new.typeTaskHint') as TasksFlowKey)}
      </p>
      <p className={css.detailText}>{t('detail.related.note')}</p>
      {related.length === 0
        ? <p className={css.detailText}>{t('detail.related.empty')}</p>
        : (
          <ul className={css.subtaskList}>
            {related.map(linked => (
              <li key={linked.id} className={css.subtaskRow}>
                <button
                  type="button"
                  className={css.linkButton}
                  title={linked.title}
                  onClick={() => { controller.openTask(linked.id) }}
                >
                  <CardNumber task={linked} />{linked.title}
                </button>
                <span className={css.statusBadge} data-status={linked.status}>{t(STATUS_KEY[linked.status])}</span>
                {!archived && (
                  <button
                    type="button"
                    className={css.linkButton}
                    disabled={pending}
                    onClick={() => { void controller.setRelated(task.id, linked.id, false) }}
                  >
                    {t('detail.related.unlink')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      {!archived && (controller.isHostBacked()
        ? (
          <button type="button" className={css.ghostButton} disabled={!editable} onClick={() => { setShowLink(true) }}>
            {t('detail.related.link')}
          </button>
          )
        : <p className={css.detailMeta}>{t('detail.related.hostOnly')}</p>)}
      {linkPresence.mounted && (
        <LinkRelatedModal controller={controller} card={task} phase={linkPresence.phase} onClose={() => { setShowLink(false) }} />
      )}
    </section>
  )
}


/**
 * What one feature cost: the tokens the feature and the cards inside it
 * spent together, and the models those tokens came from.
 *
 * The spend of a feature is always three numbers — the input the model read,
 * the cache it read and wrote and the output it wrote — written compactly.
 * There is no separate sum next to them: the operator asks what the feature
 * cost and how it split, and the three numbers answer both. The rows by model
 * carry the same three numbers and no total of their own: a sum of the three
 * says nothing the three do not.
 *
 * The time the models worked is shown next to the tokens: the operator asks
 * what the feature cost and how long it took in one breath, so the fold
 * carries the total time of the feature and the time each model worked.
 *
 * Only a feature has an inside to add up, so only a feature shows this; a
 * task and a bug keep the panel they always had.
 */
function FeatureSpendSection({ report }: { report: FeatureSpendReport }) {
  return (
    <FoldSection
      title={t('detail.spend.title')}
      summary={`${spendKindsShort(report.kinds)} · ${durationLine(report.timeMs)}`}
    >
      <p className={css.detailText}>{spendKindsLine(report.kinds)}</p>
      <p className={css.detailText}>
        <strong>{t('detail.spend.timeTotal')}</strong>
        {' · '}
        {durationLine(report.timeMs)}
      </p>
      <p className={css.detailText}><strong>{t('detail.spend.models')}</strong></p>
      {report.models.length === 0 ? (
        <p className={css.detailMeta}>{t('detail.spend.modelsNone')}</p>
      ) : (
        <ul className={css.referenceList}>
          {report.models.map(entry => (
            <li key={`${entry.provider ?? ''}/${entry.model}`} className={css.referenceRow}>
              {entry.model}
              {entry.provider === undefined ? null : <span className={css.detailMeta}> · {entry.provider}</span>}
              {' · '}
              <span className={css.detailMeta}>{spendKindsLine(entry.kinds)}</span>
              {' · '}
              <span className={css.detailMeta}>{t('detail.spend.time')} {durationLine(entry.timeMs)}</span>
            </li>
          ))}
        </ul>
      )}
      {report.unattributedTokens > 0 && (
        <p className={css.detailMeta}>
          {t('detail.spend.unattributed', { tokens: formatTokenCount(report.unattributedTokens) })}
          {' · '}
          {spendKindsLine(report.unattributedKinds)}
        </p>
      )}
      {report.unattributedTimeMs > 0 && (
        <p className={css.detailMeta}>
          {t('detail.spend.unattributedTime', { time: durationLine(report.unattributedTimeMs) })}
        </p>
      )}
    </FoldSection>
  )
}

/**
 * The locale key that names each unit of a duration.
 */
const DURATION_UNIT_KEY: Record<DurationUnit, TasksFlowKey> = {
  hour: 'detail.spend.unit.hour',
  minute: 'detail.spend.unit.minute',
  second: 'detail.spend.unit.second',
}

/**
 * Write one duration in the operator's language.
 *
 * The core module says which unit each number belongs to; the unit names
 * differ per language, so they are read here, in the operator's language.
 * @param milliseconds - the duration.
 * @returns the duration, written with its units.
 */
function durationLine(milliseconds: number): string {
  return durationParts(milliseconds)
    .map(part => `${part.value} ${t(DURATION_UNIT_KEY[part.unit])}`)
    .join(' ')
}

/**
 * One line naming how a set of tokens splits by input, cache and output.
 * @param kinds - the split to name.
 * @returns the line, in the operator's language.
 */
function spendKindsLine(kinds: SpendKinds): string {
  return [
    `${t('detail.spend.input')} ${formatTokenCount(kinds.input)}`,
    `${t('detail.spend.cache')} ${formatTokenCount(kinds.cache)}`,
    `${t('detail.spend.output')} ${formatTokenCount(kinds.output)}`,
  ].join(' · ')
}

/**
 * One line naming how a set of tokens splits by input, cache and output, as
 * three numbers divided by slashes, each written compactly.
 *
 * The fold's header carries the split in its shortest form, so the operator
 * reads the three numbers without opening the fold.
 * @param kinds - the split to name.
 * @returns the three numbers, in the operator's language.
 */
function spendKindsShort(kinds: SpendKinds): string {
  return [kinds.input, kinds.cache, kinds.output].map(formatTokenCount).join('/')
}

export function TaskDetail({ controller, task, phase = 'open' }: { controller: BoardController; task: TaskRecord; phase?: OverlayPhase }) {
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [showEdit, setShowEdit] = useState(false)
  const [showEditTags, setShowEditTags] = useState(false)
  const [showDuplicate, setShowDuplicate] = useState(false)

  // Keep the overlay in sync if the task record changes underneath.
  const [latest, setLatest] = useState(task)
  useEffect(() => { setLatest(task) }, [task])
  // A re-used overlay instance must not carry an edit session across tasks.
  useEffect(() => {
    setShowEdit(false)
    setShowEditTags(false)
    setShowDuplicate(false)
  }, [task.id])
  const current = latest
  const seats = useTasksFlowSeats()
  const dispatch = useCallback(
    (request: TasksFlowExtensionActionRequest): Promise<boolean> => controller.dispatchExtension(request),
    [controller],
  ) as TasksFlowExtensionDispatch
  const snapshot = controller.getSnapshot()
  // Busy means the runner is executing this card, which is an execution the
  // detail view can see; the column alone never locks a card.
  const busy = hasOpenExecution(current)
  const archived = current.archivedAt !== undefined
  const pending = snapshot.pendingTaskIds.includes(current.id)
  const transportError = snapshot.transportError
  const timeZone = snapshot.host?.scheduler.timeZone
  const permissionPending = requiresPermissionConfirmation(current, snapshot.host?.sessionDefaultPermission)
  // What the feature cost. Only a feature counts: a task is a leaf and a bug
  // stands alone, so neither has an inside to add up.
  const featureSpend = taskTypeOf(current) === 'feature'
    ? snapshot.host?.featureSpend?.[current.id]
    : undefined
  // The kind of the card, read once: a feature is a container, it is not run
  // on its own, so it has no run prompt and the panel shows no such section.
  const kind = taskTypeOf(current)
  const hasRunPrompt = carriesRunPrompt(kind)
  // The feature this card belongs to: the nearest feature card above it, the
  // same card the launch context names. A feature names no feature of its
  // own, and a card that hangs under nothing (a standalone bug, a task whose
  // parent row is gone) has none — the header then says so instead of
  // naming a card that is not there.
  const feature = useMemo(
    () => (kind === 'feature' ? undefined : featureCardOf(snapshot.tasks, current)),
    [kind, snapshot.tasks, current],
  )
  /**
   * Open the feature this card belongs to: the task window closes and the
   * feature's own window takes its place. The two steps happen together, so
   * the reader never sees the empty board between them.
   */
  const openFeature = useCallback((): void => {
    if (feature === undefined) return
    controller.closeTask()
    controller.openTask(feature.id)
  }, [controller, feature])
  const dialog = useDialog<HTMLDivElement>(() => { controller.closeTask() }, phase)
  // One presence per nested overlay: the detail view sits under up to four of
  // them, and each has to run its own exit leg instead of the surface being
  // pulled out of the DOM the moment its flag flips.
  const editOpen = showEdit && !archived && canEditTaskContent(current)
  const tagsOpen = showEditTags && !archived && !busy
  const duplicateOpen = showDuplicate && !archived
  const confirmPresence = usePresence(confirmDelete)
  const editPresence = usePresence(editOpen)
  const tagsPresence = usePresence(tagsOpen)
  const duplicatePresence = usePresence(duplicateOpen)
  // The closed history echoes its own ledger: how many runs, and what the latest
  // one was and when — the panel then never repeats that per row.
  const latestExecution = current.executions[current.executions.length - 1]
  const historySummary = latestExecution === undefined
    ? t('detail.noExecution')
    : t('detail.execution.summary', {
      count: String(current.executions.length),
      time: formatTime(latestExecution.endedAt ?? latestExecution.startedAt, timeZone),
      result: latestExecution.result === undefined
        ? t('detail.result.running')
        : t(EXECUTION_RESULT_KEY[latestExecution.result]),
    })
  // Secondary actions leave the footer so it holds exactly three controls on
  // one primary-to-destructive track; they stay one press away in the header.
  const headerActions: ActionMenuItem[] = []
  if (!archived) {
    headerActions.push({
      key: 'duplicate',
      // Label keys on execution history, not editability: an executed card
      // keeps the「duplicate-and-edit」wording even though its content is now
      // directly editable between runs.
      label: current.executions.length === 0 ? t('detail.duplicate') : t('detail.duplicateAndEdit'),
      disabled: pending,
      onSelect: () => { setShowDuplicate(true) },
    })
    // Tags stay directly editable on executed cards (they shape the next
    // run, not the record of what ran); the full edit modal covers them too,
    // this header entry is the shortcut. Keys on execution history so it
    // survives content-edit unlocking instead of turning into dead code.
    if (current.executions.length > 0 && !busy) {
      headerActions.push({
        key: 'editTags',
        label: t('detail.editTags'),
        disabled: pending,
        onSelect: () => { setShowEditTags(true) },
      })
    }
    if (current.status === 'done' || current.status === 'failed') {
      headerActions.push({
        key: 'archive',
        label: t('detail.archive'),
        disabled: pending,
        onSelect: () => { controller.archiveTask(current.id) },
      })
    }
  }
  // The caption's priority picker: the five ranks most urgent first, each
  // painted with its own color. The value in effect is marked instead of
  // disabled, so a repeat press is a harmless no-op and the choice never
  // grays out under the cursor. A ranked card also gets a clear entry: "not
  // set" is a state the operator can return to, not a value to invent.
  const priorityItems: ActionMenuItem[] = ALL_TASK_PRIORITIES.map(priority => ({
    key: priority,
    label: t(PRIORITY_KEY[priority]),
    disabled: pending,
    title: t('priority.hint'),
    swatch: priority,
    selected: current.priority === priority,
    onSelect: () => { controller.updateTask(current.id, { priority }) },
  }))
  if (current.priority !== undefined) {
    priorityItems.push({
      key: 'none',
      label: t('priority.none'),
      disabled: pending,
      title: t('priority.hint'),
      selected: false,
      onSelect: () => { controller.updateTask(current.id, { priority: null }) },
    })
  }

  return (
    <div className={css.modalBackdrop} data-state={phase} onMouseDown={dialog.onMouseDown}>
      <div ref={dialog.attach} className={css.detail} role="dialog" aria-modal="true" aria-label={t('detail.title')} tabIndex={-1}>
        <header className={css.detailHeader}>
          {/* The title and the feature the card belongs to stand together: the
              feature is the second line of the heading, right under the name,
              so the reader learns what the card is part of before the body —
              and one press on it opens the feature's own window. */}
          <div className={css.detailHeading}>
            <h2 className={css.detailTitle} data-priority={current.priority}><CardNumber task={current} />{current.title}</h2>
            {kind !== 'feature' && (
              <p className={css.detailFeature}>
                <span className={css.detailFeatureLabel}>{t('detail.feature')}</span>
                {feature === undefined
                  ? <span className={css.detailMeta}>{t('detail.feature.none')}</span>
                  : (
                    <button
                      type="button"
                      className={css.linkButton}
                      title={t('detail.feature.open')}
                      onClick={openFeature}
                    >
                      <CardNumber task={feature} />{feature.title}
                    </button>
                  )}
              </p>
            )}
          </div>
          {/* The caption shows the triage rank, not the column badge (the status
              stays managed in the body's status section). One element carries
              both jobs: the value pill is itself the picker — pressing it opens
              the five ranks in the value's own color. An archived card has no
              picker — the ledger refuses the write — so its pill is plain text,
              and the card title itself takes the rank's color either way. */}
          {!archived ? (
            <ActionMenu
              label={t('detail.priority')}
              items={priorityItems}
              disabled={pending}
              triggerClassName={css.priorityValue}
              triggerDataPriority={current.priority ?? 'none'}
              trigger={(
                <>
                  <span className={css.menuSwatch} data-priority={current.priority} aria-hidden="true" />
                  {current.priority === undefined ? t('priority.none') : t(PRIORITY_KEY[current.priority])}
                </>
              )}
            />
          ) : (
            <span
              className={css.priorityValue}
              data-priority={current.priority ?? 'none'}
              title={t('priority.hint')}
            >
              {current.priority === undefined ? t('priority.none') : t(PRIORITY_KEY[current.priority])}
            </span>
          )}
          {headerActions.length > 0 && (
            <ActionMenu label={t('detail.more')} items={headerActions} disabled={pending} />
          )}
          <button
            type="button"
            className={css.iconButton}
            aria-label={t('detail.close')}
            title={t('detail.close')}
            onClick={() => { controller.closeTask() }}
          >
            <IconClose size={16} />
          </button>
        </header>

        <div className={css.detailBody}>
          {transportError !== undefined && (
            <div className={css.formError}>
              {t('board.hostError', { error: transportError })}{' '}
              <button type="button" className={css.linkButton} onClick={() => { void controller.retryHostSync() }}>
                {t('board.retryHost')}
              </button>
            </div>
          )}

          {/* Two columns on a wide panel: what the card says on the left, what
              the board does with it on the right. Both columns open on the same
              baseline and share the 8px spacing rhythm; under 1024px the grid
              collapses to the single reading column. */}
          <div className={css.detailColumns} data-detail-layout="columns">
            <div className={css.detailColumn} data-detail-column="content">
              <section className={css.detailSection}>
                <h4>{t('detail.description')}</h4>
                <ClampedMarkdown source={current.description !== '' ? current.description : '—'} />
              </section>

              {/* What the card's runs produced, right under the description it
                  answers: the results read as part of the card's own text, not
                  as another panel of the board. */}
              <RunResultsSection task={current} timeZone={timeZone} controller={controller} />

              {/* The run prompt belongs to the kinds that are run on their own.
                  A feature is a container: it is not run itself, it only runs
                  the tasks inside it, so it has no run prompt to show. */}
              {hasRunPrompt && (
                <section className={css.detailSection}>
                  <h4>{t('detail.prompt')}</h4>
                  <ClampedMarkdown source={current.prompt !== '' ? current.prompt : current.title} />
                </section>
              )}

              {current.expectedResult !== undefined && current.expectedResult.trim() !== '' && (
                <section className={css.detailSection} data-dsh-part="expected-result">
                  <h4>{t('detail.expectedResult')}</h4>
                  <ClampedMarkdown source={current.expectedResult} />
                </section>
              )}

              {current.tags !== undefined && current.tags.length > 0 && (
                <section className={css.detailSection} data-dsh-part="tags">
                  <h4>{t('new.tags')}</h4>
                  <div className={css.cardTags}>
                    {current.tags.map(tag => (
                      <span
                        key={tag.name}
                        className={css.cardTag}
                        data-tag-tone={tagTone(tag.name)}
                        data-dsh-part="tag-badge"
                        data-tag-hint={tag.promptPrefix === undefined ? undefined : tag.promptPrefix}
                        title={tag.promptPrefix === undefined ? tag.name : tag.promptPrefix}
                      >
                        {tag.name}
                      </span>
                    ))}
                  </div>
                </section>
              )}

              {current.inheritedTags !== undefined && current.inheritedTags.length > 0 && (
                <p className={css.detailText} data-dsh-part="inherited-tags">
                  {t('detail.tagInheritance.inherited', { tags: current.inheritedTags.join(', ') })}
                </p>
              )}

              {current.attachments !== undefined && current.attachments.length > 0 && (
                <section className={css.detailSection}>
                  <h4>{t('detail.attachments')}</h4>
                  <ul className={css.attachmentList}>
                    {current.attachments.map(attachment => (
                      <li className={css.attachmentRow} key={attachment.attachmentId}>
                        {attachment.kind === 'image'
                          ? <img className={css.attachmentThumb} src={attachmentImageUrl(attachment.attachmentId)} alt={attachment.name} />
                          : null}
                        <span className={css.attachmentName}>
                          {attachment.name}
                          <span className={css.attachmentMeta}>
                            {' '}
                            {formatAttachmentBytes(attachment.bytes)}
                            {attachment.kind === 'image' && attachment.width !== undefined && attachment.height !== undefined
                              ? ` · ${attachment.width}×${attachment.height}`
                              : ''}
                          </span>
                        </span>
                      </li>
                    ))}
                  </ul>
                  <p className={css.detailMeta}>{t('detail.attachments.removeHint')}</p>
                </section>
              )}

              {/* A feature owns a list of tasks; a task and a bug are leaves, and
                  their own block is the related-cards one. */}
              {canOwnChildren(kind)
                ? <OwnedTasksSection controller={controller} task={current} pending={pending} archived={archived} snapshot={snapshot} />
                : <RelatedSection controller={controller} task={current} pending={pending} archived={archived} snapshot={snapshot} />}

              {current.freeze !== undefined && (
                <section className={css.detailSection} data-dsh-part="freeze">
                  <h4>{t('detail.freeze')}</h4>
                  {current.freeze.redacted === true && <p className={css.formError}>{t('detail.freeze.redacted')}</p>}
                  <p className={css.detailText}><strong>{t('detail.freeze.goal')}</strong></p>
                  <pre className={css.promptBlock}>{current.freeze.goal}</pre>
                  <p className={css.detailText}><strong>{t('detail.freeze.progress')}</strong></p>
                  <pre className={css.promptBlock}>{current.freeze.progress}</pre>
                  <p className={css.detailText}><strong>{t('detail.freeze.next')}</strong></p>
                  <pre className={css.promptBlock}>{current.freeze.next}</pre>
                  <p className={css.detailMeta}>{t('detail.freeze.frozenAt', { time: formatHostTimestamp(current.freeze.frozenAt, timeZone) })}</p>
                  {current.freeze.frozenBy !== undefined && (
                    <p className={css.detailMeta}>{t('detail.freeze.frozenBy', { session: current.freeze.frozenBy })}</p>
                  )}
                </section>
              )}

              {current.handover !== undefined && (
                <section className={css.detailSection} data-dsh-part="handover">
                  <h4>{t('detail.handover')}</h4>
                  <p className={css.detailText}>
                    {t('new.workspace')}: {current.handover.workspaceId ?? t('exec.workspace.recent')}
                    {' · '}{t('new.agentPreset')}: {current.handover.mode ?? t('exec.mode.inherit')}
                    {' · '}{t('new.permission')}: {current.handover.permission === undefined ? t('exec.permission.default') : t(`exec.permission.${current.handover.permission}` as TasksFlowKey)}
                  </p>
                  <p className={css.detailText}><strong>{t('detail.handover.references')}</strong></p>
                  <ul className={css.referenceList}>
                    {current.handover.references.map((reference, index) => (
                      // References are free text from the freeze block, so the same
                      // string can appear twice; the index keeps the key unique (#1492).
                      <li key={`${reference}-${index}`} className={css.referenceRow}><code>{reference}</code></li>
                    ))}
                  </ul>
                  <p className={css.detailMeta}>{t('detail.handover.bundledAt', { time: formatHostTimestamp(current.handover.bundledAt, timeZone) })}</p>
                </section>
              )}
            </div>

            <div className={css.detailColumn} data-detail-column="execution">
              {/* What the feature cost sits at the very top of the right
                  column: it answers the question the card is opened for, and
                  only a feature has an inside to add up. */}
              {featureSpend !== undefined && <FeatureSpendSection report={featureSpend} />}
              {permissionPending && (
                <section className={css.detailSection} data-dsh-part="permission-gate">
                  <p className={css.formError}>{t('detail.permissionPending', { permission: t(`exec.permission.${current.handover?.permission ?? current.permission}` as TasksFlowKey) })}</p>
                  <button type="button" className={css.primaryButton} disabled={pending} onClick={() => { void controller.confirmPermission(current.id) }}>
                    {t('detail.permissionConfirm')}
                  </button>
                </section>
              )}
              {current.permissionConfirmedAt !== undefined && (
                <p className={css.detailMeta}>{t('detail.permissionConfirmed', { time: formatHostTimestamp(current.permissionConfirmedAt, timeZone) })}</p>
              )}

              {/* The folds read as one list. The defaults fold closes the
                  section above it, so the group's 8px rhythm governs both the
                  gap it trails and the gap before the history fold, while the
                  blocks around the group keep the panel's 16px rhythm. */}
              <div className={css.detailFolds}>
                {/* A feature is a container: it is not run on its own, it only
                    runs the tasks inside it. Its settings — the launch target,
                    the run mode, the schedule — are therefore the defaults
                    those tasks start from, and they read as one closed region
                    named after what they are. The region is closed when the
                    card opens, so the reader meets the card's own text first
                    and opens the defaults only when they mean to change them.
                    A task and a bug are run on their own: the same fields are
                    their own current settings, not defaults, so they stay
                    open and in the column, as they always were.
                    The run history keeps its own fold below the group: it is
                    what ran, not a setting. */}
                {archived ? (
                  /* An archived card has no settings to change — only the
                      provider's own execution-target block and the history —
                      so the settings are not there at all. */
                  <div className={css.detailSeat}>
                    {seats.detailSection({ task: current, dispatch })}
                  </div>
                ) : kind === 'feature' ? (
                  <FoldSection
                    title={t('detail.defaultsForTasks')}
                    summary={defaultsSummary(current, snapshot.executionOptions)}
                  >
                    <ExecutionSettingsSection
                      controller={controller}
                      task={current}
                      pending={pending}
                      executionOptions={snapshot.executionOptions}
                    />

                    {/* The providers' own task-detail sections are the same
                        decision the pickers above them make — where and how the
                        tasks inside this card run — so they belong to the same
                        defaults region instead of trailing the card's content.
                        The wrapper is the rhythm: a seat is a section, not a
                        fold row, so it keeps the panel's 16px section pitch
                        inside the region. */}
                    <div className={css.detailSeat}>
                      {seats.detailSection({ task: current, dispatch })}
                    </div>

                    <ScheduleSection controller={controller} task={current} pending={pending} />
                  </FoldSection>
                ) : (
                  <>
                    <ExecutionSettingsSection
                      controller={controller}
                      task={current}
                      pending={pending}
                      executionOptions={snapshot.executionOptions}
                    />

                    {/* The providers' own task-detail sections answer the same
                        question the pickers above them answer — where and how
                        this card runs — so they read right after them instead
                        of trailing the card's content. The wrapper is the
                        rhythm: a seat is a section, not a fold row, so it keeps
                        the panel's 16px section pitch. */}
                    <div className={css.detailSeat}>
                      {seats.detailSection({ task: current, dispatch })}
                    </div>

                    <ScheduleSection controller={controller} task={current} pending={pending} />
                  </>
                )}

                <FoldSection title={t('detail.execution')} summary={historySummary}>
                  {current.executions.length === 0 ? (
                    <p className={css.detailText}>{t('detail.noExecution')}</p>
                  ) : (
                    <ExecutionLog
                      executions={current.executions}
                      timeZone={timeZone}
                      onOpenSession={sessionId => { controller.openSession(sessionId) }}
                    />
                  )}
                </FoldSection>
              </div>

              {/* The card's status is the card's own state, not a setting of
                  the work inside it: the status of a feature is set right
                  here. It therefore stays outside every folded region, where
                  it is on the surface as soon as the card opens. */}
              {!archived && (
                <section className={css.detailSection}>
                  <h4>{t('board.status')}</h4>
                  <ActionMenu
                    label={t('detail.moveTo')}
                    disabled={pending}
                    items={MANUAL_STATUSES.map(status => ({
                      key: status,
                      label: t(`status.move.${status}` as TasksFlowKey),
                      disabled: !canMoveTask(current, status),
                      onSelect: () => { controller.moveTask(current.id, status) },
                    }))}
                  />
                </section>
              )}
            </div>
          </div>
        </div>

        <footer className={css.detailFooter}>
          {!archived && pending && <span className={css.detailMeta}>{t('board.pending')}…</span>}
          {!archived && canEditTaskContent(current) && (
            <button
              type="button"
              className={css.ghostButton}
              disabled={pending}
              onClick={() => { setShowEdit(true) }}
            >
              {t('detail.edit')}
            </button>
          )}
          {/* A feature is a container: it is not run on its own, so it carries
              no run button. Its tasks are started from the list of tasks the
              feature owns, one row at a time. */}
          {!archived && kind !== 'feature' && (
            <button
              type="button"
              className={css.primaryButton}
              disabled={busy || pending}
              onClick={() => {
                void controller.rerunTask(current.id).then(() => {
                  if (controller.getSnapshot().transportError === undefined) controller.closeTask()
                })
              }}
            >
              {current.executions.length === 0 ? t('detail.run') : t('detail.rerun')}
            </button>
          )}
          {archived && (
            <button
              type="button"
              className={css.primaryButton}
              disabled={pending}
              onClick={() => {
                controller.restoreTask(current.id)
              }}
            >
              {t('detail.restore')}
            </button>
          )}
          <span className={`${css.detailMeta} ${css.detailStamp}`}>
            {t('board.created')} {formatTime(current.createdAt, timeZone)}
            {archived && ` · ${t('detail.archivedAt', { time: formatTime(current.archivedAt!, timeZone) })}`}
          </span>
          <button
            type="button"
            className={css.dangerButton}
            disabled={pending}
            onClick={() => { setConfirmDelete(true) }}
          >
            {t('detail.delete')}
          </button>
        </footer>
      </div>

      {confirmPresence.mounted && (
        <ConfirmDialog
          title={t('delete.title')}
          message={t('delete.confirm', { name: cardNumberTitle(current, current.title) })}
          confirmLabel={t('delete.ok')}
          danger
          phase={confirmPresence.phase}
          onCancel={() => { setConfirmDelete(false) }}
          onConfirm={() => {
            setConfirmDelete(false)
            controller.deleteTask(current.id)
          }}
        />
      )}

      {editPresence.mounted && (
        <EditTaskModal controller={controller} task={current} phase={editPresence.phase} onClose={() => { setShowEdit(false) }} />
      )}

      {tagsPresence.mounted && (
        <EditTagsModal controller={controller} task={current} phase={tagsPresence.phase} onClose={() => { setShowEditTags(false) }} />
      )}

      {duplicatePresence.mounted && (
        <NewTaskModal
          controller={controller}
          initialTask={current}
          phase={duplicatePresence.phase}
          onClose={() => { setShowDuplicate(false) }}
          onDuplicateSuccess={async (sourceId) => {
            await controller.archiveTask(sourceId)
            controller.closeTask()
          }}
        />
      )}
    </div>
  )
}
