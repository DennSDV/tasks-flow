# Agent Note: A run result names the files it touched, and the Host says what they are

Status: implemented

## Problem

A run result lists the files it touched as plain paths (`RunResultRecord.files`). That list answers "which files did the run change" and nothing else. The person who asked for the result-files section wants the answer to be readable without leaving the board: which file the run CREATED and which it merely MODIFIED, a note of what the run did in that file, how big the file is, what its format is, and whether the file is still there at all.

None of that can come from the model. The model knows the paths it wrote and can say what it meant by them, but it cannot know the size of a file, cannot know the format of a file whose name carries no extension, and cannot know whether the file survived the run. Only the Host, which reads the filesystem the run worked in, can say that. And the board cannot ask for it later: a run's artifacts are disposable, and by the time a reader opens the card the file may already be gone — so the facts have to be read AT THE MOMENT the result is written.

## Decision

**The list of files is additive: `resultFiles` sits beside `files`, and `files` never changes.** `RunResultRecord.resultFiles` is a list of `{ path, action, comment?, sizeBytes?, format?, missing? }`. The old `files: string[]` keeps its shape, its meaning and its readers: the window of the changed files and the counters of the history read it as before, byte for byte. `resultFiles` is the board's richer reading of the same paths, not a replacement of them.

**The operation of a file is what the run did to it: `created` or `modified`, and `modified` is the default.** A file the run touched without creating is the ordinary case, and a report that says nothing about a file says `modified` rather than leaving the reader to guess.

**Only the Host enriches the files, and it enriches them BEFORE the write.** The reading lives in `src/host/result-files.ts` (`resolveResultFilePath`, `readResultFileFacts`, `enrichResultFiles`); the Host service applies it in `withResultFiles` before the ledger write, so the ledger stays the single writer of the document and the record lands with its facts already in it. The checkout of the run is the one the run worked in: `isolation?.worktreePath ?? workspacePathFor(executionWorkspaceId(task))` — an isolated run reads its own worktree, an ordinary one reads the workspace of the card.

**A file that is not there is a state, not a failure.** `missing: true` is what the Host records when the path names nothing on the disk; a run's artifacts are disposable, and a reader who wants to know whether a file survived learns it from the record instead of from an error. The size is written only when the file is really there and is a file, not a directory.

**The stored path is relative to the checkout when the file is inside it, and absolute otherwise.** A file inside the checkout is opened by its relative path; a file outside it cannot be opened from the checkout at all, so the board stores the whole path rather than pretending a path that leads nowhere.

**The repair is per entry, never per record.** `normalizeRunResultFiles` (`src/core/tasks.ts`) drops an entry that names no path, and a record that keeps such an entry keeps itself and its card. One path inside one record is one file: a repeat collapses into a single entry, and a file that was created stays `created` — a file that exists because the run made it does not stop being created because it was mentioned twice. The later mention wins on the fields it knows.

**The count of files is bounded by the count the plain paths are bounded by: 200 per record.** The lengths are text lengths and live with the other ones: `runResultFileMaxLength` bounds the path and the format, and the new `runResultFileCommentMaxLength` (volatile, 500 by default) bounds the comment of a file — negative means no limit, 0 means the comment is not stored at all.

**The wire accepts the list, and the list is validated there.** The `files` parameter of `tasks_flow_report` accepts plain strings as before and objects `{ path, comment?, action? }` beside them; the Host writes the paths into `files` and the entries into `resultFiles`. The `report-result` action carries `resultFiles` in both its `record` and its `update` branch, and the gate rejects an entry that names no path, names an unknown operation, or carries a key this build does not know.

**The rules live in the one place that writes results.** `applyReportResult` (`src/core/use-cases/task-result.ts`) is the only writer, and the facts of a run (`prompt`, `executionId`, `sessionId`) stay non-editable there.

**The ledger versions the field.** `TASKS_FLOW_SCHEMA_VERSION` moves from v21 to v22 and v21 joins `TASKS_FLOW_MIGRATABLE_SCHEMA_VERSIONS`. The migration is lossless by construction: a record written before the list existed carries no such list, and the plain list of paths it does carry stays the one the board reads.

## Alternatives considered

**Replace `files` with the richer list.** Rejected: `files` is read by the window of the changed files and by the counters of the history, and a field that changes shape under those readers breaks a contract the board already shipped. The richer list is additive precisely so nothing that reads the old one has to learn a new shape.

**Let the model fill in the size, the format and the existence.** Rejected: the model cannot read the disk it worked in, and a model that guesses the size of a file writes a fact that is false the moment the run ends. The facts of a file are read by the one party that can read them.

**Enrich the files when the board reads the record instead of when it is written.** Rejected: run artifacts are disposable, so a file read later may already be gone, and the reader would see `missing` for a file that never existed only because nobody looked in time. The facts are read at the moment of the write, which is the only moment the board can see the file.

**Let the browser half ask the Host for the facts.** Rejected: the browser half is a mirror of the ledger, and the ledger is the document of record. Facts that only the mirror knew would be facts the ledger lost.

**Store the absolute path always, for a single unambiguous name.** Rejected: the absolute path of a checkout is machine-local noise in a shared document, and the relative path is the one a reader recognizes. The absolute path is the fallback for a file the checkout cannot name, not the default.

**Reject the whole report when one file cannot be read.** Rejected: the same discipline the run history already follows — a broken entry degrades itself, not the record that carries it, and certainly not the card.

**Make the count of files configurable.** Rejected: the counts of entries on this board are not the operator's decision (the same rule the other run-result lists follow), and the count bound is what keeps one record from growing the ledger without limit.

## Consequences

- The model gains one optional field on a run result and one optional shape of the `files` parameter; the plain list of paths it reported before is still reported the same way and is still stored the same way.
- The Host gains one module that reads the disk of the run and one step in the write path that enriches the reported files before the ledger writes them.
- The ledger schema is now v22. The migration list grows by one generation, and the load path normalizes the new list of every card so a ledger written before this change comes up clean.
- The browser import carries the records whole, so the list survives an import; the load path repairs it the same way it repairs the rest of the record.
- A whole-card write keeps the list the board already knew when the incoming snapshot does not carry one: a snapshot taken before the board learned to name files must not erase what the board already knows.
- Required verification: `packages/dsh-tasks-flow/tests/run-results.spec.ts` covers the accepted entry, the default operation, the broken entry, the repeat that collapses into one file, the count bound, the bound of the comment, the limit of zero for the comment, the record written before the field existed, and the v21 to v22 migration with the cards and their files preserved; `packages/dsh-tasks-flow/tests/result-files.spec.ts` covers the read of the disk: the relative path of a file inside the checkout, the absolute path of a file outside it, the size and the format, the missing file, the directory that is not a file, and the enrichment of a reported list; `packages/dsh-tasks-flow/tests/protocol.spec.ts` covers the gate of the wire: the accepted entry and the entry refused for a missing path, an unknown operation, a negative size or an unknown key; `packages/dsh-tasks-flow/tests/agent-tools.spec.ts` covers the tool: a report that mixes a plain path and a file with a note, the rewrite of the files of a result, and the size, the format and the missing flag the Host read off the disk of the run; `packages/dsh-tasks-flow/tests/task-merge.spec.ts` covers the whole-card write that keeps the list and the newer snapshot that wins over it.
- The comment of a file is a volatile configuration key of its own (`runResultFileCommentMaxLength`), read live by the Host like every other text length of the board.

## Links

- The record the list belongs to: [A card keeps the results of its runs](2026-12-08-task-board-run-results.md).
- The write entry and the rules of an edit: [The model writes down what its run produced](2026-12-08-task-board-report-tool.md).
- The living contract: `packages/dsh-tasks-flow/docs/features/result-files.md`.
