/**
 * The bug button of a settled card: it opens a small modal that asks what the
 * defect is, and turns the answer into a card of the Bug kind.
 *
 * The button stands where the settlement stamp stood: a card in the done
 * column is a card whose run is over, and a defect found in it is a defect of
 * the WORK, not of the column. The stamp is the least useful thing left on such
 * a row, so the button takes its place.
 *
 * What the operator types is the defect's own account of itself: it is stored
 * as the new card's description, and the first line of it becomes the card's
 * title (a card needs one, and the operator's own words are the best title
 * there is). The new card is linked to the card the defect was reported from,
 * in both directions, so the pair reads as one piece of work from either side.
 *
 * A card that already IS a defect asks for the next attempt instead: there
 * "ReFix" writes back to the card itself. A defect is not a new report about
 * the same work — it is the same defect, worked on again — so the button keeps
 * the card, refreshes its account of itself and its run prompt, and sends the
 * card back to To Do for the next attempt. No second card is born out of one
 * defect.
 *
 * The modal is portalled to the document body: it opens above a card, and a
 * card that is being hovered carries a transform, which would make a fixed
 * backdrop its own containing block.
 */
import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { BoardController } from '../../core/controller.ts'
import { cardScopeOf } from '../../core/card-number.ts'
import { taskTypeOf } from '../../core/task-type.ts'
import type { TaskRecord } from '../../core/tasks.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { ExpandableTextarea } from './ExpandableTextarea.tsx'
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

/**
 * The account of the defect a card carries after a ReFix.
 *
 * The card's own description is the base: it holds everything that is known
 * about the defect so far, and a ReFix must not throw that away. The note of
 * the operator says what THIS attempt changes, and it is appended to the base,
 * so the card keeps one readable account of the defect — the old facts first,
 * the change last. A note the account already holds changes nothing, and an
 * empty note leaves the account as it was.
 * @param description - the card's own description of the defect.
 * @param note - what the operator says this attempt changes.
 * @returns the new description of the defect.
 */
export function refixDescriptionFrom(description: string, note: string): string {
  const base = description.trim()
  const change = note.trim()
  if (change === '') return base
  if (base === '') return change
  if (base.includes(change)) return base
  return `${base}\n\n${change}`
}

/**
 * The run prompt of the next attempt of a defect.
 *
 * The prompt is what the model reads when the card runs again, so it carries
 * the account of the defect itself: the instruction comes first, the refreshed
 * account follows. The card's previous prompt is not repeated — the account it
 * was built from lives in the description, and a prompt that carried both
 * would tell the model the same thing twice.
 * @param description - the card's own description of the defect.
 * @param note - what the operator says this attempt changes.
 * @param instruction - the sentence that asks for the next attempt.
 * @returns the prompt the next run of the card carries.
 */
export function refixPromptFrom(description: string, note: string, instruction: string): string {
  const account = refixDescriptionFrom(description, note)
  const head = instruction.trim()
  if (account === '') return head
  if (head === '') return account
  return `${head}\n\n${account}`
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
 *
 * The two kinds of card ask the dialog different questions. A task or a
 * feature is not a defect yet, so it reports one: the answer becomes a NEW
 * card of the Bug kind. A card that already is a defect asks for the next
 * attempt instead: the answer is written back into the card itself.
 * @param props - the controller and the card the defect comes from.
 * @returns the button and, while it is open, the portalled dialog.
 */
export function CreateBugButton({ controller, source, timeLabel }: CreateBugButtonProps) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  const presence = usePresence(open)

  // The button names what it does with the card it stands on. A task or a
  // feature is not a defect yet, so the button offers to report one: "+ Bug".
  // A card that already is a defect is asked for the next attempt instead:
  // "ReFix". The kind is read from the shared rule, so the badge the card
  // wears and the button beside it always agree.
  const isBug = taskTypeOf(source) === 'bug'
  const label = isBug ? t('bug.create.refix') : t('bug.create.button')

  /**
   * Refresh the defect card itself: its account of the defect, the run prompt
   * that carries that account, and its place on the board.
   *
   * Only two fields of the card are written — the description and the prompt —
   * so everything else the card carries (its title, its kind, its labels, its
   * project, its history) stays exactly as it was. No card is created: the
   * defect of a defect is the same defect, worked on again.
   */
  const submitRefix = async (): Promise<void> => {
    const description = refixDescriptionFrom(text, note)
    if (description === '') {
      setError(t('bug.refix.empty'))
      return
    }
    setPending(true)
    setError(undefined)
    const written = await controller.updateTask(source.id, {
      description,
      prompt: refixPromptFrom(text, note, t('bug.refix.prompt')),
    })
    if (!written) {
      setPending(false)
      setError(controller.getSnapshot().transportError ?? t('bug.refix.failed'))
      return
    }
    // The work of the defect is open again: the card goes back to To Do, where
    // the next attempt of the defect waits to be run.
    controller.moveTask(source.id, 'todo')
    setPending(false)
    setText('')
    setNote('')
    setOpen(false)
  }

  /**
   * Create the bug card out of the operator's words and link it to its source.
   *
   * The card is created through the Host, so the browser learns the real card
   * only after the ledger confirms it; the link is written after that, in both
   * directions, and a refused link never undoes the card: the defect is
   * recorded either way.
   */
  const submitCreate = async (): Promise<void> => {
    const essence = text.trim()
    if (essence === '') {
      setError(t('bug.create.empty'))
      return
    }
    setPending(true)
    setError(undefined)
    // The defect belongs to the same project as the card it was found in: the
    // project the source card is counted in, which is the one it names itself
    // or - when it names none - the one of the card it hangs under. A defect
    // that lands outside the project would take a number of its own and the
    // project would show two cards under one number.
    const scope = cardScopeOf(controller.getSnapshot().tasks, source)
    // A defect of a card that names no project would be born without one, and
    // the board refuses such a card (core/card-project.ts), so the dialog says
    // it here instead of sending a create the Host turns down.
    if (scope === '') {
      setError(t('bug.create.noProject'))
      return
    }
    const bug = await controller.createTaskConfirmed({
      title: bugTitleFrom(essence, t('bug.create.fallbackTitle')),
      description: essence,
      // A bug carries a run prompt, but this dialog asks for the defect only:
      // the operator states what is wrong, and the card starts without a run
      // prompt of its own.
      prompt: '',
      type: 'bug',
      ...(scope === '' ? {} : { workspaceId: scope }),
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

  const submit = async (): Promise<void> => {
    if (isBug) {
      await submitRefix()
      return
    }
    await submitCreate()
  }

  const button = (
    <button
      type="button"
      className={css.bugButton}
      data-bug-create="trigger"
      title={timeLabel === undefined
        ? (isBug ? t('bug.refix.hint') : t('bug.create.hint'))
        : `${isBug ? t('bug.refix.hint') : t('bug.create.hint')} · ${timeLabel}`}
      aria-label={label}
      onClick={(event) => {
        // The card under the button opens on a click of its own; this click is
        // the button's, not the card's.
        event.stopPropagation()
        // A defect is asked for the next attempt, so its dialog starts from
        // the account the card already carries: the operator amends that
        // account instead of writing the defect from scratch.
        if (isBug) {
          setText(source.description)
          setNote('')
        }
        setError(undefined)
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
          ariaLabel={isBug ? t('bug.refix.title') : t('bug.create.title')}
          title={isBug ? t('bug.refix.title') : t('bug.create.title')}
          error={error}
          pending={pending}
          submitLabel={isBug ? t('bug.refix.submit') : t('bug.create.submit')}
          onSubmit={() => { void submit() }}
          onClose={() => { setOpen(false) }}
          phase={presence.phase}
        >
          <p className={css.detailText}>{t('bug.create.source')}: {source.title}</p>
          <label className={css.field}>
            <span className={css.fieldLabel}>{isBug ? t('bug.refix.label') : t('bug.create.label')}</span>
            <ExpandableTextarea
              className={css.input}
              rows={3}
              value={text}
              data-dsh-autofocus
              data-bug-create="field"
              placeholder={isBug ? t('bug.refix.placeholder') : t('bug.create.placeholder')}
              spellCheck={false}
              onChange={event => { setText(event.target.value); setError(undefined) }}
            />
          </label>
          {isBug && (
            <label className={css.field}>
              <span className={css.fieldLabel}>{t('bug.refix.noteLabel')}</span>
              <ExpandableTextarea
                className={css.input}
                rows={3}
                value={note}
                data-bug-create="note"
                placeholder={t('bug.refix.notePlaceholder')}
                spellCheck={false}
                onChange={event => { setNote(event.target.value); setError(undefined) }}
              />
            </label>
          )}
          <p className={css.fieldHint}>{isBug ? t('bug.refix.hint') : t('bug.create.hint')}</p>
        </ModalShell>,
        document.body,
      )}
    </>
  )
}
