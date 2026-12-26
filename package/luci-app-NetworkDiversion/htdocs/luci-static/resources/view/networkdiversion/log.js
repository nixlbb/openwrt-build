'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require poll';
'require ui';

const callGetLog = rpc.declare({
	object: 'luci.networkdiversion',
	method: 'get_log',
	expect: {}
});

const callClearLog = rpc.declare({
	object: 'luci.networkdiversion',
	method: 'clear_log',
	expect: {}
});

function ensureNdCss() {
	if (!document.getElementById('nd-style-css')) {
		document.head.appendChild(E('link', {
			id: 'nd-style-css',
			rel: 'stylesheet',
			href: L.resource('view/networkdiversion/style.css')
		}));
	}
}

return view.extend({
	load: function() {
		return Promise.all([
			callGetLog().catch(function() { return {}; }),
			uci.load('networkdiversion')
		]);
	},

	render: function(results) {
		const data = results && results[0] ? results[0] : {};

		const ta = E('textarea', {
			'class': 'cbi-input-textarea',
			'style': 'width:100%;font-family:monospace;',
			'rows': 26,
			'readonly': 'readonly',
			'wrap': 'off'
		}, (data && data.log) ? data.log : '');

		const clearBtn = E('button', {
			'type': 'button',
			'class': 'btn cbi-button cbi-button-reset',
			'click': ui.createHandlerFn(this, function() {
				return callClearLog().then(function() {
					ta.value = '';
					ui.addNotification(null, E('p', '日志已清空。'), 'info');
				}).catch(function(err) {
					ui.addNotification(null, E('p', '清空日志失败：' + (err && err.message ? err.message : String(err))), 'error');
				});
			})
		}, '清空日志');

		const logPollFn = function() {
			if (!document.body.contains(ta)) {
				if (poll.remove) poll.remove(logPollFn);
				return;
			}
			const nearBottom = (ta.scrollHeight - ta.scrollTop - ta.clientHeight) < 40;
			return callGetLog().then(function(res) {
				ta.value = (res && res.log) ? res.log : '';
				if (nearBottom) ta.scrollTop = ta.scrollHeight;
			}).catch(function() {});
		};
		poll.add(logPollFn, 5);
		requestAnimationFrame(function() { ta.scrollTop = ta.scrollHeight; });

		const m = new form.Map('networkdiversion', '日志',
			'实时查看 NetworkDiversion 运行、规则与组件更新日志，并配置日志开关与输出等级。');

		const s = m.section(form.NamedSection, '@global[0]', 'global', '日志设置');
		s.anonymous = true;
		s.addremove = false;

		let o;
		o = s.option(form.Flag, 'log_node', '启用日志');
		o.default = o.enabled;
		o.rmempty = false;

		o = s.option(form.ListValue, 'loglevel', '日志等级');
		o.default = 'error';
		o.value('debug', 'debug');
		o.value('info', 'info');
		o.value('warning', 'warning');
		o.value('error', 'error');
		o.value('none', 'none');
		o.depends('log_node', '1');

		ensureNdCss();
		return m.render().then(function(el) {
			const _secs = Array.prototype.slice.call(el.children).filter(function(n) { return n.classList && n.classList.contains('cbi-section'); });
			const logSettingSec = _secs[0] || null;

			const logViewSec = E('div', { 'class': 'cbi-section', 'id': 'nd-log-view-section' }, [
				E('div', { 'style': 'margin-bottom:8px;' }, [ clearBtn ]),
				ta
			]);

			const tabView = E('button', { 'type': 'button', 'class': 'nd-subtab is-active' }, '运行日志');
			const tabSetting = E('button', { 'type': 'button', 'class': 'nd-subtab' }, '日志设置');

			const activate = function(which) {
				const showView = which === 'view';
				tabView.classList.toggle('is-active', showView);
				tabSetting.classList.toggle('is-active', !showView);
				logViewSec.style.display = showView ? '' : 'none';
				if (logSettingSec) logSettingSec.style.display = showView ? 'none' : '';
				const pageActions = el.querySelector('.cbi-page-actions') || (el.parentElement ? el.parentElement.querySelector('.cbi-page-actions') : null);
				if (pageActions) pageActions.style.display = showView ? 'none' : '';
			};

			tabView.addEventListener('click', function() { activate('view'); });
			tabSetting.addEventListener('click', function() { activate('setting'); });
			activate('view');
			requestAnimationFrame(function() {
				if (tabView.classList.contains('is-active')) activate('view');
			});

			const nav = E('div', { 'class': 'nd-subtabs' }, [ tabView, tabSetting ]);
			const helpEl = E('details', { 'class': 'nd-help' }, [
				E('summary', {}, '日志使用帮助'),
				E('div', { 'class': 'nd-help-body' }, [
					E('ul', {}, [
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>运行日志</strong>：每 5 秒自动刷新一次；更新组件或 Geo 规则时可在此观察实时进度。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>日志设置</strong>：排查问题时可开启并设为 <code>info</code> / <code>debug</code>，日常建议保持 <code>error</code> 以减少写入与体积。'; return d; })() ])
					])
				])
			]);

			if (logSettingSec) {
				el.insertBefore(helpEl, logSettingSec);
				el.insertBefore(nav, logSettingSec);
				el.insertBefore(logViewSec, logSettingSec);
			} else {
				el.appendChild(helpEl);
				el.appendChild(nav);
				el.appendChild(logViewSec);
			}

			return E('div', { 'class': 'nd-view' }, [ el ]);
		});
	}
});
