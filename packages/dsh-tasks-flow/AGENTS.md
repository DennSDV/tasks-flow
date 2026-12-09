# AGENTS.md — dsh-tasks-flow

dsh Web GUI 的 Host 权威多列任务看板。任务通过真实 DSH 会话执行，浏览器只负责异步展示与提交动作。

## Host 账本、执行与调度

- 权威账本固定为 `$DSH_HOME/tasks-flow/ledger-v2.json`（文件名为历史沿用），当前 schema 为 `{ schemaVersion: 14, revision, tasks, scheduler }`；旧 v2/v3/v4/v5/v6/v7/v8/v9/v10/v11/v12/v13 文档在 Host 启动时逐字段无损迁移为 v14 写回（v4 为 `ScheduleRule.timeZone` 盖章 Host 时区，v5 曾引入现已移除的执行验收块，v6 加调度计划类型与次数预算，v7 加卡片附件元数据，v8 加卡片预期结果 `expectedResult`，v9 加标签继承模式 `tagInheritance`，v10 加卡片运行结果 `runResults`，v11 加卡片报告要求 `reportResults`，v12 加卡片测试与评审闸门 `needTest` / `needReview`，v13 加卡片类型 `type`，v14 加卡片隔离记录 `isolation`），迁移失败必须明确报错且保留原文件（不静默清零）；旧行残留的 `goalRun`、`skipVerification`、`verification` 字段在加载时直接忽略并丢弃，绝不拒行、不写新值、也不升级 schema；写入必须保持临时文件加原子 rename、损坏文件隔离和 revision 单调递增。
- 卡片的**预期结果**（`TaskRecord.expectedResult`，可选文本）是写给人看、跑给模型用的评判标准：建卡的人写下「怎样才算做对」，Host 把它作为一段英文 Prompt 交给运行中的模型（`src/host-runner.ts` 的 `expectedResultPromptSection`），模型据此检查自己的工作并核对任务的全部要求。该字段属于卡片内容（`TASK_FROZEN_FIELDS`），因此与 Prompt 共用归档/运行中的编辑门；更新时空白文本**清除**它、`undefined` 保留原值；卡片没有该字段时 Prompt 与此前逐字节相同。
- 浏览器文档 `dsh.tasksFlow.v1` 只用于一次性导入且必须保留；导入 marker（`dsh.tasksFlow.v2.hostImported`）只能在 Host 确认后写。别的看板的浏览器键属于那块看板：既不读也不写，一个 origin 只有一个 localStorage 命名空间，共用键会让两块看板互相覆盖任务并互相导入卡片。所有生产变更走 `protocol.ts` 的严格同源 action 协议，UI 不得先写未确认状态。
- 手动与 cron 统一走 `HostExecutionRunner`。钉住的 workspace、agent preset、permission 任一失效都在任务 Prompt 前 fail closed；未钉 workspace 且部署没有可解析的工作区时同样拒绝（原因写明「在卡片上选择工作区」，由浏览器半区按语言渲染），不把决定交给 `session.create` 的进程工作目录兜底，因此空 registry 的新部署需要先建/选工作区才能跑未钉住的卡片；默认每次 execution 创建独立会话，任务开启 `reuseSession` 后可复用上一次会话——复用条件由 `core/session-reuse.ts` 唯一裁定：上一执行已结算、该 session 仍在名册中且空闲（名册未知一律不复用）、且**该 session 不在工作区注册表的归档集里**（issue #2068：归档会话的回合在 `agent/pre-step` 就被宿主门禁拒掉、一个模型请求都不发，看板只会收到 `blocked`，所以必须改开新会话而不是继续那个会话；注册表面不报告归档集时按「未知」处理、保持既有复用行为，绝不当成空集），复用时重新应用钉住的 permission/model 再入队 Prompt，不重命名、不新建。归档被拒时 Host 日志写明卡片 id 与被跳过的 session id，避免「悄悄换新会话」无从诊断。名册与归档集都由这次启动自己读取（`reuseDecision`，`reuseSessionFor` 与 `reworkSessionFor` 共用），不沿用轮询缓存：空闲看板不轮询后，缓存的名册可能已经过期，归档更是随时可发生的用户动作。这条判定是 probe-then-act：归档集读在模型目录、preset 断言、`/permission`、`selectModel` 之前，若用户恰好在这段窗口里归档，Prompt 仍可能进归档会话，宿主门禁会以 `blocked` 结束该回合——这是残留竞态，不在本规则能消除的范围内。命令派发（`/permission`）在目标会话尚未进入内存 `ctx.agents` 时经 `sessionController.resolveAgent` 按需唤醒持久化冷会话（issue #1861），与紧随其后的 `session/selectModel`、`session/prompt` 激活策略一致。
- 会话名册只在看板确有需要名册裁决的事情时读取（issue #1821）：`HostTaskLedger.runtimeView().needsSessionState` 为真，即存在待核对的执行，或运行列里有一张卡片（其结算可能来自本进程未观测到的写入）。空看板、无运行中卡片、无未结算执行、无已启用计划时不轮询，Host 不重建持久化会话行。节奏由配置项 `sessionPollSeconds`（默认 5，1..300，volatile，范围与换算的唯一来源是 `src/core/poll-cadence.ts`）决定；一轮读不到名册（抛错或 `known: false`）按翻倍延迟退避、上限一分钟，可读即清零，因此会话树故障时不会被按轮询间隔反复冲击。该闸门刻意不查扩展注册表：提供方能力面（`TasksFlowExtensionHost`）不含任何会话能力，把扩展算进来只会削弱修复。
- 看板每次执行均为普通单回合运行：runner 应用钉住的 workspace / agent preset / `/permission` / model 后入队任务 Prompt，不派发 `/goal`，也不读取 `session/projections` 判定目标阶段，执行结算只看该回合的 `turn/end` 结果。原两级「以 `/goal` 运行」开关（`goalRunEnabled`、`TaskRecord.goalRun`）与「任务验收」子系统（`goalVerification*` 配置键、`TaskRecord.skipVerification`、`ExecutionRecord.verification`、`tools/pre-execute` 上的 `update_goal` 拦截门、裁判模型调用与证据渲染、`tasks_flow_manage` 的 `reset-verification` 动作、验收报告 UI 与设置卡「任务验收」分区）已整体移除；理由与旧数据兼容见[移除 /goal 运行与任务验收决策](../../.agents/notes/implemented/simplification/2026-11-11-remove-task-board-goal-run-and-acceptance.md)。
- 交接包三元组在执行时覆盖普通钉住字段；有效权限高于权限基线的绑定必须先经 `confirm-permission` 动作人工确认（变更即重新武装），未确认卡片手动执行拒绝、cron 跳过并滚动 `nextRunAt`。基线取配置键 `sessionDefaultPermission`；未设置时跟随宿主自己的默认权限预设（可选服务 `permissionPresets` 的 `catalog().defaultPreset`，即 DSH 新会话的起始权限），按次实时读取，因此宿主设置变更无需重挂载即生效；部署不提供该服务、或它的默认值不是三种沙箱模式之一（如仅限当前会话的 `auto`）时回退 `read-only`。
- cron 使用规则自身的 IANA 时区（`ScheduleRule.timeZone`，缺省跟随 Host 时区）：墙上时间由 `core/schedule.ts` 经 `Intl.DateTimeFormat` 在目标时区解析，夏令时空洞跳过、重复时刻取更早者；日期/星期遵循 Vixie 语义（两个字段都受限为 OR，其余组合为 AND）。账本 schema v4 迁移把 Host 时区盖到未存时区的规则上，使既有规则的触发时刻不随 `TZ` 变化移动。Host 首启或长暂停后的过期出现全部跳过；同任务 running 时不排队、不并发，只滚动下一触发点。
- 调度规则有两种计划（`ScheduleRule.mode`）：`cron` 为循环（`cron` 表达式 + 可选 `maxRuns` 上限，缺省不限次），`once` 为单次（`at` 一个未来时刻，隐含预算 1，不写 cron）。预算由账本内部唯一写入者执行：`openScheduled` 对已用尽的规则拒绝开启，并在同一笔原子提交里把 `runCount` 加一；已到达上限或一次性执行后规则自行 `enabled=false` 并记 `endedReason`，不依赖执行 agent 自关闭。计次只按调度器真正开启的执行（人工执行不消耗、失败不自动补跑）；权限未确认、卡片 running、计划无可达时刻、停机错过时刻都不消耗次数，只记 `skippedReason` 或终态 `endedReason`（一次性错过即 `missed` 终态、不补跑）。重新启用已停止的规则或切换计划类型会重置预算，编辑在跑规则的表达式/时区/上限保留已消耗计数。详情页与新建对话框提供计划类型、带时区时刻、次数上限、已执行/剩余与结束状态，并提供显式取消。
- 重启恢复时，有 session id 的 running execution 继续观察；无 session id 的启动中断标为 cancelled，禁止自动重发。启动恢复与每次会话轮询都会先折叠已可裁决的运行：历史账本里残留的团队执行按 Lead 判定收口，成员全部结算的父子链一并终结（幂等，已折叠的运行不再写入）。会话历史读不到的 execution 不再等同「仍在进行」：名册已判定该会话空闲后仍连续读不到历史达到上限（24 次轮询，约 2 分钟）即带原因判失败，避免无限 pending 把卡片永久留在运行列。
- 子任务层级由 Host 唯一裁定：`TaskRecord.parentId` 的深度上限是配置项 `maxSubtaskDepth`（1..3，默认 1），创建、`set-parent` 关联与导入修复共用 `src/core/subtask.ts` 的存在性/环/深度判定，浏览器只据此启停控件。一次执行开几个会话与树深无关：单卡执行只开它自己一个会话，子任务由这个会话自行派发（见上节「父卡自治派发」）。权限门只看被运行的那张卡自身解析出的绑定：父卡不因子卡钉住未确认的高权限被拒，因为子卡根本不启动；子卡自行执行时，继承来的权限仍按祖先链解析，并连同提供它的祖先的人工确认戳一起过确认门，而权限绝不在创建时复制到子卡卡片上，workspace/模式/模型按用户看到的预填值存卡。配置项 `runLaunchWidth`（1..16，默认 3，volatile，范围与换算的唯一来源是 `src/core/launch-width.ts`）只决定多张卡同时要执行时，同一刻最多几个执行被准入创建会话，其余排队：队列在 run group 之间轮转、组内 FIFO，排队中的 execution 若已被结算则不再启动，Host 停止时仍在排队的执行记为 `cancelled`（退回调度次数，与中断恢复同义）；单卡执行只开一个会话，所以它不改变单卡的执行形态。已在运行的任务不进入新的 run group（cron 同样），且运行中的参与者不能被 `set-parent` 改挂或解除关联——它的链接可能仍是某个运行中 run group 的父指针。

- 新建卡片的执行目标默认值由看板设置卡的「新建卡片默认值」专题给出，四个键 `cardDefaultMode` / `cardDefaultPermission` / `cardDefaultModel` / `cardDefaultReasoningEffort` 都默认空 = 不设置，且都是 volatile：改动即时生效、只作用于之后新建的卡片，留空时创建行为与未配置一致。它们只是预填，不改变任何既有语义——取值优先级为「新建对话框的显式选择 > 复制卡片的源卡或新建子任务的父卡已钉住的值 > 看板默认值」，父卡权限永不参与（权限不在创建时复制到卡片上，见上一条）；思考档位默认值只在卡片最终钉住的模型就是 `cardDefaultModel` 时才生效，未配置默认模型时失效；高于会话权限基线的默认权限仍只是预填，执行前的人工确认门照旧。Host 创建路径按 opt-in 补齐：创建动作带 `applyCardDefaults: true` 时只填调用方没有给的值，目前由 `tasks_flow_create` agent 工具设置；扩展提供方的 `tasks.create` 与旧数据导入不传该标志，行为不变。契约见[新建卡片默认值决策](../../.agents/notes/implemented/feature/2026-10-14-task-board-new-card-defaults.md)。

- 思考档位的模型绑定、清空与继承以[思考强度决策](../../.agents/notes/implemented/feature/2026-10-11-task-board-reasoning-effort.md)为准。

## 配置文档与配置窗口

- 配置的权威位置是 Host 为本插件保存的那份配置文档：`tasks-flow` 设置命名空间（host 半区 `src/index.ts` 的 schemastery schema，设置卡经 `bindSettingsForm(ctx)` 绑定它）。浏览器的 `localStorage`（`dsh.tasksFlow.v1`、`dsh.tasksFlow.v2.*`、来源分组折叠、紧凑列开关、隐藏列选择 `dsh.tasksFlow.hiddenColumns.v1`）只保存视图状态，**绝不**保存配置值：配置决定 Host 的行为（公告、启动宽度、每日 token 上限、新建卡片默认值），浏览器本地的存储只会回答写下它的那一个浏览器。
- 看板头有一个配置按钮，打开看板之上的模态窗口（`src/client/board/ConfigurationModal.tsx`）。看板头与设置卡是**同一份文档的两个视图**：二者渲染同一个主体组件 `src/client/TasksFlowSettingsBody.tsx`，跑在同一份表单上，因此不可能漂移；窗口不保存任何自己的拷贝。
- 窗口里的提供方席位缺席：扩展席位 `tasks-flow.settings.section` 与它需要的 dispatch 只存在于设置页，所以看板窗口只渲染本插件自己的专题，提供方的配置仍在设置页可达。
- 窗口关闭时先冲掉待写入的草稿（`configuration.actions.save()` 先于 `onClose()`）：输入的值要等输入停下来才写入，关闭手势（页脚按钮、背景点击、Escape）不得把它丢掉。只读文档与被拒绝的写入都如实写出来。
- 配置表面在挂载时交给看板（`registerTasksFlowPanel(ctx, controller, settingsCard.configuration())`），因此没有配置文档的看板不渲染配置按钮。
- 契约全文见[看板配置窗口决策](../../.agents/notes/implemented/feature/2026-12-08-task-board-configuration-window.md)。

## 每日 token 上限

- 配置键 `spendBudgetTokens`（默认 `0` = 不设闸，volatile，每次判定实时读取）计量的是**看板自己的工作**：`src/host-spend.ts` 的 `HostSpendLedger` 折叠 `session/event` 流，只统计看板自己拥有的会话——看板为卡片开的会话（`onBoardSession` 回调登记）以及这些会话派生的子代理子会话（`header.origin === 'subagent'` 且 `header.parentSession` 属于看板）。操作者自己的对话不是看板的工作，不消耗看板的额度。
- 口径是 `inputTokens`（未缓存）+ `outputTokens`（已含 reasoning，不再叠加）+ `cacheReadTokens` + `cacheWriteTokens`，按本地日期 `YYYY-MM-DD` 分桶，单位是 token 而不是金额。计数落在看板自己的文件 `$DSH_HOME/tasks-flow/spend-ledger.json`（原子写 + 短防抖 + 损坏文件隔离），因此跨重启有效；防抖窗口内被杀的 Host 丢失未落盘的那部分，当天的上限因此偏低而不是偏高。
- 两道闸：动作路径（`run`/`rerun`）以 `spend cap reached: N tokens of M today; raise the cap in the task board settings` 拒绝，定时路径（`openScheduled`）把同一句写进 `scheduler.error`、跳过本次触发且不消耗计划次数。文件读不出来时那一天报为无法计量（`usedTokensToday` 返回 `undefined`），闸门因此不拒绝任何运行，而不是靠猜测拒绝。
- 契约全文见[每日 token 上限决策](../../.agents/notes/implemented/feature/2026-10-18-task-board-spend-cap.md)。

## Feature 卡片的 token 计数与模型显示

- **只有 Feature 计数**：Task 是叶子、Bug 是独立的，两者都没有「里面」可以加总，因此它们的面板与从前逐字节相同（不渲染折叠、不多一行、不读只有 Feature 才用的 locale 键）。判定只问 `src/core/task-type.ts` 的 `taskTypeOf`。
- **口径是 Feature 自己的运行加上它内部所有卡片的运行，加起来只有**一个**总数**（`src/core/feature-spend.ts` 的 `aggregateFeatureSpend` 顺着父链接走）。**不按卡片拆**：操作者问的是「这个 Feature 花了多少」，因此面板只给一个合计，再**只按模型**分摊（`models: [{model, tokens, kinds}]`，多的排前面）。两个卡片共用的会话只被计一次，因此合计是各张卡片合计的和，绝不重复计数。面板**不列内部卡片**——内部卡片不是操作者要问的东西。
- **每个数字都按输入 / 输出 / 缓存三分**（`SpendKinds {input, output, cache}`）：输入是模型读进来的，输出是模型写出去的（已含 reasoning），缓存是 `cacheReadTokens` + `cacheWriteTokens`（读缓存与写缓存是同一种花费，操作者问的是「用没用缓存」，不是哪一半）。合计与每个模型各自带一份三分。
- **计量落在看板自己的花费账本**：`src/host-spend.ts` 的 `HostSpendLedger` 除了当日桶，还记住每个会话花了多少、它的调用来自哪些模型（读 `assistant/message` 的 `message.source.model`，不是卡片钉住的路由）以及各自的三分。被派发的子代理子会话记在派发它的那个会话头上——子会话的 token 是那个看板会话往下做的工作。文件形状版本从 1 升到 **4**（v2 记每会话合计与模型名，v3 把模型名换成**各模型的 token 份额**并记下已读到的事件序号，v4 把每个会话与每个模型的那份额再拆成输入 / 输出 / 缓存）。
- **旧账本必须补读，否则永远是 0**：账本只统计**本进程看到过**的事件，所以账本存在之前跑过的 Feature 会读作零。Host 启动时因此从会话自己的日志里补读一遍（`src/host-spend-history.ts` 读 `$DSH_HOME/sessions/<工作区>/<会话>/session*.jsonl*`，zstd 亦可；`src/host-spend-recovery.ts` 驱动）：补读到的是**绝对**读数并带事件序号，因此之后到来的实时事件只会加一次。读不到的日志**不猜**，那个会话仍然记作零并被算进「读不出」的计数里。没有事件序号的旧读数（v3 及更早）算作待补读，因此三分与模型份额一定会被重新读到，而不是留空。
- **Host 发布，浏览器镜像**：快照的 `featureSpend` 字段按 Feature 卡片 id 给出合计、各模型份额与三分；控制器像镜像其它 Host 拥有的常量那样镜像它（不带过期的旧值——Host 不发布即表示不计量）。花费另有 `spendRevision`：账本一变它就前进，SSE 帧带着它，浏览器的镜像与之不符即重读 `/state`，因此新发生的花费会自己出现在界面上（帧是节流发布的，5 秒一次，不为一次模型调用读一次状态）。
- **界面**：折叠区（`FoldSection`）坐在 `src/client/board/TaskDetail.tsx` 执行列的**最上面**，默认合上，摘要带着合计 token；展开后是「各模型用量」一行一个模型、它花的 token 与它自己的三分；没有归到任何模型的 token 单独说明，不摊给任何模型。
- 任务账本的 schema 不变（无新卡片字段、无新状态、无迁移）。Host 之外完成的运行（`record-external-outcome`）没有会话，因此读作零。
- 契约全文见[Feature 卡片花费计数决策](../../.agents/notes/implemented/feature/2026-12-09-task-board-feature-spend.md)。

## 浏览器镜像与推送

- SSE 只提示 `revision` / `scheduler` / `power`，不携带任务。镜像的重读入口只有五个：变更帧（revision 前进）、连接建立或重建（`EventSource.onopen`）、页面恢复可见、流报错（`EventSource.onerror`，按 `STREAM_ERROR_NOTIFY_MS` 节流）、以及镜像里仍有未结算执行时的一次有界校验读取（`src/client/pending-verify.ts`，`PENDING_VERIFICATION_MS` 15 秒）。无未结算执行的空闲看板一次都不读，符合「空闲看板不轮询」。
- 流必须能被判定为失效：`/api/tasks-flow/events` 的写失败（Node 只在写回调里报告，返回值是背压而非错误）与响应 `error` 事件都立刻清心跳、注销订阅并 `destroy` 响应，浏览器因此看到连接关闭、`EventSource.onerror` 触发重读。心跳是 SSE 注释帧，浏览器不把它交给面板，所以它只负责在链路上保活，不是数据帧，也不得被当作数据帧使用。
- 为什么必须有校验读取：帧是唯一无法从浏览器验证的信号——连接可以保持打开却不再投递（半开套接字、停读的中转），此时既没有 `onerror` 也没有帧，镜像会一直显示「进行中」，而账本早已写入 sessionId 并结算。

## 标签继承

- 模式长在**父卡片**上（`TaskRecord.tagInheritance`，取值 `all` / `prompt` / `none`），因为它是父卡片对子任务的表态，不是子卡片自己的属性。缺省（字段不存在）= 不继承：字段出现之前写的卡片因此什么都不传，与从前逐字节一致。
- 事实源唯一：`src/core/tag-inheritance.ts` 的 `selectInheritedTags`（选哪些标签）与 `applyTagInheritance`（重算整本账本的继承标签）。两侧（host / client）共用这一份实现，禁止在别处再写一份同义推导。
- `prompt` 只传**带执行提示**的标签：没有提示的标签只作展示与筛选，复制到每个子任务上只会掩盖哪些标签真正影响运行。`all` 传全部。
- 继承是**活的**，不是创建时的一次性拷贝：创建子任务、关联子任务（`set-parent`）、改父卡片标签、改模式、整账本重命名/删除标签、以及加载与导入，都在同一笔事务里重算子任务的标签。父卡片去掉的标签会被收回，父卡片新增的标签会被带上。
- 子卡片自己的标签**不会被父卡片收走**：继承来的副本与卡片自有标签分开记录（`TaskRecord.inheritedTags` 记名字，`TaskRecord.tags` 仍是合起来的那一份，看板只显示一个列表）。子卡片自有的同名标签**优先**于继承来的同名标签，且不记为继承，因此父卡片侧后来的改动抢不走它。
- 字段语义与门禁：`tagInheritance` 是闭集三值，线上闸门（`protocol.ts`）拒绝未知值，`store.ts` 的加载修复把未知值降级为「不继承」；账本 schema 因此升到 **v9**（v8 只加卡片的预期结果，v9 只加标签继承模式），旧文档经既有迁移路径无损升级。
- 表单写入的是用户**选中**的模式：尚未声明模式的卡片（字段出现之前写的卡片）也能从表单声明一个，因此表单发送选中的值而不是「清除」的 null；用户没动过的表单一个模式都不发，未声明模式的卡片依旧不声明模式。
- 该模式不是**冻结内容**：它不描述一次运行做了什么，只描述子任务拿到什么，因此与标签一样在首次执行后仍可编辑。

## 卡片运行结果（runResults）

- 卡片的**运行结果**（`TaskRecord.runResults`，可选列表）是这张卡跑过什么的历史：每条 `RunResultRecord` 带 id、写入时刻、摘要、步骤、文件、提交、prompt 快照，以及它所属的 execution 与 session。字段是增量式的：字段出现之前写入的卡片没有它，行为与从前逐字节相同。
- 事实源唯一：`src/core/tasks.ts` 的 `normalizeRunResults` 逐条修复存储值，与执行摘要/返工的修复同一套口径。**没有非空 `summary` 的记录只丢自己**，绝不因此丢掉卡片；列表裁掉空白、去重（保留原顺序）并按上限收敛（摘要 4000 字符、步骤 50 条 × 1000 字符、文件 200 条 × 500 字符、提交 100 条 × 200 字符、prompt 64 KiB 并按行边界截断）；**记录条数不设上限**，历史有多长就存多长。
- **文本长度上限是配置项，不是常量**：这些长度由配置文档里的六个 volatile 键给出（`runResultSummaryMaxLength` / `runResultStepMaxLength` / `runResultFileMaxLength` / `runResultCommitMaxLength` / `runResultPromptMaxLength` / `executionSummaryMaxLength`），默认即上表的值，因此没人配置的看板行为与从前逐字节相同。含义的事实源唯一：`src/core/text-limits.ts`（负数 = 不限长，整段照存；0 = 这段文本**不写入**；正数 = 裁到这么多字符）。逐字段的落法：摘要上限 0 ⇒ 该记录没有可用摘要，因而整条丢弃（既有规则）；步骤/文件/提交上限 0 ⇒ 该清单为空；prompt 上限 0 ⇒ 不存快照；收尾摘要上限 0 ⇒ 该执行不记收尾摘要。**条目数上限（步骤 50 / 文件 200 / 提交 100）仍是硬编码的计数上限**，它们不是文本长度，因此不随配置变化。
- 配置值由 Host 唯一裁定：账本（写入、加载修复）与 runner（结算时的收尾摘要）都通过 `textLimits` 这条实时读取的配置面接住它，改动即时到达下一次写入；浏览器半区不认识配置，解析镜像文档时用默认值。
- 加载时逐条修复：`src/core/store.ts` 的 `parseLedger`（浏览器文档与 Host 账本共用）与 `src/host-ledger.ts` 的加载器都按上面的口径修复该字段，因此手改过的账本只会丢掉坏的那条记录。
- 该字段**不是**冻结内容：结果是在执行尚未结算时写下的，因此它不在 `TASK_FROZEN_FIELDS` 内，也不受 `canEditTaskContent` 的内容门限制（归档卡片仍然整体不可改）。
- **写入口只有工具**：`tasks_flow_report`（`src/host/agent-tools.ts`）是模型写下结果的唯一途径，走 `report-result` action（`src/protocol.ts`）经同一个 `TasksFlowHostService` 落到账本。动作集合为 `record` / `update` / `delete` / `clear`；`record` 追加一条（`summary` 必填，`steps`/`files`/`commits`/`prompt`/`executionId`/`sessionId` 可选），`update` 只改文字，`delete` 删一条，`clear` 清空整段。**记录不会自动产生**：模型不调用工具就没有结果。
- 规则事实源唯一：`src/core/use-cases/task-result.ts` 的 `applyReportResult` 决定一切（归一化、限长、拒绝归档卡片、拒绝改写运行事实），工具面、线上闸门与账本都只调用它，不得在别处再写一份同义推导。**运行事实不可手改**：`prompt`、`createdAt`、`executionId`、`sessionId` 只有 `record` 能写入，`update` 触碰它们即被拒绝。
- 账本 schema 因此升到 **v10**（v9 只加标签继承模式，v10 只加运行结果），旧文档经既有迁移路径无损升级：没有该字段的卡片迁移后依旧没有该字段。
- **浏览器半区的三扇窗**（`src/client/board/`）：详情页「结果」区（`RunResults.tsx`）只放摘要、步骤与计数器，其余各走自己的窗口——全量 prompt（`PromptWindow.tsx`，等宽块 + 滚动，不截断）、改动文件与提交（`RunResultFilesWindow.tsx`，两列等宽清单）、记录编辑（`RunResultEditorModal.tsx`）。窗口复用看板既有模态机制（`overlay.tsx` 的 `useDialog`/`usePresence`），不另造骨架。
- **改结果走同一条协议**：编辑保存走 `report-result` 的 `update` 操作（浏览器经 `BoardController.updateRunResult`，与模型自己的 `tasks_flow_report` 同一动作），因此 Host 仍是规则的唯一裁定者，保存后列表由确认过的快照刷新，无需重载页面。
- **只有文字可改**：`summary` 与 `steps` 可编辑（步骤可增删与上下移）；`prompt` 是这次运行的事实，只读呈现，不可编辑。**归档卡片不显示任何编辑按钮**（归档卡片整体不可变）。
- 契约全文见[卡片运行结果决策](../../.agents/notes/implemented/feature/2026-12-08-task-board-run-results.md)；写入口的决策见[运行结果工具决策](../../.agents/notes/implemented/feature/2026-12-08-task-board-report-tool.md)；每次运行被要求写下这份报告的决策见[工作报告 Prompt 决策](../../.agents/notes/implemented/feature/2026-12-08-task-board-work-report-prompt.md)。

## 工作报告 Prompt 段

- 看板发起的每次卡片运行，其 Prompt 末尾都带一段工作报告要求（`src/core/work-report.ts` 的 `workReportSection`，措辞的唯一事实源）：报告按顺序说清四件事——完成了哪些任务、做了哪些改动、得到了哪些结果、遇到了哪些重要偏差或问题；没有内容的部分直说没有，做不完的运行说明是什么挡住了它。
- 报告用 `tasks_flow_report` 写在**这次运行正在跑的那张卡片**上（卡片 id 进 Prompt），落在该卡片的运行结果里；运行在最终答复里点名这个位置——卡片 id 与工具回报的结果 id。一份运行只写一份报告，要改就用 `update` 改写同一条结果，不追加第二条。
- 该段只在看板**存得住报告**时加入：runner 在启动时读运行期面 `TasksFlowRuntimeFaces.reportTool`（其值来自 `src/index.ts` 里的工具注册状态），因此不提供工具注册表的部署保持 Prompt 逐字节不变，也绝不要求一份存不下的报告。
- **这一段是运行 Prompt 里唯一的报告说明**：同一张卡片不会再收到第二段报告要求（卡片级的报告要求段落已删除），因此模型只读到一次「写下报告」的指示，措辞也只有这一份（来自设置）。拒绝报告的卡片（`reportResults === false`）则不带这一段——见下节。
- **措辞归操作者所有**：这一段是配置文档里的一份模板，默认值是看板自带的措辞（`DEFAULT_WORK_REPORT_INSTRUCTION`）。设置卡的插件卡与看板配置窗口（同一份文档的两个视图）里有一个「工作报告指令」专题，其中的文本框**预填当前在用的指令**并允许就地编辑；写空 = 用回看板自带的措辞（unset，而不是存一条空字符串）。模板用 `%CARD_ID%` 指名卡片的位置（故意不带花括号：文案字典会插值 `{name}`，那种形状会在走向读者的路上被吃掉），看板在拼装 Prompt 时填入卡片 id 并做分隔符中和。配置键 `workReportInstruction` 是 volatile 且实时读取：改动到达此后开始的运行，已经在跑的那些仍带着它们开工时的措辞。

## 卡片报告要求（reportResults）

- 卡片的**报告要求**（`TaskRecord.reportResults`，可选布尔）是这张卡对**自己的这次运行**说的话：它要不要写下这次运行的结果。三态：`true` 要求报告，`false` 明确不要，字段缺席什么都不要求。
- 这段要求是**卡片内容**：它在 `TASK_FROZEN_FIELDS` 内，与标题/描述/Prompt 共用归档/运行中的编辑门；patch 里 `undefined` 保留原值，显式 `false` 撤回要求。
- Prompt 里的落点是 `src/host-runner.ts` 的 `workReportPromptSection`：卡片级**没有**自己的报告要求段落，运行 Prompt 里只有工作报告段那一份措辞（来自设置）。`reportResults === false` 的卡片**不带**工作报告段（卡片自己说了不要，就不问）；`true` 与字段缺席的卡片都带这一段，且只有这一段。因此模型只读到一次「写下报告」的指示，措辞也只有一份。
- **要求只是要求，不是闸门**：卡片自己的 Prompt 里写了「不要报告」时以卡片为准。因此 Host 绝不因为这张卡没写报告就判它失败。
- 卡片没有该字段时，Prompt 与「该字段出现之前、且看板存得住报告」的 Prompt **逐字节相同**；`reportResults === false` 时同样不出现任何报告段落。
- 派发段（列出未完成子卡的那一段）在**有**开了报告要求的子卡时，额外点名该子卡要用 `tasks_flow_report` 写下结果；一个都没有时该段与此前逐字节相同。
- 表单（`src/client/board/TaskForm.tsx` 与新建/编辑弹窗）在描述与 Prompt 旁边给出这个开关：新建默认「是」，编辑只在操作者改动过时才把这个值放进 patch。
- **打开卡片后同一个开关在右栏**（`src/client/board/TaskDetail.tsx` 的 `ExecutionSettingsSection`，与工作区/预设/权限/模型这些启动参数同处）：改动即刻写回卡片，不必再开编辑弹窗。它属于卡片内容，因此运行尚未结束时禁用并写明原因，归档卡片没有这个开关；右栏只留一行短说明，完整解释挂在开关的 tooltip 上（这一栏不放长段落）。
- 账本 schema 因此升到 **v11**（v10 只加运行结果，v11 只加报告要求），旧文档经既有迁移路径无损升级：没有该字段的卡片迁移后依旧没有该字段。
- 契约全文见[卡片报告要求决策](../../.agents/notes/implemented/feature/2026-12-08-task-board-report-request.md)。

## 卡片测试与评审闸门（needTest / needReview）

- 卡片带**两个互相独立的闸门**：`TaskRecord.needTest`（要不要过一道测试）与 `TaskRecord.needReview`（要不要过一道评审）。每个闸门再带一个**模式**：`needTestMode` / `needReviewMode`，取值 `auto` / `manual`（`GateMode`），缺省为 `manual`。
- 闸门是**卡片设置**，不是卡片内容：它说的是运行**之后**这张卡等哪一道工序，不是一次运行要做什么。因此它不在 `TASK_FROZEN_FIELDS` 内——运行未结束时照样可改，归档卡片整体不可改（归档卡片根本不渲染右栏的设置块）。
- **`auto` 由看板自己移列**：`auto` 表示运行成功后看板自己把卡片移进「测试中」/「评审中」列；`manual` 表示这一步由操作者手工完成。事实源唯一：`src/core/tasks.ts` 的 `gateColumn(task)` 给出这张卡该待的列（`undefined` = 没有闸门要它待），`settledStatus(task, outcome)` 在成功时先看闸门再看原来的落点，因此**所有结算路径**（Host 运行结算与外部结果登记）走同一条规则。
- **两道闸门是一段顺序**：先测后评，**第一道要求的闸门说了算**。测试闸门是 `manual` 时，即使评审闸门是 `auto`，看板也不会跨过操作者要亲手做的那一步。
- 失败不落闸门列：闸门等的是**成功**的工作，运行失败仍进「已失败」列。
- 闸门是**增量字段**：字段出现之前写的卡片没有它，行为与从前完全一致；加载修复（`src/core/store.ts` 的 `parseLedger`）把非布尔的闸门值清成「无」、把不认识的模式降级为 `manual`，绝不因此丢掉整行卡片；线上闸门（`src/protocol.ts`）在更新 patch 与导入里拒绝非布尔的闸门值与不认识的模式。
- **打开卡片后两道闸门在右栏**（`src/client/board/TaskDetail.tsx` 的 `ExecutionSettingsSection`，与工作区/预设/权限/模型这些启动参数同处）：每道闸门一个复选框加一个 Auto/Manual 选择器，改动即刻写回卡片，不必再开编辑弹窗。
- 账本 schema 因此升到 **v12**（v11 只加报告要求，v12 只加这两道闸门），旧文档经既有迁移路径无损升级：没有该字段的卡片迁移后依旧没有它。
- 契约全文见[卡片测试与评审闸门决策](../../.agents/notes/implemented/feature/2026-12-08-task-board-test-review-gates.md)。

## 卡片类型（feature / task / bug）

- 卡片带**类型**：`TaskRecord.type`（`TaskType` = `feature` | `task` | `bug`）。类型决定树形：**只有 Feature 拥有子卡片清单**，Task 是叶子（终局的、可独立运行的元素，永远不持有子任务清单），Bug 是独立的（不挂在任何东西之下，也不拥有任何东西）。类型随位置而定：不挂任何东西的卡片是 Feature，挂在 Feature 下的卡片是 Task，挂在 Task 或 Bug 下的卡片被拒。
- 事实源唯一：`src/core/task-type.ts` 的 `taskTypeOf` / `canOwnChildren` / `childTaskType` / `isStandaloneType`（含 `ROOT_TASK_TYPES` 与 `CHILD_TASK_TYPES`）。建卡用例（`src/core/use-cases/task-create.ts`）、关联用例（`src/core/use-cases/task-parent.ts`）、看板、详情页、关联面板与 agent 工具面全部只问这一处，因此没有任何表面能接受别的表面会拒绝的树。**类型随位置走**：建卡时由父卡算出类型（Feature 的子卡是 Task），声明的类型与位置不符即被拒；根卡片只能是 Feature 或 Bug（没有 Feature 撑着的 Task 是无主的叶子），关联与解除关联时同样重算——因此旧 Task 实体的根卡片成了 Feature，它下面的卡片成了 Task。
- **Task 是叶子**：`maxSubtaskDepth`（1..3，默认 1）从此不再描述树形——树形已固定为 Feature → Task，这个配置只在类型规则早已禁止的情形里还咬得着。深度闸门仍作结构闸门（存在性、环、已归档父卡），且**排在类型规则之前**，于是环仍按环报。
- **Bug 走共享的工作流**：Bug 与其他所有卡片走同一套工作流、住在同一块看板上——没有缺陷看板，也没有缺陷入口。它穿看板自己的卡片（`src/client/board/TaskCard.tsx`），靠自己的类型徽章被认出来（`cardTypeBadge[data-type='bug']`），列就是看板共享的那七列（`src/client/board/status-key.ts` 的 `STATUS_KEY`）。缺陷阶段（`bugStageOf`）与缺陷列标题（`BUG_COLUMN_KEY`）已随独立看板一并移除，账本 schema 不变（无状态值变化）。
- **类型随卡片同行**：它是线上建卡输入的一部分（`src/protocol.ts` 接受 `type`，闭集之外的名字拒绝）、导入投影的一部分、agent 工具建卡的一部分（`tasks_flow_create` 的 `type` 取 `feature` 与 `bug`），也是账本存下的一部分（`createTask` 写入，`src/host-ledger.ts` 的 `stampTaskTypes` 为类型出现之前写入的卡片补类型）。账本 schema 因此升到 **v13**（v12 只加两道闸门，v13 只加卡片类型），旧文档经既有迁移路径无损升级。
- **缺陷卡片在列里单独成块**：看板的每一列画成两段——常规流程，以及横线以下的缺陷卡片块。分段的唯一事实源是 `src/client/board/bug-band.ts` 的 `splitColumnBands`（卡片类型读 `src/core/task-type.ts` 的 `taskTypeOf`，不看徽章），横线只在确实装着缺陷卡片的列里画出，归档列同样如此；缺陷卡片因此永远不在横线以上与其它类型的卡片混在一列里，横线上标出这一块的名字与卡片数量。这只是浏览器半区的视图决定：不移动、不隐藏、不改写任何卡片，账本与 Host 一行不动。
- 契约全文见[卡片类型决策](../../.agents/notes/implemented/feature/2026-12-08-task-board-card-kinds.md)、[移除缺陷看板与缺陷工作流](../../.agents/notes/implemented/simplification/2026-12-09-remove-task-board-bug-lane.md)与[缺陷卡片分组决策](../../.agents/notes/implemented/feature/2026-12-09-task-board-bug-band.md)。

## 列内卡片的顺序

- **列内的顺序就是账本卡片数组的顺序**：账本把卡片放在一个数组里，一列就是数组里状态相同的那些卡片，因此「卡片在列里的位置」是一次账本写入（`reorder` 动作），不是浏览器自己的视图状态；重载后顺序照旧，因为加载路径保持数组顺序。
- 事实源唯一：`src/core/use-cases/task-order.ts` 的 `applyReorderTask`（把卡片移到自己的列里锚点之前或之后；无锚点 = 落到本列末尾）。控制器（`src/core/controller.ts` 的 `reorderTask`）与 Host 账本（`src/host-ledger.ts` 的 `case 'reorder'`）调的是同一个函数，因此浏览器的乐观顺序与 Host 确认过的顺序是同一条规则。
- **换位不改列**：`reorder` 只改列内的位置，卡片的列由 `move` 动作拥有；线上闸门在 `src/protocol.ts`（接受卡片、非空锚点与 `before` / `after`，其余拒绝），Host 账本 schema 不变（无新字段、无新状态、无新版本）。
- **只能与同列表的卡片换位**：`src/client/board/column-order.ts` 的 `reorderableTogether` 要求同一列、同一段（缺陷卡片块，见[缺陷卡片分组决策](../../.agents/notes/implemented/feature/2026-12-09-task-board-bug-band.md)）、同一来源分组（`src/client/board/source-group.ts` 的 `sourceGroupIdOf`），且两张卡片都过 `src/core/tasks.ts` 的 `canReorderTask`（归档只读、runner 在执行的不动）。
- **结算列不归操作者**：`done` 与 `failed` 按时间分组，顺序是运行历史的，因此不参与换位（`GROUPED_COLUMNS`）。
- 契约全文见[列内卡片顺序决策](../../.agents/notes/implemented/feature/2026-12-09-task-board-card-order.md)。

## 卡片隔离开发（branchIsolation）

- 配置键 `branchIsolation`（`off` | `worktree`，默认 `off`，volatile）决定卡片运行是否在隔离的 git 分支与检出目录里开发；配套键 `branchIsolationBaseBranch` 指定合并回哪条分支（留空 = 仓库当前分支）。没人配置过的看板照旧让卡片在自己的工作区里运行。
- 事实源唯一：`src/core/branch-isolation.ts`（共享模型：模式、分支名、基准分支、记录归一化、Prompt 段落）与 `src/host/git-branch.ts` + `src/host/branch-isolation.ts`（host 半区的 git 管道与生命周期）。两侧禁止各写一份同义推导。
- **检出目录在项目之内**：`<仓库>/.dsh-tasks-flow/worktrees/<cardId>`，因此运行看得见项目的 `node_modules`，能构建也能测试；该目录通过仓库本地的 `.git/info/exclude` 对操作者的检出隐藏，永不提交。
- **会话以 `cwd` 指向检出目录创建，不带 `workspaceId`**（SDK 里两者互斥）；复用的会话保留它已有的目录，不被搬进检出目录。Prompt 多一段英文说明（`isolationPromptSection`），点名目录与分支，并要求模型不提交、不推送、不合并。
- **合并发生在运行结算时**（`settleAndNotify`）：检出目录里剩下的未提交工作先提交到卡片分支，目录被移除并清理，分支随后合并回基准分支。结果落在 `TaskRecord.isolation.merge`（`pending` / `merged` / `no-changes` / `conflict` / `skipped` / `failed`），冲突时附冲突路径清单。**冲突绝不强推**：合并被中止，基准分支保持原样，卡片分支保留。
- 隔离是可选且尽力而为的：工作区不是 git 仓库、注册表不知道它的路径、看板没配置隔离——三种情形下卡片照旧在自己的工作区里运行，原因写进 Host 日志。
- 账本 schema 因此升到 **v14**（v13 只加卡片类型，v14 只加卡片隔离记录 `isolation`），旧文档经既有迁移路径无损升级。
- 契约全文见[卡片隔离开发决策](../../.agents/notes/implemented/feature/2026-12-08-task-board-branch-isolation.md)。

## 卡片附件（issue #1979）

- 字节存放在**看板自己的存储**里（`src/host/attachment-store.ts`）：根目录 `$DSH_HOME/tasks-flow/attachments`，图片在 `images/<sha[0:2]>/<sha>`，文件在 `files/<sha[0:2]>/<sha>/<leaf>`。部署的官方附件存储（`ctx.get('attachments')`）**只被读取它的图片策略**，绝不接收看板的字节——两块看板的文件不得共用一个桶，一块看板的卡片不得指向另一块看板的对象。
- 存储标识带看板自己的命名空间：`tasks-flow:v1:<kind>:sha256:<digest>`（`core/attachment.ts` 的 `ownedAttachmentId` / `isOwnedAttachmentId` / `parseOwnedAttachmentId`）。线上闸门拒绝不属于本命名空间的标识，加载修复丢弃这样的条目；因此旧卡里指向部署存储的引用会消失，而不是保留一条对外来对象的断言。
- 图片校验由看板自己做，且只看**容器**（`src/host/attachment-image.ts`：PNG IHDR/IEND、JPEG SOF 扫描、WebP VP8X/VP8/VP8L、GIF 头与尾），不解码位图；声明类型与容器不符的字节被拒。存储原样保存上传的字节，账本记录的摘要正是那些字节的摘要。
- 账本只存附件**元数据**（`src/core/attachment.ts` 的 `TaskAttachment`）：类型、存储标识、名称、字节数、媒体类型、精确字节的 sha256，以及图片的宽高。绝不写字节、base64、data URL 或上传时间。`TaskRecord.attachments?` 与 `NewTaskInput.attachments` 都是增量字段，旧卡片没有它们时行为完全不变；严格加载归一化逐条修复（丢弃不可用条目，应用数量 8 / 单件 10 MiB / 合计 32 MiB 上限），旧卡片默认为空。
- 附件**名称**只有一种形态：`canonicalAttachmentName` 的规范形（路径取叶子、控制字符与换行折成空格并折叠、去掉首尾空白、有界长度，空则用固定占位）。Host 上传时先规范化再发布，线上闸门只接受**已经是规范形**的名称，因此客户端与 Host 对同一个名字达成一致；图片校验还会比对存储自己的名称。名称进 Prompt，因此它必须是单行且不含任何路径部分。
- 图片元数据必须带**正的**宽高：缺失或非正的宽高在闸门被拒、在加载时被丢弃（绝不补成 0×0），`imageRefOf` 也拒绝无尺寸的记录。
- 同一存储标识在一张卡里只能出现一次：表单与核心按 attachmentId 去重（先出现者胜），线上闸门拒绝重复标识的列表，加载时同样去重；表单对同一份内容只暂存一行。
- 部署的**官方图片批次限额**（`imageLimits.maxImagesPerMessage`、`maxMessageImageBytes`、`maxImageBytes`）与看板的 8 / 10 MiB / 32 MiB 取更严者：部署的策略**只能压低**看板的上限，不能抬高；快照公布生效值，表单按它们拒绝选择，Host 在**写入校验**与**执行解析**两处都拒绝超预算的卡片，因此超预算的图片集永远到不了 Prompt 入队。
- 附件元数据是客户端断言，Host 不相信它：写入账本前必须由 `host-service.ts` 的 `applyVerified` 读回**看板自己的存储**核对（图片读回比对、文件流式重算摘要），无法证明的引用拒绝整个动作。进程内的能力面、agent 工具与旧版 import 都不接受附件，因此伪造的元数据无法进账本。
- 附件存储是**看板自己的服务**（`index.ts` 的 `createOwnedAttachmentStore`），不是部署的可选服务：部署不提供官方附件存储时，看板照常挂载并照常提供附件能力，附件限额随快照公布（部署自身的 imageLimits 更严格时下调公布值）。
- 上传走 `POST /api/tasks-flow/attachments/upload`：图片走 `validateImage` + `saveImage`（类型由容器判定），文件走 `saveFileStream`（字节流式计量与摘要，内存不随文件大小增长）。两条路径都按**实际请求流**字节封顶，返回 Host 自己算出的元数据。超限的请求被拒，**不会进入账本**；存储以临时文件加原子 rename 发布对象，读者不会读到半个对象。图片读取走 `GET /api/tasks-flow/attachments/image?id=`，且只服务**本看板某张卡片引用过**的标识。
- 执行时每次运行都重新解析附件：图片成为 Prompt 的图片部件（排在文字部件之后），非图片文件用**看板自己的存储**的 `fileHostPath(ref)` 可读路径写进独立于交接引用的只读附件小节；路径缺失或不可读时运行在 Prompt 之前失败，绝不静默丢掉附件。
- 图片能力预检用**实际路由**（卡片钉住的模型，或复用会话当前所在路由）与 `ctx.llm.resolveModelInfo(provider, model)`：模型目录没有输入模态信息，不得用于回答该问题。声明了模态且不含 image 时在**Prompt 入队之前**拒绝（会话此时可能已经创建）；模态缺席（未知）时放行。路由**解析不出来**时预检被跳过，此时官方 Host 的检查仍是兜底。
- 看板自己的存储没有删除接口：移除附件或删除卡片只移除元数据，界面与 README 都只承诺「移除」，不承诺物理删除，也不做任何删除绕路。附件在首次执行后冻结，归档卡片同样不可改附件；文本内容的跑后编辑边界见[执行快照决策](../../.agents/notes/implemented/feature/2026-11-22-task-board-execution-content-snapshots.md)。
- 编辑表单只在**结果集合与卡片当前集合不同**时才把附件放进 patch：只改标题或标签的编辑不重读、不重验附件。表单提交期间移除按钮禁用，拖放区可聚焦且可用键盘操作（回车/空格打开文件选择器，按钮自身不被重复触发）。附件失败保留自己的类别：存储不可用在动作路径上同样是 503，而不是被压成 400。
- 契约全文见[卡片附件决策](../../.agents/notes/implemented/feature/2026-10-30-task-board-card-attachments.md)。

## 父卡自治派发

- 执行一张卡片只开它自己一个会话：父卡执行不为任何子任务创建 execution，子卡也不进入运行列，这次运行开出的 run group 恒为单成员。直接点某张子卡执行时它自己就是这次的 root，照旧单独开一个会话——即使它有父卡、自己也有子任务，也不展开。
- root 存在未完成后代时（任一后代不在「完成」列且未归档，口径唯一来源是 `src/core/subtask.ts` 的 `hasOutstandingDescendants` / `outstandingDescendants`），这次执行在启动时强制改用 `TASKS_FLOW_PRESET_ID`（`tasks-flow-dispatcher`，**本看板自己的派发预设**，id、提示词与组合行全部由本包的 `src/dispatcher-preset.ts` 声明，host 半区经 `ctx.agentPresets.register` 向宿主注册表提交）：这是执行时的覆盖，绝不写进卡片的 `mode`。强制生效时跳过 session 复用、新开会话。部署没有注册该预设时 fail closed：卡片进失败列，原因写明缺少 `tasks-flow-dispatcher` 预设，**绝不回落到别的看板的同名/同用预设**；声明了但挂载失败时同样 fail closed（原因写明预设不可用及挂载诊断）。部署运行 legacy Agent Teams 那一代时同样 fail closed（指纹是 `LEGACY_AGENT_TEAMS_TOOL`，即 `spawn_teammate` 这个工具）：那一代的会话不可编排，而定时 / 无人值守执行没有人可回复，因此启动在任何会话存在之前就被拒绝，卡片上写明 `LEGACY_AGENT_TEAMS_REASON`。探测读不到工具注册表时一律按「不是 legacy」处理，强制行为与从前一致。没有未完成后代的卡不受影响，执行形态与平常一致。
- 自己的派发预设由本包声明，不由别的包代劳：`src/dispatcher-preset.ts` 持有 preset id（`TASKS_FLOW_PRESET_ID`）、persona 前缀（看板自己的派发提示词）与组合行（persona / agent-instructions / time-context / 文件与 shell 工具 / todo / web / compaction 组 / delegation 组），`declareDispatcherPreset` 在注册表服务可用时注册、卸载时注销，注册失败只记日志不拖垮看板。组合行只写官方 `@deepseek-ai/*` 包名，注册表在宿主安装的解析基准下挂载它们，因此行解析到宿主自己的那一份。本看板的预设刻意不带 `ask_user_question`：派发可能由定时触发，没人可答，停下来提问会把卡片永远留在运行列。
- 启动 Prompt 多一段派发指令：列出各未完成子卡的标题、任务 id 与状态，说明本次不为它们额外开会话，要求先用 `tasks_flow_get` 读子卡，再用 `subagent` 按依赖顺序派发（互不依赖的可以并发），完工前用 `tasks_flow_manage({action:'record-external-outcome'})` 一次性回填结论。开了报告要求的子卡（`reportResults === true`）另被点名：派发它的那次运行要用 `tasks_flow_report` 写下它的结果；一个这样的子卡都没有时，该段与此前逐字节相同。
- 结论兜底：root 自身执行终结时，对本次运行仍未回填、且属于 root 未完成后代的卡片，Host 写一条 external 记录（`initiatedBy` 前缀 `parent-run:`，说明该卡未单独开会话执行、结论继承自父卡运行）。同一张卡已有本 run group 的 execution、仍有未结算执行、或已有更晚的终态记录时跳过，因此幂等；`cancelled` 的父判定不写。
- 为什么这样定：子任务之间有串行依赖，Host 侧并发开会话只能把依赖顺序变成运气；Agent Team 的 teammate 同样是一次性全派生，解决不了串行，还在看板上多压一层语义。因此该模式整体退役：协议的 create/patch 团队字段、快照里的团队可用性标志、agent 工具的团队运行参数、团队 provider 配置项与 Host 侧 `spawnTeammate` 调度面全部移除；`TaskRecord.teamRun` 只为读历史保留，不迁移、不写新值。
- 历史账本里已有的 team run group 仍要能收口：启动恢复与每次会话轮询先折叠已可裁决的运行——Lead 已记录自身结果时，Team 仍挂着的成员一并按 Lead 判定结算；成员全部结算的父子链一并终结。折叠幂等，已折叠的运行不再写入，因此旧运行不会挂死。

## 卡片启动上下文

- 事实源唯一：`src/core/launch-context.ts`。`collectCardLaunchContext(tasks, cardId)` 收集这张卡自己、它记录的父卡（父卡行已被删除时仍留下 id）与它的直接子卡，`cardLaunchContextSection(launch)` 渲染成一段说明；host 半区的 `promptText` 只在 `PromptContext.cardContext` 存在时把它追加到 Prompt **末尾**。两侧（host / client）共用同一份实现，禁止在别处再写一份同义文案。
- 触发口径（`isCardLaunchTrigger`）：`undefined`（浏览器动作路径）、`manual`、`rerun` 三种算「有人按了卡片」；`schedule`（到点的定时执行）与 `tool`（模型自己请求的执行）不算；返工（`rework`）不算——返工继续的是卡片自己的对话，模型已经在那张卡的上下文里。
- 收集时机在账本开执行那一刻（`host-ledger.ts` 的 `apply` → `startRun`），因此只有卡片真的存在时才有上下文：卡片已被移除时不带任何东西。`OpenedRun.cardContext` 随执行记录一起传到 `host-service.ts` 的 `launch()`，再进 runner 的 `PromptContext`。
- 卡片标题等受卡片控制的文本进这段说明前必须过 `escapeProvenanceDelimiter`（`src/core/provenance.ts`），免得一张卡的标题伪造出来源声明的包裹标记。
- 该段必须显式要求模型先读卡片描述：任务正文只是卡片的一部分，描述、标签与执行目标都在卡片上。
- **措辞归操作者所有**：这一段是配置文档里的一份模板，默认值是看板自带的措辞（`DEFAULT_CARD_LAUNCH_INSTRUCTION`，逐字与本节设立以来一致）。设置卡的插件卡与看板配置窗口（同一份文档的两个视图）里有一个「卡片启动上下文指令」专题，其中的文本框**预填当前在用的指令**并允许就地编辑；写空 = 用回看板自带的措辞（unset，而不是存一条空字符串）。模板用 `%CARD_ID%` / `%CARD_TITLE%` / `%PARENT_CARD_ID%` / `%PARENT_CARD_TITLE%` / `%LINKED_CARDS%` 指名事实的位置（故意不带花括号：文案字典会插值 `{name}`，那种形状会在走向读者的路上被吃掉），看板在拼装 Prompt 时填入本次运行的真实信息并做分隔符中和。**某个事实缺失时整行略去**（没有父卡就没有提到父卡的那一行），而不是留一行空话；卡片自己的标题即数据，永远不会被当成模板填进去。配置键 `cardLaunchInstruction` 是 volatile 且实时读取：改动到达此后开始的运行，已经在跑的那些仍带着它们开工时的措辞。该指令只作用于**有人从卡片上按下**的运行（`undefined` / `manual` / `rerun`）；定时执行、模型自己请求的执行与返工照旧不带这段说明。

## 模型可见文本的语言

- host 半区写给模型的 Prompt 段落一律用英文：卡片启动上下文、派发指令、定时前言、返工包裹、交接前言、标签提示、预期结果段、报告要求段、附件段、来源声明包裹、工作报告段与面向模型的公告（`TASKS_FLOW_GUIDANCE`）。同一段不得存在第二种措辞。
- 浏览器半区面向操作者的文案照旧走 `zh` / `en` locale 字典；host 面向用户的错误文案也照旧保留自己的措辞——两者都不是 Prompt。
- 中文只作为触发词出现（公告里的「任务流 / 任务看板 / 定时任务」），让中文操作者仍能指到本插件。
- 冻结块的段落标题与解析错误不在此列：前者是与存量用户内容之间的输入格式契约，后者是面向用户的文本。决策全文见[英文 Prompt 决策](../../.agents/notes/implemented/feature/2026-12-08-task-board-english-model-prompts.md)。

## Agent 工具面

- 九个模型可见工具 `tasks_flow_list` / `tasks_flow_get` / `tasks_flow_create` / `tasks_flow_update` / `tasks_flow_set_parent` / `tasks_flow_run` / `tasks_flow_manage` / `tasks_flow_schedule` / `tasks_flow_report` 定义在 `src/host/agent-tools.ts`，经 `ctx.tools.register` 注册。它们只调用同一个 `TasksFlowHostService`（账本 action + 快照），不复制业务规则：fail closed 钉子、权限确认门、子任务深度门禁、运行中任务锁在工具面全部照旧生效。`tasks_flow_manage` 的动作集合为 `move-backlog` / `move-todo` / `move-running` / `move-test` / `move-review` / `move-done` / `move-failed` / `archive` / `restore` / `delete` / `settle` / `record-external-outcome`（原 `reset-verification` 动作已随任务验收子系统移除）；其中 `settle` 把看板已无法观察的运行中卡片（含它辖下的成员 execution）强制结算为 cancelled，原因里记录调用者，卡片回到待办列，供人工/agent 解卡——移动、归档、删除都拒绝运行中的卡片，这是运行中卡片此前唯一的出口。`tasks_flow_report` 只写卡片的运行结果历史（`record` / `update` / `delete` / `clear`），不移动卡片、不改状态，也不碰权限确认门。
- 注册跟随 `enabled` 主开关（关闭时不注册）；工具注册表按可选服务解析而不写入 `inject`，因此运行时不提供注册表的部署仍会挂载看板，只失去工具面（与可选 `llm` 的容忍度一致）。
- 析构只释放、不重注册：cordis 在 fiber 运行 disposer 前先标记 UNLOADING，届时 `Fiber.effect` 拒绝任何新注册，所以 `setToolsEnabled(false)` 不碰扩展工具注册表（只有启用路径重绑），`syncTools` 也把 `INACTIVE_EFFECT` 视为「宿主正在退场」而不上报——其他拒绝仍按 error 记录。提供方的 `active` 是「看板 x 扩展」这道闸，不是宿主生命周期，两者不可互相推断。
- 刻意不提供 `confirm-permission`：高于权限基线的绑定只能由人工在界面确认。工具面同样不接受命令、可执行路径或 shell 文本。
- 工具描述是面向模型的英文文案（含中文触发词），不进 locales 字典；领域拒绝以 `ok:false` 值返回，便于模型自行纠正。
- **工具面必须自报家门**（`src/core/board-identity.ts` 是唯一事实源）：同一个 DSH profile 里可能同时装着两块看板，各有各的模型可见工具族，所以九个工具的描述都以 `TASKS_FLOW_BOARD_SCOPE` 开头——看板名、npm 包名、ledger 路径各说一遍。空结果同样自报家门：`tasks_flow_list` 的看板汇总带 `board` / `boardPackage` / `boardLedger`，`tasks_flow_get` 的应答也带。意义在于：找不到自己卡片的那个 agent 必须明白自己查错了看板，而不是断定「卡片不存在」。
- **异板 id 的拒绝必须点名看板**（`unknownCard` / `unknownParent`）：文案是「no card with id X on the Tasks Flow board (plugin …, ledger …)」加「do not create a copy of it here」。笼统的「no task with id X」读起来就是「卡片不存在」，模型接着就会建一份副本——卡片跨看板泄漏正是这条机制造成的。账本层的错误文案（`task not found`、`parent task not found`）保持原样：浏览器与扩展提供方读的是自己的那一层。
- **`tasks_flow_create` 明文禁止复制别板卡片**（`TASKS_FLOW_FOREIGN_CARD_RULE`），未知的 `parentId` 在建卡之前就被拒绝：子任务建在父卡所属的那块看板上。宿主层没有、也不可能有机械闸门：dsh-session 的 `SessionOrigin` 只允许 `'subagent' | 'side'`，会话头里没有插件标记，`session/list` 也不带看板身份——所以可执行的一层只剩「模型看得见的看板身份」。两块看板的隔离契约与这道闸见[身份决策 Agent Note](../../.agents/notes/implemented/architecture/2026-12-07-tasks-flow-identity.md)。

## 外部提供方扩展契约

- 看板声明四个子席位 `tasks-flow.detail.section`（props `{ task, dispatch }`）、`tasks-flow.settings.section`（props `{ dispatch }`）、`tasks-flow.card.decoration`（props `{ task }`）、`tasks-flow.compose.section`（props `{ contribute }`，新建弹窗「执行方式」区块内、会话复用开关之后渲染，仅在该区块展开且确有提供方时出现；提供方经 `contribute(extensionId, payload)` 上报写进新卡 `integrations` 的草稿，`undefined` 撤销，同一 id 后一次覆盖前一次，非法或超限的那一条丢弃并记一次警告、不影响建卡）；注册组件在 `register` 选项声明 `children` 并在组件内用 `renderSlot` 消费，经内部 React context 穿透到详情页、设置卡、卡片与新建对话框；跨包扩展只在自己包内同形 `declare module` 声明这些键，不得 value import 看板。看板不再出现提供方名字：`src/tool-surface.ts` 是 `scripts/sync-shared.mjs` 生成的副本，家族 tool-section 顺序表只登记宿主插件的 order，外部扩展用家族自己的 `EXTENSION_TOOL_SECTION_ORDER` 槽位排在宿主之后，因此副本里没有提供方 id；`grep -rn github packages/dsh-tasks-flow/src` 为 0。
- host 与 client 各发布一份 cordis 服务 `tasksFlow`，API 版本常量为 `TASKS_FLOW_API_VERSION = 1`；provider 按该常量协商，版本不匹配即可见拒绝，且不影响看板继续服务。
- provider 只见宿主能力面 `tasks.{ list, get, create, patchContent, setStatus, linked }`、`integration.{ read, write }`、`events.{ onStatusChanged, onExecutionSettled, onTaskDeleted }`、`publish`、`registerTool`，另有可选的增量成员 `tasks.rework(taskId, instructions, initiator)`、`sessions?.followUp(taskId, text)` 与 `launch?.intercept(handler)`（apiVersion 仍为 1，成员缺席即该部署不提供，provider 探测后再用），以及客户端能力面 `dispatch` / `registerVisibility` / `registerGrouping?` / `subscribe` / `snapshot`；`HostTaskLedger` 不进服务面。`followUp` 把一条后续用户消息投递到卡片当前执行所在的会话，没有执行在跑时投到最近一次的会话；`rework` 在同一个会话里重跑一张已执行过的卡，返工指令记在执行记录上，运行锁、权限确认与花费上限照旧生效，且绝不改写已冻结的卡片内容；卡片不存在、从未执行过、正在运行、已归档、会话不可达都以看板自己的拒绝返回。`launch.intercept(handler)` 是启动接管：看板在唯一一处闸口询问已注册的 handler（有会话与执行记录之前，手动/重跑/定时/工具四种触发都经过，返工按 manual 到达），`undefined` 照旧启动、`{ kind: 'local', promptPreamble }` 仍由看板自己的会话执行并把前言沿标签前缀那条路径注入、`{ kind: 'external' }` 不建会话也不写执行记录（只进运行列，随后由提供方用 `record-external-outcome` 收口），handler 抛错按未拦截处理并记录，扩展停用或注销后不再被询问。`tasks.create(draft, { payload, hidden })` 的 draft 是 `title` / `description` / `prompt` 加可选的 `status` / `parentId` / `workspaceId` / `mode` / `model` / `reasoningEffort` / `expectedResult`：三个执行目标原样交给看板建卡逻辑裁决（调用方给的优先、父卡钉子补齐、扩展建卡不套用看板新建默认值），未知 preset 或模型不在建卡时判死而在运行时 fail closed；draft 不含 `permission`，这样建的卡照旧要过人工确认门。`expectedResult` 是卡片内容（与标题/描述/Prompt 同门），空白即不写；`patchContent` 同样接受 `expectedResult`，空串清除、缺席保留。该字段的决定与理由见[预期结果决策](../../.agents/notes/implemented/feature/2026-12-08-task-board-expected-result.md)。
- 客户端来源分组是 API v1 的可选增量：provider 注册 `(task) => { id, label } | undefined`，注册顺序中第一个认领者生效，controller attach 前的 pending 注册与挂接后的 disposer 都保持有效；函数只存在浏览器内存，七列与归档只消费通用组 id/label，不解释 provider payload。
- 载荷不透明：`TaskRecord.integrations` 是 `Record<string, unknown>`，只校验纯 JSON 对象且单条不超过 64KiB；协议只有泛化的 `{ kind: "extension-action", extensionId, action, taskId?, payload? }`；快照只有 `extensions?: Record<string, unknown>`；不做账本 schema 迁移，远端语义的归一化不再被看板核心引用。
- 凭据不出网：出站投影的唯一实现在 `src/core/wire-projection.ts`，入口是 `TasksFlowHostService.snapshot()` 与 `apply()`（HTTP `state`/`action` 应答与远端桥 `board.snapshot` 都从这两个出口走）。投影把每条扩展载荷里按整键、大小写不敏感、任意深度命中的 `leaseToken` / `lease_token` / `token` / `secret` / `password` / `apiKey` / `credential` 剥掉；账本保留原值，提供方只能经进程内 `integration.read` 或主机侧直接读账本取回。新增提供方需要凭据时必须主机侧读账本，不得写进 `integrations` 后指望客户端读回。
- 不变量由看板上收执行：`patchContent` 复用 `canEditTaskContent`（未归档且无未结算执行才可改内容）、`setStatus` 走既有列与权限门禁、事件回调 try/catch 隔离且绝不打断执行；远端身份的索引归 provider，看板不提供 `findTaskByGitHubIdentity` 或 `updateTaskIntegrations`。
- 开关三态：loader 行禁用（需重启，最重）> 扩展 `enabled`（volatile，默认 true，即时惰性：停轮询、停写回、注销工具、撤下详情区与徽章，不清数据）> 看板总开关；扩展的设置区块必须保持可达（它是重新开启的地方），只收放其中的配置表单。契约全文见 [Agent Note](../../.agents/notes/implemented/architecture/2026-09-30-task-board-extension-contract.md)。

## 电源保护

- `preventIdleSleep` 默认 `false`。开启后，**只有本看板自己的理由**构成持锁：本看板自己开出的、名义册确认仍在运行的会话（`runningTasks`，只认本看板未结算 execution 上挂着的 session id，绝不认别的看板的会话或操作者自己的对话）、本看板尚未挂上 session 的启动（`pendingLaunches`）、本看板已启用且未归档的计划（`armedSchedules`），以及本看板自己的未知状态（`sessionStateKnown=false`：名册读不到、或看板刚恢复还没重新读名册）。理由不足即释放；理由不足时「未知」本身也是一条理由，看板宁可继续持锁也不在缺口上释放。
- 每块看板有自己的 `PowerInhibitor` 实例、自己的计数器、自己的理由标签与自己的日志行；持有者身份固定为 `tasks-flow`（`DEFAULT_POWER_HOLDER`），写进每条 acquired/released/failed 日志行和 Linux `systemd-inhibit` 的 `--who`/`--why` 描述。`updateReasons` 与 `release` 只动本实例的状态，绝不清空也不依赖别的看板的持锁。
- 操作系统层的断言按平台本质是整机范围的（`systemd-inhibit` 的 idle block、`caffeinate -i`、`SetThreadExecutionState`）：同一台机器上的两块看板会同时持住同一台机器，各自为自己的理由持锁。这是平台限制，不是缺陷，也不因此引入共享计数器。
- macOS 只允许 `/usr/bin/caffeinate -i -w <pid>`；Windows 只允许从 `SystemRoot` 解析的 Windows PowerShell 固定 helper 和 `ES_CONTINUOUS | ES_SYSTEM_REQUIRED`。Linux 只允许绝对路径 `systemd-inhibit` 的 `idle`/`block` lock，不得请求 `sleep`、显示器或 lid-switch inhibitor。
- helper 必须 `shell: false`、固定参数、不依赖 PATH、失败有界退避，并在设置关闭、插件卸载和 Host 退出时清理；不得修改电源计划或要求管理员权限。无 systemd-logind 的 Linux 和其他平台只报 `unsupported` 或可见错误。

## 遥测通道

- 本包是独立产品，不属于 `dsh-web-*` 家族，因此匿名安装心跳走自己的通道：`dsh-tasks-flow-telemetry-visitor` / `dsh-tasks-flow-telemetry-day:*` / `dsh-tasks-flow-telemetry-opt-out`（`src/client/telemetry-scope.ts`），与家族共用的 `dsh-web-ui-telemetry-*` 互不相干，端点仍是 `https://dsh-market.com/api/telemetry/event`。共享实现 `shared/client/telemetry.ts` 是事实源（家族默认 scope 行为不变）。
- 设置卡「隐私与遥测」分区里的开关只写本包自己的 opt-out 键，不动家族开关；家族 opt-out 仍是所有通道的全局总开关，浏览器 DNT 信号同样优先。
- 一次性迁移 `migrateFamilyTelemetryOptOut()`：把家族已存的 opt-out 复制到本包自己的键，避免用户早先关闭遥测却在本通道上被悄悄打开；家族的 visitor ID 刻意不迁移（复用即等于重新合并身份）。迁移标记键 `dsh-tasks-flow-telemetry-migrated` 保证只迁一次。
- 契约与数据口径见 [docs/telemetry.md](../../docs/telemetry.md)。

## 文件归属与测试

- Host 协议、账本、runner、scheduler 编排和 power 状态机放 `src/`；浏览器 transport 与 UI 放 `src/client/`；纯 cron、任务转换与子任务层级规则（`src/core/subtask.ts`）留 `src/core/`。
- Host 功能只依赖官方 `@deepseek-ai/*` NPM SDK，不得导入 DSH 源码。`src/dsh-home.ts` 与 `src/loopback.ts` 是 `shared/host/` 经 `scripts/sync-shared.mjs` 生成的副本，禁止手改。
- 变更账本、协议、runner、cron 或 power 时补对应单测；原生 helper 只在 `DSH_POWER_SMOKE=1` 且平台为 Windows/macOS/Linux 时运行 smoke，Linux 无可用 logind system bus 时显式跳过原生部分。
- 跨看板的场景层放在 `tests/board-*.spec.ts` 与 `tests/isolation-guard.spec.ts`，共用 `tests/harness/` 的沙箱、假宿主与可控时钟：看板在沙箱里跑真实规则，宿主与时钟被替身挡住，工作环境永不落盘。契约见 [docs/testing.md](docs/testing.md)。

## 提交前检查

```sh
pnpm --filter @local/dsh-tasks-flow typecheck
pnpm --filter @local/dsh-tasks-flow test
pnpm --filter @local/dsh-tasks-flow build
pnpm test:standards
pnpm docs:check
```
