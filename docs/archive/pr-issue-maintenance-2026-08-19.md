# PR / Issue Maintenance Summary (2026-08-19)

The wrap-up record of one pr-issue-maintenance workflow. Target repository: zhu1090093659/dsh-web-ui.

## Merged into main (19 PRs)

- 14 community fixes/registrations: #607 #608 #590 #595 #667 #673 #680 #624 #634 #616 #639 #672 #609 #690
  - #595 and #590 conflict on adjacent entries of community.json: the manual merge kept both entries (logicprobe + session-delete), regenerated generated/community.ts, and pushed to main after the 35 entries of community:check passed
- 5 maintainer fixes: #694 (atomic active-state write, #678), #695 (whale-mom bg-base slider owns everything, #635), #696 (gateway npx layout, #683), #697 (legacy bridge double section/empty insert, #676), #698 (skill center popup bg-overlay, #659)
- #670 (dsh-skins legacy junction leaf package, #605): before merging, a real upgrade path A/B verification was completed — the 0.2.3 carrier reproduces MODULE_NOT_FOUND, and the fixed carrier resolves 11/11 leaf packages

## Closed by classification (4 new feature PRs, with a classification note, not planned)

#688 (page-annotate + dsh-codex-board, two new packages), #603 (the pet plugin), #627 (SSH permission mode), #692 (desktop-launcher)

## Closed issues (14)

#677 (the M4 wrap-up), #594, #606, #633, #614, #605 (the latter two close automatically with the PR and got evidence comments added), #626 (the 0.2.2 re-verification), #678, #635, #683, #676, #659 (plus #637/#646 claimed by QIU0826, #658 and #668)

## PRs awaiting the author (with a specific blocking item left in place)

- CHANGES_REQUESTED: #586 (the /api/pair fence bypass + 4 conflicts), #654 (a registration timing race of ctx.agents.get), #665 (CI red + 4 items), #628 (README/LICENSE missing), #642 (LICENSE), #671 (template section + evidence)
- Commented and to be fixed: #640 (a missing generated commit + template), #668 (the English title template does not match), #686 (draft turned to ready and merged)
- Reminded: #572, #392 (a 7 day window)
- Suspended: #463 (the first reference implementation of the #623 M5 decoration slot protocol, coordinated with the pet-center session)

## Environment notes (unrelated to the repository)

- Reusing the shared pnpm 11.9 store on this machine left some worktree installs without a tsc bin; a fresh CI store is unaffected (the repeated green CI typecheck runs that day confirm this)
- The pr/* refs are not inside the default fetch refspec, and `fetch --prune` deletes them by mistake, so an explicit fetch is needed to restore them
