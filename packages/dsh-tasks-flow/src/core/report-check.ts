/**
 * The board's own check of a run report, before a reviewer is opened.
 *
 * A reviewer session costs a session, a model and a round of the review, and
 * it is opened for a report the board can check by itself first. This module
 * is that check: it compares the report a run wrote against the facts the
 * board can read — the files the change touched, the commits the card branch
 * carries — and it names every disagreement.
 *
 * The module is PURE: it reads no cordis service, touches no file and runs no
 * git command. The facts arrive as arguments, so the same check runs in the
 * Host, in a test and in a browser without a repository.
 *
 * What the check may judge is deliberately narrow. It never guesses whether
 * the result answers the card, whether it reads well for a person who did not
 * see the work, or whether it is honest: those are the reviewer's business.
 * It judges only what is certainly checkable — a report that is empty where it
 * cannot be, and a report that names files or commits the change does not
 * have.
 *
 * Pure logic: no cordis, no runtime imports.
 */

import { DEFAULT_TEXT_LIMITS, isDroppedTextLength, isUnlimitedTextLength, type TasksFlowTextLimits } from './text-limits.ts'

/**
 * How many times the board may send a card back because its report does not
 * match the change.
 *
 * A report that does not match the change goes back to the session the work
 * happened in, and the work session rewrites the report. A session that keeps
 * writing a report the board cannot accept must not loop for ever: after this
 * many returns the card waits in the review column for a person.
 */
export const MAX_REPORT_CHECK_RETURNS = 3

/** The report of one run, as the board reads it. */
export interface ReportUnderCheck {
  /** What is now true, in the run's own words. */
  result?: string
  /** The report text, for a run that wrote a summary instead of a result. */
  summary?: string
  /** The steps the run names. */
  steps: readonly string[]
  /** The files the run names. */
  files: readonly string[]
  /** The commits the run names. */
  commits: readonly string[]
}

/** One commit of the card branch, as the board read it from git. */
export interface CommitFact {
  /** The commit hash. */
  hash: string
  /** The subject of the commit, when the board read it. */
  subject?: string
}

/**
 * The facts the board knows about the change on its own.
 *
 * On an isolated card the branch and its base commit are the board's own
 * facts: the changed files and the commits of the branch are read out of the
 * card's checkout. A card without isolation has no such facts — the base
 * would have to be derived from the report under test — so it carries none and
 * only the report's own consistency is judged.
 */
export interface ReportFacts {
  /** Whether the card's work lives on its own branch. */
  isolated: boolean
  /** The files the change actually touched. */
  changedFiles?: readonly string[]
  /** The commits the card branch carries beyond its base. */
  commits?: readonly CommitFact[]
}

/**
 * The text of a report that a reader reads as its conclusion.
 *
 * A run may write its conclusion as a `result` or as a `summary`; both are the
 * report's own text, and both are judged by the same rule.
 *
 * @param report - the report under check.
 * @returns the conclusion of the report, or an empty string when it has none.
 */
export function reportConclusion(report: ReportUnderCheck): string {
  const result = report.result?.trim() ?? ''
  if (result !== '') return result
  const summary = report.summary?.trim() ?? ''
  if (summary === '') return ''
  return summary.split('\n').find(line => line.trim() !== '')?.trim() ?? ''
}

/**
 * Normalize a path for comparison: the same file, written two ways.
 *
 * A report may name a file relative to the checkout, while git names it
 * relative to the root of the repository, and a Windows path carries
 * backslashes. Both spellings name one file, and the check compares the file,
 * not the spelling.
 *
 * @param path - the path as it was written.
 * @returns the comparable form of the path.
 */
function normalizePath(path: string): string {
  return path.trim().replace(/\\/g, '/').replace(/^\.\//, '')
}

/**
 * Whether two paths name the same file.
 *
 * @param named - the path the report names.
 * @param changed - the path the change touched.
 * @returns whether the two name one file.
 */
function samePath(named: string, changed: string): boolean {
  const left = normalizePath(named)
  const right = normalizePath(changed)
  if (left === right) return true
  // An absolute path names the file the repository names: the report may say
  // where the file lives, the repository says what it is called.
  return left.endsWith('/' + right)
}

/**
 * Whether a commit the report names is one of the commits of the branch.
 *
 * A report may name a commit by its hash or by its subject; both identify a
 * commit of the branch, and a hash may be written in short.
 *
 * @param named - the commit the report names.
 * @param commits - the commits the branch carries.
 * @returns whether the branch carries that commit.
 */
function commitExists(named: string, commits: readonly CommitFact[]): boolean {
  const value = named.trim().toLowerCase()
  if (value === '') return false
  return commits.some(commit => {
    const hash = commit.hash.trim().toLowerCase()
    if (hash !== '' && (hash === value || (value.length >= 7 && hash.startsWith(value)))) return true
    const subject = commit.subject?.trim().toLowerCase() ?? ''
    return subject !== '' && subject === value
  })
}

/**
 * The length the conclusion of a report may have, as the operator configured it.
 *
 * The conclusion of a report is the short outcome a person who did not see the
 * work reads first, and the operator states how long that outcome may be in
 * the board's configuration (`runResultResultMaxLength`, see
 * `core/text-limits.ts`). The check reads that length instead of a constant of
 * its own: an operator whose reports are longer than the board's default says
 * so in the configuration, and the check obeys it.
 *
 * The three readings of the length are the module's contract: a negative
 * length means NO length limit (there is nothing to break), a length of zero
 * means the short outcome is not stored at all (so there is no stored
 * conclusion to measure), and a positive length is the number of characters
 * the conclusion may have.
 *
 * @param limits - the board's configured text-length limits.
 * @returns the length the conclusion may have, or undefined when there is no
 * length to judge it by.
 */
function conclusionLengthLimit(limits: TasksFlowTextLimits): number | undefined {
  const limit = limits.runResultResultMaxLength
  if (isUnlimitedTextLength(limit)) return undefined
  if (isDroppedTextLength(limit)) return undefined
  return limit
}

/**
 * Check a run report against the facts the board read itself.
 *
 * The check names every disagreement and returns them as a list: the list is
 * what the work session receives when the report is sent back, so every entry
 * has to say what did not match and against which fact.
 *
 * @param report - the report of the run.
 * @param facts - the facts the board read about the change.
 * @param limits - the board's configured text-length limits; the length of the
 * conclusion is judged by the short outcome length they state.
 * @returns the list of what did not pass; an empty list means the report passed.
 */
export function checkRunReport(
  report: ReportUnderCheck,
  facts: ReportFacts,
  limits: TasksFlowTextLimits = DEFAULT_TEXT_LIMITS,
): string[] {
  const failures: string[] = []
  const conclusion = reportConclusion(report)
  if (conclusion === '') {
    failures.push('the report states no result: say in one or two sentences what is now true')
  } else {
    const limit = conclusionLengthLimit(limits)
    if (limit !== undefined && conclusion.length > limit) {
      failures.push('the result is ' + conclusion.length + ' characters long: a conclusion is at most '
        + limit + ' characters, so it stays readable for a person who did not see the work')
    }
  }
  if (report.steps.length === 0) {
    failures.push('the report names no step: list the steps the work took, one line each')
  }
  // The files and the commits are judged only where the board has facts of its
  // own. A card without isolation has none: the base would be derived from the
  // report under test, and a check against itself proves nothing.
  if (!facts.isolated) return failures
  const changed = facts.changedFiles ?? []
  const named = report.files
  if (changed.length > 0 && named.length === 0) {
    failures.push('the change touched ' + changed.length + ' file(s) and the report names none: name every file the change touched ('
      + changed.join(', ') + ')')
  } else {
    for (const file of named) {
      if (!changed.some(changedFile => samePath(file, changedFile))) {
        failures.push('the report names a file the change did not touch: ' + file)
      }
    }
    for (const changedFile of changed) {
      if (!named.some(file => samePath(file, changedFile))) {
        failures.push('the change touched a file the report does not name: ' + changedFile)
      }
    }
  }
  const commits = facts.commits ?? []
  if (commits.length > 0 && report.commits.length === 0) {
    failures.push('the card branch carries ' + commits.length + ' commit(s) beyond its base and the report names none: name the commits of the work')
  }
  for (const commit of report.commits) {
    if (!commitExists(commit, commits)) {
      failures.push('the report names a commit that is not on the card branch: ' + commit)
    }
  }
  return failures
}

/**
 * The instructions a report that failed the board's check carries back.
 *
 * The work goes back into the very session the work happened in: the agent
 * still has everything it wrote, and only the report has to change. The
 * instructions say what did not pass, list it, and forbid what must not
 * happen — the review is not opened, so there is nothing to answer.
 *
 * @param failures - what did not pass, as the check named it.
 * @returns the rework instructions.
 */
export function reportCheckInstructions(failures: readonly string[]): string {
  const lines: string[] = []
  lines.push('The board checked the report of this run against the facts of the change before it opened a reviewer, and the report did not pass. No reviewer was opened and no review round was spent.')
  lines.push('What did not pass:')
  for (const failure of failures) lines.push('- ' + failure)
  lines.push('Write the report again with tasks_flow_report, so that every item above is answered by the report itself: the conclusion, the steps, the files and the commits of the work, and the support for every claim in it (the output of the command or test that shows it, the file path, the commit hash).')
  lines.push('Name plainly what was NOT done and what was NOT checked, so a reader knows what the report does not cover.')
  lines.push('Keep the work on the card\'s own branch and do not merge it yourself: the board merges the branch after a reviewer approves the work.')
  return lines.join('\n')
}
