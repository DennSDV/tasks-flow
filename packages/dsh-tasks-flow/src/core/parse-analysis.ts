/**
 * The structured analysis a parse may carry beside the three draft fields.
 *
 * The analysis is a CREATION-TIME enrichment, not a ledger field: it fills the
 * form's existing fields (skills, expected result), proposes a feature
 * container the operator accepts, and can be appended to the description as a
 * structured block so it persists with the card. Nothing here reaches the
 * ledger on its own — the operator submits the form.
 *
 * The reply is untrusted text, so normalization is defensive: every list keeps
 * well-formed short items only, skills keep the deployment's name grammar and
 * (on the Host) only names the roster actually serves, and an analysis with
 * nothing usable in it is dropped instead of carried empty.
 */
import { normalizeSkillSelection } from './skill-selection.ts'

/** Most items one analysis list may carry. */
export const PARSE_ANALYSIS_LIST_LIMIT = 12
/** Longest one analysis item may be (characters). */
export const PARSE_ANALYSIS_ITEM_LIMIT = 300
/** Most tools one analysis may name. */
export const PARSE_ANALYSIS_TOOL_LIMIT = 12
/** Longest feature title a proposal may carry (characters). */
export const PARSE_FEATURE_TITLE_LIMIT = 120
/** Longest feature reason a proposal may carry (characters). */
export const PARSE_FEATURE_REASON_LIMIT = 300

/** A tool name is advisory, so its grammar is the common tool-name shape. */
const TOOL_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/
/** Longest tool name the analysis keeps. */
const TOOL_NAME_LIMIT = 64

/** The feature container a parse proposes for the work. */
export interface TasksFlowParseFeatureProposal {
  /** The proposed feature's title, in the language of the note. */
  title: string
  /** Why the work deserves a feature of its own; may be empty. */
  reason: string
}

/**
 * The structured review of the work a parse returns beside the draft fields.
 *
 * Every list holds short plain-text items in the language of the note; an
 * empty list means the note said nothing about that facet.
 */
export interface TasksFlowParseAnalysis {
  /** Skills the run should load; on the Host only roster names survive. */
  skills: string[]
  /** Tools the work will need; advisory names, never an execution grant. */
  tools: string[]
  /** A feature container the work deserves, when one card is not enough. */
  feature?: TasksFlowParseFeatureProposal
  /** Facts the note carries that the work needs. */
  context: string[]
  /** Limits the work must respect. */
  constraints: string[]
  /** What must exist or happen first. */
  dependencies: string[]
  /** What could go wrong. */
  risks: string[]
  /** What the note leaves unclear. */
  unknowns: string[]
  /** Verifiable checks that say the work is complete. */
  definitionOfDone: string[]
}

/** The section labels the description block is written with. */
export interface ParseAnalysisBlockLabels {
  heading: string
  tools: string
  context: string
  constraints: string
  dependencies: string
  risks: string
  unknowns: string
  definitionOfDone: string
}

/** Trim one model-provided item to a bounded single line. */
function item(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const text = value.replace(/\s+/g, ' ').trim()
  if (text === '') return undefined
  return text.length <= PARSE_ANALYSIS_ITEM_LIMIT ? text : text.slice(0, PARSE_ANALYSIS_ITEM_LIMIT)
}

/** Keep the well-formed items of one list: trim, dedupe, cap. */
function itemList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const items: string[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    const text = item(entry)
    if (text === undefined || seen.has(text)) continue
    seen.add(text)
    items.push(text)
    if (items.length >= PARSE_ANALYSIS_LIST_LIMIT) break
  }
  return items
}

/** Keep the well-formed tool names: trim, dedupe, cap. */
function toolList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const names: string[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const name = entry.trim()
    if (name === '' || name.length > TOOL_NAME_LIMIT || !TOOL_NAME_PATTERN.test(name) || seen.has(name)) continue
    seen.add(name)
    names.push(name)
    if (names.length >= PARSE_ANALYSIS_TOOL_LIMIT) break
  }
  return names
}

/** Read the feature proposal, when it carries a title. */
function featureProposal(value: unknown): TasksFlowParseFeatureProposal | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as { title?: unknown; reason?: unknown }
  const title = item(record.title)
  if (title === undefined) return undefined
  const reason = item(record.reason) ?? ''
  return {
    title: title.length <= PARSE_FEATURE_TITLE_LIMIT ? title : title.slice(0, PARSE_FEATURE_TITLE_LIMIT),
    reason: reason.length <= PARSE_FEATURE_REASON_LIMIT ? reason : reason.slice(0, PARSE_FEATURE_REASON_LIMIT),
  }
}

/**
 * Normalize a model-provided analysis into the shape the form accepts.
 *
 * @param value - the raw `analysis` member of the reply, untrusted.
 * @param skillRoster - the skill names the Host passed to the model; when
 *   given, a suggested skill the roster does not serve is dropped (the browser
 *   never invents a skill). Absent on the browser side, where the Host has
 *   already filtered.
 * @returns the normalized analysis, or undefined when nothing usable remains.
 */
export function normalizeParseAnalysis(value: unknown, skillRoster?: readonly string[]): TasksFlowParseAnalysis | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const record = value as Record<string, unknown>
  const roster = skillRoster === undefined ? undefined : new Set(skillRoster)
  const skills = (normalizeSkillSelection(record.skills) ?? [])
    .filter(name => roster === undefined || roster.has(name))
  const analysis: TasksFlowParseAnalysis = {
    skills,
    tools: toolList(record.tools),
    context: itemList(record.context),
    constraints: itemList(record.constraints),
    dependencies: itemList(record.dependencies),
    risks: itemList(record.risks),
    unknowns: itemList(record.unknowns),
    definitionOfDone: itemList(record.definitionOfDone),
  }
  const feature = featureProposal(record.feature)
  if (feature !== undefined) analysis.feature = feature
  const empty = analysis.skills.length === 0
    && analysis.tools.length === 0
    && analysis.feature === undefined
    && analysis.context.length === 0
    && analysis.constraints.length === 0
    && analysis.dependencies.length === 0
    && analysis.risks.length === 0
    && analysis.unknowns.length === 0
    && analysis.definitionOfDone.length === 0
  return empty ? undefined : analysis
}

/**
 * Render the analysis as the structured plain-text block the description
 * carries once the operator applies it. Skills and the feature proposal are
 * left out: skills live in the card's own field, and the feature proposal
 * becomes a card of its own when accepted.
 *
 * @param analysis - the normalized analysis.
 * @param labels - the section labels in the active language.
 * @returns the block, or an empty string when there is nothing to write.
 */
export function formatParseAnalysisBlock(analysis: TasksFlowParseAnalysis, labels: ParseAnalysisBlockLabels): string {
  const sections: Array<[string, readonly string[]]> = [
    [labels.context, analysis.context],
    [labels.constraints, analysis.constraints],
    [labels.dependencies, analysis.dependencies],
    [labels.risks, analysis.risks],
    [labels.unknowns, analysis.unknowns],
    [labels.definitionOfDone, analysis.definitionOfDone],
  ]
  const lines: string[] = []
  for (const [label, items] of sections) {
    if (items.length === 0) continue
    lines.push(`${label}:`)
    for (const entry of items) lines.push(`- ${entry}`)
  }
  if (analysis.tools.length > 0) lines.push(`${labels.tools}: ${analysis.tools.join(', ')}`)
  if (lines.length === 0) return ''
  return [labels.heading, ...lines].join('\n')
}
