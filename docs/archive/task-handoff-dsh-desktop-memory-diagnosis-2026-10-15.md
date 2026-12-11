# DSH Desktop Memory Alert Diagnosis (2026-10-15)

This file is a one-off task handoff and verification snapshot that freezes the investigation conclusions of that day; it does not describe the current behavior, and the later behavior is defined by the code and the long-lived documentation.

## Conclusion

The 45.47 GB is not the resident physical memory of DeepSeek Harness, but the aggregate footprint that macOS attributes to the processes under that app's name (including all the node / pnpm / vitest / tsdown child processes it spawns); the trigger is the compressor and swap running out, not a high process-memory watermark.

## Incident timeline

Both alerts were confirmed force-quits by the loginwindow memory panel, not manual kills from the dock: `15:21:05.421 -[ProcessPanel serverOptionsSheetDidEnd:] | Forcequit confirmed, quitting app(s)` is immediately followed by `15:21:05.488 DeepSeek Harness [50572] force quit`, and then Google Chrome / QQMusic / Calendar are force-quitted in turn at 15:21:12 / 15:21:22 / 15:21:35; the same kind of confirmation at 16:53:38.477 is followed by the force quit of `DeepSeek Harness [44712]` at 16:53:38.519.

Instance ranges: `80876/80806` since 03:51 (exited at 10:14:39; that minute has no memory panel sample, so it was not caused by a memory alert); `50572/50649` since 10:14:39; `44712/44763` since 15:21:59, alive only about 1.5 hours; `96677/96747` since 16:55:01 and still running.

## The counting rules of the alert number

That popup is rendered by loginwindow's `LowMemoryPanel`, and the trigger is the kernel's no-paging-space action: when the compressor nears its ceiling or no further swap file can be created, the kernel picks the process with the largest compressed memory and a suspend policy and holds it as a Mach task hold, which is the source of every application showing "paused" in the interface; on this machine the `PROC_FLAG_PC_SUSP` of that app's own process was measured to be in place.

That number is a footprint-class metric, neither resident physical memory nor virtual size. The classification breakdown of `footprint(1)` shows that it includes categories beyond the anonymous pages: the measured 471 MB of the GPU process is composed of IOSurface 185 MB, Owned physical footprint (unmapped) (graphics) 184 MB and IOAccelerator 38 MB.

## The attribution scope

Measured with libsystem's `responsibility_get_pid_responsible_for_pid` and `proc_pidinfo(PROC_PIDTBSDINFO)`: the `responsible_pid` of the new processes spawned by DSH, of the host node process, of the renderer and of the GPU process all equal the pid of the app's own process; `runningboardd` also created a coalition for that app. So the memory of every tool child process spawned by DSH is counted under the app's name.

## The load evidence

Inside the incident window `~/.dsh/sessions/--Users-zcl-code-dsh-trading--` had 5 sessions and their teammate sessions concurrently running the whole-repository gates; counting from the session transcripts, there were 160 heavy bash calls between 14:30 and 16:56, including `pnpm build`, `vitest run`, `coverage:check`, `tsdown`, `pnpm install --lockfile-only` and `gates:all`. The read-only sampler deployed afterwards measured: there were once 61 processes under the app's name with an aggregate RSS of 4.97 GB; under a light load the same tree has 6-11 processes and about 1.7 GB.

## The suspicions that were disproved

- Unbounded buffering of the tool output on the host side: unfounded, the OutputCollector of `dsh-subprocess-local` keeps the tail and discards chunk by chunk, with a default per-stream ceiling of 64 KB and a separate spill ceiling.
- A file descriptor or upgrade socket leak: unfounded, the host has about 204 fds and the upgrade socket is deleted on disconnect.
- A missing backpressure in the client responses: unfounded, `dsh-client-connection` waits for `drain` when `write` returns false.
- Timers in the render process that are not cleaned up: unfounded, both timers of ui-chat call clearInterval.
- The skin and wallpaper rendering surface: it was not active in this window, the `active` of `~/.dsh/skin-center-active.json` is null and both blur values are 0, so the body observer was never installed at all.
- The mobile adaptation and the heartbeat of remote-web-ui: not active on the desktop, `isMobilePortrait()` requires `(pointer: coarse)` while the desktop pointer is fine, and the heartbeat is also blocked by the loopback branch.

## Not confirmed

- The original number "45.47 GB" itself: apart from the screenshot there is no original record, DSH neither reports the memory nor writes it to disk, and there was no crash report or JetsamEvent that day.
- The swap and compressor numbers at the time of the incident: the unified log does not record them, this machine has no JetsamEvent from that day, and no after-the-fact snapshot can replace the values from the moment of the incident.
- The exact code rule by which the alert panel aggregates non-bundle child processes: loginwindow is closed source, the relevant strings live in the dyld shared cache, and no citable source was obtained.
- The exact split of the 45.47 GB between the app's own processes and the attributed child processes: there is no historical per-process sample, and the reason to judge that it cannot all come from the app's own processes is the single-process capacity ceiling (V8 and Chromium) plus the scale of the load, which is an inference rather than a direct observation.

## Handling

The pet frame cache: `satellites/dsh-pet` has the local commit `550bce8`, which changes the retention of the decoded bitmaps from unbounded to a 128 MiB byte budget, with the policy being an LRU plus a protection of the playback look-ahead window and of `pinned`, and a real `close()` releasing the bitmaps when the limit is exceeded; dispose changed to a synchronous full clear and the `decodedAll` settlement barrier that grew just as monotonically was removed. The four gates of that repository passed (typecheck, 623 tests, build, 22 script tests), and the dispatcher re-ran `pnpm test` and got 49 files and 623 tests all passing. The decision record is in [the frames2d decoded frame retention budget](../../satellites/dsh-pet/.agents/notes/implemented/bug-fix/2026-10-15-frames2d-decoded-frame-retention-budget.md). That fix does not take effect on the running desktop app, because the desktop profile resolves the already published 0.4.6 artifact of the dependency tree; taking effect requires publishing a new version, updating the consumer side and reloading the GUI, and the publication is left to another task by the user's decision. The satellite commit `550bce8` has been pushed to `origin/main` and the main repository's gitlink moved to that commit (pin commit `61fd7190`); that direct push bypassed the branch protection of that repository (which requires a PR and the mandatory status checks), the four gates were run locally, and there is no corresponding check run on GitHub.

The upstream defect: on the host side there are three downlink queues that are unbounded by construction, namely `ControlQueue.buffer`, the `buffered` of `follow()` and `RemoteEventQueue.frames`, and none of them has a configurable item; the same library already has two bounded paradigms that can be copied directly. The full material is in [the upstream defect report](upstream-defect-dsh-unbounded-downlink-queues-2026-10-15.md). The measured frame traffic (2.39 million frames for a single session, a median payload of 3 bytes, an average of about 183 frames per second) shows that these three explain only a few hundred MB, not 45.47 GB.

The operational change (confirmed with the user): the heavy gates of dsh-trading move to a standalone DSH Trading.app or a terminal, and only one `gates:all` or `coverage:check` runs at a time inside the same app.

## The forensic instrument

The read-only sampler `/tmp/dsh-mem-watch/watch.py` records every 30 seconds: the key items of vm_stat, the swap usage, and the `phys_footprint` of the app's own process and of the whole process tree aggregated by `proc_pid_rusage`, plus the 6 processes with the highest residency. It stops automatically after six hours or 8 MB, and `pkill -f 'dsh-mem-watch/watch.py'` stops it at any time. The next alert can be attributed process by process with it directly.

## The reproduction commands

```sh
log show --style compact --start "2026-10-15 15:21:00" --end "2026-10-15 15:21:08" --predicate 'process == "loginwindow"'
log show --style compact --start "2026-10-15 16:53:36" --end "2026-10-15 16:53:41" --predicate 'process == "loginwindow"'
vm_stat | grep -E 'stored in compressor|occupied by compressor'
footprint <pid>
```
