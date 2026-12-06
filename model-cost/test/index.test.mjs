/**
 * Self-check of the model-cost bundle.
 *
 * The checks run the real host half against a throwaway DSH home: a fake
 * session tree (a root session, a subagent, a subagent of the subagent) is
 * written as durable logs, the plugin is applied to a stub context, and the
 * JSON routes it registers are called.
 *
 * What is proved here:
 *   - inherited fork history is not counted twice;
 *   - the lineage link survives into the ledger;
 *   - `scope=session` reports one session, `scope=tree` reports the family;
 *   - `/summary` reports every session of the profile.
 */
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { pathToFileURL } from 'node:url'

const BUNDLE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

let checks = 0
let failures = 0

/**
 * One named check.
 * @param {string} name - what the check proves.
 * @param {() => void} body - the check itself.
 * @returns {void}
 */
function check(name, body) {
  checks += 1
  try {
    body()
    console.log(`ok   ${name}`)
  } catch (error) {
    failures += 1
    console.log(`FAIL ${name}\n     ${error.message}`)
  }
}

/**
 * One assistant message event with token usage.
 * @param {number} seq - the event seq.
 * @param {string} model - the model id.
 * @returns {object} the event.
 */
function assistant(seq, model) {
  return {
    seq,
    time: 1796500000000 + seq * 1000,
    type: 'assistant/message',
    data: {
      message: { source: { provider: 'test', model } },
      usage: { inputTokens: 10, outputTokens: 5, cacheReadTokens: 2, cacheWriteTokens: 1 },
    },
  }
}

/**
 * Write one durable session log.
 * @param {string} home - the fake DSH home.
 * @param {string} id - the session id.
 * @param {object} header - the session header fields.
 * @param {object[]} events - the log events.
 * @returns {void}
 */
function writeLog(home, id, header, events) {
  const dir = path.join(home, 'sessions', 'work', id)
  mkdirSync(dir, { recursive: true })
  const lines = [JSON.stringify({ type: 'session', id, cwd: 'C:\\work', createdAt: 1796500000000, ...header })]
  for (const event of events) lines.push(JSON.stringify(event))
  writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), zlib.zstdCompressSync(Buffer.from(`${lines.join('\n')}\n`, 'utf8')))
}

/**
 * A stub host context that collects the routes the plugin registers.
 * @returns {object} the stub context.
 */
function stubContext() {
  const routes = []
  const handlers = new Map()
  return {
    routes,
    handlers,
    on(event, handler) {
      handlers.set(event, handler)
    },
    get(name) {
      if (name === 'webServer') {
        return {
          register(route) {
            routes.push(route)
          },
        }
      }
      return undefined
    },
  }
}

/**
 * Call one registered route.
 * @param {object} route - the route descriptor.
 * @param {string} query - the query string.
 * @returns {Promise<object>} the parsed body.
 */
async function call(route, query) {
  const request = { url: `http://127.0.0.1${route.path}${query}` }
  const peer = { principal: { kind: 'owner' } }
  const response = await route.resource(request, peer)
  return JSON.parse(await response.text())
}

// A throwaway home with a three-session tree: a root, its subagent, and the
// subagent's own subagent. The subagent's log carries the inherited prefix of
// the root, so the same tokens appear in both logs.
const home = mkdtempSync(path.join(tmpdir(), 'model-cost-test-'))
process.env.DSH_HOME = home

const rootId = 'session-root'
const childId = 'child-1'
const grandId = 'child-2'

writeLog(home, rootId, {}, [
  { seq: 1, time: 1796500000000, type: 'request/header', data: { header: { config: { provider: 'test', model: 'm-one' } } } },
  assistant(2, 'm-one'),
  assistant(3, 'm-one'),
])
writeLog(home, childId, { parentSession: rootId, isSeeded: true, origin: 'subagent' }, [
  assistant(1, 'm-one'),
  assistant(2, 'm-one'),
  { seq: 3, time: 1796500005000, type: 'session/end-seed', data: { inherited: true } },
  assistant(4, 'm-two'),
  assistant(5, 'm-two'),
  assistant(6, 'm-two'),
])
writeLog(home, grandId, { parentSession: childId, isSeeded: true, origin: 'subagent' }, [
  assistant(1, 'm-one'),
  { seq: 2, time: 1796500006000, type: 'session/end-seed', data: { inherited: true } },
  assistant(3, 'm-three'),
])

const { apply } = await import(pathToFileURL(path.join(BUNDLE, 'index.js')).href)
const ctx = stubContext()
apply(ctx)
// The ledger is saved on a debounce, so give the first scan time to land.
await new Promise((resolve) => setTimeout(resolve, 2200))

const sessionRoute = ctx.routes.find((route) => route.path.endsWith('/session'))
const summaryRoute = ctx.routes.find((route) => route.path.endsWith('/summary'))

check('the session route and the summary route are registered', () => {
  assert.ok(sessionRoute, 'no /session route')
  assert.ok(summaryRoute, 'no /summary route')
})

const one = await call(sessionRoute, `?id=${rootId}`)
const tree = await call(sessionRoute, `?id=${rootId}&scope=tree`)
const childTree = await call(sessionRoute, `?id=${childId}&scope=tree`)
const summary = await call(summaryRoute, '')
const unknown = await call(sessionRoute, '?id=session-unknown')

check('the ledger keeps the lineage link of every session', () => {
  const ledger = JSON.parse(readFileSync(path.join(home, 'dsh-model-cost', 'ledger.json'), 'utf8'))
  assert.equal(ledger.sessions[childId].parent, rootId)
  assert.equal(ledger.sessions[grandId].parent, childId)
  assert.equal(ledger.sessions[rootId].parent, '')
})

check('one session reports only its own calls', () => {
  assert.equal(one.scope, 'session')
  assert.equal(one.sessionCount, 1)
  const row = one.models.find((model) => model.model === 'm-one')
  assert.equal(row.calls, 2)
})

check('the inherited prefix of a subagent is not counted twice', () => {
  // The child log repeats the two root calls as inherited history; only the
  // three own calls of the child may show up.
  const row = tree.models.find((model) => model.model === 'm-one')
  assert.equal(row.calls, 2)
  const own = tree.models.find((model) => model.model === 'm-two')
  assert.equal(own.calls, 3)
})

check('the family of a session is the session plus its descendants', () => {
  assert.equal(tree.scope, 'tree')
  assert.equal(tree.sessionCount, 3)
  assert.deepEqual([...tree.family].sort(), [rootId, childId, grandId].sort())
  const grand = tree.models.find((model) => model.model === 'm-three')
  assert.equal(grand.calls, 1)
})

check('a family is rooted at its own session', () => {
  assert.equal(childTree.sessionCount, 2)
  assert.deepEqual([...childTree.family].sort(), [childId, grandId].sort())
  const grand = childTree.models.find((model) => model.model === 'm-three')
  assert.equal(grand.calls, 1)
})

check('the summary covers every session of the profile', () => {
  const row = summary.models.find((model) => model.model === 'm-one')
  assert.equal(row.calls, 2)
  const own = summary.models.find((model) => model.model === 'm-two')
  assert.equal(own.calls, 3)
  const grand = summary.models.find((model) => model.model === 'm-three')
  assert.equal(grand.calls, 1)
})

check('an unknown session reports nothing but stays known=false', () => {
  assert.equal(unknown.known, false)
  assert.equal(unknown.models.length, 0)
})

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures === 0 ? 0 : 1)
