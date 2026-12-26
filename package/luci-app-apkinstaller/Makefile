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

include $(TOPDIR)/feeds/luci/luci.mk

# call BuildPackage - OpenWrt buildroot signature
