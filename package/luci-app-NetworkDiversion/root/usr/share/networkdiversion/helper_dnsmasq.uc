#!/usr/bin/env ucode
'use strict';

import { cursor } from 'uci';
import * as fs from 'fs';

const C_CONFIG = 'networkdiversion';
const CACHE_PATH = '/tmp/etc/' + C_CONFIG + '_tmp';
const LOG_FILE = '/tmp/log/' + C_CONFIG + '.log';

function sq(s) {
	return "'" + replace(sprintf('%s', s ?? ''), /'/g, "'\\''") + "'";
}

function cmd_out(cmd) {
	let p = fs.popen(cmd, 'r');
	if (!p) return '';
	let out = trim(p.read('all') || '');
	p.close();
	return out;
}

function write_log(msg) {
	let ts = cmd_out('date "+%Y-%m-%d %H:%M:%S"');
	fs.mkdir('/tmp/log');
	let f = fs.open(LOG_FILE, 'a');
	if (f) {
		f.write(sprintf('%s: %s\n', ts, msg));
		f.close();
	}
}

function get_cache_var(key) {
	let p = CACHE_PATH + '/var_' + key;
	let c = fs.readfile(p);
	return c != null ? trim(c) : '';
}

function set_cache_var(key, val) {
	fs.mkdir(CACHE_PATH);
	fs.writefile(CACHE_PATH + '/var_' + key, sprintf('%s\n', val ?? ''));
}

function as_array(v) {
	if (v == null) return [];
	if (type(v) == 'array') return v;
	return [ v ];
}

function is_hostname(s) {
	if (!s || type(s) != 'string') return false;
	if (match(s, /^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/)) return false;
	if (index(s, ':') >= 0) return false;
	if (length(s) > 253) return false;
	return match(s, /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i) != null;
}

function push_unique(arr, seen, val) {
	if (val == null || val === '' || seen[val]) return false;
	seen[val] = true;
	push(arr, val);
	return true;
}

function backup_servers() {
	let u = cursor();
	let servers = as_array(u.get('dhcp', '@dnsmasq[0]', 'server'));
	if (length(servers) > 0) {
		u.set(C_CONFIG, '@global[0]', 'bak_dnsmasq_servers', servers);
		u.commit(C_CONFIG);
	}
}

function restore_servers() {
	let u = cursor();
	let dns_table = [];
	let seen = {};
	for (let v in as_array(u.get('dhcp', '@dnsmasq[0]', 'server')))
		push_unique(dns_table, seen, v);
	let old = as_array(u.get(C_CONFIG, '@global[0]', 'bak_dnsmasq_servers'));
	if (length(old) > 0) {
		for (let v in old)
			push_unique(dns_table, seen, v);
		u.delete(C_CONFIG, '@global[0]', 'bak_dnsmasq_servers');
		u.commit(C_CONFIG);
	}
	if (length(dns_table) > 0) {
		u.set('dhcp', '@dnsmasq[0]', 'server', dns_table);
		u.commit('dhcp');
	}
}

function stretch() {
	let u = cursor();
	let servers = as_array(u.get('dhcp', '@dnsmasq[0]', 'server'));
	let noresolv = u.get('dhcp', '@dnsmasq[0]', 'noresolv');
	let has_plain = false;
	for (let v in servers) {
		if (index(v, '/') < 0)
			has_plain = true;
	}
	if (!has_plain && noresolv == '1') {
		u.delete('dhcp', '@dnsmasq[0]', 'noresolv');
		let resolv = '/tmp/resolv.conf.d/resolv.conf.auto';
		let st = fs.stat(resolv);
		if (!st || st.size == 0)
			resolv = '/tmp/resolv.conf.auto';
		u.set('dhcp', '@dnsmasq[0]', 'resolvfile', resolv);
		u.commit('dhcp');
	}
}

function restart(v) {
	system('/etc/init.d/dnsmasq restart >/dev/null 2>&1');
	if (v && v.LOG == '1')
		write_log('重启 dnsmasq 服务。');
}

function logic_restart(v) {
	let default_dns = get_cache_var('DEFAULT_DNS');
	if (default_dns !== '') {
		backup_servers();
		let u = cursor();
		let servers = as_array(u.get('dhcp', '@dnsmasq[0]', 'server'));
		try {
			if (length(servers) > 0) {
				let filtered = [];
				let seen = {};
				for (let s in servers) {
					if (index(s, '/') >= 0)
						push_unique(filtered, seen, s);
				}
				u.set('dhcp', '@dnsmasq[0]', 'server', filtered);
				u.commit('dhcp');
			}
			system('/etc/init.d/dnsmasq restart >/dev/null 2>&1');
		} finally {
			restore_servers();
		}
	} else {
		system('/etc/init.d/dnsmasq restart >/dev/null 2>&1');
	}
	if (v && v.LOG == '1')
		write_log('重启 dnsmasq 服务。');
}

function copy_instance(v) {
	let listen_port = v.LISTEN_PORT;
	let tmp_path = v.TMP_DNSMASQ_PATH;
	let conf_lines = [];
	let seen = {};
	let cfgid = cmd_out("uci -q show dhcp.@dnsmasq[0] | awk 'NR==1 {split($0, conf, /[.=]/); print conf[2]}'");
	let conf_file = '/var/etc/dnsmasq.conf.' + cfgid;

	let retry = 5;
	while (!fs.access(conf_file) && retry > 0) {
		sleep(1000);
		retry--;
	}

	if (fs.access(conf_file)) {
		let content = fs.readfile(conf_file) || '';
		for (let line in split(content, '\n')) {
			let filter = false;
			if (index(line, 'networkdiversion') >= 0) filter = true;
			if (index(line, 'ubus') >= 0) filter = true;
			if (index(line, 'dhcp') >= 0) filter = true;
			if (index(line, 'server=') == 0) filter = true;
			if (index(line, 'port=') == 0) filter = true;
			if (index(line, 'conf-dir=') == 0) {
				filter = true;
				if (tmp_path && match(tmp_path, /^\/tmp\/[^\s]+$/)) {
					let src_dir = trim(split(substr(line, length('conf-dir=')), ',')[0]);
					if (src_dir !== '' && src_dir !== '/') {
						system(sprintf('cp -r %s/* %s/ 2>/dev/null', sq(src_dir), sq(tmp_path)));
					}
				}
			}
			if (index(line, 'address=') == 0 || (index(line, 'server=') == 0 && index(line, '/') >= 0))
				filter = false;
			if (!filter && line !== '')
				push_unique(conf_lines, seen, line);
		}
	} else {
		system('logger -t networkdiversion ' + sq('ERROR: dnsmasq config ' + conf_file + ' not found after 5s wait!'));
	}

	push_unique(conf_lines, seen, 'port=' + listen_port);
	let hosts = CACHE_PATH + '/dhcp-hosts';
	system('mkdir -p ' + sq(CACHE_PATH));
	system('touch ' + sq(hosts));
	push_unique(conf_lines, seen, 'addn-hosts=' + hosts);

	if (tmp_path && match(tmp_path, /^\/tmp\/[^\s]+$/))
		system(sprintf('rm -rf %s/*networkdiversion*', sq(tmp_path)));

	if (v['return'] == '1')
		return conf_lines;

	if (length(conf_lines) > 0 && v.DNSMASQ_CONF) {
		let f = fs.open(v.DNSMASQ_CONF, 'a');
		if (f) {
			f.write(join('\n', conf_lines) + '\n');
			f.close();
		}
	}
}

function add_rule(v) {
	let flag = v.FLAG || '';
	let tmp_path = v.TMP_DNSMASQ_PATH || '';
	let conf_file = v.DNSMASQ_CONF_FILE || 'nil';
	let default_dns = v.DEFAULT_DNS || '';
	let local_dns = v.LOCAL_DNS || '';
	let tun_dns = v.TUN_DNS || '';
	let nftflag = v.NFTFLAG || '0';

	let cache_dns_path = CACHE_PATH + '/dnsmasq_' + flag;
	let cache_text_file = cache_dns_path + '.txt';
	let md5 = cmd_out(sprintf("echo -n $(uci show %s | grep -E '\\.(address|download_address)=') | md5sum", C_CONFIG));
	let new_text = tmp_path + conf_file + default_dns + local_dns + tun_dns + md5 + nftflag;

	let cache_text = '';
	if (fs.access(cache_text_file)) {
		let c = fs.readfile(cache_text_file) || '';
		let lines = split(c, '\n');
		for (let l in lines) {
			if (l !== '') cache_text = l;
		}
	}
	if (cache_text !== new_text && flag !== '' && cache_dns_path !== '/' && index(cache_dns_path, '/dnsmasq_') > 0)
		system('rm -rf ' + sq(cache_dns_path) + '*');

	let setflag_4 = (nftflag == '1') ? '4#inet#networkdiversion#' : '';
	let setflag_6 = (nftflag == '1') ? '6#inet#networkdiversion#' : '';

	if (!fs.access(cache_dns_path)) {
		fs.mkdir(cache_dns_path);
		let list1 = {};

		let add_domain = function(domain, dns_str, ipset_str) {
			if (!domain || index(domain, '#') >= 0) return;
			if (!list1[domain]) list1[domain] = { dns: [], dns_seen: {}, ipsets: [], ip_seen: {} };
			if (dns_str) {
				for (let d in split(dns_str, ','))
					if (d !== '') push_unique(list1[domain].dns, list1[domain].dns_seen, d);
			}
			if (ipset_str) {
				for (let s in split(ipset_str, ','))
					if (s !== '') push_unique(list1[domain].ipsets, list1[domain].ip_seen, s);
			}
		};

		let u = cursor();
		u.load(C_CONFIG);
		u.foreach(C_CONFIG, 'nodes', function(t) {
			let proc = function(addr) {
				addr = lc(sprintf('%s', addr ?? ''));
				if (addr === '' || addr === 'engage.cloudflareclient.com') return;
				if (is_hostname(addr))
					add_domain(addr, local_dns, setflag_4 + 'nd_vps,' + setflag_6 + 'nd_vps6');
			};
			proc(t.address);
			proc(t.download_address);
		});

		let keys_arr = keys(list1);
		if (length(keys_arr) > 0) {
			let server_out = fs.open(cache_dns_path + '/001-server.conf', 'a');
			let ipset_out = fs.open(cache_dns_path + '/ipset.conf', 'a');
			let set_name = (nftflag == '1') ? 'nftset' : 'ipset';
			for (let dom in keys_arr) {
				let item = list1[dom];
				if (server_out && length(item.dns) > 0) {
					for (let d in item.dns)
						server_out.write(sprintf('server=/.%s/%s\n', dom, d));
				}
				if (ipset_out && length(item.ipsets) > 0) {
					ipset_out.write(sprintf('%s=/.%s/%s\n', set_name, dom, join(',', item.ipsets)));
				}
			}
			if (server_out) server_out.close();
			if (ipset_out) ipset_out.close();
		}

		fs.writefile(cache_text_file, new_text + '\n');
	}

	if (tmp_path !== '' && tmp_path !== '/' && index(tmp_path, '/tmp/') === 0) {
		system('rm -rf ' + sq(tmp_path));
		fs.symlink(cache_dns_path, tmp_path);
	}

	if (conf_file !== 'nil') {
		let conf_lines = [];
		let seen = {};
		push_unique(conf_lines, seen, 'conf-dir=' + tmp_path);
		if (tun_dns !== '') {
			for (let s in split(tun_dns, ','))
				if (s !== '') push_unique(conf_lines, seen, 'server=' + s);
			push_unique(conf_lines, seen, 'all-servers');
			push_unique(conf_lines, seen, 'no-poll');
			push_unique(conf_lines, seen, 'no-resolv');
			if (flag == 'acl_default')
				set_cache_var('DEFAULT_DNS', default_dns);
		}
		let u_ttl = cursor();
		let rw_ttl = u_ttl.get(C_CONFIG, '@global[0]', 'remote_rewrite_ttl');
		if (rw_ttl != null && match(sprintf('%s', rw_ttl), /^[0-9]+$/)) {
			let n_ttl = int(rw_ttl);
			if (n_ttl >= 1 && n_ttl <= 3600)
				push_unique(conf_lines, seen, sprintf('min-cache-ttl=%d', n_ttl));
		}
		if (length(conf_lines) > 0) {
			let f = fs.open(conf_file, 'a');
			if (f) {
				f.write(join('\n', conf_lines) + '\n');
				f.close();
			}
		}
	}
}

let handlers = { stretch, restart, logic_restart, copy_instance, add_rule };
let action = ARGV[0];
if (action && handlers[action]) {
	let arg_obj = {};
	if (ARGV[1]) {
		try {
			arg_obj = json(ARGV[1]) || {};
		} catch (e) {
			arg_obj = {};
		}
	}
	handlers[action](arg_obj);
}
