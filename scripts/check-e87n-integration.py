#!/usr/bin/env python3
"""Verify the E87N hardware integration in the pinned OpenWrt source tree."""

from pathlib import Path
import re
import sys


root = Path(sys.argv[1]).resolve()


def read(relative_path):
    return (root / relative_path).read_text()


def require(relative_path, pattern, description, flags=0):
    if not re.search(pattern, read(relative_path), flags):
        raise SystemExit(f"Missing E87N integration ({description}) in {relative_path}")


dts = "target/linux/mediatek/dts/mt7987a-edgepi-e87n.dts"
soc_dtsi = "target/linux/mediatek/dts/mt7987a.dtsi"
image = "target/linux/mediatek/image/filogic.mk"
network = "target/linux/mediatek/filogic/base-files/etc/board.d/02_network"
leds = "target/linux/mediatek/filogic/base-files/etc/board.d/01_leds"
upgrade = "target/linux/mediatek/filogic/base-files/lib/upgrade/platform.sh"
defaults = "target/linux/mediatek/filogic/base-files/etc/uci-defaults/99-e87n-defaults"

require(
    soc_dtsi,
    r"memory\s*\{\s*reg\s*=\s*<0\s+0x40000000\s+0\s+0x10000000>;",
    "shared MT7987A memory baseline",
)
require(dts, r'compatible\s*=\s*"edgepi,e87n"', "E87N board compatible")
if re.search(r"^\s*wifi(?:@\S+)?\s*\{", read(dts), re.M):
    raise SystemExit(f"Unexpected wireless hardware node in {dts}")
require(
    dts,
    r"&mmc0\s*\{[^}]*bus-width\s*=\s*<8>;[^}]*non-removable;[^}]*no-sd;[^}]*no-sdio;",
    "8-bit soldered eMMC",
    re.S,
)
require(
    dts,
    r"macaddr_factory_24:.*?reg\s*=\s*<0x24\s+0x6>;.*?"
    r"macaddr_factory_2a:.*?reg\s*=\s*<0x2a\s+0x6>;",
    "two factory MAC NVMEM cells",
    re.S,
)
for gmac in ("gmac0", "gmac1"):
    require(dts, rf"&{gmac}\s*\{{[^}}]*nvmem-cells\s*=", f"{gmac} factory MAC")
require(dts, r"RTL8221B-VB-CG external 2\.5GbE PHY", "external RTL8221B PHY")
require(dts, r"phy15: phy@15", "internal second 2.5GbE PHY")
for controller in ("pcie0", "pcie1"):
    require(
        dts,
        rf"&{controller}\s*\{{[^}}]*num-lanes\s*=\s*<1>;[^}}]*status\s*=\s*\"okay\";",
        f"enabled {controller} NVMe link",
        re.S,
    )
require(
    dts,
    r"&ssusb\s*\{[^}]*status\s*=\s*\"okay\";",
    "USB3 host controller",
    re.S,
)
require(dts, r"&tphyu3port0\s*\{\s*status\s*=\s*\"okay\";", "USB3 PHY")

image_text = read(image)
device_match = re.search(
    r"define Device/edgepi_e87n(.*?)endef", image_text, re.S
)
if not device_match:
    raise SystemExit(f"Missing E87N image definition in {image}")
device = device_match.group(1)
for package in (
    "kmod-usb3",
    "kmod-nvme",
    "kmod-nft-offload",
    "mt7987-2p5g-phy-firmware",
):
    if package not in device:
        raise SystemExit(f"Missing E87N image package {package} in {image}")
if "sysupgrade-tar | append-metadata" not in device:
    raise SystemExit(f"Missing sysupgrade image recipe in {image}")
if not re.search(r"-wpad-basic-mbedtls", device) or re.search(
    r"\bkmod-(?:mt7915e|mt7990|mt7996e)\b", device
):
    raise SystemExit(f"E87N image package list does not reflect its no-radio hardware in {image}")
if "luci-theme-footstrap" not in device:
    raise SystemExit(f"Missing default LuCI theme in the E87N image definition in {image}")

upgrade_text = read(upgrade)
if not re.search(
    r"edgepi,e87n\|.*?CI_KERNPART=\"kernel\"\s+CI_ROOTPART=\"rootfs\""
    r"\s+emmc_do_upgrade \"\$1\"",
    upgrade_text,
    re.S,
):
    raise SystemExit(f"Missing E87N eMMC sysupgrade handling in {upgrade}")
require(
    "target/linux/mediatek/filogic/base-files/etc/uci-defaults/98-e87n-emmc-gpt-repair",
    r"edgepi,e87n.*?sgdisk=/usr/bin/sgdisk",
    "eMMC GPT repair utility requirement",
    re.S,
)

require(
    network,
    r"edgepi,e87n\|.*?ucidef_set_interfaces_lan_wan eth0 eth1",
    "LAN eth0 / WAN eth1 mapping",
    re.S,
)
require(
    network,
    r"edgepi,e87n\|.*?lan_mac=\$\(macaddr_generate_from_mmc_cid mmcblk0\)"
    r"\s+wan_mac=\$\(macaddr_add \"\$lan_mac\" 1\)",
    "CID-derived LAN and incremented WAN MAC",
    re.S,
)
require(
    "package/base-files/files/lib/functions/system.sh",
    r"macaddr_generate_from_mmc_cid\(\)\s*\{[^}]*device/cid",
    "eMMC CID MAC helper",
    re.S,
)
require(
    leds,
    r"edgepi,e87n\)\s*ucidef_set_led_netdev .*?\"mid\" \"eth0\""
    r".*?ucidef_set_led_netdev .*?\"left\" \"eth1\"",
    "per-port Ethernet activity LEDs",
    re.S,
)
require(
    defaults,
    r"uci -q set firewall\.@defaults\[0\]\.flow_offloading='1'",
    "software flow offload default",
)
require(
    defaults,
    r"uci -q set firewall\.@defaults\[0\]\.flow_offloading_hw='1'",
    "hardware flow offload default",
)
require(
    "target/linux/mediatek/patches-6.12/750-net-ethernet-mtk_eth_soc-add-mt7987-support.patch",
    r"Subject: .*mtk_eth_soc: add mt7987 support",
    "MT7987 mtk_eth_soc/PPE driver support",
)
require(
    "target/linux/mediatek/filogic/config-6.12",
    r"^CONFIG_NET_MEDIATEK_SOC=y$",
    "MediaTek Ethernet driver kernel config",
    re.M,
)
require(
    "target/linux/mediatek/filogic/config-6.12",
    r"^CONFIG_PCIE_MEDIATEK_GEN3=y$",
    "MediaTek PCIe Gen3 kernel config",
    re.M,
)
require(
    "target/linux/mediatek/filogic/config-6.12",
    r"^CONFIG_MMC_MTK=y$",
    "MediaTek eMMC controller kernel config",
    re.M,
)
require(
    "target/linux/mediatek/filogic/config-6.12",
    r"^CONFIG_MEDIATEK_2P5GE_PHY=y$",
    "MediaTek internal 2.5G PHY driver config",
    re.M,
)
require(
    "target/linux/mediatek/filogic/config-6.12",
    r"^CONFIG_REALTEK_PHY=y$",
    "Realtek RTL8221B PHY driver config",
    re.M,
)
require(
    "package/firmware/linux-firmware/mediatek.mk",
    r"^Package/mt7987-2p5g-phy-firmware =",
    "MT7987 PHY firmware package",
    re.M,
)
require(
    "feeds/packages/utils/gptfdisk/Makefile",
    r"define Package/sgdisk",
    "sgdisk package recipe",
)
print("PASS: E87N dynamic RAM, storage, ports, LEDs, PCIe, USB, and offload integration")
