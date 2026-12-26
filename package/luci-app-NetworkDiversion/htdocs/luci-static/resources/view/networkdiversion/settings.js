'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require ui';

const callResetDefault = rpc.declare({
	object: 'luci.networkdiversion',
	method: 'reset_default',
	expect: {}
});

function addHourOptions(o) {
	for (let h = 0; h < 24; h++) {
		o.value(h + ':00', h + ':00');
	}
}

function ensureNdCss() {
	if (!document.getElementById('nd-style-css')) {
		document.head.appendChild(E('link', {
			id: 'nd-style-css',
			rel: 'stylesheet',
			href: L.resource('view/networkdiversion/style.css')
		}));
	}
}

function exportBackup() {
	const sections = uci.sections('networkdiversion') || [];
	const payload = {
		app: 'luci-app-NetworkDiversion',
		exported_at: new Date().toISOString(),
		sections: sections
	};
	const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' });
	const d = new Date();
	const stamp = String(d.getFullYear())
		+ String(d.getMonth() + 1).padStart(2, '0')
		+ String(d.getDate()).padStart(2, '0');
	const a = document.createElement('a');
	a.href = URL.createObjectURL(blob);
	a.download = 'networkdiversion-backup-' + stamp + '.json';
	document.body.appendChild(a);
	a.click();
	setTimeout(function() {
		URL.revokeObjectURL(a.href);
		a.remove();
	}, 200);
	ui.addNotification(null, E('p', '已导出配置备份文件（' + sections.length + ' 个配置节）。'), 'info');
}

const MAX_BACKUP_BYTES = 2 * 1024 * 1024;
const ALLOWED_SECTION_TYPES = {
	global: 1, global_delay: 1, global_forwarding: 1, global_xray: 1,
	global_other: 1, global_rules: 1, global_app: 1,
	nodes: 1, shunt_rules: 1, acl_rule: 1, socks: 1
};

function restoreBackupFile(file) {
	if (!file) return;
	if (file.size > MAX_BACKUP_BYTES) {
		ui.addNotification(null, E('p', '恢复失败：备份文件过大（超过 2 MB）。'), 'error');
		return;
	}
	const reader = new FileReader();
	reader.onload = function(ev) {
		let parsed;
		try {
			parsed = JSON.parse(String(ev.target.result || ''));
		} catch (e) {
			ui.addNotification(null, E('p', '恢复失败：备份文件不是有效的 JSON。'), 'error');
			return;
		}
		if (!parsed || !Array.isArray(parsed.sections) || parsed.sections.length === 0) {
			ui.addNotification(null, E('p', '恢复失败：备份文件缺少有效的 sections 数据。'), 'error');
			return;
		}
		const validSections = parsed.sections.filter(function(sec) {
			return sec && typeof sec['.type'] === 'string' && ALLOWED_SECTION_TYPES[sec['.type']] === 1;
		});
		if (validSections.length === 0) {
			ui.addNotification(null, E('p', '恢复失败：备份文件中没有可识别的合法配置节。'), 'error');
			return;
		}
		const hasGlobal = validSections.some(function(sec) { return sec['.type'] === 'global'; });
		if (!hasGlobal) {
			ui.addNotification(null, E('p', '恢复失败：备份文件缺少必需的 global 配置节，已中止以避免清空现有配置。'), 'error');
			return;
		}
		const existing = (uci.sections('networkdiversion') || []).map(function(sec) {
			return Object.assign({}, sec);
		});
		const rollbackSnapshot = function() {
			try {
				uci.unload('networkdiversion');
				return uci.load('networkdiversion').catch(function() {});
			} catch (e) {
				return Promise.resolve();
			}
		};
		existing.forEach(function(sec) {
			if (sec && sec['.name']) uci.remove('networkdiversion', sec['.name']);
		});
		let restored = 0;
		const nodeIds = {};
		const nodeIdMap = {};
		const restoredRefs = [];
		validSections.forEach(function(sec) {
			if (!sec || !sec['.type']) return;
			const oldName = sec['.name'];
			const name = (sec['.anonymous'] === false && oldName) ? oldName : undefined;
			const sid = uci.add('networkdiversion', sec['.type'], name);
			if (sec['.type'] === 'nodes' && sid) {
				nodeIds[sid] = 1;
				if (oldName) nodeIdMap[oldName] = sid;
			}
			Object.keys(sec).forEach(function(k) {
				if (k.charAt(0) === '.') return;
				const v = sec[k];
				if (v === null || v === undefined) return;
				if (Array.isArray(v)) {
					const arr = v.filter(function(item) { return item !== null && item !== undefined; }).map(String);
					uci.set('networkdiversion', sid, k, arr);
				} else if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
					uci.set('networkdiversion', sid, k, String(v));
				}
			});
			restoredRefs.push({ sid: sid, sec: sec });
			restored++;
		});
		const mapNodeId = function(id) {
			return (id && nodeIdMap[id]) ? nodeIdMap[id] : id;
		};
		restoredRefs.forEach(function(item) {
			const sid = item.sid;
			const sec = item.sec;
			['node', 'default_node', 'preproxy_node', 'to_node', 'balancer_fallback'].forEach(function(k) {
				const val = uci.get('networkdiversion', sid, k);
				if (typeof val === 'string' && nodeIdMap[val] && nodeIdMap[val] !== val) {
					uci.set('networkdiversion', sid, k, nodeIdMap[val]);
				}
			});
			['autoswitch_backup_node', 'balancer_nodes'].forEach(function(k) {
				const val = uci.get('networkdiversion', sid, k);
				if (Array.isArray(val)) {
					const mapped = val.map(mapNodeId);
					uci.set('networkdiversion', sid, k, mapped);
				} else if (typeof val === 'string' && val.trim() !== '') {
					const mapped = val.trim().split(/\s+/).map(mapNodeId).join(' ');
					if (mapped !== val) uci.set('networkdiversion', sid, k, mapped);
				}
			});
			if (sec['.type'] === 'nodes' && sec.protocol === '_shunt') {
				Object.keys(sec).forEach(function(k) {
					if (k.charAt(0) === '.' || k === 'default_node') return;
					const val = sec[k];
					if (typeof val === 'string' && nodeIdMap[val] && nodeIdMap[val] !== val) {
						uci.set('networkdiversion', sid, k, nodeIdMap[val]);
					}
				});
			}
		});
		let clearedDangling = false;
		const curNode = uci.get('networkdiversion', '@global[0]', 'node');
		if (curNode && !nodeIds[curNode]) {
			uci.set('networkdiversion', '@global[0]', 'node', '');
			clearedDangling = true;
		}
		const danglingShunt = [];
		const builtinShuntRef = { '_direct': 1, '_blackhole': 1, '_default': 1, '': 1 };
		(uci.sections('networkdiversion', 'nodes') || []).forEach(function(n) {
			if (!n || n.protocol !== '_shunt') return;
			const def = n.default_node || '';
			if (def && !builtinShuntRef[def] && !nodeIds[def]) {
				danglingShunt.push(n.remarks || n['.name']);
			}
		});
		uci.save().then(function() {
			return uci.apply().catch(function(e) {
				const m = (e && e.message) ? String(e.message) : String(e || '');
				if (/^.*\bcode 5\b.*$/i.test(m) && /no data/i.test(m)) {
					console.warn('[NetworkDiversion] uci.apply returned empty response (code 5):', m);
					return;
				}
				throw e;
			});
		}).then(function() {
			const warns = [];
			if (clearedDangling) warns.push('主节点引用已失效，已自动清空');
			if (danglingShunt.length > 0) warns.push('分流节点默认出站引用失效：' + danglingShunt.join('、'));
			const extra = warns.length > 0 ? ('（' + warns.join('；') + '）') : '';
			ui.addNotification(null, E('p', '配置恢复成功（' + restored + ' 个配置节）' + extra + '，正在刷新页面…'), warns.length > 0 ? 'warning' : 'info');
			setTimeout(function() { window.location.reload(); }, 900);
		}).catch(function(err) {
			rollbackSnapshot();
			ui.addNotification(null, E('p', '恢复保存失败，已回滚前端未提交变更（若 save 已落盘而 apply 失败，请重新导入备份或执行默认还原）：' + (err && err.message ? err.message : String(err))), 'error');
		});
	};
	reader.readAsText(file, 'utf-8');
}

function showResetDefaultFinalModal() {
	ui.showModal('再次确认：恢复默认配置', [
		E('p', { 'style': 'color:#dc2626;font-weight:600;' }, '警告：此操作不可撤销！'),
		E('p', {}, '点击「确认恢复默认」后，所有自定义节点、分流规则、访问控制、独立 Socks5 与 DNS 设置都会被立即清空并还原为出厂默认值，同时重启服务。'),
		E('div', { 'class': 'right' }, [
			E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-neutral',
				'click': ui.hideModal
			}, '取消'),
			' ',
			E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-negative',
				'click': function() {
					ui.hideModal();
					callResetDefault().then(function(res) {
						if (res && res.result) {
							ui.addNotification(null, E('p', '已恢复默认配置并触发服务重启，正在刷新页面…'), 'info');
							setTimeout(function() { window.location.reload(); }, 1000);
						} else {
							ui.addNotification(null, E('p', '恢复默认失败：' + ((res && res.error) || '未知错误')), 'error');
						}
					}).catch(function(err) {
						ui.addNotification(null, E('p', '恢复默认异常：' + (err && err.message ? err.message : String(err))), 'error');
					});
				}
			}, '确认恢复默认')
		])
	]);
}

function showResetDefaultModal() {
	ui.showModal('恢复默认配置', [
		E('p', {}, '此操作将清空当前所有节点、分流规则、访问控制与 DNS 设置，并恢复为初始默认配置。建议先执行「配置备份」。'),
		E('p', {}, '确定要继续进入下一步确认吗？'),
		E('div', { 'class': 'right' }, [
			E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-neutral',
				'click': ui.hideModal
			}, '取消'),
			' ',
			E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-negative',
				'click': function() {
					ui.hideModal();
					showResetDefaultFinalModal();
				}
			}, '继续')
		])
	]);
}

return view.extend({
	load: function() {
		return uci.load('networkdiversion');
	},

	render: function() {
		const nodes = uci.sections('networkdiversion', 'nodes') || [];

		const m = new form.Map('networkdiversion', '基本设置',
			'集中管理主开关、当前分流模式、路由器本机代理及内置 Socks5 端口、守护与定时重启、配置备份恢复。');

		let s, o;

		// 1. 基本代理 (@global[0])
		s = m.section(form.NamedSection, '@global[0]', 'global', '基本代理');
		s.anonymous = true;
		s.addremove = false;

		o = s.option(form.Flag, 'enabled', '主开关');
		o.rmempty = false;

		o = s.option(form.ListValue, 'node', '当前分流模式');
		o.value('', '关闭（不使用）');
		nodes.filter(function(n) {
			return n && n.protocol === '_shunt';
		}).forEach(function(n) {
			const id = n['.name'];
			o.value(id, n.remarks || id);
		});
		o.description = '仅列出分流模式；切换模式时后端会自动同步 DNS 分流模式。如需调整默认出站节点与规则出口，请前往「分流模式」页面。';

		o = s.option(form.Flag, 'localhost_proxy', '路由器本机代理');
		o.default = o.enabled;
		o.rmempty = false;
		o.description = '开启后路由器自身发起的流量也会按分流规则转发（如 opkg 更新、规则下载等）。';

		o = s.option(form.Value, 'node_socks_port', '主节点 Socks 监听端口');
		o.datatype = 'port';
		o.default = '1070';
		o.description = '主节点/当前分流模式内置的 Socks5 入站端口（供本机工具或局域网客户端使用，不依赖「独立 Socks5」开关）。';

		o = s.option(form.Flag, 'node_socks_bind_local', 'Socks 仅监听本地（127.0.0.1）');
		o.default = o.enabled;
		o.rmempty = false;
		o.description = '开启时主节点 Socks5 仅监听 127.0.0.1（推荐）；关闭后监听 0.0.0.0 允许局域网连接（无认证，请勿暴露公网）。';

		o = s.option(form.Flag, 'client_proxy', '局域网客户端代理');
		o.default = o.enabled;
		o.rmempty = false;
		o.description = '开启后对局域网内其他设备启用透明代理（关闭时仅保留本机或独立 ACL 规则）。';

		// 2. 守护与定时重启 (@global_delay[0])
		const sd = m.section(form.NamedSection, '@global_delay[0]', 'global_delay', '守护与定时重启');
		sd.anonymous = true;
		sd.addremove = false;

		o = sd.option(form.Flag, 'start_daemon', '开启守护进程');
		o.default = o.enabled;
		o.rmempty = false;

		o = sd.option(form.Value, 'start_delay', '开机延迟启动（秒）');
		o.default = '3';
		o.datatype = 'uinteger';

		o = sd.option(form.ListValue, 'restart_week_mode', '定时重启 - 周期');
		o.value('', '关闭');
		o.value('7', '每天');
		o.value('1', '周一');
		o.value('2', '周二');
		o.value('3', '周三');
		o.value('4', '周四');
		o.value('5', '周五');
		o.value('6', '周六');
		o.value('0', '周日');
		o.value('8', '每隔数小时');

		o = sd.option(form.ListValue, 'restart_time_mode', '定时重启 - 时间');
		addHourOptions(o);
		o.depends('restart_week_mode', '0');
		o.depends('restart_week_mode', '1');
		o.depends('restart_week_mode', '2');
		o.depends('restart_week_mode', '3');
		o.depends('restart_week_mode', '4');
		o.depends('restart_week_mode', '5');
		o.depends('restart_week_mode', '6');
		o.depends('restart_week_mode', '7');

		o = sd.option(form.Value, 'restart_interval_mode', '定时重启间隔（小时）');
		o.datatype = 'uinteger';
		o.default = '6';
		o.depends('restart_week_mode', '8');

		ensureNdCss();
		return m.render().then(function(mapEl) {
			const fileInput = E('input', {
				'type': 'file',
				'accept': '.json,application/json',
				'style': 'display:none',
				'change': function() {
					const f = fileInput.files && fileInput.files[0];
					fileInput.value = '';
					if (f) restoreBackupFile(f);
				}
			});
			const backupSection = E('div', { 'class': 'cbi-section', 'id': 'nd-backup-section' }, [
				E('h3', {}, '配置管理'),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, '备份与恢复'),
					E('div', { 'class': 'cbi-value-field' }, [
						E('div', { 'class': 'nd-btn-row' }, [
							E('button', {
								'type': 'button',
								'class': 'cbi-button cbi-button-apply',
								'title': '导出当前完整配置为 JSON 备份文件',
								'click': exportBackup
							}, '配置备份'),
							E('button', {
								'type': 'button',
								'class': 'cbi-button cbi-button-neutral',
								'title': '选择 JSON 备份文件并覆盖恢复配置（自动映射节点 ID）',
								'click': function() { fileInput.click(); }
							}, '配置恢复'),
							E('button', {
								'type': 'button',
								'class': 'cbi-button cbi-button-negative',
								'title': '重置为出厂默认配置（需两次确认）',
								'click': showResetDefaultModal
							}, '恢复默认'),
							fileInput
						]),
						E('div', { 'class': 'cbi-value-description' }, '备份会导出当前完整 JSON 配置；恢复会覆盖现有配置并自动应用；恢复默认需经过两次弹窗确认。')
					])
				])
			]);
			mapEl.appendChild(backupSection);

			const firstSec = mapEl.querySelector('.cbi-section');
			const helpEl = E('details', { 'class': 'nd-help' }, [
				E('summary', {}, '基本设置使用帮助'),
				E('div', { 'class': 'nd-help-body' }, [
					E('ul', {}, [
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>快速启用</strong>：在「节点管理」添加真实节点 → 在「分流模式」配置默认出站节点 → 回到本页选择分流模式并打开「主开关」，保存并应用。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>本机代理与 Socks5</strong>：在「路由器本机代理」下方可设置主节点内置 Socks5 监听端口与是否仅监听本地（127.0.0.1）；转发与接口绑定已移至「转发设置」独立页面。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>配置管理</strong>：点击「恢复默认」会弹出两次确认框以防误操作。'; return d; })() ])
					])
				])
			]);
			if (firstSec) mapEl.insertBefore(helpEl, firstSec);
			return E('div', { 'class': 'nd-view' }, [ mapEl ]);
		});
	}
});
