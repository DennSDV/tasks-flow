/**
 * The verdict of an automatic review, and the brief a reviewer session reads.
 *
 * The board can review a card's own work: after a successful run the branch is
 * NOT merged back yet, a SEPARATE session is opened to look at the change, and
 * that session has to say whether the work may be merged. The verdict is
 * STRUCTURAL: it is written by a tool call with an `approved` flag and a
 * reason, it is stored on the card's isolation record, and it is what moves the
 * card on. A reviewer that says nothing is not an approval.
 *
 * A verdict is APPLIED when the reviewer session ends, not when the tool is
 * called: while that session is alive the card carries its decision as
 * `recorded`, and nothing about the work has changed yet — the merge is still
 * pending and the card's checkout is still there for the reviewer to read.
 * Merging under a live reviewer would take the checkout away from it and let a
 * card claim an approval the board has not carried out.
 *
 * This module owns the vocabulary of that verdict and the wording of the
 * reviewer's brief. It is pure: no cordis, no filesystem, no git. The Host
 * half opens the reviewer session and performs the merge; this module owns
 * what a verdict MEANS and what the reviewer is told.
 *
 * The brief is model-visible text and therefore English only.
 */

import type { ReviewLevel } from './review-level.ts'
import type { ExecutionOutcome } from './tasks.ts'
import {
  DEFAULT_REVIEW_DETAIL_LEVEL,
  DEFAULT_REVIEW_EXPRESSION_LEVEL,
  DEFAULT_REVIEW_OUTPUT_LANGUAGE,
  REVIEW_LANGUAGE_NAMES,
  type ReviewOutputSettings,
} from './review-settings.ts'

/**
 * How many reviews a card may get.
 *
 * The first rejection sends the work back once, and the second rejection is
 * final: the card waits in the review column and a human decides. There is no
 * third round, so a card can never loop between a reviewer and a rework.
 */
export const MAX_REVIEW_ROUNDS = 2

/**
 * The state of a card's review.
 *
 * - `pending` — a reviewer session is looking at the work right now.
 * - `recorded` — the reviewer delivered its verdict through the tool while its
 *   session is still alive: `decision` says what it said, and the board applies
 *   the verdict when that session ends. A recorded verdict is not yet an
 *   approval of the card.
 * - `approved` — the reviewer said the work may be merged.
 * - `rejected` — the reviewer said the work must not be merged as it is.
 * - `reformat` — the reviewer said the REPORT is not fit to read: the work
 *   goes back to the work session, no review round is spent and no automatic
 *   fix is started.
 * - `evidence` — the reviewer said the report claims what the facts do not
 *   show: the work goes back to the work session, no review round is spent
 *   and no automatic fix is started.
 * - `silent` — the reviewer session ended without a verdict at all, which is
 *   never an approval.
 * - `crashed` — the reviewer session ended WITHOUT FINISHING (it failed or was
 *   cancelled) and left no verdict. The board does not know what the reviewer
 *   thought, which is not the same as knowing it said nothing; neither is an
 *   approval.
 * - `stopped` — the OPERATOR ended the review while the reviewer was looking at
 *   the work: the round is concluded without a verdict, the reviewer session is
 *   cancelled, and the card waits in the review column for a person. A stopped
 *   review judged nothing, exactly like a crash — but it is named apart, because
 *   a person chose it and the board did not lose the session on its own.
 * - `unisolated` — the review never opened at all: the board could not take
 *   the reviewer's tools away, and it refuses to open a reviewer it cannot
 *   isolate. The work was judged by nobody, so the card waits for a person.
 */
export type ReviewVerdictStatus = 'pending' | 'recorded' | 'approved' | 'rejected' | 'reformat' | 'evidence' | 'silent' | 'crashed' | 'stopped' | 'unisolated'

/** The closed set of review states a stored verdict may carry. */
export const REVIEW_VERDICT_STATUSES: readonly ReviewVerdictStatus[] = ['pending', 'recorded', 'approved', 'rejected', 'reformat', 'evidence', 'silent', 'crashed', 'stopped', 'unisolated']

/**
 * The reason a review stopped by the operator carries.
 *
 * Host-side verdict text is model-visible and English (see the prompt-language
 * rule); the board renders the STATUS in the reader's own language and prints
 * this reason verbatim, exactly like the manual approval prints its own.
 */
export const STOPPED_REVIEW_REASON = 'the review was stopped by the operator'

/**
 * The kinds of RETURN a reviewer may order.
 *
 * A return is a rejection of the work's ACCOUNT, not of the work itself: the
 * report is unreadable (`reformat`) or it claims what the facts do not show
 * (`evidence`). Both go back into the work session, and NEITHER of them
 * spends a review round nor starts an automatic fix.
 */
export type ReviewReturnKind = 'reformat' | 'evidence'

/** The closed set of return kinds a reviewer may order. */
export const REVIEW_RETURN_KINDS: readonly ReviewReturnKind[] = ['reformat', 'evidence']

/**
 * What the reviewer said about the work.
 *
 * - `approved` — the work may be merged.
 * - `rejected` — the work must not be merged as it is: a blocking defect, or
 *   the work does not do what the card asked. A rejection spends a review
 *   round and buys one automatic fix.
 * - `reformat` — the report is not fit to read.
 * - `evidence` — the report claims what the facts do not show.
 */
export type ReviewVerdictKind = 'approved' | 'rejected' | ReviewReturnKind

/** The closed set of verdicts a reviewer may deliver. */
export const REVIEW_VERDICT_KINDS: readonly ReviewVerdictKind[] = ['approved', 'rejected', 'reformat', 'evidence']

/**
 * What a reviewer said, before the board has applied it.
 *
 * The decision is kept apart from the review state on purpose: `recorded` says
 * the board is still waiting for the review session to end, and `decision` says
 * what the board will do when it does.
 */
export type ReviewDecision = ReviewVerdictKind

/** The closed set of decisions a recorded verdict may carry. */
export const REVIEW_DECISIONS: readonly ReviewDecision[] = REVIEW_VERDICT_KINDS

/**
 * How many returns one review cycle may spend.
 *
 * A `reformat` and an `evidence` return together are limited to three per
 * card review: after that the board and the work session did not agree on the
 * report, and a person decides what happens next. The counter lives on the
 * card, so it survives a restart of the Host.
 */
export const MAX_REVIEW_RETURNS = 3

/**
 * The review states that mean the round is OVER.
 *
 * `pending` and `recorded` are both a review still in the board's own hands: one
 * is reading the work, the other is waiting for its reader to finish. Anything
 * else has been applied, and an applied round is not applied twice.
 */
const CONCLUDED_REVIEW_STATUSES: ReadonlySet<ReviewVerdictStatus> = new Set<ReviewVerdictStatus>(['approved', 'rejected', 'reformat', 'evidence', 'silent', 'crashed', 'stopped', 'unisolated'])

/**
 * Whether a review round has already been concluded.
 * @param status - the state stored on the card.
 * @returns whether the board treats this round as over.
 */
export function reviewIsConcluded(status: ReviewVerdictStatus): boolean {
  return CONCLUDED_REVIEW_STATUSES.has(status)
}

/**
 * Whether a review round is still LIVE work of the board.
 *
 * `pending` is a reviewer reading the work, and `recorded` is a reviewer that
 * spoke and whose session has not ended yet: both are a session somebody could
 * watch, and both are a round the operator may still stop. Anything else has
 * been applied, and an applied round has no session left to show.
 *
 * @param status - the state stored on the card.
 * @returns whether a live reviewer session belongs to this round.
 */
export function reviewIsLive(status: ReviewVerdictStatus): boolean {
  return status === 'pending' || status === 'recorded'
}

/**
 * How many concluded review rounds one card remembers.
 *
 * The history is a READING aid, not an audit log: a card that has been run and
 * reviewed many times shows its most recent rounds, and the oldest fall off.
 * The cap keeps the ledger entry of a card bounded.
 */
export const MAX_REVIEW_HISTORY = 8

/**
 * Append one concluded verdict to the review history of a card.
 *
 * The history is kept oldest first, so the newest entry is the last one a
 * reader takes. A verdict the history already carries — the same round, the
 * same outcome, written at the same instant — is not appended twice: the board
 * can be told to store the same conclusion again (a re-applied action, a
 * resumed Host) and the card must not show one review twice.
 *
 * @param history - the history the card carries, if any.
 * @param verdict - the concluded verdict to remember.
 * @returns the new history, capped at {@link MAX_REVIEW_HISTORY}.
 */
export function appendReviewHistory(history: readonly ReviewVerdict[] | undefined, verdict: ReviewVerdict): ReviewVerdict[] {
  const entries = [...(history ?? [])]
  const same = (item: ReviewVerdict) => item.round === verdict.round && item.status === verdict.status && item.reviewedAt === verdict.reviewedAt
  if (!entries.some(same)) entries.push(verdict)
  return entries.length > MAX_REVIEW_HISTORY ? entries.slice(entries.length - MAX_REVIEW_HISTORY) : entries
}

/**
 * Repair the stored review history of a card.
 *
 * Every entry goes through {@link normalizeReviewVerdict}: a hand-edited ledger
 * must not smuggle an unknown state, a broken round or a still-open verdict
 * into the history, because the history exists to say what ENDED reviews said.
 *
 * @param value - the stored list.
 * @returns the history the board keeps, or undefined when nothing survives.
 */
export function normalizeReviewHistory(value: unknown): ReviewVerdict[] | undefined {
  if (!Array.isArray(value)) return undefined
  const entries: ReviewVerdict[] = []
  for (const item of value) {
    const verdict = normalizeReviewVerdict(item)
    if (verdict === undefined || !reviewIsConcluded(verdict.status)) continue
    entries.push(verdict)
  }
  if (entries.length === 0) return undefined
  return entries.length > MAX_REVIEW_HISTORY ? entries.slice(entries.length - MAX_REVIEW_HISTORY) : entries
}

/**
 * What a review verdict led to.
 *
 * - `recorded` — the verdict is written on the card and waits for the reviewer
 *   session to end; the board has done nothing to the work yet.
 * - `approved` — the work may be merged and was.
 * - `rework` — the work was sent back once, and is reviewed again.
 * - `returned` — the work was sent back without spending a review round: the
 *   report has to be rewritten (`reformat`) or proved (`evidence`).
 * - `needs-human` — the board does not send the work back again; a person
 *   decides what happens to the card.
 */
export type ReviewOutcome = 'recorded' | 'approved' | 'rework' | 'returned' | 'needs-human'

/** The answer the board gives a reviewer session that delivered a verdict. */
export interface ReviewVerdictAnswer {
  /** Whether the verdict was accepted at all. */
  ok: boolean
  /** Why the verdict was refused, when it was. */
  message?: string
  /** What the verdict led to. */
  outcome?: ReviewOutcome
  /** The verdict as it was written onto the card. */
  verdict?: { status: ReviewVerdictStatus; reason: string; round: number }
}

/**
 * The verdict of one review round of one card.
 *
 * The record lives on the card's isolation, so the board's own history says
 * what the reviewer decided without anybody having to remember it.
 */
export interface ReviewVerdict {
  /** What the review concluded. */
  status: ReviewVerdictStatus
  /** Why, in the reviewer's own words; empty while the review is still running. */
  reason: string
  /** Which round of the review this verdict belongs to (1 or 2). */
  round: number
  /** When the verdict was written (ms epoch). */
  reviewedAt: number
  /** The session the reviewer ran in, when one was opened. */
  sessionId?: string
  /** What the reviewer said while its verdict waits for the session to end (set only on `recorded`). */
  decision?: ReviewDecision
  /**
   * The non-critical remarks the reviewer left with its verdict.
   *
   * A remark is not a verdict: it is a question the reviewer raised about the
   * work, and the board keeps it on the card as an open question of the review.
   * The remarks stay on the card whatever the outcome was.
   */
  findings?: string[]
}

/**
 * Normalize a stored verdict.
 *
 * A hand-edited ledger must not smuggle anything into the board: only the
 * known states, a real reason, a real round and a real instant survive, and
 * anything else is dropped rather than half-understood.
 *
 * @param value - the stored value.
 * @returns the normalized verdict, or undefined when the value is not a usable
 * verdict.
 */
export function normalizeReviewVerdict(value: unknown): ReviewVerdict | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const source = value as Record<string, unknown>
  const status = source.status
  if (typeof status !== 'string' || !(REVIEW_VERDICT_STATUSES as readonly string[]).includes(status)) return undefined
  if (typeof source.reason !== 'string') return undefined
  const round = source.round
  if (typeof round !== 'number' || !Number.isInteger(round) || round < 1 || round > MAX_REVIEW_ROUNDS) return undefined
  const reviewedAt = source.reviewedAt
  if (typeof reviewedAt !== 'number' || !Number.isFinite(reviewedAt)) return undefined
  const sessionId = source.sessionId
  // A decision belongs to a recorded verdict and to nothing else: any other
  // status already carries its own answer, and a stored decision beside it
  // would be a second, contradicting statement about the same review.
  const decision = source.decision
  const hasDecision = status === 'recorded' && (REVIEW_DECISIONS as readonly string[]).includes(String(decision))
  // The remarks are the reviewer's own sentences: only real ones survive, and
  // only a handful of them.
  const findings = normalizeFindings(source.findings)
  return {
    status: status as ReviewVerdictStatus,
    reason: source.reason,
    round,
    reviewedAt,
    ...(typeof sessionId === 'string' && sessionId !== '' ? { sessionId } : {}),
    ...(hasDecision ? { decision: decision as ReviewDecision } : {}),
    ...(findings === undefined ? {} : { findings }),
  }
}

/**
 * How many remarks one verdict may carry.
 */
const MAX_REVIEW_FINDINGS = 20

/**
 * Repair the remarks a stored verdict carries.
 *
 * A remark is one sentence about the work: a blank one is dropped, and the
 * list itself is capped, so a hand-edited ledger cannot flood the card.
 * @param value - the stored list.
 * @returns the remarks, or undefined when none survive.
 */
function normalizeFindings(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const findings: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const text = entry.trim()
    if (text === '') continue
    findings.push(text)
    if (findings.length >= MAX_REVIEW_FINDINGS) break
  }
  return findings.length === 0 ? undefined : findings
}

/**
 * The verdict a reviewer session hands to the board.
 *
 * Two forms are accepted, and they mean the same thing:
 *
 * - the OLD form: `approved` (true when the work may be merged) and `reason`.
 *   A call that carries no `outcome` is read as `approved` or `rejected`,
 *   without remarks.
 * - the NEW form: `outcome` (one of the four kinds), `reason`, and the
 *   optional `findings` — the non-critical remarks that become open questions
 *   of the card.
 *
 * A provider that has not been updated keeps working: its old call is still a
 * verdict.
 */
export interface ReviewVerdictInput {
  /** The old form: true when the work may be merged. */
  approved?: boolean
  /** The new form: what the reviewer said. */
  outcome?: ReviewVerdictKind
  /** What the reviewer found, in one or two sentences. */
  reason: string
  /** The non-critical remarks of the review, one sentence each. */
  findings?: string[]
}

/**
 * The verdict a reviewer session handed to the board, read out of either form.
 */
export interface NormalizedVerdictInput {
  /** What the reviewer said. */
  outcome: ReviewVerdictKind
  /** What the reviewer found. */
  reason: string
  /** The non-critical remarks of the review. */
  findings: string[]
}

/**
 * Read a verdict out of the form it arrived in.
 *
 * The new form wins when it is there: a call that names an `outcome` says
 * what it means, whatever else it carries. The old form is the fallback: an
 * `approved` flag with no outcome is an approval or a rejection, without
 * remarks. A call that names neither carries no verdict at all, and the
 * caller is told so by name.
 *
 * @param input - what the reviewer delivered.
 * @returns the verdict, or the reason why it carries none.
 */
export function normalizeVerdictInput(input: ReviewVerdictInput): NormalizedVerdictInput | { error: string; code: 'reason-required' | 'outcome-required' } {
  const reason = typeof input.reason === 'string' ? input.reason.trim() : ''
  if (reason === '') return { error: 'a review verdict needs a reason saying what the reviewer found', code: 'reason-required' }
  const outcome = typeof input.outcome === 'string' && (REVIEW_VERDICT_KINDS as readonly string[]).includes(input.outcome)
    ? input.outcome as ReviewVerdictKind
    : undefined
  if (outcome === undefined) {
    if (typeof input.approved !== 'boolean') {
      return { error: 'a review verdict needs an outcome (approved, rejected, reformat or evidence)', code: 'outcome-required' }
    }
    return { outcome: input.approved ? 'approved' : 'rejected', reason, findings: readFindings(input.findings) }
  }
  return { outcome, reason, findings: readFindings(input.findings) }
}

/**
 * Read the remarks of a verdict.
 *
 * A remark is one sentence: a blank one is dropped, and the list is capped, so
 * a reviewer cannot flood the card with questions.
 *
 * @param value - the remarks as they arrived.
 * @returns the remarks that survive.
 */
function readFindings(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const findings: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const text = entry.trim()
    if (text === '') continue
    findings.push(text)
    if (findings.length >= MAX_REVIEW_FINDINGS) break
  }
  return findings
}

/**
 * Everything a reviewer session is told about the work it has to judge.
 *
 * The brief is deliberately SMALL: it names the review, points it at the card
 * and states what to judge at the review's level. It carries no card text, no
 * diff, no project structure and no tool inventory at all — the reviewer is a
 * session of the same board, so it reads the card, its report, its expected
 * result and its open questions from the board by the id it is given (see
 * `docs/features/auto-review.md`).
 */
export interface ReviewBrief {
  /** The card under review. */
  taskId: string
  /** Which round of the review this is. */
  round: number
  /**
   * The level of the review this brief belongs to.
   *
   * The level decides what the reviewer judges: a light reviewer judges the
   * ACCOUNT of the work, a standard reviewer reads the change under limits, and
   * a full reviewer reads everything. The level is read fresh when the review
   * starts, and it also decides which tools the reviewer session serves (see
   * `core/review-mask.ts`).
   */
  level: ReviewLevel
  /**
   * The feature the card belongs to, when it hangs under one.
   *
   * Only the id: the feature's own request is card content, and the reviewer
   * reads it from the board like the rest of the card.
   */
  featureId?: string
  /**
   * What the PREVIOUS round returned, when this review follows one.
   *
   * A return sends the work back to the work session, and the review that
   * follows it has to look at what was returned first: the reviewer is told
   * what the board asked for, so it can say whether the work answered it.
   */
  returned?: ReviewReturned
  /**
   * The board's global review-output settings, read fresh when the review
   * starts (see `core/review-settings.ts`).
   *
   * The settings decide HOW the reviewer speaks, never WHAT it judges: the
   * language the reason and findings are written in, the detail level that
   * filters which remarks the reviewer keeps, and the expression level that
   * decides their wording. Absent means the defaults — today's behaviour —
   * and the brief then carries no output line at all.
   */
  output?: ReviewOutputSettings
}

/**
 * A return the previous round ordered, as the next reviewer reads it.
 */
export interface ReviewReturned {
  /** The kind of the return: `reformat` or `evidence`. */
  kind: ReviewReturnKind
  /** What the reviewer said when it ordered the return. */
  reason: string
}

/**
 * The brief a reviewer session reads.
 *
 * The brief states what the reviewer IS (an outside reader of a change it did
 * not write), WHICH card it judges, what its level asks of it, and — above all
 * — HOW it delivers its verdict: one call of the board's own review tool. A
 * reviewer that only writes its verdict as text has not delivered one, and the
 * board treats that as a rejection, not as an approval.
 *
 * A LIGHT brief is the bare minimum: the card id and round, one statement of
 * what a light review judges, and the output format of the verdict. A light
 * reviewer holds the board's read tools and the review tool and nothing else,
 * and the deployment serves the masked session only summary tool descriptions,
 * so the format has to be spelled out here — but every sentence beyond it
 * about a tool, a mechanism or a skill the reviewer cannot reach is tokens the
 * review pays for noise. The STANDARD and FULL briefs carry the full
 * instruction: the card id, the feature id when the card hangs under a
 * feature, the round, the level's statement of what to judge, the shared rules
 * and the output settings.
 *
 * At every level the work itself — what the card asks for, what it expects,
 * what the run reported, which questions the card carries, which files the
 * change touched — is not pasted in: the reviewer reads it from the board by
 * the id it is given.
 *
 * The brief says NOTHING about tools. What a session may call is the tool list
 * the deployment serves it, and a sentence in a prompt is not a restriction a
 * model has to honour: the light level is restricted by the mask
 * (`core/review-mask.ts`), and every level delivers its verdict through the
 * same tool call.
 *
 * Every level states where a non-critical remark goes and what the evidence
 * rule is, and every level is told not to repeat the open questions the card
 * already carries.
 *
 * @param brief - what the reviewer is told about the work.
 * @returns the brief text.
 */
export function reviewPromptSection(brief: ReviewBrief): string {
  if (brief.level === 'light') return lightReviewerBrief(brief)
  const lines: string[] = []
  lines.push('You are the reviewer of a task card\'s work. You did not write this code, and you must judge it as an outside reader would.')
  lines.push(`Card: ${brief.taskId}. This is review round ${brief.round} of at most ${MAX_REVIEW_ROUNDS}.`)
  if (brief.featureId !== undefined) lines.push(`Feature: ${brief.featureId}.`)
  lines.push('')
  appendReadingBrief(lines, brief)
  appendSharedRules(lines, brief)
  return lines.join('\n')
}

/**
 * The whole instruction of a LIGHT review: the card, the account, the format.
 *
 * The light reviewer reads the card from the board — what it asked for, what it
 * expected, what the run reported, which questions it carries — and it judges
 * that account, never the code. Everything else this brief states is the shape
 * of the verdict, because the masked session is served summary tool
 * descriptions: the tool to call, its arguments, the four outcomes with the
 * meaning each carries, and the fact that the call — not text — is the verdict
 * and the board applies it at the end of the session.
 *
 * Nothing beyond that minimum belongs here. The feature id is not named: the
 * card record carries it. No reading limits, no checkout, no file guardrail
 * and no skill are described: the mask and the read-only permission already
 * decide what this session can reach, and a sentence about what it cannot
 * reach is noise. The output settings and the record of a returned previous
 * round still apply: the first is the operator's word about how the reviewer
 * speaks, the second is content the next review has to check.
 *
 * @param brief - what the reviewer is told about the work.
 * @returns the light brief text.
 */
function lightReviewerBrief(brief: ReviewBrief): string {
  const lines: string[] = []
  lines.push(`Card: ${brief.taskId}. This is review round ${brief.round} of at most ${MAX_REVIEW_ROUNDS}.`)
  lines.push('You are the light reviewer of this card. This is a light review: it judges the ACCOUNT of the work, not the code. Read the card from the board: it holds what the work was asked to do, what a correct outcome looks like, what the run reported and which questions the card already carries.')
  lines.push('Ask for proof only when what the work claims and what the card shows disagree materially; a non-critical remark is a finding, not a verdict, and never repeat a question the card already carries.')
  lines.push('')
  appendOutputRules(lines, brief)
  appendReturnedBrief(lines, brief)
  lines.push(`Deliver the verdict by calling the tool tasks_flow_review ONCE with taskId "${brief.taskId}", outcome approved (the work may be merged as it is), rejected (it must not be merged as it is; this spends a review round and buys one automatic fix), reformat (the report is not fit to read; no round is spent) or evidence (the report claims what the facts do not show; no round is spent), reason (what you found, in one or two sentences) and findings (optional non-critical remarks, one sentence each; the board keeps them as open questions of the card). The call IS the verdict: text is not, and the board applies it when YOUR SESSION ENDS - call the tool and finish the session.`)
  return lines.join('\n')
}

/**
 * The instruction of a STANDARD or FULL review.
 *
 * Both levels read the change itself, so both are told where it lives: the
 * card's branch in its own checkout, compared with the base branch. The
 * standard reviewer reads under limits, the full reviewer without any.
 *
 * @param lines - the brief, line by line.
 * @param brief - what the reviewer is told about the work.
 */
function appendReadingBrief(lines: string[], brief: ReviewBrief): void {
  lines.push('Start by reading the card itself: it holds what the work was asked to do, what a correct outcome looks like, what the run reported and which questions the card already carries.')
  lines.push('This review judges the change itself. Your session runs in the checkout of the card: the branch it has checked out is where the work lives, and the repository shows you the change against the base it will be merged into.')
  lines.push('')
  if (brief.level === 'standard') {
    lines.push('You may read the change and the code around it, and you may inspect the branches.')
    lines.push('You may NOT run tests, builds or linters, and you may not execute the code of the project: the project test is the next phase of this card.')
    lines.push('')
    lines.push('Judge two things:')
    lines.push('- whether the work does what the card asked for, and only that;')
    lines.push('- whether the change carries a blocking defect that is visible in the change itself (an obvious error, a loss of data, a security hole, a broken contract with the code the change touches).')
    lines.push('')
    return
  }
  lines.push('Judge the work against what the card asked for:')
  lines.push('- it must do what the card asked for, and only that;')
  lines.push('- it must be correct, complete and consistent with the code around it;')
  lines.push('- it must not leave the project broken.')
  lines.push('')
}

/**
 * The rules every level of the review shares.
 *
 * These are the rules of the levels that read the change — STANDARD and FULL;
 * the light review carries its own compressed instruction (see
 * `lightReviewerBrief`), so nothing of this block reaches it.
 *
 * A non-critical remark is not a verdict: it belongs with the verdict as a
 * remark, and the board keeps it as a question on the card. The evidence rule
 * says when a reviewer may ask the work for proof: only when what the work
 * claims and what the reviewer can see for itself disagree materially, and the
 * reviewer is sure enough of it, because a disagreement it cannot show is not a
 * defect of the work.
 *
 * The rules speak of the open questions the card carries, never of a list in
 * the brief: the reviewer reads those questions from the card, together with
 * everything else about the work.
 *
 * @param lines - the brief, line by line.
 * @param brief - what the reviewer is told about the work.
 */
function appendSharedRules(lines: string[], brief: ReviewBrief): void {
  lines.push('A non-critical remark is not a verdict: say it as a remark (findings), and the board keeps it as a question on the card.')
  lines.push('Never repeat the open questions this card already carries.')
  lines.push('Watch those questions strictly: before you call the tool, check your reason and every finding against the open questions of the card - the ones the work raised and the ones earlier reviews raised - and drop any remark that duplicates a question the card already carries.')
  lines.push('The evidence rule: ask for proof only when what the work claims and what you can see for yourself disagree materially, and you are at least 70% sure that the claim is false. A disagreement you cannot show is not a defect of the work.')
  lines.push('')
  appendOutputRules(lines, brief)
  appendReturnedBrief(lines, brief)
  lines.push('The four outcomes:')
  lines.push('- approved: the work may be merged as it is;')
  lines.push('- rejected: the work must not be merged as it is - a blocking defect, or the work does not do what the card asked (this spends a review round and buys one automatic fix);')
  lines.push('- reformat: the report is not fit to read - the work goes back to the work session to rewrite the report, no review round is spent and no automatic fix is started;')
  lines.push('- evidence: the report claims what the facts do not show - the work goes back to the work session to prove or correct the claim, no review round is spent and no automatic fix is started.')
  lines.push(`When you are done, call the tool tasks_flow_review ONCE with taskId "${brief.taskId}", outcome (one of: approved, rejected, reformat, evidence), reason (what you found, in one or two sentences), and findings (optional non-critical remarks, one sentence each).`)
  lines.push('The older form still works: approved (true when the work may be merged into the base branch, false when it must not) and reason, without an outcome, means approved or rejected.')
  lines.push('The tool call IS the verdict: a review that ends without it is not an approval, and the card will be sent back for rework. Do not write the verdict as text, and do not change any file — you are reading the work, not writing it.')
  lines.push('The board applies your verdict when YOUR SESSION ENDS, not when you call the tool: until then the branch is not merged and this checkout stays yours to read. So call the tool, say what you found in one sentence, and finish the session — a review that keeps running after its verdict holds the card in the review phase.')
}

/**
 * The global review-output settings, as the reviewer reads them.
 *
 * The settings decide only HOW the reviewer speaks, never WHAT it judges, and
 * every line here is conditional: a board that never touched the settings
 * sends the brief it always sent, with no output section at all. The language
 * line bounds the verdict TEXT only - the outcome keyword and the tool call
 * are the board's wire vocabulary and never localize. The detail line filters
 * which remarks survive into findings, and the expression line re-phrases the
 * ones that survive; neither touches the verdict itself, so a serious defect
 * is reported at every detail level.
 *
 * @param lines - the brief, line by line.
 * @param brief - what the reviewer is told about the work.
 */
function appendOutputRules(lines: string[], brief: ReviewBrief): void {
  const output = brief.output
  if (output === undefined) return
  const wrote = lines.length
  if (output.language !== DEFAULT_REVIEW_OUTPUT_LANGUAGE) {
    lines.push(`Output language: write your verdict reason and every finding in ${REVIEW_LANGUAGE_NAMES[output.language]}. The outcome keyword and the tool call itself stay exactly as specified - only your text is in that language.`)
  }
  if (output.detail !== DEFAULT_REVIEW_DETAIL_LEVEL) {
    if (output.detail === 'no-minor') {
      lines.push('Detail level: report only the remarks that matter. Drop the minor ones - style, naming, formatting and taste-level nits - and keep what a reader has to act on. A blocking defect is never a minor remark: it belongs in the verdict at every detail level.')
    } else if (output.detail === 'critical-only') {
      lines.push('Detail level: serious remarks only. Leave the minor and the cosmetic findings unspoken, and put a remark in findings ONLY when it points at a real defect the reader must know about. A blocking defect still belongs in the verdict itself.')
    }
  }
  if (output.expression !== DEFAULT_REVIEW_EXPRESSION_LEVEL) {
    if (output.expression === 'technical') {
      lines.push('Expression level: technical language. Name the exact files, symbols, contracts and mechanisms involved, and write the reason and the findings for a developer who will fix them.')
    } else if (output.expression === 'plain') {
      lines.push('Expression level: plain everyday language. Say what is wrong and what to do without jargon or code names, so a person who never saw the code can understand the reason and act on a finding.')
    }
  }
  if (lines.length === wrote) return
  lines.push('')
}

/**
 * What the PREVIOUS round returned, as the next reviewer reads it.
 *
 * The reviewer checks the returned work first: the return says what the board
 * asked for, and a review that ignores it judges the work against a question
 * nobody asked.
 *
 * @param lines - the brief, line by line.
 * @param brief - what the reviewer is told about the work.
 */
function appendReturnedBrief(lines: string[], brief: ReviewBrief): void {
  const returned = brief.returned
  if (returned === undefined) return
  const what = returned.kind === 'reformat'
    ? 'the report of this card was sent back for reformatting'
    : 'the report of this card was sent back for proof'
  lines.push('The previous round of this review returned the card: ' + what + '.')
  lines.push('What was returned: ' + returned.reason)
  lines.push('Check that first: say whether the report now answers it, and judge the work as it stands now.')
  lines.push('')
}

/**
 * The instructions a rework carries when a reviewer sent the work back.
 *
 * The rework runs in the very session the work happened in, so the instruction
 * only has to say what has to change: the agent still has everything it wrote.
 *
 * @param reason - what the reviewer found.
 * @returns the rework instructions.
 */
export function reworkInstructionsFor(reason: string): string {
  const finding = reason.trim() === '' ? 'the reviewer did not say what was wrong' : reason.trim()
  return [
    'The review of this card\'s work was rejected, and the work has to be corrected on the same branch, in this same session.',
    `The reviewer said: ${finding}`,
    'Fix what the reviewer pointed at, keep the change on the card\'s own branch, commit it there, and do not merge it yourself: the board merges the branch after the review approves the work.',
  ].join('\n')
}

/**
 * The instructions a RETURN carries.
 *
 * A return is not a rejection of the work: it is a rejection of the ACCOUNT
 * the work left. The work therefore goes back into the same session, and what
 * it may touch depends on the kind:
 *
 * - `reformat` — the report is not fit to read. The same result is REWRITTEN
 *   with the `update` action of `tasks_flow_report`, and no code is touched at
 *   all: the work itself was not what was returned.
 * - `evidence` — the report claims what the facts do not show. The proof is
 *   added to the report, or the claim is corrected — and the code is touched
 *   only when the claim is about the code itself.
 *
 * @param kind - the kind of the return.
 * @param reason - what the reviewer found.
 * @returns the instructions of the return.
 */
export function returnInstructionsFor(kind: ReviewReturnKind, reason: string): string {
  const finding = reason.trim() === '' ? 'the reviewer did not say what was wrong' : reason.trim()
  if (kind === 'reformat') {
    return [
      'The review of this card sent the REPORT back: it is not fit to read. The work itself was not returned.',
      `The reviewer said: ${finding}`,
      'Rewrite the SAME result with the `update` action of tasks_flow_report: a short conclusion a person who did not see the work can read, the steps that were really taken, the files that really changed and the commits that really exist.',
      'Do NOT touch any code, do NOT change the branch and do NOT commit: only the report is rewritten, and the card keeps exactly one result.',
    ].join('\n')
  }
  return [
    'The review of this card asked for PROOF: the report claims something the facts of the change do not show.',
    `The reviewer said: ${finding}`,
    'Either add the proof to the report — the output of the command that shows it, the file path, the commit — or correct the claim, so that the report says only what the work really did.',
    'Do NOT change any code unless the claim itself is about the code: a wrong claim in the report is fixed in the report.',
    'Write the proof with the `update` action of tasks_flow_report, and keep the card with exactly one result.',
  ].join('\n')
}

/** What the board writes when a reviewer session ended cleanly and said nothing. */
export const SILENT_REVIEW_REASON = 'the reviewer session ended without a verdict, so the work was not approved'

/** What the board writes when a reviewer session ended WITHOUT FINISHING and said nothing. */
export const CRASHED_REVIEW_REASON = 'the reviewer session ended without finishing and left no verdict, so the board does not know what the review found and the work was not approved'

/** What the board adds to a verdict whose session did not finish cleanly. */
export const CRASHED_REVIEW_NOTE = 'the reviewer session did not finish after it delivered this verdict'

/**
 * The verdict a review round gets when its reviewer session ends.
 *
 * The end of the session is the moment a verdict becomes real: until the
 * reviewer is gone the card's checkout is still in use, and a merge would take
 * it away from a session that is still reading the work.
 *
 * A session that recorded a decision gets that decision applied, even when it
 * ended badly — the reviewer spoke, and the board does not invent a verdict it
 * did not hear; the note says the session did not finish. A session that ended
 * with nothing recorded leaves a verdict the board writes itself, and the two
 * kinds of nothing are kept apart: a session that finished and stayed silent is
 * `silent`, and a session that DIED before saying anything is `crashed`, because
 * "the reviewer never got to speak" is not the same fact as "the reviewer said
 * nothing" and an operator has to be able to tell them. Neither is an approval.
 *
 * @param input - what the review round holds when its session ends.
 * @param input.recorded - the verdict the reviewer recorded through the tool,
 * when it recorded one.
 * @param input.round - the round whose session just ended.
 * @param input.outcome - how the session ended.
 * @param input.endedAt - the instant the board read the end of the session.
 * @param input.sessionId - the reviewer session itself.
 * @returns the verdict to write onto the card.
 */
export function verdictAtSessionEnd(input: {
  recorded?: ReviewVerdict
  round: number
  outcome: ExecutionOutcome
  endedAt: number
  sessionId?: string
}): ReviewVerdict {
  const { recorded, round, outcome, endedAt } = input
  const decision = recorded !== undefined && recorded.round === round ? recorded.decision : undefined
  const reason = recorded !== undefined && decision !== undefined
    ? appendNote(recorded.reason, outcome)
    : outcome === 'succeeded' ? SILENT_REVIEW_REASON : CRASHED_REVIEW_REASON
  const findings = recorded !== undefined && recorded.round === round ? recorded.findings : undefined
  return {
    status: decision ?? (outcome === 'succeeded' ? 'silent' : 'crashed'),
    reason,
    round,
    reviewedAt: endedAt,
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    ...(findings === undefined ? {} : { findings }),
  }
}

/**
 * Whether a verdict is a RETURN: the reviewer sent the work back without
 * spending a review round.
 *
 * @param verdict - the verdict to read.
 * @returns the kind of the return, or undefined when the verdict is not one.
 */
export function reviewReturnKindOf(verdict: ReviewVerdict | undefined): ReviewReturnKind | undefined {
  if (verdict === undefined) return undefined
  if (verdict.status === 'reformat' || verdict.status === 'evidence') return verdict.status
  if (verdict.status === 'recorded' && (verdict.decision === 'reformat' || verdict.decision === 'evidence')) return verdict.decision
  return undefined
}

/**
 * The round of the review that follows the verdict a card carries.
 *
 * The round counts the ROUNDS THE CARD HAS SPENT, not the reviews it has had:
 * a rejection spends a round, a return spends none. The verdict on the card
 * says which kind of round the last review was, so the round of the review
 * that follows is read off the card — and survives a restart of the Host with
 * it.
 *
 * A card whose last verdict was a rejection (or a silence, which is not an
 * approval either) goes on to the next round. A card whose last verdict was a
 * return stays in the round it was in: the return did not spend one. A card
 * whose review approved, crashed or could not be isolated starts its cycle
 * again at the first round.
 *
 * @param previous - the verdict the card carries, if it carries one.
 * @returns the round of the review that follows.
 */
export function nextReviewRound(previous: ReviewVerdict | undefined): number {
  if (previous === undefined) return 1
  if (previous.status === 'rejected' || previous.status === 'silent') return previous.round + 1
  if (previous.status === 'reformat' || previous.status === 'evidence') return previous.round
  return 1
}

/**
 * The reason of a verdict whose session ended.
 * @param reason - what the reviewer itself said.
 * @param outcome - how the session ended.
 * @returns the reason to store.
 */
function appendNote(reason: string, outcome: ExecutionOutcome): string {
  const finding = reason.trim()
  if (outcome === 'succeeded' || finding.includes(CRASHED_REVIEW_NOTE)) return finding
  return `${finding} (${CRASHED_REVIEW_NOTE})`
}
