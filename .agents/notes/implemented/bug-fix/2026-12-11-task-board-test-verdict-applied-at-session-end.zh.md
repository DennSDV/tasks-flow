# Agent Note：测试结论在测试者会话结束时被施加

Status: implemented

本备注修的是[合并之后的项目测试](../feature/2026-12-10-task-board-project-verification.md)那份结论**何时**成为事实；那一份备注拥有测试阶段本身——项目里的测试者会话、工具、回滚与报告。它让测试阶段遵循[评审阶段早已有的时机](2026-12-10-task-board-review-verdict-applied-at-session-end.md)。

## 问题

测试者的工作目录是项目的一份临时检出。而 `tasks_flow_verify` 在工具调用的当场就把结论施加了：`recordVerificationVerdict` 直接调用 `applyVerificationVerdict`，后者第一行就把这场测试从看板内存里那张进行中的表里删掉，并在它的 `finally` 里关掉测试者正站在里面的那份检出——无论结论是什么，而绿灯时 `completeVerifiedCard` 已经先关掉了卡片、连它的分支一起带走。

同一个调用点带来三件事：

1. **卡片宣称了一场它还没结束的测试。** 测试者一按下工具，`isolation.verification.status` 就成了 `passed`，卡片随即离开测试列——而做出这个宣称的那个会话还在运行，还在读项目，还在写它的回答。
2. **活的测试者脚下的地面被抽走。** 它正在读的那份临时检出，在它自己这一轮里被删除了。它接下来尝试的任何事——一个还没跑的门禁、读一个它刚刚引用过的文件——指向的都是一个已经不存在的目录。
3. **这次死亡看不见。** 同一个调用还执行了 `this.verifications.delete(taskId)`，于是 `pollVerifications` 不再认识这个会话，再也不去读它的结局：看板恰恰在测试者开始可能失败的那一刻把它忘了。

同一条路上还躺着一个缺口：工具接受任何持有它的会话送来的结论，于是在根本没有测试者会话在跑的时候也能送达结论；而测试者的简报从未说过它的结论何时生效。

## 决策

**记录与施加是两个事件。** `recordVerificationVerdict` 只记录：它把结论写成 `status: 'recorded'` 并带上 `decision` 字段（`passed` / `failed`），把同一份结论存进看板内存里那场进行中的测试状态（`VerificationState.recorded`），然后回答 `recorded`——卡片继续等在测试列里，什么都没被回滚，临时检出还在磁盘上。`pollVerifications` 负责施加：当 `runner.inspect` 报告测试者会话已经结束，它调用 `verificationVerdictAtSessionEnd`（`src/core/verification-verdict.ts`），把「记录了什么、会话如何结束」折算成结论，再交给原本的 `applyVerificationVerdict`。下游的一切——完成卡片、回滚、报告、标签——都是本来就存在的代码，只是晚了一步运行。

**看板把会话留到它真正结束。** `this.verifications` 里的条目带着它的会话与它已记录的结论，并在结论被**施加**时移除，而不是在被说出口时移除。于是 `verificationInFlight()` 贯穿测试者的整个生命周期保持为真，包括它已经回答之后，看板因此继续读名册，也就能看见那个会话是怎么结束的。

**终局只写一次。** `verificationVerdictAtSessionEnd` 只从一份 `recorded` 结论里取决定；没有结论就结束的会话是 `silent`，而沉默既不是通过也不是回滚。`pollVerifications` 会跳过已存结论已经收束的卡片（`verificationIsConcluded`），因此结论不会被后一次轮询改写——而一个在活的测试者底下强制结算卡片的操作者，也不会被看板推翻。看板内存丢掉已记录的结论时，会从卡片上把它读回来，于是卡片和它的测试不会各说各话。

**在会话死掉之前送达的结论照样施加。** 测试者说过了话，看板不会凭空发明一份它没听见的结论：决定照常执行，并在它的 reason 后面追加 `UNFINISHED_TESTER_NOTE`，让操作者看得见这个会话没收尾。没有结论的崩溃仍然是 `silent`——项目没被测过，由人决定。

**只有看板亲自开成测试者的那趟会话能说话。** `recordVerificationVerdict` 拒绝：不存在的卡片、没有进行中测试的卡片、没有活会话的测试、空的 reason，以及已经开过口的那场测试的第二个结论。

**已记录的结论不会开出第二场测试。** `maybeStartVerification` 把 `recorded` 当作已收束的结论对待：还在说话的测试者不会被一个新的顶替。启动时的对账（`reconcileVerificationPhase`）把一份 `recorded` 结论连同它的会话一起取回，于是记录与施加之间发生 Host 重启时，被施加的是那份决定，而不是一份凭空发明的沉默。

**「卡片等谁」的规则跟着结论走，不跟着宣言走。** `humanPhaseOf`（`src/core/card-phase.ts`）把 `recorded` 视为看板自己的事务——结论在等自己会话的时候，不出现「批准」按钮——并且读 `verificationIsConcluded`，而不是各自手写一份状态清单，于是客户端标签、阶段门与轮询共用同一个「这场测试结束了」的定义。

**测试者被告知时间。** 简报（`verificationPromptSection`）写明：看板在测试者会话结束时施加结论，而不是在工具被调用时；工具的回答也用同一句话重复这一点。

## 考虑过的替代方案

**把拆除移出通过路径，让检出目录活到 `done`。** 拒绝：删除归属于卡片的完成——一张已经完成的卡片的检出目录是多余重量——而完成必须在通过时发生。只挪走拆除会让缺陷的前一半原封不动：卡片照样在一个还活着的测试者期间宣称测试结果。

**在工具调用里把测试者会话结束掉。** 拒绝：测试者自己的回答是它跑过什么的记录，而看板在一个回合的中途杀掉会话，制造的正是本备注所说的那种崩溃。会话应当在模型用完它的时候结束。

**照样立即施加，只推迟完成。** 拒绝：缺陷的两半是同一个关于阶段的谎言。一张合并尚未回滚、分支还在的卡片，不该出现在 `done` 里。

**给测试一个自己的 `crashed` 状态，像评审阶段那样。** 拒绝：评审有一次自动返工要保护，所以崩溃必须和沉默区分开——卡片不该为看板的故障花掉它唯一一次修正。测试根本没有自动返工，于是这个区分改变不了看板做的任何事：两者都把卡片留在测试列等人。区别写在 reason 的文字里。

**拒绝一份会话后来崩溃的结论。** 拒绝：结论是关于项目的证据，而测试者已经把它送到了。把它扔掉会把一份已送达的通过变成「项目没被测过」的沉默。

## 后果

- 一份结论出现两次：测试者活着时的 `recorded`（卡片在测试列、什么都没回滚、检出目录在磁盘、没有批准按钮），以及那趟会话结束时的 `passed` / `failed` / `silent`。
- 测试者的临时检出现在活得比它的决定更长，而死在它的会话终点：看板不再从任何活会话底下删除东西。
- `tasks_flow_verify` 对两种决定都回答 `recorded`；`passed` / `failed` / `needs-human` 仍然是看板施加结论的内部结果，但不再是工具的回答。
- 结论新增可选的 `decision`，一个新状态加入词汇表：字段依旧是增量式的，账本 schema 仍是 v18，旧的卡片记录照样加载。
- 卡片上多了一枚可计算标签（`card.label.testRecorded`），带 `zh` / `en` / `ru` 三语提示。
- Host 半边有改动（结论何时施加、工具回答什么、已记录的结论对阶段意味着什么），因此新行为需用户重启 DSH 服务后到达运行中的服务；客户端半边（标签）需刷新页面。

## 必要验证

- `packages/dsh-tasks-flow/tests/workflow-auto-verification.spec.ts` 在真实 git 仓库上跑真实的看板，并把时间钉住：已记录的结论什么都不推动，测试者保住自己的检出目录；卡片被贴上标签且不等任何人；测试者被告知看板在会话结束时施加它的结论；同一场测试的第二个结论被拒绝；崩溃前已送达的结论被施加并注明崩溃；已记录的结论活过一次 Host 重启，并在会话结束时被施加。
- `packages/dsh-tasks-flow/tests/auto-verification.spec.ts` 在真实 git 仓库上说明同一契约：每一个被施加的效果（完成的卡片、回滚提交、被拒绝的回滚）都发生在测试者会话结束之后，而工具回答 `recorded`。
- `packages/dsh-tasks-flow/tests/workflow-phase-order.spec.ts` 与 `packages/dsh-tasks-flow/tests/workflow-harness-auto-verification.spec.ts` 说明列的走法，以及卡片如何穿过测试者会话的终点而关闭。
