/**
 * Self-check of the tool-context-slim bundle.
 *
 * Run: `node test/index.test.mjs` — exit code 0 means every check passed.
 * The module under test pulls no DSH package: `apply(ctx)` runs only in the
 * runtime, so the pure functions are enough here.
 */
import assert from 'node:assert/strict'
import {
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
