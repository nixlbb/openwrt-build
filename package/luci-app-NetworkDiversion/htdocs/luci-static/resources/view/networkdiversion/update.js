'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require ui';

const callStatus = rpc.declare({
	object: 'luci.networkdiversion',
	method: 'status',
	expect: {}
});

const callCheckApp = rpc.declare({
	object: 'luci.networkdiversion',
	method: 'check_app',
	params: ['app'],
	expect: {}
});

const callUpdateApp = rpc.declare({
	object: 'luci.networkdiversion',
	method: 'update_app',
	params: ['app', 'force'],
	expect: {}
});

const callUpdateRules = rpc.declare({
	object: 'luci.networkdiversion',
	method: 'update_rules',
	expect: {}
});

function setVerStatus(app, text, color) {
	const el = document.getElementById('nd-ver-status-' + app);
	if (!el) return;
	el.textContent = text;
	el.style.color = color || '';
}

function handleCheck(app, label, btn) {
	if (btn) btn.disabled = true;
	setVerStatus(app, '正在检查…', '#64748b');
	return callCheckApp(app).then(function(res) {
		if (btn) btn.disabled = false;
		if (!res || res.code !== 0) {
			const msg = (res && res.error) ? res.error : '检查失败，请查看运行日志。';
			setVerStatus(app, '检查失败：' + msg, '#c62828');
			ui.addNotification(null, E('p', label + ' 检查失败：' + msg), 'error');
			return;
		}
		const rv = res.remote_version || '未知';
		const lv = res.local_version || '未安装';
		if (res.has_update) {
			setVerStatus(app, '发现新版本：' + rv + '（当前：' + lv + '）', '#16a34a');
			ui.addNotification(null, E('p', label + ' 发现新版本：' + rv + '（当前：' + lv + '）。'), 'info');
		} else {
			setVerStatus(app, '已是最新版本（' + rv + '）', '#2563eb');
			ui.addNotification(null, E('p', label + ' 已是最新版本（' + rv + '）。'), 'info');
		}
	}).catch(function(err) {
		if (btn) btn.disabled = false;
		const emsg = err && err.message ? err.message : String(err);
		setVerStatus(app, '检查异常：' + emsg, '#c62828');
		ui.addNotification(null, E('p', label + ' 检查异常：' + emsg), 'error');
	});
}

function handleUpdate(app, label, force, btn) {
	const action = force ? '强制更新' : '更新';
	if (btn) btn.disabled = true;
	return callUpdateApp(app, !!force).then(function(res) {
		if (btn) btn.disabled = false;
		if (res && res.result) {
			setVerStatus(app, action + '任务已在后台启动，请前往「日志 → 运行日志」查看进度。', '#eab308');
			ui.addNotification(null, E('p', label + ' ' + action + '任务已在后台启动，请前往「日志 → 运行日志」查看进度。'), 'info');
		} else if (res && res.busy) {
			const bmsg = res.error || (label + ' 更新任务正在进行中，请勿重复提交。');
			setVerStatus(app, bmsg, '#eab308');
			ui.addNotification(null, E('p', bmsg), 'warning');
		} else {
			const emsg = (res && res.error) ? res.error : (label + ' ' + action + '启动失败。');
			ui.addNotification(null, E('p', emsg), 'error');
		}
	}).catch(function(err) {
		if (btn) btn.disabled = false;
		ui.addNotification(null, E('p', label + ' ' + action + '异常：' + (err && err.message ? err.message : String(err))), 'error');
	});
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

function makeActionRow(app, label) {
	const checkBtn = E('button', {
		'type': 'button',
		'class': 'cbi-button cbi-button-neutral',
		'click': function() { return handleCheck(app, label, checkBtn); }
	}, '检查更新');
	const updateBtn = E('button', {
		'type': 'button',
		'class': 'cbi-button cbi-button-apply',
		'click': function() { return handleUpdate(app, label, false, updateBtn); }
	}, '立即更新');
	const forceBtn = E('button', {
		'type': 'button',
		'class': 'cbi-button cbi-button-negative',
		'click': function() {
			ui.showModal('确认强制更新 ' + label, [
				E('p', {}, '确定要强制重新下载并覆盖安装 ' + label + ' 吗？更新期间服务会短暂重启。'),
				E('div', { 'class': 'right' }, [
					E('button', { 'type': 'button', 'class': 'cbi-button cbi-button-neutral', 'click': ui.hideModal }, '取消'),
					' ',
					E('button', { 'type': 'button', 'class': 'cbi-button cbi-button-negative', 'click': function() { ui.hideModal(); handleUpdate(app, label, true, forceBtn); } }, '确认强制更新')
				])
			]);
		}
	}, '强制更新');
	return E('div', { 'class': 'nd-btn-row' }, [ checkBtn, updateBtn, forceBtn ]);
}

return view.extend({
	load: function() {
		return uci.load('networkdiversion');
	},

	render: function() {
		const m = new form.Map('networkdiversion', '更新',
			'集中管理 Xray-core 与 Geoview 组件更新以及 GeoIP / GeoSite 规则资源更新，共用同一套 GitHub 代理配置。');

		const validateHttpUrl = function(sid, v) {
			const s = (v || '').trim();
			return (!s || /^https?:\/\/\S+/i.test(s)) ? true : '请输入有效的 http:// 或 https:// 地址';
		};

		let s, o;

		// 1. 组件更新 (@global_app[0])
		s = m.section(form.NamedSection, '@global_app[0]', 'global_app', '组件更新');
		s.anonymous = true;
		s.addremove = false;

		o = s.option(form.DummyValue, '_xray_ver', 'Xray 版本');
		o.cfgvalue = function() { return ' '; };
		o.renderWidget = function() {
			return E('div', { 'class': 'nd-btn-row' }, [
				E('span', { 'id': 'nd-local-ver-xray' }, '读取中…'),
				E('span', { 'id': 'nd-ver-status-xray', 'class': 'nd-ver-status' }, '')
			]);
		};

		o = s.option(form.Value, 'xray_file', 'Xray 程序路径');
		o.default = '/usr/bin/xray';

		o = s.option(form.DummyValue, '_xray_actions', 'Xray 操作');
		o.description = '「检查」比对本地与最新 GitHub 版本；「更新」仅在有新版本时下载替换；「强制」直接重新下载覆盖（更新前自动备份，失败回退）。';
		o.cfgvalue = function() { return ' '; };
		o.renderWidget = function() { return makeActionRow('xray', 'Xray'); };

		o = s.option(form.DummyValue, '_geoview_ver', 'Geoview 版本');
		o.cfgvalue = function() { return ' '; };
		o.renderWidget = function() {
			return E('div', { 'class': 'nd-btn-row' }, [
				E('span', { 'id': 'nd-local-ver-geoview' }, '读取中…'),
				E('span', { 'id': 'nd-ver-status-geoview', 'class': 'nd-ver-status' }, '')
			]);
		};

		o = s.option(form.Value, 'geoview_file', 'Geoview 程序路径');
		o.default = '/usr/bin/geoview';

		o = s.option(form.DummyValue, '_geoview_actions', 'Geoview 操作');
		o.description = '「检查」比对本地与最新 GitHub 版本；「更新」仅在有新版本时下载替换；「强制」直接重新下载覆盖（更新前自动备份，失败回退）。';
		o.cfgvalue = function() { return ' '; };
		o.renderWidget = function() { return makeActionRow('geoview', 'Geoview'); };

		// 2. Geo 资源与更新 (@global_rules[0])
		s = m.section(form.NamedSection, '@global_rules[0]', 'global_rules', 'Geo 资源与更新');
		s.anonymous = true;
		s.addremove = false;

		o = s.option(form.Value, 'v2ray_location_asset', '资源文件目录');
		o.default = '/usr/share/Xray/';

		o = s.option(form.Flag, 'geoip_update', '自动更新 GeoIP');
		o.default = o.enabled;
		o.rmempty = false;

		o = s.option(form.Value, 'geoip_url', 'GeoIP 下载地址');
		o.default = 'https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/geoip.dat';
		o.validate = validateHttpUrl;

		o = s.option(form.Flag, 'geosite_update', '自动更新 GeoSite');
		o.default = o.enabled;
		o.rmempty = false;

		o = s.option(form.Value, 'geosite_url', 'GeoSite 下载地址');
		o.default = 'https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/geosite.dat';
		o.validate = validateHttpUrl;

		o = s.option(form.ListValue, 'update_week_mode', '规则自动更新 - 周期');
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

		o = s.option(form.ListValue, 'update_time_mode', '规则自动更新 - 时间');
		for (let h = 0; h < 24; h++) {
			o.value(h + ':00', h + ':00');
		}
		o.depends('update_week_mode', '0');
		o.depends('update_week_mode', '1');
		o.depends('update_week_mode', '2');
		o.depends('update_week_mode', '3');
		o.depends('update_week_mode', '4');
		o.depends('update_week_mode', '5');
		o.depends('update_week_mode', '6');
		o.depends('update_week_mode', '7');

		o = s.option(form.Value, 'update_interval_mode', '规则自动更新间隔（小时）');
		o.datatype = 'uinteger';
		o.default = '12';
		o.depends('update_week_mode', '8');

		o = s.option(form.Button, '_update_now', '立即更新规则');
		o.inputtitle = '更新';
		o.inputstyle = 'apply';
		o.description = '立即在后台下载上方已开启的 GeoIP/GeoSite 规则文件（修改代理或下载地址后请先「保存并应用」），实时进度见「日志 → 运行日志」。';
		o.onclick = function() {
			return callUpdateRules().then(function(res) {
				if (res && res.busy) {
					ui.addNotification(null, E('p', res.error || '规则更新任务正在进行中，请稍后再试。'), 'warning');
				} else if (res && res.result === false) {
					ui.addNotification(null, E('p', (res && res.error) ? res.error : '规则更新启动失败。'), 'error');
				} else {
					ui.addNotification(null, E('p', '规则更新已在后台启动，请前往「日志 → 运行日志」查看进度。'), 'info');
				}
			}).catch(function(err) {
				ui.addNotification(null, E('p', '规则更新启动失败：' + (err && err.message ? err.message : String(err))), 'error');
			});
		};

		// 3. GitHub 代理 (@global_rules[0])
		s = m.section(form.NamedSection, '@global_rules[0]', 'global_rules', 'GitHub 代理');
		s.anonymous = true;
		s.addremove = false;

		o = s.option(form.ListValue, 'gh_proxy_enabled', 'GitHub 代理（组件与规则共用）');
		o.default = '0';
		o.value('0', '关闭');
		o.value('1', '开启');
		o.description = '同时作用于 Xray/Geoview 组件更新与 GeoIP/GeoSite 规则更新；开启后将自动测速下方预置列表，优先选用延迟最低的可用代理，失败自动切换。';

		o = s.option(form.DynamicList, 'gh_proxy_list', 'GitHub 代理预置列表（共用）');
		o.default = [
			'https://gh-proxy.org',
			'https://v4.gh-proxy.org',
			'https://cdn.gh-proxy.org'
		];
		o.placeholder = 'https://your-gh-proxy.example.com';
		o.validate = validateHttpUrl;
		o.depends('gh_proxy_enabled', '1');
		o.description = '可自行增加或删除预置代理地址，仅在上方「GitHub 代理（组件与规则共用）」选为「开启」时参与测速优选。';

		ensureNdCss();
		return m.render().then(function(el) {
			callStatus().then(function(st) {
				const xEl = el.querySelector('#nd-local-ver-xray');
				const gEl = el.querySelector('#nd-local-ver-geoview');
				if (xEl) xEl.textContent = (st && st.xray_version) ? st.xray_version : '未知';
				if (gEl) gEl.textContent = (st && st.geoview_version) ? st.geoview_version : '未安装';
				if (st && st.updating_xray) setVerStatus('xray', '后台更新任务进行中，请前往「日志 → 运行日志」查看进度。', '#eab308');
				if (st && st.updating_geoview) setVerStatus('geoview', '后台更新任务进行中，请前往「日志 → 运行日志」查看进度。', '#eab308');
			}).catch(function() {
				const xEl = el.querySelector('#nd-local-ver-xray');
				const gEl = el.querySelector('#nd-local-ver-geoview');
				if (xEl) xEl.textContent = '未知';
				if (gEl) gEl.textContent = '未知';
			});

			const _secs = Array.prototype.slice.call(el.children).filter(function(n) { return n.classList && n.classList.contains('cbi-section'); });
			const appSec = _secs[0] || null;
			const geoSec = _secs[1] || null;
			const proxySec = _secs[2] || null;

			const tabApp = E('button', { 'type': 'button', 'class': 'nd-subtab is-active' }, '组件更新');
			const tabGeo = E('button', { 'type': 'button', 'class': 'nd-subtab' }, 'Geo 资源与更新');
			const tabProxy = E('button', { 'type': 'button', 'class': 'nd-subtab' }, 'GitHub 代理');

			const activate = function(which) {
				const showApp = which === 'app';
				const showGeo = which === 'geo';
				const showProxy = which === 'proxy';
				tabApp.classList.toggle('is-active', showApp);
				tabGeo.classList.toggle('is-active', showGeo);
				tabProxy.classList.toggle('is-active', showProxy);
				if (appSec) appSec.style.display = showApp ? '' : 'none';
				if (geoSec) geoSec.style.display = showGeo ? '' : 'none';
				if (proxySec) proxySec.style.display = showProxy ? '' : 'none';
			};

			tabApp.addEventListener('click', function() { activate('app'); });
			tabGeo.addEventListener('click', function() { activate('geo'); });
			tabProxy.addEventListener('click', function() { activate('proxy'); });
			activate('app');

			const nav = E('div', { 'class': 'nd-subtabs' }, [ tabApp, tabGeo, tabProxy ]);
			const firstSec = el.querySelector('.cbi-section');
			const helpEl = E('details', { 'class': 'nd-help' }, [
				E('summary', {}, '更新使用帮助'),
				E('div', { 'class': 'nd-help-body' }, [
					E('ul', {}, [
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>组件更新</strong>：管理 <code>Xray-core</code> 与 <code>Geoview</code>；更新前自动备份到 <code>/tmp/nd_&lt;组件&gt;.bak</code>，失败自动回退，进度写入「日志 → 运行日志」。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>Geo 资源与更新</strong>：管理 <code>geoip.dat</code> 与 <code>geosite.dat</code> 自动更新及周期；共用的 GitHub 代理开关与列表请前往「GitHub 代理」子页面配置。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>存储与空间提示</strong>：请确保路由器 <code>/tmp</code> 与 <code>/usr/bin</code> / <code>/usr/share/Xray</code> 有足够可用空间；修改代理后请先点击“保存并应用”。'; return d; })() ])
					])
				])
			]);
			if (firstSec) {
				el.insertBefore(helpEl, firstSec);
				el.insertBefore(nav, firstSec);
			}
			return E('div', { 'class': 'nd-view' }, [ el ]);
		});
	}
});
