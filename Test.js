(function () {
    'use strict';

    function getExactBgReport() {
        var vw = window.innerWidth || 0;
        var vh = window.innerHeight || 0;

        var styles = Array.prototype.slice.call(document.querySelectorAll('style')).map(function (s, idx) {
            var txt = s.textContent || '';
            return '#' + idx + ' [' + (s.id || 'no-id') + '] len=' + txt.length + ' blur=' + (/blur\s*\(/i.test(txt) ? 'YES' : 'no');
        });

        var layers = [];
        var all = document.querySelectorAll('*');

        for (var i = 0; i < all.length; i++) {
            var el = all[i];
            if (el.closest && el.closest('.bg-dump-modal, .modal')) continue;

            var r = el.getBoundingClientRect();
            if (!r.width || !r.height) continue;

            var cls = typeof el.className === 'string'
                ? el.className.trim()
                : (el.className && el.className.baseVal ? el.className.baseVal.trim() : '');

            var cs = getComputedStyle(el);
            var fullScreen = r.width >= vw * 0.85 && r.height >= vh * 0.5;
            var bgLike = /(background|bg|canvas|full-start|activity|scroll)/i.test(cls) || el.tagName === 'CANVAS';

            if (fullScreen || bgLike) {
                layers.push(
                    '<' + el.tagName.toLowerCase() + '> .' + (cls || 'no-class') +
                    ' | ' + Math.round(r.width) + 'x' + Math.round(r.height) +
                    ' | disp=' + cs.display +
                    ' | op=' + cs.opacity +
                    ' | filt=' + cs.filter +
                    ' | bfilt=' + cs.backdropFilter
                );
            }
        }

        return 'STYLES:\n' + styles.join('\n') + '\n\nLAYERS:\n' + layers.join('\n');
    }

    function openReport() {
        var text = getExactBgReport();
        var $box = $('<div class="bg-dump-modal" style="text-align:left;"><textarea readonly style="width:100%;height:65vh;background:#111;color:#eee;font-size:11px;line-height:1.35;padding:8px;border-radius:8px;border:1px solid rgba(255,255,255,.2);"></textarea></div>');
        $box.find('textarea').val(text);

        Lampa.Modal.open({
            title: 'Стан фону та стилів',
            html: $box,
            size: 'medium',
            onBack: function () {
                Lampa.Modal.close();
                Lampa.Controller.toggle('full_start');
            }
        });
    }

    if (window.Lampa && Lampa.Modal) {
        openReport();
    } else {
        alert(getExactBgReport().slice(0, 1500));
    }
})();
