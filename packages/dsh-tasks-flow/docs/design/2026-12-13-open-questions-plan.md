# Открытые вопросы: номера, комментарии, объяснение и эскалации — план реализации

> **For agentic workers:** REQUIRED SUB-SKILL: Use subagent-driven-development (recommended) or executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Сделать открытый вопрос карточки единицей triage: номер для ссылок, совещательный вид от модели, комментарии и архитектурные решения человека, объяснение без гейтов, эскалация в сессию как работа, эскалация в карточку с переносом решения, переоткрытие и история эскалаций.

**Architecture:** Host — единственный писатель реестра; все изменения через действия протокола и единые use-case. Вопросы живут на карточке (`TaskRecord.openQuestions`) и переживают сжатие истории и слияние. Новые поля вопроса (number, kind, entries) добавляются миграцией schema v19 → v20 без потерь. Прогоны продолжения по вопросу переиспользуют механизм возврата в работу, но с политикой гейтов и освобождением от report-missing.

**Tech Stack:** TypeScript, Cordis-плагин `@local/dsh-tasks-flow`, vitest (BDD), CSS Modules, locale en+ru.

**Spec:** [2026-12-13-open-questions-redesign.md](2026-12-13-open-questions-redesign.md)

## Global Constraints

- Host — единственный писатель; браузер шлёт действия и показывает подтверждённый снимок; все записи через `applyReportResult` / `applyEscalateQuestion` / use-case продолжения.
- Schema реестра v19 → v20, миграция без потерь (план называл поколение v18 → v19, но v19 уже занят уровнем ревью карточки, поэтому шаг взял следующее свободное поколение); нормализация по регламенту `normalizeOpenQuestions`; пределы текста — настройки `src/core/text-limits.ts`.
- Архивная карточка неизменна целиком; замороженное содержимое и шлюз прав действуют как прежде.
- `comment-question` (с флагом решения) и `reopen-question` — только оператор (Host-действия, не в поверхности модели); `answer-question` — модель, статус не меняет, флаг решения не ставит. Автор записи проверяется в `applyReportResult`.
- Ревьюер не закрывает вопросы; замечания ревью — вопросы `source:'review'`, вид всегда `decision`.
- Промты Host — на английском; UI-копия через locale (en — источник ключей в `src/client/locales.ts`, ru в `packages/dsh-i18n`); без emoji; тесты BDD (`pnpm test:standards`).
- Сжатие истории и `task-merge` не трогают вопросы; новые поля переживают оба пути.
- Прогоны продолжения по вопросу освобождены от `report-missing`; пишут запись истории с пометкой «продолжение по вопросу», но `latestRunResult` их пропускает; упавшая сессия тихо возвращает карточку в прежнюю колонку.
- Гейты эскалации в сессии — разовое перекрытие прогона; недоступны/скрыты, где карточка по типу/состоянию не может их иметь.
- Отметка плашки (`data-settled-questions`) — только при явном комментарии/решении оператора; служебная инструкция эскалации отметку не оставляет; сводка `questionSummaryLine` считает всю историю.
- Gates перед коммитом: `pnpm typecheck && pnpm test && pnpm test:standards && pnpm docs:check && pnpm i18n:check`.

## Review Focus

- Модель пытается вызвать `comment-question`/`reopen-question` или поставить флаг решения через `answer-question` → Host отказывает, авторство не подделывается; брифы не принимают модельную запись за решение человека.
- Оператор жмёт «Объяснить»/«Эскалировать в сессии» на карточке с активным прогоном → отказ с причиной, второй execution не открывается; на `awaiting-user` → продолжение той сессии, прогон вбирает ответ.
- Прогон объяснения на карточке с `reportResults=true` → не проваливается по `report-missing`, не становится итогом карточки; упавшая сессия объяснения → тихий возврат в прежнюю колонку, без красного бейджа.
- Эскалация в сессии с гейтами на карточке в `done` → заново изолируется и проходит цикл; на `research`/`experiment` или без изоляции переключатели гейтов недоступны.
- Чистая эскалация (служебная инструкция) и тривиальное закрытие `info` → отметки на плашке нет; явный комментарий/решение → отметка есть; сводка в детали считает все закрытые.

## File Structure

- `src/core/tasks.ts` — `CardOpenQuestion` (+number, kind, entries), `QuestionEntry`, `normalizeOpenQuestions`, счётчик номеров на карточке.
- `src/core/card-results.ts` — производные: открытые/закрытые, предикат операторской отметки.
- `src/core/task-merge.ts` — слияние вопросов с новыми полями.
- `src/core/use-cases/task-result.ts` — действия comment/answer/reopen-question, авторство.
- `src/core/use-cases/task-escalation.ts` — перенос записей в описание, опции гейтов новой карточки.
- `src/core/use-cases/task-question-continuation.ts` (новый) — подготовка продолжения по вопросу (intent, route, гейты).
- `src/core/session-reuse.ts` — выбор сессии, поднявшей вопрос.
- `src/host/agent-tools.ts` — поверхность: вид вопроса в `openQuestions`/`findings`, действие `answer-question`; comment/reopen — Host-действия.
- `src/host-ledger.ts` / `src/host-service.ts` — маршрутизация действий, `reviewBrief` с записями, политика продолжения.
- `src/host-runner.ts` — промт продолжения по вопросу, освобождение от report-missing, тихий возврат.
- `src/core/card-phase.ts` — `reportMissing`/`effectiveOutcome` для прогонов продолжения.
- `src/client/board/RunResults.tsx`, `RunResultEscalateModal.tsx`, новые диалоги — строка вопроса, действия, окно объяснения.
- `src/client/board/question-summary.ts`, `TaskCard.tsx` — сводка и отметка плашки.
- `src/client/locales.ts` + `packages/dsh-i18n` — ключи en/ru.
- Docs: `docs/features/run-results.md` (владелец), `agent-tool-surface.md`, `card-phase-interface.md`, `execution-runner.md`, `report-request.md`, `settled-column.md`, `auto-review.md`; Agent Note в `.agents/notes/implemented/feature/`.

## Interfaces (общие, фиксируются здесь)

```ts
type QuestionKind = 'decision' | 'info'
type QuestionEntryKind = 'comment' | 'decision' | 'explanation' | 'instruction' | 'escalation'
interface QuestionEntry { id: string; at: number; kind: QuestionEntryKind; author: 'operator' | 'model' | 'board'; text: string; cardId?: string; executionId?: string }
interface CardOpenQuestion { /* прежние поля */ number: number; kind: QuestionKind; entries: QuestionEntry[] }
// TaskRecord: questionNextNumber?: number (счётчик выдачи, не переиспользуется)
```

Действия `report-result`: `comment-question {questionId, text, decision?}` (оператор), `answer-question {questionId, text}` (модель), `reopen-question {questionId}` (оператор). `escalate-question` расширяется опциями гейтов новой карточки и переносит записи оператора в описание. Новое действие `question-continuation {taskId, questionId, intent:'explain'|'instruction', words, route:'reuse'|'new', review?, test?}`.

Предикат отметки: `hasOperatorMark(question) = question.entries.some(e => e.author==='operator' && (e.kind==='comment' || e.kind==='decision'))`.

---

### Task 1: Ядро и миграция

**Files:** Modify `src/core/tasks.ts`, `src/core/card-results.ts`, `src/core/task-merge.ts`; schema/migration в host-реестре; Test `tests/open-questions-model.spec.ts`, `tests/task-merge.spec.ts`. Docs: `docs/features/run-results.md` (раздел данных), Agent Note.

**Interfaces:** Produces `CardOpenQuestion` (+number, kind, entries), `QuestionEntry`, `questionNextNumber`, `hasOperatorMark`, нормализацию и слияние новых полей.

- [x] Тест: миграция v19→v20 нумерует существующие вопросы в порядке `raisedAt`, номера не переиспользуются после удаления; kind по умолчанию `decision`; entries пусты у старых.
- [x] Тест: нормализация чинит entries (автор, kind, пределы текста), слияние целой карточки сохраняет number/kind/entries и счётчик.
- [x] Реализовать поля, счётчик, нормализацию, слияние, миграцию.
- [x] `pnpm --filter @local/dsh-tasks-flow exec vitest run tests/open-questions-model.spec.ts tests/task-merge.spec.ts` → PASS.
- [x] Обновить run-results.md (данные), написать Agent Note решения. Коммит `feat(tasks-flow): open question numbers, kind and entries`.

### Task 2: Инструменты, Host-действия и эскалация

**Files:** Modify `src/core/use-cases/task-result.ts`, `src/core/use-cases/task-escalation.ts`, `src/host/agent-tools.ts`, `src/host-ledger.ts`; Test `tests/run-results.spec.ts`, `tests/task-escalation.spec.ts`, `tests/agent-tools.spec.ts`. Docs: `agent-tool-surface.md`, `run-results.md` (действия).

**Interfaces:** Consumes Task 1. Produces действия comment/answer/reopen-question с проверкой авторства, вид вопроса в `openQuestions`/`findings`, эскалацию с переносом записей и опциями гейтов.

- [x] Тест: модель не может comment-question/reopen-question/поставить флаг решения; answer-question пишет объяснение без смены статуса; операторский комментарий с флагом даёт `decision`-запись (`tests/report-result.spec.ts`, `tests/agent-tools.spec.ts`, `tests/open-question-actions.spec.ts`, `tests/card-results.spec.ts`).
- [x] Тест: `openQuestions` принимает вид (`info`/`decision`), `findings` всегда `decision`; эскалация переносит комментарий/решение в описание новой карточки и принимает опции гейтов (`tests/run-results-escalation.spec.ts`, `tests/auto-review.spec.ts`).
- [x] Реализовать действия, авторство, вид, расширение эскалации.
- [x] vitest по файлам → PASS. Обновить docs. Коммит `feat(tasks-flow): question comment/answer/reopen actions and escalation carry-over`.

### Task 3: Прогоны продолжения по вопросу

**Files:** Create `src/core/use-cases/task-question-continuation.ts`; Modify `src/core/session-reuse.ts`, `src/host-runner.ts`, `src/host-service.ts`, `src/core/card-phase.ts`; Test `tests/question-continuation.spec.ts`, `tests/workflow-question-continuation.spec.ts`. Docs: `card-phase-interface.md`, `execution-runner.md`, `report-request.md`.

**Interfaces:** Consumes Task 1, 2. Produces действие `question-continuation`, промт блока вопроса, политику гейтов, освобождение от report-missing, тихий возврат.

- [x] Тест: активный прогон → отказ; awaiting-user → продолжение той сессии; reuse выбирает сессию, поднявшую вопрос, fallback новейшую рабочую, повтор блока карточки если сессия её не держит; review-вопрос не продолжает ревьюера (`tests/question-continuation.spec.ts`, `tests/workflow-question-continuation.spec.ts`).
- [x] Тест: explain без гейтов возвращает в прежнюю колонку, не проваливается по report-missing, не становится итогом; упавшая сессия → тихий возврат; instruction с гейтами на done → ре-изоляция и цикл; гейты недоступны на research/experiment/без изоляции (`tests/question-continuation.spec.ts`, `tests/workflow-question-continuation.spec.ts`).
- [x] Реализовать use-case, промт (en), маршрутизацию, политику (`src/core/use-cases/task-question-continuation.ts`, `src/core/session-reuse.ts`, `src/host-runner.ts`, `src/host-service.ts`, `src/core/card-phase.ts`, `src/host-ledger.ts`, `src/protocol.ts`).
- [x] vitest + workflow → PASS. Обновить docs (`execution-runner`, `card-phase-interface`, `report-request`). Коммит `feat(tasks-flow): question-scoped continuation runs (explain/instruction)`.

### Task 4: Клиентский интерфейс

**Files:** Modify `src/client/board/RunResults.tsx`, `RunResultEscalateModal.tsx`; Create диалоги объяснения/эскалации в сессии/комментария, окно объяснения; Modify `src/client/locales.ts`, `packages/dsh-i18n`; Test `tests/run-results-view.spec.tsx`. Docs: `run-results.md` (UI).

**Interfaces:** Consumes Task 1–3. Produces строку вопроса (номер, плашка вида, отметка решения, история, 5 действий), диалоги, окно объяснения, переоткрытие, группировку эскалаций, недоступность гейтов.

- [ ] Тест: строка несёт номер `#карточка/вопрос` (клик открывает карточку и скроллит к вопросу), плашку вида, отметку решения; 5 действий у открытого, переоткрытие+комментарий у закрытого; диалог объяснения (поле+2 маршрута), эскалации в сессии (обязательное поле+маршрут+гейты), комментария (флаг); окно объяснения с действиями; группировка эскалаций; гейты скрыты где нельзя.
- [ ] Реализовать UI, locale en+ru.
- [ ] vitest + `pnpm i18n:check` → PASS. GUI-доказательства по dsh-web-web-qa. Обновить docs. Коммит `feat(tasks-flow): open question UI (numbers, dialogs, explanation window)`.

### Task 5: Плашка и сводка

**Files:** Modify `src/client/board/question-summary.ts`, `src/client/board/TaskCard.tsx`; Test `tests/question-summary.spec.ts`, `tests/board-view.spec.tsx`. Docs: `settled-column.md`, `run-results.md` (сводка).

**Interfaces:** Consumes Task 1 (`hasOperatorMark`). Produces отметку плашки только при операторской отметке, сводку полной истории.

- [ ] Тест: чистая эскалация (instruction) и info-закрытие без комментария → отметки нет; явный комментарий/решение → отметка есть; `questionSummaryLine` считает все закрытые/эскалированные.
- [ ] Реализовать предикат отметки и сводку.
- [ ] vitest → PASS. Обновить docs. Коммит `feat(tasks-flow): tile mark only for operator comments/decisions`.

### Task 6: Брифы

**Files:** Modify `src/host-service.ts` (`reviewBrief`), контекст запуска (`src/core/launch-context.ts`); Test `tests/review-brief.spec.ts`, `tests/launch-context.spec.ts`. Docs: `auto-review.md`.

**Interfaces:** Consumes Task 1, 2. Produces бриф ревьюера и контекст запуска с записями вопроса; описание эскалации несёт решение (Task 2).

- [ ] Тест: reviewBrief и контекст запуска несут комментарии/решения вопроса рядом с текстом; модельная запись не выдаётся за решение человека.
- [ ] Реализовать включение записей в брифы.
- [ ] vitest → PASS. Обновить docs. Коммит `feat(tasks-flow): carry question comments/decisions into briefs`.
