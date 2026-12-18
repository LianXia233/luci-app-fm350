# AGENTS.md — 项目维护规则（AI 编程代理必读）

本文件约定 `luci-app-fm350` 的开发、测试、样式、后端与推送规则。维护与自动化改动均应遵守；与其他说明冲突时，以作者署名保护与推送前脱敏检查为最高优先级。

## 一、仓库基本约定

- **主仓库**：<https://github.com/LianXia233/luci-app-fm350>。
- **许可证**：SPDX `GPL-3.0-only`（与根目录 `LICENSE`、`Makefile` 的 `PKG_LICENSE` 一致），不得改成 `GPL-3.0-or-later` 或其他表达式。
- **作者与署名**：`LianXia233` 是本项目指定作者与维护者（`Makefile` 的 `PKG_MAINTAINER`）。任何 UI 重构、样式优化或代码迁移都必须保留现有作者标识、README/Makefile 元数据及版权声明；除非维护者明确要求，不得删除、隐藏、替换或弱化。
- **目录与职责**：
  - 前端视图：`htdocs/luci-static/resources/view/fm350/*.js`（`status`、`dial`、`network`、`settings`、`at`、`sms`）。
  - 前端公共模块与样式：`htdocs/luci-static/resources/fm350/`。
  - 菜单与 ACL：`root/usr/share/luci/menu.d/luci-app-fm350.json`。
  - rpcd/ucode 代理：`root/usr/share/rpcd/ucode/fm350.uc`；服务脚本：`root/etc/init.d/fm350d`。
  - Rust/Tokio 后端：`rust/`（入口 `rust/src/main.rs`）。
  - 静态检查与发布脚本：`scripts/`；CI：`.github/workflows/ci.yml`、`.github/workflows/release.yml`。
- **行尾强制 LF**：`.gitattributes` 已声明 `* text=auto eol=lf`，禁止提交 CRLF（CI 会逐文件检查 CR 计数）。
- **更新日志同步**：任何进入 `main` 的功能、修复、样式或行为改动必须同步更新 `CHANGELOG.md`，并在需要时提升 `Makefile` 的 `PKG_RELEASE`。纯注释拼写、仅维护规则文档等不改运行时与渲染结果的改动可豁免，但提交说明仍要写清原因。
- **版本一致性**：发版或提升版本时，以下引用必须一致：`Makefile` 的 `PKG_VERSION`、`rust/Cargo.toml` 的 `version`、`CHANGELOG.md` 对应小节，以及 `htdocs/luci-static/resources/fm350/compat.js` 的 `MT5700_UI_VERSION`（历史命名，沿用以免破坏缓存 key；格式为 `<PKG_VERSION>-r<PKG_RELEASE>`，每次构建发布都必须递增，手机浏览器无法硬刷新时靠它失效旧 JS 缓存）。仅在代码注释里改版本号不算同步。
- **CI 运行时约定**：GitHub Actions 一律使用 Node.js 24 原生版本：`actions/checkout@v7`、`actions/upload-artifact@v7`、`actions/download-artifact@v8`、`actions/cache/restore@v6` / `actions/cache/save@v6`；禁止回退到任何 Node 20 版本。改动 workflow 后必须通过 `static-checks` 中的行动作运行时检查。
- **CI 缓存边界**：Release 用 `actions/cache/restore@v6` / `save@v6` 缓存持久化 OpenWrt SDK/feeds（键由两份 SDK `sha256sums` 派生），Rust 编译缓存由 `setup-rust-toolchain@v2` 的 `cache: true` 负责；缓存目录中严禁残留 `private-key.pem` / `key-build*`，`scripts/build-release.sh` 与 workflow 都必须保留清理和保存前校验。
- **前端静态语法检查**：LuCI 模块允许顶层 `return view.extend(...)`，必须用 `vm.compileFunction` 检查，不能用 `node --check` 直接判脚本语法。

### 样式归属与缓存版本戳

`uhttpd` 对静态资源长期缓存，浏览器不会因文件修改自动失效；样式表和 JS 模块的更新依赖 URL 上的 `?v=` 与 `compat.js` 注入的 `resource_version`。修改样式后必须同步递增下表中的版本常量：

| 文件 | 注入入口 | 版本常量 | 何时递增 |
| :--- | :--- | :--- | :--- |
| `fm350/mt5700.css` | `fm350/mt5700.js` | `MT5700_CSS_VERSION`（`mt5700.js`） | 修改 `mt5700.css` 时 |
| `fm350/global.css` | `fm350/mt5700.js` | `GLOBAL_CSS_VERSION`（`mt5700.js`） | 修改 `global.css` 时 |
| `fm350/at.css` | `fm350/ui.js`（按需） | `AT_CSS_VERSION`（`ui.js`） | 修改 `at.css` 时 |
| `fm350/css/fm350.css` | `fm350/api.js` `injectCss()` | `FM350_CSS_VERSION`（`api.js`） | 修改 `fm350.css` 时 |
| `fm350/css/dialog.css` | `api.js` 与 `mt5700.js` | `DIALOG_CSS_VERSION`（两处均声明 `1.0.0`，保持一致） | 修改 `dialog.css` 时同步递增两处 |
| `fm350/css/vantage-compat.css` | `fm350/mt5700.js` | `VANTAGE_COMPAT_CSS_VERSION`（`mt5700.js`） | 修改兼容层时 |
| `fm350/css/sms.css` | `view/fm350/sms.js` | `SMS_CSS_VERSION`（`sms.js`） | 修改 `sms.css` 时 |
| `fm350/css/mobile.css` | `view/fm350/*.js` 调 `api.injectMobileCss()`；短信页由 `sms.js` 注入 | `MOBILE_CSS_VERSION`（`api.js` 与 `sms.js` 各一处，必须一致） | 修改 `mobile.css` 时同步递增两处 |
| 全部 JS 模块 | `compat.js` 把 `MT5700_UI_VERSION` 并入 `L.env.resource_version` | `MT5700_UI_VERSION`（`compat.js`） | 每次发版与 JS 模块改动时递增，格式与 `PKG_VERSION-rPKG_RELEASE` 保持一致 |

样式分层约定：

- `css/fm350.css`：旧页（状态/拨号/网络/设置/AT）共用的基础样式与弹窗样式的兜底。
- `css/mobile.css`：**跨页面移动端修订层**，由 `api.js`/`sms.js` 在所有页面内联样式之后注入；只放窄屏布局、安全区、触控命中、软键盘防缩放规则，不得改桌面端视觉。
- `css/dialog.css`：全站弹窗（`.mt5700-modal` / `.cbi-modal` / `.modal`）的 PC 与手机端样式。
- `css/sms.css`：短信页专用视觉层，页面级前缀，加载顺序在公共样式后。
- 新增全局生效的移动端规则必须落到 `mobile.css` 或 `dialog.css`，不要依赖“某页恰好 require 了某个模块”；单页特有布局才写进该页的内联样式或专用 CSS。

### 移动端与响应式规范

- **视口统一**：`compat.js` 的 `ensureMobile()` 会幂等补齐 `<meta name="viewport" content="width=device-width, initial-scale=1.0">` 并给 `<html>` 添加 `fm350-ui` 类。新页面不得移除或覆盖该初始化，也不得硬编码固定宽度导致横向溢出。
- **断点**：沿用现有体系：`≤767px` 手机/窄屏主适配，`≤480px` 小屏微调，`≤359px` 极窄降级；短信页沿用 `≤820px` 单栏会话布局。修改时桌面端（`≥768px`）必须保持原有布局。
- **触控命中**：移动端按钮/输入/选择器最小高度不低于 `40px`（主操作建议 `44px`），控件间距不小于 `8px`；禁止仅靠 hover 暴露关键操作。
- **输入防缩放**：`≤767px` 的表单输入框字号必须为 `16px`，否则 iOS Safari 聚焦时会自动放大页面。
- **安全区**：底部操作条、弹窗底部、页面根容器必须适配 `env(safe-area-inset-bottom)`，避免被手势条/悬浮条遮挡；有固定底部操作条时要给内容留出等价底部内边距。
- **长内容与横向滚动**：卡片、KPI、徽章、地址/IMEI 等长值允许换行（`overflow-wrap: anywhere` / `word-break: break-word`）；仅宽表格使用外层容器 `overflow-x: auto` + `-webkit-overflow-scrolling: touch`，禁止让整个页面横向滚动。
- **移动端弹窗**：`≤767px` 的危险确认框与配置弹窗采用底部面板或满宽卡片，按钮纵向满宽（主确认在上/取消在下或 `column-reverse`），并适配 `safe-area-inset-bottom`；弹窗内容过长时自身纵向滚动（`max-height: 85dvh`）。
- **短信页**：保留 IM 双栏（桌面）/单栏切换（≤820px）、空态、输入区禁用联动与底部操作条隐藏逻辑；改 `sms.css` 后同步递增 `SMS_CSS_VERSION`。

## 二、推送前脱敏检查规则

每次执行 git push 前（包括推送功能分支、更新已有分支、推送标签或 force-push），必须先完成脱敏检查。此规则适用于人工维护者与所有 AI 编程代理，不得因改动规模小、仅修改文档、使用自动化工具或紧急修复而跳过。

### 检查范围

检查本次准备推送的全部提交差异，而不只是最后一次提交；同时检查暂存区、未暂存改动及新加入的文件。

检查源码、配置文件、脚本、工作流、文档、测试样例、日志、构建产物和提交说明中的敏感信息。

重点排查：API Key、Access Token、密码、私钥/证书私钥、Cookie、Session、Authorization 请求头、数据库连接凭据、云服务密钥、Webhook/机器人令牌，以及真实用户的手机号、邮箱、公网 IP、设备标识和其他不应公开的个人或环境信息。

不得因内容位于示例、注释、测试数据或日志中就默认其安全；确认是公开且不可用于认证的示例值后，才可保留。

### 必须执行的脱敏流程

确认本次推送目标分支及其远端基准，审查从该基准到待推送 HEAD 的全部提交差异，并检查工作区与暂存区。

使用 Gitleaks 等凭据扫描工具检查工作区和待推送提交历史；扫描工具不可用时，必须进行等效的人工与文本模式检查，并在推送前明确记录这一限制。

对发现的真实凭据或隐私数据，先从待提交内容中移除，改用环境变量、运行时配置、LuCI/UCI 配置项或明确的占位符（例如 YOUR_API_TOKEN）。不得把真实值仅做部分遮挡后继续提交。

复查修改后的完整差异，确认没有在其他文件、注释、日志、测试样例、构建产物或提交信息中留下副本；重新执行扫描，直到没有未处理的有效发现。

检查通过后才允许推送。若凭据已经进入 Git 历史、日志、Release 或其他公开位置，应立即轮换/吊销该凭据；仅从当前文件删除并不能消除泄露风险。

### 阻断条件与例外

发现疑似真实凭据、个人隐私或无法确认是否敏感的数据时，一律暂停推送，先核实并处理，不得自行判定为误报后放行。

扫描误报只有在确认其为无效凭据或公开示例后才可排除；排除范围必须精确到具体规则/指纹，并说明原因，禁止通过关闭整个规则、忽略整个目录或大范围白名单规避检查。

不得为了通过扫描而破坏功能、篡改真实配置语义或把敏感值转移到另一个仍会提交/公开的位置。

脱敏检查是每次推送前的必经步骤；上一次检查通过不代表本次推送可以跳过。

## 三、Rust/Tokio 后端健康规则

`rust/` 是 Tokio 多线程运行时的常驻守护进程 `fm350d`。每次优化或更新都必须保证它是真正的异步实现，不允许“名义上 async、实际在 reactor 线程上阻塞”。

### 必须守住的不变量

- **测试全绿**：改动 `rust/` 后执行 `cargo test --locked --manifest-path rust/Cargo.toml`，0 失败。当前基线为 331 项通过；新增逻辑必须补单测，不得只靠手工验证。
- **零告警**：`cargo clippy --locked --manifest-path rust/Cargo.toml --all-targets -- -D warnings` 必须通过。确需抑制告警只允许精确到具体规则并写明理由，禁止整模块关闭。
- **格式化**：本仓库已启用 `cargo fmt --manifest-path rust/Cargo.toml --check` 门禁，提交前必须通过。
- **async 路径不得阻塞**：`async fn` 内禁止 `std::process::Command`、`std::fs::*`、`std::net::TcpStream`、`std::thread::sleep` 等同步/阻塞 API；确需同步依赖（`uci`、`/sys`、串口枚举等）时必须整段包进 `tokio::task::spawn_blocking` 并注释原因。
- **锁的选择**：跨 `await` 持锁必须用 `tokio::sync::Mutex`；`std::sync::Mutex` 只允许“无 `await`、临界区仅内存操作”的短临界区，不得把阻塞 IO 放进锁内。
- **AT 通道串行语义不得破坏**：AT 队列是单通道互斥，任何时刻只允许一条命令在途；短信/拨号等占线事务不得被其它命令插队。AT 命令集全部沿用 FM350 自身命令手册，禁止照搬 `luci-app-mt5700` 的命令或协议语义。
- **无模组快速路径不得回归**：守护进程检测到无模组（`ModemPresence::Absent` / `PortMismatch`）时应进入待机：跳过拨号、路由守卫、自愈巡检与 SSH 转发轮询，仅保留热插拔唤醒；通过 `/tmp/fm350-modem-absent` 让 rpcd ucode 对状态/网络请求直接合成只读快照、其余依赖 AT 的请求快速失败。不要在无模组时恢复阻塞式 AT 轮询或反复扫描宿主网卡。
- **缓存与热插拔一致性**：写请求与 USB/串口热插拔必须使 `state_cache` 对应键失效，并阻止在途旧结果回填；新增读接口接入缓存/预热时必须明确 TTL、single-flight 与失效路径。
- **任务生命周期**：新增或修改 `tokio::spawn` 时必须写清：谁取消它、退出后谁 `await`、失败是否被吞掉。禁止无人持有 `JoinHandle` 且无取消信号的常驻任务。
- **启动与关闭路径**：保持 `main.rs` 的启动顺序与信号关闭流程；退出时先广播取消信号，再在限定时间内 `await` 后台任务收尾并记录日志，不得把阻塞调用塞回启动路径或删掉收尾逻辑。
- **rpcd ucode 代理边界**：当前 `root/usr/share/rpcd/ucode/fm350.uc` 通过 `timeout + nc` 桥接 `fm350d` 本地 TCP API，并带有 `/tmp/fm350-modem-absent` 快速路径；不要盲目照搬“仅允许 ubus”的规则。如需替换传输，先补兼容方案与完整回归测试，且无模组快速失败必须保留。修改该文件后执行 `ucode -c -s root/usr/share/rpcd/ucode/fm350.uc`（设备 ucode 不支持 `-c` 时至少 `ucode -s`）。
- **Rust 版本自报**：Rust 后端版本来源为 `rust/Cargo.toml` 的 `version`，必须与 `Makefile` 的 `PKG_VERSION` 保持一致；不要在代码里新增写死的分叉版本常量。

### 复核命令

```sh
cargo fmt --manifest-path rust/Cargo.toml --check
cargo clippy --locked --manifest-path rust/Cargo.toml --all-targets -- -D warnings
cargo test --locked --manifest-path rust/Cargo.toml
node scripts/test_network.js
```

改动前端 JS 后还应按 CI 方式用 `vm.compileFunction` 编译检查 `htdocs/luci-static/resources/view/fm350/*.js` 与 `htdocs/luci-static/resources/fm350/*.js`。

## 四、第三方依赖、资产与安全边界

- 项目自有代码采用 `GPL-3.0-only`；这不改变任何第三方依赖、固件文件、插画素材或图标各自的许可证与权利归属。
- 新增、删除、升级或替换 Cargo 依赖时，必须同步审查 `rust/Cargo.toml`、`rust/Cargo.lock` 与上游许可证文件及兼容性；当前仓库未配置 `deny.toml`/cargo-deny 门禁，若引入务必把许可证审计纳入 CI 并在 PR 说明中记录结论，不得用未知许可证或未核实来源的 crate 发版。
- 固件文件、`docs/` 下的厂商资料与参考内容、`htdocs/luci-static/resources/fm350/bg/*.webp` 背景素材及 `mascot.png` 不属于本仓库许可证可重新授权的范围；不得擅自替换、移除声明或改归权利人。新增第三方素材必须同时记录来源与许可证/授权状态。
- `keys/` 只允许提交公开验证材料；**私钥、APK 签名私钥与发布令牌严禁入库**，签名私钥只能存放在 GitHub Actions Secret 中（参见 `CHANGELOG.md` 固定签名密钥说明），CI 产物与配置不得回显密钥内容。
- 任何本地配置、日志、测试夹具或示例中不得出现真实用户手机号、邮箱、公网 IP、IMEI/设备标识或可认证凭据。

## 五、时间口径与前端时间展示

本仓库内置独立权威 NTP/时间同步模块 `rust/src/nettime.rs`（NTP v4 客户端，NTP 优先、失败回退设备时钟）：

- **入口**：后端墙上时间统一调用 `crate::nettime::now_ms()` / `now_ts()` / `now_local_string()`；状态查询走 `nettime::status(&cfg)` / `/api/time`；手动同步走 `/api/time/sync`。禁止在业务代码里裸调 `SystemTime::now()` 或 `libc::time()`（`nettime.rs` 内部除外）。
- **配置**：UCI `ntp_enable`（默认 1）、`ntp_servers`（默认 `ntp.tencent.com,time.cloudflare.com,ntp.aliyun.com`）、`ntp_sync_interval`（60-86400 秒，默认 1800）；daemon 启动后台 task 立即同步一次并按周期校准，通过 shutdown watch 退出，不占 AT 口、不阻塞巡检。
- **回退语义**：从未同步/同步失败时 `source="device"`、`synced=false`，业务时间回退设备时钟；曾成功后保留上次偏移量，失败只记录 `lastError`，超过两个周期标 `stale`。短信发件归档在已同步时写 `time_approx=false`，未同步或历史记录仍为 `true`。
- **间隔与超时**：超时、节流、速率、租约、AT 看门狗等耗时测量一律用 `Instant` / `tokio::time::Instant` / 前端 `performance.now()`，禁止用墙上时间相减（NTP 校时会跳变）。
- **展示时区**：插件默认显示北京时间（`Asia/Shanghai`，UTC+8）；后端读取系统 `system.@system[0].zonename` / `timezone`，非 UTC 时优先系统时区，未配置或仍为 OpenWrt 默认 UTC 时回退北京时间。`/api/time` 暴露 `timezone`、`timezoneSource`、`utcOffsetMinutes`、`nowLocal`；设置页用 `Intl` 按该 IANA 时区格式化并以后端偏移兜底，状态中标注「系统时区 / 默认北京时间」。后端 `now_local_string()` 同样遵循该时区口径。
- **前端展示**：只格式化后端返回的 epoch/原始时间文本；无法解析时显示占位（如「时间未知」），**禁止无参 `new Date()` 兜底伪造当前时间**（见 `fm350/parse.js` 与设置页 `fmtBackendTime(ms, t)`）。
- 修改时间解析、NTP 配置或展示链路后，复跑 `cargo test`、`node scripts/test_network.js` 与相关前端语法检查；测试覆盖回退、坏包拒收、偏移计算与本地 UDP 端到端，不要在代码或日志里泄露设备时间以外的隐私信息。