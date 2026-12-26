'use strict';
'require view';
'require rpc';
'require ui';
'require dom';

var callGetStatus = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'get_status',
	expect: {}
});

var callGetSessions = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'get_sessions',
	expect: {}
});

var callServiceAction = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'service_action',
	params: [ 'action' ],
	expect: {}
});

var callKickSession = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'kick_session',
	params: [ 'pid' ],
	expect: {}
});

function confirmModal(title, message, okLabel, onConfirm) {
	ui.showModal(title, [
		E('p', { 'style': 'margin:0 0 8px 0;' }, message),
		E('div', { 'class': 'right', 'style': 'margin-top:14px;' }, [
			E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, '取消'),
			' ',
			E('button', {
				'class': 'cbi-button cbi-button-negative',
				'click': function() {
					ui.hideModal();
					onConfirm();
				}
			}, okLabel || '确认')
		])
	]);
}

function statusBadge(running, extra, installed) {
	if (installed === false) {
		return E('span', {
			'style': 'display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;color:#fff;background:#9e9e9e'
		}, '未安装');
	}
	return E('span', {
		'style': 'display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;color:#fff;background:' +
			(running ? '#2e7d32' : '#757575')
	}, running ? ('运行中' + (extra ? ' (PID ' + extra + ')' : '')) : '未运行');
}

return view.extend({
	load: function() {
		return Promise.all([
			callGetStatus(),
			callGetSessions()
		]);
	},

	handleServiceAction: function(action) {
		var self = this;
		var runAction = function() {
			ui.showModal('执行中', [ E('p', { 'class': 'spinning' }, '正在对 Samba4 服务执行操作：' + action + ' ...') ]);
		return callServiceAction(action).then(function(res) {
			ui.hideModal();
			if (res && res.ok) {
				ui.addNotification(null, E('p', res.message || '操作已完成'), 'info');
				window.setTimeout(function() { window.location.reload(); }, 800);
			} else {
				ui.addNotification(null, E('p', (res && res.error) || '操作失败'), 'error');
			}
			}).catch(function(err) {
				ui.hideModal();
				ui.addNotification(null, E('p', '调用失败：' + (err && err.message ? err.message : String(err))), 'error');
			});
		};
		if (action === 'stop') {
			confirmModal('停止 Samba4 服务', '确定要停止 Samba4 服务吗？当前局域网内的文件传输将会中断。', '确认停止', runAction);
			return;
		}
		return runAction();
	},

	handleKick: function(pid, user, machine) {
		confirmModal('断开客户端连接', '确定要断开用户 ' + user + '（' + machine + '，PID ' + pid + '）的连接吗？', '确认断开', function() {
			callKickSession(parseInt(pid, 10)).then(function(res) {
				if (res && res.ok) {
					ui.addNotification(null, E('p', res.message || '已断开会话'), 'info');
					window.setTimeout(function() { window.location.reload(); }, 800);
				} else {
					ui.addNotification(null, E('p', (res && res.error) || '断开失败'), 'error');
				}
			}).catch(function(err) {
				ui.addNotification(null, E('p', '调用后端失败：' + (err && err.message ? err.message : String(err))), 'error');
			});
		});
	},

	render: function(data) {
		var status = data[0] || {};
		var sessRes = data[1] || {};
		var sessions = Array.isArray(sessRes) ? sessRes : (sessRes.sessions || []);
		var hasSmbstatus = (sessRes.smbstatus_installed !== false);
		var sessSource = sessRes.source || 'none';
		var self = this;

		var sessionRows = [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, 'PID'),
				E('th', { 'class': 'th' }, '用户'),
				E('th', { 'class': 'th' }, '客户端地址'),
				E('th', { 'class': 'th' }, '协议'),
				E('th', { 'class': 'th' }, '访问共享'),
				E('th', { 'class': 'th right' }, '操作')
			])
		];

		if (sessions.length === 0) {
			sessionRows.push(E('tr', { 'class': 'tr placeholder' }, [
				E('td', { 'class': 'td', 'colspan': 6, 'style': 'text-align:center;color:#666;' }, '当前没有在线连接')
			]));
		} else {
			sessions.forEach(function(s) {
				sessionRows.push(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, s.pid || '-'),
					E('td', { 'class': 'td' }, s.user || '-'),
					E('td', { 'class': 'td' }, s.machine || '-'),
					E('td', { 'class': 'td' }, s.protocol || '-'),
					E('td', { 'class': 'td' }, s.shares || '-'),
					E('td', { 'class': 'td right' }, [
						(s.pid && s.pid !== '-') ? E('button', {
							'class': 'cbi-button cbi-button-remove',
							'click': function() { self.handleKick(s.pid, s.user, s.machine); }
						}, '断开连接') : E('span', { 'style': 'color:#888;font-size:12px;' }, '仅 TCP 信息')
					])
				]));
			});
		}

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, '网络共享 (Samba4) — 状态与排错'),
			E('div', { 'class': 'cbi-map-descr' }, '查看服务运行状态及在线客户端会话。'),

			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, '服务状态'),
				E('div', { 'class': 'table' }, [
					E('div', { 'class': 'tr' }, [
						E('div', { 'class': 'td left', 'style': 'width:20%;' }, 'Samba 版本'),
						E('div', { 'class': 'td left' }, status.version || '未知')
					]),
					E('div', { 'class': 'tr' }, [
						E('div', { 'class': 'td left' }, '文件服务 (smbd)'),
						E('div', { 'class': 'td left' }, statusBadge(status.smbd_running, status.smbd_pid))
					]),
					E('div', { 'class': 'tr' }, [
						E('div', { 'class': 'td left' }, '名称服务 (nmbd)'),
						E('div', { 'class': 'td left' }, statusBadge(status.nmbd_running, status.nmbd_pid))
					]),
					E('div', { 'class': 'tr' }, [
						E('div', { 'class': 'td left' }, 'Bonjour 发现 (avahi)'),
						E('div', { 'class': 'td left' }, statusBadge(status.avahi_running, status.avahi_pid, status.avahi_installed))
					]),
					E('div', { 'class': 'tr' }, [
						E('div', { 'class': 'td left' }, 'Windows 发现 (wsdd2)'),
						E('div', { 'class': 'td left' }, statusBadge(status.wsdd2_running, status.wsdd2_pid, status.wsdd2_installed))
					]),
					E('div', { 'class': 'tr' }, [
						E('div', { 'class': 'td left' }, '开机自启'),
						E('div', { 'class': 'td left' }, status.enabled ? '已启用' : '未启用')
					])
				]),
				E('div', { 'style': 'margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;' }, [
					E('button', { 'class': 'cbi-button cbi-button-apply', 'click': function() { self.handleServiceAction('restart'); } }, '重启服务'),
					E('button', { 'class': 'cbi-button cbi-button-action', 'click': function() { self.handleServiceAction('reload'); }, 'disabled': !status.smbd_running ? '' : null }, '重载配置'),
					E('button', { 'class': 'cbi-button cbi-button-save', 'click': function() { self.handleServiceAction('start'); }, 'disabled': status.smbd_running ? '' : null }, '启动'),
					E('button', { 'class': 'cbi-button cbi-button-reset', 'click': function() { self.handleServiceAction('stop'); }, 'disabled': !status.smbd_running ? '' : null }, '停止'),
					E('button', { 'class': 'cbi-button', 'click': function() { self.handleServiceAction(status.enabled ? 'disable' : 'enable'); } }, status.enabled ? '禁用自启' : '启用自启'),
					E('button', { 'class': 'cbi-button', 'click': function() { window.location.reload(); } }, '刷新状态')
				])
			]),

			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, '当前在线连接'),
				(!hasSmbstatus) ? E('p', {
					'style': 'margin:0 0 8px 0;color:#8a6d3b;background:#fcf8e3;border:1px solid #faebcc;padding:6px 10px;border-radius:4px;font-size:12px;'
				}, '未检测到 smbstatus 命令，当前仅通过 TCP 445/139 端口回退展示已建立连接（无法显示用户名/共享名或踢出指定 PID）。安装 samba4-utils（或包含 smbstatus 的包）即可显示完整会话信息。') : '',
				(sessSource === 'tcp_fallback') ? E('p', {
					'style': 'margin:0 0 8px 0;color:#666;font-size:12px;'
				}, '当前显示为 TCP 445/139 已建立连接回退结果。') : '',
				E('table', { 'class': 'table' }, sessionRows)
			])
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
