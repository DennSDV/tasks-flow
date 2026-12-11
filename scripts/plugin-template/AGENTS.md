# AGENTS.md — __NAME__

The DSH web GUI plugin __NAME__. The package-level rules: write only the
conventions specific to this package, and do not repeat the global or the
package-level rules of the root AGENTS.md and of packages/AGENTS.md.

## The points of this package

- <!-- what this package implements and the interface places it is mounted at -->
- <!-- the cross-directory structure conventions (the src/host, src/client, src/core zones) -->

## The checks before the commit

```sh
pnpm --filter @linxin666/dsh-client-ui-__NAME__ typecheck
pnpm --filter @linxin666/dsh-client-ui-__NAME__ test
pnpm --filter @linxin666/dsh-client-ui-__NAME__ build
```
