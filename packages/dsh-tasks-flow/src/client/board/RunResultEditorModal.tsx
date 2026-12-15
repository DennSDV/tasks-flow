/**
 * The editor of one recorded run result.
 *
 * A record carries three kinds of things: the TEXT the run produced (a
 * summary and the steps), the LISTS it touched (files and commits), and the
 * FACTS of the run (when it was written, the prompt it was given, the
 * execution and the session). Only the text is a human's to rewrite: the
 * facts are evidence of what happened and are shown here read-only, so an
 * operator can check a report against the prompt that produced it without
 * being able to pretend the run said something else.
 *
 * The save travels the board's own action protocol - the same `report-result`
 * update the model's own report travels - so the Host keeps the rules and the
 * list of results refreshes from the confirmed snapshot, without a reload.
 */
import { useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import type { RunResultRecord } from '../../core/tasks.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { ExpandableTextarea } from './ExpandableTextarea.tsx'
import { ModalShell } from './TaskForm.tsx'
import { IconArrowDown, IconArrowUp, IconClose } from './icons.tsx'
import type { OverlayPhase } from './overlay.tsx'

/** Run-result editor props. */
export interface RunResultEditorModalProps {
  /** The board controller; the edit is submitted through it. */
  controller: BoardController
  /** The card that holds the record. */
  taskId: string
  /** The record being edited. */
  record: RunResultRecord
  /** Which leg of the enter/exit motion pair the surface is on. */
  phase?: OverlayPhase
  onClose: () => void
}

/**
 * The steps of a record, as the editor holds them.
 *
 * The list is edited as a list of lines: a line can be added, removed or
 * moved, so the order of the steps survives a correction.
 */
function moveStep(steps: readonly string[], index: number, offset: number): string[] {
  const target = index + offset
  if (target < 0 || target >= steps.length) return [...steps]
  const next = [...steps]
  const [moved] = next.splice(index, 1)
  next.splice(target, 0, moved as string)
  return next
}

/** Modal editor of one recorded run result. */
export function RunResultEditorModal({ controller, taskId, record, phase = 'open', onClose }: RunResultEditorModalProps) {
  const [summary, setSummary] = useState(record.summary ?? '')
  const [steps, setSteps] = useState<string[]>([...record.steps])
  const [error, setError] = useState<string | undefined>(undefined)
  const [pending, setPending] = useState(false)
  const prompt = record.prompt?.trim() ?? ''

  const submit = async (): Promise<void> => {
    if (summary.trim() === '') {
      setError(t('detail.runResults.edit.summaryRequired'))
      return
    }
    setPending(true)
    // Blank steps are dropped: an empty line is not a step, and the board's
    // own repair pass drops them anyway.
    const kept = steps.map(step => step.trim()).filter(step => step !== '')
    const saved = await controller.updateRunResult(taskId, record.id, { summary, steps: kept })
    if (saved) {
      onClose()
      return
    }
    setPending(false)
    setError(controller.getSnapshot().transportError ?? t('detail.runResults.edit.refused'))
  }

  return (
    <ModalShell
      ariaLabel={t('detail.runResults.edit.title')}
      title={t('detail.runResults.edit.title')}
      error={error}
      pending={pending}
      submitLabel={t('edit.save')}
      onSubmit={() => { void submit() }}
      onClose={onClose}
      phase={phase}
    >
      <label className={css.field}>
        <span className={css.fieldLabel}>{t('detail.runResults.edit.summary')}</span>
        <ExpandableTextarea
          className={css.input}
          rows={3}
          value={summary}
          onChange={event => { setSummary(event.target.value); setError(undefined) }}
        />
      </label>

      <div className={css.field}>
        <span className={css.fieldLabel}>{t('detail.runResults.edit.steps')}</span>
        <ol className={css.runResultEditorSteps}>
          {steps.map((step, index) => (
            <li key={index} className={css.runResultEditorStep}>
              <input
                className={css.input}
                value={step}
                placeholder={t('detail.runResults.edit.stepPlaceholder')}
                aria-label={t('detail.runResults.edit.stepLabel', { index: String(index + 1) })}
                onChange={event => {
                  const value = event.target.value
                  setSteps(current => current.map((entry, position) => (position === index ? value : entry)))
                }}
              />
              <button
                type="button"
                className={css.iconButton}
                aria-label={t('detail.runResults.edit.moveStepUp', { index: String(index + 1) })}
                disabled={index === 0}
                onClick={() => { setSteps(current => moveStep(current, index, -1)) }}
              >
                <IconArrowUp size={14} />
              </button>
              <button
                type="button"
                className={css.iconButton}
                aria-label={t('detail.runResults.edit.moveStepDown', { index: String(index + 1) })}
                disabled={index === steps.length - 1}
                onClick={() => { setSteps(current => moveStep(current, index, 1)) }}
              >
                <IconArrowDown size={14} />
              </button>
              <button
                type="button"
                className={css.iconButton}
                aria-label={t('detail.runResults.edit.removeStep', { index: String(index + 1) })}
                onClick={() => { setSteps(current => current.filter((_, position) => position !== index)) }}
              >
                <IconClose size={14} />
              </button>
            </li>
          ))}
        </ol>
        <button
          type="button"
          className={css.ghostButton}
          onClick={() => { setSteps(current => [...current, '']) }}
        >
          {t('detail.runResults.edit.addStep')}
        </button>
      </div>

      {/* The prompt is what the run was actually given: a fact of the run,
          shown read-only so the report can be checked against it. */}
      <div className={css.field}>
        <span className={css.fieldLabel}>{t('detail.runResults.edit.prompt')}</span>
        {prompt === ''
          ? <p className={css.detailMeta}>{t('detail.runResults.edit.promptEmpty')}</p>
          : <pre className={css.runResultEditorPrompt}>{prompt}</pre>}
      </div>
    </ModalShell>
  )
}
