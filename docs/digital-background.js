// A single sheet of decimal type catches light along two slowly drifting folds.
// The static backgrounds are captures of this renderer at time zero.
function createDigitalRenderer(canvas) {
  const gl = canvas.getContext('webgl', {
    alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power',
  });
  if (!gl) return null;
  const vertex = `
    attribute vec2 position;
    varying vec2 uv;
    void main() {
      uv = vec2(.5 + .5 * position.x, .5 - .5 * position.y);
      gl_Position = vec4(position, 0., 1.);
    }`;
  const fragment = `
    precision highp float;
    varying vec2 uv;
    uniform sampler2D digits;
    uniform vec2 size, lamp;
    uniform float time, travel, reading, follow;

    float bell(float x) { return exp(-x*x); }
    float hash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * .1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }
    void main() {
      float x = uv.x;
      float landscape = smoothstep(.78, 1.32, size.x / size.y);
      float t = time * .14, s = travel * .28;
      float arc = sin(6.8*x + .31*t + .65*s + .47);
      float curl = sin(12.3*x - .22*t - .47*s - .84);
      float ridge = mix(.65,.57,landscape) - .19*x + .116*arc + .042*curl;
      float gap = .155 + .075*sin(5.7*x + .23*t - .54*s + .4);
      float y = uv.y - ridge;
      float width = .090 + .022*sin(5.*x - .29*t + s);
      float ribbon = bell(y / width);
      float lip = bell((y + .022) / (.038 + .012*(1.+curl)));
      float lower = bell((y - gap) / (.077 + .02*(1.+arc)));
      float mist = bell((y - .015) / .22);
      float amber = bell((x - (.72 + .085*sin(.56*t + .6*s))) / .208);
      float jade = bell((x - (.46 + .082*cos(.41*t - s))) / .255);

      // The hand adds a broad grazing light; the underlying flow keeps its own pace.
      vec2 q = (uv - lamp) * size / min(size.x, size.y);
      q.y += .24*q.x;
      vec2 spot = q / vec2(.215, .150);
      float touchLight = follow * exp(-dot(spot, spot));
      float reflected = touchLight * (.34 + .66*ribbon);
      float face = mix(smoothstep(.34,.61,uv.y), smoothstep(.26,.65,x), landscape);
      float level = mix(.24 + .76*face, .43, reading);

      vec3 color = mix(vec3(.026,.066,.090), vec3(.058,.099,.155), x);
      color += vec3(.021,.048,.071)*mist + vec3(.024,.020,.054)*bell((uv.y-.19)/.40)*x;
      vec3 air = vec3(.064,.178,.201)*mist*(.45+.55*jade);
      air += vec3(.056,.205,.205)*lower*(.54+.46*jade);
      float sheen = bell((y + .05 + .015*sin(8.*x - .51*t + s)) / .031);
      air += amber*(vec3(.30,.16,.060)*bell(y/.16) + vec3(.28,.17,.055)*lip + vec3(.10,.063,.023)*sheen);
      air += vec3(.07,.19,.185)*ribbon*jade + vec3(.25,.19,.092)*reflected;

      // Warp both type and light through the same fold. Glyph identity is stable over time.
      vec2 page = uv * size;
      page.y -= size.y * (.48*(ridge-.48) + .014*sin(9.*x + uv.y*4. + .26*t));
      page.y += 7.*travel + 2.5*sin(t*.44);
      page.x += 5.*sin(7.*uv.y + 3.*x + .23*t) + 2.8*cos(t*.35 + s);
      vec2 cells = page / (vec2(13.6, 18.0)*mix(.87,1.,landscape));
      vec2 id = floor(cells);
      float seed = hash(id);
      vec2 local = fract(cells);
      vec2 glyph = vec2((floor(seed*10.) + clamp(local.x,.018,.982))*.1, clamp(local.y,.018,.982));
      float ink = texture2D(digits, glyph).a;
      float exposure = .022*mist + (.29+.62*amber+.20*jade)*ribbon
                       + .40*lower + .69*touchLight;
      vec3 inkColor = mix(vec3(.56,.92,.88), vec3(1.,.87,.61), clamp(amber*.9 + touchLight*.30,0.,1.));
      color += level*(air + (1.-.34*reading)*inkColor*ink*min(1.15,exposure)*(.36+.64*seed));
      color += (hash(floor(gl_FragCoord.xy))-.5)*.009;
      gl_FragColor = vec4(color / (1. + .12*color), 1.);
    }`;

  const program = gl.createProgram(), buffer = gl.createBuffer(), texture = gl.createTexture();
  const shaders = [];
  function dispose() {
    gl.deleteTexture(texture); gl.deleteBuffer(buffer);
    for (const shader of shaders) gl.deleteShader(shader);
    gl.deleteProgram(program);
  }
  try {
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const shader = gl.createShader(type);
      shaders.push(shader);
      gl.shaderSource(shader, source); gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 3,-1, -1,3]), gl.STATIC_DRAW);
    const pos = gl.getAttribLocation(program, 'position');
    gl.enableVertexAttribArray(pos); gl.vertexAttribPointer(pos, 2, gl.FLOAT, false, 0, 0);

    const atlas = document.createElement('canvas');
    atlas.width = 320; atlas.height = 36;
    const ctx = atlas.getContext('2d');
    ctx.font = '500 26px Consolas, "Courier New", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = 'white';
    for (let i = 0; i < 10; i++) ctx.fillText(String(i), i*32 + 16, 19);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.LINEAR);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);
    if (gl.getError() !== gl.NO_ERROR) throw new Error('Cannot upload digit texture');
    const u = {};
    for (const name of ['size','lamp','time','travel','reading','follow']) u[name] = gl.getUniformLocation(program, name);
    return {
      resize(w, h, ratio) {
        const width = Math.max(1, Math.round(w*ratio)), height = Math.max(1, Math.round(h*ratio));
        if (width !== canvas.width || height !== canvas.height) { canvas.width = width; canvas.height = height; }
        gl.viewport(0, 0, width, height); gl.uniform2f(u.size, w, h);
      },
      draw(t, scroll, reading, x, y, strength) {
        gl.uniform1f(u.time, t); gl.uniform1f(u.travel, scroll); gl.uniform1f(u.reading, reading);
        gl.uniform2f(u.lamp, x, y); gl.uniform1f(u.follow, strength);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      },
      dispose,
    };
  } catch (error) { dispose(); throw error; }
}

(() => {
  const backdrop = document.querySelector('.page-backdrop');
  const canvas = backdrop.querySelector('.digital-field');
  const still = backdrop.querySelector('.digital-still'), reflection = backdrop.querySelector('.digital-reflection');
  const button = document.querySelector('.light-playback');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let renderer, tried = false, wanted = !navigator.connection?.saveData, suspended = false;
  let frame = 0, previous = 0, time = 0, w = 1, h = 1, scroll = 0, reading = 0;
  let tracking = false, strength = 0, x = .7, y = .46, aimX = x, aimY = y;
  const allowed = () => !reduced.matches && document.documentElement.dataset.motion === 'full';
  const visible = () => !suspended && !document.hidden;
  const travelAt = () => Math.log1p(Math.max(0, scrollY) / h) * 2;
  const readingAt = () => Math.min(1, Math.max(0, scrollY / h));

  function paint() {
    if (renderer) renderer.draw(time, scroll, reading, x, y, strength);
    else {
      still.style.transform = 'scale(1.035) translate(' + (.62*Math.sin(time*.09 + scroll*.2)).toFixed(3) + '%,'
        + (.62*Math.sin(time*.065 + scroll*.43)).toFixed(3) + '%)';
      backdrop.style.setProperty('--still-opacity', (1 - .55*reading).toFixed(3));
      reflection.style.transform = 'translate3d(' + (x*w).toFixed(1) + 'px,' + (y*h).toFixed(1) + 'px,0) translate(-50%,-50%)';
      reflection.style.opacity = (strength*(1-.35*reading)).toFixed(3);
    }
  }
  function resize() {
    w = Math.max(1, backdrop.clientWidth); h = Math.max(1, backdrop.clientHeight);
    if (renderer) renderer.resize(w, h, Math.min(devicePixelRatio || 1, 1.35, Math.sqrt(1500000 / (w*h))));
    if (visible() && backdrop.dataset.renderer !== 'still') paint();
  }
  function tick(now) {
    frame = 0;
    if (!wanted || !allowed() || !visible()) return;
    const interval = (tracking || strength > .01) ? 1000/36 : 1000/24;
    if (!previous || now-previous >= interval-1) {
      const dt = previous ? (now-previous)/1000 : 1/60;
      previous = now;
      time += Math.min(dt, .24);
      const ease = 1-Math.exp(-dt/.19), drift = 1-Math.exp(-dt/.43);
      x += (aimX-x)*ease; y += (aimY-y)*ease;
      strength += ((tracking ? 1 : 0)-strength) * (1-Math.exp(-dt/(tracking ? .25 : .85)));
      scroll += (travelAt()-scroll)*drift; reading += (readingAt()-reading)*drift;
      paint();
    }
    frame = requestAnimationFrame(tick);
  }
  function sync() {
    cancelAnimationFrame(frame); frame = previous = 0;
    button.hidden = !allowed();
    button.dataset.state = wanted ? 'playing' : 'paused';
    button.textContent = wanted ? '暂停背景光影' : '播放背景光影';
    if (!allowed()) {
      backdrop.dataset.renderer = 'still';
      still.style.removeProperty('transform'); backdrop.style.removeProperty('--still-opacity');
      tracking = false; strength = 0;
      return;
    }
    if (!visible()) { tracking = false; strength = 0; return; }
    if (!wanted) return;
    if (!tried) {
      tried = true;
      try { renderer = createDigitalRenderer(canvas); } catch { renderer = null; }
    }
    backdrop.dataset.renderer = renderer ? 'field' : 'image';
    scroll = travelAt(); reading = readingAt();
    resize();
    frame = requestAnimationFrame(tick);
  }
  document.addEventListener('pointermove', event => {
    if (event.pointerType !== 'mouse' && !(event.pointerType === 'pen' && !event.buttons)) return;
    if (!wanted || !allowed() || !visible()) return;
    aimX = event.clientX/w; aimY = event.clientY/h;
    if (!tracking && strength < .02) { x = aimX; y = aimY; }
    tracking = true;
  }, { passive: true });
  const leave = () => { tracking = false; };
  document.documentElement.addEventListener('pointerleave', leave);
  document.addEventListener('pointercancel', leave);
  document.addEventListener('pointerdown', event => { if (event.pointerType === 'touch') leave(); }, { passive: true });
  addEventListener('blur', leave);
  button.addEventListener('click', () => { wanted = !wanted; leave(); sync(); });
  canvas.addEventListener('webglcontextlost', event => {
    event.preventDefault(); renderer?.dispose(); renderer = null; tried = true;
    backdrop.dataset.renderer = 'image'; sync();
  });
  canvas.addEventListener('webglcontextrestored', () => { tried = false; sync(); });
  addEventListener('resize', resize, { passive: true });
  addEventListener('lungsight:motionchange', sync);
  document.addEventListener('visibilitychange', sync);
  addEventListener('pagehide', () => { suspended = true; sync(); });
  addEventListener('pageshow', () => { suspended = false; sync(); });
  sync();
})();
