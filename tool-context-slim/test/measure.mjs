/**
 * Measure the compression on a `cordis_inspect` dump of the tool set.
 *
 * Usage: node test/measure.mjs <dump.json> [summaries.json]
 *
 * The dump is the raw `data.tools[]` array of the host provider `Tool`,
 * method `listTools`. The result is the before/after character count and
 * the token estimate of the compressed schema.
 */
import fs from 'node:fs';
import { makeShadow, slimParameters, fallbackSummary } from '../index.js';

const dump = process.argv[2];
const cacheFile = process.argv[3] ?? new URL('../summaries.json', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
if (!dump) {
  console.error('usage: node test/measure.mjs <dump.json> [summaries.json]');
  process.exit(2);
}

const full = JSON.parse(fs.readFileSync(dump, 'utf8')).data.tools;
const summaries = fs.existsSync(cacheFile) ? JSON.parse(fs.readFileSync(cacheFile, 'utf8')).summaries : {};

/** The characters one tool contributes to the schema the model sees. */
const chars = (tool) => JSON.stringify({
  name: tool.name,
  description: tool.description ?? '',
  parameters: tool.parameters ?? {},
}).length;

const shadows = full.map((tool) => makeShadow(tool, summaries[tool.name] ?? fallbackSummary(tool.description)));
const toolDetail = {
  name: 'tool_detail',
  description: 'Read the full description and parameter schema of one tool whose schema this session shows in a compressed form.',
  parameters: {
    type: 'object',
    properties: { name: { type: 'string', description: 'The exact name of the tool, for example "read".' } },
    required: ['name'],
  },
};

const before = full.reduce((sum, tool) => sum + chars(tool), 0);
const after = shadows.reduce((sum, tool) => sum + chars(tool), 0) + chars(toolDetail);
const missing = full.map((tool) => tool.name).filter((name) => !summaries[name]);
const summaryChars = shadows.reduce((sum, tool) => sum + tool.description.length, 0);

console.log(`tools            ${full.length} (+tool_detail)`);
console.log(`before           ${before} chars (~${Math.round(before / 4)} tokens)`);
console.log(`after            ${after} chars (~${Math.round(after / 4)} tokens)`);
console.log(`saved            ${before - after} chars (${Math.round((1 - after / before) * 100)} %)`);
console.log(`summary chars    ${summaryChars} total, ${Math.round(summaryChars / shadows.length)} per tool`);
console.log(`without summary  ${missing.length ? missing.join(', ') : 'none'}`);

// The parameters alone, to show where the remaining weight sits.
const paramChars = shadows.reduce((sum, tool) => sum + chars({ name: '', description: '', parameters: tool.parameters }), 0);
console.log(`parameter chars  ${paramChars}`);
