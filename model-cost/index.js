/**
 * Host half of the model-cost bundle.
 *
 * Collects token usage per AI model out of the session logs and prices it
 * with the prices the user keeps in `~/.dsh/dsh-model-cost/prices.json`.
 *
 * Two data sources feed one durable ledger:
 *   - the durable session logs under `~/.dsh/sessions/<workspace>/<id>/`,
 *     which cover every workspace, including sessions that already ended;
 *   - the live `session/event` feed, which covers the session running right
 *     now before its log has been flushed to disk.
 *
 * The ledger stores token counts, never money: a price edit in the prices
 * file re-prices the whole history on the next read.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'

const HOME = (process.env.DSH_HOME ?? '').trim() || path.join(homedir(), '.dsh')
const DIR = path.join(HOME, 'dsh-model-cost')
const PRICES_FILE = path.join(DIR, 'prices.json')
const LEDGER_FILE = path.join(DIR, 'ledger.json')
const SESSIONS_ROOT = path.join(HOME, 'sessions')
const ROUTE = '/dsh-model-cost'

/** Scan cadence for the durable logs; the live feed covers the current session. */
const SCAN_INTERVAL_MS = 15_000
const SAVE_DEBOUNCE_MS = 1_500

/** A model price is quoted per this many tokens. */
const UNIT_DEFAULT = 1_000_000

/** Fallback prices used when the prices file says nothing about a model. */
const DEFAULT_PRICES = {
  currency: 'USD',
  unit: UNIT_DEFAULT,
  models: {},
  defaults: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
}

/** Read a finite number out of an untrusted JSON value. */
function num(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

/** Local calendar day of an epoch timestamp, as `YYYY-MM-DD`. */
function dayKey(time) {
  const date = new Date(time)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

/** Split a `provider/model` key back into its two parts. */
function splitKey(key) {
  const cut = key.indexOf('/')
  if (cut < 0) return { provider: key, model: '' }
  return { provider: key.slice(0, cut), model: key.slice(cut + 1) }
}

/** Normalize one price entry: four per-million rates plus an optional currency. */
function normalizePrice(value) {
  if (!value || typeof value !== 'object') return null
  const price = {
    input: num(value.input),
    output: num(value.output),
    cacheRead: num(value.cacheRead ?? value.cache_read),
    cacheWrite: num(value.cacheWrite ?? value.cache_write),
  }
  if (typeof value.currency === 'string' && value.currency !== '') price.currency = value.currency
  return price
}

/** Normalize the whole prices file into the shape the reader expects. */
function normalizePrices(raw) {
  const source = raw && typeof raw === 'object' ? raw : {}
  const models = {}
  const table = source.models && typeof source.models === 'object' ? source.models : {}
  for (const [key, value] of Object.entries(table)) {
    const price = normalizePrice(value)
    if (price !== null) models[key] = price
  }
  const defaults = normalizePrice(source.defaults) ?? { ...DEFAULT_PRICES.defaults }
  return {
    currency: typeof source.currency === 'string' && source.currency !== '' ? source.currency : DEFAULT_PRICES.currency,
    unit: num(source.unit) > 0 ? num(source.unit) : UNIT_DEFAULT,
    models,
    defaults,
  }
}

/**
 * Find the price of one model.
 *
 * The lookup order is exact `provider/model`, the bare provider, the
 * provider wildcard, the model wildcard, the bare model, then `*`. A model
 * without any entry is unpriced: its tokens are still counted, its money is 0.
 * @param {object} prices - normalized prices.
 * @param {string} provider - provider route id.
 * @param {string} model - provider-owned model id.
 * @returns {{price: object, key: string|null}} the price and the key that matched.
 */
function priceFor(prices, provider, model) {
  const candidates = [
    `${provider}/${model}`,
    provider,
    `${provider}/*`,
    `*/${model}`,
    model,
    '*',
  ]
  for (const key of candidates) {
    const price = prices.models[key]
    if (price !== undefined) return { price, key }
  }
  return { price: prices.defaults, key: null }
}

/** Money spent by one token bucket under one price. */
function costOf(counts, price, unit) {
  const total = counts.input * price.input
    + counts.output * price.output
    + counts.cacheRead * price.cacheRead
    + counts.cacheWrite * price.cacheWrite
  return total / unit
}

/** An empty ledger. */
function emptyLedger() {
  return { version: 1, updatedAt: 0, sessions: {} }
}

/** Read the durable ledger, tolerating a missing or broken file. */
function loadLedger() {
  try {
    if (!existsSync(LEDGER_FILE)) return emptyLedger()
    const parsed = JSON.parse(readFileSync(LEDGER_FILE, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || typeof parsed.sessions !== 'object') return emptyLedger()
    for (const entry of Object.values(parsed.sessions)) {
      if (!entry || typeof entry !== 'object') continue
      if (!entry.days || typeof entry.days !== 'object') entry.days = {}
      if (typeof entry.lastSeq !== 'number') entry.lastSeq = 0
      if (typeof entry.parent !== 'string') entry.parent = ''
    }
    return parsed
  } catch {
    return emptyLedger()
  }
}

/** The ledger slot of one session, created on first touch. */
function ensureEntry(ledger, sessionId) {
  let entry = ledger.sessions[sessionId]
  if (entry === undefined) {
    entry = { cwd: '', createdAt: 0, lastSeq: 0, days: {}, parent: '' }
    ledger.sessions[sessionId] = entry
  }
  if (!entry.days || typeof entry.days !== 'object') entry.days = {}
  if (typeof entry.lastSeq !== 'number') entry.lastSeq = 0
  if (typeof entry.parent !== 'string') entry.parent = ''
  return entry
}

/** Add one model call's tokens into the day bucket of one session. */
function addTokens(entry, day, provider, model, usage) {
  const key = `${provider}/${model}`
  const bucket = entry.days[day] ?? (entry.days[day] = {})
  const counts = bucket[key] ?? (bucket[key] = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, calls: 0 })
  counts.input += num(usage.inputTokens)
  counts.output += num(usage.outputTokens)
  counts.cacheRead += num(usage.cacheReadTokens)
  counts.cacheWrite += num(usage.cacheWriteTokens)
  counts.calls += 1
}

/**
 * Fold one event into the ledger.
 *
 * The provider and the model come from the assistant message itself; a log
 * without that source falls back to the last `request/header` or
 * `request/context` route seen in the same session.
 * @param {object} ledger - the durable ledger.
 * @param {string} sessionId - owning session.
 * @param {object} event - one session event.
 * @param {{route: {provider: string, model: string}|null}} route - mutable route holder.
 * @returns {void}
 */
function foldEvent(ledger, sessionId, event, route) {
  const entry = ensureEntry(ledger, sessionId)
  const seq = typeof event.seq === 'number' ? event.seq : 0
  if (seq <= entry.lastSeq) return
  entry.lastSeq = seq
  const data = event.data ?? {}
  if (event.type === 'request/header') {
    const config = data.header?.config
    if (typeof config?.provider === 'string') route.route = { provider: config.provider, model: String(config.model ?? '') }
    return
  }
  if (event.type === 'request/context') {
    if (typeof data.provider === 'string') route.route = { provider: data.provider, model: String(data.model ?? '') }
    return
  }
  if (event.type !== 'assistant/message') return
  const usage = data.usage
  if (!usage || typeof usage !== 'object') return
  const source = data.message?.source
  const provider = typeof source?.provider === 'string' && source.provider !== ''
    ? source.provider
    : route.route?.provider ?? 'unknown'
  const model = typeof source?.model === 'string' && source.model !== ''
    ? source.model
    : route.route?.model ?? 'unknown'
  const time = typeof event.time === 'number' ? event.time : Date.now()
  addTokens(entry, dayKey(time), provider, model, usage)
}

/**
 * The fork cut of one log: the seq of the last `session/end-seed` marker.
 *
 * Everything up to that marker is inherited from a parent session and is
 * already counted there, so the child counts only its own work.
 * @param {object[]} events - the raw event list of one session.
 * @returns {number} the cut seq, 0 when the session is not a fork.
 */
function forkCut(events) {
  let cut = 0
  for (const event of events) {
    if (event?.type === 'session/end-seed') cut = typeof event.seq === 'number' ? event.seq : cut
  }
  return cut
}

/** Parse one durable log file into its header and its events. */
function parseLog(text) {
  const header = { id: '', cwd: '', createdAt: 0, parent: '', origin: '' }
  const events = []
  for (const line of text.split('\n')) {
    if (line === '') continue
    let parsed
    try {
      parsed = JSON.parse(line)
    } catch {
      continue
    }
    if (parsed?.type === 'session') {
      if (typeof parsed.id === 'string') header.id = parsed.id
      if (typeof parsed.cwd === 'string') header.cwd = parsed.cwd
      if (typeof parsed.createdAt === 'number') header.createdAt = parsed.createdAt
      if (typeof parsed.parentSession === 'string') header.parent = parsed.parentSession
      if (typeof parsed.origin === 'string') header.origin = parsed.origin
      continue
    }
    if (typeof parsed?.type === 'string') events.push(parsed)
  }
  return { header, events }
}

/**
 * Fold one durable log file into the ledger.
 *
 * Only events past the ledger's cursor are folded, so a repeated scan of an
 * unchanged log costs nothing and changes nothing.
 * @param {object} ledger - the durable ledger.
 * @param {string} file - path of one `session.v4.jsonl.zstd` file.
 * @returns {Promise<boolean>} whether the log changed the ledger.
 */
async function foldLogFile(ledger, file) {
  let raw
  try {
    raw = readFileSync(file)
  } catch {
    return false
  }
  let text
  try {
    text = zlib.zstdDecompressSync(raw).toString('utf8')
  } catch {
    return false
  }
  const { header, events } = parseLog(text)
  const sessionId = header.id !== '' ? header.id : path.basename(path.dirname(file)).replace(/^session-/, '')
  const entry = ensureEntry(ledger, sessionId)
  let metaChanged = false
  if (header.cwd !== '' && header.cwd !== entry.cwd) {
    entry.cwd = header.cwd
    metaChanged = true
  }
  if (header.createdAt !== 0 && header.createdAt !== entry.createdAt) {
    entry.createdAt = header.createdAt
    metaChanged = true
  }
  // The lineage link: the session that created this one, if any.
  if (header.parent !== '' && header.parent !== entry.parent) {
    entry.parent = header.parent
    metaChanged = true
  }
  const cut = forkCut(events)
  const before = entry.lastSeq
  const route = { route: null }
  for (const event of events) {
    const seq = typeof event.seq === 'number' ? event.seq : 0
    if (seq <= cut) {
      if (seq > entry.lastSeq) entry.lastSeq = seq
      continue
    }
    foldEvent(ledger, sessionId, event, route)
  }
  return entry.lastSeq !== before || metaChanged
}

/**
 * Scan every durable session log under the DSH home.
 *
 * Files are skipped when their size and modification time are unchanged since
 * the last scan, so the periodic scan stays cheap.
 * @param {object} ledger - the durable ledger.
 * @param {Map<string, string>} stamps - per-file stamp cache.
 * @returns {Promise<boolean>} whether anything changed.
 */
async function scanLogs(ledger, stamps) {
  let workspaces
  try {
    workspaces = await readdir(SESSIONS_ROOT, { withFileTypes: true })
  } catch {
    return false
  }
  let changed = false
  for (const workspace of workspaces) {
    if (!workspace.isDirectory()) continue
    const workspaceDir = path.join(SESSIONS_ROOT, workspace.name)
    let sessions
    try {
      sessions = await readdir(workspaceDir, { withFileTypes: true })
    } catch {
      continue
    }
    for (const session of sessions) {
      if (!session.isDirectory()) continue
      const file = path.join(workspaceDir, session.name, 'session.v4.jsonl.zstd')
      let info
      try {
        info = await stat(file)
      } catch {
        continue
      }
      const stamp = `${info.size}:${info.mtimeMs}`
      if (stamps.get(file) === stamp) continue
      stamps.set(file, stamp)
      if (await foldLogFile(ledger, file)) changed = true
    }
  }
  return changed
}

/**
 * Fold the live sessions that the query service can still read.
 *
 * A live session's own log reaches disk only at a checkpoint, so the live
 * feed may miss its first turns until then. Reading the live log through the
 * query service closes that gap.
 * @param {object} ledger - the durable ledger.
 * @param {object} ctx - the host context.
 * @returns {Promise<boolean>} whether anything changed.
 */
async function scanLiveSessions(ledger, ctx) {
  const query = ctx.get?.('sessionQuery')
  if (query === undefined || typeof query.listSessions !== 'function') return false
  let records
  try {
    records = await query.listSessions()
  } catch {
    return false
  }
  if (!Array.isArray(records)) return false
  let changed = false
  for (const record of records) {
    if (record?.live !== true) continue
    const sessionId = record.header?.id
    if (typeof sessionId !== 'string') continue
    const entry = ensureEntry(ledger, sessionId)
    const parent = record.header?.parentSession
    if (typeof parent === 'string' && parent !== '' && parent !== entry.parent) {
      entry.parent = parent
      changed = true
    }
    let snapshot
    try {
      snapshot = await query.readSession(sessionId)
    } catch {
      continue
    }
    const events = Array.isArray(snapshot?.events) ? snapshot.events : []
    const before = entry.lastSeq
    const cut = forkCut(events)
    const route = { route: null }
    for (const event of events) {
      const seq = typeof event.seq === 'number' ? event.seq : 0
      if (seq <= cut) {
        if (seq > entry.lastSeq) entry.lastSeq = seq
        continue
      }
      foldEvent(ledger, sessionId, event, route)
    }
    if (entry.lastSeq !== before) changed = true
  }
  return changed
}

/**
 * Fold the token usage of every session into one ledger.
 *
 * @param {object} ledger - the durable ledger.
 * @param {object} prices - the normalized prices.
 * @param {string|null} fromDay - first day of the range, inclusive.
 * @param {string|null} toDay - last day of the range, inclusive.
 * @param {Set<string>|null} ids - the sessions to report on, or null for all.
 * @returns {{models: object[], totals: object[], currency: string, unit: number}} the report.
 */
function report(ledger, prices, fromDay, toDay, ids) {
  const models = new Map()
  for (const [id, entry] of Object.entries(ledger.sessions)) {
    if (ids !== null && !ids.has(id)) continue
    for (const [day, bucket] of Object.entries(entry.days)) {
      if (fromDay !== null && day < fromDay) continue
      if (toDay !== null && day > toDay) continue
      for (const [key, counts] of Object.entries(bucket)) {
        const { provider, model } = splitKey(key)
        const row = models.get(key) ?? {
          provider,
          model,
          input: 0,
          output: 0,
          cacheRead: 0,
          cacheWrite: 0,
          calls: 0,
        }
        row.input += counts.input
        row.output += counts.output
        row.cacheRead += counts.cacheRead
        row.cacheWrite += counts.cacheWrite
        row.calls += counts.calls
        models.set(key, row)
      }
    }
  }
  const rows = []
  const totals = new Map()
  for (const [key, row] of models) {
    const { price, key: matched } = priceFor(prices, row.provider, row.model)
    const currency = price.currency ?? prices.currency
    const cost = costOf(row, price, prices.unit)
    rows.push({ ...row, cost, currency, priced: matched !== null, priceKey: matched })
    totals.set(currency, (totals.get(currency) ?? 0) + cost)
  }
  rows.sort((a, b) => b.cost - a.cost || b.calls - a.calls)
  return {
    models: rows,
    totals: [...totals.entries()].map(([currency, cost]) => ({ currency, cost })),
    currency: prices.currency,
    unit: prices.unit,
  }
}

/**
 * The family of one session: the session itself plus every session created
 * under it — its subagents, and their subagents in turn.
 *
 * The lineage comes from the `parentSession` link the session header carries;
 * ordinary forks do not write that link, so a fork is not part of the family.
 * @param {object} ledger - the durable ledger.
 * @param {string} sessionId - the root of the family.
 * @returns {Set<string>} the ids of the root and its descendants.
 */
function familyIds(ledger, sessionId) {
  const children = new Map()
  for (const [id, entry] of Object.entries(ledger.sessions)) {
    const parent = entry.parent
    if (typeof parent !== 'string' || parent === '') continue
    const list = children.get(parent) ?? []
    list.push(id)
    children.set(parent, list)
  }
  const ids = new Set([sessionId])
  const queue = [sessionId]
  while (queue.length > 0) {
    const current = queue.pop()
    for (const child of children.get(current) ?? []) {
      if (ids.has(child)) continue
      ids.add(child)
      queue.push(child)
    }
  }
  return ids
}

/** Write the ledger to disk atomically. */
function saveLedger(ledger) {
  try {
    mkdirSync(DIR, { recursive: true })
    ledger.updatedAt = Date.now()
    const temp = `${LEDGER_FILE}.tmp`
    writeFileSync(temp, JSON.stringify(ledger), 'utf8')
    renameSync(temp, LEDGER_FILE)
  } catch {
    // A failed save costs history accuracy, never the running session.
  }
}

/**
 * Host plugin entry.
 *
 * @param {object} ctx - the host context.
 * @returns {void}
 */
export function apply(ctx) {
  const ledger = loadLedger()
  const stamps = new Map()
  const routes = new Map()
  let pricesState = { mtimeMs: -1, value: null }
  let saveTimer = null
  let scanTimer = null

  const prices = () => {
    try {
      const info = statSyncSafe(PRICES_FILE)
      if (info.mtimeMs !== pricesState.mtimeMs) {
        pricesState = { mtimeMs: info.mtimeMs, value: normalizePrices(readJsonSafe(PRICES_FILE)) }
      }
    } catch {
      pricesState = { mtimeMs: -1, value: normalizePrices(undefined) }
    }
    return pricesState.value
  }

  const scheduleSave = () => {
    if (saveTimer !== null) return
    saveTimer = setTimeout(() => {
      saveTimer = null
      saveLedger(ledger)
    }, SAVE_DEBOUNCE_MS)
  }

  // The live feed carries every event of the running session, including the
  // ones whose log has not reached the disk yet.
  ctx.on('session/event', (session, event) => {
    const sessionId = session?.id
    if (typeof sessionId !== 'string') return
    const entry = ensureEntry(ledger, sessionId)
    const parent = session?.header?.parentSession
    if (typeof parent === 'string' && parent !== '' && parent !== entry.parent) {
      entry.parent = parent
      scheduleSave()
    }
    const route = routes.get(sessionId) ?? { route: null }
    routes.set(sessionId, route)
    foldEvent(ledger, sessionId, event, route)
    scheduleSave()
  })

  const scan = async () => {
    let changed = false
    try {
      if (await scanLogs(ledger, stamps)) changed = true
      if (await scanLiveSessions(ledger, ctx)) changed = true
    } catch {
      // A failed scan leaves the ledger as it was.
    }
    if (changed) scheduleSave()
  }

  const ensurePricesFile = async () => {
    if (existsSync(PRICES_FILE)) return
    const models = {}
    for (const entry of Object.values(ledger.sessions)) {
      for (const bucket of Object.values(entry.days)) {
        for (const key of Object.keys(bucket)) models[key] = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
      }
    }
    try {
      mkdirSync(DIR, { recursive: true })
      writeFileSync(PRICES_FILE, `${JSON.stringify({
        currency: 'USD',
        unit: UNIT_DEFAULT,
        models,
        defaults: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      }, null, 2)}\n`, 'utf8')
    } catch {
      // The user can create the file by hand.
    }
  }

  const registerRoutes = () => {
    // The web server is a host service; read it through `get` so the plugin
    // stays activatable in a host that serves no web pages.
    const server = ctx.get?.('webServer')
    if (server === undefined || typeof server.register !== 'function') return false
    server.register({
      kind: 'exact',
      path: `${ROUTE}/session`,
      auth: 'required',
      resource: (request, peer) => {
        if (peer?.principal?.kind !== 'owner') return new Response('forbidden', { status: 403 })
        const url = new URL(request.url)
        const sessionId = url.searchParams.get('id') ?? ''
        // `scope=tree` widens the report to the session family: the session
        // itself plus the sessions created under it.
        const scope = url.searchParams.get('scope') === 'tree' ? 'tree' : 'session'
        const entry = ledger.sessions[sessionId]
        const current = prices()
        const ids = scope === 'tree' ? familyIds(ledger, sessionId) : new Set([sessionId])
        const body = report(ledger, current, null, null, ids)
        return json({
          sessionId,
          scope,
          known: entry !== undefined,
          cwd: entry?.cwd ?? '',
          sessionCount: ids.size,
          family: [...ids],
          ...body,
          pricesFile: PRICES_FILE,
        })
      },
    })
    server.register({
      kind: 'exact',
      path: `${ROUTE}/summary`,
      auth: 'required',
      resource: (request, peer) => {
        if (peer?.principal?.kind !== 'owner') return new Response('forbidden', { status: 403 })
        const url = new URL(request.url)
        const from = url.searchParams.get('from')
        const to = url.searchParams.get('to')
        const current = prices()
        const body = report(ledger, current, from ?? null, to ?? null, null)
        return json({ ...body, from: from ?? null, to: to ?? null, pricesFile: PRICES_FILE })
      },
    })
    server.register({
      kind: 'exact',
      path: `${ROUTE}/prices`,
      auth: 'required',
      resource: (request, peer) => {
        if (peer?.principal?.kind !== 'owner') return new Response('forbidden', { status: 403 })
        const current = prices()
        return json({ ...current, file: PRICES_FILE })
      },
    })
    return true
  }

  let routeTimer = null
  const ensureRoutes = () => {
    if (registerRoutes()) return
    if (routeTimer !== null) return
    routeTimer = setInterval(() => {
      if (registerRoutes()) {
        clearInterval(routeTimer)
        routeTimer = null
      }
    }, 500)
  }

  ensureRoutes()
  void (async () => {
    await scan()
    await ensurePricesFile()
  })()
  scanTimer = setInterval(() => { void scan() }, SCAN_INTERVAL_MS)

  ctx.on('dispose', () => {
    if (scanTimer !== null) clearInterval(scanTimer)
    if (routeTimer !== null) clearInterval(routeTimer)
    if (saveTimer !== null) clearTimeout(saveTimer)
    saveLedger(ledger)
  })
}

/** JSON response helper. */
function json(body) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  })
}

/** Read a file's metadata without throwing. */
function statSyncSafe(file) {
  try {
    return statSync(file)
  } catch {
    throw new Error('missing')
  }
}

/** Read a JSON file without throwing. */
function readJsonSafe(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return undefined
  }
}
