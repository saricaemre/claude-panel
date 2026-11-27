// Sesli dikte: yazma kutusundaki mikrofon düğmesi (sohbet ve yeni sohbet ekranı), ⌘⇧Space.
// Mikrofon burada açılır (getUserMedia, yankı/gürültü bastırma açık), ses 16 kHz Int16 PCM'e çevrilip ana sürece gider
// (dikte.js → native/build/dikte: Apple'ın cihaz üstü dikte motoru). Metin konuştukça imlecin yerine yazılır; kutu bu sırada
// salt okunur. Düğme ya da ⌘⇧Space bitirir (metin kutuda kalır), Enter bitirip gönderir, Esc iptal eder (kutu eski hâline döner).
let dict = null; // { id, input, btn, before, after, orig, final, volatile, phase: 'starting'|'live'|'finishing', send, ... }
const DICT_TIMEOUT_MS = 12000; // bitirdikten sonra son metin bu sürede gelmezse eldeki metinle kapanır

// Yazma kutusuna bağlı mikrofon düğmesi. onSubmit: Enter'la bitirince çağrılır (sohbette submit, yeni sohbette başlat).
function dictationButton(input, onSubmit) {
  const wave = h('span', { class: 'dict-wave' }, ...[0, 1, 2, 3, 4].map(() => h('i')));
  const btn = h('button', { class: 'dict-btn', title: 'Sesli dikte (⌘⇧Space) · Enter bitirip gönderir, Esc iptal',
    onclick: (e) => { e.preventDefault(); toggleDictation(input); } }, icon('mic', 16), wave,
    h('span', { class: 'dict-label' }));
  input.__dict = { btn, onSubmit };
  return btn;
}

function toggleDictation(input) {
  if (dict && dict.input === input) { if (dict.phase !== 'finishing') finishDictation(false); return; }
  if (dict) cancelDictation();
  startDictation(input);
}

// Menüdeki ⌘⇧Space: odaktaki yazma kutusu, yoksa görünen ilk kutu
function dictateShortcut() {
  if (dict) { if (dict.phase !== 'finishing') finishDictation(false); return; }
  const focused = document.activeElement;
  const input = focused?.__dict ? focused
    : [...document.querySelectorAll('textarea')].find((t) => t.__dict && t.offsetParent && !t.closest('[hidden]'));
  if (!input) return toast('Dikte için bir yazma kutusu açın.');
  input.focus();
  startDictation(input);
}

async function startDictation(input) {
  const { btn } = input.__dict;
  const v = input.value;
  const a = input.selectionStart ?? v.length, b = input.selectionEnd ?? v.length;
  const d = dict = { input, btn, orig: v, before: v.slice(0, a), after: v.slice(b), final: '', volatile: '', phase: 'starting', send: false };
  setDictUi(d);
  const r = await window.panel.dikteStart();
  if (dict !== d) { if (r?.id) window.panel.dikteCancel(r.id); return; }
  if (r?.error) { endDictation(d); if (r.code === 'mic') window.panel.dikteMicSettings(); return toast(r.error, 6000); }
  d.id = r.id;
  try {
    d.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
  } catch (e) {
    window.panel.dikteCancel(d.id);
    endDictation(d);
    return toast(e?.name === 'NotAllowedError' ? 'Mikrofon izni yok. Sistem Ayarları → Gizlilik ve Güvenlik → Mikrofon.' : 'Mikrofon açılamadı: ' + (e?.message || e), 6000);
  }
  if (dict !== d) { d.stream.getTracks().forEach((t) => t.stop()); return; }
  // Bağlam 16 kHz: Chromium mikrofonu kendisi yeniden örnekler. ScriptProcessor (AudioWorklet file:// sayfada modül yükleyemez)
  d.ctx = new AudioContext({ sampleRate: 16000 });
  const src = d.ctx.createMediaStreamSource(d.stream);
  d.analyser = d.ctx.createAnalyser();
  d.analyser.fftSize = 512;
  d.proc = d.ctx.createScriptProcessor(2048, 1, 1);
  d.proc.onaudioprocess = (e) => {
    if (d.phase === 'finishing' && d.flushed) return;
    const f = e.inputBuffer.getChannelData(0);
    const pcm = new Int16Array(f.length);
    for (let i = 0; i < f.length; i++) { const s = Math.max(-1, Math.min(1, f[i])); pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff; }
    window.panel.dikteAudio(d.id, new Uint8Array(pcm.buffer));
  };
  src.connect(d.analyser);
  src.connect(d.proc);
  d.proc.connect(d.ctx.destination); // ScriptProcessor ancak bir çıkışa bağlıyken çalışır (çıkışı sessiz)
  d.phase = 'live';
  setDictUi(d);
  animateWave(d);
}

// Ses biter; yardımcı kalan metni kesinleştirip "done" verir. send: Enter'la bitirildi, metin gelince gönderilir.
function finishDictation(send) {
  const d = dict;
  if (!d) return;
  d.send = d.send || send;
  if (d.phase === 'finishing') return;
  if (!d.id) { cancelDictation(); return; } // daha başlamadı
  d.phase = 'finishing';
  setDictUi(d);
  // Son kelime kesilmesin: tampondaki ses (≤128 ms) de gitsin, sonra mikrofon kapanır
  setTimeout(() => { stopCapture(d); window.panel.dikteStop(d.id); }, 200);
  d.timer = setTimeout(() => { if (dict === d) { window.panel.dikteCancel(d.id); doneDictation(d); } }, DICT_TIMEOUT_MS);
}

function cancelDictation() {
  const d = dict;
  if (!d) return;
  if (d.id) window.panel.dikteCancel(d.id);
  stopCapture(d);
  d.input.value = d.orig;
  d.input.dispatchEvent(new Event('input', { bubbles: true }));
  endDictation(d);
}

function stopCapture(d) {
  d.flushed = true;
  try { d.proc?.disconnect(); } catch {}
  d.stream?.getTracks().forEach((t) => t.stop());
  d.ctx?.close().catch(() => {});
  cancelAnimationFrame(d.raf);
}

function doneDictation(d) {
  const send = d.send && dictText(d);
  endDictation(d);
  d.input.focus();
  if (send) d.input.__dict.onSubmit?.();
}

function endDictation(d) {
  clearTimeout(d.timer);
  stopCapture(d);
  if (dict === d) dict = null;
  d.phase = 'off';
  d.input.readOnly = false;
  setDictUi(d);
}

const dictText = (d) => (d.final + d.volatile).replace(/\s+/g, ' ').trim();

// Kutunun metni: dikteden önceki parça + söylenen + sonraki parça; imleç söylenenin sonunda
function renderDictText(d) {
  const t = dictText(d);
  const pre = d.before && t && !/\s$/.test(d.before) ? ' ' : '';
  const post = d.after && t && !/^\s/.test(d.after) ? ' ' : '';
  const head = d.before + pre + t;
  d.input.value = head + post + d.after;
  d.input.setSelectionRange(head.length, head.length);
  d.input.dispatchEvent(new Event('input', { bubbles: true }));
  d.input.scrollTop = d.input.scrollHeight;
}

function setDictUi(d) {
  const on = d.phase !== 'off';
  d.btn.classList.toggle('on', on);
  d.btn.classList.toggle('finishing', d.phase === 'finishing' || d.phase === 'starting');
  d.btn.title = on ? 'Dikteyi bitir (⌘⇧Space) · Enter bitirip gönderir, Esc iptal' : 'Sesli dikte (⌘⇧Space) · Enter bitirip gönderir, Esc iptal';
  if (!on) d.btn.querySelector('.dict-label').textContent = '';
  d.input.closest('.composer-box, .new-composer')?.classList.toggle('dictating', on);
  if (on) d.input.readOnly = true;
}

// Dalga: mikrofonun anlık ses düzeyi (RMS), beş çubuk
function animateWave(d) {
  const bars = [...d.btn.querySelectorAll('.dict-wave i')];
  const data = new Float32Array(d.analyser.fftSize);
  const k = [0.55, 0.85, 1, 0.8, 0.5];
  let level = 0;
  const tick = () => {
    if (dict !== d || d.phase !== 'live') return;
    if (!d.input.isConnected) { cancelDictation(); return; } // sekme kapandı
    d.analyser.getFloatTimeDomainData(data);
    let s = 0;
    for (const x of data) s += x * x;
    const rms = Math.sqrt(s / data.length);
    level = Math.max(Math.min(1, rms * 9), level * 0.85);
    bars.forEach((b, i) => { b.style.transform = `scaleY(${(0.18 + level * k[i] * (0.75 + 0.25 * Math.sin(performance.now() / 120 + i))).toFixed(3)})`; });
    d.raf = requestAnimationFrame(tick);
  };
  tick();
}

window.panel.onDikte((id, msg) => {
  const d = dict;
  if (!d || d.id !== id) return;
  if (msg.type === 'text') { d.final = msg.final || ''; d.volatile = msg.volatile || ''; renderDictText(d); }
  else if (msg.type === 'download') d.btn.querySelector('.dict-label').textContent = `Dil modeli iniyor %${Math.round((msg.progress || 0) * 100)}`;
  else if (msg.type === 'ready') d.btn.querySelector('.dict-label').textContent = '';
  else if (msg.type === 'done') { d.final = msg.text || dictText(d); d.volatile = ''; renderDictText(d); doneDictation(d); }
  else if (msg.type === 'error') { toast(msg.message, 6000); if (dictText(d)) doneDictation(d); else cancelDictation(); }
  else if (msg.type === 'closed' && d.phase === 'finishing') doneDictation(d);
});

// Dikte sürerken yazma kutusunda Enter bitirip gönderir, Esc iptal eder (kutunun kendi tuşlarından önce)
document.addEventListener('keydown', (e) => {
  if (!dict || e.target !== dict.input || e.isComposing) return;
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopImmediatePropagation(); finishDictation(true); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); cancelDictation(); }
}, true);
