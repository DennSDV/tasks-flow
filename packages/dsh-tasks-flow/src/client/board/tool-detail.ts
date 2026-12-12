/**
 * What a tool call was about, in one line.
 *
 * A tool call used to be shown by its name alone: the session window said
 * "Read" and nothing else, so the operator could not tell what was read and
 * had to open the session to learn it. The arguments the session already
 * carries hold the answer — the file a read touched, the pattern a grep
 * searched for, the command a shell ran — and this module turns them into a
 * single readable line.
 *
 * The arguments arrive as raw JSON, and while the session streams a call they
 * arrive in pieces, so the line is built leniently: whole JSON first, and a
 * partial fragment afterwards.
 */

/** The longest one detail line may be. */
export const TOOL_DETAIL_MAX_CHARS = 200

/**
 * The argument keys the detail line reads, in the order they win. A file
 * path says more than a boolean, and a pattern says more than a flag.
 */
const DETAIL_KEYS = [
  'file_path',
  'path',
  'filePath',
  'pattern',
  'query',
  'command',
  'url',
  'name',
  'description',
  'content',
  'text',
]

/**
 * The keys one tool reads first, when the tool is known. A read is about its
 * file, a grep about its pattern, a shell about its command.
 */
const TOOL_KEYS: Record<string, readonly string[]> = {
  read: ['file_path', 'path', 'filePath'],
  write: ['file_path', 'path', 'filePath'],
  edit: ['file_path', 'path', 'filePath'],
  multiedit: ['file_path', 'path', 'filePath'],
  grep: ['pattern', 'path', 'query'],
  glob: ['pattern', 'path'],
  bash: ['command'],
  run: ['command'],
  shell: ['command'],
  webfetch: ['url'],
  web_fetch: ['url'],
}

/**
 * One line of text: the line breaks of a command or a path are spaces, so the
 * detail never breaks the block it sits in.
 * @param value - the text.
 * @returns the text on one line.
 */
function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

/**
 * Cut a detail line down to the length the window shows.
 * @param value - the line.
 * @returns the line, cut when it is too long.
 */
function clip(value: string): string {
  return value.length > TOOL_DETAIL_MAX_CHARS ? `${value.slice(0, TOOL_DETAIL_MAX_CHARS)}…` : value
}

/**
 * The detail of one argument value: the value alone when the argument has no
 * name of its own, and "name: value" when it has.
 * @param key - the argument's name (absent when the argument is the value).
 * @param value - the argument's value.
 * @returns the detail line, empty when the value says nothing.
 */
function detailOf(key: string | undefined, value: string): string {
  const text = oneLine(value)
  if (text === '') return ''
  return key === undefined ? clip(text) : clip(`${key}: ${text}`)
}

/**
 * The detail of whole arguments.
 * @param record - the parsed arguments.
 * @param preferred - the keys this tool reads first.
 * @returns the detail line, empty when the arguments say nothing.
 */
function detailOfRecord(record: Record<string, unknown>, preferred: readonly string[]): string {
  for (const key of [...preferred, ...DETAIL_KEYS]) {
    const value = record[key]
    if (typeof value !== 'string') continue
    const detail = detailOf(key, value)
    if (detail !== '') return detail
  }
  for (const [key, value] of Object.entries(record)) {
    if (typeof value !== 'string') continue
    const detail = detailOf(key, value)
    if (detail !== '') return detail
  }
  return ''
}

/**
 * The detail of arguments that are not whole JSON yet: the first string the
 * fragment carries, and the one whose key the tool reads first.
 * @param raw - the raw arguments.
 * @returns the detail line, empty when the fragment says nothing yet.
 */
function detailOfFragment(raw: string): string {
  const pattern = /"([^"\\]{1,40})"\s*:\s*"((?:[^"\\]|\\.)*)/g
  let first: RegExpExecArray | null = null
  let match = pattern.exec(raw)
  while (match !== null) {
    if (first === null) first = match
    if (DETAIL_KEYS.includes(match[1])) return detailOf(match[1], match[2] ?? '')
    match = pattern.exec(raw)
  }
  return first === null ? '' : detailOf(first[1], first[2] ?? '')
}

/**
 * The one line that says what a tool call is about.
 *
 * The name of the tool is the fallback: a call whose arguments say nothing
 * still names the tool that ran it.
 * @param name - the tool's name.
 * @param argumentsText - the tool's arguments, raw as the session carries them.
 * @returns the detail line, empty when nothing is known about the call.
 */
export function toolCallDetail(name: string, argumentsText: string): string {
  const raw = argumentsText.trim()
  if (raw === '') return ''
  const preferred = TOOL_KEYS[name.trim().toLowerCase()] ?? []
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    parsed = undefined
  }
  if (typeof parsed === 'string') return detailOf(undefined, parsed)
  if (parsed !== undefined && parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const detail = detailOfRecord(parsed as Record<string, unknown>, preferred)
    if (detail !== '') return detail
  }
  return detailOfFragment(raw)
}
