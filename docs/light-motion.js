(() => {
  const hero = document.querySelector('#top');
  const viewer = hero.querySelector('.product-viewer');
  const backdrop = hero.querySelector('.hero-backdrop');
  const art = backdrop.querySelector('.lung-light-art');
  const spill = backdrop.querySelector('.hero-light-spill');
  const canvas = art.querySelector('canvas');
  const video = art.querySelector('video');
  const toggle = viewer.querySelector('.light-playback');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const fine = matchMedia('(hover: hover) and (pointer: fine)');
  const motionAllowed = () => document.documentElement.dataset.motion === 'full' && !reduced.matches;
  let inView = !('IntersectionObserver' in window);
  let requested = !navigator.connection?.saveData;
  let mode = 'new', field = null, generation = 0, mediaFailed = false, suspended = false;
  let frame = 0, lastPaint = 0, elapsed = 0;
  let tracking = false, strength = 0;
  let pointerX = 0, pointerY = 0, smoothX = .66, smoothY = .48;
  let layout;
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const mix = (a, b, t) => a + (b - a) * t;
  const phase = () => (elapsed % 8) * Math.PI / 4;

  function measure() {
    const box = hero.getBoundingClientRect(), picture = art.getBoundingClientRect();
    layout = { pageX: box.left + scrollX, pageY: box.top + scrollY, w: box.width, h: box.height,
      artX: picture.left - box.left, artY: picture.top - box.top, artW: picture.width, artH: picture.height };
    field?.resize();
    if (field && backdrop.dataset.renderer === 'field') paint(0);
  }
  function paint(dt) {
    if (!layout.w || !layout.artW) return;
    const x = (pointerX + scrollX - layout.pageX) / layout.w;
    const y = (pointerY + scrollY - layout.pageY) / layout.h;
    const over = tracking && x >= 0 && x <= 1 && y >= 0 && y <= 1;
    const ease = 1 - Math.exp(-dt / .10);
    if (over) {
      smoothX = mix(smoothX, x, ease);
      smoothY = mix(smoothY, y, ease);
    }
    const wasLit = strength > .002;
    strength = mix(strength, over ? 1 : 0, 1 - Math.exp(-dt / (over ? .115 : .32)));
    if (!over && strength < .002) strength = 0;
    const px = smoothX * layout.w, py = smoothY * layout.h;
    const artU = (px - layout.artX) / layout.artW, artV = (py - layout.artY) / layout.artH;
    // On the organ the lamp follows its surface; over the copy it grazes the nearer lobe.
    const aimX = mix(.25 + smoothX * .51, clamp(artU, .255, .752), .87);
    const aimY = mix(.10 + smoothY * .8, clamp(artV, .09, .92), .87);
    const t = phase();
    const lampX = mix(.51 + .114 * Math.sin(t + .65), aimX, strength);
    const lampY = mix(.42 + .095 * Math.cos(t - .22), aimY, strength);
    if (strength || wasLit) {
      spill.style.transform = 'translate3d(' + px.toFixed(1) + 'px,' + py.toFixed(1) + 'px,0) translate(-50%,-50%)';
      spill.style.opacity = strength.toFixed(3);
    }
    if (field) {
      field.draw(t, lampX, lampY, strength);
      if (backdrop.dataset.renderer !== 'field') backdrop.dataset.renderer = 'field';
    } else if (mode === 'media') {
      art.style.setProperty('--lamp-x', (lampX * 100).toFixed(2) + '%');
      art.style.setProperty('--lamp-y', (lampY * 100).toFixed(2) + '%');
      art.style.setProperty('--follow', strength.toFixed(3));
    }
  }
  function running() {
    return requested && inView && !suspended && !document.hidden && motionAllowed() && viewer.dataset.view === 'light';
  }
  function tick(now) {
    frame = 0;
    if (!running()) return;
    if (!lastPaint || now - lastPaint >= (tracking || strength ? 1000 / 45 : 1000 / 24) - 1) {
      const dt = lastPaint ? (now - lastPaint) / 1000 : 1 / 60;
      lastPaint = now;
      elapsed += Math.min(dt, .25);
      paint(dt);
    }
    if (field || tracking || strength) frame = requestAnimationFrame(tick);
  }
  function startFrames() {
    if (!frame && running()) { lastPaint = 0; frame = requestAnimationFrame(tick); }
  }
  function stopFrames() {
    cancelAnimationFrame(frame);
    frame = lastPaint = 0;
    tracking = false;
    video.pause();
  }
  function loadField() {
    if (typeof createLungLightField !== 'function') { mode = 'media'; syncPlayback(); return; }
    mode = 'loading';
    const version = ++generation;
    createLungLightField(canvas).then(result => {
      if (version !== generation) { result.dispose(); return; }
      field = result;
      mode = 'field';
      measure();
      syncPlayback();
    }).catch(() => {
      if (version === generation) { mode = 'media'; syncPlayback(); }
    });
  }
  function syncPlayback() {
    const available = motionAllowed() && viewer.dataset.view === 'light' && !(mode === 'media' && mediaFailed);
    toggle.hidden = !available;
    toggle.dataset.state = requested ? 'playing' : 'paused';
    toggle.title = requested ? '暂停肺部光影' : '播放肺部光影';
    toggle.setAttribute('aria-label', toggle.title);
    if (!available || !running()) {
      stopFrames();
      if (!available) {
        backdrop.dataset.renderer = 'poster';
        strength = 0;
        spill.style.opacity = 0;
        art.style.setProperty('--follow', '0');
      } else if (field && backdrop.dataset.renderer !== 'field' && inView && !document.hidden) {
        paint(0);
      }
      return;
    }
    if (mode === 'new') { loadField(); return; }
    if (mode === 'loading') return;
    if (field) video.pause();
    else {
      backdrop.dataset.renderer = 'media';
      if (!video.hasAttribute('src')) video.src = video.dataset.src;
      if (video.paused) video.play().catch(error => {
        if (error.name !== 'AbortError' && mode === 'media') { requested = false; syncPlayback(); }
      });
    }
    startFrames();
  }

  hero.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' && !(event.pointerType === 'pen' && !event.buttons)) return;
    if (!running()) return;
    pointerX = event.clientX; pointerY = event.clientY;
    tracking = true;
    startFrames();
  }, { passive: true });
  function leave() { tracking = false; }
  hero.addEventListener('pointerdown', event => { if (event.pointerType === 'touch') leave(); }, { passive: true });
  hero.addEventListener('pointerleave', leave);
  hero.addEventListener('pointercancel', leave);
  window.addEventListener('blur', leave);
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    generation++;
    field?.dispose();
    field = null; mode = 'media';
    backdrop.dataset.renderer = 'poster';
    syncPlayback();
  });
  canvas.addEventListener('webglcontextrestored', () => { mode = 'new'; syncPlayback(); });
  video.addEventListener('playing', () => video.classList.add('has-frame'));
  video.addEventListener('error', () => { mediaFailed = true; video.classList.remove('has-frame'); syncPlayback(); });
  toggle.addEventListener('click', () => { requested = !requested; syncPlayback(); });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; syncPlayback(); }).observe(hero);
  }
  if ('ResizeObserver' in window) {
    const observer = new ResizeObserver(measure);
    observer.observe(hero); observer.observe(art);
  }
  addEventListener('resize', measure, { passive: true });
  viewer.addEventListener('lungsight:previewchange', () => { measure(); syncPlayback(); });
  document.addEventListener('visibilitychange', syncPlayback);
  addEventListener('pagehide', () => { suspended = true; stopFrames(); });
  addEventListener('pageshow', () => { suspended = false; syncPlayback(); });
  measure();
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
