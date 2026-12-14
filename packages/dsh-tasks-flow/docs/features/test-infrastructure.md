# Тест-инфраструктура проекта: паспорт, проверка, bootstrap и доктор

Пути относительно `packages/dsh-tasks-flow/`. Живой контракт (design 2026-12-13 §4, T1–T4); решения — в [ноте владельца](../../../../.agents/notes/implemented/feature/2026-12-13-test-infrastructure-bootstrap.md). Запуск скрипта карточки и контракт отчёта — в [auto-verification](auto-verification.md).

## Паспорт теста (T1)

- Файл `.dsh-tasks-flow/test.json` в корне проекта: `command`, `reportPath`, необязательные `timeoutMinutes`, `runner`. Разбирает строго `parseTestPassport` (`src/core/test-passport.ts`).
- Читается **из базовой ветки** (`git show <base>:…`, `probeTestInfra` в `src/host/test-infra.ts`), не из рабочей копии: карточка не подменит свой тест незакоммиченным файлом (anti-tamper).
- Приоритет: паспорт > глобальные `testCommand` / `testReportPath` доски (`resolveTestSettings` в `src/host/test-runner.ts`); без паспорта действуют настройки доски. Приоритет действует и там, где доска судит карту, и там, где она судит базу: тест карты получает паспорт через `cardTestPassport` → `runCardTest` (`passport` в `CardTestRequest`), доктор — через `runDoctorBaseTest`. Проверка колонки Test, доктор и тест карты отвечают одному паспорту — карта не может висеть в «Тесте» с `not-configured`, когда проверка отвечает `ready` (дефект #286).
- Паспорт берётся только при `ready`: `missing` / `broken` / `no-code` карту не тестируют — сломанный паспорт чинит bootstrap, а не прогон карты, и тест карты остаётся на настройках доски.
- Каталог `/.dsh-tasks-flow/` спрятан ЛОКАЛЬНЫМ exclude (`.git/info/exclude`), поэтому в прогоне карты паспорт добавляется `git add -f`. Контракт отчёта прежний ([auto-verification](auto-verification.md)).

## Host-проверка (probe, T1)

Детерминированная, без модели: паспорт разбирается → `command` непуста → файл `runner` существует (если объявлен) → маркеры стека (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, …). Исходы `ready` / `missing` / `broken` / `no-code`. Триггеры: старт карты с `testMode != off`, cron доктора, кнопка «Проверить».

## Режим `testInfraMode` (T1, UI T4)

`auto` (умолчание) / `off`; per-workspace в volatile-конфиге Host (`resolveTestInfraMode` в `src/core/test-infra.ts`), не в репозитории. `off` гасит проверку и bootstrap. `no-code` → bootstrap не создаётся, в настройке подсказка; владелец может явно поставить `off`. Режим гасит проверку, держание запуска и доктора — но не приоритет паспорта: проект, объявивший свой тест в базовой ветке, тестируется им и при `off`.

## Bootstrap-карточка и очередь (T2)

- Probe `missing` / `broken` при `auto` → ОДНА корневая bootstrap-карточка на воркспейс: тип `task` (`NewTaskInput.boardOwned`, с провода не ставится), тег `test-infra-bootstrap`, английский бриф, `testMode: off`, изоляция `worktree`, `relatedTaskIds` на ожидающую карту. Дедуп: пока открытая (не `done`, не архив) есть, вторая не появляется (`openTestInfraBootstrap`).
- Ожидающая карта НЕ стартует: отказ кодом `test-infra`, ждёт в своей планировочной колонке. Седьмой колонки нет — ожидание это поле `TaskRecord.testInfraWait` плюс видимые метки (`src/core/test-infra-queue.ts`).
- Слияние bootstrap в базу (любая из четырёх точек settle/конфликт/после-теста/после-подтверждения в `host-service.ts`) перечитывает проб: `ready` → ждущие карты освобождаются (`clearTestInfraWaiting`) и стартуют обычно. Держание пропускают: `off`, `no-code`, неразрешимый проб.
- Доска файлы репозитория не пишет — только создаёт карту; работу делает прогон, который начинает человек.
- Бриф требует покрытия: проверки проекта накрывают весь его гейт-набор, незапускаемая на этом чекауте проверка отдаёт `skipped` с указанием чего не хватает, и ни один гейт не исчезает из отчёта. Причина: доска читает только отчёт, а отсутствующий пункт неотличим от зелёного, поэтому узкий набор проверок делает колонку «Тест» слепой, а не быстрой ([нота](../../../../.agents/notes/implemented/testing/2026-12-14-board-test-covers-the-ci-gate-set.md)).

## Тест-доктор (T3)

- Host-side cron per-workspace (`src/host/test-doctor.ts`, правила `src/core/test-doctor.ts`): `doctorCron` — 5 полей в зоне доски, умолчание ежедневно `0 3 * * *` (`resolveDoctorCron`); `doctorEnabled` — выключение флагом; режим `off` старше флага (`isDoctorActive`). 0 токенов, пока здорово.
- Тик: проб паспорта базы → при `ready` полный прогон на **оторванном чекауте базы** (`createBaseTestCheckout`, temp-checkout; рабочая копия не трогается) с тайм-аутом паспорта → разбор отчёта.- Красный (`failed`, `no-report`, `timeout`) и нерабочая инфраструктура (`missing`, `broken`) → РОВНО ОДНА открытая bug-карта с тегом `test-doctor` (бриф с отчётом и хвостом ≤4000, русский заголовок «Тест-доктор: …», `type: bug`, без `boardOwned`; запуск — человек), дедуп по открытой карте. Исход `error` — вина доктора: записывается, карт не создаёт.
- Здоровый тик карт не пишет и оставляет `lastDoctorResult` (`DoctorRunRecord`: время, исход, хвост) в памяти доски.
- Перезапуск Host: таймеры восстанавливаются из конфигурации, пропущенные тики не воспроизводятся, незавершённый прогон не додумывается (как `reconcileTestPhase`), тики воркспейса не накладываются.

## Данные и поверхности (T4)

- Источник истины — документ конфигурации Host (namespace `tasks-flow`): словари `testInfraMode`, `doctorCron`, `doctorEnabled` keyed по workspaceId (`src/index.ts`). `localStorage` — только вид. Watcher `sync()` при изменении `JSON.stringify([testInfraModes(), doctorCron(), doctorEnabled()])` зовёт `refreshTestDoctor()`: смена режима и расписания переставляют таймеры сразу.
- Методы Host для UI (без новой логики в клиенте): `testInfraStatus(id)`, `testDoctorStatus(id)`, `runTestDoctor(id)`, `refreshTestDoctor()`, `testInfraSnapshot()` — снимок по всем воркспейсам реестра. Транспорт: `GET {api}/test-infra` → `TasksFlowTestInfraSnapshot`; `POST {api}/test-infra/check?workspaceId=…` → `runTestDoctor`, ответ сразу. Хук `useTasksFlowTestInfra()` (best-effort) + `checkWorkspaceTestInfra(id)`.
- Тема «Тест-инфраструктура» (`TestInfraSettings.tsx`) в одном теле `TasksFlowSettingsBody.tsx`, которое рендерят обе поверхности (карточка плагинов и окно конфигурации): для воркспейса — режим `auto`/`off`, флаг и cron доктора, «Проверить», `lastDoctorResult`, подсказка `no-code`.
- Запись: `setTestInfraConfig(id, patch)` в контроллере идёт через `ConfigForm.mutate` вложенным путём (`['testInfraMode', ws]`, …); равное умолчанию значение снимается (`unset`). Плоские `CardActions` словари не несут, это единственный писатель per-workspace-конфигов.
- Метки карточек считаются на лету в `cardLabels` (`src/client/board/card-view.ts`): `card.label.waitingTestInfra`, `card.label.testInfraBootstrap`, `card.label.testDoctor`; в записи не хранятся.
- Проверка видна и в колонке Test: заголовок колонки несёт иконку-кнопку `TestInfraCheckIcon.tsx` — тот же хук `useTasksFlowTestInfra` и тот же вызов `checkWorkspaceTestInfra` (POST `…/test-infra/check`), что и кнопка «Проверить» в теме настройки; логика проверки в клиент не переезжает. Цвет — две стадии: зелёный, когда проб каждого затронутого воркспейса отвечает `ready`, красный иначе (в том числе пока снимок не прочитан). Воркспейсы — проекты карточек колонки, при пустой колонке — показываемые проекты. После клика снимок перечитывается, цвет обновляется без перезагрузки. Новый `data-dsh-part` не вводился (закрытый перечень): кнопка опознаётся по `data-state` и `title`.

Строки — в `en` (`src/client/locales.ts`) и в зеркале ru (`packages/dsh-i18n/src/client/ru/tasks-flow.ts`), гейт `pnpm i18n:check`. Без эмодзи.
