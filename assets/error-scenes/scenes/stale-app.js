/* stale-app: "Last season's bill". The board still shows the old poster; this season's peeks out behind it.
 * The Buddy cranks it all the way over, lets go to show you, and it winds straight back. A hand stays on the wheel with the reload arrow: the turn that holds is yours. */
(function (S) {
  'use strict';
  const { EASE: E, MOOD: M, POSE, props: P, lerp, clamp } = S;
  const sin = Math.sin, cos = Math.cos, RAD = Math.PI / 180;

  // ---- beats (ms from mount), pool: tune here
  const T = { peek: 520, see: 900, grab: 1240, crank: 1400, full: 2350, cheer: 2400, back: 2560, oops: 3020, you: 3800, rest: 4700 };
  const GAP = [5000, 9000];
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
    rest: T.rest, still: T.rest + 20, gap: GAP, strip: [300, 1000, 1500, 2000, 2600, 3100, 3600, 4700],
    build(ctx) {
      const { L, tl } = ctx, k = L.k, W = L.W;
      const x0 = L.wide ? L.free.x : 0, fw = W - x0, fy = L.floor;
      const face = (m, more) => Object.assign({}, M[m], more);
      const look = L.wide ? { lx: -1.8, ly: 0.3 } : { lx: -0.4, ly: 2 };
      const tall = !L.wide && fy / k > 380; // the phone: the board stands on stilts and fills the height
      const s = tall ? clamp((fy / k - 150) / 136, 1.5, 2.1) : clamp((fy / k - 60) / 122, 1.1, 1.5), legs = tall ? 44 : 30, bk = k * s;
      const bx = x0 + (L.wide || tall ? 0.34 : 0.38) * fw, faceTop = fy - (legs + FH + 4) * bk, edge = bx + (FW / 2 + 4) * bk;
      const sy0 = (i) => faceTop + (i + 0.5) * SH * bk;
      const wx = edge + 18 * k, wy = fy - 28 * k, hx = wx + 49 * k, py = faceTop + 8 * bk, lb = (wy - py) / k; // the wheel, the Buddy, the pulley and the belt between
      const sag = (tall ? 90 : L.wide ? 34 : 22) * k, bun = (t) => ({ x: -30 + (W + 60) * t, y: 26 * k - 12 * k * t + sag * 4 * t * (1 - t) });
      const GLOW = ctx.dark ? 0.55 : 0.32; // a warm wash behind the new bill, never a flare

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
      const tv = val(0), gv = val(0); // turns of the wheel, and the Buddy's grip on it
      const b = ctx.buddy({ z: 5, pose: { legs: 1, sh: 1, attn: 0.5, o: 0 } });
      const PUMP = 2 * k, kx0 = wx + R * k * sin(OFF * RAD), ky0 = wy - R * k * cos(OFF * RAD), hx1 = hx + sin(OFF * RAD) * PUMP;
      const home = Object.assign({ x: hx, y: fy, rot: 0, s: 1, sx: 1, sy: 1, lean: 0, fan: 0, o: 1, legs: 1, sh: 1, l1: 0, l2: 0, ex: 0, ask: 0, sweat: 0, tear: 0,
        a1: Math.atan2(kx0 - hx1, fy - 8 * k - ky0) / RAD, a2: 4, a3: 46, r1: Math.hypot(kx0 - hx1, fy - 8 * k - ky0) / k - 52, r2: -2, r3: 5 }, face('hopeful'), look);
      const toward = (x, y) => Math.atan2(x - hx, fy - 8 * k - y) / RAD; // the angle an arm takes to point there from home

      // ---- the story: this season's is right behind it. It goes over for the Buddy, and comes straight back the moment it lets go.
      tl.seq(tv, T.peek).to({ v: 1 }, 480, E.back) // two slats go over by themselves: the new bill, peeking
        .at(T.crank).to({ v: FULL }, T.full - T.crank, E.io) // all the way over
        .at(T.back).to({ v: 0.86 }, 600, E.in).to({ v: 1 }, 220, E.settle); // and back, the moment nobody holds it
      tl.seq(gv, T.grab - 40).to({ v: 1 }, 200, E.io).at(T.cheer - 30).to({ v: 0 }, 140, E.out).at(T.you + 60).to({ v: 1 }, 260, E.io);
      tl.seq(b, 0).set(Object.assign({ x: hx, y: fy, o: 1 }, POSE.neutral, face('neutral', { lx: -2.2, ly: -1.6 }), { lean: 2 }))
        .at(T.see).to(Object.assign({}, face('aha', { lx: -2.5, ly: -2.2 }), { lean: 5, sy: 1.05, sx: 0.97, a2: -6 }), 160, E.out).to({ sy: 1, sx: 1 }, 260, E.settle) // the eyes open on it: the new one
        .at(T.grab - 110).to(Object.assign({}, POSE.squash, { a1: -44, r1: 4 }), 110, E.antic).to(Object.assign({}, face('determined', { lx: -2.3, ly: -1.5 }), { sx: 1, sy: 1, lean: 6, a2: 0, a3: 30, r3: 3 }), 200, E.out) // hand on
        .at(T.crank + 520).to(face('happy', { lx: -2.1, ly: -2 }), 200, E.io) // it is going over
        .at(T.cheer).to(Object.assign({}, POSE.squash, POSE.tuck, { lean: 0 }), 110, E.antic).ov(Object.assign({}, POSE.stretch, POSE.up, face('happy', look)), 140, E.out).to({ sx: 1, sy: 1 }, 200, E.spring) // ta-da: for you
        .at(T.oops).to(Object.assign({}, face('startled', { lx: -2.4, ly: -1.3 }), { ex: 1, lean: -4, a1: -24, a3: 24, r1: 0, r2: 0, r3: 0 }), 110, E.whip).wait(120) // ...it went back
        .to(Object.assign({}, face('flat', { lx: -2.4, ly: -0.8 }), { ex: 0, lean: 0 }), 180, E.io)
        .at(T.you).to(Object.assign({}, face('hopeful', look), { lean: 0, sy: 0.97, sx: 1.02 }), 220, E.io).ov({ a2: 4, a3: 46, r2: -2, r3: 5, sy: 1, sx: 1 }, 240, E.back).to(home, 100, E.io); // one hand back on the wheel: the turn that holds is yours

      const drop = (g, at) => g.seq(gv, at).to({ v: 0 }, 150, E.out);
      const take = (g, at) => g.seq(gv, at).to({ v: 1 }, 220, E.io);
      const goHome = (g, q, ms) => { q.to(Object.assign({ x: hx, y: fy, rot: 0, s: 1, sx: 1, sy: 1, lean: 0, l1: 0, l2: 0, legs: 1, sh: 1, tear: 0, sweat: 0, ex: 0 }, POSE.neutral, face('neutral', { lx: -2.4, ly: 0.2 })), ms || 900, E.io); take(g, q.t - 140); return q.to(home, 320, E.io); };
      const flip = (g, i, at, to, ms) => g.seq(slat[i][0], at).to({ v: to }, ms || 220, E.io);
      const wind = (q, n) => { for (let i = 0; i < n; i++) q.to({ a3: 46, r3: 9 }, 140, E.io).to({ a3: 60, r3: 1 }, 140, E.io).to({ a3: 42, r3: -6 }, 140, E.io).to({ a3: 26, r3: 2 }, 140, E.io); return q.to({ a3: 36, r3: 4 }, 140, E.io); }; // round and round, with the free arm
      let bT = -1e9;
      const pool = [
        { name: 'crank', fn(g) { // this time it holds. For exactly as long as the Buddy does.
          const q = g.seq(b, 0).to(Object.assign({}, POSE.squash, face('determined', { lx: -2.3, ly: -1.4 }), { a3: 28, r3: 2 }), 200, E.antic).to({ sx: 1, sy: 1, lean: 6 }, 200, E.out);
          const w = g.seq(tv, 300).to({ v: 2.94 }, 1250, E.io);
          for (let i = 0; i < 3; i++) w.to({ v: 2.9 }, 190, E.io).to({ v: 2.98 }, 190, E.io); // ...as long as nobody lets go
          w.to({ v: 1 }, 760, E.in).to({ v: 0.92 }, 100, E.out).to({ v: 1 }, 260, E.settle); // and it has the Buddy
          q.at(1100).to(face('happy', { lx: -2.1, ly: -2 }), 200, E.io)
            .at(1650).to(Object.assign({}, face('proud', look), { lean: -3, a3: 58, r3: 8 }), 260, E.back) // there. Fixed it.
            .at(2250).to(Object.assign({}, face('worried', { lx: -2.3, ly: -1 }), { sweat: 1, sy: 0.96, sx: 1.03, lean: 5, a3: 34, r3: 2 }), 260, E.io) // any time now
            .at(2780).to(Object.assign({}, face('startled', { lx: -2.4, ly: -0.4 }), { ex: 1, sweat: 0, sy: 1.04, sx: 0.97, lean: -2 }), 110, E.out)
            .to({ rot: -6 }, 220, E.io).to({ rot: 0, ex: 0, sy: 1, sx: 1, lean: 0 }, 340, E.settle) // round it goes, hand and all
            .to(face('sheepish', look), 240, E.io).wait(900).to(home, 320, E.io);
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
            .to(Object.assign({}, POSE.shrug, face('sheepish', { lx: 2.5, ly: 2 }), { a3: 40, r3: 0, lean: 0 }), 280, E.back).wait(520).to({ lx: look.lx, ly: look.ly }, 220, E.io).wait(300).to(home, 320, E.io); // easy come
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
      let now = 0, tapAt = -1e9, tapX = 0, tapY = 0, wT = -1e9, full = 0, last = 0, pump = 0;
      const sT = [], sD = [], sV = [];
      for (let i = 0; i < N; i++) { sT.push(-1e9); sD.push(1); sV.push(0); }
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
            sV[i] = v;
            nf += v > 1 ? 2 - v : v;
          }
          nf /= N;
          glow.p.o = GLOW * Math.pow(nf, 1.4);
          if (dt > 0 && nf > 0.985 && full <= 0.985) bT = t; // the whole bill is this season's: the bunting hops
          full = nf;
          { const u = (t - bT) / 640; if (u > 0 && u < 1) bunt.p.y -= sin(u * Math.PI * 3) * 7 * k * (1 - u); }
          wheel.p.r += turn * 360 + OFF;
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
        poke(n) { return n % 3 === 0 ? 'star' : 'spin'; },
      };
    },
  });
})(ErrorStage);
