/**
 * Host half of the tool-context-slim bundle.
 *
 * Every agent sees its tools with a compressed schema: one summary line per
 * tool plus only the parameter names and types. The full specification of one
 * tool is available on demand through the `tool_detail` tool.
 *
 * A tool whose summary is not computed yet keeps its full description: the
 * summaries are computed once per tool-set version, and a new tool must be
 * usable before that happens.
 *
 * The compression is not dynamic. It is computed once per tool-set version:
 *   - when an agent is created and the tool set changed since the last run;
 *   - when the user presses "Refresh summaries" in the plugin settings.
 * The summaries are written by a model and cached on disk, so a repeated run
 * costs nothing and the start of a chat stays fast.
 */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Directory of this module, which holds the on-disk summary cache. */
const HERE = dirname(fileURLToPath(import.meta.url))

/** Cache file: the tool-set key and the summaries written for it. */
const CACHE_FILE = join(HERE, 'summaries.json')

/** Prefix of this plugin's HTTP routes. */
const ROUTE = '/dsh-tool-context-slim'

/** Delay between the attempts to register the routes, in milliseconds. */
const ROUTE_RETRY_MS = 250

/** How many times the registration of the routes is repeated. */
const ROUTE_ATTEMPTS = 20

/** Names that never take part in the compression. */
const RESERVED = new Set(['run_code', 'tool_detail'])

/** Tools summarized per model request. */
const BATCH_SIZE = 8

/** Deadline of one model request. */
const LLM_TIMEOUT_MS = 60_000

/** Bounds of an accepted summary, in characters. */
const MIN_SUMMARY = 10
const MAX_SUMMARY = 200

/** Longest mechanical fallback summary, in characters. */
const MAX_FALLBACK = 120

/**
 * How many levels of nested objects the compressed schema follows: a nested
 * object keeps the names and the types of its own properties, and the names
 * of its required properties, down to this level. Below it the object keeps
 * its type and nothing else.
 *
 * Four levels cover the deepest tool set in practice (`ask_user_question`
 * nests an option object inside a question inside an array of questions).
 */
const MAX_NESTING = 4

/** A summary is plain printable ASCII: anything else is a broken encoding. */
const PRINTABLE = /^[\x20-\x7E]+$/

/** The instruction the summarizing model receives. */
const SUMMARY_INSTRUCTION = [
  'You describe developer tools for a compact tool schema.',
  'For every tool below, write ONE short line saying what the tool does.',
  'Rules: at most 12 words, imperative mood, plain ASCII, your own words (never copy the description),',
  'no preamble, no quotes, no line breaks.',
  'Answer with a JSON array only, in the same order as the tools:',
  '[{"name":"<tool name>","summary":"<one line>"}]',
].join('\n')

/**
 * The notice that goes into the system prompt: the tool descriptions of this
 * session are compressed, a tool may still be called from memory, and the full
 * specification of an unfamiliar tool is one `tool_detail` call away.
 */
export const PROMPT_NOTICE = [
  'Tool descriptions in this session are compressed: every tool shows one summary line and only its parameter names and types, not its full specification.',
  'You may call a tool from memory when you already know how it takes its arguments.',
  'If you do not know how to call a tool, or you are unsure about its parameters, call `tool_detail` with the tool name first to get its full description and parameter schema, then call the tool with those arguments.',
].join(' ')

/**
 * Whether a value is a plain object.
 * @param {unknown} value - candidate.
 * @returns {boolean} whether the value is an ordinary record.
 */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The compressed shape of one object node: the names and the types of its
 * properties, and the names of its required properties.
 *
 * The shape is what tells the model the keys of a nested object: without it
 * the model sees an opaque `{"type":"object"}` and cannot fill the parameter.
 * @param {unknown} node - the raw schema node.
 * @param {number} depth - how deep the node already sits.
 * @returns {{properties: object, required?: string[]}|undefined} the shape, or
   undefined when the node has no properties or the nesting limit is reached.
 */
function slimShape(node, depth) {
  if (depth >= MAX_NESTING) return undefined
  if (!isRecord(node) || !isRecord(node.properties)) return undefined
  const properties = {}
  for (const [name, child] of Object.entries(node.properties)) {
    properties[name] = slimNode(child, depth + 1)
  }
  const shape = { properties }
  if (Array.isArray(node.required)) shape.required = node.required.slice()
  return shape
}

/**
 * Reduce the branches of a union to what the model needs to fill them: the
 * type of the branch, its literal constraint, and — for an object branch —
 * the shape of its properties. A branch is an alternative of the node it
 * sits in, so it is followed at the same depth.
 * @param {readonly unknown[]} branches - the branches of the union.
 * @param {number} depth - how deep the union already sits.
 * @returns {object[]} the slim branches.
 */
function slimUnion(branches, depth) {
  return branches.map(branch => slimNode(branch, depth))
}

/**
 * Reduce one schema node to its constraints: the type, the item type, the
 * allowed values, the branches of a union reduced to their types, and the
 * shape of a nested object down to the nesting limit.
 * @param {unknown} node - raw schema node.
 * @param {number} depth - how deep the node already sits.
 * @returns {object} the slim node.
 */
function slimNode(node, depth = 0) {
  if (!isRecord(node)) return {}
  const slim = {}
  if (typeof node.type === 'string') slim.type = node.type
  if (Array.isArray(node.enum)) slim.enum = node.enum.slice()
  if (node.const !== undefined) slim.const = node.const
  // A union keeps its branches: an object branch keeps the keys of its
  // properties, or the union would hide the shape.
  if (Array.isArray(node.oneOf)) slim.oneOf = slimUnion(node.oneOf, depth)
  if (Array.isArray(node.anyOf)) slim.anyOf = slimUnion(node.anyOf, depth)
  if (isRecord(node.items)) slim.items = slimNode(node.items, depth + 1)
  if (Array.isArray(node.items)) {
    slim.items = node.items.map(item => slimNode(item, depth + 1))
  }
  const shape = slimShape(node, depth)
  if (shape !== undefined) {
    slim.properties = shape.properties
    if (shape.required !== undefined) slim.required = shape.required
  }
  // A closed object keeps its marker: the model must not send extra keys.
  // An open one keeps nothing: `true` is the default of the JSON Schema and
  // says nothing the type does not already say.
  if (node.additionalProperties === false) slim.additionalProperties = false
  return slim
}

/**
 * Reduce a tool's parameter schema to names and types: every description and
 * every other annotation is dropped. A nested object keeps the names and the
 * types of its own properties, down to the nesting limit.
 * @param {unknown} parameters - the tool's raw parameter schema.
 * @returns {object} the slim parameter schema.
 */
export function slimParameters(parameters) {
  const source = isRecord(parameters) ? parameters : {}
  const declared = isRecord(source.properties) ? source.properties : {}
  const properties = {}
  for (const [name, node] of Object.entries(declared)) properties[name] = slimNode(node)
  const slim = { type: 'object', properties }
  if (Array.isArray(source.required)) slim.required = source.required.slice()
  // A closed root says "no extra keys", the same the nested objects say.
  if (source.additionalProperties === false) slim.additionalProperties = false
  return slim
}

/**
 * Build a mechanical summary: the first sentence of the description, with its
 * whitespace collapsed and its length capped.
 * @param {unknown} description - the tool's description.
 * @returns {string} the summary, or an empty string without a description.
 */
export function fallbackSummary(description) {
  if (typeof description !== 'string') return ''
  const first = description.split(/(?<=[.!?])\s+/, 1)[0] ?? ''
  const flat = first.replace(/\s+/g, ' ').trim()
  if (flat === '') return ''
  return flat.length > MAX_FALLBACK ? `${flat.slice(0, MAX_FALLBACK - 1).trimEnd()}…` : flat
}

/**
 * Read the summaries out of a model answer: the JSON array inside the text,
 * keeping only the entries whose summary is a usable one-line description.
 * @param {unknown} text - the model's answer.
 * @returns {Map<string, string>} the summaries by tool name.
 */
export function parseSummaryJson(text) {
  const summaries = new Map()
  if (typeof text !== 'string') return summaries
  const start = text.indexOf('[')
  const end = text.lastIndexOf(']')
  if (start < 0 || end <= start) return summaries
  let parsed
  try {
    parsed = JSON.parse(text.slice(start, end + 1))
  } catch {
    return summaries
  }
  if (!Array.isArray(parsed)) return summaries
  for (const entry of parsed) {
    if (!isRecord(entry)) continue
    const { name, summary } = entry
    if (typeof name !== 'string' || name === '') continue
    if (typeof summary !== 'string') continue
    const flat = summary.replace(/\s+/g, ' ').trim()
    if (flat.length < MIN_SUMMARY || flat.length > MAX_SUMMARY) continue
    // A summary outside printable ASCII is a broken encoding, not a summary.
    if (!PRINTABLE.test(flat)) continue
    summaries.set(name, flat)
  }
  return summaries
}

/**
 * The structural digest of a parameter schema, which changes with the shape of
 * the parameters but not with their descriptions.
 * @param {unknown} parameters - the tool's raw parameter schema.
 * @returns {unknown} the structure of the schema.
 */
function parameterStructure(parameters) {
  const source = isRecord(parameters) ? parameters : {}
  const declared = isRecord(source.properties) ? source.properties : {}
  return Object.entries(declared).map(([name, node]) => [name, slimNode(node)])
}

/**
 * The key of a tool set: it changes when a tool is added, removed, or
 * described differently.
 * @param {readonly {name: string, description?: string, parameters?: unknown}[]} tools - the tools.
 * @returns {string} the hexadecimal digest.
 */
export function toolSetKey(tools) {
  const parts = tools
    .filter(tool => !RESERVED.has(tool.name))
    .map(tool => [tool.name, tool.description ?? '', parameterStructure(tool.parameters)])
    .sort((left, right) => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0))
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex')
}

/**
 * Build the shadow of one tool: the compressed schema the model sees, whose
 * execution delegates to the original tool.
 * @param {object} tool - the original tool definition.
 * @param {string} summary - the one-line summary of the tool.
 * @returns {object} the shadow definition.
 */
export function makeShadow(tool, summary) {
  const shadow = {
    name: tool.name,
    description: summary,
    parameters: slimParameters(tool.parameters),
    output: tool.output,
    execute: (args, exec) => tool.execute(args, exec),
  }
  for (const key of ['presentCall', 'presentResult', 'projectContent', 'finalizeContent', 'timeoutMs', 'isConcurrencySafe', 'guidance']) {
    if (tool[key] !== undefined) shadow[key] = tool[key]
  }
  return shadow
}

/**
 * Write the summaries into the shadows of one agent, in place.
 *
 * The shadow object is never replaced: the running step captured it by
 * identity, so a changed description or schema is picked up by the next
 * assembly, and the captured definition stays the declared one.
 *
 * A tool whose summary is not computed yet keeps its full description. The
 * mechanical summary is the floor of a summary the model failed to write, not
 * the floor of a summary that does not exist: a truncated first sentence says
 * less about a new tool than its description does.
 * @param {Map<string, object>} shadows - the shadows of the agent, by tool name.
 * @param {Map<string, object>} originals - the original definitions, by tool name.
 * @param {Map<string, string>} summaries - the summaries, by tool name.
 * @returns {number} the number of the shadows that were written into.
 */
export function applySummaries(shadows, originals, summaries) {
  let written = 0
  for (const [name, shadow] of shadows) {
    const original = originals.get(name)
    if (original === undefined) continue
    const summary = summaries.get(name)
    shadow.description = summary === undefined ? (original.description ?? '') : summary
    shadow.parameters = slimParameters(original.parameters)
    written += 1
  }
  return written
}

/**
 * The model-facing size of a list of definitions, in characters.
 * @param {readonly {name: string, description?: string, parameters?: unknown}[]} definitions - the definitions.
 * @returns {number} the number of characters.
 */
function schemaChars(definitions) {
  let total = 0
  for (const definition of definitions) {
    total += JSON.stringify({
      name: definition.name,
      description: definition.description ?? '',
      parameters: definition.parameters ?? {},
    }).length
  }
  return total
}

/**
 * Read the summary cache, tolerating a missing or broken file.
 * @returns {{key: string, summaries: Record<string, string>}|undefined} the cache, when it is readable.
 */
function readCache() {
  try {
    const parsed = JSON.parse(readFileSync(CACHE_FILE, 'utf8'))
    if (!isRecord(parsed)) return undefined
    const { key, summaries } = parsed
    if (typeof key !== 'string' || !isRecord(summaries)) return undefined
    return { key, summaries }
  } catch {
    return undefined
  }
}

/**
 * The tools of a set that the compression covers: those whose name the
 * agent's own scope does not own. A tool the agent owns itself (an MCP tool)
 * keeps its full schema, so it takes no part in the summaries and no part in
 * the tool-set key.
 * @param {readonly {name: string}[]} tools - the tools the agent sees.
 * @param {ReadonlySet<string>} owned - the names the agent's own scope owns.
 * @returns {object[]} the compressible tools.
 */
export function compressibleTools(tools, owned) {
  return tools.filter(tool => !owned.has(tool.name))
}

/**
 * Build the content of the summary cache: the key of the tool set, the
 * summaries, and the sizes that show the saving.
 * @param {string} key - the tool-set key.
 * @param {Map<string, string>} summaries - the summaries by tool name.
 * @param {readonly object[]} originals - the compressed tools.
 * @param {readonly object[]} shadows - the compressed definitions.
 * @returns {{key: string, summaries: Record<string, string>, tools: number, before: number, after: number}} the cache content.
 */
export function cachePayload(key, summaries, originals, shadows) {
  return {
    key,
    summaries: Object.fromEntries(summaries),
    tools: originals.length,
    before: schemaChars(originals),
    after: schemaChars(shadows),
  }
}

/**
 * Write the summary cache. A read-only bundle directory costs a recompute,
 * never a failure.
 * @param {{key: string, summaries: Record<string, string>, tools?: number, before?: number, after?: number}} payload - the cache content.
 * @returns {void}
 */
function writeCache(payload) {
  try {
    writeFileSync(CACHE_FILE, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  } catch {
    // The cache is an optimization; its loss only costs one model call.
  }
}

/** Host services this plugin needs: the tool registry and the system prompt. */
export const inject = ['tools', 'systemPrompt']

/**
 * Host plugin entry.
 *
 * @param {object} ctx - the host context.
 * @returns {void}
 */
export function apply(ctx) {
  const state = {
    /** The computed snapshots, by tool-set key. */
    snapshots: new Map(),
    /** The snapshot the settings page reports. */
    latest: undefined,
    /** The shadows of every live agent, by agent. */
    agents: new Map(),
    /** Whether the tool set changed since the last computation. */
    stale: false,
  }
  /** Our own registrations in flight, which the change event must ignore. */
  let mutating = 0

  /**
   * The tools one agent sees, without the reserved names.
   * @param {object} agent - the agent.
   * @returns {readonly object[]|undefined} the tools, or undefined when the
   *   registry cannot be read.
   */
  function visibleTools(agent) {
    try {
      return ctx.tools.getAll(agent).filter(tool => !RESERVED.has(tool.name))
    } catch (error) {
      // The registry has no selected root: the agent keeps its full schemas.
      ctx.logger.warn(`tool-context-slim: the tool list cannot be read, the agent keeps its full schemas: ${String(error)}`)
      return undefined
    }
  }

  /**
   * The entry of one agent: its shadows, the registrations that hold them,
   * and the original definitions they delegate to.
   * @param {object} agent - the agent.
   * @returns {object} the entry.
   */
  function agentEntry(agent) {
    const entry = state.agents.get(agent) ?? {
      shadows: new Map(),
      registrations: new Map(),
      originals: new Map(),
      warned: new Set(),
    }
    state.agents.set(agent, entry)
    return entry
  }

  /**
   * Remove the shadows of one agent entry.
   * @param {object} entry - the agent's entry.
   * @returns {void}
   */
  function releaseShadows(entry) {
    for (const dispose of entry.registrations.values()) {
      try {
        dispose()
      } catch {
        // The agent's own scope already unwound its registrations.
      }
    }
    entry.registrations.clear()
    entry.shadows.clear()
    entry.originals.clear()
    entry.warned.clear()
  }

  /**
   * The summary known for one tool: the one of the last computed snapshot,
   * when that snapshot has one. A tool it does not know is new and has no
   * summary yet.
   * @param {string} name - the name of the tool.
   * @returns {string|undefined} the known summary, when there is one.
   */
  function knownSummary(name) {
    return state.latest?.summaries.get(name)
  }

  /**
   * The description a shadow starts with: the summary of the tool when one
   * is known, and the full description of the tool when none is.
   *
   * The known summaries come from the last computed snapshot and from the
   * disk cache, which holds the summaries of the last computed tool set. The
   * tools they know keep their summary — the set stays compressed — and only
   * the tool that is not in them keeps its full description.
   * @param {string} name - the name of the tool.
   * @param {string|undefined} description - the full description of the tool.
   * @param {Record<string, string>} cached - the summaries of the disk cache.
   * @returns {string} the description of the shadow.
   */
  function initialDescription(name, description, cached) {
    const summary = knownSummary(name) ?? cached[name]
    if (typeof summary === 'string' && summary !== '') return summary
    return description ?? ''
  }

  /**
   * Remove the shadow of one tool: its registration is released, so the
   * inherited definition becomes visible again.
   * @param {object} entry - the agent's entry.
   * @param {string} name - the name of the tool.
   * @returns {void}
   */
  function releaseShadow(entry, name) {
    const dispose = entry.registrations.get(name)
    if (dispose !== undefined) {
      try {
        dispose()
      } catch {
        // The agent's own scope already unwound the registration.
      }
      entry.registrations.delete(name)
    }
    entry.shadows.delete(name)
    entry.originals.delete(name)
  }

  /**
   * Register the shadow of every tool the agent inherits. A tool the agent's
   * own scope registers itself (an MCP tool) keeps its full schema: a second
   * definition under the same name would make the name ambiguous.
   * @param {object} agent - the agent.
   * @param {object} entry - the agent's entry.
   * @param {readonly object[]} tools - the tools the agent sees.
   * @returns {object[]} the original definitions that got a shadow.
   */
  function registerShadows(agent, entry, tools) {
    const originals = []
    const owned = new Set()
    // The summaries of the last computed tool set, read from the disk: the
    // tools they know keep a summary while the new ones keep their
    // description.
    const cached = readCache()?.summaries ?? {}
    mutating += 1
    try {
      for (const tool of tools) {
        // A registered shadow is never replaced: the running step captured it.
        if (entry.shadows.has(tool.name)) continue
        const original = entry.originals.get(tool.name) ?? tool
        // A tool whose summary is known keeps that summary; a tool that has
        // none yet — a tool that appeared after the last recompute — keeps
        // its full description until the summaries are computed for the tool
        // set it belongs to.
        const shadow = makeShadow(original, initialDescription(tool.name, original.description, cached))
        let dispose
        try {
          dispose = agent.ctx.tools.register(shadow)
        } catch (error) {
          // The agent's own scope owns this name: leave the tool alone and
          // say so, the tool keeps its full schema.
          // The warning is said once per tool and agent.
          if (!entry.warned.has(tool.name)) {
            entry.warned.add(tool.name)
            ctx.logger.warn(`tool-context-slim: the tool "${tool.name}" keeps its full schema: ${String(error)}`)
          }
          owned.add(tool.name)
          continue
        }
        entry.registrations.set(tool.name, dispose)
        entry.shadows.set(tool.name, shadow)
      }
      for (const tool of compressibleTools(tools, owned)) {
        const original = entry.originals.get(tool.name) ?? tool
        entry.originals.set(tool.name, original)
        originals.push(original)
      }
    } finally {
      mutating -= 1
    }
    return originals
  }

  /**
   * The prompt text the summarizing model receives for one batch.
   * @param {readonly object[]} batch - the tools of the batch.
   * @returns {string} the request text.
   */
  function batchPrompt(batch) {
    return batch.map(tool => {
      const names = Object.keys(slimParameters(tool.parameters).properties)
      return `Tool "${tool.name}"${names.length > 0 ? ` (parameters: ${names.join(', ')})` : ''}:\n${tool.description ?? ''}`
    }).join('\n\n')
  }

  /**
   * The mechanical summaries of one batch.
   * @param {readonly object[]} batch - the tools of the batch.
   * @returns {Map<string, {summary: string, fromModel: boolean}>} the summaries by tool name.
   */
  function fallbackSummaries(batch) {
    const summaries = new Map()
    for (const tool of batch) {
      summaries.set(tool.name, { summary: fallbackSummary(tool.description), fromModel: false })
    }
    return summaries
  }

  /**
   * Summarize one batch of tools with the model.
   * @param {readonly object[]} batch - the tools of the batch.
   * @returns {Promise<Map<string, {summary: string, fromModel: boolean}>>} the summaries by tool name.
   */
  async function summarizeBatch(batch) {
    let text = ''
    let blockText = ''
    try {
      const llm = ctx.get('llm')
      const route = ctx.get('agentDefaultModel')?.currentSelection()
      if (llm === undefined || route === undefined || !route.provider || !route.model) {
        return fallbackSummaries(batch)
      }
      const stream = llm.stream({
        provider: route.provider,
        model: route.model,
        system: SUMMARY_INSTRUCTION,
        messages: [{ role: 'user', content: [{ type: 'text', text: batchPrompt(batch) }] }],
        temperature: 0,
        signal: AbortSignal.timeout(LLM_TIMEOUT_MS),
      })
      for await (const chunk of stream) {
        if (chunk.type === 'text-delta') text += chunk.text
        else if (chunk.type === 'block-end' && chunk.block?.type === 'text') blockText = chunk.block.text
      }
    } catch (error) {
      ctx.logger.warn(`tool-context-slim: the summary of a batch failed: ${String(error)}`)
      return fallbackSummaries(batch)
    }
    const parsed = parseSummaryJson(text.trim() === '' ? blockText : text)
    const summaries = new Map()
    for (const tool of batch) {
      const summary = parsed.get(tool.name)
      summaries.set(tool.name, summary === undefined
        ? { summary: fallbackSummary(tool.description), fromModel: false }
        : { summary, fromModel: true })
    }
    return summaries
  }

  /**
   * Summarize every tool, one request per batch and the batches in parallel.
   * @param {readonly object[]} tools - the tools to summarize.
   * @returns {Promise<Map<string, {summary: string, fromModel: boolean}>>} the summaries by tool name.
   */
  async function summarizeAll(tools) {
    const batches = []
    for (let index = 0; index < tools.length; index += BATCH_SIZE) {
      batches.push(tools.slice(index, index + BATCH_SIZE))
    }
    const results = await Promise.all(batches.map(batch => summarizeBatch(batch)))
    const summaries = new Map()
    for (const result of results) {
      for (const [name, entry] of result) summaries.set(name, entry)
    }
    return summaries
  }

  /**
   * Compute the snapshot of one tool set and its summaries.
   * @param {readonly object[]} originals - the tools to compress.
   * @param {boolean} force - recompute even when the tool set did not change.
   * @returns {Promise<object>} the snapshot.
   */
  async function computeSnapshot(originals, force) {
    const key = toolSetKey(originals)
    const known = state.snapshots.get(key)
    if (!force && known !== undefined) return known
    let summaries
    let fromCache = false
    let fromModel = false
    const cached = force ? undefined : readCache()
    if (cached !== undefined && cached.key === key) {
      summaries = new Map(Object.entries(cached.summaries))
      fromCache = true
    } else {
      try {
        const computed = await summarizeAll(originals)
        summaries = new Map()
        for (const [name, entry] of computed) {
          summaries.set(name, entry.summary)
          if (entry.fromModel) fromModel = true
        }
      } catch (error) {
        ctx.logger.warn(`tool-context-slim: the summaries failed: ${String(error)}`)
        summaries = new Map()
        for (const [name, entry] of fallbackSummaries(originals)) summaries.set(name, entry.summary)
      }
    }
    // A tool the model did not describe gets the mechanical summary.
    for (const tool of originals) {
      if (!summaries.has(tool.name) || summaries.get(tool.name) === '') {
        summaries.set(tool.name, fallbackSummary(tool.description))
      }
    }
    // The source tells where the summaries came from: the disk cache, the
    // model, or the mechanical fallback.
    const source = fromCache ? 'cache' : fromModel ? 'llm' : 'fallback'
    const shadows = originals.map(tool => makeShadow(tool, summaries.get(tool.name) ?? fallbackSummary(tool.description)))
    // An empty tool set never overwrites the cache: it would throw the real
    // summaries away.
    if (originals.length > 0) {
      writeCache(cachePayload(key, summaries, originals, shadows))
    }
    const snapshot = {
      key,
      originals: new Map(originals.map(tool => [tool.name, tool])),
      summaries,
      computedAt: Date.now(),
      source,
    }
    state.snapshots.set(key, snapshot)
    // An empty tool set never replaces the last real snapshot: the settings
    // page would show zero tools.
    if (originals.length > 0 || state.latest === undefined) state.latest = snapshot
    state.stale = false
    return snapshot
  }

  /** The queue of snapshot computations, which keeps them one after another. */
  let queue = Promise.resolve()

  /**
   * Ensure the snapshot of one tool set exists.
   * @param {readonly object[]} originals - the tools to compress.
   * @param {boolean} force - recompute even when the tool set did not change.
   * @returns {Promise<object>} the snapshot.
   */
  function ensureSnapshot(originals, force = false) {
    queue = queue.then(() => computeSnapshot(originals, force)).catch(error => {
      ctx.logger.warn(`tool-context-slim: the snapshot failed: ${String(error)}`)
      // The snapshot is never lost: the mechanical summaries are the floor.
      const summaries = new Map()
      for (const [name, entry] of fallbackSummaries(originals)) summaries.set(name, entry.summary)
      return {
        key: toolSetKey(originals),
        originals: new Map(originals.map(tool => [tool.name, tool])),
        summaries,
        computedAt: Date.now(),
        source: 'fallback',
      }
    })
    return queue
  }

  /**
   * Write the summaries into the shadows of one agent.
   * @param {object} entry - the agent's entry.
   * @param {object} snapshot - the snapshot of the agent's tool set.
   * @returns {boolean} whether the shadows were written into.
   */
  function writeSummaries(entry, snapshot) {
    if (snapshot === undefined) {
      ctx.logger.warn('tool-context-slim: the shadows keep their previous summaries')
      return false
    }
    applySummaries(entry.shadows, entry.originals, snapshot.summaries)
    return true
  }

  /**
   * Give one agent the compressed schemas: the shadow of every tool it
   * inherits, written in place so a running step keeps its declared definitions.
   * @param {object} agent - the agent.
   * @returns {Promise<void>} the completion of the compression.
   */
  async function syncAgent(agent) {
    const entry = agentEntry(agent)
    const tools = visibleTools(agent)
    // The registry is unavailable: the agent keeps its full schemas.
    if (tools === undefined) return
    const originals = registerShadows(agent, entry, tools)
    writeSummaries(entry, await ensureSnapshot(originals))
  }

  /**
   * Recompute every live agent's summaries and apply them in place: the
   * shadow objects are never replaced, so a running step keeps its declared
   * definitions.
   * @returns {Promise<void>} the completion of the refresh.
   */
  async function refreshAll() {
    const prepared = []
    for (const agent of [...state.agents.keys()]) {
      const entry = state.agents.get(agent)
      const tools = visibleTools(agent)
      // The registry is unavailable: this agent keeps its summaries.
      if (tools === undefined) continue
      // A tool that is gone releases its shadow; the others keep their
      // objects and their identity.
      const names = new Set(tools.map(tool => tool.name))
      for (const name of [...entry.shadows.keys()]) {
        if (!names.has(name)) releaseShadow(entry, name)
      }
      prepared.push([entry, registerShadows(agent, entry, tools)])
    }
    const forced = new Set()
    for (const [entry, originals] of prepared) {
      const key = toolSetKey(originals)
      const snapshot = await ensureSnapshot(originals, !forced.has(key))
      forced.add(key)
      writeSummaries(entry, snapshot)
    }
  }

  /**
   * Remove the shadows of one agent.
   * @param {object} agent - the agent.
   * @returns {void}
   */
  function releaseAgent(agent) {
    const entry = state.agents.get(agent)
    if (entry === undefined) return
    state.agents.delete(agent)
    releaseShadows(entry)
  }

  /**
   * The status the settings page shows.
   * @returns {object} the status.
   */
  function statusPayload() {
    const snapshot = state.latest
    const originals = snapshot === undefined ? [] : [...snapshot.originals.values()]
    const shadows = originals.map(tool => makeShadow(tool, snapshot.summaries.get(tool.name) ?? fallbackSummary(tool.description)))
    const before = schemaChars(originals)
    const after = schemaChars(shadows)
    return {
      tools: originals.length,
      before,
      after,
      saved: Math.max(0, before - after),
      savedPercent: before > 0 ? Math.round(((before - after) / before) * 100) : 0,
      computedAt: snapshot?.computedAt ?? 0,
      stale: state.stale,
      source: snapshot?.source ?? 'fallback',
      agents: state.agents.size,
    }
  }

  /**
   * The original definition of one tool: the one this agent inherits, or the
   * one the agent's own scope registers.
   * @param {string} name - the tool name.
   * @param {object|undefined} agent - the agent asking.
   * @returns {object|undefined} the original definition.
   */
  function originalFor(name, agent) {
    const entry = agent === undefined ? undefined : state.agents.get(agent)
    const original = entry?.originals.get(name) ?? state.latest?.originals.get(name)
    if (original !== undefined) return original
    return ctx.tools.get(name, agent)
  }

  /**
   * The `tool_detail` tool: the full description and parameter schema of one
   * tool whose schema the session shows in a compressed form.
   * @returns {object} the tool definition.
   */
  function toolDetail() {
    return {
      name: 'tool_detail',
      description: 'Read the full description and parameter schema of one tool whose schema this session shows in a compressed form.',
      parameters: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'The exact name of the tool, for example "read".' },
        },
        required: ['name'],
      },
      output: {
        schema: {
          type: 'object',
          properties: {
            name: { type: 'string' },
            text: { type: 'string' },
          },
          required: ['name', 'text'],
        },
        render: (args, value) => [{ type: 'text', text: value.text }],
      },
      execute: async (args, exec) => {
        const name = isRecord(args) ? args.name : undefined
        if (typeof name !== 'string' || name === '') {
          throw new Error('tool_detail needs the name of a tool')
        }
        const original = originalFor(name, exec?.agent)
        if (original === undefined) {
          throw new Error(`unknown tool "${name}"; call tool_detail with a name from the tool list`)
        }
        const text = `${original.description ?? ''}\n\nParameters:\n${JSON.stringify(original.parameters ?? {}, null, 2)}`
        return { name, text }
      },
    }
  }

  // The one tool the model may call to read a compressed schema in full.
  ctx.effect(() => ctx.tools.register(toolDetail()), 'tool-context-slim: tool_detail')

  // The notice that tells the model where the full specification lives.
  ctx.effect(() => ctx.systemPrompt.section({
    name: 'tool-context-slim',
    order: ctx.systemPrompt.getSectionOrder('TOOLS_SDK'),
    interpolate: false,
    text: PROMPT_NOTICE,
  }), 'tool-context-slim: prompt notice')

  // A new agent sees the compressed schemas from its first prompt.
  ctx.on('agent/created', async ({ agent }) => {
    try {
      await syncAgent(agent)
    } catch (error) {
      ctx.logger.warn(`tool-context-slim: the agent keeps its full schemas: ${String(error)}`)
    }
  }, { global: true })

  ctx.on('agent/disposed', ({ agent }) => releaseAgent(agent), { global: true })

  // A changed tool set only marks the summaries stale; the user refreshes them.
  ctx.on('tools/change', () => {
    if (mutating > 0) return
    state.stale = true
  })

  // The shadows live on the agents' own contexts, so the plugin owns them too.
  ctx.effect(() => () => {
    for (const agent of [...state.agents.keys()]) releaseAgent(agent)
  }, 'tool-context-slim: shadows')

  // The agents that already exist when the plugin loads.
  for (const agent of ctx.get('agents')?.list() ?? []) {
    void syncAgent(agent).catch(error => {
      ctx.logger.warn(`tool-context-slim: the agent keeps its full schemas: ${String(error)}`)
    })
  }

  /**
   * A JSON response.
   * @param {object} body - the response body.
   * @returns {Response} the response.
   */
  function json(body) {
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
    })
  }

  /**
   * Whether an error says that the path of a route belongs to somebody else.
   * The web server has no public way to take such a route over: only the
   * disposer of its owner may release it.
   * @param {unknown} error - the error of the registration.
   * @returns {boolean} whether the path is taken.
   */
  function isDuplicateRoute(error) {
    return error instanceof Error && /duplicate (exact|prefix) route/.test(error.message)
  }

  /**
   * Register the HTTP routes of the settings page.
   * @param {object} server - the web server.
   * @returns {(() => void)|undefined} the disposer of the routes, when they are registered.
   */
  function registerRoutes(server) {
    const disposers = []
    try {
      disposers.push(server.register({
        kind: 'exact',
        path: `${ROUTE}/status`,
        auth: 'required',
        resource: (request, peer) => {
          if (peer?.principal?.kind !== 'owner') return new Response('forbidden', { status: 403 })
          return json(statusPayload())
        },
      }))
      disposers.push(server.register({
        kind: 'exact',
        path: `${ROUTE}/refresh`,
        auth: 'required',
        handler: async (request, response, peer) => {
          if (peer?.principal?.kind !== 'owner') {
            response.statusCode = 403
            response.end('forbidden')
            return
          }
          try {
            await refreshAll()
          } catch (error) {
            // The page reports the state it knows; the summaries stay as they
            // are.
            ctx.logger.warn(`tool-context-slim: the refresh failed: ${String(error)}`)
            state.stale = true
          }
          response.statusCode = 200
          response.setHeader('content-type', 'application/json; charset=utf-8')
          response.setHeader('cache-control', 'no-store')
          response.end(JSON.stringify(statusPayload()))
        },
      }))
    } catch (error) {
      for (const dispose of disposers) dispose()
      // The path belongs to another instance: it releases it when it is
      // disposed. The caller waits for that.
      if (isDuplicateRoute(error)) throw error
      ctx.logger.warn(`tool-context-slim: the HTTP routes are not registered: ${String(error)}`)
      return undefined
    }
    return () => {
      for (const dispose of disposers) dispose()
    }
  }

  // The web server may come up after this plugin: the framework waits for the
  // service, and the routes are released when this plugin is disposed.
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => {
      let release
      let timer = null
      let attempts = 0
      const attempt = () => {
        try {
          release = registerRoutes(webCtx.webServer)
        } catch (error) {
          release = undefined
          // Another instance still owns the path. Its disposer frees the path
          // when that instance is disposed, so the attempt is repeated.
          if (isDuplicateRoute(error) && attempts < ROUTE_ATTEMPTS) {
            attempts += 1
            timer = setTimeout(() => {
              timer = null
              attempt()
            }, ROUTE_RETRY_MS)
            return
          }
          ctx.logger.warn(`tool-context-slim: the HTTP routes are not registered: ${String(error)}`)
          return
        }
        if (release === undefined) {
          ctx.logger.warn('tool-context-slim: the HTTP routes are not registered')
        }
      }
      attempt()
      return () => {
        if (timer !== null) clearTimeout(timer)
        release?.()
      }
    }, 'tool-context-slim: HTTP routes')
  })
}
