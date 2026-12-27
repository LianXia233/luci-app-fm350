#
# luci-app-fm350 —— Fibocom FM350-GL 5G 模组管理（LuCI 界面 + Rust 后端）
#
# 说明：
#   1. 本 Makefile 为自包含实现，只依赖 rules.mk / package.mk，
#      不依赖 feeds/luci/luci.mk —— 因此在没有 LuCI feed 的 SDK 中同样可以构建。
#   2. 菜单通过 /usr/share/luci/menu.d/*.json 注册（LuCI 22+ 后的标准方式），
#      不使用 Lua 控制器，也不使用编译后的 .ut 模板。
#   3. 界面文案直接使用简体中文，不依赖 .lmo 翻译文件。
#
#   全新插件：独立使用 /etc/config/fm350 配置，后端二进制为 /usr/sbin/fm350d。
#
# 构建前置：
#   - rustup 与目标 target（缺标准库时会自动尝试 rustup target add）
#   - 可用 CARGO=/path/to/cargo、RUSTC=/path/to/rustc、RUST_LINKER=/path/to/lld 覆盖
#

include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-fm350
PKG_VERSION:=1.2.0
PKG_RELEASE:=55
PKG_LICENSE:=GPL-3.0-only
PKG_MAINTAINER:=LianXia233
PKG_BUILD_PARALLEL:=1

# ---------------------------------------------------------------- Rust 交叉编译

RUST_DIR:=rust
RUST_BIN:=fm350d
RUST_PROFILE:=release

# rustup 定位：OpenWrt 全源码构建会把 staging_dir/host/bin 放到 PATH 最前，
# 那里的 host cargo/rustc 只带宿主目标标准库，直接编 musl target 会报
# error[E0463]: can't find crate for std/core。这里显式找到 rustup，
# 再用 `rustup which` 取出工具链真实二进制绝对路径绕开它。
RUSTUP_BIN?=$(shell \
	cands="$$(command -v rustup 2>/dev/null) $(HOME)/.cargo/bin/rustup /usr/local/cargo/bin/rustup /usr/local/rustup/bin/rustup /usr/bin/rustup"; \
	if [ -n "$$CARGO_HOME" ]; then cands="$$CARGO_HOME/bin/rustup $$cands"; fi; \
	for c in $$cands; do [ -x "$$c" ] && { echo "$$c"; break; }; done)

RUSTUP_CARGO:=$(shell [ -n "$(RUSTUP_BIN)" ] && "$(RUSTUP_BIN)" which cargo 2>/dev/null || true)
RUSTUP_RUSTC:=$(shell [ -n "$(RUSTUP_BIN)" ] && "$(RUSTUP_BIN)" which rustc 2>/dev/null || true)

# 未显式指定时默认用 rustup 的真实 cargo/rustc；外部传 CARGO=/RUSTC= 仍可覆盖
CARGO?=$(if $(RUSTUP_CARGO),$(RUSTUP_CARGO),cargo)
RUSTC?=$(if $(RUSTUP_RUSTC),$(RUSTUP_RUSTC),rustc)

# 链接器：优先外部指定的 RUST_LINKER；否则用该 rustc sysroot 自带的 rust-lld
# 做 musl 全静态链接（与 scripts/build-release.sh 一致，不依赖外部 gcc sysroot，
# 同时覆盖 rust/.cargo/config.toml 里写死的 linker）。找不到 rust-lld 时回退交叉 gcc。
RUST_LINKER?=$(shell \
	if [ -n "$(RUSTUP_RUSTC)" ]; then \
		sysroot="$$($(RUSTUP_RUSTC) --print sysroot 2>/dev/null)"; \
		host="$$($(RUSTUP_RUSTC) -vV 2>/dev/null | awk '/^host:/ {print $$2}')"; \
		lld="$$sysroot/lib/rustlib/$$host/bin/rust-lld"; \
		[ -x "$$lld" ] && echo "$$lld"; \
	fi)
RUST_LD=$(if $(RUST_LINKER),$(RUST_LINKER),$(TARGET_CROSS)gcc)

# 按目标架构选择 Rust target triple（musl 静态链接，避免目标机 libc 不匹配）
ifeq ($(ARCH),aarch64)
  RUST_TARGET:=aarch64-unknown-linux-musl
else ifeq ($(ARCH),x86_64)
  RUST_TARGET:=x86_64-unknown-linux-musl
else ifeq ($(ARCH),i386)
  RUST_TARGET:=i686-unknown-linux-musl
else ifeq ($(ARCH),arm)
  RUST_TARGET:=armv7-unknown-linux-musleabihf
else ifeq ($(ARCH),mipsel)
  RUST_TARGET:=mipsel-unknown-linux-musl
else ifeq ($(ARCH),riscv64)
  RUST_TARGET:=riscv64gc-unknown-linux-musl
else
  RUST_TARGET:=$(ARCH)-unknown-linux-musl
endif

# CARGO_TARGET_<TRIPLE>_LINKER 环境变量名（triple 中的 - 转 _，并大写）
RUST_LINKER_VAR:=CARGO_TARGET_$(shell echo $(RUST_TARGET) | tr 'a-z-' 'A-Z_')_LINKER

RUST_OUT:=$(CURDIR)/$(RUST_DIR)/target/$(RUST_TARGET)/$(RUST_PROFILE)/$(RUST_BIN)

# 可选：外部预编译好的 fm350d。CI 用 Rust 工具链交叉编译一次后把绝对路径
# 传进来，OpenWrt SDK 只负责打包；留空时保持原行为在 SDK 内调用 cargo。
FM350_PREBUILT_BIN?=

# ---------------------------------------------------------------- 包定义

include $(INCLUDE_DIR)/package.mk

LUCI_HTDOCSDIR?=/www/luci-static/resources

define Package/$(PKG_NAME)
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=Fibocom FM350-GL 5G 模组管理（Rust 后端 fm350d）
  URL:=https://github.com/LianXia233/luci-app-fm350
  DEPENDS:=+luci-base +rpcd-mod-ucode +ucode-mod-socket +kmod-usb-net-rndis +kmod-usb-serial-option
endef

define Package/$(PKG_NAME)/description
LuCI 管理界面与 Rust 后端守护 fm350d，用于 Fibocom FM350-GL 模组的状态查询、
APN 与拨号配置、连接与断开、短信收发、锁频段与锁小区。
AT 端口由后端独占；IMEI 默认只读，写入需显式开启开关并二次确认。
endef

# ---------------------------------------------------------------- 构建

define Build/Prepare
	mkdir -p $(PKG_BUILD_DIR)
endef

define Build/Compile
	@if [ -n "$(FM350_PREBUILT_BIN)" ]; then \
		echo "==> 使用预编译 Rust 后端（OpenWrt SDK 仅打包）: $(FM350_PREBUILT_BIN)"; \
		[ -s "$(FM350_PREBUILT_BIN)" ] || { echo "预编译 Rust 产物缺失: $(FM350_PREBUILT_BIN)" >&2; exit 1; }; \
		mkdir -p "$(dir $(RUST_OUT))"; \
		cp -f "$(FM350_PREBUILT_BIN)" "$(RUST_OUT)"; \
	else \
		set -e; \
		echo "==> 编译 Rust 后端（target: $(RUST_TARGET)）"; \
		echo "==> cargo: $(CARGO) / rustc: $(RUSTC)"; \
		if [ -n "$(RUSTUP_BIN)" ] && ! "$(RUSTUP_BIN)" target list --installed | grep -qx "$(RUST_TARGET)"; then \
			"$(RUSTUP_BIN)" target add "$(RUST_TARGET)"; \
		fi; \
		cd $(CURDIR)/$(RUST_DIR); \
		RUSTC="$(RUSTC)" \
		$(RUST_LINKER_VAR)="$(RUST_LD)" \
		"$(CARGO)" build --locked --$(RUST_PROFILE) --target $(RUST_TARGET); \
	fi
	@test -f $(RUST_OUT) || (echo "Rust 产物缺失: $(RUST_OUT)" && exit 1)
	@echo "==> 后端二进制: $(RUST_OUT)"
endef

# ---------------------------------------------------------------- 安装

define Package/$(PKG_NAME)/install
	# 菜单注册
	$(INSTALL_DIR) $(1)/usr/share/luci/menu.d
	$(INSTALL_DATA) $(CURDIR)/root/usr/share/luci/menu.d/luci-app-fm350.json \
		$(1)/usr/share/luci/menu.d/luci-app-fm350.json

	# 前端资源（LuCI JS 视图与独立 CSS）
	$(INSTALL_DIR) $(1)$(LUCI_HTDOCSDIR)
	$(CP) $(CURDIR)/htdocs/luci-static/resources/* $(1)$(LUCI_HTDOCSDIR)/

	# 配置文件、init 脚本、rpcd ucode 插件与 ACL
	$(INSTALL_DIR) $(1)/etc/uci-defaults
	$(INSTALL_BIN) $(CURDIR)/root/etc/uci-defaults/99-fm350-network \
		$(1)/etc/uci-defaults/99-fm350-network
	$(INSTALL_DIR) $(1)/etc/config
	$(INSTALL_CONF) $(CURDIR)/root/etc/config/fm350 $(1)/etc/config/fm350
	$(INSTALL_DIR) $(1)/etc/init.d
	$(INSTALL_BIN) $(CURDIR)/root/etc/init.d/$(RUST_BIN) $(1)/etc/init.d/$(RUST_BIN)
	$(INSTALL_DIR) $(1)/usr/share/rpcd/ucode
	$(INSTALL_DATA) $(CURDIR)/root/usr/share/rpcd/ucode/fm350.uc $(1)/usr/share/rpcd/ucode/fm350.uc
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) $(CURDIR)/root/usr/share/rpcd/acl.d/luci-app-fm350.json \
		$(1)/usr/share/rpcd/acl.d/luci-app-fm350.json

	# Rust 后端二进制
	$(INSTALL_DIR) $(1)/usr/sbin
	$(INSTALL_BIN) $(RUST_OUT) $(1)/usr/sbin/$(RUST_BIN)
endef

define Package/$(PKG_NAME)/postinst
#!/bin/sh
[ -n "$$$${IPKG_INSTROOT}" ] || {
	# 菜单/模块缓存必须清理，否则新菜单与 rpcd 插件不会立即生效
	rm -f /tmp/luci-indexcache*
	rm -rf /tmp/luci-modulecache/
	/etc/init.d/rpcd reload 2>/dev/null
	exit 0
}
endef

define Package/$(PKG_NAME)/prerm
#!/bin/sh
[ -n "$$$${IPKG_INSTROOT}" ] || {
	/etc/init.d/fm350d stop 2>/dev/null
	# stop 不再 hangup（见 init.d stop_service 注释）：卸载时补一次显式
	# 断链与接口拆除，避免包移除后残留路由/接口 section。
	/usr/sbin/fm350d hangup >/dev/null 2>&1 || true
	/etc/init.d/fm350d disable 2>/dev/null
	rm -f /tmp/luci-indexcache*
	exit 0
}
endef

$(eval $(call BuildPackage,$(PKG_NAME)))
