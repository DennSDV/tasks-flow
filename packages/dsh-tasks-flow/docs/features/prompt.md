# Промпт прогона: состав, граф, язык, контекст запуска

Пути относительны к `packages/dsh-tasks-flow/`.

## Состав промпта прогона

- Сборщик один — `promptText` (`src/host-runner.ts`). Тело = `task.prompt`, пустой → `task.title`; `description` в промпт не попадает — поля карточки модель читает через `tasks_flow_get` ([model-surface](model-surface.md)).
- Карточка открывает промпт, секции доски идут одним блоком под `RUN_INSTRUCTION_BLOCK_HEADER` (#255); сэндвич «инструкция—задача—инструкция» запрещён, тело не повторяется; без секций промпт побайтово равен телу, заголовок не печатается.
- Порядок слотов фиксирован, меняется только присутствие: изоляция → преамбула шлюза → `Tag hints:` ([tag-inheritance](tag-inheritance.md)) → `Skills for this run:` ([card-defaults](card-defaults.md)) → артефакты ([run-artifacts](run-artifacts.md)) → вложения → handover-ссылки → расписание и диспетчеризация ([execution](execution.md)) → переделка → контекст запуска → обязанность отчёта ([reports](reports.md)).
- «task board» звучит ровно один раз — в заголовке блока; формулировки секций сжаты; подстроки `` `skill` tool `` и `BEFORE you act` на месте; escape-маркеры PROVENANCE / REWORK неизменны.
- `TaskRecord.expectedResult` секцией НЕ является (#305) — поле читается в рендере карточки; пины — `tests/expected-result.spec.ts`, `tests/prompt-composition.spec.ts` (пины секций — в своих спеках).
- Операторские `cardLaunchInstruction`/`workReportInstruction` вставляются как есть, с токенами.

## Минимальные продолжения (вне блока)

- (a) Ответ на открытый вопрос (любой дорожкой): только изоляция, шлюз, артефакты, блок вопроса ([open-questions](open-questions.md)); карточка не пересказывается, чужой сессии — id карточки и приказ читать `tasks_flow_get` (#257); заголовка нет.
- (b) Возврат переделки в диалоге карточки: комментарий оператора + обязанность отчёта.
- (c) Доработка красного теста (origin `test`) в диалоге: только секция переделки + обязанность отчёта (#312); со свежей сессией — полный промпт.
- (d) Тело замороженной карточки оборачивается декларацией PROVENANCE и стоит первым, секции — за ним в блоке.
- (e) Доработка, заказанная ревьюером (origin `review` или origin не записан — значит, заказал ревьюер), в диалоге карточки: только секция переделки с комментариями ревьюера + обязанность отчёта (#316); текст первого шага не повторяется, блока доски нет. Тот же маршрут у `tasks.rework` расширения. Со свежей сессией — полный промпт. Остальные origin (`report`, `reformat`, `evidence`, `operator`, `return`, `test`) — как раньше.

## Графовые указания — только запускам доски

- Источник — `src/core/graphify-guidance.ts`; секция `plugin:tasks-flow:graphify-guidance`, порядок 251 (следом за policy graphify, 250); регистрируется один раз (`src/index.ts`), не перерегистрируется — текст зависит от сессии, не от конфигурации.
- Политика `dsh-graphify` глобальна, каждой сессии; расширенные указания доски (блоки `### Mandatory…` и `### Freshness and Cost`) — только её запускам; формулировка посимвольно прежняя, checksum — `tests/graphify-guidance-scope.spec.ts`.
- Сессия доски — открытая/продолжаемая доской (`onBoardSession` → `BoardSessionRegistry.mark`) либо признанная `HostTaskLedger.ownsSession`; указания переживают перезапуск Host. Обычным сессиям граф не даётся — пустая секция в системное сообщение не входит; сборка без сессии пуста.
- Отзыв, когда не виден ни один из `query_graph`, `get_node`, `get_neighbors`, `shortest_path`; нечитаемый реестр — не доказательство отсутствия, указания остаются. Формулировка не настраивается оператором — часть контракта, закреплена тестом.

## Язык текстов, видимых модели

- Правило: видимые модели формулировки host-половины английские, одна на секцию. Покрытие по коду: промпт прогона; шаблон контекста запуска; ревью-бриф (`src/core/review-verdict.ts`, [review](review.md)); брифы тестовых карточек — доктор и bootstrap (`src/core/test-doctor.ts`, `src/core/test-infra-brief.ts`); тексты эскалационной карточки (`src/core/use-cases/task-escalation.ts`); описания `tasks_flow_*` (`src/host/agent-tools.ts`, `src/tool-surface.ts`); `TASKS_FLOW_GUIDANCE` (`src/index.ts:105`); персона диспетчера (`src/dispatcher-preset.ts`); отметка унаследованного вердикта (`src/host-ledger.ts`).
- Остаток кириллицы (grep по `src/*.ts`, как есть): два русских заголовка host-созданных карточек — «Тест-доктор: тест базовой ветки не проходит (…)» (`src/core/test-doctor.ts:255`), «Поднять тест-инфраструктуру проекта …» (`src/core/test-infra-brief.ts:66`) — операторская метка, но как данные карточки доходит до модели (`%CARD_TITLE%`, связанные, рендер `tasks_flow_get`); прочий текст брифов английский. Иных кириллических строк в `src/` нет, кроме комментариев и ключевых слов клиентской подсветки (`src/client/board/session-highlight.ts`) — вне правила.
- CJK-триггеры из объявления удалены, триггеры английские; CJK в `src/` только в regex ввода (`src/core/issue-form.ts`) — формат ввода, не текст модели.
- Вне правила: UI-тексты оператора (locale, `en`), ошибки host для пользователя, заголовки абзацев замороженного блока, ошибки разбора.

## Контекст запуска карточки

- Источник — `src/core/launch-context.ts`, общая реализация host/client; синонимы в другом месте запрещены.
- `collectCardLaunchContext` собирает: карточку; её фичу — ближайший предок Feature (`featureCardOf`, `src/core/task-type.ts`; у отдельной Bug и у самой фичи нет — строка опускается); подкарточки; связанные из `relatedTaskIds` (несуществующие пропускаются, фича не входит). Ставится в закрытие блока только при `PromptContext.cardContext`.
- Триггер (`isCardLaunchTrigger`): `undefined`, `manual`, `rerun` — да; `schedule`, `tool` — нет; `rework` — нет (`action.kind !== 'rework'`, `src/host-ledger.ts:2121`): он уже в диалоге карточки. Сбор — при открытии исполнения (`apply` → `startRun`); удалённая карточка контекста не несёт; `OpenedRun.cardContext` → `launch()` → `PromptContext`.
- Токены: `%CARD_ID%`, `%CARD_TITLE%`, `%FEATURE_CARD_ID%`, `%FEATURE_CARD_TITLE%`, `%LINKED_CARDS%`; старые распознаются, но пусты — `%PARENT_CARD_ID%`, `%PARENT_CARD_TITLE%`, `%RELATED_CARDS%` (старая инструкция теряет строку); строки про related cards удаляются целиком. Скобки не фигурные — locale съедает `{name}`; нет факта — нет строки; заголовок — данные, не шаблон.
- Карточный текст проходит `escapeProvenanceDelimiter` (`src/core/provenance.ts`) — маркеры не подделываются. Секция требует прочитать карточку `tasks_flow_get` до работы: текст задачи — лишь часть карточки.
- Шаблон операторский: `cardLaunchInstruction` volatile, читается вживую, доходит до запусков после правки; пустой текст = `DEFAULT_CARD_LAUNCH_INSTRUCTION` (unset, не пустая строка); поле настроек предзаполнено текущей.

## История и обоснование

Notes: `.agents/notes/implemented/` — feature/2026-12-13-task-board-run-prompt-single-block (#255, #305) · feature/2026-12-08-task-board-work-report-prompt · feature/2026-12-07-task-board-card-launch-context · feature/2026-12-09-task-board-launch-context-feature-id · bug-fix/2026-12-17-extended-graphify-guidance-reaches-the-board-runs-only · bug-fix/2026-12-13-question-answer-runs-carry-only-the-answer · bug-fix/2026-12-17-test-rework-prompt-carries-only-the-test-report · bug-fix/2026-12-18-reviewer-rework-prompt-carries-only-the-review-comments (#316) · feature/2026-08-24-handover-confirmation-gate · feature/2026-12-08-task-board-english-model-prompts · simplification/2026-12-11-chinese-language-removed-single-language-contract
