# Запуск карточки: сессии, планировщик, подзадачи

Контракт запуска и планирования; детали — в notes (конец). См.: [host-registry](host-registry.md) · [prompt](prompt.md) · [review](review.md) · [workflow](workflow.md) · [card-defaults](card-defaults.md)

## Запуск, права, гейт

- Ручной запуск и cron — `HostExecutionRunner`: с недействительным закреплённым триплетом workspace / preset / permission или неразрешимым workspace — fail-closed отказ до промпта, без отката на cwd процесса. Прогон одноходовый, без `/goal`.
- База permission — `sessionDefaultPermission`, иначе дефолтный пресет хоста (живое чтение); нет сервиса / значение вне трёх режимов — `read-only`. Выше базы — только после ручного `confirm-permission` (правка вооружает): ручной запуск — отказ, cron — пропуск + сдвиг `nextRunAt`.
- Гейт `interceptBoardLaunch`: решение расширения → держание test-infra ([project-testing](project-testing.md)) → преамбула; `applyRequest` не откатывается.

## Переиспользование и опрос сессий

- Reuse — только `src/core/session-reuse.ts`: оп-ин; sessionId последнего закрытого execution; сессия свободна в свежем реестре (неизвестный — не переиспользовать); не в архивном множестве — нечитаемое «неизвестно», никогда не «пустое» (reuse сохраняется); архивную сессию отвергает шлюз (#2068) — новая.
- Отказ — лог cardId + пропущенного sessionId, тихая замена недопустима; permission/model пинуются заново.
- probe-then-act: реестр и архив читаются свежими перед каждым шагом отправки промпта; TOCTOU-гонка признана.
- Опрос — только при `runtimeView().needsSessionState`, колонка — не причина. `sessionPollSeconds` 1..300, default 5, volatile (`src/core/poll-cadence.ts`); нечитаемый раунд удваивает с потолком 60 с, успех сбрасывает.

## Вердикт прогона

- `src/core/turn-verdict.ts` решает по всей истории ходов (свод — note): первый ход успешен — успех (позже — оператор); провал с переотдачей (`source.kind === 'retry'`) — по последнему `turn/end` после неё; иначе — сразу.
- Грейс `TURN_FAILURE_GRACE_MS` = 120 с от провала по часам доски (`TasksFlowRuntimeFaces.now`) — только для 7 кодов `CONTINUABLE_FAILURE_CODES` (перечень — в note).
- Ход, кончившийся `?`/`？`, прогон не закрывает; упавший ход — провал при любых словах. `awaiting-user` — только сверка собственного прогона: ни красного, ни `report-missing`. Ревьюер, тестировщик, resolver ответа не ждут; вопрос от ревью сессию ревьюера не продолжает никогда. Красная карточка не возвращается — только поздний отчёт ([reports](reports.md)) или человек.

## Прогон по вопросу

- Ответ вбирает задавший его прогон (`followUp`, второй execution не открывается, `continuation.absorbed`), либо открывает отдельный прогон (`reuse`/`new`), но не сессию ревьюера; идущий прогон отказывает по имени — два агента не пишут в один чек-аут.
- Секция вопроса — весь промпт: тело карточки, ожидаемый результат, контекст запуска, метки, скилы, раздел отчёта — никогда ([reports](reports.md), [open-questions](open-questions.md)); чужой сессии дают id карточки и приказ читать `tasks_flow_get`.

## Планировщик и восстановление

- Зона IANA на правиле (`ScheduleRule.timeZone`, default Host), `Intl.DateTimeFormat` в `core/schedule.ts`: gap — пропуск, неоднозначный момент — ранний; Vixie: оба ограничены (дата+день) → OR, иначе AND. Пропуски не воспроизводятся; при running — только сдвиг `nextRunAt`. Виды: `cron` (+`maxRuns`), `once` (`at`, бюджет 1, cron не пишется).
- Бюджет атомен, автор один — `openScheduled`: `runCount+1` и отказ исчерпанному в одной фиксации; предел/once — само `enabled=false` + `endedReason`. Тратят только исполнения, открытые планировщиком; ручной запуск, `permission`-отказ, занятая, недостижимый момент, остановка — нет; пропуск `once` терминален (`missed`). Включение/смена вида — сброс; правка выражения/зоны/предела — счёт сохраняется.
- Прерванные execution с sessionId наблюдаются; без id — `cancelled`, автопереотправки нет; разрешимые сворачиваются сначала, идемпотентно. Нечитаемая история после освобождения сессии — 24 опроса (~2 мин), затем провал. Доктор — тот же механизм, бюджет не тратит ([project-testing](project-testing.md)).

## Подзадачи и отображение

- `maxSubtaskDepth` 1..3, default 1; гейты существования/цикла/глубины — `src/core/subtask.ts`; одно выполнение — одна сессия.
- Permission при создании не копируется никогда; подкарточка разрешает унаследованный permission по цепочке предков с отметкой подтверждения; шлюз — только связка запускаемой карточки.
- `runLaunchWidth` 1..16, default 3, volatile (`src/core/launch-width.ts`): round-robin между run group, FIFO внутри; закрытое execution из очереди не запускается; остановка Host — `cancelled` и возврат счётчика; идущие не входят в новый run group (cron — тоже); `set-parent` идущим участникам отказывает.
- `backlog`/`todo` — только корни; остальные колонки — все (`SUBTASK_STATUSES`); переключателя «показать/скрыть» в шапке нет. Секция подзадач — только у Feature ([card-model](card-model.md)), не запускается. Fold групп — `dsh.tasksFlow.subtaskGroupFolds.v2` (v1 не мигрирует).

## Делегирование от корня (dispatcher)

- `hasOutstandingDescendants` (`src/core/subtask.ts`) форсит собственный пресет доски `tasks-flow-dispatcher` (`src/dispatcher-preset.ts`) per-execution; в `mode` — никогда; reuse пропускается, сессия новая.
- Fail-closed: нет пресета или не поднялся — отказ с именем и диагностикой; откат на одноимённый или одноназначный пресет другой доски — никогда; legacy Agent Teams (отпечаток `spawn_teammate`) — отказ до появления сессии (`LEGACY_AGENT_TEAMS_REASON`, #2031); нечитаемый реестр инструментов — «не legacy».
- В пресете намеренно нет `ask_user_question` — расписательному прогону некому отвечать.
- В разделе делегирования подкарточки с `reportResults === true` названы отдельно — итог через `tasks_flow_report` ([reports](reports.md)). Незаписанным потомкам — external-запись `initiatedBy: parent-run:*`, идемпотентно; `cancelled` родитель не пишет ничего.

## Повторный запуск

- Выполнявшей — селектор `detail.rerun` / `detail.runWithNewPrompt` (`RunAgainControl.tsx`), не выполнявшей — `detail.run`. Новый промпт: сначала `updateTask` патчем `{ prompt }`, затем `rerunTask`; пустой/отказ записи — не запускает; `promptSnapshot` прошлых записей не переписывается. Текст редактируется между запусками: неархивированная, без открытого выполнения (`canEditTaskContent`); вложения заморожены ([attachments](attachments.md)).

## История и обоснование

Notes в `.agents/notes/implemented/`: 2026-09-08-task-board-session-reuse, 2026-12-11-task-board-requeued-run-keeps-its-verdict, 2026-12-13-question-scoped-continuation-runs, 2026-09-29-task-board-schedule-time-zone, 2026-10-09-task-board-one-shot-and-run-budget, 2026-12-09-task-board-run-again-modes, 2026-09-24-task-board-subtasks, 2026-10-16-task-board-run-launch-admission, 2026-12-07-tasks-flow-own-dispatcher-preset
