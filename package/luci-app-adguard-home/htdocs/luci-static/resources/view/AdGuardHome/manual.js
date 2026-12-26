'use strict';
'require fs';
'require uci';
'require ui';
'require form';
'require view';
'require view.AdGuardHome.common as common';

var FILES = common.FILES;

function loadScript(url) {
	return new Promise(function(resolve, reject) {
		var s = E('script', { 'src': url });
		s.addEventListener('load', resolve);
		s.addEventListener('error', reject);
		document.head.appendChild(s);
	});
}

function loadCSS(url) {
	document.head.appendChild(E('link', { 'rel': 'stylesheet', 'href': url }));
	return Promise.resolve();
}

function loadScripts(urls) {
	return urls.reduce(function(promise, url) {
		return promise.then(function() { return loadScript(url); });
	}, Promise.resolve());
}

function insertAfter(newNode, refNode) {
	refNode.parentNode.insertBefore(newNode, refNode.nextSibling);
}

/*
 * 用系统当前 nameserver 填充模板里的 #bootstrap_dns / #upstream_dns 占位。
 * 生成的列表会去重，并保持 YAML 的 4 空格缩进（与 AdGuardHome 自身写法一致）。
 */
async function genTemplateConfig() {
	var ns = [];
	var resolvFile = '/tmp/resolv.conf.d/resolv.conf.auto';

	if (!(await common.fileExists(resolvFile)))
		resolvFile = '/tmp/resolv.conf.auto';

	var resolv = await common.readFile(resolvFile);
	resolv.split('\n').forEach(function(line) {
		var m = line.match(/^[^#]*nameserver\s+(\S+)$/);
		if (m && ns.indexOf(m[1]) < 0)
			ns.push(m[1]);
	});

	var block = ns.map(function(addr) { return '    - ' + addr; }).join('\n');
	var tmpl = await common.readFile(common.FILES.template);
	var out = [];

	tmpl.split('\n').forEach(function(line) {
		if (line === '#bootstrap_dns' || line === '#upstream_dns')
			out.push(block);
		else
			out.push(line);
	});

	return out.join('\n');
}

return view.extend({
	load: function() {
		return Promise.all([
			uci.load('AdGuardHome'),
			loadCSS(L.resource('codemirror/lib/codemirror.css')),
			loadCSS(L.resource('codemirror/theme/dracula.css')),
			loadCSS(L.resource('codemirror/addon/fold/foldgutter.css')),
			loadScripts([
				L.resource('codemirror/lib/codemirror.js'),
				L.resource('codemirror/mode/yaml/yaml.js'),
				L.resource('codemirror/addon/fold/foldcode.js'),
				L.resource('codemirror/addon/fold/foldgutter.js'),
				L.resource('codemirror/addon/fold/indent-fold.js')
			])
		]);
	},

	render: function() {
		var configpath = uci.get('AdGuardHome', 'AdGuardHome', 'configpath') || '/etc/AdGuardHome.yaml';
		var binpath = uci.get('AdGuardHome', 'AdGuardHome', 'binpath') || '/usr/bin/AdGuardHome';

		function loadConfig() {
			return fs.read(common.FILES.tmpConfig).catch(function() {
				return fs.read(configpath).catch(function() {
					return genTemplateConfig();
				});
			});
		}

		var m = new form.Map('AdGuardHome');
		var s = m.section(form.NamedSection, 'AdGuardHome', 'AdGuardHome');

		var o = s.option(form.TextValue, 'escconf');
		o.rows = 66;
		o.wrap = 'off';
		o.rmempty = true;
		o.load = function() { return loadConfig(); };

		o.write = function(section_id, value) {
			var norm = String(value).replace(/\r\n/g, '\n');

			return fs.write(common.FILES.tmpConfig, norm).then(function() {
				function commit() {
					return common.helper([ 'config-apply', common.FILES.tmpConfig, configpath ]).then(function(res) {
						if (!res || res.code !== 0) {
							var msg = ((res && (res.stderr || res.stdout)) || '').trim() || '应用配置失败';
							ui.addNotification(null, E('p', [ msg ]), 'error');
							throw new Error(msg);
						}
						return res;
					});
				}

				return common.fileExists(binpath).then(function(exists) {
					if (!exists) {
						ui.addNotification(null, E('p', '未检测到 AdGuardHome 核心文件，已跳过语法校验直接写入配置。'), 'warning');
						return commit();
					}

					return common.helper([ 'check-config', binpath, common.FILES.tmpConfig ]).then(function(res) {
						if (res.code !== 0) {
							var msg = ((res.stderr || '') + (res.stdout || '')).trim() ||
								'配置校验失败';
							ui.addNotification(null, E('p', [ msg ]), 'error');
							throw new Error(msg);
						}
						return commit();
					});
				});
			});
		};

		/* 不再 fs.write(configpath, '')：那会在点“重置”时清空正式配置 */
		o.remove = function() {
			return fs.remove(common.FILES.tmpConfig).catch(function() { return 0; });
		};

		return m.render().then(function(node) {
			/* CodeMirror 必须在节点挂到文档之后再初始化，否则尺寸为 0 */
			window.requestAnimationFrame(function() {
				var uiel = o.getUIElement('AdGuardHome');
				var ta = uiel ? uiel.node.firstElementChild : null;

				if (!ta)
					return;
				if (!window.CodeMirror) {
					ui.addNotification(null, E('p', '代码编辑器加载失败，已切换为纯文本模式。'), 'warning');
					return;
				}

				var editor = window.CodeMirror.fromTextArea(ta, {
					mode: 'text/yaml',
					styleActiveLine: true,
					lineNumbers: true,
					theme: 'dracula',
					lineWrapping: true,
					foldGutter: true,
					gutters: [ 'CodeMirror-linenumbers', 'CodeMirror-foldgutter' ],
					matchBrackets: true
				});

				editor.setSize('100%', '70vh');
				editor.on('change', function() { editor.save(); });
				var onResize = function() {
					if (!ta.isConnected) {
						window.removeEventListener('resize', onResize);
						return;
					}
					editor.refresh();
				};
				window.addEventListener('resize', onResize);
				editor.refresh();

				var container = ta.parentNode;

				function useTemplate() {
					genTemplateConfig().then(function(content) {
						editor.setValue(content);
						editor.save();
					}).catch(function(err) {
						ui.addNotification(null, E('p', '加载模板失败：' + (err && err.message ? err.message : String(err))), 'error');
					});
				}

				function reloadConfig() {
					fs.remove(common.FILES.tmpConfig).then(function() {
						location.reload();
					}).catch(function() {
						location.reload();
					});
				}

				common.fileExists(common.FILES.tmpConfig).then(function(hasTmp) {
					var nodes = [];

					if (hasTmp) {
						nodes.push(E('button', {
							'class': 'btn cbi-button cbi-button-apply',
							'click': reloadConfig
						}, [ '重新载入配置' ]));
					}

					nodes.push(E('button', {
						'class': 'btn cbi-button',
						'click': useTemplate
					}, [ '使用模板' ]));

					if (container)
						insertAfter(E('div', {
							'class': 'button-row',
							'style': 'display:flex;justify-content:flex-end;gap:10px;margin-top:4px;margin-bottom:-14px;padding-right:8px;grid-column:1/-1;width:100%;box-sizing:border-box'
						}, nodes), container);
				});

				common.fileExists(binpath).then(function(exists) {
					if (!exists && container) {
						insertAfter(E('div', { 'class': 'cbi-value-description' },
							'警告！！！未找到执行文件，提交配置将不会进行校验'), container);
					}
				});
			});

			return node;
		});
	}
});
