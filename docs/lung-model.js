/* On-demand viewer for our local five-lobe derivative of the HRA reference organ. */
(() => {
  'use strict';

  const stage = document.querySelector('[data-lung-stage]');
  if (!stage) return;
  const canvas = stage.querySelector('[data-lung-canvas]');
  const start = stage.querySelector('[data-lung-start]');
  const controls = stage.querySelector('[data-lung-controls]');
  const status = stage.querySelector('[data-lung-status]');
  const picker = document.querySelector('[data-lung-picker]');
  const lobeSelect = picker?.querySelector('[data-lung-lobe]');
  const modelUrl = new URL('./public/anatomy/hra-lung-lobes.glb', document.baseURI);
  const step = Math.PI / 12;
  let yaw = 0;
  let pitch = 0;
  let pointer = null;
  let renderer = null;
  let frame = 0;
  let loadId = 0;
  let cachedModel = null;

  const vertexSource = `
    attribute vec3 position;
    attribute vec3 normal;
    uniform float normalization;
    uniform vec4 rotation;
    uniform vec2 fit;
    varying vec3 surfaceNormal;
    vec3 rotate(vec3 v) {
      float x = rotation.x * v.x + rotation.y * v.z;
      float z = rotation.x * v.z - rotation.y * v.x;
      return vec3(x, rotation.z * v.y - rotation.w * z, rotation.w * v.y + rotation.z * z);
    }
    void main() {
      vec3 p = rotate(position * normalization);
      float w = 1.0 - p.z * 0.12;
      gl_Position = vec4(p.xy * fit, -p.z * 0.5, w);
      surfaceNormal = rotate(normal);
    }
  `;
  const fragmentSource = `
    precision mediump float;
    uniform vec3 color;
    uniform float dimmed;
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
      gl_FragColor = vec4(pow(light, vec3(1.0 / 2.2)), 1.0);
    }
  `;

  // The shipped glTF has one scene, five identity-transform meshes, float positions
  // and normals, and unsigned-short triangle indices. It has no external resources.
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
    let radius = 0;
    const lobes = model.meshes.map(mesh => {
      const part = mesh.primitives[0];
      const bounds = model.accessors[part.attributes.POSITION];
      radius = Math.max(radius, ...bounds.max.map(Math.abs), ...bounds.min.map(Math.abs));
      return {
        key: mesh.name.toLowerCase().replace(/ lobe$/, '').replace(' ', '-'),
        positions: values(part.attributes.POSITION, Float32Array, 3),
        normals: values(part.attributes.NORMAL, Float32Array, 3),
        indices: values(part.indices, Uint16Array, 1),
        color: model.materials[part.material].pbrMetallicRoughness.baseColorFactor.slice(0, 3)
      };
    });
    if (!radius || !lobes.length) throw new Error('Empty lung model');
    return { lobes, radius };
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
      const lobes = model.lobes.map(lobe => ({
        key: lobe.key,
        positions: upload(gl.ARRAY_BUFFER, lobe.positions),
        normals: upload(gl.ARRAY_BUFFER, lobe.normals),
        indices: upload(gl.ELEMENT_ARRAY_BUFFER, lobe.indices),
        count: lobe.indices.length,
        color: lobe.color
      }));
      const position = gl.getAttribLocation(program, 'position');
      const normal = gl.getAttribLocation(program, 'normal');
      const rotation = gl.getUniformLocation(program, 'rotation');
      const fit = gl.getUniformLocation(program, 'fit');
      const color = gl.getUniformLocation(program, 'color');
      const dimmed = gl.getUniformLocation(program, 'dimmed');
      gl.useProgram(program);
      gl.uniform1f(gl.getUniformLocation(program, 'normalization'), 1 / model.radius);
      gl.enable(gl.DEPTH_TEST);
      gl.enableVertexAttribArray(position);
      gl.enableVertexAttribArray(normal);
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
          const span = 0.82 * Math.min(width, height);
          gl.viewport(0, 0, width, height);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          gl.uniform2f(fit, span / width, span / height);
          gl.uniform4f(rotation, Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch));
          const selected = lobes.find(lobe => lobe.key === lobeSelect?.value);
          for (const lobe of lobes) {
            gl.bindBuffer(gl.ARRAY_BUFFER, lobe.positions);
            gl.vertexAttribPointer(position, 3, gl.FLOAT, false, 0, 0);
            gl.bindBuffer(gl.ARRAY_BUFFER, lobe.normals);
            gl.vertexAttribPointer(normal, 3, gl.FLOAT, false, 0, 0);
            gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, lobe.indices);
            gl.uniform3fv(color, lobe.color);
            gl.uniform1f(dimmed, selected && selected !== lobe ? 1 : 0);
            gl.drawElements(gl.TRIANGLES, lobe.count, gl.UNSIGNED_SHORT, 0);
          }
        }
      };
    } catch (error) {
      dispose();
      throw error;
    }
  }

  function repaint() {
    if (!renderer || frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      renderer?.draw();
    });
  }

  function showPoster(message) {
    loadId++;
    renderer?.dispose();
    renderer = null;
    pointer = null;
    delete stage.dataset.ready;
    stage.removeAttribute('aria-busy');
    canvas.hidden = true;
    controls.hidden = true;
    if (picker) picker.hidden = true;
    start.hidden = false;
    start.disabled = false;
    status.textContent = message;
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
        const response = await fetch(modelUrl, { signal: abort.signal });
        if (!response.ok) throw new Error('Model request failed');
        const parsed = readModel(await response.arrayBuffer());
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
        picker.hidden = false;
      }
      stage.removeAttribute('aria-busy');
      status.textContent = '拖动模型或使用方向键旋转。';
      renderer.draw();
      canvas.focus({ preventScroll: true });
    } catch {
      if (id === loadId) showPoster('三维模型暂时无法载入，当前展示前视图。可再次点击重试。');
    } finally {
      clearTimeout(timeout);
    }
  }

  function turn(horizontal, vertical) {
    yaw = (yaw + horizontal) % (2 * Math.PI);
    pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, pitch + vertical));
    repaint();
  }
  function reset() {
    yaw = pitch = 0;
    repaint();
  }
  start.hidden = false;
  start.addEventListener('click', openModel);
  lobeSelect?.addEventListener('change', repaint);
  for (const button of controls.querySelectorAll('[data-lung-turn]')) {
    button.addEventListener('click', () => {
      if (button.dataset.lungTurn === 'reset') reset();
      else turn(button.dataset.lungTurn === 'left' ? -step : step, 0);
    });
  }
  canvas.style.touchAction = 'none';
  canvas.addEventListener('pointerdown', event => {
    if (!renderer || pointer || event.button !== 0) return;
    pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
    canvas.setPointerCapture(event.pointerId);
  });
  canvas.addEventListener('pointermove', event => {
    if (!pointer || pointer.id !== event.pointerId) return;
    const sensitivity = Math.PI / Math.max(160, Math.min(canvas.clientWidth, canvas.clientHeight));
    turn((event.clientX - pointer.x) * sensitivity, (event.clientY - pointer.y) * sensitivity);
    pointer.x = event.clientX;
    pointer.y = event.clientY;
  });
  canvas.addEventListener('lostpointercapture', () => { pointer = null; });
  canvas.addEventListener('keydown', event => {
    switch (event.key) {
      case 'ArrowLeft': turn(-step, 0); break;
      case 'ArrowRight': turn(step, 0); break;
      case 'ArrowUp': turn(0, -step); break;
      case 'ArrowDown': turn(0, step); break;
      case 'Home': reset(); break;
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
