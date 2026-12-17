# Поверхность для модели: инструменты агента и контракт расширений

## Десять инструментов

Модели видимы ровно десять (`src/host/agent-tools.ts`): `tasks_flow_` + `list`, `get`, `create`, `update`, `set_parent`, `run`, `manage`, `schedule`, `report`, `review`. Одиннадцатого — вердикта о тесте — нет: тест запускает доска сама ([project-testing](project-testing.md)). Все вызывают один `TasksFlowHostService`; fail-closed пины, шлюз прав, глубина подзадач, блокировка выполняющихся — как прежде. `confirm-permission` нет: права выше базового поднимает только человек в интерфейсе; shell не принимается. Регистрация следует `enabled`; реестр — опциональная служба (не в `inject`). Описания — английский текст к модели, не в locales; отказ — `ok:false` с кодом.

## Действия manage, report, review

- `manage` — 11: `move-backlog`, `move-todo`, `move-running`, `move-test`, `move-review`, `move-done`, `archive`, `restore`, `delete`, `settle`, `record-external-outcome`. Move/archive/delete выполняющейся отказывают; `settle` — её единственный выход: закрытие как cancelled невидимого доске исполнения (включая подчинённые execution), вызывающий в причине, возврат в todo. `record-external-outcome`: нужны `result` (succeeded|failed) + `initiatedBy` (`missing-result`/`missing-initiator`); отказ при открытом исполнении; running/cancelled не пишет ([execution](execution.md)).
- `report` — 6: `record`, `update`, `delete`, `clear`, `resolve-question`, `answer-question`; только история результатов — карточку не двигает, статус и шлюз прав не трогает.
- `review` — 4 исхода: `approved`, `rejected`, `reformat`, `evidence`; старая форма `approved: boolean` читается, `outcome` рядом главнее. Отказы: `reason-required`, `outcome-required`, `review-refused` (повтор из сессии; нет живой сессии ревью). Вызов и есть вердикт — молчание не одобрение; Host записывает, применяет в конце сессии ревьюера: живая сессия — ветка не слита ([review](review.md)).

## Вопросы, замечания, факты прогона

- `openQuestions`: строка (вид `decision`) или `{ text, kind: decision | info }` (выбор за человеком / лишь сообщение); вид совещательный, показаны оба.
- `answer-question` пишет `kind: 'explanation'`, `author: 'model'`, статус не меняя. Флаг `decision` отказан (`decision-is-the-operators`); `comment-question`/`reopen-question` в поверхности нет — операторские Host-действия; автор в запросе — `not-your-voice`. `get` отдаёт `number`, `kind`, `entries` ([open-questions](open-questions.md)).
- `findings` — строки без вида; доска хранит их вопросами `kind: 'decision'`, `source: 'review'` при любом вердикте; остального ревьюер в вопросах не трогает. Его сессия `read-only`, на `light` — ровно `list`, `get`, `review`, без инструментов проекта.
- `reformat`/`evidence`: та же запись переписывается через `update` (второй результат не нужен; прогон за переписанный отчёт не падает — `reportMissing`, [reports](reports.md)). `update` — только текст: `prompt`, `createdAt`, `editedAt`, привязка execution/сессии — отказ `fact-not-editable`. Возвратов сверки отчёта максимум `MAX_REPORT_CHECK_RETURNS = 3`, затем карточка человеку.

## Идентичность доски

Все десять описаний открываются `TASKS_FLOW_BOARD_SCOPE` (имя, пакет, путь реестра; `src/core/board-identity.ts` — один источник); пустой результат несёт `board`/`boardPackage`/`boardLedger`; чужой id — отказ с именем доски и запретом копии (`unknownCard`, `unknownParent`, `TASKS_FLOW_FOREIGN_CARD_RULE`); механического шлюза хоста нет — работает видимая идентичность ([note](../../../../.agents/notes/implemented/architecture/2026-12-07-tasks-flow-identity.md)). Озвучка правил карточки — у владельцев: [card-model](card-model.md) (нет Run Prompt у Feature; `unknownType` не деградирует), [card-defaults](card-defaults.md) (`workspace-inherited`, `workspace-required`, `create-refused`).

## Расширения: подместа, API v1, capability-поверхность

- Четыре подместа: `tasks-flow.detail.section` (`{ task, dispatch }`), `tasks-flow.settings.section` (`{ dispatch }`), `tasks-flow.card.decoration` (`{ task }`), `tasks-flow.compose.section` (`{ contribute }` — пишет черновик `integrations`: `undefined` отзывает, поздняя та же id перекрывает, некорректная/сверх лимита отброшена с одним предупреждением, создание не мешает). Межпакетно — только `declare module`, без value import. Имен провайдеров в исходниках нет: `grep -rn github src` пуст.
- Служба `tasksFlow` — по одной на хосте и клиенте; `TASKS_FLOW_API_VERSION = 1`; несовпадение — видимый отказ, доска работает.
- Хост-лицо: `tasks.{ list, get, create, patchContent, setStatus, linked }`, `integration.{ read, write }`, `events.{ onStatusChanged, onExecutionSettled, onTaskDeleted }`, `publish`, `registerTool`; инкремент v1 — `tasks.rework`, `sessions?.followUp`, `launch?.intercept` (нет члена — не предоставлено, проверяют наличие). Клиент-лицо: `dispatch`, `registerVisibility`, `registerGrouping?`, `subscribe`, `snapshot`. `HostTaskLedger` не входит.
- Payload: `integrations` — чистый JSON, `TASKS_FLOW_PAYLOAD_LIMIT_BYTES = 64 * 1024` на запись; миграции схемы нет. Инварианты, draft `tasks.create`, grouping, переключатель — [note](../../../../.agents/notes/implemented/architecture/2026-09-30-task-board-extension-contract.md).

## Перехват запуска и учётные данные

- `rework` — перезапуск в той же сессии выполнявшейся карточки, инструкция в записи; блокировка и гейты действуют; замороженное не переписывается; отказы: нет карточки / нет ни одного выполнения / идёт выполнение / архив / сессия недостижима. `followUp` — одно сообщение в сессию идущего (иначе последнего) выполнения.
- `launch.intercept` — единственный шлюз, до сессии и записи выполнения; проходят все 4 триггера (доработка — manual). `undefined` — как прежде; `{ kind: 'local', promptPreamble }` — сессия доски; `{ kind: 'external' }` — ни сессии, ни записи, только колонка выполнения, закрытие через `record-external-outcome`; исключение handler = «перехвата не было»; отключённое расширение не опрашивается.
- Учётные данные не покидают сеть: единственная проекция — `src/core/wire-projection.ts` на входах `snapshot()`/`apply()`; вычищаются ровно 7 ключей по целому имени, без регистра, на любой глубине: `leaseToken`, `lease_token`, `token`, `secret`, `password`, `apiKey`, `credential`. Оригиналы — только на хосте (`integration.read`): не писать их в `integrations`.

## История (заметки, не живое правило)

`tasks_flow_verify` удалён с сессией тестировщика ([note](../../../../.agents/notes/implemented/feature/2026-12-10-task-board-project-verification.md)); `reset-verification` — с подсистемой приёмки ([note](../../../../.agents/notes/implemented/simplification/2026-11-11-remove-task-board-goal-run-and-acceptance.md)); ни одно не возвращается. Ростер: 8 `task_board_*` ([agent-tools](../../../../.agents/notes/implemented/feature/2026-09-24-task-board-agent-tools.md)) → 9 (+`report`, [note](../../../../.agents/notes/implemented/feature/2026-12-08-task-board-report-tool.md)) → 10 (+`review`); GitHub-провайдер удалён с доски целиком (note выше).
