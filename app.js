(() => {
  const { Detector, nextTarget } = SleepCore;
  const $ = id => document.getElementById(id);
  const fmt = t => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const load = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const app = window.app = { det: null, ringing: false, snoozeUntil: null, reason: null, micOk: false, get sound() { return chime && { level: chime.out.gain.value, firm: chime.firm }; } };
  let chime = null;
  let ctx, stream, analyser, buf, lock, timer, peak = null, motion = 0, lastSec = 0, savedCount = 0, micRetry = 0;

  const session = type => { try { if (navigator.audioSession) navigator.audioSession.type = type; } catch {} };
  const show = id => ['setup', 'night', 'ring'].forEach(s => { $(s).hidden = s !== id; });

  async function keepAwake() {
    try {
      if (!lock || lock.released) lock = await navigator.wakeLock.request('screen');
      return true;
    } catch { return false; }
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && (app.det || app.ringing)) { keepAwake(); ctx?.resume(); }
  });

  function onMotion(e) {
    const a = e.acceleration;
    if (a && a.x !== null) motion = Math.max(motion, Math.hypot(a.x, a.y, a.z));
  }
  function closeMic() {
    stream?.getTracks().forEach(t => t.stop());
    stream = analyser = null; app.micOk = false;
  }
  async function openMic() {
    closeMic();
    session('play-and-record');
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    const src = ctx.createMediaStreamSource(stream), hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 100;
    analyser = ctx.createAnalyser(); analyser.fftSize = 8192;
    buf = new Float32Array(analyser.fftSize);
    src.connect(hp).connect(analyser);
    app.micOk = true;
  }
  const micLive = () => {
    const t = stream?.getAudioTracks()[0];
    return !!(analyser && t && t.readyState === 'live' && !t.muted && ctx.state === 'running');
  };

  async function begin(saved) {
    $('msg').textContent = '';
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    ctx.resume();
    try { // must be asked for directly from the tap
      if (window.DeviceMotionEvent?.requestPermission) await DeviceMotionEvent.requestPermission();
    } catch {}
    try { await openMic(); } catch (e) {
      closeMic();
      $('msg').textContent = 'Microphone access is needed. Allow it for this site in Safari, then try again. (' + e.name + ')';
      return;
    }
    if (!await keepAwake()) {
      closeMic();
      $('msg').textContent = "The screen can't be kept on. Turn off Low Power Mode and try again.";
      return;
    }
    const now = Date.now();
    app.det = new Detector(saved || { start: now, target: nextTarget($('time').value, now), windowMin: +$('win').value });
    save('settings', { time: $('time').value, win: $('win').value });
    window.addEventListener('devicemotion', onMotion);
    peak = null; motion = 0; lastSec = now; savedCount = 0;
    persist(); show('night'); run();
  }
  const persist = () => {
    const { start, target, windowMin, epochs, onset, gaps } = app.det;
    save('session', { start, target, windowMin, epochs, onset, gaps });
  };
  const run = () => { clearInterval(timer); timer = setInterval(tick, 150); tick(); };

  function tick() {
    const now = Date.now();
    if (app.snoozeUntil) {
      if (now >= app.snoozeUntil) { app.snoozeUntil = null; ring(app.reason); }
      else paint(now, 'Snoozing until ' + fmt(app.snoozeUntil));
      return;
    }
    if (!app.det || app.ringing) return;
    if (micLive()) {
      analyser.getFloatTimeDomainData(buf);
      let s = 0; for (const v of buf) s += v * v;
      peak = Math.max(peak ?? -120, 10 * Math.log10(s / buf.length + 1e-12));
    }
    if (now - lastSec >= 1000) {
      app.det.addSecond(now, peak, motion);
      app.micOk = micLive() && !app.det.micDead;
      peak = null; motion = 0; lastSec = now;
      if (!app.micOk && now - micRetry > 30000) { micRetry = now; ctx.resume(); openMic().catch(() => {}); }
      const count = app.det.epochs.length + app.det.gaps.length;
      if (count !== savedCount) { savedCount = count; persist(); }
      paint(now, 'Alarm by ' + fmt(app.det.target) + (app.micOk ? '' : ' · microphone interrupted'));
    }
    const why = app.det.decide(now);
    if (why) ring(why);
  }
  function paint(now, text) {
    $('clock').textContent = fmt(now); $('state').textContent = text;
    const m = Math.floor(now / 60000); // drift slowly to avoid screen burn-in
    $('face').style.transform = `translate(${(m % 9 - 4) * 5}px,${(m % 13 - 6) * 9}px)`;
  }

  // Soft, slow tones that build up over rampSec. If they're ignored, a firmer chime takes over.
  // Once the latest wake time passes, the build-up is cut short so it can't let you oversleep.
  function startSound(rampSec, target = Infinity) {
    stopSound();
    session('playback'); // full speaker volume, not affected by silent mode
    ctx.resume();
    const out = ctx.createGain(); out.connect(ctx.destination);
    const echo = ctx.createDelay(1), back = ctx.createGain();
    echo.delayTime.value = 0.45; back.gain.value = 0.3;
    echo.connect(back).connect(echo); echo.connect(out);
    const rise = (from, sec, to = 0.5) => {
      out.gain.cancelScheduledValues(ctx.currentTime);
      out.gain.setValueAtTime(from, ctx.currentTime);
      out.gain.exponentialRampToValueAtTime(to, ctx.currentTime + sec);
    };
    rise(0.02, rampSec);
    const c = chime = { out, firm: false, id: 0 };
    let fullAt = Date.now() + rampSec * 1000, step = 0;
    const tone = (f, delay, attack, length, level, type) => {
      const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime + 0.05 + delay;
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(level, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + length);
      o.connect(g); g.connect(out); if (type === 'sine') g.connect(echo);
      o.start(t); o.stop(t + length + 0.05);
    };
    // Four calm chords, each played as a slow rising phrase
    const chords = [[196, 247, 294, 370], [165, 196, 247, 294], [131, 196, 247, 330], [147, 220, 294, 330]];
    const beat = () => {
      if (chime !== c) return;
      if (ctx.state !== 'running') { ctx.resume(); c.id = setTimeout(beat, 500); return; }
      const now = Date.now();
      if (now >= target && fullAt > now + 45000) { fullAt = now + 45000; rise(Math.max(0.02, out.gain.value), 45); }
      if (!c.firm && now > fullAt + 90000) { c.firm = true; rise(Math.max(0.02, out.gain.value), 15, 0.9); }
      const gap = c.firm ? 0.26 : 0.48;
      chords[step++ % chords.length].forEach((f, i) => {
        // Low and warm; the quiet octave keeps it audible on a phone speaker. The firm version moves up to be heard.
        tone(f, i * gap, 0.08, 2.6, 0.5, 'sine');
        tone(f * 2, i * gap, 0.06, 1.4, c.firm ? 0.35 : 0.08, 'sine');
        if (c.firm) tone(f * 4, i * gap, 0.03, 0.8, 0.15, 'sine');
      });
      c.id = setTimeout(beat, c.firm ? 1500 : 4200);
    };
    beat();
  }
  function stopSound() {
    if (!chime) return;
    clearTimeout(chime.id); chime.out.disconnect(); chime = null;
  }
  function ring(why) {
    app.ringing = true; app.reason = why; app.rangAt ||= Date.now();
    closeMic();
    // Up to 4 minutes when there's time to spare, quicker at the latest wake time or after a snooze past it
    startSound(why === 'light' && Date.now() < app.det.target ? 240 : 60, app.det.target);
    $('ringTime').textContent = fmt(Date.now());
    $('why').textContent = why === 'light' ? 'You seemed to be sleeping lightly.' : 'This is your latest wake time.';
    show('ring');
  }
  function finish() {
    clearInterval(timer); stopSound(); closeMic();
    window.removeEventListener('devicemotion', onMotion);
    lock?.release().catch(() => {}); lock = null;
    const { start, target, onset, epochs, gaps } = app.det;
    save('nights', [...load('nights', []), { start, target, onset, wokeAt: app.rangAt || null, reason: app.reason || 'cancelled', epochs, gaps }].slice(-14));
    localStorage.removeItem('session');
    // Compact: e = [seconds since start, activity in thousandths] per half minute, x = half minutes without a microphone
    queue({ start, target, onset, wokeAt: app.rangAt || null, stoppedAt: Date.now(), reason: app.reason || 'cancelled', window: app.det.windowMin,
      e: epochs.map(x => [Math.round((x.t - start) / 1000), Math.round(x.s * 1000)]), x: gaps.map(t => Math.round((t - start) / 1000)) });
    Object.assign(app, { det: null, ringing: false, snoozeUntil: null, reason: null, rangAt: null });
    refresh(); show('setup');
  }
  // Optional: send each night to the user's own Google Form. The form address is only stored on the phone,
  // set by opening the page once with #sync=FORM_ID,ENTRY_ID. Unsent nights wait in 'outbox'.
  let sending = false;
  async function flush() {
    const sync = load('sync', null);
    if (!sync) { $('sync').textContent = 'Not connected to a Google Form. Night data stays on this phone.'; return; }
    if (sending) return;
    sending = true;
    try {
      for (let box = load('outbox', []); box.length; box = load('outbox', [])) {
        $('sync').textContent = 'Sending night data…';
        // Google doesn't let the page read the reply, so this only proves the request went out.
        await fetch(`https://docs.google.com/forms/d/e/${sync.form}/formResponse`, {
          method: 'POST', mode: 'no-cors', body: new URLSearchParams({ ['entry.' + sync.entry]: JSON.stringify(box[0]) })
        });
        save('outbox', box.slice(1));
      }
      $('sync').textContent = `Night times and activity levels are sent to the linked Google Form. Phone ID: ${deviceId().slice(0, 6)}`;
    } catch { $('sync').textContent = "Couldn't send the night data. It will retry when you're online."; }
    sending = false;
  }
  // Random per-phone ID, so nights from different phones can be told apart without a name.
  function deviceId() {
    let id = load('deviceId', null);
    if (!id) { id = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join(''); save('deviceId', id); }
    return id;
  }
  const queue = item => { if (load('sync', null)) { save('outbox', [...load('outbox', []), { id: deviceId(), ...item }].slice(-14)); flush(); } };
  function readSetupLink() {
    const m = decodeURIComponent(location.hash).match(/#sync=([\w-]+),\s*(\d+)/);
    if (!m) return;
    save('sync', { form: m[1], entry: m[2] });
    history.replaceState(null, '', location.pathname);
    queue({ test: true, at: Date.now() });
  }
  function hold(btn, fn) {
    let t; const label = btn.textContent;
    const end = () => { clearTimeout(t); btn.textContent = label; };
    btn.addEventListener('pointerdown', () => { btn.textContent = 'Keep holding…'; t = setTimeout(() => { end(); fn(); }, 1200); });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(e => btn.addEventListener(e, end));
    btn.addEventListener('contextmenu', e => e.preventDefault());
  }
  function refresh() {
    const s = load('session', null), n = load('nights', []), l = n[n.length - 1];
    $('resume').hidden = !(s && s.target > Date.now());
    $('export').hidden = !n.length;
    $('last').textContent = l ? `Last night: started ${fmt(l.start)}, ` + (l.onset ? `settled by about ${fmt(l.onset)}, ` : '') +
      (l.wokeAt ? `alarm at ${fmt(l.wokeAt)} (${l.reason === 'light' ? 'light sleep' : 'latest time'}).` : 'ended by you.') +
      (l.gaps?.length ? ` The microphone was off for about ${Math.ceil(l.gaps.length / 2)} min.` : '') : '';
  }

  $('start').onclick = () => begin();
  $('resume').onclick = () => begin(load('session', null));
  $('testBtn').onclick = () => {
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    startSound(12); setTimeout(() => { if (!app.ringing) stopSound(); }, 18000); // sped-up preview
  };
  $('snooze').onclick = () => { stopSound(); app.ringing = false; app.snoozeUntil = Date.now() + 5 * 60000; show('night'); };
  $('export').onclick = () => {
    const rows = ['night_start,time,activity'];
    load('nights', []).forEach(n => n.epochs.forEach(e => rows.push([new Date(n.start).toISOString(), new Date(e.t).toISOString(), e.s].join())));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/csv' })); a.download = 'sleep-alarm.csv'; a.click();
  };
  hold($('stop'), finish); hold($('cancel'), finish);
  const st = load('settings', null); if (st) { $('time').value = st.time; $('win').value = st.win; }
  const showWindow = () => { $('winText').textContent = +$('win').value ? $('win').value + ' minutes' : '0 minutes (ring only at the set time)'; };
  $('win').addEventListener('input', showWindow); showWindow();
  refresh();
  readSetupLink(); flush();
  window.addEventListener('online', flush);
  window.addEventListener('hashchange', readSetupLink);
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
})();
