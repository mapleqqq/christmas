// Run with node --test tests/gestures.test.cjs in this folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const Tracker = require('../gestures.js');

function hand(pose = 'open', x = .5, y = .50, scale = 1, w = 360, h = 640) {
  const u = Math.min(w, h) * scale;
  const point = (dx, dy) => ({x: x + dx * u / w, y: y + dy * u / h});
  const lm = Array.from({ length: 21 }, () => point(0, 0));
  lm[0] = point(0, .12);
  lm[4] = point(-.15, -.01);
  [5, 9, 13, 17].forEach((m, i) => {
    const a = [-.08, -.025, .025, .08][i];
    lm[m] = point(a, -.03);
    lm[m + 1] = point(a, -.10);
    lm[m + 2] = point(a, -.13);
    lm[m + 3] = point(a, pose === 'fist' || (i === 3 && pose === 'three') ? .01 : -.17);
  });
  if (pose === 'pinch') lm[4] = point(-.05, -.17);
  return lm;
}
function run(mobile = true, w = 360, h = 640) {
  const t = new Tracker(mobile);
  const state = { t, az: 0, el: 0, zoom: 1, events: [] };
  state.frame = (time, pose = 'open', x = .5, y = .5, size = 1, speed = 100, motion = true) => {
    const lm = pose && hand(pose, x, y, size, w, h);
    const r = t.update(lm, w, h, time, state.zoom, speed, motion);
    if (r) {
      state.az += r.az; state.el += r.el; state.zoom = r.zoom;
      if (r.pose !== r.old) state.events.push([r.pose, time]);
    }
    return r;
  };
  return state;
}

test('an off-centre hand stays still, even at maximum sensitivity with tracking noise', () => {
  for (const fps of [6, 10, 20, 30]) {
    const s = run();
    for (let i = 0; i < fps * 20; i++) {
      s.frame(i * 1000 / fps, 'open', .79 + .006 * Math.sin(i), .3 + .007 * Math.cos(i), 1, 300);
    }
    assert.equal(s.az, 0); assert.equal(s.el, 0); assert.equal(s.zoom, 1);
    assert.equal(s.events.length, 1);
  }
});
test('brief errors, large jumps, a gap or re-entry on the other side cannot rotate the view', () => {
  const s = run();
  for (let i = 0; i < 25; i++) s.frame(i * 50, 'open', i === 9 ? .58 : i === 14 ? .1 : .7);
  s.frame(1300, null);
  for (let i = 0; i < 20; i++) s.frame(1450 + i * 50, 'open', .25, .55, 1.35);
  for (let i = 0; i < 20; i++) s.frame(3000 + i * 50, 'open', .38);
  assert.equal(s.az, 0); assert.equal(s.el, 0); assert.equal(s.zoom, 1);
});
test('deliberate motion follows the hand, stops and is consistent across frame rates', () => {
  const angles = [];
  for (const fps of [6, 10, 15, 20, 30]) {
    const s = run();
    for (let i = 0; i < 4 * fps; i++) {
      const t = i / fps, f = Math.max(0, Math.min(1, t - 1));
      const r = s.frame(t * 1000, 'open', .65 - .25 * f, .6 - .15 * f);
      assert.ok(Math.abs(r.az) <= 1.65 * Math.min(.09, 1 / fps) + 1e-8);
      if (t > 3) assert.ok(Math.abs(r.az) < 1e-5);
    }
    assert.ok(s.az > .7 && s.el > .12);
    angles.push(s.az);
  }
  assert.ok(Math.max(...angles) - Math.min(...angles) < .03);
});
test('portrait and landscape identify open, fist, pinch and release without repeated events', () => {
  for (const [w,h] of [[360,640],[640,360],[480,360]]) {
    const s = run(true, w, h);
    for (const [i,pose] of ['three','fist','pinch','open'].entries()) {
      for (let j = 0; j < 10; j++) s.frame(i*500 + j*50, pose);
    }
    assert.deepEqual(s.events, [['open',150],['fist',650],['pinch',1100],['open',1650]]);
  }
});
test('one stray frame cannot trigger a gesture or bridge missing observations', () => {
  const s = run();
  s.frame(0); s.frame(80, null); s.frame(150); s.frame(200, 'fist'); s.frame(250);
  assert.equal(s.events.length, 0);
  s.frame(300); s.frame(400);
  assert.deepEqual(s.events, [['open',400]]);
});
test('severe frame drops still allow a pose without moving on stale travel', () => {
  const s = run();
  for (let i = 0; i < 6; i++) s.frame(i * 400, 'open', .2 + i * .1);
  assert.deepEqual(s.events, [['open',400]]);
  assert.equal(s.az, 0);
});
test('disabled motion and zero speed respect the controls', () => {
  for (const lock of [false, true]) {
    const s = run();
    for (let i = 0; i < 30; i++) s.frame(i*50, 'open', .7-i*.01, .4+i*.01, lock ? 1+i*.02 : 1, lock ? 200 : 0, !lock);
    assert.equal(s.az, 0); assert.equal(s.el, 0); assert.equal(s.zoom, 1);
    assert.equal(s.events.length, 1);
  }
});
test('zoom responds to camera distance and recalibrates on a new hand', () => {
  const s = run();
  for (let i = 0; i < 50; i++) s.frame(i*50, 'open', .5, .5, 1 + Math.min(.5, Math.max(0,i-10)*.05));
  assert.ok(s.zoom < .8 && s.zoom >= .62);
  const z = s.zoom;
  s.frame(2600, null);
  for (let i = 0; i < 30; i++) s.frame(3000 + i*60, 'fist', .4, .5, .8);
  assert.ok(Math.abs(s.zoom - z) < .001);
});
test('desktop still uses its joystick, with a neutral middle', () => {
  const s = run(false);
  for (let i = 0; i < 15; i++) s.frame(i * 50, 'open', .2);
  assert.ok(s.frame(750,'open',.2).vaz > .5);
  assert.deepEqual(s.events, [['open',300]]);
  for (let i = 0; i < 15; i++) s.frame(800+i*50, 'open', .5);
  assert.equal(s.frame(1600).vaz,0);
});
test('rejects invalid and tiny hands', () => {
  const t = new Tracker(true);
  const bad = hand(); bad[1].x = NaN;
  for (const lm of [[], null, bad, hand('open',.5,.5,.1)]) assert.equal(t.measure(lm,360,640),null);
});
