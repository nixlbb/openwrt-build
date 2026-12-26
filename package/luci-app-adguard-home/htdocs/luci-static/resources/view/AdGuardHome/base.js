'use strict';
'require fs';
'require uci';
'require ui';
'require dom';
'require poll';
'require form';
'require view';
'require view.AdGuardHome.common as common';

var FILES = common.FILES;

var SELECT_ARROW_SVG = 'url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'12\' height=\'8\'%3E%3Cpath d=\'M0 0h12L6 8z\' fill=\'%23000000\'/%3E%3C/svg%3E")';

function escapeHtml(str) {
	return String(str == null ? '' : str)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

function prependReversed(existing, chunk) {
	var cleaned = String(chunk || '').replace(/\n$/, '');
	if (cleaned === '')
		return existing;
	var rev = cleaned.split('\n').reverse().join('\n');
	return existing ? (rev + '\n' + existing) : rev;
}

/* ---------------------------------------------------------------------------
 * 页面数据采集
 * ------------------------------------------------------------------------- */

async function getCoreInfo() {
	var binpath = uci.get('AdGuardHome', 'AdGuardHome', 'binpath') || '/usr/bin/AdGuardHome';
	var configpath = uci.get('AdGuardHome', 'AdGuardHome', 'configpath') || '/etc/AdGuardHome.yaml';
	var httpport = uci.get('AdGuardHome', 'AdGuardHome', 'httpport') || '3000';
	var workdir = uci.get('AdGuardHome', 'AdGuardHome', 'workdir') || '/etc/AdGuardHome';
	var logfile = uci.get('AdGuardHome', 'AdGuardHome', 'logfile') || '';

	var missing = [];
	var configExists = await common.fileExists(configpath);
	if (!configExists)
		missing.push('没有配置文件');

	var binExists = await common.fileExists(binpath);
	var version = '';

	if (!binExists) {
		missing.push('没有核心');
	}
	else {
		var out = await common.getVersion(binpath);
		var m = out.match(/version\s+([^,\n]+)/);
		version = m ? m[1].trim() : '';
		if (version === '')
			version = '内核异常';
	}

	var dnsPort = '?';
	if (configExists) {
		var cfg = await common.readFile(configpath);
		var dm = cfg.match(/^dns:\s*$/m);
		if (dm) {
			var pm = cfg.slice(dm.index).match(/^\s*port:\s*(\S+)/m);
			if (pm)
				dnsPort = pm[1];
		}
	}

	return {
		binpath: binpath,
		configpath: configpath,
		httpport: httpport,
		workdir: workdir,
		logfile: logfile,
		versionStr: (version ? version + ' ' : '') + missing.join(' '),
		binExists: binExists,
		configExists: configExists,
		dnsPort: dnsPort
	};
}

/* ---------------------------------------------------------------------------
 * “升级核心”组件
 * ------------------------------------------------------------------------- */

var UpdateCore = form.DummyValue.extend({
	renderWidget: function(section_id, option_index, cfgvalue) {
		var logPos = 0;
		var reverse = false;
		var pollFn = null;

		function stopPolling() {
			if (pollFn) {
				poll.remove(pollFn);
				pollFn = null;
			}
		}

		var updateBtn = E('button', {
			'class': 'btn cbi-button cbi-button-apply',
			'id': 'apply_update_button',
			'style': 'margin-right:10px'
		}, [ '更新核心版本' ]);

		var forceBtn = E('button', {
			'class': 'btn cbi-button cbi-button-apply',
			'id': 'apply_forceupdate_button',
			'style': 'display:none'
		}, [ '强制更新核心' ]);

		var ta = E('textarea', {
			'id': 'cbid.logview.1.conf',
			'class': 'cbi-input-textarea',
			'style': 'width:100%;display:block',
			'rows': '5',
			'cols': '60',
			'readonly': 'readonly'
		});

		var reverseCb = E('input', {
			'type': 'checkbox',
			'id': 'reversetag',
			'style': 'vertical-align:middle;height:auto'
		});

		var logView = E('div', { 'id': 'logview', 'style': 'display:none' }, [
			reverseCb, '逆序', ta
		]);

		reverseCb.addEventListener('click', function() {
			ta.value = ta.value.split('\n').reverse().join('\n');
			reverse = !reverse;
		});

		function finish() {
			stopPolling();

			return common.helper([ 'log-since', FILES.updateLog, String(logPos) ]).then(function(res) {
				var data = res.stdout || '';
				if (data) {
					logPos += new TextEncoder().encode(data).length;
					if (reverse)
						ta.value = prependReversed(ta.value, data);
					else
						ta.value += data;
				}
			}).catch(function() {}).then(function() {
				updateBtn.disabled = false;
				return common.fileExists(FILES.updateFailed).then(function(failed) {
					updateBtn.textContent = failed ? '更新失败' : '已更新';
					if (!failed) {
						var bp = uci.get('AdGuardHome', 'AdGuardHome', 'binpath') || '/usr/bin/AdGuardHome';
						common.getVersion(bp).then(function(out) {
							var m = String(out || '').match(/version\s+([^,\n]+)/);
							var verEl = document.getElementById('updateversion');
							if (verEl && m && m[1])
								verEl.textContent = m[1].trim();
						}).catch(function() {});
					}
				});
			});
		}

		function pollCheck() {
			logView.style.display = 'block';
			stopPolling();

			pollFn = L.bind(function() {
				return common.helper([ 'log-since', FILES.updateLog, String(logPos) ]).then(function(res) {
					var data = res.stdout || '';
					if (data === '')
						return common.fileExists(FILES.updateRunning).then(function(running) {
							if (!running)
								return finish();
						});

					logPos += new TextEncoder().encode(data).length;

					if (reverse)
						ta.value = prependReversed(ta.value, data);
					else
						ta.value += data;
				}).catch(function() {});
			}, this);

			poll.add(pollFn, 3);
		}

		function startUpdate(force) {
			var pending = uci.changes ? uci.changes() : {};
			var aghChanges = (pending && pending.AdGuardHome) || [];
			var watchKeys = [ 'gh_proxy_enabled', 'gh_proxy_list', 'core_version', 'binpath', 'upxflag' ];
			var hasUnsaved = Array.isArray(aghChanges) && aghChanges.some(function(c) {
				return c && c.length >= 3 && watchKeys.indexOf(c[2]) >= 0;
			});
			if (hasUnsaved) {
				ui.addNotification(null, E('p', '检测到未保存的更新或 GitHub 代理设置，本次更新仍按已保存配置执行；如需生效请先点击「保存并应用」。'), 'info');
			}
			logPos = 0;
			ta.value = '';
			updateBtn.disabled = true;
			updateBtn.textContent = '检查中...';
			forceBtn.style.display = 'inline';
			var args = force ? [ 'update-start', 'force' ] : [ 'update-start' ];

			common.helper(args).then(function(res) {
				var out = ((res && res.stdout) || '').trim();
				if (out === 'already_running') {
					ui.addNotification(null, E('p', '已有更新任务正在运行，已接入日志输出。'), 'info');
				}
				pollCheck();
			}).catch(function(err) {
				updateBtn.disabled = false;
				updateBtn.textContent = '更新失败';
				ui.addNotification(null, E('p', '启动更新失败：' + (err && err.message ? err.message : String(err))), 'error');
			});
		}

		updateBtn.addEventListener('click', function() { startUpdate(false); });
		forceBtn.addEventListener('click', function() { startUpdate(true); });

		var nodes = [ updateBtn, forceBtn, logView ];

		Promise.all([
			common.fileExists(FILES.updateRunning),
			common.fileExists(FILES.updateFailed)
		]).then(function(res) {
			if (res[0]) {
				updateBtn.disabled = true;
				updateBtn.textContent = '检查中...';
				forceBtn.style.display = 'inline';
				pollCheck();
			}
			else if (res[1]) {
				updateBtn.disabled = false;
				updateBtn.textContent = '更新失败';
				forceBtn.style.display = 'inline';
				logView.style.display = 'block';
				common.helper([ 'log-tail', FILES.updateLog, '200000' ]).then(function(r) {
					if (r && r.stdout)
						ta.value = r.stdout;
				}).catch(function() {});
			}
		});

		return E('div', {}, nodes);
	}
});

/* ---------------------------------------------------------------------------
 * “修改管理密码”组件
 * ------------------------------------------------------------------------- */

function loadScript(url) {
	return new Promise(function(resolve, reject) {
		var s = E('script', { 'src': url });
		s.addEventListener('load', resolve);
		s.addEventListener('error', reject);
		document.head.appendChild(s);
	});
}

var ChpassValue = form.Value.extend({
	/* 不回显 UCI 中残留的旧哈希，密码框始终从空白开始 */
	cfgvalue: function() {
		return '';
	},

	renderWidget: function(section_id, option_index, cfgvalue) {
		var self = this;
		var input = form.Value.prototype.renderWidget.apply(this, arguments);

		var btn = E('button', {
			'class': 'btn cbi-button cbi-button-apply',
			'type': 'button'
		}, [ '载入计算模块' ]);

		btn.addEventListener('click', function(ev) {
			var b = ev.currentTarget;

			/* 第一次点击：加载 bcrypt 库，按钮变成“计算” */
			if (typeof window.TwinBcrypt === 'undefined') {
				b.disabled = true;
				b.textContent = '载入中';
				return loadScript(L.resource('twin-bcrypt.min.js')).then(function() {
					b.textContent = '计算';
					b.disabled = false;
				}).catch(function() {
					b.textContent = '载入计算模块';
					b.disabled = false;
					ui.addNotification(null, E('p', '加载密码计算模块失败，请检查静态资源或刷新页面重试。'), 'error');
				});
			}

			/* 输入框可能带 widget. 前缀，按 hashpass 后缀取当前控件 */
			var lv = document.querySelector('input[id*="AdGuardHome.AdGuardHome.hashpass"]')
				|| btn.closest('[data-agh-chpass]').querySelector('input');

			if (!lv || !lv.value)
				return;

			/* 已经是 bcrypt 哈希就不再重复计算 */
			if (/^\$2[aby]\$/.test(lv.value)) {
				b.style.display = 'none';
				return;
			}

			var origText = b.textContent;
			b.disabled = true;
			b.textContent = '计算中…';
			window.setTimeout(function() {
				try {
					lv.value = window.TwinBcrypt.hashSync(lv.value);
					lv.dispatchEvent(new Event('change', { bubbles: true }));
					b.textContent = origText;
					b.style.display = 'none';
				}
				catch (err) {
					b.textContent = origText;
					b.disabled = false;
					ui.addNotification(null, E('p', '密码计算失败：' + (err && err.message ? err.message : String(err))), 'error');
				}
			}, 20);
		});

		input.addEventListener('input', function(ev) {
			var val = ev.target && ev.target.value ? ev.target.value : '';
			if (!/^\$2[aby]\$/.test(val)) {
				btn.disabled = false;
				btn.style.display = '';
			}
		});

		var wrap = E('div', {}, [ input, E('div', { 'style': 'margin-top:8px' }, [ btn ]) ]);
		wrap.setAttribute('data-agh-chpass', '1');
		return wrap;
	}
});

/* ---------------------------------------------------------------------------
 * 路径校验：只校验，不产生任何副作用
 * ------------------------------------------------------------------------- */

function pathNotDirValidator() {
	return function(section_id, value) {
		var self = this;

		if (!value || value === 'syslog')
			return form.Value.prototype.write.call(self, section_id, value);

		/* 只校验，不删除任何东西。路径不存在是正常的（新建文件），
		 * 只有“已存在且是目录”才拦下来。 */
		return fs.stat(value).then(function(st) {
			return st;
		}, function() {
			return null;
		}).then(function(st) {
			if (st && st.type === 'directory') {
				var msg = '路径是一个目录：' + ' ' + value;
				ui.addNotification(null, E('p', [ msg ]), 'error');
				throw new Error(msg);
			}
			return form.Value.prototype.write.call(self, section_id, value);
		});
	};
}

function pathNotFileValidator() {
	return function(section_id, value) {
		var self = this;

		return fs.stat(value).then(function(st) {
			return st;
		}, function() {
			return null;
		}).then(function(st) {
			if (st && st.type === 'file') {
				var msg = '路径是一个文件：' + ' ' + value;
				ui.addNotification(null, E('p', [ msg ]), 'error');
				throw new Error(msg);
			}
			return form.Value.prototype.write.call(self, section_id, String(value || '').replace(/\/$/, ''));
		});
	};
}

/* ---------------------------------------------------------------------------
 * 视图
 * ------------------------------------------------------------------------- */


return view.extend({
	load: function() {
		return uci.load('AdGuardHome').then(function() {
			return getCoreInfo();
		});
	},


	render: function(info) {
		var m, s, o;

		m = new form.Map('AdGuardHome', 'AdGuard Home',
			'全网络广告和跟踪程序拦截 DNS 服务器，默认账号和密码均为：admin');

		/* ---- 状态横幅 ---- */
		var statusP = E('p', { 'id': 'AdGuardHome_status' }, E('em', '获取数据中...'));

		function buildStatus(running, redirected) {
			if (running) {
				var curPort = uci.get('AdGuardHome', 'AdGuardHome', 'httpport') || info.httpport || '3000';
				var host = window.location.hostname || '';
				if (host.indexOf(':') >= 0 && host.charAt(0) !== '[')
					host = '[' + host + ']';
				var url = window.location.protocol.toLowerCase() + '//' + host + ':' + curPort;

				return E([
					E('em', [ E('b', { 'style': 'color:green' }, 'AdGuardHome ' + '运行中') ]),
					E('em', [ ' ', E('b', { 'style': redirected ? 'color:green' : 'color:red' },
						redirected ? '已重定向' : '未重定向'), ' ' ]),
					E('input', {
						'class': 'cbi-button cbi-button-reload',
						'type': 'button',
						'value': '  ' + '打开网页界面',
						'click': function() { window.open(url); }
					})
				]);
			}

			return E([
				E('em', [ E('b', { 'style': 'color:red' }, 'AdGuardHome ' + '未运行') ]),
				E('em', [ E('b', { 'style': 'color:red' }, '未重定向') ])
			]);
		}

		var observers = [];
		function updateStatus() {
			if (!document.body.contains(statusP)) {
				poll.remove(updateStatus);
				observers.forEach(function(ob) { try { ob.disconnect(); } catch (e) {} });
				observers = [];
				return Promise.resolve();
			}
			return common.isRunning().then(function(running) {
				if (!running)
					return buildStatus(false, false);

				return common.readFile(FILES.redirectFlag).then(function(flag) {
					return buildStatus(true, String(flag).trim() === '1');
				});
			}).then(function(node) {
				dom.content(statusP, node);
			}).catch(function() {
				dom.content(statusP, buildStatus(false, false));
			});
		}

		poll.add(updateStatus, 2);

		/* 使用 LuCI 原生 uci-applied 事件刷新状态，兼容多语言且避免重复挂载 */
		window.__aghUpdateStatus = updateStatus;
		if (!window.__aghSaveListenerBound) {
			window.__aghSaveListenerBound = true;
			document.addEventListener('uci-applied', function() {
				if (typeof window.__aghUpdateStatus === 'function') {
					window.setTimeout(window.__aghUpdateStatus, 1200);
					window.setTimeout(window.__aghUpdateStatus, 4000);
				}
			});
		}

		/* ---- 状态横幅（作为表单 section，重新渲染时不会丢） ---- */
		var sStatus = m.section(form.NamedSection, 'AdGuardHome', 'AdGuardHome');
		sStatus.anonymous = true;
		var oStatus = sStatus.option(form.DummyValue, '_agh_status');
		oStatus.rawhtml = true;
		oStatus.cfgvalue = function() {
			return E('fieldset', { 'class': 'cbi-section' }, statusP);
		};

		/* ---- 表单 ---- */
		s = m.section(form.NamedSection, 'AdGuardHome', 'AdGuardHome');
		s.tab('basic', '主要设置');
		s.tab('core', '内核设置');
		s.tab('other', '其它设置');

		/* 主要设置 */
		o = s.taboption('basic', form.Flag, 'enabled', '启用');
		o.default = '0';
		o.rmempty = false;

		o = s.taboption('basic', form.Flag, 'waitonboot', '开机网络正常才启动');
		o.default = '1';
		o.rmempty = false;

		o = s.taboption('basic', form.Value, 'httpport', '网页管理端口');
		o.placeholder = '3000';
		o.default = '3000';
		o.datatype = 'port';
		o.rmempty = false;

		o = s.taboption('basic', form.ListValue, 'core_version', '核心版本');
		o.value('latest', '最新版');
		o.value('beta', '测试版');
		o.default = 'latest';

		o = s.taboption('basic', form.ListValue, 'gh_proxy_enabled', 'GitHub 代理');
		o.default = '0';
		o.value('0', '关闭');
		o.value('1', '开启');
		o.description = '开启后将自动测速下方预置列表，放弃超时地址，优先选用延迟最低的可用代理；失败后自动切换下一个。';

		o = s.taboption('basic', form.DynamicList, 'gh_proxy_list', 'GitHub 代理预置列表');
		o.placeholder = 'https://your-gh-proxy.example.com';
		o.depends('gh_proxy_enabled', '1');
		o.description = '可自行增加或删除预置代理地址，仅在上方「GitHub 代理」选为「开启」时参与测速优选。';

		o = s.taboption('basic', UpdateCore, 'restart', '更新核心');
		o.rmempty = true;
		o.write = function() {};
		o.remove = function() {};
		o.description = '当前核心版本:' +
			'<strong><font id="updateversion" color="green">' + escapeHtml(info.versionStr) + '</font></strong>';

		o = s.taboption('basic', form.ListValue, 'redirect', '重定向模式');
		o.value('none', '无');
		o.value('dnsmasq-upstream', '作为 dnsmasq 的上游服务器');
		o.value('redirect', '重定向 53 端口到 AdGuardHome');
		o.value('exchange', '使用 53 端口替换 dnsmasq');
		o.default = 'none';
		o.rmempty = true;

		o = s.taboption('basic', ChpassValue, 'hashpass', '更改登录密码',
			'输入新密码，点『载入计算模块』，再点『计算』，最后保存并应用');
		o.default = '';
		o.datatype = 'string';
		o.rmempty = true;

		/* 内核设置 */
		o = s.taboption('core', form.Value, 'binpath', '执行文件路径',
			'AdGuardHome 执行文件路径 如果没有执行文件将自动下载');
		o.default = '/usr/bin/AdGuardHome';
		o.datatype = 'string';
		o.rmempty = false;
		o.write = pathNotDirValidator();

		o = s.taboption('core', form.ListValue, 'upxflag', '下载后使用 upx 压缩执行文件',
			'减小执行文件空间占用，但是可能压缩后有兼容性问题');
		o.value('', '无');
		o.value('-1', '快速压缩');
		o.value('-9', '更好的压缩');
		o.value('--best', '最好的压缩(大文件可能慢)');
		o.value('--brute', '尝试所有可能的压缩方法和过滤器[慢]');
		o.value('--ultra-brute', '尝试更多变体压缩手段[很慢]');
		o.default = '';
		o.rmempty = true;

		o = s.taboption('core', form.Value, 'configpath', '配置文件路径', 'AdGuardHome 配置文件路径');
		o.default = '/etc/AdGuardHome.yaml';
		o.datatype = 'string';
		o.rmempty = false;
		o.write = pathNotDirValidator();

		o = s.taboption('core', form.Value, 'workdir', '工作目录',
			'AdGuardHome 工作目录包含规则，审计日志和数据库');
		o.default = '/etc/AdGuardHome';
		o.datatype = 'string';
		o.rmempty = false;
		o.write = pathNotFileValidator();

		o = s.taboption('core', form.Value, 'logfile', '运行日志路径',
			'AdGuardHome 运行日志文件；填 syslog 写入系统日志；留空则不记录日志');
		o.datatype = 'string';
		o.rmempty = true;
		o.write = pathNotDirValidator();

		/* 其它设置 */
		o = s.taboption('other', form.DynamicList, 'upprotect', '系统升级时保留文件');
		o.value('$binpath', '核心执行文件');
		o.value('$configpath', '配置文件');
		o.value('$logfile', '日志文件');
		o.value('$workdir/data/sessions.db', 'sessions.db');
		o.value('$workdir/data/stats.db', 'stats.db');
		o.value('$workdir/data/querylog.json', '审计日志.json');
		o.value('$workdir/data/filters', '过滤器');
		o.rmempty = true;

		var backupfile = s.taboption('other', form.DynamicList, 'backupfile',
			'在关机时备份工作目录文件', '在工作目录/data 为空的时候恢复');
		backupfile.value('filters', 'filters');
		backupfile.value('stats.db', 'stats.db');
		backupfile.value('querylog.json', 'querylog.json');
		backupfile.value('sessions.db', 'sessions.db');

		var backupwdpath = s.taboption('other', form.Value, 'backupwdpath', '工作目录备份路径');
		backupwdpath.default = '/etc/AdGuardHome';
		backupwdpath.datatype = 'string';
		backupwdpath.rmempty = false;
		backupwdpath.write = pathNotFileValidator();

		[ 'filters', 'stats.db', 'querylog.json', 'sessions.db' ].forEach(function(name) {
			backupwdpath.depends('backupfile', name);
		});

		fs.list(info.workdir + '/data').then(function(entries) {
			for (var i = 0; i < entries.length; i++) {
				var name = entries[i].name;
				if ([ 'filters', 'stats.db', 'querylog.json', 'sessions.db' ].indexOf(name) >= 0)
					continue;
				backupfile.value(name, name);
				backupwdpath.depends('backupfile', name);
			}
		}).catch(function() {});

		o = s.taboption('other', form.DynamicList, 'crontab', '计划任务',
			'请在计划任务中修改时间和参数');
		o.value('autohost', '自动更新 ipv6 主机并重启 AdGuardHome');

		return m.render().then(function(node) {
			/* 状态横幅放在标题/说明之后、表单之前 */
			var wrap = E('div', {}, [].concat(node));

			/* 去掉多选下拉里的“自定义输入”行，只保留预设选项 */
			Array.prototype.forEach.call(wrap.querySelectorAll('.cbi-dropdown'), function(dd) {
				if (dd.__aghStripped)
					return;
				dd.__aghStripped = true;
				dd.style.position = 'relative';
				var arrow = dd.querySelector('.open');
				if (arrow) {
					/* 和主题 select 用同一个 12x8 的 SVG 箭头 */
					arrow.style.cssText += 'position:absolute;right:12px;top:50%;transform:translateY(-50%);' +
						'width:12px;height:8px;margin:0;padding:0;border:0;font-size:0;' +
						'background-repeat:no-repeat;background-position:center;background-size:12px 8px;';
					arrow.style.backgroundImage = SELECT_ARROW_SVG;
				}
				var clean = function() {
					Array.prototype.forEach.call(dd.querySelectorAll('ul.dropdown > li'), function(li) {
						if (li.hasAttribute('unselectable') && li.querySelector('input[type="text"]'))
							li.parentNode.removeChild(li);
					});
					/* 占位符不要 -- 前缀 */
					Array.prototype.forEach.call(dd.querySelectorAll('li[placeholder]'), function(li) {
						li.textContent = li.textContent.replace(/^--\s*/, '').replace(/\s*--$/, '');
					});
				};
				dd.addEventListener('click', function() { window.setTimeout(clean, 0); });
				var ob = new MutationObserver(function() { window.setTimeout(clean, 0); });
				ob.observe(dd, { childList: true, subtree: true });
				observers.push(ob);
				clean();
			});

			return wrap;
		});
	},

});
