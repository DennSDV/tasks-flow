# Lint rule set tuned to this repository's style, gate turned blocking

## Problem

`.oxlintrc.json` sets all three of correctness / suspicious / perf to error, but the CI lint step is `pnpm lint || true`: measured on 2026-11-12, 1239 problems spread over 460 files, and no commit was ever blocked, while `docs/development.md` requires running `pnpm lint` before committing. Documentation and gate contradict each other: developers get a pile of warnings they cannot act on, and there is no mechanism to stop new ones.

## Decision

Both halves are done together; neither works alone:

- **Tune the rule set to this repository's style**: turn off the 9 rules that inevitably conflict with the existing style — `eslint/no-await-in-loop` (sequential IO is deliberate), `unicorn/consistent-function-scoping`, `eslint/no-shadow`, `promise/always-return`, `unicorn/no-useless-spread`, `oxc/no-map-spread`, `unicorn/no-array-reverse`, `unicorn/prefer-add-event-listener` (DOM handler assignment), `eslint/no-new` (side-effect construction). Also exclude `docs/archive/` as a frozen snapshot.
- **Zero the backlog, then make the gate blocking**: the remaining 293 findings are treated as "fix the code" (no-unused-vars 131, no-useless-escape 40, no-useless-concat 21, and so on), and only two places keep a line-by-line `oxlint-disable-next-line` with the reason written out (the control-character regex is the whole point of that normalization; the `'</' + 'script>'` split exists so the literal closing tag never appears in the source). Once the backlog is clear, CI loses the `|| true`.

## Alternatives

- **Baseline ratchet (the approach test-standards uses for its baseline)**: it stops the backlog from growing, but leaves all 1239 warnings permanently in every developer's editor and pushes nobody to drive the count down.
- **Fix all 1239 at once**: a large rewrite across 460 files, with a regression surface and effort out of proportion to the gain; when the rule set itself conflicts with the repository's style, changing the code means deferring to the wrong rule.
- **Tune the rules without zeroing the backlog**: the gate still cannot block, and the problem stays exactly as it was.

## Consequences

`pnpm lint` is now a clean and blocking gate, and any newly appearing finding is a regression. The rule set's stance is written in `.oxlintrc.json` and in the CI step comment; any future rule addition must first be run across the whole tree before deciding whether to tighten it. Index guard: before any rule is re-enabled, confirm that it is a defect for this repository rather than a style preference.
