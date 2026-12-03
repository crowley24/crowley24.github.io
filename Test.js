(function () {
    'use strict';

    if (window.StreamHunter) return;
    window.StreamHunter = true;

    var VERSION = '0.1';
    var API = 'https://archive.org';

    // -------------------------------
    // Допоміжні функції
    // -------------------------------

    function clean(value) {
        return String(value || '').replace(/^\s+|\s+$/g, '');
    }

    function escapeHTML(value) {
        return $('<div>').text(value || '').html();
    }

    function quality(name) {
        var s = String(name).toLowerCase();

        if (/2160|4k|uhd/.test(s)) return 2160;
        if (/1440|2k/.test(s)) return 1440;
        if (/1080|full.?hd/.test(s)) return 1080;
        if (/720/.test(s)) return 720;
        if (/480/.test(s)) return 480;

        return 0;
    }

    function qualityName(q) {
        if (q >= 2160) return '4K';
        if (q >= 1440) return '1440p';
        if (q >= 1080) return '1080p';
        if (q >= 720) return '720p';
        if (q >= 480) return '480p';
        return 'Якість не визначена';
    }

    function allowedLicense(metadata) {
        var license = String(
            metadata.licenseurl ||
            metadata.rights ||
            ''
        ).toLowerCase();

        return license.indexOf('creativecommons.org') >= 0 ||
               license.indexOf('publicdomain') >= 0 ||
               license.indexOf('public domain') >= 0;
    }

    function request(url, success, error) {
        var net = new Lampa.Reguest();

        net.silent(
            url,
            function (data) {
                success(data);
            },
            function () {
                if (error) error();
            },
            false,
            { dataType: 'json' }
        );
    }

    // -------------------------------
    // Екран результатів
    // -------------------------------

    function HunterComponent(object) {
        var self = this;
        var movie = object.movie || {};
        var html = $('<div class="stream-hunter"></div>');
        var scroll = new Lampa.Scroll({
            mask: true,
            over: true
        });

        var title = clean(
            movie.title ||
            movie.name ||
            movie.original_title ||
            movie.original_name
        );

        var year = movie.release_date
            ? String(movie.release_date).slice(0, 4)
            : String(movie.year || '');

        var results = [];
        var destroyed = false;

        this.create = function () {
            html.html(
                '<div style="padding:25px;text-align:center">' +
                '<div style="font-size:1.4em;font-weight:bold">' +
                'STREAM HUNTER</div>' +
                '<div style="opacity:.65;margin-top:10px">' +
                'Шукаю: ' + escapeHTML(title) +
                '</div></div>'
            );

            scroll.append(html);
            this.start();
            search();

            return scroll.render();
        };

        function search() {
            var query = 'title:("' + title.replace(/"/g, '') +
                '") AND mediatype:movies';

            var url = API +
                '/advancedsearch.php?q=' +
                encodeURIComponent(query) +
                '&fl[]=identifier,title,year&rows=12&page=1&output=json';

            request(url, function (data) {
                var docs = data &&
                    data.response &&
                    data.response.docs
                    ? data.response.docs : [];

                if (!docs.length) {
                    showEmpty('Нічого не знайдено');
                    return;
                }

                loadMetadata(docs, 0);
            }, function () {
                showEmpty('Помилка з’єднання з Internet Archive');
            });
        }

        function loadMetadata(docs, index) {
            if (destroyed) return;

            if (index >= docs.length) {
                showResults();
                return;
            }

            var item = docs[index];

            request(
                API + '/metadata/' + encodeURIComponent(item.identifier),
                function (data) {
                    var metadata = data && data.metadata
                        ? data.metadata : {};

                    // Не показуємо матеріали без відомої
                    // відкритої ліцензії
                    if (allowedLicense(metadata)) {
                        var files = data.files || [];

                        files.forEach(function (file) {
                            var name = file.name || '';

                            if (!/\.(mp4|mkv|webm|m4v)$/i.test(name)) {
                                return;
                            }

                            if (file.source === 'metadata') return;

                            var q = quality(name);

                            results.push({
                                title: item.title || metadata.title || title,
                                year: item.year || year,
                                identifier: item.identifier,
                                filename: name,
                                quality: q,
                                size: Number(file.size || 0),
                                server: data.d1,
                                dir: data.dir
                            });
                        });
                    }

                    loadMetadata(docs, index + 1);
                },
                function () {
                    loadMetadata(docs, index + 1);
                }
            );
        }

        function showEmpty(message) {
            if (destroyed) return;

            html.empty().append(
                '<div style="padding:30px;text-align:center">' +
                escapeHTML(message) +
                '</div>'
            );

            scroll.append(html);
            self.start();
        }

        function showResults() {
            if (destroyed) return;

            results.sort(function (a, b) {
                return b.quality - a.quality ||
                       b.size - a.size;
            });

            html.empty();

            if (!results.length) {
                showEmpty(
                    'Не знайдено відео з підтвердженою відкритою ліцензією.'
                );
                return;
            }

            html.append(
                '<div style="padding:20px;font-size:1.3em">' +
                'Знайдено відео: ' + results.length +
                '</div>'
            );

            results.forEach(function (file) {
                var size = file.size
                    ? (file.size / 1073741824).toFixed(2) + ' GB'
                    : 'Розмір невідомий';

                var label = qualityName(file.quality);

                var item = $(
                    '<div class="selector" style="' +
                    'padding:16px 20px;margin:8px 15px;' +
                    'background:rgba(255,255,255,.08);' +
                    'border-radius:8px">' +
                    '<div style="font-size:1.1em;font-weight:bold"></div>' +
                    '<div style="opacity:.65;margin-top:6px"></div>' +
                    '</div>'
                );

                item.children().eq(0).text(
                    label + ' — ' + file.title
                );

                item.children().eq(1).text(
                    file.year + ' • ' + size
                );

                item.on('hover:enter', function () {
                    play(file);
                });

                item.on('hover:focus', function () {
                    scroll.update(item, true);
                });

                html.append(item);
            });

            scroll.append(html);
            self.start();
        }

        function play(file) {
            if (!file.server || !file.dir) {
                Lampa.Noty.show('Не вдалося отримати адресу відео');
                return;
            }

            var url = 'https://' + file.server +
                file.dir + '/' +
                encodeURIComponent(file.filename);

            Lampa.Player.play({
                url: url,
                title: file.title,
                quality: qualityName(file.quality)
            });
        }

        this.start = function () {
            Lampa.Controller.add('content', {
                toggle: function () {
                    Lampa.Controller.collectionSet(scroll.render());
                    Lampa.Controller.collectionFocus(false, scroll.render());
                },
                up: function () {
                    Navigator.move('up');
                },
                down: function () {
                    Navigator.move('down');
                },
                left: function () {
                    Navigator.move('left');
                },
                right: function () {
                    Navigator.move('right');
                },
                back: function () {
                    Lampa.Activity.backward();
                }
            });

            Lampa.Controller.toggle('content');
        };

        this.render = function () {
            return scroll.render();
        };

        this.pause = function () {};
        this.stop = function () {};

        this.destroy = function () {
            destroyed = true;
            scroll.destroy();
            html.remove();
        };
    }

    // -------------------------------
    // Реєстрація компонента
    // -------------------------------

    Lampa.Component.add('stream_hunter', HunterComponent);

    // -------------------------------
    // Кнопка в картці фільму
    // -------------------------------

    function addButton(e) {
        if (!e || !e.data || !e.data.movie || !e.object) return;

        var root = e.object.activity.render();

        if (root.find('.view--stream-hunter').length) return;

        var button = $(
            '<div class="full-start__button selector view--stream-hunter">' +
            '<svg viewBox="0 0 24 24" width="24" height="24">' +
            '<path fill="currentColor" d="M8 5v14l11-7z"/>' +
            '</svg>' +
            '<span>STREAM HUNTER</span>' +
            '</div>'
        );

        button.on('hover:enter', function () {
            Lampa.Activity.push({
                url: '',
                title: 'STREAM HUNTER',
                component: 'stream_hunter',
                movie: e.data.movie,
                page: 1
            });
        });

        var container = root.find(
            '.full-start-new__buttons, .full-start__buttons'
        ).eq(0);

        if (container.length) {
            var watch = container.find(
                '.view--online, .view--torrent, .button--play'
            ).first();

            if (watch.length) {
                watch.after(button);
            } else {
                container.append(button);
            }
        }
    }

    Lampa.Listener.follow('full', function (e) {
        if (e.type === 'complite') {
            addButton(e);
        }
    });

    console.log('[Stream Hunter] Loaded v' + VERSION);

})();
