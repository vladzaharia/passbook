/* buddy-rig.js: the Buddy as a puppet (BuddyRig) and the stage kit every error scene is built on (ErrorStage).
 * No dependencies. Geometry is copied from src/web/ui/art/wallet.tsx; at rest the rig draws the same Buddy.
 *
 *   ErrorStage.scene(slug, { rest, still, gap, build(ctx) -> { pool, frame, poke } })   registers ErrorScenes[slug]
 *   ErrorScenes[slug].mount(stageEl, { theme, reduced, cardEl, seed, speed, manual }) -> handle
 *   handle: destroy, replay, setSpeed, seek(ms, gag, u), advance(ms), play(gag), time, stats, names, rest
 */
(function (g) {
  'use strict';
  const PI = Math.PI, RAD = PI / 180, sin = Math.sin, cos = Math.cos, abs = Math.abs;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const f2 = (v) => Math.round(v * 100) / 100;
  const f3 = (v) => Math.round(v * 1000) / 1000;

  // ---------- easing (the repo's curves, plus two for acting)
  const bez = (x1, y1, x2, y2) => (t) => {
    if (t <= 0 || t >= 1) return t <= 0 ? 0 : 1;
    let u = t;
    for (let i = 0; i < 6; i++) {
      const x = 3 * x1 * u * (1 - u) ** 2 + 3 * x2 * u * u * (1 - u) + u ** 3 - t;
      const dx = 3 * x1 * (1 - u) ** 2 + 6 * (x2 - x1) * u * (1 - u) + 3 * (1 - x2) * u * u;
      if (abs(x) < 1e-5 || !dx) break;
      u = clamp(u - x / dx, 0, 1);
    }
    return 3 * y1 * u * (1 - u) ** 2 + 3 * y2 * u * u * (1 - u) + u ** 3;
  };
  const lin = (pts) => (t) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    let i = 1;
    while (pts[i][1] < t) i++;
    const a = pts[i - 1], b = pts[i];
    return lerp(a[0], b[0], (t - a[1]) / (b[1] - a[1] || 1));
  };
  const EASE = {
    lin: (t) => t,
    out: bez(0, 0, 0, 1),
    in: bez(0.3, 0, 1, 1),
    move: bez(0.2, 0, 0, 1),
    fall: bez(0.55, 0, 1, 0.45),
    io: (t) => 0.5 - 0.5 * cos(PI * clamp(t, 0, 1)),
    spring: lin([[0, 0], [0.035, 0.021], [0.141, 0.044], [0.723, 0.129], [1.017, 0.205], [1.043, 0.245], [1.007, 0.36], [1, 1]]),
    bounce: lin([[0, 0], [0.24, 0.07], [0.86, 0.17], [1.1, 0.24], [1.13, 0.28], [1.08, 0.35], [0.98, 0.46], [1.01, 0.58], [1, 1]]),
    back: (t) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2, // overshoots about 10%
    antic: (t) => 2.7 * t ** 3 - 1.7 * t ** 2, // dips back before it goes
    drop: (t) => { // falls and bounces twice
      const n = 7.5625, d = 2.75;
      if (t < 1 / d) return n * t * t;
      if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
      if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
      return n * (t -= 2.625 / d) * t + 0.984375;
    },
    qo: (t) => 1 - (1 - clamp(t, 0, 1)) ** 2, // the rising half of an arc
    qi: (t) => clamp(t, 0, 1) ** 2, // the falling half
    soft: bez(0.4, 0, 0.2, 1),
    whip: bez(0.6, -0.28, 0.3, 1.25), // winds up, then overshoots
    heavy: bez(0.7, 0, 0.84, 0), // reluctant start: a sag, a sink
    settle: (t) => (t <= 0 ? 0 : t >= 1 ? 1 : 1 - Math.exp(-6 * t) * cos(3 * PI * t)), // arrives fast and rings down
  };
  // The Buddy's entrance, Inflate, and its goodbye, Tuck: the same beats as src/web/lib/brand-timing.ts (BUDDY_PACE 0.75, TUCK_MS 280) and brand-motion/buddy.ts.
  const POP = (t) => 1 + 2.4 * (t - 1) ** 3 + 1.4 * (t - 1) ** 2;
  const EMPH = bez(0.05, 0.7, 0.1, 1);
  const IS = 1 / 0.75, IN_OPEN = 140 + 620 * IS, IN_END = IN_OPEN + 140, TUCK_MS = 280;
  const seg = (t, a, b) => clamp((t - a) / (b - a), 0, 1);
  const rel = (d) => (v) => v + d;
  const mix = (a, b, t) => {
    if (typeof a === 'number') return a + (b - a) * t;
    if (Array.isArray(a)) { const r = new Array(a.length); for (let i = 0; i < a.length; i++) r[i] = a[i] + (b[i] - a[i]) * t; return r; }
    return t < 1 ? a : b;
  };
  const prng = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  // ---------- timeline: a pure function of time over things' poses, plus one-shot calls
  function Timeline() { this.tr = new Map(); this.calls = []; this.end = 0; this.last = -1; }
  Timeline.prototype = {
    to(o, props, at, dur, ease) {
      let m = this.tr.get(o);
      if (!m) this.tr.set(o, (m = {}));
      dur = dur || 0;
      for (const k in props) {
        const a = m[k] || (m[k] = []);
        let i = a.length;
        while (i > 0 && a[i - 1].a > at) i--;
        a.splice(i, 0, { a: at, b: at + dur, v: props[k], e: ease || EASE.move });
      }
      if (at + dur > this.end) this.end = at + dur;
      return this;
    },
    set(o, props, at) { return this.to(o, props, at, 0); },
    call(at, fn) { this.calls.push({ t: at, fn }); if (at > this.end) this.end = at; return this; },
    seq(o, at) { return new Seq(this, o, at || 0); },
    eval(t) {
      this.tr.forEach((m, o) => {
        const p = o.p;
        for (const k in m) {
          let v = p[k];
          const a = m[k];
          for (let i = 0; i < a.length; i++) {
            const s = a[i];
            if (t < s.a) break;
            const to = typeof s.v === 'function' ? s.v(v) : s.v;
            if (t >= s.b) v = to;
            else { v = mix(v, to, s.e((t - s.a) / (s.b - s.a))); break; }
          }
          p[k] = v;
        }
      });
      for (let i = 0; i < this.calls.length; i++) { const c = this.calls[i]; if (c.t > this.last && c.t <= t) c.fn(); }
      this.last = t;
    },
  };
  // A cursor over one thing: seq.to(pose, ms, ease).wait(ms).on(other).to(...)
  function Seq(tl, o, at) { this.tl = tl; this.o = o; this.t = at; }
  Seq.prototype = {
    to(props, dur, ease) { this.tl.to(this.o, props, this.t, dur, ease); this.t += dur || 0; return this; },
    par(props, dur, ease, delay) { this.tl.to(this.o, props, this.t + (delay || 0), dur, ease); return this; },
    set(props) { this.tl.to(this.o, props, this.t, 0); return this; },
    wait(d) { this.t += d; return this; },
    at(t) { this.t = t; return this; },
    on(o) { this.o = o; return this; },
    call(fn) { this.tl.call(this.t, fn); return this; },
    // Move along an arc that peaks `lift` px above the straight line; other keys ride the whole move.
    arc(to, dur, lift, ease) {
      const rest = {}, ty = to.y, h = dur / 2;
      for (const k in to) if (k !== 'y') rest[k] = to[k];
      this.tl.to(this.o, rest, this.t, dur, ease || EASE.io);
      this.tl.to(this.o, { y: (v) => (ty == null ? v : (v + ty) / 2) - lift }, this.t, h, EASE.qo);
      this.tl.to(this.o, { y: ty == null ? rel(lift) : ty }, this.t + h, h, EASE.qi);
      this.t += dur;
      return this;
    },
    // Overlap: the arms start `step` ms apart in `order`; everything else starts now. The cursor ends after the last arm.
    ov(props, dur, ease, step, order) {
      step = step == null ? 45 : step; order = order || [2, 1, 3];
      const now = {}, late = [{}, {}, {}];
      let any = false;
      for (const k in props) { const i = /^[ar][123]$/.test(k) ? order.indexOf(+k[1]) : -1; if (i > 0) { late[i][k] = props[k]; any = true; } else now[k] = props[k]; }
      this.tl.to(this.o, now, this.t, dur, ease);
      if (any) for (let i = 1; i < 3; i++) this.tl.to(this.o, late[i], this.t + i * step, dur, ease);
      this.t += dur + (any ? 2 * step : 0);
      return this;
    },
  };

  // ---------- things: anything with a base pose and a current pose
  function Thing(base) { this.base = base; this.p = Object.assign({}, base); }
  Thing.prototype.reset = function () { const b = this.base, p = this.p; for (const k in b) p[k] = b[k]; };

  function A(el, k, v) { const c = el._c || (el._c = {}); if (c[k] !== v) { el.setAttribute(k, v); c[k] = v; } }

  // A world prop: an absolutely placed element; (x, y) is where its origin (ox, oy) sits on the stage.
  function Prop(root, spec, o) {
    o = Object.assign({}, spec, o);
    const el = (this.el = document.createElement('div'));
    el.className = 'es-p ' + (o.cls || '');
    el.innerHTML = o.html || '';
    this.w = o.w || 0; this.h = o.h || 0; this.ox = o.ox || 0; this.oy = o.oy || 0;
    el.style.cssText = `width:${this.w}px;height:${this.h}px;transform-origin:${this.ox}px ${this.oy}px;z-index:${o.z || 1};${o.css || ''}`;
    Thing.call(this, Object.assign({ x: o.x || 0, y: o.y || 0, r: 0, k: 0, s: 1, sx: 1, sy: 1, o: o.o == null ? 1 : o.o, v: 0 }, o.pose));
    root.appendChild(el);
  }
  Prop.prototype = Object.assign(Object.create(Thing.prototype), {
    render() {
      const p = this.p, s = this.el.style;
      const tf = `translate3d(${f2(p.x - this.ox)}px,${f2(p.y - this.oy)}px,0) rotate(${f2(p.r)}deg)${p.k ? ` skewX(${f2(p.k)}deg)` : ''} scale(${f3(p.s * p.sx)},${f3(p.s * p.sy)})`;
      if (tf !== this._tf) s.transform = this._tf = tf;
      const op = p.o < 0.005 ? 0 : f2(p.o);
      if (op !== this._o) { s.opacity = this._o = op; s.visibility = op ? 'visible' : 'hidden'; }
    },
    q(sel) { return this.el.querySelector(sel); },
    // Stage position of a local point (px from the element's top-left).
    pt(lx, ly) {
      const p = this.p, a = p.r * RAD, dx = (lx - this.ox) * p.s * p.sx, dy = (ly - this.oy) * p.s * p.sy;
      return { x: p.x + dx * cos(a) - dy * sin(a), y: p.y + dx * sin(a) + dy * cos(a) };
    },
    attr(sel, k, v) { const e = (this._q || (this._q = {}))[sel] || (this._q[sel] = this.el.querySelector(sel)); if (e) A(e, k, v); },
  });

  // ---------- the Buddy
  const CARD = 'M40 9h16a3 3 0 0 1 3 3v25a3 3 0 0 1-3 3H40a3 3 0 0 1-3-3V12a3 3 0 0 1 3-3Z';
  const LEG_L = 'M35 60h5v10.5a2.5 2.5 0 0 1-2.5 2.5h-3a2 2 0 0 1 0-4h.5Z';
  const LEG_R = 'M56 60h5v9h.5a2 2 0 0 1 0 4h-3a2.5 2.5 0 0 1-2.5-2.5Z';
  const FACE = { lx: 0, ly: 0, eo: 1, es: 1, joy: 0, brow: 0, bl: [41.8, 39.6, 44.6, 39.2], br: [51.6, 37.8, 54.6, 38.7], m: [45.5, 47.5, 2.5, 2, 5], mo: 0, mor: [0.9, 1], blush: 0 };
  const face = (o) => Object.assign({}, FACE, o);
  // Faces. neutral, happy, flat, sad and curious are the repo's; the rest are this rig's.
  const MOOD = {
    neutral: FACE,
    happy: face({ joy: 1 }),
    flat: face({ eo: 0.25, m: [45.9, 48.6, 2.1, 0, 4.2] }),
    sad: face({ eo: 0.8, ly: 0.7, brow: 1, bl: [41.3, 41, 44.6, 39.5], br: [51.4, 39.5, 54.7, 41], m: [45.7, 49.6, 2.3, -1.9, 4.6] }),
    curious: face({ lx: 0.8, ly: -0.8, brow: 1, mo: 1 }),
    startled: face({ es: 1.3, brow: 1, bl: [41, 38.4, 44.4, 37.8], br: [51.6, 37.8, 55, 38.4], mo: 1, mor: [1.3, 1.7] }),
    sleepy: face({ eo: 0.12, m: [46.2, 48.5, 1.8, 0.7, 3.6] }),
    sheepish: face({ lx: 1, ly: 0.5, brow: 1, bl: [41.3, 40.6, 44.6, 39.4], br: [51.4, 39.4, 54.7, 40.6], m: [45.2, 48.4, 2.8, 1.1, 5.6], blush: 1 }),
    determined: face({ eo: 0.78, brow: 1, bl: [41.3, 39.2, 44.8, 40.5], br: [51.2, 40.5, 54.7, 39.2], m: [45.9, 48.7, 2.1, -0.4, 4.2] }),
    wince: face({ eo: 0.16, es: 1.15, brow: 1, bl: [41.3, 39.4, 44.8, 41], br: [51.2, 41, 54.7, 39.4], m: [45.2, 49, 2.8, -1.4, 5.6] }),
    think: face({ lx: -1, ly: -1.1, brow: 1, bl: [41.8, 39.4, 44.6, 39.4], br: [51.6, 38, 54.6, 38.6], m: [46.4, 48.5, 1.6, 0.3, 3.2] }),
    hopeful: face({ ly: -1, es: 1.08, brow: 1, bl: [41.2, 39.4, 44.5, 38.3], br: [51.5, 38.3, 54.8, 39.4], m: [45.3, 47.6, 2.7, 1.6, 5.4] }),
    pleading: face({ es: 1.22, ly: -0.6, brow: 1, bl: [41, 40, 44.6, 38.2], br: [51.4, 38.2, 55, 40], m: [46, 48.9, 2, -0.8, 4] }),
    worried: face({ es: 1.05, brow: 1, bl: [41.2, 40.4, 44.6, 39], br: [51.4, 39, 54.8, 40.4], m: [45.6, 49, 2.4, -1, 4.8] }),
    squint: face({ eo: 0.5, brow: 1, bl: [41.3, 40.3, 44.8, 40.6], br: [51.2, 40.6, 54.7, 40.3], m: [46.2, 48.4, 1.8, 0, 3.6] }),
    aha: face({ es: 1.2, brow: 1, bl: [41, 38.2, 44.4, 37.6], br: [51.6, 37.6, 55, 38.2], m: [45, 47.2, 3, 2.6, 6] }),
    proud: face({ eo: 0.55, ly: -0.3, brow: 1, bl: [41.5, 39.6, 44.6, 39.2], br: [51.4, 39.2, 54.5, 39.6], m: [45.2, 47.4, 2.8, 2.2, 5.6] }),
  };
  // Body attitudes, kept apart from faces so they mix.
  const POSE = {
    neutral: { sx: 1, sy: 1, a1: -18, a2: 0, a3: 18, r1: 0, r2: 0, r3: 0, fan: 0, lean: 0 },
    sad: { sx: 1.02, sy: 0.95, a1: -27, a3: 27, r1: -1, r2: -2.5, r3: -1 },
    flat: { sx: 1.01, sy: 0.97 },
    curious: { fan: 7 },
    squash: { sx: 1.1, sy: 0.86 },
    stretch: { sx: 0.93, sy: 1.1 },
    up: { a1: -34, a3: 34, r1: 4, r2: 5, r3: 4 }, // arms thrown wide
    tuck: { a1: -8, a3: 8, r1: -6, r2: -7, r3: -6 }, // arms pulled in
    shrug: { a1: -52, a3: 52, r1: -3, r2: -8, r3: -3 },
    droop: { a1: -34, a3: 34, r1: -5, r2: -6, r3: -5, sx: 1.03, sy: 0.94 }, // the wind gone out of it
    perk: { a1: -12, a3: 12, r1: 3, r2: 6, r3: 3, sx: 0.98, sy: 1.04 }, // up on its toes
  };
  const REST = Object.assign({ x: 0, y: 0, rot: 0, s: 1, o: 1, sx: 1, sy: 1, lean: 0, a1: -18, a2: 0, a3: 18, r1: 0, r2: 0, r3: 0, fan: 0, legs: 0, l1: 0, l2: 0, sh: 0, sweat: 0, ask: 0, ex: 0, tear: 0, zz: 0, attn: 1, alive: 1, blink: 1, h1: 0, h2: 0, h3: 0, hat: 0, fr: 0, clip: 0, ov: 1, jelly: 1, dart: 1 }, FACE);
  // Per arm (index 1..3): follow-through stiffness and damping, then the swing a moving body puts on them.
  const OV_K = [0, 760, 1080, 560], OV_D = [0, 27, 40, 21], SW_K = [0, 132, 168, 112], SW_D = [0, 8.2, 10.5, 7.4], SW_G = [0, 1, 0.6, 1.05], RW_G = [0, 1, 1.2, 0.95];
  let uid = 0;
  function markup() {
    const id = 'esb' + ++uid;
    const arm = (n) => `<g data-arm="${n}"><path class="c${n}" d="${CARD}"/><path class="hl" d="M41 14h9"/><g data-hold="${n}" opacity="0"></g></g>`;
    return `<defs><radialGradient id="${id}"><stop class="sd" offset=".4"/><stop class="sd" offset="1" stop-opacity="0"/></radialGradient></defs>` +
      `<ellipse data-sh opacity="0" style="fill:url(#${id});stroke:none" cx="48" cy="72.5" rx="34" ry="3.2"/>` +
      `<g data-bd><g data-legs opacity="0"><path class="o" data-leg="1" d="${LEG_L}"/><path class="o" data-leg="2" d="${LEG_R}"/></g>` +
      `<g data-fan>${arm(1)}${arm(3)}${arm(2)}</g>` +
      `<rect class="o" x="16" y="30" width="64" height="36" rx="9"/><rect class="st" x="20" y="34" width="56" height="28" rx="6"/><rect class="a" x="36" y="37" width="24" height="16" rx="7"/>` +
      `<g data-blush opacity="0"><ellipse class="bl" cx="40.4" cy="47.6" rx="2" ry="1.2"/><ellipse class="bl" cx="55.6" cy="47.6" rx="2" ry="1.2"/></g>` +
      `<g data-look><ellipse class="e" data-eye="l" cx="43.5" cy="43.5" rx="1.7" ry="2.1"/><ellipse class="e" data-eye="r" cx="52.5" cy="43.5" rx="1.7" ry="2.1"/>` +
      `<path class="m" data-joy opacity="0" d="M41.8 44.4q1.7-2.4 3.4 0M50.8 44.4q1.7-2.4 3.4 0"/><path class="m" data-brow opacity="0" d="M0 0"/></g>` +
      `<path class="m" data-mouth d="M45.5 47.5q2.5 2 5 0"/><ellipse class="m" data-om opacity="0" cx="48" cy="48.6" rx=".9" ry="1"/>` +
      `<path class="dr" data-tear opacity="0" d="M42.6 45.6c-1.3 1.9-2.4 3.4-2.4 4.7a2.4 2.4 0 0 0 4.8 0c0-1.3-1.1-2.8-2.4-4.7Z"/>` +
      `<path class="dr" data-sweat opacity="0" d="M70 33.5c-1 1.5-1.9 2.7-1.9 3.7a1.9 1.9 0 0 0 3.8 0c0-1-.9-2.2-1.9-3.7Z"/>` +
      `<g data-wear opacity="0"></g></g>` +
      `<g transform="translate(27 -9)"><path class="m" data-ask opacity="0" d="M44.8 10.4a3.3 3.3 0 1 1 4.6 3c-.9.4-1.4 1.2-1.4 2.1v.8M48 20.2h.01"/>` +
      `<path class="m" data-ex opacity="0" d="M48 8.4v8.2M48 20.2h.01"/><path class="m" data-zz opacity="0" d="M42 16h4.4l-4.4 5.4h4.4M50.5 6h3.4l-3.4 4.2h3.4"/></g>` +
      `<g data-front opacity="0"></g>`;
  }
  function Buddy(root, k, o) {
    o = o || {};
    this.k = k;
    const svg = (this.svg = this.el = document.createElementNS('http://www.w3.org/2000/svg', 'svg'));
    svg.setAttribute('viewBox', '0 0 96 72');
    svg.setAttribute('class', 'es-b');
    svg.setAttribute('width', f2(96 * k));
    svg.setAttribute('height', f2(72 * k));
    svg.style.cssText = `transform-origin:${f2(48 * k)}px ${f2(72 * k)}px;z-index:${o.z || 5}`;
    svg.innerHTML = markup();
    svg.querySelector('.st').style.strokeDasharray = `${f2(2 / k)} ${f2(2.5 / k)}`; // the repo's stitches are in screen px
    const q = (s) => svg.querySelector(s);
    this.e = { bd: q('[data-bd]'), arm: [null, q('[data-arm="1"]'), q('[data-arm="2"]'), q('[data-arm="3"]')], hold: [null, q('[data-hold="1"]'), q('[data-hold="2"]'), q('[data-hold="3"]')],
      look: q('[data-look]'), el: q('[data-eye="l"]'), er: q('[data-eye="r"]'), joy: q('[data-joy]'), brow: q('[data-brow]'), mouth: q('[data-mouth]'), om: q('[data-om]'),
      legs: q('[data-legs]'), leg1: q('[data-leg="1"]'), leg2: q('[data-leg="2"]'), sh: q('[data-sh]'), blush: q('[data-blush]'), tear: q('[data-tear]'), sweat: q('[data-sweat]'),
      ask: q('[data-ask]'), ex: q('[data-ex]'), zz: q('[data-zz]'), wear: q('[data-wear]'), front: q('[data-front]') };
    Thing.call(this, Object.assign({}, REST, o.pose));
    this.rng = o.rng || Math.random;
    this.own = prng(0x9e3779b1); // the rig's own dice, so new life never shifts a scene's seeded sequence
    this.calm = !!o.calm; // a still: no blink and no dart may be caught mid-way
    this.ig = this.calm || o.noIn ? IN_END : 0; // ms of Inflate played since it first showed; a still, or a rebuild after a resize, has none
    const z3 = () => [0, 0, 0, 0];
    this.st = { px: 0, py: 0, pr: 0, has: false, vx: 0, vy: 0, vr: 0, sw: z3(), sv: z3(), rw: z3(), rv: z3(), ph: 0, gx: 0, gy: 0, bt: 1400, bl: 0, bd: 150, bz: 0.92, b2: 0, since: 9999,
      fa: z3(), fav: z3(), ta: z3(), fr: z3(), frv: z3(), tr: z3(), da: z3(), dr: z3(), jq: 0, jv: 0, lkx: 0, lky: 0, lk: 0, dx: 0, dy: 0, dt: 900, dh: 0 };
    this._blink = 1; this._off = (1 - clamp(this.base.legs, 0, 1)) * 6;
    root.appendChild(svg);
  }
  Buddy.prototype = Object.assign(Object.create(Thing.prototype), {
    // Something held at the tip of arm n (arm space: the pass spans x 37..59, y 9..40), worn on the body, or drawn in front.
    hold(n, html) { this.e.hold[n].innerHTML = html; return this; },
    wear(html) { this.e.wear.innerHTML = html; return this; },
    front(html) { this.e.front.innerHTML = html; return this; },
    // Stage position of a point given in the Buddy's 96×72 units.
    at(ux, uy) {
      const p = this.p, k = this.k * p.s, a = p.rot * RAD;
      const dx = (ux - 48) * p.sx * k, dy = (66 + (uy - 66) * p.sy + this._off - 72) * k;
      return { x: p.x + dx * cos(a) - dy * sin(a), y: p.y + dx * sin(a) + dy * cos(a) };
    },
    // Tip of arm n (d units beyond the end of its pass), with the arm's stage angle in degrees.
    tip(n, d) {
      const p = this.p, st = this.st, ang = p['a' + n] + p.fan + st.da[n], L = 55 + p['r' + n] + st.dr[n] + (d || 0); // with last frame's follow-through, so what an arm holds stays in its grip
      const q = this.at(48 + L * sin(ang * RAD), 64 - L * cos(ang * RAD));
      q.a = ang + p.rot;
      return q;
    },
    // Auto life: breathing, blinks, eyes on the pointer, arm follow-through and the walk, all added on top of the timeline's pose.
    update(dt, t, ptr) {
      const p = this.p, st = this.st, k = this.k;
      this._off = (1 - clamp(p.legs, 0, 1)) * 6;
      const raw = [0, p.a1, p.a2, p.a3], rawR = [0, p.r1, p.r2, p.r3];
      let vx = 0, vy = 0, vr = 0;
      const cut = !st.has || st.hid || dt <= 0;
      if (!cut) { vx = (p.x - st.px) / (dt * k); vy = (p.y - st.py) / (dt * k); vr = (p.rot - st.pr) / dt; }
      const jump = abs(vx) > 2.5 || abs(vy) > 2.5 || abs(vr) > 1.2; // a cut, not a move
      if (jump) vx = vy = vr = 0;
      st.px = p.x; st.py = p.y; st.pr = p.rot; st.has = true; st.hid = p.o < 0.02;
      const sm = Math.min(1, dt / 70);
      st.vx += (vx - st.vx) * sm; st.vy += (vy - st.vy) * sm; st.vr += (vr - st.vr) * sm;
      // Steps of at most 12 ms keep the stiffer springs stable on a slow frame.
      const steps = dt > 12 ? Math.min(5, Math.ceil(dt / 12)) : 1, h = dt / steps / 1000;
      const swT = clamp(-st.vx * 70 - st.vr * 38, -22, 22), rwT = clamp(st.vy * 22, -6, 6);
      for (let n = 1; n < 4; n++) {
        const ta = raw[n], tr = rawR[n];
        // Follow-through: each arm chases the timeline's angle and reach on its own spring (2 leads, 1 follows, 3 trails), so they never move as one block.
        if (cut || jump || abs(ta - st.ta[n]) > 34 || abs(tr - st.tr[n]) > 14) { st.fa[n] = ta; st.fr[n] = tr; st.fav[n] = st.frv[n] = 0; st.ta[n] = ta; st.tr[n] = tr; }
        const tav = dt > 0 ? (ta - st.ta[n]) / (dt / 1000) : 0, trv = dt > 0 ? (tr - st.tr[n]) / (dt / 1000) : 0;
        const K = OV_K[n], D = OV_D[n], SK = SW_K[n], SD = SW_D[n];
        for (let i = 0; i < steps; i++) {
          st.fav[n] += (K * (ta - st.fa[n]) + D * (tav - st.fav[n])) * h; st.fa[n] += st.fav[n] * h;
          st.frv[n] += (K * (tr - st.fr[n]) + D * (trv - st.frv[n])) * h; st.fr[n] += st.frv[n] * h;
          st.sv[n] += (SK * (swT - st.sw[n]) - SD * st.sv[n]) * h; st.sw[n] += st.sv[n] * h;
          st.rv[n] += (SK * (rwT - st.rw[n]) - (SD + 1) * st.rv[n]) * h; st.rw[n] += st.rv[n] * h;
        }
        st.ta[n] = ta; st.tr[n] = tr;
        p['a' + n] += clamp(st.fa[n] - ta, -16, 16) * p.ov + st.sw[n] * SW_G[n];
        p['r' + n] += clamp(st.fr[n] - tr, -5, 5) * p.ov + st.rw[n] * RW_G[n];
      }
      // Jelly: the body stretches along its own axis with speed and wobbles back through a squash when it stops.
      const ra = p.rot * RAD, va = abs(-st.vx * sin(ra) + st.vy * cos(ra)), vl = abs(st.vx * cos(ra) + st.vy * sin(ra));
      const jT = cut || jump ? 0 : clamp((va - vl * 0.7) * 0.16, -0.045, 0.07);
      if (cut || jump) st.jq = st.jv = 0;
      for (let i = 0; i < steps; i++) { st.jv += (300 * (jT - st.jq) - 12.5 * st.jv) * h; st.jq += st.jv * h; }
      const jq = clamp(st.jq, -0.07, 0.08) * p.jelly;
      p.sy *= 1 + jq; p.sx *= 1 - 0.6 * jq;
      if (p.legs > 0.5 && abs(st.vx) > 0.015) {
        st.ph += abs(st.vx) * dt * 0.1;
        const w = sin(st.ph) * clamp(abs(st.vx) * 220, 0, 26);
        p.l1 += w; p.l2 -= w;
        p.y -= abs(sin(st.ph)) * 1.3 * k;
        p.lean += clamp(st.vx * 28, -6, 6);
        p.lx += clamp(st.vx * 9, -1.2, 1.2) * p.attn;
      }
      if (p.alive > 0) {
        const br = sin(t / 640) * p.alive;
        p.sy *= 1 + 0.012 * br; p.sx *= 1 - 0.006 * br;
        p.r1 += 0.5 * br; p.r3 += 0.5 * sin(t / 640 + 0.8) * p.alive; p.r2 += 0.6 * sin(t / 640 + 0.4) * p.alive;
      }
      st.da[1] = p.a1 - raw[1]; st.da[2] = p.a2 - raw[2]; st.da[3] = p.a3 - raw[3];
      st.dr[1] = p.r1 - rawR[1]; st.dr[2] = p.r2 - rawR[2]; st.dr[3] = p.r3 - rawR[3];
      // Eyes: a blink covers a big change of gaze; small darts keep a held look alive.
      const shift = abs(p.lx - st.lkx) + abs(p.ly - st.lky);
      st.lkx = p.lx; st.lky = p.ly;
      st.lk = cut ? 0 : st.lk * Math.max(0, 1 - dt / 220) + shift;
      let gx = 0, gy = 0;
      const follow = p.attn > 0 && ptr && ptr.on;
      if (follow) {
        const f = this.at(48, 44), a = -p.rot * RAD;
        const dx = ptr.x - f.x, dy = ptr.y - f.y, d = Math.hypot(dx, dy) || 1, m = (Math.min(1, d / (90 * k)) * 1.5 * p.attn) / d;
        gx = (dx * cos(a) - dy * sin(a)) * m; gy = (dx * sin(a) + dy * cos(a)) * m * 0.8;
      }
      const gs = Math.min(1, dt / 110);
      st.gx += (gx - st.gx) * gs; st.gy += (gy - st.gy) * gs;
      p.lx += st.gx; p.ly += st.gy;
      st.dt -= dt;
      if (st.dh > 0) { st.dh -= dt; if (st.dh <= 0) st.dx = st.dy = 0; }
      else if (st.dt < 0) { const r = this.own; st.dt = 900 + r() * 2300; st.dh = 220 + r() * 620; st.dx = (r() < 0.5 ? -1 : 1) * (0.35 + r() * 0.45); st.dy = (r() - 0.5) * 0.7; }
      const dart = this.calm || follow || p.joy > 0.5 || p.eo < 0.4 ? 0 : p.dart * Math.min(1, p.alive) * (st.lk > 0.3 ? 0 : 1);
      p.lx += st.dx * dart; p.ly += st.dy * dart;
      st.bt -= dt; st.since += dt;
      if (st.bt < 0) {
        st.bt = 2300 + this.rng() * 3400;
        const r = this.own();
        st.bd = r > 0.86 ? 420 : 150; st.bz = r > 0.86 ? 0.6 : 0.92; st.bl = st.bd; st.since = 0;
        st.b2 = r < 0.24 ? 250 : 0; // one in four comes as a pair
      } else if (st.b2 > 0) { st.b2 -= dt; if (st.b2 <= 0) { st.bd = st.bl = 130; st.bz = 0.92; st.since = 0; } }
      else if (st.lk > 1.5 && st.since > 520 && st.bl <= 0) { st.bd = st.bl = 120; st.bz = 0.9; st.since = 0; st.lk = 0; }
      if (st.bl > 0 && !this.calm) { st.bl -= dt; this._blink = 1 - sin(PI * clamp(1 - st.bl / st.bd, 0, 1)) * st.bz * p.blink; } else { this._blink = 1; if (this.calm) st.bl = 0; }
      // Inflate, once, when the Buddy first shows: it springs up from flat, the passes unfold, the eyes open. Laid over the scene's own pose.
      if (this.ig < IN_END && p.o >= 0.02) {
        const u = (this.ig += dt);
        p.o *= EASE.out(seg(u, 0, 120));
        const e = POP(seg(u, 140, 140 + 380 * IS));
        p.sx *= lerp(1.16, 1, e); p.sy *= lerp(0.18, 1, e);
        for (const [i, n] of [1, 3, 2].entries()) {
          const f = POP(seg(u, 140 + (280 + i * 50) * IS, 140 + (620 + i * 50) * IS));
          if (n !== 2) p['a' + n] *= f;
          p['r' + n] -= 16 * (1 - f);
        }
        p.eo *= EMPH(seg(u, IN_OPEN, IN_END));
      }
    },
    render() {
      const p = this.p, k = this.k, e = this.e, s = this.svg.style;
      const tf = `translate3d(${f2(p.x - 48 * k)}px,${f2(p.y - 72 * k)}px,0) rotate(${f2(p.rot)}deg) scale(${f3(p.s)})`;
      if (tf !== this._tf) s.transform = this._tf = tf;
      const op = p.o < 0.005 ? 0 : f2(p.o);
      if (op !== this._o) { s.opacity = this._o = op; s.visibility = op ? 'visible' : 'hidden'; }
      if (!op) return;
      const cl = p.clip > 0.05 ? f2(p.clip * k) : 0; // hide this much of the bottom: rising out of a slot
      if (cl !== this._cl) { this._cl = cl; s.clipPath = cl ? `inset(-300% -300% ${cl}px -300%)` : ''; }
      const lg = clamp(p.legs, 0, 1);
      A(e.bd, 'transform', `translate(0 ${f2((1 - lg) * 6)}) translate(48 66) skewX(${f2(p.lean)}) scale(${f3(p.sx)} ${f3(p.sy)}) translate(-48 -66)`);
      for (let n = 1; n < 4; n++) {
        A(e.arm[n], 'transform', `rotate(${f2(p['a' + n] + p.fan)} 48 64) translate(0 ${f2(-p['r' + n])})`);
        A(e.hold[n], 'opacity', p['h' + n] > 0.5 ? 1 : 0);
      }
      A(e.look, 'transform', `translate(${f2(clamp(p.lx, -2.6, 2.6))} ${f2(clamp(p.ly, -2.2, 2.2))})`);
      const joy = p.joy > 0.5, ry = joy ? 0 : Math.max(0.22, 2.1 * p.eo * p.es * this._blink), rx = joy ? 0 : 1.7 * p.es;
      A(e.el, 'rx', f2(rx)); A(e.el, 'ry', f2(ry)); A(e.er, 'rx', f2(rx)); A(e.er, 'ry', f2(ry));
      A(e.joy, 'opacity', joy ? 1 : 0);
      A(e.brow, 'opacity', f2(clamp(p.brow, 0, 1)));
      if (p.brow > 0.01) A(e.brow, 'd', `M${f2(p.bl[0])} ${f2(p.bl[1])}L${f2(p.bl[2])} ${f2(p.bl[3])}M${f2(p.br[0])} ${f2(p.br[1])}L${f2(p.br[2])} ${f2(p.br[3])}`);
      const om = p.mo > 0.5, m = p.m;
      A(e.mouth, 'opacity', om ? 0 : 1); A(e.om, 'opacity', om ? 1 : 0);
      if (om) { A(e.om, 'rx', f2(p.mor[0])); A(e.om, 'ry', f2(p.mor[1])); }
      else A(e.mouth, 'd', `M${f2(m[0])} ${f2(m[1])}q${f2(m[2])} ${f2(m[3])} ${f2(m[4])} 0`);
      A(e.legs, 'opacity', lg > 0.05 ? 1 : 0);
      if (lg > 0.05) {
        A(e.legs, 'transform', `translate(0 ${f2(-7 * (1 - lg))})`);
        A(e.leg1, 'transform', `rotate(${f2(p.l1)} 37.5 61)`); A(e.leg2, 'transform', `rotate(${f2(p.l2)} 58.5 61)`);
      }
      A(e.sh, 'opacity', f2(clamp(p.sh, 0, 1)));
      A(e.blush, 'opacity', f2(clamp(p.blush, 0, 1))); A(e.tear, 'opacity', f2(clamp(p.tear, 0, 1))); A(e.sweat, 'opacity', f2(clamp(p.sweat, 0, 1)));
      A(e.ask, 'opacity', f2(clamp(p.ask, 0, 1))); A(e.ex, 'opacity', f2(clamp(p.ex, 0, 1))); A(e.zz, 'opacity', f2(clamp(p.zz, 0, 1)));
      A(e.wear, 'opacity', p.hat > 0.5 ? 1 : 0); A(e.front, 'opacity', f2(clamp(p.fr, 0, 1)));
    },
  });

  // ---------- canvas particles (capped)
  const FX_SLOW = 0.02, FX_FADE = 600, FX_IDLE = 48; // px/ms under which a particle is ambient; fades shorter than this are quick; ms between idle repaints
  function Fx(root, W, H, z, cap) {
    const c = (this.c = document.createElement('canvas'));
    const d = (this.dpr = Math.min(g.devicePixelRatio || 1, 2));
    c.className = 'es-fx'; c.width = Math.round(W * d); c.height = Math.round(H * d);
    c.style.cssText = `width:${W}px;height:${H}px;z-index:${z || 4}`;
    this.x = c.getContext('2d'); this.W = W; this.H = H; this.cap = cap || 60; this.P = []; this.dirty = false; this.acc = 0; this.now = true;
    root.appendChild(c);
  }
  Fx.prototype = {
    // kinds: dot, spark, pass, glyph, puff, ring. Velocities in px/ms, gravity in px/ms².
    emit(o) {
      if (this.P.length >= this.cap) { const i = this.P.findIndex((q) => !q.keep); this.P.splice(i < 0 ? 0 : i, 1); }
      const q = Object.assign({ k: 'dot', x: 0, y: 0, vx: 0, vy: 0, g: 0, r: 0, vr: 0, age: 0, life: 900, sz: 3, c: '#fff', drag: 0, a: 1, fin: 0, fout: 260, fl: null, wrap: false, keep: false }, o);
      this.P.push(q);
      return q;
    },
    clear(fn) { this.P = fn ? this.P.filter((q) => !fn(q)) : []; this.dirty = this.now = true; },
    step(dt, quiet) {
      const P = this.P, W = this.W, H = this.H;
      let fast = false; // anything quick, growing or on a short fade: redraw every frame
      for (let i = P.length - 1; i >= 0; i--) {
        const q = P[i];
        q.age += dt;
        if (q.age >= q.life) { P.splice(i, 1); this.now = true; continue; }
        if ((q.fout < FX_FADE && q.life - q.age < q.fout) || (q.fin && q.fin < FX_FADE && q.age < q.fin)) fast = true;
        if (q.rest) continue;
        if (q.g || q.k === 'puff' || q.k === 'ring' || abs(q.vx) > FX_SLOW || abs(q.vy) > FX_SLOW) fast = true;
        q.vy += q.g * dt;
        if (q.drag) { const f = Math.max(0, 1 - q.drag * dt); q.vx *= f; q.vy *= f; }
        q.x += q.vx * dt; q.y += q.vy * dt; q.r += q.vr * dt;
        const bx = q.box;
        if (bx && q.x > bx.x && q.x < bx.x + bx.w && q.y > bx.y && q.y < bx.y + bx.h) {
          const px = q.x - q.vx * dt, py = q.y - q.vy * dt;
          if (py <= bx.y) { q.y = bx.y; if (abs(q.vy) < 0.12) { q.rest = true; q.r = Math.round(q.r / 90) * 90 + (q.lie || 0); } else { q.vy *= -0.34; q.vx *= 0.6; q.vr *= 0.5; } }
          else if (px <= bx.x || px >= bx.x + bx.w) { q.x = px <= bx.x ? bx.x : bx.x + bx.w; q.vx *= -0.45; q.vr = -q.vr * 0.7; if (q.hit) q.hit(q); }
        }
        if (q.fl != null && q.y > q.fl) {
          q.y = q.fl;
          if (abs(q.vy) < 0.12) { q.rest = true; q.r = Math.round(q.r / 90) * 90 + (q.lie || 0); }
          else { q.vy *= -0.32; q.vx *= 0.6; q.vr *= 0.5; }
        }
        if (q.wrap) { if (q.x < -8) q.x = W + 8; else if (q.x > W + 8) q.x = -8; if (q.y < -8) q.y = H + 8; else if (q.y > H + 8) q.y = -8; }
      }
      if (quiet) { this.dirty = this.now = true; return; }
      const on = P.length > 0 || this.dirty; // an empty canvas is taken out of the page: it is a full-viewport layer
      if (on !== this.on) { this.on = on; this.c.style.display = on ? '' : 'none'; }
      // Drifting dust and things lying still are repainted at about 20 fps: a full-viewport canvas dirties the whole page each time it is drawn.
      this.acc += dt;
      if (!(fast || this.now || this.acc >= FX_IDLE)) return;
      this.acc = 0; this.now = false;
      if (P.length || this.dirty) this.draw();
    },
    draw() {
      const x = this.x, d = this.dpr, P = this.P;
      x.setTransform(d, 0, 0, d, 0, 0);
      x.clearRect(0, 0, this.W, this.H);
      this.dirty = P.length > 0;
      for (let i = 0; i < P.length; i++) {
        const q = P[i];
        let al = q.a;
        if (q.fin && q.age < q.fin) al *= q.age / q.fin;
        if (q.life - q.age < q.fout) al *= (q.life - q.age) / q.fout;
        if (al <= 0.005) continue;
        x.globalAlpha = al;
        if (q.k === 'dot') { x.fillStyle = q.c; x.beginPath(); x.arc(q.x, q.y, q.sz, 0, 6.2832); x.fill(); }
        else if (q.k === 'spark') { x.strokeStyle = q.c; x.lineWidth = q.sz; x.lineCap = 'round'; x.beginPath(); x.moveTo(q.x, q.y); x.lineTo(q.x - q.vx * 46, q.y - q.vy * 46); x.stroke(); }
        else if (q.k === 'puff' || q.k === 'ring') { const r = q.sz * (1 + (q.age / q.life) * (q.grow || 1.6)); x.beginPath(); x.arc(q.x, q.y, r, 0, 6.2832); if (q.k === 'puff') { x.fillStyle = q.c; x.fill(); } else { x.strokeStyle = q.c; x.lineWidth = q.lw || 1.5; x.stroke(); } }
        else {
          x.save(); x.translate(q.x, q.y); x.rotate(q.r * RAD);
          if (q.k === 'pass') {
            const w = q.sz * 0.7, h = q.sz, r = q.sz * 0.1;
            x.beginPath(); x.roundRect(-w / 2, -h / 2, w, h, r); x.fillStyle = q.c; x.fill();
            x.strokeStyle = q.ln || '#000'; x.lineWidth = q.lw || 1.5; x.stroke();
            x.globalAlpha = al * 0.55; x.strokeStyle = '#fff'; x.beginPath(); x.moveTo(-w * 0.3, -h * 0.32); x.lineTo(w * 0.12, -h * 0.32); x.stroke();
          } else { x.fillStyle = q.c; x.font = `${q.wt || 600} ${q.sz}px ${q.ff || 'Rubik, system-ui, sans-serif'}`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(q.ch, 0, 0); }
          x.restore();
        }
      }
      x.globalAlpha = 1;
    },
  };

  // ---------- palette (inventory tokens) and layout (CONTRACT.md)
  const PAL = {
    dark: { page: '#060912', raised: '#0D111B', sunken: '#020408', line: '#61697B', strong: '#FFFFFF', muted: '#8F98AD', teal: '#2DD4BF', violet: '#9A5CFF', gold: '#FFC24D', rose: '#FF6FA6', danger: '#F2513F', aa: '#F0446E', shade: '#020408' },
    light: { page: '#F6F8FF', raised: '#FFFFFF', sunken: '#EBEEF8', line: '#7E8699', strong: '#060912', muted: '#48536B', teal: '#0F766E', violet: '#7A2FFF', gold: '#D07A00', rose: '#E0348A', danger: '#BE2323', aa: '#F0446E', shade: 'rgb(126 134 153 / .45)' },
  };
  function layout(root, cardEl, rect) {
    const W = root.clientWidth, H = root.clientHeight, wide = W >= 900;
    let card;
    if (rect) card = rect;
    else if (cardEl && cardEl.isConnected) { const a = cardEl.getBoundingClientRect(), b = root.getBoundingClientRect(); card = { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height }; }
    else if (wide) { const h = Math.min(480, H - 96); card = { x: 48, y: (H - h) / 2, w: 400, h }; }
    else { const h = Math.round(Math.min(H * 0.52, 440)); card = { x: 16, y: H - h - 16, w: W - 32, h }; }
    const fx = wide ? card.x + card.w + 48 : 0;
    const free = wide ? { x: fx, y: 0, w: W - fx, h: H } : { x: 0, y: 0, w: W, h: Math.max(120, card.y - 8) };
    const u = clamp(Math.min(free.w * 0.3, free.h * 0.4), 84, 210);
    return { W, H, wide, card, free, u, k: u / 96, cx: free.x + free.w / 2, cy: free.y + free.h / 2, floor: Math.round(wide ? H * 0.78 : free.h * 0.9) };
  }

  const CSS = `.es{position:absolute;inset:0;overflow:hidden;pointer-events:none;background:var(--pg);contain:strict;font-family:Rubik,system-ui,sans-serif;-webkit-user-select:none;user-select:none}
.es-p,.es-b,.es-fx{position:absolute;left:0;top:0;will-change:transform,opacity}.es-fx{will-change:auto}.es-bg{position:absolute;inset:0}
.es svg{display:block;overflow:visible;fill:none;stroke:var(--l);stroke-width:var(--sw);stroke-linecap:round;stroke-linejoin:round}
.es-p>svg{width:100%;height:100%}.es-p svg *{vector-effect:non-scaling-stroke}.es svg.es-b{stroke-width:1.5}
.es .o{fill:var(--o)}.es .s{fill:var(--s)}.es .pg{fill:var(--pg)}.es .a{stroke:var(--a);fill:color-mix(in srgb,var(--a) 20%,transparent)}
.es .c1,.es .f1{fill:var(--f1)}.es .c2,.es .f2{fill:var(--f2)}.es .c3,.es .f3{fill:var(--f3)}.es .fr{fill:var(--ro)}.es .fa{fill:var(--aa)}.es .fd{fill:var(--dg)}.es .fl{fill:var(--l)}.es .fk{fill:var(--k)}.es .fm{fill:var(--mu)}
.es .s1{stroke:var(--f1)}.es .s2{stroke:var(--f2)}.es .s3{stroke:var(--f3)}.es .sr{stroke:var(--ro)}.es .sa{stroke:var(--aa)}.es .sk,.es .m{stroke:var(--k)}.es .sm{stroke:var(--mu)}.es .sdg{stroke:var(--dg)}
.es .hl{stroke:rgb(255 255 255/.55)}.es .e{stroke:none;fill:var(--k)}.es .n{stroke:none}.es .st{stroke-dasharray:2 2.5;opacity:.7}.es .sd{stop-color:var(--sh)}
.es .bl{stroke:none;fill:var(--ro);opacity:.55}.es .dr{stroke:var(--a);fill:color-mix(in srgb,var(--a) 35%,var(--o))}
.es .dash{stroke-dasharray:6 6}.es .thin{stroke-width:calc(var(--sw)*.66)}.es .fat{stroke-width:calc(var(--sw)*2.2)}.es .dim{opacity:.5}
.es .t{stroke:none;fill:var(--k);font:700 10px Rubik,system-ui,sans-serif;letter-spacing:.1em;text-anchor:middle}`;
  function ensureCss(doc) {
    if (doc.getElementById('es-css')) return;
    const s = doc.createElement('style'); s.id = 'es-css'; s.textContent = CSS; doc.head.appendChild(s);
  }

  // ---------- mount: clock, story timeline, then the pool of gags
  const SCENES = {};
  const BLEND = 260; // ms: pose blend whenever a gag starts, ends or is interrupted
  function mount(slug, host, opts) {
    const def = SCENES[slug];
    opts = opts || {};
    const doc = host.ownerDocument, reduced = !!opts.reduced, manual = !!opts.manual;
    const theme = opts.theme || (g.matchMedia && g.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
    ensureCss(doc);
    const root = doc.createElement('div');
    root.className = 'es'; root.dataset.theme = theme; root.dataset.scene = slug;
    host.appendChild(root);
    const ptr = { x: 0, y: 0, on: false };
    let skipIn = false, lv = -1, lvTimer = 0, lvDone = null, S = null, t = 0, speed = opts.speed || 1, raf = 0, last = 0, dead = false, shown = true, tabOn = !doc.hidden, rsz = 0, lk = '';
    const stat = { n: 0, sum: 0, max: 0 };
    // Injected clock: tests drive time with their own now/raf/caf; the app uses the browser's.
    const clock = opts.now || (() => performance.now()), rafFn = opts.raf || ((fn) => requestAnimationFrame(fn)), cafFn = opts.caf || ((id) => cancelAnimationFrame(id));

    // The stage and the card both move the layout: compare both.
    function sizeKey() { const c = opts.cardEl && opts.cardEl.isConnected ? opts.cardEl.getBoundingClientRect() : null; return root.clientWidth + 'x' + root.clientHeight + (c ? ':' + Math.round(c.width) + 'x' + Math.round(c.height) : ''); }
    function build() {
      root.textContent = '';
      const L = layout(root, opts.cardEl, opts.cardRect), C = PAL[theme];
      lk = sizeKey();
      root.style.cssText = `--pg:${C.page};--o:${C.raised};--s:${C.sunken};--l:${C.line};--k:${C.strong};--mu:${C.muted};--f1:${C.teal};--f2:${C.violet};--f3:${C.gold};--a:${C.teal};--ro:${C.rose};--dg:${C.danger};--aa:${C.aa};--sh:${C.shade};--sw:${f2(1.5 * L.k)}px`;
      const rng = prng(opts.seed || 7);
      const s = { things: [], tl: new Timeline(), rng, ep: null, epT0: 0, next: def.rest + 500, bag: [], lastGag: null, blend: null, pending: null, pokes: 0, fx: null, buddy: null, L };
      const ctx = {
        root, L, C, dark: theme === 'dark', reduced, rng, tl: s.tl, ptr,
        add(spec, o) { const p = new Prop(root, spec, o); s.things.push(p); return p; },
        bg(css, html) { const d = doc.createElement('div'); d.className = 'es-bg'; d.style.cssText = css || ''; if (html) d.innerHTML = html; root.appendChild(d); return d; },
        buddy(o) { o = o || {}; const b = new Buddy(root, L.k * (o.scale || 1), Object.assign({ rng, calm: reduced, noIn: skipIn }, o)); s.things.push(b); s.buddy = b; return b; },
        fx(z, cap) { return (s.fx = new Fx(root, L.W, L.H, z, cap)); },
        // Start a gag from the scene's own tap targets (a name from the pool or extra, or { name, fn }); ignored until the story has played.
        play(gag) { if (S !== s || reduced || t < def.rest) return false; const q = typeof gag === 'string' ? gagBy(gag) : gag; if (q) { s.pending = q; wake(); } return !!q; },
        time: () => t,
      };
      s.api = def.build(ctx) || {};
      s.pool = s.api.pool || [];
      S = s;
    }
    function pick() {
      const s = S;
      if (!s.bag.length) {
        s.bag = s.pool.slice();
        for (let i = s.bag.length - 1; i > 0; i--) { const j = Math.floor(s.rng() * (i + 1)); const x = s.bag[i]; s.bag[i] = s.bag[j]; s.bag[j] = x; }
        if (s.bag.length > 1 && s.bag[s.bag.length - 1] === s.lastGag) { const x = s.bag[0]; s.bag[0] = s.bag[s.bag.length - 1]; s.bag[s.bag.length - 1] = x; }
      }
      return (s.lastGag = s.bag.pop());
    }
    function snap() { const m = new Map(); for (const th of S.things) m.set(th, Object.assign({}, th.p)); S.blend = { t0: t, m }; }
    function base() { for (const th of S.things) th.reset(); S.tl.eval(t); }
    function startEp(gag) {
      const tl = new Timeline();
      const d = gag.fn(tl, S.rng);
      S.ep = { tl, dur: d || tl.end, name: gag.name }; S.epT0 = t;
    }
    function step(dt, quiet) {
      const s = S;
      t += dt;
      base();
      if (!reduced || s.forced) {
        if (s.ep) {
          const u = t - s.epT0;
          s.ep.tl.eval(Math.min(u, s.ep.dur));
          if (u >= s.ep.dur || s.pending) { snap(); s.ep = null; s.next = t + (def.gap ? def.gap[0] + s.rng() * (def.gap[1] - def.gap[0]) : 700); base(); }
        }
        if (!s.ep && t >= def.rest) {
          if (s.pending) { if (!s.blend) snap(); startEp(s.pending); s.pending = null; s.ep.tl.eval(0); }
          else if (!s.forced && s.pool.length && t >= s.next) { startEp(pick()); s.ep.tl.eval(0); }
        }
      }
      if (s.blend) {
        const q = (t - s.blend.t0) / BLEND;
        if (q >= 1) s.blend = null;
        else {
          const e = EASE.io(q);
          s.blend.m.forEach((sp, th) => {
            const p = th.p, hid = (sp.o != null && sp.o < 0.02) || (p.o != null && p.o < 0.02);
            if (hid) return;
            for (const k in sp) { const a = sp[k]; if (typeof a === 'number' || Array.isArray(a)) p[k] = mix(a, p[k], e); }
          });
        }
      }
      if (s.api.frame) s.api.frame(t, dt, s.ep ? t - s.epT0 : -1, s.ep ? s.ep.name : '');
      for (const th of s.things) if (th.update) th.update(dt, t, manual ? null : ptr);
      if (lv >= 0) { // Tuck: the Buddy shrinks to its foot and the stage fades with it
        lv += dt;
        const e = EASE.in(seg(lv, 0, TUCK_MS));
        for (const th of s.things) if (th.ig != null) { // the reverse of Inflate, compressed: the passes fold in, the body squashes to its foot
          const q = th.p;
          q.sx *= lerp(1, 0.7, e); q.sy *= lerp(1, 0.4, e);
          for (const n of [1, 3]) { q['a' + n] *= 1 - e; q['r' + n] -= 16 * e; }
          q.eo *= 1 - e;
        }
        root.style.opacity = 1 - e;
      }
      if (!quiet) for (const th of s.things) th.render();
      if (s.fx) s.fx.step(dt, quiet);
    }
    const gagBy = (name) => S.pool.find((q) => q.name === name) || (S.api.extra || []).find((q) => q.name === name);
    function seek(to, gag, u) {
      build(); t = 0;
      const st = 1000 / 60;
      while (t + st <= to) step(st, true);
      if (gag && gagBy(gag)) { S.forced = true; S.pending = gagBy(gag); const end = t + (u || 0); while (t + st <= end) step(st, true); }
      step(0.001, false);
      if (S.fx) S.fx.draw();
    }
    function tick(ts) {
      raf = 0;
      if (dead) return;
      const dt = clamp(ts - last, 0, 50) * speed;
      last = ts;
      const a = clock();
      step(dt, false);
      const c = clock() - a;
      stat.n++; stat.sum += c; if (c > stat.max) stat.max = c;
      if (lv >= TUCK_MS && lvDone) { lvDone(); return; }
      run();
    }
    function run() { if (!raf && !dead && !manual && !reduced && shown && tabOn) { raf = rafFn(tick); } }
    function wake() { last = clock(); run(); }
    function still() { const st = def.still; if (typeof st === 'number') seek(st); else seek(st.t == null ? def.rest + 20 : st.t, st.gag, st.u); }
    function start() { if (reduced) still(); else { seek(opts.at || 0); wake(); } }

    const onVis = () => { tabOn = !doc.hidden; if (tabOn) wake(); };
    const onMove = (e) => { const r = root.getBoundingClientRect(); ptr.x = e.clientX - r.left; ptr.y = e.clientY - r.top; ptr.on = true; };
    const onOut = () => { ptr.on = false; };
    const onDown = (e) => {
      const s = S, b = s && s.buddy;
      if (!b || reduced || t < def.rest || !s.api.poke) return;
      if (e.target.closest && e.target.closest('a,button,input,select,textarea,label,summary,.ec-card,[data-error-card] *')) return;
      const r = root.getBoundingClientRect(), c = b.at(48, 46);
      if (b.p.o < 0.5 || Math.hypot(e.clientX - r.left - c.x, e.clientY - r.top - c.y) > 46 * b.k * b.p.s) return;
      const gag = s.api.poke(++s.pokes);
      if (gag) s.pending = typeof gag === 'string' ? gagBy(gag) : gag;
    };
    doc.addEventListener('visibilitychange', onVis);
    g.addEventListener('pointermove', onMove, { passive: true });
    g.addEventListener('pointerdown', onDown, { passive: true });
    doc.documentElement.addEventListener('pointerleave', onOut);
    const io = g.IntersectionObserver ? new IntersectionObserver((en) => { shown = en[0].isIntersecting; if (shown) wake(); }) : null;
    if (io) io.observe(root);
    const ro = g.ResizeObserver ? new ResizeObserver(() => {
      if (sizeKey() === lk) return;
      clearTimeout(rsz);
      rsz = setTimeout(() => { if (dead || lv >= 0) return; if (reduced) still(); else { skipIn = true; seek(Math.min(t, def.rest)); wake(); } }, 120);
    }) : null;
    function teardown() { dead = true; cafFn(raf); raf = 0; clearTimeout(rsz); clearTimeout(lvTimer); if (io) io.disconnect(); if (ro) ro.disconnect(); doc.removeEventListener('visibilitychange', onVis); g.removeEventListener('pointermove', onMove); g.removeEventListener('pointerdown', onDown); doc.documentElement.removeEventListener('pointerleave', onOut); if (root.__taps) { g.removeEventListener('pointerdown', root.__taps); root.__taps = null; } root.remove(); }
    try {
      start();
      if (ro) { ro.observe(root); if (opts.cardEl) ro.observe(opts.cardEl); }
    } catch (e) { teardown(); throw e; }

    return {
      destroy: teardown,
      replay() { if (reduced) still(); else { skipIn = false; seek(0); wake(); } },
      // Tuck out, then done(): TUCK_MS of the loop, or a timer when the tab is hidden. The caller destroys after.
      leave(done) { if (dead || lv >= 0) return; lv = 0; lvDone = () => { lvDone = null; done(); }; clearTimeout(rsz); lvTimer = setTimeout(lvDone, TUCK_MS + 40); wake(); },
      setSpeed(v) { speed = v; },
      seek, advance(ms) { const st = 1000 / 60; let n = Math.round(ms / st); while (n-- > 0) step(st, n > 0); },
      play(name) { const q = gagBy(name); if (q) { if (t < def.rest) seek(def.rest + 20); S.pending = q; wake(); } },
      time: () => t, rest: def.rest,
      names: () => S.pool.map((q) => q.name).concat((S.api.extra || []).map((q) => q.name)),
      durOf(name) { const q = gagBy(name); if (!q) return 0; const tl = new Timeline(); return q.fn(tl, prng(3)) || tl.end; },
      stats(reset) { const r = { frames: stat.n, mean: stat.n ? stat.sum / stat.n : 0, max: stat.max, particles: S.fx ? S.fx.P.length : 0, nodes: root.querySelectorAll('*').length }; if (reset) stat.n = stat.sum = stat.max = 0; return r; },
      layout: () => S.L, buddy: () => S.buddy,
    };
  }

  const gaze = (fx, fy, tx, ty, rot, amt) => {
    const a = -(rot || 0) * RAD, dx = tx - fx, dy = ty - fy, d = Math.hypot(dx, dy) || 1, m = (amt == null ? 1.6 : amt) / d;
    return { lx: f2((dx * cos(a) - dy * sin(a)) * m), ly: f2((dx * sin(a) + dy * cos(a)) * m * 0.8) };
  };
  g.ErrorScenes = g.ErrorScenes || {};
  g.ErrorStage = {
    EASE, MOOD, POSE, PAL, rel, lerp, clamp, Timeline, layout, gaze, prng, props: {},
    scene(slug, def) { SCENES[slug] = def; g.ErrorScenes[slug] = { mount: (el, o) => mount(slug, el, o), def }; },
  };
  // The rig alone, for the app's own use: BuddyRig.create(hostEl, px) -> a Buddy at rest (call .render() after changing .p).
  g.BuddyRig = {
    MOOD, POSE, REST, markup,
    create(host, px) { ensureCss(host.ownerDocument); const b = new Buddy(host, (px || 96) / 96, {}); b.p.x = px / 2; b.p.y = (px * 66) / 96; b.render(); return b; },
  };
})(typeof window !== 'undefined' ? window : globalThis);
