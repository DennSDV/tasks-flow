Web plugin settings card design polish - GUI verification record
====================================================================

Date: 2026-10-01 (Asia/Shanghai)
Build: the packages/*/lib after a pnpm build of the working tree; the aggregate client
      packages/dsh-web-all/lib/client.js was rebuilt and its fingerprint was re-recorded with pnpm libs:write.

Method
-----
The user's running desktop host is never touched throughout (no restart, no signal, no rebinding of the port). The verification runs on an isolated host:

  1. A temporary DSH_HOME (a copy of the web profile, a symlink of profiles/node_modules):
       rm -rf /tmp/dsh-verify-ui
       mkdir -p /tmp/dsh-verify-ui/profiles
       cp -a ~/.dsh/profiles/web /tmp/dsh-verify-ui/profiles/web
       ln -sfn ~/.dsh/profiles/node_modules /tmp/dsh-verify-ui/profiles/node_modules
  2. DSH_HOME=/tmp/dsh-verify-ui dsh --profile web --port 19401 --no-open
     -> dsh web: http://127.0.0.1:19401/?token=<redacted>
     The @local/* rows of the profile whose dependencies are missing are skipped, and the family aggregate rows mount as usual.
     The isolated host uses the default appearance (body.dataset has only dshSkinCenter / dshBackdropActive,
     no skin marker), so this set of screenshots is at the same time the evidence under the default theme; the user's desktop host currently has the
     orca-link skin enabled, and the behavior of the same change under that skin is covered by the desktop host screenshots in the session record.
  3. Playwright (chromium, 1400x1000, deviceScaleFactor 2) opens the URL with the token;
     the "Add an API key to get started" popup of the first start is dismissed with Configure later, then
     Settings -> Web Plugins.
  4. Screenshots: 01-cards-collapsed.jpg (the two cards collapsed), 02-board-topic-list.jpg (the task board expanded),
     03-remote-form.jpg (the remote access expanded).
  5. The end: the isolated host process is terminated and /tmp/dsh-verify-ui is deleted; the user's host process is never signalled,
     restarted or rebound to a different port.

The observed DOM (collapsed state)
------------------------
The button[aria-expanded] sequence of Settings -> Web Plugins (once before and once after the task board is expanded):

  Remote access | Phone pairing, public tunnel and device limits.   expanded=false
  Task Board    | Task orchestration, agent announcement and goal acceptance.   expanded=false

The three theme cards that appear after the task board is expanded (all stay collapsed):

  Enable the task board | Master switch, announcement, sleep protection and subtask depth.
  Task acceptance       | The switch, the judge model and the criteria threshold.
  GitHub Issues sync    | Synchronize GitHub Issues into board cards and write column changes back to the issue labels.

The small print at the bottom of the task board card (12px, right after the theme card list):

  Platform: darwin; protection: disabled; running sessions: 1; enabled schedules: 3
  This may use more battery. Lid close, manual sleep, hibernation, shutdown, low-battery actions, and enterprise policy are outside the guarantee; an already sleeping computer is not woken.

The section heading
--------
Settings -> Web Plugins renders only the section heading and the family cards: the description line that used to sit under the heading
("Enable and configure the dsh-web family plugins from one place." and its Chinese counterpart) was deleted.

Known limitations
--------
- The isolated host and the user's desktop host use the same dsh runtime (0.2.0-rc.2), but only the family plugins of the web profile
  are mounted; the family cards of the uninstalled families, such as the Liangshen mode, are not in the screenshots.
- The isolated host overrides the default appearance; the same interface under the skin (orca-link) is covered by the desktop host screenshots inside the session,
  and the two sets of screenshots use the same build artifacts.
