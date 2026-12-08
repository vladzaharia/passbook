/* rig-ext-a.js: props for group A, "Staff are on the way" (Lobby help) and "See staff" (Marquee help).
 * Same rules as props.js: art units, flat fills, a spec for ctx.add(). Held art is in arm space (the pass spans x 37..59, y 9..40; up the arm is -y). */
(function (S) {
  'use strict';
  const P = S.props, mk = P.mk, txt = P.txt;

  // Held. A walkie-talkie (antenna up the arm), a pennant on a stick, a hand bell (handle in the grip, mouth away from it), a staff badge on a lanyard clip.
  P.held.radioA = '<rect class="o" x="43.5" y="-9" width="9" height="17" rx="2.2"/><path class="sk" d="M46 -9V-16.5"/><circle class="f1 n" cx="48" cy="-4.5" r="1.6"/><path class="thin dim" d="M45.5 1h5M45.5 4h5"/>';
  P.held.pennant = '<path class="sk" d="M48 9V-24"/><path class="xa" d="M48.6 -24L63 -19.2L48.6 -14.4Z"/><circle class="f3 n" cx="48" cy="-24.6" r="1.6"/>';
  P.held.handbell = '<path class="fk" d="M46.6 9V1h2.8v8Z"/><path class="f3" d="M41.2 -12.5q0-8.2 6.8-8.2t6.8 8.2l1.8 1.8v1.6H39.4v-1.6Z"/><circle class="fl n" cx="48" cy="-8" r="1.5"/><path class="hl thin" d="M44.4 -14.5q.8-3 3.2-3.6"/>';
  P.held.badgeA = '<path class="sk thin" d="M48 9V-1"/><rect class="c3" x="37.5" y="-17" width="21" height="16" rx="2.4"/><circle class="o n" cx="43.2" cy="-10.6" r="2.6"/><path class="hl thin" d="M47.4 -12h7.4M47.4 -8.6h5"/>';

  // A speech bubble (origin: the tail's tip, bottom left), with a check, three dots or a clock face inside.
  P.bubble = (k, inner, cls) => {
    const body = { check: '<path class="xs f" d="M7.4 7.6l3 3.1 5.6-6.2"/>', dots: '<circle class="fl n" cx="7" cy="7.4" r="1.4"/><circle class="fl n" cx="11.5" cy="7.4" r="1.4"/><circle class="fl n" cx="16" cy="7.4" r="1.4"/>', clock: '<circle class="thin" cx="11.5" cy="7.4" r="4.2"/><path class="thin" d="M11.5 4.8v2.6l1.8 1.2"/>' }[inner || 'check'];
    return mk(k, 23, 19, 3, 19, `<path class="${cls || 'o'}" d="M3.5 .75h16a2.75 2.75 0 0 1 2.75 2.75v7.8a2.75 2.75 0 0 1-2.75 2.75H9.4L3 18.2l1.2-4.15h-.7A2.75 2.75 0 0 1 .75 11.3V3.5A2.75 2.75 0 0 1 3.5.75Z"/>${body}`);
  };
  // A music note (origin: the head's centre).
  P.note = (k, cls) => mk(k, 11, 15, 3.2, 11.6, `<ellipse class="${cls || 'fk'} n" cx="3.2" cy="11.6" rx="2.6" ry="2.1" transform="rotate(-20 3.2 11.6)"/><path class="sk" d="M5.4 11V1.4l4.6 1.8"/>`);
  // A shoe print, toe up (origin: its centre). Turn it along the walk.
  P.print = (k, cls) => mk(k, 8, 14, 4, 7, `<path class="${cls || 'xa'} n" d="M4 .6c2.3 0 3.4 2 3.2 4.4c-.2 2-1.2 3-3.2 3S1 7 .8 5C.6 2.6 1.7.6 4 .6Z"/><ellipse class="${cls || 'xa'} n" cx="4" cy="11.2" rx="2.5" ry="2.2"/>`);
  // The staff marker: a STAFF tag on a little foot (origin: middle of the foot).
  P.staffTag = (k) => mk(k, 30, 17, 15, 17, `<path class="sk" d="M15 13v4"/><rect class="c3" x=".75" y=".75" width="28.5" height="12" rx="2.6"/><text class="t ti" x="15" y="9.3" style="font-size:6.4px;letter-spacing:.04em">STAFF</text>`);
  // The goal: a pennant pin standing on the counter (origin: its foot).
  P.goal = (k) => mk(k, 14, 24, 3, 24, `<path class="sk" d="M3 23.2V2"/><path class="xa" d="M3.6 1.6L13 5.4L3.6 9.2Z"/><ellipse class="o" cx="3" cy="23" rx="2.6" ry="1"/>`);
  // A speed line (origin: its right end), for dashes.
  P.dashLine = (k, w) => mk(k, w, 2, w, 1, `<path class="thin dim" d="M1 1H${w - 1}"/>`);
})(ErrorStage);

// Marquee help, XL held props: drawn at arm-space size (held art sits inside the Buddy svg, so it is never scaled).
(function (S) {
  'use strict';
  const P = S.props, txt = P.txt;
  // A staff badge on a lanyard clip: STAFF band, photo, two lines (about 1.3 cards wide).
  P.held.badgeXL = `<path class="sk" d="M48 9V-3"/><rect class="fk" x="45" y="-6" width="6" height="4" rx="1"/><rect class="c3" x="33" y="-40" width="30" height="36" rx="3.4"/><path class="fk n" d="M36.4 -40.75h23.2a3.4 3.4 0 0 1 3.4 3.4v6.6H33v-6.6a3.4 3.4 0 0 1 3.4-3.4Z"/><text class="t" x="48" y="-33" style="font-size:6.4px;letter-spacing:.06em;fill:var(--f3)">STAFF</text><circle class="o" cx="48" cy="-21.5" r="5.6"/><path class="thin" d="M45.6 -20.2q2.4 2 4.8 0"/><path class="hl thin" d="M40 -11h16M42.5 -7.6h11"/>`;
  // A big hand bell: handle in the grip, a wide brass mouth, the clapper showing.
  P.held.bellXL = `<rect class="fk" x="45.6" y="-6" width="4.8" height="15" rx="2.2"/><path class="f3" d="M35 -10q0-22 13-22t13 22l3.4 3.2v3.2H31.6v-3.2Z"/><circle class="fk n" cx="48" cy="-33.6" r="2.2"/><circle class="fl n" cx="48" cy="-2.6" r="2.6"/><path class="hl thin" d="M40.4 -14q1-9.6 6.4-11.6"/>`;
  // A big walkie-talkie: antenna up the arm, speaker grille, a call button.
  P.held.walkieXL = `<path class="sk" d="M44.6 -24V-38"/><circle class="fk n" cx="44.6" cy="-39" r="1.8"/><rect class="o" x="40" y="-25" width="16" height="32" rx="3.4"/><rect class="c3" x="43" y="-21.6" width="10" height="7" rx="1.4"/><path class="thin dim" d="M43.4 -10h9.2M43.4 -7h9.2M43.4 -4h9.2"/><circle class="f1 n" cx="48" cy="2.4" r="2"/>`;
})(ErrorStage);
