
/*
 * Lift AutoPlay v1.0
 * Based on Lift for Lampa v0.2.4
 *
 * Features:
 * - Ukrainian audio priority
 * - Automatic quality selection
 * - HLS / DASH manifest inspection
 * - Per-movie saved preferences
 * - Manual stream and format selection
 * - Discovery cache and preferred server
 * - TV / mobile Lampa interface
 * - Movies, TV seasons and episodes
 * - Subtitles and Lampa history
 *
 * Standalone script. No remote code or native bridge.
 */
(function (root) {
    'use strict';

    var VERSION = '1.0.0';
    var DISCOVERY = 'https://borov.sourcecraft.site/domains/domains.txt';
    var FALLBACK = 'twemd.ws\nfaphz.com\nlateremb.ws\nembandr.ws\nniteface.ws\ntfil.net';

    var SETTINGS_KEY = 'lift_autoplay_settings_v1';
    var CHOICES_KEY = 'lift_autoplay_choices_v1';
    var DOMAINS_KEY = 'lift_domains_v1';

    var DEFAULT_SETTINGS = {
        autoplay: true,
        ukrainianFirst: true,
        rememberAudio: true,
        rememberQuality: true,
        preferredFormat: 'auto',
        minQuality: 0,
        maxQuality: 0,
        showAll: true
    };

    function unique(items) {
        return items.filter(function (x, i) {
            return items.indexOf(x) === i;
        });
    }

    function escape(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
            return {
                '&': '&amp;',
                '<': '&lt;',
                '>': '&gt;',
                '"': '&quot;',
                "'": '&#39;'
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

    function normalizeTitle(value) {
        var title = String(value || '').toLowerCase();

        if (title.normalize) title = title.normalize('NFKC');

        return title
            .replace(/ё/g, 'е')
            .replace(/[\s.,:;!?"'«»“”‘’()\[\]{}\-–—_]+/g, ' ')
            .trim();
    }

    function searchItems(data) {
        if (!data || !Array.isArray(data.items)) {
            throw new Error('Некорректный ответ поиска Lift');
        }

        return data.items.filter(function (x) {
            return x &&
                /^\d+$/.test(String(x.id)) &&
                Number(x.id) > 0 &&
                typeof x.name === 'string';
        });
    }

    function matchMovie(items, movie) {
        var tv = movie.media_type === 'tv' ||
            (movie.media_type !== 'movie' &&
                Boolean(movie.first_air_date || movie.original_name ||
                    (movie.name && !movie.title)));

        var year = String(
            (tv ? movie.first_air_date : movie.release_date) || movie.year || ''
        ).slice(0, 4);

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

            var titleMatch =
                titles.indexOf(normalizeTitle(item.name)) >= 0 ||
                (itemOriginal && titles.indexOf(itemOriginal) >= 0);

            if (!titleMatch) return false;

            seen[item.id] = true;
            return true;
        });

        return exact.length === 1 ? exact[0] : null;
    }

    function entries(data) {
        if (!data || typeof data !== 'object') {
            throw new Error('Некорректный плейлист Lift');
        }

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
                episode: season == null ? null : String(
                    item.episode == null ? '' : item.episode
                ),
                label: String(item.episode_label || item.episode || ''),
                streams: streams,
                mirrors: Array.isArray(data.video_domains) ? data.video_domains : [],
                subtitles: (Array.isArray(item.cc) ? item.cc : [])
                    .filter(function (s) {
                        return s && mediaURL(s.url);
                    })
                    .map(function (s) {
                        return {
                            label: String(s.name || 'Субтитры'),
                            url: s.url
                        };
                    }),
                tracks: (Array.isArray(audio.names) ? audio.names : [])
                    .map(function (name) {
                        return {name: String(name)};
                    }),
                audioNames: (Array.isArray(audio.names) ? audio.names : [])
                    .map(function (name) {
                        return String(name);
                    })
            });
        }

        if (data.streams) {
            add(data, null);
        } else if (Array.isArray(data.seasons)) {
            data.seasons.forEach(function (s) {
                if (
                    s &&
                    Array.isArray(s.episodes) &&
                    /^\d+$/.test(String(s.season == null ? 1 : s.season))
                ) {
                    s.episodes.forEach(function (e) {
                        add(e, Number(s.season == null ? 1 : s.season));
                    });
                }
            });
        }

        if (!result.length) {
            throw new Error('В плейлисте Lift нет доступных видео');
        }

        return result;
    }

    function firstValid(hosts, request, validate) {
        return new Promise(function (resolve, reject) {
            if (!hosts.length) {
                return reject(new Error('Нет доступных серверов Lift'));
            }

            var remaining = hosts.length;

            hosts.forEach(function (h) {
                Promise.resolve()
                    .then(function () {
                        return request(h);
                    })
                    .then(function (data) {
                        resolve({
                            host: h,
                            value: validate(data)
                        });
                    })
                    .catch(function () {
                        if (!--remaining) {
                            reject(new Error('Серверы Lift не ответили. Попробуйте позже.'));
                        }
                    });
            });
        });
    }

    function collectPlaylists(hosts, request, validate) {
        return Promise.all(hosts.map(function (h) {
            return Promise.resolve()
                .then(function () {
                    return request(h);
                })
                .then(function (data) {
                    return {
                        host: h,
                        value: validate(data)
                    };
                })
                .catch(function () {
                    return null;
                });
        })).then(function (responses) {
            responses = responses.filter(Boolean);

            if (!responses.length) {
                throw new Error('Серверы Lift не ответили. Попробуйте позже.');
            }

            var merged = {};
            var best = responses[0];

            function richer(a, b) {
                var ar = [
                    a.streams.hls ? 1 : 0,
                    Object.keys(a.streams).length,
                    a.tracks.length,
                    a.subtitles.length
                ];

                var br = [
                    b.streams.hls ? 1 : 0,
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
                if (response.value.length > best.value.length) {
                    best = response;
                }

                response.value.forEach(function (entry) {
                    var key = entry.season == null
                        ? 'movie'
                        : entry.season + ':' + (entry.episode || entry.key);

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

                if (a.episode && b.episode && isFinite(ae) && isFinite(be) && ae !== be) {
                    return ae - be;
                }

                return String(a.episode || '').localeCompare(String(b.episode || ''));
            });

            return {
                host: best.host,
                value: result
            };
        });
    }

    /*
     * Audio language recognition.
     * Ukrainian subtitles are not treated as Ukrainian audio.
     */
    var UA_WORDS = [
        'ukrainian',
        'ukrain',
        'україн',
        'украин',
        'укр',
        'ua dub',
        'ua-dub',
        'ua audio',
        'ukr',
        'ukr dub',
        'ukr-dub',
        'ukr audio',
        'uk-UA',
        'uk_UA'
    ];

    var UA_STUDIOS = [
        'так треба продакшн',
        'так треба',
        'treba production',
        'postmodern',
        'постмодерн',
        'студія кінот',
        'студия кинот',
        'megogo',
        'мегого',
        'sweet.tv',
        'sweet tv',
        '1+1',
        'плюсплюс',
        'плюс плюс',
        'ua team',
        'uakino',
        'kinoukr',
        'hdrezka studio ua'
    ];

    function isUkrainian(value) {
        var s = String(value || '').toLowerCase();

        if (!s) return false;

        if (/(^|[^a-z])uk([^a-z]|$)/i.test(s)) return true;
        if (/(^|[^a-z])ua([^a-z]|$)/i.test(s)) return true;

        return UA_WORDS.some(function (word) {
            return s.indexOf(word.toLowerCase()) >= 0;
        }) || UA_STUDIOS.some(function (word) {
            return s.indexOf(word.toLowerCase()) >= 0;
        });
    }

    function isDub(value) {
        var s = String(value || '').toLowerCase();

        if (/дубляж|дубль|дубляжний|дубляжная|dubbing|dubbed|full dub|official dub/.test(s)) {
            return 5;
        }

        if (/багатоголос|многоголос|multi.?voice|multi.?dub|voice.?over|закадр/.test(s)) {
            return 4;
        }

        if (/одноголос|один голос|single.?voice/.test(s)) {
            return 3;
        }

        return 1;
    }

    function audioScore(names) {
        if (!Array.isArray(names) || !names.length) return 0;

        var best = 0;

        names.forEach(function (name) {
            if (isUkrainian(name)) {
                best = Math.max(best, isDub(name));
            }
        });

        return best;
    }

    function audioDescription(entry) {
        var names = entry.audioNames || [];

        if (!names.length) return 'Аудіодоріжки не вказані';

        var ua = names.filter(isUkrainian);

        if (ua.length) {
            return '🇺🇦 ' + ua.join(', ');
        }

        return names.join(' / ');
    }

    function qualityRank(info) {
        if (!info) return 0;

        var h = Number(info.height || 0);

        if (h >= 2100) return 6;
        if (h >= 1400) return 5;
        if (h >= 1000) return 4;
        if (h >= 700) return 3;
        if (h >= 450) return 2;
        if (h > 0) return 1;

        return 0;
    }

    function qualityName(info) {
        if (!info) return 'Якість не визначена';

        var h = Number(info.height || 0);

        if (h >= 2100) return '4K';
        if (h >= 1400) return '1440p';
        if (h >= 1000) return '1080p';
        if (h >= 700) return '720p';
        if (h >= 450) return '480p';

        return info.width + '×' + info.height;
    }

    function manifestMetadata(text, format) {
        var variants = [];

        function add(width, height, bandwidth) {
            var w = Number(width);
            var h = Number(height);
            var b = Number(bandwidth || 1);

            if (
                isFinite(w) && isFinite(h) &&
                w > 0 && h > 0 && b > 0
            ) {
                variants.push({
                    width: w,
                    height: h,
                    bitrate: b,
                    videoOnly: format !== 'hls'
                });
            }
        }

        if (format === 'hls') {
            if (!/^\s*#EXTM3U/.test(text)) return null;

            String(text).split(/\r?\n/).forEach(function (line) {
                if (line.indexOf('#EXT-X-STREAM-INF:') !== 0) return;

                var attrs = {};
                var m;
                var re = /([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g;

                while ((m = re.exec(line.slice(18))) !== null) {
                    attrs[m[1]] = m[2] == null ? m[3] : m[2];
                }

                var size = /^(\d+)x(\d+)$/i.exec(attrs.RESOLUTION || '');

                if (size) {
                    add(size[1], size[2], attrs.BANDWIDTH);
                }
            });
        } else if (root.DOMParser) {
            var doc = new root.DOMParser().parseFromString(text, 'application/xml');

            if (doc.getElementsByTagName('parsererror').length) return null;

            var reps = doc.getElementsByTagNameNS('*', 'Representation');

            for (var i = 0; i < reps.length; i++) {
                var rep = reps[i];
                var adaptation = rep.parentNode;

                var mime = rep.getAttribute('mimeType') ||
                    adaptation.getAttribute('mimeType') || '';

                var type = rep.getAttribute('contentType') ||
                    adaptation.getAttribute('contentType') || '';

                if (type !== 'video' && mime.indexOf('video/') !== 0) continue;

                add(
                    rep.getAttribute('width') || adaptation.getAttribute('width'),
                    rep.getAttribute('height') || adaptation.getAttribute('height'),
                    rep.getAttribute('bandwidth')
                );
            }
        }

        variants.sort(function (a, b) {
            return b.width * b.height - a.width * a.height ||
                b.bitrate - a.bitrate;
        });

        return variants[0] || null;
    }

    /*
     * Inspect manifest audio metadata.
     * The function identifies language information but does not invent
     * a physical audio index when the manifest does not provide one.
     */
    function inspectAudioManifest(text, format) {
        var result = [];

        if (format === 'hls') {
            String(text || '').split(/\r?\n/).forEach(function (line) {
                if (line.indexOf('#EXT-X-MEDIA:') !== 0) return;

                var attrs = {};
                var m;
                var re = /([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g;

                while ((m = re.exec(line)) !== null) {
                    attrs[m[1]] = m[2] == null ? m[3] : m[2];
                }

                if (String(attrs.TYPE || '').toUpperCase() !== 'AUDIO') return;

                result.push({
                    name: String(attrs.NAME || attrs.LANGUAGE || 'Audio'),
                    language: String(attrs.LANGUAGE || ''),
                    group: String(attrs['GROUP-ID'] || ''),
                    default: String(attrs.DEFAULT || '').toUpperCase() === 'YES',
                    ukrainian: isUkrainian(
                        String(attrs.LANGUAGE || '') + ' ' + String(attrs.NAME || '')
                    )
                });
            });
        } else if (root.DOMParser) {
            var doc = new root.DOMParser().parseFromString(text, 'application/xml');

            if (doc.getElementsByTagName('parsererror').length) return result;

            var sets = doc.getElementsByTagNameNS('*', 'AdaptationSet');

            for (var i = 0; i < sets.length; i++) {
                var set = sets[i];
                var mime = set.getAttribute('mimeType') || '';
                var type = set.getAttribute('contentType') || '';
                var lang = set.getAttribute('lang') || '';
                var label = '';

                var labels = set.getElementsByTagNameNS('*', 'Label');

                if (labels.length) {
                    label = labels[0].textContent || '';
                }

                if (type !== 'audio' && mime.indexOf('audio/') !== 0) continue;

                result.push({
                    name: label || lang || 'Audio',
                    language: lang,
                    group: '',
                    default: false,
                    ukrainian: isUkrainian(lang + ' ' + label)
                });
            }
        }

        return result;
    }

    function metadataLabel(info) {
        if (!info) return '';

        var bitrate = info.bitrate >= 10000
            ? (info.bitrate / 1000000).toFixed(2).replace('.', ',') + ' Мбит/с'
            : Math.round(info.bitrate / 1000) + ' кбит/с';

        return 'до ' + info.width + '×' + info.height +
            ' · ' + (info.videoOnly ? 'видео ' : '') +
            'до ' + bitrate;
    }

    var core = {
        manifestMetadata: manifestMetadata,
        metadataLabel: metadataLabel,
        collectPlaylists: collectPlaylists,
        matchMovie: matchMovie,
        domains: domains,
        entries: entries,
        searchItems: searchItems,
        firstValid: firstValid,
        escape: escape,
        mediaCandidates: mediaCandidates,
        isUkrainian: isUkrainian,
        audioScore: audioScore,
        inspectAudioManifest: inspectAudioManifest,
        qualityRank: qualityRank
    };

    if (typeof module === 'object' && module.exports && !root.document) {
        module.exports = core;
        return;
    }

    if (!root.document || root.lampa_lift_plugin) return;

    root.lampa_lift_plugin = true;

    var L;
    var discoveryCache;
    var preferred = '';
    var installed = false;

    function getSettings() {
        var saved = L.Storage.get(SETTINGS_KEY, {});
        var result = {};

        Object.keys(DEFAULT_SETTINGS).forEach(function (key) {
            result[key] = saved && saved[key] !== undefined
                ? saved[key]
                : DEFAULT_SETTINGS[key];
        });

        return result;
    }

    function saveSettings(settings) {
        L.Storage.set(SETTINGS_KEY, settings);
    }

    function getChoices() {
        var data = L.Storage.get(CHOICES_KEY, {});

        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            data = {};
        }

        return data;
    }

    function session() {
        var s = {
            closed: false,
            pending: []
        };

        s.abort = function () {
            s.closed = true;

            s.pending.slice().forEach(function (xhr) {
                if (xhr && typeof xhr.abort === 'function') xhr.abort();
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
            xhr.timeout = timeout || 10000;

            xhr.onload = function () {
                if (s.closed) return finish(new Error('cancelled'));

                if (xhr.status < 200 || xhr.status >= 300) {
                    return finish(new Error('HTTP ' + xhr.status));
                }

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
            var saved = L.Storage.get(DOMAINS_KEY, {});

            if (
                saved &&
                Date.now() - saved.time < 86400000 &&
                Array.isArray(saved.hosts)
            ) {
                discoveryCache = saved;
            }
        }

        if (discoveryCache && Date.now() - discoveryCache.time < 86400000) {
            return Promise.resolve(domains(discoveryCache.hosts.join('\n')));
        }

        return request(s, DISCOVERY, false, 4000)
            .then(function (text) {
                var found = domains(text);

                if (!found.length) throw new Error('empty discovery');

                discoveryCache = {
                    time: Date.now(),
                    hosts: found
                };

                L.Storage.set(DOMAINS_KEY, discoveryCache);

                return found;
            })
            .catch(function () {
                return [];
            });
    }

    function api(s, path, validate, collect) {
        return discover(s).then(function (found) {
            if (s.closed) throw new Error('cancelled');

            var hosts = unique(
                (preferred ? [preferred] : [])
                    .concat(found, domains(FALLBACK))
            );

            var group = session();

            var abortGroup = {
                abort: group.abort
            };

            s.pending.push(abortGroup);

            function cleanup() {
                group.abort();

                var i = s.pending.indexOf(abortGroup);

                if (i >= 0) s.pending.splice(i, 1);
            }

            var strategy = collect ? collectPlaylists : firstValid;

            return strategy(
                hosts,
                function (h) {
                    return request(
                        group,
                        h + path,
                        true,
                        collect ? 6000 : 10000
                    );
                },
                validate
            ).then(function (result) {
                cleanup();

                if (s.closed) throw new Error('cancelled');

                preferred = result.host;

                return result.value;
            }, function (e) {
                cleanup();
                throw e;
            });
        });
    }

    function readManifest(s, entry, format, timeout) {
        var candidates = mediaCandidates(
            entry.streams[format],
            entry.mirrors
        );

        function next(i) {
            if (s.closed) {
                return Promise.reject(new Error('cancelled'));
            }

            if (i >= candidates.length) {
                return Promise.reject(new Error('Видеосерверы Lift недоступны'));
            }

            return request(s, candidates[i], false, timeout || 6000)
                .then(function (text) {
                    if (
                        format === 'hls'
                            ? !/^\s*#EXTM3U/.test(text)
                            : !/<MPD[\s>]/.test(text)
                    ) {
                        throw new Error('invalid manifest');
                    }

                    return {
                        url: candidates[i],
                        text: text
                    };
                })
                .catch(function () {
                    return next(i + 1);
                });
        }

        return next(0);
    }

    function probe(s, entry, format) {
        return readManifest(s, entry, format).then(function (result) {
            return result.url;
        });
    }

    function payload(entry, format, movie, url) {
        var title = entry.season == null
            ? entry.title
            : entry.title + ' / S' + entry.season + ' E' + entry.label;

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
            timeline: L.Timeline.view(
                hash,
                L.Timeline.link
                    ? L.Timeline.link(movie, entry.season, entry.episode)
                    : undefined
            ),
            subtitles: entry.subtitles.map(function (sub) {
                return {
                    url: sub.url,
                    label: escape(sub.label)
                };
            }),
            translate: {
                tracks: entry.tracks.map(function (track) {
                    return {
                        name: escape(track.name)
                    };
                })
            }
        };
    }

    var formatLabels = {
        hls: 'HLS',
        dash_vp9: 'DASH / VP9',
        dash_av1: 'DASH / AV1'
    };

    var formatOrder = [
        'dash_vp9',
        'hls',
        'dash_av1'
    ];

    function formatScore(format) {
        var settings = getSettings();

        if (settings.preferredFormat !== 'auto') {
            return format === settings.preferredFormat ? 100 : 0;
        }

        if (format === 'dash_vp9') return 30;
        if (format === 'hls') return 20;
        if (format === 'dash_av1') return 10;

        return 0;
    }

    function compareCandidate(a, b, settings) {
        if (settings.ukrainianFirst && a.ua !== b.ua) {
            return b.ua - a.ua;
        }

        if (a.dub !== b.dub) {
            return b.dub - a.dub;
        }

        if (settings.rememberQuality && a.savedQuality !== b.savedQuality) {
            return b.savedQuality - a.savedQuality;
        }

        if (a.quality !== b.quality) {
            return b.quality - a.quality;
        }

        if (a.formatScore !== b.formatScore) {
            return b.formatScore - a.formatScore;
        }

        return b.bitrate - a.bitrate;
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

        var all = [];
        var matches = [];
        var rows = [];
        var last;
        var job;
        var timer;
        var busy = false;
        var stopped = false;
        var destroyed = false;
        var reload = false;

        var query = object.search;
        var selectedId;
        var manualSearch = false;

        var infoSession;
        var infoCache = {};
        var autoCandidate = null;
        var autoChecked = false;

        var cardKey = [
            movie.source || 'tmdb',
            movie.original_name || movie.name ? 'tv' : 'movie',
            movie.id || query
        ].join(':');

        var choices = getChoices();
        var saved = choices[cardKey] || {};

        var settings = getSettings();

        var season = saved.season;
        var format = saved.format || 'hls';
        var lastKey = saved.last;

        if (/^\d+$/.test(String(saved.id))) {
            selectedId = saved.id;
        }

        function current() {
            return !destroyed &&
                !stopped &&
                L.Activity.active().activity === self.activity;
        }

        function live(s) {
            return current() && job === s && !s.closed;
        }

        function save() {
            choices[cardKey] = {
                id: selectedId,
                season: season,
                format: format,
                last: lastKey,
                audio: saved.audio || '',
                quality: saved.quality || 0
            };

            var keys = Object.keys(choices);

            while (keys.length > 200) {
                delete choices[keys.shift()];
            }

            L.Storage.set(CHOICES_KEY, choices);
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
            if (infoSession) infoSession.abort();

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

                if (key != null) {
                    lastKey = key;
                    save();
                }

                scroll.update(node, true);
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
                'Нажмите, чтобы повторить поиск',
                retry || self.search
            );

            self.activate();
        }

        function error(s, err, retry) {
            if (!live(s)) return;

            finish();

            message(
                err.message || 'Не удалось загрузить Lift',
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

            var available = unique([].concat.apply(
                [],
                all.filter(function (e) {
                    return e.season === season;
                }).map(function (e) {
                    return Object.keys(e.streams);
                })
            ));

            if (available.indexOf(format) < 0) {
                format = available.indexOf('hls') >= 0
                    ? 'hls'
                    : available[0];
            }

            filter.set('sort', available.map(function (f) {
                return {
                    title: formatLabels[f],
                    format: f,
                    selected: f === format
                };
            }));

            filter.chosen(
                'sort',
                format ? [formatLabels[format]] : []
            );

            filter.set(
                'filter',
                seasons.length && seasons[0] != null
                    ? seasons.map(function (n) {
                        return {
                            title: 'Сезон ' + n,
                            stype: 'season',
                            season: n,
                            selected: n === season
                        };
                    })
                    : []
            );

            filter.chosen(
                'filter',
                season == null ? [] : ['Сезон ' + season]
            );
        }

        function drawEntries() {
            clear();
            updateFilters();

            var s = infoSession = session();
            var tasks = [];
            var renderingFormat = format;
            var running = 0;

            function valid() {
                return !s.closed &&
                    infoSession === s &&
                    current();
            }

            all.filter(function (e) {
                return e.season === season && e.streams[format];
            }).forEach(function (entry) {
                var play = payload(entry, format, movie);

                var details = [
                    Number(play.timeline.percent) >= 90 ? 'Просмотрено' : '',
                    entry.season == null ? '' : entry.title,
                    formatLabels[format]
                ];

                var voices = audioDescription(entry);

                function detail(info) {
                    return details.concat([
                        metadataLabel(info),
                        voices
                    ]).filter(Boolean).join(' · ');
                }

                var key = renderingFormat + ':' + entry.streams[renderingFormat];

                var cached = Object.prototype.hasOwnProperty.call(
                    infoCache,
                    key
                );

                var node = row(
                    entry.season == null
                        ? entry.title
                        : 'Серия ' + entry.label,
                    detail(cached ? infoCache[key] : null),
                    function () {
                        self.play(entry);
                    },
                    entry.key || entry.season + ':' + entry.episode
                );

                if (L.Timeline.render) {
                    node.append(L.Timeline.render(play.timeline));
                }

                if (!cached) {
                    tasks.push(function () {
                        return readManifest(
                            s,
                            entry,
                            renderingFormat,
                            4000
                        ).then(function (manifest) {
                            if (!valid()) return;

                            var info = manifestMetadata(
                                manifest.text,
                                renderingFormat
                            );

                            infoCache[key] = info;

                            node.find('.online__quality').text(
                                detail(info)
                            );
                        }).catch(function () {
                            // Metadata is optional.
                        });
                    });
                }
            });

            function pump() {
                if (!valid()) return;

                while (running < 2 && tasks.length) {
                    running++;

                    tasks.shift()().then(function () {
                        running--;
                        pump();
                    });
                }
            }

            save();
            self.activate();
            pump();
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

        function scanCandidates(s) {
            var list = [];

            all.filter(function (entry) {
                return entry.season === season;
            }).forEach(function (entry) {
                Object.keys(entry.streams).forEach(function (f) {
                    list.push({
                        entry: entry,
                        format: f
                    });
                });
            });

            var results = [];
            var index = 0;
            var running = 0;

            return new Promise(function (resolve) {
                function finishScan() {
                    if (running || index < list.length) return;

                    results.sort(function (a, b) {
                        return compareCandidate(a, b, settings);
                    });

                    resolve(results);
                }

                function next() {
                    if (s.closed) {
                        return finishScan();
                    }

                    while (running < 3 && index < list.length) {
                        (function (item) {
                            index++;
                            running++;

                            readManifest(
                                s,
                                item.entry,
                                item.format,
                                4000
                            ).then(function (manifest) {
                                var info = manifestMetadata(
                                    manifest.text,
                                    item.format
                                );

                                var manifestAudio = inspectAudioManifest(
                                    manifest.text,
                                    item.format
                                );

                                var apiNames = item.entry.audioNames || [];

                                var apiUA = isUkrainian(apiNames.join(' '));
                                var manifestUA = manifestAudio.some(function (a) {
                                    return a.ukrainian;
                                });

                                var ua = Math.max(
                                    apiUA ? 1 : 0,
                                    manifestUA ? 1 : 0
                                );

                                var dub = audioScore(apiNames);

                                var quality = qualityRank(info);

                                results.push({
                                    entry: item.entry,
                                    format: item.format,
                                    url: manifest.url,
                                    info: info,
                                    audio: manifestAudio,
                                    ua: ua,
                                    dub: dub,
                                    quality: quality,
                                    bitrate: info ? info.bitrate : 0,
                                    formatScore: formatScore(item.format),
                                    savedQuality:
                                        saved.quality &&
                                        saved.quality === quality ? 1 : 0
                                });
                            }).catch(function () {
                                // Skip unavailable manifest.
                            }).then(function () {
                                running--;
                                next();
                                finishScan();
                            });
                        })(list[index]);
                    }

                    finishScan();
                }

                next();
            });
        }

        function showManualOptions() {
            clear();

            filter.set('sort', []);
            filter.set('filter', []);

            row(
                '← Назад до списку',
                'Повернутися до доступних варіантів',
                drawEntries
            );

            all.filter(function (entry) {
                return entry.season === season;
            }).forEach(function (entry) {
                Object.keys(entry.streams).forEach(function (f) {
                    var title = entry.season == null
                        ? entry.title
                        : 'Серія ' + entry.label;

                    var detail = [
                        formatLabels[f],
                        audioDescription(entry),
                        entry.subtitles.length
                            ? 'Субтитри: ' + entry.subtitles.length
                            : ''
                    ].filter(Boolean).join(' · ');

                    row(
                        title,
                        detail,
                        function () {
                            format = f;
                            saved.audio = '';
                            save();
                            self.play(entry);
                        }
                    );
                });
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

                var original = movie.original_title || movie.original_name;

                if (
                    manualSearch ||
                    matchMovie(items, movie) ||
                    !original ||
                    normalizeTitle(original) === normalizeTitle(query)
                ) {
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

                var exact = manualSearch
                    ? null
                    : matchMovie(items, movie);

                if (exact) {
                    selectedId = exact.id;
                    save();
                    self.load();
                } else if (!items.length) {
                    message('В Lift ничего не найдено');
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

                var seasons = unique(all.map(function (e) {
                    return e.season;
                }));

                if (seasons.indexOf(season) < 0) {
                    season = seasons[0];
                }

                if (settings.autoplay && !autoChecked) {
                    autoChecked = true;

                    self.activity.loader(true);

                    scanCandidates(s).then(function (candidates) {
                        if (!live(s)) return;

                        self.activity.loader(false);

                        if (candidates.length) {
                            autoCandidate = candidates[0];

                            format = autoCandidate.format;

                            saved.quality = autoCandidate.quality;
                            saved.audio = autoCandidate.ua ? 'uk' : '';

                            save();

                            self.play(
                                autoCandidate.entry,
                                autoCandidate
                            );
                        } else {
                            drawEntries();
                        }
                    }).catch(function () {
                        if (live(s)) {
                            self.activity.loader(false);
                            drawEntries();
                        }
                    });
                } else {
                    drawEntries();
                }
            }).catch(function (err) {
                error(s, err, self.load);
            });
        };

        this.play = function (entry, candidate) {
            if (busy || !current()) return;

            if (infoSession) infoSession.abort();

            lastKey = entry.key || entry.season + ':' + entry.episode;

            save();

            var s = begin();
            var chosenFormat = candidate
                ? candidate.format
                : format;

            var urlPromise = candidate
                ? Promise.resolve(candidate.url)
                : probe(s, entry, chosenFormat);

            urlPromise.then(function (url) {
                if (!live(s)) return;

                finish();

                var first = payload(
                    entry,
                    chosenFormat,
                    movie,
                    url
                );

                var list = all.filter(function (e) {
                    return e.season === entry.season &&
                        e.streams[chosenFormat];
                }).map(function (e) {
                    return payload(
                        e,
                        chosenFormat,
                        movie,
                        e === entry ? url : undefined
                    );
                });

                if (movie.id) {
                    L.Favorite.add('history', movie, 100);
                }

                if (list.length > 1) {
                    first.playlist = list;
                }

                L.Player.play(first);
                L.Player.playlist(list);
            }).catch(function (err) {
                if (!live(s)) return;

                finish();

                L.Noty.show(escape(err.message));

                drawEntries();
            });
        };

        this.create = function () {
            scroll.body().addClass('torrent-list');

            explorer.appendHead(filter.render());
            explorer.appendFiles(scroll.render());

            scroll.minus(
                explorer.render().find('.explorer__files-head')
            );

            filter.render().find('.filter--sort span').text('Формат');
            filter.render().find('.filter--filter span').text('Сезон');

            filter.render()
                .find('.filter--filter')
                .off('hover:enter')
                .on('hover:enter', function () {
                    filter.show('Сезон', 'filter');
                });

            filter.render()
                .find('.filter--search span')
                .text('Пошук Lift');

            filter.onSearch = self.search;

            filter.onBack = function () {
                self.start();
            };

            filter.onSelect = function (type, a) {
                if (job) job.abort();

                finish();

                if (type === 'sort') {
                    format = a.format;
                } else if (a.stype === 'season') {
                    season = a.season;
                    lastKey = null;
                }

                drawEntries();

                clearTimeout(timer);

                timer = setTimeout(function () {
                    if (current()) {
                        L.Select.hide();
                        self.start();
                    }
                }, 0);
            };

            if (selectedId) {
                self.load();
            } else {
                self.search();
            }

            return self.render();
        };

        this.activate = function () {
            if (!current()) return;

            L.Controller.add('content', {
                toggle: function () {
                    L.Controller.collectionSet(explorer.render());

                    L.Controller.collectionFocus(
                        last || (rows[0] && rows[0][0]) || false,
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

            clearTimeout(timer);

            if (job) job.abort();
            if (infoSession) infoSession.abort();
        };

        this.destroy = function () {
            self.stop();

            destroyed = true;

            filter.destroy();
            scroll.destroy();
            explorer.destroy();
        };
    }

    function open(movie) {
        var title = String(
            movie.title ||
            movie.name ||
            movie.original_title ||
            movie.original_name ||
            ''
        ).trim();

        if (!title) {
            L.Noty.show('У карточки нет названия');
            return;
        }

        L.Activity.push({
            url: '',
            title: 'Lift AutoPlay',
            component: 'lift',
            movie: movie,
            search: title,
            search_one: title,
            search_two: movie.original_title || movie.original_name || '',
            page: 1
        });
    }

    function install() {
        if (installed) return;

        installed = true;

        L.Component.add('lift', Component);

        L.Listener.follow('full', function (event) {
            if (
                event.type !== 'complite' ||
                !event.data ||
                !event.data.movie
            ) {
                return;
            }

            var render = event.object.activity.render();

            if (render.find('.view--lift').length) return;

            var button = root.$(
                '<div class="full-start__button selector view--lift">' +
                    '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
                        '<rect x="2" y="4" width="20" height="16" rx="3" ' +
                            'stroke="currentColor" stroke-width="1.8"/>' +
                        '<path d="M10 8.5L16 12L10 15.5V8.5Z" ' +
                            'fill="currentColor"/>' +
                    '</svg>' +
                    '<span>Lift AutoPlay</span>' +
                '</div>'
            );

            button.on('hover:enter', function () {
                open(event.data.movie);
            });

            var sources = render.find('.buttons--container').first();

            if (sources.length) {
                sources.append(button);
            } else {
                render.find('.view--torrent').first().after(button);
            }
        });

        root.LampaLift = {
            version: VERSION,
            open: open,
            core: core,
            settings: getSettings,
            saveSettings: saveSettings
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
