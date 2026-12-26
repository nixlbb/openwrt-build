'use strict';
'require view';
'require rpc';
'require uci';
'require ui';
'require form';
'require dom';

var callDetectEnv = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'detect_env',
	expect: {}
});

var callApplySettings = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'apply_settings',
	expect: {}
});

var callGetDiscovery = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'get_discovery_status',
	expect: {}
});

var callSetDiscovery = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'set_discovery',
	params: [ 'target', 'enable' ],
	expect: {}
});

var callListInterfaces = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'list_interfaces',
	expect: { interfaces: [] }
});

function envBadge(ok, okText, failText) {
	return E('span', {
		'style': 'display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;color:#fff;margin-right:8px;margin-bottom:4px;background:' +
			(ok ? '#2e7d32' : '#c62828')
	}, ok ? okText : failText);
}

function statusPill(ok, text) {
	return E('span', {
		'style': 'display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;color:#fff;background:' +
			(ok ? '#2e7d32' : '#757575')
	}, text);
}

return view.extend({
	load: function() {
		return Promise.all([
			callDetectEnv(),
			callGetDiscovery().catch(function() { return {}; }),
			callListInterfaces().catch(function() { return []; }),
			uci.load('samba4')
		]);
	},

	buildDiscoveryBox: function(disc) {
		var rowsBox = E('tbody', {});

		function refreshDiscovery() {
			return callGetDiscovery().then(function(d) {
				renderRows(d || {});
			}).catch(function(err) {
				ui.addNotification(null, E('p', '读取发现服务状态失败：' + (err && err.message ? err.message : String(err))), 'error');
			});
		}

		function makeToggleBtn(target, isOn, disabled, labelOn, labelOff) {
			return E('button', {
				'class': isOn ? 'cbi-button cbi-button-reset' : 'cbi-button cbi-button-apply',
				'disabled': disabled ? 'disabled' : null,
				'click': function(ev) {
					var btn = ev.currentTarget;
					btn.disabled = true;
					callSetDiscovery(target, !isOn).then(function(res) {
						if (res && res.ok) {
							ui.addNotification(null, E('p', res.message || '已更新发现服务状态'), 'info');
						} else {
							ui.addNotification(null, E('p', (res && res.error) || '操作失败'), 'error');
						}
						return refreshDiscovery().catch(function() {
							btn.disabled = false;
						});
					}).catch(function(err) {
						btn.disabled = false;
						ui.addNotification(null, E('p', '操作失败：' + (err && err.message ? err.message : String(err))), 'error');
					});
				}
			}, isOn ? labelOff : labelOn);
		}

		function renderRows(d) {
			var nmbdOn = !!d.nmbd_enabled;
			var nmbdRun = !!d.nmbd_running;
			var avahiInst = !!d.avahi_installed;
			var avahiEn = !!d.avahi_enabled;
			var avahiRun = !!d.avahi_running;
			var wsddInst = !!d.wsdd2_installed;
			var wsddEn = !!d.wsdd2_enabled;
			var wsddRun = !!d.wsdd2_running;

			dom.content(rowsBox, [
				E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, E('strong', {}, 'nmbd (NetBIOS)')),
					E('td', { 'class': 'td' }, '老旧 Windows / 电视盒子 / 局域网主机名浏览'),
					E('td', { 'class': 'td' }, statusPill(nmbdRun, nmbdRun ? '运行中' : (nmbdOn ? '已启用未运行' : '已关闭'))),
					E('td', { 'class': 'td right' }, makeToggleBtn('nmbd', nmbdOn, false, '启用', '关闭'))
				]),
				E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, E('strong', {}, 'wsdd2 (WSD)')),
					E('td', { 'class': 'td' }, wsddInst ? 'Windows 10/11 资源管理器「网络」自动发现' : '未安装 wsdd2（可执行 apk add wsdd2 安装）'),
					E('td', { 'class': 'td' }, statusPill(wsddRun, !wsddInst ? '未安装' : (wsddRun ? '运行中' : (wsddEn ? '已启用未运行' : '未运行')))),
					E('td', { 'class': 'td right' }, makeToggleBtn('wsdd2', wsddRun, !wsddInst, '启动并自启', '停止并禁用'))
				]),
				E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, E('strong', {}, 'avahi-daemon (Bonjour)')),
					E('td', { 'class': 'td' }, avahiInst ? 'macOS 访达与 Time Machine 自动发现' : '未安装 avahi-daemon'),
					E('td', { 'class': 'td' }, statusPill(avahiRun, !avahiInst ? '未安装' : (avahiRun ? '运行中' : (avahiEn ? '已启用未运行' : '未运行')))),
					E('td', { 'class': 'td right' }, makeToggleBtn('avahi', avahiRun, !avahiInst, '启动并自启', '停止并禁用'))
				])
			]);
		}

		renderRows(disc || {});

		return E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, 'Windows / macOS 网络发现开关'),
			E('table', { 'class': 'table' }, [
				E('thead', {}, E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, '服务'),
					E('th', { 'class': 'th' }, '作用说明'),
					E('th', { 'class': 'th' }, '当前状态'),
					E('th', { 'class': 'th right' }, '操作')
				])),
				rowsBox
			])
		]);
	},

	render: function(data) {
		var env = data[0] || {};
		var disc = data[1] || {};
		var ifaces = data[2] || [];
		var fruitReady = !!(env.fruit && env.streams_xattr);
		var recycleReady = !!env.recycle;
		var avahiReady = !!(env.avahi_installed && env.avahi_running);

		var m = new form.Map('samba4', '网络共享 (Samba4) — 高级设置',
			'配置协议兼容性、常用增强功能、闲置连接释放与定时维护。保存并应用时会自动将受控配置块写入 /etc/samba/smb.conf.template 并重启服务。');

		var s = m.section(form.TypedSection, 'samba', '全局设置');
		s.anonymous = true;

		var o;
		o = s.option(form.Value, 'workgroup', '工作组 (Workgroup)');
		o.default = 'WORKGROUP';

		o = s.option(form.Value, 'name', '服务器名称 (NetBIOS)');
		o.default = 'OpenWrt';

		o = s.option(form.Value, 'description', '共享描述');
		o.default = 'OpenWrt 网络共享';

		o = s.option(form.MultiValue, 'interface', '绑定网络接口');
		var seenIf = {};
		ifaces.forEach(function(it) {
			if (!it || !it.name || seenIf[it.name]) return;
			seenIf[it.name] = true;
			var extra = [];
			if (it.device) extra.push(it.device);
			if (it.ip) extra.push(it.ip);
			o.value(it.name, extra.length ? (it.name + ' (' + extra.join(', ') + ')') : it.name);
		});
		var curIfStr = uci.get('samba4', '@samba[0]', 'interface') || '';
		String(curIfStr).split(/[\s,]+/).filter(Boolean).forEach(function(name) {
			if (!seenIf[name]) {
				seenIf[name] = true;
				o.value(name, name + '（当前已配置）');
			}
		});
		o.default = 'lan';
		o.rmempty = true;
		o.description = '选择 Samba4 监听的网络接口（默认 lan，可多选；留空沿用 OpenWrt 默认行为）。请勿勾选公网 WAN 接口，以免暴露 SMB 服务。';

		o = s.option(form.Value, 'default_force_user', '默认映射用户 (force user)');
		o.default = 'root';
		o.description = '新建共享时默认使用的底层系统映射账号（推荐 root，避免跨设备文件权限冲突）。';

		o = s.option(form.ListValue, 'min_protocol', '最低 SMB 协议版本');
		o.value('SMB3', 'SMB3（推荐，最安全）');
		o.value('SMB2', 'SMB2（兼顾兼容性与安全）');
		o.value('NT1', 'NT1 / SMB1（仅老旧电视盒子需要，存在安全风险）');
		o.default = 'SMB2';

		o = s.option(form.Flag, 'allow_legacy_protocols', '允许旧版协议 (官方选项)');
		o.default = '0';
		o.description = '注意：若上方「最低 SMB 协议版本」设为 SMB2 或 SMB3，受控配置块中的 server min protocol 会覆盖此选项。如需兼容 SMB1/NT1，请将上方版本选为 NT1。';

		o = s.option(form.Flag, 'hide_dot_files', '隐藏以点 (.) 开头的隐藏文件');
		o.default = '0';

		o = s.option(form.Value, 'deadtime', '闲置连接自动释放（分钟）');
		o.datatype = 'uinteger';
		o.placeholder = '15';
		o.description = '客户端无操作达到该分钟数后自动断开闲置连接以释放内存（填 0 表示不自动断开）。';

		o = s.option(form.Value, 'max_memory_mb', '最大内存限制（MB）');
		o.datatype = 'uinteger';
		o.default = '0';
		o.placeholder = '0（不限制）';
		o.validate = function(section_id, value) {
			var v = (value == null ? '' : String(value)).trim();
			if (v === '' || v === '0') return true;
			if (!/^[0-9]+$/.test(v)) return '请输入非负整数（单位：MB）';
			var n = parseInt(v, 10);
			if (n > 0 && n < 128) return '为防止 smbd 因虚拟内存不足无法运行，请填 0（不限制）或不小于 128 MB。';
			return true;
		};
		o.description = '用于联动计算 smb.conf 中的 max stat cache size（512–8192 KB，填 0 表示不限制，建议 128–2048 MB）。为避免 RLIMIT_AS 导致 smbd 因 mmap/fork 失败崩溃且重启失效，不再对进程施加虚拟内存硬限制。';

		o = s.option(form.ListValue, 'auto_restart_cron', '定时自动重启 Samba4');
		o.value('', '关闭（默认）');
		o.value('0 4 * * *', '每天 04:00 重启');
		o.value('0 4 * * 0', '每周日 04:00 重启');
		o.value('0 4 1 * *', '每月 1 日 04:00 重启');
		o.default = '';
		o.description = '通过 /etc/crontabs/root 定期重启 smbd 释放长期运行占用的缓存与残留连接。';

		o = s.option(form.Flag, 'fruit_enabled', '全局启用 macOS 优化 (fruit + streams_xattr)');
		o.default = '0';
		o.description = fruitReady
			? '环境检测通过：已检测到 fruit.so 与 streams_xattr.so。注意：若共享启用了 io_uring，请在「共享与权限」中按共享勾选 macOS 优化（系统会自动附加一次 io_uring）。'
			: '缺少 vfs_fruit 或 vfs_streams_xattr 模块，应用时会自动跳过该参数以防止 smbd 启动失败。';

		o = s.option(form.Flag, 'timemachine_enabled', '启用 Time Machine 备份支持');
		o.default = '0';
		o.description = (fruitReady && avahiReady)
			? '环境检测通过：fruit 模块与 avahi-daemon 均已就绪。'
			: '提示：需同时具备 fruit 模块与运行中的 avahi-daemon（Bonjour 发现），缺失时应用将自动跳过危险参数。';

		o = s.option(form.Flag, 'recycle_enabled', '全局启用回收站 (recycle)');
		o.default = '0';
		o.description = recycleReady
			? '环境检测通过：已检测到 recycle.so，删除的文件会移至共享目录下的 recycle/用户名/。注意：若共享启用了 io_uring，请在「共享与权限」中按共享勾选回收站（系统会自动附加一次 io_uring）。'
			: '缺少 vfs_recycle 模块，应用时会自动跳过该参数以防止 smbd 启动失败。';

		o = s.option(form.TextValue, 'custom_global_params', '自定义全局附加参数');
		o.rows = 5;
		o.placeholder = '例如：\nveto files = /._*/.DS_Store/\ndelete veto files = yes';
		o.description = '高级用户可在此填写少量额外的 smb.conf [global] 参数，将原样写入受控配置块。';

		var envBox = E('div', { 'class': 'cbi-section' }, [
			E('h3', {}, '增强模块与服务环境检测'),
			E('p', { 'style': 'line-height:2;' }, [
				envBadge(env.fruit, 'fruit.so 已安装', '缺少 fruit.so'),
				envBadge(env.streams_xattr, 'streams_xattr.so 已安装', '缺少 streams_xattr.so'),
				envBadge(env.recycle, 'recycle.so 已安装', '缺少 recycle.so'),
				envBadge(env.io_uring, 'io_uring.so 已安装', '未安装 io_uring.so'),
				envBadge(env.avahi_installed, 'avahi 已安装', '未安装 avahi'),
				envBadge(env.avahi_running, 'avahi 运行中', 'avahi 未运行'),
				envBadge(env.wsdd2_installed, 'wsdd2 已安装', '未安装 wsdd2'),
				envBadge(env.wsdd2_running, 'wsdd2 运行中', 'wsdd2 未运行')
			]),
			(!fruitReady || !recycleReady || !avahiReady)
				? E('p', { 'style': 'color:#8a6d3b;background:#fcf8e3;border:1px solid #faebcc;padding:8px 10px;border-radius:4px;font-size:13px;' },
					'检测到部分增强模块或服务缺失。你仍可安全保存页面，后端会在缺少对应 VFS 模块时自动跳过该行配置，避免导致 smbd 无法启动。')
				: E('p', { 'style': 'color:#2e7d32;font-size:13px;' }, '核心增强模块与 Bonjour 服务均已就绪。')
		]);

		var discBox = this.buildDiscoveryBox(disc);

		return m.render().then(function(mapNode) {
			return E('div', {}, [ envBox, discBox, mapNode ]);
		});
	},

	handleSaveApply: function(ev, mode) {
		return this.handleSave(ev).then(function() {
			return uci.apply().catch(function(err) {
			var msg = (err && err.message) ? err.message : String(err || '');
			if (/code 5|No data|无已接收数据/i.test(msg)) {
				return;
			}
			throw err;
		});
		}).then(function() {
			return callApplySettings();
		}).then(function(res) {
			if (res && res.ok === false) {
				ui.addNotification(null, E('p', res.error || '应用配置失败'), 'error');
				return;
			}
			if (res && res.warnings) {
				ui.addNotification(null, E('p', '已应用，但有环境提示：' + res.warnings), 'warning');
				window.setTimeout(function() { window.location.reload(); }, 4000);
			} else {
				ui.addNotification(null, E('p', (res && res.message) || '配置已写入模板并重启 Samba4 服务'), 'info');
				window.setTimeout(function() { window.location.reload(); }, 800);
			}
		}).catch(function(err) {
			ui.addNotification(null, E('p', '应用失败：' + (err && err.message ? err.message : String(err))), 'error');
		});
	}
});
