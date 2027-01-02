# f32-atproxy — F32 AP 侧 EMBIND「确保绑定」守护（atproxy 3.0.1，Rust）

`firmware-29.24.02_F32_embind11` 线固件 `root.squashfs` 里的 `/usr/bin/atproxy`（2.3.0，clang，
源码未随发布保存）的 Rust 重写。与 [`f22-atproxy/`](../f22-atproxy/README.md)（F22 线 C 实现）并列，
**不参与主插件 Makefile 构建**，只随修改版 rootfs 提供。

**透传原始 AT：否。** 唯一的下行写命令是 `AT+EMBIND`（`=1` 绑定 / `=0` 解绑），
外加 `AT+EMBIND?` 回读；不碰 APN（CGDCONT）、不碰 IMEI（EGMR/EGMREXT），不下发任何拨号命令。

## 1. 为什么由模组自己下发

RNDIS 数据通道（L2P `M-RNDIS`）到激活 PDN（cid）的绑定，主机侧发同一条
`AT+EMBIND=1,"M-RNDIS",1` 只翻标志位、不生效（见 `docs/RNDIS-Analysis-Report.md`）；
必须由 AP 域进程经 `libmipc_api.so` 的 `mipc_sys_at_sync()` 在 MD 域内部下发。
2.3.0 已经这么做了，本目录是同一契约下的重写。

## 2. 与 2.3.0 的契约（全部保持）

| 项 | 契约 |
|---|---|
| 启动 | `openlog("atproxy", LOG_NDELAY\|LOG_PID, LOG_DAEMON)`；SIGTERM/SIGINT 置停止标志，SIGPIPE 忽略；URC 口 `/dev/ttyGS1`（`O_WRONLY\|O_NONBLOCK\|O_NOCTTY`） |
| MIPC 会话 | 守护 `mipc_init("pciot")`（ttyCMIPC12），CLI `mipc_init("fibo_framework_v2")`（ttyCMIPC13）；rc≠0 → 守护 exit 1、CLI 回落状态文件 |
| AT 调用 | `mipc_sys_at_sync(ps_id=0x10, struct{int at_ret; char at_res[]}, cmd)`，3 个参数 |
| 调度 | 开机 20 s 首检；已绑每 120 s 回读；未绑 15→30→60→120 s 退避 |
| 状态文件 | `/tmp/atproxy.state`（tmp+rename，0644）：`version= / bound= / cid=1 / last_why= / last_action= / last_ts= / last_lib_rc= / last_at_res=` |
| URC | `+GTEMBIND: rc=<lib_rc>,cid=<cid>,bound=<0|1>,why=<reason>\r\n` → `/dev/ttyGS1` |
| CLI | `-V/--version` → `atproxy 3.0.1`；`-h/--help` 用法；`status`（实时回读，失败回落状态文件；exit 0=已绑，1=未绑/未知）；`once`（立即跑一个周期）；未知参数 exit 2 |

## 3. 相对 2.3.0 的行为修正

| 项 | 2.3.0 | 3.0.1 | 原因 |
|---|---|---|---|
| 查询失败时 | `AT+EMBIND?` 失败（MIPC 瞬时错误、MD 忙）也走解绑→重绑 | **不下发任何 AT**，记 `query-failed` | 解绑会把 MD 侧 D2RM 刚建立的自动绑定拆掉 |
| 空绑定表 | 当作查询失败 | 合法的「未绑」，正常下发 bind；F32 实机短响应 `+EMBIND: 0`（只有状态码）同样按未绑处理 | 两种状态本来就该分开；短响应是 2.3.0 实机记录里的真实回包 |
| 回包解析 | `strstr("M-RNDIS")` + 任意非零数字即已绑 | 严格解析 `+EMBIND: <state>,"<L2P>",<cid>`，state==1 且 L2P/cid 都匹配才算已绑；裸的非零状态码（语义不明）按查询失败处理、不发任何 AT | cid 不参与判断会误判 |
| 时钟 | `time()` 墙钟排周期 | `CLOCK_MONOTONIC`，500 ms 片段可中断睡眠 | NTP 跳变会打乱周期 |
| 解绑→重绑兜底 | 每轮失败都做 | 仅当连续 3 次下发 bind 仍未确认才做（`rebind`），冷却 600 s | 保留清 D2RM 脏状态的能力，但不再滥用 |

动作标签：`confirm / bind / bind-unconfirmed / rebind / rebind-unconfirmed / query-failed`；
原因：`startup / keepalive / retry / once`。日志格式沿用 2.3.0（`logread -e atproxy`），
新增 `EMBIND(<reason>): bind cid=…` 与 `EMBIND(<reason>): query failed (…), no AT sent` 两条。

现场可调（环境变量）：`ATPROXY_FIRST` / `ATPROXY_KEEPALIVE` / `ATPROXY_RETRY`（秒）、
`ATPROXY_CID`（1..16，默认 1）、`ATPROXY_STATE`、`ATPROXY_URC`；
`ATPROXY_DRY_RUN=1` 不碰 MIPC（首检答 F32 短响应 `+EMBIND: 0`、之后答「已绑」），用于在主机上走完整条 bind 路径。

版本记录：

- **3.0.1**：修复 F32 未绑定短响应 `+EMBIND: 0` 被 3.0.0 判成「回包畸形 → 查询失败」的问题——
  那会让守护在真机上**永远不下发 bind**。依据是 2.3.0 的反编译（`lib_rc==0 && at_ret==0` 且响应含
  `+EMBIND:` 即查询成功，`M-RNDIS` 后跳过 `空格/Tab/引号/逗号` 取到非零数字才算已绑）与 embind11
  release 说明里的实机记录。
- 3.0.0：首个 Rust 版本。

## 4. MIPC ABI 与链接方式

- `mipc_init` / `mipc_deinit` 是 `libmipc_msg.so` 的裸 C 符号；`mipc_sys_at_sync` 在
  `libmipc_api.so` 里是 **C++ 修饰名**
  `_Z16mipc_sys_at_sync19mipc_sim_ps_id_enumP18mipc_sys_at_structPKc`，源码用 `#[link_name]` 绑定。
- **不能用静态 musl + `dlopen`**：静态 musl 的 `dlopen` 只是 stub（musl `src/ldso/dlopen.c`，
  恒返回 NULL，真正的加载器只编进 `libc.so`），主机单测全绿但真机必然失败。
  产物因此与 2.3.0 相同：**动态链接固件自带的 musl `libc.so`（1.1.24，加载器
  `/lib/ld-musl-aarch64.so.1`）并链接期依赖 `libmipc_api.so` / `libmipc_msg.so`**，不向目标
  rootfs 引入任何新库。
- 非 aarch64 目标（主机 / CI 跑单测）没有 MIPC 库，`src/mipc.rs` 用永远失败的桩实现，
  纯逻辑模块（`at` / `sched` / `state`）照常可测。
- `mipc_init` 内部会阻塞轮询 `/sys/kernel/ccci/boot` 直到 MD 启动完成（libmipc_msg 的行为，
  与 2.3.0 相同）；守护因此由 procd 拉起、不自己做重试。

## 5. 构建

前提：rustup stable + 目标 `aarch64-unknown-linux-musl`（主机单测另需 `x86_64-unknown-linux-musl`），
链接用 rustup 自带的 `rust-lld`；一份 F32 固件 `root.squashfs` 的解包树
（`unsquashfs` 或 7-Zip 均可，只读取 4 个 `.so`）。

```sh
bash build.sh <rootfs 解包目录>
# == fmt / clippy (target) / clippy (host) / build
# == artifact: target/aarch64-unknown-linux-musl/release/atproxy
```

`build.sh` 从 rootfs 取 `lib/libc.so`、`lib/libgcc_s.so.1`（按 `-lgcc_s` 的查找名放一份
`libgcc_s.so` 拷贝，SONAME 不变）、`usr/lib/libmipc_api.so`、`usr/lib/libmipc_msg.so`
放到 `target/fwlib/` 作为链接输入；**不把任何固件文件复制进源码树**，`target/` 不入库。

关键链接参数（见 `build.sh` 注释）：`-C target-feature=-crt-static -C relocation-model=static
-C link-self-contained=no`，库目录用早期的 `-L native=` 传入，crt 对象按完整路径显式给出。
去掉 self-contained 的 `libc.a` 搜索路径是必要的，否则会变成「静态 1.2.5 libc + 动态 1.1.24
libc.so」双 libc 混居。

产物核对（`readelf -d` / `readelf -l`）：ELF **EXEC**（同 2.3.0）、INTERP `/lib/ld-musl-aarch64.so.1`、
NEEDED `libmipc_api.so / libmipc_msg.so / libgcc_s.so.1 / libc.so`、RUNPATH `/usr/lib`、BIND_NOW。
再把产物的未定义动态符号与固件库导出做差集：**强引用必须全部满足**；`gettid`、
`__cxa_thread_atexit_impl` 在 musl 1.1.24 里没有，但 std 对二者是弱引用 + 回退，属预期。

主机单测：`cargo test --locked --manifest-path f32-atproxy/Cargo.toml`
（Windows 18 项 / Linux 22 项，差的是 unix 专用模块）。

当前源码在 rustc 1.98.0 下的产物：316,592 B，
SHA256 `4f3ec740c6cd4e1415092a1e6d7f7c17babdcb944a42e5551e5d7120c7c4d3d8`
（供与固件包内 `/usr/bin/atproxy` 比对；工具链变化会改变该值）。

## 6. 部署（rootfs 注入）

| 文件（本目录） | 目标路径 | 权限 |
|---|---|---|
| `target/aarch64-unknown-linux-musl/release/atproxy` | `/usr/bin/atproxy` | 755 |
| `files/atproxy.init` | `/etc/init.d/atproxy`（`START=99`，`respawn 3600 5 0`） | 755 |

```sh
unsquashfs -d rootfs root.squashfs          # 保留权限 / 软链 / dev/console
# 覆盖上面两个文件后，与出厂参数对齐重打包（同 f22-atproxy）：
mksquashfs rootfs root.squashfs \
    -noappend -comp xz -b 262144 -no-xattrs -all-root -no-exports -no-progress
```

`rootfs` 分区 0x2000000（32 MiB）；对 embind11 基线重打后镜像 20,275,200 B，
2367 个条目与原镜像逐一相同、只有上述两个文件不同。整包刷写时把发布包里的
`root.squashfs` 条目原地替换即可，其余条目不动。

## 7. 验证

| 层 | 做法 | 结果 |
|---|---|---|
| 门禁 | `cargo fmt --check`；`cargo clippy --locked --all-targets -- -D warnings`（host / x86_64 musl / aarch64 musl） | 通过 |
| x86_64 musl 冒烟 | 主机上跑 CLI | `-V` rc 0；未知参数 rc 2；无 MIPC 时 `status` → `source=none` rc 1、`once` rc 1；dry-run `status` rc 1 / `once` rc 0；守护 dry-run 收到 SIGTERM 后干净退出 |
| qemu-aarch64 | `QEMU_LD_PREFIX=<rootfs> qemu-aarch64-static ./atproxy -V`（sysroot 用固件 rootfs） | `-V` 通过即代表全部 NEEDED 可解析、BIND_NOW 重定位通过；dry-run `status`/`once`/守护（startup→bind，之后每周期 keepalive→confirm）通过；真实 MIPC 路径在 qemu 里卡在 `/sys/kernel/ccci/boot`，属库行为 |
| 真机 | 见下 | **尚未验证** |

真机验证清单：

```sh
atproxy -V                                   # atproxy 3.0.1
logread -e atproxy                           # started: client=pciot ps_id=0x10 cid=1 first=20s keepalive=120s retry=15s
atproxy status                               # bound=1, cid=1, source=live, why=live, version=3.0.1（rc 0）
cat /tmp/atproxy.state                       # last_why=keepalive / last_action=confirm
atproxy once                                 # 已绑时只 confirm（rc 0）
/etc/init.d/atproxy restart; ps | grep atproxy   # 只 1 个进程，无 respawn 风暴
```

与 MD 侧 D2RM 自动绑定联动时，atproxy 应只出现 `confirm only`，不再有 2.3.0 那种查询失败后的 `unbind`。

## 8. 已知限制

- 尚未在真机上验证（只到 qemu）；首个真机版本请保留 2.3.0 的 rootfs 以便回退。
- `mipc_init` 阻塞等待 MD 启动；若 ttyCMIPC12 被占用会直接返回失败，守护退出交 procd 重拉。
- URC 写 `/dev/ttyGS1`，主机侧能否收到取决于 USB 组合模式（与 F22 线相同的已知问题）。
- 同一固件里的 `rndis_opt`、`fm350_fdleak_fix.so` 源码不在仓库，本目录不覆盖它们。
