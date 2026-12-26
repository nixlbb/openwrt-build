# This is free software, licensed under the GNU General Public License v3.

include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-NetworkDiversion
PKG_VERSION:=1.0.0
PKG_RELEASE:=13

LUCI_TITLE:=LuCI support for NetworkDiversion (OpenWrt 25.12 Native JS: Xray-only aarch64, TProxy, built-in zh_Hans)
# Bundled aarch64 xray binary; let buildroot assign target arch
LUCI_DEPENDS:=+coreutils +coreutils-base64 +coreutils-nohup +coreutils-timeout +curl \
	+ip-full +resolveip +unzip \
	+dnsmasq-full +https-dns-proxy \
	+luci-base +rpcd +jshn +jsonfilter +ucode +ucode-mod-fs +ucode-mod-uci +ca-bundle \
	+nftables +kmod-nft-socket +kmod-nft-tproxy +kmod-nft-nat

define Package/$(PKG_NAME)/conffiles
/etc/config/networkdiversion
/usr/share/networkdiversion/direct_ip
/usr/share/networkdiversion/domains_excluded
endef

define Build/Prepare
	$(call Build/Prepare/Default)
	chmod 755 \
		$(CURDIR)/root/usr/bin/xray \
		$(CURDIR)/root/usr/bin/geoview \
		$(CURDIR)/root/etc/init.d/networkdiversion \
		$(CURDIR)/root/etc/uci-defaults/luci-app-NetworkDiversion \
		$(CURDIR)/root/usr/libexec/rpcd/luci.networkdiversion \
		$(CURDIR)/root/etc/hotplug.d/iface/98-networkdiversion \
		$(CURDIR)/root/etc/hotplug.d/ntp/30-networkdiversion-resync \
		$(CURDIR)/root/usr/share/networkdiversion/*.sh \
		$(CURDIR)/root/usr/share/networkdiversion/*.uc
endef

define Package/$(PKG_NAME)/postinst
#!/bin/sh
chmod 0755 \
	"$${IPKG_INSTROOT}/usr/bin/xray" \
	"$${IPKG_INSTROOT}/usr/bin/geoview" \
	"$${IPKG_INSTROOT}/etc/init.d/networkdiversion" \
	"$${IPKG_INSTROOT}/etc/uci-defaults/luci-app-NetworkDiversion" \
	"$${IPKG_INSTROOT}/usr/libexec/rpcd/luci.networkdiversion" \
	"$${IPKG_INSTROOT}/etc/hotplug.d/iface/98-networkdiversion" \
	"$${IPKG_INSTROOT}/etc/hotplug.d/ntp/30-networkdiversion-resync" \
	"$${IPKG_INSTROOT}"/usr/share/networkdiversion/*.sh \
	"$${IPKG_INSTROOT}"/usr/share/networkdiversion/*.uc 2>/dev/null || true
[ -n "$${IPKG_INSTROOT}" ] && exit 0
/etc/init.d/rpcd reload >/dev/null 2>&1 || killall -HUP rpcd 2>/dev/null || true
exit 0
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
