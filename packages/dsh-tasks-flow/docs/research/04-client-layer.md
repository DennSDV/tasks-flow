# Область 4 — Клиентский слой плагина Task-Board-SDV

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

Исследование по первичным источникам (код форка `dsh-web/packages/dsh-task-board/`).
Все ссылки — `путь:строка` относительно корня репозитория `dsh-web/`.
Что не удалось подтвердить чтением кода помечено «не проверено».

Плагин: `@linxin666/dsh-client-ui-task-board-sdv` (`dsh-web/packages/dsh-task-board/package.json:2`),
версия `0.4.22` (`dsh-web/packages/dsh-task-board/package.json:4`).
Браузерная половина — `src/client/`, общая логика — `src/core/`, Host-половина — `src/`.

---

## 1. Точки монтирования в GUI

### 1.1 Порядок применения (`src/client/index.ts`)

| Шаг | Что происходит | Ссылка |
|---|---|---|
| 1 | Жёсткий `inject`: плагин ждёт `slots`, `sessions`, `workspaces`, `connection`, `configForms`, `locale`, `remote`, `remote.session`, `uiWorkspace`, `layout` | `src/client/index.ts:153` |
| 2 | Анонимный install-heartbeat раз в сутки на браузер (имя пакета, без данных диалога) | `src/client/index.ts:162`, `src/client/telemetry.ts:117` |
| 3 | Claim глобального слота apply: `claimTaskboardApply()`; повторный apply в той же странице становится no-op | `src/client/index.ts:167`, `src/client/apply-guard.ts:21` |
| 4 | `ctx.effect` освобождает claim при выгрузке fiber'а (hot-reload) | `src/client/index.ts:172`, `src/client/apply-guard.ts:33` |
| 5 | Регистрация словарей в locale-сервисе: `ctx.locale.register('task-board-sdv', { zh, en })`; namespace объявлен константой `NS = 'task-board-sdv'` (глобальная регистрация, дубликат отвергается) | `src/client/index.ts:176`, `src/client/index.ts:58` |
| 6 | Привязка SDK-переводчика к модульному `t()`: `setRuntimeTranslate(ctx.locale.bind(NS))` | `src/client/index.ts:186`, `src/client/locales.ts:833` |
| 7 | Привязка формы настроек: сначала семейный binder `ctx.get('webUiSettings')`, иначе fallback на shared forms | `src/client/index.ts:191`, `src/client/index.ts:474` |
| 8 | Публикация браузерной службы расширений `taskBoardSdv` (`TASK_BOARD_SERVICE_NAME`) | `src/client/index.ts:195-200`, `src/core/extension.ts:26` |
| 9 | Установка карточки настроек в слот плагинов: `installPluginCard(ctx, { bundle, id: 'task-board-sdv', order: 110, locale: NS, children: { 'task-board-sdv.settings.section' }, inject, component })` | `src/client/index.ts:203-215` |
| 10 | Scoped-inject ленты agent-пресетов (`remote.agentPresets`) — читается один раз, вне поля зрения доски, чтобы карточка настроек работала при выключенной доске | `src/client/index.ts:232-257` |
| 11 | Монтирование UI откладывается до «settle» формы настроек: `syncEnabled()` → `mountUi()` | `src/client/index.ts:435-459`, `src/client/index.ts:264` |
| 12 | Порядок в `mountUi()`: контроллер → `clientService.attach` → pending-verify → слежение за дефолтами новых карточек → workspace-опции → создатель workspace → model-опции → регистрация панели → синхронизация выбора панели layout'а | `src/client/index.ts:264-434` |
| 13 | Cleanup: `ctx.effect` снимает подписку настроек и демонтирует DOM-поверхности при выгрузке fiber'а | `src/client/index.ts:455-458` |

Политика отказа: DOM-монтирование логируется, но не бросается — падение в apply валит весь boot web-shell (`src/client/index.ts:6-9`).

### 1.2 Слоты, которые плагин занимает

| Слот | Что регистрируется | Порядок / ключ | Ссылка |
|---|---|---|---|
| `sidebar.panellist` | Иконка строки боковой панели `TaskBoardPanelIcon` (SVG с `data-dsh-panel-entry`) | `order: 20` (Plugins = 0, Schedule = 10) | `src/client/native-panel.tsx:116-123`, `src/client/native-panel.tsx:35`, `src/client/native-panel.tsx:49` |
| `main` | Страница доски `TaskBoardPanel` — обёртка с `data-dsh-taskboard-sdv-view` и `data-dsh-plugin="task-board-sdv"` | `key: TASK_BOARD_PANEL_ID = 'task-board-sdv'` | `src/client/native-panel.tsx:125-136`, `src/client/native-panel.tsx:78-91`, `src/core/controller.ts:85` |
| `main` → children | `task-board-sdv.detail.section`, `task-board-sdv.card.decoration`, `task-board-sdv.compose.section` — дочерние места для провайдеров | `kind: 'list'`, `scope: 'root'` | `src/client/native-panel.tsx:130-134` |
| `web-ui.plugin.item` (или `plugins.bundle.config`) | Карточка настроек `TaskBoardSettingsCard` | `order: 110`, `locale: 'task-board-sdv'` | `src/client/index.ts:204-214`, `src/client/plugin-card-seat.ts:43-46` |
| `web-ui.plugin.item` → children | `task-board-sdv.settings.section` — секция провайдеров в карточке настроек | `kind: 'list'`, `scope: 'root'` | `src/client/index.ts:211` |

Выбор места карточки настроек — не «проба декларации», а наличие сервиса `webUiSettings` (группа dsh-web-settings загружена → семейное место; иначе официальное место харнесса). Решение переоценивается на каждом событии `slots/changed` (`src/client/plugin-card-seat.ts:23-35`, `src/client/plugin-card-seat.ts:194-204`).

Объявления типов слотов — `declare module '@deepseek-ai/dsh-client-ui-slots'` (`src/client/index.ts:102-126`);
namespace карты локалей — `LocaleNamespaceMap['task-board-sdv'] = TaskBoardKey` (`src/client/index.ts:103-106`).

---

## 2. Карта компонентов

### 2.1 Точка входа и каркас

| Компонент | Ответственность | Ключевые пропсы / состояние | Ссылка |
|---|---|---|---|
| `apply(ctx)` | Оркестратор: словари, карточка настроек, контроллер, панели | `ctx` (client root) | `src/client/index.ts:159` |
| `TaskBoardPanelIcon` | Глиф строки боковой панели; `data-dsh-panel-entry` — якорь для L2-контракта скинов | `{ size, active }` | `src/client/native-panel.tsx:49` |
| `TaskBoardPanel` | Обёртка страницы `main`-слота; прокидывает seats в React-контекст | `{ controller, renderSlot? }` | `src/client/native-panel.tsx:78` |
| `registerTaskBoardPanel` | Регистрация обоих мест через `ctx.slots.inject` (порядок загрузки не важен) | `(ctx, controller)` | `src/client/native-panel.tsx:109` |
| `TaskBoardClientService` | Браузерная служба расширений: `dispatch`, `registerVisibility`, `registerGrouping`, `subscribe`, `snapshot`; переживает присутствие/отсутствие контроллера | `attach/detach/setEnabled` | `src/client/service.ts:28` |
| `apply-guard.ts` | Защита от двойного apply (глобальный флаг `globalThis.__dshTaskboardSdvApplied`) | `claimTaskboardApply()`, `releaseTaskboardApply()` | `src/client/apply-guard.ts:17` |
| `pending-verify.ts` | Ограниченная проверка зеркала: одно чтение `/state` раз в 15 с, пока есть незакрытая execution | `startPendingVerification(face, intervalMs)`, `PENDING_VERIFICATION_MS = 15_000` | `src/client/pending-verify.ts:26`, `src/client/pending-verify.ts:50` |
| `main-session.ts` | Вывод session, который показывает главный вид (по `retainedBy.mainView`) | `mainViewSessionId(byId)` | `src/client/main-session.ts:35` |
| `body-mutations.ts` | Один общий `MutationObserver` на `document.body` на страницу (registry на `Symbol.for`) | `subscribeBodyMutations`, `subscribeBodyInvalidations` | `src/client/body-mutations.ts:44`, `src/client/body-mutations.ts:60`, `src/client/body-mutations.ts:73` |
| `telemetry.ts` | Дневной анонимный heartbeat на `https://dsh-market.com/api/telemetry/event` | `reportDailyHeartbeat(items)` | `src/client/telemetry.ts:34`, `src/client/telemetry.ts:117` |

### 2.2 Доска и карточки (`src/client/board/`)

| Компонент | Ответственность | Ключевые пропсы / состояние | Ссылка |
|---|---|---|---|
| `TaskBoard` | Корневая доска: колонки, архив, фильтры, группы, перетаскивание | `{ controller }`; состояние: `snapshot`, `filter`, `tagFilter`, `hideSubtasks`, `compactColumns`, `sourceFolds`, `unfolded`, `showNew`, `showTagManager`, `projectId` | `src/client/board/TaskBoard.tsx:128` |
| `matchesFilter` / `matchesTagFilter` | Чистое текстовое и мульти-меточное сопоставление; `#` отбрасывается у needle | `(task, filter)`, `(task, selected)` | `src/client/board/TaskBoard.tsx:55`, `src/client/board/TaskBoard.tsx:75` |
| `TaskCard` | Элемент колонки: `article` с растянутой кнопкой открытия; мемоизирован | `{ task, pending, timeZone, onOpen, onOpenSession, compact, subtaskCount, isSubtask, subtasksDone, subtasksRunning, subtasksFailed }` | `src/client/board/TaskCard.tsx:332`, `src/client/board/TaskCard.tsx:19` |
| `formatTime` / `formatHostTimestamp` | Форматирование времени с кэшем `Intl.DateTimeFormat` по зоне | `(ms, timeZone?)` | `src/client/board/TaskCard.tsx:51`, `src/client/board/TaskCard.tsx:61` |
| `TaskDetail` | Полный вид одной карточки; **единственное место запуска**; удаление, ручные перемещения, переход к сессии | `{ controller, task, phase? }`; состояние: `confirmDelete`, `showEdit`, `showEditTags`, `showDuplicate`, `latest` | `src/client/board/TaskDetail.tsx:784` |
| `ActionMenu` (внутри `TaskDetail`) | Компактное меню действий на треке панели; закрытие по Escape/клику вне | `{ label, items, disabled }` | `src/client/board/TaskDetail.tsx:53` |
| `NewTaskModal` | Создание/дублирование/подзадача; AI-разбор, вложения, расписание,交接 | `{ controller, onClose, initialTask?, defaultWorkspaceId?, onDuplicateSuccess?, parentTask?, phase? }` | `src/client/board/NewTaskModal.tsx:28`, `src/client/board/NewTaskModal.tsx:65` |
| `EditTaskModal` | Правка содержимого карточки (только для ещё не запускавшихся) | `{ controller, task, onClose, phase? }` | `src/client/board/EditTaskModal.tsx:19` |
| `EditTagsModal` (в `EditTaskModal.tsx`) | Правка только меток | `{ controller, task, onClose, phase? }` | `src/client/board/EditTaskModal.tsx:146` |
| `TagManagerModal` | Менеджер меток: переименование (слияние при совпадении), удаление, массовая очистка по порогу | `{ controller, onClose, phase? }`; `CLEANUP_THRESHOLD_DEFAULT = 5` | `src/client/board/TagManagerModal.tsx:27`, `src/client/board/TagManagerModal.tsx:33` |
| `LinkSubtaskModal` | Привязка существующей корневой карточки как подзадачи; кандидаты фильтруются тем же gate'ом, что и у Host | `{ controller, parent, onClose, phase? }` | `src/client/board/LinkSubtaskModal.tsx:27` |
| `AttachmentField` | Поле вложений: drag&drop, paste, file picker; файлы **сначала** staging'ятся локально, загрузка — при сохранении карточки | `{ limits, value, onChange, disabled }`; `AttachmentSelection = { persisted, staged }` | `src/client/board/AttachmentField.tsx:49`, `src/client/board/AttachmentField.tsx:12` |
| `ExecutionLog` | История выполнений: новые сверху, 5 видимых, остальные за раскрытием (одна motion-пара) | `{ executions, timeZone, onOpenSession }`; `VISIBLE_EXECUTIONS = 5` | `src/client/board/ExecutionLog.tsx:125`, `src/client/board/ExecutionLog.tsx:26` |
| `failureText` | Перевод собственных отказов доски (нет workspace, legacy Agent Teams); чужие тексты — дословно | `(error)` | `src/client/board/ExecutionLog.tsx:36` |
| `TaskForm` → `ModalShell` | Общая оболочка модалок (backdrop, form, footer, вторичное действие) | `{ ariaLabel, title, error, pending, submitLabel, onSubmit, onClose, secondaryAction?, phase?, children }` | `src/client/board/TaskForm.tsx:18` |
| `TaskForm` → `CollapsibleSection` | Сворачиваемый регион формы с однострочным резюме; `forceOpen` при ошибке | `{ title, summary?, defaultOpen?, forceOpen?, keepMounted?, children }` | `src/client/board/TaskForm.tsx:96` |
| `TaskForm` → `TaskContentFields` | Контролируемая тройка title/description/prompt | `{ title, description, prompt, onTitleChange, onDescriptionChange, onPromptChange }` | `src/client/board/TaskForm.tsx:156` |
| `TaskForm` → `TaskTagFields` | Редактор меток (имя + prompt-префикс) с datalist'ом известных меток | `{ tags, knownTags, onChange }` | `src/client/board/TaskForm.tsx:216` |
| `overlay.tsx` → `usePresence` | Держит поверхность смонтированной на время exit-лега; фаза `open`/`closing` | `(open, exitMs = OVERLAY_EXIT_MS = 140)` | `src/client/board/overlay.tsx:29`, `src/client/board/overlay.tsx:53` |
| `overlay.tsx` → `useDialog` | Клавиатура и фокус модалки: фокус внутрь, Tab по кругу, Escape → закрыть; стек модалок (`MODAL_STACK`) | `(onClose, phase)` → `{ attach, onMouseDown }` | `src/client/board/overlay.tsx:77`, `src/client/board/overlay.tsx:184` |
| `ConfirmDialog` | Подтверждение деструктивных действий | `{ title, message, confirmLabel, danger?, phase?, onCancel, onConfirm }` | `src/client/board/ConfirmDialog.tsx:22` |
| `ClampedMarkdown` | Markdown с ограничением высоты + переключатель «развернуть» (высота меряется через `getComputedStyle`) | `{ source }` | `src/client/board/ClampedMarkdown.tsx:21` |
| `task-markdown.tsx` → `TaskMarkdown` | Markdown → React-узлы через `marked`; raw HTML и автозагрузка картинок отключены; ссылки только `http/https/mailto` | `{ source }` | `src/client/board/task-markdown.tsx:103`, `src/client/board/task-markdown.tsx:6` |
| `task-markdown.tsx` → `markdownExcerpt` / `markdownToPlainText` | Краткое описание карточки без «мусорных» секций issue-форм | `(source)` | `src/client/board/task-markdown.tsx:44`, `src/client/board/task-markdown.tsx:27` |
| `icons.tsx` | Все глифы доски: единый рецепт (viewBox 16, `currentColor`, stroke 1.3) | `size` | `src/client/board/icons.tsx:16` |
| `card-view.ts` | Чистые выводы для рендера карточки: разбор префикса `[Bug]:`, тон, таймлайн, группировка по свежести | `splitTitleKind`, `cardOutcome`, `cardTimeline`, `groupByRecency`, `recencyGroup` | `src/client/board/card-view.ts:32`, `src/client/board/card-view.ts:64`, `src/client/board/card-view.ts:98`, `src/client/board/card-view.ts:171` |
| `source-group.ts` | Группировка карточек по провайдеру и сохранение свёрнутости | `groupTasksBySource`, `readSourceGroupFolds`, `writeSourceGroupFolds`, `isSourceGroupFolded` | `src/client/board/source-group.ts:31`, `src/client/board/source-group.ts:65`, `src/client/board/source-group.ts:91` |
| `status-key.ts` | Мапа `TaskStatus` → ключ локали | `STATUS_KEY` | `src/client/board/status-key.ts:5` |
| `model-options.ts` | Нормализация каталога моделей в строки пикера; вывод уровней reasoning | `modelOptionsFromCatalog`, `modelOptionsFromDiscoveredModels`, `modelDisplayLabel`, `reasoningEffortsFor`, `reasoningHintKey`, `reconcileReasoningEffort` | `src/client/board/model-options.ts:63`, `src/client/board/model-options.ts:190`, `src/client/board/model-options.ts:204` |
| `preset-roster.ts` | Чтение и нормализация ленты agent-пресетов | `readPresetRoster(remote)`, `presetOptionsFromRoster(presets)` | `src/client/board/preset-roster.ts:37`, `src/client/board/preset-roster.ts:50` |
| `preset-label.ts` | Отображаемые имена пресетов (встроенные `standard/ptc/minimal/cordis`), суффиксы «по умолчанию»/«недоступен» | `presetLabel`, `inheritPresetLabel`, `presetChoiceRows`, `isBuiltinPreset` | `src/client/board/preset-label.ts:29`, `src/client/board/preset-label.ts:40`, `src/client/board/preset-label.ts:64` |
| `parse-model-pref.ts` | Запоминает модель AI-разбора для браузера | `readParseModelPreference`, `writeParseModelPreference` | `src/client/board/parse-model-pref.ts:19`, `src/client/board/parse-model-pref.ts:29` |
| `ReasoningEffortField` | Общий пикер уровня мышления (создание + деталь) | `{ models, modelId, value, pending, onChange }` | `src/client/board/ReasoningEffortField.tsx:19` |

### 2.3 Настройки и общие слоты (`src/client/*.tsx|ts`)

| Компонент | Ответственность | Ключевые пропсы / состояние | Ссылка |
|---|---|---|---|
| `PluginSettingsCard` | Общая «обвязка» карточки настроек семейства: header, поля, строка об отказе записи. **Файл сгенерирован** `sync-shared.mjs` | `{ t, titleKey, descriptionKey, icon?, state: CardShell, onSave, onRevert, ... }` | `src/client/PluginSettingsCard.tsx:1`, `src/client/PluginSettingsCard.tsx:147` |
| `ValueField` / `SelectField` / `SegmentField` / `BooleanField` / `ChoiceField` / `ToggleSwitch` | Набор контролов карточки настроек | см. экспорты | `src/client/PluginSettingsCard.tsx:317`, `src/client/PluginSettingsCard.tsx:433`, `src/client/PluginSettingsCard.tsx:620`, `src/client/PluginSettingsCard.tsx:663`, `src/client/PluginSettingsCard.tsx:732`, `src/client/PluginSettingsCard.tsx:807` |
| `settings-form.ts` → `CardForm` | Модель формы: поля применяются сами (pick — сразу, type — после паузы `TYPE_PAUSE_MS = 600`); черновик ↔ записанное значение | `new CardForm(scope, specs)`; `booleanField`, `choiceField`, `textField`, `numberField`, `secretField` | `src/client/settings-form.ts:233`, `src/client/settings-form.ts:104`, `src/client/settings-form.ts:195` |
| `TaskBoardSettingsCard` | Карточка настроек доски: 12 полей + блок питания + секция провайдеров | `TaskBoardSettingsCardProps = PropsRuntime<'web-ui.plugin.item'> & PropsLocale<'task-board-sdv'> & InjectFace<...> & PropsRenderSlots<'task-board-sdv.settings.section'>` | `src/client/TaskBoardSettingsCard.tsx:328`, `src/client/TaskBoardSettingsCard.tsx:350` |
| `TaskBoardSettingsCardController` | Мост между `ConfigForm` и снапшотом карточки; публикует ленту пресетов | `constructor(scope: ConfigForm<TaskBoardSettings>, dispatch)`; `setPresetRoster`, `inject`, `dispose` | `src/client/TaskBoardSettingsCard.tsx:249`, `src/client/TaskBoardSettingsCard.tsx:305` |
| `CardDefaultPresetField` | Пикер агента-пресета по умолчанию (нативный `<select>`, т.к. общий `ChoiceField` не умеет `disabled`-строки) | `FieldProps & { presets }` | `src/client/CardDefaultPresetField.tsx:40` |
| `plugin-card-seat.ts` | Выбор места карточки (семейное vs официальное) и перенос при `slots/changed` | `installPluginCard(ctx, spec)` | `src/client/plugin-card-seat.ts:43`, `src/client/plugin-card-seat.ts:194` |
| `settings-entry-form.ts` → `createServedEntryForm` | Фолбэк формы на конкретный id профиля; перепривязка, когда зеркало `describe()` отвечает | `createServedEntryForm({ forms, entryIds })` | `src/client/settings-entry-form.ts:65`, `src/client/settings-entry-form.ts:87` |
| `seats.tsx` | React-контекст четырёх провайдерских мест + граница изоляции ошибок | `TaskBoardSeatsProvider`, `useTaskBoardSeats`, `TaskBoardSeatBoundary` | `src/client/seats.tsx:62`, `src/client/seats.tsx:78`, `src/client/seats.tsx:84` |
| `SegmentGroup` | Сегментированный переключатель с «скользящей» подсветкой (сгенерирован) | `{ children }`; пишет `--segment-pill-*` | `src/client/SegmentGroup.tsx:26`, `src/client/SegmentGroup.tsx:68` |
| `RangeBubble` | Грубая подстройка числа слайдером «пузырём» (сгенерирован) | `{ min, max, step, value, label, disabled?, onInput, onCommit, children }` | `src/client/RangeBubble.tsx:32`, `src/client/RangeBubble.tsx:67` |

### 2.4 Расписание (вне `board/`)

| Модуль | Ответственность | Ссылка |
|---|---|---|
| `schedule-presets.ts` | 4 готовых cron-пресета → ключ локали | `src/client/schedule-presets.ts:8` |
| `schedule-zone.ts` | Инвентарь зон (`Intl.supportedValuesOf`), выборки `zoneChoices`, разбор/формат локального времени, `nextRunLabel` | `src/client/schedule-zone.ts:34`, `src/client/schedule-zone.ts:62`, `src/client/schedule-zone.ts:225` |

---

## 3. Поток данных: UI → host-api → Host

```
React-компонент (board/*)
   │  controller.createTaskConfirmed / updateTask / runTask / setParent / uploadAttachment …
   ▼
BoardController (src/core/controller.ts:229)  ← framework-free, общий с Host
   │  transport.action(action, initiator) → TaskBoardSnapshot
   ▼
HttpTaskBoardHostTransport (src/client/host-api.ts:227)
   │  fetch(`${CLIENT_API_PREFIX}/action`, POST JSON)
   ▼
Host half: /api/task-board-sdv/*  (src/protocol.ts:53)
```

### 3.1 Транспорт (`src/client/host-api.ts`)

| Метод | HTTP | Ссылка |
|---|---|---|
| `bootstrap(legacy)` | `GET /state`; при наличии legacy-задач и новом ledgerId — `POST /action` с `{ kind: 'import', sourceId, tasks }`, затем запись import-marker'а | `src/client/host-api.ts:230`, `src/client/host-api.ts:244` |
| `state()` | `GET api/task-board-sdv/state` (`cache: 'no-store'`) | `src/client/host-api.ts:251` |
| `action(action, initiator?)` | `POST api/task-board-sdv/action`, тело — конверт `{ requestId, action, initiator? }` | `src/client/host-api.ts:255`, `src/client/host-api.ts:259` |
| `parseDraft(request, signal?)` | `POST api/task-board-sdv/parse`, тело `{ text, model? }` | `src/client/host-api.ts:289`, `src/protocol.ts:158` |
| `uploadAttachment(file, kind)` | `POST api/task-board-sdv/attachments/upload?kind=&name=&mediaType=`, тело — сырые байты (`application/octet-stream`) | `src/client/host-api.ts:344`, `src/client/host-api.ts:348` |
| `attachmentImageUrl(id)` | URL `api/task-board-sdv/attachments/image?id=` (документ-относительный) | `src/client/host-api.ts:223` |
| `subscribe(listener)` | `EventSource(api/task-board-sdv/events)`; кадр = `{ revision, extensionsRevision?, scheduler, power }` — **без списка задач** | `src/client/host-api.ts:378`, `src/protocol.ts:147` |

Префикс: `CLIENT_API_PREFIX = TASK_BOARD_API_PREFIX.slice(1)` — отброшен ведущий слэш, потому что страница отдаётся с `<base href="./">` и sub-path развёртывание не должно уходить из своей директории (`src/client/host-api.ts:25`, `src/client/host-api.ts:18-24`).
Префикс на стороне Host: `TASK_BOARD_API_PREFIX = '/api/task-board-sdv'` — форк занимает собственный префикс, чтобы две доски в одном профиле не отвечали друг другу (`src/protocol.ts:53`).

### 3.2 Обработка ошибок и авторизация

Классы отказа определены на клиенте (`src/client/host-api.ts:52`):
`not-mounted`, `ledger-locked`, `degraded`, `unauthorized`, `forbidden`, `locked`, `rejected`, `timeout`, `unreachable`, `unexpected`.
Класс + сообщение несёт `HostApiError` (`src/client/host-api.ts:68`).

Правила:
- Никогда не отдавать сырой JSON-разбор пользователю: `readJson` читает текст, и не-JSON-тело превращается в `unexpected` (`src/client/host-api.ts:164`, `src/client/host-api.ts:180`).
- Голый `404` — единственный признак отсутствующих маршрутов; он уточняется через семейный health-маршрут `api/dsh-web-all/degraded` (таймаут 2 с) → `ledger-locked` (с pid) либо `degraded` (`src/client/host-api.ts:196`, `src/client/host-api.ts:82`, `src/client/host-api.ts:85`, `src/client/host-api.ts:97`).
- `401` → `unauthorized`, `403` → `forbidden` (в тексте — про same-origin и отсутствие host-учётных данных) (`src/client/host-api.ts:197-198`).
- Ответ Host с собственным `error`: `forbidden` → forbidden; `503` или `/lock/i` → `locked`; иначе `rejected` с текстом Host'а (`src/client/host-api.ts:187-191`).
- Таймауты: JSON-запрос 15 с, загрузка 120 с, health-lookup 2 с (`src/client/host-api.ts:37`, `src/client/host-api.ts:39`, `src/client/host-api.ts:85`).
- `AbortError` → `timeout`, иная ошибка fetch → `unreachable` (без «Failed to fetch» в UI) (`src/client/host-api.ts:274-278`).
- Авторизация: отдельных заголовков/токенов клиент не несёт — запросы идут same-origin к Host'у; «запрет» приходит от Host-половины (`src/client/host-api.ts:187`, `src/client/locales.ts:35`).

### 3.3 Механизм обновления зеркала

SSE-кадр несёт только `revision`/`scheduler`/`power`, поэтому перечитывание `GET /state` происходит в пяти точках:
1. кадр сменил revision; 2. `EventSource.onopen`; 3. страница снова видима (`visibilitychange`); 4. `EventSource.onerror` (с троттлингом `STREAM_ERROR_NOTIFY_MS = 15_000`); 5. одна ограниченная проверка, пока в зеркале есть незакрытая execution (`pending-verify.ts`, 15 с) —
`src/client/host-api.ts:396-407`, `src/client/host-api.ts:41`, `src/client/pending-verify.ts:26`, `src/client/index.ts:313-317`.

Отдельно: форма настроек подписана на изменения дефолтов новых карточек — SSE-кадр несёт значение «до записи», поэтому при смене сигнатуры дефолтов делается явное перечитывание (`src/client/index.ts:329-335`, `src/client/index.ts:496`).

### 3.4 Лента preset'ов и model-опций (вне board-транспорта)

- Пресеты: `ctx.inject(['remote.agentPresets'])` → `remote.list()` → `presetOptionsFromRoster` → `controller.setExecutionOptions({ presets })` и `settingsCard.setPresetRoster(...)` (`src/client/index.ts:249`, `src/client/index.ts:234-248`).
- Модели: `remote.session.modelCatalog()` → `modelOptionsFromCatalog`; фолбэк — `connection.api.llm.discoverModels()` → `modelOptionsFromDiscoveredModels`; ещё фолбэк — `connection.api.session(s).modelCatalog()`; перечитывание по `connection/reset` (`src/client/index.ts:361-406`).
- Workspace-опции: `workspaces.list` → `controller.setExecutionOptions({ workspaces })`; создание проекта — `workspaces.create({ path })` (`src/client/index.ts:343-360`).

---

## 4. Состояние и кэш на клиенте (localStorage)

| Ключ | Назначение | Кто пишет / читает | Ссылка |
|---|---|---|---|
| `dsh.tasksFlow.v2.hostImported` | Marker одноразового импорта legacy-задач; значение — ledgerId, импортировавшего документ | `HttpTasksFlowHostTransport.bootstrap` | `src/client/host-api.ts:35`, `src/client/host-api.ts:234`, `src/client/host-api.ts:246` |
| `dsh.tasksFlow.v2.sourceId` | Идентификатор источника legacy-документа (генерируется один раз) | `bootstrap` | `src/client/host-api.ts:36`, `src/client/host-api.ts:235-239` |
| `dsh.tasksFlow.v2.importRequestId` | requestId импорта (тот же requestId переиспользуется при повторе) | `bootstrap` | `src/client/host-api.ts:37`, `src/client/host-api.ts:240-244` |
| `dsh.tasksFlow.compactColumns.v1` | Плотность карточек по колонкам (JSON-массив статусов) | `readCompactColumns` / `writeCompactColumns` | `src/client/board/card-view.ts:187`, `src/client/board/card-view.ts:198`, `src/client/board/card-view.ts:214` |
| `dsh.tasksFlow.sourceGroupFolds.v1` | Явные переопределения свёрнутости групп-источников (`"<view>:<sourceId>"` → bool) | `readSourceGroupFolds` / `writeSourceGroupFolds` | `src/client/board/source-group.ts:12`, `src/client/board/source-group.ts:65`, `src/client/board/source-group.ts:82` |
| `dsh-tasks-flow.parse-model` | Модель AI-разбора, выбранная в последний раз (`''` = модель Host'а) | `readParseModelPreference` / `writeParseModelPreference` | `src/client/board/parse-model-pref.ts:7`, `src/client/board/parse-model-pref.ts:19` |
| `dsh-web-ui-telemetry-opt-out` | Семейный opt-out телеметрии (`'1'` = выключено) | `telemetry.ts` | `src/client/telemetry.ts:30`, `src/client/telemetry.ts:54` |
| `dsh-web-ui-telemetry-visitor` | Анонимный id посетителя (UUID без дефисов) | `telemetry.ts` | `src/client/telemetry.ts:32`, `src/client/telemetry.ts:89` |
| `dsh-web-ui-telemetry-day:<YYYY-MM-DD>` | Метка «heartbeat за этот UTC-день уже отправлен» | `telemetry.ts` | `src/client/telemetry.ts:33`, `src/client/telemetry.ts:127` |
| `dsh.taskBoard.v1` | Ключ **апстримной** доски — приведён для сопоставления. Наша доска его **не читает и не пишется**; собственный ключ — `dsh.tasksFlow.v1` (`src/core/store.ts:55`), форковый предшественник — `dsh.taskBoard.sdv.v1` | `LocalStorageTaskStore` |

Ключи с префиксом `dsh.tasksFlow.*` — наши (до ренейминга — `dsh.taskBoard.sdv.*`); `dsh-tasks-flow.parse-model` — наш, но с другим разделителем (исторически так сложилось; раньше `dsh-task-board-sdv.parse-model`); `dsh-web-ui-telemetry-*` — семейные общие.

Ключ апстримной доски `dsh.taskBoard.v1` наша доска **не читает и не пишется**: один origin — один namespace `localStorage`, и общий ключ заставлял бы две доски перезаписывать списки задач и импортировать карточки друг друга (исходный симптом «задачи добавились не в оригинальный плагин, а в наш»). Актуальное состояние ключей: Agent Note `.agents/notes/implemented/architecture/2026-12-07-tasks-flow-identity.md` и `docs/parallel-install-runbook.md:144`.

Правила работы с хранилищем: все чтения/записи обёрнуты в `try/catch` — «сбой хранилища (квота, приватный режим) теряет только предпочтение» (`src/client/board/card-view.ts:215-219`, `src/client/board/source-group.ts:86`, `src/client/board/parse-model-pref.ts:22-26`).

Не в localStorage, но в памяти браузера:
- Флаг apply `globalThis.__dshTaskboardSdvApplied` (`src/client/apply-guard.ts:17`).
- Стек модалок `MODAL_STACK` (модульная переменная) (`src/client/board/overlay.tsx:77`).
- Реестр общих body-мутаций на `globalThis[Symbol.for('dsh-web.body-mutation-hub')]` (`src/client/body-mutations.ts:44`).
- Кэш `Intl.DateTimeFormat` по зоне в `TaskCard` и `card-view` (`src/client/board/TaskCard.tsx:35`, `src/client/board/card-view.ts:124`).
- Кэш инвентаря зон (`src/client/schedule-zone.ts:32`).

---

## 5. Правила i18n

### 5.1 Где что лежит

| Слой | Файл | Содержимое | Ссылка |
|---|---|---|---|
| Словарь UI | `src/client/locales.ts` | `zh` (источник истины) + `en` (зеркало), 391 ключ в каждой таблице (подсчитано по исходнику) | `src/client/locales.ts:9`, `src/client/locales.ts:409` |
| Тип ключа | `src/client/locales.ts` | `TaskBoardKey = keyof typeof zh`; `en: Record<keyof typeof zh, string>` — компилятор запрещает неполное зеркало | `src/client/locales.ts:811`, `src/client/locales.ts:409` |
| Переводчик | `src/client/locales.ts` | `t(key, params?)`; при наличии runtime-переводчика (`setRuntimeTranslate`) читает активную локаль, иначе — fallback по `document.documentElement.lang` | `src/client/locales.ts:838`, `src/client/locales.ts:817`, `src/client/locales.ts:830` |
| Метаданные страницы плагина | `locale/en.json`, `locale/zh.json` | Только `meta.title` / `meta.description` для списка плагинов — **не** словарь UI | `locale/en.json:2`, `locale/zh.json:2` |
| Русский словарь | `packages/dsh-i18n/src/client/ru/task-board.ts` (399 строк) + маппинг namespace `'task-board-sdv'` | централизован в пакете dsh-i18n | `packages/dsh-i18n/src/client/ru/index.ts:45`, `packages/dsh-i18n/src/client/ru/index.ts:21` |

### 5.2 Зеркалирование en/zh

- `zh` — источник истины; `en` обязан иметь **тот же** набор ключей (типизировано как `Record<keyof typeof zh, string>`), иначе сборка не проходит.
- Placeholder'ы вида `{name}`, `{count}`, `{time}`, `{pid}`, `{detail}`, `{error}`, `{status}`, `{seconds}`, `{timeZone}`, `{revision}`, `{agent}`, `{session}`, `{depth}`, `{duration}` должны совпадать по множеству в zh/en/ru.
- Гейт: `pnpm i18n:check` → `scripts/i18n-audit.mjs`:
  - сверка множеств ключей zh↔en по namespace (`packages/../scripts/i18n-audit.mjs:456-459`);
  - сверка placeholder'ов (`scripts/i18n-audit.mjs:459`);
  - запрет CJK вне комментариев в клиентских файлах, кроме файлов-словарей `locales.ts` / `*-locales.ts` (`scripts/i18n-audit.mjs:384`);
  - покрытие ru: каждый namespace обязан иметь ru-словарь, покрывающий zh-ключи (`scripts/i18n-audit.mjs:485-494`).
- Аудируемый пакет зарегистрирован в списке: `{ pkg: 'dsh-task-board', files: [{ file: 'src/client/locales.ts', shape: 'zh-en' }] }` (`scripts/i18n-audit.mjs:62`).
- Namespace выводится из `src/client/index.ts` по первому `ctx.locale.register(...)` → `task-board-sdv` (`scripts/i18n-audit.mjs:296-306`).

### 5.3 Как добавить ключ

1. Добавить ключ в `zh` (в `src/client/locales.ts`) — он определяет `TaskBoardKey`.
2. Добавить **тот же** ключ в `en` в том же файле (типы не дадут забыть).
3. Добавить ключ в `packages/dsh-i18n/src/client/ru/task-board.ts` (российский словарь виден в GUI как `ru`).
4. Прогнать `pnpm i18n:check` (zh/en/ru parity + placeholder parity + CJK-скан).
5. Если ключ нужен только в настройках — он всё равно живёт в общей таблице; `CARD_COPY_KEYS` в `PluginSettingsCard.tsx:24` перечисляет 5 ключей, которые читает сама «обвязка» карточки (`settings.collapse`, `settings.expand`, `settings.notExposed`, `settings.readOnly`, `settings.saveFailed`) — их тоже должен держать каждый потребитель семейства.

Оговорка про ru: правило пакета dsh-i18n требует синхронизации ru при изменении zh; фактическое покрытие ru по этому форку — «не проверено» (файл `packages/dsh-i18n/src/client/ru/task-board.ts` содержит 399 строк, сопоставление ключей вручную не сверялось; авторитет — гейт `pnpm i18n:check`).

### 5.4 Переключение языка

- `ctx.locale.bind(NS)` возвращает переводчик, читающий активную локаль в момент вызова (`src/client/index.ts:186`).
- `dictionary()` — фолбэк без locale-сервиса: `lang.startsWith('zh') ? zh : en` (`src/client/locales.ts:817-821`).
- `t()` подставляет `{param}` через `replaceAll` (`src/client/locales.ts:841-844`).

---

## 6. Темизация

### 6.1 Токены

- **Цвета** — только `--dsw-*` alias-токены DSH (светлая/тёмная тема, скины): `board.module.css` (напр. `--dsw-alias-bg-base`, `--dsw-alias-label-primary/secondary/tertiary`, `--dsw-alias-border-l1..l4`, `--dsw-alias-interactive-bg-hover`, `--dsw-alias-state-business-primary`, `--dsw-alias-state-success/error/warn-primary|secondary`, `--dsw-alias-separator-primary`, `--dsw-shadow-lv1..lv3`, `--dsw-font-family`, `--dsw-specific-input-major`, `--dsw-alias-markdown-code-block`, `--dsw-alias-bg-mask-1/2`, `--dsw-alias-bg-layer-2/3`, `--dsw-alias-bg-overlay`, `--dsw-alias-label-dimmed`) — `src/client/board.module.css:28`, `src/client/board.module.css:219-223`, `src/client/board.module.css:300-307`, `src/client/settings-card.module.css:18-19`, `src/client/board-settings.module.css:36`.
- **Геометрия/движение** — собственные переменные `--dsh-tb-*` на корне доски: `--dsh-tb-control-h: 30px`, `--dsh-tb-control-radius: 8px`, `--dsh-tb-control-gap: 8px`, `--dsh-tb-icon-size: 30px`, `--dsh-tb-hit-size: 44px`, `--dsh-tb-motion-enter: 160ms`, `--dsh-tb-motion-close: 140ms`, `--dsh-tb-ease`, `--dsh-tb-rail`, `--dsh-tb-card-inset/row/gap` — `src/client/board.module.css:39-58`.
- `--dsh-tb-motion-close: 140ms` жёстко связан с `OVERLAY_EXIT_MS = 140` в `overlay.tsx` — при изменении одного нужно менять и другое (`src/client/board/overlay.tsx:24-29`).
- Кнопки: главная — тройка `--dsw-alias-button-primary-fill` / `--dsw-alias-button-primary-hover` / `--dsw-alias-label-primary-foreground` (`src/client/board.module.css:726-727`, `src/client/board.module.css:748-754`, `src/client/settings-card.module.css:755-760`). Правило пакета: `--dsw-alias-brand-primary` **нельзя** использовать как цвет заливки (совпадает с цветом текста) — в `settings-card.module.css` он используется только для акцентов/обводок (`src/client/settings-card.module.css:73`, `src/client/settings-card.module.css:308`).
- Карточка настроек имеет собственный «масштаб» на CSS-переменных: `--settings-card-radius`, `--settings-card-header-pad/gap`, `--settings-card-title-size`, `--settings-card-description-size`, `--settings-card-body-inset`, `--settings-card-motion` — переопределяются вложенным плотностным вариантом `.cardNested` (`src/client/settings-card.module.css:11-17`, `src/client/settings-card.module.css:36-40`).
- Локальные токены карточки настроек доски: `--task-board-settings-gap: 8px` (`src/client/board-settings.module.css:14`).

### 6.2 Skin-совместимость

- Скини переопределяют `--dsw-alias-*`; доска не хардкодит цветов (кроме одного места с fallback: `var(--dsw-alias-state-error-primary, #b42318)` в `settings-card.module.css:211`, `src/client/settings-card.module.css:433`).
- Контейнерные запросы: `[data-dsh-taskboard-sdv-view]` объявляет `container-name: task-board-view; container-type: inline-size` — адаптивные правила доски меряют **панель**, а не viewport (`src/client/board.module.css:18-29`, `src/client/board.module.css:2078`).
- Семантические атрибуты (контракт L2, `dsh-skins/contracts/semantic-attrs-v1.md`):
  - корень страницы: `data-dsh-plugin="task-board-sdv"` + якорь `data-dsh-taskboard-sdv-view` (`src/client/native-panel.tsx:85`);
  - корень доски: `data-dsh-taskboard-sdv-board=""` + `data-dsh-plugin="task-board-sdv"` (`src/client/board/TaskBoard.tsx:328`);
  - глиф строки панели: `data-dsh-panel-entry="task-board-sdv"` (`src/client/native-panel.tsx:52`);
  - `data-dsh-part` значения: `card`, `card-open`, `card-title`, `card-kind`, `card-time`, `card-run`, `card-session`, `card-excerpt`, `card-group`, `card-group-toggle`, `subtask-badge`, `subtask-count`, `column`, `project-filter`, `project-dialog`, `tag-filter`, `tag-chip`, `tag-manage`, `subtask-filter`, `density-toggle`, `form-section`, `ai-parse`, `subtask-inherit`, `subtasks`, `tags`, `tag-badge`, `freeze`, `handover`, `permission-gate` (см. `src/client/board/TaskCard.tsx:224`, `src/client/board/TaskBoard.tsx:266`, `src/client/board/TaskDetail.tsx:710`, `src/client/board/NewTaskModal.tsx:498`).
  - Новые значения `data-dsh-part` нельзя вводить без синхронного обновления контракта — `ExecutionLog` явно отказывается добавлять свои (`src/client/board/ExecutionLog.tsx:12-13`).
- Файлы `settings-card.module.css`, `PluginSettingsCard.tsx`, `settings-form.ts`, `settings-entry-form.ts`, `plugin-card-seat.ts`, `SegmentGroup.tsx`, `RangeBubble.tsx`, `body-mutations.ts`, `telemetry.ts`, `main-session.ts` — **сгенерированы** `scripts/sync-shared.mjs` из `shared/client/...`; правки вносятся в исходник `shared/` и регенерируются (заголовок-маркер в первой строке каждого файла).

---

## 7. Точки риска для будущих изменений UI

1. **Двойной apply.** Слот apply глобален (`globalThis.__dshTaskboardSdvApplied`); любая новая точка входа клиента обязана проходить через `claimTaskboardApply()`, иначе появятся две строки боковой панели (`src/client/apply-guard.ts:6-13`, `src/client/index.ts:167`).
2. **Locale namespace — глобальная регистрация.** `ctx.locale.register('task-board-sdv', …)` отвергает дубликат; форк не должен переиспользовать namespace апстрима `task-board` (`src/client/index.ts:53-58`, `src/client/index.ts:176`).
3. **Синхронность двух мест карточки настроек.** `installPluginCard` может переносить карточку между `web-ui.plugin.item` и `plugins.bundle.config` на каждом `slots/changed`; изменение логики выбора места без учёта порядка apply ломает «семейную» группу (`src/client/plugin-card-seat.ts:17-35`).
4. **Привязка формы настроек к id профиля.** Fallback `createServedEntryForm` угадывает `web-ui-task-board` → `ui-task-board-sdv` → `task-board-sdv` и перепривязывается по зеркалу `describe()`; изменение id строки в `cordis.patch.yml`/агрегате без обновления `TASK_BOARD_ENTRY_IDS` приведёт к «форма недоступна» или к записи не туда (`src/client/index.ts:69-77`, `src/client/settings-entry-form.ts:87-97`).
5. **SSE — единственный источник сигнала, но он непроверяем из браузера.** Список «пяти точек перечитывания» — контракт; добавление/удаление любой из них ломает «idle board does not poll» либо оставляет карточку навсегда «в работе» (`src/client/host-api.ts:390-407`, `src/client/pending-verify.ts:6-16`).
6. **Маркер импорта одноразовый.** `dsh.tasksFlow.v2.hostImported` хранит ledgerId; смена ledger'а (или его обнуление) без пересоздания маркера приведёт к повторному импорту legacy-документа или к его вечной потере (`src/client/host-api.ts:28-37`, `src/client/host-api.ts:234`).
7. **Таймауты transport'а — часть UX-текста.** `REQUEST_TIMEOUT_MS`/`UPLOAD_TIMEOUT_MS` попадают в сообщение пользователя («后台 N 秒内没有响应»), поэтому изменение константы меняет формулировку в локалях (`src/client/host-api.ts:37-39`, `src/client/host-api.ts:275`, `src/client/host-api.ts:371`).
8. **Копипаст `Intl`-форматтеров.** Кэш форматтеров по зоне живёт в трёх местах (`TaskCard`, `card-view`, `schedule-zone`); рассогласование даст «дату в зоне браузера рядом с подсказкой в зоне Host'а» (`src/client/board/TaskCard.tsx:35-48`, `src/client/board/card-view.ts:124-140`).
9. **`usePresence` + `useDialog` — один контракт.** Модалки вложены (деталь → подтверждение/правка/дубликат → подмодалка); стек `MODAL_STACK` модульный, добавление нового слоя без регистрации в `useDialog` закроет оба слоя одним Escape (`src/client/board/overlay.tsx:73-82`).
10. **`OVERLAY_EXIT_MS` ↔ `--dsh-tb-motion-close`.** Две константы в разных файлах должны совпадать (140 мс), иначе поверхность исчезнет до конца анимации или зависнет (`src/client/board/overlay.tsx:29`, `src/client/board.module.css:45`).
11. **Локальные ключи хранилища — публичный контракт.** Переименование `dsh.tasksFlow.*` без миграции теряет пользовательские предпочтения (плотность, свёрнутость групп); формат значений (`JSON`-массив статусов, `Record<string, boolean>`) проверяется на входе, битые значения деградируют к дефолту (`src/client/board/card-view.ts:196-206`, `src/client/board/source-group.ts:66-79`).
12. **Ключи `dsh.tasksFlow.*` vs `dsh-tasks-flow.*`.** В пакете сосуществуют оба префикса (точка/дефис). Новые ключи следует брать из уже используемого в своём модуле префикса, иначе «одна доска, два пространства имён» (`src/client/host-api.ts:35`, `src/client/board/parse-model-pref.ts:7`).
13. **Сгенерированные shared-файлы.** 10 файлов в `src/client/` помечены как копии `sync-shared.mjs` — правка в них теряется при следующей синхронизации (`src/client/PluginSettingsCard.tsx:1`, `src/client/settings-form.ts:1`, `src/client/settings-entry-form.ts:1`, `src/client/plugin-card-seat.ts:1`, `src/client/SegmentGroup.tsx:1`, `src/client/RangeBubble.tsx:1`, `src/client/body-mutations.ts:1`, `src/client/telemetry.ts:1`, `src/client/main-session.ts:1`, `src/client/settings-card.module.css:1`).
14. **Слоты провайдеров.** Четыре места (`detail.section`, `card.decoration`, `compose.section`, `settings.section`) объявлены в двух местах кода — в `native-panel.tsx:130-134` (children панели) и в `index.ts:115-124` (объявления типов) + `index.ts:211` (children карточки настроек). Расхождение этих списков тихо ломает рендер расширений (`src/client/index.ts:108-125`).
15. **Провайдерские ошибки изолированы границей** `TaskBoardSeatBoundary`; удаление/обход этой границы превратит ошибку провайдера в падение поверхности доски (`src/client/seats.tsx:62-76`).
16. **Правило «UI не пишет неподтверждённое состояние».** Все мутации идут через контроллер → Host → подтверждённый снапшот; добавление оптимистичных локальных обновлений нарушит инвариант (`src/client/board/EditTaskModal.tsx:40-44`, `src/client/board/NewTaskModal.tsx:66-81`).
17. **`data-dsh-part` — закрытый перечень.** Новые значения требуют синхронного обновления контракта в `dsh-skins` (репозиторий скинов), иначе скин-совместимость частично теряется (`src/client/board/ExecutionLog.tsx:12-13`).
18. **Запрет на emoji в UI-строках.** Гейт `pnpm emoji:check` + `pnpm i18n:check` (CJK вне комментариев) касается любых новых строк в `src/client/` (`scripts/i18n-audit.mjs:462-471`).
19. **Телеметрия выключается при `navigator.webdriver`** — автотесты и CDP-прогоны не создают heartbeat (`src/client/telemetry.ts:126`).
20. **Плагин-страница метаданных.** `locale/en.json` и `locale/zh.json` должны оставаться попарно в `exports` и в `files` — лишний/пропущенный файл ломает метаданные целиком (`dsh-web/packages/dsh-task-board/package.json` — секции `exports` и `files`; правило пакета — `packages/AGENTS.md`, раздел «Двойная дисциплина»/«插件页展示元数据»).

---

## Приложение: быстрый указатель файлов клиентского слоя

| Файл | Строк | Роль |
|---|---|---|
| `src/client/index.ts` | 528 | apply, монтирование, слоты, привязка настроек |
| `src/client/host-api.ts` | 413 | HTTP-транспорт к `/api/task-board-sdv`, классификация ошибок |
| `src/client/locales.ts` | 847 | словари zh/en, `t()` |
| `src/client/TaskBoardSettingsCard.tsx` | 654 | карточка настроек доски |
| `src/client/PluginSettingsCard.tsx` | 838 | общая обвязка карточки (сгенерирован) |
| `src/client/settings-form.ts` | 529 | модель формы (сгенерирован) |
| `src/client/plugin-card-seat.ts` | 205 | выбор места карточки (сгенерирован) |
| `src/client/settings-entry-form.ts` | 141 | привязка формы к id профиля (сгенерирован) |
| `src/client/board/TaskDetail.tsx` | 1172 | деталь карточки |
| `src/client/board/TaskBoard.tsx` | 595 | доска |
| `src/client/board/NewTaskModal.tsx` | 871 | форма создания |
| `src/client/board/TaskCard.tsx` | 332 | карточка |
| `src/client/board/TagManagerModal.tsx` | 384 | менеджер меток |
| `src/client/board/AttachmentField.tsx` | 388 | вложения |
| `src/client/board/TaskForm.tsx` | 290 | общие куски форм |
| `src/client/board/model-options.ts` | 208 | модели и уровни мышления |
| `src/client/board/overlay.tsx` | 189 | presence/dialog |
| `src/client/board.module.css` | 2739 | стили доски |
| `src/client/settings-card.module.css` | 821 | стили карточки настроек (сгенерирован) |

_Размеры файлов указаны по состоянию рабочей копии на момент исследования._
