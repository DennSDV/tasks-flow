/**
 * The run-again selector: one button that opens the two ways to run a card
 * that has already run.
 *
 * - `Run Again` starts the card again with the prompt it carries now.
 * - `Run with new Prompt` opens a window where the operator writes the prompt
 *   of this run; the text replaces the prompt of the card (the card keeps the
 *   snapshot of every run, so the record of what ran stays what it was), and
 *   the card is then started exactly as the first choice starts it.
 *
 * The card's own content gate owns the rest: a card that may not be edited
 * (archived, or a run still open) refuses the new prompt at the Host, and the
 * window says so.
 */
import { useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import type { TaskRecord } from '../../core/tasks.ts'
import { carriesRunPrompt, taskTypeOf } from '../../core/task-type.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { ExpandableTextarea } from './ExpandableTextarea.tsx'
import { ActionMenu } from './ActionMenu.tsx'
import type { MenuAlign } from './menu-placement.ts'
import { ModalShell } from './TaskForm.tsx'
import { usePresence } from './overlay.tsx'

/** The run-again selector of one card. */
export function RunAgainControl({ controller, task, disabled, className, title, onRun, align }: {
  controller: BoardController
  task: TaskRecord
  /** The control is unavailable (a run is open, the card is archived). */
  disabled: boolean
  /** Face of the trigger: the footer's primary button, the row's link button. */
  className: string
  /** Hint of the trigger: the reason the control is unavailable, if it is. */
  title?: string
  /** Called after a run was asked for (the card window closes after its run). */
  onRun?: () => void
  /** Which edge of the trigger the menu hangs from. */
  align?: MenuAlign
}) {
  const [promptOpen, setPromptOpen] = useState(false)
  const presence = usePresence(promptOpen)
  // The card's own prompt is the text of this run, so the window opens with it
  // in the field: the operator edits the prompt of the run, not a blank sheet.
  const [prompt, setPrompt] = useState(task.prompt)
  const [error, setError] = useState<string | undefined>(undefined)
  const [pending, setPending] = useState(false)
  // A card that carries no run prompt (a feature is a container) has nothing
  // to replace, so it offers the plain run only.
  const carriesPrompt = carriesRunPrompt(taskTypeOf(task))

  /**
   * Open the window of the new prompt: the field starts from the prompt the
   * card carries right now, so the operator edits the prompt of this run and
   * never a stale copy of an earlier one.
   */
  const openPromptWindow = (): void => {
    setPrompt(task.prompt)
    setError(undefined)
    setPromptOpen(true)
  }

  /** Start the card again with the prompt it carries now. */
  const runAgain = async (): Promise<void> => {
    await controller.rerunTask(task.id)
    onRun?.()
  }

  /**
   * Replace the prompt of the card and start it: the text is written first
   * (the Host refuses a write it will not take, and the window says so), and
   * only a written prompt starts the run.
   */
  const submitPrompt = async (): Promise<void> => {
    if (prompt.trim() === '') {
      setError(t('detail.newPrompt.empty'))
      return
    }
    setPending(true)
    setError(undefined)
    const written = await controller.updateTask(task.id, { prompt: prompt.trim() })
    if (!written) {
      setPending(false)
      setError(controller.getSnapshot().transportError ?? t('detail.newPrompt.refused'))
      return
    }
    setPromptOpen(false)
    await controller.rerunTask(task.id)
    onRun?.()
  }

  return (
    <>
      <ActionMenu
        label={t('detail.rerun')}
        items={[
          {
            key: 'rerun',
            label: t('detail.rerun'),
            disabled,
            onSelect: () => { void runAgain() },
          },
          ...(carriesPrompt
            ? [{
              key: 'new-prompt',
              label: t('detail.runWithNewPrompt'),
              disabled,
              onSelect: openPromptWindow,
            }]
            : []),
        ]}
        disabled={disabled}
        trigger={<span>{t('detail.rerun')}</span>}
        triggerClassName={className}
        triggerTitle={title}
        align={align}
      />
      {presence.mounted && (
        <ModalShell
          ariaLabel={t('detail.newPrompt.title')}
          title={t('detail.newPrompt.title')}
          error={error}
          pending={pending}
          submitLabel={t('detail.newPrompt.submit')}
          onSubmit={() => { void submitPrompt() }}
          onClose={() => { setPromptOpen(false) }}
          phase={presence.phase}
        >
          <label className={css.field}>
            <span className={css.fieldLabel}>{t('detail.newPrompt.label')}</span>
            <ExpandableTextarea
              className={css.input}
              rows={3}
              value={prompt}
              placeholder={t('detail.newPrompt.placeholder')}
              onChange={event => { setPrompt(event.target.value); setError(undefined) }}
            />
          </label>
          <p className={css.fieldHint}>{t('detail.newPrompt.hint')}</p>
        </ModalShell>
      )}
    </>
  )
}
