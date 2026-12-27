## 1.2.0-r57 (2026-12-27)

- 微调桌面端（≥1200px）状态页 IPv6 地址主值字号至 `0.92rem`，使 38 位 IPv6 地址连同行首圆点与行尾复制图标在 PC 三列卡片内完整排在同一行，不再把复制图标单独挤到下一行；窄屏仍按冒号 `<wbr>` 自然折行。

## 1.2.0-r56 (2026-12-27)

- PC 端 6 个菜单页签栏已全部对齐 `#maincontent` 内容列左右边界并使用紧凑胶囊（r54 起生效，本轮全量实测复核）。
- 修复状态页「IPv6 地址」主值因 flex 折行把紫色圆点与复制图标挤成上下独立行的问题：改为行内流布局，圆点紧贴地址开头、复制图标跟在地址末尾；IPv6 仅在冒号处换行。
- 修复「拨号与 APN → 链路操作」两个按钮被通用表单两列栅格拆散（按钮—相邻标签—远距按钮）的问题：改为标签在上、自然宽度按钮并排（156px+ 自适应内容），移动端两列等宽铺满。
- 清理「网络与锁频」「AT 终端」两个非表单页底部多余的 LuCI 默认 `Save & Apply / Save / Reset` 栏（置空基类默认 `handleSave*` 回调）；「拨号与 APN」「服务设置」作为真实 `form.Map` 保留有效保存页脚，「短信」原有隐藏逻辑不变。
- 优化服务设置等页默认单行折叠的段落说明条：改用柔和右侧渐隐遮罩，并把原先易被误解为信息图标的圆形 `ⓘ` 按钮改为带文字的「详情 / 收起」+ 旋转箭头胶囊，垂直居中对齐文本行。

## 1.2.0-r55 (2026-12-27)

- 清理只读状态页底部多余的「Reset / Save / Save & Apply」操作栏：在 `view.extend` 显式置空 LuCI 基类默认的 `handleSave`/`handleSaveApply`/`handleReset` 回调并加 CSS 兜底，仅作用于 `/status` 只读页，不影响拨号与设置页的保存按钮。
- 统一「网络概览」「连接与接口」14 张卡片的三层骨架节奏：主值区固定最小高度并垂直居中、副标区固定最小高度并底部对齐，副标内所有胶囊/状态徽章/固件框统一高度与字号，消除部分卡片无副标导致的大片底部空档及信号柱 SVG 撑高错位。
- 「IPv4 地址」「IPv6 地址」改用与卡片层级匹配的醒目等宽主值文本（带色点与一键复制、IPv6 冒号处可断行但复制原地址），DNS 卡芯片字号适度放大。
- 「模组型号」厂商名与固件号改为同一行内紧凑排列；运营商注册状态徽章去掉内部状态码尾巴（如 `已注册（归属网络）(1)` 显示为 `已注册（归属网络）`，完整原文保留在悬停提示）。
- 「温度传感器矩阵」桌面网格固定为 6 列（≥1200px）/4 列（820–1199px），避免 23 路传感器按 auto-fill 排出末行单张孤儿卡；峰值标签缩为紧凑小徽章、传感器名称单行省略号 + 悬停全称，所有卡片统一最小高度；底部温度条改为直观的 0~100℃ 比例刻度，拉开 16℃ 与 39℃ 的视觉差距；移动端奇数末张自动通栏。
- 「信号细节」由 24 行单列长表改为 PC 端左右双栏（左列信号质量参数、右列网络与小区参数），1024px 以下自动收为单栏，并统一表内纯文本值字号字重。

## 1.2.0-r54 (2026-12-27)

- 修复 Vantage 主题顶部 FM350 页签栏（状态 / 拨号与 APN / 网络与锁频 / 短信 / AT 终端 / 服务设置）与页面内容错位：主题将 `nav#vt-tabs` 放在主内容容器外侧通铺，导致页签栏左边缘比下方卡片左移两百多像素、右边缘又短一截；现由 `tabmenu.js` 按 `#maincontent` 实际内容盒实时同步页签栏左边界与宽度，桌面居中列与移动端内边距均与卡片左右严格对齐，并在窗口缩放时自动重算。
- 页签由 6 等分拉伸大按钮改为紧凑自适应胶囊组（宽度贴合文字、统一 40px 高、6px 间距、左对齐排列），消除超大蓝色色块与页签间巨大空隙；移动端保留横向平滑滑动页签并同样对齐内容边距。

## 1.2.0-r53 (2026-12-27)

- 修复 OpenWrt 全源码构建（固件 CI 内 `make world`）时 Rust 后端编译报 `error[E0463]: can't find crate for std/core` 的问题：OpenWrt 会把 `staging_dir/host/bin` 放在 `PATH` 最前，原 Makefile 的 `CARGO?=cargo` 实际命中 OpenWrt 自编译的 host `cargo`/`rustc`（只含宿主目标标准库，不含 `aarch64-unknown-linux-musl`），导致外部 CI 步骤里 `rustup target add` 安装的标准库完全用不上。现默认通过 `rustup which cargo` / `rustup which rustc` 定位工具链真实二进制绝对路径（仍支持外部 `CARGO=`/`RUSTC=` 覆盖），缺失目标标准库时自动执行 `rustup target add`。
- 源码内 Rust 链接默认改用该工具链 sysroot 自带的 `rust-lld`（找不到时回退 `$(TARGET_CROSS)gcc`），与 `scripts/build-release.sh` 的静态链接路径一致，不再依赖 PATH 中的交叉 gcc 或 `rust/.cargo/config.toml` 里的链接器名；新增 `RUST_LINKER=` 覆盖入口。
- `Build/Compile` 增加 `set -e`：cargo 编译失败立即中止并返回非零，不再继续执行 strip 分支直到最后才报产物缺失；移除多余的 `TARGET_STRIP` 手工 strip 分支（`Cargo.toml` 已配置 `strip = true`，链接参数含 `-s`）。

## 1.2.0-r52 (2026-12-27)

- 修复「识别信息」值列视觉左边缘未对齐：原等宽复制组件带 8px 横向内边距，导致 IMEI/IMSI/ICCID/短信中心的数字比 USB 模式文字和序列号 `-` 向右缩进了约 9px；去掉表格内 `.fm-mono-copy` 的横向内边距与透明边框占位，悬停/复制反馈改用不改变布局的 `box-shadow` 光圈。
- 「SIM 卡槽」首段卡槽名称改为与「USB 模式」相同的引导文字样式（`.fm-val-lead`）放在最左侧，`SUB1`、`4G` 作为次级胶囊排在其后；所有行主文字起点严格落在同一条竖直线上，并强制值列 `text-align: left` / `justify-content: flex-start`。

## 1.2.0-r51 (2026-12-27)

- 修正「识别信息」序列号重复 IMEI 的问题：FM350 上 `AT+CGSN`/`AT+GSN` 返回的就是 IMEI，且 USB 描述符 `serial` 为空，原代码又用 IMEI 兜底 `serial` 造成两行完全相同。现后端仅在拿到非空且不等于 IMEI 的独立串号时返回 `serial`，否则留空由前端显示统一的弱化 `-`；若固件上报独立 SN 则同样支持一键复制。
- 修复「短信中心」丢失国际号码前缀：按 `AT+CSCA?` 的 TON/NPI 类型位处理，类型为 `145`（国际号码）而号码未带 `+` 时规范补为 `+86...`（`129` 国内类型不补），并补全 Rust 单元测试。
- 「USB 模式」由裸数字 `41`/`40` 改为可读模式名称 + 等宽模式码标签（对齐服务设置页术语：`标准模式` / `诊断模式（含底层日志）`），悬停提示完整接口组合；后端 `usb_mode` 字段保持原始数值字符串不变，兼容服务设置页下拉框。
- 统一「识别信息」「网络接口」明细表值样式：IMEI/序列号/IMSI/ICCID/短信中心统一为等宽可复制组件；`SIM 卡槽` 拆为卡槽、SUB、制式三个同尺寸小标签；IPv4/IPv6/物理网卡接口名统一使用等宽标签；所有空值单元格统一为弱化 `-`。

## 1.2.0-r50 (2026-12-27)

- 精简「状态」页副标与明细行的提示性文案（实际生效于 r50）：移除「点击地址即可复制」「点击复制完整 IPv6」「未配置 APN」等操作提示，以及 RSRQ/SINR 卡片底部的「优 ≥ …」阈值口诀、信号等级与综合信号行内的阈值/权重注释、综合信号卡底部加权说明。
- 卡片副标仅在存在真实数据（网关/掩码、频段/带宽、ARFCN/CID 等）或状态徽章时显示；阈值与权重参考值统一收进底部可折叠的「数据说明与口径」。保留 IP/DNS 芯片悬停复制提示与点击复制交互。

## 1.2.0-r48 (2026-12-27)

- 精简「状态」页副标与明细行的提示性文案：移除「点击地址即可复制」「点击复制完整 IPv6」「未配置 APN」等操作提示，以及 RSRQ/SINR 卡片底部的「优 ≥ …」阈值口诀、信号等级与综合信号行内的阈值/权重注释、综合信号卡底部加权说明。
- 卡片副标仅在存在真实数据（网关/掩码、频段/带宽、ARFCN/CID 等）或状态徽章时显示；阈值与权重参考值统一收进底部可折叠的「数据说明与口径」。保留 IP/DNS 芯片悬停复制提示与点击复制交互。

## 1.2.0-r47 (2026-12-27)

- 重做「状态」页全页数值与列表排版：DNS 服务器、IPv4/IPv6 地址、PDP DNS 与接口路由不再以一整段大字号粗体逗号文本堆叠，改为独立的等宽地址芯片（蓝点区分 IPv4、紫点区分 IPv6、状态绿点与复制图标）。
- 地址与标识支持一键复制：`navigator.clipboard` 与普通 HTTP 环境的 `execCommand` 降级均支持，复制成功芯片原地变绿显示对勾；IMEI/IMSI/ICCID 提供紧凑等宽复制组件。
- 数值与单位分级（信号评分、RSRP/RSRQ/SINR、模组温度大号数值配小号弱化单位）；卡片副标改为不拆数字的迷你指标胶囊（带宽、ARFCN、TAC、CID、RSSI、网关、掩码）；固件版本与串口号在 `.` 边界 `<wbr>` 换行，避免末位孤字。
- 「连接与接口」调整为 IPv4 与 IPv6 独立地址卡共 6 张卡（宽屏 3×2、窄屏 2×3、超窄单列），完整 IPv6 在 PC 单行显示；信号细节、识别信息、网络接口三张明细表的状态项改用带圆点状态徽章，路由逐条独立成行，载波聚合过滤纯 AT 响应头。
- 样式同步支持深浅色主题变量，卡片标题保留 `IPv4`/`IPv6` 标准大小写；LuCI 静态资源版本缓存戳同步升至 `1.2.0-r47`。

## 1.2.0-r46 (2026-12-27)

- 新增独立的 `CgcontrdpIpv6Decoder`：按 3GPP `AT+CGCONTRDP` / `AT+CGPADDR` 的 16 字节大端点分十进制编码规则，直接用标准库 `std::net::Ipv6Addr` 解码并按 RFC 5952 压缩输出，严格校验段数（必须 16）与每段字节范围（0–255 纯数字，拒绝负号、`+` 号、空段），替代原手写十六进制分组逻辑。
- 修复双栈 DNS 丢失：`AT+GTDNS` 返回 IPv4 DNS 后，原实现不再采用 `AT+CGCONTRDP` 的 DNS 列表，导致解码出的 IPv6 DNS（`36.14...` 16 字节编码 → 标准 IPv6 地址）被丢弃；现改为 `GTDNS` 与 `CGCONTRDP`（仅取主/次 DNS 槽位，排除 P-CSCF）合并去重，IPv4 与 IPv6 DNS 均保留。
- `pdp.ipv6` 继续保持模组侧完整 PDP 地址语义：解码后仅含 64 位接口标识（前 64 位全 0 的 `::18f4:...` 片段）、`::`、`::1` 与链路本地地址仍不作为全球 IPv6 返回；界面 IPv6 展示沿用 r45 的接口侧有效 IPv6 优先策略。

## 1.2.0-r45 (2026-12-27)

- 修复**接口已有全球 IPv6 但插件界面显示「IPv6 未分配 / 无 IPv6」**：FM350 `29.24` 等固件的双栈 IPv6 默认交给主机侧 `odhcp6c`（`v6_mode=dhcpv6`）在 `fm350v6` 子接口通过 RA/DHCPv6 协商，而 AT `CGPADDR`/`CGCONTRDP` 的 IPv6 地址槽只回 `0.0.0.0` 占位串或空值；旧版状态页与拨号页只读取模组 AT 侧的 `pdp.ipv6` 字段。
  - 后端 `pdp.ipv6` 语义**保持不变**（仍代表模组 AT 侧 IPv6，避免干扰 `V6Watch`/`needs_refresh` 的模组侧与接口侧对比同步逻辑）。
  - 在 `api.js` 新增共享展示辅助 `api.effectiveIpv6(pdp, net)`：优先采用接口实际生效的非链路本地 IPv6（`net.ipv6`，后端已过滤 `fe80::/10` 与过期地址，前端二次防御 `::`/`::1`/`fe80-febf`），接口未持有再回退 AT 侧 `pdp.ipv6`。
  - 状态页 IPv4 卡片副标题与网络接口明细（改显「接口 IPv6 地址」，并单列「模组 AT 侧 IPv6」注明 AT 未回报原因及默认路由/链路就绪判据）与拨号页 Hero IPv6 胶囊、「已分配 IP 地址」均统一采用该有效 IPv6。
  - `test_network.js` 新增 5 项 `effectiveIpv6` 断言；全量缓存戳升至 `1.2.0-r45`。

## 1.2.0-r44 (2026-12-27)

- 新增**数据 CID 自动识别**（UCI `cid` 支持 `'auto'`，默认配置改为 `'auto'`，原数字 `1-16` 手动指定完全保留）：
  - 后端 `modem/cid.rs`（纯 Rust，运行于现有 Tokio 阻塞池/拨号事务中，不新增线程模型）：以 `AT+CGCONTRDP`（无参）实际承载 APN 判定 IMS 并排除（与 `pdp.bearer_is_ims` 同一判据函数），不看被 IMS 抢占后残留的 `CGDCONT` 文本；结合目标 APN 基名匹配、有效 IPv4（严格排除 `0.0.0.0` 与十六段占位）打分选优，并支持 `cmiot` / `cmiot5g` / `cbnet` 等已知数据 APN。
  - 遵循仓库「FM350 模组体质问题（RNDIS RX 0）」文档边界：自动模式只做**粘性复用已附着数据承载**（对上次选中 CID / 配置兜底 CID 给粘性加分，无数据承载时回退到非 IMS 的 `CGDCONT` 或避开 IMS 的最小空闲 CID），**绝不因 RNDIS RX 0 / 下行未绑定来回切换 CID 或重拨**，不与 `downlink_unbound` 自愈抑制冲突；若选中 CID 实测变为 IMS 承载，auto 模式不去激活 IMS（避免 `54015` 与 IMS 中断），改为内存短时避让（180s）该 CID 并重选一次数据 CID，手动 CID 模式保持原有 IMS 重建逻辑不变。
  - AT 负载控制：单数据承载候选（常规场景）只发 `CGCONTRDP` + `CGDCONT?` 2 条只读查询，结果缓存 20 s 供同拍 `pdp()` 与 `dial()` 共用；仅多个非 IMS 候选时才补查 `CGPADDR`（上限 4 个），不冲击 `READ=10s` 预算与 MD `atcid`。
  - `pdp()`、`dial()`、`hangup()` 统一使用解析后的数据 CID；手动 `cid='1'` 等旧 UCI 升级后仍按原数字 CID 运行，不会被静默切到 auto。
- 拨号页 UI：`cid` 改为下拉框（`自动识别（推荐）` + 手动 `CID 1`~`CID 16`），「链路运行细节」新增「当前数据上下文」行实时展示后端解析到的 `CID`、识别方式与实际承载 APN；同步 `README.md` 配置表与说明。
- 新增 9 项 Rust 单元测试（共 352 项通过，`fmt` / `clippy -D warnings` 全过），全量缓存戳升至 `1.2.0-r44`。

## 1.2.0-r43 (2026-12-27)

- Rust 拨号状态机根因修复（修正 r42 中 `<bearer>` 判据在 `AT+CGCONTRDP=<cid>` 下字段同样为空的兼容缺口）：
  - 实机取证确认 FM350 29.24 固件执行 `AT+CGCONTRDP=<cid>` 时返回 `<cid>,,"CTNET","",...`（`<bearer>` 与 `<local_addr>` 均为空，但运营商 DNS 在位、`AT+CGPADDR` 返回真实 IPv4），同时 `AT+CGACT?` 只回 `OK`；原 `active` 判据因此误报未激活，反复重拨收到 `+CME ERROR: 5702` 并触发无服务净化态清掉接口地址。
  - 被动 `pdp()` 激活回落改为交叉验证「`CGPADDR` 非空 IPv4 + 数据网卡 RNDIS `carrier=1`」：去激活后 RNDIS 物理链路掉线（carrier=0），历史残留地址不会被误采信；激活态则可正确识别并直接复用已建承载。
  - 保留 `is_duplicate_activate` 对 `5702`（与 `5847`）的识别，模组明确回复重复激活时走幂等成功路径，绝不进入去激活重试或净化分支。
  - 更新 Rust 单元测试（343 个通过），版本缓存戳升至 `1.2.0-r43`。

## 1.2.0-r42 (2026-12-27)

- Rust 拨号状态机根因修复（解决模组 PDP 已激活却被误判未激活并反复失败进入无服务净化态的死循环）：
  - 实测 FM350 29.24 固件在特定网络附着模式下，`AT+CGACT?` 只回 `OK`（无 `+CGACT:` 行）且 `AT+CGCONTRDP=<cid>` 第 3 字段本机地址为空串，但真实数据承载（如 `CTNET`）已激活并由 `AT+CGPADDR` 返回有效 IPv4；原 `active` 回落判据仅看 `CGCONTRDP` 地址导致误判 `active=false`。
  - 现引入交叉验证：当 `CGACT?` 无结果时，要求 `CGPADDR` 非空 IPv4 与 `CGCONTRDP` 存在非零数值 `<bearer>`（PDN 连接标识，去激活残留行该字段为空）同时成立才判为激活；去激活残留地址仍不会被误采信。
  - `is_duplicate_activate` 新增识别本固件重复激活错误码 `5702`（与 `5847` 并列），模组明确回复已激活时走幂等取地址分支，不再进入去激活重试或净化流程。
  - 新增对应 Rust 单元测试（共 343 个通过），版本缓存戳升至 `1.2.0-r42`。

## 1.2.0-r41 (2026-12-27)

- 其余五个页面 UI / 动态 SVG / 双端排版深度审查与收口（后端确认为 Rust/Tokio 架构并修复实机解析缺陷）：
  - 拨号与 APN 页：运营商 APN 快捷胶囊移出会被折叠裁切的 `.cbi-value-description`，改为原生 `<button>`（配动态 `zap` 图标），5 个运营商胶囊完整可见且支持键盘聚焦，保留原有 uci 变更集写入逻辑；「立即拨号 / 断开链路」两个孤立按钮行合并为并排操作组。
  - 服务设置页与拨号页表单栅格：桌面（≥769px）标签列收窄为 190–230px，输入框按内容宽度对齐（短数字框 180px、IP/DNS 260–300px、常规框与下拉 440px），收紧服务设置卡片内边距与行距，消除原 5876px 纵向大留白；提示小助手 `ⓘ` 改为紧跟文本右侧并加动态脉冲点与放大触控热区，`enhanceHint` 遇交互控件自动跳过折叠。
  - 风险操作二次确认：模组冷复位、切换 SIM 卡槽、下发 USB 模式切换接入统一玻璃拟态确认弹窗（支持 Esc、遮罩点击、右上角小 × 关闭）；同步升级网络与锁频页 `confirmDanger`（动态警告图标、无内联样式、Esc 关闭、手机端取消/确认并排两列不上下误触）。
  - 全部动态 SVG：替换服务设置页静态按钮图标、区块图例图标与危险横幅图标，以及状态页刷新按钮、Hero/信号细节标题与温度传感器迷你图标为 `FmIcons` 空闲态持续动画图标（`prefers-reduced-motion` 下关闭动画）。
  - 手机端体验修复：修复 LuCI 底部 `Save & Apply` 下拉箭头挤占宽度导致按钮文字裁成 `Save & App` 的问题；缩短服务设置页过长的下拉选项标签（完整说明保留在下方描述中）消除手机端句中截断；状态页键值表标签列在桌面收窄为 210px；网络页邻区表头排序点击区在移动端加高。
  - 短信中心：会话列表改为三列 Grid，号码不再被完整长日期挤成省略号（改用预置短日期并允许号码自适应），筛选胶囊/管理归档/刷新/批量删除按钮高度提升到 34–40px；气泡时间与「删除」按钮提升对比度（去整体透明衰减、白字/深灰字清晰可读）；手机端聊天头部副标题与「优先模式」状态移到独立第二行完整显示，不再被挤压消失。
- Rust 后端实机缺陷修复（Tokio 异步框架不变）：
  - 修复 `/api/imei` 把 ucode 读代理的 `POST {}` 误判为写入请求，导致 `api.imeiRead()` 恒返回「缺少二次确认」、设置页「当前生效 IMEI」恒显示「读取失败」的问题；现仅 POST 且带非空 `value` 才进入写入分支，`imei_write` 开关与 `confirm=1` 门禁完全保留，并对备份 JSON 内容做可读格式化展示。
  - 修复 `AT+CSCA` 与 `AT+GTDUALSIM` 用 `trim_matches('"')` 剥引号残留 `", 145` 和失衡引号的问题，改用标准 CSV 字段解析（短信中心显示纯号码、SIM 卡槽显示干净的 `0, SUB1, NR`）。
  - 修复 PDP IPv6 解析把 `CGCONTRDP` 第 5/6 字段的运营商 IPv6 DNS 服务器误作本机地址、以及把 `CGPADDR` 仅含低 64 位接口标识的高 64 位全零片段（如 `::18f4:...`）当完整 IPv6 展示/下发的问题；现在客户端 IPv6 只采信高 64 位非零的非链路本地地址，IPv6 DNS 正常归入 DNS 候选。
  - 同步修正 `Cargo.toml` 中 tokio `signal` feature 的过时注释；新增对应 Rust 单元测试，版本缓存戳全量升至 `1.2.0-r41`。

## 1.2.0-r40 (2026-12-27)

- AT 终端一体化与双端排版：命令输入条并入深色终端窗口底部作为停靠命令栏（左侧 `AT>` 提示符、执行按钮防并发互斥与 `is-running` 状态灯），压缩终端空态高度并提供一键体验指令（`ATI` / `AT+CSQ` / `AT+CGPADDR=1`）；空态回车发送、`↑`/`↓` 历史翻阅、清屏与复制回显交互保留并视觉统一。
- AT 快捷指令库重构：全部指令芯片改为原生 `<button>`（可 Tab 聚焦、带 `aria-label` 与完整命令 `title`），按五组语义配自绘动态 SVG 图标；标签与命令胶囊两行不截断完整显示，桌面 5/3 列、平板 2 列、手机每组 2 列紧凑网格自适应。
- SSH 转发与模组命令台解耦重排：拆分为两张独立玻璃卡，宽屏（≥1100px）双栏并排、窄屏纵向堆叠；ADB/SSH 通道切换改为 `aria-pressed` 选中态，清理内联样式改为语义色按钮与等宽深色输出块（保留 ADB/SSH 模式标记），全部触控按钮 ≥40–44px、输入框手机 16px 防缩放。
- 修复与稳定性：
  - 修复 r39 卸载守卫误在 `render()` 首次挂载前拦截 `wrap.isConnected` 导致 SSH 转发状态永久停在「读取中…」的问题（改为异步回写时校验 `wrap.isConnected` 并防旧回写）；
  - 修复 `modexec` / `sshBootstrap` RPC 异常 reject 时按钮永久禁用的问题（补 `.catch` 与 `finally` 恢复可用）；
  - 覆盖 Vantage 主题 `max-width: 360px !important` 与 `width: 100%` 按钮规则，消除桌面输入框偏窄与手机端按钮挤压输入框问题。

## 1.2.0-r39 (2026-12-27)

- 连接与传输稳定性：ucode 串口 socket 直连改用原生 `ucode-mod-socket` 并处理 `poll` EINTR 重试、单调时钟超时与窄范围冷却熔断，长耗时 `+CMGL` 短信读取超时提升至 28s，ACL 补齐 `time_sync` 写权限。
- 短信读取事务与缓存一致性：后端 `list` 合并为单次高优先级串行事务（`CMGF`/`CSCS`/`CMGL`/`CPMS?`），`totalLines` 以实际 `+CMGL:` 行数为准；只读短信请求使用 GET 与独立预算（AT 读 25s / 本地会话 10s），不再误触发全模组 AT 缓存失效；会话租约与缓存键分离。
- 前端并发与异步安全：只读短信 RPC 并发合并；拨号 90s 预算改用单调时钟并在超时后 best-effort 取消后端任务；状态页改为原地软刷新（含 20s 可见性低频刷新与卸载保护）；SSH 转发页延迟刷新定时器统一清理并防旧回写。
- 网络制式与交互可访问性：修正 RAT 制式切换明确走 `AT+GTACT`（`lock_band`）而非 `+EPRATL` 顺序表；制式与频段预设胶囊改为原生 `<button>`（`aria-pressed`），邻区表排序表头支持键盘操作与动态排序指示。
- 全页动态 SVG 与双端视觉统一：新增自绘动态 SVG 图标库（空闲态持续微动，`prefers-reduced-motion` 下完整静态降级）与统一收口样式 `unified.css`；页签栏兼容 Vantage 与经典 `#tabmenu`（桌面 6 列、窄屏单行横滑）；六页统一玻璃卡片、按钮、模态右上关闭与吸底操作栏；移除跨项目壁纸立绘、吉祥物 PNG 与动漫头像，消除拨号/设置页双标题。

## 1.2.0-r38 (2026-12-21)

- 国内四大运营商判定重构：统一 `Carrier` 归属模型，按工信部及公开码表覆盖移动（46000/46002/46004/46007/46008）、联通（46001/46006/46009/46010）、电信（46003/46005/46011/46012）、广电（46015）；46020 铁通专网不归并。
- PLMN 数字码规范化：清理 `AT+COPS?` 回显中的引号、空格、连字符，仅接受 5 位 MCC+MNC，避免完整 IMSI 或含字母文本误判；展示统一使用规范化数字码。
- NR n77/n78 消歧按实际频谱许可细化：3300–3400 MHz 对电信/联通/广电判定 n77；3400–3600 MHz 对电信/联通判定 n78；移动及 3600–3800 MHz 保持 `n77/n78` 重叠提示；频段来源在 n77/n78 消歧时均标注运营商佐证。
- 缓存版本戳：`MT5700_UI_VERSION` → `1.2.0-r38`。

## 1.2.0-r37 (2026-12-21)

- 修正承载 IMS 误判：`AT+CGCONTRDP` 返回的运营商规范数据 APN（如 `ctnet.MNC011.MCC460.GPRS`）即使 `<IM_CN_Signalling_Flag>=1` 也不再判为 IMS；已知数据 APN 基名（`ctnet` / `ctlte` / `ctwap` / `3gnet` / `uninet` / `uniwap` / `cmnet` / `cmwap` / `cmtds`）优先，只有 APN 名含独立 `ims` 段或未知 APN 且标志为 1 时才判 IMS。
- 补充电信规范数据 APN 带 IMS 标志与未知 APN 兜底的回归单测。
- 缓存版本戳：`MT5700_UI_VERSION` → `1.2.0-r37`。

## 1.2.0-r36 (2026-12-20)

- 优化 NR 频段识别：`nr_band_from_arfcn()` 增加 MCC+MNC 入参，3300–3800 MHz 重叠区在国内三大运营商（46000 / 46001 / 46011）下消歧为 `n78`，其它运营商或空值仍保留 `n77/n78`；3800–4200 MHz 仅 n77 覆盖，单独返回 `n77`。
- `signal.rs` 推算频段时传入 `+COPS` 运营商码；国内运营商佐证 n78 时在 `band_source` 标注 `3408.96 MHz · 运营商 46011 佐证`，其余推算提示与前端「推算」判定保持兼容。
- 补充 n77/n78 重叠区、国内/境外运营商、3800 MHz 边界与 ARFCN 频率换算单测。
- 缓存版本戳：`MT5700_UI_VERSION` → `1.2.0-r36`。

## 1.2.0-r35 (2026-12-19)

- 重排「当前时间同步状态」卡片：宽度收口到与同页表单输入一致的 360px（移动端满宽），改为状态点 + 标题栏 + 键值对齐网格布局，时间/偏差/往返等数值使用等宽字体，已同步 / 未同步 / 已关闭三态使用独立配色，错误行单独标红，消除超宽空白框与文字松散堆叠。
- 缓存版本戳：`MT5700_UI_VERSION` → `1.2.0-r35`。

## 1.2.0-r34 (2026-12-19)

修复 r33 实机验收发现的两处细节：

- NTP / DNS 动态列表宽度、高度、圆角、字号与同页其他输入框保持一致（桌面 360px / 移动满宽，40px / 42px 高），删除与添加按钮改为轻量中性后缀并补充悬停反馈，不再出现列表行宽于普通输入框、占位输入框半宽断裂的问题。
- 修复复选框对勾方向错误（宽高写反导致呈向下 V 形），恢复标准 ✓ 样式。
- 缓存版本戳：`MT5700_UI_VERSION` → `1.2.0-r34`，`CONTROLS_CSS_VERSION` → `1.0.1`，`MOBILE_CSS_VERSION` → `1.0.9`（api.js / sms.js）。

## 1.2.0-r33 (2026-12-19)

全站 UI/UX 统一与 network / 危险操作行优化：

- network 页面排版重构：KPI 改为桌面 4×2、窄屏 2 列 + 后两项通栏的完整网格；邻区扫描工具条、锁小区表单、动作行改为标签化网格布局；频段矩阵分组、移动端横向滚动提示与表头徽章不换行；修复图标重复 gradient id，所有动态 SVG 改用 currentColor 并补充扫描/呼吸动效。
- 新增全站共享控件层 `fm350/css/controls.css`（由 `api.js` 在页面内联样式之后、`mobile.css` 之前注入）：统一旧版五页的主/次/危险按钮、Vantage Save & Apply 下拉按钮、输入框/下拉框/复选框的尺寸与主色蓝样式；页面操作条改为文档流收尾，消除 Vantage sticky 浮条遮挡卡片；兼容 LuCI 本构建的 `.cbi-section > h3` 标题并修复设置/拨号页卡片图标与 IMEI 高危卡片样式未生效。
- 模组冷复位危险行重排为「图标 + 标题/说明 + 右侧/窄屏通栏按钮」的危险操作卡片；IMEI 高危卡片标题图标恢复危险色。
- 全站动态 SVG 补齐（拨号、设置、AT 快捷库 / SSH 转发、状态刷新、短信搜索与空态），统一 aria-hidden 与 prefers-reduced-motion 降级。
- 缓存版本戳：`MT5700_UI_VERSION` → `1.2.0-r33`，`CONTROLS_CSS_VERSION=1.0.0`，`MOBILE_CSS_VERSION` → `1.0.8`（api.js / sms.js），`SMS_CSS_VERSION` → `1.0.5`。

## 1.2.0-r32 (2026-12-19)

修复 r31 实机验收发现的问题：

- NTP 服务器动态列表保存校验误报：CBI 校验器挂在列表容器上，触发时传入值为空串，导致始终提示“请输入 1-8 个服务器地址”。现从控件实例读取完整条目数组校验，同时新增输入框即时校验拒绝空白/逗号。
- 修复既有偶发失败单测 `at::worker::tests::queue_runs_high_priority_first`：改用阻塞任务占位，确保 Low/High 均入队后再调度，消除线程启动时序竞争。
- 缓存版本戳：`MT5700_UI_VERSION` → `1.2.0-r32`。

## 1.2.0-r31 (2026-12-19)

修复 AT 端口下拉刷新目标节点错误：

- `ui.Select.node` 在 CBI 表单里指向外层容器而非 `<select>`，r30 刷新选项时把 `<option>` 直接写进容器，导致 AT 端口下拉框消失。现优先定位 `widget.cbid.fm350.main.at_port` 对应的真实 `<select>`，找不到再从容器内查找 `select` 后重建选项。
- 缓存版本戳：`MT5700_UI_VERSION` → `1.2.0-r31`。

## 1.2.0-r30 (2026-12-19)

修复 r29 实机验证发现的问题：

- AT 端口后台识别结果未刷新下拉选项的问题修复：捕获 AT 端口选项引用，不再被后续表单选项变量覆盖；候选口探测改为并行执行，7 个口从约 6 秒缩短到 1 秒内。
- 重新探测结果中的 AT 口统计包含当前配置口，避免「已有当前 AT 口却提示未发现应答端口」。
- AT 端口自动识别在页面首屏渲染后后台执行，不阻塞加载；仍保持 probe=0 秒开策略。
- 缓存版本戳：`MT5700_UI_VERSION` → `1.2.0-r30`。

## 1.2.0-r29 (2026-12-19)

优化服务设置交互、AT 端口识别与局域网 IPv6 DNS 下发：

- NTP 服务器输入改为动态列表：每行独立地址输入框 + 右侧 `×` 删除，底部为「输入地址后点击 + 添加」输入框 + `+` 按钮；保存时仍归一化为逗号分隔字符串写入 UCI。
- 全站说明/小提示改为默认单行折叠（带渐隐），右侧可点击 `ⓘ` 原地展开完整内容，再次点击收起；不再依赖 Vantage 主题点击不稳定的 `.vt-help` 按钮，隐藏项显示时自动重新测量。
- AT 端口选择文案重做：仅保留一个稳定路径选项（优先 `by-id`，其次 sysfs 拓扑标识），显示 `tty` 名、USB 接口号、当前使用/AT 已应答/未应答 AT/被占用/待探测状态；页内后台与「重新探测扫描」会向候选 FM350 口发送 `AT` 实际识别 AT 口并刷新下拉，AT 应答口排在最前，`/dev/ttyUSB*` 旧配置保存时自动迁移为稳定路径。
- 强制 IPv6 DNS 同步写入 `dhcp.lan.dns` 通告给 LAN 客户端（保留原有条目并置强制值优先），重载时优先 `odhcpd`，未运行时兜底 `dnsmasq`；关闭强制 DNS 或 IPv6 时自动回滚插件写入值。
- 缓存版本戳递增：`MT5700_UI_VERSION` → `1.2.0-r29`，`MOBILE_CSS_VERSION`（`api.js`/`sms.js`）→ `1.0.7`。

## 1.2.0-r28 (2026-12-19)

优化服务设置与 AT 页面体验，并修复首屏闪烁：

- 全站帮助文本不再被 Vantage 主题折叠成单行或裁切，隐藏点击无响应的感叹号按钮（`.vt-help`），页面说明完整显示并自动换行。
- 样式表在视图 `load()` 阶段等待就绪后再渲染，消除首次打开服务设置页时样式晚到造成的布局闪烁。
- NTP 服务器改为多行输入（每行一个，也支持逗号分隔），保存时归一化为 UCI 逗号串；同步状态改为分行展示，长内容不再溢出裁切。
- 服务设置移动端排版收紧：表单标题/说明/控件间距优化，长文本自动换行。
- AT 页面调整顺序为「终端 → 指令输入 → 安全提示 → 快捷指令库 → SSH 转发」，移动端终端高度自适应并修复卡片贴靠挤压、快捷指令长命令换行。
- 缓存版本戳递增：`MT5700_UI_VERSION` → `1.2.0-r28`，`MOBILE_CSS_VERSION`（`api.js`/`sms.js`）→ `1.0.6`。

## 1.2.0-r27 (2026-12-19)

修复短信事件轮询的 ubus 参数与响应解包：

- `luci.fm350.events` 的 `since` 在 rpcd 声明为字符串，前端原先传数字导致 ubus 返回 `result:[2]`（Invalid argument）；现统一 `String(eventSeq)`。
- `rpcEvents` 的 `expect` 改为 `{}` 并解析 `{ok, raw}` 信封中的 `{events, seq}`，不再因 `expect:{events:[]}` 把 raw 丢掉；首次轮询建立基线游标、不重放历史缓冲事件，后续按增量派发 `new_sms` 自动刷新会话。
- 缓存版本戳继续递增：`MT5700_UI_VERSION` → `1.2.0-r27`，`SMS_CSS_VERSION` → `1.0.4`，`MOBILE_CSS_VERSION`（`api.js`/`sms.js`）→ `1.0.5`。

## 1.2.0-r26 (2026-12-19)

短信自动刷新与事件轮询修复：

- 修复短信页只 `subscribe` 未 `connect()` 导致 `AtWs.client.state` 始终为 `disconnected`、新短信事件轮询从未启动的问题；对方回复到达模组（`+CMTI` → `new_sms`）后页面现可自动刷新显示，无需手动点「刷新」。
- 事件轮询间隔由 20s 调整为 3s，并在页面隐藏时跳过轮询；回到前台时如连接状态不是 `connected` 会自动重连，恢复新短信监听。
- 缓存版本戳继续递增：`MT5700_UI_VERSION` → `1.2.0-r26`，`SMS_CSS_VERSION` → `1.0.3`，`MOBILE_CSS_VERSION`（`api.js`/`sms.js`）→ `1.0.4`。

## 1.2.0-r25 (2026-12-19)

短信日期分隔与缓存版本戳修正：

- 修复手机短信 IM 中同一会话每条消息都重复显示一整行「日期时间」分隔条的问题：后端时间为 `YYYY-MM-DD HH:MM:SS`（空格分隔）而原 `dayLabel()` 只按逗号截取，导致把完整时刻当日期。现统一归一为 `YYYY-MM-DD`，同一天只保留一条日期分隔条。
- 继续递增缓存版本戳：`MT5700_UI_VERSION` → `1.2.0-r25`，`SMS_CSS_VERSION` → `1.0.2`，`MOBILE_CSS_VERSION`（`api.js`/`sms.js`）→ `1.0.3`，确保手机浏览器无需硬刷新即可拿到最新页面与样式。

## 1.2.0-r24 (2026-12-19)

短信 IM 布局、长短信合并、发送归档与移动端缓存修复：

- **移动端 IM 布局**：修正发送方头像落在气泡左侧的问题（`outgoing` 行改为普通 row + 右对齐，DOM 顺序 `[气泡, 头像]`）；返回键改为 36px 圆形按钮并放大箭头，聊天头部、气泡、时间/删除元信息与输入区按手机视口重新收紧；`fitHeight()` 实测扣除 Vantage 等主题的底部固定导航高度，输入区与发送键不再被遮住；提示行有内容时才占位。
- **长短信自动合并**：Rust PDU 解析补齐 UDH IEI `0x00`（8-bit 参考号）与 `0x08`（16-bit 参考号）解析并经 `/api/sms` 透传 `concat`；修正 UCS2/8BIT 正文按 `UDL - UDH` 截取、避免多解出字节；前端按「号码|参考号|总段数」分组，段号重复时自动另起一组，避免参考号回绕把不同短信误拼。实机 1065910000 的四段 UCS2 长短信可合并为完整气泡。
- **发送短信“不成功”根因**：`record_sent` 的归档指纹原先固定用 `(方向,号码,None,正文)`，同一正文重复发送（例如多次给 10001 发 108）虽然模组返回 `+CMGS OK`，但归档被内容级去重吞掉，界面不出现新气泡。现指纹包含发送时刻，重复正文按时间保留为独立记录；删除归档同时兼容旧记录无时间指纹的口径。
- **缓存版本戳**：`MT5700_UI_VERSION` 改为 `<PKG_VERSION>-r<PKG_RELEASE>`（r24 为 `1.2.0-r24`），每次发版递增并驱动 `L.env.resource_version` 使插件 JS 模块缓存整体失效；`SMS_CSS_VERSION` 递增至 `1.0.1`，`MOBILE_CSS_VERSION` 在 `api.js` 与 `sms.js` 同步递增至 `1.0.2`；`AGENTS.md` 同步记录此规则。
- 测试基线更新为 331 项（新增 UDH 8-bit/16-bit 拼接与非法段号、归档时间指纹用例）。

## 1.2.0-r23 (2026-12-19)

实机数据通道识别修复与移动端排版优化：

- 修复 FM350-GL 已拨号成功但 OpenWrt 接口未拉起：实机 USB 枚举为 MediaTek `0e8d:7127`（`manufacturer=Fibocom Wireless Inc.`、`product=FM350-GL`、`rndis_host` 驱动），旧探测只接受 Fibocom `2cb7` 导致 `detect_dev` 返回空并报「未探测到数据通道网卡」。现同时识别 `0e8d:7127` 与 `2cb7`，并同步 AT 端口候选识别、无模组预检提示与单测，覆盖 `0e8d` 其它 PID 不被误判的边界。
- 移动端操作条改为单行紧凑普通文档流，兼容 Vantage/Aurora 的 `#cbi-page-actions` 与 `.cbi-page-actions`，不再以三行大浮层遮挡状态卡片；状态页卡片间距、字号、换行与触屏 hover 同步优化，≤359px 自动降级单列并适配底部安全区。
- `MOBILE_CSS_VERSION` 递增至 `1.0.1`（`api.js` 与 `sms.js` 同步），避免静态样式缓存继续命中旧版。

## 1.2.0-r22 (2026-12-19)

时间展示时区优化：

- 插件默认按北京时间（`Asia/Shanghai`，UTC+8）显示时间；后端读取系统 `system.@system[0].zonename` / `timezone`，配置为非 UTC 时区时优先系统时区，未配置或为 OpenWrt 出厂默认 UTC 时回退北京时间。
- `/api/time` 新增 `timezone`、`timezoneSource`、`utcOffsetMinutes`、`nowLocal` 字段；设置页改用 `Intl` 按后端时区格式化（非 IANA 时区或旧浏览器按偏移兜底），状态栏标注时区来源。
- 后端 `now_local_string()` 及短信归档时间同样遵循「系统时区优先、默认北京时间」口径；新增时区解析与纪元格式化单测（测试基线 328）。
- 文档：按当前 1.2.0-r22 实现重写并美化 `README.md`（版本亮点、徽章、实际目录树、回环 RPC 架构图、NTP/时区章节、UCI/CLI/CI 说明与验收清单），为历史架构文档补充时效提示。

## 1.2.0-r21 (2026-12-19)

权威 NTP 时间同步与 CI 缓存优化：

- 新增独立权威时间源模块 `rust/src/nettime.rs`：实现 NTP v4 客户端（UDP 48 字节报文、T1/T2/T3/T4 偏差与往返时延计算），校验 mode/版本/LI/stratum/KoD、originate 回显与零时间戳，支持多服务器顺序回退与 DNS/收发超时；默认服务器为 `ntp.tencent.com`、`time.cloudflare.com`、`ntp.aliyun.com`。
- daemon 启动独立后台同步 task（启动立即同步一次，默认每 1800 秒校准，随退出信号结束），不触碰 AT 口、不阻塞拨号与巡检；未同步或全部失败时如实回退设备时钟，已成功过则保留上次偏移并用 `stale` 标记过期状态。
- 后端墙上时间统一收敛到 `nettime`：短信发件归档（已同步时精确时间、未同步标注近似）、事件总线 `atMs` 与序号基线、URC 最近事件时间、异步任务时间戳、SSH 转发更新时间；AT 看门狗改用进程内单调时钟，避免 NTP 校时跳变误判超时。
- 新增 `/api/time` 状态查询与 `/api/time/sync` 手动同步（rpcd 方法 `time` / `time_sync` + ACL 授权）；设置页新增「时间同步（NTP）」区块，支持开关、服务器列表、同步周期、实时状态与手动同步按钮。
- 优化 CI 发版缓存：Release 使用 Node24 版 `actions/cache/restore@v6` / `save@v6`，以两份 OpenWrt SDK `sha256sums` 的 archive 行联合哈希作为动态键缓存 `~/.cache/fm350/sdk`；`scripts/build-release.sh` 按 SDK sig 校验并复用 SDK 与已安装 feeds，每次强制清理旧包构建产物与源码副本，失败/退出时自动清理签名私钥，workflow 保存缓存前再次断言不含 `private-key.pem` / `key-build*`；Rust 编译缓存继续由 `setup-rust-toolchain@v2` 的 `cache: true` 提供。
- 同步更新 `ci.yml` 的 Node24 action 静态门禁（允许 `cache@v5+/restore@v5+/save@v5+`，继续拦截旧版本）与 `AGENTS.md` 时间口径/CI 缓存规范。

## 1.2.0-r20 (2026-12-18)

移动端 UI 与维护规范优化：

- 新增跨页面移动端修订层 `css/mobile.css`，在所有页面内联样式与短信样式之后注入：统一 viewport 补齐与 `html.fm350-ui` 根类，完善安全区、防 iOS 输入缩放（16px）、触控命中高度与长内容换行。
- 拨号 / 设置页：表单字段与操作按钮在窄屏下占满可用宽度，PDP 与服务 Hero 卡片紧凑化，APN 快捷药丸与开关说明自动换行。
- 网络页：KPI 双列自适应、标题/徽章/长数值可换行，控制行输入与筛选器分块排布，邻区表格保持容器内横向滚动，危险确认框改为底部面板与纵排满宽按钮。
- AT 页：输入框与执行按钮纵向满宽，快捷指令分组单列排列，终端顶栏/日志区适配小屏高度与长行断行。
- 状态页：刷新按钮与标题同行排布，释放纵向空间，卡片与表格长值断行并适配底部安全区；极窄屏（≤359px）进一步降级布局。
- `compat.js` 增加统一的移动端基础壳初始化，并将历史遗留的 `MT5700_UI_VERSION` 同步为 `1.2.0`；静态样式补齐独立缓存版本戳。
- `AGENTS.md` 按本项目实际情况吸收维护规则：许可证与署名保护、样式归属与缓存版本戳、移动端/响应式规范、CI Node.js 24 约束、Rust/Tokio 后端健康规则、第三方资产与密钥边界、时间口径现状及推送前脱敏检查。

## 固件 Release 调整 (2026-11-27)

- 下线 `firmware-29.23.24n_F31_official`（F31 原版），由 `firmware-29.24.02_F32_official`（F32 原版，RW-OTA）替代
- 新增 `firmware-29.24.02_F32_patched`（F32 修改版：USB/adb 三层修复、`fibocom_modem_at_app` 两处 FD 泄漏修复、`fm350-guard` / `fm350-diag`）
- 文档：新增 `docs/RELEASE_NOTES_F32.md`，README 固件章节改为 F27 / F32 双线对照

## 1.2.0-r19 (2026-12-18)

无模组待机与防拖死优化：

- 无模组时守护进入待机：跳过拨号、路由守卫、数据面/连通性自愈与 SSH 转发巡检，仅保留热插拔唤醒，不再反复扫描/改写宿主网络或消耗 AT 队列；检测到模组热插拔后自动恢复巡检。
- 状态页明确显示无模组工作状态：`/api/status` 返回结构化 `modem_present=false` / `modem_state=absent|port-mismatch` 与原因，页面显示「未检测到模组 / AT 口不可用」待机提示，不再误显示「PCIe/USB 实时通道正常运行」。
- LuCI 无模组快速路径：守护写入 `/tmp/fm350-modem-absent` 标记，rpcd ucode 对状态/网络请求直接合成只读快照、其余 AT 依赖请求毫秒级失败，不再为每个请求 fork `timeout + nc`。
- 数据网卡自动识别只接受 Fibocom (2cb7) USB 网卡且要求设备存在，移除 `eth2/eth3/wwan0/usb0` 猜名兜底，防止无模组时误接管宿主 WAN/LAN 网卡。
- 补齐短信中心号码读写与异步拨号任务的模组缺席预检。

## 1.2.0-r18 (2026-12-18)

apk 包改用固定签名密钥：私钥存于 GitHub Actions Secret，公钥随仓库与 Release 发布。设备导入一次公钥后，后续所有版本无需重复导入；此前每次发版 SDK 自动重建密钥导致需反复导入的问题不再出现。详见代码注释。

## 1.2.0-r17 (2026-12-18)

- 修复 IPv6 RA 默认路由过期后无法上网：`route_guard` 的 metric 2048 兜底路由改为优先使用现有默认路由的链路本地网关（`via <gw>`），RA/odhcp6c 路由过期后仍按正确下一跳转发；找不到网关时才退回 onlink，且保留 RA/odhcp6c 路由优先。

## 1.2.0-r16 (2026-12-18)

优化短信中心样式与空态体验：

- 新增短信专用样式层 `css/sms.css`（在公共样式与 vantage 兼容层之后加载），以页面级选择器收口主题对主按钮/输入框/顶栏的强制覆盖，统一圆角、层次、分段筛选与气泡细节，并补充完整的暗色模式令牌。
- 隐藏短信页上的 CBI 页面操作条与浮动工具条，修复底部「重置 / 保存 / 保存并应用」遮挡输入区的问题。
- 重做空态：左侧会话列表居中展示图标、标题与说明（区分「暂无短信」与筛选无结果）；右侧未选会话时显示欢迎页与「新建短信」入口，已选号码无消息时给出首条发送引导。
- 输入区状态联动：未选择联系人时禁用输入框并提示先选择会话；发送中或内容为空时禁用发送键，发送结束后按当前会话状态恢复。

## 1.2.0-r15 (2026-12-18)

参照 `luci-app-mt5700` 的工作流程与原理，将 FM350 后端进一步 Tokio 化（AT 指令仍全部沿用 FM350 自身命令集，不照搬 mt5700 命令）：

- 新增 Rust 异步状态缓存（`state_cache`）：`status`/`info`/`signal`/`pdp`/`cell`/`lock`/`rat`/`imei`/`net` 只读接口接入 TTL 缓存，同键并发请求 single-flight 合并，活跃键由 Tokio 后台任务按各自 TTL 预热（后台刷新降级为 P3，不抢用户操作）；写请求与 USB/串口热插拔立即失效缓存，并用缓存代次丢弃在途旧结果，避免写前状态回填。
- 短信前台会话租约（`sms_mode`）从纯登记改为真实 TTL 租约：后台状态预热在短信页活动期间主动让路，租约 300 秒上限自动过期；发送/列表仍保持单邮箱事务原子性。
- 新增 URC 事件总线（`events`）：环形缓冲 + 单调递增序号 + `since` 增量查询；AT 握手开启 `AT+CNMI=2,1,0,0,0`（失败不阻断），URC 行门捕获 `+CMTI` 并发布 `new_sms` 事件，`/api/events` 返回真实增量，前端短信页新短信刷新链路接通。
- 新增 USB/串口热插拔监听（Linux netlink uevent + 500 ms 去抖）：热插拔后唤醒 daemon 提前巡检、清空读缓存，并开启 8 秒快速巡检窗口（1 秒一轮）覆盖重新枚举、端口连续 3 轮消失判定与改选收敛；监听失败自动回落周期轮询，非 Linux 构建为空实现。
- 修复端口切换后的打开熔断残留：配置端口变化或 `AtHandle::close()`（热插拔/端口看护强制释放）时清除旧口失败冷却与改选保持窗口，新口可立即探测，不再白等 5 秒或错过快速巡检窗口。
- 补充状态缓存、事件总线、热插拔分类、短信租约、后台降级优先级与端口熔断清理单测（Rust 308 项全部通过，clippy 零告警）。

## 1.2.0-r14 (2026-12-18)

优化状态页识别信息的可读性。详见代码注释。

## 1.2.0-r13 (2026-12-18)

修复状态页接口调用失败：ucode 代理中函数定义顺序问题导致部分 ubus 读方法抛异常，状态数据无法正常返回。详见代码注释。

## 1.2.0-r12 (2026-12-18)

稳定性维护版本：完善自愈边界、配置校验与状态接口容错，无卡场景体验优化。详见提交与代码注释。

## 1.2.0-r11 (2026-12-18)

优化 CI 发布流水线：Rust 后端改由 Rust 工具链交叉编译一次，OpenWrt SDK 只负责打包。

- `scripts/build-release.sh` 先用 rustup 的 `aarch64-unknown-linux-musl` 目标与 sysroot 自带 `rust-lld` 静态链接出 `fm350d`，再把绝对路径通过 `FM350_PREBUILT_BIN` 传给两个 OpenWrt SDK，避免同一份 Rust 代码在 apk/ipk 两个 SDK 内各编译一次。
- `Makefile` 支持 `FM350_PREBUILT_BIN` 预编译产物注入：设置时直接复制进 `RUST_OUT` 并跳过 cargo 与 strip，留空时保留原 SDK 内编译兜底。
- 修复 `actions-rust-lang/setup-rust-toolchain@v2` 输入名错误：复数 `targets` 被忽略并产生告警，改为单数 `target: aarch64-unknown-linux-musl`。
- 普通 CI 的 release 构建改为与发布一致的 aarch64-musl 交叉编译检查，提前验证 Rust 工具链链接路径。

## 1.2.0-r10 (2026-12-18)

全面修复审查发现的性能、安全、前端与 CI 问题；对外 AT/HTTP 接口保持兼容。

### 性能

- UCI 读取由每次约 42 次 `uci get` 改为单次 `uci show fm350.main` 解析；保存改为经 stdin 的单次 `uci batch`，并在失败时检查退出状态与 stderr。
- 网络状态查询与接口配置的多条 shell 命令合并执行，减少每轮巡检的进程 fork；`uci_batch` 改为单个 `sh -c` 脚本。
- AT 工作线程缓存已解析的稳定端口路径，不再每条 AT 命令都扫描 sysfs；端口独占占用扫描节流到 60 秒一次。
- SSH 转发关闭态零 fork；短信归档时间改用 `libc::localtime_r`，不再每条短信 fork `date`；精简 URC 行切分与任务结束状态的分配。
- release profile 启用 `opt-level="z"`、thin LTO、`codegen-units=1`、`panic="abort"` 与 strip，发布二进制体积约下降 11%（约 1.49 MB → 1.33 MB）。

### 安全

- 收紧只读 ACL：移除 `task_submit`、`task_cancel`、短信聚合写方法与 `/usr/sbin/fm350d` 的 `file exec`；新增只读短信方法 `sms_read`，只读账号仅可查看短信，不能发送、删除或改设置。
- `/tmp` 下的 RPC 请求临时文件与读缓存文件收紧为 0600；缺少 busybox `timeout` 时退回 `nc -w`，避免 popen 永久挂住 rpcd。
- 配置写入只接受已知键白名单，未知配置项直接拒绝；修正无 Tokio 上下文时 `async_runtime::spawn` 先占任务名额再报错的泄漏。

### 前端与后端

- ucode 写操作成功后统一清除读缓存，消除 `hangup`、锁频、制式/卡槽切换与设置保存后最长 6 秒的脏读。
- 前端事件轮询仅在有订阅者且页面可见时启动，`pagehide` 或取消订阅后停止；`api.js` 的 `timeout()` 在 Promise settle 后清理定时器。
- `/api/task/submit` 的 `kind=dial` 支持 `apn`/`pdp_type` 覆盖并落盘；前端 `api.dial()` 改为异步任务提交 + 短轮询，不再长时间占用 rpcd 同步代理阻塞 LuCI。
- 短信归档指纹改用跨 Rust 版本稳定的 FNV-1a 64 位，并兼容读取、去重与删除升级前用 `DefaultHasher` 写入的旧归档文件。

### 构建与 CI

- CI 增加 `node scripts/test_network.js`、`cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`，并按 shebang 用 bash/sh/python/node 校验随包脚本语法；Makefile 的 `cargo build` 增加 `--locked`。
- 修复全部 clippy 告警并执行 rustfmt；工作流注释与 Node.js 24 原生 action（checkout v7 / upload-artifact v7 / download-artifact v8）约束同步更新。

## 1.2.0-r9 (2026-11-27)

设置页卡片标识修正，功能与接口不变。

## 1.2.0-r8 (2026-11-27)

界面呈现调整与主题兼容，功能与接口不变。

## 1.2.0-r7 (2026-11-23)

修复长轮询下温度读数丢失。部分 FM350 固件（实测惠普分发的原厂 `29.23.30 F32`，
本仓库发布的 `29.24.02 F27` 与 `29.23.24n F31` 镜像同样存在）在处理 `AT+CGMR`
时会打开 `/etc/CarrierIDMappingTable.xml`，运营商映射匹配成功后直接返回、跳过
`fclose()`，每次成功查询泄漏一个文件描述符。状态页与外部调用方轮询 `status` /
`info` 会反复重发 CGMR，fd 耗尽后模组打开温度文件失败（`errno = 24`，`EMFILE`），
温度读数随即消失。

### 修复内容

- `AT+CGMR` 版本改为按 AT 会话缓存（`at::AtPort` 上的 `firmware_revision`），
  `info` 与 `status` 共用；稳定轮询时一条会话只实际查询一次。
- 只缓存成功（末行 `OK`）且非空的版本；失败、超时、`+CME ERROR` 都不写缓存，
  下一次调用照常重查。
- 串口会话重建（换口、哑口改选、`close()`）自动清空缓存；`AT+CFUN=1,1`、
  `AT+GTUSBMODE=`、`AT+GTDUALSIM=` 在下发前主动失效，覆盖重启模组、切 SIM
  卡槽与切 USB 模式。
- 版本在同一 AT 会话内保持稳定，`info` / `status` 返回值不变；升级固件后重建
  会话即读到新版本。

### 已知残留

手动经 `/api/at`、CLI `at` 或 AT 终端执行 `AT+CGMR` 仍是真实下发，每次成功查询
仍会在模组侧遗留一个映射表 fd。属于用户主动、低频操作，本版不做拦截；根治需要
固件在映射匹配成功路径补上 `fclose()`。

### 验证

- 伪终端用例覆盖失败后下一次调用即重试、`info`/`status` 共享缓存、重启模组、
  切 SIM 卡槽、切 USB 模式与串口切换，并直接断言 CGMR 的实际下发次数。
- 原厂 F32 实机连续各调用 3 次 `info` / `status` 后，映射表 fd 数量不再增长，
  温度持续可读；Linux CI 全部单测（含新增用例）与 release 档构建通过。

## CI：GitHub Actions 升级至 Node 24 运行时 (2026-11-12)

### 变更

- `.github/workflows/ci.yml`、`release.yml`：`actions/checkout@v6` → `v7`、
  `actions/upload-artifact@v6` → `v7`、
  `actions-rust-lang/setup-rust-toolchain@v1` → `v2`（composite action，输入项无移除）。
- GitHub 已于 2026-09-23 从托管 runner 移除 Node 20 运行时，仍声明 `node20` 的 action 会被强制跑在 Node 24 上并打印 `Node.js 20 is deprecated` 告警，属于未验证状态；本次按各 action 的 `action.yml` 逐一核对 `runs.using` 后统一升级。
- **仅改 CI 配置**：项目源码、`node-version` / `python-version` / `go-version` 等工具链版本、产物命名与 Release 流程均未改动。告警指的是 action 自身声明的运行时，不是项目构建所用的 Node 版本。
  `toolchain: stable` / `targets` / `cache-workspaces` 等输入保持不变。
- 升级后全仓复扫 59 个工作流/Action 文件：`node20` / `node16` / `node12` 引用残留为 0，所有 YAML 均可解析。

## 安全：全历史脱敏 (2026-11-06)

对工作树与全部 Git 历史执行一次脱敏：文档与测试样例中的实机设备标识（IMEI、
蜂窝侧 IPv6 地址）改为占位符或公开示例值；调试脚本中的本机绝对路径改为占位符；
脚本读取设备凭据统一走 `FM350_HOST` / `FM350_USER` / `FM350_PASS` 环境变量，不再
包含任何硬编码口令。历史提交已重写，仓库根新增 `AGENTS.md` 固化「推送前脱敏检查」
规则。**曾在脚本或历史版本中使用过该设备口令的用户，请立即更换设备口令**——
从历史删除并不能收回已经泄露的凭据。

## 1.2.0-r6 (2026-11-04)

状态页排版重排：桌面与手机分别收紧栅格阈值、行高与间距，底部说明改为可
折叠；手机端「网络概览」恢复两列，整页高度明显下降。纯前端改动，后端与
守护逻辑未变。

### 布局改动

| 位置 | 改动 | 效果 |
|---|---|---|
| 全页 | 卡片内边距、区块间距、字号按断点分档收紧 | 1440 宽下从 3.4 屏压到 3.1 屏 |
| 网络概览 | 手机端补足选择器权重 | 390 宽从 8 行单列变 4 行两列，省约 300 px |
| 温度矩阵 | 传感器栅格阈值 240 → 165 px | 23 路传感器 5~7 列铺开，不再是长列表 |
| 表格 | 手机端 `table-layout: fixed`，键列 38% | 键值同行、不再横向滚动 |
| 底部说明 | 长段落收进 `<details>` | 默认折叠，首屏更短 |
| 副标题 | 手机端 `text-wrap: balance` | 消除单字孤行，数值与单位不被拆行 |

### 一个踩坑记录

历史样式表 `htdocs/luci-static/resources/fm350/css/fm350.css` 里的
`.fm350-grid.fm350-grid-wide`（280 px 阈值，权重 0,2,0）会压过状态页内联
样式 0,1,0 的媒体查询，导致手机端「网络概览」始终是单列。本次用
`.fm350-dashboard .fm350-grid.fm350-grid-wide` 补足权重，不依赖两份样式表
的加载顺序。

## 1.2.0-r5 (2026-11-04)

补齐 r3/r4 的隐含前提：**抑制自愈只在「已刷配套固件」时成立**。r4 判定
模组侧 RNDIS 未绑定后无条件停止 `DataGuard` / `NetGuard` 的分级恢复，
若设备是旧 rootfs、其它固件分支，或判据因网卡刚枚举而误判，插件会永久
停止自愈。本版把前提显式化，未刷配套固件的设备自动回落到主机侧自愈。

### 兜底策略（新增 UCI 选项）

| 选项 | 默认 | 行为 |
| --- | --- | --- |
| `unbound_policy` | `auto` | `auto` 先抑制 `unbound_fallback_secs` 秒等配套固件内部绑定，超时仍无下行帧即自动恢复主机侧自愈并告警；`assisted` 已刷配套固件、持续抑制；`legacy` 明确未刷配套固件、从不抑制 |
| `unbound_fallback_secs` | `600` | `auto` 的等待时长，合法范围 30-3600 秒；非法 UCI 值在运行时夹到该区间 |

- **新增 `daemon::guard::UnboundPolicy` 与纯函数 `suppression_active()`**：
  `DataGuard` 记录进入未绑定态的时刻；`auto` 在等待窗口内抑制、窗口外自动
  回落。回落时打印一条明确告警提示刷入 atproxy 2.3.0 或改用 `assisted`。
- **抑制解耦**：`NetGuard::tick()` 收的是「有效抑制」（`suppression_active()`），
  而 `V6Watch::maintain()` 仍只看原始判据 —— 没有下行帧时 RA / DHCPv6 必然
  收不到应答，`fm350v6` 刷新在任何策略下都是无效动作，回落也不会恢复
  r3 之前每约 40 秒的抖动。
- **判据与自愈开关解耦**：`data_guard=0` 现在只关闭本层恢复动作，未绑定
  结论仍会采样并交给 `NetGuard` / `V6Watch`，避免关闭数据面自愈的设备
  重新出现周期性接口抖动。
- LuCI「数据面健康巡检与自愈」区新增策略下拉与等待时长输入；`config::save`
  对两个新键做校验（策略枚举 / 30-3600 整数），未识别的策略串一律按
  `auto` 处理，拼错配置不会让自愈停摆。
- 单测：策略解析容错、三态抑制边界、`auto` 超时回落、非法回落时长夹取、
  新配置默认值与校验。

> 公网数据面最终仍需刷入 atproxy 2.3.0 修改固件（原 `firmware-29.23.24n_F31_mod`
> 已下线；原厂包见 `firmware-29.23.24n_F31_official`（已下线））。
> 本版保证的是「没刷配套固件时插件不会躺平」，不是替代模组内部绑定。

## 1.2.0-r4 (2026-11-04)

补齐 r3 未覆盖的 IPv6 维护工位。实机复核（PID 633）确认 r3 的
`net_guard` / `data_guard` 抑制已生效，但 `fm350v6` 仍每约 40 秒
down/up 一次：该刷新来自 `daemon/dial.rs` → `V6Watch::maintain()`，
不在两个 Guard 的抑制范围内。

- **新增 `V6Watch::set_downlink_unbound()` 与纯函数 `maintain_allowed()`**：
  守护主循环把上一轮 `DataGuard` 的未绑定结论注入拨号巡检，未绑定时
  `maintain()` 提前返回，不再刷新 `fm350v6`；任意下行帧出现即解除抑制，
  且计时未推进，恢复后会立即补刷一次。
- 单测：新增 `maintain_is_suppressed_while_downlink_unbound`。

### CI 维护（Node.js 24 runtime）

- `actions/checkout@v4` → `@v6`、`actions/upload-artifact@v4` → `@v6`，
  消除 runner 把 node20 action 强制拉到 Node.js 24 的弃用告警。逐标签读取
  `action.yml` 实测：`checkout@v5/v6`、`upload-artifact@v6/v7` 才声明
  `runs.using: node24`，而 **`upload-artifact@v5` 仍是 node20**；
  `actions-rust-lang/setup-rust-toolchain@v1` 是 composite，内部 pin 的
  `Swatinem/rust-cache` 已是 node24，保持不变。
- CI 新增「Action runtime 必须是 Node.js 24」门禁，扫描所有 workflow 的
  `uses:` 行并拦截已知的 node20 主版本，防止后续改回旧引用。

> 公网数据面仍需刷入 atproxy 2.3.0 修改固件（原 `firmware-29.23.24n_F31_mod`
> 已下线；原厂包见 `firmware-29.23.24n_F31_official`（已下线））。
> 插件侧无法代替模组内部完成 RNDIS / PDN 绑定。

## 1.2.0-r3 (2026-11-04)

配套 F31 固件 atproxy 2.3.0，修复「PDP 与地址都正常、网口却没有下行帧」
时插件侧仍在无效自愈的问题。依据对 `modem.img`（MD 域）的逆向：绑定结果
由 `+EMBIND: %d` URC 上报，D2RM 状态机存在 `state = bind, ignore` /
`action_going` / `can not bind, drop`，属于模组内部状态，主机侧无法修复。

### 数据面判据

- **新增 `net::downlink_unbound()`**：连续 3 轮「本轮主动发过探测包、TX 增长、
  `tx_errors` 不动、`rx_packets` 恒为 0」判定模组侧 RNDIS 未绑定。与原有
  `data_plane_stalled()`（USB 端点 TX 发不出去）互斥，覆盖第三种故障形态。
- **抑制无效自愈**：处于未绑定状态时 `DataGuard` 跳过 USB 复位/重拨分级，
  `NetGuard` 跳过整轮接口重建与双栈重拨，避免实机 `fm350v6` 每约 40 秒
  被刷新一次；任意下行帧出现即自动解除抑制。告警按 300 s 冷却，不刷屏。

### AT 终端

- 「PDP 与路由」新增 `AT+EMBIND?`，标注「仅观测」。实机验证：主机侧下发
  `AT+EMBIND=1,"M-RNDIS",1` 返回 OK、查询变 1，但 `eth2` 的 RX 仍恒为 0，
  故该值不能作为绑定成功判据；真正的绑定必须由固件 atproxy 在模组内部完成。

### 测试

- 新增 3 项 `downlink_unbound` 单测：未绑定形态、出现下行即解除、空闲与
  TX stall 形态不误判。

## 1.2.0-r2 (2026-11-04)

依据 Fibocom《FM350 AT Commands User Manual V2.10》§12.2.1 / §12.2.5 /
§12.2.10，结合实机（FM350-GL，`81600.0000.00.29.23.24`，46011）调试结果，
修复「数据 cid 被 IMS 承载抢占」导致的无 IPv4、网口反复上下线。

### PDP 与拨号

- **新增 IMS 承载识别**：`PdpState` 增加 `bearer_apn` / `bearer_is_ims`。
  判据取 `AT+CGCONTRDP=<cid>` 的第 3 字段 `<apn>`（按点分段识别独立 `ims`）
  与第 10 字段 `<IM_CN_Signalling_Flag>=1`，并兼顾 `AT+CGDCONT?` 本身就写成
  IMS APN 的情况；`AT+CGPADDR` / `AT+CGCONTRDP` 仍是地址与 DNS 的唯一来源。
- **跳过 IMS APN 并重新下发数据 APN**：`modem::dial()` 检测到 IMS 承载后，
  重写 `AT+CGDCONT=<cid>,"<PDP_type>","<数据 APN>"`、去激活、等待 3 s、
  重新激活，让模组按数据 APN 重建 PDN；重建后仍是 IMS 则明确报错，不再
  把 IMS 的 IPv6 当作数据地址。IMS 承载的地址、网关、DNS、MTU 一律不采信。
- **巡检层守卫**：`daemon::dial` 在状态分派最前面拦截 IMS 承载，清理接口
  残留地址后重建数据链路并重新下发网口配置；失败进入 90 s 冷却，避免
  30 s 巡检周期反复重建 PDN。

### 网口与地址

- **抑制 netifd 抖动**：v6-only 会话在 dhcpv6 / ra 模式下，`needs_refresh`
  会持续判 `Absent`，旧逻辑每轮 `apply_after_dial` 都触发一次 ifup。现在
  同一条 v6 地址只下发一次，地址变化或配置失败才重试；回到 v4 会话或未
  激活时清空记忆。

### AT 终端

- 「PDP 与路由」快捷库新增 `AT+CGCONTRDP=1`（查询 IP 地址与承载参数），
  一次可读到 APN、地址/掩码、网关、DNS、IM CN 信令标志与 MTU。
- 已核实 `AT+CGPADDR?` 读形式在本模组回 `+CME ERROR: 5378`，手册仅定义
  执行形式 `AT+CGPADDR[=<cid>]` 与测试形式 `AT+CGPADDR=?`，故不加入快捷库。

### 测试

- 新增单测：IMS APN 分段判据（含 `ctimsnet` 反例）、实机 IMS 承载样本解析、
  数据 APN 承载不误判；`bearer_apn_info()` 抽成纯函数便于回归。

## 文档与固件交付 (2026-11-04)

- **新增** `docs/RNDIS-Analysis-Report.md`：FM350 / F31 29.23.24n 逆向分析全文，覆盖 RNDIS 域归属证据链、
  AP 内核 gadget 能力、md1rom 签名容器结构、国内四大运营商 APN 审计、`atproxy` AT 网关与
  PCIE 禁用链路，以及 NCM 不可行的三重硬阻塞。
- **更新** README「修改版固件」章节：补充 F31 29.23.24n AP + MD 自愈完整线刷包说明与核心结论摘要。
- **更新** `docs/ARCHITECTURE_MIGRATION.md`：新增 §12 固件侧架构边界（AP/MD 双域分工、RNDIS 归属、AT 两层限速、NCM 硬阻塞）及其与 AT 调度器/事务的衔接。
- **更新** `docs/RELEASE_NOTES_F27.md`：补充 RNDIS 域归属技术依据、与 F31 29.23.24n 分支的差异与版本判读、禁止跨分支混刷，以及 APN / AT 并发 / `dipc_config` 假砖 / NCM 四类已知限制的排查指引。
- **固件交付**：`firmware-29.23.24n_F31_mod` Release 替换为完整线刷包（15 个分区镜像 +
  `Scatter.xml` + `download_agent/`），移除 `F31_29.23.24n_MOD_AP.zip`，`SHA256SUMS` 同步重算。
  **该 Release 已下线**，原厂完整线刷包见
  `firmware-29.23.24n_F31_official`（已下线）。
- **MD 域全镜像逆向**：对线刷包 20 个镜像 + AP rootfs 1887 个文件做字符串取证，
  确认绑定逻辑只在 `modem.img`；`docs/RNDIS-Analysis-Report.md` 新增附录
  （`+EMBIND` URC 语义、D2RM 异步状态机、AP 侧普通/framework 双 AT 通道、
  `usb.init` 的 ADB 遗留项），README「修改版固件」章节同步。
- **固件 atproxy 2.3.0**：修复 init 未传 `-c` 导致 UCI 配置全部落空、固定数据
  cid=1、`CGACT?` 裸 OK 用 `CGPADDR` 兜底、`+EMBIND:` URC 视为终态、超时打印
  原始字节、绑定失败先解绑再重绑；重打包 `F31_29.23.24n_MOD_AP_MD.zip` 与
  `fm350-mod-src.tar.gz`，`SHA256SUMS` 同步重算。固件需重新线刷生效。

## 1.2.0-r1 (2026-11-04)

本版以 **AT 优先级调度器**、**异步任务管理**、**优雅关闭** 与 **RPC/前端
全面接入收尾** 为主（参照 luci-app-mt5700 的调度与任务管理设计，按 FM350
的线程模型与实机约束改造，未照搬实现）。

### AT 优先级调度器（`at/queue.rs`，全调用点迁移）

- **五级优先级**：P0 紧急恢复 / P1 用户写（拨号、锁频、短信发送、IMEI、
  AT 透传）/ P2 页面查询 / P3 daemon 巡检 / P4 后台预留。逐调用点显式
  声明（`AtHandle::run(prio, …)` 取代 `with()`），禁止一律最高。
- **同级 FIFO + Priority Aging**：每等 5 s 有效优先级 +1（封顶 P0），
  持续高优先级流量下低级巡检最多 25 s 必获执行，不饿死。
- **每级队列容量上限**（P0:8 / P1:8 / P2:16 / P3:4 / P4:2）：满即快速
  失败（明确错误），不排队堆积。
- **排队超时 + 取消等待**：按优先级给排队预算（P1/P0 60s、P2 15s、
  P3 10s），超时置取消标记、任务从队列清除**不执行**；已开始的执行
  不可取消（半途丢弃破坏半双工会话，与 rt 层语义一致）。
- **事务独占**：拨号链 / 短信发送 / 锁频 CFUN 序列是单个 Job，拿到
  执行权整段跑完才交还串口。
- **队列统计透出**：等待分布（各级）、执行/取消/拒绝计数、最近排队与
  执行耗时，随 `/api/ports` 的 stats 上报。
- 单测覆盖：优先级序 / 同级 FIFO / aging 升级 / 队满快速失败 / 取消
  跳过 / worker 串行与高优先级插队（259 项全绿）。

### 异步任务管理器（`async_runtime.rs`）+ 优雅关闭

- **TaskManager**：六态状态机（Pending/Running/Completed/Failed/
  Cancelled/Timeout）、取消令牌（watch）、创建/开始/结束时刻、结果与
  错误记录。相对 MT5700 两处硬化：**in-flight 硬上限 8，占满明确拒绝**
  （非软淘汰）；**超时区分请求侧放弃与底层操作终止**——Timeout 置态 +
  取消信号后任务体自行收尾，真实结局写回 result/error，绝不谎称已终止。
- **`/api/task/submit`（kind=dial）、`/api/task`、`/api/task/cancel`**：
  拨号等长写操作可异步提交，提交即回 task_id（实测 0.12 s），同步
  `/api/dial` 保留（前端默认交互不变）。ucode 暴露 task_submit/task/
  task_cancel，ACL 同步开放。
- **优雅关闭**：SIGTERM（procd 重启）/ SIGINT → 关闭信号 → RPC 停止
  accept、巡检循环在当前睡眠点退出（500 ms 分片轮询，无 select! 依赖，
  tokio feature 仅加 signal）。实机验证：restart 时日志出现
  「巡检循环退出，fm350d 已优雅关闭」。

### RPC 与前端收尾

- **响应行 = 业务体**（修复双重信封）：新 RPC 层曾把业务体再包一层
  `{id,ok,result}`，前端 `parseRaw` 按旧 CLI 契约解析业务体，取值整体
  偏移一层 → 状态页全字段 undefined 整页离线。现响应行即
  `{"ok":true,…}`，传输层错误才用 `{ok:false,code,error}`。
- 补齐 `/api/set`、`/api/modexec` 路由（此前仅 CLI 本地路径，前端直连
  必需）；`sshbootstrap` 映射修正到 `/api/sshfwd/bootstrap`。
- 修 CLI `set` 的 `json!({key: val})` 裸键名 bug（裸 `key` 是字面量
  "key"，真正的配置键从未落盘）。
- 修 `Readiness` 日志的 `CEREG=Some(2)` Debug 包装（人类可读化）。
- 健康检查布尔解包修复（ping 应答经 expect 解包为布尔，误判 degraded）。

### 性能（实机基准，ImmortalWRT / MT7981）

- newline-JSON RPC 串行 ping 40 次 < 1 s（含每次 fork busybox nc 的
  开销）；6 路并发 ping / ports 各 40 次**零失败**。
- 常驻 RSS ≈ 1.5 MB；线程数 9（事件循环 + AT worker + 看门狗 + 阻塞池）。
- 基准脚本随仓库发布：`scripts/bench_rpc.sh`。

## 1.1.0-r1 (2026-11-04)

本版以 **Tokio 异步事件驱动重构** 与 **实验固件（ImmortalWrt / MT7981 + FM350-GL）
卡死问题修复** 为主：消灭「读不到模块 → LuCI 整个界面拖死」的完整故障链，
后端从阻塞模型迁移到事件驱动模型。

### 架构重构（Rust + Tokio）

- **新增 `rt` 运行时层**：`current_thread` Tokio 事件循环 + 极简异步
  HTTP/1.1 服务器（`rt/server.rs`，替代 tiny_http）。accept、报文读写、
  请求超时预算全部非阻塞，每连接独立 task —— 旧实现单线程串行 accept，
  一个慢请求能把整个 API 队列顶住数分钟。
- **新增 `api/budget` 请求预算**：读类 10 s、写类 ≤85 s（与 CLI/rpcd/
  前端护栏逐级对齐）。到时放弃**响应**但任务照常完成（半途丢弃会破坏
  半双工 AT 会话）。
- **AT 串行改为工作线程 + FIFO 邮箱**（`at/worker.rs` + `at/handle.rs`）：
  替代 `Mutex<Slot>` 锁等待模型。独占、惰性打开、打开熔断、哑口自动改选
  语义逐字保留；持有状态经快照（`SlotView`）对外读取，零阻塞。
- **daemon 巡检循环改为定时器驱动**：各巡检器同步实现原样保留，经
  `blocking_scope` 跑在阻塞池；事件循环在巡检与 API 并发时永不被拖住。
- CLI 一次性命令保持纯阻塞（无运行时开销）；依赖仅增加按需裁剪 feature
  的 tokio，移除 tiny_http，二进制体积持平（≈1.2 MB）。

### 实机卡死修复（完整故障链）

- **哑口改选写回失败死循环（「读不到模块」根因）**：`config.rs` 的
  `at_port` 校验只认 `/` 开头绝对路径，而自动改选写回的是 `usb-` 开头的
  拓扑稳定标识 —— daemon 每 30 s 探测成功一次、落盘失败一次，永远收敛
  不了。现放行 `usb-` 形态（仍拒绝 `ttyUSB1` 这类裸相对名）。
- **稳定标识比对失配（句柄抖动）**：`release_on_change` / `reselect_if_down`
  拿 `current_path()`（解析后 `/dev/ttyUSB3`）与配置原文（`usb-…`）直接
  比较，恒不相等 —— 每 30 s 释放重开串口，把拨号会话反复掐断。现统一
  先 `resolve_stable` 再比较。
- **改选保持窗口**：改选落盘后 120 s 内，携带旧配置副本的排队任务直接
  快速失败，不再逐个撞哑口（每任务 3 × at_timeout），哑口场景收敛时间
  从分钟级降到一次改选周期。
- **`flush()` 全部移除**（= tcdrain）：模组 USB 端点楔死时
  `tty_wait_until_sent` 会在内核里无界阻塞，把 AT 线程永久钉死
  （实机复现）。`write_all` 只进内核缓冲即返回，配合读超时与哑口改选
  自愈。
- **AT 任务看门狗**：单任务超过 95 s（内核级阻塞，Rust 层无法取消）时
  自动对模组 USB 设备做 authorized 复位（`at::port::reset_usb_device`，
  清掉楔死端点的唯一手段）并退出进程，交 procd 重拉自愈。
- **rpcd ucode 三道闸**（`fm350.uc`）：守护存活门（读 pidfile +
  `/proc/<pid>/cmdline`，零 fork，守护不在时亚毫秒返回明确错误）、
  读类 6 s 缓存（轮询不重复 fork）、读类兜底 20 s → 12 s。
  实测：6 路 ubus 并发 + 其他 ubus 调用全程 < 1 s（修复前单调用阻塞
  rpcd 15~90 s，LuCI 整个界面拖死）；守护停止后 `luci.fm350.status`
  0.01 s 返回错误。

### 其他

- UCI 配置里带注释行（`#`）的解析保持兼容（uci 本身忽略注释）。

## 1.0.18-r1 (2026-10-23)

本版以安全加固与实机可靠性为主：修复短信发送、IMEI 守卫绕过与 PDP 重复查询，
并把所有会拼进 shell / AT 指令的配置项纳入写入校验。

### 安全加固

- **IMEI 守卫按行检查**：`AtPort::command` 会把 CR/LF 原样写给模组，
  旧实现只看第一行，`AT\r\nAT+EGMR=1,7,...` 可绕过拦截。现在逐行套用
  放行/拦截规则，任一行命中写形式即拒绝；拦截信息会转义 CR/LF，
  避免多行内容污染日志与前端。
- 配置写入改为**先整体校验、再落盘**：后面的字段非法时，前面的值不会再
  留在 UCI delta 目录里被下一次 commit 顺带生效。
- 新增写入校验：网卡名（`iface` / `iface_v6` / `data_dev`）、`gateway`、
  `netmask`、`apn`、`pdp_type`、`username`、`password`、`auth`、
  `gateway_mode`、`v6_mode`。这些值会被拼进 `ifup`、`ping -I`、
  `uci set network...` 或 AT 引号字符串，禁止空格、引号、分号、`$()`、
  CR/LF 等元字符。
- 短信中心号码改为白名单（可选前导 `+` + 1-20 位数字），堵住
  `AT+CSCA="..."` 的引号/换行注入。
- `/api/sim`、`/api/cfun`、`/api/usbmode` 与 CLI 不再对缺失/非法参数
  静默取默认值：`sim` 仅 0/1，`cfun` 仅 0/1/4，`usbmode` 为 1-255；
  u32 参数溢出直接报错而不是截断。
- ACL：`imei_backup` 从只读组移到写组（它会写 `/etc/fm350/imei.backup`）。

### 修复

- **短信发送**：`AT+CMGS` 的 `>` 提示符不再被普通命令的“等结果码”逻辑
  吞掉。新增 `AtPort::command_prompt()` 与 `wait_result()`：收到 `>` 立即
  写 PDU，`ERROR` / `+CMS ERROR` 直接返回真实原因，不再空等到超时。
- **短信长度**：单条 PDU 的 UDL 只有 1 字节，GSM-7 超过 160 septets、
  UCS2 超过 140 字节时旧代码会把长度截断后照发（内容残缺）。现在直接
  报错并提示上限；收件人号码超过 20 位同样拒绝。
- CLI 转发超时与 rpcd 预算对齐：GET 固定 15 s，POST 收敛到 60-85 s
  （rpcd 读/写兜底分别为 20/90 s），避免 CLI 自己还没超时、rpcd 已把
  同步调用掐断。
- `sms send` 未加引号的多词正文按空格拼接，不再只发第一个词；
  `sms delete` 缺少/非法序号时明确报错。
- 首次安装的 IPv6 骨架在 `ra` / `dhcpv6` 模式下也写入
  `device=@<主接口>`，与运行期 `ensure_iface` 一致，避免 v6 段被 netifd
  当成独立设备而永远等不到 RA/DHCPv6 报文。

### 优化

- PDP 状态查询不再把 `CGDCONT?` / `CGACT?` / `CGCONTRDP` / `CGPADDR`
  各发两遍：第一遍解析时同步记录原始回显，单次 `pdp()` 的 AT 往返减半；
  状态刷新与拨号阶段的多轮地址轮询都受益。
- 新增/更新单测覆盖换行夹带、配置注入、参数越界、短信长度等分支，
  `cargo test --locked` 221 passed。

### 文档

- README 与 1.0.18 行为对齐：UCI 表补齐 `username` / `password` 与 SSH 转发三项，
  标明各字段的写入校验约束，默认 APN 修正为配置文件实际值 `ctnet`；
  CLI 增补 `smsc` / `usbmode`，并说明严格参数校验、转发超时与单条短信长度上限；
  IMEI 章节补充 CR/LF 多行夹带的逐行拦截规则。
- README 功能表与 CI 说明同步：短信改为按序号删除并标注单条长度限制，
  静态门禁覆盖 CRLF、JSON、LuCI JS、Shell 可执行位、版本一致性与 IMEI 不变式。
- `docs/REFACTOR.md` 单元测试计数更新为 221 项。

## 1.0.17-r1 (2026-10-23)

本版新增**拨号成功后强制下发 DNS**，并依据 FM350 AT 手册补齐子网掩码解析。

### 新增：强制 DNS 下发

拨号成功后，插件创建的 `fm350` / `fm350v6` 接口不再被动继承运营商 DNS，
而是下发用户配置的公共 DNS，并置 `peerdns=0` 阻断 netifd 追加运营商地址。

新增 UCI 选项（均可在 LuCI「网络 → FM350 → 设置 → 强制 DNS」中修改）：

| 选项 | 默认值 |
| --- | --- |
| `dns_force` | `1`（关闭后回退为模组/运营商 DNS） |
| `dns4_primary` | `119.29.29.29` |
| `dns4_secondary` | `223.5.5.5` |
| `dns6_primary` | `2402:4e00::` |
| `dns6_secondary` | `2400:3200::1` |

- 主接口 `fm350` 同时携带 v4 + v6 全部四组地址，`fm350v6` 只携带 v6 两组，
  保证纯 v4 / 纯 v6 会话都能拿到可用上游。
- IPv6 关闭或 `v6_mode=off` 时不下发 v6 地址；`dns_force=0` 时保留原有行为。
- 新增 `net::enforce_forced_dns()` 漂移自愈：拨号完成、外部改写 UCI 或
  netifd 重载后自动校验并回写，避免静默回退到运营商 DNS。
- 空值在 LuCI 中表示「跳过该组」，加载时不再被默认值覆盖。

### 优化：按手册解析 `AT+CGCONTRDP` 子网掩码

手册 §12.2.10 规定 `AT+CGCONTRDP` 第 3 字段为
`<local_addr and subnet_mask>`，IPv4 形如 `a1.a2.a3.a4.m1.m2.m3.m4`。
旧代码按 4 段 IPv4 校验，导致掩码被整段丢弃、网关规划只能退回 `/24` 或 `/32`。

- 新增 `addr::parse_contrdp_addr()`，兼容 4 段（旧固件纯地址）、8 段
  （IPv4 + 掩码）、16 段（点分 IPv6）、32 段（IPv6 + 掩码），并拒绝占位地址。
- 网关掩码优先级改为：用户配置 > 模组上报 > 默认值，`AT+CGCONTRDP`
  恢复为有效上下文时同步刷新。
- 新增掩码连续性校验与 5 个解析单测；`cargo test --locked` 212 passed。

### 修复

- LuCI 设置页 `v6_mode` 默认值由 `ra` 修正为 `dhcpv6`，与 UCI 默认保持一致。

## 1.0.16-r1 (2026-10-11)

本版为 1.0.15 系列「模组缺席快速失败 + 稳定路径」的**实机验证修正版**。
1.0.15-r4 的包未成功发布（Release 中仅存 r3），其改动并入本版并补齐实测修正。

### 修复：稳定标识无限递归导致栈溢出（严重）

`resolve_stable()` 调用 `list_ports()`，而 `list_ports()` 为计算 `current`
又回调 `resolve_stable()` —— **互相递归**。实机表现：

```
thread '<unknown>' (23410) has overflowed its stack
fatal runtime error: stack overflow, aborting
```

后果：`fm350d ports` / `fm350d status` 返回空、`rc=-1`，前端拿不到端口列表。

- 拆出 `scan_ports()`（纯扫描，不依赖配置、不解析稳定标识），
  `list_ports()` 在其结果上叠加 `current` / `busy` / `note` 判定，
  `resolve_stable()` 改调 `scan_ports()`，递归链切断。
- `any_fm350_present()` 亦切至 `scan_ports()`（预检处于忙等路径，
  省一次全量扫描）。
- 新增 4 个单测锁死 stable_id 边界（`stable_id_from_real_device_path` /
  `stable_id_differs_per_interface` / `stable_id_rejects_non_usb_bus` /
  `stable_id_handles_short_paths`），单元测试 196 passed。

**实机验证**（基线法：以新二进制就位为日志基线，6 轮 × 8 次调用压测）：
48 次调用全部返回合法 JSON，新增日志 **0 行**，`stack overflow` / `panic`
计数均为 0。

### 修复：模组未识别 / 无模组时 LuCI 卡死（高级配置页拖垮全局）

根因链：rpcd ucode 代理在主循环内**同步**转发后端调用 → 模组缺席时后端
每条 AT 命令等满 `at_timeout`（哑口 10s）或触发改选探测（7 口 × 0.8s）→
高级配置页 `load()` 一次发 5 个调用（含逐口独占探测与 `AT+CFUN?`）→
整条 ubus 通道被堵 20s × N → 全局 LuCI 瘫痪。

- **第 0 层 · 缺席预检**（`route.rs`）：新增 `modem_absent()`，**三态判定**：

  1. 配置的 AT 口路径存在（含稳定标识解析后的真实节点）→ 放行；
  2. 路径不存在且系统内**无任何** Fibocom (2cb7) 候选口 → 返回「模组未识别」，
     亚毫秒快速失败并提示检查 USB / 供电；
  3. 路径不存在但模组**在线**（有 Fibocom 口）→ 返回「AT 口不可用」，并列出
     当前发现的全部 Fibocom 口及其稳定标识，引导改配——避免 USB 重枚举后
     编号漂移造成的静默等待。

  全部 AT 依赖端点（status / info / signal / pdp / cell / lock / at / dial /
  imei / rat / sim / cfun / usbmode / reboot / sms）在命中前两态时不再进入
  AT 串行队列。

  **实机实测**：配置错口 + 模组在线场景由 **894.9 ms 降至 130~139 ms**
  （约 -85%）；不存在的端口 140~160 ms 快速失败；错误文案附带全部候选口
  与稳定标识，可直接照抄改配。
- **第 1 层 · 打开熔断**（`at/mod.rs`）：独占打开失败后进入
  `OPEN_RETRY_COOLDOWN`（5s）冷却，期内直接复述上次错误不撞内核；
  用户改端口 / 自动改选写入新路径时熔断立即失效，新口即时生效。
- **前端解耦**（`api.js` / `settings.js`）：全部后端调用加 `Promise.race`
  超时护栏（读类 30s、写类 95s、modexec 35s），rpcd 异常时页面不再永久
  转圈；高级配置页 `load()` 改为 `ports('0')` 纯 sysfs 只读扫描，移除
  `AT+CFUN?` 阻塞加载——CFUN 开关先按「状态未知」渲染，页面渲染完成后
  异步拉取注入；占用探测仅由「重新探测扫描」按钮显式触发。

### 新增：AT 口稳定路径（udev by-id + sysfs 拓扑双路径）

- `at/port.rs` 新增 `by_id_link()` / `stable_path()`：udev 以 USB 序列号 +
  接口序号命名，USB 重枚举导致 `ttyUSB*` 编号漂移时 by-id 别名仍指向
  同一物理接口。
- **sysfs 拓扑稳定标识兜底**（新增 `sysfs_stable_id()`）：**不依赖 udev**。
  精简固件（ImmortalWrt 默认）常无 udev，`/dev/serial/by-id` 目录不存在，
  by-id 方案在这些设备上零收益。改用内核 sysfs USB 拓扑推导稳定标识，形如
  `usb-usb2-2-1:1.6`（bus + 设备路径 + 接口号），由 `canonicalize` 解析，
  纯内核态、任何固件可用；`resolve_stable()` 负责把配置中的稳定标识还原为
  当前真实节点，`list_ports()` 据此正确标记 `current`。
- **自动改选优先写稳定路径**：`identify_at_port()` 探测成功后经
  `stable_path()` 返回（有 udev 时 by-id，否则拓扑标识），哑口 / 端口消失
  改选不再因编号漂移反复失联。
- `PortCandidate` 新增 `by_id`、`stable`、`interface` 字段，`/api/ports`
  与 CLI `ports` 直接序列化；高级配置页端口下拉以 ★ 标记并列出稳定
  路径选项（标注「稳定路径·无需 udev」），无任何稳定标识时显式给出说明
  占位而非静默留空。

**实机验证**（ImmortalWrt / kernel 6.18.52 / MT7981 + FM350-GL，7 个串口）：
7 口全部获得唯一稳定标识（`usb-usb2-2-1:1.2` ~ `:1.9`），
`ttyUSB3` → `usb-usb2-2-1:1.6` → `current=True` 精确匹配配置端口。

- 未修改 IMEI、NV 项或模组持久化数据。

## 1.0.15-r3 (2026-09-27)

### 新增：模组命令操作台（ADB / SSH 双通道，LuCI 上下发命令）

- AT 调试页「模组 SSH 转发」卡片内新增操作台：通道切换（ADB / SSH）、
  命令输入与输出回显，向模组 shell 下发命令。
- **ADB 通道**：`adb shell` 经 USB 直连模组，不依赖 dropbear；adbd 离线时
  快速失败并提示等待重连。
- **SSH 通道**：经转发链（adb forward → 模组 dropbear）以 `dbclient` 密钥
  免密登录。首次使用点「注入 SSH 公钥」——经 ADB 把 router 侧生成的
  ed25519 公钥幂等写入模组 `/root/.ssh/authorized_keys`（bootstrap），
  规避 root 空密码的交互式认证。
- 所有执行均以 `timeout 15` 包裹（rpcd 代理给 30s），adbd 离线不会挂死
  ubus 通道；命令经单引号强转义拼接，杜绝注入。
- CLI：`fm350d modexec <adb|ssh> <命令>`、`fm350d sshbootstrap`。
- 红线提示已在页面标注：命令在模组内以 root 执行，严禁触碰 IMEI / NV 项；
  后端不做 IMEI 类拦截（shell 命令自由度与 LuCI root 权限同级）。

## 1.0.15-r2 (2026-09-27)

### 修复：socat 拉起假绿（1.0.15-r1 实机实锤）

- 实机 BusyBox 无 `nohup`，`nohup socat ... &` 中后台启动的是 nohup 本身，
  以 "not found" 立即退出 —— socat 从未运行，pid 文件记下死 pid，
  而巡检器乐观置 `socat_running=true`，表现为「状态说运行、端口无人监听」。
- 修复：拉起脚本去掉 nohup（stdout/stderr 已重定向、孤儿由 init 收养，
  无 HUP 来源）；spawn 后强制 `kill -0` 存活性校验，未存活时如实上报
  `socat_running=false` 并给出排查指引。
- 未修改 IMEI、NV 项或模组持久化数据。

## 1.0.15-r1 (2026-09-27)

### 新增：模组 SSH 转发（ADB 通道，默认关闭）

- 守护进程内置 `SshFwdWatch` 巡检器：开启 `sshfwd_enable` 后，自动维护
  `LAN 客户端 → 0.0.0.0:<lan_port> (socat) → 127.0.0.1:<fwd_port> (adb forward)
  → 模组 adbd (USB) → 模组内 dropbear:22` 的转发链，15 秒一轮全幂等自愈
  （ADB 离线等待重连、forward 重建、socat 拉起），模组重启/USB 重插后无需
  人工干预自动恢复。
- **不支持的模组零动作**：`sshfwd_enable` 默认 0；缺 `adb`/`socat`、端口配置
  非法时巡检器只置状态并返回，不产生任何 shell 副作用；关闭态连检测都不执行。
- **端口冲突不抢占**：LAN 端口被旧版独立 fm350-ssh-fwd 等外部进程占用时仅上报
  `port_conflict`，绝不 kill 他人进程；内置 socat 以 pid 文件
  （`/var/run/fm350-sshfwd.pid`）记账，禁用时只停自己拉起的进程。
- **前端不阻塞加载**：AT 调试页新增「模组 SSH 转发」卡片，骨架先上屏、
  `sshfwd` 状态独立请求异步填充，失败只影响本卡片；状态读取走 daemon 内存
  快照（`/api/sshfwd`、`fm350d sshfwd`），秒回，不做任何 shell/adb 动作。
- 配置项：`sshfwd_enable`（默认 0）、`sshfwd_lan_port`（默认 2222）、
  `sshfwd_fwd_port`（默认 2223）；保存时校验端口范围 1-65535。
- 未修改 IMEI、NV 项或模组持久化数据。

## 未发布修复：PDP 失活时清理静态会话残值

- 自动拨号连续失败达到 `net_guard_rounds`（默认 3）后，清理 `network.fm350` 的 IPv4 地址、网关、DNS，以及 `fm350v6` 的静态 IPv6 地址/DNS 和插件生成路由段；提交后保留 netifd 接口骨架，并 `ifdown` 两栈，避免无卡开机继续应用上次拨号地址。
- 净化后自动重拨退避 300 秒；PDP 成功恢复时立即解除退避。`net_guard` 第 2 级重拨连续失败达到同一门槛也会触发净化，并避免同一轮双栈重复重拨。
- 状态/拨号页面的会话 IP、DNS 直接取自模组 PDP 字段，仅在 PDP 激活时展示；状态页不再把主机内核静态残值当作会话地址。
- 未修改 IMEI、NV 项或模组持久化数据。

## F22 embind7（rootfs 固件，独立于插件版本号）—— 当前交付

以 **embind4** 为基线干净重做，集成 embind5/embind6 的全部功能，并补三处改进。
产物 `fm350-f22-root-embind7.squashfs`，20979712 B，md5 `b97e07eb5044b4bb0f23a34878976d8a`。

### 携带功能

- **LuCI 可访问**：植入 `lucihttp.so` / `ubus.so` / `uci.so` 与 `liblucihttp.so.0.1`、
  `libubus.so.20230605`、`libubox.so.20230523`、`libblobmsg_json.so.20230523`、
  `libjson-c.so.5`；`/etc/config/luci` 去掉非法的连字符键名；新增
  `/etc/init.d/luci-compat`（START=18）建 ubus socket 兼容软链。
- **dropbear 开机自启**：`S95dropbear` / `K10dropbear` 使能链接写入 rootfs。
- **ADB 通道自愈**：`start_usb.sh` 超时不再 `exit 0`，仍绑定 UDC 并重试 5 次 +
  adbd 兜底；`usb.init` 的 dipc 早退分支回退为 USB 自动模式 1；`zadb-guard` 守护。

### 相对 embind6 的改进

1. `zadb-guard` 由「自检一次」改为**后台循环**：每 120 s 一轮、最多 5 轮，
   UDC 一旦绑定立即停止重启动作（幂等）。
2. 新增 `/etc/usbdiag_collect.sh` + `/etc/init.d/usbdiag`（START=17）：把
   `dipc_config`、`pcie_link_state`、`aplog_usb_port`、gadget 目录、UDC 值、
   `dipc_mode`、`adbd_usb` 实例数、functionfs 挂载写入
   `/tmp/usbdiag.log` 与 `/overlay/usbdiag.log`。
3. `start_usb.sh` 在等待前/等待后/绑定后各采集一次诊断。

改进 2/3 用于直接回答核心悬案：**`aplog_usb_port` 是否为 `1 0`**、
`usb.init` 究竟执行到哪一步。ADB 一旦恢复即可 `cat /tmp/usbdiag.log` 取证。

### 为什么可以放心加回功能

embind5/embind6 曾因刷入后 ADB 不可用而回退。但回退到 embind4 后复测证实
**同一份已通过验收的 embind4 同样 offline**，故 ADB 故障与 rootfs 内容无关；
把功能加回来不会让情况更糟。

### 校验

- 相对 embind4：**改 3**（`etc/config/luci`、`etc/init.d/usb.init`、`etc/start_usb.sh`）、
  **增 13**、**删 0**；`/lib` 原生库 md5 全 SAME；`adbd_usb` / `atproxy` / `dropbear` 未变
- 8 项功能断言全过；全部脚本 `sh -n` 通过；启动链排序
  `S17usbdiag → S18luci-compat → S90usb.init → S95dropbear → S99zadb-guard`

## F22 embind6（rootfs 固件，独立于插件版本号）—— 已回退

**已回退。** 刷入实机后 ADB 通道仍不可用（`adb devices` 恒 `offline`；USB 枚举
次数停在 3 次，UDC 绑定从未触发）。当前基线回到 embind4。以下内容仅作排查记录保留。

**归因修正**：回退到 embind4 后复测，**adb 同样 offline**（描述符与 embind5/6
完全一致）。embind4 是历史上 adb 验收通过的版本，因此 embind5/embind6 相对它的
内容改动**均不是根因**；故障域已从 rootfs 内容移出，落在模组侧持久状态上。
完整分析与后续建议见 README「embind5/embind6 回退说明」。

**修复刷入后 adb 恒 offline**（rootfs 层修复，非插件代码）。基线回退到用户实测
正常的 **embind4**，在其上叠加 embind5 的 LuCI/dropbear 修复与本次自愈改动。

### 修复

- **`etc/start_usb.sh` 超时放弃 UDC 绑定**：原版轮询
  `/sys/module/mtu3/parameters/aplog_usb_port` 等 `1 0`，100 秒超时后 `exit 0`，
  永不执行 `echo 11201000.usb > /config/usb_gadget/g1/UDC`；UDC 不绑定则
  `adbd_usb` 挂在 functionfs 上永远等不到激活。改为等待上限 180s、
  超时仍绑定、绑定后自检并重试 5 次、末尾兜底检查并补拉起 `adbd_usb`。
- **`etc/init.d/usb.init` dipc 早退**：`dipc_mode` 取自
  `/mnt/vendor/nvdata/md_cmn/dipc_config`，nvdata 被清空时该值为空会直接
  `exit 0`，整个 AP gadget 不创建。改为回退 USB 自动模式 1，保留 PCIe 已连接
  时的原有退出分支（正常路径行为不变）。
- **无开机自检**：新增 `etc/adbd_guard.sh` + `etc/init.d/zadb-guard`
  （`S99zadb-guard`，字典序排在 `S99usb.init` 之后），开机 120s 后自检，
  UDC 未绑定则重启 usb.init、`adbd_usb` 缺失则重新拉起。

### 判定依据

主机侧 USB 描述符为 `manufacturer=Fibocom Wireless Inc.` /
`product=FM350-GL` / `bcdDevice=0.01`，而 `usb.init` 成功建 gadget 会写入
`Mediatek` / `mt6880` / `0x0223` —— 一条都不匹配，证明 AP 侧 gadget 从未绑定
到 UDC。已排除：镜像超容量（`mtd31` 32 MiB vs 镜像 20 MiB）、bootloop
（10 分钟时间序列无重复枚举）、embind5 内容破坏 adbd（embind4→embind5 diff
仅 `etc/config/luci` 变更 + 纯新增，0 删除，原生库 md5 一致）。

### 红线

`/lib` 原生库（libuci / libubox / libubus.so.20210603 / libblobmsg_json）
不得覆盖。构建脚本内置 md5 断言；embind4→embind6 diff 实测全部 SAME。

## F22 embind5（rootfs 固件，独立于插件版本号）—— 已回退

**已回退。** 同 embind6：刷入后 ADB 通道不可用，当前基线回到 embind4。
以下内容仅作记录保留。

**LuCI 可访问 + dropbear 开机自启固化**（rootfs 层修复，非插件代码）。

### 修复

- **`/cgi-bin/luci` 502**：固件缺 LuCI Lua 绑定与依赖库，植入
  `lucihttp.so` / `ubus.so` / `uci.so` 及 `liblucihttp.so.0.1`、
  `libubus.so.20230605`、`libubox.so.20230523`、`libblobmsg_json.so.20230523`、
  `libjson-c.so.5`。
- **`/cgi-bin/luci` 500（`unable to find section 'main'`）**：原厂
  `/etc/config/luci` 含 `option resource-prefix`，连字符在 UCI 名称里非法
  导致整个文件解析失败；改写为 `mediaurlbase` / `resourcebase`。
- **ubus socket 路径不兼容**：新增 `/etc/init.d/luci-compat`（START=18），
  开机建 `/var/run/ubus/ubus.sock → /var/run/ubus.sock`。
- **dropbear 重启不自启**：`S95dropbear` / `K10dropbear` 使能链接写入 rootfs
  （板端 `enable` 在本固件不跨重启）。

### 红线

固件 `/lib` 原生库（libuci / libubox / libubus.so.20210603 / libblobmsg_json）
不得覆盖——`rpcd`、`netifd` 动态依赖它们。构建脚本内置 md5 断言。

## 1.0.14-r4

**数据面自愈两级修复**：stall 判据补「冻结」形态、新增 USB 端点复位自愈级、
PDP 回落判据修正。源于 FM350-GL 实机排障：数据面全哑后 `net_guard` 一路升到
第 7 级全部无效，而 `data_guard` 全程零日志——自愈体系在该故障上整体失效，
逐条归因如下。

### 背景（实机故障链）

USB RNDIS 数据端点 halt → usbnet 反复 URB 失败（`tx_errors` 累积至 787）→
`netif_stop_queue` 队列永久停止 → ARP 请求发不出 → 网关解析不到 MAC →
回退 onlink 无网关 → 每个公网 IP 都依赖直发 ARP → 彻底不通。

### 修复

- **`data_plane_stalled` 漏判「冻结」形态**（`net/probe.rs`）：旧判据只认
  「tx_errors 涨而 tx_packets 不动」（挣扎期，形态 A）。队列被永久停止后
  `tx_errors` 也停止增长，两计数器**同时冻结**（实机：tx=1 / rx=0 /
  tx_err 冻结在 787，30 秒零增量）——此时旧判据恒为 false，故障最严重的
  阶段反而检测不到。新判据增加冻结形态（B）：`probe_sent && tx_packets
  不动 && tx_errors 不动`。`data_health()` 新增 `probe` 参数，观测时先发
  一个 ICMP 制造**确定的发包尝试**，把「发了但包没进 xmit」从「链路空闲」
  中区分出来；自愈后取基线用 `probe = false`，避免把恢复窗口内的正常静默
  误判成冻结。
- **自愈体系缺「USB 端点复位」级**（`net/heal.rs` 新增 `reset_usb_data_dev`，
  插入为 data_guard 第 1 级）：原有三级（`ip link down/up` / 重拨 /
  重启模组）都不在 USB 驱动层，对端点 halt **结构性无效**——实机 bounce
  反复执行后 `tx_errors` 仍涨到 787。新动作按 netdev 反查 USB 接口与驱动，
  `unbind` → 至多重试 3 次 `bind`，自动识别 netdev 改名并同步 uci
  `device`，最后 `ifup` 交回 netifd。data_guard 分级更新为：
  **USB 端点复位 → 网卡复位 → 重拨 → 重启模组**（第一级取「最对症」而非
  「代价最小」——跳过它会让故障一路升级到重拨乃至重启模组，而 PDP 与射频
  本就是好的，白白断网且仍然修不好）。
- **PDP 回落判据依赖「CGCONTRDP 是否有返回行」**（`modem/pdp.rs`）：FM350
  的 `AT+CGACT?` 只回 OK、**不列 `+CGACT:` 行**（模组方言），`cgact_state()`
  恒返回 `None`，回落分支是 FM350 上的**常态路径**而非异常兜底。旧判据用
  `contr_present`——但 CGCONTRDP 在上下文去激活后**照样返回行**（只是地址
  字段为空串），等于把「已去激活 + 残留死地址」误判为激活，`dial()` 随即
  在「已激活且已有地址」处短路、永不下发 `AT+CGACT=1`。改用 CGCONTRDP 的
  **地址字段非空**作回落来源（实机验证：去激活后为空串）；CGPADDR 同样会
  回残留地址，不单独采信。判不出的最坏后果是多拨一次，方向安全。
- **编译期漏导出修复**（`rust/src/net/mod.rs`）：`reset_usb_data_dev` 未纳入
  `pub use heal::{...}`，而 `daemon/guard.rs` 的第 1 级自愈按 `net::` 前缀调用
  它 —— 编译期直接 `error[E0425]: cannot find function reset_usb_data_dev in
  module net`，`cargo build` 返回 101，OpenWrt 在
  `package/luci-app-fm350/compile` 判红。heal 的其余公开函数本就在该导出列表
  内，属新增函数时的漏项，已补齐。

### 实测边界（重要，防止误期待）

本次实机故障最终未被软件手段救回，以下结论留档：

- `AT+CFUN=0/1` 只切射频（CFUN:4），**USB 不重新枚举**（Dev# 恒为 3）；
- `AT+CFUN=1,1` 在该固件上同样**不触发 USB 重枚举**（dmesg 无新枚举事件），
  仅做协议栈复位并重拨（PDP 换址成功）；
- 驱动 unbind/bind 能清主机侧状态（ARP 由 FAILED 变 INCOMPLETE，说明请求
  已发出），但模组侧 RNDIS 仍不收发帧（rx 恒 0）——故障在模组侧 function，
  剩余手段只有整机重启或物理断电重上电；
- PDP 每次重拨都会换 IP（10.5.85.38 → 10.5.51.211 → 10.31.228.114），
  **验证与诊断脚本严禁硬编码网关**，必须按当前地址动态推导。

### 测试

`cargo test` 174 通过；新增冻结形态判定测试
`stalled_detects_frozen_queue_when_probe_sent`，并扩展空闲 / 挣扎用例的
`probe_sent` 维度。

## 1.0.14-r3

**APN 保存页报错修复**（rpcd ucode 层，无需更新 daemon）。

### 修复

- **保存 APN 后页面报错（`fm350.uc` dial 方法）**：前端拨号总是携带
  UCI 中的 APN（`api.dial(uci.get(...))`），代理层把命令拼成
  `fm350d set apn X && fm350d dial` —— `set` 与 `dial` 各自输出一段
  JSON，两段直排后前端 `JSON.parse` 直接抛错，页面表现为保存失败。
  现拆开执行：先单独 `set apn`（失败立即返回、不带旧 APN 继续拨），
  成功后只回传 `dial` 的单段 JSON。
- **UCI/daemon APN 一致性定案（无需修复）**：daemon 主循环每轮重新
  `config::load()` 读 UCI（源码注释明示「用户在 LuCI 改的参数下一轮
  即生效」），`set apn` 落盘后巡检自动跟上；CLI `dial` 亦按调用时
  最新 UCI 组装 payload。不存在快照漂移路径。

## 1.0.14-r2

**空 IMEI 模组写入修复 + 拨号在线自恢复**（实机维修场景验证）。

### 修复

- **空 IMEI 模组无法写入（`imei.rs`）**：`write()` 会先备份当前值，而
  `read_raw` 把模组的 `+EGMREXT: ""`（空串）判为「解析失败」直接报错 ——
  空 IMEI 模组（正是最需要写入的维修场景）永远走不到写入命令。现拆出
  `read_raw_text`：模组**明确应答空值**时原样返回（备份空值即有效的状态
  记录），只有完全无响应/无法识别才报错。
- **写入后回读为空的提示（`imei.rs`）**：EGMREXT 写入需**模组重启后**
  才在射频/网络侧生效；回读为空时结果中附带明确提示（重启模组后复查），
  不再是无声的空值。
- **拨号在线自恢复（`modem/pdp.rs`）**：模组重启后常停留在飞行模式
  （CFUN=4），此前拨号前置体检只会失败时报告、从不恢复，守护死循环
  「模组未在线」。现 dial 入口检测 CFUN=4 时自动 `CFUN=1` 并限时
  60 s 等待注册（CEREG 1/5），超时回落原报错路径。
- **EIF 拦截改为精确前缀（`at::urc`，实测发现）**：LineGate 原按
  `+GT` 宽匹配截流 —— 但这台模组的**原生固件自己就发 `+GT` 前缀 URC**
  （实测 `+GTDNS`：DNS 变化通知，且 `AT+GTDNS` 查询响应行同前缀），
  宽匹配把查询响应一并吞掉，导致巡检 DNS 恒为空（`dns:[]`）、并把
  75+ 条原生 URC 误计入 EIF malformed。现只精确匹配 5 类 EIF URC
  （`+GTNORA/+GTIFMTU/+GTIFST/+GTIFADDR/+GTIFEVT`），`+GTDNS` 放行，
  DNS 解析恢复。`/api/eif` 新增 `last_malformed` 字段（最近一条被拒
  原文，截断 160 字符），作为后续适配 atproxy/固件输出差异的观测窗口。
- **默认 APN 调整为 `ctnet`**（1.0.13 内联变更，此处归档）：电信侧会把
  自定义 APN（如 cmiot5g）透明重映射为 ctnet。

### 实测记录（Airpi AP3000M）

- IMEI 由空写入 `490154203237518`（Luhn 通过），模组重启后回读保持，
  重新注册后新会话取得新 IPv6 地址（`::1`）。
- `+CGPADDR` 对 IPv6 返回 **16 字节点分十进制**形式
  （如 `0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.1` = `::1`），
  第二字段（IPv4）为空即核心网未分配 —— 插件解析行为正确。

## 1.0.13-r2

**哑口自愈与 LuCI 卡死防御**：修复「插件读不到 FM350 模块（信息全空）」
与「打开插件页面导致 LuCI 整个 Web 管理界面卡死」两个问题。

### 根因（实机取证：Airpi AP3000M / FM350-GL，USB VID 0e8d:7127）

1. **rpcd 调用点双前缀（实测新发现）**：`fm350.uc` 的方法调用写的是
   `exec('fm350d status')`，而 `exec()` 内部又拼接 FM350D 绝对路径前缀，
   实际执行变成 `/usr/sbin/fm350d fm350d status` —— CLI 把 "fm350d" 当
   未知子命令，打印 usage 以退出码 2 结束。前端拿到 usage 文本而非
   JSON，JSON.parse 失败后**所有字段显示为空**（「读不到模块」的第二个
   独立根因）。修复：`exec()` 拼接前剥掉重复的 `fm350d ` 前缀。
2. **AT 口指向哑口**：模组在 RNDIS+AT 模式下导出 7 个 ttyUSB
   （DIAG / GNSS / AT / MODEM / log ...），只有真正的 AT 口才应答命令。
   USB 重枚举或换形态后 tty 编号漂移，配置里的 `/dev/ttyUSB1` 变成
   「节点存在但永不说话」的哑口。原设计「路径仍在时不切换」对这种
   失效无能为力：每条 AT 命令等满 `at_timeout`（10 s），一轮巡检
   20+ 条 = 数分钟，且巡检全程持有 AT 互斥锁。
3. **锁无超时 + 同步转发链**：API 请求无限等锁；CLI 经 daemon 转发的
   读超时长达 60 s；rpcd ucode 在 rpcd 主循环内**同步** `fs.popen` 执行
   CLI。三者叠加：后端锁住多久，rpcd 就堵多久 —— LuCI 登录、session、
   uci 等所有 ubus 调用全部排队，整个 Web 管理界面瘫痪。

### 修复

- **哑口自动改选（`at::AtHandle`）**：`command()` 全程零字节应答时累计
  `silent_streak`（收到任何数据清零）；连续 3 条（约 30 s）判定端口失联，
  自动探测仍应答 `AT` 的 Fibocom 候选口并写回 UCI（复用 `identify_at_port`，
  与「路径消失改选」同一机制）。探测失败进入 60 s 冷却，避免模组离线时
  每轮白探测。实测：`/dev/ttyUSB1`（哑口）→ 自动改选 `/dev/ttyUSB3`（实测
  应答 `AT OK` 的 AT 口）。
- **锁获取上限（`at::AtHandle::with`）**：`Mutex::lock()` 改为限时
  `try_lock` 循环（3 s），超时返回「AT 会话忙」明确错误 —— API 侧永不再
  无限排队。
- **CLI 读类超时收敛（`cli.rs`）**：读类（GET）经 daemon 转发的读超时由
  60 s 收敛到 15 s；写类（POST，拨号全流程）保留长超时。
- **rpcd 兜底 timeout（`fm350.uc`）**：所有 CLI 调用包 `timeout`（读类
  20 s / 写类 90 s），后端无论怎么卡，rpcd 单次调用最多占用 20/90 s，
  Web 管理界面绝不再被永久拖死。
- **改选后中止当前操作（`at::AtHandle::with`）**：哑口确认后无论本次
  探测是否成功改选，旧口上的响应一律按错误返回，巡检/拨号立即结束本轮
  —— 下一轮重新读配置，已改选则直接用上新口（避免长流程在哑口上继续
  跑完数十秒的超时链）。
- **默认 APN 调整为 `ctnet`**：电信侧会把自定义 APN（如 cmiot5g）透明
  重映射为 ctnet，直接按实际生效值配置。

### 防御层次

```text
第 1 层  哑口自动改选     根治：端口失联 30 s 内自动换到应答的 AT 口
第 2 层  锁获取上限 3 s    API 快速失败，不再排队堵死
第 3 层  CLI 读超时 15 s   转发超时快速回落本地直连
第 4 层  rpcd timeout      最终兜底：任何后端故障不再拖死 LuCI
```

## 1.0.12-r2

**串口枚举与 CI 修复**：修复「LuCI 设置页 AT 端口选择扫描不到系统已有
`/dev/ttyUSB*` / `/dev/ttyACM*`」问题，并把 CI 恢复到全绿。

### 修复

- **三源合并枚举（`at::port`）**：候选串口来源由单一 `read_dir("/dev")`
  升级为 `/sys/class/tty`（内核注册表，权威）+ `/dev` + `/dev/serial/by-id`、
  `/dev/serial/by-path`（udev 链接）三源合并去重（BTreeSet，字典序）。
  设备只要被内核注册就一定能被枚举到，不再受 devtmpfs 节点滞后/缺失影响；
  任一来源异常（目录不可读 / 链接悬空）不影响其余来源。
- **sysfs 属性读取加固（`at::port::find_usb_attr`）**：`/sys/class/tty/<name>/device`
  链接缺失或悬空（`canonicalize` 失败）时回退到 class 目录自身解析；
  向上遍历深度 6 → 8，兼容深嵌套平台设备树。保证 VID/PID/厂商描述在任何
  内核布局下都能取到，Fibocom 端口识别与排序不再失真。
- **节点缺失如实标注**：sysfs 已注册但 `/dev` 节点暂缺（热插拔瞬间）时，
  跳过独占探测并标注「设备节点缺失（等待模组重新枚举）」，不再误报为
  「被占用」。
- **daemon 代理短超时（`cli`）**：`via_daemon` 增加显式 `read_timeout`
  参数；`fm350d ports` 改走 2 秒短超时，daemon 存在但不响应时本地扫描
  立即接管，消除最长 60 秒白等导致的「扫描不到/页面转圈」。
- **rpcd 绝对路径（`fm350.uc`）**：后端调用统一改为
  `/usr/sbin/fm350d` 绝对路径，消除 rpcd 环境 PATH 不含 /usr/sbin 时
  全部接口静默失败的问题；失败时返回明确错误文本。
- **前端诊断横幅（`settings.js`）**：端口扫描失败或为空时，在 AT 串口管理
  区显示显式诊断与排查指引，不再静默留下空下拉框。
- **构建依赖收敛（`Cargo.toml` / `Cargo.lock`）**：`serialport` 关闭默认
  `libudev` 特性（本项目端口枚举走自研 sysfs 扫描，从不调用
  `available_ports()`），移除 `libudev` / `libudev-sys` / `pkg-config`
  系统库依赖，无 libudev 环境（OpenWrt musl 等）可直接编译。
- **CI 修复**：移除 `daemon::gt` 未使用的 `SystemTime` / `UNIX_EPOCH`
  导入（`RUSTFLAGS=-D warnings` 下编译失败）；补齐 1.0.12-r1 版本段，
  恢复「版本号与 CHANGELOG 一致」门禁。

### 新增

- `at::port` 新增 3 项单元测试：多来源合并去重与过滤、空来源不 panic、
  悬空 `device` 链接回退读取。

## 1.0.12-r1

**EIF 兜底增强**：适配 F22 语义代理（f22-atproxy，随修改版 root.squashfs 提供）的
`+GT*` URC。**这是纯增强，不是依赖** —— 未刷修改 rootfs 的设备上永远没有
`+GT*` 事件，主线（拨号巡检轮询 `AT+CGPADDR` 核对地址并下发）行为与 1.0.11
完全一致；保证「没刷修改固件的也能正常用」。

### 新增

- **AT 读取路径 URC 拦截（`at::urc`）**：`AtPort` 的全部下行字节经过行分割
  过滤器（`LineGate`），`+GTNORA` / `+GTIFMTU` / `+GTIFST` / `+GTIFADDR` /
  `+GTIFADDR4` / `+GTIFADDR6` / `+GTIFEVT` 行被截流入事件队列，不再混入命令
  响应；跨 read 分片的 URC 行按字节缓冲正确闭合。字段解析做严格字符集校验
  （地址逐段验数字、动词只允许 `[a-z0-9_]`），畸形 `+GT` 行一律吞掉并计数，
  绝不透传。
- **EIF 兜底加速巡检（`daemon::gt`）**：收到 `ipadd` / `ipdel` / RA 缺失事件时，
  把下一次巡检的睡眠压到秒级（冷却 60 秒防事件风暴），让拨号巡检尽快用
  `AT+CGPADDR` 复核地址并按需重新下发 —— 「保证能配置正确的 V4」由主线判定
  逻辑保证，EIF 只负责让它更快。加速动作完全复用既有巡检，不引入新写路径。
- **EIF 状态接口 `/api/eif`**：暴露事件计数、最近事件动词/cause、模组侧
  V4/V6 地址快照、畸形行计数等（`GtState`）。
- **新配置项 `eif_guard`**（默认 `1`）：关闭后守护不消费 EIF 事件、不加速。

### 说明

- EIF V4 地址仅作状态展示与触发信号，**不直接写入接口**：模组侧 netif 地址
  与本机 WAN 地址不是同一回事，直接照抄会配错。配置主线是拨号巡检的
  `AT+CGPADDR` 判定 + `ensure_iface` 下发。
- f22-atproxy 的 URC 输出格式与 EIF 地址块布局（tag 0x810c/0x810e，条目
  20 字节、地址在偏移 4）见 `f22-atproxy/README.md`。

## 1.0.11-r1

基于 F22 原厂固件（OpenWrt AP 域 + MOLY MD 域）逆向结果的**后端重构与缺陷修复**。
页面路径、UCI 配置项、依赖与安装结构零改动；产物仍为单一静态二进制 `/usr/sbin/fm350d`。
IMEI 相关代码仅做字面量集中与审计出口更名，逻辑零改动。

### 修复

- **fm350v6 接口频繁重启**：旧判据要求「模组侧 `AT+CGPADDR` 上报的地址必须出现
  在接口地址列表里」，而 dhcpv6（odhcp6c IA_NA）与 ra（内核 SLAAC）两种模式下
  该判据恒为真，于是每个巡检周期都命中一次 `ifup fm350v6`，刚拿到的租约立刻被打断。
  现改为：仅 `static` 模式才比对地址相等（`needs_refresh`），其余模式只看
  「接口上有没有全局地址」。
- **默认（ra）模式拿到的 IPv6 不对**：两处根因修正。
  1. 旧实现把「既非 static / dhcpv6 / off」的一切取值（含空值、拼错的值）统统
     判成 ra；现在 ra 仅在显式配置 `v6_mode=ra` 时启用，未识别取值回落 `dhcpv6`。
  2. 旧实现在被动等 RA 失败后把 `AT+CGPADDR` 的地址静态写成 `/128`。逆向证实
     原厂上报 IPv6 时**一定带前缀长度**（MD 侧 `AT+EIF=<netif>,"ipadd",2,"<v6>/%lu"`、
     AP 侧 netagent 的 `ipv6PrefixLength`），且该命令在去激活后仍返回上一轮残留
     地址。现在 RA 失败改为**主动索取**（照抄原厂 `mtk_netagent` 的硬动作：写
     `/proc/sys/net/ipv6/conf/<dev>/router_solicitations` 触发内核发 RS，5 轮 x 3 s），
     索取未果则如实记录并跳过本轮，不再写入错误的 `/128`。
- **LTE 下 SINR / 频段 / 带宽恒为空**：`AT+GTCCINFO?` 的每一行都以 `+GTCCINFO:`
  开头，而旧解析在处理前就把所有该前缀的行跳过——服务小区信息从未被解析过。
  现在先剥前缀再解析，并只取 `1`（服务小区）行，忽略 `2`（邻区）行。
- **`+CME ERROR` 被当作取值**：`AT+GTSENRDTEMP?` 在传感器不可用时回
  `+CME ERROR: phone failure`，旧解析把整段错误文本当成温度返回。现在
  `+CME ERROR` / `+CMS ERROR` / 裸 `ERROR` 一律视为空值。

### 变更

- **后端按职责拆分模块**（源码层拆分，产物不变）：`at`（端口独占与解析）、
  `modem`（AT 业务语义）、`net`（主机侧网络）、`daemon`（巡检编排）、`api`
  （本地 JSON 服务）、`sms`（PDU 短信）、`imei`（写号守护）、`cli`（命令行）。
  守护主循环从 600 行单函数拆为拨号 / IPv6 / 参数签名 / 数据面 / 连通性 /
  接口冲突 / AT 口七个独立巡检器，全部逻辑均有单元测试覆盖（159 项）。
- 所有日志收敛到统一出口（仍写 stderr，格式与此前逐字一致）。
- 拨号失败时补充 `AT+EMBIND?` 数据通道体检：绑定落在 `M-CCMNI`（数据进了模组
  自身）时错误信息会明确指出，不再让「拨号成功却拿不到地址」只能靠猜。

### 说明

- 前端、rpcd ucode 插件、uci-defaults、init 脚本未改动；`v6_mode` 默认值仍为
  `dhcpv6`（与 1.0.10-r2 一致），本次修复的是**显式选择 ra 模式**时的行为。

## 1.0.10-r2

连接保活与 IPv6 默认策略的强化：把「拿到地址」推进到「真正可用且持续保活」，
基于 FM350-GL 实机（ImmortalWrt SNAPSHOT，蜂窝 RNDIS 数据通道）的拨号全链路
验证结果落地。IMEI 相关代码零改动。

### 新增

- **公网连通性保活（net_guard，默认开启）**：IPv4 与 IPv6 各自独立向公共 DNS
  发 ICMP 探测（绑定数据网卡发出，不受多 WAN 默认路由干扰；v4 探测
  `223.5.5.5` / `119.29.29.29`，v6 探测 `2400:3200::1` / `2402:4e00::`）。
  此前「PDP 激活、接口有地址有路由」即判定在线，运营商侧承载异常时（模组仍
  代理 ARP、CGPADDR 仍有值）整条链路静默死亡且无人恢复。现连续
  `net_guard_rounds`（默认 3）轮全部目标不可达才按栈执行恢复：
  - IPv4：第 1 级 ifdown/ifup 主接口（netifd 重新下发地址/路由，不触碰 v6
    子接口与数据网卡链路）；无效后第 2 级去激活重拨（双栈 PDP 重建）。
  - IPv6：仅做 v6 子接口级恢复（dhcpv6 模式即重启 odhcp6c 重新 SOLICIT）；
    **v6 单独故障绝不重拨**，双栈同时不可达才升级重拨 —— 两栈判定完全独立，
    任一栈异常不误杀另一正常栈。
  - 每栈 300 s 恢复冷却，日志只在状态翻转与恢复动作执行时打印，限频防刷屏。
  - 配置项：`fm350.main.net_guard`（默认 `1`）、`fm350.main.net_guard_rounds`
    （默认 `3`）。

### 变更

- **IPv6 默认取址方式改为 `dhcpv6`**（原 `ra`）：实机验证蜂窝接口进 WAN 区后
  内核 `forwarding=1`，`ra` 模式依赖的 `accept_ra=2` sysctl 在 USB 复位等场景
  会回退为丢弃 RA 的默认值；`dhcpv6` 模式由 odhcp6c 在用户态收发 RS/RA 与
  DHCPv6，天然不受影响，且 `extendprefix=1` 可把 `/64` 委派给 LAN。仅影响
  新装默认值与首装接口骨架形态；已有配置与运行时未识别取值的处理不变。
- 首装 `uci-defaults` 接口骨架按 `v6_mode` 预置对应 proto（`dhcpv6`/`ra`/
  `static`），不再一律预置 `static` 后靠守护校正。

## 1.0.10-r1

后端拨号与网络下发链路的一轮集中修复（对接 v1.0.9 之后全量代码审查的落地），
**不改配置格式**，安装后无需重新配置。

### 修复

- **IPv6-only 会话不再卡死**：拨号成功后只要取得任一地址族即视为成功并完成网络
  配置；纯 v6 会话此前会被「必须有 IPv4」的门槛挡住，守护在激活状态下无限空转。
  两族皆空时连续 3 轮自动去激活重拨。
- **首装防火墙登记立即生效**：wan 区登记此前只 commit 不 reload，fw4 运行态不
  更新，首次安装后内网无 NAT；现在有变更时 commit 后立即 reload 防火墙。
- **网关下发给真实值**：优先采信 `AT+CGCONTRDP` 上报的网关（运营商真实网关并不
  总是同网段 `.1`）；ARP 实测移到地址落进内核之后（原固定 500 ms 等待经常在地址
  就绪前探测、必失败导致误回退）；网关不在掩码内时自动补 `<gw>/32` 主机路由。
- **ra / dhcpv6 模式下不再安装压制性 v6 默认路由**：旧版无条件直写
  `metric <metric>` 的设备路由，直接压过 RA（1024）与 odhcp6c（512）下发的路由；
  现在只有 static 模式才直写，且巡检会清理历史残留。
- **关闭 IPv6 真正生效**：`ipv6=0` 或 `v6_mode=off` 时拆除 fm350v6 骨架、摘掉
  防火墙登记、不再创建接口（此前只是停止刷新，骨架一直残留）。
- **服务停止不再误拆接口**：`/etc/init.d/fm350d stop` 不再执行 hangup —— 配置
  变更触发的 reload 或系统关机会把接口 section 的删除持久化进闪存，
  `auto_dial=0` 的设备重启后接口骨架再也起不来；显式断链改由 LuCI 拨号页、
  CLI `fm350d hangup` 或包卸载钩子完成。
- **拆除接口后同步 netifd**：teardown 后补 `ubus call network reload`，
  消除「ubus 仍列出、UCI 已删除」的幽灵接口。
- **AT 口失联自愈**：模组重启 / USB 重枚举导致 tty 路径消失且连续 3 轮打不开时，
  自动探测仍应答 AT 的 Fibocom 串口并改写配置（仅在路径已消失时切换，防误选）。
- **PAP/CHAP 鉴权真正下发**：LuCI 一直提供 auth/username/password 三项配置，
  此前从未下发到模组；现在拨号前下发 `AT+CGAUTH`，`none` 时显式清零，
  避免模组记住上一会话的凭据。
- **DNS 修正**：保留 `AT+GTDNS` 返回的 IPv6 DNS（旧版整行丢弃）；下发后校验
  UCI 实际写入，缺失即报错；换 APN 后旧 DNS 不再残留（空则清除）。
- **纯 IPv4 环境降噪**：从未观察到 v6 时恢复刷新间隔拉长到 30 分钟，不再每
  60 s 一轮 ifup 空转与日志刷屏。
- **裸 `uci set` / 服务重启后的参数同步**：网络参数做成签名与最近一次成功下发
  快照比对，发现不一致且接口有地址时强制重新下发（netifd 收不到裸写产生的
  `config.change` 事件）。
- **IPv6 地址结构校验收紧**：冒号形式先做结构校验（至多一个 `::`、每组 1~4 位
  十六进制、组数正确），此前脏值可能被原样写进 UCI；顺带剥掉 zone id 与
  方括号展示形态。
- **数据网卡识别更稳**：`data_dev=auto` 命中多张候选网卡时，优先选 USB VID 为
  Fibocom（2cb7）的那张，其余按名排序保证行为可复现。
- **UCI 批量失败即回滚**：整批写入失败时 `uci revert`，不再残留半套配置污染
  下一次 commit。
- **链路复位回归 netifd 管控**：硬复位数据网卡前后包一层 ifdown/ifup，
  避免「内核链路 down、netifd 仍以为 up」的状态漂移。

### 兼容性说明

- 配置格式无变化；`extendprefix` 选项标记为废弃（前缀委派改由后端在
  `v6_mode=dhcpv6` 时自动写入 `network.<iface_v6>.extendprefix`），旧配置仍可读取。
- 卸载包时（prerm 钩子）会显式断链一次，与新的 stop 语义配套。

## 1.0.9-r1

仓库卫生与文案整理，**无运行时变化**。起因是禁用词门禁的词表以小写登记，
而门禁此前默认区分大小写，于是源码与文档里首字母大写的写法全部逃过检查 ——
**词表是有的，实际却没拦住**。

### 变更

- **仓库内的第三方插件名中性化（16 处）**：README / CHANGELOG / Rust 注释 /
  前端文案中对某个同类 modem 管理插件的点名提及，改为「主流第三方插件」
  「其它 modem 管理插件」等中性表述，技术含义完整保留。示例接口名
  `network.2_1` 改为占位形式 `network.<模组号>_<配置号>`。
- **前端选项说明文案随之调整**：`v6_mode` 的 `dhcpv6` 选项说明不再点名具体项目
  （`htdocs/luci-static/resources/view/fm350/settings.js`）。
- **README 菜单路径同步**：上一版把一级菜单 title 改为中文直写后，
  README 中 `网络 (Network) -> 移动网络 (Mobile Network) -> FM350-GL` 的描述不再准确，
  已改为 `网络 (Network) -> 移动网络 -> FM350-GL`，并补注其成因与取舍
  （本仓库无 i18n 资源，保留英文 msgid 会让单独安装时菜单恒为英文）。

### 不变的约定

- 禁用词门禁的脚本与词表仍**不进入仓库**，在本地或云服务器于推送前执行；
  门禁默认改为忽略大小写，新增 `-s` 可退回区分大小写。
- 本版未改动任何运行时逻辑，IMEI 写入路径与安全开关保持原样。

## 1.0.8-r1

修复一级菜单恒为英文的问题：`admin/modem`（**移动网络**）在只安装本插件时显示
英文 `Mobile Network`。

### 根因

本仓库**没有任何 i18n 资源**（无 `.po` / `.pot` / `.lmo`，Makefile 也不走 `luci.mk`
的翻译子包机制）。LuCI 渲染菜单时会调 `_(node.title)`，没有语言目录时该调用
原样返回 msgid —— 而 `menu.d/luci-app-fm350.json` 里 `admin/modem` 的 title
写的正是英文 msgid `Mobile Network`，于是菜单恒为英文。

子菜单标题（`状态` / `拨号与 APN` / …）本来就是中文，所以只有这一条父菜单暴露出来；
装了其他同样注册 `admin/modem` 的插件时，由那个插件（或其语言包）提供译文，
问题被掩盖 —— 这就是「单独安装本插件才不汉化」的原因。

### 变更

- `root/usr/share/luci/menu.d/luci-app-fm350.json`：`admin/modem` 的
  `title` 由 `Mobile Network` 改为 `移动网络`，与同级子菜单的写法保持一致。
  无语言目录时中文原样渲染；中文环境下菜单立即正确。

### 已知取舍

- 英文环境下该一级菜单会显示中文（本插件目前只面向中文环境）。
- 若日后需要中英双语，应改回英文 msgid 并补一个 i18n 子包
  （`.po` + `po2lmo` 编译 `.lmo`），届时需注意两点：
  源码里的中文当 msgid 时 `msgid == msgstr`，`po2lmo` 会按去重规则**丢弃**这些条目，
  条目全被丢弃时它还会 `unlink()` 掉自己的产物并返回 0（装得上、翻不出）；
  以及 JSON 菜单 title 也必须进语言目录，只统计视图源码的字符串会漏掉它。

## 1.0.7-r1

新增 IPv6 取址方式 `v6_mode=dhcpv6`：把 `fm350v6` 直接交给 netifd 的 **odhcp6c**
托管，与主流第三方插件同款方案。

### 背景

1.0.6 引入的 `ra` 模式依赖**内核**接收运营商 RA（需把 `accept_ra` 兜底设为 `2`，
   并清理压住 RA 路由的历史静态路由）。这套逻辑在本机型上验证通过，但它有两个
   结构性弱点：

- **依赖内核 sysctl 正确**：蜂窝网卡一旦进 WAN 区就带 `forwarding=1`，
  若 `accept_ra` 被别的插件/脚本改回 `0`/`1`，RA 会被内核静默丢弃，
  插件只能靠每轮巡检重设，属于「持续对抗」而非「一次配好」。
- **与其它 modem 管理插件行为不一致**：这类插件对 `fibocom` + `mediatek` 组合
  固定走 `proto=dhcpv6`，两插件共存时同一网卡被两套 v6 策略轮流改写。

`odhcp6c` 在**用户态**用原始套接字自行收发 RS/RA 与 DHCPv6，**不经过内核
`accept_ra`**，因此 `accept_ra=0` + `forwarding=1` 下同样能取到地址；并可通过
`extendprefix=1` 把拿到的 `/64` 前缀继续委派给 LAN。

### 变更

- 新增 `v6_mode=dhcpv6`：`fm350v6` 置为 `proto=dhcpv6` + `extendprefix=1`，
  删除历史 `ip6addr`，地址、默认路由、前缀委派全部由 odhcp6c 产出，插件不再插手。
- `v6_mode` 现在有四种取值，语义两两互斥（新增单测 `v6_mode_predicates_are_mutually_exclusive`
  断言真值表）：

  | 取值 | 托管 | 取址方式 |
  | --- | --- | --- |
  | `dhcpv6` | 是 | netifd + odhcp6c（用户态收 RA，可委派前缀给 LAN） |
  | `ra`（默认） | 是 | 内核按 RA 自动配置（SLAAC），插件兜底开 `accept_ra=2` |
  | `static` | 是 | 插件写 `AT+CGPADDR`/`AT+CGCONTRDP` 返回的静态地址 |
  | `off` | 否 | 插件完全不碰 IPv6 |

  未识别的取值（含旧配置缺项）一律回落到 `ra`，保持向后兼容。
- `route_guard` 的 v6 分支对 `dhcpv6` 与 `ra` 一致：只维护一条 metric `2048` 的
  onlink 兜底路由（odhcp6c 下发的路由 metric 为 `512`，优先级更高），
  **不删除**任何路由，避免 netifd flap 期间出现默认路由真空。
- LuCI 设置页 `v6_mode` 下拉框新增 `dhcpv6`（标为推荐）。

### 说明

- `dhcpv6` 与 `ra` 的差别只在**谁来收 RA**：前者是 odhcp6c（用户态），
  后者是内核。两者最终都能拿到 SLAAC 地址与 `via fe80::` 默认路由；
  差别是 `dhcpv6` 同时具备**前缀委派到 LAN** 的能力，且不受内核 sysctl 干扰。
- 选择建议：与其它 modem 管理插件共存、或需要给内网下发 IPv6 时用 `dhcpv6`；
  追求最少用户态进程时用 `ra`。
- 本版默认为 `ra`（与 1.0.6 行为一致），如需 `dhcpv6` 手工切换：

  ```
  uci set fm350.main.v6_mode='dhcpv6'
  uci commit fm350
  /etc/init.d/fm350 restart
  ```

## 1.0.6-r1

修复「配置全对、ARP 也通，但 rx_packets 恒为 0、IPv4 完全不通」的实机故障：
**PDP 上下文其实从未被激活，插件却一直把上一轮会话的残留地址写进了接口。**

### 根因

`pdp()` 原先按「任一判据成立即为已激活」来判定激活状态，其中两条判据在本模组上
**不可信**：

- `AT+CGCONTRDP=<cid>`：3GPP 标准里应仅在激活时下发，但 FM350 在上下文**已去激活**
  后仍原样返回上一次的全部内容（实机执行 `AT+CGACT=1,0` 后返回值一字未变）。
- `AT+CGPADDR=<cid>`：同样返回上一轮会话残留的 IPv4（去激活后仍回 `10.8.217.45`）。

而唯一权威的 `AT+CGACT?` 只被当作补充判据，且**不会**在状态为 0 / 缺失时把结论
翻成未激活。于是 `dial()` 在第 1132 行判定「已激活且已有地址」直接短路返回，
**从未下发 `AT+CGACT=1,<cid>`**，接口就一直写着那个早已死掉的地址
（`10.8.238.51`，而网络侧当前实际是 `10.8.217.45`）。

表现为：ARP 能解析（模组做 ARP 代理，对任意 IP 都回自己的 MAC），`tx_packets`
正常增长，但源地址不被网络认可 → 全部丢弃 → `rx_packets` 冻结。
由于 `ip neigh` 能查到网关、`ip route` 也正确，这类故障极易误判为
「模组/驱动/USB 硬件故障」。

### 变更

- **`AT+CGACT?` 升为权威判据**（新增纯函数 `cgact_state()`）：只要模组回了
  `+CGACT:` 明细行，就以该行的状态为唯一激活结论；本 cid 未列出或状态为 `0`
  即判定未激活，进而让 `dial()` 真正下发 `AT+CGACT=1,<cid>`。
  模组只回裸 `OK`（老固件）时 `cgact_state()` 返回 `None`，自动回落到原有的
  地址类启发式判据，兼容旧行为。
- **`AT+CGCONTRDP` / `AT+CGPADDR` 不再单独决定 `active`**，只负责提供地址与 DNS；
  上下文未激活时其返回值一律不采信（不再回填 `ipv4` / `ipv6`），避免上层把
  残留地址写进接口。
- **IPv6 以 `AT+CGPADDR` 的 v6 字段位为准**：FM350 在网络未下发 IPv6 时把该位写成
  `0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.1`（`::1` 占位）。只要该位出现过，是占位就判定
  「网络未下发 IPv6」，**不再回落**到 `AT+CGCONTRDP` 里同样陈旧的 IPv6，
  避免配出一条永远不通的 v6 默认路由。
- 新增 3 项单测覆盖 `cgact_state()` 的「cid 缺失 / 状态解析 / 裸 OK 未知」三种情形。

### 实机验证（ImmortalWrt SNAPSHOT r0-bcd9f7f，FM350-GL，APN cmiot5g）

| 项 | 修复前 | 修复后 |
| --- | --- | --- |
| `AT+CGACT?` | 仅 `+CGACT: 0,1`（cid 1 不在列表） | `+CGACT: 0,1` + `+CGACT: 1,1` |
| 接口 IPv4 | `10.8.238.51`（残留死地址） | `10.8.217.45`（网络侧真实地址） |
| 默认路由 | `default via 10.8.238.1` | `default via 10.8.217.1` |
| `ping -4 223.5.5.5` | 100% 丢包 | 4/4 通，平均 21.7 ms |
| `rx_packets` | 冻结在 180 | 恢复增长（2 秒内 +360） |

### IPv6：改为按运营商 RA 自动配置（新增 `v6_mode`，默认 `ra`）

排查中推翻了一条旧结论。此前 README 认为「FM350 的 RNDIS 通道不转发运营商
RA/DHCPv6」，实机证明是错的 —— **模组一直在发 RA**，IPv6 不通完全是插件造成的：

1. **`accept_ra` 被关死**：蜂窝网卡进了 WAN 区后 `net.ipv6.conf.<dev>.forwarding=1`，
   内核在默认 `accept_ra=1` 下会**直接丢弃**所有 RA。必须设为 `2`（即使转发也接收）。
   证据：手工 `sysctl -w net.ipv6.conf.eth2.accept_ra=2` 后立刻收到
   `default via fe80::2 dev eth2 proto ra mtu 1432`。
2. **插件的静态方案把 RA 路由压掉了**：旧实现写 `/128` + `default dev <dev> metric <m>`
   （无网关 onlink）。这条路由 metric 更小，压过了内核按 RA 下发的
   `default via fe80::2 ... metric 1024`，于是 v6 全量发出却无回包。
3. **静态地址本身也是残留**：`AT+CGCONTRDP` 在上下文去激活后仍返回上一轮的 IPv6。

变更：

- 新增 `v6_mode`（默认 `ra`）：`ra` 由内核按运营商 RA 自动配置（SLAAC 地址 +
  `via fe80::` 默认路由），插件只负责每轮兜底打开 `accept_ra=2`/`accept_ra_defrtr=1`/
  `accept_ra_pinfo=1`，并把 `fm350v6` 切成 `proto=none`（netifd 只拉设备、不写地址），
  同时删除历史遗留的静态 `ip6addr`。
- `route_guard` 的 v6 分支改为**维护一条高 metric 的 onlink 兜底路由**。
  内核按 RA 下发的路由 metric 固定为 1024，兜底路由取 2048，因此 RA 在时由
  RA 优先、RA 未到时由兜底承载，既不互相压，也不删除任何路由。
  - 为什么不直接删掉 onlink 路由：实机观察到 netifd 的 ifdown/ifup（重启服务、
    接口 flap）会把 RA 路由冲掉，而下一次 RA 可能要几百秒才到 —— 删除会留下
    一段「默认路由真空」，`ping -6` 直接报 `Network unreachable`。
  - 为什么不把 onlink 放在低 metric：那会压过 RA 路由，强制主机对每个目的
    地址直接发 NS，完全依赖模组做 NDP 代理（实机踩过）。
  - 旧版本留在 `cfg.metric`（默认 30）上的 onlink 路由会被自动迁移清理。
- 兼容性：`v6_mode=static` 保留旧行为；RA 等 6 秒仍不来时自动回落到静态方案并打日志。
  `v6_mode=off` 表示不托管 IPv6。

实机验证（`accept_ra=2` 后）：SLAAC 拿到 `2001:db8:35c:702::/64`，
`ping -6 2400:3200::1` 4/4（26.7 ms）、`ping -6 www.baidu.com` 3/3（21.9 ms）、
`curl -6 https://ifconfig.co` = 200。

> 注：`2400:da00::6666`（百度公共 DNS）在本次实机上 100% 丢包，属该 anycast
> 地址在此 APN 下不可达，非 IPv6 整体故障 —— 同一时刻 `2400:3200::1` 与
> `www.baidu.com` 均正常。

## 1.0.5-r1

修复「PDP 已激活、IPv4/IPv6/DNS 齐全，却一个数据包都发不出去」的实机故障，
并补上数据端点 stall 的自愈与多插件争抢同一模组的告警。

### 根因

1. **无网关的 onlink 模型健壮性不足**：旧版本固定下发 `/32` + `default dev
   <dev> scope link`（无网关）。该模型下主机对每一个公网 IP 都要直接发 ARP，
   完全依赖模组做 ARP 代理；部分运营商/固件下模组只对**自己的网关 IP** 应答
   ARP，于是 `tx_packets` 停在个位数、`tx_errors` 持续上涨、`rx_packets` 恒为 0，
   内核反复刷 `rndis_host ... NETDEV WATCHDOG: transmit queue 0 timed out`。
   实机对照：同一块模组改用「/24 + 网关 10.8.217.1」后，`ping 223.5.5.5`
   立即恢复（21 ms）。
2. **数据端点 stall 无人处理**：`route_guard` 只补路由，不看数据面；
   端点被打到 stall 后只能靠人工重启接口/模组。
3. **多插件争抢不可观测**：设备上另装 modem 管理插件时，
   双方共用同一 AT 口与同一数据网卡，周期性互相拨号、反复重置链路，
   最终把数据端点打到 stall —— 配置看着全对，极难定位。

### 变更

- **新增 `gateway_mode`（默认 `auto`）**：
  - `auto`：由 IPv4 推导同网段 `.1` 网关（仅对私有地址与 CGNAT 段推导，
    公网地址不推导），掩码 `/24`，写 `gateway` 并由 netifd 下发
    `default via <gw>`；随后**实测该网关的 ARP 是否可解析**，不可达则
    整体回退到 `/32` + onlink 旧方案。
  - `static`：使用 `gateway` 选项指定的网关。
  - `off`：维持旧行为（无网关 onlink 直连）。
  - 实测成功的网关回写到 `fm350.main.gateway`，便于排查。
  - 关键细节：可达性用 **ARP（`ip neigh`）判断而非 ping** —— 蜂窝网关
    普遍不回应 ICMP（实机 `ping 10.8.217.1` 100% 丢包，但同链路
    `ping 223.5.5.5` 正常）。
- **新增数据面健康巡检与分级自愈（`data_guard`，默认 `1`）**：检测网卡
  `tx_errors` 上涨而 `tx_packets` 不动即判定 stall，连续 `data_guard_rounds`
  （默认 3）轮后按三级依次恢复：① 复位数据网卡 → ② 重新拨号并重建接口 →
  ③ 重启模组（`AT+CFUN=1,1`），各级之间冷却 5 分钟，避免反复重启打断链路。
- **新增多插件冲突告警**：每轮扫描同一数据网卡上是否存在非本插件的 uci
  接口（如 `network.<模组号>_<配置号>`），出现即在系统日志点名告警，提示
  只保留一个插件管理该模组。
- **修复 uci 删除类命令从未生效的旧缺陷**：v6 遗留选项清理原先被拼成
  `uci -q uci -q delete ...`（重复命令前缀）实际无效；现改为独立 shell
  命令执行，并用于正确清理失效的 `gateway` 与 onlink route section。
- **设置页**新增「蜂窝接口与网关」区块：网关模式、静态网关、子网掩码、
  数据面自愈开关与触发轮数。
- **文档**：README 配置项表补齐 5 个新键，新增「网关与 ARP」与
  「多插件争抢同一块模组」两节避坑指南。

## 1.0.4-r1

版本序列整理发布：清除全部历史 Release 与 Tag 后统一重发布，代码与
1.0.3-r1 一致。

### 变更

- 版本号由 1.0.3 提升至 1.0.4，无功能性代码变更；携带 1.0.3-r1 的
  IPv6 静态配置重构（守护从 `AT+CGPADDR` 读模组侧 IPv6 写入 `fm350v6`，
  摆脱 odhcp6c 依赖，详见 1.0.3-r1 段落）。
- 发布序列迁移：旧 v1.0.0 / v1.0.1 / v1.0.2 的 Release 与 Tag 已移除，
  自本版本起以清理后的序列发布。
- 文档：README 排版精简（717 行 -> 532 行），移除全部 Emoji 与 LaTeX
  符号噪音，合并快速开始与部署验收的重复安装步骤，目录与锚点同步
  重构；技术事实无删减。

## 1.0.3-r1

IPv6 获取路线重构：**放弃 dhcpv6（odhcp6c），改由守护静态配置模组侧 IPv6**，
修复「拨号页显示存在 IPv6、接口实际永远拿不到地址」的问题。

### 根因

FM350 的 RNDIS 数据通道与不提供 IPv4 DHCP 同理，**不转发运营商的 RA/DHCPv6**。
此前 `fm350v6` 使用 `proto=dhcpv6`（odhcp6c）获取地址，odhcp6c 在该网卡上永远
等不到应答，netifd 表现为 `fm350v6` 每秒 down/up 循环（实机日志复现），接口
始终拿不到 IPv6；而拨号页显示的 IPv6 来自模组侧 `AT+CGPADDR`，于是出现
「页面显示有 V6、接口没有 V6」的割裂状态。

### 变更

- **IPv6 静态化**：守护从 `AT+CGPADDR` 读出模组侧 IPv6 后，以
  `proto=static` + `ip6addr <addr>/128` 写入 `fm350v6`（附着 `@fm350` 设备），
  与 IPv4 的 `/32` 静态方案同构。
- **IPv6 默认路由自愈**：无网关设备路由
  `ip -6 route replace default dev <dev> metric <m>` 在拨号后下发，
  `route_guard` 按周期为 v4 / v6 各自补齐。
- **守护新增 `apply_ipv6_addr()`**：模组侧 IPv6 变化、接口未持有模组侧地址、
  或无有效全局 IPv6 时，直接把最新模组侧地址写入接口并补路由；
  拨号接口 `/api/dial` 与 CLI `fm350d dial` 同步传递 `pdp.ipv6`。
- **配置迁移**：升级或重装时自动把旧 `dhcpv6` 配置迁移为 `static`，
  并清理 `reqaddress` / `reqprefix` / `peerdns` / `extendprefix` 遗留选项
  （uci-defaults 与守护双路径兜底）。
- **设置页**：`extendprefix`（向下委派 IPv6 前缀）开关随静态化方案移除，
  IPv6 区块更名为「IPv6 接口」并更新说明。
- **配置项 `extendprefix` 废弃**：仅保留字段以兼容旧配置读取，后端不再消费。

## 1.0.2-r1

增强 IPv6 地址有效性判断与自动恢复策略，补齐“从模组定时轮询最新 IPv6”和
“系统侧 IPv6 子接口定时刷新”两条独立路径。

### 新增

- **配置项 `v6_poll_interval`**（默认 `300` 秒）：守护进程按周期通过
  `AT+CGPADDR=<cid>` / `AT+CGCONTRDP=<cid>` 读取模组侧最新 IPv6。
  当模组侧 `pdp.ipv6` 发生变化时，主动刷新 `fm350v6` 子接口，让系统侧
  odhcp6c / RA 状态尽快重新收敛。设为 `0` 可关闭独立 V6 轮询。
- **配置项 `v6_refresh_interval`**（默认 `1800` 秒）：守护进程按周期执行
  `ifup <iface_v6>`，作为 netifd / odhcp6c 异常退出、RA/DHCPv6 状态丢失、
  地址过期后未自动恢复时的兜底刷新。设为 `0` 可关闭定时刷新，但“发现无有效
  全局 IPv6 后立即恢复”的兜底逻辑仍保留。
- **设置页新增 IPv6 模组轮询与定时刷新输入项**：两个周期均要求 `0` 或
  不小于 `60` 的整数秒数，并在服务设置页顶部摘要中展示当前值。

### 修复

- **过期 IPv6 不再被当作可用地址**：`net.rs::status()` 解析 `ip -o addr`
  输出时读取 `valid_lft`，明确排除 `valid_lft 0sec` 的地址；`preferred_lft 0sec`
  仅表示地址 deprecated，在 `valid_lft` 归零前仍可作为已取得地址展示。
- **IPv6 失效后自动恢复**：守护巡检发现系统侧没有有效全局 IPv6 时，会按
  60 秒最小节流刷新 `fm350v6`，不再只依赖 netifd 自身续租。
- **模组侧 IPv6 重新出现可被识别**：若某轮模组不再上报 IPv6，守护会清空
  上一次记录；后续同一地址重新出现时也会被视为更新并触发子接口刷新。

## 1.0.1-r2

修复网络状态页将频段与带宽的**原始拼接编码**直接透出的问题，并补齐文档中温度传感器
通道数与有效读数数的表述。本次**无接口变更**，`fm350d` 的 CLI 与 JSON 字段名保持兼容。

### 修复

- **频段显示为编码而非频段名**：`AT+GTCCINFO?` 服务小区的 `<band>` 字段是十进制拼接编码，
  不是人可读名。实机 NR 服务小区返回 `...,504990,128,5041,500,...`，其中 `5041` 即 `50|41` = n41。
  早期版本将编码原样透出，界面因此显示「频段 5041」，看似有值、实则不可读。
  现按制式解码：NR 覆盖「数值加法（`5000 + n` / `500 + n` / `100 + n`）」
  与「`50` 前缀字符串拼接」两类规则，LTE 覆盖 `100 + n` 与 band 号直写两套；
  解码前对频段号做 3GPP 已分配性校验
  （NR 排除 n6/n9/n10/n11/n15/n16/n21~n24/n27 等未分配编号），
  落在表外时保留原始码并标注「编码未识别」，**不做猜测**。
- **带宽显示为编码而非带宽值**：同字段的 `<bandwidth>`（实机 `500`）是带宽的 1/5、单位 MHz，
  即 100 MHz；LTE 制式下该字段是资源块（RB）数。现按制式换算为 `100 MHz` 形式，
  表外编码同样保留原始值。
- **ARFCN 推算路径失去触发机会**：`<band>` 非空时不再进入 ARFCN 反推分支，
  而解码路径与反推路径现在输出同一命名体系（`n41` / `B41`），
  两条路径的行为差异由此消除，界面上「频段来源」一栏可准确区分二者。
- **邻区扫描表里的频段仍是编码（前端同源问题）**：`network.js` 的 `parseGtccinfo`
  把 `AT+GTCCINFO?` 的 `<band>` 原样透出，导致同一张表内服务小区行显示 `5041`、
  邻区行显示 `n41 (推算)`，两种写法并存。现复用该文件中既有的 `bandName()` 完成解码，
  并按制式补上 LTE 分支（`101` 在 LTE 是 B1、在 NR 是 n1，必须按 `<rat>` 选表），
  仅在模组未上报时才回落到 ARFCN 推算。

### 文档

- README 温度传感器章节明确：模组共 23 路通道，读数为 0 的通道视为未装配、不计入活跃列表
  （本机实测 22 路读数非零，第 18 路读数为 0）。功能验收清单中
  「完整展开 23 路」的表述同步修正为「完整展开全部有效读数通道」。
- 状态页底部提示卡同步说明「频段」与「带宽档位」为编码解码结果，
  并交代「频段来源」在模组上报、ARFCN 推算两种情形下的标注方式。
- README 界面预览章节改为按页面纵向分段，覆盖六个页面（状态、拨号与 APN、网络与锁频、
  短信、AT 终端、服务设置）的**完整内容**。此前的截图只取首屏，邻区扫描表、Band Lock、
  Cell Lock、模组控制与 IMEI 维护等整段缺失。
- 截图脱敏范围扩展到**基站信息**：基站标识 ECI/NCI（小区 ID）、LAC / TAC、
  物理基站与物理小区 PCI、频点 ARFCN（含下行载波频点）。这些值本身是 `128`、`504990`
  这类普通整数，无法靠值模式识别，改为按「标签 → 同容器内的值」定位后整格替换。
  接入制式、频段号（如 `n41`）、带宽档位、各项信号质量与模组温度保留，它们不含位置信息。

### 构建与发布

- 发布流水线在覆盖上传前先清理同一 Release 内其它版本的包，新增脚本
  `scripts/clean-release-assets.sh`。`gh release upload --clobber` 只能覆盖**同名**
  文件，而包名里带版本号，`PKG_RELEASE` 递增后旧包不会被覆盖、而是与新包并存于
  同一个 Release，从 Release 页面下载时容易装到旧版本。本次 `v1.0.1` 中残留的 r1
  包已手工清除，此后由流水线自动保证。
- 清理范围限定为本项目自己的包（文件名以 `luci-app-fm350` 开头且以 `.apk` 或
  `.ipk` 结尾），`SHA256SUMS` 与 SDK 公钥一律保留。

## 1.0.1-r1

版本号由 `1.0.0` 提升至 `1.0.1`，发布号随之归位为 `1`，并以新版本号重新构建与
分发上一版包含的 IPv6 修复。本次**无源码变更**。

### 说明

- `PKG_VERSION` 变更时 `PKG_RELEASE` 重置为 `1`，是 OpenWrt 打包的通行做法：
  发布号用于区分同一版本下的多次打包，版本一旦变化便重新计数。
- 上一版（`1.0.0-r18`）的全部修复内容原样保留，包版本号变为 `1.0.1-r1`，
  Tag 为 `v1.0.1`。
- 构建产物：ImmortalWrt SNAPSHOT 下的 `.apk`、ImmortalWrt 24.10.3 下的多架构
  `.ipk`，以及 `SHA256SUMS` 与 SDK 公钥，均由发布流水线生成。

## 1.0.0-r18

优化 IPv6 地址获取与前缀委派逻辑，修复「蜂窝接口有 IPv6、局域网设备却没有」
的半残状态，并让 FM350 特有的点分十进制上报形态能够被正确解析。

### 修复

- **IPv6 前缀不下发到 LAN（主修复）**：`net.rs` 创建 `fm350v6` 子接口时缺少
  `extendprefix=1`。蜂窝运营商通常只在 PDP 上给一个 /64、不额外下发独立 PD 前缀，
  而 netifd 的 dhcpv6 协议默认不会把这个 /64 当作可委派前缀 —— 结果是接口自身由
  odhcp6c 收到 RA 后拿到了地址，前缀却没有归属，`dhcpv6.script` 无从分配给 lan，
  局域网设备一律拿不到 IPv6。现显式置 `extendprefix=1`，
  由 `/lib/netifd/proto/dhcpv6.sh` 导出 `EXTENDPREFIX` 后完成委派。
- **FM350 点分十进制 IPv6 被整体丢弃**：该模组在 `AT+CGPADDR` / `AT+CGCONTRDP`
  中以 16 段点分十进制表示 IPv6（每段一个字节，相邻两段大端合成一个 16 位组）。
  原 `is_valid_ipv6` 要求必须含冒号，导致这类地址既不被识别为 IPv6、也不被
  `is_valid_ipv4` 接受（段数 16），最终被静默丢弃 —— `pdp.ipv6` 恒为空，
  且当某次连接仅有 IPv6 可用时会误判为「未激活」而触发重复拨号。
  现新增 `normalize_ipv6` / `decode_dotted_ipv6`，直接输出标准冒号写法。
- **占位地址误判为有效**：FM350 在 IPv6 未分配时回 `0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.1`
  （即 `::1`）。若仅按段数匹配而不排除占位，会把它当成有效地址。本次实现
  显式排除全零与「仅最低字节为 1」两种占位，避免把「未分配」误报成「已激活」。
- **链路本地地址污染 IPv6 状态**：`net.rs::status()` 把 `fe80::` 一并计入
  `ipv6` 列表。任何 UP 的网卡都自带链路本地地址，会制造两个假阳性 ——
  前端长期显示「有 IPv6」，且 `up` 在仅有 link-local 时也判为在线。
  现按 `fe80::/10` 过滤。

### 新增

- **配置项 `extendprefix`**（`/etc/config/fm350`，默认 `1`）：控制是否向下委派
  IPv6 前缀。安装脚本 `99-fm350-network` 同步预置。
- **设置页新增「IPv6 前缀委派」区块**：暴露 `ipv6`（此前仅后端可配）与
  `extendprefix` 两个开关，使「能获取地址」与「能下发地址」两级语义相邻呈现。

### 实机验证记录

本次全部为只读探测，未写 IMEI、未改模组配置、未重启模组，也未安装本插件。

| 命令 | 实机返回 | 结论 |
|---|---|---|
| `AT+CGPADDR=0` | `+CGPADDR: 0,"10.7.45.240","0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.1"` | IPv6 未分配时的占位形态 |
| `AT+CGCONTRDP=1` | `<PDP_addr>` = `32.1.13.184.32.0.0.0.0.0.0.0.0.0.0.8` | 点分十进制 IPv6，解码为 `2001:db8:2000::8` |
| 同上 | `<gateway>` = `32.1.13.184.32.0.0.4.0.0.0.0.0.0.0.8` | 同前缀下 `2001:db8:2000:4::8`，印证解码算法 |
| `ip -6 addr show dev eth2` | `2001:db8:358:43b:200:11ff:fe12:1314/64` | 真实 IPv6 来自链路层 RA，非 AT 上报 |
| `ubus call network.interface.2_1v6 status` | `ipv6-prefix` 带 `class` 与 `assigned.lan` | `extendprefix=1` 确实完成前缀委派 |

交叉证据：本仓库 `12b7768` 的测试用例已记录同一形态
（注释为「FM350 在 IPv6 未分配时回 16 段点分十进制伪地址」），
与本次实机原始响应一致。

### 生效前提

前缀委派需 LAN 侧配合：`network.lan` 应设置 `ip6assign '64'`。本插件遵循最小
干预原则不代改 lan 配置，请在「网络 → 接口 → LAN → DHCP 服务器 → IPv6 设置」
中确认已启用 IPv6 分配。

## 1.0.0-r17

实机复核 r16 的修复结论，纠正其中一条基于手册推断的错误判定，并修掉两处实机不支持项。

### 修正

- **`rat_order()` 读通路纠错（r16 引入）**：r16 依据手册「`+EPRATL` 无 `?` 读形式」
  把读通路改为 `AT+GTACT?`。实机实测（FM350-GL，Revision 81600.0000.00.29.24.02）
  `AT+EPRATL?` 可正常回读 `+EPRATL:2,128,4`（即 NR 优先于 LTE）；而 `AT+GTACT?`
  返回的是当前选定制式与频段锁定（`20,6,3,…,101,102,…`），语义不同、不可互换。
  现将读通路改回 `AT+EPRATL?`，与写入端读写对称。
- **短信存储默认值纠错**：实机 `AT+CPMS=?` 只返回 `("SM")`，`"ME"` 不在支持列表内。
  `api.rs` 中 `/api/sms/storage` 的默认值由 `"ME"` 改为 `"SM"`，
  与 `storage()` 解析失败时的回落值保持一致，避免默认路径直接触发 `+CMS ERROR`。
- **前端新增「优先制式」快捷入口**：`at.js` 增加 `AT+EPRATL?` chip，
  与改正后的后端读通路一致。

### 实机验证记录

本次全部为只读查询，未写 IMEI、未改配置、未重启模组。

| 命令 | 实机返回 | 结论 |
|---|---|---|
| `ATI` | FM350-GL / Revision 81600.0000.00.29.24.02 | AT 通道可用 |
| `AT+CFUN?` | `+CFUN: 1` | 在线态；印证 r16 的 `0/4`=飞行、`1`=在线映射 |
| `AT+GTSENRDTEMP?` | `+CME ERROR: phone failure` | 证实 r16 前端修正的必要性 |
| `AT+GTSENRDTEMP=0` | 23 路传感器读数 | r16 修正后的命令确实有效 |
| `AT+CPMS=?` | `+CPMS: ("SM"), ("SM"), ("SM")` | 仅支持 SM |
| `AT+CGACT?` | 裸 `OK`，无 `+CGACT:` 行 | 手册有定义、实机不回数据 |
| `AT+GTACT?` | `+GTACT: 20,6,3,1,2,4,…` | 锁网锁频状态 |
| `AT+EPRATL?` | `+EPRATL:2,128,4` | 手册未收录但实机可用 |
| `AT+QNWPREFCFG?` | `+CME ERROR: unknown` | 证实跨平台误植判定 |

## 1.0.0-r16

设置页交互重构（面向非专业用户）+ AT 命令与官方手册逐条一致性修正。

### 变更

#### 设置页「模组控制指令」卡片重构

- **飞行模式合并为二态开关**：原先独立的「进入飞行模式 (CFUN=0)」与
  「网络通信恢复 / 在线模式 (CFUN=1)」两个按钮合并为单个自绘二态开关，
  点击即下发、无需保存配置；带 busy 锁防连点、失败自动回滚，
  并用文字复述当前状态而非只靠颜色传达。
- **回显真实状态**：页面加载时读取 `AT+CFUN?` 渲染实际状态而非固定默认态。
  注意 FM350 固件下发 `AT+CFUN=0` 后回读为 `4`（手册定义 4 = Airplane mode），
  故映射把 `0/4` 视为飞行、`1/15` 视为在线，否则切换后刷新会显示「状态未知」。
- **USB 模式改为预置选项**：由手输数字改为下拉选择
  （`40` 标准模式（推荐）/ `41` 诊断模式），移除手动输入入口。
- **冷复位风险隔离**：危险操作行单独做视觉隔离。
- **视觉**：服务设置页改为白色玻璃拟态（White Frosted Glass）风格，
  扩展 SVG 图标库并新增按 option id 定位的按钮装饰逻辑。

#### AT 命令与官方手册一致性修正

依据 Fibocom FM350 AT 手册 v2.2 与 V2.10，逐条核对代码中的 38 个 AT 命令，
修正以下问题：

- **跨平台误植命令**：`AT+QNWPREFCFG` 属高通 / Quectel 平台专有命令，
  FM350-GL（联发科 T700）不支持，且两版官方手册全文均未收录。
  制式优先顺序改用 FM350 官方命令 `AT+EPRATL=<RAT num>,[<rat1>,<rat2>…]`
  （手册 11.1.13，编码 2 = UMTS / 4 = LTE / 128 = NR）；因该命令
  **只有写形式、无 `?` 读形式**，读取当前制式改走 `AT+GTACT?`（手册 11.1.14）。
- **前端快捷命令**：AT 终端的「模组温度」入口由 `AT+GTSENRDTEMP?` 改为
  `AT+GTSENRDTEMP=0`。手册 18.3 仅定义写形式 `+GTSENRDTEMP=<sensor_id>`，
  读形式在本模组上返回 `+CME ERROR: phone failure`；`<sensor_id>=0`
  一次返回全部传感器读数，与后端实现一致。
- **修正 `AT+GTACT` 注释**：`10` 才是 Automatic，`20` 为 NR-RAN/WCDMA/LTE 三模
  （手册 Note 6 说明下发 10 后查询回显 20，两者极易混淆）；
  并补充 `<band>` 编码规则（LTE 为 `100 + n`，NR 为 `"50"` 与 band 号十进制拼接）。
- **标注手册未收录命令**：`AT+EGMREXT`、`AT+EMMCHLCK` 未被两版官方手册收录，
  属社区与实机验证可用的扩展命令，已在注释中标注出处。
- **统一 IMEI 模块文档**：头部注释原先声称 Luhn 校验是写入的准入条件之一，
  实际实现仅作风险提示而不阻断写入，已修正为与实现一致的描述；
  并补齐 IMEI 拦截的两级分层说明（`/api/at` 与 CLI `at` 由
  `at::is_imei_write` 无条件拦截写形式，`modem` 内部 `run()` 走
  `guard_transparent` 在 `imei_write` 未开启时拦截）。

### 保持不变的部分

- 未改动 `api.cfun` / `api.usbmode` / `api.rat` 等接口签名与 ucode 侧参数校验
  （`cfun` 仍只放行 `0`/`1`）；
- IMEI 读写逻辑与安全策略（UCI 开关 + 二次确认 + 格式校验 + 自动备份）未改动；
- 其余页面功能与布局不变。

### 验证

- Rust 侧修复经锚点唯一性断言核对，并复核 `AT+QNWPREFCFG` 已无代码残留、
  `guard_transparent` 已彻底清除、文件行尾保持 LF；
- `htdocs/luci-static/resources/view/fm350/at.js` 通过 `node --check` 语法检查；
- 设置页在 1280px 与 375px 双端做过无头 Chromium 渲染核验：开关渲染
  `is-on` 与状态文字、USB 预置两项且手输框计数为 0、危险行隔离样式命中、
  无横向溢出；开关交互往返与跨刷新状态一致性通过。

## 1.0.0-r15

全端界面响应式布局适配：在完全不改变现有功能、视觉风格与桌面端布局的前提下，
为 6 个前端视图（at / dial / network / settings / sms / status）补充移动端
响应式适配，确保手机端与 PC 端排版均能正常显示。

### 变更

- **响应式适配**：在各页面注入样式末尾新增 `@media (max-width: 767px)` 与
  `(max-width: 480px)` 两个断点，仅在小屏调整排列、间距与滚动，不改变任何
  颜色、字体、边框、圆角、阴影等视觉元素；桌面端（≥768px）样式保持不变。
- **表格滚动保护**：短信列表（sms）固定 900px 最小宽、邻区表格（network）
  固定 760px 最小宽，小屏由外层容器横向滚动，修复原 `overflow:hidden`
  对固定列宽表格的裁切；状态页双列表格同样改为可横向滚动。
- **表单与卡片**：dial / settings 的 cbi 表单小屏标签上置、字段满宽；各页
  卡片标题、表头与芯片允许换行；AT 终端标题栏小屏换行、指令输入框满宽；
  卡片与 Hero 内边距按断点适度收紧。
- **视口保证**：新增幂等 `ensureViewport()`，在 LuCI 基座未注入 viewport
  meta 时自动补注 `width=device-width, initial-scale=1.0`，避免手机按
  980px 布局宽度渲染导致媒体查询失效。

### 保持不变的部分

- 未改动任何页面交互逻辑、数据解析、接口调用与文案；
- 桌面端（≥768px）布局与视觉完全不变，功能行为与 r14 一致。

### 验证

- 6 个前端 JS 全部通过 `node --check` 语法检查；
- 提取真实注入 CSS 校验花括号配平、媒体查询选择器均命中实际类名；
- 无头 Chromium 在 375px（手机）与 1280px（PC）双端渲染核验：手机端
  单列堆叠、表格横向滚动、无溢出裁切；PC 端多列布局原样保留。

## 1.0.0-r14

「网络与锁频」页面的视觉与文案改写：改用玻璃拟态卡片、KPI 网格与新的配色体系，
并把界面文案调整为更口语化的表述。

### 变更

- **视觉**：卡片改为玻璃拟态风格（`fm350-glass-card`），关键指标改为 KPI 网格
  （`fm350-kpi-grid` / `fm350-kpi-box`），表格外套滚动容器，按钮拆分为
  主操作与次要操作两种样式。
- **文案**：区块标题与诊断结论改为口语化表述；表格「当前小区 / 邻区」改为
  「服务小区 / 邻近候选」；扫描按钮改为「立即全频扫描」。
- **频段预设精简为 5 组**：恢复默认（全频段）、5G 主力、5G 全频段、4G 主力、
  5G + 4G 黄金组合。原「4G 全频段」与「仅 n41」两组移除。

### 保持不变的部分（已重新验证）

解析与交互逻辑未改动，以下 r13 的修复在改写版中均已保留并通过实机回归：

- 信噪比取小区信息倒数第 4 位的 dB 原值，不按索引换算；
- 126 / 127 / 255 判为「未测量」，上界判定为 `n > maxIdx`；
- 频段编码 `100+nXX` / `500+nXX` / `5000+nXX` 三套映射，并按名称去重；
- 服务小区读数以后端综合信号为准，推算频段保留「推算」标注；
- 扫描导致的整页重建不会冲掉输入框与下拉选中态；
- 定时扫描挂在稳定的页面根节点上判存活，页面移除时清理定时器。

### 一处回退

- r13 中「检测到同频点邻区但未上报信号强度」的中性提示被移除：改写版只在
  判定为强同频干扰时才输出结论，其余情况不输出。这不会给出错误信息，
  但会少一条现场信息。

### 验证

- 实机浏览器验证（渲染、数值一致性、交互回归）：`PASS=42 / FAIL=0`
- 危险操作仅验证到「二次确认弹窗 + 取消」，未真正下发任何锁定，未触碰 IMEI。

## 1.0.0-r13

重构「网络与锁频」页面为面向普通用户的蜂窝网络管理界面，并修正多处按手册臆断导致的
数值错误。

### 新增

- **邻区扫描**：手动与定时（30 秒 / 1 分钟 / 5 分钟）触发；列表展示制式、频段、频点、
  物理小区标识、小区标识、信号强度、信号质量、信噪比；支持按制式与信号强度筛选、
  点击表头排序、对邻区一键锁定。页面切走时定时扫描自动停止，避免后台持续下发指令。
- **锁频段**：7 组常用预设（恢复默认 / 5G 主力 / 5G 全频段 / 4G 主力 / 4G 全频段 /
  5G+4G 主力 / 仅 n41），以及按 5G、4G 分组的多选频段卡片，实时显示当前生效结果。
- **锁小区与物理小区标识**：输入框预填当前驻留小区，提交前做范围与冲突校验，
  提供一键解除锁定。
- **实时锁定态势与诊断**：驻留小区关键指标、信号趋势折线，并给出弱覆盖、
  同频干扰、频繁重选、锁定状态等诊断结论。
- **可用性**：全程中文标签与说明，界面不出现原始指令或内部参数；危险操作二次确认
  并明确提示会短暂断网；每项锁定都有「恢复默认」入口。

### 修复

- **信噪比算错约 5 dB（把重复上报字段当成了信噪比）**
  - 根因：小区信息末尾四位的语义照抄手册推测，把倒数第 2 位当信噪比索引换算。
    实机倒数第 2 位与倒数第 3 位恒等（8 行小区全部如此），是同一个量的重复上报。
  - 判定方法：同一时刻先取扩展信号指令再取小区信息交叉验证 ——
    `+CESQ: ...,65,70,77`（信噪比 15.0 dB、强度 -87 dBm、质量 -11.0 dB）
    对应尾部 `16,69,69,64`，只有「倒数第 4 位是 dB 原值」能对上。
  - 修复：信噪比改取倒数第 4 位的原始 dB 值（范围 -100 ~ 100，越界判为未测量）；
    邻区行无该字段，如实显示「未测量」，不再编造数值。

- **126 哨兵被当成真实数值**
  - 索引 126 / 127 / 255 是「未测量」哨兵。此前上界判定写成 `n >= maxIdx`，
    既放过了邻区的 126（会算出 39.5 dB 的荒谬信噪比），又误杀了 LTE 的有效上限索引 97。
  - 修复：统一改为 `n > maxIdx`，并按制式分别设定上界（LTE 强度 97、LTE 质量 34，其余 125）。

- **频段编号越界被编造成 `B101`**
  - 实机频段清单里有 `101..171` 一段，按 LTE 解读会出现 3GPP 中不存在的 `B101`。
  - 修复：补上 `100+nXX` 这套 5G 编码的映射，并只允许 1..88 判为 4G、越界如实标注；
    同一频段在多套编码里重复出现时按名称去重。

- **页面重建冲掉用户输入与下拉选中态**
  - 根因：每次扫描都整页重建，锁小区输入框被预填值覆盖、三个下拉复位。
  - 表现：正在编辑的 PCI 被清空；自动刷新下拉显示「不自动扫描」而定时器仍在运行。
  - 修复：表单输入与筛选条件移入页面状态，重建后写回。

- **定时扫描跑一轮就静默停止**
  - 根因：存活判断挂在每次都会被替换的表格节点上，第一次扫描后旧节点即脱离文档。
  - 修复：改挂在稳定的页面根节点上，并在页面移除时清理定时器。

- **信噪比趋势图与说明不符**
  - 折线复用信号强度的量程（-120 ~ -60 dBm），12 dB 这类正常信噪比会被截断贴顶，
    图形成一条直线，而说明写的是「按 0–30 dB 缩放」。
  - 修复：信噪比改用独立的 0 ~ 30 dB 量程。

- **把后端的推算频段当成模组上报值**
  - 后端 `band_source` 明写「由 ARFCN 推算（模组未上报）」，页面却按模组上报显示。
  - 修复：沿用后端自己的来源标注决定是否加「推算」后缀。

- **同频干扰诊断措辞失真**
  - 实机确有同频点邻区，只是模组未上报其信号强度，页面却输出「未检测到同频点邻区」。
  - 修复：区分「没有同频邻区」与「有但测不到信号」两种情况分别表述。

### 验证

- 解析层实测单测（数据取自实机真实采样）：`PASS=48 / FAIL=0`
- 实机浏览器验证（渲染、数值一致性、交互回归）：`PASS=45 / FAIL=0`
- 危险操作仅验证到「二次确认弹窗 + 取消」，全程未真正下发任何锁定，未触碰 IMEI。

## 1.0.0-r12

修复加载性能与接口默认启用两处实机缺陷，前端改为骨架化渲染。

### 修复

- **后端查询耗时 5.7 s（AT 端口 drain 每次白等一个完整读超时）**
  - 现象：打开插件要等约 6 秒才出内容。
  - 根因：`AtPort::drain()` 用阻塞读取排空缓冲，而端口读超时为 200 ms，
    于是每次下发前都白等一个完整超时。一次状态查询要串起 26 条 AT 指令，
    26 × 200 ms ≈ 5.2 s，占实测 5.72 s 的 91%。
  - 修复：`drain()` 临时改用 1 ms 非阻塞超时排空，结束后恢复原超时。
  - 限速保护：同时引入 `MIN_CMD_GAP = 30 ms` —— 相邻两条命令**发令时刻之差**
    的硬下限。去掉空等后命令密度会上升约 4 倍，而 FM350 的 AT 通道是半双工、
    无校验和也无 ACK，过密下发会让模组的 AT 解析器失响应（挂死）。
  - 实测（宿主侧 3 轮中位）：状态页 5861 → 1078 ms、设置页 3243 → 833 ms、
    拨号页 2059 → 415 ms、网络页 1433 → 598 ms、短信页 1032 → 398 ms；
    `/api/status` 5774 → 996 ms（约 5.8×）。

- **dns 未加引号导致整批 UCI 写入失败、接口再也起不来（致命且全链路静默）**
  - 根因：多值 dns 形如 `221.179.38.7 120.196.165.7`，直接拼进
    `uci set network.fm350.dns=...` 后经 `sh -c` 被拆成两个参数，uci 直接
    rc=255；`ensure_iface` 在 `ifup` 之前就带着失败返回，而该错误又先后被
    `api.rs` 的 `.ok()` 与 `main.rs` 的 `let _ =` 丢弃。
  - 表现：开机时能拨上，之后接口一旦掉下去就静默失效，界面无从察觉。
  - 修复：值统一经 `sq()` 单引号包裹；`ifup` 的返回码不再丢弃。
  - 实测：受控 `ifdown` 后由 95 s 不恢复变为 20 s 自动恢复。

- **防火墙区硬编码 `@zone[0]`（实机该下标是 lan 区）**
  - `@zone[N]` 按配置文件出现顺序取值，实机 `@zone[0]`=lan、`@zone[1]`=wan。
    把蜂窝接口登记进 lan 区会让 fw4 把它并入 LAN 规则（input/forward 全 ACCEPT），
    既拿不到 masq 又与 wan 区配置自相矛盾。
  - 修复：改为按 `name='wan'` 解析区下标，并以 network 列表含 wan/wan6 兜底。
  - 同时修 `add_list` 不去重的问题：轮询每轮都会追加，实测已累计 9 组重复。

- **`apply_after_dial` 无条件返回成功**
  - `ifup` 是异步的，地址要过一会儿才落进内核，立即读一次 `status()` 常常读到
    空地址，于是把「刚拨上」误报成失败（日志出现过「已重新应用网络配置 []」）；
    反过来网卡名配错导致根本没起来时，又会被当成成功。
  - 修复：改为有限轮询等待地址落地（12 × 250 ms = 3 s），超时如实报错并在
    API 侧以 `net_error` 回传，不再谎报。

- **插件建立的接口未默认启用（LuCI 显示「开机时未启动」）**
  - 现象：`network.fm350v6.auto` 恒为 0 —— 手工 uci 明明能写 1，守护却始终不写。
  - 根因：`ensure_iface` 只在「拨号成功」或「地址有偏差」时才跑，而守护稳态分支
    在地址已匹配时**整段跳过**，auto 一旦不是 1 就再无机会补齐。
    （PATH 劫持追踪取证：稳态时 fm350d 除 `load()` 的 20 次 get 外零写入。）
  - 修复两层：
    1. 新增 `net::ensure_autostart()`：守护每轮校验一次，仅在接口已存在且
       `auto≠1` 时补齐，成本 2~4 次 uci get，仅在确有修正时打日志；
    2. 新增 `root/etc/uci-defaults/99-fm350-network`：安装时即把接口骨架与
       `auto=1` 落盘，开机自启不再依赖守护的触发时机。

### 变更

- **前端骨架化渲染**：LuCI 在 `view.load()` 的 Promise resolve 之前不会调用
  `render()`，后端慢即整页白屏数秒。改为 `load()` 立即 resolve、`render()`
  先出骨架（占位卡片 + 加载提示 + 旋转指示器），数据到位后在容器内原地重绘，
  不再整页重建。实测骨架 614 ms 出现、数据 1682 ms 到位，白屏彻底消除。

### 测试

- 骨架化验证 15 PASS / 0 FAIL；拨号与网络接口验证 15 PASS / 0 FAIL
  （含反面用例：`net_error` 如实上报而非谎报成功）；状态页真值验证
  157 PASS / 0 FAIL（温度差 0.1 ℃ 已定位为采样时序偏移，非渲染错误）。

## 1.0.0-r11

新增持续集成与发布流水线。本版不含设备侧行为改动，包内容与 r10 相同
（仅版本号字符串不同）。

### 新增

- **持续集成（`.github/workflows/ci.yml`）**：推送与 PR 触发两组检查。
  - 静态门禁：行尾必须 LF；JSON 元数据可解析；LuCI 前端 JS 语法；
    init 脚本语法与可执行位；`PKG_RELEASE` 与 CHANGELOG 顶部版本一致；
    仓库内不得出现外部项目名；IMEI 安全不变式（只读路径存在、写入受 UCI
    开关控制、开关默认关闭）。每一条都对应一类"包能装、页面能开、就是不对"
    的静默故障。
  - Rust 单测（44 项）与 release 档本机构建。
- **发布（`.github/workflows/release.yml` + `scripts/build-release.sh`）**：
  推 `v*` 标签或手动触发时，下载 ImmortalWrt SNAPSHOT 的 filogic SDK
  （按 `sha256sums` 校验）交叉编译出 `aarch64_cortex-a53` 的 `.apk`，
  附 `SHA256SUMS` 与 SDK 公钥后发布到 Release。发布前强制校验 tag 版本
  与 `PKG_VERSION` 一致、CHANGELOG 存在对应段落。

### 修复

- `root/etc/init.d/fm350d` 补上仓库内的可执行位（原为 100644）。打包时
  Makefile 的 `INSTALL_BIN` 本来就会置为 0755，设备侧一直正常；但仓库里
  没有执行位时，手工拷贝部署或在设备上直接调用该脚本会失败，且几乎没有
  可用的报错线索。
- `scripts/build-release.sh` 内置三条断言：产物文件名必须与 Makefile 的
  版本号匹配；进包的 `fm350d` 必须是 aarch64 可执行文件且非空；进包的文本
  文件必须与 git 源码逐字节一致。

### 说明

- 本版无设备侧代码改动，r10 的实机验证结论（`PASS=24 / FAIL=0`、
  浏览器 `PASS=50 / FAIL=0`）继续成立。
- 未纳入 `cargo fmt --check`：当前代码未按 rustfmt 全量格式化，纳入后
  需一次性改写约 600 行且无功能收益，并会使"已在实机上验证过的构建"
  失去字节对应关系。若要纳入，应作为独立一次提交并重跑实机验证。

## 1.0.0-r10

同步「服务设置」页的用户可见文案与实测事实（r9 漏改的最后一处）。

### 修复

- **前端文案不再承诺内核级强制排他**：r9 已确认 `TIOCEXCL` 对 root
  （`CAP_SYS_ADMIN`）无效，但设置页的「AT 串口」说明仍写着"其他程序无法同时
  打开同一端口"。现改为准确表述：本插件全程持有并申请排他锁，同样申请锁的
  程序打不开；若有进程绕过锁强开，下方「AT 口当前状态」会直接列出其进程号。
- **去掉"改动端口后需重启服务"**：r9 已让 `at_port` 改动在下一次 AT 操作即
  生效，但设置页仍提示需要重启。现改为"保存即生效，无需重启服务"。
  页面顶部的说明同步改为：除「本地 API 端口」需重启生效外，其余参数即时生效。
- 「AT 口当前状态」补充解释文案：说明该行由后端实时上报持续持有秒数、
  累计打开 / 释放次数，以及是否有其他进程也在打开该端口。

### 说明

- 本版仅改前端文案与版本号，后端行为与 r9 一致。r9 的实机验证结论
  （`PASS=32 / FAIL=0`，含 `releases=0`、`other_pids` 能发现抢占者、
  `at_port` 改完即生效、daemon 未重启）对本版继续成立。

## 1.0.0-r9

修正 AT 口独占的表述与生效时机：以实机验证为准，把站不住的"内核保证"换成
可观测的事实，并让配置改动即时生效。

### 修复

- **daemon 的 API 此后逐请求读取最新配置**
  - 问题：`api::serve()` 在启动时克隆了一份 `Config`，之后每个请求都用这份
    快照。因此在 LuCI 改完 `at_port`（以及 `apn`、`auto_dial`、`poll_interval`
    等任何配置）后，**必须重启服务才生效** —— 这是实测发现的真实缺陷。
  - 修复：`serve()` 的请求循环改为每次调用 `config::load_cached()`。
    新增的 `load_cached()` 带 2 秒 TTL（`load()` 每次要 fork 十余次 `uci`，
    逐请求直调会明显拖慢 API）。daemon 巡检仍直连 `load()`，不走缓存。
- **端口变更不再等巡检周期**
  - 问题：原实现只在 daemon 巡检里比对 `at_port`，而巡检周期等于
    `poll_interval`（默认 30 秒）。实测把 `at_port` 改成不存在的端口后，
    24 秒内 daemon 仍持有旧口、也无任何日志 —— 改动"看起来没生效"。
  - 修复：`AtHandle::with()` 在取到锁后立即比对「当前持有路径」与
    `cfg.at_port`，不一致当场丢弃旧句柄、按新端口重开。改完端口**下一次
    查询**即生效；巡检保留为兜底（长时间无 API 访问时也会释放旧句柄）。
- **纠正 `TIOCEXCL` 的效力描述（文档与代码注释同步）**
  - 原表述：`exclusive(true)` 让"其他进程 `open()` 会直接拿到 `EBUSY`"，
    并称之为"内核级保证"。
  - 实测：`exec 3</dev/ttyUSB1`、`head -c 1`、`dd` 三个测试**全部成功打开**
    （`rc=0`），即"内核级保证"不成立。
  - 根因：`tty_ioctl(2)` 明确写了 `They fail with EBUSY, except for a process
    with the CAP_SYS_ADMIN capability`。OpenWrt 上一切以 root 运行，
    `TIOCEXCL` 形同虚设；真正起作用的是 `flock`（建议锁）。
  - 处置：代码注释、README、CHANGELOG 全部改为准确表述 —— `flock` 挡住
    同机制的程序（本插件的端口探测、第二个实例），`TIOCEXCL` 对 root 无效。

### 新增

- **AT 口占用主动观测 `at::other_openers()`**：扫描 `/proc/*/fd`，
  找出除本进程外还打开了该 tty 的进程号。内核不提供的强制排他，
  由这条观测补上 —— 不可强制的部分至少是**可观测**的。
- `AtStats` 增加 `other_pids` 字段（`fm350d ports` 与 `/api/ports` 均下发）。
  `AtStats` 的填充改为"锁内取状态、锁外扫 `/proc`"，避免拖长 AT 串行锁的占用。
- daemon 巡检在占用者集合**发生变化**时打日志：
  `警告：AT 口 /dev/ttyUSB1 另有进程打开（pid [N]），独占事实上已被破坏`，
  恢复时打 `AT 口 /dev/ttyUSB1 恢复独占`。只在变化时打印，避免每轮刷屏。
- 「服务设置 → AT 口当前状态」新增独占结论：`独占有效：无其他进程打开该端口`，
  或被抢占时列出 `另有 N 个进程也在打开该端口（pid ...）`。

### 文档

- `README.md`：§3 关键点 1 拆成「排他锁 / 独占可观测 / 持久持有 / 改完即生效 /
  释放路径」；§6 的独占验证命令从 `cat /dev/ttyUSB1`（结论错误）改为读取
  `stats` 四个字段，并说明为何不能用 `cat` 判断；验收清单「AT 口独占」行重写，
  新增「配置改完即生效」行；「已知注意事项」把 AT 口占用拆成
  「申请不到端口」与「别人闯进来」两个相反方向；§9 设计取舍补充
  「独占强度」「配置生效」两行；§8 补充 `stats` 字段说明。

### 测试

- 单元测试 44 项全部通过（新增 `other_openers_never_reports_self_or_missing_path`：
  不存在的设备应返回空、自己打开的文件不得把自己算成占用者）。

## 1.0.0-r8

AT 口策略定为「独占 + 持久持有」，并重写项目文档。

### 变更

- **AT 口改为持久独占：整个运行期不释放**
  - 语义：`fm350d` 首次访问时惰性打开端口，此后**一直持有到进程退出**。
    正常运行期间不做任何空闲释放，AT 口在整个服务生命周期内只属于本插件。
  - 为什么不做空闲释放：曾评估"空闲 N 秒归还端口"的方案（好处是便于临时接
    串口工具排查），最终不采用——它引入两个问题：一是端口在释放与重开之间
    形成竞争窗口，与"必须独占"的目标相悖；二是每次重开都要重新握手
    （数百毫秒），而一次状态查询会串起二十余条 AT 指令，反复开关会显著拖慢交互。
  - 保留的唯一释放路径：
    1. **串口读写异常**——丢弃句柄，下次调用重新独占打开；
    2. **用户在 LuCI 改了 `at_port`**——daemon 巡检时发现当前持有的路径与
       配置不一致，释放旧句柄，下次访问按新端口打开，**无需重启服务**。
  - 新增 `AtHandle::current_path()` 支撑上述第 2 点；新增 `AtHandle::stats()`
    暴露持有状态与计数。
  - 「服务设置 → AT 串口」新增只读项「AT 口当前状态」：显示是否持有、
    已持续独占的秒数、累计打开 / 释放次数，可直接确认"全程独占"。

### 加固

- **独占语义显式化**：打开端口统一传 `exclusive(true)`。在 Linux 上这会让
  串口层执行 `TIOCEXCL` 并加排他文件锁，其他进程再 `open()` 同一设备节点
  会直接得到 `EBUSY`，而不是与后端交错收发。该行为是串口层的默认能力，
  仍显式写入代码——"必须独占"是硬约束，写进代码才可审查。
- **打开失败原因中文化**：`Unable to acquire exclusive lock` 一类底层错误
  会被翻译为「端口已被其他程序独占」，权限不足 / 设备不存在也各有对应文案，
  便于在 LuCI 上直接定位。

### 修复

- 移除了对串口 trait 上并不存在的 `as_raw_fd()` 的调用。该方法只是具体实现
  类型的能力，在 trait 对象上不可用，会导致 Linux 侧编译失败。
  独占职责改由 `exclusive(true)` 承担。

### 文档

- **重写 `README.md` 与 `CHANGELOG.md`**：按当前实现重新组织内容，
  补齐 AT 口独占语义、端口选择、验收清单与设计取舍。
  本插件为自研全新实现，文档中不保留任何外部项目来源的描述。

### 测试

- 单元测试 43 项全部通过，覆盖端口枚举与排序、Fibocom 描述符识别、
  sysfs 属性逐级查找、打开错误翻译，以及此前的信号换算、频段反推、
  温度精度、综合信号、PDU 编解码、IMEI 校验等。

## 1.0.0-r7

AT 端口不再写死，可在 LuCI 中自主选择。

### 新增

- **AT 端口枚举（后端）**
  - 扫描 `/dev/ttyUSB*` 与 `/dev/ttyACM*`，读取 sysfs 得到内核驱动
    （`option` / `usbserial` / `cdc_acm` …）、USB `VID:PID`、厂商与产品名。
  - 逐个尝试独占打开以探测占用情况：只打开随即释放，不发送任何数据，
    因此不会干扰正在进行的 AT 会话；对已被占用的端口会直接失败，
    这本身就是"独占生效"的证据。
  - 识别 Fibocom 设备（VID `2cb7`，或产品 / 厂商名含 Fibocom、FM350）。
  - 排序规则为「当前配置端口 → 疑似 Fibocom → 设备名」，
    前端下拉因此把最可能的选项排在最前。
  - 新增命令 `fm350d ports [--no-probe]`、本地 API `/api/ports`、
    ubus 方法 `luci.fm350.ports`；ACL 同步放行。

- **AT 端口自主选择（前端）**
  - 「服务设置 → AT 串口」的「AT 端口」由文本框改为下拉选择，
    每项显示 `路径 · 驱动 · VID:PID · 产品名 · 占用状态`。
  - 当前值不在候选列表时（设备已拔出，或为手填路径）自动补一项，
    避免打开页面显示空白、保存后又把配置写没。
  - 保留「手动输入其他路径…」哨兵项，配合独立输入框支持非常规节点。
  - 新增「重新探测」按钮，探测结果以通知形式列出各端口驱动与占用情况。

### 加固

- **`at_port` 写入校验**：必须是绝对路径。避免误填 `ttyUSB1` 这类相对值后
  `open()` 在当前工作目录下静默失败，而界面却显示"保存成功"。

### 测试

- 新增 6 项单元测试（`at::poll_tests`）：候选端口前缀识别、Fibocom 描述符
  识别、sysfs 属性逐级向上查找、打开错误翻译、端口排序优先级。

## 1.0.0-r6

修复温度数值的浮点精度溢出，并新增两个信号派生指标。

### 修复

- **温度值以 f32 存储，序列化后出现长尾小数**
  - 现象：`fm350d status` 的 `temperature` 字段输出
    `"soc_max":47.20000076293945`、`"peak":47.20000076293945`，
    而模组上报的原始读数只有 3 位小数（`+GTSENRDTEMP:1,47200` = 47.200 ℃）。
  - 根因：温度用 f32 存储。取整函数先把 `raw/1000` 舍入到 1 位小数，
    但 47.2 这类十进制小数在二进制浮点中无法精确表示，f32 舍入后最接近的值
    是 47.20000076293945，序列化时又按 f32 的最短往返表示把它原样写出。
    页面上因为前端又舍了一次所以看不出问题，但 CLI / API 的原始输出已是脏数据。
  - 修复：`Temperature` 的全部字段由 `f32` 改为 `f64`，温度侧改用独立的
    `round1_f64()` 取整。f64 的最短往返表示为 `47.2`，输出即干净。
  - 影响面说明：`round1()`（f32）**保持不动**，仍供信号换算使用——
    信号值都是 0.5 的整数倍，在二进制下可精确表示，不存在该问题。
    两者的分工已写入代码注释。

### 变更

- **状态页新增两个信号派生指标：`信号质量（RSRQ）` 与 `综合信号（SIGNAL）`**
  - 「网络概览」扩为 8 张卡片，顺序为
    综合信号 → 运营商 → 网络类型 → 信号强度（RSRP）→ 信号质量（RSRQ）
    → 信噪比（SINR）→ 服务小区 → 模组温度。
  - **信号质量（RSRQ）**：主值为 RSRQ(dB)，并给出质量等级标签
    （`优 ≥ -10 dB`、`良 ≥ -15 dB`、`中 ≥ -19.5 dB`、其余为 `差`），
    阈值直接写在卡片副标题上，不需要翻文档即可核对。
  - **综合信号（SIGNAL）**：把 RSRP / RSRQ / SINR 各自线性归一化到 0..100
    后加权平均，权重 `SINR 0.40 > RSRP 0.35 > RSRQ 0.25` —— SINR 最能反映
    实际可用性。归一化的标称区间取各指标的可测范围：

    | 指标 | 标称区间 | 归一化 |
    | --- | --- | --- |
    | RSRP | -140 ~ -44 dBm | `(v + 140) / 96 × 100` |
    | RSRQ | -19.5 ~ -3 dB | `(v + 19.5) / 16.5 × 100` |
    | SINR | -23 ~ 30 dB | `(v + 23) / 53 × 100` |

    超出区间即截断；得分映射到 5 格信号条与 `优 / 良 / 中 / 差` 文字等级。
  - **缺失指标不参与计算，并按可用权重重新归一化**，而不是按 0 分计入——
    否则 LTE 下没有 SINR 时，得分会被系统性拉低，与 NR 场景不可比。
    后端用 `overall_used` 回传实际参与计算的指标名，界面如实展示，
    便于区分"模组上报值"与"派生值"。
  - 实测：RSRP `-81 dBm` / RSRQ `-11.0 dB` / SINR `15.0 dB`
    → 归一化 `61.5` / `51.5` / `71.7` → 加权 **`63.1 / 100`，等级 4，「良」**。

### 其他

- `Signal` 新增 `rsrq_grade`、`overall`、`overall_level`、`overall_grade`、
  `overall_used` 五个字段。
- 前端 CSS 新增等级标签样式（`fm350-tag-*`）与最高温行高亮
  （`fm350-temp-hot`）。
- 新增 8 项单元测试覆盖归一化、权重、缺失指标重归一化、等级阈值与
  温度 JSON 无浮点噪声，单元测试总数 30 → 38，全部通过。
- `PKG_RELEASE` 由 5 提升到 6。

## 1.0.0-r5

状态页改为「网络概览」优先：运营商、网络类型、频段、信号强度、信噪比、
服务小区提到首屏卡片；并修复频段为空与运营商只显示数字码两个实机问题。

### 变更

- **状态页重构为六段式，首屏即网络概览**
  - 「网络概览」卡片行（6 张卡，单卡更宽以容纳长值）：

    | 卡片 | 主值 | 副标题 |
    | --- | --- | --- |
    | 运营商 | `中国移动 (46000)` | 注册状态 |
    | 网络类型 | `5G NR` + 信号等级标签 | 频段 / 带宽档位 |
    | 信号强度（RSRP） | 信号条 + `-81 dBm` | `RSSI … dBm` / `CSQ …` |
    | 信噪比（SINR） | `17.0 dB` | `RSRQ … dB` / 等级 |
    | 服务小区 | `PCI 128` | `ARFCN` / `TAC` / `CID` |
    | 模组温度 | `46.1 ℃`（`md_5g`） | SoC 峰值 / 全片最高 / 传感器路数 |

  - 其余卡片移入「连接与接口」（模组型号、AT 通道、PDP 上下文、IPv4、DNS）。
  - 新增信号等级标签（`优 / 良 / 中 / 差`，带配色）：
    优先按 SINR（`≥ 20 / ≥ 13 / ≥ 0 / < 0` dB），无 SINR 时退回 RSRP
    （`≥ -80 / ≥ -90 / ≥ -100 / < -100` dBm）。阈值集中在一处便于核对；
    **该等级只用于展示，不参与任何链路判定**。
  - 「信号细节」表补充 `运营商`、`网络类型`、`频段来源`、`带宽档位`、
    `信号等级`（附所用阈值）等行，并保留每项的 `信号来源`。
  - 页面底部说明变更：明确「频段可能为推算值」「运营商名称来自本地表」，
    避免把派生值误读为模组上报值。

### 修复

- **频段恒为空（`AT+GTCCINFO?` 的 `<band>` 字段未上报）**
  - 现象：状态页「频段」显示 `-`，而 `ARFCN` / `PCI` 都有值。
  - 根因：三种制式的服务小区第 9 个字段均为 `<band>`，但实机在该小区下
    **该字段无输出**（`1,9,460,0,149002,C2840C002,504990,128,,,17,76,76,64`
    第 9 位为空），属模组侧不上报，不是解析错误。
  - 修复：`<band>` 为空时按 ARFCN / EARFCN 反推频段号，并**显式标注来源**：
    - NR 按 3GPP TS 38.104 全局频率栅格（0–3000 MHz 用 5 kHz 步长、
      3000–24250 MHz 用 15 kHz 步长）换算为频率，再查 TS 38.101-1 的频段范围；
    - LTE 直接按 3GPP TS 36.101 的各频段 EARFCN 取值区间判定（不引入浮点换算）；
    - `n38` 的下行频段完全落在 `n41` 之内、`n77` 与 `n78` 亦重叠，
      此时标注为 `n38/n41`、`n77/n78`，**不做二选一的猜测**；
    - 落在本地表未覆盖的范围则保持为空，宁可显示 `-` 也不填推测值；
    - WCDMA 的 UARFCN 编号体系不同，**不参与推算**。
  - 实测：NARFCN 504990 → 504990 × 5 kHz = 2524.95 MHz → `n41`。
  - `Signal` 新增 `band_source` 字段，界面给出「频段来源」一行，
    明确区分「模组上报」与「由 ARFCN 推算（模组未上报）」。

- **运营商只显示数字码 `46000`**
  - 现象：状态页「网络注册」副标题显示 `46000 · 5G NR`。
  - 根因：`AT+COPS?` 返回 `+COPS: 0,2,"46000",11`，格式位为 `2`（数字格式），
    模组按数字码返回，不是解析错误。
  - 修复：本地按 MCC/MNC 补一个可读名（中国移动 / 中国联通 / 中国电信 /
    中国广电 / 中国铁通），界面显示为 `中国移动 (46000)`——
    **原始数字码始终保留**在 `operator` 字段，新增 `operator_name` 只作展示。
    未收录的编码返回空串，界面自动回落到数字码。

### 其他

- `Signal` 结构新增 `operator_name`、`bandwidth`、`band_source` 三个字段
  （`bandwidth` 取自 `AT+GTCCINFO?` 服务小区第 10 个字段，本模组亦可能为空）。
- 新增 5 个单元测试覆盖频段反推（含 `n38/n41`、`n77/n78` 重叠标注、
  3000 MHz 以上改用 15 kHz 步长、表外返回 `None`）与运营商查表，
  单元测试总数 25 → 30，全部通过。
- `PKG_RELEASE` 由 4 提升到 5。
- 部署顺序修正：**必须先停服务再 `apk del`**。若先卸载，`/etc/init.d/fm350d`
  已被删除，`stop` 无从执行，procd 仍托管旧进程并持有 `/dev/ttyUSB1`，
  新守护进程会报 `Unable to acquire exclusive lock on serial port`。

## 1.0.0-r4

修复实机反馈：状态页「信号细节」全为空、温度恒显示为 `1`。

### 修复

- **信号细节全部为空（RSRP / RSRQ / SINR / 频段 / PCI / ARFCN / LAC / 小区 ID）**
  - 现象：状态页「信号」卡片显示 `CSQ 99`、`未知`，下方「信号细节」整表为 `-`。
  - 根因一：**本模组 `AT+CSQ` 恒返回 `99,99`**，而原实现只读 `AT+CSQ`。
    `99` 在 3GPP 中定义为"不可用"，于是 RSSI 恒为空、CSQ 恒为 99。
  - 根因二：原 `AT+GTCCINFO?` 解析要求响应行中**含字面量 `PCI`**，
    而实机返回的是纯逗号分隔数字，无任何字段名，`PCI` 永不命中 →
    频段 / PCI / ARFCN / LAC / 小区 ID 永远解析不出来。
  - 实机证据（ImmortalWrt SNAPSHOT / FM350-GL）：

    | 命令 | 返回 |
    | --- | --- |
    | `AT+CSQ` | `+CSQ: 99,99`（恒不可用） |
    | `AT+CESQ` | `+CESQ: 99,99,255,255,255,255,65,75,75` |
    | `AT+GTCCINFO?` | `1,9,460,0,149002,C2840C002,504990,128,,,15,74,74,64` |

  - 修复：
    1. 信号数值改读 **`AT+CESQ`**（3GPP TS 27.007 §8.69），字段顺序
       `<rxlev>,<ber>,<rscp>,<ecno>,<rsrq>,<rsrp>,<ss_rsrq>,<ss_rsrp>,<ss_sinr>`；
    2. 服务小区改按 `AT+GTCCINFO?` 首个字段 `<IsServiceCell>==1` 定位，
       再用 `<rat>` 决定字段布局；
    3. 新增 3GPP 阶梯索引换算函数（CESQ 返回的是**索引**而非 dBm/dB）。
  - 换算表（严格按 3GPP 区间下界取值）：

    | 制式 | `<rat>` | 指标 | 索引位 | 换算（取区间下界） |
    | --- | --- | --- | --- | --- |
    | NR | 9 | SS-RSRP | 7 | 1 → -156 dBm，步长 1 dB；126 → ≥ -31 |
    | NR | 9 | SS-RSRQ | 6 | 1 → -43 dB，步长 0.5 dB；126 → [19.5, 20) |
    | NR | 9 | SS-SINR | 8 | 1 → -23 dB，步长 0.5 dB；127 → ≥ 40 |
    | LTE | 4 | RSRP | 5 | 1 → -140 dBm，步长 1 dB；97 → ≥ -44 |
    | LTE | 4 | RSRQ | 4 | 1 → -19.5 dB，步长 0.5 dB；34 → ≥ -3 |
    | WCDMA | 2 | RSCP | 2 | 1 → -120 dBm，步长 1 dB；96 → ≥ -25 |
    | WCDMA | 2 | Ec/Io | 3 | 1 → -24 dB，步长 0.5 dB；49 → ≥ 0 |
    | GERAN | — | rxlev | 0 | 1 → -110 dBm，步长 1 dB；63 → ≥ -48 |

    即索引 `n` 对应区间 `[base + (n-1)·step, base + n·step)`，实现取该区间
    **下界**。索引 `0` 表示"低于可测下限"。
  - `255` 一律视为未检出。实测 `+CESQ: 99,99,255,255,255,255,65,75,75`
    落在 NR 分支：SS-RSRQ = 65 → -11.0 dB，SS-RSRP = 75 → -82 dBm，
    SS-SINR = 75 → 14.5 dB，与现场读数一致。
  - LTE 的 SINR 不在 CESQ 中，改取服务小区 `<rssnr_value>`
    （该值本身即 dB，有效范围 -100..100，255 无效）。
  - `rssi_dbm` 在 CSQ 不可用时以 CESQ 的 `rxlev`（GERAN 档）兜底。

- **温度恒显示为 `1`**
  - 现象：状态页「温度」卡片显示 `1`。
  - 根因：原实现调用的 `AT+GTTHERMAL?` 返回的是 `+GTTHERMAL: 1`，
    该值**是状态标志（1 = 温控正常），并非温度**；
    而真正的温度命令 `AT+GTSENRDTEMP?`（读形式）在本模组上
    直接回 `+CME ERROR: phone failure`，因此从未取到过温度。
  - 实机证据：

    | 命令 | 返回 | 结论 |
    | --- | --- | --- |
    | `AT+GTTHERMAL?` | `+GTTHERMAL: 1` | 状态标志，**不是温度** |
    | `AT+GTSENRDTEMP?` | `+CME ERROR: phone failure` | 读形式不支持 |
    | `AT+GTSENRDTEMP=0` | `+GTSENRDTEMP:1,47778` … `+GTSENRDTEMP:23,45211` | **正确用法**，23 路传感器 |

  - 修复：改调 `AT+GTSENRDTEMP=0`，逐路解析 `+GTSENRDTEMP:<id>,<raw>`，
    单位 0.001 ℃（`raw ÷ 1000`，保留 1 位小数）；`raw == 0` 表示该路未装配，
    直接跳过。
  - `Status.temperature` 由字符串改为结构化对象：
    `{ modem, soc_max, peak, sensors }` —— `modem` 取 5G 基带（传感器 10，
    `md_5g`），`soc_max` 取传感器 1，`peak` 为全部有效读数的最高温，
    `sensors` 为全部 `(编号, ℃)`。新增 `sensor_name()` 给出编号对照名。

### 变更

- 前端 `status.js` 适配：
  - 温度卡片主值改为模组温度（`md_5g`），副标题给出
    `SoC 峰值 / 全片最高 / 有效传感器路数`；
  - 新增「温度传感器」明细表，最高温一行高亮；
  - 「信号细节」补充 `RSSI`、`CSQ`、`BER`、`制式`、`信号来源` 行，
    `RSRQ` / `SINR` 统一按 1 位小数格式化；
  - 信号格数在 CSQ 不可用时按 RSRP 估算（仅可视化，不参与任何判定）。
- `Signal` 结构：`rsrq` / `sinr` 由 `Option<i32>` 改为 `Option<f32>`，
  新增 `source` 字段记录本次数值的实际来源（如 `AT+CESQ (5G NR)`）。

### 其他

- 新增 7 个单元测试覆盖阶梯索引换算与传感器命名，用例含实机真实值
  （`ss_rsrp_dbm(75) == -82`、`ss_rsrq_db(65) == -11.0`、`csq 99` 未知、
  `rxlev 99` 未知），单元测试总数 18 → 25，全部通过。

## 1.0.0-r3

修复「所有带参方法被 ubus 拒绝」的致命缺陷（前端按钮点了没反应）。

### 修复

- **rpcd ucode 插件缺少 ubus 参数签名（带参方法全部不可用）**
  - 现象：`ubus -v list luci.fm350` 显示所有方法签名为空 `{}`；
    任何带参调用（如 `ubus call luci.fm350 at '{"cmd":"AT+CSQ"}'`）返回
    `Invalid argument`。前端表现为：页面能打开（无参方法正常），
    但拨号、AT 终端、锁频、锁小区、短信发送/删除、IMEI 写入、制式优先级、
    卡槽切换、USB 模式、键值设置等**所有带参操作全部失败**。
  - 根因：rpcd 依据方法定义中的 `args` 字段生成 ubus 方法签名。
    本插件从未声明 `args`，签名即空 `{}`，而 ubus 对参数是**严格校验**的，
    于是以 `UBUS_STATUS_INVALID_ARGUMENT` 拒绝任何参数对象。
  - 实测（同一固件上的 ubus 严格性验证）：

    | 调用 | 结果 |
    | --- | --- |
    | `luci.getVersion` + `{}` | 正常（零参方法接受空对象） |
    | `luci.getVersion` + `{"bogus":"x"}` | Invalid argument（多余键被拒） |
    | `luci.getInitList` + `{"name":123}` | Invalid argument（String 参数收到 Integer） |
    | `luci.setLocaltime` + `{"localtime":"abc"}` | Invalid argument（Integer 参数收到 String） |
    | `luci.getInitList` + `{"name":"network"}` | 正常（类型一致） |

  - 修复：为 **13 个带参方法**补齐 `args` 声明（形如 `args: { 名: 默认值 }`，
    默认值的类型即签名类型）。全部采用字符串类型，前端也一律传字符串。

- **前端参数类型对齐（配合上述严格校验）**
  - `api.imeiWrite(value, 1)` → `api.imeiWrite(value, '1')`
    （`confirm` 已声明为 String，传数字会被 ubus 直接拒绝）
  - `api.smsDelete(msg.index)` → `api.smsDelete('' + msg.index)`
    （后端返回的 `index` 是数字，需转字符串）

- **`confirm` 判定改为显式字符串比较**
  - ucode 中 `'0'` 是**真值**，原来的 `if (!confirm)` 拦不住 `confirm='0'`；
    改为 `if (confirm != '1')`。
  - 其余数值型参数（`sim` / `cfun` / `usbmode` / `sms delete`）同样统一
    先经 `s()` 转字符串再比较，避免同类陷阱。

### 说明

- 页面的「无参方法」（状态、信息、信号、PDP、网络、小区、锁频查询、配置、
  短信列表、IMEI 读取）在 r2 中已可用，本版修的是**带参方法**。
- 新增的自检手段：`ubus -v list luci.fm350` 应显示每个方法的参数签名
  （例如 `"at":{"cmd":"String"}`），若为 `{}` 则说明 args 声明缺失。

## 1.0.0-r2

修复实机反馈：PDP 激活判据误判导致拨号必然失败；补全 IMEI 写入的 Luhn 提示。

### 修复

- **PDP 激活状态误判（表现为拨号每 30 秒必然失败）**
  - 现象：`logread -e fm350d` 反复出现
    `fm350d: 拨号失败: 激活 PDP 失败: +CME ERROR: 5847`；
    与此同时 `eth2` 无地址、`network.fm350` 接口未创建。
  - 根因：原实现**仅**以 `AT+CGACT?` 判定 `active`。FM350 实机对该命令
    只回裸 `OK`（不下发 `+CGACT:` 行），于是 `active` 恒为 `false`。
  - 连锁后果：
    1. `pdp()` 因 `active=false` 跳过 `AT+CGPADDR`，`ipv4` 恒为空；
    2. `dial()` 的幂等短路条件 `active && !ipv4.is_empty()` 永不成立；
    3. `dial()` 重复下发 `AT+CGACT=1,1`，模组回 `+CME ERROR: 5847`
       （重复激活 PDP），被原逻辑判定为失败。
  - 实机证据（ImmortalWrt SNAPSHOT / FM350-GL）：

    | 命令 | 返回 | 说明 |
    | --- | --- | --- |
    | `AT+CGACT?` | `OK` | 无 `+CGACT:` 行，**不可**作为唯一判据 |
    | `AT+CGPADDR=1` | `10.5.23.212` | 说明 PDP 实际已激活 |
    | `AT+CGCONTRDP=1` | `+CGCONTRDP: 1,,"cmiot5g","","","221.179.38.7",...` | 3GPP 标准，仅激活时下发 |
    | `AT+CGACT=0,1` | `+CME ERROR: 54015` | 模组拒绝去激活，地址仍然保留 |

  - 修复：激活判据改为**三源合并**，任一成立即视为已激活：
    1. `AT+CGPADDR=<cid>` 返回有效非零地址（最可靠）；
    2. `AT+CGCONTRDP=<cid>` 返回 `+CGCONTRDP:` 行（并取其 DNS 作为备用来源）；
    3. `AT+CGACT?` 确有 `+CGACT:` 行且为 `<cid>,1`。
  - `dial()` 对激活类错误改为「以是否取到地址为准」：轮询 5 次仍无地址才报错，
    避免把「重复激活」误判为失败。
  - 新增地址有效性判定 `is_valid_ipv4` / `is_valid_ipv6`，正确剔除 FM350
    在 IPv6 未分配时回形如 `0.0.0.0.0.0.0.0.0.0.0.0.0.0.0.1`（16 段点分十进制）
    的伪地址，避免其被误当成 IPv4。
  - `raw` 诊断字段加入 `AT+CGCONTRDP=<cid>`，便于排障。

- **IMEI Luhn 校验提示未接线**
  - 原设计注释写明「Luhn 校验作为提示（部分厂商 IMEI 不严格符合）」，
    但 `write()` 从未调用 `luhn_ok`（编译期 `function luhn_ok is never used`
    告警即为证据），提示实际缺失。
  - 现已接线：`WriteResult` 新增 `luhn_ok` 与 `warning` 字段；
    校验位不通过时**仅提示不阻断**。
  - 前端 `settings.js` 增加同算法的客户端预检与后端 `warning` 回显。

### 其他

- `PKG_RELEASE` 由 1 提升到 2。
- 新增 5 个单元测试覆盖地址有效性判据（用例取自实机真实返回值），
  单元测试总数 13 → 18，全部通过。

## 1.0.0

首个版本。Fibocom FM350-GL 的 OpenWrt / ImmortalWrt 管理插件，
后端以 Rust 实现（`fm350d` 单静态二进制），前端为 LuCI JS 原生页面。
本插件为全新实现，拥有独立配置（UCI `fm350`）与独立后端，
不依赖 Python，不依赖任何其他 WebUI 形态的文件。

### 新增

- **Rust 后端 `fm350d`**
  - 单静态二进制，交叉编译为 `aarch64-unknown-linux-musl`
  - 两种运行形态：`daemon`（独占 AT 口 + 本地 JSON API + 自动拨号 + 路由守护）
    与一次性 CLI（daemon 在运行时自动经本地 API 转发，避免争抢串口）
  - AT 串口访问层遵循 AT 通道的一问一答语义：串行化下发、下发前清空缓冲、
    按结果码判定响应结束、剥离回显与 URC
  - 完整命令集：状态、信息、信号、PDP、拨号、断开、锁频、锁小区、短信、模组控制

- **LuCI 前端**
  - 菜单：网络 → Mobile Network → FM350-GL，六个子页面由 LuCI 渲染为顶部 tab
  - 菜单通过 `/usr/share/luci/menu.d/luci-app-fm350.json` 声明，
    不使用 Lua 控制器，也不依赖编译型 `.ut` 模板
  - 六个页面全部为 LuCI JS（`view` / `form`），状态页读取后端实时快照而非占位数据
  - 样式全部集中在 `fm350.css`，页面不使用内联样式

- **rpcd 集成**
  - `root/usr/share/rpcd/ucode/fm350.uc` 提供 `luci.fm350` 与 `luci.fm350.sms`
    两个 ubus 对象，参数一律单引号转义后拼进 shell
  - `root/usr/share/rpcd/acl.d/luci-app-fm350.json` 定义读写权限

- **短信**
  - PDU 模式收发，中文自动 UCS2、纯英文 GSM 7-bit
  - 支持列表、发送、删除、存储位置查询

- **锁频 / 锁小区**
  - `AT+GTACT` 锁制式与频段（2 = 4G、14 = 5G、20 = 自动，支持带频段参数）
  - `AT+EMMCHLCK` 锁小区 PCI
  - 制式优先级设置
  - 下发前自动 `AT+CFUN=0`，下发后自动 `AT+CFUN=1`

- **网络**
  - IPv4 静态 /32 接口（FM350 的 RNDIS 通道不提供 DHCP）
  - IPv6 以 `device=@fm350` 的 dhcpv6 子接口获取
  - onlink 默认路由 + 周期路由守护（netifd 不会为无网关接口下发设备路由）

- **打包**
  - Makefile 自包含（仅依赖 `rules.mk` / `package.mk`），SDK 无需 LuCI feed
  - 集成 Rust 交叉编译，按 `ARCH` 自动推导 Rust target triple
  - 界面文案直接使用简体中文，不安装 `.lmo`

### IMEI / 串号

- 提供读取、备份与写入（更换）能力
- 读取与备份始终可用；写入需同时满足：
  1. UCI `fm350.main.imei_write=1`（默认 0）
  2. 调用方显式传入 `confirm=1`
  3. 目标值为 15 位数字（并检查 Luhn 校验位）
- 写入前自动备份当前 IMEI 到 `/etc/fm350/imei.backup`，写入后回读校验，
  全过程记录系统日志
- 通用 AT 透传路径对 IMEI 写入类指令默认拒绝，避免误触

### 配置与运行形态

- 配置：UCI `/etc/config/fm350`（section `main`）
- 服务与后端：`/etc/init.d/fm350d` + `/usr/sbin/fm350d`

### 兼容性说明（目标固件）

在 ImmortalWrt SNAPSHOT（LuCI 26.261，ucode 2026.07 / `libucode20230711`）上
实测并规避以下固件差异：

- 固件 ucode **无 `json` 模块**：rpcd 插件不 `import json`，
  改为把后端 stdout 原样返回（`raw`），由浏览器端 JS 解析
- 固件 ucode **无 `String()` / `floor()`**：插件改用 `'' + v` 与
  `int()` 等可用函数，避免 `left-hand side is not a function`
- LuCI 22+ 的模板为编译后的二进制 `.ut`（`/usr/share/ucode/luci/template/`），
  文本 `.uc` 模板不会被渲染；因此本项目页面全部使用 JS view
- 固件**没有 `ubus.js`**：`'require ubus'` 会 404 并导致页面加载失败，
  前端改为 `'require rpc'` + `rpc.declare()`（ubus 能力在 `rpc.js` 中）
- 菜单改用 `/usr/share/luci/menu.d/*.json` 声明，不使用 Lua 控制器
- 后端 CLI 存在两条输出路径（守护进程 API 的具名键 / 本地直连的 `result`），
  前端 `fm350.api` 统一归一；并加 `flock` 单实例守卫，避免换包升级后
  出现两个实例争抢 AT 口
