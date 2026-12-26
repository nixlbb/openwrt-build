'use strict';
'require view';
'require form';
'require uci';
'require ui';

function ensureNdCss() {
	if (!document.getElementById('nd-style-css')) {
		document.head.appendChild(E('link', {
			id: 'nd-style-css',
			rel: 'stylesheet',
			href: L.resource('view/networkdiversion/style.css')
		}));
	}
}

const PRESET_SHUNT_NODES = {
	rulenode: {
		remarks: 'RealIP 精准分流（默认）',
		type: 'Xray',
		protocol: '_shunt',
		Private: '_direct',
		DirectFront: '_direct',
		Google: '_default',
		ProxyFront: '_default',
		AI: '_default',
		Streaming: '_default',
		Social: '_default',
		ProxyDev: '_default',
		Pay: '_default',
		DirectGame: '_direct',
		ProxyGame: '_default',
		DirectTech: '_direct',
		CN: '_direct',
		default_node: '',
		domainStrategy: 'IPIfNonMatch',
		domain_strategy: 'UseIPv4',
		domainMatcher: 'hybrid',
		write_ipset_direct: '1',
		enable_geoview_ip: '1',
		dns_parallel_query: '1',
		sniffing: '1',
		sniffing_override_dest: '0'
	},
	rulenode_fakeip: {
		remarks: 'FakeIP 极速分流',
		type: 'Xray',
		protocol: '_shunt',
		Private: '_direct',
		DirectFront: '_direct',
		Google: '_default',
		ProxyFront: '_default',
		AI: '_default',
		Streaming: '_default',
		Social: '_default',
		ProxyDev: '_default',
		Pay: '_default',
		DirectGame: '_direct',
		ProxyGame: '_default',
		DirectTech: '_direct',
		CN: '_direct',
		default_node: '',
		domainStrategy: 'IPIfNonMatch',
		domain_strategy: 'UseIPv4',
		domainMatcher: 'hybrid',
		write_ipset_direct: '1',
		enable_geoview_ip: '1',
		dns_parallel_query: '1',
		sniffing: '1',
		sniffing_override_dest: '1'
	},
	rulenode_proxy_all: {
		remarks: '全局代理',
		type: 'Xray',
		protocol: '_shunt',
		Private: '_direct',
		default_node: '',
		domainStrategy: 'AsIs',
		domain_strategy: 'UseIPv4',
		domainMatcher: 'hybrid',
		write_ipset_direct: '0',
		enable_geoview_ip: '0',
		dns_parallel_query: '0',
		sniffing: '1',
		sniffing_override_dest: '0'
	},
	rulenode_direct_all: {
		remarks: '全局直连',
		type: 'Xray',
		protocol: '_shunt',
		Private: '_direct',
		default_node: '_direct',
		domainStrategy: 'AsIs',
		domain_strategy: 'UseIPv4',
		domainMatcher: 'hybrid',
		write_ipset_direct: '0',
		enable_geoview_ip: '0',
		dns_parallel_query: '0',
		sniffing: '0',
		sniffing_override_dest: '0'
	}
};

function isPresetShuntNode(sid) {
	return Object.prototype.hasOwnProperty.call(PRESET_SHUNT_NODES, sid);
}

function showRestorePresetShuntModal() {
	ui.showModal('恢复预设分流模式', [
		E('p', {}, '将把以下 4 个受保护的预设分流模式恢复为默认配置（不会删除你的普通节点或自定义分流模式）：'),
		E('ul', { 'style': 'margin: 8px 0 12px 18px;' }, [
			E('li', {}, 'RealIP 精准分流（默认）'),
			E('li', {}, 'FakeIP 极速分流'),
			E('li', {}, '全局代理'),
			E('li', {}, '全局直连')
		]),
		E('div', { 'class': 'right' }, [
			E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-neutral',
				'click': ui.hideModal
			}, '取消'),
			' ',
			E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-apply',
				'click': function() {
					ui.hideModal();
					Object.keys(PRESET_SHUNT_NODES).forEach(function(id) {
						const preset = PRESET_SHUNT_NODES[id];
						const existing = uci.get('networkdiversion', id);
						const preservedDefault = (existing && existing.default_node) ? existing.default_node : '';
						if (!existing) {
							uci.add('networkdiversion', 'nodes', id);
						} else {
							Object.keys(existing).forEach(function(k) {
								if (k.charAt(0) !== '.') uci.unset('networkdiversion', id, k);
							});
						}
						Object.keys(preset).forEach(function(k) {
							uci.set('networkdiversion', id, k, preset[k]);
						});
						if (!preset.default_node && preservedDefault && uci.get('networkdiversion', preservedDefault)) {
							uci.set('networkdiversion', id, 'default_node', preservedDefault);
						}
					});
					uci.save().then(function() {
						return uci.apply().catch(function(e) {
							const msg = (e && e.message) ? String(e.message) : String(e || '');
							if (/^.*\bcode 5\b.*$/i.test(msg) && /no data/i.test(msg)) {
								console.warn('[NetworkDiversion] uci.apply returned empty response (code 5):', msg);
								return;
							}
							throw e;
						});
					}).then(function() {
						ui.addNotification(null, E('p', '已恢复 4 个预设分流模式，正在刷新…'), 'info');
						setTimeout(function() { window.location.reload(); }, 700);
					}).catch(function(err) {
						ui.addNotification(null, E('p', '恢复预设分流模式失败：' + (err && err.message ? err.message : String(err))), 'error');
					});
				}
			}, '确认恢复')
		])
	]);
}

function activateMode(sid, label) {
	uci.set('networkdiversion', '@global[0]', 'node', sid);
	if (sid === 'rulenode' || sid === 'rulenode_proxy_all' || sid === 'rulenode_direct_all') {
		uci.set('networkdiversion', '@global[0]', 'dns_routing_mode', 'realip');
	} else if (sid === 'rulenode_fakeip') {
		uci.set('networkdiversion', '@global[0]', 'dns_routing_mode', 'fakeip');
	}
	return uci.save().then(function() {
		return uci.apply().catch(function(e) {
			const msg = (e && e.message) ? String(e.message) : String(e || '');
			if (/^.*\bcode 5\b.*$/i.test(msg) && /no data/i.test(msg)) {
				console.warn('[NetworkDiversion] uci.apply returned empty response (code 5):', msg);
				return;
			}
			throw e;
		});
	}).then(function() {
		ui.addNotification(null, E('p', '已切换当前分流模式为「' + label + '」，正在刷新…'), 'info');
		setTimeout(function() { window.location.reload(); }, 600);
	}).catch(function(err) {
		ui.addNotification(null, E('p', '切换分流模式失败：' + (err && err.message ? err.message : String(err))), 'error');
	});
}

return view.extend({
	load: function() {
		return uci.load('networkdiversion');
	},

	render: function() {
		const nodes = uci.sections('networkdiversion', 'nodes') || [];
		const proxyNodes = nodes.filter(function(n) {
			return n && n.protocol !== '_shunt' && n.protocol !== '_iface';
		});
		const shuntRules = uci.sections('networkdiversion', 'shunt_rules') || [];
		const currentActive = uci.get('networkdiversion', '@global[0]', 'node') || '';

		const nodeNameMap = {};
		proxyNodes.forEach(function(n) {
			nodeNameMap[n['.name']] = n.remarks || n['.name'];
		});

		const m = new form.Map('networkdiversion', '分流模式',
			'集中管理 RealIP 精准分流、FakeIP 极速分流、全局代理、全局直连、域名嗅探与自动切换。');

		// 1. 分流模式列表
		const s = m.section(form.GridSection, 'nodes', '分流模式列表');
		s.addremove = true;
		s.anonymous = true;
		s.sortable = false;
		s.modaltitle = '配置分流模式参数';
		s.nodescriptions = true;

		s.filter = function(section_id) {
			return uci.get('networkdiversion', section_id, 'protocol') === '_shunt';
		};

		const origHandleAdd = form.GridSection.prototype.handleAdd;
		s.handleAdd = function(ev, name) {
			const existingNames = {};
			(uci.sections('networkdiversion', 'nodes') || []).forEach(function(n) {
				if (n && n['.name']) existingNames[n['.name']] = true;
			});
			return origHandleAdd.call(this, ev, name).then(function(res) {
				const added = (uci.sections('networkdiversion', 'nodes') || []).filter(function(n) {
					return n && n['.name'] && !existingNames[n['.name']];
				});
				added.forEach(function(n) {
					uci.set('networkdiversion', n['.name'], 'type', 'Xray');
					uci.set('networkdiversion', n['.name'], 'protocol', '_shunt');
					uci.set('networkdiversion', n['.name'], 'domainStrategy', 'IPIfNonMatch');
					uci.set('networkdiversion', n['.name'], 'domain_strategy', 'UseIPv4');
					uci.set('networkdiversion', n['.name'], 'domainMatcher', 'hybrid');
					uci.set('networkdiversion', n['.name'], 'write_ipset_direct', '1');
					uci.set('networkdiversion', n['.name'], 'enable_geoview_ip', '1');
				});
				return res;
			});
		};

		const origHandleRemove = form.GridSection.prototype.handleRemove;
		s.handleRemove = function(section_id, ev) {
			if (isPresetShuntNode(section_id)) {
				ui.addNotification(null, E('p', '预设分流模式受保护不可删除；如需还原请点击「恢复预设分流模式」。'), 'warning');
				return Promise.resolve();
			}
			return origHandleRemove.call(this, section_id, ev);
		};

		const origRenderRowActions = form.GridSection.prototype.renderRowActions;
		s.renderRowActions = function(section_id, tooltip) {
			const cell = origRenderRowActions.call(this, section_id, tooltip);
			if (isPresetShuntNode(section_id) && cell && cell.querySelectorAll) {
				const rmBtn = cell.querySelector('.cbi-button-remove');
				if (rmBtn) {
					rmBtn.disabled = true;
					rmBtn.title = '预设分流模式受保护，不可删除';
					rmBtn.style.opacity = '0.4';
					rmBtn.style.cursor = 'not-allowed';
				}
			}
			return cell;
		};

		s.tab('basic', '基本与策略');
		s.tab('sniff', '域名嗅探');
		s.tab('rules', '规则出口');

		let o;

		// --- Table + Modal Tab 1: 基本与策略 (no modalonly = false so LuCI shows in BOTH table & modal) ---
		o = s.taboption('basic', form.Value, 'remarks', '模式名称');
		o.rmempty = false;

		o = s.option(form.DummyValue, '_status', '当前状态');
		o.modalonly = false;
		o.cfgvalue = function() { return ' '; };
		o.textvalue = function(section_id) {
			const isActive = currentActive === section_id;
			const label = uci.get('networkdiversion', section_id, 'remarks') || section_id;
			if (isActive) {
				return E('span', {
					'style': 'display:inline-block;padding:2px 10px;border-radius:999px;font-size:0.8rem;font-weight:600;color:#16a34a;border:1px solid rgba(22,163,74,0.45);background:rgba(34,197,94,0.1);'
				}, '当前使用');
			}
			return E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-neutral',
				'style': 'padding:2px 10px;font-size:0.8rem;',
				'click': function(ev) {
					ev.stopPropagation();
					activateMode(section_id, label);
				}
			}, '启用此模式');
		};

		o = s.taboption('basic', form.ListValue, 'default_node', '默认出站节点（必填）');
		o.value('', '请选择真实代理节点');
		o.value('_direct', '直连（direct）');
		proxyNodes.forEach(function(n) {
			o.value(n['.name'], n.remarks || n['.name']);
		});
		o.textvalue = function(section_id) {
			const val = uci.get('networkdiversion', section_id, 'default_node') || '';
			if (!val) {
				return E('span', { 'style': 'color:#dc2626;font-weight:500;' }, '未设置（请编辑）');
			}
			if (val === '_direct') return '直连（direct）';
			return nodeNameMap[val] || val;
		};
		o.description = '所有未命中直连/阻断规则的默认代理流量均从此节点出站。';

		o = s.taboption('basic', form.ListValue, '_dns_mode', 'DNS 分流模式');
		o.modalonly = true;
		o.value('realip', 'RealIP 精准分流');
		o.value('fakeip', 'FakeIP 极速分流');
		o.description = 'RealIP 预设固定为 realip，FakeIP 预设固定为 fakeip；全局或自定义分流模式可在此选择（设为当前模式时写入全局）。';
		o.cfgvalue = function(section_id) {
			if (section_id === 'rulenode' || section_id === 'rulenode_proxy_all' || section_id === 'rulenode_direct_all') return 'realip';
			if (section_id === 'rulenode_fakeip') return 'fakeip';
			const cur = uci.get('networkdiversion', '@global[0]', 'dns_routing_mode') || 'realip';
			return cur === 'fakeip' ? 'fakeip' : 'realip';
		};
		o.write = function(section_id, value) {
			if (section_id === 'rulenode' || section_id === 'rulenode_proxy_all' || section_id === 'rulenode_direct_all') {
				if (uci.get('networkdiversion', '@global[0]', 'node') === section_id) {
					uci.set('networkdiversion', '@global[0]', 'dns_routing_mode', 'realip');
				}
				return;
			}
			if (section_id === 'rulenode_fakeip') {
				if (uci.get('networkdiversion', '@global[0]', 'node') === 'rulenode_fakeip') {
					uci.set('networkdiversion', '@global[0]', 'dns_routing_mode', 'fakeip');
				}
				return;
			}
			if (uci.get('networkdiversion', '@global[0]', 'node') === section_id) {
				uci.set('networkdiversion', '@global[0]', 'dns_routing_mode', value === 'fakeip' ? 'fakeip' : 'realip');
			}
		};
		o.remove = function() {};

		o = s.taboption('basic', form.ListValue, 'domainStrategy', '域名分流策略');
		o.default = 'IPIfNonMatch';
		o.value('AsIs', 'AsIs');
		o.value('IPIfNonMatch', 'IPIfNonMatch');
		o.value('IPOnDemand', 'IPOnDemand');

		o = s.taboption('basic', form.ListValue, 'domain_strategy', '节点出站域名策略');
		o.modalonly = true;
		o.default = 'UseIPv4';
		o.value('UseIP', 'UseIP');
		o.value('UseIPv4', 'UseIPv4');
		o.value('UseIPv6', 'UseIPv6');




		o = s.taboption('basic', form.Flag, 'dns_parallel_query', '并行 DNS 查询（finalQuery）');
		o.modalonly = true;
		o.default = o.enabled;
		o.rmempty = false;
		o.description = '开启 Xray enableParallelQuery 与 finalQuery，降低多段 expectIPs 回落延迟。';


		o = s.taboption('basic', form.ListValue, 'domainMatcher', '域名匹配算法');
		o.modalonly = true;
		o.default = 'hybrid';
		o.value('hybrid', 'hybrid（推荐）');
		o.value('linear', 'linear');

		o = s.taboption('basic', form.Flag, 'write_ipset_direct', '写入直连集合（nftset）');
		o.modalonly = true;
		o.default = o.enabled;
		o.rmempty = false;

		o = s.taboption('basic', form.Flag, 'enable_geoview_ip', '启用 Geoview 提取 IP');
		o.modalonly = true;
		o.default = o.enabled;
		o.rmempty = false;

		o = s.taboption('basic', form.Value, 'shunt_group', '分流规则分组筛选');
		o.modalonly = true;
		o.placeholder = '留空默认全部（如 Direct,Proxy）';
		o.description = '仅加载「分流规则」页面中属于指定分组的规则；留空表示加载全部规则。';

		// --- Modal Tab: 域名嗅探 ---
		o = s.taboption('sniff', form.Flag, 'sniffing', '启用域名嗅探（Sniffing）');
		o.modalonly = true;
		o.default = o.enabled;
		o.rmempty = false;
		o.description = '开启后 Xray 从 TLS SNI / HTTP Host / QUIC 中还原域名用于分流匹配（分流模式强依赖此功能；按当前模式独立生效）。';

		o = s.taboption('sniff', form.Flag, 'sniffing_override_dest', '嗅探覆盖目标地址');
		o.modalonly = true;
		o.default = o.disabled;
		o.rmempty = false;
		o.depends('sniffing', '1');
		o.description = '开启后将连接目标地址替换为嗅探到的域名；关闭时仅用于路由分流（routeOnly）。';

		o = s.taboption('sniff', form.TextValue, 'domains_excluded', '嗅探排除列表（domainsExcluded）');
		o.modalonly = true;
		o.rows = 6;
		o.depends('sniffing', '1');
		o.placeholder = '每行一个域名（留空沿用全局/内置 /usr/share/networkdiversion/domains_excluded）';
		o.description = '匹配列表中的域名将跳过嗅探，支持 # 注释；留空默认沿用内置列表。';

		o = s.taboption('basic', form.HiddenValue, 'type');
		o.modalonly = true;
		o.default = 'Xray';
		o.cfgvalue = function(sid) { return uci.get('networkdiversion', sid, 'type') || 'Xray'; };

		o = s.taboption('basic', form.HiddenValue, 'protocol');
		o.modalonly = true;
		o.default = '_shunt';
		o.cfgvalue = function(sid) { return uci.get('networkdiversion', sid, 'protocol') || '_shunt'; };

		// --- Modal Tab 2: 规则出口 ---
		shuntRules.forEach(function(r) {
			const rname = r['.name'];
			if (!rname) return;
			const rlabel = r.remarks || rname;
			const ro = s.taboption('rules', form.ListValue, rname, rlabel + (r.group ? '（' + r.group + '）' : ''));
			ro.modalonly = true;
			ro.value('', '不指定（跳过）');
			ro.value('_direct', '直连（direct）');
			ro.value('_blackhole', '阻断（block）');
			ro.value('_default', '默认节点');
			proxyNodes.forEach(function(n) {
				ro.value(n['.name'], n.remarks || n['.name']);
			});
		});


		// 3. 域名嗅探与自动切换 (@global_xray[0])
		if ((uci.sections('networkdiversion', 'global_xray') || []).length === 0) {
			uci.add('networkdiversion', 'global_xray');
		}
		const sx = m.section(form.NamedSection, '@global_xray[0]', 'global_xray', '延迟探测与自动切换');
		sx.anonymous = true;
		sx.addremove = false;
		sx.tab('balancer', '延迟探测与自动切换');

		const balancerNodeList = proxyNodes.filter(function(n) {
			return n && n.protocol !== '_urltest';
		});

		o = sx.taboption('balancer', form.Flag, 'balancer_enabled', '启用原生延迟探测与故障自动切换');
		o.default = o.disabled;
		o.rmempty = false;
		o.description = '使用 Xray 原生 burstObservatory + balancer 自动探测下方勾选节点，并将默认代理流量切换到最优可用节点。';

		o = sx.taboption('balancer', form.ListValue, 'balancer_strategy', '负载均衡 / 切换策略');
		o.default = 'leastPing';
		o.value('leastPing', 'leastPing（最低延迟优先）');
		o.value('leastLoad', 'leastLoad（最小负载优先）');
		o.value('roundRobin', 'roundRobin（轮询）');
		o.depends('balancer_enabled', '1');

		o = sx.taboption('balancer', form.MultiValue, 'balancer_nodes', '参与探测的节点');
		if (balancerNodeList.length > 0) {
			balancerNodeList.forEach(function(n) {
				o.value(n['.name'], n.remarks || n['.name']);
			});
		} else {
			o.value('', '暂无可用普通节点（请先添加并保存）');
		}
		o.depends('balancer_enabled', '1');
		o.description = '至少勾选 1 个普通代理节点；分流/自定义接口节点不会出现在此列表中。';

		o = sx.taboption('balancer', form.Value, 'balancer_probe_url', '探测 URL');
		o.default = 'https://www.gstatic.com/generate_204';
		o.placeholder = 'https://www.gstatic.com/generate_204';
		o.validate = function(sid, v) {
			const s = (v || '').trim();
			return (!s || /^https?:\/\/\S+/i.test(s)) ? true : '探测 URL 必须以 http:// 或 https:// 开头';
		};
		o.depends('balancer_enabled', '1');

		o = sx.taboption('balancer', form.Value, 'balancer_interval', '探测间隔');
		o.default = '30s';
		o.placeholder = '例如 30s、1m';
		o.validate = function(sid, v) {
			const s = (v || '').trim();
			return (!s || /^[1-9][0-9]*[smh]$/.test(s)) ? true : '请输入正整数加单位 s / m / h（例如 30s、1m）';
		};
		o.depends('balancer_enabled', '1');

		o = sx.taboption('balancer', form.ListValue, 'balancer_fallback', '全部不可用时的回退节点');
		o.value('', '不回退');
		o.value('direct', '直连（direct）');
		balancerNodeList.forEach(function(n) {
			o.value(n['.name'], n.remarks || n['.name']);
		});
		o.depends('balancer_enabled', '1');

		ensureNdCss();
		return m.render().then(function(el) {
			const _secs = Array.prototype.slice.call(el.children).filter(function(n) { return n.classList && n.classList.contains('cbi-section'); });
			const modeSec = _secs[0] || null;

			if (modeSec) {
				const topBar = E('div', { 'class': 'nd-import-bar' }, [
					E('button', {
						'type': 'button',
						'class': 'cbi-button cbi-button-neutral',
						'click': showRestorePresetShuntModal
					}, '恢复预设分流模式'),
					E('span', { 'style': 'font-size:0.84rem;opacity:0.72;' }, '普通节点请在「节点管理」中增删与测速；点击每行「编辑」集中配置该模式的全部参数。')
				]);
				modeSec.insertBefore(topBar, modeSec.querySelector('.table') || modeSec.firstChild);
			}

			const helpEl = E('details', { 'class': 'nd-help' }, [
				E('summary', {}, '分流模式使用帮助'),
				E('div', { 'class': 'nd-help-body' }, [
					E('ul', {}, [
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>四种内置分流模式</strong>：<code>RealIP 精准分流（默认）</code>、<code>FakeIP 极速分流</code>、<code>全局代理</code> 与 <code>全局直连</code>，点击「编辑」即可配置默认出站节点、解析策略及规则出口。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>一键切换</strong>：点击列表中的「启用此模式」会自动切换主节点并同步 <code>dns_routing_mode</code>。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>自定义与策略</strong>：可新增自定义分流模式，并按模式调整域名解析策略（<code>domainStrategy</code>）、匹配器（<code>domainMatcher</code>）与 GeoView 直连 IP 加速。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>按模式独立 vs 全局协同</strong>：点击每个分流模式「编辑」可独立配置 <code>并行 DNS 查询</code> 与 <code>域名嗅探三件套</code>（按模式独立生效）；查询策略、远程 DNS 出口、EDNS Client IP 与 <code>域名覆盖（Hosts）</code> 已统一放在「DNS 设置」；下方全局区块统一管理 <code>延迟探测 / 自动切换</code>（<code>重启清空集合</code> 已移至「状态」页重启按钮左侧）。'; return d; })() ])
					])
				])
			]);
			if (modeSec) el.insertBefore(helpEl, modeSec);

			return E('div', { 'class': 'nd-view' }, [ el ]);
		});
	}
});
