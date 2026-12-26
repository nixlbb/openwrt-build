#
# Copyright (C) 2026
# Licensed under the Apache License, Version 2.0
#

include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-samba4-ng
PKG_VERSION:=1.0.0
PKG_RELEASE:=3
PKG_LICENSE:=Apache-2.0

include $(INCLUDE_DIR)/package.mk

define Package/luci-app-samba4-ng
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=Samba4 增强管理界面 (替代官方 luci-app-samba4)
  DEPENDS:=+luci-base +samba4-server +samba4-utils +rpcd +jshn +jsonfilter +avahi-daemon +wsdd2 +prlimit
  CONFLICTS:=luci-app-samba4
  PROVIDES:=luci-app-samba4
  PKGARCH:=all
endef

define Package/luci-app-samba4-ng/description
  面向 OpenWrt 25.12 的全新 Samba4 LuCI 管理界面，完全替代官方 luci-app-samba4。
  提供账号与用户组安全管理、挂载点路径选择器、可视化权限矩阵、按共享 VFS 增强控制
  （自动兼容 io_uring）、回收站占用与一键清理、共享目录自检、网络接口绑定、
  Windows/macOS 网络发现开关（nmbd/wsdd2/avahi）、闲置连接释放与定时重启、
  配置备份/恢复/恢复默认、在线连接管理与 testparm 配置预览。
endef

define Build/Compile
endef

define Package/luci-app-samba4-ng/conffiles
/etc/config/samba4
endef

define Package/luci-app-samba4-ng/install
	$(INSTALL_DIR) $(1)/etc/uci-defaults
	$(INSTALL_BIN) ./root/etc/uci-defaults/40_luci-app-samba4-ng $(1)/etc/uci-defaults/40_luci-app-samba4-ng

	$(INSTALL_DIR) $(1)/usr/libexec/rpcd
	$(INSTALL_BIN) ./root/usr/libexec/rpcd/luci.samba4_ng $(1)/usr/libexec/rpcd/luci.samba4_ng

	$(INSTALL_DIR) $(1)/usr/share/luci/menu.d
	$(INSTALL_DATA) ./root/usr/share/luci/menu.d/luci-app-samba4-ng.json $(1)/usr/share/luci/menu.d/luci-app-samba4-ng.json

	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) ./root/usr/share/rpcd/acl.d/luci-app-samba4-ng.json $(1)/usr/share/rpcd/acl.d/luci-app-samba4-ng.json

	$(INSTALL_DIR) $(1)/www/luci-static/resources/view/samba4_ng
	$(INSTALL_DATA) ./root/www/luci-static/resources/view/samba4_ng/status.js $(1)/www/luci-static/resources/view/samba4_ng/status.js
	$(INSTALL_DATA) ./root/www/luci-static/resources/view/samba4_ng/users.js $(1)/www/luci-static/resources/view/samba4_ng/users.js
	$(INSTALL_DATA) ./root/www/luci-static/resources/view/samba4_ng/shares.js $(1)/www/luci-static/resources/view/samba4_ng/shares.js
	$(INSTALL_DATA) ./root/www/luci-static/resources/view/samba4_ng/settings.js $(1)/www/luci-static/resources/view/samba4_ng/settings.js
	$(INSTALL_DATA) ./root/www/luci-static/resources/view/samba4_ng/config.js $(1)/www/luci-static/resources/view/samba4_ng/config.js
endef

define Package/luci-app-samba4-ng/postinst
#!/bin/sh
if [ -z "$${IPKG_INSTROOT}" ]; then
	/etc/uci-defaults/40_luci-app-samba4-ng 2>/dev/null || true
	/etc/init.d/rpcd restart >/dev/null 2>&1 || true
	rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache/* >/dev/null 2>&1 || true
fi
exit 0
endef

define Package/luci-app-samba4-ng/postrm
#!/bin/sh
if [ -z "$${IPKG_INSTROOT}" ]; then
	/etc/init.d/rpcd restart >/dev/null 2>&1 || true
	rm -rf /tmp/luci-indexcache* /tmp/luci-modulecache/* >/dev/null 2>&1 || true
fi
exit 0
endef

$(eval $(call BuildPackage,luci-app-samba4-ng))
