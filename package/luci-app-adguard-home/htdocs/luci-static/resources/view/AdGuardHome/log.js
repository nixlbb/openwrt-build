'use strict';
'require fs';
'require uci';
'require ui';
'require poll';
'require view';
'require view.AdGuardHome.common as common';

var FILES = common.FILES;

function pad(n) {
	return n < 10 ? '0' + n : n;
}

/*
 * AdGuardHome 日志行形如 `2026/12/05 15:25:28.775341 [info] ...`，时间戳是 UTC。
 * 解析时必须显式补 UTC，不能依赖 "2026/12/05 15:25:28 UTC" 这种非标准写法
 * （V8 会得到 Invalid Date）。
 */
function parseLogTime(str, utc) {
	var s = String(str).substring(0, 19).replace(/\//g, '-').replace(' ', 'T') + (utc ? 'Z' : '');
	var dt = new Date(s);
	return isNaN(dt.getTime()) ? null : dt;
}

function formatLogTime(dt, utc) {
	var Y = utc ? dt.getUTCFullYear() : dt.getFullYear();
	var M = utc ? dt.getUTCMonth() : dt.getMonth();
	var D = utc ? dt.getUTCDate() : dt.getDate();
	var h = utc ? dt.getUTCHours() : dt.getHours();
	var m = utc ? dt.getUTCMinutes() : dt.getMinutes();
	var s = utc ? dt.getUTCSeconds() : dt.getSeconds();

	return Y + '/' + pad(M + 1) + '/' + pad(D) + ' ' +
		pad(h) + ':' + pad(m) + ':' + pad(s);
}

function convertLog(str, fromUtc) {
	return String(str).split('\n').map(function(line) {
		var dt = parseLogTime(line, fromUtc);
		return dt ? formatLogTime(dt, !fromUtc) + line.substring(19) : line;
	});
}

function lineToLocal(str) {
	return convertLog(str, true);
}

function lineToUTC(str) {
	return convertLog(str, false);
}

function createAndDownloadFile(fileName, content) {
	var aTag = document.createElement('a');
	var blob = new Blob([ content ]);
	aTag.download = fileName;
	aTag.href = URL.createObjectURL(blob);
	aTag.click();
	URL.revokeObjectURL(blob);
}

return view.extend({
	load: function() {
		return uci.load('AdGuardHome');
	},

	render: function() {
		var logfile = uci.get('AdGuardHome', 'AdGuardHome', 'logfile') || '';
		var hasLog = (logfile !== '');
		var timereplace = (logfile !== 'syslog' && hasLog);

		var logPos = 0;
		var isLogReverse = true;
		var reading = false;
		var readErrorShown = false;
		var isLocalTime = timereplace;

		var ta = E('textarea', {
			'id': 'cbid.logview.1.conf',
			'class': 'cbi-input-textarea',
			'style': 'width:100%;display:block',
			'rows': '32',
			'cols': '60',
			'readonly': 'readonly'
		});

		var reverseCb = E('input', {
			'type': 'checkbox',
			'value': 'reverse',
			'style': 'vertical-align:middle;height:auto',
			'checked': 'checked'
		});
		reverseCb.addEventListener('click', function() {
			ta.value = ta.value.split('\n').reverse().join('\n');
			isLogReverse = !isLogReverse;
		});

		var headerNodes = [ reverseCb, '逆序' ];

		if (timereplace) {
			var localCb = E('input', {
				'type': 'checkbox',
				'value': 'localtime',
				'style': 'vertical-align:middle;height:auto',
				'checked': 'checked'
			});
			localCb.addEventListener('click', function() {
				if (isLocalTime) {
					ta.value = lineToUTC(ta.value).join('\n');
					isLocalTime = false;
				}
				else {
					ta.value = lineToLocal(ta.value).join('\n');
					isLocalTime = true;
				}
			});
			headerNodes.push(localCb, '本地时间');
		}

		var delBtn = E('button', { 'class': 'btn cbi-button cbi-button-reset' }, [ '删除日志' ]);
		delBtn.addEventListener('click', function(ev) {
			ev.preventDefault();
			var target = (logfile === 'syslog') ? '/tmp/AdGuardHometmp.log' : logfile;
			common.helper([ 'log-clear', target ]).then(function(res) {
				if (res && res.code !== 0) {
					var msg = ((res.stderr || '') + (res.stdout || '')).trim() || '清空失败';
					ui.addNotification(null, E('p', '清空日志失败：' + msg), 'error');
					return;
				}
				ta.value = '';
				logPos = 0;   /* 文件被截断，读取位置也要归零 */
			}).catch(function(err) {
				ui.addNotification(null, E('p', '清空日志失败：' + (err && err.message ? err.message : String(err))), 'error');
			});
		});

		var dlBtn = E('button', { 'class': 'btn cbi-button' }, [ '下载日志' ]);
		dlBtn.addEventListener('click', function(ev) {
			ev.preventDefault();
			var dt = new Date();
			var stamp = (dt.getMonth() + 1) + '-' + dt.getDate() + '-' + dt.getHours() + '_' + dt.getMinutes();
			createAndDownloadFile('AdGuardHome' + stamp + '.log', ta.value);
		});

		function readLog() {
			var target = logfile;
			var pre = Promise.resolve();

			if (logfile === 'syslog') {
				target = '/tmp/AdGuardHometmp.log';
				pre = common.fileExists('/var/run/AdGuardHomesyslog').then(function(exists) {
					var start = exists
						? Promise.resolve()
						: common.helper([ 'syslog-start' ]);

					return start.then(function() {
						return fs.write('/var/run/AdGuardHomesyslog', '1');
					});
				});
			}

			return pre.then(function() {
				/* 首次只读末尾 200KB。日志可能有几百 KB，一次性 tail 整个文件
				 * 会超过 rpcd file.exec 的输出上限，页面反而一片空白。 */
				if (logPos === 0) {
					return common.helper([ 'log-size', target ]).then(function(r) {
						var size = parseInt((r.stdout || '0').trim(), 10) || 0;
						var n = Math.min(size, 200000);
						logPos = size;
						return common.helper([ 'log-tail', target, String(n) ]);
					});
				}

				return common.helper([ 'log-since', target, String(logPos) ]).then(function(res) {
					var out = (res && res.stdout) || '';
					if (out !== '') {
						logPos += new TextEncoder().encode(out).length;
						return res;
					}
					return common.helper([ 'log-size', target ]).then(function(sr) {
						var curSize = parseInt(((sr && sr.stdout) || '0').trim(), 10) || 0;
						if (curSize < logPos) {
							logPos = 0;
							ta.value = '';
						}
						return res;
					}).catch(function() { return res; });
				});
			}).then(function(res) {
				var data = res.stdout || '';
				if (data === '')
					return;

				var cleaned = data.replace(/\n$/, '');
				if (isLocalTime) {
					var lines = lineToLocal(cleaned);
					if (isLogReverse) {
						var revL = lines.reverse().join('\n');
						ta.value = ta.value ? (revL + '\n' + ta.value) : revL;
					}
					else {
						ta.value += lines.join('\n') + '\n';
					}
				}
				else {
					if (isLogReverse) {
						var revR = cleaned.split('\n').reverse().join('\n');
						ta.value = ta.value ? (revR + '\n' + ta.value) : revR;
					}
					else {
						ta.value += cleaned + '\n';
					}
				}
			}).catch(function(err) {
				if (!readErrorShown) {
					readErrorShown = true;
					ui.addNotification(null, E('p', '读取日志失败：' + (err && err.message ? err.message : String(err))), 'warning');
				}
			});
		}

		/* 防止两路轮询（例如页面重复渲染）同时读同一段日志，导致内容翻倍 */
		var pollFn = null;
		function pollOnce() {
			if (!document.body.contains(ta)) {
				if (pollFn) poll.remove(pollFn);
				return Promise.resolve();
			}
			if (reading)
				return Promise.resolve();

			reading = true;
			return readLog().finally(function() { reading = false; });
		}

		var nodes = [ E('div', {}, headerNodes.concat([ ta ])) ];

		if (hasLog) {
			nodes.push(E('div', {
				'style': 'display:flex;justify-content:flex-end;gap:10px;margin-top:12px;margin-bottom:-14px;padding-right:8px'
			}, [ delBtn, dlBtn ]));
			/* poll.add 会立刻触发一次，不要再单独调用 pollOnce()：
			 * 两次并发读会让 logPos 还没来得及更新，日志被重复显示一遍。 */
			pollFn = L.bind(pollOnce, this);
			poll.add(pollFn, 3);
		}
		else {
			ta.value = '请在设置里填写日志路径以启用日志';
		}

		return E('fieldset', { 'class': 'cbi-section' }, nodes);
	}
});
