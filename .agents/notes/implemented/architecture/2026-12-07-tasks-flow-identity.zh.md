# Agent Note: Tasks Flow identity

Status: implemented

## Problem

本仓发布的看板插件最初是上游 task board 的一个分支。它对外的每一个标识都带着分支作者的缩写：npm 包名、加载器行 id、cordis 服务名、HTTP 前缀、八个模型可调用工具名、浏览器存储键、locale 与设置命名空间、面板 id、扩展席位、设置卡渲染钩子、磁盘上的注册表目录、系统提示词分段、代理令牌变量，以及包常量。见到这些名字的人读到的是「那个看板的一个变体」，而不是一件独立的产品，于是伸手去取上游包；产品从来没有以自己的名义出现过。

## Decision

插件名为 **Tasks Flow**（`tasks_flow`），它拥有的每一个标识都随这个名字走。重命名在插件自己的范围内是彻底的：源码里不再残留旧名、作者缩写或「board」的痕迹。

| 面 | 标识 |
| --- | --- |
| npm 包 | `@local/dsh-tasks-flow` |
| 包目录 | `packages/dsh-tasks-flow` |
| 加载器行 id（独立安装） | `ui-tasks-flow` |
| cordis 服务 | `tasksFlow` |
| HTTP 前缀 | `/api/tasks-flow` |
| 模型可调用工具 | `tasks_flow_list`、`tasks_flow_get`、`tasks_flow_create`、`tasks_flow_update`、`tasks_flow_set_parent`、`tasks_flow_run`、`tasks_flow_manage`、`tasks_flow_schedule` |
| 浏览器存储键 | `dsh.tasksFlow.v1`、`dsh.tasksFlow.v2.hostImported`、`dsh.tasksFlow.v2.sourceId`、`dsh.tasksFlow.v2.importRequestId` |
| locale 与设置命名空间 | `tasks-flow` |
| 面板 id | `tasks-flow` |
| 扩展席位 | `tasks-flow.detail.section`、`tasks-flow.settings.section`、`tasks-flow.card.decoration`、`tasks-flow.compose.section` |
| 设置卡渲染钩子 | `tasksFlowSettingsCard` |
| 磁盘注册表目录 | `$DSH_HOME/tasks-flow` |
| 系统提示词分段 | `plugin:tasks-flow`，在 `PLUGIN_TOOL_SECTION_ORDERS` 中顺序为 `205` |
| 代理令牌变量与头 | `DSH_TASKS_FLOW_PROXY_TOKEN`、`x-dsh-tasks-flow-proxy-token` |
| 包常量 | `TASKS_FLOW_PACKAGE = '@local/dsh-tasks-flow'` |
| 面向用户的标题 | `任务流` / `Tasks Flow` / `Поток задач` |

磁盘上的注册表随名字一起迁移：账本、调度器边车文件以及守护它们的锁从 `$DSH_HOME/task-board-sdv` 迁到 `$DSH_HOME/tasks-flow`，旧目录删除。新目录持有自己的锁，因此该插件从不与上游看板共用账本锁。

插件不拥有的标识保持原样，因为它们属于别的产品和别人已发布的行：

- 上游看板的包、行 id、服务名、HTTP 前缀、存储键与工具族（`@linxin666/dsh-client-ui-task-board`、`ui-task-board`、`/api/task-board`、`dsh.taskBoard.v1`、`task_board_*`）——本插件与那个产品并存，而不是取代它；
- 聚合包已发布的行 id `web-ui-task-board` 与家族子路径 `task-board`——已发布的聚合行 id 是老 profile 逐行覆盖的一部分，所以聚合包继续发布它一直发布的 id，独立安装的行则用新的 `ui-tasks-flow`；
- 共享 tool-surface 表里上游的段序 `'task-board': 200`，与新的 `'tasks-flow': 205` 并列。

`shared/` 下的共享副本及其 113 份消费者副本都是生成的：改共享源，再用 `scripts/sync-shared.mjs` 重新生成其余部分。

看板的语义根是 `data-dsh-plugin="tasks-flow"`；`packages/dsh-remote-web-ui` 的竖屏适配层把该根与上游看板的根一起在手机上隐藏：两块看板是同一类面向桌面的表面，手机镜像两块都不带。

## Alternatives considered

**Lanes、rhythm、nodes。** 放弃：三个名字都仍然是看板隐喻，其中 "lanes" 还与产品继承来的列隐喻冲突。属主否决了一切建立在 "flow" 一词上的名字，直到选定 "tasks flow"；最终名字把主语（任务）放在隐喻前面。

**开发者味的 flow 名（`dev_flow`、`develop_flow`、`tasks_flow`）。** 放弃：前两个宣称了插件并不拥有的工作流角色。

**保留缩写后缀。** 放弃：这正是本次重命名要消除的关联——读者仍会把产品归到上游看板名下。

**连上游标识一起改（行 id、聚合子路径、另一个看板的工具族）。** 放弃：那些标识属于上游产品和别人 profile 里已发布的行；在那里改名会破坏无关的安装，也不是本插件有权做的决定。

**只改 npm 包名的表面重命名。** 放弃：产品仍会发布 `task_board_sdv_*` 工具与 `task-board-sdv` 注册表目录，关联会留在用户真正遇到的每一个地方。

## Consequences

profile 用 `dsh plugin --profile <name> add link:<repo>/packages/dsh-tasks-flow` 安装本插件，挂载一行 id 为 `ui-tasks-flow` 的加载器行。八个模型可调用工具以 `tasks_flow_*` 可达；旧名字不再发布任何东西。

曾在旧身份下跑过的安装，只有经过那次显式的目录迁移才保留看板数据；全新安装在 `$DSH_HOME/tasks-flow` 里从空账本开始。该插件在这个目录里写自己的账本锁，因此两个看板——本插件与上游看板——可以在同一个 home 里并存。

聚合包继续发布 `web-ui-task-board` 与 `task-board`，老 profile 的逐行覆盖因此仍能解析；移动的只有独立安装的行 id 以及插件自己拥有的东西。读者若在包源码里 grep 旧名、缩写或旧工具前缀，除了记录旧名的历史 Agent Note 与归档文档之外一无所获。
