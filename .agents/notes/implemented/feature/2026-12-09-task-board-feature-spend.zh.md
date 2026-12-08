# Agent Note: A feature card counts the tokens of its own work and names the model that spent them

Status: implemented

## Problem

Feature 卡片是一个容器：它装着的工作是它内部的卡片做出来的。那份工作做完之后，没有人能回答操作者真正会问的两个问题——**这花了多少？**以及**是哪条模型解出来的？**

看板其实已经在计量自己的工作，但只计成一个当天的总数：`src/host-spend.ts` 把会话事件流折叠成 `YYYY-MM-DD` 的桶，好让每日上限能拒绝一次已经花掉额度的运行。那份计量回答的是「看板今天花了多少」，它三十天后就被裁掉，而且根本没有记下任何模型名。账本里没有任何东西把一次运行与它花掉的 token 连起来，因此付了钱的卡片无法显示自己付了多少。

这份账必须限定范围：只有 Feature 才有一个「里面」可以加总。Task 是叶子，Bug 是独立的，两者都不拥有可以求和的工作，因此都必须保留它们原来的面板。

## Decision

**看板自己的花费账本记住它拥有的每个会话花了多少，以及是哪条模型花的。** 账本的文件（`$DSH_HOME/tasks-flow/spend-ledger.json`）多出一个 `sessionTotals` 映射：每个会话一份，记着它花掉的 token 与它的调用来自哪些模型。模型名读自助手消息本身（`message.source.model`），而不是卡片钉住的那条路由——一张卡片可能跑在与它所写的不同的模型上。被派发的子代理子会话记在派发它的那个会话头上，因为子会话的 token 是那个看板会话往下做的工作：开出这个会话的卡片就是为它付钱的那个。文件的形状版本从 1 升到 2；此前写的文档没有每会话的合计，它已经持有的当日桶原样留着。

**只有一个纯模块拥有这次加总。** `src/core/feature-spend.ts` 是唯一事实源：`aggregateFeatureSpend` 顺着父链接从一个 Feature 走到它下面的每一张卡片，把这些卡片跑过的会话的 token 加起来，并收集模型名。两个卡片共用的会话只被计一次，落在第一个认领它的卡片上，因此一个 Feature 的合计就是它各张卡片的合计，绝不重复计数。这个模块问 `taskTypeOf`（见[看板的卡片分三种](2026-12-08-task-board-card-kinds.md)）哪张卡片是 Feature，因此 Task 与 Bug 根本没有报告。

**Host 发布这些报告，浏览器把它们镜像过来。** 快照带着 `featureSpend`：每张 Feature 卡片一份报告，以卡片 id 为键，装着合计、模型名与每张卡片一行。Host 经一条实时读取的接口读这份计量，因此不计量任何东西的看板不发布报告，每张 Feature 读作零。控制器像镜像其它 Host 拥有的常量那样镜像这些报告。

**Feature 卡片在最上面显示这个计数器。** `src/client/board/TaskDetail.tsx` 在执行列的一切之上渲染一个 `FoldSection`：合计 token、花掉它们的模型，以及 Feature 每张卡片一行。这个折叠默认合上，摘要带着合计，因此不用展开任何东西就能读到数字。不是 Feature 的卡片不渲染这一段，因此 Task 与 Bug 的面板与从前逐字节相同。

## Alternatives considered

**给任务账本加一个每卡片的字段（`spentTokens`、`spentModels`），并升一次 schema。** 否决：token 不是卡片的内容，而是它那些运行的计量，而这份计量本来就由看板自己的花费账本拥有。每卡片的字段会把一个数字冻进账本，每一次 schema 版本都要迁移它，并且会与每日上限读的那份计量漂移。

**只数 Feature 自己的运行。** 否决：Feature 的工作是它内部的卡片做出来的。一个自己从未运行、三张子卡都跑过的 Feature 花掉了那三张卡片的 token；只看见 Feature 自己运行的计数器会为它报零。

**打开卡片时去读会话记录里的 token。** 否决：浏览器读不到会话历史，因此每打开一张卡片都要请 Host 重新读一遍它的会话——而 Host 是在运行发生时计量的，答案已经在那儿了。

**每张卡片都显示这个计数器。** 否决：Task 是叶子、Bug 是独立的，两者都没有一个「里面」可以加总；这份账因此限定在 Feature 上。每卡片一个计数器还会给看板上的每张卡片都加上一块表面，只为回答一个只有容器才能回答的问题。

**用当日桶充当每卡片的数字。** 否决：那是每日上限用的当日合计，它不带模型，三十天后被裁掉——上个月做完工作的 Feature 会读作零。

## Consequences

- Feature 卡片显示自己花了多少、是哪条模型花的；这个数字在重载之后、在 Host 重启之后仍然在，因为每会话的合计持久化在看板自己的账本旁边。
- Task 与 Bug 的面板不变：没有折叠、没有那一行，也没有只有 Feature 才会读到的 locale 键。
- 任务账本的 schema 没有变：没有新卡片字段、没有新卡片状态、没有迁移。唯一变了的格式是看板自己的花费文件（版本 1 到 2），加载器为此前写的文档补上空的每会话合计。
- 计数器跟着看板拥有的会话走。由 Host 之外的提供方完成的运行（`record-external-outcome`）没有会话，因此没有 token，读作零。
- 这份计量是看板自己的：操作者自己的对话不是看板的工作，永远不出现在某个 Feature 的计数器里。
- 这个折叠读的是 Host 最后发布的快照，因此计数器随看板的 revision 前进而前进。

## Required verification

- `packages/dsh-tasks-flow/tests/feature-spend.spec.ts` 钉住加总（Feature 的合计是它自己的花费加上它内部卡片的花费、模型名被点名、没跑过的卡片读作零、两个卡片共用的会话只被计一次、Task 与 Bug 根本没有报告、卡片在任何深度上都被计入）、计量（看板会话记住自己的 token 与模型、被派发的子会话的 token 记在派发它的会话上、合计熬得过一次重启）与发布（快照只为 Feature 带着报告）。
- `packages/dsh-tasks-flow/tests/feature-spend-ui.spec.tsx` 钉住操作者看得见的表面：折叠坐在 Feature 卡片右栏的最上面，展开后点名模型与 Feature 内部的卡片，而 Task 或 Bug 根本没有计数器。
