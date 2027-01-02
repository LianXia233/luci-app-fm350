# AGENTS.md — luci-app-fm350 维护指南

本文件面向维护者与 AI 编程代理，描述仓库当前真实结构、构建测试方式与不可破坏的行为约束。具体行为以源码与 `CHANGELOG.md` 为准；发生冲突时，安全/脱敏与作者署名保护优先。

## 1. 项目概况与目录

- **仓库**：<https://github.com/LianXia233/luci-app-fm350>
- **许可证**：`GPL-3.0-only`（与根目录 `LICENSE`、`Makefile` 的 `PKG_LICENSE`、`rust/Cargo.toml` 一致），不得改写为其他表达式。
- **作者与署名**：`LianXia233` 是项目维护者（`Makefile` 的 `PKG_MAINTAINER`）。UI 重写、样式调整和代码迁移必须保留作者标识、版权声明与仓库元数据，除非维护者明确要求，不得删除或弱化。
- **产品形态**：适用于 Fibocom FM350-GL 5G 模组的 LuCI JS 前端 + Rust 静态二进制后端 `fm350d`（同时提供 CLI）。无 Lua/Python 后端；前端直连 LuCI/ubus。
- **主要目录**：
  - `htdocs/luci-static/resources/view/fm350/`：6 个页面 `status.js`、`dial.js`、`network.js`、`sms.js`、`at.js`、`settings.js`。
  - `htdocs/luci-static/resources/fm350/`：公共模块 `api.js`（RPC 封装、样式注入、小提示增强）、`compat.js`（LuCI 兼容垫片、移动端视口与 `fm350-app-page` 作用域、缓存版本）、`rpc.js`（短信 AtWs 适配）、`parse.js`、`theme.js`、`ui.js`、`mt5700.js`、`tabmenu.js`、`icons.js`（全插件统一自绘动态 SVG 图标库）；样式 `mt5700.css`、`global.css`、`at.css`、`css/{fm350,dialog,mobile,sms,vantage-compat,unified}.css`（`unified.css` 仅在 `body.fm350-app-page` 下生效，负责统一收口、`unified.css` 与 `icons.js` 的 `UNIFIED_CSS_VERSION` 需与包版本同步）；以及 `bg/` 下纹理背景等静态资源（不使用外部角色立绘/头像图片）。
  - `root/`：`etc/config/fm350`（UCI 默认配置）、`etc/init.d/fm350d`（procd 服务）、`etc/uci-defaults/99-fm350-network`（首次安装预置 `network.fm350` / `fm350v6` 骨架并设 `auto=1`）、`usr/share/luci/menu.d/luci-app-fm350.json`、`usr/share/rpcd/acl.d/luci-app-fm350.json`、`usr/share/rpcd/ucode/fm350.uc`。
  - `rust/`：单 crate `fm350d`（lib + 薄 bin）。模块包括 `at/`（端口探测、独占 worker、优先级队列、AT 解析/URC/守卫）、`api/`（HTTP 路由、预算）、`rpc/`（本地 newline-JSON RPC）、`daemon/`（拨号、IPv6、数据/公网守卫、端口看护、热插拔、SSH 转发）、`modem/`、`net/`（接口、DNS、网关、v6、自愈）、`nettime.rs`、`sms/`、`imei.rs`、`config.rs`、`state_cache.rs`、`async_runtime.rs`、`rt/`、`cli.rs`。
  - `scripts/`：`build-release.sh`（双格式发布构建）、`clean-release-assets.sh`、`test_network.js`（前端解析回归）及若干实机诊断/部署脚本。
  - `f22-atproxy/`：可选的模组侧 F22 固件改造（atproxy/USB ADB/dropbear），**不参与主插件 Makefile 构建**；其红线见该目录 `README.md`（atproxy 只允许下发 EMBIND，不得下发 CGDCONT/APN 或任何 IMEI 命令）。
  - `f32-atproxy/`：F32（`firmware-29.24.02_F32_embind11` 线）AP 侧 `/usr/bin/atproxy` 的 Rust 重写（atproxy 3.0.1），**不参与主插件 Makefile 构建**，红线同上。它必须动态链接固件自带的 musl `libc.so` 与 `libmipc_api.so`/`libmipc_msg.so`（静态 musl 的 `dlopen` 只是 stub，不能运行时加载）；构建用 `build.sh <rootfs 解包目录>`，固件 `.so` 只作链接输入、绝不入库（`.gitignore` 已排除 `*.so` 与 `f32-atproxy/target/`）。主机单测走 `src/mipc.rs` 的桩实现；非 aarch64 目标不应尝试链接固件库。
  - `docs/`：`RELEASE_NOTES_F27.md`（F27 线）、`RELEASE_NOTES_F32.md`（F32 embind 线说明）、`RELEASE_NOTES_F32_force-rndis.md`（embind11 基线 + MD 强绑定补丁 + Rust atproxy 3.0.1 的发布说明）、`CVE-2023-20696_and_CVE-2025-20730.md`（MTK 签名绕过双 CVE 研究说明）、`RNDIS-Analysis-Report.md`（RNDIS 逆向）；`keys/`、`.github/workflows/{ci,release}.yml`。
- **行尾**：`.gitattributes` 强制所有文本文件 LF；CI 会逐文件检查 CR。二进制与 `*.apk/*.ipk` 等已在 `.gitignore` 排除。

## 2. 构建、测试与发布

### 本地门禁命令

```sh
export PATH="$HOME/.cargo/bin:$PATH"   # 视本机 Rust 安装位置而定
cargo fmt --manifest-path rust/Cargo.toml --check
cargo clippy --locked --manifest-path rust/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path rust/Cargo.toml   # 当前基线 357 项通过
node scripts/test_network.js                          # 当前 85 项通过
```

- 改动前端 JS 后，用 Node `vm.compileFunction` 编译检查 `htdocs/**/*.js`（LuCI 视图允许顶层 `return`，不能用 `node --check` 判脚本语法）。
- 改动 `root/usr/share/rpcd/ucode/fm350.uc` 后执行 `ucode -s root/usr/share/rpcd/ucode/fm350.uc`（设备 ucode 不一定支持 `-c`）。
- `rust/Cargo.toml` 已对 `serialport` 关闭默认 feature（不使用 libudev 端口枚举，端口由 `at::port` 扫描 sysfs）；CI 仍保留 `pkg-config libudev-dev` 安装步骤作为兼容保险，本地缺它通常不影响测试。
- Rust 发布档交叉编译走 `rust-lld` 静态链接 `aarch64-unknown-linux-musl`；`Makefile` 内嵌源码编译同样默认用 `rustup which` 的真实 `cargo`/`rustc` 与 `rust-lld`（不可退回依赖 `PATH` 里的 `cargo`/`rustc`，否则 OpenWrt 全源码构建会命中 `staging_dir/host/bin` 的 host rustc 报 `E0463`）；`scripts/build-release.sh` 只在 CI/Linux 上运行，需要两个 ImmortalWrt SDK：`snapshots/targets/mediatek/filogic`（apk）与 `24.10.3/targets/mediatek/filogic`（ipk）。
- `rust/target/`、`dist-release/` 不入库。

### CI 与 Release 实际流程

- **`.github/workflows/ci.yml`**
  - `static-checks`：LF/CR 检查；GitHub Actions 运行时必须是 Node.js 24；`root/**/*.json` 可解析；前端 JS `vm.compileFunction` 语法；`node scripts/test_network.js`；`root/etc/init.d/*` 与 `scripts/*.{sh,py,js}` 语法及 `100755` 可执行位；`Makefile` 的 `PKG_VERSION/PKG_RELEASE` 与 `CHANGELOG.md` 顶部版本一致；IMEI 安全不变式（见 §3）。
  - `rust-tests`：`cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test --locked`、`aarch64-unknown-linux-musl` release 交叉编译校验。
  - 同一分支新推送会取消旧运行（`cancel-in-progress: true`）。
- **`.github/workflows/release.yml`**（tag `v*` 或手动 `workflow_dispatch`，输入 `version` 可选）
  - 校验发布版本与 `PKG_VERSION` 一致、`CHANGELOG.md` 存在 `## <PKG_VERSION>-r<PKG_RELEASE>` 段落。
  - 以两份 SDK 的 `sha256sums` 联合哈希作为 OpenWrt SDK 缓存键，`actions/cache/restore@v6` / `save@v6` 缓存 `FM350_CACHE_DIR/sdk`；Rust 编译缓存由 `actions-rust-lang/setup-rust-toolchain@v2` 的 `cache: true` 负责。
  - `build-release.sh` 用固定私钥签名 apk（私钥来自 GitHub Secret `FM350_APK_SIGNING_KEY`，仓库仅保存公钥 `keys/fm350-package-signing.pem`）；缓存保存前与脚本退出 trap 都会清理 `private-key.pem` / `key-build*`。
  - 产物：`luci-app-fm350-<ver>-r<rel>.apk`（SNAPSHOT）、`luci-app-fm350_<ver>-r<rel>_aarch64_cortex-a53.ipk`（24.10.3）、`SHA256SUMS`、`openwrt-sdk-build.pem`；同一 Release tag（如 `v1.2.0`）下会清理旧 `rN` 资产，只保留最新 Release 包。
- **Actions 版本约束**：所有 action 必须使用 Node.js 24 原生版本：`actions/checkout@v7`、`actions/upload-artifact@v7`、`actions/download-artifact@v8`、`actions/cache/restore@v6` / `actions/cache/save@v6`、`actions-rust-lang/setup-rust-toolchain@v2`。禁止回退到任何 Node 20 版本（`static-checks` 会拦截旧主版本）。
- **版本同步**：任何进入 `main` 的运行时/界面/构建改动需提升 `Makefile` 的 `PKG_RELEASE`，在 `CHANGELOG.md` 顶部新增 `## <PKG_VERSION>-r<PKG_RELEASE> (日期)` 段落，并同步 `compat.js` 的 `MT5700_UI_VERSION = '<PKG_VERSION>-r<PKG_RELEASE>'`。仅改 `AGENTS.md` 等纯维护文档可豁免版本提升，但不要破坏 CI 现有版本一致性检查。

## 3. 运行时架构与后端不变量

### 执行模型（Rust/Tokio 异步架构）

- `fm350d` 是**单一静态二进制**，lib 与 bin 共享实现；main 只转发到 `fm350d::cli::run()`。后端整体是 **Rust + Tokio 异步事件驱动架构**：RPC/API 接入、定时巡检、请求超时预算、关闭信号与后台预热均为 Tokio async task。
- 运行时构建方为 **`current_thread` 单线程事件循环**（`rt::start` 手动构建，feature 仅启用 `rt/net/time/sync/io-util/signal`，不含 `rt-multi-thread`/`macros`；这不影响其事件驱动的异步模型）。事件循环只跑 RPC/API accept、报文读写、定时器、请求预算与轻量编排，**禁止在事件循环里直接阻塞**。
- 业务层（`modem`/`net`/`sms`/各巡检器）由异步编排通过 `rt::blocking_scope(...)`（内部 `tokio::task::spawn_blocking`）派发到 Tokio 阻塞池执行；`config::load()` 每次巡检也通过 `blocking_scope` 执行。这种“异步事件循环 + 阻塞池隔离同步 AT/shell 业务 + 专用 AT 工作线程”的分层就是本项目的 Tokio 异步实现方式；不得把同步 IO/`Command`/`std::thread::sleep`/`TcpStream` 直接放进 `async fn` 或事件循环任务，必要的同步依赖必须包进 `blocking_scope`/`spawn_blocking` 并注释原因。
- **AT 通道**：全进程只有一个专用 AT 工作线程（`at::worker`），串口由 `at::port` 独占打开并持久持有；业务与 API 通过 `AtHandle` 邮箱提交任务。AT 队列为 `at::queue::PriQueue`，`AtPriority` 从高到低为 Critical(P0) > High(P1) > Normal(P2) > Low(P3) > Background(P4)，同级 FIFO，等待过久会按 `AGING_TICK` 提升有效优先级（防饿死），每级有容量上限并快速失败；取消只对排队中任务有效，开始执行后的 AT 半双工会话绝不能被丢弃（否则后续问答错位）。禁止照搬 `luci-app-mt5700` 的命令或协议语义。
- **请求超时预算对齐**：daemon `api::budget` 读类 `READ=10s`，`WRITE_PATHS` 中的写接口按 `at_timeout` 钳位到 `60..85s`；rpcd `fm350.uc` 读 `TMO_READ=12s` / 写 `TMO_WRITE=90s`；前端 `api.js` 读 30s / 写 95s。修改任一层必须保持 `daemon < rpcd < 前端`，已有单测守护读预算。
- **任务生命周期与关闭**：`daemon::run` 通过 `watch` 关闭信号响应 SIGTERM/SIGINT；新增 `tokio::spawn` 必须明确谁取消、退出时谁等待收尾、失败如何记录。保持该关闭流程，不能把阻塞调用塞回启动路径或删除收尾逻辑。
- **无模组快速路径**：`at::modem_presence` 识别 `Present` / `PortMismatch` / `Absent`；无模组时写 `/tmp/fm350-modem-absent`，跳过拨号、路由守卫、自愈巡检与 SSH 转发轮询，只保留热插拔唤醒；`fm350.uc` 命中该标记时对依赖 AT 的请求毫秒级失败。不要在无模组时恢复 AT 轮询或反复扫描网卡。
- **状态缓存**：`state_cache.rs` 对 `status/info/signal/pdp/cell/lock/rat/imei/net` 提供 TTL、single-flight 和活跃键后台预热；写请求前后与热插拔必须 `invalidate_all`，并用 `epoch` 阻止在途旧结果回填；`/api/ports`、`/api/events`、`/api/ping` 不缓存。新增读缓存需明确 TTL、活跃窗口、失效路径。
- **AT 端口探测**：配置值优先使用 sysfs 稳定路径（如 `usb-usb2-2-1:1.6`），`at::port` 扫描 `/sys/class/tty` + `/dev` 生成候选并按 current → `at_ok == Some(true)` → likely FM350 → 名称排序；`probe=1` 时并行探测，只对 likely FM350 的**非当前口**发 `\rAT\r` 判断 `at_ok`，当前 daemon 独占持有的口标记“当前配置端口（占用中）”而不探测；`probe=1` 结果由 ucode 以 `ports.p` 键做 6s 读缓存（`probe=0` 走 `ports.np`）。前端标签语义为 `★ ttyUSB3 · 接口 1.6 · 当前使用` / `ttyUSB0 · 接口 1.2 · 未应答 AT`。
- **rpcd ucode 边界**：`fm350.uc` 是薄代理：按 `api_port` 读 `/proc/net/tcp` 预检监听，使用原生 `ucode-mod-socket`（`Makefile` 依赖 `+ucode-mod-socket`）建立 TCP 连接（单调时钟超时、`poll` EINTR 重试与窄范围冷却熔断）向 `127.0.0.1:<port>` 发送一行 JSON、读回一行 JSON；不依赖 ucode `json` 模块（响应原样放入 `raw`，前端 `JSON.parse`）。保留：`_rid` 白名单、15s 后端熔断标记、6s 读缓存、无模组快速失败、带参方法必须声明 `args`（字符串类型，`items/all` 等例外按现有约定）。不要盲目改成阻塞更久的同步调用。
- **进程与配置**：`/etc/init.d/fm350d` 用 procd 拉起 `fm350d daemon`；`stop_service` **不得**执行 `hangup`（否则会持久化删除 `network.fm350/fm350v6`），显式断链只走 `fm350d hangup`/LuCI/API；卸载清理由 Makefile `prerm` 负责。UCI 默认值集中在 `config.rs` 的 `impl Default`，`root/etc/config/fm350` 与之保持语义一致。

### 时间、网络与安全约束

- **权威时间**：业务墙上时间统一走 `crate::nettime::now_ms()` / `now_ts()` / `now_local_string()`；配置 `ntp_enable`、`ntp_servers`（默认 `ntp.tencent.com,time.cloudflare.com,ntp.aliyun.com`，最多 8 个）、`ntp_sync_interval`（60–86400s）；NTP 失败如实 `source="device"`/`synced=false`，曾成功则保留偏移并标 stale。业务代码禁止裸调 `SystemTime::now()`/`libc::time()`（`nettime.rs` 内部除外）；耗时统一用 `Instant`/`tokio::time::Instant`/`performance.now()`。
- **时间展示**：默认 `Asia/Shanghai`，优先系统 `system.@system[0].zonename/timezone`，OpenWrt 默认 UTC 时回退北京时间；后端 `/api/time` 暴露时区字段。前端只格式化后端时间或明确已知时间，禁止无参 `new Date()` 伪造当前时间。
- **DNS 与 IPv6**：`dns_force=1` 时把 `dns4_*`/`dns6_*` 写入 `network.<iface>.dns` 与 IPv6 子接口并 `peerdns=0`；同时把受管 IPv6 DNS 合并写入 `dhcp.lan.dns`（强制值优先，保留其他 LAN DNS 条目；首次写入前备份到 `/etc/fm350-lan-dns.bak`），重载时**优先 `odhcpd`，未运行时兜底 `dnsmasq`**；关闭强制 DNS 或 IPv6 时回滚并删除备份。IPv6 默认 `v6_mode=dhcpv6`（netifd 拉起 odhcp6c，并在 `fm350v6` 接口写 `extendprefix=1`；插件侧 `extendprefix` 选项自 1.0.3 起已废弃、后端不再消费，仅兼容旧配置读取），不要破坏双栈独立探测/恢复（v6 单栈故障不触发整体重拨）。
- **IMEI 安全不变式（CI 强制）**：只读路径 `AT+EGMREXT=0,7` 必须存在；写入必须有 `if !cfg.imei_write` 门禁和 `at/guard.rs::is_imei_write` 拦截；`root/etc/config/fm350` 必须保持 `option imei_write '0'`，前端写入需二次确认。默认配置与文案不得把写入描述成普通操作。
- **密钥与隐私**：`keys/` 只允许公开验证材料；apk 签名私钥只能放 GitHub Secret `FM350_APK_SIGNING_KEY`，禁止入库或进入 Actions cache。任何源码、日志、测试夹具、示例、提交说明都不得出现真实用户手机号、邮箱、公网 IP、IMEI/设备标识或可认证凭据。

## 4. 前端 LuCI 规范

### 模块与缓存

- `compat.js` 提供 `String.prototype.format` 兼容、`ensureMobile()` 幂等补齐 viewport 并给 `<html>` 加 `fm350-ui`，并把 `MT5700_UI_VERSION` 并入 `L.env.resource_version`；不要移除或覆盖这些初始化。
- `api.js` 必须 `return baseclass.extend(...)` 导出一个 `L.Class` 子类（LuCI 模块加载器要求），不能直接 return 普通对象。统一通过 `rpc.declare({ object: 'luci.fm350' / 'luci.fm350.sms', ... })` 调用，`parseRaw` 兼容 `{ok,raw}`、ubus 错误数组与空响应；前端有 30s（读）/95s（写）超时护栏。
- 静态资源被 uhttpd 长期缓存，修改样式或 JS 必须同步递增对应版本常量：

| 资源 | 注入/声明位置 | 版本常量 |
| --- | --- | --- |
| `fm350/mt5700.css`、`global.css`、`css/dialog.css`、`css/vantage-compat.css` | `fm350/mt5700.js` | `MT5700_CSS_VERSION` / `GLOBAL_CSS_VERSION` / `DIALOG_CSS_VERSION` / `VANTAGE_COMPAT_CSS_VERSION` |
| `fm350/at.css` | `fm350/ui.js` | `AT_CSS_VERSION` |
| `fm350/css/fm350.css`、`css/dialog.css`、`css/mobile.css` | `fm350/api.js`（`injectAllCss`/`injectMobileCss`） | `FM350_CSS_VERSION` / `DIALOG_CSS_VERSION` / `MOBILE_CSS_VERSION` |
| `fm350/css/controls.css` | `fm350/api.js`（`injectMobileCss` → `injectControlsCss`，晚于页面内联样式、早于 `mobile.css`） | `CONTROLS_CSS_VERSION` |
| `fm350/css/sms.css`、`css/mobile.css` | `view/fm350/sms.js` | `SMS_CSS_VERSION` / `MOBILE_CSS_VERSION` |
| `fm350/css/unified.css` | `fm350/api.js`（`injectAllCss`）、`fm350/icons.js`（`ensureCss`） | 两处 `UNIFIED_CSS_VERSION`（与 `PKG_VERSION-rPKG_RELEASE` 同步） |
| 所有 JS 模块 | `compat.js` 注入 `resource_version` | `MT5700_UI_VERSION`（与 `PKG_VERSION-rPKG_RELEASE` 一致） |

  `DIALOG_CSS_VERSION`（`api.js` 与 `mt5700.js` 两处）和 `MOBILE_CSS_VERSION`（`api.js` 与 `sms.js` 两处）必须各自保持一致；改对应文件时两处同时递增。只要改 JS 模块或发版就递增 `MT5700_UI_VERSION`。改 `sms.css` 时同步递增 `view/fm350/sms.js` 的 `SMS_CSS_VERSION`。改 CSS 后先确认加载顺序：`at.css`/`mt5700.css` → `global.css` → 页面专用 → `mobile.css` 修订层最后。

### 响应式、提示与近期约定

- **移动端**：沿用断点 `≤767px` 主适配、`≤480px` 小屏、`≤359px` 极窄；短信页 `≤820px` 单栏 IM。可交互控件触控高度不低于 40px（主操作建议 44px），间距≥8px；`≤767px` 输入框字号 16px 防 iOS 缩放；底部固定操作条必须适配 `safe-area-inset-bottom` 并给内容留出底部空间；禁止页面横向溢出（长值 `overflow-wrap:anywhere`，仅宽表格用局部 `overflow-x:auto`）。改完用 390×844 等手机视口实际验证横向溢出为 0，桌面端（≥768px）保持原布局。
- **全站小提示**：`api.js` 的 `startHints/scanHints/enhanceHint` 会接管 `.cbi-value-description`、`.cbi-map-descr`、`.cbi-section-descr`：默认折叠为单行（仅在内容确实溢出时显示 ⓘ），点击右侧 `.fm350-hint-toggle` 原地展开/收起，MutationObserver 处理异步/隐藏 depends 项，ResizeObserver 重测宽度；`mobile.css` 隐藏 Vantage 自带 `.vt-help`/`.vt-help-pop`。新增说明直接使用这些标准 class 即可，不要手写 `.vt-help` 浮层或依赖主题异步帮助脚本；提示文案要完整，避免被截断后无展开入口。
- **CBI DynamicList 陷阱（NTP 服务器列表）**：`settings.js` 中 `ntp_servers` 用 `form.DynamicList`，`cfgvalue` 返回字符串数组，`write` 去重/限 8 项后 `uci.set` 逗号串。LuCI 把 `validate` 挂到列表容器 `div` 上，触发时传入的 `value` 恒为空串；`validate` 必须在该情况下通过 `this.getUIElement(section_id).getValue()` 读取完整数组，只有新增单行输入框的即时校验才收到字符串并应拒绝空白/逗号。回归验证：添加/删除通过触摸 `×`、非法格式拦截、保存并应用回写 UCI。
- **AT 端口选择前端**：`settings.js` 的选项 value 使用稳定路径；后台 `api.ports('1')` 自动探测并刷新下拉，刷新时必须定位真实 `<select>`（优先 `document.getElementById('widget.cbid.fm350.main.at_port')`，找不到再从 widget 容器找 `select`），**不能**把 `<option>` 写进 `ui.Select.node` 外层容器（会导致下拉框消失）；异步回调捕获当前选项引用，避免被后续表单选项覆盖。首屏仍用 `probe=0` 秒开，render 后延迟后台 probe。
- **解析回归**：`scripts/test_network.js` 通过 `function fmtNum` 到 `function parseEmmchlock` 的文本锚点抽取 `network.js` 纯函数并与内嵌 Rust 等价实现逐项对拍；改动该区段时不要破坏锚点，并同步更新测试。
- 其余注意：移动端弹窗在 `css/dialog.css` 统一；短信页有独立 `sms.css` 与 `MOBILE_CSS_VERSION`；所有页面公共能力放 `api.js`/`compat.js`/`ui.js`，不要依赖某页偶然加载的模块；不要改作者标识与版权声明。

## 5. 提交、推送与脱敏

每次 push（含分支、标签、force-push）前必须检查待推送范围：远端基准到 HEAD 的全部提交差异 + 暂存区 + 未暂存改动 + 新文件；重点排查 API Key、Token、密码、私钥、Cookie、Authorization、云服务密钥、Webhook、真实手机号/邮箱/公网 IP/IMEI/设备标识。发现真实凭据或隐私数据必须先从待提交内容移除并改用环境变量/UCI/占位符（如 `YOUR_API_TOKEN`），不得只做局部遮挡；若已进入公开历史/Release，应轮换/吊销凭据。工具扫描不可用时执行等效人工与文本检查并在推送前记录限制；误报排除必须精确到具体规则/指纹，禁止关闭整条规则或大范围白名单。Token 仅通过环境变量或一次性凭据助手传给 git/API，禁止写入仓库、`.git/config` 或日志。提交前同时执行 `git diff --check`、相应语言门禁测试与前端语法检查；提交者与作者信息保持为项目维护者身份，不改写历史中的作者署名。
