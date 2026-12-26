'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require ui';

const callTestRoute = rpc.declare({
	object: 'luci.networkdiversion',
	method: 'test_route',
	params: ['target', 'skip_dns'],
	expect: {}
});

function ensureNdCss() {
	if (!document.getElementById('nd-style-css')) {
		document.head.appendChild(E('link', {
			id: 'nd-style-css',
			rel: 'stylesheet',
			href: L.resource('view/networkdiversion/style.css')
		}));
	}
}

return view.extend({
	load: function() {
		return uci.load('networkdiversion');
	},

	render: function() {
		const m = new form.Map('networkdiversion', '分流规则',
			'管理 Xray 分流规则，新增规则后可在「分流模式」页面指定对应出站。');

		const s = m.section(form.GridSection, 'shunt_rules', '分流规则列表');
		s.addremove = true;
		s.anonymous = true;
		s.sortable = false;
		s.nodescriptions = true;
		s.modaltitle = '编辑分流规则';

		let o;

		o = s.option(form.Value, 'remarks', '别名');
		o.rmempty = false;
		o.placeholder = '例如：MyDirect、AI_Proxy';
		o.description = '规则显示名称（必填），用于在「分流模式 → 规则出口」中识别并绑定节点。';

		o = s.option(form.ListValue, 'network', '网络');
		o.default = 'tcp,udp';
		o.value('tcp,udp', 'TCP & UDP');
		o.value('tcp', 'TCP');
		o.value('udp', 'UDP');
		o.description = '匹配流量协议类型；常规网页/应用选 TCP & UDP，仅代理游戏/语音可单选 UDP。';

		o = s.option(form.Value, 'group', '分组');
		o.placeholder = '例如：Direct、Proxy（可选）';
		o.description = '可选分组标签；若分流模式设置了「分流规则分组筛选」，仅加载对应分组的规则。';

		o = s.option(form.TextValue, 'domain_list', '域名列表');
		o.rows = 6;
		o.modalonly = true;
		o.placeholder = '每行一条，示例：\ndomain:example.com\nfull:api.example.com\nkeyword:openai\ngeosite:cn\n# 支持井号注释';
		o.description = '支持 domain:（含子域）、full:（精确）、keyword:（关键字）、regexp:（正则）、geosite:（规则集）；不加前缀按子域名/Xray 默认规则处理。';

		o = s.option(form.TextValue, 'ip_list', 'IP 列表');
		o.rows = 6;
		o.modalonly = true;
		o.placeholder = '每行一条，示例：\n192.168.0.0/16\n1.1.1.1\ngeoip:cn\n# 支持井号注释';
		o.description = '支持单个 IP、IPv4/IPv6 CIDR 网段及 geoip: 规则集（如 geoip:cn、geoip:private）。';

		ensureNdCss();
		return m.render().then(function(el) {
			const firstSec = el.querySelector('.cbi-section');

			const targetInput = E('input', {
				'type': 'text',
				'class': 'cbi-input-text',
				'placeholder': '输入域名或 IP，例如 www.google.com、www.baidu.com 或 8.8.8.8',
				'style': 'min-width:280px;flex:1 1 320px;'
			});
			const skipDnsCb = E('input', { 'type': 'checkbox', 'style': 'margin:0 4px 0 0;cursor:pointer;' });
			const skipDnsLabel = E('label', {
				'style': 'display:inline-flex;align-items:center;font-size:0.86rem;cursor:pointer;white-space:nowrap;',
				'title': '勾选后仅匹配域名规则，不调用 resolveip 解析 IP（可避免 DNS 超时等待）'
			}, [ skipDnsCb, '跳过 DNS 解析' ]);
			const resultBox = E('div', {
				'style': 'margin-top:8px;font-size:0.9rem;color:inherit;'
			}, '');
			const testBtn = E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-apply',
				'click': function() {
					const val = (targetInput.value || '').trim();
					if (!val) {
						ui.addNotification(null, E('p', '请输入要测试的域名或 IP 地址。'), 'warning');
						return;
					}
					const skipDns = !!skipDnsCb.checked;
					testBtn.disabled = true;
					resultBox.textContent = skipDns ? '正在匹配当前分流模式与规则…' : '正在解析域名并匹配当前分流模式与规则…';
					callTestRoute(val, skipDns).then(function(res) {
						testBtn.disabled = false;
						if (!res || res.code !== 0) {
							resultBox.style.color = '#dc2626';
							resultBox.textContent = '测试失败：' + ((res && res.error) ? res.error : '未知错误');
							return;
						}
						resultBox.style.color = (res.action === 'direct') ? '#16a34a' : (res.action === 'block' ? '#dc2626' : '#2563eb');
						const actMap = { direct: '直连（direct）', proxy: '代理（default/node）', block: '阻断（block）' };
						const geoTags = Array.isArray(res.geo_tags) ? res.geo_tags : [];
						const geoText = geoTags.length > 0
							? (' ｜ Geo 标签：' + geoTags.slice(0, 8).join(', ') + (geoTags.length > 8 ? (' (+' + (geoTags.length - 8) + ')') : ''))
							: '';
						resultBox.textContent = '目标：' + (res.target || val)
							+ '（' + (res.target_type === 'ip' ? 'IP' : '域名') + '） → '
							+ (actMap[res.action] || res.action || '未知')
							+ ' ｜ 命中规则：' + (res.rule || '默认出站')
							+ (res.match ? (' ｜ 匹配项：' + res.match) : '')
							+ (res.resolved_ip ? (' ｜ 解析 IP：' + res.resolved_ip) : '')
							+ (res.mode_remark ? (' ｜ 当前模式：' + res.mode_remark) : '')
							+ geoText
							+ ((Array.isArray(res.caveats) && res.caveats.length > 0) ? (' ｜ 提示：' + res.caveats.join('；')) : '');
					}).catch(function(err) {
						testBtn.disabled = false;
						resultBox.style.color = '#dc2626';
						resultBox.textContent = '测试异常：' + (err && err.message ? err.message : String(err));
					});
				}
			}, '测试分流');
			targetInput.addEventListener('keydown', function(ev) {
				if (ev.key === 'Enter') { ev.preventDefault(); testBtn.click(); }
			});

			const testSec = E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, '测试域名 / IP 分流'),
				E('div', { 'class': 'cbi-value' }, [
					E('label', { 'class': 'cbi-value-title' }, '测试目标'),
					E('div', { 'class': 'cbi-value-field', 'style': 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;' }, [
						targetInput,
						skipDnsLabel,
						testBtn
					])
				]),
				E('div', { 'style': 'padding:0 12px 10px;' }, [ resultBox ])
			]);

			const helpEl = E('details', { 'class': 'nd-help' }, [
				E('summary', {}, '分流规则使用帮助'),
				E('div', { 'class': 'nd-help-body' }, [
					E('ul', {}, [
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>添加规则步骤</strong>：① 点击下方「添加」创建规则 → ② 填写「别名」、选择「网络」与可选「分组」→ ③ 在「域名列表」和/或「IP 列表」填入匹配项 → ④ 保存后务必前往「分流模式 → 编辑 → 规则出口」指定出站节点（选「不指定（跳过）」则不会生效）。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>域名语法（每行一条）</strong>：<code>domain:example.com</code>（含子域名）、<code>full:api.example.com</code>（精确匹配）、<code>keyword:bing</code>（包含关键字）、<code>regexp:^.*\\.cn$</code>（正则）、<code>geosite:cn</code>（内置规则集）；支持 <code>#</code> 注释行。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>IP 语法（每行一条）</strong>：支持单 IP（如 <code>8.8.8.8</code>）、IPv4/IPv6 CIDR（如 <code>10.0.0.0/8</code>、<code>2001:db8::/32</code>）及 <code>geoip:</code> 标签（如 <code>geoip:cn</code>、<code>geoip:private</code>）；支持 <code>#</code> 注释行。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>优先级与分组</strong>：规则按列表顺序<strong>自上而下</strong>匹配，命中即停止（建议把「阻断 / 专用规则」放前面，大范围规则放后面）。若分流模式填写了 <code>shunt_group</code>，仅匹配该分组的规则会被加载；留空表示加载全部规则。'; return d; })() ])
					])
				])
			]);
			if (firstSec) {
				el.insertBefore(helpEl, firstSec);
				el.insertBefore(testSec, firstSec);
			}
			return E('div', { 'class': 'nd-view' }, [ el ]);
		});
	}
});
