# @local/tool-context-slim

Compresses the tool schemas an agent sends to the model, without hiding any tool.

## What it does

Every tool keeps its place in the tool list, but its schema shrinks to:

- **one summary line** — written by a model, not a truncation of the first line;
- **the parameter names and types** — no parameter descriptions, no titles, no defaults.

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

Measured on the reference tool set (36 tools): 38 475 characters of schema
(≈9 619 tokens) become 9 726 characters (≈2 432 tokens), about −75 %.
Reproduce it with `node test/measure.mjs <cordis_inspect dump.json>`.

## The compression is not dynamic

The summaries are computed **once per tool-set version**, never per step:

| Trigger | What happens |
|---|---|
| An agent is created and the tool set changed since the last run | The summaries are computed (or read from the disk cache) and the agent gets the compressed schemas from its first prompt. |
| The «Обновить сводки» button on the plugin page | The summaries are recomputed and written into the live agents. |
| A tool was added or removed while agents are live | The live agents keep their old summaries; the plugin page shows a warning until the next recompute. |

Recomputing writes the summaries into the shadow definitions **in place**, so
the identity of a declared tool never changes and a running step cannot fail
with `UNKNOWN_TOOL` — even when the button is pressed in the middle of a turn.
The new schemas apply from the next step.

## Where the summaries come from

1. The tool set is keyed by a SHA-256 digest of every tool's name, description
   and parameter structure (`run_code` and `tool_detail` excluded).
2. The tools are summarized in batches of eight, in parallel, one model request
   per batch, with a 60 s deadline per request.
3. The result is cached in `summaries.json` next to the plugin, keyed by the
   tool-set digest, so a repeated run costs nothing. The file holds the key,
   the summaries, and the sizes before and after.
4. A tool the model did not describe well falls back to a mechanical summary:
   the first sentence of its description, capped at 120 characters.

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
