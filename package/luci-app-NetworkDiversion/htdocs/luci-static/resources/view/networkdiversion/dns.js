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
		if ((uci.sections('networkdiversion', 'global_xray') || []).length === 0) {
			uci.add('networkdiversion', 'global_xray');
		}

		const m = new form.Map('networkdiversion', 'DNS 设置',
			'统一配置 DNS 劫持与监听、直连/远程上游 DNS、查询策略、远程 DNS 出口、EDNS Client IP、Hosts 与 Xray DNS 缓存（并行查询与域名嗅探在「分流模式」内按模式配置）。');

		const s = m.section(form.NamedSection, '@global[0]', 'global', '基础监听与上游 DNS');
		s.anonymous = true;
		s.addremove = false;

		let o;

		const validateDoh = function(section_id, value) {
			const v = (value || '').trim();
			if (!v) return true;
			const parts = v.split(',');
			const url = parts[0].trim();
			if (!/^https:\/\/\S+/i.test(url))
				return 'DoH 地址必须以 https:// 开头（如需引导 IP 可写成 URL,引导IP）';
			for (let i = 1; i < parts.length; i++) {
				const ip = parts[i];
				if (!ip || !/^[0-9A-Fa-f.:]+$/.test(ip))
					return 'DoH 引导 IP 格式无效（请勿包含空格，多 IP 用英文逗号分隔）';
			}
			return true;
		};

		// --- Tab 1: 基础监听 ---
		o = s.option(form.Flag, 'dns_redirect', 'DNS 劫持');
		o.default = o.enabled;
		o.rmempty = false;
		o.description = '开启后劫持局域网及本机 53 端口查询至副本 dnsmasq；关闭后由下方「DNS 监听端口」对外提供查询。';

		o = s.option(form.Value, 'dns_listen_port', 'DNS 监听端口');
		o.datatype = 'port';
		o.placeholder = '留空自动分配';
		o.depends('dns_redirect', '0');
		o.description = '仅关闭「DNS 劫持」时生效，Xray DNS 监听 127.0.0.1:<端口>（TCP/UDP）。';

		// --- Tab 2: 上游 DNS ---
		o = s.option(form.ListValue, 'direct_dns_protocol', '直连 DNS 协议');
		o.default = 'udp';
		o.value('auto', '自动');
		o.value('udp', 'UDP');
		o.value('tcp', 'TCP');
		o.value('doh', 'DoH');
		o.description = '选择“自动”时使用系统上游 DNS；选择 UDP / TCP / DoH 后显示下方对应主备输入框。';

		o = s.option(form.ListValue, 'direct_dns_query_strategy', '直连查询策略');
		o.default = 'UseIPv4';
		o.value('UseIP', 'UseIP（同时查询 IPv4/IPv6）');
		o.value('UseIPv4', 'UseIPv4（仅 IPv4）');
		o.value('UseIPv6', 'UseIPv6（仅 IPv6）');
		o.description = '【模式建议】未开启「IPv6 TProxy」或节点不支持 IPv6 时，RealIP / FakeIP / 全局代理均建议选 UseIPv4（避免直连/代理 IPv6 绕过）；双栈环境且已开 IPv6 TProxy 可选 UseIP；全局直连按本地网络需要选择 UseIPv4 或 UseIP。';

		o = s.option(form.Value, 'direct_dns', '直连 DNS（主）');
		o.default = '119.29.29.29';
		o.datatype = 'or(ipaddr,ipaddrport(1))';
		o.depends('direct_dns_protocol', 'udp');
		o.depends('direct_dns_protocol', 'tcp');

		o = s.option(form.Value, 'direct_dns_2', '直连 DNS（备）');
		o.default = '223.5.5.5';
		o.datatype = 'or(ipaddr,ipaddrport(1))';
		o.placeholder = '可选';
		o.depends('direct_dns_protocol', 'udp');
		o.depends('direct_dns_protocol', 'tcp');

		o = s.option(form.Value, 'direct_dns_doh', '直连 DNS DoH（主）');
		o.default = 'https://1.12.12.12/dns-query';
		o.validate = validateDoh;
		o.depends('direct_dns_protocol', 'doh');

		o = s.option(form.Value, 'direct_dns_doh_2', '直连 DNS DoH（备）');
		o.default = 'https://223.5.5.5/dns-query';
		o.placeholder = '可选';
		o.validate = validateDoh;
		o.depends('direct_dns_protocol', 'doh');

		o = s.option(form.ListValue, 'remote_dns_protocol', '远程 DNS 协议');
		o.default = 'doh';
		o.value('tcp', 'TCP');
		o.value('doh', 'DoH');
		o.value('udp', 'UDP');

		o = s.option(form.ListValue, 'remote_dns_query_strategy', '远程查询策略');
		o.default = 'UseIPv4';
		o.value('UseIP', 'UseIP（同时查询 IPv4/IPv6）');
		o.value('UseIPv4', 'UseIPv4（仅 IPv4）');
		o.value('UseIPv6', 'UseIPv6（仅 IPv6）');
		o.description = '【模式建议】RealIP / FakeIP / 全局代理在节点仅支持 IPv4 或未开 IPv6 代理时选 UseIPv4；确认节点支持 IPv6 且已开 IPv6 TProxy 时可选 UseIP；FakeIP 模式下此策略也会同步作用于 FakeDNS。';

		o = s.option(form.Value, 'remote_dns', '远程 DNS（主）');
		o.default = '1.1.1.1';
		o.datatype = 'or(ipaddr,ipaddrport(1))';
		o.depends('remote_dns_protocol', 'tcp');
		o.depends('remote_dns_protocol', 'udp');

		o = s.option(form.Value, 'remote_dns_2', '远程 DNS（备）');
		o.default = '8.8.8.8';
		o.datatype = 'or(ipaddr,ipaddrport(1))';
		o.placeholder = '可选';
		o.depends('remote_dns_protocol', 'tcp');
		o.depends('remote_dns_protocol', 'udp');

		o = s.option(form.Value, 'remote_dns_doh', '远程 DNS DoH（主）');
		o.default = 'https://1.1.1.1/dns-query';
		o.validate = validateDoh;
		o.depends('remote_dns_protocol', 'doh');

		o = s.option(form.Value, 'remote_dns_doh_2', '远程 DNS DoH（备）');
		o.default = 'https://dns.google/dns-query';
		o.placeholder = '可选';
		o.validate = validateDoh;
		o.depends('remote_dns_protocol', 'doh');

		o = s.option(form.Value, 'remote_rewrite_ttl', '远程 DNS 最小 TTL');
		o.datatype = 'range(1, 3600)';
		o.placeholder = '留空默认';
		o.description = '仅在开启「DNS 劫持」（副本 dnsmasq）时生效；有效范围 1–3600 秒（留空或超出范围将被忽略）。';

		o = s.option(form.ListValue, 'remote_dns_detour', '远程 DNS 出口');
		o.default = 'remote';
		o.value('remote', '远程代理（经默认出站节点）');
		o.value('direct', '直连（不走代理）');
		o.description = '【模式建议】RealIP / FakeIP / 全局代理使用境外 DNS（如 1.1.1.1 / 8.8.8.8）时，务必选「远程代理」防污染；仅「全局直连」或使用国内/自建可信 DoH 时可选「直连」。';

		o = s.option(form.Value, 'remote_dns_client_ip', '远程 DNS EDNS Client IP');
		o.datatype = 'ipaddr';
		o.placeholder = '留空默认（可选填国内公网 IP，如 223.5.5.5）';
		o.description = '【模式建议】RealIP 模式下仅用于 !cn 回落与未知域名智能 ECS（留空即可）；FakeIP 模式下作用于远程 DNS（若遇海外 CDN 节点偏远，可留空避免暴露地区）；全局直连无需填写。';

		o = s.option(form.TextValue, 'dns_hosts', '域名覆盖（Hosts）');
		o.rows = 5;
		o.placeholder = '每行格式：域名 IP（例如：dns.google 8.8.8.8）';
		o.description = '为指定域名固定解析 IP（如固定 DoH 域名、内网服务域名或屏蔽特定域名），优先级高于上游 DNS。';

		// --- AdGuard Home 缓存清理 ---
		o = s.option(form.Flag, 'agh_clear_cache', '启动时清理 AdGuard Home 缓存');
		o.default = o.disabled;
		o.rmempty = false;
		o.description = '开启后，NetworkDiversion 启动完成时会调用 AdGuard Home API（POST /control/cache_clear）清空 DNS 缓存，避免旧解析结果残留。';

		o = s.option(form.Value, 'agh_url', 'AdGuard Home Web 地址');
		o.default = 'http://127.0.0.1:3000';
		o.placeholder = 'http://127.0.0.1:3000';
		o.depends('agh_clear_cache', '1');
		o.validate = function(section_id, value) {
			const v = (value || '').trim();
			if (!v) return '请填写 AdGuard Home Web 管理地址';
			if (!/^https?:\/\/\S+/i.test(v))
				return '地址必须以 http:// 或 https:// 开头（例如 http://127.0.0.1:3000）';
			return true;
		};
		o.description = 'AdGuard Home Web 管理界面地址（含端口，不含末尾斜杠）。';

		o = s.option(form.Value, 'agh_username', 'AdGuard Home 用户名');
		o.placeholder = '可选（未开启验证留空）';
		o.depends('agh_clear_cache', '1');
		o.description = '仅在 AdGuard Home 开启 Web 登录验证时填写（HTTP Basic Auth）。';

		o = s.option(form.Value, 'agh_password', 'AdGuard Home 密码');
		o.password = true;
		o.placeholder = '可选（未开启验证留空）';
		o.depends('agh_clear_cache', '1');
		o.description = '仅在 AdGuard Home 开启 Web 登录验证时填写。';

		// Xray DNS 缓存（@global_xray[0]，随「基础监听」标签页显示）
		const sx = m.section(form.NamedSection, '@global_xray[0]', 'global_xray', 'Xray DNS 缓存');
		sx.anonymous = true;
		sx.addremove = false;

		o = sx.option(form.Flag, 'dns_cache', 'Xray DNS 缓存');
		o.default = o.enabled;
		o.rmempty = false;
		o.description = '对应 Xray DNS 的 disableCache（开启时为 false）；关闭后每次查询均直接请求上游 DNS，且会联动禁用下方乐观缓存。';

		o = sx.option(form.Flag, 'dns_serve_stale', 'Xray DNS 乐观缓存');
		o.default = o.enabled;
		o.rmempty = false;
		o.depends('dns_cache', '1');
		o.description = '对应 Xray DNS 的 serveStale；缓存过期但未超出乐观缓存有效期时，立即返回旧记录并在后台异步刷新，可显著降低首包延迟。';

		o = sx.option(form.Value, 'dns_serve_expired_ttl', 'Xray 乐观缓存有效期（秒）');
		o.default = '86400';
		o.datatype = 'uinteger';
		o.placeholder = '0（永不过期）';
		o.depends({ dns_cache: '1', dns_serve_stale: '1' });
		o.description = '对应 Xray DNS 的 serveExpiredTTL，单位为秒；填 0 表示永不过期。';

		ensureNdCss();
		return m.render().then(function(el) {
			const firstSec = el.querySelector('.cbi-section');
			const helpEl = E('details', { 'class': 'nd-help' }, [
				E('summary', {}, 'DNS 设置使用帮助'),
				E('div', { 'class': 'nd-help-body' }, [
					E('ul', {}, [
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>基础监听与上游 DNS</strong>：同页集中配置 DNS 劫持/监听端口、直连与远程主备 DNS（UDP / TCP / DoH）、<code>远程 DNS 最小 TTL</code> 与 <code>域名覆盖（Hosts）</code>；开启直连集合（<code>nftset</code>）加速时，直连 DoH 会自动经 <code>https-dns-proxy</code> → <code>dnsmasq</code> 写入白名单集合。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>Xray DNS 缓存</strong>：默认启用缓存与乐观缓存（<code>86400</code> 秒有效期），过期时先返回旧记录并在后台刷新以降低首包延迟。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>AdGuard Home 缓存清理</strong>：启用后每次启动完成自动调用 <code>POST /control/cache_clear</code>，采用短超时且失败不阻塞启动，结果写入运行日志。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>分流模式独立参数</strong>：本页统一管理查询策略、远程 DNS 出口与 EDNS Client IP；<code>并行 DNS 查询</code> 与 <code>域名嗅探</code> 在「分流模式 → 编辑」弹窗内按模式独立配置。'; return d; })() ])
					])
				])
			]);
			if (firstSec) el.insertBefore(helpEl, firstSec);
			return E('div', { 'class': 'nd-view' }, [ el ]);
		});
	}
});
