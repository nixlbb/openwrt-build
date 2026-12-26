#!/usr/bin/env ucode
'use strict';

import { cursor } from 'uci';
import * as fs from 'fs';

const api = (function() {
	const appname = 'networkdiversion';

	function trim(s) {
		if (s == null) return '';
		return replace(replace(sprintf('%s', s), /^[ \t\r\n]+/, ''), /[ \t\r\n]+$/, '');
	}

	function split(full, sep) {
		if (full == null) return [];
		let s = sprintf('%s', full);
		if (s === '') return [];
		if (sep == null || sep === '') return [s];
		let out = [];
		let rest = s;
		let slen = length(sep);
		while (true) {
			let idx = index(rest, sep);
			if (idx < 0) { push(out, rest); break; }
			push(out, substr(rest, 0, idx));
			rest = substr(rest, idx + slen);
		}
		return out;
	}

	function is_file(path) {
		if (!path) return false;
		let st = fs.stat(path);
		return st != null && st.type === 'file';
	}

	function is_ipv4(val) {
		if (!val) return false;
		let parts = split(trim(val), '.');
		if (length(parts) !== 4) return false;
		for (let i = 0; i < 4; i++) {
			let p = parts[i];
			if (!match(p, /^[0-9]+$/)) return false;
			let n = int(p);
			if (n < 0 || n > 255) return false;
			if (length(p) > 1 && substr(p, 0, 1) === '0') return false;
		}
		return true;
	}

	function is_ipv6(val) {
		if (!val) return false;
		let s = lc(trim(val));
		let m = match(s, /^\[([^\]]+)\]$/);
		if (m) s = m[1];
		if (index(s, ':') < 0) return false;
		if (match(s, /[^0-9a-f:.]/)) return false;
		if (match(s, /:::/)) return false;
		let first_dbl = index(s, '::');
		if (first_dbl >= 0 && index(substr(s, first_dbl + 2), '::') >= 0) return false;
		let halves = split(s, '::');
		let left = halves[0] !== '' ? split(halves[0], ':') : [];
		let right = (length(halves) > 1 && halves[1] !== '') ? split(halves[1], ':') : [];
		let groups = length(left) + length(right);
		if (length(halves) === 1 && groups !== 8) return false;
		if (length(halves) === 2 && groups >= 8) return false;
		return true;
	}

	function is_ip(val) {
		if (!val) return false;
		let s = lc(trim(val));
		let m = match(s, /^\[([^\]]+)\]$/);
		if (m) s = m[1];
		return is_ipv4(s) || is_ipv6(s);
	}

	function get_ipv6_full(val) {
		if (!is_ipv6(val)) return '';
		let s = trim(val);
		if (match(s, /^\[.*\]$/)) return s;
		return '[' + s + ']';
	}

	function cleanEmptyTables(t) {
		if (type(t) === 'object') {
			let ks = keys(t);
			for (let i = 0; i < length(ks); i++) {
				let k = ks[i];
				t[k] = cleanEmptyTables(t[k]);
				if (t[k] == null) delete t[k];
			}
			return (length(keys(t)) === 0) ? null : t;
		}
		if (type(t) === 'array') {
			let out = [];
			for (let i = 0; i < length(t); i++) {
				let v = cleanEmptyTables(t[i]);
				if (v != null) push(out, v);
			}
			return (length(out) === 0) ? null : out;
		}
		return t;
	}

	let _uci = cursor();
	function uci_get_c(section, option) {
		if (option == null) return _uci.get_all(appname, section);
		return _uci.get(appname, section, option);
	}
	function uci_foreach_c(stype, fn) {
		_uci.foreach(appname, stype, fn);
	}

	return {
		appname: appname,
		trim: trim,
		split: split,
		is_file: is_file,
		is_ip: is_ip,
		is_ipv6: is_ipv6,
		get_ipv6_full: get_ipv6_full,
		cleanEmptyTables: cleanEmptyTables,
		uci_get_c: uci_get_c,
		uci_foreach_c: uci_foreach_c
	};
})();

const NEW_PORT_LIST = {};

function get_log_level(s) {
	if (!s || s === '') return 'warning';
	let v = lc(api.trim(s));
	if (v === 'warn') return 'warning';
	if (v === 'debug' || v === 'info' || v === 'warning' || v === 'error' || v === 'none') return v;
	return 'warning';
}

function get_domain_excluded(node_id) {
	let uci_raw = (node_id != null && node_id !== '') ? api.uci_get_c(node_id, 'domains_excluded') : null;
	if (uci_raw == null || api.trim(sprintf('%s', uci_raw)) === '') {
		uci_raw = api.uci_get_c('@global_xray[0]', 'domains_excluded');
	}
	let raw = '';
	if (uci_raw != null && api.trim(sprintf('%s', uci_raw)) !== '') {
		raw = sprintf('%s', uci_raw);
	} else {
		let path = '/usr/share/' + api.appname + '/domains_excluded';
		if (!api.is_file(path)) return [];
		raw = fs.readfile(path) || '';
	}
	let lines = api.split(raw, '\n');
	let out = [];
	for (let i = 0; i < length(lines); i++) {
		let line = api.trim(lines[i]);
		if (line !== '' && substr(line, 0, 1) !== '#')
			push(out, line);
	}
	return out;
}

function parse_port_int(v, def_val) {
	if (v == null) return def_val;
	let s = api.trim(sprintf('%s', v));
	if (s === '' || !match(s, /^[0-9]+$/)) return def_val;
	let n = int(s);
	return (n >= 1 && n <= 65535) ? n : def_val;
}

function split_nonempty(str, sep) {
	if (!str) return [];
	let arr = api.split(sprintf('%s', str), sep);
	let out = [];
	for (let i = 0; i < length(arr); i++) {
		let t = api.trim(arr[i]);
		if (t !== '') push(out, t);
	}
	return out;
}

function parse_dns_host_lines(str) {
	let hosts = {};
	if (!str) return hosts;
	let lines = api.split(sprintf('%s', str), '\n');
	for (let i = 0; i < length(lines); i++) {
		let line = api.trim(lines[i]);
		if (line === '' || substr(line, 0, 1) === '#') continue;
		let parts = match(line, /^([^ \t]+)[ \t]+(.+)$/);
		if (parts) {
			let domain = api.trim(parts[1]);
			let val = api.trim(parts[2]);
			if (index(val, ',') >= 0)
				hosts[domain] = split_nonempty(val, ',');
			else
				hosts[domain] = val;
		}
	}
	return hosts;
}

function build_stream_settings(node, proxy_table, proto, cur_tag) {
	let transport = lc(node.transport || node.network || 'raw');
	if (transport === 'tcp') transport = 'raw';
	if (transport === 'splithttp') transport = 'xhttp';

	let security = lc(node.stream_security || '');
	if (security === '') {
		if (node.reality === '1') security = 'reality';
		else if (node.tls === '1') security = 'tls';
		else security = 'none';
	}

	// Protocol & transport conflict guards
	if (proto === 'hysteria') {
		transport = 'hysteria';
		security = 'tls';
	} else {
		// REALITY only supported on vless/trojan over raw, grpc, or xhttp
		if (security === 'reality') {
			let real_proto_ok = (proto === 'vless' || proto === 'trojan');
			let real_trans_ok = (transport === 'raw' || transport === 'grpc' || transport === 'xhttp');
			if (!real_proto_ok || !real_trans_ok) {
				security = (node.tls_serverName || node.serverName) ? 'tls' : 'none';
			}
		}
		// kcp does not support TLS/REALITY
		if (transport === 'kcp' && security !== 'none') {
			security = 'none';
		}
	}

	let stream = { network: transport, security: security };

	if (security === 'tls') {
		let tls_s = {};
		let sni = node.tls_serverName || node.serverName || node.host || '';
		if (sni !== '') tls_s.serverName = sni;
		if (node.tls_pinSHA256 && node.tls_pinSHA256 !== '') {
			tls_s.pinnedPeerCertificateChainSha256 = [node.tls_pinSHA256];
		} else if (node.tls_allowInsecure === '1' || node.allowInsecure === '1') {
			tls_s.allowInsecure = true;
		}
		if (proto === 'hysteria') {
			tls_s.alpn = ['h3'];
		} else if (node.alpn && node.alpn !== '' && node.alpn !== 'default') {
			let alpn_arr = split_nonempty(node.alpn, ',');
			if (transport === 'grpc') alpn_arr = ['h2'];
			else if ((transport === 'ws' || transport === 'httpupgrade') && length(alpn_arr) === 1 && alpn_arr[0] === 'h2') alpn_arr = ['http/1.1'];
			tls_s.alpn = alpn_arr;
		} else if (transport === 'grpc') {
			tls_s.alpn = ['h2'];
		}
		if (node.tls_disable_system_root === '1') tls_s.disableSystemRoot = true;
		if (node.utls === '1' && node.fingerprint && node.fingerprint !== '') tls_s.fingerprint = node.fingerprint;
		if (node.tls_CertByName && node.tls_CertByName !== '') tls_s.verifyPeerCertByName = node.tls_CertByName;
		if (node.ech === '1' && node.ech_config) tls_s.echConfigList = node.ech_config;
		stream.tlsSettings = tls_s;
	} else if (security === 'reality') {
		let rs = {};
		let sni = node.tls_serverName || node.serverName || node.host || '';
		if (sni !== '') rs.serverName = sni;
		rs.fingerprint = (node.fingerprint && node.fingerprint !== '') ? node.fingerprint : 'chrome';
		if (node.reality_publicKey && node.reality_publicKey !== '') rs.publicKey = node.reality_publicKey;
		if (node.reality_shortId && node.reality_shortId !== '') rs.shortId = node.reality_shortId;
		if (node.reality_spiderX && node.reality_spiderX !== '') rs.spiderX = node.reality_spiderX;
		if (node.use_mldsa65Verify === '1' && node.reality_mldsa65Verify && node.reality_mldsa65Verify !== '')
			rs.mldsa65Verify = node.reality_mldsa65Verify;
		stream.realitySettings = rs;
	}

	let norm_path = function(val) {
		let s = api.trim(val);
		if (s === '') return '';
		return (substr(s, 0, 1) === '/') ? s : ('/' + s);
	};

	if (transport === 'ws') {
		let ws = {};
		if (node.ws_path && api.trim(node.ws_path) !== '') ws.path = norm_path(node.ws_path);
		let ws_headers = {};
		if (node.ws_host && node.ws_host !== '') ws.host = node.ws_host;
		if (node.user_agent && node.user_agent !== '') ws_headers['User-Agent'] = node.user_agent;
		if (length(keys(ws_headers)) > 0) ws.headers = ws_headers;
		if (node.ws_heartbeatPeriod && int(node.ws_heartbeatPeriod) > 0) ws.heartbeatPeriod = int(node.ws_heartbeatPeriod);
		if (node.ws_maxEarlyData && int(node.ws_maxEarlyData) > 0) {
			ws.maxEarlyData = int(node.ws_maxEarlyData);
			ws.earlyDataHeaderName = (node.ws_earlyDataHeaderName && api.trim(node.ws_earlyDataHeaderName) !== '') ? api.trim(node.ws_earlyDataHeaderName) : 'Sec-WebSocket-Protocol';
		} else if (node.ws_earlyDataHeaderName && api.trim(node.ws_earlyDataHeaderName) !== '') {
			ws.earlyDataHeaderName = api.trim(node.ws_earlyDataHeaderName);
		}
		stream.wsSettings = ws;
	} else if (transport === 'grpc') {
		let gs = {};
		if (node.grpc_serviceName && node.grpc_serviceName !== '') gs.serviceName = node.grpc_serviceName;
		if (node.grpc_mode === 'multi') gs.multiMode = true;
		if (node.grpc_authority && node.grpc_authority !== '') gs.authority = node.grpc_authority;
		if (node.grpc_idle_timeout && int(node.grpc_idle_timeout) > 0) gs.idle_timeout = int(node.grpc_idle_timeout);
		if (node.grpc_health_check_timeout && int(node.grpc_health_check_timeout) > 0) gs.health_check_timeout = int(node.grpc_health_check_timeout);
		if (node.grpc_permit_without_stream === '1') gs.permit_without_stream = true;
		if (node.grpc_initial_windows_size && int(node.grpc_initial_windows_size) > 0) gs.initial_windows_size = int(node.grpc_initial_windows_size);
		if (node.user_agent && node.user_agent !== '') gs.user_agent = node.user_agent;
		stream.grpcSettings = gs;
	} else if (transport === 'httpupgrade') {
		let hu = {};
		if (node.httpupgrade_path && api.trim(node.httpupgrade_path) !== '') hu.path = norm_path(node.httpupgrade_path);
		if (node.httpupgrade_host && node.httpupgrade_host !== '') hu.host = node.httpupgrade_host;
		if (node.user_agent && node.user_agent !== '') hu.headers = { 'User-Agent': node.user_agent };
		stream.httpupgradeSettings = hu;
	} else if (transport === 'xhttp') {
		let xh = {};
		if (node.xhttp_path && api.trim(node.xhttp_path) !== '') xh.path = norm_path(node.xhttp_path);
		if (node.xhttp_host && node.xhttp_host !== '') xh.host = node.xhttp_host;
		if (node.xhttp_mode && node.xhttp_mode !== '') xh.mode = node.xhttp_mode;
		if (node.user_agent && node.user_agent !== '') {
			xh.extra = { headers: { 'User-Agent': node.user_agent } };
		}
		if (node.xhttp_extra && node.xhttp_extra !== '') {
			let raw_extra = api.trim(node.xhttp_extra);
			let parsed_extra = null;
			try { parsed_extra = json(raw_extra); } catch (e) {}
			if (parsed_extra == null && substr(raw_extra, 0, 1) !== '{' && type(b64dec) === 'function') {
				try {
					let dec = b64dec(raw_extra);
					if (dec != null && dec !== '') parsed_extra = json(dec);
				} catch (e) {}
			}
			if (type(parsed_extra) === 'object') {
				if (xh.extra && xh.extra.headers && (!parsed_extra.headers || !parsed_extra.headers['User-Agent'])) {
					parsed_extra.headers = parsed_extra.headers || {};
					parsed_extra.headers['User-Agent'] = node.user_agent;
				}
				xh.extra = parsed_extra;
			}
		}
		stream.xhttpSettings = xh;
	} else if (transport === 'kcp') {
		let mk = {};
		if (node.mkcp_guise && node.mkcp_guise !== '') mk.header = { type: node.mkcp_guise };
		if (node.mkcp_mtu) mk.mtu = int(node.mkcp_mtu);
		if (node.mkcp_tti) mk.tti = int(node.mkcp_tti);
		if (node.mkcp_uplinkCapacity) mk.uplinkCapacity = int(node.mkcp_uplinkCapacity);
		if (node.mkcp_downlinkCapacity) mk.downlinkCapacity = int(node.mkcp_downlinkCapacity);
		if (node.mkcp_congestion === '1') mk.congestion = true;
		if (node.mkcp_seed && node.mkcp_seed !== '') mk.seed = node.mkcp_seed;
		stream.kcpSettings = mk;
	} else if (transport === 'raw' && node.tcp_guise === 'http' && security !== 'reality') {
		let raw_paths = split_nonempty(node.tcp_guise_http_path || '/', '\n');
		let norm_paths = [];
		for (let i = 0; i < length(raw_paths); i++) push(norm_paths, norm_path(raw_paths[i]));
		if (length(norm_paths) === 0) norm_paths = ['/'];
		let req_hdrs = {
			'User-Agent': ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36']
		};
		let raw_hosts = split_nonempty(node.tcp_guise_http_host || '', '\n');
		if (length(raw_hosts) > 0) req_hdrs.Host = raw_hosts;
		let req = {
			version: '1.1',
			method: 'GET',
			path: norm_paths,
			headers: req_hdrs
		};
		stream.rawSettings = { header: { type: 'http', request: req } };
	}

	let sockopt = { mark: 255 };
	if (node.domain_strategy && node.domain_strategy !== '') sockopt.domainStrategy = node.domain_strategy;
	// Only apply TCP-specific sockopt on non-UDP-only transports
	let is_udp_only = (proto === 'hysteria' || proto === 'masque' || transport === 'kcp');
	if (!is_udp_only) {
		if (node.tcpMptcp === '1') sockopt.tcpMptcp = true;
		if (node.tcpNoDelay === '1') sockopt.tcpNoDelay = true;
		if (node.tcp_fast_open === '1') sockopt.tcpFastOpen = true;
	}
	if (proxy_table && proxy_table.tag && proxy_table.tag !== cur_tag) sockopt.dialerProxy = proxy_table.tag;
	if (node.happy_eyeballs === '1') {
		sockopt.happyEyeballs = { prioritizeIPv6: false, interleave: 2 };
	}
	if (node.domain_resolver && node.domain_resolver !== '') {
		if (node.domain_resolver === 'https' && node.domain_resolver_dns_https)
			sockopt.domainStrategy = node.domain_strategy || 'UseIP';
		else if (node.domain_resolver_dns && node.domain_resolver_dns !== '')
			sockopt.domainStrategy = node.domain_strategy || 'UseIP';
	}
	stream.sockopt = sockopt;

	return stream;
}

function gen_outbound(flag, node, tag, proxy_table) {
	if (!node) return null;
	if (type(node) === 'string') {
		if (node === '_direct') {
			return {
				protocol: 'freedom',
				tag: tag || 'direct',
				streamSettings: { sockopt: { mark: 255 } }
			};
		}
		if (node === '_blackhole') {
			return {
				protocol: 'freedom',
				settings: { firewall: [ { action: 'block' } ] },
				tag: tag || 'blackhole'
			};
		}
		node = api.uci_get_c(node);
		if (!node) return null;
	}

	let proto = lc(node.protocol || '');
	if (proto === 'blackhole' || proto === '_blackhole') {
		return { protocol: 'freedom', settings: { firewall: [ { action: 'block' } ] }, tag: tag || 'blackhole' };
	}
	if (proto === 'freedom' || proto === '_direct') {
		return {
			protocol: 'freedom',
			tag: tag || 'direct',
			streamSettings: { sockopt: { mark: 255 } }
		};
	}
	if (proto === '_iface') {
		let so = { mark: 255 };
		if (node.iface && api.trim(node.iface) !== '') so['interface'] = api.trim(node.iface);
		return {
			protocol: 'freedom',
			tag: tag || node['.name'] || 'iface',
			streamSettings: { sockopt: so }
		};
	}

	let addr = node.address || '';
	let port = parse_port_int(node.port, 443);
	let settings = {};

	if (proto === 'vless') {
		settings = {
			address: addr,
			port: port,
			id: node.uuid || '',
			encryption: (node.encryption && node.encryption !== '') ? node.encryption : 'none'
		};
		let _tr = lc(node.transport || node.network || 'raw');
		if (_tr === 'tcp') _tr = 'raw';
		let _sec = lc(node.stream_security || '');
		if (_sec === '') _sec = (node.reality === '1') ? 'reality' : ((node.tls === '1') ? 'tls' : 'none');
		let flow_ok = (_tr === 'raw' && (_sec === 'tls' || _sec === 'reality'));
		if (node.flow && node.flow !== '' && flow_ok) settings.flow = node.flow;
	} else if (proto === 'vmess') {
		settings = {
			address: addr,
			port: port,
			id: node.uuid || '',
			security: (node.security && node.security !== '') ? node.security : 'auto'
		};
	} else if (proto === 'trojan') {
		settings = { address: addr, port: port, password: node.password || '' };
	} else if (proto === 'shadowsocks') {
		let method = node.ss_method || node.method || 'aes-256-gcm';
		if (method === 'chacha20-ietf-poly1305') method = 'chacha20-poly1305';
		else if (method === 'xchacha20-ietf-poly1305') method = 'xchacha20-poly1305';
		settings = { address: addr, port: port, method: method, password: node.password || '' };
	} else if (proto === 'socks' || proto === 'http') {
		settings = { address: addr, port: port };
		if (node.username && node.username !== '') {
			settings.user = node.username;
			settings.pass = node.password || '';
		}
	} else if (proto === 'hysteria' || proto === 'hysteria2') {
		proto = 'hysteria';
		settings = { version: 2, address: addr, port: port };
	} else if (proto === 'wireguard') {
		let wg_addr = (index(addr, ':') >= 0 && substr(addr, 0, 1) !== '[') ? ('[' + addr + ']') : addr;
		let peer = {
			publicKey: node.wireguard_public_key || '',
			endpoint: wg_addr + ':' + sprintf('%d', port)
		};
		if (node.wireguard_preSharedKey && node.wireguard_preSharedKey !== '')
			peer.preSharedKey = node.wireguard_preSharedKey;
		if (node.wireguard_keepAlive && int(node.wireguard_keepAlive) > 0)
			peer.keepAlive = int(node.wireguard_keepAlive);
		let wg = {
			secretKey: node.wireguard_secret_key || '',
			address: split_nonempty(node.wireguard_local_address || '', ','),
			peers: [peer]
		};
		if (node.wireguard_mtu) wg.mtu = int(node.wireguard_mtu);
		if (node.wireguard_reserved && node.wireguard_reserved !== '') {
			let raw_res = api.trim(node.wireguard_reserved);
			let res = [];
			if (index(raw_res, ',') >= 0) {
				let parts = split_nonempty(raw_res, ',');
				for (let i = 0; i < length(parts) && i < 3; i++) {
					let b = int(parts[i]);
					if (b >= 0 && b <= 255) push(res, b);
				}
			} else if (type(b64dec) === 'function') {
				let dec = null;
				try { dec = b64dec(raw_res); } catch (e) {}
				if (dec != null && length(dec) >= 3) {
					for (let i = 0; i < 3; i++) push(res, ord(dec, i));
				}
			}
			if (length(res) === 3) wg.reserved = res;
		}
		settings = wg;
	} else if (proto === 'masque') {
		let ms = {
			address: addr,
			port: port
		};
		if (node.masque_path && node.masque_path !== '') ms.path = node.masque_path;
		if (node.masque_mtu && int(node.masque_mtu) > 0) ms.mtu = int(node.masque_mtu);
		if (node.masque_xmux_connections && int(node.masque_xmux_connections) > 0) ms.xmuxConnections = int(node.masque_xmux_connections);
		if (node.masque_headers && node.masque_headers !== '') {
			let raw_mh = api.trim(node.masque_headers);
			let parsed_mh = null;
			try { parsed_mh = json(raw_mh); } catch (e) {}
			if (type(parsed_mh) === 'object') {
				ms.headers = parsed_mh;
			} else {
				let hdrs = {};
				let hlines = api.split(raw_mh, '\n');
				for (let i = 0; i < length(hlines); i++) {
					let hl = api.trim(hlines[i]);
					if (hl === '' || substr(hl, 0, 1) === '#') continue;
					let ci = index(hl, ':');
					if (ci > 0) {
						let hk = api.trim(substr(hl, 0, ci));
						let hv = api.trim(substr(hl, ci + 1));
						if (hk !== '' && hv !== '') hdrs[hk] = hv;
					}
				}
				if (length(keys(hdrs)) > 0) ms.headers = hdrs;
			}
		}
		if (node.masque_warp === '1') {
			ms.warp = true;
			if (node.masque_warp_private_key && node.masque_warp_private_key !== '') ms.privateKey = node.masque_warp_private_key;
			if (node.masque_warp_public_key && node.masque_warp_public_key !== '') ms.peerPublicKey = node.masque_warp_public_key;
			if (node.masque_warp_address && node.masque_warp_address !== '') ms.localAddress = split_nonempty(node.masque_warp_address, ',');
		}
		settings = ms;
	} else {
		return null;
	}

	let out = {
		tag: tag || node['.name'] || 'proxy',
		protocol: proto,
		settings: settings
	};

	if (proto === 'wireguard' || proto === 'masque') {
		let wg_so = { mark: 255 };
		if (node.domain_strategy && node.domain_strategy !== '') {
			wg_so.domainStrategy = node.domain_strategy;
			out.targetStrategy = node.domain_strategy;
		}
		if (proxy_table && proxy_table.tag && proxy_table.tag !== out.tag) wg_so.dialerProxy = proxy_table.tag;
		out.streamSettings = { sockopt: wg_so };
	} else {
		out.streamSettings = build_stream_settings(node, proxy_table, proto, out.tag);
		if (proto === 'vless' && out.settings && out.settings.flow) {
			let f_net = out.streamSettings.network || 'raw';
			let f_sec = out.streamSettings.security || 'none';
			if (!(f_net === 'raw' && (f_sec === 'tls' || f_sec === 'reality'))) {
				delete out.settings.flow;
			} else if (out.streamSettings.rawSettings) {
				delete out.streamSettings.rawSettings;
			}
		}
		if (proto === 'hysteria') {
			out.streamSettings.network = 'hysteria';
			let hs = {
				version: 2,
				auth: node.hysteria2_auth_password || node.password || ''
			};
			let hy_finalmask = {};
			let hy_udp_masks = [];
			let hy_hop = api.trim(sprintf('%s', node.hysteria2_hop ?? ''));
			if (hy_hop !== '') {
				push(hy_udp_masks, {
					type: 'udphop',
					settings: {
						mode: 'intervalLocal,intervalRemote',
						interval: '30',
						remotePorts: hy_hop
					}
				});
			}
			if (node.hysteria2_obfs_type && node.hysteria2_obfs_type !== '' && node.hysteria2_obfs_password) {
				push(hy_udp_masks, {
					type: node.hysteria2_obfs_type,
					settings: { password: node.hysteria2_obfs_password }
				});
			}
			if (length(hy_udp_masks) > 0) {
				hy_finalmask.udp = hy_udp_masks;
			}
			let hy_up = (node.hysteria2_up_mbps && int(node.hysteria2_up_mbps) > 0) ? (int(node.hysteria2_up_mbps) + ' mbps') : '';
			let hy_down = (node.hysteria2_down_mbps && int(node.hysteria2_down_mbps) > 0) ? (int(node.hysteria2_down_mbps) + ' mbps') : '';
			if (hy_up !== '' || hy_down !== '') {
				let qp = { congestion: 'brutal' };
				if (hy_up !== '') qp.brutalUp = hy_up;
				if (hy_down !== '') qp.brutalDown = hy_down;
				hy_finalmask.quicParams = qp;
			}
			if (length(keys(hy_finalmask)) > 0) {
				out.streamSettings.finalmask = hy_finalmask;
			}
			out.streamSettings.hysteriaSettings = hs;
		}
	}

	let out_net = (out.streamSettings && out.streamSettings.network) ? out.streamSettings.network : 'raw';
	let has_vision_flow = (proto === 'vless' && out.settings && out.settings.flow && index(lc(out.settings.flow), 'vision') >= 0);
	let mux_incompatible = (proto === 'wireguard' || proto === 'hysteria' || proto === 'masque' || proto === 'http' || out_net === 'xhttp' || has_vision_flow);
	if (node.mux === '1' && !mux_incompatible) {
		let mx = {
			enabled: true,
			concurrency: parse_port_int(node.mux_concurrency, 8)
		};
		if (node.xudp_concurrency && int(node.xudp_concurrency) > 0) mx.xudpConcurrency = int(node.xudp_concurrency);
		if (node.xudp_proxy_udp443 && node.xudp_proxy_udp443 !== '') mx.xudpProxyUDP443 = node.xudp_proxy_udp443;
		out.mux = mx;
	}

	return api.cleanEmptyTables(out);
}

function add_shunt_domain_rule(dns_domains, rule_str, tag) {
	if (!rule_str) return;
	let lines = api.split(sprintf('%s', rule_str), '\n');
	for (let i = 0; i < length(lines); i++) {
		let line = api.trim(lines[i]);
		if (line === '' || substr(line, 0, 1) === '#') continue;
		push(dns_domains, { domain: line, tag: tag });
	}
}

function build_dns_server_entry(tag, addr, port, query_strategy) {
	let srv = {
		tag: tag,
		address: addr,
		queryStrategy: (query_strategy && query_strategy !== '') ? query_strategy : 'UseIP'
	};
	if (port != null && int(port) > 0 && index(addr, '://') < 0)
		srv.port = int(port);
	return srv;
}

function gen_config(var_obj) {
	let v = var_obj || {};
	let flag = v.flag || 'global';
	let loglevel = get_log_level(v.loglevel || 'warning');
	let node_id = v.node;
	let redir_port = v.redir_port;
	let wan_iface = api.trim(sprintf('%s', v.wan_iface ?? ''));
	let local_socks_address = v.local_socks_address || '0.0.0.0';
	let local_socks_port = v.local_socks_port;
	let local_socks_username = v.local_socks_username;
	let local_socks_password = v.local_socks_password;
	let local_http_address = v.local_http_address || '0.0.0.0';
	let local_http_port = v.local_http_port;
	let local_http_username = v.local_http_username;
	let local_http_password = v.local_http_password;
	let dns_listen_port = v.dns_listen_port;
	let dns_listen_addr = v.dns_listen_addr || '127.0.0.1';
	let direct_dns_udp_server = v.direct_dns_udp_server;
	let direct_dns_udp_port = v.direct_dns_udp_port;
	let direct_dns_tcp_server = v.direct_dns_tcp_server;
	let direct_dns_tcp_port = v.direct_dns_tcp_port;
	let direct_dns_udp_server_2 = v.direct_dns_udp_server_2;
	let direct_dns_udp_port_2 = v.direct_dns_udp_port_2;
	let direct_dns_tcp_server_2 = v.direct_dns_tcp_server_2;
	let direct_dns_tcp_port_2 = v.direct_dns_tcp_port_2;
	let direct_dns_doh_url = v.direct_dns_doh_url;
	let direct_dns_doh_host = v.direct_dns_doh_host;
	let direct_dns_doh_ip = v.direct_dns_doh_ip;
	let direct_dns_doh_port = v.direct_dns_doh_port;
	let direct_dns_doh_url_2 = v.direct_dns_doh_url_2;
	let direct_dns_doh_host_2 = v.direct_dns_doh_host_2;
	let direct_dns_doh_ip_2 = v.direct_dns_doh_ip_2;
	let direct_dns_doh_port_2 = v.direct_dns_doh_port_2;
	let direct_dns_query_strategy = v.direct_dns_query_strategy || 'UseIP';
	let remote_dns_udp_server = v.remote_dns_udp_server;
	let remote_dns_udp_port = v.remote_dns_udp_port;
	let remote_dns_tcp_server = v.remote_dns_tcp_server;
	let remote_dns_tcp_port = v.remote_dns_tcp_port;
	let remote_dns_doh_url = v.remote_dns_doh_url;
	let remote_dns_doh_host = v.remote_dns_doh_host;
	let remote_dns_doh_ip = v.remote_dns_doh_ip;
	let remote_dns_doh_port = v.remote_dns_doh_port;
	let remote_dns_udp_server_2 = v.remote_dns_udp_server_2;
	let remote_dns_udp_port_2 = v.remote_dns_udp_port_2;
	let remote_dns_tcp_server_2 = v.remote_dns_tcp_server_2;
	let remote_dns_tcp_port_2 = v.remote_dns_tcp_port_2;
	let remote_dns_doh_url_2 = v.remote_dns_doh_url_2;
	let remote_dns_doh_host_2 = v.remote_dns_doh_host_2;
	let remote_dns_doh_ip_2 = v.remote_dns_doh_ip_2;
	let remote_dns_doh_port_2 = v.remote_dns_doh_port_2;
	let remote_dns_fake = v.remote_dns_fake || v.remote_fakedns;
	let dns_routing_mode = api.trim(sprintf('%s', v.dns_routing_mode ?? ''));
	if (dns_routing_mode === '') dns_routing_mode = api.trim(sprintf('%s', api.uci_get_c('@global[0]', 'dns_routing_mode') ?? ''));
	if (dns_routing_mode !== 'realip' && dns_routing_mode !== 'fakeip' && dns_routing_mode !== 'legacy') {
		dns_routing_mode = (remote_dns_fake === '1' || remote_dns_fake === true) ? 'fakeip' : 'realip';
	}
	let _active_node = api.trim(sprintf('%s', api.uci_get_c('@global[0]', 'node') ?? ''));
	let _cfg_node = (node_id && node_id !== '') ? node_id : _active_node;
	if (_cfg_node === 'rulenode_fakeip' && dns_routing_mode === 'realip') {
		dns_routing_mode = 'fakeip';
	} else if ((_cfg_node === 'rulenode' || _cfg_node === 'rulenode_proxy_all' || _cfg_node === 'rulenode_direct_all') && dns_routing_mode === 'fakeip') {
		dns_routing_mode = 'realip';
	}
	let dns_parallel_cfg = (_cfg_node !== '') ? api.uci_get_c(_cfg_node, 'dns_parallel_query') : null;
	if (dns_parallel_cfg == null || dns_parallel_cfg === '') dns_parallel_cfg = v.dns_parallel_query;
	let parallel_on = (dns_routing_mode !== 'legacy') && (dns_parallel_cfg == null || dns_parallel_cfg === '' || dns_parallel_cfg === '1' || dns_parallel_cfg === 1 || dns_parallel_cfg === true);
	let remote_dns_query_strategy = v.remote_dns_query_strategy || 'UseIPv4';
	let remote_dns_detour = v.remote_dns_detour;
	let remote_dns_client_ip = api.trim(sprintf('%s', v.remote_dns_client_ip ?? ''));
	let dns_cache = v.dns_cache;
	if (dns_cache == null || dns_cache === '') dns_cache = api.uci_get_c('@global_xray[0]', 'dns_cache');
	let dns_serve_stale = v.dns_serve_stale;
	if (dns_serve_stale == null || dns_serve_stale === '') dns_serve_stale = api.uci_get_c('@global_xray[0]', 'dns_serve_stale');
	let dns_serve_expired_ttl = v.dns_serve_expired_ttl;
	if (dns_serve_expired_ttl == null || dns_serve_expired_ttl === '') dns_serve_expired_ttl = api.uci_get_c('@global_xray[0]', 'dns_serve_expired_ttl');

	let inbounds = [];
	let sniffing_cfg = (_cfg_node !== '') ? api.uci_get_c(_cfg_node, 'sniffing') : null;
	let sniff_on = (sniffing_cfg == null || sniffing_cfg === '' || sniffing_cfg === '1' || sniffing_cfg === 1);
	let sniffing_override_dest = (_cfg_node !== '') ? api.uci_get_c(_cfg_node, 'sniffing_override_dest') : null;
	let sniff_override = sniff_on && (sniffing_override_dest === '1' || sniffing_override_dest === 1);
	let fake_on = (dns_routing_mode === 'fakeip') || (dns_routing_mode === 'legacy' && (remote_dns_fake === '1' || remote_dns_fake === true));
	let tcp_dest = fake_on ? ['http', 'tls', 'fakedns'] : ['http', 'tls'];
	let udp_dest = fake_on ? ['quic', 'fakedns'] : ['quic'];
	let socks_dest = fake_on ? ['http', 'tls', 'quic', 'fakedns'] : ['http', 'tls', 'quic'];
	let domains_excluded = get_domain_excluded(_cfg_node);
	let make_sniff = function(dest_arr) {
		let sn = { enabled: sniff_on || fake_on, destOverride: dest_arr, routeOnly: !sniff_override };
		if (length(domains_excluded) > 0) sn.domainsExcluded = domains_excluded;
		return sn;
	};
	let outbounds = [];
	let rules = [];
	let dns_servers = [];
	let dns_hosts = {};

	let hosts_cfg = api.uci_get_c('@global[0]', 'dns_hosts') || '';
	if (hosts_cfg !== '') {
		dns_hosts = parse_dns_host_lines(hosts_cfg);
	}

	// Inbounds
	if (local_socks_port && int(local_socks_port) > 0) {
		let s_in = {
			listen: local_socks_address,
			port: int(local_socks_port),
			protocol: 'socks',
			tag: 'socks-in',
			settings: { auth: 'noauth', udp: true },
			sniffing: make_sniff(socks_dest)
		};
		if (local_socks_username && local_socks_password) {
			s_in.settings.auth = 'password';
			s_in.settings.accounts = [{ user: local_socks_username, pass: local_socks_password }];
		}
		push(inbounds, s_in);
	}

	if (local_http_port && int(local_http_port) > 0) {
		let h_in = {
			listen: local_http_address,
			port: int(local_http_port),
			protocol: 'http',
			tag: 'http-in',
			settings: {},
			sniffing: make_sniff(tcp_dest)
		};
		if (local_http_username && local_http_password) {
			h_in.settings.accounts = [{ user: local_http_username, pass: local_http_password }];
		}
		push(inbounds, h_in);
	}

	if (redir_port && int(redir_port) > 0) {
		push(inbounds, {
			port: int(redir_port),
			protocol: 'tunnel',
			tag: 'redir_tcp',
			settings: { allowedNetwork: 'tcp', followRedirect: true },
			sniffing: make_sniff(tcp_dest),
			streamSettings: { sockopt: { tproxy: 'tproxy', mark: 255 } }
		});
		push(inbounds, {
			port: int(redir_port),
			protocol: 'tunnel',
			tag: 'redir_udp',
			settings: { allowedNetwork: 'udp', followRedirect: true },
			sniffing: make_sniff(udp_dest),
			streamSettings: { sockopt: { tproxy: 'tproxy', mark: 255 } }
		});
	}

	if (dns_listen_port && int(dns_listen_port) > 0) {
		push(inbounds, {
			listen: dns_listen_addr,
			port: int(dns_listen_port),
			protocol: 'tunnel',
			tag: 'dns-in',
			settings: { allowedNetwork: 'tcp,udp' }
		});
		push(rules, {
			type: 'field',
			inboundTag: ['dns-in'],
			outboundTag: 'dns-out'
		});
	}

	// Outbounds
	let node = node_id ? api.uci_get_c(node_id) : null;
	let added_tags = {};
	let default_tag = 'default';

	function add_node_outbound(nid, tag_name, visited) {
		if (!nid || nid === '' || nid === '_default' || nid === '_direct' || nid === '_blackhole')
			return (nid === '_direct') ? 'direct' : ((nid === '_blackhole') ? 'blackhole' : null);
		let t = tag_name || nid;
		if (exists(added_tags, t)) return t;
		let vmap = visited || {};
		if (exists(vmap, nid)) return null;
		vmap[nid] = true;
		let n_cfg = api.uci_get_c(nid);
		if (!n_cfg) return null;
		let proxy_tbl = null;
		let chain_mode = api.trim(sprintf('%s', n_cfg.chain_proxy ?? ''));
		if (chain_mode === '1' && n_cfg.preproxy_node && n_cfg.preproxy_node !== '' && n_cfg.preproxy_node !== nid) {
			let pre_tag = add_node_outbound(n_cfg.preproxy_node, 'preproxy_' + n_cfg.preproxy_node, vmap);
			if (pre_tag && pre_tag !== 'direct' && pre_tag !== 'blackhole') {
				proxy_tbl = { tag: pre_tag };
			}
		} else if (chain_mode === '2' && n_cfg.to_node && n_cfg.to_node !== '' && n_cfg.to_node !== nid) {
			// Landing proxy: current node (nid) is the front hop; to_node dials through front_tag and carries traffic under tag t
			let front_tag = 'front_' + nid;
			if (!exists(added_tags, front_tag)) {
				let front_ob = gen_outbound(flag, n_cfg, front_tag, null);
				if (front_ob) {
					if (wan_iface !== '' && front_ob.tag !== 'blackhole' && front_ob.protocol !== 'dns') {
						if (!front_ob.streamSettings) front_ob.streamSettings = {};
						if (!front_ob.streamSettings.sockopt) front_ob.streamSettings.sockopt = {};
						if (!front_ob.streamSettings.sockopt['interface'] && !front_ob.streamSettings.sockopt.dialerProxy)
							front_ob.streamSettings.sockopt['interface'] = wan_iface;
					}
					added_tags[front_tag] = true;
					push(outbounds, front_ob);
				}
			}
			if (exists(added_tags, front_tag) && !exists(vmap, n_cfg.to_node)) {
				let to_cfg = api.uci_get_c(n_cfg.to_node);
				if (to_cfg) {
					let land_ob = gen_outbound(flag, to_cfg, t, { tag: front_tag });
					if (land_ob) {
						added_tags[t] = true;
						push(outbounds, land_ob);
						return t;
					}
				}
			}
		}
		let ob = gen_outbound(flag, n_cfg, t, proxy_tbl);
		if (ob) {
			if (wan_iface !== '' && ob.tag !== 'blackhole' && ob.protocol !== 'dns') {
				if (!ob.streamSettings) ob.streamSettings = {};
				if (!ob.streamSettings.sockopt) ob.streamSettings.sockopt = {};
				if (!ob.streamSettings.sockopt['interface'] && !ob.streamSettings.sockopt.dialerProxy)
					ob.streamSettings.sockopt['interface'] = wan_iface;
			}
			added_tags[t] = true;
			push(outbounds, ob);
			return t;
		}
		return null;
	}

	if (node && node.protocol === '_shunt') {
		let def_node = node.default_node || '';
		if (def_node === '_direct') default_tag = 'direct';
		else if (def_node === '_blackhole') default_tag = 'blackhole';
		else if (def_node !== '') {
			let dt = add_node_outbound(def_node, 'default');
			if (dt) default_tag = dt;
		}

		let group_filter = null;
		let sg = api.trim(sprintf('%s', node.shunt_group ?? ''));
		if (sg !== '') {
			group_filter = {};
			let gs = split_nonempty(sg, ',');
			for (let i = 0; i < length(gs); i++) group_filter[gs[i]] = true;
		}

		let direct_domains = [];
		let remote_domains = [];
		let ordered_dns_groups = [];

		api.uci_foreach_c('shunt_rules', function(e) {
			if (!e || !e['.name']) return;
			if (group_filter && !exists(group_filter, e.group || '')) return;
			let r_name = e['.name'];
			let target_node = node[r_name] || '';
			if (!target_node || target_node === '') return;

			let out_tag = default_tag;
			if (target_node === '_direct') out_tag = 'direct';
			else if (target_node === '_blackhole') out_tag = 'blackhole';
			else if (target_node === '_default') out_tag = default_tag;
			else {
				let ot = add_node_outbound(target_node, 'shunt_' + r_name);
				if (ot) out_tag = ot;
			}

			let domains = split_nonempty(e.domain_list || '', '\n');
			let d_clean = [];
			for (let i = 0; i < length(domains); i++) {
				let dl = domains[i];
				let hc = index(dl, '#');
				if (hc >= 0) dl = substr(dl, 0, hc);
				dl = api.trim(dl);
				if (dl !== '') push(d_clean, dl);
			}
			let ips = split_nonempty(e.ip_list || '', '\n');
			let ip_clean = [];
			for (let i = 0; i < length(ips); i++) {
				let il = ips[i];
				let hc = index(il, '#');
				if (hc >= 0) il = substr(il, 0, hc);
				il = api.trim(il);
				if (il !== '') push(ip_clean, il);
			}

			let r_net = api.trim(sprintf('%s', e.network ?? ''));
			if (r_net === '' || r_net === 'all') r_net = 'tcp,udp';
			if (length(d_clean) > 0) {
				push(rules, { type: 'field', network: r_net, domain: d_clean, outboundTag: out_tag });
				if (out_tag === 'direct') {
					for (let i = 0; i < length(d_clean); i++) push(direct_domains, d_clean[i]);
					push(ordered_dns_groups, { kind: 'direct', domains: d_clean });
				} else if (out_tag !== 'blackhole') {
					for (let i = 0; i < length(d_clean); i++) push(remote_domains, d_clean[i]);
					push(ordered_dns_groups, { kind: 'remote', domains: d_clean });
				}
			}
			if (length(ip_clean) > 0) {
				push(rules, { type: 'field', network: r_net, ip: ip_clean, outboundTag: out_tag });
			}
		});

		if (default_tag === 'default' && !added_tags['default']) {
			// Fail closed instead of emitting dangling outboundTag: "default"
			if (fs.stderr) fs.stderr.write(sprintf('[NetworkDiversion] 警告：分流模式 [%s] 未选择有效的默认节点（default_node）或节点构建失败，默认出站已强制阻断（block）以防止流量泄漏，请前往「分流模式」检查配置。\n', node_id || 'unknown'));
			added_tags['default'] = true;
			push(outbounds, { protocol: 'freedom', settings: { firewall: [ { action: 'block' } ] }, tag: 'default' });
		}

		// Make sure default outbound is first if not direct/blackhole
		if (default_tag === 'default' && length(outbounds) > 0) {
			let def_idx = -1;
			for (let i = 0; i < length(outbounds); i++) {
				if (outbounds[i].tag === 'default') { def_idx = i; break; }
			}
			if (def_idx > 0) {
				let d_ob = outbounds[def_idx];
				splice(outbounds, def_idx, 1);
				unshift(outbounds, d_ob);
			}
		}

		// Store domains on local vars for DNS server matching
		if (length(direct_domains) > 0) v._direct_domains = direct_domains;
		if (length(remote_domains) > 0) v._remote_domains = remote_domains;
		if (length(ordered_dns_groups) > 0) v._ordered_dns_groups = ordered_dns_groups;
	} else if (node) {
		let dt = add_node_outbound(node_id, 'default');
		if (!dt) {
			// Never silently fall back to direct when a proxy node fails to build
			if (fs.stderr) fs.stderr.write(sprintf('[NetworkDiversion] 警告：代理节点 [%s] 构建失败，默认出站已强制阻断（block）以防止流量泄漏，请检查节点参数是否完整。\n', node_id || 'unknown'));
			added_tags['default'] = true;
			push(outbounds, { protocol: 'freedom', settings: { firewall: [ { action: 'block' } ] }, tag: 'default' });
		}
	}

	// Always include direct, blackhole, dns-out
	let direct_sockopt = { mark: 255 };
	if (wan_iface !== '') direct_sockopt['interface'] = wan_iface;
	push(outbounds, {
		protocol: 'freedom',
		tag: 'direct',
		streamSettings: { sockopt: direct_sockopt }
	});
	push(outbounds, {
		protocol: 'freedom',
		settings: { firewall: [ { action: 'block' } ] },
		tag: 'blackhole'
	});
	push(outbounds, {
		protocol: 'dns',
		tag: 'dns-out'
	});

	// DNS Servers
	let direct_tag = 'direct-dns';
	let remote_tag = 'remote-dns';
	let default_is_direct = (default_tag === 'direct' || default_tag === 'blackhole');

	let set_doh_host_ips = function(host, ip_str) {
		if (!host || !ip_str || host === ip_str || api.is_ip(host)) return;
		let parts = split_nonempty(ip_str, ',');
		let clean = [];
		for (let i = 0; i < length(parts); i++) {
			let ip = api.trim(parts[i]);
			if (ip !== '') push(clean, ip);
		}
		if (length(clean) === 1) dns_hosts[host] = clean[0];
		else if (length(clean) > 1) dns_hosts[host] = clean;
	};

	let mk_direct_1 = function() {
		if (direct_dns_udp_server && direct_dns_udp_server !== '') {
			return build_dns_server_entry(direct_tag, direct_dns_udp_server, direct_dns_udp_port || 53, direct_dns_query_strategy);
		} else if (direct_dns_tcp_server && direct_dns_tcp_server !== '') {
			let h = api.is_ipv6(direct_dns_tcp_server) ? api.get_ipv6_full(direct_dns_tcp_server) : direct_dns_tcp_server;
			let p = parse_port_int(direct_dns_tcp_port, 53);
			return build_dns_server_entry(direct_tag, sprintf('tcp://%s:%d', h, p), null, direct_dns_query_strategy);
		} else if (direct_dns_doh_url && direct_dns_doh_url !== '') {
			set_doh_host_ips(direct_dns_doh_host, direct_dns_doh_ip);
			return build_dns_server_entry(direct_tag, direct_dns_doh_url, direct_dns_doh_port || 443, direct_dns_query_strategy);
		}
		return null;
	};

	let mk_direct_2 = function() {
		if (direct_dns_udp_server_2 && direct_dns_udp_server_2 !== '') {
			return build_dns_server_entry(direct_tag + '-2', direct_dns_udp_server_2, direct_dns_udp_port_2 || 53, direct_dns_query_strategy);
		} else if (direct_dns_tcp_server_2 && direct_dns_tcp_server_2 !== '') {
			let h2 = api.is_ipv6(direct_dns_tcp_server_2) ? api.get_ipv6_full(direct_dns_tcp_server_2) : direct_dns_tcp_server_2;
			let p2 = parse_port_int(direct_dns_tcp_port_2, 53);
			return build_dns_server_entry(direct_tag + '-2', sprintf('tcp://%s:%d', h2, p2), null, direct_dns_query_strategy);
		} else if (direct_dns_doh_url_2 && direct_dns_doh_url_2 !== '') {
			set_doh_host_ips(direct_dns_doh_host_2, direct_dns_doh_ip_2);
			return build_dns_server_entry(direct_tag + '-2', direct_dns_doh_url_2, direct_dns_doh_port_2 || 443, direct_dns_query_strategy);
		}
		return null;
	};

	let mk_remote_1 = function() {
		if (remote_dns_udp_server && remote_dns_udp_server !== '') {
			return build_dns_server_entry(remote_tag, remote_dns_udp_server, remote_dns_udp_port || 53, remote_dns_query_strategy);
		} else if (remote_dns_tcp_server && remote_dns_tcp_server !== '') {
			let rh = api.is_ipv6(remote_dns_tcp_server) ? api.get_ipv6_full(remote_dns_tcp_server) : remote_dns_tcp_server;
			let rp = parse_port_int(remote_dns_tcp_port, 53);
			return build_dns_server_entry(remote_tag, sprintf('tcp://%s:%d', rh, rp), null, remote_dns_query_strategy);
		} else if (remote_dns_doh_url && remote_dns_doh_url !== '') {
			set_doh_host_ips(remote_dns_doh_host, remote_dns_doh_ip);
			return build_dns_server_entry(remote_tag, remote_dns_doh_url, remote_dns_doh_port || 443, remote_dns_query_strategy);
		}
		return null;
	};

	let mk_remote_2 = function() {
		if (remote_dns_udp_server_2 && remote_dns_udp_server_2 !== '') {
			return build_dns_server_entry(remote_tag + '-2', remote_dns_udp_server_2, remote_dns_udp_port_2 || 53, remote_dns_query_strategy);
		} else if (remote_dns_tcp_server_2 && remote_dns_tcp_server_2 !== '') {
			let rh2 = api.is_ipv6(remote_dns_tcp_server_2) ? api.get_ipv6_full(remote_dns_tcp_server_2) : remote_dns_tcp_server_2;
			let rp2 = parse_port_int(remote_dns_tcp_port_2, 53);
			return build_dns_server_entry(remote_tag + '-2', sprintf('tcp://%s:%d', rh2, rp2), null, remote_dns_query_strategy);
		} else if (remote_dns_doh_url_2 && remote_dns_doh_url_2 !== '') {
			set_doh_host_ips(remote_dns_doh_host_2, remote_dns_doh_ip_2);
			return build_dns_server_entry(remote_tag + '-2', remote_dns_doh_url_2, remote_dns_doh_port_2 || 443, remote_dns_query_strategy);
		}
		return null;
	};

	let push_direct = function(domains, expect_ips, skip_fb, final_q) {
		let ds = [mk_direct_1(), mk_direct_2()];
		let added = 0;
		for (let i = 0; i < length(ds); i++) {
			let e = ds[i];
			if (!e) continue;
			if (domains) e.domains = domains;
			if (expect_ips) e.expectIPs = expect_ips;
			if (skip_fb) e.skipFallback = true;
			if (final_q && parallel_on) e.finalQuery = true;
			push(dns_servers, e);
			added++;
		}
		return added;
	};

	let push_remote = function(domains, expect_ips, skip_fb, final_q, client_ip) {
		let rs = [mk_remote_1(), mk_remote_2()];
		let added = 0;
		for (let i = 0; i < length(rs); i++) {
			let e = rs[i];
			if (!e) continue;
			if (domains) e.domains = domains;
			if (expect_ips) e.expectIPs = expect_ips;
			if (skip_fb) e.skipFallback = true;
			if (final_q && parallel_on) e.finalQuery = true;
			if (client_ip && client_ip !== '') e.clientIp = client_ip;
			push(dns_servers, e);
			added++;
		}
		return added;
	};

	let d1_ok = (mk_direct_1() != null);
	let d2_ok = (mk_direct_2() != null);
	let r1_ok = (mk_remote_1() != null);
	let r2_ok = (mk_remote_2() != null);
	let has_direct = (d1_ok || d2_ok);
	let has_remote = (r1_ok || r2_ok);

	let filter_out_domain = function(arr, excluded) {
		if (!arr) return [];
		let out = [];
		for (let i = 0; i < length(arr); i++) {
			let d = arr[i];
			if (d !== excluded) push(out, d);
		}
		return out;
	};
	let dedup_domains = function(arr) {
		if (!arr || length(arr) === 0) return [];
		let seen = {};
		let out = [];
		for (let i = 0; i < length(arr); i++) {
			let d = arr[i];
			if (d && d !== '' && !exists(seen, d)) {
				seen[d] = true;
				push(out, d);
			}
		}
		return out;
	};
	let merged_dns_groups = [];
	let seen_dns_domains = {};
	let has_google_rule = false;
	if (v._ordered_dns_groups && length(v._ordered_dns_groups) > 0) {
		for (let gi = 0; gi < length(v._ordered_dns_groups); gi++) {
			let g = v._ordered_dns_groups[gi];
			if (!g || !g.domains) continue;
			let g_clean = [];
			for (let di = 0; di < length(g.domains); di++) {
				let dom = g.domains[di];
				if (!dom || dom === '' || dom === 'geosite:cn') continue;
				if (exists(seen_dns_domains, dom)) continue;
				seen_dns_domains[dom] = true;
				if (dom === 'geosite:google') has_google_rule = true;
				push(g_clean, dom);
			}
			if (length(g_clean) === 0) continue;
			if (length(merged_dns_groups) > 0 && merged_dns_groups[length(merged_dns_groups) - 1].kind === g.kind) {
				let last_d = merged_dns_groups[length(merged_dns_groups) - 1].domains;
				for (let di = 0; di < length(g_clean); di++) push(last_d, g_clean[di]);
			} else {
				push(merged_dns_groups, { kind: g.kind, domains: g_clean });
			}
		}
	}
	if (dns_routing_mode === 'realip') {
		// RealIP mode: DNS domain priority strictly follows shunt_rules order -> CN (expectIPs) -> !CN -> fallback
		if (default_is_direct) {
			// Direct-default mode (e.g. rulenode_direct_all): only explicit proxy rule domains go to remote DNS; fallback uses direct DNS.
			if (has_remote && v._remote_domains && length(v._remote_domains) > 0) {
				push_remote(dedup_domains(v._remote_domains), null, true, true, null);
			}
			if (has_direct) {
				push_direct(null, null, false, false);
			} else if (has_remote) {
				push_remote(null, null, false, false, null);
			}
		} else {
			for (let gi = 0; gi < length(merged_dns_groups); gi++) {
				let g = merged_dns_groups[gi];
				if (g.kind === 'direct' && has_direct) {
					push_direct(g.domains, null, true, true);
				} else if (g.kind === 'remote' && has_remote) {
					push_remote(g.domains, null, true, true, null);
				}
			}
			// Respect user shunt rules: do not unconditionally force geosite:google to remote.
			let is_proxy_all_mode = (_cfg_node === 'rulenode_proxy_all');
			if (has_direct && !is_proxy_all_mode) {
				push_direct(['geosite:cn'], ['geoip:cn'], true, false);
			}
			if (has_remote) {
				push_remote(['geosite:geolocation-!cn'], ['!geoip:cn'], true, false, null);
				if (remote_dns_client_ip !== '') {
					push_remote(null, ['geoip:cn'], false, false, remote_dns_client_ip);
				}
				push_remote(null, null, false, false, null);
			} else if (has_direct) {
				push_direct(null, null, false, false);
			}
		}
	} else if (dns_routing_mode === 'fakeip') {
		// FakeIP mode: preserve shunt_rules order (remote -> fakedns, direct -> direct DNS) -> CN (expectIPs) -> FakeDNS fallback
		if (!default_is_direct) {
			for (let gi = 0; gi < length(merged_dns_groups); gi++) {
				let g = merged_dns_groups[gi];
				if (g.kind === 'direct' && has_direct) {
					push_direct(g.domains, null, true, true);
				} else if (g.kind === 'remote') {
					push(dns_servers, { address: 'fakedns', queryStrategy: remote_dns_query_strategy, domains: g.domains });
				}
			}
			if (has_direct) {
				push_direct(['geosite:cn'], ['geoip:cn'], true, false);
			}
		}
		let fd_srv = { address: 'fakedns', queryStrategy: remote_dns_query_strategy };
		if (default_is_direct && v._remote_domains) fd_srv.domains = v._remote_domains;
		push(dns_servers, fd_srv);
		if (has_remote) {
			push_remote(null, null, false, false, remote_dns_client_ip !== '' ? remote_dns_client_ip : null);
		} else if (has_direct) {
			push_direct(null, null, false, false);
		}
	} else {
		// Legacy mode: original behavior preserved
		if (has_direct) {
			push_direct((!default_is_direct && v._direct_domains) ? v._direct_domains : null, null, (!default_is_direct && v._direct_domains) ? true : false, false);
		}
		if (remote_dns_fake === '1' || remote_dns_fake === true) {
			let fd_srv = { address: 'fakedns', queryStrategy: remote_dns_query_strategy };
			if (default_is_direct && v._remote_domains) fd_srv.domains = v._remote_domains;
			push(dns_servers, fd_srv);
		}
		if (has_remote) {
			push_remote((default_is_direct && v._remote_domains) ? v._remote_domains : null, null, (default_is_direct && v._remote_domains) ? true : false, false, remote_dns_client_ip !== '' ? remote_dns_client_ip : null);
		}
	}

	// Fallback DNS server if none configured
	if (length(dns_servers) === 0) {
		push(dns_servers, 'localhost');
	}

	// DNS routing outbound rules (must precede shunt rules so DNS queries are never hijacked by IP/domain rules)
	let dns_out_rules = [];
	if (has_direct) {
		let dtags = [];
		if (d1_ok) push(dtags, direct_tag);
		if (d2_ok) push(dtags, direct_tag + '-2');
		push(dns_out_rules, { type: 'field', inboundTag: dtags, outboundTag: 'direct' });
	}
	if (has_remote) {
		let rtags = [];
		if (r1_ok) push(rtags, remote_tag);
		if (r2_ok) push(rtags, remote_tag + '-2');
		let r_out = default_tag;
		if (remote_dns_detour === 'direct' || default_tag === 'direct') {
			r_out = 'direct';
		} else if (default_tag === 'blackhole') {
			r_out = 'direct';
			for (let ob in outbounds) {
				if (ob && ob.tag && substr(ob.tag, 0, 6) === 'shunt_' && ob.tag !== 'direct' && ob.tag !== 'blackhole') {
					r_out = ob.tag;
					break;
				}
			}
		}
		push(dns_out_rules, { type: 'field', inboundTag: rtags, outboundTag: r_out });
	}
	if (length(dns_out_rules) > 0) {
		let ins_idx = 0;
		for (let i = 0; i < length(rules); i++) {
			if (rules[i].outboundTag === 'dns-out') { ins_idx = i + 1; break; }
		}
		for (let i = length(dns_out_rules) - 1; i >= 0; i--) {
			splice(rules, ins_idx, 0, dns_out_rules[i]);
		}
	}

	// Explicit final catch-all rule so unmatched traffic always goes to default_tag
	if (default_tag && default_tag !== '' && (default_tag === 'direct' || default_tag === 'blackhole' || exists(added_tags, default_tag))) {
		push(rules, { type: 'field', network: 'tcp,udp', outboundTag: default_tag });
	}

	let global_dns_query_strategy = (direct_dns_query_strategy === remote_dns_query_strategy)
		? direct_dns_query_strategy
		: 'UseIP';

	let disable_cache = (dns_cache === '0' || dns_cache === 0 || dns_cache === false);
	let serve_stale_on = (!disable_cache) && (dns_serve_stale === '1' || dns_serve_stale === 1 || dns_serve_stale === true);
	let serve_expired_ttl = int(dns_serve_expired_ttl || 0);
	if (serve_expired_ttl < 0) serve_expired_ttl = 0;

	let dns_cfg = {
		hosts: dns_hosts,
		servers: dns_servers,
		queryStrategy: global_dns_query_strategy,
		disableCache: disable_cache
	};
	if (serve_stale_on) {
		dns_cfg.serveStale = true;
		dns_cfg.serveExpiredTTL = serve_expired_ttl;
	}
	if (parallel_on) {
		dns_cfg.enableParallelQuery = true;
	}

	let has_local_proxy_in = ((local_socks_port && int(local_socks_port) > 0) || (local_http_port && int(local_http_port) > 0));
	let effective_domain_strategy = (node && node.domainStrategy && node.domainStrategy !== '') ? node.domainStrategy : 'IPOnDemand';
	let dns_redirect_cfg = api.uci_get_c('@global[0]', 'dns_redirect');
	let dns_redirect_on = (dns_redirect_cfg == null || dns_redirect_cfg === '' || dns_redirect_cfg === '1' || dns_redirect_cfg === 1);
	if (dns_routing_mode === 'realip' && dns_redirect_on) {
		if (!has_local_proxy_in) {
			effective_domain_strategy = 'AsIs';
		} else if (effective_domain_strategy === 'AsIs' || effective_domain_strategy === '') {
			effective_domain_strategy = (node && node.domainStrategy === 'AsIs') ? 'AsIs' : 'IPIfNonMatch';
		}
	} else if (dns_routing_mode === 'fakeip' && (effective_domain_strategy === 'AsIs' || effective_domain_strategy === '')) {
		effective_domain_strategy = 'IPIfNonMatch';
	}

	let config = {
		log: { loglevel: loglevel },
		inbounds: inbounds,
		outbounds: outbounds,
		dns: dns_cfg,
		routing: {
			domainStrategy: effective_domain_strategy,
			domainMatcher: (node && node.domainMatcher && node.domainMatcher !== '') ? node.domainMatcher : 'hybrid',
			rules: rules
		}
	};

	let bal_enabled = (api.uci_get_c('@global_xray[0]', 'balancer_enabled') === '1');
	if (bal_enabled) {
		let bal_nodes_raw = api.uci_get_c('@global_xray[0]', 'balancer_nodes');
		let bal_node_ids = [];
		if (type(bal_nodes_raw) === 'array') {
			for (let i = 0; i < length(bal_nodes_raw); i++) {
				let nid = api.trim(sprintf('%s', bal_nodes_raw[i]));
				if (nid !== '') push(bal_node_ids, nid);
			}
		} else if (bal_nodes_raw != null && api.trim(sprintf('%s', bal_nodes_raw)) !== '') {
			bal_node_ids = split_nonempty(replace(sprintf('%s', bal_nodes_raw), /\s+/g, ','), ',');
		}
		let bal_selectors = [];
		let seen_sel = {};
		for (let i = 0; i < length(bal_node_ids); i++) {
			let nid = bal_node_ids[i];
			let bt = add_node_outbound(nid, 'bal_' + nid);
			if (bt && bt !== 'direct' && bt !== 'blackhole' && !exists(seen_sel, bt)) {
				seen_sel[bt] = true;
				push(bal_selectors, bt);
			}
		}
		if (length(bal_selectors) > 0) {
			let bal_strategy = api.trim(sprintf('%s', api.uci_get_c('@global_xray[0]', 'balancer_strategy') ?? 'leastPing'));
			if (bal_strategy !== 'leastPing' && bal_strategy !== 'leastLoad' && bal_strategy !== 'roundRobin') {
				bal_strategy = 'leastPing';
			}
			let bal_url = api.trim(sprintf('%s', api.uci_get_c('@global_xray[0]', 'balancer_probe_url') ?? ''));
			if (bal_url === '') bal_url = 'https://www.gstatic.com/generate_204';
			let bal_interval = api.trim(sprintf('%s', api.uci_get_c('@global_xray[0]', 'balancer_interval') ?? ''));
			if (bal_interval === '') bal_interval = '30s';
			let bal_obj = {
				tag: 'nd-auto-balancer',
				selector: bal_selectors,
				strategy: { type: bal_strategy }
			};
			let bal_fb = api.trim(sprintf('%s', api.uci_get_c('@global_xray[0]', 'balancer_fallback') ?? ''));
			if (bal_fb === 'direct' || bal_fb === '_direct') {
				bal_obj.fallbackTag = 'direct';
			} else if (bal_fb !== '') {
				let ft = add_node_outbound(bal_fb, 'bal_fb_' + bal_fb);
				if (ft && ft !== 'blackhole') bal_obj.fallbackTag = ft;
			}
			config.routing.balancers = [ bal_obj ];
			config.burstObservatory = {
				subjectSelector: bal_selectors,
				pingConfig: {
					destination: bal_url,
					interval: bal_interval,
					sampling: 2,
					timeout: '5s'
				}
			};
			// Route default proxy traffic through the balancer instead of single default_tag
			if (default_tag && default_tag !== '' && default_tag !== 'direct' && default_tag !== 'blackhole') {
				for (let i = 0; i < length(config.routing.rules); i++) {
					let r = config.routing.rules[i];
					if (r && r.outboundTag === default_tag) {
						delete r.outboundTag;
						r.balancerTag = 'nd-auto-balancer';
					}
				}
			}
		}
	}

	if (fake_on) {
		if (remote_dns_query_strategy === 'UseIPv6') {
			config.fakedns = [
				{ ipPool: '2001:2::/48', poolSize: 65535 }
			];
		} else if (remote_dns_query_strategy === 'UseIP') {
			config.fakedns = [
				{ ipPool: '198.18.0.0/15', poolSize: 65535 },
				{ ipPool: '2001:2::/48', poolSize: 65535 }
			];
		} else {
			config.fakedns = [
				{ ipPool: '198.18.0.0/15', poolSize: 65535 }
			];
		}
	}

	return sprintf('%2J\n', config);
}

function gen_proto_config(var_obj) {
	let v = var_obj || {};
	let local_http_address = v.local_http_address || '0.0.0.0';
	let local_http_port = parse_port_int(v.local_http_port, 1081);
	let local_http_username = v.local_http_username;
	let local_http_password = v.local_http_password;
	let server_address = v.server_address || '127.0.0.1';
	let server_port = parse_port_int(v.server_port, 1080);
	let server_username = v.server_username;
	let server_password = v.server_password;

	let http_in = {
		listen: local_http_address,
		port: local_http_port,
		protocol: 'http',
		tag: 'http-in',
		settings: {}
	};
	if (local_http_username && local_http_password) {
		http_in.settings.accounts = [{ user: local_http_username, pass: local_http_password }];
	}

	let srv = { address: server_address, port: server_port };
	if (server_username && server_password) {
		srv.user = server_username;
		srv.pass = server_password;
	}

	let config = {
		log: { loglevel: 'warning' },
		inbounds: [http_in],
		outbounds: [
			{
				protocol: 'socks',
				tag: 'proxy',
				settings: srv
			},
			{
				protocol: 'freedom',
				tag: 'direct',
				streamSettings: { sockopt: { mark: 255 } }
			}
		],
		routing: {
			domainStrategy: 'AsIs',
			rules: [{ type: 'field', inboundTag: ['http-in'], outboundTag: 'proxy' }]
		}
	};

	return sprintf('%2J\n', config);
}

// CLI entry point
if (length(ARGV) > 0) {
	let fn = ARGV[0];
	let arg_obj = null;
	if (length(ARGV) > 1 && ARGV[1] !== '') {
		let raw_arg = ARGV[1];
		if (raw_arg === '-') {
			raw_arg = fs.stdin.read('all') || '';
		} else if (substr(raw_arg, 0, 1) === '@') {
			raw_arg = fs.readfile(substr(raw_arg, 1)) || '';
		}
		try {
			arg_obj = json(raw_arg);
		} catch (e) {
			arg_obj = null;
		}
	}
	if (fn === 'gen_config') {
		print(gen_config(arg_obj));
	} else if (fn === 'gen_proto_config') {
		print(gen_proto_config(arg_obj));
	}
}
