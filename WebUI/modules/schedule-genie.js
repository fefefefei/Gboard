import { clamp } from './motion.js';
import { describeGlassEdge } from './glass-edge.js';

function paintSvg(ctx, svg, rect) {
  for (const shape of svg.querySelectorAll('path, line, circle')) {
    const matrix = shape.getScreenCTM();
    const style = getComputedStyle(shape);
    if (!matrix || style.visibility === 'hidden' || style.display === 'none') continue;
    const attr = name => Number(shape.getAttribute(name));
    const path = new Path2D(shape.getAttribute('d') || '');
    if (shape.localName === 'line') {
      path.moveTo(attr('x1'), attr('y1'));
      path.lineTo(attr('x2'), attr('y2'));
    } else if (shape.localName === 'circle') {
      path.arc(attr('cx'), attr('cy'), attr('r'), 0, 2 * Math.PI);
    }
    ctx.save();
    ctx.transform(matrix.a, matrix.b, matrix.c, matrix.d, matrix.e - rect.left, matrix.f - rect.top);
    ctx.globalAlpha *= Number(style.opacity);
    if (style.fill !== 'none') {
      ctx.fillStyle = style.fill;
      ctx.fill(path);
    }
    if (style.stroke !== 'none') {
      ctx.strokeStyle = style.stroke;
      ctx.lineWidth = parseFloat(style.strokeWidth);
      ctx.lineCap = style.strokeLinecap;
      ctx.lineJoin = style.strokeLinejoin;
      ctx.stroke(path);
    }
    ctx.restore();
  }
}

function mountGenie(foot, card) {
  const canvas = document.createElement('canvas');
  canvas.className = 'schedule-genie';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.hidden = true;
  foot.prepend(canvas);
  const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true });
  if (!gl) return null;
  const shader = (type, source) => {
    const item = gl.createShader(type);
    gl.shaderSource(item, source);
    gl.compileShader(item);
    return item;
  };
  const program = gl.createProgram();
  const maxControls = 4;
  gl.attachShader(program, shader(gl.VERTEX_SHADER, `
    attribute vec2 point;
    varying vec2 uv;
    varying mediump vec2 position;
    uniform vec2 size;
    uniform vec3 bounds;
    uniform vec2 mouth;
    uniform mediump float progress;
    void main() {
      uv = point;
      float bend = smoothstep(0.0, 0.4, progress);
      float drain = clamp((progress - 0.3) / 0.7, 0.0, 1.0);
      float bottom = mix(bounds.z, size.y, bend);
      float y = point.y * bottom + drain * (size.y + 4.0);
      float funnel = 0.5 - 0.5 * cos(3.14159265 * clamp(y / size.y, 0.0, 1.0));
      float x = mix(bounds.x + point.x * bounds.y, mouth.x + (point.x - 0.5) * mouth.y, bend * funnel);
      position = vec2(x, y);
      gl_Position = vec4(x / size.x * 2.0 - 1.0, 1.0 - y / size.y * 2.0, 0.0, 1.0);
    }
  `));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, `
    precision mediump float;
    varying vec2 uv;
    varying mediump vec2 position;
    uniform sampler2D image;
    uniform vec4 controls[${maxControls}];
    uniform float progress;
    void main() {
      float uncovered = 1.0;
      for (int i = 0; i < ${maxControls}; i++) {
        vec4 control = controls[i];
        if (control.w > 0.0) {
          vec2 offset = abs(position - control.xy);
          float radius = min(control.z, control.w);
          vec2 ends = control.zw - radius;
          float d = length(max(offset - ends, 0.0));
          uncovered *= smoothstep(radius - 0.5, radius + 0.5, d);
        }
      }
      gl_FragColor = texture2D(image, uv) * uncovered * (1.0 - smoothstep(0.92, 1.0, progress));
    }
  `));
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { canvas.remove(); return null; }
  gl.useProgram(program);
  const sizeUniform = gl.getUniformLocation(program, 'size');
  const boundsUniform = gl.getUniformLocation(program, 'bounds');
  const mouthUniform = gl.getUniformLocation(program, 'mouth');
  const controlsUniform = gl.getUniformLocation(program, 'controls[0]');
  const controlMasks = new Float32Array(maxControls * 4);
  let controls = [];
  const progressUniform = gl.getUniformLocation(program, 'progress');
  const vertices = [];
  for (let y = 0; y < 48; y++) for (let x = 0; x < 16; x++) {
    const l = x / 16, r = (x + 1) / 16, t = y / 48, b = (y + 1) / 48;
    vertices.push(l, t, l, b, r, t, r, t, l, b, r, b);
  }
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(vertices), gl.STATIC_DRAW);
  const point = gl.getAttribLocation(program, 'point');
  gl.enableVertexAttribArray(point);
  gl.vertexAttribPointer(point, 2, gl.FLOAT, false, 0, 0);
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  let geometry = null;
  let destination = null;
  function capture(button, returnTargets) {
    const frame = foot.getBoundingClientRect();
    const rect = card.getBoundingClientRect();
    const trigger = button.getBoundingClientRect();
    if (!rect.width || !rect.height || !trigger.width) return false;
    const ratio = window.devicePixelRatio || 1;
    const picture = document.createElement('canvas');
    picture.width = Math.ceil(rect.width * ratio);
    picture.height = Math.ceil(rect.height * ratio);
    const ctx = picture.getContext('2d');
    ctx.scale(ratio, ratio);
    const paint = el => {
      const style = getComputedStyle(el);
      const box = el.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || !box.width || !box.height) return;
      const x = box.left - rect.left, y = box.top - rect.top;
      ctx.save();
      ctx.globalAlpha *= Number(style.opacity);
      if (el instanceof SVGElement) {
        paintSvg(ctx, el, rect);
        ctx.restore();
        return;
      }
      if (style.overflowY === 'auto' || style.overflowY === 'hidden') {
        ctx.beginPath(); ctx.rect(x, y, box.width, box.height); ctx.clip();
      }
      if (style.backgroundColor !== 'rgba(0, 0, 0, 0)') {
        ctx.fillStyle = style.backgroundColor;
        ctx.beginPath(); ctx.roundRect(x, y, box.width, box.height, Math.min(parseFloat(style.borderRadius) || 0, box.width / 2, box.height / 2)); ctx.fill();
      }
      const directText = [...el.childNodes].filter(node => node.nodeType === Node.TEXT_NODE).map(node => node.textContent.trim()).join(' ');
      if (directText) {
        ctx.fillStyle = style.color;
        ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        const centered = style.textAlign === 'center' || style.justifyItems === 'center' || el instanceof HTMLButtonElement;
        ctx.textAlign = centered ? 'center' : 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(directText, centered ? x + box.width / 2 : x + parseFloat(style.paddingLeft), y + box.height / 2, box.width);
      }
      [...el.children].forEach(paint);
      const edge = describeGlassEdge(el, box);
      if (edge.enabled) {
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(x + 0.5, y + 0.5, Math.max(0, box.width - 1), Math.max(0, box.height - 1), Math.min(parseFloat(style.borderRadius) || 0, box.width / 2, box.height / 2));
        for (const { angle, color, spread } of edge.layers) {
          const gradient = ctx.createConicGradient((angle - 90) * Math.PI / 180, x + box.width / 2, y + box.height / 2);
          gradient.addColorStop(0, color);
          gradient.addColorStop(spread, edge.clear);
          gradient.addColorStop(1 - spread, edge.clear);
          gradient.addColorStop(1, color);
          ctx.strokeStyle = gradient;
          ctx.stroke();
        }
      } else if (el.classList.contains('cal-day') && el.classList.contains('today') && !el.classList.contains('on')) {
        ctx.fillStyle = style.color;
        ctx.beginPath();
        ctx.arc(x + box.width / 2, y + box.height - 4.5, 1.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };
    paint(card);
    const top = rect.top - frame.top;
    const bottom = trigger.top + trigger.height / 2 - frame.top;
    controls = [...button.closest('.schedule-row').querySelectorAll('.schedule-anchor, .goo-pull-btn')];
    const mouths = [trigger, ...returnTargets.filter(Boolean).map(target => target.getBoundingClientRect())];
    const left = Math.min(rect.left, ...mouths.map(mouth => mouth.left)) - frame.left;
    const right = Math.max(rect.right, ...mouths.map(mouth => mouth.right)) - frame.left;
    destination = null;
    geometry = { left, top, width: right - left, height: bottom - top,
      cardX: rect.left - frame.left - left, cardWidth: rect.width, cardHeight: rect.height,
      mouthX: trigger.left + trigger.width / 2 - frame.left - left, mouthWidth: trigger.width };
    const scale = frame.width / foot.offsetWidth;
    canvas.style.left = `${left / scale}px`;
    canvas.style.top = `${top / scale}px`;
    canvas.style.width = `${geometry.width / scale}px`;
    canvas.style.height = `${geometry.height / scale}px`;
    canvas.width = Math.ceil(geometry.width * ratio);
    canvas.height = Math.ceil(geometry.height * ratio);
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, picture);
    return true;
  }
  function retarget(button, progress) {
    const rect = button.getBoundingClientRect();
    const left = foot.getBoundingClientRect().left;
    destination = { x: rect.left + rect.width / 2 - left - geometry.left, width: rect.width, progress };
  }
  function draw(progress) {
    if (!geometry) return;
    canvas.hidden = false;
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    const frame = foot.getBoundingClientRect();
    controlMasks.fill(0);
    controls.forEach((control, index) => {
      if (control.style.visibility === 'hidden') return;
      const rect = control.getBoundingClientRect();
      controlMasks.set([
        rect.left + rect.width / 2 - frame.left - geometry.left,
        rect.top + rect.height / 2 - frame.top - geometry.top,
        rect.width / 2, rect.height / 2
      ], index * 4);
    });
    gl.uniform4fv(controlsUniform, controlMasks);
    gl.uniform2f(sizeUniform, geometry.width, geometry.height);
    gl.uniform3f(boundsUniform, geometry.cardX, geometry.cardWidth, geometry.cardHeight);
    let x = geometry.mouthX, width = geometry.mouthWidth;
    if (destination) {
      const handoff = Math.min(0.25, (1 - destination.progress) / 2);
      const t = destination.progress === 0 ? 1 : clamp((progress - destination.progress) / Math.max(0.001, handoff), 0, 1);
      const bend = t * t * (3 - 2 * t);
      x += (destination.x - x) * bend;
      width += (destination.width - width) * bend;
    }
    gl.uniform2f(mouthUniform, x, width);
    gl.uniform1f(progressUniform, progress);
    gl.drawArrays(gl.TRIANGLES, 0, vertices.length / 2);
  }
  return { capture, retarget, draw, hide: () => { canvas.hidden = true; }, dispose: () => { gl.deleteTexture(texture); gl.deleteBuffer(buffer); gl.deleteProgram(program); canvas.remove(); } };
}


export { mountGenie };
