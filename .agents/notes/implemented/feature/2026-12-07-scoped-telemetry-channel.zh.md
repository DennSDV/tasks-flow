# Agent Note：独立产品自有的遥测通道

Status: implemented

## Problem

[匿名安装遥测决策](2026-08-24-anonymous-install-telemetry.zh.md)里的匿名安装心跳给整个 `dsh-web-*` 家族一份浏览器侧身份：一个访客 ID、一组日标记、一个 opt-out 键。不属于家族的独立产品也继承了这份身份，因为共享报告器此前没有「自有通道」的概念。

彼此独立的产品共用一份浏览器侧身份，会带来两个后果：

- 持有服务端表的一方可以把独立产品的流量与家族的流量关联到同一个浏览器身份下，尽管两个产品毫无关系。
- 独立产品的所有者无法只关掉自己产品的遥测而不动家族看板的遥测，也无法保留家族开关不动、同时让自己的产品继续上报。一个 opt-out 键只能给出一个全局答案，而两个互不相干的所有者各自都需要这个答案。

一个独立发布的自有产品——自有 npm 名、自有加载器行、自有设置 namespace、自有 localStorage 命名空间——在遥测通道上同样需要这份隔离。

## Decision

共享报告器（`shared/client/telemetry.ts`，sync-shared 副本）引入 scope：`TelemetryScope` 描述一条通道的 `optOutKey`、`visitorKey`、`dayKeyPrefix` 与 `endpoint`。`FAMILY_TELEMETRY_SCOPE` 保留家族既有键，且仍是所有导出函数的默认参数，因此家族各包的行为逐字节不变。`createTelemetryScope(namespace)` 生成一条自有通道，键为 `dsh-<namespace>-telemetry-opt-out`、`dsh-<namespace>-telemetry-visitor` 与 `dsh-<namespace>-telemetry-day:`。

独立的 Tasks Flow 产品在 `TASKS_FLOW_TELEMETRY_SCOPE = createTelemetryScope('tasks-flow')`（`packages/dsh-tasks-flow/src/client/telemetry-scope.ts`）上上报。它的心跳载荷与边缘端点不变——仍是 `https://dsh-market.com/api/telemetry/event` 加包名——但浏览器侧身份、日计数与 opt-out 都是它自己的。它的设置卡新增「隐私与遥测」分区，其中开关只读写 `dsh-tasks-flow-telemetry-opt-out`，不碰其它键。

两个信号仍在所有通道之上：家族 opt-out 始终是全局总开关（在家族关掉遥测的浏览器上，任何通道都不上报，含自有通道），浏览器的 Do Not Track 信号同样抑制一切。自有通道自己的开关是额外的、独立的那个；家族开关打开时设置卡会说明这一点。

从家族通道迁到自有通道的产品必须一次性迁移已存的家族偏好：把家族 opt-out 复制到新通道自己的 opt-out 键（标记键 `dsh-tasks-flow-telemetry-migrated` 保证只做一次），这样早已关掉遥测的用户不会在家族开关后来被移除、或家族插件被卸载之后，发现这个产品开始上报。家族已存的 visitor ID 刻意不迁移——沿用它等于把两股流量重新放回同一个浏览器身份之下，正是自有通道要打破的东西。

契约写在 `docs/telemetry.md`；产品的 README 配对文件与包级 AGENTS.md 描述自己的键与开关。

## Alternatives considered

- 保留家族通道并把它写成一条公开的共享通道（变体 B）：产品所有者否决——他要求独立发布的产品遥测可单独关闭、单独识别。真正的家族成员仍用默认通道，因此本决策不触及它们。
- 给独立产品另立一个端点：否决。边缘端点是市场商店的 API，浏览器侧可关联的身份才是问题所在，另起一个端点在浏览器侧什么也没买到。隔离是浏览器侧的性质，靠键实现，不靠 URL。
- 把家族 visitor ID 迁进新通道：否决。它能让迁移前后的实例计数连续，但会恢复自有通道要打破的那份共享身份。每条通道一个全新 ID 是隔离的代价。
- 每次挂载都复制一次家族 opt-out，而不是只迁一次：否决。用户在新通道上自己的选择（重新打开）会在下一次页面加载时被家族状态覆盖；标记键让迁移成为一次性事件。

## Consequences

- 家族各包不受影响：它们的报告调用仍用默认 scope、仍用原来的键、行为不变。共享模块面向家族的那部分 API 没有变化。
- 同一浏览器上的两块看板现在显示各自的 visitor id 与各自的日计数；本变更的验收标准是关掉其中一块的遥测不影响另一块。
- 该产品的遥测在服务端聚合里被单独计数：同一个包名以另一个 visitor ID 到达，因此这个包的实例数历史序列在本次变更处不连续。
- 该产品的开关在自己的设置卡里可达，但家族 opt-out 已置位的浏览器在无论该开关处于什么状态时都不上报——设置卡如实说明这一点，而不是假装两者彼此独立。
