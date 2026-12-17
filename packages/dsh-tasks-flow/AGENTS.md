# AGENTS.md — dsh-tasks-flow

Пути относительны к `packages/dsh-tasks-flow/`. Файл — карта возможностей: полный контракт каждой лежит в `docs/features/`, читать его нужно только при работе над этой темой.

## Где живут эти правила

- Правила плагина лежат в этом репозитории: он и есть рабочая область карточек, DSH читает инструкции агента из неё — корневой `AGENTS.md` клона (правила dsh-web) и этот файл.
- Запрет «клонировать репозиторий в корень проекта» не действует: репозиторий проекта один, правила пакета лежат здесь, а не в корне клона.

## Реестр Host, выполнение и планирование

- Реестр `ledger-v2.json`, schema v21: [host-registry](docs/features/host-registry.md)
- `expectedResult` — критерий оценки: [expected-result](docs/features/expected-result.md)
- Импорт `dsh.tasksFlow.v1` однократный: [browser-import](docs/features/browser-import.md)
- Запуск и cron через `HostExecutionRunner` (fail closed): [execution-runner](docs/features/execution-runner.md)
- Планировщик: IANA-зона, `cron`/`once`, бюджет: [scheduling](docs/features/scheduling.md)
- Иерархия подзадач: `maxSubtaskDepth`, `runLaunchWidth`: [subtask-hierarchy](docs/features/subtask-hierarchy.md)
- Умолчания карточки `cardDefault*`: [card-defaults](docs/features/card-defaults.md)
- Умолчания фичи — умолчания задач: [feature-task-defaults](docs/features/feature-task-defaults.md)
- Модель и уровень размышления: [reasoning-effort](docs/features/reasoning-effort.md)
- Скилы карточки: kebab-case, до 8, секция в промте: [card-skills](docs/features/card-skills.md)

## Конфигурация, расходы и отображение

- Конфигурация — в документе Host, `localStorage` хранит вид: [configuration-window](docs/features/configuration-window.md)
- Дневной лимит `spendBudgetTokens`: [spend-cap](docs/features/spend-cap.md)
- Расход и время — только у Feature, итог три числа `K`/`M`/`B`: [feature-spend](docs/features/feature-spend.md)
- Зеркалирование: пять точек, SSE несёт `revision`/`scheduler`/`power`: [browser-mirroring](docs/features/browser-mirroring.md)
- Наследование меток (`all`/`prompt`/`none`): [tag-inheritance](docs/features/tag-inheritance.md)
- Раздел по проектам: `dsh.tasksFlow.selectedProjects.v1`: [project-multi-select](docs/features/project-multi-select.md)

## Результаты работы и отчёты

- `runResults` пишет только `tasks_flow_report`: [run-results](docs/features/run-results.md)
- Раздел отчёта в Prompt требует доказательств: [work-report-prompt](docs/features/work-report-prompt.md)
- `reportResults`: без отчёта провал (`report-missing`): [report-request](docs/features/report-request.md)
- Гейты: `testMode`/`testAutoFix`, `needReview`/`reviewLevel`: [test-review-gates](docs/features/test-review-gates.md)
- Авторевью: уровень, шаг 0, вердикт в конце сессии: [auto-review](docs/features/auto-review.md)
- Автотест карточки: [auto-verification](docs/features/auto-verification.md)
- Тест-инфраструктура (паспорт, bootstrap, доктор, настройка): [test-infrastructure](docs/features/test-infrastructure.md)
- Тесты воркфлоу: `tests/workflow-*.spec.ts`: [workflow-test-suite](docs/features/workflow-test-suite.md)
- Интерфейс фазы: метки и кнопки фазовых решений: [card-phase-interface](docs/features/card-phase-interface.md)

## Пофазный воркфлоу карточки

- Цикл: ветка → работа → ревью → синхронизация → тест → слияние → `done`; `research`/`experiment` после автопрохода ждут подтверждения прочтения оператором в `review`: [branch-isolation](docs/features/branch-isolation.md)
- Артефакты прогона: `.dsh-tasks-flow/artifacts/<cardId>`, одноразовый каталог: [run-artifacts](docs/features/run-artifacts.md)

## Структура доски

- Тип (`feature`/`task`/`bug`/`research`/`experiment`), плашка вида одна на все пять: [card-types](docs/features/card-types.md)
- Проект у карточки появляется только при создании: один выбранный подставляется, от контейнера наследуется, без проекта создание блокировано: [project-multi-select](docs/features/project-multi-select.md), миграция безпроектных — [host-registry](docs/features/host-registry.md)
- Номер (`number`) неизменяем: [card-numbering](docs/features/card-numbering.md)
- Подсказка описания таска: [task-hint](docs/features/task-hint.md)
- Окно текущей сессии на плашке: [session-hint](docs/features/session-hint.md)
- Связи `relatedTaskIds` дают контекст: [related-cards](docs/features/related-cards.md)
- Приоритет (`priority`), `todo` по убыванию: [card-priority](docs/features/card-priority.md)
- Списки задач фичи: In Progress → Done, Backlog в хвосте; планирующие колонки — только корневые: [subtask-hierarchy](docs/features/subtask-hierarchy.md)
- Порядок карточек — порядок массива: [card-order](docs/features/card-order.md)
- Колонка Done — история, зелёная точка непрочитанной: [settled-column](docs/features/settled-column.md)
- Колонок шесть, `failed` нет: [host-registry](docs/features/host-registry.md)
- Изоляция: `isolationMode`, `branchIsolationBaseBranch`: [branch-isolation](docs/features/branch-isolation.md)
- Вложения: хранилище доски, метаданные проверяет Host: [attachments](docs/features/attachments.md)
- Делегирование через пресет `tasks-flow-dispatcher`: [dispatcher-delegation](docs/features/dispatcher-delegation.md)
- Контекст запуска — `src/core/launch-context.ts`: [launch-context](docs/features/launch-context.md)
- Создание дефекта: «+ Bug» и «ReFix»: [create-bug](docs/features/create-bug.md)
- AI-разбор вставленного текста: редактируемый отчёт «Добавить в поля», контекст вида: [ai-parse](docs/features/ai-parse.md)
- Повторный запуск: «Run Again», «Run with new Prompt»: [run-again-modes](docs/features/run-again-modes.md)
- Правая колонка окна, блок умолчаний и сворачивание настроек по колонке: [card-detail-defaults](docs/features/card-detail-defaults.md)
- Раскрытие текстовых полей карточки: фокус и выдержка курсора, до 15 строк: [field-expansion](docs/features/field-expansion.md)

## Поверхность для модели

- Промпт прогона: задача, блок доски за ней: [run-prompt-composition](docs/features/run-prompt-composition.md)
- Графовые указания достаются только запускам с доски: [graphify-guidance-scope](docs/features/graphify-guidance-scope.md)
- Промпты host-половины на английском: [model-prompt-language](docs/features/model-prompt-language.md)
- Десять инструментов `tasks_flow_*`, `tasks_flow_verify` нет: [agent-tool-surface](docs/features/agent-tool-surface.md)
- Контракт расширений: четыре подместа, очистка учётных данных: [extension-contract](docs/features/extension-contract.md)

## Инфраструктура

- Защита питания `preventIdleSleep`: [power-protection](docs/features/power-protection.md)
- Свой канал телеметрии `dsh-tasks-flow`: [telemetry-channel](docs/features/telemetry-channel.md)
- Размещение файлов и тестов: [file-layout-and-tests](docs/features/file-layout-and-tests.md)
- Проверки перед коммитом: [checks](docs/features/checks.md); `build` обязателен — доска работает на собранном `lib/`, без пересборки правка не развёрнута, и отчёт прогона помечает требование перезапуска сервиса
