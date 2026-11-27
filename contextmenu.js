// Sağ tık menüsü: Electron varsayılan olarak hiç göstermiyor. Ana pencereye (sohbet, artifact ve görsel iframe'leri dahil),
// claude.ai Web görünümüne ve tarayıcı bölmesine bağlanır (main.js, browser.js → configureContents).
// Sayfanın kendi menüsü olan yerlerde (ör. ahtapot kolları, contextmenu'da preventDefault) bu olay hiç gelmez.
const { app, BrowserWindow, Menu, clipboard, shell } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const SEARCH = 'https://www.google.com/search?q=';

// Testte dış tarayıcı açılmaz; adres CLAUDE_PANEL_OPEN_LOG dosyasına yazılır (opener.js ile aynı biçim)
function openExternal(url) {
  if (process.env.CLAUDE_PANEL_OPEN_LOG) {
    fs.appendFileSync(process.env.CLAUDE_PANEL_OPEN_LOG, JSON.stringify({ how: 'external', args: [url] }) + '\n');
    return;
  }
  shell.openExternal(url);
}

// Testte Finder açılmaz; opener.js'in günlüğüyle aynı biçim
function reveal(abs) {
  if (process.env.CLAUDE_PANEL_OPEN_LOG) {
    fs.appendFileSync(process.env.CLAUDE_PANEL_OPEN_LOG, JSON.stringify({ how: 'reveal', args: [abs] }) + '\n');
    return;
  }
  shell.showItemInFolder(abs);
}

// Sohbetteki satır içi koddan ya da seçimden gelen metni var olan bir dosya/klasör yoluna çevirir; değilse null.
// ~ ev klasörü, göreli yol sohbetin klasörüne göre; sondaki noktalama, :12 / :12:3 / #L2-3 atılır.
function resolvePath(text, cwd) {
  let t = String(text || '').trim().replace(/^["'`‘“]+|["'`’”]+$/g, '');
  if (!t || t.length > 1024 || /[\n\0]/.test(t)) return null;
  t = t.replace(/[.,;:!?)\]]+$/, '').replace(/(:\d+){1,2}$|#L\d+(-L?\d+)?$/, '');
  if (t === '~' || t.startsWith('~/')) t = os.homedir() + t.slice(1);
  if (!path.isAbsolute(t)) {
    if (!cwd || !path.isAbsolute(cwd)) return null;
    t = path.resolve(cwd, t);
  }
  t = path.normalize(t);
  try { fs.statSync(t); } catch { return null; }
  return t.length > 1 ? t.replace(/\/$/, '') : t;
}

function short(text, n = 32) {
  const t = text.replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
}

// Menünün öğeleri; params Electron'un context-menu olayından, file: imlecin altındaki koddaki ya da seçimdeki yol
function template(p, wc, file = null) {
  const groups = [];
  const sel = (p.selectionText || '').trim();
  const f = p.editFlags || {};

  if (file) {
    groups.push([
      { label: process.platform === 'darwin' ? "Finder'da göster" : 'Klasörde göster', click: () => reveal(file) },
      { label: 'Yolu kopyala', click: () => clipboard.writeText(file) },
    ]);
  }

  if (p.isEditable && p.misspelledWord) {
    const fixes = (p.dictionarySuggestions || []).slice(0, 5).map((s) => ({ label: s, click: () => wc.replaceMisspelling(s) }));
    groups.push([
      ...(fixes.length ? fixes : [{ label: 'Öneri yok', enabled: false }]),
      { label: 'Sözlüğe ekle', click: () => wc.session.addWordToSpellCheckerDictionary(p.misspelledWord) },
    ]);
  }

  if (sel) {
    groups.push([
      { label: `Google'da ara: “${short(sel)}”`, click: () => openExternal(SEARCH + encodeURIComponent(sel)) },
      process.platform === 'darwin' && { label: `Sözlükte ara: “${short(sel, 20)}”`, click: () => wc.showDefinitionForSelection() },
    ]);
  }

  // Yalnız http(s) ve mailto dışarıda açılır (javascript:, file:, artifact: açılmaz)
  if (/^(https?:|mailto:)/i.test(p.linkURL || '')) {
    const link = p.linkURL;
    groups.push([
      { label: 'Bağlantıyı tarayıcıda aç', click: () => openExternal(link) },
      { label: link.startsWith('mailto:') ? 'E-posta adresini kopyala' : 'Bağlantıyı kopyala',
        click: () => clipboard.writeText(link.startsWith('mailto:') ? link.slice(7) : link) },
    ]);
  }

  if (p.mediaType === 'image' && p.hasImageContents) {
    groups.push([{ label: 'Görseli kopyala', click: () => wc.copyImageAt(p.x, p.y) }]);
  }

  if (p.isEditable) {
    groups.push([
      { label: 'Geri al', enabled: !!f.canUndo, accelerator: 'CmdOrCtrl+Z', registerAccelerator: false, click: () => wc.undo() },
      { label: 'Yinele', enabled: !!f.canRedo, accelerator: 'Shift+CmdOrCtrl+Z', registerAccelerator: false, click: () => wc.redo() },
    ], [
      { label: 'Kes', enabled: !!f.canCut, accelerator: 'CmdOrCtrl+X', registerAccelerator: false, click: () => wc.cut() },
      { label: 'Kopyala', enabled: !!f.canCopy, accelerator: 'CmdOrCtrl+C', registerAccelerator: false, click: () => wc.copy() },
      { label: 'Yapıştır', enabled: !!f.canPaste, accelerator: 'CmdOrCtrl+V', registerAccelerator: false, click: () => wc.paste() },
      { label: 'Tümünü seç', enabled: f.canSelectAll !== false, accelerator: 'CmdOrCtrl+A', registerAccelerator: false, click: () => wc.selectAll() },
    ]);
  } else if (sel) {
    groups.push([{ label: 'Kopyala', accelerator: 'CmdOrCtrl+C', registerAccelerator: false, click: () => wc.copy() }]);
  }

  // Geliştirirken (npm start) öğeyi incelemek için
  if (!app.isPackaged) {
    groups.push([{ label: 'Öğeyi incele', click: () => wc.inspectElement(p.x, p.y) }]);
  }

  const items = [];
  for (const g of groups) {
    const list = g.filter(Boolean);
    if (!list.length) continue;
    if (items.length) items.push({ type: 'separator' });
    items.push(...list);
  }
  return items;
}

// Menüyü gösterir; testler bunu kaydediciyle değiştirir (yerel menü açılmasın)
function popup(menu, wc) {
  const host = wc.hostWebContents || wc;
  const win = BrowserWindow.fromWebContents(host);
  menu.popup(win ? { window: win } : {});
}

// skip(): menü açılmasın (ör. Claude tarayıcı bölmesinde sağ tıklarken: CDP girdisi de bu olayı üretir)
// pathAt(params): imlecin altındaki koddaki metni ve sohbetin klasörünü verir ({ code, cwd }); yalnız ana pencerede
function attach(wc, { skip, pathAt } = {}) {
  wc.on('context-menu', async (_e, params) => {
    if (skip?.()) return;
    let file = null;
    const main = !params.frame || (params.frame.processId === wc.mainFrame.processId && params.frame.routingId === wc.mainFrame.routingId);
    if (pathAt && main && !params.isEditable) {
      const at = await Promise.resolve(pathAt(params)).catch(() => null);
      if (at) file = resolvePath(at.code, at.cwd) || resolvePath(params.selectionText, at.cwd);
    }
    if (wc.isDestroyed()) return;
    const items = template(params, wc, file);
    if (!items.length) return;
    module.exports.popup(Menu.buildFromTemplate(items), wc);
  });
}

module.exports = { attach, template, popup, resolvePath };
