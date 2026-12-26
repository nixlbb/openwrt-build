#!/usr/bin/env bash
set -Eeuo pipefail

ROOT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
WORK_DIR="$ROOT_DIR/build"
SOURCE_DIR="$WORK_DIR/openwrt"
SOURCE_URL="https://github.com/openwrt/openwrt.git"
SOURCE_REF="refs/tags/v25.12.7"
SOURCE_COMMIT="9b2171e9c4934faed2e074f9075c26686b55b505"
JOBS="${JOBS:-2}"

# 1. 参数与工作目录检查
if [[ ! "$JOBS" =~ ^[1-9][0-9]*$ ]]; then
	echo "JOBS must be a positive integer" >&2
	exit 2
fi

if [[ -e "$SOURCE_DIR" ]]; then
	echo "Build source already exists at $SOURCE_DIR; remove it before rebuilding." >&2
	exit 1
fi

# 2. 拉取固定版本 OpenWrt 源码并校验版本
mkdir -p "$WORK_DIR"
git -C "$WORK_DIR" init openwrt
git -C "$SOURCE_DIR" remote add origin "$SOURCE_URL"
git -C "$SOURCE_DIR" fetch --depth 1 origin "$SOURCE_REF"
git -C "$SOURCE_DIR" checkout --detach FETCH_HEAD

actual_commit="$(git -C "$SOURCE_DIR" rev-parse HEAD)"
if [[ "$actual_commit" != "$SOURCE_COMMIT" ]]; then
	echo "Expected OpenWrt v25.12.7 commit $SOURCE_COMMIT, found $actual_commit" >&2
	exit 1
fi

kernel_version="$(awk -F ' = ' '/^LINUX_VERSION-6.12 / { print "6.12" $2 }' \
	"$SOURCE_DIR/target/linux/generic/kernel-6.12")"
if [[ "$kernel_version" != "6.12.122" ]]; then
	echo "Expected Linux 6.12.122, found $kernel_version" >&2
	exit 1
fi

# 3. 应用平台补丁、DTS 与 NV3007 屏幕驱动
git -C "$SOURCE_DIR" apply "$ROOT_DIR/patches/openwrt-e87n.patch"

for file in mt7987.dtsi mt7987a.dtsi mt7987a-edgepi-e87n.dts; do
	install -m 0644 "$ROOT_DIR/board/mediatek/dts/$file" \
		"$SOURCE_DIR/target/linux/mediatek/dts/$file"
done

mkdir -p "$SOURCE_DIR/target/linux/mediatek/files-6.12/drivers/staging/fbtft"
install -m 0644 "$ROOT_DIR/board/mediatek/files-6.12/drivers/staging/fbtft/fb_nv3007.c" \
	"$SOURCE_DIR/target/linux/mediatek/files-6.12/drivers/staging/fbtft/fb_nv3007.c"

mkdir -p "$SOURCE_DIR/target/linux/mediatek/patches-6.12"
install -m 0644 "$ROOT_DIR/board/mediatek/patches-6.12/999-fb-tft-nv3007.patch" \
	"$SOURCE_DIR/target/linux/mediatek/patches-6.12/999-fb-tft-nv3007.patch"

# 4. 合入自定义软件包并修复可执行权限
for package in \
	luci-app-fanctrol \
	luci-app-display \
	luci-app-NetworkDiversion \
	luci-app-apkinstaller \
	luci-app-adguard-home \
	luci-app-samba4-ng; do
	if [[ ! -f "$ROOT_DIR/package/$package/Makefile" ]]; then
		echo "Missing integrated OpenWrt package: $package" >&2
		exit 1
	fi
	cp -a "$ROOT_DIR/package/$package" "$SOURCE_DIR/package/"
done

# 5. 合入自定义文件覆盖目录
mkdir -p "$SOURCE_DIR/files"
cp -a "$ROOT_DIR/board/files/." "$SOURCE_DIR/files/"
if [[ -d "$SOURCE_DIR/files/etc/uci-defaults" ]]; then
	chmod 0755 "$SOURCE_DIR/files/etc/uci-defaults/"*
fi

# 6. 更新 feeds、校验集成配置并生成 .config
cd "$SOURCE_DIR"
# 使用 OpenWrt v25.12.7 源码自带的 feeds.conf.default
# cp "$ROOT_DIR/config/feeds.conf.default" feeds.conf.default
./scripts/feeds update -a
./scripts/feeds install -a
python3 "$ROOT_DIR/scripts/check-e87n-integration.py" "$SOURCE_DIR"

cp "$ROOT_DIR/config/e87n.config" .config
sed -i '/^CONFIG_EXTERNAL_KERNEL_TREE=/d' .config

# 若外部传入了 CCACHE_DIR，确保 OpenWrt 开启 ccache 编译支持
if [[ -n "${CCACHE_DIR:-}" ]]; then
	sed -i '/^CONFIG_CCACHE=/d' .config
	echo "CONFIG_CCACHE=y" >> .config
fi

make defconfig

for package in \
	luci-app-display \
	luci-app-fanctrol \
	luci-app-NetworkDiversion \
	luci-app-samba4-ng \
	luci-app-apkinstaller \
	luci-app-adguard-home \
	luci-theme-footstrap \
	kmod-backlight-pwm \
	kmod-fb-tft-nv3007 \
	kmod-hwmon-pwmfan \
	kmod-nft-offload \
	kmod-nvme \
	kmod-usb3 \
	mt7987-2p5g-phy-firmware \
	sgdisk; do
	grep -Fqx "CONFIG_PACKAGE_${package}=y" .config || {
		echo "Package is not enabled in the E87N build config: $package" >&2
		exit 1
	}
done

# 7. 复用下载缓存并开始编译
mkdir -p "$HOME/.openwrt-dl"
ln -sfn "$HOME/.openwrt-dl" "$SOURCE_DIR/dl"
make -j"$JOBS" download V=s || make -j1 download V=s
make -j"$JOBS" || make -j1 V=s