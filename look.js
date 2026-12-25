'use strict';
// Draws the camera onto a canvas with a crop and a colour look. What you see is what gets recorded.
const CROPS = [['full', 'Full'], ['9:16', '9:16'], ['4:5', '4:5'], ['1:1', '1:1'], ['16:9', '16:9'], ['2.39:1', 'Cinema']];
// contrast, saturation, lifted blacks, vignette, grain, shadow tint, highlight tint
const LOOKS = {
  natural: ['Natural', 1, 1, 0, 0, 0, [0, 0, 0], [0, 0, 0]],
  film:    ['Film', .94, .9, .045, .22, .05, [-.01, .01, .02], [.04, .015, -.03]],
  teal:    ['Teal', 1.1, 1.05, 0, .25, .02, [-.05, .015, .055], [.06, .01, -.055]],
  warm:    ['Warm', 1.04, 1.08, .01, .15, 0, [.025, 0, -.02], [.055, .02, -.045]],
  faded:   ['Faded', .84, .72, .09, .1, .04, [.01, 0, .025], [.01, 0, 0]],
  noir:    ['Noir', 1.28, 0, 0, .45, .07, [0, 0, 0], [0, 0, 0]],
};
function makeRenderer(canvas) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false });
  if (!gl) return null;
  const shader = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  let u;
  function setup() {
    const p = gl.createProgram();
    gl.attachShader(p, shader(gl.VERTEX_SHADER, 'attribute vec2 a; varying vec2 v; void main(){ v = a * .5 + .5; gl_Position = vec4(a, 0., 1.); }'));
    gl.attachShader(p, shader(gl.FRAGMENT_SHADER, `precision highp float; varying vec2 v; uniform sampler2D f; uniform vec2 crop;
      uniform float con, sat, lift, vig, grain, bright, t; uniform vec3 shade, high;
      void main(){
        vec3 c = texture2D(f, (v - .5) * crop + .5).rgb * pow(2., bright);
        float l = dot(c, vec3(.2126, .7152, .0722));
        c = (mix(vec3(l), c, sat) - .5) * con + .5;
        c += shade * (1. - clamp(l, 0., 1.)) + high * clamp(l, 0., 1.);
        c = c * (1. - lift) + lift;
        c *= 1. - vig * smoothstep(.3, .75, distance(v, vec2(.5)));
        c += (fract(sin(dot(gl_FragCoord.xy + t, vec2(12.9898, 78.233))) * 43758.5453) - .5) * grain;
        gl_FragColor = vec4(c, 1.);
      }`));
    gl.linkProgram(p); gl.useProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(p, 'a'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, val] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]])
      gl.texParameteri(gl.TEXTURE_2D, k, val);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    u = Object.fromEntries(['crop', 'con', 'sat', 'lift', 'vig', 'grain', 'bright', 't', 'shade', 'high'].map(n => [n, gl.getUniformLocation(p, n)]));
  }
  setup();
  canvas.addEventListener('webglcontextlost', e => e.preventDefault());
  canvas.addEventListener('webglcontextrestored', setup);
  // `locked` keeps the file the same size if the phone is turned during a take.
  return function draw(video, crop, look, bright, locked) {
    const W = video.videoWidth, H = video.videoHeight;
    if (!W || !H || gl.isContextLost()) return;
    const [cw, ch] = crop === 'full' ? [W, H] : crop.split(':').map(Number);
    const want = locked ? canvas.width / canvas.height : cw / ch;
    const w = Math.min(W, H * want), h = w / want;
    if (!locked) {
      const ow = Math.round(w / 2) * 2, oh = Math.round(h / 2) * 2;
      if (canvas.width !== ow || canvas.height !== oh) { canvas.width = ow; canvas.height = oh; }
    }
    const [, con, sat, lift, vig, grain, shade, high] = LOOKS[look] || LOOKS.natural;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video);
    gl.uniform2f(u.crop, w / W, h / H);
    gl.uniform1f(u.con, con); gl.uniform1f(u.sat, sat); gl.uniform1f(u.lift, lift); gl.uniform1f(u.vig, vig);
    gl.uniform1f(u.grain, grain); gl.uniform1f(u.bright, bright); gl.uniform1f(u.t, performance.now() % 997);
    gl.uniform3fv(u.shade, shade); gl.uniform3fv(u.high, high);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
