# Карточка 113 — вердикт ревью применяется в конце сессии ревьюера

Исходный код плагина `tasks-flow` в этом репозитории **не хранится**: каталог `tasks-flow/`
(и вложенный клон `tasks-flow/tasks-flow-web/`) исключён из индекса этого репозитория
(`.gitignore`, строка `tasks-flow/`). Поэтому изменения этой карточки зафиксированы
в отдельном репозитории плагина, а этот файл — указатель на них.

- Репозиторий: `D:\AI\DSH_Plugins\tasks-flow\tasks-flow-web`
- Ветка: `tasks-flow/card-f850dc2c`
- Коммит: `26dea88c9` — «fix(tasks-flow): apply the review verdict when the reviewer session ends»

Что сделано (подробный контракт — `D:\AI\DSH_Plugins\tasks-flow\docs\features\auto-review.md`,
Agent Note — `tasks-flow-web/.agents/notes/implemented/bug-fix/2026-12-10-task-board-review-verdict-applied-at-session-end.md`):

- вызов `tasks_flow_review` теперь только **записывает** вердикт: на карточке появляется
  статус `recorded` с полем `decision`, а применяет его доска в `pollReviews`, когда сессия
  ревьюера действительно закончилась (`verdictAtSessionEnd` в `src/core/review-verdict.ts`);
- каталог карточки живёт, пока жив ревьюер: слияние и удаление worktree происходят в конце
  сессии, а не из-под читающего её сеанса, — прежний вызов инструмента вырывал землю из-под
  ревьюера и обрывал его ответ;
- запись о сессии (`this.reviews`) держится до её конца, поэтому падение ревьюера видно доске:
  сессия, кончившаяся ошибкой без вердикта, — состояние `crashed` с меткой «сессия ревью упала»;
  карточка остаётся в `review` человеку, а единственное автоисправление на провал доски
  не тратится; вердикт, успевший прозвучать до падения, применяется с пометкой о нём;
- говорить может только та сессия, которую доска открыла как ревьюера, и один раз за раунд:
  между раундами и за вторым вердиктом следует отказ `review-refused` (раньше рабочий сеанс
  карточки мог одобрить сам себя);
- `humanPhaseOf` читает `reviewIsConcluded`, поэтому записанный, но ещё не применённый вердикт
  не рисует кнопку «Одобрить»: карточка остаётся делом доски, а не человека;
- молчание остаётся отказом с одним автоисправлением, два раунда и правило «второе отклонение —
  человеку» переживают перенос без изменений;
- ловящие кейсы — новый `tasks-flow-web/packages/dsh-tasks-flow/tests/workflow-auto-review.spec.ts`
  (8 кейсов на реальном git-репозитории, время приложено к концу сессии) и дополненные
  `auto-review.spec.ts`, `workflow-harness-auto-review.spec.ts`, `run-results-survival.spec.ts`;
- обновлены инструкции проекта: `tasks-flow/AGENTS.md`, `docs/features/auto-review.md`,
  `docs/features/card-phase-interface.md`, `docs/features/test-review-gates.md`,
  `docs/features/branch-isolation.md`, `docs/features/agent-tool-surface.md` — эти файлы
  в индексе ни одного из двух репозиториев не состоят (каталог `tasks-flow/` игнорируется);
- гейты зелёные: typecheck, весь пакет тестов `dsh-tasks-flow` (195 файлов, 2245 тестов),
  `test:standards`, `docs:check`, `i18n:check`, `emoji:check`. Изменения host-половины
  требуют перезапуска сервиса DSH, клиентская часть (метки) — обновления страницы.
