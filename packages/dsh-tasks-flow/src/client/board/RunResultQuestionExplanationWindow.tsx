/**
 * The window of the explanation a run wrote on one open question.
 *
 * An explanation is the model's own voice, and it is not a decision: it never
 * closes the question and it never becomes the position of the board. The
 * window is where a person reads it and says what happens to IT, and it carries
 * three actions and nothing else:
 *
 * - add the explanation to the comments, so the card keeps a line pointing at
 *   it — the line is ONE link, never a copy of the text: the explanation stays
 *   in this window and the comment opens it on click. Once, because the same
 *   explanation linked twice says nothing new: after the first accepted write
 *   the button is gone, and it does not come back while the card already
 *   carries the link (or, on the older cards, the whole text as a comment);
 * - delete the explanation, when it says nothing worth keeping: the entry
 *   leaves the question and the row offers the Explain run again;
 * - change the main question, when the explanation settled what the question
 *   was really about: its text becomes the question's own and the entry leaves.
 *
 * Closing and escalating the question are NOT actions of this window: the main
 * block of the question carries them, and the window only closes itself.
 *
 * The window is portalled to the document body: it opens above a card, and a
 * card that is being hovered carries a transform, which would make a fixed
 * backdrop its own containing block.
 */
import { useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import type { CardOpenQuestion, TaskRecord } from '../../core/tasks.ts'
import { questionEntryRuns, questionFullText } from '../../core/tasks.ts'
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
  /** The id of the explanation entry; the added line links to it. */
  explanationEntryId?: string
  /** Which leg of the enter/exit motion pair the surface is on. */
  phase?: OverlayPhase
  /** Close the window. */
  onClose: () => void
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
  explanationEntryId,
  phase = 'open',
  onClose,
}: RunResultQuestionExplanationWindowProps) {
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  // The explanation travels to the comments as a LINK, once. It is already
  // added when the card carries an operator line pointing at this very
  // explanation entry, so reopening the window cannot offer the duplicate a
  // second time either. The older cards carry the whole text as a plain
  // comment instead of a link: those still count as added, and the window
  // never re-offers them.
  const [added, setAdded] = useState(() => {
    const own = explanation.trim()
    return questionEntryRuns(question.entries).some(run =>
      (run.entry.kind === 'comment' || run.entry.kind === 'decision') && run.entry.author === 'operator' && (
        (explanationEntryId !== undefined && run.entry.linksExplanation === explanationEntryId)
        || (own !== '' && run.text.trim() === own)
      ))
  })

  /**
   * Keep the explanation on the card as a comment of the operator.
   *
   * The person decides to keep it, so it is their comment — but it is not a
   * decision, and it is not the wall of text either: the comment is the single
   * line that links to THIS explanation entry, and the click opens this window
   * again. After the accepted write the button is gone; the window stays open
   * for the other two actions.
   */
  const save = async (): Promise<void> => {
    if (explanationEntryId === undefined || explanation.trim() === '') return
    setPending(true)
    setError(undefined)
    const written = await controller.commentOpenQuestion(
      task.id,
      question.id,
      t('detail.runResults.question.explanation.link'),
      false,
      explanationEntryId,
    )
    setPending(false)
    if (!written) {
      setError(controller.getSnapshot().transportError ?? t('detail.runResults.question.comment.failed'))
      return
    }
    setAdded(true)
  }

  /**
   * Take the explanation away: it says nothing worth keeping, and the question
   * offers the Explain run again.
   */
  const remove = async (): Promise<void> => {
    setPending(true)
    setError(undefined)
    const written = await controller.deleteOpenQuestionExplanation(task.id, question.id)
    setPending(false)
    if (!written) {
      setError(controller.getSnapshot().transportError ?? t('detail.runResults.question.comment.failed'))
      return
    }
    onClose()
  }

  /**
   * Make the explanation the question itself: it settled what the question was
   * really about, so its text replaces the original one.
   */
  const promote = async (): Promise<void> => {
    setPending(true)
    setError(undefined)
    const written = await controller.replaceQuestionWithExplanation(task.id, question.id)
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
      phase={phase}
      onClose={onClose}
      cancelLabel={t('detail.runResults.question.explanation.closeWindow')}
      actions={(
        <>
          {!added && explanationEntryId !== undefined && explanation.trim() !== '' && (
            <button
              type="button"
              className={css.ghostButton}
              disabled={pending}
              data-run-explanation-save=""
              onClick={() => { void save() }}
            >
              {t('detail.runResults.question.explanation.save')}
            </button>
          )}
          <button
            type="button"
            className={css.ghostButton}
            disabled={pending}
            data-run-explanation-delete=""
            onClick={() => { void remove() }}
          >
            {t('detail.runResults.question.explanation.delete')}
          </button>
          <button
            type="button"
            className={css.primaryButton}
            disabled={pending}
            data-run-explanation-promote=""
            onClick={() => { void promote() }}
          >
            {t('detail.runResults.question.explanation.promote')}
          </button>
        </>
      )}
    >
      {/* The window is where a person reads the matter, so it shows the question
          whole: a text the board had to carry into the history is read back here
          rather than as the piece that happened to fit the limit. */}
      <p className={css.detailText} data-run-question-text={question.id}>
        {questionFullText(question)}
      </p>
      {explanation.trim() === ''
        ? <p className={css.detailMeta} data-run-explanation-empty="">{t('detail.runResults.question.explanation.empty')}</p>
        : <p className={css.runResultExplanation} data-run-explanation-text="">{explanation}</p>}
    </QuestionModalShell>
  )
}
