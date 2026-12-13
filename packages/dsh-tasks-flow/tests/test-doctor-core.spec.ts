/**
 * The pure rules of the test doctor (design 2026-12-13 §4.5): the cron the
 * workspace gets, whether the doctor is active at all, the dedup marker of the
 * bug card it reports with, the brief of that card, and the stored result.
 */
import { describe, expect, it } from 'vitest'
import { Config, readConfigField } from '../src/index.ts'
import {
  DEFAULT_DOCTOR_CRON,
  TEST_DOCTOR_TAG,
  doctorBugBrief,
  isDoctorActive,
  isDoctorFailureOutcome,
  normalizeDoctorRunRecord,
  openTestDoctorBugCard,
  resolveDoctorCron,
  type DoctorRunRecord,
} from '../src/core/test-doctor.ts'
import { createTask, type TaskRecord } from '../src/core/tasks.ts'

function doctorCard(overrides: Partial<TaskRecord> = {}): TaskRecord {
  const card = createTask(
    { title: 'Base test is broken', description: '', prompt: '', tags: [{ name: TEST_DOCTOR_TAG }], workspaceId: 'ws-1' },
    1_700_000_000_000,
    'doctor-1',
  )
  return { ...card, ...overrides }
}

function redRecord(overrides: Partial<DoctorRunRecord> = {}): DoctorRunRecord {
  return {
    ranAt: 1_700_000_000_000,
    outcome: 'failed',
    command: 'pnpm test',
    checks: [
      { name: 'typecheck', status: 'passed' },
      { name: 'unit', status: 'failed', message: '3 tests failed' },
    ],
    outputTail: 'FAIL tests/unit.spec.ts\n3 tests failed',
    ...overrides,
  }
}

describe('doctor cron and activation', () => {
  it('operator gets the daily default cron when the workspace names none', () => {
    // Given a deployment that configured the doctor for no workspace
    // When the doctor resolves the cron of one workspace
    // Then the daily default is the answer
    expect(resolveDoctorCron(undefined, 'ws-1')).toBe(DEFAULT_DOCTOR_CRON)
    expect(resolveDoctorCron({}, 'ws-1')).toBe(DEFAULT_DOCTOR_CRON)
  })

  it('operator keeps the valid cron the workspace names and drops the invalid one', () => {
    // Given one workspace naming a valid cron and another naming garbage
    const crons = { 'ws-1': ' 15 4 * * 1 ', 'ws-2': 'not a cron', 'ws-3': '   ' }
    // When the doctor resolves each workspace's cron
    // Then the valid one survives trimmed and the broken ones fall back to daily
    expect(resolveDoctorCron(crons, 'ws-1')).toBe('15 4 * * 1')
    expect(resolveDoctorCron(crons, 'ws-2')).toBe(DEFAULT_DOCTOR_CRON)
    expect(resolveDoctorCron(crons, 'ws-3')).toBe(DEFAULT_DOCTOR_CRON)
    expect(resolveDoctorCron(crons, 'ws-4')).toBe(DEFAULT_DOCTOR_CRON)
  })

  it('operator disables the doctor per workspace and the off infrastructure mode disables it everywhere', () => {
    // Given flags that name one workspace off and modes that turn one workspace off
    const flags = { 'ws-off': false, 'ws-on': true }
    const modes = { 'ws-infra-off': 'off' }
    // When the doctor asks whether it is active per workspace
    // Then the explicit flag wins and the off mode silences even an explicit enable
    expect(isDoctorActive(undefined, undefined, 'ws-1')).toBe(true)
    expect(isDoctorActive(flags, modes, 'ws-off')).toBe(false)
    expect(isDoctorActive(flags, modes, 'ws-on')).toBe(true)
    expect(isDoctorActive(flags, modes, 'ws-unknown')).toBe(true)
    expect(isDoctorActive({ 'ws-infra-off': true }, modes, 'ws-infra-off')).toBe(false)
  })

  it('operator sees a broken flag entry never silence the doctor', () => {
    // Given a hand-edited config whose entry for the workspace is not a boolean
    const flags = { 'ws-1': 'no' }
    // When the doctor asks whether it is active
    // Then the broken entry reads as no entry and the doctor stays on
    expect(isDoctorActive(flags, {}, 'ws-1')).toBe(true)
  })
})

describe('doctor failure classes and dedup', () => {
  it('operator sees every broken-base outcome demand a card and a healthy run demand none', () => {
    // Given the outcome classes the design names
    // When the board decides whether a tick deserves a bug card
    // Then the design's five failure classes map to a card, the rest do not
    expect(isDoctorFailureOutcome('failed')).toBe(true)
    expect(isDoctorFailureOutcome('no-report')).toBe(true)
    expect(isDoctorFailureOutcome('timeout')).toBe(true)
    expect(isDoctorFailureOutcome('missing')).toBe(true)
    expect(isDoctorFailureOutcome('broken')).toBe(true)
    expect(isDoctorFailureOutcome('passed')).toBe(false)
    expect(isDoctorFailureOutcome('no-code')).toBe(false)
    expect(isDoctorFailureOutcome('error')).toBe(false)
  })

  it('operator sees an open doctor card block the next one for the same workspace', () => {
    // Given a board holding one doctor card that is not finished
    const tasks = [doctorCard()]
    // When the doctor looks for the open card of that workspace
    // Then it finds exactly that card
    expect(openTestDoctorBugCard(tasks, 'ws-1')?.id).toBe('doctor-1')
  })

  it('operator sees a done, archived or foreign doctor card leave the workspace unblocked', () => {
    // Given each card that must NOT block: finished, archived, other workspace,
    // and a plain card without the marker
    const done = doctorCard({ status: 'done' })
    const archived = doctorCard({ archivedAt: 1_700_000_001_000 })
    const foreign = doctorCard({ workspaceId: 'ws-2' })
    const plain = createTask({ title: 'Other', description: '', prompt: '', workspaceId: 'ws-1' }, 1_700_000_000_000, 'plain-1')
    // When the doctor looks for the open card of workspace ws-1
    // Then none of them counts as open
    expect(openTestDoctorBugCard([done], 'ws-1')).toBeUndefined()
    expect(openTestDoctorBugCard([archived], 'ws-1')).toBeUndefined()
    expect(openTestDoctorBugCard([foreign], 'ws-1')).toBeUndefined()
    expect(openTestDoctorBugCard([plain], 'ws-1')).toBeUndefined()
  })
})

describe('doctor run record', () => {
  it('operator sees a sound record re-read with its checks and tail intact', () => {
    // Given a record the doctor wrote for a red run
    // When the board reads the stored record back
    // Then re-reading a sound record changes nothing
    expect(normalizeDoctorRunRecord(redRecord())).toStrictEqual(redRecord())
  })

  it('operator sees a record with a broken field read as no record at all', () => {
    // Given records a hand-edited ledger could hold
    const broken = [
      undefined,
      'x',
      { ranAt: 'now', outcome: 'failed' },
      { ranAt: 1, outcome: 'exploded' },
      { ranAt: 1 },
      { ranAt: 1, outcome: 'failed', checks: [{ name: 'a', status: 'maybe' }] },
      { ranAt: 1, outcome: 'failed', checks: 'yes' },
    ]
    // When each is re-read
    // Then none survives
    for (const value of broken) expect(normalizeDoctorRunRecord(value)).toBeUndefined()
  })

  it('operator sees an oversized reason and tail bounded on re-read', () => {
    // Given a record whose free texts exceed the limits
    const value = redRecord({ reason: 'x'.repeat(5_000), outputTail: 'y'.repeat(50_000) })
    // When it is re-read
    // Then the texts come back inside the doctor's own limits
    const record = normalizeDoctorRunRecord(value)
    expect(record?.reason?.length ?? 0).toBeLessThanOrEqual(400)
    expect(record?.outputTail?.length ?? 0).toBeLessThanOrEqual(4_000)
  })
})

describe('doctor bug card brief', () => {
  it('operator sees a red run described by checks, tail and the command that ran', () => {
    // Given a doctor run whose report was red on the workspace named 'tasks-flow'
    const brief = doctorBugBrief({ projectName: 'tasks-flow', baseBranch: 'main', record: redRecord() })
    // When the board reads the brief of the bug card
    // Then every diagnostic fact is in it, once, in order
    expect(brief.title).toContain('tasks-flow')
    expect(brief.description).toContain('pnpm test')
    expect(brief.description).toContain('unit: failed')
    expect(brief.description).toContain('typecheck: passed')
    expect(brief.description).toContain('FAIL tests/unit.spec.ts')
    expect(brief.prompt).toContain('main')
    expect(brief.prompt).toContain('pnpm test')
    expect(brief.expectedResult).toContain('full test run')
  })

  it('operator sees a missing passport described by its reason instead of a report', () => {
    // Given a doctor tick that never reached a command
    const record: DoctorRunRecord = { ranAt: 1_700_000_000_000, outcome: 'missing', reason: 'the base branch carries no test passport' }
    const brief = doctorBugBrief({ projectName: 'shop', baseBranch: undefined, record })
    // When the board reads the brief
    // Then the reason is in it and no report section is invented
    expect(brief.description).toContain('the base branch carries no test passport')
    expect(brief.description).not.toContain('3 tests failed')
    expect(brief.title.length).toBeGreaterThan(0)
    expect(brief.prompt).toContain('.dsh-tasks-flow/test.json')
  })

  it('operator sees an output tail carried into the brief even without a report', () => {
    // Given a tick that died before writing any report but printed something
    const record: DoctorRunRecord = { ranAt: 1_700_000_000_000, outcome: 'no-report', reason: 'exit code 7', outputTail: 'Error: cannot find module' }
    const brief = doctorBugBrief({ projectName: 'shop', baseBranch: 'dev', record })
    // When the board reads the brief
    // Then the tail is quoted and no report section is invented
    expect(brief.description).toContain('Error: cannot find module')
    expect(brief.description).not.toContain('Report:')
    expect(brief.description).toContain('exit code 7')
  })
})

describe('the doctor settings of the board config', () => {
  /** The schema node one Config field declares, as the Host reads its volatility. */
  function configField(field: string): { meta?: { volatile?: boolean } } | undefined {
    const dict: Record<string, { meta?: { volatile?: boolean } }> = Config.dict ?? {}
    return dict[field]
  }

  it('operator opens the settings of an unconfigured board sees the doctor daily and on', () => {
    // Given a row without any doctor settings
    const value = Config({})
    // When the settings are read the way the plugin reads volatile fields
    const crons = readConfigField(value.doctorCron, {})
    const flags = readConfigField(value.doctorEnabled, {})
    // Then the workspace gets the daily default and stays active
    expect(crons).toEqual({})
    expect(flags).toEqual({})
    expect(resolveDoctorCron(crons, 'ws-1')).toBe(DEFAULT_DOCTOR_CRON)
    expect(isDoctorActive(flags, {}, 'ws-1')).toBe(true)
  })

  it('operator sees both doctor fields served as live-editable settings', () => {
    // Given the Config schema the Host serves as this entry's settings page
    // When the two doctor schema nodes are read
    // Then they are volatile, so an edit lands without a remount
    expect(configField('doctorCron')?.meta?.volatile).toBe(true)
    expect(configField('doctorEnabled')?.meta?.volatile).toBe(true)
  })

  it('operator storing a cron that is not a string is refused by the schema', () => {
    // Given a hand-edited row whose cron entry is a number and flag entry a word
    // When the schema resolves it
    // Then the value is refused, not stored
    expect(() => Config({ doctorCron: { 'ws-1': 5 as never } })).toThrow()
    expect(() => Config({ doctorEnabled: { 'ws-1': 'yes' as never } })).toThrow()
  })

  it('operator reads a stored cron the scheduler rejects falls back to the daily default', () => {
    // Given a map edited by hand into an expression the schedule module will not take
    // When the doctor cron is resolved from it
    // Then the daily default answers, and a padded valid cron is trimmed
    expect(resolveDoctorCron({ 'ws-1': 'every other tuesday' }, 'ws-1')).toBe(DEFAULT_DOCTOR_CRON)
    expect(resolveDoctorCron({ 'ws-1': ' 30 6 * * * ' }, 'ws-1')).toBe('30 6 * * *')
  })

  it('operator switches the infrastructure off sees the doctor off whatever its flag says', () => {
    // Given the mode off while the doctor flag stays true
    // When the board asks whether the doctor is active
    // Then the mode is the master switch
    expect(isDoctorActive({ 'ws-1': true }, { 'ws-1': 'off' }, 'ws-1')).toBe(false)
    // And a flag that is not exactly false keeps the doctor active
    expect(isDoctorActive({ 'ws-1': 'no' as never }, {}, 'ws-1')).toBe(true)
  })
})
