function createParticleScene(shell, { running, reduced, finePointer }) {
  const field = shell.querySelector('.interactive-background');
  const fieldContext = field?.getContext('2d');
  const scanFrame = shell.querySelector('.scan-frame');
  const scanImage = scanFrame?.querySelector('img');
  const scanCanvas = scanFrame?.querySelector('.scan-particles');
  const scanContext = scanCanvas?.getContext('2d');
  const replay = shell.querySelector('.scan-replay');
  const scanDuration = 3000;
  const rippleDuration = 1250;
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
  let heroVisible = true;
  const viewer = shell.querySelector('.product-viewer');

  const fitCanvas = (canvas, context, w, h, density) => {
    canvas.width = Math.max(1, Math.round(w * density));
    canvas.height = Math.max(1, Math.round(h * density));
    context.setTransform(density, 0, 0, density, 0, 0);
  };

  const drawField = () => {
    if (!fieldContext || field.hidden) return;
    fieldContext.clearRect(0, 0, width, height);
    const compact = width <= 680 || !finePointer.matches;
    const columns = compact ? 42 : 90;
    const rows = compact ? 15 : 27;
    const phase = time * .00092;
    const scrollOffset = reduced() ? 0 : Math.min(scrollY * .11, height * .42);
    const rippleAge = ripple ? (time - ripple.start) / rippleDuration : 0;
    const rippleRadius = rippleAge * Math.min(660, Math.max(width, height) * .64);
    pointer.strength += (Number(pointer.active) - pointer.strength) * .24;
    for (let row = 0; row < rows; row++) {
      const depth = row / (rows - 1);
      const spread = width * (.91 + depth * .43);
      const baseY = height * (.26 + depth * .71) - scrollOffset;
      fieldContext.fillStyle = row % 3 === 0 ? '#759de3' : row % 3 === 1 ? '#63eddf' : '#c8f8f1';
      for (let column = 0; column < columns; column++) {
        const u = column / (columns - 1);
        const x = width * .5 + (u - .5) * spread;
        const wave = Math.sin(u * 8.7 + depth * 4.9 - phase) * .68
          + Math.cos(u * 15.2 - depth * 6.4 + phase * .73) * .32;
        let y = baseY + wave * height * (.12 + depth * .18);
        let glow = 0;
        if (pointer.strength > .01) {
          const distance = Math.hypot(x - pointer.x, y - pointer.y);
          const influence = Math.max(0, 1 - distance / 208) * pointer.strength;
          y += 47 * influence * influence;
          glow += .42 * influence;
        }
        if (ripple) {
          const distance = Math.hypot(x - ripple.x, y - ripple.y);
          const crest = Math.max(0, 1 - Math.abs(distance - rippleRadius) / 82) * (1 - rippleAge);
          y -= 41 * crest;
          glow += .57 * crest;
        }
        const edgeFade = Math.sin(Math.PI * u) ** .65;
        const shimmer = .79 + .21 * Math.cos(column * .79 + row * 2.4 + phase * 1.55);
        const ridge = .72 + .28 * Math.cos(row * .63 - u * 6 - phase * 1.2);
        const brightness = (.25 + depth * .54) * (.38 + .62 * u) * edgeFade * shimmer * ridge;
        const size = (compact ? .9 : 1.05) + depth * 1.55 + glow * 2.4;
        fieldContext.globalAlpha = Math.min(.9, brightness + glow);
        fieldContext.fillRect(x, y, size, size);
      }
    }
    fieldContext.globalAlpha = 1;
    if (ripple) {
      const opacity = Math.sin(Math.PI * rippleAge) * (1 - rippleAge);
      fieldContext.beginPath();
      fieldContext.arc(ripple.x, ripple.y, rippleRadius, 0, Math.PI * 2);
      fieldContext.strokeStyle = `rgba(131, 250, 234, ${opacity * .34})`;
      fieldContext.lineWidth = 1.5;
      fieldContext.stroke();
      fieldContext.beginPath();
      fieldContext.arc(ripple.x, ripple.y, rippleRadius * .82, 0, Math.PI * 2);
      fieldContext.strokeStyle = `rgba(104, 166, 238, ${opacity * .18})`;
      fieldContext.lineWidth = 1;
      fieldContext.stroke();
    }
  };

  const finishScan = () => {
    if (!scan) return;
    scan = undefined;
    scanFrame.classList.remove('is-particle-reveal');
  };

  const revealImage = (progress, width, height) => {
    const band = width * .14;
    const edge = -band + progress * (width + band * 2);
    const left = edge - band;
    const right = edge + band;
    const mask = scanContext.createLinearGradient(left, 0, right, 0);
    mask.addColorStop(0, 'black');
    mask.addColorStop(1, 'transparent');
    // Erase the point cloud behind the sweep so the original image shows through.
    scanContext.globalCompositeOperation = 'destination-out';
    if (left > 0) {
      scanContext.fillStyle = 'black';
      scanContext.fillRect(0, 0, left, height);
    }
    scanContext.fillStyle = mask;
    scanContext.fillRect(left, 0, band * 2, height);
    scanContext.globalCompositeOperation = 'source-over';

    const beam = scanContext.createLinearGradient(left, 0, right, 0);
    beam.addColorStop(0, 'transparent');
    beam.addColorStop(.42, 'rgba(61, 200, 228, .16)');
    beam.addColorStop(.5, 'rgba(175, 255, 241, .7)');
    beam.addColorStop(.58, 'rgba(64, 241, 210, .24)');
    beam.addColorStop(1, 'transparent');
    scanContext.fillStyle = beam;
    scanContext.fillRect(left, 0, band * 2, height);
  };

  const drawScan = () => {
    if (!scan) return;
    const progress = Math.min(1, (time - scan.start) / scanDuration);
    if (progress === 1) { finishScan(); return; }
    scanContext.fillStyle = '#041014';
    scanContext.fillRect(0, 0, scan.width, scan.height);
    scan.points.forEach(point => {
      const fraction = Math.max(0, Math.min(1, (progress - point.delay) / .38));
      const remaining = 1 - fraction * fraction * (3 - 2 * fraction);
      const curl = Math.sin(fraction * Math.PI) * point.curve;
      const driftX = point.offsetX * remaining - point.offsetY * curl;
      const driftY = point.offsetY * remaining + point.offsetX * curl;
      const x = point.x + driftX;
      const y = point.y + driftY;
      const size = point.size * (1 + remaining * .27);
      scanContext.fillStyle = point.color;
      if (point.trail && fraction > 0 && fraction < 1) {
        scanContext.globalAlpha = .37 * Math.sin(fraction * Math.PI);
        scanContext.fillRect(x + driftX * .11, y + driftY * .11, size, size);
        scanContext.globalAlpha = 1;
      }
      scanContext.fillRect(x, y, size, size);
    });
    if (progress >= .66) revealImage((progress - .66) / .34, scan.width, scan.height);
  };

  const tick = timestamp => {
    frame = 0;
    if (!running() || ((!fieldContext || field.hidden) && !scan)) return;
    // Limit paint work and freeze the scene's clock when the tab is hidden.
    const delta = timestamp - lastFrame;
    if (delta >= 1000 / 30 - 1) {
      time += lastFrame ? delta : 0;
      lastFrame = timestamp;
      if (ripple && time - ripple.start >= rippleDuration) ripple = undefined;
      drawField();
      drawScan();
    }
    frame = requestAnimationFrame(tick);
  };

  const resume = () => {
    if (frame || !running() || ((!fieldContext || field.hidden) && !scan)) return;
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
          offsetX: (px - width / 2) * .64 + (Math.random() - .5) * width * .7,
          offsetY: (py - height / 2) * .6 + (Math.random() - .5) * height * .72,
          curve: .36 + Math.random() * .25,
          trail: (x + y) % 4 === 0,
          delay: x / sample.width * .11 + Math.random() * .04,
          size: spacing * (.28 + light * .47),
          color: `rgba(${Math.round(83 + light * 159)},${Math.round(186 + light * 69)},${Math.round(196 + light * 59)},${.22 + light * .77})`,
        });
      }
    }
    if (!points.length) return;
    fitCanvas(scanCanvas, scanContext, width, height, Math.min(devicePixelRatio || 1, 1.5));
    scan = { width, height, points, start: time };
    scanFrame.classList.add('is-particle-reveal');
    const bounds = scanFrame.getBoundingClientRect();
    ripple = { x: bounds.left + bounds.width / 2, y: bounds.top + bounds.height / 2, start: time };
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
  const hero = shell.querySelector('.hero');
  const syncField = () => {
    if (!field) return;
    field.hidden = !heroVisible || viewer?.dataset.view === 'light';
    if (field.hidden) { finishScan(); pause(); }
    else { drawField(); resume(); }
  };
  syncField();
  viewer?.addEventListener('lungsight:previewchange', syncField);
  if (hero && field && 'IntersectionObserver' in window) {
    new IntersectionObserver(([entry]) => {
      heroVisible = entry.isIntersecting;
      syncField();
    }, { rootMargin: '-76px 0px 0px 0px' }).observe(hero);
  }
  addEventListener('resize', resize, { passive: true });
  shell.addEventListener('pointermove', event => {
    if (!heroVisible || !running() || !finePointer.matches || event.pointerType === 'touch') return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.active = true;
  }, { passive: true });
  shell.addEventListener('pointerleave', () => { pointer.active = false; });
  shell.addEventListener('pointercancel', () => { pointer.active = false; });
  shell.addEventListener('pointerdown', event => {
    if (!heroVisible || !running() || !finePointer.matches || event.pointerType === 'touch') return;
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
