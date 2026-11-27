// Sesli dikte (ana süreç): arayüz mikrofonu açar, sesi 16 kHz Int16 PCM olarak `dikte:audio` ile yollar; burada
// native/build/dikte yardımcısının stdin'ine yazılır. Yardımcı Apple'ın cihaz üstü dikte motorunu kullanır (macOS 26+),
// metni satır satır JSON olarak verir; olaylar `dikte:event` ile sesi yollayan sayfaya gider.
const { ipcMain, systemPreferences, shell, app } = require('electron');
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const HELPER = process.env.CLAUDE_PANEL_DIKTE || path.join(__dirname, 'native', 'build', 'dikte');
const SOURCE = path.join(__dirname, 'native', 'dikte.swift');
const BUILD_SCRIPT = path.join(__dirname, 'scripts', 'build-dikte.sh');
const FAKE = !!process.env.CLAUDE_PANEL_DIKTE; // yalnız testler: sahte yardımcı, sahte mikrofon (izin sorulmaz)
// Teknik konuşmada sık geçen, motorun yanlış duyabileceği sözcükler (AnalysisContext → contextualStrings)
const WORDS = ['Claude', 'Claude Code', 'Octopus', 'artifact', 'commit', 'push', 'pull request', 'terminal', 'README', 'JSON', 'e2e', 'npm'];
const MIC_SETTINGS = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone';

let getConfig = () => ({});
const sessions = new Map(); // id → { proc, wc, bytes, done }
let nextId = 1;
let building = null;
let localesCache = null;

const osOk = () => process.platform === 'darwin' && Number(os.release().split('.')[0]) >= 25; // Darwin 25 = macOS 26

// Geliştirmede ikili yoksa ya da kaynak daha yeniyse derlenir (~10 sn); paketlenmiş uygulamada kur.sh önceden derler
async function ensureHelper() {
  if (FAKE) return;
  const has = fs.existsSync(HELPER);
  if (app.isPackaged) { if (!has) throw err('missing', 'Dikte yardımcısı pakette yok. Paneli Xcode ya da Command Line Tools kuruluyken kur.sh ile yeniden kurun.'); return; }
  if (has && fs.statSync(HELPER).mtimeMs >= fs.statSync(SOURCE).mtimeMs) return;
  building ||= new Promise((resolve, reject) => {
    execFile('/bin/bash', [BUILD_SCRIPT], { timeout: 300000 }, (e, _o, stderr) => {
      building = null;
      if (e) reject(err('build', 'Dikte yardımcısı derlenemedi (Xcode ya da Command Line Tools gerekir): ' + String(stderr || e.message).trim().split('\n').slice(-3).join(' ')));
      else resolve();
    });
  });
  return building;
}

function err(code, message) { const e = new Error(message); e.code = code; return e; }

// Mikrofon izni (macOS TCC). İlk seferde sistem sorar; reddedildiyse Sistem Ayarları'na yönlendirilir.
async function micAccess() {
  if (FAKE || process.platform !== 'darwin') return;
  const st = systemPreferences.getMediaAccessStatus('microphone');
  if (st === 'granted') return;
  if (st === 'not-determined' && await systemPreferences.askForMediaAccess('microphone')) return;
  throw err('mic', 'Mikrofon izni yok. Sistem Ayarları → Gizlilik ve Güvenlik → Mikrofon\'da Claude Panel\'i açın.');
}

const systemLocale = () => app.getPreferredSystemLanguages?.()[0] || app.getLocale() || 'tr-TR';
function localeOf() {
  const l = String(getConfig().dictationLocale || '').trim();
  return /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/.test(l) ? l : systemLocale();
}

async function start(wc) {
  if (!FAKE && !osOk()) throw err('os', 'Sesli dikte macOS 26 ya da sonrasını ister.');
  await micAccess();
  await ensureHelper();
  for (const [id, s] of sessions) if (s.wc === wc) cancel(id); // sayfa başına tek dikte
  const id = nextId++;
  const proc = spawn(HELPER, ['--locale', localeOf(), '--words', WORDS.join(',')], { stdio: ['pipe', 'pipe', 'pipe'] });
  const s = { proc, wc, bytes: 0, done: false, stderr: '' };
  sessions.set(id, s);
  const emit = (msg) => { if (!wc.isDestroyed()) wc.send('dikte:event', id, msg); };
  let buf = '';
  proc.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1);
      let msg; try { msg = JSON.parse(line); } catch { continue; }
      if (msg.type === 'done' || msg.type === 'error') s.done = true;
      emit(msg);
    }
  });
  proc.stderr.on('data', (d) => { s.stderr = (s.stderr + d).slice(-2000); });
  proc.stdin.on('error', () => {}); // yardımcı kapandıktan sonra gelen ses
  proc.on('error', (e) => { s.done = true; emit({ type: 'error', code: 'spawn', message: 'Dikte yardımcısı açılamadı: ' + e.message }); });
  proc.on('exit', (code, signal) => {
    sessions.delete(id);
    if (!s.done && !s.cancelled) emit({ type: 'error', code: 'exit', message: `Dikte yardımcısı beklenmedik biçimde kapandı (${signal || code}). ${s.stderr.trim().split('\n').pop() || ''}`.trim() });
    emit({ type: 'closed' });
  });
  wc.once('destroyed', () => cancel(id));
  return { id, locale: localeOf() };
}

function audio(id, chunk) {
  const s = sessions.get(id);
  if (!s || s.ended || !chunk) return;
  const b = Buffer.from(chunk.buffer ? new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength) : chunk);
  s.bytes += b.length;
  s.proc.stdin.write(b);
}

// Ses bitti: yardımcı kalan metni kesinleştirip "done" verir ve çıkar
function stop(id) {
  const s = sessions.get(id);
  if (!s || s.ended) return;
  s.ended = true;
  s.proc.stdin.end();
  setTimeout(() => { if (sessions.get(id) === s) s.proc.kill('SIGKILL'); }, 15000).unref();
}

function cancel(id) {
  const s = sessions.get(id);
  if (!s) return;
  s.cancelled = true;
  s.ended = true;
  // stdin kapatılmaz: yardımcı onu "ses bitti" sayıp metni kesinleştirirdi; süreç ölünce boru kendiliğinden kapanır
  s.proc.kill('SIGTERM');
}

// Ayarlar → Genel → Dikte dili: motorun desteklediği diller (süreç boyunca önbellekte)
async function locales() {
  if (!FAKE && !osOk()) return { supported: [], installed: [], error: 'Sesli dikte macOS 26 ya da sonrasını ister.' };
  if (localesCache) return localesCache;
  try { await ensureHelper(); } catch (e) { return { supported: [], installed: [], error: e.message }; }
  return new Promise((resolve) => {
    execFile(HELPER, ['--locales'], { timeout: 15000 }, (e, stdout) => {
      try {
        const m = JSON.parse(String(stdout).trim().split('\n').pop());
        localesCache = { supported: m.supported || [], installed: m.installed || [], system: systemLocale() };
        resolve(localesCache);
      } catch { resolve({ supported: [], installed: [], error: e?.message || 'Dil listesi alınamadı' }); }
    });
  });
}

function killAll() { for (const id of [...sessions.keys()]) cancel(id); }

function setup(opts) {
  getConfig = opts.getConfig;
  ipcMain.handle('dikte:start', async (e) => {
    try { return await start(e.sender); } catch (x) { return { error: x.message, code: x.code || 'error' }; }
  });
  ipcMain.on('dikte:audio', (_e, id, chunk) => audio(id, chunk));
  ipcMain.on('dikte:stop', (_e, id) => stop(id));
  ipcMain.on('dikte:cancel', (_e, id) => cancel(id));
  ipcMain.handle('dikte:locales', () => locales());
  ipcMain.handle('dikte:micSettings', () => shell.openExternal(MIC_SETTINGS));
  // Testler: ana sürece ulaşan ses baytları
  ipcMain.handle('dikte:debug', () => [...sessions.entries()].map(([id, s]) => ({ id, bytes: s.bytes, ended: !!s.ended })));
}

module.exports = { setup, killAll };
