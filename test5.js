
/* Lift for Lampa v0.5.0
 * Automatic maximum quality selection
 * Ukrainian dubbing priority
 * Ukrainian voice picker
 * Per-movie / per-season voice memory
 * Standalone script
 */
(function (root) {
    'use strict';

    var DISCOVERY = 'https://borov.sourcecraft.site/domains/domains.txt';
    var FALLBACK = 'twemd.ws\nfaphz.com\nlateremb.ws\nembandr.ws\nniteface.ws\ntfil.net';
    var VERSION = '0.5.0';

    var SETTINGS_KEY_LANG = 'lift_pref_lang';
    var SETTINGS_KEY_QUALITY = 'lift_pref_quality';
    var VOICE_STORAGE = 'lift_voice_choices_v1';

    function unique(items) {
        return items.filter(function (x, i) {
            return items.indexOf(x) === i;
        });
    }

    function escape(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
            return {
                '&': '&amp;', '<': '&lt;', '>': '&gt;',
                '"': '&quot;', "'": '&#39;'
            }[c];
        });
    }

    function host(value) {
        var match = String(value || '').trim().match(
            /^(?:https:\/\/)?((?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63})\/?$/i
        );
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
        if (!data || !Array.isArray(data.items)) {
            throw new Error('Некоректна відповідь пошуку Lift');
        }

        return data.items.filter(function (x) {
            return x && /^\d+$/.test(String(x.id)) &&
                Number(x.id) > 0 && typeof x.name === 'string';
        });
    }

    function normalizeTitle(value) {
        var title = String(value || '').toLowerCase();
        if (title.normalize) title = title.normalize('NFKC');
        return title.replace(/ё/g, 'е')
            .replace(/[\s.,:;!?"'«»“”‘’()\[\]{}\-–—_]+/g, ' ')
            .trim();
    }

    function matchMovie(items, movie) {
        var tv = movie.media_type === 'tv' ||
            (movie.media_type !== 'movie' &&
            Boolean(movie.first_air_date || movie.original_name ||
                (movie.name && !movie.title)));

        var year = String((tv ? movie.first_air_date : movie.release_date) ||
            movie.year || '').slice(0, 4);

        if (!/^[12]\d{3}$/.test(year)) return null;

        var original = normalizeTitle(movie.original_title || movie.original_name);
        var titles = unique([
            normalizeTitle(movie.title),
            normalizeTitle(movie.name),
            original
        ].filter(Boolean));

        var seen = {};

        var exact = items.filter(function (item) {
            var knownType = (tv ? [3, 5, 7] : [1, 2, 6])
                .indexOf(Number(item.type)) >= 0;

            if (!knownType || String(item.year) !== year || seen[item.id]) {
                return false;
            }

            var itemOriginal = normalizeTitle(item.origin_name);

            if (original && itemOriginal && original !== itemOriginal) {
                return false;
            }

            var titleMatch = titles.indexOf(normalizeTitle(item.name)) >= 0 ||
                (itemOriginal && titles.indexOf(itemOriginal) >= 0);

            if (!titleMatch) return false;

            seen[item.id] = true;
            return true;
        });

        return exact.length === 1 ? exact[0] : null;
    }

    function entries(data) {
        if (!data || typeof data !== 'object') {
            throw new Error('Некоректний плейлист Lift');
        }

        var result = [];

        function add(item, season) {
            if (!item || typeof item !== 'object') return;

            var streams = {};

            ['dash_vp9', 'dash_av1', 'hls'].forEach(function (key) {
                var url = mediaURL((item.streams || {})[key]);
                if (url) streams[key] = url;
            });

            if (!Object.keys(streams).length) return;

            var audio = item.audio || {};

            result.push({
                key: String(item.video_key || item.id || ''),
                title: String(item.title || data.title || 'Lift'),
                season: season,
                episode: season == null ? null :
                    String(item.episode == null ? '' : item.episode),
                label: String(item.episode_label || item.episode || ''),
                streams: streams,
                mirrors: Array.isArray(data.video_domains) ?
                    data.video_domains : [],

                subtitles: (Array.isArray(item.cc) ? item.cc : [])
                    .filter(function (s) {
                        return s && mediaURL(s.url);
                    })
                    .map(function (s) {
                        return {
                            label: String(s.name || 'Субтитри'),
                            url: s.url
                        };
                    }),

                tracks: (Array.isArray(audio.names) ? audio.names : [])
                    .map(function (name) {
                        return { name: String(name) };
                    })
            });
        }

        if (data.streams) {
            add(data, null);
        } else if (Array.isArray(data.seasons)) {
            data.seasons.forEach(function (s) {
                if (s && Array.isArray(s.episodes) &&
                    /^\d+$/.test(String(s.season == null ? 1 : s.season))) {
                    s.episodes.forEach(function (e) {
                        add(e, Number(s.season == null ? 1 : s.season));
                    });
                }
            });
        }

        if (!result.length) {
            throw new Error('У плейлисті Lift немає доступних відео');
        }

        return result;
    }

    function firstValid(hosts, request, validate) {
        return new Promise(function (resolve, reject) {
            if (!hosts.length) {
                return reject(new Error('Немає доступних серверів Lift'));
            }

            var remaining = hosts.length;
            var settled = false;

            hosts.forEach(function (h) {
                var started = Date.now();

                Promise.resolve().then(function () {
                    return request(h);
                }).then(function (data) {
                    var val = validate(data);

                    if (!settled) {
                        settled = true;
                        resolve({
                            host: h,
                            value: val,
                            rtt: Date.now() - started
                        });
                    }
                }).catch(function () {
                    if (!--remaining && !settled) {
                        reject(new Error('Сервери Lift не відповіли. Спробуйте пізніше.'));
                    }
                });
            });
        });
    }

    function collectPlaylists(hosts, request, validate) {
        return Promise.all(hosts.map(function (h) {
            var started = Date.now();

            return Promise.resolve().then(function () {
                return request(h);
            }).then(function (data) {
                return {
                    host: h,
                    value: validate(data),
                    rtt: Date.now() - started
                };
            }).catch(function () {
                return null;
            });
        })).then(function (responses) {
            responses = responses.filter(Boolean);

            if (!responses.length) {
                throw new Error('Сервери Lift не відповіли. Спробуйте пізніше.');
            }

            var merged = {};
            var best = responses[0];

            function richer(a, b) {
                var ar = [
                    a.streams.dash_vp9 ? 1 : 0,
                    Object.keys(a.streams).length,
                    a.tracks.length,
                    a.subtitles.length
                ];

                var br = [
                    b.streams.dash_vp9 ? 1 : 0,
                    Object.keys(b.streams).length,
                    b.tracks.length,
                    b.subtitles.length
                ];

                for (var i = 0; i < ar.length; i++) {
                    if (ar[i] !== br[i]) return ar[i] > br[i];
                }

                return false;
            }

            responses.forEach(function (response) {
                if (response.value.length > best.value.length) best = response;

                response.value.forEach(function (entry) {
                    var key = entry.season == null ? 'movie' :
                        entry.season + ':' + (entry.episode || entry.key);

                    if (!merged[key] || richer(entry, merged[key])) {
                        merged[key] = entry;
                    }
                });
            });

            var result = Object.keys(merged).map(function (key) {
                return merged[key];
            });

            result.sort(function (a, b) {
                if (a.season !== b.season) {
                    return Number(a.season) - Number(b.season);
                }

                var ae = Number(a.episode);
                var be = Number(b.episode);

                if (a.episode && b.episode &&
                    isFinite(ae) && isFinite(be) && ae !== be) {
                    return ae - be;
                }

                return String(a.episode || '').localeCompare(String(b.episode || ''));
            });

            return {
                host: best.host,
                value: result,
                rtt: best.rtt
            };
        });
    }

    function qualityTagFromHeight(h) {
        h = Number(h) || 0;

        if (h >= 2000) return '4K';
        if (h >= 1350) return '2K';
        if (h >= 1000) return '1080p';
        if (h >= 680) return '720p';
        if (h >= 460) return '480p';

        return h ? h + 'p' : '';
    }

    function detectHeightFromManifest(text, format) {
        if (!text) return 0;

        var maxH = 0;
        var re, m;

        if (format === 'hls') {
            re = /RESOLUTION=\d+x(\d+)/gi;
        } else {
            re = /height=["'](\d+)["']/gi;
        }

        while ((m = re.exec(text))) {
            var h = Number(m[1]) || 0;
            if (h > maxH) maxH = h;
        }

        return maxH;
    }

    function detectQualityFromManifest(text, format) {
        return qualityTagFromHeight(
            detectHeightFromManifest(text, format)
        );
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

    var ICON = '<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="6 4 20 12 6 20 6 4" fill="currentColor"></polygon></svg>';

    var FORMAT_NAMES = {
        dash_vp9: 'VP9',
        dash_av1: 'AV1',
        hls: 'HLS'
    };

    var FORMAT_PRIORITY = {
        dash_vp9: 3,
        dash_av1: 2,
        hls: 1
    };

    var HOST_TTL = 12 * 3600 * 1000;
    var CACHE_TTL = 5 * 60 * 1000;

    var responseCache = {};
    var manifestCache = {};
    var cardPlanCache = {};

    function getPrefLang() {
        return 'uk';
    }

    function getPrefQuality() {
        return 'auto';
    }

    function getFormatOrder() {
        return ['dash_vp9', 'dash_av1', 'hls'];
    }

    function isUkrainian(name) {
        var s = String(name || '').toLowerCase();

        return /(?:^|[\s(/_\-.,])(?:ua|ukr|uk|укр|україн\w*|украин\w*)(?:$|[\s)/_\-.,])/.test(s) ||
            s.indexOf('🇺🇦') >= 0;
    }

    function isEnglish(name) {
        var s = String(name || '').toLowerCase();

        return /(?:^|[\s(/_\-.,])(?:eng|en|english|original|ориг\w*|англ\w*)(?:$|[\s)/_\-.,])/.test(s);
    }

    function isRussian(name) {
        var s = String(name || '').toLowerCase();

        return /(?:^|[\s(/_\-.,])(?:ru|rus|russian|рус|російськ\w*|российск\w*)(?:$|[\s)/_\-.,])/.test(s);
    }

    function trackScore(name) {
        var s = String(name || '').toLowerCase()
            .replace(/ё/g, 'е')
            .replace(/\s+/g, ' ')
            .trim();

        var score = 0;

        if (/дубл|dub/.test(s)) score += 30;
        else if (/багатоголос|многоголос|multi|mvo/.test(s)) score += 20;
        else if (/закадр|vo|voice/.test(s)) score += 10;

        return score;
    }

    function tracksByLanguage(tracks, language) {
        var result = [];

        if (!Array.isArray(tracks)) return result;

        tracks.forEach(function (track, index) {
            if (!track || !track.name) return;

            var match = language === 'uk' ? isUkrainian(track.name) :
                language === 'ru' ? isRussian(track.name) :
                isEnglish(track.name);

            if (match) {
                result.push({
                    index: index,
                    name: track.name,
                    score: trackScore(track.name)
                });
            }
        });

        result.sort(function (a, b) {
            return b.score - a.score;
        });

        return result;
    }

    function pickTrackIndex(tracks) {
        if (!Array.isArray(tracks) || !tracks.length) return -1;

        var ua = tracksByLanguage(tracks, 'uk');
        if (ua.length) return ua[0].index;

        var ru = tracksByLanguage(tracks, 'ru');
        if (ru.length) return ru[0].index;

        var en = tracksByLanguage(tracks, 'en');
        if (en.length) return en[0].index;

        return 0;
    }

    function pickPrimaryFormat(entry) {
        var streams = (entry && entry.streams) || {};
        var order = getFormatOrder();

        for (var i = 0; i < order.length; i++) {
            if (streams[order[i]]) return order[i];
        }

        return Object.keys(streams)[0] || 'dash_vp9';
    }

    function sid() {
        var s = L.Storage.get('lift_lite_sid', '');

        if (!s) {
            s = 'lp' + Math.random().toString(36).slice(2) +
                Date.now().toString(36);
            L.Storage.set('lift_lite_sid', s);
        }

        return s;
    }

    function hevc() {
        try {
            if (L.Platform && L.Platform.is('android')) return 1;

            var t = 'video/mp4; codecs="hvc1.1.6.L153.90"';

            if (root.MediaSource && MediaSource.isTypeSupported &&
                MediaSource.isTypeSupported(t)) return 1;

            if (root.document.createElement('video').canPlayType(t)) return 1;
        } catch (_) {}

        return 0;
    }

    function addToHistory(movie) {
        try {
            if (movie && movie.id && L.Favorite) {
                L.Favorite.add('history', movie, 100);
            }
        } catch (_) {}
    }

    function getHostStats() {
        var st = L.Storage.get('lift_host_stats_v1', {});

        return st && typeof st === 'object' && !Array.isArray(st) ?
            st : {};
    }

    function recordHostRtt(h, rtt) {
        try {
            var st = getHostStats();
            var prev = st[h] || { rtt: rtt, time: Date.now() };

            st[h] = {
                rtt: Math.round(prev.rtt * 0.6 + (rtt || 500) * 0.4),
                time: Date.now()
            };

            L.Storage.set('lift_host_stats_v1', st);
        } catch (_) {}
    }

    function sortedHosts(found) {
        var stats = getHostStats();
        var now = Date.now();

        var list = unique([].concat(found || [], domains(FALLBACK)));

        list.sort(function (a, b) {
            var sa = stats[a], sb = stats[b];

            var va = sa && now - sa.time < HOST_TTL ? sa.rtt : 999999;
            var vb = sb && now - sb.time < HOST_TTL ? sb.rtt : 999999;

            return va - vb;
        });

        return list;
    }

    function session() {
        var s = {
            closed: false,
            pending: []
        };

        s.abort = function () {
            s.closed = true;

            s.pending.slice().forEach(function (xhr) {
                try { xhr.abort(); } catch (_) {}
            });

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

                if (xhr.status < 200 || xhr.status >= 300) {
                    return finish(new Error('HTTP ' + xhr.status));
                }

                try {
                    finish(null, json ?
                        JSON.parse(xhr.responseText) : xhr.responseText);
                } catch (_) {
                    finish(new Error('Некоректна відповідь Lift'));
                }
            };

            xhr.onerror = xhr.ontimeout = xhr.onabort = function () {
                finish(new Error('Мережа недоступна'));
            };

            xhr.send();
        });
    }

    function discover(s) {
        if (!discoveryCache) {
            var saved = L.Storage.get('lift_domains_v1', {});

            if (saved && Date.now() - saved.time < 86400000 &&
                Array.isArray(saved.hosts)) {
                discoveryCache = saved;
            }
        }

        if (discoveryCache &&
            Date.now() - discoveryCache.time < 86400000) {
            return Promise.resolve(
                domains(discoveryCache.hosts.join('\n'))
            );
        }

        return request(s, DISCOVERY, false, 3000).then(function (text) {
            var found = domains(text);

            if (!found.length) throw new Error('empty discovery');

            discoveryCache = {
                time: Date.now(),
                hosts: found
            };

            L.Storage.set('lift_domains_v1', discoveryCache);

            return found;
        }).catch(function () {
            return [];
        });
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
                return request(group, h + path, true,
                    collect ? 4000 : 6000);
            }, validate).then(function (result) {
                cleanup();

                if (s.closed) throw new Error('cancelled');

                recordHostRtt(result.host, result.rtt);

                responseCache[cacheKey] = {
                    time: Date.now(),
                    value: result.value
                };

                return result.value;
            }, function (e) {
                cleanup();
                throw e;
            });
        });
    }

    function resolveStream(s, entry, format, timeout) {
        var baseUrl = entry.streams[format];
        var cacheKey = 'res:' + format + ':' + baseUrl;
        var cached = manifestCache[cacheKey];

        if (cached && Date.now() - cached.time < CACHE_TTL) {
            return Promise.resolve(cached.value);
        }

        var candidates = mediaCandidates(baseUrl, entry.mirrors);

        function next(i) {
            if (s.closed) return Promise.reject(new Error('cancelled'));

            if (i >= candidates.length) {
                return Promise.resolve({
                    url: baseUrl,
                    format: format,
                    height: 0,
                    quality: FORMAT_NAMES[format] || format
                });
            }

            return request(s, candidates[i], false, timeout || 2500)
                .then(function (text) {
                    if (format === 'hls' ?
                        !/^\s*#EXTM3U/.test(text) :
                        !/<MPD[\s>]/.test(text)) {
                        throw new Error('invalid');
                    }

                    var height = detectHeightFromManifest(text, format);

                    var val = {
                        url: candidates[i],
                        format: format,
                        height: height,
                        quality: qualityTagFromHeight(height) ||
                            FORMAT_NAMES[format] || format
                    };

                    manifestCache[cacheKey] = {
                        time: Date.now(),
                        value: val
                    };

                    return val;
                }).catch(function () {
                    return next(i + 1);
                });
        }

        return next(0);
    }

    /* Порівняння всіх доступних форматів */

    function resolveBestStream(s, entry, timeout) {
        var formats = getFormatOrder().filter(function (format) {
            return entry.streams && entry.streams[format];
        });

        if (!formats.length) {
            return Promise.reject(new Error('Немає доступного відеопотоку'));
        }

        return Promise.all(formats.map(function (format) {
            return resolveStream(s, entry, format, timeout)
                .catch(function () {
                    return null;
                });
        })).then(function (results) {
            if (s.closed) throw new Error('cancelled');

            results = results.filter(Boolean);

            if (!results.length) {
                throw new Error('Не вдалося перевірити потоки Lift');
            }

            results.sort(function (a, b) {
                if (a.height !== b.height) {
                    return b.height - a.height;
                }

                return (FORMAT_PRIORITY[b.format] || 0) -
                    (FORMAT_PRIORITY[a.format] || 0);
            });

            return results[0];
        });
    }

    /* Сховище вибраних озвучень */

    function getVoiceChoices() {
        var data = L.Storage.get(VOICE_STORAGE, {});

        return data && typeof data === 'object' && !Array.isArray(data) ?
            data : {};
    }

    function voiceChoiceKey(movie, liftId, season) {
        var tv = movie.media_type === 'tv' ||
            (movie.media_type !== 'movie' &&
            Boolean(movie.first_air_date || movie.original_name ||
                (movie.name && !movie.title)));

        return [
            movie.source || 'tmdb',
            tv ? 'tv' : 'movie',
            movie.id || movie.title || movie.name || '',
            liftId || '',
            season == null ? 'movie' : 'season-' + season
        ].join(':');
    }

    function saveVoiceChoice(movie, liftId, season, track) {
        if (!track || !track.name) return;

        try {
            var choices = getVoiceChoices();

            choices[voiceChoiceKey(movie, liftId, season)] = {
                name: track.name,
                time: Date.now()
            };

            var keys = Object.keys(choices);

            if (keys.length > 300) {
                keys.sort(function (a, b) {
                    return (choices[a].time || 0) -
                        (choices[b].time || 0);
                });

                while (keys.length > 300) {
                    delete choices[keys.shift()];
                }
            }

            L.Storage.set(VOICE_STORAGE, choices);
        } catch (_) {}
    }

    function getSavedVoice(movie, liftId, season, tracks) {
        var choices = getVoiceChoices();
        var saved = choices[
            voiceChoiceKey(movie, liftId, season)
        ];

        if (!saved || !saved.name) return -1;

        for (var i = 0; i < tracks.length; i++) {
            if (tracks[i].name === saved.name &&
                isUkrainian(tracks[i].name)) {
                return i;
            }
        }

        return -1;
    }

    function findTrackByName(tracks, name) {
        if (!name || !Array.isArray(tracks)) return -1;

        for (var i = 0; i < tracks.length; i++) {
            if (tracks[i].name === name) return i;
        }

        return -1;
    }

    /* Меню українських доріжок */

    function showVoicePicker(tracks, choices, callback) {
        if (!choices.length) {
            callback(-1);
            return;
        }

        if (!L.Select || !L.Select.show) {
            callback(choices[0].index);
            return;
        }

        var items = choices.map(function (choice) {
            return {
                title: choice.name,
                subtitle: 'Українська озвучка',
                index: choice.index
            };
        });

        try {
            L.Select.show({
                title: 'Виберіть українську озвучку',
                items: items,

                onSelect: function (item) {
                    if (item && typeof item.index === 'number') {
                        callback(item.index);
                    }
                },

                onBack: function () {
                    callback(-1);
                }
            });
        } catch (e) {
            console.log('[Lift] Voice picker error', e);
            callback(choices[0].index);
        }
    }

    function chooseTrack(movie, entry, liftId, preferredName) {
        var tracks = entry.tracks || [];

        if (!tracks.length) {
            return Promise.resolve(-1);
        }

        var ua = tracksByLanguage(tracks, 'uk');

        /* Якщо для серії передано вибрану назву,
           намагаємося використати її */

        if (preferredName) {
            var matching = findTrackByName(tracks, preferredName);
            if (matching >= 0) return Promise.resolve(matching);
        }

        /* Перевіряємо раніше збережений вибір */

        var savedIndex = getSavedVoice(
            movie, liftId, entry.season, tracks
        );

        if (savedIndex >= 0) {
            return Promise.resolve(savedIndex);
        }

        /* Кілька українських доріжок — показуємо меню */

        if (ua.length > 1) {
            return new Promise(function (resolve) {
                showVoicePicker(tracks, ua, function (index) {
                    if (index < 0) {
                        resolve(-1);
                        return;
                    }

                    saveVoiceChoice(
                        movie,
                        liftId,
                        entry.season,
                        tracks[index]
                    );

                    resolve(index);
                });
            });
        }

        /* Одна українська — автоматично */

        if (ua.length === 1) {
            saveVoiceChoice(
                movie,
                liftId,
                entry.season,
                tracks[ua[0].index]
            );

            return Promise.resolve(ua[0].index);
        }

        /* Української немає — російська */

        var ru = tracksByLanguage(tracks, 'ru');

        if (ru.length) return Promise.resolve(ru[0].index);

        /* Потім англійська */

        var en = tracksByLanguage(tracks, 'en');

        if (en.length) return Promise.resolve(en[0].index);

        /* Останній резерв — перша доступна доріжка */

        return Promise.resolve(0);
    }

    function payload(entry, format, movie, url, trackIndex) {
        var activeTrack = typeof trackIndex === 'number' &&
            trackIndex >= 0 ? trackIndex : pickTrackIndex(entry.tracks);

        var title = entry.season == null ?
            entry.title :
            entry.title + ' / S' + entry.season + ' E' + entry.label;

        var hash = L.Utils.hash([
            'lift',
            movie.source || 'tmdb',
            movie.original_name || movie.name ? 'tv' : 'movie',
            movie.id || entry.key,
            entry.season,
            entry.episode
        ].join(':'));

        return {
            url: url || entry.streams[format],
            title: escape(title),
            card: movie,
            season: entry.season,
            episode: entry.episode,

            voice: activeTrack >= 0 && entry.tracks[activeTrack] ?
                entry.tracks[activeTrack].name : undefined,

            audio_track: activeTrack >= 0 ? activeTrack : undefined,

            lift: {
                sid: sid(),
                hevc: hevc(),
                season: entry.season,
                episode: entry.episode
            },

            timeline: L.Timeline.view(
                hash,
                L.Timeline.link ?
                    L.Timeline.link(movie, entry.season, entry.episode) :
                    undefined
            ),

            subtitles: entry.subtitles.map(function (sub) {
                return {
                    url: sub.url,
                    label: escape(sub.label)
                };
            }),

            translate: {
                active: activeTrack >= 0 ? activeTrack : 0,
                tracks: entry.tracks.map(function (track) {
                    return { name: escape(track.name) };
                })
            }
        };
    }

    function movieCacheKey(movie) {
        var title = String((movie && (
            movie.title || movie.name ||
            movie.original_title || movie.original_name
        )) || '').trim();

        var isTv = movie && (
            movie.media_type === 'tv' ||
            (movie.media_type !== 'movie' &&
            Boolean(movie.first_air_date || movie.original_name ||
                (movie.name && !movie.title)))
        );

        return [
            movie && movie.source || 'tmdb',
            isTv ? 'tv' : 'movie',
            (movie && movie.id) || title,
            getPrefLang(),
            getPrefQuality()
        ].join(':');
    }

    function resolveCardPlan(movie, s, probeQuality) {
        var key = movieCacheKey(movie);
        var cached = cardPlanCache[key];

        if (cached && Date.now() - cached.time < CACHE_TTL) {
            return Promise.resolve(cached.plan);
        }

        var title = String((movie && (
            movie.title || movie.name ||
            movie.original_title || movie.original_name
        )) || '').trim();

        if (!title) return Promise.resolve(null);

        var isTv = movie.media_type === 'tv' ||
            (movie.media_type !== 'movie' &&
            Boolean(movie.first_air_date || movie.original_name ||
                (movie.name && !movie.title)));

        var choices = L.Storage.get('lift_choices_v2', {});

        var cardKey = [
            movie.source || 'tmdb',
            isTv ? 'tv' : 'movie',
            movie.id || title
        ].join(':');

        var saved = (choices && choices[cardKey]) || {};
        var savedId = /^\d+$/.test(String(saved.id)) ? saved.id : null;

        function buildPlan(liftId, items) {
            var entry = items && items[0];
            if (!entry) return null;

            var fmt = pickPrimaryFormat(entry);
            var trackIdx = pickTrackIndex(entry.tracks);

            return {
                liftId: liftId,
                items: items,
                entry: entry,
                format: fmt,
                trackIndex: trackIdx,
                quality: FORMAT_NAMES[fmt] || fmt,
                voice: trackIdx >= 0 && entry.tracks[trackIdx] ?
                    entry.tracks[trackIdx].name : ''
            };
        }

        var promise = savedId ?
            api(s, '/playlist?id=' + encodeURIComponent(savedId),
                entries, true).then(function (items) {
                return buildPlan(savedId, items);
            }) :
            (function () {
                return api(
                    s,
                    '/search?q=' + encodeURIComponent(title),
                    searchItems
                ).then(function (items) {
                    var original = movie.original_title || movie.original_name;

                    if (matchMovie(items, movie) || !original ||
                        normalizeTitle(original) === normalizeTitle(title)) {
                        return items;
                    }

                    return api(
                        s,
                        '/search?q=' + encodeURIComponent(original),
                        searchItems
                    ).then(function (extra) {
                        var ids = {};

                        return items.concat(extra).filter(function (item) {
                            if (ids[item.id]) return false;
                            ids[item.id] = true;
                            return true;
                        });
                    }).catch(function () {
                        return items;
                    });
                }).then(function (items) {
                    var exact = matchMovie(items, movie);

                    if (!exact) return null;

                    choices[cardKey] = { id: exact.id };
                    L.Storage.set('lift_choices_v2', choices);

                    return api(
                        s,
                        '/playlist?id=' + encodeURIComponent(exact.id),
                        entries,
                        true
                    ).then(function (pl) {
                        return buildPlan(exact.id, pl);
                    });
                });
            })();

        return promise.then(function (plan) {
            if (!plan) return null;

            if (!probeQuality) {
                cardPlanCache[key] = {
                    time: Date.now(),
                    plan: plan
                };

                return plan;
            }

            return resolveBestStream(s, plan.entry, 2200).then(function (res) {
                plan.url = res.url;
                plan.format = res.format;
                plan.quality = res.quality;

                cardPlanCache[key] = {
                    time: Date.now(),
                    plan: plan
                };

                return plan;
            }).catch(function () {
                cardPlanCache[key] = {
                    time: Date.now(),
                    plan: plan
                };

                return plan;
            });
        }).catch(function () {
            return null;
        });
    }

    function launchPlayer(first, list, tracks, trackIdx) {
        try {
            console.log('[Lift]', {
                version: VERSION,
                voice: trackIdx >= 0 && tracks[trackIdx] ?
                    tracks[trackIdx].name : 'default',
                tracks: tracks
            });
        } catch (_) {}

        L.Player.play(first);

        if (list && list.length) {
            L.Player.playlist(list);
        }
    }

    function directPlay(movie) {
        if (!movie) return;

        var title = String(
            movie.title || movie.name ||
            movie.original_title || movie.original_name || ''
        ).trim();

        if (!title) {
            L.Noty.show('У картці немає назви');
            return;
        }

        var isTv = movie.media_type === 'tv' ||
            (movie.media_type !== 'movie' &&
            Boolean(movie.first_air_date || movie.original_name ||
                (movie.name && !movie.title)));

        if (isTv) {
            openComponent(movie);
            return;
        }

        addToHistory(movie);
        L.Noty.show('Пошук найкращої якості...');

        var s = session();

        resolveCardPlan(movie, s, true).then(function (plan) {
            if (!plan || !plan.entry) {
                openComponent(movie);
                return;
            }

            return chooseTrack(
                movie,
                plan.entry,
                plan.liftId
            ).then(function (trackIdx) {
                if (s.closed) return;

                if (trackIdx < 0 && plan.entry.tracks.length) {
                    return;
                }

                var first = payload(
                    plan.entry,
                    plan.format,
                    movie,
                    plan.url || plan.entry.streams[plan.format],
                    trackIdx
                );

                launchPlayer(
                    first,
                    [first],
                    plan.entry.tracks,
                    trackIdx
                );
            });
        }).catch(function () {
            if (!s.closed) openComponent(movie);
        });
    }

    function Component(object) {
        var self = this;
        var movie = object.movie;
        var explorer = new L.Explorer(object);

        var scroll = new L.Scroll({
            mask: true,
            over: true
        });

        var filter = new L.Filter(object);

        var all = [], matches = [], rows = [];
        var last, job, focusTimer;

        var busy = false;
        var stopped = false;
        var destroyed = false;
        var reload = false;

        var query = object.search;
        var selectedId;
        var manualSearch = false;

        var cardKey = [
            movie.source || 'tmdb',
            movie.original_name || movie.name ? 'tv' : 'movie',
            movie.id || query
        ].join(':');

        var choices = L.Storage.get('lift_choices_v2', {});

        if (!choices || typeof choices !== 'object' ||
            Array.isArray(choices)) choices = {};

        var saved = choices[cardKey] || {};
        var season = saved.season;
        var lastKey = saved.last;

        if (/^\d+$/.test(String(saved.id))) {
            selectedId = saved.id;
        }

        function current() {
            return !destroyed && !stopped &&
                L.Activity.active().activity === self.activity;
        }

        function live(s) {
            return current() && job === s && !s.closed;
        }

        function save() {
            choices[cardKey] = {
                id: selectedId,
                season: season,
                last: lastKey
            };

            var keys = Object.keys(choices);

            while (keys.length > 200) {
                delete choices[keys.shift()];
            }

            L.Storage.set('lift_choices_v2', choices);
        }

        function begin() {
            if (job) job.abort();

            job = session();
            busy = true;
            self.activity.loader(true);

            return job;
        }

        function finish() {
            busy = false;
            self.activity.loader(false);
        }

        function clear() {
            clearTimeout(focusTimer);
            scroll.clear();
            rows = [];
            last = null;
        }

        function row(title, detail, action, key) {
            var node = root.$(
                '<div class="online selector">' +
                    '<div class="online__body">' +
                        '<div class="online__title"></div>' +
                        '<div class="online__quality"></div>' +
                    '</div>' +
                '</div>'
            );

            node.find('.online__title').text(title);
            node.find('.online__quality').text(detail || '');

            if (key != null) {
                node.attr('data-lift-entry', key);
            }

            node.on('hover:enter', action);

            node.on('hover:focus', function () {
                last = node[0];
                scroll.update(node, true);

                clearTimeout(focusTimer);

                focusTimer = setTimeout(function () {
                    if (key != null && lastKey !== key) {
                        lastKey = key;
                        save();
                    }
                }, 250);
            });

            scroll.append(node);
            rows.push(node);

            if (key != null && String(key) === String(lastKey)) {
                last = node[0];
            }

            return node;
        }

        function message(text, retry) {
            clear();

            row(
                text,
                'Натисніть, щоб повторити пошук',
                retry || self.search
            );

            self.activate();
        }

        function error(s, err, retry) {
            if (!live(s)) return;

            finish();

            message(
                err.message || 'Не вдалося завантажити Lift',
                retry
            );
        }

        function updateFilters() {
            var seasons = unique(all.map(function (e) {
                return e.season;
            }));

            if (seasons.indexOf(season) < 0) {
                season = seasons[0];
            }

            filter.set('sort', []);
            filter.chosen('sort', []);

            filter.set('filter',
                seasons.length && seasons[0] != null ?
                    seasons.map(function (n) {
                        return {
                            title: 'Сезон ' + n,
                            stype: 'season',
                            season: n,
                            selected: n === season
                        };
                    }) : []
            );

            filter.chosen(
                'filter',
                season == null ? [] : ['Сезон ' + season]
            );
        }

        function drawEntries() {
            clear();
            updateFilters();

            var list = all.filter(function (e) {
                return e.season === season;
            });

            var nextKey = null;

            for (var i = 0; i < list.length; i++) {
                var k = list[i].key ||
                    (list[i].season + ':' + list[i].episode);

                var p = payload(
                    list[i],
                    pickPrimaryFormat(list[i]),
                    movie
                );

                if (Number(p.timeline.percent || 0) < 90) {
                    nextKey = k;
                    break;
                }
            }

            list.forEach(function (entry) {
                var key = entry.key ||
                    (entry.season + ':' + entry.episode);

                var primaryFmt = pickPrimaryFormat(entry);

                var play = payload(
                    entry,
                    primaryFmt,
                    movie
                );

                var pct = Number(play.timeline.percent || 0);

                var status = pct >= 90 ?
                    'Переглянуто' :
                    (list.length > 1 && key === nextKey && pct > 0 ?
                        'Далі' : '');

                var voices = entry.tracks.map(function (t, idx) {
                    var ua = isUkrainian(t.name);

                    return (ua ? '★ ' : '') +
                        '[#' + idx + '] ' + t.name;
                }).join(' / ');

                var uaCount = tracksByLanguage(
                    entry.tracks, 'uk'
                ).length;

                var details = [
                    status,
                    FORMAT_NAMES[primaryFmt] || primaryFmt,
                    voices,
                    uaCount > 1 ? 'Кілька українських озвучень' : ''
                ].filter(Boolean).join(' · ');

                var node = row(
                    entry.season == null ?
                        entry.title :
                        'Серія ' + entry.label,
                    details,
                    function () {
                        self.play(entry);
                    },
                    key
                );

                if (L.Timeline.render) {
                    node.append(L.Timeline.render(play.timeline));
                }
            });

            if (selectedId) {
                row(
                    'Інший реліз / Пошук Lift',
                    'Переобрати картку',
                    function () {
                        self.search(query);
                    },
                    '__lift_reselect__'
                );
            }

            save();
            self.activate();
        }

        function drawMatches() {
            clear();

            filter.set('sort', []);
            filter.set('filter', []);

            matches.forEach(function (item) {
                row(
                    item.name,
                    [
                        item.year,
                        item.origin_name,
                        item.quality
                    ].filter(Boolean).join(' · '),
                    function () {
                        selectedId = item.id;
                        lastKey = null;
                        save();
                        self.load();
                    }
                ).attr('data-lift-result', item.id);
            });

            self.activate();
        }

        this.search = function (value) {
            if (typeof value === 'string' && value.trim()) {
                query = value.trim();
                manualSearch = true;
            }

            all = [];
            selectedId = null;
            lastKey = null;

            save();
            clear();

            filter.set('sort', []);
            filter.set('filter', []);

            var s = begin();

            function find(title) {
                return api(
                    s,
                    '/search?q=' + encodeURIComponent(title),
                    searchItems
                );
            }

            find(query).then(function (items) {
                if (!live(s)) return [];

                var original = movie.original_title ||
                    movie.original_name;

                if (manualSearch || matchMovie(items, movie) ||
                    !original ||
                    normalizeTitle(original) === normalizeTitle(query)) {
                    return items;
                }

                return find(original).then(function (extra) {
                    var ids = {};

                    return items.concat(extra).filter(function (item) {
                        if (ids[item.id]) return false;
                        ids[item.id] = true;
                        return true;
                    });
                }).catch(function () {
                    return items;
                });
            }).then(function (items) {
                if (!live(s)) return;

                finish();
                matches = items;

                var exact = manualSearch ?
                    null : matchMovie(items, movie);

                if (exact) {
                    selectedId = exact.id;
                    save();
                    self.load();
                } else if (!items.length) {
                    message('У Lift нічого не знайдено');
                } else {
                    drawMatches();
                }
            }).catch(function (err) {
                error(s, err);
            });
        };

        this.load = function () {
            clear();

            var s = begin();

            api(
                s,
                '/playlist?id=' + encodeURIComponent(selectedId),
                entries,
                true
            ).then(function (items) {
                if (!live(s)) return;

                finish();
                all = items;

                drawEntries();
            }).catch(function (err) {
                error(s, err, self.load);
            });
        };

        this.play = function (entry) {
            if (busy || !current()) return;

            lastKey = entry.key ||
                (entry.season + ':' + entry.episode);

            save();
            addToHistory(movie);

            var s = begin();

            resolveBestStream(s, entry, 2500).then(function (res) {
                if (!live(s)) return;

                finish();

                return chooseTrack(
                    movie,
                    entry,
                    selectedId
                ).then(function (trackIdx) {
                    if (!current() || s.closed) return;

                    if (trackIdx < 0 && entry.tracks.length) {
                        self.activate();
                        return;
                    }

                    var selectedVoice = trackIdx >= 0 &&
                        entry.tracks[trackIdx] ?
                        entry.tracks[trackIdx].name : '';

                    var first = payload(
                        entry,
                        res.format,
                        movie,
                        res.url,
                        trackIdx
                    );

                    var list = all.filter(function (e) {
                        return e.season === entry.season;
                    }).map(function (e) {
                        var fmt = e === entry ?
                            res.format : pickPrimaryFormat(e);

                        var idx = e === entry ?
                            trackIdx :
                            chooseEpisodeTrack(e, selectedVoice);

                        return payload(
                            e,
                            fmt,
                            movie,
                            e === entry ? res.url : undefined,
                            idx
                        );
                    });

                    if (list.length > 1) {
                        first.playlist = list;
                    }

                    launchPlayer(
                        first,
                        list,
                        entry.tracks,
                        trackIdx
                    );
                });
            }).catch(function (err) {
                if (!live(s)) return;

                finish();

                console.log('[Lift] Playback error', err);

                self.activate();
                L.Noty.show('Не вдалося підготувати відео');
            });
        };

        this.create = function () {
            scroll.body().addClass('torrent-list');

            explorer.appendHead(filter.render());
            explorer.appendFiles(scroll.render());

            scroll.minus(
                explorer.render().find('.explorer__files-head')
            );

            filter.render().find('.filter--sort').hide();

            filter.render().find('.filter--filter span').text('Сезон');

            filter.render().find('.filter--filter')
                .off('hover:enter')
                .on('hover:enter', function () {
                    filter.show('Сезон', 'filter');
                });

            filter.render().find('.filter--search span')
                .text('Пошук Lift');

            filter.onSearch = self.search;
            filter.onBack = function () {
                self.start();
            };

            filter.onSelect = function (type, a) {
                if (a.stype === 'season') {
                    season = a.season;
                    lastKey = null;
                    drawEntries();
                }

                setTimeout(function () {
                    if (current()) {
                        L.Select.hide();
                        self.start();
                    }
                }, 0);
            };

            if (selectedId) self.load();
            else self.search();

            return self.render();
        };

        this.activate = function () {
            if (!current()) return;

            L.Controller.add('content', {
                toggle: function () {
                    L.Controller.collectionSet(explorer.render());

                    L.Controller.collectionFocus(
                        last ||
                        (rows[0] && rows[0][0]) ||
                        false,
                        explorer.render()
                    );
                },

                up: function () {
                    if (root.Navigator.canmove('up')) {
                        root.Navigator.move('up');
                    } else {
                        L.Controller.toggle('head');
                    }
                },

                down: function () {
                    root.Navigator.move('down');
                },

                left: function () {
                    if (root.Navigator.canmove('left')) {
                        root.Navigator.move('left');
                    } else {
                        L.Controller.toggle('menu');
                    }
                },

                right: function () {
                    root.Navigator.move('right');
                },

                back: self.back
            });

            L.Controller.toggle('content');
        };

        this.start = function () {
            if (destroyed) return;

            stopped = false;

            if (reload) {
                reload = false;

                if (selectedId) self.load();
                else self.search();
            } else if (all.length && !busy) {
                drawEntries();
            } else {
                self.activate();
            }
        };

        this.render = function () {
            return explorer.render();
        };

        this.back = function () {
            self.stop();
            L.Activity.backward();
        };

        this.pause = function () {
            self.stop();
        };

        this.stop = function () {
            stopped = true;
            reload = reload || busy;
            busy = false;

            clearTimeout(focusTimer);

            if (job) job.abort();
        };

        this.destroy = function () {
            self.stop();
            destroyed = true;

            filter.destroy();
            scroll.destroy();
            explorer.destroy();
        };
    }

    /* Вибір доріжки для інших серій плейлиста */

    function chooseEpisodeTrack(entry, selectedVoice) {
        var tracks = entry.tracks || [];

        if (selectedVoice) {
            var exact = findTrackByName(tracks, selectedVoice);
            if (exact >= 0) return exact;
        }

        return pickTrackIndex(tracks);
    }

    function openComponent(movie) {
        if (!movie) return;

        var title = String(
            movie.title || movie.name ||
            movie.original_title || movie.original_name || ''
        ).trim();

        if (!title) {
            L.Noty.show('У картці немає назви');
            return;
        }

        addToHistory(movie);

        L.Activity.push({
            url: '',
            title: 'Дивитись',
            component: 'lift',
            movie: movie,
            search: title,
            search_one: title,
            search_two: movie.original_title ||
                movie.original_name || '',
            page: 1
        });
    }

    function injectStyles() {
        try {
            if (root.document.getElementById('lift-btn-style')) return;

            var style = root.document.createElement('style');

            style.id = 'lift-btn-style';

            style.textContent =
                '.view--lift .lift-sub{' +
                'display:block;font-size:11px;opacity:.8;' +
                'line-height:1.15;max-width:190px;' +
                'white-space:nowrap;overflow:hidden;' +
                'text-overflow:ellipsis}';

            root.document.head.appendChild(style);
        } catch (_) {}
    }

    function setButtonLabel(button, quality, voice) {
        if (!button || !button.length) return;

        var label = [quality, voice].filter(Boolean).join(' · ') ||
            'Автоматичний вибір';

        button.find('span').html(
            'Дивитись<small class="lift-sub">' +
            escape(label) +
            '</small>'
        );
    }

    function addButton(render, movie) {
        if (!render || !movie) return;

        injectStyles();

        var button = render.find('.view--lift');

        if (!button.length) {
            button = root.$(
                '<div class="full-start__button selector view--lift" ' +
                'data-subtitle="lift">' +
                ICON +
                '<span>Дивитись</span>' +
                '</div>'
            );

            button.on('hover:enter', function () {
                directPlay(movie);
            });

            var anchor = render.find('.view--torrent').first();

            if (anchor.length) {
                anchor.after(button);
            } else {
                var sources = render.find(
                    '.buttons--container, ' +
                    '.full-start-new__buttons, ' +
                    '.full-start__buttons'
                ).first();

                if (sources.length) sources.prepend(button);
            }
        }

        setButtonLabel(
            button,
            'AUTO',
            '🇺🇦 Українська'
        );

        var s = session();

        resolveCardPlan(movie, s, true).then(function (plan) {
            if (!plan || !render.closest('body').length) return;

            var ua = tracksByLanguage(
                plan.entry.tracks,
                'uk'
            );

            var voice = ua.length > 1 ?
                '🇺🇦 Вибір озвучки' :
                ua.length === 1 ?
                    ua[0].name :
                    'Автоматичний дубляж';

            setButtonLabel(
                button,
                plan.quality,
                voice
            );
        }).catch(function () {});
    }

    function registerSettings() {
        try {
            if (!L.SettingsApi) return;

            L.SettingsApi.addComponent({
                component: 'lift_settings',
                name: 'Дивитись (Lift)',
                icon: ICON
            });

            L.SettingsApi.addParam({
                component: 'lift_settings',

                param: {
                    name: SETTINGS_KEY_LANG,
                    type: 'select',
                    values: {
                        uk: 'Українська → Російська → Англійська'
                    },
                    default: 'uk'
                },

                field: {
                    name: 'Пріоритет озвучення',
                    description: 'Українська має найвищий пріоритет'
                },

                onChange: function () {
                    cardPlanCache = {};
                }
            });

            L.SettingsApi.addParam({
                component: 'lift_settings',

                param: {
                    name: SETTINGS_KEY_QUALITY,
                    type: 'select',
                    values: {
                        auto: 'Автоматично — найкраща доступна'
                    },
                    default: 'auto'
                },

                field: {
                    name: 'Якість відео',
                    description: 'Автоматичний вибір максимальної роздільної здатності'
                },

                onChange: function () {
                    cardPlanCache = {};
                }
            });
        } catch (e) {
            console.log('[Lift] Settings error', e);
        }
    }

    function registerManifest() {
        try {
            if (!L.Manifest) return;

            var entry = {
                type: 'video',
                version: VERSION,
                name: 'Дивитись (Lift)',
                description: 'Автоматична якість та українська озвучка',

                onContextMenu: function () {
                    return {
                        name: 'Дивитись',
                        description: 'lift'
                    };
                },

                onContextLauch: function (object) {
                    directPlay(object);
                }
            };

            if (Array.isArray(L.Manifest.plugins)) {
                var exists = L.Manifest.plugins.some(function (p) {
                    return p && p.name === 'Дивитись (Lift)';
                });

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

        registerSettings();

        L.Listener.follow('full', function (event) {
            if (event.type === 'complite' &&
                event.data && event.data.movie) {
                try {
                    addButton(
                        event.object.activity.render(),
                        event.data.movie
                    );
                } catch (err) {
                    console.log('[Lift] Button error', err);
                }
            }
        });

        try {
            var act = L.Activity.active();

            if (act && act.component === 'full') {
                addButton(
                    act.activity.render(),
                    act.card || act.movie
                );
            }
        } catch (_) {}

        registerManifest();

        root.LampaLift = {
            version: VERSION,
            open: directPlay,
            list: openComponent
        };
    }

    var tries = 0;

    function boot() {
        L = root.Lampa;

        if (!L || !L.Listener || !root.$) {
            if (++tries < 300) {
                setTimeout(boot, 100);
            } else {
                root.lampa_lift_plugin = false;
            }

            return;
        }

        if (root.appready) {
            install();
        } else {
            L.Listener.follow('app', function (e) {
                if (e.type === 'ready' || e.type === 'start') {
                    install();
                }
            });
        }
    }

    boot();

}(typeof window !== 'undefined' ? window : globalThis));
