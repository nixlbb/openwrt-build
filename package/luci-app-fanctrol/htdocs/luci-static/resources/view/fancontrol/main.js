'use strict';
'require view';
'require rpc';

const callClaimUi = rpc.declare({
	object: 'luci.fancontrol',
	method: 'claim_ui',
	params: [ 'client' ],
	expect: {}
});

const callGetStatus = rpc.declare({
	object: 'luci.fancontrol',
	method: 'get_status',
	params: [ 'client' ],
	expect: {}
});

const callGetConfig = rpc.declare({
	object: 'luci.fancontrol',
	method: 'get_config',
	params: [ 'client' ],
	expect: {}
});

const callSetConfig = rpc.declare({
	object: 'luci.fancontrol',
	method: 'set_config',
	params: [ 'client', 'enable', 'mode', 'temp_sources' ],
	expect: {}
});

const callSyncService = rpc.declare({
	object: 'luci.fancontrol',
	method: 'sync_service',
	params: [ 'client' ],
	expect: {}
});

const callGetCurve = rpc.declare({
	object: 'luci.fancontrol',
	method: 'get_curve',
	params: [ 'client', 'mode' ],
	expect: {}
});

const callSetCurve = rpc.declare({
	object: 'luci.fancontrol',
	method: 'set_curve',
	params: [ 'client', 'curve', 'preset', 'enable', 'mode' ],
	expect: {}
});

function ensureFanCss() {
	if (!document.getElementById('fancontrol-style-css')) {
		document.head.appendChild(E('link', {
			id: 'fancontrol-style-css',
			rel: 'stylesheet',
			href: L.resource('view/fancontrol.css')
		}));
	}
}

function bootFanControl() {
/* ubus RPC backend: luci.fancontrol */
    var mode = 1;
    var enable = '1';
    var speed = 65;
    var rpm = '--';
    var temp = '--';
    var tempSourceKeys = ['cpu', 'phy', 'nvme0', 'nvme1'];
    var tempSourceStateNames = {
        detecting: '检测中',
        ok: '可用',
        stale: '缓存已过期',
        missing: '未检测到',
        error: '读取失败'
    };
    var tempSources = ['cpu'];
    var committedTempSources = ['cpu'];
    var controlSource = '';
    var tempSourceReadings = {};
    var tempSourceOptions = {};
    var tempSourceStatusReady = false;
    var sourceFallbackPending = false;
    var curveData = [];
    var curveMinTemp = 20;
    var curveMaxTemp = 110;
    var draggingIdx = -1;
    var hoverIdx = -1;
    var curveEditDirty = false;
    var activeTouchId = null;
    var manualCurve = false;
    var manualDirty = false;
    var customCurve = false;
    var lastRotorPercent = null;
    var pageReady = false;
    var saveBusy = false;
    var statusBusy = false;
    var statusTimer = 0;
    var pageActive = true;
    var uiOwned = false;
    var takeoverTimer = 0;
    var layoutFrame = 0;
    var layoutObserver = null;
    var rotorObserver = null;
    var scrollPauseTimer = 0;
    var lastLayoutWidth = -1;
    var lastLayoutDpr = -1;
    var lastCurveLayoutKey = '';
    var uiClientId = getOrCreateUiClientId();
    var modeNames = ['静音模式', '均衡模式', '性能模式'];
    var modePresetNames = ['quiet', 'balanced', 'performance'];
    var tempPoints = [20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 100, 105, 110];
    var presets = {
        quiet: '20:20,25:20,30:20,35:20,40:20,45:20,50:20,55:20,60:20,65:20,70:20,75:20,80:20,85:20,90:20,95:20,100:20,105:20,110:20',
        balanced: '20:20,25:20,30:20,35:20,40:20,45:40,50:59,55:79,60:100,65:100,70:100,75:100,80:100,85:100,90:100,95:100,100:100,105:100,110:100',
        performance: '20:100,25:100,30:100,35:100,40:100,45:100,50:100,55:100,60:100,65:100,70:100,75:100,80:100,85:100,90:100,95:100,100:100,105:100,110:100'
    };

    function $(selector) { return document.querySelector(selector); }
    function $all(selector) { return Array.prototype.slice.call(document.querySelectorAll(selector)); }
    function clamp(num, min, max) { return Math.max(min, Math.min(max, num)); }
    function numeric(value, fallback) {
        var n = parseFloat(value);
        return isNaN(n) ? fallback : n;
    }

    function normalizeTempSources(value) {
        var raw = Array.isArray(value) ? value : String(value || '').split(/\s+/);
        var normalized = [];
        raw.forEach(function (key) {
            key = String(key || '').toLowerCase();
            if (tempSourceKeys.indexOf(key) !== -1 && normalized.indexOf(key) === -1) {
                normalized.push(key);
            }
        });
        return normalized.length ? [normalized[0]] : ['cpu'];
    }

    function sourceTemperature(value) {
        var parsed = parseFloat(value);
        return isFinite(parsed) ? parsed : null;
    }

    function normalizeSourceState(source, value) {
        var state = source && source.state ? String(source.state).toLowerCase() : '';
        if (['ok', 'stale', 'missing', 'error'].indexOf(state) === -1) {
            if (source && (source.stale === true || source.stale === 1 || source.stale === '1')) {
                state = 'stale';
            } else if (source && (source.available === true || source.available === 1 || source.available === '1')) {
                state = 'ok';
            } else {
                state = 'missing';
            }
        }
        if (state === 'ok' && value === null) state = 'error';
        return state;
    }

    function renderTemperatureSources() {
        var select = $('.temperature-source-select');
        if (!select) return;
        var selected = tempSources[0] || 'cpu';

        tempSourceKeys.forEach(function (key) {
            if (!tempSourceOptions[key]) {
                tempSourceOptions[key] = select.querySelector('option[value="' + key + '"]');
            }
        });
        tempSourceKeys.forEach(function (key) {
            var option = tempSourceOptions[key];
            if (!option) return;
            var reading = tempSourceReadings[key] || { state: 'detecting', temp: null, present: false };
            var state = tempSourceStateNames[reading.state] ? reading.state : 'error';
            var isPresent = tempSourceStatusReady ? !!reading.present : (key === selected);
            var unavailable = !isPresent;
            var isNvme = key === 'nvme0' || key === 'nvme1';
            var hideUnavailable = unavailable && (isNvme || key !== selected);
            option.disabled = unavailable;
            if (hideUnavailable) {
                option.hidden = true;
                if (option.parentNode === select) select.removeChild(option);
            } else if (option.parentNode !== select) {
                option.hidden = false;
                var before = null;
                var currentIndex = tempSourceKeys.indexOf(key);
                for (var i = currentIndex + 1; i < tempSourceKeys.length; i++) {
                    var nextOption = tempSourceOptions[tempSourceKeys[i]];
                    if (nextOption && nextOption.parentNode === select) {
                        before = nextOption;
                        break;
                    }
                }
                select.insertBefore(option, before);
            } else if (option.hidden) {
                option.hidden = false;
            }
        });
        select.value = selected;
        select.disabled = !pageReady || saveBusy || !tempSourceStatusReady;
    }

    function fallbackUnavailableNvmeSource() {
        var selected = tempSources[0] || 'cpu';
        var selectedReading = tempSourceReadings[selected] || { state: 'detecting' };
        var fallback = '';

        if ((selected !== 'nvme0' && selected !== 'nvme1') || selectedReading.state === 'ok' || selectedReading.present) return;

        for (var i = 0; i < tempSourceKeys.length; i++) {
            var key = tempSourceKeys[i];
            var reading = tempSourceReadings[key];
            if (key !== 'nvme0' && key !== 'nvme1' && reading && (reading.state === 'ok' || reading.present)) {
                fallback = key;
                break;
            }
        }

        if (!fallback) return;

        var previousSources = committedTempSources.slice();
        tempSources = [fallback];
        renderTemperatureSources();

        if (!pageReady || saveBusy || sourceFallbackPending || committedTempSources[0] === fallback) return;

        sourceFallbackPending = true;
        saveTemperatureSources(previousSources).then(function () {
            sourceFallbackPending = false;
        });
    }

    function updateTemperatureReadings(sources, nextControlSource, snapshotFresh) {
        if (!Array.isArray(sources)) return;
        if (snapshotFresh === false) return;
        var nextReadings = {};
        tempSourceKeys.forEach(function (key) {
            nextReadings[key] = { state: 'missing', temp: null, present: false };
        });
        sources.forEach(function (source) {
            var sourceId = source && source.id ? String(source.id).toLowerCase() : '';
            if (tempSourceKeys.indexOf(sourceId) === -1) return;
            var value = sourceTemperature(
                source.temp !== null && typeof source.temp !== 'undefined' ? source.temp : source.temperature
            );
            nextReadings[sourceId] = {
                state: normalizeSourceState(source, value),
                temp: value,
                present: typeof source.present === 'boolean'
                    ? source.present
                    : (normalizeSourceState(source, value) === 'ok')
            };
        });
        tempSourceReadings = nextReadings;
        tempSourceStatusReady = true;
        nextControlSource = String(nextControlSource || '').toLowerCase();
        controlSource = tempSourceKeys.indexOf(nextControlSource) !== -1 ? nextControlSource : '';
        renderTemperatureSources();
        fallbackUnavailableNvmeSource();
    }

    function makeUiClientId() {
        var cryptoApi = window.crypto || window.msCrypto;
        if (cryptoApi && cryptoApi.getRandomValues && window.Uint32Array) {
            var values = new Uint32Array(4);
            cryptoApi.getRandomValues(values);
            return Array.prototype.map.call(values, function (value) {
                return ('00000000' + value.toString(16)).slice(-8);
            }).join('');
        }
        return String(Date.now()) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
    }

    function getOrCreateUiClientId() {
        var key = 'fancontrolUiClientId';
        var validRe = /^[A-Za-z0-9_-]{16,96}$/;
        var stored = '';
        try {
            stored = window.localStorage.getItem(key) || '';
            if (validRe.test(stored)) return stored;
        } catch (e) {}
        try {
            stored = window.sessionStorage.getItem(key) || '';
            if (validRe.test(stored)) return stored;
        } catch (e) {}
        var id = makeUiClientId();
        try {
            window.localStorage.setItem(key, id);
        } catch (e) {
            try { window.sessionStorage.setItem(key, id); } catch (e2) {}
        }
        return id;
    }



    function stopStatusPolling() {
        if (statusTimer) {
            window.clearTimeout(statusTimer);
            statusTimer = 0;
        }
    }

    function isViewMounted() {
        var rootEl = $('#fancontrol-root');
        return !!(rootEl && document.body && document.body.contains(rootEl));
    }

    function scheduleStatusPolling(delay) {
        if (!isViewMounted()) {
            cleanupView();
            return;
        }
        if (!uiOwned || !pageActive || document.hidden || statusTimer) return;
        statusTimer = window.setTimeout(function () {
            statusTimer = 0;
            if (!isViewMounted()) {
                cleanupView();
                return;
            }
            updateStatus().then(function () {
                scheduleStatusPolling(1000);
            }, function () {
                scheduleStatusPolling(1000);
            });
        }, typeof delay === 'number' ? delay : 1000);
    }

    function startStatusPolling() {
        scheduleStatusPolling(0);
    }

    function handleTakenOver() {
        if (takeoverTimer) return;
        uiOwned = false;
        pageReady = false;
        statusBusy = false;
        stopStatusPolling();
        updateSaveButtons();
        showToast('另一台设备已接管风扇控制，本页面即将退出。');
        takeoverTimer = window.setTimeout(function () {
            window.location.replace(L.url('admin/status/overview'));
        }, 800);
    }

    function checkTakenOver(promise) {
        return promise.then(function (data) {
            if (data && data.result === 'taken_over') {
                handleTakenOver();
                throw new Error('ui taken over');
            }
            return data;
        });
    }

    function claimUi() {
        return checkTakenOver(callClaimUi(uiClientId)).then(expectOk).then(function () {
            uiOwned = true;
        });
    }

    function showToast(text) {
        var toast = $('.fan-toast');
        if (!toast) return;
        toast.textContent = text;
        toast.classList.add('show');
        clearTimeout(showToast.timer);
        showToast.timer = setTimeout(function () { toast.classList.remove('show'); }, 2600);
    }

    function updateSaveButtons() {
        var disabled = !pageReady || saveBusy;
        $all('.save-preset-btn, .mode-card, .manual-speed, .enable-toggle, .curve-preset, .reset-curve, .reset-btn, .temperature-source-select').forEach(function (control) {
            control.disabled = disabled ||
                (control.classList.contains('temperature-source-select') && !tempSourceStatusReady);
        });
        var canvas = document.getElementById('curveChart');
        if (canvas) {
            canvas.style.pointerEvents = disabled ? 'none' : '';
            canvas.setAttribute('aria-disabled', disabled ? 'true' : 'false');
        }
    }

    function beginSave() {
        if (!pageReady) {
            showToast('配置尚未读取完成，未执行保存。');
            return false;
        }
        if (saveBusy) return false;
        saveBusy = true;
        draggingIdx = -1;
        updateSaveButtons();
        return true;
    }

    function finishSave() {
        saveBusy = false;
        updateSaveButtons();
    }

    function expectOk(data) {
        if (!data || data.result !== 'ok') {
            throw new Error(data && data.message ? data.message : 'save failed');
        }
        return data;
    }

    function parseCurve(raw) {
        curveData = [];
        if (raw) {
            raw.split(',').forEach(function (item) {
                var parts = item.split(':');
                if (parts.length === 2) {
                    var t = parseInt(parts[0], 10);
                    var s = parseInt(parts[1], 10);
                    if (!isNaN(t) && !isNaN(s)) curveData.push({ temp: t, speed: clamp(s, 0, 100) });
                }
            });
        }
        if (!curveData.length) {
            parseCurve(presets.balanced);
            return;
        }
        curveData.sort(function (a, b) { return a.temp - b.temp; });
        curveData = expandCurve(curveData);
    }

    function speedAt(points, temp) {
        if (!points.length) return 0;
        if (temp <= points[0].temp) return points[0].speed;
        if (temp >= points[points.length - 1].temp) return points[points.length - 1].speed;

        for (var i = 1; i < points.length; i++) {
            if (temp <= points[i].temp) {
                var left = points[i - 1];
                var right = points[i];
                var ratio = (temp - left.temp) / (right.temp - left.temp);
                return Math.round(left.speed + (right.speed - left.speed) * ratio);
            }
        }
        return points[points.length - 1].speed;
    }

    function expandCurve(points) {
        var sorted = points.slice().sort(function (a, b) { return a.temp - b.temp; });
        return tempPoints.map(function (temp) {
            return { temp: temp, speed: clamp(speedAt(sorted, temp), 0, 100) };
        });
    }

    function curveString(points) {
        return expandCurve(points).map(function (p) { return p.temp + ':' + p.speed; }).join(',');
    }

    function activePresetName() {
        return modePresetNames[mode] || 'balanced';
    }

    function updateCustomState() {
        var previous = customCurve;
        var current = curveString(curveData);
        customCurve = current !== curveString(parseCurveString(presets[activePresetName()]));
        if (previous !== customCurve) {
            $all('.mode-card').forEach(function (btn) {
                if (btn.getAttribute('data-mode') === 'custom') {
                    btn.classList.toggle('active', customCurve);
                } else {
                    btn.classList.toggle('active', !customCurve && parseInt(btn.getAttribute('data-mode'), 10) === mode);
                }
            });
            var modeName = $('.mode-name');
            if (modeName) modeName.textContent = customCurve ? '自定义模式' : (modeNames[mode] || modeNames[1]);
        }
    }

    function parseCurveString(raw) {
        var points = [];
        if (raw) {
            raw.split(',').forEach(function (item) {
                var parts = item.split(':');
                if (parts.length === 2) {
                    var t = parseInt(parts[0], 10);
                    var s = parseInt(parts[1], 10);
                    if (!isNaN(t) && !isNaN(s)) points.push({ temp: t, speed: clamp(s, 0, 100) });
                }
            });
        }
        return points;
    }

    function setPreset(name) {
        manualCurve = false;
        parseCurve(presets[name || modePresetNames[mode] || 'balanced']);
        $('.curve-preset').value = name || modePresetNames[mode] || 'balanced';
        drawCurve();
        updateCustomState();
    }

    function setManualCurve(percent) {
        manualCurve = true;
        manualDirty = true;
        curveData = tempPoints.map(function (t) { return { temp: t, speed: percent }; });
        drawCurve();
        updateCustomState();
    }

    function updateResponsiveLayout(width) {
        var root = $('#fancontrol-root');
        if (!root) return;

        if (!isFinite(width)) width = root.getBoundingClientRect().width;
        root.classList.add('layout-ready');
        root.classList.toggle('layout-wide', width > 1220);
        root.classList.toggle('layout-compact', width <= 1220 && width > 820);
        root.classList.toggle('layout-mobile', width <= 820);
        root.classList.toggle('layout-phone', width <= 500);
    }

    function updateFanDialSize() {
        var stage = $('.fan-stage');
        var dial = $('.fan-dial');
        var title = $('.stage-title');
        var metrics = $('.metric-row');
        var root = $('#fancontrol-root');
        if (!stage || !dial || !title || !metrics) return;

        var stageRect = stage.getBoundingClientRect();
        var titleRect = title.getBoundingClientRect();
        var metricsRect = metrics.getBoundingClientRect();
        var styles = window.getComputedStyle(stage);
        var paddingX = parseFloat(styles.paddingLeft) + parseFloat(styles.paddingRight);
        var availableWidth = stageRect.width - paddingX;
        var availableHeight = metricsRect.top - titleRect.bottom - 34;
        var mobile = root && root.classList.contains('layout-mobile');
        var phone = root && root.classList.contains('layout-phone');
        var compact = root && root.classList.contains('layout-compact');
        var maxSize = phone ? 290 : (mobile ? 340 : (compact ? 420 : 480));
        var minSize = phone ? 210 : (mobile ? 230 : 260);
        var size = Math.min(availableWidth, maxSize);

        if (!mobile && isFinite(availableHeight) && availableHeight > 0) {
            size = Math.min(size, availableHeight);
        }

        if (!isFinite(size) || size <= 0) {
            size = Math.min(availableWidth, maxSize);
        }

        size = Math.max(Math.min(size, maxSize), Math.min(minSize, availableWidth));
        var nextSize = Math.floor(size) + 'px';
        if (dial.style.getPropertyValue('--fan-dial-size') !== nextSize) {
            dial.style.setProperty('--fan-dial-size', nextSize);
        }
    }

    function refreshResponsiveLayout(observedWidth) {
        var root = $('#fancontrol-root');
        if (!root) return;
        var width = isFinite(observedWidth) ? Math.round(observedWidth) : Math.round(root.getBoundingClientRect().width);
        var dpr = window.devicePixelRatio || 1;
        if (width === lastLayoutWidth && dpr === lastLayoutDpr) return;
        lastLayoutWidth = width;
        lastLayoutDpr = dpr;
        if (layoutFrame) window.cancelAnimationFrame(layoutFrame);
        layoutFrame = window.requestAnimationFrame(function () {
            layoutFrame = 0;
            updateResponsiveLayout(width);
            updateFanDialSize();
            drawCurve(true);
        });
    }

    function handleWindowResize() {
        var dpr = window.devicePixelRatio || 1;
        if (window.ResizeObserver && dpr === lastLayoutDpr) return;
        refreshResponsiveLayout();
    }

    function handleRootResize(entries) {
        if (!entries || !entries.length) return;
        refreshResponsiveLayout(entries[0].contentRect.width);
    }

    function render() {
        $all('.mode-card').forEach(function (btn) {
            if (btn.getAttribute('data-mode') === 'custom') {
                btn.classList.toggle('active', customCurve);
            } else {
                btn.classList.toggle('active', !customCurve && parseInt(btn.getAttribute('data-mode'), 10) === mode);
            }
        });
        $('.mode-name').textContent = customCurve ? '自定义模式' : (modeNames[mode] || modeNames[1]);
        $('.manual-speed-value').textContent = (speed === '--' ? '--' : speed + '%');
        var manualInput = $('.manual-speed');
        if (manualInput) manualInput.style.setProperty('--manual-fill', (speed === '--' ? 0 : speed) + '%');
        $('.fanspeed').textContent = speed === '--' ? '--' : speed;
        $('.fanspeed-unit').textContent = speed === '--' ? '' : '%';
        $('.temperature').textContent = temp;
        $('.fan-main-label').textContent = '风扇占空比';
        var rotor = $('.rotor');
        if (rotor) {
            var outputPercent = clamp(numeric(speed, 0), 0, 100);
            /* Do not reset the CSS animation on every status poll. */
            if (lastRotorPercent !== outputPercent) {
                var seconds = outputPercent > 0 ? clamp(32 / outputPercent, 0.32, 8) : 8;
                rotor.style.animationDuration = seconds.toFixed(2) + 's';
                lastRotorPercent = outputPercent;
            }
            rotor.classList.toggle('paused', enable !== '1' || outputPercent <= 0);
            var stageEl = $('.fan-stage');
            if (stageEl) stageEl.classList.toggle('is-disabled', enable !== '1');
        }
        var enableToggle = $('.enable-toggle');
        if (enableToggle) enableToggle.checked = enable === '1';
        renderTemperatureSources();
    }

    function loadConfig() {
        return checkTakenOver(callGetConfig(uiClientId)).then(function (cfg) {
            if (!cfg || typeof cfg !== 'object') throw new Error('invalid config');
            enable = cfg.enable || '1';
            mode = typeof cfg.mode === 'undefined' ? 1 : parseInt(cfg.mode, 10);
            if (isNaN(mode) || mode < 0 || mode > 2) throw new Error('invalid mode');
            if (cfg.curve_silent) presets.quiet = cfg.curve_silent;
            if (cfg.curve_balanced) presets.balanced = cfg.curve_balanced;
            if (cfg.curve_performance) presets.performance = cfg.curve_performance;
            tempSources = normalizeTempSources(cfg.temp_sources || 'cpu');
            committedTempSources = tempSources.slice();
        });
    }

    function loadCurve(whichMode) {
        var reqMode = typeof whichMode === 'number' ? whichMode : -1;
        return checkTakenOver(callGetCurve(uiClientId, reqMode)).then(function (data) {
            if (!data || typeof data.curve !== 'string' || !parseCurveString(data.curve).length) {
                throw new Error('invalid curve');
            }
            parseCurve(data.curve);
            drawCurve();
            updateCustomState();
        });
    }

    function updateStatus() {
        if (!uiOwned || !pageActive || statusBusy || document.hidden) return Promise.resolve();
        statusBusy = true;
        return checkTakenOver(callGetStatus(uiClientId)).then(function (data) {
            var nextTemp = data.temp !== undefined && data.temp !== null ? String(data.temp) : '--';
            var nextRpm = data.rpm && data.rpm !== '--' ? String(data.rpm) : '--';
            var nextSpeed = speed;
            if (!manualDirty) {
                var parsedSpeed = parseInt(data.speed, 10);
                if (data.speed !== undefined && data.speed !== '--' && !isNaN(parsedSpeed)) {
                    nextSpeed = clamp(parsedSpeed, 0, 100);
                }
            }
            var changed = nextTemp !== temp || nextRpm !== rpm || nextSpeed !== speed;
            temp = nextTemp;
            rpm = nextRpm;
            speed = nextSpeed;
            updateTemperatureReadings(data.sources, data.control_source, data.snapshot_fresh);
            var input = $('.manual-speed');
            if (input && !manualDirty && input.value !== String(speed)) input.value = speed;
            if (changed) { render(); drawCurve(); }
        }).then(function () {
            statusBusy = false;
        }, function (err) {
            statusBusy = false;
            throw err;
        });
    }

    function saveCurve(includeConfig) {
        curveData = expandCurve(curveData);
        var reqEnable = includeConfig ? String(enable) : '';
        var reqMode = (includeConfig && !customCurve) ? String(clamp(mode, 0, 2)) : '';
        return checkTakenOver(callSetCurve(uiClientId, curveString(curveData), '', reqEnable, reqMode)).then(expectOk);
    }

    function saveTemperatureSources(previousSources) {
        if (!beginSave()) {
            tempSources = previousSources.slice();
            renderTemperatureSources();
            return Promise.resolve();
        }
        return checkTakenOver(callSetConfig(uiClientId, '', '', tempSources[0] || 'cpu')).then(expectOk).then(function (data) {
            if (data && data.temp_sources) tempSources = normalizeTempSources(data.temp_sources);
            committedTempSources = tempSources.slice();
            renderTemperatureSources();
            showToast(data && data.applied === false
                ? '温度来源已保存，但风扇服务未确认立即生效。'
                : '温度来源已保存并生效。');
        }).then(function () {
            finishSave();
        }, function () {
            tempSources = previousSources.slice();
            committedTempSources = previousSources.slice();
            renderTemperatureSources();
            finishSave();
            showToast('温度来源保存失败。');
        });
    }

    function saveCurrentCurveToPreset() {
        if (!beginSave()) return Promise.resolve();
        var select = $('.curve-preset');
        var target = select ? select.value : activePresetName();
        return checkTakenOver(callSetCurve(uiClientId, curveString(curveData), target, '', '')).then(expectOk).then(function (data) {
            presets[target] = data.curve || curveString(curveData);
            mode = typeof data.mode === 'number' ? data.mode : modePresetNames.indexOf(target);
            if (mode < 0 || mode > 2) mode = 1;
            manualCurve = false;
            manualDirty = false;
            parseCurve(presets[target]);
            if (select) select.value = target;
            updateCustomState();
            render();
            showToast('当前曲线已保存到所选预设。');
        }).then(function () {
            finishSave();
        }, function () {
            finishSave();
            showToast('保存预设失败。');
        });
    }

    function snapshotUiState() {
        return {
            enable: enable,
            mode: mode,
            speed: speed,
            manualCurve: manualCurve,
            manualDirty: manualDirty,
            customCurve: customCurve,
            curveData: curveData.map(function (pt) { return { temp: pt.temp, speed: pt.speed }; }),
            presetVal: ($('.curve-preset') && $('.curve-preset').value) || activePresetName()
        };
    }

    function restoreUiState(snap) {
        if (!snap) return;
        enable = snap.enable;
        mode = snap.mode;
        speed = snap.speed;
        manualCurve = snap.manualCurve;
        manualDirty = snap.manualDirty;
        customCurve = snap.customCurve;
        curveData = snap.curveData.map(function (pt) { return { temp: pt.temp, speed: pt.speed }; });
        var sel = $('.curve-preset');
        if (sel) sel.value = snap.presetVal;
        var input = $('.manual-speed');
        if (input && speed !== '--') input.value = speed;
        drawCurve();
        render();
    }

    function saveConfig(options) {
        options = options || {};
        var snap = options.prevState || null;
        var curveSaved = false;
        if (!beginSave()) {
            if (snap) restoreUiState(snap);
            return Promise.resolve();
        }
        return saveCurve(true).then(function (data) {
            curveSaved = true;
            if (typeof data.mode === 'number') mode = data.mode;
            if (options.syncService) {
                return checkTakenOver(callSyncService(uiClientId)).then(expectOk);
            }
            return data;
        }).then(function () {
            manualDirty = false;
            render();
            showToast(options.message || '配置已自动保存并生效。');
            scheduleStatusPolling(1000);
        }).then(function () {
            finishSave();
        }, function () {
            if (snap && !curveSaved) restoreUiState(snap);
            finishSave();
            showToast(curveSaved && options.syncService
                ? '配置已保存，但服务状态同步失败。'
                : '自动保存失败，已恢复原设置。');
        });
    }

    function curveMetrics(canvas) {
        var rect = canvas.getBoundingClientRect();
        var compact = rect.width < 420;
        return {
            width: rect.width,
            height: rect.height,
            left: compact ? 34 : 40,
            right: rect.width - (compact ? 10 : 18),
            top: compact ? 22 : 24,
            bottom: rect.height - (compact ? 48 : 54)
        };
    }

    function curvePoint(m, point) {
        return {
            x: m.left + ((point.temp - curveMinTemp) / (curveMaxTemp - curveMinTemp)) * (m.right - m.left),
            y: m.bottom - (point.speed / 100) * (m.bottom - m.top)
        };
    }

    function drawCurve(resizeOnly) {
        var canvas = document.getElementById('curveChart');
        if (!canvas || !canvas.parentElement) return;
        var rect = canvas.parentElement.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        var dpr = window.devicePixelRatio || 1;
        var pixelWidth = Math.max(1, Math.round(rect.width * dpr));
        var pixelHeight = Math.max(1, Math.round(rect.height * dpr));
        var layoutKey = pixelWidth + 'x' + pixelHeight + '@' + dpr;
        if (resizeOnly && layoutKey === lastCurveLayoutKey) return;
        lastCurveLayoutKey = layoutKey;
        if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
            canvas.width = pixelWidth;
            canvas.height = pixelHeight;
        }
        var ctx = canvas.getContext('2d');
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, rect.width, rect.height);

        var m = curveMetrics(canvas);
        var cw = m.right - m.left;
        var ch = m.bottom - m.top;
        var light = window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches;

        ctx.strokeStyle = light ? 'rgba(138, 158, 184, .26)' : 'rgba(109, 139, 183, .22)';
        ctx.lineWidth = 1;
        ctx.fillStyle = light ? 'rgba(92, 107, 129, .88)' : 'rgba(184, 203, 233, .78)';
        var root = document.getElementById('fancontrol-root');
        var chartFontFamily = root ? window.getComputedStyle(root).fontFamily :
            '"Segoe UI", "Microsoft YaHei", Arial, sans-serif';
        ctx.font = '400 ' + (rect.width < 420 ? '11px ' : '12px ') + chartFontFamily;
        ctx.textAlign = 'right';
        for (var y = 0; y <= 5; y++) {
            var yy = m.bottom - ch * y / 5;
            ctx.beginPath();
            ctx.moveTo(m.left, yy);
            ctx.lineTo(m.right, yy);
            ctx.stroke();
            ctx.fillText(String(y * 20), m.left - 10, yy + 4);
        }
        ctx.textAlign = 'center';
        var tempLabels = rect.width < 340 ? [20, 50, 80, 110] :
            (rect.width < 420 ? [20, 40, 60, 80, 110] : [20, 40, 60, 80, 100, 110]);
        for (var x = 0; x < tempLabels.length; x++) {
            var xx = m.left + ((tempLabels[x] - curveMinTemp) / (curveMaxTemp - curveMinTemp)) * cw;
            ctx.beginPath();
            ctx.moveTo(xx, m.top);
            ctx.lineTo(xx, m.bottom);
            ctx.stroke();
            ctx.fillText(String(tempLabels[x]), xx, m.bottom + 24);
        }

        ctx.fillStyle = light ? 'rgba(82, 98, 122, .92)' : 'rgba(184, 203, 233, .9)';
        ctx.textAlign = 'left';
        ctx.fillText('风扇转速 (%)', 0, 14);
        ctx.textAlign = 'right';
        ctx.fillText('温度 (°C)', m.right, rect.height - 6);

        var pts = curveData.map(function (p) { return curvePoint(m, p); });
        if (pts.length > 1) {
            var fill = ctx.createLinearGradient(0, m.top, 0, m.bottom);
            fill.addColorStop(0, light ? 'rgba(22, 135, 255, .24)' : 'rgba(36, 144, 255, .5)');
            fill.addColorStop(1, light ? 'rgba(22, 135, 255, .04)' : 'rgba(36, 144, 255, .05)');
            ctx.beginPath();
            ctx.moveTo(pts[0].x, m.bottom);
            pts.forEach(function (p) { ctx.lineTo(p.x, p.y); });
            ctx.lineTo(pts[pts.length - 1].x, m.bottom);
            ctx.closePath();
            ctx.fillStyle = fill;
            ctx.fill();

            ctx.beginPath();
            pts.forEach(function (p, i) { i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y); });
            ctx.strokeStyle = '#1687ff';
            ctx.shadowColor = '#26b7ff';
            ctx.shadowBlur = 14;
            ctx.lineWidth = 3;
            ctx.stroke();
            ctx.shadowBlur = 0;
        }

        var activeIdx = draggingIdx !== -1 ? draggingIdx : hoverIdx;
        if (activeIdx >= 0 && activeIdx < pts.length) {
            var ap = pts[activeIdx];
            ctx.save();
            ctx.strokeStyle = light ? 'rgba(22, 135, 255, .38)' : 'rgba(92, 184, 255, .42)';
            ctx.lineWidth = 1;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(ap.x, m.top);
            ctx.lineTo(ap.x, m.bottom);
            ctx.stroke();
            ctx.restore();
        }

        // Live operating point on curve
        var liveTemp = parseFloat(temp);
        var liveSpeed = parseFloat(speed);
        if (isFinite(liveTemp) && isFinite(liveSpeed) && enable === '1') {
            var lp = curvePoint(m, {
                temp: clamp(liveTemp, curveMinTemp, curveMaxTemp),
                speed: clamp(liveSpeed, 0, 100)
            });
            ctx.save();
            ctx.beginPath();
            ctx.arc(lp.x, lp.y, 9, 0, Math.PI * 2);
            ctx.fillStyle = 'rgba(34, 211, 238, .22)';
            ctx.fill();
            ctx.beginPath();
            ctx.arc(lp.x, lp.y, 4.5, 0, Math.PI * 2);
            ctx.fillStyle = '#22d3ee';
            ctx.fill();
            ctx.strokeStyle = light ? '#0b3b5b' : '#ecfeff';
            ctx.lineWidth = 1.5;
            ctx.stroke();
            ctx.restore();
        }

        pts.forEach(function (p, i) {
            var isAct = i === activeIdx;
            ctx.beginPath();
            ctx.arc(p.x, p.y, i === draggingIdx ? 7.5 : (isAct ? 6.5 : 5), 0, Math.PI * 2);
            ctx.fillStyle = isAct ? '#ffffff' : '#ecf7ff';
            ctx.fill();
            ctx.strokeStyle = isAct ? '#0ea5e9' : '#1687ff';
            ctx.lineWidth = isAct ? 2.5 : 2;
            ctx.stroke();
        });

        // Node tooltip bubble when hovering or dragging
        if (activeIdx >= 0 && activeIdx < curveData.length && activeIdx < pts.length) {
            var tp = curveData[activeIdx];
            var pp = pts[activeIdx];
            var label = tp.temp + '°C · ' + tp.speed + '%';
            ctx.save();
            ctx.font = '600 12px ' + chartFontFamily;
            var tw = ctx.measureText(label).width;
            var bw = tw + 16;
            var bh = 24;
            var bx = clamp(pp.x - bw / 2, m.left, m.right - bw);
            var by = pp.y - bh - 12;
            if (by < 2) by = pp.y + 12;
            var r = 6;
            ctx.beginPath();
            ctx.moveTo(bx + r, by);
            ctx.lineTo(bx + bw - r, by);
            ctx.quadraticCurveTo(bx + bw, by, bx + bw, by + r);
            ctx.lineTo(bx + bw, by + bh - r);
            ctx.quadraticCurveTo(bx + bw, by + bh, bx + bw - r, by + bh);
            ctx.lineTo(bx + r, by + bh);
            ctx.quadraticCurveTo(bx, by + bh, bx, by + bh - r);
            ctx.lineTo(bx, by + r);
            ctx.quadraticCurveTo(bx, by, bx + r, by);
            ctx.closePath();
            ctx.fillStyle = light ? 'rgba(20, 33, 52, .92)' : 'rgba(15, 29, 49, .95)';
            ctx.fill();
            ctx.strokeStyle = 'rgba(56, 189, 248, .55)';
            ctx.lineWidth = 1;
            ctx.stroke();
            ctx.fillStyle = '#f8fafc';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(label, bx + bw / 2, by + bh / 2 + 0.5);
            ctx.restore();
        }
    }

    function nearestCurveNode(canvas, clientX, clientY, requireTouchHit) {
        var rect = canvas.getBoundingClientRect();
        var m = curveMetrics(canvas);
        var x = clientX - rect.left;
        var y = clientY - rect.top;
        if (x < m.left || x > m.right || y < m.top || y > m.bottom) return -1;

        var best = -1;
        var bestDist = 99999;
        curveData.forEach(function (point, i) {
            var p = curvePoint(m, point);
            var dx = p.x - x;
            var dy = p.y - y;
            var dist = requireTouchHit ? Math.sqrt(dx * dx + dy * dy) : Math.abs(dx);
            if (dist < bestDist) {
                bestDist = dist;
                best = i;
            }
        });
        return requireTouchHit && bestDist > 28 ? -1 : best;
    }

    function updateCurveNode(canvas, idx, clientY) {
        if (idx < 0 || idx >= curveData.length) return false;
        var rect = canvas.getBoundingClientRect();
        var m = curveMetrics(canvas);
        var y = clamp(clientY - rect.top, m.top, m.bottom);
        var nextSpeed = Math.round((m.bottom - y) / (m.bottom - m.top) * 100);
        if (curveData[idx].speed === nextSpeed) return false;
        curveData[idx].speed = nextSpeed;
        manualCurve = false;
        drawCurve();
        updateCustomState();
        return true;
    }

    function touchById(list, identifier) {
        for (var i = 0; i < list.length; i++) {
            if (list[i].identifier === identifier) return list[i];
        }
        return null;
    }

    function bind() {
        var sourceSelect = $('.temperature-source-select');
        if (sourceSelect) {
            sourceSelect.addEventListener('change', function () {
                if (!pageReady || saveBusy) {
                    renderTemperatureSources();
                    return;
                }
                var selected = String(sourceSelect.value || '').toLowerCase();
                if (tempSourceKeys.indexOf(selected) === -1) {
                    renderTemperatureSources();
                    return;
                }
                var previousSources = committedTempSources.slice();
                tempSources = [selected];
                renderTemperatureSources();
                saveTemperatureSources(previousSources);
            });
        }

        $all('.mode-card').forEach(function (btn) {
            btn.addEventListener('click', function () {
                if (!pageReady || saveBusy) return;
                if (btn.getAttribute('data-mode') === 'custom') {
                    showToast('拖动曲线节点或使用手动控制后，会显示为自定义模式');
                    return;
                }
                var prevSnap = snapshotUiState();
                var nextMode = parseInt(btn.getAttribute('data-mode'), 10);
                mode = nextMode;
                manualCurve = false;
                manualDirty = false;
                customCurve = false;
                setPreset(activePresetName());
                render();
                saveConfig({ message: '模式已自动保存并生效。', prevState: prevSnap });
            });
        });

        $('.manual-speed').addEventListener('input', function () {
            if (!pageReady || saveBusy) return;
            speed = parseInt(this.value, 10);
            setManualCurve(speed);
            render();
        });
        $('.manual-speed').addEventListener('change', function () {
            if (!pageReady || saveBusy || !manualDirty) return;
            saveConfig({ message: '手动转速已自动保存并生效。' });
        });
        $('.enable-toggle').addEventListener('change', function () {
            if (!pageReady || saveBusy) return;
            var prevSnap = snapshotUiState();
            enable = this.checked ? '1' : '0';
            render();
            saveConfig({
                syncService: true,
                prevState: prevSnap,
                message: enable === '1' ? '风扇控制已启用并保存。' : '风扇已关闭并保存。'
            });
        });
        $('.reset-curve').addEventListener('click', function () {
            if (!pageReady || saveBusy) return;
            var prevSnap = snapshotUiState();
            setPreset(activePresetName());
            render();
            saveConfig({ message: '当前曲线已恢复并自动保存。', prevState: prevSnap });
        });
        $('.reset-btn').addEventListener('click', function () {
            if (!pageReady || saveBusy) return;
            var prevSnap = snapshotUiState();
            manualCurve = false;
            manualDirty = false;
            setPreset(activePresetName());
            render();
            saveConfig({ message: '默认曲线已恢复并自动保存。', prevState: prevSnap });
        });
        $('.save-preset-btn').addEventListener('click', saveCurrentCurveToPreset);

        var canvas = document.getElementById('curveChart');
        canvas.addEventListener('mousemove', function (ev) {
            if (!pageReady || saveBusy || draggingIdx !== -1) return;
            var nextHover = nearestCurveNode(canvas, ev.clientX, ev.clientY);
            if (nextHover !== hoverIdx) {
                hoverIdx = nextHover;
                canvas.style.cursor = hoverIdx !== -1 ? 'grab' : '';
                drawCurve();
            }
        });
        canvas.addEventListener('mouseleave', function () {
            if (draggingIdx === -1 && hoverIdx !== -1) {
                hoverIdx = -1;
                canvas.style.cursor = '';
                drawCurve();
            }
        });
        canvas.addEventListener('mousedown', function (ev) {
            if (!pageReady || saveBusy) return;
            curveEditDirty = false;
            draggingIdx = nearestCurveNode(canvas, ev.clientX, ev.clientY);
            if (draggingIdx !== -1) {
                hoverIdx = draggingIdx;
                canvas.style.cursor = 'grabbing';
                curveEditDirty = updateCurveNode(canvas, draggingIdx, ev.clientY) || curveEditDirty;
            }
            ev.preventDefault();
        });
        onWindowMouseMove = function (ev) {
            if (!isViewMounted()) {
                cleanupView();
                return;
            }
            if (!pageReady || saveBusy) return;
            if (draggingIdx !== -1) {
                curveEditDirty = updateCurveNode(canvas, draggingIdx, ev.clientY) || curveEditDirty;
            }
        };
        onWindowMouseUp = function () {
            if (!isViewMounted()) {
                cleanupView();
                return;
            }
            var shouldSave = draggingIdx !== -1 && curveEditDirty;
            draggingIdx = -1;
            curveEditDirty = false;
            canvas.style.cursor = hoverIdx !== -1 ? 'grab' : '';
            drawCurve();
            if (shouldSave) saveConfig({ message: '温控曲线已自动保存并生效。' });
        };
        window.addEventListener('mousemove', onWindowMouseMove);
        window.addEventListener('mouseup', onWindowMouseUp);
        canvas.addEventListener('touchstart', function (ev) {
            if (!pageReady || saveBusy) return;
            if (activeTouchId !== null || !ev.changedTouches.length) return;
            var touch = ev.changedTouches[0];
            curveEditDirty = false;
            draggingIdx = nearestCurveNode(canvas, touch.clientX, touch.clientY, true);
            if (draggingIdx !== -1) {
                activeTouchId = touch.identifier;
                curveEditDirty = updateCurveNode(canvas, draggingIdx, touch.clientY) || curveEditDirty;
                ev.preventDefault();
            }
        }, { passive: false });
        canvas.addEventListener('touchmove', function (ev) {
            if (!pageReady || saveBusy) return;
            var touch = activeTouchId === null ? null : touchById(ev.touches, activeTouchId);
            if (draggingIdx !== -1 && touch) {
                curveEditDirty = updateCurveNode(canvas, draggingIdx, touch.clientY) || curveEditDirty;
                ev.preventDefault();
            }
        }, { passive: false });
        canvas.addEventListener('touchend', function (ev) {
            if (activeTouchId !== null && !touchById(ev.changedTouches, activeTouchId)) return;
            var shouldSave = draggingIdx !== -1 && curveEditDirty;
            activeTouchId = null;
            draggingIdx = -1;
            curveEditDirty = false;
            drawCurve();
            if (shouldSave) saveConfig({ message: '温控曲线已自动保存并生效。' });
        });
        canvas.addEventListener('touchcancel', function () {
            var shouldSave = draggingIdx !== -1 && curveEditDirty;
            activeTouchId = null;
            draggingIdx = -1;
            curveEditDirty = false;
            drawCurve();
            if (shouldSave) saveConfig({ message: '温控曲线已自动保存并生效。' });
        });
        window.addEventListener('resize', handleWindowResize);

        if (window.ResizeObserver) {
            layoutObserver = new ResizeObserver(handleRootResize);
            layoutObserver.observe($('#fancontrol-root'));
        }

        var root = $('#fancontrol-root');
        var rotor = $('.rotor');
        var dial = $('.fan-dial');
        onWindowScroll = function () {
            if (!isViewMounted()) {
                cleanupView();
                return;
            }
            if (!root) return;
            root.classList.add('is-scrolling');
            if (scrollPauseTimer) window.clearTimeout(scrollPauseTimer);
            scrollPauseTimer = window.setTimeout(function () {
                root.classList.remove('is-scrolling');
            }, 160);
        };
        window.addEventListener('scroll', onWindowScroll, { passive: true });

        if (window.IntersectionObserver && rotor && dial) {
            rotorObserver = new IntersectionObserver(function (entries) {
                if (entries.length) rotor.classList.toggle('offscreen', !entries[0].isIntersecting);
            }, { rootMargin: '80px' });
            rotorObserver.observe(dial);
        }

        onVisibilityChange = function () {
            if (!isViewMounted()) {
                cleanupView();
                return;
            }
            if (root) root.classList.toggle('page-hidden', document.hidden);
            if (document.hidden) {
                stopStatusPolling();
            } else if (uiOwned) {
                startStatusPolling();
            }
        };
        onPageHide = function () {
            pageActive = false;
            stopStatusPolling();
        };
        onPageShow = function () {
            if (!isViewMounted()) {
                cleanupView();
                return;
            }
            pageActive = true;
            if (uiOwned) startStatusPolling();
        };
        document.addEventListener('visibilitychange', onVisibilityChange);
        window.addEventListener('pagehide', onPageHide);
        window.addEventListener('pageshow', onPageShow);
    }

    var onWindowMouseMove = null;
    var onWindowMouseUp = null;
    var onWindowScroll = null;
    var onVisibilityChange = null;
    var onPageHide = null;
    var onPageShow = null;
    var viewCleaned = false;

    function cleanupView() {
        if (viewCleaned) return;
        viewCleaned = true;
        pageActive = false;
        uiOwned = false;
        stopStatusPolling();
        if (takeoverTimer) {
            window.clearTimeout(takeoverTimer);
            takeoverTimer = 0;
        }
        if (scrollPauseTimer) {
            window.clearTimeout(scrollPauseTimer);
            scrollPauseTimer = 0;
        }
        if (showToast.timer) {
            window.clearTimeout(showToast.timer);
            showToast.timer = 0;
        }
        if (layoutFrame) {
            window.cancelAnimationFrame(layoutFrame);
            layoutFrame = 0;
        }
        if (layoutObserver) {
            layoutObserver.disconnect();
            layoutObserver = null;
        }
        if (rotorObserver) {
            rotorObserver.disconnect();
            rotorObserver = null;
        }
        window.removeEventListener('resize', handleWindowResize);
        if (onWindowMouseMove) {
            window.removeEventListener('mousemove', onWindowMouseMove);
            onWindowMouseMove = null;
        }
        if (onWindowMouseUp) {
            window.removeEventListener('mouseup', onWindowMouseUp);
            onWindowMouseUp = null;
        }
        if (onWindowScroll) window.removeEventListener('scroll', onWindowScroll);
        if (onVisibilityChange) document.removeEventListener('visibilitychange', onVisibilityChange);
        if (onPageHide) window.removeEventListener('pagehide', onPageHide);
        if (onPageShow) window.removeEventListener('pageshow', onPageShow);
    }

    function initFanControl() {
        bind();
        updateSaveButtons();
        refreshResponsiveLayout();
        claimUi().then(loadConfig).then(function () {
            $('.curve-preset').value = modePresetNames[mode] || 'balanced';
            return loadCurve(-1);
        }).then(function () {
            pageReady = true;
            updateSaveButtons();
            render();
            startStatusPolling();
        }, function () {
            pageReady = false;
            updateSaveButtons();
            if (uiOwned) {
                stopStatusPolling();
                showToast('读取风扇配置失败，保存功能已禁用，请刷新重试。');
            } else if (!takeoverTimer) {
                showToast('无法取得风扇页面独占控制权。');
            }
        });
    }

	initFanControl();
}

return view.extend({
	handleSave: null,
	handleSaveApply: null,
	handleReset: null,

	render: function() {
		ensureFanCss();
		var wrapper = E('div', {});
		wrapper.innerHTML = "<h2 class=\"fancontrol-page-title\"><a id=\"content\" name=\"content\">风扇控制中心</a></h2>\n<div class=\"cbi-map-descr fancontrol-page-description\">智能调节 · 高效散热 · 稳定运行</div>\n\n<div id=\"fancontrol-root\" class=\"fan-shell\">\n    <svg class=\"fan-icon-sprite\" aria-hidden=\"true\">\n        <symbol id=\"fc-icon-leaf\" viewBox=\"0 0 1024 1024\"><path d=\"M226.688 807.104s344.832 24.768 465.28-114.624c120.32-139.456 81.28-291.2 133.312-443.072 52.096-151.808 185.472-241.664 198.464-241.664 13.056 0-520.512-49.6-744.96 102.208C181.12 175.04 103.04 240.128 83.456 398.144c-19.52 158.016 61.824 334.592 32.512 461.632C86.784 986.88 64 1011.584 64 1011.584L129.088 1024s52.032-77.44 52.032-176.64c0-99.136 12.992-291.2 198.464-467.84s318.848-201.344 318.848-201.344-172.416 61.952-305.856 229.248C259.2 574.72 226.688 807.104 226.688 807.104z\"/></symbol>\n        <symbol id=\"fc-icon-balance\" viewBox=\"0 0 1204 1024\"><path d=\"M1024.060235 119.808c-241.543529 1.867294-362.556235 1.867294-362.857411 0C661.202824 65.656471 604.16 0 604.16 0s-62.042353 63.126588-62.042353 119.808H180.464941L0.120471 485.315765c0 111.435294 80.715294 239.375059 205.824 239.375059 127.879529 0 213.232941-127.698824 213.353411-238.832942V485.496471L242.386824 181.488941l299.851294 58.548706V904.131765h-229.496471c-93.364706 0-132.336941 34.635294-132.336941 119.92847H1024c0-73.246118-37.948235-119.868235-132.397176-119.868235h-230.460236V239.977412l300.875294-58.608941-176.971294 303.887058c-0.180706 111.314824 88.425412 239.375059 213.654588 239.375059 127.879529 0 205.824-127.879529 205.944471-239.073882l-180.645647-365.808941zM542.177882 301.176471h120.470589v120.470588h-120.470589V301.176471zM361.592471 481.882353H61.921882L206.004706 217.449412 361.532235 481.882353z m485.616941 0l151.552-264.432941L1145.193412 481.882353h-298.044236z\"/><path d=\"M513.084235 783.058824h179.501177a90.352941 90.352941 0 0 1 90.352941 90.352941v60.235294a90.352941 90.352941 0 0 1-90.352941 90.352941h-179.501177a90.352941 90.352941 0 0 1-90.352941-90.352941v-60.235294a90.352941 90.352941 0 0 1 90.352941-90.352941zM479.352471 361.411765h247.265882l-63.909647 120.470588h-120.470588z\"/></symbol>\n        <symbol id=\"fc-icon-gauge\" viewBox=\"0 0 1280 1024\"><path d=\"M640.00224 256m-64 0a64 64 0 1 0 128 0 64 64 0 1 0-128 0Z\"/><path d=\"M1024.00224 640m-64 0a64 64 0 1 0 128 0 64 64 0 1 0-128 0Z\"/><path d=\"M256.00224 640m-64 0a64 64 0 1 0 128 0 64 64 0 1 0-128 0Z\"/><path d=\"M323.20224 323.2a64 64 0 1 0 90.56 0 64 64 0 0 0-90.56 0zM956.80224 323.2a64 64 0 1 0 0 90.56 64 64 0 0 0 0-90.56z\"/><path d=\"M1092.48224 187.52A640 640 0 0 0 0.00224 640a634.88 634.88 0 0 0 128 384l91.52-91.52A512 512 0 0 1 1001.92224 278.08a512 512 0 0 1 58.24 654.4L1152.00224 1024a640 640 0 0 0-59.52-836.48z\"/><path d=\"M556.80224 752a96 96 0 0 0 166.4 96c26.56-45.76 92.8-352 92.8-352s-232.64 210.24-259.2 256z\"/></symbol>\n        <symbol id=\"fc-icon-custom\" viewBox=\"0 0 1024 1024\"><path d=\"M641.6 233.6c30.4-52.8 11.2-120-41.6-148.8L560 64c-49.6-27.2-112-9.6-142.4 38.4l-80 131.2 224 134.4 80-134.4zM580.8 672c0 38.4 30.4 68.8 67.2 68.8H896c36.8 0 67.2-30.4 67.2-68.8s-30.4-68.8-67.2-68.8H648c-36.8 0-67.2 30.4-67.2 68.8z m316.8 137.6H452.8c-36.8 0-67.2 30.4-67.2 68.8s30.4 68.8 67.2 68.8h444.8c36.8 0 67.2-30.4 67.2-68.8s-30.4-68.8-67.2-68.8zM310.4 284.8L64 721.6l-4.8 236.8c0 11.2 11.2 17.6 20.8 12.8L286.4 848l251.2-435.2-227.2-128z\"/></symbol>\n        <symbol id=\"fc-icon-temp\" viewBox=\"0 0 1027 1024\"><path d=\"M531.751382 832.037051a238.525551 238.525551 0 0 1 87.089311-266.54934v-398.800063A139.79559 139.79559 0 0 1 758.528499 26.94595a139.687806 139.687806 0 0 1 139.687805 139.741698v398.800063a238.040524 238.040524 0 0 1 87.143203 266.54934 238.363876 238.363876 0 0 1-226.777117 165.016999 238.471659 238.471659 0 0 1-226.831008-165.016999z m185.603705-443.422557v262.561339a115.113099 115.113099 0 0 0-71.73012 128.262723 115.274775 115.274775 0 0 0 112.84964 94.203042 115.274775 115.274775 0 0 0 112.849639-94.203042 115.059207 115.059207 0 0 0-71.676227-128.262723V388.614494a41.281196 41.281196 0 0 0-41.173412-41.173412 41.227304 41.227304 0 0 0-41.11952 41.227304z m-555.086575 468.859534a32.766275 32.766275 0 0 1 0-46.562602l52.275144-52.275144a32.766275 32.766275 0 0 1 46.562602 0 32.874059 32.874059 0 0 1 0 46.400927l-52.43682 52.436819a32.820167 32.820167 0 0 1-23.227409 9.592758 32.874059 32.874059 0 0 1-22.957949-9.700542z m63.700226-379.776223a312.573022 312.573022 0 0 1 310.525131-278.082206c11.101731 0 22.365139 0.754487 33.46687 1.832325a113.172991 113.172991 0 0 0-0.646703 14.604705v314.998158a295.543182 295.543182 0 0 0-101.101205 285.627072 312.573022 312.573022 0 0 1-242.082417-339.087837z m-166.364296 67.257092a32.820167 32.820167 0 0 1-32.820167-32.820167 32.874059 32.874059 0 0 1 32.820167-32.981843H133.651913a32.981843 32.981843 0 0 1 32.820167 32.981843 32.874059 32.874059 0 0 1-32.820167 32.820167z m154.939214-287.728856l-52.275144-52.275144a32.766275 32.766275 0 0 1 0-46.562602 32.874059 32.874059 0 0 1 46.400926 0l52.43682 52.436819a32.874059 32.874059 0 0 1 0 46.400927 32.981843 32.981843 0 0 1-23.335193 9.754434 32.33514 32.33514 0 0 1-23.011842-9.862218z m264.070312-123.304668V59.873901a32.927951 32.927951 0 0 1 32.981843-32.820167 32.874059 32.874059 0 0 1 32.820167 32.820167v74.047472a32.874059 32.874059 0 0 1-32.820167 32.820167 32.927951 32.927951 0 0 1-32.6046-33.035735z\"/></symbol>\n        <symbol id=\"fc-icon-fan\" viewBox=\"0 0 1024 1024\"><path d=\"M682.692918 457.305781a176.939915 176.939915 0 0 0-34.397983-61.59397c71.745966-90.194957 209.0939-74.397964 294.589859-47.601978 59.644971 18.702991 98.894953-50.491976 72.995965-99.991952-20.84799-39.999981-46.796978-78.101963-78.097963-113.499945C900.435814 92.219956 858.185834 56.821973 812.489856 28.422986c-71.597966-44.694979-161.343923-35.999983-223.093893 21.60199-84.14496 78.499962-128.644938 184.093912-132.093937 291.288861-22.851989 7.296997-43.749979 19.101991-61.59797 34.397983-90.194957-71.796966-74.347964-209.0939-47.499978-294.585859 18.651991-59.702971-50.546976-98.897953-100.046952-72.999965-39.995981 20.79699-78.144963 46.796978-113.491945 77.999963-42.35098 37.398982-77.795963 79.695962-106.24495 125.39094-44.698979 71.601966-35.999983 161.296923 21.64799 223.093893 78.444962 84.09396 184.042912 128.593938 291.237861 132.093937 7.347996 22.796989 19.147991 43.694979 34.397983 61.59397-71.745966 90.202957-209.0939 74.304964-294.589859 47.499978-59.647971-18.694991-98.894953 50.499976-72.995965 99.999952 20.84799 39.999981 46.796978 78.194963 78.097963 113.491945 37.347982 42.39798 79.597962 77.796963 125.29294 106.29695 71.597966 44.694979 161.343923 35.999983 223.093893-21.69499 84.09796-78.397962 128.644938-184.093912 132.093937-291.194861 22.851989-7.397996 43.800979-19.093991 61.64797-34.397983 90.144957 71.796966 74.296964 209.0939 47.448978 294.593859-18.651991 59.593971 50.546976 98.890953 100.046952 72.991965 39.995981-20.89799 78.144963-46.796978 113.491945-78.093963 42.39798-37.397982 77.796963-79.593962 106.24595-125.29694 44.698979-71.694966 35.999983-161.390923-21.64799-223.093893-78.444962-84.09496-184.041912-128.688938-291.237861-132.094937zM511.998 614.399706c-56.546973 0-102.394951-45.897978-102.394951-102.390951 0-56.601973 45.847978-102.397951 102.394951-102.397951 56.550973 0 102.448951 45.796978 102.448951 102.397951 0 56.492973-45.897978 102.390951-102.448951 102.390951z\"/></symbol>\n        <symbol id=\"fc-icon-chart\" viewBox=\"0 0 1024 1024\"><path d=\"M405.35948693 607.32192747c8.0849376-1.38733013 15.34904747-5.75998613 20.3515136-12.266576l124.02798614-160.73930027 151.25611733 109.3054752c7.72473387 5.58970773 17.49389653 7.55336427 26.76423253 5.31245973 9.26706133-2.19833493 17.12714453-8.3207072 21.51289814-16.7887712L952.10080107 141.0348576c8.3316224-16.0629056 2.06080213-35.8370016-14.00428694-44.168624-16.074912-8.32834773-35.8271776-2.04552107-44.16971626 14.00646933L708.59103787 468.25488747l-146.2121728-105.6586848c-14.31427947-10.32365867-34.30340693-7.48787307-45.1302592 6.54915946l-135.63091414 175.80127574-188.99565013 32.7468896L192.62204267 264.74411733c0-16.1698752-13.09831893-29.2692864-29.26819414-29.2692864-16.1600512 0-29.2583712 13.0994112-29.2583712 29.2692864l0 568.465968c0 16.168784 13.0994112 29.26819413 29.2583712 29.26819414l759.659952 0 0-29.26819414 0-29.26819413L923.01379947 316.58071573 798.1115008 557.46644907c-11.75574187 22.65572587-32.7774528 39.08101867-57.6839072 44.9698048-6.45310507 1.57834773-13.36574293 2.38826027-20.2761984 2.38826026-18.57014187 0-36.3511104-5.75889493-51.41199467-16.6403232l-108.00546666-78.07471573-91.47429654 118.56380373c-13.39630613 17.45023573-32.81893013 29.1404864-54.59925226 32.8964288l-222.03834347 38.44138454 0-55.83049494L405.35948693 607.32192747z\"/></symbol>\n    </svg>\n\n    <div class=\"fan-grid\">\n        <section class=\"panel mode-panel\">\n            <div class=\"panel-title\">风扇模式</div>\n            <button class=\"mode-card\" data-mode=\"0\">\n                <span class=\"mode-icon leaf\"><svg><use href=\"#fc-icon-leaf\"></use></svg></span>\n                <span><strong>静音模式</strong><small><span class=\"marquee-track\"><span>低噪运行 · 节能静音</span><span aria-hidden=\"true\">低噪运行 · 节能静音</span></span></small></span>\n            </button>\n            <button class=\"mode-card\" data-mode=\"1\">\n                <span class=\"mode-icon balance\"><svg><use href=\"#fc-icon-balance\"></use></svg></span>\n                <span><strong>均衡模式</strong><small><span class=\"marquee-track\"><span>平衡性能 · 静音体验</span><span aria-hidden=\"true\">平衡性能 · 静音体验</span></span></small></span>\n            </button>\n            <button class=\"mode-card\" data-mode=\"2\">\n                <span class=\"mode-icon gauge\"><svg><use href=\"#fc-icon-gauge\"></use></svg></span>\n                <span><strong>性能模式</strong><small><span class=\"marquee-track\"><span>强劲散热 · 极速响应</span><span aria-hidden=\"true\">强劲散热 · 极速响应</span></span></small></span>\n            </button>\n            <button class=\"mode-card custom-card\" data-mode=\"custom\">\n                <span class=\"mode-icon sliders\"><svg><use href=\"#fc-icon-custom\"></use></svg></span>\n                <span><strong>自定义模式</strong><small><span class=\"marquee-track\"><span>当前曲线已手动调整</span><span aria-hidden=\"true\">当前曲线已手动调整</span></span></small></span>\n            </button>\n\n            <div class=\"manual-box\">\n                <div class=\"section-title\">手动控制</div>\n                <label>\n                    <span>风扇占空比</span>\n                    <b class=\"manual-speed-value\">65%</b>\n                    <input class=\"manual-speed\" type=\"range\" min=\"0\" max=\"100\" value=\"65\" style=\"--manual-fill: 65%;\">\n                    <em><span>0%</span><span>100%</span></em>\n                </label>\n                <button class=\"ghost-btn reset-btn\">恢复默认设置</button>\n            </div>\n        </section>\n\n        <section class=\"panel fan-stage\">\n            <div class=\"panel-title stage-title\" aria-hidden=\"true\"></div>\n            <div class=\"fan-dial\">\n                <div class=\"dial-rings\"></div>\n                <div class=\"rotor paused\">\n                    <span></span><span></span><span></span><span></span><span></span>\n                    <span></span><span></span><span></span><span></span>\n                    <i></i>\n                </div>\n            </div>\n            <div class=\"metric-row\">\n                <div class=\"metric\">\n                    <span class=\"metric-icon temp\"><svg><use href=\"#fc-icon-temp\"></use></svg></span>\n                    <small>控制温度</small>\n                    <strong><span class=\"temperature\">--</span><em>°C</em></strong>\n                </div>\n                <div class=\"metric\">\n                    <span class=\"metric-icon fan\"><svg><use href=\"#fc-icon-fan\"></use></svg></span>\n                    <small class=\"fan-main-label\">风扇占空比</small>\n                    <strong><span class=\"fanspeed\">--</span><em class=\"fanspeed-unit\">%</em></strong>\n                </div>\n                <div class=\"metric\">\n                    <span class=\"metric-icon pulse\"><svg><use href=\"#fc-icon-chart\"></use></svg></span>\n                    <small>当前模式</small>\n                    <strong class=\"mode-name\">均衡模式</strong>\n                </div>\n            </div>\n        </section>\n\n        <section class=\"side-stack\">\n            <div class=\"panel curve-panel\">\n                <div class=\"panel-heading\">\n                    <div class=\"panel-title\">温度-转速曲线</div>\n                    <button class=\"mini-btn reset-curve\">重置</button>\n                </div>\n                <div class=\"curve-wrap\">\n                    <canvas id=\"curveChart\" aria-label=\"温度-转速曲线\"></canvas>\n                </div>\n                <p class=\"hint\">当前模式下可直接拖动节点微调曲线；手动控制会保存为全温区相同占空比。</p>\n                <div class=\"preset-row\">\n                    <label>\n                        <span>要替换的预设</span>\n                        <select class=\"curve-preset\">\n                            <option value=\"performance\">性能预设</option>\n                            <option value=\"balanced\">均衡预设</option>\n                            <option value=\"quiet\">静音预设</option>\n                        </select>\n                    </label>\n                    <button class=\"outline-btn save-preset-btn\">用当前曲线覆盖所选预设</button>\n                </div>\n            </div>\n\n            <div class=\"panel fan-toolbar control-panel\">\n                <div class=\"control-split\">\n                    <div class=\"control-half source-half\">\n                        <div class=\"control-heading\">\n                            <div class=\"section-title\">温度来源</div>\n                        </div>\n                        <select class=\"temperature-source-select\" aria-label=\"选择温度来源\" disabled>\n                            <option value=\"cpu\" disabled>处理器</option>\n                            <option value=\"phy\" hidden disabled>网口 PHY</option>\n                            <option value=\"nvme0\" hidden disabled>NVMe 0</option>\n                            <option value=\"nvme1\" hidden disabled>NVMe 1</option>\n                        </select>\n                    </div>\n\n                    <div class=\"control-half switch-half\">\n                        <div class=\"control-heading\">\n                            <div class=\"section-title\">控制开关</div>\n                            <label class=\"enable-switch\">\n                                <input class=\"enable-toggle\" type=\"checkbox\" aria-label=\"启用风扇控制\">\n                                <span class=\"switch-track\"><i></i></span>\n                            </label>\n                        </div>\n                        <p>所有设置在操作完成后自动保存并立即生效，断电后仍会保留。</p>\n                    </div>\n                </div>\n\n            </div>\n        </section>\n    </div>\n\n</div>\n\n<div class=\"fan-toast\" role=\"status\"></div>";
		(function waitMount(tries) {
			if (wrapper.isConnected || tries >= 20) {
				bootFanControl();
				return;
			}
			window.setTimeout(function() { waitMount(tries + 1); }, 30);
		})(0);
		return wrapper;
	}
});
