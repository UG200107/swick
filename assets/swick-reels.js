/**
 * <swick-reels>: plays the reels strip's muted, looping videos only while they are on screen.
 *
 * - Video sources start with preload="none"; a reel switches to preload="auto" once it is
 *   within ~one screen of the viewport.
 * - A reel plays while at least half of it is visible and the tab is visible, and pauses
 *   otherwise. Pressing pause keeps it paused until the shopper presses play again.
 * - Under prefers-reduced-motion nothing autoplays: the poster shows with a play button.
 * - Unmuting one reel mutes the others, so only one soundtrack plays at a time.
 * - Desktop prev / next buttons scroll the rail by one page when it overflows.
 */

const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

class SwickReels extends HTMLElement {
  /** @type {AbortController | null} */
  #abort = null;
  /** @type {IntersectionObserver | null} */
  #nearObserver = null;
  /** @type {IntersectionObserver | null} */
  #playObserver = null;
  /** @type {ResizeObserver | null} */
  #resizeObserver = null;
  /** @type {Set<HTMLVideoElement>} */
  #visible = new Set();
  /** Videos the shopper paused (or, under reduced motion, has not started yet). @type {WeakMap<HTMLVideoElement, boolean>} */
  #held = new WeakMap();
  /** @type {MediaQueryList} */
  #reducedMotion = window.matchMedia(REDUCED_MOTION);

  connectedCallback() {
    this.#abort = new AbortController();
    const { signal } = this.#abort;

    for (const video of this.#videos) {
      video.muted = true;
      if (this.#reducedMotion.matches) this.#held.set(video, true);
      video.addEventListener('play', () => this.#syncCard(video), { signal });
      video.addEventListener('pause', () => this.#syncCard(video), { signal });
      video.addEventListener('volumechange', () => this.#syncCard(video), { signal });
      this.#syncCard(video);
    }

    this.addEventListener('click', this.#onClick, { signal });
    document.addEventListener('visibilitychange', () => this.#updateAll(), { signal });
    this.#reducedMotion.addEventListener(
      'change',
      () => {
        for (const video of this.#videos) {
          if (this.#reducedMotion.matches) this.#held.set(video, true);
          else this.#held.delete(video);
        }
        this.#updateAll();
      },
      { signal }
    );

    this.#nearObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const video = /** @type {HTMLVideoElement} */ (entry.target);
          if (video.preload !== 'auto') video.preload = 'auto';
          this.#nearObserver?.unobserve(video);
        }
      },
      { rootMargin: '100% 50%' }
    );

    this.#playObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const video = /** @type {HTMLVideoElement} */ (entry.target);
          if (entry.isIntersecting && entry.intersectionRatio >= 0.5) this.#visible.add(video);
          else this.#visible.delete(video);
          this.#update(video);
        }
      },
      { threshold: [0, 0.5] }
    );

    for (const video of this.#videos) {
      this.#nearObserver.observe(video);
      this.#playObserver.observe(video);
    }

    this.#setupNav(signal);
  }

  disconnectedCallback() {
    this.#abort?.abort();
    this.#abort = null;
    this.#nearObserver?.disconnect();
    this.#playObserver?.disconnect();
    this.#resizeObserver?.disconnect();
    this.#nearObserver = this.#playObserver = this.#resizeObserver = null;
    this.#visible.clear();
    for (const video of this.#videos) video.pause();
  }

  /** @returns {HTMLVideoElement[]} */
  get #videos() {
    return Array.from(this.querySelectorAll('video[data-reel-video]'));
  }

  /** @param {HTMLVideoElement} video */
  #shouldPlay(video) {
    return this.#visible.has(video) && document.visibilityState === 'visible' && !this.#held.get(video);
  }

  /** @param {HTMLVideoElement} video */
  #update(video) {
    if (this.#shouldPlay(video)) {
      if (!video.paused) return;
      if (video.preload !== 'auto') video.preload = 'auto';
      video.play().catch(() => {
        // Autoplay refused (e.g. data saver): leave the poster and play button showing.
        this.#syncCard(video);
      });
    } else if (!video.paused) {
      video.pause();
    }
  }

  #updateAll() {
    for (const video of this.#videos) this.#update(video);
  }

  /** @param {MouseEvent} event */
  #onClick = (event) => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('[data-reel-play], [data-reel-mute]');
    if (!(button instanceof HTMLButtonElement)) return;
    const video = button.closest('[data-reel]')?.querySelector('video[data-reel-video]');
    if (!(video instanceof HTMLVideoElement)) return;
    event.preventDefault();

    if (button.hasAttribute('data-reel-play')) {
      if (video.paused) {
        this.#held.delete(video);
        // A press is an explicit request, so play even if the reel is only partly visible.
        this.#visible.add(video);
        this.#update(video);
      } else {
        this.#held.set(video, true);
        video.pause();
      }
      return;
    }

    const unmute = video.muted;
    if (unmute) {
      for (const other of this.#videos) if (other !== video) other.muted = true;
      this.#held.delete(video);
      this.#visible.add(video);
      this.#update(video);
    }
    video.muted = !unmute;
  };

  /** Reflect a video's state on its card and buttons. @param {HTMLVideoElement} video */
  #syncCard(video) {
    const card = video.closest('[data-reel]');
    if (!card) return;
    const caption = card.querySelector('.swick-reels__caption')?.textContent?.trim();
    const suffix = caption ? `: ${caption}` : '';
    const playing = !video.paused;

    card.toggleAttribute('data-playing', playing);
    card.toggleAttribute('data-unmuted', !video.muted);

    const play = card.querySelector('[data-reel-play]');
    play?.setAttribute('aria-label', `${playing ? this.dataset.labelPause : this.dataset.labelPlay}${suffix}`);
    const mute = card.querySelector('[data-reel-mute]');
    mute?.setAttribute('aria-label', `${video.muted ? this.dataset.labelUnmute : this.dataset.labelMute}${suffix}`);
  }

  /** @param {AbortSignal} signal */
  #setupNav(signal) {
    const nav = this.querySelector('[data-reels-nav]');
    const rail = this.querySelector('[data-reels-rail]');
    const prev = this.querySelector('[data-reels-prev]');
    const next = this.querySelector('[data-reels-next]');
    if (!(nav instanceof HTMLElement) || !(rail instanceof HTMLElement)) return;
    if (!(prev instanceof HTMLButtonElement) || !(next instanceof HTMLButtonElement)) return;

    const sync = () => {
      const max = rail.scrollWidth - rail.clientWidth;
      nav.hidden = max <= 1;
      // scrollLeft is negative in RTL; compare magnitudes.
      const pos = Math.abs(rail.scrollLeft);
      prev.disabled = pos <= 1;
      next.disabled = pos >= max - 1;
    };

    const step = (/** @type {number} */ direction) => {
      const rtl = getComputedStyle(rail).direction === 'rtl';
      const smooth = !this.#reducedMotion.matches;
      rail.scrollBy({ left: direction * rail.clientWidth * 0.9 * (rtl ? -1 : 1), behavior: smooth ? 'smooth' : 'auto' });
    };

    prev.addEventListener('click', () => step(-1), { signal });
    next.addEventListener('click', () => step(1), { signal });
    rail.addEventListener('scroll', sync, { passive: true, signal });
    this.#resizeObserver = new ResizeObserver(sync);
    this.#resizeObserver.observe(rail);
    sync();
  }
}

if (!customElements.get('swick-reels')) customElements.define('swick-reels', SwickReels);
