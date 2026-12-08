# Agent Note: A run reads one report instruction

Status: implemented

> Note: This decision partially supersedes [a card asks its run to report the result](2026-12-08-task-board-report-request.zh.md): the card-level prompt section that note described is gone, and the card's request now decides whether the board's one work-report section is included. That note still owns the field itself (its tri-state shape, its content gate, the dispatch naming and the operator's surfaces). This note also extends [the work-report prompt decision](2026-12-08-task-board-work-report-prompt.zh.md), which still owns the wording, the template and the report's four parts.

## Problem

一次卡片运行的 Prompt 里带着两条互相独立的「写报告」指示。

第一条来自看板：工作报告段（见[工作报告 Prompt 决策](2026-12-08-task-board-work-report-prompt.zh.md)），由操作者的 `workReportInstruction` 设置渲染，追加在最后，看板发起的每次运行都有它。

第二条来自卡片：`src/host-runner.ts` 里的 `reportResultsPromptSection`，只要 `TaskRecord.reportResults === true` 就渲染，位置在预期结果段与启动上下文之间。它点名同一件工具、同一张卡片、同样那四件事。

于是开了报告要求的卡片读到两次「写报告」：两处措辞不同，出处也不同。两条指示可能互相矛盾——操作者的模板可能与卡片级段落说得不一样——而模型无从判断第二条并不是另一份交付物。运行自己的 Prompt 声称只点名报告落在一个地方，却带着两条产出一份报告的指示；看板自己的规矩向来是一份运行一份报告，要改就用 `update` 改写同一条，而不是追加第二条。

这份重复不是措辞问题，而是同一件指示有了两个主人。

## Decision

**一次运行的 Prompt 只带一条报告指示：看板的工作报告段。** 卡片级段落被删除。`src/host-runner.ts` 不再为 `reportResults` 渲染任何自己的段落，`workReportPromptSection` 是报告指示进入 Prompt 的唯一入口。

**卡片自己的回答决定这一段是否加入。** `workReportPromptSection(task, target)` 在 `task.reportResults === false` 时什么都不返回：拒绝报告的卡片完全不带报告指示，连看板的那一条也不带。`reportResults === true` 的卡片与字段缺席的卡片都跑在看板的那一条指示上——卡片的「要」本来就是看板那条要求的说法，因此它不需要第二段。

**看板的措辞仍是唯一的措辞。** 这一段仍由 `src/core/work-report.ts` 渲染（操作者的模板），仍点名工具、卡片与那四件事，仍收尾整段 Prompt。这一段的文本没有任何变化；变的是再没有另一段与它竞争。

**Prompt 其余的段序不变。** 卡片正文、预期结果、启动上下文，然后是工作报告段。卡片的报告要求不再作为一段出现在预期结果与启动上下文之间，因为它不再是一段。

**派发段仍然点名报告工具。** 被派发的子卡若自己的卡片要求了报告，父卡的派发段仍点名它：它的结果要用 `tasks_flow_report` 写下来。那句话点的是另一张卡片、另一次运行——被派发子卡自己的那次运行——因此它不是当前卡片身上的第二条指示，它留着。

**卡片的报告要求仍然是要求，不是闸门。** Host 绝不因为某张卡没写报告就判它失败。

## Alternatives considered

**两段都留着，让模型自己挑。** 否决：两条点名同一件工具、同一张卡片、同样四件事的指示不是两份交付物，模型也无从在两者之间做选择。看板自己的模板是操作者拥有的措辞；卡片级段落是对同一个请求的第二份、由看板自己写的措辞，而它随着看板那一段的演化已经与第一份漂移。

**留着卡片级段落，去掉看板那一条。** 否决：看板那一条是操作者在同一个设置字段里写和改的措辞，也是那些对报告一言不发的卡片身上唯一的那一条。改成以卡片级段落为唯一指示，会让每个没有该字段的卡片运行起来完全收不到报告要求，与工作报告决策确立的东西正好相反。

**把两段合成一段，措辞随卡片而变。** 否决：这一段的文本是操作者的模板，启动时从配置文档读出。让卡片改动措辞，等于给卡片一个输入去影响操作者拥有的模板，也让 Prompt 里的报告段落依赖于任何编辑者都能改的卡片内容——远大于这个字段所需要的面。

**留着卡片级段落，但只在看板没有工作报告段时留。** 否决：同一个请求因此有两种可能的措辞，取决于部署状态而不是取决于工作；模型读到的 Prompt 会随配置改变形状。

**把卡片的报告要求作为一句话追加进看板那一段。** 否决：看板那一段是带 `%CARD_ID%` 记号与固定形状的模板。把卡片驱动的一句话塞进它，等于把卡片内容放进操作者拥有的模板，并在本该唯一的这一段里重新引入第二条指示。

## Consequences

- 一次卡片运行的 Prompt 带一条报告指示而不是两条。卡片级段落（`Result report (this card asks for one):`）从每一份 Prompt 里消失。
- `reportResults === false` 的卡片完全不带报告指示——看板那一段对它被压掉。改动之前看板那一段仍然在，因此卡片的拒绝并没有让看板的请求闭嘴。
- `reportResults === true` 的卡片与字段缺席的卡片带着同一条段落，用的是操作者的措辞。
- 没有该字段的卡片，其 Prompt 与「工作报告段是唯一一条报告指示」时逐字节相同；卡片级段落本就不适用于这样的卡片，因此比较时它根本不在场。
- 派发段不变，仍然为要求了报告的子卡点名报告工具。
- host 半区变了，因此在新的 Prompt 到达模型之前，运行中的 DSH 服务必须由它的主人重启。
- 卡片的报告要求仍然是卡片内容：`TASK_FROZEN_FIELDS`、内容门、三态 patch 语义、操作者的开关与 schema 版本都没有动。

## Testing

- `packages/dsh-tasks-flow/tests/report-results.spec.ts` 钉住这一条指示：要求了报告的卡片遇上同样要求报告的看板，Prompt 里恰好出现一次 `tasks_flow_report({ action: 'record', taskId: '<card id>'` 调用，且没有卡片级报告段落；拒绝报告的卡片遇上要求报告的看板，完全没有报告指示；没有该字段的卡片遇上要求报告的看板，恰好一次；各段依次是卡片正文、预期结果、启动上下文、工作报告段。
- `packages/dsh-tasks-flow/tests/work-report-prompt.spec.ts` 从看板这一侧钉住同一条边界：操作者运行一张要求了报告的卡片，拿到一条报告指示而不是两条；操作者运行一张拒绝报告的卡片，拿到零条报告指示。
