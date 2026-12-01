
(function () {
    'use strict';

    if (window.netflixMobileExperience) return;
    window.netflixMobileExperience = true;

    const STYLE_ID = 'nme-mobile-style';

    // Тільки мобільні пристрої
    if (!/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) return;

    const style = document.createElement('style');
    style.id = STYLE_ID;

    style.textContent = `
        .full-start-new {
            position: relative;
            overflow: hidden;
            background: #080808;
        }

        .nme-background {
            position: absolute;
            inset: 0;
            width: 100%;
            height: 100%;
            z-index: 0;
            overflow: hidden;
            pointer-events: none;
        }

        .nme-background img {
            width: 100%;
            height: 100%;
            object-fit: cover;
            object-position: center top;
            transform: translate3d(0,0,0) scale(1.08);
            will-change: transform;
        }

        .nme-gradient {
            position: absolute;
            inset: 0;
            background: linear-gradient(
                to bottom,
                rgba(0,0,0,.05) 0%,
                rgba(0,0,0,.08) 30%,
                rgba(0,0,0,.65) 60%,
                #080808 100%
            );
        }

        .nme-content {
            position: relative;
            z-index: 2;
            min-height: 100%;
            display: flex;
            flex-direction: column;
            justify-content: flex-end;
            padding: 0 20px 28px;
            box-sizing: border-box;
            transform: translate3d(0,0,0);
            will-change: transform;
        }

        .nme-logo {
            display: block;
            max-width: 85%;
            max-height: 115px;
            width: auto;
            object-fit: contain;
            object-position: left bottom;
            margin-bottom: 18px;
        }

        .nme-title {
            color: white;
            font-size: 30px;
            font-weight: 800;
            margin-bottom: 14px;
        }

        .nme-meta {
            display: flex;
            flex-wrap: wrap;
            align-items: center;
            gap: 9px;
            color: #ddd;
            font-size: 13px;
            margin-bottom: 12px;
        }

        .nme-rating {
            color: #46d369;
            font-weight: 700;
        }

        .nme-genres {
            color: #ddd;
            font-size: 13px;
            margin-bottom: 20px;
        }

        @media (max-width: 600px) {
            .full-start-new {
                min-height: 100vh;
            }
        }
    `;

    document.head.appendChild(style);

    let animationFrame = null;

    function parallax() {
        const card = document.querySelector('.full-start-new');
        if (!card) return;

        const bg = card.querySelector('.nme-background img');
        const content = card.querySelector('.nme-content');

        if (!bg || !content) return;

        const scroll = card.scrollTop || 0;

        bg.style.transform =
            `translate3d(0, ${scroll * -0.18}px, 0) scale(1.08)`;

        content.style.transform =
            `translate3d(0, ${scroll * -0.04}px, 0)`;
    }

    function init() {
        const card = document.querySelector('.full-start-new');
        if (!card) return;

        if (card.dataset.nmeInitialized) return;
        card.dataset.nmeInitialized = '1';

        card.addEventListener('scroll', function () {
            if (animationFrame) cancelAnimationFrame(animationFrame);
            animationFrame = requestAnimationFrame(parallax);
        }, { passive: true });
    }

    init();

    const observer = new MutationObserver(init);
    observer.observe(document.body, {
        childList: true,
        subtree: true
    });

})();
