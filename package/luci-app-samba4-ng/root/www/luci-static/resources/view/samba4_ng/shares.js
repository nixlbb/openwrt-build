'use strict';
'require view';
'require rpc';
'require uci';
'require ui';
'require dom';

var callListUsers = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'list_users',
	expect: { users: [] }
});

var callListMounts = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'list_mounts',
	expect: { mounts: [] }
});

var callDetectEnv = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'detect_env',
	expect: {}
});

var callBrowseDir = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'browse_dir',
	params: [ 'path' ],
	expect: {}
});

var callCreateDir = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'create_dir',
	params: [ 'parent', 'name' ],
	expect: {}
});

var callSyncDirPerm = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'sync_dir_perm',
	params: [ 'path', 'force_user', 'mode' ],
	expect: {}
});

var callServiceAction = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'service_action',
	params: [ 'action' ],
	expect: {}
});

var callCheckShare = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'check_share',
	params: [ 'sid' ],
	expect: {}
});

var callGetRecycleInfo = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'get_recycle_info',
	expect: { items: [] }
});

var callCleanRecycle = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'clean_recycle',
	params: [ 'path', 'days' ],
	expect: {}
});

function splitList(str) {
	if (!str) return [];
	if (Array.isArray(str)) return str;
	return String(str).split(/[\s,]+/).filter(Boolean);
}

function pickSyncMode(mask) {
	var m = (mask || '').trim();
	return (m === '0755' || m === '0775' || m === '0777') ? m : '0775';
}

function isForbiddenSharePath(p) {
	if (!p || p.charAt(0) !== '/') return true;
	if (p === '/' || p.indexOf('..') >= 0) return true;
	var forbidden = ['/etc','/bin','/sbin','/usr','/lib','/lib64','/proc','/sys','/dev','/rom','/tmp','/root','/var','/www','/boot','/run'];
	for (var i = 0; i < forbidden.length; i++) {
		var pre = forbidden[i];
		if (p === pre || p.indexOf(pre + '/') === 0) return true;
	}
	return false;
}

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

function uniqueList(arr) {
	var seen = {};
	var out = [];
	arr.forEach(function(item) {
		if (item && !seen[item]) {
			seen[item] = true;
			out.push(item);
		}
	});
	return out;
}

function statusBadge(st) {
	var color = st === 'ok' ? '#2e7d32' : (st === 'warn' ? '#ed6c02' : '#c62828');
	var text = st === 'ok' ? '正常' : (st === 'warn' ? '提示' : '异常');
	return E('span', {
		'style': 'display:inline-block;padding:2px 8px;border-radius:10px;font-size:12px;color:#fff;background:' + color + ';'
	}, text);
}

return view.extend({
	load: function() {
		return Promise.all([
			callListUsers(),
			callListMounts(),
			callDetectEnv().catch(function() { return {}; }),
			callGetRecycleInfo().catch(function() { return []; }),
			uci.load('samba4')
		]);
	},

	buildInlinePathPicker: function(currentPath, mounts, onSelect, onCancel) {
		var container = E('div', {});
		var headerPath = E('div', { 'style': 'font-family:monospace;padding:6px 8px;background:#f5f5f5;border:1px solid #ddd;border-radius:4px;margin-bottom:8px;' }, '请选择挂载点');
		var listBox = E('div', { 'style': 'max-height:260px;overflow-y:auto;border:1px solid #ddd;border-radius:4px;padding:6px;' });
		var newDirInput = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'placeholder': '输入新文件夹名称', 'style': 'width:200px;' });
		var selectedPath = currentPath || '';

		function renderMounts() {
			selectedPath = '';
			headerPath.textContent = '已挂载的存储位置（仅限外接盘及 /mnt、/srv、/overlay）';
			dom.content(listBox, []);
			if (!mounts || mounts.length === 0) {
				listBox.appendChild(E('p', { 'style': 'color:#666;margin:8px;' }, '未检测到可用存储挂载点'));
				return;
			}
			mounts.forEach(function(m) {
				listBox.appendChild(E('div', {
					'style': 'display:flex;justify-content:space-between;align-items:center;padding:8px;border-bottom:1px solid #eee;cursor:pointer;',
					'click': function() { loadDir(m.path); }
				}, [
					E('span', {}, [ E('strong', {}, '📁 ' + m.path), E('span', { 'style': 'color:#777;margin-left:8px;font-size:12px;' }, m.device + ' (' + m.fstype + ')') ]),
					E('span', { 'style': 'color:#555;font-size:12px;' }, '可用 ' + (m.avail || '-') + ' / 总计 ' + (m.size || '-'))
				]));
			});
		}

		function loadDir(path) {
			dom.content(listBox, [ E('p', { 'class': 'spinning', 'style': 'margin:8px;' }, '正在读取目录...') ]);
			callBrowseDir(path).then(function(res) {
				if (!res || !res.ok) {
					dom.content(listBox, [
						E('div', {
							'style': 'padding:6px 8px;border-bottom:1px solid #eee;cursor:pointer;color:#1565c0;',
							'click': renderMounts
						}, '↩ 返回挂载点列表'),
						E('p', { 'style': 'color:#c62828;margin:8px;' }, (res && res.error) || '读取失败')
					]);
					return;
				}
				selectedPath = res.path;
				headerPath.textContent = res.path;
				var nodes = [];
				nodes.push(E('div', {
					'style': 'padding:6px 8px;border-bottom:1px solid #eee;cursor:pointer;color:#1565c0;',
					'click': function() {
						if (res.parent) loadDir(res.parent);
						else renderMounts();
					}
				}, res.parent ? '↩ 返回上一级 (' + res.parent + ')' : '↩ 返回挂载点列表'));

				(res.dirs || []).forEach(function(d) {
					nodes.push(E('div', {
						'style': 'padding:6px 8px;border-bottom:1px solid #f0f0f0;cursor:pointer;',
						'click': function() { loadDir(d.path); }
					}, '📁 ' + d.name));
				});

				if ((res.dirs || []).length === 0) {
					nodes.push(E('p', { 'style': 'color:#777;margin:8px;font-size:12px;' }, '当前目录下没有子文件夹'));
				}
				dom.content(listBox, nodes);
			}).catch(function(err) {
				dom.content(listBox, [
					E('div', {
						'style': 'padding:6px 8px;border-bottom:1px solid #eee;cursor:pointer;color:#1565c0;',
						'click': renderMounts
					}, '↩ 返回挂载点列表'),
					E('p', { 'style': 'color:#c62828;margin:8px;' }, '读取目录失败：' + (err && err.message ? err.message : String(err)))
				]);
			});
		}

		if (currentPath) loadDir(currentPath);
		else renderMounts();

		container.appendChild(headerPath);
		container.appendChild(listBox);
		container.appendChild(E('div', { 'style': 'margin-top:10px;display:flex;gap:8px;align-items:center;flex-wrap:wrap;' }, [
			newDirInput,
			E('button', {
				'class': 'cbi-button cbi-button-add',
				'type': 'button',
				'click': function(ev) {
					var btn = ev.currentTarget;
					var name = (newDirInput.value || '').trim();
					if (!selectedPath) {
						ui.addNotification(null, E('p', '请先进入一个挂载点目录'), 'warning');
						return;
					}
					if (!name) {
						ui.addNotification(null, E('p', '请输入新建文件夹名称'), 'warning');
						return;
					}
					btn.disabled = true;
					callCreateDir(selectedPath, name).then(function(res) {
						btn.disabled = false;
						if (res && res.ok) {
							newDirInput.value = '';
							loadDir(res.path);
						} else {
							ui.addNotification(null, E('p', (res && res.error) || '创建失败'), 'error');
						}
					}).catch(function(err) {
						btn.disabled = false;
						ui.addNotification(null, E('p', '创建文件夹失败：' + (err && err.message ? err.message : String(err))), 'error');
					});
				}
			}, '在此新建文件夹')
		]));

		container.appendChild(E('div', { 'class': 'right', 'style': 'margin-top:10px;display:flex;justify-content:flex-end;gap:8px;' }, [
			E('button', {
				'class': 'cbi-button',
				'type': 'button',
				'click': function() { if (onCancel) onCancel(); }
			}, '收起'),
			E('button', {
				'class': 'cbi-button cbi-button-save',
				'type': 'button',
				'click': function() {
					if (!selectedPath) {
						ui.addNotification(null, E('p', '请先进入要共享的目录'), 'warning');
						return;
					}
					onSelect(selectedPath);
				}
			}, '选择当前目录')
		]));
		return E('div', {
			'style': 'margin:8px 0 12px 0;padding:10px;border:1px solid #d0d7de;border-radius:6px;background:#fafbfc;'
		}, [ container ]);
	},

	openShareCheckModal: function(sid, name) {
		callCheckShare(sid).then(function(res) {
			var checks = (res && res.checks) || [];
			var rows = [
				E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, '检查项'),
					E('th', { 'class': 'th' }, '结果'),
					E('th', { 'class': 'th' }, '详情')
				])
			];
			checks.forEach(function(c) {
				rows.push(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, E('strong', {}, c.label || '-')),
					E('td', { 'class': 'td' }, statusBadge(c.status)),
					E('td', { 'class': 'td' }, c.detail || '-')
				]));
			});
			if (checks.length === 0) {
				rows.push(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td', 'colspan': 3, 'style': 'text-align:center;color:#666;' }, '未返回检查结果')
				]));
			}
			ui.showModal('共享自检 — ' + (name || sid), [
				E('table', { 'class': 'table' }, rows),
				E('div', { 'class': 'right', 'style': 'margin-top:12px;' }, [
					E('button', { 'class': 'cbi-button cbi-button-apply', 'click': ui.hideModal }, '关闭')
				])
			]);
		}).catch(function(err) {
			ui.addNotification(null, E('p', '自检失败：' + (err && err.message ? err.message : String(err))), 'error');
		});
	},

	openShareEditor: function(sid, users, groups, mounts, env) {
		var self = this;
		var isNew = !sid;
		var s = isNew ? {} : (uci.get('samba4', sid) || {});
		var defaultForceUser = uci.get('samba4', '@samba[0]', 'default_force_user') || 'root';
		var curVfs = splitList(s.vfs_objects);
		var hasRecycle = curVfs.indexOf('recycle') >= 0;
		var hasFruit = curVfs.indexOf('fruit') >= 0;
		var envHasRecycle = !!env.recycle;
		var envHasFruit = !!(env.fruit && env.streams_xattr);
		var envHasIoUring = !!env.io_uring;

		var nameInput = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'value': s.name || '', 'placeholder': '例如：Media 或 Backup' });
		var pathInput = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'value': s.path || '', 'placeholder': '/mnt/sda1/media', 'style': 'width:280px;' });
		var guestChk = E('input', { 'type': 'checkbox', 'checked': (s.guest_ok === 'yes') ? 'checked' : null });
		var browseableChk = E('input', { 'type': 'checkbox', 'checked': (s.browseable !== 'no') ? 'checked' : null });
		var recycleChk = E('input', { 'type': 'checkbox', 'checked': hasRecycle ? 'checked' : null, 'disabled': !envHasRecycle ? 'disabled' : null });
		var fruitChk = E('input', { 'type': 'checkbox', 'checked': hasFruit ? 'checked' : null, 'disabled': !envHasFruit ? 'disabled' : null });
		var forceUserInput = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'value': s.force_user || defaultForceUser, 'placeholder': '推荐：root' });
		var createMaskInput = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'value': s.create_mask || '0664', 'style': 'width:90px;' });
		var dirMaskInput = E('input', { 'class': 'cbi-input-text', 'type': 'text', 'value': s.dir_mask || '0775', 'style': 'width:90px;' });
		var syncPermChk = E('input', { 'type': 'checkbox', 'checked': 'checked' });
		var inlineWarnBox = E('div', { 'style': 'display:none;margin-top:10px;padding:10px;background:#fcf8e3;border:1px solid #faebcc;border-radius:4px;color:#8a6d3b;font-size:13px;' });
		var ackWarnKey = '';

		var validUsers = splitList(s.users);
		var writeUsers = splitList(s.write_list);
		var invalidUsers = splitList(s.invalid_users);
		var globalReadOnly = (s.read_only === 'yes');
		var guestWrite = !globalReadOnly;

		var permState = {};
		users.forEach(function(u) {
			var name = u.username;
			if (invalidUsers.indexOf(name) >= 0) {
				permState[name] = 'deny';
			} else if (writeUsers.indexOf(name) >= 0) {
				permState[name] = 'rw';
			} else if (validUsers.indexOf(name) >= 0) {
				permState[name] = globalReadOnly ? 'ro' : 'rw';
			} else {
				permState[name] = (validUsers.length > 0) ? 'deny' : (globalReadOnly ? 'ro' : 'rw');
			}
		});

		var matrixBody = E('tbody', {});
		function renderMatrix() {
			dom.content(matrixBody, []);
			if (users.length === 0) {
				matrixBody.appendChild(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td', 'colspan': 4, 'style': 'color:#777;text-align:center;' }, '当前无 Samba 账号，请先前往“账号与用户组”添加')
				]));
				return;
			}
			users.forEach(function(u) {
				var uname = u.username;
				var rName = 'perm_' + uname;
				function makeRadio(val) {
					return E('input', {
						'type': 'radio',
						'name': rName,
						'value': val,
						'checked': (permState[uname] === val) ? 'checked' : null,
						'change': function() { permState[uname] = val; }
					});
				}
				matrixBody.appendChild(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, [ E('strong', {}, uname), u.comment ? (' (' + u.comment + ')') : '' ]),
					E('td', { 'class': 'td', 'style': 'text-align:center;' }, makeRadio('deny')),
					E('td', { 'class': 'td', 'style': 'text-align:center;' }, makeRadio('ro')),
					E('td', { 'class': 'td', 'style': 'text-align:center;' }, makeRadio('rw'))
				]));
			});
		}
		renderMatrix();

		function applyPreset(preset) {
			if (preset === 'guest_rw') {
				guestChk.checked = true;
				guestWrite = true;
				users.forEach(function(u) { permState[u.username] = 'rw'; });
			} else if (preset === 'all_ro') {
				guestChk.checked = true;
				guestWrite = false;
				users.forEach(function(u) { permState[u.username] = 'ro'; });
			} else if (preset === 'auth_rw') {
				guestChk.checked = false;
				guestWrite = false;
				users.forEach(function(u) { permState[u.username] = 'rw'; });
			} else if (preset === 'private') {
				guestChk.checked = false;
				guestWrite = false;
				users.forEach(function(u) { permState[u.username] = 'deny'; });
			}
			renderMatrix();
		}

		var groupBar = E('div', { 'style': 'display:flex;gap:6px;flex-wrap:wrap;margin:6px 0;' });
		if (groups.length > 0) {
			groupBar.appendChild(E('span', { 'style': 'font-size:12px;color:#555;line-height:26px;' }, '按用户组批量授权：'));
			groups.forEach(function(g) {
				var members = splitList(g.members);
				groupBar.appendChild(E('button', {
					'class': 'cbi-button',
					'type': 'button',
					'style': 'font-size:12px;padding:2px 8px;',
					'click': function() {
						members.forEach(function(m) {
							if (permState.hasOwnProperty(m)) permState[m] = 'rw';
						});
						guestChk.checked = false;
						renderMatrix();
					}
				}, g.name + ' 设为读写'));
				groupBar.appendChild(E('button', {
					'class': 'cbi-button',
					'type': 'button',
					'style': 'font-size:12px;padding:2px 8px;',
					'click': function() {
						members.forEach(function(m) {
							if (permState.hasOwnProperty(m)) permState[m] = 'ro';
						});
						renderMatrix();
					}
				}, g.name + ' 设为只读'));
			});
		}

		ui.showModal(isNew ? '新建共享目录' : ('编辑共享 — ' + (s.name || sid)), [
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, '共享名称'),
				E('div', { 'class': 'cbi-value-field' }, nameInput)
			]),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, '磁盘路径'),
				E('div', { 'class': 'cbi-value-field', 'style': 'display:flex;gap:6px;align-items:center;flex-wrap:wrap;' }, [
					pathInput,
					E('button', {
						'class': 'cbi-button',
						'type': 'button',
						'click': function() {
							var holder = document.getElementById('smbng_inline_picker');
							if (!holder) return;
							if (holder.firstChild) {
								dom.content(holder, []);
								return;
							}
							var picker = self.buildInlinePathPicker(
								pathInput.value.trim(),
								mounts,
								function(chosen) {
									pathInput.value = chosen;
									dom.content(holder, []);
								},
								function() {
									dom.content(holder, []);
								}
							);
							dom.content(holder, [ picker ]);
						}
					}, '浏览并选择')
				])
			]),
			E('div', { 'id': 'smbng_inline_picker' }),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, '快捷模式'),
				E('div', { 'class': 'cbi-value-field', 'style': 'display:flex;gap:6px;flex-wrap:wrap;' }, [
					E('button', { 'class': 'cbi-button', 'type': 'button', 'click': function() { applyPreset('guest_rw'); } }, '匿名可读写'),
					E('button', { 'class': 'cbi-button', 'type': 'button', 'click': function() { applyPreset('all_ro'); } }, '全员只读'),
					E('button', { 'class': 'cbi-button', 'type': 'button', 'click': function() { applyPreset('auth_rw'); } }, '登录用户可读写'),
					E('button', { 'class': 'cbi-button', 'type': 'button', 'click': function() { applyPreset('private'); } }, '私密（全禁后手选）')
				])
			]),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, '访问控制选项'),
				E('div', { 'class': 'cbi-value-field', 'style': 'display:flex;gap:16px;align-items:center;flex-wrap:wrap;' }, [
					E('label', {}, [ guestChk, ' 允许匿名访问 (guest ok)' ]),
					E('label', {}, [ browseableChk, ' 在列表中可见' ])
				])
			]),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, '共享级 VFS 增强'),
				E('div', { 'class': 'cbi-value-field' }, [
					E('div', { 'style': 'display:flex;gap:16px;align-items:center;flex-wrap:wrap;' }, [
						E('label', {}, [ recycleChk, ' 启用回收站 (recycle)' ]),
						E('label', {}, [ fruitChk, ' 启用 macOS 优化 (fruit + streams_xattr)' ])
					]),
					E('div', { 'style': 'color:#666;font-size:12px;margin-top:4px;' },
						envHasIoUring
							? '检测到系统包含 io_uring.so，保存时仅写入所选模块，由系统 init.d/samba4 自动附加一次 io_uring，避免重复。'
							: '直接写入本共享的 vfs_objects；若都不勾选则跟随全局设置。')
				])
			]),
			E('div', { 'style': 'margin:10px 0;' }, [
				E('strong', {}, '用户权限矩阵'),
				groupBar,
				E('table', { 'class': 'table', 'style': 'margin-top:6px;' }, [
					E('thead', {}, E('tr', { 'class': 'tr table-titles' }, [
						E('th', { 'class': 'th' }, '账号'),
						E('th', { 'class': 'th', 'style': 'text-align:center;' }, '禁止访问'),
						E('th', { 'class': 'th', 'style': 'text-align:center;' }, '只读'),
						E('th', { 'class': 'th', 'style': 'text-align:center;' }, '读写')
					])),
					matrixBody
				])
			]),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, '省心权限映射 (force user)'),
				E('div', { 'class': 'cbi-value-field', 'style': 'display:flex;gap:10px;align-items:center;flex-wrap:wrap;' }, [
					forceUserInput,
					E('label', {}, [ '文件掩码 ', createMaskInput ]),
					E('label', {}, [ '目录掩码 ', dirMaskInput ])
				])
			]),
			E('div', { 'class': 'cbi-value' }, [
				E('label', { 'class': 'cbi-value-title' }, '同步磁盘目录权限'),
				E('div', { 'class': 'cbi-value-field' }, [
					E('label', {}, [ syncPermChk, ' 保存时同步共享根目录属主与权限（目录掩码为 0755/0775/0777 时自动沿用，否则按 0775，避免大盘卡死）' ])
				])
			]),
			inlineWarnBox,
			E('div', { 'class': 'right', 'style': 'margin-top:14px;' }, [
				E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, '取消'),
				' ',
				E('button', {
					'class': 'cbi-button cbi-button-save',
					'click': function(ev) {
						var saveBtn = ev.currentTarget;
						var shareName = (nameInput.value || '').trim();
						var sharePath = (pathInput.value || '').trim();
						var fuser = (forceUserInput.value || 'root').trim();
						var cMask = (createMaskInput.value || '0664').trim();
						var dMask = (dirMaskInput.value || '0775').trim();
						if (!shareName || !sharePath) {
							ui.addNotification(null, E('p', '共享名称和磁盘路径不能为空'), 'warning');
							return;
						}
						if (/[\[\]\x00-\x1f\x7f]/.test(shareName)) {
							ui.addNotification(null, E('p', '共享名称不能包含 [ ] 或控制字符'), 'warning');
							return;
						}
						if (isForbiddenSharePath(sharePath)) {
							ui.addNotification(null, E('p', '安全保护：共享路径必须为绝对路径，且不能指向系统目录或包含 ..'), 'warning');
							return;
						}
						if (!/^0[0-7]{3}$/.test(cMask) || !/^0[0-7]{3}$/.test(dMask)) {
							ui.addNotification(null, E('p', '文件掩码和目录掩码必须是 4 位八进制数字（例如 0664、0775）'), 'warning');
							return;
						}

						var allow = [];
						var rwList = [];
						var denyList = [];
						users.forEach(function(u) {
							var p = permState[u.username];
							if (p === 'rw') {
								allow.push(u.username);
								rwList.push(u.username);
							} else if (p === 'ro') {
								allow.push(u.username);
							} else {
								denyList.push(u.username);
							}
						});

						var warnMsgs = [];
						if (sharePath === '/overlay' || sharePath.indexOf('/overlay/') === 0) {
							warnMsgs.push('你选择了 /overlay（路由器系统闪存空间），写入大文件或开启回收站可能撑满闪存，导致配置无法保存或管理界面异常。');
						}
						if (!guestChk.checked && allow.length === 0) {
							warnMsgs.push('当前未勾选「允许匿名访问」且未给任何账号授权；在 Samba4 中，valid users 为空时后续新建的账号可能默认获得访问权限。');
						}
						if (warnMsgs.length > 0) {
							var curWarnKey = sharePath + '|' + (guestChk.checked ? '1' : '0') + '|' + allow.length;
							if (ackWarnKey !== curWarnKey) {
								ackWarnKey = curWarnKey;
								dom.content(inlineWarnBox, warnMsgs.map(function(m) {
									return E('p', { 'style': 'margin:0 0 6px 0;' }, '提示：' + m);
								}).concat([
									E('p', { 'style': 'margin:0;font-weight:bold;' }, '如确认仍要继续保存，请再次点击右下角「保存并应用」。')
								]));
								inlineWarnBox.style.display = 'block';
								saveBtn.textContent = '确认并保存';
								return;
							}
						}
						inlineWarnBox.style.display = 'none';

						var targetSid = isNew ? uci.add('samba4', 'sambashare') : sid;
						uci.set('samba4', targetSid, 'name', shareName);
						uci.set('samba4', targetSid, 'path', sharePath);
						uci.set('samba4', targetSid, 'browseable', browseableChk.checked ? 'yes' : 'no');
						uci.set('samba4', targetSid, 'guest_ok', guestChk.checked ? 'yes' : 'no');
						uci.set('samba4', targetSid, 'force_user', fuser);
						if (fuser === 'root') {
							uci.set('samba4', targetSid, 'force_root', '1');
						} else {
							uci.unset('samba4', targetSid, 'force_root');
						}
						uci.set('samba4', targetSid, 'create_mask', cMask);
						uci.set('samba4', targetSid, 'dir_mask', dMask);

						// 仅写入共享级所选 VFS 模块（io_uring 交由系统 init.d/samba4 自动附加一次）
						var vfsOut = [];
						if (fruitChk.checked && envHasFruit) {
							vfsOut.push('fruit', 'streams_xattr');
						}
						if (recycleChk.checked && envHasRecycle) {
							vfsOut.push('recycle');
						}
						// 保留除 io_uring 外的模块（OpenWrt init.d/samba4 会自动追加一次 io_uring，避免出现重复）
						var cleanedVfs = uniqueList(vfsOut).filter(function(m) { return m && m !== 'io_uring'; });
						if (cleanedVfs.length > 0) {
							uci.set('samba4', targetSid, 'vfs_objects', cleanedVfs.join(' '));
						} else {
							uci.unset('samba4', targetSid, 'vfs_objects');
						}

						if (guestChk.checked) {
							uci.unset('samba4', targetSid, 'users');
							uci.unset('samba4', targetSid, 'invalid_users');
							if ((users.length === 0 && guestWrite) || (users.length > 0 && rwList.length === users.length)) {
								uci.unset('samba4', targetSid, 'write_list');
								uci.set('samba4', targetSid, 'read_only', 'no');
							} else {
								uci.set('samba4', targetSid, 'read_only', 'yes');
								if (rwList.length > 0) uci.set('samba4', targetSid, 'write_list', uniqueList(rwList).join(' '));
								else uci.unset('samba4', targetSid, 'write_list');
							}
						} else {
							uci.set('samba4', targetSid, 'read_only', 'yes');
							if (allow.length > 0) uci.set('samba4', targetSid, 'users', uniqueList(allow).join(' '));
							else uci.unset('samba4', targetSid, 'users');

							if (rwList.length > 0) uci.set('samba4', targetSid, 'write_list', uniqueList(rwList).join(' '));
							else uci.unset('samba4', targetSid, 'write_list');

							if (denyList.length > 0) uci.set('samba4', targetSid, 'invalid_users', uniqueList(denyList).join(' '));
							else uci.unset('samba4', targetSid, 'invalid_users');
						}

						saveBtn.disabled = true;
						saveBtn.textContent = '保存中...';
						uci.save().then(function() {
							return uci.apply().catch(function(err) {
			var msg = (err && err.message) ? err.message : String(err || '');
			if (/code 5|No data|无已接收数据/i.test(msg)) {
				return;
			}
			throw err;
		});
						}).then(function() {
							if (syncPermChk.checked) {
								return callSyncDirPerm(sharePath, fuser, pickSyncMode(dMask));
							}
							return { ok: true };
						}).then(function(permRes) {
							if (permRes && !permRes.ok) {
								ui.addNotification(null, E('p', '共享已保存，但目录权限同步提示：' + permRes.error), 'warning');
							}
							return callServiceAction('restart');
						}).then(function(rstRes) {
							if (rstRes && rstRes.ok === false) {
								saveBtn.disabled = false;
								saveBtn.textContent = '保存并应用';
								ui.addNotification(null, E('p', '共享已保存，但重启 Samba4 失败：' + (rstRes.error || '请检查配置预览或系统日志')), 'error');
								return;
							}
							ui.hideModal();
							window.location.reload();
						}).catch(function(err) {
							saveBtn.disabled = false;
							saveBtn.textContent = '保存并应用';
							ui.addNotification(null, E('p', '保存失败：' + (err && err.message ? err.message : String(err))), 'error');
						});
					}
				}, '保存并应用')
			])
		]);
	},

	handleDeleteShare: function(sid, name) {
		confirmModal('移除共享', '确定移除共享「' + name + '」吗？（不会删除磁盘上的文件）', '确认移除', function() {
			uci.remove('samba4', sid);
			uci.save().then(function() { return uci.apply().catch(function(err) {
				var msg = (err && err.message) ? err.message : String(err || '');
				if (/code 5|No data|无已接收数据/i.test(msg)) {
					return;
				}
				throw err;
			}); })
				.then(function() { return callServiceAction('restart'); })
				.then(function() { window.location.reload(); })
				.catch(function(err) {
					ui.addNotification(null, E('p', '删除共享失败：' + (err && err.message ? err.message : String(err))), 'error');
				});
		});
	},

	buildRecycleSection: function(items) {
		var tbody = E('tbody', {});

		function refreshRecycle() {
			return callGetRecycleInfo().then(function(list) {
				renderRecycle(list || []);
			}).catch(function(err) {
				ui.addNotification(null, E('p', '读取回收站占用失败：' + (err && err.message ? err.message : String(err))), 'error');
			});
		}

		function doClean(item, days, btn) {
			var title = days > 0 ? '清理过期回收站文件' : '清空回收站';
			var msg = days > 0
				? ('确定清理共享「' + item.name + '」回收站中超过 ' + days + ' 天的文件吗？')
				: ('确定清空共享「' + item.name + '」的整个回收站吗？删除后无法恢复！');
			confirmModal(title, msg, days > 0 ? '确认清理' : '确认清空', function() {
				if (btn) btn.disabled = true;
				callCleanRecycle(item.path, days).then(function(res) {
					if (btn) btn.disabled = false;
					if (res && res.ok) {
						ui.addNotification(null, E('p', res.message || '清理完成'), 'info');
						return refreshRecycle();
					}
					ui.addNotification(null, E('p', (res && res.error) || '清理失败'), 'error');
				}).catch(function(err) {
					if (btn) btn.disabled = false;
					ui.addNotification(null, E('p', '清理失败：' + (err && err.message ? err.message : String(err))), 'error');
				});
			});
		}

		function renderRecycle(list) {
			dom.content(tbody, []);
			if (!list || list.length === 0) {
				tbody.appendChild(E('tr', { 'class': 'tr placeholder' }, [
					E('td', { 'class': 'td', 'colspan': 5, 'style': 'text-align:center;color:#666;' }, '暂无共享目录')
				]));
				return;
			}
			list.forEach(function(item) {
				tbody.appendChild(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, E('strong', {}, item.name || item.sid)),
					E('td', { 'class': 'td', 'style': 'font-family:monospace;font-size:12px;' }, item.recycle_path || '-'),
					E('td', { 'class': 'td' }, item.exists ? (item.size || '0') : '未创建'),
					E('td', { 'class': 'td' }, item.exists ? (item.files || '0') : '-'),
					E('td', { 'class': 'td right' }, item.exists ? [
						E('button', {
							'class': 'cbi-button',
							'click': function(ev) { doClean(item, 30, ev.currentTarget); }
						}, '清理30天前'),
						' ',
						E('button', {
							'class': 'cbi-button cbi-button-remove',
							'click': function(ev) { doClean(item, 0, ev.currentTarget); }
						}, '清空回收站')
					] : E('span', { 'style': 'color:#888;font-size:12px;' }, '-'))
				]));
			});
		}

		renderRecycle(items || []);

		return E('div', { 'class': 'cbi-section' }, [
			E('div', { 'style': 'display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;' }, [
				E('h3', { 'style': 'margin:0;' }, '回收站占用与一键清理'),
				E('button', { 'class': 'cbi-button', 'click': refreshRecycle }, '刷新占用')
			]),
			E('table', { 'class': 'table' }, [
				E('thead', {}, E('tr', { 'class': 'tr table-titles' }, [
					E('th', { 'class': 'th' }, '共享名'),
					E('th', { 'class': 'th' }, '回收站路径'),
					E('th', { 'class': 'th' }, '占用空间'),
					E('th', { 'class': 'th' }, '文件数'),
					E('th', { 'class': 'th right' }, '操作')
				])),
				tbody
			])
		]);
	},

	render: function(data) {
		var users = data[0] || [];
		var mounts = data[1] || [];
		var env = data[2] || {};
		var recycleItems = data[3] || [];
		var shares = uci.sections('samba4', 'sambashare') || [];
		var groups = uci.sections('samba4', 'group') || [];
		var self = this;

		var rows = [
			E('tr', { 'class': 'tr table-titles' }, [
				E('th', { 'class': 'th' }, '共享名'),
				E('th', { 'class': 'th' }, '磁盘路径'),
				E('th', { 'class': 'th' }, '匿名访问'),
				E('th', { 'class': 'th' }, '可写账号'),
				E('th', { 'class': 'th' }, '允许账号'),
				E('th', { 'class': 'th' }, '映射用户'),
				E('th', { 'class': 'th right' }, '操作')
			])
		];

		if (shares.length === 0) {
			rows.push(E('tr', { 'class': 'tr placeholder' }, [
				E('td', { 'class': 'td', 'colspan': 7, 'style': 'text-align:center;color:#666;' }, '暂无共享目录，点击右上方“+ 新建共享”开始配置')
			]));
		} else {
			shares.forEach(function(s) {
				var modeText = (s.guest_ok === 'yes') ? (s.read_only === 'no' ? '匿名读写' : '允许匿名') : '需登录';
				rows.push(E('tr', { 'class': 'tr' }, [
					E('td', { 'class': 'td' }, E('strong', {}, s.name || s['.name'])),
					E('td', { 'class': 'td', 'style': 'font-family:monospace;' }, s.path || '-'),
					E('td', { 'class': 'td' }, modeText),
					E('td', { 'class': 'td' }, s.write_list || (s.read_only === 'no' ? '全部允许用户' : '-')),
					E('td', { 'class': 'td' }, s.users || '全部'),
					E('td', { 'class': 'td' }, s.force_user || '-'),
					E('td', { 'class': 'td right' }, [
						E('button', {
							'class': 'cbi-button cbi-button-edit',
							'click': function() { self.openShareEditor(s['.name'], users, groups, mounts, env); }
						}, '编辑权限'),
						' ',
						E('button', {
							'class': 'cbi-button',
							'click': function() { self.openShareCheckModal(s['.name'], s.name || s['.name']); }
						}, '自检'),
						' ',
						E('button', {
							'class': 'cbi-button',
							'click': function(ev) {
								var btn = ev.currentTarget;
								if (!s.path) {
									ui.addNotification(null, E('p', '当前共享未配置磁盘路径，无法同步权限'), 'warning');
									return;
								}
								btn.disabled = true;
								callSyncDirPerm(s.path, s.force_user || 'root', pickSyncMode(s.dir_mask)).then(function(res) {
									btn.disabled = false;
									if (res && res.ok) ui.addNotification(null, E('p', res.message), 'info');
									else ui.addNotification(null, E('p', (res && res.error) || '同步失败'), 'error');
								}).catch(function(err) {
									btn.disabled = false;
									ui.addNotification(null, E('p', '调用后端失败：' + (err && err.message ? err.message : String(err))), 'error');
								});
							}
						}, '同步权限'),
						' ',
						E('button', {
							'class': 'cbi-button cbi-button-remove',
							'click': function() { self.handleDeleteShare(s['.name'], s.name || s['.name']); }
						}, '删除')
					])
				]));
			});
		}

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, '网络共享 (Samba4) — 共享与权限'),
			E('div', { 'class': 'cbi-map-descr' }, '底层沿用 /etc/config/samba4，支持按共享单独控制回收站与 macOS 优化（自动兼容 io_uring）、权限自检及回收站一键清理。'),
			E('div', { 'class': 'cbi-section' }, [
				E('div', { 'style': 'display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;' }, [
					E('h3', { 'style': 'margin:0;' }, '共享目录列表'),
					E('button', {
						'class': 'cbi-button cbi-button-add',
						'click': function() { self.openShareEditor(null, users, groups, mounts, env); }
					}, '+ 新建共享')
				]),
				E('table', { 'class': 'table' }, rows)
			]),
			this.buildRecycleSection(recycleItems)
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
