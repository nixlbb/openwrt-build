# SPDX-License-Identifier: GPL-3.0-only

include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-apkinstaller
PKG_VERSION:=1.0.0
PKG_RELEASE:=1

LUCI_TITLE:=LuCI APK Package Installer (Upload & Install with Live Log)
LUCI_DEPENDS:=+luci-base +rpcd +rpcd-mod-ucode +ucode +cgi-io
LUCI_PKGARCH:=all

define Build/Prepare
	$(call Build/Prepare/Default)
	chmod 644 \
		$(CURDIR)/htdocs/luci-static/resources/view/apkinstaller/*.js \
		$(CURDIR)/root/usr/share/luci/menu.d/*.json \
		$(CURDIR)/root/usr/share/rpcd/acl.d/*.json \
		$(CURDIR)/root/usr/share/rpcd/ucode/*.uc
endef

define Package/$(PKG_NAME)/postinst
#!/bin/sh
if [ -z "$${IPKG_INSTROOT}" ]; then
	/etc/init.d/rpcd restart >/dev/null 2>&1 || true
	rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache/* >/dev/null 2>&1 || true
fi
exit 0
endef

define Package/$(PKG_NAME)/postrm
#!/bin/sh
if [ -z "$${IPKG_INSTROOT}" ]; then
	/etc/init.d/rpcd restart >/dev/null 2>&1 || true
	rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache/* >/dev/null 2>&1 || true
fi
exit 0
endef

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
