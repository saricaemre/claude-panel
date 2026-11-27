#!/usr/bin/env node
// Sahte dikte yardımcısı (native/dikte.swift ile aynı protokol): stdin'den PCM okur, her 0,25 sn'lik sese (8.000 bayt)
// sıradaki kelimeyi geçici metin olarak verir, üç kelimede bir kesinleştirir; stdin kapanınca "done".
// Günlük (FAKE_DIKTE_LOG): DIKTE basla <locale> | DIKTE bitti bayt=<n> | DIKTE iptal bayt=<n>
const fs = require('fs');
const LOG = process.env.FAKE_DIKTE_LOG;
const log = (...a) => LOG && fs.appendFileSync(LOG, a.join(' ') + '\n');
const emit = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const args = process.argv.slice(2);
const arg = (n) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
// "kısa yanıt" ile başlar: sahte CLI araçsız kısa bir turla yanıtlar (Enter'la gönderilen dikte)
const WORDS = 'kısa yanıt dikte ile yazıyorum bunu da gönder'.split(' ');

if (args.includes('--locales')) {
  emit({ type: 'locales', supported: ['en-US', 'tr-TR'], installed: ['tr-TR'], version: 1 });
  process.exit(0);
}
const locale = arg('--locale') || '';
log('DIKTE basla', locale);
if (/^xx/.test(locale)) { emit({ type: 'error', code: 'unsupported', message: 'Bu dil cihaz üstü dikteyle desteklenmiyor: ' + locale }); process.exit(1); }
emit({ type: 'ready', locale, version: 1 });

let bytes = 0, said = 0, fin = 0;
const text = (n) => (n ? ' ' + WORDS.slice(0, n).join(' ') : '');
process.stdin.on('data', (d) => {
  bytes += d.length;
  const n = Math.min(WORDS.length, Math.floor(bytes / 8000));
  if (n === said) return;
  said = n;
  if (said - fin >= 3) fin = said;
  emit({ type: 'text', final: text(fin), volatile: said > fin ? ' ' + WORDS.slice(fin, said).join(' ') : '' });
});
process.stdin.on('end', () => {
  log('DIKTE bitti', 'bayt=' + bytes);
  emit({ type: 'done', text: text(said).trim() });
  process.exit(0);
});
process.on('SIGTERM', () => { log('DIKTE iptal', 'bayt=' + bytes); process.exit(0); });
