/* Lift for Lampa v0.2.9 (Simple Quality + Dubbing menu, HLS + DASH 4K support). Standalone script. */
(function (root) {
    'use strict';

    var DISCOVERY = 'https://borov.sourcecraft.site/domains/domains.txt';
    var FALLBACK = 'twemd.ws\nfaphz.com\nlateremb.ws\nembandr.ws\nniteface.ws\ntfil.net';
    var VERSION = '0.2.9';

    function unique(items) {
        return items.filter(function (x, i) { return items.indexOf(x) === i; });
    }

    function escape(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
            return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
        });
    }

    function host(value) {
        var match = String(value || '').trim().match(/^(?:https:\/\/)?((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63})\/?$/i);
        return match ? match[1].toLowerCase() : '';
    }

    function domains(text) {
        return unique(String(text || '').split(/\s+/).map(function (s) {
            var h = host(s);
            return h ? 'https://' + (h.indexOf('api.') === 0 ? h : 'api.' + h) : '';
        }).filter(Boolean));
    }

    function mediaURL(value) {
        if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return '';
        try {
            var u = new URL(value);
            return u.hostname && !u.username && !u.password ? value : '';
        } catch (_) {
            return '';
        }
    }

    function mediaCandidates(url, mirrors) {
        if (!mediaURL(url)) return [];
        return unique([url].concat((Array.isArray(mirrors) ? mirrors : []).map(function (h) {
            h = host(h);
            return h ? url.replace(/^(https?:\/\/)[^/]+/, '$1' + h) : '';
        }).filter(Boolean)));
    }

    function searchItems(data) {
        if (!data || !Array.isArray(data.items)) throw new Error('Некорректный ответ поиска Lift');
        return data.items.filter(function (x) {
            return x && /^\d+$/.test(String(x.id)) && Number(x.id) > 0 && typeof x.name === 'string';
        });
    }

    function normalizeTitle(value) {
        var title = String(value || '').toLowerCase();
        if (title.normalize) title = title.normalize('NFKC');
        return title.replace(/ё/g, 'е').replace(/[\s.,:;!?"'«»“”‘’()\[\]{}\-–—_]+/g, ' ').trim();
    }

    function matchMovie(items, movie) {
        var tv = movie.media_type === 'tv' || (movie.media_type !== 'movie' && Boolean(movie.first_air_date || movie.original_name || (movie.name && !movie.title)));
        var year = String((tv ? movie.first_air_date : movie.release_date) || movie.year || '').slice(0, 4);
        if (!/^[12]\d{3}$/.test(year)) return null;
        var original = normalizeTitle(movie.original_title || movie.original_name);
        var titles = unique([normalizeTitle(movie.title), normalizeTitle(movie.name), original].filter(Boolean));
        var seen = {};
        var exact = items.filter(function (item) {
            var knownType = (tv ? [3, 5, 7] : [1, 2, 6]).indexOf(Number(item.type)) >= 0;
            if (!knownType || String(item.year) !== year || seen[item.id]) return false;
            var itemOriginal = normalizeTitle(item.origin_name);
            if (original && itemOriginal && original !== itemOriginal) return false;
            var titleMatch = titles.indexOf(normalizeTitle(item.name)) >= 0 || (itemOriginal && titles.indexOf(itemOriginal) >= 0);
            if (!titleMatch) return false;
            seen[item.id] = true;
            return true;
        });
        return exact.length === 1 ? exact[0] : null;
    }

    function entries(data) {
        if (!data || typeof data !== 'object') throw new Error('Некорректный плейлист Lift');
        var result = [];
        function add(item, season) {
            if (!item || typeof item !== 'object') return;
            var streams = {};
            ['hls', 'dash_vp9', 'dash_av1'].forEach(function (key) {
                var url = mediaURL((item.streams || {})[key]);
                if (url) streams[key] = url;
            });
            if (!Object.keys(streams).length) return;
            var audio = item.audio || {};
            result.push({
                key: String(item.video_key || item.id || ''),
                title: String(item.title || data.title || 'Lift'),
                season: season,
                episode: season == null ? null : String(item.episode == null ? '' : item.episode),
                label: String(item.episode_label || item.episode || ''),
                streams: streams,
                mirrors: Array.isArray(data.video_domains) ? data.video_domains : [],
                subtitles: (Array.isArray(item.cc) ? item.cc : []).filter(function (s) {
                    return s && mediaURL(s.url);
                }).map(function (s) {
                    return { label: String(s.name || 'Субтитры'), url: s.url };
                }),
                tracks: (Array.isArray(audio.names) ? audio.names : []).map(function (name) {
                    return { name: String(name) };
                })
            });
        }
        if (data.streams) add(data, null);
        else if (Array.isArray(data.seasons)) {
            data.seasons.forEach(function (s) {
                if (s && Array.isArray(s.episodes) && /^\d+$/.test(String(s.season == null ? 1 : s.season))) {
                    s.episodes.forEach(function (e) { add(e, Number(s.season == null ? 1 : s.season)); });
                }
            });
        }
        if (!result.length) throw new Error('В плейлисте Lift нет доступных видео');
        return result;
    }

    function firstValid(hosts, request, validate) {
        return new Promise(function (resolve, reject) {
            if (!hosts.length) return reject(new Error('Нет доступных серверов Lift'));
            var remaining = hosts.length, settled = false;
            hosts.forEach(function (h) {
                var started = Date.now();
                Promise.resolve().then(function () { return request(h); }).then(function (data) {
                    var val = validate(data);
                    if (!settled) {
                        settled = true;
                        resolve({ host: h, value: val, rtt: Date.now() - started });
                    }
                }).catch(function () {
                    if (!--remaining && !settled) reject(new Error('Серверы Lift не ответили. Попробуйте позже.'));
                });
            });
        });
    }

    function collectPlaylists(hosts, request, validate) {
        return Promise.all(hosts.map(function (h) {
            var started = Date.now();
            return Promise.resolve().then(function () { return request(h); }).then(function (data) {
                return { host: h, value: validate(data), rtt: Date.now() - started };
            }).catch(function () { return null; });
        })).then(function (responses) {
            responses = responses.filter(Boolean);
            if (!responses.length) throw new Error('Серверы Lift не ответили. Попробуйте позже.');
            var merged = {}, best = responses[0];
            function richer(a, b) {
                var ar = [a.streams.hls ? 1 : 0, Object.keys(a.streams).length, a.tracks.length, a.subtitles.length];
                var br = [b.streams.hls ? 1 : 0, Object.keys(b.streams).length, b.tracks.length, b.subtitles.length];
                for (var i = 0; i < ar.length; i++) if (ar[i] !== br[i]) return ar[i] > br[i];
                return false;
            }
            responses.forEach(function (response) {
                if (response.value.length > best.value.length) best = response;
                response.value.forEach(function (entry) {
                    var key = entry.season == null ? 'movie' : entry.season + ':' + (entry.episode || entry.key);
                    if (!merged[key] || richer(entry, merged[key])) merged[key] = entry;
                });
            });
            var result = Object.keys(merged).map(function (key) { return merged[key]; });
            result.sort(function (a, b) {
                if (a.season !== b.season) return Number(a.season) - Number(b.season);
                var ae = Number(a.episode), be = Number(b.episode);
                if (a.episode && b.episode && isFinite(ae) && isFinite(be) && ae !== be) return ae - be;
                return String(a.episode || '').localeCompare(String(b.episode || ''));
            });
            return { host: best.host, value: result, rtt: best.rtt };
        });
    }

    function qualityName(height) {
        var h = Number(height) || 0;
        if (h >= 2000) return '4K';
        if (h >= 1350) return '1440p';
        if (h >= 1000) return '1080p';
        if (h >= 680) return '720p';
        if (h >= 460) return '480p';
        if (h >= 340) return '360p';
        return h ? h + 'p' : 'Auto';
    }

    function parseHlsQualities(text, baseUrl) {
        if (!/^\s*#EXTM3U/.test(text)) return [];
        var lines = String(text).split(/\r?\n/);
        var byLabel = {};
        for (var i = 0; i < lines.length; i++) {
            var line = lines[i].trim();
            if (line.indexOf('#EXT-X-STREAM-INF:') !== 0) continue;
            var attrs = {}, m, re = /([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g;
            while ((m = re.exec(line.slice(18)))) attrs[m[1]] = m[2] == null ? m[3] : m[2];
            var size = /^(\d+)x(\d+)$/i.exec(attrs.RESOLUTION || '');
            var nextUrl = '';
            for (var j = i + 1; j < lines.length; j++) {
                var cand = lines[j].trim();
                if (!cand || cand.charAt(0) === '#') continue;
                nextUrl = cand;
                break;
            }
            if (!nextUrl) continue;
            try { nextUrl = new URL(nextUrl, baseUrl).href; } catch (_) {}
            var height = size ? Number(size[2]) : 0;
            var bandwidth = Number(attrs.BANDWIDTH) || 0;
            var label = qualityName(height);
            if (!byLabel[label] || bandwidth > byLabel[label].bandwidth) {
                byLabel[label] = { label: label, height: height, bandwidth: bandwidth, url: nextUrl };
            }
        }
        return Object.keys(byLabel).map(function (k) { return byLabel[k]; }).sort(function (a, b) {
            return b.height - a.height || b.bandwidth - a.bandwidth;
        });
    }

    function parseDashQualities(text, baseUrl) {
        if (!text || text.indexOf('<MPD') < 0 || !root.DOMParser) return [];
        var doc = new root.DOMParser().parseFromString(text, 'application/xml');
        if (doc.getElementsByTagName('parsererror').length) return [];
        var reps = doc.getElementsByTagNameNS('*', 'Representation');
        var byLabel = {};
        for (var i = 0; i < reps.length; i++) {
            var rep = reps[i];
            var adapt = rep.parentNode;
            var mime = rep.getAttribute('mimeType') || (adapt && adapt.getAttribute('mimeType')) || '';
            var ctype = rep.getAttribute('contentType') || (adapt && adapt.getAttribute('contentType')) || '';
            if (ctype !== 'video' && mime.indexOf('video/') !== 0) continue;
            var h = Number(rep.getAttribute('height') || (adapt && adapt.getAttribute('height')) || 0);
            var bw = Number(rep.getAttribute('bandwidth') || 0);
            if (!h) continue;
            var label = qualityName(h);
            if (!byLabel[label] || bw > byLabel[label].bandwidth) {
                byLabel[label] = { label: label, height: h, bandwidth: bw, url: baseUrl };
            }
        }
        return Object.keys(byLabel).map(function (k) { return byLabel[k]; }).sort(function (a, b) {
            return b.height - a.height || b.bandwidth - a.bandwidth;
        });
    }

    var core = {
        collectPlaylists: collectPlaylists,
        matchMovie: matchMovie,
        domains: domains,
        entries: entries,
        searchItems: searchItems,
        firstValid: firstValid,
        escape: escape,
        mediaCandidates: mediaCandidates
    };

    if (typeof module === 'object' && module.exports && !root.document) {
        module.exports = core;
        return;
    }

    if (!root.document || root.lampa_lift_plugin) return;
    root.lampa_lift_plugin = true;

    var L, discoveryCache, installed = false;
    var ICON = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"></rect><path d="M10 9.5v5l4-2.5z" fill="currentColor"></path></svg>';
    var FORMAT_ORDER = ['hls', 'dash_vp9', 'dash_av1'];
    var HOST_TTL = 12 * 3600 * 1000;
    var CACHE_TTL = 5 * 60 * 1000;
    var responseCache = {};
    var manifestCache = {};

    function ukrainianScore(name) {
        var s = String(name || '').toLowerCase().replace(/ё/g, 'е').replace(/\s+/g, ' ').trim();
        if (!s) return -1;
        var hasUa = /(?:^|[\s(/[\-_])(ua|ukr|uk|укр|україн\w*)(?:$|[\s)/\]\-_,:])|🇺🇦/i.test(s);
        if (!hasUa) return -1;
        var score = 100;
        if (/дубл|dub/.test(s)) score += 30;
        else if (/багатоголос|multi|mvo/.test(s)) score += 20;
        else if (/закадр|vo|voice/.test(s)) score += 10;
        return score;
    }

    function pickTrackIndex(tracks) {
        if (!Array.isArray(tracks) || !tracks.length) return -1;
        var bestIdx = -1, bestScore = -1;
        for (var i = 0; i < tracks.length; i++) {
            var sc = ukrainianScore(tracks[i].name);
            if (sc > bestScore) { bestScore = sc; bestIdx = i; }
        }
        return bestIdx >= 0 ? bestIdx : 0;
    }

    function pickPrimaryFormat(entry) {
        var streams = (entry && entry.streams) || {};
        for (var i = 0; i < FORMAT_ORDER.length; i++) {
            if (streams[FORMAT_ORDER[i]]) return FORMAT_ORDER[i];
        }
        return Object.keys(streams)[0] || 'hls';
    }

    function sid() {
        var s = L.Storage.get('lift_lite_sid', '');
        if (!s) {
            s = 'lp' + Math.random().toString(36).slice(2) + Date.now().toString(36);
            L.Storage.set('lift_lite_sid', s);
        }
        return s;
    }

    function hevc() {
        try {
            if (L.Platform && L.Platform.is('android')) return 1;
            var t = 'video/mp4; codecs="hvc1.1.6.L153.90"';
            if (root.MediaSource && MediaSource.isTypeSupported && MediaSource.isTypeSupported(t)) return 1;
            if (root.document.createElement('video').canPlayType(t)) return 1;
        } catch (_) {}
        return 0;
    }

    function addToHistory(movie) {
        try {
            if (movie && movie.id && L.Favorite) L.Favorite.add('history', movie, 100);
        } catch (_) {}
    }

    function getHostStats() {
        var st = L.Storage.get('lift_host_stats_v1', {});
        return st && typeof st === 'object' && !Array.isArray(st) ? st : {};
    }

    function recordHostRtt(h, rtt) {
        try {
            var st = getHostStats();
            var prev = st[h] || { rtt: rtt, time: Date.now() };
            st[h] = { rtt: Math.round(prev.rtt * 0.6 + (rtt || 500) * 0.4), time: Date.now() };
            L.Storage.set('lift_host_stats_v1', st);
        } catch (_) {}
    }

    function sortedHosts(found) {
        var stats = getHostStats(), now = Date.now();
        var list = unique([].concat(found || [], domains(FALLBACK)));
        list.sort(function (a, b) {
            var sa = stats[a], sb = stats[b];
            var va = sa && (now - sa.time < HOST_TTL) ? sa.rtt : 999999;
            var vb = sb && (now - sb.time < HOST_TTL) ? sb.rtt : 999999;
            return va - vb;
        });
        return list;
    }

    function session() {
        var s = { closed: false, pending: [] };
        s.abort = function () {
            s.closed = true;
            s.pending.slice().forEach(function (xhr) { try { xhr.abort(); } catch (_) {} });
            s.pending = [];
        };
        return s;
    }

    function request(s, url, json, timeout) {
        return new Promise(function (resolve, reject) {
            if (s.closed) return reject(new Error('cancelled'));
            var xhr = new XMLHttpRequest();
            s.pending.push(xhr);
            function finish(error, value) {
                var i = s.pending.indexOf(xhr);
                if (i >= 0) s.pending.splice(i, 1);
                if (error) reject(error);
                else resolve(value);
            }
            xhr.open('GET', url, true);
            xhr.timeout = timeout || 6000;
            xhr.onload = function () {
                if (s.closed) return finish(new Error('cancelled'));
                if (xhr.status < 200 || xhr.status >= 300) return finish(new Error('HTTP ' + xhr.status));
                try {
                    finish(null, json ? JSON.parse(xhr.responseText) : xhr.responseText);
                } catch (_) {
                    finish(new Error('Некорректный ответ Lift'));
                }
            };
            xhr.onerror = xhr.ontimeout = xhr.onabort = function () {
                finish(new Error('Сеть недоступна'));
            };
            xhr.send();
        });
    }

    function discover(s) {
        if (!discoveryCache) {
            var saved = L.Storage.get('lift_domains_v1', {});
            if (saved && Date.now() - saved.time < 86400000 && Array.isArray(saved.hosts)) discoveryCache = saved;
        }
        if (discoveryCache && Date.now() - discoveryCache.time < 86400000) {
            return Promise.resolve(domains(discoveryCache.hosts.join('\n')));
        }
        return request(s, DISCOVERY, false, 3000).then(function (text) {
            var found = domains(text);
            if (!found.length) throw new Error('empty discovery');
            discoveryCache = { time: Date.now(), hosts: found };
            L.Storage.set('lift_domains_v1', discoveryCache);
            return found;
        }).catch(function () { return []; });
    }

    function api(s, path, validate, collect) {
        var cacheKey = (collect ? 'c:' : 'f:') + path;
        var cached = responseCache[cacheKey];
        if (cached && Date.now() - cached.time < CACHE_TTL) {
            return Promise.resolve(cached.value);
        }
        return discover(s).then(function (found) {
            if (s.closed) throw new Error('cancelled');
            var hosts = sortedHosts(found);
            var group = session();
            var abortGroup = { abort: group.abort };
            s.pending.push(abortGroup);
            function cleanup() {
                group.abort();
                var i = s.pending.indexOf(abortGroup);
                if (i >= 0) s.pending.splice(i, 1);
            }
            var strategy = collect ? collectPlaylists : firstValid;
            return strategy(hosts, function (h) {
                return request(group, h + path, true, collect ? 4000 : 6000);
            }, validate).then(function (result) {
                cleanup();
                if (s.closed) throw new Error('cancelled');
                recordHostRtt(result.host, result.rtt);
                responseCache[cacheKey] = { time: Date.now(), value: result.value };
                return result.value;
            }, function (e) {
                cleanup();
                throw e;
            });
        });
    }

    function readManifest(s, entry, format, timeout) {
        var baseUrl = entry.streams[format];
        var cacheKey = format + ':' + baseUrl;
        var cached = manifestCache[cacheKey];
        if (cached && Date.now() - cached.time < CACHE_TTL) {
            return Promise.resolve(cached.value);
        }
        var candidates = mediaCandidates(baseUrl, entry.mirrors);
        function next(i) {
            if (s.closed) return Promise.reject(new Error('cancelled'));
            if (i >= candidates.length) return Promise.reject(new Error('Видеосерверы Lift недоступны'));
            return request(s, candidates[i], false, timeout || 3500).then(function (text) {
                if (format === 'hls' ? !/^\s*#EXTM3U/.test(text) : !/<MPD[\s>]/.test(text)) throw new Error('invalid manifest');
                var qualities = format === 'hls' ? parseHlsQualities(text, candidates[i]) : parseDashQualities(text, candidates[i]);
                var res = { url: candidates[i], text: text, qualities: qualities };
                manifestCache[cacheKey] = { time: Date.now(), value: res };
                return res;
            }).catch(function () { return next(i + 1); });
        }
        return next(0);
    }

    function collectAllQualities(s, entry, done) {
        var streams = (entry && entry.streams) || {};
        var formats = FORMAT_ORDER.filter(function (f) { return Boolean(streams[f]); });
        var merged = {};
        var pending = formats.length;
        var fallbackFmt = streams.hls ? 'hls' : (formats[0] || 'hls');
        var fallbackUrl = streams[fallbackFmt] || '';

        if (!pending) return done([], fallbackFmt, fallbackUrl);

        formats.forEach(function (fmt) {
            var timeout = fmt === 'hls' ? 3000 : 1800;
            readManifest(s, entry, fmt, timeout).then(function (manifest) {
                if (fmt === 'hls' && manifest.url) {
                    fallbackFmt = 'hls';
                    fallbackUrl = manifest.url;
                }
                var list = manifest.qualities || [];
                list.forEach(function (q) {
                    var prev = merged[q.label];
                    var preferCurrent = !prev ||
                        (q.height >= 2000 && prev.height < 2000) ||
                        (fmt === 'hls' && prev.fmt !== 'hls' && q.height <= 1080) ||
                        (q.fmt === prev.fmt && q.bandwidth > prev.bandwidth);

                    if (preferCurrent) {
                        merged[q.label] = {
                            label: q.label,
                            height: q.height,
                            bandwidth: q.bandwidth,
                            url: q.url,
                            fmt: fmt
                        };
                    }
                });
            }).catch(function () {}).then(function () {
                if (!--pending) {
                    var arr = Object.keys(merged).map(function (k) { return merged[k]; }).sort(function (a, b) {
                        return b.height - a.height || b.bandwidth - a.bandwidth;
                    });
                    done(arr, fallbackFmt, fallbackUrl);
                }
            });
        });
    }

    function payload(entry, format, movie, url, trackIndex) {
        var activeTrack = typeof trackIndex === 'number' && trackIndex >= 0 ? trackIndex : pickTrackIndex(entry.tracks);
        var title = entry.season == null ? entry.title : entry.title + ' / S' + entry.season + ' E' + entry.label;
        var hash = L.Utils.hash(['lift', movie.source || 'tmdb', movie.original_name || movie.name ? 'tv' : 'movie', movie.id || entry.key, entry.season, entry.episode].join(':'));
        return {
            url: url || entry.streams[format],
            title: escape(title),
            card: movie,
            season: entry.season,
            episode: entry.episode,
            voice: activeTrack >= 0 && entry.tracks[activeTrack] ? entry.tracks[activeTrack].name : undefined,
            lift: { sid: sid(), hevc: hevc(), season: entry.season, episode: entry.episode },
            timeline: L.Timeline.view(hash, L.Timeline.link ? L.Timeline.link(movie, entry.season, entry.episode) : undefined),
            subtitles: entry.subtitles.map(function (sub) { return { url: sub.url, label: escape(sub.label) }; }),
            translate: {
                active: activeTrack >= 0 ? activeTrack : 0,
                tracks: entry.tracks.map(function (track) { return { name: escape(track.name) }; })
            }
        };
    }

    function Component(object) {
        var self = this, movie = object.movie, explorer = new L.Explorer(object);
        var scroll = new L.Scroll({ mask: true, over: true }), filter = new L.Filter(object);
        var all = [], matches = [], rows = [], last, job, focusTimer, menuLockUntil = 0;
        var busy = false, stopped = false, destroyed = false, reload = false;
        var query = object.search, selectedId, manualSearch = false, menuOpenedOnce = false;
        var cardKey = [movie.source || 'tmdb', movie.original_name || movie.name ? 'tv' : 'movie', movie.id || query].join(':');
        var choices = L.Storage.get('lift_choices_v2', {});
        if (!choices || typeof choices !== 'object' || Array.isArray(choices)) choices = {};
        var saved = choices[cardKey] || {}, season = saved.season, lastKey = saved.last;
        if (/^\d+$/.test(String(saved.id))) selectedId = saved.id;

        function current() { return !destroyed && !stopped && L.Activity.active().activity === self.activity; }
        function live(s) { return current() && job === s && !s.closed; }
        function save() {
            choices[cardKey] = { id: selectedId, season: season, last: lastKey };
            var keys = Object.keys(choices);
            while (keys.length > 200) delete choices[keys.shift()];
            L.Storage.set('lift_choices_v2', choices);
        }
        function begin() {
            if (job) job.abort();
            job = session();
            busy = true;
            self.activity.loader(true);
            return job;
        }
        function finish() { busy = false; self.activity.loader(false); }
        function clear() { clearTimeout(focusTimer); scroll.clear(); rows = []; last = null; }

        function row(title, detail, action, key) {
            var node = root.$('<div class="online selector"><div class="online__body"><div class="online__title"></div><div class="online__quality"></div></div></div>');
            node.find('.online__title').text(title);
            node.find('.online__quality').text(detail || '');
            if (key != null) node.attr('data-lift-entry', key);
            node.on('hover:enter', action);
            node.on('hover:focus', function () {
                last = node[0];
                scroll.update(node, true);
                clearTimeout(focusTimer);
                focusTimer = setTimeout(function () {
                    if (key != null && lastKey !== key) { lastKey = key; save(); }
                }, 250);
            });
            scroll.append(node);
            rows.push(node);
            if (key != null && String(key) === String(lastKey)) last = node[0];
            return node;
        }

        function message(text, retry) {
            clear();
            row(text, 'Нажмите, чтобы повторить поиск', retry || self.search);
            self.activate();
        }

        function error(s, err, retry) {
            if (!live(s)) return;
            finish();
            message(err.message || 'Не удалось загрузить Lift', retry);
        }

        function showQualityAndDubbing(entry) {
            if (!entry || !current() || !L.Select) return self.play(entry);
            if (Date.now() < menuLockUntil) return;
            menuLockUntil = Date.now() + 300;

            var s = begin();
            collectAllQualities(s, entry, function (qualities, fallbackFmt, fallbackUrl) {
                if (!live(s)) return;
                finish();
                var tracks = entry.tracks || [];
                var uaIdx = pickTrackIndex(tracks);
                var hasUa = uaIdx >= 0 && ukrainianScore(tracks[uaIdx].name) >= 0;
                var best = qualities[0];

                var qItems = [
                    {
                        title: '▶ Авто (найкраща якість)',
                        subtitle: [
                            best ? best.label : '',
                            hasUa ? 'UA: ' + tracks[uaIdx].name : (tracks[0] ? tracks[0].name : '')
                        ].filter(Boolean).join(' · '),
                        url: best ? best.url : fallbackUrl,
                        fmt: best ? best.fmt : fallbackFmt,
                        auto: true,
                        selected: true
                    }
                ];

                qualities.forEach(function (q) {
                    var subs = [];
                    if (q.bandwidth) subs.push((q.bandwidth / 1000000).toFixed(1) + ' Мбіт/с');
                    if (q.label === '4K' && q.fmt !== 'hls') subs.push('DASH');
                    qItems.push({
                        title: q.label,
                        subtitle: subs.join(' · '),
                        url: q.url,
                        fmt: q.fmt
                    });
                });

                function chooseDubbing(chosenFmt, chosenUrl) {
                    if (tracks.length <= 1) {
                        self.play(entry, chosenFmt, chosenUrl, tracks.length ? 0 : -1);
                        return;
                    }
                    var tItems = tracks.map(function (t, idx) {
                        var isUa = ukrainianScore(t.name) >= 0;
                        return {
                            title: (isUa ? '★ ' : '') + t.name,
                            subtitle: isUa ? 'Українська' : '',
                            index: idx,
                            selected: idx === (hasUa ? uaIdx : 0)
                        };
                    });
                    L.Select.show({
                        title: 'Дубляж',
                        items: tItems,
                        onSelect: function (tr) {
                            L.Select.hide();
                            self.play(entry, chosenFmt, chosenUrl, tr ? tr.index : 0);
                        },
                        onBack: function () {
                            L.Select.hide();
                            self.activate();
                        }
                    });
                }

                if (!qualities.length) {
                    chooseDubbing(fallbackFmt, fallbackUrl);
                    return;
                }

                L.Select.show({
                    title: 'Якість відео',
                    items: qItems,
                    onSelect: function (q) {
                        L.Select.hide();
                        if (!q) return self.activate();
                        if (q.auto) {
                            self.play(entry, q.fmt, q.url, hasUa ? uaIdx : 0);
                            return;
                        }
                        chooseDubbing(q.fmt, q.url);
                    },
                    onBack: function () {
                        L.Select.hide();
                        self.activate();
                    }
                });
            });
        }

        function updateFilters() {
            var seasons = unique(all.map(function (e) { return e.season; }));
            if (seasons.indexOf(season) < 0) season = seasons[0];
            filter.set('sort', []);
            filter.chosen('sort', []);
            filter.set('filter', seasons.length && seasons[0] != null ? seasons.map(function (n) {
                return { title: 'Сезон ' + n, stype: 'season', season: n, selected: n === season };
            }) : []);
            filter.chosen('filter', season == null ? [] : ['Сезон ' + season]);
        }

        function drawEntries() {
            clear();
            updateFilters();
            var list = all.filter(function (e) { return e.season === season; });
            var nextKey = null;
            for (var i = 0; i < list.length; i++) {
                var k = list[i].key || (list[i].season + ':' + list[i].episode);
                var p = payload(list[i], pickPrimaryFormat(list[i]), movie);
                if (Number(p.timeline.percent || 0) < 90) { nextKey = k; break; }
            }

            list.forEach(function (entry) {
                var key = entry.key || (entry.season + ':' + entry.episode);
                var play = payload(entry, pickPrimaryFormat(entry), movie);
                var pct = Number(play.timeline.percent || 0);
                var status = pct >= 90 ? 'Просмотрено' : (list.length > 1 && key === nextKey && pct > 0 ? 'Далі' : '');
                var voices = entry.tracks.map(function (t) { return t.name; }).join(' / ');
                var details = [status, entry.season == null ? '' : entry.title, voices].filter(Boolean).join(' · ');
                var node = row(
                    entry.season == null ? entry.title : 'Серія ' + entry.label,
                    details,
                    function () { showQualityAndDubbing(entry); },
                    key
                );
                if (L.Timeline.render) node.append(L.Timeline.render(play.timeline));
            });

            if (selectedId) {
                row('Інший реліз / Пошук Lift', 'Переобрати картку', function () {
                    self.search(query);
                }, '__lift_reselect__');
            }

            save();
            self.activate();

            if (!menuOpenedOnce && !manualSearch && list.length === 1 && list[0].season == null) {
                menuOpenedOnce = true;
                setTimeout(function () { if (current()) showQualityAndDubbing(list[0]); }, 30);
            }
        }

        function drawMatches() {
            clear();
            filter.set('sort', []);
            filter.set('filter', []);
            matches.forEach(function (item) {
                row(item.name, [item.year, item.origin_name, item.quality].filter(Boolean).join(' · '), function () {
                    selectedId = item.id;
                    lastKey = null;
                    menuOpenedOnce = false;
                    save();
                    self.load();
                }).attr('data-lift-result', item.id);
            });
            self.activate();
        }

        this.search = function (value) {
            if (typeof value === 'string' && value.trim()) { query = value.trim(); manualSearch = true; }
            all = []; selectedId = null; lastKey = null; menuOpenedOnce = false; save();
            clear(); filter.set('sort', []); filter.set('filter', []);
            var s = begin();
            function find(title) { return api(s, '/search?q=' + encodeURIComponent(title), searchItems); }
            find(query).then(function (items) {
                if (!live(s)) return [];
                var original = movie.original_title || movie.original_name;
                if (manualSearch || matchMovie(items, movie) || !original || normalizeTitle(original) === normalizeTitle(query)) return items;
                return find(original).then(function (extra) {
                    var ids = {};
                    return items.concat(extra).filter(function (item) {
                        if (ids[item.id]) return false;
                        ids[item.id] = true;
                        return true;
                    });
                }).catch(function () { return items; });
            }).then(function (items) {
                if (!live(s)) return;
                finish();
                matches = items;
                var exact = manualSearch ? null : matchMovie(items, movie);
                if (exact) { selectedId = exact.id; save(); self.load(); }
                else if (!items.length) message('В Lift ничего не найдено');
                else drawMatches();
            }).catch(function (err) { error(s, err); });
        };

        this.load = function () {
            clear();
            var s = begin();
            api(s, '/playlist?id=' + encodeURIComponent(selectedId), entries, true).then(function (items) {
                if (!live(s)) return;
                finish();
                all = items;
                drawEntries();
            }).catch(function (err) { error(s, err, self.load); });
        };

        this.play = function (entry, fmt, url, trackIndex) {
            if (busy || !current()) return;
            lastKey = entry.key || (entry.season + ':' + entry.episode);
            save();
            addToHistory(movie);
            var chosenFormat = fmt || pickPrimaryFormat(entry);
            var chosenTrack = typeof trackIndex === 'number' ? trackIndex : pickTrackIndex(entry.tracks);
            var first = payload(entry, chosenFormat, movie, url, chosenTrack);
            var list = all.filter(function (e) { return e.season === entry.season; }).map(function (e) {
                return payload(e, pickPrimaryFormat(e), movie, e === entry ? url : undefined, chosenTrack);
            });
            if (list.length > 1) first.playlist = list;
            L.Player.play(first);
            L.Player.playlist(list);
        };

        this.create = function () {
            scroll.body().addClass('torrent-list');
            explorer.appendHead(filter.render());
            explorer.appendFiles(scroll.render());
            scroll.minus(explorer.render().find('.explorer__files-head'));
            filter.render().find('.filter--sort').hide();
            filter.render().find('.filter--filter span').text('Сезон');
            filter.render().find('.filter--filter').off('hover:enter').on('hover:enter', function () { filter.show('Сезон', 'filter'); });
            filter.render().find('.filter--search span').text('Пошук Lift');
            filter.onSearch = self.search;
            filter.onBack = function () { self.start(); };
            filter.onSelect = function (type, a) {
                if (a.stype === 'season') { season = a.season; lastKey = null; drawEntries(); }
                setTimeout(function () { if (current()) { L.Select.hide(); self.start(); } }, 0);
            };
            if (selectedId) self.load(); else self.search();
            return self.render();
        };

        this.activate = function () {
            if (!current()) return;
            L.Controller.add('content', {
                toggle: function () {
                    L.Controller.collectionSet(explorer.render());
                    L.Controller.collectionFocus(last || (rows[0] && rows[0][0]) || false, explorer.render());
                },
                up: function () { if (root.Navigator.canmove('up')) root.Navigator.move('up'); else L.Controller.toggle('head'); },
                down: function () { root.Navigator.move('down'); },
                left: function () { if (root.Navigator.canmove('left')) root.Navigator.move('left'); else L.Controller.toggle('menu'); },
                right: function () { root.Navigator.move('right'); },
                back: self.back
            });
            L.Controller.toggle('content');
        };

        this.start = function () {
            if (destroyed) return;
            stopped = false;
            if (reload) { reload = false; if (selectedId) self.load(); else self.search(); }
            else if (all.length && !busy) drawEntries();
            else self.activate();
        };

        this.render = function () { return explorer.render(); };
        this.back = function () { self.stop(); L.Activity.backward(); };
        this.pause = function () { self.stop(); };
        this.stop = function () {
            stopped = true; reload = reload || busy; busy = false;
            clearTimeout(focusTimer);
            if (job) job.abort();
        };
        this.destroy = function () { self.stop(); destroyed = true; filter.destroy(); scroll.destroy(); explorer.destroy(); };
    }

    function open(movie) {
        if (!movie) return;
        var title = String(movie.title || movie.name || movie.original_title || movie.original_name || '').trim();
        if (!title) { L.Noty.show('У карточки нет названия'); return; }
        addToHistory(movie);
        L.Activity.push({
            url: '',
            title: 'Lift',
            component: 'lift',
            movie: movie,
            search: title,
            search_one: title,
            search_two: movie.original_title || movie.original_name || '',
            page: 1
        });
    }

    function addButton(render, movie) {
        if (!render || !movie || render.find('.view--lift').length) return;
        var button = root.$('<div class="full-start__button selector view--lift" data-subtitle="lift">' + ICON + '<span>Lift</span></div>');
        button.on('hover:enter', function () { open(movie); });
        var anchor = render.find('.view--torrent').first();
        if (anchor.length) anchor.after(button);
        else {
            var sources = render.find('.buttons--container, .full-start-new__buttons, .full-start__buttons').first();
            if (sources.length) sources.append(button);
        }
    }

    function registerManifest() {
        try {
            if (!L.Manifest) return;
            var entry = {
                type: 'video',
                version: VERSION,
                name: 'Lift Lite',
                description: 'Перегляд через Lift',
                onContextMenu: function () { return { name: 'Lift', description: 'lift' }; },
                onContextLauch: function (object) { open(object); }
            };
            if (Array.isArray(L.Manifest.plugins)) {
                var exists = L.Manifest.plugins.some(function (p) { return p && p.name === 'Lift Lite'; });
                if (!exists) L.Manifest.plugins.push(entry);
            } else if (!L.Manifest.plugins) {
                L.Manifest.plugins = entry;
            }
        } catch (_) {}
    }

    function install() {
        if (installed) return;
        installed = true;
        L.Component.add('lift', Component);

        L.Listener.follow('full', function (event) {
            if (event.type === 'complite' && event.data && event.data.movie) {
                try { addButton(event.object.activity.render(), event.data.movie); } catch (err) { console.log('lift error', err); }
            }
        });

        try {
            var act = L.Activity.active();
            if (act && act.component === 'full') {
                addButton(act.activity.render(), act.card || act.movie);
            }
        } catch (_) {}

        registerManifest();
        root.LampaLift = { version: VERSION, open: open };
    }

    var tries = 0;
    function boot() {
        L = root.Lampa;
        if (!L || !L.Listener || !root.$) {
            if (++tries < 300) setTimeout(boot, 100);
            else root.lampa_lift_plugin = false;
            return;
        }
        if (root.appready) install();
        else L.Listener.follow('app', function (e) { if (e.type === 'ready' || e.type === 'start') install(); });
    }
    boot();
}(typeof window !== 'undefined' ? window : globalThis));
