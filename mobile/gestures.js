'use strict';

// Pure landmark processing. Angles are radians, times are monotonic milliseconds.
class GestureTracker {
  constructor(mobile) {
    this.mobile = mobile;
    this.reset();
  }
  reset() {
    this.stable = 'none';
    this.pinched = false;
    this.lastSeen = -Infinity;
    this.recenter();
  }
  recenter() {
    this.previous = null;
    this.candidate = null;
    this.motion = null;
  }
  // Keep a brief dropout from replaying a gesture. Never bridge it with motion.
  miss(now) {
    this.recenter();
    if (now - this.lastSeen > 550) {
      this.stable = 'none';
      this.pinched = false;
    }
  }
  measure(lm, width, height) {
    if (!lm || lm.length !== 21 || !width || !height) return null;
    for (const p of lm) {
      if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    }
    // MediaPipe normalizes x and y separately. Compare distances in the same unit.
    const unit = Math.min(width, height);
    const d = (a, b) => Math.hypot((lm[a].x - lm[b].x) * width,
                                  (lm[a].y - lm[b].y) * height) / unit;
    const length = d(0, 9), span = d(5, 17);
    const size = length * .65 + span * .35;
    const palm = [0, 5, 9, 13, 17];
    const mean = k => palm.reduce((sum, i) => sum + lm[i][k], 0) / palm.length;
    const x = 1 - mean('x'), y = mean('y');
    if (x < 0 || x > 1 || y < 0 || y > 1 || length < .04 || span < .025 ||
        size > 1 || span > length * 2.4 || length > span * 4) return null;

    const up = [8, 12, 16, 20].map(i => d(i, 0) > d(i - 2, 0) * 1.12);
    const count = up.filter(Boolean).length;
    const ratio = d(4, 8) / length;
    this.pinched = up.slice(1).filter(Boolean).length >= 2 &&
      ratio < (this.pinched ? .46 : this.mobile ? .34 : .30);
    const pose = this.pinched ? 'pinch' : count <= 1 ? 'fist' :
      count >= (this.mobile ? 3 : 4) ? 'open' : 'none';
    return { x, y, size, pose, aspect: width / height, tip: lm[9] };
  }
  update(lm, width, height, now, zoom, speed, allowMotion) {
    const sample = this.measure(lm, width, height);
    if (!sample) { this.miss(now); return null; }
    const prev = this.previous, dt = now - this.lastSeen;
    const { x, y, pose, size } = sample;
    // A discontinuity is a new starting position, never an instruction to spin.
    if (prev && (dt > 550 || dt <= 0 || prev.aspect !== sample.aspect ||
        Math.hypot(x - prev.x, y - prev.y) > .17 ||
        size > prev.size * 1.55 || prev.size > size * 1.55)) this.recenter();
    // Very slow devices may still confirm a pose, without integrating stale travel.
    if (dt > 320) this.motion = null;
    if (pose !== this.candidate) {
      this.candidate = pose;
      this.since = now;
      this.motion = null;
    }
    this.previous = sample;
    this.lastSeen = now;
    const hold = this.mobile ? (pose === 'pinch' ? 90 : pose === 'none' ? 180 : 115)
                             : (pose === 'pinch' ? 150 : pose === 'none' ? 500 : 300);
    const old = this.stable;
    if (now - this.since >= hold) this.stable = pose;
    const out = { pose: this.stable, old, az: 0, el: 0, zoom, vaz: 0, vel: 0 };
    if (!allowMotion || pose === 'pinch' || (this.mobile && (pose === 'none' || pose !== this.stable))) {
      this.motion = null;
      return out;
    }
    const k = Math.min(3, Math.max(0, Number(speed) / 100 || 0));
    const m = this.motion;
    if (!m) {
      this.motion = { x, y, size, ax: x, ay: y, base: size, zoom, start: now,
                      before: sample, vx: 0, vy: 0 };
      return out;
    }
    const bound = (v, max) => Math.max(-max, Math.min(max, v));
    const blend = tau => 1 - Math.exp(-dt / tau);
    if (this.mobile) {
      // Three-sample median rejects single-frame glitches. Only move the part
      // outside a small dead band. A stationary off-centre hand gives zero.
      const median = (a, b, c) => a + b + c - Math.min(a, b, c) - Math.max(a, b, c);
      const filtered = key => median(m.before[key], prev[key], sample[key]);
      m.x += (filtered('x') - m.x) * blend(46);
      m.y += (filtered('y') - m.y) * blend(46);
      m.size += (filtered('size') - m.size) * blend(90);
      m.before = prev;
      const dx = m.x - m.ax, dy = m.y - m.ay;
      const moveX = dx - bound(dx, .014), moveY = dy - bound(dy, .018);
      m.ax += moveX;
      m.ay += moveY;
      // Discard excess travel at low frame rates instead of queuing it up.
      const seconds = Math.min(dt, 90) / 1000;
      out.az = bound(moveX * 3.4 * k, 1.65 * seconds);
      out.el = bound(-moveY * 1.1 * k, .60 * seconds);
    } else {
      // Preserve the original desktop joystick control and central resting zone.
      m.vx += ((.5 - sample.tip.x) * 2 - m.vx) * .35;
      m.vy += ((sample.tip.y - .5) * 2 - m.vy) * .35;
      out.vaz = (m.vx - bound(m.vx, .25)) * 2.2 * k;
      out.vel = -(m.vy - bound(m.vy, .25)) * k;
      m.size += (size - m.size) * .18;
    }
    if (now - m.start < 140) m.base = m.size;
    const ratio = Math.log(m.base / m.size);
    const target = m.zoom * Math.exp((ratio - bound(ratio, .09)) * 1.2);
    out.zoom += (Math.min(1.45, Math.max(.62, target)) - zoom) * blend(165);
    return out;
  }
}

if (typeof module !== 'undefined') module.exports = GestureTracker;
