# Agent Note: An escalated question reaches the new card through its description alone

Status: implemented

## Problem

升级一个开放问题所创建的卡片，把问题的文本重复了三遍：标题**就是**问题，Prompt **就是**问题，预期结果也把它再抄一遍。提出这件事的人在看板上读到这样一张卡片，觉得它没法用：只复述问题的 Prompt 没告诉模型该拿它做什么，照抄问题的预期结果不是判据，而同一句话占住三个字段，正好把真正的指令挤出了视线。

卡片在已升级问题旁展示的那条链接带着新卡片的整个标题，标题一长就顶出卡片窗口的边缘。

## Decision

**开放问题的文本只复制进描述。** `applyEscalateQuestion`（`src/core/use-cases/task-escalation.ts`）用未改动的 `escalationDescription` 生成描述——问题加上来源卡片与提出它的那个运行——新卡片的任何其他字段都不再携带问题。

**操作者自己的话决定标题与 Prompt。** 升级窗口（`src/client/board/RunResultEscalateModal.tsx`）用一个文本框（`data-run-escalate-words`）收集它们；它们作为 `escalate-question` 动作的可选字段 `words`（`src/protocol.ts`，去首尾空白，受 `TASKS_FLOW_MESSAGE_MAX_LENGTH` 限制，为空则不带）经 `BoardController.escalateOpenQuestion(taskId, questionId, type, words?)` 传到 Host。这些话是可选的：升级仍是**一个**动作，没有它们创建的卡片照样说明它的类型要求什么。

**标题是操作者的第一行。** `escalationTitle` 取这些话里第一行非空内容，在 `ESCALATION_TITLE_MAX_LENGTH`（120）处用省略号截断；没有这些话时回落到 `Escalated from <来源卡片的标题>`。

**Prompt 以卡片类型所要求的动词开头。** `escalationPrompt` 对 research 卡片以 `Explain` 开头，对缺陷以 `Fix` 开头，对 feature 与 task 以 `Implement` 开头，接着说明问题的文本在卡片的描述里、开工前必须先读它，并在操作者写了话时把那些话作为独立的一段附在后面。

**预期结果是类型的措辞，绝不是问题的复制。** `escalationExpectedResult` 按类型写明什么算完成——research 是「问题被解释并得到回答，且给出答案所依据的证据」，缺陷是「问题所指向的缺陷已修复，项目检查仍然通过」，feature 与 task 是「问题所要求的东西已实现并验证」。它总是被写入，因此 research 卡片无需重复问题就能通过创建路径自己的 `expectedResultRequired` 闸门。

**feature 把指令留在描述里。** 看板会丢掉 feature 的运行 Prompt（`carriesRunPrompt`），升级拼出的 Prompt 会随之消失；因此对这一类型，指令改为追加到描述里，而问题仍然只在那里出现一次。

**指向新建卡片的链接是短的。** `shortCardTitle`（`src/client/board/card-view.ts`）显示卡片编号与标题开头，在 `SHORT_CARD_TITLE_MAX_LENGTH`（32）处用省略号截断；链接本身受所在行约束（`board.module.css` 的 `.runResultEscalatedLink`：`overflow: hidden; text-overflow: ellipsis`），而完整标题作为提示与无障碍名称留在链接上。

## Alternatives considered

**像从前那样把问题留在 Prompt 与预期结果里。** 否决：只复述问题的 Prompt 不给模型任何指令，照抄问题的判据无法判断对它的回答。问题属于承载上下文的那个字段——描述——而指令属于告诉模型该做什么的那些字段。

**要求操作者必须写话才能确认升级。** 否决：升级是从运行结果里发出的一个动作，若要等某个人打出一句话才放行，问题就会一直挂在看板上。这些话是可选的，没有它们 Prompt 仍然说明卡片的类型要求什么。

**让 feature 的 Prompt 留空，指望它内部创建的任务。** 否决：卡片一创建，操作者的话与类型的动词就丢了，因为创建路径会丢掉 feature 的运行 Prompt。把指令追加到描述里，它才留在 feature 被阅读的地方。

**只用 CSS 把链接截短。** 否决：依赖窗口宽度的省略号在每块屏幕上都藏起不同长度的标题，读者也认不出链接指的是哪张卡片。链接的可见文字按构造就是短的——编号加上 32 个字符的开头——完整标题仍可在链接本身取到。

## Consequences

- 升级创建的卡片不再重复问题：问题在描述里，标题、Prompt 与预期结果由操作者的话与卡片类型构成。
- `escalate-question` 动作多了一个可选字段（`words`）；线路闸门接受它、去空白并限制长度，不带它的升级行为与从前一致。
- research 卡片写明自己措辞的预期结果，因此升级出来的 research 卡片不会再因缺少预期结果被创建路径拒绝。
- 已升级问题旁的链接无论新卡片标题多长都放得进它那一行。
- 必需验证：`packages/dsh-tasks-flow/tests/run-results-escalation.spec.ts` 覆盖取自操作者话语的标题、只出现在描述里的问题、每种类型的动词、进入 Prompt 的话语、不复制问题的预期结果、research 卡片以及线路上的 `words` 字段；`packages/dsh-tasks-flow/tests/run-results-compact-ui.spec.tsx` 覆盖窗口交给看板的话语与指向新建卡片的短链接。
- 该行为记录在 `docs/features/run-results.md`（升级一节）；host 半区的改动在运行中的 DSH 服务重启后生效。
