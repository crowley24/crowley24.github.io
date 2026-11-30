(function () {
    'use strict';

    function dumpExactBgState() {
        var vw = window.innerWidth || 0;
        var vh = window.innerHeight || 0;

        var styles = Array.prototype.slice.call(document.querySelectorAll('style')).map(function (s, idx) {
            return {
                idx: idx,
                id: s.id || '(no-id)',
                len: (s.textContent || '').length,
                hasBlurRule: /blur\s*\(/i.test(s.textContent || '')
            };
        });

        var layers = [];
        var all = document.querySelectorAll('*');

        for (var i = 0; i < all.length; i++) {
            var el = all[i];
            var r = el.getBoundingClientRect();
            if (!r.width || !r.height) continue;

            var cls = typeof el.className === 'string'
                ? el.className.trim()
                : (el.className && el.className.baseVal ? el.className.baseVal.trim() : '');

            var cs = getComputedStyle(el);
            var fullScreen = r.width >= vw * 0.85 && r.height >= vh * 0.6;
            var bgLike = /(background|bg|canvas|full-start|activity|scroll)/i.test(cls) || el.tagName === 'CANVAS';

            if (fullScreen || bgLike) {
                layers.push({
                    tag: el.tagName.toLowerCase(),
                    cls: cls || '(none)',
                    rect: Math.round(r.left) + ',' + Math.round(r.top) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height),
                    disp: cs.display,
                    op: cs.opacity,
                    filt: cs.filter,
                    bfilt: cs.backdropFilter,
                    bg: cs.backgroundColor + ' | ' + (cs.backgroundImage && cs.backgroundImage !== 'none' ? cs.backgroundImage.slice(0, 45) : 'none')
                });
            }
        }

        console.log('=== STYLES ===');
        console.table(styles);
        console.log('=== LAYERS ===');
        console.table(layers);
    }

    dumpExactBgState();
    setTimeout(dumpExactBgState, 800);
})();
