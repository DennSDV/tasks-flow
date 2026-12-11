# Agent Note: 模型可以自建任意类型的卡片，独自成立的卡片会显示自己的花费

Status: implemented

属于 [The board gains card kinds](2026-12-08-task-board-card-kinds.md) 描述的新卡片类型的一部分：那份记录拥有类型本身以及它们构成的树，Research 与 Experiment 类型是后来加进去的。本记录拥有这些类型在模型面前的样子——模型如何请求它们、如何把它们读回来——以及独自成立的卡片把令牌算在哪里。Feature 的汇总有自己的归属，见 [What a feature costs](2026-12-09-task-board-feature-spend.md)。

## Problem

板子多了两个原本没有的类型：Research 卡片，它的工作是一个答案；Experiment 卡片，它的工作是一次试做。两者都独自成立，两者的工作都被丢弃而不是合入，两者都必须写明怎样才算做对。这些类型存在于账本里、新建卡片的弹窗里和板面的徽章上——但模型够不到它们。

**模型没法请求它们。** `tasks_flow_create` 枚举了它知道的类型，而想提一个问题的模型会建出一张 Feature。参数没有说明这些类型是做什么用的，于是模型无从区分「去做」「弄清楚」「试一下」，每一次都伸手去拿熟悉的那个类型。这些类型靠手工可以到达，靠别的任何人都到不了。

**模型没法把它们读回来。** `tasks_flow_get` 报出卡片真正的类型，而这张构建不知道的类型不报任何类型——工具对此只字不提，于是模型读到这样一张卡片时，看到的是一张既没有类型也没有名字的卡片，分不清是类型坏掉的卡片，还是类型单纯缺失的卡片。

**粘贴的一段话总是变成 Feature。** 自由文本的解析只读标题、描述和提示词，别的一概不读。一段提问的话——「缓存为什么是冷的？」——变成了一张要求做出改动的卡片。

**Research 与 Experiment 卡片的令牌看不见。** 花费只为 Feature 计数，因为只有 Feature 才有内部可以加总。但 Research 与 Experiment 卡片是在真实模型里跑真实会话的，那些令牌花在了看不见的地方：整块板可以在一个问题上烧掉一整份配额，却不留一点痕迹。

## Decision

**创建工具给出这些类型，并说明每一个是做什么用的。** `tasks_flow_create` 的 `type` 参数枚举四个根类型，并按工作留下的东西描述每一个：留在项目里的改动是 Feature 或 Bug，关于项目的答案是 Research 卡片（「弄清楚它怎么运作」「查清它为什么失败」），被丢弃的试做是 Experiment 卡片（「验证这个假设」「这样做一下看看」）。工具自己的描述带着同一条规则，于是模型即便只读描述也读得出差别。

**读取工具报出卡片真正的类型。** `tasks_flow_get` 在 `type` 里回答卡片的类型：`feature`、`task`、`bug`、`research` 或 `experiment`。这张构建不知道的类型不报 `type`，而是在 `unknownType` 里报出它自称的类型。这样的卡片不会运行，等着人处理，而且绝不降级成这张构建知道的类型——名字才是诚实的回答，读到它的模型可以报告问题，而不是猜。

**自由文本的解析认得这些类型。** 解析向模型索要类型和预期结果，与标题、描述、提示词一起，答案进入草稿。板不认识的类型被丢掉，所以没有意义的名字不会到达表单。表单只在操作者可以选择的场合采用解析出的类型（子任务永远是 Task，副本保持来源的类型），并填好表单对 Research 与 Experiment 卡片所要求的预期结果。

**独自成立的卡片的花费算在卡片里。** `src/core/card-spend.ts` 数卡片自己跑过的会话：`aggregateCardSpend(tasks, sessionSpend, cardId)` 回答一张卡片花了多少，`aggregateCardSpends` 回答独自成立的那些卡片花了多少。Host 把这张表和 Feature 汇总一起发布——快照里的 `cardSpend`，镜像进浏览器还是 `cardSpend`——Research 或 Experiment 卡片的详情视图显示与 Feature 相同的折叠块，数的是它自己的运行。

**Feature 汇总原封不动。** `featureSpend` 仍然只数 Feature，两张表回答两个不同的问题：Feature 汇总加总 Feature 装着的工作，卡片花费加总一张卡片自己做的工作。整块板的汇总在项目那一层组装，那是另一件工作。

## Alternatives considered

**让模型自由写类型名，再让账本拒绝不认识的那些。** 否决：模型会为一个板根本不认识的名字搭上一轮往返，而枚举自己类型的那个工具，正是模型学会板能做什么的地方。枚举保持封闭，而不认识的类型在它真正出现的地方被点名——已经带着这种类型的那张卡片。

**把 Research 与 Experiment 卡片的花费算进 Feature 汇总。** 否决：Research 与 Experiment 卡片不拥有任何东西，也不挂在任何东西下面，没有 Feature 可以算它进去，把它折进一个它并不属于的 Feature 的汇总会让那个汇总说谎。两张表，两个问题。

**不论类型，数下每张卡的花费。** 否决：Task 是在拥有它的 Feature 里被数的，再在它自己里数一次会让同一批令牌出现两次——一次在 Feature 里，一次在 Task 里。只有那些不拥有任何东西的卡片才在自身计数。

**让解析继续只读标题、描述和提示词。** 否决：从粘贴的笔记建出的卡片，是由一个不必学板词汇的人建出来的，所以笔记得带着类型。解析索要它，表单采用它。

**让解析出的类型盖掉操作者手工选的类型。** 暂缓否决：解析填的是操作者可以留空的字段，而亲手指定了类型的操作者已经回答过这个问题。这是本次改动唯一留给属主决定的一点——见该任务的报告。

## Consequences

- 模型可以建出四个根类型中的任意一种，可以凭工具的措辞分辨它们，也建不出板不认识的类型。
- 模型读回卡片真正的类型，并在这张构建不知道时从 `unknownType` 读出它自称的类型，而不是碰巧知道的某个类型。
- 从粘贴笔记建出的卡片带着笔记所求的类型，而这样建出的 Research 或 Experiment 卡片连同它必须有的预期结果一起到来。
- Research 与 Experiment 卡片显示自己的运行花了什么，就在 Feature 显示的那个折叠块里。
- Feature 汇总还是原来的样子：每个 Feature 一个总数，只有 Feature。
- 改动落在 host 一半和浏览器一半：浏览器一半要重建插件的 bundle 才变，运行中的 DSH 服务不需要为这份工作重启。

## Required verification

- `packages/dsh-tasks-flow/tests/board-agent-tools.spec.ts` 覆盖模型这一面：创建工具给出四个根类型并说明新类型是做什么用的，Experiment 类型的卡片真的被建出来，`tasks_flow_get` 报出卡片真正的类型，而这张构建不知道的类型在 `unknownType` 里被点名，绝不降级成 Feature。
- `packages/dsh-tasks-flow/tests/host-ai.spec.ts` 覆盖解析：草稿带着模型点名的类型，带着预期结果，模型没点类型时就没有类型，板不认识的类型被丢掉。
- `packages/dsh-tasks-flow/tests/ai-parse.spec.tsx` 覆盖表单：解析出 Research 卡片时，选择器里就是那个类型，预期结果被填好。
- `packages/dsh-tasks-flow/tests/card-spend.spec.ts` 覆盖独自成立的卡片的花费：Research 卡片与 Experiment 卡片数自己的会话，Feature 与 Task 在卡片表里哪里都不数，而 Host 把这张表与 Feature 汇总一起发布，汇总里仍然只有 Feature。
- `packages/dsh-tasks-flow/tests/feature-spend-ui.spec.tsx` 覆盖浏览器一半：Research 与 Experiment 卡片显示自己花费的折叠块，Task 与 Bug 保持它们一直有的那块面板。
