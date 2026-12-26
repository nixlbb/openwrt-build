#!/usr/bin/env ucode
'use strict';

import * as fs from 'fs';
import { cursor } from 'uci';

const APPNAME = 'networkdiversion';
const C_CONFIG = 'networkdiversion';
const TMP_PATH = '/tmp/etc/' + APPNAME;
const TMP_ACL_PATH = TMP_PATH + '/acl';
const UTILS_SH = '/usr/share/' + APPNAME + '/utils.sh';

let uci = cursor();
let VAR = {};
let D = {};
let L = {
	acl: [],
	node: {},
	node_order: []
};

function sh_quote(s) {
	return "'" + replace(sprintf('%s', s ?? ''), /'/g, "'\\''") + "'";
}

function sh_exec(cmd) {
	let p = fs.popen(cmd, 'r');
	if (!p) return '';
	let out = p.read('all') ?? '';
	p.close();
	return trim(out);
}

function uci_get(section, option) {
	if (!section) return null;
	if (option != null)
		return uci.get(C_CONFIG, section, option);
	return uci.get_all(C_CONFIG, section);
}

function get_new_port() {
	return sh_exec(sprintf('. %s ; get_new_port auto tcp,udp', sh_quote(UTILS_SH)));
}

function set_cache_var(k, v) {
	if (k == null || v == null) return;
	let var_file = TMP_PATH + '/var';
	system('mkdir -p ' + sh_quote(TMP_PATH));
	let old = fs.readfile(var_file) || '';
	let lines = [];
	let prefix = k + '=';
	for (let line in split(old, '\n')) {
		if (line !== '' && substr(line, 0, length(prefix)) !== prefix)
			push(lines, line);
	}
	if (v !== '') push(lines, k + '="' + sh_dq_escape(sprintf('%s', v)) + '"');
	let tmp_f = var_file + '.tmp';
	fs.writefile(tmp_f, length(lines) > 0 ? (join('\n', lines) + '\n') : '');
	system('mv -f ' + sh_quote(tmp_f) + ' ' + sh_quote(var_file));
}

function is_ipv4(s) {
	let m = match(s, /^([0-9]+)\.([0-9]+)\.([0-9]+)\.([0-9]+)$/);
	if (!m) return false;
	for (let i = 1; i <= 4; i++) {
		let n = int(m[i]);
		if (n < 0 || n > 255) return false;
	}
	return true;
}

function is_ipv6(s) {
	if (!s) return false;
	let bare = lc(replace(sprintf('%s', s), /^\[(.*)\]$/, '$1'));
	if (index(bare, ':') < 0) return false;
	if (match(bare, /[^0-9a-f:.]/)) return false;
	if (match(bare, /:::/)) return false;
	let first_dbl = index(bare, '::');
	if (first_dbl >= 0 && index(substr(bare, first_dbl + 2), '::') >= 0) return false;
	let halves = split(bare, '::');
	let left = halves[0] !== '' ? split(halves[0], ':') : [];
	let right = (length(halves) > 1 && halves[1] !== '') ? split(halves[1], ':') : [];
	let groups = length(left) + length(right);
	if (length(halves) === 1 && groups !== 8) return false;
	if (length(halves) === 2 && groups >= 8) return false;
	for (let i = 0; i < length(left); i++) {
		if (!match(left[i], /^[0-9a-f]{1,4}$/)) return false;
	}
	for (let i = 0; i < length(right); i++) {
		if (i === length(right) - 1 && is_ipv4(right[i])) continue;
		if (!match(right[i], /^[0-9a-f]{1,4}$/)) return false;
	}
	return true;
}

function is_mac(s) {
	return match(s, /^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/) != null;
}

function is_iprange(s) {
	let slash = index(s, '/');
	if (slash < 0) return false;
	let ip = substr(s, 0, slash);
	let prefix = substr(s, slash + 1);
	if (!match(prefix, /^[0-9]+$/)) return false;
	let p = int(prefix);
	if (is_ipv4(ip)) return p >= 0 && p <= 32;
	if (is_ipv6(ip)) return p >= 0 && p <= 128;
	return false;
}

function ip_or_mac(s) {
	if (is_ipv4(s) || is_ipv6(s)) return 'ip';
	if (is_mac(s)) return 'mac';
	return null;
}

function parse_dns(dns) {
	if (!dns) return [ null, null ];
	let s = sprintf('%s', dns);
	// [IPv6]:port
	let m = match(s, /^\[([0-9a-fA-F:.]+)\]:([0-9]+)$/);
	if (m) return [ m[1], int(m[2]) ];
	// [IPv6]
	m = match(s, /^\[([0-9a-fA-F:.]+)\]$/);
	if (m) return [ m[1], 53 ];
	// bare IPv6
	if (is_ipv6(s)) return [ s, 53 ];
	// IPv4:port or host:port
	m = match(s, /^([^:]+):([0-9]+)$/);
	if (m) return [ m[1], int(m[2]) ];
	return [ s, 53 ];
}

function sh_dq_escape(s) {
	let str = replace(sprintf('%s', s ?? ''), /[\r\n]+/g, ' ');
	str = replace(str, /\\/g, '\\\\');
	str = replace(str, /"/g, '\\"');
	str = replace(str, /\$/g, '\\$');
	str = replace(str, /`/g, '\\`');
	return str;
}

function add_args(t, k, v) {
	if (!t || !k || v == null || v == '') return;
	push(t, k + '="' + sh_dq_escape(v) + '"');
}

function init_acl() {
	D.flag = 'acl_default';
	D.remarks = 'Default';
	D.tcp_no_redir_ports = uci_get('@global_forwarding[0]', 'tcp_no_redir_ports');
	D.udp_no_redir_ports = uci_get('@global_forwarding[0]', 'udp_no_redir_ports');
	D.tcp_redir_ports = uci_get('@global_forwarding[0]', 'tcp_redir_ports');
	D.udp_redir_ports = uci_get('@global_forwarding[0]', 'udp_redir_ports');
	D.node = uci_get('@global[0]', 'node');
	D.local_proxy = uci_get('@global[0]', 'localhost_proxy') ?? '1';
	D.client_proxy = uci_get('@global[0]', 'client_proxy') ?? '1';

	if (D.node) {
		let node = uci_get(D.node);
		if (node && node['.type'] == 'nodes') {
			let n = {
				config: node,
				enabled: uci_get('@global[0]', 'enabled') ?? '0',
				log: uci_get('@global[0]', 'log_node') ?? '1',
				loglevel: uci_get('@global[0]', 'loglevel') ?? 'error',
				socks_listen: uci_get('@global[0]', 'node_socks_bind_local') == '0' ? '0.0.0.0' : '127.0.0.1',
				socks_port: uci_get('@global[0]', 'node_socks_port'),
				redir_port: get_new_port(),
				dns_port: (function() {
					let dr = uci_get('@global[0]', 'dns_redirect') ?? '1';
					if (dr == '0') {
						let cp = trim(sprintf('%s', uci_get('@global[0]', 'dns_listen_port') ?? ''));
						let n = match(cp, /^[0-9]+$/) ? int(cp) : 0;
						if (n >= 1 && n <= 65535) return sprintf('%d', n);
					}
					return get_new_port();
				})(),
				direct_dns_query_strategy: uci_get('@global[0]', 'direct_dns_query_strategy') ?? 'UseIP',
				remote_dns_protocol: uci_get('@global[0]', 'remote_dns_protocol') ?? 'doh',
				remote_dns_detour: uci_get('@global[0]', 'remote_dns_detour') ?? 'remote',
				remote_dns: uci_get('@global[0]', 'remote_dns') ?? '1.1.1.1',
				remote_dns_2: uci_get('@global[0]', 'remote_dns_2') ?? '',
				remote_dns_doh: uci_get('@global[0]', 'remote_dns_doh') ?? 'https://1.1.1.1/dns-query',
				remote_dns_doh_2: uci_get('@global[0]', 'remote_dns_doh_2') ?? '',
				remote_dns_client_ip: uci_get('@global[0]', 'remote_dns_client_ip'),
				remote_dns_query_strategy: uci_get('@global[0]', 'remote_dns_query_strategy') ?? 'UseIPv4',
				remote_rewrite_ttl: uci_get('@global[0]', 'remote_rewrite_ttl'),
				remote_fakedns: uci_get('@global[0]', 'remote_fakedns') ?? '0',
				dns_cache: uci_get('@global_xray[0]', 'dns_cache') ?? '1',
				dns_serve_stale: uci_get('@global_xray[0]', 'dns_serve_stale') ?? '1',
				dns_serve_expired_ttl: uci_get('@global_xray[0]', 'dns_serve_expired_ttl') ?? '86400'
			};
			L.node[D.flag] = n;
			D.use = D.flag;
			if (n.enabled == '1')
				push(L.node_order, D.flag);
		}
	}

	let acl_num = 0;
	if (uci_get('@global[0]', 'acl_enable') == '1') {
		uci.foreach(C_CONFIG, 'acl_rule', function(o) {
			if (o.enabled != '1') return;
			acl_num++;
			let a = {
				flag: o['.name'],
				remarks: o.remarks,
				interface: o.interface,
				sources: o.sources,
				tcp_no_redir_ports: o.tcp_no_redir_ports,
				udp_no_redir_ports: o.udp_no_redir_ports,
				tcp_redir_ports: o.tcp_redir_ports,
				udp_redir_ports: o.udp_redir_ports,
				client_proxy: '1',
				local_proxy: '0',
				node: o.node
			};
			if (o.mode == '0') {
				a.tcp_no_redir_ports = '1:65535';
				a.udp_no_redir_ports = '1:65535';
			} else if (o.mode == '2') {
				let u = D.use ? L.node[D.use] : null;
				if (u && u.enabled == '0') {
					u.enabled = '1';
					D.local_proxy = '0';
					D.client_proxy = '0';
					if (index(L.node_order, D.flag) < 0)
						push(L.node_order, D.flag);
				}
				a.use = D.use;
				a.node = null;
			}
			if (a.tcp_no_redir_ports == '1:65535' && a.udp_no_redir_ports == '1:65535')
				a.node = null;
			if (a.node) {
				let node = uci_get(a.node);
				if (node && node['.type'] == 'nodes') {
					let n = {
						config: node,
						enabled: '1',
						log: o.log ?? '0',
						loglevel: o.loglevel ?? 'warn',
						redir_port: get_new_port(),
						dns_port: get_new_port(),
						direct_dns_query_strategy: uci_get('@global[0]', 'direct_dns_query_strategy') ?? 'UseIP',
						remote_dns_protocol: o.remote_dns_protocol ?? uci_get('@global[0]', 'remote_dns_protocol') ?? 'doh',
						remote_dns_detour: uci_get('@global[0]', 'remote_dns_detour') ?? 'remote',
						remote_dns: o.remote_dns ?? uci_get('@global[0]', 'remote_dns') ?? '1.1.1.1',
						remote_dns_2: o.remote_dns_2 ?? uci_get('@global[0]', 'remote_dns_2') ?? '',
						remote_dns_doh: o.remote_dns_doh ?? uci_get('@global[0]', 'remote_dns_doh') ?? 'https://1.1.1.1/dns-query',
						remote_dns_doh_2: o.remote_dns_doh_2 ?? uci_get('@global[0]', 'remote_dns_doh_2') ?? '',
						remote_dns_client_ip: uci_get('@global[0]', 'remote_dns_client_ip'),
						remote_dns_query_strategy: uci_get('@global[0]', 'remote_dns_query_strategy') ?? 'UseIPv4',
						remote_rewrite_ttl: o.remote_rewrite_ttl ?? uci_get('@global[0]', 'remote_rewrite_ttl'),
						remote_fakedns: o.remote_fakedns ?? uci_get('@global[0]', 'remote_fakedns') ?? '0',
						dns_cache: o.dns_cache ?? uci_get('@global_xray[0]', 'dns_cache') ?? '1',
						dns_serve_stale: o.dns_serve_stale ?? uci_get('@global_xray[0]', 'dns_serve_stale') ?? '1',
						dns_serve_expired_ttl: o.dns_serve_expired_ttl ?? uci_get('@global_xray[0]', 'dns_serve_expired_ttl') ?? '86400'
					};
					L.node[a.flag] = n;
					a.use = a.flag;
					if (n.enabled == '1')
						push(L.node_order, a.flag);
				}
			}
			push(L.acl, a);
		});
	}

	if (length(keys(D)) > 0)
		push(L.acl, D);

	VAR.ENABLED_ACLS = acl_num > 0 ? 1 : 0;
	return L;
}

function acl_app(l) {
	if (!l) l = L;

	for (let i = 0; i < length(l.acl); i++) {
		let v = l.acl[i];
		let sid = v.flag;
		let acl_path = TMP_ACL_PATH + '/' + sid;
		system('mkdir -p ' + sh_quote(acl_path));

		let var_tmp = acl_path + '/var.tmp';
		let out = fs.open(var_tmp, 'w');
		if (out) {
			for (let k2, v2 in v) {
				if (type(v2) == 'string')
					out.write(k2 + '="' + sh_dq_escape(v2) + '"\n');
			}
			if (v.use && l.node[v.use]) {
				let node = l.node[v.use];
				if (node.config) {
					out.write('node="' + sh_dq_escape(node.config['.name'] ?? '') + '"\n');
					out.write('node_remarks="' + sh_dq_escape(node.config.remarks ?? '') + '"\n');
				}
				out.write('redir_port="' + (node.redir_port ?? '') + '"\n');
			}
			out.close();
			system('mv -f ' + sh_quote(var_tmp) + ' ' + sh_quote(acl_path + '/var'));
		}

		let source_list = 'any';
		let has_explicit_sources = false;
		let sources = v.sources;
		if (type(sources) == 'string')
			sources = [ sources ];
		if (type(sources) == 'array' && length(sources) > 0) {
			let s1 = [];
			for (let j = 0; j < length(sources); j++) {
				if (sources[j] && trim(sprintf('%s', sources[j])) !== '') has_explicit_sources = true;
				let w = sources[j];
				if (!w) continue;
				if (is_iprange(w)) {
					let slash = index(w, '/');
					let ip_part = replace(substr(w, 0, slash), /^\[(.*)\]$/, '$1');
					let pfx = substr(w, slash + 1);
					if (is_ipv6(ip_part))
						push(s1, 'ip6range:' + ip_part + '/' + pfx);
					else
						push(s1, 'iprange:' + ip_part + '/' + pfx);
				} else if (index(w, 'ipset:') == 0) {
					push(s1, w);
				} else {
					let kind = ip_or_mac(w);
					if (kind == 'ip') {
						if (is_ipv6(w))
							push(s1, 'ip6:' + replace(w, /^\[(.*)\]$/, '$1'));
						else
							push(s1, 'ip:' + w);
					} else if (kind == 'mac') {
						push(s1, 'mac:' + w);
					}
				}
			}
			if (length(s1) > 0)
				source_list = join('\n', s1);
			else if (has_explicit_sources)
				source_list = '';
		}
		if (length(source_list) > 0) {
			let s_out = fs.open(acl_path + '/source_list', 'w');
			if (s_out) {
				s_out.write(source_list);
				s_out.close();
			}
		}
	}

	// Generate shell parameter files for each active ACL node
	for (let i = 0; i < length(l.node_order); i++) {
		let flag = l.node_order[i];
		let v = l.node[flag];
		if (!v || v.enabled != '1') continue;

		let node = v.config;
		let run_args = [];
		let config_path = TMP_ACL_PATH + '/' + flag;
		let config_file = config_path + '.json';
		let log_file = v.log == '0' ? '/dev/null' : (config_path + '.log');
		let dns_pair = parse_dns(v.remote_dns);
		let dns_server = dns_pair[0];
		let dns_port = dns_pair[1];
		let dns_pair_2 = v.remote_dns_2 ? parse_dns(v.remote_dns_2) : [null, null];
		let dns_server_2 = dns_pair_2[0];
		let dns_port_2 = dns_pair_2[1];

		add_args(run_args, 'flag', flag);
		add_args(run_args, 'node', node['.name']);
		add_args(run_args, 'redir_port', v.redir_port);
		add_args(run_args, 'socks_address', v.socks_listen);
		add_args(run_args, 'socks_port', v.socks_port);
		add_args(run_args, 'dns_listen_port', v.dns_port);
		add_args(run_args, 'direct_dns_query_strategy', v.direct_dns_query_strategy);
		add_args(run_args, 'remote_dns_protocol', v.remote_dns_protocol);
		add_args(run_args, 'remote_dns_tcp_server', dns_server);
		add_args(run_args, 'remote_dns_tcp_port', dns_port);
		add_args(run_args, 'remote_dns_udp_server', dns_server);
		add_args(run_args, 'remote_dns_udp_port', dns_port);
		add_args(run_args, 'remote_dns_tcp_server_2', dns_server_2);
		add_args(run_args, 'remote_dns_tcp_port_2', dns_port_2);
		add_args(run_args, 'remote_dns_udp_server_2', dns_server_2);
		add_args(run_args, 'remote_dns_udp_port_2', dns_port_2);
		add_args(run_args, 'remote_dns_doh', v.remote_dns_doh);
		add_args(run_args, 'remote_dns_doh_2', v.remote_dns_doh_2);
		add_args(run_args, 'remote_dns_client_ip', v.remote_dns_client_ip);
		add_args(run_args, 'remote_dns_detour', v.remote_dns_detour);
		add_args(run_args, 'remote_dns_query_strategy', v.remote_dns_query_strategy);
		add_args(run_args, 'remote_fakedns', v.remote_fakedns);
		add_args(run_args, 'remote_rewrite_ttl', v.remote_rewrite_ttl);
		add_args(run_args, 'dns_cache', v.dns_cache);
		add_args(run_args, 'dns_serve_stale', v.dns_serve_stale);
		add_args(run_args, 'dns_serve_expired_ttl', v.dns_serve_expired_ttl);
		add_args(run_args, 'config_file', config_file);
		add_args(run_args, 'loglevel', v.loglevel);
		add_args(run_args, 'log_file', log_file);

		let n_out = fs.open(TMP_ACL_PATH + '/acl_node_' + flag, 'w');
		if (n_out) {
			n_out.write(join('\n', run_args) + '\n');
			n_out.close();
		}
	}

	for (let k, v in VAR)
		set_cache_var(k, v);
}

let acls = init_acl();
acl_app(acls);
print(sprintf('%J\n', acls));
