/**
 * The work-report section of a card run's prompt.
 *
 * A card keeps what its runs produced, and the model is the only party that
 * knows what the run just did: the board can see that a run happened and how
 * it ended, but not which files changed, which commits were made and what came
 * out of the work. This module is the single place where the board says what
 * that report must contain and where it goes — the report is written with the
 * board's own report tool, it lands in the run results of the card, and the run
 * names that place in its final answer so the reader knows where to look.
 *
 * The section is a prompt section like every other one the host writes: it is
 * English, it is delimiter-neutralized, and it is composed here so the Host
 * half and the tests share exactly one wording.
 *
 * Pure logic: no cordis, no runtime imports.
 */
import { escapeProvenanceDelimiter } from './provenance.ts'

/**
 * The parts every work report states, in this order.
 *
 * They are the four things a reader of the card needs to know what came out of
 * the run: what was done, what was changed, what came of it, and what did not
 * go as planned.
 */
export const WORK_REPORT_PARTS: readonly string[] = [
  'the tasks you performed',
  'the changes you made',
  'the results you obtained',
  'the important deviations or problems you hit',
]

/** The card a work report belongs to. */
export interface WorkReportTarget {
  /** Id of the card the report is written on. */
  cardId: string
}

/**
 * Render the work-report section of a card run's prompt.
 *
 * The section states what the report must contain, names the tool that writes
 * it and the card it lands on, and asks the run to name that place in its final
 * answer. The report is asked for even when the work could not be finished:
 * the deviations part is where that is said, and a report that says nothing
 * happened is still the truth the next reader needs.
 *
 * @param target - the card the report belongs to.
 * @returns the section text.
 */
export function workReportSection(target: WorkReportTarget): string {
  const cardId = escapeProvenanceDelimiter(target.cardId)
  const parts = WORK_REPORT_PARTS.map((part, index) => `${index + 1}. ${part}`)
  return [
    'Work report (required before you finish this run):',
    `When the work is done, write ONE report of the work on task card ${cardId} with the tool tasks_flow_report:`,
    `tasks_flow_report({ action: 'record', taskId: '${cardId}', summary: '<the report>', steps: ['<the main steps, in order>'], files: ['<the files you changed>'], commits: ['<the commits you made>'] })`,
    'The report must state, in this order:',
    ...parts,
    `Report what happened, not what was planned: a part with nothing to report says so plainly ("none"). If the work could not be finished, the last part says what stopped it — the report is written either way.`,
    `The report is stored on the card itself: it lands in the run results of card ${cardId}, where every later reader of that card finds it. The tool reports the id of the result it wrote, so in your final answer name where the report is: the card id and that result id.`,
    `Write the report once. If it has to be corrected afterwards, rewrite that same result with tasks_flow_report({ action: 'update', resultId, summary, steps, files, commits }) instead of adding a second one.`,
  ].join('\n')
}
