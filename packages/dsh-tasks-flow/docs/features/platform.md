# Платформа: питание и телеметрия

Пути к файлам указаны относительно `packages/dsh-tasks-flow/`. Живые правила [branch-isolation-наследника workflow.md](workflow.md) не касаются; темы здесь — удержание сна и собственный канал heartbeat. Смежные темы: [host-registry](host-registry.md) (реестр даёт причины удержания), [execution](execution.md) (сессии доски).

## Защита питания

- `preventIdleSleep` по умолчанию `false`. Удержание блокировки опирается **только на собственные причины этой доски**: `runningTasks` (сессии, открытые самой доской и подтверждённые по реестру как выполняющиеся; только id сессий на невыполненных execution этой доски; никогда — чужие доски и диалоги оператора), `pendingLaunches`, `armedSchedules`, и собственное неизвестное состояние (`sessionStateKnown=false`). Причин недостаточно — блокировка освобождается; при недостатке причин само «неизвестно» считается причиной: лучше держать блокировку, чем освободить её в разрыве.
- У каждой доски свой экземпляр `PowerInhibitor`: свой счётчик, метки причин, строка логов; владелец фиксирован `tasks-flow` (`DEFAULT_POWER_HOLDER`), пишется в acquired/released/failed и в `--who`/`--why` Linux `systemd-inhibit`. `updateReasons`/`release` трогают только своё состояние, никогда не очищают чужое удержание.
- Утверждения уровня ОС действуют на всю машину (idle block `systemd-inhibit`, `caffeinate -i`, `SetThreadExecutionState`): две доски удерживают одну машину одновременно — это ограничение платформы, не дефект; общий счётчик не вводится.
- Разрешено: macOS — только `/usr/bin/caffeinate -i -w <pid>`; Windows — только фиксированный PowerShell-helper из `SystemRoot` с `ES_CONTINUOUS | ES_SYSTEM_REQUIRED`; Linux — только lock `idle`/`block` у `systemd-inhibit` по абсолютному пути; запрашивать `sleep`, ингибитор дисплея или lid-switch нельзя.
- Helper: `shell: false`, фиксированные аргументы, независимость от PATH, ограниченный откат при сбое, очистка при выключении настройки, выгрузке плагина, выходе Host. Менять план питания или требовать права администратора нельзя. Вне поддержки (Linux без systemd-logind, прочие платформы) — только `unsupported` или видимая ошибка.

История решения: [own-idle-sleep-hold](../../../../.agents/notes/implemented/feature/2026-12-07-task-board-own-idle-sleep-hold.md).

## Канал телеметрии

- Пакет — самостоятельный продукт, не семейство `dsh-web-*`: анонимный heartbeat идёт по своему каналу `dsh-tasks-flow-telemetry-visitor` / `dsh-tasks-flow-telemetry-day:*` / `dsh-tasks-flow-telemetry-opt-out` (`src/client/telemetry-scope.ts`), не связанному с `dsh-web-ui-telemetry-*`; endpoint общий — `https://dsh-market.com/api/telemetry/event`. Общая реализация `shared/client/telemetry.ts` — источник истины (поведение scope семейства не меняется).
- Переключатель в разделе «Приватность и телеметрия» пишет только собственный opt-out ключ пакета; opt-out семейства остаётся глобальным выключателем всех каналов, DNT из браузера — равный приоритет.
- Однократная миграция `migrateFamilyTelemetryOptOut()`: переносит сохранённый opt-out семейства в собственный ключ (ранне отключивший телеметрию не должен тихо включиться здесь); visitor ID семейства не мигрируется — повторное использование равносильно слиянию личности. Однократность — ключ `dsh-tasks-flow-telemetry-migrated`.
- Контракт и регламент данных: [docs/telemetry.md](../../../../docs/telemetry.md).

История решения: [scoped-telemetry-channel](../../../../.agents/notes/implemented/feature/2026-12-07-scoped-telemetry-channel.md).
