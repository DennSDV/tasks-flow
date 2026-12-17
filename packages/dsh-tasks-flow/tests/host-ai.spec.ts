import { describe, expect, it, vi } from 'vitest'
import type { GenerateOptions, LlmRuntime, StreamChunk } from '@deepseek-ai/dsh-llm'
import {
  draftFromReply,
  extractTaskParseReply,
  parseTaskDraft,
  splitModelRoute,
  TaskParseError,
} from '../src/host-ai.ts'

/**
 * An llm service in the shape the board dispatches through.
 *
 * Production reaches the adapter via the registration-bound
 * `prepareCall(config).stream(request)` handle (see src/host/llm-dispatch.ts),
 * so the double offers that pair and records the merged request in `calls`. A
 * double that only stubbed the public `stream` would hide a regression onto
 * the mutable public method.
 */
function fakeLlm(chunks: readonly string[], calls: GenerateOptions[] = []): LlmRuntime {
  const text = (): AsyncIterable<StreamChunk> => (async function * () {
    for (const piece of chunks) yield { type: 'text-delta', index: 0, text: piece }
  })()
  return {
    prepareCall: async (config: GenerateOptions) => ({
      config,
      stream: (request: GenerateOptions) => {
        // What the adapter would see: the resolved config with the assembled
        // request layered over it.
        calls.push({ ...config, ...request })
        return text()
      },
    }),
  } as unknown as LlmRuntime
}

/** An llm service that only settles when the caller aborts. */
function stallingLlm(): LlmRuntime {
  return {
    prepareCall: async (config: GenerateOptions) => ({
      config,
      stream: (request: GenerateOptions): AsyncIterable<StreamChunk> => (async function * () {
        await new Promise((_resolve, reject) => {
          request.signal?.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true })
        })
        yield { type: 'text-delta', index: 0, text: 'never' }
      })(),
    }),
  } as unknown as LlmRuntime
}

describe('task parse route model routing', () => {
  it('splits the qualified route the model picker produces', () => {
    expect(splitModelRoute('deepseek/deepseek-chat')).toEqual({ provider: 'deepseek', model: 'deepseek-chat' })
    // The model id itself may contain slashes; only the first one splits.
    expect(splitModelRoute('vendor/family/model')).toEqual({ provider: 'vendor', model: 'family/model' })
  })

  it('rejects routes that cannot identify a provider', () => {
    expect(splitModelRoute(undefined)).toBeUndefined()
    expect(splitModelRoute('   ')).toBeUndefined()
    expect(splitModelRoute('deepseek-chat')).toBeUndefined()
    expect(splitModelRoute('/deepseek-chat')).toBeUndefined()
    expect(splitModelRoute('deepseek/')).toBeUndefined()
  })
})

describe('task parse reply extraction', () => {
  it('reads a JSON object out of fences and surrounding prose', () => {
    const reply = 'Sure!\n```json\n{"title":"Buy milk","description":"Two litres","prompt":"Go to the shop"}\n```\nHope that helps.'
    expect(extractTaskParseReply(reply)).toEqual({ title: 'Buy milk', description: 'Two litres', prompt: 'Go to the shop' })
  })

  it('returns undefined for replies without a usable object', () => {
    expect(extractTaskParseReply('I cannot help with that')).toBeUndefined()
    expect(extractTaskParseReply('{not json}')).toBeUndefined()
    expect(extractTaskParseReply('{"title":"","description":"","prompt":""}')).toBeUndefined()
  })

  it('falls back to the pasted text instead of losing it', () => {
    const source = 'Meeting notes: send the quote to Zhang Gong before next Wednesday\nthe attachment is in his email'
    const draft = draftFromReply('sorry, I cannot parse that', source)
    expect(draft.title).toBe('Meeting notes: send the quote to Zhang Gong before next Wednesday')
    expect(draft.prompt).toBe(source)
    expect(draft.description).toBe('')
  })

  it('keeps a model title and prompt when it supplies them', () => {
    const draft = draftFromReply('{"title":"Send the quote","prompt":"Email the quote to Zhang"}', 'raw text')
    expect(draft.title).toBe('Send the quote')
    expect(draft.prompt).toBe('Email the quote to Zhang')
  })

  it('user pasting a note that asks a question gets a research card and its expected result', () => {
    // Given a model reply that names the kind of card the note asks for
    const reply = '{"title":"Why is the cache cold","description":"The note","prompt":"Read the code","type":"research","expectedResult":"the answer names the file"}'

    // When the draft is built from that reply
    const draft = draftFromReply(reply, 'why is the cache cold?')

    // Then the kind and the expected result travel with the draft
    expect(draft.type).toBe('research')
    expect(draft.expectedResult).toBe('the answer names the file')
  })

  it('user pasting a note that asks for a try-out gets an experiment card', () => {
    // Given a model reply that names the experiment kind
    const reply = '{"title":"What if the key were the route","description":"","prompt":"Try it","type":"experiment"}'

    // When the draft is built from that reply
    const draft = draftFromReply(reply, 'what if the key were the route?')

    // Then the draft carries that kind
    expect(draft.type).toBe('experiment')
  })

  it('user pasting a note about a change gets a feature card', () => {
    // Given a model reply that names the feature kind
    const reply = '{"title":"Add the retry button","description":"","prompt":"Build it","type":"feature"}'

    // When the draft is built from that reply
    const draft = draftFromReply(reply, 'add the retry button')

    // Then the draft carries that kind
    expect(draft.type).toBe('feature')
  })

  it('user pasting a note the model names no kind for keeps the kind the operator picked', () => {
    // Given a model reply that names no kind at all
    const reply = '{"title":"Add the retry button","description":"","prompt":"Build it"}'

    // When the draft is built from that reply
    const draft = draftFromReply(reply, 'add the retry button')

    // Then the draft carries no kind: the form keeps what the operator chose
    expect(draft.type).toBeUndefined()
    expect('type' in draft).toBe(false)
  })

  it('user pasting a note the model names an unknown kind for gets no kind', () => {
    // Given a model reply that names a kind this board does not know
    const reply = '{"title":"Add the retry button","description":"","prompt":"Build it","type":"epic"}'

    // When the draft is built from that reply
    const draft = draftFromReply(reply, 'add the retry button')

    // Then the name is dropped: a kind this build does not know is no kind
    expect(draft.type).toBeUndefined()
  })
})

describe('task parse through the llm service', () => {
  it('sends one user message on the selected route and returns the draft', async () => {
    const calls: GenerateOptions[] = []
    const llm = fakeLlm(['{"title":"Ship the release","description":"Cut 0.3.22","prompt":"Tag and publish"}'], calls)
    const draft = await parseTaskDraft(llm, { text: 'ship the release', model: 'deepseek/deepseek-chat' })
    expect(draft).toEqual({ title: 'Ship the release', description: 'Cut 0.3.22', prompt: 'Tag and publish' })
    expect(calls).toHaveLength(1)
    expect(calls[0]!.provider).toBe('deepseek')
    expect(calls[0]!.model).toBe('deepseek-chat')
    expect(calls[0]!.system).toContain('JSON')
    expect(calls[0]!.messages).toHaveLength(1)
    expect(calls[0]!.messages[0]!.content).toEqual([{ type: 'text', text: 'ship the release' }])
  })

  it('user pasting text still gets a draft when a provider plugin replaced the public llm stream', async () => {
    // Given: a provider plugin that replaced the public single-argument
    // stream() with its llm/stream listener signature (the shape that raised
    // "next(...) is not a function or its return value is not async iterable").
    const calls: GenerateOptions[] = []
    const runtime = fakeLlm(['{"title":"Ship it","description":"","prompt":"ship"}'], calls) as unknown as {
      stream: () => never
    }
    runtime.stream = () => { throw new TypeError('next(...) is not a function or its return value is not async iterable') }
    // When: the paste is parsed against that runtime
    const draft = await parseTaskDraft(runtime as unknown as LlmRuntime, { text: 'ship it', model: 'deepseek/deepseek-chat' })
    // Then: the parse still succeeds and the request went to the prepared path.
    expect(draft.title).toBe('Ship it')
    expect(calls).toHaveLength(1)
    expect(calls[0]!.provider).toBe('deepseek')
  })

  it('user on a runtime that exposes no prepareCall still gets a draft from the public stream', async () => {
    // Given: a runtime that only offers the historical public stream(options)
    const calls: GenerateOptions[] = []
    const llm = {
      stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
        calls.push(options)
        return (async function * () {
          yield { type: 'text-delta', index: 0, text: '{"title":"Old","description":"","prompt":"old"}' }
        })()
      },
    } as unknown as LlmRuntime
    // When: the paste is parsed
    const draft = await parseTaskDraft(llm, { text: 'old note', model: 'deepseek/deepseek-chat' })
    // Then: an older or proxied service keeps working.
    expect(draft.title).toBe('Old')
    expect(calls).toHaveLength(1)
  })

  it('fails with no-model when no route was selected', async () => {
    await expect(parseTaskDraft(fakeLlm([]), { text: 'hello' })).rejects.toMatchObject({ code: 'no-model' })
  })

  it('reports an adapter failure as a model error', async () => {
    const llm = { prepareCall: async () => { throw new Error('NO_ADAPTER') } } as unknown as LlmRuntime
    const failure = await parseTaskDraft(llm, { text: 'hello', model: 'p/m' }).catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(TaskParseError)
    expect((failure as TaskParseError).code).toBe('model-error')
    expect((failure as TaskParseError).message).toContain('NO_ADAPTER')
  })

  it('gives up on a model that never answers', async () => {
    vi.useFakeTimers()
    try {
      const pending = parseTaskDraft(stallingLlm(), { text: 'hello', model: 'p/m' })
      const rejected = expect(pending).rejects.toMatchObject({ code: 'timeout' })
      await vi.advanceTimersByTimeAsync(45_000)
      await rejected
    } finally {
      vi.useRealTimers()
    }
  })

  it('refuses to parse an empty paste', async () => {
    await expect(parseTaskDraft(fakeLlm(['{}']), { text: '   ', model: 'p/m' })).rejects.toMatchObject({ code: 'parse-failed' })
  })

  it('operator sees a failed parse when the model answer cannot be read instead of an echo', async () => {
    // Given a model that answers in prose with no JSON object at all
    const llm = fakeLlm(['Sorry, I cannot help with that.'])

    // When the board parses a note
    const failure = await parseTaskDraft(llm, { text: 'the note', model: 'p/m' }).catch((error: unknown) => error)

    // Then the parse fails with a typed reason: the operator's own words are
    // never handed back dressed up as the model's report
    expect(failure).toBeInstanceOf(TaskParseError)
    expect((failure as TaskParseError).code).toBe('parse-failed')
  })
})

describe('task parse structured analysis', () => {
  const analysisReply = JSON.stringify({
    title: 'Rework the export',
    description: 'The note',
    prompt: 'Do the rework',
    type: 'feature',
    expectedResult: 'the export streams',
    analysis: {
      skills: ['dsh-web-agent-coding', 'not-in-roster'],
      tools: ['read', 'grep'],
      feature: { title: 'Export rework', reason: 'several deliverables' },
      context: ['the export loads everything into memory'],
      constraints: ['keep the v1 format'],
      dependencies: ['the storage refactor'],
      risks: ['large ledgers time out'],
      unknowns: ['the target memory budget'],
      suggestions: ['stream the payload'],
      definitionOfDone: ['a 10k-card ledger exports under 5s'],
    },
  })

  it('operator parsing a note gets the normalized analysis beside the draft fields', () => {
    // Given a model reply carrying the three fields and a full analysis
    // When the board builds the draft from it
    const draft = draftFromReply(analysisReply, 'the note')

    // Then the fields survive and the analysis rides beside them
    expect(draft.title).toBe('Rework the export')
    expect(draft.analysis).toEqual({
      // Without a roster the names survive: the Host filters only against
      // the roster it actually passed to the model.
      skills: ['dsh-web-agent-coding', 'not-in-roster'],
      tools: ['read', 'grep'],
      feature: { title: 'Export rework', reason: 'several deliverables' },
      context: ['the export loads everything into memory'],
      constraints: ['keep the v1 format'],
      dependencies: ['the storage refactor'],
      risks: ['large ledgers time out'],
      unknowns: ['the target memory budget'],
      suggestions: ['stream the payload'],
      definitionOfDone: ['a 10k-card ledger exports under 5s'],
    })
  })

  it('operator parsing with a skill roster gets only served skills suggested', () => {
    // Given a reply naming a served skill and an invented one
    // When the board builds the draft against the roster it passed the model
    const draft = draftFromReply(analysisReply, 'the note', {
      skills: [{ name: 'dsh-web-agent-coding', description: 'coding workflow', modelInvocable: true }],
    })

    // Then only the served skill survives
    expect(draft.analysis?.skills).toEqual(['dsh-web-agent-coding'])
  })

  it('operator parsing a malformed analysis keeps the three fields', () => {
    // Given a reply whose analysis is not an object
    const reply = '{"title":"T","description":"D","prompt":"P","analysis":"not an object"}'

    // When the board builds the draft from it
    const draft = draftFromReply(reply, 'source')

    // Then the fields survive and no analysis is carried
    expect(draft).toEqual({ title: 'T', description: 'D', prompt: 'P' })
    expect('analysis' in draft).toBe(false)
  })

  it('operator parsing an analysis with nothing usable gets no analysis field', () => {
    // Given a reply whose analysis holds only blanks and a titleless feature
    const reply = '{"title":"T","description":"D","prompt":"P","analysis":{"skills":[],"context":["  "],"feature":{"title":""}}}'

    // When the board builds the draft from it
    const draft = draftFromReply(reply, 'source')

    // Then the empty analysis is omitted, not carried empty
    expect('analysis' in draft).toBe(false)
  })

  it('operator parsing with rosters gets them in the user message before the note', async () => {
    // Given a deployment serving one skill and two tools
    const calls: GenerateOptions[] = []
    const llm = fakeLlm(['{"title":"T","description":"D","prompt":"P"}'], calls)

    // When the board parses a note with those rosters
    await parseTaskDraft(llm, { text: 'the note', model: 'p/m' }, undefined, {
      skills: [{ name: 'card-skills', description: 'the skill picker', modelInvocable: true }],
      tools: ['read', 'grep'],
    })

    // Then the rosters travel before the note and the rules stay in the system prompt
    const message = calls[0]!.messages[0]!.content[0]!
    expect(message.type).toBe('text')
    const text = (message as { type: 'text'; text: string }).text
    expect(text).toContain('AVAILABLE SKILLS:\n- card-skills: the skill picker')
    expect(text).toContain('AVAILABLE TOOLS:\n- read\n- grep')
    expect(text.endsWith('NOTE:\nthe note')).toBe(true)
    expect(calls[0]!.system).toContain('analysis')
  })

  it('operator parsing without rosters gets the bare note', async () => {
    // Given a deployment with no skill roster, no tool roster, and a root form
    // that names no surrounding cards
    const calls: GenerateOptions[] = []
    const llm = fakeLlm(['{"title":"T","description":"D","prompt":"P"}'], calls)

    // When the board parses a note
    await parseTaskDraft(llm, { text: 'the note', model: 'p/m' }, undefined, { skills: [], tools: [] })

    // Then the user message is the bare note, byte-identical to the pre-analysis request
    expect(calls[0]!.messages[0]!.content).toEqual([{ type: 'text', text: 'the note' }])
  })

  it('operator parsing a task under a feature gets the card context before the note', async () => {
    // Given a form creating a task under a feature, with the rosters empty
    const calls: GenerateOptions[] = []
    const llm = fakeLlm(['{"title":"T","description":"D","prompt":"P"}'], calls)

    // When the board parses a note with that shape
    await parseTaskDraft(
      llm,
      { text: 'the note', model: 'p/m', context: { type: 'task', parent: { type: 'feature', title: 'Export rework' } } },
      undefined,
      { skills: [], tools: [] },
    )

    // Then the context travels before the note and the rules stay in the system prompt
    const text = (calls[0]!.messages[0]!.content[0] as { type: 'text'; text: string }).text
    expect(text).toContain('CARD CONTEXT:')
    expect(text).toContain('- the card being created is a TASK')
    expect(text).toContain('- it nests under the FEATURE "Export rework"')
    expect(text.endsWith('NOTE:\nthe note')).toBe(true)
    expect(calls[0]!.system).toContain('CARD CONTEXT')
  })

  it('operator parsing a copy gets the source card named in the context', async () => {
    // Given a form duplicating a research card, plus a skill roster as well
    const calls: GenerateOptions[] = []
    const llm = fakeLlm(['{"title":"T","description":"D","prompt":"P"}'], calls)

    // When the board parses a note with that shape and rosters
    await parseTaskDraft(
      llm,
      { text: 'the note', model: 'p/m', context: { type: 'research', source: { type: 'research', title: 'Study the parser' } } },
      undefined,
      { skills: [{ name: 'card-skills', description: 'the skill picker', modelInvocable: true }], tools: ['read'] },
    )

    // Then the context comes first, and the rosters follow it before the note
    const text = (calls[0]!.messages[0]!.content[0] as { type: 'text'; text: string }).text
    expect(text.indexOf('CARD CONTEXT:')).toBeLessThan(text.indexOf('AVAILABLE SKILLS:'))
    expect(text).toContain('- it duplicates the RESEARCH "Study the parser"')
    expect(text.endsWith('NOTE:\nthe note')).toBe(true)
  })
})

describe('task parse bilingual answer', () => {
  it('operator parsing a note gets the model asked for the wording of the note and for the English wording', async () => {
    // Given a deployment with no roster
    const calls: GenerateOptions[] = []
    const llm = fakeLlm(['{"title":"T","description":"D","prompt":"P"}'], calls)

    // When the board parses a note for a user who reads Russian
    await parseTaskDraft(llm, { text: 'the note', model: 'p/m', language: 'ru' }, undefined, { skills: [], tools: [] })

    // Then the prompt names the language of the interface as a fallback and asks for both wordings
    const text = (calls[0]!.messages[0]!.content[0] as { type: 'text'; text: string }).text
    expect(text).toContain('INTERFACE LANGUAGE:')
    expect(text).toContain('Russian')
    expect(calls[0]!.system).toContain('"english"')
  })

  it('operator parsing a note gets the model asked to answer in the language of the note', async () => {
    // Given a deployment with no roster
    const calls: GenerateOptions[] = []
    const llm = fakeLlm(['{"title":"T","description":"D","prompt":"P"}'], calls)

    // When the board parses a note
    await parseTaskDraft(llm, { text: 'the note', model: 'p/m', language: 'ru' }, undefined, { skills: [], tools: [] })

    // Then the system prompt says the wording follows the note, not the interface
    expect(calls[0]!.system).toContain('the language of the note')
    expect(calls[0]!.system).toContain('"language"')
  })

  it('operator parsing a reply that carries both wordings keeps them apart', () => {
    // Given a reply with the wording of the note and the English wording
    const reply = JSON.stringify({
      title: 'Переработать выгрузку',
      description: 'Выгрузка грузит всё в память.',
      prompt: 'Переработать выгрузку.',
      english: {
        title: 'Rework the export',
        description: 'The export loads everything into memory.',
        prompt: 'Rework the export.',
        expectedResult: 'the export streams',
      },
    })

    // When the board builds the draft from it
    const draft = draftFromReply(reply, 'the note')

    // Then the English wording rides beside the wording of the note
    expect(draft.title).toBe('Переработать выгрузку')
    expect(draft.english?.title).toBe('Rework the export')
    expect(draft.english?.description).toBe('The export loads everything into memory.')
    expect(draft.english?.expectedResult).toBe('the export streams')
  })

  it('operator parsing a reply that names its language gets that code in the draft', () => {
    // Given a reply that names the language it wrote in
    const reply = '{"title":"T","description":"D","prompt":"P","language":"ru"}'

    // When the board builds the draft from it
    const draft = draftFromReply(reply, 'the note')

    // Then the draft carries that code
    expect(draft.language).toBe('ru')
  })

  it('operator parsing a reply with an unusable language gets a draft without one', () => {
    // Given a reply whose language is not a code
    const reply = '{"title":"T","description":"D","prompt":"P","language":"not a language"}'

    // When the board builds the draft from it
    const draft = draftFromReply(reply, 'the note')

    // Then the draft carries no language at all
    expect(draft.language).toBeUndefined()
  })

  it('operator parsing a reply with a malformed English object keeps the wording of the note', () => {
    // Given a reply whose English wording is not an object
    const reply = '{"title":"T","description":"D","prompt":"P","english":"not an object"}'

    // When the board builds the draft from it
    const draft = draftFromReply(reply, 'the note')

    // Then the wording of the note stands alone
    expect(draft.title).toBe('T')
    expect(draft.english).toBeUndefined()
  })
})
