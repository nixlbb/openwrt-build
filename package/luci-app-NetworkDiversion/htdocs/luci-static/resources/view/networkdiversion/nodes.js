'use strict';
'require view';
'require form';
'require uci';
'require rpc';
'require ui';

const callUrlTestNode = rpc.declare({
	object: 'luci.networkdiversion',
	method: 'url_test_node',
	params: ['node'],
	expect: {}
});

function dependsNodeProtocol(o) {
	const protos = ['vless', 'vmess', 'trojan', 'shadowsocks', 'socks', 'http', 'hysteria2', 'wireguard', 'masque'];
	protos.forEach(function(p) {
		o.depends('protocol', p);
	});
}

function dependsStreamProtocol(o) {
	const protos = ['vless', 'vmess', 'trojan', 'shadowsocks', 'socks', 'http'];
	protos.forEach(function(p) {
		o.depends('protocol', p);
	});
}

function ensureNdCss() {
	if (!document.getElementById('nd-style-css')) {
		document.head.appendChild(E('link', {
			id: 'nd-style-css',
			rel: 'stylesheet',
			href: L.resource('view/networkdiversion/style.css')
		}));
	}
}

function decodeB64Utf8(str) {
	try {
		let s = String(str || '').trim().replace(/-/g, '+').replace(/_/g, '/');
		while (s.length % 4) s += '=';
		const bin = atob(s);
		const bytes = new Uint8Array(bin.length);
		for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
		return new TextDecoder('utf-8').decode(bytes);
	} catch (e) {
		return '';
	}
}

function safeDecodeURIComponent(str) {
	const s = String(str == null ? '' : str);
	try {
		return decodeURIComponent(s);
	} catch (e) {
		return s;
	}
}

function normalizePort(raw) {
	const s = String(raw == null ? '' : raw).trim();
	if (!/^\d+$/.test(s)) return '';
	const n = parseInt(s, 10);
	if (n < 1 || n > 65535) return '';
	return String(n);
}

function splitListToLines(val) {
	return String(val == null ? '' : val)
		.split(/[,\r\n]+/)
		.map(function(x) { return x.trim(); })
		.filter(Boolean)
		.join('\n');
}

function parseMbps(val) {
	const m = String(val == null ? '' : val).trim().match(/^(\d+)/);
	if (!m) return '';
	const n = parseInt(m[1], 10);
	return n > 0 ? String(n) : '';
}

function nodeDedupeKey(obj) {
	if (!obj) return '';
	const proto = String(obj.protocol || '').toLowerCase();
	const addr = String(obj.address || '').toLowerCase();
	const port = String(obj.port || '');
	const auth = String(obj.uuid || obj.password || obj.hysteria2_auth_password || obj.wireguard_secret_key || '');
	const transport = String(obj.transport || '');
	const pbk = String(obj.reality_publicKey || '');
	const pathOrSvc = String(obj.ws_path || obj.httpupgrade_path || obj.xhttp_path || obj.grpc_serviceName || obj.tcp_guise_http_path || obj.masque_path || '');
	const hostOrSni = String(obj.tls_serverName || obj.ws_host || obj.httpupgrade_host || obj.xhttp_host || obj.tcp_guise_http_host || '');
	return [proto, addr, port, auth, transport, pbk, pathOrSvc, hostOrSni].join('|');
}


function encodeB64Utf8(str) {
	try {
		const bytes = new TextEncoder().encode(String(str == null ? '' : str));
		let bin = '';
		for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
		return btoa(bin);
	} catch (e) {
		return '';
	}
}

function formatHostForUrl(host) {
	const h = String(host || '').trim().replace(/^\[|\]$/g, '');
	return h.indexOf(':') >= 0 ? ('[' + h + ']') : h;
}

function linesToCsv(val) {
	return String(val || '').split(/\r?\n/).map(function(s) { return s.trim(); }).filter(Boolean).join(',');
}

function buildShareLink(node) {
	if (!node) return '';
	const proto = String(node.protocol || '').toLowerCase();
	const addr = String(node.address || '').trim();
	const port = normalizePort(node.port);
	const remark = String(node.remarks || (addr && port ? (addr + ':' + port) : '')).trim();
	if (!addr || !port) return '';

	const enc = encodeURIComponent;
	const hostUrl = formatHostForUrl(addr);

	if (proto === 'vmess') {
		const rawNet = String(node.transport || 'raw').toLowerCase();
		const net = rawNet === 'raw' ? 'tcp' : rawNet;
		const obj = {
			v: '2',
			ps: remark,
			add: addr,
			port: String(port),
			id: String(node.uuid || '').trim(),
			aid: '0',
			scy: String(node.security || 'auto').toLowerCase(),
			net: net,
			type: 'none',
			host: '',
			path: '',
			tls: node.tls === '1' ? 'tls' : '',
			sni: '',
			alpn: '',
			fp: ''
		};
		if (!obj.id) return '';
		if (obj.tls === 'tls') {
			if (node.tls_serverName) obj.sni = String(node.tls_serverName);
			if (node.alpn) obj.alpn = String(node.alpn);
			if (node.utls === '1' && node.fingerprint) obj.fp = String(node.fingerprint);
			if (node.tls_allowInsecure === '1') obj.allowInsecure = '1';
		}
		if (rawNet === 'ws') {
			if (node.ws_path) obj.path = String(node.ws_path);
			if (node.ws_host) obj.host = String(node.ws_host);
		} else if (rawNet === 'grpc') {
			if (node.grpc_serviceName) obj.path = String(node.grpc_serviceName);
			if (node.grpc_mode === 'multi') obj.type = 'multi';
		} else if (rawNet === 'httpupgrade') {
			if (node.httpupgrade_path) obj.path = String(node.httpupgrade_path);
			if (node.httpupgrade_host) obj.host = String(node.httpupgrade_host);
		} else if (rawNet === 'xhttp') {
			if (node.xhttp_path) obj.path = String(node.xhttp_path);
			if (node.xhttp_host) obj.host = String(node.xhttp_host);
			if (node.xhttp_mode) obj.type = String(node.xhttp_mode);
		} else if (rawNet === 'raw' && node.tcp_guise === 'http') {
			obj.type = 'http';
			if (node.tcp_guise_http_host) obj.host = linesToCsv(node.tcp_guise_http_host);
			if (node.tcp_guise_http_path) obj.path = linesToCsv(node.tcp_guise_http_path);
		}
		const b64 = encodeB64Utf8(JSON.stringify(obj));
		return b64 ? ('vmess://' + b64) : '';
	}

	if (proto === 'shadowsocks') {
		const method = String(node.ss_method || '').trim();
		const password = String(node.password || '');
		if (!method) return '';
		const cred = encodeB64Utf8(method + ':' + password).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
		return 'ss://' + cred + '@' + hostUrl + ':' + port + (remark ? ('#' + enc(remark)) : '');
	}

	if (proto === 'vless' || proto === 'trojan') {
		const user = proto === 'vless' ? String(node.uuid || '').trim() : String(node.password || '');
		if (!user) return '';
		const q = new URLSearchParams();
		const rawTrans = String(node.transport || 'raw').toLowerCase();
		const typeParam = rawTrans === 'raw' ? 'tcp' : rawTrans;
		q.set('type', typeParam);
		let sec = 'none';
		if (node.reality === '1') sec = 'reality';
		else if (node.tls === '1') sec = 'tls';
		q.set('security', sec);
		if (proto === 'vless') {
			q.set('encryption', String(node.encryption || 'none'));
			if (node.flow) q.set('flow', String(node.flow));
		}
		if (sec === 'tls' || sec === 'reality') {
			if (node.tls_serverName) q.set('sni', String(node.tls_serverName));
			if (node.alpn) q.set('alpn', String(node.alpn));
			if (node.utls === '1' && node.fingerprint) q.set('fp', String(node.fingerprint));
			if (sec === 'tls' && node.tls_allowInsecure === '1') q.set('allowInsecure', '1');
		}
		if (sec === 'reality') {
			if (node.reality_publicKey) q.set('pbk', String(node.reality_publicKey));
			if (node.reality_shortId) q.set('sid', String(node.reality_shortId));
			if (node.reality_spiderX) q.set('spx', String(node.reality_spiderX));
			if (node.use_mldsa65Verify === '1' && node.reality_mldsa65Verify) q.set('pqv', String(node.reality_mldsa65Verify));
		}
		if (rawTrans === 'ws') {
			if (node.ws_path) q.set('path', String(node.ws_path));
			if (node.ws_host) q.set('host', String(node.ws_host));
		} else if (rawTrans === 'grpc') {
			if (node.grpc_serviceName) q.set('serviceName', String(node.grpc_serviceName));
			if (node.grpc_mode === 'multi') q.set('mode', 'multi');
			if (node.grpc_authority) q.set('authority', String(node.grpc_authority));
		} else if (rawTrans === 'httpupgrade') {
			if (node.httpupgrade_path) q.set('path', String(node.httpupgrade_path));
			if (node.httpupgrade_host) q.set('host', String(node.httpupgrade_host));
		} else if (rawTrans === 'xhttp') {
			if (node.xhttp_path) q.set('path', String(node.xhttp_path));
			if (node.xhttp_host) q.set('host', String(node.xhttp_host));
			if (node.xhttp_mode) q.set('mode', String(node.xhttp_mode));
			if (node.xhttp_extra) q.set('extra', String(node.xhttp_extra));
		} else if (rawTrans === 'raw' && node.tcp_guise === 'http') {
			q.set('headerType', 'http');
			if (node.tcp_guise_http_host) q.set('host', linesToCsv(node.tcp_guise_http_host));
			if (node.tcp_guise_http_path) q.set('path', linesToCsv(node.tcp_guise_http_path));
		}
		return proto + '://' + enc(user) + '@' + hostUrl + ':' + port + '?' + q.toString() + (remark ? ('#' + enc(remark)) : '');
	}

	if (proto === 'hysteria2') {
		const auth = String(node.hysteria2_auth_password || '');
		const ci = auth.indexOf(':');
		const userPart = ci >= 0 ? (enc(auth.slice(0, ci)) + ':' + enc(auth.slice(ci + 1))) : enc(auth);
		const q = new URLSearchParams();
		if (node.tls_serverName) q.set('sni', String(node.tls_serverName));
		if (node.tls_allowInsecure === '1') q.set('insecure', '1');
		if (node.tls_pinSHA256) q.set('pinSHA256', String(node.tls_pinSHA256));
		if (node.hysteria2_obfs_type === 'salamander') {
			q.set('obfs', 'salamander');
			if (node.hysteria2_obfs_password) q.set('obfs-password', String(node.hysteria2_obfs_password));
		}
		if (node.hysteria2_up_mbps) q.set('upmbps', String(node.hysteria2_up_mbps));
		if (node.hysteria2_down_mbps) q.set('downmbps', String(node.hysteria2_down_mbps));
		if (node.hysteria2_hop) q.set('mport', String(node.hysteria2_hop));
		const qs = q.toString();
		return 'hysteria2://' + (userPart ? (userPart + '@') : '') + hostUrl + ':' + port + (qs ? ('?' + qs) : '') + (remark ? ('#' + enc(remark)) : '');
	}

	if (proto === 'socks' || proto === 'http') {
		const scheme = (proto === 'http' && node.tls === '1') ? 'https' : proto;
		const user = String(node.username || '');
		const pass = String(node.password || '');
		const authPart = user ? (enc(user) + (pass ? (':' + enc(pass)) : '') + '@') : '';
		const q = new URLSearchParams();
		if (scheme === 'https' && node.tls_serverName) q.set('sni', String(node.tls_serverName));
		const qs = q.toString();
		return scheme + '://' + authPart + hostUrl + ':' + port + (qs ? ('?' + qs) : '') + (remark ? ('#' + enc(remark)) : '');
	}

	if (proto === 'wireguard') {
		const sk = String(node.wireguard_secret_key || '');
		const q = new URLSearchParams();
		if (node.wireguard_public_key) q.set('publickey', String(node.wireguard_public_key));
		if (node.wireguard_local_address) q.set('address', String(node.wireguard_local_address));
		if (node.wireguard_preSharedKey) q.set('psk', String(node.wireguard_preSharedKey));
		if (node.wireguard_reserved) q.set('reserved', String(node.wireguard_reserved));
		if (node.wireguard_mtu) q.set('mtu', String(node.wireguard_mtu));
		if (node.wireguard_keepAlive) q.set('keepalive', String(node.wireguard_keepAlive));
		const qs = q.toString();
		return 'wireguard://' + (sk ? (enc(sk) + '@') : '') + hostUrl + ':' + port + (qs ? ('?' + qs) : '') + (remark ? ('#' + enc(remark)) : '');
	}

	return '';
}

// ------------------------------------------------------------------
// 离线纯 JS 二维码生成器（ISO/IEC 18004, Byte Mode, EC Level L, V1-V20）
// ------------------------------------------------------------------
const QR_EC_L_SPECS = [
	null,
	[7,  1, 19, 0, 0],   // V1
	[10, 1, 34, 0, 0],   // V2
	[15, 1, 55, 0, 0],   // V3
	[20, 1, 80, 0, 0],   // V4
	[26, 1, 108, 0, 0],  // V5
	[18, 2, 68, 0, 0],   // V6
	[20, 2, 78, 0, 0],   // V7
	[24, 2, 97, 0, 0],   // V8
	[30, 2, 116, 0, 0],  // V9
	[18, 2, 68, 2, 69],  // V10
	[20, 4, 81, 0, 0],   // V11
	[24, 2, 92, 2, 93],  // V12
	[26, 4, 107, 0, 0],  // V13
	[30, 3, 115, 1, 116],// V14
	[22, 5, 87, 1, 88],  // V15
	[24, 5, 98, 1, 99],  // V16
	[28, 1, 107, 5, 108],// V17
	[30, 5, 120, 1, 121],// V18
	[28, 3, 113, 4, 114],// V19
	[28, 3, 107, 5, 108] // V20
];

const QR_ALIGN_POS = [
	null,
	[],
	[6, 18],
	[6, 22],
	[6, 26],
	[6, 30],
	[6, 34],
	[6, 22, 38],
	[6, 24, 42],
	[6, 26, 46],
	[6, 28, 50],
	[6, 30, 54],
	[6, 32, 58],
	[6, 34, 62],
	[6, 26, 46, 66],
	[6, 26, 48, 70],
	[6, 26, 50, 74],
	[6, 30, 54, 78],
	[6, 30, 56, 82],
	[6, 30, 58, 86],
	[6, 34, 62, 90]
];

function qrGfMul(x, y) {
	let z = 0;
	for (let i = 7; i >= 0; i--) {
		z = (z << 1) ^ ((z >>> 7) * 0x11D);
		z ^= ((y >>> i) & 1) * x;
	}
	return z;
}

function qrRsDivisor(degree) {
	const result = new Uint8Array(degree);
	result[degree - 1] = 1;
	let root = 1;
	for (let i = 0; i < degree; i++) {
		for (let j = 0; j < degree; j++) {
			result[j] = qrGfMul(result[j], root);
			if (j + 1 < degree) result[j] ^= result[j + 1];
		}
		root = qrGfMul(root, 0x02);
	}
	return result;
}

function qrRsRemainder(data, divisor) {
	const result = new Uint8Array(divisor.length);
	for (let i = 0; i < data.length; i++) {
		const factor = data[i] ^ result[0];
		result.copyWithin(0, 1);
		result[result.length - 1] = 0;
		for (let j = 0; j < divisor.length; j++) {
			result[j] ^= qrGfMul(divisor[j], factor);
		}
	}
	return result;
}

function qrGenerateMatrix(text) {
	const payload = new TextEncoder().encode(String(text || ''));
	let ver = 0;
	let dataCapBytes = 0;
	for (let v = 1; v <= 20; v++) {
		const sp = QR_EC_L_SPECS[v];
		const totalData = sp[1] * sp[2] + sp[3] * sp[4];
		const countBits = v <= 9 ? 8 : 16;
		const headerBits = 4 + countBits;
		const maxBytes = Math.floor((totalData * 8 - headerBits) / 8);
		if (payload.length <= maxBytes) {
			ver = v;
			dataCapBytes = totalData;
			break;
		}
	}
	if (!ver) return null;

	const sp = QR_EC_L_SPECS[ver];
	const ecLen = sp[0];
	const g1Blocks = sp[1], g1Data = sp[2];
	const g2Blocks = sp[3], g2Data = sp[4];

	// Bit buffer: Byte mode (0100) + char count + bytes + terminator + padding
	const bits = [];
	const pushBits = function(val, len) {
		for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
	};
	pushBits(0x4, 4);
	pushBits(payload.length, ver <= 9 ? 8 : 16);
	for (let i = 0; i < payload.length; i++) pushBits(payload[i], 8);
	const totalDataBits = dataCapBytes * 8;
	pushBits(0, Math.min(4, totalDataBits - bits.length));
	pushBits(0, (8 - (bits.length % 8)) % 8);
	for (let padByte = 0xEC; bits.length < totalDataBits; padByte ^= (0xEC ^ 0x11)) {
		pushBits(padByte, 8);
	}

	const dataBytes = new Uint8Array(dataCapBytes);
	for (let i = 0; i < dataCapBytes; i++) {
		let b = 0;
		for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j];
		dataBytes[i] = b;
	}

	// Split into blocks & compute RS ECC
	const rsDiv = qrRsDivisor(ecLen);
	const blocks = [];
	const eccs = [];
	let offset = 0;
	for (let i = 0; i < g1Blocks; i++) {
		const blk = dataBytes.slice(offset, offset + g1Data);
		blocks.push(blk);
		eccs.push(qrRsRemainder(blk, rsDiv));
		offset += g1Data;
	}
	for (let i = 0; i < g2Blocks; i++) {
		const blk = dataBytes.slice(offset, offset + g2Data);
		blocks.push(blk);
		eccs.push(qrRsRemainder(blk, rsDiv));
		offset += g2Data;
	}

	// Interleave data & ECC
	const codewords = [];
	const maxDataLen = g2Blocks > 0 ? g2Data : g1Data;
	for (let i = 0; i < maxDataLen; i++) {
		for (let b = 0; b < blocks.length; b++) {
			if (i < blocks[b].length) codewords.push(blocks[b][i]);
		}
	}
	for (let i = 0; i < ecLen; i++) {
		for (let b = 0; b < eccs.length; b++) codewords.push(eccs[b][i]);
	}

	const size = ver * 4 + 17;
	const modules = Array.from({ length: size }, function() { return new Uint8Array(size); });
	const isFunc = Array.from({ length: size }, function() { return new Uint8Array(size); });

	const setFunc = function(x, y, dark) {
		if (x >= 0 && x < size && y >= 0 && y < size) {
			modules[y][x] = dark ? 1 : 0;
			isFunc[y][x] = 1;
		}
	};

	// Timing patterns
	for (let i = 0; i < size; i++) {
		setFunc(6, i, i % 2 === 0);
		setFunc(i, 6, i % 2 === 0);
	}

	// Finder patterns + separators
	const drawFinder = function(cx, cy) {
		for (let dy = -4; dy <= 4; dy++) {
			for (let dx = -4; dx <= 4; dx++) {
				const dist = Math.max(Math.abs(dx), Math.abs(dy));
				const x = cx + dx, y = cy + dy;
				if (x >= 0 && x < size && y >= 0 && y < size) {
					setFunc(x, y, dist !== 2 && dist !== 4);
				}
			}
		}
	};
	drawFinder(3, 3);
	drawFinder(size - 4, 3);
	drawFinder(3, size - 4);

	// Alignment patterns
	const ap = QR_ALIGN_POS[ver];
	for (let i = 0; i < ap.length; i++) {
		for (let j = 0; j < ap.length; j++) {
			if ((i === 0 && j === 0) || (i === 0 && j === ap.length - 1) || (i === ap.length - 1 && j === 0)) continue;
			const cx = ap[i], cy = ap[j];
			for (let dy = -2; dy <= 2; dy++) {
				for (let dx = -2; dx <= 2; dx++) {
					setFunc(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
				}
			}
		}
	}

	// Reserve format info & dark module
	for (let i = 0; i <= 5; i++) setFunc(8, i, false);
	setFunc(8, 7, false);
	setFunc(8, 8, false);
	setFunc(7, 8, false);
	for (let i = 9; i < 15; i++) setFunc(14 - i, 8, false);
	for (let i = 0; i < 8; i++) setFunc(size - 1 - i, 8, false);
	for (let i = 8; i < 15; i++) setFunc(8, size - 15 + i, false);
	setFunc(8, size - 8, true);

	// Version info (V >= 7)
	if (ver >= 7) {
		let rem = ver;
		for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1F25);
		const vbits = (ver << 12) | rem;
		for (let i = 0; i < 18; i++) {
			const bit = ((vbits >>> i) & 1) === 1;
			const a = size - 11 + (i % 3);
			const b = Math.floor(i / 3);
			setFunc(a, b, bit);
			setFunc(b, a, bit);
		}
	}

	// Place data codewords in zig-zag order
	let bitIdx = 0;
	const totalBits = codewords.length * 8;
	for (let right = size - 1; right >= 1; right -= 2) {
		if (right === 6) right = 5;
		for (let vert = 0; vert < size; vert++) {
			for (let j = 0; j < 2; j++) {
				const x = right - j;
				const upward = ((right + 1) & 2) === 0;
				const y = upward ? (size - 1 - vert) : vert;
				if (!isFunc[y][x] && bitIdx < totalBits) {
					modules[y][x] = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
					bitIdx++;
				}
			}
		}
	}

	const applyMask = function(grid, mask) {
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) {
				if (isFunc[y][x]) continue;
				let inv = false;
				switch (mask) {
					case 0: inv = ((x + y) % 2) === 0; break;
					case 1: inv = (y % 2) === 0; break;
					case 2: inv = (x % 3) === 0; break;
					case 3: inv = ((x + y) % 3) === 0; break;
					case 4: inv = ((Math.floor(x / 3) + Math.floor(y / 2)) % 2) === 0; break;
					case 5: inv = ((x * y) % 2 + (x * y) % 3) === 0; break;
					case 6: inv = (((x * y) % 2 + (x * y) % 3) % 2) === 0; break;
					case 7: inv = (((x + y) % 2 + (x * y) % 3) % 2) === 0; break;
				}
				if (inv) grid[y][x] ^= 1;
			}
		}
	};

	const drawFormat = function(grid, mask) {
		const data = (1 << 3) | mask; // EC Level L = 01
		let rem = data;
		for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
		const bits15 = ((data << 10) | rem) ^ 0x5412;
		const getBit = function(i) { return (bits15 >>> i) & 1; };
		for (let i = 0; i <= 5; i++) grid[i][8] = getBit(i);
		grid[7][8] = getBit(6);
		grid[8][8] = getBit(7);
		grid[8][7] = getBit(8);
		for (let i = 9; i < 15; i++) grid[8][14 - i] = getBit(i);
		for (let i = 0; i < 8; i++) grid[8][size - 1 - i] = getBit(i);
		for (let i = 8; i < 15; i++) grid[size - 15 + i][8] = getBit(i);
		grid[size - 8][8] = 1;
	};

	const calcPenalty = function(grid) {
		let score = 0;
		for (let y = 0; y < size; y++) {
			let run = 1;
			for (let x = 1; x < size; x++) {
				if (grid[y][x] === grid[y][x - 1]) {
					run++;
					if (run === 5) score += 3;
					else if (run > 5) score += 1;
				} else run = 1;
			}
		}
		for (let x = 0; x < size; x++) {
			let run = 1;
			for (let y = 1; y < size; y++) {
				if (grid[y][x] === grid[y - 1][x]) {
					run++;
					if (run === 5) score += 3;
					else if (run > 5) score += 1;
				} else run = 1;
			}
		}
		for (let y = 0; y < size - 1; y++) {
			for (let x = 0; x < size - 1; x++) {
				const c = grid[y][x];
				if (c === grid[y][x + 1] && c === grid[y + 1][x] && c === grid[y + 1][x + 1]) score += 3;
			}
		}
		const addN3 = function(line) {
			for (let i = 0; i <= size - 11; i++) {
				if (line[i] === 1 && line[i+1] === 0 && line[i+2] === 1 && line[i+3] === 1 && line[i+4] === 1 && line[i+5] === 0 && line[i+6] === 1 &&
					line[i+7] === 0 && line[i+8] === 0 && line[i+9] === 0 && line[i+10] === 0) score += 40;
				if (line[i] === 0 && line[i+1] === 0 && line[i+2] === 0 && line[i+3] === 0 &&
					line[i+4] === 1 && line[i+5] === 0 && line[i+6] === 1 && line[i+7] === 1 && line[i+8] === 1 && line[i+9] === 0 && line[i+10] === 1) score += 40;
			}
		};
		const colBuf = new Uint8Array(size);
		for (let y = 0; y < size; y++) addN3(grid[y]);
		for (let x = 0; x < size; x++) {
			for (let y = 0; y < size; y++) colBuf[y] = grid[y][x];
			addN3(colBuf);
		}
		let dark = 0;
		for (let y = 0; y < size; y++) {
			for (let x = 0; x < size; x++) dark += grid[y][x];
		}
		const total = size * size;
		const k = Math.floor(Math.abs(dark * 20 - total * 10) / total);
		score += k * 10;
		return score;
	};

	let bestMask = 0;
	let bestScore = Infinity;
	let bestGrid = null;
	for (let m = 0; m < 8; m++) {
		const g = modules.map(function(row) { return new Uint8Array(row); });
		applyMask(g, m);
		drawFormat(g, m);
		const sc = calcPenalty(g);
		if (sc < bestScore) {
			bestScore = sc;
			bestMask = m;
			bestGrid = g;
		}
	}
	return { version: ver, size: size, mask: bestMask, grid: bestGrid };
}

function generateQrSvg(text, pxSize) {
	const qr = qrGenerateMatrix(text);
	if (!qr) return null;
	const border = 4;
	const dim = qr.size + border * 2;
	const sizeAttr = pxSize || 240;
	const parts = [];
	for (let y = 0; y < qr.size; y++) {
		for (let x = 0; x < qr.size; x++) {
			if (qr.grid[y][x]) {
				parts.push('M' + (x + border) + ',' + (y + border) + 'h1v1h-1z');
			}
		}
	}
	return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + dim + ' ' + dim + '" width="' + sizeAttr + '" height="' + sizeAttr + '" shape-rendering="crispEdges">'
		+ '<rect width="100%" height="100%" fill="#ffffff"/>'
		+ '<path d="' + parts.join('') + '" fill="#000000"/>'
		+ '</svg>';
}

function copyTextToClipboard(text) {
	if (navigator.clipboard && navigator.clipboard.writeText) {
		return navigator.clipboard.writeText(text).catch(function() {
			return fallbackCopyText(text);
		});
	}
	return fallbackCopyText(text);
}

function fallbackCopyText(text) {
	return new Promise(function(resolve, reject) {
		try {
			const ta = document.createElement('textarea');
			ta.value = text;
			ta.style.position = 'fixed';
			ta.style.left = '-9999px';
			document.body.appendChild(ta);
			ta.select();
			ta.setSelectionRange(0, text.length);
			const ok = document.execCommand('copy');
			document.body.removeChild(ta);
			if (ok) resolve();
			else reject(new Error('复制失败'));
		} catch (e) {
			reject(e);
		}
	});
}

function showExportModal(section_id) {
	const node = uci.get('networkdiversion', section_id) || {};
	const link = buildShareLink(node);
	const remark = String(node.remarks || section_id);
	const proto = String(node.protocol || '').toUpperCase();

	if (!link) {
		ui.showModal('导出节点 / 二维码', [
			E('p', {}, '当前节点（' + remark + (proto ? (' · ' + proto) : '') + '）暂不支持导出分享链接，或缺少服务器地址 / 端口 / 认证信息。'),
			E('div', { 'class': 'right' }, [
				E('button', { 'class': 'btn cbi-button', 'click': ui.hideModal }, '关闭')
			])
		]);
		return;
	}

	const svgStr = generateQrSvg(link, 240);
	const qrWrap = E('div', {
		'style': 'display:flex;justify-content:center;align-items:center;margin:10px 0 14px 0;'
	});
	if (svgStr) {
		const card = E('div', {
			'style': 'background:#ffffff;padding:10px;border-radius:8px;border:1px solid #e0e0e0;display:inline-flex;'
		});
		card.innerHTML = svgStr;
		qrWrap.appendChild(card);
	} else {
		qrWrap.appendChild(E('p', { 'style': 'color:#b45309;font-size:0.88rem;margin:0;' }, '链接长度超过二维码容量（>858 字节），请直接复制下方链接。'));
	}

	const textarea = E('textarea', {
		'class': 'cbi-input-textarea',
		'rows': 4,
		'readonly': 'readonly',
		'style': 'width:100%;font-family:monospace;font-size:0.82rem;word-break:break-all;',
		'click': function() { this.select(); }
	}, link);

	const btns = [
		E('button', {
			'class': 'btn cbi-button cbi-button-apply',
			'click': function() {
				copyTextToClipboard(link).then(function() {
					ui.addNotification(null, E('p', '节点分享链接已复制到剪贴板。'), 'info');
				}).catch(function() {
					textarea.select();
					ui.addNotification(null, E('p', '自动复制失败，请手动 Ctrl+C 复制已选中的链接。'), 'warning');
				});
			}
		}, '复制链接')
	];
	if (svgStr) {
		btns.push(E('button', {
			'class': 'btn cbi-button cbi-button-action',
			'click': function() {
				try {
					const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
					const url = URL.createObjectURL(blob);
					const a = document.createElement('a');
					const safeName = remark.replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5]/g, '_').slice(0, 40) || section_id;
					a.href = url;
					a.download = safeName + '.svg';
					document.body.appendChild(a);
					a.click();
					document.body.removeChild(a);
					setTimeout(function() { URL.revokeObjectURL(url); }, 1000);
				} catch (e) {
					ui.addNotification(null, E('p', '下载二维码失败：' + (e && e.message ? e.message : String(e))), 'error');
				}
			}
		}, '下载二维码'));
	}
	btns.push(E('button', {
		'class': 'btn cbi-button',
		'click': ui.hideModal
	}, '关闭'));

	ui.showModal('导出节点 / 二维码', [
		E('p', { 'style': 'margin:0 0 6px 0;font-weight:600;' }, remark + (proto ? (' · ' + proto) : '')),
		qrWrap,
		textarea,
		E('div', { 'class': 'right', 'style': 'margin-top:12px;display:flex;gap:8px;justify-content:flex-end;flex-wrap:wrap;' }, btns)
	]);
}

function parseShareLink(rawLine) {
	const line = String(rawLine || '').trim();
	if (!line || line.charAt(0) === '#') return null;

	if (line.indexOf('vmess://') === 0) {
		const decoded = decodeB64Utf8(line.slice(8));
		if (!decoded) return null;
		let obj;
		try { obj = JSON.parse(decoded); } catch (e) { return null; }
		if (!obj || !obj.add || !obj.port || !obj.id) return null;
		const port = normalizePort(obj.port);
		if (!port) return null;
		const net = String(obj.net || 'tcp').toLowerCase();
		const transport = net === 'tcp' ? 'raw' : (net === 'splithttp' ? 'xhttp' : net);
		const isTls = String(obj.tls || '').toLowerCase() === 'tls';
		const allowedScy = { 'auto': 1, 'aes-128-gcm': 1, 'chacha20-poly1305': 1, 'none': 1, 'zero': 1 };
		const rawScy = String(obj.scy || 'auto').toLowerCase();
		const security = allowedScy[rawScy] ? rawScy : 'auto';
		const node = {
			type: 'Xray',
			protocol: 'vmess',
			remarks: String(obj.ps || (obj.add + ':' + port)),
			address: String(obj.add).trim(),
			port: port,
			uuid: String(obj.id).trim(),
			security: security,
			transport: transport
		};
		if (isTls) {
			node.tls = '1';
			if (obj.sni || obj.host) node.tls_serverName = String(obj.sni || obj.host);
			if (obj.alpn) node.alpn = String(obj.alpn);
			if (obj.fp) { node.utls = '1'; node.fingerprint = String(obj.fp); }
			if (obj.allowInsecure === '1' || obj.insecure === '1' || obj.allowInsecure === 1 || obj.insecure === 1 || obj.allowInsecure === true || obj.insecure === true) {
				node.tls_allowInsecure = '1';
			}
		}
		if (transport === 'ws') {
			if (obj.path) node.ws_path = String(obj.path);
			if (obj.host) node.ws_host = String(obj.host);
		} else if (transport === 'grpc') {
			if (obj.path) node.grpc_serviceName = String(obj.path);
			if (obj.type === 'multi') node.grpc_mode = 'multi';
		} else if (transport === 'httpupgrade') {
			if (obj.path) node.httpupgrade_path = String(obj.path);
			if (obj.host) node.httpupgrade_host = String(obj.host);
		} else if (transport === 'xhttp') {
			if (obj.path) node.xhttp_path = String(obj.path);
			if (obj.host) node.xhttp_host = String(obj.host);
			if (obj.type) node.xhttp_mode = String(obj.type);
		} else if (transport === 'raw' && obj.type === 'http') {
			node.tcp_guise = 'http';
			if (obj.host) node.tcp_guise_http_host = splitListToLines(obj.host);
			if (obj.path) node.tcp_guise_http_path = splitListToLines(obj.path);
		}
		return node;
	}

	if (line.indexOf('ss://') === 0) {
		let rest = line.slice(5);
		let remark = '';
		const hashIdx = rest.indexOf('#');
		if (hashIdx >= 0) {
			remark = safeDecodeURIComponent(rest.slice(hashIdx + 1));
			rest = rest.slice(0, hashIdx);
		}
		const qIdx = rest.indexOf('?');
		if (qIdx >= 0) {
			rest = rest.slice(0, qIdx);
		}
		let method = '', password = '', host = '', port = '';
		const atIdx = rest.lastIndexOf('@');
		if (atIdx >= 0) {
			const userPart = rest.slice(0, atIdx);
			const hostPart = rest.slice(atIdx + 1);
			const isPlainUserInfo = userPart.indexOf(':') >= 0;
			const cred = isPlainUserInfo ? userPart : decodeB64Utf8(userPart);
			const ci = cred.indexOf(':');
			if (ci < 0) return null;
			method = cred.slice(0, ci);
			password = cred.slice(ci + 1);
			if (isPlainUserInfo) password = safeDecodeURIComponent(password);
			let u;
			try { u = new URL('http://' + hostPart); } catch (e) { return null; }
			host = u.hostname.replace(/^\[|\]$/g, '');
			port = normalizePort(u.port);
		} else {
			const dec = decodeB64Utf8(rest);
			const dai = dec.lastIndexOf('@');
			if (dai < 0) return null;
			const cred = dec.slice(0, dai);
			const hostPart = dec.slice(dai + 1);
			const ci = cred.indexOf(':');
			if (ci < 0) return null;
			method = cred.slice(0, ci);
			password = cred.slice(ci + 1);
			let u;
			try { u = new URL('http://' + hostPart); } catch (e) { return null; }
			host = u.hostname.replace(/^\[|\]$/g, '');
			port = normalizePort(u.port);
		}
		if (!host || !port || !method) return null;
		return {
			type: 'Xray',
			protocol: 'shadowsocks',
			remarks: remark || (host + ':' + port),
			address: host,
			port: port,
			ss_method: method,
			password: password
		};
	}

	let u;
	try { u = new URL(line); } catch (e) { return null; }
	const scheme = u.protocol.replace(/:$/, '').toLowerCase();
	const host = u.hostname.replace(/^\[|\]$/g, '');
	if (!host) return null;
	const q = u.searchParams;
	const remark = (u.hash && u.hash.length > 1) ? safeDecodeURIComponent(u.hash.slice(1)) : '';

	if (scheme === 'vless' || scheme === 'trojan') {
		const rawType = (q.get('type') || 'raw').toLowerCase();
		const transport = rawType === 'tcp' ? 'raw' : (rawType === 'splithttp' ? 'xhttp' : rawType);
		const sec = (q.get('security') || (scheme === 'trojan' ? 'tls' : 'none')).toLowerCase();
		const port = normalizePort(u.port || ((sec === 'tls' || sec === 'reality') ? '443' : ''));
		if (!port) return null;
		const node = {
			type: 'Xray',
			protocol: scheme,
			remarks: remark || (host + ':' + port),
			address: host,
			port: port,
			transport: transport
		};
		if (sec === 'tls') node.tls = '1';
		else if (sec === 'reality') { node.tls = '1'; node.reality = '1'; }
		if (scheme === 'vless') {
			node.uuid = safeDecodeURIComponent(u.username || '');
			node.encryption = q.get('encryption') || 'none';
			if (q.get('flow')) node.flow = q.get('flow');
		} else {
			node.password = safeDecodeURIComponent(u.username || '');
		}
		if (sec === 'tls' || sec === 'reality') {
			if (q.get('sni')) node.tls_serverName = q.get('sni');
			if (q.get('alpn')) node.alpn = q.get('alpn');
			if (q.get('fp')) { node.utls = '1'; node.fingerprint = q.get('fp'); }
			if (sec === 'tls' && (q.get('allowInsecure') === '1' || q.get('insecure') === '1')) node.tls_allowInsecure = '1';
		}
		if (sec === 'reality') {
			if (q.get('pbk')) node.reality_publicKey = q.get('pbk');
			if (q.get('sid')) node.reality_shortId = q.get('sid');
			if (q.get('spx')) node.reality_spiderX = q.get('spx');
			const mldsa = q.get('mldsa65Verify') || q.get('pqv');
			if (mldsa) {
				node.use_mldsa65Verify = '1';
				node.reality_mldsa65Verify = mldsa;
			}
		}
		if (transport === 'ws') {
			if (q.get('path')) node.ws_path = q.get('path');
			if (q.get('host')) node.ws_host = q.get('host');
		} else if (transport === 'grpc') {
			if (q.get('serviceName')) node.grpc_serviceName = q.get('serviceName');
			if (q.get('mode') === 'multi') node.grpc_mode = 'multi';
			if (q.get('authority')) node.grpc_authority = q.get('authority');
		} else if (transport === 'httpupgrade') {
			if (q.get('path')) node.httpupgrade_path = q.get('path');
			if (q.get('host')) node.httpupgrade_host = q.get('host');
		} else if (transport === 'xhttp') {
			if (q.get('path')) node.xhttp_path = q.get('path');
			if (q.get('host')) node.xhttp_host = q.get('host');
			if (q.get('mode')) node.xhttp_mode = q.get('mode');
			if (q.get('extra')) node.xhttp_extra = q.get('extra');
		} else if (transport === 'raw' && q.get('headerType') === 'http') {
			node.tcp_guise = 'http';
			if (q.get('host')) node.tcp_guise_http_host = splitListToLines(q.get('host'));
			if (q.get('path')) node.tcp_guise_http_path = splitListToLines(q.get('path'));
		}
		return node;
	}

	if (scheme === 'hysteria2' || scheme === 'hy2') {
		const port = normalizePort(u.port || '443');
		if (!port) return null;
		const authUser = safeDecodeURIComponent(u.username || '');
		const authPass = safeDecodeURIComponent(u.password || '');
		const auth = authPass ? (authUser + ':' + authPass) : authUser;
		const node = {
			type: 'Xray',
			protocol: 'hysteria2',
			remarks: remark || (host + ':' + port),
			address: host,
			port: port,
			hysteria2_auth_password: auth,
			tls: '1'
		};
		if (q.get('sni')) node.tls_serverName = q.get('sni');
		if (q.get('insecure') === '1' || q.get('allowInsecure') === '1') node.tls_allowInsecure = '1';
		const pin = q.get('pinSHA256');
		if (pin && pin.trim()) node.tls_pinSHA256 = pin.trim();
		const obfs = (q.get('obfs') || '').trim().toLowerCase();
		if (obfs === 'salamander') {
			node.hysteria2_obfs_type = obfs;
			if (q.get('obfs-password')) node.hysteria2_obfs_password = q.get('obfs-password');
		}
		const up = parseMbps(q.get('upmbps') || q.get('up'));
		const down = parseMbps(q.get('downmbps') || q.get('down'));
		if (up) node.hysteria2_up_mbps = up;
		if (down) node.hysteria2_down_mbps = down;
		if (q.get('mport')) node.hysteria2_hop = q.get('mport');
		return node;
	}

	if (scheme === 'socks' || scheme === 'socks5' || scheme === 'http' || scheme === 'https') {
		const port = normalizePort(u.port || (scheme === 'https' ? '443' : ''));
		if (!port) return null;
		const isHttp = (scheme === 'http' || scheme === 'https');
		const node = {
			type: 'Xray',
			protocol: isHttp ? 'http' : 'socks',
			remarks: remark || (host + ':' + port),
			address: host,
			port: port
		};
		if (u.username) node.username = safeDecodeURIComponent(u.username);
		if (u.password) node.password = safeDecodeURIComponent(u.password);
		if (scheme === 'https') node.tls = '1';
		if (q.get('sni') && scheme === 'https') node.tls_serverName = q.get('sni');
		return node;
	}

	if (scheme === 'wireguard' || scheme === 'wg') {
		const port = normalizePort(u.port || '51820');
		if (!port) return null;
		const node = {
			type: 'Xray',
			protocol: 'wireguard',
			remarks: remark || (host + ':' + port),
			address: host,
			port: port
		};
		if (u.username) node.wireguard_secret_key = safeDecodeURIComponent(u.username);
		const pub = q.get('publickey') || q.get('publicKey');
		if (pub) node.wireguard_public_key = pub;
		if (q.get('address')) node.wireguard_local_address = q.get('address');
		const psk = q.get('psk') || q.get('preSharedKey');
		if (psk) node.wireguard_preSharedKey = psk;
		if (q.get('reserved')) node.wireguard_reserved = q.get('reserved');
		if (q.get('mtu')) node.wireguard_mtu = q.get('mtu');
		const ka = q.get('keepalive') || q.get('keepAlive');
		if (ka) node.wireguard_keepAlive = ka;
		return node;
	}

	return null;
}

function showImportModal() {
	const ta = E('textarea', {
		'rows': 8,
		'style': 'width: 100%; font-family: monospace; font-size: 0.85rem; box-sizing: border-box;',
		'placeholder': '每行粘贴一条分享链接，支持：\nvless://...\nvmess://...\ntrojan://...\nss://...\nhysteria2://... 或 hy2://...\nsocks://... / http://... / https://... / wireguard://...'
	});
	ui.showModal('导入节点', [
		E('p', { 'style': 'margin-bottom: 8px;' }, '粘贴一条或多条节点分享链接（每行一条），导入后会自动去重、保存并刷新节点列表：'),
		ta,
		E('div', { 'class': 'right', 'style': 'margin-top: 12px;' }, [
			E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-neutral',
				'click': ui.hideModal
			}, '取消'),
			' ',
			E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-apply',
				'click': function() {
					const lines = String(ta.value || '').split(/\r?\n/);
					const existing = uci.sections('networkdiversion', 'nodes') || [];
					const seen = new Set();
					existing.forEach(function(n) {
						const k = nodeDedupeKey(n);
						if (k) seen.add(k);
					});
					try {
						const pending = uci.changes();
						if (pending && Object.keys(pending).length > 0) {
							ui.addNotification(null, E('p', '检测到页面存在未保存的修改，请先点击页面底部「保存并应用」或放弃修改后再批量导入节点，以免连带提交其它更改。'), 'warning');
							return;
						}
					} catch (e) {}
					let imported = 0, duplicates = 0, skipped = 0, ssPluginWarnings = 0;
					lines.forEach(function(line) {
						const t = line.trim();
						if (!t || t.charAt(0) === '#') return;
						let obj = null;
						try {
							obj = parseShareLink(t);
						} catch (e) {
							obj = null;
						}
						if (!obj || (!normalizePort(obj.port) && !(obj.protocol === 'hysteria2' && obj.hysteria2_hop))) { skipped++; return; }
						if (t.indexOf('ss://') === 0 && /[?&]plugin=/i.test(t.split('#')[0])) {
							ssPluginWarnings++;
						}
						const key = nodeDedupeKey(obj);
						if (key && seen.has(key)) { duplicates++; return; }
						if (key) seen.add(key);
						const sid = uci.add('networkdiversion', 'nodes');
						Object.keys(obj).forEach(function(k) {
							if (obj[k] !== undefined && obj[k] !== null && obj[k] !== '') {
								uci.set('networkdiversion', sid, k, obj[k]);
							}
						});
						imported++;
					});
					if (imported === 0) {
						let msg = '未导入新节点';
						if (duplicates > 0) msg += '（跳过 ' + duplicates + ' 个重复节点';
						if (skipped > 0) msg += (duplicates > 0 ? '，' : '（') + skipped + ' 行无效内容';
						if (duplicates > 0 || skipped > 0) msg += '）';
						ui.addNotification(null, E('p', msg + '。'), 'warning');
						return;
					}
					ui.hideModal();
					uci.save().then(function() {
						return uci.apply().catch(function(e) {
							const m = (e && e.message) ? String(e.message) : String(e || '');
							if (/^.*\bcode 5\b.*$/i.test(m) && /no data/i.test(m)) {
								console.warn('[NetworkDiversion] uci.apply returned empty response (code 5):', m);
								return;
							}
							throw e;
						});
					}).then(function() {
						let msg = '成功导入 ' + imported + ' 个节点';
						if (duplicates > 0) msg += '，跳过 ' + duplicates + ' 个重复节点';
						if (skipped > 0) msg += '，跳过 ' + skipped + ' 行无效内容';
						if (ssPluginWarnings > 0) msg += '（其中 ' + ssPluginWarnings + ' 条 SS 链接含 plugin 参数，已忽略插件字段）';
						ui.addNotification(null, E('p', msg + '，正在刷新…'), ssPluginWarnings > 0 ? 'warning' : 'info');
						const hasOtherChanges = (function() {
							try {
								const ch = uci.changes();
								return !!(ch && Object.keys(ch).length > 0);
							} catch (e) { return false; }
						})();
						if (!hasOtherChanges) {
							setTimeout(function() { window.location.reload(); }, 900);
						} else {
							ui.addNotification(null, E('p', '检测到页面存在其他未保存更改，已暂停自动刷新；请保存后手动刷新查看新导入节点。'), 'warning');
						}
					}).catch(function(err) {
						ui.addNotification(null, E('p', '导入保存失败：' + (err && err.message ? err.message : String(err))), 'error');
					});
				}
			}, '开始导入')
		])
	]);
}

return view.extend({
	load: function() {
		return uci.load('networkdiversion');
	},

	render: function() {
		const nodes = uci.sections('networkdiversion', 'nodes') || [];
		const m = new form.Map('networkdiversion', '节点管理',
			'管理 Xray-core 普通代理节点与自定义接口；分流模式请前往「分流模式」页面配置。');

		const s = m.section(form.GridSection, 'nodes', '节点');
		s.addremove = true;
		s.anonymous = true;
		s.sortable = true;
		s.modaltitle = '编辑节点';
		s.nodescriptions = true;
		// 分流模式（_shunt）已独立至「分流模式」页面（使用 OpenWrt 25.12 官方 s.filter）
		s.filter = function(section_id) {
			return uci.get('networkdiversion', section_id, 'protocol') !== '_shunt';
		};

		s.tab('basic', '基础与认证');
		s.tab('transport', '传输与 TLS');
		s.tab('special', '自定义接口');
		s.tab('advanced', '高级选项');

		let o;

		// ================================================================
		// 基础与认证
		// ================================================================
		const SINGLE_IMPORT_RESET_KEYS = [
			'address', 'port', 'uuid', 'encryption', 'flow', 'security', 'ss_method',
			'username', 'password', 'hysteria2_auth_password', 'hysteria2_obfs_type',
			'hysteria2_obfs_password', 'hysteria2_up_mbps', 'hysteria2_down_mbps',
			'hysteria2_hop',
			'wireguard_secret_key', 'wireguard_public_key', 'wireguard_preSharedKey',
			'wireguard_local_address', 'wireguard_mtu', 'wireguard_keepAlive', 'wireguard_reserved',
			'transport', 'stream_security', 'tcp_guise', 'tcp_guise_http_host', 'tcp_guise_http_path',
			'ws_host', 'ws_path', 'ws_maxEarlyData', 'ws_earlyDataHeaderName', 'ws_heartbeatPeriod',
			'httpupgrade_host', 'httpupgrade_path',
			'grpc_serviceName', 'grpc_mode', 'grpc_authority',
			'grpc_idle_timeout', 'grpc_health_check_timeout', 'grpc_permit_without_stream', 'grpc_initial_windows_size',
			'xhttp_host', 'xhttp_path', 'xhttp_mode', 'xhttp_extra', 'user_agent',
			'masque_headers', 'masque_mtu', 'masque_path', 'masque_warp',
			'masque_warp_address', 'masque_warp_private_key', 'masque_warp_public_key', 'masque_xmux_connections',
			'tls', 'tls_serverName', 'tls_allowInsecure', 'tls_pinSHA256', 'tls_CertByName', 'alpn', 'utls', 'fingerprint',
			'ech', 'ech_config',
			'reality', 'reality_publicKey', 'reality_shortId', 'reality_spiderX', 'use_mldsa65Verify', 'reality_mldsa65Verify'
		];

		o = s.taboption('basic', form.DummyValue, '_import_single', '导入单个节点');
		o.modalonly = true;
		o.cfgvalue = function() { return ''; };
		o.renderWidget = function(section_id) {
			const selfOpt = this;
			const input = E('input', {
				'type': 'text',
				'class': 'cbi-input-text',
				'style': 'flex: 1 1 auto; min-width: 180px; font-family: monospace; font-size: 0.85rem;',
				'placeholder': '粘贴单条 vless:// vmess:// trojan:// ss:// hy2:// socks:// http:// wireguard:// 链接'
			});
			const btn = E('button', {
				'type': 'button',
				'class': 'cbi-button cbi-button-apply',
				'style': 'flex: 0 0 auto; white-space: nowrap;',
				'click': function(ev) {
					ev.preventDefault();
					const raw = String(input.value || '').trim();
					if (!raw) {
						ui.addNotification(null, E('p', '请先粘贴一条节点分享链接。'), 'warning');
						return;
					}
					const lines = raw.split(/\r?\n/).map(function(l) { return l.trim(); }).filter(function(l) { return l && l.charAt(0) !== '#'; });
					if (lines.length === 0) {
						ui.addNotification(null, E('p', '未检测到有效链接内容。'), 'warning');
						return;
					}
					if (lines.length > 1) {
						ui.addNotification(null, E('p', '检测到多条链接，仅解析第一条；批量导入请使用节点列表顶部的「导入节点」。'), 'info');
					}
					let obj = null;
					try {
						obj = parseShareLink(lines[0]);
					} catch (e) {
						obj = null;
					}
					if (!obj || (!normalizePort(obj.port) && !(obj.protocol === 'hysteria2' && obj.hysteria2_hop))) {
						ui.addNotification(null, E('p', '无法解析该节点链接，请检查格式是否正确。'), 'warning');
						return;
					}
					const hasSsPlugin = (lines[0].indexOf('ss://') === 0 && /[?&]plugin=/i.test(lines[0].split('#')[0]));
					const modalSection = (selfOpt && selfOpt.section) ? selfOpt.section : s;
					const modalMap = (selfOpt && selfOpt.map) ? selfOpt.map : m;
					const modalRoot = btn.closest('.modal') || document;
					const optMap = {};
					(modalSection.children || []).forEach(function(opt) {
						if (opt && opt.option) optMap[opt.option] = opt;
					});
					(s.children || []).forEach(function(opt) {
						if (opt && opt.option && !optMap[opt.option]) optMap[opt.option] = opt;
					});
					const setDomValue = function(key, v) {
						const cbid = 'cbid.networkdiversion.' + section_id + '.' + key;
						const els = modalRoot.querySelectorAll('[id="' + cbid + '"], [name="' + cbid + '"], [id="widget.' + cbid + '"] input, [id="widget.' + cbid + '"] select, [id="widget.' + cbid + '"] textarea');
						let hit = false;
						els.forEach(function(el) {
							const tag = (el.tagName || '').toLowerCase();
							const type = (el.type || '').toLowerCase();
							if (tag === 'input' && type === 'checkbox') {
								el.checked = (v === '1' || v === 'true');
								el.dispatchEvent(new Event('change', { bubbles: true }));
								hit = true;
							} else if (tag === 'input' && type === 'radio') {
								el.checked = (String(el.value) === v);
								if (el.checked) el.dispatchEvent(new Event('change', { bubbles: true }));
								hit = true;
							} else if (tag === 'input' || tag === 'select' || tag === 'textarea') {
								if (type === 'hidden') return;
								el.value = v;
								el.dispatchEvent(new Event('input', { bubbles: true }));
								el.dispatchEvent(new Event('change', { bubbles: true }));
								hit = true;
							}
						});
						return hit;
					};
					const applyField = function(key, val) {
						const v = (val === undefined || val === null) ? '' : String(val);
						let applied = false;
						const opt = optMap[key];
						if (opt && typeof opt.getUIElement === 'function') {
							try {
								const uiEl = opt.getUIElement(section_id);
								if (uiEl && typeof uiEl.setValue === 'function') {
									uiEl.setValue(v);
									if (uiEl.node && typeof uiEl.node.dispatchEvent === 'function') {
										uiEl.node.dispatchEvent(new Event('change', { bubbles: true }));
									}
									applied = true;
								}
							} catch (e) {}
						}
						if (setDomValue(key, v)) applied = true;
						return applied;
					};
					// Reset stale protocol-specific fields first so old params do not linger
					SINGLE_IMPORT_RESET_KEYS.forEach(function(k) {
						if (!Object.prototype.hasOwnProperty.call(obj, k)) {
							const defVal = (k === 'tls' || k === 'reality' || k === 'tls_allowInsecure' || k === 'ech' || k === 'use_mldsa65Verify') ? '0' : (k === 'transport' ? 'raw' : '');
							applyField(k, defVal);
						}
					});
					// Apply protocol & type before dependent fields
					if (obj.type) applyField('type', obj.type);
					if (obj.protocol) applyField('protocol', obj.protocol);
					Object.keys(obj).forEach(function(k) {
						if (k === 'type' || k === 'protocol') return;
						if (k === 'remarks' && !obj[k]) return;
						applyField(k, obj[k]);
					});
					try { modalMap.checkDepends(); } catch (e) {}
					try { m.checkDepends(); } catch (e) {}
					input.value = '';
					let msg = '已填入 ' + String(obj.protocol || '').toUpperCase() + ' 节点（' + String(obj.address || '') + ':' + String(obj.port || '') + '），核对无误后点击下方“保存”。';
					if (hasSsPlugin) msg += '（SS plugin 参数已忽略）';
					ui.addNotification(null, E('p', msg), hasSsPlugin ? 'warning' : 'info');
				}
			}, '解析并填入');
			return E('div', { 'style': 'display: flex; gap: 8px; align-items: center; flex-wrap: wrap;' }, [ input, btn ]);
		};
		o.description = '解析后仅填充当前编辑框字段，不立即写入配置；确认无误后点击弹窗底部“保存”生效。';

		o = s.taboption('basic', form.Value, 'remarks', '别名');
		o.rmempty = false;

		o = s.taboption('basic', form.ListValue, 'type', '类型');
		o.default = 'Xray';
		o.value('Xray', 'Xray');

		o = s.taboption('basic', form.ListValue, 'protocol', '协议');
		o.default = 'vless';
		o.value('vless', 'VLESS');
		o.value('vmess', 'VMess');
		o.value('trojan', 'Trojan');
		o.value('shadowsocks', 'Shadowsocks');
		o.value('socks', 'Socks');
		o.value('http', 'HTTP');
		o.value('hysteria2', 'Hysteria2');
		o.value('wireguard', 'WireGuard');
		o.value('masque', 'MASQUE');
		o.value('_iface', '自定义接口');
		o.textvalue = function(section_id) {
			const val = this.cfgvalue(section_id);
			const labels = {
				vless: 'VLESS',
				vmess: 'VMess',
				trojan: 'Trojan',
				shadowsocks: 'Shadowsocks',
				socks: 'Socks',
				http: 'HTTP',
				hysteria2: 'Hysteria2',
				wireguard: 'WireGuard',
				masque: 'MASQUE',
				_shunt: '分流',
				_iface: '自定义接口'
			};
			return labels[val] || val || '';
		};

		o = s.taboption('basic', form.Value, 'address', '地址（支持域名）');
		o.datatype = 'host';
		dependsNodeProtocol(o);

		o = s.taboption('basic', form.Value, 'port', '端口');
		o.datatype = 'port';
		dependsNodeProtocol(o);

		o = s.taboption('basic', form.Value, 'group', '分组');
		o.modalonly = true;

		// VLESS / VMess
		o = s.taboption('basic', form.Value, 'uuid', 'UUID');
		o.modalonly = true;
		o.depends('protocol', 'vless');
		o.depends('protocol', 'vmess');

		o = s.taboption('basic', form.Value, 'encryption', 'VLESS 加密');
		o.modalonly = true;
		o.default = 'none';
		o.value('none', 'none');
		o.depends('protocol', 'vless');

		o = s.taboption('basic', form.Value, 'flow', '流控（Flow）');
		o.modalonly = true;
		o.value('', '无');
		o.value('xtls-rprx-vision', 'xtls-rprx-vision');
		o.value('xtls-rprx-vision-udp443', 'xtls-rprx-vision-udp443');
		o.depends('protocol', 'vless');

		o = s.taboption('basic', form.ListValue, 'security', 'VMess 加密方式');
		o.modalonly = true;
		o.default = 'auto';
		o.value('auto', 'auto');
		o.value('aes-128-gcm', 'aes-128-gcm');
		o.value('chacha20-poly1305', 'chacha20-poly1305');
		o.value('none', 'none');
		o.value('zero', 'zero');
		o.depends('protocol', 'vmess');

		// Shadowsocks
		o = s.taboption('basic', form.ListValue, 'ss_method', 'Shadowsocks 加密方式');
		o.modalonly = true;
		o.default = 'aes-256-gcm';
		o.value('aes-128-gcm', 'aes-128-gcm');
		o.value('aes-256-gcm', 'aes-256-gcm');
		o.value('chacha20-ietf-poly1305', 'chacha20-ietf-poly1305');
		o.value('xchacha20-ietf-poly1305', 'xchacha20-ietf-poly1305');
		o.value('2022-blake3-aes-128-gcm', '2022-blake3-aes-128-gcm');
		o.value('2022-blake3-aes-256-gcm', '2022-blake3-aes-256-gcm');
		o.value('2022-blake3-chacha20-poly1305', '2022-blake3-chacha20-poly1305');
		o.depends('protocol', 'shadowsocks');

		// Socks / HTTP / Trojan / SS / MASQUE 通用认证
		o = s.taboption('basic', form.Value, 'username', '用户名');
		o.modalonly = true;
		o.depends('protocol', 'socks');
		o.depends('protocol', 'http');
		o.depends('protocol', 'masque');

		o = s.taboption('basic', form.Value, 'password', '密码');
		o.password = true;
		o.modalonly = true;
		o.depends('protocol', 'trojan');
		o.depends('protocol', 'shadowsocks');
		o.depends('protocol', 'socks');
		o.depends('protocol', 'http');
		o.depends('protocol', 'masque');

		// Hysteria2
		o = s.taboption('basic', form.Value, 'hysteria2_auth_password', 'Hysteria2 认证密码');
		o.password = true;
		o.modalonly = true;
		o.depends('protocol', 'hysteria2');

		o = s.taboption('basic', form.Value, 'hysteria2_hop', 'Hysteria2 端口跳跃');
		o.modalonly = true;
		o.placeholder = '例如 20000-50000';
		o.depends('protocol', 'hysteria2');

		o = s.taboption('basic', form.Value, 'hysteria2_up_mbps', '上行带宽（Mbps）');
		o.modalonly = true;
		o.datatype = 'uinteger';
		o.depends('protocol', 'hysteria2');

		o = s.taboption('basic', form.Value, 'hysteria2_down_mbps', '下行带宽（Mbps）');
		o.modalonly = true;
		o.datatype = 'uinteger';
		o.depends('protocol', 'hysteria2');

		o = s.taboption('basic', form.ListValue, 'hysteria2_obfs_type', 'Hysteria2 混淆类型');
		o.modalonly = true;
		o.default = '';
		o.value('', '无');
		o.value('salamander', 'salamander');
		o.depends('protocol', 'hysteria2');

		o = s.taboption('basic', form.Value, 'hysteria2_obfs_password', 'Hysteria2 混淆密码');
		o.password = true;
		o.modalonly = true;
		o.depends({ protocol: 'hysteria2', hysteria2_obfs_type: 'salamander' });

		// WireGuard
		o = s.taboption('basic', form.Value, 'wireguard_secret_key', 'WireGuard 私钥');
		o.password = true;
		o.modalonly = true;
		o.depends('protocol', 'wireguard');

		o = s.taboption('basic', form.Value, 'wireguard_public_key', 'WireGuard 对端公钥');
		o.modalonly = true;
		o.depends('protocol', 'wireguard');

		o = s.taboption('basic', form.Value, 'wireguard_local_address', 'WireGuard 本地地址');
		o.modalonly = true;
		o.placeholder = '例如 172.16.0.2/32';
		o.depends('protocol', 'wireguard');

		o = s.taboption('basic', form.Value, 'wireguard_preSharedKey', 'WireGuard 预共享密钥');
		o.password = true;
		o.modalonly = true;
		o.depends('protocol', 'wireguard');

		o = s.taboption('basic', form.Value, 'wireguard_reserved', 'WireGuard Reserved');
		o.modalonly = true;
		o.placeholder = '例如 0,0,0 或 Base64';
		o.depends('protocol', 'wireguard');

		o = s.taboption('basic', form.Value, 'wireguard_mtu', 'WireGuard MTU');
		o.modalonly = true;
		o.datatype = 'uinteger';
		o.placeholder = '1420';
		o.depends('protocol', 'wireguard');

		o = s.taboption('basic', form.Value, 'wireguard_keepAlive', 'WireGuard KeepAlive（秒）');
		o.modalonly = true;
		o.datatype = 'uinteger';
		o.depends('protocol', 'wireguard');

		// MASQUE
		o = s.taboption('basic', form.Flag, 'masque_warp', 'MASQUE WARP 模式');
		o.modalonly = true;
		o.default = o.disabled;
		o.depends('protocol', 'masque');

		o = s.taboption('basic', form.Value, 'masque_path', 'MASQUE 路径');
		o.modalonly = true;
		o.placeholder = '/.well-known/masque/ip/';
		o.depends('protocol', 'masque');

		o = s.taboption('basic', form.Value, 'masque_xmux_connections', 'MASQUE XMUX 最大连接数');
		o.modalonly = true;
		o.datatype = 'uinteger';
		o.depends('protocol', 'masque');

		o = s.taboption('basic', form.Value, 'masque_mtu', 'MASQUE MTU');
		o.modalonly = true;
		o.datatype = 'uinteger';
		o.depends('protocol', 'masque');

		o = s.taboption('basic', form.TextValue, 'masque_headers', 'MASQUE 自定义请求头');
		o.modalonly = true;
		o.rows = 3;
		o.placeholder = '每行一个 Header-Name: value';
		o.depends('protocol', 'masque');

		o = s.taboption('basic', form.TextValue, 'masque_warp_private_key', 'WARP 私钥');
		o.modalonly = true;
		o.rows = 3;
		o.depends({ protocol: 'masque', masque_warp: '1' });

		o = s.taboption('basic', form.TextValue, 'masque_warp_public_key', 'WARP 公钥');
		o.modalonly = true;
		o.rows = 3;
		o.depends({ protocol: 'masque', masque_warp: '1' });

		o = s.taboption('basic', form.Value, 'masque_warp_address', 'WARP 本地地址');
		o.modalonly = true;
		o.depends({ protocol: 'masque', masque_warp: '1' });

		// ================================================================
		// 传输与 TLS
		// ================================================================
		o = s.taboption('transport', form.ListValue, 'transport', '传输协议');
		o.default = 'raw';
		o.modalonly = true;
		o.value('raw', 'RAW/TCP');
		o.value('ws', 'WebSocket');
		o.value('grpc', 'gRPC');
		o.value('httpupgrade', 'HTTPUpgrade');
		o.value('xhttp', 'XHTTP');
		dependsStreamProtocol(o);

		// RAW/TCP 伪装
		o = s.taboption('transport', form.ListValue, 'tcp_guise', 'TCP 伪装类型');
		o.modalonly = true;
		o.default = 'none';
		o.value('none', '无');
		o.value('http', 'HTTP');
		o.depends('transport', 'raw');

		o = s.taboption('transport', form.Value, 'tcp_guise_http_host', 'TCP HTTP 伪装域名');
		o.modalonly = true;
		o.depends({ transport: 'raw', tcp_guise: 'http' });

		o = s.taboption('transport', form.Value, 'tcp_guise_http_path', 'TCP HTTP 伪装路径');
		o.modalonly = true;
		o.depends({ transport: 'raw', tcp_guise: 'http' });

		// WebSocket
		o = s.taboption('transport', form.Value, 'ws_path', 'WebSocket 路径');
		o.modalonly = true;
		o.placeholder = '/';
		o.depends('transport', 'ws');

		o = s.taboption('transport', form.Value, 'ws_host', 'WebSocket Host');
		o.modalonly = true;
		o.depends('transport', 'ws');

		o = s.taboption('transport', form.Value, 'ws_maxEarlyData', 'WebSocket Max Early Data');
		o.modalonly = true;
		o.datatype = 'uinteger';
		o.depends('transport', 'ws');

		o = s.taboption('transport', form.Value, 'ws_earlyDataHeaderName', 'WebSocket Early Data Header');
		o.modalonly = true;
		o.placeholder = 'Sec-WebSocket-Protocol';
		o.depends('transport', 'ws');

		o = s.taboption('transport', form.Value, 'ws_heartbeatPeriod', 'WebSocket 心跳周期（秒）');
		o.modalonly = true;
		o.datatype = 'uinteger';
		o.depends('transport', 'ws');

		// gRPC
		o = s.taboption('transport', form.Value, 'grpc_serviceName', 'gRPC 服务名');
		o.modalonly = true;
		o.depends('transport', 'grpc');

		o = s.taboption('transport', form.ListValue, 'grpc_mode', 'gRPC 模式');
		o.modalonly = true;
		o.default = 'gun';
		o.value('gun', 'gun');
		o.value('multi', 'multi');
		o.depends('transport', 'grpc');

		o = s.taboption('transport', form.Value, 'grpc_authority', 'gRPC Authority');
		o.modalonly = true;
		o.placeholder = '可选';
		o.depends('transport', 'grpc');

		o = s.taboption('transport', form.Value, 'grpc_idle_timeout', 'gRPC 空闲超时（秒）');
		o.modalonly = true;
		o.datatype = 'uinteger';
		o.depends('transport', 'grpc');

		o = s.taboption('transport', form.Value, 'grpc_health_check_timeout', 'gRPC 健康检查超时（秒）');
		o.modalonly = true;
		o.datatype = 'uinteger';
		o.depends('transport', 'grpc');

		o = s.taboption('transport', form.Flag, 'grpc_permit_without_stream', 'gRPC 允许无流时检查');
		o.modalonly = true;
		o.default = o.disabled;
		o.depends('transport', 'grpc');

		o = s.taboption('transport', form.Value, 'grpc_initial_windows_size', 'gRPC 初始窗口大小');
		o.modalonly = true;
		o.datatype = 'uinteger';
		o.depends('transport', 'grpc');

		// HTTPUpgrade
		o = s.taboption('transport', form.Value, 'httpupgrade_path', 'HTTPUpgrade 路径');
		o.modalonly = true;
		o.placeholder = '/';
		o.depends('transport', 'httpupgrade');

		o = s.taboption('transport', form.Value, 'httpupgrade_host', 'HTTPUpgrade Host');
		o.modalonly = true;
		o.depends('transport', 'httpupgrade');

		// XHTTP
		o = s.taboption('transport', form.ListValue, 'xhttp_mode', 'XHTTP 模式');
		o.modalonly = true;
		o.default = 'auto';
		o.value('auto', 'auto');
		o.value('packet-up', 'packet-up');
		o.value('stream-up', 'stream-up');
		o.value('stream-one', 'stream-one');
		o.depends('transport', 'xhttp');

		o = s.taboption('transport', form.Value, 'xhttp_path', 'XHTTP 路径');
		o.modalonly = true;
		o.placeholder = '/';
		o.depends('transport', 'xhttp');

		o = s.taboption('transport', form.Value, 'xhttp_host', 'XHTTP Host');
		o.modalonly = true;
		o.depends('transport', 'xhttp');

		o = s.taboption('transport', form.TextValue, 'xhttp_extra', 'XHTTP Extra（Base64 JSON）');
		o.modalonly = true;
		o.rows = 3;
		o.depends('transport', 'xhttp');

		// User-Agent（WS / gRPC / HTTPUpgrade / XHTTP / MASQUE）
		o = s.taboption('transport', form.Value, 'user_agent', 'User-Agent');
		o.modalonly = true;
		o.depends('transport', 'ws');
		o.depends('transport', 'grpc');
		o.depends('transport', 'httpupgrade');
		o.depends('transport', 'xhttp');
		o.depends('protocol', 'masque');

		// TLS / REALITY
		o = s.taboption('transport', form.Flag, 'tls', '启用 TLS');
		o.default = o.disabled;
		o.modalonly = true;
		dependsStreamProtocol(o);

		o = s.taboption('transport', form.Flag, 'reality', '启用 REALITY');
		o.default = o.disabled;
		o.modalonly = true;
		o.depends('tls', '1');

		o = s.taboption('transport', form.Value, 'tls_serverName', 'SNI / ServerName');
		o.modalonly = true;
		o.depends('tls', '1');
		o.depends('protocol', 'hysteria2');
		o.depends('protocol', 'masque');

		o = s.taboption('transport', form.Value, 'alpn', 'ALPN');
		o.modalonly = true;
		o.value('', '默认');
		o.value('h2,http/1.1', 'h2,http/1.1');
		o.value('h2', 'h2');
		o.value('http/1.1', 'http/1.1');
		o.value('h3', 'h3');
		o.depends('tls', '1');
		o.depends('protocol', 'hysteria2');
		o.depends('protocol', 'masque');

		o = s.taboption('transport', form.Flag, 'tls_allowInsecure', '跳过证书验证（allowInsecure）');
		o.default = o.disabled;
		o.modalonly = true;
		o.depends('tls', '1');
		o.depends('protocol', 'hysteria2');
		o.depends('protocol', 'masque');

		o = s.taboption('transport', form.Flag, 'utls', '启用 uTLS 指纹');
		o.default = o.disabled;
		o.modalonly = true;
		o.depends('tls', '1');

		o = s.taboption('transport', form.Value, 'fingerprint', '指纹（Fingerprint）');
		o.modalonly = true;
		o.value('', '无');
		o.value('chrome', 'chrome');
		o.value('firefox', 'firefox');
		o.value('safari', 'safari');
		o.value('edge', 'edge');
		o.value('ios', 'ios');
		o.value('android', 'android');
		o.value('random', 'random');
		o.value('randomized', 'randomized');
		o.depends('utls', '1');
		o.depends('reality', '1');

		o = s.taboption('transport', form.Value, 'tls_pinSHA256', 'TLS 证书 SHA256 指纹');
		o.modalonly = true;
		o.depends('tls', '1');
		o.depends('protocol', 'hysteria2');

		o = s.taboption('transport', form.Value, 'tls_CertByName', 'TLS 验证证书名称');
		o.modalonly = true;
		o.depends('tls', '1');
		o.depends('protocol', 'hysteria2');

		o = s.taboption('transport', form.Flag, 'ech', '启用 ECH');
		o.default = o.disabled;
		o.modalonly = true;
		o.depends('tls', '1');

		o = s.taboption('transport', form.Value, 'ech_config', 'ECH Config');
		o.modalonly = true;
		o.depends('ech', '1');

		o = s.taboption('transport', form.Value, 'reality_publicKey', 'REALITY 公钥');
		o.modalonly = true;
		o.depends('reality', '1');

		o = s.taboption('transport', form.Value, 'reality_shortId', 'REALITY ShortId');
		o.modalonly = true;
		o.depends('reality', '1');

		o = s.taboption('transport', form.Value, 'reality_spiderX', 'REALITY SpiderX');
		o.modalonly = true;
		o.placeholder = '/';
		o.depends('reality', '1');

		o = s.taboption('transport', form.Flag, 'use_mldsa65Verify', '启用 ML-DSA-65 校验');
		o.default = o.disabled;
		o.modalonly = true;
		o.depends('reality', '1');

		o = s.taboption('transport', form.Value, 'reality_mldsa65Verify', 'ML-DSA-65 Verify');
		o.modalonly = true;
		o.depends('use_mldsa65Verify', '1');

		// ================================================================
		// 自定义接口
		// ================================================================
		o = s.taboption('special', form.Value, 'iface', '网络接口名称');
		o.modalonly = true;
		o.placeholder = '例如 wg0 / eth1';
		o.description = '指定系统已存在的网络接口名（如 wg0、tun0、eth1）；流量将通过 Xray freedom 出站直接绑定到该接口转发。';
		o.depends('protocol', '_iface');

		// ================================================================
		// 高级选项
		// ================================================================
		o = s.taboption('advanced', form.ListValue, 'chain_proxy', '链式代理');
		o.modalonly = true;
		o.default = '';
		o.value('', '关闭');
		o.value('1', '前置代理');
		o.value('2', '落地代理');

		o = s.taboption('advanced', form.ListValue, 'preproxy_node', '前置代理节点');
		o.modalonly = true;
		o.value('', '无');
		nodes.forEach(function(n) {
			if (n.protocol === '_shunt') return;
			const id = n['.name'];
			o.value(id, n.remarks || id);
		});
		o.validate = function(sid, v) {
			return (!v || v !== sid) ? true : '前置代理节点不能选择节点自身';
		};
		o.depends('chain_proxy', '1');

		o = s.taboption('advanced', form.ListValue, 'to_node', '落地代理节点');
		o.modalonly = true;
		o.value('', '无');
		nodes.forEach(function(n) {
			if (n.protocol === '_shunt') return;
			const id = n['.name'];
			o.value(id, n.remarks || id);
		});
		o.validate = function(sid, v) {
			return (!v || v !== sid) ? true : '落地代理节点不能选择节点自身';
		};
		o.depends('chain_proxy', '2');

		o = s.taboption('advanced', form.ListValue, 'domain_strategy', '节点出站域名策略');
		o.modalonly = true;
		o.default = 'UseIPv4';
		o.value('UseIP', 'UseIP');
		o.value('UseIPv4', 'UseIPv4');
		o.value('UseIPv6', 'UseIPv6');
		o.value('AsIs', 'AsIs');

		o = s.taboption('advanced', form.ListValue, 'domain_resolver', '域名解析器');
		o.modalonly = true;
		o.default = '';
		o.value('', '默认');
		o.value('udp', 'UDP');
		o.value('tcp', 'TCP');
		o.value('https', 'DoH');

		o = s.taboption('advanced', form.Value, 'domain_resolver_dns', '解析器 DNS 地址');
		o.modalonly = true;
		o.depends('domain_resolver', 'udp');
		o.depends('domain_resolver', 'tcp');

		o = s.taboption('advanced', form.Value, 'domain_resolver_dns_https', '解析器 DoH 地址');
		o.modalonly = true;
		o.depends('domain_resolver', 'https');

		o = s.taboption('advanced', form.Flag, 'mux', '启用 Mux 多路复用');
		o.modalonly = true;
		o.default = o.disabled;

		o = s.taboption('advanced', form.Value, 'mux_concurrency', 'Mux 最大并发数');
		o.modalonly = true;
		o.datatype = 'integer';
		o.default = '8';
		o.depends('mux', '1');

		o = s.taboption('advanced', form.Value, 'xudp_concurrency', 'XUDP 并发数');
		o.modalonly = true;
		o.datatype = 'uinteger';
		o.default = '8';
		o.depends('mux', '1');

		o = s.taboption('advanced', form.ListValue, 'xudp_proxy_udp443', 'XUDP 处理 UDP 443');
		o.modalonly = true;
		o.default = 'reject';
		o.value('reject', 'reject');
		o.value('allow', 'allow');
		o.value('skip', 'skip');
		o.depends('mux', '1');

		o = s.taboption('advanced', form.Flag, 'tcp_fast_open', 'TCP Fast Open');
		o.modalonly = true;
		o.default = o.disabled;

		o = s.taboption('advanced', form.Flag, 'tcpMptcp', 'MPTCP');
		o.modalonly = true;
		o.default = o.disabled;

		o = s.taboption('advanced', form.Flag, 'happy_eyeballs', 'Happy Eyeballs');
		o.modalonly = true;
		o.default = o.disabled;

		ensureNdCss();
		// ================================================================
		// 节点列表表格：延迟测速按钮（兼容 OpenWrt 25.12 GridSection）
		// ================================================================
		const makeLatencyBtn = function(section_id) {
			const proto = uci.get('networkdiversion', section_id, 'protocol') || '';
			if (proto === '_shunt' || proto === '_iface') {
				return E('span', { 'style': 'color:#888;' }, '—');
			}
			if (proto === 'hysteria' || proto === 'hysteria2' || proto === 'wireguard' || proto === 'masque') {
				return E('span', { 'style': 'color:#888;', 'title': 'UDP 协议节点不支持 TCPing' }, 'UDP');
			}
			const btn = E('button', {
				'class': 'btn cbi-button cbi-button-action nd-latency-btn',
				'type': 'button',
				'click': function(ev) {
					ev.preventDefault();
					ev.stopPropagation();
					btn.disabled = true;
					btn.textContent = '测试中…';
					btn.title = '';
					btn.style.color = '';
					callUrlTestNode(section_id).then(function(res) {
						btn.disabled = false;
						if (res && res.code === 0 && res.ms > 0) {
							btn.textContent = '已连接 · ' + res.ms + ' ms';
							btn.title = (res.mode === 'tcp') ? ('TCPing 连接成功，延迟 ' + res.ms + ' ms') : ('节点连接成功（HTTP ' + (res.http_code || 200) + '），延迟 ' + res.ms + ' ms');
							btn.style.color = res.ms < 100 ? '#2e7d32' : (res.ms <= 500 ? '#eab308' : (res.ms < 1000 ? '#f97316' : '#c62828'));
						} else if (res && res.http_code > 0) {
							btn.textContent = '未连通 · HTTP ' + res.http_code;
							btn.title = '节点响应异常（HTTP ' + res.http_code + '）';
							btn.style.color = '#c62828';
						} else {
							btn.textContent = '连接失败';
							btn.title = (res && res.error) ? res.error : '节点连接超时或失败';
							btn.style.color = '#c62828';
						}
					}).catch(function(err) {
						btn.disabled = false;
						btn.textContent = '连接失败';
						btn.title = err && err.message ? err.message : String(err);
						btn.style.color = '#c62828';
						ui.addNotification(null, E('p', '节点 TCPing 异常：' + (err && err.message ? err.message : String(err))), 'error');
					});
				}
			}, 'TCPing');
			return btn;
		};

		o = s.option(form.DummyValue, '_url_test', '连接 / 延迟');
		o.modalonly = false;
		o.rawhtml = false;
		o.cfgvalue = function() { return ' '; };
		o.textvalue = function(section_id) { return makeLatencyBtn(section_id); };

		const makeExportBtn = function(section_id) {
			const proto = String(uci.get('networkdiversion', section_id, 'protocol') || '').toLowerCase();
			if (proto === '_shunt' || proto === '_iface' || proto === 'masque') {
				return E('span', { 'style': 'color:#888;' }, '—');
			}
			return E('button', {
				'class': 'btn cbi-button cbi-button-action nd-export-btn',
				'type': 'button',
				'click': function(ev) {
					ev.preventDefault();
					ev.stopPropagation();
					showExportModal(section_id);
				}
			}, '导出 / 二维码');
		};

		o = s.option(form.DummyValue, '_export', '导出 / 二维码');
		o.modalonly = false;
		o.rawhtml = false;
		o.cfgvalue = function() { return ' '; };
		o.textvalue = function(section_id) { return makeExportBtn(section_id); };

		return m.render().then(function(el) {
			const secs = Array.prototype.slice.call(el.children).filter(function(n) { return n.classList && n.classList.contains('cbi-section'); });
			const secEl = secs[0] || el.querySelector('.cbi-section');
			if (secEl) {
				const rows = secEl.querySelectorAll('.tr[data-sid]');
				rows.forEach(function(row) {
					const sid = row.getAttribute('data-sid');
					if (!sid) return;
					const cell = row.querySelector('.td[data-name="_url_test"], td[data-name="_url_test"]');
					if (cell && !cell.querySelector('.nd-latency-btn') && (cell.textContent || '').trim() !== '—') {
						cell.textContent = '';
						cell.appendChild(makeLatencyBtn(sid));
					}
					const ecell = row.querySelector('.td[data-name="_export"], td[data-name="_export"]');
					if (ecell && !ecell.querySelector('.nd-export-btn') && (ecell.textContent || '').trim() !== '—') {
						ecell.textContent = '';
						ecell.appendChild(makeExportBtn(sid));
					}
				});
				const importBar = E('div', { 'class': 'nd-import-bar' }, [
					E('button', {
						'type': 'button',
						'class': 'cbi-button cbi-button-apply',
						'click': showImportModal
					}, '导入节点'),
					E('span', { 'style': 'font-size: 0.84rem; opacity: 0.72;' }, '支持 VLESS / VMess / Trojan / Shadowsocks / Hysteria2 / Socks / HTTP / WireGuard 批量导入与去重')
				]);
				secEl.insertBefore(importBar, secEl.querySelector('.table') || secEl.firstChild);
			}
			const helpEl = E('details', { 'class': 'nd-help' }, [
				E('summary', {}, '节点管理使用帮助'),
				E('div', { 'class': 'nd-help-body' }, [
					E('ul', {}, [
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>普通代理节点</strong>：支持 VLESS / VMess / Trojan / Shadowsocks / Socks / HTTP / Hysteria2 / WireGuard / MASQUE；可手动添加或点击「导入节点」粘贴分享链接批量导入去重。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>TCPing 测速</strong>：点击每行「连接 / 延迟」列的「TCPing」按钮直接测试服务器地址与端口的 TCP 握手延迟（自定义接口显示 <code>—</code>）。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>延迟探测与自动切换</strong>：<code>burstObservatory + balancer</code> 自动选优与故障回退已移至「分流模式」页面统一配置。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>导出与二维码</strong>：点击每行「导出 / 二维码」按钮可在本地离线生成分享链接与 SVG 二维码（无外部依赖），支持一键复制或下载 SVG。'; return d; })() ]),
						E('li', {}, [ (function() { const d = E('span', {}); d.innerHTML = '<strong>协议冲突自动保护</strong>：Vision 仅在 <code>raw + TLS/REALITY</code> 生效；REALITY 仅用于 <code>VLESS/Trojan + raw/gRPC/xHTTP</code>；<code>Hysteria2 / HTTP / WireGuard / MASQUE / xHTTP / Vision</code> 自动禁用冲突的 Mux；链式代理自动防自环。'; return d; })() ])
					])
				])
			]);
			if (secEl) el.insertBefore(helpEl, secEl);
			return E('div', { 'class': 'nd-view' }, [ el ]);
		});
	}
});
