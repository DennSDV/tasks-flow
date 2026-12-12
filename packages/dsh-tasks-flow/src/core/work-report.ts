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
 * The wording itself is the operator's to change: the section is a TEMPLATE
 * whose card-id places carry {@link WORK_REPORT_CARD_ID_TOKEN}, and the board's
 * configuration document holds the template in use. The built-in wording below
 * is that template's default, so a board nobody configured says exactly what
 * it always said.
 *
 * Pure logic: no cordis, no runtime imports.
 */
import { escapeProvenanceDelimiter } from './provenance.ts'

/**
 * The token the work-report template carries where the card's own id belongs.
 *
 * The operator edits the template in the board's configuration window, and the
 * card changes from run to run, so the id cannot be written into the text: the
 * template names the place and the board fills it in when it composes the
 * prompt. The token carries no braces on purpose — the copy dictionaries
 * interpolate `{name}` placeholders, and a token of that shape would be eaten
 * by the locale machinery on its way to the reader.
 */
export const WORK_REPORT_CARD_ID_TOKEN = '%CARD_ID%'

/** The card a work report belongs to. */
export interface WorkReportTarget {
  /** Id of the card the report is written on. */
  cardId: string
  /**
   * The instruction template in use, as the operator wrote it. Absent or blank
   * means the built-in wording below.
   */
  instruction?: string
}

/**
 * Render the built-in work-report instruction: the template a board nobody
 * configured runs with.
 *
 * The section names the tool that writes the report, the card it lands on and
 * the three things the report carries: the short outcome of the run, the
 * questions a human still has to decide, and the trail of the work for the
 * next run.
 *
 * The wording asks for PROOF, not for a summary of the intent: every claim in
 * the result names its support, what was not done and not checked is named
 * plainly, and the steps, files and commits carry the real values of the work
 * — because the board checks them against the change itself before it opens a
 * reviewer (see `core/report-check.ts`).
 *
 * The wording is deliberately short: it lands in the context of every run of
 * every card that asks for a report, and the detail it used to carry — the
 * four parts of a report, where the report lives, that it is written once —
 * belongs to the report tool's own description, which the model reads anyway.
 * @returns the template text.
 */
export function defaultWorkReportInstruction(): string {
  return [
    'Report this run on card ' + WORK_REPORT_CARD_ID_TOKEN + " with tasks_flow_report({ action:'record', taskId:'" + WORK_REPORT_CARD_ID_TOKEN + "',",
    "result:'<one or two sentences: what is now true>', openQuestions:['<still open, needs a human decision>'],",
    "steps:['<the steps of the work>'], files:['<the files the work changed>'], commits:['<the commits the work made>'] }).",
    'result is written for a person who did not see the work: say what is now true, and for every claim in it name its support - the output of the command or test that shows it, the file path, the commit hash.',
    'Name plainly what was NOT done and what was NOT checked, so a reader knows what the report does not cover.',
    'steps, files and commits carry the real values of the work, never empty lists: the board checks them against the change before a reviewer is opened.',
    'openQuestions: only what a human must decide; empty if none.',
 ].join('\n')
}

/**
 * The work-report instruction a board runs with until the operator writes one
 * of its own: the built-in wording, as a template.
 */
export const DEFAULT_WORK_REPORT_INSTRUCTION = defaultWorkReportInstruction()

/**
 * Render the work-report section of a card run's prompt.
 *
 * The instruction in use is a template: the operator's own text when there is
 * one, the built-in wording otherwise. Either way the card's id takes the
 * place of the template's card-id token, and it is delimiter-neutralized on the
 * way in, so a card-controlled id can never counterfeit the wrapper of another
 * section.
 *
 * @param target - the card the report belongs to, and the instruction in use.
 * @returns the section text.
 */
export function workReportSection(target: WorkReportTarget): string {
  const cardId = escapeProvenanceDelimiter(target.cardId)
  const instruction = target.instruction?.trim() ?? ''
  const template = instruction === '' ? DEFAULT_WORK_REPORT_INSTRUCTION : instruction
  return template.split(WORK_REPORT_CARD_ID_TOKEN).join(cardId)
}
