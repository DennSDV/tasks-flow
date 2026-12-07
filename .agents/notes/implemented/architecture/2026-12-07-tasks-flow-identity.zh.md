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
| 聚合行 id | `web-ui-tasks-flow` |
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
| agent 预设 id | `tasks-flow-dispatcher` |
| 面向用户的标题 | `任务流` / `Tasks Flow` / `Поток задач` |

磁盘上的注册表随名字一起迁移：账本、调度器边车文件以及守护它们的锁从 `$DSH_HOME/task-board-sdv` 迁到 `$DSH_HOME/tasks-flow`，旧目录删除。新目录持有自己的锁，因此该插件从不与上游看板共用账本锁。

插件不拥有的标识保持原样，因为它们属于别的产品和别人已发布的行：

- 上游看板的包、行 id、服务名、HTTP 前缀、存储键与工具族（`@linxin666/dsh-client-ui-task-board`、`ui-task-board`、`/api/task-board`、`dsh.taskBoard.v1`、`task_board_*`）——本插件与那个产品并存，而不是取代它；
- 上游聚合包已发布的行 id `web-ui-task-board`——它属于上游聚合包，而加载器行 id 活在同一个全局 id 空间里：复用它的分支会让两个聚合包相撞，后来的行静默胜出，其中一块看板从插件列表里消失。因此本分支发布自己的聚合行 id：`web-ui-tasks-flow`（见上表）；
- 家族子路径 `task-board`——这是让 #1901 之前的 profile 行仍能解析的兼容导出；如今没有任何行挂在它下面，它也不代表任何 id。聚合把它登记为退役家族（`retiredPlugins`），于是老 profile 里指名上游看板包的那一行按静默 no-op 处理，而不是记成一次降级的导入失败；
- 共享 tool-surface 表里上游的段序 `'task-board': 200`，与新的 `'tasks-flow': 205` 并列。

浏览器存储键同样被分开。上游看板的 `dsh.taskBoard.v1` 留在上游看板那里：本插件既不读也不写它——一个浏览器 origin 只有一个 `localStorage` 命名空间，共用键会让两块看板互相覆盖任务文档，并把对方的卡片导入自己的账本。本插件自己的键是 `dsh.tasksFlow.v1`（`packages/dsh-tasks-flow/src/core/store.ts`），一次性导入的记账在 `dsh.tasksFlow.v2.*` 下（`packages/dsh-tasks-flow/src/client/host-api.ts`）。

`shared/` 下的共享副本及其 113 份消费者副本都是生成的：改共享源，再用 `scripts/sync-shared.mjs` 重新生成其余部分。

看板的语义根是 `data-dsh-plugin="tasks-flow"`；`packages/dsh-remote-web-ui` 的竖屏适配层把该根与上游看板的根一起在手机上隐藏：两块看板是同一类面向桌面的表面，手机镜像两块都不带。

## 隔离契约

一个 profile 里同时装着两块看板是常态而不是意外，因此两块看板的边界写在模型会读到的地方。

模型可见的工具面自报家门。八个 `tasks_flow_*` 工具的描述都以本看板的名字、npm 包名与账本路径开头（`Tasks Flow`、`@local/dsh-tasks-flow`、`$DSH_HOME/tasks-flow/ledger-v2.json`），并说明同一个 profile 里可能还装着另一块看板、用它自己的工具族服务（上游看板用 `task_board_*`），两块看板的卡片互相不可达。`tasks_flow_list` 的看板汇总与 `tasks_flow_get` 的结果带同样三个字段，因此即使结果是空的，这次应答也点明了自己来自哪块看板。

本看板不拥有的卡片 id 会被点名拒绝。拒绝文案是「no card with id X on the Tasks Flow board (plugin …, ledger …)」，说明本看板只认自己拥有的卡片，并要求用拥有该卡片的那块看板的工具去处理，绝不在这里复制一份。`tasks_flow_create` 在建卡之前就拒绝未知的 `parentId`，因此子任务建在拥有其父卡的那块看板上；它的描述里也写明了「别板卡片绝不在此重建」这条规则。

这些字符串的唯一事实源是 `packages/dsh-tasks-flow/src/core/board-identity.ts`。

### 为什么闸门在模型可见这一层

宿主没有给出「某个会话由哪块看板发起」这一通道：dsh-session 的 `SessionOrigin` 只允许 `subagent` 与 `side`，会话头不带插件标记，`session/list` 也不带看板身份。因此宿主层的机械闸门无法区分「这个 agent 在为另一块看板干活」与「这个 agent 在普通对话里干活」。可执行的一层只剩模型读得到的看板身份，契约由 `packages/dsh-tasks-flow/tests/agent-tools.spec.ts` 的用例固定。

## Alternatives considered

**Lanes、rhythm、nodes。** 放弃：三个名字都仍然是看板隐喻，其中 "lanes" 还与产品继承来的列隐喻冲突。属主否决了一切建立在 "flow" 一词上的名字，直到选定 "tasks flow"；最终名字把主语（任务）放在隐喻前面。

**开发者味的 flow 名（`dev_flow`、`develop_flow`、`tasks_flow`）。** 放弃：前两个宣称了插件并不拥有的工作流角色。

**保留缩写后缀。** 放弃：这正是本次重命名要消除的关联——读者仍会把产品归到上游看板名下。

**连上游标识一起改（行 id、聚合子路径、另一个看板的工具族）。** 放弃：那些标识属于上游产品和别人 profile 里已发布的行；在那里改名会破坏无关的安装，也不是本插件有权做的决定。

**本分支沿用上游聚合行 id `web-ui-task-board`。** 属主于 2026-12-07 否决，理由是结构性的而非表面的：聚合行 id 不是插件拥有的名字，而是加载器全局 id 空间里的一个位置，上游聚合包正把那个位置留给上游看板。占用它的分支会让两个聚合包相撞——后来的行静默胜出、不报错，其中一块看板从插件列表里消失。本分支的聚合包因此把看板挂在 `web-ui-tasks-flow` 下（`packages/dsh-web-all/aggregate.yml` 的 `familyIds:`），设置面早已把这个 id 解析到 `tasks-flow` 命名空间。

**只改 npm 包名的表面重命名。** 放弃：产品仍会发布 `task_board_sdv_*` 工具与 `task-board-sdv` 注册表目录，关联会留在用户真正遇到的每一个地方。

**去改上游看板的工具描述。** 放弃：上游包是第三方安装（`@linxin666/dsh-client-ui-task-board`），不属于本仓；而且 profile 必须在那个包升级或缺席时继续可用。

**建一个两块看板共同查询的看板注册表。** 放弃：那会让一块看板看见另一块的卡片，正是隔离要防的耦合。契约是单向的：每块看板自报家门，谁也不读谁。

**按调用会话的来源做闸门。** 放弃：宿主层没有这个信号（见上），靠猜的闸门要么拒掉普通对话里正当的建卡，要么放过异板的卡片。

**按卡片标题猜。** 放弃：标题既不唯一也不归本看板所有，按标题匹配会拒掉正当的工作。

## Consequences

profile 用 `dsh plugin --profile <name> add link:<repo>/packages/dsh-tasks-flow` 安装本插件，挂载一行 id 为 `ui-tasks-flow` 的加载器行。八个模型可调用工具以 `tasks_flow_*` 可达；旧名字不再发布任何东西。

曾在旧身份下跑过的安装，只有经过那次显式的目录迁移才保留看板数据；全新安装在 `$DSH_HOME/tasks-flow` 里从空账本开始。该插件在这个目录里写自己的账本锁，因此两个看板——本插件与上游看板——可以在同一个 home 里并存。

聚合包把自己的看板挂在 `web-ui-tasks-flow` 行 id 下，于是本分支的聚合包与上游聚合包可以并排安装：两块看板各有自己的行、自己的标题和自己的开关。家族子路径 `task-board` 仍作为兼容壳导出，让 #1901 之前的 profile 行仍能解析；它是展示用的标签，不是任何行挂载的 id。读者若在包源码里 grep 旧名、缩写或旧工具前缀，除了记录旧名的历史 Agent Note 与归档文档之外一无所获。

在这条契约落地之前，两个工具族的描述逐字节相同，会话提示里没有任何一句话说某个工具服务的是哪块看板。上游看板发起的一次运行让 agent 去找它那张子卡；agent 问的是这一块，拿到空账本，于是把卡片重建在这里——一份没有关联的副本，之后任何工具调用都找不到它，原卡也因此丢了这次运行产出的报告。契约消除的正是这条机制：看板在 agent 不得不猜之前先自报家门，而本看板不拥有的卡片 id 会被带着看板名的拒绝挡回去。
