# Agent Note: The task board extensions leave this fork

Status: implemented

## Problem

这个分支在自己的看板旁边还带着四个提供方扩展：`packages/dsh-task-board-github`（GitHub Issues 同步）、`packages/dsh-task-board-team`（云端 `team-hub` 协作）、`packages/dsh-task-board-ssh`（看板卡片的 SSH 执行）与 `packages/dsh-task-board-remote`（远端桥上的 `board.sdv.v1` 面）。每个都是一个完整的家族包：自己的 npm 坐标、自己的聚合行、自己的 shared 副本、自己的 ru 字典、自己的设置命名空间，以及发布包表格里的自己那一行。

这个分支要供的产品是一个一个装配扩展的，所以把扩展留在仓里等于发布两遍：仓里一遍，产品里一遍。分支自己的价值是看板，而一个带着四个提供方包的分支，等于多带四处要跟着每次看板改动保持一致的表面。

## Decision

- **四个扩展包从本仓删除。** `packages/dsh-task-board-github`、`packages/dsh-task-board-team`、`packages/dsh-task-board-ssh` 与 `packages/dsh-task-board-remote` 连同它们的测试、README 与 shared 副本一起没了。
- **聚合不再挂载也不再依赖它们。** `packages/dsh-web-all/aggregate.yml` 去掉它们的 `patchFrom` 条目、`deps` 条目与 `familyIds:` 覆盖；`node scripts/aggregate.mjs` 从该清单重新生成聚合的 patch 行、`dependencies`、退役插件登记与 shell 元数据。于是聚合在本家族里只发布看板本身。
- **`task-board-github` 家族保留 tombstone 并新增退役登记。** 子路径导出 `@linxin666/dsh-web-all/task-board-github` 继续可解析，`shellNotes` 条目继续留着，于是删除之前写下的 profile 仍能解析该行名，而不是在 import 阶段报错。该家族在 `retiredPlugins:` 里以真实包名 `@linxin666/dsh-client-ui-task-board-github` 登记，于是壳把指向该包名的残留行当作静默 no-op：不 import、不记 degraded。另外三个家族从来没有子路径 tombstone（它们一直是直挂行），因此也不需要。
- **每处指向被删包的引用一并消失。** `packages/dsh-i18n` 里的 ru 字典 `task-board-github.ts`、`task-board-ssh.ts`、`task-board-team.ts` 及其命名空间键删除；设置桥白名单失去三个扩展命名空间及其别名；`scripts/i18n-audit.mjs` 不再审计这四个包；`scripts/sync-shared.mjs` 不再向它们复制 shared 模块；覆盖率基线与测试分片权重表失去对应条目；根 README 对、`docs/architecture.md` 与 `docs/publish-prep.md` 失去相应行。
- **看板保留提供方契约。** 四个席位 `task-board-sdv.detail.section`、`task-board-sdv.settings.section`、`task-board-sdv.card.decoration` 与 `task-board-sdv.compose.section` 照旧，shared 的扩展工具指引带也照旧。未来的扩展挂到 `taskBoardSdv` 与这些席位上；它到来时看板这边什么都不用改。

## Alternatives considered

- **把扩展包留在仓里但不发布。** 否决：不发布的包仍然占着一行聚合行、一个设置命名空间、一份 ru 字典与若干 shared 副本，付出的维护与已发布的包一样多，还额外与产品发布的版本漂移。
- **继续从本仓发布扩展，产品侧不再装配。** 否决：产品自己装配它的扩展集合，而从两处发布的包就是发布了两遍。
- **连同 tombstone 一起删掉。** 否决：删掉 `task-board-github` 的子路径导出会让残留 profile 行在 import 阶段抛 `ERR_PACKAGE_PATH_NOT_EXPORTED`，整组 boot 一起死，而不是只死一行。tombstone 加退役登记正是 `dsh-git-graph` 与 `dsh-remote-web-ui` 已经在用的处理方式。
- **把扩展迁到各自的仓库，像皮肤中心与宠物插件那样。** 暂不采纳：产品是一个一个装配扩展交付的，每个扩展一个仓库在没有消费方之前只是多一份发布面。这个决定可逆——扩展契约完好，席位仍然声明着。

## Consequences

- 发布的家族包数量从 22 降到 18；`docs/publish-prep.md` 记录这四个扩展在别处发布。
- 聚合提交的 `lib/` 变小：shell 入口不再为每个被删家族行各生成一份 fault-isolation chunk，于是五份过时的 `shell-*.js` chunk 被删除，换成一份新 chunk。
- 仍写着 `@linxin666/dsh-web-all/task-board-github` 的 profile 会以该行挂成 no-op 的方式正常启动，而不是启动失败。
- 再把扩展加回来是纯增量的：一个带自己那一行、自己 shared 副本与自己 ru 字典的新家族包，由聚合清单挂载。
- 目前本分支里这些提供方席位没有使用者；它们就是扩展将来挂上来的缝。

## Testing

- `packages/dsh-web-all/tests/retired-plugins.spec.ts` 与 `tests/shell-subpath.spec.ts` 覆盖退役登记与幸存的 tombstone 导出。
- `packages/dsh-i18n/tests/ru-dictionaries.spec.ts` 钉住缩减后的命名空间数量；`packages/dsh-web-settings/tests/allowlist.spec.ts` 钉住幸存的别名集合。
- 仓库门禁：`node scripts/aggregate.mjs --check`、`node scripts/sync-shared.mjs --check`、`pnpm docs:check`、`pnpm i18n:check`、`pnpm emoji:check`、`pnpm libs:check`、`pnpm typecheck`、`pnpm test` 与 `pnpm test:scripts`。
