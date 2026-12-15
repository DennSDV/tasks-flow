/**
 * The dialog that escalates one open question into a session.
 *
 * An escalation in a session is WORK: the model acts on the operator's words,
 * may close the question and may raise new ones. So the words are obligatory
 * (an instruction without words says nothing) and the dialog asks for the
 * conversation the work runs in, exactly as the explanation dialog does.
 *
 * The gates are the one thing that differs: the work of an answer may be
 * reviewed and tested like any other work, and those gates override the card's
 * own for this one run. They are offered only where they can exist at all: a
 * card whose kind never reaches the base branch, or a card that works in the
 * operator's own checkout, has no branch a review or a test could judge, so
 * the switches are hidden there and the dialog says why.
 */
import { useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import type { CardOpenQuestion, QuestionContinuationRoute, TaskRecord } from '../../core/tasks.ts'
import { gatesRefusalOf } from '../../core/use-cases/task-question-continuation.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { ExpandableTextarea } from './ExpandableTextarea.tsx'
import { QuestionGateFields, DEFAULT_QUESTION_GATES, type QuestionGateValues } from './QuestionGateFields.tsx'
import { QuestionModalShell } from './QuestionModalShell.tsx'
import type { OverlayPhase } from './overlay.tsx'

/** The session escalation dialog's props. */
export interface RunResultQuestionSessionModalProps {
  /** The board controller; it owns the answer write. */
  controller: BoardController
  /** The card the question belongs to. */
  task: TaskRecord
  /** The question to escalate. */
  question: CardOpenQuestion
  /** Which leg of the enter/exit motion pair the surface is on. */
  phase?: OverlayPhase
  /** Close the dialog; the write is already confirmed when it is called. */
  onClose: () => void
}

/**
 * The dialog that escalates one question into a session.
 * @param props - the controller, the card and the question.
 * @returns the portalled dialog.
 */
export function RunResultQuestionSessionModal({
  controller,
  task,
  question,
  phase = 'open',
  onClose,
}: RunResultQuestionSessionModalProps) {
  const [words, setWords] = useState('')
  const [gates, setGates] = useState<QuestionGateValues>(DEFAULT_QUESTION_GATES)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  // The gates of this one run need a branch to judge; where there is none the
  // switches are hidden and the dialog says why.
  const gatesRefusal = gatesRefusalOf(task)

  /**
   * Ask the board to open the run that carries the instruction.
   *
   * The words are obligatory here: an instruction without them would send the
   * model to work without knowing what to do.
   */
  const submit = async (route: QuestionContinuationRoute): Promise<void> => {
    if (words.trim() === '') {
      setError(t('detail.runResults.question.session.instructionRequired'))
      return
    }
    setPending(true)
    setError(undefined)
    const written = await controller.continueOpenQuestion(
      task.id,
      question.id,
      'instruction',
      route,
      words,
      gatesRefusal === undefined ? gates : {},
    )
    setPending(false)
    if (!written) {
      setError(controller.getSnapshot().transportError ?? t('detail.runResults.question.session.failed'))
      return
    }
    onClose()
  }

  return (
    <QuestionModalShell
      ariaLabel={t('detail.runResults.question.session.title')}
      title={t('detail.runResults.question.session.title')}
      {...(error === undefined ? {} : { error })}
      phase={phase}
      onClose={onClose}
      actions={(
        <>
          <button
            type="button"
            className={css.ghostButton}
            disabled={pending}
            data-run-question-session-route="reuse"
            onClick={() => { void submit('reuse') }}
          >
            {t('detail.runResults.question.session.route.reuse')}
          </button>
          <button
            type="button"
            className={css.primaryButton}
            disabled={pending}
            data-run-question-session-route="new"
            onClick={() => { void submit('new') }}
          >
            {t('detail.runResults.question.session.route.new')}
          </button>
        </>
      )}
    >
      <p className={css.detailText} data-run-question-text={question.id}>
        {question.text}
      </p>
      <label className={css.field}>
        <span className={css.fieldLabel}>{t('detail.runResults.question.session.instruction')}</span>
        <ExpandableTextarea
          className={css.input}
          rows={3}
          value={words}
          data-run-question-session-words=""
          placeholder={t('detail.runResults.question.session.instructionPlaceholder')}
          spellCheck={false}
          onChange={event => { setWords(event.target.value); setError(undefined) }}
        />
      </label>
      {gatesRefusal === undefined
        ? (
          <QuestionGateFields
            gates={gates}
            title={t('detail.runResults.question.gates.title')}
            hint={t('detail.runResults.question.gates.hint')}
            disabled={pending}
            onChange={patch => { setGates(current => ({ ...current, ...patch })) }}
          />
        )
        : (
          <p className={css.detailMeta} data-run-question-gates-unavailable="">
            {t('detail.runResults.question.gates.unavailable')}
          </p>
        )}
      <p className={css.fieldHint}>{t('detail.runResults.question.session.hint')}</p>
      <p className={css.detailMeta} data-run-question-route="">
        {t('detail.runResults.question.session.route')}
      </p>
    </QuestionModalShell>
  )
}
