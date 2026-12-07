# Agent Note: The task board runs as the SDV fork with its own identity

Status: implemented

Superseded by: [the Tasks Flow identity](2026-12-07-tasks-flow-identity.md) — 插件身份不再带作者缩写：现在是 `@local/dsh-tasks-flow`，行 id `ui-tasks-flow`，服务 `tasksFlow`，席位 `tasks-flow.*`，工具 `tasks_flow_*`，HTTP 前缀 `/api/tasks-flow`，注册表目录 `$DSH_HOME/tasks-flow`。下面的「与上游共存」决策依然成立：看板保留自己的身份。

## Problem

本仓是上游 `dsh-web` monorepo 的一个分支：它不替换上游看板，而是在上游看板旁边再跑一块自己的看板。上游看板的身份写死在它拥有的每一处表面上：npm 包名 `@linxin666/dsh-client-ui-task-board`、独立安装行 id `ui-task-board`、cordis 服务 `taskBoard`、席位命名空间 `task-board.*`、八个模型可见工具 `task_board_*`、locale 与 settings 命名空间、HTTP 路由前缀 `/api/task-board`、磁盘上的账本目录，以及提示词公告段 `plugin:task-board`。同一个 profile 里复用其中任何一个名字都会与上游包相撞：loader 行 id 活在全局 id 空间里，cordis 服务在一个上下文里只注册一次，两块看板还会争抢同一个账本文件。

分支还需要自己的 registry 坐标，因为上游坐标在 npm 上已被占用，fork 无法覆盖发布。

## Decision

- **看板包是 `@linxin666/dsh-client-ui-task-board-sdv`。** npm 作用域与 `dsh-` 前缀规则照旧；`-sdv` 后缀正是让这个包能与上游看板并存安装的原因。包目录仍是 `packages/dsh-task-board`——目录名不是发布坐标，改名只会让仓内每条路径无谓地翻面。
- **独立安装行 id 是 `ui-task-board-sdv`。** 它必须在 loader 的全局 id 空间里唯一，上游写法不可用。聚合行 id 仍是 `web-ui-task-board`：`packages/dsh-web-all/aggregate.yml` 用 `familyIds:` 映射把两者解耦（`ui-task-board-sdv` -> `web-ui-task-board`），因此已发布的聚合行保持原样，老 profile 无需迁移。
- **cordis 服务是 `taskBoardSdv`。** host 与浏览器半区各以该名发布，提供方按 `TASK_BOARD_API_VERSION = 1` 常量协商。写给 `taskBoard` 的提供方因此不可能误挂到本看板。
- **席位命名空间是 `task-board-sdv.*`。** 四个提供方席位是 `task-board-sdv.detail.section`、`task-board-sdv.settings.section`、`task-board-sdv.card.decoration` 与 `task-board-sdv.compose.section`；跨包扩展只声明这些键，不 value import 看板。
- **模型可见工具是 `task_board_sdv_*`。** 八个工具的语义与上游一一对应：`task_board_sdv_list`、`task_board_sdv_get`、`task_board_sdv_create`、`task_board_sdv_update`、`task_board_sdv_set_parent`、`task_board_sdv_run`、`task_board_sdv_manage`、`task_board_sdv_schedule`。
- **locale 与 settings 命名空间都是 `task-board-sdv`。** `packages/dsh-i18n` 里的第三语言 ru 字典与设置桥白名单都按分支的命名空间建键，因此一个 profile 同时跑两块看板时，每块各有自己的设置卡与字典。
- **HTTP 路由前缀是 `/api/task-board-sdv`**，账本落在 `$DSH_HOME/task-board-sdv/`（`ledger-v2.json`、`ledger-v2.lock`、`scheduler-v2.json`）。一个 profile 里的两块看板因此各持一份独立账本，不争单写入者锁。
- **提示词公告段是 `plugin:task-board-sdv`**，工具指引带序号取 `205`，紧跟上游看板的 `200`，于是同一 profile 里的两块看板不共享公告顺序。
- **wire 方法名带分支后缀。** 远端桥面调用 `board.sdv.snapshot`、`board.sdv.options` 与 `board.sdv.apply`，变更主题是 `board.sdv.changed`。宿主能力面的**成员**（`snapshot()`、`apply()`、`changed()` 与各 `*Error`）保留原名：那是看板自己的对象 API，不是 wire 协议。

## Alternatives considered

- **把包目录也改名为 `packages/dsh-task-board-sdv`。** 否决：目录名不是发布坐标，这次改名会牵动仓内每条路径、聚合清单、同步清单、文档表格以及覆盖率与分片表，却换不来任何运行时收益。分支身份由发布名承载就够了。
- **保留上游包名、靠版本号区分发布 fork。** 否决：npm 坐标按包名唯一，fork 永远装不到上游看板旁边；而分支存在的全部意义就是共存。
- **保留上游服务名 `taskBoard`，只靠行 id 区分两块看板。** 否决：cordis 服务在一个上下文里单实例，第二次注册必然相撞，其中一块看板挂不上来。服务名才是真正的隔离手段。
- **改上游看板的名字，把名字让给分支。** 否决：上游坐标属于上游仓库与已经装了它们的用户；分支是后来者，理应让出名字。

## Consequences

- 上游看板与本分支可以装在同一个 profile 里：包名、行 id、服务、席位命名空间、工具名、locale 命名空间、settings 命名空间、HTTP 前缀、账本目录与提示词带各自独立。
- 聚合保持已发布的行 id，因此按上游聚合写下的 profile 解析到同样的行，只是每行指向的包换了。
- 扩展要挂到本看板，必须面向 `taskBoardSdv` 与 `task-board-sdv.*` 席位；上游扩展包面向 `taskBoard` 与 `task-board.*`，因此它们服务不了本分支。
- `packages/dsh-i18n` 只镜像分支的命名空间；`packages/dsh-web-settings` 把分支的包名、行 id 与命名空间解析到 `task-board-sdv`。

## Testing

- `packages/dsh-task-board` 自带的测试套件钉住分支的服务名、席位键、工具名、路由前缀与账本目录（`pnpm --filter @linxin666/dsh-client-ui-task-board-sdv test`）。
- `packages/dsh-i18n/tests/i18n-apply.spec.ts` 钉住 `task-board-sdv` 命名空间；`packages/dsh-web-settings/tests/allowlist.spec.ts` 钉住分支的别名解析。
- `node scripts/aggregate.mjs --check` 钉住聚合行 id 与它的 `familyIds:` 映射。
