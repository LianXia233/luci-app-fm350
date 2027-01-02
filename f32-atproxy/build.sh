#!/usr/bin/env bash
# 构建 atproxy 3.0.0（FM350 AP 域，aarch64 musl，动态链接固件自带库）。
#
# 用法：build.sh <固件 rootfs 目录>   # root.squashfs 的 unsquashfs / 7z 解包树
#
# 为什么需要 rootfs：目标二进制必须动态链接固件里的 musl 1.1.24 libc.so（静态 musl 的 dlopen
# 只是 stub），并链接期依赖 libmipc_api.so / libmipc_msg.so（固件专有，没有其它来源）。
# 这 4 个 .so 从 rootfs 取出放到 target/fwlib/ 作为链接输入；不把任何固件文件复制进源码树。
#
# 产物：target/<target>/release/atproxy（EXEC，NEEDED libmipc_api.so libmipc_msg.so libgcc_s.so.1 libc.so，
# RUNPATH /usr/lib，加载器 /lib/ld-musl-aarch64.so.1）。
set -euo pipefail

ROOTFS="${1:?usage: build.sh <firmware rootfs dir>}"
TARGET=aarch64-unknown-linux-musl

for f in lib/libc.so lib/libgcc_s.so.1 usr/lib/libmipc_api.so usr/lib/libmipc_msg.so; do
    [ -f "$ROOTFS/$f" ] || { echo "missing $ROOTFS/$f" >&2; exit 2; }
done

cd "$(dirname "$0")"
case "$(uname -s)" in
    MINGW*|MSYS*|CYGWIN*) HERE="$(cygpath -m "$PWD")" ;; # rustc 需要 Windows 风格路径
    *) HERE="$PWD" ;;
esac

# 链接输入：libgcc_s.so.1 在固件里没有无版本号软链，按 -lgcc_s 的查找名放一份拷贝
# （SONAME 仍是 libgcc_s.so.1，所以产物 NEEDED 记录正确）。
FWLIB="$HERE/target/fwlib"
rm -rf "$FWLIB" && mkdir -p "$FWLIB"
cp "$ROOTFS/lib/libc.so" "$FWLIB/libc.so"
cp "$ROOTFS/lib/libgcc_s.so.1" "$FWLIB/libgcc_s.so"
cp "$ROOTFS/usr/lib/libmipc_api.so" "$FWLIB/libmipc_api.so"
cp "$ROOTFS/usr/lib/libmipc_msg.so" "$FWLIB/libmipc_msg.so"

SC="$(rustc --print sysroot)/lib/rustlib/$TARGET/lib/self-contained"

# -crt-static：动态链接；relocation-model=static：产出 EXEC（同 2.3.0），不走 PIE。
# link-self-contained=no：去掉 self-contained 的 libc.a 搜索路径，保证 -lc / -lgcc_s 落到固件库
# （否则会变成静态 1.2.5 libc + 动态 1.1.24 libc.so 双 libc 混居）；crt 对象按完整路径显式传入。
# 注意 -C link-arg 在 -lgcc_s/-lc 之后才出现，所以库目录要用早期的 -L native= 传入。
export RUSTFLAGS="-C target-feature=-crt-static -C relocation-model=static -C link-self-contained=no \
-C linker=rust-lld -L native=$FWLIB \
-C link-arg=--dynamic-linker=/lib/ld-musl-aarch64.so.1 -C link-arg=-rpath -C link-arg=/usr/lib \
-C link-arg=$SC/crt1.o -C link-arg=$SC/crti.o -C link-arg=$SC/crtbegin.o \
-C link-arg=$SC/crtend.o -C link-arg=$SC/crtn.o"

echo "== fmt"; cargo fmt --check
echo "== clippy (target)"; cargo clippy --locked --all-targets --target "$TARGET" -- -D warnings
echo "== clippy (host)";  cargo clippy --locked --all-targets -- -D warnings
echo "== build";          cargo build --locked --release --target "$TARGET"
OUT="target/$TARGET/release/atproxy"
echo "== artifact: $OUT ($(wc -c < "$OUT") bytes)"
sha256sum "$OUT"
