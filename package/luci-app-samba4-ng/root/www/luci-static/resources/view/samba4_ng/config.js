'use strict';
'require view';
'require rpc';
'require ui';
'require dom';

var callGetConfig = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'get_config_preview',
	expect: {}
});

var callBackupConfig = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'backup_config',
	expect: {}
});

var callRestoreConfig = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'restore_config',
	params: [ 'samba4_uci' ],
	expect: {}
});

var callResetDefaults = rpc.declare({
	object: 'luci.samba4_ng',
	method: 'reset_defaults',
	expect: {}
});

function confirmModal(title, lines, okLabel, onConfirm) {
	var body = (Array.isArray(lines) ? lines : [ lines ]).map(function(txt) {
		return E('p', { 'style': 'margin:0 0 8px 0;' }, txt);
	});
	body.push(E('div', { 'class': 'right', 'style': 'margin-top:14px;' }, [
		E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, '取消'),
		' ',
		E('button', {
			'class': 'cbi-button cbi-button-negative',
			'click': function() {
				ui.hideModal();
				onConfirm();
			}
		}, okLabel || '确认')
	]));
	ui.showModal(title, body);
}

function triggerDownload(filename, content) {
	var blob = new Blob([ content ], { type: 'application/json;charset=utf-8' });
	var url = URL.createObjectURL(blob);
	var a = document.createElement('a');
	a.href = url;
	a.download = filename || 'samba4-ng-backup.json';
	document.body.appendChild(a);
	a.click();
	document.body.removeChild(a);
	setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
}

return view.extend({
	load: function() {
		return Promise.all([
			callGetConfig()
		]);
	},

	openRestoreModal: function() {
		var fileInput = E('input', { 'type': 'file', 'accept': '.json,application/json', 'style': 'margin-bottom:8px;' });
		var pasteArea = E('textarea', {
			'rows': 10,
			'placeholder': '选择上方备份 .json 文件，或直接粘贴备份 JSON / /etc/config/samba4 内容...',
			'style': 'width:100%;font-family:monospace;font-size:12px;box-sizing:border-box;'
		});

		fileInput.addEventListener('change', function() {
			var f = fileInput.files && fileInput.files[0];
			if (!f) return;
			var reader = new FileReader();
			reader.onload = function() {
				pasteArea.value = String(reader.result || '');
			};
			reader.readAsText(f, 'UTF-8');
		});

		ui.showModal('恢复配置', [
			E('p', { 'style': 'margin-top:0;color:#555;font-size:13px;' }, '恢复前会自动将当前 /etc/config/samba4 留存至 /etc/samba/samba4.bak。'),
			E('div', { 'style': 'margin-bottom:8px;' }, [ fileInput ]),
			pasteArea,
			E('div', { 'class': 'right', 'style': 'margin-top:12px;' }, [
				E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, '取消'),
				' ',
				E('button', {
					'class': 'cbi-button cbi-button-save',
					'click': function(ev) {
						var btn = ev.currentTarget;
						var raw = (pasteArea.value || '').trim();
						if (!raw) {
							ui.addNotification(null, E('p', '请先选择备份文件或粘贴内容'), 'warning');
							return;
						}
						if (raw.length > 524288) {
							ui.addNotification(null, E('p', '备份内容过大（超过 512 KB），请确认选择的是正确的配置文件'), 'warning');
							return;
						}
						var uciText = raw;
						if (raw.charAt(0) === '{') {
							try {
								var parsed = JSON.parse(raw);
								uciText = parsed.samba4_uci || '';
							} catch (e) {
								ui.addNotification(null, E('p', 'JSON 格式解析失败：' + e.message), 'error');
								return;
							}
						}
						if (!uciText || uciText.indexOf('config samba') < 0) {
							ui.addNotification(null, E('p', '内容无效：未找到有效的 config samba 配置段'), 'error');
							return;
						}
						btn.disabled = true;
						btn.textContent = '恢复中...';
						callRestoreConfig(uciText).then(function(res) {
							if (res && res.ok) {
								ui.hideModal();
								ui.addNotification(null, E('p', res.message || '配置已恢复'), 'info');
								window.setTimeout(function() { window.location.reload(); }, 800);
							} else {
								btn.disabled = false;
								btn.textContent = '确认恢复';
								ui.addNotification(null, E('p', (res && res.error) || '恢复失败'), 'error');
							}
						}).catch(function(err) {
							btn.disabled = false;
							btn.textContent = '确认恢复';
							ui.addNotification(null, E('p', '恢复失败：' + (err && err.message ? err.message : String(err))), 'error');
						});
					}
				}, '确认恢复')
			])
		]);
	},

	render: function(data) {
		var self = this;
		var cfg = data[0] || {};
		var ok = !!cfg.syntax_ok;
		var textarea = E('textarea', {
			'readonly': 'readonly',
			'rows': 22,
			'style': 'width:100%;font-family:monospace;font-size:12px;white-space:pre;box-sizing:border-box;'
		}, cfg.config || '（尚未生成配置文件）');

		return E('div', { 'class': 'cbi-map' }, [
			E('h2', {}, '网络共享 (Samba4) — 配置预览与维护'),
			E('div', { 'class': 'cbi-map-descr' }, '查看当前生效的 smb.conf 内容及 testparm 语法检查结果，支持配置备份、恢复与恢复默认。'),

			E('div', { 'class': 'cbi-section' }, [
				E('h3', {}, '配置备份、恢复与重置'),
				E('div', { 'style': 'display:flex;gap:8px;flex-wrap:wrap;align-items:center;' }, [
					E('button', {
						'class': 'cbi-button cbi-button-apply',
						'click': function(ev) {
							var btn = ev.currentTarget;
							btn.disabled = true;
							callBackupConfig().then(function(res) {
								btn.disabled = false;
								if (res && res.ok) {
									triggerDownload(res.filename, JSON.stringify({
										version: 1,
										timestamp: res.timestamp,
										samba4_uci: res.samba4_uci || ''
									}, null, 2));
									ui.addNotification(null, E('p', '已导出配置备份：' + (res.filename || '')), 'info');
								} else {
									ui.addNotification(null, E('p', (res && res.error) || '备份失败'), 'error');
								}
							}).catch(function(err) {
								btn.disabled = false;
								ui.addNotification(null, E('p', '备份失败：' + (err && err.message ? err.message : String(err))), 'error');
							});
						}
					}, '导出备份 (.json)'),
					E('button', {
						'class': 'cbi-button',
						'click': function() { self.openRestoreModal(); }
					}, '从备份恢复'),
					E('button', {
						'class': 'cbi-button cbi-button-reset',
						'click': function(ev) {
							var btn = ev.currentTarget;
							confirmModal('恢复默认配置', [
								'确定要恢复 Samba4 默认配置吗？',
								'此操作会重置 /etc/config/samba4 并移除插件托管的模板配置块与定时重启任务，不会删除磁盘文件和系统账号。',
								'原配置会自动留存至 /etc/samba/samba4.bak。'
							], '确认恢复默认', function() {
								btn.disabled = true;
								callResetDefaults().then(function(res) {
									btn.disabled = false;
									if (res && res.ok) {
										ui.addNotification(null, E('p', res.message || '已恢复默认配置'), 'info');
										window.setTimeout(function() { window.location.reload(); }, 800);
									} else {
										ui.addNotification(null, E('p', (res && res.error) || '恢复默认失败'), 'error');
									}
								}).catch(function(err) {
									btn.disabled = false;
									ui.addNotification(null, E('p', '恢复默认失败：' + (err && err.message ? err.message : String(err))), 'error');
								});
							});
						}
					}, '恢复默认配置')
				]),
				E('p', { 'style': 'color:#666;font-size:12px;margin:8px 0 0 0;' }, '提示：备份与恢复仅包含 /etc/config/samba4 共享与插件参数，不包含磁盘文件。')
			]),

			E('div', { 'class': 'cbi-section' }, [
				E('div', { 'style': 'display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px;' }, [
					E('p', {
						'style': 'margin:0;color:' + (ok ? '#2e7d32' : '#c62828') + ';font-weight:bold;'
					}, ok ? '语法检查通过' : '语法检查发现问题，请查看下方详情'),
					E('div', { 'style': 'display:flex;gap:8px;' }, [
						E('button', {
							'class': 'cbi-button',
							'click': function() {
								var text = textarea.value || '';
								if (navigator.clipboard && navigator.clipboard.writeText) {
									navigator.clipboard.writeText(text).then(function() {
										ui.addNotification(null, E('p', '已复制 smb.conf 内容到剪贴板'), 'info');
									}).catch(function() {
										textarea.focus();
										textarea.select();
										ui.addNotification(null, E('p', '已选中配置内容，请按 Ctrl+C 复制'), 'info');
									});
								} else {
									textarea.focus();
									textarea.select();
									ui.addNotification(null, E('p', '已选中配置内容，请按 Ctrl+C 复制'), 'info');
								}
							}
						}, '复制配置'),
						E('button', {
							'class': 'cbi-button',
							'click': function() { window.location.reload(); }
						}, '刷新预览')
					])
				]),
				cfg.check_output ? E('pre', {
					'style': ok
						? 'margin:0 0 10px 0;padding:8px 10px;background:#f5f5f5;border:1px solid #ddd;border-radius:4px;font-size:12px;white-space:pre-wrap;'
						: 'margin:0 0 10px 0;padding:8px 10px;background:#fdecea;border:1px solid #f5c2c7;color:#842029;border-radius:4px;font-size:12px;white-space:pre-wrap;'
				}, cfg.check_output) : '',
				textarea
			])
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
