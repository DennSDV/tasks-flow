/**
 * The bug button of a settled card: it opens a small modal that asks what the
 * defect is, and turns the answer into a card of the Bug kind.
 *
 * The button stands where the settlement stamp stood: a card in the done
 * column or in the failed column is a card whose run is over, and a defect
 * found in it is a defect of the WORK, not of the column. The stamp is the
 * least useful thing left on such a row, so the button takes its place.
 *
 * What the operator types is the defect's own account of itself: it is stored
 * as the new card's description, and the first line of it becomes the card's
 * title (a card needs one, and the operator's own words are the best title
 * there is). The new card is linked to the card the defect was reported from,
 * in both directions, so the pair reads as one piece of work from either side.
 *
 * The modal is portalled to the document body: it opens above a card, and a
 * card that is being hovered carries a transform, which would make a fixed
 * backdrop its own containing block.
 */
import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { BoardController } from '../../core/controller.ts'
import { taskTypeOf } from '../../core/task-type.ts'
import type { TaskRecord } from '../../core/tasks.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { ModalShell } from './TaskForm.tsx'
import { usePresence } from './overlay.tsx'

/** The longest title a bug card takes from the operator's own words. */
export const BUG_TITLE_MAX_LENGTH = 120

/**
 * The title of a new bug card: the first line the operator wrote.
 *
 * A card cannot be created without a title, and the defect's own first line is
 * the best one it can get: it is what the operator said the defect is about.
 * A long line is cut with an ellipsis so the card's title stays a title, and a
 * line that is empty falls back to the caller's own wording.
 * @param text - the operator's description of the defect.
 * @param fallback - the title to use when the description names nothing.
 * @returns the card's title.
 */
export function bugTitleFrom(text: string, fallback: string): string {
  const line = text.split('\n').map(entry => entry.trim()).find(entry => entry !== '') ?? ''
  if (line === '') return fallback
  if (line.length <= BUG_TITLE_MAX_LENGTH) return line
  return `${line.slice(0, BUG_TITLE_MAX_LENGTH - 1).trimEnd()}…`
}

/** The bug button's props. */
export interface CreateBugButtonProps {
  /** The board controller: it owns the create and the link actions. */
  controller: BoardController
  /** The card the defect was found in. */
  source: TaskRecord
  /**
   * The moment the run of the card settled, already phrased for a reader.
   *
   * The button stands where the settlement stamp stood, so the stamp's own
   * reading moves into the button's hint: the moment the work ended stays
   * one hover away instead of standing next to the button.
   */
  timeLabel?: string
}

/**
 * The button that opens the bug dialog, and the dialog itself.
 *
 * The button is a control of its own: a click on it must not open the card it
 * sits on, so it stops the event before the card's own handler sees it.
 * @param props - the controller and the card the defect comes from.
 * @returns the button and, while it is open, the portalled dialog.
 */
export function CreateBugButton({ controller, source, timeLabel }: CreateBugButtonProps) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const presence = usePresence(open)

  // The button names what it does with the card it stands on. A task or a
  // feature is not a defect yet, so the button offers to report one: "+ Bug".
  // A card that already is a defect is asked for the next attempt instead:
  // "ReFix". The kind is read from the shared rule, so the badge the card
  // wears and the button beside it always agree.
  const label = taskTypeOf(source) === 'bug' ? t('bug.create.refix') : t('bug.create.button')

  /**
   * Create the bug card out of the operator's words and link it to its source.
   *
   * The card is created through the Host, so the browser learns the real card
   * only after the ledger confirms it; the link is written after that, in both
   * directions, and a refused link never undoes the card: the defect is
   * recorded either way.
   */
  const submit = async (): Promise<void> => {
    const essence = text.trim()
    if (essence === '') {
      setError(t('bug.create.empty'))
      return
    }
    setPending(true)
    setError(undefined)
    const bug = await controller.createTaskConfirmed({
      title: bugTitleFrom(essence, t('bug.create.fallbackTitle')),
      description: essence,
      // A bug carries a run prompt, but this dialog asks for the defect only:
      // the operator states what is wrong, and the card starts without a run
      // prompt of its own.
      prompt: '',
      type: 'bug',
      // The defect belongs to the same project as the card it was found in.
      ...(source.workspaceId === undefined ? {} : { workspaceId: source.workspaceId }),
    })
    if (bug === undefined) {
      setPending(false)
      setError(controller.getSnapshot().transportError ?? t('bug.create.failed'))
      return
    }
    await controller.setRelated(bug.id, source.id, true)
    await controller.setRelated(source.id, bug.id, true)
    setPending(false)
    setText('')
    setOpen(false)
  }

  const button = (
    <button
      type="button"
      className={css.bugButton}
      data-bug-create="trigger"
      title={timeLabel === undefined ? t('bug.create.hint') : `${t('bug.create.hint')} · ${timeLabel}`}
      aria-label={label}
      onClick={(event) => {
        // The card under the button opens on a click of its own; this click is
        // the button's, not the card's.
        event.stopPropagation()
        setOpen(true)
      }}
    >
      {label}
    </button>
  )

  if (!presence.mounted || typeof document === 'undefined') return button

  return (
    <>
      {button}
      {createPortal(
        <ModalShell
          ariaLabel={t('bug.create.title')}
          title={t('bug.create.title')}
          error={error}
          pending={pending}
          submitLabel={t('bug.create.submit')}
          onSubmit={() => { void submit() }}
          onClose={() => { setOpen(false) }}
          phase={presence.phase}
        >
          <p className={css.detailText}>{t('bug.create.source')}: {source.title}</p>
          <label className={css.field}>
            <span className={css.fieldLabel}>{t('bug.create.label')}</span>
            <textarea
              className={css.input}
              rows={5}
              value={text}
              data-dsh-autofocus
              data-bug-create="field"
              placeholder={t('bug.create.placeholder')}
              spellCheck={false}
              onChange={event => { setText(event.target.value); setError(undefined) }}
            />
          </label>
          <p className={css.fieldHint}>{t('bug.create.hint')}</p>
        </ModalShell>,
        document.body,
      )}
    </>
  )
}
