(() => {
  const viewer = document.querySelector('.product-viewer');
  const video = viewer.querySelector('.lung-light-art video');
  const toggle = viewer.querySelector('.light-playback');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  const motionAllowed = () => document.documentElement.dataset.motion === 'full' && !reduced.matches;
  let inView = !('IntersectionObserver' in window);
  let requested = !navigator.connection?.saveData;
  let failed = false;

  function syncPlayback() {
    const available = motionAllowed() && !failed && viewer.dataset.view === 'light';
    toggle.hidden = !available;
    toggle.dataset.state = requested ? 'playing' : 'paused';
    const label = requested ? '暂停肺部光影' : '播放肺部光影';
    toggle.title = label;
    toggle.setAttribute('aria-label', label);
    if (!available || !requested || !inView || document.hidden) {
      video.pause();
      return;
    }
    if (!video.hasAttribute('src')) video.src = video.dataset.src;
    if (video.paused) video.play().catch(error => {
      if (error.name === 'AbortError') return;
      requested = false;
      syncPlayback();
    });
  }

  video.addEventListener('playing', () => video.classList.add('has-frame'));
  video.addEventListener('error', () => {
    failed = true;
    video.classList.remove('has-frame');
    syncPlayback();
  });
  toggle.addEventListener('click', () => { requested = !requested; syncPlayback(); });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      inView = entry.isIntersecting && entry.intersectionRatio >= .18;
      syncPlayback();
    }, { threshold: [0, .18] }).observe(video);
  }
  viewer.addEventListener('lungsight:previewchange', syncPlayback);
  document.addEventListener('visibilitychange', syncPlayback);
  addEventListener('pagehide', () => video.pause());
  addEventListener('pageshow', syncPlayback);
  syncPlayback();

  const controls = '.atlas-layers label,.atlas-choices button,.atlas-pins button,.model-controls button,.atlas-zoom button,.model-start,.atlas-jump a,.light-playback,.hero .viewer-tabs button';
  const rings = new Map();
  function press(event) {
    if (!motionAllowed()) return;
    const control = event.target.closest?.(controls);
    if (!control || control.disabled || !control.animate) return;
    rings.get(control)?.cancel();
    const box = control.getBoundingClientRect();
    const keyboard = event.type === 'keydown';
    const x = keyboard ? box.width / 2 : event.clientX - box.left;
    const y = keyboard ? box.height / 2 : event.clientY - box.top;
    const diameter = Math.min(76, Math.max(36, box.height * 1.35));
    const ring = document.createElement('i');
    ring.className = 'press-halo';
    ring.setAttribute('aria-hidden', 'true');
    ring.style.cssText = `left:${x - diameter / 2}px;top:${y - diameter / 2}px;width:${diameter}px;height:${diameter}px`;
    control.append(ring);
    const animation = ring.animate([
      { transform: 'scale(.18)', opacity: .95 },
      { transform: 'scale(.72)', opacity: .65, offset: .55 },
      { transform: 'scale(1)', opacity: 0 }
    ], { duration: 440, easing: 'cubic-bezier(.2,.65,.29,1)', fill: 'both' });
    rings.set(control, animation);
    const cleanup = () => {
      ring.remove();
      if (rings.get(control) === animation) rings.delete(control);
    };
    animation.finished.then(cleanup, cleanup);
  }
  document.addEventListener('pointerdown', event => {
    if (event.isPrimary && event.button === 0) press(event);
  }, { passive: true });
  document.addEventListener('keydown', event => {
    if (!event.repeat && (event.key === 'Enter' || event.key === ' ')) press(event);
  });

  const card = document.querySelector('.atlas-jump a');
  let pending = 0;
  let clientX, clientY;
  function clearGlint() {
    cancelAnimationFrame(pending);
    pending = 0;
    card.removeAttribute('data-glint');
  }
  card.addEventListener('pointermove', event => {
    if (event.pointerType === 'touch' || !fine.matches || !motionAllowed()) return;
    clientX = event.clientX;
    clientY = event.clientY;
    if (pending) return;
    pending = requestAnimationFrame(() => {
      pending = 0;
      const box = card.parentElement.getBoundingClientRect();
      const u = Math.max(0, Math.min(1, (clientX - box.left) / box.width));
      const v = Math.max(0, Math.min(1, (clientY - box.top) / box.height));
      card.style.setProperty('--glint-x', u * 100 + '%');
      card.style.setProperty('--glint-y', v * 100 + '%');
      card.style.setProperty('--tilt-x', (.5 - v) * 3 + 'deg');
      card.style.setProperty('--tilt-y', (u - .5) * 3 + 'deg');
      card.setAttribute('data-glint', '');
    });
  }, { passive: true });
  card.addEventListener('pointerleave', clearGlint);
  card.addEventListener('pointercancel', clearGlint);
  function clearFeedback() {
    clearGlint();
    for (const animation of rings.values()) animation.cancel();
  }
  addEventListener('lungsight:motionchange', () => { clearFeedback(); syncPlayback(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearFeedback(); });
})();
