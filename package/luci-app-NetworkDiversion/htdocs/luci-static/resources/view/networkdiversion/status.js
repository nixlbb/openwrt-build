'use strict';
'require view';
'require rpc';
'require poll';
'require ui';

const callStatus = rpc.declare({
	object: 'luci.networkdiversion',
	method: 'status',
	expect: {}
});

const callRestart = rpc.declare({
	object: 'luci.networkdiversion',
	method: 'restart',
	params: ['flush_set'],
	expect: {}
});

const callStop = rpc.declare({
	object: 'luci.networkdiversion',
	method: 'stop',
	expect: {}
});

const HISTORY_KEY = 'nd_probe_history_v1';
const MAX_DOTS = 12;
const PROBE_TIMEOUT_MS = 3000;

const SITES = [
	{
		key: 'bytedance', name: '字节跳动', region: 'cn', label: '国内',
		url: 'https://lf3-static.bytednsdoc.com',
		icon: '<svg viewBox="0 0 24 24" width="20" height="20"><rect x="3" y="8" width="3" height="11" rx="1" fill="#325AB4"/><rect x="8.5" y="11" width="3" height="8" rx="1" fill="#3C8CE7"/><rect x="14" y="13" width="3" height="6" rx="1" fill="#00C8D2"/><rect x="19" y="5" width="3" height="14" rx="1" fill="#325AB4"/></svg>'
	},
	{
		key: 'bilibili', name: 'Bilibili', region: 'cn', label: '国内',
		url: 'https://www.bilibili.com/favicon.ico',
		icon: '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M8 4l3 3M16 4l-3 3" stroke="#FB7299" stroke-width="2" stroke-linecap="round"/><rect x="3" y="7" width="18" height="13" rx="3.5" fill="none" stroke="#FB7299" stroke-width="2"/><circle cx="9" cy="13.5" r="1.4" fill="#FB7299"/><circle cx="15" cy="13.5" r="1.4" fill="#FB7299"/></svg>'
	},
	{
		key: 'wechat', name: '微信', region: 'cn', label: '国内',
		url: 'https://res.wx.qq.com/a/wx_fed/assets/res/NTI4MWU5.ico',
		icon: '<svg viewBox="0 0 24 24" width="20" height="20"><ellipse cx="9.5" cy="10" rx="6.5" ry="5.5" fill="#7BB32E"/><ellipse cx="15" cy="14.5" rx="5.5" ry="4.5" fill="#95EC69"/><circle cx="7.5" cy="9.2" r="0.9" fill="#1e293b"/><circle cx="11.5" cy="9.2" r="0.9" fill="#1e293b"/><circle cx="13.5" cy="14" r="0.8" fill="#1e293b"/><circle cx="16.8" cy="14" r="0.8" fill="#1e293b"/></svg>'
	},
	{
		key: 'taobao', name: '淘宝', region: 'cn', label: '国内',
		url: 'https://www.taobao.com/favicon.ico',
		icon: '<svg viewBox="0 0 24 24" width="20" height="20"><text x="12" y="12.5" text-anchor="middle" font-size="9.5" font-weight="800" fill="#FF6A00">淘宝</text><text x="12" y="19" text-anchor="middle" font-size="5.5" font-weight="600" fill="#FF8C3B">Taobao</text></svg>'
	},
	{
		key: 'github', name: 'GitHub', region: 'intl', label: '国际',
		url: 'https://github.com/favicon.ico',
		icon: '<svg viewBox="0 0 24 24" width="20" height="20"><path fill="currentColor" d="M12 2C6.48 2 2 6.58 2 12.22c0 4.52 2.87 8.35 6.84 9.7.5.1.68-.22.68-.49v-1.7c-2.78.62-3.37-1.37-3.37-1.37-.45-1.18-1.11-1.5-1.11-1.5-.91-.64.07-.62.07-.62 1 .07 1.53 1.05 1.53 1.05.9 1.56 2.34 1.11 2.91.85.09-.66.35-1.11.63-1.37-2.22-.26-4.56-1.13-4.56-5.04 0-1.11.39-2.02 1.03-2.73-.1-.26-.45-1.3.1-2.7 0 0 .84-.27 2.75 1.04A9.4 9.4 0 0 1 12 6.95c.85 0 1.7.12 2.5.34 1.91-1.31 2.75-1.04 2.75-1.04.55 1.4.2 2.44.1 2.7.64.71 1.03 1.62 1.03 2.73 0 3.92-2.34 4.78-4.57 5.03.36.32.68.94.68 1.9v2.82c0 .27.18.6.69.49A10.22 10.22 0 0 0 22 12.22C22 6.58 17.52 2 12 2z"/></svg>'
	},
	{
		key: 'jsdelivr', name: 'jsDelivr', region: 'intl', label: '国际',
		url: 'https://cdn.jsdelivr.net/favicon.ico',
		icon: '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M12 2L4 5.4v6.3c0 4.9 3.4 9.4 8 10.7 4.6-1.3 8-5.8 8-10.7V5.4L12 2z" fill="#E84D3D"/><path d="M12 5l5 2.2v4.4c0 3.3-2.1 6.3-5 7.3-2.9-1-5-4-5-7.3V7.2L12 5z" fill="#FF6E40"/><path d="M12 8l2.7 1.6v3.1L12 14.3l-2.7-1.6V9.6L12 8z" fill="#fff"/></svg>'
	},
	{
		key: 'cloudflare', name: 'Cloudflare', region: 'intl', label: '国际',
		url: 'https://cp.cloudflare.com/generate_204',
		icon: '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M16.8 17H6.6a3.6 3.6 0 0 1-.4-7.18A5 5 0 0 1 15.9 9a3.5 3.5 0 0 1 .9 8z" fill="#F38020"/></svg>'
	},
	{
		key: 'youtube', name: 'YouTube', region: 'intl', label: '国际',
		url: 'https://www.youtube.com/generate_204',
		icon: '<svg viewBox="0 0 24 24" width="20" height="20"><rect x="2" y="5" width="20" height="14" rx="4" fill="#FF0000"/><polygon points="10,9 16,12 10,15" fill="#fff"/></svg>'
	}
];

function ensureCss() {
	if (!document.getElementById('nd-style-css')) {
		document.head.appendChild(E('link', {
			id: 'nd-style-css',
			rel: 'stylesheet',
			href: L.resource('view/networkdiversion/style.css')
		}));
	}
}

function loadHistory() {
	try {
		const raw = window.sessionStorage.getItem(HISTORY_KEY);
		if (raw) return JSON.parse(raw);
	} catch (e) {}
	return {};
}

function saveHistory(hist) {
	try {
		window.sessionStorage.setItem(HISTORY_KEY, JSON.stringify(hist));
	} catch (e) {}
}

function latencyColor(entry) {
	if (!entry) return 'rgba(148, 163, 184, 0.25)';
	if (!entry.ok || entry.ms < 0 || entry.ms >= 1000) return '#c62828';
	if (entry.ms < 100) return '#2e7d32';
	if (entry.ms <= 500) return '#eab308';
	return '#f97316';
}

function latencyTextColor(entry) {
	if (!entry) return '#94a3b8';
	if (!entry.ok || entry.ms < 0 || entry.ms >= 1000) return '#ef4444';
	if (entry.ms < 100) return '#22c55e';
	if (entry.ms <= 500) return '#eab308';
	return '#f97316';
}

function shortVersion(ver, fallback) {
	if (!ver) return fallback || '-';
	const m = String(ver).match(/\d+\.\d+(?:\.\d+)?/);
	return m ? m[0] : String(ver).slice(0, 20);
}

const warmedOrigins = {};

function singleHeadProbe(url) {
	const sep = url.indexOf('?') >= 0 ? '&' : '?';
	const target = url + sep + '_t=' + Date.now();
	const start = performance.now();
	const controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
	const timer = controller ? window.setTimeout(function() { controller.abort(); }, PROBE_TIMEOUT_MS) : null;

	return fetch(target, {
		method: 'HEAD',
		mode: 'no-cors',
		cache: 'no-store',
		credentials: 'omit',
		signal: controller ? controller.signal : undefined
	}).then(function() {
		if (timer) window.clearTimeout(timer);
		return { ok: true, opaque: true, ms: Math.max(1, Math.round(performance.now() - start)) };
	}).catch(function() {
		if (timer) window.clearTimeout(timer);
		return { ok: false, ms: -1 };
	});
}

function probeFromBrowser(siteKey, url) {
	if (!warmedOrigins[siteKey]) {
		// Warm up DNS + TCP + TLS/H2 connection once so the timed request measures pure HTTP RTT
		return singleHeadProbe(url).then(function(first) {
			if (!first.ok) {
				warmedOrigins[siteKey] = false;
				return first;
			}
			warmedOrigins[siteKey] = true;
			return singleHeadProbe(url).then(function(second) {
				if (!second.ok) warmedOrigins[siteKey] = false;
				return second;
			});
		});
	}
	return singleHeadProbe(url).then(function(res) {
		if (!res.ok) warmedOrigins[siteKey] = false;
		return res;
	});
}

function renderKpis(data) {
	const running = !!(data && data.running);
	const xrayVer = (data && data.xray_version) ? data.xray_version : '';
	const geoVer = (data && data.geoview_version) ? data.geoview_version : '';

	return E('div', { 'class': 'nd-kpi-grid', 'id': 'nd-kpi-grid' }, [
		E('div', { 'class': 'nd-kpi-card' }, [
			E('div', { 'class': 'nd-kpi-label' }, '服务状态'),
			E('div', {
				'class': 'nd-kpi-value',
				'style': 'color:' + (running ? '#22c55e' : '#ef4444')
			}, [
				E('span', { 'class': 'nd-dot-live ' + (running ? 'is-on' : 'is-off') }),
				running ? '运行中' : '未运行'
			])
		]),
		E('div', { 'class': 'nd-kpi-card' }, [
			E('div', { 'class': 'nd-kpi-label' }, '当前节点'),
			E('div', { 'class': 'nd-kpi-value', 'title': (data && data.node_remark) ? data.node_remark : '' },
				(data && data.node_remark) ? data.node_remark : '-')
		]),
		E('div', { 'class': 'nd-kpi-card' }, [
			E('div', { 'class': 'nd-kpi-label' }, 'Xray 版本'),
			E('div', { 'class': 'nd-kpi-value', 'title': xrayVer }, shortVersion(xrayVer, '-'))
		]),
		E('div', { 'class': 'nd-kpi-card' }, [
			E('div', { 'class': 'nd-kpi-label' }, 'Geoview 版本'),
			E('div', { 'class': 'nd-kpi-value', 'title': geoVer }, geoVer ? shortVersion(geoVer, '已安装') : '未安装')
		])
	]);
}

function renderProbeCard(site, history) {
	const list = history[site.key] || [];
	const latest = list.length ? list[list.length - 1] : null;
	const iconSpan = E('span', { 'class': 'nd-probe-icon' });
	iconSpan.innerHTML = site.icon;

	const dots = [];
	list.forEach(function(item, idx) {
		const tip = item.ok ? ('第 ' + (idx + 1) + ' 次：' + item.ms + 'ms') : ('第 ' + (idx + 1) + ' 次：超时/失败');
		dots.push(E('span', {
			'class': 'nd-spark-dot',
			'style': 'background:' + latencyColor(item),
			'title': tip
		}));
	});
	const padCount = Math.max(0, MAX_DOTS - list.length);
	for (let i = 0; i < padCount; i++) {
		dots.push(E('span', { 'class': 'nd-spark-dot', 'title': '待检测' }));
	}

	return E('div', { 'class': 'nd-probe-card', 'data-site': site.key }, [
		E('div', { 'class': 'nd-probe-top' }, [
			iconSpan,
			E('span', { 'class': 'nd-probe-name' }, site.name),
			E('span', { 'class': 'nd-badge ' + site.region }, site.label)
		]),
		E('div', { 'class': 'nd-probe-bottom' }, [
			E('span', {
				'class': 'nd-latency',
				'style': 'color:' + latencyTextColor(latest)
			}, latest ? (latest.ok ? (latest.ms + 'ms') : '超时') : '--'),
			E('div', { 'class': 'nd-spark' }, dots)
		])
	]);
}

return view.extend({
	load: function() {
		return callStatus();
	},

	render: function(statusData) {
		ensureCss();
		const history = loadHistory();
		let probing = false;

		const gridEl = E('div', { 'class': 'nd-probe-grid', 'id': 'nd-probe-grid' },
			SITES.map(function(site) { return renderProbeCard(site, history); }));

		const probeBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-apply',
			'click': function() {
				runProbe();
			}
		}, '立即检测');

		function runProbe() {
			if (probing || !document.body.contains(gridEl)) return Promise.resolve();
			probing = true;
			probeBtn.disabled = true;
			probeBtn.textContent = '检测中…';

			return Promise.all(SITES.map(function(site) {
				return probeFromBrowser(site.key, site.url).then(function(r) {
					if (!Array.isArray(history[site.key])) history[site.key] = [];
					history[site.key].push({ ok: !!r.ok, ms: Number(r.ms) });
					if (history[site.key].length > MAX_DOTS) {
						history[site.key] = history[site.key].slice(-MAX_DOTS);
					}
					const oldCard = gridEl.querySelector('[data-site="' + site.key + '"]');
					if (oldCard && oldCard.parentNode) {
						oldCard.parentNode.replaceChild(renderProbeCard(site, history), oldCard);
					}
				});
			})).then(function() {
				saveHistory(history);
			}).finally(function() {
				probing = false;
				probeBtn.disabled = false;
				probeBtn.textContent = '立即检测';
			});
		}

		const hero = E('div', { 'class': 'nd-hero' }, [
			E('div', {}, [
				E('h2', { 'class': 'nd-hero-title' }, 'NetworkDiversion'),
				E('div', { 'class': 'nd-hero-sub' }, 'OpenWrt 25.12 · Xray-core / nftables / TProxy')
			]),
			E('div', { 'class': 'nd-hero-actions' }, [
				E('label', {
					'class': 'nd-flush-toggle',
					'style': 'display:inline-flex;align-items:center;gap:5px;margin:0 4px 0 0;font-size:0.84rem;cursor:pointer;white-space:nowrap;',
					'title': '勾选后，本次重启会清空 nftables 直连与 VPS 地址集合（flush_set，一次性生效，重启后自动复位）'
				}, [
					E('input', { 'type': 'checkbox', 'id': 'nd-flush-set', 'style': 'margin:0;cursor:pointer;' }),
					'清空集合'
				]),
				E('button', {
					'class': 'btn cbi-button cbi-button-apply',
					'click': ui.createHandlerFn(this, function() {
						const flushCb = container.querySelector('#nd-flush-set');
						const doFlush = (flushCb && flushCb.checked) ? 1 : 0;
						return callRestart(doFlush).then(function() {
							if (flushCb) flushCb.checked = false;
							ui.addNotification(null, E('p', doFlush ? '正在清空 nftset 集合并重启流量分流服务…' : '正在重启流量分流服务…'), 'info');
							[1500, 4000, 7000].forEach(function(delay) {
								window.setTimeout(function() {
									if (!document.body.contains(container)) return;
									callStatus().then(function(res) {
										const oldGrid = container.querySelector('#nd-kpi-grid');
										if (oldGrid && oldGrid.parentNode) oldGrid.parentNode.replaceChild(renderKpis(res), oldGrid);
									}).catch(function() {});
								}, delay);
							});
						}).catch(function(err) {
							ui.addNotification(null, E('p', '重启失败：' + (err && err.message ? err.message : String(err))), 'error');
						});
					})
				}, '重启'),
				E('button', {
					'class': 'btn cbi-button cbi-button-reset',
					'click': ui.createHandlerFn(this, function() {
						return callStop().then(function() {
							ui.addNotification(null, E('p', '正在停止流量分流服务…'), 'info');
							[1500, 4000].forEach(function(delay) {
								window.setTimeout(function() {
									if (!document.body.contains(container)) return;
									callStatus().then(function(res) {
										const oldGrid = container.querySelector('#nd-kpi-grid');
										if (oldGrid && oldGrid.parentNode) oldGrid.parentNode.replaceChild(renderKpis(res), oldGrid);
									}).catch(function() {});
								}, delay);
							});
						}).catch(function(err) {
							ui.addNotification(null, E('p', '停止失败：' + (err && err.message ? err.message : String(err))), 'error');
						});
					})
				}, '停止')
			])
		]);

		const probePanel = E('div', { 'class': 'nd-probe-panel' }, [
			E('div', { 'class': 'nd-probe-header' }, [
				E('h3', { 'class': 'nd-probe-title', 'title': '浏览器 no-cors 探测仅反映网络可达性与往返延迟（RTT），受跨源限制无法读取 HTTP 状态码' }, '连通性检测'),
				E('div', { 'class': 'nd-probe-controls' }, [
					probeBtn
				])
			]),
			gridEl
		]);

		const container = E('div', { 'class': 'cbi-map nd-page nd-view' }, [
			hero,
			renderKpis(statusData || {}),
			probePanel
		]);

		const statusPollFn = function() {
			if (!document.body.contains(container)) {
				if (poll.remove) poll.remove(statusPollFn);
				return;
			}
			return callStatus().then(function(res) {
				const oldGrid = container.querySelector('#nd-kpi-grid');
				if (oldGrid && oldGrid.parentNode) {
					oldGrid.parentNode.replaceChild(renderKpis(res), oldGrid);
				}
			}).catch(function() {});
		};
		poll.add(statusPollFn, 5);

		// Run initial check 1000ms after page renders
		window.setTimeout(runProbe, 1000);

		return container;
	}
});
