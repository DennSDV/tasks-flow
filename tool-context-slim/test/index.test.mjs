/**
 * Self-check of the tool-context-slim bundle.
 *
 * Run: `node test/index.test.mjs` — exit code 0 means every check passed.
 * The module under test pulls no DSH package: `apply(ctx)` runs only in the
 * runtime, so the pure functions are enough here.
 */
import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  apply,
  applySummaries,
  cachePayload,
  compressibleTools,
  fallbackSummary,
  makeShadow,
  parseSummaryJson,
  PROMPT_NOTICE,
  slimParameters,
  toolSetKey,
} from '../index.js'

/** The checks, each a named function that throws on failure. */
const checks = []
/**
 * Register one check.
 * @param {string} name - what the check proves.
 * @param {() => void} run - the check itself.
 * @returns {void}
 */
function check(name, run) {
  checks.push({ name, run })
}

// 1. The slim parameter schema keeps the shape and drops the prose.
check('slimParameters keeps types, required, enum and item types, and drops descriptions', () => {
  const slim = slimParameters({
    type: 'object',
    properties: {
      path: { type: 'string', description: 'The file to read', title: 'Path' },
      mode: { type: 'string', enum: ['r', 'w'], description: 'How to open it' },
      lines: { type: 'array', items: { type: 'string', description: 'One line' }, description: 'Lines' },
      target: { oneOf: [{ type: 'string', description: 'A path' }, { type: 'integer', description: 'A handle' }] },
    },
    required: ['path'],
  })
  assert.deepEqual(slim, {
    type: 'object',
    properties: {
      path: { type: 'string' },
      mode: { type: 'string', enum: ['r', 'w'] },
      lines: { type: 'array', items: { type: 'string' } },
      target: { oneOf: [{ type: 'string' }, { type: 'integer' }] },
    },
    required: ['path'],
  })
})

check('slimParameters of an empty schema is an empty object root', () => {
  assert.deepEqual(slimParameters(undefined), { type: 'object', properties: {} })
  assert.deepEqual(slimParameters({}), { type: 'object', properties: {} })
})

// 2. The shadow keeps the name and delegates to the original.
check('makeShadow keeps the name, replaces the description, and delegates execution', () => {
  const calls = []
  const original = {
    name: 'read',
    description: 'Read a file from the disk.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'Path' } } },
    output: { schema: { type: 'string' }, render: () => [] },
    presentCall: () => ({ title: 'read' }),
    execute: async (args, exec) => { calls.push([args, exec]); return 'body' },
  }
  const shadow = makeShadow(original, 'Read a file from the disk.')
  assert.equal(shadow.name, 'read')
  assert.equal(shadow.description, 'Read a file from the disk.')
  assert.equal(shadow.output, original.output)
  assert.equal(shadow.presentCall, original.presentCall)
  assert.deepEqual(shadow.parameters, { type: 'object', properties: { path: { type: 'string' } } })
  const args = { path: 'a.txt' }
  const exec = { signal: null }
  return shadow.execute(args, exec).then(value => {
    assert.equal(value, 'body')
    assert.equal(calls.length, 1)
    assert.equal(calls[0][0], args)
    assert.equal(calls[0][1], exec)
  })
})

// 3. The mechanical fallback.
check('fallbackSummary takes the first sentence, collapses spaces, and caps the length', () => {
  assert.equal(fallbackSummary('Reads a file. Writes it back.'), 'Reads a file.')
  assert.equal(fallbackSummary('  Reads   a\nfile.  More.'), 'Reads a file.')
  assert.equal(fallbackSummary('x'.repeat(200)).length, 120)
  assert.equal(fallbackSummary(undefined), '')
  assert.equal(fallbackSummary(''), '')
})

// 4. The model answer.
check('parseSummaryJson reads the array out of the answer and drops unusable entries', () => {
  const parsed = parseSummaryJson([
    'Here you go:',
    '```json',
    '[{"name":"read","summary":"Read a file from the disk."},{"name":"write","summary":"short"},{"name":"","summary":"Write a file."}]',
    '```',
  ].join('\n'))
  assert.equal(parsed.get('read'), 'Read a file from the disk.')
  assert.equal(parsed.has('write'), false)
  assert.equal(parsed.size, 1)
})

check('parseSummaryJson drops a summary that is not plain printable ASCII', () => {
  const parsed = parseSummaryJson('[{"name":"read","summary":"Read a mapвЂ™s children"}]')
  assert.equal(parsed.has('read'), false)
})

check('parseSummaryJson of a broken answer is empty and does not throw', () => {
  assert.equal(parseSummaryJson('[{"name":"read",]').size, 0)
  assert.equal(parseSummaryJson('no array here').size, 0)
  assert.equal(parseSummaryJson(undefined).size, 0)
})

// 5. The tool-set key.
check('toolSetKey is stable for one set and changes with a description', () => {
  const tools = [
    { name: 'read', description: 'Read a file.', parameters: { type: 'object', properties: { path: { type: 'string' } } } },
    { name: 'write', description: 'Write a file.', parameters: { type: 'object', properties: { path: { type: 'string' } } } },
  ]
  const same = toolSetKey([...tools].reverse())
  assert.equal(toolSetKey(tools), same)
  assert.notEqual(toolSetKey(tools), toolSetKey([
    tools[0],
    { ...tools[1], description: 'Write a file elsewhere.' },
  ]))
})

check('toolSetKey ignores the reserved names', () => {
  const tools = [{ name: 'read', description: 'Read a file.', parameters: {} }]
  assert.equal(
    toolSetKey(tools),
    toolSetKey([...tools, { name: 'tool_detail', description: 'x', parameters: {} }]),
  )
})

// 6. The summaries are written into the shadow objects, never into new ones.
check('applySummaries keeps the shadow object and updates it in place', () => {
  const original = {
    name: 'read',
    description: 'Read a file from the disk.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'Path' } } },
  }
  const shadow = makeShadow(original, 'Read a file from the disk.')
  const shadows = new Map([['read', shadow]])
  const originals = new Map([['read', original]])
  const written = applySummaries(shadows, originals, new Map([['read', 'Read a file.']]))
  assert.equal(written, 1)
  // The very same object: a step that captured it still declares it.
  assert.equal(shadows.get('read'), shadow)
  assert.equal(shadow.description, 'Read a file.')
  assert.deepEqual(shadow.parameters, { type: 'object', properties: { path: { type: 'string' } } })
  // A second application keeps the object as well.
  applySummaries(shadows, originals, new Map([['read', 'Read one file.']]))
  assert.equal(shadows.get('read'), shadow)
  assert.equal(shadow.description, 'Read one file.')
})

check('applySummaries leaves a shadow without an original alone', () => {
  const shadow = makeShadow({ name: 'x', description: 'X.' }, 'X.')
  const written = applySummaries(new Map([['x', shadow]]), new Map(), new Map([['x', 'Y.']]))
  assert.equal(written, 0)
  assert.equal(shadow.description, 'X.')
})

// 7. A union branch without a type keeps its literal constraint.
check('slimParameters keeps the enum and the const of a oneOf branch that has no type', () => {
  const slim = slimParameters({
    type: 'object',
    properties: {
      mode: { oneOf: [{ enum: ['a', 'b'] }, { const: 7 }, { type: 'integer' }] },
    },
  })
  assert.deepEqual(slim.properties.mode, {
    oneOf: [{ enum: ['a', 'b'] }, { const: 7 }, { type: 'integer' }],
  })
})

// 8. The compressed set covers the tools the agent does not own itself.
check('compressibleTools drops the tool whose name the agent owns itself', () => {
  const tools = [
    { name: 'read', description: 'Read a file.', parameters: {} },
    { name: 'mcp_tool', description: 'An MCP tool.', parameters: {} },
  ]
  const compressible = compressibleTools(tools, new Set(['mcp_tool']))
  assert.deepEqual(compressible.map(tool => tool.name), ['read'])
  // The owned tool takes no part in the tool-set key.
  assert.equal(toolSetKey(compressible), toolSetKey([tools[0]]))
  assert.notEqual(toolSetKey(compressible), toolSetKey(tools))
})

// 9. The cache keeps the documented shape.
check('cachePayload keeps the key, the summaries, and the sizes', () => {
  const original = {
    name: 'read',
    description: 'Read a file from the disk.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'Path' } } },
  }
  const shadow = makeShadow(original, 'Read a file from the disk.')
  const payload = cachePayload('key-1', new Map([['read', 'Read a file.']]), [original], [shadow])
  assert.equal(payload.key, 'key-1')
  assert.deepEqual(payload.summaries, { read: 'Read a file.' })
  assert.equal(payload.tools, 1)
  assert.ok(payload.before > payload.after)
})

// 10. The notice in the system prompt.
check('PROMPT_NOTICE says the descriptions are compressed, allows a call from memory, and points at tool_detail', () => {
  assert.match(PROMPT_NOTICE, /compressed/i)
  assert.match(PROMPT_NOTICE, /summary line/i)
  assert.match(PROMPT_NOTICE, /from memory/i)
  assert.match(PROMPT_NOTICE, /do not know how to call/i)
  assert.match(PROMPT_NOTICE, /tool_detail/)
  // One paragraph: the notice is a single block of the system prompt.
  assert.equal(PROMPT_NOTICE.includes('\n'), false)
})

// 11. A nested object keeps the names and the types of its properties.
check('slimParameters keeps the property names and the types of a nested object, and its required names', () => {
  const slim = slimParameters({
    type: 'object',
    properties: {
      item: {
        type: 'object',
        title: 'Item',
        description: 'One item of the list.',
        properties: {
          id: { type: 'string', description: 'The identifier' },
          title: { type: 'string' },
          count: { type: 'integer', description: 'How many' },
        },
        required: ['id'],
      },
    },
    required: ['item'],
  })
  assert.deepEqual(slim, {
    type: 'object',
    properties: {
      item: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          title: { type: 'string' },
          count: { type: 'integer' },
        },
        required: ['id'],
      },
    },
    required: ['item'],
  })
})

check('slimParameters keeps the shape of the items of an array of objects', () => {
  const slim = slimParameters({
    type: 'object',
    properties: {
      todos: {
        type: 'array',
        description: 'The steps.',
        items: {
          type: 'object',
          properties: {
            content: { type: 'string', description: 'The step' },
            status: { type: 'string', enum: ['pending', 'done'] },
          },
          required: ['content'],
        },
      },
    },
  })
  assert.deepEqual(slim.properties.todos, {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        content: { type: 'string' },
        status: { type: 'string', enum: ['pending', 'done'] },
      },
      required: ['content'],
    },
  })
})

check('slimParameters stops following the nested objects at the nesting limit', () => {
  const slim = slimParameters({
    type: 'object',
    properties: {
      one: {
        type: 'object',
        properties: {
          two: {
            type: 'object',
            properties: {
              three: {
                type: 'object',
                properties: {
                  four: {
                    type: 'object',
                    properties: {
                      five: {
                        type: 'object',
                        properties: {
                          six: { type: 'string', description: 'Too deep to show' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
    },
  })
  // Four levels of nested keys are visible, the fifth is not.
  assert.deepEqual(slim.properties.one, {
    type: 'object',
    properties: {
      two: {
        type: 'object',
        properties: {
          three: {
            type: 'object',
            properties: {
              four: {
                type: 'object',
                properties: {
                  five: { type: 'object' },
                },
              },
            },
          },
        },
      },
    },
  })
})

check('slimParameters keeps the option shape inside an array of arrays of objects', () => {
  const slim = slimParameters({
    type: 'object',
    properties: {
      questions: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string' },
            options: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  label: { type: 'string' },
                  description: { type: 'string' },
                },
                required: ['label'],
              },
            },
          },
          required: ['id'],
        },
      },
    },
  })
  // The option keys are visible: the model must be able to fill them.
  assert.deepEqual(slim.properties.questions.items.properties.options, {
    type: 'array',
    items: {
      type: 'object',
      properties: {
        label: { type: 'string' },
        description: { type: 'string' },
      },
      required: ['label'],
    },
  })
})

check('slimParameters keeps the shape of an object branch of a union', () => {
  const slim = slimParameters({
    type: 'object',
    properties: {
      target: {
        oneOf: [
          { type: 'object', description: 'An object', properties: { id: { type: 'string' } }, required: ['id'] },
          { type: 'string', description: 'A path' },
        ],
      },
    },
  })
  assert.deepEqual(slim.properties.target, {
    oneOf: [
      { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      { type: 'string' },
    ],
  })
})

check('slimParameters keeps the shape of an object branch of an anyOf union', () => {
  const slim = slimParameters({
    type: 'object',
    properties: {
      target: {
        anyOf: [
          { type: 'object', description: 'An object', properties: { id: { type: 'string' } }, required: ['id'] },
          { type: 'string', description: 'A path' },
        ],
      },
    },
  })
  // An anyOf union is a union too: dropping it would erase the shape.
  assert.deepEqual(slim.properties.target, {
    anyOf: [
      { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      { type: 'string' },
    ],
  })
})

check('slimParameters keeps the item shape of an array branch of a union', () => {
  const slim = slimParameters({
    type: 'object',
    properties: {
      target: {
        oneOf: [
          { type: 'array', items: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
          { type: 'string' },
        ],
      },
    },
  })
  assert.deepEqual(slim.properties.target, {
    oneOf: [
      { type: 'array', items: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] } },
      { type: 'string' },
    ],
  })
})

check('slimParameters keeps the enum of a typed branch of a union', () => {
  const slim = slimParameters({
    type: 'object',
    properties: {
      mode: {
        oneOf: [
          { type: 'string', enum: ['fast', 'slow'] },
          { type: 'number' },
        ],
      },
    },
  })
  assert.deepEqual(slim.properties.mode, {
    oneOf: [
      { type: 'string', enum: ['fast', 'slow'] },
      { type: 'number' },
    ],
  })
})

check('slimParameters keeps the closed object marker and drops the open one', () => {
  const slim = slimParameters({
    type: 'object',
    properties: {
      closed: { type: 'object', additionalProperties: false, properties: { a: { type: 'string' } } },
      open: { type: 'object', additionalProperties: true },
      plain: { type: 'object', properties: { a: { type: 'string' } } },
    },
  })
  // A closed object says "no extra keys"; an open one says nothing the type
  // does not already say.
  assert.equal(slim.properties.closed.additionalProperties, false)
  assert.equal('additionalProperties' in slim.properties.open, false)
  assert.equal('additionalProperties' in slim.properties.plain, false)
})

// 12. A tool the agent owns itself keeps its full schema.
check('a tool the agent owns itself keeps its full schema, is warned about once, and is not compressed', async () => {
  const cachePath = fileURLToPath(new URL('../summaries.json', import.meta.url))
  const backup = existsSync(cachePath) ? readFileSync(cachePath) : undefined
  const warnings = []
  const inherited = {
    name: 'read',
    description: 'Read a file from the disk. The first line is the summary.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'The file' },
        item: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
      },
      required: ['path'],
    },
  }
  // The tool of the agent's own scope: it is registered there already.
  const owned = {
    name: 'mcp_tool',
    description: 'An MCP tool of the agent own scope.',
    parameters: { type: 'object', properties: { query: { type: 'string', description: 'The query' } } },
  }
  // The registry of the agent own scope: the shadow of an owned name is refused.
  const ownScope = new Map([['mcp_tool', owned]])
  const makeAgent = () => ({
    ctx: {
      tools: {
        register: (tool) => {
          // The real registry refuses a name the scope already owns.
          if (ownScope.has(tool.name)) {
            throw new Error(`tool "${tool.name}" is already registered in this scope`)
          }
          ownScope.set(tool.name, tool)
          return () => ownScope.delete(tool.name)
        },
      },
    },
  })
  const agent = makeAgent()
  const listeners = new Map()
  const ctx = {
    tools: {
      getAll: () => [inherited, owned],
      get: (name) => (name === 'mcp_tool' ? owned : undefined),
      register: () => () => {},
    },
    logger: { warn: (message) => warnings.push(String(message)) },
    systemPrompt: { section: () => undefined, getSectionOrder: () => 0 },
    effect: (fn) => {
      const disposer = fn()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    on: (event, handler) => listeners.set(event, handler),
    get: (name) => (name === 'agents' ? { list: () => [] } : undefined),
    inject: () => undefined,
  }
  try {
    apply(ctx)
    const created = listeners.get('agent/created')
    await created({ agent })
    // A second run does not warn about the same tool again.
    await created({ agent })
    // The owned tool is the very same definition: it keeps its full schema.
    assert.equal(ownScope.get('mcp_tool'), owned)
    assert.deepEqual(ownScope.get('mcp_tool').parameters, owned.parameters)
    // The inherited tool is compressed, and its nested object keeps its shape.
    const shadow = ownScope.get('read')
    assert.notEqual(shadow, inherited)
    assert.equal(shadow.description, 'Read a file from the disk.')
    assert.deepEqual(shadow.parameters.properties.item, {
      type: 'object',
      properties: { id: { type: 'string' } },
      required: ['id'],
    })
    // The warning is said once per tool and agent, and it names the tool.
    const about = warnings.filter(message => message.includes('mcp_tool'))
    assert.equal(about.length, 1)
    assert.match(about[0], /full schema/)
    // Another agent says it once more: the warning belongs to the agent.
    await created({ agent: makeAgent() })
    assert.equal(warnings.filter(message => message.includes('mcp_tool')).length, 2)
    // The owned tool takes no part in the compressed set.
    const cache = JSON.parse(readFileSync(cachePath, 'utf8'))
    assert.deepEqual(Object.keys(cache.summaries), ['read'])
  } finally {
    if (backup === undefined) rmSync(cachePath, { force: true })
    else writeFileSync(cachePath, backup)
  }
})

// 13. A tool whose summary is not computed yet keeps its full description.
check('applySummaries keeps the full description of a tool whose summary is not computed yet', () => {
  const original = {
    name: 'grep',
    description: 'Search the files for a pattern. The second sentence says more about the tool than the first one.',
    parameters: { type: 'object', properties: { pattern: { type: 'string', description: 'The pattern' } } },
  }
  const shadow = makeShadow(original, original.description)
  const shadows = new Map([['grep', shadow]])
  const originals = new Map([['grep', original]])
  const written = applySummaries(shadows, originals, new Map())
  assert.equal(written, 1)
  // The full description, not the truncated first sentence: the mechanical
  // summary is the floor of a summary the model failed to write, not the
  // floor of a summary that does not exist yet.
  assert.equal(shadow.description, original.description)
  assert.notEqual(shadow.description, fallbackSummary(original.description))
  // A summary that does exist wins over the description.
  applySummaries(shadows, originals, new Map([['grep', 'Search the files.']]))
  assert.equal(shadow.description, 'Search the files.')
})

// 14. A new tool keeps its full description until the summaries are computed.
check('a new tool keeps its full description until the summaries are computed, a known tool keeps its summary', async () => {
  const cachePath = fileURLToPath(new URL('../summaries.json', import.meta.url))
  const backup = existsSync(cachePath) ? readFileSync(cachePath) : undefined
  // The names are the test's own: the disk cache of the working bundle holds
  // the summaries of the live tool set, and the test must not depend on it.
  const read = {
    name: 'test_read',
    description: 'Read a file from the disk. The rest of the description is longer than the first sentence.',
    parameters: { type: 'object', properties: { path: { type: 'string', description: 'The file' } } },
  }
  const grep = {
    name: 'test_grep',
    description: 'Search the files for a pattern. The rest of the description is longer than the first sentence.',
    parameters: { type: 'object', properties: { pattern: { type: 'string', description: 'The pattern' } } },
  }
  const late = {
    name: 'test_late',
    description: 'Search the files for a pattern. The rest of the description is longer than the first sentence.',
    parameters: { type: 'object', properties: { pattern: { type: 'string', description: 'The pattern' } } },
  }
  // The tools the agent sees: the new one appears after the first agent.
  const visible = [read]
  // The description every shadow was registered with.
  const registered = new Map()
  const makeAgent = () => {
    const scope = new Map()
    return {
      ctx: {
        tools: {
          register: (tool) => {
            registered.set(tool.name, tool.description)
            scope.set(tool.name, tool)
            return () => scope.delete(tool.name)
          },
        },
      },
    }
  }
  const listeners = new Map()
  const makeContext = (events) => ({
    tools: {
      getAll: () => visible,
      get: (name) => visible.find(tool => tool.name === name),
      register: () => () => {},
    },
    logger: { warn: () => {} },
    systemPrompt: { section: () => undefined, getSectionOrder: () => 0 },
    effect: (fn) => {
      const disposer = fn()
      return typeof disposer === 'function' ? disposer : () => {}
    },
    on: (event, handler) => events.set(event, handler),
    get: (name) => (name === 'agents' ? { list: () => [] } : undefined),
    inject: () => undefined,
  })
  try {
    const ctx = makeContext(listeners)
    apply(ctx)
    const created = listeners.get('agent/created')
    // The first agent: no summary of the tool set is known yet, so the tool
    // keeps its full description until the summaries are computed.
    registered.clear()
    await created({ agent: makeAgent() })
    assert.equal(registered.get('test_read'), read.description)
    // The summary of the tool set is known now.
    visible.push(grep)
    registered.clear()
    await created({ agent: makeAgent() })
    // A tool the last snapshot knows keeps that summary.
    assert.equal(registered.get('test_read'), 'Read a file from the disk.')
    // A tool that appeared after the last recompute has no summary yet: it
    // keeps its full description, so the model knows what it does.
    assert.equal(registered.get('test_grep'), grep.description)

    // A second instance of the plugin: it has no snapshot, but the disk cache
    // holds the summaries of the last computed tool set.
    const other = new Map()
    apply(makeContext(other))
    visible.length = 0
    visible.push(read, late)
    registered.clear()
    await other.get('agent/created')({ agent: makeAgent() })
    // A tool the cache knows keeps its summary.
    assert.equal(registered.get('test_read'), 'Read a file from the disk.')
    // A tool the cache does not know keeps its full description.
    assert.equal(registered.get('test_late'), late.description)
  } finally {
    if (backup === undefined) rmSync(cachePath, { force: true })
    else writeFileSync(cachePath, backup)
  }
})

let failed = 0
for (const { name, run } of checks) {
  try {
    await run()
    process.stdout.write(`ok   ${name}\n`)
  } catch (error) {
    failed += 1
    process.stdout.write(`FAIL ${name}\n     ${error && error.message}\n`)
  }
}
process.stdout.write(`\n${checks.length - failed}/${checks.length} checks passed\n`)
process.exit(failed === 0 ? 0 : 1)
