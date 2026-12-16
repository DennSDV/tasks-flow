# Набор тестов фазового воркфлоу карточки

Пути к файлам в этом документе указаны относительно каталога `packages/dsh-tasks-flow/`, если не сказано иное.
Подробный контракт этой возможности; краткая выжимка и ссылка на этот файл — в корневом `AGENTS.md`.

- Набор тестов фазового воркфлоу фиксирует **контракт пофазного воркфлоу карточки** так, чтобы каждый правильный путь был защищён от регрессии, а каждый известный дефект был пойман своим кейсом. Тесты дефекты не чинят: они утверждают, как доска обязана себя вести, и называют дефект в ожидании, если поведение пока не соответствует контракту. Источник контракта — документы возможностей [branch-isolation.md](branch-isolation.md), [auto-review.md](auto-review.md), [auto-verification.md](auto-verification.md), [test-review-gates.md](test-review-gates.md), [card-phase-interface.md](card-phase-interface.md), [run-results.md](run-results.md), [report-request.md](report-request.md), [host-registry.md](host-registry.md) и [browser-import.md](browser-import.md); матрица покрытия ниже совпадает с матрицей в описании фичи #102.

## Что покрывает набор

- Покрывается весь жизненный цикл карточки с включёнными гейтами: своя ветка и каталог внутри проекта → работа модели в каталоге карточки → ревью отдельной сессией с возвратом работы на доработку → синхронизация ветки карточки с базовой → тест проекта, который запускает сама доска → слияние в базовую ветку → `done`. Порядок фаз жёсткий: **ревью → синхронизация → тест → мердж**, колонка карточки выводится из фазы (`src/core/card-phase.ts`), а не хранится отдельно.
- Отдельно покрыта тестовая фаза целиком: зелёный тест кладёт в базу ровно то дерево, которое тестировали; красный тест базу не трогает и оставляет карточку в «Тесте»; отчёт, которого нет, — не зелёный и не красный; карточка без изоляции тестируется на текущей ветке, а рабочая копия оператора остаётся нетронутой; конфликт синхронизации решает модель в каталоге карточки, и повторного ревью после него нет; неразрешённый конфликт оставляет карточку человеку; база, уехавшая вперёд за время теста, слиянию не помешала.
- Отдельно покрыты ручные гейты (`manual`): карточка ждёт в колонке своего этапа, пока человек не подтвердит фазу; кнопка «Одобрить» активна только там, где действительно ждут человека; метки фаз вычисляются на лету и не хранятся.
- Отдельно покрыты результаты прогона: писать их умеет только инструмент `tasks_flow_report`, запись переживает закрытие прогона, слияние, ревью и браузерный импорт; карточка, потребовавшая отчёт, но не получившая его, проваливается с кодом `report-missing`.
- Отдельно покрыта персистентность: карточка, её изоляция, гейты, результаты и вердикты переживают перезапуск Host, файл реестра совпадает с памятью Host, а потерянная после перезапуска сессия фазы примиряется в явное состояние (молчание или `crashed`), а не остаётся вечным `pending`. Перезапуск Host не оставляет тестовую фазу без процесса: прерванный тест заканчивается исходом `no-report`, и карточка ждёт человека.
- Покрыта и карточка без изоляции: автоматические фазы ревью и теста у неё работают и доводят карточку до `done` самой (дефект #114).

## Как устроен стенд

Стенд — `tests/harness/workflow.ts` (карточка #103); сами кейсы его не собирают, а только вызывают `scenario()` и хелперы. Настоящая доска: `scenario()` поднимает карточку во временном git-репозитории (`tests/harness/repository.ts`: ветка `main`, один коммит, чистое рабочее дерево, identity внутри репозитория, глобальный конфиг машины не трогается), настоящий `HostTaskLedger` в отдельном временном каталоге (реальный файл, реальная запись, реальная блокировка) и настоящий `TasksFlowHostService` поверх него. Скриптуется только внешнее: DSH-хост (`tests/harness/fake-host.ts`: создаёт сессию и отдаёт её `cwd`, записывает промпты и вызовы инструментов, завершает сессию с выбранным исходом) и время (`tests/harness/clock.ts`: часы и таймеры доски двигаются и стреляются рукой; ожиданий по стенному времени и пауз нет, сети нет). Почему скриптуется только хост: правила доски — реестр, гейты, фазы, слияние, откат — это и есть проверяемое поведение; подмена их заглушкой проверяла бы заглушку вместо доски, а внешняя граница (сессии хоста и время) только задаёт события, на которые доска реагирует. Общие хелперы: `scenario()`, `startTheCardRun()` и `workOnTheCard()` (прогон карточки в её каталоге, коммит и отчёт), `review()` (вердикт фазы ревью через настоящий инструмент доски), `respond()` (ответ сессии), `poll()` (опрос доски так же, как её собственный таймер), `restart()` (перезапуск доски поверх того же файла реестра), `waitForCard()`, `waitForFile()` и `waitForPathToGo()` (ожидание наблюдаемого факта вместо пауз), `releaseTheTest()` (снятие удержания теста), `cleanup()` (снос временных каталогов, живых сессий и незакрытых блокировок не остаётся). Стенд не содержит ни одного утверждения о поведении — только оснастку; кейсы живут в отдельных файлах.

## Как запускать

Один файл спецификации (из каталога пакета `packages/dsh-tasks-flow/` или фильтром по пакету):

```sh
pnpm --filter @local/dsh-tasks-flow exec vitest run tests/workflow-isolation.spec.ts
```

Весь набор пакета, включая воркфлоу:

```sh
pnpm --filter @local/dsh-tasks-flow test
```

На Windows под PowerShell `pnpm` может молча вернуть код 0 и ничего не напечатать — вызывайте через `pnpm.cmd` или `cmd /c` (см. [docs/testing.md](../testing.md), раздел про окружение Windows).

## Правила написания кейса

- Кейс читается как Given/When/Then: `// Given` задаёт исходное состояние, `// When` — действие, `// Then` — проверяемый факт; заголовок начинается с роли (`operator`), имя по-английски читается как «что должно быть» — например, `operator sees the operator checkout untouched while the card branch merges back`. Тексты промптов, которые видит модель, — по-английски; описания кейсов и комментарии — по-русски. Форму проверяет `pnpm test:standards`.
- Один кейс — одно утверждение: проверка конкретного наблюдаемого факта (колонка, статус вердикта, содержимое ветки, файл на диске), а не «всё сразу». Составное утверждение контракта из матрицы фичи #102 распадается на несколько одно-ассершновных кейсов, и матрица ниже называет их все.
- Никаких гонок и пауз: порядок событий задан явно хелперами стенда (`respond` → завершение сессии → `poll`), время двигается только через зафиксированные часы.
- Известный дефект не пропускается и не «ожидаемо падает» молча: ожидание называет дефект («known defect: ...» в сообщении ассерта и в комментарии по-русски), кейс либо зелёный (дефект исправлен), либо красный с названием дефекта. Пропускать такой кейс (`it.skip`, условный ранний выход) запрещено — регрессия после исправления должна падать с внятным сообщением.
- Новый кейс обязан появиться в матрице покрытия ниже, а строка матрицы — указывать на существующий кейс; матрица и описание фичи #102 правятся вместе.

## Матрица покрытия: кейс воркфлоу → файл спецификации → имя кейса

Имена кейсов даны дословно, как они записаны в файлах (с префиксом роли `operator`, который требует `test:standards`); в матрице фичи #102 префикс опущен. Файл `tests/workflow-phase-recovery.spec.ts` не входит в матрицу #102 и покрывает восстановление фаз после перезапуска дополнительно.

### `tests/workflow-isolation.spec.ts` (карточка #104)

| Кейс воркфлоу | Имя кейса |
|---|---|
| Каталог карточки живёт внутри проекта | `operator sees the card checkout inside the project`; `operator sees the card checkout hidden from the operator tree` |
| Сессия карточки открыта в каталоге карточки | `operator sees the card run opened in the card checkout` |
| Базовая ветка не тронута до фазы слияния | `operator sees the base branch alone until the merge phase` |
| Слияние карточки не меняет чек-аут оператора (ИЗВЕСТНЫЙ ДЕФЕКТ, баг #111) | `operator sees the operator checkout untouched while the card branch merges back` |
| Конфликт разрешается моделью в каталоге карточки | `operator sees a merge conflict resolved inside the card checkout` |
| Неразрешённый конфликт не трогает базовую ветку, карточка ждёт человека | `operator sees the merge aborted without touching the base branch`; `operator sees the card wait for a person after an unresolved conflict`; `operator sees the card branch kept after an unresolved conflict` |
| Провалившийся прогон оставляет работу в ветке карточки | `operator sees the work kept on the card branch when the run fails`; `operator sees the base branch untouched when the run fails`; `operator sees the merge skipped when the run fails` |
| Ветка карточки удаляется только в `done` | `operator sees the card branch removed only when the card is done` |

### `tests/workflow-auto-review.spec.ts` (карточка #105)

| Кейс воркфлоу | Имя кейса |
|---|---|
| Слияние откладывается до вердикта | `operator sees the branch of the card held back from the base branch until the review speaks`; `operator sees the base branch carry none of the work while the review is pending`; `operator sees the card wait in the review column while its review runs` |
| Ревьюер — отдельная сессия `read-only` в каталоге карточки | `operator sees the reviewer open in the checkout of the card`; `operator sees the reviewer run in a session that never saw the work being written`; `operator sees the reviewer pinned read-only` |
| Переписка без инструмента вердиктом не считается | `operator sees a review that only speaks its verdict in prose counted as no verdict at all` |
| Молчание ревьюера — не одобрение | `operator sees a silent reviewer never approve the work` |
| Отклонение возвращает работу назад ровно один раз и в той же сессии | `operator sees a rejection send the work back into the session the work was made in`; `operator sees the work sent back exactly once`; `operator sees the rework reach the work session with the finding of the reviewer` |
| После доработки идёт второй раунд ревью | `operator sees the card reviewed a second time after the rework` |
| Второе отклонение финально | `operator sees a second rejection leave the card waiting for a person`; `operator sees a second rejection send the work back no more than once` |
| Одобрение сливает работу и двигает карточку | `operator sees the approval merge the branch of the card into the base branch`; `operator sees the card move on after the approval`; `operator sees the checkout of the card closed after the approval` |
| Бриф ревьюера несёт id карточки и ничего из работы | `operator sees the review brief name the card it judges, and nothing of the change` |
| Вердикт применяется только после конца сессии ревьюера (ИЗВЕСТНЫЙ ДЕФЕКТ, баг #113) | `operator sees the card claim no approval while the reviewer session is still running` |
| Каталог карточки живёт, пока жива сессия ревьюера (ИЗВЕСТНЫЙ ДЕФЕКТ, баг #113) | `operator sees the checkout of the card stay alive while its reviewer runs` |
| Авторевью работает и без изоляции (ИЗВЕСТНЫЙ ДЕФЕКТ, баг #114) | `operator sees an automatic review run on a card without isolation`; `operator sees the verdict stored on the card itself when the card has no isolation`; `operator sees the reviewer of a card without isolation open in the workspace of the card`; `operator sees the approval of a card without isolation move it on without a merge` |

### `tests/workflow-phase-order.spec.ts` (карточка #107, переписан под новую тестовую фазу)

| Кейс воркфлоу | Имя кейса |
|---|---|
| Колонка выводится из фазы | `operator sees a card that owes no phase finish in the done column` |
| Тест выключен — слияние сразу после ревью | `operator sees the card with the test off merge right after the review and land in done` |
| Зелёный тест кладёт в базу ровно проверенное дерево | `operator sees the green test put exactly the tested tree into the base branch` |
| Красный тест не трогает базу, карточка ждёт в «Тесте» | `operator sees a red test leave the base branch untouched with the card waiting in the test column` |
| Колонка меняется ДО запуска теста (баг #308) | `operator sees the card leave the review column before the board test starts` |
| Отчёта нет — не зелёный и не красный | `operator sees a test that wrote no report leave the card waiting, not green` |
| Ручной гейт теста держит карточку на синхронизированной ветке | `operator sees the manual test gate wait on the synchronized branch and the confirmation carry it home` |
| База уехала вперёд за время теста — слияние всё равно происходит | `operator sees the merge happen anyway when the base moved during the test` |
| Карточка без изоляции тестируется на текущей ветке, рабочая копия не тронута | `operator sees the card tested on the current branch with the working copy untouched` |
| Конфликт синхронизации решает модель, повторного ревью нет | `operator sees the model resolve the conflict in the checkout of the card, without a second review` |
| Неразрешённый конфликт оставляет карточку ждать | `operator sees a conflict the resolution did not settle keep the card waiting` |
| Метки фаз вычисляются и не хранятся | `operator sees the mark of a missing report` |

### `tests/workflow-phase-recovery.spec.ts` (восстановление фаз)

| Кейс воркфлоу | Имя кейса |
|---|---|
| Работа ничего не меняет — карточка всё равно синхронизируется, тестируется и закрывается | `operator sees a card whose work changed nothing synchronized, tested and closed by a green test` |
| Потерянная сессия ревью кончается сбоем | `operator sees the review phase end in a crash the card names` |
| Уцелевшая сессия ревью держит фазу открытой | `operator sees a review whose session survived the restart keep waiting` |
| Потерянное разрешение конфликта оставляет карточку ждать | `operator sees a lost conflict resolution leave the card waiting with its conflict` |
| Перезапуск Host не оставляет тестовую фазу без процесса | `operator sees the interrupted test leave no phase without a process` |
| Карточка ждёт человека, а не теста, который никто не запустит | `operator sees the card wait for a person rather than for a test nobody runs` |

### `tests/workflow-no-merge.spec.ts` (карточка, которой слияние запрещено)

| Кейс воркфлоу | Имя кейса |
|---|---|
| База не тронута прогоном карточки без слияния | `operator sees the base branch alone after the run of an experiment card` |
| Ветка и каталог карточки удаляются | `operator sees the card branch and its checkout gone after the run` |
| Карточка ждёт прочтения, слияние помечено как выброшенное | `operator sees the card wait in review with the merge marked as discarded` |
| Подтверждение оператора закрывает карточку без слияния | `operator confirming the review of an experiment card closes it` |
| То же и для карточки типа `research` | `operator sees a research card with isolation discarded as well` |
| Обычная карточка сливается как прежде | `operator sees an ordinary card merged back as before` |
| Провалившийся прогон оставляет карточку в `running` | `operator sees the card wait in running after a failed run of an experiment card` |
| Каталог карточки живёт внутри проекта | `operator sees the checkout of an experiment card inside the project` |
| Ответ карточки — это её отчёт | `operator sees the report of an experiment card as the result of the card` |

### `tests/workflow-run-results.spec.ts` (карточка #108)

| Кейс воркфлоу | Имя кейса |
|---|---|
| Только инструмент отчёта пишет результаты | `operator sees no run results on a card whose run never called the report tool`; `operator sees the report tool put a result on the card`; `operator sees the recorded result in the ledger file on disk` |
| Запись несёт сводку, шаги, файлы и коммиты | `operator sees a recorded result carry the summary, the steps, the files and the commits` |
| Каждый прогон добавляет свою запись | `operator sees every run of the card add its own result` |
| Правка, удаление и очистка работают | `operator sees an update rewrite the text of a recorded result`; `operator sees a delete remove one result from the card`; `operator sees a clear empty the whole history of the card` |
| Карточка без отчёта при `reportResults` проваливается с `report-missing` | `operator sees a card that owes a report fail its run with the report-missing code`; `operator sees a card that owes a report keep its column when the report is missing`; `operator sees the mark of a missing report on a card that owes one` |
| Карточка без `reportResults` по этой причине не проваливается | `operator sees a card that declined the report never fail for the missing one` |
| Результат переживает закрытие прогона (ИЗВЕСТНЫЙ ДЕФЕКТ, баг #112) | `operator sees the result stay on the card after the run settles`; `operator sees the result stay on the card after the review phase merged the branch` |
| Результат остаётся на карточке, а ревьюер читает его сам | `operator sees the reviewer sent to the card that holds what the run reported` |

### `tests/workflow-persistence.spec.ts` (карточка #109)

| Кейс воркфлоу | Имя кейса |
|---|---|
| Карточка переживает перезапуск доски | `operator sees the gates of the card after the Host restarted`; `operator sees the isolation of the card after the Host restarted`; `operator sees the run results of the card after the Host restarted`; `operator sees the phase verdict of the card after the Host restarted`; `operator sees the column of the card after the Host restarted`; `operator sees the ledger file hold the same card after the Host restarted` |
| Файл реестра совпадает с памятью Host | `operator sees the ledger file carry the card the Host holds in memory`; `operator sees the ledger file carry the current schema of the registry`; `operator sees every write of the board raise the revision of the ledger file` |
| Импорт не стирает историю карточки (ИЗВЕСТНЫЙ ДЕФЕКТ, баг #112) | `operator sees a browser import keep the run results of the card`; `operator sees a browser import keep the isolation of the card`; `operator sees a browser import keep the gates of the card`; `operator sees a second import of the same browser document change nothing`; `operator sees a browser import leave the cards it does not mention alone` |
| Примирение фаз после перезапуска (ИЗВЕСТНЫЙ ДЕФЕКТ, баг #115) | `operator sees a phase session lost across a Host restart not leave the card pending for ever`; `operator sees a card whose test came out red wait in the test column across a Host restart`; `operator sees a phase session that survived the Host restart keep waiting` |

### `tests/workflow-test-infra-bootstrap.spec.ts` (bootstrap тест-инфраструктуры, карточка T2)

| Кейс воркфлоу | Имя кейса |
|---|---|
| Карточка держится, bootstrap-карточка создаётся одна | `operator sees a card held and one bootstrap card created when the passport is missing` |
| Вторая карточка переиспользует открытую bootstrap-карточку | `operator sees a second held card reuse the open bootstrap card instead of creating another` |
| Слияние bootstrap-карточки освобождает очередь и стартует её | `operator sees the waiting card released and started once the bootstrap card merges` |
| Режим `off` пропускает запуск без проб-держания | `operator sees the workspace in the off mode start its run without a probe hold` |
| Проект без кода стартует обычно и не поднимает инфраструктуру | `operator sees the workspace with no code start its run and ask for no infrastructure` |

### `tests/workflow-test-passport.spec.ts` (паспорт проекта как тест карточки, баг #286)

| Кейс воркфлоу | Имя кейса |
|---|---|
| Тест карты идёт скриптом паспорта, а не пустой настройкой доски | `operator sees a card of a project that declares its test tested by that test` |
| Зелёный паспорт выпускает карту в `done` | `operator sees a card of a project that declares its test released by that test into done` |
| Режим `off` не отменяет объявленный проектом тест | `operator sees the workspace with the infrastructure check off tested by its passport too` |
| Подмена паспорта в ветке карты не меняет её судью (anti-tamper) | `operator sees the card that rewrites its own passport judged by the base branch script` |
| Ни паспорта, ни команды доски — прежний `not-configured` | `operator sees a project without a passport on a board without a command still read not configured` |

## Известные дефекты и какие кейсы их ловят

Каждый дефект назван в ожидании своего кейса; кейс при возврате дефекта падает с названием дефекта, а не пропускается. Карточки дефектов #111, #112, #113 и #115 закрыты (`done`), #114 открыта (`running`): на момент написания документа все пять дефектов уже исправлены в дереве, поэтому ловящие их кейсы зелёные и остаются в наборе как защита от регрессии.

- #111 — слияние меняет чек-аут оператора → `operator sees the operator checkout untouched while the card branch merges back` (`tests/workflow-isolation.spec.ts`). Исправление: [docs/features/branch-isolation.md](branch-isolation.md) (слияние и синхронизация идут во временных чекаутах, ветка двигается через `git update-ref`).
- #112 — результаты прогона пропадают → `operator sees the result stay on the card after the run settles` и `operator sees the result stay on the card after the review phase merged the branch` и `operator sees the reviewer sent to the card that holds what the run reported` (`tests/workflow-run-results.spec.ts`); `operator sees a browser import keep the run results of the card` (`tests/workflow-persistence.spec.ts`). Исправление: [docs/features/run-results.md](run-results.md) (запись карточки целиком — это слияние через `src/core/task-merge.ts`, а не замена).
- #113 — вердикт ревью применяется раньше времени → `operator sees the card claim no approval while the reviewer session is still running` и `operator sees the checkout of the card stay alive while its reviewer runs` (`tests/workflow-auto-review.spec.ts`). Исправление: [docs/features/auto-review.md](auto-review.md) (вердикт записывается в момент вызова и применяется в конце сессии ревьюера).
- #114 — автофазы не работают без изоляции → `operator sees an automatic review run on a card without isolation` и смежные кейсы без изоляции (`tests/workflow-auto-review.spec.ts`); `operator sees the card tested on the current branch with the working copy untouched` (`tests/workflow-phase-order.spec.ts`). Карточка дефекта ещё открыта; атрибут дефекта в ожидании сохранён, и кейсы уведомят о возврате дефекта именем.
- #115 — карточка застревает в «Тест» → `operator sees a phase session lost across a Host restart not leave the card pending for ever`, `operator sees a card whose test came out red wait in the test column across a Host restart` и `operator sees a phase session that survived the Host restart keep waiting` (`tests/workflow-persistence.spec.ts`); `operator sees the interrupted test leave no phase without a process` (`tests/workflow-phase-recovery.spec.ts`). Исправление: [docs/features/auto-verification.md](auto-verification.md) (потерянная сессия фазы и прерванный тест примиряются на старте Host).
- #286 — проверка говорит `ready`, а карточка висит в «Тесте» с «тесты не настроены» → `operator sees a card of a project that declares its test tested by that test` и `operator sees the card that rewrites its own passport judged by the base branch script` (`tests/workflow-test-passport.spec.ts`). Причина: тест карты разрешал настройки доски без паспорта (`boardTestSettingsOf` вместо `resolveTestSettings`), тогда как проб и доктор паспорт уже учили. Исправление: [docs/features/test-infrastructure.md](test-infrastructure.md), [docs/features/auto-verification.md](auto-verification.md).
