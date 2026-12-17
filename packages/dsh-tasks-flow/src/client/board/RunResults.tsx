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
 * commits (`RunResultFilesWindow.tsx`), the editor for the text a human
 * may rewrite (`RunResultEditorModal.tsx`) and the windows of the questions
 * themselves — the explanation, the escalation into a session, the comment and
 * the explanation a run wrote.
 *
 * Deliberately adds no new `data-dsh-part` value: the part enum belongs to the
 * cross-repository semantic-attribute contract, which has no value for this
 * block yet.
 */
import { useId, useMemo, useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import {
  hasOperatorDecision, latestExplanationOf, latestRunResult, openQuestionsOf, questionBreakdown, settledQuestionsOf,
} from '../../core/card-results.ts'
import { cardNumberLabel } from '../../core/card-number.ts'
import type { CardOpenQuestion, QuestionEntry, RunResultRecord, TaskRecord } from '../../core/tasks.ts'
import { explanationRunById, questionCarriesText, questionEntryRuns, runResultOutcome } from '../../core/tasks.ts'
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
import { RunResultQuestionCommentModal } from './RunResultQuestionCommentModal.tsx'
import { RunResultQuestionExplainModal } from './RunResultQuestionExplainModal.tsx'
import { RunResultQuestionExplanationWindow } from './RunResultQuestionExplanationWindow.tsx'
import { RunResultQuestionSessionModal } from './RunResultQuestionSessionModal.tsx'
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

/**
 * The mark of the kind of the question.
 *
 * The kind is the model's own advice: it says whether the question asks for a
 * decision or only informs. The mark is advisory, so it reads as a chip and
 * never as a verdict.
 */
const QUESTION_KIND_KEY: Record<CardOpenQuestion['kind'], TasksFlowKey> = {
  decision: 'detail.runResults.question.kind.decision',
  info: 'detail.runResults.question.kind.info',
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
 * Scroll the board to one question of a card.
 *
 * The number of a question is an address: `#<card>/<question>` names the
 * question and nothing else, so following it must open the card and bring the
 * question into view. The scroll runs twice — once right away, and once in the
 * next frame, because the card may still be painting when the link is
 * followed.
 * @param questionId - the question to bring into view.
 */
function scrollToQuestion(questionId: string): void {
  const scroll = (): void => {
    const target = document.querySelector<HTMLElement>(`[data-run-question="${questionId}"]`)
    if (target === null) return
    if (typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'center' })
  }
  scroll()
  if (typeof requestAnimationFrame === 'function') requestAnimationFrame(scroll)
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
 * The history of one question: everything that was said about it.
 *
 * The history is folded away: it is the record of the question, not the
 * question itself, and a reader who came for the open questions must find
 * them without reading through what was already said.
 *
 * One row is one THING THAT WAS SAID. A long answer is stored in pieces under a
 * text limit, and a reader must not be asked to collect them: the row carries
 * the whole text of its run, so what was cut for storage is joined back here.
 */
function RunResultQuestionHistory({ question, onViewExplanation }: {
  question: CardOpenQuestion
  /** Open the window of one explanation the question carries, by its anchor. */
  onViewExplanation: (question: CardOpenQuestion, entryId?: string) => void
}) {
  // The history is where the person's words are read. The explanation of a run
  // is not one of them: it lives in its own window, and until a person adds it
  // to the comments its text shows here nowhere. What the person adds is a
  // single line that links to the window, not a copy of the wall of text.
  const runs = questionEntryRuns(question.entries).filter(({ entry }) => entry.kind !== 'explanation')
  if (runs.length === 0) return null
  const count = t('detail.runResults.question.history.count', { count: String(runs.length) })
  return (
    <FoldSection title={t('detail.runResults.question.history')} summary={count} hint={count}>
      <ol className={css.runResultQuestionHistory} data-run-question-history={question.id}>
        {runs.map(({ entry, text }: { entry: QuestionEntry; text: string }) => {
          // A line that links to an explanation opens the window of THAT
          // explanation: the anchor names the head entry of its run. When the
          // explanation has since been taken away, the line stands as the plain
          // comment it was written as.
          const linked = explanationRunById(question.entries, entry.linksExplanation)
          return (
            <li
              key={entry.id}
              className={css.runResultQuestionHistoryEntry}
              data-run-question-entry={entry.id}
              data-kind={entry.kind}
              data-author={entry.author}
            >
              <span className={css.runResultQuestionEntryKind} data-run-question-entry-kind={entry.carries === 'question' ? 'carries' : entry.kind}>
                {/* A piece of the question's own text is not something a person said
                    about it, so the history names it for what it is. */}
                {t(entry.carries === 'question' ? 'detail.runResults.question.entry.carries' : `detail.runResults.question.entry.${entry.kind}` as TasksFlowKey)}
              </span>
              <span
                className={css.runResultQuestionEntryAuthor}
                data-run-question-entry-author={entry.author}
              >
                {t(`detail.runResults.question.author.${entry.author}` as TasksFlowKey)}
              </span>
              {linked === undefined
                ? <span className={css.runResultQuestionEntryText}>{text}</span>
                : (
                  <button
                    type="button"
                    className={`${css.linkButton} ${css.runResultQuestionEntryText}`}
                    data-run-question-explanation-link={entry.id}
                    onClick={() => { onViewExplanation(question, entry.linksExplanation) }}
                  >
                    {t('detail.runResults.question.explanation.link')}
                  </button>
                )}
            </li>
          )
        })}
      </ol>
    </FoldSection>
  )
}

/**
 * One question the card's runs left for a person, in whatever state it ended.
 *
 * A question that still waits for a decision is marked as such and carries its
 * own actions: explaining it (the model says what it knows, in a run of its
 * own), escalating it into the session (the model acts on the operator's
 * instruction), escalating it into a card of its own, commenting on it and
 * closing it. A question that no longer waits says what it became instead:
 * closed, or escalated to the card that took it over — and it offers only the
 * two actions that still make sense for it: reopening it and commenting.
 *
 * Once an explanation of the question has arrived, its Explain button is
 * replaced in place by a Show explanation button that reopens the window of
 * that explanation. No separate row of buttons is ever added for the view: a
 * question that carries no Explain button of its own — one whose answer run is
 * still at work, one that no longer waits, or one on an archived card — gets
 * the same Show explanation button inside its actions instead.
 *
 * The row also carries the ADDRESS of the question (`#<card>/<question>`), the
 * advisory mark of its kind, the mark of a decision the person made, the
 * history of what was said about it and the escalations it went through. The
 * history sits right after the text of the question and before the actions, so
 * a reader weighs what was already said before reaching for a button.
 */
function RunResultQuestion({
  question,
  task,
  editable,
  answering,
  onResolve,
  onReopen,
  onEscalate,
  onExplain,
  onEscalateInSession,
  onComment,
  onViewExplanation,
  escalatedCard,
  onFindCard,
  onOpenEscalatedCard,
}: {
  question: CardOpenQuestion
  /** The card the question belongs to; it names the question's address. */
  task: TaskRecord
  /** Whether the card still accepts a write (an archived card does not). */
  editable: boolean
  /** Whether an answer run of this question is still at work. */
  answering: boolean
  /** Close the question. */
  onResolve: (question: CardOpenQuestion) => void
  /** Return the question to the open list. */
  onReopen: (question: CardOpenQuestion) => void
  /** Ask for the question to become a card of its own. */
  onEscalate: (question: CardOpenQuestion) => void
  /** Ask the model to explain the question. */
  onExplain: (question: CardOpenQuestion) => void
  /** Ask the model to act on the question inside a session. */
  onEscalateInSession: (question: CardOpenQuestion) => void
  /** Write the operator's own words on the question. */
  onComment: (question: CardOpenQuestion) => void
  /** Open the window of the explanation a run wrote (`entryId` links one). */
  onViewExplanation: (question: CardOpenQuestion, entryId?: string) => void
  /** The card the question became, when it was escalated. */
  escalatedCard?: TaskRecord
  /** Find a card of the board by its id. */
  onFindCard: (cardId: string) => TaskRecord | undefined
  /** Open the card the question became. */
  onOpenEscalatedCard?: (cardId: string) => void
}) {
  const state = QUESTION_STATE_KEY[question.status]
  const open = question.status === 'open'
  // The address of the question: the card it belongs to and its own number.
  // The number of the card is minted once, so the address points at the same
  // question for as long as the card lives.
  const address = typeof task.number === 'number'
    ? t('detail.runResults.question.number', {
      card: String(task.number),
      question: String(question.number),
    })
    : cardNumberLabel(question.number)
  // The escalations the question went through: each one names the card it
  // became, so a question that was escalated twice shows both cards.
  const escalations = question.entries.filter((entry: QuestionEntry) => entry.kind === 'escalation')
  const explanation = latestExplanationOf(question)
  return (
    <li className={css.runResultQuestion} data-run-question={question.id} data-state={question.status}>
      <div className={css.runResultQuestionHead}>
        <span className={css.runResultQuestionMark} aria-hidden="true">
          {open ? '!' : null}
        </span>
        <button
          type="button"
          className={`${css.linkButton} ${css.runResultQuestionNumber}`}
          data-run-question-number={question.id}
          title={t('detail.runResults.question.number.open', { number: address })}
          aria-label={t('detail.runResults.question.number.open', { number: address })}
          onClick={() => { scrollToQuestion(question.id) }}
        >
          {address}
        </button>
        <span className={css.runResultQuestionText}>{question.text}</span>
        {questionCarriesText(question) && (
          // The text of the question continues in its history rather than being
          // cut away: the row says where the rest of it lives.
          <span className={css.runResultQuestionState} data-run-question-carries={question.id}>
            {t('detail.runResults.question.text.carries')}
          </span>
        )}
        <span className={css.runResultQuestionKind} data-kind={question.kind}>
          {t(QUESTION_KIND_KEY[question.kind])}
        </span>
        {hasOperatorDecision(question) && (
          <span className={css.runResultQuestionDecision} data-run-question-decision={question.id}>
            {t('detail.runResults.question.decision')}
          </span>
        )}
        {question.source === 'review' && (
          // A remark of the review is a question of the card like any other, and
          // the mark says who raised it: the work asked, or the reviewer did.
          <span className={css.runResultQuestionState} data-source="review">
            {t('detail.runResults.question.source.review')}
          </span>
        )}
        <span className={css.runResultQuestionState} data-state={question.status}>{t(state)}</span>
      </div>

      {/* The history of what was said about the question comes right after its
          text: a reader weighing the actions below finds the comments first. */}
      <RunResultQuestionHistory question={question} onViewExplanation={onViewExplanation} />

      {/* The escalations of the question: a list, because a question may have
          been escalated more than once — it was reopened and escalated again. */}
      {escalations.length > 0 && (
        <div className={css.runResultQuestionEscalations} data-run-question-escalations={question.id}>
          <span className={css.runResultQuestionEscalationLabel}>
            {t('detail.runResults.question.escalations')} · {t('detail.runResults.question.escalations.count', { count: String(escalations.length) })}
          </span>
          <ul className={css.runResultQuestionEscalationList}>
            {escalations.map((entry: QuestionEntry) => {
              const card = entry.cardId === undefined ? undefined : onFindCard(entry.cardId)
              return (
                <li key={entry.id} data-run-question-escalation={entry.id} data-card={entry.cardId ?? ''}>
                  {card === undefined
                    ? <span className={css.runResultQuestionNote}>{entry.text}</span>
                    : (
                      <button
                        type="button"
                        className={`${css.linkButton} ${css.runResultEscalatedLink}`}
                        data-run-escalated-card={card.id}
                        title={cardNumberTitle(card, card.title)}
                        aria-label={`${t('detail.runResults.question.escalated.card')}: ${cardNumberTitle(card, card.title)}`}
                        onClick={() => { onOpenEscalatedCard?.(card.id) }}
                      >
                        {t('detail.runResults.question.escalated.card')}: {shortCardTitle(card, card.title)}
                      </button>
                    )}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {/* The card the question became: a question that was escalated points at
          the card that took it over. */}
      {question.status === 'escalated' && escalations.length === 0 && escalatedCard !== undefined && (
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

      {/* The view of the explanation never stands on a row of its own: it is a
          small button inside the actions — replacing Explain in place for a
          question that still waits, and joining the other actions for one that
          carries no Explain button (its answer run is at work, it no longer
          waits, or the card is archived). */}
      {(editable || explanation !== undefined) && (
        <span className={css.runResultQuestionActions} data-run-question-actions={question.id}>
          {editable && open && !answering && (
            <>
              {explanation === undefined
                ? (
                  <button
                    type="button"
                    className={css.ghostButton}
                    data-run-question-explain={question.id}
                    onClick={() => { onExplain(question) }}
                  >
                    {t('detail.runResults.question.explain')}
                  </button>
                )
                : (
                  // The explanation has arrived: the Explain button gives its
                  // place to Show explanation, which reopens the window of the
                  // explanation instead of asking for a new run.
                  <button
                    type="button"
                    className={css.ghostButton}
                    data-run-question-explanation={question.id}
                    onClick={() => { onViewExplanation(question, explanation?.id) }}
                  >
                    {t('detail.runResults.question.explain.show')}
                  </button>
                )}
              <button
                type="button"
                className={css.ghostButton}
                data-run-question-session={question.id}
                onClick={() => { onEscalateInSession(question) }}
              >
                {t('detail.runResults.question.escalateInSession')}
              </button>
            </>
          )}
          {explanation !== undefined && !(editable && open && !answering) && (
            // The same small button where there is no Explain to replace.
            <button
              type="button"
              className={css.ghostButton}
              data-run-question-explanation={question.id}
              onClick={() => { onViewExplanation(question, explanation?.id) }}
            >
              {t('detail.runResults.question.explain.show')}
            </button>
          )}
          {editable && open && (
            <button
              type="button"
              className={css.ghostButton}
              data-run-question-escalate={question.id}
              onClick={() => { onEscalate(question) }}
            >
              {t('detail.runResults.question.escalate')}
            </button>
          )}
          {editable && (
            <>
              <button
                type="button"
                className={css.ghostButton}
                data-run-question-comment={question.id}
                onClick={() => { onComment(question) }}
              >
                {t('detail.runResults.question.comment')}
              </button>
              {open
                ? (
                  <button
                    type="button"
                    className={css.ghostButton}
                    data-run-question-resolve={question.id}
                    onClick={() => { onResolve(question) }}
                  >
                    {t('detail.runResults.question.resolve')}
                  </button>
                )
                : (
                  <button
                    type="button"
                    className={css.ghostButton}
                    data-run-question-reopen={question.id}
                    onClick={() => { onReopen(question) }}
                  >
                    {t('detail.runResults.question.reopen')}
                  </button>
                )}
            </>
          )}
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
  // Card 311 rework round 3: the results area opens folded. The reader came to
  // the card's own text first; the row's summary says what waits inside.
  const [open, setOpen] = useState(false)
  // The question the operator asked to escalate: the escalation window asks
  // what kind of card the question becomes, and the write that follows is the
  // escalation itself (the card is created and the question is marked in one
  // step), so there is no second confirmation to ask for.
  const [escalation, setEscalation] = useState<CardOpenQuestion | undefined>(undefined)
  const escalationPresence = usePresence(escalation !== undefined)
  // The dialog of the explanation, of the escalation into a session and of the
  // comment: each of them asks for its own words, and each of them is a
  // separate surface above the card.
  const [explanation, setExplanation] = useState<CardOpenQuestion | undefined>(undefined)
  const explanationPresence = usePresence(explanation !== undefined)
  const [session, setSession] = useState<CardOpenQuestion | undefined>(undefined)
  const sessionPresence = usePresence(session !== undefined)
  const [comment, setComment] = useState<CardOpenQuestion | undefined>(undefined)
  const commentPresence = usePresence(comment !== undefined)
  // The window of the explanation a run wrote: it is read, and it decides.
  // The entry id names WHICH explanation the window shows — the one the person
  // reached it from, not merely the newest one the card happens to carry.
  const [written, setWritten] = useState<{ question: CardOpenQuestion; entryId?: string } | undefined>(undefined)
  const writtenPresence = usePresence(written !== undefined)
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
  // The questions whose answer run is still at work: an answer that is on its
  // way must not be asked for twice, so those questions offer no answer
  // actions while their run lasts.
  const answering = useMemo(() => {
    const running = new Set<string>()
    for (const execution of task.executions ?? []) {
      if (execution.endedAt !== undefined) continue
      const continuation = execution.continuation
      if (continuation === undefined) continue
      running.add(continuation.questionId)
    }
    return running
  }, [task.executions])
  const asking = t('detail.runResults.questions')
  const settledSummary = questionSummaryLine({
    total: settled.length,
    resolved: counts.resolved,
    escalated: counts.escalated,
  })
  const allSummary = questionSummaryLine(counts)
  // The closed row's echo: the run count. The questions are not folded away
  // any more (round four) — they read below the row — so the summary says
  // only what the body actually holds.
  const foldSummary = t('detail.runResults.history.count', { count: String(count) })
  const cards = controller.getSnapshot().tasks
  /** Find a card of the board by its id. */
  const findCard = (cardId: string): TaskRecord | undefined => cards.find(card => card.id === cardId)
  // An archived card is immutable as a whole, so it offers no edit control.
  const editable = task.archivedAt === undefined
  const expected = task.expectedResult?.trim() ?? ''
  const resolve = (question: CardOpenQuestion): void => {
    void controller.resolveOpenQuestion(task.id, question.id)
  }
  const reopen = (question: CardOpenQuestion): void => {
    void controller.reopenOpenQuestion(task.id, question.id)
  }
  // One row of the folded part: a question that no longer waits. It carries
  // only the two actions that still make sense for it — reopening it and
  // commenting — but an escalated question still links to the card that took
  // it over.
  const settledRow = (question: CardOpenQuestion): JSX.Element => (
    <RunResultQuestion
      key={question.id}
      question={question}
      task={task}
      editable={editable}
      answering={answering.has(question.id)}
      onResolve={resolve}
      onReopen={reopen}
      onEscalate={picked => { setEscalation(picked) }}
      onExplain={picked => { setExplanation(picked) }}
      onEscalateInSession={picked => { setSession(picked) }}
      onComment={picked => { setComment(picked) }}
      onViewExplanation={(picked, entryId) => { setWritten({ question: picked, ...(entryId === undefined ? {} : { entryId }) }) }}
      onFindCard={findCard}
      {...(question.escalatedCardId === undefined
        ? {}
        : { escalatedCard: findCard(question.escalatedCardId) })}
      onOpenEscalatedCard={cardId => { controller.openTask(cardId) }}
    />
  )
  return (
    <section className={css.detailSection} data-run-results="" data-open={open ? 'true' : 'false'}>
      {/* Card 311 rework round 3: the results area opens folded — the reader
          came for the card's own text first. The row is the panel's one
          disclosure style (the same header, chevron and summary as the region
          folds), and the summary line says what waits inside: the run count
          and, when they exist, the questions that wait for a person. */}
      <button
        type="button"
        className={css.formSectionHeader}
        aria-expanded={open}
        onClick={() => { setOpen(!open) }}
        title={foldSummary}
      >
        <span className={css.formSectionChevron} aria-hidden="true" />
        <span className={css.formSectionTitle}>{t('detail.runResults')}</span>
        {!open && foldSummary !== '' && <span className={css.formSectionSummary}>{foldSummary}</span>}
      </button>
      <div className={css.runResultsBody} data-open={String(open)}>

      {/* What the card promised: it leads the section, because the outcome,
          the questions and the history below are all read against it (the
          order the card's detail section takes, card #311). */}
      {expected !== '' && (
        <div className={css.runResultExpected} data-dsh-part="expected-result">
          <ClampedMarkdown
            source={expected}
            size="small"
            heading={<h5 className={css.runResultBlockTitle}>{t('detail.expectedResult')}</h5>}
          />
        </div>
      )}

      {/* What the last run achieved. The visible part of a run is never empty:
          a record that carries no short outcome falls back to the first line
          of the report it wrote. */}
      <div className={css.runResultOutcome} data-run-outcome="">
        {latest === undefined
          ? (
            <>
              <h5 className={css.runResultBlockTitle}>{t('detail.runResults.outcome')}</h5>
              <p className={css.runResultOutcomeText}>{t('detail.runResults.outcome.empty')}</p>
            </>
          )
          : (
            /* Card 311 rework: a saved report is a long text like any other,
               so it reads behind the same compact clamp as the expectation
               instead of pushing the questions and the history down. The run
               time is the area's trailing line: resting on it keeps the body
               open too (round four). */
            <ClampedMarkdown
              source={outcome}
              size="small"
              heading={<h5 className={css.runResultBlockTitle}>{t('detail.runResults.outcome')}</h5>}
            >
              <p className={css.runResultOutcomeTime}>
                {t('detail.runResults.outcome.lastRun', { time: formatHostTimestamp(latest.createdAt, timeZone) })}
              </p>
            </ClampedMarkdown>
          )}
      </div>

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
      </div>

      {/* The questions the card's runs left for a person. Card 311 rework
          round four: they live below the results fold, not inside it — a
          question that waits for a decision must be seen even when the results
          are closed. The ones that no longer wait stay on the card too, folded
          away under them: closing a question answers it, it does not erase
          what was asked. */}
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
                    task={task}
                    editable={editable}
                    answering={answering.has(question.id)}
                    onResolve={resolve}
                    onReopen={reopen}
                    onEscalate={picked => { setEscalation(picked) }}
                    onExplain={picked => { setExplanation(picked) }}
                    onEscalateInSession={picked => { setSession(picked) }}
                    onComment={picked => { setComment(picked) }}
                    onViewExplanation={(picked, entryId) => { setWritten({ question: picked, ...(entryId === undefined ? {} : { entryId }) }) }}
                    onFindCard={findCard}
                    onOpenEscalatedCard={cardId => { controller.openTask(cardId) }}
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

      {/* The question dialogs belong outside the folded body: they open over the
          panel, so closing the fold must not hide a dialog the reader is in. */}
      {escalation !== undefined && escalationPresence.mounted && (
        <RunResultEscalateModal
          controller={controller}
          task={task}
          question={escalation}
          phase={escalationPresence.phase}
          onClose={() => { setEscalation(undefined) }}
        />
      )}

      {explanation !== undefined && explanationPresence.mounted && (
        <RunResultQuestionExplainModal
          controller={controller}
          task={task}
          question={explanation}
          phase={explanationPresence.phase}
          onClose={() => { setExplanation(undefined) }}
        />
      )}

      {session !== undefined && sessionPresence.mounted && (
        <RunResultQuestionSessionModal
          controller={controller}
          task={task}
          question={session}
          phase={sessionPresence.phase}
          onClose={() => { setSession(undefined) }}
        />
      )}

      {comment !== undefined && commentPresence.mounted && (
        <RunResultQuestionCommentModal
          controller={controller}
          task={task}
          question={comment}
          phase={commentPresence.phase}
          onClose={() => { setComment(undefined) }}
        />
      )}

      {written !== undefined && writtenPresence.mounted && (
        <RunResultQuestionExplanationWindow
          controller={controller}
          task={task}
          question={written.question}
          explanation={
            written.entryId === undefined
              ? latestExplanationOf(written.question)?.text ?? ''
              : explanationRunById(written.question.entries, written.entryId)?.text ?? ''
          }
          explanationEntryId={written.entryId ?? latestExplanationOf(written.question)?.id}
          phase={writtenPresence.phase}
          onClose={() => { setWritten(undefined) }}
        />
      )}
    </section>
  )
}
