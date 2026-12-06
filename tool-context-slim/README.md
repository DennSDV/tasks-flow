# @local/tool-context-slim

Compresses the tool schemas an agent sends to the model, without hiding any tool.

## What it does

Every tool keeps its place in the tool list, but its schema shrinks to:

- **one summary line** — written by a model, not a truncation of the first line;
- **the parameter names and types** — no parameter descriptions, no titles, no defaults.

The parameter names and types reach into the nested objects, so the model sees
the keys it has to fill:

```json
{
  "type": "object",
  "properties": {
    "todos": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "content": { "type": "string" },
          "status": { "type": "string", "enum": ["pending", "in_progress", "completed"] }
        },
        "required": ["content", "status"]
      }
    }
  },
  "required": ["todos"]
}
```

A nested object keeps its own property names, their types, and the names of
its required properties. The nesting is followed four levels deep — deeper
objects keep their type and nothing else. A closed object
(`additionalProperties: false`) keeps that marker; an open one says nothing
the type does not already say. The `enum`, `const` and `oneOf` constraints of
every level are kept as well, and an `anyOf` union is kept like a `oneOf`
one: a branch of a union that is an object keeps its own keys. A branch is an
alternative of the node it sits in, so it is followed at the same depth.

The full specification of a tool stays reachable: the model calls the extra
`tool_detail` tool with a tool name and receives that tool's complete
description and complete parameter schema.

## What the model is told

The plugin adds one section to the system prompt, next to the tool SDK section:

> Tool descriptions in this session are compressed: every tool shows one summary
> line and only its parameter names and types, not its full specification. You
> may call a tool from memory when you already know how it takes its arguments.
> If you do not know how to call a tool, or you are unsure about its parameters,
> call `tool_detail` with the tool name first to get its full description and
> parameter schema, then call the tool with those arguments.

So the model knows the schemas it sees are abbreviated, may still call a
familiar tool from memory, and is told exactly when to pay for a `tool_detail`
call.

Measured on the reference tool set (43 tools, `test/fixtures/reference-tools.json`):
53 193 characters of schema (≈13 298 tokens) become about 14 300 characters
(≈3 570 tokens), about −73 %. Reproduce it with
`node test/measure.mjs test/fixtures/reference-tools.json`. The summary lines
are written by a model, so the last digits move a little between recomputes.

## The compression is not dynamic

The summaries are computed **once per tool-set version**, never per step:

| Trigger | What happens |
|---|---|
| An agent is created and the tool set changed since the last run | The summaries are computed (or read from the disk cache) and the agent gets the compressed schemas from its first prompt. |
| The «Обновить сводки» button on the plugin page | The summaries are recomputed and written into the live agents. |
| A tool was added or removed while agents are live | The live agents keep their old summaries; the plugin page shows a warning until the next recompute. |
| A tool appeared and has no summary yet | The tool keeps its **full description** until the summaries are recomputed. A truncated first sentence would tell the model less about the new tool than its description does, and the cost is one description — not the whole set. |

Recomputing writes the summaries into the shadow definitions **in place**, so
the identity of a declared tool never changes and a running step cannot fail
with `UNKNOWN_TOOL` — even when the button is pressed in the middle of a turn.
The new schemas apply from the next step.

The summaries the plugin already knows — the ones of the last computation and
the ones in the cache on disk — are used right away, so a new tool is the only
one that waits for its summary.

## Where the summaries come from

1. The tool set is keyed by a SHA-256 digest of every tool's name, description
   and parameter structure (`run_code` and `tool_detail` excluded).
2. The tools are summarized in batches of eight, in parallel, one model request
   per batch, with a 60 s deadline per request.
3. The result is cached in `summaries.json` next to the plugin, keyed by the
   tool-set digest, so a repeated run costs nothing. The file holds the key,
   the summaries, and the sizes before and after.
4. A tool the model did not describe well falls back to a mechanical summary:
   the first sentence of its description, capped at 120 characters. That is the
   floor of a summary the model failed to write. A tool that has no summary at
   all — a tool that appeared after the last recompute — keeps its full
   description instead, until the summaries are computed for the tool set it
   belongs to.

## The tools of the agent's own scope

A tool that the agent's own scope registers itself — an MCP tool of an
agent-scoped server, for example — keeps its **full schema**. The plugin
cannot put a shadow of it under the same name, so it leaves the definition
alone, says so in the log once per tool and agent, and leaves the tool out of
the summaries and out of the tool-set digest. Every other tool of that set is
compressed as usual.

A tool of an outer scope is inherited like any other tool and is compressed
like any other tool: the agent's own shadow takes precedence over the
inherited definition.

## Files

| File | Purpose |
|---|---|
| `package.json` | The bundle manifest: the exports, the shipped file list, the DSH engine and client settings. |
| `cordis.patch.yml` | The bundle patch: the id and the name the bundle is registered under. |
| `index.js` | The Host half: the shadows, the summaries, `tool_detail`, the prompt notice, the HTTP routes. |
| `client.js` | The browser half: the configuration section on the bundle's page and the «Обновить сводки» button. |
| `locale/{en,ru}.json` | The display text of the bundle. |
| `icon.svg` | The artwork of the bundle. |
| `test/index.test.mjs` | The self-check of the pure functions. |
| `test/measure.mjs` | The before/after measurement on a `cordis_inspect` dump. |
| `test/fixtures/reference-tools.json` | The reference tool set the measurement numbers come from. |

These files are the whole bundle — the plugin is used as is, there is no build
step.

## Verify

```
node test/index.test.mjs
```

The summary cache lives in `summaries.json` next to the plugin. It is generated
at runtime, keyed by the tool-set digest, and is not part of the shipped
files — delete it at any time, the plugin recomputes it on the next agent
load.

## Settings page

The section on the bundle's own page (Plugins → Installed → `@local/tool-context-slim`)
shows the number of tools, the size of the schemas before and after the
compression, the saved characters and percentage, the time of the last
recompute, and the warning that the tool set has changed.
The button calls `POST /dsh-tool-context-slim/refresh`; the numbers come from
`GET /dsh-tool-context-slim/status`. Both routes require the owner principal.

## License

MIT — see [LICENSE](LICENSE).
