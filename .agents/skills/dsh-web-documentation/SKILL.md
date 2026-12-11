---
name: dsh-web-documentation
description: Use when adding or editing dsh-web README files, docs, AGENTS.md instructions, user-facing configuration text, or other documentation files.
whenToUse: A dsh-web task changes documentation, instructions, README content, configuration guidance, or public behavior that must be documented.
user-invocable: true
---

# Documenting dsh-web

Documentation describes current behavior and is part of the shipped interface. Read [docs/AGENTS.md](../../../docs/AGENTS.md) before writing; it is the source of truth for document placement and structure.

## Keep ownership clear

- Put repository-wide rules in [AGENTS.md](../../../AGENTS.md), package-wide rules in [packages/AGENTS.md](../../../packages/AGENTS.md), package-specific behavior in the owning README, and enduring cross-package process in `docs/`.
- Keep one fact in its owning document and link to it elsewhere. Put temporary handoffs and validation snapshots in `docs/archive/`, not long-lived documentation.
- Describe behavior, prerequisites, configuration, failure modes, limitations, and security consequences that users or maintainers need. Do not preserve a change narrative in current-state documents.

## Keep one language

Every README ships as a single English `README.md`. The retired `README.zh.md` and `README.i18n.yaml` must not come back: there is no pairing step, no sidecar, and no language-switcher line. An in-scope README change is one file, and the repository gate checks it:

```sh
pnpm docs:check
```

## Verify the written result

Use real paths and commands, keep paragraphs on one physical line, avoid emoji, and verify all Markdown links. When visible UI text changes, exercise the corresponding behavior or state why no runnable surface exists.
