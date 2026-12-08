/* rig-ext-d.js: group D, the reactions (screen-mq-react, screen-lb-react).
 *   S.REACT_D        the act's length: every reaction reads in 1.5 s and ends on its held pose (the hold, the rapid-scan cut and the reduced still).
 *   S.reactD(ctx, o) the reaction scene: an acted cue, then a rotating loop while the screen stays (lively: the full pool; idle: a calm subset; off: the pose holds).
 * Cues: welcome, partial (a curious tilt, then a smaller welcome), goodbye, rest (ready), checking (busy), offline, sleep (Lobby: back soon), handoff, desk (S.reactScene, group A).
 * The verdict is the page's; nothing here delays or covers it. Props stay in the band; transform and opacity only. */
(function (S) {
  'use strict';
  const P = S.props, mk = P.mk, clamp = S.clamp;
  S.REACT_D = 1500;
  const TAU = Math.PI * 2;
  const STUB = 'M2 .75h13a1.25 1.25 0 0 1 1.25 1.25v1.6a1.4 1.4 0 0 0 0 2.8V8A1.25 1.25 0 0 1 15 9.25H2A1.25 1.25 0 0 1 .75 8V6.4a1.4 1.4 0 0 0 0-2.8V2A1.25 1.25 0 0 1 2 .75Z';
  // The #1434 loose plug, as a world prop that rides the inner card's tip (origin: the plug body's centre). Its cord hangs to the floor.
  P.plugD = (k) => mk(k, 16, 44, 8, 9.4, '<g transform="translate(-6 -26)"><path class="sk" d="M14 39.7c0 6 2.5 8.5 1 14s-2 9 0 14.5"/><path class="sk" d="M11.9 31.2v-3.4M16.1 31.2v-3.4"/><rect class="o" x="8.5" y="31.2" width="11" height="8.5" rx="2.5"/><ellipse class="o" cx="8.5" cy="35.9" rx="2" ry="2.55"/><ellipse class="o" cx="19.5" cy="35.9" rx="2" ry="2.55"/></g>');
  // A neat stack of three stubs (origin: bottom centre).
  P.stackD = (k) => mk(k, 19, 27, 9.5, 27, [[1.2, 17], [0.4, 9.6], [1.6, 2.2]].map(([x, y]) => `<path class="c3" transform="translate(${x} ${y})" d="${STUB}"/>`).join(''));
  P.stubD = (k) => mk(k, 17, 10, 8.5, 10, `<path class="c3" d="${STUB}"/><path class="thin dim" d="M11.4 2.4v5.2"/>`);
  // Clock hands for the Lobby's back-soon clock (origin: the clock's centre).
  P.handsD = (k) => mk(k, 14, 14, 7, 7, '<path class="sk" d="M7 7V2.4M7 7l3.4 1.6"/><circle class="fk n" cx="7" cy="7" r="1.2"/>');
  const LIDS = '<path class="m" d="M41.8 43.2q1.7 2.2 3.4 0M50.8 43.2q1.7 2.2 3.4 0"/>';
  const ZZ = { 1: '<path d="M19 11h3.2l-3.2 3.6h3.2M12.6 3h4.4l-4.4 4.8h4.4"/>', '-1': '<path d="M74 11h3.2l-3.2 3.6h3.2M80.4 3h4.4l-4.4 4.8h4.4"/>' };

  S.reactD = (ctx, o) => {
    const { EASE: E, POSE } = S, L = ctx.L, opt = ctx.opt, R = S.REACT_D, rng = ctx.rng, C = ctx.C;
    let cue = opt.cue || 'rest';
    if (cue === 'desk') return S.reactScene(ctx, o); // group A owns "see staff"
    if (cue === 'busy') cue = 'checking';
    if (cue === 'handoff' && !L.look) cue = 'rest';
    const partial = cue === 'partial';
    if (partial) cue = 'welcome';
    const lv = opt.level || (opt.bare ? 'off' : 'lively');
    const showSet = !opt.noSet && (opt.level ? opt.level !== 'off' : !opt.bare);
    const mq = o.surface === 'mq', side = L.side, sleep = cue === 'sleep';
    const base = { welcome: 0.55, goodbye: 0.55, rest: 0.55, checking: 0.3, offline: 0.3, sleep: 0.08, handoff: 0.55 }[cue];
    const B = S.stageBase(Object.assign({}, ctx, { opt: Object.assign({}, opt, { bare: !showSet }) }), { surface: o.surface, lit: base == null ? 0.55 : base });
    const { b, k, u, home, face, line } = B, tl = ctx.tl, g = B.guest, I = S.inner(L), O = S.outer(L);
    const AI = 'a' + I.n, RI = 'r' + I.n, AO = 'a' + O.n, RO = 'r' + O.n, HO = 'h' + O.n;
    const room = Math.max(0, home.y - 66 * k - L.band.y), lift = (v) => Math.min(v * k, room);
    const fx = S.bandFx(ctx, 9, 70), set = B.set && B.set.lit ? B.set : null;
    const lamp = S.ctl(ctx, { v: -1, w: 0.14 }); // a ripple: v 0..1 from the reader edge to the far side; -1 off
    const reduced = !!ctx.reduced || !!opt.reduced, holdAt = opt.at != null && opt.at >= R;
    const xin = (x) => clamp(x, B.x0, B.x1);
    const R1 = (x, y) => S.lookFrom(B, home.x, x, y);
    const reader = { x: side > 0 ? L.band.x : L.band.x + L.band.w, y: home.y - 30 * k }; // the reader sits on the guest side
    let fin, plug = null, jig = null, stack = null, top = null, waves = null, bell = null, breathe = false;
    const q = tl.seq(b, 0);
    const back = (s, ms) => s.to(fin, ms || 380, E.move);

    // ---- the acts (0 .. 1.5 s); each ends on fin
    if (cue === 'welcome') {
      fin = Object.assign({}, POSE.perk, { [AI]: I.s * 58, [RI]: 4, [AO]: O.s * 14, rot: I.s * 2 }, face('happy', g));
      if (partial) q.to(Object.assign({ rot: O.s * 6, lean: O.s * 2 }, face('curious', { lx: O.s * 1.6, ly: 0.3 })), 200, E.move);
      q.to(Object.assign({ sx: 1.12, sy: 0.84, [AI]: I.s * 10, [AO]: O.s * 10, rot: 0, lean: 0 }, face('happy', g)), 140, E.antic)
        .arc(Object.assign({ y: home.y, sx: 0.92, sy: 1.1 }, { a1: -62, a3: 62, r1: 5, r3: 5 }), 300, lift(partial ? 10 : 18), E.io)
        .to({ sx: 1.1, sy: 0.88 }, 70, E.out);
      if (!partial && mq) q.to(Object.assign({}, POSE.perk, face('proud', g)), 220, E.back);
      if (!mq && showSet) { // the desk bell, tapped with the guest-side card
        bell = ctx.add(P.bell(k), { x: xin(home.x + I.s * 0.62 * u), y: line, z: 9 });
        q.to({ [AI]: I.s * 118, [RI]: 2 }, 110, E.in).call(() => ring()).to({ [AI]: I.s * 86 }, 120, E.out);
        tl.seq(bell, q.t - 120).to({ sy: 0.8 }, 50, E.out).to({ sy: 1 }, 240, E.settle);
      }
      q.ov({ [AI]: I.s * 74, [RI]: 7, lean: I.s * 4, rot: I.s * 3 }, 240, E.back, 40, [2, I.n, O.n]).to(fin, 300, E.settle);
      tl.seq(lamp, 200).set({ v: 0 }).to({ v: 1.15 }, 900, E.out).set({ v: -1 });
    } else if (cue === 'goodbye') {
      fin = Object.assign({}, POSE.neutral, { [AI]: I.s * 46, [RI]: 5, [AO]: O.s * 16, rot: I.s * 1.5 }, face('happy', g));
      q.to(Object.assign({ lean: O.s * 4, [AI]: I.s * 30, [RI]: -4, sx: 1.04, sy: 0.96 }, face('happy', g)), 160, E.antic)
        .ov({ [AI]: I.s * 62, [RI]: 7, lean: I.s * 3, sx: 0.98, sy: 1.03 }, 200, E.back, 40, [2, I.n, O.n]);
      for (let i = 0; i < 3; i++) q.to({ [AI]: I.s * 30, lean: O.s * 2, rot: O.s * 1.5 }, 140, E.io).to({ [AI]: I.s * 60, lean: I.s * 3, rot: I.s * 2 }, 140, E.io);
      q.to(fin, 220, E.settle);
      tl.seq(lamp, 300).set({ v: 0, w: 0.22 }).to({ v: 1.25 }, 1300, E.soft).set({ v: -1 });
    } else if (cue === 'checking') {
      fin = Object.assign({}, POSE.tuck, { lean: O.s * 5, rot: O.s * 4, alive: 0 }, face('squint', { lx: O.s * 2, ly: 0.4 }));
      q.to({ sx: 1.05, sy: 0.95 }, 100, E.out).to(fin, 280, E.back);
    } else if (cue === 'offline') {
      // #1434 unplugged: looks at the loose plug, jiggles it once, a level nod, sets a stub on the stack, then the guest. Never sad, never a shake.
      const flat = { m: [45.9, 48.6, 2.1, 0, 4.2] };
      fin = Object.assign({}, POSE.flat, { [AI]: I.s * 44, [RI]: 2, [AO]: O.s * 24, rot: I.s * 3, [HO]: 0 }, face('neutral', g), flat);
      plug = ctx.add(P.plugD(k), { x: home.x, y: home.y, z: 6 });
      jig = S.ctl(ctx, { v: 0 });
      const sx = home.x + O.s * 0.42 * u, fits = Math.abs(L.x1 - home.x) > 0.5 * u || side < 0;
      if (showSet || fits) {
        stack = ctx.add(P.stackD(k), { x: sx, y: line, z: 6 });
        top = ctx.add(P.stubD(k), { x: sx, y: line - 26 * k, z: 6, o: 0 });
        b.hold(O.n, P.held.stub);
      }
      q.to(Object.assign({ [AI]: I.s * 44, [RI]: 2, rot: I.s * 3 }, face('neutral', { lx: I.s * 1.6, ly: -0.4 }), flat, stack ? { [HO]: 1, [AO]: O.s * 30 } : {}), 300, E.move)
        .wait(420)
        .to({ y: home.y + 2 * k, sy: 0.96 }, 120, E.out).to({ y: home.y, sy: 0.97 }, 160, E.soft);
      tl.seq(jig, 300).to({ v: -2 }, 105, E.io).to({ v: -20 }, 105, E.io).to({ v: -8 }, 105, E.io).to({ v: 0 }, 105, E.io);
      if (stack) {
        tl.seq(b, 1000).to(Object.assign({ [AO]: O.s * 62, [RO]: -2 }, face('neutral', { lx: O.s * 1.4, ly: 0.8 }), flat), 160, E.move).set({ [HO]: 0 }).to({ [AO]: O.s * 24, [RO]: 0 }, 140, E.out);
        tl.seq(top, 1160).set({ o: 1, y: line - 27 * k }).to({ y: line - 25.5 * k }, 120, E.settle);
      }
      tl.seq(b, 1300).to(fin, 200, E.move);
    } else if (sleep) {
      fin = Object.assign({}, POSE.tuck, { sx: 1.03, sy: 0.95, y: home.y + 1.5 * k, hat: 1, zz: 0, fr: 1, alive: 0, lean: 0, rot: 0 }, face('sleepy'), { es: 0, eo: 0 });
      b.wear(LIDS); b.front(ZZ[side]);
      q.to(Object.assign({ sx: 0.93, sy: 1.1, a1: -58, a3: 58, r1: 3, r3: 3 }, face('sleepy', { mo: 1, eo: 0.15 })), 420, E.soft).wait(180)
        .to(Object.assign({}, POSE.tuck, { sx: 1.04, sy: 0.94, y: home.y + 1.5 * k }, face('sleepy')), 420, E.soft)
        .set({ hat: 1, es: 0, eo: 0 }).to({ fr: 1 }, 360, E.soft);
      breathe = !reduced && lv !== 'off';
      if (!mq && showSet) { // back soon: a small clock on the counter
        const cx = xin(home.x + I.s * 0.6 * u), cl = ctx.add(P.clock(k, 7), { x: cx, y: line - 7 * k, z: 9, o: 0 }), hd = ctx.add(P.handsD(k), { x: cx, y: line - 7 * k, z: 9, o: 0 });
        tl.seq(cl, 0).to({ o: 1 }, 240); tl.seq(hd, 0).to({ o: 1 }, 240);
      }
    } else if (cue === 'handoff') {
      // nothing moves within the code plus 24 px: step to the clear end of the lane, look up at the code, one nod
      const lk = L.look, PAD = 24, hit = (x) => x + 0.5 * u > lk.x - PAD && x - 0.5 * u < lk.x + lk.w + PAD && home.y > lk.y - PAD && home.y - 0.8 * u < lk.y + lk.h + PAD;
      let x = home.x;
      if (hit(x)) x = [B.x0, B.x1].sort((a, c) => Math.abs(c - (lk.x + lk.w / 2)) - Math.abs(a - (lk.x + lk.w / 2)))[0];
      b.base.x = b.p.x = x;
      const e = B.eyes(b, lk.x + lk.w / 2, lk.y + lk.h / 2, 1.4);
      fin = Object.assign({}, POSE.neutral, face('happy', e), { x, o: hit(x) ? 0 : 1 });
      q.to(Object.assign({}, POSE.neutral, face('neutral', e), { x, o: fin.o }), 300, E.move).wait(200)
        .to({ y: home.y + 2.5 * k, sy: 0.95 }, 140, E.out).to({ y: home.y, sy: 1.01 }, 200, E.back).to(fin, 220, E.soft);
    } else { // rest: ready, show the way to the reader
      cue = 'rest';
      fin = Object.assign({}, POSE.neutral, { [AI]: I.s * 62, [RI]: 5, lean: I.s * 2 }, face('hopeful', g));
      q.to(Object.assign({ rot: I.s * 2 }, face('curious', R1(reader.x, reader.y))), 220, E.move)
        .to({ [AI]: I.s * 10, sx: 1.05, sy: 0.95 }, 160, E.antic)
        .ov({ [AI]: I.s * 72, [RI]: 6, lean: I.s * 3, sx: 0.98, sy: 1.03 }, 260, E.back, 40, [2, I.n, O.n]).wait(220)
        .to(face('hopeful', g), 240, E.move).to(fin, 300, E.settle);
      tl.seq(lamp, 520).set({ v: 0, w: 0.1 }).to({ v: 0.08 }, 260, E.out).to({ v: 0 }, 400, E.soft).set({ v: -1 });
    }
    const ring = () => { if (!bell) return; for (let i = 0; i < 2; i++) fx.emit({ k: 'ring', x: bell.p.x, y: line - 12 * k, sz: (5 + i * 3) * k, c: C.gold, life: 520, grow: 1.8, a: 0.8, fout: 400 }); };
    const sparks = (x, y, n, gold) => { for (let i = 0; i < n; i++) { const a = (i / n) * TAU; fx.emit({ k: 'spark', x, y, vx: Math.cos(a) * 0.15 * Math.sqrt(k), vy: Math.sin(a) * 0.15 * Math.sqrt(k), drag: 0.003, life: 480, sz: 1.3 * k, c: gold ? C.gold : [C.gold, C.acc, C.teal][i % 3], fout: 240 }); } };

    // ---- the 500th guest and the flourishes: after the act, R .. R + 2400 (lively, welcome and goodbye only)
    const fl = showSet && (cue === 'welcome' || cue === 'goodbye') && (opt.gold || opt.flourish) ? (opt.gold ? 'gold' : o.flourish[cue][opt.flourish % o.flourish[cue].length]) : null;
    let fr = null;
    if (fl) {
      fr = S.flourish[fl](ctx, { B, fx, R, fin, n: I.n, s: I.s, A: AI, Rr: RI, cue });
      if (fl === 'gold') { // a full spin on the jump, a landing ring at the feet
        tl.seq(b, R + 100).to({ rot: fin.rot - 360 * side }, 300, E.io).set({ rot: fin.rot });
        tl.call(R + 420, () => fx.emit({ k: 'ring', x: home.x, y: line, sz: 8 * k, c: C.gold, life: 600, grow: 2.4, a: 0.9, fout: 420 }));
      }
      tl.seq(b, R + 2000).to(fin, 200, E.move);
    }

    // ---- the loop: gags start and end on fin. Each returns its seq so the episode lasts exactly as long.
    const G = {};
    const hop = (s, h, more) => s.to({ sx: 1.1, sy: 0.86 }, 110, E.antic).arc(Object.assign({ y: home.y, sx: 0.94, sy: 1.08 }, more), 280, lift(h)).to({ sx: 1.08, sy: 0.9 }, 60, E.out);
    if (cue === 'welcome') {
      G.bow = { fn: (t, at) => back(t.seq(b, at).to(Object.assign({}, POSE.tuck, { rot: I.s * 10, y: home.y + 2 * k, sy: 0.94 }, face('happy', g)), 320, E.move).wait(380), 420) };
      G.cheer = { fn: (t, at) => { const s = hop(t.seq(b, at), 12, Object.assign({ a1: -64, a3: 64, r1: 6, r3: 6 }, face('happy', { ly: -1 }))); t.call(s.t - 60, () => sparks(home.x, home.y - 50 * k, 12, opt.gold)); return back(s.to(POSE.up, 160, E.back).wait(300)); } };
      G.usher = { fn: (t, at) => { const x = xin(home.x + I.s * 0.22 * u); return back(t.seq(b, at).to({ x, [AI]: I.s * 70 }, S.walkMs(B, x - home.x), E.move).to({ [AI]: I.s * 76, lean: I.s * 5 }, 200, E.back).to({ [AI]: I.s * 50, lean: 0 }, 220, E.io).to({ [AI]: I.s * 74 }, 200, E.back).wait(260), S.walkMs(B, x - home.x)); } };
      G.clap = { fn: (t, at) => { const s = t.seq(b, at).to(face('happy', g), 80); for (let i = 0; i < 4; i++) s.to({ a1: -6, a3: 6, r1: -4, r3: -4 }, 90, E.in).to({ a1: -30, a3: 30, r1: 2, r3: 2 }, 120, E.out); return back(s); } };
      G.spin = { fn: (t, at) => { const s = t.seq(b, at).to({ sx: 1.1, sy: 0.86 }, 120, E.antic).arc(Object.assign({ y: home.y, sx: 1, sy: 1, rot: fin.rot - 360 * side }, POSE.tuck), 520, lift(16), E.io).set({ rot: fin.rot }).to({ sx: 1.08, sy: 0.9 }, 60, E.out); return back(s.to(Object.assign({}, POSE.up, face('proud', g)), 240, E.settle).wait(300)); } };
      G.nod = { calm: 1, fn: (t, at) => back(t.seq(b, at).to({ y: home.y + 2 * k, sy: 0.96 }, 160, E.io).to({ y: home.y, sy: 1.04 }, 160, E.io).to({ y: home.y + 2 * k, sy: 0.96 }, 160, E.io), 260) };
      G.fan = { calm: 1, fn: (t, at) => back(t.seq(b, at).to({ fan: I.s * -8, [AI]: I.s * 66 }, 300, E.back).wait(500), 400) };
      G.glance = { calm: 1, fn: (t, at) => back(t.seq(b, at).to(face('happy', R1(reader.x, reader.y)), 260, E.move).wait(500).to(face('happy', g), 260, E.move), 200) };
    } else if (cue === 'goodbye') {
      b.hold(O.n, P.held.tophat);
      G.tiphat = { fn: (t, at) => back(t.seq(b, at).set({ [HO]: 1 }).to(Object.assign({ [AO]: O.s * 8, [RO]: 8 }, face('proud', g)), 240, E.back).wait(200).to({ [AO]: O.s * 34, [RO]: 2, lean: I.s * 4, rot: I.s * 4 }, 220, E.io).wait(320).to({ [AO]: O.s * 8, [RO]: 8, lean: 0, rot: fin.rot }, 220, E.io).wait(200).to({ [HO]: 0, [AO]: fin[AO] }, 200).set({ [HO]: 0 }), 300) };
      G.watch = { fn: (t, at) => back(t.seq(b, at).to(Object.assign({ [AO]: O.s * 4, [RO]: -10, lean: I.s * 5, rot: I.s * 3 }, face('squint', { lx: I.s * 2.4, ly: -0.2 })), 320, E.move).to({ lean: I.s * 7 }, 600, E.io).to({ lean: I.s * 4 }, 400, E.io), 420) };
      G.wave = { fn: (t, at) => { const s = t.seq(b, at).to({ [AI]: I.s * 64, [RI]: 7 }, 180, E.back); for (let i = 0; i < 2; i++) s.to({ [AI]: I.s * 30, lean: O.s * 2 }, 150, E.io).to({ [AI]: I.s * 60, lean: I.s * 3 }, 150, E.io); return back(s); } };
      G.sway = { fn: (t, at) => back(t.seq(b, at).to({ lean: I.s * 4, rot: I.s * 4, [AO]: O.s * 30 }, 420, E.io).to({ lean: O.s * 4, rot: O.s * 2 }, 520, E.io).to({ lean: I.s * 3, rot: I.s * 3 }, 520, E.io)) };
      G.small = { calm: 1, fn: (t, at) => back(t.seq(b, at).to({ [AI]: I.s * 54 }, 220, E.io).to({ [AI]: I.s * 36 }, 220, E.io).to({ [AI]: I.s * 54 }, 220, E.io)) };
      G.nod = { calm: 1, fn: (t, at) => back(t.seq(b, at).to({ y: home.y + 2 * k, sy: 0.96 }, 180, E.io).to({ y: home.y, sy: 1.02 }, 180, E.io), 240) };
    } else if (cue === 'rest') {
      waves = ctx.add(P.waves(k), { x: home.x, y: home.y, z: 6, o: 0, pose: { sx: -side } });
      G.point = { calm: 1, fn: (t, at) => back(t.seq(b, at).to(face('curious', R1(reader.x, reader.y)), 200, E.move).to({ [AI]: I.s * 48, sx: 1.04, sy: 0.96 }, 140, E.antic).to({ [AI]: I.s * 76, [RI]: 8, sx: 0.98, sy: 1.03 }, 220, E.back).wait(260).to(face('hopeful', g), 240, E.move), 320) };
      G.tap = { fn: (t, at) => { const s = t.seq(b, at).to(Object.assign({ [AI]: I.s * 80, [RI]: 6, lean: I.s * 5, x: xin(home.x + I.s * 0.08 * u) }, face('curious', R1(reader.x, reader.y))), 320, E.move); t.seq(waves, s.t).to({ o: 1 }, 120).wait(520).to({ o: 0 }, 220); s.wait(260).to({ [AI]: I.s * 70 }, 120, E.io).to({ [AI]: I.s * 80 }, 120, E.io).wait(200).to(face('happy', g), 200); return back(s); } };
      G.hello = { fn: (t, at) => { const s = t.seq(b, at).to(Object.assign({ [AI]: I.s * 64, [RI]: 7 }, face('happy', g)), 200, E.back); for (let i = 0; i < 2; i++) s.to({ [AI]: I.s * 34 }, 150, E.io).to({ [AI]: I.s * 62 }, 150, E.io); return back(s); } };
      G.peek = { calm: 1, fn: (t, at) => back(t.seq(b, at).to(Object.assign({ lean: I.s * 6, rot: I.s * 5, x: xin(home.x + I.s * 0.1 * u) }, face('curious', { lx: I.s * 2.4, ly: 0.4 })), 360, E.back).wait(600), 420) };
    } else if (cue === 'checking') {
      G.drum = { calm: 1, fn: (t, at) => { const s = t.seq(b, at); for (let i = 0; i < 3; i++) s.to({ r1: -2, r3: -8 }, 90, E.io).to({ r1: -8, r3: -2 }, 90, E.io); return back(s, 160); } };
      G.lean = { fn: (t, at) => back(t.seq(b, at).to({ lean: O.s * 8, rot: O.s * 6, eo: 0.4 }, 360, E.io).wait(400), 360) };
    } else if (cue === 'offline') {
      const look = face('neutral', { lx: I.s * 1.6, ly: -0.4 });
      G.plug = { calm: 1, fn: (t, at) => { const s = t.seq(b, at).to(Object.assign({ [AI]: I.s * 52 }, look), 260, E.move); t.seq(jig, s.t).to({ v: -6 }, 120, E.io).to({ v: -18 }, 120, E.io).to({ v: 0 }, 160, E.settle); return back(s.wait(600), 320); } };
      if (stack) G.square = { calm: 1, fn: (t, at) => { const s = t.seq(b, at).to(Object.assign({ [AO]: O.s * 58, [RO]: -3 }, face('neutral', { lx: O.s * 1.4, ly: 0.8 })), 260, E.move); t.seq(stack, s.t).to({ sx: 0.94 }, 90, E.out).to({ sx: 1 }, 200, E.settle); t.seq(top, s.t).to({ sx: 0.94 }, 90, E.out).to({ sx: 1 }, 200, E.settle); return back(s.to({ [AO]: O.s * 64 }, 90, E.in).wait(300), 320); } };
      G.try = { fn: (t, at) => { const s = t.seq(b, at).to(Object.assign({ [AI]: I.s * 70, lean: I.s * 3 }, look), 320, E.move).wait(260); t.seq(jig, s.t).to({ v: -10 }, 140, E.io).to({ v: 0 }, 200, E.settle); return back(s.wait(200).to(Object.assign({ a1: -40, a3: 40, r1: -2, r3: -2, y: home.y - 1.5 * k }, face('neutral', g), { m: [45.9, 48.6, 2.1, 0, 4.2] }), 240, E.back).wait(300), 360); } };
      G.shift = { fn: (t, at) => back(t.seq(b, at).to({ x: xin(home.x + I.s * 0.04 * u), rot: I.s * 5, lean: I.s * 2 }, 520, E.io).wait(700).to({ x: home.x, rot: O.s * 1 }, 520, E.io), 420) };
    } else if (sleep) {
      G.stir = { fn: (t, at) => back(t.seq(b, at).to({ sx: 0.97, sy: 1.04, a1: -24, a3: 24 }, 520, E.soft).wait(300).to({ sx: 1.05, sy: 0.93 }, 520, E.soft), 700) };
      G.twitch = { fn: (t, at) => back(t.seq(b, at).to({ [AO]: O.s * 22, [RO]: 2 }, 90, E.out).to({ [AO]: fin[AO] }, 220, E.settle).wait(300), 300) };
      G.bob = { fn: (t, at) => back(t.seq(b, at).to({ y: home.y + 3 * k, rot: I.s * 4 }, 900, E.soft).to({ y: home.y + 1 * k, rot: 0 }, 200, E.back).wait(400), 600) };
    } else if (cue === 'handoff') {
      G.phone = { fn: (t, at) => back(t.seq(b, at).to({ [AO]: O.s * 36, [RO]: -6, lean: O.s * 2 }, 320, E.back).wait(700), 360) };
      G.nod = { calm: 1, fn: (t, at) => back(t.seq(b, at).to({ y: home.y + 2.5 * k, sy: 0.95 }, 160, E.io).to({ y: home.y, sy: 1.01 }, 180, E.back), 260) };
      G.fan = { calm: 1, fn: (t, at) => back(t.seq(b, at).to({ fan: 7 }, 320, E.back).wait(500), 380) };
    }
    const quietFl = () => fl && ctx.time() < R + 2400;
    const pre = (r) => (sleep ? 5000 + r() * 7000 : lv === 'idle' ? 1500 + r() * 2000 : 0);
    const pool = lv === 'off' || reduced ? [] : Object.keys(G).filter((nm) => lv === 'lively' || G[nm].calm || sleep).map((nm) => ({ name: nm, calm: !!G[nm].calm, fn(t, r) { if (quietFl()) return 1; return G[nm].fn(t, pre(r || rng)).t; } }));

    // ---- every frame
    const W = L.band.w;
    return { pool, frame(t, dt) {
      b.calm = reduced || sleep || holdAt || t < R + 250;
      if (set) {
        const v = lamp.p.v, w = lamp.p.w, from = side > 0 ? 0 : 1;
        for (let i = 0; i < set.n; i++) {
          const xf = (set.xs[i] - L.band.x) / W;
          let lv2 = base;
          if (cue === 'checking') { const ph = (t % 900) / 900, pos = side > 0 ? 1 - ph : ph; lv2 = 0.22 + 0.78 * Math.max(0, 1 - Math.abs(xf - pos) / 0.1); }
          else if (v > -1) { const pos = from - Math.sign(from - 0.5) * v; lv2 = base + (1 - base) * Math.max(0, 1 - Math.abs(xf - pos) / w); }
          set.lit(i, lv2);
        }
      }
      if (fr) fr(t, dt);
      if (plug) { // the plug and its cord stay clear of every keep and inside the band, rotation included (a seal or strip sits just past the card tip)
        const tp = b.tip(I.n, 3), r = jig.p.v * side + (tp.a - I.s * 44) * 0.4, c = Math.cos((r * Math.PI) / 180), sn = Math.sin((r * Math.PI) / 180);
        const cs = [-8, 8].flatMap((x) => [-9.4, 34.6].map((y) => [(x * c - y * sn) * k, (x * sn + y * c) * k]));
        const lo = Math.min(...cs.map((q) => q[0])), hi = Math.max(...cs.map((q) => q[0])), y0 = tp.y + Math.min(...cs.map((q) => q[1])), y1 = tp.y + Math.max(...cs.map((q) => q[1]));
        let a = L.band.x + (L.safe || 0), z = L.band.x + L.band.w - (L.safe || 0);
        for (const kp of L.keeps || []) if (kp.y < y1 && kp.y + kp.h > y0) { if (kp.x + kp.w <= home.x) a = Math.max(a, kp.x + kp.w); else if (kp.x >= home.x) z = Math.min(z, kp.x); }
        plug.p.x = a - lo + 2 <= z - hi - 2 ? clamp(tp.x, a - lo + 2, z - hi - 2) : tp.x; plug.p.y = tp.y; plug.p.r = r;
      }
      if (waves && waves.p.o > 0) { const tp = b.tip(I.n, 6); waves.p.x = tp.x; waves.p.y = tp.y; }
      if (breathe && t > R) {
        const w = 0.5 - 0.5 * Math.cos((TAU * (t - R)) / 4800);
        b.p.sx *= 1 + 0.012 * w; b.p.sy *= 1 + 0.022 * w; b.p.fr = 0.35 + 0.65 * w;
        b.p.x += 3 * Math.sin((TAU * t) / 360000); b.p.y += Math.sin((TAU * t) / 240000 + 1); // burn-in drift, 6 px over minutes
      }
      B.sink();
    }, B, fin, flourish: fl };
  };
})(ErrorStage);
