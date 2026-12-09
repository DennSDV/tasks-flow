# Agent Note: 卡片类型 Feature 不带 Run Prompt

Status: implemented

## 问题

看板的卡片类型是账本里的一等事实（`TaskRecord.type`，由卡片的位置决定）：Feature 拥有一份子任务清单，Task 是叶子，Bug 独立站着。这些类型还有一处差别，却从来没有人写下来：Feature 是容器。它自己不运行——Feature 的「运行」是把里面的任务派发出去——而 Task 与 Bug 自己运行，需要一条指令才能被运行。

Run Prompt（`TaskRecord.prompt`）此前对每一种类型都照常提供。建卡对话框在每种卡片类型下都问它，编辑对话框显示它，详情页为它渲染一块「Run Prompt」，agent 工具面也允许模型为任何卡片发送一条。于是 Feature 带着一个谁也不读的字段：Feature 的运行是从它的后代组合出来的，Feature 自己那条 prompt 永远不是那次运行的指令。这块字段在操作者的屏幕上只是噪声，对模型却是一句谎话——它对一张根本不会被运行的卡片说「这张卡片有一条用来运行它的指令」。

操作者要求把这个字段从类型为 Feature 的卡片上去掉，同时要求另一件事继续为真：Feature 可以运行它里面的任务，但 Feature 本身不得变得可运行。

## 决策

**一条规则，一个模块，每一处表面都问它。** `src/core/task-type.ts` 里的 `carriesRunPrompt(type)` 是唯一来源：Feature 不带 Run Prompt，Task 与 Bug 带。它与 `taskTypeOf` / `canOwnChildren` / `childTaskType` / `isStandaloneType` 住在一起，放在那个本来就拥有树形形状规则的模块里，于是没有任何一处表面能自己回答这个问题。

**表单不再提供这个字段。** `src/client/board/TaskForm.tsx` 里的 `TaskContentFields` 接受一个 `showPrompt` 开关，两个表单都把规则的答案传进去：建卡对话框问的是操作者选中的那一种类型（`src/client/board/NewTaskModal.tsx`），编辑对话框问的是被编辑卡片的那一种类型（`src/client/board/EditTaskModal.tsx`）。于是 Feature 完全没有 Run Prompt 字段：它连一个字段都没有，编辑表单的补丁里也不带 `prompt`——没有东西可存。

**详情页不再渲染这一块。** `src/client/board/TaskDetail.tsx` 只为带 Run Prompt 的类型绘制「Run Prompt」区块。Feature 的详情页说明它是什么（一个装着子任务清单的容器），并且不显示任何指令，因为它没有指令。

**Feature 的详情页没有 Run 按钮。** 同一个文件只为「自己会被运行」的类型绘制页脚里的 Run 按钮，于是 Feature 在本该出现运行的位置上没有任何可按的东西：容器不是被运行的，那个按钮许诺的正是被移除的那个字段所许诺的谎。它的任务由 Feature 自己拥有的那份任务清单来启动——清单的每一行都带着自己的 Run 按钮，它启动的正是这一张卡（对该卡调用 `rerunTask`）；而这一行的「解除关联」搬到了行菜单里，藏在三颗竖点后面，因为解除关联是行里罕见又会改动结构的动作，而运行是常见的动作。Task 与 Bug 在自己的详情页上留着 Run 按钮：它们自己被运行，它们身上没有任何像容器的东西。

**Host 丢弃调用方为 Feature 发来的 prompt。** 建卡路径（`src/core/use-cases/task-create.ts`）无论调用方发了什么都为 Feature 存下空 prompt；修改路径（`src/core/use-cases/task-update.ts`）同样如此，而只带 prompt 的补丁对 Feature 来说根本不算内容补丁——没有可冻结的内容，因为这张卡没有 prompt 可冻结。解除关联路径（`src/core/use-cases/task-parent.ts`）清空被移到根部的卡片的 prompt，因为处在根部的卡片是 Feature。这是同一条规则问向三种不同的调用方，每一种都拒绝这条 prompt，而不是存下一段谁也永远不会读的东西。

**agent 工具面说的是同一件事。** `tasks_flow_get` 不为 Feature 给出 `prompt`，`tasks_flow_create` 与 `tasks_flow_update` 的描述里写明：Feature 不带 Run Prompt，为它发来的 prompt 会被丢弃。模型从自己手里的工具就知道这条规则，而不是从一次失败的调用才知道。

**账本保留这个字段，schema 不动。** Feature 像别的卡片一样存着 `prompt: ''`：这个字段是记录形状的一部分，把它从形状里拿掉意味着 schema 变更、一次迁移，以及对账本的每一个读取者来说第二种卡片形状。变的是这个字段对某一种类型的**含义**——在 Feature 那里它是空的——而这个含义由规则拥有，不由 schema 拥有。

**规则在每一处行到达的地方重新推导。** 规则之前写下的行（或者经浏览器导入到达的行）仍可能带着一条 prompt，而一行的类型本身也是在加载时推导出来的（`stampTaskTypes` 把根行标成 Feature）。于是账本重新推导这条 prompt，方式与它重新推导类型和继承来的标签一样：`src/core/task-type.ts` 里的 `withoutFeatureRunPrompts` 清空每一张有效类型为 Feature 的卡片的 prompt，`src/host-ledger.ts` 在加载与导入时调用它。只有发生变化的卡片被重写，于是没受影响的卡片保留自己的身份与 `updatedAt`。这件事同样不动 schema——账本加载时本来就会丢掉已废弃的字段而不升版本（`goalRun`、`skipVerification`、`verification`），而卡片类型本就不拥有的字段，也按同样方式丢弃。

## 备选方案

**把 Feature 记录里的 `prompt` 字段直接去掉。** 否决：记录形状对每一种卡片都是同一个形状，没有 `prompt` 键的 Feature 会是第二种形状，账本、快照投影、agent 工具与浏览器都得认识它。空 prompt 是不引入第二种形状的同一件事，而让它保持为空的那条规则已经就位。

**让操作者为 Feature 保留这个字段，只是运行时不理会它。** 否决：操作者填进去、看板从不读的那个字段，正是这次要去掉的噪声。更糟的是，它在建卡表单与详情页里看上去有意义，而其实什么也不是。

**加一个「运行这个 Feature」的动作，让 Feature 于是能带一条自己的 prompt。** 否决，而且按操作者本人的说法就不在范围内：Feature 可以运行它里面的任务，但 Feature 自己不被运行。让它变得可运行是一项新能力，不是对一个字段的移除。

**给 Feature 一个「运行下一个任务」的按钮，让它启动清单里第一个未完成的任务。** 否决：它藏起了将要运行的是哪一张卡，也让一个按钮代表许多张卡，于是当「下一个」并不是操作者想要的那张时，他无法启动清单里的第二张。运行属于任务，所以运行按钮属于那一行：清单里的每张任务都带着自己的 Run 按钮，操作者按他想要的那一个。Feature 自己则完全没有运行按钮。

**把 Feature 的 prompt 交给它的第一个子任务，而不是丢掉。** 否决：为 Feature 写下的 prompt 于是会作为一条操作者从未为它写过的任务的指令运行，而任务的 prompt 正是那次运行据以被评判的东西。把一条指令悄悄挪到另一张卡片上，比丢掉它更糟。

**只在浏览器里藏掉这个字段，而 Host 照旧接受它。** 否决：浏览器只是调用方之一。模型或 provider 发来的 prompt 仍会被存下，卡片仍会带着一段没人读的指令——同一句谎话，只是低了一层。规则属于 core，浏览器去问它。

**保留规则之前写下的那条已存 prompt，只在运行时不理会它。** 否决：一条没人读的已存 prompt 正是这次要去掉的噪声，而且它会与规则之后建出的每个 Feature 的 prompt 不同——同一个账本里，同一种卡片类型却有三种形状中的两种。规则拥有这个字段的含义，于是账本在每一处行到达的地方重新推导它。

## 后果

- Feature 在建卡表单、编辑表单、详情页以及 agent 读到的卡片里都没有 Run Prompt 字段。
- Feature 也没有自己的 Run 按钮：它的详情页页脚里没有。Feature 拥有的任务由那份任务清单一行一行地启动——每一行都带着一个启动这一张卡的 Run 按钮，而这一行的解除关联住在三颗竖点后面的行菜单里。Task 与 Bug 在自己的详情页上留着 Run 按钮。
- Feature 的运行没有变：它依旧在 dispatcher 预设下派发它里面的任务，一如既往。
- Task 与 Bug 到处都留着这个字段，locale 键（`new.prompt`、`new.promptPlaceholder`、`detail.prompt`）原样不动——这个字段对带它的那些类型还在。
- 账本 schema 不动：没有迁移，没有新键，Feature 存着空 prompt。
- 一行在加载或导入时若带着一条 prompt，而它的卡片类型是 Feature，那么这条 prompt 在加载时被丢掉；类型带 prompt 的行则保留它。于是早于类型系统写下的看板，会失去它的根卡片的 Run Prompt——类型系统早已把那些根卡片变成了 Feature。
- 根卡片默认是 Feature，于是每一处没有指明类型就建出根卡片的表面，现在都会丢弃那张卡片的 prompt。需要 prompt 的测试必须指明一种带它的类型。

## 验证

- `packages/dsh-tasks-flow/tests/feature-run-prompt.spec.tsx` 钉住操作者的表面与 Host 路径：建卡表单不为 Feature 提供字段，却为 Bug 与子任务提供；Feature 的建卡载荷不带 prompt；Feature 的编辑表单不显示字段也不保存 prompt，而 Bug 的两样都做；Feature 的详情页没有 Run Prompt 区块，Bug 的有；建卡路径丢弃 Feature 的 prompt、保留 Bug 的，修改路径同样如此。
- `packages/dsh-tasks-flow/tests/agent-tools.spec.ts` 钉住模型的表面：`tasks_flow_get` 对 Feature 不返回 `prompt`，对 Bug 返回 prompt；带 prompt 去修改 Feature 的 `tasks_flow_update` 让卡片依然没有 prompt。
- `packages/dsh-tasks-flow/tests/controller-use-cases.spec.ts` 直接钉住用例：建卡与修改路径丢弃 Feature 的 prompt，修改路径保留 Bug 的 prompt，而只带 prompt 的 Feature 补丁不算内容补丁。
- `packages/dsh-tasks-flow/tests/feature-run-prompt.spec.tsx` 也钉住账本路径：导入的根卡片丢掉它已存的 Run Prompt，自称是 Bug 的导入卡片保留它的 Run Prompt，而已存的 Feature Run Prompt 在账本再次加载时被清空。
- `packages/dsh-tasks-flow/tests/subtask-view.spec.tsx` 钉住任务清单与页脚的运行表面：清单一行的 Run 按钮启动的正是那一行的那张卡，解除关联不在行上而在三颗竖点后面的行菜单里，Feature 的页脚没有 Run 按钮，而 Task 的页脚仍然有。
