/**
 * Branch isolation: the rules of a card run that happens on its own branch in
 * an isolated checkout.
 *
 * A card that touches a repository must not work in the operator's main
 * checkout: the run is placed on its own branch in a separate worktree, and
 * the board merges that branch back into the base branch after the run. This
 * module is the single source of truth for that feature's pure parts — the
 * branch name, the base branch resolution, the strict normalization of a
 * stored isolation record, and the prompt section that tells the running model
 * where it works and what it may not do.
 *
 * Everything here is pure logic: no cordis, no filesystem, no git. The Host
 * half owns the git work and the merge; this module owns the vocabulary and
 * the wording, so both halves agree on what an isolation record means.
 *
 * The prompt section is model-visible text and therefore English only.
 */
import { normalizeReviewVerdict, type ReviewVerdict } from './review-verdict.ts'

/** How a card's run is isolated. */
export type BranchIsolationMode = 'off' | 'worktree'

/**
 * The closed set of isolation modes a deployment may configure. `off` keeps
 * every card in the workspace it names; `worktree` gives every card run its
 * own branch in its own checkout.
 */
export const BRANCH_ISOLATION_MODES: readonly BranchIsolationMode[] = ['off', 'worktree']

/**
 * Whether a value is one of the isolation modes this build knows.
 *
 * The Host schema and the settings form both read the mode through this
 * predicate, so a name from a future version is refused in one place instead
 * of being half understood in two.
 *
 * @param value - the value to judge.
 * @returns whether the value names an isolation mode.
 */
export function isBranchIsolationMode(value: unknown): value is BranchIsolationMode {
  return typeof value === 'string' && (BRANCH_ISOLATION_MODES as readonly string[]).includes(value)
}

/**
 * How a card asks for its next run to be isolated.
 *
 * The card's own request carries the same two names the deployment-wide
 * setting used, so the vocabulary stays in one place: `off` keeps the run in
 * the workspace the card names, `worktree` gives the run its own branch in
 * its own checkout.
 */
export type CardIsolationMode = BranchIsolationMode

/**
 * The closed set of modes a card may ask for. It is the very set of the
 * deployment-wide setting, so a name never means two things.
 */
export const CARD_ISOLATION_MODES: readonly CardIsolationMode[] = BRANCH_ISOLATION_MODES

/**
 * The mode a card that states none falls back to: the run happens in the
 * workspace the card names, exactly as it did before the isolation existed.
 */
export const DEFAULT_CARD_ISOLATION_MODE: CardIsolationMode = 'off'

/**
 * Whether a value is one of the isolation modes a card may ask for.
 *
 * @param value - the value to judge.
 * @returns whether the value names an isolation mode.
 */
export function isCardIsolationMode(value: unknown): value is CardIsolationMode {
  return isBranchIsolationMode(value)
}

/**
 * Outcome of the last merge attempt of an isolated branch.
 *
 * `discarded` is the outcome of a card whose work was never meant to reach
 * the base branch: the run worked on the card's branch, the board did not
 * merge it and never will, the branch and its checkout go away, and the card
 * is done. It is NOT `skipped`: a skipped merge leaves the work on the
 * branch, so the card is still at work and waits for the next run.
 */
export type BranchMergeStatus = 'pending' | 'merged' | 'no-changes' | 'conflict' | 'skipped' | 'failed' | 'discarded'

/** What happened to the branch when the board tried to merge it back. */
export interface BranchMergeOutcome {
  status: BranchMergeStatus
  /** Commit the merge produced, when it produced one. */
  commit?: string
  /** Paths git reported as conflicted, when the merge conflicted. */
  conflicts?: string[]
  /** Why the merge was skipped or failed, in one line. */
  message?: string
}

/** The isolated checkout a card's work happens in. */
export interface CardIsolation {
  /** Branch the card's work happens on. */
  branch: string
  /** Absolute path of the isolated checkout. */
  worktreePath: string
  /** Absolute path of the repository the checkout was made from. */
  repositoryRoot: string
  /** Branch the card's branch is merged back into. */
  baseBranch: string
  /** Commit the card's branch started from. */
  baseCommit: string
  /** Outcome of the last merge attempt. */
  merge: BranchMergeOutcome
  /**
   * The verdict of the automatic review of this card's work, when the card
   * was reviewed at all.
   *
   * The review happens BEFORE the merge: the branch is not merged back until
   * a reviewer approved the work. The verdict is the board's own record of
   * what that reviewer decided, so the card can say why it is still waiting.
   */
  review?: ReviewVerdict
  /**
   * The outcome of the last attempt to bring the BASE branch into this card's
   * branch — the synchronization that runs after the review and before the
   * test, so the branch is tested exactly as it would land.
   *
   * `merged` means the card's branch carries the base branch entirely and the
   * board may test and merge it; `conflict` means the model was asked to
   * resolve the collision in the card's own checkout and had not finished;
   * `failed` means the synchronization could not even be attempted. An absent
   * field means the board never synchronized this branch.
   */
  sync?: BranchMergeOutcome
}

/** The closed set of merge outcomes a stored record may carry. */
const MERGE_STATUSES: readonly BranchMergeStatus[] = [
  'pending',
  'merged',
  'no-changes',
  'conflict',
  'skipped',
  'failed',
  'discarded',
]

/** The prefix every isolated card branch carries. */
const BRANCH_PREFIX = 'tasks-flow/'

/** Longest slug a card title may contribute to a branch name. */
const MAX_SLUG_LENGTH = 40

/** How many characters of the card id a branch name carries. */
const SHORT_ID_LENGTH = 8

/** Longest conflict path a stored record keeps. */
const MAX_CONFLICT_LENGTH = 500

/** Most conflict paths a stored record keeps. */
const MAX_CONFLICT_COUNT = 50

/** A commit id is a hex string of at least seven characters. */
const COMMIT_ID_PATTERN = /^[0-9a-fA-F]{7,64}$/

/**
 * The slug a card title contributes to its branch name: lowercased, every
 * character outside `[a-z0-9]` folded into a single dash, no leading or
 * trailing dash, and at most {@link MAX_SLUG_LENGTH} characters.
 *
 * @param title - the card title.
 * @returns the slug, or an empty string when the title carries no usable word.
 */
function slugFromTitle(title: string): string {
  const collapsed = title.toLowerCase().replace(/[^a-z0-9]+/g, '-')
  const trimmed = collapsed.replace(/^-+/, '').replace(/-+$/, '')
  if (trimmed.length === 0) return ''
  const truncated = trimmed.slice(0, MAX_SLUG_LENGTH).replace(/-+$/, '')
  return truncated
}

/**
 * The short id a card contributes to its branch name: the first eight
 * characters of the card id with every character outside `[a-z0-9]` replaced
 * by a dash.
 *
 * @param taskId - the card id.
 * @returns the short id, or `card` when the card id carries no usable
 * character.
 */
function shortIdFromTaskId(taskId: string): string {
  const short = taskId.slice(0, SHORT_ID_LENGTH).replace(/[^a-z0-9]/g, '-')
  return short === '' ? 'card' : short
}

/**
 * The branch a card's isolated run works on.
 *
 * The name is `tasks-flow/<slug>-<shortId>`: the slug says what the card is
 * about, the short id says which card it is, so two cards with the same title
 * never share a branch and a branch is traceable back to its card. The result
 * is always a valid git branch name: it starts with a letter, holds no space,
 * no control character and no `..`.
 *
 * @param taskId - the card id.
 * @param title - the card title.
 * @returns the branch name.
 */
export function branchNameFor(taskId: string, title: string): string {
  const slug = slugFromTitle(title)
  const shortId = shortIdFromTaskId(taskId)
  return `${BRANCH_PREFIX}${slug === '' ? 'card' : slug}-${shortId}`
}

/**
 * The branch an isolated card's branch is merged back into.
 *
 * The configured base branch wins whenever the operator set one. Otherwise the
 * repository's current branch is used — but only when the repository is not in
 * a detached HEAD state, because a detached HEAD names no branch and a merge
 * target of `HEAD` would silently discard the branch it is meant to merge.
 * Without either, the run falls back to `main`.
 *
 * @param configured - the configured base branch, if any.
 * @param currentBranch - the repository's current branch, if known.
 * @returns the base branch to merge back into.
 */
export function resolveBaseBranch(configured: string | undefined, currentBranch: string | undefined): string {
  const configuredBranch = configured?.trim() ?? ''
  if (configuredBranch !== '') return configuredBranch
  const current = currentBranch?.trim() ?? ''
  if (current !== '' && current !== 'HEAD') return current
  return 'main'
}

/**
 * Read a required string field of a stored isolation record.
 *
 * @param source - the stored record.
 * @param key - the field name.
 * @returns the trimmed value, or undefined when the field is missing or blank.
 */
function requiredString(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key]
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * Read an optional trimmed string field of a stored isolation record.
 *
 * @param source - the stored record.
 * @param key - the field name.
 * @returns the trimmed value, or undefined when the field is absent, blank or
 * not a string.
 */
function optionalString(source: Record<string, unknown>, key: string): string | undefined {
  const value = source[key]
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim()
  return trimmed === '' ? undefined : trimmed
}

/**
 * Read the conflict list of a stored isolation record.
 *
 * Only an array of non-blank strings survives: the entries are trimmed, each
 * is capped in length and the list itself is capped in size, so a hand-edited
 * ledger cannot make the board carry an unbounded amount of text. A value that
 * is not an array is dropped entirely.
 *
 * @param source - the stored record.
 * @returns the conflict paths, or undefined when there is none to report.
 */
function normalizeConflicts(source: Record<string, unknown>): string[] | undefined {
  const value = source.conflicts
  if (!Array.isArray(value)) return undefined
  const conflicts: string[] = []
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const trimmed = entry.trim()
    if (trimmed === '') continue
    conflicts.push(trimmed.slice(0, MAX_CONFLICT_LENGTH))
    if (conflicts.length >= MAX_CONFLICT_COUNT) break
  }
  return conflicts.length === 0 ? undefined : conflicts
}

/**
 * Read the merge outcome of a stored isolation record.
 *
 * A missing or malformed outcome is a pending one, and an outcome that names
 * a status outside the closed set is downgraded to `pending` rather than
 * rejected: the branch itself is still real, only the account of its last
 * merge is unreadable.
 *
 * @param source - the stored record.
 * @returns the merge outcome.
 */
function normalizeMerge(source: Record<string, unknown>): BranchMergeOutcome {
  const raw = source.merge
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { status: 'pending' }
  const record = raw as Record<string, unknown>
  const status = record.status
  const merge: BranchMergeOutcome = {
    status: typeof status === 'string' && (MERGE_STATUSES as readonly string[]).includes(status)
      ? status as BranchMergeStatus
      : 'pending',
  }
  const commit = optionalString(record, 'commit')
  if (commit !== undefined && COMMIT_ID_PATTERN.test(commit)) merge.commit = commit
  const message = optionalString(record, 'message')
  if (message !== undefined) merge.message = message
  const conflicts = normalizeConflicts(record)
  if (conflicts !== undefined) merge.conflicts = conflicts
  return merge
}

/**
 * Read the outcome of the last base-into-card synchronization.
 *
 * The record is optional: a card that was never synchronized has none. A
 * stored record whose shape cannot be read is dropped rather than repaired —
 * the board will simply synchronize the branch again, which is idempotent.
 *
 * @param source - the stored isolation record.
 * @returns the synchronization outcome, or undefined when there is none.
 */
function normalizeSync(source: Record<string, unknown>): BranchMergeOutcome | undefined {
  const raw = source.sync
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return undefined
  const record = raw as Record<string, unknown>
  const status = record.status
  if (typeof status !== 'string' || !(MERGE_STATUSES as readonly string[]).includes(status)) return undefined
  const sync: BranchMergeOutcome = { status: status as BranchMergeStatus }
  const commit = optionalString(record, 'commit')
  if (commit !== undefined && COMMIT_ID_PATTERN.test(commit)) sync.commit = commit
  const message = optionalString(record, 'message')
  if (message !== undefined) sync.message = message
  const conflicts = normalizeConflicts(record)
  if (conflicts !== undefined) sync.conflicts = conflicts
  return sync
}

/**
 * Normalize a stored isolation record.
 *
 * The normalization is strict about the facts the board cannot invent: a
 * record without its five required strings is dropped, never repaired with
 * made-up values, because a branch without a branch name or a checkout
 * without a path describes no worktree at all. The merge outcome is the one
 * forgiving part: it describes an attempt, and an unreadable attempt is a
 * pending one.
 *
 * The result carries only the known fields, so a hand-edited ledger cannot
 * smuggle anything else into the board.
 *
 * @param value - the stored value.
 * @returns the normalized record, or undefined when the value is not a
 * usable isolation record.
 */
export function normalizeCardIsolation(value: unknown): CardIsolation | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const source = value as Record<string, unknown>
  const branch = requiredString(source, 'branch')
  const worktreePath = requiredString(source, 'worktreePath')
  const repositoryRoot = requiredString(source, 'repositoryRoot')
  const baseBranch = requiredString(source, 'baseBranch')
  const baseCommit = requiredString(source, 'baseCommit')
  if (
    branch === undefined
    || worktreePath === undefined
    || repositoryRoot === undefined
    || baseBranch === undefined
    || baseCommit === undefined
  ) {
    return undefined
  }
  const review = normalizeReviewVerdict(source.review)
  const sync = normalizeSync(source)
  return {
    branch,
    worktreePath,
    repositoryRoot,
    baseBranch,
    baseCommit,
    merge: normalizeMerge(source),
    ...(review === undefined ? {} : { review }),
    ...(sync === undefined ? {} : { sync }),
  }
}

/**
 * The phase an isolated run is in.
 *
 * - `work` — the run does the card's work in its own checkout.
 * - `conflict` — the run resolves a merge conflict in that same checkout,
 *   after the board merged the base branch INTO the card's branch.
 *
 * The two phases have different rules for the model, so the prompt section
 * that states them is phase-specific.
 */
export type IsolationPhase = 'work' | 'conflict'

/**
 * The prompt section a card run receives when it works in an isolated
 * checkout.
 *
 * The section tells the running model where it is, what it owns, and what it
 * must not do: the branch and its checkout are the only place its changes
 * belong, the operator's main checkout stays untouched, and the merge back is
 * the board's job, not the run's. It is English only, because it is
 * model-visible text.
 *
 * In the `conflict` phase the rules differ: the board has already merged the
 * base branch into the card's branch inside the checkout, so the model MAY
 * merge the base branch into its own branch and MUST resolve the conflict and
 * commit the result. The merge back into the base branch stays the board's.
 *
 * @param isolation - the isolation the run works under.
 * @param options - the phase of the run.
 * @returns the section text.
 */
export function isolationPromptSection(isolation: CardIsolation, options: { phase?: IsolationPhase } = {}): string {
  if (options.phase === 'conflict') return conflictIsolationPromptSection(isolation)
  return [
    'This run works in an isolated checkout of the repository:',
    `- checkout path: ${isolation.worktreePath}`,
    `- branch: ${isolation.branch}`,
    `- created from ${isolation.baseBranch} at commit ${isolation.baseCommit}`,
    `The main checkout of the repository at ${isolation.repositoryRoot} is not part of this run and must stay untouched.`,
    `Keep every change of this run on the branch ${isolation.branch}: commit the work on that branch when it is done, and leave the branch checked out.`,
    `Do not switch to another branch, do not merge ${isolation.branch} into ${isolation.baseBranch} yourself, and do not push anything to a remote.`,
    `After this run the board merges ${isolation.branch} back into ${isolation.baseBranch} and reports the outcome on the card.`,
  ].join('\n')
}

/**
 * The prompt section of a run that resolves a merge conflict.
 *
 * The direction of the merge is reversed in this phase: the board merges the
 * base branch INTO the card's branch inside the card's own checkout, because
 * the model cannot write into the operator's checkout and therefore cannot
 * resolve a conflict there. The model is allowed to merge the base branch into
 * its own branch here, and it is asked to resolve the conflict and commit the
 * result on the card's branch; the board merges the branch back afterwards.
 *
 * @param isolation - the isolation the run resolves the conflict in.
 * @returns the section text.
 */
function conflictIsolationPromptSection(isolation: CardIsolation): string {
  return [
    'This run resolves a merge conflict in the isolated checkout of the repository:',
    `- checkout path: ${isolation.worktreePath}`,
    `- branch: ${isolation.branch}`,
    `- base branch: ${isolation.baseBranch}`,
    `The board merged ${isolation.baseBranch} into ${isolation.branch} inside this checkout, and that merge conflicted.`,
    `The main checkout of the repository at ${isolation.repositoryRoot} is not part of this run and must stay untouched.`,
    `You MAY merge ${isolation.baseBranch} into ${isolation.branch} yourself, and you SHOULD resolve every conflicted file and commit the resolution on the branch ${isolation.branch}.`,
    `Do not merge ${isolation.branch} into ${isolation.baseBranch} and do not push anything to a remote: the board merges the branch back after this run.`,
  ].join('\n')
}

/**
 * The instruction a run that resolves a merge conflict is given as its body.
 *
 * It names the conflicted checkout, the branch the resolution belongs on and
 * the steps that make the resolution usable: the model has to commit, because
 * the board merges the branch back and an uncommitted resolution would not
 * travel with it. It is English only, because it is model-visible text.
 *
 * @param isolation - the isolation the run resolves the conflict in.
 * @returns the instruction text.
 */
export function conflictResolutionPromptSection(isolation: CardIsolation): string {
  return [
    `The board merged the base branch ${isolation.baseBranch} into the branch ${isolation.branch} of card ${isolation.worktreePath}, and the merge conflicted.`,
    'Your task is to resolve that conflict.',
    '- Find the conflicted files (`git diff --name-only --diff-filter=U`) and decide what the merged result must contain.',
    '- Write the resolution into those files.',
    '- Stage the resolved files (`git add`) and commit the resolution on the branch '
      + isolation.branch + '; the board merges the branch back itself, so the resolution has to be committed.',
    `- Do not merge ${isolation.branch} into ${isolation.baseBranch} and do not push anything to a remote.`,
  ].join('\n')
}
