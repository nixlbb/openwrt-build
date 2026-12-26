# luci-app-samba4-ng

面向 **OpenWrt 25.12** 的全新中文 **Samba4 LuCI 管理界面**，通过 `CONFLICTS:=luci-app-samba4` 与 `PROVIDES:=luci-app-samba4` 完全替代官方 `luci-app-samba4`，底层继续沿用 `/etc/config/samba4` 与 `/etc/samba/smb.conf.template`。

## 功能清单

1. **状态与排错 (`status.js`)**
   - 查看 `smbd` / `nmbd` / `avahi-daemon` 运行状态、Samba 版本与开机自启状态。
   - 一键启动、停止、重启与刷新服务。
   - 在线客户端连接列表（优先 `smbstatus`，并内置 `/proc/net/tcp` 兜底展示）与踢出连接。
   - 最近 Samba 日志查看。
2. **账号与用户组 (`users.js`)**
   - 新建、删除、启用/禁用 Samba 共享账号及修改密码（无登录系统账号 `/bin/false`，家目录 `/nonexistent`）。
   - 用户组管理与批量授权支持。
   - 内置 21 个系统保留账号保护（`root`、`nobody`、`daemon`、`dnsmasq`、`ubus` 等），删除账号绝不删除磁盘文件。
3. **共享与权限 (`shares.js`)**
   - 内联挂载点路径选择器（仅限 `/mnt`、`/srv`、`/overlay` 及真实存储设备挂载点，严格禁止访问系统目录）。
   - 快捷授权预设与「禁止访问 / 只读 / 读写」用户权限矩阵（省心模式统一 `force user`）。
   - 按共享单独控制回收站（`recycle`）与 macOS 优化（`fruit + streams_xattr`），自动保留并合并 `io_uring` 防止覆盖。
   - 共享目录一键自检（存在性、挂载读写状态、`force user`、匿名与名单冲突、VFS 覆盖提示）。
   - 回收站占用统计与一键清理（清理 30 天前 / 清空回收站，限定于 `<共享路径>/recycle`）。
4. **高级设置 (`settings.js`)**
   - 增强模块与服务环境检测徽章（`fruit.so`、`streams_xattr.so`、`recycle.so`、`io_uring.so`、`avahi`、`wsdd2`）。
   - Windows / macOS 网络发现开关（`nmbd`、`wsdd2`、`avahi-daemon`）。
   - 绑定网络接口多选（原生写入 `samba4.@samba[0].interface`，默认 `lan`）。
   - 最低 SMB 协议版本、隐藏点文件、闲置连接自动释放（`deadtime` 分钟）、定时自动重启（`cron`）、全局回收站（`recycle/%U`）、macOS / Time Machine 优化与自定义全局参数。
5. **配置预览与维护 (`config.js`)**
   - `smb.conf` 实时预览、`testparm` 语法检查与一键复制。
   - 配置导出备份（`.json`）、上传/粘贴恢复与恢复默认配置（修改前自动留存 `/etc/samba/samba4.bak`）。

## 依赖说明

```makefile
DEPENDS:=+luci-base +samba4-server +samba4-utils +rpcd +jshn +jsonfilter +avahi-daemon +wsdd2
```

- `samba4-server`：`smbd`、`nmbd`、`smbpasswd`、`pdbedit`、`testparm`
- `samba4-utils`：`smbstatus`（实时在线连接）
- `avahi-daemon`：macOS Bonjour / Time Machine 发现
- `wsdd2`：Windows 10/11 资源管理器「网络」自动发现

## 安全与兼容提示

- 后端修改 `/etc/passwd`、`/etc/shadow`、`/etc/group` 时均采用纯 POSIX `awk` 原子写入、自动备份（`.smbng.bak`）、`root` 记录校验、行数变化校验与权限强制恢复（`shadow` 为 `0600`，`passwd`/`group` 为 `0644`）。
- 若路由器原有 `/etc/samba/smb.conf.template` 中仍保留旧的 `################ Recycle bin ################` 段落，建议移除以免与插件受控块重复。
- 如旧版本误操作导致系统账号文件异常无法启动，可进入 OpenWrt Failsafe 安全模式后从 `/rom/etc/` 恢复 `passwd`、`shadow`、`group` 或使用 `.smbng.bak` 备份文件。
