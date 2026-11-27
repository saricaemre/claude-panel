// Yardımcı süreç: bir hesabın (CLAUDE_CONFIG_DIR) geçmiş oturumlarını listeler (bir klasörün ya da kenar çubuğu için bütün projelerin) ya da mesajlarını okur;
// danışma (danis.js) için oturumun bir anından dal açar (fork) ve dalı siler (delete). Asıl oturum dosyasına yazılmaz.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listSessions, getSessionMessages, forkSession, deleteSession } from '@anthropic-ai/claude-agent-sdk';

const payload = JSON.parse(process.argv[2] || '{}');

// Dalın dosyası: SDK kaynağın klasörüne yazar; yeri bilinsin diye projects altında aranır (çökmede temizlenecek yol)
function findFile(sessionId) {
  const root = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
  let names = [];
  try { names = fs.readdirSync(root); } catch { return null; }
  for (const n of names) {
    const f = path.join(root, n, sessionId + '.jsonl');
    if (fs.existsSync(f)) return fs.realpathSync(f);
  }
  return null;
}

// listSessions cwd'yi dosyanın başından okur; ilk mesajda büyük bir görsel varsa cwd o parçaya düşmez ve boş gelir.
// Her kayıtta cwd olduğu için dosyanın sonundan (yoksa başından, en çok 8 MB) aranır.
function cwdOf(sessionId) {
  const file = findFile(sessionId);
  if (!file) return undefined;
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    const size = fs.fstatSync(fd).size;
    const read = (pos, len) => { const b = Buffer.alloc(len); return b.toString('utf8', 0, fs.readSync(fd, b, 0, len, pos)); };
    const find = (text) => { const m = [...text.matchAll(/"cwd":"((?:[^"\\]|\\.)*)"/g)].pop(); return m ? JSON.parse('"' + m[1] + '"') : undefined; };
    const tail = Math.min(size, 256 * 1024);
    let cwd = find(read(size - tail, tail));
    for (let pos = 0; !cwd && pos < Math.min(size - tail, 8 * 1024 * 1024); pos += 1024 * 1024) cwd = find(read(pos, 1024 * 1024 + 4096));
    return cwd;
  } catch { return undefined; } finally { if (fd != null) fs.closeSync(fd); }
}

try {
  if (payload.op === 'list') {
    const sessions = await listSessions({ dir: payload.dir, limit: 30, includeProgrammatic: true });
    process.stdout.write(JSON.stringify({ ok: true, sessions }));
  } else if (payload.op === 'all') {
    // Kenar çubuğu: bütün projelerin en yeni oturumları; yalnız listede gereken alanlar
    const sessions = (await listSessions({ limit: payload.limit || 200, includeProgrammatic: true }))
      .map(({ sessionId, summary, customTitle, firstPrompt, lastModified, cwd, gitBranch }) => ({ sessionId, summary, customTitle, firstPrompt, lastModified, cwd: cwd || cwdOf(sessionId), gitBranch }));
    process.stdout.write(JSON.stringify({ ok: true, sessions }));
  } else if (payload.op === 'messages') {
    const messages = await getSessionMessages(payload.sessionId, { dir: payload.dir });
    process.stdout.write(JSON.stringify({ ok: true, messages }));
  } else if (payload.op === 'fork') {
    const { sessionId } = await forkSession(payload.sessionId, { dir: payload.dir, upToMessageId: payload.upTo || undefined, title: payload.title || 'octopus-danisma' });
    process.stdout.write(JSON.stringify({ ok: true, sessionId, file: findFile(sessionId) }));
  } else if (payload.op === 'delete') {
    await deleteSession(payload.sessionId, { dir: payload.dir });
    process.stdout.write(JSON.stringify({ ok: true }));
  } else {
    process.stdout.write(JSON.stringify({ ok: false, error: 'bilinmeyen işlem' }));
  }
} catch (err) {
  process.stdout.write(JSON.stringify({ ok: false, error: err?.message || String(err) }));
}
