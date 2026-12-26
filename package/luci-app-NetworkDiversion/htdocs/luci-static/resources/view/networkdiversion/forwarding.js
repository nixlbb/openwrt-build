'use strict';
'require view';
'require form';
'require uci';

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
		const m = new form.Map('networkdiversion', '转发设置',
			'管理透明代理接口绑定、IPv6 TProxy、ICMP 劫持、转发/不转发端口及本机排除用户。');

		const sf = m.section(form.NamedSection, '@global_forwarding[0]', 'global_forwarding', '转发与接口');
		sf.anonymous = true;
		sf.addremove = false;

		let o;
		o = sf.option(form.Value, 'wan_iface', 'WAN / 出站接口绑定');
		o.default = '';
		o.rmempty = true;
		o.placeholder = '例如 wan、pppoe-wan、eth1';
		o.value('', '自动检测（默认）');
		o.value('wan', 'wan');
		o.value('pppoe-wan', 'pppoe-wan');
		o.description = '将 Xray 代理与直连出站绑定到指定 WAN 接口，并在 nftables 中跳过该接口的入站劫持；单 WAN 留空自动检测。';

		o = sf.option(form.Value, 'lan_iface', 'LAN / 入站接口绑定');
		o.default = '';
		o.rmempty = true;
		o.placeholder = '例如 lan、br-lan、eth0';
		o.value('', '不限制（默认）');
		o.value('lan', 'lan');
		o.value('br-lan', 'br-lan');
		o.description = '仅对来自指定 LAN 接口（及本机 lo）的流量执行 TProxy 透明代理转发与 DNS 劫持；留空表示对所有 LAN 接口生效。';

		o = sf.option(form.Flag, 'ipv6_tproxy', 'IPv6 TProxy');
		o.default = o.disabled;
		o.rmempty = false;
		o.description = '开启后对 IPv6 流量启用 TProxy 透明代理（需节点及网络支持 IPv6；若出现分流绕过或直连异常请保持关闭）。';

		o = sf.option(form.Flag, 'accept_icmp', '劫持 ICMP（PING）');
		o.default = o.disabled;
		o.description = '开启后将 IPv4 ICMP（ping）流量纳入代理处理，通常用于检测代理连通性（一般场景保持关闭）。';

		o = sf.option(form.Flag, 'accept_icmpv6', '劫持 ICMPv6（IPv6 PING）');
		o.default = o.disabled;
		o.depends('ipv6_tproxy', '1');
		o.description = '仅在开启 IPv6 TProxy 时可用；开启后劫持 IPv6 ICMP 探测流量。';

		o = sf.option(form.Flag, 'block_webrtc', '屏蔽 WebRTC（防真实 IP 泄漏）');
		o.default = o.disabled;
		o.rmempty = false;
		o.description = '开启后在 nftables 层丢弃局域网发往公网的 STUN/TURN 探测流量（TCP/UDP 3478、5349、19302-19309，覆盖 IPv4/IPv6），防止浏览器 WebRTC 泄露真实 IP；可能影响 P2P 语音/视频通话。';

		const isValidPortSpec = function(raw) {
			const s = String(raw || '').trim();
			if (!s) return true;
			return s.split(',').every(function(part) {
				const p = part.trim();
				if (!p) return false;
				const m = p.match(/^(\d+)(?::(\d+))?$/);
				if (!m) return false;
				const a = parseInt(m[1], 10);
				const b = m[2] !== undefined ? parseInt(m[2], 10) : a;
				return a >= 1 && a <= 65535 && b >= 1 && b <= 65535 && a <= b;
			});
		};

		o = sf.option(form.Value, 'tcp_no_redir_ports', 'TCP 不转发端口');
		o.default = 'disable';
		o.validate = function(sid, v) { return (!v || v === 'disable' || v === 'none' || isValidPortSpec(v)) ? true : '请输入有效端口/范围（1–65535，如 80,443 或 1:65535）或 disable / none'; };
		o.value('disable', '不跳过');
		o.value('1:65535', '全部跳过');

		o = sf.option(form.Value, 'udp_no_redir_ports', 'UDP 不转发端口');
		o.default = 'disable';
		o.validate = function(sid, v) { return (!v || v === 'disable' || v === 'none' || isValidPortSpec(v)) ? true : '请输入有效端口/范围（1–65535，如 443 或 1:65535）或 disable / none'; };
		o.value('disable', '不跳过');
		o.value('1:65535', '全部跳过');

		o = sf.option(form.Value, 'tcp_redir_ports', 'TCP 转发端口');
		o.default = '1:65535';
		o.validate = function(sid, v) { return (!v || isValidPortSpec(v)) ? true : '请输入有效端口/范围（1–65535，如 1:65535 或 80,443）'; };

		o = sf.option(form.Value, 'udp_redir_ports', 'UDP 转发端口');
		o.default = '1:65535';
		o.validate = function(sid, v) { return (!v || isValidPortSpec(v)) ? true : '请输入有效端口/范围（1–65535，如 1:65535 或 53,443）'; };

		o = sf.option(form.DynamicList, 'direct_users', '直连系统用户（本机代理排除）');
		o.placeholder = '例如 nobody';
		o.validate = function(sid, v) {
			const s = String(v || '').trim();
			return (!s || /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(s)) ? true : '请输入有效的系统用户名（字母、数字、_、.、-）';
		};

		o = sf.option(form.DynamicList, 'direct_groups', '直连系统用户组（本机代理排除）');
		o.placeholder = '例如 nogroup';
		o.validate = function(sid, v) {
			const s = String(v || '').trim();
			return (!s || /^[A-Za-z_][A-Za-z0-9_.-]*$/.test(s)) ? true : '请输入有效的系统用户组名（字母、数字、_、.、-）';
		};

		const sg = m.section(form.NamedSection, '@global[0]', 'global', '直连连通性探测（故障切换用）');
		sg.anonymous = true;
		sg.addremove = false;

		o = sg.option(form.Value, 'direct_probe_url', '直连探测 URL');
		o.default = 'https://www.baidu.com';
		o.placeholder = 'https://www.baidu.com';
		o.rmempty = true;
		o.validate = function(sid, v) {
			const s = String(v || '').trim();
			return (!s || /^https?:\/\/\S+$/i.test(s)) ? true : '直连探测 URL 必须以 http:// 或 https:// 开头';
		};
		o.description = '用于独立 Socks5 自动切换判断本机直连网络是否正常的 HTTP/HTTPS 地址（留空使用默认 https://www.baidu.com）。';

		o = sg.option(form.Value, 'direct_probe_ip', '直连探测 Ping IP');
		o.default = '223.5.5.5';
		o.placeholder = '223.5.5.5';
		o.rmempty = true;
		o.datatype = 'ipaddr';
		o.description = '当直连探测 URL 超时时用于 Ping 兜底的 IP（留空则跳过 Ping 检测）。';

		ensureNdCss();
		return m.render().then(function(el) {
			const firstSec = el.querySelector('.cbi-section');
			const helpEl = E('details', { 'class': 'nd-help' }, [
				E('summary', {}, '转发设置使用帮助'),
				E('div', { 'class': 'nd-help-body' }, [
					E('ul', {}, [
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>接口绑定</strong>：单 WAN 环境保持留空自动检测；多拨/多 WAN 环境可手动指定 <code>wan_iface</code> 与 <code>lan_iface</code>。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>IPv6 与端口</strong>：若节点不支持 IPv6 或出现分流绕过，请关闭 <code>IPv6 TProxy</code>；常规场景保持转发端口为 <code>1:65535</code>。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>WebRTC 屏蔽</strong>：开启后拦截局域网出站 STUN/TURN 端口（<code>3478</code>、<code>5349</code>、<code>19302-19309</code>），防止双栈真实 IP 泄漏，不影响内网与路由器本机流量。'; return d; })() ])
					])
				])
			]);
			if (firstSec) el.insertBefore(helpEl, firstSec);
			return E('div', { 'class': 'nd-view' }, [ el ]);
		});
	}
});
