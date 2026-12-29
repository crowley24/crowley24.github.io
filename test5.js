/*
 * Lift Premium v0.3.1
 * Premium Dark / Gold interface + Cinematic Loader
 * Based on Lift Premium v0.3.0
 *
 * Visual update:
 * - Premium graphite and gold design
 * - Refined stream rows
 * - Better quality and codec presentation
 * - Ukrainian audio highlighting
 * - Improved focus states for Android TV
 *
 * New in v0.3.1:
 * - Custom LIFT cinematic loader
 * - Animated gold ring and play symbol
 * - Animated indeterminate progress bar
 * - Dynamic loading status
 * - Standard Lampa loader replaced locally
 * - TV and mobile support
 *
 * Playback and API logic preserved.
 */
(function (root) {
    'use strict';

    var DISCOVERY = 'https://borov.sourcecraft.site/domains/domains.txt';
    var FALLBACK = 'twemd.ws\nfaphz.com\nlateremb.ws\nembandr.ws\nniteface.ws\ntfil.net';
    var DASH_PRIORITY = ['dash_av1', 'dash_vp9'];
    var UK_FLAG = '\uD83C\uDDFA\uD83C\uDDE6';

    var PREMIUM_CSS = [
        '.lift-premium { --lift-gold:#d6b36a; --lift-gold-soft:rgba(214,179,106,.16); position:relative; }',

        '.lift-premium .explorer__files-head { border-bottom:1px solid rgba(214,179,106,.2); }',

        '.lift-premium .lift-brand { display:flex; align-items:center; gap:13px; padding:15px 18px 13px; margin-bottom:7px; border-bottom:1px solid rgba(214,179,106,.16); }',
        '.lift-premium .lift-brand__logo { width:43px; height:43px; flex-shrink:0; display:flex; align-items:center; justify-content:center; border:1px solid rgba(214,179,106,.55); border-radius:12px; color:#e3c17c; font-size:19px; font-weight:900; letter-spacing:-1.5px; background:linear-gradient(145deg,rgba(214,179,106,.19),rgba(214,179,106,.035)); box-shadow:0 3px 15px rgba(0,0,0,.22); }',
        '.lift-premium .lift-brand__text { min-width:0; }',
        '.lift-premium .lift-brand__title { color:#f1e5ce; font-size:19px; font-weight:800; letter-spacing:3px; line-height:1.2; }',
        '.lift-premium .lift-brand__subtitle { margin-top:4px; color:#a99b82; font-size:9px; font-weight:600; letter-spacing:2px; }',
        '.lift-premium .lift-brand__version { margin-left:auto; align-self:center; color:#bca36f; border:1px solid rgba(214,179,106,.25); border-radius:20px; padding:4px 8px; font-size:9px; letter-spacing:.5px; }',

        '.lift-premium .online { margin:5px 9px; border:1px solid rgba(255,255,255,.055); border-radius:10px; background:rgba(255,255,255,.025); transition:background .15s,border-color .15s; overflow:hidden; }',
        '.lift-premium .online__body { padding:12px 14px; }',
        '.lift-premium .online__title { color:#e8e5df; font-weight:600; font-size:15px; line-height:1.35; }',
        '.lift-premium .online__quality { color:#aaa39a; font-size:11px; line-height:1.5; margin-top:5px; }',
        '.lift-premium .online.focus, .lift-premium .online:focus, .lift-premium .online.traverse { border-color:rgba(214,179,106,.8); background:linear-gradient(100deg,rgba(214,179,106,.17),rgba(214,179,106,.045)); box-shadow:inset 3px 0 0 #d6b36a,0 3px 13px rgba(0,0,0,.16); }',
        '.lift-premium .online.focus .online__title, .lift-premium .online.traverse .online__title { color:#f4d99e; }',
        '.lift-premium .online.focus .online__quality, .lift-premium .online.traverse .online__quality { color:#d2c3a4; }',
        '.lift-premium .online__title:before { color:#d6b36a; }',
        '.lift-premium .filter { border-color:rgba(214,179,106,.16); }',
        '.lift-premium .filter--sort, .lift-premium .filter--filter, .lift-premium .filter--search { border-radius:8px; }',
        '.lift-premium .filter--sort.focus, .lift-premium .filter--filter.focus, .lift-premium .filter--search.focus { border-color:#d6b36a; }',
        '.lift-premium .lift-premium__empty { color:#c3b69e; }',
        '.lift-premium .online__title, .lift-premium .online__quality { overflow-wrap:anywhere; }',
        '.lift-premium .online__quality { letter-spacing:.1px; }',
        '.lift-premium .online.focus { transform:translateX(2px); }',

        /* CINEMATIC LOADER */

        '.lift-premium .lift-loader { position:absolute; inset:0; z-index:1000; display:flex; align-items:center; justify-content:center; padding:20px; background:radial-gradient(ellipse at 50% 42%,rgba(42,35,23,.97) 0%,rgba(17,18,20,.985) 48%,rgba(10,11,13,.995) 100%); opacity:1; visibility:visible; pointer-events:auto; transition:opacity .35s ease,visibility .35s ease; }',

        '.lift-premium .lift-loader.is-hidden { opacity:0; visibility:hidden; pointer-events:none; }',

        '.lift-loader__content { width:100%; max-width:340px; display:flex; flex-direction:column; align-items:center; text-align:center; }',

        '.lift-loader__symbol { position:relative; width:112px; height:112px; display:flex; align-items:center; justify-content:center; margin-bottom:28px; }',

        '.lift-loader__ring { position:absolute; inset:0; border-radius:50%; border:2px solid rgba(214,179,106,.12); border-top-color:#e4c47d; border-right-color:rgba(214,179,106,.65); animation:lift-loader-spin 1.5s linear infinite; box-shadow:0 0 22px rgba(214,179,106,.08),inset 0 0 18px rgba(214,179,106,.035); }',

        '.lift-loader__ring:before { content:""; position:absolute; inset:7px; border-radius:50%; border:1px solid rgba(214,179,106,.12); border-bottom-color:rgba(214,179,106,.65); animation:lift-loader-spin-reverse 2.4s linear infinite; }',

        '.lift-loader__ring:after { content:""; position:absolute; width:7px; height:7px; top:7px; left:19px; border-radius:50%; background:#f0d69e; box-shadow:0 0 12px 3px rgba(214,179,106,.55); }',

        '.lift-loader__play { position:relative; z-index:2; width:57px; height:57px; display:flex; align-items:center; justify-content:center; border:1px solid rgba(214,179,106,.36); border-radius:17px; background:linear-gradient(145deg,rgba(214,179,106,.2),rgba(214,179,106,.035)); color:#e8c982; box-shadow:0 0 28px rgba(214,179,106,.12),inset 0 1px 0 rgba(255,255,255,.08); animation:lift-loader-pulse 2.2s ease-in-out infinite; }',

        '.lift-loader__play svg { width:23px; height:23px; margin-left:3px; filter:drop-shadow(0 0 5px rgba(214,179,106,.35)); }',

        '.lift-loader__brand { color:#f0e2c7; font-size:25px; font-weight:900; letter-spacing:7px; margin-left:7px; line-height:1.2; text-shadow:0 2px 18px rgba(214,179,106,.12); }',

        '.lift-loader__subtitle { margin-top:8px; color:#a99a7c; font-size:9px; font-weight:700; letter-spacing:3px; }',

        '.lift-loader__separator { width:45px; height:1px; margin:25px 0 19px; background:linear-gradient(90deg,transparent,#c6a45f,transparent); }',

        '.lift-loader__status { color:#e6d7ba; font-size:15px; font-weight:600; letter-spacing:.25px; min-height:22px; transition:opacity .2s ease; }',

        '.lift-loader__description { margin-top:8px; color:#928a7c; font-size:11px; line-height:1.5; min-height:17px; }',

        '.lift-loader__progress { position:relative; width:170px; height:2px; margin-top:27px; overflow:hidden; border-radius:5px; background:rgba(214,179,106,.12); }',

        '.lift-loader__progress:after { content:""; position:absolute; top:0; left:-45%; width:42%; height:100%; border-radius:5px; background:linear-gradient(90deg,transparent,#d6b36a,#f3dda8,transparent); box-shadow:0 0 9px rgba(214,179,106,.55); animation:lift-loader-progress 1.65s ease-in-out infinite; }',

        '.lift-loader__footer { margin-top:23px; color:rgba(190,169,127,.5); font-size:8px; font-weight:600; letter-spacing:2px; }',

        '@keyframes lift-loader-spin { to { transform:rotate(360deg); } }',
        '@keyframes lift-loader-spin-reverse { to { transform:rotate(-360deg); } }',
        '@keyframes lift-loader-pulse { 0%,100% { transform:scale(1); box-shadow:0 0 28px rgba(214,179,106,.12); } 50% { transform:scale(1.045); box-shadow:0 0 36px rgba(214,179,106,.22); } }',
        '@keyframes lift-loader-progress { 0% { left:-45%; } 100% { left:110%; } }',

        '@media (max-width:600px) {',
        '.lift-premium .lift-brand { padding:12px 12px; }',
        '.lift-premium .online { margin:4px 5px; }',
        '.lift-premium .online__body { padding:10px 11px; }',
        '.lift-premium .online__title { font-size:14px; }',
        '.lift-loader__symbol { width:96px; height:96px; }',
        '.lift-loader__brand { font-size:23px; }',
        '.lift-loader__status { font-size:14px; }',
        '}'
    ].join('\n');

    function installStyle() {
        if (!root.document || root.document.getElementById('lift-premium-style')) return;

        var style = root.document.createElement('style');
        style.id = 'lift-premium-style';
        style.type = 'text/css';
        style.textContent = PREMIUM_CSS;

        (root.document.head || root.document.documentElement).appendChild(style);
    }

    function unique(items) {
        return items.filter(function (x, i) {
            return items.indexOf(x) === i;
        });
    }

    function escape(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) {
            return {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c];
        });
    }

    function isUkrainianVoice(name) {
        var value = String(name || '').trim();
        if (!value) return false;

        return /(?:^|[\s(/\[_-])(укр|ukr|ua|українськ[а-яіїєґ']*)/i.test(value) || /ledoyen/i.test(value);
    }

    function markUkrainianVoice(name) {
        var value = String(name || '').trim();
        if (!value) return '';
        if (value.indexOf(UK_FLAG) >= 0) return value;

        return isUkrainianVoice(value) ? value + ' ' + UK_FLAG : value;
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
        if (!data || !Array.isArray(data.items)) throw new Error('Некоректна відповідь пошуку Lift');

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
        if (!data || typeof data !== 'object') throw new Error('Некоректний плейлист Lift');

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
                    return {label: String(s.name || 'Субтитри'), url: s.url};
                }),
                tracks: (Array.isArray(audio.names) ? audio.names : []).map(function (name) {
                    return {name: markUkrainianVoice(name)};
                })
            });
        }

        if (data.streams) add(data, null);
        else if (Array.isArray(data.seasons)) data.seasons.forEach(function (s) {
            if (s && Array.isArray(s.episodes) && /^\d+$/.test(String(s.season == null ? 1 : s.season))) {
                s.episodes.forEach(function (e) {
                    add(e, Number(s.season == null ? 1 : s.season));
                });
            }
        });

        if (!result.length) throw new Error('У плейлисті Lift немає доступного відео');

        return result;
    }

    function firstValid(hosts, request, validate) {
        return new Promise(function (resolve, reject) {
            if (!hosts.length) return reject(new Error('Немає доступних серверів Lift'));

            var remaining = hosts.length;

            hosts.forEach(function (h) {
                Promise.resolve().then(function () {
                    return request(h);
                }).then(function (data) {
                    resolve({host: h, value: validate(data)});
                }).catch(function () {
                    if (!--remaining) reject(new Error('Сервери Lift не відповіли. Спробуйте пізніше.'));
                });
            });
        });
    }

    function collectPlaylists(hosts, request, validate) {
        return Promise.all(hosts.map(function (h) {
            return Promise.resolve().then(function () {
                return request(h);
            }).then(function (data) {
                return {host: h, value: validate(data)};
            }).catch(function () {
                return null;
            });
        })).then(function (responses) {
            responses = responses.filter(Boolean);

            if (!responses.length) throw new Error('Сервери Lift не відповіли. Спробуйте пізніше.');

            var merged = {}, best = responses[0];

            function hasDash(streams) {
                return Boolean(streams && (streams.dash_av1 || streams.dash_vp9));
            }

            function richer(a, b) {
                var ar = [hasDash(a.streams) ? 1 : 0, a.streams.dash_av1 ? 1 : 0, Object.keys(a.streams).length, a.tracks.length, a.subtitles.length];
                var br = [hasDash(b.streams) ? 1 : 0, b.streams.dash_av1 ? 1 : 0, Object.keys(b.streams).length, b.tracks.length, b.subtitles.length];

                for (var i = 0; i < ar.length; i++) {
                    if (ar[i] !== br[i]) return ar[i] > br[i];
                }

                return false;
            }

            responses.forEach(function (response) {
                if (response.value.length > best.value.length) best = response;

                response.value.forEach(function (entry) {
                    var key = entry.season == null ? 'movie' : entry.season + ':' + (entry.episode || entry.key);

                    if (!merged[key] || richer(entry, merged[key])) merged[key] = entry;
                });
            });

            var result = Object.keys(merged).map(function (key) {
                return merged[key];
            });

            result.sort(function (a, b) {
                if (a.season !== b.season) return Number(a.season) - Number(b.season);

                var ae = Number(a.episode), be = Number(b.episode);

                if (a.episode && b.episode && isFinite(ae) && isFinite(be) && ae !== be) return ae - be;

                return String(a.episode || '').localeCompare(String(b.episode || ''));
            });

            return {host: best.host, value: result};
        });
    }

    function manifestMetadata(text, format) {
        var variants = [];

        function add(width, height, bandwidth) {
            var w = Number(width), h = Number(height), b = Number(bandwidth);

            if (isFinite(w) && isFinite(h) && isFinite(b) && w > 0 && h > 0 && b > 0) {
                variants.push({width: w, height: h, bitrate: b, videoOnly: format !== 'hls'});
            }
        }

        if (format === 'hls') {
            if (!/^\s*#EXTM3U/.test(text)) return null;

            String(text).split(/\r?\n/).forEach(function (line) {
                if (line.indexOf('#EXT-X-STREAM-INF:') !== 0) return;

                var attrs = {}, m, re = /([A-Z0-9-]+)=(?:"([^"]*)"|([^,]*))/g;

                while ((m = re.exec(line.slice(18))) !== null) {
                    attrs[m[1]] = m[2] == null ? m[3] : m[2];
                }

                var size = /^(\d+)x(\d+)$/i.exec(attrs.RESOLUTION || '');

                if (size) add(size[1], size[2], attrs.BANDWIDTH);
            });
        } else if (root.DOMParser) {
            var doc = new root.DOMParser().parseFromString(text, 'application/xml');

            if (doc.getElementsByTagName('parsererror').length) return null;

            var reps = doc.getElementsByTagNameNS('*', 'Representation');

            for (var i = 0; i < reps.length; i++) {
                var rep = reps[i], adaptation = rep.parentNode;
                var mime = rep.getAttribute('mimeType') || adaptation.getAttribute('mimeType') || '';
                var type = rep.getAttribute('contentType') || adaptation.getAttribute('contentType') || '';

                if (type !== 'video' && mime.indexOf('video/') !== 0) continue;

                add(
                    rep.getAttribute('width') || adaptation.getAttribute('width'),
                    rep.getAttribute('height') || adaptation.getAttribute('height'),
                    rep.getAttribute('bandwidth')
                );
            }
        }

        variants.sort(function (a, b) {
            return b.width * b.height - a.width * a.height || b.bitrate - a.bitrate;
        });

        return variants[0] || null;
    }

    function metadataLabel(info) {
        if (!info) return '';

        var bitrate = info.bitrate >= 10000 ?
            (info.bitrate / 1000000).toFixed(2).replace('.', ',') + ' Мбіт/с' :
            Math.round(info.bitrate / 1000) + ' кбіт/с';

        return 'до ' + info.width + '×' + info.height + ' · ' +
            (info.videoOnly ? 'відео ' : '') + 'до ' + bitrate;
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
        markUkrainianVoice: markUkrainianVoice
    };

    if (typeof module === 'object' && module.exports && !root.document) {
        module.exports = core;
        return;
    }

    if (!root.document || root.lampa_lift_plugin) return;

    root.lampa_lift_plugin = true;

    var L, discoveryCache, preferred = '', installed = false;

    function session() {
        var s = {closed: false, pending: []};

        s.abort = function () {
            s.closed = true;

            s.pending.slice().forEach(function (xhr) {
                xhr.abort();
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
                    finish(new Error('Некоректна відповідь Lift'));
                }
            };

            xhr.onerror = xhr.ontimeout = xhr.onabort = function () {
                finish(new Error('Мережа недоступна'));
            };

            xhr.send();
        });
    }

    function discover(s, stage) {
        if (stage) stage('Пошук серверів Lift');

        if (!discoveryCache) {
            var saved = L.Storage.get('lift_domains_v1', {});

            if (saved && Date.now() - saved.time < 86400000 && Array.isArray(saved.hosts)) {
                discoveryCache = saved;
            }
        }

        if (discoveryCache && Date.now() - discoveryCache.time < 86400000) {
            return Promise.resolve(domains(discoveryCache.hosts.join('\n')));
        }

        return request(s, DISCOVERY, false, 4000).then(function (text) {
            var found = domains(text);

            if (!found.length) throw new Error('empty discovery');

            discoveryCache = {time: Date.now(), hosts: found};
            L.Storage.set('lift_domains_v1', discoveryCache);

            return found;
        }).catch(function () {
            return [];
        });
    }

    function api(s, path, validate, collect, stage) {
        return discover(s, stage).then(function (found) {
            if (s.closed) throw new Error('cancelled');

            if (stage) stage('Отримання даних із серверів Lift');

            var hosts = unique((preferred ? [preferred] : []).concat(found, domains(FALLBACK)));
            var group = session();
            var abortGroup = {abort: group.abort};

            s.pending.push(abortGroup);

            function cleanup() {
                group.abort();

                var i = s.pending.indexOf(abortGroup);

                if (i >= 0) s.pending.splice(i, 1);
            }

            var strategy = collect ? collectPlaylists : firstValid;

            return strategy(hosts, function (h) {
                return request(group, h + path, true, collect ? 6000 : 10000);
            }, validate).then(function (result) {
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
        var candidates = mediaCandidates(entry.streams[format], entry.mirrors);

        function next(i) {
            if (s.closed) return Promise.reject(new Error('cancelled'));

            if (i >= candidates.length) {
                return Promise.reject(new Error('Відеосервери Lift недоступні'));
            }

            return request(s, candidates[i], false, timeout || 6000).then(function (text) {
                if (format === 'hls' ? !/^\s*#EXTM3U/.test(text) : !/<MPD[\s>]/.test(text)) {
                    throw new Error('invalid manifest');
                }

                return {url: candidates[i], text: text};
            }).catch(function () {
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
            timeline: L.Timeline.view(hash, L.Timeline.link ? L.Timeline.link(movie, entry.season, entry.episode) : undefined),
            subtitles: entry.subtitles.map(function (sub) {
                return {url: sub.url, label: escape(sub.label)};
            }),
            translate: {
                tracks: entry.tracks.map(function (track) {
                    return {name: escape(markUkrainianVoice(track.name))};
                })
            }
        };
    }

    var formatLabels = {
        hls: 'HLS',
        dash_vp9: 'DASH / VP9',
        dash_av1: 'DASH / AV1'
    };

    function Component(object) {
        var self = this, movie = object.movie, explorer = new L.Explorer(object);
        var scroll = new L.Scroll({mask: true, over: true}), filter = new L.Filter(object);

        var all = [], matches = [], rows = [], last, job, timer;
        var busy = false, stopped = false, destroyed = false, reload = false;
        var query = object.search, selectedId, manualSearch = false;
        var infoSession, infoCache = {};
        var loader = null;

        var cardKey = [
            movie.source || 'tmdb',
            movie.original_name || movie.name ? 'tv' : 'movie',
            movie.id || query
        ].join(':');

        var choices = L.Storage.get('lift_choices_v3', {});

        if (!choices || typeof choices !== 'object' || Array.isArray(choices)) choices = {};

        var saved = choices[cardKey] || {};
        var season = saved.season, format = saved.format || 'dash_av1', lastKey = saved.last;

        if (/^\d+$/.test(String(saved.id))) selectedId = saved.id;

        function current() {
            return !destroyed && !stopped && L.Activity.active().activity === self.activity;
        }

        function live(s) {
            return current() && job === s && !s.closed;
        }

        /* CINEMATIC LOADER CONTROL */

        function setLoaderStatus(status) {
            if (!loader || !loader.length) return;

            loader.find('.lift-loader__status').text(status || 'Завантаження');

            loader.find('.lift-loader__description').text(
                status === 'Пошук серверів Lift' ?
                    'Встановлення з’єднання з відеосерверами' :
                status === 'Отримання даних із серверів Lift' ?
                    'Завантаження доступних відеоджерел' :
                status === 'Пошук фільму у Lift' ?
                    'Пошук відповідного фільму або серіалу' :
                status === 'Завантаження плейлиста' ?
                    'Отримання списку доступних відеопотоків' :
                status === 'Перевірка відеопотоку' ?
                    'Перевірка доступності обраного джерела' :
                    'Будь ласка, зачекайте'
            );
        }

        function showLoader(status) {
            if (!loader || !loader.length) return;

            setLoaderStatus(status);
            loader.removeClass('is-hidden');
        }

        function hideLoader() {
            if (!loader || !loader.length) return;

            loader.addClass('is-hidden');
        }

        function save() {
            choices[cardKey] = {
                id: selectedId,
                season: season,
                format: format,
                last: lastKey
            };

            var keys = Object.keys(choices);

            while (keys.length > 200) delete choices[keys.shift()];

            L.Storage.set('lift_choices_v3', choices);
        }

        function begin(status) {
            if (job) job.abort();

            job = session();
            busy = true;

            showLoader(status || 'Завантаження Lift');

            return job;
        }

        function finish() {
            busy = false;
            hideLoader();
        }

        function clear() {
            if (infoSession) infoSession.abort();

            scroll.clear();
            rows = [];
            last = null;
        }

        function row(title, detail, action, key) {
            var node = root.$(
                '<div class="online selector lift-premium__row">' +
                    '<div class="online__body">' +
                        '<div class="online__title"></div>' +
                        '<div class="online__quality"></div>' +
                    '</div>' +
                '</div>'
            );

            node.find('.online__title').text(title);
            node.find('.online__quality').text(detail || '');

            if (key != null) node.attr('data-lift-entry', key);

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

            if (key != null && String(key) === String(lastKey)) last = node[0];

            return node;
        }

        function message(text, retry) {
            clear();

            row(text, 'Натисніть, щоб повторити', retry || self.search);

            self.activate();
        }

        function error(s, err, retry) {
            if (!live(s)) return;

            finish();
            message(err.message || 'Не вдалося завантажити Lift', retry);
        }

        function updateFilters() {
            var seasons = unique(all.map(function (e) {
                return e.season;
            }));

            if (seasons.indexOf(season) < 0) season = seasons[0];

            var available = unique([].concat.apply([], all.filter(function (e) {
                return e.season === season;
            }).map(function (e) {
                return Object.keys(e.streams);
            })));

            if (available.indexOf(format) < 0) {
                var fallbackOrder = DASH_PRIORITY.concat(['hls']);

                format = fallbackOrder.filter(function (f) {
                    return available.indexOf(f) >= 0;
                })[0] || available[0];
            }

            filter.set('sort', available.map(function (f) {
                return {
                    title: formatLabels[f],
                    format: f,
                    selected: f === format
                };
            }));

            filter.chosen('sort', format ? [formatLabels[format]] : []);

            filter.set('filter', seasons.length && seasons[0] != null ? seasons.map(function (n) {
                return {
                    title: 'Сезон ' + n,
                    stype: 'season',
                    season: n,
                    selected: n === season
                };
            }) : []);

            filter.chosen('filter', season == null ? [] : ['Сезон ' + season]);
        }

        function drawEntries() {
            clear();
            updateFilters();

            var s = infoSession = session();
            var tasks = [], renderingFormat = format, running = 0;

            function valid() {
                return !s.closed && infoSession === s && current();
            }

            all.filter(function (e) {
                return e.season === season && e.streams[format];
            }).forEach(function (entry) {
                var play = payload(entry, format, movie);

                var details = [
                    Number(play.timeline.percent) >= 90 ? 'Переглянуто' : '',
                    entry.season == null ? '' : 'Сезон ' + entry.season,
                    formatLabels[format]
                ];

                var voices = entry.tracks.map(function (t) {
                    return markUkrainianVoice(t.name);
                }).filter(Boolean).join(' / ');

                function detail(info) {
                    return details.concat([
                        metadataLabel(info),
                        voices
                    ]).filter(Boolean).join(' · ');
                }

                var key = renderingFormat + ':' + entry.streams[renderingFormat];
                var cached = Object.prototype.hasOwnProperty.call(infoCache, key);

                var node = row(
                    entry.season == null ? entry.title : 'Серія ' + entry.label,
                    detail(cached ? infoCache[key] : null),
                    function () {
                        self.play(entry);
                    },
                    entry.key || entry.season + ':' + entry.episode
                );

                if (L.Timeline.render) node.append(L.Timeline.render(play.timeline));

                if (!cached) tasks.push(function () {
                    return readManifest(s, entry, renderingFormat, 4000).then(function (manifest) {
                        if (!valid()) return;

                        var info = manifestMetadata(manifest.text, renderingFormat);

                        infoCache[key] = info;

                        node.find('.online__quality').text(detail(info));
                    }).catch(function () {
                        // Metadata is optional; playback stays available.
                    });
                });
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
                    [item.year, item.origin_name, item.quality].filter(Boolean).join(' · '),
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

            var s = begin('Пошук фільму у Lift');

            function find(title) {
                return api(
                    s,
                    '/search?q=' + encodeURIComponent(title),
                    searchItems,
                    false,
                    setLoaderStatus
                );
            }

            find(query).then(function (items) {
                if (!live(s)) return [];

                var original = movie.original_title || movie.original_name;

                if (manualSearch || matchMovie(items, movie) || !original ||
                    normalizeTitle(original) === normalizeTitle(query)) return items;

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

                var exact = manualSearch ? null : matchMovie(items, movie);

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

            var s = begin('Завантаження плейлиста');

            api(
                s,
                '/playlist?id=' + encodeURIComponent(selectedId),
                entries,
                true,
                setLoaderStatus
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

            if (infoSession) infoSession.abort();

            lastKey = entry.key || entry.season + ':' + entry.episode;

            save();

            var s = begin('Перевірка відеопотоку');
            var chosenFormat = format;

            probe(s, entry, chosenFormat).then(function (url) {
                if (!live(s)) return;

                finish();

                var first = payload(entry, chosenFormat, movie, url);

                var list = all.filter(function (e) {
                    return e.season === entry.season && e.streams[chosenFormat];
                }).map(function (e) {
                    return payload(e, chosenFormat, movie, e === entry ? url : undefined);
                });

                if (movie.id) L.Favorite.add('history', movie, 100);

                if (list.length > 1) first.playlist = list;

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
            installStyle();

            var view = explorer.render();

            view.addClass('lift-premium');

            /* Create the loader inside Lift only. */
            loader = root.$(
                '<div class="lift-loader is-hidden">' +
                    '<div class="lift-loader__content">' +

                        '<div class="lift-loader__symbol">' +
                            '<div class="lift-loader__ring"></div>' +
                            '<div class="lift-loader__play">' +
                                '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
                                    '<path d="M8 5.8C8 5.1 8.8 4.7 9.4 5.1L19 11.3C19.6 11.7 19.6 12.3 19 12.7L9.4 18.9C8.8 19.3 8 18.9 8 18.2V5.8Z" fill="currentColor"/>' +
                                '</svg>' +
                            '</div>' +
                        '</div>' +

                        '<div class="lift-loader__brand">LIFT</div>' +
                        '<div class="lift-loader__subtitle">PREMIUM STREAMING</div>' +

                        '<div class="lift-loader__separator"></div>' +

                        '<div class="lift-loader__status">Завантаження</div>' +
                        '<div class="lift-loader__description">Будь ласка, зачекайте</div>' +

                        '<div class="lift-loader__progress"></div>' +

                        '<div class="lift-loader__footer">LIFT ENGINE · INITIALIZING</div>' +

                    '</div>' +
                '</div>'
            );

            view.append(loader);

            scroll.body().addClass('torrent-list');

            explorer.appendHead(filter.render());
            explorer.appendFiles(scroll.render());

            scroll.minus(view.find('.explorer__files-head'));

            filter.render().find('.filter--sort span').text('Формат');
            filter.render().find('.filter--filter span').text('Сезон');

            filter.render().find('.filter--filter').off('hover:enter').on('hover:enter', function () {
                filter.show('Сезон', 'filter');
            });

            filter.render().find('.filter--search span').text('Пошук Lift');

            filter.onSearch = self.search;

            filter.onBack = function () {
                self.start();
            };

            filter.onSelect = function (type, a, b) {
                if (job) job.abort();

                finish();

                if (type === 'sort') format = a.format;
                else if (a.stype === 'season') {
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
                        last || (rows[0] && rows[0][0]) || false,
                        explorer.render()
                    );
                },

                up: function () {
                    if (root.Navigator.canmove('up')) root.Navigator.move('up');
                    else L.Controller.toggle('head');
                },

                down: function () {
                    root.Navigator.move('down');
                },

                left: function () {
                    if (root.Navigator.canmove('left')) root.Navigator.move('left');
                    else L.Controller.toggle('menu');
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

            hideLoader();

            clearTimeout(timer);

            if (job) job.abort();
            if (infoSession) infoSession.abort();
        };

        this.destroy = function () {
            self.stop();

            destroyed = true;

            if (loader) {
                loader.remove();
                loader = null;
            }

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
            L.Noty.show('У картки немає назви');
            return;
        }

        L.Activity.push({
            url: '',
            title: 'Lift Premium',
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

        installStyle();

        L.Component.add('lift', Component);

        L.Listener.follow('full', function (event) {
            if (event.type !== 'complite' || !event.data || !event.data.movie) return;

            var render = event.object.activity.render();

            if (render.find('.view--lift').length) return;

            var button = root.$(
                '<div class="full-start__button selector view--lift">' +
                    '<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">' +
                        '<rect x="2" y="4" width="20" height="16" rx="3" stroke="currentColor" stroke-width="1.8"/>' +
                        '<path d="M10 8.5L16 12L10 15.5V8.5Z" fill="currentColor"/>' +
                    '</svg>' +
                    '<span>Lift</span>' +
                '</div>'
            );

            button.on('hover:enter', function () {
                open(event.data.movie);
            });

            var sources = render.find('.buttons--container').first();

            if (sources.length) sources.append(button);
            else render.find('.view--torrent').first().after(button);
        });

        root.LampaLift = {
            version: '0.3.1',
            open: open
        };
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
        else L.Listener.follow('app', function (e) {
            if (e.type === 'ready' || e.type === 'start') install();
        });
    }

    boot();

}(typeof window !== 'undefined' ? window : globalThis));
