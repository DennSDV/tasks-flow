# Карточка 159 — «прогон упал» и «нет результата» на карточке, которая осталась в прогрессе

Исходный код плагина `tasks-flow` в этом репозитории **не хранится**: каталог `tasks-flow/`
(и вложенный клон `tasks-flow/tasks-flow-web/`) исключён из индекса этого репозитория
(`.gitignore`, строка `tasks-flow/`). Поэтому изменения этой карточки зафиксированы
в отдельном репозитории плагина, а этот файл — указатель на них.

- Репозиторий: `D:\AI\DSH_Plugins\tasks-flow\tasks-flow-web`
- Ветка: `tasks-flow/card-f850dc2c`
- Коммит: `3a1af6a7b` — «fix(tasks-flow): settle a run from the turn the host re-queued, not the first failed turn»

Что сделано (подробный контракт — в `D:\AI\DSH_Plugins\tasks-flow\docs\features\execution-runner.md`,
Agent Note — `tasks-flow-web/.agents/notes/implemented/bug-fix/2026-12-11-task-board-requeued-run-keeps-its-verdict.md`):

- дефект: карточка оставалась в колонке `running` с метками «прогон упал» и «нет результата», а в чате
  не было видно никакой ошибки — ни текста провала, ни его причины;
- причина: `HostExecutionRunner.inspect` брал вердикт прогона из **первого** `turn/end`, найденного в
  окне выполнения. Провайдерская ошибка заканчивает ход, а не прогон: хост переотдаёт тот же промпт
  (`source.kind === 'retry'`), сессия открывает следующий ход и работа делается. Доска же закрывала прогон
  по первому ходу и писала на карточку фразу о себе (`agent turn ended with an error`), в которой не было
  ни слова о причине;
- исправление: вердикт прогона выводит новый модуль `src/core/turn-verdict.ts` из всей истории ходов
  сессии. Первый ход самого прогона завершился успехом — прогон успешен (поздние ходы этой сессии
  принадлежат уже оператору). Первый ход провалился, а хост переотдал промпт — вердикт даёт последний
  `turn/end` после переотдачи. Первый ход провалился, переотдачи ещё нет, а код ошибки входит в
  переотдаваемый хостом набор (`RATE_LIMIT`, `SERVER`, `TIMEOUT`, `TRANSPORT`, `EMPTY_RESPONSE`,
  `STREAM_CLOSED`, `INVALID_TOOL_ARGUMENTS` — тот же, что в политике продолжения самого хоста) — провал
  удерживается `TURN_FAILURE_GRACE_MS` (120 секунд, отсчёт от момента провала по часам доски) и до
  истечения срока прогон не закрывается. Провал с причиной, которую хост не переотдаёт, становится
  вердиктом сразу;
- текст провала: прежняя формулировка `agent turn ended with an error` сохранена, а причина добавлена
  после неё (`agent turn ended with an error: RATE_LIMIT (429): provider is busy`) — карточка показывает
  причину, а не фразу о доске; прочие причины по-прежнему дают `agent turn ended without completing: <kind>`;
- часы доски: ширина удержания меряется по часам самой доски, которые runner получает через
  `TasksFlowRuntimeFaces.now` (`host-service.ts` передаёт `now: () => this.now()`); без этой грани
  используются часы хоста. Пока провал удерживается, runner помнит его (`HostExecutionRunner.failureHolds`)
  и не перечитывает историю молчащей сессии;
- покрытие: `tasks-flow-web/packages/dsh-tasks-flow/tests/turn-verdict.spec.ts` — 11 кейсов правил
  вердикта; `tasks-flow-web/packages/dsh-tasks-flow/tests/host-runner.spec.ts` — два кейса на стороне
  runner: прогон переживает провайдерский провал, который хост переочередил, и восстановимый провал
  удерживается, а затем называет причину;
- документы: `docs/features/execution-runner.md` и корневой `AGENTS.md` приведены в соответствие с
  новым поведением; owning Agent Note записан (с китайской парой и sidecar-хэшами), а запись
  1707-1708, вводившая предикат `nonCompletedTurnEnd`, обновлена и связана с ним.

Гейты: `pnpm --filter @local/dsh-tasks-flow exec tsgo --noEmit` — зелёный;
`packages\dsh-tasks-flow\node_modules\.bin\vitest.cmd run tests/turn-verdict.spec.ts tests/host-runner.spec.ts`
— зелёный (45 тестов); `node scripts/test-standards.mjs --check` — зелёный; `pnpm docs:check` — зелёный;
`pnpm i18n:check` — зелёный; `pnpm emoji:check` — зелёный.
Полный прогон пакета даёт 7 падений в `tests/extension-launch.spec.ts`, `tests/report-results.spec.ts` и
`tests/work-report-prompt.spec.ts`: они относятся к параллельной правке текста рабочего отчёта и
снимка промпта (незакоммиченная работа другой сессии) и к этой карточке не относятся — набор из
изменённых файлов этой карточки проходит целиком.
Изменение — только host-половина плагина: новое поведение дойдёт до запущенного сервиса DSH после
перезапуска сервиса.
