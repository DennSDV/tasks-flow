/**
 * The card's run results: what each of its runs produced.
 *
 * A card keeps a history of its runs (`TaskRecord.runResults`), and this
 * section is where that history is read. It sits right after the card's
 * description — the results answer the question the description raises — and
 * it is folded by default, because a card with many runs must not push the
 * execution settings out of sight.
 *
 * Three levels of disclosure carry the history:
 *
 * - the section itself (a fold): closed, it is one line saying how many
 *   results the card has;
 * - one record (a fold of its own): closed, it shows when the run happened
 *   and a two-line preview of its summary; open, it shows the whole summary,
 *   the numbered steps and the file/commit counters;
 * - the run's prompt (a folded preview): the first lines are visible, the
 *   hover shows a longer fragment, and a click opens the full text in the
 *   prompt window.
 *
 * The details that do not fit in a card live in their own windows: the whole
 * prompt, the changed files and the commits. What a human may rewrite lives
 * in the editor, which touches the summary and the steps only.
 *
 * Deliberately adds no new `data-dsh-part` value: the part enum belongs to the
 * cross-repository semantic-attribute contract, which has no value for this
 * block yet.
 */
import { useId, useMemo, useState } from 'react'
import type { BoardController } from '../../core/controller.ts'
import type { RunResultRecord, TaskRecord } from '../../core/tasks.ts'
import { runResultOutcome } from '../../core/tasks.ts'
import { t } from '../locales.ts'
import css from '../board.module.css'
import { FoldSection } from './FoldSection.tsx'
import { usePresence } from './overlay.tsx'
import { PromptWindow } from './PromptWindow.tsx'
import { RunResultEditorModal } from './RunResultEditorModal.tsx'
import { RunResultFilesWindow } from './RunResultFilesWindow.tsx'
import { formatHostTimestamp } from './TaskCard.tsx'

/** Order the records are listed in. */
type RunResultOrder = 'newest' | 'oldest'

/** Lines of a summary kept in the collapsed head of a record. */
const SUMMARY_PREVIEW_LINES = 2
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
 * One recorded run result: a folded head with the time and a summary preview,
 * and a body with the whole summary, the steps and the counters.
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
  const preview = useMemo(() => headLines(outcome, SUMMARY_PREVIEW_LINES), [outcome])
  const prompt = record.prompt?.trim() ?? ''
  // The counters are the way into the files and the commits. A run that
  // touched neither has nothing to open, so it shows no counters at all.
  const hasDetails = record.files.length > 0 || record.commits.length > 0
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
        <span className={css.runResultPreview}>{preview}</span>
        <span className={css.runResultChevron} data-open={open} aria-hidden="true" />
      </button>
      {presence.mounted && (
        <div className={css.runResultBody} id={bodyId} data-state={presence.phase}>
          <p className={css.runResultSummary}>{outcome}</p>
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
 * The card's run results: a foldable section right after the description.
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
  /** The board controller; the editor writes through it. */
  controller: BoardController
}) {
  const [order, setOrder] = useState<RunResultOrder>('newest')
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
  // An archived card is immutable as a whole, so it offers no edit control.
  const editable = task.archivedAt === undefined
  return (
    <FoldSection
      title={t('detail.runResults')}
      summary={count === 0 ? t('detail.runResults.summary.empty') : t('detail.runResults.count', { count: String(count) })}
    >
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
    </FoldSection>
  )
}
