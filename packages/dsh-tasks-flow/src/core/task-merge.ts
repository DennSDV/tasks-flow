/**
 * How two snapshots of one card become the card the board keeps.
 *
 * Several paths write a WHOLE card: the Host settles a card into a new column,
 * an extension writes its own metadata onto a card, a browser backup is
 * imported. Each of them holds a snapshot of the card, and each of them writes
 * that snapshot back. A write that REPLACES the card therefore throws away
 * whatever the snapshot did not happen to carry — and the card's own history is
 * exactly what a stale snapshot does not carry: a run result written after the
 * snapshot was taken, an isolation record of a run the snapshot never saw.
 *
 * This module is the ONE place that decides how a whole-card write is applied:
 * the card's own fields take the incoming snapshot, while the card's HISTORY —
 * the run results and the isolation record — is merged instead of replaced.
 * Every whole-card write path goes through it, so "replace the card" is not a
 * thing a path can do by accident.
 *
 * The rules:
 *
 * - the incoming snapshot wins for the card's own fields (it is the write's
 *   intent), but a field the snapshot does not carry never erases what the
 *   board holds;
 * - the run results are merged BY ID: a record is kept when either side has
 *   it, and the incoming side's text wins for a record both sides carry (the
 *   newer snapshot knows the newer wording);
 * - the executions are merged by id as well, so a snapshot that was taken
 *   before a run settled cannot drop that run;
 * - the open questions are merged by id as well, so a snapshot that was taken
 *   before a question was raised cannot drop it;
 * - a question keeps the number the board minted for it and the whole history
 *   of what was said about it, and the card's counter of the next question
 *   number only ever moves forward;
 * - the isolation record is the incoming one, and the one the board holds when
 *   the incoming snapshot carries none: the board never forgets where a card's
 *   work happened;
 * - the review history is merged as a set of verdicts: a snapshot taken before
 *   a review concluded cannot make the board forget that conclusion;
 * - the test archive is merged as a set of results: a snapshot taken before a
 *   board test was written cannot make the card forget that verdict, and the
 *   verdict currently on either side is archived by the merge itself;
 * - the number of a card is immutable: the board's own number wins.
 */
import type { CardIsolation } from './branch-isolation.ts'
import { MAX_REVIEW_HISTORY, type ReviewVerdict } from './review-verdict.ts'
import { appendTestHistory, nextQuestionNumber, type CardOpenQuestion, type CardTestResult, type ExecutionRecord, type QuestionEntry, type RunResultRecord, type TaskRecord } from './tasks.ts'

/**
 * The record of one run that went further than the other.
 *
 * A settled run says more than an open one, and between two settled runs the
 * later one is the newer fact.
 *
 * @param a - the first record.
 * @param b - the second record.
 * @returns the record that carries the later fact.
 */
function furtherExecution(a: ExecutionRecord, b: ExecutionRecord): ExecutionRecord {
  if (a.endedAt === undefined && b.endedAt !== undefined) return b
  if (b.endedAt === undefined && a.endedAt !== undefined) return a
  return (b.endedAt ?? b.startedAt) >= (a.endedAt ?? a.startedAt) ? b : a
}

/**
 * The executions of one card, merged by id.
 *
 * @param existing - the executions the board holds.
 * @param incoming - the executions of the incoming snapshot.
 * @returns every execution of both sides, oldest first.
 */
export function mergeExecutions(
  existing: readonly ExecutionRecord[] | undefined,
  incoming: readonly ExecutionRecord[] | undefined,
): ExecutionRecord[] {
  const byId = new Map<string, ExecutionRecord>()
  for (const entry of [...(existing ?? []), ...(incoming ?? [])]) {
    const previous = byId.get(entry.id)
    byId.set(entry.id, previous === undefined ? entry : furtherExecution(previous, entry))
  }
  return [...byId.values()].sort((x, y) => x.startedAt - y.startedAt)
}

/**
 * One run result, merged from the two snapshots that carry it.
 *
 * The incoming side wins for the record both sides carry: the newer snapshot
 * knows the newer wording of the same result. The FILES of the run are the
 * exception: a snapshot that was taken before the board learned to name them
 * carries no such list, and it must not make the board forget what it already
 * knows about the files of that run.
 *
 * @param existing - the record the board holds.
 * @param incoming - the record of the incoming snapshot.
 * @returns the record to keep.
 */
function mergeRunResult(existing: RunResultRecord, incoming: RunResultRecord): RunResultRecord {
  return {
    ...incoming,
    ...(incoming.resultFiles === undefined && existing.resultFiles !== undefined
      ? { resultFiles: existing.resultFiles }
      : {}),
  }
}

/**
 * The run-result history of one card, merged by record id.
 *
 * A record is kept when either side holds it, and the incoming side's text
 * wins for a record both sides carry: the newer snapshot knows the newer
 * wording of the same result. The order is the order the runs happened in.
 *
 * @param existing - the history the board holds.
 * @param incoming - the history of the incoming snapshot.
 * @returns the merged history, or undefined when neither side holds one.
 */
export function mergeRunResults(
  existing: readonly RunResultRecord[] | undefined,
  incoming: readonly RunResultRecord[] | undefined,
): RunResultRecord[] | undefined {
  if (existing === undefined && incoming === undefined) return undefined
  const byId = new Map<string, RunResultRecord>()
  for (const entry of [...(existing ?? []), ...(incoming ?? [])]) {
    const previous = byId.get(entry.id)
    byId.set(entry.id, previous === undefined ? entry : mergeRunResult(previous, entry))
  }
  return [...byId.values()].sort((x, y) => x.createdAt - y.createdAt)
}

/**
 * The history of one question, merged by entry id.
 *
 * The entries are the question's history, so a snapshot that was taken before
 * an entry was written does not drop it: an entry is kept when either side
 * holds it, the incoming text wins for an entry both sides carry, and the order
 * is the order the entries were written in.
 *
 * @param existing - the history the board holds.
 * @param incoming - the history of the incoming snapshot.
 * @returns every entry of both sides, oldest first.
 */
export function mergeQuestionEntries(
  existing: readonly QuestionEntry[] | undefined,
  incoming: readonly QuestionEntry[] | undefined,
): QuestionEntry[] {
  const byId = new Map<string, QuestionEntry>()
  for (const entry of [...(existing ?? []), ...(incoming ?? [])]) {
    byId.set(entry.id, entry)
  }
  return [...byId.values()].sort((x, y) => x.at - y.at)
}

/**
 * One question of a card, merged from the two snapshots that carry it.
 *
 * The number is minted once and never changes, so the board's own number wins
 * exactly like the number of the card itself; the state, the kind and the text
 * are the incoming snapshot's (the newer snapshot knows whether the question
 * was closed in the meantime), and the history is merged instead of replaced.
 *
 * @param existing - the question the board holds.
 * @param incoming - the question of the incoming snapshot.
 * @returns the question to keep.
 */
function mergeQuestion(existing: CardOpenQuestion, incoming: CardOpenQuestion): CardOpenQuestion {
  return {
    ...incoming,
    number: existing.number ?? incoming.number,
    entries: mergeQuestionEntries(existing.entries, incoming.entries),
  }
}

/**
 * The open questions of one card, merged by question id.
 *
 * A question is kept when either side holds it, and the incoming side wins
 * for a question both sides carry: the newer snapshot knows whether the
 * question was closed in the meantime. What a number and a history make
 * immutable is kept by {@link mergeQuestion}. The order is the order the
 * questions were raised in.
 *
 * @param existing - the questions the board holds.
 * @param incoming - the questions of the incoming snapshot.
 * @returns the merged questions, or undefined when neither side holds one.
 */
export function mergeOpenQuestions(
  existing: readonly CardOpenQuestion[] | undefined,
  incoming: readonly CardOpenQuestion[] | undefined,
): CardOpenQuestion[] | undefined {
  if (existing === undefined && incoming === undefined) return undefined
  const byId = new Map<string, CardOpenQuestion>()
  for (const entry of [...(existing ?? []), ...(incoming ?? [])]) {
    const previous = byId.get(entry.id)
    byId.set(entry.id, previous === undefined ? entry : mergeQuestion(previous, entry))
  }
  return [...byId.values()].sort((x, y) => x.raisedAt - y.raisedAt)
}

/**
 * The isolation record of one card.
 *
 * The incoming record wins when it carries one; otherwise the record the board
 * holds is kept, because a snapshot that was taken before the run was isolated
 * must not make the board forget where the work happened.
 *
 * @param existing - the record the board holds.
 * @param incoming - the record of the incoming snapshot.
 * @returns the record to keep, or undefined when neither side holds one.
 */
export function mergeIsolation(
  existing: CardIsolation | undefined,
  incoming: CardIsolation | undefined,
): CardIsolation | undefined {
  return incoming ?? existing
}

/**
 * One phase verdict of a card without isolation.
 *
 * The same rule as {@link mergeIsolation}: the incoming verdict wins when
 * the snapshot carries one, and the verdict the board holds is kept
 * otherwise, so a whole-card write taken before the verdict cannot erase
 * the phase's history.
 *
 * @param existing - the verdict the board holds.
 * @param incoming - the verdict of the incoming snapshot.
 * @returns the verdict to keep, or undefined when neither side holds one.
 */
export function mergePhaseVerdict<T>(
  existing: T | undefined,
  incoming: T | undefined,
): T | undefined {
  return incoming ?? existing
}

/**
 * The review history of one card.
 *
 * A verdict is identified by the round it closed, the state it reached and the
 * instant it was written, and the merged history keeps each of them once, in
 * time order. A snapshot taken before a review concluded therefore cannot make
 * the board forget that conclusion, and the cap of the history survives the
 * merge: the oldest entries fall off, not the newest.
 *
 * @param existing - the history the board holds.
 * @param incoming - the history of the incoming snapshot.
 * @returns the merged history, or undefined when neither side carries one.
 */
export function mergeReviewHistory(
  existing: readonly ReviewVerdict[] | undefined,
  incoming: readonly ReviewVerdict[] | undefined,
): ReviewVerdict[] | undefined {
  if (existing === undefined && incoming === undefined) return undefined
  const byKey = new Map<string, ReviewVerdict>()
  for (const entry of [...(existing ?? []), ...(incoming ?? [])]) {
    byKey.set(`${entry.round}|${entry.status}|${entry.reviewedAt}`, entry)
  }
  const merged = [...byKey.values()].sort((x, y) => x.reviewedAt - y.reviewedAt)
  return merged.length > MAX_REVIEW_HISTORY ? merged.slice(merged.length - MAX_REVIEW_HISTORY) : merged
}

/**
 * The archive of the board's own test results of one card, merged by result.
 *
 * The archive is a set of what the script found, keyed by the attempt that
 * produced it: a snapshot taken before a result was written cannot make the
 * card forget it, and a snapshot whose current verdict the other side has not
 * archived yet contributes that verdict too — a whole-card write that carries
 * only `testResult` (the Host's own conclusion of an interrupted test, for
 * one) lands in the archive through this merge. The bound of
 * {@link MAX_TEST_HISTORY} survives the merge: the oldest entries fall off,
 * not the newest.
 *
 * @param existing - the card the board holds.
 * @param incoming - the snapshot the write carries.
 * @returns the merged archive, oldest first, or undefined when both sides
 * carry nothing to keep.
 */
export function mergeTestHistory(
  existing: TaskRecord | undefined,
  incoming: TaskRecord,
): CardTestResult[] | undefined {
  let merged: CardTestResult[] = []
  const sources: (CardTestResult[] | undefined)[] = [existing?.testHistory, incoming.testHistory]
  for (const list of sources) {
    for (const entry of list ?? []) merged = appendTestHistory(merged, entry)
  }
  // The verdict each side currently shows is a result too: the archive must
  // not lose it when the merge replaces the field with the other side's copy.
  for (const verdict of [existing?.testResult, incoming.testResult]) {
    if (verdict !== undefined) merged = appendTestHistory(merged, verdict)
  }
  return merged.length === 0 ? undefined : merged
}

/**
 * Merge a whole snapshot of a card into the card the board keeps.
 *
 * This is the ONE place a whole-card write is applied: the Host's column
 * changes, the extension's metadata and the browser import all come through
 * here, so none of them can drop the card's history by carrying a snapshot
 * that was taken before the history was written.
 *
 * @param existing - the card the board holds, or undefined for a new card.
 * @param incoming - the snapshot the write carries.
 * @returns the card the board keeps.
 */
export function mergeTaskRecords(existing: TaskRecord | undefined, incoming: TaskRecord): TaskRecord {
  if (existing === undefined) return incoming
  // The number is minted once and never changes: the board's own number wins.
  const number = existing.number ?? incoming.number
  const runResults = mergeRunResults(existing.runResults, incoming.runResults)
  const openQuestions = mergeOpenQuestions(existing.openQuestions, incoming.openQuestions)
  // The counter of the next question number only moves forward: a snapshot
  // taken before a question was raised carries a counter the board has already
  // spent, and going back to it would hand the same number out twice.
  const questionNextNumber = nextQuestionNumber(openQuestions, [existing.questionNextNumber, incoming.questionNextNumber])
  const isolation = mergeIsolation(existing.isolation, incoming.isolation)
  const phaseReview = mergePhaseVerdict<ReviewVerdict>(existing.phaseReview, incoming.phaseReview)
  const reviewHistory = mergeReviewHistory(existing.reviewHistory, incoming.reviewHistory)
  const testHistory = mergeTestHistory(existing, incoming)
  const merged: TaskRecord = {
    ...existing,
    ...incoming,
    executions: mergeExecutions(existing.executions, incoming.executions),
    ...(number === undefined ? {} : { number }),
  }
  // The history is written as a field that is either there or absent: a card
  // without results must not carry an empty one.
  if (runResults === undefined) delete merged.runResults
  else merged.runResults = runResults
  if (openQuestions === undefined) delete merged.openQuestions
  else merged.openQuestions = openQuestions
  if (questionNextNumber === undefined) delete merged.questionNextNumber
  else merged.questionNextNumber = questionNextNumber
  if (isolation === undefined) delete merged.isolation
  else merged.isolation = isolation
  if (phaseReview === undefined) delete merged.phaseReview
  else merged.phaseReview = phaseReview
  if (reviewHistory === undefined) delete merged.reviewHistory
  else merged.reviewHistory = reviewHistory
  if (testHistory === undefined) delete merged.testHistory
  else merged.testHistory = testHistory
  return merged
}
