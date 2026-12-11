# AGENTS.md — dsh-i18n

DSH web GUI plugin dsh-i18n. Package-level rules: only package-specific conventions, no repetition of the global/package-level rules from the root AGENTS.md and packages/AGENTS.md.

## Package essentials

- This package is the centralized family dictionary package: `src/client/ru/<source package short name>.ts` holds one ru dictionary file per source package, and `src/client/ru/index.ts` holds the single "namespace id -> dictionary" mapping; the file name follows the source package name (renaming a namespace does not affect the file name). The host half (src/index.ts) is a deliberate no-op, the browser half only registers family dictionaries, renders no UI and has no settings namespace. The Russian language definition and the official shell dictionaries ship with DSH, so this package must not call `addLanguage('ru')` again or override the official namespace.
- Maintenance contract: after any package's `locales.ts` (or equivalent dictionary file) adds or changes en keys, the corresponding keys must be mirrored in this package's `src/client/ru/` and `pnpm i18n:check` must be run; the gate verifies that the en/ru key sets match, that ru covers the en key set of every ns, and that the placeholder sets match. The list of source packages and this package's mapping are maintained in sync: adding a family plugin package = adding one ru file + one line in index.ts + one entry in the script list (PACKAGES in scripts/i18n-audit.mjs).
- Registration semantics (verified against @deepseek-ai/dsh-client-locale 0.2.3-alpha.2, the type surface and runtime match 0.2.2-rc.3): `register(ns, 'ru', dict)` raises an error for a duplicate (ns, locale) (single owner), so catch per ns, skip the ns that threw and let the rest proceed normally. All disposers are idempotent, and composition release only releases the entries that actually registered successfully. Note that the duplicate detection in rc.2 is "all pairs of one call are checked first and then written": this package passes only one locale per call, so catching per ns is safe; if it is ever changed to register several languages at once, the other languages of the same batch would be dropped along with it.
- Browser bundle purity: for this package only `import type` from @deepseek-ai/*; ru dictionaries are not imported across packages (there are no inter-package dependencies), key set consistency is entirely guaranteed by `pnpm i18n:check`; the package's tests/ performs the internal self-consistency check of the dictionaries (non-empty, values are strings, no CJK, paired placeholders), while cross-package key set alignment is the gate's job and is not repeated inside the package.

## Pre-commit checks

```sh
pnpm --filter @linxin666/dsh-i18n typecheck
pnpm --filter @linxin666/dsh-i18n test
pnpm --filter @linxin666/dsh-i18n build
pnpm i18n:check
```
