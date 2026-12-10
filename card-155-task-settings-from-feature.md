# Карточка 155 — настройки таска берутся из Execution Settings фичи

Исходный код плагина `tasks-flow` в этом репозитории **не хранится**: каталог `tasks-flow/`
(и вложенный клон `tasks-flow/tasks-flow-web/`) исключён из индекса (`.gitignore`, строка `tasks-flow/`).
Поэтому изменение сделано отдельно и плагин указывает на нижеследующий коммит и отдельную ветку.

- Репозиторий: `D:\AI\DSH_Plugins\tasks-flow\tasks-flow-web`
- Ветка: `tasks-flow/card-f850dc2c`
- Коммит: `c98caf502` — «feat(tasks-flow): take the settings of a task from the settings of its feature»

Что сделано (подробный контракт — `D:\AI\DSH_Plugins\tasks-flow\docs\features\feature-task-defaults.md`):

- новое место истины: `src/core/feature-defaults.ts` — `featureTaskSettings(feature)` читает настройки
  запуска фичи и отдаёт их как значения по умолчанию для её задач (рабочая область, пресет, модель,
  уровень размышления, требование отчёта, гейты тестирования и ревью с их режимами, продолжение
  сессии, режим изоляции);
- Host применяет их в пути создания: `src/core/use-cases/task-create.ts` — `applyCreateTask` берёт
  настройку из фичи, когда вызывающий её не задал; порядок один и общий: явный выбор вызывающего >
  заявленное фичей > обычный способ новой карточки, поэтому настройка, о которой фича молчит,
  сохраняет обычный способ;
- диалог новой карточки открывается на тех же значениях: `src/client/board/NewTaskModal.tsx` —
  галочка отчёта и «продолжить сессию» показывают состояние фичи, а снятая галочка отправляется
  явно (`false`), чтобы фича не вернула своё значение обратно;
- привязка (permission) НЕ копируется: карточка, несущая привязку, несёт и человеческое
  подтверждение, а запуск разрешает привязку по цепочке предков (`src/core/subtask.ts`,
  `effectiveTaskPermission`) — поэтому задача фичи остаётся непривязанной, и дефолт окружения не
  подставляется вместо привязки фичи; расписание тоже не копируется: план говорит, КОГДА карточка
  идёт, а не КАК;
- реестр: `src/core/tasks.ts` — `NewTaskInput` получил поля гейтов (`needTest`/`needTestMode`/
  `needReview`/`needReviewMode`), и карточка хранит их только тогда, когда они заданы;
- тесты: `tests/feature-task-defaults.spec.ts` (4 кейса Host) и `tests/feature-task-defaults-ui.spec.tsx`
  (2 кейса диалога) — новые; `tests/card-defaults-create.spec.ts`, `tests/card-defaults-prefill.spec.tsx`,
  `tests/card-defaults-agent-tool.spec.ts` — ожидания поправлены: дочерняя карточка привязку не несёт;
- документация: `docs/features/feature-task-defaults.md` (новый документ), ссылки из
  `docs/features/card-defaults.md` и `docs/features/card-detail-defaults.md`, строка 18 корневого
  `AGENTS.md` приведена в соответствие.

Гейты: полный набор тестов пакета на коммите — 2523 теста, 0 провалов; `tsc --noEmit` — чисто;
`pnpm test:standards` — падает на чужих файлах (`tests/turn-verdict.spec.ts`), новых нарушений нет;
`pnpm i18n:check` — зелёный; `pnpm docs:check` — зелёный.

Изменение host-половины: новое поведение вступит в силу после перезапуска сервиса DSH.
