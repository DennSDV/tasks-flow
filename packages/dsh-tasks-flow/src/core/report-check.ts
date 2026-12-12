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
 * cannot be, a report that names files or commits the change does not have,
 * and a report whose text the board itself cut while storing it.
 *
 * The LENGTH of a text is not judged at all: a report is judged by its meaning
 * and its shape. A text the board cut is a different case — it is a piece of a
 * longer text, and the work is asked to say it again within the limit.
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
  /** Whether the board cut the short outcome while it stored it. */
  resultTruncated?: boolean
  /** Whether the board cut the report text while it stored it. */
  summaryTruncated?: boolean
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
 * The number of characters a limit states, when it states one.
 *
 * The board stores a bounded text, and the cut is the board's own: a reader of
 * the card sees a piece of a longer text without knowing it. The check does not
 * judge the length of a report — that is not what a report is judged by — but
 * it does notice a text the board cut, because such a text is not the report
 * the work meant to write.
 *
 * The two special readings of a limit state no number of characters: a
 * negative limit keeps the text whole, and a limit of zero says the text is
 * not stored at all.
 *
 * @param limit - the configured limit.
 * @returns the number of characters the limit states, or undefined when it
 * states none.
 */
function cutLimit(limit: number): number | undefined {
  if (isUnlimitedTextLength(limit) || isDroppedTextLength(limit)) return undefined
  return limit
}

/**
 * What did not pass because the board cut the text of the report.
 *
 * The work is not asked to write less than the limit says: it is asked to say
 * the same thing within the limit, so that the whole text is there.
 *
 * @param what - the text of the report that was cut.
 * @param limit - the limit the text was cut at, when the board states one.
 * @returns the failure.
 */
function cutFailure(what: string, limit: number | undefined): string {
  const room = limit === undefined ? 'the limit of the board' : 'the limit of ' + limit + ' characters'
  return 'the ' + what + ' of the report was cut at ' + room
    + ': rephrase it, so that the whole text fits into the limit'
}

/**
 * Check a run report against the facts the board read itself.
 *
 * The check names every disagreement and returns them as a list: the list is
 * what the work session receives when the report is sent back, so every entry
 * has to say what did not match and against which fact.
 *
 * The length of the text is not judged: a report is judged by its meaning and
 * its shape. What the check does notice is a text the board itself cut while
 * storing it — such a text is a piece of a longer one, and the work is asked
 * to say it again within the limit.
 *
 * @param report - the report of the run.
 * @param facts - the facts the board read about the change.
 * @param limits - the board's configured text-length limits; they name the
 * limit a cut text was cut at.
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
  }
  if (report.resultTruncated === true) {
    failures.push(cutFailure('conclusion', cutLimit(limits.runResultResultMaxLength)))
  }
  if (report.summaryTruncated === true) {
    failures.push(cutFailure('report text', cutLimit(limits.runResultSummaryMaxLength)))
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
