/* Registered HRA lung and airway geometry shared by the overview and the teaching atlas. */
const LungAnatomy = (() => {
  'use strict';
  const centerY = 0.02271;
  const radius = 0.138;
  const framing = 0.84;

  function projectionSpan(width, height, magnification = 1) {
    return magnification * framing * Math.min(width * .8, height);
  }

  const vertexSource = `
    attribute vec3 position;
    attribute vec3 normal;
    uniform float normalization;
    uniform vec4 rotation;
    uniform float centerY;
    uniform vec2 fit;
    varying vec3 surfaceNormal;
    varying vec3 viewPosition;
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
      viewPosition = p;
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

  const heroFragment = `
    precision mediump float;
    uniform vec2 lamp;
    uniform vec3 color;
    uniform float opacity, airwayMaterial;
    varying vec3 surfaceNormal;
    varying vec3 viewPosition;
    void main() {
      vec3 n = normalize(surfaceNormal);
      vec3 key = normalize(vec3(-.48 + .62*lamp.x, .76 + .30*lamp.y, .82));
      float diffuse = max(dot(n, key), 0.);
      float fill = max(dot(n, normalize(vec3(.82,-.18,.72))), 0.);
      float rim = pow(1. - abs(n.z), 2.);
      float spec = pow(max(dot(n, normalize(key + vec3(0.,0.,1.))),0.), 19.);
      vec2 d = (viewPosition.xy - lamp) / vec2(.58,.53);
      float warm = exp(-dot(d,d));
      vec2 band = vec2(d.x, (d.y + .28*d.x)/.49);
      float streak = exp(-dot(band,band));
      vec3 shell = vec3(.043,.125,.172) + vec3(.108,.355,.35)*diffuse
                 + vec3(.036,.107,.154)*fill + vec3(.16,.44,.42)*rim;
      shell += warm*vec3(.57,.33,.11)*(.24 + .65*diffuse) + streak*vec3(.12,.074,.026);
      vec3 branch = mix(vec3(.43,.74,.70),vec3(.90,.72,.46),.24+.72*warm);
      branch *= (.35 + .65*diffuse + .19*fill) * (.92 + .08*color.r);
      vec3 lit = mix(shell, branch, airwayMaterial) + (.11+.12*airwayMaterial)*spec;
      gl_FragColor = vec4(lit, opacity);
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

  let geometry;
  function load() {
    if (geometry) return geometry;
    const abort = new AbortController();
    const timeout = setTimeout(() => abort.abort(), 16000);
    async function read(file) {
      const response = await fetch('./public/anatomy/' + file, { signal: abort.signal });
      if (!response.ok) throw new Error('Model request failed');
      return readModel(await response.arrayBuffer());
    }
    geometry = Promise.all([read('hra-lung-lobes.glb'), read('hra-airways.glb')])
      .then(([surface, airway]) => ({ surface, airway }))
      .catch(error => { geometry = null; abort.abort(); throw error; })
      .finally(() => clearTimeout(timeout));
    return geometry;
  }

  function createRenderer(gl, model, illuminated = false) {
    const canvas = gl.canvas;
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
      for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, illuminated ? heroFragment : fragmentSource]]) {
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
      const lamp = gl.getUniformLocation(program, 'lamp');
      const airwayMaterial = gl.getUniformLocation(program, 'airwayMaterial');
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
        draw({ yaw = 0, pitch = 0, layer = 'combined', lobe, scale = 1, lightX = .27, lightY = .28 } = {}) {
          const size = canvas.getBoundingClientRect();
          if (!size.width || !size.height || gl.isContextLost()) return;
          const ratio = Math.min(window.devicePixelRatio || 1, 2, 1800 / Math.max(size.width, size.height));
          const width = Math.max(1, Math.round(size.width * ratio));
          const height = Math.max(1, Math.round(size.height * ratio));
          if (canvas.width !== width) canvas.width = width;
          if (canvas.height !== height) canvas.height = height;
          const span = projectionSpan(width, height, scale);
          gl.viewport(0, 0, width, height);
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
          gl.uniform2f(fit, span / width, span / height);
          gl.uniform4f(rotation, Math.cos(yaw), Math.sin(yaw), Math.cos(pitch), Math.sin(pitch));
          gl.uniform2f(lamp, lightX, lightY);
          gl.uniform1f(airwayMaterial, 0);
          const selected = lobes.find(part => part.key === lobe);
          gl.uniform1f(opacity, 1);
          if (layer === 'combined') {
            // A depth prepass keeps inner lobe surfaces from accumulating opacity.
            gl.colorMask(false, false, false, false);
            drawChunks(lobes, selected);
            gl.colorMask(true, true, true, true);
            gl.depthFunc(gl.LEQUAL);
            gl.enable(gl.BLEND);
            gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
            gl.uniform1f(opacity, illuminated ? .90 : (selected ? .51 : .34));
            drawChunks(lobes, selected);
            gl.disable(gl.BLEND);
            gl.depthFunc(gl.LESS);
            gl.clear(gl.DEPTH_BUFFER_BIT);
            gl.uniform1f(opacity, 1);
          } else if (layer === 'surface') drawChunks(lobes, selected);
          if (layer !== 'surface') {
            gl.uniform1f(airwayMaterial, 1);
            drawChunks(airways, null);
          }
        }
      };
    } catch (error) {
      dispose();
      throw error;
    }
  }

  return { centerY, radius, projectionSpan, load, createRenderer };
})();
