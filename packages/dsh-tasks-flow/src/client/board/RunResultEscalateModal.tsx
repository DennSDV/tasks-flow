/**
 * The escalation window of one open question.
 *
 * The question waits for a decision, and the escalation IS that decision: the
 * window asks what kind of card the question becomes, and the answer creates
 * the card and marks the question in one write. There is no second
 * confirmation — the result (the card that was created and the question that
 * now points at it) is on the card as soon as the write is confirmed.
 *
 * The window offers the four kinds a question may become — a task, a defect, a
 * feature and a research card — and it marks the one that has no place here: a
 * task hangs under a feature, so a question of a card that stands outside
 * every feature cannot become one. A defect, a feature and a research card
 * stand at the root, because the board's kinds own nothing but tasks.
 *
 * It also asks for the operator's own words: the text of the question goes
 * into the description of the new card alone, and the title and the prompt of
 * that card are built from what the operator writes here and from the kind
 * they pick.
 *
 * The modal is portalled to the document body: it opens above a card, and a
 * card that is being hovered carries a transform, which would make a fixed
 * backdrop its own containing block.
 */
import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { BoardController } from '../../core/controller.ts'
import { mergeForbidden } from '../../core/card-kind.ts'
import { escalationFeatureId, type EscalationCardType } from '../../core/use-cases/task-escalation.ts'
import { typeHintKeyOfType } from '../../core/task-type.ts'
import type { CardOpenQuestion, TaskRecord } from '../../core/tasks.ts'
import { t, type TasksFlowKey } from '../locales.ts'
import css from '../board.module.css'
import { ExpandableTextarea } from './ExpandableTextarea.tsx'
import { QuestionGateFields, DEFAULT_QUESTION_GATES, type QuestionGateValues } from './QuestionGateFields.tsx'
import { ModalShell } from './TaskForm.tsx'
import type { OverlayPhase } from './overlay.tsx'

/** The kinds a question may be escalated into. */
export const ESCALATION_TYPES: readonly EscalationCardType[] = ['task', 'bug', 'feature', 'research']

/** The escalation window's props. */
export interface RunResultEscalateModalProps {
  /** The board controller; it owns the escalation write. */
  controller: BoardController
  /** The card the question belongs to. */
  task: TaskRecord
  /** The question to escalate. */
  question: CardOpenQuestion
  /** Which leg of the enter/exit motion pair the surface is on. */
  phase?: OverlayPhase
  /** Close the window; the write is already confirmed when it is called. */
  onClose: () => void
}

/**
 * The window that asks what kind of card a question becomes.
 * @param props - the controller, the card and the question.
 * @returns the portalled window.
 */
export function RunResultEscalateModal({
  controller,
  task,
  question,
  phase = 'open',
  onClose,
}: RunResultEscalateModalProps) {
  const tasks = controller.getSnapshot().tasks
  // The feature the source card hangs under: a task of the new card joins it,
  // and without such a feature the task kind has no place on the board.
  const featureId = escalationFeatureId(tasks, task)
  const [kind, setKind] = useState<EscalationCardType>(featureId === undefined ? 'bug' : 'task')
  const [words, setWords] = useState('')
  const [gates, setGates] = useState<QuestionGateValues>(DEFAULT_QUESTION_GATES)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState<string | undefined>(undefined)
  // The gates of the new card are its permanent settings, and a kind whose
  // work never reaches the base branch has nothing to judge: a research card
  // is never reviewed and never tested, so the window offers no gate at all
  // rather than a switch the Host would ignore.
  const gatesAvailable = !mergeForbidden(kind)

  /**
   * Create the card the question becomes and close the window.
   *
   * The write is one action: the Host creates the card and marks the question
   * in the same step, so a card that was created is never a question that
   * still waits.
   */
  const submit = async (): Promise<void> => {
    setPending(true)
    setError(undefined)
    const written = await controller.escalateOpenQuestion(task.id, question.id, kind, words, gatesAvailable
      ? {
        needReview: gates.needReview,
        reviewLevel: gates.reviewLevel,
        testMode: gates.testMode,
        testAutoFix: gates.testAutoFix,
      }
      : {})
    setPending(false)
    if (!written) {
      setError(controller.getSnapshot().transportError ?? t('detail.runResults.question.escalate.failed'))
      return
    }
    onClose()
  }

  const body = (
    <ModalShell
      ariaLabel={t('detail.runResults.question.escalate.title')}
      title={t('detail.runResults.question.escalate.title')}
      error={error}
      pending={pending}
      submitLabel={t('detail.runResults.question.escalate.submit')}
      onSubmit={() => { void submit() }}
      onClose={onClose}
      phase={phase}
    >
      <p className={css.detailText} data-run-escalate-question={question.id}>
        {question.text}
      </p>
      <label className={css.field}>
        <span className={css.fieldLabel}>{t('detail.runResults.question.escalate.words')}</span>
        <ExpandableTextarea
          className={css.input}
          rows={3}
          value={words}
          data-run-escalate-words=""
          placeholder={t('detail.runResults.question.escalate.wordsPlaceholder')}
          spellCheck={false}
          onChange={event => { setWords(event.target.value); setError(undefined) }}
        />
      </label>
      <section className={css.field} data-dsh-part="escalation-type">
        <span className={css.fieldLabel}>{t('detail.runResults.question.escalate.kind')}</span>
        <div className={css.typeChoices} role="group" aria-label={t('detail.runResults.question.escalate.kind')}>
          {ESCALATION_TYPES.map(option => {
            const unavailable = option === 'task' && featureId === undefined
            return (
              <button
                key={option}
                type="button"
                className={css.typeChoice}
                data-run-escalate-kind={option}
                data-available={unavailable ? 'false' : 'true'}
                aria-pressed={kind === option}
                disabled={unavailable}
                onClick={() => { setKind(option) }}
              >
                <span className={css.typeChoiceLabel}>{t(`type.${option}` as TasksFlowKey)}</span>
                <span className={css.typeChoiceHint}>
                  {unavailable
                    ? t('detail.runResults.question.escalate.taskUnavailable')
                    : t(typeHintKeyOfType(option) as TasksFlowKey)}
                </span>
              </button>
            )
          })}
        </div>
      </section>
      {gatesAvailable
        ? (
          <QuestionGateFields
            gates={gates}
            title={t('detail.runResults.question.escalate.gates')}
            hint={t('detail.runResults.question.gates.hint')}
            disabled={pending}
            onChange={patch => { setGates(current => ({ ...current, ...patch })) }}
          />
        )
        : (
          <p className={css.detailMeta} data-run-escalate-gates-unavailable="">
            {t('detail.runResults.question.escalate.gatesUnavailable')}
          </p>
        )}
      <p className={css.fieldHint}>{t('detail.runResults.question.escalate.hint')}</p>
    </ModalShell>
  )

  if (typeof document === 'undefined') return body
  return createPortal(body, document.body)
}
