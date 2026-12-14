/**
 * The deterministic brief of the test-infrastructure bootstrap card.
 *
 * When the board's probe finds a project's test infrastructure missing or
 * broken, the board creates a card asking to build it (design
 * `docs/design/2026-12-13-test-infrastructure-bootstrap.md`, §4.4). The board
 * writes no repository file itself — the work is done by a model run, and the
 * run is steered by this brief. It is generated without a model, and every
 * fact it must carry is fixed here:
 *
 * - the runner writes the JSON report to the path named by
 *   `TASKS_FLOW_TEST_REPORT` (contract `docs/features/auto-verification.md`);
 * - the test passport lives at `.dsh-tasks-flow/test.json` with the schema of
 *   `core/test-passport.ts` (`command`, `reportPath`, `timeoutMinutes`,
 *   `runner`), read from the BASE branch;
 * - the project's AGENTS.md gains a test section a later run can follow, with
 *   no size ceiling and no compression step;
 * - the project's own gates pass and the result is committed.
 *
 * All model-facing text is English (contract
 * `docs/features/model-prompt-language.md`). The card TITLE is the one line
 * the design states verbatim for the operator's board (the operator-visible
 * label, not prompt prose).
 *
 * Pure: no cordis, no filesystem, no git.
 */
import { TEST_INFRA_BOOTSTRAP_TAG } from './test-infra-queue.ts'

export { TEST_INFRA_BOOTSTRAP_TAG }

/** The passport file the brief asks the run to create (T1 owns the constant). */
const PASSPORT_PATH = '.dsh-tasks-flow/test.json'

/** The report environment variable the board's test runner sets (T1 owns it). */
const REPORT_ENV_VAR = 'TASKS_FLOW_TEST_REPORT'

/** What the brief generator knows when it writes the card. */
export interface TestInfraBriefInput {
  /** The project's display name, as the board's registry titles it. */
  projectName: string
  /** The base branch the passport will be read from, when one was resolved. */
  baseBranch?: string
  /** The probe answer that produced the card: it is never `ready` here. */
  probe: { status: 'missing' | 'broken'; reason?: string }
  /** The card whose run the board held; named so the work has an owner. */
  waitingCard: { id: string; number?: number; title: string }
}

/** The text fields of the bootstrap card, generated as one piece. */
export interface TestInfraBrief {
  title: string
  description: string
  prompt: string
  expectedResult: string
}

/**
 * The title of the bootstrap card, the way the design states it: the board
 * names the project it is asking to make testable.
 *
 * @param projectName - the project's display name.
 * @returns the card title.
 */
export function testInfraBootstrapTitle(projectName: string): string {
  const name = projectName.trim()
  return 'Поднять тест-инфраструктуру проекта ' + (name === '' ? '—' : name)
}

/**
 * Generate the bootstrap card: title, description, prompt and expected
 * result. Same facts in, same text out — the brief is a template, not a
 * conversation.
 *
 * @param input - the probe verdict and the card the board held.
 * @returns the text fields of the card to create.
 */
export function testInfraBootstrapBrief(input: TestInfraBriefInput): TestInfraBrief {
  const name = input.projectName.trim() === '' ? 'the project' : input.projectName.trim()
  const base = input.baseBranch === undefined || input.baseBranch.trim() === '' ? 'the base branch' : `the base branch ${input.baseBranch.trim()}`
  const reason = input.probe.reason === undefined || input.probe.reason.trim() === ''
    ? `the test infrastructure check came back ${input.probe.status}`
    : input.probe.reason.trim()
  const waiter = input.waitingCard.number === undefined
    ? `card "${input.waitingCard.title}"`
    : `card #${input.waitingCard.number} "${input.waitingCard.title}"`

  const description = `The task board created this card: ${reason}. Until the project carries a working test `
    + `passport, the board runs no test and holds every card that owes one — ${waiter} waits in the queue. `
    + `Bring the test infrastructure of ${name} up as the brief below describes.`

  const prompt = [
    `The task board found that ${name} has no usable test infrastructure: ${reason}. Build it in this `
      + `repository. The board reads the test passport from ${base}, so everything below must be committed `
      + `and merged; the board never looks at an uncommitted working copy.`,
    '',
    '## 1. The test runner',
    '',
    'Create the script the board runs as the project test (for example `scripts/board-test.mjs`). The board '
      + `starts the passport command with the environment variable ${REPORT_ENV_VAR} set to the ABSOLUTE path `
      + 'of the report file, and the script MUST write a JSON report to that path:',
    '',
    '```json',
    '{ "checks": [ { "name": "unit", "status": "passed", "message": "" } ] }',
    '```',
    '',
    '- Every check has a `name`, a `status` of exactly `"passed"`, `"failed"` or `"skipped"`, and a `message` '
      + '(an empty string is fine).',
    `- The board reads the verdict only from that report: a missing, empty or unparseable report is "no `
      + 'report" and every card stays waiting for a person, so always write it, even when a command failed.',
    '- The test is red when the report holds at least one `"failed"` check; say so through the checks, not '
      + 'through the exit code.',
    '- A check must not pass on nothing: if a command failed before collecting, or no tests ran at all, say '
      + 'so as a `"failed"` or `"skipped"` check with a message.',
    '- The checks cover the whole gate set of the project, whatever its CI runs on every push, so the board '
      + 'cannot call a branch green while a gate of that project is red. A gate this checkout cannot run is a '
      + '`"skipped"` check that names what is missing; a gate is never dropped from the report.',
    '',
    '## 2. The test passport',
    '',
    `Create the file \`${PASSPORT_PATH}\` in the repository root:`,
    '',
    '```json',
    '{',
    '  "command": "node scripts/board-test.mjs",',
    '  "reportPath": ".dsh-tasks-flow/test-report.json",',
    '  "timeoutMinutes": 60,',
    '  "runner": "scripts/board-test.mjs"',
    '}',
    '```',
    '',
    '- `command` — the exact command the board runs to test the project.',
    '- `reportPath` — where the report lands, relative to the repository root; the board reads the same file '
      + `it points the runner at through ${REPORT_ENV_VAR}.`,
    '- `timeoutMinutes` — a whole number from 1 to 1440, how long the board waits.',
    `- \`runner\` — the script file behind the command; the board checks that ${base} actually holds it.`,
    '',
    `The passport lives inside \`${PASSPORT_PATH.replace(/\/[^/]*$/, '')}/\`, the board's own directory, which git `
      + 'hides through a LOCAL exclude (`.git/info/exclude`), never a committed `.gitignore`. A plain '
      + '`git add` therefore skips it: commit the passport with an explicit force-add (`git add -f ' + PASSPORT_PATH + '`).',
    '',
    '## 3. Teach the project in AGENTS.md',
    '',
    'Add a short section to the project\'s AGENTS.md (create the file when the repository has none): how tests '
      + 'are written here, where test files live, and how to run them. Keep the section to the rules a future run '
      + 'needs and move deep detail into the project\'s own docs, linked from it: a larger file is accepted, and '
      + 'pruning the instruction files over time is a separate maintenance task, never a reason to compress '
      + 'the section you are writing.',
    '',
    '## 4. Prove it',
    '',
    `- Prove the infrastructure itself first: run the passport command with ${REPORT_ENV_VAR} pointed at a `
      + 'temporary file and read the report it wrote. Then run the project\'s own gates (its typecheck, tests, '
      + 'build, docs checks — whatever this project defines) and make them pass.',
    '',
    '## 5. Commit',
    '',
    'Commit the result on the card branch with a Conventional Commit message and no emoji, and report what '
      + 'was run. Commit the passport with an explicit `git add -f ' + PASSPORT_PATH + '` — git hides the '
      + `board's directory by a local exclude, so it is missed otherwise. The board merges the branch into `
      + `${base} and releases the cards waiting on it, ${waiter} first.`,
  ].join('\n')

  const expectedResult = `The base branch carries a working test passport at ${PASSPORT_PATH}; the runner it `
    + `names writes a JSON checks report to the path of ${REPORT_ENV_VAR} whose checks cover the project's gate `
    + `set; the project's AGENTS.md carries a test section the next run can follow; the project gates pass and `
    + 'the result is committed.'

  return { title: testInfraBootstrapTitle(input.projectName), description, prompt, expectedResult }
}

/**
 * The tag set of a bootstrap card: the marker the board dedups on. Display
 * only — a tag without a prompt prefix never enters the model prompt.
 *
 * @returns the tags for the card creation input.
 */
export function testInfraBootstrapTags(): { name: string }[] {
  return [{ name: TEST_INFRA_BOOTSTRAP_TAG }]
}
