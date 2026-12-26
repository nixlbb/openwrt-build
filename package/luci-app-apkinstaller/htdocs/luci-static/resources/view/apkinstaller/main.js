'use strict';
'require view';
'require rpc';
'require ui';
'require poll';

const callListFiles = rpc.declare({
	object: 'luci.apkinstaller',
	method: 'list_files',
	expect: {}
});

const callInstall = rpc.declare({
	object: 'luci.apkinstaller',
	method: 'install',
	params: ['filename', 'allow_untrusted'],
	expect: {}
});

const callGetLog = rpc.declare({
	object: 'luci.apkinstaller',
	method: 'get_log',
	expect: {}
});

const callClearLog = rpc.declare({
	object: 'luci.apkinstaller',
	method: 'clear_log',
	expect: {}
});

const callDeleteFile = rpc.declare({
	object: 'luci.apkinstaller',
	method: 'delete_file',
	params: ['filename'],
	expect: {}
});

function formatBytes(bytes) {
	const n = Number(bytes) || 0;
	if (n < 1024) return n + ' B';
	if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
	return (n / (1024 * 1024)).toFixed(2) + ' MB';
}

function formatTime(ts) {
	const n = Number(ts) || 0;
	if (n <= 0) return '';
	const d = new Date(n * 1000);
	const p = function(v) { return String(v).padStart(2, '0'); };
	return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
		' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
}

function sanitizeFileName(name) {
	let s = String(name || '')
		.trim()
		.replace(/[^A-Za-z0-9._+-]/g, '_')
		.replace(/\.{2,}/g, '.')
		.replace(/^\.+/, '');
	if (s.length > 200) {
		const m = s.match(/(\.apk)$/i);
		if (m) {
			const ext = m[1];
			s = s.slice(0, 200 - ext.length) + ext;
		} else {
			s = s.slice(0, 200);
		}
	}
	return s;
}

function copyTextFallback(text) {
	const ta = document.createElement('textarea');
	ta.value = text;
	ta.setAttribute('readonly', 'readonly');
	ta.style.position = 'fixed';
	ta.style.top = '-9999px';
	ta.style.opacity = '0';
	document.body.appendChild(ta);
	ta.select();
	let ok = false;
	try {
		ok = document.execCommand('copy');
	} catch (e) {
		ok = false;
	}
	document.body.removeChild(ta);
	return ok;
}

function ensureCss() {
	if (document.getElementById('apki-style')) return;
	const style = document.createElement('style');
	style.id = 'apki-style';
	style.textContent = [
		'.apki-wrap { max-width: 960px; }',
		'.apki-card { background: var(--background-color-high, #fff); border: 1px solid var(--border-color-medium, #d9d9d9); border-radius: 10px; padding: 18px 20px; margin-bottom: 16px; }',
		'.apki-drop { border: 2px dashed #64748b; border-radius: 10px; padding: 28px 20px; text-align: center; cursor: pointer; transition: all .15s ease; background: rgba(100,116,139,.04); }',
		'.apki-drop.is-over { border-color: #2563eb; background: rgba(37,99,235,.08); }',
		'.apki-drop-title { font-size: 15px; font-weight: 600; margin: 0 0 6px; }',
		'.apki-drop-sub { font-size: 12px; opacity: .75; margin: 0 0 14px; }',
		'.apki-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; justify-content: center; }',
		'.apki-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: 1px solid var(--border-color-low, #e5e7eb); border-radius: 8px; margin-top: 8px; }',
		'.apki-row.is-selected { border-color: #2563eb; background: rgba(37,99,235,.05); }',
		'.apki-file-meta { font-size: 12px; opacity: .75; }',
		'.apki-badge { display: inline-block; padding: 2px 10px; border-radius: 999px; font-size: 12px; font-weight: 600; }',
		'.apki-badge.idle { background: #e2e8f0; color: #334155; }',
		'.apki-badge.running { background: #dbeafe; color: #1d4ed8; }',
		'.apki-badge.ok { background: #dcfce7; color: #166534; }',
		'.apki-badge.fail { background: #fee2e2; color: #991b1b; }',
		'.apki-log-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; gap: 10px; flex-wrap: wrap; }',
		'.apki-log { background: #0f172a; color: #e2e8f0; border-radius: 8px; padding: 14px; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; line-height: 1.55; min-height: 220px; max-height: 460px; overflow: auto; white-space: pre-wrap; word-break: break-all; margin: 0; }',
		'.apki-opt { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; margin-right: 12px; cursor: pointer; }'
	].join('\n');
	document.head.appendChild(style);
}

return view.extend({
	load: function() {
		return Promise.all([
			callListFiles().catch(function() { return { files: [], running: false }; }),
			callGetLog().catch(function() { return { log: '', running: false, exit_code: null }; })
		]);
	},

	render: function(data) {
		ensureCss();

		const listData = data[0] || { files: [], running: false };
		let files = Array.isArray(listData.files) ? listData.files : [];
		let logState = data[1] || { log: '', running: false, exit_code: null };
		let selectedName = files.length ? files[0].name : '';
		let isBusy = !!(logState.running || listData.running);
		let isUploading = false;

		const fileInput = E('input', {
			type: 'file',
			accept: '.apk,.APK',
			style: 'display:none'
		});

		const untrustedChk = E('input', {
			type: 'checkbox',
			checked: 'checked'
		});

		const statusBadge = E('span', { 'class': 'apki-badge idle' }, '待命');
		const logPre = E('pre', { 'class': 'apki-log' }, logState.log || '暂无安装日志。上传 .apk 软件包后点击「安装」查看实时输出。');
		const listBox = E('div', {});
		const progressText = E('span', { 'style': 'font-size:12px;opacity:.8;' }, '');

		const installBtn = E('button', {
			'class': 'btn cbi-button cbi-button-apply',
			'type': 'button'
		}, '安装');

		function updateBadge(running, exitCode, opts) {
			opts = opts || {};
			if (opts.pollError) {
				statusBadge.className = 'apki-badge fail';
				statusBadge.textContent = '日志同步中断，重试中...';
			} else if (running) {
				statusBadge.className = 'apki-badge running';
				statusBadge.textContent = '安装中...';
			} else if (exitCode === 0) {
				statusBadge.className = 'apki-badge ok';
				statusBadge.textContent = '上次安装成功 (rc=0)';
			} else if (typeof exitCode === 'number') {
				statusBadge.className = 'apki-badge fail';
				statusBadge.textContent = '上次安装失败 (rc=' + exitCode + ')';
			} else if (opts.endedWithoutRc) {
				statusBadge.className = 'apki-badge fail';
				statusBadge.textContent = '任务已结束（未获取到退出码）';
			} else {
				statusBadge.className = 'apki-badge idle';
				statusBadge.textContent = '待命';
			}
			installBtn.disabled = running || !selectedName;
			if (typeof clearBtn !== 'undefined') clearBtn.disabled = !!running;
			Array.prototype.forEach.call(listBox.querySelectorAll('.cbi-button-remove'), function(btn) {
				btn.disabled = !!running;
			});
		}

		function renderFileList() {
			listBox.innerHTML = '';
			if (!files.length) {
				listBox.appendChild(E('div', { 'style': 'font-size:13px;opacity:.7;margin-top:8px;' }, '尚未上传软件包。'));
				installBtn.disabled = true;
				return;
			}
			files.forEach(function(f) {
				const isSel = (f.name === selectedName);
				const delBtn = E('button', {
					'class': 'btn cbi-button cbi-button-remove',
					'type': 'button',
					'disabled': isBusy ? 'disabled' : null,
					'style': 'padding:2px 10px;font-size:12px;',
					click: function(ev) {
						ev.stopPropagation();
						if (isBusy) return;
						const btn = ev.currentTarget;
						ui.showModal('删除已上传文件', [
							E('p', { 'style': 'margin:0 0 8px 0;' }, '确定删除已上传的 ' + f.name + ' 吗？'),
							E('div', { 'class': 'right', 'style': 'margin-top:14px;' }, [
								E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, '取消'),
								' ',
								E('button', {
									'class': 'cbi-button cbi-button-negative',
									'click': function() {
										ui.hideModal();
										btn.disabled = true;
										callDeleteFile(f.name).then(function(res) {
											if (res && res.code !== 0) {
												btn.disabled = false;
												ui.addNotification(null, E('p', res.error || '删除文件失败'), 'error');
												return;
											}
											return refreshFiles();
										}).catch(function(err) {
											btn.disabled = false;
											ui.addNotification(null, E('p', '删除文件失败：' + (err && err.message ? err.message : String(err))), 'error');
										});
									}
								}, '确认删除')
							])
						]);
					}
				}, '删除');

				const row = E('div', {
					'class': 'apki-row' + (isSel ? ' is-selected' : ''),
					'style': 'cursor:pointer;',
					click: function() {
						selectedName = f.name;
						renderFileList();
						updateBadge(isBusy, logState.exit_code);
					}
				}, [
					E('div', {}, [
						E('div', { 'style': 'font-weight:600;word-break:break-all;' }, (isSel ? '● ' : '○ ') + f.name),
						E('div', { 'class': 'apki-file-meta' }, formatBytes(f.size) + (f.mtime ? (' · ' + formatTime(f.mtime)) : ''))
					]),
					delBtn
				]);
				listBox.appendChild(row);
			});
			installBtn.disabled = isBusy || !selectedName;
		}

		function refreshFiles() {
			return callListFiles().then(function(res) {
				files = (res && Array.isArray(res.files)) ? res.files : [];
				if (res && typeof res.running === 'boolean')
					isBusy = res.running;
				if (selectedName && !files.some(function(x) { return x.name === selectedName; })) {
					selectedName = files.length ? files[0].name : '';
				} else if (!selectedName && files.length) {
					selectedName = files[0].name;
				}
				renderFileList();
				updateBadge(isBusy, logState.exit_code);
			}).catch(function(err) {
				ui.addNotification(null, E('p', '刷新文件列表失败：' + (err && err.message ? err.message : String(err))), 'warning');
			});
		}

		function refreshLog() {
			return callGetLog().then(function(res) {
				if (!res) return;
				const prevBusy = isBusy;
				logState = res;
				isBusy = !!res.running;
				const prevScrollAtBottom = (logPre.scrollHeight - logPre.scrollTop - logPre.clientHeight) < 40;
				logPre.textContent = res.log || '暂无安装日志。上传 .apk 软件包后点击「安装」查看实时输出。';
				if (prevScrollAtBottom) logPre.scrollTop = logPre.scrollHeight;
				const endedWithoutRc = !isBusy && res.exit_code === null && (prevBusy || (res.log && res.log.indexOf('[完成]') < 0));
				updateBadge(isBusy, res.exit_code, { endedWithoutRc: endedWithoutRc });
			}).catch(function() {
				updateBadge(isBusy, logState.exit_code, { pollError: true });
			});
		}

		function uploadApk(file) {
			if (!file) return;
			if (isUploading) {
				ui.addNotification(null, E('p', '正在上传其他文件，请稍候。'), 'warning');
				return;
			}
			const safeName = sanitizeFileName(file.name);
			if (!/^[A-Za-z0-9._+-]+\.apk$/i.test(safeName) || safeName.length > 200) {
				ui.addNotification(null, E('p', '仅支持上传有效的 .apk 软件包文件（文件名需包含主文件名且不超过 200 字符）。'), 'warning');
				return;
			}
			if (typeof file.size === 'number' && file.size <= 0) {
				ui.addNotification(null, E('p', '上传文件为空（0 字节），已取消上传。'), 'warning');
				return;
			}
			if (isBusy && files.some(function(x) { return x.name === safeName; })) {
				ui.addNotification(null, E('p', '当前有安装任务进行中，请勿覆盖已上传的同名软件包。'), 'warning');
				return;
			}
			const targetPath = '/tmp/apkinstaller/' + safeName;
			const formData = new FormData();
			formData.append('sessionid', L.env.sessionid);
			formData.append('filename', targetPath);
			formData.append('filedata', file, safeName);

			isUploading = true;
			selectBtn.disabled = true;
			progressText.textContent = '正在上传 ' + safeName + ' ...';
			return fetch(L.env.cgi_base + '/cgi-upload', {
				method: 'POST',
				body: formData
			}).then(function(resp) {
				if (!resp.ok) throw new Error('HTTP ' + resp.status);
				return resp.json().catch(function() { return {}; });
			}).then(function(result) {
				if (result && result.error)
					throw new Error(String(result.error));
				if (result && result.failure)
					throw new Error(Array.isArray(result.failure) ? result.failure.join(': ') : String(result.failure));
				if (result && typeof result.size === 'number' && result.size <= 0)
					throw new Error('上传文件为空（0 字节）');
				isUploading = false;
				selectBtn.disabled = false;
				progressText.textContent = '上传完成：' + safeName + ' (' + formatBytes(file.size) + ')';
				selectedName = safeName;
				const renamedNote = (safeName !== file.name) ? '（原文件名已自动规范化）' : '';
				ui.addNotification(null, E('p', '已上传：' + safeName + renamedNote), 'info');
				return refreshFiles();
			}).catch(function(err) {
				isUploading = false;
				selectBtn.disabled = false;
				progressText.textContent = '上传失败：' + (err && err.message ? err.message : String(err));
				ui.addNotification(null, E('p', '上传失败：' + (err && err.message ? err.message : String(err))), 'error');
			});
		}

		fileInput.addEventListener('change', function() {
			if (fileInput.files && fileInput.files[0]) {
				uploadApk(fileInput.files[0]);
				fileInput.value = '';
			}
		});

		const selectBtn = E('button', {
			'class': 'btn cbi-button cbi-button-action',
			'type': 'button',
			click: function(ev) {
				ev.stopPropagation();
				if (isUploading) return;
				fileInput.click();
			}
		}, '选择文件');

		const dropZone = E('div', {
			'class': 'apki-drop',
			click: function() { if (!isUploading) fileInput.click(); }
		}, [
			E('div', { 'class': 'apki-drop-title' }, '拖拽 .apk 软件包到这里上传'),
			E('div', { 'class': 'apki-drop-sub' }, '或点击下方按钮选择本地文件（暂存在 /tmp/apkinstaller/ 内存盘，注意勿上传过大文件）'),
			E('div', { 'class': 'apki-actions' }, [ selectBtn, progressText ]),
			fileInput
		]);

		['dragenter', 'dragover'].forEach(function(evtName) {
			dropZone.addEventListener(evtName, function(ev) {
				ev.preventDefault();
				ev.stopPropagation();
				dropZone.classList.add('is-over');
			});
		});
		['dragleave', 'drop'].forEach(function(evtName) {
			dropZone.addEventListener(evtName, function(ev) {
				ev.preventDefault();
				ev.stopPropagation();
				dropZone.classList.remove('is-over');
			});
		});
		dropZone.addEventListener('drop', function(ev) {
			const dt = ev.dataTransfer;
			if (dt && dt.files && dt.files[0]) {
				uploadApk(dt.files[0]);
			}
		});

		installBtn.addEventListener('click', function() {
			if (!selectedName || isBusy) return;
			const prevExit = logState.exit_code;
			isBusy = true;
			updateBadge(true, null);
			callInstall(selectedName, untrustedChk.checked).then(function(res) {
				if (res && res.code !== 0) {
					isBusy = false;
					updateBadge(false, prevExit);
					ui.addNotification(null, E('p', res.error || '启动安装失败'), 'error');
					return;
				}
				return refreshLog();
			}).catch(function(err) {
				isBusy = false;
				updateBadge(false, prevExit);
				ui.addNotification(null, E('p', '调用安装接口失败：' + (err && err.message ? err.message : String(err))), 'error');
			});
		});

		const clearBtn = E('button', {
			'class': 'btn cbi-button',
			'type': 'button',
			click: function() {
				callClearLog().then(function(res) {
					if (res && res.code !== 0) {
						ui.addNotification(null, E('p', res.error || '清空日志失败'), 'error');
						return;
					}
					return refreshLog();
				}).catch(function(err) {
					ui.addNotification(null, E('p', '清空日志失败：' + (err && err.message ? err.message : String(err))), 'error');
				});
			}
		}, '清空日志');

		const copyBtn = E('button', {
			'class': 'btn cbi-button',
			'type': 'button',
			click: function() {
				const text = logState.log || '';
				if (!text) {
					ui.addNotification(null, E('p', '当前没有可复制的安装日志。'), 'warning');
					return;
				}
				if (navigator.clipboard && navigator.clipboard.writeText) {
					navigator.clipboard.writeText(text).then(function() {
						ui.addNotification(null, E('p', '日志已复制到剪贴板'), 'info');
					}).catch(function() {
						if (copyTextFallback(text))
							ui.addNotification(null, E('p', '日志已复制到剪贴板'), 'info');
						else
							ui.addNotification(null, E('p', '复制失败，请手动选中复制。'), 'warning');
					});
				} else if (copyTextFallback(text)) {
					ui.addNotification(null, E('p', '日志已复制到剪贴板'), 'info');
				} else {
					ui.addNotification(null, E('p', '当前浏览器不支持自动复制，请手动选中复制。'), 'warning');
				}
			}
		}, '复制日志');

		renderFileList();
		updateBadge(isBusy, logState.exit_code);

		const container = E('div', { 'class': 'apki-wrap' }, [
			E('h2', {}, '软件包安装'),
			E('div', { 'class': 'cbi-map-descr' }, '上传本地 .apk 软件包并执行 apk add 安装，实时查看完整输出日志。'),
			E('div', { 'class': 'apki-card' }, [
				dropZone,
				E('div', { 'style': 'margin-top:14px;' }, [
					E('div', { 'style': 'font-weight:600;font-size:13px;' }, '已上传软件包（点击选中要安装的文件）'),
					listBox
				]),
				E('div', { 'style': 'display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:10px;margin-top:16px;' }, [
					E('label', { 'class': 'apki-opt' }, [
						untrustedChk,
						E('span', {}, '添加 --allow-untrusted（默认跳过签名校验，便于安装本地包）')
					]),
					installBtn
				])
			]),
			E('div', { 'class': 'apki-card' }, [
				E('div', { 'class': 'apki-log-head' }, [
					E('div', { 'style': 'display:flex;align-items:center;gap:10px;' }, [
						E('strong', {}, '安装日志'),
						statusBadge
					]),
					E('div', { 'style': 'display:flex;gap:8px;' }, [ copyBtn, clearBtn ])
				]),
				logPre
			])
		]);

		const pollFn = function() {
			if (!document.body.contains(container)) {
				poll.remove(pollFn);
				return;
			}
			if (!isBusy) return;
			return refreshLog();
		};
		poll.add(pollFn, 2);

		return container;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
