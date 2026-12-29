
/*
 * Lift AutoPlay v1.3.1
 * Automatic playback from Lift in Lampa
 *
 * Fixed in v1.3.1:
 * - Recognizes malformed DASH language codes r10-r99.
 * - Maps DASH tracks to Lift audio.names by numeric suffix.
 * - Uses HLS metadata as a positional fallback when DASH labels are incomplete.
 * - Never uses DASH Representation ID as audio_index.
 * - Preserves actual manifest audio position for external players.
 * - Keeps hidden/service tracks filtered.
 *
 * Preserved:
 * - Automatic movie search
 * - Exact title/year matching
 * - Automatic playlist retrieval
 * - HLS / DASH VP9 / DASH AV1
 * - Manifest resolution detection
 * - DASH audio metadata inspection
 * - HLS audio group inspection
 * - Audio names from Lift API
 * - audio.order support
 * - audio.visible support
 * - Hidden/service track filtering
 * - Lampa translate.tracks language mapping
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

    var VERSION = '1.3.1';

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
            audio_menu: null,
            selected_audio: null,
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

                audio: {
                    names: Array.isArray(audio.names)
                        ? audio.names.slice()
                        : [],
                    order: Array.isArray(audio.order)
                        ? audio.order.slice()
                        : null,
                    visible: Array.isArray(audio.visible)
                        ? audio.visible.slice()
                        : null,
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

        s.log.requests.push({
            time: new Date().toISOString(),
            server: safeURL(server),
            path: path,
            status: 'success'
        });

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

    function processAudio(audio) {
        audio = audio || {};

        var names = Array.isArray(audio.names)
            ? audio.names
            : [];

        var order = Array.isArray(audio.order)
            ? audio.order
            : null;

        var visible = Array.isArray(audio.visible)
            ? audio.visible
            : null;

        var indexes = [];

        if (order && order.length) {
            order.forEach(function (index) {
                index = Number(index);

                if (
                    isFinite(index) &&
                    Math.floor(index) === index &&
                    index >= 0 &&
                    index < names.length &&
                    indexes.indexOf(index) < 0
                ) {
                    indexes.push(index);
                }
            });

            for (var i = 0; i < names.length; i++) {
                if (indexes.indexOf(i) < 0) {
                    indexes.push(i);
                }
            }
        } else {
            for (var j = 0; j < names.length; j++) {
                indexes.push(j);
            }
        }

        var tracks = [];
        var hidden = [];

        indexes.forEach(function (index, position) {
            var rawName = String(names[index] || '').trim();

            var isVisible = !visible ||
                visible[index] !== false;

            var isServiceName =
                /^visible$/i.test(rawName);

            var item = {
                id: index,
                order: position,
                name: rawName,
                visible: isVisible,
                service: isServiceName
            };

            if (!rawName || !isVisible || isServiceName) {
                hidden.push(item);
                return;
            }

            tracks.push(item);
        });

        return {
            tracks: tracks,
            hidden: hidden,
            original_names: names.slice(),
            original_order: order ? order.slice() : null,
            original_visible: visible ? visible.slice() : null
        };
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
            var processedAudio = processAudio(audio);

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
                tracks: processedAudio.tracks,
                hidden_tracks: processedAudio.hidden,

                audio_source: {
                    names: processedAudio.original_names,
                    order: processedAudio.original_order,
                    visible: processedAudio.original_visible
                },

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

    /*
     * HLS
     */

    function parseHLSAttributes(line) {
        var attrs = {};
        var re = /([A-Z0-9-]+)=(?:"((?:[^"\\]|\\.)*)"|([^,]*))/g;
        var match;

        while ((match = re.exec(line || ''))) {
            attrs[match[1]] =
                match[2] == null
                    ? String(match[3] || '').trim()
                    : match[2].replace(/\\"/g, '"');
        }

        return attrs;
    }

    function inspectHLS(text) {
        var lines = String(text || '').split(/\r?\n/);

        var audioGroups = [];
        var variants = [];
        var mediaPlaylist = false;

        lines.forEach(function (line) {
            line = line.trim();

            if (line.indexOf('#EXT-X-MEDIA:') === 0) {
                var media = parseHLSAttributes(
                    line.substring('#EXT-X-MEDIA:'.length)
                );

                if (media.TYPE === 'AUDIO') {
                    audioGroups.push({
                        group_id: media['GROUP-ID'] || null,
                        name: media.NAME || null,
                        language: media.LANGUAGE || null,
                        default: media.DEFAULT || null,
                        autoselect: media.AUTOSELECT || null,
                        channels: media.CHANNELS || null,
                        uri: safeURL(media.URI || '')
                    });
                }
            }

            if (line.indexOf('#EXT-X-STREAM-INF:') === 0) {
                var attrs = parseHLSAttributes(
                    line.substring('#EXT-X-STREAM-INF:'.length)
                );

                var size = /^(\d+)x(\d+)$/i.exec(
                    attrs.RESOLUTION || ''
                );

                variants.push({
                    width: size ? Number(size[1]) : 0,
                    height: size ? Number(size[2]) : 0,
                    bitrate: Number(attrs.BANDWIDTH || 0),
                    codecs: attrs.CODECS || null,
                    audio_group: attrs.AUDIO || null
                });
            }

            if (
                line.indexOf('#EXTINF:') === 0 ||
                line.indexOf('#EXT-X-TARGETDURATION:') === 0
            ) {
                mediaPlaylist = true;
            }
        });

        variants.sort(function (a, b) {
            return b.width * b.height - a.width * a.height ||
                b.bitrate - a.bitrate;
        });

        return {
            audio_tracks: audioGroups,
            variants: variants,
            media_playlist: mediaPlaylist,
            master_playlist: variants.length > 0
        };
    }

    /*
     * DASH
     */

    function inspectDASH(text) {
        var result = {
            audio_tracks: [],
            video_tracks: [],
            period_count: 0
        };

        if (!root.DOMParser) {
            result.parser_available = false;
            return result;
        }

        var doc;

        try {
            doc = new root.DOMParser().parseFromString(
                text,
                'application/xml'
            );
        } catch (e) {
            result.error = 'Помилка XML parser';
            return result;
        }

        if (
            !doc ||
            doc.getElementsByTagName('parsererror').length
        ) {
            result.error = 'Некоректний DASH XML';
            return result;
        }

        function localName(node) {
            return String(
                node.localName ||
                node.nodeName ||
                ''
            ).split(':').pop();
        }

        function children(node, name) {
            var found = [];

            for (var i = 0; i < node.childNodes.length; i++) {
                var child = node.childNodes[i];

                if (
                    child.nodeType === 1 &&
                    localName(child) === name
                ) {
                    found.push(child);
                }
            }

            return found;
        }

        function firstChild(node, name) {
            var list = children(node, name);
            return list.length ? list[0] : null;
        }

        function attr(node, name) {
            return node && node.getAttribute
                ? node.getAttribute(name)
                : null;
        }

        function labelText(node) {
            if (!node) return null;

            var value = node.textContent || '';

            return value.trim() || null;
        }

        var periods = doc.getElementsByTagNameNS('*', 'Period');

        result.period_count = periods.length;

        for (var p = 0; p < periods.length; p++) {
            var adaptations = children(periods[p], 'AdaptationSet');

            for (var a = 0; a < adaptations.length; a++) {
                var adaptation = adaptations[a];

                var mime = attr(adaptation, 'mimeType') || '';
                var contentType = attr(adaptation, 'contentType') || '';
                var lang = attr(adaptation, 'lang') || null;
                var adaptationCodecs = attr(adaptation, 'codecs') || null;

                var labelNode = firstChild(adaptation, 'Label');
                var label = labelText(labelNode);

                var roleNode = firstChild(adaptation, 'Role');
                var role = roleNode
                    ? attr(roleNode, 'value')
                    : null;

                var channelNode = firstChild(
                    adaptation,
                    'AudioChannelConfiguration'
                );

                var channels = channelNode
                    ? {
                        scheme: attr(channelNode, 'schemeIdUri'),
                        value: attr(channelNode, 'value')
                    }
                    : null;

                var reps = children(adaptation, 'Representation');

                var isAudio =
                    contentType === 'audio' ||
                    mime.indexOf('audio/') === 0;

                var isVideo =
                    contentType === 'video' ||
                    mime.indexOf('video/') === 0;

                if (!isAudio && !isVideo) {
                    continue;
                }

                if (!reps.length) {
                    reps = [adaptation];
                }

                reps.forEach(function (rep) {
                    var repLabelNode = firstChild(rep, 'Label');

                    var item = {
                        id: attr(rep, 'id') || attr(adaptation, 'id'),
                        language: attr(rep, 'lang') || lang,
                        label: labelText(repLabelNode) || label,
                        mime_type: attr(rep, 'mimeType') || mime || null,
                        codecs: attr(rep, 'codecs') ||
                            adaptationCodecs,
                        bandwidth: Number(
                            attr(rep, 'bandwidth') ||
                            attr(adaptation, 'bandwidth') ||
                            0
                        ),
                        role: role,
                        channels: channels
                    };

                    if (isAudio) {
                        result.audio_tracks.push(item);
                    }

                    if (isVideo) {
                        item.width = Number(
                            attr(rep, 'width') ||
                            attr(adaptation, 'width') ||
                            0
                        );

                        item.height = Number(
                            attr(rep, 'height') ||
                            attr(adaptation, 'height') ||
                            0
                        );

                        result.video_tracks.push(item);
                    }
                });
            }
        }

        return result;
    }

    function manifestMetadata(text, format) {
        var variants = [];
        var audioTracks = [];
        var audioGroups = [];
        var dash = null;
        var hls = null;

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
            hls = inspectHLS(text);

            variants = hls.variants.slice();

            audioGroups = hls.audio_tracks.slice();

            audioTracks = audioGroups.map(function (track) {
                return {
                    language: track.language,
                    label: track.name,
                    group_id: track.group_id,
                    channels: track.channels,
                    default: track.default,
                    autoselect: track.autoselect
                };
            });
        } else {
            dash = inspectDASH(text);

            if (dash && Array.isArray(dash.video_tracks)) {
                dash.video_tracks.forEach(function (track) {
                    add(
                        track.width,
                        track.height,
                        track.bandwidth
                    );
                });
            }

            audioTracks = dash && Array.isArray(dash.audio_tracks)
                ? dash.audio_tracks
                : [];
        }

        variants.sort(function (a, b) {
            return b.width * b.height - a.width * a.height ||
                b.bitrate - a.bitrate;
        });

        return {
            width: variants.length ? variants[0].width : 0,
            height: variants.length ? variants[0].height : 0,
            bitrate: variants.length ? variants[0].bitrate : 0,
            variants: variants,
            audio_tracks: audioTracks,
            audio_groups: audioGroups,
            dash: dash,
            hls: hls
        };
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
                        resolution: {
                            width: info.width,
                            height: info.height,
                            bitrate: info.bitrate
                        },
                        audio_tracks: info.audio_tracks,
                        audio_groups: info.audio_groups,
                        dash: info.dash,
                        hls: info.hls,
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
                throw new Error('Запуск отменено');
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

    /*
     * v1.3.1: ВИПРАВЛЕНЕ РОЗПІЗНАВАННЯ ІНДЕКСІВ DASH.
     *
     * Приклади:
     * ru0  -> 0
     * ru9  -> 9
     * r10  -> 10
     * r20  -> 20
     * r23  -> 23
     *
     * Representation id не використовується як індекс.
     */

    function sourceAudioIndex(track) {
        if (!track) return -1;

        var candidates = [
            track.language,
            track.label,
            track.group_id,
            track.name
        ];

        for (var i = 0; i < candidates.length; i++) {
            var value = String(candidates[i] || '').trim();

            var match = value.match(
                /(?:rus|ukr|eng|ru|uk|en)[_-]?(\d+)/i
            );

            if (match) {
                return Number(match[1]);
            }

            /*
             * Спеціальний випадок Lift DASH:
             * сервер обрізає ru10 до r10,
             * ru20 до r20 тощо.
             */
            match = value.match(/^r[_-]?(\d+)$/i);

            if (match) {
                return Number(match[1]);
            }
        }

        return -1;
    }

    function channelDescription(track) {
        var value = '';

        if (track && track.channels) {
            if (typeof track.channels === 'object') {
                value = String(
                    track.channels.value || ''
                );
            } else {
                value = String(track.channels);
            }
        }

        value = value.toLowerCase();

        if (
            /5\.1|6(?:\/|$)|6ch|6 channels|a00000/i.test(value)
        ) {
            return '5.1';
        }

        if (/7\.1|8(?:\/|$)|8ch/i.test(value)) {
            return '7.1';
        }

        if (/2(?:\/|$)|2ch|stereo/i.test(value)) {
            return 'Stereo';
        }

        return '';
    }

    function isCommentary(track) {
        var value = [
            track && track.label,
            track && track.role,
            track && track.language
        ].join(' ').toLowerCase();

        return /commentary|comment|комментар|описание аудио|audio description/.test(
            value
        );
    }

    /*
     * Допоміжна перевірка HLS:
     * використовуємо HLS лише як позиційний резерв,
     * якщо кількість доріжок DASH та HLS збігається.
     */
    function hlsFallbackIndex(stream, position, dashCount) {
        if (!stream || !stream.info || !stream.info._hls_audio_tracks) {
            return -1;
        }

        var hlsTracks = stream.info._hls_audio_tracks;

        if (
            !Array.isArray(hlsTracks) ||
            hlsTracks.length !== dashCount ||
            position < 0 ||
            position >= hlsTracks.length
        ) {
            return -1;
        }

        var hls = hlsTracks[position] || {};

        var candidates = [
            hls.language,
            hls.label,
            hls.group_id,
            hls.name
        ];

        for (var i = 0; i < candidates.length; i++) {
            var value = String(candidates[i] || '').trim();

            var match = value.match(
                /(?:rus|ukr|eng|ru|uk|en)[_-]?(\d+)/i
            );

            if (match) return Number(match[1]);
        }

        return -1;
    }

    function buildAudioChoices(entry, stream) {
        var manifestTracks = stream.info &&
            Array.isArray(stream.info.audio_tracks)
            ? stream.info.audio_tracks
            : [];

        var choices = [];
        var unmapped = [];

        manifestTracks.forEach(function (manifestTrack, position) {
            var liftIndex = sourceAudioIndex(manifestTrack);
            var mappingMethod = 'language_suffix';

            /*
             * HLS fallback не застосовується автоматично,
             * якщо DASH має власний валідний індекс.
             */
            if (liftIndex < 0) {
                liftIndex = hlsFallbackIndex(
                    stream,
                    position,
                    manifestTracks.length
                );

                if (liftIndex >= 0) {
                    mappingMethod = 'hls_position';
                }
            }

            if (liftIndex < 0) {
                unmapped.push({
                    audio_index: position,
                    representation_id: manifestTrack.id || null,
                    language: manifestTrack.language || null,
                    label: manifestTrack.label || null,
                    manifest_track: manifestTrack
                });

                return;
            }

            var liftTrack = entry.tracks.filter(function (item) {
                return item.id === liftIndex;
            })[0];

            if (!liftTrack) {
                unmapped.push({
                    audio_index: position,
                    lift_index: liftIndex,
                    reason: 'lift_track_hidden_or_missing',
                    manifest_track: manifestTrack
                });

                return;
            }

            var channel = channelDescription(manifestTrack);

            var title = liftTrack.name;

            if (channel) {
                title += ' · ' + channel;
            }

            if (
                manifestTrack.label &&
                String(manifestTrack.label).trim() &&
                String(manifestTrack.label).toLowerCase() !==
                    String(manifestTrack.language || '').toLowerCase()
            ) {
                title += ' (' + manifestTrack.label + ')';
            }

            choices.push({
                title: title,

                subtitle: channel
                    ? 'Доріжка ' + (position + 1) + ' · ' + channel
                    : 'Доріжка ' + (position + 1),

                /*
                 * Це позиція у списку аудіодоріжок маніфесту.
                 * Не DASH Representation id.
                 */
                audio_index: position,

                lift_index: liftIndex,
                audio_label: manifestTrack.label || '',
                lift_name: liftTrack.name,
                channels: channel,
                mapping_method: mappingMethod,
                manifest_track: manifestTrack,
                commentary: isCommentary(manifestTrack)
            });
        });

        /*
         * Порядок у меню — audio.order Lift.
         * audio_index при цьому залишається незмінним.
         */
        choices.sort(function (a, b) {
            var left = entry.tracks.filter(function (item) {
                return item.id === a.lift_index;
            })[0];

            var right = entry.tracks.filter(function (item) {
                return item.id === b.lift_index;
            })[0];

            return (left ? left.order : 999) -
                (right ? right.order : 999) ||
                a.audio_index - b.audio_index;
        });

        return {
            choices: choices,
            unmapped: unmapped,
            manifest_count: manifestTracks.length
        };
    }

    /*
     * Формування payload.
     */

    function buildPayload(entry, format, movie, stream, selectedAudio) {
        var title = entry.title;

        var hash = L.Utils.hash([
            'lift',
            movie.source || 'tmdb',
            movie.id || entry.key
        ].join(':'));

        var tracks = entry.tracks.map(function (track) {
            return {
                language: escape(track.name)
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

                audio_indexes: entry.tracks.map(function (track) {
                    return track.id;
                }),

                audio_order: entry.audio_source.order,
                audio_visible: entry.audio_source.visible,

                hidden_audio_tracks: entry.hidden_tracks.map(function (track) {
                    return {
                        id: track.id,
                        name: track.name,
                        visible: track.visible,
                        service: track.service
                    };
                }),

                resolution: stream.info
                    ? {
                        width: stream.info.width,
                        height: stream.info.height,
                        bitrate: stream.info.bitrate
                    }
                    : null,

                manifest_audio_tracks: stream.info
                    ? stream.info.audio_tracks
                    : [],

                selected_audio: selectedAudio
                    ? {
                        audio_index: selectedAudio.audio_index,
                        lift_index: selectedAudio.lift_index,
                        lift_name: selectedAudio.lift_name,
                        manifest_label: selectedAudio.audio_label,
                        channels: selectedAudio.channels,
                        mapping_method: selectedAudio.mapping_method
                    }
                    : null
            }
        };

        if (selectedAudio) {
            payload.audio_index = selectedAudio.audio_index;

            /*
             * Не передаємо Lift studio name як audio_label:
             * це не обов'язково реальний label маніфесту.
             */
            if (
                selectedAudio.audio_label &&
                selectedAudio.audio_label === selectedAudio.lift_name
            ) {
                payload.audio_label = selectedAudio.audio_label;
            }

            payload.lift.audio_index = selectedAudio.audio_index;
            payload.lift.audio_label = selectedAudio.lift_name;
        }

        return payload;
    }

    function recordSelectedEntry(s, entry) {
        if (!s.log) return;

        s.log.selected_entry = {
            key: entry.key,
            title: entry.title,
            season: entry.season,
            episode: entry.episode,

            tracks: entry.tracks.map(function (track) {
                return {
                    id: track.id,
                    order: track.order,
                    name: track.name
                };
            }),

            hidden_tracks: entry.hidden_tracks.map(function (track) {
                return {
                    id: track.id,
                    name: track.name,
                    visible: track.visible,
                    service: track.service
                };
            }),

            audio_source: {
                names: entry.audio_source.names,
                order: entry.audio_source.order,
                visible: entry.audio_source.visible
            },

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
            resolution: stream.info
                ? {
                    width: stream.info.width,
                    height: stream.info.height,
                    bitrate: stream.info.bitrate
                }
                : null,

            manifest_audio_tracks: stream.info
                ? stream.info.audio_tracks
                : []
        };

        s.log.player_payload = {
            url: safeURL(payload.url),
            title: payload.title,

            audio_index: payload.audio_index == null
                ? null
                : payload.audio_index,

            audio_label: payload.audio_label || null,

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
                else reject(new Error('Не удалось скопировать лог'));
            } catch (e) {
                reject(e);
            }
        });
    }

    function copyDiagnostic() {
        if (!lastDiagnostic) {
            notify('Сначала запусти Lift, чтобы создать лог');
            return;
        }

        var log = JSON.parse(JSON.stringify(lastDiagnostic));

        log.copied_at = new Date().toISOString();

        var text;

        try {
            text = JSON.stringify(log, null, 2);
        } catch (e) {
            notify('Ошибка формирования диагностики');
            return;
        }

        copyText(text)
            .then(function () {
                notify('Лог Lift скопирован');
            })
            .catch(function () {
                notify('Не удалось скопировать. Попробуй ещё раз');
            });
    }

    /*
     * Меню вибору озвучення.
     */

    function openAudioMenu(s, entry, stream, movie, button) {
        if (s.closed) return;

        var mapped = buildAudioChoices(entry, stream);
        var choices = mapped.choices;

        if (s.log) {
            s.log.audio_menu = {
                format: stream.format,
                manifest_audio_count: mapped.manifest_count,
                mapped_count: choices.length,
                unmapped: mapped.unmapped,

                choices: choices.map(function (item) {
                    return {
                        title: item.title,
                        audio_index: item.audio_index,
                        lift_index: item.lift_index,
                        lift_name: item.lift_name,
                        manifest_label: item.audio_label,
                        channels: item.channels,
                        mapping_method: item.mapping_method
                    };
                })
            };

            lastDiagnostic = s.log;
        }

        function start(selectedAudio) {
            if (s.closed) return;

            if (L.Select && L.Select.close) {
                try {
                    L.Select.close();
                } catch (e) {}
            }

            var payload = buildPayload(
                entry,
                stream.format,
                movie,
                stream,
                selectedAudio
            );

            if (s.log) {
                s.log.selected_audio = selectedAudio
                    ? {
                        title: selectedAudio.title,
                        audio_index: selectedAudio.audio_index,
                        lift_index: selectedAudio.lift_index,
                        lift_name: selectedAudio.lift_name,
                        manifest_label: selectedAudio.audio_label,
                        channels: selectedAudio.channels,
                        mapping_method: selectedAudio.mapping_method
                    }
                    : {
                        automatic: true
                    };
            }

            recordPayload(s, payload, stream);

            cleanup(s);

            if (button) {
                button.removeClass('disabled');
                button.find('span').text('Дивитися');
            }

            lastDiagnostic = s.log;

            if (movie.id && L.Favorite) {
                L.Favorite.add('history', movie, 100);
            }

            L.Player.play(payload);
        }

        if (!L.Select || !L.Select.show) {
            diagnosticError(
                s,
                'audio_menu',
                new Error('Lampa.Select недоступен')
            );

            notify('Меню озвучення недоступне. Запускаю автоматичний вибір');
            start(null);
            return;
        }

        var items = [];

        if (choices.length) {
            choices.forEach(function (choice) {
                items.push({
                    title: choice.title,
                    subtitle: choice.subtitle,
                    liftAudio: choice
                });
            });
        } else {
            items.push({
                title: 'Автоматично — вибір плеєра',
                subtitle: 'Не вдалося точно зіставити доріжки',
                liftAudio: null
            });

            entry.tracks.forEach(function (track) {
                items.push({
                    title: track.name,
                    subtitle: 'Назва Lift є, але індекс у потоці не визначено',
                    disabled: true
                });
            });
        }

        items.push({
            title: 'Автоматично — вибір плеєра',
            subtitle: 'Не передавати конкретну аудіодоріжку',
            liftAudio: null
        });

        L.Select.show({
            title: 'Вибір озвучення',

            items: items,

            onSelect: function (item) {
                if (s.closed) return;

                start(item && item.liftAudio
                    ? item.liftAudio
                    : null
                );
            },

            onBack: function () {
                if (s.closed) return;

                cleanup(s);

                if (button) {
                    button.removeClass('disabled');
                    button.find('span').text('Дивитися');
                }

                if (L.Controller && L.Controller.toggle) {
                    L.Controller.toggle('content');
                }
            }
        });
    }

    /*
     * Основний запуск.
     */

    function play(movie, button) {
        var title = String(
            movie.title ||
            movie.name ||
            movie.original_title ||
            movie.original_name ||
            ''
        ).trim();

        if (!title) {
            notify('У фильма отсутствует название');
            return;
        }

        if (!L || !L.Player) {
            notify('Плеер Lampa недоступен');
            return;
        }

        cancelAll();

        var s = session();

        s.log = createDiagnostic(movie);
        lastDiagnostic = s.log;

        activeSessions.push(s);

        if (button) {
            button.addClass('disabled');
            button.find('span').text('Загрузка...');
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
                    : 'Не удалось запустить Lift'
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
                        'Фильм не найден в Lift или найдено несколько совпадений'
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
                        'В плейлисте Lift нет полнометражного видео'
                    );
                }

                recordSelectedEntry(s, entry);

                return selectStream(s, entry).then(function (stream) {
                    if (s.closed) return;

                    /*
                     * Спочатку обираємо якість,
                     * потім показуємо меню аудіодоріжок.
                     */
                    openAudioMenu(
                        s,
                        entry,
                        stream,
                        movie,
                        button
                    );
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
