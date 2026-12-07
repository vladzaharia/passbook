/* 503 back-soon: "House curtain". You walk in while the house is closed: the Buddy is sweeping a bare stage, sees you,
 * bolts, and the house curtain sweeps shut across the whole page. A sign drops, feet shuffle behind the cloth, it peeks
 * out through the parting, steps out front and leans on its broom to wait with you. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, lerp } = S;
  const { sin, exp, PI } = Math, RAD = PI / 180;
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

  // ---- beats (ms from mount), durations, pool: tune here
  const T = { enter: 0, sweep: 100, see: 1150, run: 1700, close: 2000, sign: 2550, feet: 2800, peek: 3650, wave: 4100, out: 4550, steady: 5400, rest: 5950 };
  const D = { stroke: 260, reach: 230, run: 520, close: 700, feet: 800, step: 440, hop: 150 };
  const HOP = 18; // how high it jumps to reach the sign (units)
  const GAP = [2600, 5200];
  const HEM = 7, PEL = 16, WING = 24; // slit under the hem, pelmet depth, width of a gathered panel (Buddy units)
  const PEEK = { peek: 4, walk: 9, lift: 3 }; // parting angles in degrees: a peek, wide enough to walk through, an edge lifted
  const SIGN = { up: 96, w: 78, period: 260, idle: 1.3, settle: 1500, grab: 90 }; // plate height above the floor, pendulum
  const GRIP = 50; // broom: hand to floor along the handle (units)
  const JOLT = { period: 48, decay: 380 }; // the cloth shaking after a knock
  const DUST = 9, CAP = 30;
  const CARD = 'M40 9h16a3 3 0 0 1 3 3v25a3 3 0 0 1-3 3H40a3 3 0 0 1-3-3V12a3 3 0 0 1 3-3Z';

  S.scene('back-soon', {
    rest: T.rest, still: T.rest + 20, gap: GAP,
    build(ctx) {
      const { L, C, rng, tl } = ctx, k = L.k, W = L.W;
      const x0 = L.wide ? L.free.x : 0, x1 = W, fw = x1 - x0, fy = L.floor;
      const face = (m, more) => Object.assign({}, M[m], more);
      const span = (a, b) => a + rng() * (b - a);
      const look = L.wide ? { lx: -1.8, ly: 0.3 } : { lx: -0.5, ly: 2 }; // where you are: the card
      const cx = x0 + fw * (L.wide ? 0.42 : 0.5), hx = cx + (L.wide ? 54 : 46) * k; // the parting, and the Buddy's post
      const hU = fy / k - HEM, wL = cx / k + 2, wR = (W - cx) / k + 2, oL = WING / wL, oR = WING / wR;
      const gx = cx + (W - cx) * 0.64, far = L.wide ? x0 + 62 * k : 60 * k;
      const tone = ctx.dark ? 'color-mix(in srgb,var(--ro) 46%,#0D111B)' : 'color-mix(in srgb,var(--ro) 76%,#3A0A4A)';
      const tone2 = ctx.dark ? 'color-mix(in srgb,var(--ro) 34%,#0D111B)' : 'color-mix(in srgb,var(--ro) 58%,#3A0A4A)';
      const drape = (w, right) => { const s = P.curtain(k, w, hU, right); s.html = s.html.replace('class="fr"', `class="fr" style="fill:${tone}"`); return s; };

      // ---- the world, back to front: backstage, the house curtain, pelmet and sign, the apron and its footlights
      ctx.bg(P.floor(fy));
      ctx.add({ html: '', w: W, h: fy }, { z: 1, css: `background:${ctx.dark ? C.sunken : 'color-mix(in srgb,' + C.muted + ' 78%,' + C.strong + ')'}` });
      ctx.add(P.ladder(k, 104), { x: x0 + fw * 0.13, y: fy, z: 2, pose: { r: 7 } });
      ctx.add(P.flat(k, 52, 68), { x: cx - 92 * k, y: fy, z: 2, pose: { r: -3 } });
      ctx.add(P.glow(k, 54, 'g3', ctx.dark ? 0.5 : 0.6), { x: gx, y: fy - 51 * k, z: 2 });
      ctx.add(P.mk(k, 14, 58, 7, 58, `<path class="o" d="M2 57.2h10l-2-3.4H4Z"/><path class="fat" d="M7 54V12"/><path class="thin" d="M4.4 12h5.2"/><circle class="f3" cx="7" cy="7" r="4.2"/>`), { x: gx, y: fy, z: 2 });
      const b = ctx.buddy({ z: 3, pose: { legs: 1, sh: 1, attn: 0.5, o: 0, x: cx, y: fy, ride: 0 } }); // ride: standing on the sign, swinging with it
      const bs = P.broom(k); bs.oy = 12 * k; // held a hand's width down the handle
      const broom = ctx.add(bs, { z: 3, pose: { hold: 1, arm: 3, dir: 1 } });
      const Lc = ctx.add(drape(wL, false), { x: -2 * k, y: 0, z: 4, pose: { sx: oL } });
      const Rc = ctx.add(drape(wR, true), { x: W + 2 * k, y: 0, z: 4, pose: { sx: oR } });
      const halo = ctx.add(P.glow(k, 78, 'g3', 0.6), { x: gx, y: fy - 60 * k, z: 5, o: 0 });
      const bump = ctx.add(P.glow(k, 30, 'gk', ctx.dark ? 0.16 : 0.3), { y: fy - 30 * k, z: 5, o: 0, pose: { sx: 0.8, sy: 1.25 } });
      const shadow = ctx.add(P.mk(k, 96, 72, 48, 72, `<g style="fill:#060912;stroke:none">${[1, 2, 3].map((n) => `<path data-a="${n}" d="${CARD}"/>`).join('')}<rect x="16" y="30" width="64" height="36" rx="9"/><path d="M35 60h5v12h-5ZM56 60h5v12h-5Z"/></g>`), { y: fy, z: 5, o: 0 });
      const wash = ctx.add({ html: '', w: W, h: 96 * k }, { x: 0, y: fy - 96 * k, z: 5, o: 0, css: `background:linear-gradient(to top,color-mix(in srgb,${C.gold} 46%,transparent),transparent)` });
      const sk = L.wide ? k : k * 1.25, ny = (PEL - 3) * k, hang = Math.max(20, (fy - SIGN.up * k - ny) / sk), up = ny - (hang + 22) * sk;
      const signA = ctx.add(P.sign(sk, 'BACK SOON', SIGN.w, hang), { x: cx, y: ny, z: 5, pose: { y: up } });
      const signB = ctx.add(P.sign(sk, 'ALMOST', SIGN.w, hang), { x: cx, y: ny, z: 5, o: 0, pose: { sx: 0 } });
      const pw = W / k, pn = Math.ceil(pw / 26), ps = pw / pn;
      ctx.add(P.mk(k, pw, PEL + 6, 0, 0, `<path class="fr" style="fill:${tone2}" d="M0 0H${pw}V${PEL}${Array.from({ length: pn }, () => `q${(-ps / 2).toFixed(2)} 9 ${(-ps).toFixed(2)} 0`).join('')}Z"/><path class="fat s3" d="M0 ${PEL - 5}H${pw}" opacity=".85"/>`), { z: 6 });
      const spot = ctx.add(P.spot(k, 14, 92, fy / k + 6), { x: hx, y: 0, z: 6, o: 0 });
      const nb = Math.max(5, Math.floor(fw / k / 26)), fk = k * 1.5;
      const foot = ctx.add(P.bulbs(fk, nb, fw / fk / nb), { x: x0, y: fy + 8 * k, z: 8 });
      const lamps = Array.from(foot.el.querySelectorAll('[data-b]'));
      const pail = ctx.add(P.bucket(k * 1.2), { y: fy, z: 8, o: 0 });
      const ctl = ctx.add({ html: '' }, { o: 0, pose: { v: 0, lit: 0 } }); // v: 0 behind the curtain, 1 out front; lit: footlights 0..1
      const night = ctx.add({ html: '', w: W, h: L.H }, { z: 8, o: 0, css: `background:${ctx.dark ? '#020308' : '#0B0E18'}` }); // the house lights, when they go
      const fx = ctx.fx(9, CAP);
      const eyes = ctx.add(P.mk(k, 24, 8, 12, 4, '<g style="fill:#F2F5FF;stroke:none"><ellipse cx="5" cy="4" rx="2.6" ry="3.4"/><ellipse cx="19" cy="4" rx="2.6" ry="3.4"/></g>'), { z: 10, o: 0, pose: { dx: 0 } });

      // ---- little machines the beats set off
      // dust in the air: a few DOM specks on fixed slow orbits, so the resting page needs no live canvas
      const motes = Array.from({ length: DUST }, (_, i) => {
        const r = span(0.8, 1.6) * k;
        return { p: ctx.add({ html: '', w: r * 2, h: r * 2 }, { z: 5, o: 0, css: `background:${C.gold};border-radius:50%` }), x: x0 + ((i + rng()) / DUST) * fw, y: fy * span(0.18, 0.8), a: span(6, 16) * k, w: span(5200, 9000), f: rng() * 6.28 };
      });
      let amp = 0, ph = 0, grab = 0, jolt = -1e9, jamp = 1, bo = 0, wasFront = null;
      const swing = (a, dir) => { if (amp < 3) ph = dir > 0 ? PI : 0; amp = a; grab = 0; };
      const shake = (a) => { jolt = -1; jamp = a; };
      const part = (g, at, a, ms, ease) => { g.seq(Lc, at).to({ k: -a }, ms, ease); g.seq(Rc, at).to({ k: a }, ms, ease); };
      const puff = (x, n, dir) => { for (let i = 0; i < n; i++) fx.emit({ k: 'puff', x: x + span(-5, 5) * k, y: fy - span(0, 4) * k, vx: (dir || 0) * span(0.02, 0.1) + span(-0.03, 0.03), vy: span(-0.05, -0.01), life: span(500, 900), sz: span(3, 6) * k, c: ctx.dark ? C.muted : C.raised, a: 0.4, fout: 400 }); };
      const head = () => broom.pt(11 * k, 58 * k);
      const dust = (dir) => () => { const p = head(); puff(p.x, 2, dir); for (let i = 0; i < 2; i++) fx.emit({ k: 'dot', x: p.x, y: fy - 2 * k, vx: dir * span(0.06, 0.16), vy: span(-0.12, -0.04), g: 0.0006, fl: fy - 1, life: span(900, 1500), sz: span(1, 1.8) * k, c: C.line, fout: 300 }); };

      const carry = { a3: 18, r3: 0 }, leanOn = { a3: 34, r3: -6 }, reach = { a3: 62, r3: 0 }, pull = { a3: 32, r3: -6 };
      const home = Object.assign({ x: hx, y: fy, rot: 3, sx: 1, sy: 1, s: 1, lean: 0, a1: -18, r1: 0, a2: 0, r2: 0, fan: 0, zz: 0, ex: 0, ask: 0, sweat: 0, ride: 0, l1: 0, l2: 0 }, leanOn, face('neutral'), look);
      const hand0 = { x: hx + 24 * k, y: fy - 43.6 * k, r: -29 }; // where the broom is at home, for putting it down and picking it up

      // ---- the story: caught sweeping, off it goes, curtain, sign, feet, a peek, out front
      const sx0 = Math.min(x1 - 96 * k, cx + 64 * k);
      tl.seq(b, T.enter).set(Object.assign({ x: sx0, y: fy }, face('happy'), { lx: 2, ly: 2 }, pull)).to({ o: 1 }, 180)
        .at(T.sweep).to(Object.assign({ rot: 5 }, reach), D.reach, E.io).to(Object.assign({ rot: -2 }, pull), D.stroke, E.in).call(dust(-1))
        .to(Object.assign({ rot: 5, x: sx0 - 14 * k }, reach), D.reach, E.io).to(Object.assign({ rot: -2 }, pull), D.stroke, E.in).call(dust(-1))
        .at(T.see).to(face('startled', { ex: 1, rot: 0, lx: look.lx, ly: look.ly, sy: 1.12, sx: 0.92, y: fy - 10 * k }), 110, E.out)
        .to({ y: fy, sx: 1.08, sy: 0.92 }, 130, E.in).to({ sx: 1, sy: 1 }, 260, E.spring)
        .at(T.run - 130).to(Object.assign(face('wince', { ex: 0, lx: 2, ly: 0, lean: -6, sx: 1.06, sy: 0.94 }), carry), 130, E.antic)
        .to({ x: x1 + 70 * k, lean: 8, sx: 1, sy: 1 }, D.run, E.in)
        .at(T.feet).set(Object.assign(face('neutral', { lx: -2, ly: 0, lean: 0 }))).to({ x: cx + 40 * k }, D.feet * 0.6, E.out).wait(110).to({ x: cx }, D.feet * 0.4 - 110, E.io) // a pause: is the coast clear?
        .at(T.peek).to(face('curious', { lx: -2.2, ly: 0, sy: 0.94, sx: 1.04 }), 200, E.back).wait(160).to({ lx: 2.2 }, 200, E.io)
        .to(face('sheepish', { lx: look.lx, ly: look.ly, sx: 1, sy: 1, blush: 1 }), 200, E.io)
        .at(T.wave).to({ a2: -14, r2: 7 }, 140, E.back).to({ a2: 12 }, 130, E.io).to({ a2: -12 }, 130, E.io).to({ a2: 0, r2: 0 }, 160, E.io)
        .at(T.out).to(face('neutral', { blush: 0, lx: 2, ly: 0, y: fy - 5 * k, sy: 1.05, sx: 0.96 }), 140, E.out)
        .to({ x: hx, y: fy, sx: 1, sy: 1 }, D.step, E.io).to(POSE.squash, 90, E.out).to({ sx: 1, sy: 1 }, 260, E.spring)
        .at(T.steady).to(face('curious', { lx: -1.6, ly: -2.6 }), 180, E.io).wait(70) // up at the sign, still swinging
        .at(T.rest - 300).to(home, 280, E.back);
      tl.seq(Lc, T.close).to({ sx: 1.03 }, D.close, E.out).to({ sx: 1 }, 300, E.io);
      tl.seq(Rc, T.close + 60).to({ sx: 1.03 }, D.close, E.out).to({ sx: 1 }, 300, E.io);
      tl.call(T.close + D.close, () => shake(1.6));
      tl.seq(signA, T.sign).to({ y: ny }, 560, E.bounce);
      tl.call(T.sign + 200, () => swing(11, 1));
      part(tl, T.peek, PEEK.peek, 260, E.back); part(tl, T.out, PEEK.walk, 150, E.out); part(tl, T.out + 420, 0, 420, E.bounce);
      tl.seq(ctl, T.out + 140).set({ v: 1 });
      tl.call(T.out + 620, () => shake(0.6));

      // ---- shared moves for the pool
      const goHome = (q, ms) => q.to(Object.assign({ x: hx }, face('neutral'), { rot: 0, sx: 1, sy: 1, lean: 0, a1: -18, a2: 0, r1: 0, r2: 0, sweat: 0, blush: 0 }, carry), ms || 800, E.io).to(home, 260, E.back);
      // Through the parting and out of sight; the Buddy's cursor comes back at the moment it is hidden at the parting.
      const goBehind = (g, at) => {
        part(g, at + 280, PEEK.walk, 240, E.back); g.seq(ctl, at + 640).set({ v: 0 }); part(g, at + 680, 0, 380, E.bounce); g.call(at + 900, () => shake(0.6));
        return g.seq(b, at).to(Object.assign(face('neutral', { rot: 0, lx: -2, ly: 0 }), carry), 180, E.io).to({ x: cx }, 460, E.io);
      };
      // From hidden at the parting: a peek for `hold` ms with `mood`, then out front. Returns the Buddy's cursor, standing at the parting.
      const comeOut = (g, at, hold, mood) => {
        part(g, at, PEEK.peek, 260, E.back); part(g, at + 260 + hold, PEEK.walk, 150, E.out); g.seq(ctl, at + 400 + hold).set({ v: 1 }); part(g, at + 760 + hold, 0, 420, E.bounce);
        return g.seq(b, at).to(face('curious', { lx: -2.2, ly: 0 }), 180, E.io).to({ lx: 2.2 }, 200, E.io).to(face(mood, { lx: look.lx, ly: look.ly }), 200, E.io)
          .at(at + 260 + hold).to({ y: fy - 5 * k, sy: 1.05, sx: 0.96 }, 140, E.out).to({ x: cx + 26 * k, y: fy, sx: 1, sy: 1 }, 360, E.io);
      };
      const flip = (g, at, from, to) => { g.seq(from, at).to({ sx: 0 }, 140, E.in).set({ o: 0 }); g.seq(to, at + 140).set({ o: 1, sx: 0 }).to({ sx: 1 }, 220, E.back); g.call(at + 140, () => swing(7, -1)); };
      const hopTo = (q, more) => q.to(Object.assign({ y: fy - HOP * k, a1: -22, r1: 9, sy: 1.08, sx: 0.95 }, more), D.hop, E.out);
      const land = (q, more) => q.to({ y: fy, sx: 1.07, sy: 0.93 }, D.hop, E.in).to(Object.assign({ sx: 1, sy: 1, a1: -18, r1: 0 }, more), 260, E.spring);

      const pool = [
        { name: 'sweep', fn(g) { // sweeps the whole apron your way, pushes the lot under the card, whistles
          const q = g.seq(b, 0).to(face('determined', { rot: 0, y: fy - 9 * k, a1: -5, a3: 5, r3: 0 }), 170, E.out);
          g.seq(broom, q.t).set({ arm: 1, dir: -1 }); // changes hands at the top of a hop
          q.to({ y: fy, a1: -34, r1: -6, a3: 18, lx: -2, ly: 1.6 }, 170, E.in);
          const steps = 4, dx = (hx - far) / steps;
          for (let i = 1; i <= steps; i++) q.to({ x: hx - dx * i + dx * 0.4, a1: -58, r1: 0, rot: -5 }, 300, E.io).call(dust(-1)).to({ x: hx - dx * i, a1: -34, r1: -6, rot: 1 }, 260, E.io);
          q.to({ a1: -30, r1: -8, rot: 4, sx: 1.05, sy: 0.95 }, 220, E.antic).to({ a1: -68, r1: 2, rot: -8, sx: 1, sy: 1 }, 170, E.out).call(dust(-1)).call(() => puff(head().x, 3, -1)) // and under it goes
            .wait(260).to(face('curious', { lx: look.lx, ly: look.ly - 0.6, rot: -3 }), 200, E.io).wait(420) // did you see that
            .to(Object.assign(face('sheepish', { a1: -34, r1: -6, rot: 0, lx: 1.4, ly: -1.8, blush: 1 }), { mo: 1, mor: [0.9, 1] }), 220, E.io).wait(520) // whistles at the ceiling
            .to({ y: fy - 9 * k, a1: -5, a3: 5, r1: 0, r3: 0 }, 170, E.out);
          g.seq(broom, q.t).set({ arm: 3, dir: 1 });
          q.to(Object.assign({ y: fy, a1: -18, lx: 2, ly: 0, mo: 0 }, carry), 170, E.in);
          goHome(q, L.wide ? 1300 : 900);
        } },
        { name: 'crash', fn(g) { // slips backstage; feet scurry off, something goes over, a bucket rolls out and is quietly taken back
          const xl = L.wide ? x0 + 44 * k : 46 * k, q = goBehind(g, 0);
          q.wait(140).to({ x: xl }, 900, E.io).wait(200);
          const c = q.t;
          g.call(c, () => { shake(2.4); swing(15, 1); puff(xl, 5, 1); for (let i = 0; i < 5; i++) fx.emit({ k: 'spark', x: xl + span(-20, 30) * k, y: fy - span(2, 5) * k, vx: span(-0.2, 0.4), vy: span(-0.5, -0.15), g: 0.0012, life: 700, sz: 2.4 * k, c: [C.gold, C.teal, C.violet][i % 3], fout: 250 }); });
          g.call(c + 320, () => { shake(1.2); puff(xl + 20 * k, 3, 1); });
          g.seq(pail, c + 80).set({ x: xl + 8 * k, r: 0 }).to({ o: 1 }, 70).par({ x: xl + 78 * k, r: 500 }, 1000, E.out).wait(1000).to({ r: 478 }, 200, E.io).to({ r: 500 }, 240, E.io)
            .wait(500).to({ x: xl + 60 * k, r: 450 }, 320, E.io).wait(260).to({ x: xl + 10 * k, r: 360 }, 520, E.in).to({ o: 0 }, 60);
          q.to({ sy: 0.86, sx: 1.1 }, 100, E.out).to({ sx: 1, sy: 1 }, 300, E.spring).wait(1500).to({ x: xl + 34 * k }, 400, E.io).wait(900) // tiptoes to where the bucket went
            .to({ x: cx }, 800, E.io);
          const o = comeOut(g, q.t + 80, 420, 'sheepish');
          o.to(Object.assign(face('happy', { lx: 1.6, ly: -1.8 }), { mo: 1, mor: [0.9, 1] }), 200, E.io).wait(520).to({ mo: 0 }, 80); // nothing happened
          goHome(o, 500);
        } },
        { name: 'shadow', fn(g) { // behind the cloth the ghost light throws it huge; out front it is only the Buddy
          const sxp = cx + (W - cx) * 0.46, big = L.wide ? 3.3 : 2.9, q = goBehind(g, 0);
          q.wait(120).to({ x: gx - 26 * k }, 700, E.io);
          const a = q.t;
          g.seq(halo, a - 300).to({ o: 1 }, 500).at(a + 2700).to({ o: 0 }, 500);
          g.seq(shadow, a - 100).set({ x: cx + 40 * k, s: 1.2 }).to({ o: 0.32, s: big, x: sxp }, 800, E.out).to({ s: big * 1.08, r: -3 }, 420, E.io).to({ r: 3 }, 420, E.io).to({ r: 0, s: big * 1.14 }, 360, E.out)
            .wait(500).to({ s: 1.1, x: cx + 30 * k, o: 0 }, 620, E.in);
          q.to(Object.assign(face('determined'), POSE.up, { sy: 1.08 }), 300, E.back).to({ fan: -9 }, 420, E.io).to({ fan: 9 }, 420, E.io).to({ fan: 0, a1: -62, a3: 62, r1: 6, r3: 6 }, 360, E.back) // looms
            .call(() => { swing(6, -1); shake(0.8); }).wait(500)
            .to(Object.assign(face('neutral', { a1: -18, r1: 0, sy: 1 }), carry), 240, E.io).to({ x: cx }, 620, E.io);
          const o = comeOut(g, q.t + 60, 520, 'happy');
          o.to({ a1: -44, r1: 6 }, 150, E.back).to({ a1: -24 }, 130, E.io).to({ a1: -44 }, 130, E.io).to({ a1: -18, r1: 0 }, 160, E.io).wait(200); // only me
          goHome(o, 500);
        } },
        { name: 'encore', fn(g) { // the footlights come up, a spot finds it, it takes a bow; then remembers the house is closed
          g.seq(ctl, 0).to({ lit: 1 }, 900, E.io).at(4300).to({ lit: 0 }, 420, E.io);
          g.seq(wash, 300).to({ o: 1 }, 700).at(4300).to({ o: 0 }, 400);
          g.seq(spot, 700).to({ o: 0.4 }, 50).to({ o: 0.1 }, 60).to({ o: 1 }, 90).at(4000).to({ o: 0.3 }, 70).to({ o: 0.9 }, 70).to({ o: 0 }, 120);
          const q = g.seq(b, 600).to(face('startled', { ex: 1, lx: 0, ly: 2.2, rot: 0, sy: 1.08, sx: 0.95 }), 120, E.out).wait(260)
            .to(face('curious', { ex: 0, lx: 0, ly: -2.6, sx: 1, sy: 1 }), 200, E.io).wait(320) // up at the lamp
            .to(Object.assign(face('happy', { lx: look.lx, ly: look.ly }), { a1: -50, r1: 5, a3: 50 }), 240, E.back)
            .to({ sy: 0.7, sx: 1.14, a1: -74, a3: 70, a2: -6, r2: -8, ly: 2.6, eo: 0.12 }, 320, E.io).wait(280) // a deep bow, your way
            .call(() => { const col = [C.teal, C.violet, C.gold]; for (let i = 0; i < 3; i++) fx.emit({ k: 'pass', x: far - 30 * k, y: fy - span(60, 90) * k, vx: (hx - far) / 900 + span(-0.06, 0.06), vy: span(-0.5, -0.32), g: 0.0012, vr: span(-0.3, 0.3), sz: 12 * k, c: col[i], ln: C.line, fl: fy + span(1, 5) * k, lie: span(-10, 10), life: 2600, fout: 400 }); })
            .to({ sy: 1.06, sx: 0.96, a1: -40, a3: 46, a2: 0, r2: 0, ly: look.ly, eo: 1 }, 260, E.back).to({ sx: 1, sy: 1 }, 200, E.spring).wait(260)
            .to({ sy: 0.74, sx: 1.12, a1: -70, a3: 66, lx: 1.6, ly: 2.6, eo: 0.12 }, 280, E.io).wait(220).to({ sy: 1, sx: 1, eo: 1, a1: -30, a3: 40 }, 240, E.back) // and one for the gods
            .to(face('flat', { lx: -1.6, ly: -2.6 }), 200, E.io).wait(300) // the sign
            .to(face('wince', { ex: 1, a1: -18, r1: 0 }), 140, E.out).wait(200)
            .to({ ex: 0, lx: 0, ly: -2.6, a1: -64, r1: 8 }, 140, E.back).to({ a1: -20 }, 130, E.io).to({ a1: -64 }, 130, E.io).to({ a1: -20 }, 130, E.io) // cut, cut
            .to(Object.assign(face('sheepish', { lx: look.lx, ly: look.ly, blush: 1 }), POSE.shrug), 240, E.back).wait(520);
          q.to(home, 280, E.back);
        } },
        { name: 'slip', fn(g) { // the cloth slides open on its own; it puts the broom down, hauls it shut, stands in front of it
          const open = 0.36, xe = W - wR * k * open, q = g.seq(b, 500).to({ lx: 2.2, ly: 0 }, 200, E.io).wait(160);
          g.seq(Rc, 0).to({ sx: open }, 1250, E.in).at(2400).to({ sx: 1.02 }, 1000, E.io).to({ sx: 1 }, 200, E.io);
          g.call(3400, () => shake(1.1));
          g.seq(broom, 1000).set(Object.assign({ hold: 0 }, hand0)).to({ r: -86, x: hx + 30 * k, y: fy - 4 * k }, 420, E.bounce)
            .at(4900).to({ r: -86 }, 1).to(hand0, 300, E.back).set({ hold: 1 });
          q.to(face('startled', { ex: 1, rot: 0, y: fy - 9 * k, sy: 1.1, sx: 0.94, a3: 40, r3: 0 }), 110, E.out).to({ y: fy, sx: 1, sy: 1, ex: 0 }, 150, E.in)
            .to(face('determined', { lx: 2, lean: 7, a3: 18 }), 120).to({ x: xe - 24 * k }, 2260 - q.t, E.in)
            .to({ lean: 0, a3: 66, r3: 8, sx: 0.95, sy: 1.06 }, 140, E.out) // has it by the edge
            .to({ x: cx - 22 * k, lean: -9, sweat: 1 }, 1000, E.io).to({ lean: 0, a3: 18, r3: 0, sx: 1, sy: 1 }, 200, E.spring)
            .to({ x: cx + 8 * k }, 320, E.io).to(Object.assign(face('sheepish', { lx: look.lx, ly: look.ly, rot: 0 }), { a1: -58, a3: 58, r1: 4, r3: 4 }), 240, E.back).wait(640) // nothing to see
            .to({ a1: -18, a3: 18, r1: 0, r3: 0, sweat: 0, lx: 2, ly: 1 }, 200, E.io).to({ x: hx }, 4780 - q.t - 200, E.io)
            .to({ sy: 0.84, sx: 1.1, a3: 34, r3: -6 }, 140, E.out).wait(180).to(home, 300, E.back); // picks the broom up
        } },
        { name: 'nap', fn(g) { // a long wait: it dozes on the broom, the broom skids, it was never asleep
          const q = g.seq(b, 0).to(face('sleepy'), 500, E.io).to({ a3: 39, rot: 6, sy: 0.97 }, 1300, E.in).par({ zz: 1 }, 300, E.io, 800)
            .to({ a3: 43, rot: 9, sy: 0.95, sx: 1.03 }, 900, E.io).to({ rot: 7 }, 500, E.io).to({ a3: 47, rot: 11 }, 600, E.io).wait(300)
            .to({ a3: 84, r3: 0, rot: 26, sy: 0.9, sx: 1.06, zz: 0 }, 170, E.in).call(() => puff(head().x, 3, 1)) // the skid
            .to(face('startled', { ex: 1, rot: -4, y: fy - 13 * k, sy: 1.14, sx: 0.92, a3: 30, r3: -6 }), 130, E.out)
            .to({ y: fy, rot: 0, sx: 1.06, sy: 0.93 }, 140, E.in).to({ sx: 1, sy: 1, ex: 0 }, 300, E.spring)
            .to({ lx: -2 }, 140, E.io).to({ lx: 2 }, 180, E.io).to(face('sheepish', { lx: look.lx, ly: look.ly, blush: 1 }), 220, E.io).wait(300)
            .to(Object.assign(face('determined', { rot: 0 }), reach), 220, E.io).to(pull, 260, E.in).call(dust(-1)).to(reach, 220, E.io).to(pull, 260, E.in).call(dust(-1)).wait(160); // sweeping, see
          q.to(home, 280, E.back);
        } },
        { name: 'fly', fn(g) { // steadies the sign and somebody flies it out, Buddy and all. It comes back down standing on it.
          const top = hang * sk - 2 * k, gone = -(fy + 40 * k), yb = fy - HOP * k, q = g.seq(b, 0).to(face('curious', { rot: 0, x: hx - 14 * k, lx: -1.6, ly: -2.4 }), 200, E.io);
          hopTo(q, {}).call(() => { grab = 1; });
          const a = q.t, dn = a + 2300;
          g.seq(signA, a + 300).to({ y: ny - 7 * k }, 130, E.out).wait(240).to({ y: ny + gone }, 720, E.in).at(dn).to({ y: ny + 3 * k }, 1300, E.io).to({ y: ny }, 320, E.spring);
          q.par({ l1: 10, l2: -8 }, 300, E.spring, 60).wait(300) // hangs on
            .to(face('startled', { ex: 1, y: yb - 7 * k, lx: 0, ly: -2.6, l1: 18, l2: -14 }), 130, E.out).wait(240) // a tug from above
            .to({ y: yb + gone, l1: -8, l2: 12, sy: 1.1, sx: 0.94 }, 720, E.in);
          g.call(a + 1500, () => { shake(0.9); for (let i = 0; i < 5; i++) fx.emit({ k: 'dot', x: cx + span(-30, 40) * k, y: PEL * k, vx: span(-0.02, 0.02), vy: span(0, 0.05), g: 0.0005, fl: fy - 1, life: span(1300, 1900), sz: span(1, 1.8) * k, c: C.line, fout: 300 }); });
          q.at(dn).set(Object.assign({ ride: 1, x: cx, y: ny + gone + top, rot: 0, sx: 1, sy: 1, l1: 0, l2: 0, r1: 0 }, face('happy', { ex: 0, lx: look.lx, ly: 2 }), { a1: -46, a3: 46 }))
            .to({ y: ny + 3 * k + top }, 1300, E.io).to({ y: ny + top }, 320, E.spring);
          g.call(dn + 1250, () => swing(8, 1));
          q.to({ a1: -70, r1: 6, ly: look.ly }, 160, E.back).to({ a1: -44 }, 130, E.io).to({ a1: -70 }, 130, E.io).to({ a1: -40, r1: 0 }, 160, E.io).wait(420) // a wave from up there
            .par({ ride: 0 }, 180, E.io, 0).to({ sy: 0.84, sx: 1.1, lx: 2, ly: 2 }, 200, E.antic).call(() => swing(17, -1))
            .to({ x: lerp(cx, hx - 14 * k, 0.5), y: ny + top - 16 * k, sx: 0.93, sy: 1.1, rot: 8 }, 220, E.out)
            .to({ x: hx - 14 * k, y: fy, rot: 0, sx: 1.14, sy: 0.8 }, 330, E.in).call(() => puff(hx - 14 * k, 4, 0)).to({ sx: 1, sy: 1 }, 320, E.spring)
            .to(face('wince', { lx: -1.6, ly: -2.6 }), 160, E.io).wait(460); // it is still going
          hopTo(q, {}).call(() => { grab = 1; }).wait(160); land(q).call(() => { grab = 0; }).to(face('sheepish', { lx: look.lx, ly: look.ly, blush: 1 }), 200, E.io).wait(360);
          goHome(q, 300);
        } },
        { name: 'dark', fn(g) { // the house lights go. Two eyes cross the dark and find a bucket the hard way. Lights up: broom raised, nobody there.
          const NO = ctx.dark ? 0.9 : 0.84, xt = far + 10 * k, xm = lerp(hx, xt, 0.5), xp = lerp(xt, hx, 0.6);
          g.seq(night, 500).to({ o: NO * 0.5 }, 50, E.out).to({ o: NO * 0.15 }, 90, E.io).to({ o: NO }, 140, E.out).at(4300).to({ o: NO * 0.3 }, 60, E.out).to({ o: NO * 0.8 }, 70, E.io).to({ o: 0 }, 160, E.out);
          g.seq(eyes, 760).to({ o: 1 }, 120, E.out).to({ sy: 0.1 }, 70, E.in).to({ sy: 1 }, 110, E.out).wait(200) // a blink
            .to({ dx: -3 }, 160, E.io).wait(260).to({ dx: 3 }, 220, E.io).wait(260).to({ dx: -2 }, 160, E.io)
            .at(3180).to({ sy: 1.5, sx: 1.25 }, 80, E.out).to({ sy: 1, sx: 1 }, 260, E.spring).at(4240).to({ o: 0 }, 60, E.in);
          const q = g.seq(b, 260).to(face('curious', { rot: 0, lx: 0, ly: -2.6 }), 180, E.io) // up at the lamps
            .at(500).to(face('startled', { ex: 1, sy: 1.08, sx: 0.95 }), 110, E.out).to({ sx: 1, sy: 1, ex: 0 }, 260, E.spring)
            .at(2300).to(Object.assign({ lean: -4, lx: -2 }, carry), 160, E.io);
          for (let i = 1; i <= 3; i++) q.to({ x: lerp(hx, xm, (i - 0.5) / 3), y: fy - 4 * k }, 120, E.out).to({ x: lerp(hx, xm, i / 3), y: fy }, 140, E.in); // tiptoes
          g.call(q.t, () => { for (let i = 0; i < 6; i++) fx.emit({ k: 'spark', x: xm - 18 * k, y: fy - span(4, 12) * k, vx: span(-0.3, 0.3), vy: span(-0.5, -0.15), g: 0.0012, life: 600, sz: 2.4 * k, c: [C.gold, C.teal, C.violet][i % 3], fout: 250 }); });
          g.seq(pail, q.t).set({ x: xm - 18 * k, r: 0 }).to({ o: 1 }, 40, E.out).par({ x: xp, r: 450 }, 900, E.out).wait(1500).to({ r: 428 }, 220, E.io).to({ r: 450 }, 260, E.io);
          q.to(Object.assign({ x: xt + 14 * k, y: fy - 22 * k, lean: 0, sy: 1.1, sx: 0.93 }, face('startled', { ex: 1, lx: -2.4, ly: 0 })), 230, E.out)
            .to({ x: xt, y: fy, sx: 1.1, sy: 0.86 }, 220, E.in).par({ a1: -62, r1: 6 }, 260, E.back, 40).par({ a3: -8, r3: 10 }, 300, E.back, 110).to({ sx: 1, sy: 1 }, 300, E.spring)
            .at(4300).to(face('determined', { ex: 0, lx: -2.4, ly: 0 }), 160, E.io).wait(520) // lights up. Who's there
            .to({ lx: 2.4, ly: 1.4 }, 240, E.io).wait(380).to(face('flat', { lx: 2.4, ly: 1.4 }), 200, E.io).wait(300) // a bucket
            .par({ a1: -18, r1: 0 }, 260, E.io, 0).to(Object.assign(face('sheepish', { lx: look.lx, ly: look.ly, blush: 1 }), carry), 300, E.io).wait(420)
            .to(face('neutral', { lx: 2, ly: 1.4, blush: 0 }), 180, E.io).to({ x: xp - 30 * k }, 620, E.io)
            .to(Object.assign({ rot: -2 }, pull), 200, E.io).to(Object.assign({ rot: 5 }, reach), 170, E.out).call(() => puff(xp, 3, 1)); // and back under the cloth with it
          g.seq(pail, q.t - 60).to({ x: xp + 36 * k, r: 680 }, 420, E.out).par({ o: 0 }, 110, E.in, 300);
          g.call(q.t + 420, () => shake(0.6));
          q.wait(300).to(Object.assign({ rot: 0 }, carry), 220, E.io);
          goHome(q, 520);
        } },
      ];
      // Taps: it jumps and sets the sign swinging, then steadies it. Every third tap it turns the sign over, checks behind the cloth, and turns it back.
      const knock = (g) => {
        const q = g.seq(b, 0).to(face('startled', { rot: 0, lx: -1.6, ly: -2.4 }), 80, E.out);
        hopTo(q, { y: fy - 20 * k, x: hx - 14 * k }).call(() => swing(19, -1)); land(q).to(face('wince', { lx: -1.6, ly: -2.6 }), 160, E.io).wait(700)
          .to(face('determined', { lx: -1.6, ly: -2.6 }), 140, E.io);
        hopTo(q, {}).call(() => { grab = 1; }).wait(160); land(q).call(() => { grab = 0; }).to(face('happy', { lx: look.lx, ly: look.ly }), 200, E.io).wait(360);
        goHome(q, 300);
      };
      const almost = (g) => {
        const q = g.seq(b, 0).to(face('happy', { rot: 0, x: hx - 14 * k, lx: -1.6, ly: -2.4 }), 200, E.io);
        hopTo(q, {}); flip(g, q.t, signA, signB); land(q).to(Object.assign(face('happy', { lx: look.lx, ly: look.ly }), POSE.up), 240, E.back).wait(800)
          .to(face('think', { a1: -18, a3: 18, r1: 0, r2: 0, r3: 0 }), 220, E.io).to({ x: cx + 34 * k, rot: -9, a1: -44, r1: 6, lx: -2.4, ly: 0.4 }, 420, E.io); // lifts the edge to check
        g.seq(Rc, q.t - 160).to({ k: PEEK.lift }, 260, E.back).wait(820).to({ k: 0 }, 300, E.bounce);
        q.wait(520).to(face('wince', { lx: -2.4, ly: 0.4 }), 160, E.io).wait(300).to({ rot: 0, a1: -18, r1: 0, x: hx - 14 * k, lx: -1.6, ly: -2.4 }, 380, E.io);
        hopTo(q, {}); flip(g, q.t, signB, signA); land(q).to(Object.assign(face('sheepish', { lx: look.lx, ly: look.ly }), POSE.shrug), 240, E.back).wait(560);
        goHome(q, 300);
      };

      let now = 0, want = null, glowT = -1e9, rip = -1e9, ripX = 0;
      const live = () => now > T.rest;
      const relay = P.taps(ctx, [ // the sign, the ghost light, then anywhere: the footlights below the floor line, the cloth above it
        { r: 30 * k, at: () => (live() && signA.p.o > 0.5 && signA.p.y > ny - k ? { x: cx - sin(signA.p.r * RAD) * hang * sk, y: ny + (hang + 8) * sk } : null), fn() { want = 'knock'; relay(b); } },
        { r: 26 * k, at: () => (live() ? { x: gx, y: fy - 50 * k } : null), fn() { glowT = now; } },
        { r: 1e5, at: () => (live() ? { x: 0, y: 0 } : null), fn(x, y) {
          const c = b.at(48, 46); if (Math.hypot(x - c.x, y - c.y) < 46 * k) return;
          if (y > fy) { rip = now; ripX = x; } else { shake(1.3); for (let i = 0; i < 3; i++) fx.emit({ k: 'dot', x: x + span(-8, 8) * k, y, vx: span(-0.02, 0.02), vy: span(0, 0.04), g: 0.0005, fl: fy - 1, life: span(900, 1500), sz: span(1, 1.8) * k, c: C.line, fout: 300 }); }
        } },
      ]);
      return {
        pool, extra: [{ name: 'knock', fn: knock }, { name: 'almost', fn: almost }],
        frame(t, dt, u) {
          now = t;
          // depth: the Buddy and its broom are either behind the cloth or out front
          const front = ctl.p.v > 0.5;
          if (front !== wasFront) { wasFront = front; b.el.style.zIndex = front ? 7 : 3; broom.el.style.zIndex = front ? 8 : 3; }
          // the broom: in the hand its head stays on the floor, so an arm swing is a sweep; carried when the hand is high
          if (broom.p.hold > 0.5) {
            const hand = b.tip(broom.p.arm < 2 ? 1 : 3, -6), h = (fy - hand.y) / k;
            broom.p.x = hand.x; broom.p.y = hand.y;
            broom.p.r = h < GRIP ? -broom.p.dir * Math.acos(clamp(h / GRIP, 0, 1)) / RAD : hand.a * 0.35;
          }
          broom.p.o = b.p.o;
          // the cloth: a slow sway, and a shake that dies away after a knock
          if (jolt === -1) jolt = t;
          const sway = sin(t / 1900) * 0.2, j = sin((t - jolt) / JOLT.period) * jamp * exp(-(t - jolt) / JOLT.decay);
          Lc.p.k += sway + j; Rc.p.k += -sway * 0.8 + j * 0.7;
          const hid = !front && Lc.p.sx > 0.9 && Rc.p.sx > 0.9 && !(Math.abs(b.p.x - cx) < 34 * k && Rc.p.k > 1.5) ? 1 : 0;
          bo += (hid - bo) * Math.min(1, dt / 140);
          bump.p.x = b.p.x; bump.p.o = bo;
          if (shadow.p.o > 0.01) for (let n = 1; n < 4; n++) shadow.attr(`[data-a="${n}"]`, 'transform', `rotate(${(b.p['a' + n] + b.p.fan).toFixed(1)} 48 64)`);
          // the sign: a long lazy pendulum; a hand on it stops it
          ph += dt / SIGN.period;
          amp += ((grab ? 0 : SIGN.idle) - amp) * (1 - exp(-dt / (grab ? SIGN.grab : SIGN.settle)));
          signA.p.r = signB.p.r = sin(ph) * amp; signB.p.y = signA.p.y;
          if (b.p.ride > 0.004) { b.p.x -= sin(signA.p.r * RAD) * hang * sk * b.p.ride; b.p.rot += signA.p.r * 0.5 * b.p.ride; } // standing on the sign
          { const e = b.at(48, 44); eyes.p.x = e.x + eyes.p.dx * k; eyes.p.y = e.y; } // eyes in the dark
          { const w = (t - glowT) / 1400; if (w > 0 && w < 1) halo.p.o += sin(w * PI) * (0.8 + 0.2 * sin(t / 40)); } // a tapped ghost light glows through the cloth
          // footlights: dim and fluttering until someone brings them up
          const lit = ctl.p.lit * nb, tick = Math.floor(t / 420), rw = ((t - rip) / 700) * nb, rc = ((ripX - x0) / fw) * nb - 0.5; // rw: a tap's ripple, in lamps
          for (let i = 0; i < nb; i++) { const o = lit > i || (rw > 0 && rw < nb && Math.abs(Math.abs(i - rc) - rw) < 0.8) ? 1 : (i * 5 + tick) % 7 === 0 ? 0.55 : 0.28; if (lamps[i]._o !== o) lamps[i].style.opacity = lamps[i]._o = o; }
          // dust in the air
          for (const m of motes) { const a = t / m.w + m.f; m.p.p.x = m.x + sin(a) * m.a; m.p.p.y = m.y + sin(a * 0.7 + m.f) * m.a * 1.6; m.p.p.o = 0.5 * (0.5 + 0.5 * sin(a * 1.3)); }
          if (u < 0 && t > T.rest) b.p.rot += sin(t / 2300) * 0.7; // waiting: rocks on the broom
        },
        poke(n) { if (want) { const w = want; want = null; return w; } return n % 3 === 0 ? 'almost' : 'knock'; },
      };
    },
  });
})(ErrorStage);
