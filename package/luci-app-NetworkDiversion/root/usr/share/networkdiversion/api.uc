#!/usr/bin/env ucode
'use strict';

import { cursor } from 'uci';
import * as fs from 'fs';

const appname = 'networkdiversion';
const TMP_PATH = '/tmp/etc/' + appname;
const TMP_BIN_PATH = TMP_PATH + '/bin';
const TMP_IFACE_PATH = TMP_PATH + '/iface';
const CACHE_PATH = '/tmp/etc/' + appname + '_tmp';
const LOG_FILE = '/tmp/log/' + appname + '.log';

function gh_release_url(self) {
	return 'https://api.github.com/repos/' + self.repo + '/releases/latest';
}
function gh_pre_release_url(self) {
	return 'https://api.github.com/repos/' + self.repo + '/releases?per_page=1';
}
const com = {
	order: ['geoview', 'xray'],
	xray: {
		name: 'Xray',
		repo: 'XTLS/Xray-core',
		get_url: gh_release_url,
		cmd_version: "version 2>/dev/null | awk 'NR==1 {print $2}'",
		zipped: true,
		default_path: '/usr/bin/xray',
		match_fmt_str: 'linux-%s',
		file_tree: { x86_64: '64', amd64: '64', x86: '32', aarch64: 'arm64-v8a', arm64: 'arm64-v8a', mips: 'mips32', mipsel: 'mips32le', mips64el: 'mips64le' }
	},
	geoview: {
		name: 'Geoview',
		repo: 'snowie2000/geoview',
		get_url: gh_release_url,
		cmd_version: "-version 2>/dev/null | awk 'NR==1 && $1==\"Geoview\" {print $2}'",
		zipped: false,
		default_path: '/usr/bin/geoview',
		match_fmt_str: 'linux-%s',
		file_tree: { mipsel: 'mipsle', mips64el: 'mips64le' }
	}
};

const DEFAULT_FILE_TREE = {
	x86_64: 'amd64',
	amd64: 'amd64',
	x86: '386',
	aarch64: 'arm64',
	arm64: 'arm64',
	rockchip: 'arm64',
	mips: 'mips',
	mips64: 'mips64',
	mipsel: 'mipsel',
	mips64el: 'mips64el',
	armv5: 'arm.*5',
	armv6: 'arm.*6[^4]*',
	armv7: 'arm.*7',
	armv8: 'arm64',
	riscv64: 'riscv64'
};

function sq(s) {
	return "'" + replace(sprintf('%s', s ?? ''), /'/g, "'\\''") + "'";
}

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
		if (idx < 0) {
			push(out, rest);
			break;
		}
		push(out, substr(rest, 0, idx));
		rest = substr(rest, idx + slen);
	}
	return out;
}

function cmd_out(cmd) {
	let p = fs.popen(cmd, 'r');
	if (!p) return '';
	let out = p.read('all') || '';
	p.close();
	return trim(out);
}

function now_str() {
	let t = localtime();
	return sprintf('%04d-%02d-%02d %02d:%02d:%02d',
		t.year, t.mon, t.mday, t.hour, t.min, t.sec);
}

function log(level, msg) {
	let lv = int(level || 0);
	let indent = '';
	if (lv >= 1) {
		for (let i = 0; i < lv; i++) indent += '  ';
		indent += '- ';
	}
	let ts = now_str();
	fs.mkdir('/tmp/log');
	let f = fs.open(LOG_FILE, 'a');
	if (f) {
		f.write(sprintf('%s: %s%s\n', ts, indent, sprintf('%s', msg ?? '')));
		f.close();
	}
}

function uci_get_c(section, option) {
	let u = cursor();
	if (option == null) return u.get_all(appname, section);
	return u.get(appname, section, option);
}

function uci_get_s(section, option) {
	return uci_get_c(section, option);
}

function uci_foreach_c(stype, fn) {
	let u = cursor();
	u.foreach(appname, stype, fn);
}

function is_file(path) {
	if (!path) return false;
	let st = fs.stat(path);
	return st != null && st.type === 'file';
}

function is_dir(path) {
	if (!path) return false;
	let st = fs.stat(path);
	return st != null && st.type === 'directory';
}

function chmod_755(file) {
	if (file && fs.access(file))
		system('chmod 755 ' + sq(file) + ' 2>/dev/null');
}

function clone(org) {
	if (type(org) === 'array') {
		let res = [];
		for (let i = 0; i < length(org); i++) push(res, clone(org[i]));
		return res;
	}
	if (type(org) === 'object') {
		let res = {};
		let ks = keys(org);
		for (let i = 0; i < length(ks); i++) {
			let k = ks[i];
			res[k] = clone(org[k]);
		}
		return res;
	}
	return org;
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

function is_ipv4(val) {
	if (!val) return false;
	let s = trim(val);
	let parts = split(s, '.');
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
	if (match(s, /:::/) ) return false;
	let first_dbl = index(s, '::');
	if (first_dbl >= 0 && index(substr(s, first_dbl + 2), '::') >= 0) return false;
	let halves = split(s, '::');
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

function is_ip(val) {
	if (!val) return false;
	let s = lc(trim(val));
	let m = match(s, /^\[([^\]]+)\]$/);
	if (m) s = m[1];
	return is_ipv4(s) || is_ipv6(s);
}

function is_port(val) {
	if (val == null) return false;
	let s = trim(sprintf('%s', val));
	if (!match(s, /^[0-9]+$/)) return false;
	let n = int(s);
	return n >= 1 && n <= 65535;
}

function get_ipv6_only(val) {
	if (!val) return '';
	let s = trim(val);
	let m = match(s, /^\[([^\]]+)\]$/);
	let inner = m ? m[1] : s;
	return is_ipv6(inner) ? inner : '';
}

function get_ipv6_full(val) {
	if (!is_ipv6(val)) return '';
	let s = trim(val);
	if (match(s, /^\[.*\]$/)) return s;
	return '[' + s + ']';
}

function get_domain_from_url(url) {
	if (!url) return '';
	let m = match(sprintf('%s', url), /\/\/([^\/]+)/);
	return m ? m[1] : sprintf('%s', url);
}

function parseDNS(dns) {
	if (!dns) return null;
	let s = trim(dns);
	let m6 = match(s, /^\[([^\]]+)\]:([0-9]+)$/);
	if (m6 && is_ipv6(m6[1]) && is_port(m6[2]))
		return [m6[1], m6[2]];
	if (is_ipv6(s))
		return [get_ipv6_only(s), '53'];
	let m4 = match(s, /^([^:]+):([^:]+)$/);
	if (m4 && is_ipv4(m4[1]) && is_port(m4[2]))
		return [m4[1], m4[2]];
	return [s, '53'];
}

function get_new_port(start_port, protocol) {
	let sp = sprintf('%s', start_port ?? 'auto');
	let proto = sprintf('%s', protocol ?? 'tcp');
	return cmd_out(sprintf('. /usr/share/%s/utils.sh ; get_new_port %s %s', appname, sq(sp), sq(proto)));
}

function get_socks_port_by_cache(node_id) {
	return cmd_out(sprintf('. /usr/share/%s/utils.sh ; get_cache_var %s', appname, sq('SOCKS_PORT_' + node_id)));
}

function set_socks_port_to_cache(node_id, v) {
	system(sprintf('. /usr/share/%s/utils.sh ; set_cache_var %s %s', appname, sq('SOCKS_PORT_' + node_id), sq(v)));
}

function base64Decode(text) {
	if (!text) return '';
	let s = sprintf('%s', text);
	return cmd_out(sprintf('printf %s | base64 -d 2>/dev/null', sq(s)));
}

function base64Encode(text) {
	if (!text) return '';
	let s = sprintf('%s', text);
	return cmd_out(sprintf('printf %s | base64 2>/dev/null | tr -d "\\n"', sq(s)));
}

function cacheFileCompareToLogic(file, str) {
	if (!file) return false;
	let old = fs.readfile(file);
	if (old === str) return false;
	let dir = replace(file, /\/[^\/]+$/, '');
	if (dir && dir !== file) system('mkdir -p ' + sq(dir));
	let tmp_f = file + '.tmp';
	let written = fs.writefile(tmp_f, str);
	if (written === null || written === false) {
		system('rm -f ' + sq(tmp_f));
		return false;
	}
	if (system(sprintf('mv -f %s %s >/dev/null 2>&1', sq(tmp_f), sq(file))) !== 0) {
		system('rm -f ' + sq(tmp_f));
		return false;
	}
	return true;
}

function parseURL(url_str) {
	if (!url_str) return null;
	let s = trim(url_str);
	let res = { scheme: '', user: '', password: '', host: '', port: '', path: '/', query: {}, fragment: '' };
	let m_frag = match(s, /^([^#]*)#(.*)$/);
	if (m_frag) { s = m_frag[1]; res.fragment = m_frag[2]; }
	let m_q = match(s, /^([^?]*)\?(.*)$/);
	if (m_q) {
		s = m_q[1];
		let pairs = split(m_q[2], '&');
		for (let i = 0; i < length(pairs); i++) {
			let kv = split(pairs[i], '=');
			if (kv[0] !== '') res.query[kv[0]] = (length(kv) > 1) ? kv[1] : '';
		}
	}
	let m_sch = match(s, /^([a-zA-Z][a-zA-Z0-9+.-]*):\/\/(.*)$/);
	if (m_sch) { res.scheme = lc(m_sch[1]); s = m_sch[2]; }
	let slash = index(s, '/');
	let authority = s;
	if (slash >= 0) {
		authority = substr(s, 0, slash);
		res.path = substr(s, slash);
	}
	let at = rindex(authority, '@');
	if (at >= 0) {
		let ui = substr(authority, 0, at);
		authority = substr(authority, at + 1);
		let colon = index(ui, ':');
		if (colon >= 0) {
			res.user = substr(ui, 0, colon);
			res.password = substr(ui, colon + 1);
		} else {
			res.user = ui;
		}
	}
	let m_h6 = match(authority, /^\[([^\]]+)\](:([0-9]+))?$/);
	if (m_h6) {
		res.host = m_h6[1];
		res.port = m_h6[3] || '';
	} else {
		let colon = rindex(authority, ':');
		if (colon >= 0) {
			res.host = substr(authority, 0, colon);
			res.port = substr(authority, colon + 1);
		} else {
			res.host = authority;
		}
	}
	return res;
}

function parse_realm_uri(uri) {
	return parseURL(uri);
}

function format_go_time(input, def_val) {
	if (input == null || trim(sprintf('%s', input)) === '')
		return def_val || '';
	let s = trim(sprintf('%s', input));
	if (match(s, /^[0-9]+$/)) return s + 's';
	return s;
}

function sha256_sb_xray(str) {
	if (!str) return '';
	let s = trim(str);
	if (match(s, /^[0-9a-fA-F:]{64,}$/)) return lc(replace(s, /:/g, ''));
	return s;
}

function ver_parts(v) {
	let s = replace(sprintf('%s', v ?? ''), /^[^0-9]*/, '');
	let m = match(s, /^([0-9]+(\.[0-9]+)*)/);
	if (!m) return [];
	let arr = split(m[1], '.');
	let out = [];
	for (let i = 0; i < length(arr); i++) push(out, int(arr[i]));
	return out;
}

function compare_versions(ver1, comp, ver2) {
	if (!ver1 && !ver2) return false;
	let a = ver_parts(ver1);
	let b = ver_parts(ver2);
	let n = length(a) > length(b) ? length(a) : length(b);
	let cmp = 0;
	for (let i = 0; i < n; i++) {
		let av = (i < length(a)) ? a[i] : 0;
		let bv = (i < length(b)) ? b[i] : 0;
		if (av < bv) { cmp = -1; break; }
		if (av > bv) { cmp = 1; break; }
	}
	if (comp === '<') return cmp < 0;
	if (comp === '<=') return cmp <= 0;
	if (comp === '>') return cmp > 0;
	if (comp === '>=') return cmp >= 0;
	if (comp === '==' || comp === '=') return cmp === 0;
	if (comp === '~=' || comp === '!=') return cmp !== 0;
	return false;
}

function get_batch_nodes(node) {
	if (!node) return [];
	let target_group = trim(sprintf('%s', node.node_group ?? ''));
	let out = [];
	uci_foreach_c('nodes', function(s) {
		if (!s || !s['.name']) return;
		if (s.type === 'Xray' && s.protocol === '_shunt') return;
		if (target_group !== '' && s.group !== target_group) return;
		push(out, s['.name']);
	});
	return out;
}

function get_socks_backup_nodes(id) {
	let sid = trim(sprintf('%s', id ?? ''));
	if (sid === '') return '';
	let socks = uci_get_c(sid);
	if (!socks) return '';
	let nodes = [];
	if (socks.backup_node_add_mode === 'batch') {
		nodes = get_batch_nodes({
			node_group: socks.backup_node_group,
			node_match_rule: socks.backup_node_match_rule
		});
	} else if (type(socks.autoswitch_backup_node) === 'array') {
		nodes = socks.autoswitch_backup_node;
	} else if (socks.autoswitch_backup_node) {
		nodes = [socks.autoswitch_backup_node];
	}
	let backup_nodes = [];
	let seen = {};
	for (let i = 0; i < length(nodes); i++) {
		let v = nodes[i];
		if (v && v !== socks.node && !exists(seen, v)) {
			seen[v] = true;
			push(backup_nodes, v);
		}
	}
	return join(' ', backup_nodes);
}

function get_app_path(app_name) {
	let entry = com[app_name];
	if (!entry) return '';
	let def_path = entry.default_path || ('/usr/bin/' + app_name);
	let key = replace(app_name, /-/g, '_') + '_file';
	let val = uci_get_c('@global_app[0]', key);
	return (val && trim(val) !== '') ? trim(val) : def_path;
}

function get_app_version(app_name, file) {
	let entry = com[app_name];
	if (!entry) return '';
	let bin = (file && file !== '') ? file : get_app_path(app_name);
	if (!bin || !fs.access(bin)) return '';
	chmod_755(bin);
	return cmd_out(sprintf('%s %s', sq(bin), entry.cmd_version));
}

function get_free_space(dir) {
	let out = cmd_out(sprintf('df -k %s 2>/dev/null | awk \'NR==2 {print $4}\'', sq(dir)));
	return out !== '' ? int(out) : 0;
}

function get_file_space(file) {
	let st = fs.stat(file);
	let bytes = (st && st.size != null) ? int(st.size) : 0;
	return int((bytes + 1023) / 1024);
}

function get_final_dir(path) {
	let d = replace(path, /\/[^\/]+$/, '');
	return (d !== '' && d !== path) ? d : '/';
}

function auto_get_arch() {
	let arch = cmd_out('uname -m');
	let owrt = cmd_out('. /etc/os-release 2>/dev/null; echo "$OPENWRT_ARCH"');
	if (arch === 'mips' && owrt && index(owrt, 'mipsel') >= 0) arch = 'mipsel';
	if (arch === 'armv7l') arch = 'armv7';
	if (arch === 'armv6l') arch = 'armv6';
	return trim(arch);
}

function curl_fetch(url, out_file, timeout_s) {
	let t = timeout_s || 30;
	let cmd;
	if (out_file) {
		cmd = sprintf('curl -sSL --proto "=http,https" --proto-redir "=http,https" -m %d --connect-timeout 15 --speed-limit 51200 --speed-time 15 -A "Mozilla/5.0" -o %s -w "%%{http_code}" %s 2>/dev/null',
			t, sq(out_file), sq(url));
	} else {
		cmd = sprintf('curl -sSL --proto "=http,https" --proto-redir "=http,https" -m %d --connect-timeout 15 -A "Mozilla/5.0" %s 2>/dev/null', t, sq(url));
	}
	return cmd_out(cmd);
}

function verify_sha256(file, digest) {
	if (!digest) return true;
	let want = lc(trim(replace(sprintf('%s', digest), /^sha256:/, '')));
	if (want === '') return true;
	let got = lc(cmd_out(sprintf('sha256sum %s 2>/dev/null | awk \'{print $1}\'', sq(file))));
	return got !== '' && got === want;
}

function curl_fetch_with_status(url, timeout_s) {
	let t = timeout_s || 30;
	let cmd = sprintf('curl -sSL --proto "=http,https" --proto-redir "=http,https" -m %d --connect-timeout 15 -A "Mozilla/5.0" -w "\n%%{http_code}" %s 2>/dev/null', t, sq(url));
	let p = fs.popen(cmd, 'r');
	if (!p) return { code: 0, body: '' };
	let raw = p.read('all') || '';
	p.close();
	let lines = split(raw, '\n');
	while (length(lines) > 0 && trim(lines[length(lines) - 1]) === '') {
		pop(lines);
	}
	let code = 0;
	if (length(lines) > 0) {
		let last = trim(lines[length(lines) - 1]);
		if (match(last, /^[0-9]{3}$/)) {
			code = int(last);
			pop(lines);
		}
	}
	return { code: code, body: join('\n', lines) };
}

let _cached_gh_proxies = null;

function norm_proxy_prefix(p) {
	let s = trim(sprintf('%s', p ?? ''));
	if (s === '') return '';
	if (substr(s, length(s) - 1) !== '/') s += '/';
	return s;
}

function get_ranked_gh_proxies(section_name) {
	if (_cached_gh_proxies !== null) return _cached_gh_proxies;
	if (uci_get_c(section_name, 'gh_proxy_enabled') !== '1') {
		_cached_gh_proxies = [''];
		return _cached_gh_proxies;
	}
	let candidates = [];
	let seen = {};
	let raw_list = uci_get_c(section_name, 'gh_proxy_list');
	let arr = (type(raw_list) === 'array') ? raw_list : (raw_list ? [raw_list] : []);
	for (let i = 0; i < length(arr); i++) {
		let p = norm_proxy_prefix(arr[i]);
		if (p !== '' && !exists(seen, p)) {
			seen[p] = true;
			push(candidates, p);
		}
	}


	if (length(candidates) === 0) {
		_cached_gh_proxies = [''];
		return _cached_gh_proxies;
	}

	let alive = [];
	for (let i = 0; i < length(candidates); i++) {
		let p = candidates[i];
		let ok_probe = false;
		for (let attempt = 0; attempt < 2; attempt++) {
			let out = cmd_out(sprintf('curl -s --proto "=http,https" --proto-redir "=http,https" -o /dev/null --connect-timeout 4 --max-time 8 -A "Mozilla/5.0" -w "%%{http_code}:%%{time_total}" %s 2>/dev/null', sq(p)));
			let m = match(out, /^([0-9]{3}):([0-9.]+)$/);
			if (m) {
				let hc = int(m[1]);
				let ms = int((+m[2]) * 1000 + 0.5);
				if (hc >= 200 && hc < 500) {
					push(alive, { url: p, ms: ms });
					ok_probe = true;
					break;
				}
			}
		}
		if (ok_probe) continue;
		log(0, sprintf('GitHub 代理测速超时或不可达，已放弃: %s', p));
	}

	sort(alive, function(a, b) { return a.ms - b.ms; });
	let ordered = [];
	let desc = [];
	for (let i = 0; i < length(alive); i++) {
		push(ordered, alive[i].url);
		push(desc, sprintf('%s (%dms)', alive[i].url, alive[i].ms));
	}
	if (length(ordered) > 0) {
		log(0, 'GitHub 代理优选顺序: ' + join(' -> ', desc));
	} else {
		log(0, '所有 GitHub 代理预设地址均不可用，尝试直连 GitHub。');
		push(ordered, '');
	}
	_cached_gh_proxies = ordered;
	return _cached_gh_proxies;
}

function get_api_json(url) {
	let proxies = get_ranked_gh_proxies('@global_rules[0]');
	for (let i = 0; i < length(proxies); i++) {
		let gh_proxy = proxies[i];
		let final_url = (gh_proxy !== '') ? (gh_proxy + url) : url;
		let res = curl_fetch_with_status(final_url, 30);
		if (res.code < 200 || res.code >= 300) {
			log(0, sprintf('请求 GitHub API 失败（HTTP %d），URL: %s', res.code, final_url));
			continue;
		}
		if (!res.body || trim(res.body) === '') {
			log(0, sprintf('请求 GitHub API 返回空响应，URL: %s', final_url));
			continue;
		}
		try {
			let parsed = json(res.body);
			if (parsed) return parsed;
		} catch (e) {
			log(0, sprintf('解析 GitHub API 响应 JSON 失败，URL: %s', final_url));
		}
	}
	return {};
}

function to_check(arch, app_name) {
	let entry = com[app_name];
	if (!entry) return { code: 1, error: '不支持的组件：' + app_name };
	let app_path = get_app_path(app_name);
	if (!app_path) return { code: 1, error: sprintf('未配置 %s 程序路径，请先保存并应用。', app_name) };

	let a = (arch && arch !== '') ? arch : auto_get_arch();
	let file_tree = (entry.file_tree && entry.file_tree[a]) ? entry.file_tree[a] : (DEFAULT_FILE_TREE[a] || '');
	if (!file_tree) return { code: 1, error: '无法识别或不支持当前 CPU 架构：' + a };

	let local_version = get_app_version(app_name);
	let match_name = sprintf(entry.match_fmt_str, file_tree);
	let data = get_api_json(entry.get_url(entry));
	if (type(data) === 'array' && length(data) > 0) data = data[0];
	if (!data || !data.tag_name) return { code: 1, error: '获取远程版本信息失败，请检查网络或 GitHub 代理设置。' };

	let remote_version = sprintf('%s', data.tag_name);
	let has_update = compare_versions(local_version, '<', remote_version);
	let asset = {};
	let assets = (type(data.assets) === 'array') ? data.assets : [];
	let match_rx = null;
	try { match_rx = regexp(match_name, 'i'); } catch (e) {}
	for (let i = 0; i < length(assets); i++) {
		let v = assets[i];
		if (!v || !v.name || !v.browser_download_url) continue;
		let aname = sprintf('%s', v.name);
		let lname = lc(aname);
		if (match(lname, /\.(dgst|sha256|sha512|md5|sig|asc|txt)$/)) continue;
		if (entry.zipped && !match(lname, /\.zip$/)) continue;
		let matched = match_rx ? (match(aname, match_rx) != null) : (index(lname, lc(match_name)) >= 0);
		if (matched) {
			asset = v;
			break;
		}
	}
	if (!asset.browser_download_url) {
		return {
			code: 1,
			local_version: local_version,
			remote_version: remote_version,
			error: sprintf('已获取新版本信息，但未找到匹配架构（%s / %s）的下载地址。', a, match_name)
		};
	}

	system('mkdir -p ' + sq(CACHE_PATH));
	let digests = {};
	if (type(asset.digest) === 'string') digests[asset.browser_download_url] = asset.digest;
	let _dw = fs.writefile(CACHE_PATH + '/update_' + app_name + '.json', sprintf('%J', digests));
	if (_dw === null || _dw === false) {
		log(0, 'WARN: failed to persist update digest cache for ' + app_name);
	}

	return {
		code: 0,
		has_update: has_update,
		local_version: local_version,
		remote_version: remote_version,
		html_url: data.html_url,
		data: asset
	};
}

function to_download(app_name, url, size, task_id) {
	if (!com[app_name]) return { code: 1, error: '不支持的组件：' + sprintf('%s', app_name) };
	if (!url) return { code: 1, error: '缺少下载地址。' };
	let raw_d = fs.readfile(CACHE_PATH + '/update_' + app_name + '.json') || '{}';
	let digests = {};
	try { digests = json(raw_d) || {}; } catch (e) {}
	let digest = digests[url] || '';

	system(sprintf('rm -f /tmp/%s_download.*', sq(app_name)));
	let safe_tid = (task_id && match(sprintf('%s', task_id), /^[A-Za-z0-9_-]+$/)) ? sprintf('%s', task_id) : app_name;
	let tmp_file = '/tmp/' + app_name + '_download.' + safe_tid;
	if (size && int(size) > 0) {
		let free_kb = get_free_space('/tmp');
		if (free_kb > 0 && int(size) > free_kb)
			return { code: 1, error: '/tmp 可用空间不足。' };
	}

	let proxies = get_ranked_gh_proxies('@global_rules[0]');
	let last_err = '无可用下载地址。';
	for (let i = 0; i < length(proxies); i++) {
		let gh_proxy = proxies[i];
		let final_url = (gh_proxy !== '') ? (gh_proxy + url) : url;
		if (gh_proxy !== '')
			log(0, sprintf('尝试使用 GitHub 代理下载 (%d/%d): %s', i + 1, length(proxies), gh_proxy));
		else
			log(0, '尝试直连下载: ' + url);

		let code = curl_fetch(final_url, tmp_file, 300);
		let http_code = int(code || 0);
		if (http_code < 200 || http_code >= 300 || !is_file(tmp_file)) {
			system('rm -f ' + sq(tmp_file));
			last_err = sprintf('下载失败或超时（HTTP %d）：%s', http_code, final_url);
			log(0, last_err);
			continue;
		}

		if (digest === '') {
			log(0, 'WARN: 未获取到 SHA256 摘要，跳过校验：' + final_url);
		} else if (!verify_sha256(tmp_file, digest)) {
			system('rm -f ' + sq(tmp_file));
			last_err = '文件 SHA256 校验失败：' + final_url;
			log(0, last_err);
			continue;
		}

		return { code: 0, file: tmp_file, zip: !!com[app_name]?.zipped };
	}
	return { code: 1, error: last_err };
}

function to_extract(app_name, file) {
	if (!file || !is_file(file)) return { code: 1, error: '待解压文件不存在。' };
	let entry = com[app_name];
	if (!entry || !entry.zipped) return { code: 0, file: file };
	let unzip_bin = cmd_out('command -v unzip 2>/dev/null');
	if (!unzip_bin) {
		system('rm -f ' + sq(file));
		return { code: 1, error: '未安装 unzip，无法解压更新包。' };
	}
	system(sprintf('rm -rf /tmp/%s_extract.*', sq(app_name)));
	let tmp_dir = cmd_out(sprintf('mktemp -d -t %s_extract.XXXXXX', sq(app_name)));
	if (!tmp_dir) return { code: 1, error: '创建临时解压目录失败。' };
	let rc = system(sprintf('%s -o %s %s -d %s >/dev/null 2>&1', sq(unzip_bin), sq(file), sq(app_name), sq(tmp_dir)));
	system('rm -f ' + sq(file));
	if (rc !== 0) {
		system('rm -rf ' + sq(tmp_dir));
		return { code: 1, error: '解压更新包失败。' };
	}
	return { code: 0, file: tmp_dir };
}

function to_move(app_name, file) {
	let entry = com[app_name];
	if (!entry) return { code: 1, error: '不支持的组件：' + sprintf('%s', app_name) };
	let app_path = get_app_path(app_name);
	let bin_path = file;
	let rm_cmd = is_dir(file) ? sprintf('rm -rf /tmp/%s_extract.*', sq(app_name)) : sprintf('rm -f /tmp/%s_download.*', sq(app_name));
	if (is_dir(file)) bin_path = file + '/' + lc(entry.name);

	if (!bin_path || !is_file(bin_path)) {
		system(rm_cmd);
		return { code: 1, error: '未找到可执行文件：' + bin_path };
	}
	chmod_755(bin_path);
	let new_ver = get_app_version(app_name, bin_path);
	if (!new_ver) {
		system(rm_cmd);
		return { code: 1, error: '新程序无法在当前设备运行（架构或文件不匹配）。' };
	}

	let old_sz = is_file(app_path) ? get_file_space(app_path) : 0;
	let new_sz = get_file_space(bin_path);
	let final_dir = get_final_dir(app_path);
	let free_kb = get_free_space(final_dir);
	if (free_kb > 0 && new_sz > free_kb + old_sz) {
		system(rm_cmd);
		return { code: 1, error: final_dir + ' 可用空间不足。' };
	}

	let running = system('busybox pgrep -af "/tmp/etc/networkdiversion/.*\\.json" 2>/dev/null | awk \'!/test_node_/ && !/pgrep/ { found=1 } END { exit !found }\'') === 0;
	let enabled = (uci_get_c('@global[0]', 'enabled') === '1'
		|| uci_get_c('@global[0]', 'acl_enable') === '1'
		|| uci_get_c('@global[0]', 'socks_enabled') === '1');
	let bak_path = '';
	if (is_file(app_path)) {
		let tmp_free = get_free_space('/tmp');
		bak_path = (tmp_free > old_sz + 1024) ? ('/tmp/nd_' + app_name + '.bak') : (app_path + '.bak');
		if (system(sprintf('cp -f %s %s >/dev/null 2>&1', sq(app_path), sq(bak_path))) === 0) {
			log(0, sprintf('已备份旧版本 %s -> %s', app_name, bak_path));
		} else {
			log(0, sprintf('错误：备份旧版本 %s 失败，已中止安装。', app_name));
			system(rm_cmd);
			return { code: 1, error: '备份旧版本失败，已中止安装。' };
		}
	}

	let stage_path = app_path + '.nd_tmp';
	if (system(sprintf('cp -f %s %s >/dev/null 2>&1', sq(bin_path), sq(stage_path))) !== 0) {
		system('rm -f ' + sq(stage_path));
		system(rm_cmd);
		return { code: 1, error: '暂存新文件失败（空间不足或无写权限）：' + app_path };
	}
	chmod_755(stage_path);

	if (running) system('/etc/init.d/networkdiversion stop >/dev/null 2>&1');

	let rc = system(sprintf('mv -f %s %s >/dev/null 2>&1', sq(stage_path), sq(app_path)));
	if (rc !== 0) system('rm -f ' + sq(stage_path));
	chmod_755(app_path);
	system(rm_cmd);

	let install_ok = (rc === 0 && is_file(app_path) && get_app_version(app_name, app_path) !== '');
	if (!install_ok) {
		if (bak_path !== '' && is_file(bak_path)) {
			log(0, sprintf('%s 安装或校验失败，正在回退到旧版本并重启服务...', app_name));
			system(sprintf('cp -f %s %s >/dev/null 2>&1', sq(bak_path), sq(app_path)));
			chmod_755(app_path);
			system('rm -f ' + sq(bak_path));
			if (running || enabled) system('/etc/init.d/networkdiversion restart >/dev/null 2>&1');
			return { code: 1, error: '移动或校验新文件失败，已回退旧版本并重启服务。' };
		}
		if (running || enabled) system('/etc/init.d/networkdiversion restart >/dev/null 2>&1');
		return { code: 1, error: '移动新文件失败：' + app_path };
	}

	log(0, sprintf('%s 文件替换成功，正在重启服务...', app_name));
	system('/etc/init.d/networkdiversion restart >/dev/null 2>&1');
	if (enabled) {
		let alive = false;
		for (let _w = 0; _w < 15; _w++) {
			alive = system('busybox pgrep -af "/tmp/etc/networkdiversion/.*\\.json" 2>/dev/null | awk \'!/test_node_/ && !/pgrep/ { found=1 } END { exit !found }\'') === 0;
			if (alive) break;
			system('sleep 1');
		}
		if (!alive) {
			if (app_name === 'xray') {
				let asset_dir = uci_get_c('@global_rules[0]', 'v2ray_location_asset') || '/usr/share/Xray/';
				let diag = trim(cmd_out(sprintf('find /tmp/etc/networkdiversion -name "*.json" -type f 2>/dev/null | while read -r cf; do case "$cf" in *test_node_*) continue ;; esac; out=$(XRAY_LOCATION_ASSET=%s V2RAY_LOCATION_ASSET=%s %s run -test -c "$cf" 2>&1); rc=$?; if [ "$rc" -ne 0 ]; then printf "%%s: %%s\n" "$cf" "$(printf "%%s" "$out" | tail -n 3 | tr "\n" " ")"; fi; done', sq(asset_dir), sq(asset_dir), sq(app_path))));
				if (diag !== '') {
					log(0, sprintf('xray 配置测试失败详情: %s', diag));
				}
			}
			if (bak_path !== '' && is_file(bak_path)) {
				log(0, sprintf('%s 更新后服务未能正常启动，正在回退到旧版本并重启服务...', app_name));
				system(sprintf('cp -f %s %s >/dev/null 2>&1', sq(bak_path), sq(app_path)));
				chmod_755(app_path);
				system('rm -f ' + sq(bak_path));
				system('/etc/init.d/networkdiversion restart >/dev/null 2>&1');
				return { code: 1, error: '新版本启动服务失败，已回退旧版本并重启服务。' };
			}
			return { code: 1, error: '新版本启动服务失败。' };
		}
	}
	if (bak_path !== '') system('rm -f ' + sq(bak_path));
	return { code: 0 };
}

// CLI entry point (guarded when imported as a library)
const _API_CLI_CMDS = [
	'get_domain_from_url',
	'is_ip',
	'parseDNS',
	'get_socks_backup_nodes',
	'check_app',
	'check_app_json',
	'update_app'
];
if (getenv('ND_API_LIB') !== '1' && length(ARGV) > 0 && index(_API_CLI_CMDS, ARGV[0]) >= 0) {
	let fn = ARGV[0];
	let a1 = (length(ARGV) > 1) ? ARGV[1] : '';
	let a2 = (length(ARGV) > 2) ? ARGV[2] : '';

	if (fn === 'get_domain_from_url') {
		print(get_domain_from_url(a1), '\n');
	} else if (fn === 'is_ip') {
		print(is_ip(a1) ? 'true' : 'false', '\n');
	} else if (fn === 'parseDNS') {
		let r = parseDNS(a1);
		if (r) print(r[0], ' ', r[1], '\n');
	} else if (fn === 'get_socks_backup_nodes') {
		print(get_socks_backup_nodes(a1), '\n');
	} else if (fn === 'check_app_json') {
		log(0, '开始检查组件版本: ' + a1);
		let c = to_check('', a1);
		if (!c || c.code !== 0) {
			let err = c?.error || '未知错误';
			log(0, a1 + ' 检查失败: ' + err);
			print(sprintf('%J\n', { code: 1, app: a1, error: err, local_version: c?.local_version || '', remote_version: c?.remote_version || '' }));
		} else {
			let lv = c.local_version || '';
			let rv = c.remote_version || '';
			if (c.has_update) log(0, sprintf('%s 发现新版本: %s -> %s', a1, lv || '未安装', rv));
			else log(0, sprintf('%s 已是最新版本: %s (远程: %s)', a1, lv || '未安装', rv));
			print(sprintf('%J\n', { code: 0, app: a1, has_update: !!c.has_update, local_version: lv, remote_version: rv }));
		}
	} else if (fn === 'check_app') {
		log(0, '开始检查组件版本: ' + a1);
		let c = to_check('', a1);
		if (!c || c.code !== 0) {
			log(0, a1 + ' 检查失败: ' + (c?.error || '未知错误'));
			exit(1);
		}
		let lv = c.local_version || '未安装';
		let rv = c.remote_version || '未知';
		if (c.has_update) log(0, sprintf('%s 发现新版本: %s -> %s', a1, lv, rv));
		else log(0, sprintf('%s 已是最新版本: %s (远程: %s)', a1, lv, rv));
	} else if (fn === 'update_app') {
		let force = (a2 === 'true' || a2 === '1');
		log(0, (force ? '开始强制更新组件: ' : '开始检查组件更新: ') + a1);
		let c = to_check('', a1);
		if (!c || c.code !== 0) {
			log(0, a1 + ' 检查失败: ' + (c?.error || '未知错误'));
			exit(1);
		}
		let rv = c.remote_version || '未知';
		let url = c.data?.browser_download_url || '';
		let size = c.data?.size ? int((int(c.data.size) + 1023) / 1024) : 0;
		if (!force && !c.has_update) {
			log(0, sprintf('%s 已是最新版本 (%s)', a1, rv));
			exit(0);
		}
		if (force && !c.has_update) {
			log(0, sprintf('%s 当前已是最新版本 (%s)，执行强制重新下载安装。', a1, rv));
		}
		if (!url) {
			log(0, sprintf('%s 获取下载地址失败 (%s)', a1, rv));
			exit(1);
		}
		log(0, sprintf('正在下载 %s %s', a1, rv));
		let d = to_download(a1, url, size, 'manual_' + a1);
		if (!d || d.code !== 0) {
			log(0, a1 + ' 下载失败: ' + (d?.error || '未知错误'));
			exit(1);
		}
		let target = d.file;
		if (d.zip) {
			let e = to_extract(a1, d.file);
			if (!e || e.code !== 0) {
				log(0, a1 + ' 解压失败: ' + (e?.error || '未知错误'));
				exit(1);
			}
			target = e.file;
		}
		let m = to_move(a1, target);
		if (!m || m.code !== 0) {
			log(0, a1 + ' 安装失败: ' + (m?.error || '未知错误'));
			exit(1);
		}
		log(0, sprintf('%s %s（%s），服务已重启。', a1, force ? '强制更新完成' : '更新完成', rv));
	}
}
