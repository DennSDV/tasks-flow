# Agent Note：每次「按卡片发起」的执行都带上卡片启动上下文

Status: implemented

## Problem

Tasks Flow 看板的一张卡片携带的不只是任务正文。它还有描述、标签、执行目标（工作区、agent 预设、权限、模型）、它所挂靠的父卡，以及与它关联的子卡。然而执行收到的 Prompt 只有任务正文——描述、标签提示、执行目标，以及这张卡在看板树里的位置，都没有交给即将动手的那个会话。

于是「从卡片发起的一次执行」只能依赖操作者事先把卡片浓缩进正文。描述里写着真正需求的卡片，或说明这项工作属于哪一部分的父卡，产出的会话两者都看不见；从父元素发起的卡片、以及自带子卡的卡片，Prompt 里同样对这件事只字未提。

这次变更背后的要求是：执行必须知道自己从哪里来——从哪张卡片启动、那张卡片挂在哪张父卡下、它关联了哪些卡片——而且 agent 必须先读卡片自己的描述再动手，因为拿到的任务正文只是卡片的一部分。

## Decision

1. **只有一处组装这段说明。** `src/core/launch-context.ts` 是唯一事实源：`collectCardLaunchContext(tasks, cardId)` 收集这张卡自己、它记录的父卡与与它关联的卡片；`cardLaunchContextSection(launch)` 把它们渲染成一段说明。host 半区的 `promptText` 只在 `PromptContext.cardContext` 存在时把这段说明追加到 Prompt **末尾**。因此每条启动路径携带的数据与形态完全一致；而没有上下文的执行产出的 Prompt 与该功能之前逐字节相同。

2. **触发口径说明什么算「按了卡片」。** `isCardLaunchTrigger` 接受 `undefined`（浏览器动作路径）、`manual` 与 `rerun`；拒绝 `schedule`（到点的规则）与 `tool`（模型自己请求的执行）。返工同样排除在外：返工继续的是卡片自己的对话——模型本就在那张卡的上下文里——再加一段启动上下文只是噪音。

3. **上下文在执行开启的那一刻收集。** `HostTaskLedger.apply` 在开启运行的那同一笔事务里收集它，并把它放在 `OpenedRun.cardContext` 上带进 `TasksFlowHostService.launch()`，再进 runner 的 `PromptContext`。看板已不再持有的卡片不带任何上下文；父卡所在行已被删除时，卡片仍留下它的 id——链接是卡片自己记录的，不是看板当前展示的东西。

4. **这段说明显式写出阅读顺序。** 它写出卡片 id、它的父卡 id 与关联卡片，随后要求模型先用 `tasks_flow_get` 读该卡片的描述、标签与执行目标再执行——拿到的任务正文只是卡片的一部分。

5. **卡片可控的文本被中和。** 关联卡片的标题进 Prompt 前先过 `escapeProvenanceDelimiter`（`src/core/provenance.ts`，host 与 client 两侧共用），因此一个标题无法伪造成看板的来源声明包裹标记。

## Alternatives considered

- **把启动上下文放在 Prompt 前面，与标签段放在一起。** 否决：标签段注在交接前言与正文之前，而启动上下文读起来是「怎么做」的指令，不是卡片自身的内容的一部分。放在末尾让卡片自己的材料——标签、交接、正文——保持原有顺序，也让上下文成为会话动手前读到的最后一样东西。

- **无论怎样发起都加这段说明。** 否决：到点的出现与模型自己请求的执行都不是有人按了卡片，返工本来就坐在卡片自己的对话里。在那里加段说明会让现存的每一条定时执行与工具执行的 Prompt 平白改变，且与「没有该功能的看板 Prompt 保持不变」这个承诺相矛盾。

- **把卡片的描述与执行目标内联送进 Prompt，而不是指路。** 否决：那等于把卡片可控的文本当作权威内容送进 Prompt，而且每次执行都要复制整段描述。指路 `tasks_flow_get` 让卡片只有一份事实源，也让会话按卡片当下的样子去读它。

- **在浏览器侧收集上下文，作为动作的一部分送上来。** 否决：浏览器在这里不是权威——客户端断言的上下文会让任何调用方把任意卡片说成自己的来源。在账本里收集（那里读的是卡片自己的行）才能让这份声明只包含看板自身状态支持的部分。

- **每条启动路径各写一份自己的版本。** 否决：同一段说明写在四处必然漂移，而「卡片数据、父卡数据与关联元素在所有场景下传递方式一致」正是单一组装处才有的性质。

## Consequences

- 按卡片发起的执行，其 Prompt 末尾多出一段：写出该卡、它的父卡（有的话）与关联卡片，并附上「先读卡片描述再动手」的指令。按子卡发起的执行会写出它所属的父卡。
- 按卡片发起的 Prompt 变了，因此钉住它们逐字节内容的断言改成了新形态；没人按卡片发起的执行，Prompt 一个字节也没变。
- `PromptContext` 带一个可选的 `cardContext`，`OpenedRun` 也带一个可选的 `cardContext`；没有可说的事时它们是缺席，而不是空值。
- 这段说明的文案是 host 半区面向 agent 的文本，不是浏览器文案：它不在 locale 字典里，且以英文书写——host 半区对模型只讲一种语言（见 `2026-12-08-task-board-english-model-prompts.zh.md`）。

## Testing

- `packages/dsh-tasks-flow/tests/launch-context.spec.ts` 钉住整条规则：触发口径（`undefined` / `manual` / `rerun` 带上下文，`schedule` / `tool` 不带）；收集器（父卡与关联卡片、没有父卡的卡、看板已不再持有的卡、父卡行已消失的卡）；渲染出的说明（各 id、父卡、关联列表、「无」标记、先读描述的指令、分隔符中和）；带与不带上下文的 `promptText`；以及 host 层的执行——卡片执行带这段说明、子卡执行写出父卡、工具执行与定时执行都不带。
- `packages/dsh-tasks-flow/tests/extension-launch.spec.ts`、`tests/extension-sessions.spec.ts` 与 `tests/host-service.spec.ts` 带着更新后的按卡片发起的 Prompt 期望。
