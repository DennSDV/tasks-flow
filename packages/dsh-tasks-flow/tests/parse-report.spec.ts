import { describe, expect, it } from 'vitest'
import {
  formatParseReportNotes,
  isParseReportEmpty,
  parseParseReport,
  renderParseReport,
  PARSE_REPORT_EXTRA_LIMIT,
  PARSE_REPORT_LIST_LIMIT,
  type ParseReportLabels,
} from '../src/core/parse-report.ts'
import type { TasksFlowParseAnalysis } from '../src/core/parse-analysis.ts'

const labels: ParseReportLabels = {
  title: 'Title',
  type: 'Kind',
  expectedResult: 'Expected result',
  skills: 'Skills',
  tools: 'Tools',
  description: 'Description',
  prompt: 'Run prompt',
  context: 'Context',
  constraints: 'Constraints',
  dependencies: 'Dependencies',
  risks: 'Risks',
  unknowns: 'Open questions',
  suggestions: 'Proposals',
  definitionOfDone: 'Definition of done',
  kinds: { feature: 'Feature', task: 'Task', bug: 'Bug', research: 'Research', experiment: 'Experiment' },
}

const analysis: TasksFlowParseAnalysis = {
  skills: ['dsh-web-agent-coding', 'writing-plans'],
  tools: ['read', 'grep'],
  context: ['the export loads everything into memory'],
  constraints: ['keep the v1 format'],
  dependencies: [],
  risks: ['large ledgers time out'],
  unknowns: ['the memory budget'],
  suggestions: ['stream the payload'],
  definitionOfDone: ['a 10k-card ledger exports under 5s'],
}

describe('parse report rendering', () => {
  it('operator parsing a draft sees the field values under their names first', () => {
    // Given a parse draft with all three fields and a kind
    // When the report is rendered
    const report = renderParseReport({
      title: 'Rework the export',
      type: 'bug',
      expectedResult: 'the export streams',
      description: 'It loads everything into memory.',
      prompt: 'Rework the export to stream the payload.',
      analysis,
    }, labels)

    // Then the named values lead the report in the reading order
    const lines = report.split('\n')
    expect(lines[0]).toBe('Title: Rework the export')
    expect(lines[1]).toBe('')
    expect(lines[2]).toBe('Kind: Bug')
    expect(report.indexOf('Expected result:')).toBeLessThan(report.indexOf('Description:'))
    expect(report.indexOf('Description:')).toBeLessThan(report.indexOf('Run prompt:'))
    expect(report.indexOf('Run prompt:')).toBeLessThan(report.indexOf('Tools:'))
  })

  it('operator parsing a draft without an analysis gets only the field sections', () => {
    // Given a plain three-field draft
    // When the report is rendered
    const report = renderParseReport({ title: 'T', description: 'D', prompt: 'P' }, labels)

    // Then no analysis section is rendered, and skills and tools are absent
    expect(report).not.toContain('Skills')
    expect(report).not.toContain('Tools:')
    expect(report).not.toContain('Risks:')
    expect(report).toContain('Description:\nD')
  })

  it('operator parsing facets sees them as bulleted sections in the review order', () => {
    // Given a draft whose analysis carries six non-empty facets
    // When the report is rendered
    const report = renderParseReport({ title: '', description: '', prompt: '', analysis }, labels)

    // Then each facet reads as a label with dash items, empty ones absent
    expect(report).toContain('Context:\n- the export loads everything into memory')
    expect(report).toContain('Proposals:\n- stream the payload')
    expect(report).toContain('Open questions:\n- the memory budget')
    expect(report).not.toContain('Dependencies:')
    expect(report).toContain('Skills: dsh-web-agent-coding, writing-plans')
    expect(report).toContain('Tools: read, grep')
  })

  it('operator parsing a body line that looks like a section sees it escaped', () => {
    // Given a description that carries a line starting like a known label
    // When the report is rendered
    const report = renderParseReport({ title: 'T', description: 'Two ways:\nTools: read, grep\nDone.', prompt: 'P' }, labels)

    // Then the body line is escaped so parsing cannot mistake it for a section
    expect(report).toContain('\n  Tools: read, grep\n')
  })
})

describe('parse report read-back', () => {
  it('operator applying a report gets the rendered draft back unchanged', () => {
    // Given a full draft rendered and re-read without edits
    const draft = {
      title: 'Rework the export',
      type: 'bug',
      expectedResult: 'the export streams\nwithout loading all rows',
      description: 'It loads everything into memory.\nWorse on big ledgers.',
      prompt: 'Rework the export to stream the payload.',
      analysis,
    }
    // When the report is rendered and read back without edits
    const parsed = parseParseReport(renderParseReport(draft, labels), labels)

    // Then every field, skill, tool and facet survives the round trip
    expect(parsed.title).toBe('Rework the export')
    expect(parsed.type).toBe('bug')
    expect(parsed.expectedResult).toBe('the export streams\nwithout loading all rows')
    expect(parsed.description).toBe('It loads everything into memory.\nWorse on big ledgers.')
    expect(parsed.prompt).toBe('Rework the export to stream the payload.')
    expect(parsed.skills).toEqual(['dsh-web-agent-coding', 'writing-plans'])
    expect(parsed.tools).toEqual(['read', 'grep'])
    expect(parsed.context).toEqual(analysis.context)
    expect(parsed.risks).toEqual(analysis.risks)
    expect(parsed.suggestions).toEqual(analysis.suggestions)
    expect(parsed.extras).toEqual([])
  })

  it('operator editing the text changes what the apply step reads', () => {
    // Given a rendered report whose title and one risk the operator reworded
    const report = renderParseReport({ title: 'Rework the export', description: 'D', prompt: 'P', analysis }, labels)
      .replace('Title: Rework the export', 'Title: Speed up the export')
      .replace('- large ledgers time out', '- huge ledgers stall the request')
    // When the edited report is read back
    const parsed = parseParseReport(report, labels)

    // Then the edited words are what the form would receive
    expect(parsed.title).toBe('Speed up the export')
    expect(parsed.risks).toEqual(['huge ledgers stall the request'])
  })

  it('operator adding own columns keeps them as extra sections', () => {
    // Given a report the operator extended with two columns of their own
    const report = `${renderParseReport({ title: 'T', description: 'D', prompt: 'P' }, labels)}\n\nWho reviews:\n- the team\n\nRollback:\n- revert the one commit`
    // When the extended report is read back
    const parsed = parseParseReport(report, labels)

    // Then the added columns survive verbatim for the description block
    expect(parsed.extras).toEqual([
      { label: 'Who reviews', items: ['the team'] },
      { label: 'Rollback', items: ['revert the one commit'] },
    ])
  })

  it('operator naming the kind in its own words still gets the kind', () => {
    // Given Kind lines with the display name, the raw id and a foreign word
    // When each line is read back
    const byDisplay = parseParseReport('Kind: Research', labels)
    const byId = parseParseReport('Kind: bug', labels)
    const unknown = parseParseReport('Kind: incident', labels)

    // Then display names and ids map back, and an unknown name reads as none
    expect(byDisplay.type).toBe('research')
    expect(byId.type).toBe('bug')
    expect(unknown.type).toBe('')
  })

  it('operator deleting a section leaves that field for the apply step to skip', () => {
    // Given a report stripped of the title and prompt sections
    // When the stripped report is read back
    const parsed = parseParseReport('Description:\njust the note', labels)

    // Then the removed sections read empty rather than throwing
    expect(parsed.title).toBe('')
    expect(parsed.prompt).toBe('')
    expect(parsed.description).toBe('just the note')
  })

  it('operator writing malformed values gets them bounded, not fatal', () => {
    // Given a skills line past the card cap and a kind of a wrong shape
    const report = `Skills: ${Array.from({ length: PARSE_REPORT_LIST_LIMIT + 4 }, (_, i) => `s${i}`).join(', ')}\n\nTitle: ${'x'.repeat(400)}`
    // When the malformed report is read back
    const parsed = parseParseReport(report, labels)

    // Then skills keep the card's own cap and the title keeps the line cap
    expect(parsed.skills).toHaveLength(8)
    expect(parsed.title).toHaveLength(300)
  })

  it('operator adding more extra columns than the cap gets the first ones kept', () => {
    // Given more extra sections than the report keeps
    const report = Array.from({ length: PARSE_REPORT_EXTRA_LIMIT + 3 }, (_, index) => `Column ${index}:\n- item ${index}`).join('\n\n')
    // When the crowded report is read back
    const parsed = parseParseReport(report, labels)

    // Then only the cap survives, in order
    expect(parsed.extras).toHaveLength(PARSE_REPORT_EXTRA_LIMIT)
    expect(parsed.extras[0]!.label).toBe('Column 0')
  })

  it('operator writing text before any label gets it kept as an unlabeled extra', () => {
    // Given a free preamble line that names no section
    // When the report is read back
    const parsed = parseParseReport('a stray thought\n\nTitle: T', labels)

    // Then nothing is lost: the preamble rides the extra sections
    expect(parsed.extras).toEqual([{ label: '', items: ['a stray thought'] }])
    expect(parsed.title).toBe('T')
  })

  it('operator parsing a facet list past the cap gets it bounded and deduped', () => {
    // Given a Risks section with repeats and more items than the cap
    const many = Array.from({ length: PARSE_REPORT_LIST_LIMIT + 5 }, (_, index) => `- risk ${index % 30}`)
    // When the long list is read back
    const parsed = parseParseReport(['Risks:', ...many].join('\n'), labels)

    // Then the list stops at the cap without duplicates
    expect(parsed.risks.length).toBeLessThanOrEqual(PARSE_REPORT_LIST_LIMIT)
    expect(new Set(parsed.risks).size).toBe(parsed.risks.length)
  })

  it('operator applying an empty report gets the signal that there is nothing to write', () => {
    // Given a report with no value anywhere
    // When the report is read back
    const parsed = parseParseReport('\n\n   \n', labels)

    // Then the apply step has nothing to do
    expect(isParseReportEmpty(parsed)).toBe(true)
    expect(isParseReportEmpty(parseParseReport('Title: T', labels))).toBe(false)
  })
})

describe('parse report notes block', () => {
  it('operator applying the report gets the non-field sections into the notes block', () => {
    // Given a read-back report with facets, tools and one own column
    const parsed = parseParseReport(renderParseReport({ title: 'T', description: 'D', prompt: 'P', analysis }, labels)
      + '\n\nRollback plan:\n- revert the commit', labels)

    // When the apply step builds the block for the description
    const notes = formatParseReportNotes(parsed, labels, 'AI analysis')

    // Then the field values are not there and everything else is
    expect(notes).not.toContain('Title')
    expect(notes).toContain('Tools: read, grep')
    expect(notes).toContain('Context:\n- the export loads everything into memory')
    expect(notes).toContain('Proposals:\n- stream the payload')
    expect(notes).toContain('Rollback plan:\n- revert the commit')
    expect(notes.split('\n')[0]).toBe('AI analysis')
  })

  it('operator applying a fields-only report gets an empty notes block', () => {
    // Given a report that names no facet and carries no extra section
    const parsed = parseParseReport(renderParseReport({ title: 'T', description: 'D', prompt: 'P' }, labels), labels)

    // When the apply step builds the notes block
    // Then the description stays the operator's text alone
    expect(formatParseReportNotes(parsed, labels, 'AI analysis')).toBe('')
  })
})
