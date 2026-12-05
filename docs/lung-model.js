/* Three registered HRA reference organs, loaded only when the 3D viewer opens. */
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
  const centerY = 0.02271;
  const radius = 0.138;
  const framing = 0.84;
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

  const vertexSource = `
    attribute vec3 position;
    attribute vec3 normal;
    uniform float normalization;
    uniform vec4 rotation;
    uniform float centerY;
    uniform vec2 fit;
    varying vec3 surfaceNormal;
    vec3 rotate(vec3 v) {
      float x = rotation.x * v.x + rotation.y * v.z;
      float z = rotation.x * v.z - rotation.y * v.x;
      return vec3(x, rotation.z * v.y - rotation.w * z, rotation.w * v.y + rotation.z * z);
    }
    void main() {
      vec3 p = rotate((position - vec3(0.0, centerY, 0.0)) * normalization);
      float w = 1.0 - p.z * 0.12;
      gl_Position = vec4(p.xy * fit, -p.z * 0.5, w);
      surfaceNormal = rotate(normal);
    }
  `;
  const fragmentSource = `
    precision mediump float;
    uniform vec3 color;
    uniform float dimmed;
    uniform float opacity;
    varying vec3 surfaceNormal;
    void main() {
      vec3 n = normalize(surfaceNormal);
      vec3 key = normalize(vec3(-0.55, 0.8, 0.95));
      float diffuse = max(0.0, dot(n, key));
      float fill = max(0.0, dot(n, normalize(vec3(0.8, 0.15, 0.6))));
      float shine = pow(max(dot(n, normalize(key + vec3(0.0, 0.0, 1.0))), 0.0), 30.0);
      float luminance = dot(color, vec3(0.2126, 0.7152, 0.0722));
      vec3 base = mix(color, vec3(luminance), 0.76 * dimmed) * (1.0 - 0.48 * dimmed);
      vec3 light = base * (0.23 + 0.64 * diffuse + 0.21 * fill) + vec3(0.075) * shine;
      gl_FragColor = vec4(pow(light, vec3(1.0 / 2.2)), opacity);
    }
  `;

  // Both local GLBs use identity transforms, float vertex data and uint16 indices.
  function readModel(bytes) {
    const view = new DataView(bytes);
    if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 ||
        view.getUint32(8, true) !== bytes.byteLength) throw new Error('Invalid lung model');
    const jsonLength = view.getUint32(12, true);
    const dataOffset = 28 + jsonLength;
    const model = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, jsonLength)));
    function values(id, ArrayType, components) {
      const accessor = model.accessors[id];
      const buffer = model.bufferViews[accessor.bufferView];
      return new ArrayType(bytes, dataOffset + (buffer.byteOffset || 0) + (accessor.byteOffset || 0),
        accessor.count * components);
    }
    return model.meshes.map(mesh => {
      const part = mesh.primitives[0];
      return {
        key: mesh.name.toLowerCase().replace(/ lobe$/, '').replace(' ', '-'),
        positions: values(part.attributes.POSITION, Float32Array, 3),
        normals: values(part.attributes.NORMAL, Float32Array, 3),
        indices: values(part.indices, Uint16Array, 1),
        color: model.materials[part.material].pbrMetallicRoughness.baseColorFactor.slice(0, 3)
      };
    });
  }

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

  function projectionSpan(width, height) {
    return magnification * framing * Math.min(width * .8, height);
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
    const span = projectionSpan(width, height) / (2 * radius);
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

  function makeRenderer(gl, model) {
    const shaders = [];
    const buffers = [];
    const program = gl.createProgram();
    function upload(target, data) {
      const buffer = gl.createBuffer();
      buffers.push(buffer);
      gl.bindBuffer(target, buffer);
      gl.bufferData(target, data, gl.STATIC_DRAW);
      return buffer;
    }
    function dispose() {
      buffers.forEach(buffer => gl.deleteBuffer(buffer));
      gl.deleteProgram(program);
      shaders.forEach(shader => gl.deleteShader(shader));
    }
    try {
      for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]]) {
        const shader = gl.createShader(type);
        shaders.push(shader);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error('Shader unavailable');
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Renderer unavailable');
      const uploadChunks = chunks => chunks.map(lobe => ({
        key: lobe.key,
        positions: upload(gl.ARRAY_BUFFER, lobe.positions),
        normals: upload(gl.ARRAY_BUFFER, lobe.normals),
        indices: upload(gl.ELEMENT_ARRAY_BUFFER, lobe.indices),
        count: lobe.indices.length,
        color: lobe.color
      }));
      const lobes = uploadChunks(model.surface);
      const airways = uploadChunks(model.airway);
      const position = gl.getAttribLocation(program, 'position');
      const normal = gl.getAttribLocation(program, 'normal');
      const rotation = gl.getUniformLocation(program, 'rotation');
      const fit = gl.getUniformLocation(program, 'fit');
      const color = gl.getUniformLocation(program, 'color');
      const dimmed = gl.getUniformLocation(program, 'dimmed');
      const opacity = gl.getUniformLocation(program, 'opacity');
      gl.useProgram(program);
      gl.uniform1f(gl.getUniformLocation(program, 'normalization'), 1 / radius);
      gl.uniform1f(gl.getUniformLocation(program, 'centerY'), centerY);
      gl.enable(gl.DEPTH_TEST);
      gl.enableVertexAttribArray(position);
      gl.enableVertexAttribArray(normal);
      function drawChunks(chunks, selected) {
        for (const part of chunks) {
          gl.bindBuffer(gl.ARRAY_BUFFER, part.positions);
          gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 0, 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, part.normals);
          gl.vertexAttribPointer(normal, 3, gl.FLOAT, false, 0, 0);
          gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, part.indices);
          gl.uniform3fv(color, part.color);
          gl.uniform1f(dimmed, selected && selected !== part ? 1 : 0);
          gl.drawElements(gl.TRIANGLES, part.count, gl.UNSIGNED_SHORT, 0);
        }
      }
      return {
        dispose,
        draw() {
          const size = canvas.getBoundingClientRect();
          if (!size.width || !size.height || gl.isContextLost()) return;
          const ratio = Math.min(window.devicePixelRatio || 1, 2, 1800 / Math.max(size.width, size.height));
          const width = Math.max(1, Math.round(size.width * ratio));
          const height = Math.max(1, Math.round(size.height * ratio));
          if (canvas.width !== width) canvas.width = width;
          if (canvas.height !== height) canvas.height = height;
          const span = projectionSpan(width, height);
          gl.viewport(0, 0, width, height);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          gl.uniform2f(fit, span / width, span / height);
          gl.uniform4f(rotation, Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch));
          const selected = lobes.find(lobe => lobe.key === lobeSelect?.value);
          gl.uniform1f(opacity, 1);
          if (layer === 'combined') {
            // A depth prepass keeps inner lobe surfaces from accumulating opacity.
            gl.colorMask(false, false, false, false);
            drawChunks(lobes, selected);
            gl.colorMask(true, true, true, true);
            gl.depthFunc(gl.LEQUAL);
            gl.enable(gl.BLEND);
            gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            gl.uniform1f(opacity, selected ? 0.51 : 0.34);
            drawChunks(lobes, selected);
            gl.disable(gl.BLEND);
            gl.depthFunc(gl.LESS);
            gl.clear(gl.DEPTH_BUFFER_BIT);
            gl.uniform1f(opacity, 1);
          } else if (layer === 'surface') drawChunks(lobes, selected);
          if (layer !== 'surface') drawChunks(airways, null);
        }
      };
    } catch (error) {
      dispose();
      throw error;
    }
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
      renderer?.draw();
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
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 16000);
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
        const load = async file => {
          const response = await fetch(assets + file, { signal: abort.signal });
          if (!response.ok) throw new Error('Model request failed');
          return readModel(await response.arrayBuffer());
        };
        const [surface, airway] = await Promise.all([load('hra-lung-lobes.glb'), load('hra-airways.glb')]);
        const parsed = { surface, airway };
        parsed.occluders = { surface: indexFaces(surface), airway: indexFaces(airway) };
        if (id !== loadId) return;
        cachedModel = parsed;
      }
      renderer = makeRenderer(gl, cachedModel);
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
      renderer.draw();
      placeMarkers();
      canvas.focus({ preventScroll: true });
    } catch {
      if (id === loadId) showPoster('三维模型暂时无法载入，当前展示前视图。可再次点击重试。');
    } finally {
      clearTimeout(timeout);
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
