import { describe, expect, it } from 'vitest'
import {
  formatParseAnalysisBlock,
  normalizeParseAnalysis,
  PARSE_ANALYSIS_ITEM_LIMIT,
  PARSE_ANALYSIS_LIST_LIMIT,
  PARSE_ANALYSIS_TOOL_LIMIT,
  PARSE_FEATURE_TITLE_LIMIT,
  type TasksFlowParseAnalysis,
} from '../src/core/parse-analysis.ts'

describe('parse analysis normalization', () => {
  it('operator parsing a value that is not an object gets no analysis', () => {
    // Given values that are not an analysis object
    const candidates = [undefined, null, 'analysis', []]

    // When the board normalizes each of them
    const results = candidates.map(value => normalizeParseAnalysis(value))

    // Then none of them yields an analysis
    expect(results).toEqual([undefined, undefined, undefined, undefined])
  })

  it('operator parsing an analysis with nothing usable gets no analysis', () => {
    // Given an empty object, blank items and a titleless feature
    const candidates = [{}, { skills: [], context: ['   '], feature: { title: '' } }, { context: 'not a list' }]

    // When the board normalizes each of them
    const results = candidates.map(value => normalizeParseAnalysis(value))

    // Then nothing usable means no analysis at all
    expect(results).toEqual([undefined, undefined, undefined])
  })

  it('operator parsing facet lists gets the well-formed items kept', () => {
    // Given facet lists with a blank, a non-string and a repeat
    const raw = {
      context: [' the export is slow ', '', 42, 'the export is slow'],
      constraints: ['keep the v1 format'],
      dependencies: ['the storage refactor'],
      risks: ['large ledgers time out'],
      unknowns: ['the memory budget'],
      definitionOfDone: ['exports under 5s'],
    }

    // When the board normalizes the analysis
    const analysis = normalizeParseAnalysis(raw)

    // Then every facet keeps its trimmed, deduped items
    expect(analysis).toEqual({
      skills: [],
      tools: [],
      context: ['the export is slow'],
      constraints: ['keep the v1 format'],
      dependencies: ['the storage refactor'],
      risks: ['large ledgers time out'],
      unknowns: ['the memory budget'],
      definitionOfDone: ['exports under 5s'],
    })
  })

  it('operator parsing an over-long list gets it capped and over-long items sliced', () => {
    // Given a list past the item cap and an item past the length cap
    const many = Array.from({ length: PARSE_ANALYSIS_LIST_LIMIT + 5 }, (_, index) => `item ${index}`)
    const long = 'x'.repeat(PARSE_ANALYSIS_ITEM_LIMIT + 50)

    // When the board normalizes both
    const capped = normalizeParseAnalysis({ context: [...many, long] })
    const sliced = normalizeParseAnalysis({ context: [long] })

    // Then the list stops at the cap and the item is sliced to it
    expect(capped?.context).toHaveLength(PARSE_ANALYSIS_LIST_LIMIT)
    expect(sliced?.context[0]).toHaveLength(PARSE_ANALYSIS_ITEM_LIMIT)
  })

  it('operator parsing skill suggestions gets the card grammar and cap enforced', () => {
    // Given names with a malformed one, a repeat, a non-string and more than eight
    const raw = { skills: ['good-skill', 'Bad_Name', 'good-skill', 'another-one', 7,
      's3', 's4', 's5', 's6', 's7', 's8', 's9'] }

    // When the board normalizes the analysis
    const analysis = normalizeParseAnalysis(raw)

    // Then only well-formed names survive, at most eight
    expect(analysis?.skills).toEqual(['good-skill', 'another-one', 's3', 's4', 's5', 's6', 's7', 's8'])
  })

  it('operator parsing skills against a roster gets only served skills kept', () => {
    // Given a suggestion the deployment serves and one it does not
    const raw = { skills: ['served-skill', 'invented-skill'] }

    // When the board normalizes against the roster it passed the model
    const analysis = normalizeParseAnalysis(raw, ['served-skill'])

    // Then only the served skill survives
    expect(analysis?.skills).toEqual(['served-skill'])
  })

  it('operator parsing tool suggestions gets well-formed names only, bounded and deduped', () => {
    // Given a repeat, a malformed name, a blank, a non-string and more than the cap
    const raw = { tools: ['read', 'read', 'mcp__server__tool', 'bad name!', '', 3,
      ...Array.from({ length: PARSE_ANALYSIS_TOOL_LIMIT + 3 }, (_, index) => `tool-${index}`)] }

    // When the board normalizes the analysis
    const analysis = normalizeParseAnalysis(raw)

    // Then the list is capped and keeps the well-formed names in order
    expect(analysis?.tools).toHaveLength(PARSE_ANALYSIS_TOOL_LIMIT)
    expect(analysis?.tools?.slice(0, 3)).toEqual(['read', 'mcp__server__tool', 'tool-0'])
  })

  it('operator parsing a feature proposal gets it only when it carries a title', () => {
    // Given a reason without a title, an over-long title and a title without a reason
    const reasonOnly = { feature: { reason: 'why' } }
    const longTitle = { feature: { title: 'x'.repeat(PARSE_FEATURE_TITLE_LIMIT + 20), reason: 'several deliverables' } }
    const noReason = { feature: { title: 'Export rework' } }

    // When the board normalizes each of them
    const dropped = normalizeParseAnalysis(reasonOnly)
    const sliced = normalizeParseAnalysis(longTitle)
    const kept = normalizeParseAnalysis(noReason)

    // Then the titleless proposal is gone, the title is sliced, and a missing reason reads empty
    expect(dropped).toBeUndefined()
    expect(sliced?.feature?.title).toHaveLength(PARSE_FEATURE_TITLE_LIMIT)
    expect(sliced?.feature?.reason).toBe('several deliverables')
    expect(kept?.feature).toEqual({ title: 'Export rework', reason: '' })
  })
})

describe('parse analysis description block', () => {
  const labels = {
    heading: 'AI analysis',
    tools: 'Tools',
    context: 'Context',
    constraints: 'Constraints',
    dependencies: 'Dependencies',
    risks: 'Risks',
    unknowns: 'Unknowns',
    definitionOfDone: 'Definition of done',
  }
  const analysis: TasksFlowParseAnalysis = {
    skills: ['some-skill'],
    tools: ['read', 'grep'],
    feature: { title: 'A feature', reason: 'why' },
    context: ['the export is slow'],
    constraints: [],
    dependencies: [],
    risks: ['large ledgers time out'],
    unknowns: [],
    definitionOfDone: ['exports under 5s'],
  }

  it('operator appending the analysis gets the non-empty facets as labelled lists', () => {
    // Given an analysis with three non-empty facets and tools
    // When the board formats the description block
    const block = formatParseAnalysisBlock(analysis, labels)

    // Then the heading, the item lists and the tools line are written in order
    expect(block).toBe([
      'AI analysis',
      'Context:',
      '- the export is slow',
      'Risks:',
      '- large ledgers time out',
      'Definition of done:',
      '- exports under 5s',
      'Tools: read, grep',
    ].join('\n'))
  })

  it('operator appending the analysis gets skills and the feature proposal left out', () => {
    // Given an analysis carrying a skill and a feature proposal
    // When the board formats the description block
    const block = formatParseAnalysisBlock(analysis, labels)

    // Then neither is written: they have their own homes on the card
    expect(block).not.toContain('some-skill')
    expect(block).not.toContain('A feature')
  })

  it('operator appending an empty analysis gets nothing written', () => {
    // Given an analysis whose every facet is empty
    const empty: TasksFlowParseAnalysis = {
      skills: ['some-skill'], tools: [], context: [], constraints: [],
      dependencies: [], risks: [], unknowns: [], definitionOfDone: [],
    }

    // When the board formats the description block
    const block = formatParseAnalysisBlock(empty, labels)

    // Then the block is empty, not a bare heading
    expect(block).toBe('')
  })
})
