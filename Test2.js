
(function () {
    'use strict';

    const PLUGIN = 'netflix_mobile_experience';
    const STYLE_ID = 'nme-mobile-style';

    if (window[PLUGIN]) return;

    // Тільки смартфони та планшети
    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (!isMobile) return;

    window[PLUGIN] = true;

    const CSS = `
        .nme-active {
            position: relative !important;
            background: #080808 !important;
            overflow: hidden !important;
        }

        .nme-active .nme-visual {
            position: absolute;
            z-index: 1;
            inset: 0 0 auto 0;
            height: 78vh;
            min-height: 540px;
            pointer-events: none;
            overflow: hidden;
        }

        .nme-active .nme-visual img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            object-position: center top;
            transform: scale(1.08);
            will-change: transform;
        }

        .nme-active .nme-visual:after {
            content: "";
            position: absolute;
            inset: 0;
            background: linear-gradient(
                to bottom,
                rgba(0,0,0,.05) 0%,
                rgba(0,0,0,.05) 38%,
                rgba(8,8,8,.55) 70%,
                #080808 100%
            );
        }

        .nme-active .nme-overlay {
            position: relative;
            z-index: 3;
            min-height: 72vh;
            display: flex;
            flex-direction: column;
            justify-content: flex-end;
            padding: 0 20px 30px;
            box-sizing: border-box;
            pointer-events: none;
        }

        .nme-active .nme-brand {
            max-width: 85%;
            max-height: 105px;
            object-fit: contain;
            object-position: left bottom;
            margin-bottom: 18px;
            filter: drop-shadow(0 2px 8px #000);
        }

        .nme-active .nme-heading {
            color: #fff;
            font-size: 30px;
            line-height: 1.12;
            font-weight: 800;
            margin: 0 0 14px;
            text-shadow: 0 2px 8px #000;
        }

        .nme-active .nme-meta {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 9px;
            color: #ddd;
            font-size: 13px;
            margin-bottom: 16px;
        }

        .nme-active .nme-rating {
            color: #46d369;
            font-weight: 700;
        }

        .nme-active .nme-original {
            position: relative;
            z-index: 4;
        }

        @media (max-width: 600px) {
            .nme-active .nme-visual {
                height: 76vh;
            }
        }
    `;

    function installStyle() {
        if (document.getElementById(STYLE_ID)) return;

        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = CSS;
        document.head.appendChild(style);
    }

    function getCard() {
        return document.querySelector('.full-start-new');
    }

    function getTitle(card) {
        const selectors = [
            '.full-start-new__title',
            '.full-start__title',
            '.full-start-new__name'
        ];

        for (const selector of selectors) {
            const el = card.querySelector(selector);
            if (el && el.textContent.trim()) {
                return el.textContent.trim();
            }
        }

        return '';
    }

    function getBackdrop(card) {
        const selectors = [
            '.full-start-new__img img',
            '.full-start__img img',
            '.full-start-new img'
        ];

        for (const selector of selectors) {
            const img = card.querySelector(selector);
            if (img && img.src && !img.closest('.nme-visual')) {
                return img.src;
            }
        }

        return '';
    }

    function getScrollElement(card) {
        let el = card;

        while (el && el !== document.body) {
            if (el.scrollHeight > el.clientHeight + 20) {
                const overflow = getComputedStyle(el).overflowY;
                if (overflow === 'auto' || overflow === 'scroll') return el;
            }
            el = el.parentElement;
        }

        return card;
    }

    function createVisual(card) {
        if (card.querySelector('.nme-visual')) return;

        const backdrop = getBackdrop(card);
        if (!backdrop) return;

        const title = getTitle(card);

        const visual = document.createElement('div');
        visual.className = 'nme-visual';

        const image = document.createElement('img');
        image.src = backdrop;
        image.alt = '';

        visual.appendChild(image);

        const overlay = document.createElement('div');
        overlay.className = 'nme-overlay';

        const heading = document.createElement('div');
        heading.className = 'nme-heading';
        heading.textContent = title;

        overlay.appendChild(heading);

        card.classList.add('nme-active');
        card.insertBefore(visual, card.firstChild);

        // Не переносимо штатні кнопки та елементи Lampa.
        const original = card.querySelector('.full-start-new__body');
        if (original) original.classList.add('nme-original');

        card.appendChild(overlay);

        const scroller = getScrollElement(card);
        let raf = 0;

        function updateParallax() {
            if (raf) return;

            raf = requestAnimationFrame(function () {
                raf = 0;

                const scroll = scroller.scrollTop || 0;

                image.style.transform =
                    'translate3d(0,' + (scroll * -0.18) + 'px,0) scale(1.08)';

                overlay.style.transform =
                    'translate3d(0,' + (scroll * -0.04) + 'px,0)';
            });
        }

        scroller.addEventListener('scroll', updateParallax, {
            passive: true
        });

        card._nmeCleanup = function () {
            scroller.removeEventListener('scroll', updateParallax);
            if (raf) cancelAnimationFrame(raf);
        };
    }

    function init() {
        installStyle();

        const card = getCard();
        if (!card) return;

        createVisual(card);
    }

    function start() {
        installStyle();

        if (window.Lampa && Lampa.Listener) {
            Lampa.Listener.follow('full', function (event) {
                if (event.type === 'complite') {
                    setTimeout(init, 100);
                }
            });
        }

        const observer = new MutationObserver(function () {
            const card = getCard();

            if (card && !card.querySelector('.nme-visual')) {
                init();
            }
        });

        observer.observe(document.body, {
            childList: true,
            subtree: true
        });
    }

    if (window.appready) start();
    else if (window.Lampa && Lampa.Listener) {
        Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') start();
        });
    }

})();
