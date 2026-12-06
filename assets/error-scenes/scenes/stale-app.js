/* stale-app: "Last season's bill". The board still shows the old poster; this season's is behind it, slat by slat.
 * The Buddy cranks it over and it winds straight back the moment it lets go. It keeps a hand on the wheel with the reload arrow: your turn. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, lerp, clamp } = S;
  const sin = Math.sin, cos = Math.cos, RAD = Math.PI / 180;

  // ---- beats (ms from mount), pool: tune here
  const T = { self: 620, grab: 1330, crank: 1560, full: 2740, cheer: 2800, back: 3380, again: 4240, slip: 5040, you: 5320, rest: 5900 };
  const GAP = [2600, 5200];
  const CAP = 34;
  // The board: N slats; FULL turns of the wheel take it from OLD to NEW, ME more to the bill nobody was meant to see.
  const N = 6, FW = 64, FH = 84, SH = FH / N, FULL = 3, ME = 1.5, R = 13, OFF = 60;
  const CARD = 'M40 9h16a3 3 0 0 1 3 3v25a3 3 0 0 1-3 3H40a3 3 0 0 1-3-3V12a3 3 0 0 1 3-3Z';
  const meFace = (k) => P.mk(k, FW, FH, FW / 2, FH / 2, `<rect class="s" x=".5" y=".5" width="${FW - 1}" height="${FH - 1}" rx="1.5"/><circle class="f3 n" opacity=".32" cx="32" cy="50" r="26"/>` +
    `<path class="f3 n" d="M52 16Q52 21 57 21Q52 21 52 26Q52 21 47 21Q52 21 52 16ZM10 62Q10 65.5 13.5 65.5Q10 65.5 10 69Q10 65.5 6.5 65.5Q10 65.5 10 62Z"/>` +
    `<g transform="translate(3.2 25) scale(.6)"><path class="c1" transform="rotate(-36 48 64)" d="${CARD}"/><path class="c3" transform="rotate(36 48 64)" d="${CARD}"/><path class="c2" transform="translate(0 -6)" d="${CARD}"/>` +
    `<rect class="o" x="16" y="30" width="64" height="36" rx="9"/><rect class="st" x="20" y="34" width="56" height="28" rx="6"/><rect class="a" x="36" y="37" width="24" height="16" rx="7"/>` +
    `<path class="m" d="M41.8 44.4q1.7-2.4 3.4 0M50.8 44.4q1.7-2.4 3.4 0"/><path class="m" d="M45.5 47.5q2.5 2 5 0"/></g>` +
    `<rect class="f3" x="3.5" y="3.5" width="19" height="10" rx="2.5"/><text class="t ti" style="font-size:5.6px" x="13" y="10.6">ME</text>`);

  S.scene('stale-app', {
    rest: T.rest, still: T.rest + 20, gap: GAP, strip: [300, 900, 1500, 2300, 3000, 3700, 4700, 5900],
    build(ctx) {
      const { L, C, rng, tl } = ctx, k = L.k, W = L.W;
      const x0 = L.wide ? L.free.x : 0, fw = W - x0, fy = L.floor;
      const face = (m, more) => Object.assign({}, M[m], more);
      const span = (a, b) => a + rng() * (b - a);
      const look = L.wide ? { lx: -1.8, ly: 0.3 } : { lx: -0.4, ly: 2 };
      const tall = !L.wide && fy / k > 380; // the phone: the board stands on stilts and fills the height
      const s = tall ? clamp((fy / k - 150) / 136, 1.5, 2.1) : clamp((fy / k - 60) / 122, 1.1, 1.5), legs = tall ? 44 : 30, bk = k * s;
      const bx = x0 + (L.wide || tall ? 0.34 : 0.38) * fw, faceTop = fy - (legs + FH + 4) * bk, edge = bx + (FW / 2 + 4) * bk;
      const sy0 = (i) => faceTop + (i + 0.5) * SH * bk;
      const wx = edge + 18 * k, wy = fy - 28 * k, hx = wx + 49 * k, py = faceTop + 8 * bk, lb = (wy - py) / k; // the wheel, the Buddy, the pulley and the belt between
      const sag = (tall ? 90 : L.wide ? 34 : 22) * k, bun = (t) => ({ x: -30 + (W + 60) * t, y: 26 * k - 12 * k * t + sag * 4 * t * (1 - t) });
      const GLOW = ctx.dark ? 0.95 : 0.75;

      // ---- the world: a slatted bill board, the wheel that turns it over, bunting for the new season
      ctx.bg(P.floor(fy));
      const bunt = ctx.add(P.bunting(W, L.H, -30, 26 * k, W + 30, 14 * k, sag, Math.round(W / (17 * k)), 10 * k), { x: W / 2, y: 0, z: 1 });
      const glow = ctx.add(P.glow(k, 70 * s, 'g3', 0.5), { x: bx, y: faceTop + FH / 2 * bk, z: 1, o: 0 });
      ctx.add(P.mk(k, 16, 28, 8, 28, '<path class="fat" d="M8 0V27.2"/><path class="thin" d="M2 27.2h12"/>'), { x: wx, y: fy, z: 2 });
      const belt = ctx.add(P.mk(k, 20, lb, 10, lb, `<path class="fat" d="M-7 3H10"/><path class="thin dash" data-belt d="M3 ${lb}L7 3A3 3 0 0 1 13 3L17 ${lb}"/><circle class="fl n" cx="10" cy="3" r="1.6"/>`), { x: wx, y: wy, z: 2 });
      ctx.add(P.bill(bk, FW, FH, legs), { x: bx, y: fy, z: 3 });
      const faces = [P.billFace(bk, FW, FH, false), P.billFace(bk, FW, FH, true), meFace(bk)];
      const slice = (f, i) => ({ html: f.html.replace(`viewBox="0 0 ${FW} ${FH}"`, `viewBox="0 ${i * SH} ${FW} ${SH}"`), w: FW * bk, h: SH * bk, ox: FW * bk / 2, oy: SH * bk / 2 });
      const slat = []; // slat[i] = its three faces: old, new, me. The old face's own v is that slat's offset.
      for (let i = 0; i < N; i++) slat.push(faces.map((f, n) => ctx.add(slice(f, i), { x: bx, y: sy0(i), z: 4, css: 'overflow:hidden', pose: n ? { sy: 0.01, o: 0 } : {} })));
      let seams = ''; for (let i = 1; i < N; i++) seams += `M0 ${i * SH}H${FW}`;
      ctx.add(P.mk(bk, FW, FH, FW / 2, 0, `<path class="thin dim" d="${seams}"/>`), { x: bx, y: faceTop, z: 4 });
      const wheel = ctx.add(P.wheel(k, R), { x: wx, y: wy, z: 6 }); // in front of the Buddy: the hand goes round behind it, the knob stays on top
      const knob = ctx.add(P.mk(k, 7, 7, 3.5, 3.5, '<circle class="f3" cx="3.5" cy="3.5" r="2.8"/>'), { x: wx, y: wy, z: 6 });
      const flag = ctx.add(P.mk(k, 12, 12, 6, 0, '<path class="fr" d="M.75 .75h10.5L6 11.25Z"/>'), { z: 6, o: 0 });
      const val = (v) => ctx.add({ html: '', w: 0, h: 0 }, { pose: { v } });
      const tv = val(0), gv = val(0), cv = val(0); // turns of the wheel, the Buddy's grip on it, and the wheel's own turns when it is off its post
      const b = ctx.buddy({ z: 5, pose: { legs: 1, sh: 1, attn: 0.5, o: 0 } });
      const fx = ctx.fx(7, CAP);
      const PUMP = 2 * k, kx0 = wx + R * k * sin(OFF * RAD), ky0 = wy - R * k * cos(OFF * RAD), hx1 = hx + sin(OFF * RAD) * PUMP;
      const home = Object.assign({ x: hx, y: fy, rot: 0, s: 1, sx: 1, sy: 1, lean: 0, fan: 0, o: 1, legs: 1, sh: 1, l1: 0, l2: 0, ex: 0, ask: 0, sweat: 0, tear: 0,
        a1: Math.atan2(kx0 - hx1, fy - 8 * k - ky0) / RAD, a2: 4, a3: 46, r1: Math.hypot(kx0 - hx1, fy - 8 * k - ky0) / k - 52, r2: -2, r3: 5 }, face('hopeful'), look);
      const toward = (x, y) => Math.atan2(x - hx, fy - 8 * k - y) / RAD; // the angle an arm takes to point there from home
      const twinkle = (x, y, n) => { for (let i = 0; i < n; i++) fx.emit({ k: 'spark', x: x + span(-6, 6) * k, y: y + span(-6, 6) * k, vx: span(-0.2, 0.2), vy: span(-0.3, -0.05), g: 0.0006, life: 620, sz: 2.2 * k, c: C.gold, fout: 260 }); };
      const puff = (x, y, n) => { for (let i = 0; i < n; i++) fx.emit({ k: 'puff', x: x + span(-8, 8) * k, y: y + span(-3, 3) * k, vx: span(-0.05, 0.05), vy: span(-0.05, -0.01), life: span(500, 900), sz: span(3, 6) * k, c: C.line, a: 0.3, fout: 400 }); };
      const FOIL = [C.teal, C.violet, C.gold, C.rose];
      const confetti = (n) => { for (let i = 0; i < n; i++) fx.emit({ k: 'pass', x: bx + span(-30, 30) * bk, y: faceTop + span(-4, 12) * bk, vx: span(-0.24, 0.24), vy: span(-0.52, -0.2), g: 0.0011, r: span(0, 360), vr: span(-0.5, 0.5), life: span(950, 1500), sz: span(5, 8) * k, c: FOIL[i % 4], fout: 320 }); };

      // ---- the story: it goes over, and it comes straight back
      tl.seq(tv, T.self).to({ v: 0.5 }, 420, E.back) // half a turn by itself: one slat of this season's
        .at(T.crank).to({ v: FULL }, T.full - T.crank, E.io) // all the way over
        .at(T.back).to({ v: 0.86 }, 640, E.in).to({ v: 1 }, 200, E.settle) // and back, the moment nobody holds it
        .at(T.again).to({ v: 2 }, 560, E.io).to({ v: 2.12 }, 120, E.io).to({ v: 2.04 }, 60, E.io).to({ v: 2.1 }, 60, E.io) // again, and this time it holds on
        .at(T.slip).to({ v: 0.93 }, 300, E.in).to({ v: 1 }, 260, E.settle);
      tl.seq(gv, T.grab - 40).to({ v: 1 }, 200, E.io).at(T.cheer - 20).to({ v: 0 }, 140, E.out).at(T.again - 150).to({ v: 1 }, 200, E.io);
      tl.seq(b, 0).set(Object.assign({ x: hx + 84 * k, y: fy, o: 1 }, POSE.neutral, face('neutral', { lx: -2.2, ly: -1.4 }), { lean: 3 }))
        .to({ x: hx }, 540, E.out) // strolls up to last season's bill
        .at(T.self + 170).to(Object.assign({}, face('startled', { lx: -2.4, ly: -2 }), { ex: 1, sy: 1.07, sx: 0.95, lean: -5 }), 110, E.out).to({ sy: 1, sx: 1 }, 220, E.settle) // a slat went over by itself
        .at(T.self + 440).to(Object.assign({}, face('aha', { lx: -2.6, ly: 0.2 }), { ex: 0, lean: 4 }), 160, E.io) // the wheel did that
        .at(T.grab - 110).to(Object.assign({}, POSE.squash, { a1: -44, r1: 4 }), 110, E.antic).to(Object.assign({}, face('determined', { lx: -2.3, ly: -1.5 }), { sx: 1, sy: 1, lean: 6, a3: 30, r3: 3 }), 200, E.out) // hand on
        .at(T.crank + 650).to(face('happy', { lx: -2.1, ly: -2 }), 200, E.io) // it is going over
        .at(T.cheer).to(Object.assign({}, POSE.squash, POSE.tuck, { lean: 0 }), 150, E.antic).ov(Object.assign({}, POSE.stretch, POSE.up, face('happy', look)), 110, E.out).arc({ y: fy }, 440, 26 * k, E.io) // done!
        .to(Object.assign({}, POSE.squash, { a1: -40, a3: 40 }), 90, E.out).to({ sx: 1, sy: 1 }, 200, E.spring)
        .at(T.back + 420).to(Object.assign({}, face('startled', { lx: -2.4, ly: -1.3 }), { ex: 1, lean: -4, a1: -24, a3: 24, r1: 0, r2: 0, r3: 0 }), 110, E.whip).wait(100) // ...it went back
        .to(Object.assign({}, face('flat', { lx: -2.4, ly: -0.8 }), { ex: 0, lean: 0 }), 160, E.io)
        .at(T.again - 60).to(Object.assign({}, POSE.squash, face('determined', { lx: -2.4, ly: -0.6 }), { a3: 26 }), 110, E.antic).to({ sx: 1, sy: 1, lean: 7 }, 180, E.out) // right
        .at(T.again + 560).to(Object.assign({}, face('wince', { lx: -2.3, ly: -0.6 }), { sweat: 1, lean: 9, sy: 0.95, sx: 1.04 }), 200, E.io) // holding it. Holding it.
        .at(T.slip + 40).to(Object.assign({}, face('startled', { lx: -2.4, ly: -0.4 }), { lean: -3, sy: 1.04, sx: 0.97, sweat: 0 }), 110, E.out).to({ sy: 1, sx: 1 }, 130, E.settle) // and round it goes, hand and all
        .at(T.you).to(Object.assign({}, face('hopeful', look), { lean: 0, sy: 0.97, sx: 1.02 }), 220, E.io).ov({ a2: 4, a3: 46, r2: -2, r3: 5, sy: 1, sx: 1 }, 240, E.back).to(home, 100, E.io); // one hand on the wheel: yours is the other

      const drop = (g, at) => g.seq(gv, at).to({ v: 0 }, 150, E.out);
      const take = (g, at) => g.seq(gv, at).to({ v: 1 }, 220, E.io);
      const goHome = (g, q, ms) => { q.to(Object.assign({ x: hx, y: fy, rot: 0, s: 1, sx: 1, sy: 1, lean: 0, l1: 0, l2: 0, legs: 1, sh: 1, tear: 0, sweat: 0, ex: 0 }, POSE.neutral, face('neutral', { lx: -2.4, ly: 0.2 })), ms || 900, E.io); take(g, q.t - 140); return q.to(home, 320, E.io); };
      const jump = (q, to, ms, up) => q.to(Object.assign({}, POSE.squash, POSE.tuck), 200, E.antic).ov(Object.assign({}, POSE.stretch, POSE.up), 110, E.out).arc(to, ms, up * k, E.io);
      const flip = (g, i, at, to, ms) => g.seq(slat[i][0], at).to({ v: to }, ms || 220, E.io);
      const wind = (q, n) => { for (let i = 0; i < n; i++) q.to({ a3: 46, r3: 9 }, 140, E.io).to({ a3: 60, r3: 1 }, 140, E.io).to({ a3: 42, r3: -6 }, 140, E.io).to({ a3: 26, r3: 2 }, 140, E.io); return q.to({ a3: 36, r3: 4 }, 140, E.io); }; // round and round, with the free arm
      let bT = -1e9;
      const pool = [
        { name: 'crank', fn(g) { // this time it holds. For exactly as long as the Buddy does.
          const q = g.seq(b, 0).to(Object.assign({}, POSE.squash, face('determined', { lx: -2.3, ly: -1.4 }), { a3: 28, r3: 2 }), 200, E.antic).to({ sx: 1, sy: 1, lean: 6 }, 200, E.out);
          const w = g.seq(tv, 300).to({ v: 2.94 }, 1250, E.io);
          for (let i = 0; i < 4; i++) w.to({ v: 2.9 }, 190, E.io).to({ v: 2.98 }, 190, E.io); // ...as long as nobody lets go
          w.to({ v: 1 }, 760, E.in).to({ v: 0.92 }, 100, E.out).to({ v: 1 }, 260, E.settle); // and it has the Buddy
          q.at(1100).to(face('happy', { lx: -2.1, ly: -2 }), 200, E.io)
            .at(1650).to(Object.assign({}, face('proud', look), { lean: -3, a3: 58, r3: 8 }), 260, E.back) // there. Fixed it.
            .at(2300).to(Object.assign({}, face('worried', look), { sweat: 1, sy: 0.96, sx: 1.03, lean: 4 }), 240, E.io) // any time now
            .at(2850).to(Object.assign({}, face('wince', { lx: -2.3, ly: -0.5 }), { lean: 10, a3: 30, r3: 0 }), 180, E.io)
            .at(3090).to(Object.assign({}, face('startled', { lx: -2.4, ly: -0.2 }), { ex: 1, sweat: 0, sy: 1.05, sx: 0.96, lean: 0 }), 110, E.out)
            .to({ rot: -7 }, 170, E.io).to({ rot: 6 }, 180, E.io).to({ rot: -5 }, 180, E.io).to({ rot: 3, ex: 0 }, 170, E.io) // round with it
            .to(Object.assign({}, face('wince', { lx: 0, ly: 0 }), { rot: 0, sy: 1, sx: 1 }), 200, E.settle)
            .to({ lx: 2, ly: -1.4, rot: 3 }, 170, E.io).to({ lx: 0, ly: 2, rot: 0 }, 170, E.io).to({ lx: -2, ly: -1.4, rot: -3 }, 170, E.io).to({ lx: 1.6, ly: 1.4, rot: 2 }, 170, E.io).to({ lx: 0, ly: 0, rot: 0 }, 200, E.io) // the page is still going round
            .wait(220).to(face('sheepish', look), 220, E.io).wait(620).to(home, 320, E.io);
        } },
        { name: 'tease', fn(g) { // hands off, and the board starts doing it by itself. Only when nobody is looking.
          drop(g, 0);
          const q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('neutral', look)), 300, E.io);
          let t = 500;
          for (const i of [3, 5]) {
            flip(g, i, t, 1, 240);
            q.at(t + 210).to(Object.assign({}, face('startled', { lx: -2.4, ly: i === 5 ? -0.3 : -1.6 }), { ex: 1, lean: -3 }), 110, E.out)
              .to(Object.assign({}, face('aha', { lx: -2.4, ly: i === 5 ? -0.3 : -1.6 }), { ex: 0, a1: toward(bx + 32 * bk, sy0(i)), r1: 9, a2: -10, lean: 6 }), 200, E.back); // that one!
            flip(g, i, q.t - 50, 0, 160); // which one?
            q.wait(260).to(Object.assign({}, face('squint', { lx: -2.4, ly: i === 5 ? -0.3 : -1.6 }), { r1: 1, lean: 2 }), 200, E.io);
            t = q.t + 160;
          }
          q.to(Object.assign({}, POSE.shrug, face('flat', look), { lean: 0 }), 300, E.back).wait(300); // you see what I have to work with
          const t1 = q.t;
          for (let i = 2; i < N; i++) flip(g, i, t1 + (i - 2) * 80, 1, 240); // behind its back: all of it
          q.wait(640).to({ lx: -1.2 }, 140, E.io).to({ lx: look.lx }, 140, E.io).wait(330); // is it brighter in here
          const t2 = q.t;
          for (let i = 2; i < N; i++) flip(g, i, t2 - 40 + (N - 1 - i) * 30, 0, 170);
          q.to(Object.assign({}, POSE.neutral, face('startled', { lx: -2.4, ly: -1.6 }), { ex: 1, lean: -4 }), 120, E.whip).wait(520) // round. Old. All of it.
            .to(Object.assign({}, face('flat', { eo: 0.6, lx: -2.4, ly: -1.2 }), { ex: 0, lean: 0 }), 240, E.io).wait(520)
            .to(face('pleading', look), 240, E.io).wait(700); // you saw it
          goHome(g, q, 300);
        } },
        { name: 'wheel', fn(g) { // one good pull and the wheel has had enough. Off its post, out of one side of the page, back in at the other.
          const fl = fy - (R + 1) * k, stop = L.wide ? x0 + 44 * k : 46 * k;
          const q = g.seq(b, 0).to(Object.assign({}, POSE.squash, face('determined', { lx: -2.3, ly: -1.2 }), { a3: 28 }), 190, E.antic).to({ sx: 1, sy: 1, lean: 7 }, 200, E.out);
          g.seq(tv, 240).to({ v: 2 }, 380, E.back).at(700).to({ v: 0 }, 700, E.in); // the board lets go of everything
          g.seq(cv, 700).to({ v: 2 }, 700, E.in).at(3350).set({ v: 0 });
          drop(g, 600);
          g.call(640, () => puff(wx, wy, 4));
          const w = g.seq(wheel, 640).arc({ x: wx - 24 * k, y: fl }, 440, 24 * k, E.io).arc({ x: wx - 34 * k }, 240, 7 * k, E.io).wait(420) // off, down, and a look back
            .to({ x: -34 * k }, 1500, E.in) // under the board and away
            .at(3700).set({ x: W + 34 * k }).to({ x: stop + 50 * k }, 1300, E.io) // all the way round the page
            .to({ x: stop + 60 * k }, 220, E.out).wait(520)
            .to({ x: wx - 20 * k }, 850, E.io).arc({ x: wx, y: wy }, 400, 18 * k, E.io); // and back up where it belongs
          g.call(w.t - 30, () => puff(wx, wy + 4 * k, 3));
          q.at(660).to(Object.assign({}, face('startled', { lx: -2.5, ly: 0.6 }), { ex: 1, lean: -5, a1: -50, r1: 6, sy: 1.06, sx: 0.96 }), 110, E.out).to({ sy: 1, sx: 1, lx: -2.6, ly: 1.8 }, 260, E.settle) // out of its hand
            .to(Object.assign({}, face('worried', { lx: -2.6, ly: 1.9 }), { ex: 0, a1: -30, r1: 0, lean: 4 }), 240, E.io)
            .at(1800).to(Object.assign({}, face('pleading', { lx: -2.6, ly: 1.6 }), { a1: -62, r1: 10, a2: -30, r2: 4, lean: 9 }), 220, E.back) // no no no
            .to({ x: stop }, 1450, E.io) // after it
            .to(Object.assign({}, face('worried', { lx: -2.6, ly: 0.8 }), { lean: 10, a1: -70, r1: 8 }), 220, E.io).wait(380) // gone
            .to(Object.assign({}, POSE.droop, face('sad', { lx: -2.4, ly: 1.2 }), { lean: 3 }), 320, E.heavy)
            .at(5000).to(Object.assign({}, POSE.stretch, POSE.up, face('startled', { lx: 2.5, ly: 1.2 }), { ex: 1, lean: 0 }), 100, E.out).arc({ y: fy }, 300, 12 * k, E.io) // !
            .to(Object.assign({}, POSE.squash, face('happy', { lx: 2.5, ly: 1.4 }), { ex: 0, a1: -18, a3: 18, r1: 0, r2: 0, r3: 0 }), 90, E.out).to({ sx: 1, sy: 1 }, 240, E.spring).wait(260) // you came back
            .to(Object.assign({ x: hx, lean: 0 }, POSE.neutral, face('happy', { lx: -2.4, ly: 0.2 })), 1150, E.io); // and follows it home
          take(g, q.t - 100);
          g.seq(tv, q.t + 160).to({ v: 1.06 }, 480, E.io).to({ v: 1 }, 220, E.settle);
          q.to(Object.assign({}, face('determined', { lx: -2.3, ly: -1.4 }), { lean: 6 }), 200, E.io).wait(480).to(home, 320, E.io);
        } },
        { name: 'flag', fn(g) { // a gust along the bunting. One flag lets go and lands point up: a party hat.
          const a = bun((hx + 56 * k) / (W + 60)), head = { x: hx1, y: fy - 41.5 * k };
          g.seq(bunt, 0).to({ r: 1.5 }, 420, E.io).to({ r: -1.2 }, 520, E.io).to({ r: 0.7 }, 520, E.io).to({ r: 0 }, 600, E.settle);
          const f = g.seq(flag, 420).set({ x: a.x, y: a.y + 3 * k, r: 0, o: 1, v: 0 }).par({ x: hx - 16 * k, r: 70 }, 700, E.io).par({ x: hx + 14 * k, r: 130 }, 700, E.io, 700).par({ x: head.x, r: 180 }, 600, E.io, 1400).to({ y: head.y }, 2000, E.io).set({ v: 1 });
          const q = g.seq(b, 200).to(face('curious', { lx: 0.8, ly: -2.6 }), 240, E.io).wait(500).to({ lx: -0.8 }, 600, E.io).to({ lx: 0.9 }, 600, E.io).to({ lx: 0.1 }, 280, E.io) // watches it all the way down
            .to(Object.assign({}, POSE.squash, face('startled', { lx: 0, ly: -2.6 }), { ex: 1 }), 90, E.out).to({ sx: 1, sy: 1 }, 260, E.spring) // onto its head
            .to(Object.assign({}, face('proud', look), { ex: 0, a3: 60, r3: 8, lean: -3 }), 260, E.back).wait(520); // well. It is a party now.
          const t1 = q.t;
          g.seq(tv, t1).to({ v: 2 }, 520, E.io).wait(260).to({ v: 0.92 }, 520, E.in).to({ v: 1 }, 240, E.settle); // a turn for the occasion
          g.call(t1 + 380, () => { bT = now; });
          f.at(t1 + 1250).set({ v: 0, x: head.x, y: head.y, r: 180 }).arc({ x: hx + 48 * k, y: fy - 2 * k, r: 285 }, 620, 10 * k, E.io).wait(520).to({ o: 0 }, 300, E.in); // the jolt has the hat off
          q.to(Object.assign({}, face('happy', { lx: -2.2, ly: -1.8 }), { a3: 40, r3: 4, lean: 5 }), 200, E.io)
            .at(t1 + 1330).to(Object.assign({}, face('startled', { lx: 2.2, ly: 1 }), { ex: 1, lean: -3 }), 110, E.out).to({ lx: 2.5, ly: 2.2, ex: 0 }, 420, E.io)
            .to(Object.assign({}, face('sad', { lx: 2.5, ly: 2.2 }), { a3: 26, r3: 0 }), 260, E.heavy).wait(420).to({ lx: look.lx, ly: look.ly }, 220, E.io).wait(300).to(home, 320, E.io);
        } },
        { name: 'point', fn(g) { // it can only hold the wheel. The button is yours.
          drop(g, 0);
          let q;
          if (L.wide) {
            q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('neutral', { lx: -2.4, ly: 0.4 })), 260, E.io).to({ x: x0 + 46 * k }, 1300, E.io) // over to the card
              .to(Object.assign({}, face('hopeful', { lx: -2.6, ly: 0.2 }), { lean: 8 }), 200, E.io).ov({ a1: -80, r1: 10, a2: -54, r2: 2 }, 240, E.back).wait(360) // that one. The button.
              .to(face('hopeful', { lx: 0, ly: 0.6 }), 200, E.io);
          } else {
            q = g.seq(b, 0).to(Object.assign({}, POSE.neutral, face('hopeful', { lx: 0, ly: 2.2 }), { s: 1.12 }), 420, E.io) // down to the front
              .to({ sy: 0.93, sx: 1.05 }, 150, E.io).to({ sy: 1.02, sx: 0.99 }, 150, E.io).to({ sy: 0.93, sx: 1.05 }, 150, E.io).to({ sy: 1, sx: 1 }, 170, E.io) // that one, down there
              .to(face('hopeful', { lx: 0, ly: 0.4 }), 200, E.io);
          }
          g.seq(tv, q.t + 200).to({ v: 1.1 }, 160, E.io).to({ v: 0.95 }, 160, E.io).to({ v: 1.08 }, 160, E.io).to({ v: 1 }, 260, E.settle).wait(300).to({ v: 1.08 }, 160, E.io).to({ v: 1 }, 260, E.settle); // the knob, behind it: or me
          wind(q, 2).to(Object.assign({}, face('curious', { lx: 2.5, ly: -0.3 }), { lean: -4 }), 220, E.io).wait(380) // ...or that
            .to(face('happy', look), 220, E.io).to({ sy: 0.94, sx: 1.04 }, 140, E.io).to({ sy: 1, sx: 1 }, 180, E.io).wait(360);
          goHome(g, q, L.wide ? 1300 : 420);
        } },
        { name: 'wave', fn(g) { // the board does a wave. The Buddy knows this one.
          const pulse = (i, at, hold) => g.seq(slat[i][0], at).to({ v: 1 }, 200, E.io).wait(hold || 140).to({ v: 0 }, 200, E.io);
          const arms = (q, o) => { for (let j = 0; j < 3; j++) q.par({ ['r' + o[j]]: 14 }, 170, E.out, j * 130).par({ ['r' + o[j]]: 0 }, 240, E.io, j * 130 + 170); return q.to({ lean: o[0] === 1 ? -4 : 4 }, 330, E.io).to({ lean: 0 }, 340, E.io); };
          for (let i = 2; i < N; i++) pulse(i, 300 + (i - 2) * 120); // down the board
          drop(g, 1150);
          const q = g.seq(b, 380).to(Object.assign({}, face('curious', { lx: -2.3, ly: -1.5 }), { lean: 3 }), 220, E.io).to({ ly: 0.2 }, 520, E.io)
            .to(Object.assign({}, POSE.neutral, face('happy', { lx: -2.3, ly: -0.4 }), { lean: 0 }), 300, E.io);
          arms(q, [1, 2, 3]); // and along the Buddy
          const t1 = q.t + 120;
          for (let i = N - 1; i > 1; i--) pulse(i, t1 + (N - 1 - i) * 120); // back up it
          q.at(t1).to({ ly: -1.6 }, 700, E.io).wait(200);
          arms(q, [3, 2, 1]);
          q.to(Object.assign({}, POSE.squash, POSE.tuck, face('happy', look)), 200, E.antic);
          const t2 = q.t;
          for (let i = 2; i < N; i++) pulse(i, t2 - 60, 900); // everybody
          g.call(t2 + 160, () => { bT = now; });
          q.ov(Object.assign({}, POSE.stretch, POSE.up), 110, E.out).arc({ y: fy }, 520, 30 * k, E.io).to(Object.assign({}, POSE.squash, { a1: -44, a3: 44 }), 90, E.out).to({ sx: 1, sy: 1 }, 260, E.spring).wait(520);
          goHome(g, q, 300);
        } },
      ];
      // Taps on the set: the wheel takes a turn and comes back, a slat shows its other side, the bunting hops.
      let now = 0, want = null, tapAt = -1e9, tapX = 0, tapY = 0, wT = -1e9, full = 0, last = 0, pump = 0;
      const sT = [], sD = [], sV = [], was = [];
      for (let i = 0; i < N; i++) { sT.push(-1e9); sD.push(1); sV.push(0); was.push(0); }
      const seen = (x, y) => { tapAt = now; tapX = x; tapY = y; };
      const live = () => now > T.rest;
      const hits = [{ r: 17 * k, at: () => (live() ? { x: wheel.p.x, y: wheel.p.y } : null), fn(x, y) { wT = now; seen(x, y); } }];
      for (let i = 0; i < N; i++) for (const d of [-21, 0, 21]) hits.push({ r: 11 * bk, at: () => (live() ? { x: bx + d * bk, y: sy0(i) } : null), fn(x, y) { if (now - sT[i] > 760) { sT[i] = now; sD[i] = sV[i] < 0.5 ? 1 : -1; } seen(x, y); } });
      for (const u of [0.14, 0.32, 0.5, 0.68, 0.86]) { const p = bun(u); hits.push({ r: 24 * k, at: () => (live() ? { x: p.x, y: p.y + 5 * k } : null), fn(x, y) { bT = now; seen(x, y); } }); }
      P.taps(ctx, hits);
      // Taps on the Buddy: a flick of the wheel. Every third tap it cranks too hard, straight past this season's bill.
      const spin = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.squash, face('determined', { lx: -2.4, ly: -0.4 }), { a3: 26 }), 130, E.antic).to({ sx: 1, sy: 1, lean: 6 }, 160, E.out);
        g.seq(tv, 130).to({ v: 2.7 }, 640, E.out).to({ v: 0.94 }, 900, E.io).to({ v: 1 }, 240, E.settle);
        drop(g, 330);
        q.at(380).to(Object.assign({}, POSE.neutral, face('hopeful', { lx: -2.3, ly: -1.5 }), { a1: -40, r1: 6, lean: 2 }), 240, E.back).wait(360) // go on, go on
          .to(face('flat', { lx: -2.3, ly: -1 }), 240, E.io).wait(380) // and back it comes
          .to(Object.assign({}, POSE.shrug, face('sheepish', look), { lean: 0 }), 280, E.back).wait(420);
        goHome(g, q, 260);
      };
      const star = (g) => {
        const q = g.seq(b, 0).to(Object.assign({}, POSE.squash, face('determined', { lx: -2.3, ly: -1.2 }), { a3: 26 }), 150, E.antic).to({ sx: 1, sy: 1, lean: 8 }, 160, E.out);
        g.seq(tv, 150).to({ v: FULL + ME }, 1900, E.io).at(4100).to({ v: 0.95 }, 1100, E.io).to({ v: 1 }, 240, E.settle);
        g.call(2000, () => twinkle(bx, faceTop + 30 * bk, 6));
        q.at(1300).to(face('worried', { lx: -2.3, ly: -1.6 }), 200, E.io) // that is not this season's
          .at(2050).to(Object.assign({}, face('startled', { lx: -2.3, ly: -1.5 }), { ex: 1, lean: -5, sy: 1.06, sx: 0.96 }), 110, E.out).to({ sy: 1, sx: 1 }, 240, E.settle).wait(360) // that is...
          .to(Object.assign({}, face('sheepish', look), { ex: 0, lean: 0, a3: 30, r3: 0 }), 260, E.io).wait(900) // me
          .at(4040).to(Object.assign({}, face('sheepish', { lx: 2.3, ly: -1.6 }), { lean: 5 }), 220, E.io).wait(1000) // nothing to see
          .to({ lx: look.lx, ly: look.ly }, 220, E.io).wait(260).to(home, 320, E.io);
      };
      const aim = (X, Y, g) => { // arm 1 to a stage point: the inverse of the rig's own arm placement
        const p = b.p, kk = k * p.s, a = p.rot * RAD, ex = X - p.x, ey = Y - p.y, dx = ex * cos(a) + ey * sin(a), dy = -ex * sin(a) + ey * cos(a);
        const ys = dy / kk + 72 - (b._off || 0), xs = 48 + dx / kk - (ys - 66) * Math.tan(p.lean * RAD), ux = 48 + (xs - 48) / p.sx, uy = 66 + (ys - 66) / p.sy;
        p.a1 = lerp(p.a1, Math.atan2(ux - 48, 64 - uy) / RAD - p.fan, g);
        p.r1 = lerp(p.r1, clamp(Math.hypot(ux - 48, 64 - uy) - 52, -12, 10), g);
      };
      return {
        pool, extra: [{ name: 'spin', fn: spin }, { name: 'star', fn: star }],
        frame(t, dt, gu) {
          now = t;
          let tap = 0;
          { const u = (t - wT) / 1300; if (u > 0 && u < 1) tap = 0.75 * (u < 0.35 ? E.out(u / 0.35) : 1 - E.io((u - 0.35) / 0.65)); }
          const turn = tv.p.v + tap;
          let nf = 0;
          for (let i = 0; i < N; i++) { // 0 old, 1 new, 2 me; each slat turns on its own axis
            let fl = 0;
            { const u = (t - sT[i]) / 760; if (u > 0 && u < 1) fl = sD[i] * clamp(sin(u * Math.PI) * 1.7, 0, 1); }
            const v = clamp(clamp(turn / FULL * N - i, 0, 1) + clamp((turn - FULL) / ME * N - i, 0, 1) + slat[i][0].p.v + fl, 0, 2);
            const a = Math.min(1, Math.floor(v)), c = cos((v - a) * Math.PI);
            for (let n = 0; n < 3; n++) { const sy = n === a ? Math.max(c, 0) : n === a + 1 ? Math.max(-c, 0) : 0, p = slat[i][n].p; p.sy = Math.max(sy, 0.01); p.o = sy > 0.02 ? 1 : 0; }
            if (dt > 0 && was[i] < 0.5 && v >= 0.5 && v < 1.2) fx.emit({ k: 'spark', x: bx + span(-24, 24) * bk, y: sy0(i), vx: span(-0.08, 0.08), vy: span(-0.16, -0.04), g: 0.0004, life: 480, sz: 2.4 * k, c: C.gold, fout: 240 });
            was[i] = sV[i] = v;
            nf += v > 1 ? 2 - v : v;
          }
          nf /= N;
          glow.p.o = GLOW * Math.pow(nf, 1.4);
          if (dt > 0 && nf > 0.985 && full <= 0.985) { confetti(16); bT = t; } // the whole bill is this season's
          full = nf;
          bunt.p.r += sin(t / 1700) * 0.45 + clamp((nf - 0.6) / 0.4, 0, 1) * sin(t / 230) * 0.8;
          { const u = (t - bT) / 640; if (u > 0 && u < 1) bunt.p.y -= sin(u * Math.PI * 3) * 7 * k * (1 - u); }
          wheel.p.r += (turn + cv.p.v) * 360 + OFF + (wheel.p.x - wx) / (R * k) / RAD; // off its post it rolls
          belt.attr('[data-belt]', 'stroke-dashoffset', Math.round((((turn * 72) % 12) + 12) % 12 * 10) / 10);
          const ang = wheel.p.r * RAD, kx = wheel.p.x + R * k * sin(ang), ky = wheel.p.y - R * k * cos(ang);
          knob.p.x = kx; knob.p.y = ky;
          const g = gv.p.v, sp = dt > 0 ? clamp(Math.abs(turn - last) / dt * 500, 0, 1) : 0;
          last = turn; pump = dt > 0 ? pump + (sp - pump) * Math.min(1, dt / 120) : 0;
          if (g > 0.002) { // a hand on the knob: the arm goes where the knob goes and the body pumps with it
            b.p.x += g * sin(ang) * PUMP;
            b.p.sy *= 1 + 0.04 * g * pump * cos(ang);
            b.p.a3 += g * pump * 9 * sin(ang + 0.7); b.p.a2 += g * pump * 6 * sin(ang + 0.35);
            aim(kx, ky, g);
            b.p.ov = 1 - g;
          }
          if (flag.p.v > 0.5) { const h = b.at(48, 30.5); flag.p.x = h.x + 35.5 * k * Math.tan(b.p.lean * RAD); flag.p.y = h.y; flag.p.r = 180 + b.p.rot; } // worn
          { const u = (t - tapAt) / 1100; if (u > 0 && u < 1 && gu < 0) { const w = sin(Math.min(1, u * 4) * Math.PI / 2) * (u > 0.7 ? (1 - u) / 0.3 : 1), c = b.at(48, 44), d = Math.hypot(tapX - c.x, tapY - c.y) || 1; b.p.lx = lerp(b.p.lx, 2.6 * (tapX - c.x) / d, w); b.p.ly = lerp(b.p.ly, 2.6 * (tapY - c.y) / d, w); } }
        },
        poke(n) { if (want) { const w = want; want = null; return w; } return n % 3 === 0 ? 'star' : 'spin'; },
      };
    },
  });
})(ErrorStage);
