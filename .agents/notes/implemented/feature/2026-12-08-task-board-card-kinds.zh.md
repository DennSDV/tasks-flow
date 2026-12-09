# Agent Note: 看板获得卡片类型——Feature、Task 与 Bug

Status: implemented

部分被取代：[移除缺陷看板与缺陷工作流](../simplification/2026-12-09-remove-task-board-bug-lane.md) 去掉了 Bug 自己的工作流——独立的看板、独立的入口与缺陷阶段。[卡片之间有信息性关联，Task 与 Bug 没有子任务](2026-12-09-related-cards.md) 去掉了叶子卡片上的子任务区块，给它们换上一条对其他卡片的信息性关联。三种类型、它们构成的树形以及 Bug 在树中独立的位置都没有变。

## 问题

看板只有一种实体：Task。Task 可以拥有一份子任务清单，子任务又可以在部署的深度上限内拥有自己的子任务。于是同一个词必须同时表示两件事——「你要做的活儿」与「装着活儿清单的容器」——而实践中是容器赢了：看板上每一张根卡片在结构上都是一棵树上的一个 feature，却用一个意思正相反的名字（Task）自称。

操作者提了三件事：

1. 新建卡片时必须先问这是哪一种卡片。
2. 现有的 Task 实体变成 Feature：Feature 拥有一份 Task 清单，Task 是叶子——一个终局的、可独立运行的元素，永远不再持有自己的子任务清单。
3. Bug 是一种新的独立类型，有自己的卡片与自己的工作流（这份工作流后来被移除，见[移除缺陷看板与缺陷工作流](../simplification/2026-12-09-remove-task-board-bug-lane.md)）。

## 决策

**三种类型，一个闭集。** `TaskType` 是 `feature | task | bug`，以 `TaskRecord.type` 存在卡片上。类型与它们构成的树形只活在一个模块里：`src/core/task-type.ts`——`taskTypeOf(task)` 读出有效类型，`canOwnChildren(type)` 回答该类型可否拥有子卡片，`childTaskType(type)` 给出子卡片得到的类型，`isStandaloneType(type)` 回答该类型是否独立。每一处表面——建卡用例、关联用例、看板、详情页、agent 工具——都问这个模块，因此没有任何一处能接受别的表面会拒绝的树。

**卡片类型随它的位置而定。** 不挂在任何东西下面的卡片是 Feature；挂在 Feature 下的卡片是 Task；挂在 Task 或 Bug 下的卡片被拒。类型不是一棵还要去迁就的自由选择：它由卡片所处的位置推导出来，而能移动卡片的两条路径对这一推导意见一致。`applyCreateTask` 由父卡算出类型（Feature 的子卡片是 Task），并拒绝位置不允许的声明类型；`applySetParent` 在关联或解除关联时同样如此。根卡片只能建成 Feature 或 Bug——没有 Feature 撑着的 Task 是一张没有主人的叶子，因此被拒。

**Task 是叶子。** 只有 Feature 拥有清单。Task 下的卡片被拒（「a task cannot own subtasks」），Bug 下的卡片被拒，已经拥有子卡片的卡片也不能被挂到某个 Feature 之下。部署的 `maxSubtaskDepth` 配置从此不再描述树形：树形是固定的，这个配置只在类型规则早已禁止的那一种情形里还咬得着。深度闸门保留为树的结构闸门（存在性、环、已归档父卡），并且排在类型规则之前，于是环仍然是按环报的。

**Bug 是独立的。** 它不挂在任何东西之下，也不拥有任何东西：它永远不是子卡，永远不是父卡，也永远不能被解除关联。账本的建卡与关联路径两个方向都以同一句话拒绝。

**选定的类型随卡片同行。** 它是线上建卡输入的一部分（`src/protocol.ts` 接受 `type`，闭集之外的名字一律拒绝）、导入卡片投影的一部分、agent 工具建出的卡片的一部分（`tasks_flow_create` 的 `type` 取 `feature` 与 `bug`），也是账本存下的卡片的一部分：`TaskRecord.type` 由 `createTask` 写入，`stampTaskTypes` 为类型出现之前写入的卡片补上类型——根卡片成为 Feature，挂在它下面的卡片成为 Task。账本 schema 因此升到 **v13**，更旧的每一代依旧无损迁移。

**Bug 有自己的工作流。**（已被[移除缺陷看板与缺陷工作流](../simplification/2026-12-09-remove-task-board-bug-lane.md)取代：Bug 现在走看板共享的工作流并住在主看板上，因此缺陷阶段、缺陷卡片与缺陷泳道都已移除。）看板的列仍是共享的七列（runner 把一次运行结算进这些列），但 Bug 用自己的阶段读它们：`src/core/bug-workflow.ts` 把每一列映射到一个 Bug 阶段——reported、triaged、fixing、verifying、resolved、rejected——而两道闸门列同属一个阶段，因为 Bug 是先验证后解决。看板给 Bug 自己的泳道：`BugCard.tsx` 是一张专属卡片，它报出阶段而不是列，也不带任何血缘徽章；看板头部有任务看板与缺陷看板之间的切换开关；缺陷泳道的列以 Bug 阶段命名。因此 Bug 是可见的、可数的、可动手处理的，而不必假装自己是一张 Task。

**类型在操作者看的每一处都可见。** 新建对话框先问建哪种卡片（建在 Feature 之下的卡片永远是 Task，因此那里不提供选择）、看板卡片带类型徽章、打开的卡片报出自己的类型、关联面板从不提供 Bug。

**Feature 不带 Run Prompt。** Feature 是容器：它自己不运行，只运行它里面的任务，因此它没有属于自己、用来被运行的那条指令。这条规则与其它形状规则一起住在 `src/core/task-type.ts`（`carriesRunPrompt(type)`），每一处表面都问它：建卡表单与编辑表单不为 Feature 提供这个字段，详情页不为它绘制 Run Prompt 区块，建卡与修改路径丢弃调用方为它发来的 prompt，`tasks_flow_get` 不为它给出 `prompt`。Task 与 Bug 自己运行，于是在哪儿都留着这个字段。字段本身留在记录形状里——Feature 存着空 prompt——因此账本 schema 不动。见[卡片类型 Feature 不带 Run Prompt](2026-12-09-feature-card-run-prompt.zh.md)。

**叶子卡片不显示子任务区块。** 详情页只在 Feature（唯一可以拥有任务的类型）上绘制子任务区块——父卡链接、它拥有的任务清单、添加／关联／解除关联的控件以及级联派发的说明。Task 与 Bug 显示的是「关联卡片」区块：它们在逻辑上关联了哪些卡片，带一个关联动作与一个解除关联动作。这条关联只承载信息——它给模型另一张卡片的上下文，却不赋予对它的任何权力——并且作为 `TaskRecord.relatedTaskIds` 存在持有它的那张卡片上。树本身没有移动：`set-parent`、深度闸门、导入时的修复以及 Feature 的级联派发都不变。见[卡片之间有信息性关联，Task 与 Bug 没有子任务](2026-12-09-related-cards.zh.md)。

## 备选方案

**保留一种类型，另加一个「容器」标志。** 否决：操作者要的是类型，而标志就得和父卡链接一起在每条规则里读一遍，仍然是同一个词的那两种意思。类型取代父卡链接，成为「这张卡是什么」的答案。

**让 Task 继续拥有子任务，另加一个 Feature。** 否决：那正是要消除的含混。旧的 Task 实体**被** Feature **取代**，于是根卡片是 Feature，它下面的卡片是 Task；没有第三种形状，也没有一张既是容器又是叶子的卡片。

**让类型自由填写，由操作者自行组合。** 否决：拥有子任务的 Task 正是要消除的那份含混，而树得为每一种组合准备规则。类型是三值的闭集，树由它推出来。

**给 Bug 自己的状态值，而不是在共享列之上给阶段。** 否决：结算机器、调度器、运行预算与 agent 工具全都结算进共享的列；新状态得教会其中每一处，而这些列在不同卡片上就会意味着不同的事。Bug 自己的工作流是共享列的一种**读法**，这正是「自己的工作流」在不妨碍看板分叉的前提下能被看见的地方。

**把 `maxSubtaskDepth` 配置留作树形。** 否决：有了类型规则，树只有一种合法形状（Feature → Task），深度设成三永远够不着。这个配置保留它一贯的结构闸门职责，形状问题改由类型规则回答。

## 后果

- 建卡片时先问类型；根卡片是 Feature 或 Bug，Feature 之下是 Task。
- 旧的 Task 实体变成了 Feature：过去拥有一份清单的卡片现在这样自称，它下面的卡片成了 Task。
- Task 是叶子：它独自运行，不拥有任何东西，深度配置不再描述一棵树。
- Bug 是独立的；它自己的卡片、自己的阶段与自己在看板上的泳道后来被移除，因此它走共享的工作流、住在主看板上。
- 类型被存储、传输、导入、导出与上报；账本 schema 为 v13，v12 文档无损迁移。
- Feature 不带 Run Prompt：它的表单与详情页里没有这个字段，Host 也丢弃为它发来的 prompt。
- 叶子卡片不显示子任务区块：Task 与 Bug 带的是「关联卡片」区块，而它承载的关联只是信息。
- 文案在 `zh`、`en`、`ru` 三种语言里各多了二十八个 locale 键。
- 三个深度相关测试与三个「子任务的子任务」测试按新契约重写：拒绝的理由现在是类型，而不是深度。

## 验证

- `packages/dsh-tasks-flow/tests/task-types.spec.ts` 钉住类型本身：不声明类型的卡片按位置取类型；只有 Feature 能拥有子卡片；缺陷卡片落在共享列之一；建卡路径存下选定的类型、拒绝根 Task、拒绝位置不允许的类型、拒绝 Task 或 Bug 下的卡片；关联路径把自由卡变成 Task、把解除关联的卡片送回根上成为 Feature、拒绝 Task 或 Bug 下的卡片；线上闸门接受三种类型并拒绝其它，线上建卡动作与导入都带上选定的类型，账本为不声明类型的卡片补类型、为声明类型的卡片保留类型。
- `packages/dsh-tasks-flow/tests/task-kind-view.spec.tsx` 钉住操作者的表面：新建对话框给出两种根类型并按选中的那一种建卡、在 Feature 之下不提供选择而建出 Task、看板卡片带类型徽章、看板把缺陷卡片与其他卡片一起显示并使用共享的列标题、也不提供属于自己的看板、打开的卡片报出类型且叶子卡片不提供新增控件、关联面板从不提供 Bug。
- `packages/dsh-tasks-flow/tests/subtasks.spec.ts`、`tests/subtask-run.spec.ts`、`tests/host-controller.spec.ts` 与 `tests/agent-tools.spec.ts` 钉住新的树契约：Task 下的卡片无论深度上限设成多少都被拒，深度上限也不越过类型规则。
- `packages/dsh-tasks-flow/tests/run-results.spec.ts` 与 `tests/host-ledger.spec.ts` 带着 v13 的 schema 夹具，并钉住更早各代迁入它的过程。
