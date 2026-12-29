
/*
 * Lift AutoPlay v1.1.0
 * Automatic playback from Lift in Lampa
 *
 * Features:
 * - Automatic movie search
 * - Exact title/year matching
 * - Automatic playlist retrieval
 * - HLS / DASH VP9 / DASH AV1
 * - Manifest resolution detection
 * - Audio track names from Lift API
 * - External player support through Lampa.Player
 * - Just+ Player / VIY compatibility
 * - Server discovery and fallback mirrors
 * - Preferred server cache
 * - Playback error handling
 * - Detailed diagnostics log
 * - Copy diagnostics to clipboard
 *
 * Standalone plugin. No remote code.
 */

(function (root) {
    'use strict';

    var VERSION = '1.1.0';

    if (root.lampa_lift_autoplay_ready) return;
    root.lampa_lift_autoplay_ready = true;

    var DISCOVERY = 'https://borov.sourcecraft.site/domains/domains.txt';

    var FALLBACK =
        'twemd.ws\n' +
        'faphz.com\n' +
        'lateremb.ws\n' +
        'embandr.ws\n' +
        'niteface.ws\n' +
        'tfil.net';

    var L;
    var installed = false;
    var tries = 0;
    var preferred = '';
    var discoveryCache = null;
    var activeSessions = [];
    var lastDiagnostic = null;

    var buttonClass = 'view--lift-autoplay';
    var logButtonClass = 'view--lift-diagnostic';

    var FORMAT_PRIORITY = {
        dash_av1: 3,
        dash_vp9: 2,
        hls: 1
    };

    function unique(items) {
        return items.filter(function (item, index) {
            return items.indexOf(item) === index;
        });
    }

    function escape(value) {
        return String(value == null ? '' : value)
            .replace(/[&<>"']/g, function (c) {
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
        return unique(
            String(text || '').split(/\s+/).map(function (item) {
                var h = host(item);

                if (!h) return '';

                return 'https://' +
                    (h.indexOf('api.') === 0 ? h : 'api.' + h);
            }).filter(Boolean)
        );
    }

    function mediaURL(value) {
        if (typeof value !== 'string' ||
            !/^https?:\/\//i.test(value)) return '';

        try {
            var u = new URL(value);

            if (!u.hostname || u.username || u.password) return '';

            return value;
        } catch (e) {
            return '';
        }
    }

    // Видаляємо query-параметри, де можуть бути тимчасові токени.
    function safeURL(value) {
        if (!value) return '';

        try {
            var u = new URL(value);
            return u.origin + u.pathname;
        } catch (e) {
            return String(value).split('?')[0].split('#')[0];
        }
    }

    function mediaCandidates(url, mirrors) {
        if (!mediaURL(url)) return [];

        return unique([url].concat(
            (Array.isArray(mirrors) ? mirrors : []).map(function (item) {
                var h = host(item);

                return h ? url.replace(
                    /^(https?:\/\/)[^/]+/,
                    '$1' + h
                ) : '';
            }).filter(Boolean)
        ));
    }

    function normalizeTitle(value) {
        var title = String(value || '').toLowerCase();

        if (title.normalize) {
            title = title.normalize('NFKC');
        }

        return title
            .replace(/ё/g, 'е')
            .replace(/[\s.,:;!?"'«»“”‘’()\[\]{}\-–—_]+/g, ' ')
            .trim();
    }

    function createDiagnostic(movie) {
        return {
            plugin: 'Lift AutoPlay',
            version: VERSION,
            created_at: new Date().toISOString(),

            movie: {
                title: movie.title || movie.name || '',
                original_title: movie.original_title ||
                    movie.original_name || '',
                year: String(
                    movie.release_date ||
                    movie.first_air_date ||
                    movie.year ||
                    ''
                ).slice(0, 4),
                id: movie.id || null,
                media_type: movie.media_type || null
            },

            preferred_server: preferred || null,

            requests: [],
            searches: [],
            playlist: null,
            matched_item: null,
            selected_entry: null,
            manifests: [],
            selected_stream: null,
            player_payload: null,
            errors: []
        };
    }

    function diagnosticError(s, stage, error) {
        if (!s || !s.log) return;

        s.log.errors.push({
            time: new Date().toISOString(),
            stage: stage,
            message: error && error.message
                ? error.message
                : String(error || 'Unknown error')
        });

        lastDiagnostic = s.log;
    }

    function playlistDiagnostic(data) {
        var result = {
            title: data && data.title || null,
            video_domains: Array.isArray(data && data.video_domains)
                ? data.video_domains.map(function (item) {
                    return host(item) || String(item);
                })
                : [],
            entries: []
        };

        function add(item, season) {
            if (!item || typeof item !== 'object') return;

            var audio = item.audio || {};
            var streams = item.streams || {};

            result.entries.push({
                title: item.title || null,
                id: item.id || null,
                video_key: item.video_key || null,
                season: season == null ? null : season,
                episode: item.episode == null ? null : item.episode,
                episode_label: item.episode_label || null,

                // Головна інформація для перевірки назв озвучення.
                audio: {
                    names: Array.isArray(audio.names)
                        ? audio.names.slice()
                        : [],
                    raw: audio
                },

                streams: {
                    hls: safeURL(streams.hls),
                    dash_vp9: safeURL(streams.dash_vp9),
                    dash_av1: safeURL(streams.dash_av1)
                }
            });
        }

        if (data && data.streams) {
            add(data, null);
        } else if (data && Array.isArray(data.seasons)) {
            data.seasons.forEach(function (season) {
                if (season && Array.isArray(season.episodes)) {
                    season.episodes.forEach(function (episode) {
                        add(episode, Number(season.season || 1));
                    });
                }
            });
        }

        return result;
    }

    function captureApiResponse(s, path, server, data, value) {
        if (!s || !s.log) return;

        var record = {
            time: new Date().toISOString(),
            server: safeURL(server),
            path: path,
            status: 'success'
        };

        s.log.requests.push(record);

        if (path.indexOf('/search?') === 0) {
            var items = data && Array.isArray(data.items)
                ? data.items
                : [];

            s.log.searches.push({
                server: safeURL(server),
                query: (function () {
                    try {
                        return decodeURIComponent(
                            path.split('q=')[1] || ''
                        );
                    } catch (e) {
                        return path;
                    }
                })(),

                total_items: items.length,

                // Зберігаємо результати пошуку, потрібні для перевірки збігу.
                items: items.slice(0, 50).map(function (item) {
                    return {
                        id: item && item.id || null,
                        name: item && item.name || null,
                        origin_name: item && item.origin_name || null,
                        year: item && item.year || null,
                        type: item && item.type || null
                    };
                })
            });
        }

        if (path.indexOf('/playlist?') === 0) {
            s.log.playlist = playlistDiagnostic(data);
        }

        lastDiagnostic = s.log;
    }

    function session() {
        var s = {
            closed: false,
            pending: [],
            log: null
        };

        s.abort = function () {
            if (s.closed) return;

            s.closed = true;

            s.pending.slice().forEach(function (xhr) {
                try {
                    xhr.abort();
                } catch (e) {}
            });

            s.pending = [];
        };

        return s;
    }

    function request(s, url, json, timeout) {
        return new Promise(function (resolve, reject) {
            if (s.closed) {
                return reject(new Error('Запрос отменён'));
            }

            var xhr = new XMLHttpRequest();
            var finished = false;

            s.pending.push(xhr);

            function finish(error, value) {
                if (finished) return;

                finished = true;

                var index = s.pending.indexOf(xhr);

                if (index >= 0) {
                    s.pending.splice(index, 1);
                }

                if (error) reject(error);
                else resolve(value);
            }

            xhr.open('GET', url, true);
            xhr.timeout = timeout || 10000;

            xhr.onload = function () {
                if (s.closed) {
                    return finish(new Error('Запрос отменён'));
                }

                if (xhr.status < 200 || xhr.status >= 300) {
                    return finish(new Error('HTTP ' + xhr.status));
                }

                try {
                    finish(
                        null,
                        json ? JSON.parse(xhr.responseText) : xhr.responseText
                    );
                } catch (e) {
                    finish(new Error('Некорректный ответ Lift'));
                }
            };

            xhr.onerror = function () {
                finish(new Error('Ошибка сети'));
            };

            xhr.ontimeout = function () {
                finish(new Error('Тайм-аут соединения'));
            };

            xhr.onabort = function () {
                finish(new Error('Запрос отменён'));
            };

            xhr.send();
        });
    }

    function discover(s) {
        if (!discoveryCache) {
            var saved = L.Storage.get('lift_autoplay_domains', {});

            if (
                saved &&
                Date.now() - saved.time < 86400000 &&
                Array.isArray(saved.hosts)
            ) {
                discoveryCache = saved;
            }
        }

        if (
            discoveryCache &&
            Date.now() - discoveryCache.time < 86400000
        ) {
            return Promise.resolve(
                domains(discoveryCache.hosts.join('\n'))
            );
        }

        return request(s, DISCOVERY, false, 5000)
            .then(function (text) {
                var found = domains(text);

                if (!found.length) {
                    throw new Error('Список серверов пуст');
                }

                discoveryCache = {
                    time: Date.now(),
                    hosts: found
                };

                L.Storage.set(
                    'lift_autoplay_domains',
                    discoveryCache
                );

                return found;
            })
            .catch(function () {
                return [];
            });
    }

    function firstValid(hosts, requestFn, validate, onValid) {
        return new Promise(function (resolve, reject) {
            if (!hosts.length) {
                return reject(new Error('Нет серверов Lift'));
            }

            var remaining = hosts.length;
            var settled = false;

            hosts.forEach(function (h) {
                Promise.resolve()
                    .then(function () {
                        return requestFn(h);
                    })
                    .then(function (data) {
                        if (settled) return;

                        var value = validate(data);

                        if (onValid) {
                            onValid(h, data, value);
                        }

                        settled = true;

                        resolve({
                            host: h,
                            value: value
                        });
                    })
                    .catch(function () {
                        remaining--;

                        if (!remaining && !settled) {
                            reject(
                                new Error('Серверы Lift недоступны')
                            );
                        }
                    });
            });
        });
    }

    function api(s, path, validate) {
        return discover(s).then(function (found) {
            if (s.closed) {
                throw new Error('Запрос отменён');
            }

            var hosts = unique(
                (preferred ? [preferred] : [])
                    .concat(found)
                    .concat(domains(FALLBACK))
            );

            var group = session();

            var controller = {
                abort: group.abort
            };

            s.pending.push(controller);

            function cleanup() {
                group.abort();

                var index = s.pending.indexOf(controller);

                if (index >= 0) {
                    s.pending.splice(index, 1);
                }
            }

            return firstValid(
                hosts,
                function (h) {
                    return request(
                        group,
                        h + path,
                        true,
                        10000
                    );
                },
                validate,
                function (h, data, value) {
                    captureApiResponse(s, path, h, data, value);
                }
            ).then(function (result) {
                cleanup();

                if (s.closed) {
                    throw new Error('Запрос отменён');
                }

                preferred = result.host;

                if (s.log) {
                    s.log.preferred_server = preferred;
                }

                return result.value;
            }).catch(function (error) {
                cleanup();
                throw error;
            });
        });
    }

    function searchItems(data) {
        if (!data || !Array.isArray(data.items)) {
            throw new Error('Некорректный ответ поиска Lift');
        }

        return data.items.filter(function (item) {
            return item &&
                /^\d+$/.test(String(item.id)) &&
                Number(item.id) > 0 &&
                typeof item.name === 'string';
        });
    }

    function matchMovie(items, movie) {
        var year = String(
            movie.release_date ||
            movie.year ||
            ''
        ).slice(0, 4);

        if (!/^[12]\d{3}$/.test(year)) return null;

        var original = normalizeTitle(
            movie.original_title || movie.original_name
        );

        var titles = unique([
            normalizeTitle(movie.title),
            normalizeTitle(movie.name),
            original
        ].filter(Boolean));

        var tv = movie.media_type === 'tv' ||
            Boolean(movie.first_air_date || movie.original_name);

        var allowedTypes = tv ? [3, 5, 7] : [1, 2, 6];

        var matches = items.filter(function (item) {
            if (String(item.year) !== year) return false;

            if (allowedTypes.indexOf(Number(item.type)) < 0) {
                return false;
            }

            var itemOriginal = normalizeTitle(item.origin_name);

            if (
                original &&
                itemOriginal &&
                original !== itemOriginal
            ) {
                return false;
            }

            var itemTitle = normalizeTitle(item.name);

            return titles.indexOf(itemTitle) >= 0 ||
                (itemOriginal && titles.indexOf(itemOriginal) >= 0);
        });

        return matches.length === 1 ? matches[0] : null;
    }

    function entries(data) {
        if (!data || typeof data !== 'object') {
            throw new Error('Некорректный плейлист Lift');
        }

        var result = [];

        function add(item, season) {
            if (!item || typeof item !== 'object') return;

            var streams = item.streams || {};
            var available = {};

            ['hls', 'dash_vp9', 'dash_av1'].forEach(function (key) {
                var url = mediaURL(streams[key]);

                if (url) available[key] = url;
            });

            if (!Object.keys(available).length) return;

            var audio = item.audio || {};

            var names = Array.isArray(audio.names)
                ? audio.names
                : [];

            var tracks = names.map(function (name, index) {
                return {
                    id: index,
                    name: String(name || '').trim() ||
                        'Аудиодорожка ' + (index + 1)
                };
            });

            var subtitles = (Array.isArray(item.cc) ? item.cc : [])
                .filter(function (sub) {
                    return sub && mediaURL(sub.url);
                })
                .map(function (sub) {
                    return {
                        label: String(sub.name || 'Субтитры'),
                        url: sub.url
                    };
                });

            result.push({
                key: String(item.video_key || item.id || ''),
                title: String(item.title || data.title || 'Lift'),
                season: season,
                episode: season == null
                    ? null
                    : String(item.episode == null ? '' : item.episode),
                label: String(item.episode_label || item.episode || ''),
                streams: available,
                tracks: tracks,
                subtitles: subtitles,
                mirrors: Array.isArray(data.video_domains)
                    ? data.video_domains
                    : []
            });
        }

        if (data.streams) {
            add(data, null);
        } else if (Array.isArray(data.seasons)) {
            data.seasons.forEach(function (season) {
                if (
                    season &&
                    Array.isArray(season.episodes)
                ) {
                    season.episodes.forEach(function (episode) {
                        add(
                            episode,
                            Number(season.season || 1)
                        );
                    });
                }
            });
        }

        if (!result.length) {
            throw new Error('В Lift нет доступного видео');
        }

        return result;
    }

    function readManifest(s, entry, format) {
        var candidates = mediaCandidates(
            entry.streams[format],
            entry.mirrors
        );

        function next(index) {
            if (s.closed) {
                return Promise.reject(new Error('Отменено'));
            }

            if (index >= candidates.length) {
                return Promise.reject(
                    new Error('Видеосервер недоступен')
                );
            }

            return request(
                s,
                candidates[index],
                false,
                6000
            ).then(function (text) {
                var valid = format === 'hls'
                    ? /^\s*#EXTM3U/.test(text)
                    : /<MPD[\s>]/.test(text);

                if (!valid) {
                    throw new Error('Некорректный манифест');
                }

                var info = manifestMetadata(text, format);

                if (s.log) {
                    s.log.manifests.push({
                        format: format,
                        url: safeURL(candidates[index]),
                        valid: true,
                        resolution: info,
                        content_type: format === 'hls'
                            ? 'HLS'
                            : 'DASH'
                    });

                    lastDiagnostic = s.log;
                }

                return {
                    url: candidates[index],
                    text: text,
                    info: info
                };
            }).catch(function (error) {
                if (s.log) {
                    s.log.manifests.push({
                        format: format,
                        url: safeURL(candidates[index]),
                        valid: false,
                        error: error.message
                    });

                    lastDiagnostic = s.log;
                }

                return next(index + 1);
            });
        }

        return next(0);
    }

    function manifestMetadata(text, format) {
        var variants = [];

        function add(width, height, bitrate) {
            var w = Number(width);
            var h = Number(height);
            var b = Number(bitrate);

            if (
                isFinite(w) &&
                isFinite(h) &&
                isFinite(b) &&
                w > 0 &&
                h > 0
            ) {
                variants.push({
                    width: w,
                    height: h,
                    bitrate: b
                });
            }
        }

        if (format === 'hls') {
            String(text).split(/\r?\n/).forEach(function (line) {
                if (line.indexOf('#EXT-X-STREAM-INF:') !== 0) {
                    return;
                }

                var attrs = {};
                var match;
                var re = /([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g;

                while ((match = re.exec(line.slice(18)))) {
                    attrs[match[1]] =
                        match[2] == null ? match[3] : match[2];
                }

                var size = /^(\d+)x(\d+)$/i.exec(
                    attrs.RESOLUTION || ''
                );

                if (size) {
                    add(size[1], size[2], attrs.BANDWIDTH);
                }
            });
        } else if (root.DOMParser) {
            var doc = new root.DOMParser().parseFromString(
                text,
                'application/xml'
            );

            if (doc.getElementsByTagName('parsererror').length) {
                return null;
            }

            var reps = doc.getElementsByTagNameNS(
                '*',
                'Representation'
            );

            for (var i = 0; i < reps.length; i++) {
                var rep = reps[i];
                var parent = rep.parentNode;

                var mime = rep.getAttribute('mimeType') ||
                    parent.getAttribute('mimeType') || '';

                var type = rep.getAttribute('contentType') ||
                    parent.getAttribute('contentType') || '';

                if (
                    type !== 'video' &&
                    mime.indexOf('video/') !== 0
                ) {
                    continue;
                }

                add(
                    rep.getAttribute('width') ||
                        parent.getAttribute('width'),
                    rep.getAttribute('height') ||
                        parent.getAttribute('height'),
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

    function scoreFormat(format, info) {
        var resolution = info
            ? info.width * info.height
            : 0;

        return resolution * 100 +
            (FORMAT_PRIORITY[format] || 0);
    }

    function selectStream(s, entry) {
        var formats = Object.keys(entry.streams);

        var tasks = formats.map(function (format) {
            return readManifest(s, entry, format)
                .then(function (manifest) {
                    return {
                        format: format,
                        url: manifest.url,
                        info: manifest.info,
                        score: scoreFormat(format, manifest.info)
                    };
                })
                .catch(function () {
                    return null;
                });
        });

        return Promise.all(tasks).then(function (results) {
            if (s.closed) {
                throw new Error('Запуск отменён');
            }

            results = results.filter(Boolean);

            if (!results.length) {
                throw new Error('Не удалось получить видеопоток');
            }

            results.sort(function (a, b) {
                return b.score - a.score;
            });

            return results[0];
        });
    }

    function buildPayload(entry, format, movie, stream) {
        var title = entry.title;

        var hash = L.Utils.hash([
            'lift',
            movie.source || 'tmdb',
            movie.id || entry.key
        ].join(':'));

        var tracks = entry.tracks.map(function (track) {
            return {
                name: escape(track.name)
            };
        });

        var payload = {
            url: stream.url,
            title: escape(title),
            card: movie,

            season: null,
            episode: null,

            timeline: L.Timeline.view(hash),

            subtitles: entry.subtitles.map(function (sub) {
                return {
                    url: sub.url,
                    label: escape(sub.label)
                };
            }),

            translate: {
                tracks: tracks
            },

            lift: {
                version: VERSION,
                format: format,
                audio_names: entry.tracks.map(function (track) {
                    return track.name;
                }),
                resolution: stream.info || null
            }
        };

        return payload;
    }

    function recordSelectedEntry(s, entry) {
        if (!s.log) return;

        s.log.selected_entry = {
            key: entry.key,
            title: entry.title,
            season: entry.season,
            episode: entry.episode,

            // Значення після обробки плагіном.
            tracks: entry.tracks.map(function (track) {
                return {
                    id: track.id,
                    name: track.name
                };
            }),

            audio_names: entry.tracks.map(function (track) {
                return track.name;
            }),

            streams: {
                hls: safeURL(entry.streams.hls),
                dash_vp9: safeURL(entry.streams.dash_vp9),
                dash_av1: safeURL(entry.streams.dash_av1)
            }
        };

        lastDiagnostic = s.log;
    }

    function recordPayload(s, payload, stream) {
        if (!s.log) return;

        s.log.selected_stream = {
            format: stream.format,
            url: safeURL(stream.url),
            resolution: stream.info || null
        };

        s.log.player_payload = {
            url: safeURL(payload.url),
            title: payload.title,

            translate: {
                tracks: payload.translate &&
                    payload.translate.tracks
                    ? payload.translate.tracks
                    : []
            },

            lift: payload.lift || null,

            subtitles: (payload.subtitles || []).map(function (sub) {
                return {
                    label: sub.label,
                    url: safeURL(sub.url)
                };
            })
        };

        lastDiagnostic = s.log;
    }

    function notify(message) {
        if (L && L.Noty) {
            L.Noty.show(escape(message));
        }
    }

    function cleanup(s) {
        var index = activeSessions.indexOf(s);

        if (index >= 0) {
            activeSessions.splice(index, 1);
        }

        s.abort();
    }

    function cancelAll() {
        activeSessions.slice().forEach(cleanup);
    }

    function copyText(text) {
        if (
            root.navigator &&
            root.navigator.clipboard &&
            root.navigator.clipboard.writeText
        ) {
            return root.navigator.clipboard.writeText(text);
        }

        return new Promise(function (resolve, reject) {
            try {
                var textarea = root.document.createElement('textarea');

                textarea.value = text;
                textarea.setAttribute('readonly', '');
                textarea.style.position = 'fixed';
                textarea.style.left = '-9999px';
                textarea.style.top = '0';

                root.document.body.appendChild(textarea);
                textarea.select();
                textarea.setSelectionRange(0, textarea.value.length);

                var success = root.document.execCommand('copy');

                root.document.body.removeChild(textarea);

                if (success) resolve();
                else reject(new Error('Не вдалося скопіювати лог'));
            } catch (e) {
                reject(e);
            }
        });
    }

    function copyDiagnostic() {
        if (!lastDiagnostic) {
            notify('Спочатку запусти Lift, щоб створити лог');
            return;
        }

        var log = JSON.parse(JSON.stringify(lastDiagnostic));

        log.copied_at = new Date().toISOString();

        var text;

        try {
            text = JSON.stringify(log, null, 2);
        } catch (e) {
            notify('Помилка формування діагностики');
            return;
        }

        copyText(text)
            .then(function () {
                notify('Лог Lift скопійовано');
            })
            .catch(function () {
                notify('Не вдалося скопіювати. Спробуй ще раз');
            });
    }

    function play(movie, button) {
        var title = String(
            movie.title ||
            movie.name ||
            movie.original_title ||
            movie.original_name ||
            ''
        ).trim();

        if (!title) {
            notify('У фільму відсутня назва');
            return;
        }

        if (!L || !L.Player) {
            notify('Плеєр Lampa недоступний');
            return;
        }

        cancelAll();

        var s = session();

        s.log = createDiagnostic(movie);
        lastDiagnostic = s.log;

        activeSessions.push(s);

        if (button) {
            button.addClass('disabled');
            button.find('span').text('Завантаження...');
        }

        function restoreButton() {
            if (!button) return;

            button.removeClass('disabled');
            button.find('span').text('Дивитися');
        }

        function fail(error) {
            diagnosticError(s, 'playback', error);

            lastDiagnostic = s.log;

            cleanup(s);
            restoreButton();

            notify(
                error && error.message
                    ? error.message
                    : 'Не вдалося запустити Lift'
            );
        }

        function search(query) {
            return api(
                s,
                '/search?q=' + encodeURIComponent(query),
                searchItems
            );
        }

        search(title)
            .then(function (items) {
                if (s.closed) return null;

                var exact = matchMovie(items, movie);

                if (exact) {
                    s.log.matched_item = {
                        id: exact.id,
                        name: exact.name,
                        origin_name: exact.origin_name || null,
                        year: exact.year,
                        type: exact.type
                    };

                    lastDiagnostic = s.log;
                    return exact;
                }

                var original = movie.original_title ||
                    movie.original_name;

                if (
                    original &&
                    normalizeTitle(original) !== normalizeTitle(title)
                ) {
                    return search(original).then(function (extra) {
                        if (s.closed) return null;

                        var matched = matchMovie(extra, movie);

                        if (matched) {
                            s.log.matched_item = {
                                id: matched.id,
                                name: matched.name,
                                origin_name: matched.origin_name || null,
                                year: matched.year,
                                type: matched.type
                            };

                            lastDiagnostic = s.log;
                        }

                        return matched;
                    });
                }

                return null;
            })
            .then(function (matched) {
                if (s.closed) return;

                if (!matched) {
                    throw new Error(
                        'Фільм не знайдено в Lift або знайдено кілька збігів'
                    );
                }

                return api(
                    s,
                    '/playlist?id=' + encodeURIComponent(matched.id),
                    entries
                );
            })
            .then(function (list) {
                if (s.closed || !list) return;

                var entry = list.filter(function (item) {
                    return item.season == null;
                })[0];

                if (!entry) {
                    throw new Error(
                        'У плейлисті Lift немає повнометражного відео'
                    );
                }

                recordSelectedEntry(s, entry);

                return selectStream(s, entry).then(function (stream) {
                    if (s.closed) return;

                    var payload = buildPayload(
                        entry,
                        stream.format,
                        movie,
                        stream
                    );

                    recordPayload(s, payload, stream);

                    cleanup(s);
                    restoreButton();

                    lastDiagnostic = s.log;

                    if (movie.id && L.Favorite) {
                        L.Favorite.add('history', movie, 100);
                    }

                    L.Player.play(payload);
                });
            })
            .catch(function (error) {
                if (!s.closed) fail(error);
            });
    }

    function createButton(movie) {
        var button = root.$(
            '<div class="full-start__button selector ' +
            buttonClass + '">' +
                '<svg viewBox="0 0 24 24" fill="none" ' +
                'aria-hidden="true">' +
                    '<rect x="2" y="4" width="20" height="16" ' +
                    'rx="3" stroke="currentColor" stroke-width="1.8"/>' +
                    '<path d="M10 8.5L16 12L10 15.5V8.5Z" ' +
                    'fill="currentColor"/>' +
                '</svg>' +
                '<span>Дивитися</span>' +
            '</div>'
        );

        button.on('hover:enter', function () {
            if (button.hasClass('disabled')) return;

            play(movie, button);
        });

        button.on('click', function () {
            if (button.hasClass('disabled')) return;

            play(movie, button);
        });

        return button;
    }

    function createDiagnosticButton() {
        var button = root.$(
            '<div class="full-start__button selector ' +
            logButtonClass + '">' +
                '<svg viewBox="0 0 24 24" fill="none" ' +
                'aria-hidden="true">' +
                    '<rect x="5" y="3" width="14" height="18" ' +
                    'rx="2" stroke="currentColor" stroke-width="1.8"/>' +
                    '<path d="M8 8H16M8 12H16M8 16H13" ' +
                    'stroke="currentColor" stroke-width="1.8" ' +
                    'stroke-linecap="round"/>' +
                '</svg>' +
                '<span>Скопіювати лог Lift</span>' +
            '</div>'
        );

        button.on('hover:enter', function () {
            copyDiagnostic();
        });

        button.on('click', function () {
            copyDiagnostic();
        });

        return button;
    }

    function install() {
        if (installed) return;

        installed = true;

        L.Listener.follow('full', function (event) {
            if (
                event.type !== 'complite' ||
                !event.data ||
                !event.data.movie
            ) {
                return;
            }

            var render = event.object.activity.render();

            if (
                render.find('.' + buttonClass).length ||
                render.find('.' + logButtonClass).length
            ) {
                return;
            }

            var button = createButton(event.data.movie);
            var diagnosticButton = createDiagnosticButton();

            var sources = render.find(
                '.buttons--container'
            ).first();

            if (sources.length) {
                sources.append(button);
                sources.append(diagnosticButton);
            } else {
                var torrent = render.find('.view--torrent').first();

                if (torrent.length) {
                    torrent.after(button);
                    button.after(diagnosticButton);
                } else {
                    var container = render.find(
                        '.full-start__buttons'
                    );

                    container.append(button);
                    container.append(diagnosticButton);
                }
            }
        });

        L.Listener.follow('activity', function (event) {
            if (event.type === 'destroy') {
                cancelAll();
            }
        });

        root.LampaLiftAutoPlay = {
            version: VERSION,

            play: play,

            cancel: cancelAll,

            copyLog: copyDiagnostic,

            getLog: function () {
                return lastDiagnostic
                    ? JSON.parse(JSON.stringify(lastDiagnostic))
                    : null;
            },

            status: function () {
                return {
                    version: VERSION,
                    active: activeSessions.length > 0,
                    preferred_server: preferred
                };
            }
        };
    }

    function boot() {
        L = root.Lampa;

        if (!L || !L.Listener || !root.$) {
            if (++tries < 300) {
                setTimeout(boot, 100);
            } else {
                root.lampa_lift_autoplay_ready = false;
            }

            return;
        }

        if (root.appready) {
            install();
        } else {
            L.Listener.follow('app', function (event) {
                if (
                    event.type === 'ready' ||
                    event.type === 'start'
                ) {
                    install();
                }
            });
        }
    }

    boot();

})(typeof window !== 'undefined' ? window : globalThis);
