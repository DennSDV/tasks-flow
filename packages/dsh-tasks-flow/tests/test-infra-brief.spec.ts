/**
 * The deterministic brief of the test-infrastructure bootstrap card.
 *
 * The board writes this card itself when the probe finds the project's test
 * infrastructure missing or broken (design
 * `docs/design/2026-12-13-test-infrastructure-bootstrap.md`, §4.4). The brief
 * is model-facing text, so it is English (contract
 * `docs/features/model-prompt-language.md`), and it is generated without a
 * model: a case pins the exact facts the run has to carry — the report
 * environment variable, the report shape, the passport path and schema, the
 * AGENTS.md section with no size ceiling, the project gates and the
 * commit. Only the pure core module is under test here; the flow that uses it
 * lives in `workflow-test-infra-bootstrap.spec.ts`.
 */
import { describe, expect, it } from 'vitest'
import { TEST_INFRA_BOOTSTRAP_TAG, testInfraBootstrapBrief } from '../src/core/test-infra-brief.ts'

/** The probe answer that triggers a bootstrap card, with one waiting card. */
function brief() {
  return testInfraBootstrapBrief({
    projectName: 'Widget Shop',
    baseBranch: 'main',
    probe: { status: 'missing', reason: 'the base branch main carries no test passport at .dsh-tasks-flow/test.json' },
    waitingCard: { id: 'card-1', number: 12, title: 'Add the widget' },
  })
}

describe('the bootstrap tag', () => {
  it('operator reads the bootstrap marker sees the exact name the design states', () => {
    // Given the tag the design names for the bootstrap card
    // When the brief module is read
    // Then the marker answers with that name
    expect(TEST_INFRA_BOOTSTRAP_TAG).toBe('test-infra-bootstrap')
  })
})

describe('the bootstrap brief', () => {
  it('operator reads the brief of a named project sees the project in the card title', () => {
    // Given the probe verdict of a project called Widget Shop
    // When the board generates the brief
    // Then the card title names the project the way the design states it
    expect(brief().title).toBe('Поднять тест-инфраструктуру проекта Widget Shop')
  })

  it('operator generates the same facts twice sees the same text both times', () => {
    // Given one set of probe facts
    // When the brief is generated from it twice
    // Then the two answers are identical: the brief is a template, not a conversation
    expect(brief()).toEqual(testInfraBootstrapBrief({
      projectName: 'Widget Shop',
      baseBranch: 'main',
      probe: { status: 'missing', reason: 'the base branch main carries no test passport at .dsh-tasks-flow/test.json' },
      waitingCard: { id: 'card-1', number: 12, title: 'Add the widget' },
    }))
  })

  it('operator reads the brief sees the model-facing text written in English', () => {
    // Given a brief whose title is the operator-visible Russian label
    const { description, prompt, expectedResult } = brief()
    // When the model-facing parts are checked
    // Then none of them carries a Cyrillic letter
    for (const text of [description, prompt, expectedResult]) {
      expect(text).not.toMatch(/[\u0400-\u04FF]/)
    }
  })

  it('operator reads the brief sees where the report goes: the environment variable of the board', () => {
    // Given the runner contract the board test gate reads
    // When the brief is generated
    // Then it names the environment variable the runner must answer through
    expect(brief().prompt).toContain('TASKS_FLOW_TEST_REPORT')
  })

  it('operator reads the brief sees the report contract: checks with name, status and message', () => {
    // Given the shape of the report the board parser knows
    const prompt = brief().prompt
    // When the brief teaches the run to write it
    // Then the keys, the three statuses and the one red rule all appear
    expect(prompt).toContain('"checks"')
    expect(prompt).toContain('"name"')
    expect(prompt).toContain('"status"')
    expect(prompt).toContain('"message"')
    for (const status of ['"passed"', '"failed"', '"skipped"']) expect(prompt).toContain(status)
    expect(prompt).toMatch(/at least one .{0,40}failed/i)
  })

  it('operator reads the brief sees the gate coverage rule: a gate is a check or a named skip', () => {
    // Given a project whose board test could be narrower than its own CI
    const prompt = brief().prompt
    // When the brief teaches the runner which checks to write
    // Then it demands the whole gate set and a skip that names what is missing, so a red gate cannot leave the
    // Test column green by never being run
    expect(prompt).toMatch(/whole gate set/i)
    expect(prompt).toMatch(/names what is missing/i)
    expect(prompt).toMatch(/never dropped from the report/i)
  })

  it('operator reads the brief sees the passport path and its full schema', () => {
    // Given the passport file the probe will read from the base branch
    const prompt = brief().prompt
    // When the brief asks the run to create it
    // Then the path and all four fields of the schema are named
    expect(prompt).toContain('.dsh-tasks-flow/test.json')
    for (const key of ['"command"', '"reportPath"', '"timeoutMinutes"', '"runner"']) expect(prompt).toContain(key)
  })

  it('operator reads the brief sees the force-add the board directory demands', () => {
    // Given a repository that hides the board directory behind a local exclude
    // When the brief tells the run to commit the passport
    // Then it names the force-add a plain commit of that path would need
    expect(brief().prompt).toContain('git add -f .dsh-tasks-flow/test.json')
  })

  it('operator reads the brief sees the AGENTS.md section with no size ceiling', () => {
    // Given instruction files that carry no per-file ceiling
    const prompt = brief().prompt
    // When the brief asks the run to document the gates
    // Then it names the file and states that a larger section is accepted
    expect(prompt).toContain('AGENTS.md')
    expect(prompt).toContain('a larger file is accepted')
    expect(prompt).not.toMatch(/8192|8\s?KiB|byte budget/i)
  })

  it('operator reads the brief sees the gates and the commit the run owes', () => {
    // Given the release rule of the board: the work lands through its own gates
    const prompt = brief().prompt
    // When the brief closes the instructions
    // Then it asks for the project gates and for committing the result
    expect(prompt).toMatch(/\bgates?\b/i)
    expect(prompt).toMatch(/\bcommit\b/i)
  })

  it('operator reads the brief sees the probe verdict and the card that waits for it', () => {
    // Given a missing passport and one held card named in the verdict
    const { description, prompt } = brief()
    // When the brief is generated
    // Then the description carries the probe reason and the prompt names the waiting card
    expect(description).toContain('no test passport')
    expect(prompt).toContain('Add the widget')
  })

  it('operator reads the brief sees an expected result the board can judge against', () => {
    // Given the brief of a missing passport
    const { expectedResult } = brief()
    // When the board stores the card
    // Then the expected result states the passport and asks for more than a word
    expect(expectedResult).toContain('.dsh-tasks-flow/test.json')
    expect(expectedResult).toMatch(/gate\s+set/i)
    expect(expectedResult.length).toBeGreaterThan(0)
  })

  it('operator reads the brief sees the prompt fit the board limit of a run prompt', () => {
    // Given the byte budget a model-facing prompt stays under
    // When the brief is generated
    // Then the prompt it travels into still fits
    expect(brief().prompt.length).toBeLessThan(8192)
  })
})
