'use strict';
const $ = id => document.getElementById(id);
const prefs = Object.assign({ countdown: 10, beeps: true, front: true, quality: '1080', from: 0, sync: 80 },
  JSON.parse(localStorage.getItem('takes.prefs') || '{}'));
const savePrefs = () => localStorage.setItem('takes.prefs', JSON.stringify(prefs));
const clock = s => { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); };
const say = t => { $('status').textContent = t; };

// Takes and the chosen song live on the phone, in IndexedDB.
const db = new Promise((ok, no) => {
  const r = indexedDB.open('takes', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('takes', { keyPath: 'id' }); r.result.createObjectStore('kv'); };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function tx(store, mode, work) {
  const t = (await db).transaction(store, mode), req = work(t.objectStore(store));
  return new Promise((ok, no) => { t.oncomplete = () => ok(req.result); t.onerror = t.onabort = () => no(t.error); });
}

let stream, audio, song, take, previewNode, lock, takes = [];

async function startCamera() {
  stream?.getTracks().forEach(t => t.stop());
  stream = null; $('rec').disabled = true; say('Starting the camera');
  const long = prefs.quality === '2160' ? 3840 : 1920;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
      facingMode: prefs.front ? 'user' : 'environment',
      width: { ideal: long }, height: { ideal: long * 9 / 16 }, frameRate: { ideal: 30 } } });
  } catch (e) {
    say(e.name === 'NotAllowedError' ? 'Camera access is off. Allow it for this site, then reopen.' : 'The camera couldn’t start.');
    return;
  }
  $('cam').srcObject = stream; $('cam').classList.toggle('front', prefs.front);
  $('cam').play().catch(() => {});
  $('rec').disabled = false; say('Ready');
}
$('cam').onresize = () => { if (!take && $('cam').videoWidth) say(`${$('cam').videoWidth} × ${$('cam').videoHeight}`); };

// Sound. Must first be called from a tap.
function sound() {
  if (!audio) {
    if (navigator.audioSession) navigator.audioSession.type = 'playback';   // play even with the ringer off
    audio = new AudioContext();
  }
  audio.resume();
  return audio;
}
async function decode() {
  if (song && !song.buffer) song.buffer = await sound().decodeAudioData(await song.blob.arrayBuffer());
  return song?.buffer;
}
function showSong() {
  $('title').textContent = song ? song.name : 'Choose a song';
  $('detail').textContent = song ? (prefs.from ? `from ${clock(prefs.from)}` : 'Tap to change') : 'Tap to add your music';
  $('preview').hidden = !song;
}
function stopPreview() { try { previewNode?.stop(); } catch {} previewNode = null; $('preview').textContent = 'Play'; }

$('pick').onchange = async () => {
  const f = $('pick').files[0]; $('pick').value = '';
  if (!f) return;
  stopPreview(); say('Loading your song');
  try {
    const next = { name: f.name.replace(/\.[^.]+$/, ''), blob: f };
    next.buffer = await sound().decodeAudioData(await f.arrayBuffer());
    song = next; prefs.from = 0; savePrefs(); showSong(); say('Ready');
    await tx('kv', 'readwrite', s => s.put({ name: song.name, blob: f }, 'song'));
  } catch { say('That song couldn’t be opened. Try an MP3, WAV or M4A file.'); }
};
$('song').onclick = $('change').onclick = () => { $('settings').close(); sound(); $('pick').click(); };
$('preview').onclick = async () => {
  if (previewNode) return stopPreview();
  sound();
  const buffer = await decode();
  previewNode = audio.createBufferSource(); previewNode.buffer = buffer;
  previewNode.connect(audio.destination); previewNode.onended = stopPreview;
  previewNode.start(0, Math.min(prefs.from, buffer.duration - 1)); $('preview').textContent = 'Pause';
};

function beep(at, high) {
  const o = audio.createOscillator(), g = audio.createGain();
  o.frequency.value = high ? 1320 : 880; g.gain.value = .25;
  o.connect(g).connect(audio.destination); o.start(at); o.stop(at + .09);
  return o;
}

async function begin() {
  if (take || !stream) return;
  if (!song && !confirm('Record without music?')) return;
  stopPreview(); sound();
  const t = take = { nodes: [], chunks: [], keep: false };
  document.body.classList.add('busy'); $('over').classList.add('show'); $('time').textContent = ''; $('stop').textContent = 'Cancel';
  navigator.wakeLock?.request('screen').then(l => { lock = l; }, () => {});
  try {
    const buffer = await decode();
    await audio.resume();
    if (take !== t) return;
    // The file gets the picture plus the clean song only: no microphone, so no room noise.
    const out = audio.createMediaStreamDestination();
    const hush = audio.createConstantSource(); hush.offset.value = 0; hush.connect(out); hush.start(); t.nodes.push(hush);
    const zero = t.zero = audio.currentTime + prefs.countdown + .2;
    if (prefs.beeps) for (let i = Math.min(3, prefs.countdown - 1); i > 0; i--) t.nodes.push(beep(zero - i, i === 1));
    if (buffer) {
      const from = Math.min(prefs.from, Math.max(0, buffer.duration - 1));
      const src = audio.createBufferSource(); src.buffer = buffer;
      // What is heard leaves the speaker a moment late, so the copy in the file is held back to match.
      const delay = audio.createDelay(1); delay.delayTime.value = (audio.outputLatency || 0) + prefs.sync / 1000;
      src.connect(audio.destination); src.connect(delay).connect(out);
      src.start(zero, from); t.nodes.push(src);
      t.length = buffer.duration - from;
    }
    const type = ['video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4', 'video/webm'].find(m => MediaRecorder.isTypeSupported(m));
    t.recorder = new MediaRecorder(new MediaStream([...stream.getVideoTracks(), ...out.stream.getAudioTracks()]),
      { mimeType: type, videoBitsPerSecond: prefs.quality === '2160' ? 40e6 : 16e6, audioBitsPerSecond: 256000 });
    t.recorder.ondataavailable = e => { if (e.data.size) t.chunks.push(e.data); };
    t.recorder.onstop = () => finish(t);
    t.recorder.onerror = () => { say('The camera stopped. Try again.'); stop(); };
    tick(t);
  } catch { say('The take couldn’t start. Try again.'); t.keep = false; reset(t); }
}

function tick(t) {
  if (take !== t || t.stopped) return;
  const left = t.zero - audio.currentTime;
  if (left <= .3 && t.recorder.state === 'inactive') t.recorder.start(1000);
  if (left > 0) $('count').textContent = Math.min(prefs.countdown, Math.ceil(left));
  else {
    t.keep = true; $('count').textContent = ''; $('stop').textContent = 'Stop';
    $('time').textContent = '● ' + clock(-left) + (t.length ? ' / ' + clock(t.length) : '');
    if (t.length && -left > t.length + 1) return stop();
  }
  setTimeout(tick, 50, t);
}

// During the countdown this cancels and leaves nothing behind. After it, the take is kept.
function stop() {
  const t = take;
  if (!t || t.stopped) return;
  t.stopped = true;
  t.nodes.forEach(n => { try { n.stop(); } catch {} });
  if (t.recorder?.state === 'recording') { $('time').textContent = 'Saving'; t.recorder.stop(); } else reset(t);
}
function reset(t) {
  if (take !== t) return;
  take = null; document.body.classList.remove('busy'); $('over').classList.remove('show'); $('count').textContent = '';
  lock?.release().catch(() => {});
}
async function finish(t) {
  if (t.keep && t.chunks.length) {
    const blob = new Blob(t.chunks, { type: t.recorder.mimeType });
    const title = (song ? song.name : 'No song').replace(/[\/\\:?%*|"<>]/g, ' ');
    const n = 1 + Math.max(0, ...takes.filter(k => k.title === title).map(k => k.n));
    const item = { id: Date.now(), title, n, blob };
    takes.unshift(item); count();
    try { await tx('takes', 'readwrite', s => s.put(item)); say(`Take ${n} saved. Open Takes to add it to Photos.`); }
    catch { say('The phone is out of space. Save this take to Photos now, before closing.'); }
  }
  reset(t);
}

const fileName = k => `${k.title} - Take ${k.n}.${k.blob.type.includes('mp4') ? 'mp4' : 'webm'}`;
const count = () => { $('openTakes').textContent = takes.length ? `Takes (${takes.length})` : 'Takes'; };
let urls = [];
function draw() {
  urls.forEach(URL.revokeObjectURL); urls = [];
  $('list').replaceChildren(...takes.map(k => {
    const row = document.createElement('div'); row.className = 'take';
    const bar = document.createElement('div');
    const name = document.createElement('span'); name.textContent = `${k.title} - Take ${k.n}`;
    const button = (text, act) => { const b = document.createElement('button'); b.className = 'pill'; b.textContent = text; b.onclick = act; return b; };
    const watch = button('Watch', () => {
      const v = document.createElement('video'); v.controls = true; v.playsInline = true;
      v.src = URL.createObjectURL(k.blob); urls.push(v.src); row.prepend(v); v.play().catch(() => {}); watch.remove();
    });
    const save = button('Save', async () => {
      const file = new File([k.blob], fileName(k), { type: k.blob.type.split(';')[0] });
      if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] }).catch(() => {});
      const a = document.createElement('a'); a.href = URL.createObjectURL(file); a.download = file.name; a.click(); urls.push(a.href);
    });
    const del = button('Delete', async () => {
      if (!confirm(`Delete ${name.textContent}? This can’t be undone.`)) return;
      await tx('takes', 'readwrite', s => s.delete(k.id)); takes = takes.filter(x => x !== k); count(); draw();
    });
    bar.append(name, watch, save, del); row.append(bar); return row;
  }));
  if (!takes.length) $('list').textContent = 'Your takes will show up here.';
}

function choices(el, options, get, set) {
  const paint = () => el.replaceChildren(...options.map(([value, label]) => {
    const b = document.createElement('button'); b.textContent = label; b.className = get() === value ? 'on' : '';
    b.onclick = () => { if (get() === value) return; set(value); savePrefs(); paint(); };
    return b;
  }));
  paint();
}
choices($('lens'), [[true, 'Front'], [false, 'Back']], () => prefs.front, v => { prefs.front = v; startCamera(); });
choices($('countdown'), [3, 5, 10, 30].map(n => [n, n + ' s']), () => prefs.countdown, v => { prefs.countdown = v; });

$('rec').onclick = begin;
$('stop').onclick = stop;
$('openTakes').onclick = () => { stopPreview(); draw(); $('takes').showModal(); };
$('openSettings').onclick = () => {
  stopPreview();
  $('quality').value = prefs.quality; $('beeps').checked = prefs.beeps; $('from').value = prefs.from;
  $('sync').value = prefs.sync; $('syncOut').textContent = prefs.sync + ' ms';
  $('settings').showModal();
};
$('quality').onchange = () => { prefs.quality = $('quality').value; savePrefs(); startCamera(); };
$('beeps').onchange = () => { prefs.beeps = $('beeps').checked; savePrefs(); };
$('from').oninput = () => { prefs.from = Math.max(0, +$('from').value || 0); savePrefs(); showSong(); };
$('sync').oninput = () => { prefs.sync = +$('sync').value; $('syncOut').textContent = prefs.sync + ' ms'; savePrefs(); };
document.querySelectorAll('[data-close]').forEach(b => { b.onclick = () => b.closest('dialog').close(); });
$('takes').onclose = () => { $('list').replaceChildren(); };

// Leaving the app ends the take, and the camera restarts on return.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { stopPreview(); stop(); }
  else if (!stream || stream.getVideoTracks()[0].readyState === 'ended') startCamera();
});

(async () => {
  try {
    song = await tx('kv', 'readonly', s => s.get('song')) || null;
    takes = (await tx('takes', 'readonly', s => s.getAll())).reverse();
  } catch {}
  showSong(); count();
  navigator.storage?.persist?.();
  navigator.serviceWorker?.register('sw.js').catch(() => {});
  startCamera();
})();
