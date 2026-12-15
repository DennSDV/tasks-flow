/**
 * The dialog that writes the operator's own words on one open question.
 *
 * A comment is the person's voice: it is the only thing that makes a question
 * "answered by a human", and the board trusts it enough to carry it into the
 * card the question is escalated into and into the briefs of the next run.
 *
 * The dialog asks for the text and offers one switch: whether the comment is
 * saved as an ARCHITECTURAL DECISION. That flag is the person's own mark, so
 * it is never set by the model — the board refuses such an attempt by name.
 */
import { useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import type { CardOpenQuestion, TaskRecord } from '../../core/tasks.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { ExpandableTextarea } from './ExpandableTextarea.tsx'
import { QuestionModalShell } from './QuestionModalShell.tsx'
import type { OverlayPhase } from './overlay.tsx'

/** The comment dialog's props. */
export interface RunResultQuestionCommentModalProps {
  /** The board controller; it owns the comment write. */
  controller: BoardController
  /** The card the question belongs to. */
  task: TaskRecord
  /** The question to comment on. */
  question: CardOpenQuestion
  /** Which leg of the enter/exit motion pair the surface is on. */
  phase?: OverlayPhase
  /** Close the dialog; the write is already confirmed when it is called. */
  onClose: () => void
}

/**
 * The dialog that writes a comment on one question.
 * @param props - the controller, the card and the question.
 * @returns the portalled dialog.
 */
export function RunResultQuestionCommentModal({
  controller,
  task,
  question,
  phase = 'open',
  onClose,
}: RunResultQuestionCommentModalProps) {
  const [text, setText] = useState('')
  const [decision, setDecision] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)

  /**
   * Hand the comment to the board.
   *
   * The flag travels with the text, and the board decides whether it may be
   * set: the operator may, the model may not.
   */
  const submit = async (): Promise<void> => {
    if (text.trim() === '') {
      setError(t('detail.runResults.question.comment.required'))
      return
    }
    setPending(true)
    setError(undefined)
    const written = await controller.commentOpenQuestion(task.id, question.id, text, decision)
    setPending(false)
    if (!written) {
      setError(controller.getSnapshot().transportError ?? t('detail.runResults.question.comment.failed'))
      return
    }
    onClose()
  }

  return (
    <QuestionModalShell
      ariaLabel={t('detail.runResults.question.comment.title')}
      title={t('detail.runResults.question.comment.title')}
      {...(error === undefined ? {} : { error })}
      phase={phase}
      onClose={onClose}
      actions={(
        <button
          type="submit"
          className={css.primaryButton}
          disabled={pending}
          data-run-question-comment-submit=""
          onClick={() => { void submit() }}
        >
          {t('detail.runResults.question.comment.submit')}
        </button>
      )}
    >
      <p className={css.detailText} data-run-question-text={question.id}>
        {question.text}
      </p>
      <label className={css.field}>
        <span className={css.fieldLabel}>{t('detail.runResults.question.comment.text')}</span>
        <ExpandableTextarea
          className={css.input}
          rows={3}
          value={text}
          data-run-question-comment-text=""
          placeholder={t('detail.runResults.question.comment.textPlaceholder')}
          spellCheck={false}
          onChange={event => { setText(event.target.value); setError(undefined) }}
        />
      </label>
      <label className={css.scheduleToggle} title={t('detail.runResults.question.comment.decisionHint')}>
        <input
          type="checkbox"
          checked={decision}
          data-run-question-comment-decision=""
          disabled={pending}
          onChange={event => { setDecision(event.target.checked) }}
        />
        <span>{t('detail.runResults.question.comment.decision')}</span>
      </label>
      <p className={css.detailMeta}>{t('detail.runResults.question.comment.decisionHint')}</p>
    </QuestionModalShell>
  )
}
