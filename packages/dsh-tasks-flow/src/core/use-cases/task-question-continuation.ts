/**
 * Answering an open question of a card with a run of its own.
 *
 * A question the work raised is not closed by dragging the card or by writing a
 * comment: the person answers it, and the answer is work — either an
 * explanation of what the model already knows, or an instruction it has to act
 * on. Both are runs of the card, and both are different from the card's own
 * work: they answer ONE question, they never become the card's result, they owe
 * the card no report, and a card whose answer could not be delivered goes back
 * quietly to the column the question found it in.
 *
 * The module is the one place that decides what such a run is: which question,
 * in whose words, what it was asked for, which conversation it belongs in and
 * which gates it obeys. The Host applies the answer and the runner delivers it;
 * neither of them re-decides any of it.
 */
import { mergeForbidden } from '../card-kind.ts'
import { taskTypeOf } from '../task-type.ts'
import { hasOpenExecution, normalizeExecutionRunGates, type ExecutionQuestionContinuation, type QuestionContinuationIntent, type QuestionContinuationRoute, type TaskRecord } from '../tasks.ts'
import { CONTINUATION_WORDS_MAX_LENGTH, questionFullText } from '../tasks.ts'
import type { ReviewLevel } from '../review-level.ts'
import type { TestMode } from '../test-gate.ts'

/** Refusal: this board does not know that card. */
export const REFUSED_NO_CARD = 'task not found'
/** Refusal: an archived card is immutable as a whole. */
export const REFUSED_ARCHIVED = 'archived task is read-only'
/**
 * Refusal: the run on the card is at work, not waiting for anybody.
 *
 * A question is answered inside the run that asked it, or by a run that opens
 * once that one is over. A second execution on one card would mean two agents
 * writing the same checkout at once, so the board refuses instead.
 */
export const REFUSED_RUNNING = 'the card is still running; the question is answered in that run or after it'
/** Refusal: the card holds no such question. */
export const REFUSED_NO_QUESTION = 'this card holds no open question with that id'
/** Refusal: a question that is closed or escalated waits for nobody. */
export const REFUSED_CLOSED_QUESTION = 'the question is not open any more'
/** Refusal: an instruction without words says nothing. */
export const REFUSED_NO_WORDS = 'an instruction needs the operator words'
/** Refusal: the intent of the answer is not one this build knows. */
export const REFUSED_INTENT = 'unknown question continuation intent'
/** Refusal: the conversation route is not one this build knows. */
export const REFUSED_ROUTE = 'unknown question conversation route'

/** The continuation an answer asks for, before it is opened. */
export interface QuestionContinuationRequest {
  /** The card that holds the question. */
  taskId: string
  /** The question being answered. */
  questionId: string
  /** What the operator asked for. */
  intent: QuestionContinuationIntent
  /** The operator's own words; optional for an explanation. */
  words?: string
  /** The conversation the operator chose. */
  route: QuestionContinuationRoute
  /**
   * The gates this one run obeys instead of the card's own.
   *
   * They are stated flat, exactly as the action of the wire states them, so the
   * board has ONE shape to read: the ledger passes the action through as it
   * arrived, and the rule here is what turns the fields into the gates of a run.
   */
  needReview?: boolean
  /** The level of the review this run owes, when it owes one. */
  reviewLevel?: ReviewLevel
  /** The test gate this run obeys. */
  testMode?: TestMode
  /** How many automatic fixes the board may spend on a red test of this run. */
  testAutoFix?: number
  /**
   * Whether the run the card already has absorbs the answer.
   *
   * The Host sets it after it saw that the open run stopped to ask a person
   * something: that run is waiting for exactly this answer, so the words go into
   * its conversation instead of an execution being opened for them.
   */
  absorbed?: true
}

/** What the board made of an answer, or why it refused it. */
export interface QuestionContinuationResult {
  /** Whether the answer may open a run. */
  applied: boolean
  /** The refusal reason; absent when the answer was accepted. */
  error?: string
  /** What the opened run records about itself. */
  continuation?: ExecutionQuestionContinuation
  /** The text of the question, as the prompt states it. */
  questionText?: string
  /** Why the gates the answer asked for cannot be honoured, when they cannot. */
  gatesRefusal?: string
}

/**
 * Why the gates of a continuation cannot be honoured on this card, if they
 * cannot.
 *
 * The full workflow — a review, the test of the branch, the merge that carries
 * it — needs a branch of the card's own: the review judges a branch, the test
 * judges the branch synchronized with the base, and the merge carries that very
 * tree. So a card whose kind forbids the merge (`research`, `experiment`) and a
 * card that runs in the operator's own checkout have nothing those stages could
 * judge.
 *
 * @param task - the card the answer belongs to.
 * @returns the refusal text, or undefined when the gates are available.
 */
export function gatesRefusalOf(task: TaskRecord): string | undefined {
  const kind = taskTypeOf(task)
  if (mergeForbidden(kind)) {
    return 'a card of kind ' + kind + ' never reaches the base branch, so its answer cannot be reviewed or tested'
  }
  if (task.isolationMode !== 'worktree') {
    return 'the review and the test of an answer need a branch of the card own; set the isolation mode to worktree'
  }
  return undefined
}

/**
 * Read the intent and the route an answer states.
 * @param value - the stated intent.
 * @returns the intent, or undefined when this build does not know it.
 */
export function questionContinuationIntentOf(value: unknown): QuestionContinuationIntent | undefined {
  return value === 'explain' || value === 'instruction' ? value : undefined
}

/**
 * Read the conversation route an answer states.
 * @param value - the stated route.
 * @returns the route, or undefined when this build does not know it.
 */
export function questionContinuationRouteOf(value: unknown): QuestionContinuationRoute | undefined {
  return value === 'reuse' || value === 'new' ? value : undefined
}

/**
 * Prepare the run that answers one open question.
 *
 * The card is not written here: the answer is a RUN, and the run is what the
 * Host opens. What this decides is everything about that run the board must not
 * guess later — which question, in whose words, for what, in which kind of
 * conversation, and under which gates.
 *
 * @param tasks - the ledger's cards.
 * @param request - the answer as the operator stated it.
 * @param now - clock instant (ms epoch); unused by the rule itself, kept for
 *   the signature every use-case of the board shares.
 * @returns the continuation to open, or the refusal.
 */
export function prepareQuestionContinuation(
  tasks: readonly TaskRecord[],
  request: QuestionContinuationRequest,
  now: number,
): QuestionContinuationResult {
  void now
  const task = tasks.find(entry => entry.id === request.taskId)
  if (task === undefined) return { applied: false, error: REFUSED_NO_CARD }
  if (task.archivedAt !== undefined) return { applied: false, error: REFUSED_ARCHIVED }
  const intent = questionContinuationIntentOf(request.intent)
  if (intent === undefined) return { applied: false, error: REFUSED_INTENT }
  const route = questionContinuationRouteOf(request.route)
  if (route === undefined) return { applied: false, error: REFUSED_ROUTE }
  const question = (task.openQuestions ?? []).find(entry => entry.id === request.questionId)
  if (question === undefined) return { applied: false, error: REFUSED_NO_QUESTION }
  if (question.status !== 'open') return { applied: false, error: REFUSED_CLOSED_QUESTION }
  // A run that is at work holds the card: the answer either goes into that run
  // (the one case the Host service handles before this rule) or waits for it.
  if (request.absorbed !== true && hasOpenExecution(task)) return { applied: false, error: REFUSED_RUNNING }
  const words = (request.words ?? '').trim().slice(0, CONTINUATION_WORDS_MAX_LENGTH)
  // An explanation may be asked for with nothing but the intent — "explain it
  // simply" is a complete request. An INSTRUCTION without words asks for
  // nothing at all: the operator has to say what the model should do.
  if (intent === 'instruction' && words === '') return { applied: false, error: REFUSED_NO_WORDS }
  const stated = normalizeExecutionRunGates({
    needReview: request.needReview,
    reviewLevel: request.reviewLevel,
    testMode: request.testMode,
    testAutoFix: request.testAutoFix,
  })
  const gatesRefusal = stated === undefined ? undefined : gatesRefusalOf(task)
  // An explanation changes nothing and is judged by nobody, so it takes no
  // gates at all, whatever the caller stated: the stage it would open has
  // nothing to judge.
  const gates = intent === 'instruction' && gatesRefusal === undefined ? stated : undefined
  return {
    applied: true,
    questionText: questionFullText(question),
    ...(gatesRefusal === undefined ? {} : { gatesRefusal }),
    continuation: {
      questionId: question.id,
      questionNumber: question.number,
      intent,
      words,
      route,
      // The Host stamps the real column when the run opens; this is the answer
      // for a caller that only prepared the run.
      previousStatus: task.status,
      ...(gates === undefined ? {} : { gates }),
    },
  }
}
