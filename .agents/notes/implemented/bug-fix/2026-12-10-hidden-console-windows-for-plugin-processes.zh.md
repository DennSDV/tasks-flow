# Agent Note: 插件启动的控制台进程不再弹出控制台窗口

Status: implemented

## Problem

DSH 宿主在 Windows 上是 GUI 应用：它自己没有任何控制台。插件为它启动的每一个控制台程序因此都会拿到属于自己的控制台窗口，而这个窗口会落在用户正在做的事情上面。这不只是碍眼：用户若误关掉这样一个窗口，就会连带杀掉拥有它的运行——插件管理器待执行的重启、一次 CLI 作业，以及手机访问本机所依赖的那条隧道。

宿主自带的子进程运行时早已隐藏这些窗口，但插件自己也会启动控制台程序，而这些启动调用没有带窗口标志：`dsh-plugin-manager` 里的 `dsh` CLI 与重启助手，两个远程包里的分阶段二进制探测与隧道孤儿探测，以及 `cloudflared` 连接器本身——npm 包在启动该二进制时没有 `windowsHide`，于是连接器的窗口在整个隧道生命周期里都摆在桌面上。

## Decision

1. **插件层的每一次控制台启动都传 `windowsHide: true`。** 在 `dsh-plugin-manager` 中覆盖 `dsh` CLI（直启分支与 Windows `cmd.exe` 垫片分支）、分离式重启助手以及 `systemctl --user restart` 请求；在 `dsh-remote-bridge` 与 `dsh-remote-web-ui` 中覆盖分阶段二进制就绪探测与 `ps` 命令行探测。该选项不改变管道、退出码、取消信号与 `error` 事件，只告诉 Windows 启动子进程时不要开窗口；在 POSIX 上它是空操作，因此同一处调用点服务所有平台。
2. **隧道连接器由插件启动，而不再由 npm 包启动。** `packages/dsh-remote-bridge/src/host/cloudflared-tunnel.ts`（`packages/dsh-remote-web-ui/src/cloudflared-tunnel.ts` 为其镜像）以包原本构造的同一份 argv、并带 `windowsHide: true` 启动 `cloudflared` 二进制。包自带的日志处理器（`ConnectionHandler`、`TryCloudflareHandler`）与选项构造器（`build_options`）被直接复用，因此铸造出的主机名、边缘连接注册以及 quick/named 的 argv 与此前完全一致。
3. **启动接缝仍然是接缝。** 每一处改动的调用点都把启动函数作为可注入参数（`SpawnImpl`、`RelaunchRuntime.spawn`、`CloudflaredSpawnImpl`），于是窗口选项是通过既有接缝断言的，而不是靠打补丁的模块图。

## Alternatives considered

- **用 `CREATE_NO_WINDOW` / `WindowStyle Hidden` 套一层包装。** 否决：那需要插件里写平台专用代码（或再套一个同样需要隐藏的外壳进程）。Node 的 `windowsHide` 从任何平台都映射到同一组 Windows 创建标志，且不需要任何包装。
- **给第三方 `cloudflared` 包打补丁。** 否决：`node_modules` 不属于本仓库，补丁会在下次安装时丢失。由插件自己启动该二进制能得到同样的结果，且不触碰任何依赖。
- **放着连接器不管，只把缺口记下来。** 否决：连接器正是那个会存活数小时的控制台程序，它的窗口全程压在用户的工作上，而关掉它会连带切断手机的访问。
- **只隐藏短命的探测进程。** 否决：该选项零成本，同样覆盖长驻进程。

## Consequences

- 插件启动的控制台程序在 Windows 上不再把窗口抬到用户的工作之上，也不存在会被用户误关的这类窗口。
- 被捕获的 stdout/stderr、退出码、取消（`kill`、`SIGINT`）与 `error` 事件都不受影响：`windowsHide` 只影响子进程窗口的创建方式。
- 隧道的可观测行为不变（铸造出的主机名、边缘连接注册、quick 与 named 的 argv、崩溃恢复记录）：与包自带的启动相比只有启动选项不同。
- 第三方包不再拥有连接器的生命周期，因此插件自行携带 quick 隧道的 argv 构造（`quickTunnelArgs`），并复用包的选项构造器。

## Testing

- `packages/dsh-plugin-manager/tests/hidden-console-window.spec.ts`、
  `packages/dsh-remote-bridge/tests/hidden-console-window.spec.ts` 与
  `packages/dsh-remote-web-ui/tests/hidden-console-window.spec.ts` 通过既有接缝读取
  CLI、Windows 垫片、重启助手与二进制探测的启动选项：不打补丁模块图，也不启动任何子进程。
- `packages/dsh-remote-bridge/tests/cloudflared-tunnel.spec.ts` 与
  `packages/dsh-remote-web-ui/tests/cloudflared-tunnel.spec.ts` 钉住连接器的隐藏启动、
  铸造出的主机名、边缘连接注册以及中断信号。
- 在 Windows 上以无控制台的父进程实测：不带 `windowsHide` 启动的子进程会多出一个可见控制台窗口（启动前 4 个，带上子进程后 5 个），而带 `windowsHide: true` 启动同一个子进程则一个也没有（前后都是 4 个）。两种情况下子进程的 stdout 与退出码完全一致。
