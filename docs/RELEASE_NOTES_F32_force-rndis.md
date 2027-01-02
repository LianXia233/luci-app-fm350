# FM350-GL F32 embind11 → force-rndis 固件发布说明（MD 强绑定补丁 + Rust atproxy 3.0.1）

> 由 [LianXia233/luci-app-fm350](https://github.com/LianXia233/luci-app-fm350) 维护。基线是 Release
> [`firmware-29.24.02_F32_embind11`](https://github.com/LianXia233/luci-app-fm350/releases/tag/firmware-29.24.02_F32_embind11)
> 原先的 `RW-OTA_29.24.02_F32_embind11.zip`（官方 F32 RW-OTA + 仅替换 AP 侧 `root.squashfs`，atproxy 2.3.0）。
> 本次在该基线上**再替换两个条目**：`modem.img`（MD 域强绑定补丁）与 `root.squashfs`（Rust atproxy 3.0.1）。
> 原 embind11 包保留在同 Release 的 `…_orig.zip`，用于回退与对照。

> [!WARNING]
> **MD 补丁与 atproxy 3.0.1 均未经真机验证**（只到离线验签 / 模拟器 / qemu-aarch64 一级）。
> 请按 §6 的顺序分步刷（探针 → MD 补丁 → 叠加 AP 侧），刷前备份 IMEI / SN，只勾目标分区、不碰 NV。
> 原厂 `modem.img` 与原 embind11 包始终保留。

> [!NOTE]
> 本文只适用于 **29.24.02 F32（RW-OTA 基线，embind 线）**。F27 / F31 / F22 线的修改范围与镜像不同，请勿交叉套用校验值与刷机步骤。
> 源码：AP 侧守护在仓库 [`f32-atproxy/`](../f32-atproxy/README.md)。

## 0. 下载与校验（本 Release 附件）

| 文件 | 内容 | 大小 | SHA256 |
| --- | --- | --- | --- |
| `RW-OTA_29.24.02_F32_embind11_force-rndis_rust-atproxy.zip` | **默认包**：MD 补丁（CVE 路径）+ Rust atproxy 3.0.1 | 50,706,524 B | `c875ef29c7f2621c8297ecd0e8adea63526e0117dedac84cc8bc6906f0f5b979` |
| `RW-OTA_29.24.02_F32_embind11_force-rndis-plain_rust-atproxy.zip` | 同上，但 modem.img 为 **仅改摘要**版（`sbc_en = 0` 的机器） | 50,706,449 B | `e8219332b9c9c20c8014e6537991dc353e36597f3b19925c448168557311419d` |
| `RW-OTA_29.24.02_F32_embind11_force-rndis.zip` | 只替换 modem.img（MD 补丁，CVE 路径），root.squashfs 仍是原 embind11（atproxy 2.3.0） | 50,575,660 B | `f389a777e8cf9b9ebdad75fec8f01429d6deb2b5d3082328cb1296b26b01cbbe` |
| `RW-OTA_29.24.02_F32_embind11_orig.zip` | **原 embind11 包**（替换前的默认资产，逐字节相同），回退 / 对照用 | 50,699,213 B | `87d880e1ff27d471a690dfb5930aa643341b595987dd1278d881af82e331bf0b` |
| `modem_stock_legacy.img` | **探针**：md1rom / md1drdi 与原厂逐字节相同，只换签名方式 | 49,811,024 B | `6e97ebe4b94083a176ff0388e59e359174b474e58ec4bfda6db7cd4fd87d9e24` |
| `modem_force_rndis.img` | MD 补丁，CVE 路径（刷 `md1img` 分区） | 49,811,024 B | `7596da0387dfc490efd0c52e7b9db0bd8d47df48aa2c0f12da44065ff316dc7b` |
| `modem_force_rndis_plain.img` | MD 补丁，仅改摘要（刷 `md1img` 分区） | 49,809,952 B | `169d0665c035cdc56f89eaab7c99a5cc4ec5c98ede1e1d8fcd5f93b12c63c29e` |
| `root_rust-atproxy.squashfs` | 含 atproxy 3.0.1 的 rootfs（刷 `rootfs` 分区） | 20,275,200 B | `31d705691ec06bd1eef751504b7a0cfac72b459456db72c7b97cd86dee5d9906` |

三个整包都是官方 F32 RW-OTA 的 22 个条目（全部分区镜像 + `Scatter.xml` / `Scatter_demo.xml` + `download_agent/`），
布局、Scatter、DA 原样，与原 embind11 包相比只有表中所列条目不同，其余条目逐字节一致（见 §5）。

## 1. 改了什么

| 条目 | 变化 | 作用 |
| --- | --- | --- |
| `modem.img` | md1rom 偏移 `0x1b5e88` 处 **3 个字节**（`e0 22 90 bb` → `e0 02 01 00`），其余段逐字节相同；外层签名按 §3 重签 | 让 **所有**主机请求的 PDN 激活（含插件用的 `AT+CGACT=1,1`）都走原厂 D2RM 的自动绑定分支——拨号即绑定，不再依赖 atproxy 的轮询时机 |
| `root.squashfs` | 2367 个条目中只有 `usr/bin/atproxy`（10,688 → 317,072 B）与 `etc/init.d/atproxy`（仅注释头）不同 | atproxy 2.3.0 → Rust 3.0.1：只在回读成功且未绑时下发 bind，查询失败不再解绑→重绑（2.3.0 会拆掉 MD 刚建好的自动绑定）；其余行为与契约不变 |

**没有改的**：内核、LK、preloader、TEE、dsp、OEM/OP OTA 分区、`rndis_opt`、`fm350_fdleak_fix.so`、USB 组合、APN、NV；不新增 DHCP（MD 侧本就没有，M-RNDIS 是二层桥接）；不碰 IMEI。**不包含**早期报告里那条 `M-RNDIS`↔`M-CCMNI` 的 20 字节串交换补丁——它已被反编译证伪（见 §2.1），刷了会让 USB 口彻底不通。

## 2. MD 侧：强绑定补丁怎么来的

### 2.1 逆向过程

1. **容器解包**：`modem.img` 是 MD1IMG 容器（`part_hdr_t` 链，magic `0x58881688` / `0x58891689`，每段头 0x200 字节），共 6 段：
   `md1rom`（31,915,068 B，MD 主固件，nanoMIPS RTOS）、`cert1` / `cert2`（签名）、`md1drdi`（17,886,432 B，纯数据）、再一组 `cert1` / `cert2`。
2. **nanoMIPS 反汇编**：Ghidra 11.4.2 + NCC 的 nanoMIPS 处理器模块，自己补了 `ADDIUPC` / `BALC` / `BC` / `MOVE.BALC` 编码与 `POOL32b` 访存指令的线性扫描脚本，再逐函数反编译。
3. **顺着 AT 命令追**：`AT+EMBIND` 解析器（md1rom `0xbe1600`）→ 证实 `<rat>` 是**数字枚举**（`"M-CCMNI"`→1、`"M-RNDIS"`→2、`"M-MBIM"`→3、`"M-LHIF"`→5），不是串表索引——先前报告的串交换补丁因此作废。
4. **找到自动绑定的真正路径**：D2RM（多无线接入路由管理器）的 `d2rm_db_msg_send6()`（`0x1b5cd0`）按消息分派；激活结果 `ACT_DATA_CALL_CNF`（`0xAA95`）进 `0x1b5e7a`，先看门控 `CNF[0x3bc] != 0`：成立走 `notify`，不成立走 `bind`（`0x1b41aa` 登记动作，`0x1b3e88` 执行，`0x1b3c5a` 把绑定请求 `0xab11` 发给 D2AT）。
5. **L2P 由谁决定**：执行器经 `0x1c0362(type, 0xd)` 读全局 `0x94598d50`（USB 组合模式）得到 L2P 名，本机即 `M-RNDIS`（码 `0x100`），**与请求来源无关**。
6. **`CGACT` 与 `CGDATA` 的差别**：`AT+CGACT`（`0xb1c61c` → `0xb1df5a`，消息 `0xab50`）不带 L2P 字段；`AT+CGDATA="M-RNDIS",1`（构造器 `0xb1684e`，消息 `0xa9c2`）带 L2P 码。两者最终都进 D2RM 的 CNF 分支，差别只在 `CNF[0x3bc]` 这个门控。

结论：`CGACT` 拨号不绑定的**唯一**原因就是这个门控；把门控恒置 1，`CGACT` 就获得 `CGDATA` 的待遇。

### 2.2 补丁本身

```
md1rom 0x1b5e88 :  e0 22 90 bb  (SLTU s7, zero, s7)      →   e0 02 01 00  (ADDIU s7, zero, 1)
                   ↑ D2RM d2rm_db_msg_send6() 的 CNF 分支：s7 = (CNF[0x3bc] != 0)  改为恒 1
```

- 等长 4 字节，实际差异 3 字节（首字节新旧相同）；不改变任何指令对齐与跳转目标（该指令不是分支目标，绑定块内 `s7` 没有其他使用）。
- 指令编码用原厂代码里 200 处同字节序列经 Ghidra 解码独立复核，不是手算。
- 只改 **CNF**（主机请求的激活结果）分支；IND（网络侧指示）与 HO 分支不动，避免把 IMS 等 MD 内部 PDN 也绑到 RNDIS；断开时的 unbind 分支不动。

### 2.3 失败模式（事先想清楚的）

| 情形 | 表现 | 处置 |
| --- | --- | --- |
| **补丁无效（最安全）** | `CGACT` 的 CNF 若带 `CNF[0x1a0a] == 1`，仍走 notify；MD 日志里 `d2rm_db_msg_send6(): notify …` 没变成 `bind …` | atproxy 3.0.1 仍按原方式兜底补绑（15 s 内）；需要真机日志再定位 |
| **多绑** | 补丁对所有 ps 实例的 CNF 生效，MD 内部其它模块激活的 PDN 也可能被绑到 RNDIS | 本机为 datacard 形态、OpenWrt 不用 IMS，影响有限；刷后用 `AT+EMBIND?` 核对条目 |
| **签名链不放行** | Download OK 但 MD 不起 / 回下载模式（新版 seclib 已修复 CVE） | 刷探针镜像先行确认（§6）；失败则刷回原厂 `modem.img` |
| **MD 崩溃** | 消息形状与原厂 CGDATA 流程完全相同，参数来自同一 `pdn_entry` | 风险低；万一发生刷回原厂 |

## 3. 签名校验与 CVE-2023-20696：怎么过的、为什么能过

### 3.1 谁在校验、校验什么

MTK 启动链 BootROM → Preloader → DA → LK → Linux Kernel。与 `md1img` 相关的校验发生在 **LK 的 seclib**，
校验的是容器的**外层** cert 链。md1rom 内层的 SV5 GFH 签名块**没有任何代码引用**（LK 验证流程不含对
`md1rom+0x604` 的引用；内核 ccci `md1_check_hdr_info` 只校版本头与长度；MD 自身交叉引用为零），
所以对 md1rom 数据区做等长修改，唯一的门槛就是外层 cert 链。

每组镜像后面跟两个签名块：

| 块 | 内容 | 怎么验 |
| --- | --- | --- |
| `cert1`（1709 B） | 镜像公钥（OID `2.16.886.2454.1.2`） | 用固化在 LK 里的根公钥验 cert1 的签名 |
| `cert2`（969 B） | 两个摘要 + 用镜像私钥做的 RSA-PSS 签名 | 先用 cert1 里的公钥验 cert2 的签名（**真实性**），再从 cert2 里取出摘要与实际镜像哈希比对（**完整性**） |

两个摘要的算法：OID `…2454.2.1` = SHA-256(镜像数据 + `0x00` 填充到 16 字节对齐)；OID `…2454.2.4` = SHA-256(段头 0x200 字节)。
签名 RSA-PSS（SHA-256 / MGF1 / salt 0x20）。

### 3.2 逻辑缺陷在哪

验证分**两道**：第一道验签（cert2 的 RSA 签名），第二道取摘要（在 cert2 里按 OID 找到两个哈希值）。
旧版 seclib（旧 V5/V6 设备，`bypass_mode = 1`）在第二道里**不做真正的 ASN.1 结构解析，而是线性扫描、
"遇到任何对象都往里走"，找到第一个匹配的 OID 就采用**。于是"验签的对象"和"取摘要的对象"可以是两份不同的东西：

- 把**原始合法的 cert2**（字节不动）放在扫描路径上，第一道验签看到的就是它，签名当然有效；
- 在它**后面**塞一个攻击者控制的 `A0` 结构，里面按同样的 OID 放上**修改后镜像**的两个哈希；
- 线性扫描时第一道在原始 cert2 上通过，第二道却先撞上 `A0` 块里的 OID（它在原始 cert2 的 OID 之前），
  于是拿去比对的是修改后镜像的哈希——完整性检查形同虚设。

这就是 CVE-2023-20696（Meta Red Team 披露，MT6880 在受影响列表；同族修复 CVE-2025-20730）。新版 seclib 已改为严格结构化解析，表现为 Download OK 但 MD 不启动。

### 3.3 legacy wrapper 的字节级构造

`cert2` 的数据区被重排成四段（只重排，原始 DER 一个字节不改）：

```
cert2.data = [03 82 03 CA 00]                 BIT STRING 头：长度 0x3CA=970 = 1 字节 unused-bits(00) + 969
           ‖ [原始 cert2 DER, 969 B]          ← 第一道：旧 seclib"往里走"进 BIT STRING，找到原 0x30 SEQUENCE 并验签 → 通过
           ‖ [A0 58 { OID …2.4 ‖ BIT STRING(新段头哈希),  OID …2.1 ‖ BIT STRING(新镜像哈希) }]   88 B
                                               ← 第二道：线性扫描先撞上这里的 OID → 用修改后镜像的哈希比对 → 通过
           ‖ [原始 cert2 DER, 969 B]          ← 尾部保留原始证书，结构与长度关系不变
           = 2033 B，补齐到 2048 B
```

因为 cert2 变长（976 → 2048 B），MD1IMG 段头里的 cert2 长度与总长同步更新，镜像整体从 49,809,952 B 变为 49,811,024 B（+1072 B）。
两个新哈希按 §3.1 的定义计算：段头哈希覆盖的是**修改后的** md1rom 段头（内容不变则不变），镜像哈希覆盖**补丁后的** md1rom 数据。

### 3.4 两种机器、两种镜像

| UART 开机日志 | 含义 | 该刷哪个 |
| --- | --- | --- |
| `[SBC] sbc_en = 1` | 走签名校验，适用上面的 CVE 路径 | `modem_force_rndis.img`（默认包） |
| `[SBC] sbc_en = 0` | 不校验签名，只需让摘要一致 | `modem_force_rndis_plain.img`（只就地改写 cert2 摘要，无 wrapper；对它跑旧版模拟器显示 FAIL 属预期） |

刷之前先在 UART 日志里确认是哪种；不知道就先刷探针（§6）。

### 3.5 怎么证明构造是对的（离线）

| 手段 | 做法 | 结果 |
| --- | --- | --- |
| 结构化验签 | `verify`：结构化解析 cert2、验 RSA-PSS 签名、比对两枚哈希 | 原厂 / 探针 / CVE 路径镜像均 **PASS**（wrapper 内的原始证书签名有效，`A0` 块里的哈希与补丁后镜像一致） |
| 旧版放行逻辑模拟器 | `simverify`：复现 `bypass_mode = 1` 的"线性扫描 + 先撞先用"放行逻辑 | CVE 路径镜像 **PASS**；plain 镜像 FAIL（预期：它依赖"sbc_en = 0 不验签"而非扫描缺陷） |
| 与上游交叉验证 | 同一补丁用上游 `kasnria001/pwnage24mtk`（`sign_mtk_cert.py --legacy`）重签 | 输出与本地工具**逐字节一致**；上游 `verify_mtk_image.py --all` 对 md1rom / md1drdi 均 VALID |
| 负例 | 修改镜像后**不**重签 | `simverify` 拒绝，且不产出坏镜像 |
| 探针镜像 | `old == new` 的空补丁走一遍 pwnage：md1rom 一个字节不改，只换签名方式 | 两段数据与原厂逐字节相同；用于把"签名链是否放行"与"补丁是否正确"解耦 |
| 等长核对 | md1rom 与原厂逐字节比较 | 仅 `0x1b5e89–0x1b5e8b` 三字节不同 |

离线**不能**证明的：目标机器的 seclib 到底是旧版还是已修复版——这正是探针镜像存在的意义（§6.1 步 1）。

### 3.7 与 CVE-2025-20730 的关系

新版 seclib（只认 `0x30`）会拒绝 §3.3 的 wrapper：第一个 `0x30` 仍在原始证书里，扫描走进去用的就是原始哈希，与修改后镜像比对失败——表现为"刷得进、起不来"。完整机制、官方记录与经验见 [`CVE-2023-20696_and_CVE-2025-20730.md`](CVE-2023-20696_and_CVE-2025-20730.md)。

### 3.6 经验

1. **先枚举校验者，再决定打哪里。** 三个潜在校验者（LK / 内核 ccci / MD 自身）逐一排除后，才确定等长补丁只受外层 cert 链约束。跳过这一步会浪费时间去伪造内层 SV5 GFH 签名，而那块根本没人校验。
2. **"验签"与"取摘要"是两道独立的检查，逻辑缺陷就藏在两道检查对同一份数据的理解不一致。** 分析任何签名方案时，把这两道分开画出来，看它们各自"读的是哪几个字节"。
3. **离线模拟器 + 独立交叉验证，缺一不可。** 自己写的放行逻辑不能自证：必须有一个严格模式的验证器证明"新版 seclib 会拒绝"，再用上游独立实现对同一输入做逐字节比对。负例（改了不重签）必须被拒绝，否则模拟器就是假的。
4. **用探针把两类风险拆开。** 签名链是否放行（设备 / seclib 版本问题）与补丁是否正确（逆向问题）用两个镜像分开验证，任一步失败都能立刻定位到环节，而且探针失败时 MD 功能与原厂完全一致，不会留下"半残"状态。
5. **适用条件写清楚，不要假设所有机器一样。** `sbc_en` 两种情况各出一个镜像；新版 seclib 已修复，表现为"刷得进、起不来"，要有明确的回退路径。
6. **等长补丁、最小改动面。** 不改长度就不改对齐、不改跳转目标；只改 CNF 分支，不碰 IND / HO；编码用原厂代码里的同字节序列反推，不靠手算。
7. **先写失败模式，再刷机。** "最安全的失败"是补丁无效（兜底仍在），"最危险的失败"是多绑或崩溃；事先写清楚每种失败在日志里长什么样、怎么回退，真出事时才不慌。
8. **不要相信上一份报告的结论。** 20 字节串交换补丁看起来"有道理"，反编译一跑就证伪。任何补丁在刷入前都要有闭环到函数 / 地址的证据链。
9. **法律与边界。** 仅用于自己持有的设备研究与修复；上游工具明确禁止用于付费服务。CVE 已被厂商修复，本文的机制描述只用于可追溯与复现验证，不构成对任何第三方设备的使用建议。

## 4. AP 侧：Rust atproxy 3.0.1

### 4.1 为什么要重写

固件 embind11 里的 `usr/bin/atproxy`（2.3.0，clang 22.1.8）**源码没有随发布保存**，只能当黑盒。反编译（Ghidra，71 个函数）
还原出全部契约后，发现它有一个会拆台的问题：`AT+EMBIND?` 只要遇到 MIPC 瞬时错误（`lib_rc != 0`），就走
`EMBIND=0` → 500 ms → `EMBIND=1`。叠加 MD 补丁后这个问题更突出——D2RM 刚自动绑好的通道会被这一下拆掉再重绑。
仓库里 Rust 守护 `fm350d` 门禁干净，无需改动；`rndis_opt` 与 `fm350_fdleak_fix.so` 不在本次范围。

### 4.2 从反编译与实机记录还原的契约（3.0.1 全部保持）

| 项 | 契约 | 来源 |
| --- | --- | --- |
| MIPC 会话 | 守护 `mipc_init("pciot")` → ttyCMIPC12；CLI `mipc_init("fibo_framework_v2")` → ttyCMIPC13；rc≠0 → 守护 exit 1 | 反编译 + embind11 实机修复记录 |
| AT 调用 | `mipc_sys_at_sync(ps_id=0x10, struct{int at_ret; char at_res[]}, cmd)`，3 个参数，调用前清零 0x800 字节 | 反编译（`w0/x1/x2`） |
| 回包判定 | `lib_rc==0 && at_ret==0` 且响应含 `+EMBIND:` 即查询成功；`"M-RNDIS"` 后跳过 `空格/Tab/引号/逗号` 取到非零数字才算已绑 | 反编译 `FUN_01011b74` |
| 调度 | 开机 20 s 首检；已绑每 120 s；未绑 15→30→60→120 s 退避 | 反编译 |
| 状态文件 / URC / CLI | `/tmp/atproxy.state` 格式、`+GTEMBIND: rc=%d,cid=1,bound=%d,why=%s\r\n` → `/dev/ttyGS1`、`-V` / `status` / `once` 与退出码 | 反编译 |

红线：只下发 `AT+EMBIND`（`=1` / `=0` / `?`），不下发 CGDCONT / APN / 任何 IMEI 命令（二进制 `strings` 断言）。

### 4.3 行为修正

| 项 | 2.3.0 | 3.0.1 |
| --- | --- | --- |
| 查询失败时 | 解绑→重绑 | **不下发任何 AT**（`query-failed`），等下一周期 |
| 空绑定表 / F32 短响应 `+EMBIND: 0` | 前者当失败，后者靠兼容分支 | 都是合法的「未绑」，正常下发 bind |
| 回包解析 | `strstr("M-RNDIS")` + 非零数字 | 严格解析 `+EMBIND: <state>,"<L2P>",<cid>`，state==1 且 L2P/cid 匹配才算已绑；裸的非零状态码按查询失败处理、不发 AT |
| 时钟 | `time()` 墙钟 | `CLOCK_MONOTONIC`，500 ms 片段可中断睡眠 |
| 解绑→重绑兜底 | 每轮失败都做 | 连续 3 次下发 bind 仍未确认才做（`rebind`），冷却 600 s |

一个周期：回读 → 已绑则 `confirm`；未绑则 `bind` → 500 ms → 再回读；查询失败则什么都不发。
现场可调：`ATPROXY_FIRST` / `ATPROXY_KEEPALIVE` / `ATPROXY_RETRY` / `ATPROXY_CID` / `ATPROXY_STATE` / `ATPROXY_URC`；
`ATPROXY_DRY_RUN=1` 不碰 MIPC（主机上走完整条 bind 路径）。

### 4.4 链接方式：一个差点打进去的坑

最初按"静态 musl 二进制 + 运行时 `dlopen("libmipc_api.so")`"实现，主机测试全绿；核对 musl 源码才发现
**静态 musl 的 `dlopen` 只是 stub**（musl `src/ldso/dlopen.c`，恒返回 NULL，真正的加载器只编进 `libc.so`），
真机上会直接退出。改为与 2.3.0 相同的链接期依赖：

- 动态链接固件自带的 musl 1.1.24 `libc.so`（加载器 `/lib/ld-musl-aarch64.so.1`），链接期依赖 `libmipc_api.so` / `libmipc_msg.so`，不向 rootfs 引入任何新库。
- `mipc_init` / `mipc_deinit` 是 `libmipc_msg.so` 的裸 C 符号；`mipc_sys_at_sync` 在 `libmipc_api.so` 里是 C++ 修饰名 `_Z16mipc_sys_at_sync19mipc_sim_ps_id_enumP18mipc_sys_at_structPKc`，用 `#[link_name]` 绑定。
- rustc 侧要去掉 self-contained 的 `libc.a` 搜索路径（否则变成静态 1.2.5 libc + 动态 1.1.24 libc.so 双 libc 混居），库目录要用早期的 `-L native=` 传入，crt 对象按完整路径显式给出。细节见 `f32-atproxy/build.sh`。
- 产物：ELF EXEC（同 2.3.0），NEEDED `libmipc_api.so / libmipc_msg.so / libgcc_s.so.1 / libc.so`，RUNPATH `/usr/lib`，BIND_NOW，316,944 B，SHA256 `25a6458b623b1d9dceaf463e3170f81ad47db39e60ba5116460de9ee620203b9`。
- 核对方法：把产物的未定义动态符号与固件库导出（含 `@GCC_*` 版本）做差集，**强引用必须全部满足**；`gettid`、`__cxa_thread_atexit_impl` 在 musl 1.1.24 里没有，但 std 对二者是弱引用。

### 4.5 3.0.1 修的是什么

3.0.0 的解析器只认 `+EMBIND: <state>,"<L2P>",<cid>`，而 embind11 的实机记录写明 **F32 未绑定时回的是短响应 `+EMBIND: 0`**。
3.0.0 会把它判成"回包畸形 → 查询失败 → 不下发任何 AT"，守护在真机上**永远不会 bind**。3.0.1 按反编译出来的
2.3.0 判定逻辑重写这一处：短响应 `0` 视为未绑，正常走 bind；并补了 3 个单元测试钉住（host 21 项 / x86_64 musl 25 项）。

### 4.6 验证

| 层 | 结果 |
| --- | --- |
| 门禁 | `cargo fmt --check`；`cargo clippy --locked --all-targets -- -D warnings`（host / x86_64 musl / aarch64 musl）通过 |
| 单测 | host 21/21，x86_64 musl（WSL）25/25 |
| x86_64 musl 冒烟 | `-V` rc 0；未知参数 rc 2；无 MIPC 时 `status` → `source=none` rc 1、`once` rc 1；dry-run `status` rc 1 / `once` rc 0；守护 dry-run 收 SIGTERM 干净退出 |
| qemu-aarch64（sysroot = 固件 rootfs） | `-V` → `atproxy 3.0.1`（即全部 NEEDED 可解析、BIND_NOW 重定位通过）；dry-run `+EMBIND: 0` → bind → confirm 全链路；真实 MIPC 路径卡在 `mipc_init` 轮询 `/sys/kernel/ccci/boot`（库行为，与 2.3.0 同） |
| 真机 | **未验证**（§6.4） |

## 5. 打包与校验怎么做的

**rootfs**：`unsquashfs` 提取原 embind11 的 `root.squashfs`（保留权限 / 软链 / `dev/console`），只覆盖 `usr/bin/atproxy`（0755 root:root）
与 `etc/init.d/atproxy`（只改注释头，脚本逻辑不变），再按出厂参数重打包：
`mksquashfs rootfs root.squashfs -noappend -comp xz -b 262144 -no-xattrs -all-root -no-exports -no-progress`。
校验：`unsquashfs -s` 超级块各项与原镜像一致（2367 条目、38 fragments、1 个 id）；`unsquashfs -lls` 逐行比对只有这两个条目不同；
回解内容与源树逐字节相同。新镜像 20,275,200 B（`rootfs` 分区 0x2000000 = 33,554,432 B，余量约 12 MiB）。

**modem.img**：等长补丁 + §3 的重签，由本地工具（纯标准库 Python）完成，与上游工具对同一补丁输出逐字节一致；只接受**原始**镜像作为输入
（要求原 cert2 的 PSS 签名完好），补丁过一次的镜像再进入会被拒绝，避免"套娃"重签。

**整包**：以原 embind11 包为基础，原地替换 `modem.img` / `root.squashfs` 条目，保留其它条目的顺序、时间戳、属性、压缩方式；
逐条目比对：22 个条目中 20 个的元数据与 CRC 完全相同，2 个替换条目的内容与本地文件哈希一致，`zipfile.testzip()` 通过。

## 6. 刷写、验证与回退

前置：记录原始 IMEI / SN（`AT+EGMR?`、`AT+CGSN`）与 NV 备份；用与发布包**同一套** `download_agent/`（`DA_BR.bin` + `auth_sv5.auth` + `flash.xml`）；
模式选 **Firmware Upgrade** 或 **Download Only**，只勾目标分区，**绝不勾任何 NV / 保护分区**；红线：全程不触碰 IMEI、不从任何补丁注入 APN / CGDCONT。

### 6.1 推荐顺序（分步，出问题能分清是哪一侧）

| 步 | 刷什么 | 勾选分区 | 判定 |
| --- | --- | --- | --- |
| 0 | 记录基线 | — | UART 开机日志找 `[SBC] sbc_en`；`AT+EMBIND?`、`eth2` 的 `rx_packets` 基线 |
| 1 | 探针 `modem_stock_legacy.img` | `md1img` | MD 起来、AT 正常 → CVE 路径放行；MD 不起 / 回下载模式 → seclib 已修复，放弃 MD 补丁路线，刷回原厂 `modem.img` |
| 2 | MD 补丁 `modem_force_rndis.img`（`sbc_en = 0` 用 `_plain`）或整包 `…_force-rndis.zip` | `md1img`（整包另含 rootfs） | 用 `AT+CGACT=1,1` 拨号（**不发** EMBIND）：MD 日志应出现 `d2rm_db_msg_send6(): bind MSG_ID_D2PM_D2RM_ACT_DATA_CALL_CNF`；`AT+EMBIND?` 自动出现 `+EMBIND: 1,"M-RNDIS",1`；`rx_packets` 增长 |
| 3 | 叠加 AP 侧 `root_rust-atproxy.squashfs` 或整包 `…_rust-atproxy.zip` | `rootfs`（整包另含 md1img） | 见 6.4 |

### 6.2 回退

- 只退 AP 侧：`rootfs` 分区刷回原 embind11 包里的 `root.squashfs`（或整包刷 `…_orig.zip`）。
- 只退 MD 侧：`md1img` 分区刷回**原厂** `modem.img`（`…_orig.zip` 内的 `modem.img` 即是，与官方 F32 RW-OTA 逐字节相同）。
- 整体回退：整包刷 `RW-OTA_29.24.02_F32_embind11_orig.zip`。
- 任何一步 MD 不起：先刷回原厂 `modem.img` 确认设备恢复，再判断是签名链还是补丁本身的问题。

### 6.3 MD 侧真机判定清单

| # | 步骤 | 观察 / 判定 |
| --- | --- | --- |
| T1 | 零补丁对照：`AT+CGDATA="M-RNDIS",1` 拨号 | `AT+EMBIND?` 是否自动出现 cid 1 → M-RNDIS；MD 日志 `[D2AT] %d if_id` 打印的数值（预期 0x100=256） |
| T2 | 零补丁对照：`AT+CGACT=1,1` 拨号 | 预期 EMBIND 为空、`rx_packets` 不增长；两组对照即直接证明 §2.1 的结论 |
| T4 | 刷补丁后 `AT+CGACT=1,1` 拨号（不发 EMBIND） | 日志 `bind MSG_ID_D2PM_D2RM_ACT_DATA_CALL_CNF`（原厂 CGACT 下是 `notify …`）；`AT+EMBIND?` 自动出现 cid 1；`rx_packets` 增长；`AT+CGACT?` 仍正常返回。若仍是 notify：`CNF[0x1a0a]==1`，需真机日志再定位 |
| T5 | 回归：反复拨号 / 断开（`AT+CGACT=0,1`）、重启、飞行模式 | 断开后 `AT+EMBIND?` 应清空（unbind 分支未改）；无 MD 重启 / assert；多次激活后仍能绑 |

### 6.4 AP 侧真机判定清单

```sh
atproxy -V                                   # atproxy 3.0.1
logread -e atproxy                           # started: client=pciot ps_id=0x10 cid=1 first=20s keepalive=120s retry=15s
atproxy status                               # bound=1, cid=1, source=live, why=live, version=3.0.1（rc 0）；未绑时 bound=0 rc 1
cat /tmp/atproxy.state                       # last_why=keepalive / last_action=confirm
atproxy once                                 # 已绑时只 confirm（rc 0）
/etc/init.d/atproxy restart; ps | grep atproxy   # 只 1 个进程，无 respawn 风暴
```

与 MD 补丁联动时，atproxy 应只出现 `confirm only`，不再有 2.3.0 那种查询失败后的 `unbind`。
若守护反复退出：看是否 `mipc_init(pciot) failed`（ttyCMIPC12 被占 / MD 未起）；`mipc_init` 会阻塞轮询 `/sys/kernel/ccci/boot` 直到 MD 启动完成，属库行为。

## 7. 已知风险与未验证项

- **全部未经真机验证**：签名链是否放行（先刷探针）、`CNF[0x1a0a]` 是否为 1、atproxy 3.0.1 的真实 MIPC 路径。
- 新版 seclib 已修复 CVE-2023-20696：这类机器上 CVE 路径镜像会"刷得进、起不来"，只能走 §2.3 的回退；`sbc_en = 0` 的机器用 plain 版。
- 补丁对所有 ps 实例的 CNF 生效，理论上可能多绑；datacard 形态 + OpenWrt 不用 IMS，影响有限。
- D2AT 对 `0xab11` 的处理函数是运行时重定位注册的，静态没拿到；它在 CGDATA 场景是通的，CGACT 场景节点状态不同，预期可绑但未验证。
- URC 写 `/dev/ttyGS1`，主机侧能否收到取决于 USB 组合模式（与 F22 线相同的已知问题）；`atproxy status` 与状态文件不受影响。

## 8. 经验总结（跨 MD / AP 两侧）

1. **改固件前先把"数据面到底卡在哪一层"追到底。** 这次从 AT 解析器一路追到 D2RM 的门控，最终补丁只有 3 字节；如果停在"绑定表为空就补发 EMBIND"这一层，就只会有 atproxy 这条事后的兜底路径。
2. **兜底逻辑不能有破坏性副作用。** 2.3.0 的"查询失败也解绑重绑"在原厂固件上只是抖动，叠加 MD 自动绑定后就是拆台。任何"确保状态"的守护，失败路径都必须是**只读**的。
3. **实机记录是逆向的最佳交叉验证。** `+EMBIND: 0` 短响应只在 embind11 的实机记录里出现，反编译只能看出"兼容分支"，看不出真实回包；纯靠反编译写出的 3.0.0 差一个版本就会在真机上失效。
4. **主机全绿不等于真机能跑。** 静态 musl 的 `dlopen` stub 在主机上只表现为一句 "mipc_init failed"，和"设备没插"无法区分。跨平台产物一定要用目标平台的真实库（qemu + 固件 rootfs 作 sysroot）跑一次，并核对 NEEDED / 未定义符号。
5. **每个包都能逐条目对账。** 替换式打包 + 逐条目 CRC 比对 + `SHA256SUMS`，让"到底改了什么"可被任何人独立复核；原包永远保留，回退永远有路。
6. **先出探针，再出补丁；先想失败，再刷机。** 这两条在 §3.6 已展开，适用于所有不可逆或半不可逆的操作。

## 9. 文件与来源

| 项 | 位置 |
| --- | --- |
| AP 侧守护源码 / 构建 / 注入 | 仓库 `f32-atproxy/`（`src/` 9 个模块、`build.sh`、`files/atproxy.init`、`README.md`） |
| 2.3.0 反编译依据 | Ghidra 反编译 71 个函数（本轮工作产物，未入库） |
| MD 容器工具 / nanoMIPS 交叉引用脚本 / zip 原地替换工具 | 本轮工作产物（纯标准库 Python，未入库） |
| 上游 CVE 复现 | `kasnria001/pwnage24mtk`（`sign_mtk_cert.py --legacy`、`verify_mtk_image.py`），仅用于交叉验证 |
| 原厂镜像 | Release [`firmware-29.24.02_F32_official`](https://github.com/LianXia233/luci-app-fm350/releases/tag/firmware-29.24.02_F32_official) 的 `RW-OTA_29.24.02_F32`；embind11 的 `modem.img` 与之逐字节相同 |
| 原 embind11 说明 | 本 Release 正文下半部分（已保留） |
