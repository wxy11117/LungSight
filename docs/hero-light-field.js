/* The atlas contains 11 registered projections of the lungs, from −20° to +20°.
   The spare tile carries the glyph strip baked by tools/render_lung_light.py. */
async function createLungLightField(canvas) {
  const gl = canvas.getContext('webgl', {
    alpha: true, premultipliedAlpha: false, antialias: false, depth: false,
    stencil: false, powerPreference: 'low-power',
  });
  if (!gl) throw new Error('WebGL unavailable');

  const vertex = `
    attribute vec2 position;
    varying vec2 uv;
    void main() {
      uv = vec2(.5 + position.x * .5, .5 - position.y * .5);
      gl_Position = vec4(position, 0., 1.);
    }`;
  const fragment = `
    precision highp float;
    varying vec2 uv;
    uniform sampler2D poses;
    uniform vec2 lamp;
    uniform float phase, follow;
    const vec2 tile = vec2(400., 368.);
    const vec2 sheet = tile * vec2(4., 3.);
    vec3 pose(float i) {
      vec2 xy = vec2(mod(i, 4.), floor(i / 4.));
      return texture2D(poses, (xy * tile + .5 + uv * (tile - 1.)) / sheet).rgb;
    }
    float beam(vec2 p, vec2 center, vec2 spread, float tilt) {
      vec2 v = p - center;
      v.y -= v.x * tilt; v /= spread;
      return exp(-dot(v, v));
    }
    void main() {
      float frame = (20. + 18.5 * sin(phase - .63)) / 4.;
      vec3 f = mix(pose(floor(frame)), pose(floor(frame) + 1.), fract(frame));
      float coverage = max(.95 * f.r, min(1., 2.6 * f.b));
      vec2 p = vec2((154. + uv.x * 532.) / 840., uv.y);
      vec2 fillPos = vec2(.385 + .075 * cos(phase), .72 + .07 * sin(phase));
      // Feather the light past the silhouette, including the edges of the cropped texture.
      vec2 edge = smoothstep(vec2(0.), vec2(.15), min(uv, 1. - uv));
      float warmHaze = .20 * beam(p, lamp - vec2(.036, .006), vec2(.23, .20), -.32);
      float coolHaze = .09 * beam(p, fillPos, vec2(.23, .28), -.43);
      float veil = (warmHaze + coolHaze) * edge.x * edge.y;
      float alpha = coverage + (1. - coverage) * veil;
      if (alpha < .004) { gl_FragColor = vec4(0.); return; }
      float key = beam(p, lamp, vec2(.142, .183), -.32);
      float streak = beam(p, lamp - vec2(.068, .009), vec2(.25, .084), -.26);
      float fill = beam(p, fillPos, vec2(.155, .245), -.54) * (1. - follow * .48);
      vec3 color = vec3(.028, .063, .10) + vec3(.10, .23, .31) * f.g
                   + vec3(.14, .29, .30) * f.b;
      color += vec3(.70, .42, .12) * key * (.16 + .40*f.r + .61*f.g + .55*f.b);
      color += vec3(.19, .075, .012) * streak;
      color += vec3(.18, .45, .48) * fill * (.24*f.r + .68*f.g + .6*f.b);
      vec2 pixel = p * vec2(840., 490.);
      vec2 cell = vec2(7., 8.);
      vec2 id = floor(pixel / cell);
      float seed = fract(sin(dot(id, vec2(12.9898, 78.233))) * 43758.5453);
      float exposure = (key + .85*fill) * (.5*f.r + .8*f.g + .72*f.b) + .16*f.b;
      float symbol = mod(floor(9.*seed + 5.*exposure + .38*sin(phase + 6.28*seed)), 13.);
      vec2 glyph = vec2(3., 2.) * tile + vec2(7.*symbol, 0.) + clamp(mod(pixel, cell), vec2(.5), cell - .5);
      float ink = texture2D(poses, glyph / sheet).r;
      color += vec3(.61, .74, .63) * ink * smoothstep(.14, .95, exposure) * (.62 + .38*seed);
      vec3 hazeColor = mix(vec3(.30, .65, .71), vec3(.81, .61, .35), warmHaze / max(warmHaze + coolHaze, .0001));
      color = color / (1. + .12 * color);
      gl_FragColor = vec4(mix(hazeColor, color, coverage / alpha), alpha);
    }`;

  const image = new Image();
  image.src = canvas.dataset.src;
  await image.decode();
  if (gl.isContextLost()) throw new Error('WebGL context lost');
  const program = gl.createProgram();
  const shaders = [];
  const buffer = gl.createBuffer();
  const texture = gl.createTexture();
  function dispose() {
    gl.deleteTexture(texture);
    gl.deleteBuffer(buffer);
    for (const shader of shaders) gl.deleteShader(shader);
    gl.deleteProgram(program);
  }
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      shaders.push(shader);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(pos);
    gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
    if (gl.getError() !== gl.NO_ERROR) throw new Error('Lighting atlas could not be uploaded');
    const phase = gl.getUniformLocation(program, 'phase');
    const lamp = gl.getUniformLocation(program, 'lamp');
    const follow = gl.getUniformLocation(program, 'follow');
    return {
      resize() {
        const w = canvas.clientWidth, h = canvas.clientHeight;
        if (!w || !h) return;
        const ratio = Math.min(devicePixelRatio || 1, 1.35, 1000 / w, 1000 / h);
        const width = Math.max(1, Math.round(w * ratio)), height = Math.max(1, Math.round(h * ratio));
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width; canvas.height = height;
        }
        gl.viewport(0, 0, width, height);
      },
      draw(time, x, y, strength) {
        gl.uniform1f(phase, time);
        gl.uniform2f(lamp, x, y);
        gl.uniform1f(follow, strength);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
      dispose,
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
