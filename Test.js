(function () {
    'use strict';

    /*
     * @name BG_BLUR_INSPECTOR
     * @version 1.0.0
     * @author Crowley24
     * @description Inspects background layers, canvas and CSS filters on movie card
     * @platforms Lampa | Mobile | TV
     */

    if (window.BG_BLUR_INSPECTOR_READY) return;
    window.BG_BLUR_INSPECTOR_READY = true;

    function escapeHtml(str) {
        return String(str || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function shortClass(el) {
        if (!el || !el.className) return '';
        if (typeof el.className === 'string') return el.className.trim();
        if (el.className.baseVal) return el.className.baseVal.trim();
        return '';
    }

    function collectBackgroundInfo($render) {
        var all = document.querySelectorAll('*');
        var items = [];

        for (var i = 0; i < all.length; i++) {
            var el = all[i];
            if (!el || el.closest('.selectbox, .modal, .bg-inspector-modal')) {
                continue;
            }

            var cs = getComputedStyle(el);
            var rect = el.getBoundingClientRect();

            if (rect.width === 0 || rect.height === 0) continue;

            var hasFilter = cs.filter && cs.filter !== 'none';
            var hasBackdrop = cs.backdropFilter && cs.backdropFilter !== 'none';
            var isCanvas = el.tagName === 'CANVAS';
            var cls = shortClass(el);
            var isBgClass = /(^|\s)(background|bg|full-start__background|full-start-new__bg)/i.test(cls);

            if (hasFilter || hasBackdrop || isCanvas || isBgClass) {
                items.push({
                    tag: el.tagName.toLowerCase(),
                    cls: cls || '(без класу)',
                    parentCls: shortClass(el.parentElement) || '(без класу)',
                    size: Math.round(rect.width) + 'x' + Math.round(rect.height),
                    filter: cs.filter || 'none',
                    backdrop: cs.backdropFilter || 'none',
                    isCanvas: isCanvas,
                    hasBlur: hasFilter || hasBackdrop
                });
            }
        }

        // Спочатку елементи з фільтрами/блюром або canvas
        items.sort(function (a, b) {
            var scoreA = (a.hasBlur ? 2 : 0) + (a.isCanvas ? 1 : 0);
            var scoreB = (b.hasBlur ? 2 : 0) + (b.isCanvas ? 1 : 0);
            return scoreB - scoreA;
        });

        return items;
    }

    function showReportModal(items) {
        var html = '<div class="bg-inspector-modal" style="max-height:70vh;overflow-y:auto;font-size:13px;line-height:1.45;text-align:left;">';

        if (!items.length) {
            html += '<div>Фонових елементів або canvas не знайдено.</div>';
        } else {
            html += '<div style="margin-bottom:10px;opacity:.8;">Знайдено елементів: <b>' + items.length + '</b></div>';

            for (var i = 0; i < items.length; i++) {
                var it = items[i];
                var badgeColor = it.hasBlur ? '#e5484d' : (it.isCanvas ? '#f59e0b' : '#64748b');

                html += '<div style="padding:8px 10px;margin-bottom:8px;border-radius:8px;background:rgba(255,255,255,.06);border-left:3px solid ' + badgeColor + ';">';
                html += '<div><b>&lt;' + escapeHtml(it.tag) + '&gt;</b> [' + escapeHtml(it.size) + ']</div>';
                html += '<div style="word-break:break-all;"><b>Клас:</b> ' + escapeHtml(it.cls) + '</div>';
                html += '<div style="opacity:.75;word-break:break-all;"><b>Батько:</b> ' + escapeHtml(it.parentCls) + '</div>';
                html += '<div><b>filter:</b> ' + escapeHtml(it.filter) + '</div>';
                html += '<div><b>backdrop-filter:</b> ' + escapeHtml(it.backdrop) + '</div>';
                html += '</div>';
            }
        }

        html += '</div>';

        Lampa.Modal.open({
            title: 'Діагностика фону та блюру',
            html: $(html),
            size: 'medium',
            onBack: function () {
                Lampa.Modal.close();
                Lampa.Controller.toggle('full_start');
            }
        });
    }

    function addInspectorButton($render) {
        if (!$render || !$render.length) return;

        var $buttons = $render.find('.full-start-new__buttons').first();
        if (!$buttons.length) return;

        if ($buttons.find('.bg-inspector-btn').length) return;

        var $btn = $(
            '<div class="full-start__button selector bg-inspector-btn" style="cursor:pointer;">' +
                '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">' +
                    '<path d="M12 5C7 5 2.73 8.11 1 12.5C2.73 16.89 7 20 12 20C17 20 21.27 16.89 23 12.5C21.27 8.11 17 5 12 5ZM12 17.5C9.24 17.5 7 15.26 7 12.5C7 9.74 9.24 7.5 12 7.5C14.76 7.5 17 9.74 17 12.5C17 15.26 14.76 17.5 12 17.5ZM12 9.5C10.34 9.5 9 10.84 9 12.5C9 14.16 10.34 15.5 12 15.5C13.66 15.5 15 14.16 15 12.5C15 10.84 13.66 9.5 12 9.5Z" fill="white"/>' +
                '</svg>' +
                '<span>Фон</span>' +
            '</div>'
        );

        $btn.on('hover:enter click', function () {
            var items = collectBackgroundInfo($render);
            showReportModal(items);
        });

        $buttons.append($btn);
    }

    function init() {
        Lampa.Listener.follow('full', function (e) {
            if (
                (e.type === 'complite' || e.type === 'complete') &&
                e.object &&
                e.object.activity
            ) {
                var $render = e.object.activity.render();
                addInspectorButton($render);
            }
        });
    }

    if (window.appready) {
        init();
    } else {
        Lampa.Listener.follow('app', function (e) {
            if (e.type === 'ready') {
                init();
            }
        });
    }
})();
