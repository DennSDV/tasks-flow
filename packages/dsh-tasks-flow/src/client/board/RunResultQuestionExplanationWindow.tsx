/**
 * The window of the explanation a run wrote on one open question.
 *
 * An explanation is the model's own voice, and it is not a decision: it never
 * closes the question and it never becomes the position of the board. The
 * window is where a person reads it and says what happens next, so it carries
 * three actions and nothing else:
 *
 * - save the explanation as a comment, so the card keeps it as its own record;
 * - close the question, when the explanation settles it;
 * - escalate the question, when it does not.
 *
 * The window is portalled to the document body: it opens above a card, and a
 * card that is being hovered carries a transform, which would make a fixed
 * backdrop its own containing block.
 */
import { useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import type { CardOpenQuestion, TaskRecord } from '../../core/tasks.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { QuestionModalShell } from './QuestionModalShell.tsx'
import type { OverlayPhase } from './overlay.tsx'

/** The explanation window's props. */
export interface RunResultQuestionExplanationWindowProps {
  /** The board controller; it owns the writes this window makes. */
  controller: BoardController
  /** The card the question belongs to. */
  task: TaskRecord
  /** The question the explanation belongs to. */
  question: CardOpenQuestion
  /** The text the run wrote. */
  explanation: string
  /** Which leg of the enter/exit motion pair the surface is on. */
  phase?: OverlayPhase
  /** Close the window. */
  onClose: () => void
  /** Open the escalation window of the question. */
  onEscalate: (question: CardOpenQuestion) => void
}

/**
 * The window that shows the explanation of one question.
 * @param props - the controller, the card, the question and the explanation.
 * @returns the portalled window.
 */
export function RunResultQuestionExplanationWindow({
  controller,
  task,
  question,
  explanation,
  phase = 'open',
  onClose,
  onEscalate,
}: RunResultQuestionExplanationWindowProps) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  /**
   * Keep the explanation on the card as a comment of the operator.
   *
   * The person decides to keep it, so it is their comment — but it is not a
   * decision, and it never carries the decision flag.
   */
  const save = async (): Promise<void> => {
    setPending(true)
    setError(undefined)
    const written = await controller.commentOpenQuestion(task.id, question.id, explanation)
    setPending(false)
    if (!written) {
      setError(controller.getSnapshot().transportError ?? t('detail.runResults.question.comment.failed'))
      return
    }
    onClose()
  }

  /**
   * Close the question: the explanation settled it.
   */
  const close = async (): Promise<void> => {
    setPending(true)
    setError(undefined)
    const written = await controller.resolveOpenQuestion(task.id, question.id)
    setPending(false)
    if (!written) {
      setError(controller.getSnapshot().transportError ?? t('detail.runResults.question.comment.failed'))
      return
    }
    onClose()
  }

  return (
    <QuestionModalShell
      ariaLabel={t('detail.runResults.question.explanation.title')}
      title={t('detail.runResults.question.explanation.title')}
      {...(error === undefined ? {} : { error })}
      pending={pending}
      phase={phase}
      onClose={onClose}
      actions={(
        <>
          <button
            type="button"
            className={css.ghostButton}
            disabled={pending}
            data-run-explanation-save=""
            onClick={() => { void save() }}
          >
            {t('detail.runResults.question.explanation.save')}
          </button>
          <button
            type="button"
            className={css.ghostButton}
            disabled={pending}
            data-run-explanation-close=""
            onClick={() => { void close() }}
          >
            {t('detail.runResults.question.explanation.close')}
          </button>
          <button
            type="button"
            className={css.primaryButton}
            disabled={pending}
            data-run-explanation-escalate=""
            onClick={() => { onEscalate(question) }}
          >
            {t('detail.runResults.question.explanation.escalate')}
          </button>
        </>
      )}
    >
      <p className={css.detailText} data-run-question-text={question.id}>
        {question.text}
      </p>
      {explanation.trim() === ''
        ? <p className={css.detailMeta} data-run-explanation-empty="">{t('detail.runResults.question.explanation.empty')}</p>
        : <p className={css.runResultExplanation} data-run-explanation-text="">{explanation}</p>}
    </QuestionModalShell>
  )
}
