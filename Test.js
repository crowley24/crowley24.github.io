(function () {
    'use strict';

    /*
     * @name BG_BLUR_INSPECTOR
     * @version 1.1.0
     * @author Crowley24
     * @description Interactive background & blur layer inspector with live toggle
     * @platforms Lampa | Mobile | TV
     */

    if (window.BG_BLUR_INSPECTOR_READY) return;
    window.BG_BLUR_INSPECTOR_READY = true;

    var uidCounter = 1;
    var hiddenMap = {};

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

    function ensureUid(el) {
        if (!el.dataset.bgInspId) {
            el.dataset.bgInspId = 'bgi_' + (uidCounter++);
        }
        return el.dataset.bgInspId;
    }

    function toggleElementVisibility(uid) {
        var el = document.querySelector('[data-bg-insp-id="' + uid + '"]');
        if (!el) return;

        if (hiddenMap[uid]) {
            el.style.display = hiddenMap[uid].prevDisplay;
            delete hiddenMap[uid];
        } else {
            hiddenMap[uid] = {
                prevDisplay: el.style.display || ''
            };
            el.style.setProperty('display', 'none', 'important');
        }
    }

    function collectBackgroundInfo() {
        var all = document.querySelectorAll('*');
        var items = [];
        var vw = window.innerWidth || 0;
        var vh = window.innerHeight || 0;

        for (var i = 0; i < all.length; i++) {
            var el = all[i];
            if (!el || el.closest('.selectbox, .modal, .bg-inspector-modal')) {
                continue;
            }

            var cs = getComputedStyle(el);
            var rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;

            var beforeCs = getComputedStyle(el, '::before');
            var afterCs = getComputedStyle(el, '::after');

            var hasFilter = cs.filter && cs.filter !== 'none';
            var hasBackdrop = cs.backdropFilter && cs.backdropFilter !== 'none';
            var hasPseudoBlur =
                (beforeCs.filter && beforeCs.filter !== 'none') ||
                (beforeCs.backdropFilter && beforeCs.backdropFilter !== 'none') ||
                (afterCs.filter && afterCs.filter !== 'none') ||
                (afterCs.backdropFilter && afterCs.backdropFilter !== 'none');

            var hasBgImg = cs.backgroundImage && cs.backgroundImage !== 'none';
            var hasPseudoBg =
                (beforeCs.backgroundImage && beforeCs.backgroundImage !== 'none') ||
                (afterCs.backgroundImage && afterCs.backgroundImage !== 'none');

            var isCanvas = el.tagName === 'CANVAS' || el.tagName === 'IMG' || el.tagName === 'VIDEO';
            var cls = shortClass(el);
            var isBgClass = /(^|\s)(background|bg|full-start|activity|scroll|layer|main|wrap)/i.test(cls);
            var isLargeLayer = rect.width >= vw * 0.7 && rect.height >= vh * 0.4;

            if (
                hasFilter ||
                hasBackdrop ||
                hasPseudoBlur ||
                isCanvas ||
                hasBgImg ||
                hasPseudoBg ||
                (isBgClass && isLargeLayer)
            ) {
                var uid = ensureUid(el);
                items.push({
                    uid: uid,
                    isHidden: !!hiddenMap[uid],
                    tag: el.tagName.toLowerCase(),
                    cls: cls || '(без класу)',
                    parentCls: shortClass(el.parentElement) || '(без класу)',
                    size: Math.round(rect.width) + 'x' + Math.round(rect.height),
                    opacity: cs.opacity,
                    filter: cs.filter || 'none',
                    backdrop: cs.backdropFilter || 'none',
                    bgImg: hasBgImg ? cs.backgroundImage.slice(0, 70) : (hasPseudoBg ? '(у ::before/::after)' : 'none'),
                    pseudoBlur: hasPseudoBlur,
                    isCanvas: el.tagName === 'CANVAS',
                    hasBlur: hasFilter || hasBackdrop || hasPseudoBlur
                });
            }
        }

        items.sort(function (a, b) {
            var scoreA = (a.hasBlur ? 4 : 0) + (a.isCanvas ? 2 : 0) + (a.bgImg !== 'none' ? 1 : 0);
            var scoreB = (b.hasBlur ? 4 : 0) + (b.isCanvas ? 2 : 0) + (b.bgImg !== 'none' ? 1 : 0);
            return scoreB - scoreA;
        });

        return items;
    }

    function showReportModal(items) {
        var html = '<div class="bg-inspector-modal" style="max-height:72vh;overflow-y:auto;font-size:12.5px;line-height:1.42;text-align:left;">';

        if (!items.length) {
            html += '<div>Підходящих елементів не знайдено.</div>';
        } else {
            html += '<div style="margin-bottom:10px;opacity:.8;">Знайдено елементів: <b>' + items.length + '</b>. Натисни «Сховати», щоб перевірити екран.</div>';

            for (var i = 0; i < items.length; i++) {
                var it = items[i];
                var badgeColor = it.hasBlur ? '#e5484d' : (it.isCanvas ? '#f59e0b' : '#64748b');
                var btnLabel = it.isHidden ? 'Повернути' : 'Сховати';

                html += '<div style="padding:8px 10px;margin-bottom:8px;border-radius:8px;background:rgba(255,255,255,.06);border-left:3px solid ' + badgeColor + ';">';
                html += '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px;">';
                html += '<div><b>&lt;' + escapeHtml(it.tag) + '&gt;</b> [' + escapeHtml(it.size) + '] · op:' + escapeHtml(it.opacity) + '</div>';
                html += '<button type="button" class="bgi-toggle-btn" data-uid="' + escapeHtml(it.uid) + '" style="padding:4px 9px;border-radius:6px;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.12);color:#fff;font-size:11px;cursor:pointer;">' + btnLabel + '</button>';
                html += '</div>';
                html += '<div style="word-break:break-all;"><b>Клас:</b> ' + escapeHtml(it.cls) + '</div>';
                html += '<div style="opacity:.72;word-break:break-all;"><b>Батько:</b> ' + escapeHtml(it.parentCls) + '</div>';
                html += '<div><b>filter:</b> ' + escapeHtml(it.filter) + '</div>';
                html += '<div><b>backdrop:</b> ' + escapeHtml(it.backdrop) + '</div>';
                if (it.pseudoBlur) {
                    html += '<div style="color:#fca5a5;"><b>::before/::after:</b> є filter/backdrop-filter</div>';
                }
                if (it.bgImg !== 'none') {
                    html += '<div style="opacity:.8;word-break:break-all;"><b>bg-img:</b> ' + escapeHtml(it.bgImg) + '</div>';
                }
                html += '</div>';
            }
        }

        html += '</div>';

        var $modalHtml = $(html);

        $modalHtml.on('click', '.bgi-toggle-btn', function (ev) {
            ev.preventDefault();
            ev.stopPropagation();
            var uid = this.getAttribute('data-uid');
            toggleElementVisibility(uid);
            Lampa.Modal.close();
            Lampa.Controller.toggle('full_start');
        });

        Lampa.Modal.open({
            title: 'Діагностика фону та блюру',
            html: $modalHtml,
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
            var items = collectBackgroundInfo();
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
