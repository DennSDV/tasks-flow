# Область 5 — Протокол, расширения, интеграция с DSH SDK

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
> Актуальная идентичность: `.agents/notes/implemented/architecture/2026-12-07-tasks-flow-identity.md`
> в монорепозитории; актуальный runbook: `docs/parallel-install-runbook.md`.

Исследование по первичным источникам: код форка `dsh-web/packages/dsh-task-board/`,
код пакетов-расширений, манифесты, установленный SDK (`C:\Users\Denis\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh`),
npm-тарболы `@deepseek-ai/dsh-client-ui-slots` версий 0.2.3-alpha.2 и 0.2.3-alpha.4.
Ссылки — `путь:строка`; пути в `dsh-web/` даны относительно корня монорепозитория.
Пути в установленном SDK — абсолютные. Что не удалось подтвердить чтением кода, помечено «не проверено».

Плагин: `@linxin666/dsh-client-ui-task-board-sdv` (`packages/dsh-task-board/package.json:2`), версия `0.4.22` (`packages/dsh-task-board/package.json:4`).
Все пакеты-расширения живут в том же монорепозитории и не менялись при форке (см. §3).

---

## 1. Wire-протокол

### 1.1. Где определены типы

Единственный факт-источник wire-форматов — `packages/dsh-task-board/src/protocol.ts` (665 строк).
Все типы и константы протокола выводятся оттуда; другие модули только импортируют.

| Что | Символ | Ссылка |
|---|---|---|
| Текущая версия схемы | `TASK_BOARD_SCHEMA_VERSION = 7` | `packages/dsh-task-board/src/protocol.ts:15` |
| Legacy-версии схемы | v6, v5, v4, v3, v2 | `packages/dsh-task-board/src/protocol.ts:17-25` |
| Версия, после которой правила несут Host-зону | `TASK_BOARD_ZONE_STAMP_SCHEMA_VERSION = 4` | `packages/dsh-task-board/src/protocol.ts:32` |
| Список мигрируемых версий | `TASK_BOARD_MIGRATABLE_SCHEMA_VERSIONS` | `packages/dsh-task-board/src/protocol.ts:40-46` |
| Префикс HTTP-маршрутов | `TASK_BOARD_API_PREFIX = '/api/task-board-sdv'` | `packages/dsh-task-board/src/protocol.ts:53` |
| Снимок питания | `PowerPhase`, `TaskBoardPowerSnapshot` | `packages/dsh-task-board/src/protocol.ts:61-71` |
| Снимок планировщика | `TaskBoardSchedulerSnapshot` | `packages/dsh-task-board/src/protocol.ts:73-79` |
| Полный снимок доски | `TaskBoardSnapshot` | `packages/dsh-task-board/src/protocol.ts:81-134` |
| Каталог моделей | `TaskBoardModelCatalog` | `packages/dsh-task-board/src/protocol.ts:142-144` |
| Кадр SSE | `TaskBoardEventPayload` | `packages/dsh-task-board/src/protocol.ts:147-152` |
| Запрос разбора текста | `TaskBoardParseRequest`, `TaskBoardParseDraft`, `parseTaskParseRequest`, `isTaskParseDraft` | `packages/dsh-task-board/src/protocol.ts:158-186` |
| Объединение действий | `TaskBoardAction` | `packages/dsh-task-board/src/protocol.ts:188-235` |
| Конверт действия | `TaskBoardActionEnvelope` | `packages/dsh-task-board/src/protocol.ts:237-246` |
| Строгий разбор конверта | `parseActionEnvelope` | `packages/dsh-task-board/src/protocol.ts:513-519` |

### 1.2. Версии и обратная совместимость

Версионирование двух независимых осей:

**Ось 1 — схема файла-реестра (persisted ledger).** Текущая — v7. Документы поколений v2..v6 мигрируются на месте при старте Host'а без потерь; список мигрируемых версий — константа (`packages/dsh-task-board/src/protocol.ts:40-46`), а не «последняя известная». Миграция v4 — последняя, на которой правила расписания получают Host-зону (`packages/dsh-task-board/src/protocol.ts:26-32`). Файл реестра — `ledger-v2.json` (имя историческое) в каталоге `$DSH_HOME/task-board-sdv/` (`packages/dsh-task-board/src/host-ledger.ts:565`, `packages/dsh-task-board/src/host-ledger.ts:577-578`). Миграция падает явно с сохранением исходного файла, а не обнуляет реестр (`packages/dsh-task-board/src/host-ledger.ts:1877`, `packages/dsh-task-board/src/host-ledger.ts:1881`).

**Ось 2 — контракт расширений.** `TASK_BOARD_API_VERSION = 1` (`packages/dsh-task-board/src/core/extension.ts:33`). Версия контракта НЕ совпадает с версией схемы: расширение версии 1 обязано работать против доски любой схемы реестра. Несовпадение версии контракта отвергается видимо и не мешает доске обслуживать остальных (`packages/dsh-task-board/src/host/extension-registry.ts:331-335`).

Обратная совместимость на уровне wire обеспечивается двумя приёмами:

1. **Опциональные поля снимка.** Новые поля добавляются как `?`: `sessionDefaultPermission?`, `maxSubtaskDepth?`, `cardDefaults?`, `extensions?`, `extensionsRevision?`, `attachmentLimits?` (`packages/dsh-task-board/src/protocol.ts:88-133`). Старый браузер их просто не читает.
2. **Инкрементальные члены capability-face при неизменной версии контракта.** `sessions?` (`packages/dsh-task-board/src/core/extension.ts:425`), `launch?` (`packages/dsh-task-board/src/core/extension.ts:433`), `registerGrouping?` (`packages/dsh-task-board/src/core/extension.ts:523`) объявлены опциональными сознательно: «API version stays 1, so a provider built against this revision probes the face and keeps working against a board that serves none» (`packages/dsh-task-board/src/core/extension.ts:420-424`). Провайдер сначала проверяет наличие члена и только потом им пользуется.

### 1.3. Сообщения

**Конверт.** `{ requestId, action, initiator? }`. `requestId` — ключ идемпотентности реестра; `initiator` — метка вызывающего для журнала исполнения, «клиентское утверждение, не граница доверия» (`packages/dsh-task-board/src/protocol.ts:237-246`). Разбор строгий: ровно допустимые ключи конверта (`requestId`, `action`, `initiator`), `requestId` — непустая строка до 256 символов (`packages/dsh-task-board/src/protocol.ts:529-531`). Каждый вид действия проверяется своим exact-keys набором; неизвестный `kind` отвергается через `default: return undefined` (`packages/dsh-task-board/src/protocol.ts:662-663`).

**Действия** (`packages/dsh-task-board/src/protocol.ts:188-235`): `import`, `create`, `update`, `delete`, `move`, `archive`, `restore`, `settle`, `record-external-outcome`, `set-schedule`, `run`, `rerun`, `rework`, `confirm-permission`, `set-parent`, `rename-tag`, `delete-tag`, `extension-action`. Последнее — единственное, через что общается провайдер: обобщённое `{ kind: 'extension-action', extensionId, action, taskId?, payload? }` (`packages/dsh-task-board/src/protocol.ts:235`); никакой словарь провайдеров в протоколе доски отсутствует.

**SSE-кадр** несёт только `revision`, `extensionsRevision?`, `scheduler`, `power` — список задач не передаётся (`packages/dsh-task-board/src/protocol.ts:147-152`). Событие отправляется отдельным маршрутом; полный снимок доска читает по `/state`.

**Ограничения при разборе:** длина `initiatedBy` ≤ 200 (`packages/dsh-task-board/src/protocol.ts:56`), длина summary/retryHint ≤ 1000 (`packages/dsh-task-board/src/protocol.ts:59`), длина инструкций rework ≤ `TASK_BOARD_MESSAGE_MAX_LENGTH` = 4000 (`packages/dsh-task-board/src/core/extension.ts:75`, проверка `packages/dsh-task-board/src/protocol.ts:650`).

### 1.4. HTTP-поверхность

Маршруты объявлены в `packages/dsh-task-board/src/host-routes.ts:300-554`, префикс берётся из протокола:

| Маршрут | Метод | Назначение | Ссылка |
|---|---|---|---|
| `/api/task-board-sdv/state` | GET | полный снимок доски | `packages/dsh-task-board/src/host-routes.ts:311-319` |
| `/api/task-board-sdv/action` | POST | действие через конверт | `packages/dsh-task-board/src/host-routes.ts:320-352` |
| `/api/task-board-sdv/events` | GET | SSE-поток (heartbeat 15 с) | `packages/dsh-task-board/src/host-routes.ts:353-414`, `packages/dsh-task-board/src/host-routes.ts:35` |
| `/api/task-board-sdv/parse` | POST | разбор текста в черновик карточки | `packages/dsh-task-board/src/host-routes.ts:415` |
| `/api/task-board-sdv/model-catalog` | GET | каталог моделей | `packages/dsh-task-board/src/host-routes.ts:459` |
| `/api/task-board-sdv/attachments/upload` | POST | загрузка вложения | `packages/dsh-task-board/src/host-routes.ts:472` |
| `/api/task-board-sdv/attachments/image?id=` | GET | чтение изображения вложения | `packages/dsh-task-board/src/host-routes.ts:517` |

Все маршруты принудительно помечены `auth: 'anonymous'`: собственная доверенная ограда доски (Host/Origin, DSH-соединение, парное устройство) должна оставаться доступной при `webServer`-дефолте `auth: 'required'` (`packages/dsh-task-board/src/host-routes.ts:549-554`). Отдельный заголовок прокси-токена форка — `x-dsh-task-board-sdv-proxy-token` (`packages/dsh-task-board/src/host-routes.ts:42`).

### 1.5. Потребители протокола

| Модуль | Что берёт из `protocol.ts` | Ссылка |
|---|---|---|
| `src/host-ledger.ts` | версии схемы, `TaskBoardAction`, `TaskBoardSchedulerSnapshot` | `packages/dsh-task-board/src/host-ledger.ts:32` |
| `src/host-service.ts` | `TASK_BOARD_SCHEMA_VERSION`, `TaskBoardAction`, `TaskBoardEventPayload`, `TaskBoardSnapshot` | `packages/dsh-task-board/src/host-service.ts:13` |
| `src/host-routes.ts` | префикс, парсер конверта, снимок | `packages/dsh-task-board/src/host-routes.ts:14` |
| `src/index.ts` | `TaskBoardAction` (публикация сервиса) | `packages/dsh-task-board/src/index.ts:36` |
| `src/host/agent-tools.ts` | `TaskBoardAction`, `TaskBoardSnapshot` | `packages/dsh-task-board/src/host/agent-tools.ts:34` |
| `src/host/extension-registry.ts` | `TaskBoardAction`, `TaskBoardSnapshot` | `packages/dsh-task-board/src/host/extension-registry.ts:14` |
| `src/power-inhibitor.ts` | `PowerPhase`, `TaskBoardPowerSnapshot` | `packages/dsh-task-board/src/power-inhibitor.ts:4` |
| `src/host-ai.ts` | `TaskBoardParseDraft`, `TaskBoardParseRequest` | `packages/dsh-task-board/src/host-ai.ts:14` |
| `src/core/controller.ts` | снимок и действия для браузерной половины | `packages/dsh-task-board/src/core/controller.ts:32` |
| `src/core/extension.ts` | `TaskBoardAction`, `TaskBoardModelCatalog`, `TaskBoardSnapshot` | `packages/dsh-task-board/src/core/extension.ts:15` |
| `src/core/wire-projection.ts` | `TaskBoardSnapshot` | `packages/dsh-task-board/src/core/wire-projection.ts:16` |
| `src/client/host-api.ts` | клиентский транспорт протокола | `packages/dsh-task-board/src/client/host-api.ts:15` |
| `src/client/TaskBoardSettingsCard.tsx` | `TaskBoardModelCatalog`, `TaskBoardPowerSnapshot`, префикс | `packages/dsh-task-board/src/client/TaskBoardSettingsCard.tsx:11-12` |

Замыкание протокола на примере: `TaskBoardHostService.snapshot()` — единственная точка, собирающая снимок (`packages/dsh-task-board/src/host-service.ts:500-509`), и он же выдаёт `extensions?` наружу; `applyVerified` — единственная точка записи с проверкой вложений (`packages/dsh-task-board/src/host-routes.ts:339`).

---

## 2. Модель расширений и слотов

### 2.1. Соглашение об именовании

Доска публикует **одно имя cordis-сервиса** в обеих половинах (`taskBoardSdv` в форке) и **четыре дочерних слота** расширений.
Слоты — глобальное пространство: повторное объявление одного и того же дочернего ключа отвергается (`packages/dsh-task-board/src/core/extension.ts:36-39`).

| Что | Значение в форке | Ссылка |
|---|---|---|
| Имя сервиса (host и client) | `taskBoardSdv` | `packages/dsh-task-board/src/core/extension.ts:26` |
| Версия контракта | `TASK_BOARD_API_VERSION = 1` | `packages/dsh-task-board/src/core/extension.ts:33` |
| Слот деталей карточки | `task-board-sdv.detail.section` | `packages/dsh-task-board/src/core/extension.ts:41` |
| Слот настроек провайдера | `task-board-sdv.settings.section` | `packages/dsh-task-board/src/core/extension.ts:43` |
| Слот украшения карточки | `task-board-sdv.card.decoration` | `packages/dsh-task-board/src/core/extension.ts:45` |
| Слот компоновки новой карточки | `task-board-sdv.compose.section` | `packages/dsh-task-board/src/core/extension.ts:51` |
| Список всех слотов расширений | `TASK_BOARD_EXTENSION_SEATS` | `packages/dsh-task-board/src/core/extension.ts:54-59` |

Объявление слотов в типах — `declare module '@deepseek-ai/dsh-client-ui-slots'` в `packages/dsh-task-board/src/client/index.ts:102-126` (`web-ui.plugin.item` + четыре `task-board-sdv.*`).

### 2.2. Таблица слотов и их владельцев

| Слот | Вид / scope | Кто объявляет | Кто рендерит | Кто регистрируется | Ссылка |
|---|---|---|---|---|---|
| `sidebar.panellist` | list / root | оболочка DSH | оболочка | форк (строка панели, `order: 20`) | `packages/dsh-task-board/src/client/native-panel.tsx:35`, `packages/dsh-task-board/src/client/native-panel.tsx:116-123` |
| `main` | keyed / root | оболочка DSH | оболочка | форк (страница доски, `key: 'task-board-sdv'`) | `packages/dsh-task-board/src/core/controller.ts:85`, `packages/dsh-task-board/src/client/native-panel.tsx:125-136` |
| `main` → `task-board-sdv.detail.section` | list / root | форк (в `children` записи `main`) | форк (`renderSlot`) | провайдеры | `packages/dsh-task-board/src/client/native-panel.tsx:131`, `packages/dsh-task-board/src/client/seats.tsx:48` |
| `main` → `task-board-sdv.card.decoration` | list / root | форк | форк | провайдеры | `packages/dsh-task-board/src/client/native-panel.tsx:132`, `packages/dsh-task-board/src/client/seats.tsx:50` |
| `main` → `task-board-sdv.compose.section` | list / root | форк | форк | провайдеры | `packages/dsh-task-board/src/client/native-panel.tsx:133`, `packages/dsh-task-board/src/client/seats.tsx:51` |
| `web-ui.plugin.item` | list / root | `dsh-web-settings` | группа Web UI | форк (карточка настроек, `id: 'task-board-sdv'`, `order: 110`) | `packages/dsh-task-board/src/client/index.ts:115`, `packages/dsh-task-board/src/client/index.ts:204-214` |
| `web-ui.plugin.item` → `task-board-sdv.settings.section` | list / root | форк (в `children` карточки) | форк | провайдеры | `packages/dsh-task-board/src/client/index.ts:211` |
| `plugins.bundle.config` | keyed / root | официальный harness | официальная страница плагинов | форк (альтернативное место карточки) | `shared/client/settings/plugin-card-seat.ts:45` |
| `task-board.detail.section` | list / root | **оригинальная** доска | **оригинальная** доска | github / team / ssh | `packages/dsh-task-board-github/src/client/index.ts:61` |
| `task-board.settings.section` | list / root | **оригинальная** доска | **оригинальная** доска | github / team / ssh | `packages/dsh-task-board-github/src/client/index.ts:63` |
| `task-board.card.decoration` | list / root | **оригинальная** доска | **оригинальная** доска | github / team / ssh | `packages/dsh-task-board-github/src/client/index.ts:65` |
| `task-board.compose.section` | list / root | **оригинальная** доска | **оригинальная** доска | ssh | `packages/dsh-task-board-ssh/src/client/index.ts:67` |

Выбор места карточки настроек — не «проба декларации», а наличие сервиса `webUiSettings`: группа `dsh-web-settings` загружена → семейное место, иначе официальный keyed-слот (`shared/client/settings/plugin-card-seat.ts:23-35`, `packages/dsh-task-board/src/client/index.ts:475`).

### 2.3. Capability-face: что видит провайдер

Host-face (`TaskBoardExtensionHost`, `packages/dsh-task-board/src/core/extension.ts:418-443`):

| Член | Смысл | Ссылка |
|---|---|---|
| `tasks.list/get/create/patchContent/setStatus/linked` | работа с карточками через гейты доски | `packages/dsh-task-board/src/core/extension.ts:228-250` |
| `tasks.rework` | перегон в том же сеансе (инкрементальный член) | `packages/dsh-task-board/src/core/extension.ts:269`, `packages/dsh-task-board/src/host/extension-registry.ts:70` |
| `sessions?.followUp` | доставка сообщения в сеанс карточки (необязателен) | `packages/dsh-task-board/src/core/extension.ts:276-287` |
| `launch?.intercept` | перехват запуска (необязателен) | `packages/dsh-task-board/src/core/extension.ts:360-368`, `packages/dsh-task-board/src/host/extension-registry.ts:599-604` |
| `integration.read/write` | чтение/запись собственной полезной нагрузки карточки | `packages/dsh-task-board/src/core/extension.ts:370`, `packages/dsh-task-board/src/host/extension-registry.ts:587-593` |
| `events.onStatusChanged/onExecutionSettled/onTaskDeleted` | три семейства событий | `packages/dsh-task-board/src/core/extension.ts:407-411` |
| `publish(summary)` | публикация сводки в `extensions[id]` | `packages/dsh-task-board/src/core/extension.ts:440` |
| `registerTool(definition)` | регистрация model-visible инструмента | `packages/dsh-task-board/src/core/extension.ts:442` |

Сам провайдер (`TaskBoardExtension`, `packages/dsh-task-board/src/core/extension.ts:446-473`): `id`, `apiVersion`, `enabled?`, `start?`, `stop?`, `handleAction?`, `describeTask?`, `describeRun?`.

Client-face (`TaskBoardClientFace`, `packages/dsh-task-board/src/core/extension.ts:514-528`): `dispatch`, `registerVisibility`, `registerGrouping?`, `subscribe`, `snapshot`.
Реализация — `TaskBoardClientService` (`packages/dsh-task-board/src/client/service.ts:28`, `packages/dsh-task-board/src/client/service.ts:67-99`).

### 2.4. Ограничения и границы доверия

| Ограничение | Значение | Ссылка |
|---|---|---|
| Размер одной полезной нагрузки | 64 КиБ (JSON-сериализация) | `packages/dsh-task-board/src/core/extension.ts:67` |
| Глубина вложенности полезной нагрузки | 64 | `packages/dsh-task-board/src/core/extension.ts:78` |
| Длина произвольного текста провайдера | 4000 символов | `packages/dsh-task-board/src/core/extension.ts:75` |
| Валидация полезной нагрузки | `isTaskBoardExtensionPayload` | `packages/dsh-task-board/src/core/extension.ts:116-124` |
| Нормализация контейнера `integrations` | `normalizeTaskIntegrations` (битая запись отбрасывается одна) | `packages/dsh-task-board/src/core/extension.ts:144-155` |
| Учёт credential'ов при выходе наружу | `CREDENTIAL_KEYS` + `withoutCredentials` | `packages/dsh-task-board/src/core/wire-projection.ts:31-39`, `packages/dsh-task-board/src/core/wire-projection.ts:42-51` |

Съём credential'ов — единственная реализация исходящей проекции; реестр хранит значение дословно, наружу уходит копия без них (`packages/dsh-task-board/src/core/wire-projection.ts:5-12`).
Набор снимаемых ключей: `leasetoken`, `lease_token`, `token`, `secret`, `password`, `apikey`, `credential` — сравнение целого ключа, регистронезависимо (`packages/dsh-task-board/src/core/wire-projection.ts:26-39`).

### 2.5. Реестр расширений (host)

`packages/dsh-task-board/src/host/extension-registry.ts` (809 строк):

| Что | Ссылка |
|---|---|
| Тип ошибки расширения | `packages/dsh-task-board/src/host/extension-registry.ts:43` |
| Реестр model-visible инструментов | `packages/dsh-task-board/src/host/extension-registry.ts:59-61` |
| Зависимости реестра (опциональные `followUp`, `rework`, `toolRegistry`) | `packages/dsh-task-board/src/host/extension-registry.ts:73-94` |
| Отказ регистрации во время выгрузки fiber'а | `packages/dsh-task-board/src/host/extension-registry.ts:134-136` |
| `registerExtension` (идемпотентно по id, проверка `apiVersion`) | `packages/dsh-task-board/src/host/extension-registry.ts:322-340` |
| `handleAction` (три вида отказа) | `packages/dsh-task-board/src/host/extension-registry.ts:354-367` |
| Единственный гейт запуска `interceptLaunch` | `packages/dsh-task-board/src/host/extension-registry.ts:384-403` |
| `describeTask` / `describeRun` | `packages/dsh-task-board/src/host/extension-registry.ts:409-416` |
| Сборка capability-face (`capabilities`) | `packages/dsh-task-board/src/host/extension-registry.ts:566-613` |
| `registerTool` (приватный) | `packages/dsh-task-board/src/host/extension-registry.ts:794-808` |

Публикация сервиса доски (host) — `packages/dsh-task-board/src/index.ts:660-667`; клиентский сервис под тем же именем — `packages/dsh-task-board/src/client/index.ts:199`.
Оба публикуются через `ctx.provide`, где повторная регистрация имени бросает исключение — поэтому имя и есть граница изоляции форка от оригинала.

---

## 3. Таблица пакетов-расширений

**Главный вывод: все четыре пакета-расширения подключаются к ОРИГИНАЛЬНОЙ доске (`taskBoard`, слоты `task-board.*`), а не к форку.** Ни один из них не был изменён при форке: единственное упоминание `task-board-sdv` во всём коде четырёх пакетов — добавленный в таблицу порядка секций инструментов номер полосы (`packages/dsh-task-board-github/src/tool-surface.ts:38`; то же в `packages/dsh-agents/src/tool-surface.ts:38`, вне пакетов-расширений), и это не ссылка на сервис или слот. Поиск по `packages/dsh-task-board-team`, `packages/dsh-task-board-ssh`, `packages/dsh-task-board-remote` не даёт ни одного совпадения по `task-board-sdv` / `taskBoardSdv`.

| Пакет | npm-имя | Что добавляет | К какому сервису подключён | Слоты | Расширяет форк или оригинал | Ссылка |
|---|---|---|---|---|---|---|
| `dsh-task-board-github` | `@linxin666/dsh-client-ui-task-board-github` | Провайдер синхронизации GitHub Issues: host-половина регистрирует расширение и публикует свою сводку; девять model-visible инструментов `task_board_github_setup / _repositories / _list / _get / _refresh / _create_pr / _comment / _close_issue / _link_pr` | `taskBoard` (host: `ctx.inject(['taskBoard'])`; client: `ctx.inject(['taskBoard'])` ×2) | `task-board.detail.section`, `task-board.settings.section`, `task-board.card.decoration` | **ОРИГИНАЛ** | `packages/dsh-task-board-github/src/core/contract.ts:21`, `packages/dsh-task-board-github/src/index.ts:537`, `packages/dsh-task-board-github/src/client/github/extension.ts:87`, `packages/dsh-task-board-github/src/client/github/extension.ts:110`, `packages/dsh-task-board-github/src/client/index.ts:58-65`, `packages/dsh-task-board-github/src/host/tools.ts:105-402` |
| `dsh-task-board-team` | `@linxin666/dsh-client-ui-task-board-team` | Провайдер team-hub: связывает членов локальных `dsh-agents`, зеркалит облачные задачи team-hub на доску, хранит Host-токен в custody, комментирует (`team_comment`) | `taskBoard` (host: `ctx.inject(['taskBoard'])`; client: `ctx.inject(['taskBoard'])` ×2) | `task-board.detail.section`, `task-board.settings.section`, `task-board.card.decoration` | **ОРИГИНАЛ** | `packages/dsh-task-board-team/src/core/contract.ts:22`, `packages/dsh-task-board-team/src/index.ts:376`, `packages/dsh-task-board-team/src/client/team/extension.ts:102`, `packages/dsh-task-board-team/src/client/team/extension.ts:124`, `packages/dsh-task-board-team/src/client/index.ts:43-50`, `packages/dsh-task-board-team/src/host/tools.ts:39` |
| `dsh-task-board-ssh` | `@linxin666/dsh-client-ui-task-board-ssh` | Провайдер удалённого исполнения: карточка, прибитая к хосту `dsh-ssh`, исполняется там как headless-сессия агента с POSIX-launcher'ом; четыре model-visible инструмента `task_board_ssh`, `task_board_ssh_target`, `task_board_ssh_status`, `task_board_ssh_follow_up` | `taskBoard` + `dshSsh` (host: `ctx.inject(['taskBoard','dshSsh'])`; client: `ctx.inject(['taskBoard'])` ×2) | `task-board.detail.section`, `task-board.settings.section`, `task-board.card.decoration`, **`task-board.compose.section`** | **ОРИГИНАЛ** | `packages/dsh-task-board-ssh/src/core/contract.ts:35`, `packages/dsh-task-board-ssh/src/index.ts:172`, `packages/dsh-task-board-ssh/src/client/ssh/extension.ts:88`, `packages/dsh-task-board-ssh/src/client/ssh/extension.ts:111`, `packages/dsh-task-board-ssh/src/client/index.ts:58-67`, `packages/dsh-task-board-ssh/src/host/tools.ts:26` |
| `dsh-task-board-remote` | `@linxin666/dsh-task-board-remote` | Host-only мост доски на удалённую поверхность: публикует capability `board.v1` в шве `remoteBridge` (методы `board.snapshot`, `board.options`, `board.apply`; топик `board.changed`) и ленту изменений | `remoteBridge` + `taskBoard` (`ctx.inject([REMOTE_BRIDGE_SERVICE])`, `ctx.inject([REMOTE_BRIDGE_SERVICE, BOARD_SERVICE])`) | слотов не занимает (host-only, без browser-половины) | **ОРИГИНАЛ** | `packages/dsh-task-board-remote/src/core/seam.ts:13`, `packages/dsh-task-board-remote/src/core/seam.ts:16`, `packages/dsh-task-board-remote/src/index.ts:48`, `packages/dsh-task-board-remote/src/index.ts:60`, `packages/dsh-task-board-remote/src/protocol.ts:14-24` |

Уточнения к таблице:

* Расширение **не импортирует** пакет доски: контракт пересказан «в том же виде» в собственном `core/contract.ts`, а поиск сервиса идёт по общему имени (`packages/dsh-task-board-github/src/core/contract.ts:1-15`, `packages/dsh-task-board-github/src/core/contract.ts:244`, `packages/dsh-task-board-github/src/core/contract.ts:258`).
* Идентификаторы расширений: `github` (`packages/dsh-task-board-github/src/core/types.ts:20`), `task-board-team` (`packages/dsh-task-board-team/src/core/identity.ts:19`), `ssh` (`packages/dsh-task-board-ssh/src/core/action.ts:17`).
* `dsh-task-board-remote` — единственный пакет без browser-половины (`packages/dsh-task-board-remote/package.json`, поле `dsh.client` отсутствует); его «слот» — шов протокола удалённого моста, а не слот UI.
* Порядок загрузки в агрегате закреплён: расширения должны идти после строки доски, иначе они просто ждут сервис (`packages/dsh-web-all/aggregate.yml:20-27`, `packages/dsh-task-board-github/cordis.patch.yml:9-12`).

### 3.1. Что из этого следует

Форк живёт рядом с оригиналом как **вторая, независимая доска**: своя cordis-служба (`taskBoardSdv`), свой HTTP-префикс (`/api/task-board-sdv`), своя папка реестра (`$DSH_HOME/task-board-sdv/`), свои инструменты (`task_board_sdv_*`), свой namespace локализации и настроек (`task-board-sdv`).
Ни один из пакетов-расширений к ней **не подключён** — ни к одному из четырёх слотов `task-board-sdv.*` они не обращаются, сервис `taskBoardSdv` они не запрашивают.
Следствие: функциональность GitHub-синка, team-hub, удалённого SSH-исполнения и удалённой поверхности в форке **отсутствует**; она работает только с оригинальной доской.
Это ровно то, что зафиксировано в `README.local.md:101-102`, и код это подтверждает построчно.

Чтобы набор расширений работал с форком, потребовалось бы завести в каждом пакете форкнутые копии `core/contract.ts` с именем `taskBoardSdv` и слотами `task-board-sdv.*` (по образцу `packages/dsh-task-board-github/src/core/contract.ts:21-31` → `packages/dsh-task-board/src/core/extension.ts:26,41-51`) — то есть 4 отдельных изменения API в 4 пакетах.

---

## 4. Используемые API DSH SDK

### 4.1. Host-половина (`packages/dsh-task-board/src/index.ts`)

| API | Назначение | Ссылка |
|---|---|---|
| `ctx.inject(['systemPrompt','typertGateway','workspaceRegistry','webServer','agents','commands'])` | жёсткие зависимости host-половины | `packages/dsh-task-board/src/index.ts:46` |
| `ctx.get('tools')` | реестр model-visible инструментов (необязателен) | `packages/dsh-task-board/src/index.ts:345` |
| `ctx.get('timer')` | таймеры host'а | `packages/dsh-task-board/src/index.ts:363` |
| `ctx.get('permissionPresets')` | базовый пресет разрешений по умолчанию | `packages/dsh-task-board/src/index.ts:394` |
| `ctx.get('llm')` | предикт модели и проверка модальностей | `packages/dsh-task-board/src/index.ts:412` |
| `ctx.get('attachments')` | официальное хранилище вложений (необязательно) | `packages/dsh-task-board/src/index.ts:430` |
| `ctx.provide('taskBoardSdv', {...})` | публикация capability-face | `packages/dsh-task-board/src/index.ts:660-667` |
| `ctx.systemPrompt.section({...})` | объявление модели о доске (по флажку `announceToAgent`) | `packages/dsh-task-board/src/index.ts:801-809` |
| `ctx.tools.register` (через `buildTaskBoardTools`) | восемь инструментов `task_board_sdv_*` | `packages/dsh-task-board/src/index.ts:691`, `packages/dsh-task-board/src/host/agent-tools.ts:70-79` |
| `ctx.on('loader/volatile-update')` | перечитывание volatile-конфигурации | `packages/dsh-task-board/src/index.ts:815` |

Порядок секций системного промпта берётся из семейной таблицы (`packages/dsh-task-board/src/index.ts:41`; полоса форка `task-board-sdv: 205` — `shared/host/tool-surface.ts:31-39`, `shared/host/tool-surface.ts:53`).

### 4.2. Browser-половина (`packages/dsh-task-board/src/client/index.ts`)

| API | Назначение | Ссылка |
|---|---|---|
| `ctx.inject(['slots','sessions','workspaces','connection','configForms','locale','remote','remote.session','uiWorkspace','layout'])` | жёсткие зависимости browser-половины | `packages/dsh-task-board/src/client/index.ts:153` |
| `ctx.slots.inject('sidebar.panellist'|'main', ...)` | отложенная регистрация панели | `packages/dsh-task-board/src/client/native-panel.tsx:116`, `packages/dsh-task-board/src/client/native-panel.tsx:125` |
| `ctx.slots.register({...children})` | объявление дочерних слотов провайдеров | `packages/dsh-task-board/src/client/native-panel.tsx:130-134` |
| `ctx.locale.register('task-board-sdv', {zh,en})` | словари; повторная регистрация отвергается | `packages/dsh-task-board/src/client/index.ts:176` |
| `ctx.locale.bind(NS)` | привязка переводчика к модульному `t()` | `packages/dsh-task-board/src/client/index.ts:186` |
| `ctx.provide('taskBoardSdv', clientService)` | публикация browser-сервиса | `packages/dsh-task-board/src/client/index.ts:199` |
| `ctx.get('webUiSettings')` | семейный binder форм настроек (необязателен) | `packages/dsh-task-board/src/client/index.ts:475` |
| `ctx.configForms` | чтение/запись полей формы | `packages/dsh-task-board/src/client/index.ts:480` |
| `ctx.inject(['remote.agentPresets'], ...)` | лента agent-пресетов | `packages/dsh-task-board/src/client/index.ts:249` |
| `declare module '@deepseek-ai/cordis'` → `webUiSettings?` | необязательная сервисная зависимость | `packages/dsh-task-board/src/client/index.ts:134-143` |
| `declare module '@deepseek-ai/dsh-client-ui-slots'` | объявление `SlotMap` и `LocaleNamespaceMap` | `packages/dsh-task-board/src/client/index.ts:102-126` |

Все `@deepseek-ai/*` в browser-половине — **только type-only** импорты: `packages/dsh-task-board/src/client/index.ts:18` и `packages/dsh-task-board/src/client/native-panel.tsx:22` — ровно `import type {} from '@deepseek-ai/dsh-client-ui-slots'`. Это соответствует правилу чистоты браузерного bundle (`packages/AGENTS.md:55-56`; `docs/architecture.md:63`).

### 4.3. `shared/` — переиспользуемая библиотека семейства

`shared/` — единственный факт-источник кросс-пакетных модулей; копии в пакетах генерируются `scripts/sync-shared.mjs` и правке вручную не подлежат (`packages/AGENTS.md`; манифест копирования — `scripts/sync-shared.mjs:51`).

| Модуль | Роль | Что даёт | Ссылка |
|---|---|---|---|
| `shared/host/http.ts` | HTTP-примитивы | ограниченное чтение JSON (64 КиБ по умолчанию), `asJsonObject`, `withIdentityEncoding` (принудительный `accept-encoding: identity` из-за dsh-http-proxy/undici), `writeJson` | `shared/host/http.ts:21`, `shared/host/http.ts:35`, `shared/host/http.ts:88`, `shared/host/http.ts:106`, `shared/host/http.ts:117` |
| `shared/host/mount-once.ts` | защита от двойного монтирования | глобальный символьный реестр `Symbol.for('dsh-web.mounted-plugins')`; повторный mount — no-op, повторный запрос ставится в очередь до освобождения держателя | `shared/host/mount-once.ts:48`, `shared/host/mount-once.ts:99-141` |
| `shared/host/loopback.ts` | доверенная ограда loopback | распознавание IPv4 loopback, loopback-хоста, прокси-запроса (`cf-connecting-ip`, `x-forwarded-for`), loopback-запроса, форварднутого loopback-запроса | `shared/host/loopback.ts:29`, `shared/host/loopback.ts:37`, `shared/host/loopback.ts:46`, `shared/host/loopback.ts:58`, `shared/host/loopback.ts:71`, `shared/host/loopback.ts:108` |
| `shared/host/tool-surface.ts` | порядок секций инструментов | таблица полос `PLUGIN_TOOL_SECTION_ORDERS` (в форке добавлена полоса `task-board-sdv: 205`) и слот `EXTENSION_TOOL_SECTION_ORDER = 210` для внешних расширений | `shared/host/tool-surface.ts:31-39`, `shared/host/tool-surface.ts:53` |
| `shared/host/dsh-home.ts` | пути данных | `expandHome`, `resolveDshHome` (переменная `DSH_HOME`, иначе `~/.dsh`), `dshHome()` | `shared/host/dsh-home.ts:12`, `shared/host/dsh-home.ts:26`, `shared/host/dsh-home.ts:39` |
| `shared/host/connection-trust.ts` | доверие соединению | `HostConnectionService` с необязательными `requestRejection`/`admit`, `connectionAdmits`, `captureConnection` | `shared/host/connection-trust.ts:12-15`, `shared/host/connection-trust.ts:36`, `shared/host/connection-trust.ts:55` |
| `shared/host/pair-access.ts` | доступ парных устройств | `isPairedOrLoopbackAllowed`, `lookupPairing` | `shared/host/pair-access.ts:37`, `shared/host/pair-access.ts:54` |
| `shared/host/run-guarded.ts` | защита фоновых задач | `runGuarded`, `guardedHandler` | `shared/host/run-guarded.ts:32`, `shared/host/run-guarded.ts:51` |
| `shared/host/detached-work.ts` | отвязка от контекста запроса | `runDetached` поверх модульного `AsyncResource` (AsyncLocalStorage не течёт в HMR) | `shared/host/detached-work.ts:42`, `shared/host/detached-work.ts:55` |
| `shared/host/console-output.ts` | захват вывода | `decodeConsoleBytes`, `createOutputCapture` | `shared/host/console-output.ts:39`, `shared/host/console-output.ts:79` |
| `shared/client/body-mutations.ts` | один `MutationObserver` на страницу | общий хаб под `Symbol.for('dsh-web.body-mutation-hub')` | `shared/client/body-mutations.ts:43` |
| `shared/client/main-session.ts` | вывод Session главного вида | `mainViewSessionId` по маркеру `retainedBy.mainView` | `shared/client/main-session.ts:34` |
| `shared/client/telemetry.ts` | анонимный heartbeat установки | раз в сутки на браузер, только имя пакета; opt-out в localStorage | `shared/client/telemetry.ts:29-33` |
| `shared/client/settings/plugin-card-seat.ts` | место карточки плагина | семейное `web-ui.plugin.item` против официального `plugins.bundle.config`; решение по наличию `webUiSettings` | `shared/client/settings/plugin-card-seat.ts:42-48` |
| `shared/web-platform.ts` | таблица платформенных модулей | `PLATFORM_MODULES` — единственные разрешённые value-импорты `@deepseek-ai/*` в браузере (включая `dsh-client-ui-slots`) | `shared/web-platform.ts:14-22` |

Что форк **реально** потребляет из `shared/` (по манифесту `scripts/sync-shared.mjs`): `dsh-home.ts` (`scripts/sync-shared.mjs:122`), `tool-surface.ts` (`scripts/sync-shared.mjs:141`), `mount-once.ts` (`scripts/sync-shared.mjs:153`), `telemetry.ts` (`scripts/sync-shared.mjs:175`), `main-session.ts` (`scripts/sync-shared.mjs:187`), `loopback.ts` (`scripts/sync-shared.mjs:206`), `http.ts` (`scripts/sync-shared.mjs:217`), `plugin-card-seat.ts` (`scripts/sync-shared.mjs:100`), `settings-form.ts` (`scripts/sync-shared.mjs:55`), `PluginSettingsCard.tsx` (`scripts/sync-shared.mjs:60`), `settings-entry-form.ts` (`scripts/sync-shared.mjs:115`), `body-mutations.ts` (`scripts/sync-shared.mjs:253`), `vitest.setup.ts` (`scripts/sync-shared.mjs:231`).
Не потребляет форк: `pair-access.ts`, `connection-trust.ts`, `run-guarded.ts`, `detached-work.ts`, `console-output.ts`, `web-extension-page.ts`, `SegmentGroup.tsx`, `RangeBubble.tsx`.

### 4.4. Манифест пакета

| Поле | Значение | Ссылка |
|---|---|---|
| `dsh.engines.dsh` | `>=0.2.3-alpha.2` | `packages/dsh-task-board/package.json:25` |
| `peerDependencies['@deepseek-ai/dsh']` | `>=0.2.3-alpha.2` | `packages/dsh-task-board/package.json:53` |
| `dsh.client.inject` | 8 модулей браузерной половины | `packages/dsh-task-board/package.json:31-40` |
| `dsh.client.platform` | `web` | `packages/dsh-task-board/package.json:41` |
| devDependency `@deepseek-ai/dsh-client-ui-slots` | `^0.2.3-alpha.2` | `packages/dsh-task-board/package.json:76` |

Документация семейства: `docs/plugins.md` (онбординг плагинов, соглашения о местах карточек, правило «не проверять декларацию официального места» — `docs/plugins.md:150-152`) и `docs/architecture.md` (слои репозитория, сборка host/client, чистота браузерного bundle — `docs/architecture.md:9-67`).

---

## 5. Матрица совместимости когорт SDK (0.2.3-alpha.2 vs 0.2.3-alpha.3)

### 5.1. Что стоит на машине

| Что | Значение | Проверка |
|---|---|---|
| Установленный DSH | `0.2.3-alpha.3` | `C:\Users\Denis\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\package.json` |
| `@deepseek-ai/dsh-client-ui-slots` в `node_modules` репозитория | `0.2.3-alpha.3` (симлинк на хостовый SDK) | `node_modules\@deepseek-ai\dsh-client-ui-slots\package.json`; `node scripts/host-sdk-link.mjs --check` → `check: ok (root exposes 366 packages, 240/240 workspace entries pinned, 13 host-absent left to pnpm)` |
| Пин в lockfile | `0.2.3-alpha.2` | `pnpm-lock.yaml:10`, `pnpm-lock.yaml:149-151`, `pnpm-lock.yaml:234-236` |

То есть lockfile говорит alpha.2, а фактически в `node_modules` лежит alpha.3 — расхождение снимает пин `node_modules/@deepseek-ai` на хостовый SDK (контракт «одна копия SDK в процессе», `AGENTS.md` репозитория, раздел про пин).

### 5.2. Фактическое изменение пакета слотов

| Аспект | 0.2.3-alpha.2 | 0.2.3-alpha.3 (установлен) | 0.2.3-alpha.4 (проверен в npm) |
|---|---|---|---|
| Экспортная карта | `"."` → types `./lib/types/index.d.ts`, default `./lib/index.js`; **подпути `./client` нет** | `"."` → types `./lib/types/client/index.d.ts`, default `./lib/index.js`; **есть `"./client"`** → types `./lib/types/client/index.d.ts`, default `./lib/client.js` | как alpha.3 |
| Корневой рантайм-экспорт | `export { SlotCore, SlotOwnershipError, StaleAuthorizationError, resolveSlotLabel, standardHookPropName }` | **только `export { apply }`** | только `export { apply }` |
| Где живёт `SlotCore` | корень пакета (`src/index.ts:1053`, `export class SlotCore`) | подпункт `/client` (`src/client/index.ts:1059`, `export class SlotCore`; `lib/types/client/index.d.ts:765` — `export declare class SlotCore`) | то же (`lib/types/client/index.d.ts:765`) |
| Экспорт `Core` | нет | **нет** (поиск по всем `*.d.ts` и `*.js` установленного SDK: 0 совпадений `export {…Core}` и `declare class Core`) | нет |
| Исходник пакета | один общий `src/index.ts` | разделён: `src/index.js` (host-вход, только `apply`) + `src/client/index.ts` | разделён так же |

### 5.3. Что именно ломается и почему

**Ломается только один импорт в репозитории:** `packages/dsh-task-board/tests/native-panel-registry.spec.ts:14` — `import { SlotCore } from '@deepseek-ai/dsh-client-ui-slots'` (корневой подпуть).

* Реальный рантайм-провайдер корневого подпути в alpha.3 — `lib/index.js`, а он экспортирует только `apply` (`C:\Users\Denis\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\node_modules\@deepseek-ai\dsh-client-ui-slots\lib\index.js`, хвост файла: `function apply() {} … export { apply };`).
* Проверка прямо на машине: `node --input-type=module -e "import * as m from '@deepseek-ai/dsh-client-ui-slots'; console.log(Object.keys(m))"` → `[ 'apply' ]`.
* Отсюда `SlotCore === undefined`, и `new SlotCore()` (`packages/dsh-task-board/tests/native-panel-registry.spec.ts:40`) падает.

Фактическое падение (прогон `vitest run tests/native-panel-registry.spec.ts` в пакете):

```
Test Files  1 failed (1)
     Tests  4 failed (4)
TypeError: SlotCore is not a constructor
 ❯ realCoreContext tests/native-panel-registry.spec.ts:40:16
```

**Почему typecheck при этом зелёный.** Условие `types` корневого подпути в alpha.3 по-прежнему указывает на `./lib/types/client/index.d.ts` — тот же файл, где объявлен `export declare class SlotCore` (`.../dsh-client-ui-slots/lib/types/client/index.d.ts:765`). То есть компилятор видит `SlotCore` в корне, а рантайм — нет. Расхождение «types ≠ runtime» внутри одного пакета.

**Почему остальной код не затронут.** Единственные обращения форка к пакету слотов — type-only: `packages/dsh-task-board/src/client/index.ts:18` и `packages/dsh-task-board/src/client/native-panel.tsx:22` (`import type {} from '@deepseek-ai/dsh-client-ui-slots'`). Value-импорта `SlotCore` в форке больше нет нигде — единственный был в тесте.

**Что делает сам SDK.** Официальный SDK в alpha.3 импортирует `SlotCore` уже с подпути `/client`: `.../dsh-client-ui-renderer/lib/types/client/registry.d.ts:14` — `import { SlotCore } from '@deepseek-ai/dsh-client-ui-slots/client'`.

**Как поступает апстрим.** Ветка `origin/dev` форка уже переведена на подпуть: `git grep -n "SlotCore" origin/dev -- packages` даёт `origin/dev:packages/dsh-task-board/tests/native-panel-registry.spec.ts:3`, `origin/dev:packages/dsh-ssh/tests/native-panel-registry.spec.ts:13`, `origin/dev:packages/dsh-skill-explorer/tests/native-panel-registry.spec.ts:14` — везде `from '@deepseek-ai/dsh-client-ui-slots/client'`.

**Про утверждение в `README.local.md`.** Форк формулирует расхождение как «в alpha.3 слот-ядро переименовано: `SlotCore` → `Core` (в корневом экспорте больше нет `SlotCore`)» (`README.local.md:45-46`). Первая часть неточна: символа `Core` в установленном alpha.3 (и в alpha.4) нет вообще — проверено поиском по всем `*.d.ts`/`*.js` установленного SDK: ноль совпадений. Реальное изменение — **перенос в подпуть `/client`**, а не переименование. Практический вывод README (второй вариант — «заменить импорт `SlotCore` на `Core` (или на подпуть `/client`, как сделано в upstream `dev`)», `README.local.md:63-65`) остаётся верным только в части с подпутью; вариант с `Core` нерабочий.

### 5.4. Матрица по слоям

| Слой | alpha.2 | alpha.3 | Что ломается | Комментарий |
|---|---|---|---|---|
| Type-only импорт `@deepseek-ai/dsh-client-ui-slots` (корень) | ок | ок (условие `types` указывает на client-типы) | ничего | `packages/dsh-task-board/src/client/index.ts:18`, `packages/dsh-task-board/src/client/native-panel.tsx:22` |
| Value-импорт `SlotCore` с корня | ок | **сломано** (`undefined`) | `TypeError: SlotCore is not a constructor` | единственное место — `packages/dsh-task-board/tests/native-panel-registry.spec.ts:14` |
| Value-импорт `SlotCore` с `/client` | невозможно (подпути нет) | ок | ничего | путь апстрима: `origin/dev:packages/dsh-task-board/tests/native-panel-registry.spec.ts:3` |
| `declare module '@deepseek-ai/dsh-client-ui-slots'` | ок | ок | ничего | `packages/dsh-task-board/src/client/index.ts:102-126` |
| `ctx.slots.register/inject` (рантайм, через оболочку) | ок | ок | ничего | сервис `slots` даёт оболочка, не пакет слотов |
| Cordis-сервисы, HTTP, инструменты, локализация | ок | ок | ничего | когорта их не касается |
| `pnpm --filter … typecheck` | зелёный | **зелёный** (расхождение types/runtime не видно компилятору) | — | проверено: `tsgo --noEmit` в `packages/dsh-task-board` — без вывода, код 0 |
| `pnpm --filter … test` | зелёный | **4 падения** в одном файле | `tests/native-panel-registry.spec.ts` | проверено фактическим прогоном |

**Итог по когортам:** дрейф alpha.2 → alpha.3 затрагивает ровно один способ импорта — корневой value-импорт `SlotCore`. Никаких изменений в cordis-контрактах, слотах как таковых, HTTP-протоколе или сервисах SDK в alpha.3 не найдено. Способ починки — перевести value-импорт на подпуть `/client` (путь апстрима) либо зафиксировать в репозитории когорту alpha.2 (что, при работающем хосте на alpha.3, означает пин `node_modules/@deepseek-ai` на alpha.2 — то есть установку второй копии SDK, что нарушает контракт «одна копия SDK в процессе»).

---

## 6. Что нужно менять в форке при расширении API — чек-лист

### 6.1. Расширение контракта расширений (новый член capability-face)

1. `packages/dsh-task-board/src/core/extension.ts` — объявить новый член face; **не поднимая** `TASK_BOARD_API_VERSION` (строка 33), если член необязателен: принцип «apiVersion stays 1, provider probes the face» уже применён к `sessions?` (`packages/dsh-task-board/src/core/extension.ts:420-425`) и `launch?` (`packages/dsh-task-board/src/core/extension.ts:426-433`).
2. `packages/dsh-task-board/src/host/extension-registry.ts` — реализовать член в сборке face (`packages/dsh-task-board/src/host/extension-registry.ts:566-613`) и, если член требует новой зависимости реестра, добавить её в `TaskBoardExtensionRegistryOptions` (`packages/dsh-task-board/src/host/extension-registry.ts:73-94`).
3. `packages/dsh-task-board/src/core/extension.ts` — если член отдаёт данные наружу, проверить попадание в `integrations`: всё, что пересекает провод, проходит через `withoutCredentials` (`packages/dsh-task-board/src/core/wire-projection.ts:42-51`).
4. `packages/dsh-task-board/src/index.ts` — если член требует сервиса SDK, получать его через `ctx.get(...)` (не добавляя в жёсткий `inject`, строка 46) — так доска остаётся монтируемой в развёртываниях без этого сервиса (прецедент: `tools`, `timer`, `permissionPresets`, `llm`, `attachments` — `packages/dsh-task-board/src/index.ts:345`, `363`, `394`, `412`, `430`).

### 6.2. Новый слот расширения

1. `packages/dsh-task-board/src/core/extension.ts` — константа имени слота рядом с остальными (`packages/dsh-task-board/src/core/extension.ts:41-51`) и включение в `TASK_BOARD_EXTENSION_SEATS` (`packages/dsh-task-board/src/core/extension.ts:54-59`).
2. `packages/dsh-task-board/src/client/index.ts` — объявление в `declare module '@deepseek-ai/dsh-client-ui-slots'` (`packages/dsh-task-board/src/client/index.ts:108-125`).
3. `packages/dsh-task-board/src/client/native-panel.tsx` — объявление дочернего ключа в `children` записи `main` (`packages/dsh-task-board/src/client/native-panel.tsx:130-134`).
4. `packages/dsh-task-board/src/client/seats.tsx` — потребитель `renderSlot` (`packages/dsh-task-board/src/client/seats.tsx:48-51`).
5. Если слот живёт в карточке настроек, а не в панели: `children` в `installPluginCard` (`packages/dsh-task-board/src/client/index.ts:211`).
6. Проверить, что новый ключ не пересекается поимённо с `task-board.*` оригинала — иначе форк и оригинал будут бороться за один глобальный ключ слота (`packages/dsh-task-board/src/core/extension.ts:36-39`).

### 6.3. Новый вид действия в wire-протоколе

1. `packages/dsh-task-board/src/protocol.ts` — добавить вариант в `TaskBoardAction` (`packages/dsh-task-board/src/protocol.ts:188-235`).
2. `packages/dsh-task-board/src/protocol.ts` — добавить ветку разбора в `parseEnvelopeAction` с **exact-keys** проверкой и `default: return undefined` в конце (`packages/dsh-task-board/src/protocol.ts:535-663`); иначе действие будет принято, но не разобрано.
3. `packages/dsh-task-board/src/protocol.ts` — если действие меняет реестр, проверить нужность новой версии схемы (сейчас v7, `packages/dsh-task-board/src/protocol.ts:15`): иначе — расширять `TASK_BOARD_MIGRATABLE_SCHEMA_VERSIONS` (`packages/dsh-task-board/src/protocol.ts:40-46`) и миграцию в `packages/dsh-task-board/src/host-ledger.ts`.
4. `packages/dsh-task-board/src/host-service.ts` — обработать действие в `apply` (ветка `extension-action` разведена отдельно: `packages/dsh-task-board/src/host-service.ts:611`).
5. `packages/dsh-task-board/src/host/agent-tools.ts` — если действие нужно модели, добавить инструмент в `TASK_BOARD_TOOL_NAMES` (`packages/dsh-task-board/src/host/agent-tools.ts:70-79`).
6. `packages/dsh-task-board/src/core/extension.ts` — если действие адресовано провайдеру, оставить его обобщённым `extension-action` (`packages/dsh-task-board/src/protocol.ts:235`), не зашивая словарь провайдера в протокол доски.

### 6.4. Новый HTTP-маршрут

1. `packages/dsh-task-board/src/host-routes.ts` — добавить `WebRoute` в возвращаемый список (`packages/dsh-task-board/src/host-routes.ts:552-554`) и **не забыть про `auth: 'anonymous'`** — общий маппинг уже есть, но новый маршрут обязан попасть в тот же массив.
2. Префикс — только `TASK_BOARD_API_PREFIX` (`packages/dsh-task-board/src/protocol.ts:53`); второй префикс в одном профиле = две доски отвечают на запросы друг друга.
3. Тело — через `readBoundedJson`/`readJsonBody` (`shared/host/http.ts:35`, `shared/host/http.ts:55`), ответ — через `writeJson` (`shared/host/http.ts:117`).

### 6.5. Изменения, которых делать **нельзя**

| Нельзя | Почему | Ссылка |
|---|---|---|
| Правка копий `shared/` внутри пакета | копии генерируются `scripts/sync-shared.mjs`, ручная правка ломает гейт дрейфа | `scripts/sync-shared.mjs:51`, `packages/AGENTS.md` |
| Value-импорт `@deepseek-ai/*` в browser-половине | чистота browser-bundle: только type-only либо член `PLATFORM_MODULES` | `shared/web-platform.ts:14-22`, `docs/architecture.md:63` |
| Прямой импорт пакета доски из пакета-расширения | расширение пересказывает контракт и ищет сервис по имени | `packages/dsh-task-board-github/src/core/contract.ts:1-15` |
| Смена `TASK_BOARD_API_VERSION` без необходимости | версия контракта расширений не связана с версией схемы реестра; ломает совместимость всех провайдеров | `packages/dsh-task-board/src/core/extension.ts:33`, `packages/dsh-task-board/src/host/extension-registry.ts:331-335` |
| Переименование глобальных пространств форка | `taskBoardSdv`, `/api/task-board-sdv`, `task_board_sdv_*`, `task-board-sdv`, `$DSH_HOME/task-board-sdv/` — уже разведены; переименование ломает соседство с оригиналом | `README.local.md:77-85`, `docs/parallel-install-runbook.md:58-80` |

### 6.6. Гейты после правки

```sh
pnpm --filter @linxin666/dsh-client-ui-task-board-sdv typecheck
pnpm --filter @linxin666/dsh-client-ui-task-board-sdv test
pnpm --filter @linxin666/dsh-client-ui-task-board-sdv build
pnpm docs:check
node scripts/aggregate.mjs --check
```

Плюс, если затронут порядок загрузки расширений в агрегате, — регенерация `packages/dsh-web-all/aggregate.yml` (`packages/dsh-web-all/AGENTS.md`).
Форк уже добавил свою строку `familyIds` (`packages/dsh-web-all/aggregate.yml:138-141`: `ui-task-board-sdv: web-ui-task-board`) и полосу `task-board-sdv: 205` в семейной таблице порядка секций (`shared/host/tool-surface.ts:31-39`, `packages/dsh-task-board-github/src/tool-surface.ts:38`).

---

## 7. Открытые вопросы и непроверенное

| Утверждение | Статус |
|---|---|
| Почему `README.local.md:45-46` описывает переименование в `Core` | **не проверено** — в установленном alpha.3 и в alpha.4 символа `Core` нет ни в типах, ни в рантайме; переименования не было, был перенос в подпуть `/client` |
| Что именно стоит в реестре npm между alpha.3 и alpha.4 | проверено только alpha.4 (`npm view … versions`; распакованный тарбол): раскладка экспортов совпадает с alpha.3; промежуточные версии не проверялись |
| Полный список отличий SDK alpha.2 → alpha.3 помимо пакета слотов | **не проверено** — сравнивались только `dsh-client-ui-slots` и точки потребления SDK в форке; систематического диффа всех 366 пакетов хостового SDK не делалось |
| Поведение форка при монтировании в профиль рядом с оригиналом | **не проверено** — код и манифесты разобраны, фактический запуск профиля `web` в этой сессии не выполнялся |
| Полный перечень изменений рабочего дерева форка | 84 файла, 622 вставки, 499 удалений (`git diff --stat HEAD`); по теме области 5 затронуты `packages/dsh-task-board/src/core/extension.ts`, `src/protocol.ts`, `src/index.ts`, `src/host-routes.ts`, `src/client/index.ts`, `src/client/native-panel.tsx`, `src/host/extension-registry.ts`, `shared/host/tool-surface.ts`, `packages/dsh-task-board-github/src/tool-surface.ts`, `packages/dsh-web-all/aggregate.yml`, `pnpm-lock.yaml` |
