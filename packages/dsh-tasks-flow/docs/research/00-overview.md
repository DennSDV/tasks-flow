# Task-Board-SDV — сводный обзор проекта

> **Исторический документ.** Отчёт написан по проекту в прежней идентичности
> «Task-Board-SDV» и сохраняет исходные пути и имена как доказательную базу.
> С 2026-12-07 плагин переименован в **Tasks Flow** (`@local/dsh-tasks-flow`).
> Карта соответствий: пакет `dsh-task-board` → `dsh-tasks-flow`, npm
> `@linxin666/dsh-client-ui-task-board-sdv` → `@local/dsh-tasks-flow`, строка
> загрузчика `ui-task-board-sdv` → `ui-tasks-flow`, корень проекта
> `D:\AI\DSH_Plugins\task-board-sdv` → `D:\AI\DSH_Plugins\tasks-flow`,
> монорепозиторий `dsh-web` → `tasks-flow-web`, агентские инструменты
> `task_board_sdv_*` → `tasks_flow_*`, сервис `taskBoardSdv` → `tasksFlow`,
> HTTP-префикс `/api/task-board-sdv` → `/api/tasks-flow`, каталог реестра
> `$DSH_HOME/task-board-sdv/` → `$DSH_HOME/tasks-flow/`.
> Ключи браузерного хранилища: `dsh.taskBoard.sdv.*` → `dsh.tasksFlow.*`,
> `dsh-task-board-sdv.*` → `dsh-tasks-flow.*`. Ключ апстримной доски
> `dsh.taskBoard.v1` остаётся **её**: наша доска его не читает и не пишется,
> её собственный ключ — `dsh.tasksFlow.v1`.
> Актуальная идентичность: `.agents/notes/implemented/architecture/2026-12-07-tasks-flow-identity.md`
> в монорепозитории; актуальный runbook: `docs/parallel-install-runbook.md`.

Свод шести исследовательских отчётов по проекту `Task-Board-SDV` (SDV-форк плагина
`@linxin666/dsh-client-ui-task-board` из семейства `dsh-web`), с перепроверкой спорных
утверждений по первичным источникам.

| Параметр | Значение |
|---|---|
| Корень проекта | `D:\AI\DSH_Plugins\task-board-sdv\` |
| Монорепозиторий форка | `D:\AI\DSH_Plugins\task-board-sdv\dsh-web\` |
| Плагин форка | `dsh-web/packages/dsh-task-board/` → `@linxin666/dsh-client-ui-task-board-sdv@0.4.22` |
| Ветка | `sdv/v0.4.22` (HEAD = `4c078ab90` = тег `v0.4.22` = `origin/sdv/v0.4.22`) |
| Дата свода | 2026-12-07 |
| Источники | `docs/research/01…06-*.md`, `README.local.md`, `docs/parallel-install-runbook.md`, код форка, установленный SDK, профиль `web` |

**Условные обозначения ссылок:**
`SDK:` — установленный DSH `C:\Users\Denis\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\`;
`dsh-web/…` — монорепозиторий форка; `путь:строка` — ссылка на конкретное место первоисточника.
Пометка **«не проверено»** означает, что утверждение не удалось подтвердить чтением первоисточника
в этой сессии.

---

## 1. Назначение проекта и его место в экосистеме DSH

### 1.1. Что это

`packages/dsh-task-board` — **host-авторитетная многостолбцовая доска задач** для Web GUI DSH.
Задачи выполняются через настоящие DSH-сессии; браузер — асинхронное представление над
host-сервисом и источник команд. Форк SDV отличается от upstream **только пространствами имён**
(суффикс `-sdv` / `sdv`), а не функционально: тот же код с переименованными npm-пакетом,
id строки загрузчика, cordis-сервисом, HTTP-префиксом, именами агент-инструментов, namespace
локализации и настроек, слотами расширений, id панели, каталогом реестра на диске и ключами
`localStorage`.

Первоисточник: `dsh-web/packages/dsh-task-board/package.json:3` («Host-authoritative task board
for the DSH Web GUI with real session execution, Host cron scheduling, … SDV fork: namespaced so
it installs beside the upstream task board without clashing with it»);
`dsh-web/packages/dsh-task-board/src/index.ts:1-8`; отчёт **01**, §1.

### 1.2. Место в экосистеме DSH

```
dsh.profile.bundles (профиль)
  └─ dsh.bundle.patch → cordis.patch.yml → строка { id: ui-task-board-sdv, name: '@linxin666/dsh-client-ui-task-board-sdv' }
        ├─ host: import(name) → exports "." → src/index.ts → apply(ctx) → provide/routes/tools/systemPrompt
        └─ client: dsh.client.platform=web + exports "./client" → /plugins/.../client.js
              → window.__ModuleLoader__.load → src/client/index.ts apply → locale/service/settings-card/panel
```
(отчёт **01**, §3.4)

Плагин — **самостоятельный cordis bundle**, монтируемый без правок исходников DSH
(`dsh-web/packages/dsh-task-board/AGENTS.md:3`; `dsh-web/AGENTS.md` — «Never modify a DSH source
checkout»). Host-половина публикует cordis-сервис `taskBoardSdv`, HTTP-префикс
`/api/task-board-sdv`, восемь model-visible инструментов `task_board_sdv_*` и секцию системного
промпта `plugin:task-board-sdv` (order 205). Browser-половина публикует одноимённый клиентский
сервис `taskBoardSdv`, регистрирует панель в слотах `sidebar.panellist` и `main`, карточку настроек
и namespace локализации `task-board-sdv`
(`src/core/extension.ts:26`, `src/protocol.ts:53`, `src/host/agent-tools.ts:70-79`,
`src/tool-surface.ts:38`, `src/client/index.ts:58,176,199,204-214`).

### 1.3. Почему существует форк

Форк существует, чтобы **доска SDV жила рядом с оригиналом в одном профиле DSH** без конфликтов.
Оригинал (`@linxin666/dsh-client-ui-task-board@0.4.22`) уже стоит в профиле `web`; глобальные
пространства имён в DSH — общие на профиль, поэтому любое совпадение в них даёт тихий отказ
(значение пропадает, а не падает): id строки загрузчика, имя npm-пакета, cordis-сервис,
агент-инструменты, namespace локализации, слоты, HTTP-префикс, каталог данных на диске, ключи
`localStorage`, id панели, namespace настроек, порядок секций инструментов
(`docs/parallel-install-runbook.md:34-52`).

Форк разводит **все** эти пространства суффиксом `-sdv`
(`README.local.md:74-85`; полная таблица из 21 строки — `docs/parallel-install-runbook.md:58-81`;
сводная таблица переименований — отчёт **01**, §5.3).

**Что форк НЕ меняет:** функциональность ядра (ledger, runner, cron, протокол, UI-компоненты,
расписания, домен) — код 1:1 с upstream; меняются только имена. Пакеты-расширения
(`github`/`team`/`ssh`/`remote`) к форку **не подключены** и расширяют оригинальную доску —
см. §5.

### 1.4. Ограничения «родного» плагина (решено форком)

| Ограничение upstream | Решение в форке | Ссылка |
|---|---|---|
| Форк не собран → browser-half пуст | `pnpm build` обязателен до `dsh plugin add` (link: не выполняет `prepare`) | `docs/parallel-install-runbook.md:145,235`; отчёт **01**, §7.2 |
| Совпадение id строки = молчаливая потеря плагина | форк забирает id `ui-task-board-sdv`, upstream сохраняет `ui-task-board` | `SDK:cordis-plugin-loader/src/config/group.ts:86-104`; `packages/dsh-task-board/cordis.patch.yml:13-15` |
| Реестр — single-writer с lock-файлом | каталог форка `$DSH_HOME/task-board-sdv/` | `src/host-ledger.ts:565` |
| Пробный инстанс отнимет реестр у пользователя | пробный прогон обязан иметь свой `DSH_HOME` | `docs/parallel-install-runbook.md:237`; `dsh-web/AGENTS.md` |

---

## 2. Карта модулей

### 2.1. Правило зонирования

Три зоны, зафиксированные в `dsh-web/packages/AGENTS.md` («host / client 半区分层»):
`src/index.ts` — host-половина; `src/client/` — browser-половина; `src/core/` — общая чистая логика,
компилируемая в обе программы без cordis и без рантайм-импортов `@deepseek-ai/*`
(единственный SDK-импорт в `src/core/extension.ts:14` — `import type`; отчёт **03**, §9 п.11).

Фактический состав (пересчитано на диске, совпадает с отчётом **01**, §2):

| Слой | Директория | Файлов | Назначение |
|---|---|---:|---|
| host | `src/` (корень) | 14 | entry host-половины, реестр, маршруты, runner, протокол, питание, общие host-модули |
| host | `src/host/` | 5 | агент-инструменты, вложения, реестр расширений, допуск запуска, dispatch в LLM |
| core | `src/core/` | 22 | чистая логика: контроллер, задачи, cron, подзадачи, разрешения, каталог моделей, wire-проекция |
| core | `src/core/use-cases/` | 7 | чистые переходы над леджером (create/update/delete/archive/tag/parent/schedule) |
| client | `src/client/` | 25 | монтирование в GUI: панель, настройки, локализация, HTTP-транспорт, сервис расширений |
| client | `src/client/board/` | 24 | React-компоненты доски (карточки, модалки, формы) |

### 2.2. Host-слой — таблица «файл → ответственность»

| Файл | Ответственность | Ключевые строки |
|---|---|---|
| `src/index.ts` | Entry host-половины: конфиг, `inject`, cordis-сервис, HTTP-маршруты, агент-инструменты, секция системного промпта, hot-update volatile-полей | `src/index.ts:41` (`SECTION_ORDER`), `:44` (`DEFAULT_PROXY_TOKEN_ENV`), `:46` (`inject`), `:49` (`TASK_BOARD_GUIDANCE`), `:209-225` (схема `Config`), `:621-645` (создание сервиса и `host.start()`), `:659-668` (`ctx.provide`), `:676-716` (8 инструментов), `:743-771` (7 маршрутов), `:781-810` (`sync()` и секция `plugin:task-board-sdv`) |
| `src/host-service.ts` | Оркестратор: снимок, apply, запуск, опрос сессий, планировщик, питание, таймеры | `src/host-service.ts:500` (`snapshot`), `:607` (`applyVerified`), `:664` (`applyBoardAction`), `:776` (`launch`), `:1080` (`reconcileExecutions`), `:1175-1236` (расписание), `:1312-1348` (таймеры) |
| `src/host-ledger.ts` | Авторитетный учёт: lock-файл, атомарная запись, миграции схемы, карантин повреждённого файла | `src/host-ledger.ts:501` (`HostTaskLedger`), `:565` (каталог `$DSH_HOME/task-board-sdv`), `:814` (`applyRequest`), `:1204` (`apply`), `:1569` (`startRun`), `:1836` (миграция), `:1993` (атомарный commit) |
| `src/host-runner.ts` | Сессии: пины workspace/preset/permission/model, постановка Prompt, инспекция и вердикт | `src/host-runner.ts:459` (`HostExecutionRunner`), `:520` (`launch`), `:729` (`pinAndPrompt`), `:888` (`inspect`), `:327` (`promptText`) |
| `src/host-routes.ts` | 7 HTTP-маршрутов + fence доверия (`isTrustedTaskBoardRequest`) | `src/host-routes.ts:235` (fence), `:300` (`makeTaskBoardRoutes`), `:311,320,353,415,459,472,517` (маршруты), `:549-554` (`auth: 'anonymous'`) |
| `src/host/agent-tools.ts` | 8 model-visible инструментов `task_board_sdv_*` | `src/host/agent-tools.ts:70-79` (список имён), `:302` (`buildTaskBoardTools`) |
| `src/host/extension-registry.ts` | Реестр провайдеров, capability face, перехват запуска, события расширений | `src/host/extension-registry.ts:254`, `:331` (проверка `apiVersion`), `:384` (`interceptLaunch`), `:567` (сборка face) |
| `src/host/attachments.ts` | Загрузка, проверка и разрешение вложений, пред-проверка изображений | `src/host/attachments.ts:41`, `:259`, `:299`, `:377` (`verifyAttachments`), `:635` (`assertRouteAcceptsImages`) |
| `src/host/launch-admission.ts` | Очередь допуска запусков (ширина, FIFO в группе, круг между группами) | `src/host/launch-admission.ts:69` (`enqueue`), `:107` |
| `src/host/llm-dispatch.ts` | Одноразовый вызов модели через `prepareCall` | `src/host/llm-dispatch.ts:67` |
| `src/host-ai.ts` | Разбор вставленного текста в черновик карточки (`parseTaskDraft`) | `src/host-ai.ts:117` |
| `src/host-spend.ts` | Собственный учёт суточного расхода токенов доски (своя база `tasks-flow/spend-ledger.json`) | `src/host-spend.ts:106,123,145` |
| `src/power-inhibitor.ts` | Опциональная защита от засыпания ОС (по умолчанию выкл.) | `src/power-inhibitor.ts:9,37,70` |
| `src/protocol.ts` | Единственный источник wire-форматов: версии схемы, снимок, действия, конверт, префикс API | `src/protocol.ts:15` (schema v7), `:40-46` (мигрируемые версии), `:53` (префикс), `:81-134` (снимок), `:147-152` (SSE-кадр), `:188-246` (действия/конверт), `:513-519` (`parseActionEnvelope`) |
| `src/dsh-home.ts`, `src/mount-once.ts`, `src/loopback.ts`, `src/http.ts`, `src/tool-surface.ts` | **Сгенерированные копии** `shared/host/` — см. §2.5 | шапки `:1` каждого файла |

### 2.3. Core-слой — таблица «файл → ответственность»

| Файл | Ответственность | Ключевые строки |
|---|---|---|
| `src/core/tasks.ts` | Модель задачи, статусы, переходы, инварианты, правило расписания | `src/core/tasks.ts:13` (статусы), `:16` (`ExecutionOutcome`), `:70-156` (`ExecutionRecord`), `:163` (`EXECUTION_HISTORY_LIMIT = 20`), `:192-217` (коды причин остановки/пропуска), `:227-278` (`ScheduleRule`), `:319-330` (`TaskFreeze`), `:432-560` (`TaskRecord`), `:679-681` (ручной статус ≠ execution), `:723` (`hasOpenExecution`), `:878-882` (`settledStatus`) |
| `src/core/controller.ts` | Оркестрация use-cases, зеркало Host-снимка, очередь действий | `src/core/controller.ts:85` (`TASK_BOARD_PANEL_ID = 'task-board-sdv'`), `:860-870` (`onRemoteEvent`), `:937-954` (`acceptRemote`) |
| `src/core/extension.ts` | **Единственный источник истины** по контракту расширений: сервис, версия, слоты, capability face | `src/core/extension.ts:14` (единственный SDK-импорт в `core/` — `import type`), `:26` (`TASK_BOARD_SERVICE_NAME = 'taskBoardSdv'`), `:33` (`TASK_BOARD_API_VERSION = 1`), `:41-51` (4 слота), `:54-59` (`TASK_BOARD_EXTENSION_SEATS`), `:67,75,78` (лимиты), `:276-287` (`TaskBoardSessionsFace`), `:360-368` (`TaskBoardLaunchFace`), `:418-443` (host-face), `:446-473` (`TaskBoardExtension`), `:514-528` (client-face) |
| `src/core/subtask.ts` | Родословная, гейты связи, наследование целей исполнения | `src/core/subtask.ts:15-19` (лимиты глубины), `:164-182` (`checkParentLink`), `:257` (`TASKS_FLOW_PRESET_ID`), `:365-367` (`effectiveTaskPermission`), `:369-417` (`resolveExecutionTargets` — наследование) |
| `src/dispatcher-preset.ts` | Собственный пресет-диспетчер доски: id, persona-промпт, строки состава, регистрация в реестре пресетов хоста | `src/dispatcher-preset.ts` (`TASKS_FLOW_PRESET_ID`, `TASKS_FLOW_PRESET_PROMPT`, `TASKS_FLOW_PRESET_PLUGINS`, `declareDispatcherPreset`) |
| `src/core/store.ts` | **Legacy v1** браузерный бэкенд (собственный ключ доски `dsh.tasksFlow.v1`) — только для одноразового импорта и тестов; чужой ключ (`dsh.taskBoard.v1`) не читается и не пишется | `src/core/store.ts:1-18` (шапка), `:55` (ключ), `:254` (`parseLedger` — «сломанное подполе → не карточка») |
| `src/core/schedule.ts` | Cron-парсер (5 полей, Vixie-семантика) и вычисление следующего срабатывания в IANA-зоне | `src/core/schedule.ts:51-57` (диапазоны), `:94-114` (`Intl`, не `Date`), `:138-161` (DST), `:198-227` (`parseCron`), `:254` (горизонт 5 лет) |
| `src/core/use-cases/*.ts` | 7 чистых переходов над леджером (create/update/delete/archive/tag/parent/schedule) | `task-create.ts:42`, `task-update.ts:104`, `task-delete.ts:29`, `task-archive.ts:42,74`, `task-tag.ts:58,102`, `task-parent.ts:40`, `task-schedule.ts:58,186,234` |
| `src/core/wire-projection.ts` | Единственная точка вырезания учётных данных из исходящей проекции | `src/core/wire-projection.ts:25-39` (ключи), `:79-81` (`projectSnapshotForWire`) |
| `src/core/card-defaults.ts` | Разрешение целей новой карточки («выбор > источник > дефолт») | `src/core/card-defaults.ts:11-16`, `:87-132` |
| `src/core/handover.ts` | Пакет передачи + гейт подтверждения повышенной привязки | `src/core/handover.ts:21-32`, `:127-132` |
| `src/core/freeze-snapshot.ts` | Разбор формата `<<<FREEZE … >>>FREEZE` и защитный гейт | `src/core/freeze-snapshot.ts:10,54-62,105,152` |
| `src/core/attachment.ts` | Метаданные вложений и лимиты (8 шт. / 10 MiB / 32 MiB) | `src/core/attachment.ts:27-51,96-148` |
| `src/core/model-catalog.ts`, `reasoning-effort.ts`, `session-reuse.ts`, `workspace-target.ts`, `spend-budget.ts`, `poll-cadence.ts`, `launch-width.ts`, `degraded-reason.ts`, `execution-summary.ts`, `package-name.ts` | Нормализация каталога моделей, уровня размышления, правила переиспользования сессии, выбора workspace, бюджеты, темп опроса, ширина запуска, разбор «деградировавшей» записи, итоговый текст прогона, имя npm-пакета | `src/core/package-name.ts:14` (`TASK_BOARD_PACKAGE`), `poll-cadence.ts:14`, `launch-width.ts:20`, `spend-budget.ts:14` |

### 2.4. Client-слой — таблица «файл → ответственность»

| Файл | Ответственность | Ключевые строки |
|---|---|---|
| `src/client/index.ts` | Entry browser-половины: apply, locale, сервис, карточка настроек, панель, модел-опции, workspace-опции | `src/client/index.ts:58` (`NS='task-board-sdv'`), `:69-77` (`TASK_BOARD_ENTRY_IDS`), `:153` (`inject`), `:159` (`apply`), `:176` (locale), `:199` (`ctx.provide('taskBoardSdv')`), `:204-214` (`installPluginCard`), `:264-434` (`mountUi`), `:412` (`registerTaskBoardPanel`), `:474-483` (`bindSettingsForm`) |
| `src/client/native-panel.tsx` | Регистрация иконки боковой панели и страницы доски через `ctx.slots.inject` | `src/client/native-panel.tsx:49`, `:85` (`data-dsh-plugin`, `data-dsh-taskboard-sdv-view`), `:116-136` (инъекции слотов) |
| `src/client/host-api.ts` | HTTP-транспорт к `/api/task-board-sdv/*`, классификация ошибок, ключи `localStorage` | `src/client/host-api.ts:25` (префикс без ведущего `/`), `:35-37` (ключи импорта), `:52-68` (классы отказа), `:227` (транспорт), `:344` (загрузка), `:378` (SSE) |
| `src/client/service.ts` | Клиентская cordis-служба расширений `taskBoardSdv` | `src/client/service.ts:28,67-99` |
| `src/client/locales.ts` | Словари `zh` (источник истины) + `en` (зеркало, типизировано), `t()` | `src/client/locales.ts:9,409,811,817,838` |
| `src/client/apply-guard.ts` | Защита от двойного apply (`__dshTaskboardSdvApplied`) | `src/client/apply-guard.ts:17,21-35` |
| `src/client/TaskBoardSettingsCard.tsx` | Карточка настроек доски: 12 полей + блок питания + секция провайдеров | `src/client/TaskBoardSettingsCard.tsx:249,305,328,350` |
| `src/client/seats.tsx` | React-контекст четырёх провайдерских мест + граница изоляции ошибок | `src/client/seats.tsx:48-51,62-84` |
| `src/client/board/TaskBoard.tsx` | Корневая доска: колонки, архив, фильтры, группы, перетаскивание | `src/client/board/TaskBoard.tsx:55,75,128,328` |
| `src/client/board/TaskCard.tsx` | Элемент колонки, форматирование времени, `data-dsh-part` | `src/client/board/TaskCard.tsx:35,51,224,332` |
| `src/client/board/TaskDetail.tsx` | Полный вид карточки; кнопка Run/Rerun (`controller.rerunTask`) | `src/client/board/TaskDetail.tsx:784` (компонент), `:1100` (вызов `rerunTask`) |
| `src/client/board/NewTaskModal.tsx` | Создание / дублирование / подзадача, AI-разбор, вложения, расписание; запуск сразу после создания | `src/client/board/NewTaskModal.tsx:28` (пропсы), `:65` (компонент), `:380` (`controller.runTask`), `:498` (блок AI-разбора) |
| `src/client/board/AttachmentField.tsx` | Вложения: staging локально, загрузка при сохранении | `src/client/board/AttachmentField.tsx:27` (`StagedAttachment`), `:49` (`AttachmentSelection`), `:70` (`DEFAULT_ATTACHMENT_LIMITS`), `:154` (компонент) |
| `src/client/board/overlay.tsx` | `usePresence` + `useDialog`, стек модалок | `src/client/board/overlay.tsx:24-29,73-82,184` |
| `src/client/board/card-view.ts`, `source-group.ts`, `status-key.ts`, `model-options.ts`, `preset-roster.ts`, `preset-label.ts`, `parse-model-pref.ts` | Чистые выводы для рендера, группировка по провайдеру, мапа статусов, модельные опции, лента пресетов, подписи, предпочтение модели разбора | `card-view.ts:32,64,98,171,187`, `source-group.ts:12,31` |
| `src/client/schedule-presets.ts`, `schedule-zone.ts` | Cron-пресеты и инвентарь IANA-зон | `src/client/schedule-presets.ts:8`, `src/client/schedule-zone.ts:34,225` |
| `src/client/PluginSettingsCard.tsx`, `settings-form.ts`, `settings-entry-form.ts`, `plugin-card-seat.ts`, `SegmentGroup.tsx`, `RangeBubble.tsx`, `body-mutations.ts`, `telemetry.ts`, `main-session.ts`, `settings-card.module.css` | **Сгенерированные копии** `shared/client/…` — см. §2.5 | шапка `:1` каждого файла |

### 2.5. `shared/` — роль и правило

`dsh-web/shared/` — **единственный факт-источник кросс-пакетных модулей**. Копии в пакетах
генерируются `scripts/sync-shared.mjs` (MANIFEST — единственный источник правды о том, что
копируется), коммитятся, и **править их руками нельзя** — шапка каждой копии содержит запрет
(`src/http.ts:1`, `src/loopback.ts:1`, `src/tool-surface.ts:1`, `src/client/settings-form.ts:1` и др.;
`dsh-web/packages/AGENTS.md`; отчёт **05**, §4.3).

| Модуль `shared/` | Роль | Потребитель в форке |
|---|---|---|
| `shared/host/http.ts` | Ограниченное чтение JSON, `writeJson`, `withIdentityEncoding` | `src/http.ts` |
| `shared/host/mount-once.ts` | Guard «одна загрузка на пакет в процессе», очередь отказов | `src/mount-once.ts` |
| `shared/host/loopback.ts` | Fence доверия: loopback-сокет/хост, same-origin, forwarded-запросы | `src/loopback.ts` |
| `shared/host/tool-surface.ts` | Порядок секций системного промпта (полоса форка `task-board-sdv: 205`) | `src/tool-surface.ts` |
| `shared/host/dsh-home.ts` | Разрешение `$DSH_HOME` (env → `~/.dsh`) | `src/dsh-home.ts` |
| `shared/client/settings/plugin-card-seat.ts` | Выбор места карточки настроек (семейное vs официальное) | `src/client/plugin-card-seat.ts` |
| `shared/client/settings/settings-form.ts`, `PluginSettingsCard.tsx`, `settings-entry-form.ts`, `settings-card.module.css` | Модель формы и обвязка карточки настроек | `src/client/*` |
| `shared/client/telemetry.ts`, `body-mutations.ts`, `main-session.ts`; `shared/client/settings/SegmentGroup.tsx`, `RangeBubble.tsx` | Телеметрия, общий MutationObserver, вывод session главного вида, UI-примитивы | `src/client/*` |
| `shared/vitest.setup.ts` | Shim `window.__ModuleLoader__` + починка `localStorage` | `vitest.setup.ts` (шапка: «Generated by scripts/sync-shared.mjs») |
| `shared/tsdown.client.ts`, `shared/web-platform.ts` | Единственный пресет сборки и seed-таблица платформенных модулей | сборка всех пакетов |

Форк **не** потребляет: `shared/host/pair-access.ts`, `shared/host/connection-trust.ts`,
`shared/host/run-guarded.ts`, `shared/host/detached-work.ts`, `shared/host/console-output.ts`,
`shared/client/settings/web-extension-page.ts` — копий этих модулей в
`packages/dsh-task-board/src/` нет (проверено листингом каталога; отчёт **05**, §4.3).

Полный перечень копируемых модулей — MANIFEST в `scripts/sync-shared.mjs` (24 источника,
строки `:54-275`).

**Гейт дрейфа:** `pnpm sync-shared:check` (в CI — внутри `pnpm test:scripts`); отчёт **06**, §3.12.

---

## 3. Сквозные сценарии

### 3.1. Сценарий A — «карточка создана → запущена → вердикт»

**A.1 Создание (UI).**
`NewTaskModal` → `controller.createTaskConfirmed` → `HttpTaskBoardHostTransport.action`
(`src/client/host-api.ts:255`) → `POST /api/task-board-sdv/action` с конвертом
`{ requestId, action, initiator? }` (`src/protocol.ts:237`, `src/host-routes.ts:320`).

**A.2 Разбор и проверка (Host).**
`parseActionEnvelope` (`src/protocol.ts:513`) → `service.applyVerified`
(`src/host-service.ts:607`) → проверка вложений против официального хранилища
(`src/host-service.ts:622`, `src/host/attachments.ts:377`) → `applyBoardAction`
(`src/host-service.ts:664`) → гейты: неизвестный `kind` отклоняется (`src/host-service.ts:643`),
бюджет расхода для `run`/`rerun`/`rework` (`src/host-service.ts:679`, `assertSpendCap`
`src/host-service.ts:710`).

**A.3 Открытие исполнения.**
`ledger.applyRequest` (`src/host-ledger.ts:814`, идемпотентность по `requestId` → sha256 действия)
→ `apply` (`src/host-ledger.ts:1204`) → `startRun` (`src/host-ledger.ts:1569`).
Здесь же — **единственная точка перехвата запуска** `launchGate`
(`src/host-ledger.ts:1585`, установлен в `src/host-service.ts:415` на
`extensions.interceptLaunch`). Ответы провайдера: `undefined` — обычный запуск; `local` — запуск
с преамбулой; `external` — колонка `running`, но без execution-записи и без сессии
(`src/host-ledger.ts:1592`); `refuse` — отказ с кодом (`src/host-ledger.ts:1586`).

**A.4 Наследование и допуск.**
Корневая карточка без `workspaceId` наследует рабочий каталог сессии-инициатора
(`src/host-service.ts:585`, `withInheritedWorkspace`). Далее `dispatchRuns`
(`src/host-service.ts:1252`) → `enqueueLaunch` (`src/host-service.ts:1270`) →
`LaunchAdmissionQueue.enqueue` (`src/host/launch-admission.ts:69`); ширина — `runLaunchWidth`
(1..16, по умолчанию 3, `src/core/launch-width.ts:20`), очередь круговая между run-группами,
FIFO внутри группы.

**A.5 Запуск сессии.**
`host-service.ts:776` → `runner.launch` (`src/host-runner.ts:520`):
- карточка с незавершёнными потомками принудительно идёт под собственный пресет
  доски `tasks-flow-dispatcher` (`src/host-service.ts:869`,
  `TASKS_FLOW_PRESET_ID`); сам пресет объявлен в `src/dispatcher-preset.ts` и
  регистрируется в реестре пресетов хоста через `ctx.agentPresets.register`,
  поэтому доска не зависит от чужого пресета и падает закрыто, а не откатывается
  на чужой;
- решение о переиспользовании сессии (`reuseSessionFor`, `src/host-service.ts:966`; архивный
  запрет — `src/host-service.ts:1048`);
- fail-closed: нет workspace → `MISSING_WORKSPACE_REASON` (`src/host-runner.ts:611`); неизвестный
  пресет → отказ (`:557-568`); legacy Agent Teams → `LEGACY_AGENT_TEAMS_REASON` (`:577`);
- `session/create` + `session/rename` (`:612`, `:619`); `pinAndPrompt` (`:729`): `/permission`
  (`:738`), выбор модели и reasoning (`:781`), пред-проверка изображений (`:778`), разрешение
  вложений (`:803`), затем `session/prompt` (`:805`);
- текст Prompt собирается в `promptText` (`src/host-runner.ts:327`): `launchPreamble` → теги →
  вложения → handover → расписание → диспетчеризация потомков → rework → тело карточки;
- сессия привязывается к execution немедленно: `onSession` (`src/host-service.ts:837`) →
  `ledger.attachSession` (`src/host-ledger.ts:1171`).

**A.6 Наблюдение и вердикт.**
Таймер опроса (`src/host-service.ts:435`), период `sessionPollSeconds` (по умолчанию 5 с,
1..300, `src/core/poll-cadence.ts:14`). `pollSessions` (`src/host-service.ts:910`) сначала
спрашивает `ledger.runtimeView()` (`src/host-ledger.ts:667`): если `needsSessionState` ложно, доска
не читает roster вовсе (`:918`) — «idle board does not poll». Далее `runner.listRunning()`
(`src/host-runner.ts:849`) → `ledger.finalizeReadyRuns()` (`src/host-ledger.ts:1680`) →
`reconcileExecutions` (`src/host-service.ts:1080`) → `runner.inspect` (`src/host-runner.ts:888`):
читается история сессии (`session/follow` + `session/page`, до `HISTORY_PAGE_LIMIT = 100` страниц,
`src/host-runner.ts:153`), ищется событие `turn/end`; **успех — только `completed`**
(`src/host-runner.ts:409,999`).

**A.7 Запись вердикта.**
`settleAndNotify` (`src/host-service.ts:1120`) → `ledger.settle` (`src/host-ledger.ts:1062`) →
событие провайдерам `emitExecutionSettled` (`src/host/extension-registry.ts:448`). Если историю
не удаётся прочитать `UNREADABLE_SETTLE_POLLS = 24` раза подряд (~2 мин), execution закрывается
как `failed` (`src/host-service.ts:49,1142`). Ошибка одного опроса не завершает работу: задержка
удваивается до `POLL_FAILURE_MAX_BACKOFF_MS = 60_000` (`src/host-service.ts:30,1340`).

**A.8 Вывод колонки.**
Колонку выводит **единственная** функция `settledStatus` (`src/core/tasks.ts:878-882`):
`running → done` (кроме карточек с активным расписанием → `todo`), `running → failed`,
отмена → прежний статус. Ручная установка `done`/`failed` **не создаёт** execution
(`src/core/tasks.ts:679-681`).

### 3.2. Сценарий B — «расписание»

1. Вооружение: ближайшая цель из `ledger.nextArmedRunAt` (`src/host-ledger.ts:727`) →
   `armSchedule` (`src/host-service.ts:1191`); таймер длиннее `MAX_TIMER_DELAY_MS` перевооружается
   сегментами (`src/host-service.ts:40`).
2. Срабатывание: `onScheduleFire` (`src/host-service.ts:1210`); опоздание больше
   `RECOVERY_TOLERANCE_MS = 60_000` трактуется как «возобновление», а не как нормальное
   срабатывание (`src/host-service.ts:38,1215`).
3. Открытие прогона: `openScheduled` (`src/host-ledger.ts:874`) — **единственный владелец счётчика
   запусков**. Отказ по правам, занятости или бюджету расхода **не тратит** бюджет
   (`src/host-ledger.ts:891,901,905`); пропущенные во время простоя окна не воспроизводятся
   (`skipMissed`, `src/host-ledger.ts:1010`).
4. Правило: `ScheduleRule` (`src/core/tasks.ts:227-278`) — `mode: 'cron' | 'once'`, `cron` (5 полей),
   `at` (ms epoch), `timeZone` (IANA), `maxRuns`, `runCount`, `endedReason`, `skippedReason`.
   Причины остановки/пропуска — стабильные коды `fired | limit | no-target | missed | busy |
   permission | launch-failed` (`src/core/tasks.ts:192-214`).
5. Семантика времени: стенные часы читаются через `Intl.DateTimeFormat` в явной зоне
   (`src/core/schedule.ts:20-22,94-114`), «дыра» spring-forward пропускается (`:138-161`),
   неоднозначность fall-back разрешается **более ранним** моментом (`:152-159`); день/неделя по
   Vixie (оба поля ограничены → OR, иначе AND) (`src/core/schedule.ts:303-309`).
6. Возврат списанного прогона при сбое запуска: `applyScheduleRefund`
   (`src/core/use-cases/task-schedule.ts:186`) → `refundScheduledOccurrence`
   (`src/host-ledger.ts:991`).
7. В расписании успешный прогон возвращает карточку в `todo`, а не в `done`
   (`src/core/tasks.ts:879`).

### 3.3. Сценарий C — «расширение / слот»

**C.1 Регистрация провайдера.**
Провайдер вызывает `ctx.provide`-сторону доски: `registerExtension` (идемпотентно по id, проверка
`apiVersion` — `src/host/extension-registry.ts:322-340`; несовпадение версии видно отклоняется,
доска продолжает обслуживать остальных — `:331-335`). Контракт: `src/core/extension.ts:446-473`
(`id`, `apiVersion`, `enabled?`, `start?`, `stop?`, `handleAction?`, `describeTask?`, `describeRun?`).

**C.2 Capability face.**
Сборка — `src/host/extension-registry.ts:566-613`. Провайдер видит:
`tasks.{list,get,create,patchContent,setStatus,linked}` (+ инкрементальный `tasks.rework`),
`integration.{read,write}`, `events.{onStatusChanged,onExecutionSettled,onTaskDeleted}`,
`publish(summary)`, `registerTool(definition)`, а также **необязательные** `sessions?.followUp`
и `launch?.intercept` (`src/core/extension.ts:276-287` — `TaskBoardSessionsFace`, `:360-368` —
`TaskBoardLaunchFace`, `:403-411` — `TaskBoardEventFace`, `:418-443` — `TaskBoardExtensionHost`).
`HostTaskLedger` в сервисную поверхность **не входит** (`src/host/extension-registry.ts:575`).

**C.3 Перехват запуска.**
`launch?.intercept(handler)` — единственный гейт (`src/host/extension-registry.ts:384-403`),
спрашивается в `startRun` до создания сессии; четыре триггера — `manual | rerun | schedule | tool`
(`src/core/extension.ts:299`). Первое решение провайдера побеждает; исключение провайдера
трактуется как «не моё» (`src/host/extension-registry.ts:392`).

**C.4 Слоты (seats) — четыре глобальных ключа.**
`task-board-sdv.detail.section`, `.settings.section`, `.card.decoration`, `.compose.section`
(`src/core/extension.ts:41-51`; список — `TASK_BOARD_EXTENSION_SEATS`, `:54-59`).
Объявлены в **трёх** местах, которые обязаны двигаться вместе:
`src/client/index.ts:108-125` (типы `declare module '@deepseek-ai/dsh-client-ui-slots'`),
`src/client/native-panel.tsx:130-134` (`children` записи `main`),
`src/client/index.ts:211` (`children` карточки настроек). Потребитель — `src/client/seats.tsx:48-51`;
ошибки провайдера изолируются `TaskBoardSeatBoundary` (`src/client/seats.tsx:62-76`).

**C.5 Обмен через wire.**
Единственный канал — обобщённое действие `{ kind: 'extension-action', extensionId, action,
taskId?, payload? }` (`src/protocol.ts:235`); словаря провайдеров в протоколе доски нет.
Ограничения: 64 KiB на payload, глубина 64, текст ≤ 4000 символов
(`src/core/extension.ts:67,75,78`).

**C.6 Исходящая проекция.**
Всё, что уходит из Host, проходит через `projectSnapshotForWire`
(`src/core/wire-projection.ts:79-81`): ключи `leaseToken`, `lease_token`, `token`, `secret`,
`password`, `apiKey`, `credential` вырезаются на любой глубине, сравнение по **целому** ключу,
регистронезависимо (`:25-39`). Реестр хранит значение дословно; провайдер забирает его только
через `integration.read` или напрямую на стороне Host (`:9-12`).

### 3.4. Сценарий D — «установка в профиль»

**D.1 Подготовка.**
`pnpm --filter @linxin666/dsh-client-ui-task-board-sdv build` (`package.json:45`:
`tsc -b tsconfig.build.json && tsdown`) — **обязательно до установки**: `link:` не ставит
зависимости и не выполняет `prepare`, поэтому без `build` плагин поднимется с пустым browser-half
(`docs/parallel-install-runbook.md:145,235`; `packages/dsh-task-board/.gitignore:2` — `lib/` не в git).

**D.2 Установка.**
```sh
dsh plugin --profile web add link:D:\AI\DSH_Plugins\task-board-sdv\dsh-web\packages\dsh-task-board
dsh plugin --profile web list
```
(`README.local.md:87-98`; `docs/parallel-install-runbook.md:147-165`)

**D.3 Что происходит в хосте.**

| Шаг | Механизм | Источник |
|---|---|---|
| CLI делегирует pnpm в каталоге профиля | `runPlugin` | `SDK:src/plugin.ts:71-107` |
| pnpm создаёт symlink `node_modules/@linxin666/dsh-client-ui-task-board-sdv` → каталог пакета | `link:`-спека | `docs/parallel-install-runbook.md:160` |
| Имя **дописывается в `dsh.profile.bundles`** профиля | `reconcileProfilePlugins` | `SDK:node_modules/@deepseek-ai/dsh-app-boot/src/profile-plugins.ts:104-124` |
| Признак «это bundle» — наличие `dsh.bundle.patch` в манифесте | — | `SDK:.../profile-plugins.ts:73` |
| `cordis.patch.yml` профиля **не меняется** — строки приходят из самих пакетов | — | `docs/parallel-install-runbook.md:161`; `SDK:.../profile.ts:5-20` |
| Проверка совместимости | `evaluatePluginCompatibility` по `engines.dsh` / peer | `SDK:.../plugin-compatibility.ts:87-102` |
| Список bundle'ов читается **при старте хоста** ⇒ нужен перезапуск DSH | — | `README.local.md:98` |

**D.4 Требования к перезапуску.**
Перезапускать работающий `dsh web` самостоятельно нельзя (`dsh-web/AGENTS.md`, раздел
«运行中的 DSH 服务») — в отчёте фиксируется «требуется перезапуск DSH пользователем»
(`docs/parallel-install-runbook.md:165,238`).

**D.5 Проверка (изолированно).**
Отдельный `DSH_HOME`, оба API отвечают 200 с **разными** `scheduler.ledgerId`, разные каталоги
реестров, в списке инструментов присутствуют и `task_board_*`, и `task_board_sdv_*`
(`docs/parallel-install-runbook.md:167-194`).

**D.6 Фактическое состояние на 2026-12-07: форк в профиле `web` НЕ установлен** — см. §5.1.

---

## 4. Словарь терминов

| Термин | Значение | Где закреплён |
|---|---|---|
| **Task / card (карточка)** | Единица доски; запись `TaskRecord` | `src/core/tasks.ts:432-560` |
| **TaskStatus (колонка)** | `backlog \| todo \| running \| done \| failed` | `src/core/tasks.ts:13` |
| **Ledger (реестр/учёт)** | Авторитетное файловое состояние доски: `$DSH_HOME/task-board-sdv/ledger-v2.json`, схема v7 | `src/host-ledger.ts:565,577`; `src/protocol.ts:15` |
| **Revision** | Монотонный счётчик изменений реестра; SSE-кадр несёт только его | `src/host-ledger.ts:1994`; `src/protocol.ts:147-152` |
| **Execution (исполнение)** | Одна попытка выполнения карточки (`ExecutionRecord`); история ограничена 20 записями | `src/core/tasks.ts:70-156,163` |
| **Outcome** | `succeeded \| failed \| cancelled` | `src/core/tasks.ts:16` |
| **Session (сессия)** | Живая DSH-сессия агента, создаваемая runner'ом под прогон; привязывается к execution | `src/host-runner.ts:520,612`; `src/host-ledger.ts:1171` |
| **Run group** | Группа одновременно допущенных запусков; ширина `runLaunchWidth` (1..16, по умолчанию 3) | `src/core/launch-width.ts:20`; `src/host/launch-admission.ts:107` |
| **Slot / seat (слот)** | Глобальный ключ дочернего места для провайдера; 4 слота `task-board-sdv.*` | `src/core/extension.ts:41-59` |
| **Extension / provider (расширение)** | Внешний плагин, расширяющий доску: регистрируется через `registerExtension`, получает capability face | `src/core/extension.ts:446-473`; `src/host/extension-registry.ts:322-340` |
| **Capability face** | Набор функций, доступных провайдеру (host-face и client-face) | `src/core/extension.ts:418-443,514-528` |
| **apiVersion** | Версия контракта расширений (`TASK_BOARD_API_VERSION = 1`), **не** версия схемы реестра | `src/core/extension.ts:33`; отчёт **05**, §1.2 |
| **Intercept launch** | Перехват запуска провайдером: `undefined / local / external / refuse` | `src/core/extension.ts:316-337`; `src/host-ledger.ts:1585-1592` |
| **Family (семейство)** | Набор пакетов `dsh-web`; агрегат `dsh-web-all`; связь строки форка с id агрегата — через `familyIds:` | `packages/dsh-web-all/aggregate.yml:130-141`; `packages/AGENTS.md` |
| **Bundle** | Cordis-bundle-манифест пакета (`dsh.bundle.patch` → `cordis.patch.yml`) | `packages/dsh-task-board/cordis.patch.yml`; `SDK:.../dsh-package-manifest/src/types.ts:70-78` |
| **Row (строка загрузчика)** | Запись `{ id, name, config, disabled, inject }`; id — в **глобальном** пространстве загрузчика, `name` обязан совпадать с именем пакета | `packages/dsh-task-board/cordis.patch.yml:13-15`; `SDK:cordis-plugin-loader/src/config/entry.ts:10-23` |
| **Profile (профиль)** | Каталог `$DSH_HOME/profiles/<name>` с `package.json` и `dsh.profile.bundles` | `C:\Users\Denis\.dsh\profiles\web\package.json` |
| **Wire (провод)** | Формат данных между Host и браузером/агентом; единственный источник — `src/protocol.ts` | `src/protocol.ts` (665 строк); отчёт **05**, §1 |
| **Snapshot (снимок)** | Полное состояние доски наружу: `TaskBoardSnapshot` | `src/protocol.ts:81-134`; сборка — `src/host-service.ts:500` |
| **Wire-projection** | Единственная точка вырезания учётных данных из исходящих данных | `src/core/wire-projection.ts:79-81` |
| **Lock (блокировка)** | Файловый lock реестра: single-writer; второй процесс откажется брать блокировку; протухание определяется эвристикой по PID/start-time | `src/host-ledger.ts:578,2046,320-386` |
| **Lease** | **В домене доски понятия lease нет.** `leaseToken`/`lease_token` присутствуют только в списке ключей, вырезаемых из исходящей проекции | `src/core/wire-projection.ts:31-39` |
| **requestId** | Ключ идемпотентности действия; повтор с тем же id возвращает состояние, с другим — ошибку (кэш 256 записей) | `src/protocol.ts:237-246`; `src/host-ledger.ts:814,158,830` |
| **initiator** | Метка вызывающего для журнала; **клиентское утверждение, не граница доверия** | `src/protocol.ts:237-246` |
| **Subtask (подзадача)** | Карточка с непустым `parentId`; глубина 1..3, по умолчанию 1 | `src/core/tasks.ts:448`; `src/core/subtask.ts:15-19` |
| **Freeze** | Снимок контекста continuation-карточки (`goal/progress/next`) | `src/core/tasks.ts:319-330`; `src/core/freeze-snapshot.ts` |
| **Handover (пакет передачи)** | Триплет `workspace/mode/permission` + ссылки; перекрывает обычные пины, но не наследуется | `src/core/handover.ts:21-32`; `src/core/subtask.ts:365-367` (`effectiveTaskPermission`), `:369-375` (комментарий «handover не наследуется») |
| **Reuse session** | Продолжение прошлой сессии вместо новой; правило решает `core/session-reuse.ts`; архивная сессия → отказ | `src/core/session-reuse.ts:45` (`newestSettledSessionId`), `:72-83` (`reusableSessionId`); `src/host-service.ts:966` (`reuseSessionFor`), `:1048` (`archivedSessionIds`) |
| **Permission gate** | Человеческое подтверждение привязки выше базовой линии; модель инструмента подтверждения не получает | `src/core/handover.ts:127-132`; `src/host/agent-tools.ts:11-14` |
| **Card defaults** | Дефолты новой карточки (`cardDefaultMode/Permission/Model/ReasoningEffort`), volatile; приоритет «выбор > источник > дефолт» | `src/core/card-defaults.ts:11-16,87-132` |
| **Shared (модуль)** | Кросс-пакетный модуль семейства; в пакете — сгенерированная копия | `dsh-web/shared/`; `scripts/sync-shared.mjs` |
| **Приватность браузерного хранилища** | Ключ **разведён**: у нашей доски свой `dsh.tasksFlow.v1` (`src/core/store.ts:55`), апстримный `dsh.taskBoard.v1` **не читается и не пишется**. Разведение обязательно: один origin — один namespace `localStorage`, общий ключ заставил бы две доски перезаписывать списки задач и импортировать карточки друг друга (исходный симптом «задачи попали не в ту доску»). Форковый предшественник нынешнего ключа — `dsh.taskBoard.sdv.v1` | `src/core/store.ts:55`; `src/client/host-api.ts:29-37`; `docs/parallel-install-runbook.md:144`; Agent Note об идентичности `.agents/notes/implemented/architecture/2026-12-07-tasks-flow-identity.md` |

---

## 5. Известные расхождения и дефекты

### 5.1. Форк НЕ установлен в профиль `web` (проверено в этой сессии)

| Что | Где доказано | Влияние | Статус |
|---|---|---|---|
| В `dependencies` профиля только upstream `@linxin666/dsh-client-ui-task-board: 0.4.22`; форка нет | `C:\Users\Denis\.dsh\profiles\web\package.json` (проверено чтением) | Форк не поднимется в хосте | **Открыто** — требуется повторная установка |
| В `dsh.profile.bundles` (16 имён) форка нет | то же | То же | **Открыто** |
| В `node_modules\@linxin666\` только `dsh-client-ui-task-board` (реальный каталог, не symlink); `…-sdv` отсутствует | `C:\Users\Denis\.dsh\profiles\web\node_modules\@linxin666\` (проверено листингом) | То же | **Открыто** |
| Журнал plugin-manager содержит операцию **удаления** форка: `- @linxin666/dsh-client-ui-task-board-sdv link:D:/AI/DSH_Plugins/task-board-sdv/dsh-web/packages/dsh-task-board` | `C:\Users\Denis\.dsh\profiles\web\.plugin-manager\logs\operation-IqMDUE\pnpm.log:9` | Установка была откачена; инструкция в `README.local.md:87-98` устарела | **Открыто** |
| `README.local.md:87` утверждает «Установка в профиль `web` (уже выполнена)» | `README.local.md:87` | Документ вводит в заблуждение | **Дефект документации** (см. §5.5) |

Вывод: перед использованием форк надо поставить заново по `docs/parallel-install-runbook.md:147-165`,
после чего — перезапуск DSH пользователем. **Живое поведение форка в работающем хосте не проверено**
(не проверено: форк не установлен, а перезапускать работающий `dsh web` запрещено —
`dsh-web/AGENTS.md`; отчёт **01**, §7.3).

### 5.2. Пакеты-расширения расширяют оригинальный сервис `taskBoard`, а не форк `taskBoardSdv`

| Что | Где доказано | Влияние | Статус |
|---|---|---|---|
| `dsh-task-board-github`: `TASK_BOARD_SERVICE_NAME = 'taskBoard'`, `ctx.inject(['taskBoard'])`, слоты `task-board.detail.section` / `.settings.section` / `.card.decoration` | `packages/dsh-task-board-github/src/core/contract.ts:21,27-31`; `src/index.ts:537`; `src/client/github/extension.ts:87,110`; `src/client/index.ts:61-65` (проверено grep'ом) | GitHub-синка в форке нет | **Осознанное решение** (runbook §4), но функционально — пробел |
| `dsh-task-board-team`: сервис `taskBoard`, слоты `task-board.*` | `packages/dsh-task-board-team/src/core/contract.ts:22,28`; `src/index.ts:376`; `src/client/index.ts:46` (проверено grep'ом) | То же | То же |
| `dsh-task-board-ssh`: сервис `taskBoard` + `dshSsh`, слоты `task-board.*` | `packages/dsh-task-board-ssh/src/core/contract.ts:35,41`; `src/index.ts:172`; `src/client/index.ts:61` (проверено grep'ом) | То же | То же |
| `dsh-task-board-remote`: `BOARD_SERVICE = 'taskBoard'`; host-only, слотов не занимает | `packages/dsh-task-board-remote/src/core/seam.ts:16` (проверено grep'ом) | Удалённая поверхность форку недоступна | То же |
| Единственное упоминание `task-board-sdv` в пакетах-расширениях — полоса порядка секций инструментов, не ссылка на сервис | `packages/dsh-task-board-github/src/tool-surface.ts:38`; отчёт **05**, §3 | — | — |
| Факт зафиксирован в README самого пакета форка | `packages/dsh-task-board/README.md:58` | Единственное место, где это сказано публично | Ок |

### 5.3. Дрейф когорты SDK alpha.2 → alpha.3: `SlotCore` уехал в подпуть `/client`, символа `Core` в SDK нет

| Что | Где доказано | Влияние | Статус |
|---|---|---|---|
| Установлен `@deepseek-ai/dsh-client-ui-slots@0.2.3-alpha.3` (пин `node_modules/@deepseek-ai` на дерево хоста) | `C:\Users\Denis\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\node_modules\@deepseek-ai\dsh-client-ui-slots\package.json` → `"version": "0.2.3-alpha.3"` (проверено) | — | Подтверждено |
| В alpha.3 корневой экспорт пакета — **только `apply`**; `SlotCore` живёт в подпути `./client` (`lib/types/client/index.d.ts:765` — `export declare class SlotCore`) | там же (проверено: `lib/index.js` заканчивается на `export { apply };`) | Корневой value-импорт `SlotCore` → `undefined` | Подтверждено |
| **Символа `Core` в установленном alpha.3 нет вообще** (0 совпадений `export {…Core}` / `declare class Core` по всем `*.d.ts`/`*.js` пакета) | проверено поиском по установленному SDK | Формулировка «переименовано в `Core`» неверна | Подтверждено |
| `pnpm-workspace.yaml` при этом **пинит** `@deepseek-ai/dsh-client-ui-slots: 0.2.3-alpha.2` (overrides) | `dsh-web/pnpm-workspace.yaml` (`overrides`) | Реестровая копия = alpha.2, фактическая = alpha.3 (пин `host-sdk-link.mjs`) | Подтверждено |
| Единственное сломанное место в репозитории — `packages/dsh-task-board/tests/native-panel-registry.spec.ts:14` (`import { SlotCore } from '@deepseek-ai/dsh-client-ui-slots'`) | файл + прогон (см. §5.4) | 4 красных теста | Подтверждено |
| Остальные обращения форка к пакету слотов — **type-only** | `src/client/index.ts:18`; `src/client/native-panel.tsx:22` | Рантайм не затронут | Подтверждено |
| Typecheck при этом зелёный: в alpha.3 условие `types` корневого подпути указывает на `./lib/types/client/index.d.ts` — типы и рантайм разошлись внутри одного пакета | `dsh-client-ui-slots/package.json` → `exports["."].types` (проверено); отчёт **05**, §5.3 | Ложно-зелёная проверка типов | Подтверждено |
| Путь апстрима: `origin/dev` импортирует `SlotCore` из `@deepseek-ai/dsh-client-ui-slots/client` — строка 3 файла `packages/dsh-task-board/tests/native-panel-registry.spec.ts` на `origin/dev` | проверено: `git show origin/dev:packages/dsh-task-board/tests/native-panel-registry.spec.ts` (строка 3) | Готовое решение | Подтверждено |
| Но `origin/dev` закрепляет `@deepseek-ai/dsh-client-ui-slots: ^0.2.3-alpha.4` — то есть уход на `/client` сопровождается и подъёмом когорты | `git show origin/dev:packages/dsh-task-board/package.json` → `"@deepseek-ai/dsh-client-ui-slots": "^0.2.3-alpha.4"` | Перенос импорта без смены когорты — минимальный фикс | Подтверждено |

### 5.4. Падение `tests/native-panel-registry.spec.ts` (4 теста)

| Что | Где доказано | Влияние | Статус |
|---|---|---|---|
| Падают **ровно 4 теста** с `TypeError: SlotCore is not a constructor`; место броска — `tests/native-panel-registry.spec.ts:40` (`new SlotCore()`), импорт — `:14` | прогон в этой сессии: `vitest run tests/native-panel-registry.spec.ts` → `Test Files 1 failed (1)`, `Tests 4 failed (4)`, **exit 1** (проверено) | `pnpm --filter … test` → **exit 1** | Подтверждено |
| Остальной пакет зелёный: 1292 passed, 1 skipped (`tests/power-native-smoke.spec.ts`, требует `DSH_POWER_SMOKE=1`) | отчёт **06**, §4.1–4.2 | Единственная точка отказа | Подтверждено (прогон отчёта **06**; в этой сессии прогонялся только упавший файл) |
| `typecheck` — exit 0; `build` — exit 0 | отчёт **06**, §4.1 | Сборка не сломана | Подтверждено |
| Репозиторные гейты (`test:standards`, `docs:check`, `i18n:check`, `emoji:check`, `runtime-deps:check`, `host-sdk:check`) — exit 0 | отчёт **06**, §4.3 | Зелёные | Подтверждено |
| `pnpm test:scripts` — exit 1: три теста `scripts/git-pre-push-gitlinks.test.mjs` падают из-за отсутствия `bash` в PATH (не дефект кода; с Git Bash в PATH проходят) | отчёт **06**, §4.3 | Ложно-красный гейт | Дефект окружения |
| Гипотеза починки (импорт из подпути `/client`) проверена по API установленного пакета, но **не применена** | отчёт **06**, §5.3, §8 | Исправление возможно в одну строку | Не применено |

### 5.5. Расхождение `README.local.md` с фактическим состоянием — конкретный перечень

| # | Утверждение `README.local.md` | Факт | Доказательство | Влияние |
|---|---|---|---|---|
| 1 | `:87` «Установка в профиль `web` (уже выполнена)» | Форк **не установлен**: нет в `dependencies`, нет в `dsh.profile.bundles`, нет симлинка; журнал содержит операцию **удаления** | `C:\Users\Denis\.dsh\profiles\web\package.json`; `…\node_modules\@linxin666\`; `…\.plugin-manager\logs\operation-IqMDUE\pnpm.log:9` | **Ложное утверждение**; инструкция приведёт к «повторной установке», хотя форк уже снимали |
| 2 | `:95-96` «`dsh plugin add` дописывает имя в `dsh.profile.bundles` (после строки оригинала), создаёт симлинк в `node_modules`» | Описана операция, **откаченная** в профиле: в bundles 16 имён, форка нет; в `node_modules\@linxin666\` только upstream | то же | Утверждение верно как описание механизма, но **не как описание текущего состояния** |
| 3 | `:98` «Требуется перезапуск DSH пользователем» | Форк в профиле отсутствует ⇒ перезапуск сейчас ничего не даст | то же | Преждевременное требование; реальный шаг — сначала установить |
| 4 | `:45-46` «В alpha.3 слот-ядро **переименовано**: `SlotCore` → `Core`» | Переименования **не было**: символа `Core` в установленном alpha.3 нет (0 совпадений `export {…Core}` / `declare class Core` по всем `*.d.ts`/`*.js` пакета). Реальное изменение — **перенос `SlotCore` в подпуть `/client`** | `dsh-client-ui-slots/package.json` (alpha.3, `exports["./client"]`); `lib/index.js` = только `export { apply }`; `lib/types/client/index.d.ts:765`; отчёт **05**, §5.3 (по alpha.2 и alpha.4 — через npm-тарболы) | **Фактическая ошибка** в диагнозе |
| 5 | `:63-64` «Вариант 1: заменить импорт `SlotCore` на `Core` (или на подпуть `/client`, как сделано в upstream `dev`)» | Вариант с `Core` **нерабочий** (символа нет); рабочий — только подпуть `/client` | то же + `git grep` по `origin/dev` (отчёт **05**, §5.3) | Один из двух предложенных вариантов фикса — тупиковый |
| 6 | `:58-59` «в registry-копии alpha.2 экспорт `SlotCore` есть, в alpha.3 его нет» | Неточность: в alpha.3 `SlotCore` **есть**, но в подпути `/client`; отсутствует только корневой экспорт | то же | Ослабляет диагноз: «нет вообще» ≠ «переехал» |
| 7 | `:19` «Рабочая ветка: `sdv/v0.4.22` (база — тег `v0.4.22`, коммит `4c078ab90`), **отправлена в `origin`**» | Ветка на `origin` = `4c078ab90` = тег `v0.4.22`; `git log v0.4.22..HEAD` **пуст**; все 84 изменённых файла форка (622 вставки / 499 удалений) лежат **только в рабочем дереве, незакоммиченные** | `git rev-parse HEAD / origin/sdv/v0.4.22 / v0.4.22` → все `4c078ab90…`; `git log --oneline v0.4.22..HEAD` → пусто; `git diff --stat HEAD` → `84 files changed, 622 insertions(+), 499 deletions(-)` | **Существенная неточность**: на `origin` форка нет вообще — вся работа по переименованию не зафиксирована и может быть потеряна (риск из отчёта **01**, §7.1 п.7) |
| 8 | `:56` «те же 4 падения воспроизводятся на неизменённой базе `v0.4.22`» | **не проверено**: воспроизведение на чистой базе требует `git stash`/`git checkout`, что в этой сессии не выполнялось | отчёт **01**, §7.3 («Результат `pnpm --filter … test` … не перепроверялся») | Непроверенное утверждение |
| 9 | `:50-53` «`typecheck` проходит; ошибка `TS7006` … исправлена в этой ветке» | Подтверждается отчётом **06** (§4.1–4.2: exit 0) | отчёт **06**, §4.1 | Ок |
| 10 | `:54` «`test` → 1292 passed, 4 failed, 1 skipped» | Подтверждено (1297 тестов всего; 4 падения воспроизведены в этой сессии) | отчёт **06**, §4.1–4.2; прогон в этой сессии | Ок |
| 11 | `:68-70` Вариант 3 «вести разработку под registry-когорт alpha.2 (`pnpm install --ignore-scripts` без пина) — гейты typecheck/test будут зелёными, но плагин нельзя загрузить в работающий хост без пина на alpha.3» | Частично подтверждено: снятие пина даёт registry-копию alpha.2 (`pnpm-workspace.yaml` overrides), но это = **вторая копия SDK в процессе**, что нарушает контракт «одна копия SDK» | `dsh-web/AGENTS.md`; `dsh-web/pnpm-workspace.yaml` (overrides); отчёт **05**, §5.4 | Вариант не «бесплатный» — README не называет цену |
| 12 | `:77-85` Таблица пространств имён | Перечислены только 7 пространств; фактически разведено 21 (секция системного промпта `plugin:task-board`→`plugin:task-board-sdv` и order 200→205, namespace настроек, слоты `task-board.*`→`task-board-sdv.*`, id панели, id карточки плагина, каталог реестра, ключи `localStorage`, маркер apply `__dshTaskboardApplied`→`__dshTaskboardSdvApplied`, DOM-атрибуты `data-dsh-taskboard-view`→`data-dsh-taskboard-sdv-view`, env `DSH_TASK_BOARD_PROXY_TOKEN`→`DSH_TASK_BOARD_SDV_PROXY_TOKEN`, заголовок `x-dsh-task-board-proxy-token`→`x-dsh-task-board-sdv-proxy-token`, порядок секций инструментов, видимые названия, метаданные плагина, имя пакета в строке агрегата, allowlist настроек) | полная таблица — `docs/parallel-install-runbook.md:58-81`; отчёт **01**, §5.3 | **Неполнота** (не противоречие) |
| 13 | `:35` «Зависимости установлены (`pnpm install --frozen-lockfile`), 24 workspace-проекта» | 23 пакета в `packages/` + `shared` = 24 — подтверждается; но фактически SDK переустановлен пин-скриптом (`host-sdk-link.mjs`), а не только `--frozen-lockfile` | `dsh-web/packages/` (23 каталога с `package.json`), `dsh-web/shared/` | Мелочь; формулировка скрывает пин |
| 14 | `:36-39` «`node scripts/host-sdk-link.mjs` выполнен … `--check` → `check: ok`» | Подтверждается: `pnpm host-sdk:check` → exit 0 | отчёт **06**, §4.3 | Ок |
| 15 | `:40` «`tsgo --version` → 7.0.0-dev.20260707.2» | Подтверждено | `node_modules\.bin\tsgo.cmd --version` → `Version 7.0.0-dev.20260707.2` | Ок |
| 16 | `:22` «Сабмодули `satellites/*` инициализированы» | Подтверждается (4 сателлита с зафиксированными коммитами, без префикса `-`) | `git submodule status` | Ок |
| 17 | `:17,18,21` remotes и ветки | Подтверждается: `origin` → `https://github.com/DennSDV/dsh-web.git`, `upstream` → `https://github.com/zhu1090093659/dsh-web.git`; ветки `dev` (версия пакета 0.4.23), `main`, `issue-2025`; теги до `v0.4.23` | `git remote -v`; `git tag -l "v0.4.2*"`; `git show origin/dev:packages/dsh-task-board/package.json` → `"version": "0.4.23"` | Ок |
| 18 | `:101-102` «Пакеты-расширения … по-прежнему ссылаются на сервис `taskBoard` и слоты `task-board.*`» | Подтверждено построчно (см. §5.2) | grep по `packages/dsh-task-board-{github,team,ssh,remote}/src` | Ок |
| 19 | `:100` «Две доски ведут две независимые базы задач; карточки одной не видны другой» | Верно по устройству (разные сервисы, префиксы, каталоги `$DSH_HOME/task-board/` vs `…-sdv/`) | `src/host-ledger.ts:565`; `src/protocol.ts:53` | Ок (фактически не проверено — форк не установлен) |
| 20 | `:12-13` «В корне монорепозитория есть свой `AGENTS.md`» | Подтверждается | `dsh-web/AGENTS.md` существует | Ок |

**Сводка:** из 20 проверенных утверждений `README.local.md` **расходятся с фактом 9**:
из них три относятся к фактическому состоянию профиля (№ 1–3), три — к диагнозу дрейфа SDK
(№ 4–6), одно — к состоянию репозитория (№ 7), одно — к цене варианта 3 (№ 11),
одно — неполнота таблицы пространств имён (№ 12). Пункты 9, 10, 13–20 подтверждены; № 8 не проверено.

**Отдельно (не `README.local.md`, но найдено при сверке):** в README самого пакета форка
`packages/dsh-task-board/README.md:54` сказано, что Host регистрирует секцию `plugin:task-board`
с order 200 — тогда как в коде форка это `plugin:task-board-sdv` с order 205
(`src/index.ts:802`, `src/tool-surface.ts:38`). Это устаревшая строка в публичном README пакета
(дефект документации пакета, не локального README).

### 5.6. Прочие подтверждённые расхождения

| Что | Где доказано | Влияние | Статус |
|---|---|---|---|
| `repository.url` форка указывает на upstream-репозиторий `https://github.com/zhu1090093659/dsh-web.git` | `packages/dsh-task-board/package.json:107-110` (проверено) | При публикации в npm ссылка `repository` укажет на чужой репозиторий | Открыто (отчёт **01**, §7.1 п.2) |
| `dsh.engines.dsh` **не читается SDK**: тип `DshManifest` содержит только `manifestVersion`/`bundle`/`profile`/`client` (поля `engines` нет — `SDK:.../dsh-package-manifest/src/types.ts:31-41`), а гейт читает **верхнеуровневый** `package.json.engines` (`SDK:.../dsh-app-boot/src/plugin-compatibility.ts:56-61`; там же `dsh-plugin-manager/src/versions.ts:74`). В форке верхнеуровневого `engines` нет вовсе — `engines` лежит внутри `dsh` (`packages/dsh-task-board/package.json:23-26`), т.е. это `dsh.engines`, а не `engines` | проверено разбором JSON: `package.json` → верхнеуровневого `engines` нет, `dsh.engines.dsh = ">=0.2.3-alpha.2"` | Сейчас гейт срабатывает по peer `@deepseek-ai/dsh: ">=0.2.3-alpha.2"` (⊇ `0.2.3-alpha.3`), расхождения нет; но при повышении границы до `alpha.4` **в `dsh.engines` гейт не увидит** — сработает только peer | Открыто (отчёт **01**, §7.1 п.3) |
| Агрегат `dsh-web-all` переключён на форк: строка `web-ui-task-board` → `@linxin666/dsh-client-ui-task-board-sdv` | `packages/dsh-web-all/cordis.patch.yml:28-31`; `packages/dsh-web-all/package.json:165` | Установка агрегата ставит форк, а не upstream | Осознанно (отчёт **01**, §7.1 п.5) |
| `lib/` форка **не в git** | `packages/dsh-task-board/.gitignore:2`; `git ls-files packages/dsh-task-board/lib` → 0 | Сборка обязательна при каждой установке | Открыто (отчёт **01**, §7.2) |

---

## 6. Карта «что менять при изменении X»

| Изменение | Какие файлы/места двигаются | Какой гейт прогнать |
|---|---|---|
| **Смена npm-имени пакета** | `packages/dsh-task-board/package.json:2`; `cordis.patch.yml:15` (имя строки = имя пакета); `src/core/package-name.ts:14` (единственный источник истины); `tsdown.config.ts:13` (id пресета → `__ModuleLoader__.load({id})`); `packages/dsh-web-all/cordis.patch.yml:31` + `package.json:165` (регенерация `node scripts/aggregate.mjs`); `packages/dsh-web-settings/src/allowlist.ts:52-56`; `src/client/apply-guard.ts:17`; `packages/dsh-i18n/src/client/ru/index.ts:45`; `docs/publish-prep.md` | `pnpm --filter … typecheck/test/build`; `pnpm aggregate:check`; `pnpm docs:check`; `pnpm i18n:check`; `pnpm inject-contract.test.mjs` (через `test:scripts`) |
| **Смена id строки загрузчика** | `cordis.patch.yml:14`; `packages/dsh-web-all/aggregate.yml:130-141` (`familyIds`, иначе переедет id агрегата); `src/client/index.ts:77` (`TASK_BOARD_ENTRY_IDS`); `packages/dsh-web-settings/src/allowlist.ts` | `pnpm aggregate:check`; `pnpm --filter … test`; `pnpm docs:check` |
| **Смена HTTP-префикса** | `src/protocol.ts:53`; `src/host-routes.ts:313,322,355,415,459,472,517`; `src/client/host-api.ts` | `pnpm --filter … test` (`tests/attachments-routes.spec.ts`, `tests/trust-forwarded-proxy.spec.ts`); `pnpm --filter … build` |
| **Смена имён агент-инструментов** | `src/host/agent-tools.ts:71-78`; `src/index.ts:49` (текст объявления), `:808` (проверка видимости); `src/client/locales.ts:306-307,706-707` | `pnpm --filter … test` (`tests/agent-tools.spec.ts`); `pnpm i18n:check` |
| **Смена cordis-сервиса** | `src/core/extension.ts:26`; `src/index.ts:660` (`ctx.provide`); `src/client/index.ts:199`; **пакеты-расширения** (переименование в 4 пакетах — см. §5.2) | `pnpm --filter … test`; `pnpm --filter dsh-task-board-{github,team,ssh,remote} test` |
| **Смена namespace локализации/настроек** | `src/client/index.ts:58,61,105`; `packages/dsh-web-settings/src/allowlist.ts:22,52-56`; `packages/dsh-i18n/src/client/ru/index.ts:45` | `pnpm i18n:check`; `pnpm --filter … test`; `pnpm docs:check` |
| **Смена порядка секции системного промпта** | `shared/host/tool-surface.ts` (**источник**) → `node scripts/sync-shared.mjs` (регенерация копий: `packages/dsh-task-board/src/tool-surface.ts`, `packages/dsh-agents/…`, `packages/dsh-ssh/…`, `packages/dsh-task-board-github/…`) → `src/index.ts:41` | `pnpm sync-shared:check` (в `test:scripts`); `pnpm --filter … test` |
| **Смена слотов расширений** | `src/core/extension.ts:41-51,54-59`; `src/client/index.ts:108-125` (типы) **и** `:211` (children карточки настроек); `src/client/native-panel.tsx:130-134` (children панели); `src/client/seats.tsx:48-51` (потребитель) | `pnpm --filter … test` (`tests/extension-*.spec.ts`); `pnpm --filter … build` |
| **Смена ключей `localStorage`** | `src/client/host-api.ts:35-37`; `src/client/board/source-group.ts:12`; `src/client/board/card-view.ts:187`; `src/core/store.ts:55` (**менять** — это ключи нашей доски: `dsh.tasksFlow.v1` и `dsh.tasksFlow.v2.*`; апстримный `dsh.taskBoard.v1` не читается и не пишется) | `pnpm --filter … test`; `pnpm --filter … build` |
| **Смена `dsh.engines.dsh`** | `packages/dsh-task-board/package.json:25` **+** `:53` (peer `@deepseek-ai/dsh`, тот же нижний предел) **+** все `@deepseek-ai/dsh-*` в devDependencies (`:62-84`) | `pnpm test:scripts` (`scripts/family-dsh-engines.test.mjs:30` — гейт читает `dsh?.engines?.dsh`; `:70` — отдельный тест на host-peer) |
| **Смена точки монтирования в GUI** | `src/client/native-panel.tsx:116-136`; `src/client/index.ts:412`; `src/core/controller.ts:85` | `pnpm --filter … test` (`tests/native-panel-registry.spec.ts` — сначала починить когорту, см. §5.3) |
| **Смена агрегата семейства** | `packages/dsh-web-all/aggregate.yml` (`patchFrom`/`deps`/`familyIds`/`shellNotes`) → `node scripts/aggregate.mjs` | `pnpm aggregate:check`; `pnpm libs:check` |
| **Смена общих host/client-модулей** | `dsh-web/shared/host/*.ts`, `shared/client/**` → `node scripts/sync-shared.mjs` | `pnpm sync-shared:check` (drift-гейт в `test:scripts`) |
| **Новый член capability-face** | `src/core/extension.ts` (объявить член, **не** поднимая `TASK_BOARD_API_VERSION`, если член необязателен); `src/host/extension-registry.ts:566-613` (реализация) и `:73-94` (зависимости реестра); при выходе наружу — `src/core/wire-projection.ts`; при новом SDK-сервисе — `ctx.get(...)`, **не** `inject` (`src/index.ts:46`) | `pnpm --filter … typecheck/test/build`; `pnpm docs:check` |
| **Новый вид wire-действия** | `src/protocol.ts:188-235` (вариант действия); `src/protocol.ts:535-663` (ветка разбора с exact-keys и `default: return undefined`); при изменении реестра — `src/protocol.ts:40-46` + миграция `src/host-ledger.ts`; `src/host-service.ts` (обработка); при необходимости модели — `src/host/agent-tools.ts:70-79` | `pnpm --filter … test` (`tests/protocol.spec.ts`); `pnpm --filter … build` |
| **Новый HTTP-маршрут** | `src/host-routes.ts:552-554` (список маршрутов, **обязательно** `auth: 'anonymous'`); префикс — только `TASK_BOARD_API_PREFIX`; тело — `readBoundedJson`/`readJsonBody`, ответ — `writeJson` (`shared/host/http.ts`) | `pnpm --filter … test`; `pnpm --filter … build` |
| **Починка падения `SlotCore`** | `packages/dsh-task-board/tests/native-panel-registry.spec.ts:14` — импорт из `@deepseek-ai/dsh-client-ui-slots/client` (путь апстрима) | `pnpm --filter … test` (ожидается 1297/1297) |
| **Исправление `README.local.md`** | `README.local.md:45-46,58-59,63-64` (диагноз SDK), `:87-98` (установка), `:19` (состояние ветки) | `pnpm docs:check` (если трогаются README-пары пакетов — `pnpm docs:write-pair <pkg>`) |

**Чего делать нельзя** (отчёт **05**, §6.5):
правка копий `shared/` внутри пакета; value-импорт `@deepseek-ai/*` в browser-половине (только
type-only либо член `PLATFORM_MODULES` — `shared/web-platform.ts:14-22`); прямой импорт пакета доски
из пакета-расширения; смена `TASK_BOARD_API_VERSION` без необходимости; переименование глобальных
пространств форка (`taskBoardSdv`, `/api/task-board-sdv`, `task_board_sdv_*`, `task-board-sdv`,
`$DSH_HOME/task-board-sdv/`).

---

## 7. Риски и открытые вопросы

### 7.1. Риски (сведены без дублирования)

| # | Риск | Основание |
|---|---|---|
| R1 | **Вся работа форка не закоммичена** — 84 файла только в рабочем дереве; потеря правок, невозможность сослаться на коммит | `git log v0.4.22..HEAD` пуст; `git diff --stat HEAD` → 84/622/499 |
| R2 | **Форк не установлен в профиль** ⇒ форк не проверен «в живом хосте» | §5.1 |
| R3 | Повторная установка без `build` ⇒ плагин поднимется с пустым browser-half | `docs/parallel-install-runbook.md:235`; `packages/dsh-task-board/.gitignore:2` |
| R4 | Ошибки пакета-расширения ⇒ расширения в форке отсутствуют (GitHub/team/ssh/remote) | §5.2 |
| R5 | Дрейф когорты SDK: types ≠ runtime внутри `dsh-client-ui-slots` ⇒ typecheck зелёный при красном рантайме | §5.3; отчёт **05**, §5.3 |
| R6 | Совпадение id строки = молчаливая потеря плагина; совпадение `name` строки ≠ имя пакета ⇒ browser-half не поднимется тихо | `SDK:cordis-plugin-loader/src/config/group.ts:86-104` (`update` по `EntryOptions[]` — по одному Entry на id); `SDK:dsh-client-modules/src/index.ts:931-958` (`resolveMeta` — сопоставление строки по имени пакета) |
| R7 | Совпадение cordis-сервиса / инструментов / locale-namespace / слота ⇒ исключение при регистрации | `src/core/extension.ts:19-26` |
| R8 | Совпадение HTTP-префикса ⇒ вторая доска отвечает на запросы первой | `docs/parallel-install-runbook.md:45` |
| R9 | Реестр — single-writer с lock-файлом; протухание lock'а определяется эвристикой по PID (на Windows — PowerShell-probe с 8-секундным таймаутом) | `src/host-ledger.ts:2046,320-386,248` |
| R10 | Кросс-кохортный хрупкий участок: мост к сервису `connection` (`requestRejection` vs `admit`) | `src/index.ts:718-741`; `src/host-routes.ts:236-255` |
| R11 | Зависимость от точной формы wire-аргументов gateway (`_request`, `agentPresets/list`, `session/modelCatalog`); смена кохорты ломает вызовы молча | `src/host-runner.ts:429` (`invokeWireArgs`), `:557` (`agentPresets/list`), `:781` (`session/selectModel`) |
| R12 | Учёт расхода ведётся самой доской: свой файл `tasks-flow/spend-ledger.json`, свои сессии и их субагенты; при нечитаемом файле день помечается неизмеримым, и гейт «проваливается в открыто» | `src/host-spend.ts:145,218,244` |
| R13 | Идемпотентность действий ограничена кэшем в 256 записей; после вытеснения повтор `requestId` применится заново | `src/host-ledger.ts:158,830` |
| R14 | Один путь завершения (`settledStatus`) и один путь записи (`applyBoardAction`) — ошибка в них затрагивает все сценарии | `src/core/tasks.ts:878-882`; `src/host-service.ts:664` |
| R15 | Гонка вокруг архивных сессий (проверка архива до постановки Prompt) — остаточный риск, зафиксированный в коде | `src/host-service.ts:976-989` |
| R16 | Остановка Host > 1 минуты ⇒ пропуск missed-окон расписания | `src/host-service.ts:1215`; `src/host-ledger.ts:1010` |
| R17 | `HISTORY_PAGE_LIMIT = 100` — широкая сессия считается «нечитаемой» и через 24 опроса закрывается как failed | `src/host-runner.ts:153`; `src/host-service.ts:49` |
| R18 | Стоимость снапшота растёт с числом карточек (0.43 мс на 400 карточек / 2.72 мс на 400×20 исполнений) | `src/host-ledger.ts:184-186` |
| R19 | Форменная константа `OVERLAY_EXIT_MS = 140` ↔ CSS `--dsh-tb-motion-close: 140ms` — рассинхрон ломает анимацию | `src/client/board/overlay.tsx:29`; `src/client/board.module.css:45` |
| R20 | Публичные ключи `localStorage` `dsh.tasksFlow.*` — переименование без миграции теряет пользовательские предпочтения; в пакете сосуществуют префиксы `dsh.tasksFlow.*` и `dsh-tasks-flow.*` | `src/client/board/card-view.ts:196-206`; `src/client/board/parse-model-pref.ts:7` |
| R21 | `data-dsh-part` — закрытый перечень; новые значения требуют синхронного обновления контракта в `dsh-skins` | `src/client/board/ExecutionLog.tsx:12-13` |
| R22 | `pnpm test:scripts` красный на этой машине из-за отсутствия `bash` в PATH — ложно-красный сигнал | §5.4 |
| R23 | `repository.url` форка указывает на чужой репозиторий; публикация в npm введёт в заблуждение | §5.6 |

### 7.2. Открытые вопросы

| # | Вопрос | Статус |
|---|---|---|
| Q1 | Как починить `tests/native-panel-registry.spec.ts`: перевести импорт на подпуть `/client` (путь апстрима) или зафиксировать registry-когорту alpha.2 (что = вторая копия SDK, нарушение контракта «одна копия SDK в процессе»)? | решение за пользователем; вариант с `Core` из `README.local.md:63` нерабочий |
| Q2 | Планируется ли подключение пакетов-расширений к форку (4 отдельных изменения API в 4 пакетах) или форк остаётся без них? | не решено; runbook §4 фиксирует «не трогать» как осознанное решение |
| Q3 | Нужно ли переводить агрегат `dsh-web-all` обратно на upstream, чтобы «обычная» установка семейства совпадала с upstream-релизами? | не решено (отчёт **01**, §7.1 п.5) |
| Q4 | Фиксировать ли `dsh.engines.dsh` в манифесте так, чтобы SDK его читал (top-level `engines.dsh`), или полагаться на peer? | не решено (отчёт **01**, §7.1 п.3) |
| Q5 | Переименовывать ли `repository.url` форка на `DennSDV/dsh-web`? | не решено |
| Q6 | Коммитить ли 84 изменённых файла форка (сейчас — только рабочее дерево)? | не решено; **риск потери** (R1) |
| Q7 | Требуется ли отдельный русский словарь — он **уже есть**: `packages/dsh-i18n/src/client/ru/task-board.ts` (400 строк), зарегистрирован под namespace форка `'task-board-sdv'` (`packages/dsh-i18n/src/client/ru/index.ts:45`); вручную покрытие ru по zh-ключам не сверялось | файл и регистрация проверены; полнота покрытия — не проверено; авторитет — `pnpm i18n:check` (зелёный, отчёт **06**, §4.3) |
| Q8 | Полный перечень отличий SDK alpha.2 → alpha.3 помимо пакета слотов | не проверено (систематического диффа 366 пакетов не делалось; отчёт **05**, §7) |
| Q9 | Что именно стоит в npm-реестре между alpha.3 и alpha.4 | проверен только alpha.4 (отчёт **05**, §7) |
| Q10 | Поведение форка при монтировании в профиль рядом с оригиналом (две доски, разные `ledgerId`, оба browser-half грузятся) | не проверено — требует установки (§5.1) и перезапуска DSH пользователем |

---

## 8. Приложение: индекс источников

| Тема | Файл отчёта | Ключевые файлы первоисточников |
|---|---|---|
| Назначение, слои, entry points, сборка, регистрация, установка | **01** `docs/research/01-architecture-and-packaging.md` (§1–7) | `packages/dsh-task-board/package.json`, `cordis.patch.yml`, `tsdown.config.ts`, `tsconfig*.json`, `vitest.config.ts`, `src/index.ts`, `src/core/package-name.ts`, `src/core/extension.ts`, `src/protocol.ts`, `shared/tsdown.client.ts`, `packages/dsh-web-all/{cordis.patch.yml,package.json,aggregate.yml}`, `packages/dsh-web-settings/src/allowlist.ts`, `packages/dsh-i18n/src/client/ru/index.ts` |
| Host: ledger, runner, HTTP, агент-инструменты, расширения | **02** `docs/research/02-host-layer.md` (§1–7) | `src/host-service.ts`, `src/host-ledger.ts`, `src/host-runner.ts`, `src/host-routes.ts`, `src/host/agent-tools.ts`, `src/host/extension-registry.ts`, `src/host/attachments.ts`, `src/host/launch-admission.ts`, `src/power-inhibitor.ts`, `src/host-spend.ts` |
| Core: модель задачи, use-cases, персистентность, расписания | **03** `docs/research/03-core-domain.md` (§1–9) | `src/core/tasks.ts`, `src/core/controller.ts`, `src/core/subtask.ts`, `src/core/store.ts`, `src/core/schedule.ts`, `src/core/use-cases/*`, `src/core/wire-projection.ts`, `src/core/card-defaults.ts`, `src/core/handover.ts`, `src/core/attachment.ts` |
| Client: монтирование, компоненты, i18n, темизация | **04** `docs/research/04-client-layer.md` (§1–7) | `src/client/index.ts`, `src/client/native-panel.tsx`, `src/client/host-api.ts`, `src/client/service.ts`, `src/client/locales.ts`, `src/client/TaskBoardSettingsCard.tsx`, `src/client/seats.tsx`, `src/client/board/*`, `src/client/*.module.css`, `scripts/i18n-audit.mjs` |
| Протокол, расширения, когорты DSH SDK | **05** `docs/research/05-protocol-extensions-sdk.md` (§1–7) | `src/protocol.ts`, `src/core/extension.ts`, `src/host/extension-registry.ts`, `src/core/wire-projection.ts`, `packages/dsh-task-board-{github,team,ssh,remote}/src/**`, `shared/host/*.ts`, `dsh-client-ui-slots` (alpha.2 / alpha.3 / alpha.4), npm-реестр |
| Тесты, гейты, фактические прогоны | **06** `docs/research/06-tests-and-quality-gates.md` (§1–8) | `packages/dsh-task-board/tests/**` (115 файлов), `vitest.config.ts`, `vitest.setup.ts`, `scripts/{test-shard,test-standards,verify-docs,verify-registry,coverage-gate,i18n-audit,emoji-audit,runtime-deps-check,host-sdk-link,sync-shared}.mjs`, `scripts/*.test.mjs`, `.github/workflows/{ci,nightly}.yml` |
| Локальные документы | — | `README.local.md` (118 строк), `docs/parallel-install-runbook.md` (239 строк), `AGENTS.md` (проект) |
| Состояние профиля (проверено в этой сессии) | — | `C:\Users\Denis\.dsh\profiles\web\package.json`; `…\node_modules\@linxin666\`; `…\.plugin-manager\logs\operation-IqMDUE\pnpm.log`; `…\pnpm-lock.yaml` |
| Состояние репозитория (проверено в этой сессии) | — | `git remote -v`, `git branch -a`, `git rev-parse HEAD/origin/sdv/v0.4.22/v0.4.22`, `git log --oneline v0.4.22..HEAD`, `git diff --stat HEAD`, `git status --porcelain`, `git tag -l "v0.4.2*"`, `git submodule status` |
| Установленный SDK (проверено в этой сессии) | — | `C:\Users\Denis\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\package.json`; `…\dsh-client-ui-slots\{package.json,lib/index.js,lib/types/client/index.d.ts}` |

---

*Свод подготовлен по шести research-отчётам (`docs/research/01…06`) с независимой перепроверкой
спорных фактов по первичным источникам. Изменения в репозитории не вносились: правился только
этот файл; коммитов, смены ветки и push не выполнялось.*
