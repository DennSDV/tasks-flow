# AGENTS.md — dsh-tasks-flow

Пути относительны к `packages/dsh-tasks-flow/`. Файл — карта тем: полный живой контракт каждой лежит в `docs/features/`, читать его нужно только при работе над этой темой; история решений — в `.agents/notes/`.

## Где живут эти правила

- Правила плагина лежат в этом репозитории: он и есть рабочая область карточек, DSH читает инструкции агента из неё — корневой `AGENTS.md` клона (правила dsh-web) и этот файл.
- Запрет «клонировать репозиторий в корень проекта» не действует: репозиторий проекта один, правила пакета лежат здесь, а не в корне клона.

## Реестр Host, выполнение и планирование

- Реестр `ledger-v2.json` (schema v22), single-writer, шесть колонок, импорт и зеркалирование: [host-registry](docs/features/host-registry.md)
- Запуск (fail closed), планировщик, режимы повторного прогона, иерархия подзадач, делегирование: [execution](docs/features/execution.md)
- Умолчания карточки `cardDefault*`, умолчания фичи, скилы карточки: [card-defaults](docs/features/card-defaults.md)

## Карточка: модель, вид, авторинг

- Тип, связи `relatedTaskIds`, `expectedResult`, неизменяемый номер: [card-model](docs/features/card-model.md)
- Приоритет, порядок, колонка Done, подсказки и окно сессии, правая колонка окна: [board-view](docs/features/board-view.md)
- Кнопка «+ Bug» / ReFix и AI-разбор вставленного текста: [authoring](docs/features/authoring.md)
- Вложения — отдельный security-контракт: [attachments](docs/features/attachments.md)
- Наследование меток (`all`/`prompt`/`none`): [tag-inheritance](docs/features/tag-inheritance.md)

## Результаты, вопросы, ревью, фазы

- `runResults` (единственный писатель `tasks_flow_report`) и `reportResults` (`report-missing`): [reports](docs/features/reports.md)
- Файлы результата (`resultFiles`): список файлов прогона с фактами о них, приём и нормализация: [result-files](docs/features/result-files.md)
- Открытые вопросы: нумерация, дедуп, интерфейс, эскалация — отдельный контракт, связан с reports: [open-questions](docs/features/open-questions.md)
- Гейты `testMode`/`needReview`/`reviewLevel`, авторевью и шаг 0: [review](docs/features/review.md)
- Пофазный цикл (ветка → работа → ревью → синхронизация → тест → слияние), метки и кнопки фаз, изоляция: [workflow](docs/features/workflow.md)
- Артефакты прогона: `.dsh-tasks-flow/artifacts/<cardId>`, одноразовый каталог: [run-artifacts](docs/features/run-artifacts.md)

## Тестирование и разработка пакета

- Автотест карточки, тест-инфраструктура проекта (паспорт, bootstrap, doctor): [project-testing](docs/features/project-testing.md)
- Размещение файлов, проверки перед коммитом (`build` обязателен), стенд `tests/workflow-*.spec.ts`; матрица дефект→тест — в [docs/testing.md](docs/testing.md): [contributing](docs/features/contributing.md)

## Поверхность для модели и конфигурация

- Промпт прогона (board-блок одним блоком), графовые указания, язык промптов, контекст запуска: [prompt](docs/features/prompt.md)
- Инструменты `tasks_flow_*`, контракт расширений: [model-surface](docs/features/model-surface.md)
- Конфигурация — документ Host; выбор проектов и вид — `localStorage`: [view-state](docs/features/view-state.md)
- Суточный лимит токенов и сводки расхода карточек: [spend](docs/features/spend.md)
- Защита питания и собственный канал телеметрии: [platform](docs/features/platform.md)
