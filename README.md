<a id="top"></a>

<div align="center">

<img src="docs/assets/readme-banner.svg" alt="luci-app-fm350 · Fibocom FM350-GL 5G 模组管理" width="100%" />

# luci-app-fm350

**适用于 Fibocom FM350-GL 5G 模组的高性能、现代化 OpenWrt / ImmortalWrt LuCI 管理插件**

[![CI](https://github.com/LianXia233/luci-app-fm350/actions/workflows/ci.yml/badge.svg)](https://github.com/LianXia233/luci-app-fm350/actions/workflows/ci.yml) [![Release](https://img.shields.io/github/v/release/LianXia233/luci-app-fm350?style=flat-square&logo=github)](https://github.com/LianXia233/luci-app-fm350/releases) [![Version](https://img.shields.io/badge/version-1.2.0--r38-0ea5e9.svg?style=flat-square)](CHANGELOG.md) [![License](https://img.shields.io/badge/License-GPL--3.0--only-blueviolet.svg?style=flat-square)](LICENSE)
[![OpenWrt](https://img.shields.io/badge/OpenWrt-24.10%2B-0099e5.svg?style=flat-square&logo=openwrt)](https://openwrt.org/) [![ImmortalWrt](https://img.shields.io/badge/ImmortalWrt-24.x%20%7C%2025.x-ff6600.svg?style=flat-square)](https://immortalwrt.org/) [![Rust](https://img.shields.io/badge/Backend-Rust%202021%20%2B%20Tokio-dea584.svg?style=flat-square&logo=rust)](https://www.rust-lang.org/) [![LuCI JS](https://img.shields.io/badge/Frontend-LuCI%20JS%20(No%20Lua)-brightgreen.svg?style=flat-square)](https://github.com/openwrt/luci)

**Rust 单静态二进制** • **Tokio 异步守护** • **无 Python / Lua 后端依赖** • **串口排他持久持有** • **纯原生 LuCI JS** • **独立 NTP 时间同步**

[快速开始](#quickstart) · [推荐固件线](#firmware) · [界面预览](#screenshots) · [核心架构](#arch) · [功能清单](#features) · [UCI 配置](#uci) · [交叉编译](#build) · [避坑指北](#pitfalls)

</div>

---

</div>

> [!CAUTION]
> ### ⚠️ 开发中预警与免责声明 (Under Active Development)
>
> **本项目当前仍处于高频开发与实机验证阶段，暂不保证功能的完整性、稳定性与可用性。**
> - 部分功能与命令可能存在未预期 Bug，且底层接口可能随开发推进发生破坏性变更；
> - **强烈建议勿直接用于关键生产环境或主干业务网关**；
> - 欢迎在测试环境中试用，若遇到异常问题，请提交 Issue 并附带 `logread` 与 `fm350d status` 调试回执。

> [!IMPORTANT]
> ### FM350 模组已知问题：控制面正常但 RNDIS 数据面不通（RX 0）
>
> 部分 FM350 模组会出现「有信号、可以正常收发短信，但 RNDIS 接口数据不通」的情况：
> 控制面（注册、信号、AT 与短信）一切正常，数据面 `rx_packets` 恒为 0（`tx_packets`
> 可有增长），`ping -I eth2` 全丢。这属于**模组自身体质与内部绑定问题**，
> 并非本插件配置、APN、SIM 或主机侧驱动故障；主机侧重建接口、重拨、复位 USB 端点
> 都不对症。出现这种情况**只能尝试重启模组**（`fm350d reboot` 或断电重启），
> 让模组内部重新把 RNDIS 数据通道绑定到数据 PDN。**该现象与固件线无关：
> 不管用 F27 / F32 等哪条固件线，也不管固件是否带 atproxy（2.3.0），同样都会出现**——
> atproxy 的模组内部绑定保活只能提高绑定成功率，无法修复模组自身体质与硬件个体问题。
> **正向确认**：只要接口拿到有效全局 IPv6 地址（RA / DHCPv6 下发，排除 `fe80::/10`
> 链路本地、`::1` 占位与模组侧残留缓存），即可 100% 判定数据面正常。
> 判定与排障细节见 [深度踩坑与技术避坑指北](#深度踩坑与技术避坑指北)。

---

## 近期版本亮点

| 版本 | 关键更新 |
| :--- | :--- |
| **1.2.0-r38**（当前版本） | 国内四大运营商判定重构：统一 `Carrier` 归属模型，PLMN 数字码规范化（仅取 5 位 MCC+MNC 防误判）；NR `n77`/`n78` 重叠频段按实际频谱许可结合运营商佐证精细消歧 |
| **1.2.0-r37** | 修正承载 IMS 误判：`ctnet` 等运营商规范数据 APN 即使 IMS 标志为 1 也不再误判为 IMS，避免数据面 APN 被跳过 |
| **1.2.0-r36** | NR 频段识别结合 `AT+COPS` 运营商码消歧国内 3300–3800 MHz 重叠区，`band_source` 标注频率与运营商佐证 |
| **1.2.0-r33** | 全站 UI/UX 统一：新增共享控件层 `controls.css`，network 页 KPI 重构为 4×2 网格，动态 SVG 与危险操作卡片排版补齐 |
| **1.2.0-r22 ~ r32** | 时间展示默认北京时间（`Asia/Shanghai`，系统时区优先）；NTP 服务器动态列表与 CBI 校验修复；AT 端口稳定路径识别与下拉刷新修复 |
| **1.2.0-r19 ~ r21** | 无模组自动待机快速路径；独立权威 NTP/时间同步模块（`nettime.rs`）；Release CI 增加 SDK 持久缓存与签名私钥清理保护 |
| 更早 | RPC newline-JSON 迁移、AT 优先级调度、TaskManager、会话式短信与本地归档、RNDIS 自愈等 |

完整变更记录见 **[CHANGELOG.md](CHANGELOG.md)**。

## 目录

- [快速开始](#快速开始)
- [修改版固件（推荐搭配）](#修改版固件推荐搭配)
- [界面预览](#界面预览)
- [核心定位与架构概览](#核心定位与架构概览)
- [功能特性清单](#功能特性清单)
- [状态仪表盘与派生算法](#状态仪表盘与派生算法)
- [菜单路由与仓库结构](#菜单路由与仓库结构)
- [系统架构与数据流](#系统架构与数据流)
- [EIF 兜底加速（可选增强）](#eif-兜底加速可选增强)
- [时间同步与展示时区](#时间同步与展示时区)
- [IMEI / 串号安全体系](#imei--串号安全体系)
- [UCI 配置全景参考](#uci-配置全景参考)
- [CLI 命令行运维速查](#cli-命令行运维速查)
- [交叉编译与构建指引](#交叉编译与构建指引)
- [部署验证与验收清单](#部署验证与验收清单)
- [深度踩坑与技术避坑指北](#深度踩坑与技术避坑指北)
- [架构设计取舍与考量](#架构设计取舍与考量)

### 📚 专题文档与资源索引

| 文档 / 资源 | 内容说明 |
| :--- | :--- |
| [F27 修改固件发布说明](docs/RELEASE_NOTES_F27.md) | `no-OTA_29.24.02_F27` 基线改动清单、atproxy 机制、校验值与刷写说明 |
| [F32 修改固件发布说明](docs/RELEASE_NOTES_F32.md) | `RW-OTA_29.24.02_F32` 基线的 USB/adb 与 FD 泄漏修复、`fm350-guard` 说明与回滚步骤 |
| [RNDIS 逆向分析报告](docs/RNDIS-Analysis-Report.md) | `modem.img` / AP 侧内核配置与容器解析、`AT+EMBIND` 为何必须模组内部下发的完整证据链 |
| [F32 原版固件 Release](https://github.com/LianXia233/luci-app-fm350/releases/tag/firmware-29.24.02_F32_official) | 原厂线刷包（`no-OTA_29.24.02_F32.7z`）与 SP Flash Tool、MTK USB 驱动、刷机教程 PPT 附件 |
| [架构迁移记录](docs/ARCHITECTURE_MIGRATION.md) / [重构说明](docs/REFACTOR.md) | 后端 Rust 化与前端架构演进的设计背景与迁移细节 |
| [`f22-atproxy/` 子项目说明](f22-atproxy/README.md) | 模组侧 F22 固件改造的构建边界与安全红线（仅下发 EMBIND，禁下发 CGDCONT / IMEI 指令） |
| [`f32-atproxy/` 子项目说明](f32-atproxy/README.md) |
| [F32 force-rndis 发布说明](docs/RELEASE_NOTES_F32_force-rndis.md) |
| [MTK 签名绕过双 CVE 研究说明](docs/CVE-2023-20696_and_CVE-2025-20730.md) | CVE-2023-20696（旧版 seclib 线性扫描，legacy wrapper）与 CVE-2025-20730（新版 seclib 只认 0x30）的官方记录、字节级构造、与本文固件线的关系、实测矩阵 | embind11 基线的 MD 强绑定补丁 + Rust atproxy 3.0.1：做什么、怎么做、CVE 过校验机制与经验、刷写与回退 | F32（embind11 线）AP 侧 `atproxy` 3.0.1 的 Rust 源码：契约、与 2.3.0 的行为差异、动态链接固件库的构建方式与 rootfs 注入步骤（红线同 F22） |
| [apk 固定签名公钥](keys/fm350-package-signing.pem) | 公钥 PEM 文件，也可从 Release 下载 `openwrt-sdk-build.pem` 获取 |
| [维护指南 `AGENTS.md`](AGENTS.md) | 本地门禁命令、Tokio 异步不变量、IMEI 安全约束、Actions Node 24 版本约束 |

<a id="quickstart"></a>

## 快速开始

适合已经在 OpenWrt / ImmortalWrt 上使用 **Fibocom FM350-GL** 的用户：用一个 LuCI 页面集中完成状态查看、拨号配置、锁频锁小区、短信收发、AT 调试和基础维护。后端为 `fm350d`，安装后通过 procd 服务常驻运行。

### 适用范围

| 项目 | 说明 |
| :--- | :--- |
| 目标模组 | Fibocom FM350-GL |
| 目标系统 | OpenWrt 24.10+、ImmortalWrt 24.x / 25.x 及相近 LuCI JS 环境 |
| 前端入口 | `网络 -> 移动网络 -> FM350-GL` |
| 后端服务 | `/etc/init.d/fm350d`，二进制位于 `/usr/sbin/fm350d` |
| 配置文件 | `/etc/config/fm350` |
| 默认 AT 口 | `/dev/ttyUSB1`，可在服务设置页重新探测和修改 |

### 安装与启动

优先从 [GitHub Releases](https://github.com/LianXia233/luci-app-fm350/releases) 下载与固件包管理器匹配的安装包。当前正式版 `v1.2.0`（包版本 `1.2.0-r38`）实际发布的安装包如下（均为 **MediaTek Filogic `aarch64`** 预编译产物）：

| 包格式 | 适用固件 | Release 实际文件名 |
| :--- | :--- | :--- |
| `.apk` | ImmortalWrt SNAPSHOT / 25.x（apk 包管理器） | `luci-app-fm350-1.2.0-r38.apk` |
| `.ipk` | ImmortalWrt 24.10 / OpenWrt 24.10（opkg） | `luci-app-fm350_1.2.0-r38_aarch64_cortex-a53.ipk` |

> [!NOTE]
> 官方 Release 预编译包面向 Filogic `aarch64` 平台构建发布。x86_64 或其他硬件架构请按下方[交叉编译与构建指引](#交叉编译与构建指引)使用对应目标 SDK 自行构建，切勿跨架构强制安装。

**第一步：下载安装包并校验完整性**

```bash
mkdir -p /tmp/fm350-pkg && cd /tmp/fm350-pkg
BASE="https://github.com/LianXia233/luci-app-fm350/releases/download/v1.2.0"

# 按固件包管理器二选一下载（或两个都下，下面按通配符只装匹配格式）
wget -O luci-app-fm350-1.2.0-r38.apk "$BASE/luci-app-fm350-1.2.0-r38.apk"
wget -O luci-app-fm350_1.2.0-r38_aarch64_cortex-a53.ipk "$BASE/luci-app-fm350_1.2.0-r38_aarch64_cortex-a53.ipk"
wget -O SHA256SUMS "$BASE/SHA256SUMS"

# 用 Release 的 SHA256SUMS 校验已下载的安装包（过滤仅校验 apk/ipk，避免未下载的公钥文件报错）
grep -E 'luci-app-fm350.*\.(apk|ipk)$' SHA256SUMS | sha256sum -c -
```

**第二步（推荐，仅 apk 系统需要做一次）：导入固定签名公钥**

本项目 apk 包使用固定密钥签名，公钥为仓库内的 [`keys/fm350-package-signing.pem`](keys/fm350-package-signing.pem)，也随每个 Release 以 `openwrt-sdk-build.pem` 附带。导入后即可正常校验签名，后续升级无需重复导入：

```bash
wget -O /etc/apk/keys/fm350-package-signing.pem \
  https://github.com/LianXia233/luci-app-fm350/releases/download/v1.2.0/openwrt-sdk-build.pem
# 之后安装本地 apk 无需再加 --allow-untrusted
```

**第三步：安装并启动服务**

```bash
# 在 /tmp/fm350-pkg 目录执行；本地安装包建议带 ./ 前缀，确保包管理器按本地文件而非远端仓库索引解析

# 1) OpenWrt 25.x / ImmortalWrt SNAPSHOT（已导入公钥的 apk 安装）
apk add --no-cache ./luci-app-fm350-*.apk
# 未导入公钥时改用（不校验签名，请确保已核对 SHA256）：
# apk add --allow-untrusted ./luci-app-fm350-*.apk

# 2) OpenWrt 24.10 / ImmortalWrt 24.10（传统 opkg 安装）
# opkg install ./luci-app-fm350_*.ipk

# 包 postinst 已自动清理 LuCI 缓存并重载 rpcd；若菜单仍未立即出现，可手动执行：
rm -f /tmp/luci-indexcache*
rm -rf /tmp/luci-modulecache/
/etc/init.d/rpcd reload

# 启用开机自启并立即启动守护进程（postinst 不自动 enable，请显式执行）
/etc/init.d/fm350d enable
/etc/init.d/fm350d start
```

若菜单未立即出现，重新登录 LuCI 或重启 `uhttpd` 后再访问。

### 运行依赖与边界

- 软件包依赖 `luci-base`、`rpcd-mod-ucode`、`kmod-usb-net-rndis`、`kmod-usb-serial-option`，由包管理器处理。
- `fm350d` 是 Rust 静态二进制，不依赖 Python、Lua 后端脚本或额外 Web 服务。
- 面向 FM350-GL 实机行为实现，不保证直接适配其它 T700 / 5G 模组。
- IMEI 写入默认关闭，需同时开启 UCI 开关和二次确认；普通状态查看、拨号、短信、锁频不需要该开关。

<a id="firmware"></a>

## 修改版固件（推荐搭配）

本项目同步发布针对 FM350-GL 的**修改版固件**，分两条独立固件线，按基线选择：

| 固件线 | 基线 | 主要改动 | 发布说明 |
| :--- | :--- | :--- | :--- |
| **F27（no-OTA）** | 官方 `no-OTA_29.24.02_F27` | atproxy v2、`usb.init` ADB 补丁、dropbear SSH、LuCI 相关组件 | [docs/RELEASE_NOTES_F27.md](docs/RELEASE_NOTES_F27.md) |
| **F32（RW-OTA，2026-11-27）** | 官方 `RW-OTA_29.24.02_F32` | USB/adb 三层修复、`fibocom_modem_at_app` 两处 FD 泄漏修复、`fm350-guard` / `fm350-diag` | [docs/RELEASE_NOTES_F32.md](docs/RELEASE_NOTES_F32.md) |

> F32 线仅替换 AP 侧 `root.squashfs`，**不包含** atproxy、dropbear 与 LuCI 组件，AP 侧保持原厂功能集。
> 需要 RNDIS 数据面绑定与 AP 域 shell 的设备请继续使用 F27 线，或等待 F32 线的后续合并版本。

> [!IMPORTANT]
> **模组体质导致的「控制面正常、RNDIS 数据面 `RX 0`」不限于某条固件线**：
> 无论 F27 / F32 等哪条固件线、是否带 atproxy（含 F27 的 atproxy v2 及后续合并版本），
> 都可能出现该情况；atproxy 的模组内部绑定保活只是提高绑定成功率，无法覆盖模组
> 自身体质与硬件个体问题。遇到该情况只能尝试重启模组，让内部 RNDIS 重新绑到数据 PDN，
> 详见 [深度踩坑与技术避坑指北](#深度踩坑与技术避坑指北)。

### F27（no-OTA 基线）

修改仅限 AP 侧 `root.squashfs`，modem 侧（MOLY NR15）保持官方原版，共三个部件：

| 部件 | 作用 |
| :--- | :--- |
| **atproxy v2** | 模组内部在 PDN 就绪时机下发 `AT+EMBIND=1,"M-RNDIS",<cid>` 强制绑定 RNDIS 数据通道（启动 20s 首绑 + 120s 保活），主机侧直接发该 AT 不生效，是数据面恢复主路径 |
| **usb.init ADB 补丁** | boot_mode 三分支统一启用 `adbd_usb`，AP 域免认证 root ADB 随 USB 常开 |
| **dropbear SSH** | 静态 dropbear 2024.86（空密码 `-B`）+ procd init，经 `adb forward` 转出 AP 域 shell |

红线：不下发 CGDCONT（APN）、不下发任何 IMEI 命令、atproxy 不透传原始 AT。

> [!WARNING]
> **刷入前必须先通过 AT 命令记录原始 IMEI / SN**（`AT+GSN`、`AT+CGSN` 等）。
> IMEI / SN 丢失后模块无法注册运营商网络；丢失后可通过 AT 命令回写恢复，
> 但前提是掌握原始值。未记录前请勿刷入。

> [!NOTE]
> 本固件含免认证 root ADB 与空密码 dropbear（USB 通道调试用途），模组 USB 口请勿接入不受信任的主机。

### F32（RW-OTA 基线，2026-11-27 发布）

基于官方 `RW-OTA_29.24.02_F32`，只替换 AP 侧 `root.squashfs`，**不含** atproxy / dropbear / LuCI。包含三类改动：

1. **USB / adb**：`usb.init` 的 dipc 回退写序修正、functionfs 无条件补挂（解决 `/config/usb_gadget/g1` 已存在时跳过挂载导致的 adb offline）、`adbd_usb` 清理重拉；`start_usb.sh` 超时仍绑定并兜底。
2. **`fibocom_modem_at_app` 两处 FD 泄漏**：运营商映射表匹配成功路径、`/etc/vendor_info` 读取路径均缺少 `fclose()`，高频 `AT+CGMR` 会累积 fd 直到 `EMFILE`；已在二进制层用 trampoline 修复，未搬移原有指令。
3. **`fm350-guard` / `fm350-diag`**（Rust + Tokio，静态 musl）：USB/adbd/FD 自愈守护，以及基于自有帧协议 `FMG1`/`FMR1` 的 root 控制通道（Unix socket `0600`，可选 token，全部 `exec` 审计）。

详见 **[docs/RELEASE_NOTES_F32.md](docs/RELEASE_NOTES_F32.md)**（含校验值、SP Flash Tool 步骤、已知限制与回滚）。

未刷修改固件的设备上，本插件功能完全可用（EIF 增强为可选，见下文「EIF 兜底加速」）。

### F32 原版完整线刷包与 RNDIS 逆向分析

本项目同时提供基于官方 `RW-OTA_29.24.02_F32` 的**原厂完整线刷包**
（Release tag [`firmware-29.24.02_F32_official`](https://github.com/LianXia233/luci-app-fm350/releases/tag/firmware-29.24.02_F32_official)），
共 21 个文件，含 `Scatter.xml`、`Scatter_demo.xml`、`download_agent/`（DA / auth / flash.xml）与各分区镜像，
可直接由 SP Flash Tool 加载。原 F31（`29.23.24n`）原版包与 `F31_mod` 修改包均已下线。

`modem.img` 版本 `81600.0000.00.29.24.02`（与 F27 线逐字节相同），AP 侧内核 4.19.205（`r0-3398e6421`）。

> 以下逆向分析基于 F31 / F27 线的镜像：`modem.img` 在 F27 与 F32 之间逐字节一致，
> 涉及 MD 域的结论对 F32 同样成立；F32 特有的内核与 AP 侧变化见
> [docs/RELEASE_NOTES_F32.md](docs/RELEASE_NOTES_F32.md)。

完整的逆向分析（证据链、内核配置、md1rom 容器解析、APN 数据库审计）见
**[docs/RNDIS-Analysis-Report.md](docs/RNDIS-Analysis-Report.md)**。核心结论：

| 结论 | 依据 |
| :--- | :--- |
| RNDIS 由 **MD 域**创建，AP 内核无 RNDIS / ECM / NCM | AP 内核 `IKCFG_ST` 中 `CONFIG_USB_CONFIGFS_RNDIS/NCM/ECM` 全部未启用；`usb.init` 只挂 `ffs.adb` / `acm.gs0..3` / `mass_storage`；`modem.img` 内含 `middleware/hif/usbclass/rndis/*` 完整实现 |
| 主机侧 `AT+EMBIND` 无效 | 外部 AT 经 USB ACM → atcid → MIPC 到达 MD，缺少「模组内部、PDN 已激活」的上下文；须由 `atproxy` 在模组内部下发 |
| 原厂国内 APN 库有缺陷 | 14 个中国号段中 0 个带正确 `ia` APN，46015（广电）文件缺失；本版补齐 `cmnet` / `cmiot` / `cmiot5g` / `3gnet` / `ctnet` / `cbnet`，IMS cid 收窄为 20 |
| AT 并发会拖垮数据面 | 多路并发灌入 `/dev/atci-service` 会卡死 MD 的 atcid 解析任务；`atproxy` 独占通道、单 worker 串行、硬性 ≥25 ms 间隔、优先级队列上限 64 |
| `dipc_config` 缺失会导致「假砖」 | 缺 `dual_ipc_mode` 时 `usb.init` 走 NO USB 分支直接退出；`mdcfg` 在 S005 补最小配置，`pcieoff` 强制 `dual_ipc_mode:4`（USB only） |
| NCM 暂不可行 | 三重硬阻塞：AP 内核无 NCM / TUN / NAT、MD 侧 `usbclass/` 无 NCM 类、md1rom 为签名容器无法安全注入；维持 M-RNDIS 是正路 |

### atproxy 2.3.0 与 MD 域绑定状态机（2026-11-04 逆向补充）

把线刷包内 20 个镜像全部解包做字符串取证后可以确定：`AT+EMBIND` 相关逻辑
**只存在于 `modem.img`（MD 域）**；`boot.img`、`lk.img`、`dsp.bin`、`dpm.img`、
`tee.img`、`sspm.img`、`preloader` 等均零命中。AP 侧 `root.squashfs` 里只有转发
与接口管理组件（`atci_service` / `atcid` / `mtk_netagent` / `adbd_usb`）。

| 逆向证据（`modem.img` 偏移） | 结论 |
| :--- | :--- |
| `0x16A70B0` `+EMBIND: %d`；`0x16A7124` `+EMBIND: (0,1),(list of supported <L2P>s),(1-16)` | 绑定结果由 URC 上报，第 1 参数是 0/1（解绑/绑定），cid 合法范围 1-16；`+GTEMBIND` 在该分支**零命中** |
| `0x16A70BC..EC` `,"M-CCMNI",%d` / `,"M-RNDIS",%d` / `,"M-MBIM",%d` / `,"M-LHIF",%d` | 支持四种 L2P；`M-VNIF` 另见于 D2RM 状态机 |
| `0x1624000` 区 `protocol/ddm/d2/src/d2rm/d2rm_db.c` | 绑定是**异步确认制**状态机：`state = bind, ignore`、`state = binding, wait`、`action_going` / `something is on-going`、`can not bind, drop`、`can't find cid_info`、`bind cnf fail, rat=%d, err=%d` |
| `0x1691C1C` `+EMBIND`（URC 名表）、`0x16801C0` `embind`（小写命令名表） | 命令确实注册在 MD 域；`AT+EMBIND` 全串零命中是因为 AT 表存小写名再拼 `AT+` 前缀 |
| AP `atci_service`：普通 `/dev/atci-service` + `atci: new atci-service framework connection` | 存在两条 AT 通道；framework 通道在本分支的 OpenWrt-like AP 域可能空缺，外部 AT 与内部绑定上下文不同 |
| AP `usb.init` 的 `enable_adb()` 只在开机 boot 分支调用 | 模组软重启 / USB 重新枚举后 ffs.adb 端点未重建，可解释实机 ADB 停在 `offline` |

据此发布的 **atproxy 2.3.0**（与插件 1.2.0-r3 配套）：

1. `init.d/atproxy` 显式传 `-c /etc/config/atproxy`——2.2.0 只读默认的
   `/etc/atproxy.conf`，导致 UCI 配置里的 `cid` / `boot_delay` / `dial_enabled`
   全部落空。
2. 固定数据 `cid=1`（该固件 `AT+CGACT?` 只回裸 `OK`，自动挑选永远返回 0）；
   `resolve_cid()` 另加 `AT+CGPADDR=<cid>` 兜底。
3. `rx_has_final()` 把 `+EMBIND: %d` URC 当作终态——只回 URC 不补 OK 时
   旧逻辑会一直等到 4 s 超时（实机 `rc=-2`）；超时前还会把已收到的原始
   字节打进 `/var/log/atproxy.log`，线刷后可直接判断内部通道是否有响应。
4. 绑定未确认时先下发 `AT+EMBIND=0,"M-RNDIS",1` 解绑、等待 500 ms 再重绑，
   清理 D2RM 的 `bind` / `binding` / `action_going` 陈旧状态（60 s 冷却）。
5. `dial_enabled=0`：拨号由主机侧插件负责，固件只做 RNDIS 绑定保活，避免
   两侧同时下发 `CGDCONT` / `CGACT` 互相打断。

插件侧 1.2.0-r3 增加 `net::downlink_unbound()`：连续 3 轮「主动发包、TX 增长、
`rx_packets` 恒为 0」判定模组侧未绑定，此时停止 `net_guard` 的接口重建/重拨与
`data_guard` 的 USB 复位分级；出现下行即解除。实机复核发现该抑制未覆盖
`V6Watch::maintain()`，`fm350v6` 仍每约 40 秒 down/up 一次，故 1.2.0-r4 把
未绑定结论同时注入拨号巡检，未绑定时跳过 IPv6 维护，消除该抖动。

1.2.0-r5 补上这条抑制的隐含前提：只有已刷配套固件的设备才应当一直等下去。
新增 `unbound_policy`（`auto` / `assisted` / `legacy`）与
`unbound_fallback_secs`（默认 600 s），`auto` 超时未等到下行帧即自动恢复
主机侧分级自愈，避免旧 rootfs、其它固件分支或判据误判时插件永久停止自愈。

固件改动**必须用 SP Flash Tool 重新线刷**才能生效。刷后建议依次核对：
`atproxy -V`（应为 2.3.0）、`atproxy status`（`bound=1`、`cid=1`）、
`cat /var/log/atproxy.log | grep EMBIND`、`cat /sys/class/net/eth2/statistics/rx_packets`
（应有增长）。主机侧 `AT+EMBIND?` 的绝对值不能单独当作绑定成功判据（主机侧下发
`AT+EMBIND` 只改标志位）；但可作**前后对比**：记下数据不通时的返回值，若恢复后
该结果相对**翻转**，即说明接口已通，最终仍以 `rx_packets` 增长与实际连通性为准。

> 刷入前请先核对 Release 附件的 `SHA256SUMS` 并备份 IMEI / SN；固件含 USB 通道调试用的
> 免认证 ADB 与空密码 SSH，模组 USB 口请勿接入不受信任的主机。

<a id="screenshots"></a>

## 界面预览

截图取自真实设备（ImmortalWrt SNAPSHOT + FM350-GL，Aurora 主题），每页自上而下整页分段截取。涉及身份、链路与基站位置的字段在截图**之前**替换为 `[已脱敏]`：IMEI、序列号、IMSI、ICCID、短信中心、蜂窝 IPv4/IPv6 与 DNS、小区 ID（ECI/NCI）、LAC/TAC、PCI、频点 ARFCN。保留公开的频谱与信号质量指标（接入制式、频段、带宽、RSRP/RSRQ/SINR、模组温度）与设备节点，它们不含位置信息。

> [!NOTE]
> 部分截图为早期版本实拍；当前版本服务设置页已新增「时间同步（NTP）」区块，并为全站页面加入移动端适配与响应式排版，实际界面以设备安装版本为准。

### 模组状态

![模组状态 · 1/4](docs/preview/status-1.png)

标题头与「网络概览」8 张核心卡片：综合信号评分、运营商与注册状态、接入制式与频段带宽、RSRP、RSRQ、SINR、服务小区参数、模组温度。

![模组状态 · 2/4](docs/preview/status-2.png)

「连接与接口」余下卡片与「信号细节」全表（PCI、ARFCN、LAC/TAC、小区 ID 均已脱敏），下方是温度传感器矩阵前 12 路。

![模组状态 · 3/4](docs/preview/status-3.png)

温度矩阵余下通道与「识别信息」表。模组共 23 路硬件传感器，读数为 0 的通道视为未装配、不列入活跃列表（本机 22 路有效，第 18 路为 0，故编号从 #17 跳到 #19）；峰值通道单独标记 PEAK。

![模组状态 · 4/4](docs/preview/status-4.png)

「网络接口」表（接口名、物理网卡、地址与路由）与页面底部口径说明。

### 拨号与 APN

![拨号与 APN · 1/2](docs/preview/dial-1.png)

PDP 无线链路状态、上下文配置（APN、运营商快捷填选、双栈协议选择）、链路运行细节。

![拨号与 APN · 2/2](docs/preview/dial-2.png)

链路操作区：立即拨号、保存并拨号、断开连接。

数据 CID 默认自动识别（`option cid 'auto'`）：优先在 `AT+CGCONTRDP` 已建立的**非 IMS** 承载中按目标 APN 匹配度与有效 IPv4 选优并粘住当前选中 CID，运营商把数据承载换到非 1 号 CID（或 IMS 抢占 cid 1）时无需手工改 UCI；手动指定 `1-16` 时按固定 CID 拨号。自动模式**不会因 RNDIS `RX 0` 换 CID**——`RX 0` 属于下文「模组体质问题」的内部绑定异常，按文档重启模组处理。

数据链路 APN 会跳过 IMS 类型：若检测到当前激活承载是 IMS（例如
`AT+CGCONTRDP=1` 回报 `ims.MNC011.MCC460.GPRS` 且 `<IM_CN_Signalling_Flag>=1`），
后端会重新下发配置里的数据 APN 并重建 PDN，不会把 IMS 的 IPv6 地址配到网口。
AT 终端「PDP 与路由」组可用 `AT+CGCONTRDP=1` 一次查询 IP 地址、网关、DNS
与实际承载 APN（依据 Fibocom AT Commands V2.10 §12.2.10）；`AT+EMBIND?` 可观测
RNDIS 绑定标志位，但**不能看绝对值**——实机证实主机侧下发 `AT+EMBIND` 只改标志位，
不会把 MD 内部 RNDIS 实例绑到 PDN；不过把它与数据不通时的返回值做前后对比，
若结果**翻转**，就说明接口已通（详见「深度踩坑与技术避坑指北」）。

若 `eth2` 出现「TX 持续增长、`rx_packets` 恒为 0」且 `ping -I eth2` 全丢，
说明模组侧 RNDIS 未绑定：这是 MD 域 D2RM 状态机问题，主机侧重建接口、重拨、
复位 USB 端点都不对症，最终仍要依靠带 atproxy 的固件（atproxy 2.3.0：init 正确加载
`/etc/config/atproxy`、固定数据 cid=1、识别 `+EMBIND:` URC、绑定失败时先解绑
再重绑）由模组内部完成绑定。**但无论哪条固件线，带 atproxy 的固件同样会出现
「控制面正常、数据面 `RX 0`」**：这属于模组自身体质问题，主机侧无解，只能尝试
重启模组让内部 RNDIS 数据通道重新绑到数据 PDN（详见[深度踩坑与技术避坑指北](#深度踩坑与技术避坑指北)）。

**但「停止主机侧自愈」只在已刷配套固件时才成立**（1.2.0-r5 起）：插件用
`unbound_policy` 显式表达这个前提，`auto`（默认）先抑制 `unbound_fallback_secs`
秒（默认 600）等模组内部自动绑定，超时仍无下行帧就自动恢复主机侧分级自愈并
打印告警；`assisted` 用于已刷配套固件的设备，持续抑制；`legacy` 用于明确没有
配套固件的设备，从不抑制。三种策略下 `fm350v6` 的 IPv6 维护都按未绑定形态
抑制，回落主机侧自愈也不会带回每约 40 秒的接口抖动。主机侧 `AT+EMBIND` 只改
标志位，任何策略下都不会被当作修复手段。

### 网络与锁频

![网络与锁频 · 1/2](docs/preview/network-1.png)

实时网络态势与射频指标、周边基站感知与邻区扫描（信号强度分档着色）、工作频段限定与锁定（Band Lock）及 5G NR 频段矩阵。

![网络与锁频 · 2/2](docs/preview/network-2.png)

物理小区锁定（Cell Lock / PCI）与蜂窝制式首选项（RAT Mode）。

### 短信

![短信](docs/preview/sms-1.png)

会话式短信界面：存储位置与容量、搜索与筛选（全部/未读/已发）、新建与发送短信（超限发送前拒绝，接收侧支持长短信拼接）、批量删除、草稿管理，以及带权威时间戳的本地发件归档。

### AT 终端

![AT 终端](docs/preview/at-1.png)

安全沙箱提示、命令输入与回显、常用 AT 指令快捷库（四类分组，点击即填入）、TTY 会话窗口与历史翻阅。

### 服务设置

![服务设置 · 1/3](docs/preview/settings-1.png)

守护进程设置、蜂窝接口与网关、强制 DNS、IPv6 接口、AT 串口管理与占用探测；当前版本另含独立的「时间同步（NTP）」配置与状态区块。

![服务设置 · 2/3](docs/preview/settings-2.png)

模组控制指令：日常运维动作（移动网络开关、重启、复位等）。

![服务设置 · 3/3](docs/preview/settings-3.png)

IMEI / 设备识别码维护（默认锁定，需二次确认后方可写入）与模组硬件诊断信息。

<a id="arch"></a>

## 核心定位与架构概览

- **Rust 单二进制后端 (`fm350d`)**：单一可执行文件运行于 `/usr/sbin/fm350d`，基于 Tokio 事件循环 + 阻塞池；无 Python / Lua 运行时依赖，不引入额外 Web 守护进程。
- **原生 LuCI JS 前端**：基于 `view/form` 与统一 `fm350/api.js` RPC 层，样式集中在独立 CSS 与主题修订层（含移动端 `mobile.css`），不使用已废弃的 Lua 页面与控制器。
- **严格串口独占持有**：持久持有 + `TIOCEXCL` / 排他 `flock`，辅以进程级 `/proc/*/fd` 扫描，独占状态真实可观测；AT 命令经优先级队列串行调度。
- **本地回环 RPC**：经 `/usr/share/rpcd/ucode/fm350.uc` 薄代理调用 `127.0.0.1:8766` 的 newline-JSON RPC，仅监听回环地址，不对外暴露端口；无独立 HTTP 守护进程。
- **独立权威时间源**：内置 NTP v4 后台任务，不占用 AT 口；展示默认北京时间并优先系统时区。
- **规范配置管理**：统一纳入 OpenWrt 原生 UCI 体系（`/etc/config/fm350`，section `main`），写入前整批校验、原子落盘。

<a id="features"></a>

## 功能特性清单

| 业务领域 | 具体能力 |
| :--- | :--- |
| 模组识别 | 厂商、型号、固件版本、IMEI、序列号 (SN)、IMSI、ICCID、USB 模式、SIM 卡槽状态、短信中心 (SMSC) |
| 网络状态 | 注册状态、运营商名称与代号、接入制式 (NR/LTE)、RSRP / RSRQ / SINR、频段 / PCI / ARFCN / TAC / 小区 ID、载波聚合 (CA) |
| 温控监测 | 5G 基带核心温度 (`md_5g`)、SoC 峰值温度、全量 23 路独立硬件传感器明细（读数为 0 视为未装配，不计入活跃列表） |
| 蜂窝拨号 | APN 配置、PDP 协议 (IPv4/IPv6/IPv4v6)、CID、认证协议、状态侦测、实时 IPv4/IPv6 地址与 DNS 提取；拨号成功后按配置强制下发公共 DNS（默认 119.29.29.29 / 223.5.5.5 / 2402:4e00:: / 2400:3200::1） |
| 路由守护 | 自动维护 `fm350` / `fm350v6` 接口与默认路由：`gateway_mode=auto` 推导并实测 ARP 网关成功则用 `/24 + gateway`，否则回退 `/32 + onlink`；IPv6 支持 `dhcpv6`（默认）/ `ra` / `static` / `off`，双栈独立巡检与自愈，支持 Metric 微调 |
| 锁网锁频 | `AT+GTACT` 频段与制式锁定、`AT+EMMCHLCK` 物理小区 (PCI) 锁定、指定网络搜索优先级 |
| 短信中心 | 规范 PDU 编解码（中文 UCS2、英文 GSM 7-bit 自动适配）、会话式列表与搜索筛选、批量删除、存储容量查询、发件本地归档；单条上限 GSM-7 160 字符 / UCS2 70 字，超限在发送前拒绝；接收侧支持长短信拼接 |
| 权威时间同步 | 独立 NTP v4 客户端（默认 `ntp.tencent.com`、`time.cloudflare.com`、`ntp.aliyun.com`），周期校准并可手动同步；失败保留上次偏移并如实标注回退设备时钟；展示默认北京时间、系统时区优先 |
| 硬件控制 | 软件重启模组、飞行模式与在线模式切换、实体双 SIM 卡槽软件倒换、USB 复合模式调整 |
| IMEI 管理 | 串号读取、出厂原始数据镜像备份、受控安全写入（15 位格式校验与双重确认锁，Luhn 仅提示） |
| 交互终端 | 网页端内置交互式 AT 透传终端，安全半双工通信，拦截越权破坏性指令 |
| 智能串口 | 三源合并枚举（`/sys/class/tty` 内核注册表 + `/dev` + `/dev/serial/by-id|by-path`）探测 `/dev/ttyUSB*` 与 `/dev/ttyACM*`，呈现驱动内核信息、VID:PID，高亮识别 Fibocom 候选口；节点暂缺时如实标注「等待重枚举」 |
| 模组 SSH 转发 | 经 USB ADB 通道把模组内 dropbear:22 转发到 LAN（socat + adb forward，默认关闭）：15 秒全幂等自愈、ADB 离线自动等待、LAN 端口被外部占用时只上报不抢占、无 ADB 通道的模组上零副作用；状态卡片在 AT 调试页异步加载，不阻塞前端 |
| 响应式界面 | 全站移动端修订层（`css/mobile.css`）统一安全区、触控命中高度、防输入缩放与窄屏排版；宽屏保留毛玻璃卡片与多栏仪表盘 |
| 无模组待机 | 未发现 Fibocom 串口时守护跳过拨号/路由/自愈/SSH 转发巡检，rpcd 对状态/网络请求合成只读快照、其余 AT 请求毫秒级失败，避免拖死路由与 LuCI |

## 状态仪表盘与派生算法

### 首屏 8 张核心卡片

「状态 -> FM350-GL」首屏前置高频网络指标卡片：

| 卡片名称 | 主显数值 | 辅助说明 |
| :--- | :--- | :--- |
| **综合信号（SIGNAL）** | 信号条 + `63.1 / 100` + 等级标签 | 参与合成计算的指标项（如 `RSRP + RSRQ + SINR`） |
| **运营商** | `中国移动 (46000)` | 注册状态与漫游标识 |
| **网络类型** | `5G NR` | 频段名与带宽（如 `n41` / `100 MHz`，模组原始拼接编码由后端解码） |
| **信号强度（RSRP）** | 信号条 + `-81 dBm` | 模组原始 `RSSI … dBm` 及兼容标识 `CSQ 99` |
| **信号质量（RSRQ）** | `-11.0 dB` + 质量标签 | 质量门限：优 >= -10 dB、良 >= -15 dB、中 >= -19.5 dB |
| **信噪比（SINR）** | `15.0 dB` | 等级门限：优 >= 20 dB、良 >= 13 dB |
| **服务小区** | `PCI 128` | `ARFCN` / `TAC` / `CID` |
| **模组温度** | `45.5 ℃`（`md_5g`） | SoC 核心峰值 / 全片最高温 / 活跃传感器路数 |

页面下方依次为：连接与接口 -> 信号细节 -> 温度传感器（23 路）-> 模组识别信息 -> 网络接口状态。

### 派生指标计算模型

> [!NOTE]
> 派生指标**仅用于前端可视化呈现**，**不参与任何内核链路判断与路由决策**。

**1. RSRQ 质量等级**：优 >= -10 dB；良 >= -15 dB；中 >= -19.5 dB；差 < -19.5 dB。

**2. 信号质量等级**：首选 SINR 判定（>= 20 优 / >= 13 良 / >= 0 中 / < 0 差，单位 dB）；无 SINR 上报时退回 RSRP（>= -80 优 / >= -90 良 / >= -100 中 / < -100 差，单位 dBm）。

**3. 综合信号评分**：三项指标分别线性归一化至 0~100 后加权：

```text
SIGNAL = 0.40 x SINR_norm + 0.35 x RSRP_norm + 0.25 x RSRQ_norm
```

| 指标 | 标称区间 | 归一化公式 |
| :--- | :--- | :--- |
| RSRP | -140 ~ -44 dBm | `(v + 140) / 96 x 100` |
| RSRQ | -19.5 ~ -3 dB | `(v + 19.5) / 16.5 x 100` |
| SINR | -23 ~ 30 dB | `(v + 23) / 53 x 100` |

- 超出标称区间自动截断（Clamp）至 0 或 100；得分越高信号条点亮格数越多（>= 80 为 5 格，随后每 20 分递减 1 格，0 分 0 格）。
- **缺失指标智能重归一化**：LTE 下缺 SINR 时自动剔除该项，剩余指标按权重比例重归一化，避免缺项导致整体得分被系统性拉低；后端回传 `overall_used` 标明参算指标。

## 菜单路由与仓库结构

菜单入口：`网络 (Network) -> 移动网络 -> FM350-GL`。菜单在 `/usr/share/luci/menu.d/luci-app-fm350.json` 中声明，父节点 `admin/modem/fm350` 为 `firstchild`，六个子节点自动渲染为页面顶部 Tab 切换条。

> 一级菜单 `admin/modem` 的 `title` 自 1.0.8 起直接写中文 `移动网络`。本仓库没有 i18n 资源（无 `.po` / `.lmo`，Makefile 不走 `luci.mk`），若这里保留英文 msgid，则**单独安装本插件**时该菜单恒为英文 —— LuCI 在客户端渲染菜单时调 `_(title)`，没有语言目录时原样返回 msgid（详见 CHANGELOG 1.0.8）。代价是英文环境下该菜单也显示中文。若该菜单键被其他自带语言包的插件重复定义，则由对方覆盖并同样显示中文。

| 选项卡 | 访问路由 | 说明 |
| :--- | :--- | :--- |
| 状态 | `/cgi-bin/luci/admin/modem/fm350/status` | 8 张仪表盘卡片、频段详情、温度传感器明细 |
| 拨号与 APN | `/cgi-bin/luci/admin/modem/fm350/dial` | PDP 协议、APN、CID 及拨号控制表单 |
| 网络与锁频 | `/cgi-bin/luci/admin/modem/fm350/network` | 邻区扫描、频段锁定、小区/PCI 锁定、制式选择 |
| 短信 | `/cgi-bin/luci/admin/modem/fm350/sms` | 会话式短信收发、搜索筛选、归档与存储清理 |
| AT 终端 | `/cgi-bin/luci/admin/modem/fm350/at` | 交互式命令行，内置危险指令拦截 |
| 服务设置 | `/cgi-bin/luci/admin/modem/fm350/settings` | 守护参数、接口与 DNS、IPv6、NTP 时间同步、串口重新探测、IMEI 权限控制 |

### 仓库目录结构

```text
luci-app-fm350/
├── Makefile                                 # 打包配方；常规 SDK 构建或 FM350_PREBUILT_BIN 预编译打包
├── README.md / CHANGELOG.md / AGENTS.md     # 项目说明、版本日志与维护规范
├── LICENSE                                  # GPL-3.0-only
├── .github/workflows/
│   ├── ci.yml                               # 静态门禁 + Rust 单测 + aarch64 发布档交叉编译
│   └── release.yml                          # tag / 手动触发的 apk + ipk 双格式发布
├── docs/
│   ├── preview/                             # 各页面实机截图
│   ├── ARCHITECTURE_MIGRATION.md            # RPC/调度/TaskManager 迁移记录（历史）
│   ├── REFACTOR.md                          # 1.0.11 模块化重构记录（历史）
│   ├── RELEASE_NOTES_F27.md / F32.md        # 修改版固件发布说明
│   └── RNDIS-Analysis-Report.md             # 固件逆向与 RNDIS 分析
├── f22-atproxy/                             # 可选增强：EIF 语义代理（随修改版 rootfs 提供）
├── f32-atproxy/                             # 可选：F32 embind11 线 atproxy 3.0.1（Rust，随修改版 rootfs 提供）
├── keys/fm350-package-signing.pem           # apk 固定签名公钥（私钥只在 CI Secret）
├── scripts/
│   ├── build-release.sh                     # Rust 交叉编译 + 双 SDK 打包 + 缓存
│   ├── clean-release-assets.sh              # 清理同 Release 内旧版本安装包
│   ├── test_network.js                      # 前端网络解析回归测试
│   └── ...                                  # 部署/诊断辅助脚本
├── htdocs/luci-static/resources/
│   ├── fm350/
│   │   ├── api.js / rpc.js                  # 前端统一 RPC 调用层
│   │   ├── parse.js / compat.js / theme.js  # 解析回退、主题兼容与移动端壳
│   │   ├── ui.js / tabmenu.js / mt5700.js   # 通用 UI 组件与页面壳
│   │   ├── css/{fm350,mobile,sms,dialog,vantage-compat}.css
│   │   ├── global.css / at.css / mt5700.css # 页面样式与修订层
│   │   └── bg/ · avatar-*.png · mascot.png  # 主题背景与视觉素材
│   └── view/fm350/
│       ├── status.js / dial.js / network.js # 状态 / 拨号 / 邻区与锁频
│       └── sms.js / at.js / settings.js     # 短信 / AT 终端 / 服务设置
├── root/
│   ├── etc/
│   │   ├── config/fm350                     # 默认 UCI 配置（含 NTP 默认值）
│   │   ├── init.d/fm350d                    # procd 自启脚本
│   │   └── uci-defaults/99-fm350-network    # 首次启动网络骨架注入
│   └── usr/share/
│       ├── luci/menu.d/luci-app-fm350.json  # 菜单节点注册
│       └── rpcd/
│           ├── acl.d/luci-app-fm350.json    # RPCD 鉴权 ACL
│           └── ucode/fm350.uc               # ucode 薄代理（timeout+nc → 本地 RPC）
└── rust/                                    # fm350d 核心后端（Rust 2021 + Tokio）
    ├── Cargo.toml / Cargo.lock              # 依赖声明与锁文件
    ├── .cargo/config.toml                   # musl 交叉链接器配置
    └── src/
        ├── main.rs / lib.rs                 # 二进制入口 / crate 根与分层约束
        ├── cli.rs / config.rs / log.rs      # CLI 派发 / UCI 读写缓存 / 日志
        ├── addr.rs / imei.rs                # 地址解析 / IMEI 读取、备份与受控写入
        ├── nettime.rs / events.rs           # 独立 NTP 时间源 / 事件总线
        ├── async_runtime.rs / state_cache.rs# TaskManager / 读接口缓存
        ├── sms_mode.rs                      # 短信事务模式辅助
        ├── api/                             # 本地 JSON API 路由与预算
        │   ├── mod.rs / http.rs             # 服务装配 / 信封与 JSON 工具
        │   ├── route.rs / budget.rs         # 路由表 / 读写超时预算
        ├── rpc/mod.rs                       # 回环 newline-JSON RPC 传输
        ├── rt/mod.rs                        # Tokio 运行时与阻塞池
        ├── daemon/                          # 守护巡检与后台任务
        │   ├── mod.rs / singleton.rs        # 编排 / flock 单实例
        │   ├── dial.rs / v6.rs / sig.rs     # PDP / IPv6 / 配置签名热生效
        │   ├── guard.rs / port.rs           # 数据面自愈与保活 / AT 口看护
        │   └── gt.rs / hotplug.rs / sshfwd.rs # EIF 加速 / 热插拔 / ADB SSH 转发
        ├── at/                              # AT 层：独占持有 + 调度 + 解析
        │   ├── mod.rs / port.rs / parse.rs  # 入口 / 三源端口探测 / 解析原语
        │   ├── handle.rs / queue.rs         # 句柄 / 优先级队列
        │   ├── worker.rs / cmd.rs           # 唯一串口工作线程 / AT 命令字面量
        │   ├── guard.rs / urc.rs            # IMEI 写入拦截 / URC 行门与事件
        ├── modem/                           # 模组状态与动作
        │   ├── mod.rs / info.rs / signal.rs # 入口 / 识别信息 / 信号解析
        │   ├── pdp.rs / bind.rs / lock.rs   # PDP / EMBIND 体检 / 锁网锁频
        │   └── band.rs / temp.rs            # 频段换算 / 传感器温度
        ├── net/                             # 主机侧网络
        │   ├── mod.rs / shell.rs / iface.rs # 边界 / 命令出口 / UCI 接口
        │   ├── gateway.rs / v6.rs / dns.rs  # 网关与 ARP / IPv6 / 强制 DNS
        │   └── heal.rs / probe.rs           # 路由自愈 / 探测与停滞判定
        └── sms/                             # 短信（PDU 模式）
            ├── mod.rs / pdu.rs / gsm7.rs    # AT 交互 / PDU 编解码 / GSM 03.38
            └── archive.rs                   # 本地发件归档（权威时间戳）
```

> [!IMPORTANT]
> **仓库规范**：
> 1. **文本文件行尾必须为 LF**（`.gitattributes` 的 `* text=auto eol=lf` 保证）。若 `/etc/init.d/fm350d` 含 CRLF，procd 将报错 `can't open /etc/rc.common`。
> 2. **执行权限保留**：`root/etc/init.d/` 与 `scripts/` 下的脚本在 Git 索引中必须带 `100755` 权限位。

## 系统架构与数据流

### 通信拓扑结构

```text
┌─────────────────────────────────────────────────────────────┐
│                      Web 浏览器 (LuCI)                       │
│          view/fm350/*.js  →  fm350/api.js（RPC 封装）        │
└──────────────────────────────┬──────────────────────────────┘
                               │ ubus JSON-RPC
                               ▼
┌─────────────────────────────────────────────────────────────┐
│        rpcd 插件 (/usr/share/rpcd/ucode/fm350.uc)           │
│  读缓存 6s · 存活/端口预检 · 熔断 15s · rid 白名单           │
│  busybox timeout + nc → 127.0.0.1:8766（newline-JSON）       │
└──────────────────────────────┬──────────────────────────────┘
                               │ 一行请求 / 一行响应
                               ▼
┌─────────────────────────────────────────────────────────────┐
│           fm350d —— Rust 单二进制（Tokio，CLI/daemon 同体）  │
│  ┌───────────────────────────────────────────────────────┐  │
│  │ rpc/ + api/route + state_cache（读缓存/预算/防回填）   │  │
│  │ daemon 巡检 + async_runtime TaskManager + events       │  │
│  │ nettime 独立 NTP 任务 ── UDP/123 ──► NTP 服务器        │  │
│  └───────────────────────────────────────────────────────┘  │
│  AT 通道：优先级队列 → 唯一串口工作线程（URC 行门 + 看门狗） │
│  主机网络：UCI/netifd 接口骨架、路由自愈、连通性保活         │
└──────────────┬──────────────────────────────────┬───────────┘
               │ 控制面：/dev/ttyUSBx               │ 数据面：RNDIS 网卡
               │ （独占持有，全运行期不释放）        │ （netifd 接口 fm350 / fm350v6）
               ▼                                   ▼
┌─────────────────────────────────────────────────────────────┐
│                   Fibocom FM350-GL 硬件模组                  │
│   AT 命令 / URC / +GT* 事件：USB 串口（ttyUSB*）             │
│   蜂窝数据：RNDIS 通道（不提供 DHCP，由守护从                 │
│   AT+CGPADDR / AT+CGCONTRDP 提取并应用到主机接口）            │
└─────────────────────────────────────────────────────────────┘
        ▲  可选：+GT* URC 注入 AT 读取路径（EIF 加速）
┌─────────────────────────────────────────────────────────────┐
│   f22-atproxy（可选增强，随修改版 rootfs 提供，订阅模组       │
│   EIF_IND 并降维输出 +GT* URC；未刷入则本分支不存在）        │
└─────────────────────────────────────────────────────────────┘
```

> [!NOTE]
> **控制面与数据面分离**：AT 口只承载 AT 命令、URC 与 EIF 事件，蜂窝数据全部走 RNDIS 网卡。
> 守护通过 UCI 接口骨架（`fm350` / `fm350v6`）应用模组地址，并周期性巡检默认路由、DNS 与双栈连通性。
> 独立 NTP 任务只使用 UDP/123，与 AT 口、拨号和 LuCI 完全解耦；设备无模组时由 `/tmp/fm350-modem-absent`
> 触发待机快路径，LuCI 不会因后端反复尝试 AT 而卡死。
>
> **RPC 与 CLI 双路径**：前端与 `fm350d <cmd>` 均通过 `127.0.0.1:8766` 的 newline-JSON RPC 访问常驻
> daemon；CLI 在 daemon 未运行或超时（读类 15 s / 写类 60-85 s）时，可在自身进程内独占打开 AT 口执行后释放，
> 用于 daemon 异常时的应急排障。rpcd 侧读超时 12 s、写超时 90 s，另有未监听预检与 15 s 熔断标记，
> 任何后端故障都不会拖死整个 LuCI ubus 通道。

### AT 串口独占与主动可观测机制

1. **AT 口独占（整个运行期持续持有）**：
   - 排他锁：端口以 `exclusive(true)` 打开，执行 `ioctl(TIOCEXCL)` + 排他 `flock`。`flock` 是建议锁，凡同样申请锁的程序（端口探测、第二个 `fm350d` 实例）会被拒绝（`EWOULDBLOCK`）；`TIOCEXCL` 是内核级排他，但对持 `CAP_SYS_ADMIN` 的进程无效——OpenWrt 上几乎一切程序都以 root 运行，它挡不住外部未加锁的 root 进程。
   - 主动观测：系统通过 `other_openers()` 扫描 `/proc/*/fd`，检查除自身外还打开该 TTY 的外部进程，并在 Web 界面实时告警。
2. **持有生命周期**：首次操作懒加载打开，此后持有到进程退出，消除反复开关串口的握手开销；仅在串口读写破损异常或配置修改 `at_port` 时释放。
3. **配置热重载（零重启）**：每次 AT 操作先比对持有路径与配置项，不一致当场切换端口；守护内置 2 秒配置原子缓存，改 APN 或开关免重启生效。
4. **拨号与路由守护**：FM350 的 RNDIS 通道不提供 DHCP，IPv4 由守护静态配置（`gateway_mode=auto` 实测 ARP 网关后优先 `/24 + gateway`，失败回退 `/32 + onlink`）；netifd 不会为无网关接口下发设备路由，守护周期补齐缺失的默认路由与双栈连通性检查。

### AT 口自动改选（哑口自愈）与 LuCI 卡死五层防御

FM350 在 RNDIS+AT 模式下导出 7 个 ttyUSB（DIAG / GNSS / AT / MODEM / log 等），
**只有真正的 AT 口才应答命令**。USB 重枚举或模组重启后 tty 编号会漂移，配置里的
`at_port` 可能变成一个「节点存在但永不说话」的哑口——每条 AT 命令等满
`at_timeout`，一轮巡检数分钟，后端表现为完全瘫痪。1.0.13 起内置五层防御（含无模组待机快路径）：

| 层 | 机制 | 效果 |
| :--- | :--- | :--- |
| 1 | 哑口自动改选（`AtHandle`） | 连续 3 条 AT 命令零字节应答即判定端口失联，自动探测仍应答 `AT` 的 Fibocom 候选口并写回 UCI（与「路径消失改选」同一机制）；探测失败冷却 60 s |
| 2 | 锁获取上限 3 s（`AtHandle::with`） | API 请求限时拿锁，超时返回「AT 会话忙」明确错误，不再无限排队 |
| 3 | CLI 读类转发超时 15 s（`cli.rs`） | daemon 无响应时快速回落本地直连，给出明确错误 |
| 4 | rpcd 兜底 `timeout` + 预检 + 熔断（`fm350.uc`，读 12 s / 写 90 s） | 未监听端口直接写 15 s 熔断标记，窗口内毫秒级快速失败；单次调用最多占用设定时长，Web 管理界面绝不被拖死 |
| 5 | 无模组待机（`/tmp/fm350-modem-absent` + 守护门禁） | 无 Fibocom 串口时守护跳过拨号/路由守卫/自愈与 SSH 转发巡检；状态与网络接口由 rpcd 直接合成只读快照，其余 AT 依赖请求毫秒级失败，不 fork `timeout + nc`；热插拔或修改 AT 口后自动恢复 |

rpcd 的 ucode 插件在 rpcd 主循环内同步执行代理调用——后端堵多久，LuCI 登录、
session、uci 等全部 ubus 调用就堵多久（表现为整个 Web 界面瘫痪）。第 4 层是
最终兜底：任何后端故障都只表现为插件页面短暂显示错误，管理界面本体永远可用。

## EIF 兜底加速（可选增强）

1.0.12 起守护在 AT 口读取路径上被动识别 `+GT*` 形态 URC —— 这是 F22 语义代理
**f22-atproxy**（随修改版 root.squashfs 提供，订阅模组 EIF_IND 降维输出）注入的
事件流。

**设计原则：EIF 为兜底，不是依赖。** 未刷修改 rootfs 的设备上永远没有 `+GT*`
事件，拦截层零开销直通，拨号巡检轮询 `AT+CGPADDR` 核对地址并下发的主线行为与
旧版本完全一致；刷入后获得的是「模组侧地址变化 → 本机秒级感知复核」的加速，
而不是新功能开关。

| URC | 含义 | 守护动作 |
| :--- | :--- | :--- |
| `+GTNORA: initial/refresh` | 模组侧 RA 缺失/刷新 | 记录状态；触发下一轮巡检提前 |
| `+GTIFMTU: <n>` | MTU 变更 | 记录状态 |
| `+GTIFST: cause=<n>` | 接口状态变化 | 记录状态 |
| `+GTIFADDR: <verb>,cause,v4cnt,v6cnt` | 地址事件汇总 | 记录状态；`ipadd`/`ipdel` 触发巡检提前（冷却 60 s） |
| `+GTIFADDR4: <a.b.c.d>` / `+GTIFADDR6: <v6>` | 具体地址（每地址一行） | 记录进模组侧地址快照 |
| `+GTIFEVT: <reason>,cause=<n>` | 兜底未知事件 | 记录状态 |

要点：

- **V4 配置保证**：本机 WAN V4 的唯一配置主线是拨号巡检（`AT+CGPADDR` 判定 +
  `ensure_iface` 下发 + 网关实测），EIF 的 V4 地址只作为「模组侧发生了什么」的
  状态参考与触发信号，不直接写入接口 —— 模组内部 netif 地址与本机 WAN 地址
  不是同一回事，直接照抄会配错。两条路径殊途同归：没刷 rootfs 靠轮询保证，
  刷了 rootfs 事件驱动让复核从最长一个 `poll_interval` 缩短到秒级。
- 可用 `eif_guard=0` 关闭；`/api/eif` 暴露事件计数、最近事件、模组侧地址快照。
- atproxy 的构建、注入与 URC 输出协议详见仓库内 `f22-atproxy/README.md`。

## 时间同步与展示时区

> 模块入口：`rust/src/nettime.rs`；配置项：`ntp_enable` / `ntp_servers` / `ntp_sync_interval`；前端入口：服务设置页「时间同步（NTP）」。

插件内置**独立的权威时间源**，不依赖模组 RTC，也不占用 AT 口：

| 能力 | 实现 |
| :--- | :--- |
| 协议 | NTP v4 客户端（RFC 5905）：48 字节 UDP 请求，按 `T1/T2/T3/T4` 计算时钟偏移与往返时延 |
| 默认服务器 | `ntp.tencent.com`、`time.cloudflare.com`、`ntp.aliyun.com`，按顺序回退，最多 8 个，支持 `host` / `IP` / `host:port` |
| 同步周期 | 默认 1800 秒（30 分钟），允许 60-86400 秒；daemon 启动后立即同步一次，随后按周期校准，可手动立即同步 |
| 报文校验 | 拒绝短包、错误 mode/version、`LI=3`、`stratum 0`（KoD）/大于 15、originate 不回显、零时间戳、负往返时延与超大偏差 |
| 失败语义 | 从未同步或同步失败时 `source="device"`、`synced=false`，如实回退设备时钟；曾成功后保留上次偏移量，失败只记 `lastError`，超过两个周期标 `stale` |
| 后台任务 | daemon 内独立 Tokio task，随 shutdown watch 退出；DNS 解析、收发均有超时，不阻塞拨号、巡检与 Web 页面 |
| 权威时间消费 | 事件时间戳、任务时间戳、URC/SSH 转发更新时间、短信发件归档均通过 `nettime::now_ms()` / `now_ts()` / `now_local_string()`；已同步时归档 `time_approx=false`，未同步如实标 `true` |
| 耗时判定 | 看门狗、超时、速率、冷却、缓存 TTL 等间隔一律使用单调时钟（`Instant` / `tokio::time::Instant`），不受 NTP 校时跳变影响 |

### API 与界面

- `GET /api/time`（rpcd 方法 `time`）：返回 `nowMs`、`nowTs`、`nowLocal`、`timezone`、`timezoneSource`、`utcOffsetMinutes`、`synced`、`source`、`server`、`offsetMs`、`stratum`、`rttMs`、`lastSyncAtMs`、`lastAttemptAtMs`、`lastError`、`syncing`、`stale`、`enabled`、`servers`。
- `POST /api/time/sync`（rpcd 方法 `time_sync`）：请求后台 1 秒内启动一轮同步；NTP 关闭时返回明确错误；前端轮询状态直到得出成功或失败结论。
- 服务设置页提供开关、服务器列表、同步周期、实时状态与「立即同步时间」按钮；状态栏展示当前时间、时区来源、时间来源、服务器、偏差、往返、层级与最近同步时间。
- 时间展示只格式化后端返回的权威 epoch，不使用浏览器时钟兜底；`/api/time` 只读内存快照，不触碰 AT 串口。

### 展示时区规则

1. **默认北京时间**：插件默认按 `Asia/Shanghai`（UTC+8）展示时间。
2. **系统时区优先**：后端读取系统 `system.@system[0].zonename` / `timezone`；配置了非 UTC 时区（如 `Asia/Tokyo`、`America/New_York`）时优先使用系统时区并标注「系统时区」。
3. **未配置或出厂默认 UTC**：视作未设置，回退北京时间并标注「默认北京时间」。
4. 前端优先使用 `Intl.DateTimeFormat` 按 IANA 时区格式化（支持夏令时），旧浏览器或非 IANA POSIX TZ 串按后端 `utcOffsetMinutes` 兜底；后端 `now_local_string()` 与短信归档时间遵循同一时区规则。

---

## IMEI / 串号安全体系

> [!WARNING]
> 修改设备 IMEI 涉及底层射频配置与合规性，不当修改可能导致模组无法在公网注册，部分地区受法律约束。**仅供设备维护与原厂数据恢复使用。**

写入链路内置四道防线，逐条通过才放行：

1. 校验 UCI 开关 `imei_write == 1`（默认 0，直接拒绝）；
2. 请求必须携带 `confirm=1` 确认标；
3. 15 位纯数字格式校验（Luhn 校验仅提示，不阻断）；
4. 先备份当前串号到 `/etc/fm350/imei.backup`，再原子写入并立即回读校验，写入动作记录 syslog 审计日志。

| 运维操作 | 触发条件 | 终端命令 |
| :--- | :--- | :--- |
| 读取 | 始终可用（`AT+EGMREXT=0,7`） | `fm350d imei read` |
| 备份 | 始终可用，写入 `/etc/fm350/imei.backup` | `fm350d imei backup` |
| 写入 | `imei_write=1` + `confirm=1` + 15 位格式校验 | `fm350d imei write <15 位> --confirm` |

> 透传 AT 终端中的写入指令同样被强制拦截（`AT+EGMREXT=1,*`、`AT+EGMR=1,*`、`AT+SIMEI=`、`AT+CGSN=` 一律拒绝）。
> 1.0.18 起守卫按行检查：`AT+CSQ\r\nAT+EGMR=1,7,...` 这类用 CR/LF 夹带的多行输入，只要任意一行命中写形式，整条指令都会被拒绝；`/api/at` 与 CLI `at` 对写入形式无条件拦截，只读查询不受影响。

<a id="uci"></a>

## UCI 配置全景参考

配置文件 `/etc/config/fm350`（配置段 `main`）：

| 配置键 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `enabled` | `1` | 是否开启后台常驻守护服务 |
| `at_port` | `/dev/ttyUSB1` | AT 串口节点（必须绝对路径） |
| `baudrate` | `115200` | 串口波特率 |
| `at_timeout` | `10` | 单条 AT 指令交互超时（秒） |
| `apn` | `ctnet` | 蜂窝接入点名称 (APN)，仅允许字母、数字与 `.` `-` `_`，最长 100 |
| `pdp_type` | `IPV4V6` | PDP 协议：`IP` / `IPV4` / `IPV6` / `IPV4V6`（页面提供 `IP` / `IPV6` / `IPV4V6`；`PPP` / `NONIP` 仅供手工配置） |
| `cid` | `auto` | 数据上下文 ID：`auto`（默认）自动排除 IMS 并复用匹配 APN 的数据承载；或手动指定 `1-16` |
| `auth` | `none` | 认证协议：`none` / `pap` / `chap` / `both` |
| `username` | （空） | PDP 认证用户名，最多 64 个可打印 ASCII 字符，不能含双引号或反斜杠 |
| `password` | （空） | PDP 认证密码，最多 128 个可打印 ASCII 字符，不能含双引号或反斜杠 |
| `iface` | `fm350` | IPv4 接口名（生成于 `/etc/config/network`）：1-15 位字母、数字、`_-.`，不能以 `-` 开头 |
| `iface_v6` | `fm350v6` | IPv6 接口名（关联 `device=@fm350`；proto 由 `v6_mode` 决定：`none` / `dhcpv6` / `static`），字符集限制同 `iface` |
| `data_dev` | `auto` | 蜂窝数据通道网卡名，`auto` 依驱动自动探测；手工填写时须为合法网卡名 |
| `metric` | `30` | 默认路由跃点优先级 |
| `ipv6` | `1` | 是否创建并接管 IPv6 子接口 |
| `dns_force` | `1` | 拨号成功后是否强制下发固定公共 DNS（覆盖 `AT+GTDNS` / `AT+CGCONTRDP` 上报的运营商 DNS），并自动写入 `peerdns=0` |
| `dns4_primary` | `119.29.29.29` | 强制 DNS 的 IPv4 首选服务器（须为合法 IPv4，留空跳过） |
| `dns4_secondary` | `223.5.5.5` | 强制 DNS 的 IPv4 备用服务器（须为合法 IPv4，留空跳过） |
| `dns6_primary` | `2402:4e00::` | 强制 DNS 的 IPv6 首选服务器（须为合法 IPv6；`ipv6=0` 或 `v6_mode=off` 时不下发） |
| `dns6_secondary` | `2400:3200::1` | 强制 DNS 的 IPv6 备用服务器（须为合法 IPv6；`ipv6=0` 或 `v6_mode=off` 时不下发） |
| `extendprefix` | `1` | **插件侧已废弃（1.0.3 起）**，后端不消费此字段；`v6_mode=dhcpv6` 时插件会自动在 `fm350v6` 接口上写入 `extendprefix=1` |
| `auto_dial` | `1` | 服务启动后自动拨号 |
| `route_guard` | `1` | 默认路由自愈守护 |
| `gateway_mode` | `auto` | 网关模式：`auto` 推导并实测同网段 `.1` 网关、失败回退；`static` 用 `gateway`；`off` 无网关 onlink 直连 |
| `gateway` | （空） | 静态网关（`gateway_mode=static` 必填，须为合法 IPv4）；`auto` 实测成功后回写实际值 |
| `netmask` | （空） | 子网掩码，留空由网关模式决定（有网关 `/24`，无网关 `/32`）；手工填写须为连续掩码（如 `255.255.255.0`） |
| `data_guard` | `1` | 数据面健康巡检与分级自愈（USB 端点复位 → 网卡复位 → 重拨 → 重启模组） |
| `data_guard_rounds` | `3` | 连续多少轮判定数据面无进展才触发自愈（最小 1） |
| `net_guard` | `1` | 公网连通性保活：IPv4/IPv6 各自独立向公共 DNS 发 ICMP（绑定数据网卡），「模组侧有地址」不等于「真正可用」；连续多轮失败才按栈恢复，v6 单独故障绝不重拨 |
| `net_guard_rounds` | `3` | 连续多少轮连通性探测失败才触发该栈恢复动作（每栈冷却 300 s）；同一门槛也用于连续拨号失败/第 2 级重拨失败后的会话地址净化，净化后自动拨号退避 300 s |
| `unbound_policy` | `auto` | 模组侧 RNDIS 未绑定时的自愈策略（1.2.0-r5）：`auto` 先抑制 `unbound_fallback_secs` 秒等配套固件内部绑定、超时自动回落主机侧自愈（**未刷配套固件不会永久躺平**）；`assisted` 已刷配套固件、持续抑制；`legacy` 明确未刷配套固件、从不抑制。三种策略下 IPv6 维护都按未绑定形态抑制 |
| `unbound_fallback_secs` | `600` | `auto` 策略等待配套固件自动绑定的秒数（30-3600）；超时自动恢复主机侧分级自愈并告警 |
| `v6_mode` | `dhcpv6` | IPv6 获取方式：`dhcpv6` 交给 netifd 的 odhcp6c（**默认**）——用户态收 RA，不受内核 `accept_ra` 影响，并把 `/64` 委派给 LAN；`ra` 由内核按运营商 RA 自动配置；`static` 把模组侧地址以 `/128` 静态写入；`off` 不托管 IPv6。注：未识别取值在运行时按 `dhcpv6` 处理（1.0.11 起；旧行为为 `ra`） |
| `eif_guard` | `1` | EIF 兜底加速（1.0.12 起）：消费 f22-atproxy 的 `+GT*` URC（需刷入带 atproxy 的 F22 rootfs），地址类事件触发下一轮巡检提前（冷却 60 s）。**纯增强非依赖**——未刷修改 rootfs 的设备主线轮询行为完全一致；`0` 关闭 |
| `poll_interval` | `30` | 状态轮询与路由守护周期（秒，最低 5） |
| `v6_poll_interval` | `300` | 从模组 AT/PDP 轮询最新 IPv6 的周期（秒）；`v6_mode=static` 下发现变化时把模组侧地址静态应用到 IPv6 接口，`0` 关闭 |
| `v6_refresh_interval` | `1800` | IPv6 接口定时校验周期（秒），按需重新应用模组侧地址；`0` 关闭定时刷新，失效兜底仍保留 |
| `api_port` | `8766` | 本地 RPC 监听端口（仅 127.0.0.1，newline-JSON） |
| `ntp_enable` | `1` | 是否启用独立 NTP 时间同步；关闭后业务时间如实回退设备时钟 |
| `ntp_servers` | `ntp.tencent.com,time.cloudflare.com,ntp.aliyun.com` | 逗号分隔的 NTP 服务器列表（1-8 个，按顺序尝试，支持域名/IP/`host:port`） |
| `ntp_sync_interval` | `1800` | NTP 同步周期（秒，60-86400）；启动后立即同步一次，之后按周期校准 |
| `sshfwd_enable` | `0` | 模组 SSH 转发开关：经 ADB 把模组内 dropbear 映射到 LAN，默认关闭 |
| `sshfwd_lan_port` | `2222` | SSH 转发在路由器侧的监听端口（1-65535） |
| `sshfwd_fwd_port` | `2223` | ADB 在模组侧使用的转发端口（1-65535） |
| `imei_write` | `0` | **IMEI 写入全局安全开关**（为 0 时拒绝一切写入） |

> [!NOTE]
> 1.0.18 起所有配置写入都**先整批校验、再逐项落盘**：`at_port`、端口号、DNS、网卡名、网关、掩码、APN、PDP 类型、认证字段与模式枚举任一非法，整次保存都会失败并返回具体字段原因，不会留下半套 UCI delta。这样既避免配置半生效，也阻止 `;`、`$()`、引号、CR/LF 等字符经 shell / AT 指令注入。

## CLI 命令行运维速查

`fm350d` 除常驻守护外提供完备的命令行运维指令：

```bash
# 基础状态
fm350d status              # 模组整体状态快照（JSON，含温控与信号）
fm350d info                # 固件版本、SN、ICCID 等识别信息
fm350d signal              # 实时信号（RSRP/RSRQ/SINR）与来源分支
fm350d pdp                 # PDP 上下文激活状态与 IP 分配
fm350d net                 # 接口与内核默认路由状态
fm350d ports               # 三源扫描候选串口（sysfs + /dev + udev 链接）并探测占用（--no-probe 仅读 sysfs）

# 拨号与网络
fm350d dial                # 触发拨号并配置静态/路由参数
fm350d hangup              # 挂断蜂窝网络并拆除路由

# 锁网锁频
fm350d lock-band 14        # 锁定制式与频段
fm350d lock-cell 1,7,0,1800,294        # 锁 4G 小区（1,p2,p3,频点,PCI；p2：7=LTE/2=UMTS/0=GSM）
fm350d lock-cell 0         # 解除物理小区锁定
fm350d rat NR:LTE:WCDMA    # 制式搜索优先级
fm350d lock                # 查询当前锁定状态
```

关于制式优先级的实现说明：高通 / Quectel 风格的 `AT+QNWPREFCFG` 在 FM350-GL 上不存在（实机返回 `+CME ERROR: unknown`），官方对应命令为 `AT+EPRATL=<RAT num>,[<rat1>,<rat2>…]`（官方手册 11.1.13，编码 2 = UMTS、4 = LTE、128 = NR，越靠前优先级越高）。手册只列了写形式，但实机实测 `AT+EPRATL?` 可用（如 `+EPRATL:2,128,4`），故 `fm350d rat` 读写同用该命令；查询锁网锁频状态请用 `fm350d lock`（走 `AT+GTACT?`），两者语义不同。

```bash
# 短信中心
fm350d sms list            # 收件箱列表
fm350d sms send 10086 "CXLL"   # 发送短信；未加引号的多词正文会按空格拼接
fm350d sms delete <id>     # 删除指定序号短信
fm350d smsc                # 查询短信中心号码
fm350d smsc +8613800138000 # 写入短信中心号码（可选 + 与 1-20 位数字）

# IMEI 安全维护
fm350d imei read           # 安全读取当前串号
fm350d imei backup         # 备份 IMEI 镜像至本地
fm350d imei write <15 位数字> --confirm   # 写入新串号（需 imei_write=1）

# 模组与系统控制
fm350d reboot              # 软重启模组
fm350d sim 0               # 切换 SIM 卡槽（仅 0 / 1）
fm350d cfun 1              # 功能模式：0=最低功能（页面飞行开关）/ 1=在线 / 4=飞行模式
fm350d usbmode 40          # 切换 USB 复合模式（1-255，会触发 USB 重枚举）
fm350d at "AT+CESQ"        # 透传任意 AT 指令（IMEI 写入无条件拦截）

# 模组通道与配置
fm350d sshfwd              # 查看 SSH 转发状态快照
fm350d modexec adb "id"    # 经 ADB/SSH 通道向模组下发 shell 命令
fm350d sshbootstrap        # 经 ADB 向模组 dropbear 注入公钥
fm350d config              # 输出当前配置 JSON
fm350d set apn ctnet       # 写入单个配置项（走统一校验）
```

所有带参子命令都做严格校验：缺少参数或取值非法时直接以退出码 2 结束并打印用法，不再静默取默认值（`sim` / `cfun` / `usbmode` 尤其如此）。CLI 优先把命令经 `127.0.0.1:8766` newline-JSON RPC 转发给守护进程，GET 读超时 15 s、POST 写超时 60-85 s；rpcd 侧读类超时 12 s、写类 90 s。短信发送为单条 PDU：GSM-7 最多 160 字符、中文/UCS2 最多 70 字，超限在发送前报错拒绝而不截断。NTP 状态与手动同步可在服务设置页操作，或直接调用 `/api/time`、`/api/time/sync`。

<a id="build"></a>

## 交叉编译与构建指引

### 使用 SDK 编译

Makefile 采用自包含设计（仅 `include rules.mk` 与 `package.mk`），无需依赖 `feeds/luci/luci.mk`。

```bash
# 1. 准备并解压目标 SDK（以 ImmortalWrt filogic aarch64 为例）
tar --zstd -xf immortalwrt-sdk-mediatek-filogic_gcc-14.4.0_musl.Linux-x86_64.tar.zst
cd immortalwrt-sdk-*/

# 2. 放入插件源码
cp -r /path/to/luci-app-fm350 package/

# 3. 准备 rustup（目标标准库缺失时 Makefile 会自动 rustup target add）
rustup target add aarch64-unknown-linux-musl

# 4. 生成构建配置并编译
make defconfig
make package/luci-app-fm350/compile V=s
```

Makefile 默认通过 `rustup which cargo` / `rustup which rustc` 定位 rustup 工具链的真实二进制绝对路径，并用其 sysroot 自带的 `rust-lld` 做 musl 静态链接。这样在 OpenWrt **全源码构建**（`make world`）中也不会误用 `staging_dir/host/bin` 下只带宿主目标标准库的 `cargo`/`rustc`（否则会报 `error[E0463]: can't find crate for std/core`）。如需指定其它工具链或链接器，可显式传入 `CARGO=`、`RUSTC=`、`RUSTUP_BIN=` 或 `RUST_LINKER=` 覆盖。

产物路径：`bin/packages/aarch64_cortex-a53/base/luci-app-fm350-<版本>.apk`

若希望 **Rust 工具链独立交叉编译、SDK 只负责打包**（CI 发布即采用该路径），先自行构建 `fm350d`，再传入绝对路径：

```bash
# 使用 Rust 工具链 + sysroot 自带 rust-lld 静态链接（示例为 aarch64）
rustup target add aarch64-unknown-linux-musl
SYSROOT="$(rustc --print sysroot)"
HOST="$(rustc -vV | awk '/^host:/ {print $2}')"
CARGO_TARGET_AARCH64_UNKNOWN_LINUX_MUSL_LINKER="${SYSROOT}/lib/rustlib/${HOST}/bin/rust-lld" \
  cargo build --locked --release --target aarch64-unknown-linux-musl \
    --manifest-path rust/Cargo.toml

FM350_PREBUILT_BIN="$PWD/rust/target/aarch64-unknown-linux-musl/release/fm350d" \
  make package/luci-app-fm350/compile V=s
```

需要同时产出 ImmortalWrt SNAPSHOT（`apk`）与 24.10.3（`ipk`）双格式包时，直接运行发布脚本：

```bash
# 可选环境变量：FM350_APK_SIGNING_KEY（固定签名私钥）、FM350_CACHE_DIR（SDK/feeds 缓存）
./scripts/build-release.sh
```

产物输出到 `dist-release/`：两种格式安装包、`SHA256SUMS` 与 `openwrt-sdk-build.pem`。脚本会按 SDK `sha256sums` 校验并复用持久化 SDK/feeds 缓存，构建结束与退出 trap 自动清理签名私钥及源码副本。

### 架构映射参考

| OpenWrt ARCH | Rust Target Triple |
| :--- | :--- |
| `aarch64` | `aarch64-unknown-linux-musl` |
| `x86_64` | `x86_64-unknown-linux-musl` |
| `i386` | `i686-unknown-linux-musl` |
| `arm` | `armv7-unknown-linux-musleabihf` |
| `mipsel` | `mipsel-unknown-linux-musl` |
| `riscv64` | `riscv64gc-unknown-linux-musl` |

### CI 与发布流水线

- **Action 运行时**：全部使用 Node.js 24 版本（`checkout@v7`、`upload-artifact@v7`、`download-artifact@v8`、`cache/restore@v6`、`cache/save@v6`；Rust 使用 `actions-rust-lang/setup-rust-toolchain@v2`，内部 `Swatinem/rust-cache` 为 Node24）；`ci.yml` 静态门禁会拦截回退旧主版本的引用。
- **`ci.yml`**（推送 / PR / 手动）：静态门禁检查 LF 行尾、JSON 元数据、LuCI JS 语法（`vm.compileFunction`）、前端解析回归 `scripts/test_network.js`、随包脚本语法与 `100755` 可执行位、Makefile/CHANGELOG 版本一致性、IMEI 安全不变式；随后运行 `cargo fmt --check`、`clippy --all-targets -D warnings`、337 项 Rust 单元测试，并以 `aarch64-unknown-linux-musl` + sysroot `rust-lld` 做发布档交叉编译（OpenWrt SDK 不参与编译）。
- **`release.yml`**（`v*` tag 或 `workflow_dispatch`）：解析并校验版本与 CHANGELOG；以 Rust 工具链 + `rust-lld` 交叉编译 `fm350d` 一次，再由 ImmortalWrt SNAPSHOT 与 24.10.3 两个 SDK 分别打包 `apk` / `ipk`（`FM350_PREBUILT_BIN` 传入，SDK 只打包安装）。
- **SDK 持久缓存**：以两份 SDK `sha256sums` 对应 archive 行的联合哈希作为动态 key，通过 `actions/cache/restore@v6` / `save@v6` 缓存 `~/.cache/fm350/sdk`；命中时跳过下载解压与 feeds update/install，大幅减少重复编译耗时；保存缓存前硬性断言不含 `private-key.pem` / `key-build*`。
- **apk 固定签名密钥**：私钥存于 GitHub Actions Secret `FM350_APK_SIGNING_KEY`，公钥为仓库 `keys/fm350-package-signing.pem`；`build-release.sh` 在编译前把固定私钥注入 SDK，使其跳过自动密钥生成，从而所有版本用同一密钥签名。构建时会校验 Secret 私钥派生的公钥与仓库公钥逐字节一致，不一致即失败。设备只需导入一次 `openwrt-sdk-build.pem`，后续升级无需重复导入。
- **同 Release 内旧版本包自动清理**：发布前执行 `scripts/clean-release-assets.sh` 删除同 Release 内其它版本的 `.apk` / `.ipk`。`gh release upload --clobber` 只能覆盖**同名**文件，而包名带版本号，`PKG_RELEASE` 递增后旧包会与新包并存，下载时容易装到旧版本。清理只动本项目的包，`SHA256SUMS` 与 SDK 公钥保留。

## 部署验证与验收清单

安装与启动命令见[快速开始](#安装与启动)。部署后按以下清单验收：

- [ ] **菜单展示**：「网络 -> 移动网络 -> FM350-GL」，六个 Tab 切换流畅且无 404。
- [ ] **串口独占**：`ls -l /proc/$(pgrep -f 'fm350d daemon')/fd | grep ttyUSB` 确认句柄常驻；`fm350d ports` 中 `stats.other_pids` 为空。
- [ ] **仪表盘**：首屏 8 张卡片数据完整，综合评分形如 `63.1 / 100`。
- [ ] **温度与传感器**：基带实测温度正常，传感器明细展开全部有效读数通道（共 23 路，读数为 0 的按「未装配」跳过），无 `[object Object]` 或异常值。
- [ ] **拨号连通**：拨号后 IPv4 地址呈现，路由表生成有效默认路由（`gateway_mode=auto` 时优先经实测网关；回退模式为 `onlink` 设备路由），`ping -I <蜂窝 IP> 223.5.5.5` 连通正常。
- [ ] **NTP 与时间展示**：服务设置页「时间同步（NTP）」显示当前时间、时区来源、服务器、偏差、往返与最近同步；默认时区显示为北京时间，系统设置非 UTC 时区时显示为系统时区；手动同步能成功更新状态。
- [ ] **无模组快路径**：拔掉或断电模组后访问状态/设置页仍能快速返回，无模组待机标记存在，LuCI 与系统路由不被后端拖死。
- [ ] **移动端适配**：窄屏（≤767px）下设置、拨号、网络、AT、短信页面无横向溢出，按钮与输入框可正常触控。

<a id="pitfalls"></a>

## 深度踩坑与技术避坑指北

<details>
<summary><b>AT 响应异构与信号解析避坑（CESQ、CSQ、GTCCINFO）</b></summary>

1. **CSQ 盲区与 CESQ 索引换算**：
   - FM350-GL 的 `AT+CSQ` 固定返回 `99,99`（3GPP 定义为「不可用」），信号必须用 `AT+CESQ` 获取。
   - `+CESQ` 返回 `<rxlev>,<ber>,<rscp>,<ecno>,<rsrq>,<rsrp>,<ss_rsrq>,<ss_rsrp>,<ss_sinr>`，**返回值为 3GPP 阶梯索引**，按区间下界换算：
     - 5G NR：索引 7（SS-RSRP，-156 ~ -31 dBm，步长 1）、索引 6（SS-RSRQ，-43 ~ 20 dB，步长 0.5）、索引 8（SS-SINR，-23 ~ 40 dB，步长 0.5）。
     - LTE：索引 5（RSRP，-140 ~ -44 dBm）、索引 4（RSRQ，-19.5 ~ -3 dB）。
2. **`AT+GTCCINFO?` 无字段名文本**：
   - 实机返回如 `1,9,460,0,149002,C2840C002,504990,128,,,16,69,69,64` 的纯数字流，必须按位置定点解析，字段 0 为小区类型（`1` 服务小区，`2` 邻区）。
   - **末尾四位语义靠交叉验证确定，不能照抄手册**：背靠背采样（先 `AT+CESQ` 紧接 `AT+GTCCINFO?`）实测 `+CESQ: 99,99,255,255,255,255,65,70,77`（SINR 15.0 dB、RSRP -87 dBm、RSRQ -11.0 dB）对应服务小区行尾 `16,69,69,64`：
     - 倒数第 4 位 `16` 是**信噪比原值，单位就是 dB，不是索引**（对上 15.0 dB）；
     - 倒数第 3 位 `69` 是 RSRP 索引（对上 -87 dBm）；
     - 倒数第 2 位与第 3 位恒等（实机 8 行小区全部如此），是同一量的重复上报，**不是信噪比**（早期版本曾把它当信噪比索引，算出 11 dB，比真值低约 5 dB）；
     - 倒数第 1 位 `64` 是 RSRQ 索引（对上 -11.0 dB）。
   - 邻区行没有信噪比字段（对应位置是 `126` 这类哨兵），应如实显示「未测量」。
3. **`AT+GTACT` 频段编号有三套编码**：
   - LTE：`1..88` 直接是 `B1/B3/B5/B8`；
   - NR：同时存在 `5000+nXX`（`5041` -> n41）、`500+nXX`（`501` -> n1）、`100+nXX`（`141` -> n41）三套。`100+nXX` 的硬证据：实机 `101..171` 序列中 `106/109/110/111/115/116/121~124/127` 缺席，而 3GPP 恰好不存在 n6/n9/n10/n11/n15/n16/n21~n24/n27——按 LTE 解读会出现根本不存在的 `B101`。
   - 同一 5G 频段会在多套编码重复出现，界面**按频段名去重**后展示。
   - 服务小区的 `<band>` / `<bandwidth>` 也是编码（与 `AT+GTCCINFO?` 同一套拼接规则）：实机 NR 返回 `...,504990,128,5041,500,...`，`5041` 显示为 `n41`，带宽编码 `500` 按「值 / 5 = MHz」换算为 `100 MHz`（手册 p191）；LTE 下该字段是资源块（RB）数（`6` = 1.4 MHz …… `100` = 20 MHz）。后端按 `<rat>` 选表解码，编码落表外时保留原码并标注「编码未识别」。
4. **频段缺失与 ARFCN 动态反推**：服务小区 Band 字段可能为空，系统内置频率栅格反推算法——NR 按 3GPP TS 38.104 栅格公式反算频率再匹配 TS 38.101-1 频段表；LTE 按 TS 36.101 的 EARFCN 区间表判定；重叠区间（如 n38 与 n41）明确标注为 `n38/n41`，不随意假定。
</details>

<details>
<summary><b>温度传感器踩坑（AT+GTSENRDTEMP vs AT+GTTHERMAL）</b></summary>

- `AT+GTTHERMAL?` 返回的 `+GTTHERMAL: 1` 仅是**温控健康标志**（1 表示未降频限流），误当温度会使读数恒为 `1 ℃`。
- `AT+GTSENRDTEMP?` 查询形式不被模组支持，直接报 `+CME ERROR: phone failure`。
- **正确做法**：下发带参数的执行指令 `AT+GTSENRDTEMP=0`，模组逐行返回 23 路传感器原始千分位读数（单位 0.001 ℃，需除以 1000）。这 23 行是**通道总数，不等于有效读数数**：读数为 0 的通道未装配，解析器跳过（本机第 18 路为 0，活跃 22 路）。常用通道：`1` = soc_max，`10` = md_5g，`14` = ltepa_ntc，`15` = nrpa_ntc，`16` = rf_ntc。
</details>

<details>
<summary><b>拨号链路判据与 IPv6 伪地址陷阱</b></summary>

- **`AT+CGACT?` 是激活与否的权威判据，但要先看模组回不回明细行**（1.0.6 修正）：
  - 部分固件回裸 `OK`（无 `+CGACT:` 行）——此时它不可用，系统回落到地址类启发式判据（`AT+CGCONTRDP` 有返回 / `AT+CGPADDR` 取到有效非零 IP）。早期版本正是在这类固件上吃过亏：把它当唯一判据会误判未激活、重复下发引发 `+CME ERROR: 5847`。
  - 但只要模组**回了 `+CGACT:` 明细行**（实机 FM350-GL → `+CGACT: 0,1` / `+CGACT: 1,1`），就必须以它为唯一结论。详见下一节「残留地址陷阱」。
- **残留地址陷阱：`AT+CGCONTRDP` / `AT+CGPADDR` 在上下文未激活时仍返回上一次的值**（1.0.6 修复，最易误判的一条）：
  - 实机证据：对 cid 1 下发 `AT+CGACT=1,0` 后，`AT+CGCONTRDP=1` 的返回**一字未变**，`AT+CGPADDR=1` 仍回 `10.8.217.45`，而 `AT+CGACT?` 已明确不再列出该 cid。即二者是缓存，不是实时状态。
  - 后果：若把它们当激活判据，`dial()` 会在「已激活且已有地址」处短路返回，**永远不下发 `AT+CGACT=1,<cid>`**，接口一直写着上一轮会话的死地址（实机为 `10.8.238.51`，网络侧实际是 `10.8.217.45`）。
  - 症状极具误导性：`ip neigh` 能查到网关（模组做 ARP 代理，对任意 IP 都回自己的 MAC）、`ip route` 正确、`tx_packets` 正常增长，但源地址不被网络认可被全部丢弃 → `rx_packets` 冻结、v4/v6 全不通。很容易误判成「模组/驱动/USB 硬件故障」。
  - 现规则：二者只提供地址与 DNS，不决定 `active`；上下文未激活时其返回值一律不采信。
- **主机侧静态地址残值**：`network.fm350` 的骨架为 `proto=static`，上一次拨号成功写入的 `ipaddr/gateway/dns` 会被 netifd 开机照常应用，和 SIM/PDP 状态无关。自动拨号连续失败达到 `net_guard_rounds`（默认 3）后，守护会 `ifdown` 主/IPv6 接口并删除两栈会话地址、DNS 与插件生成路由段，提交 UCI 但保留 `proto/device/auto/metric` 骨架；随后自动重拨退避 300 s。`net_guard` 的第 2 级重拨连续失败达到同一门槛时也触发净化。状态/拨号页的会话 IP/DNS 直接取自模组 PDP 字段，并仅在 PDP 激活时展示；状态页不再把主机内核静态残值当作当前会话地址。
- **模组拒绝去激活**：`AT+CGACT=0,<cid>` 返回 `+CME ERROR: 54015`，且去激活失败后 `AT+CGPADDR` 仍保留原 IP，此为固件真实行为。
- **IPv6 以点分十进制上报**：`AT+CGPADDR` / `AT+CGCONTRDP` 中 IPv6 写成 16 个十进制数（每数一个字节，相邻两数大端合成一个 16 位组）。实机 `+CGCONTRDP: 1,,"cmiot5g","","","32.1.13.184.32.0.0.0.0.0.0.0.0.0.0.8",...` 解码即 `2001:db8:2000::8`。
  - 仅「拒绝 16 段串」不够：真实 IPv6 也走这一形态，一律拒绝会让 `pdp.ipv6` 恒为空；只认冒号形式还会在仅有 IPv6 可用时误判「未激活」触发重复拨号。后端统一经 `normalize_ipv6()` 解码为标准冒号写法再入库。
  - IPv4 提取按「严格 4 段十进制且非 `0.0.0.0`」判定，16 段串不会被误收。
- **IPv6 占位地址显式排除**：未分配时模组回 `0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.1`（即 `::1`），结构与真实地址完全一致，只判「是否 16 段」会把拨号失败误报为在线。后端排除全零与「仅最低字节为 1」两种占位。
  - 1.0.6 起该字段位升级为 **IPv6 的权威来源**：只要 `AT+CGPADDR` 带出了 v6 字段位，就以其为准——是占位即判定「网络未下发 IPv6」，**不再回落**到 `AT+CGCONTRDP` 里同样陈旧的 IPv6。实机 APN `cmiot5g` 在 `IPV4V6` 下就是这种情形：v6 位恒为 `::1`，而 `AT+CGCONTRDP` 仍残留 `2001:db8:2000::8`，照抄会配出一条永远不通的 v6 默认路由。只有当模组固件根本不返回 v6 字段位时，才用 `AT+CGCONTRDP` 兜底。
- **IPv6 取址方式由 `v6_mode` 决定（1.0.6 引入 `ra`，1.0.7 增加 `dhcpv6`；旧结论「RNDIS 不转发 RA」已推翻）**：
  - 旧版认为「FM350 的 RNDIS 通道不转发运营商 RA/DHCPv6」，**实机证明是错的** —— 模组一直在发 RA。当年 odhcp6c 拿不到地址另有原因，见下一条。
  - **真正的坑一：`accept_ra` 被 forwarding 关死**。蜂窝网卡进 WAN 区后 `net.ipv6.conf.<dev>.forwarding=1`，内核在默认 `accept_ra=1` 下会**直接丢弃**所有 RA。必须设为 `2`（即使转发也接收）。证据：手工 `sysctl -w net.ipv6.conf.eth2.accept_ra=2` 后立刻收到 `default via fe80::2 dev eth2 proto ra mtu 1432`，SLAAC 随即拿到 `2001:db8:35c:702::/64`。
  - **真正的坑二：静态方案的 onlink 路由会压掉 RA 路由**。旧实现写 `/128` + `default dev <dev> metric <m>`，metric 比 RA 下发的 `metric 1024` 更小，于是 v6 全量发出却零回包。`route_guard` 现改为「已有任何一条 v6 默认路由就不再补」。
  - **真正的坑三：静态地址本身是残留**（见上一条「残留地址陷阱」）—— `AT+CGCONTRDP` 在上下文去激活后仍返回上一轮的 IPv6。
  - RA 模式下插件把 `fm350v6` 切成 `proto=none`（netifd 只拉设备、不写地址），并每轮兜底打开 `accept_ra=2` / `accept_ra_defrtr=1` / `accept_ra_pinfo=1`（USB 复位后 sysctl 会回默认值）。RA 等 6 秒仍不来才回落到 `static`。
  - `v6_mode` 四选一：`dhcpv6`（交给 odhcp6c，**1.0.10-r2 起为新装默认**）/ `ra`（内核按 RA 配置，1.0.10-r1 及以前的默认）/ `static`（旧行为）/ `off`（不托管）。未识别取值在运行时按 `dhcpv6` 处理（1.0.11 起；旧行为为 `ra`），仅影响配置缺省与首装骨架形态。
  - **`dhcpv6`（1.0.7 新增）**：`fm350v6` 置为 `proto=dhcpv6` + `extendprefix=1`，由 netifd 拉起 odhcp6c 托管全部 v6 取址。odhcp6c 在**用户态**用原始套接字收发 RS/RA 与 DHCPv6，**不经过内核 `accept_ra`**，因此 `accept_ra=0` + `forwarding=1` 下同样能取到地址；`extendprefix=1` 还能把拿到的 `/64` 继续委派给 LAN（内网设备也就有了 IPv6）。这是主流第三方插件对 fibocom + mediatek 组合采用的同款方案，两者共存时行为一致、不会互相改写同一张网卡的 v6 策略。
  - `dhcpv6` / `ra` 模式下 `route_guard` 维护一条 metric `2048` 的兜底默认路由（odhcp6c 下发的路由 metric 为 `512`、RA 路由为 `1024`，均优先级更高），且**不删除**任何路由 —— netifd 的 ifdown/ifup 会冲掉 RA 路由，删掉会留下默认路由真空。FM350 只在收到 RS 时回一次 RA（Router Lifetime 65535 s，约 18.2 小时），过期后 netifd 删除默认路由但 SLAAC/前缀地址仍在；兜底路由因此优先采用现有默认路由的链路本地网关作为 `via`（纯 onlink 路由依赖模组做 NDP 代理，存在隐患），取不到网关时才退回 onlink。
  - `extendprefix` 作为**插件选项**自 1.0.3 起已废弃（后端不消费该字段）；但 `v6_mode=dhcpv6` 下插件会自动在 `fm350v6` **接口**上写入 `extendprefix=1`，二者不是同一回事。
  - LAN 侧如需 IPv6 前缀：`dhcpv6` 模式下由 `extendprefix=1` 自动委派；`ra` / `static` 模式下需另行规划（本插件遵循最小干预原则不代改 lan 配置）。
- **链路本地地址不等于「拿到了 IPv6」**：任何 UP 的网卡都自带 `fe80::`，计入状态会让前端长期显示有 IPv6 并造成在线假阳性，`status()` 按 `fe80::/10` 过滤；反之，排除链路本地、`::1` 占位与模组侧残留缓存后，接口一旦拿到有效全局 IPv6 地址，即可 100% 判定 RNDIS 数据面正常（见下文「FM350 模组体质问题」条目）。
- **IPv6 有效期必须看 `valid_lft`**：内核里过期的地址可能短暂出现在 `ip -o addr` 输出中，状态读取排除 `valid_lft 0sec`；`preferred_lft 0sec` 仅表示 deprecated，`valid_lft` 归零前仍可用。
- **模组侧与系统侧 IPv6 是两条路径**：
  - `v6_poll_interval` 控制「问模组」：定时读 `AT+CGPADDR=<cid>` / `AT+CGCONTRDP=<cid>` 得到最新 `pdp.ipv6`，模组侧变化时把地址静态应用到 `fm350v6` 并补路由。
  - `v6_refresh_interval` 控制「校验接口」：定时检查 `fm350v6` 是否持有模组侧地址，按需重新写入并 `ifup`，兜住 netifd 状态异常或地址被意外移除。
  - 即使关闭定时刷新（`v6_refresh_interval=0`），巡检发现系统侧无有效全局 IPv6 时仍按最小 60 秒节流尝试恢复。
</details>

<details>
<summary><b>网关与 ARP：为什么「有 IP 有 DNS 却一个包都发不出去」（1.0.5 起）</b></summary>

- **症状**：`fm350d status` 显示 PDP 已激活、IPv4/IPv6/DNS 齐全、`ip route` 也有一条 `default dev eth2 scope link`，
  但 `ping 223.5.5.5` 100% 丢包；`ip -s link show eth2` 里 `tx_packets` 停在个位数而 `tx_errors` 一路涨到几百，
  `rx_packets` 恒为 0，内核反复刷 `rndis_host ... eth2: NETDEV WATCHDOG: transmit queue 0 timed out`。
- **根因**：旧版本固定下发 `/32` + 无网关的 `onlink` 设备路由。该模型下主机对**每一个公网 IP**都要直接发 ARP 请求，
  完全依赖模组做 ARP 代理；部分运营商/固件下模组只对**自己的网关 IP** 应答 ARP，于是包根本出不去。
- **修复（1.0.5）**：新增 `gateway_mode`，默认 `auto`：
  1. 由 `AT+CGPADDR` 得到的 IPv4 推导同网段 `.1` 作为候选网关（仅对私有地址与 CGNAT 段推导，
     公网地址不推导——公网 `.1` 通常不是网关，写错反而堵死链路）；
  2. 掩码 `/24`，写 `gateway`，默认路由交给 netifd 按网关下发（同时清理历史遗留的 onlink route）；
  3. **实测该网关的 ARP 是否可解析**（`ip neigh` 是否拿到 MAC），不可达则整体回退到 `/32` + onlink 旧方案。
- **为什么用 ARP 而不是 ping 判断网关可达**：蜂窝网关普遍**不回应 ICMP**。实机复现为 `ping 10.8.217.1` 100% 丢包，
  而同链路 `ping 223.5.5.5` 正常（21 ms）——只要 ARP 能解析到网关 MAC（实机为 `00:00:88:ff:00:00`），三层转发就是好的。
- **手动干预**：个别运营商网关不是 `.1` 时，用 `uci set fm350.main.gateway_mode=static; uci set fm350.main.gateway=<网关>; uci commit` 指定；
  确定必须走直连时设 `gateway_mode=off`。实测成功的网关会回写到 `fm350.main.gateway`，便于 `uci show fm350` 直接查看。
- **stall 的两种形态与「彻底冻结」检测（1.0.14-r4 起）**：端点 stall 有挣扎期与冻结期两种形态。
  挣扎期即上文「tx_errors 涨而 tx_packets 不动」；冻结期是队列被内核 `netif_stop_queue` 永久停止后
  **两个计数器同时不再变化**（实测：tx=1 / rx=0 / tx_err 冻结在 787，30 秒零增量），数值上与「链路空闲」
  无法区分。1.0.14-r4 起 `data_guard` 巡检前先主动发一个探测包制造确定的发包尝试，再判定是否冻结；
  同时把「USB 驱动解绑重绑（`reset_usb_data_dev`）」加入自愈分级的第一级——`ip link down/up` 只动
  netdev 层，清不掉端点 halt，对该故障结构性无效。注意：PDP 每次重拨都会换 IP，
  **人工排障时严禁按记忆里的旧地址/旧网关下结论**，必须按当前地址动态推导。
</details>

<details>
<summary><b>多插件争抢同一块模组：互相打断导致数据端点 stall（1.0.5 起可观测）</b></summary>

- **症状**：配置逐项核对全对，模组注册正常、信号正常、PDP 有 IP，但链路时通时断直至彻底不通；
  `logread` 里能看到接口被反复 `down → disabled → enabled → setting up`。
- **根因**：设备上同时装了另一个 modem 管理插件（典型是它创建的 `network.<模组号>_<配置号>` 接口），它与本插件
  **共用同一个 AT 口（`/dev/ttyUSB1`）和同一个数据网卡（eth2）**，两边都周期性拨号、改写接口，
  互相打断，最终把 RNDIS 数据端点打到 stall。这类故障配置看着完全正常，极难定位。
- **1.0.5 的可观测性**：守护每轮巡检会扫描同一数据网卡上是否还存在**非本插件**的 uci 接口，
  一旦出现就在系统日志里点名告警（包含冲突接口名），提示只保留一个插件管理该模组。
  同一数据网卡上的多接口冲突无法靠本插件单方面解决——**部署上必须二选一**。
- **取舍建议**：本插件面向 FM350 单模组的深度管理（信号/锁频/短信/IMEI 安全体系）；
  若设备需要同时管多块不同制式的模组，应由另一个插件管理其它模组，双方在各自模组上互不重叠。
</details>

<details>
<summary><b>FM350 模组体质问题：有信号能收发短信，但 RNDIS 数据面 RX 0</b></summary>

- **典型症状**：模组注册与信号正常、AT 命令与短信收发均可用（**控制面完全正常**），
  但 RNDIS 网卡 `eth2` 数据不通：`cat /sys/class/net/eth2/statistics/rx_packets` 恒为 0，
  `tx_packets` 可能持续增长，`ping -I eth2 223.5.5.5` 全丢。
- **性质与边界**：控制面（USB ACM → AT/短信）与数据面（MD 域 RNDIS → 数据 PDN）是两条
  不同通路。部分 FM350 模组存在**个体体质与自身一致性问题**，数据 PDN 已激活却未能把
  模组内部的 RNDIS 数据通道绑上去，于是表现为「控制面正常、数据面 `RX 0`」。
  这**不是** LuCI 插件配置、APN、SIM 或主机侧 `rndis_host` 驱动故障——同一套配置
  换一块模组或重启一次模组往往就恢复正常，排障时不必反复改 UCI 或重装插件。
- **处理**：主机侧重建接口、重拨、解绑重绑 USB 端点都无法替模组内部完成绑定；
  出现这种情况**只能尝试重启模组**（`fm350d reboot` 或断电重启），让模组重新初始化、
  使内部 RNDIS 数据通道绑到数据 PDN。**该现象不限于某条固件线，带 atproxy 的固件
  同样会出现这种情况**：带 atproxy 的固件（如 F27 线及后续合并版本，见上文
  「atproxy 2.3.0 与 MD 域绑定状态机」）可由模组内部在 PDN 就绪时机主动绑定并保活、
  降低复现概率，但**无法修复模组自身体质与硬件个体问题**；F32 等未带 atproxy 的
  固件线同样可能触发。一旦出现 `RX 0`，重启模组仍是唯一可尝试的恢复手段。
- **判据提醒（含翻转观察法）**：主机侧下发 `AT+EMBIND` 只改标志位，`AT+EMBIND?`
  的**绝对值**不能单独作为绑定成功判据；但实机可用它做前后对比——先记下数据不通时
  `AT+EMBIND?` 的返回结果，重启模组后若该结果相对**翻转**，就说明 RNDIS 数据接口
  已通。最终仍以 `rx_packets` 是否增长与实际连通性为准。
- **正向确认（100% 正常判据）**：如果接口已经获取到**有效全局 IPv6 地址**
  （由 RA / DHCPv6 经真实数据面下发，排除 `fe80::/10` 链路本地地址、`::1` 占位地址
  以及 `AT+CGCONTRDP` / `AT+CGPADDR` 的残留缓存），就说明 RNDIS 数据通道已绑到数据 PDN、
  数据面 **100% 正常**，无需再按未绑定故障排查。

</details>

<details>
<summary><b>OpenWrt 新版 ucode 与前端环境兼容指南</b></summary>

- **缺少独立 JSON 模块**：目标固件的 `libucode` 不含独立 `json` 模块，`import * as json from 'json'` 会导致 rpcd 插件加载失败，JSON 解析全部交由浏览器端 JS。
- **全局内置函数变更**：ucode 运行环境移除全局 `String()`（用 `'' + v` 转换）与内置 `floor()`（显式 `import { floor } from 'math'`）。
- **ubus.js 404**：当前发行版不再内置 `/www/luci-static/resources/ubus.js`，统一改用 `'require rpc'` + `rpc.declare()` 绑定远程方法。
- **方法参数声明**：rpcd ucode 必须显式声明带参方法的 `args`（如 `args: { cmd: '' }`），否则被 ubus 以 `UBUS_STATUS_INVALID_ARGUMENT` 拒绝。
</details>

## 架构设计取舍与考量

| 维度 | 本插件选型 | 传统/常见做法 | 优势 |
| :--- | :--- | :--- | :--- |
| 前端体系 | LuCI JS (View/Form) + 独立 CSS | Lua 控制器 + 内联样式 | 契合 LuCI 现代演进方向，表单校验与主题渲染更规范 |
| 后端架构 | Rust 单二进制静态程序 | Python / 复杂 Shell 脚本链 | 启动微秒级、内存开销极低，杜绝运行时依赖缺失故障 |
| 串口策略 | 持久打开 + `flock` + 进程观测 | 随用随关 / 轮询临时打开 | 杜绝并发 AT 冲突与 USB 频繁握手抖动，独占状态可观测 |
| 配置生效 | 逐请求重读（2 秒热缓存） | 重启守护进程生效 | Web 端调整立即生效，无需重启断网 |
| AT 通信节拍 | 优先级队列 + 强制最小 30 ms 下发间隔 | 无限制全速串行下发 | 防止高频并发导致模组基带队列假死或丢指令 |
| 系统路由 | netifd + 网关/ARP 实测 + 动态巡检自愈 | 依赖 netifd 单次下发 | 解决 RNDIS 无网关或 `/32` 直连导致的数据面异常 |
| 时间源 | 独立 NTP v4 任务 + 设备时钟回退 | 只信模组/浏览器时间 | 时间可校准、失败可解释；展示默认北京时间且系统时区优先 |

---

<div align="center">

**LianXia233 · 开发与维护**

<sub>SPDX-License-Identifier: GPL-3.0-only ｜ Designed for OpenWrt / ImmortalWrt &amp; Fibocom FM350-GL</sub><br>

[GitHub](https://github.com/LianXia233) · [项目仓库](https://github.com/LianXia233/luci-app-fm350) · [提交 Issue](https://github.com/LianXia233/luci-app-fm350/issues) · [返回顶部](#top)

</div>
