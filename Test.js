/**
 * IPTV for Lampa 3.3.5 (Compact)
 */
(function () {
    'use strict';

    if (!window.Lampa || !window.$ || window.plugin_iptv_player_335_ready) return;
    window.plugin_iptv_player_335_ready = true;

    var ICON = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="6" width="18" height="13" rx="2"/><path d="M8 2l4 4 4-4"/></svg>';
    var EPG_URL = 'https://iptv-epg-proxy.unclezhenya24.workers.dev/epg.xml';

    var CACHE_LIMIT = 2000000, CACHE_TTL = 86400000;
    var EPG_TTL = 21600000, EPG_CACHE_LIMIT = 1500000, BATCH_SIZE = 40;
    var EPG_HISTORY = 86400000, EPG_FUTURE = 43200000;
    var EPG_LIMITS = [30, 20, 12, 8, 5, 3, 1];
    var EPG_KEY = 'iptv_33_epg_cache';

    var STATE = {
        channels: [], groupOrder: [], loaded: false, loadedId: null,
        epg: null, epgLoading: false, epgWaiters: [], epgForcePending: false, epgStats: null,
        current: null, playlist: [], playlistIndex: -1,
        activeGroup: null, panelFocus: 'channels', started: false,
        fullscreenIptv: false, iptvKeyHandler: null, destroyHookAdded: false
    };

    var groupPositions = Object.create(null);

    /* ================= HELPERS ================= */

    function esc(s) {
        return String(s == null ? '' : s).replace(/[&<>"']/g, function (m) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m];
        });
    }

    function noty(t) { try { Lampa.Noty.show(t); } catch (e) {} }
    function sget(k, d) { try { var v = Lampa.Storage.get(k, d); return v == null ? d : v; } catch (e) { return d; } }
    function sset(k, v) { try { Lampa.Storage.set(k, v); } catch (e) {} }
    function toSet(arr) { var o = Object.create(null); (Array.isArray(arr) ? arr : []).forEach(function (x) { o[x] = true; }); return o; }
    function pad(n) { return n < 10 ? '0' + n : '' + n; }
    function fmtTime(t) { var d = new Date(t); return pad(d.getHours()) + ':' + pad(d.getMinutes()); }
    function norm(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9а-яёіїєґ]+/g, ''); }
    function cap(re, txt) { var m = re.exec(txt); return m && m[1] != null ? m[1] : ''; }
    function selectShow(o) { Lampa.Select.show(o); }

    function backToSettings() {
        try {
            if (Lampa.Controller && typeof Lampa.Controller.toggle === 'function') {
                Lampa.Controller.toggle('settings');
            }
        } catch (e) {}
    }

    function ask(title, value, cb) {
        if (!Lampa.Input || !Lampa.Input.edit) { noty('IPTV: введення недоступне'); return cb(null); }
        Lampa.Input.edit({ value: value || '', free: true, title: title }, function (v) {
            setTimeout(function () { cb(v == null ? null : String(v).trim()); }, 200);
        });
    }

    function formatBytes(b) {
        b = Number(b) || 0;
        if (b < 1024) return b + ' Б';
        return b < 1048576 ? (b / 1024).toFixed(1) + ' КБ' : (b / 1048576).toFixed(2) + ' МБ';
    }

    function programProgress(p, at) {
        if (!p || !p.start || !p.stop || p.stop <= p.start) return 0;
        at = at || Date.now();
        return Math.max(0, Math.min(100, Math.round((at - p.start) / (p.stop - p.start) * 100)));
    }

    function xhrJsonOrText(method, url, body, headers, timeout, ok, fail, fallbackUrl) {
        function run(target, isFallback) {
            var xhr = new XMLHttpRequest();
            xhr.open(method, target, true);
            xhr.timeout = timeout;
            Object.keys(headers || {}).forEach(function (k) { xhr.setRequestHeader(k, headers[k]); });
            function err(msg) { if (!isFallback && fallbackUrl) return run(fallbackUrl, true); fail(msg); }
            xhr.onload = function () {
                if (xhr.status >= 200 && xhr.status < 300 && xhr.responseText) ok(xhr.responseText, xhr);
                else {
                    var msg = 'HTTP ' + xhr.status;
                    try { var j = JSON.parse(xhr.responseText); if (j.error) msg += ': ' + j.error; } catch (e) {}
                    err(msg);
                }
            };
            xhr.onerror = function () { err('мережа або CORS'); };
            xhr.ontimeout = function () { err('таймаут'); };
            try { xhr.send(body || null); } catch (e) { err(String(e)); }
        }
        run(url, false);
    }

    /* ================= ARCHIVE ================= */

    var CATCHUP_ALIASES = { utc: 'start', lutc: 'timestamp', current_utc: 'timestamp', utcend: 'end', durationfs: 'duration' };

    function normVars(t) {
        return String(t || '').replace(/(^|[^$])\{([a-z_][a-z0-9_-]*)\}/gi, function (_, p, n) {
            return p + '${' + (CATCHUP_ALIASES[n.toLowerCase()] || n.toLowerCase()) + '}';
        });
    }

    function setQuery(tpl, name, val) {
        var idx = tpl.indexOf('#'), hash = idx >= 0 ? tpl.slice(idx) : '', base = idx >= 0 ? tpl.slice(0, idx) : tpl;
        var re = new RegExp('([?&])' + name + '=[^&#]*', 'i');
        base = re.test(base)
            ? base.replace(re, function (_, sep) { return sep + name + '=' + val; })
            : base + (base.indexOf('?') >= 0 ? '&' : '?') + name + '=' + val;
        return base + hash;
    }

    function shiftTpl(url) { return setQuery(setQuery(normVars(url), 'utc', '${start}'), 'lutc', '${timestamp}'); }

    function catchupTpl(ch) {
        if (!ch || !ch.url) return false;
        var c = ch.catchup || {}, type = String(c.type || '').trim().toLowerCase();
        var src = normVars(c.source || ''), url = normVars(ch.url);
        if (type === 'disabled' || type === 'none') return false;
        if (type === 'flussonic' || type === 'fs') {
            var f = url.replace(/\/(video\d*|mono\d*)\.(m3u8|ts)(\?[^#]*)?(#.*)?$/i, '/$1-${start}-${duration}.$2$3$4');
            return f !== url ? f : false;
        }
        if (type === 'append') {
            if (!src) return shiftTpl(ch.url);
            if (/^https?:\/\//i.test(src)) return src;
            if (src[0] === '?' || src[0] === '&') return ch.url + src;
            if (src[0] === '/') { var m = /^(https?:\/\/[^/]+)/i.exec(ch.url); if (m) return m[1] + src; }
            return ch.url + src;
        }
        return src || shiftTpl(ch.url);
    }

    function buildArchiveUrl(ch, p) {
        var tpl = catchupTpl(ch);
        if (!tpl || !p || !p.start || !p.stop || p.stop <= p.start) return false;
        var s = Math.floor(p.start / 1000), e = Math.floor(p.stop / 1000), now = Math.floor(Date.now() / 1000);
        var vals = { start: s, utc: s, end: e, utcend: e, timestamp: now, lutc: now, duration: Math.max(1, e - s), durationfs: Math.max(1, e - s) };
        return normVars(tpl).replace(/\$\{([^}]+)\}/g, function (full, k) {
            return Object.prototype.hasOwnProperty.call(vals, k) ? encodeURIComponent(vals[k]) : full;
        });
    }

    function canArchive(ch, p) {
        if (!ch || !p || !p.start || !p.stop || p.stop <= p.start || p.start > Date.now() || !catchupTpl(ch)) return false;
        var days = Number(ch.catchup && ch.catchup.days) || 3;
        return p.start >= Date.now() - (days > 0 ? days : 3) * 86400000;
    }

    /* ================= PLAYLIST & M3U ================= */

    function getLists() {
        var lists = sget('iptv_lists', []);
        if (!Array.isArray(lists)) lists = [];
        if (!lists.length) {
            var old = String(sget('iptv_url', '') || '').trim();
            if (old) { lists = [{ id: 'l1', name: 'Основний', url: old }]; sset('iptv_lists', lists); sset('iptv_active', 'l1'); }
        }
        return lists;
    }

    function activeList() {
        var lists = getLists(), id = sget('iptv_active', '');
        for (var i = 0; i < lists.length; i++) if (lists[i].id === id) return lists[i];
        return lists[0] || null;
    }

    function addPlaylist(cb) {
        ask('Посилання на плейлист M3U', '', function (url) {
            if (!url) return cb(false);
            if (!/^https?:\/\//i.test(url)) { noty('Посилання має починатися з http:// або https://'); return cb(false); }
            var lists = getLists();
            if (lists.some(function (l) { return l.url === url; })) { noty('Цей плейлист уже додано'); return cb(false); }
            var m = /^https?:\/\/([^/?#]+)/i.exec(url), id = 'l' + Date.now();
            lists.push({ id: id, name: (lists.length ? 'Плейлист ' + (lists.length + 1) : 'Основний') + (m ? ' (' + m[1] + ')' : ''), url: url });
            sset('iptv_lists', lists); sset('iptv_active', id);
            STATE.loaded = false; STATE.loadedId = null;
            noty('Плейлист додано'); cb(true);
        });
    }

    function parseM3U(text) {
        var lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/), h = lines[0] || '';
        var hCatch = { type: cap(/catchup="([^"]*)"/i, h), source: cap(/catchup-source="([^"]*)"/i, h), days: cap(/catchup-days="([^"]*)"/i, h) };
        var channels = [], order = [], groups = Object.create(null), cur = null;

        for (var i = 0; i < lines.length; i++) {
            var line = lines[i].trim();
            if (!line) continue;
            if (line.indexOf('#EXTINF') === 0) {
                var days = parseFloat(cap(/catchup-days="([^"]*)"/i, line) || cap(/tvg-rec="([^"]*)"/i, line) || hCatch.days) || 0;
                cur = {
                    name: line.substring(line.lastIndexOf(',') + 1).trim() || 'Без назви',
                    group: cap(/group-title="([^"]*)"/i, line) || 'Без групи',
                    logo: cap(/tvg-logo="([^"]*)"/i, line) || '',
                    id: cap(/tvg-id="([^"]*)"/i, line) || '',
                    catchup: {
                        type: cap(/catchup="([^"]*)"/i, line) || hCatch.type,
                        source: cap(/catchup-source="([^"]*)"/i, line) || hCatch.source,
                        days: days
                    }
                };
            } else if (line[0] === '#') {
                if (cur && line.indexOf('#EXTGRP:') === 0) cur.group = line.substring(8).trim() || cur.group;
            } else if (cur) {
                cur.url = line;
                channels.push(cur);
                if (!groups[cur.group]) { groups[cur.group] = true; order.push(cur.group); }
                cur = null;
            }
        }
        return { channels: channels, order: order };
    }

    function applyParsed(text) {
        var p = parseM3U(text);
        STATE.channels = p.channels; STATE.groupOrder = p.order; STATE.loaded = p.channels.length > 0;
        return STATE.loaded;
    }

    function loadPlaylist(force, done, skipEpg) {
        var list = activeList();
        if (!list) return addPlaylist(function (ok) { if (ok) loadPlaylist(true, done, skipEpg); else done(); });
        if (!force && STATE.loaded && STATE.loadedId === list.id) { if (!skipEpg) maybeLoadEpg(false); return done(); }

        var cacheKey = 'iptv_cache_' + list.id, timeKey = 'iptv_cache_t_' + list.id;
        var cached = sget(cacheKey, ''), age = Date.now() - (parseInt(sget(timeKey, 0), 10) || 0);

        if (!force && cached && age < CACHE_TTL && applyParsed(String(cached))) {
            STATE.loadedId = list.id;
            if (!skipEpg) maybeLoadEpg(false);
            return done();
        }

        noty('IPTV: завантаження плейлиста...');
        var proxy = String(sget('iptv_proxy', '') || '').trim();
        xhrJsonOrText('GET', list.url, null, null, 40000, function (text) {
            if (!applyParsed(text)) { noty('IPTV: канали не знайдено'); return done(); }
            STATE.loadedId = list.id;
            if (text.length < CACHE_LIMIT) { sset(cacheKey, text); sset(timeKey, Date.now()); }
            else noty('IPTV: плейлист завеликий для кешування');
            if (!skipEpg) maybeLoadEpg(force);
            done();
        }, function (reason) {
            if (cached && applyParsed(String(cached))) {
                STATE.loadedId = list.id;
                noty('Відкрито збережений плейлист: ' + reason);
                if (!skipEpg) maybeLoadEpg(false);
            } else {
                STATE.loaded = false;
                noty('Помилка плейлиста: ' + reason);
            }
            done();
        }, proxy ? proxy + encodeURIComponent(list.url) : null);
    }

    /* ================= XMLTV & EPG ================= */

    function parseXmltvTime(s) {
        var m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/.exec(String(s || ''));
        if (!m) return 0;
        var t = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
        if (m[7]) {
            var sign = m[7][0] === '-' ? -1 : 1;
            t -= sign * (parseInt(m[7].substr(1, 2), 10) * 60 + parseInt(m[7].substr(3, 2), 10)) * 60000;
        }
        return t;
    }

    function xmlText(node, tag) { var el = node.getElementsByTagName(tag)[0]; return el ? String(el.textContent || '').trim() : ''; }

    function parseEpgXml(text, result) {
        var doc = new DOMParser().parseFromString(text, 'application/xml');
        if (doc.getElementsByTagName('parsererror').length) throw new Error('Некоректний XMLTV');
        var now = Date.now(), from = now - EPG_HISTORY, to = now + EPG_FUTURE;
        var chNodes = doc.getElementsByTagName('channel');

        for (var i = 0; i < chNodes.length; i++) {
            var id = chNodes[i].getAttribute('id');
            if (!id) continue;
            var disp = chNodes[i].getElementsByTagName('display-name');
            for (var j = 0; j < disp.length; j++) {
                var key = norm(disp[j].textContent);
                if (key && !result.names[key]) result.names[key] = id;
            }
        }

        var progs = doc.getElementsByTagName('programme');
        for (var k = 0; k < progs.length; k++) {
            var p = progs[k], cid = p.getAttribute('channel');
            var start = parseXmltvTime(p.getAttribute('start')), stop = parseXmltvTime(p.getAttribute('stop'));
            if (!cid || !start || !stop || stop <= start || stop < from || start > to) continue;
            var title = xmlText(p, 'title');
            if (!title) continue;
            if (!result.progs[cid]) result.progs[cid] = [];
            result.progs[cid].push({ start: start, stop: stop, title: title, desc: xmlText(p, 'desc') });
        }
    }

    function epgIds() {
        var seen = Object.create(null), ids = [];
        STATE.channels.forEach(function (ch) {
            var id = String(ch.id || '').trim();
            if (id && id.length <= 250 && !seen[id]) { seen[id] = true; ids.push(id); }
        });
        return ids;
    }

    function idsSignature(ids) { return ids.slice().sort().join('\n'); }

    function findEpgId(ch) {
        if (!STATE.epg || !ch) return null;
        var progs = STATE.epg.progs || {}, names = STATE.epg.names || {}, id = String(ch.id || '').trim();
        if (id && progs[id]) return id;
        var key = norm(ch.name);
        if (key && names[key] && progs[names[key]]) return names[key];
        if (key) {
            var keys = Object.keys(names);
            for (var i = 0; i < keys.length; i++) {
                if (keys[i] === key && progs[names[keys[i]]]) return names[keys[i]];
            }
        }
        return null;
    }

    function filterWindow(list, from, to, limit) {
        var out = (Array.isArray(list) ? list : []).filter(function (p) {
            return p && p.start >= from && p.start <= to && p.stop > p.start && p.title;
        }).sort(function (a, b) { return a.start - b.start; });
        if (limit > 0 && out.length > limit) out = out.slice(-limit);
        return out.map(function (p) { return { start: p.start, stop: p.stop, title: String(p.title), desc: String(p.desc || '') }; });
    }

    function makeCompactEpg(ids, data, limit) {
        var now = Date.now(), from = now - EPG_HISTORY, to = now + EPG_FUTURE, idSet = toSet(ids);
        var compact = { names: Object.create(null), progs: Object.create(null), t: (data && data.t) || now, signature: (data && data.signature) || idsSignature(ids) };
        Object.keys((data && data.names) || {}).forEach(function (k) { if (idSet[data.names[k]]) compact.names[k] = data.names[k]; });
        ids.forEach(function (id) {
            var f = filterWindow(data && data.progs && data.progs[id], from, to, limit);
            if (f.length) compact.progs[id] = f;
        });
        return compact;
    }

    function loadEpgCache(ids) {
        var cache = sget(EPG_KEY, null), sig = idsSignature(ids);
        if (!cache || cache.signature !== sig || !cache.data || !cache.t || !cache.data.progs || !cache.data.names) return false;
        if (Date.now() - cache.t > EPG_TTL) return false;
        var compact = makeCompactEpg(ids, cache.data, 0);
        compact.t = cache.t;
        STATE.epg = compact;
        STATE.epgStats = Object.assign({}, cache.stats || {}, { cacheUsed: true, cacheSaved: true, cacheError: '', message: 'Використовується кеш EPG' });
        return true;
    }

    function saveEpgCache(ids, data, stats) {
        var sig = idsSignature(ids), lastSize = 0, lastErr = '', saved = false;
        for (var i = 0; i < EPG_LIMITS.length; i++) {
            var obj = { signature: sig, t: Date.now(), data: makeCompactEpg(ids, data, EPG_LIMITS[i]), stats: Object.assign({}, stats || {}, { cacheUsed: false, cacheSaved: true, cacheError: '', cacheLimit: EPG_CACHE_LIMIT }) };
            var raw;
            try { raw = JSON.stringify(obj); lastSize = raw.length; } catch (e) { lastErr = 'Помилка JSON: ' + e; break; }
            if (lastSize > EPG_CACHE_LIMIT) { lastErr = 'Дані перевищують ліміт кешу'; continue; }
            try {
                Lampa.Storage.set(EPG_KEY, obj);
                var chk = Lampa.Storage.get(EPG_KEY, null);
                if (!chk || chk.signature !== sig || !chk.t || !chk.data || !chk.data.progs || chk.t !== obj.t) { lastErr = 'Storage не підтвердив запис'; continue; }
                saved = true; lastErr = ''; break;
            } catch (e2) { lastErr = 'Помилка Storage: ' + e2; }
        }
        stats.cacheSize = lastSize; stats.cacheLimit = EPG_CACHE_LIMIT; stats.cacheSaved = saved;
        stats.cacheError = saved ? '' : (lastErr || 'Не вдалося зберегти кеш');
        return saved;
    }

    function epgDone() {
        STATE.epgLoading = false;
        var waiters = STATE.epgWaiters.splice(0), again = STATE.epgForcePending;
        STATE.epgForcePending = false;
        waiters.forEach(function (fn) { try { fn(); } catch (e) {} });
        if (again) maybeLoadEpg(true);
    }

    function cloneEpgData(d) {
        var copy = { names: Object.assign(Object.create(null), (d && d.names) || {}), progs: Object.create(null), t: (d && d.t) || Date.now(), signature: (d && d.signature) || '' };
        Object.keys((d && d.progs) || {}).forEach(function (id) { copy.progs[id] = Array.isArray(d.progs[id]) ? d.progs[id].slice() : []; });
        return copy;
    }

    function maybeLoadEpg(force, cb) {
        if (cb) STATE.epgWaiters.push(cb);
        if (STATE.epgLoading) { if (force) STATE.epgForcePending = true; return; }
        var ids = epgIds();
        if (!ids.length) {
            STATE.epgStats = { requested: 0, found: 0, missing: 0, programChannels: 0, noProgramChannels: 0, failedBatches: 0, batches: 0, cacheUsed: false, cacheSaved: false, cacheSize: 0, cacheLimit: EPG_CACHE_LIMIT, cacheError: '', message: 'У M3U немає tvg-id' };
            if (force) noty('EPG: у плейлисті немає tvg-id');
            return epgDone();
        }
        var sig = idsSignature(ids);
        if (!force && STATE.epg && STATE.epg.signature === sig && Date.now() - STATE.epg.t < EPG_TTL) return epgDone();
        if (!force && loadEpgCache(ids)) return epgDone();

        STATE.epgLoading = true;
        noty('EPG: завантаження програми...');

        var batches = [];
        for (var i = 0; i < ids.length; i += BATCH_SIZE) batches.push(ids.slice(i, i + BATCH_SIZE));

        var result = { names: Object.create(null), progs: Object.create(null), t: Date.now(), signature: sig };
        var stats = { requested: ids.length, found: 0, missing: 0, programChannels: 0, noProgramChannels: 0, failedBatches: 0, batches: batches.length, cacheUsed: false, cacheSaved: false, cacheSize: 0, cacheLimit: EPG_CACHE_LIMIT, cacheError: '', message: 'Завантаження EPG' };
        var oldEpg = STATE.epg ? cloneEpgData(STATE.epg) : null, failedIds = Object.create(null), pos = 0, okBatches = 0;

        function next() {
            if (pos >= batches.length) {
                if (oldEpg && stats.failedBatches) {
                    Object.keys(failedIds).forEach(function (id) { if (oldEpg.progs[id] && !result.progs[id]) result.progs[id] = oldEpg.progs[id]; });
                    Object.keys(oldEpg.names).forEach(function (k) { if (!result.names[k]) result.names[k] = oldEpg.names[k]; });
                }
                Object.keys(result.progs).forEach(function (id) { result.progs[id].sort(function (a, b) { return a.start - b.start; }); });

                var withProgs = ids.filter(function (id) { return result.progs[id] && result.progs[id].length; }).length;
                stats.programChannels = withProgs;
                stats.noProgramChannels = Math.max(0, stats.requested - withProgs);

                if (okBatches > 0) {
                    STATE.epg = result; STATE.epg.t = Date.now();
                    stats.message = stats.failedBatches ? 'Часткове оновлення EPG' : 'EPG успішно оновлено';
                    stats.cacheSaved = saveEpgCache(ids, result, stats);
                    if (!stats.cacheSaved) stats.message += '; кеш не збережено: ' + (stats.cacheError || 'невідома причина');
                    STATE.epgStats = stats;
                    noty('EPG: файлів ' + stats.found + ', із програмами ' + stats.programChannels + ' із ' + stats.requested);
                } else if (oldEpg) {
                    STATE.epg = oldEpg;
                    stats.cacheUsed = true; stats.message = 'Оновлення не вдалося; залишено попередні дані';
                    STATE.epgStats = stats;
                    noty('EPG: оновлення не вдалося. Залишено попередні дані');
                } else {
                    STATE.epgStats = stats; stats.message = 'Не знайдено даних EPG; перевір tvg-id і Worker';
                    noty('EPG: не знайдено програм. Перевір tvg-id');
                }
                return epgDone();
            }

            var batch = batches[pos++];
            xhrJsonOrText('POST', EPG_URL, JSON.stringify({ ids: batch }), { 'Content-Type': 'application/json' }, 45000, function (xml, xhr) {
                try {
                    parseEpgXml(xml, result);
                    stats.found += parseInt(xhr.getResponseHeader('X-EPG-Found'), 10) || 0;
                    stats.missing += parseInt(xhr.getResponseHeader('X-EPG-Missing'), 10) || 0;
                    okBatches++;
                } catch (e) {
                    stats.failedBatches++; stats.missing += batch.length;
                    batch.forEach(function (id) { failedIds[id] = true; });
                }
                next();
            }, function () {
                stats.failedBatches++; stats.missing += batch.length;
                batch.forEach(function (id) { failedIds[id] = true; });
                next();
            });
        }
        next();
    }

    function getCurrentProgram(ch) {
        if (!STATE.epg || !ch) return null;
        var id = findEpgId(ch), list = id && STATE.epg.progs[id], now = Date.now();
        if (!list) return null;
        for (var i = 0; i < list.length; i++) if (list[i].start <= now && now < list[i].stop) return list[i];
        return null;
    }

    function nowTitle(ch) {
        var p = getCurrentProgram(ch);
        return p ? fmtTime(p.start) + '–' + fmtTime(p.stop) + '  ' + p.title : '';
    }

    /* ================= FAVORITES, EPG & ARCHIVE UI ================= */

    function isFav(url) { return !!toSet(sget('iptv_fav', []))[url]; }

    function toggleFav(ch) {
        var favs = sget('iptv_fav', []);
        if (!Array.isArray(favs)) favs = [];
        var idx = favs.indexOf(ch.url);
        if (idx >= 0) { favs.splice(idx, 1); noty('Видалено з обраного'); }
        else { favs.push(ch.url); noty('Додано в обране'); }
        sset('iptv_fav', favs);
    }

    function channelPrograms(ch) {
        if (!STATE.epg || !STATE.epg.progs) { noty('Телепрограма не завантажена'); return null; }
        var id = findEpgId(ch), list = id ? STATE.epg.progs[id] : null;
        if (!list || !list.length) { noty('Для цього каналу немає телепрограми'); return null; }
        return list;
    }

    function showFullEpg(ch) {
        var list = channelPrograms(ch);
        if (!list) return;
        var now = Date.now();
        selectShow({
            title: ch.name + ' — Телепрограма',
            items: list.map(function (p) {
                var cur = p.start <= now && now < p.stop;
                return {
                    title: (cur ? '▶ [ЗАРАЗ] ' : '') + fmtTime(p.start) + ' – ' + fmtTime(p.stop) + '  ' + p.title,
                    subtitle: p.desc || (p.stop <= now ? 'Минула передача' : 'Майбутня передача'),
                    program: p
                };
            }),
            onSelect: function (item) {
                if (!item.program.desc) return;
                selectShow({
                    title: fmtTime(item.program.start) + ' – ' + fmtTime(item.program.stop) + '  ' + item.program.title,
                    items: [{ title: item.program.desc }],
                    onBack: function () { showFullEpg(ch); },
                    onSelect: function () {}
                });
            },
            onBack: function () { Lampa.Controller.toggle('content'); }
        });
    }

    function showArchivePrograms(ch) {
        var list = channelPrograms(ch);
        if (!list) return;
        var recent = list.filter(function (p) { return p.start <= Date.now(); }).slice().reverse();
        if (!recent.length) return noty('Немає минулих передач для архіву');
        var orig = ch.original || ch;

        selectShow({
            title: ch.name + ' — Архів',
            items: recent.map(function (p) {
                var ok = canArchive(orig, p);
                return { title: fmtTime(p.start) + ' – ' + fmtTime(p.stop) + '  ' + p.title, subtitle: ok ? 'Архів доступний за налаштуваннями' : 'Архів може бути недоступний', program: p, available: ok };
            }),
            onSelect: function (item) {
                if (!item.available) return noty('Передача поза межами доступного архіву або архів не налаштований');
                var url = buildArchiveUrl(orig, item.program);
                if (!url) return noty('Не вдалося сформувати URL архіву');
                Lampa.Player.play({ url: url, title: ch.name + ' — ' + item.program.title, address: url });
            },
            onBack: function () { Lampa.Controller.toggle('content'); }
        });
    }

    function showChannelMenu(ch, refreshCb) {
        selectShow({
            title: ch.name,
            items: [
                { title: isFav(ch.url) ? '⭐ Видалити з обраного' : '⭐ Додати в обране', action: 'fav' },
                { title: '📅 Телепрограма каналу', action: 'epg' },
                { title: '📺 Архів передач', action: 'archive' }
            ],
            onSelect: function (item) {
                if (item.action === 'fav') { toggleFav(ch); if (typeof refreshCb === 'function') refreshCb(ch); }
                else if (item.action === 'epg') showFullEpg(ch);
                else if (item.action === 'archive') showArchivePrograms(ch);
            },
            onBack: function () { Lampa.Controller.toggle('content'); }
        });
    }

    /* ================= VIEW & PLAYBACK ================= */

    function displayName(ch) { var names = sget('iptv_names', {}); return (names && names[ch.url]) || ch.name; }
    function isHidden(url) { return !!toSet(sget('iptv_hidden', []))[url]; }

    function buildView() {
        var hiddenG = toSet(sget('iptv_hidden_groups', []));
        var az = sget('iptv_sort_az', false);
        var sort = az === true || az === 'true' || az === 1 || az === '1';
        var groups = Object.create(null), order = [], all = [];

        STATE.channels.forEach(function (c) {
            if (isHidden(c.url) || hiddenG[c.group]) return;
            var ch = { name: displayName(c), url: c.url, group: c.group, logo: c.logo, id: c.id, catchup: c.catchup, original: c };
            all.push(ch);
            if (!groups[ch.group]) { groups[ch.group] = []; order.push(ch.group); }
            groups[ch.group].push(ch);
        });

        if (sort) {
            all.sort(function (a, b) { return a.name.localeCompare(b.name); });
            order.sort(function (a, b) { return a.localeCompare(b); });
            Object.keys(groups).forEach(function (g) { groups[g].sort(function (a, b) { return a.name.localeCompare(b.name); }); });
        }
        return { all: all, groups: groups, order: order };
    }

    function rememberChannel(ch, list) {
        if (!ch || !ch.url) return;
        STATE.current = ch;
        if (list && list.length) {
            STATE.playlist = list;
            STATE.playlistIndex = list.findIndex(function (c) { return c.url === ch.url; });
        }
        var hist = (sget('iptv_hist', []) || []).filter(function (u) { return u !== ch.url; });
        hist.unshift(ch.url);
        sset('iptv_hist', hist.slice(0, 30));
        sset('iptv_last_group', STATE.activeGroup || ch.group || '');
    }

    function findPlaylistChannel(channel, list) {
        if (!channel) return null;
        var url = channel.url || channel.address, name = channel.name || channel.title;
        return list.find(function (c) { return (url && c.url === url) || (name && c.name === name); }) || null;
    }

    /* TV + Touch switching */
    var touchStart = null, touchMoved = false;

    function isVideoSurface(target) {
        if (!target || !target.closest) return false;
        if (target.closest('.player__controls,.player__panel,.player__buttons,.player__info,.player__quality,.player__subtitle,.player__settings,.player__volume,.player__time,.player__timeline,.player__navigation')) return false;
        return !!target.closest('.player,video,.player__body,.player__video,.player__screen');
    }

    function onTouchStart(e) {
        if (!STATE.fullscreenIptv || !e.touches || e.touches.length !== 1 || !isVideoSurface(e.target)) { touchStart = null; return; }
        touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
        touchMoved = false;
    }

    function onTouchMove(e) {
        if (!STATE.fullscreenIptv || !touchStart || !e.touches || e.touches.length !== 1) { touchStart = null; return; }
        if (Math.abs(e.touches[0].clientX - touchStart.x) > 15 || Math.abs(e.touches[0].clientY - touchStart.y) > 15) touchMoved = true;
    }

    function onTouchEnd(e) {
        if (!STATE.fullscreenIptv || !touchStart || !e.changedTouches || e.changedTouches.length !== 1) { touchStart = null; touchMoved = false; return; }
        var dy = e.changedTouches[0].clientY - touchStart.y, dx = e.changedTouches[0].clientX - touchStart.x, dt = Date.now() - touchStart.t;
        touchStart = null;
        var valid = touchMoved && Math.abs(dy) > Math.abs(dx) * 1.35 && Math.abs(dy) >= 65 && dt >= 40 && dt <= 1000;
        touchMoved = false;
        if (!valid) return;
        try { if (e.cancelable) e.preventDefault(); e.stopPropagation(); if (e.stopImmediatePropagation) e.stopImmediatePropagation(); } catch (err) {}
        dispatchPageKey(dy < 0 ? 'next' : 'previous');
    }

    function onTouchCancel() { touchStart = null; touchMoved = false; }

    function removeIptvKeyHandler() {
        if (STATE.iptvKeyHandler) { try { document.removeEventListener('keydown', STATE.iptvKeyHandler, true); } catch (e) {} STATE.iptvKeyHandler = null; }
        ['touchstart', 'touchmove', 'touchend', 'touchcancel'].forEach(function (ev, idx) {
            document.removeEventListener(ev, [onTouchStart, onTouchMove, onTouchEnd, onTouchCancel][idx], true);
        });
        touchStart = null; touchMoved = false; STATE.fullscreenIptv = false;
    }

    function dispatchPageKey(dir) {
        var next = dir === 'next', key = next ? 'PageUp' : 'PageDown', code = next ? 33 : 34;
        try {
            var ev = new KeyboardEvent('keydown', { key: key, code: key, bubbles: true, cancelable: true });
            try { Object.defineProperties(ev, { keyCode: { get: function () { return code; } }, which: { get: function () { return code; } } }); } catch (e) {}
            document.dispatchEvent(ev);
        } catch (e2) {}
    }

    function addIptvKeyHandler() {
        removeIptvKeyHandler();
        STATE.fullscreenIptv = true;
        STATE.iptvKeyHandler = function (e) {
            if (!STATE.fullscreenIptv) return;
            var code = e.keyCode || e.which, dir = (e.key === 'ArrowUp' || code === 38) ? 'next' : ((e.key === 'ArrowDown' || code === 40) ? 'previous' : null);
            if (!dir) return;
            e.preventDefault(); e.stopPropagation();
            if (e.stopImmediatePropagation) e.stopImmediatePropagation();
            dispatchPageKey(dir);
        };
        document.addEventListener('keydown', STATE.iptvKeyHandler, true);
        ['touchstart', 'touchmove', 'touchend', 'touchcancel'].forEach(function (ev, idx) {
            document.addEventListener(ev, [onTouchStart, onTouchMove, onTouchEnd, onTouchCancel][idx], true);
        });
    }

    function playerChannelData(ch) {
        return ch ? { name: ch.name, title: ch.name, url: ch.url, address: ch.url, logo: ch.logo || '', group: ch.group || '', id: ch.id || '', catchup: ch.catchup || {}, original: ch.original || ch } : null;
    }

    function playChannel(ch, list) {
        if (!ch || !ch.url) return;
        if (window.iptvStopPreview) { try { window.iptvStopPreview(); } catch (e) {} }

        STATE.playlist = (list && list.length ? list : [ch]).slice();
        STATE.playlistIndex = Math.max(0, STATE.playlist.findIndex(function (c) { return c.url === ch.url; }));
        rememberChannel(ch, STATE.playlist);

        var title = ch.name + (nowTitle(ch) ? ' · ' + nowTitle(ch) : '');
        function pick(c) { return findPlaylistChannel(c, STATE.playlist) || STATE.playlist[STATE.playlistIndex] || STATE.playlist[0]; }

        if (Lampa.Player && typeof Lampa.Player.iptv === 'function') {
            addIptvKeyHandler();
            try {
                Lampa.Player.iptv({
                    url: ch.url, title: title, address: ch.url, position: STATE.playlistIndex, total: STATE.playlist.length,
                    onGetChannel: function (pos) {
                        var idx = Math.max(0, Math.min(parseInt(pos, 10) || 0, STATE.playlist.length - 1));
                        return playerChannelData(STATE.playlist[idx]);
                    },
                    onPlay: function (c) {
                        var sel = pick(c);
                        if (sel) {
                            rememberChannel(sel, STATE.playlist);
                            try { if (Lampa.Player.programReady) Lampa.Player.programReady({ channel: playerChannelData(sel), position: STATE.playlistIndex, total: STATE.playlist.length }); } catch (e) {}
                        }
                    },
                    onGetProgram: function (c, _, container) {
                        var sel = pick(c);
                        if (!sel || !container) return;
                        var p = getCurrentProgram(sel);
                        var html = p ? '<div class="iptv-player-program"><div>' + esc(p.title) + '</div><div>' + esc(fmtTime(p.start) + '–' + fmtTime(p.stop)) + '</div></div>' : '<div>Телепрограма недоступна</div>';
                        try { if (container.html) container.html(html); else if (container.innerHTML !== undefined) container.innerHTML = html; } catch (e) {}
                    },
                    onPlaylistProgram: function (c) { var sel = pick(c); if (sel) showFullEpg(sel); },
                    onMenu: function (c) { var sel = pick(c); if (sel) showChannelMenu(sel); }
                });
                if (!STATE.destroyHookAdded && Lampa.Player.listener && typeof Lampa.Player.listener.follow === 'function') {
                    STATE.destroyHookAdded = true;
                    Lampa.Player.listener.follow('destroy', removeIptvKeyHandler);
                }
                return;
            } catch (e) {
                removeIptvKeyHandler();
                noty('IPTV: помилка IPTV-плеєра');
            }
        }

        noty('Ця версія Lampa не підтримує IPTV-перемикання каналів');
        Lampa.Player.play({ url: ch.url, title: title, address: ch.url });
    }

    /* ================= PREVIEW ENGINE ================= */

    function createPreviewEngine(video, status) {
        var hls = null, timer = null, token = 0, activeUrl = '', destroyed = false;

        function setStatus(t) { if (status && status.length) status.text(t || ''); }

        function stop() {
            token++;
            if (timer) { clearTimeout(timer); timer = null; }
            if (hls) { try { hls.destroy(); } catch (e) {} hls = null; }
            if (video && video.length) {
                try { video[0].pause(); video[0].removeAttribute('src'); video[0].load(); } catch (e) {}
            }
            activeUrl = '';
            setStatus('Попередній перегляд');
        }

        function startNow(ch) {
            if (destroyed || !ch || !ch.url || activeUrl === ch.url) return;
            stop();
            var curToken = token, el = video && video[0];
            if (!el) return;
            activeUrl = ch.url;
            el.muted = true; el.volume = 0; el.autoplay = true; el.playsInline = true;
            el.setAttribute('muted', 'muted'); el.setAttribute('playsinline', 'playsinline');
            setStatus('Завантаження каналу...');

            function fail() { if (curToken === token) setStatus('Попередній перегляд недоступний'); }
            function play() {
                if (curToken !== token) return;
                try { var pr = el.play(); if (pr && pr.catch) pr.catch(fail); } catch (e) { fail(); }
            }

            el.onplaying = function () { if (curToken === token) setStatus(''); };
            el.onerror = fail;

            var HlsClass = window.Hls;
            if (HlsClass && typeof HlsClass.isSupported === 'function' && HlsClass.isSupported()) {
                try {
                    hls = new HlsClass({ enableWorker: true, lowLatencyMode: true, backBufferLength: 15, maxBufferLength: 20 });
                    hls.on(HlsClass.Events.MANIFEST_PARSED, play);
                    hls.on(HlsClass.Events.ERROR, function (_, d) { if (curToken === token && d && d.fatal) fail(); });
                    hls.loadSource(ch.url); hls.attachMedia(el);
                    return;
                } catch (e) { if (hls) { try { hls.destroy(); } catch (e2) {} hls = null; } }
            }

            try { el.src = ch.url; el.load(); play(); } catch (e3) { fail(); }
        }

        function schedule(ch) {
            if (destroyed) return;
            if (!sget('iptv_preview_enabled', true) || !ch || !ch.url) return stop();
            if (activeUrl === ch.url) return;
            if (timer) clearTimeout(timer);
            var expected = ++token;
            timer = setTimeout(function () { timer = null; if (!destroyed && expected === token) startNow(ch); }, 450);
        }

        return { start: schedule, stop: stop, destroy: function () { destroyed = true; stop(); } };
    }

    /* ================= STYLES & PANEL ================= */

    function injectStyle() {
        var size = sget('iptv_ui_logo_size', 'normal'), showProg = sget('iptv_ui_progress', true);
        var w = size === 'small' ? '3.4em' : (size === 'large' ? '5.4em' : '4.4em');
        var h = size === 'small' ? '2.4em' : (size === 'large' ? '4em' : '3.2em');

        var css =
            '.iptv-v33{display:flex;height:100%;width:100%;overflow:hidden;background:var(--color-background,#0f0f0f);color:var(--color-text,#fff)}' +
            '.iptv-v33__side{width:290px;max-width:32%;display:flex;flex-direction:column;background:rgba(0,0,0,.28);border-right:1px solid rgba(255,255,255,.07);flex-shrink:0}' +
            '.iptv-v33__side-head{padding:1.1em 1em .65em;font-size:1.15em;font-weight:700;opacity:.8}' +
            '.iptv-v33__side-list{flex:1;overflow-y:auto;overflow-x:hidden;padding:.2em .55em 1.2em;contain:layout style}' +
            '.iptv-v33__grp{padding:.72em .9em;border-radius:.55em;margin:.18em 0;cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:.45em;font-size:1.1em!important;font-weight:500}' +
            '.iptv-v33__grp.focus,.iptv-v33__grp:hover{background:rgba(255,255,255,.11)}' +
            '.iptv-v33__grp.active{background:rgba(33,150,243,.24);color:#90caf9}' +
            '.iptv-v33__grp-count{opacity:.5;font-size:.9em;flex-shrink:0}' +
            '.iptv-v33__main{flex:1;display:flex;flex-direction:column;min-width:0;min-height:0}' +
            '.iptv-v33__head{padding:1.05em 1.3em .7em;display:flex;align-items:center;justify-content:space-between;gap:1em;flex-shrink:0;border-bottom:1px solid rgba(255,255,255,.055)}' +
            '.iptv-v33__title{font-size:1.45em;font-weight:750;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
            '.iptv-v33__meta{opacity:.55;font-size:.95em;white-space:nowrap}' +
            '.iptv-v33__content{flex:1;min-height:0;min-width:0;display:flex;overflow:hidden;gap:.35em}' +
            '.iptv-v33__list{flex:1;min-width:0;overflow-y:auto;overflow-x:hidden;padding:.45em .9em 1.4em;contain:layout style}' +
            '.iptv-v33__preview{width:40%;max-width:560px;min-width:250px;align-self:flex-start;margin:1em 1em 1em .3em;background:#080808;border:1px solid rgba(255,255,255,.09);border-radius:.85em;overflow:hidden;position:relative;flex-shrink:0}' +
            '.iptv-v33__preview-media{position:relative;width:100%;background:#000;overflow:hidden}' +
            '.iptv-v33__preview-video{display:block;width:100%;aspect-ratio:16/9;object-fit:contain;background:#000}' +
            '.iptv-v33__preview-label{position:absolute;top:.65em;left:.7em;padding:.3em .6em;border-radius:.35em;background:rgba(0,0,0,.65);font-size:.72em;font-weight:700;letter-spacing:.08em;color:#fff;pointer-events:none}' +
            '.iptv-v33__preview-live{display:inline-block;width:.55em;height:.55em;border-radius:50%;background:#e53935;margin-right:.35em}' +
            '.iptv-v33__preview-status{position:absolute;left:0;right:0;bottom:0;padding:.6em .8em;background:rgba(0,0,0,.78);font-size:.9em;color:#fff;opacity:.9;pointer-events:none}' +
            '.iptv-v33__preview-info{padding:.9em 1em 1em}' +
            '.iptv-v33__preview-channel{display:flex;align-items:center;gap:.7em;min-width:0}' +
            '.iptv-v33__preview-logo{width:3.1em;height:2.6em;flex-shrink:0;border-radius:.4em;background:rgba(255,255,255,.07);display:flex;align-items:center;justify-content:center;overflow:hidden}' +
            '.iptv-v33__preview-logo img,.iptv-v33__ch-logo img{max-width:90%;max-height:85%;object-fit:contain}' +
            '.iptv-v33__preview-logo span{font-size:1.35em;opacity:.45}' +
            '.iptv-v33__preview-name{font-size:1.15em;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
            '.iptv-v33__preview-group{font-size:.83em;opacity:.52;margin-top:.2em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
            '.iptv-v33__preview-program{margin-top:.85em;padding-top:.7em;border-top:1px solid rgba(255,255,255,.09)}' +
            '.iptv-v33__preview-program-title{font-size:.95em;font-weight:600;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}' +
            '.iptv-v33__preview-program-time{font-size:.8em;opacity:.55;margin-top:.25em}' +
            '.iptv-v33__ch{display:flex;align-items:center;gap:.9em;padding:.65em .9em;border-radius:.55em;margin:.17em 0;cursor:pointer;contain:layout style}' +
            '.iptv-v33__ch.focus,.iptv-v33__ch:hover{background:rgba(255,255,255,.1)}' +
            '.iptv-v33__ch-num{width:2.2em;text-align:right;opacity:.45;font-size:1em;flex-shrink:0}' +
            '.iptv-v33__ch-logo{width:' + w + ';height:' + h + ';background:rgba(255,255,255,.06);border-radius:.4em;display:flex;align-items:center;justify-content:center;flex-shrink:0;overflow:hidden}' +
            '.iptv-v33__ch-logo span{font-size:1.2em;opacity:.35}' +
            '.iptv-v33__ch-body{flex:1;min-width:0}' +
            '.iptv-v33__ch-name{font-size:1.25em!important;font-weight:550;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
            '.iptv-v33__ch-epg{font-size:1em!important;opacity:.68;margin-top:.2em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
            '.iptv-v33__progress{height:4px;margin-top:7px;background:rgba(255,255,255,.15);border-radius:2px;overflow:hidden;' + (showProg ? '' : 'display:none;') + '}' +
            '.iptv-v33__progress-bar{height:100%;background:#4cc986;border-radius:2px}' +
            '.iptv-v33__ch.focus .iptv-v33__progress-bar{background:#90caf9}' +
            '.iptv-v33__empty{padding:2em;text-align:center;opacity:.5;font-size:1.2em}' +
            '@media(max-width:760px){.iptv-v33__side{width:105px;max-width:29%}.iptv-v33__content{flex-direction:column;overflow:hidden;gap:0}.iptv-v33__preview{width:auto;max-width:none;min-width:0;margin:.5em .65em .45em;border-radius:.65em}.iptv-v33__preview-video{max-height:175px}.iptv-v33__ch-name{font-size:1.02em!important}.iptv-v33__ch-epg{font-size:.82em!important}}' +
            '@media(max-width:420px){.iptv-v33__side{width:88px;max-width:25%}.iptv-v33__preview-video{max-height:145px}.iptv-v33__ch-logo{width:3.2em;height:2.3em}}';

        var s = document.getElementById('iptv-v33-style') || document.createElement('style');
        s.id = 'iptv-v33-style';
        s.textContent = css;
        if (!s.parentNode) document.head.appendChild(s);
    }

    function MainPanel() {
        var html = $('<div class="iptv-v33"></div>');
        var side = $('<div class="iptv-v33__side"><div class="iptv-v33__side-head">Групи</div></div>');
        var grpList = $('<div class="iptv-v33__side-list"></div>');
        var main = $('<div class="iptv-v33__main"></div>');
        var titleEl = $('<div class="iptv-v33__title"></div>'), metaEl = $('<div class="iptv-v33__meta"></div>');
        var chList = $('<div class="iptv-v33__list"></div>');
        var previewBox = $('<div class="iptv-v33__preview"><div class="iptv-v33__preview-media"><video class="iptv-v33__preview-video" muted autoplay playsinline></video><div class="iptv-v33__preview-label"><span class="iptv-v33__preview-live"></span>LIVE PREVIEW</div><div class="iptv-v33__preview-status">Попередній перегляд</div></div><div class="iptv-v33__preview-info"><div class="iptv-v33__preview-channel"><div class="iptv-v33__preview-logo"><span>📺</span></div><div style="min-width:0;flex:1"><div class="iptv-v33__preview-name">Виберіть канал</div><div class="iptv-v33__preview-group">IPTV</div></div></div><div class="iptv-v33__preview-program"><div class="iptv-v33__preview-program-title">Телепрограма недоступна</div><div class="iptv-v33__preview-program-time"></div></div></div></div>');

        var previewEngine = createPreviewEngine(previewBox.find('video'), previewBox.find('.iptv-v33__preview-status'));
        window.iptvStopPreview = function () { previewEngine.stop(); };

        var view, channelItems = [], groupItems = [], currentList = [];
        var focusIndex = 0, groupFocus = 0, prevChEl = null, prevGrpEl = null, previewTimer = null, destroyed = false;

        function clearTimer() { if (previewTimer) { clearTimeout(previewTimer); previewTimer = null; } }

        function setLogo(box, url) {
            box.empty();
            if (!url) return box.append('<span>📺</span>');
            var img = $('<img alt="" loading="lazy" decoding="async">').attr('src', url);
            img.on('error', function () { box.empty().append('<span>📺</span>'); });
            box.append(img);
        }

        function currentChannels() {
            if (!view) return [];
            if (STATE.activeGroup === '__fav__') return view.all.filter(function (c) { return isFav(c.url); });
            return (!STATE.activeGroup || STATE.activeGroup === '__all__') ? view.all : (view.groups[STATE.activeGroup] || []);
        }

        function updatePreviewInfo(ch) {
            var nameEl = previewBox.find('.iptv-v33__preview-name'), grpEl = previewBox.find('.iptv-v33__preview-group');
            var logoEl = previewBox.find('.iptv-v33__preview-logo'), progEl = previewBox.find('.iptv-v33__preview-program-title'), timeEl = previewBox.find('.iptv-v33__preview-program-time');
            if (!ch) {
                nameEl.text('Виберіть канал'); grpEl.text('IPTV'); setLogo(logoEl, '');
                progEl.text('Телепрограма недоступна'); timeEl.text(''); return;
            }
            nameEl.text(ch.name || 'Без назви'); grpEl.text(ch.group || 'Без групи'); setLogo(logoEl, ch.logo);
            var p = getCurrentProgram(ch);
            progEl.text(p ? p.title : 'Телепрограма недоступна');
            timeEl.text(p ? fmtTime(p.start) + ' – ' + fmtTime(p.stop) + ' · ' + programProgress(p) + '%' : '');
        }

        function syncPreview(immediate) {
            if (destroyed) return;
            clearTimer();
            if (!sget('iptv_preview_enabled', true)) { previewBox.hide(); return previewEngine.stop(); }
            previewBox.show();
            if (STATE.panelFocus !== 'channels') return previewEngine.stop();
            var ch = currentList[focusIndex];
            updatePreviewInfo(ch);
            if (!ch) return previewEngine.stop();
            if (immediate) previewEngine.start(ch);
            else previewTimer = setTimeout(function () { previewTimer = null; if (!destroyed && STATE.panelFocus === 'channels') previewEngine.start(ch); }, 120);
        }

        function renderChannels() {
            channelItems = []; prevChEl = null;
            currentList = currentChannels();
            titleEl.text(STATE.activeGroup === '__fav__' ? '★ Обране' : (STATE.activeGroup === '__all__' ? 'Усі канали' : (STATE.activeGroup || 'Канали')));
            metaEl.text(currentList.length + ' каналів · затисніть ОК для меню');

            if (!currentList.length) {
                chList.html('<div class="iptv-v33__empty">Немає каналів</div>');
                previewEngine.stop(); updatePreviewInfo(null); return;
            }

            var frag = document.createDocumentFragment();
            currentList.forEach(function (ch, i) {
                var p = getCurrentProgram(ch), prog = programProgress(p);
                var epgTxt = p ? fmtTime(p.start) + '–' + fmtTime(p.stop) + '  ' + p.title : (ch.group || '');
                var row = $('<div class="iptv-v33__ch selector" data-index="' + i + '"><div class="iptv-v33__ch-num">' + (i + 1) + '</div><div class="iptv-v33__ch-logo"></div><div class="iptv-v33__ch-body"><div class="iptv-v33__ch-name">' + esc(ch.name + (isFav(ch.url) ? ' ★' : '')) + '</div><div class="iptv-v33__ch-epg">' + esc(epgTxt) + '</div>' + (p ? '<div class="iptv-v33__progress"><div class="iptv-v33__progress-bar" style="width:' + prog + '%"></div></div>' : '') + '</div></div>');
                setLogo(row.find('.iptv-v33__ch-logo'), ch.logo);

                row.on('hover:enter click', function () { groupPositions[STATE.activeGroup] = focusIndex; playChannel(ch, currentList); });
                row.on('hover:long', function () {
                    showChannelMenu(ch, function (u) {
                        if (STATE.activeGroup === '__fav__') { renderChannels(); applyFocus(true); }
                        else if (channelItems[i] && u) channelItems[i].find('.iptv-v33__ch-name').text(u.name + (isFav(u.url) ? ' ★' : ''));
                    });
                });
                frag.appendChild(row[0]);
                channelItems.push(row);
            });

            chList[0].innerHTML = ''; chList[0].appendChild(frag);
            focusIndex = groupPositions[STATE.activeGroup] != null ? Math.min(groupPositions[STATE.activeGroup], Math.max(0, channelItems.length - 1)) : 0;
        }

        function renderGroups() {
            groupItems = []; prevGrpEl = null;
            var items = [
                { id: '__fav__', title: '★ Обране', count: view.all.filter(function (c) { return isFav(c.url); }).length },
                { id: '__all__', title: 'Усі канали', count: view.all.length }
            ].concat(view.order.map(function (g) { return { id: g, title: g, count: view.groups[g].length }; }));

            var frag = document.createDocumentFragment();
            items.forEach(function (g, i) {
                var row = $('<div class="iptv-v33__grp selector' + (STATE.activeGroup === g.id ? ' active' : '') + '" data-index="' + i + '"><span>' + esc(g.title) + '</span><span class="iptv-v33__grp-count">' + g.count + '</span></div>');
                row.on('hover:enter click', function () {
                    groupPositions[STATE.activeGroup] = focusIndex;
                    previewEngine.stop();
                    STATE.activeGroup = g.id; sset('iptv_last_group', g.id);
                    renderGroups(); renderChannels();
                    STATE.panelFocus = 'channels'; applyFocus(true);
                });
                frag.appendChild(row[0]);
                groupItems.push(row);
            });
            grpList[0].innerHTML = ''; grpList[0].appendChild(frag);
            groupFocus = Math.min(groupFocus, Math.max(0, groupItems.length - 1));
        }

        function applyFocus(immediatePreview) {
            if (prevChEl) { prevChEl.removeClass('focus'); prevChEl = null; }
            if (prevGrpEl) { prevGrpEl.removeClass('focus'); prevGrpEl = null; }

            var isGroups = STATE.panelFocus === 'groups', el = isGroups ? groupItems[groupFocus] : channelItems[focusIndex];
            if (el && el[0]) {
                el.addClass('focus');
                if (isGroups) prevGrpEl = el; else prevChEl = el;
                var box = isGroups ? grpList[0] : chList[0], node = el[0];
                if (node.offsetTop < box.scrollTop) box.scrollTop = node.offsetTop;
                else if (node.offsetTop + node.offsetHeight > box.scrollTop + box.clientHeight) box.scrollTop = node.offsetTop + node.offsetHeight - box.clientHeight;
            }
            syncPreview(!!immediatePreview);
        }

        this.create = function () {
            injectStyle();
            side.append(grpList);
            main.append($('<div class="iptv-v33__head"></div>').append(titleEl, metaEl), $('<div class="iptv-v33__content"></div>').append(chList, previewBox));
            html.append(side, main);

            view = buildView();
            var mode = sget('iptv_start', 'last'), last = sget('iptv_last_group', '');
            STATE.activeGroup = mode === 'fav' ? '__fav__' : (mode === 'all' ? '__all__' : (view.groups[last] ? last : (view.order[0] || '__all__')));
            STATE.panelFocus = 'channels';
            renderGroups(); renderChannels(); applyFocus(true);

            if (STATE.epgLoading) STATE.epgWaiters.push(function () { if (!destroyed) { renderChannels(); applyFocus(true); } });
            return html;
        };

        this.start = function () {
            Lampa.Controller.add('content', {
                toggle: function () { Lampa.Controller.collectionSet(html); applyFocus(true); },
                left: function () {
                    if (STATE.panelFocus === 'channels') { groupPositions[STATE.activeGroup] = focusIndex; STATE.panelFocus = 'groups'; applyFocus(true); }
                    else Lampa.Controller.toggle('menu');
                },
                right: function () { if (STATE.panelFocus === 'groups') { STATE.panelFocus = 'channels'; applyFocus(true); } },
                up: function () {
                    if (STATE.panelFocus === 'channels') { if (focusIndex > 0) { focusIndex--; groupPositions[STATE.activeGroup] = focusIndex; } else return Lampa.Controller.toggle('head'); }
                    else { if (groupFocus > 0) groupFocus--; else return Lampa.Controller.toggle('head'); }
                    applyFocus(false);
                },
                down: function () {
                    if (STATE.panelFocus === 'channels') { if (focusIndex < channelItems.length - 1) { focusIndex++; groupPositions[STATE.activeGroup] = focusIndex; } }
                    else if (groupFocus < groupItems.length - 1) groupFocus++;
                    applyFocus(false);
                },
                enter: function () { var el = STATE.panelFocus === 'groups' ? groupItems[groupFocus] : channelItems[focusIndex]; if (el) el.trigger('hover:enter'); },
                long: function () {
                    if (STATE.panelFocus !== 'channels' || !currentList[focusIndex]) return;
                    var ch = currentList[focusIndex];
                    showChannelMenu(ch, function (u) {
                        if (STATE.activeGroup === '__fav__') { renderChannels(); applyFocus(true); }
                        else if (channelItems[focusIndex] && u) channelItems[focusIndex].find('.iptv-v33__ch-name').text(u.name + (isFav(u.url) ? ' ★' : ''));
                    });
                },
                back: function () { clearTimer(); previewEngine.stop(); Lampa.Activity.backward(); }
            });
            Lampa.Controller.toggle('content');
        };

        this.pause = function () { clearTimer(); previewEngine.stop(); };
        this.stop = function () { clearTimer(); previewEngine.stop(); };
        this.render = function () { return html; };
        this.destroy = function () {
            destroyed = true; clearTimer(); previewEngine.destroy();
            if (window.iptvStopPreview) { try { delete window.iptvStopPreview; } catch (e) { window.iptvStopPreview = null; } }
            html.remove();
        };
    }

    /* ================= SETTINGS & INIT ================= */

    function showLists(backFn) {
        var lists = getLists(), active = activeList();
        var items = lists.map(function (l) {
            return { title: (active && active.id === l.id ? '● ' : '') + l.name, subtitle: l.url, act: 'pick', id: l.id, name: l.name };
        }).concat([{ title: '+ Додати плейлист', act: 'add' }]);
        if (lists.length) items.push({ title: 'Видалити плейлист', act: 'del' });

        function finish() { if (typeof backFn === 'function') backFn(); backToSettings(); }

        selectShow({
            title: 'Плейлисти', items: items, onBack: finish,
            onSelect: function (item) {
                if (item.act === 'pick') {
                    sset('iptv_active', item.id); STATE.loaded = false; STATE.loadedId = null;
                    noty('Активний: ' + item.name); showLists(backFn);
                } else if (item.act === 'add') {
                    addPlaylist(function () { showLists(backFn); });
                } else if (item.act === 'del') {
                    selectShow({
                        title: 'Видалити плейлист',
                        items: getLists().map(function (l) { return { title: l.name, id: l.id }; }),
                        onBack: function () { showLists(backFn); },
                        onSelect: function (it) {
                            var rest = getLists().filter(function (l) { return l.id !== it.id; });
                            sset('iptv_lists', rest);
                            if (sget('iptv_active', '') === it.id) sset('iptv_active', rest[0] ? rest[0].id : '');
                            STATE.loaded = false; STATE.loadedId = null;
                            noty('Плейлист видалено'); showLists(backFn);
                        }
                    });
                }
            }
        });
    }

    function addSettings() {
        if (!Lampa.SettingsApi || !Lampa.SettingsApi.addComponent) return;
        Lampa.SettingsApi.addComponent({ component: 'iptv_player_33', name: 'IPTV', icon: ICON });

        function addParam(param, field, onChange) {
            Lampa.SettingsApi.addParam({ component: 'iptv_player_33', param: param, field: field, onChange: onChange });
        }
        function btn(name, title, desc, fn) { addParam({ name: name, type: 'button' }, { name: title, description: desc || '' }, fn); }

        addParam({ name: 'iptv_start', type: 'select', values: { last: 'Остання група', fav: 'Обране', all: 'Усі канали' }, default: 'last' }, { name: 'Відкривати при вході', description: 'Початкова група каналів' });
        addParam({ name: 'iptv_preview_enabled', type: 'trigger', default: true }, { name: 'Мініперегляд каналів', description: 'Автоматично відтворювати вибраний канал у списку' }, function (v) { if (v === false && window.iptvStopPreview) window.iptvStopPreview(); });
        addParam({ name: 'iptv_ui_logo_size', type: 'select', values: { small: 'Компактні', normal: 'Стандартні', large: 'Великі' }, default: 'normal' }, { name: 'Розмір логотипів', description: 'Змінити розмір іконок каналів у списку' }, injectStyle);
        addParam({ name: 'iptv_ui_progress', type: 'trigger', default: true }, { name: 'Шкала прогресу передачі', description: 'Показувати смужку виконання поточної програми' }, injectStyle);
        addParam({ name: 'iptv_sort_az', type: 'trigger', default: false }, { name: 'Сортувати за алфавітом', description: 'Вимкнено — порядок M3U' });

        btn('iptv_s_lists_33', 'Плейлисти', 'Додати, вибрати або видалити', function () { showLists(backToSettings); });
        btn('iptv_s_epg_33', 'Оновити EPG', 'Примусове оновлення телепрограми', function () {
            loadPlaylist(false, function () { if (STATE.loaded) maybeLoadEpg(true); }, true);
            setTimeout(backToSettings, 100);
        });
        btn('iptv_s_epgclear_33', 'Очистити кеш EPG', 'Видалити збережену телепрограму', function () {
            sset(EPG_KEY, null); STATE.epg = null; STATE.epgStats = null; noty('Кеш EPG очищено');
            setTimeout(backToSettings, 100);
        });
        btn('iptv_s_epgdiag_33', 'Діагностика EPG', 'Статистика каналів, програм, пакетів і кешу', function () {
            var st = STATE.epgStats, ids = epgIds();
            if (!st) return noty('EPG: немає статистики. Каналів із tvg-id: ' + ids.length);
            selectShow({
                title: 'Діагностика EPG',
                items: [
                    'Каналів із tvg-id: ' + ids.length, 'Запитано у Worker: ' + (st.requested || 0),
                    'Файлів знайдено: ' + (st.found || 0), 'Файлів відсутні: ' + (st.missing || 0),
                    'Каналів із програмами: ' + (st.programChannels || 0), 'Без розібраної програми: ' + (st.noProgramChannels || 0),
                    'Помилкових пакетів: ' + (st.failedBatches || 0), 'Усього пакетів: ' + (st.batches || 0),
                    'Використовується кеш: ' + (st.cacheUsed ? 'Так' : 'Ні'), 'Кеш збережено: ' + (st.cacheSaved ? 'Так' : 'Ні'),
                    'Розмір кешу: ' + (st.cacheSize || 0) + ' симв. (' + formatBytes(st.cacheSize || 0) + ')',
                    'Ліміт кешу: ' + (st.cacheLimit || EPG_CACHE_LIMIT) + ' символів',
                    'Причина помилки: ' + (st.cacheError || 'немає'), st.message || 'EPG Proxy 2.0.2'
                ].map(function (t) { return { title: t }; }),
                onSelect: function () {},
                onBack: backToSettings
            });
        });
        btn('iptv_s_reload_33', 'Оновити плейлист і EPG', 'Примусове оновлення плейлиста та телепрограми', function () {
            loadPlaylist(true, function () { if (STATE.loaded) maybeLoadEpg(true); }, true);
            setTimeout(backToSettings, 100);
        });
    }

    function open() {
        loadPlaylist(false, function () {
            if (!STATE.loaded) return noty('Додайте плейлист у Налаштування → IPTV');
            Lampa.Activity.push({ url: '', title: 'IPTV', component: 'iptv_main_33', page: 1 });
        });
    }

    function addMenuButton() {
        var menu = $('.menu .menu__list').eq(0);
        if (!menu.length) return false;
        menu.find('[data-action="iptv_player_33"]').remove();
        var item = $('<li class="menu__item selector" data-action="iptv_player_33"><div class="menu__ico">' + ICON + '</div><div class="menu__text">IPTV</div></li>');
        item.on('hover:enter click', open);
        menu.append(item);
        return true;
    }

    function start() {
        if (STATE.started) return;
        if (!$('.menu .menu__list').length) return setTimeout(start, 500);
        STATE.started = true;
        Lampa.Component.add('iptv_main_33', MainPanel);
        try { addSettings(); } catch (e) { console.log('[IPTV 3.3.5] Settings error:', e); }
        try { addMenuButton(); } catch (e) { console.log('[IPTV 3.3.5] Menu error:', e); }
    }

    if (window.appready) start();
    else Lampa.Listener.follow('app', function (e) { if (e.type === 'ready') start(); });
})();
