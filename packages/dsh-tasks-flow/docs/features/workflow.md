# Воркфлоу карточки: изоляция и фазы

## Изоляция: запрос и результат

- `TaskRecord.isolationMode` (`off` | `worktree`; `undefined` = без изоляции) — запрос: где работает следующий прогон; `TaskRecord.isolation` — результат (ветка, каталог, слияние), пишет Host. Поля разные.
- Правится во время прогона, не в `TASK_FROZEN_FIELDS`; принимается при создании/патче (`null` снимает). Глобальной `branchIsolation` нет; `branchIsolationBaseBranch` — ветка слияния (пусто = текущая).
- Один источник: `src/core/branch-isolation.ts`, `src/host/git-branch.ts`, `src/host/branch-isolation.ts`; выводить эквиваленты порознь запрещено.
- Каталог внутри проекта: `<репозиторий>/.dsh-tasks-flow/worktrees/<cardId>`; скрыт от копии оператора одной строкой локального `.git/info/exclude`, не коммитится: [run-artifacts](run-artifacts.md).
- Сессия — с `cwd` на каталог без `workspaceId`; reuse не переносит cwd.
- Opt-in: не запрошен / не репозиторий / путь не известен — обычный прогон (причина в журнал). Исключение `experiment` (`isolationRequired`): без каталога прогон отвергается, не идёт в чек-аут оператора (`prepareIsolation`).

## Фазы и слияние

- Порядок: ревью → синхронизация → тест → слияние → `done`; колонка из `phaseColumn` (`src/core/card-phase.ts`); синхронизация/конфликт — в ветке и каталоге карточки.
- Слияние — при закрытии (`settleAndNotify`), только при `succeeded`; провал/отмена — `skipped`: работа на ветке, база нетронута; остатки коммитятся на ветку; каталог удаляется после слияния.
- Отложено до вердикта и зелёного теста (`merge.status = pending`): `auto` — в конце сессии ревьюера, `manual` — при подтверждении (`mergeApprovedByOperator`) до записи одобрения: карточка не заявляет одобрения, которого репозиторий не выполнил (то же `mergeTestConfirmedCard`). [review](review.md), [project-testing](project-testing.md).
- `mergeForbidden` — свойство типа, не флаг: `research`/`experiment` не сливаются никогда, флаг не отменяет и не включает; источник `src/core/card-kind.ts`, спрос в `settleIsolation` и `phaseColumn`; их `review` — прочтение (`reviewConfirmed`): [card-model](card-model.md).
- `discarded` ≠ `skipped`: `skipped` — незаконченная работа на ветке, ждёт в `running`; `discarded` — удалена нарочно (`deleteCardBranch`), база там же, карточка закрыта. Ветка удаляется только в `done`, сбой — остаётся.
- Статусы `isolation.merge`: `pending`, `merged` (коммит), `no-changes`, `conflict` (пути, в чекауте карточки), `skipped`, `failed`, `discarded`; панель: статус, branch, baseBranch.

## Чек-аут оператора не трогается

- Слияние/синхронизация/тест — во временных чекаутах `merge-<cardId>`, `test-<cardId>`; база — `git update-ref refs/heads/<base> <new> <old>`, старое значение как guard: одновременные карточки не перепишут друг друга.
- Индекс выравнивается, файлы — нет: оператор на базе, дерево чисто, слияние не в его чек-ауте — `git read-tree --reset <commit>` без `-u`; файлы байт в байт прежние, работа видна в ветке.

## Derived-метки доски

`cardLabels(task)` (`src/client/board/card-view.ts`): метки на лету — не поле, не тег, не в промпте; локали — `locales.ts`. Метка — теперешнее, не бывшее; `reformat`/`evidence` — без колонки, по статусу; `report missing` — по текущему состоянию: поздний отчёт чинит провал ([reports](reports.md)); метки теста — история; `reviewReturns` на карточке, сброс: одобрение/возврат/прогон.

| Состояние | Метка (en) |
|---|---|
| `running`: `lastRunUnfinished` / `report-missing` без результата (`reportMissing`) | run failed / report missing |
| `test`: `isolation.sync.status` `conflict`/`failed`; `isolation.merge.status` `conflict` | conflict with the base branch; merge conflict |
| `reviewVerdictOf`: `pending` / `recorded` / `approved` / `rejected` | under review / review verdict waits for the session / review approved / review rejected |
| `silent` — молчание не успех; `crashed`; `stopped`; `unisolated` — ревьюер не открыт, нужен человек | review silent; review session crashed; review stopped; light review could not be isolated |
| `reformat` — раунд не потрачен; `evidence` | report sent back for reformatting; review asked for proof |
| `reviewReturns >= MAX_REVIEW_RETURNS` | returns used up, a human is needed |
| `testRunning`; `testResult.outcome` = `failed`/`passed`/`no-report`/`not-configured`/`timeout` | test running / test failed / test passed / no report received / test not configured / test timed out |

## Кнопки фазы

Действия — `src/protocol.ts` (`TasksFlowAction`, `parseEnvelopeAction`, `ACTION_KINDS`), правила `apply*` — `src/core/use-cases/task-phase.ts`.

- `humanPhaseOf` — кого ждёт (`review` | `test` | `failed-run`); `confirmPhaseOf` — что подтверждает человек: авто ждёт только после неудачи, подтверждать нечего; тест подтверждается в любом режиме — по подтверждении доска сливает ветку.
- `approve-phase`: активно ровно когда ждёт человека; в `auto` неактивно с пояснением; при `recorded` неактивно — одобрение слило бы ветку под читающим ревьюером; следующую колонку решают гейты, не оператор.
- `return-to-work`: пустой комментарий — отказ; прогонявшаяся — в `running` той же сессией (`returnSessionFor`, `origin: 'return'`), промт = комментарий; непрогонявшаяся — `todo`; выполняющаяся/архивная — отказ; второй записи не должен (`owesNoSecondResult`).
- Возвраты на панели — свёрнутые строки: «Вернуть в работу N» (N — номер возврата по порядку) и момент возврата; сам комментарий открывается по клику по строке (`src/client/board/ReturnCommentRow.tsx`).
- `test-rework`: красные пункты и хвост в промпт (`testFailurePromptSection`), автоисправления в 0, синхронизация/ревью сняты; `test-accept`: как есть, изолированная слита до записи, отметка о человеке и красные пункты.
- `approve-phase`/`return-to-work` закрывают окно при успехе; запись не дошла — нет.

## Продолжение разговора

- `continuationSince` — последний комментарий после закрытия прогона; наблюдаемая сессия получает шаг `continueSession`: карточка в `running`.
- awaiting-user — не ошибка: прогон не закрывается, карточка в `running` без меток `run failed`/`report missing`; уже проваленная обратно не забирается. [execution](execution.md).
- Операторское слово как шаг (`conversationSince`), возврат прерванного (`resumeInterruptedRun`), гейты ответа (`runGates`) — notes [stage-automation](../../../../.agents/notes/implemented/feature/2026-12-10-task-board-stage-automation.md) и [question continuation](../../../../.agents/notes/implemented/feature/2026-12-13-question-scoped-continuation-runs.md); «вернуть в работу» — исключение.

## История

- Изоляция, схема v13/v14/v18, `isolationPromptSection` — [branch isolation](../../../../.agents/notes/implemented/feature/2026-12-08-task-board-branch-isolation.md); значок и рамка — [visuals](../../../../.agents/notes/implemented/feature/2026-12-11-task-board-card-type-and-isolation-visuals.md)
- Жизненный цикл слияния; откат красным тестом не нужен — [merge lifecycle](../../../../.agents/notes/implemented/bug-fix/2026-12-09-task-board-isolation-merge-lifecycle.md), [phased workflow](../../../../.agents/notes/implemented/feature/2026-12-10-task-board-phased-card-workflow.md)
- Вердикт/слияние в конце сессии ревьюера — [verdict at session end](../../../../.agents/notes/implemented/bug-fix/2026-12-10-task-board-review-verdict-applied-at-session-end.md); `stop-review`/`retry-review`/`approve-review` — [review stop](../../../../.agents/notes/implemented/feature/2026-12-13-review-stop-and-report.md), [failed review](../../../../.agents/notes/implemented/bug-fix/2026-12-15-failed-review-waits-for-a-person.md)
- Интерфейс фазы, промт возврата — [card phase interface](../../../../.agents/notes/implemented/feature/2026-12-10-task-board-card-phase-interface.md)
