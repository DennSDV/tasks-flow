# Область 1 — Архитектура пакета, точки входа, сборка, регистрация в DSH, установка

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

Исследование по первичным источникам (код, манифесты, конфиги, установленный SDK).
Дата: 2026-12-07. Корень проекта: `D:\AI\DSH_Plugins\task-board-sdv`.

> Обозначения путей: `dsh-web/...` — относительно корня проекта.
> Пути установленного SDK начинаются с `SDK:` — это `C:\Users\Denis\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\` (вне корня проекта).

---

## 1. Назначение пакета

`packages/dsh-task-board` — **host-авторитетная многостолбцовая доска задач** для Web GUI DSH. Задачи выполняются через реальные DSH-сессии; браузер — асинхронное представление над host-сервисом и источник команд.

Форк SDV отличается от upstream только **пространствами имён** (суффикс `-sdv` / `sdv`), а не функционально: тот же код, но переименованные npm-пакет, id строки загрузчика, cordis-сервис, HTTP-префикс, имена агент-инструментов, namespace локализации и настроек, слоты расширений, id панели, каталог реестра на диске и ключи `localStorage`.

Ключевые формулировки первоисточника:

- Назначение и режим «Host-authoritative»: `dsh-web/packages/dsh-task-board/package.json:3` — «Host-authoritative task board for the DSH Web GUI with real session execution, Host cron scheduling, and optional cross-platform idle-sleep protection; mounted without DSH source changes. SDV fork: namespaced so it installs beside the upstream task board without clashing with it.»
- Host владеет реестром, API действий, планировщиком, runner-ом, сверкой исполнений и опциональным блокировщиком сна; браузер — same-origin асинхронное представление: `dsh-web/packages/dsh-task-board/src/index.ts:1-8`.
- Пакет — самостоятельный cordis bundle, монтируемый **без правок исходников DSH**: `dsh-web/packages/dsh-task-board/AGENTS.md:3`, `dsh-web/AGENTS.md:8` («Never modify a DSH source checkout»).

---

## 2. Карта слоёв

Пакет делится на три зоны; правило зонирования — `dsh-web/packages/AGENTS.md` («host / client 半区分层»): `src/index.ts` — host-половина, `src/client/` — browser-половина, `src/core/` — общая чистая логика (компилируется в обе программы).

Фактический состав (посчитан по `src/`):

| Слой | Директория | Файлов | Назначение |
|---|---|---|---|
| host | `src/` (корень) | 14 | точка входа host-половины, реестр, маршруты, runner, протокол, питание, общие host-модули |
| host (подкаталог) | `src/host/` | 5 | агент-инструменты, вложения, реестр расширений, допуск запуска, dispatch в LLM |
| core | `src/core/` | 22 | чистая логика: контроллер, задачи, cron, подзадачи, разрешения, каталог моделей, wire-проекция |
| client | `src/client/` | 25 | монтаж в GUI: панель, настройки, локализация, HTTP-транспорт, сервис расширений |
| client (board) | `src/client/board/` | 24 | React-компоненты доски (карточки, модалки, формы) |

### 2.1 Host-половина

| Файл | Роль | Ключевые строки |
|---|---|---|
| `src/index.ts` | **entry host-половины** (exports `.`): конфиг, `inject`, сервис, маршруты, инструменты, секция системного промпта | `src/index.ts:41` (`SECTION_ORDER`), `:44` (`DEFAULT_PROXY_TOKEN_ENV`), `:46` (`inject`), `:49` (`TASK_BOARD_GUIDANCE`), `:209-225` (schema `Config`), `:621-645` (создание host-сервиса и `host.start()`), `:659-668` (`ctx.provide`), `:676-716` (регистрация agent-инструментов), `:743-771` (регистрация HTTP-маршрутов), `:781-810` (`sync()` и секция `plugin:task-board-sdv`) |
| `src/host-service.ts` | `TaskBoardHostService` — реестр + runner + внешний API | `src/host-service.ts:537`, `:572` |
| `src/host-ledger.ts` | файловый реестр (ledger) с lock-файлом и атомарной записью; каталог по умолчанию `$DSH_HOME/task-board-sdv` | `src/host-ledger.ts:565` — `join(dshHome(), 'task-board-sdv')` |
| `src/host-routes.ts` | HTTP-маршруты: `state`, `action`, `events`, `parse`, `model-catalog`, `attachments/upload`, `attachments/image` | `src/host-routes.ts:313`, `:322`, `:355`, `:415`, `:459`, `:472`, `:517` |
| `src/host-runner.ts` | `createOwnerPeer` + запуск сессий; текст диспетчеризации подзадач | `src/host-runner.ts:287` |
| `src/host-ai.ts` | разбор черновика задачи моделью (`parseTaskDraft`) | `src/index.ts:22`, `:751-755` |
| `src/host-spend.ts` | суточный бюджет токенов | `src/index.ts:27` |
| `src/power-inhibitor.ts` | опциональная защита от сна (по умолчанию выкл.) | `src/index.ts:71-72` |
| `src/protocol.ts` | контракт браузер↔host; **префикс HTTP** | `src/protocol.ts:53` — `TASK_BOARD_API_PREFIX = '/api/task-board-sdv'` |
| `src/host/agent-tools.ts` | 8 model-visible инструментов | `src/host/agent-tools.ts:71-78` — `task_board_sdv_list/get/create/update/set_parent/run/manage/schedule` |

### 2.2 Core-слой (обе половины)

`src/core/`: `extension.ts` (контракт внешних провайдеров), `package-name.ts` (npm-идентичность), `controller.ts` (состояние доски), `tasks.ts`, `subtask.ts`, `schedule.ts`, `session-reuse.ts`, `handover.ts`, `card-defaults.ts`, `poll-cadence.ts`, `launch-width.ts`, `spend-budget.ts`, `reasoning-effort.ts`, `model-catalog.ts`, `attachment.ts`, `wire-projection.ts`, `store.ts`, `freeze-snapshot.ts`, `execution-summary.ts`, `degraded-reason.ts`, `issue-form.ts`, `workspace-target.ts`.

Ключевые константы форка:

- `src/core/package-name.ts:14` — `TASK_BOARD_PACKAGE = '@linxin666/dsh-client-ui-task-board-sdv'`; комментарий `:1-13` прямо называет эту строку единственным источником истины для дедупликации browser-половины и деградированного реестра.
- `src/core/extension.ts:26` — `TASK_BOARD_SERVICE_NAME = 'taskBoardSdv'`; `:33` — `TASK_BOARD_API_VERSION = 1`.
- `src/core/extension.ts:41-51` — слоты провайдеров: `task-board-sdv.detail.section`, `.settings.section`, `.card.decoration`, `.compose.section`.
- `src/core/controller.ts:85` — `TASK_BOARD_PANEL_ID = 'task-board-sdv'`.

### 2.3 Client-половина

| Файл | Роль | Ключевые строки |
|---|---|---|
| `src/client/index.ts` | **entry browser-половины** (exports `./client`): монтаж в GUI, locale, сервис, настройки, панель | `src/client/index.ts:58` (`NS='task-board-sdv'`), `:61` (`TASK_BOARD_NS`), `:77` (`TASK_BOARD_ENTRY_IDS`), `:153` (`inject`), `:159` (`apply`), `:176` (`ctx.locale.register`), `:199` (`ctx.provide`), `:204-214` (`installPluginCard`), `:264-434` (`mountUi`), `:412` (`registerTaskBoardPanel`), `:474-483` (`bindSettingsForm`) |
| `src/client/native-panel.tsx` | регистрация боковой строки и центральной страницы через `ctx.slots.inject` | `src/client/native-panel.tsx:116-136`, `:85` (`data-dsh-plugin="task-board-sdv"`, `data-dsh-taskboard-sdv-view`) |
| `src/client/apply-guard.ts` | защита от двойного применения browser-половины в одной странице | `src/client/apply-guard.ts:17` (`__dshTaskboardSdvApplied`), `:21-35` |
| `src/client/plugin-card-seat.ts` | выбор места карточки настроек (семейный или официальный слот) | сгенерированная копия — шапка `:1-2` |
| `src/client/settings-entry-form.ts` | привязка формы к id записи профиля | `src/client/index.ts:479-482` |
| `src/client/host-api.ts` | HTTP-транспорт к `/api/task-board-sdv/*`; ключи импорта | `src/client/host-api.ts:35-37` — `dsh.taskBoard.sdv.v2.hostImported` / `.sourceId` / `.importRequestId` (после ренейминга — `dsh.tasksFlow.v2.*`) |
| `src/client/service.ts` | client-сторона cordis-сервиса расширений (`taskBoardSdv`) | `src/client/index.ts:199` |
| `src/client/locales.ts` | словари zh/en для namespace `task-board-sdv` | `src/client/index.ts:176` |
| `src/client/board/*` | React UI доски | `src/client/board/source-group.ts:12`, `src/client/board/card-view.ts:187` — ключи `dsh.taskBoard.sdv.*` (после ренейминга — `dsh.tasksFlow.*`) |

### 2.4 Вспомогательные host-точки входа (генерированные копии `shared/`)

Все четыре — **сгенерированные копии**, синхронизируются из `shared/` скриптом `scripts/sync-shared.mjs`; шапка каждого файла содержит запрет ручной правки.

| Файл | Источник | Роль | Ключевые строки |
|---|---|---|---|
| `src/dsh-home.ts` | `shared/host/dsh-home.ts` | разрешение `$DSH_HOME` (env → fallback на `~/.dsh`) | `src/dsh-home.ts:1` (шапка), `:27-42` (`resolveDshHome`, `dshHome`) |
| `src/mount-once.ts` | `shared/host/mount-once.ts` | guard «одна загрузка на пакет в процессе»; очередь отказов вместо их отбрасывания | `src/mount-once.ts:1`, `:49` (`MOUNTED` — `Symbol.for('dsh-web.mounted-plugins')`), `:52` (`WAITERS`), `:100-142` (`mountOnce`) |
| `src/loopback.ts` | `shared/host/loopback.ts` | fence доверия: loopback-сокет + loopback-Host + same-origin маркеры; отказ forwarded-запросов | `src/loopback.ts:1`, `:38-44`, `:72-92` (`isLoopbackRequest`), `:109-118` (`isForwardedLoopbackRequest`) |
| `src/http.ts` | `shared/host/http.ts` | ограниченные читатели JSON-тела + JSON-ответчик + `withIdentityEncoding` | `src/http.ts:1`, `:36-45` (`readBoundedJson`), `:56-81` (`readJsonBody`), `:107-111`, `:118-127` |
| `src/tool-surface.ts` | `shared/host/tool-surface.ts` | порядок секций системного промпта и видимость guidance | `src/tool-surface.ts:1`, `:32-40` (`PLUGIN_TOOL_SECTION_ORDERS`, `'task-board-sdv': 205`), `:54` (`EXTENSION_TOOL_SECTION_ORDER = 210`), `:83-99` (`visibleToolText`) |

Реестр сгенерированных копий — `dsh-web/scripts/sync-shared.mjs` (манифест MANIFEST, например `:100`, `:122`, `:141`, `:153`, `:206`, `:217`, `:231`).

---

## 3. Жизненный цикл плагина в хосте

### 3.1. Композиция профиля (host)

1. **Список bundle'ов** читается из `dsh.profile.bundles` в манифесте профиля — `SDK:src/profile-boot.ts:81` («each bundle in package.json's dsh.profile.bundles, then cordis.patch.yml, then any --patch overlays»), сама композиция — `SDK:src/profile-boot.ts:1-11`, `SDK:node_modules/@deepseek-ai/dsh-app-boot/src/profile.ts:5-20`, `:857-864` (`composeEntries`).
2. Каждый bundle — npm-пакет, чей манифест объявляет `"dsh": { "bundle": { "patch": "./cordis.patch.yml" } }`; поле — `SDK:node_modules/@deepseek-ai/dsh-package-manifest/src/types.ts:70-78` (`DshBundleManifest.patch`, один путь или упорядоченный список), чтение — `SDK:node_modules/@deepseek-ai/dsh-app-boot/src/profile.ts:55-61` (`bundlePatchFiles`).
3. Patch-слои накладываются **поверх пустого корневого списка** записей: `SDK:src/profile-boot.ts:80-87` (`PROFILE_ROOT_CONFIG = []`).
4. Каждая строка патча = запись загрузчика: `id` (стабильный id в дереве), `name` (**спецификатор модуля**, который импортируется), `config`, `disabled`, `inject` — `SDK:node_modules/@deepseek-ai/cordis-plugin-loader/src/config/entry.ts:10-23`.
5. Импорт модуля строки и регистрация плагина: `SDK:node_modules/@deepseek-ai/cordis-plugin-loader/src/config/entry.ts:266` (`this.parent.tree.import(this.options.name, …)`), `:274` (`ctx.registry.plugin(plugin, this.options.config, …)`).
6. Плагин применяется, `inject` объявляет требуемые сервисы; `export const inject = [...]` в host-half: `dsh-web/packages/dsh-task-board/src/index.ts:46` — `['systemPrompt','typertGateway','workspaceRegistry','webServer','agents','commands']`.

### 3.2. Что регистрирует host-половина

| Что | Как | Где |
|---|---|---|
| Конфиг плагина | schemastery-схема `z.object({...})` с `volatile()` на «горячих» полях | `src/index.ts:209-225`; `:252` (`readConfigField`) |
| Cordis-сервис | `ctx.provide('taskBoardSdv', {...})` — 6 методов поверх host-сервиса | `src/index.ts:659-668`; имя — `src/core/extension.ts:26` |
| HTTP-маршруты | `ctx.webServer.register(route)` для 7 маршрутов под префиксом `/api/task-board-sdv` | `src/index.ts:746-757`; маршруты — `src/host-routes.ts:313,322,355,415,459,472,517`; префикс — `src/protocol.ts:53` |
| Агент-инструменты | `registry.register(tool)` для 8 инструментов `task_board_sdv_*` | `src/index.ts:676-696`; `:700-716` (scoped inject по `tools`); имена — `src/host/agent-tools.ts:71-78` |
| Секция системного промпта | `ctx.systemPrompt.section({ name: 'plugin:task-board-sdv', order: 205, text })` | `src/index.ts:801-809`; порядок — `src/tool-surface.ts:38`; имя секции — `src/index.ts:802` |
| Опциональные сервисы | `llm`, `attachments` — **не** в `inject`, читаются через `ctx.get` с tolerant-результатом | `src/index.ts:410-417` (`resolveLlmRuntime`), `:428-435` (`resolveAttachmentStore`), `:448-460` (`resolveModelInfoReader`) |
| Guard одиночной загрузки | `mountOnce(TASK_BOARD_PACKAGE, apply)` | `src/index.ts:37` (импорт), `:100-142` в `src/mount-once.ts`; имя пакета — `src/core/package-name.ts:14` |

Политика горячих обновлений: правка volatile-поля коммитится Loader'ом в живые ссылки **без перемонтирования** строки, и плагин реагирует событием `loader/volatile-update` — `src/index.ts:237` (объявление события), `:815-816` (`ctx.on('loader/volatile-update', () => { sync() })`), `:781-810` (`sync()`).

### 3.3. Как browser-половина попадает в GUI

1. `package.json` объявляет browser-половину: `"dsh": { "client": { "inject": [...], "platform": "web" } }` — `dsh-web/packages/dsh-task-board/package.json:30-42`.
2. Официальный `dsh-client-modules` читает манифест пакета, на который указывает **спецификатор строки** (`name`), и ищет в нём `exports["./client"]`: `SDK:node_modules/@deepseek-ai/dsh-client-modules/src/index.ts:931-958` (`resolveMeta`), `:945` (`decl.platform !== 'web'` → не клиентская строка), `:947-949` («declares dsh.client but exports no "./client" bundle» → ошибка), `:951` (`clientPath = join(dirname(pkgPath), clientRel)`).
   > Следствие: **имя строки должно в точности совпадать с именем пакета**, иначе browser-половина не поднимется. Это закреплено и в правилах репозитория: `dsh-web/packages/AGENTS.md` («行的 `name` 必须恰好等于包名»).
3. `dsh.client.inject` — **информационный** список имён пакетов, а не инъекция cordis-сервисов: `SDK:node_modules/@deepseek-ai/dsh-package-manifest/src/types.ts:86-100` (`DshClientManifest.inject`).
4. Browser-артефакт отдаётся по маршруту `/plugins`: `SDK:node_modules/@deepseek-ai/dsh-client-modules/src/index.ts:252` (`PLUGIN_ROUTE = '/plugins'`), `:291` (`${id}/client.js`), `:311-313` (`chunkUrl`), `:1221` (`/plugins/${record.entry.id}/`).
5. Браузерный артефакт — closure-фабрика: `window.__ModuleLoader__.load({ id, factory, meta })`. Фактический артефакт форка подтверждает: `dsh-web/packages/dsh-task-board/lib/client.js:1-3` — `window.__ModuleLoader__.load({ id: "@linxin666/dsh-client-ui-task-board-sdv", factory: (require) => { …`.
   Пресет, который это формирует: `dsh-web/shared/tsdown.client.ts:1-16` (описание closure-фабрики и CSS Modules через `meta: () => ({ stylesheets })`).
6. В браузере half монтируется: локаль → `ctx.locale.register('task-board-sdv', { zh, en })` (`src/client/index.ts:176`); сервис → `ctx.provide('taskBoardSdv', …)` (`:199`); карточка настроек → `installPluginCard` (`:204-214`); панель → `registerTaskBoardPanel` (`:412`) через `ctx.slots.inject('sidebar.panellist', …)` и `ctx.slots.inject('main', …)` (`src/client/native-panel.tsx:116-136`).
7. Защита от повторного применения factory в одной странице — `src/client/apply-guard.ts:21-35`, вызывается `src/client/index.ts:167` и освобождается в `:172`.

### 3.4. Итоговая последовательность

```
dsh.profile.bundles (профиль)
  └─ dsh.bundle.patch → cordis.patch.yml → строка { id: ui-task-board-sdv, name: '@linxin666/dsh-client-ui-task-board-sdv' }
        ├─ host: import(name) → exports "." → src/index.ts → apply(ctx) → provide/routes/tools/systemPrompt
        └─ client: dsh.client.platform=web + exports "./client" → /plugins/.../client.js
              → window.__ModuleLoader__.load → src/client/index.ts apply → locale/service/settings-card/panel
```

---

## 4. Схема сборки и публикации

### 4.1. Манифест пакета (`dsh-web/packages/dsh-task-board/package.json`)

| Поле | Значение | Строка |
|---|---|---|
| `name` | `@linxin666/dsh-client-ui-task-board-sdv` | `:2` |
| `version` | `0.4.22` | `:4` |
| `type` | `module` | `:6` |
| `main` / `types` | `lib/index.js` / `lib/types/index.d.ts` | `:7-8` |
| `exports["."]` | `{ types: ./lib/types/index.d.ts, default: ./lib/index.js }` | `:10-13` |
| `exports["./client"]` | `{ types: ./lib/types/client/index.d.ts, default: ./lib/client.js }` | `:14-17` |
| `exports["./src/*"]` | `./src/*` (для тестов) | `:18` |
| `exports["./locale/{en,zh}.json"]` | явные ключи — обязательны для официального списка плагинов | `:19-20` |
| `dsh.engines.dsh` | `>=0.2.3-alpha.2` | `:24-26` |
| `dsh.bundle.patch` | `./cordis.patch.yml` | `:27-29` |
| `dsh.client.inject` | 9 имён `@deepseek-ai/*` | `:31-40` |
| `dsh.client.platform` | `web` | `:41` |
| `scripts.build` | `tsc -b tsconfig.build.json && tsdown` | `:45` |
| `peerDependencies` | `@deepseek-ai/dsh >=0.2.3-alpha.2`, `react ^18.2.0` | `:52-55` |
| `dependencies` | только `@deepseek-ai/schemastery`, `marked` | `:56-59` |
| `devDependencies` | 29 `@deepseek-ai/*` пакетов + tsdown/typescript/vitest/react | `:60-94` |
| `files` | `lib/**/*.{js,js.map,d.ts,d.ts.map}`, `src`, `cordis.patch.yml`, `icon.svg`, `locale` | `:96-105` |

> **Важно:** `@deepseek-ai/dsh*` намеренно только в `devDependencies` — runtime-копию даёт хост: `dsh-web/packages/AGENTS.md` («宿主核包不进 `dependencies`»). Аналогично `dsh.engines.dsh` — **поле репозиторной конвенции**: тип `DshManifest` SDK (`SDK:node_modules/@deepseek-ai/dsh-package-manifest/src/types.ts:31-41`) его не содержит; SDK читает `engines.dsh` **верхнего уровня** `package.json` (`SDK:node_modules/@deepseek-ai/dsh-app-boot/src/plugin-compatibility.ts:56-61`), а при его отсутствии — `peerDependencies['@deepseek-ai/dsh']` (`:62-73`). Форк объявляет peer `>=0.2.3-alpha.2`, что удовлетворяет установленному хосту `0.2.3-alpha.3`. Репозиторный гейт `dsh-web/scripts/family-dsh-engines.test.mjs:30-31,38` требует и `dsh.engines.dsh`, и согласованный peer.

### 4.2. Конфиги сборки

| Файл | Роль | Ключевые строки |
|---|---|---|
| `tsdown.config.ts` | использует **единственный** общий пресет `clientBundle(...)`; node-half entry `src/index.ts`; `libExternal` — 17 внешних SDK-пакетов | `dsh-web/packages/dsh-task-board/tsdown.config.ts:11` (импорт пресета), `:13` (вызов с id и entry), `:14-31` (`libExternal`) |
| `tsconfig.json` | базовый: `strict`, `noEmit`, `moduleResolution: bundler`, `jsx: react-jsx`; включает `src/**` и `tests/**` | `:2-29` |
| `tsconfig.build.json` | декларации: `composite`, `declaration`, `emitDeclarationOnly`, `rootDir: src`, `outDir: lib/types` | `:3-11` |
| `vitest.config.ts` | `include: tests/**/*.{spec,test}.{ts,tsx}`, `pool: forks`, `setupFiles: ./vitest.setup.ts`, inline `@deepseek-ai/*` | `:9-20` |
| `vitest.setup.ts` | сгенерированная копия `shared/vitest.setup.ts` (шапка `:1`): polyfill `window.__ModuleLoader__` и `localStorage` | `:24-99` |

### 4.3. Что даёт `pnpm build`

Скрипт `build` = `tsc -b tsconfig.build.json && tsdown` (`package.json:45`).

1. **tsc** — только декларации: `lib/types/**` (`.d.ts` + `.d.ts.map`) из `src/**`; рантайм-JS не эмитится (`tsconfig.build.json:7-8` — `emitDeclarationOnly: true`, `noEmit: false`).
2. **tsdown** — два артефакта в `lib/`:
   - **node-half**: `lib/index.js` (+ `.map`), `format: esm`, `platform: node`, `target: es2024`, `external: ['@deepseek-ai/cordis', …libExternal]` — `dsh-web/shared/tsdown.client.ts` (`clientLibraryConfig`).
   - **browser-half**: `lib/client.js` (+ `.map`), `format: cjs`, `platform: browser`, `sourcemap: true`, `external: PLATFORM_MODULES` — `dsh-web/shared/tsdown.client.ts` (`clientConfig`), пресет описан в `dsh-web/shared/tsdown.client.ts:1-16`.
   Пресет сам выбирает browser-entry по наличию `src/client/index.ts` и умеет разделять «host face» / «client face» через `DSH_BUILD_FACE` (`dsh-web/shared/tsdown.client.ts`, функция `clientBundle`).
   Платформенная seed-таблица externals: `dsh-web/shared/web-platform.ts:14-22` (react, react-dom, cordis, zod, `@tanstack/react-virtual`, `dsh-client-store`, `dsh-client-ui-slots`, `dsh-client-ui-primitives`, `dsh-client-ui-dockkit`).

Фактическое состояние `lib/` в рабочей копии (проверено на диске):

| Файл | Размер | Время |
|---|---|---|
| `lib/index.js` | 445 885 Б | 07.12.2026 02:02 |
| `lib/client.js` | 679 900 Б | 07.12.2026 02:02 |
| `lib/client.js.map` | 1 150 160 Б | 07.12.2026 02:02 |
| `lib/types/` | каталог деклараций | 07.12.2026 01:12 |
| `lib/tsconfig.{build,typecheck}.tsbuildinfo` | инкрементальные кэши | — |

`lib/` **не в git**: `dsh-web/packages/dsh-task-board/.gitignore:2` (`lib/`), `git ls-files packages/dsh-task-board/lib` → 0 файлов. (Правило «два пакета коммитят свой build-output» из `dsh-web/AGENTS.md` относится к `dsh-market` и `dsh-web-all`, не к этому пакету.)

Сборочная цепочка репозитория (корневой `package.json`):
- `build`: `node scripts/host-sdk-link.mjs --check && pnpm -r build` — `dsh-web/package.json` (`scripts.build`);
- `pnpm build` в пакете — `package.json:45`;
- `pnpm deps:install` — `dsh-web/AGENTS.md` («`pnpm install --ignore-scripts`, then pins node_modules/@deepseek-ai to the host DSH tree»);
- `pnpm dev:watch` — пересборка browser-bundle в дев-режиме.

### 4.4. Публикация

- `files`-белый список (`package.json:96-105`) — `lib/**/*.js`, `lib/**/*.js.map`, `lib/**/*.d.ts`, `lib/**/*.d.ts.map`, `src`, `cordis.patch.yml`, `icon.svg`, `locale`.
- `icon.svg` +顶层 `icon: "icon.svg"` (`package.json:5`) — иконка карточки в официальном списке плагинов; требование `dsh-web/packages/AGENTS.md` («`icon.svg` + 顶层 `icon`»).
- `locale/en.json` + `locale/zh.json` обязаны иметь по одной exports-ключе и попадать в `files` — `package.json:19-20`, `:104`; правило — `dsh-web/packages/AGENTS.md` («插件页展示元数据»). Фактически: `dsh-web/packages/dsh-task-board/locale/en.json`, `.../locale/zh.json` (в рабочей копии изменены).
- README-пара: `README.md` + `README.zh.md` + `README.i18n.yaml` (`dsh-web/packages/dsh-task-board/README.md`, `README.zh.md`, `README.i18n.yaml`).
- Реестр публикации: `dsh-web/docs/publish-prep.md` (изменён в рабочей копии).
- `license`: Apache-2.0 (`package.json:106`); `repository.url` указывает на upstream-репозиторий (`package.json:107-110`) — **не переименовано на fork** (замечание к рискам, см. §7).

---

## 5. Установка и параллельная установка рядом с upstream

### 5.1. Строка плагина (`dsh-web/packages/dsh-task-board/cordis.patch.yml`)

Файл целиком — одна вставка:

```yaml
- insert:
    - id: ui-task-board-sdv
      name: '@linxin666/dsh-client-ui-task-board-sdv'
```

`dsh-web/packages/dsh-task-board/cordis.patch.yml:13-15`.

Комментарий-шапка (`:1-12`) фиксирует правило: id строки живёт в **глобальном пространстве id загрузчика**, поэтому upstream-id `ui-task-board` **не переиспользуется**; форк забирает `ui-task-board-sdv`, upstream сохраняет `ui-task-board` в профиле, где установлены оба. Почему это важно: `SDK:node_modules/@deepseek-ai/cordis-plugin-loader/src/config/group.ts:86-104` — карта строк строится по `id`, при совпадении **поздний выигрывает молча** (без ошибки); риск описан в `dsh-web/packages/AGENTS.md` («行 id 属于 loader 的全局 id 空间», ссылка на issue #1794).

> Внимание: `cordis.patch.yml` **не** включает `config:` — у строки нет собственных настроек; настройки плагина берутся из `Config`-схемы host-половины (`src/index.ts:209-225`), которую Host валидирует по строке профиля.

### 5.2. Как ставится пакет

Команды из `README.local.md:87-98` и `docs/parallel-install-runbook.md:147-165`:

```sh
cd D:\AI\DSH_Plugins\task-board-sdv\dsh-web
pnpm --filter @linxin666/dsh-client-ui-task-board-sdv build
dsh plugin --profile web add link:D:\AI\DSH_Plugins\task-board-sdv\dsh-web\packages\dsh-task-board
dsh plugin --profile web list
```

Что происходит в хосте (по первоисточникам SDK):

| Шаг | Механизм | Источник |
|---|---|---|
| `dsh plugin … add` → pnpm в каталоге профиля | CLI делегирует pnpm | `SDK:src/plugin.ts:71-107` (`runPlugin`), `:98` (`runPluginCommand`) |
| pnpm создаёт symlink `node_modules/@linxin666/dsh-client-ui-task-board-sdv` → каталог пакета | `link:`-спека | `docs/parallel-install-runbook.md:160` |
| Имя **дописывается в `dsh.profile.bundles`** профиля | `reconcileProfilePlugins`: новая bundle-зависимость активируется автоматически, порядок сохраняется | `SDK:node_modules/@deepseek-ai/dsh-app-boot/src/profile-plugins.ts:104-124` (`:117-122` — `bundles.push(dependency.name)`), `:87-93` (`writeProfileBundles`) |
| Признак «это bundle» | наличие `dsh.bundle.patch` в манифесте установленного пакета | `SDK:node_modules/@deepseek-ai/dsh-app-boot/src/profile-plugins.ts:73` |
| `cordis.patch.yml` **профиля не меняется** | строки плагинов приходят из самих пакетов | `docs/parallel-install-runbook.md:161`; `SDK:node_modules/@deepseek-ai/dsh-app-boot/src/profile.ts:5-20` |
| Проверка совместимости | `evaluatePluginCompatibility` по `engines.dsh` / peer `@deepseek-ai/dsh` | `SDK:node_modules/@deepseek-ai/dsh-app-boot/src/plugin-compatibility.ts:87-102`; предупреждение `:110-117` |
| Список bundle'ов читается **при старте хоста** | ⇒ нужен перезапуск DSH | `README.local.md:98`; `docs/parallel-install-runbook.md:163` |

Ограничения, зафиксированные в репозитории: не перезапускать работающий `dsh web` самостоятельно (`dsh-web/AGENTS.md`, раздел «运行中的 DSH 服务»), `link:` не ставит зависимости и не выполняет `prepare` → каталог должен быть собран заранее (`docs/parallel-install-runbook.md:145`).

### 5.3. Правило переименования по пространствам имён

Единый суффикс `-sdv` во всех глобальных пространствах — `README.local.md:72-86`, полная таблица — `docs/parallel-install-runbook.md:58-82`.

| Пространство | Оригинал | Форк | Файл в клоне |
|---|---|---|---|
| npm-пакет | `@linxin666/dsh-client-ui-task-board` | `…-sdv` | `packages/dsh-task-board/package.json:2` |
| id строки | `ui-task-board` | `ui-task-board-sdv` | `packages/dsh-task-board/cordis.patch.yml:14` |
| cordis-сервис | `taskBoard` | `taskBoardSdv` | `src/core/extension.ts:26` |
| HTTP-префикс | `/api/task-board` | `/api/task-board-sdv` | `src/protocol.ts:53` |
| агент-инструменты | `task_board_*` | `task_board_sdv_*` | `src/host/agent-tools.ts:71-78` |
| секция системного промпта | `plugin:task-board` | `plugin:task-board-sdv` | `src/index.ts:802` |
| порядок секций | 200 | 205 | `src/tool-surface.ts:38` |
| namespace локализации/настроек | `task-board` | `task-board-sdv` | `src/client/index.ts:58,61` |
| слоты расширений | `task-board.*` | `task-board-sdv.*` | `src/core/extension.ts:41-51` |
| id панели | `task-board` | `task-board-sdv` | `src/core/controller.ts:85` |
| id карточки плагина | `task-board` | `task-board-sdv` | `src/client/index.ts:206` |
| каталог реестра | `$DSH_HOME/task-board/` | `$DSH_HOME/task-board-sdv/` | `src/host-ledger.ts:565` |
| ключи `localStorage` | `dsh.taskBoard.*` | `dsh.taskBoard.sdv.*` (после ренейминга — `dsh.tasksFlow.*`) | `src/client/host-api.ts:35-37`, `src/client/board/source-group.ts:12`, `src/client/board/card-view.ts:187` |
| маркер применения | `__dshTaskboardApplied` | `__dshTaskboardSdvApplied` | `src/client/apply-guard.ts:17` |
| DOM-атрибуты | `data-dsh-taskboard-view` | `data-dsh-taskboard-sdv-view` | `src/client/native-panel.tsx:85` |
| переменная/заголовок прокси-токена | `DSH_TASK_BOARD_PROXY_TOKEN` | `DSH_TASK_BOARD_SDV_PROXY_TOKEN` | `src/index.ts:44`; заголовок — `src/host-routes.ts` |

Что переименовывать **нельзя** (по `docs/parallel-install-runbook.md:85-95`):

1. Ключ браузерного хранилища апстрима `dsh.taskBoard.v1` — **принадлежит апстримной доске**: наша доска его **не читает и не пишется** и использует собственный `dsh.tasksFlow.v1` (`src/core/store.ts:55`; в прежней редакции форка — `src/core/store.ts:41`). Переименование ключа нашей доски обязательно: один origin — один namespace `localStorage`, и общий ключ заставлял две доски перезаписывать списки задач и импортировать карточки друг друга (исходный симптом «задачи добавились не в тот плагин»). Актуальное состояние ключей — в Agent Note об идентичности `.agents/notes/implemented/architecture/2026-12-07-tasks-flow-identity.md` и в `docs/parallel-install-runbook.md:144`.
2. id агрегата `web-ui-task-board` и семейный подпуть `task-board` — связь задаётся через `familyIds:` в `dsh-web/packages/dsh-web-all/aggregate.yml:130-141` (`ui-task-board-sdv: web-ui-task-board`).
3. Записи upstream в `dsh-web/packages/dsh-web-settings/src/allowlist.ts:42-56` — не трогаются, форк добавляет свои.

Агрегат `dsh-web-all` переведён на форк:
- строка агрегата теперь указывает на форк-пакет — `dsh-web/packages/dsh-web-all/cordis.patch.yml:28-31` (`id: web-ui-task-board`, `name: '@linxin666/dsh-client-ui-task-board-sdv'`; файл помечен «AUTO-GENERATED by scripts/aggregate.mjs — do not edit», `:1-6`);
- зависимость агрегата — `dsh-web/packages/dsh-web-all/package.json:165` (`"@linxin666/dsh-client-ui-task-board-sdv": "workspace:*"`);
- псевдонимы настроек — `dsh-web/packages/dsh-web-settings/src/allowlist.ts:22` (`'task-board-sdv'` в `FAMILY_NAMESPACES`), `:52-56` (пять псевдонимов → `task-board-sdv`);
- русский словарь — `dsh-web/packages/dsh-i18n/src/client/ru/index.ts:45` (`'task-board-sdv': taskBoard`).

---

## 6. Карта «что менять при изменении X»

| Изменение | Файлы, которые обязаны двигаться вместе | Основание |
|---|---|---|
| **Смена npm-имени пакета** | `packages/dsh-task-board/package.json:2` (name) **+** `:10-17` (exports не меняются) **+** `packages/dsh-task-board/cordis.patch.yml:15` (`name` строки — должен в точности равняться имени пакета) **+** `packages/dsh-task-board/src/core/package-name.ts:14` (`TASK_BOARD_PACKAGE` — единственный источник истины) **+** `packages/dsh-task-board/tsdown.config.ts:13` (id пресета → попадает в `__ModuleLoader__.load({id})`) **+** `packages/dsh-web-all/cordis.patch.yml:31` и `packages/dsh-web-all/package.json:165` (регенерировать `node scripts/aggregate.mjs`) **+** `packages/dsh-web-settings/src/allowlist.ts:52-56` (псевдонимы) **+** `packages/dsh-task-board/src/client/apply-guard.ts:17` (маркер) **+** `packages/dsh-i18n/src/client/ru/index.ts:45` **+** `docs/publish-prep.md` | `src/core/package-name.ts:1-13`; `dsh-web/packages/AGENTS.md` (строка `name` = имя пакета; `familyIds`); SDK: `dsh-client-modules/src/index.ts:931-958` |
| **Смена id строки загрузчика** | `packages/dsh-task-board/cordis.patch.yml:14` **+** `packages/dsh-web-all/aggregate.yml:130-141` (`familyIds`, иначе переедет и id агрегата) **+** `packages/dsh-task-board/src/client/index.ts:77` (`TASK_BOARD_ENTRY_IDS` — кандидаты для привязки формы) **+** `packages/dsh-web-settings/src/allowlist.ts` (псевдоним `ui-task-board-sdv`) | `dsh-web/packages/AGENTS.md` («独立行改名时聚合行 id 与家族子路径不得跟着动»); SDK `cordis-plugin-loader/src/config/group.ts:86-104` |
| **Смена HTTP-префикса** | `packages/dsh-task-board/src/protocol.ts:53` **+** `packages/dsh-task-board/src/host-routes.ts:313,322,355,415,459,472,517` (используют константу) **+** `packages/dsh-task-board/src/client/host-api.ts` **+** тесты `tests/attachments-routes.spec.ts`, `tests/trust-forwarded-proxy.spec.ts` | `src/protocol.ts:53` |
| **Смена имён агент-инструментов** | `packages/dsh-task-board/src/host/agent-tools.ts:71-78` **+** `packages/dsh-task-board/src/index.ts:49` (текст объявления) **+** `packages/dsh-task-board/src/index.ts:808` (`TASK_BOARD_TOOL_NAMES` в проверке видимости) **+** `packages/dsh-task-board/src/client/locales.ts:306-307,706-707` (подсказки) | `src/host/agent-tools.ts:71-78` |
| **Смена cordis-сервиса** | `packages/dsh-task-board/src/core/extension.ts:26` **+** `packages/dsh-task-board/src/index.ts:660` (`ctx.provide`) **+** `packages/dsh-task-board/src/client/index.ts:199` (`ctx.provide`) **+** пакеты-расширения, которые используют `taskBoard` | `src/core/extension.ts:19-26` («`ctx.provide` throws when the name is already registered») |
| **Смена namespace локализации/настроек** | `packages/dsh-task-board/src/client/index.ts:58,61` **+** `packages/dsh-task-board/src/client/index.ts:105` (`LocaleNamespaceMap`) **+** `packages/dsh-web-settings/src/allowlist.ts:22,52-56` **+** `packages/dsh-i18n/src/client/ru/index.ts:45` | `src/client/index.ts:53-57` («locale namespace is a global registration») |
| **Смена порядка секции системного промпта** | `packages/dsh-task-board/shared/host/tool-surface.ts` (источник) **+** `node scripts/sync-shared.mjs` (регенерировать копии во всех пакетах, включая `packages/dsh-task-board/src/tool-surface.ts`, `packages/dsh-agents/src/tool-surface.ts`, `packages/dsh-ssh/src/tool-surface.ts`, `packages/dsh-task-board-github/src/tool-surface.ts`) **+** `packages/dsh-task-board/src/index.ts:41` | `packages/dsh-task-board/src/tool-surface.ts:1` (шапка «Do not edit this copy»); `dsh-web/scripts/sync-shared.mjs` (манифест) |
| **Смена слотов расширений** | `packages/dsh-task-board/src/core/extension.ts:41-51` **+** `packages/dsh-task-board/src/client/index.ts:118-124` (`SlotMap`) **+** `packages/dsh-task-board/src/client/native-panel.tsx:130-134` (`children` главного слота) **+** `packages/dsh-task-board/src/client/index.ts:211` (карточка настроек) | `src/core/extension.ts:36-51` |
| **Смена ключей `localStorage`** | `packages/dsh-task-board/src/client/host-api.ts:34-36` **+** `packages/dsh-task-board/src/client/board/source-group.ts:12` **+** `packages/dsh-task-board/src/client/board/card-view.ts:187` **+** `packages/dsh-task-board/src/core/store.ts:41` (ключ импорта — **менять**: это ключ нашей доски; апстримный `dsh.taskBoard.v1` не читается и не пишется) | `docs/parallel-install-runbook.md:144` |
| **Смена `dsh.engines.dsh`** | `packages/dsh-task-board/package.json:25` **+** `packages/dsh-task-board/package.json:53` (peer `@deepseek-ai/dsh`, тот же нижний предел) **+** все `@deepseek-ai/dsh-*` в devDependencies (`:62-84`) | `dsh-web/scripts/family-dsh-engines.test.mjs:30-38`; SDK `plugin-compatibility.ts:56-73` |
| **Смена точки монтирования в GUI** | `packages/dsh-task-board/src/client/native-panel.tsx:116-136` (слоты `sidebar.panellist` и `main`) **+** `packages/dsh-task-board/src/client/index.ts:412` **+** `packages/dsh-task-board/src/core/controller.ts:85` (id панели) | `src/client/native-panel.tsx:96-108` |
| **Смена агрегата семейства** | `packages/dsh-web-all/aggregate.yml` (`patchFrom`/`deps`/`familyIds`/`shellNotes`) **+** `node scripts/aggregate.mjs` (регенерировать `cordis.patch.yml` и `shell-metadata`) **+** `pnpm aggregate:check` | `dsh-web/packages/dsh-web-all/AGENTS.md` |
| **Смена общих host-модулей** | `dsh-web/shared/host/*.ts` **+** `node scripts/sync-shared.mjs` (регенерировать копии) **+** `pnpm test:scripts` (drift-гейт) | `dsh-web/AGENTS.md`; `packages/dsh-task-board/src/dsh-home.ts:1` и др. (шапки) |

---

## 7. Точки риска и известные расхождения по этой области

### 7.1. Расхождения, подтверждённые на диске

1. **Форк сейчас НЕ установлен в профиль `web`.** `README.local.md:87-98` утверждает «Установка в профиль `web` (уже выполнена)», но фактически:
   - `C:\Users\Denis\.dsh\profiles\web\package.json` — в `dependencies` есть только `@linxin666/dsh-client-ui-task-board: 0.4.22`; форка нет; в `dsh.profile.bundles` (16 имён) форка нет;
   - `C:\Users\Denis\.dsh\profiles\web\node_modules\@linxin666\` — только `dsh-client-ui-task-board` (реальный каталог, не symlink); `dsh-client-ui-task-board-sdv` отсутствует;
   - `C:\Users\Denis\.dsh\profiles\web\pnpm-lock.yaml` — упоминает только upstream.
   При этом в журнале плагин-менеджера есть операция **удаления** форка: `C:\Users\Denis\.dsh\profiles\web\.plugin-manager\logs\operation-IqMDUE\pnpm.log:9` — `- @linxin666/dsh-client-ui-task-board-sdv link:D:/AI/DSH_Plugins/task-board-sdv/dsh-web/packages/dsh-task-board`.
   → **README.local.md:72-98 устарел относительно состояния профиля.** Перед использованием форк нужно поставить заново (§5.2).

2. **`package.json` форка указывает `repository.url` на upstream-репозиторий**: `packages/dsh-task-board/package.json:107-110` → `https://github.com/zhu1090093659/dsh-web.git`. Форк живёт в `DennSDV/dsh-web` (`README.local.md:17`). При публикации в npm ссылка `repository` укажет на чужой репозиторий.

3. **`dsh.engines.dsh` не читается SDK** — поле `dsh.engines.dsh` (`package.json:24-26`) отсутствует в типе `DshManifest` (`SDK:.../dsh-package-manifest/src/types.ts:31-41`). Реальную проверку совместимости хоста выполняет верхнеуровневый `engines.dsh` или peer `@deepseek-ai/dsh` (`SDK:.../dsh-app-boot/src/plugin-compatibility.ts:56-73`). Сейчас срабатывает peer (`package.json:53`, `>=0.2.3-alpha.2` ⊇ `0.2.3-alpha.3`), поэтому расхождения нет — но при повышении нижней границы до `alpha.4` SDK-гейт этого не увидит.

4. **Когорт SDK: плагин 0.4.22 написан под `0.2.3-alpha.2`, хост — `0.2.3-alpha.3`** (`README.local.md:42-59`). Расхождение наблюдаемо: в alpha.3 слот-ядро переименовано (`SlotCore` → `Core`), из-за чего падают 4 теста `tests/native-panel-registry.spec.ts` (`TypeError: SlotCore is not a constructor`), см. `README.local.md:44-59`. Typecheck при этом проходит (`README.local.md:50-53`).

5. **Агрегат `dsh-web-all` переключён на форк.** Строка `web-ui-task-board` указывает на `@linxin666/dsh-client-ui-task-board-sdv` (`packages/dsh-web-all/cordis.patch.yml:28-31`), зависимость — `packages/dsh-web-all/package.json:165`. Следствие: установка агрегата ставит **форк**, а не upstream; upstream остаётся отдельной standalone-установкой. Это осознанно (декомпозиция id через `familyIds`), но означает, что «обычная» установка семейства в этом клоне больше не совпадает с upstream-релизами.

6. **Пакеты-расширения остались на upstream-сервисе.** `dsh-task-board-github / -team / -ssh / -remote` продолжают ссылаться на `taskBoard` и слоты `task-board.*`, т.е. расширяют **оригинальную** доску, а не форк (`README.local.md:100-102`; `docs/parallel-install-runbook.md:96-102`). Проверено по репозиторию: `grep -rn "taskBoard" packages/dsh-task-board-github/src` — сервис upstream.

7. **Форк — незакоммиченная рабочая копия.** `git status` в `dsh-web` показывает 84 изменённых файла (`git diff --stat` → «84 files changed, 622 insertions(+), 499 deletions(-)») на ветке `sdv/v0.4.22`; `git log v0.4.22..HEAD` пуст — т.е. все переименования сделаны **в рабочем дереве, без коммита**. Риск: потеря изменений и невозможность сослаться на коммит.

### 7.2. Архитектурные риски (следствия из первоисточников)

| Риск | Основание |
|---|---|
| **Совпадение id строки = молчаливая потеря плагина** | `SDK:cordis-plugin-loader/src/config/group.ts:89-104` (карта по `id`, поздний выигрывает без ошибки); `dsh-web/packages/AGENTS.md` (issue #1794) |
| **Совпадение `name` строки ≠ имя пакета → browser-половина не поднимется** (и тихо: ошибка только при `exports["./client"]`) | `SDK:dsh-client-modules/src/index.ts:931-958` |
| **Совпадение cordis-сервиса / agent-инструментов / locale-namespace / слота → исключение при регистрации** | `src/core/extension.ts:19-26`; `dsh-web/packages/AGENTS.md` (таблица «重复注册 → 抛异常») |
| **Совпадение HTTP-префикса → вторая доска отвечает на запросы первой** | `docs/parallel-install-runbook.md:45`; `src/protocol.ts:53` |
| **Каталог реестра — single-writer с lock-файлом; второй процесс откажется брать блокировку** | `docs/parallel-install-runbook.md:46`; `src/host-ledger.ts:565` |
| **Форк не собран → плагин поднимется, но browser-half будет пустым** | `docs/parallel-install-runbook.md:235`; `pnpm build` обязателен до `dsh plugin add` (§5.2) |
| **Пробный инстанс обязан иметь свой `DSH_HOME`**, иначе отнимет реестр у работающей доски | `docs/parallel-install-runbook.md:237`; `dsh-web/AGENTS.md` («DSH_HOME `/tmp/dsh-verify-<topic>`») |
| **Загрузчик бандла — silent no-op при неверной `name`** | `SDK:dsh-client-modules/src/index.ts:947-949` — ошибка только если `exports["./client"]` отсутствует; если `name` указывает не на этот пакет, `resolveMeta` вернёт `null` и строка просто не станет клиентской |
| **`lib/` не в git → сборка обязательна при каждой установке** | `packages/dsh-task-board/.gitignore:2`; `git ls-files packages/dsh-task-board/lib` → 0 |
| **Дрейф когорта SDK (alpha.2 ↔ alpha.3)** ломает тесты и типы | `README.local.md:42-59` |

### 7.3. Что не удалось проверить

- **Фактическое «живое» поведение форка в работающем хосте** — не проверено: форк не установлен в профиль (§7.1 п.1), а перезапускать работающий `dsh web` запрещено (`dsh-web/AGENTS.md`).
- **Результат `pnpm --filter … test` на текущем состоянии** — не перепроверялся; взят из `README.local.md:54-56` (1292 passed, 4 failed, 1 skipped).
- **Состояние `dsh-web` в части `dsh-web-all`/`dsh-i18n`/др. пакетов на диске** — изменившиеся файлы перечислены в `git status`, но построчный разбор их содержимого в эту область не входил.
- **`dsh.plugin` как отдельное манифестное поле** — в SDK **отсутствует**: тип `DshManifest` (`SDK:.../dsh-package-manifest/src/types.ts:31-41`) содержит только `bundle`, `profile`, `client` (+ `manifestVersion`). Реальные поля манифеста: `dsh.bundle.patch`, `dsh.profile.bundles`, `dsh.client.{platform,inject,external,immediately}`, `engines.dsh`, `peerDependencies`.
- **Механизм `dsh client` / `dsh.client` в манифесте как «клиентский регистратор»** — проверено: манифест читает `dsh-client-modules` (`SDK:dsh-client-modules/src/index.ts:941-957`), а `dsh.client.inject` — информационный список (`SDK:.../dsh-package-manifest/src/types.ts:89-92`), не инъекция cordis-сервисов.

---

## Приложение: перечень прочитанных первоисточников

**Проект (`dsh-web/`)**
`packages/dsh-task-board/package.json`, `cordis.patch.yml`, `tsdown.config.ts`, `tsconfig.json`, `tsconfig.build.json`, `vitest.config.ts`, `vitest.setup.ts`, `.gitignore`, `AGENTS.md`, `README.md`, `README.zh.md`, `README.i18n.yaml`, `locale/en.json`, `locale/zh.json`;
`src/index.ts`, `src/client/index.ts`, `src/dsh-home.ts`, `src/mount-once.ts`, `src/loopback.ts`, `src/tool-surface.ts`, `src/http.ts`, `src/protocol.ts`, `src/core/{package-name,extension,controller,store}.ts`, `src/host/agent-tools.ts`, `src/host-routes.ts`, `src/host-ledger.ts`, `src/client/{apply-guard,native-panel,plugin-card-seat,settings-entry-form,host-api}.ts(x)`, `src/client/board/{source-group,card-view}.ts`;
`shared/tsdown.client.ts`, `shared/web-platform.ts`, `shared/host/{dsh-home,mount-once,loopback,http,tool-surface}.ts`;
`packages/AGENTS.md`, `AGENTS.md`, `packages/dsh-web-all/{aggregate.yml,cordis.patch.yml,package.json,AGENTS.md}`, `packages/dsh-web-settings/src/allowlist.ts`, `packages/dsh-i18n/src/client/ru/index.ts`, `scripts/sync-shared.mjs`, `scripts/family-dsh-engines.test.mjs`, `package.json`.

**Локальные документы**
`README.local.md`, `docs/parallel-install-runbook.md`, `AGENTS.md`.

**Установленный SDK (`SDK:` = `C:\Users\Denis\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\`)**
`package.json`, `src/profile-boot.ts`, `src/plugin.ts`;
`node_modules/@deepseek-ai/dsh-app-boot/src/{profile,profile-plugins,plugin-compatibility}.ts`;
`node_modules/@deepseek-ai/dsh-package-manifest/src/types.ts`;
`node_modules/@deepseek-ai/dsh-client-modules/src/{index,client/manifest}.ts`;
`node_modules/@deepseek-ai/cordis-plugin-loader/src/config/{entry,group}.ts`.

**Состояние хоста (наблюдение)**
`C:\Users\Denis\.dsh\profiles\web\package.json`, `pnpm-lock.yaml`, `node_modules\@linxin666\`, `.plugin-manager\logs\operation-IqMDUE\pnpm.log`.
