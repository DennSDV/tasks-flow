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

/**
 * The same draft in English, without the kind.
 *
 * The kind of a card is a name of a type, not a wording: it is the same in
 * every language, so the English wording carries the text fields and the
 * analysis only.
 */
export interface ParseReportEnglishDraft {
  title: string
  description: string
  prompt: string
  expectedResult?: string
  analysis?: TasksFlowParseAnalysis
}

/**
 * The two wordings one report section carries.
 *
 * `note` is the wording in the language of the note the operator pasted,
 * `en` the English wording of the same work. The wording of the note is
 * what the operator reads first; English is the version the board can hand
 * to anyone who works in English.
 */
export type ParseReportLanguage = 'note' | 'en'

/**
 * One section of the report the operator reviews.
 *
 * The report is reviewed section by section, so each section keeps its own
 * body in BOTH wordings: the wording of the note (the default) and the
 * English one the parse returned beside it. A toggle switches which of the
 * two the operator sees and edits; the other one keeps what was written into
 * it, so switching back never loses an edit.
 */
export interface ParseReportSection {
  /** Identity of the section: a field or facet key, or `extra:<label>`. */
  key: string
  /** The label the section header shows. */
  label: string
  /** Whether the section carries a form field (the short mode never hides it). */
  required: boolean
  /** The body in the language of the note. */
  note: string
  /** The body in English; the wording of the note when the parse returned none. */
  en: string
  /**
   * Whether the English wording differs from the wording of the note.
   *
   * A parse that could not translate (or a note that is already English)
   * leaves both sides equal. The toggle is then a control that changes
   * nothing, so the board does not show it.
   */
  translated: boolean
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
/** Known section labels, by field key, in the report's reading order. */
const FIELD_KEYS = ['title', 'type', 'expectedResult', 'skills', 'description', 'prompt', 'tools'] as const

/** The sections of the report, in the order the report reads. */
const SECTION_KEYS = [...FIELD_KEYS, ...FACET_KEYS] as const
/** The sections whose value stands on the start line. */
const SINGLE_LINE_SECTIONS = new Set<string>(['title', 'type', 'skills', 'tools'])
/**
 * The sections that carry a form field.
 *
 * The short mode hides everything that is not a field of the card: the
 * analysis facets (context, constraints, dependencies, risks, open
 * questions, proposals, the definition of done), the advisory tools and the
 * operator's own columns. The fields stay — a card without a title, a
 * description or a prompt is not a card — and so does the expected result
 * and the skills, which look like facets but are fields of their own.
 */
const REQUIRED_SECTIONS = new Set<string>(['title', 'type', 'expectedResult', 'skills', 'description', 'prompt'])
/** The prefix an operator-named column carries in its section key. */
export const EXTRA_SECTION_PREFIX = 'extra:'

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

/** One `Label:` + bulleted section block; empty when the list is blank. */
function bulletsLines(label: string, items: readonly string[]): string[] {
  if (items.length === 0) return []
  return [`${label}:`, ...items.map(item => `- ${item}`)]
}

/** Join section blocks the way the report reads: blank line between sections. */
function joinSections(sections: readonly string[][]): string {
  return sections.filter(section => section.length > 0).map(section => section.join('\n')).join('\n\n')
}

/** Trim a raw body block given as text: keep internal lines, drop the blank ones. */
function rawText(value: string): string {
  return rawBlock(value.replace(/\r\n?/g, '\n').split('\n'))
}

/** The facet items of one analysis list, read by the section's key. */
function facetItemsOf(analysis: TasksFlowParseAnalysis | undefined, key: string): string[] {
  if (analysis === undefined) return []
  const items = (analysis as unknown as Record<string, unknown>)[key]
  return Array.isArray(items) ? items.filter(item => typeof item === 'string') : []
}

/**
 * The body of one section, read out of a draft in one language.
 *
 * @param draft - the wording of the work in that language.
 * @param key - the section to read.
 * @returns the body the section shows; an empty string when it carries nothing.
 */
function sectionBody(draft: ParseReportEnglishDraft, key: string): string {
  switch (key) {
    case 'title': return singleValue(draft.title)
    case 'expectedResult': return rawText(draft.expectedResult ?? '')
    case 'description': return rawText(draft.description)
    case 'prompt': return rawText(draft.prompt)
    case 'skills': return (draft.analysis?.skills ?? []).join(', ')
    case 'tools': return (draft.analysis?.tools ?? []).join(', ')
    default: return facetItemsOf(draft.analysis, key).map(item => `- ${item}`).join('\n')
  }
}

/**
 * Build the sections the operator reviews, one per proposed value.
 *
 * Every section carries the wording of the note and the English one beside
 * it. When the parse returned no English wording, the English side falls
 * back to the wording of the note, and the section says so: the toggle is
 * then a control that would change nothing, and the board hides it.
 *
 * @param note - the draft in the language of the note.
 * @param english - the same draft in English, when the parse returned one.
 * @param labels - the section labels in the language the dialog shows.
 * @param englishLabels - the section labels in English.
 * @returns the sections of the report, in the order the report reads.
 */
export function buildParseReportSections(
  note: ParseReportDraft,
  english: ParseReportEnglishDraft | undefined,
  labels: ParseReportLabels,
  englishLabels: ParseReportLabels,
): ParseReportSection[] {
  const sections: ParseReportSection[] = []
  for (const key of SECTION_KEYS) {
    if (key === 'type') {
      // The kind is a name of a type, not a wording: both languages name it,
      // each in its own display name.
      const kind = note.type ?? ''
      if (kind === '') continue
      sections.push({
        key,
        label: labels.type,
        required: REQUIRED_SECTIONS.has(key),
        note: labels.kinds[kind] ?? kind,
        en: englishLabels.kinds[kind] ?? kind,
        translated: false,
      })
      continue
    }
    const noteBody = sectionBody(note, key)
    const englishBody = english === undefined ? noteBody : sectionBody(english, key)
    if (noteBody === '' && englishBody === '') continue
    sections.push({
      key,
      label: labels[key],
      required: REQUIRED_SECTIONS.has(key),
      note: noteBody,
      en: englishBody,
      translated: englishBody !== noteBody,
    })
  }
  return sections
}

/** The label one section carries in the text of a given language. */
function sectionLabel(section: ParseReportSection, labels: ParseReportLabels): string {
  if (section.key.startsWith(EXTRA_SECTION_PREFIX)) return section.label
  const label = labels[section.key as keyof ParseReportLabels]
  return typeof label === 'string' ? label : section.label
}

/**
 * The label one section carries in the text of a given language.
 *
 * The section header of the review shows the label of the language the
 * section is shown in, so an English section is named in English.
 *
 * @param section - the section to name.
 * @param labels - the label set of that language.
 * @returns the label of the section.
 */
export function parseReportSectionLabel(section: ParseReportSection, labels: ParseReportLabels): string {
  return sectionLabel(section, labels)
}

/**
 * Render the sections of a report as the one text the report grammar reads.
 *
 * The text is what the apply step parses back, so it carries the same
 * grammar as the report the parse rendered: a section starts with its label,
 * a one-line value stands on that line, and a body follows it. The label
 * comes from the label set of the language being rendered, so the English
 * text names its sections in English.
 *
 * @param sections - the sections the operator reviews.
 * @param language - the language to render.
 * @param labels - the section labels of that language.
 * @returns the report text of that language.
 */
export function renderParseReportSections(
  sections: readonly ParseReportSection[],
  language: ParseReportLanguage,
  labels: ParseReportLabels,
): string {
  const known = knownLabels(labels)
  const blocks: string[][] = []
  for (const section of sections) {
    const body = language === 'en' ? section.en : section.note
    if (body.trim() === '') continue
    const label = sectionLabel(section, labels)
    if (SINGLE_LINE_SECTIONS.has(section.key)) {
      blocks.push([`${label}: ${singleValue(body)}`])
      continue
    }
    blocks.push([`${label}:`, ...body.replace(/\r\n?/g, '\n').split('\n').map(line => escapeBody(line, known))])
  }
  return joinSections(blocks)
}

/**
 * Whether one section label names a section the report already carries.
 *
 * An operator column of their own must not shadow a known section: the
 * grammar reads the first section it knows, so a column named like one of
 * them would swallow the other.
 *
 * @param label - the label the operator typed.
 * @param labels - the known labels of the report.
 * @returns true when the label is free to use.
 */
export function isFreeReportSectionLabel(label: string, labels: ParseReportLabels): boolean {
  const wanted = label.trim().toLowerCase()
  if (wanted === '') return false
  return !knownLabels(labels).some(known => known.toLowerCase() === wanted)
}

/**
 * Render the parse draft as the single editable report text.
 *
 * The one-text report is the section list rendered in one language: the
 * dialog reads the sections one by one, and this is the same report as the
 * one flat text the grammar reads back.
 *
 * @param draft - the parsed fields and analysis as the Host returned them.
 * @param labels - the section labels in the active language.
 * @returns the report text; the operator edits this before applying it.
 */
export function renderParseReport(draft: ParseReportDraft, labels: ParseReportLabels): string {
  return renderParseReportSections(buildParseReportSections(draft, undefined, labels, labels), 'note', labels)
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
