# Agent Note：详情页题头以带颜色的分诊优先级为卡片排序，取代原状态标签

Status: implemented

## 问题

卡片详情头部曾在「更多操作」按钮旁用一枚药丸显示该卡片所在列的状态。用户要求这个位置改为承载另一个参数：优先级——按下参数名即可选择，取值为「紧急」「高」「中」「低」「背景」，每个值有自己的视觉颜色，且生效值仍画在按钮旁的题头里。

状态药丸只是一个展示：看板的列本来就显示状态，详情正文也保留着移动卡片的状态区。这个位置真正该承载的，是一个能在头部*设定*、而不只是读取的事实——这需要账本里原本没有的字段，还需要决定这个字段被允许做什么。

## 决策

**优先级是卡片上的建议性排序，不是机制。** `TaskRecord.priority`（`src/core/tasks.ts`）取五个名字之一（`ALL_TASK_PRIORITIES`，从最紧急排起：`critical`、`high`、`medium`、`low`、`background`），或者缺席；缺席意味着*未定级*，不是「最低」。它和 `relatedTaskIds` 一样不改变任何行为：不 gating 运行、不移动列、不进入任何提示词规则。药丸工具提示（`priority.hint`）明说了这一点。

**写入沿用现有 update 动作。** 不引入新 wire 动作：`TaskUpdatePatch` 增加 `priority?: TaskPriority | null`，题头选择器调用控制器普通的 `updateTask`。显式 `null` 清除定级（菜单第六项）；本构建不认识的名字被 `src/protocol.ts` 中 `updatePatch` 的 `exactKeys` 门拒绝，`applyUpdateTask` 也会忽略它，于是一个陈旧浏览器无法用自身时代的值覆盖用户的选择。

**卡片运行期间定级仍可修改。** `priority` 有意不列入 `TASK_FROZEN_FIELDS`，且只改优先级的补丁不算内容补丁（`hasContentPatch` 为 false），所以运行中的分诊和改标签一样可行。归档经现有 Host 门保持只读；既然账本拒绝写入，头部对归档卡片隐藏选择器，只显示值药丸。

**Schema v17 添加字段而不回填。** `TASKS_FLOW_SCHEMA_VERSION` 升到 17，v16 前插进可迁移清单（`TASKS_FLOW_PRE_PRIORITY_SCHEMA_VERSION`）。缺席是合法状态，升级文档不触碰任何卡片：迁移本身就是规范化过程。`parseLedger` 把每个存储值过一遍 `normalizeTaskPriority`——不认识的名字或错误类型只清除该字段、保留该行（该值有意不进 `isTaskRecordShape`，手工改坏的名额自我作废，不连累卡片）。导入路径携带可用的 `priority`，遇到未知名字则拒绝整张卡片。

**题头画参数，菜单画颜色。** 状态的 `statusBadge` span 离开了头部（`src/client/board/TaskDetail.tsx`）；原位置、`detail.more` 菜单旁，立着一个以参数名为标签的 `ActionMenu` 和一枚值药丸（`css.priorityValue`、`data-priority`）。`ActionMenuItem` 新增 `swatch`（每档颜色圆点）与 `selected` 标记：选择器条目以 `menuitemradio` 渲染，生效值被勾选而非禁用，于是选择永不在光标下发灰，重复点击是无害空操作。值到文案的映射只有一个出处：`src/client/board/priority-key.ts`；状态本身仍在正文状态区管理，子任务与关联行的徽章照旧显示状态。

**颜色住在样式表保留固定色相的地方。** responsive-css 门禁下 `board.module.css` 的详情区只许用 token，于是调色板与任务标签色调并列于一个具名区段：五条 `[data-priority]` 规则设定 `--dsh-priority-ink/-border/-fill/-dot`（critical `#d0433f`、high `#d08a2a`、medium `#4e93e8`、low `#2ea36a`、background `#78828e`），药丸与菜单圆点只读这些自定义属性并带中性 token 回退，于是「未定级」什么都不涂抹，每种主题都构造正确地工作。

## 考虑过的替代方案

**专门的 `set-priority` 动作。** 拒绝：update 补丁就是卡片字段的写入通道，优先级就是卡片字段，第二种动作类型只会重复 update 用例已经执行的每道门（归档拒绝、请求重放），换不来额外安全。

**把缺席的优先级当作第六档。** 拒绝：「未定级」对本字段之前写下的看板、以及用户尚未分诊的卡片，才是诚实的默认；加载时凭空发明「背景」会悄悄改写整个队列的含义，也破坏无损迁移规则。

**把优先级和运行内容一起冻结。** 拒绝：定级是分诊元数据，不是运行所执行的指令；卡片可能在运行中变得紧急，拒绝写入会让这个标签恰恰在最要紧的时刻是错的。

**在头部规则里直接画十六进制色。** 拒绝：面板自身的门禁禁止详情区出现字面色；标签色调区是固定色相的既定归宿，自定义属性间接层也让药丸与菜单圆点不会走散。

**在菜单里禁用当前值。** 拒绝：那会让用户自己的选择的光标下发灰，也看不出哪个值被勾选；标记单选的形式让重复点击以一次无害的 no-op 写入作答。

## 后果

- 账本 schema 升到 v17；旧文档原样加载、不会凭空获得定级；坏掉的存储值自我清除而不丢卡片。
- 详情题头显示优先级选择器与值药丸；状态徽章从头部消失（状态仍在看板列与正文状态区可见）。
- 优先级在打开的运行期间仍可编辑；归档卡片保持只读，只显示其存储的定级。
- 新建对话框与模型的 `tasks_flow_*` 工具不设优先级：定级是用户在打开卡片里的动作。看板也没有新增按优先级排序。
- Host 半边有改动（补丁门、schema、规范化）：客户端半边经用户刷新页面生效，Host 半边需重启 DSH 服务后到达运行中的服务。

## 必要验证

- `packages/dsh-tasks-flow/tests/card-priority.spec.ts` 钉住封闭集合与修复、wire 门（五个名字、null，未知与拼错键拒绝）、导入携带与拒绝、账本往返、update 转移（设值、清除、陈旧未知保持）、非冻结地位，以及 Host 边界：运行中的卡片在接受定级而内容被锁、归档拒绝、v16 文档升到 v17 而不凭空造出定级。
- `packages/dsh-tasks-flow/tests/card-priority-view.spec.tsx` 钉住题头：定级药丸取代头部徽章、未定级药丸保持中性、按下参数名打开五个带颜色的档位、点选经 update 补丁写入 `{ priority }`、已定级卡片标记自身并提供 `null` 清除、归档卡片显示药丸而无选择器。
