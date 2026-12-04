
(function () {
    'use strict';

    /*
     * MOB_INTERFACE 3.3.2
     * PREMIUM EXPERIENCE
     * Fixed Cinematic Background
     * Fixed Cinematic Scroll Detection
     * Dynamic Logo Position
     * Adaptive Background
     * Multiple Card Themes
     * Background & Title Logo Quality Settings
     * Lampa Mobile
     */

    if (window.MOB_INTERFACE_V332_READY) return;
    window.MOB_INTERFACE_V332_READY = true;

    var started = false;

    var activeRenderToken = 0;
    var currentActiveId = null;
    var detailsCache = {};

    var slideshowTimer = null;
    var activityCheckTimer = null;

    var backgroundElement = null;
    var backgroundImage = null;
    var backgroundImageNext = null;
    var activeCardElement = null;

    var domObserver = null;
    var cleanupFrame = null;
    var activeDetailsRequest = null;

    var backgroundRequestId = 0;

    var activeBackdrops = [];
    var slideshowIndex = 0;
    var slideshowLoading = false;

    // Cinematic Scroll
    var scrollFrame = null;
    var scrollListenerActive = false;
    var scrollHandler = null;
    var scrollContainer = null;

    var settings = [
        { id: 'mobile_interface_animation', value: true },
        { id: 'mobile_interface_ui_anim', value: true },
        { id: 'mobile_interface_ui_anim_effect', value: 'cinematic' },
        { id: 'mobile_interface_theme', value: 'cinematic' },
        { id: 'mobile_interface_slideshow', value: true },
        { id: 'mobile_interface_slideshow_time', value: '10000' },

        { id: 'mobile_interface_slideshow_quality', value: 'w1280' },
        { id: 'mobile_interface_logo_size_v2', value: '125' },
        { id: 'mobile_interface_logo_quality', value: 'w500' },

        { id: 'mobile_interface_show_tagline', value: true },
        { id: 'mobile_interface_blocks_gap', value: '8px' },
        { id: 'mobile_interface_ratings_size', value: '0.45em' },
        { id: 'mobile_interface_studios', value: true },

        { id: 'mobile_interface_scroll_effect', value: 'cinematic' },
        { id: 'mobile_interface_scroll_strength', value: '70' }
    ];

    settings.forEach(function (item) {
        if (Lampa.Storage.get(item.id, 'unset') === 'unset') {
            Lampa.Storage.set(item.id, item.value);
        }
    });

    /*
     * HELPERS
     */

    function getTheme() {
        var theme = Lampa.Storage.get(
            'mobile_interface_theme',
            'cinematic'
        );

        var allowed = [
            'cinematic',
            'netflix',
            'minimal',
            'classic'
        ];

        return allowed.indexOf(theme) !== -1
            ? theme
            : 'cinematic';
    }

    function getImageQuality(settingId, fallback, allowed) {
        var quality = Lampa.Storage.get(
            settingId,
            fallback
        );

        return allowed.indexOf(quality) !== -1
            ? quality
            : fallback;
    }

    function getBackdropQuality() {
        return getImageQuality(
            'mobile_interface_slideshow_quality',
            'w1280',
            ['w500', 'w780', 'w1280', 'original']
        );
    }

    function getTitleLogoQuality() {
        return getImageQuality(
            'mobile_interface_logo_quality',
            'w500',
            ['w300', 'w500', 'w780', 'original']
        );
    }

    function isMobile() {
        return window.innerWidth <= 600;
    }

    function isRenderValid($render, token) {
        return token === activeRenderToken &&
            $render &&
            $render.length &&
            document.body.contains($render[0]);
    }

    function clamp(value, min, max) {
        return Math.max(min, Math.min(max, value));
    }

    /*
     * RESOURCE MANAGEMENT
     */

    function stopSlideshow() {
        if (slideshowTimer) {
            clearInterval(slideshowTimer);
            slideshowTimer = null;
        }

        slideshowLoading = false;
    }

    function stopActivityCheck() {
        if (activityCheckTimer) {
            clearInterval(activityCheckTimer);
            activityCheckTimer = null;
        }
    }

    function abortDetailsRequest() {
        if (activeDetailsRequest) {
            try {
                activeDetailsRequest.abort();
            } catch (e) {}

            activeDetailsRequest = null;
        }
    }

    function invalidateBackgroundRequests() {
        backgroundRequestId++;
    }

    /*
     * CINEMATIC SCROLL CLEANUP
     */

    function stopScrollEffect() {
        if (scrollListenerActive && scrollHandler) {
            document.removeEventListener(
                'scroll',
                scrollHandler,
                true
            );

            window.removeEventListener(
                'scroll',
                scrollHandler
            );

            scrollListenerActive = false;
        }

        if (scrollFrame) {
            cancelAnimationFrame(scrollFrame);
            scrollFrame = null;
        }

        scrollHandler = null;
        scrollContainer = null;
    }

    function resetScrollEffect() {
        if (!backgroundElement) return;

        backgroundElement.style.setProperty(
            '--mi-scroll-blur',
            '0px'
        );

        backgroundElement.style.setProperty(
            '--mi-scroll-dark',
            '0'
        );

        backgroundElement.style.setProperty(
            '--mi-scroll-scale',
            '1'
        );

        backgroundElement.style.setProperty(
            '--mi-scroll-opacity',
            '1'
        );
    }

    function removeFixedBackground() {
        stopSlideshow();
        stopActivityCheck();
        stopScrollEffect();

        invalidateBackgroundRequests();

        if (backgroundElement && backgroundElement.parentNode) {
            backgroundElement.parentNode.removeChild(backgroundElement);
        }

        backgroundElement = null;
        backgroundImage = null;
        backgroundImageNext = null;
        activeCardElement = null;

        activeBackdrops = [];
        slideshowIndex = 0;
        slideshowLoading = false;
    }

    function cleanupActiveCard(invalidateToken) {
        if (invalidateToken !== false) {
            activeRenderToken++;
        }

        currentActiveId = null;

        stopSlideshow();
        stopActivityCheck();
        abortDetailsRequest();

        removeFixedBackground();
    }

    /*
     * BACKGROUND ANIMATION
     */

    function getSlideshowInterval() {
        var interval = parseInt(
            Lampa.Storage.get(
                'mobile_interface_slideshow_time',
                '10000'
            ),
            10
        );

        if (!interval || interval < 1000) {
            interval = 10000;
        }

        return interval;
    }

    function updateBackgroundAnimation() {
        if (!backgroundImage || !backgroundImageNext) return;

        var enabled = !!Lampa.Storage.get(
            'mobile_interface_animation'
        );

        var slideshowEnabled = !!Lampa.Storage.get(
            'mobile_interface_slideshow'
        );

        var duration = slideshowEnabled
            ? getSlideshowInterval() * 2
            : 28000;

        [backgroundImage, backgroundImageNext].forEach(function (img) {
            img.style.setProperty(
                '--mi-kenburns-duration',
                duration + 'ms'
            );

            if (enabled) {
                img.classList.add('mi-kenburns');
            } else {
                img.classList.remove('mi-kenburns');
            }
        });
    }

    function restartImageAnimation(img) {
        if (!img) return;

        img.classList.remove('mi-kenburns');

        if (Lampa.Storage.get('mobile_interface_animation')) {
            void img.offsetWidth;
            img.classList.add('mi-kenburns');
        }
    }

    /*
     * CINEMATIC SCROLL SETTINGS
     */

    function getScrollSettings() {
        var mode = Lampa.Storage.get(
            'mobile_interface_scroll_effect',
            'cinematic'
        );

        var allowed = [
            'cinematic',
            'blur',
            'dark',
            'zoom',
            'fade',
            'off'
        ];

        if (allowed.indexOf(mode) === -1) {
            mode = 'cinematic';
        }

        var strength = parseInt(
            Lampa.Storage.get(
                'mobile_interface_scroll_strength',
                '70'
            ),
            10
        );

        if (isNaN(strength)) strength = 70;

        strength = clamp(strength, 20, 100);

        return {
            mode: mode,
            strength: strength / 100
        };
    }

    /*
     * SCROLL CONTAINER DETECTION
     * MOB_INTERFACE 3.3.2 FIX
     */

    function isScrollableElement(element) {
        if (
            !element ||
            element === document ||
            element === window ||
            element === document.body
        ) {
            return false;
        }

        var maxScroll =
            element.scrollHeight - element.clientHeight;

        if (maxScroll <= 5) return false;

        var style;

        try {
            style = window.getComputedStyle(element);
        } catch (e) {
            return false;
        }

        var overflow = style.overflowY || '';

        var hasOverflow =
            overflow === 'auto' ||
            overflow === 'scroll' ||
            overflow === 'overlay';

        var hasLampaClass =
            element.classList &&
            (
                element.classList.contains('scroll__body') ||
                element.classList.contains('scroll__content') ||
                element.classList.contains('scroll')
            );

        return hasOverflow || hasLampaClass;
    }

    /*
     * Перевірка елемента та всіх його батьків.
     */

    function findScrollableParent(element) {
        var depth = 0;

        while (
            element &&
            element !== document.body &&
            element !== document.documentElement &&
            depth < 30
        ) {
            if (isScrollableElement(element)) {
                return element;
            }

            element = element.parentElement;
            depth++;
        }

        return null;
    }

    /*
     * Пошук контейнера навколо активної картки.
     */

    function findScrollContainer() {
        if (!activeCardElement) return null;

        var container = findScrollableParent(
            activeCardElement
        );

        if (container) return container;

        /*
         * Lampa може використовувати окремий
         * scroll__body поза деревом картки.
         */

        var selectors = [
            '.scroll__body',
            '.scroll__content',
            '.scroll'
        ];

        for (var i = 0; i < selectors.length; i++) {
            var elements = document.querySelectorAll(
                selectors[i]
            );

            for (var j = 0; j < elements.length; j++) {
                var candidate = elements[j];

                if (
                    isScrollableElement(candidate) &&
                    (
                        candidate.contains(activeCardElement) ||
                        activeCardElement.contains(candidate)
                    )
                ) {
                    return candidate;
                }
            }
        }

        /*
         * Пошук найближчого відповідного контейнера.
         */

        var allScrollables = document.querySelectorAll(
            '.scroll__body, .scroll__content, .scroll'
        );

        var bestCandidate = null;
        var bestDistance = Infinity;

        for (var k = 0; k < allScrollables.length; k++) {
            var item = allScrollables[k];

            if (!isScrollableElement(item)) continue;

            if (
                !item.contains(activeCardElement) &&
                !activeCardElement.contains(item)
            ) {
                continue;
            }

            var distance = 0;
            var parent = activeCardElement;

            while (parent && parent !== item) {
                parent = parent.parentElement;
                distance++;
            }

            if (parent === item && distance < bestDistance) {
                bestDistance = distance;
                bestCandidate = item;
            }
        }

        if (bestCandidate) return bestCandidate;

        var scrollingElement =
            document.scrollingElement ||
            document.documentElement;

        if (
            scrollingElement &&
            scrollingElement.scrollHeight >
            scrollingElement.clientHeight + 5
        ) {
            return scrollingElement;
        }

        return null;
    }

    /*
     * Визначення контейнера безпосередньо
     * з події прокручування.
     */

    function getEventScrollContainer(eventTarget) {
        if (
            !eventTarget ||
            eventTarget === document ||
            eventTarget === window
        ) {
            return null;
        }

        var container = findScrollableParent(eventTarget);

        if (container) return container;

        if (isScrollableElement(eventTarget)) {
            return eventTarget;
        }

        return null;
    }

    /*
     * Отримання актуального прогресу прокручування.
     */

    function getScrollProgress(eventTarget) {
        var container = getEventScrollContainer(eventTarget);

        /*
         * Подія прокручування має найвищий пріоритет.
         */

        if (container) {
            scrollContainer = container;
        }

        /*
         * Якщо подія не визначила контейнер,
         * використовуємо збережений.
         */

        if (
            !container &&
            scrollContainer &&
            document.body.contains(scrollContainer) &&
            isScrollableElement(scrollContainer)
        ) {
            container = scrollContainer;
        }

        /*
         * Повторний пошук у DOM.
         */

        if (!container) {
            container = findScrollContainer();
            scrollContainer = container;
        }

        /*
         * Останній резерв — загальна сторінка.
         */

        if (!container) {
            container =
                document.scrollingElement ||
                document.documentElement;
        }

        if (!container) return 0;

        var maxScroll =
            container.scrollHeight - container.clientHeight;

        if (maxScroll <= 5) return 0;

        return clamp(
            container.scrollTop / maxScroll,
            0,
            1
        );
    }

    /*
     * APPLY CINEMATIC SCROLL EFFECT
     */

    function applyScrollEffect(eventTarget) {
        if (!backgroundElement || !activeCardElement) return;

        var options = getScrollSettings();

        if (options.mode === 'off') {
            resetScrollEffect();
            return;
        }

        var rawProgress = getScrollProgress(eventTarget);

        /*
         * Початок ефекту — майже одразу після прокручування.
         * Максимальна інтенсивність — приблизно на 56%.
         */

        var progress = clamp(
            (rawProgress - 0.015) / 0.55,
            0,
            1
        );

        // Плавна крива ефекту.
        progress = progress * progress * (3 - 2 * progress);

        var amount = progress * options.strength;

        var blur = 0;
        var dark = 0;
        var scale = 1;
        var opacity = 1;

        if (
            options.mode === 'cinematic' ||
            options.mode === 'blur'
        ) {
            blur = amount * (
                options.mode === 'cinematic' ? 10 : 13
            );
        }

        if (
            options.mode === 'cinematic' ||
            options.mode === 'dark'
        ) {
            dark = amount * (
                options.mode === 'cinematic' ? 0.68 : 0.82
            );
        }

        if (
            options.mode === 'cinematic' ||
            options.mode === 'zoom'
        ) {
            scale = 1 - amount * 0.055;
        }

        if (options.mode === 'fade') {
            opacity = 1 - amount * 0.9;
        }

        if (options.mode === 'cinematic') {
            opacity = 1 - amount * 0.14;
        }

        backgroundElement.style.setProperty(
            '--mi-scroll-blur',
            blur.toFixed(2) + 'px'
        );

        backgroundElement.style.setProperty(
            '--mi-scroll-dark',
            dark.toFixed(3)
        );

        backgroundElement.style.setProperty(
            '--mi-scroll-scale',
            scale.toFixed(3)
        );

        backgroundElement.style.setProperty(
            '--mi-scroll-opacity',
            opacity.toFixed(3)
        );
    }

    /*
     * SCROLL FRAME SCHEDULER
     */

    function scheduleScrollEffect(eventTarget) {
        if (scrollFrame) return;

        scrollFrame = requestAnimationFrame(function () {
            scrollFrame = null;

            if (
                !backgroundElement ||
                !activeCardElement ||
                !document.body.contains(activeCardElement)
            ) {
                return;
            }

            applyScrollEffect(eventTarget);
        });
    }

    /*
     * START SCROLL LISTENERS
     */

    function startScrollEffect() {
        stopScrollEffect();

        if (!backgroundElement || !activeCardElement) return;

        var options = getScrollSettings();

        if (options.mode === 'off') {
            resetScrollEffect();
            return;
        }

        scrollContainer = findScrollContainer();

        scrollHandler = function (event) {
            var target = event ? event.target : null;

            var detected = getEventScrollContainer(target);

            if (detected) {
                scrollContainer = detected;
            }

            scheduleScrollEffect(target);
        };

        /*
         * Capture ловить прокручування внутрішніх
         * scroll-контейнерів Lampa.
         */

        document.addEventListener(
            'scroll',
            scrollHandler,
            true
        );

        window.addEventListener(
            'scroll',
            scrollHandler,
            { passive: true }
        );

        scrollListenerActive = true;

        resetScrollEffect();

        scheduleScrollEffect();

        /*
         * Повторне визначення контейнера після
         * завершення побудови інтерфейсу.
         */

        [150, 350, 700, 1200, 2000].forEach(function (delay) {
            setTimeout(function () {
                if (
                    !backgroundElement ||
                    !activeCardElement ||
                    !document.body.contains(activeCardElement)
                ) {
                    return;
                }

                var detected = findScrollContainer();

                if (detected) {
                    scrollContainer = detected;
                }

                scheduleScrollEffect();
            }, delay);
        });
    }

    /*
     * REFRESH SCROLL EFFECT
     */

    function refreshScrollEffect() {
        if (!backgroundElement) return;

        var options = getScrollSettings();

        if (options.mode === 'off') {
            stopScrollEffect();
            resetScrollEffect();
            return;
        }

        if (!scrollListenerActive) {
            startScrollEffect();
        } else {
            scrollContainer = findScrollContainer();
            scheduleScrollEffect();
        }
    }

    /*
     * FIXED BACKGROUND
     */

    function createFixedBackground(cardElement) {
        cleanupActiveCard(false);

        activeCardElement = cardElement || null;

        backgroundElement = document.createElement('div');
        backgroundElement.className = 'mi-fixed-background';
        backgroundElement.setAttribute('aria-hidden', 'true');

        backgroundImage = document.createElement('img');
        backgroundImage.className =
            'mi-fixed-background__image visible';

        backgroundImageNext = document.createElement('img');
        backgroundImageNext.className =
            'mi-fixed-background__image';

        var gradient = document.createElement('div');
        gradient.className = 'mi-fixed-background__gradient';

        var scrollOverlay = document.createElement('div');
        scrollOverlay.className =
            'mi-fixed-background__scroll-overlay';

        backgroundElement.appendChild(backgroundImage);
        backgroundElement.appendChild(backgroundImageNext);
        backgroundElement.appendChild(gradient);
        backgroundElement.appendChild(scrollOverlay);

        document.body.appendChild(backgroundElement);

        resetScrollEffect();
        updateBackgroundAnimation();
        startScrollEffect();
        startActivityCheck();
    }

    function setFixedBackground(url, token, callback) {
        if (
            !url ||
            token !== activeRenderToken ||
            !backgroundElement ||
            !backgroundImageNext
        ) {
            if (callback) callback(false);
            return;
        }

        var requestId = ++backgroundRequestId;
        var preload = new Image();

        preload.onload = function () {
            if (
                requestId !== backgroundRequestId ||
                token !== activeRenderToken ||
                !backgroundElement ||
                !document.body.contains(backgroundElement)
            ) {
                if (callback) callback(false);
                return;
            }

            var next = backgroundImageNext;
            var current = backgroundImage;

            next.onload = null;
            next.onerror = null;

            next.src = url;

            restartImageAnimation(next);

            next.classList.add('visible');
            current.classList.remove('visible');

            backgroundImage = next;
            backgroundImageNext = current;

            if (callback) callback(true);
        };

        preload.onerror = function () {
            if (requestId === backgroundRequestId) {
                if (callback) callback(false);
            }
        };

        preload.src = url;
    }

    /*
     * ACTIVITY CHECK
     */

    function checkCardPresence() {
        if (!activeCardElement || !backgroundElement) return;

        if (
            !document.body.contains(activeCardElement) ||
            !activeCardElement.getClientRects().length
        ) {
            cleanupActiveCard(true);
        }
    }

    function checkActiveActivity() {
        if (!activeCardElement || !backgroundElement) return;

        try {
            var active = null;

            if (
                Lampa.Activity &&
                typeof Lampa.Activity.active === 'function'
            ) {
                active = Lampa.Activity.active();
            }

            if (!active) return;

            var component = active.component || '';

            if (
                component &&
                component !== 'full' &&
                component !== 'full_start'
            ) {
                cleanupActiveCard(true);
            }
        } catch (e) {}
    }

    function startActivityCheck() {
        stopActivityCheck();

        if (!activeCardElement || !backgroundElement) return;

        activityCheckTimer = setInterval(function () {
            if (!activeCardElement || !backgroundElement) {
                stopActivityCheck();
                return;
            }

            checkActiveActivity();

            if (backgroundElement) {
                checkCardPresence();
            }
        }, 250);
    }

    /*
     * DOM OBSERVER
     */

    function startDomObserver() {
        if (domObserver || !document.body) return;

        domObserver = new MutationObserver(function () {
            if (
                !activeCardElement ||
                !backgroundElement ||
                cleanupFrame
            ) return;

            cleanupFrame = requestAnimationFrame(function () {
                cleanupFrame = null;
                checkCardPresence();
            });
        });

        domObserver.observe(document.body, {
            childList: true,
            subtree: true,
            attributes: true,
            attributeFilter: ['class', 'style', 'hidden']
        });
    }

    /*
     * SLIDESHOW
     */

    function getBackdropUrl(item) {
        if (!item || !item.file_path) return '';

        return Lampa.TMDB.image(
            '/t/p/' +
            getBackdropQuality() +
            item.file_path
        );
    }

    function startPosterSlideshow(items, token) {
        stopSlideshow();

        activeBackdrops = items || [];
        slideshowIndex = 0;

        updateBackgroundAnimation();

        if (
            !Lampa.Storage.get('mobile_interface_slideshow') ||
            !activeBackdrops ||
            activeBackdrops.length < 2 ||
            token !== activeRenderToken
        ) return;

        var interval = getSlideshowInterval();

        slideshowTimer = setInterval(function () {
            if (
                token !== activeRenderToken ||
                !activeCardElement ||
                !backgroundElement ||
                !document.body.contains(activeCardElement)
            ) {
                stopSlideshow();
                return;
            }

            checkActiveActivity();

            if (!backgroundElement || slideshowLoading) return;

            var nextIndex = (slideshowIndex + 1) %
                activeBackdrops.length;

            var url = getBackdropUrl(
                activeBackdrops[nextIndex]
            );

            if (!url) {
                slideshowIndex = nextIndex;
                return;
            }

            slideshowLoading = true;

            setFixedBackground(url, token, function (success) {
                if (token !== activeRenderToken) return;

                slideshowLoading = false;

                if (success) {
                    slideshowIndex = nextIndex;
                }
            });

        }, interval);
    }

    function restartActiveSlideshow() {
        if (!activeCardElement || !backgroundElement) return;

        updateBackgroundAnimation();

        startPosterSlideshow(
            activeBackdrops,
            activeRenderToken
        );

        if (activeBackdrops.length) {
            var url = getBackdropUrl(activeBackdrops[slideshowIndex]);

            if (url) {
                setFixedBackground(url, activeRenderToken);
            }
        }
    }

    /*
     * IMAGE ANALYSIS
     */

    function isImageDark(src, callback) {
        var img = new Image();

        img.crossOrigin = 'Anonymous';

        img.onload = function () {
            try {
                var canvas = document.createElement('canvas');
                var ctx = canvas.getContext('2d');

                canvas.width = canvas.height = 40;

                ctx.drawImage(img, 0, 0, 40, 40);

                var pixels = ctx.getImageData(
                    0, 0, 40, 40
                ).data;

                var total = 0;
                var count = 0;
                var hasColor = false;

                for (var i = 0; i < pixels.length; i += 4) {
                    if (pixels[i + 3] < 50) continue;

                    var r = pixels[i];
                    var g = pixels[i + 1];
                    var b = pixels[i + 2];

                    total += (
                        r * 299 +
                        g * 587 +
                        b * 114
                    ) / 1000;

                    count++;

                    if (
                        Math.max(r, g, b) -
                        Math.min(r, g, b) > 30
                    ) {
                        hasColor = true;
                    }
                }

                callback(
                    count > 0 &&
                    total / count < 110 &&
                    !hasColor
                );
            } catch (e) {
                callback(false);
            }
        };

        img.onerror = function () {
            callback(false);
        };

        img.src = src;
    }

    /*
     * DYNAMIC TITLE LOGO
     */

    function restoreTitleText($title, fallbackText) {
        if (!$title || !$title.length) return;

        var text = fallbackText || '';

        if (!text) {
            text = $title.attr('data-mi-title') || '';
        }

        $title
            .removeClass('mi-logo-wide mi-logo-tall mi-logo-standard')
            .addClass('mi-title-text-mode')
            .empty();

        $('<span class="mi-title-fallback"></span>')
            .text(text)
            .appendTo($title);
    }

    function detectLogoShape(img, $title) {
        if (!img || !img.naturalWidth || !img.naturalHeight) return;

        var ratio = img.naturalWidth / img.naturalHeight;

        $title.removeClass(
            'mi-logo-wide mi-logo-tall mi-logo-standard'
        );

        if (ratio >= 2.35) {
            $title.addClass('mi-logo-wide');
        } else if (ratio <= 0.82) {
            $title.addClass('mi-logo-tall');
        } else {
            $title.addClass('mi-logo-standard');
        }

        $title.removeClass('mi-title-text-mode');
    }

    function applyTitleLogo(data, movie, $render, token) {
        var $title = $render.find(
            '.full-start-new__title'
        ).first();

        if (!$title.length) return;

        var fallbackText = movie.title ||
            movie.name ||
            movie.original_title ||
            movie.original_name ||
            '';

        $title.attr('data-mi-title', fallbackText);

        var logos = data.images && data.images.logos
            ? data.images.logos
            : [];

        if (!logos.length) {
            restoreTitleText($title, fallbackText);
            return;
        }

        var language = Lampa.Storage.get('language') || 'uk';

        var logo =
            logos.filter(function (item) {
                return item.iso_639_1 === language;
            })[0] ||
            logos.filter(function (item) {
                return item.iso_639_1 === 'uk';
            })[0] ||
            logos.filter(function (item) {
                return item.iso_639_1 === 'en';
            })[0] ||
            logos.filter(function (item) {
                return item.iso_639_1 === null;
            })[0] ||
            logos[0];

        if (!logo || !logo.file_path) {
            restoreTitleText($title, fallbackText);
            return;
        }

        var logoUrl = Lampa.TMDB.image(
            '/t/p/' +
            getTitleLogoQuality() +
            logo.file_path.replace('.svg', '.png')
        );

        var image = new Image();

        image.onload = function () {
            if (!isRenderValid($render, token)) return;

            var $img = $('<img>')
                .attr('src', logoUrl)
                .attr('alt', fallbackText);

            $img.on('load', function () {
                if (!isRenderValid($render, token)) return;

                detectLogoShape(this, $title);
            });

            $title
                .removeClass('mi-title-text-mode')
                .empty()
                .append($img);

            if ($img[0].complete) {
                detectLogoShape($img[0], $title);
            }
        };

        image.onerror = function () {
            if (token !== activeRenderToken) return;

            restoreTitleText($title, fallbackText);
        };

        image.src = logoUrl;
    }

    /*
     * STUDIO LOGOS
     */

    function chooseStudio(data, movie) {
        var isTv = !!(movie.name || movie.first_air_date);

        var primary = isTv
            ? (data.networks || [])
            : (data.production_companies || []);

        var secondary = isTv
            ? (data.production_companies || [])
            : (data.networks || []);

        var candidates = primary.concat(secondary);

        candidates = candidates.filter(function (item) {
            return item && item.logo_path;
        });

        if (!candidates.length) return null;

        return candidates[0];
    }

    function applyStudioLogo(data, movie, $render, token) {
        $render.find('.studio-header-brand').remove();

        if (!Lampa.Storage.get('mobile_interface_studios')) {
            return;
        }

        var studio = chooseStudio(data, movie);

        if (!studio || !studio.logo_path) return;

        var studioUrl = Lampa.TMDB.image(
            '/t/p/w200' + studio.logo_path
        );

        var $brand = $('<div class="studio-header-brand"></div>');

        var $img = $('<img>')
            .attr('src', studioUrl)
            .attr('alt', studio.name || '')
            .attr('loading', 'eager');

        $brand.append($img);

        $img.on('error', function () {
            if (token === activeRenderToken) {
                $brand.remove();
            }
        });

        isImageDark(studioUrl, function (dark) {
            if (
                token !== activeRenderToken ||
                !$render[0] ||
                !document.body.contains($render[0]) ||
                !$img[0] ||
                !$img[0].isConnected
            ) return;

            if (dark) {
                $img.addClass('is-dark-logo');
            }
        });

        var $title = $render.find(
            '.full-start-new__title'
        ).first();

        if ($title.length) {
            $title.before($brand);
        }
    }

    /*
     * METADATA
     */

    function hideDuplicateHeaderMetadata($render) {
        var $right = $render.find(
            '.full-start-new__right'
        ).first();

        if (!$right.length) return;

        var title = $right.find(
            '.full-start-new__title'
        ).first()[0];

        if (!title) return;

        $right.children().each(function () {
            var el = this;

            if (
                el === title ||
                el.classList.contains('plugin-meta-row') ||
                el.classList.contains('full-start-new__tagline') ||
                el.classList.contains('full-start-new__buttons') ||
                el.classList.contains('studio-header-brand')
            ) return;

            if (el.querySelector(
                '.full-start-new__title, .full-start-new__buttons'
            )) return;

            var text = (el.textContent || '')
                .replace(/\s+/g, ' ')
                .trim();

            if (
                text.length < 3 ||
                text.length > 90 ||
                !/\b(?:19|20)\d{2}\b/.test(text)
            ) return;

            if (el.compareDocumentPosition(title) & 4) {
                el.classList.add('mi330-header-meta-hidden');
            }
        });
    }

    function formatTime(mins) {
        if (!mins) return '';

        var h = Math.floor(mins / 60);
        var m = mins % 60;

        if (h && m) return h + ' год ' + m + ' хв';
        if (h) return h + ' год';

        return m + ' хв';
    }

    function renderMeta(container, event) {
        container.find('.plugin-meta-row').remove();

        var movie = event.data.movie || {};
        var $meta = $('<div class="plugin-meta-row"></div>');

        function addText(value) {
            if (
                value === undefined ||
                value === null ||
                value === ''
            ) return;

            if ($meta.children().length) {
                $meta.append(
                    '<span class="info-separator">•</span>'
                );
            }

            $('<div class="info-text-item"></div>')
                .text(String(value))
                .appendTo($meta);
        }

        var date = movie.release_date ||
            movie.first_air_date || '';

        addText(date ? date.substring(0, 4) : '');

        var country = '';

        if (
            movie.production_countries &&
            movie.production_countries.length
        ) {
            country = movie.production_countries[0].name ||
                movie.production_countries[0].iso_3166_1 || '';
        } else if (
            movie.origin_country &&
            movie.origin_country.length
        ) {
            country = movie.origin_country[0];
        }

        addText(country);

        var runtime = movie.runtime || (
            movie.episode_run_time &&
            movie.episode_run_time.length
                ? movie.episode_run_time[0]
                : 0
        );

        if (runtime) addText(formatTime(runtime));

        if (movie.genres && movie.genres.length) {
            addText(
                movie.genres.slice(0, 2).map(function (genre) {
                    return genre.name || '';
                }).filter(Boolean).join(', ')
            );
        }

        var $card = container.closest('.full-start-new');
        var $rates = $card.find('.full-start__rates').first();

        if (!$rates.length) {
            var $native = $card.find(
                '.rate--tmdb, .rate--imdb, .rate--kp'
            );

            if ($native.length) {
                $rates = $('<div class="full-start__rates"></div>');

                $native.each(function () {
                    $rates.append(this);
                });
            }
        }

        if ($rates.length) {
            if ($meta.children().length) {
                $meta.append(
                    '<span class="info-separator">•</span>'
                );
            }

            $rates.appendTo($meta);
        }

        container.append($meta);
    }

    /*
     * MOVIE DETAILS
     */

    function applyMovieDetailsData(data, movie, $render, token) {
        if (!isRenderValid($render, token)) return;

        applyTitleLogo(data, movie, $render, token);
        applyStudioLogo(data, movie, $render, token);

        if (data.images && data.images.backdrops) {
            var backdrops = data.images.backdrops.filter(
                function (item) {
                    return item.aspect_ratio > 1.5 &&
                        (!item.iso_639_1 ||
                         item.iso_639_1 === 'xx');
                }
            );

            if (!backdrops.length) {
                backdrops = data.images.backdrops.filter(
                    function (item) {
                        return item.aspect_ratio > 1.5;
                    }
                );
            }

            if (backdrops.length) {
                backdrops.sort(function (a, b) {
                    return (b.vote_average || 0) -
                        (a.vote_average || 0);
                });

                backdrops = backdrops.slice(0, 15);

                setFixedBackground(
                    getBackdropUrl(backdrops[0]),
                    token
                );

                startPosterSlideshow(backdrops, token);
            }
        }

        hideDuplicateHeaderMetadata($render);
    }

    function loadMovieDetails(movie, $render, token) {
        var id = movie.id;

        var type = (movie.name || movie.first_air_date)
            ? 'tv'
            : 'movie';

        var key = type + ':' + id;

        currentActiveId = key;

        abortDetailsRequest();

        if (detailsCache[key]) {
            applyMovieDetailsData(
                detailsCache[key],
                movie,
                $render,
                token
            );

            return;
        }

        var request = $.ajax({
            url: 'https://api.themoviedb.org/3/' +
                type +
                '/' +
                id +
                '?api_key=' +
                Lampa.TMDB.key() +
                '&append_to_response=images&include_image_language=uk,en,null',

            type: 'GET',
            dataType: 'json',
            timeout: 12000,

            success: function (data) {
                if (
                    !data ||
                    token !== activeRenderToken ||
                    currentActiveId !== key
                ) return;

                detailsCache[key] = data;

                var keys = Object.keys(detailsCache);

                if (keys.length > 100) {
                    delete detailsCache[keys[0]];
                }

                applyMovieDetailsData(
                    data,
                    movie,
                    $render,
                    token
                );
            },

            error: function () {}
        });

        activeDetailsRequest = request;

        request.always(function () {
            if (activeDetailsRequest === request) {
                activeDetailsRequest = null;
            }
        });
    }

    /*
     * THEME CLASS
     */

    function applyThemeToCard(card) {
        if (!card) return;

        card.setAttribute(
            'data-mi-theme',
            getTheme()
        );
    }

    function refreshActiveTheme() {
        if (activeCardElement) {
            applyThemeToCard(activeCardElement);
        }

        applyStyles();
    }

    /*
     * STYLES
     */

    function applyStyles() {
        var style = document.getElementById(
            'mobile-interface-styles'
        );

        if (!style) {
            style = document.createElement('style');
            style.id = 'mobile-interface-styles';
            document.head.appendChild(style);
        }

        var uiAnim = Lampa.Storage.get(
            'mobile_interface_ui_anim'
        );

        var effect = Lampa.Storage.get(
            'mobile_interface_ui_anim_effect',
            'cinematic'
        );

        var logoHeight = Lampa.Storage.get(
            'mobile_interface_logo_size_v2',
            '125'
        );

        var showTagline = Lampa.Storage.get(
            'mobile_interface_show_tagline'
        );

        var gap = Lampa.Storage.get(
            'mobile_interface_blocks_gap',
            '8px'
        );

        var ratingSize = Lampa.Storage.get(
            'mobile_interface_ratings_size',
            '0.45em'
        );

        var effects = [
            'fluid',
            'cyber',
            'cinematic',
            'elastic',
            'minimal'
        ];

        if (effects.indexOf(effect) === -1) {
            effect = 'cinematic';
        }

        var timing = effect === 'elastic'
            ? 'cubic-bezier(0.34,1.56,0.64,1)'
            : 'cubic-bezier(0.16,1,0.3,1)';

        var enter = uiAnim
            ? 'animation:anim_' + effect + ' .8s ' +
              timing + ' both;'
            : '';

        var css = '';

        css += '@keyframes kenBurnsEffect{0%{transform:scale(1)}50%{transform:scale(1.075)}100%{transform:scale(1)}}';

        css += '@keyframes anim_fluid{0%{opacity:0;transform:translate3d(0,22px,0) scale(.97);filter:blur(7px)}100%{opacity:1;transform:none;filter:blur(0)}}';

        css += '@keyframes anim_cyber{0%{opacity:0;transform:translate3d(-24px,0,0);filter:brightness(1.4)}100%{opacity:1;transform:none;filter:brightness(1)}}';

        css += '@keyframes anim_cinematic{0%{opacity:0;transform:translate3d(0,18px,0) scale(1.025);filter:blur(6px)}100%{opacity:1;transform:none;filter:blur(0)}}';

        css += '@keyframes anim_elastic{0%{opacity:0;transform:scale(.88)}75%{opacity:1;transform:scale(1.025)}100%{opacity:1;transform:scale(1)}}';

        css += '@keyframes anim_minimal{0%{opacity:0;transform:translateY(9px)}100%{opacity:1;transform:translateY(0)}}';

        /*
         * BASE MOBILE LAYOUT
         */

        css += '@media screen and (max-width:600px){';

        css += '.mi-fixed-background{position:fixed!important;inset:0!important;width:100%!important;height:100vh!important;height:100dvh!important;overflow:hidden!important;pointer-events:none!important;z-index:0!important;background:#050608!important;--mi-scroll-blur:0px;--mi-scroll-dark:0;--mi-scroll-scale:1;--mi-scroll-opacity:1;}';

        /*
         * UPDATED BACKGROUND IMAGE
         * Scroll blur + scale + opacity
         */

        css += '.mi-fixed-background__image{position:absolute!important;inset:-12px!important;width:calc(100% + 24px)!important;height:calc(100% + 24px)!important;object-fit:cover!important;object-position:center center!important;opacity:0;transition:opacity 1.6s cubic-bezier(.22,.61,.36,1),filter .18s linear,scale .18s linear!important;filter:blur(var(--mi-scroll-blur,0px)) saturate(1.07) contrast(1.05)!important;scale:var(--mi-scroll-scale,1);will-change:opacity,filter,scale;}';

        css += '.mi-fixed-background__image.mi-kenburns{animation:kenBurnsEffect var(--mi-kenburns-duration,28s) ease-in-out infinite;}';

        css += '.mi-fixed-background__image.visible{opacity:var(--mi-scroll-opacity,1)!important;}';

        /*
         * ADAPTIVE BACKGROUND CROPPING
         */

        css += '.mi-fixed-background__image{object-position:center 35%!important;}';

        css += '@media (max-aspect-ratio:3/5){.mi-fixed-background__image{object-position:center 30%!important;transform-origin:center 35%;}}';

        css += '@media (min-aspect-ratio:3/5) and (max-aspect-ratio:4/5){.mi-fixed-background__image{object-position:center 38%!important;}}';

        css += '@media (min-aspect-ratio:4/5) and (max-aspect-ratio:1/1){.mi-fixed-background__image{object-position:center 42%!important;}}';

        css += '@media (min-aspect-ratio:1/1){.mi-fixed-background__image{object-position:center center!important;}}';

        css += '@media (min-width:430px) and (max-width:600px){.mi-fixed-background__image{object-position:center 40%!important;}}';

        /*
         * GRADIENT
         */

        css += '.mi-fixed-background__gradient{position:absolute;inset:0;z-index:2;pointer-events:none;background:linear-gradient(180deg,rgba(5,7,11,.18) 0%,rgba(5,7,11,.08) 18%,rgba(5,7,11,.12) 34%,rgba(5,7,11,.30) 49%,rgba(5,7,11,.66) 68%,rgba(5,7,11,.91) 85%,#050608 100%),radial-gradient(ellipse at 50% 40%,rgba(5,7,11,0) 0%,rgba(5,7,11,.12) 56%,rgba(5,7,11,.42) 100%);}';

        /*
         * SCROLL OVERLAY
         */

        css += '.mi-fixed-background__scroll-overlay{position:absolute;inset:0;z-index:3;pointer-events:none;background:#000;opacity:var(--mi-scroll-dark,0);transition:opacity .18s linear;}';

        /*
         * CARD BASE
         */

        css += '.full-start-new{position:relative!important;z-index:1!important;isolation:isolate;background:transparent!important;}';

        css += '.full-start-new .full-start__reactions,.full-start-new [class*="reactions"]{display:none!important;}';

        css += '.full-start-new .mi330-header-meta-hidden{display:none!important;}';

        css += '.full-start-new .full-start__age,.full-start-new .full-start-new__age,.full-start-new [class*="age"],.full-start-new [class*="pg"]{display:none!important;}';

        css += '.full-start-new .full-start-new__status,.full-start-new .full-start__status,.full-start-new .full-start-new__details,.full-start-new .full-start__info{display:none!important;}';

        css += '.full-start-new .full-start-new__poster{position:relative!important;height:62vh!important;height:62dvh!important;min-height:370px;overflow:hidden!important;background:transparent!important;z-index:1!important;}';

        css += '.full-start-new .full-start-new__poster img{opacity:0!important;visibility:hidden!important;}';

        css += '.full-start-new .full-start-new__poster:after{display:none!important;}';

        css += '.full-start-new .full-start-new__right{position:relative!important;z-index:3!important;display:flex!important;flex-direction:column!important;align-items:center!important;gap:' + gap + '!important;padding:0 14px!important;margin-top:-168px!important;background:transparent!important;}';

        /*
         * STUDIO LOGO
         */

        css += '.full-start-new .studio-header-brand{' + enter + 'animation-delay:.04s;order:1;width:100%;display:flex;justify-content:center;align-items:center;margin:0 0 2px!important;min-height:24px;}';

        css += '.full-start-new .studio-header-brand img{display:block;height:auto!important;width:auto!important;max-height:23px!important;max-width:145px!important;object-fit:contain!important;opacity:.96;filter:drop-shadow(0 2px 7px rgba(0,0,0,.95)) drop-shadow(0 0 3px rgba(255,255,255,.12));}';

        css += '.full-start-new .studio-header-brand img.is-dark-logo{filter:brightness(0) invert(1) drop-shadow(0 2px 7px rgba(0,0,0,.9))!important;}';

        /*
         * DYNAMIC TITLE LOGO
         */

        css += '.full-start-new .full-start-new__title{' + enter + 'animation-delay:.1s;order:2;width:100%!important;min-height:60px;display:flex!important;justify-content:center!important;align-items:center!important;margin:0!important;overflow:visible!important;text-align:center!important;transition:margin .35s ease,min-height .35s ease;}';

        css += '.full-start-new .full-start-new__title img{display:block;height:auto!important;max-height:' + logoHeight + 'px!important;width:auto!important;max-width:90vw!important;object-fit:contain!important;filter:drop-shadow(0 5px 18px rgba(0,0,0,.95)) drop-shadow(0 0 12px rgba(255,255,255,.08));margin:0 auto!important;transition:all .35s ease;}';

        css += '.full-start-new .full-start-new__title.mi-logo-wide{min-height:76px;margin-top:7px!important;margin-bottom:1px!important;}';

        css += '.full-start-new .full-start-new__title.mi-logo-wide img{max-width:94vw!important;max-height:' + logoHeight + 'px!important;}';

        css += '.full-start-new .full-start-new__title.mi-logo-tall{min-height:105px;margin-top:-8px!important;margin-bottom:0!important;}';

        css += '.full-start-new .full-start-new__title.mi-logo-tall img{max-height:calc(' + logoHeight + 'px * 1.18)!important;max-width:68vw!important;}';

        css += '.full-start-new .full-start-new__title.mi-logo-standard{min-height:65px;margin-top:0!important;}';

        /*
         * FALLBACK TITLE
         */

        css += '.full-start-new .mi-title-fallback{display:block;width:100%;font-size:27px!important;line-height:1.13!important;font-weight:800!important;letter-spacing:.015em;text-align:center!important;text-transform:uppercase!important;color:#fff!important;text-shadow:0 3px 15px rgba(0,0,0,.95),0 1px 3px rgba(0,0,0,.9);padding:5px 8px;box-sizing:border-box;overflow-wrap:anywhere;}';

        /*
         * TAGLINE
         */

        css += '.full-start-new .full-start-new__tagline{' + enter + 'animation-delay:.17s;order:3;display:' + (showTagline ? 'block' : 'none') + '!important;max-width:90%;margin:1px 0 2px!important;text-align:center!important;font-family:Georgia,serif!important;font-size:.91em!important;line-height:1.5!important;font-style:italic!important;font-weight:400!important;letter-spacing:.025em;color:rgba(255,255,255,.82)!important;text-shadow:0 2px 12px rgba(0,0,0,.95);}';

        /*
         * METADATA
         */

        css += '.full-start-new .plugin-meta-row{' + enter + 'animation-delay:.23s;order:4;width:100%;display:flex;justify-content:center;align-items:center;flex-wrap:wrap;gap:7px 9px;margin:4px 0 0!important;padding:3px 0;box-sizing:border-box;background:transparent!important;border:none!important;box-shadow:none!important;font-family:Inter,-apple-system,system-ui,sans-serif;font-size:calc(' + ratingSize + ' * 2.25);line-height:1.5;color:rgba(255,255,255,.94);text-shadow:0 1px 6px rgba(0,0,0,.95);}';

        css += '.full-start-new .plugin-meta-row .info-text-item{font-size:.88em;font-weight:500;text-align:center;letter-spacing:.025em;opacity:.96;}';

        css += '.full-start-new .plugin-meta-row .info-separator{display:inline-block;width:1px;height:11px;background:rgba(255,255,255,.42);margin:0 1px;font-size:0;}';

        css += '.full-start-new .plugin-meta-row .full-start__rates{display:inline-flex!important;align-items:center;justify-content:center;gap:9px;margin:0!important;padding:0!important;background:none!important;}';

        css += '.full-start-new .plugin-meta-row .rate--tmdb,.full-start-new .plugin-meta-row .rate--imdb,.full-start-new .plugin-meta-row .rate--kp{display:inline-flex!important;align-items:center;margin:0!important;padding:0!important;font-size:.9em!important;white-space:nowrap!important;}';

        /*
         * BUTTONS
         */

        css += '.full-start-new .full-start-new__buttons{' + enter + 'animation-delay:.31s;order:6;display:flex!important;justify-content:space-around!important;align-items:center!important;gap:7px;width:100%!important;padding:3px 0 0!important;box-sizing:border-box!important;margin:7px 0 0!important;background:transparent!important;border:none!important;box-shadow:none!important;}';

        css += '.full-start-new .full-start__button{position:relative;overflow:hidden;background:transparent!important;border:1px solid transparent!important;border-radius:12px!important;box-shadow:none!important;display:flex!important;flex-direction:column!important;align-items:center!important;justify-content:center!important;flex:1 1 0!important;min-width:0!important;min-height:54px;padding:8px 2px!important;transition:transform .22s ease,opacity .22s ease;opacity:.9;}';

        css += '.full-start-new .full-start__button:before{display:none!important;content:none!important;}';

        css += '.full-start-new .full-start__button:active{transform:scale(.94);background:rgba(255,255,255,.075)!important;opacity:1;}';

        css += '.full-start-new .full-start__button svg,.full-start-new .full-start__button img{position:relative;z-index:1;width:22px!important;height:22px!important;margin:0 0 5px!important;fill:#fff!important;filter:drop-shadow(0 2px 5px rgba(0,0,0,.65));}';

        css += '.full-start-new .full-start__button span{position:relative;z-index:1;font-size:8px!important;line-height:1.2!important;text-transform:uppercase!important;opacity:.8!important;font-weight:650;letter-spacing:.065em;text-shadow:0 1px 5px rgba(0,0,0,.8);}';

        /*
         * THEME: NETFLIX
         */

        css += '.full-start-new[data-mi-theme="netflix"] .full-start-new__right{gap:6px!important;margin-top:-145px!important;padding-left:18px!important;padding-right:18px!important;}';

        css += '.full-start-new[data-mi-theme="netflix"] .full-start-new__title{min-height:58px;margin-top:0!important;}';

        css += '.full-start-new[data-mi-theme="netflix"] .full-start-new__title img{max-width:84vw!important;max-height:' + Math.min(parseInt(logoHeight, 10) || 125, 145) + 'px!important;}';

        css += '.full-start-new[data-mi-theme="netflix"] .plugin-meta-row{margin-top:7px!important;gap:6px 8px;font-size:calc(' + ratingSize + ' * 2.35);}';

        css += '.full-start-new[data-mi-theme="netflix"] .full-start-new__buttons{margin-top:10px!important;gap:9px;}';

        css += '.full-start-new[data-mi-theme="netflix"] .full-start__button{background:rgba(255,255,255,.10)!important;border:1px solid rgba(255,255,255,.12)!important;border-radius:8px!important;backdrop-filter:blur(8px);min-height:58px;}';

        css += '.full-start-new[data-mi-theme="netflix"] .full-start__button:first-child{background:rgba(255,255,255,.94)!important;color:#111!important;}';

        css += '.full-start-new[data-mi-theme="netflix"] .full-start__button:first-child svg{filter:none!important;fill:#111!important;}';

        css += '.full-start-new[data-mi-theme="netflix"] .full-start__button:first-child span{color:#111!important;text-shadow:none!important;opacity:1!important;}';

        /*
         * THEME: MINIMAL
         */

        css += '.full-start-new[data-mi-theme="minimal"] .full-start-new__right{gap:5px!important;margin-top:-155px!important;}';

        css += '.full-start-new[data-mi-theme="minimal"] .full-start-new__title{min-height:54px;}';

        css += '.full-start-new[data-mi-theme="minimal"] .full-start-new__title img{max-height:calc(' + logoHeight + 'px * .85)!important;filter:drop-shadow(0 3px 10px rgba(0,0,0,.8));}';

        css += '.full-start-new[data-mi-theme="minimal"] .studio-header-brand img{max-height:19px!important;opacity:.82;}';

        css += '.full-start-new[data-mi-theme="minimal"] .plugin-meta-row{opacity:.82;font-size:calc(' + ratingSize + ' * 2.05);margin-top:2px!important;}';

        css += '.full-start-new[data-mi-theme="minimal"] .full-start-new__buttons{margin-top:3px!important;}';

        css += '.full-start-new[data-mi-theme="minimal"] .full-start__button{min-height:48px;opacity:.78;}';

        /*
         * THEME: CLASSIC
         */

        css += '.full-start-new[data-mi-theme="classic"] .full-start-new__right{gap:9px!important;margin-top:-130px!important;}';

        css += '.full-start-new[data-mi-theme="classic"] .full-start-new__title{min-height:65px;}';

        css += '.full-start-new[data-mi-theme="classic"] .full-start-new__title img{max-height:' + logoHeight + 'px!important;max-width:86vw!important;}';

        css += '.full-start-new[data-mi-theme="classic"] .full-start-new__buttons{justify-content:center!important;gap:9px!important;}';

        css += '.full-start-new[data-mi-theme="classic"] .full-start__button{background:rgba(0,0,0,.12)!important;border:1px solid rgba(255,255,255,.10)!important;border-radius:10px!important;}';

        css += '.full-start-new[data-mi-theme="classic"] .mi-fixed-background__gradient{opacity:.92;}';

        /*
         * RESPONSIVE HEIGHTS
         */

        css += '@media (max-height:700px){.full-start-new .full-start-new__poster{height:56vh!important;height:56dvh!important;min-height:310px;}.full-start-new .full-start-new__right{margin-top:-145px!important;}}';

        css += '@media (min-height:850px) and (max-width:600px){.full-start-new .full-start-new__poster{height:65vh!important;height:65dvh!important;min-height:440px;}.full-start-new .full-start-new__right{margin-top:-180px!important;}}';

        css += '@media (max-width:360px){.full-start-new .full-start-new__right{padding-left:9px!important;padding-right:9px!important;}.full-start-new .full-start-new__title img{max-width:88vw!important;}.full-start-new .mi-title-fallback{font-size:23px!important;}.full-start-new .full-start__button span{font-size:7px!important;}}';

        css += '}';

        /*
         * REDUCED MOTION
         */

        css += '@media (prefers-reduced-motion:reduce){.mi-fixed-background__image,.full-start-new *{animation-duration:.01ms!important;animation-iteration-count:1!important;transition-duration:.01ms!important;}}';

        style.textContent = css;

        updateBackgroundAnimation();
    }

    /*
     * INITIALIZATION
     */

    function init() {
        startDomObserver();

        Lampa.Listener.follow('activity', function () {
            checkActiveActivity();

            setTimeout(function () {
                checkActiveActivity();
            }, 100);
        });

        Lampa.Listener.follow('full', function (event) {
            if (
                event.type === 'destroy' ||
                event.type === 'onBeforeDestroy'
            ) {
                cleanupActiveCard(true);
                return;
            }

            if (
                !isMobile() ||
                (event.type !== 'complite' &&
                 event.type !== 'complete')
            ) return;

            if (
                !event.data ||
                !event.data.movie ||
                !event.object ||
                !event.object.activity
            ) return;

            var token = ++activeRenderToken;

            var movie = event.data.movie;
            var $render = event.object.activity.render();

            if (!$render || !$render.length) {
                cleanupActiveCard(false);
                return;
            }

            var card = $render.find(
                '.full-start-new'
            ).first()[0] ||
                ($render.hasClass('full-start-new')
                    ? $render[0]
                    : $render[0]);

            createFixedBackground(card);
            applyThemeToCard(card);

            if (window.lampa_settings) {
                window.lampa_settings.blur_poster = false;
            }

            renderMeta(
                $render.find('.full-start-new__right'),
                event
            );

            hideDuplicateHeaderMetadata($render);

            loadMovieDetails(movie, $render, token);
        });
    }

    /*
     * SETTINGS
     */

    function setupSettings() {
        Lampa.SettingsApi.addComponent({
            component: 'mobile_interface',
            name: 'Мобільний інтерфейс',
            icon: '<svg height="36" viewBox="0 0 24 24" width="36" xmlns="http://www.w3.org/2000/svg"><path d="M17 1.01L7 1c-1.1 0-2 .9-2 2v18c0 1.1.9 2 2 2h10c1.1 0 2-.9 2-2V3c0-1.1-.9-1.99-2-1.99zM17 19H7V5h10v14z" fill="white"/></svg>'
        });

        function add(name, type, values, label, callback) {
            var item = settings.filter(function (x) {
                return x.id === name;
            })[0];

            if (!item) return;

            var param = {
                name: name,
                type: type,
                default: item.value
            };

            if (values) {
                param.values = values;
            }

            Lampa.SettingsApi.addParam({
                component: 'mobile_interface',
                param: param,
                field: {
                    name: label
                },
                onChange: callback || applyStyles
            });
        }

        add(
            'mobile_interface_theme',
            'select',
            {
                cinematic: 'Cinematic — кінематографічний',
                netflix: 'Netflix — преміальний',
                minimal: 'Minimal — мінімалістичний',
                classic: 'Classic — класичний'
            },
            'Режим оформлення картки',
            refreshActiveTheme
        );

        add(
            'mobile_interface_animation',
            'trigger',
            null,
            'Зум-ефект фону (Ken Burns)',
            function () {
                applyStyles();
                updateBackgroundAnimation();
            }
        );

        add(
            'mobile_interface_ui_anim',
            'trigger',
            null,
            'Плавна анімація появи елементів'
        );

        add(
            'mobile_interface_ui_anim_effect',
            'select',
            {
                fluid: 'Apple Fluid',
                cyber: 'Cyber Neon',
                cinematic: 'Cinematic Depth',
                elastic: 'Elastic Spring',
                minimal: 'Minimal Fade'
            },
            'Стиль анімації появи'
        );

        add(
            'mobile_interface_slideshow',
            'trigger',
            null,
            'Автозміна фонових кадрів',
            restartActiveSlideshow
        );

        add(
            'mobile_interface_slideshow_time',
            'select',
            {
                '10000': '10 сек',
                '15000': '15 сек',
                '20000': '20 сек'
            },
            'Інтервал зміни фону',
            restartActiveSlideshow
        );

        add(
            'mobile_interface_slideshow_quality',
            'select',
            {
                w500: '500 px — економна',
                w780: '780 px — стандартна',
                w1280: '1280 px — висока',
                original: 'Original — максимальна'
            },
            'Якість фонового зображення',
            restartActiveSlideshow
        );

        add(
            'mobile_interface_logo_quality',
            'select',
            {
                w300: '300 px — економна',
                w500: '500 px — стандартна',
                w780: '780 px — висока',
                original: 'Original — максимальна'
            },
            'Якість логотипа назви фільму',
            function () {}
        );

        add(
            'mobile_interface_logo_size_v2',
            'select',
            {
                '125': 'Малий',
                '150': 'Середній',
                '180': 'Стандартний',
                '210': 'Великий'
            },
            'Висота логотипу тайтлу',
            applyStyles
        );

        add(
            'mobile_interface_show_tagline',
            'trigger',
            null,
            'Відображати слоган'
        );

        add(
            'mobile_interface_blocks_gap',
            'select',
            {
                '8px': 'Компактний',
                '12px': 'Стандартний',
                '18px': 'Просторий',
                '24px': 'Панорамний'
            },
            'Відступи між блоками'
        );

        add(
            'mobile_interface_ratings_size',
            'select',
            {
                '0.4em': 'Дрібний',
                '0.45em': 'Звичайний',
                '0.5em': 'Великий',
                '0.55em': 'Дуже великий'
            },
            'Розмір шрифту інфо-блоків'
        );

        add(
            'mobile_interface_studios',
            'trigger',
            null,
            'Показувати логотип студії',
            function () {
                applyStyles();
            }
        );

        /*
         * CINEMATIC SCROLL SETTINGS
         */

        add(
            'mobile_interface_scroll_effect',
            'select',
            {
                cinematic: 'Cinematic — blur + затемнення + зменшення',
                blur: 'Blur — тільки розмиття',
                dark: 'Dark — тільки затемнення',
                zoom: 'Zoom — тільки зменшення',
                fade: 'Fade — поступове зникнення',
                off: 'Off — вимкнено'
            },
            'Ефект фону під час прокручування',
            refreshScrollEffect
        );

        add(
            'mobile_interface_scroll_strength',
            'select',
            {
                '20': '20% — дуже слабкий',
                '40': '40% — слабкий',
                '55': '55% — помірний',
                '70': '70% — рекомендований',
                '85': '85% — сильний',
                '100': '100% — максимальний'
            },
            'Інтенсивність ефекту прокручування',
            refreshScrollEffect
        );
    }

    /*
     * START
     */

    function startPlugin() {
        if (started) return;

        started = true;

        applyStyles();
        setupSettings();
        init();

        console.log(
            '[MOB_INTERFACE] 3.3.2 Premium Experience initialized'
        );
    }

    if (window.appready) {
        startPlugin();
    } else {
        Lampa.Listener.follow('app', function (event) {
            if (event.type === 'ready') {
                startPlugin();
            }
        });
    }

})();
