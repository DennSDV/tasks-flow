# Область 6 — Тесты и гейты качества (SDV-форк `task-board-sdv`)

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

Исследование по первичным источникам: код скриптов, конфиги, содержимое пакетов и
**фактический вывод команд**, запущенных в этой сессии. Все пути — относительно
`dsh-web/` (монорепозиторий), если не указано иное. Время прогонов: локальная машина,
`node v26.13.1`, Windows, `2026-12-07` (Europe/Minsk).

Ничего в репозитории не изменялось, кроме этого файла. Коммитов не делалось, ветка не
переключалась, `git push` не выполнялся.

---

## 0. Краткие выводы

1. **Тесты пакета `dsh-task-board`**: 115 файлов в `tests/`, из них **112 spec-файлов**
   (3 — вспомогательные фикстуры) и **1297 тестов** (1292 passed, 4 failed, 1 skipped).
2. **Единственное падение — `tests/native-panel-registry.spec.ts` (4 теста)**:
   `TypeError: SlotCore is not a constructor`. Причина — **дрейф когорты SDK**:
   пакет/лок-файл закреплены на `0.2.3-alpha.2`, а в `node_modules` лежит
   **`0.2.3-alpha.3`** из дерева хоста (пин `scripts/host-sdk-link.mjs`). В alpha.2
   корневой экспорт пакета отдавал `SlotCore`, в alpha.3 корневой экспорт — только
   `apply` (host-half), а `SlotCore` уехал в подпуть `/client`.
3. **`typecheck` и `build` проходят** (exit 0); `test` — exit 1 из-за пункта 2.
4. **Репозиторные гейты** (`test:standards`, `docs:check`, `i18n:check`, `emoji:check`,
   `runtime-deps:check`, `host-sdk:check`) на этой машине **зелёные**.
   `test:scripts` красный **только из-за отсутствия `bash` в PATH** на Windows —
   это дефект окружения, а не кода (проверено: с `bash` в PATH те же 3 теста проходят).
5. **Сборка изменяет артефакты в рабочем дереве** (`packages/dsh-task-board/lib/*`),
   но каталог `lib/` **в `.gitignore`** пакета, поэтому `git status` не меняется и
   откатывать ничего не нужно.

---

## 1. Карта тестов по слоям

### 1.1 Что вообще лежит в `tests/`

Факт: `packages/dsh-task-board/tests/` — **115 файлов, все в одном каталоге** (без
подкаталогов). Из них:

| Категория | Файлов | Как определено |
|---|---|---|
| spec-файлы (участвуют в прогоне vitest) | **112** | совпадают с `tests/**/*.{spec,test}.{ts,tsx}` из `packages/dsh-task-board/vitest.config.ts:10` |
| вспомогательные фикстуры (не spec) | **3** | `tests/form-sections.ts`, `tests/settings-card-harness.tsx`, `tests/workspace-fixture.ts` |
| **всего** | **115** | `Get-ChildItem tests -Recurse -File` |

Vitest собрал **112 test files** (совпадает с числом spec-файлов) и **1297 тестов** —
это подтверждает, что все 115 файлов покрыты конфигом.

### 1.2 Распределение по слоям

Классификация выполнена по фактическим импортам в каждом spec-файле
(`from '../src/host…`, `from '../src/core…`, `from '../src/client…'`), скриптом
разбора по регулярке. Слои соответствуют разделению пакета
(`packages/AGENTS.md` → «host / client 半区分层»: `src/index.ts` — host, `src/client/` —
browser, `src/core/` — общая чистая логика).

| Слой | Файлов | ≈ `it()`/`test()` | Что проверяют |
|---|---:|---:|---|
| **host + core** | 33 | 564 | Леджер, runner, service, протокол, agent-инструменты, расписание, сессии. Самая тяжёлая группа: `host-ledger.spec.ts` (61), `host-service.spec.ts` (38), `controller.spec.ts` (38), `host-runner.spec.ts` (32), `subtasks.spec.ts` (32), `attachments-core.spec.ts` (24), `agent-tools.spec.ts` (49) |
| **core + client** | 28 | 280 | Общая логика + браузерный UI: карточки, теги, детали, настройки, новый-карточный диалог, reasoning-effort, расписание в UI. Крупнейшие: `model-options.spec.ts` (24), `subtask-view.spec.tsx` (19), `compact-card.spec.tsx` (15), `reasoning-effort-ui.spec.tsx` (14), `schedule-zone.spec.ts` (15), `tag-manager/tag-view` (16+16), `task-detail-panel.spec.tsx` (20) |
| **client** | 16 | 63 | Только браузерная половина: overlay, apply-guard, option-feeds, локали, settings-card, trust-forwarded-proxy |
| **core** | 15 | 192 | Только чистая логика: `schedule.spec.ts` (28), `tasks.spec.ts` (24), `store.spec.ts` (25), `controller-use-cases.spec.ts` (19), `freeze-snapshot.spec.ts` (19), `card-defaults-resolver.spec.ts` (16) |
| **host** | 11 | 81 | Только host-half: `host-routes.spec.ts` (13), `host-apply.spec.ts` (15), `host-ai.spec.ts` (13), `connection-auth-bridge.spec.ts` (10), `trust-forwarded-proxy.spec.ts` (12) |
| **host + core + client** | 4 | 64 | Сквозные: `host-api.spec.ts` (26), `tags.spec.ts` (19), `continuation-card.spec.ts` (13), `extension-client-face.spec.tsx` (6) |
| **host + client** | 1 | 2 | `settings-card-power-facts.spec.tsx` — карточка настроек питания |
| **без `src/`-импортов** | 4 | 53 | Проверки артефактов/правил, а не кода: `responsive-css.spec.ts` (37), `power-inhibitor.spec.ts` (11), `power-native-smoke.spec.ts` (1), `sidebar-entry-layout.spec.ts` (4) |
| **Итого** | **112** | **1283 + 1 `it.each`** | Статический скан находит **1283** прямых вызова `it('…')` / `test('…')` и **1** `it.each` (раскрывается в несколько кейсов); vitest насчитал **1297** тестов. 7 из 1283 вхождений приходятся на упоминания `it(`/`test(` в комментариях. |

**Отдельный срез — расширения (extension contract).** Постановка просила выделить слой
`extension`; в коде он не является отдельным каталогом, а пронизывает `src/core/extension.ts`
и `src/client/`. Соответствующие spec-файлы:

| Файл | Что проверяет |
|---|---|
| `tests/extension-contract.spec.ts` | Формы внешнего payload, лимит 64 KiB, непрозрачность `integrations` (16 тестов) |
| `tests/extension-sessions.spec.ts` | Опциональные члены `sessions.followUp`, `tasks.rework` (21) |
| `tests/extension-launch.spec.ts` | `launch.intercept` — перехват запуска, четыре вида триггера (12) |
| `tests/extension-fake-provider.spec.ts` | Провайдер на фейке: регистрация, dispose, подписки (8) |
| `tests/extension-client-face.spec.tsx` | Браузерная грань расширения, `dispatch`/`subscribe`/`snapshot` (6) |
| `tests/integration-credentials.spec.ts` | Вычистка `leaseToken`/`token`/`secret` из исходящей проекции (4) |
| `tests/source-group.spec.ts` + `source-group-view.spec.tsx` | Группировка карточек по источнику (провайдеру) (4 + 3) |

### 1.3 Окружение тестов

Факт из `packages/dsh-task-board/vitest.config.ts` (21 строка) — **конфиг пакета
собственный, не общий** (`shared/vitest.config.ts` — другой файл, 22 строки):

```ts
// packages/dsh-task-board/vitest.config.ts:9-20
test: {
  include: ['tests/**/*.{spec,test}.{ts,tsx}'],
  pool: 'forks',
  setupFiles: ['./vitest.setup.ts'],
  server: { deps: { inline: [/@deepseek-ai\//] } },
}
```

Ключевые отличия от `shared/vitest.config.ts`:

| Параметр | `packages/dsh-task-board/vitest.config.ts` | `shared/vitest.config.ts` |
|---|---|---|
| `include` | `tests/**/*.{spec,test}.{ts,tsx}` | `tests/**/*.spec.{ts,tsx}` |
| `environment` | **не задан → `node`** | `jsdom` |
| `pool` | `forks` | `forks` |
| `setupFiles` | `./vitest.setup.ts` | `./vitest.setup.ts` |
| `server.deps.inline` | `/@deepseek-ai\//` | `/@deepseek-ai\//` |
| `server.sourcemapIgnoreList` | `() => true` | `() => true` |

То есть **в `dsh-task-board` среда по умолчанию — `node`, а не `jsdom`**. DOM подключается
поштучно прагмой в начале файла. Факт: **39 из 112** spec-файлов содержат
`// @vitest-environment jsdom` (например `tests/native-panel-registry.spec.ts:1`,
`tests/board-view.spec.tsx`). Остальные 73 — чистый Node.

`vitest.setup.ts` (99 строк) — **генерируемая копия**, шапка файла прямо это объявляет:

```
// packages/dsh-task-board/vitest.setup.ts:1
// Generated by scripts/sync-shared.mjs from shared/vitest.setup.ts. Do not edit this copy; ...
```

Источник в MANIFEST `scripts/sync-shared.mjs:223-234` (`file: 'vitest.setup.ts'`,
`source: 'shared/vitest.setup.ts'`, targets: `packages/dsh-web-settings`,
`packages/dsh-task-board`, `packages/dsh-task-board-github`). Копия запрещена к
редактированию; правка идёт в `shared/`, затем `pnpm sync-shared`.

Что даёт setup:

* **Замоканный `window.__ModuleLoader__`** (`vitest.setup.ts:26-58`) — браузерные полу-пакеты
  `@deepseek-ai/*` собираются как closure-фабрики, регистрируемые через
  `window.__ModuleLoader__`; под vitest настоящего загрузчика нет, поэтому setup даёт
  минимальный: `factory(require)` выполняется с `require`, подкреплённым резолвером Node.
* **Починка `localStorage`** (`vitest.setup.ts:60-98`): Node 25 определяет `localStorage`
  на глобальном объекте, но без `--localstorage-file` его геттер отдаёт пустой объект без
  `getItem`/`setItem`/`clear`; остаток переживает под vitest (там `window === globalThis`)
  и «съедает» покрытие и часть тестов. Setup ставит `MemoryStorage` в DOM-среде и
  **удаляет** стаб в Node-среде.
  Это же наблюдается на прогоне: в логе видны `ExperimentalWarning: localStorage is not
  available because --localstorage-file was not provided.` (Node v26.13.1).

**Параметры покрытия в `vitest.config.ts` отсутствуют** — блока `coverage` нет вовсе.
Покрытие навязывается извне скриптом-гейтом (раздел 3.5).

### 1.4 Регрессионные сценарии

Отдельного каталога «регрессы» нет; регрессионность выражена **ссылками на issue в
заголовках тестов**. Факт: 78 вхождений `#<номер>` в spec-файлах пакета, из них
в заголовках `it(...)` — следующие:

| Issue | Тест | Что фиксирует |
|---|---|---|
| #1621 | `tests/ai-parse.spec.tsx:135,146,158` | Выбор модели в пикере: память последней модели, откат к дефолту при выпадении модели из ростера |
| #1233 | `tests/board-view.spec.tsx:316`, `tests/controller.spec.ts:236` | Кнопка «назад» вызывает `controller.closeBoard()`; повторное открытие открытой доски не выбирает вторую панель |
| #1182 | `tests/controller.spec.ts:287,302` | Джиттер `undefined` в списке сессий и открытие до выбора сессии не роняют доску |
| #1528 | `tests/host-api.spec.ts:365`, `tests/host-ledger.spec.ts:463`, `tests/host-service.spec.ts:1267,1275` | Обрыв SSE-стрима; перехват усечённого lock-файла после нечистого выключения; ошибки на потоке `events` не роняют сервис |
| #2061 | `tests/host-ledger.spec.ts:526` | Hard-kill lock с неопознаваемым PID → доска всё равно монтируется |
| #1427 | `tests/host-ledger.spec.ts:977,987`, `tests/host-service.spec.ts:1267` | Очистка старых temp-файлов при старте; ENOSPC при записи heartbeat не бросает |
| #1419 | `tests/host-runner.spec.ts:132,173`, `tests/protocol.spec.ts:174`, `tests/store.spec.ts:220` | Переиспользование сессии: продолжение без переименования, опция `reuseSession` в протоколе |
| #1313 | `tests/host-runner.spec.ts:481` | Предупреждение (не ошибка), когда `invoke` недоступен (DSH < 0.1.2-alpha.2) |
| #1587 | `tests/session-reuse.spec.ts:44` | Переиспользуется самая свежая завершённая сессия, даже пока текущий прогон открыт |
| #1855 | `tests/host-service.spec.ts:663` | Cron у новой карточки взводится без рестарта |
| #1359 | `tests/protocol.spec.ts:133` | Принимает привязку модели в create/update |
| #1447 | `tests/task-archive.spec.ts:52` | Архивация задачи с расписанием снимает cron |
| #1906 | `tests/trust-forwarded-proxy.spec.ts:99` | Переключатель доверия к прокси не включён по умолчанию |
| #2068 | `tests/session-reuse-archive.spec.ts` (3 теста, без номера в заголовке, но issue назван в описании) | Архивированная сессия → карточка получает **новую** сессию, а не `blocked`; при недоступном ростере — тоже новая |

Отдельные «поведенческие контракты» без номера issue, но с заметной ценностью:
`tests/power-native-smoke.spec.ts` (нативный helper питания, включается только при
`DSH_POWER_SMOKE=1` — на текущем прогоне это и есть единственный **skipped** тест,
`tests/power-native-smoke.spec.ts:13-14,24`), `tests/native-panel-registry.spec.ts`
(единственный тест, работающий против **настоящего** `SlotCore`, а не фейка —
комментарий в шапке файла: «Every other spec in this package drives a fake seats
service, so it checks the wiring but not the registry's own rules»).

---

## 2. Обязательный чек-лист перед коммитом

### 2.1 Для пакета `dsh-task-board` (по `packages/dsh-task-board/AGENTS.md`, секция «提交前检查»)

```sh
cd D:\AI\DSH_Plugins\task-board-sdv\dsh-web
pnpm --filter @linxin666/dsh-client-ui-task-board-sdv typecheck
pnpm --filter @linxin666/dsh-client-ui-task-board-sdv test
pnpm --filter @linxin666/dsh-client-ui-task-board-sdv build
pnpm docs:check
```

### 2.2 Для всего монорепозитория (по `dsh-web/AGENTS.md`, «Before merging»)

```sh
pnpm typecheck && pnpm test && pnpm test:standards && pnpm docs:check && pnpm i18n:check
```

Расширенный набор (по `dsh-web/AGENTS.md`, секция «Common Commands»):

```sh
pnpm lint              # oxlint --deny-warnings --format=unix .
pnpm test:scripts      # node --test scripts/*.test.mjs
pnpm sync-shared:check # дрейф копий shared/ в пакетах
pnpm runtime-deps:check
pnpm emoji:check
pnpm host-sdk:check
pnpm libs:check        # отпечатки закоммиченных lib/ против исходников
pnpm aggregate:check   # при изменениях агрегата
pnpm coverage:check    # Tier-2 (nightly), не на каждый PR
```

### 2.3 Локальное воспроизведение одного CI-шарда

```sh
node scripts/test-shard.mjs <шард> 4     # 1..4
node scripts/test-shard.mjs 1 4 --dry-run # только план, ничего не выполняет
```

---

## 3. Гейты репозитория: что каждый ловит

### 3.1 `scripts/test-shard.mjs` — разбиение воркспейса на CI-шарды

* Назначение: CI запускает 4 шарда параллельно (`node scripts/test-shard.mjs <shard> 4`,
  `dsh-web/.github/workflows/ci.yml:198`).
* Инварианты, которые скрипт обязан держать (заголовок, строки 4-11): разбиение
  **полное** (объединение всех шардов = ровно множество пакетов с `test`-скриптом),
  **непересекающееся** (ни одна пакет не бежит дважды) и **детерминированное**.
  Это проверяется `scripts/test-shard.test.mjs`, который входит в `pnpm test:scripts`.
* Алгоритм: LPT (longest processing time first) по таблице весов
  `PACKAGE_WEIGHTS` (`test-shard.mjs:34-48`); вес `packages/dsh-task-board` = **20** —
  самый большой в таблице. Отсутствующий в таблице пакет получает медиану
  `DEFAULT_WEIGHT_SECONDS = 5` (строка 51).
* Параллелизм внутри шарда: `DEFAULT_CONCURRENCY = 2` (строка 60) — ограничение
  переподписки CPU, а не заполнение свободных ядер.
* Что ловит: **некорректное разбиение** (потерянный или продублированный пакет) и
  **недетерминированное** разбиение; плюс `expandWorkspaceGlobs` (строка 128) падает,
  если глоб `pnpm-workspace.yaml` не выбирает ни одного каталога или выбирает
  отсутствующий — «тихо урезанный воркспейс — это ровно тот отказ, который скрипт
  не должен допустить» (строки 123-127).
* Явно не поддерживаются: рекурсивные глобы `**` (строка 101) и паттерны
  отрицания `!` (строка 134) — падают с внятной ошибкой.

### 3.2 `scripts/test-standards.mjs` + `scripts/test-standards-baseline.json` — дисциплина бизнес-тестов

* Назначение: превращает «контракт репозитория» в механику (строка 2-11).
* Шесть правил (строка 83-90):
  | Правило | Что запрещает |
  |---|---|
  | `no-arbitrary-sleep` | `setTimeout`/`setInterval`/`sleep`/`delay` — ждать надо через `vi.useFakeTimers()` + `advanceTimersByTime()` или ограниченный `waitFor` |
  | `no-ad-hoc-mock` | `vi.mock`, `vi.spyOn`, `jest.*`, `sinon.*` — вместо патча графа модулей внедрять фейк или использовать реальный бэкенд |
  | `bdd-title` | заголовок `it`/`test` должен начинаться с роли (`user`/`customer`/`admin`/`guest`/`operator`/`visitor`/`tenant`/`member`), `BDD_ROLE_RE` строка 130 |
  | `given-when-then` | тело теста должно называть предпосылку, действие и наблюдаемый исход (маркеры `Given`/`When`/`Then`, строка 131) |
  | `call-count-only-assertion` | утверждение только о числе вызовов (`toHaveBeenCalled`/`toHaveBeenCalledTimes`) без доменного состояния |
  | `tautological-assertion` | `toBeDefined()`/`toBeTruthy()`/`not.toBeNull()` — лишь пересказ «значение существует» |
* **Гейт-режим (по умолчанию)** падает, только если какой-то файл **набрал** нарушений
  сверх базовой линии (`diffAgainstBaseline`, строка 539). Новый файл стартует с нулевой
  базы → все правила применяются к нему сразу; существующий файл может только уменьшить
  счётчик. Уменьшение печатается как «ratchet-down available» (строка 654-660) и
  фиксируется `pnpm test:standards:write`.
* **Два режима по дорожке** (строка 98-99): `packages/` и `tests/` — «бизнес-полоса»,
  на неё действуют **все шесть** правил; `scripts/` — только четыре механических
  (`no-arbitrary-sleep`, `no-ad-hoc-mock`, `call-count-only-assertion`,
  `tautological-assertion`), потому что «называть тест по роли пользователя в
  репозиторном тулинге было бы выдумкой» (строки 92-97).
* **Отступления**: маркер `test-standards-allow: <причина>` — в конце физической строки
  или в ведущем комментарном блоке файла (отступляет весь файл), `ALLOW_MARKER`
  строка 63. Причина обязательна при ревью.
* **Счёт по файлу и правилу, а не по отпечатку строки** (строки 20-23) — переживает
  перестановку, форматирование и посторонние правки; diff-парсинга нет, поэтому одна и
  та же проверка идёт локально и в CI.
* Сканер трёх представлений файла `raw`/`code`/`masked` (строка 152-245) гарантирует,
  что строка фикстуры, содержащая `setTimeout(` или `()`, не может ни спрятать
  нарушение, ни рассинхронизировать сопоставление скобок.
* **Факт по базе**: `scripts/test-standards-baseline.json` — 19 299 байт,
  **173 файла**, суммарно **3753 нарушения**; из них на пакет `dsh-task-board`
  приходится **39 файлов** (например `host-ledger.spec.ts`: `bdd-title=34`,
  `given-when-then=34`, `tautological-assertion=9`; `controller.spec.ts`:
  `bdd-title=31`, `no-arbitrary-sleep=1`).

### 3.3 `scripts/verify-docs.mjs` — согласованность документации

Пять проверок (строки 6-11):

1. **Триплеты README**: каждый пакет обязан иметь `README.md` + `README.zh.md` +
   `README.i18n.yaml` (строки 122-132).
2. **Паритет i18n**: записанные git blob-хэши совпадают с текущим содержимым,
   обе стороны содержат переключатель языка, **структурные подписи** (уровни
   заголовков, языки fence-блоков, ширины таблиц, виды списков — `signature`,
   строки 68-86) зеркальны. Содержимое кода внутри fence **не** сравнивается:
   перевод комментариев в примере — легитимная локализация.
3. **Ссылки в Markdown**: относительные цели существуют, `#якоря` соответствуют
   реальным заголовкам (строки 170-208).
4. **Уровни заголовков**: первая строка — H1; «голый» H1 внутри разделов запрещён
   (строки 159-166).
5. **Нет scaffold-заглушек** вида `<edit me` в `description` пакетов (строки 210-214).

Режимы: `--check` (по умолчанию), `--list` (никогда не падает), `--write <dir>`
(перезаписать хэши паритета после того, как обе стороны признаны согласованными).

### 3.4 `scripts/verify-registry.mjs` — версия дошла до npm-реестра

* Назначение: строки 4-27. «Успешная строка publish из конвейера — не граница
  доверия»: версия может быть отмечена опубликованной, а в реестре её ещё нет
  (задержка распространения), либо публикация потерялась.
* Что делает: зондирует документ версии `<registry>/<name>/<version>` для каждого
  непубличного семейного пакета (`familyPackages`, строка 115) и повторяет весь
  обход, пока не разрешится всё, либо не кончится бюджет повторов
  (`assertPublished`, строка 88).
* Бюджет по умолчанию: `DEFAULT_ATTEMPTS = 60`, `DEFAULT_DELAY_MS = 30_000`
  (≈30 минут), `DEFAULT_TIMEOUT_MS = 15_000` (строки 44-47). Обоснование —
  строки 16-26: v0.4.4 был нечитаем ~16 минут после «успешного» publish, а
  повторный publish той же версии отвечает HTTP 409 «Cannot publish over previously
  staged version» — версия **в очереди**, а не потеряна.
* Коды выхода: 0 — все версии разрешились; 1 — какая-то отсутствует; 2 — ошибка
  использования (строки 33-34, 158-163).

### 3.5 `scripts/coverage-gate.mjs` + `scripts/coverage-baseline.json` — ратч покрытия

* **Уровень: Tier-2** (nightly, `dsh-web/.github/workflows/nightly.yml:29-72`), не на
  каждый PR: инструментирование ~4400 тестов стоит минут, а PR-полоса уже гоняет полный
  набор (строки 36-38).
* Метрики: `lines`, `statements`, `functions`, `branches` (`METRICS`, строка 78).
* **Растч**: значение не может упасть более чем на `EPSILON = 0.5` процентного пункта
  (строка 87). Обоснование: инструментирование не бит-стабильно — два одинаковых прогона
  различались на 0.04 пункта по branches у `dsh-ssh`, поэтому нулевой допуск краснел бы
  от шума, а удалённый тест стоит намного больше (строки 80-86).
* **Что считается кодом пакета**: сгенерированные копии `shared/` не входят в покрытие
  потребляющего пакета. Список исключений **не дублируется** в гейте, а выводится из
  `copyEntries()` скрипта `sync-shared.mjs` (строки 44-58, 147-158) — новая копия в
  MANIFEST исключается автоматически, без правки этого файла.
* Флаг `--coverage.excludeAfterRemap=true` (строки 168-178): без него пакет, чей
  собранный бандл инлайнит стороннюю зависимость, засчитывает и её собственные
  неотображённые файлы — на примере агрегата это уронило `dsh-web-all` примерно с 92 %
  до 51 % без единого изменения тестов.
* Параллелизм: `planConcurrency(cpuCount)` = `min(cores-1, MAX_CONCURRENCY=2)`,
  пол — 1 (строки 203-221). Обоснование: 4 одновременных прогона падали в 4 из 12
  случаев, 1-3 — 0 из 17 (Fisher, p = 0.021).
* **База для пакета `dsh-task-board`** (`scripts/coverage-baseline.json:17`):
  `lines 90.17 / statements 85.44 / functions 86.87 / branches 78.31`.
* Команды: `pnpm coverage:check` / `pnpm coverage:write`.

### 3.6 `scripts/i18n-audit.mjs` — паритет словарей

* Проверяет (строки 8-19): паритет ключей zh/en по namespace'у плагина; паритет
  множества `{placeholder}` между zh/en/ru; отсутствие CJK вне комментариев в клиентских
  файлах (строковые литералы, шаблонные литералы, regex-литералы и JSX-текст — все
  считаются; комментарии — никогда); покрытие ru-словарём zh-набора каждого namespace
  (лишние ru-ключи — предупреждение, не фаталь).
* host-половина (`src/index.ts`, `src/core/`) сканируется, но **только предупреждает**
  (строки 18-19) — это агентский текст, а не UI-копия.
* Opt-out: `i18n-allow: <причина>` — на строке или в ведущем блоке файла.
* Namespace'ы **не перечислены**: они выводятся из клиентского входа каждого пакета
  (строки 47-49), поэтому гейт следует за кодом, а не за ручным списком.
* `packages/dsh-task-board` в списке audited-пакетов: `scripts/i18n-audit.mjs:62`.
* Команды: `pnpm i18n:check`; также `--report` и `--template`.

### 3.7 `scripts/emoji-audit.mjs` — запрет эмодзи/пиктограмм

* Сканирует **рукописные** UTF-8 источники на пиктографические кодовые точки и
  печатает `file:line:column` с номером U+ (строки 4-6, 98-113).
* Диапазоны: `1F000-1FAFF`, `2600-27BF`, `2B00-2BFF`, `1F1E6-1F1FF`; одиночные
  `U+FE0F`, `U+200D` (строки 32-40).
* Вне области: зависимости и build-каталоги, вендоренный `market/shell/`, лок-файл,
  бинарные расширения, `.market-inputs`, `satellites` (строки 42-65).
* **Не-UTF-8 файл выводится из рассмотрения** (строка 72): бинарник декодируется с
  replacement-символами молча и выдавал бы пиктограммы, которых никто не писал.
* Пути, которые игнорирует git, отбрасываются (`git check-ignore --stdin`,
  строка 139-149): локальные воркспейсы и скретч-рендеры — не содержимое репозитория,
  их нет и в чистом CI-чекауте.
* Команда: `pnpm emoji:check`.

### 3.8 `scripts/inject-contract.test.mjs` — контракт `dsh.client.inject`

* Держит **пин-объединение** имён модулей `dsh.client.inject` по всем пакетам
  воркспейса (`APPROVED_INJECT_MODULES`, строки 39-53; 13 имён для когорты
  0.2.3-alpha.2).
* Два теста (строки 72-83): (1) каждое реально объявленное имя входит в утверждённый
  набор; (2) утверждённый набор **в точности** равен фактическому объединению
  (`deepEqual` против отсортированного списка) — то есть ни лишнего, ни недостающего.
* Что ловит: переименование, удаление или добавление inject-имени без обновления
  списка (комментарий строк 36-37).

### 3.9 `scripts/client-bundle-contract.test.mjs` — чистота браузерного бандла

* Читает реестр закоммиченных отпечатков `scripts/lib-artifact-fingerprints.json`
  (строка 7) и проверяет **закоммиченные** артефакты:
  * `packages/dsh-market/lib/client.js` — стор-резолвится через поддерживаемую
    платформу (`require('@deepseek-ai/dsh-client-store')`), и legacy-резолюция
    (`dsh-store-engine`, `@deepseek-ai/dsh-client-runtime`) не едет (строки 21-30).
  * `packages/dsh-web-all/lib/client.js` — только compat-слой: **не** потребляет стор и
    **не** инлайнит семейные клиенты (`dsh-client-ui-task-board`, `dsh-usage`,
    `dsh-ssh`, `dsh-session-archive`) (строки 32-46). Причина — issue #1901:
    заинлайненная копия семейного клиента весила 2.9 MB и отдавалась каждой странице.
* Оба артефакта обязаны оставаться в закоммиченном реестре (`Object.hasOwn(fingerprints, dir)`).

### 3.10 `scripts/runtime-deps-check.mjs` — рантайм-зависимости в `lib/`

* Правило (строки 4-12): любой «голый» (не-относительный) импорт в **закоммиченном**
  `lib/` пакета должен резолвиться на момент установки у потребителя:
  `node:*` — всегда доступны; `@deepseek-ai/*` — поставляет рантайм DSH; всё
  остальное обязано быть в `dependencies` пакета.
* Что ловит: `ERR_MODULE_NOT_FOUND` при старте `dsh web` (issue #70 — skin-center 0.1.9):
  pnpm/npm не ставят `devDependencies` зависимости, поэтому модуль не резолвится.
* Сканируются **только git-отслеживаемые** `lib/`-файлы (`git ls-files packages`,
  строка 79) — некоторые пакеты намеренно не коммитят `lib/`, и сканирование рабочего
  дерева ругалось бы на устаревшие build-остатки.
* Группировка файлов — по **ближайшему предку** с `package.json` (строки 85-94):
  наивная группировка по `dirname()` оставила бы файлы `lib/` в группе без
  `package.json` и гейт просканировал бы ноль файлов.
* Команда: `pnpm runtime-deps:check`.

### 3.11 `scripts/host-sdk-link.mjs` — пин SDK-когорты хоста

* Механизм (строки 4-31): `node_modules/@deepseek-ai` — симлинк на дерево хоста;
  плюс каждый `packages/<pkg>/node_modules/@deepseek-ai/<name>` перенаправляется на
  хостовскую копию (для пакетов, которые хост поставляет; остальные остаются
  registry-копиями, т.к. они только собираются в бандл).
* Зачем: вторая копия SDK рядом с хостовой **не падает громко** — вторая cordis
  делает регистрацию сервисов промахом, а разорванная когорта рвёт и идентичность
  типов (два несвязанных объявления `Context`).
* `--check` (`verifyHostSdk`, строки 257-300) проверяет: корень — симлинк, указывающий
  ровно на хостовое дерево; число пакетов в корне совпадает с хостовым; каждая
  workspace-ссылка резолвится на хостовскую копию. Дрейф → exit 1 с подсказкой
  «repair with: pnpm run deps:install».
* Канонический путь хоста на Windows: `%APPDATA%/npm/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai`
  (`hostSdkCandidates`, строки 72-93); дерево считается хостовым, если в нём
  ≥ `MIN_HOST_PACKAGES = 100` пакетов и есть маркер `dsh-session/package.json`
  (строки 100-112).

### 3.12 `scripts/sync-shared.mjs` — зеркалирование `shared/`

* Копирует `shared/client/settings` и `shared/host` в consuming-пакеты **побайтово**,
  с заголовком «generated»; копии коммитятся (строка 8-11).
* `--check` падает на любом дрейфе и выполняется в CI через `pnpm test:scripts`
  (строка 12-13); `scripts/sync-shared.test.mjs` — в `pnpm test:scripts`.
* MANIFEST (строки 51-…) — единственный источник правды о том, какие файлы копируются;
  coverage-гейт и другие потребители выводят свой список из `copyEntries()`, а не
  дублируют его.
* Для `dsh-task-board` MANIFEST отдаёт: `src/client/settings-form.ts`,
  `src/client/PluginSettingsCard.tsx`, `src/client/settings-card.module.css`,
  `src/client/SegmentGroup.tsx`, `src/client/RangeBubble.tsx`,
  `src/client/settings-entry-form.ts`, `src/client/plugin-card-seat.ts`,
  `src/dsh-home.ts`, `src/loopback.ts`, `src/tool-surface.ts`, `src/client/body-mutations.ts`,
  `vitest.setup.ts` и др.

### 3.13 `scripts/git-pre-push-guard.sh` — origin обязан указывать на канонический репозиторий

* Инцидент 2026-08-31 (PR #1299 flow): устаревший `remote.origin.pushurl` указывал на
  форк контрибьютора, и следующий `git push origin dev` молча ушёл не туда (упал только
  потому, что форк запретил запись) — комментарий, строки 3-9.
* Логика (строки 15-28): хук срабатывает только для remote `origin`; имяованный
  one-off remote форка или прямой URL — разрешены; URL сравнивается с каноническим
  `https://github.com/zhu1090093659/dsh-web` с толерантностью к хвосту `.git`.
* При нарушении печатает инструкцию восстановления (`git remote set-url origin …` +
  `git config --unset remote.origin.pushurl`) и выходит 1.

### 3.14 `scripts/git-pre-push-gitlinks.sh` — gitlink не должен пинить непушенный коммит

* Проблема (строки 3-12): market build читает коммит, записанный gitlink'ом
  `satellites/<repo>`, а свежий клон/CI материализует его tarball-фолбэком по SHA на
  удалённом спутнике. Gitlink, пинющий коммит, живущий только в этом чекауте, работает
  локально (`market:fetch` копирует рабочее дерево подмодуля, `market:check` зелёный) и
  даёт 404 везде. Этот гейт — единственное место, где ошибка падает **до** отправки.
* Проверка (строки 61-77): читает `git ls-tree HEAD -- <submodule>` (режим 160000),
  ищет pin в `git branch -r --contains <pin>` на удалённых ветках спутника, затем
  подтверждает через `git ls-remote --heads <url> <pin>` (URL берётся из
  `remote.origin` спутника, fallback — `.gitmodules`).
* Установка: `ln -sf ../../scripts/git-pre-push-gitlinks.sh .git/hooks/pre-push`; рядом с
  origin-хуком — цепочкой (строки 14-22).
* **Диагностика, а не блокировка**: если доказать нельзя (нет git, подмодуль не
  является чекаутом, нет достижимого remote) — хук молчит и пропускает push, а не
  блокирует по догадке (строки 24-27).

### 3.15 Сводка: что ловит каждый гейт

| Гейт | Класс отказа |
|---|---|
| `test-shard.mjs` | Потерянный/дублированный/недетерминированный пакет в CI-шардах |
| `test-standards.mjs` | Новый долг по BDD/таймингу/мокам/качеству утверждений |
| `verify-docs.mjs` | Рассинхрон README-пар, битые ссылки/якоря, H1-иерархия, scaffold-заглушки |
| `verify-registry.mjs` | Версия, опубликованная «в пустоту» (потеряна или не промотирована) |
| `coverage-gate.mjs` | Падение покрытия ниже базы − 0.5 п.п. (удалённый тест) |
| `i18n-audit.mjs` | Расхождение zh/en/ru ключей и плейсхолдеров; CJK в UI-копии |
| `emoji-audit.mjs` | Эмодзи/пиктограммы в коде, комментариях, документации, UI |
| `inject-contract.test.mjs` | Неутверждённое/пропавшее `dsh.client.inject` имя |
| `client-bundle-contract.test.mjs` | Store-резолюция не по платформе; возврат legacy-резолюции; инлайн семейного клиента в агрегате |
| `runtime-deps-check.mjs` | Импорт в `lib/`, которого нет в `dependencies` → `ERR_MODULE_NOT_FOUND` у потребителя |
| `host-sdk-link.mjs` | Дрейф SDK-когорты (вторая копия SDK рядом с хостовой) |
| `sync-shared.mjs` | Рассинхрон копий `shared/` с их источником |
| `git-pre-push-guard.sh` | Push в `origin`, указывающий на форк вместо канонического репозитория |
| `git-pre-push-gitlinks.sh` | Gitlink, пинящий непушенный коммит спутника (404 на свежих клонах) |
| `lint` (oxlint) | Синтаксические дефекты; блокирующий, без `\|\| true` (`ci.yml:128-134`) |
| `typecheck` | Ошибки типов во всех пакетах (`tsgo --noEmit`) |
| `build` (`tsc -b` + `tsdown`) | Сборочные ошибки; `tsc -b` — решение-ориентированная проверка типов |
| `libs:check` | Закоммиченные `lib/`-артефакты устарели относительно исходников |
| `aggregate:check` | Сгенерированный агрегат разошёлся с манифестом пакетов |
| `verify-version.mjs` | Версия пакета или корневой alias-пин не совпадает с тегом релиза |
| `e2e-mount.sh` (`test:mount`) | Плагин реально монтируется в настоящий `dsh` и рендерится в Chromium |

---

## 4. Текущее состояние прогонов (фактический вывод)

Все команды запускались из `D:\AI\DSH_Plugins\task-board-sdv\dsh-web`.
Окружение: `node v26.13.1`, Windows, pnpm 11.24.0 (через `pnpm.cmd` — обёртка
`pnpm.ps1` в этой среде молча ничего не печатала и не запускала скрипты).

### 4.1 Пакетные команды (основной прогон, `2026-12-07 02:02:24`–`02:02:36`)

| # | Команда | Время | Exit | Результат |
|---|---|---|---|---|
| 1 | `pnpm --filter @linxin666/dsh-client-ui-task-board-sdv typecheck` | 02:02:24.80 → 02:02:25.95 (~1.1 с) | **0** | `tsgo --noEmit` — ошибок нет |
| 2 | `pnpm --filter @linxin666/dsh-client-ui-task-board-sdv test` | 02:02:25.96 → 02:02:35.49 (~9.5 с) | **1** | `Test Files 1 failed \| 110 passed \| 1 skipped (112)`; `Tests 4 failed \| 1292 passed \| 1 skipped (1297)` |
| 3 | `pnpm --filter @linxin666/dsh-client-ui-task-board-sdv build` | 02:02:35.50 → 02:02:36.51 (~1.0 с) | **0** | `tsc -b tsconfig.build.json && tsdown` — успешно |

### 4.2 Повторный прогон с точными exit-кодами (`2026-12-07 02:02:43`–`02:02:55`)

Запущен через `pnpm.cmd` и `pnpm --filter … exec vitest run --reporter=dot`, чтобы
зафиксировать реальные коды возврата (в первом прогоне `%ERRORLEVEL%` внутри `cmd /c`
раскрывался до выполнения команды и давал ложный `0`).

```
=== RERUN START 2026-12-07T02:02:43.5566034+03:00 node=v26.13.1
--- typecheck ---   $ tsgo --noEmit
=== TYPECHECK EXIT=0 2026-12-07T02:02:44.6766508+03:00
--- test (dot) ---
 Test Files  1 failed | 110 passed | 1 skipped (112)
      Tests  4 failed | 1292 passed | 1 skipped (1297)
   Start at  02:02:45
   Duration  8.99s (transform 30.02s, setup 3.19s, import 56.97s, tests 81.89s, environment 46.33s)
=== TEST EXIT=1 2026-12-07T02:02:54.8764244+03:00
--- build ---   $ tsc -b tsconfig.build.json && tsdown
ℹ tsdown v0.22.2 powered by rolldown v1.1.5
=== BUILD EXIT=0 2026-12-07T02:02:55.8140321+03:00
```

Итоговые числа (совпадают в обоих прогонах):

* **typecheck: exit 0** (ошибок 0)
* **test: exit 1 — 1297 тестов: 1292 passed, 4 failed, 1 skipped; 112 файлов:
  110 passed, 1 failed, 1 skipped.** Wall clock 8.99 с (vitest), суммарно ~10.2 с с
  запуском pnpm.
* **build: exit 0** (~0.94 с)

Пропущенный (skipped) тест: `tests/power-native-smoke.spec.ts` — `describe.runIf(enabled)`,
где `enabled` требует `DSH_POWER_SMOKE=1` **и** подходящей платформы
(`tests/power-native-smoke.spec.ts:13-14,24`).

### 4.3 Репозиторные гейты (`2026-12-07 02:03:26`–`02:03:38`)

| Команда | Exit | Фактический вывод |
|---|---|---|
| `pnpm run test:standards` | **0** | `[test-standards] scanned 614 test file(s), 7320 test(s)` → `[test-standards] OK: no file gained violations` |
| `pnpm run docs:check` | **0** | `verify-docs: all documentation gates passed` |
| `pnpm run i18n:check` | **0** | `[i18n-audit] OK: 16 namespaces, 1660 zh keys, 1660 ru keys, 1 exemption(s), 37 host-half warning(s)` |
| `pnpm run emoji:check` | **0** | `[emoji-audit] OK: 4001 hand-written file(s) scanned, no pictographs` |
| `pnpm run runtime-deps:check` | **0** | `all 2 scanned packages pass the runtime dependency check` |
| `pnpm run host-sdk:check` | **0** | (пин совпадает с хостовым деревом) |
| `pnpm run test:scripts` | **1** | `ℹ tests 565 / ℹ suites 28 / ℹ pass 553 / ℹ fail 3 / ℹ skipped 9 / ℹ duration_ms 2868.4881` |

Три падения в `test:scripts` — **все три в `scripts/git-pre-push-gitlinks.test.mjs`**
(строки 76, 89, 100), то есть в тестах bash-хука. Причина — **окружение, а не код**:
тест зовёт `spawnSync('bash', …)` (`scripts/git-pre-push-gitlinks.test.mjs:72-74`), а на
этой Windows-машине `bash` **не в PATH**:

```
node -e "…spawnSync('bash',['--version'])"  →  status= null  err= spawnSync bash ENOENT
```

Проверка с добавленным в PATH Git Bash (`C:\Program Files\Git\bin\bash.exe`, файл
существует) — те же три теста проходят:

```
+ blocks a push whose gitlink pins a commit the satellite remote does not have (610.4238ms)
+ allows a push whose gitlink pins a commit the satellite remote already has (765.4573ms)
+ stays silent outside a checkout with submodules (186.9548ms)
ℹ tests 3 / ℹ pass 3 / ℹ fail 0
```

Второй и третий падения дополнительно падали с `TypeError [ERR_INVALID_ARG_TYPE]: The
"message" argument must be one of type string or function. Received undefined` — потому
что `assert.equal(result.status, 0, result.stderr)` передаёт в качестве сообщения
`result.stderr`, который при неудачном spawn равен `undefined`
(`scripts/git-pre-push-gitlinks.test.mjs:93` и `:105`).

### 4.4 Побочные эффекты в рабочем дереве

* **Сборка перезаписала** `packages/dsh-task-board/lib/client.js` (679 900 B),
  `lib/client.js.map` (1 150 160 B), `lib/index.js` (445 885 B) — время файлов
  `2026-12-07 02:02:55`. Каталог `lib/` **в `.gitignore` пакета**
  (`packages/dsh-task-board/.gitignore:2` — `lib/`; подтверждено `git check-ignore -v lib`),
  поэтому `git status --porcelain` не показывает ни одного нового (untracked) файла.
  **Откатывать нечего и не нужно.**
* `lib/tsconfig.build.tsbuildinfo` и `lib/tsconfig.typecheck.tsbuildinfo` имеют
  timestamps `01:33`/`01:34` — то есть они старше моих прогонов и переиспользовались
  инкрементальной сборкой.
* Рабочее дерево было **грязным до** начала работы: ветка `sdv/v0.4.22`, ~75 изменённых
  отслеживаемых файлов (`git status --porcelain`) — включая
  `packages/dsh-task-board/tests/native-panel-registry.spec.ts` (переименования
  `task-board` → `task-board-sdv` в id и seat-именах). Это правки форка SDV, не мои.

---

## 5. Известное падение и его причина

### 5.1 Симптом (дословно из прогона)

```
⎯⎯⎯⎯⎯⎯ Failed Tests 4 ⎯⎯⎯⎯⎯⎯⎯

 FAIL  tests/native-panel-registry.spec.ts > task-board registrations against the real slot core > operator sees the board occupy the keyed main seat and a list row seat
TypeError: SlotCore is not a constructor
 FAIL  tests/native-panel-registry.spec.ts > task-board registrations against the real slot core > operator switching language sees the row label resolve through the registry
TypeError: SlotCore is not a constructor
 FAIL  tests/native-panel-registry.spec.ts > task-board registrations against the real slot core > operator sees a provider row admitted into the new-card seat the board declares
TypeError: SlotCore is not a constructor
 FAIL  tests/native-panel-registry.spec.ts > task-board registrations against the real slot core > operator sees a duplicate panel registration refused, never silently duplicated
TypeError: SlotCore is not a constructor
```

Место броска: `packages/dsh-task-board/tests/native-panel-registry.spec.ts:40` —
`const core = new SlotCore()`, где `SlotCore` импортирован на строке 14:

```ts
import { SlotCore } from '@deepseek-ai/dsh-client-ui-slots'
```

### 5.2 Подтверждение причины: дрейф когорты SDK

**Шаг 1. Что декларирует пакет.** `packages/dsh-task-board/package.json`:
`devDependencies` → `"@deepseek-ai/dsh-client-ui-slots": "^0.2.3-alpha.2"` (строка 76),
`dsh.engines.dsh: ">=0.2.3-alpha.2"` (строка 25), `peerDependencies` →
`"@deepseek-ai/dsh": ">=0.2.3-alpha.2"` (строка 53). Лок-файл
`pnpm-lock.yaml` фиксирует `0.2.3-alpha.2`.

**Шаг 2. Что реально стоит в `node_modules`.** Корневой `node_modules/@deepseek-ai` —
симлинк на дерево хоста:

```
node_modules\@deepseek-ai  →  C:\Users\Denis\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\node_modules\@deepseek-ai
node_modules\@deepseek-ai\dsh-client-ui-slots\package.json  →  "version": "0.2.3-alpha.3"
packages\dsh-task-board\node_modules\@deepseek-ai\dsh-client-ui-slots\package.json  →  "version": "0.2.3-alpha.3"
```

Это ровно тот механизм, который описывает `scripts/host-sdk-link.mjs:4-31`: пин
направляет резолюцию в дерево **хоста**, а не в registry-копию когорты.

**Шаг 3. Разница API между alpha.2 и alpha.3 (первичный источник — npm).**

*alpha.2* — документ версии
`https://registry.npmjs.org/@deepseek-ai/dsh-client-ui-slots/0.2.3-alpha.2`:

```json
"exports": { ".": { "types": "./lib/types/index.d.ts", "default": "./lib/index.js" },
             "./src/*": "./src/*", "./package.json": "./package.json" }
```

Подпути `./client` **нет**. Распакованный тарбол `lib/index.js` содержит:

```js
export { SlotCore, SlotOwnershipError, StaleAuthorizationError, resolveSlotLabel, standardHookPropName };
```

То есть в alpha.2 `SlotCore` экспортировался **из корня пакета** — импорт в тесте
корректен.

*alpha.3* (установленная копия) — `package.json`:

```json
"exports": { ".": { "types": "./lib/types/client/index.d.ts", "default": "./lib/index.js" },
             "./client": { "types": "./lib/types/client/index.d.ts", "default": "./lib/client.js" } }
```

`lib/index.js` — теперь только host-half:

```js
/** Host plugin body of the `immediately` Client row, which has no Host behavior. */
function apply() {}
export { apply };
```

`lib/client.js` содержит `SlotCore` как класс, но экспортирует его **внутри
closure-фабрики**:

```js
window.__ModuleLoader__.load({id:`@deepseek-ai/dsh-client-ui-slots`, factory:require=>{ …
  var SlotCore=class{…};
  …
  exports.SlotCore=SlotCore; exports.SlotOwnershipError=SlotOwnershipError; … }});
```

**Шаг 4. Проверка в рантайме.**

```
node -e "import('@deepseek-ai/dsh-client-ui-slots').then(m=>console.log(typeof m.SlotCore, Object.keys(m)))"
  → undefined | apply
```

`SlotCore` из корневого подпути — `undefined`, поэтому `new SlotCore()` бросает
`TypeError: SlotCore is not a constructor` во всех четырёх тестах.

**Шаг 5. Почему `typecheck` зелёный.** В alpha.3 корневой подпуть объявляет
`"types": "./lib/types/client/index.d.ts"`, а этот файл **содержит**
`export declare class SlotCore` (строка 765). Типы и рантайм разошлись: тип-система
видит `SlotCore` в корне, рантайм — нет. Это позволяет `tsgo --noEmit` проходить.

### 5.3 Уточнение к формулировке «плагин 0.4.22 под alpha.2, хост — alpha.3»

Формулировка **подтверждается**, с одной важной деталью: расхождение не в номере
версии плагина (`0.4.22` — это версия самого npm-пакета `@linxin666/dsh-client-ui-task-board-sdv`,
`packages/dsh-task-board/package.json:4`), а между **когортой SDK, зафиксированной
манифестом/лок-файлом** (`0.2.3-alpha.2`) и **когортой, реально установленной в
`node_modules`** (`0.2.3-alpha.3`, пришедшей из дерева хоста через пин
`host-sdk-link.mjs`).

**Побочный эффект:** изменение в поведении SDK между alpha.2 и alpha.3 затронуло не
только этот тест. Проверено, что `SlotCore` в alpha.3 присутствует в подпути
`/client`, поэтому **гипотетическое исправление** — импортировать
`SlotCore` из `@deepseek-ai/dsh-client-ui-slots/client` вместо корня. Это
соответствует тому, что `vitest.setup.ts:26-58` поднимает шим `window.__ModuleLoader__`
именно ради таких браузерных полу-пакетов. **Исправление НЕ вносилось** — задача
запрещает правку исходников; фиксирую как гипотезу, проверенную по API пакета, но не
применённую.

### 5.4 Статус прочих падений

Других красных прогонов в пакете нет: `1292 passed`, `1 skipped` (штатный
`DSH_POWER_SMOKE`-гейт). В репозитории красным было только `pnpm test:scripts` — и
только из-за отсутствия `bash` в PATH (см. 4.3), что лечится добавлением Git Bash в PATH.

---

## 6. Как добавить тест для новой фичи (конвенции репозитория)

### 6.1. Куда положить файл и как он будет подобран

* Файл — в `packages/dsh-task-board/tests/`, имя `<субъект>.spec.ts` (или `.spec.tsx`,
  если нужен React/JSX). Он будет подобран автоматически: `include:
  ['tests/**/*.{spec,test}.{ts,tsx}']` (`packages/dsh-task-board/vitest.config.ts:10`).
* Вспомогательные фикстуры (без `.spec.`) в том же каталоге допустимы — так уже
  сделано (`tests/workspace-fixture.ts`, `tests/form-sections.ts`,
  `tests/settings-card-harness.tsx`).
* Если тест трогает DOM — добавь первой строкой файла `// @vitest-environment jsdom`
  (среда по умолчанию в этом пакете — `node`; см. 1.3). Либо импортируй `shared/vitest.config.ts`
  — но для `dsh-task-board` действует его собственный конфиг.
* Тест не должен зависеть от DSH-исходников: «тестовые файлы не должны зависеть от
  fixture'ов из DSH-исходного чекаута» (`packages/AGENTS.md`, «测试纪律»).

### 6.2. Обязательная структура теста (BDD-контракт)

Гейт `scripts/test-standards.mjs` требует для файлов под `packages/` и `tests/`
**все шесть правил** (`isBusinessLane`, строки 98-104). Для **нового** файла базовая
линия нулевая → все правила применяются сразу, без исключений.

```ts
it('operator sees the board occupy the keyed main seat and a list row seat', () => {
  // Given the genuine slot registry the shell installs
  const { ctx, core, declare } = realCoreContext()
  declare()

  // When the board registers its panel
  const dispose = registerTaskBoardPanel(ctx, fakeController())

  // Then the registry holds one keyed main entry and one list row entry
  expect(main).toHaveLength(1)
  expect(main[0]!.options.key).toBe('task-board-sdv')

  dispose()
})
```

Требования по пунктам:

1. **Заголовок начинается с роли.** Допустимые роли (regex `BDD_ROLE_RE`, строка 130):
   `user | customer | admin | guest | operator | visitor | tenant | member`
   (регистр не важен). Заголовок должен читаться без открытия реализации.
2. **Тело называет предпосылку, действие и наблюдаемый исход** — маркеры `Given`,
   `When`, `Then` (проверяются по отдельности, все три обязательны;
   `GWT_MARKERS.every(...)`, строка 471).
3. **Время детерминировано.** Никаких `setTimeout`/`setInterval`/`sleep`/`delay`.
   Вместо них — `vi.useFakeTimers()` + `vi.advanceTimersByTime(...)` или ограниченный
   `waitFor` (строка 27-28).
4. **Никаких патчей графа модулей.** `vi.mock`, `vi.spyOn`, `jest.*`, `sinon.*`
   запрещены: внедряйте фейк-зависимость или работайте с реальным бэкендом
   (строка 29-31). Пример: `tests/native-panel-registry.spec.ts:39-66` собирает
   фейковый `ctx` с сервисом слотов.
5. **Утверждайте доменное состояние, а не число вызовов.** `toHaveBeenCalled` /
   `toHaveBeenCalledTimes` без какого-либо проверяющего значения — нарушение
   `call-count-only-assertion` (строки 37-38, 476-482).
6. **Никаких тавтологий.** `toBeDefined()` / `toBeTruthy()` / `not.toBeNull()` —
   тавтологические утверждения; запрещены (строки 39-40).

Если правило выполнить нельзя — на строке или в ведущем комментарном блоке файла пишется
маркер **`test-standards-allow: <причина>`** (строка 63); причина обязательна при ревью.

### 6.3. Куда именно положить тест по слою

| Что тестируете | Слой | Типичные файлы-образцы |
|---|---|---|
| Чистые правила (расписание, преобразование задач, иерархия подзадач) | `src/core/` | `tests/schedule.spec.ts`, `tests/tasks.spec.ts`, `tests/subtasks.spec.ts` |
| Леджер, runner, service, протокол, agent-инструменты | `src/`, `src/host/` | `tests/host-ledger.spec.ts`, `tests/host-runner.spec.ts`, `tests/host-service.spec.ts`, `tests/protocol.spec.ts`, `tests/agent-tools.spec.ts` |
| Браузерный UI и транспорт | `src/client/` | `tests/board-view.spec.tsx`, `tests/task-detail-panel.spec.tsx`, `tests/pending-verify.spec.ts` |
| Контракт внешних провайдеров | `src/core/extension.ts` + клиентская грань | `tests/extension-contract.spec.ts`, `tests/extension-sessions.spec.ts`, `tests/extension-launch.spec.ts` |

Правило размещения из `packages/dsh-task-board/AGENTS.md` («文件归属与测试»): изменения
леджера, протокола, runner'а, cron'а или питания **обязаны** сопровождаться
соответствующими юнит-тестами.

### 6.4. Обязательный чек-лист перед коммитом нового теста

```sh
cd D:\AI\DSH_Plugins\task-board-sdv\dsh-web

# 1. Целевой пакет
pnpm --filter @linxin666/dsh-client-ui-task-board-sdv typecheck
pnpm --filter @linxin666/dsh-client-ui-task-board-sdv test

# 2. Дисциплина тестов (жёсткий гейт на новый долг)
pnpm test:standards

# 3. Остальные репозиторные гейты
pnpm lint
pnpm docs:check
pnpm i18n:check
pnpm emoji:check
pnpm test:scripts
```

Если тест добавил **общий** модуль `shared/` — после правки источника:

```sh
pnpm sync-shared        # перегенерировать копии в пакетах
pnpm sync-shared:check  # убедиться, что дрейфа нет
```

Копии `shared/` в пакетах править руками **нельзя** (генерированный заголовок).

### 6.5. Про базовую линию

Если вы правите **старый** файл и снижаете в нём число нарушений — гейт напечатает
«ratchet-down available» и предложит `pnpm test:standards:write`. Это стоит сделать:
база (`scripts/test-standards-baseline.json`) — ровно тот механизм, который не даёт
долгу застыть навсегда. Но **не** делайте этого в том же коммите, где нарушений
добавилось: гейт падает на **росте** счётчика.

---

## 7. Приложение: файлы-первоисточники

| Что | Путь |
|---|---|
| Конфиг vitest пакета | `packages/dsh-task-board/vitest.config.ts` (21 строка) |
| Общий конфиг vitest | `shared/vitest.config.ts` (22 строки) |
| Setup пакета (генерируемый) | `packages/dsh-task-board/vitest.setup.ts` (99 строк) |
| Источник setup | `shared/vitest.setup.ts` |
| Тесты пакета | `packages/dsh-task-board/tests/` — 115 файлов |
| Манифест пакета | `packages/dsh-task-board/package.json` (111 строк) |
| Корневые скрипты | `package.json` (86 строк, `scripts` — строки 19-51) |
| Гейт дисциплины тестов | `scripts/test-standards.mjs` (679 строк) |
| База дисциплины | `scripts/test-standards-baseline.json` (19 299 B, 173 файла, 3753 нарушения) |
| Шарды CI | `scripts/test-shard.mjs` (355 строк) |
| Растч покрытия | `scripts/coverage-gate.mjs` (507 строк) |
| База покрытия | `scripts/coverage-baseline.json` (25 строк; `dsh-task-board` — строка 17) |
| Гейт документации | `scripts/verify-docs.mjs` (226 строк) |
| Гейт реестра | `scripts/verify-registry.mjs` (206 строк) |
| Гейт версий | `scripts/verify-version.mjs` (79 строк) |
| Аудит i18n | `scripts/i18n-audit.mjs` (608 строк; `dsh-task-board` — строка 62) |
| Аудит эмодзи | `scripts/emoji-audit.mjs` (195 строк) |
| Контракт inject | `scripts/inject-contract.test.mjs` (83 строки) |
| Контракт клиент-бандла | `scripts/client-bundle-contract.test.mjs` (47 строк) |
| Проверка рантайм-зависимостей | `scripts/runtime-deps-check.mjs` (129 строк) |
| Пин SDK хоста | `scripts/host-sdk-link.mjs` (352 строки) |
| Зеркалирование shared | `scripts/sync-shared.mjs` (370 строк) |
| Push-guard origin | `scripts/git-pre-push-guard.sh` (38 строк) |
| Push-guard gitlinks | `scripts/git-pre-push-gitlinks.sh` (94 строки) + тест `.test.mjs` (110 строк) |
| CI (PR-полоса) | `.github/workflows/ci.yml` (473 строки) |
| CI (Tier-2, nightly) | `.github/workflows/nightly.yml` (125 строк) |
| Правила тестов | `docs/development.md` (строки 30-53) |
| Правила пакетов | `packages/AGENTS.md` («测试纪律») |
| Правила пакета | `packages/dsh-task-board/AGENTS.md` («提交前检查», «文件归属与测试») |

**Проверенные внешние первоисточники (npm registry):**

* `https://registry.npmjs.org/@deepseek-ai/dsh-client-ui-slots/0.2.3-alpha.2` — манифест
  версии alpha.2 (`exports` без `./client`, `types: lib/types/index.d.ts`).
* Тарбол `https://registry.npmjs.org/@deepseek-ai/dsh-client-ui-slots/-/dsh-client-ui-slots-0.2.3-alpha.2.tgz` —
  распакован и проверен `lib/index.js` (`export { SlotCore, … }`).

---

## 8. Что осталось непроверенным

* **`pnpm coverage:check` не запускался** (Tier-2, инструментирование всего воркспейса
  занимает минуты и порождает артефакты в `%TEMP%`). Значения для `dsh-task-board`
  приведены из закоммиченной базы `scripts/coverage-baseline.json:17`, а не из свежего
  измерения.
* **`pnpm test:mount` (`scripts/e2e-mount.sh`) не запускался** — требует настоящего
  инстанса `dsh`; в рамках «не прерывать работающий DSH-сервис» (правило `dsh-web/AGENTS.md`)
  это не выполнялось.
* **`pnpm aggregate:check`, `pnpm libs:check`, `pnpm market:check` не запускались** —
  не относятся к области пакета и не менялись в этой сессии.
* **`pnpm lint` не запускался** в этой сессии (oxlint по всему воркспейсу); приведён по
  коду `ci.yml:133-134` и корневому `package.json:35`.
* **Причина падения `SlotCore` не исправлялась** — правка исходников запрещена задачей.
  Гипотеза об исправлении (импорт из подпути `/client`) проверена по API установленного
  пакета, но не применена и не прогнана.
