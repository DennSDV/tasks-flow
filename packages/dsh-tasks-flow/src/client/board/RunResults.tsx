/**
 * The card's run results: what each of its runs produced.
 *
 * A card keeps a history of its runs (`TaskRecord.runResults`), and this
 * section is where that history is read. It sits right after the card's
 * description — the results answer the question the description raises — and
 * it is NOT folded: the reader of a card comes for two things, the outcome of
 * the last run and the questions that still wait for a decision, and both must
 * be there without a click.
 *
 * The section therefore reads in three blocks:
 *
 * - the OUTCOME of the last run (its short outcome, and where that outcome
 *   came from: the record's own text, or the first line of the report a run
 *   wrote before the short outcome existed);
 * - the QUESTIONS the card's runs left for a person — always outside the
 *   history. The ones that still wait for a decision are listed in full, each
 *   with its own actions: a question that waits for a decision must be seen
 *   even when the history is not opened. The ones that no longer wait — closed
 *   or escalated — stay on the card and fold away under them, so the reader
 *   still finds what was asked without the answered questions pushing the open
 *   ones down. A card with no open question reads its whole question history as
 *   one folded line: the total and the count of every state;
 * - the HISTORY of the runs, one line per run: when it happened, what it
 *   achieved, and how many questions, files and commits it left behind.
 *
 * Everything that does not fit in one line lives in the windows that already
 * exist: the whole prompt (`PromptWindow.tsx`), the changed files and the
 * commits (`RunResultFilesWindow.tsx`), and the editor for the text a human
 * may rewrite (`RunResultEditorModal.tsx`).
 *
 * Deliberately adds no new `data-dsh-part` value: the part enum belongs to the
 * cross-repository semantic-attribute contract, which has no value for this
 * block yet.
 */
import { useId, useMemo, useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import {
  latestRunResult, openQuestionsOf, questionBreakdown, settledQuestionsOf,
} from '../../core/card-results.ts'
import type { CardOpenQuestion, RunResultRecord, TaskRecord } from '../../core/tasks.ts'
import { runResultOutcome } from '../../core/tasks.ts'
import { t, type TasksFlowKey } from '../locales.ts'
import css from '../board.module.css'
import { ClampedMarkdown } from './ClampedMarkdown.tsx'
import { FoldSection } from './FoldSection.tsx'
import { questionSummaryLine } from './question-summary.ts'
import { usePresence } from './overlay.tsx'
import { PromptWindow } from './PromptWindow.tsx'
import { RunResultEditorModal } from './RunResultEditorModal.tsx'
import { RunResultEscalateModal } from './RunResultEscalateModal.tsx'
import { RunResultFilesWindow } from './RunResultFilesWindow.tsx'
import { cardNumberTitle, shortCardTitle } from './card-view.ts'
import { formatHostTimestamp } from './TaskCard.tsx'

/** Order the records are listed in. */
type RunResultOrder = 'newest' | 'oldest'

/**
 * The word each state of a question wears beside its text.
 *
 * The three states are one vocabulary: a question that waits, a question a
 * person closed and a question that became a card. The card keeps a closed
 * question as a record of what was asked, so the state has to be readable — a
 * row without its word would read as a question nobody answered.
 */
const QUESTION_STATE_KEY: Record<CardOpenQuestion['status'], TasksFlowKey> = {
  open: 'detail.runResults.question.mark',
  resolved: 'detail.runResults.question.resolved',
  escalated: 'detail.runResults.question.escalated',
}

/** Lines of the prompt kept in the collapsed preview of a record. */
const PROMPT_PREVIEW_LINES = 3
/** Lines of the prompt shown in the hover hint of the preview. */
const PROMPT_HINT_LINES = 12
/** Longest hover hint of the prompt preview, in characters. */
const PROMPT_HINT_MAX_CHARS = 800

/**
 * The head of a text, cut at a line boundary.
 * @param text - the text to cut.
 * @param lines - how many lines to keep.
 * @returns the first lines of the text.
 */
function headLines(text: string, lines: number): string {
  return text.split('\n').slice(0, lines).join('\n')
}

/**
 * The hover hint of the prompt preview: a slightly longer fragment than the
 * preview shows, and never the whole snapshot — a hint is not a document.
 * @param prompt - the prompt snapshot.
 * @returns the fragment the hint shows.
 */
function promptHint(prompt: string): string {
  const head = headLines(prompt, PROMPT_HINT_LINES)
  return head.length > PROMPT_HINT_MAX_CHARS ? head.slice(0, PROMPT_HINT_MAX_CHARS) : head
}

/**
 * The folded preview of one run's prompt.
 *
 * The preview shows the first lines, the hover shows a longer fragment, and
 * the click opens the prompt in the prompt window. The heading opens it too:
 * a reader who wants the whole prompt should not have to hit the preview
 * text itself.
 */
function RunResultPrompt({ prompt, onOpen }: { prompt: string; onOpen: () => void }) {
  const preview = useMemo(() => headLines(prompt, PROMPT_PREVIEW_LINES), [prompt])
  const hint = useMemo(() => promptHint(prompt), [prompt])
  return (
    <div className={css.runResultPrompt}>
      <button
        type="button"
        className={css.runResultPromptLabel}
        aria-label={t('detail.runResults.prompt.openHeading')}
        onClick={onOpen}
      >
        {t('detail.runResults.prompt')}
      </button>
      <button
        type="button"
        className={css.runResultPromptPreview}
        title={hint}
        aria-label={t('detail.runResults.prompt.open')}
        onClick={onOpen}
      >
        {preview}
      </button>
    </div>
  )
}

/**
 * One question the card's runs left for a person, in whatever state it ended.
 *
 * A question that still waits for a decision is marked as such and carries its
 * own actions: closing it (it stays on the card, marked as closed, and folds
 * away with the other answered ones) and escalating it (the question becomes a
 * card of its own — the card creation itself arrives with the escalation step,
 * so this surface only offers the action). A question that no longer waits says
 * what it became instead: closed, or escalated to the card that took it over.
 */
function RunResultQuestion({
  question,
  editable,
  onResolve,
  onEscalate,
  escalatedCard,
  onOpenEscalatedCard,
}: {
  question: CardOpenQuestion
  /** Whether the card still accepts a write (an archived card does not). */
  editable: boolean
  /** Close the question. */
  onResolve: (question: CardOpenQuestion) => void
  /** Ask for the question to become a card of its own. */
  onEscalate: (question: CardOpenQuestion) => void
  /** The card the question became, when it was escalated. */
  escalatedCard?: TaskRecord
  /** Open the card the question became. */
  onOpenEscalatedCard?: (cardId: string) => void
}) {
  const state = QUESTION_STATE_KEY[question.status]
  return (
    <li className={css.runResultQuestion} data-run-question={question.id} data-state={question.status}>
      <span className={css.runResultQuestionMark} aria-hidden="true">
        {question.status === 'open' ? '!' : null}
      </span>
      <span className={css.runResultQuestionText}>{question.text}</span>
      {question.source === 'review' && (
        // A remark of the review is a question of the card like any other, and
        // the mark says who raised it: the work asked, or the reviewer did.
        <span className={css.runResultQuestionState} data-source="review">
          {t('detail.runResults.question.source.review')}
        </span>
      )}
      <span className={css.runResultQuestionState} data-state={question.status}>{t(state)}</span>
      {question.status === 'escalated' && escalatedCard !== undefined && (
        <button
          type="button"
          className={`${css.linkButton} ${css.runResultEscalatedLink}`}
          data-run-escalated-card={escalatedCard.id}
          // The whole title stays on the link; the label itself is short, so
          // the link never leaves the row it sits in.
          title={cardNumberTitle(escalatedCard, escalatedCard.title)}
          aria-label={`${t('detail.runResults.question.escalated.card')}: ${cardNumberTitle(escalatedCard, escalatedCard.title)}`}
          onClick={() => { onOpenEscalatedCard?.(escalatedCard.id) }}
        >
          {t('detail.runResults.question.escalated.card')}: {shortCardTitle(escalatedCard, escalatedCard.title)}
        </button>
      )}
      {editable && question.status === 'open' && (
        <span className={css.runResultQuestionActions}>
          <button
            type="button"
            className={css.ghostButton}
            data-run-question-escalate={question.id}
            onClick={() => { onEscalate(question) }}
          >
            {t('detail.runResults.question.escalate')}
          </button>
          <button
            type="button"
            className={css.ghostButton}
            data-run-question-resolve={question.id}
            onClick={() => { onResolve(question) }}
          >
            {t('detail.runResults.question.resolve')}
          </button>
        </span>
      )}
    </li>
  )
}

/**
 * One recorded run result: a folded head of one line, and a body with the
 * whole report, the steps, the counters and the prompt.
 */
function RunResultRow({
  record,
  taskId,
  timeZone,
  controller,
  editable,
}: {
  record: RunResultRecord
  /** The card that holds the record; the editor writes back to it. */
  taskId: string
  timeZone?: string
  controller: BoardController
  /** Whether the card still accepts an edit (an archived card does not). */
  editable: boolean
}) {
  const [open, setOpen] = useState(false)
  const [promptOpen, setPromptOpen] = useState(false)
  const [filesOpen, setFilesOpen] = useState(false)
  const [editorOpen, setEditorOpen] = useState(false)
  const presence = usePresence(open)
  const promptPresence = usePresence(promptOpen)
  const filesPresence = usePresence(filesOpen)
  const editorPresence = usePresence(editorOpen)
  const bodyId = useId()
  const outcome = useMemo(() => runResultOutcome(record) ?? '', [record])
  // The whole report of a run, when it says more than the visible outcome:
  // a run that predates the short outcome wrote a report of several lines,
  // and the reader may still want to read it (the outcome is only its head).
  const report = record.summary?.trim() ?? ''
  const hasReport = report !== '' && report !== outcome
  const prompt = record.prompt?.trim() ?? ''
  // The counters are the way into the files and the commits. A run that
  // touched neither has nothing to open, so it shows no counters at all.
  const hasDetails = record.files.length > 0 || record.commits.length > 0
  // The line of the history is one line: the time, the outcome and the counts
  // the reader scans for. Everything else is behind the click.
  const questions = record.raisedQuestions?.length ?? 0
  return (
    <li className={css.runResultRow} data-run-result={record.id}>
      <button
        type="button"
        className={css.runResultHead}
        aria-expanded={open}
        aria-controls={bodyId}
        onClick={() => { setOpen(!open) }}
      >
        <span className={css.runResultTime}>{formatHostTimestamp(record.createdAt, timeZone)}</span>
        <span className={css.runResultPreview}>{outcome}</span>
        {questions > 0 && (
          <span className={css.runResultCounter} data-run-counter="questions">
            {t('detail.runResults.row.questions', { count: String(questions) })}
          </span>
        )}
        {record.files.length > 0 && (
          <span className={css.runResultCounter} data-run-counter="files">
            {t('detail.runResults.row.files', { count: String(record.files.length) })}
          </span>
        )}
        {record.commits.length > 0 && (
          <span className={css.runResultCounter} data-run-counter="commits">
            {t('detail.runResults.row.commits', { count: String(record.commits.length) })}
          </span>
        )}
        <span className={css.runResultChevron} data-open={open} aria-hidden="true" />
      </button>
      {presence.mounted && (
        <div className={css.runResultBody} id={bodyId} data-state={presence.phase}>
          <p className={css.runResultSummary}>{outcome}</p>
          {hasReport && (
            <div className={css.runResultReport} data-run-report="">
              <span className={css.runResultReportLabel}>{t('detail.runResults.report')}</span>
              <p className={css.runResultReportText}>{report}</p>
            </div>
          )}
          {record.steps.length > 0 && (
            <ol className={css.runResultSteps}>
              {record.steps.map((step, index) => <li key={`${record.id}-step-${index}`}>{step}</li>)}
            </ol>
          )}
          {hasDetails && (
            <button
              type="button"
              className={css.runResultCountsButton}
              aria-label={t('detail.runResults.files.open')}
              onClick={() => { setFilesOpen(true) }}
            >
              {t('detail.runResults.counts', {
                files: String(record.files.length),
                commits: String(record.commits.length),
              })}
            </button>
          )}
          {prompt !== '' && (
            <RunResultPrompt prompt={prompt} onOpen={() => { setPromptOpen(true) }} />
          )}
          {editable && (
            <div className={css.runResultActions}>
              <button
                type="button"
                className={css.ghostButton}
                onClick={() => { setEditorOpen(true) }}
              >
                {t('detail.runResults.edit')}
              </button>
            </div>
          )}
        </div>
      )}
      {promptOpen && promptPresence.mounted && (
        <PromptWindow
          prompt={prompt}
          phase={promptPresence.phase}
          sessionId={record.sessionId}
          onOpenSession={sessionId => { controller.openSession(sessionId) }}
          onClose={() => { setPromptOpen(false) }}
        />
      )}
      {filesOpen && filesPresence.mounted && (
        <RunResultFilesWindow
          files={record.files}
          commits={record.commits}
          phase={filesPresence.phase}
          onClose={() => { setFilesOpen(false) }}
        />
      )}
      {editorOpen && editorPresence.mounted && (
        <RunResultEditorModal
          controller={controller}
          taskId={taskId}
          record={record}
          phase={editorPresence.phase}
          onClose={() => { setEditorOpen(false) }}
        />
      )}
    </li>
  )
}

/**
 * The card's run results: the outcome of the last run, the questions that
 * wait for a decision, the expectation the card made and the history of its
 * runs.
 * @param props - the card and the time zone its timestamps are read in.
 * @returns the section with the card's recorded results.
 */
export function RunResultsSection({
  task,
  timeZone,
  controller,
}: {
  task: TaskRecord
  timeZone?: string
  /** The board controller; the editor and the question actions write through it. */
  controller: BoardController
}) {
  const [order, setOrder] = useState<RunResultOrder>('newest')
  // The question the operator asked to escalate: the escalation window asks
  // what kind of card the question becomes, and the write that follows is the
  // escalation itself (the card is created and the question is marked in one
  // step), so there is no second confirmation to ask for.
  const [escalation, setEscalation] = useState<CardOpenQuestion | undefined>(undefined)
  const escalationPresence = usePresence(escalation !== undefined)
  const records = task.runResults
  // Newest first by default: the run that just happened is the one a reader
  // came for. The toggle is a view choice, so it lives in the browser alone.
  const sorted = useMemo(() => {
    const copy = [...(records ?? [])]
    copy.sort((left, right) => {
      if (left.createdAt !== right.createdAt) {
        return order === 'newest' ? right.createdAt - left.createdAt : left.createdAt - right.createdAt
      }
      return left.id.localeCompare(right.id)
    })
    return copy
  }, [records, order])
  const count = records?.length ?? 0
  // The outcome of the last run is what the reader came for: the newest
  // record that says something.
  const latest = useMemo(() => latestRunResult(task), [task])
  const outcome = latest === undefined ? '' : (runResultOutcome(latest) ?? '')
  const questions = useMemo(() => openQuestionsOf(task), [task])
  // The questions that no longer wait: the ones a person closed and the ones
  // that became a card of their own. They stay on the card — closing a question
  // is an answer, not an erasure — and they fold away under the open ones, so
  // the answered questions never push the waiting ones down.
  const settled = useMemo(() => settledQuestionsOf(task), [task])
  // The line the folded head carries: the total and the count of every state.
  // It is read off the card's own questions, so the summary can never disagree
  // with the rows it folds away.
  const counts = useMemo(() => questionBreakdown(task), [task])
  const asking = t('detail.runResults.questions')
  const settledSummary = questionSummaryLine({
    total: settled.length,
    resolved: counts.resolved,
    escalated: counts.escalated,
  })
  const allSummary = questionSummaryLine(counts)
  const cards = controller.getSnapshot().tasks
  // An archived card is immutable as a whole, so it offers no edit control.
  const editable = task.archivedAt === undefined
  const expected = task.expectedResult?.trim() ?? ''
  const resolve = (question: CardOpenQuestion): void => {
    void controller.resolveOpenQuestion(task.id, question.id)
  }
  // One row of the folded part: a question that no longer waits. It carries no
  // actions — closing and escalating are decisions, and these are decided —
  // but an escalated question still links to the card that took it over.
  const settledRow = (question: CardOpenQuestion): JSX.Element => (
    <RunResultQuestion
      key={question.id}
      question={question}
      editable={editable}
      onResolve={resolve}
      onEscalate={picked => { setEscalation(picked) }}
      {...(question.escalatedCardId === undefined
        ? {}
        : { escalatedCard: cards.find(card => card.id === question.escalatedCardId) })}
      onOpenEscalatedCard={cardId => { controller.openTask(cardId) }}
    />
  )
  return (
    <section className={css.detailSection} data-run-results="">
      <h4>{t('detail.runResults')}</h4>

      {/* What the last run achieved. The visible part of a run is never empty:
          a record that carries no short outcome falls back to the first line
          of the report it wrote. */}
      <div className={css.runResultOutcome} data-run-outcome="">
        <h5 className={css.runResultBlockTitle}>{t('detail.runResults.outcome')}</h5>
        {latest === undefined
          ? <p className={css.runResultOutcomeText}>{t('detail.runResults.outcome.empty')}</p>
          : (
            <>
              <p className={css.runResultOutcomeText}>{outcome}</p>
              <p className={css.runResultOutcomeTime}>
                {t('detail.runResults.outcome.lastRun', { time: formatHostTimestamp(latest.createdAt, timeZone) })}
              </p>
            </>
          )}
      </div>

      {/* The questions the card's runs left for a person. They live outside the
          history: a question that waits for a decision must be seen even when
          the history is not opened. The ones that no longer wait stay on the
          card too, folded away under them — closing a question answers it, it
          does not erase what was asked. */}
      {counts.total > 0 && (
        <div
          className={css.runResultQuestions}
          data-run-questions=""
          data-count={String(counts.total)}
          data-open={String(counts.open)}
        >
          {questions.length === 0 ? (
            /* Nothing waits: the whole question history reads as one folded
               line — the total and the count of every state it holds. */
            <FoldSection title={asking} summary={allSummary} hint={allSummary}>
              <ul className={css.runResultQuestionList}>
                {settled.map(question => settledRow(question))}
              </ul>
            </FoldSection>
          ) : (
            <>
              <h5 className={css.runResultBlockTitle}>
                {t('detail.runResults.questions.count', { count: String(questions.length) })}
              </h5>
              <ul className={css.runResultQuestionList}>
                {questions.map(question => (
                  <RunResultQuestion
                    key={question.id}
                    question={question}
                    editable={editable}
                    onResolve={resolve}
                    onEscalate={picked => { setEscalation(picked) }}
                  />
                ))}
              </ul>
              {settled.length > 0 && (
                <FoldSection
                  title={t('detail.runResults.questions.settled')}
                  summary={settledSummary}
                  hint={settledSummary}
                >
                  <ul className={css.runResultQuestionList}>
                    {settled.map(question => settledRow(question))}
                  </ul>
                </FoldSection>
              )}
            </>
          )}
        </div>
      )}

      {escalation !== undefined && escalationPresence.mounted && (
        <RunResultEscalateModal
          controller={controller}
          task={task}
          question={escalation}
          phase={escalationPresence.phase}
          onClose={() => { setEscalation(undefined) }}
        />
      )}

      {/* What the card promised: it belongs beside the outcome and the
          questions, because that is where the reader asks "did it work, and
          what is still open". */}
      {expected !== '' && (
        <div className={css.runResultExpected} data-dsh-part="expected-result">
          <h5 className={css.runResultBlockTitle}>{t('detail.expectedResult')}</h5>
          <ClampedMarkdown source={expected} />
        </div>
      )}

      {/* The history of the runs: one line per run, the details behind the
          click. */}
      <div className={css.runResultHistory} data-run-history="">
        <h5 className={css.runResultBlockTitle}>
          {t('detail.runResults.history.count', { count: String(count) })}
        </h5>
        {count === 0
          ? <p className={css.detailText}>{t('detail.runResults.empty')}</p>
          : (
            <>
              {count > 1 && (
                <div className={css.runResultSort} role="group" aria-label={t('detail.runResults.sort')}>
                  <button
                    type="button"
                    className={css.runResultSortButton}
                    aria-pressed={order === 'newest'}
                    onClick={() => { setOrder('newest') }}
                  >
                    {t('detail.runResults.sort.newest')}
                  </button>
                  <button
                    type="button"
                    className={css.runResultSortButton}
                    aria-pressed={order === 'oldest'}
                    onClick={() => { setOrder('oldest') }}
                  >
                    {t('detail.runResults.sort.oldest')}
                  </button>
                </div>
              )}
              <ul className={css.runResultList}>
                {sorted.map(record => (
                  <RunResultRow
                    key={record.id}
                    record={record}
                    taskId={task.id}
                    timeZone={timeZone}
                    controller={controller}
                    editable={editable}
                  />
                ))}
              </ul>
            </>
          )}
      </div>
    </section>
  )
}
