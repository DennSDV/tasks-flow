# Agent Note: Chinese language removed from the project

Status: implemented

## Problem

The project shipped every piece of documentation and every user-facing string in two languages: English and Chinese. A package README was a triplet (`README.md` + `README.zh.md` + `README.i18n.yaml`, the last holding the git blob hash of both sides), every Agent Note was a triplet, and every locale module shipped a `zh` dictionary as the key source with `en` as its mirror.

That contract cost time on every change. Editing one sentence meant editing the Chinese side, re-recording the pairing hashes, and keeping the two sides structurally identical so the mirror check stayed green. The two-language documentation was the single largest recurring maintenance load in the repository, and it bought nothing for the people actually maintaining the code: the source, the review comments, the issues and the commit messages were English either way.

## Decision

The project keeps one language. Chinese is removed from the repository, and English is the only in-repo language.

The concrete shape of that decision:

- **One README per package.** `README.md` (English) is the only README a package ships. `README.zh.md` and `README.i18n.yaml` are deleted and must not come back. There is no pairing record, no language switcher line, and no `pnpm docs:write-pair` step; `scripts/verify-docs.mjs` now checks that a package has one README and that the two retired files are still absent.
- **One dictionary per namespace.** The `en` dictionary in a package's `src/client/locales.ts` is the key-set source of truth. The `zh` dictionary is gone. The typed bilingual registration `ctx.locale.register(ns, { zh, en })` is gone with it; every package now registers through the untyped single-locale form `ctx.locale.register(ns, 'en', en)`.
- **The `i18n-allow:` escape hatch stays.** `scripts/i18n-audit.mjs` still scans client files for CJK outside comments, so a deliberate CJK literal (a regex matching a Chinese word the user typed, for example) can still opt out with a per-line or per-file `i18n-allow:` marker. The scanner is now the only place that knows what CJK looks like in client copy.
- **Russian stays where it was.** The third language is still carried centrally by `packages/dsh-i18n`, with English as its fallback. That package's contract is unchanged except that it now mirrors the English key set instead of the Chinese one.
- **Display metadata is English-only.** A package ships `locale/en.json` with its `./locale/en.json` exports key and `locale` on the `files` allowlist; `locale/zh.json` is deleted. The aggregate family rows keep their Russian copy in `packages/dsh-web-all` under `shell-metadata/<family>/locale/ru.json`; `scripts/aggregate.mjs` writes `en` and `ru` only.
- **Chinese prose becomes English prose.** Documentation, code comments, config copy, release notes, archived task handovers and Agent Notes are written in English. The release notes lose their folded English block: the English view becomes the whole document, because a file that states the same notes twice is worse than either language alone.

The satellite repositories (`dsh-skins`, `dsh-pet`, `dsh-community-plugins`, `dsh-presets`) are separate git repositories mounted as submodules. Their content belongs to them, so this change does not touch it: they still ship their own `locale/zh.json` and their own Chinese READMEs, and the gitlinks here are unchanged. `packages/dsh-i18n`'s `pet` dictionary keeps its Chinese-derived keys for the same reason — the keys mirror the pet package's own dictionary in the satellite repository.

## Alternatives considered

Keeping the bilingual contract and only translating the prose was rejected: it is the status quo, and it is exactly the cost the task set out to remove. The pairing hash record, the structural mirror check and the switcher lines are the mechanism that produces the recurring maintenance load.

Making Russian the in-repo language was considered and rejected. Russian is a real language the user base reads, so it is kept — but it is already carried by a dedicated central package (`dsh-i18n`) rather than duplicated per package, which is the shape that costs nothing to maintain. Promoting it to the in-repo language would mean duplicating it into every package's `locales.ts` and every README, recreating the exact load being removed.

Retiring the release notes' historical Chinese text was rejected. A release note records what a release said; the English view of every note already exists and is a faithful translation, so the Chinese default view is redundant once the folded English block becomes the document. Deleting the notes instead would lose the release history.

Translating the Chinese text into a third in-repo language was rejected as a non-starter: it would add a third copy to keep in sync rather than remove one.

## Consequences

The repository's Chinese footprint is gone: the 662 `*.zh.md` files, the 603 `*.i18n.yaml` sidecars and the 37 `locale/zh.json` metadata files are deleted, and the prose that remains is English.

Every gate that policed the bilingual contract is rewritten rather than deleted, because the property each one protected is still worth protecting: `scripts/verify-docs.mjs` now fails on a resurrected `README.zh.md` and `scripts/i18n-audit.mjs` treats the English dictionary as the key source. `scripts/plugin-display-metadata.test.mjs` and `scripts/aggregate.test.mjs` lost the Chinese-specific assertions and keep the ones that hold for the single-language contract.

The cost is real and worth naming: a Chinese-reading contributor now reads the documentation in English, and the satellite packages still offer Chinese UI copy that this repository's own packages no longer match. A future change that wants the Chinese channel back has to reintroduce the dictionaries, the pairing record and the gates together — which is the right shape for it, because a language that costs a release's worth of maintenance per change has to be asked for explicitly.
