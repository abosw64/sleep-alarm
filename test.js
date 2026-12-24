// Open test.html to run. ?part=0/2 runs half of the tests.

const { Detector, nextTarget } = globalThis.SleepCore;
const MIN = 60000, T0 = new Date(2026, 0, 5, 23, 0).getTime();
// Simulate a night; noise(minute, second) returns loudness in dB.
function night(noise, { hours = 8, windowMin = 45 } = {}) {
  const target = T0 + hours * 60 * MIN;
  const d = new Detector({ start: T0, target, windowMin });
  for (let t = T0; t <= target + MIN; t += 1000) {
    const m = (t - T0) / MIN;
    d.addSecond(t, noise(m, Math.floor((t - T0) / 1000)));
    const why = d.decide(t);
    if (why) return { why, minute: m, d };
  }
  return { why: null, d };
}
const quiet = (m, s) => -60 + (s % 3);
const stir = s => (s % 6 === 0 ? -35 : -60);
test('silent night rings exactly at the target', () => {
  const r = night(quiet); assert.equal(r.why, 'target'); assert.equal(r.minute, 480);
});
test('stirring inside the window rings early', () => {
  const r = night((m, s) => (m > 450 ? stir(s) : quiet(m, s)));
  assert.equal(r.why, 'light'); assert.ok(r.minute > 450 && r.minute < 460, String(r.minute));
});
test('stirring before the window does not ring', () => {
  const r = night((m, s) => (m > 300 && m < 420 ? stir(s) : quiet(m, s)));
  assert.equal(r.why, 'target');
});
test('one bang does not ring', () => {
  const r = night((m, s) => (s === 455 * 60 ? -10 : quiet(m, s))); assert.equal(r.why, 'target');
});
test('fan switching on is treated as background', () => {
  const r = night((m, s) => (m > 200 ? -40 : -60) + (s % 3)); assert.equal(r.why, 'target');
});
test('rain starting inside the window does not ring', () => {
  const r = night((m, s) => (m > 455 ? -38 + (s * 7) % 5 : quiet(m, s))); assert.equal(r.why, 'target');
});
test('stirring is still noticed during rain', () => {
  const r = night((m, s) => (m > 450 && s % 6 === 0 ? -20 : m > 100 ? -38 + (s * 7) % 5 : quiet(m, s)));
  assert.equal(r.why, 'light'); assert.ok(r.minute > 450 && r.minute < 460, String(r.minute));
});
test('steady snoring all night does not ring early', () => {
  const r = night((m, s) => (s % 4 === 0 ? -35 : -60)); assert.equal(r.why, 'target');
});
test('respects a shorter window', () => {
  const r = night((m, s) => (m > 440 ? stir(s) : quiet(m, s)), { windowMin: 20 });
  assert.ok(r.minute >= 460);
});
test('sleep onset follows restlessness', () => {
  const r = night((m, s) => (m < 25 ? stir(s) : quiet(m, s)));
  const on = (r.d.onset - T0) / MIN; assert.ok(on > 15 && on < 40, String(on));
});
test('no microphone still rings at target', () => {
  const r = night(() => null); assert.equal(r.why, 'target'); assert.equal(r.minute, 480);
});
test('lying still from the start is not instant sleep', () => {
  const on = (night(quiet).d.onset - T0) / MIN; assert.ok(on >= 10 && on < 15, String(on));
});
test('microphone cutting out is a gap, not quiet sleep', () => {
  const d = new Detector({ start: T0, target: T0 + 480 * MIN });
  for (let s = 0; s <= 3600; s++) d.addSecond(T0 + s * 1000, s < 1800 ? quiet(0, s) : null, 0.02);
  assert.ok(d.gaps.length >= 58, String(d.gaps.length)); assert.ok(d.epochs.length <= 61, String(d.epochs.length));
});
test('a minute of pure digital silence counts as a dead microphone', () => {
  const d = new Detector({ start: T0, target: T0 + 480 * MIN });
  for (let s = 0; s <= 3600; s++) d.addSecond(T0 + s * 1000, s < 1800 ? quiet(0, s) : -120, 0.02);
  assert.ok(d.micDead); assert.ok(d.gaps.length >= 55, String(d.gaps.length));
  for (let s = 3601; s <= 3700; s++) d.addSecond(T0 + s * 1000, -60, 0);
  assert.ok(!d.micDead);
});
test('target rolls to tomorrow', () => {
  assert.equal(nextTarget('07:00', T0) - T0, 8 * 60 * MIN);
  assert.equal(nextTarget('23:30', T0) - T0, 30 * MIN);
});
