# Карточка 133 — ручной гейт ревью держит изолированную карточку в колонке «Ревью»

Исходный код плагина `tasks-flow` в этом репозитории **не хранится**: каталог `tasks-flow/`
(и вложенный клон `tasks-flow/tasks-flow-web/`) исключён из индекса этого репозитория
(`.gitignore`, строка `tasks-flow/`). Поэтому изменения этой карточки зафиксированы
в отдельном репозитории плагина, а этот файл — указатель на них.

- Репозиторий: `D:\AI\DSH_Plugins\tasks-flow\tasks-flow-web`
- Ветка: `tasks-flow/card-f850dc2c`
- Коммит: `65714de27` — «fix(tasks-flow): hold the merge of an isolated card until the manual review is confirmed»

Что сделано (подробный контракт — в `D:\AI\DSH_Plugins\tasks-flow\docs\features\test-review-gates.md`
и `branch-isolation.md`, Agent Note — `tasks-flow-web/.agents/notes/implemented/feature/2026-12-10-task-board-phased-card-workflow.md`):

- дефект: карточка с изоляцией и ручным гейтом ревью сливалась в базовую ветку сразу после
  успешного прогона, а колонка, выводимая из фазы по правилу «слияние прошло → тест или готово»,
  уводила её в «Готово» — ручного этапа ревью не было вовсе, человек не видел ни колонки
  «Ревью», ни кнопки «Одобрить»;
- причина: `settleIsolation` откладывал слияние только когда карточка должна авторевью
  (`reviewOwed` требовал `needReviewMode === 'auto'`), а ручной гейт этого условия не выполнял;
- исправление: слияние откладывается теперь для любой карточки, которой нужно ревью, — ревью судит
  ветку карточки, и работа не должна попасть в базовую ветку до одобрения. Режим гейта говорит,
  кто ведёт этап, а не держит ли он слияние;
- автоматический путь не изменился: вердикт ревьюера по-прежнему применяется в конце его сессии,
  и слияние происходит тогда же; ручной путь отпускает ветку, когда человек подтверждает фазу
  (`applyPhaseApproval` → `mergeApprovedByOperator`), причём слияние идёт **до** того, как карточка
  считается одобренной;
- `reviewOwed` теперь отвечает « owed ли карточка ревью», а отдельный `automaticReviewOwed` —
  «ведёт ли ревью доска»; сообщение отложенного слияния («waits for the review of the work») больше
  не говорит только про вердикт ревьюера;
- покрытие: `tasks-flow-web/packages/dsh-tasks-flow/tests/workflow-phase-order.spec.ts` — кейс
  `operator sees an isolated card with a manual review gate wait in the review column` больше не
  называет дефект в ожидании и проверяет, что карточка стоит в `review`, а слияние осталось
  `pending`; добавлен кейс `operator sees the merge of an isolated card happen after the manual review
  is confirmed` — после подтверждения человека слияние проходит (`merged`) и карточка закрывается;
- документы: `docs/features/test-review-gates.md`, `docs/features/branch-isolation.md`, корневой
  `AGENTS.md` (таблица фаз) и owning Agent Note приведены в соответствие с новым поведением.

Гейты: `pnpm --filter @local/dsh-tasks-flow test` — зелёный (200 файлов, 2383 теста пройдено,
1 пропущен); `pnpm --filter @local/dsh-tasks-flow typecheck` — зелёный; `pnpm test:standards` — зелёный.
Изменение — только host-половина плагина: новое поведение дойдёт до запущенного сервиса DSH после
перезапуска сервиса.
