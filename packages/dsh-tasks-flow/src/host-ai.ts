/**
 * One-shot model parse behind the board's "parse pasted text" action
 * (issue #1540).
 *
 * The browser half never talks to a model: it posts the pasted text and the
 * route the user picked to the Host, which calls the injected `llm` service
 * once and answers with the draft fields the new-task form accepts — the
 * title, the description and the run prompt, plus the kind of card the note
 * asks for and the expected result, when the note carries them. The reply is
 * untrusted text, so extraction is defensive: code fences are stripped, the
 * first JSON object wins, and an unusable reply falls back to the user's own
 * words instead of an empty form.
 *
 * Beside the fields the reply may carry a structured analysis of the work
 * (skills, tools, a feature-container proposal, context, constraints,
 * dependencies, risks, unknowns, proposals, definition of done), and the
 * request carries what the form is creating (the kind, the parent feature,
 * the duplicate source) so the model shapes every field around that position
 * on the board. The Host passes the deployment's skill and tool rosters into
 * the call and filters the suggested skills against the roster it passed, so
 * a suggested skill is one the run could actually load. The draft is a
 * creation-time enrichment: the form shows it as one editable report and
 * nothing reaches the ledger until the operator applies and submits it.
 *
 * The main wording of the draft follows the NOTE the operator pasted: the
 * report speaks the language they wrote in. The reply carries the same work
 * in English beside it (`english`) and the code of the language the main
 * wording is written in (`language`), so the browser can label the two
 * wordings and offer each of them.
 */
import { createUserMessage, type LlmRuntime } from '@deepseek-ai/dsh-llm'
import { openOneShotStream } from './host/llm-dispatch.ts'
import { ROOT_TASK_TYPES } from './core/task-type.ts'
import { normalizeParseAnalysis } from './core/parse-analysis.ts'
import { parseLanguageName, readParseLanguageCode } from './core/parse-language.ts'
import { readParseEnglishDraft } from './protocol.ts'
import type { SkillCatalogEntry } from './core/skill-selection.ts'
import type { TaskType } from './core/tasks.ts'
import type { TasksFlowParseContext, TasksFlowParseDraft, TasksFlowParseRequest } from './protocol.ts'

/** How long one parse may take before the Host gives up on the model. */
export const TASK_PARSE_TIMEOUT_MS = 45_000
/** Largest pasted text one parse accepts (bytes). */
export const TASK_PARSE_MAX_INPUT = 16 * 1024
/** Longest title the form is willing to receive from a model. */
const TASK_PARSE_TITLE_LIMIT = 120
/** Most skills the parse prompt lists (the roster can be long). */
const PARSE_SKILL_ROSTER_LIMIT = 60
/** Longest skill description the parse prompt carries. */
const PARSE_SKILL_DESCRIPTION_LIMIT = 200
/** Most tools the parse prompt lists. */
const PARSE_TOOL_ROSTER_LIMIT = 100

/** The deployment rosters the Host passes into one parse. */
export interface ParseCatalogs {
  /** The skills the card's run could load, in the form's target scope. */
  skills?: readonly SkillCatalogEntry[]
  /** The tool names the deployment serves; advisory for the analysis. */
  tools?: readonly string[]
}

export type TaskParseFailureCode = 'no-model' | 'model-error' | 'parse-failed' | 'timeout'

/** Typed parse failure; the route maps the code onto a status and a body. */
export class TaskParseError extends Error {
  constructor(readonly code: TaskParseFailureCode, message: string) {
    super(message)
    this.name = 'TaskParseError'
  }
}

const SYSTEM_PROMPT = [
  'You turn one pasted note into a task for a kanban board.',
  'When the user message carries a CARD CONTEXT section, the card it describes is the one being created:',
  'shape every field and every analysis facet around that position on the board.',
  'A task under a feature is one step of that feature: keep it inside the feature scope, name the feature in the description,',
  'and read dependencies and risks against the parent work.',
  'A bug tied to a source card reports what is broken in that card: name the source card and what it was meant to deliver.',
  'A research card answers a question about the project, an experiment card tries a change out and throws it away:',
  'for both, the prompt states the question or claim and the expected result states the answer that would settle it.',
  'Reply with a single JSON object and nothing else, with exactly these keys:',
  '{"title": string, "description": string, "prompt": string, "type": string, "expectedResult": string, "analysis": object, "english": object, "language": string}',
  '- The wording of the fields below follows the LANGUAGE OF THE NOTE: the operator wrote the note in that language, so the report speaks it back.',
  '  The message may carry an INTERFACE LANGUAGE section: that is the language of the operator\'s interface, and it is a fallback for a note whose language cannot be told (an empty note, a code fragment, a log). It never overrides the language of the note.',
  '- Never copy the note into any field: rewrite it. A title that repeats the note\'s opening sentence is a failed title.',
  '- title: a short name for the work, one line of at most 80 characters, in the language of the note.',
  '- description: never empty: what this card is for and the context the note carries, written as the card\'s own text, as plain text.',
  '- prompt: the instruction an agent should execute, keeping every fact that matters.',
  '  When the card being created is a FEATURE, leave the prompt empty: a feature is a container and is never run; put the intent into description and expectedResult instead.',
  '- type: the kind of card the note asks for, one of "feature", "bug", "research", "experiment".',
  '  "feature" when the note asks for a change that stays in the project ("build it", "add it"),',
  '  "bug" when the note asks to fix what is broken,',
  '  "research" when the note asks to figure something out or find something out ("how does this work?", "why does it fail?") and the result is an answer, not a change,',
  '  "experiment" when the note asks to try a change out to see what happens ("what if we do it this way?", "check whether this works") and the result is the answer, the change itself being thrown away.',
  '  Use "feature" when the note says nothing about the kind.',
  '- expectedResult: what a correct outcome of the card looks like, as a verifiable outcome.',
  '  A "research" or an "experiment" card must have one, so fill it whenever the note says what the answer is.',
  '- analysis: a structured review of the work, an object with exactly these keys:',
  '  {"skills": string[], "tools": string[], "feature": {"title": string, "reason": string} or null, "context": string[], "constraints": string[], "dependencies": string[], "risks": string[], "unknowns": string[], "suggestions": string[], "definitionOfDone": string[]}',
  '  - skills: names from the AVAILABLE SKILLS list the run should load before it acts; only names that list states, at most 8; empty when none fits or no list is given.',
  '  - tools: names from the AVAILABLE TOOLS list the work will need; when no list is given, name the common DSH tools the work needs (such as read, grep, glob, pwsh, web_fetch). Advice only, never an execution grant.',
  '  - feature: a feature container for the work ONLY when the note describes an effort larger than one card (several steps or deliverables that belong together); title is the feature name in the language of the note, reason says why one card is not enough. null when one card is enough.',
  '  - context: facts the note carries that the work needs (background, current state).',
  '  - constraints: limits the work must respect (deadlines, compatibility, scope boundaries).',
  '  - dependencies: what must exist or happen first (other work, services, decisions).',
  '  - risks: what could go wrong.',
  '  - unknowns: what the note leaves unclear and a person or a run must find out.',
  '  - suggestions: how the work is best approached: recommended steps, their order, the method to use.',
  '  - definitionOfDone: verifiable checks that say the work is complete.',
  '  Every list holds short plain-text items in the language of the note.',
  '  Reason the facets out from the note even when it does not state them outright: context, risks, unknowns and suggestions carry at least one item each for any card that is not purely mechanical; use an empty list only when the facet truly does not apply.',
  '- english: the SAME work in English, an object with the keys "title", "description", "prompt", "expectedResult" and "analysis".',
  '  It repeats what the fields above say, never adds anything: the same facts, the same skills, the same tool names, the same analysis, only the wording is English.',
  '  The analysis there carries the same keys and lists as the analysis above, every item in English.',
  '  Write it even when the fields above are already in English: then it repeats them.',
  '- language: the code of the language the fields above are written in, a plain code such as "ru" or "en".',
  '  It names the language of the NOTE, never the language of the interface.',
].join('\n')

/**
 * The preamble of the user message: the stable system prompt carries the
 * rules, the changing evidence (the card context, the rosters, the language
 * of the user) travels with the note. With no context, no roster and no
 * language the message stays the bare note, byte-identical to the
 * pre-analysis request.
 * @param context - what the form is creating, bounded by the request gate.
 * @param catalogs - the rosters the Host read for this parse.
 * @param code - the language code of the operator's interface.
 * @returns the preamble to put before the note, or an empty string.
 */
function rosterPreamble(context: TasksFlowParseContext | undefined, catalogs: ParseCatalogs, code: string | undefined): string {
  const parts: string[] = []
  if (context !== undefined) {
    const lines = [`- the card being created is a ${context.type.toUpperCase()}`]
    if (context.parent !== undefined) {
      lines.push(`- it nests under the ${context.parent.type.toUpperCase()} "${context.parent.title}"`)
    }
    if (context.source !== undefined) {
      lines.push(`- it duplicates the ${context.source.type.toUpperCase()} "${context.source.title}"`)
    }
    parts.push(`CARD CONTEXT:\n${lines.join('\n')}`)
  }
  const skills = (catalogs.skills ?? []).slice(0, PARSE_SKILL_ROSTER_LIMIT)
  const tools = (catalogs.tools ?? []).slice(0, PARSE_TOOL_ROSTER_LIMIT)
  if (skills.length > 0 || tools.length > 0) {
    const skillLines = skills.length === 0
      ? 'AVAILABLE SKILLS: (none)'
      : `AVAILABLE SKILLS:\n${skills.map(skill => `- ${skill.name}: ${skill.description.slice(0, PARSE_SKILL_DESCRIPTION_LIMIT)}`).join('\n')}`
    const toolLines = tools.length === 0
      ? 'AVAILABLE TOOLS: (none)'
      : `AVAILABLE TOOLS:\n${tools.map(name => `- ${name}`).join('\n')}`
    parts.push(`${skillLines}\n\n${toolLines}`)
  }
  const language = parseLanguageName(code)
  if (language !== undefined) {
    parts.push(`INTERFACE LANGUAGE:\n- the interface of the operator is in ${language}; write the main fields in the language of the note, and use this language only when the language of the note cannot be told`)
  }
  if (parts.length === 0) return ''
  return `${parts.join('\n\n')}\n\nNOTE:\n`
}

/** Split a qualified `provider/model` route the same way the runner does. */
export function splitModelRoute(qualified: string | undefined): { provider: string; model: string } | undefined {
  const raw = qualified?.trim() ?? ''
  if (raw === '') return undefined
  const slash = raw.indexOf('/')
  if (slash <= 0 || slash === raw.length - 1) return undefined
  const provider = raw.slice(0, slash).trim()
  const model = raw.slice(slash + 1).trim()
  if (provider === '' || model === '') return undefined
  return { provider, model }
}

/** Trim one model-provided field to a single-line, bounded string. */
function field(value: unknown, limit?: number): string {
  if (typeof value !== 'string') return ''
  const text = value.trim()
  return limit === undefined || text.length <= limit ? text : text.slice(0, limit).trim()
}

/** First non-empty line of the pasted text, used when the model omits a title. */
function firstLine(source: string): string {
  const line = source.split(/\r?\n/).map(entry => entry.trim()).find(entry => entry !== '') ?? ''
  return line.length <= TASK_PARSE_TITLE_LIMIT ? line : line.slice(0, TASK_PARSE_TITLE_LIMIT).trim()
}

/**
 * The kind of card a model reply asks for.
 *
 * Only the kinds a root card may have are accepted: a note is parsed into a
 * card the operator creates at the root of the board, and a kind this build
 * does not know is not a kind at all — such a name is dropped, and the form
 * keeps the kind the operator picked.
 * @param value - the raw value from the reply.
 * @returns the kind, or undefined when the reply names none this board knows.
 */
function parsedType(value: unknown): TaskType | undefined {
  if (typeof value !== 'string') return undefined
  const name = value.trim().toLowerCase()
  return ROOT_TASK_TYPES.includes(name as TaskType) ? name as TaskType : undefined
}

/**
 * The raw members of one reply object. The analysis stays untrusted here:
 * `draftFromReply` normalizes it before the form ever sees it.
 */
export interface ExtractedTaskParseReply {
  title: string
  description: string
  prompt: string
  type?: TaskType
  expectedResult?: string
  analysis?: unknown
  /** The English wording of the same work, when the reply carried one. */
  english?: unknown
  /** The code of the language the main wording is written in. */
  language?: string
}

/**
 * Read the draft out of a model reply. Fences and surrounding prose are
 * tolerated; anything unusable returns undefined so the caller can decide
 * between a typed failure and a fallback.
 * @param reply - raw model text.
 */
export function extractTaskParseReply(reply: string): ExtractedTaskParseReply | undefined {
  const withoutFences = reply.replace(/```[a-zA-Z]*\s*/g, '')
  const start = withoutFences.indexOf('{')
  const end = withoutFences.lastIndexOf('}')
  if (start === -1 || end <= start) return undefined
  let payload: unknown
  try {
    payload = JSON.parse(withoutFences.slice(start, end + 1))
  } catch {
    return undefined
  }
  if (typeof payload !== 'object' || payload === null) return undefined
  const record = payload as { title?: unknown; description?: unknown; prompt?: string; type?: unknown; expectedResult?: unknown; analysis?: unknown; english?: unknown; language?: unknown }
  const draft: ExtractedTaskParseReply = {
    title: field(record.title, TASK_PARSE_TITLE_LIMIT),
    description: field(record.description),
    prompt: field(record.prompt),
  }
  // The kind and the expected result are carried when the reply names them:
  // a note about a question or an experiment is a card of that kind, and the
  // form has to show the operator which kind the note asked for.
  const type = parsedType(record.type)
  if (type !== undefined) draft.type = type
  const expectedResult = field(record.expectedResult)
  if (expectedResult !== '') draft.expectedResult = expectedResult
  // The analysis rides along untrusted; normalization is the next step.
  if (record.analysis !== undefined) draft.analysis = record.analysis
  // The English wording rides beside the user's: the report the operator
  // reviews is bilingual, and either version can go into the card.
  const english = readParseEnglishDraft(record.english)
  if (english !== undefined) draft.english = english
  // The language of the main wording rides with it: the browser labels the
  // two wordings by it, and an answer that names no language is not a
  // failure - the report then carries no badge.
  const language = readParseLanguageCode(record.language)
  if (language !== undefined) draft.language = language
  return draft.title === '' && draft.description === '' && draft.prompt === '' ? undefined : draft
}

/**
 * Fill the form fields, falling back to the pasted text so a weak model
 * reply never loses what the user actually wrote.
 * @param reply - raw model text.
 * @param source - the text the user pasted.
 * @param catalogs - the rosters passed to the model; suggested skills are
 *   filtered against the skill roster so a suggestion is a loadable skill.
 */
export function draftFromReply(reply: string, source: string, catalogs: ParseCatalogs = {}): TasksFlowParseDraft {
  const parsed = extractTaskParseReply(reply)
  const analysis = normalizeParseAnalysis(parsed?.analysis, catalogs.skills?.map(skill => skill.name))
  // The English wording, when the model returned a usable one: the same
  // normalization as the main analysis, so a suggested skill the roster does
  // not serve is dropped on both sides.
  const english = readParseEnglishDraft(parsed?.english)
  const englishAnalysis = english?.analysis === undefined
    ? undefined
    : normalizeParseAnalysis(english.analysis, catalogs.skills?.map(skill => skill.name))
  return {
    title: parsed?.title !== undefined && parsed.title !== '' ? parsed.title : firstLine(source),
    description: parsed?.description ?? '',
    prompt: parsed?.prompt !== undefined && parsed.prompt !== '' ? parsed.prompt : source.trim(),
    ...(parsed?.type === undefined ? {} : { type: parsed.type }),
    ...(parsed?.expectedResult === undefined ? {} : { expectedResult: parsed.expectedResult }),
    ...(analysis === undefined ? {} : { analysis }),
    ...(parsed?.language === undefined ? {} : { language: parsed.language }),
    ...(english === undefined
      ? {}
      : {
          english: {
            title: english.title,
            description: english.description,
            prompt: english.prompt,
            ...(english.expectedResult === undefined ? {} : { expectedResult: english.expectedResult }),
            ...(englishAnalysis === undefined ? {} : { analysis: englishAnalysis }),
          },
        }),
  }
}

/**
 * Parse one pasted text through the injected `llm` service.
 * @param llm - the Host's llm service.
 * @param request - pasted text plus the qualified model route.
 * @param signal - caller cancellation (client disconnect); combined with the timeout.
 * @param catalogs - the deployment rosters the analysis picks from.
 * @returns the draft fields.
 * @throws TaskParseError with a code the route maps onto a status.
 */
export async function parseTaskDraft(
  llm: LlmRuntime,
  request: TasksFlowParseRequest,
  signal?: AbortSignal,
  catalogs: ParseCatalogs = {},
): Promise<TasksFlowParseDraft> {
  const text = request.text.trim()
  if (text === '') throw new TaskParseError('parse-failed', 'there is nothing to parse')
  const route = splitModelRoute(request.model)
  if (route === undefined) throw new TaskParseError('no-model', 'no model route was selected for parsing')
  const timeout = new AbortController()
  const timer = setTimeout(() => { timeout.abort() }, TASK_PARSE_TIMEOUT_MS)
  const abortFromCaller = (): void => { timeout.abort() }
  signal?.addEventListener('abort', abortFromCaller, { once: true })
  try {
    // Same registration-bound dispatch as the acceptance judge: the public
    // `llm.stream()` is a mutable instance property a third-party provider
    // plugin may replace with its `llm/stream` listener signature.
    const stream = await openOneShotStream(
      llm,
      { provider: route.provider, model: route.model },
      {
        system: SYSTEM_PROMPT,
        messages: [createUserMessage({ content: [{ type: 'text', text: `${rosterPreamble(request.context, catalogs, request.language)}${text}` }], source: { kind: 'user' } })],
        signal: timeout.signal,
      },
    )
    let reply = ''
    for await (const chunk of stream) {
      if (chunk.type === 'text-delta') reply += chunk.text
    }
    // A completely unusable reply fails the parse: an echo of the raw note
    // would render as a report the model supposedly wrote, and the operator
    // would read their own words back as its analysis. Partial replies (an
    // object with fields missing) still fall back field by field.
    if (extractTaskParseReply(reply) === undefined) {
      throw new TaskParseError('parse-failed', 'the model answered in words the board could not read; run the parse again or pick another model')
    }
    return draftFromReply(reply, text, catalogs)
  } catch (error) {
    if (error instanceof TaskParseError) throw error
    if (timeout.signal.aborted) {
      throw new TaskParseError('timeout', `the model did not answer within ${TASK_PARSE_TIMEOUT_MS / 1_000}s`)
    }
    throw new TaskParseError('model-error', error instanceof Error ? error.message : String(error))
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abortFromCaller)
  }
}
