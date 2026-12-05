(() => {
  const panel = document.getElementById('preview-lung');
  const viewer = panel.closest('.product-viewer');
  const stage = panel.querySelector('.hero-lung-stage');
  const canvas = stage.querySelector('canvas');
  const hint = panel.querySelector('.hero-lung-hint');
  const reset = panel.querySelector('.hero-lung-reset');
  const enable = panel.querySelector('.hero-lung-enable');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const frontLight = { x: .27, y: .28 };
  const light = { ...frontLight };
  const target = { ...frontLight };
  let yaw = 0, pitch = 0;
  let renderer, drag;
  let frame = 0, lastFrame = 0;
  let canAutoLoad = !navigator.connection?.saveData;
  let inView = !('IntersectionObserver' in window), suspended = false;
  let pending = false, failed = false, generation = 0;
  const active = () => inView && !panel.hidden && !document.hidden && !suspended;
  const motion = () => !reduced.matches && document.documentElement.dataset.motion === 'full';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function paint() {
    renderer.draw({ yaw, pitch, scale: 1.32, lightX: light.x, lightY: light.y });
  }
  function schedule() {
    if (!frame && renderer && active()) frame = requestAnimationFrame(update);
  }
  function update(now) {
    frame = 0;
    if (!active() || !renderer) return;
    const dt = lastFrame ? (now - lastFrame) / 1000 : 1 / 30;
    lastFrame = now;
    const blend = motion() ? 1 - Math.exp(-dt / .14) : 1;
    light.x += (target.x - light.x) * blend;
    light.y += (target.y - light.y) * blend;
    const settled = Math.abs(light.x - target.x) + Math.abs(light.y - target.y) < .003;
    if (settled) {
      Object.assign(light, target);
      lastFrame = 0;
    }
    paint();
    if (!settled) schedule();
  }
  function release() {
    if (drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
    drag = null;
    delete stage.dataset.dragging;
  }
  function restLight() {
    Object.assign(target, frontLight);
    schedule();
  }
  function stop() {
    cancelAnimationFrame(frame);
    frame = lastFrame = 0;
    release();
    Object.assign(light, frontLight);
    Object.assign(target, frontLight);
  }
  function poster() {
    delete stage.dataset.ready;
    canvas.tabIndex = -1;
    canvas.setAttribute('aria-hidden', 'true');
    hint.textContent = '· 前视图';
    reset.hidden = true;
  }
  async function open(fromButton = false) {
    if (pending || renderer || !active()) return;
    const id = ++generation;
    pending = true;
    const wasFocused = fromButton && document.activeElement === enable;
    enable.hidden = true;
    // Keep keyboard focus inside the viewer while a requested model loads.
    if (wasFocused) panel.focus({ preventScroll: true });
    try {
      const gl = canvas.getContext('webgl', { alpha: true, antialias: true, powerPreference: 'low-power' });
      if (!gl || gl.isContextLost()) {
        failed = true;
        return;
      }
      const geometry = await LungAnatomy.load();
      if (id !== generation || !active()) return;
      renderer = LungAnatomy.createRenderer(gl, geometry, true);
      paint();
      stage.dataset.ready = 'true';
      canvas.tabIndex = 0;
      canvas.removeAttribute('aria-hidden');
      hint.textContent = '· 拖动旋转';
      reset.hidden = !yaw && !pitch;
      if (wasFocused && document.activeElement === panel) canvas.focus({ preventScroll: true });
    } catch {
      if (id !== generation) return;
      renderer?.dispose();
      renderer = null;
      failed = true;
      poster();
      enable.textContent = '重试三维旋转';
      enable.hidden = false;
      if (wasFocused && document.activeElement === panel) enable.focus({ preventScroll: true });
    } finally {
      if (id === generation) pending = false;
    }
  }
  function sync() {
    if (!active()) {
      stop();
      return;
    }
    if (renderer) schedule();
    else if (!pending && !failed) {
      if (!canAutoLoad) enable.hidden = false;
      else open();
    }
  }
  function rotate(dx, dy) {
    yaw = (yaw + dx) % (2 * Math.PI);
    pitch = clamp(pitch + dy, -.75, .75);
    reset.hidden = false;
    schedule();
  }
  function front() {
    yaw = pitch = 0;
    restLight();
    if (document.activeElement === reset) canvas.focus({ preventScroll: true });
    reset.hidden = true;
  }
  enable.addEventListener('click', () => {
    canAutoLoad = true;
    failed = false;
    open(true);
  });
  reset.addEventListener('click', front);
  canvas.addEventListener('keydown', event => {
    const step = Math.PI / 12;
    switch (event.key) {
      case 'ArrowLeft': rotate(-step,0); break;
      case 'ArrowRight': rotate(step,0); break;
      case 'ArrowUp': rotate(0,-step); break;
      case 'ArrowDown': rotate(0,step); break;
      case 'Home': front(); break;
      default: return;
    }
    event.preventDefault();
  });
  canvas.addEventListener('pointerdown', event => {
    if (!renderer || !event.isPrimary || event.button !== 0) return;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (!renderer || !event.isPrimary) return;
    const box = canvas.getBoundingClientRect();
    if (drag && drag.id === event.pointerId) {
      const dx = event.clientX - drag.x, dy = event.clientY - drag.y;
      const touch = event.pointerType === 'touch';
      if (touch && !stage.hasAttribute('data-dragging') && (Math.abs(dx) < 5 || Math.abs(dx) < Math.abs(dy))) return;
      drag.x = event.clientX;
      drag.y = event.clientY;
      stage.dataset.dragging = 'true';
      rotate(dx * 4.2 / box.width, touch ? 0 : dy * 3.2 / box.height);
    }
    if (motion() && event.pointerType !== 'touch') {
      target.x = clamp(((event.clientX - box.x) / box.width - .5) * 2.3, -.95, .95);
      target.y = clamp((.5 - (event.clientY - box.y) / box.height) * 2.3, -.95, .95);
      schedule();
    }
  }, { passive: true });
  for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    canvas.addEventListener(type, event => { if (drag?.id === event.pointerId) release(); });
  }
  canvas.addEventListener('pointerleave', restLight);
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    generation++;
    pending = false;
    failed = true;
    stop();
    renderer?.dispose();
    renderer = null;
    poster();
  });
  canvas.addEventListener('webglcontextrestored', () => { failed = false; sync(); });
  if ('IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => { inView = entry.isIntersecting; sync(); }).observe(stage);
  }
  if ('ResizeObserver' in window) new ResizeObserver(schedule).observe(stage);
  else addEventListener('resize', schedule, { passive: true });
  viewer.addEventListener('lungsight:previewchange', sync);
  addEventListener('lungsight:motionchange', restLight);
  addEventListener('blur', () => { release(); restLight(); });
  document.addEventListener('visibilitychange', sync);
  addEventListener('pagehide', () => { suspended = true; sync(); });
  addEventListener('pageshow', () => { suspended = false; sync(); });
  sync();
})();
