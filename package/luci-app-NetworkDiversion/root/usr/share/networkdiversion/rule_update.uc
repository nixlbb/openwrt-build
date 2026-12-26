#!/usr/bin/env ucode
'use strict';

import { cursor } from 'uci';
import * as fs from 'fs';

const C_CONFIG = 'networkdiversion';
const LOG_FILE = '/tmp/log/' + C_CONFIG + '.log';
const LOCK_DIR = '/tmp/lock/' + C_CONFIG + '_rule.lockdir';
const BACKUP_PATH = '/tmp/bak_networkdiversion/';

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

function write_lock_pid() {
	let pid = trim(cmd_out('echo $PPID'));
	if (!match(pid, /^[0-9]+$/)) return false;
	let pf = fs.open(LOCK_DIR + '/pid', 'w');
	if (!pf) return false;
	pf.write(pid + '\n');
	pf.close();
	return true;
}

function acquire_lock() {
	fs.mkdir('/tmp/lock');
	if (system('mkdir ' + sq(LOCK_DIR) + ' 2>/dev/null') === 0) {
		write_lock_pid();
		return true;
	}
	// If recorded PID is dead, reclaim stale lock immediately
	let pid_file = LOCK_DIR + '/pid';
	if (fs.access(pid_file)) {
		let old_pid = trim(fs.readfile(pid_file) || '');
		if (match(old_pid, /^[0-9]+$/) && system('kill -0 ' + old_pid + ' 2>/dev/null') !== 0) {
			system('rm -rf ' + sq(LOCK_DIR));
			if (system('mkdir ' + sq(LOCK_DIR) + ' 2>/dev/null') === 0) {
				write_lock_pid();
				return true;
			}
			return false;
		}
	}
	// Clean stale lock older than 10 minutes
	let age = cmd_out(sprintf('find %s -maxdepth 0 -mmin +10 2>/dev/null', sq(LOCK_DIR)));
	if (age !== '') {
		system('rm -rf ' + sq(LOCK_DIR));
		if (system('mkdir ' + sq(LOCK_DIR) + ' 2>/dev/null') === 0) {
			write_lock_pid();
			return true;
		}
	}
	return false;
}

function release_lock() {
	system('rm -rf ' + sq(LOCK_DIR));
}

function uci_get_opt(u, sec, opt, def) {
	let v = u.get(C_CONFIG, sec, opt);
	return (v == null || v === '') ? def : v;
}

function normalize_dir(d) {
	if (!d || d === '') return '/usr/share/Xray/';
	return substr(d, -1) == '/' ? d : (d + '/');
}

function norm_proxy_prefix(p) {
	let s = trim(sprintf('%s', p ?? ''));
	if (s === '') return '';
	if (substr(s, -1) !== '/') s += '/';
	return s;
}

function get_ranked_gh_proxies(u) {
	if (uci_get_opt(u, '@global_rules[0]', 'gh_proxy_enabled', '0') !== '1')
		return [''];
	let candidates = [];
	let seen = {};
	let raw_list = u.get(C_CONFIG, '@global_rules[0]', 'gh_proxy_list');
	let arr = (type(raw_list) === 'array') ? raw_list : (raw_list ? [raw_list] : []);
	for (let i = 0; i < length(arr); i++) {
		let p = norm_proxy_prefix(arr[i]);
		if (p !== '' && !exists(seen, p)) {
			seen[p] = true;
			push(candidates, p);
		}
	}

	if (length(candidates) === 0) return [''];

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
		write_log(sprintf('GitHub 代理测速超时或不可达，已放弃: %s', p));
	}
	sort(alive, function(a, b) { return a.ms - b.ms; });
	let ordered = [];
	let desc = [];
	for (let i = 0; i < length(alive); i++) {
		push(ordered, alive[i].url);
		push(desc, sprintf('%s (%dms)', alive[i].url, alive[i].ms));
	}
	if (length(ordered) > 0) {
		write_log('GitHub 代理优选顺序: ' + join(' -> ', desc));
	} else {
		write_log('所有 GitHub 代理预设地址均不可用，尝试直连 GitHub。');
		push(ordered, '');
	}
	return ordered;
}

function is_github_host(host) {
	if (!host) return false;
	return host === 'github.com'
		|| host === 'api.github.com'
		|| host === 'githubusercontent.com'
		|| match(host, /\.githubusercontent\.com$/) != null;
}

function curl_download(url, out_file, proxy_list) {
	let host_m = match(url, /^https?:\/\/([^\/:?#]+)/i);
	let host = host_m ? lc(host_m[1]) : '';
	let is_gh = is_github_host(host);
	let list = (is_gh && type(proxy_list) === 'array' && length(proxy_list) > 0) ? proxy_list : [''];

	let last_code = 0;
	let last_headers = '';
	for (let i = 0; i < length(list); i++) {
		let p = list[i];
		let final_url = (is_gh && p !== '') ? (p + url) : url;
		let cmd = sprintf(
			"curl -sL --proto '=http,https' --proto-redir '=http,https' --retry 2 --connect-timeout 5 --max-time 300 --speed-limit 51200 --speed-time 15 " +
			"-H 'Accept: */*' -A 'Mozilla/5.0' --dump-header - -w '\\n%%{http_code}' -o %s %s 2>/dev/null",
			sq(out_file), sq(final_url)
		);
		let res = cmd_out(cmd);
		let code = 0;
		let headers = '';
		if (res !== '') {
			let cleaned = replace(res, /\r/g, '');
			let lines = split(cleaned, '\n');
			if (length(lines) > 0) {
				let last = trim(lines[length(lines) - 1]);
				if (match(last, /^[0-9]{3}$/)) {
					code = int(last);
					pop(lines);
				}
				headers = join('\n', lines);
			}
		}
		last_code = code;
		last_headers = headers;
		if (code == 200) return { code, headers };
		if (i + 1 < length(list))
			write_log(sprintf('下载失败（HTTP %d），切换下一个代理重试: %s', code, final_url));
	}
	return { code: last_code, headers: last_headers };
}

function check_file_size(file_path, headers) {
	let st = fs.stat(file_path);
	let local_size = st ? st.size : 0;
	if (local_size <= 0) {
		write_log('下载文件为空或读取失败。');
		return false;
	}
	let remote_size = 0;
	if (headers && headers !== '') {
		for (let line in split(headers, '\n')) {
			let m = match(line, /^[Cc]ontent-[Ll]ength:[ \t]*([0-9]+)/);
			if (m) remote_size = int(m[1]);
		}
	}
	if (remote_size > 0 && remote_size != local_size) {
		write_log(sprintf('下载文件大小校验失败：远端 %dB，本地 %dB。', remote_size, local_size));
		return false;
	}
	return true;
}

function sha256_of(path) {
	let out = cmd_out('sha256sum ' + sq(path) + ' 2>/dev/null');
	let m = match(out, /^([0-9a-fA-F]{64})/);
	return m ? lc(m[1]) : '';
}

function fetch_geofile(geo_name, geo_type, url, asset_location, proxy_list, updated_files) {
	let tmp_path = '/tmp/' + geo_name;
	let asset_path = asset_location + geo_name;
	let sha_path = tmp_path + '.sha256sum';
	let sha_url = url + '.sha256sum';

	let sha_res = curl_download(sha_url, sha_path, proxy_list);
	let expected_sha = '';
	if (sha_res.code == 200 && fs.access(sha_path)) {
		let content = fs.readfile(sha_path) || '';
		let m = match(trim(content), /^([0-9a-fA-F]{64})/);
		if (m) expected_sha = lc(m[1]);
		if (expected_sha === '') {
			write_log(sprintf('%s SHA256 校验信息无效，跳过校验直接校验文件大小与内容。', geo_type));
		} else if (fs.access(asset_path) && sha256_of(asset_path) === expected_sha) {
			write_log(sprintf('%s 已是最新版本，无需更新。', geo_type));
			return 0;
		}
	}

	let host_m = match(url, /^https?:\/\/([^\/:?#]+)/i);
	let host = host_m ? lc(host_m[1]) : '';
	let is_gh = is_github_host(host);
	let list = (is_gh && type(proxy_list) === 'array' && length(proxy_list) > 0) ? proxy_list : [''];

	let dl_ok = false;
	let last_code = 0;
	for (let i = 0; i < length(list); i++) {
		let p = list[i];
		system('rm -f ' + sq(tmp_path));
		let dl = curl_download(url, tmp_path, [p]);
		last_code = dl.code;
		if (dl.code != 200 || !check_file_size(tmp_path, dl.headers)) {
			if (i + 1 < length(list))
				write_log(sprintf('%s 下载或大小校验失败（HTTP %d），切换下一个代理重试...', geo_type, dl.code));
			continue;
		}
		if (expected_sha === '') {
			write_log('WARN: 未获取到规则 SHA256 摘要，跳过校验：' + url);
		} else if (sha256_of(tmp_path) !== expected_sha) {
			if (i + 1 < length(list))
				write_log(sprintf('%s SHA256 校验不匹配，切换下一个代理重试...', geo_type));
			continue;
		}
		dl_ok = true;
		break;
	}

	if (!dl_ok) {
		system('rm -f ' + sq(tmp_path));
		write_log(sprintf('%s 更新失败（HTTP %d），所有可用代理均尝试完毕。URL: %s', geo_type, last_code, url));
		return -1;
	}

	if (expected_sha === '' && fs.access(asset_path) && system(sprintf('cmp -s %s %s', sq(tmp_path), sq(asset_path))) === 0) {
		write_log(sprintf('%s 已是最新版本，无需更新。', geo_type));
		return 0;
	}

	let bak_path = '';
	if (fs.access(asset_path)) {
		bak_path = BACKUP_PATH + geo_name;
		if (system(sprintf('mkdir -p %s && cp -f %s %s >/dev/null 2>&1', sq(BACKUP_PATH), sq(asset_path), sq(bak_path))) === 0) {
			write_log(sprintf('已备份旧版本 %s -> %s', geo_name, bak_path));
		} else {
			write_log(sprintf('错误：备份旧版本 %s 失败，已中止更新以避免损坏。', geo_name));
			return -1;
		}
	}

	let stage_path = asset_path + '.nd_tmp';
	if (system(sprintf('mkdir -p %s && cp -f %s %s >/dev/null 2>&1 && mv -f %s %s', sq(asset_location), sq(tmp_path), sq(stage_path), sq(stage_path), sq(asset_path))) === 0) {
		write_log(sprintf('%s 文件更新成功。', geo_type));
		push(updated_files, { name: geo_name, asset_path: asset_path, bak_path: bak_path });
		return 1;
	}
	system('rm -f ' + sq(stage_path));

	// Move failed: restore backup immediately if exists
	if (bak_path !== '' && fs.access(bak_path)) {
		system(sprintf('cp -f %s %s >/dev/null 2>&1', sq(bak_path), sq(asset_path)));
		write_log(sprintf('%s 移动文件失败，已保留/恢复旧版本。', geo_type));
	} else {
		write_log(sprintf('%s 移动文件失败，请检查权限或磁盘空间。', geo_type));
	}
	return -1;
}

function rollback_geofiles(updated_files, action) {
	write_log('Geo 规则更新后服务启动失败，正在回退旧版本规则并重启服务...');
	for (let i = 0; i < length(updated_files); i++) {
		let item = updated_files[i];
		if (item.bak_path && item.bak_path !== '' && fs.access(item.bak_path)) {
			system(sprintf('cp -f %s %s >/dev/null 2>&1', sq(item.bak_path), sq(item.asset_path)));
			write_log(sprintf('已回退 %s。', item.name));
		} else if (item.asset_path && item.asset_path !== '' && fs.access(item.asset_path)) {
			system('rm -f ' + sq(item.asset_path));
			write_log(sprintf('已移除新增的失败规则文件 %s。', item.name));
		}
	}
	system('ND_FROM_RULE_UPDATE=1 /etc/init.d/networkdiversion restart' + action + ' >/dev/null 2>&1');
	write_log('Geo 规则已回退到旧版本并重启服务。');
}

function cleanup_backups(updated_files) {
	for (let i = 0; i < length(updated_files); i++) {
		let item = updated_files[i];
		if (item.bak_path && item.bak_path !== '')
			system('rm -f ' + sq(item.bak_path));
	}
}

function remove_tmp(name) {
	system(sprintf('rm -f /tmp/%s.dat /tmp/%s.dat.sha256sum', name, name));
}

if (!acquire_lock()) {
	write_log('已有规则更新任务正在运行，跳过本次请求。');
	exit(0);
}

let u = cursor();
u.load(C_CONFIG);

let arg2 = ARGV[1] || '';
let arg3 = ARGV[2] || '';
if (arg3 == 'cron') arg2 = '';

let geoip_url = uci_get_opt(u, '@global_rules[0]', 'geoip_url', 'https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/geoip.dat');
let geosite_url = uci_get_opt(u, '@global_rules[0]', 'geosite_url', 'https://github.com/Loyalsoldier/v2ray-rules-dat/releases/latest/download/geosite.dat');
let gh_proxy_url = get_ranked_gh_proxies(u);
let asset_location = normalize_dir(uci_get_opt(u, '@global_rules[0]', 'v2ray_location_asset', '/usr/share/Xray/'));

let geoip_update = '0';
let geosite_update = '0';
if (arg2 !== '') {
	for (let w in split(arg2, ',')) {
		if (w === 'geoip') geoip_update = '1';
		if (w === 'geosite') geosite_update = '1';
	}
} else {
	geoip_update = uci_get_opt(u, '@global_rules[0]', 'geoip_update', '1');
	geosite_update = uci_get_opt(u, '@global_rules[0]', 'geosite_update', '1');
}

if (geoip_update == '0' && geosite_update == '0') {
	release_lock();
	exit(0);
}

write_log('开始更新 Geo 规则...');
let updated_count = 0;
let skipped_count = 0;
let failed_count = 0;
let updated_files = [];

if (geoip_update == '1') {
	write_log('geoip 开始更新...');
	let r = fetch_geofile('geoip.dat', 'geoip', geoip_url, asset_location, gh_proxy_url, updated_files);
	if (r > 0) updated_count++;
	else if (r === 0) skipped_count++;
	else failed_count++;
	remove_tmp('geoip');
}

if (geosite_update == '1') {
	write_log('geosite 开始更新...');
	let r = fetch_geofile('geosite.dat', 'geosite', geosite_url, asset_location, gh_proxy_url, updated_files);
	if (r > 0) updated_count++;
	else if (r === 0) skipped_count++;
	else failed_count++;
	remove_tmp('geosite');
}

let enabled = (uci_get_opt(u, '@global[0]', 'enabled', '0') === '1'
	|| uci_get_opt(u, '@global[0]', 'acl_enable', '0') === '1'
	|| uci_get_opt(u, '@global[0]', 'socks_enabled', '0') === '1');
let action = (arg3 == 'cron') ? ' cron' : '';

if (updated_count > 0) {
	write_log('规则已更新，正在重启服务应用新规则...');
	let orig_flush_set = uci_get_opt(u, '@global[0]', 'flush_set', '0');
	if (enabled) {
		u.set(C_CONFIG, '@global[0]', 'flush_set', '1');
		u.commit(C_CONFIG);
	}
	system('ND_FROM_RULE_UPDATE=1 /etc/init.d/networkdiversion restart' + action + ' >/dev/null 2>&1');
	if (enabled) {
		let alive = false;
		for (let _w = 0; _w < 15; _w++) {
			alive = system('busybox pgrep -af "/tmp/etc/networkdiversion/.*\\.json" 2>/dev/null | awk \'!/test_node_/ && !/pgrep/ { found=1 } END { exit !found }\'') === 0;
			if (alive) break;
			system('sleep 1');
		}
		if (!alive) {
			rollback_geofiles(updated_files, action);
			cleanup_backups(updated_files);
			failed_count += updated_count;
			updated_count = 0;
		} else {
			cleanup_backups(updated_files);
			write_log('Geo 规则更新后服务重启成功。');
		}
		// Ensure flush_set is never left stuck at '1' if nftables.sh stop did not consume it
		let cur_flush = uci_get_opt(u, '@global[0]', 'flush_set', '0');
		if (cur_flush === '1' && orig_flush_set !== '1') {
			u.set(C_CONFIG, '@global[0]', 'flush_set', orig_flush_set || '0');
			u.commit(C_CONFIG);
		}
	} else {
		cleanup_backups(updated_files);
	}
}

write_log(sprintf('Geo 规则更新流程结束（更新 %d 项，跳过 %d 项，失败 %d 项）。', updated_count, skipped_count, failed_count));
release_lock();
