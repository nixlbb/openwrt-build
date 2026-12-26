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
		const nodes = uci.sections('networkdiversion', 'nodes') || [];
		const m = new form.Map('networkdiversion', '访问控制和Socks5',
			'管理设备级访问控制（ACL）以及独立 Socks5 代理监听实例。');

		const validateDoh = function(section_id, value) {
			const v = (value || '').trim();
			if (!v) return true;
			const url = v.split(',')[0].trim();
			if (!/^https:\/\/\S+/i.test(url))
				return 'DoH 地址必须以 https:// 开头（如需引导 IP 可写成 URL,引导IP）';
			return true;
		};

		const isValidPortSpec = function(raw) {
			const str = String(raw || '').trim();
			if (!str) return true;
			return str.split(',').every(function(part) {
				const p = part.trim();
				if (!p) return false;
				const m = p.match(/^(\d+)(?::(\d+))?$/);
				if (!m) return false;
				const a = parseInt(m[1], 10);
				const b = m[2] !== undefined ? parseInt(m[2], 10) : a;
				return a >= 1 && a <= 65535 && b >= 1 && b <= 65535 && a <= b;
			});
		};

		let s, o;

		// 1. 访问控制全局开关 (@global[0])
		const sg = m.section(form.NamedSection, '@global[0]', 'global', '访问控制');
		sg.anonymous = true;
		sg.addremove = false;

		o = sg.option(form.Flag, 'acl_enable', '启用访问控制');
		o.default = o.disabled;
		o.rmempty = false;

		// 2. 访问控制规则 (acl_rule)
		s = m.section(form.GridSection, 'acl_rule', '访问控制规则');
		s.addremove = true;
		s.anonymous = true;
		s.sortable = true;
		s.modaltitle = '编辑访问控制规则';
		s.tab('basic', '基本设置');
		s.tab('dns', '独立 DNS 与日志');

		o = s.taboption('basic', form.Flag, 'enabled', '启用');
		o.default = o.enabled;
		o.rmempty = false;
		o.editable = true;

		o = s.taboption('basic', form.Value, 'remarks', '别名');
		o.rmempty = false;

		o = s.taboption('basic', form.ListValue, 'mode', '代理模式');
		o.default = '1';
		o.value('0', '不代理（直连）');
		o.value('1', '指定节点');
		o.value('2', '使用默认节点');
		o.textvalue = function(section_id) {
			const val = this.cfgvalue(section_id);
			const labels = { '0': '直连', '1': '指定节点', '2': '默认节点' };
			return labels[val] || val || '';
		};

		o = s.taboption('basic', form.Value, 'interface', '指定接口');
		o.modalonly = true;
		o.placeholder = '例如 lan / br-lan';
		o.description = '限定本条规则仅匹配从指定接口（如 lan、br-lan）进入的流量；留空表示匹配所有已接管的 LAN 接口。';

		o = s.taboption('basic', form.DynamicList, 'sources', '来源 IP / MAC',
			'支持 IPv4/IPv6 单地址、CIDR 网段、冒号分隔 MAC（XX:XX:XX:XX:XX:XX）或 ipset:集合名。');
		o.modalonly = true;
		o.placeholder = '192.168.1.10 或 aa:bb:cc:dd:ee:ff';
		o.validate = function(section_id, value) {
			const v = (value || '').trim();
			if (!v) return true;
			if (/^ipset:[A-Za-z0-9_.-]+$/.test(v)) return true;
			if (/^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/.test(v)) return true;
			if (/^([0-9]{1,3}\.){3}[0-9]{1,3}(\/([0-9]|[12][0-9]|3[0-2]))?$/.test(v)) {
				const ipPart = v.split('/')[0].split('.').map(Number);
				if (ipPart.every(function(n) { return n >= 0 && n <= 255; })) return true;
			}
			if (/^\[?(?:(?:[0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,7}:|(?:[0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|(?:[0-9a-fA-F]{1,4}:){1,5}(?::[0-9a-fA-F]{1,4}){1,2}|(?:[0-9a-fA-F]{1,4}:){1,4}(?::[0-9a-fA-F]{1,4}){1,3}|(?:[0-9a-fA-F]{1,4}:){1,3}(?::[0-9a-fA-F]{1,4}){1,4}|(?:[0-9a-fA-F]{1,4}:){1,2}(?::[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:(?:(?::[0-9a-fA-F]{1,4}){1,6})|:(?:(?::[0-9a-fA-F]{1,4}){1,7}|:))\]?(\/([0-9]|[1-9][0-9]|1[01][0-9]|12[0-8]))?$/.test(v)) return true;
			return '格式无效：请填写 IPv4/IPv6 地址、CIDR 网段、冒号分隔 MAC 或 ipset:集合名';
		};

		o = s.taboption('basic', form.ListValue, 'node', '节点');
		o.value('', '无');
		nodes.forEach(function(n) {
			const id = n['.name'];
			o.value(id, n.remarks || id);
		});
		o.depends('mode', '1');

		o = s.taboption('basic', form.Value, 'tcp_no_redir_ports', 'TCP 不转发端口');
		o.default = 'disable';
		o.validate = function(sid, v) { return (!v || v === 'disable' || v === 'none' || isValidPortSpec(v)) ? true : '请输入有效端口/范围（1–65535，如 80,443 或 1:65535）或 disable / none'; };
		o.modalonly = true;
		o.depends('mode', '1');
		o.depends('mode', '2');

		o = s.taboption('basic', form.Value, 'udp_no_redir_ports', 'UDP 不转发端口');
		o.default = 'disable';
		o.validate = function(sid, v) { return (!v || v === 'disable' || v === 'none' || isValidPortSpec(v)) ? true : '请输入有效端口/范围（1–65535，如 443 或 1:65535）或 disable / none'; };
		o.modalonly = true;
		o.depends('mode', '1');
		o.depends('mode', '2');

		o = s.taboption('basic', form.Value, 'tcp_redir_ports', 'TCP 转发端口');
		o.default = '1:65535';
		o.validate = function(sid, v) { return (!v || isValidPortSpec(v)) ? true : '请输入有效端口/范围（1–65535，如 1:65535 或 80,443）'; };
		o.modalonly = true;
		o.depends('mode', '1');
		o.depends('mode', '2');

		o = s.taboption('basic', form.Value, 'udp_redir_ports', 'UDP 转发端口');
		o.default = '1:65535';
		o.validate = function(sid, v) { return (!v || isValidPortSpec(v)) ? true : '请输入有效端口/范围（1–65535，如 1:65535 或 53,443）'; };
		o.modalonly = true;
		o.depends('mode', '1');
		o.depends('mode', '2');

		o = s.taboption('dns', form.Flag, 'log', '启用独立日志');
		o.default = o.disabled;
		o.modalonly = true;
		o.depends('mode', '1');

		o = s.taboption('dns', form.ListValue, 'loglevel', '日志等级');
		o.default = 'warning';
		o.value('debug', 'debug');
		o.value('info', 'info');
		o.value('warning', 'warning');
		o.value('error', 'error');
		o.value('none', 'none');
		o.modalonly = true;
		o.depends({ mode: '1', log: '1' });

		o = s.taboption('dns', form.ListValue, 'remote_dns_protocol', '远程 DNS 协议');
		o.default = 'doh';
		o.value('tcp', 'TCP');
		o.value('doh', 'DoH');
		o.value('udp', 'UDP');
		o.modalonly = true;
		o.depends('mode', '1');

		o = s.taboption('dns', form.Value, 'remote_dns', '远程 DNS');
		o.default = '1.1.1.1';
		o.datatype = 'or(ipaddr,ipaddrport(1))';
		o.modalonly = true;
		o.depends({ mode: '1', remote_dns_protocol: 'tcp' });
		o.depends({ mode: '1', remote_dns_protocol: 'udp' });

		o = s.taboption('dns', form.Value, 'remote_dns_2', '远程 DNS（备）');
		o.datatype = 'or(ipaddr,ipaddrport(1))';
		o.placeholder = '可选，留空继承全局';
		o.modalonly = true;
		o.depends({ mode: '1', remote_dns_protocol: 'tcp' });
		o.depends({ mode: '1', remote_dns_protocol: 'udp' });

		o = s.taboption('dns', form.Value, 'remote_dns_doh', '远程 DNS DoH');
		o.default = 'https://1.1.1.1/dns-query';
		o.validate = validateDoh;
		o.modalonly = true;
		o.depends({ mode: '1', remote_dns_protocol: 'doh' });

		o = s.taboption('dns', form.Value, 'remote_dns_doh_2', '远程 DNS DoH（备）');
		o.placeholder = '可选，留空继承全局';
		o.validate = validateDoh;
		o.modalonly = true;
		o.depends({ mode: '1', remote_dns_protocol: 'doh' });

		o = s.taboption('dns', form.Flag, 'remote_fakedns', '远程 FakeDNS');
		o.default = o.disabled;
		o.modalonly = true;
		o.depends('mode', '1');

		o = s.taboption('dns', form.Value, 'remote_rewrite_ttl', '远程 DNS 最小 TTL',
			'有效范围 1–3600 秒（留空或超出范围将被忽略）。');
		o.datatype = 'range(1, 3600)';
		o.modalonly = true;
		o.depends('mode', '1');

		// 3. 独立 Socks5 全局开关 (@global[0])
		const ssg = m.section(form.NamedSection, '@global[0]', 'global', '独立 Socks5 全局开关');
		ssg.anonymous = true;
		ssg.addremove = false;

		o = ssg.option(form.Flag, 'socks_enabled', '启用独立 Socks5 列表');
		o.default = o.disabled;
		o.rmempty = false;

		// 4. 独立 Socks5 列表 (socks)
		const ss = m.section(form.GridSection, 'socks', '独立 Socks5 列表');
		ss.addremove = true;
		ss.anonymous = true;
		ss.modaltitle = '编辑 Socks5 实例';
		ss.nodescriptions = true;

		o = ss.option(form.Flag, 'enabled', '启用');
		o.default = o.enabled;
		o.rmempty = false;
		o.editable = true;

		o = ss.option(form.Value, 'port', '监听端口');
		o.datatype = 'port';
		o.rmempty = false;

		o = ss.option(form.ListValue, 'node', '节点');
		o.value('', '关闭（不使用）');
		nodes.forEach(function(n) {
			const id = n['.name'];
			o.value(id, n.remarks || id);
		});

		o = ss.option(form.Flag, 'bind_local', '仅监听本地（127.0.0.1）',
			'关闭后将监听 0.0.0.0（无认证，请勿暴露至公网）。');
		o.default = o.enabled;
		o.rmempty = false;
		o.modalonly = true;

		o = ss.option(form.Value, 'http_port', 'HTTP 监听端口',
			'填 0 表示不启用 HTTP 代理监听。');
		o.datatype = 'port';
		o.default = '0';
		o.modalonly = true;

		o = ss.option(form.Flag, 'log', '启用日志');
		o.default = o.enabled;
		o.rmempty = false;
		o.modalonly = true;

		o = ss.option(form.Flag, 'enable_autoswitch', '自动切换');
		o.default = o.disabled;

		o = ss.option(form.MultiValue, 'autoswitch_backup_node', '备用节点',
			'主节点探测失败时按顺序尝试切换至备用节点。');
		nodes.forEach(function(n) {
			const id = n['.name'];
			o.value(id, n.remarks || id);
		});
		o.modalonly = true;
		o.depends('enable_autoswitch', '1');

		o = ss.option(form.Value, 'autoswitch_testing_time', '探测间隔（秒）');
		o.datatype = 'uinteger';
		o.default = '30';
		o.modalonly = true;
		o.depends('enable_autoswitch', '1');

		o = ss.option(form.Value, 'autoswitch_connect_timeout', '连接超时（秒）');
		o.datatype = 'uinteger';
		o.default = '3';
		o.modalonly = true;
		o.depends('enable_autoswitch', '1');

		o = ss.option(form.Value, 'autoswitch_retry_num', '重试次数');
		o.datatype = 'uinteger';
		o.default = '1';
		o.modalonly = true;
		o.depends('enable_autoswitch', '1');

		o = ss.option(form.Flag, 'autoswitch_restore_switch', '主节点恢复后切回');
		o.default = o.disabled;
		o.modalonly = true;
		o.depends('enable_autoswitch', '1');

		o = ss.option(form.Value, 'autoswitch_probe_url', '探测 URL');
		o.default = 'https://www.google.com/generate_204';
		o.validate = function(sid, v) {
			const s = String(v || '').trim();
			return (!s || /^https?:\/\/\S+$/i.test(s)) ? true : '探测 URL 必须以 http:// 或 https:// 开头';
		};
		o.modalonly = true;
		o.depends('enable_autoswitch', '1');

		ensureNdCss();
		return m.render().then(function(el) {
			const _secs = Array.prototype.slice.call(el.children).filter(function(n) { return n.classList && n.classList.contains('cbi-section'); });
			const aclToggleSec = _secs[0] || null;
			const aclListSec = _secs[1] || null;
			const socksToggleSec = _secs[2] || null;
			const socksListSec = _secs[3] || null;

			const socksToggle = el.querySelector('input[name$=".socks_enabled"]');
			const isSocksOn = function() {
				return socksToggle ? socksToggle.checked : (uci.get('networkdiversion', '@global[0]', 'socks_enabled') === '1');
			};

			let activeTab = 'acl';
			const syncSocksList = function() {
				if (!socksListSec) return;
				socksListSec.style.display = (activeTab === 'socks' && isSocksOn()) ? '' : 'none';
			};
			if (socksToggle) socksToggle.addEventListener('change', syncSocksList);

			const tabAcl = E('button', { 'type': 'button', 'class': 'nd-subtab is-active' }, '访问控制');
			const tabSocks = E('button', { 'type': 'button', 'class': 'nd-subtab' }, '独立Socks5');

			const activate = function(which) {
				activeTab = which;
				const showAcl = which === 'acl';
				tabAcl.classList.toggle('is-active', showAcl);
				tabSocks.classList.toggle('is-active', !showAcl);
				if (aclToggleSec) aclToggleSec.style.display = showAcl ? '' : 'none';
				if (aclListSec) aclListSec.style.display = showAcl ? '' : 'none';
				if (socksToggleSec) socksToggleSec.style.display = showAcl ? 'none' : '';
				syncSocksList();
			};

			tabAcl.addEventListener('click', function() { activate('acl'); });
			tabSocks.addEventListener('click', function() { activate('socks'); });
			activate('acl');

			const nav = E('div', { 'class': 'nd-subtabs' }, [ tabAcl, tabSocks ]);
			const firstSec = el.querySelector('.cbi-section');
			const helpEl = E('details', { 'class': 'nd-help' }, [
				E('summary', {}, '访问控制和Socks5 使用帮助'),
				E('div', { 'class': 'nd-help-body' }, [
					E('ul', {}, [
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>访问控制（ACL）</strong>：开启「启用访问控制」后，按列表顺序为指定 IP/MAC 或接口应用直连、默认节点或专用节点与独立 DNS。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>独立Socks5</strong>：开启后可为指定节点单独监听 Socks5（及可选 HTTP）端口，不影响透明代理主流程；主节点内置 Socks5 端口请在「基本设置」中配置。'; return d; })() ])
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
