/* SplitMate motion: number count-up, text scramble, and the cyan pixel halftone field. */
(function (w) {
  'use strict';
  var SM = (w.SM = w.SM || {});
  var mq = w.matchMedia ? w.matchMedia('(prefers-reduced-motion: reduce)') : null;
  function reduced() { return !!(mq && mq.matches); }

  /* Tween a number inside an element. The final text is already in the DOM, so a missed frame never leaves a wrong figure. */
  function count(el, from, to, ms, fmt) {
    if (reduced() || from === to) { el.textContent = fmt(to); return; }
    var start = null;
    function step(ts) {
      if (start === null) start = ts;
      var p = Math.min(1, (ts - start) / ms), e = 1 - Math.pow(1 - p, 3);
      el.textContent = fmt(Math.round(from + (to - from) * e));
      if (p < 1) w.requestAnimationFrame(step);
    }
    w.requestAnimationFrame(step);
  }

  /* Mono labels decode left to right, like an incoming transmission. */
  var GLYPHS = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#/%+';
  function scramble(el, delay) {
    if (reduced()) return;
    var final = el.getAttribute('data-final') || el.textContent;
    el.setAttribute('data-final', final);
    var frames = 0, total = 16;
    function render(reveal) {
      var out = '';
      for (var i = 0; i < final.length; i++) {
        var ch = final.charAt(i);
        out += (ch === ' ' || i < reveal) ? ch : GLYPHS.charAt(Math.floor(Math.random() * GLYPHS.length));
      }
      el.textContent = out;
    }
    render(0);
    function run() {
      frames++;
      if (frames >= total) { el.textContent = final; return; }
      render(Math.floor(final.length * frames / total));
      setTimeout(run, 38);
    }
    setTimeout(run, delay || 0);
  }

  /* Halftone: value noise drives the size of small cyan squares. The pointer swells nearby squares. */
  function hash(x, y) { var h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453; return h - Math.floor(h); }
  function vnoise(x, y) {
    var xi = Math.floor(x), yi = Math.floor(y), xf = x - xi, yf = y - yi;
    var u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
    var a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }
  function fbm(x, y) { return vnoise(x, y) * 0.55 + vnoise(x * 2.1 + 5.2, y * 2.1 + 1.3) * 0.3 + vnoise(x * 4.3 + 9.1, y * 4.3 + 3.7) * 0.15; }

  function halftone(canvas, host) {
    var ctx = canvas && canvas.getContext ? canvas.getContext('2d') : null;
    if (!ctx) return { redraw: function () {} };
    var CELL = 10, R2 = 120 * 120, px = -999, py = -999, last = 0, running = false, clock = 2.5, startTs = null;

    function draw(t) {
      var cw = canvas.clientWidth, ch = canvas.clientHeight;
      if (!cw || !ch) return;
      var dpr = Math.min(w.devicePixelRatio || 1, 2);
      if (canvas.width !== Math.round(cw * dpr) || canvas.height !== Math.round(ch * dpr)) {
        canvas.width = Math.round(cw * dpr); canvas.height = Math.round(ch * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      var cols = Math.ceil(cw / CELL), rows = Math.ceil(ch / CELL), i, j;
      for (j = 0; j < rows; j++) {
        for (i = 0; i < cols; i++) {
          var v = (fbm(i * 0.07 + t * 0.35, j * 0.07 - t * 0.2) - 0.45) * 3.2;
          var cx = i * CELL + CELL / 2, cy = j * CELL + CELL / 2;
          var dx = cx - px, dy = cy - py, d2 = dx * dx + dy * dy;
          if (d2 < R2) v += (1 - d2 / R2) * 0.9;
          if (v <= 0.06) continue;
          var s = Math.min(CELL - 1, Math.max(2, Math.round(v * CELL)));
          var o = (CELL - s) / 2;
          ctx.fillStyle = s >= 8 ? '#19e9f5' : '#8ef2f9';
          ctx.fillRect(Math.round(i * CELL + o), Math.round(j * CELL + o), s, s);
        }
      }
    }
    function frame(ts) {
      if (!running) return;
      w.requestAnimationFrame(frame);
      if (startTs === null) startTs = ts;
      if (document.hidden || ts - last < 42) return;
      last = ts;
      clock = 2.5 + (ts - startTs) / 1000 * 0.12;
      draw(clock);
    }
    function start() {
      if (running || reduced()) return;
      running = true;
      w.requestAnimationFrame(frame);
    }

    if (host && !reduced()) {
      host.addEventListener('pointermove', function (e) {
        var r = canvas.getBoundingClientRect();
        px = e.clientX - r.left; py = e.clientY - r.top;
      });
      host.addEventListener('pointerleave', function () { px = py = -999; });
    }
    if (w.ResizeObserver && host) new w.ResizeObserver(function () { draw(clock); }).observe(host);
    draw(clock);
    start();
    return { redraw: function () { draw(clock); } };
  }

  SM.fx = { reduced: reduced, count: count, scramble: scramble, halftone: halftone };
})(window);
