function createParticleScene(shell, { running, reduced, finePointer }) {
  const field = shell.querySelector('.interactive-background');
  const fieldContext = field?.getContext('2d');
  const scanFrame = shell.querySelector('.scan-frame');
  const scanImage = scanFrame?.querySelector('img');
  const scanCanvas = scanFrame?.querySelector('.scan-particles');
  const scanContext = scanCanvas?.getContext('2d');
  const replay = shell.querySelector('.scan-replay');
  const duration = 2400;
  const pointer = { x: 0, y: 0, active: false, strength: 0 };
  let ripple;
  let width = 0;
  let height = 0;
  let frame = 0;
  let lastFrame = 0;
  let time = 0;
  let scan;
  let scanVisible = !('IntersectionObserver' in window);
  let introSeen = false;

  const fitCanvas = (canvas, context, w, h, density) => {
    canvas.width = Math.max(1, Math.round(w * density));
    canvas.height = Math.max(1, Math.round(h * density));
    context.setTransform(density, 0, 0, density, 0, 0);
  };

  const drawField = () => {
    if (!fieldContext) return;
    fieldContext.clearRect(0, 0, width, height);
    const compact = width <= 680 || !finePointer.matches;
    const columns = compact ? 42 : 90;
    const rows = compact ? 15 : 27;
    const phase = time * .00049;
    const scrollOffset = reduced() ? 0 : Math.min(scrollY * .065, height * .3);
    const rippleAge = ripple ? (time - ripple.start) / 1100 : 0;
    pointer.strength += (Number(pointer.active) - pointer.strength) * .24;
    for (let row = 0; row < rows; row++) {
      const depth = row / (rows - 1);
      const spread = width * (.91 + depth * .43);
      const baseY = height * (.32 + depth * .64) - scrollOffset;
      fieldContext.fillStyle = row % 3 === 0 ? '#729bc6' : row % 3 === 1 ? '#61d9ce' : '#bdede6';
      for (let column = 0; column < columns; column++) {
        const u = column / (columns - 1);
        const x = width * .5 + (u - .5) * spread;
        const wave = Math.sin(u * 8.7 + depth * 4.9 - phase) * .68
          + Math.cos(u * 15.2 - depth * 6.4 + phase * .73) * .32;
        let y = baseY + wave * height * (.085 + depth * .14);
        let glow = 0;
        if (pointer.strength > .01) {
          const distance = Math.hypot(x - pointer.x, y - pointer.y);
          const influence = Math.max(0, 1 - distance / 176) * pointer.strength;
          y += 30 * influence * influence;
          glow += .31 * influence;
        }
        if (ripple) {
          const distance = Math.hypot(x - ripple.x, y - ripple.y);
          const crest = Math.max(0, 1 - Math.abs(distance - rippleAge * 460) / 74) * (1 - rippleAge);
          y -= 22 * crest;
          glow += .48 * crest;
        }
        const edgeFade = Math.sin(Math.PI * u) ** .65;
        const shimmer = .79 + .21 * Math.cos(column * .79 + row * 2.4 + phase * 1.55);
        const brightness = (.17 + depth * .36) * (.42 + .58 * u) * edgeFade * shimmer;
        const size = (compact ? .75 : .85) + depth * 1.25 + glow * 2;
        fieldContext.globalAlpha = Math.min(.8, brightness + glow);
        fieldContext.fillRect(x, y, size, size);
      }
    }
    fieldContext.globalAlpha = 1;
  };

  const finishScan = () => {
    if (!scan) return;
    scan = undefined;
    scanFrame.classList.remove('is-particle-reveal');
    scanCanvas.style.opacity = '';
  };

  const drawScan = () => {
    if (!scan) return;
    const progress = Math.min(1, (time - scan.start) / duration);
    if (progress === 1) { finishScan(); return; }
    scanContext.fillStyle = '#041014';
    scanContext.fillRect(0, 0, scan.width, scan.height);
    scan.points.forEach(point => {
      const fraction = Math.max(0, Math.min(1, (progress - point.delay) / .58));
      const remaining = (1 - fraction) ** 3;
      const x = point.x + point.offsetX * remaining;
      const y = point.y + point.offsetY * remaining + Math.sin(progress * 9 + point.phase) * 10 * remaining;
      scanContext.fillStyle = point.color;
      scanContext.fillRect(x, y, point.size, point.size);
    });
    scanCanvas.style.opacity = String(1 - Math.max(0, (progress - .70) / .30));
  };

  const tick = timestamp => {
    frame = 0;
    if (!running()) return;
    // Limit paint work and freeze the scene's clock when the tab is hidden.
    const delta = timestamp - lastFrame;
    if (delta >= 1000 / 30 - 1) {
      time += lastFrame ? Math.min(delta, 55) : 0;
      lastFrame = timestamp;
      if (ripple && time - ripple.start >= 1100) ripple = undefined;
      drawField();
      drawScan();
    }
    frame = requestAnimationFrame(tick);
  };

  const resume = () => {
    if (frame || !running() || (!fieldContext && !scan)) return;
    lastFrame = 0;
    frame = requestAnimationFrame(tick);
  };

  const pause = () => {
    cancelAnimationFrame(frame);
    frame = 0;
    pointer.active = false;
    pointer.strength = 0;
    ripple = undefined;
  };

  const playScan = () => {
    if (!running() || !scanContext || !scanImage?.naturalWidth) return;
    const width = scanFrame.clientWidth;
    const height = scanFrame.clientHeight;
    if (!width || !height) return;

    // Sample the original public example with the same centered crop as object-fit: cover.
    const sample = document.createElement('canvas');
    sample.width = width <= 360 ? 56 : 78;
    sample.height = Math.max(1, Math.round(sample.width * height / width));
    const sampleContext = sample.getContext('2d');
    if (!sampleContext) return;
    const scale = Math.max(sample.width / scanImage.naturalWidth, sample.height / scanImage.naturalHeight);
    const sourceWidth = sample.width / scale;
    const sourceHeight = sample.height / scale;
    sampleContext.drawImage(scanImage, (scanImage.naturalWidth - sourceWidth) / 2,
      (scanImage.naturalHeight - sourceHeight) / 2, sourceWidth, sourceHeight,
      0, 0, sample.width, sample.height);
    const pixels = sampleContext.getImageData(0, 0, sample.width, sample.height).data;
    const spacing = width / sample.width;
    const points = [];
    for (let y = 0; y < sample.height; y++) {
      for (let x = 0; x < sample.width; x++) {
        const index = (y * sample.width + x) * 4;
        const light = pixels[index] / 255 * pixels[index + 3] / 255;
        if (light < .12) continue;
        const px = (x + .5) * spacing;
        const py = (y + .5) * height / sample.height;
        points.push({
          x: px, y: py,
          offsetX: (px - width / 2) * .42 + (Math.random() - .5) * width * .55,
          offsetY: (py - height / 2) * .48 + (Math.random() - .5) * height * .48,
          phase: Math.random() * Math.PI * 2,
          delay: y / sample.height * .17 + Math.random() * .07,
          size: spacing * (.26 + light * .45),
          color: `rgba(${Math.round(105 + light * 135)},${Math.round(172 + light * 77)},${Math.round(175 + light * 78)},${.18 + light * .77})`,
        });
      }
    }
    if (!points.length) return;
    fitCanvas(scanCanvas, scanContext, width, height, Math.min(devicePixelRatio || 1, 1.5));
    scan = { width, height, points, start: time };
    scanFrame.classList.add('is-particle-reveal');
    drawScan();
    resume();
  };

  const maybePlayIntro = () => {
    if (introSeen || !scanVisible || !scanImage?.naturalWidth || !running()) return;
    introSeen = true;
    playScan();
  };

  const resize = () => {
    finishScan();
    width = innerWidth;
    height = innerHeight;
    if (!fieldContext) return;
    const density = Math.min(devicePixelRatio || 1, width > 680 && finePointer.matches ? 1.25 : 1);
    fitCanvas(field, fieldContext, width, height, density);
    drawField();
  };

  if (scanContext && scanImage && replay) {
    replay.addEventListener('click', playScan);
    const imageReady = () => {
      replay.hidden = !scanImage.naturalWidth;
      maybePlayIntro();
    };
    scanImage.addEventListener('load', imageReady);
    if (scanImage.complete) imageReady();
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([entry]) => {
        scanVisible = entry.intersectionRatio >= .25;
        if (scanVisible) maybePlayIntro();
        else finishScan();
      }, { threshold: .25 }).observe(scanFrame);
    }
  }
  addEventListener('resize', resize, { passive: true });
  shell.addEventListener('pointermove', event => {
    if (!running() || !finePointer.matches || event.pointerType === 'touch') return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.active = true;
  }, { passive: true });
  shell.addEventListener('pointerleave', () => { pointer.active = false; });
  shell.addEventListener('pointercancel', () => { pointer.active = false; });
  shell.addEventListener('pointerdown', event => {
    if (!running() || !finePointer.matches || event.pointerType === 'touch') return;
    ripple = { x: event.clientX, y: event.clientY, start: time };
  }, { passive: true });

  return {
    refresh() {
      pause();
      if (reduced()) introSeen = true;
      resize();
      maybePlayIntro();
      resume();
    },
    pause,
    resume() {
      maybePlayIntro();
      resume();
    },
  };
}
