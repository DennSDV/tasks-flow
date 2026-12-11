# Agent Note: 被宿主重新排队的运行保留自己的判定

Status: implemented

## Problem

一张卡片停在 running 列，运行为失败状态，而卡片上任何地方都看不到错误。聊天里什么都没有：运行没坏，模型没走，工作也已经做完了。

该运行的会话日志说明了实际发生的事。第一个 turn 以提供方失败告终——`reason.kind === 'error'`，`reason.error = { code: 'RATE_LIMIT', status: 429 }`。宿主并没有结束会话：它把同一份 prompt 重新排队，作为 source 为 `retry` 的输入（`agent/inbox/spliced` 的 `inserted[].source.kind === 'retry'`，同一份输入也以 `source.kind === 'retry'` 的 `user/message` 到达），第二个 turn 开始，那个 turn 完成了工作。

`HostExecutionRunner.inspect` 读取执行窗口里找到的**第一个** `turn/end`，并据此结算整次运行。于是看板关闭了一次仍在工作的运行，而它写在卡片上的那句话——`agent turn ended with an error`——根本没有指出任何原因：那是关于看板本身的一句话，不是关于提供方的。卡片因此保留「прогон упал」标签并留在 `running`，因为失败的运行从不移动卡片；而操作者也无从得知，这次失败的原因宿主早已自行恢复。

一个报告里藏着两个缺陷：判定取自错误的 turn；指得出原因的失败却不说出来。

## Decision

**运行的判定由 `src/core/turn-verdict.ts` 从会话的整个 turn 历史算出。** `turnVerdictOf(events, { startedAt, now, graceMs, teammate, awaitUserAnswer })` 按序号顺序读日志，并按以下次序决定：

- **运行自己的第一个 turn 完成了** → 运行成功。该会话里更晚的 turn 属于写下它的人（接手会话的操作者），不属于这次运行。
- **运行的第一个 turn 失败，而宿主重新排队了 prompt** → 重新排队之后的那个 turn 才是这次运行自己的结果：同一份 prompt 又跑了一遍，它挣到的就是这次运行挣到的。判定取重新排队之后的**最后一个** `turn/end`。若该会话在那之后又开启过 turn，说明会话此刻仍在工作，判定仍为 `pending`（`session-continued`）。
- **运行的第一个 turn 失败，而宿主尚未重新排队** → 该失败被**暂扣**一段宽限期，之后才成为判定。宿主在可恢复的提供方失败之后会重新排队 prompt，而这次重排会晚一点到达（何时到达由提供方自己的退避决定）；看板不能抢在恢复机会到来之前关闭运行。
- **失败指出的原因不在宿主的重试名单里** → 该失败当即成为判定。日志里没有任何迹象表明会话还能把工作接起来。
- **常驻队友**（`whileRunning === true`）在 turn 结束后仍保持会话存活，因此判定只取第一个 turn，其后一概不算。

**以向操作者提问而结束的 turn 不结算运行。** 会话日志里没有「模型提问了」这个事件：模型用自己的话结束 turn，而回答稍后作为 source 为 `user` 的普通消息到达。因此这种 turn 唯一可机读的迹象，是**已完成** turn 的收尾散文——该 turn 内最后一个带文本的 `assistant/message`（在上一个 `turn/end` 之后、且不早于运行开始）——在去掉结尾空白、引号与强调符号后以 `?` 或 `？` 结尾。失败的 turn 无论最后说了什么都仍是失败。当运行自己的第一个 turn 这样结束、且调用方允许等待时（`inspect(..., { awaitUserAnswer: true })`，只有卡片自身运行的核对会传），运行以 `awaiting-user` 为原因保持打开：看板既不写成功也不写失败，卡片不会变红，也不会得到 `report-missing`。操作者的回答所开启的那个 turn 属于运行自己，因此判定取运行的**最后一个** `turn/end`：再次提问则再次 `awaiting-user`，turn 进行中为 `session-continued`，完成的 turn 为成功，失败的 turn 为它自己的失败（代码可续跑时在宽限期内暂扣）。契约是「以自己说出的话作判断」的会话——评审、测试、冲突处理——不等待：它们的沉默不是批准，它们的提问不是判定。

**被暂扣的失败等待 `TURN_FAILURE_GRACE_MS`（120 秒），按看板自己的时钟计量。** 宽限期自失败那一刻起算，而不是自最后一次轮询起算，因此在期限内仍在推进的会话不受影响。暂扣覆盖的代码集合是 `CONTINUABLE_FAILURE_CODES`——`RATE_LIMIT`、`SERVER`、`TIMEOUT`、`TRANSPORT`、`EMPTY_RESPONSE`、`STREAM_CLOSED`、`INVALID_TOOL_ARGUMENTS`——与宿主自己的续跑策略重试的集合完全一致，因此看板等待的时长恰好等于宿主的等待时长。不在该集合里的失败不会自行长成新 turn，看板当即结算。

**指得出原因的失败会说出来，同时保留原有措辞。** `turnFailureText` 对没有可读原因的失败返回 `agent turn ended with an error`（历史记录建立在这句话之上），而当 harness 记录了提供方的 code、status 与 message 时返回 `agent turn ended with an error: RATE_LIMIT (429): provider is busy`。其他种类的失败保留 `agent turn ended without completing: <kind>`。

**看板的时钟是一张具名的面孔。** `TasksFlowRuntimeFaces.now` 让部署方决定被暂扣的失败何时到期；runner 通过 `private now()` 读取它，Host 传入看板自己的时钟（`host-service.ts`）。没有这张面孔时使用宿主时钟。

**暂扣会被记住，因此安静的会话不必重读。** `HostExecutionRunner.failureHolds` 按会话保存：暂扣时的最新序号、到期时刻，以及失败文本。暂扣在扫描备忘的短路**之前**读取（原地不动的会话正是备忘会短路掉的那种情形），而会话一旦移动就立即丢弃它：运行继续了，新的 turn 才是判定。

## Testing

`packages/dsh-tasks-flow/tests/turn-verdict.spec.ts` 以纯函数覆盖上述规则：被重新排队的运行成功；被重新排队的运行仍在进行则保持 pending；可续跑的失败在宽限期内被暂扣；宽限期之后的失败报出自己的原因；没有名字的失败当即结算；`interrupted` 的 turn 报出自己的 kind；完成的 turn 胜过后来操作者的 turn；没有 turn end 就没有判定；队友依其完成的 turn 结算；失败文本带着原因；可续跑代码集合。

同一文件覆盖提问的 turn：turn 在提问时运行等待，下一个 turn 再次提问时仍然等待；回答开启的 turn 在工作期间让运行保持 `session-continued`，并按它挣到的结果（成功或失败）结算；不以问号结尾的散文当即结算；最后一句话是问号的失败 turn 仍按失败暂扣；队友仍依其第一个完成的 turn 结算；被强调符号包住或用全角问号写出的问题仍被认作问题；写在运行开始之前的问题不属于这次运行；看板不允许等待的会话仍按提问的 turn 结算。

`packages/dsh-tasks-flow/tests/host-runner.spec.ts` 覆盖同一规则在 runner 一侧的表现：操作者看到运行挺过宿主重新排队的提供方失败；操作者看到可恢复的提供方失败先被暂扣，随后连同原因一起报出。提问 turn 在 runner 一侧也在其中：`inspect(..., { awaitUserAnswer: true })` 对 turn 以提问结束的会话返回 `{ outcome: 'pending', reason: 'awaiting-user' }`。

`packages/dsh-tasks-flow/tests/host-service.spec.ts` 覆盖卡片：运行等待回答期间，卡片留在 `running`，执行仍未关闭，没有失败相位，色调为运行中；回答与它开启的 turn 结束之后，卡片按那个 turn 挣到的结果结算。

## Alternatives considered

**改读执行窗口里**最后一个** `turn/end` 而非第一个。** 否决：操作者接手后的会话最后一个 turn 不是这次运行的 turn。一次成功之后被继续的运行会被人的 turn 结算，而一个结局糟糕的人的 turn 会把成功的运行结算成失败。重新排队这件事，正是把运行自己的 turn 与其后的 turn 分开的那个事实。

**像从前那样把每次提供方失败都当作终局。** 否决：这正是缺陷本身。宿主的续跑策略恰好重试七个代码；无视重排的看板会报出宿主早已恢复的失败，而卡片关于它的唯一证据是一句没有原因的话。

**对任何代码的失败都暂扣一个宽限期。** 否决：宿主不重试的失败不会自行长成新 turn，暂扣只会把消息推迟两分钟。暂扣只留给那些能自行长成新 turn 的代码。

**宽限期自最后一次轮询起算，而不是自失败起算。** 否决：持续产生事件的会话会让暂扣永远活着，卡片会以「已知失败、没有判定」的状态停在 `running` 里。宽限期是从失败那一刻起算的一段期限。

**从会话的投影（projections）而不是从日志里认出重排。** 否决：日志已经把重排记成一个 source 为 `retry` 的输入，且有两种形态（`agent/inbox/spliced` 与 `user/message`），而 runner 本来就在走日志找 turn end。从日志里读不需要第二个读取面，也不需要新的键。

**把提供方原因放进单独字段，而不是接在句子后面。** 否决：运行结果只带一个错误字符串，而看板写下的那句话正是卡片历史里显示的内容。把原因接在句子之后，既保留历史文本的可检索性，又把新信息放到读者真正会找的位置。

**当操作者后来回答了问题，就把已经变红的卡片收回来。** 否决：收回路径（`resumeInterruptedRun`）是从同步的 `session/event` 路径得知会话的，那条路径没有网关去读该会话的历史；而用来判定的事实——失败的那个 turn 是否以提问结束——住在 turn 历史里，不在唤醒看板的那个事件里。已经失败的卡片保留它的失败，直到模型写出报告（迟到报告的修复对 `report-missing` 已经这样做）或有人回答它。

**从提问工具而不是从收尾散文里认出问题。** 否决：阻塞式提问（`timeout === -1`）让 turn 保持运行，`inspect` 本来就看到该运行为 pending，不需要任何规则；缺陷出在用自己的话提问并结束 turn 的模型身上，只有那个 turn 的收尾散文能把这种运行与已完成的运行分开。

## Consequences

一次提供方失败、而 prompt 又被宿主重新排队的运行，现在按重排后那个 turn 挣到的结果结算：成功的运行仍然成功，卡片按成功运行的规则离开 running 列，而不是带着「прогон упал」标签停在那里。

真正失败的运行现在会说明原因。卡片显示 `agent turn ended with an error: RATE_LIMIT (429): ...`，而不是一句关于看板的话；操作者不必打开会话日志就能把提供方的限流与缺失的密钥分开。

可恢复、而宿主尚未重新排队的失败，最多被暂扣两分钟后报出。看板之所以等这么久，是因为宿主自己的策略也在等它的恢复；永不恢复的运行在宽限期之后报出失败，而不是当即报出。

运行的判定不再依赖单一事件。`src/core/turn-verdict.ts` 是读取运行 turn 历史的唯一位置，而 runner 保留它已经作出的暂扣。读取单个 `turn/end` 的 `nonCompletedTurnEnd` 判据已经不在了；[引入它的记录](2026-09-23-issue-batch-1707-1708-sub-path-routes-and-failed-reuse-executions.md) 保留它定下的规则——运行只有在取得「turn 已完成」的正面证据时才成功——并改为指向执行该规则的模块。

真正停下来提问的运行会停在 `running`，直到有人回答、在卡片上评论或手动结算该运行；在这条规则之前已经变红的卡片，看板不会收回。这条规则的代价是一次等待的运行，而不是一次失败的运行。

改动的只是插件的 host 半区，因此新行为要在服务重启之后才会到达正在运行的 DSH 服务。
