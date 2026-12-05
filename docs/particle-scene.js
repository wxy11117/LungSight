function createParticleScene(shell, { running, reduced }) {
  const scanFrame = shell.querySelector('.scan-frame');
  const scanImage = scanFrame?.querySelector('img');
  const scanCanvas = scanFrame?.querySelector('.scan-particles');
  const scanContext = scanCanvas?.getContext('2d');
  const replay = shell.querySelector('.scan-replay');
  const scanDuration = 3000;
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
    if (!running() || !scan) return;
    // Limit paint work and freeze the scene's clock when the tab is hidden.
    const delta = timestamp - lastFrame;
    if (delta >= 1000 / 30 - 1) {
      time += lastFrame ? delta : 0;
      lastFrame = timestamp;
      drawScan();
    }
    frame = requestAnimationFrame(tick);
  };

  const resume = () => {
    if (frame || !running() || !scan) return;
    lastFrame = 0;
    frame = requestAnimationFrame(tick);
  };

  const pause = () => {
    cancelAnimationFrame(frame);
    frame = 0;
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
    drawScan();
    resume();
  };

  const maybePlayIntro = () => {
    if (introSeen || !scanVisible || !scanImage?.naturalWidth || !running()) return;
    introSeen = true;
    playScan();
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
  addEventListener('resize', finishScan, { passive: true });

  return {
    refresh() {
      pause();
      if (reduced()) introSeen = true;
      finishScan();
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
