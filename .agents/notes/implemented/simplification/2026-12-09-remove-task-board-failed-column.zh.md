# Agent Note: 移除看板的「已失败」列

Status: implemented

部分取代 [看板获得测试列与评审列](../feature/2026-12-08-task-board-test-review-columns.md)：那份 note 留在活动树里，仍是测试与评审两个阶段、以及列集合形态的权威；它同时列出的「已失败」列没有了。

## 问题

看板有七列，其中一列——「已失败」——承载的意思站不住脚。运行失败时运行器把卡片放进这一列，于是这一列说的是「这项工作失败了」；手工移动也把卡片放进这一列，于是这一列又说的是「这项工作做不了」；看板把两种情形画得一模一样。落在「已失败」的卡片看起来是完结了，可操作者的规矩是：运行失败意味着「卡片还在工作，错误会在原地修好」——活儿没干完。决定「这个压根做不了」的是人，由他带着说明把卡片关进「已完成」。

于是这一列把两种不同的说法混在一起，而自动的那一种还是错的那一种：它在错误刚出现的那一刻就宣布工作完结，而真正的返工还没开始。板上还因此长出了同一个词的第二种读法：`ExecutionOutcome.failed`——一次运行的记录判定——它得留下，因为它是运行历史的真相，标签清理与闸门规则都读它。

## 决策

- **看板有六列。** `src/core/tasks.ts` 的 `TaskStatus` 是闭集 `backlog | todo | running | test | review | done`；`COLUMNS`、`ALL_STATUSES`、`MANUAL_STATUSES` 与 `ARCHIVABLE_STATUSES` 带着同样这六个成员，线上闸门、加载修复、手工移动菜单与归档闸门都从那里读它们。「已失败」列在核心里、在客户端里、在工具面上都没有了。
- **失败的一次运行不移动任何列。** `RUNNER_SETTLE_STATUSES` 是 `['done']`，而 `settledStatus` 对失败的结果返回卡片自己的状态，因此卡片留在运行器放它的地方——`running`。活儿还在干；错误在原地修。卡片只有两种方式算完结：一次成功的运行，或者人把它关进 `done`。
- **运行的判定保留原名。** `ExecutionOutcome` 仍然读作 `succeeded | failed | cancelled`。失败留在执行历史里，那才是它该在的地方；退役的只是*列*。
- **agent 工具面去掉 `move-failed`。** `tasks_flow_manage` 不再提供把卡片移进那列退役列的办法，`tasks_flow_list` 也不再接受它作为状态过滤值。工具说明用英语把这件事讲清楚——读它的是模型。
- **文案随之变化。** `board.status.failed`、`status.move.failed` 与 `card.subtasksFailed` 从 `zh`、`en`、`ru` 中移除，子任务汇总里的失败一项也一并去掉。
- **旧记录按值迁移，不按 schema 迁移。** 账本的存储格式不变，因此 schema 仍是 v18；只是被持久化的值 `failed` 不再合法。`src/core/tasks.ts` 的 `normalizePersistedStatus(status, hasOpenExecution)` 把退役的 `failed` 读作：卡片仍持有未结算的 execution 时是 `running`——工作在飞，错误会被修——其余情况是 `todo`。`src/core/store.ts` 在当前加载路径上应用它，`src/host-ledger.ts` 的 `migrateLegacyDocument` 在形状闸门*之前*应用同一个修复，因为那个退役的值会让闸门失败、赔上整份文档。
- **失败的一次运行不会让卡片变成「忙」。** 调度器原来的忙检查拒绝每一张在 `running` 的卡片。而一张自己的最后一次运行失败了的卡片保留列，却没有任何东西在飞，因此它不忙：`src/core/tasks.ts` 的 `lastRunFailed` 让调度器照常服务它的下一次出现。手工放在 `running` 或由外部运行放在那里的卡片仍然挡住调度器，因为有人正等着它。

## 备选方案

- **保留这一列，只让运行器不再写它。** 否决：那一列就只剩手工移动的卡片，于是它仍然在说「这项工作做不了」——恰恰是操作者留给人的那句话——而失败本身就得另找地方。板上会出现一列，它唯一的写者恰恰是最没有理由写它的人。
- **失败时把卡片移到 `todo`，而不是留在 `running`。** 否决：`todo` 是没人开始的活儿的队列，而刚跑失败的卡片是飞着的活儿——它的错误正在被修。把它放进 `todo` 会让看板声称返工还没开始，那跟「已失败」列讲的是同一种谎。
- **把这一列保留成运行历史的一个过滤视图或视图页。** 否决：看板本来就显示着运行判定——卡片的左侧色条、结果徽章与时间线都读 `execution.result`。同一件事的第二个表面，正是这两种意思当初走散的地方。
- **给这一列改名（「出错」「待修」）而不是移除。** 否决：改名只是让自动化继续做那个声明。操作者的规矩是运行本身不决定活儿完结；只有让这一列*不存在*，那个决定才真正消失。

## 后果

- 看板画出六列，选择器列出六列与各自的计数。
- 失败的一次运行仍然看得见是失败的运行——在卡片的色条上、在结果徽章里、在它的历史里——并且让卡片留在 `running`，因此操作者看到的是一张带着红色判定的在办卡片，而不是一张躺在架上的卡片。
- agent 表面没有办法把卡片移进一个不存在的列；模型若去要，工具自己的说明会告诉它没有这一列。
- 旧版本写下的账本照样无损加载：退役的值变成 `running` 或 `todo`，修复被写回磁盘，因此下一次保存时旧写法就从文件里消失了。
- 调度器会服务最后一次运行失败了的卡片，因此挂在 cron 规则上的卡片不会因为一次坏运行被永久搁置；运行仍开着、或是被手工放在 `running` 的卡片仍然挡住它的下一次出现。
- `ExecutionOutcome.failed` 在此前合法的地方仍然合法，因此运行历史、标签清理与闸门规则原封不动。

## 验证

- `packages/dsh-tasks-flow/tests/task-types.spec.ts` 钉住这个闭集与它的六个成员。
- `packages/dsh-tasks-flow/tests/host-ledger.spec.ts` 钉住迁移：一份仍写着退役列名的账本加载后，一张卡片在 `running`（它持有未结算的 execution）、另一张在 `todo`，修复被写回磁盘。
- `packages/dsh-tasks-flow/tests/card-gates.spec.ts` 与 `packages/dsh-tasks-flow/tests/test-review-columns.spec.tsx` 钉住失败的一次运行让卡片留在原处，以及列集合是六列。
- 门禁：`pnpm --filter @local/dsh-tasks-flow typecheck`、`pnpm --filter @local/dsh-tasks-flow test`、`pnpm --filter @local/dsh-tasks-flow build`、`pnpm docs:check`、`pnpm i18n:check`、`pnpm emoji:check`、`pnpm test:standards`。
