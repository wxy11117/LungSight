/* Anatomical layers, viewpoints and pathology landmarks in the teaching atlas. */
(() => {
  'use strict';

  const stage = document.querySelector('[data-lung-stage]');
  if (!stage) return;
  const canvas = stage.querySelector('[data-lung-canvas]');
  const figure = stage.closest('.lung-figure');
  const start = figure.querySelector('[data-lung-start]');
  const controls = figure.querySelector('[data-lung-controls]');
  const status = figure.querySelector('[data-lung-status]');
  const angleLabel = stage.querySelector('[data-lung-angle]');
  const emptyNotice = figure.querySelector('[data-lung-empty]');
  const zoomTools = stage.querySelector('[data-lung-zoom-tools]');
  const pinchTrace = stage.querySelector('[data-pinch-trace]');
  const zoomOut = zoomTools.querySelector('[data-lung-zoom="out"]');
  const zoomIn = zoomTools.querySelector('[data-lung-zoom="in"]');
  const scaleLabel = zoomTools.querySelector('[data-lung-scale]');
  const picker = document.querySelector('[data-lung-picker]');
  const lobeSelect = picker?.querySelector('[data-lung-lobe]');
  const layerPicker = figure.querySelector('[data-layer-picker]');
  const layerInputs = [...layerPicker.elements];
  const poster = stage.querySelector('.lung-poster');
  const markers = Array.from(stage.querySelectorAll('[data-lung-marker]'));
  const assets = './public/anatomy/';
  const views = {
    combined: ['lungs-combined.webp', '双肺、气管与支气管树的前视图，人体右肺在画面左侧'],
    surface: ['lungs-anterior.webp?v=2', '双肺五叶的前视图，人体右肺在画面左侧'],
    airway: ['lungs-airway.webp', '气管及左右支气管树的前视图，人体右侧在画面左侧']
  };
  const viewNames = { anterior: '前视', posterior: '后视', lateral: '侧视', oblique: '斜视', superior: '俯视', inferior: '仰视' };
  // Anterior teaching landmarks in metres, in the same coordinates as the GLBs.
  // These are example anatomical locations, not lesion segmentations.
  const landmarks = {
    adenocarcinoma: { at: [-0.09615, -0.05915, 0.07947], kind: 'surface', lobe: 'right-middle' },
    squamous: { at: [-0.02207, 0.03431, -0.00378], kind: 'airway' },
    emphysema: { at: [-0.07643, 0.06228, 0.03078], kind: 'surface', lobe: 'right-upper' },
    bronchiectasis: { at: [0.08129, -0.04144, -0.04090], kind: 'airway', lobe: 'left-lower' }
  };
  const { centerY, radius, projectionSpan } = LungAnatomy;
  let layer = 'combined';
  const step = Math.PI / 12;
  const turns = { left: [-step, 0], right: [step, 0], up: [0, -step], down: [0, step] };
  let yaw = 0;
  let pitch = 0;
  const pointers = new Map();
  const maximumScale = 1.8;
  let magnification = 1;
  let renderer = null;
  let frame = 0;
  let cameraMove = null;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let loadId = 0;
  let cachedModel = null;

  // Group nearby triangles once. Only the few boxes along a marker's sightline
  // need surface tests when the camera turns.
  function indexFaces(parts) {
    const boxes = [];
    for (const { positions, indices } of parts) {
      const grid = new Map();
      for (let i = 0; i < indices.length; i += 3) {
        const a = 3 * indices[i], b = 3 * indices[i + 1], c = 3 * indices[i + 2];
        let key = 0;
        for (let axis = 0; axis < 3; axis++) {
          const center = (positions[a + axis] + positions[b + axis] + positions[c + axis]) / 3;
          key = key * 32 + Math.floor((center + 0.20) / 0.018);
        }
        let box = grid.get(key);
        if (!box) {
          box = { positions, indices, faces: [], lo: [Infinity, Infinity, Infinity], hi: [-Infinity, -Infinity, -Infinity] };
          grid.set(key, box);
        }
        box.faces.push(i);
        for (let axis = 0; axis < 3; axis++) {
          box.lo[axis] = Math.min(box.lo[axis], positions[a + axis], positions[b + axis], positions[c + axis]);
          box.hi[axis] = Math.max(box.hi[axis], positions[a + axis], positions[b + axis], positions[c + axis]);
        }
      }
      boxes.push(...grid.values());
    }
    return boxes;
  }

  function isOccluded(origin, eye, boxes) {
    const ray = eye.map((v, i) => v - origin[i]);
    const inverse = ray.map(v => 1 / (v || 1e-12));
    // These anchors denote small regions. Ignore their own tissue surface.
    const near = 0.007 / Math.hypot(...ray);
    for (const box of boxes) {
      let enter = near, exit = 1;
      for (let k = 0; k < 3; k++) {
        const a = (box.lo[k] - origin[k]) * inverse[k], b = (box.hi[k] - origin[k]) * inverse[k];
        enter = Math.max(enter, Math.min(a, b));
        exit = Math.min(exit, Math.max(a, b));
      }
      if (enter > exit) continue;
      const p = box.positions;
      for (const i of box.faces) {
        const a = box.indices[i] * 3, b = box.indices[i + 1] * 3, c = box.indices[i + 2] * 3;
        const ux = p[b] - p[a], uy = p[b+1] - p[a+1], uz = p[b+2] - p[a+2];
        const vx = p[c] - p[a], vy = p[c+1] - p[a+1], vz = p[c+2] - p[a+2];
        const hx = ray[1]*vz - ray[2]*vy, hy = ray[2]*vx - ray[0]*vz, hz = ray[0]*vy - ray[1]*vx;
        const det = ux*hx + uy*hy + uz*hz;
        if (Math.abs(det) < 1e-12) continue;
        const x = origin[0] - p[a], y = origin[1] - p[a+1], z = origin[2] - p[a+2];
        const u = (x*hx + y*hy + z*hz) / det;
        if (u < 0 || u > 1) continue;
        const qx = y*uz - z*uy, qy = z*ux - x*uz, qz = x*uy - y*ux;
        const v = (ray[0]*qx + ray[1]*qy + ray[2]*qz) / det;
        const distance = (vx*qx + vy*qy + vz*qz) / det;
        if (v >= 0 && u + v <= 1 && distance > near && distance < 1) return true;
      }
    }
    return false;
  }

  function setScale(value) {
    magnification = Math.min(maximumScale, Math.max(1, value));
    scaleLabel.value = Math.round(magnification * 100) + '%';
    zoomOut.disabled = magnification <= 1;
    zoomIn.disabled = magnification >= maximumScale;
    repaint();
  }

  function showTouchPoints(bounds) {
    pinchTrace.hidden = pointers.size !== 2 || !renderer || !motionAllowed();
    if (pinchTrace.hidden) return;
    const [a, b] = pointers.values();
    pinchTrace.style.left = a.x - bounds.left + 'px';
    pinchTrace.style.top = a.y - bounds.top + 'px';
    pinchTrace.style.width = distance() + 'px';
    pinchTrace.style.transform = 'rotate(' + Math.atan2(b.y - a.y, b.x - a.x) + 'rad)';
  }

  function placeMarkers() {
    const bounds = stage.getBoundingClientRect();
    const { width, height } = bounds;
    if (!width || !height) return;
    showTouchPoints(bounds);
    const sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pitch), cp = Math.cos(pitch);
    const view = cp < .18 ? (sp > 0 ? 'superior' : 'inferior') :
      cy * cp > .985 ? 'anterior' : cy * cp < -.985 ? 'posterior' :
      Math.abs(sy) * cp > .985 ? 'lateral' : 'oblique';
    if (stage.dataset.view !== view) {
      stage.dataset.view = view;
      angleLabel.textContent = viewNames[view];
    }
    const span = projectionSpan(width, height, magnification) / (2 * radius);
    const eyeZ = radius / 0.12;
    const eye = [-sy * cp * eyeZ, centerY + sp * eyeZ, cy * cp * eyeZ];
    const focusedLobe = renderer && layer !== 'airway' ? lobeSelect?.value : null;
    for (const button of markers) {
      const point = landmarks[button.dataset.lungMarker];
      if (!point) continue;
      const [x, y, z] = point.at;
      const localZ = cy * z - sy * x;
      const projectedZ = sp * (y - centerY) + cp * localZ;
      const zoom = span / (1 - projectedZ / eyeZ);
      const px = width / 2 + (cy*x + sy*z) * zoom;
      const py = height / 2 - (cp*(y - centerY) - sp*localZ) * zoom;
      const outsideLayer = layer !== 'combined' && point.kind !== layer;
      const outsideLobe = focusedLobe && focusedLobe !== 'all' && focusedLobe !== point.lobe;
      // Anterior teaching annotations yield to a clean inspection view near
      // lateral/posterior angles. Visible markers still follow small rotations.
      const away = cy * cp < 0.45;
      button.hidden = outsideLayer || outsideLobe || away || px < 16 || py < 16 || px > width - 16 || py > height - 16 ||
        Boolean(renderer && isOccluded(point.at, eye, cachedModel.occluders[point.kind]));
      if (!button.hidden) {
        button.style.left = (100 * px / width) + '%';
        button.style.top = (100 * py / height) + '%';
      }
    }
  }

  function applyLayer(value) {
    if (!Object.hasOwn(views, value)) return;
    layer = value;
    stage.dataset.layer = layer;
    for (const input of layerInputs) input.checked = input.value === layer;
    if (poster) {
      const [file, alt] = views[layer];
      if (!poster.src.endsWith('/' + file)) poster.src = assets + file;
      poster.alt = alt;
    }
    const title = layerInputs.find(input => input.checked).labels[0].textContent.trim();
    canvas.setAttribute('aria-label', title + '三维模型，方向键旋转，加减键缩放，Home 键复位');
    if (picker) picker.hidden = !renderer || layer === 'airway';
    repaint();
  }

  function matchTopicToFilter() {
    const lobe = renderer && layer !== 'airway' ? lobeSelect.value : 'all';
    const available = markers.filter(button => {
      const point = landmarks[button.dataset.lungMarker];
      return (layer === 'combined' || point.kind === layer) && (lobe === 'all' || point.lobe === lobe);
    });
    emptyNotice.hidden = available.length > 0;
    if (available.length && !available.some(button => button.getAttribute('aria-pressed') === 'true')) {
      document.dispatchEvent(new CustomEvent('lung-filter-topic', { detail: { id: available[0].dataset.lungMarker } }));
    }
  }

  function drawModel() {
    renderer?.draw({ yaw, pitch, layer, lobe: lobeSelect?.value, scale: magnification });
  }

  function repaint() {
    if (frame) return;
    frame = requestAnimationFrame(now => {
      frame = 0;
      if (cameraMove) {
        const move = cameraMove;
        const progress = motionAllowed() ? Math.min(1, (now - move.start) / 200) : 1;
        const ease = 1 - (1 - Math.max(0, progress)) ** 3;
        yaw = move.from + ease * (move.to - move.from);
        pitch = move.tilt + ease * (move.endTilt - move.tilt);
        if (progress >= 1) cameraMove = null;
      }
      drawModel();
      placeMarkers();
      if (cameraMove) repaint();
    });
  }

  function showPoster(message) {
    loadId++;
    renderer?.dispose();
    renderer = null;
    cameraMove = null;
    pointers.clear();
    zoomTools.hidden = true;
    setScale(1);
    delete stage.dataset.ready;
    stage.removeAttribute('aria-busy');
    yaw = pitch = 0;
    canvas.hidden = true;
    controls.hidden = true;
    if (picker) picker.hidden = true;
    start.hidden = false;
    start.disabled = false;
    status.textContent = message;
    matchTopicToFilter();
    repaint();
  }

  async function openModel() {
    if (start.disabled || renderer) return;
    const id = ++loadId;
    start.disabled = true;
    stage.setAttribute('aria-busy', 'true');
    status.textContent = '正在加载三维肺部模型…';
    try {
      const gl = canvas.getContext('webgl', { alpha: true, antialias: true, powerPreference: 'low-power' });
      if (!gl || gl.isContextLost()) {
        showPoster('此浏览器暂时无法显示三维图形，当前展示模型前视图。');
        return;
      }
      if (!cachedModel) {
        const model = await LungAnatomy.load();
        if (id !== loadId) return;
        cachedModel = { ...model, occluders: { surface: indexFaces(model.surface), airway: indexFaces(model.airway) } };
      }
      renderer = LungAnatomy.createRenderer(gl, cachedModel);
      yaw = pitch = 0;
      canvas.hidden = false;
      stage.dataset.ready = 'true';
      start.hidden = true;
      controls.hidden = false;
      if (lobeSelect) {
        lobeSelect.value = 'all';
        picker.hidden = layer === 'airway';
      }
      stage.removeAttribute('aria-busy');
      zoomTools.hidden = false;
      status.textContent = '拖动旋转，双指缩放';
      matchTopicToFilter();
      drawModel();
      placeMarkers();
      canvas.focus({ preventScroll: true });
    } catch {
      if (id === loadId) showPoster('三维模型暂时无法载入，当前展示前视图。可再次点击重试。');
    }
  }

  function turn(horizontal, vertical) {
    cameraMove = null;
    yaw = (yaw + horizontal) % (2 * Math.PI);
    pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, pitch + vertical));
    repaint();
  }
  function motionAllowed() {
    return document.documentElement.dataset.motion === 'full' && !reducedMotion.matches;
  }
  function returnToFront() {
    setScale(1);
    rotateTo(0, 0);
  }
  function rotateTo(targetYaw, targetPitch) {
    // Cross the ±180° seam by the shorter path when returning to the front.
    const difference = Math.atan2(Math.sin(targetYaw - yaw), Math.cos(targetYaw - yaw));
    cameraMove = null;
    if (renderer && motionAllowed() && (Math.abs(difference) + Math.abs(targetPitch - pitch) > .001)) {
      cameraMove = { from: yaw, to: yaw + difference, tilt: pitch, endTilt: targetPitch, start: performance.now() };
    } else {
      yaw = targetYaw;
      pitch = targetPitch;
    }
    repaint();
  }
  start.hidden = false;
  status.textContent = '点选字母，查看对应病变';
  layerPicker.hidden = false;
  applyLayer(layerInputs.find(input => input.checked)?.value || 'combined');
  layerPicker.addEventListener('change', event => {
    applyLayer(event.target.value);
    matchTopicToFilter();
  });
  document.addEventListener('lung-topic', event => {
    const id = event.detail?.id;
    const point = landmarks[id];
    if (!point) return;
    const marker = markers.find(button => button.dataset.lungMarker === id);
    emptyNotice.hidden = true;
    if (layer !== 'combined' && layer !== point.kind) applyLayer(point.kind);
    if (lobeSelect && lobeSelect.value !== point.lobe) lobeSelect.value = 'all';
    if (marker?.hidden) returnToFront();
    else {
      cameraMove = null;
      repaint();
    }
  });
  start.addEventListener('click', openModel);
  lobeSelect?.addEventListener('change', () => { matchTopicToFilter(); repaint(); });
  for (const button of controls.querySelectorAll('[data-lung-turn]')) {
    button.addEventListener('click', () => {
      const change = turns[button.dataset.lungTurn];
      if (!change) return returnToFront();
      const tilt = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, (cameraMove?.endTilt ?? pitch) + change[1]));
      rotateTo((cameraMove?.to ?? yaw) + change[0], tilt);
    });
  }
  canvas.style.touchAction = 'none';
  zoomOut.addEventListener('click', () => setScale(Math.round((magnification - .2) * 100) / 100));
  zoomIn.addEventListener('click', () => setScale(Math.round((magnification + .2) * 100) / 100));
  function distance() {
    const [a, b] = pointers.values();
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
  canvas.addEventListener('pointerdown', event => {
    if (!renderer || pointers.size >= 2 || event.button !== 0) return;
    cameraMove = null;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    canvas.setPointerCapture(event.pointerId);
    if (pointers.size === 2) repaint();
  });
  canvas.addEventListener('pointermove', event => {
    const pointer = pointers.get(event.pointerId);
    if (!pointer) return;
    const before = pointers.size === 2 ? distance() : 0;
    const dx = event.clientX - pointer.x, dy = event.clientY - pointer.y;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    if (pointers.size === 2) {
      if (before > 2) setScale(magnification * distance() / before);
      return;
    }
    const sensitivity = Math.PI / Math.max(160, Math.min(canvas.clientWidth, canvas.clientHeight));
    turn(dx * sensitivity, dy * sensitivity);
  });
  for (const type of ['pointerup','pointercancel','lostpointercapture']) {
    canvas.addEventListener(type, event => {
      if (pointers.delete(event.pointerId)) pinchTrace.hidden = true;
    });
  }
  function clearTouches() { pointers.clear(); pinchTrace.hidden = true; }
  window.addEventListener('blur', clearTouches);
  document.addEventListener('visibilitychange', () => { if (document.hidden) clearTouches(); });
  window.addEventListener('lungsight:motionchange', () => { if (pointers.size) repaint(); });
  canvas.addEventListener('keydown', event => {
    switch (event.key) {
      case 'ArrowLeft': turn(-step, 0); break;
      case 'ArrowRight': turn(step, 0); break;
      case 'ArrowUp': turn(0, -step); break;
      case 'ArrowDown': turn(0, step); break;
      case '+': case '=': zoomIn.click(); break;
      case '-': zoomOut.click(); break;
      case 'Home': returnToFront(); break;
      default: return;
    }
    event.preventDefault();
  });
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault();
    showPoster('三维显示已中断，当前展示模型前视图。');
  });
  canvas.addEventListener('webglcontextrestored', () => {
    status.textContent = '三维显示已恢复，可重新打开模型。';
  });
  if ('ResizeObserver' in window) new ResizeObserver(repaint).observe(stage);
  else window.addEventListener('resize', repaint);
})();
