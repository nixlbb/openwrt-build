#!/usr/bin/env ucode
'use strict';

import { cursor } from 'uci';
import * as fs from 'fs';

const CONFIG = 'fancontrol';
const SECTION = 'settings';
const UI_OWNER_FILE = '/var/run/fancontrol.ui-owner';
const TEMP_SOURCE_IDS = [ 'cpu', 'phy', 'nvme0', 'nvme1' ];
const TEMP_SOURCE_ALLOWED = {
	cpu: true,
	phy: true,
	nvme0: true,
	nvme1: true
};
const TEMP_POINTS = [ 20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 105, 110 ];
const PRESET_TARGETS = {
	quiet: { option: 'curve_silent', mode: 0 },
	balanced: { option: 'curve_balanced', mode: 1 },
	performance: { option: 'curve_performance', mode: 2 }
};

function valid_ui_client(value) {
	if (type(value) !== 'string') return false;
	if (length(value) < 16 || length(value) > 96) return false;
	return match(value, /^[A-Za-z0-9_-]+$/) != null;
}

function read_ui_owner() {
	let data = fs.readfile(UI_OWNER_FILE);
	if (data == null) return null;
	let m = match(data, /^([A-Za-z0-9_-]+)/);
	return m ? m[1] : null;
}

function ui_owner_matches(client) {
	return valid_ui_client(client) && read_ui_owner() === client;
}

let ui_claim_seq = 0;

function ui_tmp_suffix() {
	let f = fs.open('/dev/urandom', 'r');
	if (f) {
		let bytes = f.read(8);
		f.close();
		if (bytes && length(bytes) === 8) {
			let out = '';
			for (let i = 0; i < 8; i++)
				out += sprintf('%02x', ord(bytes, i));
			return out;
		}
	}
	ui_claim_seq++;
	return sprintf('%d-%d', time(), ui_claim_seq);
}

function claim_ui(client) {
	if (!valid_ui_client(client))
		return { result: 'error', message: '无效的界面客户端' };

	let tmp_file = UI_OWNER_FILE + '.' + client + '.' + ui_tmp_suffix();
	if (!fs.writefile(tmp_file, client + '\n'))
		return { result: 'error', message: '界面控制权写入失败' };

	fs.chmod(tmp_file, 0o600);
	if (!fs.rename(tmp_file, UI_OWNER_FILE)) {
		fs.unlink(tmp_file);
		return { result: 'error', message: '界面控制权保存失败' };
	}
	return { result: 'ok', client: client };
}

function uci_get(u, name, fallback) {
	let v = u.get(CONFIG, SECTION, name);
	return (v != null && v !== '') ? v : fallback;
}

function commit_durable(u) {
	if (!u.commit(CONFIG))
		return { ok: false, error: '配置写入失败' };

	// Flush commit to storage to protect against sudden power loss.
	if (system('sync >/dev/null 2>&1') !== 0)
		return { ok: false, error: '文件系统同步失败' };

	return { ok: true };
}

function clamp_number(value, min_val, max_val) {
	let n = +value;
	if (value == null || value === '' || n !== n) return null;
	if (n < min_val) return min_val;
	if (n > max_val) return max_val;
	return n;
}

function parse_strict_number(value) {
	if (value == null) return null;
	let s = trim(sprintf('%s', value));
	if (s === '' || match(s, /^-?[0-9]+(\.[0-9]+)?$/) == null) return null;
	let n = +s;
	return (n === n) ? n : null;
}

function normalize_curve(curve) {
	let points = [];
	if (curve != null && curve !== '') {
		let s = sprintf('%s', curve);
		let parts = split(s, ',');
		for (let i = 0; i < length(parts); i++) {
			let m = match(parts[i], /^[ \t]*([0-9]+)[ \t]*:[ \t]*([0-9]+)[ \t]*$/);
			if (m) {
				let t = clamp_number(m[1], 0, 130);
				let sp = clamp_number(m[2], 0, 100);
				if (t != null && sp != null)
					push(points, { temp: int(t), speed: int(sp) });
			}
		}
	}

	sort(points, (a, b) => a.temp - b.temp);

	let deduped = [];
	let last_temp = null;
	for (let i = 0; i < length(points); i++) {
		if (points[i].temp !== last_temp) {
			push(deduped, points[i]);
			last_temp = points[i].temp;
		}
	}

	if (length(deduped) === 0) return '';

	let speed_at = function(temp) {
		if (temp <= deduped[0].temp) return deduped[0].speed;
		if (temp >= deduped[length(deduped) - 1].temp) return deduped[length(deduped) - 1].speed;
		for (let i = 1; i < length(deduped); i++) {
			if (temp <= deduped[i].temp) {
				let left = deduped[i - 1];
				let right = deduped[i];
				let ratio = (temp - left.temp) / (right.temp - left.temp);
				return int(left.speed + (right.speed - left.speed) * ratio + 0.5);
			}
		}
		return deduped[length(deduped) - 1].speed;
	};

	let result = [];
	for (let i = 0; i < length(TEMP_POINTS); i++) {
		let sp = clamp_number(speed_at(TEMP_POINTS[i]), 0, 100);
		push(result, sprintf('%d:%d', TEMP_POINTS[i], int(sp ?? 0)));
	}
	return join(',', result);
}

function manual_curve(speed_num) {
	let sp = int(clamp_number(speed_num, 0, 100));
	let result = [];
	for (let i = 0; i < length(TEMP_POINTS); i++)
		push(result, sprintf('%d:%d', TEMP_POINTS[i], sp));
	return join(',', result);
}

function normalize_temp_sources(value) {
	if (type(value) !== 'string' || !TEMP_SOURCE_ALLOWED[value]) return null;
	return value;
}

function canonical_temp_source(value) {
	if (type(value) !== 'string') return 'cpu';
	let tokens = split(trim(value), /[ \t\r\n]+/);
	let seen = {};
	for (let i = 0; i < length(tokens); i++) {
		if (TEMP_SOURCE_ALLOWED[tokens[i]])
			seen[tokens[i]] = true;
	}
	for (let i = 0; i < length(TEMP_SOURCE_IDS); i++) {
		let id = TEMP_SOURCE_IDS[i];
		if (seen[id]) return id;
	}
	return 'cpu';
}

function read_number(path) {
	if (!path || path === '' || !fs.access(path)) return null;
	let data = fs.readfile(path);
	if (data == null) return null;
	let m = match(data, /[-0-9.]+/);
	return m ? parse_strict_number(m[0]) : null;
}

function notify_daemon() {
	let raw_pid = fs.readfile('/var/run/fancontrol.pid');
	if (raw_pid == null) return false;
	let m = match(raw_pid, /^[ \t\r\n]*([0-9]+)[ \t\r\n]*$/);
	if (!m) return false;
	let pid = int(m[1]);
	if (pid < 2) return false;

	// Exact argv[0] match on NUL-delimited cmdline to avoid PID reuse or prefix collision.
	let cmdline = fs.readfile(sprintf('/proc/%d/cmdline', pid));
	if (cmdline == null || cmdline === '') return false;
	let argv = split(cmdline, '\x00');
	if (length(argv) === 0 || argv[0] !== '/usr/bin/fancontrol') return false;

	return system(sprintf('kill -HUP %d >/dev/null 2>&1', pid)) === 0;
}

function runtime_kv(text, name) {
	let lines = split(text, '\n');
	let prefix = name + '=';
	let plen = length(prefix);
	for (let i = 0; i < length(lines); i++) {
		let line = replace(lines[i], /\r$/, '');
		if (substr(line, 0, plen) === prefix)
			return substr(line, plen);
	}
	return null;
}

function status_payload() {
	let runtime = fs.readfile('/var/run/fancontrol.status');
	if (runtime != null) {
		let raw_temp = parse_strict_number(runtime_kv(runtime, 'temperature'));
		let raw_speed = parse_strict_number(runtime_kv(runtime, 'speed'));
		if (raw_temp != null && raw_speed != null) {
			let sample_uptime = parse_strict_number(runtime_kv(runtime, 'sample_uptime'));
			let uptime_raw = fs.readfile('/proc/uptime');
			let current_uptime = null;
			if (uptime_raw != null) {
				let um = match(uptime_raw, /^([0-9]+(\.[0-9]+)?)/);
				if (um) current_uptime = parse_strict_number(um[1]);
			}
			let snapshot_fresh = (
				sample_uptime != null && current_uptime != null &&
				sample_uptime >= 0 && current_uptime >= sample_uptime &&
				(current_uptime - sample_uptime) <= 5
			);

			if (snapshot_fresh) {
				let runtime_control_source = runtime_kv(runtime, 'control_source');
				if (!TEMP_SOURCE_ALLOWED[runtime_control_source || ''])
					runtime_control_source = null;

				let live_speed = read_number('/var/run/fancontrol.speed');
				if (live_speed != null) raw_speed = live_speed;

				let temp_out = '--';
				if (runtime_control_source && raw_temp >= -40000 && raw_temp <= 150000)
					temp_out = int((raw_temp / 1000.0) * 100) / 100;
				let speed_out = int(clamp_number(raw_speed, 0, 100) ?? 0);

				let u_snap = cursor();
				let snap_rpm_file = uci_get(u_snap, 'fan_rpm_file', '/sys/class/hwmon/hwmon0/fan1_input');
				let rpm_out = '--';
				let r_snap = read_number(snap_rpm_file);
				if (r_snap != null && r_snap > 0)
					rpm_out = sprintf('%d', int(r_snap));

				let sources_out = [];
				for (let i = 0; i < length(TEMP_SOURCE_IDS); i++) {
					let sid = TEMP_SOURCE_IDS[i];
					let st = runtime_kv(runtime, 'source_' + sid + '_state') || 'missing';
					if (st !== 'ok' && st !== 'stale' && st !== 'missing' && st !== 'error')
						st = 'error';
					let val = parse_strict_number(runtime_kv(runtime, 'source_' + sid + '_temp'));
					let temp_val = null;
					if (st === 'ok' && val != null && val >= -40000 && val <= 150000)
						temp_val = int((val / 1000.0) * 100) / 100;
					let present_raw = runtime_kv(runtime, 'source_' + sid + '_present');
					let present = (present_raw != null) ? (present_raw === '1') : (st === 'ok');
					push(sources_out, { id: sid, state: st, temp: temp_val, present: present });
				}

				return {
					temp: temp_out,
					speed: speed_out,
					rpm: rpm_out,
					fan_value: rpm_out !== '--' ? rpm_out : speed_out,
					fan_unit: rpm_out !== '--' ? 'RPM' : '%',
					control_source: runtime_control_source,
					sources: sources_out
				};
			}
		}
	}

	let u = cursor();
	let temp_file = uci_get(u, 'thermal_file', '/sys/devices/virtual/thermal/thermal_zone0/temp');
	let fan_file = '/var/run/fancontrol.speed';
	let fan_rpm_file = uci_get(u, 'fan_rpm_file', '/sys/class/hwmon/hwmon0/fan1_input');
	let temp_div = parse_strict_number(uci_get(u, 'temp_div', '1000'));
	let temp_out = '--';
	let speed_out = '--';
	let rpm_out = '--';

	let t = read_number(temp_file);
	if (t != null && temp_div != null && temp_div > 0)
		temp_out = int((t / temp_div) * 100) / 100;

	let s = read_number(fan_file);
	if (s != null)
		speed_out = int(clamp_number(s, 0, 100) ?? 0);

	let r = read_number(fan_rpm_file);
	if (r != null && r > 0)
		rpm_out = sprintf('%d', int(r));

	return {
		temp: temp_out,
		speed: speed_out,
		rpm: rpm_out,
		fan_value: rpm_out !== '--' ? rpm_out : speed_out,
		fan_unit: rpm_out !== '--' ? 'RPM' : '%',
		control_source: null,
		sources: [
			{ id: 'cpu', state: 'missing', temp: null, present: false },
			{ id: 'phy', state: 'missing', temp: null, present: false },
			{ id: 'nvme0', state: 'missing', temp: null, present: false },
			{ id: 'nvme1', state: 'missing', temp: null, present: false }
		]
	};
}

const methods = {
	claim_ui: {
		args: { client: '' },
		call: function(req) {
			return claim_ui(req.args.client);
		}
	},

	get_status: {
		args: { client: '' },
		call: function(req) {
			if (!ui_owner_matches(req.args.client))
				return { result: 'taken_over' };
			return status_payload();
		}
	},

	get_config: {
		args: { client: '' },
		call: function(req) {
			if (!ui_owner_matches(req.args.client))
				return { result: 'taken_over' };
			let u = cursor();
			let mode_val = parse_strict_number(uci_get(u, 'mode', '1'));
			return {
				enable: uci_get(u, 'enable', '1'),
				mode: mode_val != null ? int(mode_val) : 1,
				temp_sources: canonical_temp_source(uci_get(u, 'temp_sources', 'cpu')),
				curve_silent: uci_get(u, 'curve_silent', ''),
				curve_balanced: uci_get(u, 'curve_balanced', ''),
				curve_performance: uci_get(u, 'curve_performance', ''),
				temp_file: uci_get(u, 'thermal_file', '/sys/devices/virtual/thermal/thermal_zone0/temp'),
				fan_file: '/var/run/fancontrol.speed',
				fan_rpm_file: uci_get(u, 'fan_rpm_file', '/sys/class/hwmon/hwmon0/fan1_input'),
				max_speed: '100',
				temp_div: uci_get(u, 'temp_div', '1000')
			};
		}
	},

	set_config: {
		args: { client: '', enable: '', mode: '', temp_sources: '' },
		call: function(req) {
			if (!ui_owner_matches(req.args.client))
				return { result: 'taken_over' };

			let enable = (req.args.enable !== '' && req.args.enable != null) ? sprintf('%s', req.args.enable) : null;
			let mode = (req.args.mode !== '' && req.args.mode != null) ? sprintf('%s', req.args.mode) : null;
			let req_src = (req.args.temp_sources !== '' && req.args.temp_sources != null) ? sprintf('%s', req.args.temp_sources) : null;
			let temp_sources = req_src != null ? normalize_temp_sources(req_src) : null;

			if (enable != null && enable !== '0' && enable !== '1')
				return { result: 'error', message: '无效的开关参数' };
			if (mode != null && mode !== '0' && mode !== '1' && mode !== '2')
				return { result: 'error', message: '无效的模式参数' };
			if (req_src != null && temp_sources == null)
				return { result: 'error', message: '无效的温度来源参数' };
			if (enable == null && mode == null && temp_sources == null)
				return { result: 'error', message: '缺少配置参数' };

			let u = cursor();
			if (enable != null && !u.set(CONFIG, SECTION, 'enable', enable)) {
				u.revert(CONFIG);
				return { result: 'error', message: '写入开关配置失败' };
			}
			if (mode != null && !u.set(CONFIG, SECTION, 'mode', mode)) {
				u.revert(CONFIG);
				return { result: 'error', message: '写入模式配置失败' };
			}
			if (temp_sources != null && !u.set(CONFIG, SECTION, 'temp_sources', temp_sources)) {
				u.revert(CONFIG);
				return { result: 'error', message: '写入温度来源配置失败' };
			}
			if (!ui_owner_matches(req.args.client)) {
				u.revert(CONFIG);
				return { result: 'taken_over' };
			}

			let c = commit_durable(u);
			if (!c.ok) {
				u.revert(CONFIG);
				return { result: 'error', message: c.error };
			}
			let applied = notify_daemon();
			return { result: 'ok', temp_sources: temp_sources, applied: applied };
		}
	},

	sync_service: {
		args: { client: '' },
		call: function(req) {
			if (!ui_owner_matches(req.args.client))
				return { result: 'taken_over' };
			let rc = system(
				'/etc/init.d/fancontrol enable >/dev/null 2>&1 && ' +
				'(/etc/init.d/fancontrol running >/dev/null 2>&1 || ' +
				'(/etc/init.d/fancontrol start >/dev/null 2>&1 && ' +
				'/etc/init.d/fancontrol running >/dev/null 2>&1))'
			);
			return rc === 0
				? { result: 'ok' }
				: { result: 'error', message: '风扇控制服务同步失败' };
		}
	},

	restart: {
		args: { client: '' },
		call: function(req) {
			if (!ui_owner_matches(req.args.client))
				return { result: 'taken_over' };
			let rc = system(
				'/etc/init.d/fancontrol enable >/dev/null 2>&1 && ' +
				'/etc/init.d/fancontrol restart >/dev/null 2>&1 && ' +
				'sleep 1 && /etc/init.d/fancontrol running >/dev/null 2>&1'
			);
			return rc === 0
				? { result: 'ok' }
				: { result: 'error', message: '风扇控制服务重启失败' };
		}
	},

	get_curve: {
		args: { client: '', mode: -1 },
		call: function(req) {
			if (!ui_owner_matches(req.args.client))
				return { result: 'taken_over' };
			let u = cursor();
			let m = int(req.args.mode ?? -1);
			let curve = '';
			if (m === 0) curve = uci_get(u, 'curve_silent', '');
			else if (m === 1) curve = uci_get(u, 'curve_balanced', '');
			else if (m === 2) curve = uci_get(u, 'curve_performance', '');
			else curve = uci_get(u, 'curve', '');
			return { curve: curve };
		}
	},

	set_curve: {
		args: { client: '', curve: '', preset: '', enable: '', mode: '' },
		call: function(req) {
			if (!ui_owner_matches(req.args.client))
				return { result: 'taken_over' };

			let curve = normalize_curve(req.args.curve);
			let preset_name = (req.args.preset !== '' && req.args.preset != null) ? sprintf('%s', req.args.preset) : null;
			let preset = preset_name ? PRESET_TARGETS[preset_name] : null;
			let enable = (req.args.enable !== '' && req.args.enable != null) ? sprintf('%s', req.args.enable) : null;
			let req_mode = (req.args.mode !== '' && req.args.mode != null) ? sprintf('%s', req.args.mode) : null;

			if (curve === '')
				return { result: 'error', message: '无效的曲线数据' };
			if (preset_name != null && !preset)
				return { result: 'error', message: '无效的预设名称' };
			if (enable != null && enable !== '0' && enable !== '1')
				return { result: 'error', message: '无效的开关参数' };
			if (req_mode != null && req_mode !== '0' && req_mode !== '1' && req_mode !== '2')
				return { result: 'error', message: '无效的模式参数' };

			let u = cursor();
			if (!u.set(CONFIG, SECTION, 'curve', curve)) {
				u.revert(CONFIG);
				return { result: 'error', message: '写入曲线配置失败' };
			}
			if (enable != null && !u.set(CONFIG, SECTION, 'enable', enable)) {
				u.revert(CONFIG);
				return { result: 'error', message: '写入开关配置失败' };
			}
			if (preset) {
				if (!u.set(CONFIG, SECTION, preset.option, curve) ||
				    !u.set(CONFIG, SECTION, 'mode', sprintf('%d', preset.mode))) {
					u.revert(CONFIG);
					return { result: 'error', message: '写入预设配置失败' };
				}
			} else if (req_mode != null) {
				if (!u.set(CONFIG, SECTION, 'mode', req_mode)) {
					u.revert(CONFIG);
					return { result: 'error', message: '写入模式配置失败' };
				}
			}
			if (!ui_owner_matches(req.args.client)) {
				u.revert(CONFIG);
				return { result: 'taken_over' };
			}

			let c = commit_durable(u);
			if (!c.ok) {
				u.revert(CONFIG);
				return { result: 'error', message: c.error };
			}
			let applied = notify_daemon();

			let mode_out = preset ? preset.mode : (req_mode != null ? int(req_mode) : int(parse_strict_number(uci_get(u, 'mode', '1')) ?? 1));
			return {
				result: 'ok',
				curve: curve,
				preset: preset_name,
				mode: mode_out,
				applied: applied
			};
		}
	},

	set_manual_curve: {
		args: { client: '', speed: '' },
		call: function(req) {
			if (!ui_owner_matches(req.args.client))
				return { result: 'taken_over' };

			let speed_num = parse_strict_number(req.args.speed);
			if (speed_num == null)
				return { result: 'error', message: '无效的风扇占空比数值' };

			let curve = manual_curve(speed_num);
			let u = cursor();
			if (!u.set(CONFIG, SECTION, 'curve', curve)) {
				u.revert(CONFIG);
				return { result: 'error', message: '写入手动曲线配置失败' };
			}
			if (!ui_owner_matches(req.args.client)) {
				u.revert(CONFIG);
				return { result: 'taken_over' };
			}

			let c = commit_durable(u);
			if (!c.ok) {
				u.revert(CONFIG);
				return { result: 'error', message: c.error };
			}
			let applied = notify_daemon();
			return { result: 'ok', curve: curve, applied: applied };
		}
	}
};

return { 'luci.fancontrol': methods };
