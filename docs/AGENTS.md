# AGENTS.md — Documentation Standards

This file defines the documentation structure, writing rules, and localization contract for dsh-web.
pnpm docs:check (scripts/verify-docs.mjs) enforces the mechanically checkable part of this file.

## Documentation layering: one fact, one home

Every fact is written once in its owning layer; the other layers reference it by link instead of repeating it.

| Layer | Responsibility | Not its home |
| --- | --- | --- |
| Root AGENTS.md | Global rules needed in every session (layout/commands/conventions), 1-3 lines each with a link to the owner | Stories, examples, anything restated from an owning layer |
| packages/AGENTS.md | Package-level common rules | Global rules already in the root file |
| Per-package AGENTS.md | Rules specific to that package | Package-level common rules, global rules |
| Per-package README | The package's user contract: features, installation, configuration, security model, known limitations | JSDoc restatements, build internals |
| docs/ long-lived docs | Cross-package processes and conventions: architecture.md (architecture overview), plugins.md (adding a new plugin to the bundle), i18n.md (localization contract), development.md (development workflow), telemetry.md (anonymous telemetry), publish-prep.md (release preparation), multi-agent-resources.md (multi-agent resource discipline) | One-off task records (-> docs/archive/) |
| docs/release-notes/ | Frozen release notes per version (vX.Y.Z.md, English only, adopted directly by the release pipeline) | Unreleased drafts, other timestamped snapshots |
| docs/archive/ | Task handoffs, validation snapshots, one-off records (frozen history) | Descriptions of current behavior |

- **Required README structure**: features (What it does), installation (Install), configuration (Config), known limitations (Known limitations). Packages involving security must have a "Security model" section.
- **Security semantics stay in sync**: a package that touches keys, credentials, remote execution or token revocation (such as `dsh-ssh`, `dsh-remote-bridge`) updates its README and its tests in sync with every change of the security semantics, and the security model description lives in the package README's "Security model" section.
- **docs/ holds long-lived docs only**: task handoffs and one-off validation records always go to docs/archive/; the long-lived docs directory never carries timestamped snapshots.
- **README heading levels**: H1 is the package name, ## is a top-level section, ### is a subsection; parallel installation options use ### and must not use # to break the hierarchy.

## Writing rules

- **Write the current state, not the change history**: avoid "before/now/no longer/renamed to"; change stories belong in a commit / PR / docs/archive/.
- **One physical paragraph per line**: editor soft wrapping, for readable diffs and automated checks.
- **Links must be real**: the target file of a relative link must exist, and anchors (#) must point to real headings; pnpm docs:check enforces this.
- **No decorative expression**: no emoji (forbidden repo-wide), and use bold for emphasis instead of shouting in all caps.
- **Package description matches the README**: the description in package.json and the first paragraph of the README describe the same capability, with no leftover scaffold placeholders (such as "<edit me>").

## Localization contract

- **English is the only in-repo language**: every package keeps exactly one `README.md`, written in English. The retired `README.zh.md` and `README.i18n.yaml` must not come back.
- **No pairing record, no switcher**: there is no bilingual pairing hash to re-record, no language switcher line in a README, and no `pnpm docs:write-pair` step.
- **UI copy**: the `en` dictionary in `src/client/locales.ts` is the key-set source of truth, registered with the untyped single-locale form `ctx.locale.register(ns, 'en', en)`. The typed bilingual form `register(ns, { zh, en })` is gone and must not come back.
- **Language packs**: a pack such as `packages/dsh-i18n` (Russian) registers its own dictionary for the same namespace with `ctx.locale.register(ns, 'ru', dict)`; English is its fallback.
- **Gate**: pnpm i18n:check verifies that every namespace's ru dictionary covers that namespace's en key set, that the `{placeholder}` sets match per key, and that no CJK copy leaks into the client files outside comments (the `i18n-allow: <reason>` marker opts a line or a file out of the scan).
- **Display metadata**: a package ships `locale/en.json` (`meta.title` / `meta.description`) with a matching `./locale/en.json` exports key and `locale` on the `files` allowlist; the file set on disk and the exports keys correspond one to one. The Russian copy of the aggregate family rows lives in `packages/dsh-web-all` under `shell-metadata/<family>/locale/ru.json`.

See docs/i18n.md for the full contract.

## Writing checklist

- Does the same rule appear in several places? (Keep one home, link the rest)
- Is history or a change being narrated? (Rewrite as the current state; history goes to archive)
- Is there a hand-copied list or directory while the source or the generator is the authority?
- Does one paragraph carry several rules? (Split it or demote it to the owning layer)
- Are emoji, machine-translation traces, or placeholders used?
