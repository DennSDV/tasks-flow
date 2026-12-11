#!/usr/bin/env bash
# =============================================================================
# The cohort rollout acceptance of dsh-web:
#
#   Run it once after a host CLI upgrade and a repository install, to keep the
#   two kinds of upgrade accidents - "the SDK is ahead of the host" and "the
#   profile shadow copy is split" - from reaching the use. The checks:
#
#     1. The host version meets the host floor of the family
#        (dsh.engines.dsh, taken from the plugin scaffold);
#     2. All the @deepseek-ai/dsh-* of the root lockfile resolve to the
#        cohort version named by the floor, or to the version pinned by the
#        workspace override of that package (the client-only exceptions that
#        the host does not install are declared in the overrides block of
#        pnpm-workspace.yaml);
#     3. The cohort comparison of the profiles (delegated to the
#        dsh-sdk-upgrade skill script when it is found, with an optional probe
#        of the authentication fence of a running instance);
#     4. An unauthenticated API request must get 401/403 (since alpha.2 the
#        root path is the browser authentication fence; the probe port comes
#        from DSH_WEB_PORT, 3080 by default, and an empty string skips it).
#
#   Usage: bash scripts/rollout-verify.sh [--skip-profiles]
#   The exit code 0 = everything passed. The manual smoke checklist (a real
#   LLM tool call, the market data, the SessionRail interaction) is not in the
#   scope of this script, see the output of profile-cohort-check.sh.
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
SKIP_PROFILES=0
[ "${1:-}" = "--skip-profiles" ] && SKIP_PROFILES=1
# The node -e probes resolve relative specifiers against the cwd.
cd "$ROOT"

say()  { printf '[rollout-verify] %s\n' "$*"; }
fail() { printf '[rollout-verify] FAIL %s\n' "$*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || fail "node not found"
command -v dsh >/dev/null 2>&1 || fail "dsh CLI not on PATH"

FLOOR="$(node -e 'import("./scripts/lib/rollout-verify.mjs").then(m => console.log(m.readDshFloor("scripts/plugin-template/package.json")))' 2>/dev/null || true)"
[ -n "$FLOOR" ] || fail "cannot read the dsh.engines.dsh floor from scripts/plugin-template/package.json"

HOST_VERSION="$(dsh --version)"
say "host dsh --version: ${HOST_VERSION}; floor: ${FLOOR}"
node -e 'import("./scripts/lib/rollout-verify.mjs").then(m => { if (!m.satisfiesFloor(process.argv[1], process.argv[2])) process.exit(1); })' "$HOST_VERSION" "$FLOOR" \
  || fail "host ${HOST_VERSION} does not satisfy the declared floor ${FLOOR} - upgrade the host CLI first"
say "PASS host version satisfies the floor"

VIOLATIONS="$(node -e 'import("./scripts/lib/rollout-verify.mjs").then(m => { const v = m.lockfileCohortViolations(require("node:fs").readFileSync("pnpm-lock.yaml", "utf8"), process.argv[1], m.readWorkspaceOverrides("pnpm-workspace.yaml")); for (const [k, ver] of v) console.error(`${k} @ ${ver}`); process.exit(v.length ? 1 : 0); })' "$FLOOR" 2>&1)" \
  || fail "lockfile cohort drift outside the declared overrides (expected ${FLOOR#>=}):
${VIOLATIONS}"
say "PASS root lockfile resolves the family at ${FLOOR#>=}"

PROFILE_SCRIPT="$HOME/.agents/skills/dsh-sdk-upgrade/scripts/profile-cohort-check.sh"
if [ "$SKIP_PROFILES" -eq 1 ]; then
  say "SKIP profile cohort check (--skip-profiles)"
elif [ -f "$PROFILE_SCRIPT" ]; then
  say "delegating profile cohort check to the dsh-sdk-upgrade skill script"
  DSH_CHECK_PORT="${DSH_WEB_PORT:-}" bash "$PROFILE_SCRIPT" || fail "profile cohort check reported failures - repair or re-point shadow copies before use"
else
  say "WARN profile cohort check script not found at ${PROFILE_SCRIPT}; skipping"
fi

if [ -n "${DSH_WEB_PORT:-}" ]; then
  CODE="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:${DSH_WEB_PORT}/")"
  case "$CODE" in
    401 | 403) say "PASS auth fence on :${DSH_WEB_PORT} (unauthenticated ${CODE})" ;;
    000) say "WARN no reachable instance on :${DSH_WEB_PORT}; fence unverified" ;;
    *) fail "auth fence regression on :${DSH_WEB_PORT}: unauthenticated root returned ${CODE} (must be 401/403)" ;;
  esac
else
  say "SKIP auth fence probe (DSH_WEB_PORT unset)"
fi

say "rollout acceptance OK"
