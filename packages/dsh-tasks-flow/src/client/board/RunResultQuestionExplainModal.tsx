/**
 * The dialog that asks the model to explain one open question.
 *
 * An explanation is NOT work: it changes nothing, closes nothing and is
 * judged by nobody, so the dialog offers no gates at all. It asks two things
 * and nothing else:
 *
 * - what to clarify, which is optional (the model may explain the question as
 *   it stands);
 * - the conversation the answer runs in, which the operator chooses: the
 *   session the card worked in, or a fresh one.
 *
 * The route is a choice, not a field: the two buttons are the two routes, so
 * the operator cannot leave the route unstated.
 */
import { useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import type { CardOpenQuestion, QuestionContinuationRoute, TaskRecord } from '../../core/tasks.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { ExpandableTextarea } from './ExpandableTextarea.tsx'
import { QuestionModalShell } from './QuestionModalShell.tsx'
import type { OverlayPhase } from './overlay.tsx'

/** The explain dialog's props. */
export interface RunResultQuestionExplainModalProps {
  /** The board controller; it owns the answer write. */
  controller: BoardController
  /** The card the question belongs to. */
  task: TaskRecord
  /** The question to explain. */
  question: CardOpenQuestion
  /** Which leg of the enter/exit motion pair the surface is on. */
  phase?: OverlayPhase
  /** Close the dialog; the write is already confirmed when it is called. */
  onClose: () => void
}

/**
 * The dialog that asks for an explanation of one question.
 * @param props - the controller, the card and the question.
 * @returns the portalled dialog.
 */
export function RunResultQuestionExplainModal({
  controller,
  task,
  question,
  phase = 'open',
  onClose,
}: RunResultQuestionExplainModalProps) {
  const [words, setWords] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  /**
   * Ask the board to open the run that explains the question.
   *
   * The route travels with the answer: the operator says which conversation
   * the answer runs in, and the board never guesses it.
   */
  const submit = async (route: QuestionContinuationRoute): Promise<void> => {
    setPending(true)
    setError(undefined)
    const written = await controller.continueOpenQuestion(task.id, question.id, 'explain', route, words)
    setPending(false)
    if (!written) {
      setError(controller.getSnapshot().transportError ?? t('detail.runResults.question.explain.failed'))
      return
    }
    onClose()
  }

  return (
    <QuestionModalShell
      ariaLabel={t('detail.runResults.question.explain.title')}
      title={t('detail.runResults.question.explain.title')}
      {...(error === undefined ? {} : { error })}
      phase={phase}
      onClose={onClose}
      actions={(
        <>
          <button
            type="button"
            className={css.ghostButton}
            disabled={pending}
            data-run-question-explain-route="reuse"
            onClick={() => { void submit('reuse') }}
          >
            {t('detail.runResults.question.explain.route.reuse')}
          </button>
          <button
            type="button"
            className={css.primaryButton}
            disabled={pending}
            data-run-question-explain-route="new"
            onClick={() => { void submit('new') }}
          >
            {t('detail.runResults.question.explain.route.new')}
          </button>
        </>
      )}
    >
      <p className={css.detailText} data-run-question-text={question.id}>
        {question.text}
      </p>
      <label className={css.field}>
        <span className={css.fieldLabel}>{t('detail.runResults.question.explain.words')}</span>
        <ExpandableTextarea
          className={css.input}
          rows={3}
          value={words}
          data-run-question-explain-words=""
          placeholder={t('detail.runResults.question.explain.wordsPlaceholder')}
          spellCheck={false}
          onChange={event => { setWords(event.target.value); setError(undefined) }}
        />
      </label>
      <p className={css.fieldHint}>{t('detail.runResults.question.explain.hint')}</p>
      <p className={css.detailMeta} data-run-question-route="">
        {t('detail.runResults.question.explain.route')}
      </p>
    </QuestionModalShell>
  )
}
