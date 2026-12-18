#!/usr/bin/env bash
#
# luci-app-fm350 发布构建脚本
#
# 双格式打包：
#   apk —— ImmortalWrt SNAPSHOT（apk-tools 3，新主线）
#   ipk —— ImmortalWrt 24.10.3 稳定版（opkg，兼容老版本固件）
# Rust 后端在本脚本里用 Rust 工具链 + rust-lld 交叉编译**一次**，
# 两个 OpenWrt SDK 只负责把预编译二进制打进包，不再各自跑 cargo。
#
# 产物：
#   dist-release/luci-app-fm350-<版本>-r<发布>.apk          （SNAPSHOT / apk）
#   dist-release/luci-app-fm350_<版本>-r<发布>_<架构>.ipk    （24.10 / opkg）
#   dist-release/SHA256SUMS
#   dist-release/openwrt-sdk-build.pem（固定签名公钥，便于校验包签名）
#
# apk 包签名密钥固定：私钥由 GitHub Secret FM350_APK_SIGNING_KEY 提供，
# 公钥随仓库 keys/fm350-package-signing.pem 一起发布。这样设备只需导入一次
# 公钥，后续所有版本都能验证，无需每次发版重新导入。OpenWrt SDK 的签名规则
# 只在 private-key.pem 不存在时才生成新密钥；这里在编译前把固定私钥放进 SDK，
# SDK 便不会重新生成，从而用固定密钥签名。
#
# 本脚本按 POSIX/Linux 取向编写，只在 Linux 上运行（CI 使用 ubuntu-latest）。
#
# 设计要点：
#   1. SDK 包名与 sha256 都从镜像站的 sha256sums 里读，不写死文件名——镜像站
#      更新快照后文件名会变，写死会让发布流程在某个周二早上突然红掉。
#   2. 断言只在 .pkgdir 暂存目录上做，不去解最终的包。OpenWrt 25.x 起
#      apk-tools 3 的容器格式是 ADB.pckg（魔数 "ADBd"），既不是 tar 也不是
#      gzip 流，每段独立压缩、偏移由索引表记录；按格式手工解析会跟着
#      apk-tools 版本漂移。.pkgdir 是 make 自己的中间产物，与打包器格式无关。
#   3. 断言"进包的文本文件与 git 源码逐字节一致"。这一条同时覆盖三种事故：
#      构建期间有人加了压缩步骤、行尾被 CRLF 污染、某个文件根本没被打进包。
#
set -euo pipefail

repo_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
work_dir="${FM350_WORK_DIR:-${RUNNER_TEMP:-/tmp}/fm350-release-sdk}"
output_dir="${repo_dir}/dist-release"

rust_target="${FM350_RUST_TARGET:-aarch64-unknown-linux-musl}"
pkg_name="luci-app-fm350"
# 固定签名公钥（随仓库发布，私钥在 GitHub Secret FM350_APK_SIGNING_KEY）
fixed_pub_key="${repo_dir}/keys/fm350-package-signing.pem"

# 双格式 SDK 源（可用环境变量覆盖，便于本地/镜像切换）
sdk_snapshot="${FM350_SDK_SNAPSHOT:-https://downloads.immortalwrt.org/snapshots/targets/mediatek/filogic}"
sdk_2410="${FM350_SDK_2410:-https://downloads.immortalwrt.org/releases/24.10.3/targets/mediatek/filogic}"

# 持久化 SDK / feeds 缓存目录：默认放在用户 cache 下，位于仓库与 work_dir
# 之外，避免被 cp -a 复制进 SDK 包源码，也方便 CI 用 actions/cache 按
# SDK sha256 缓存。缓存里绝不允许残留签名私钥（trap 与 build_one 末尾双保险）。
cache_root="${FM350_CACHE_DIR:-${XDG_CACHE_HOME:-${HOME}/.cache}/fm350}"
sdk_cache_root="${cache_root}/sdk"
signing_priv=""
derived_pub=""
active_sdk_dir=""

cleanup_secrets() {
	rm -f "${signing_priv:-}" "${derived_pub:-}" 2>/dev/null || true
	for d in "${sdk_cache_root}" "${active_sdk_dir:-}"; do
		[ -n "${d}" ] || continue
		find "${d}" -maxdepth 4 -type f \( -name 'private-key.pem' -o -name 'key-build' -o -name 'key-build.pub' \) -delete 2>/dev/null || true
	done
}
trap cleanup_secrets EXIT
trap 'cleanup_secrets; exit 130' INT TERM

step() { printf '\n==> %s\n' "$*"; }
fail() { printf '::error::%s\n' "$*" >&2; exit 1; }
note() { printf '    %s\n' "$*"; }

pkg_version="$(sed -n 's/^PKG_VERSION:=//p' "${repo_dir}/Makefile")"
pkg_release="$(sed -n 's/^PKG_RELEASE:=//p' "${repo_dir}/Makefile")"
[ -n "${pkg_version}" ] || fail "无法从 Makefile 读取 PKG_VERSION"
[ -n "${pkg_release}" ] || fail "无法从 Makefile 读取 PKG_RELEASE"

step "构建 ${pkg_name} ${pkg_version}-r${pkg_release}（apk + ipk 双格式）"

# ---------------------------------------------------------------- Rust 目标

step "确认 Rust 交叉编译目标 ${rust_target}"
# rustup 未必在 PATH 上：CI 的 setup-rust-toolchain 会放进去，但裸机/容器里
# 常见情况是 rustup 装在 ~/.cargo/bin 而 PATH 只显式带了 cargo。这里按
# PATH → $CARGO_HOME → ~/.cargo/bin → 常见位置依次查找，并把找到的目录前置到
# PATH，避免 rustup 与 cargo 来自两套不同的工具链。
rustup_bin="$(command -v rustup 2>/dev/null || true)"
if [ -z "${rustup_bin}" ]; then
	cargo_home_bin=""
	[ -n "${CARGO_HOME:-}" ] && cargo_home_bin="${CARGO_HOME}/bin/rustup"
	for cand in ${cargo_home_bin} "${HOME}/.cargo/bin/rustup" /usr/local/cargo/bin/rustup \
		/usr/local/rustup/bin/rustup /usr/bin/rustup; do
		if [ -x "${cand}" ]; then
			rustup_bin="${cand}"
			break
		fi
	done
fi
[ -n "${rustup_bin}" ] || fail "未找到 rustup；Makefile 用 cargo 交叉编译，需要 rustup 提供 ${rust_target} 标准库"
PATH="$(dirname "${rustup_bin}"):${PATH}"
export PATH
note "rustup: ${rustup_bin}"
if ! rustup target list --installed | grep -qx "${rust_target}"; then
	rustup target add "${rust_target}"
fi
rustup target list --installed | grep -qx "${rust_target}" || fail "Rust target ${rust_target} 不可用"
note "$(rustc --version) / $(cargo --version) / $(command -v cargo)"

# ---------------------------------------------------------------- Rust 交叉编译

mkdir -p "${work_dir}"
step "用 Rust 工具链交叉编译 ${rust_target} 后端（仅编译一次）"
rust_sysroot="$(rustc --print sysroot)"
rust_host="$(rustc -vV | awk '/^host:/ { print $2 }')"
default_lld="${rust_sysroot}/lib/rustlib/${rust_host}/bin/rust-lld"
rust_linker="${FM350_RUST_LINKER:-}"
if [ -z "${rust_linker}" ]; then
	[ -x "${default_lld}" ] || fail "未找到 rust-lld（${default_lld}），请设置 FM350_RUST_LINKER"
	rust_linker="${default_lld}"
fi
note "linker: ${rust_linker}"
rust_target_env="$(printf '%s' "${rust_target}" | tr 'a-z-' 'A-Z_')"
rust_linker_var="CARGO_TARGET_${rust_target_env}_LINKER"
prebuilt_bin="${repo_dir}/rust/target/${rust_target}/release/fm350d"
if ! env "${rust_linker_var}=${rust_linker}" \
	cargo build --locked --manifest-path "${repo_dir}/rust/Cargo.toml" \
		--release --target "${rust_target}" >"${work_dir}/build-rust.log" 2>&1; then
	printf -- '---- Rust 交叉编译失败，日志尾部 40 行 ----\n' >&2
	tail -n 40 "${work_dir}/build-rust.log" >&2
	fail "Rust 交叉编译失败，完整日志：${work_dir}/build-rust.log"
fi
[ -s "${prebuilt_bin}" ] || fail "Rust 交叉编译产物缺失：${prebuilt_bin}"
file "${prebuilt_bin}" | grep -q 'aarch64' \
	|| fail "Rust 交叉编译产物不是 aarch64：$(file -b "${prebuilt_bin}")"
note "$(file -b "${prebuilt_bin}") / $(wc -c <"${prebuilt_bin}") bytes"

# ---------------------------------------------------------------- 单格式构建

# 每个格式独立下载/解压 SDK 并在其中编译；产物与断言按格式分别执行。
build_one() {
	local name="$1" sdk_base="$2" fmt="$3"
	local sdk_work="${work_dir}/${name}" sdk_cache="${sdk_cache_root}/${name}"
	local archive="" sdk_dir="" found="" archive_sig="" sdk_sig="" feeds_stamp=""
	local pkg_roots="" pkg_root_count=0 checked=0 pairs="" src_rel packed_rel src packed

	step "[${name}] 构建 ${fmt}（SDK 源：${sdk_base}）"
	mkdir -p "${sdk_work}"
	cd "${sdk_work}"

	# ---- 取 SDK 校验信息（同名不同内容也会换缓存 sig）
	archive=""
	if curl -fsSLO "${sdk_base}/sha256sums"; then
		archive="$(awk '/immortalwrt-sdk-.*Linux-x86_64\.tar\.zst$/ { print $2; exit }' sha256sums | sed 's/^\*//')"
	fi
	[ -n "${archive}" ] || fail "无法从 ${sdk_base}/sha256sums 解析出 SDK 包名"
	archive_sig="$(awk -v f="${archive}" '$2==f || $2=="*"f { print $1; exit }' sha256sums || true)"
	[ -n "${archive_sig}" ] || fail "无法从 ${sdk_base}/sha256sums 取得 ${archive} 的 sha256"
	sdk_sig="$(printf '%s %s' "${archive_sig}" "${archive}" | sha256sum | awk '{ print $1 }')"
	note "SDK 包名: ${archive}（sig ${sdk_sig:0:16}…）"

	# ---- 复用持久化 SDK 缓存（stamp 不匹配则清空重下，防快照更新后用旧 SDK）
	sdk_dir=""
	cache_ok=0
	if [ -d "${sdk_cache}" ]; then
		sdk_dir="$(find "${sdk_cache}" -maxdepth 1 -mindepth 1 -type d -name 'immortalwrt-sdk-*' | head -n 1 || true)"
		if [ -n "${sdk_dir}" ] && [ -d "${sdk_dir}/scripts" ] \
			&& [ -f "${sdk_cache}/.fm350-sdk-stamp" ] \
			&& [ "$(cat "${sdk_cache}/.fm350-sdk-stamp")" = "${sdk_sig}" ]; then
			cache_ok=1
		fi
	fi

	if [ "${cache_ok}" = "1" ]; then
		step "[${name}] SDK 缓存命中（跳过下载/解压）"
		rm -f "${sdk_dir}/private-key.pem" "${sdk_dir}/key-build" "${sdk_dir}/key-build.pub"
	else
		if [ -d "${sdk_cache}" ]; then
			step "[${name}] SDK 缓存未命中或版本已变化，清理旧缓存"
			rm -rf "${sdk_cache}"
		fi
		mkdir -p "${sdk_cache}"
		step "[${name}] 下载 SDK（约 450 MB）"
		[ -f "${archive}" ] || curl -fL --retry 5 --retry-delay 3 -o "${archive}" "${sdk_base}/${archive}"
		step "[${name}] 校验 SDK sha256"
		grep "[ *]${archive}\$" sha256sums | sha256sum -c - || fail "SDK sha256 校验失败"
		step "[${name}] 解压 SDK（约 3 GB，耗时最长的一步）"
		tar --zstd -xf "${archive}" -C "${sdk_cache}"
		sdk_dir="$(find "${sdk_cache}" -maxdepth 1 -mindepth 1 -type d -name 'immortalwrt-sdk-*' | head -n 1 || true)"
		rm -f "${archive}"
		[ -n "${sdk_dir}" ] || fail "解压后未找到 SDK 目录"
		printf '%s\n' "${sdk_sig}" > "${sdk_cache}/.fm350-sdk-stamp"
	fi

	[ -n "${sdk_dir}" ] || fail "解压后未找到 SDK 目录"
	sdk_dir="$(cd "${sdk_dir}" && pwd)"
	active_sdk_dir="${sdk_dir}"
	[ -d "${sdk_dir}/scripts" ] || fail "SDK 目录结构异常：${sdk_dir}"
	note "SDK 目录: ${sdk_dir}（缓存根：${sdk_cache_root}）"

	# ---- 注入固定 apk 签名私钥（仅 apk SDK；ipk SDK 用 usign key-build，无此机制）
	# OpenWrt SDK 的 $(BUILD_KEY_APK_SEC) 目标只在 private-key.pem 不存在时
	# 才用 openssl 生成新密钥。这里先放好固定私钥，SDK 便跳过生成、直接用它
	# 签名；公钥也会由 SDK 从该私钥派生，与仓库固定公钥一致。
	if [ "${fmt}" = "apk" ]; then
		cp -f "${signing_priv}" "${sdk_dir}/private-key.pem"
		chmod 600 "${sdk_dir}/private-key.pem"
		note "[${name}] 已注入固定签名私钥（SDK 将跳过自动生成）"
	fi

	# ---- 源码进 SDK
	step "[${name}] 把源码放进 SDK 的 package/${pkg_name}"
	rm -rf "${sdk_dir:?}/package/${pkg_name}"
	mkdir -p "${sdk_dir}/package/${pkg_name}"
	cp -a "${repo_dir}/." "${sdk_dir}/package/${pkg_name}/"
	rm -rf "${sdk_dir}/package/${pkg_name}/.git" \
		"${sdk_dir}/package/${pkg_name}/.github" \
		"${sdk_dir}/package/${pkg_name}/rust/target" \
		"${sdk_dir}/package/${pkg_name}/dist-release"
	# SDK 侧的 Makefile 必须是 LF：CRLF 会让 `include` 路径带上 \r，报出几乎无法定位的错误
	grep -qU $'\r' "${sdk_dir}/package/${pkg_name}/Makefile" && fail "SDK 侧 Makefile 含 CR（行尾被转换）"
	note "已排除 .git / .github / rust/target / dist-release"

	# ---- feeds 与配置
	cd "${sdk_dir}"

	feeds_stamp="${sdk_dir}/.fm350-feeds-stamp"
	if [ -d "${sdk_dir}/feeds/luci" ] && [ -d "${sdk_dir}/package/feeds/luci/luci-base" ] \
		&& [ -f "${feeds_stamp}" ] && [ "$(cat "${feeds_stamp}")" = "${sdk_sig}" ]; then
		step "[${name}] feeds 缓存命中（跳过 update/install）"
	else
		step "[${name}] 更新 feeds（首次克隆，约数分钟）"
		./scripts/feeds update -a
		./scripts/feeds install luci-base
		printf '%s\n' "${sdk_sig}" > "${feeds_stamp}"
	fi

	# 清理本包上次打包残留：SDK 缓存只复用工具链与 feeds，绝不复用旧包
	# （否则 PKG_RELEASE 提升后 bin/ 里的旧版本可能被误收集，或 .built
	# 时间戳让 make 跳过重新安装改动过的文件）。
	rm -f "${sdk_dir}"/bin/targets/*/*/packages/"${pkg_name}"* 2>/dev/null || true
	find "${sdk_dir}/bin" -type f \( -name "${pkg_name}-*" -o -name "${pkg_name}_*" \) -delete 2>/dev/null || true
	find "${sdk_dir}/build_dir" -type d -name "${pkg_name}*" -prune -exec rm -rf {} + 2>/dev/null || true
	find "${sdk_dir}/staging_dir" -type f -name ".${pkg_name}*" -delete 2>/dev/null || true

	step "[${name}] 写入最小 .config 并 defconfig"
	cat > .config <<EOF
CONFIG_TARGET_mediatek=y
CONFIG_TARGET_mediatek_filogic=y
CONFIG_PACKAGE_${pkg_name}=m
# CONFIG_ALL is not set
# CONFIG_ALL_KMODS is not set
# CONFIG_ALL_NONSHARED is not set
EOF
	make defconfig

	grep -q "^CONFIG_PACKAGE_${pkg_name}=m\$" .config \
		|| fail "defconfig 之后 ${pkg_name} 不是 =m，检查包是否被 SDK 识别"
	if grep -qE '^CONFIG_ALL=y' .config; then
		fail "defconfig 把 CONFIG_ALL 打开了；SDK 的 Config.in 默认值结构已变，需要重新处理"
	fi
	note "CONFIG_PACKAGE_${pkg_name}=m 已确认"

	# ---- 编译
	step "[${name}] 编译（日志：${work_dir}/build-${name}.log）"
	if ! FM350_PREBUILT_BIN="${prebuilt_bin}" make "package/${pkg_name}/compile" -j"$(nproc)" V=s >"${work_dir}/build-${name}.log" 2>&1; then
		printf -- '---- 构建失败，日志中的错误行 ----\n' >&2
		grep -inE 'error(\[|:)|No rule to make|cannot find|undefined reference|failed to' "${work_dir}/build-${name}.log" \
			| tail -n 30 >&2 || true
		printf -- '---- 日志尾部 40 行 ----\n' >&2
		tail -n 40 "${work_dir}/build-${name}.log" >&2
		fail "make package/${pkg_name}/compile 失败，完整日志：${work_dir}/build-${name}.log"
	fi

	# ---- 收集产物
	step "[${name}] 收集 ${fmt} 产物"
	find bin -type f \( -name "${pkg_name}-*.apk" -o -name "${pkg_name}_*.ipk" \) -exec cp -f {} "${output_dir}/" \;

	# ---- 断言 1/3：产物存在且版本号与 Makefile 一致
	found="$(find bin -type f -name "${pkg_name}*.${fmt}" | head -n 1 || true)"
	[ -n "${found}" ] || {
		printf -- '---- bin 下的 fm350 产物 ----\n' >&2
		find bin -type f -name "${pkg_name}*" >&2 || true
		fail "[${name}] 未找到期望产物（${fmt}，版本号与 Makefile 不一致？）"
	}
	case "${found}" in
		*"${pkg_version}-r${pkg_release}"*) : ;;
		*) fail "[${name}] 产物版本号异常：$(basename "${found}")（期望 ${pkg_version}-r${pkg_release}）" ;;
	esac
	artifact_count="$(find "${output_dir}" -maxdepth 1 -type f \( -name '*.apk' -o -name '*.ipk' \) | wc -l)"
	[ "${artifact_count}" -ge 1 ] || fail "dist-release 中没有包产物"
	note "$(basename "${found}")（当前共 ${artifact_count} 个包产物）"

	# ---- 断言 2/3：进包的 fm350d 是 aarch64 可执行文件
	pkg_roots="$(find build_dir -type d -path "*${pkg_name}-*/.pkgdir/${pkg_name}" 2>/dev/null || true)"
	[ -n "${pkg_roots}" ] || fail "[${name}] 未找到 .pkgdir 暂存目录，无法校验进包内容"
	pkg_root_count=0
	for root in ${pkg_roots}; do
		pkg_root_count=$((pkg_root_count + 1))
		[ -f "${root}/usr/sbin/fm350d" ] || fail "[${name}] 包内缺少 /usr/sbin/fm350d（${root}）"
		[ -s "${root}/usr/sbin/fm350d" ] || fail "[${name}] 包内 fm350d 大小为 0（${root}）"
		file "${root}/usr/sbin/fm350d" | grep -q 'aarch64' \
			|| fail "[${name}] 包内 fm350d 不是 aarch64 可执行文件：$(file -b "${root}/usr/sbin/fm350d")"
		note "$(file -b "${root}/usr/sbin/fm350d")"
	done

	# ---- 断言 3/3：进包的文本文件与 git 源码逐字节一致
	pairs=""
	for rel in $(cd "${repo_dir}/htdocs" && find . -type f | sed 's|^\./||' | LC_ALL=C sort); do
		pairs="${pairs}htdocs/${rel}|www/${rel}
"
	done
	pairs="${pairs}root/usr/share/luci/menu.d/${pkg_name}.json|usr/share/luci/menu.d/${pkg_name}.json
root/usr/share/rpcd/acl.d/${pkg_name}.json|usr/share/rpcd/acl.d/${pkg_name}.json
root/usr/share/rpcd/ucode/fm350.uc|usr/share/rpcd/ucode/fm350.uc
root/etc/config/fm350|etc/config/fm350
root/etc/init.d/fm350d|etc/init.d/fm350d"

	checked=0
	while IFS='|' read -r src_rel packed_rel; do
		[ -n "${src_rel}" ] || continue
		src="${repo_dir}/${src_rel}"
		[ -f "${src}" ] || fail "源码缺失：${src_rel}"
		for root in ${pkg_roots}; do
			packed="${root}/${packed_rel}"
			[ -f "${packed}" ] || fail "[${name}] 未打进包：${packed_rel}（${root}）"
			cmp -s "${src}" "${packed}" || fail "[${name}] ${packed_rel} 与源码不一致（包内 $(wc -c <"${packed}") 字节 / 源码 $(wc -c <"${src}") 字节）"
			checked=$((checked + 1))
		done
	done <<EOF
${pairs}
EOF
	[ "${checked}" -gt 0 ] || fail "[${name}] 没有任何文件被比对，断言本身失效"
	note "已比对 ${checked} 处（${pkg_root_count} 个暂存目录）"

	# ---- 公钥：仅 apk SDK 收集。SDK 从注入的固定私钥派生，必须与仓库固定公钥一致。
	# ipk SDK 用 usign key-build，不产出 public-key.pem，跳过即可。
	if [ "${fmt}" = "apk" ]; then
		if [ -f "${sdk_dir}/public-key.pem" ]; then
			cmp -s "${sdk_dir}/public-key.pem" "${fixed_pub_key}" \
				|| fail "[${name}] SDK 派生公钥与仓库固定公钥不一致，签名密钥注入失败"
			cp -f "${fixed_pub_key}" "${output_dir}/openwrt-sdk-build.pem"
			note "[${name}] 固定公钥已收集并与仓库一致"
		else
			# apk SDK 应随私钥派生公钥，缺失属异常，直接失败避免发布无法校验的包
			fail "[${name}] SDK 未派生 public-key.pem，固定签名密钥未生效"
		fi
	fi

	# ---- 清掉注入的签名密钥与源码副本，保证缓存目录可直接被 CI 缓存
	rm -f "${sdk_dir}/private-key.pem" "${sdk_dir}/key-build" "${sdk_dir}/key-build.pub"
	rm -rf "${sdk_dir:?}/package/${pkg_name}"
	active_sdk_dir=""
}

# ---------------------------------------------------------------- 固定签名密钥校验

step "校验 apk 固定签名密钥"
[ -s "${fixed_pub_key}" ] || fail "仓库缺少固定公钥：${fixed_pub_key}"
[ -n "${FM350_APK_SIGNING_KEY:-}" ] \
	|| fail "缺少 FM350_APK_SIGNING_KEY（GitHub Secret 未配置或 CI 未注入）"
# 私钥经环境变量传入，写到工作目录（非仓库），避免落盘到 git 树
signing_priv="${work_dir}/fm350-private-key.pem"
printf '%s\n' "${FM350_APK_SIGNING_KEY}" > "${signing_priv}"
chmod 600 "${signing_priv}"
grep -q 'BEGIN EC PRIVATE KEY' "${signing_priv}" \
	|| fail "FM350_APK_SIGNING_KEY 不是 EC 私钥（缺少 BEGIN EC PRIVATE KEY）"
openssl ec -in "${signing_priv}" -noout >/dev/null 2>&1 \
	|| fail "FM350_APK_SIGNING_KEY 不是合法 EC 私钥"
# 由固定私钥派生的公钥必须与仓库固定公钥逐字节一致，防止 Secret 与仓库失配
derived_pub="${work_dir}/fm350-derived-public.pem"
openssl ec -in "${signing_priv}" -pubout -out "${derived_pub}" 2>/dev/null \
	|| fail "无法从固定私钥派生公钥"
cmp -s "${derived_pub}" "${fixed_pub_key}" \
	|| fail "FM350_APK_SIGNING_KEY 与仓库 keys/fm350-package-signing.pem 不匹配"
note "固定签名密钥校验通过：私钥 ← Secret，公钥 ← 仓库（sha256 $(sha256sum "${fixed_pub_key}" | awk '{print $1}')）"

# ---------------------------------------------------------------- 主流程

mkdir -p "${output_dir}"
find "${output_dir}" -mindepth 1 -maxdepth 1 -delete

build_one "snapshot" "${sdk_snapshot}" apk
build_one "2410" "${sdk_2410}" ipk

# 清理工作目录里的私钥，避免残留在 runner 磁盘
rm -f "${signing_priv}" "${derived_pub}"

# ---------------------------------------------------------------- 汇总校验

step "断言 4/4：SHA256SUMS"
(cd "${output_dir}" && find . -maxdepth 1 -type f \( -name '*.apk' -o -name '*.ipk' -o -name 'openwrt-sdk-build.pem' \) -print0 \
	| LC_ALL=C sort -z | xargs -0 sha256sum >SHA256SUMS)

step "完成"
ls -la "${output_dir}"
cat "${output_dir}/SHA256SUMS"
echo "FM350-RELEASE-OK"
