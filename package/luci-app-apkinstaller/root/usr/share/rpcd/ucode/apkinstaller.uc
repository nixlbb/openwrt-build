'use strict';

import { chmod, lsdir, lstat, mkdir, open, popen, readfile, stat, unlink, writefile } from 'fs';

const BASE_DIR = '/tmp/apkinstaller';
const STATE_DIR = '/tmp/apkinstaller-state';
const LOG_FILE = STATE_DIR + '/install.log';
const PID_FILE = STATE_DIR + '/install.pid';
const RC_FILE = STATE_DIR + '/install.rc';
const RUNNER_FILE = STATE_DIR + '/run_install.sh';
const MAX_LOG_BYTES = 200000;

function ensure_dir() {
	mkdir(BASE_DIR);
	mkdir(STATE_DIR);
}

function valid_apk_name(name) {
	if (type(name) !== 'string' || length(name) === 0 || length(name) > 200)
		return false;
	if (index(name, '/') >= 0 || index(name, '..') >= 0)
		return false;
	return match(name, /^[A-Za-z0-9._+-]+\.[aA][pP][kK]$/) != null;
}

function is_running() {
	let pid_str = trim(readfile(PID_FILE) ?? '');
	if (pid_str === 'starting') {
		let st = stat(PID_FILE);
		if (!st || (time() - (st.mtime || 0)) > 15) {
			unlink(PID_FILE);
			return false;
		}
		return true;
	}
	if (!match(pid_str, /^[0-9]+$/)) {
		if (pid_str !== '')
			unlink(PID_FILE);
		return false;
	}
	if (stat('/proc/' + pid_str) == null) {
		unlink(PID_FILE);
		return false;
	}
	let cmdline = replace(readfile('/proc/' + pid_str + '/cmdline') ?? '', /\x00/g, ' ');
	if (cmdline !== '' && index(cmdline, 'apk') < 0 && index(cmdline, 'run_install.sh') < 0) {
		unlink(PID_FILE);
		return false;
	}
	return true;
}

function sh_quote(s) {
	return "'" + replace(sprintf('%s', s ?? ''), /'/g, "'\\''") + "'";
}

const methods = {
	list_files: {
		call: function() {
			ensure_dir();
			let entries = lsdir(BASE_DIR) || [];
			let files = [];
			for (let i = 0; i < length(entries); i++) {
				let name = entries[i];
				if (!valid_apk_name(name)) continue;
				let st = lstat(BASE_DIR + '/' + name);
				if (!st || st.type !== 'file') continue;
				push(files, {
					name: name,
					size: st.size || 0,
					mtime: st.mtime || 0
				});
			}
			sort(files, function(a, b) { return (b.mtime || 0) - (a.mtime || 0); });
			return { files: files, running: is_running() };
		}
	},

	install: {
		args: { filename: '', allow_untrusted: true },
		call: function(req) {
			ensure_dir();
			if (is_running())
				return { code: 1, error: '当前有安装任务正在进行中，请稍候。' };

			let name = req?.args?.filename ?? '';
			if (!valid_apk_name(name))
				return { code: 1, error: '无效的软件包文件名（仅支持 .apk 文件）。' };

			let path = BASE_DIR + '/' + name;
			let st = lstat(path);
			if (!st || st.type !== 'file')
				return { code: 1, error: '未找到已上传的文件：' + name };

			let untrusted = (req?.args?.allow_untrusted !== false && req?.args?.allow_untrusted !== 0 && req?.args?.allow_untrusted !== '0');
			let cmd = untrusted
				? sprintf('apk add --allow-untrusted --verbose %s', sh_quote(path))
				: sprintf('apk add --verbose %s', sh_quote(path));

			let now = '';
			let dp = popen('date "+%Y-%m-%d %H:%M:%S"', 'r');
			if (dp) {
				now = trim(dp.read('all') ?? '');
				dp.close();
			}

			unlink(RC_FILE);
			let header = sprintf('[%s] 执行命令: %s\n', now, cmd);
			if (writefile(LOG_FILE, header) == null)
				return { code: 1, error: '写入安装日志失败，请检查 /tmp/apkinstaller-state 目录权限。' };

			let script = sprintf(
				"#!/bin/sh\n" +
				"trap '' HUP\n" +
				"PID_FILE=%s\n" +
				"LOG_FILE=%s\n" +
				"RC_FILE=%s\n" +
				"trap 'rm -f \"$PID_FILE\"' EXIT\n" +
				"echo \"$$\" > \"$PID_FILE\"\n" +
				"echo \"[$(date '+%%Y-%%m-%%d %%H:%%M:%%S')] 开始执行安装...\" >> \"$LOG_FILE\"\n" +
				"if command -v stdbuf >/dev/null 2>&1; then\n" +
				"\tstdbuf -oL -eL %s >> \"$LOG_FILE\" 2>&1\n" +
				"else\n" +
				"\t%s >> \"$LOG_FILE\" 2>&1\n" +
				"fi\n" +
				"rc=$?\n" +
				"echo \"$rc\" > \"$RC_FILE\"\n" +
				"echo \"[$(date '+%%Y-%%m-%%d %%H:%%M:%%S')] [完成] 退出码: $rc\" >> \"$LOG_FILE\"\n" +
				"rm -f \"$PID_FILE\"\n" +
				"exit \"$rc\"\n",
				sh_quote(PID_FILE),
				sh_quote(LOG_FILE),
				sh_quote(RC_FILE),
				cmd,
				cmd
			);

			if (writefile(RUNNER_FILE, script) == null)
				return { code: 1, error: '创建安装任务脚本失败。' };
			chmod(RUNNER_FILE, 0o700);

			writefile(PID_FILE, 'starting');
			let launcher = sprintf(
				"if command -v setsid >/dev/null 2>&1; then\n" +
				"\tsetsid sh %s </dev/null >/dev/null 2>&1 &\n" +
				"elif command -v nohup >/dev/null 2>&1; then\n" +
				"\tnohup sh %s </dev/null >/dev/null 2>&1 &\n" +
				"else\n" +
				"\tsh %s </dev/null >/dev/null 2>&1 &\n" +
				"fi",
				sh_quote(RUNNER_FILE),
				sh_quote(RUNNER_FILE),
				sh_quote(RUNNER_FILE)
			);
			let sr = system(launcher);
			if (sr !== 0) {
				unlink(PID_FILE);
				return { code: 1, error: '启动安装任务失败（exit=' + sr + '）。' };
			}

			return { code: 0, command: cmd, filename: name };
		}
	},

	get_log: {
		call: function() {
			ensure_dir();
			let log = '';
			let truncated = false;
			let lst = stat(LOG_FILE);
			if (lst && (lst.size || 0) > 0) {
				let fsz = lst.size || 0;
				if (fsz > MAX_LOG_BYTES) {
					let fp = open(LOG_FILE, 'r');
					if (fp) {
						fp.seek(fsz - MAX_LOG_BYTES, 0);
						log = '...（日志超过 200KB，仅显示末尾内容）...\n' + (fp.read(MAX_LOG_BYTES) ?? '');
						fp.close();
						truncated = true;
					}
				} else {
					log = readfile(LOG_FILE) ?? '';
				}
			}
			let running = is_running();
			let rc = null;
			let rc_str = trim(readfile(RC_FILE) ?? '');
			if (match(rc_str, /^[0-9]+$/))
				rc = int(rc_str);
			return { log: log, running: running, exit_code: rc, truncated: truncated };
		}
	},

	clear_log: {
		call: function() {
			ensure_dir();
			if (is_running())
				return { code: 1, error: '安装进行中，请等待结束后再清空日志。' };
			writefile(LOG_FILE, '');
			unlink(RC_FILE);
			return { code: 0 };
		}
	},

	delete_file: {
		args: { filename: '' },
		call: function(req) {
			ensure_dir();
			if (is_running())
				return { code: 1, error: '安装进行中，暂时无法删除文件。' };
			let name = req?.args?.filename ?? '';
			if (!valid_apk_name(name))
				return { code: 1, error: '无效的文件名。' };
			let path = BASE_DIR + '/' + name;
			let st = lstat(path);
			if (!st || st.type !== 'file')
				return { code: 1, error: '文件不存在：' + name };
			if (!unlink(path))
				return { code: 1, error: '删除文件失败：' + name };
			return { code: 0 };
		}
	}
};

return { 'luci.apkinstaller': methods };
