// Gerçek Claude Code ile otomatik kipte sırada bekleyen alt ajan raporları (2026-11-10, SDK 0.3.321 notu): "queued subagent
// reports in auto mode share one model call: each keeps its own message and result, and all but the last end in an empty
// result with num_turns: 0". Panelin tur sonu işleri (kolun başa raporu, sınav, ölçüm) her result'ta çalıştığı için ölçülür.
// Sahte Anthropic API (0 token), girişsiz geçici ayar klasörü. Kullanım: node rapor-kuyrugu.mjs <sdk.mjs yolu> <çalışma kökü>
// Senaryo: ana tur iki arka plan alt ajanı açar ve yavaş biter; ajanlar ana tur sürerken biter, raporları sırada bekler.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const [SDK, ROOT] = process.argv.slice(2);
const PROJ = fs.realpathSync(path.join(ROOT, 'proj'));
const CFG = path.join(ROOT, 'cfg');
const T0 = Date.now();
const ts = () => ((Date.now() - T0) / 1000).toFixed(1).padStart(5);

// ---------- Sahte API ----------
const textOf = (m) => typeof m.content === 'string' ? m.content : (m.content || []).map((b) => b.type === 'text' ? b.text : b.type === 'tool_result' ? '[tool_result ' + JSON.stringify(b.content).slice(0, 60) + ']' : b.type === 'tool_use' ? `[tool_use ${b.name}]` : '').join(' ');
const sse = (res, events, delay = 0) => setTimeout(() => {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const e of events) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
  res.end();
}, delay);
const start = (model) => ({ type: 'message_start', message: { id: 'msg_' + randomUUID().slice(0, 8), type: 'message', role: 'assistant', model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } });
const tools = (model, calls) => [start(model),
  ...calls.flatMap(([name, input], i) => [
    { type: 'content_block_start', index: i, content_block: { type: 'tool_use', id: 'toolu_' + randomUUID().slice(0, 8), name, input: {} } },
    { type: 'content_block_delta', index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(input) } },
    { type: 'content_block_stop', index: i }]),
  { type: 'message_delta', delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 5 } }, { type: 'message_stop' }];
const text = (model, t) => [start(model),
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: t } },
  { type: 'content_block_stop', index: 0 },
  { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 1 } }, { type: 'message_stop' }];
let mainCalls = 0;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (d) => (body += d));
  req.on('end', () => {
    if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) {
      res.writeHead(req.url.includes('count_tokens') ? 200 : 404, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ input_tokens: 10 }));
    }
    const b = JSON.parse(body || '{}');
    const msgs = b.messages || [];
    // Otomatik kipte isteğin sonunda "system" rollü bir mesaj (kip talimatı) durur: son kullanıcı mesajına bakılır
    const last = msgs.findLast((m) => m.role === 'user') || {};
    if (!b.stream) {
      // Otomatik kipin sınıflandırıcısı (1. aşama "</severity>"da durur): izin ver. Öbürleri (başlık vb.) düz metin.
      const stage1 = (b.stop_sequences || []).includes('</severity>');
      const t = stage1 ? '<severity>10' : /severity/.test(JSON.stringify(b.system || '')) ? '<thinking>sahte</thinking><severity>10</severity>' : 'Başlık';
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ id: 'x', type: 'message', role: 'assistant', model: b.model, content: [{ type: 'text', text: t }], stop_reason: stage1 ? 'stop_sequence' : 'end_turn', stop_sequence: stage1 ? '</severity>' : null, usage: { input_tokens: 1, output_tokens: 1 } }));
    }
    const lt = textOf(last);
    const sub = /ALT_AJAN_(\d)/.exec(textOf(msgs[0] || {}));
    if (sub) { console.log(ts(), `API (alt ajan ${sub[1]})`); return sse(res, text(b.model, `alt iş ${sub[1]} bitti`), 300); }
    mainCalls++;
    const notes = (lt.match(/<task-notification>/g) || []).length;
    console.log(ts(), 'API (ana)', `bildirim=${notes}`, 'son:', lt.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ' ').trim().slice(0, 140).replace(/\s+/g, ' '));
    if (notes) return sse(res, text(b.model, `raporlar alındı (${notes})`));
    if (/IKI_AJAN/.test(lt) && !/\[tool_result/.test(lt)) return sse(res, tools(b.model, [1, 2].map((n) => ['Agent', { description: `Alt iş ${n}`, prompt: `ALT_AJAN_${n} yap`, subagent_type: 'general-purpose', run_in_background: true }])));
    if (/\[tool_result/.test(lt)) return sse(res, text(b.model, 'ajanlar çalışıyor, bekliyorum'), 8000); // ajanlar bu sürede biter
    sse(res, text(b.model, 'tamam'));
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
process.env.CLAUDE_CONFIG_DIR = CFG;
const sdk = await import(SDK);
// CLI 2.1.319'dan beri özel ANTHROPIC_BASE_URL arkasında otomatik kip sunucu denetimi ister; =0 yerleşik sınıflandırıcıya döner
const env = { ...process.env, CLAUDE_CONFIG_DIR: CFG, ANTHROPIC_API_KEY: 'sk-ant-fake-0000', ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}`, DISABLE_TELEMETRY: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1', CLAUDE_CODE_AUTO_MODE_SERVER: '0', CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: '1' };

class Q { constructor() { this.items = []; this.w = []; } push(x) { const w = this.w.shift(); w ? w({ value: x, done: false }) : this.items.push(x); } close() { for (const w of this.w.splice(0)) w({ done: true }); this.closed = true; }
  [Symbol.asyncIterator]() { return { next: () => this.items.length ? Promise.resolve({ value: this.items.shift(), done: false }) : this.closed ? Promise.resolve({ done: true }) : new Promise((r) => this.w.push(r)) }; } }

const queue = new Q();
const q = sdk.query({ prompt: queue, options: { cwd: PROJ, env, settingSources: [], permissionMode: 'auto', allowDangerouslySkipPermissions: true, model: 'claude-opus-5-5', perTaskStopAffordance: true } });
let results = 0;
(async () => {
  try {
    for await (const m of q) {
      if (m.type === 'system' && m.subtype === 'init') console.log(ts(), 'init permissionMode', m.permissionMode, m.model);
      else if (m.type === 'system' && ['session_state_changed', 'task_notification', 'informational', 'permission_denied'].includes(m.subtype)) {
        const { type, uuid, session_id, ...rest } = m;
        console.log(ts(), 'system', JSON.stringify(rest).slice(0, 220));
      } else if (m.type === 'command_lifecycle') console.log(ts(), 'lifecycle', m.state, m.command_uuid?.slice(0, 8));
      else if (m.type === 'assistant' && !m.parent_tool_use_id) {
        const c = m.message?.content || [];
        console.log(ts(), 'assistant', c.map((x) => x.type === 'text' ? JSON.stringify(x.text) : `[${x.type} ${x.name || ''}]`).join(' '));
      } else if (m.type === 'user' && !m.parent_tool_use_id && !Array.isArray(m.message?.content)) console.log(ts(), 'user(str)', String(m.message?.content).slice(0, 120).replace(/\s+/g, ' '), m.isSynthetic ? 'synthetic' : '', m.isReplay ? 'replay' : '');
      else if (m.type === 'result') { results++; console.log(ts(), 'RESULT', m.subtype, `num_turns=${m.num_turns}`, `result=${JSON.stringify(m.result)}`, `is_error=${m.is_error}`); }
    }
  } catch (e) { console.log(ts(), 'akış hatası', e.message); }
})();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
queue.push({ type: 'user', message: { role: 'user', content: 'IKI_AJAN' }, parent_tool_use_id: null, uuid: randomUUID() });
await sleep(20000);
console.log(`=== özet: result ${results}, ana API çağrısı ${mainCalls}`);
queue.close(); q.close(); server.close();
setTimeout(() => process.exit(0), 500);
