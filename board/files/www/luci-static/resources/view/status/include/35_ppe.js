'use strict';
'require baseclass';
'require fs';

function countLines(text) {
if (!text) return 0;
return text.split('\n').filter(function(line) {
return line.trim().length > 0;
}).length;
}

return baseclass.extend({
title: _('PPE 硬件加速'),

load: function() {
return Promise.all([
fs.read('/sys/kernel/debug/ppe0/bind').catch(function() { return ''; }),
fs.read('/sys/kernel/debug/ppe1/bind').catch(function() { return ''; })
]);
},

render: function(data) {
var ppe0 = countLines(data[0]);
var ppe1 = countLines(data[1]);
var total = ppe0 + ppe1;

return E('table', { 'class': 'table' }, [
E('tr', { 'class': 'tr' }, [
E('td', { 'class': 'td left', 'width': '33%' }, _('PPE 硬件卸载流数')),
E('td', { 'class': 'td left' },
_('%d（PPE0: %d / PPE1: %d）').format(total, ppe0, ppe1))
])
]);
}
});
