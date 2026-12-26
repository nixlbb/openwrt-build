'use strict';
'require view';
'require rpc';
'require uci';
'require ui';
'require form';

var callListUsers = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'list_users',
	expect: { users: [] }
});

var callAddUser = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'add_user',
	params: [ 'username', 'password', 'comment' ],
	expect: {}
});

var callDelUser = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'del_user',
	params: [ 'username' ],
	expect: {}
});

var callSetPassword = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'set_password',
	params: [ 'username', 'password' ],
	expect: {}
});

var callToggleUser = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'toggle_user',
	params: [ 'username', 'enable' ],
	expect: {}
});

return view.extend({
	load: function() {
		return Promise.all([
			callListUsers(),
			uci.load('samba4')
		]);
	},

	openAddUserModal: function() {
		var uInput = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'placeholder': '例如：alice 或 tvbox' });
		var pInput = E('input', { 'class': 'cbi-input-password', 'type': 'password', 'placeholder': '输入共享密码' });
		var p2Input = E('input', { 'class': 'cbi-input-password', 'type': 'password', 'placeholder': '再次输入密码' });
		var cInput = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'placeholder': '可选备注，如：家庭成员' });

		ui.showModal('新建 Samba 账号', [
			E('p', { 'style': 'color:#555;' }, '会自动创建仅用于共享的无登录系统账号（/bin/false），并同步写入 smbpasswd。'),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, '用户名'),
				E('div', { 'class': 'cbi-value-field' }, uInput)
			]),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, '密码'),
				E('div', { 'class': 'cbi-value-field' }, pInput)
			]),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, '确认密码'),
				E('div', { 'class': 'cbi-value-field' }, p2Input)
			]),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, '备注'),
				E('div', { 'class': 'cbi-value-field' }, cInput)
			]),
			E('div', { 'class': 'right', 'style': 'margin-top:14px;' }, [
				E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, '取消'),
				' ',
				E('button', {
					'class': 'cbi-button cbi-button-save',
					'click': function(ev) {
						var btn = ev.currentTarget;
						var u = (uInput.value || '').trim();
						var p = pInput.value || '';
						var p2 = p2Input.value || '';
						var c = (cInput.value || '').trim();
						if (!u || !p) {
							ui.addNotification(null, E('p', '用户名和密码不能为空'), 'warning');
							return;
						}
						if (['root','daemon','ftp','network','nobody','nogroup','ntp','dnsmasq','logd','ubus','sshd','avahi','www-data','rpc','cron','uhttpd','rpcd','procd','firewall','odhcp6c','odhcpd'].indexOf(u) >= 0) {
							ui.addNotification(null, E('p', '安全保护：禁止使用系统保留账号名 ' + u), 'warning');
							return;
						}
						if (p !== p2) {
							ui.addNotification(null, E('p', '两次输入的密码不一致'), 'warning');
							return;
						}
						btn.disabled = true;
						btn.textContent = '创建中...';
						callAddUser(u, p, c).then(function(res) {
							if (res && res.ok) {
								ui.hideModal();
								ui.addNotification(null, E('p', res.message || '创建成功'), 'info');
								window.setTimeout(function() { window.location.reload(); }, 800);
							} else {
								btn.disabled = false;
								btn.textContent = '创建账号';
								ui.addNotification(null, E('p', (res && res.error) || '创建失败'), 'error');
							}
						}).catch(function(err) {
							btn.disabled = false;
							btn.textContent = '创建账号';
							ui.addNotification(null, E('p', '调用后端失败：' + (err && err.message ? err.message : String(err))), 'error');
						});
					}
				}, '创建账号')
			])
		]);
	},

	openPasswordModal: function(username) {
		var pInput = E('input', { 'class': 'cbi-input-password', 'type': 'password', 'placeholder': '输入新密码' });
		var p2Input = E('input', { 'class': 'cbi-input-password', 'type': 'password', 'placeholder': '再次输入新密码' });

		ui.showModal('修改密码 — ' + username, [
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, '新密码'),
				E('div', { 'class': 'cbi-value-field' }, pInput)
			]),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, '确认新密码'),
				E('div', { 'class': 'cbi-value-field' }, p2Input)
			]),
			E('div', { 'class': 'right', 'style': 'margin-top:14px;' }, [
				E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, '取消'),
				' ',
				E('button', {
					'class': 'cbi-button cbi-button-save',
					'click': function(ev) {
						var btn = ev.currentTarget;
						var p = pInput.value || '';
						var p2 = p2Input.value || '';
						if (!p) {
							ui.addNotification(null, E('p', '密码不能为空'), 'warning');
							return;
						}
						if (p !== p2) {
							ui.addNotification(null, E('p', '两次输入的密码不一致'), 'warning');
							return;
						}
						btn.disabled = true;
						btn.textContent = '保存中...';
						callSetPassword(username, p).then(function(res) {
							if (res && res.ok) {
								ui.hideModal();
								ui.addNotification(null, E('p', res.message || '密码已更新'), 'info');
							} else {
								btn.disabled = false;
								btn.textContent = '保存密码';
								ui.addNotification(null, E('p', (res && res.error) || '更新失败'), 'error');
							}
						}).catch(function(err) {
							btn.disabled = false;
							btn.textContent = '保存密码';
							ui.addNotification(null, E('p', '调用后端失败：' + (err && err.message ? err.message : String(err))), 'error');
						});
					}
				}, '保存密码')
			])
		]);
	},

	handleToggle: function(username, currentDisabled) {
		var enable = !!currentDisabled;
		callToggleUser(username, enable).then(function(res) {
			if (res && res.ok) {
				ui.addNotification(null, E('p', res.message || '状态已更新'), 'info');
				window.setTimeout(function() { window.location.reload(); }, 800);
			} else {
				ui.addNotification(null, E('p', (res && res.error) || '操作失败'), 'error');
			}
		}).catch(function(err) {
			ui.addNotification(null, E('p', '调用后端失败：' + (err && err.message ? err.message : String(err))), 'error');
		});
	},

	handleDelete: function(username) {
		ui.showModal('删除共享账号', [
			E('p', { 'style': 'margin:0 0 8px 0;' }, '确定删除共享账号「' + username + '」吗？'),
			E('p', { 'style': 'margin:0;color:#666;font-size:13px;' }, '注意：仅移除 Samba 账号及对应的无登录系统账号，不会删除任何磁盘文件。'),
			E('div', { 'class': 'right', 'style': 'margin-top:14px;' }, [
				E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, '取消'),
				' ',
				E('button', {
					'class': 'cbi-button cbi-button-negative',
					'click': function() {
						ui.hideModal();
						callDelUser(username).then(function(res) {
							if (res && res.ok) {
								ui.addNotification(null, E('p', res.message || '已删除'), 'info');
								window.setTimeout(function() { window.location.reload(); }, 800);
							} else {
								ui.addNotification(null, E('p', (res && res.error) || '删除失败'), 'error');
							}
						}).catch(function(err) {
							ui.addNotification(null, E('p', '调用后端失败：' + (err && err.message ? err.message : String(err))), 'error');
						});
					}
				}, '确认删除')
			])
		]);
	},

	render: function(data) {
		var users = data[0] || [];
		var self = this;

		var userRows = [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, '用户名'),
				E('th', { 'class': 'th' }, 'UID'),
				E('th', { 'class': 'th' }, '登录 Shell'),
				E('th', { 'class': 'th' }, '备注'),
				E('th', { 'class': 'th' }, '状态'),
				E('th', { 'class': 'th right' }, '操作')
			])
		];

		if (users.length === 0) {
			userRows.push(E('tr', { 'class': 'tr placeholder' }, [
				E('td', { 'class': 'td', 'colspan': 6, 'style': 'text-align:center;color:#666;' }, '暂无 Samba 账号，请点击下方“新建账号”')
			]));
		} else {
			users.forEach(function(u) {
				var isProtected = !!u.protected;
				var actions = [];
				if (!isProtected || u.username === 'root') {
					actions.push(E('button', {
						'class': 'cbi-button cbi-button-edit',
						'click': function() { self.openPasswordModal(u.username); }
					}, '改密码'));
				}
				if (!isProtected) {
					if (actions.length) actions.push(' ');
					actions.push(E('button', {
						'class': 'cbi-button',
						'click': function() { self.handleToggle(u.username, u.disabled); }
					}, u.disabled ? '启用' : '禁用'));
					actions.push(' ');
					actions.push(E('button', {
						'class': 'cbi-button cbi-button-remove',
						'click': function() { self.handleDelete(u.username); }
					}, '删除'));
				} else {
					if (actions.length) actions.push(' ');
					actions.push(E('span', { 'style': 'font-size:12px;color:#888;' }, '系统保护账号'));
				}

				userRows.push(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, E('strong', {}, u.username)),
					E('td', { 'class': 'td' }, u.uid || '-'),
					E('td', { 'class': 'td' }, u.shell || '-'),
					E('td', { 'class': 'td' }, u.comment || '-'),
					E('td', { 'class': 'td' }, E('span', {
						'style': 'display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;color:#fff;background:' +
							(u.disabled ? '#757575' : '#2e7d32')
					}, u.disabled ? '已禁用' : '已启用')),
					E('td', { 'class': 'td right' }, actions)
				]));
			});
		}

		var m = new form.Map('samba4', '用户组管理', '用户组保存在 /etc/config/samba4 中，可在“共享与权限”页面一键授权给整个组的成员。');
		var s = m.section(form.GridSection, 'group', '共享用户组');
		s.addremove = true;
		s.anonymous = true;
		s.sortable = false;

		var o;
		o = s.option(form.Value, 'name', '组名');
		o.rmempty = false;
		o.placeholder = '例如：family';
		o.validate = function(section_id, value) {
			var v = (value || '').trim();
			if (!/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,31}$/.test(v))
				return '组名仅允许字母、数字、下划线、点、短横线，且不超过32位';
			return true;
		};

		o = s.option(form.Value, 'comment', '备注');
		o.placeholder = '例如：家庭成员';

		o = s.option(form.MultiValue, 'members', '组成员');
		o.widget = 'checkbox';
		users.forEach(function(u) {
			o.value(u.username, u.username + (u.comment ? ' (' + u.comment + ')' : ''));
		});

		return m.render().then(function(groupNode) {
			return E('div', { 'class': 'cbi-map' }, [
				E('h2', {}, '网络共享 (Samba4) — 账号与用户组'),
				E('div', { 'class': 'cbi-map-descr' }, '管理 Samba 共享账号及用户组。删除普通账号不会删除任何磁盘文件；root 账号受系统保护，禁止删除或修改登录 Shell。'),
				E('div', { 'class': 'cbi-section' }, [
					E('div', { 'style': 'display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;' }, [
						E('h3', { 'style': 'margin:0;' }, 'Samba 账号列表'),
						E('button', {
							'class': 'cbi-button cbi-button-add',
							'click': function() { self.openAddUserModal(); }
						}, '+ 新建账号')
					]),
					E('table', { 'class': 'table' }, userRows)
				]),
				groupNode
			]);
		});
	}
});
