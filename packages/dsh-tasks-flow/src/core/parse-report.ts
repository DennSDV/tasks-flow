/**
 * The editable report a parse is reviewed in (card #16, report-first flow).
 *
 * A parse never writes into the form directly. It renders one plain-text
 * report — the proposed field values first (title, kind, expected result,
 * skills, description, prompt), then the analysis facets (tools, context,
 * constraints, dependencies, risks, open questions, proposals, definition of
 * done). The operator edits that single text block: reword proposals, drop
 * sections, add columns of their own ("Open questions", "Risks", anything) —
 * and only "Add to fields" maps the edited report back onto the form: the
 * known sections fill their fields, skills join the skill selection, the kind
 * becomes a proposal, and everything that is not a field (facets, extra
 * sections) goes into the description as a labelled block so it persists with
 * the card.
 *
 * The report grammar is deliberately small and round-trip safe:
 * - a section starts on a line whose trimmed text begins with `<Label>:`;
 *   known labels come from the caller's label set;
 * - `Title`, `Kind`, `Skills`, `Tools` carry their value on the start line;
 *   every other section carries its body on the following lines;
 * - facet bodies use `- ` bullet lines; field bodies (description, prompt,
 *   expected result) carry raw text;
 * - an unlisted short `Label:` line opens an extra section the operator
 *   added; it survives parsing and rides into the description block;
 * - a body line that would read as a section start is escaped on render by
 *   two leading spaces, and the escape is removed on parse.
 */
import { normalizeSkillSelection } from './skill-selection.ts'
import type { TasksFlowParseAnalysis } from './parse-analysis.ts'

/** Most items one parsed report section keeps. */
export const PARSE_REPORT_LIST_LIMIT = 40
/** Longest one parsed report item may be (characters). */
export const PARSE_REPORT_ITEM_LIMIT = 1000
/** Most tools one parsed report keeps. */
export const PARSE_REPORT_TOOL_LIMIT = 16
/** Most skills one parsed report keeps (the card's own skill cap). */
export const PARSE_REPORT_SKILL_LIMIT = 8
/** Most extra (operator-named) sections one parsed report keeps. */
export const PARSE_REPORT_EXTRA_LIMIT = 12
/** Longest extra section label the parsed report keeps (characters). */
export const PARSE_REPORT_EXTRA_LABEL_LIMIT = 60
/** Longest one single-line section value may be (characters). */
const PARSE_REPORT_LINE_LIMIT = 300
/** The two-space prefix that keeps a body line from reading as a section. */
const ESCAPE_PREFIX = '  '
/** A short line ending in a colon is an operator-named section start. */
const EXTRA_LABEL_LINE = /^\S[^:]{0,59}:$/

/** The section labels a report is rendered with and parsed back by. */
export interface ParseReportLabels {
  title: string
  type: string
  expectedResult: string
  skills: string
  tools: string
  description: string
  prompt: string
  context: string
  constraints: string
  dependencies: string
  risks: string
  unknowns: string
  suggestions: string
  definitionOfDone: string
  /** Raw kind id to the display name the report shows and parses back. */
  kinds: Readonly<Record<string, string>>
}

/** The draft shape a report renders: the parse reply fields and analysis. */
export interface ParseReportDraft {
  title: string
  description: string
  prompt: string
  type?: string
  expectedResult?: string
  analysis?: TasksFlowParseAnalysis
}

/** One extra section the operator (or the model) added beside the known ones. */
export interface ParsedReportExtra {
  label: string
  items: string[]
}

/** What "Add to fields" reads back out of the edited report. */
export interface ParsedParseReport {
  title: string
  /** The kind id the Kind section names, or empty when it names none. */
  type: string
  expectedResult: string
  skills: string[]
  tools: string[]
  description: string
  prompt: string
  context: string[]
  constraints: string[]
  dependencies: string[]
  risks: string[]
  unknowns: string[]
  suggestions: string[]
  definitionOfDone: string[]
  extras: ParsedReportExtra[]
}

/** The facet sections, in the order the report reads. */
const FACET_KEYS = ['context', 'constraints', 'dependencies', 'risks', 'unknowns', 'suggestions', 'definitionOfDone'] as const
type FacetKey = typeof FACET_KEYS[number]
/** Known section labels, by field key, in the report's reading order. */
const FIELD_KEYS = ['title', 'type', 'expectedResult', 'skills', 'description', 'prompt', 'tools'] as const

/** Fold one line to the bounded single-line value a field keeps. */
function singleValue(value: string): string {
  const text = value.replace(/\s+/g, ' ').trim()
  return text.length <= PARSE_REPORT_LINE_LIMIT ? text : text.slice(0, PARSE_REPORT_LINE_LIMIT)
}

/** Trim one body line to a bounded single item, dropping a leading bullet. */
function bodyItem(value: string): string {
  const text = value.replace(/^[-*]\s+/, '').replace(/\s+/g, ' ').trim()
  if (text === '') return ''
  return text.length <= PARSE_REPORT_ITEM_LIMIT ? text : text.slice(0, PARSE_REPORT_ITEM_LIMIT)
}

/** Trim a raw body block: keep internal lines, drop the surrounding blank ones. */
function rawBlock(lines: readonly string[]): string {
  const kept = [...lines]
  while (kept.length > 0 && kept[0]!.trim() === '') kept.shift()
  while (kept.length > 0 && kept[kept.length - 1]!.trim() === '') kept.pop()
  return kept.join('\n')
}

/** Collect the bounded, deduped items of one bulleted section. */
function facetItems(lines: readonly string[]): string[] {
  const items: string[] = []
  const seen = new Set<string>()
  for (const line of lines) {
    const text = bodyItem(line)
    if (text === '' || seen.has(text)) continue
    seen.add(text)
    items.push(text)
    if (items.length >= PARSE_REPORT_LIST_LIMIT) break
  }
  return items
}

/** The rest of the line when it opens the named section, else undefined. */
function sectionRest(line: string, label: string): string | undefined {
  const trimmed = line.trim()
  const want = `${label.toLowerCase()}:`
  if (!trimmed.toLowerCase().startsWith(want)) return undefined
  return trimmed.slice(want.length).trim()
}

/** Every known section label of one label set. */
function knownLabels(labels: ParseReportLabels): string[] {
  return [...FIELD_KEYS, ...FACET_KEYS].map(key => labels[key])
}

/** The known label a line starts (unescaped lines only), else undefined. */
function matchSection(line: string, labels: readonly string[]): string | undefined {
  if (line.startsWith(ESCAPE_PREFIX)) return undefined
  for (const label of labels) {
    if (sectionRest(line, label) !== undefined) return label
  }
  return undefined
}

/** Escape a body line so it cannot read as a section start. */
function escapeBody(line: string, labels: readonly string[]): string {
  if (line.startsWith(ESCAPE_PREFIX)) return line
  if (matchSection(line, labels) !== undefined) return `${ESCAPE_PREFIX}${line}`
  // An operator-column-shaped line ("Next step:") would also open a section
  // on read-back, so it is escaped the same way.
  if (EXTRA_LABEL_LINE.test(line.trim())) return `${ESCAPE_PREFIX}${line}`
  return line
}

/** One `Label:` + raw-body section block; empty when the body is blank. */
function rawBlockLines(label: string, value: string, escapes: readonly string[]): string[] {
  if (value.trim() === '') return []
  return [`${label}:`, ...value.replace(/\r\n?/g, '\n').split('\n').map(line => escapeBody(line, escapes))]
}

/** One `Label:` + bulleted section block; empty when the list is blank. */
function bulletsLines(label: string, items: readonly string[]): string[] {
  if (items.length === 0) return []
  return [`${label}:`, ...items.map(item => `- ${item}`)]
}

/** Join section blocks the way the report reads: blank line between sections. */
function joinSections(sections: readonly string[][]): string {
  return sections.filter(section => section.length > 0).map(section => section.join('\n')).join('\n\n')
}

/**
 * Render the parse draft as the single editable report text.
 *
 * @param draft - the parsed fields and analysis as the Host returned them.
 * @param labels - the section labels in the active language.
 * @returns the report text; the operator edits this before applying it.
 */
export function renderParseReport(draft: ParseReportDraft, labels: ParseReportLabels): string {
  const known = knownLabels(labels)
  const analysis = draft.analysis
  const sections: string[][] = []
  if (draft.title !== '') sections.push([`${labels.title}: ${singleValue(draft.title)}`])
  if (draft.type !== undefined && draft.type !== '') {
    sections.push([`${labels.type}: ${labels.kinds[draft.type] ?? draft.type}`])
  }
  sections.push(rawBlockLines(labels.expectedResult, draft.expectedResult ?? '', known))
  if (analysis !== undefined && analysis.skills.length > 0) {
    sections.push([`${labels.skills}: ${analysis.skills.join(', ')}`])
  }
  sections.push(rawBlockLines(labels.description, draft.description, known))
  sections.push(rawBlockLines(labels.prompt, draft.prompt, known))
  if (analysis !== undefined && analysis.tools.length > 0) {
    sections.push([`${labels.tools}: ${analysis.tools.join(', ')}`])
  }
  for (const key of FACET_KEYS) {
    sections.push(bulletsLines(labels[key], analysis === undefined ? [] : analysis[key]))
  }
  return joinSections(sections)
}

/** Map a Kind-section value back onto a kind id (display name or raw id). */
function parseKind(value: string, labels: ParseReportLabels): string {
  const wanted = value.trim().toLowerCase()
  if (wanted === '') return ''
  for (const [id, display] of Object.entries(labels.kinds)) {
    if (id.toLowerCase() === wanted || display.toLowerCase() === wanted) return id
  }
  return ''
}

/** Split a Skills/Tools single-line value into a bounded, deduped list. */
function splitList(value: string, limit: number): string[] {
  const items: string[] = []
  const seen = new Set<string>()
  for (const part of value.split(/[,;]/)) {
    const text = part.replace(/\s+/g, ' ').trim()
    if (text === '' || seen.has(text.toLowerCase())) continue
    seen.add(text.toLowerCase())
    items.push(text)
    if (items.length >= limit) break
  }
  return items
}

/**
 * Read the (edited) report text back into the fields the form applies.
 *
 * Unknown short `Label:` sections are the operator's own columns: they are
 * not lost, and the notes block carries them into the description. Values
 * that no longer parse (a Kind of a name the board does not know) fall back
 * to empty — applying a report never throws and never blocks the form.
 *
 * @param text - the report as edited by the operator.
 * @param labels - the same label set the report was rendered with.
 */
export function parseParseReport(text: string, labels: ParseReportLabels): ParsedParseReport {
  const known = knownLabels(labels)
  const singleLine = new Set([labels.title, labels.type, labels.skills, labels.tools])
  const byLabel = new Map<string, string[]>()
  const order: string[] = []
  const extras: string[] = []
  let current: string | undefined
  const open = (label: string): string[] => {
    let bucket = byLabel.get(label)
    if (bucket === undefined) {
      bucket = []
      byLabel.set(label, bucket)
      order.push(label)
    }
    return bucket
  }
  for (const rawLine of text.replace(/\r\n?/g, '\n').split('\n')) {
    const label = matchSection(rawLine, known)
    if (label !== undefined) {
      current = label
      const rest = sectionRest(rawLine, label)!
      if (rest !== '') open(label).push(rest)
      continue
    }
    const escaped = rawLine.startsWith(ESCAPE_PREFIX)
    const line = escaped ? rawLine.slice(ESCAPE_PREFIX.length) : rawLine
    const trimmed = rawLine.trim()
    if (!escaped && trimmed !== '' && EXTRA_LABEL_LINE.test(trimmed)) {
      // An operator-named column: unknown to the field set, kept verbatim.
      current = trimmed.slice(0, -1).trim().slice(0, PARSE_REPORT_EXTRA_LABEL_LIMIT)
      if (!extras.includes(current)) extras.push(current)
      open(current)
      continue
    }
    if (current === undefined) {
      // Text before the first section: a stray preamble the operator wrote
      // by hand — keep it under the empty label so nothing is lost.
      if (line.trim() === '') continue
      if (!extras.includes('')) extras.push('')
      open('').push(line)
      continue
    }
    open(current).push(line)
  }
  const field = (label: string): string[] => byLabel.get(label) ?? []
  const single = (label: string): string => singleValue(field(label).join(' '))
  const report: ParsedParseReport = {
    title: single(labels.title),
    type: parseKind(single(labels.type), labels),
    expectedResult: rawBlock(field(labels.expectedResult)),
    skills: (normalizeSkillSelection(splitList(single(labels.skills), PARSE_REPORT_SKILL_LIMIT)) ?? []).slice(0, PARSE_REPORT_SKILL_LIMIT),
    tools: splitList(single(labels.tools), PARSE_REPORT_TOOL_LIMIT),
    description: rawBlock(field(labels.description)),
    prompt: rawBlock(field(labels.prompt)),
    context: facetItems(field(labels.context)),
    constraints: facetItems(field(labels.constraints)),
    dependencies: facetItems(field(labels.dependencies)),
    risks: facetItems(field(labels.risks)),
    unknowns: facetItems(field(labels.unknowns)),
    suggestions: facetItems(field(labels.suggestions)),
    definitionOfDone: facetItems(field(labels.definitionOfDone)),
    extras: [],
  }
  for (const label of extras) {
    if (report.extras.length >= PARSE_REPORT_EXTRA_LIMIT) break
    const items = facetItems(field(label))
    if (label === '' && items.length === 0) continue
    report.extras.push({ label, items })
  }
  return report
}

/** Whether the parsed report carries anything the apply step could write. */
export function isParseReportEmpty(report: ParsedParseReport): boolean {
  return report.title === ''
    && report.type === ''
    && report.expectedResult === ''
    && report.skills.length === 0
    && report.tools.length === 0
    && report.description === ''
    && report.prompt === ''
    && report.context.length === 0
    && report.constraints.length === 0
    && report.dependencies.length === 0
    && report.risks.length === 0
    && report.unknowns.length === 0
    && report.suggestions.length === 0
    && report.definitionOfDone.length === 0
    && report.extras.every(extra => extra.items.length === 0)
}

/**
 * Render the non-field part of the parsed report as the block the description
 * carries once the operator applies it: tools on one line, every non-empty
 * facet as a bulleted section, operator columns verbatim. Returns an empty
 * string when the report has nothing beside the form fields.
 */
export function formatParseReportNotes(report: ParsedParseReport, labels: ParseReportLabels, heading: string): string {
  const sections: string[][] = []
  if (report.tools.length > 0) sections.push([`${labels.tools}: ${report.tools.join(', ')}`])
  for (const key of FACET_KEYS) {
    sections.push(bulletsLines(labels[key], report[key]))
  }
  for (const extra of report.extras) {
    if (extra.label === '') {
      if (extra.items.length > 0) sections.push(extra.items.map(item => `- ${item}`))
      continue
    }
    sections.push(bulletsLines(extra.label, extra.items))
  }
  const body = joinSections(sections)
  if (body === '') return ''
  return `${heading}\n\n${body}`
}
