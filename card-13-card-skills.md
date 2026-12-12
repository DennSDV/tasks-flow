# Карточка 13 — выбор скилов для выполнения карточки

Работа по карточке `f159606d-653c-4a7f-8a3c-5594cf5b232f` («Выбор скилов для
выполнения задачи»): карточка называет скилы, которые прогон обязан загрузить,
и каждый запуск получает в промт явную инструкцию грузить их инструментом
`skill` до начала работы.

## Где что лежит

Исходный код плагина `tasks-flow` в этом репозитории **не хранится**: каталог
`tasks-flow/` (и вложенный клон `tasks-flow/tasks-flow-web/`) исключён из индекса
этого репозитория (`.gitignore`, строка `tasks-flow/`). Поэтому изменения этой
карточки зафиксированы в отдельном репозитории плагина, а этот файл — указатель
на них.

- Репозиторий кода: `D:\AI\DSH_Plugins\tasks-flow\tasks-flow-web`
- Ветка кода: `tasks-flow/card-f159606d`
- Коммиты кода:
  - `52bd37e9a` — «feat(tasks-flow): let a card name the skills its runs must load»
  - `db9a90d4c` — «fix(tasks-flow): read the skill roster in the project and preset the run would use»

Подробный контракт возможности — в `D:\AI\DSH_Plugins\tasks-flow\docs\features\card-skills.md`
и в строке корневого `AGENTS.md` того же каталога (оба файла лежат вне индекса
git — каталог `tasks-flow/` исключён из него целиком).

## Что сделано

- поле карточки: список имён скилов (`TaskRecord.skills`, kebab-case, не больше
  8 на карточку). Доска ничего не грузит и не оценивает — она хранит имена и
  сообщает их промту запуска;
- выпадающий список: в правой колонке окна карточки, множественный выбор (панель
  остаётся открытой, у каждого пункта своя отметка). Список — **факт Host**:
  реестр скилов развёртывания, прочитанный в области действия пресета, который
  прогон карточки использовал бы (`ctx.agentPresets.acquireScope(mode)`), и в
  каталоге проекта карточки. Область пресета берётся на время чтения и
  возвращается сразу после него; пресета, которого в развёртывании нет, не ломает
  чтение — читается глобальный слой. Браузер никогда не придумывает скил: список
  приходит маршрутом `GET /api/tasks-flow/skill-catalog`;
- промт запуска: отдельная секция перед телом карточки — «загрузи каждый из них
  инструментом `skill` ДО того, как начнёшь работать, и следуй их инструкциям»,
  затем строка на каждый скил. Карточка без скилов получает побайтово прежний промт;
- шлюз на линии (`protocol.ts`): на создании и обновлении принимается только
  хорошо сформированный список; пустой список не передаётся — очистка выражается
  отсутствием поля при создании и явным `null` при обновлении. Загрузочная починка
  в `store.ts` чинит сохранённый список и очищает поле, когда не остаётся ничего
  годного. Импорт и экспорт карточки переносят список вместе с карточкой;
- скилы не наследуются фичей: настройки фичи — это значения по умолчанию для её
  задач, а список скилов — решение самой карточки, поэтому у фичи выпадающего
  списка скилов нет;
- скил, который карточка называет, но которого больше нет в списке развёртывания,
  остаётся видимым и помеченным: карточка всё ещё велит его грузить, и оператор
  должен видеть, что скила нет, а не наблюдать, как выбор исчез;
- локали: ключи `exec.skills.*` добавлены в `en`-словарь плагина и в `ru`-словарь
  `packages/dsh-i18n`;
- тесты: `packages/dsh-tasks-flow/tests/skill-selection.spec.ts` (25 кейсов) и
  `packages/dsh-tasks-flow/tests/skill-picker-ui.spec.tsx` (4 кейса).

## Файлы кода (пути от корня монорепозитория `tasks-flow-web`)

- `packages/dsh-tasks-flow/src/core/skill-selection.ts` (новый)
- `packages/dsh-tasks-flow/src/core/tasks.ts`
- `packages/dsh-tasks-flow/src/core/use-cases/task-update.ts`
- `packages/dsh-tasks-flow/src/core/store.ts`
- `packages/dsh-tasks-flow/src/protocol.ts`
- `packages/dsh-tasks-flow/src/host-runner.ts`
- `packages/dsh-tasks-flow/src/host/skill-catalog.ts` (новый)
- `packages/dsh-tasks-flow/src/host-service.ts`
- `packages/dsh-tasks-flow/src/host-routes.ts`
- `packages/dsh-tasks-flow/src/index.ts`
- `packages/dsh-tasks-flow/src/client/skill-catalog.ts` (новый)
- `packages/dsh-tasks-flow/src/client/board/SkillPickerField.tsx` (новый)
- `packages/dsh-tasks-flow/src/client/board/ActionMenu.tsx`
- `packages/dsh-tasks-flow/src/client/board/TaskDetail.tsx`
- `packages/dsh-tasks-flow/src/client/locales.ts`
- `packages/dsh-i18n/src/client/ru/tasks-flow.ts`
- `packages/dsh-tasks-flow/tests/skill-selection.spec.ts` (новый)
- `packages/dsh-tasks-flow/tests/skill-picker-ui.spec.tsx` (новый)

## Гейты (из корня `tasks-flow-web`)

- `pnpm --filter @local/dsh-tasks-flow test` — зелёный (239 файлов, 2989 тестов);
- `pnpm --filter @local/dsh-tasks-flow typecheck` — зелёный;
- `pnpm --filter @local/dsh-tasks-flow build` — зелёный;
- `pnpm test:standards` — «OK: no file gained violations»;
- `pnpm docs:check` — «all documentation gates passed»;
- `pnpm i18n:check` — «OK: 13 namespaces, 1772 en keys, 1772 ru keys» (предупреждения
  о CJK в host-половине — прежние, к правке не относятся);
- `pnpm emoji:check` — «OK: 2804 hand-written file(s) scanned, no pictographs».

## Что не сделано и что не проверено

- в браузере не проверено: Web GUI на `127.0.0.1:3080` отдаёт 401 и требует токен
  входа хоста, которого в сессии агента нет; живой выбор скила и вид выпадающего
  списка не наблюдались;
- не проверено против живого развёртывания: список скилов читается через реестр
  хоста, а не через настоящий запуск скила;
- не сделано: наследование списка скилов от фичи к её задачам; выбор скилов в
  форме создания карточки (сейчас только в окне готовой карточки);
- сервис DSH не перезапускался: изменение затрагивает browser-половину плагина,
  достаточно `pnpm --filter @local/dsh-tasks-flow build` и обновления страницы.
