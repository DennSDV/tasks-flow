#!/usr/bin/env bash
# =============================================================================
# The smoke orchestration of the mount of the dsh-web aggregate package
# (CI + local):
#
#   1. `pnpm pack` produces the tarball of the aggregate package (the
#      workspace:* dependencies are rewritten by pnpm into the real version
#      numbers, the same as in the published artifacts);
#   2. The official CLI really mounts the tarball into a brand new scratch
#      profile (`dsh plugin --profile web add file:<tarball>`, the same path
#      as the install path of a user);
#   3. A real `dsh web` starts (keyless, --port 0 takes the port assigned by
#      the OS);
#   4. The tests/e2e headless rendering lane runs (Playwright Chromium): it
#      starts anchored on the official frame of the host, asserts that
#      better-sidebar (not built in) and archive-manager (excluded) are both
#      absent, and that there is no crash marker (the alpha branch does not
#      build in any right panel plugin; archive-manager is still excluded as
#      alpha.2).
#
# Usage:
#   bash scripts/e2e-mount.sh
#
# The dependency rewrite (scripts/e2e-mount-rewrite, the auto mode by
# default): the @linxin666/* dependencies of the aggregate tarball that are
# already published on npm keep the registry install (the original semantics
# of the gate do not change), and only the new packages that are not published
# yet (push -> the publication window) are packed from the repository
# workspace and rewritten into a file: tarball - so the window no longer
# always fails. The family tarballs that are rewritten into file: are patched
# recursively: their own @linxin666/* dependencies (such as dsh-skins ->
# dsh-client-ui-skin-center) follow the same rules, which avoids a nested
# edge falling back to an unpublished registry version before the npm
# propagation has completed.
#
# The environment variables (all of them are optional):
#   DSH_CMD             the dsh command; `dsh` on the PATH by default, with a
#                       fallback to npx pulling the official package
#   WEB_UI_ALL_DIR      the aggregate package directory; packages/dsh-web-all
#                       by default
#   FAMILY_TGZS_DIR     the local family tarball directory (a manual override,
#                       with a higher priority than the auto mode): when it is
#                       given, the @linxin666/* dependencies of this repository
#                       workspace that are built in the aggregate tarball are
#                       rewritten into file:<the tarball of the same name in the
#                       directory> (this verifies the current build of the
#                       repository and not the published npm version). The
#                       family packages that moved out into their own
#                       repositories and are consumed from npm (the pet / the
#                       skin center / the community index) still go through the
#                       registry; a workspace package without a tarball is
#                       still a hard failure.
#   PORT                a fixed port (0 = assigned by the OS by default, the URL
#                       is parsed from the log)
#   DSH_HOME_BASE       overrides the scratch root (mktemp -d by default); it is
#                       refused outright when it points at a real home, and the
#                       root given by the caller is never deleted as a whole
#   KEEP_HOME           keeps the scratch home when it is not empty (for the
#                       debugging)
#
# The exit code = the exit code of playwright; the server and the scratch
# directory are cleaned up by the trap.
# =============================================================================
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"

DSH_CMD="${DSH_CMD:-dsh}"
PORT="${PORT:-0}"
WEB_UI_ALL_DIR="${WEB_UI_ALL_DIR:-$ROOT/packages/dsh-web-all}"
FAMILY_TGZS_DIR="${FAMILY_TGZS_DIR:-}"

say()  { printf '\033[32m[e2e-mount]\033[0m %s\n' "$*"; }
warn() { printf '\033[33m[e2e-mount]\033[0m %s\n' "$*" >&2; }
die()  { printf '\033[31m[e2e-mount]\033[0m %s\n' "$*" >&2; exit 1; }

command -v node >/dev/null 2>&1 || die "node was not found (DSH needs Node.js >= 20 to run)"
command -v pnpm >/dev/null 2>&1 || die "pnpm was not found (dsh plugin forwards to pnpm)"

# The dsh CLI resolution: the dsh on the PATH first, otherwise npx pulls the
# official package
if ! command -v "$DSH_CMD" >/dev/null 2>&1; then
  if command -v npx >/dev/null 2>&1; then
    say "there is no ${DSH_CMD} on the PATH, falling back to npx -y --package @deepseek-ai/dsh"
    DSH_CMD="npx -y --package @deepseek-ai/dsh dsh"
  else
    die "neither $DSH_CMD nor npx was found; install the DSH CLI first (npm i -g @deepseek-ai/dsh) or point DSH_CMD at it"
  fi
fi

[ -f "$WEB_UI_ALL_DIR/package.json" ] || die "the aggregate package directory does not exist: $WEB_UI_ALL_DIR"

# The scratch home (brand new every time, the real ~/.dsh is never touched)
OWNED_SCRATCH=""
if [ -n "${DSH_HOME_BASE:-}" ]; then
  # When the caller gives a root, the real home is blocked first: that value
  # is used and cleaned as a scratch below.
  _base_real="$(cd "$DSH_HOME_BASE" 2>/dev/null && pwd -P || printf '%s' "$DSH_HOME_BASE")"
  _home_real="$(cd "$HOME" 2>/dev/null && pwd -P || printf '%s' "$HOME")"
  case "$_base_real" in
    "/"|"$_home_real"|"$_home_real/.dsh") die "DSH_HOME_BASE points at a real home ($_base_real); use a dedicated scratch directory instead" ;;
  esac
  SCRATCH="$DSH_HOME_BASE"
else
  SCRATCH="$(mktemp -d /tmp/dsh-web-ui-e2e.XXXXXX)"
  OWNED_SCRATCH=1
fi
export DSH_HOME="$SCRATCH/home"
WORKSPACE_DIR="$SCRATCH/workspace"
LOG_DIR="$SCRATCH"
WEB_LOG="$LOG_DIR/web.log"
mkdir -p "$DSH_HOME/profiles/web" "$WORKSPACE_DIR"
say "scratch home: ${DSH_HOME} (DSH_HOME=${DSH_HOME})"

SERVER_PID=""
cleanup() {
  local code=$?
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  if [ -z "${KEEP_HOME:-}" ]; then
    if [ -n "$OWNED_SCRATCH" ]; then
      rm -rf "$SCRATCH"
    else
      # The root provided by the caller only cleans the subdirectories of
      # this run, it is never deleted as a whole.
      rm -rf "$SCRATCH/home" "$SCRATCH/workspace"
    fi
  else
    warn "KEEP_HOME is set, $SCRATCH is kept"
  fi
  exit "$code"
}
trap cleanup EXIT

# Step 1: pack the aggregate package (pnpm pack rewrites workspace:* into the
# real version numbers)
say "packing the aggregate package: pnpm pack (${WEB_UI_ALL_DIR})..."
TARBALL="$(cd "$WEB_UI_ALL_DIR" && pnpm pack --silent 2>/dev/null | tail -1)"
TARBALL="$(cd "$WEB_UI_ALL_DIR" && pwd)/$TARBALL"
[ -f "$TARBALL" ] || die "pnpm pack produced no tarball (${WEB_UI_ALL_DIR})"
say "tarball: $TARBALL"

# Step 1b: resolve the dependencies of the aggregate tarball
# (scripts/e2e-mount-rewrite). The auto mode rewrites only the @linxin666/*
# dependencies that are not published on npm yet into the file: tarball packed
# from the repository workspace (the governance of the publication window);
# FAMILY_TGZS_DIR is the manual full override, with a higher priority than the
# auto mode.
if [ -n "$FAMILY_TGZS_DIR" ]; then
  [ -d "$FAMILY_TGZS_DIR" ] || die "FAMILY_TGZS_DIR does not exist: $FAMILY_TGZS_DIR"
fi
say "resolving the dependencies of the aggregate tarball (auto=only the unpublished ones go local; FAMILY_TGZS_DIR=${FAMILY_TGZS_DIR:-none})"
REWRITE_DIR="$SCRATCH/tarball-rewrite"
mkdir -p "$REWRITE_DIR"
# GNU tar reads a "C:\..." argument as a remote host spec; --force-local keeps
# it a local path on the Windows/MSYS lane. Empty everywhere else.
TAR_LOCAL=()
case "$(uname -s)" in MINGW*|MSYS*|CYGWIN*) TAR_LOCAL=(--force-local) ;; esac
tar ${TAR_LOCAL[@]+"${TAR_LOCAL[@]}"} -xzf "$TARBALL" -C "$REWRITE_DIR"
PACKAGE_JSON="$REWRITE_DIR/package/package.json"
REWRITE_ARGS=(--root "$ROOT")
if [ -n "$FAMILY_TGZS_DIR" ]; then
  REWRITE_ARGS+=(--family-dir "$FAMILY_TGZS_DIR")
fi
node "$ROOT/scripts/e2e-mount-rewrite" "$PACKAGE_JSON" "${REWRITE_ARGS[@]}"
TARBALL="$SCRATCH/dsh-web-all-rewritten.tgz"
tar ${TAR_LOCAL[@]+"${TAR_LOCAL[@]}"} -czf "$TARBALL" -C "$REWRITE_DIR" package
say "the rewritten tarball: $TARBALL"

# Step 2: bootstrap the scratch profile (the web template; the
# pnpm-workspace.yaml writes its allowBuilds / minimumReleaseAgeExclude first,
# so that the pnpm 11 strict-dep-builds does not block node-pty/protobufjs/
# cloudflared or refuse a version that is less than 24h old - the same as in
# install.sh)
PROFILE_DIR="$DSH_HOME/profiles/web"
cat > "$PROFILE_DIR/package.json" <<EOF
{
  "name": "dsh-profile-web",
  "private": true,
  "dependencies": {},
  "dsh": {
    "profile": {
      "bundles": ["@deepseek-ai/dsh-base", "@deepseek-ai/dsh-web-app"]
    }
  }
}
EOF
printf '[]\n' > "$PROFILE_DIR/cordis.patch.yml"
cat > "$PROFILE_DIR/pnpm-workspace.yaml" <<'EOF'
packages:
  - .

nodeLinker: hoisted
autoInstallPeers: false

allowBuilds:
  node-pty: true
  protobufjs: true
  cloudflared: true
  cpu-features: true
  ssh2: true

minimumReleaseAgeExclude:
  - '@linxin666/*'
EOF

# Step 3: the official CLI installs the tarball + the bundle coordination
# (the real mount path)
TARBALL_URL="$(node -e 'const { pathToFileURL } = require("node:url"); console.log(pathToFileURL(process.argv[1]).href)' "$TARBALL")"
say "running dsh plugin --profile web add $TARBALL_URL ..."
$DSH_CMD plugin --profile web add "$TARBALL_URL"

# Step 4: verify that the mount took effect (dsh.profile.bundles holds the
# aggregate package)
if ! node -e '
  const fs = require("fs");
  const p = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const bundles = p.dsh?.profile?.bundles ?? [];
  process.exit(bundles.some(b => b === "@linxin666/dsh-web-all") ? 0 : 1);
' "$PROFILE_DIR/package.json"; then
  warn "dsh-web-all does not appear in dsh.profile.bundles - the mount is not registered"
  cat "$PROFILE_DIR/package.json"
  exit 1
fi
say "the mount is registered: dsh.profile.bundles holds @linxin666/dsh-web-all"

# Step 5: start dsh web (--port 0 = assigned by the OS; it can start keyless)
say "starting dsh web (port=${PORT})..."
$DSH_CMD web --port "$PORT" > "$WEB_LOG" 2>&1 &
SERVER_PID=$!

URL=""
for _ in $(seq 1 150); do
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then
    echo "=== dsh web exited early, the tail of the log ===" >&2
    tail -30 "$WEB_LOG" >&2 || true
    exit 1
  fi
  # alpha.2 hosts print the tokenized root URL (`?token=<launch token>`) and
  # serve the browser-auth fence against it; the token must survive the parse
  # or Playwright lands on the 401 page. Capture up to the next token boundary
  # (the line ends after the URL or at the ` (LAN: ...)` suffix).
  if URL="$(grep -oE 'dsh web: http://127\.0\.0\.1:[0-9]+[^ )]*' "$WEB_LOG" | head -1 | awk '{print $3}')" && [ -n "$URL" ]; then
    break
  fi
  sleep 1
done
[ -n "$URL" ] || { echo "=== dsh web was not ready within 150s, the tail of the log ===" >&2; tail -40 "$WEB_LOG" >&2 || true; exit 1; }
say "dsh web is ready: ${URL} (pid ${SERVER_PID})"

# Step 6: run the headless rendering lane
say "running the Playwright headless rendering lane..."
DSH_E2E_URL="$URL" DSH_E2E_WORKSPACE="$WORKSPACE_DIR" \
  pnpm exec playwright test

say "passed: after the aggregate package is mounted into a real DSH the headless rendering does not crash, and better-sidebar (not built in) and archive-manager (excluded) are both absent"
