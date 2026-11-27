/* Claude Panel — kenar çubuğu (Claude masaüstü uygulamasının düzeni)
   Üst satır: kenar çubuğu düğmesinin (#sidebarToggle) sağında geri/ileri, sağda Web / Yerel Code anahtarı.
   Orta: etkin hesabın ahtapotları (renderer/octopus.js → octopusSidebar), en yeni oturumlar, sonra projelere (klasörlere)
   göre gruplu oturumlar; proje başlığı açılıp kapanır (seçim localStorage'da), üzerine gelince "+" ve "⋯".
   Alt: hesap seçici (hesaplar bir menüde, ⌘1…⌘9) ve Ayarlar.
   Oturumlar ana süreçte scripts/sessions.mjs → listSessions ile gelir (bütün projeler, yalnız okunur), 30 sn önbellekte;
   tur bitince ve sohbet açılınca yenilenir. Açık sohbet sekmeleri listeye canlı durumlarıyla (çalışıyor, bekliyor, açık) girer. */

const SB_RECENT = 5;      // en yeniler: ilk görünen
const SB_RECENT_MAX = 15; // "Daha fazla göster" ile
const SB_GROUP = 5;       // proje başlığının altında ilk görünen
const SB_PROJECTS = 8;    // ilk görünen proje sayısı
const SB_STALE = 30000;   // oturum listesinin önbellek süresi
const SB_STATES = { busy: 'Claude çalışıyor', attention: 'Claude sizi bekliyor', open: 'Sekmede açık' };

const side = {
  sessions: {},    // acctId -> { at, list, loading, again, timer }
  open: new Map(), // 'hesap|klasör' -> proje başlığı açık mı (kullanıcının seçimi; yoksa varsayılan)
  more: new Set(), // genişletilmiş listeler: 'recent', 'projects', 'g:<klasör>'
};
try { for (const [k, v] of Object.entries(JSON.parse(localStorage.getItem('sbGroups') || '{}'))) side.open.set(k, !!v); } catch {}
let sbSeq = 0;

const sbProject = (cwd) => (cwd || '').replace(/\/\.claude\/worktrees\/[^/]+(?:\/.*)?$/, ''); // ayrı kopya ana klasörün altında
const sbName = (dir) => dir.split('/').filter(Boolean).pop() || dir;
// Başlık: kolun ilk mesajına panelin eklediği kısımlar (defter özeti, öbür kollar: "\n\n---\n…") başlığa girmez
const sbClean = (s) => String(s || '').split('\n\n---\n')[0].replace(/\s+/g, ' ').trim();
const initial = (a) => (a.name || '?').trim().charAt(0).toLocaleUpperCase('tr');

// ---------- Oturum listesi ----------

async function loadSideSessions(acctId, force) {
  const s = (side.sessions[acctId] ||= { at: 0, list: [] });
  if (s.loading) { if (force) s.again = true; return; }
  if (!force && Date.now() - s.at < SB_STALE) return;
  s.loading = true;
  const r = await window.panel.chatAllSessions(acctId).catch(() => null);
  s.loading = false;
  s.at = Date.now();
  if (r?.ok) s.list = r.sessions;
  if (s.again) { s.again = false; return loadSideSessions(acctId, true); }
  if (acctId === state.active) renderSideParts();
}

// Tur bitince ve sohbet açılınca: Claude Code kaydı (başlık, özet) yazmış olsun diye biraz sonra
function sideSessionsSoon(acctId) {
  const s = (side.sessions[acctId] ||= { at: 0, list: [] });
  clearTimeout(s.timer);
  s.timer = setTimeout(() => loadSideSessions(acctId, true), 1500);
}

// Ahtapota ait oturumlar (baş, önceki bedenleri, kollar) "Ahtapotlar" bölümünde durur, genel listede yinelenmez.
// Kapanan kol orada da görünmez (Emre'nin kararı, CLAUDE.md §5 "Kolu kapatmak").
function octoSessions(acctId) {
  const ids = new Set();
  for (const rec of octo.lists[acctId] || []) { // renderer/octopus.js
    for (const sid of [rec.head?.sessionId, ...(rec.head?.bodies || []).map((b) => b.sessionId), ...(rec.arms || []).map((a) => a.sessionId)]) if (sid) ids.add(sid);
  }
  return ids;
}
const isOctoTab = (t, ids) => !!t.octopusId || ids.has(t.sessionId) || !!(t.parentId && chatsById.get(t.parentId)?.octopusId);

// Listelenen oturumlar + açık sohbet sekmeleri (henüz kaydı olmayan yeni sohbet de), en yeni önce
function sideItems(acctId) {
  const byKey = new Map();
  const octoIds = octoSessions(acctId);
  for (const s of side.sessions[acctId]?.list || []) {
    if (octoIds.has(s.sessionId)) continue;
    byKey.set(s.sessionId, {
      key: s.sessionId, sid: s.sessionId, cwd: s.cwd || '', at: s.lastModified || 0, branch: s.gitBranch || '',
      title: sbClean(s.customTitle || s.summary || s.firstPrompt) || 'Adsız oturum',
    });
  }
  for (const t of state.tabs[acctId] || []) {
    if (t.kind !== 'chat' || t.startError || isOctoTab(t, octoIds)) continue;
    const sid = t.sessionId || t.continueOf;
    let it = sid && byKey.get(sid);
    if (!it) {
      it = { key: sid || (t.sbKey ||= 'sekme' + ++sbSeq), sid, cwd: t.cwd || '', at: t.openedAt || 0, title: sbClean(t.firstText) || 'Yeni sohbet' };
      byKey.set(it.key, it);
    }
    it.tab = t;
    it.at = Math.max(it.at, t.openedAt || 0, t.touched || 0); // açılan eski oturum da en yenilere çıkar
  }
  return [...byKey.values()].sort((a, b) => b.at - a.at);
}

// Projeler: oturumların klasörleri (son etkinliğe göre) ve son klasörlerden oturumu olmayanlar
function sideProjects(acctId, items) {
  const groups = new Map();
  for (const it of items) {
    const dir = sbProject(it.cwd);
    if (!dir) continue;
    if (!groups.has(dir)) groups.set(dir, { dir, items: [] });
    groups.get(dir).items.push(it);
  }
  for (const dir of state.cfg.recents?.[acctId] || []) if (!groups.has(dir)) groups.set(dir, { dir, items: [] });
  return [...groups.values()];
}

const itemState = (it) => {
  const t = it.tab;
  return !t || t.exited ? '' : t.attention ? 'attention' : t.busy ? 'busy' : 'open';
};

function openSideItem(acctId, it) {
  if (it.tab && state.tabs[acctId]?.includes(it.tab)) return showTab(acctId, it.tab); // renderer/octopus.js
  if (it.sid) createChatTab(acctId, it.cwd || state.info.home, 'resume', it.sid);
}

function sideItemMenu(acctId, it) {
  const t = it.tab && state.tabs[acctId]?.includes(it.tab) ? it.tab : null;
  return [
    { icon: 'chat', label: t ? 'Sekmeye geç' : 'Sohbette aç', onclick: () => openSideItem(acctId, it) },
    // Açık sohbetin oturumu terminalde ikinci kez açılmasın (aynı kayda iki süreç yazar)
    it.sid && !(t && !t.exited) ? { icon: 'terminal', label: 'Terminalde aç', desc: 'claude --resume', onclick: () => launch(acctId, it.cwd || state.info.home, 'resume-id', it.sid) } : null,
    it.cwd ? { icon: 'folder', label: 'Finder\'da göster', onclick: () => window.panel.fileReveal(it.cwd) } : null,
    t ? '-' : null,
    t ? { icon: 'close', label: 'Sekmeyi kapat', onclick: () => closeTab(t) } : null,
  ];
}

// Satır: başlık, sağda durum noktası; üzerine gelince "⋯". Tıklayınca açık sekmeye geçer ya da oturumu "Devam et" ile açar.
function sideItem(acctId, it, active) {
  const st = itemState(it);
  const openMenuHere = (e) => { e.stopPropagation(); openMenu(e.currentTarget, sideItemMenu(acctId, it)); };
  return h('div', {
    class: 'sb-item' + (it.tab && it.tab === active ? ' on' : ''), role: 'button', tabindex: '0',
    'data-sid': it.sid || null, 'data-state': st || null,
    title: [it.title, it.cwd ? tilde(it.cwd) : '', it.branch ? 'Dal: ' + it.branch : '', SB_STATES[st]].filter(Boolean).join('\n'),
    onclick: () => openSideItem(acctId, it),
    onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openSideItem(acctId, it); } },
    oncontextmenu: (e) => openMenuAt(e, sideItemMenu(acctId, it)),
  },
    h('span', { class: 'sb-title' }, it.title),
    st ? h('span', { class: 'sb-dot', 'data-state': st }) : null,
    h('button', { class: 'sb-act', title: 'Diğer', tabindex: '-1', onclick: openMenuHere }, icon('more', 15)));
}

async function newChatIn(acctId, dir) {
  state.newFolder[acctId] = dir;
  await rememberFolder(acctId, dir);
  showLauncher(acctId); // yeni sohbet ekranı, klasör seçili
  requestAnimationFrame(() => state.panes[acctId]?.launcher.querySelector('.new-input')?.focus());
}

function sideGroupMenu(acctId, g) {
  const inRecents = (state.cfg.recents?.[acctId] || []).includes(g.dir);
  return [
    { icon: 'plus', label: 'Yeni sohbet', onclick: () => newChatIn(acctId, g.dir) },
    { icon: 'history', label: 'Son oturuma devam et', onclick: () => createChatTab(acctId, g.dir, 'continue') },
    { icon: 'clock', label: 'Geçmiş oturumlar…', onclick: () => showSessionPicker(acctId, g.dir) },
    { icon: 'terminal', label: 'Terminalde aç', onclick: () => launch(acctId, g.dir, 'new') },
    { icon: 'folder', label: 'Finder\'da göster', onclick: () => window.panel.fileReveal(g.dir) },
    inRecents ? '-' : null,
    inRecents ? { icon: 'close', label: 'Son klasörlerden kaldır', desc: 'Oturumu olan proje listede kalır', onclick: () => removeRecent(acctId, g.dir).then(renderSideParts) } : null,
  ];
}

function saveGroups() {
  try { localStorage.setItem('sbGroups', JSON.stringify(Object.fromEntries(side.open))); } catch {}
}

// Proje başlığı: ad ve ok; kapalıyken içindeki en önemli durum (bekliyor > çalışıyor) başlıkta nokta olur.
// Kapalı başlar (en yeniler zaten üstte); etkin sohbet en yenilerde görünmüyorsa projesi açılır. Kullanıcının seçimi hatırlanır.
function sideGroup(acctId, g, active, shown) {
  const key = acctId + '|' + g.dir;
  const hasActive = !!active && g.items.some((it) => it.tab === active);
  const open = side.open.has(key) ? side.open.get(key) : hasActive && !shown.some((it) => it.tab === active);
  const states = g.items.map(itemState);
  const st = states.includes('attention') ? 'attention' : states.includes('busy') ? 'busy' : '';
  const n = side.more.has('g:' + g.dir) ? g.items.length : SB_GROUP;
  const toggle = () => { side.open.set(key, !open); saveGroups(); renderSideList(); };
  return h('div', { class: 'sb-group' + (open ? ' open' : '') + (hasActive ? ' has-active' : ''), 'data-dir': g.dir },
    h('div', {
      class: 'sb-group-head', role: 'button', tabindex: '0', 'aria-expanded': String(open), title: tilde(g.dir), onclick: toggle,
      onkeydown: (e) => { if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); toggle(); } },
      oncontextmenu: (e) => openMenuAt(e, sideGroupMenu(acctId, g)),
    },
      h('span', { class: 'sb-group-name' }, sbName(g.dir)),
      icon('chevronDown', 13, 'sb-chev'),
      !open && st ? h('span', { class: 'sb-dot', 'data-state': st, title: SB_STATES[st] }) : null,
      h('span', { class: 'spacer' }),
      h('button', { class: 'sb-act', title: 'Bu klasörde yeni sohbet', tabindex: '-1', onclick: (e) => { e.stopPropagation(); newChatIn(acctId, g.dir); } }, icon('plus', 15)),
      h('button', { class: 'sb-act', title: 'Diğer', tabindex: '-1', onclick: (e) => { e.stopPropagation(); openMenu(e.currentTarget, sideGroupMenu(acctId, g)); } }, icon('more', 15))),
    open
      ? h('div', { class: 'sb-group-body' },
          g.items.length ? g.items.slice(0, n).map((it) => sideItem(acctId, it, active)) : h('div', { class: 'sb-empty' }, 'Henüz oturum yok'),
          g.items.length > SB_GROUP ? sideMore('g:' + g.dir) : null)
      : null);
}

function sideMore(key, label = 'Daha fazla göster') {
  const on = side.more.has(key);
  return h('button', { class: 'sb-more', onclick: () => { on ? side.more.delete(key) : side.more.add(key); renderSideList(); } }, on ? 'Daha az göster' : label);
}

function renderSideList() {
  const el = $('#sbList');
  const acctId = state.active;
  if (!el || !acct(acctId)) return;
  const items = sideItems(acctId);
  const projects = sideProjects(acctId, items);
  const loaded = !!side.sessions[acctId]?.at;
  const active = state.page === 'account' && state.view[acctId] === 'code' ? state.activeTab[acctId] : null;
  const recentN = side.more.has('recent') ? SB_RECENT_MAX : SB_RECENT;
  const projN = side.more.has('projects') ? projects.length : SB_PROJECTS;
  const shown = items.slice(0, recentN);
  const scroll = el.scrollTop;
  el.style.setProperty('--c', acct(acctId).color); // ahtapotun "baş açık" noktası hesabın renginde
  el.replaceChildren(...[
    octopusSidebar(acctId), // renderer/octopus.js
    items.length
      ? h('div', { class: 'sb-sec sb-recent' },
          shown.map((it) => sideItem(acctId, it, active)),
          items.length > SB_RECENT ? sideMore('recent') : null)
      : null,
    projects.length
      ? h('div', { class: 'sb-sec sb-projects' },
          projects.slice(0, projN).map((g) => sideGroup(acctId, g, active, shown)),
          projects.length > SB_PROJECTS ? sideMore('projects', `Bütün projeler (${projects.length})`) : null)
      : null,
    !items.length && !projects.length ? h('div', { class: 'sb-empty' }, loaded ? 'Henüz oturum yok. Yeni sohbetle başlayın.' : 'Yükleniyor…') : null,
  ].filter(Boolean));
  el.scrollTop = scroll;
}

// ---------- Hesap seçici ----------

function acctLive(acctId) {
  const tabs = state.tabs[acctId] || [];
  return { running: tabs.filter((t) => !t.exited).length, attention: tabs.some((t) => t.attention) };
}

function renderAcctSwitch() {
  const btn = $('#acctSwitch');
  const a = acct(state.active);
  if (!btn || !a) return;
  // Başka bir hesapta Claude bekliyorsa seçicide o hesabın renginde bir nabız
  const waiting = accounts().filter((x) => x.id !== a.id && acctLive(x.id).attention);
  btn.style.setProperty('--c', a.color);
  btn.title = [`${a.name}${a.note ? ' · ' + a.note : ''}`, tilde(a.configDir || '~/.claude'),
    waiting.length ? `Claude sizi bekliyor: ${waiting.map((x) => x.name).join(', ')}` : '', 'Hesap değiştir (⌘1…⌘9)'].filter(Boolean).join('\n');
  btn.replaceChildren(...[
    h('span', { class: 'avatar' }, initial(a)),
    h('span', { class: 'acct-name' }, a.name),
    a.note ? h('span', { class: 'acct-note' }, a.note) : null,
    waiting.length ? h('span', { class: 'pulse', style: `--c:${waiting[0].color}` }) : null,
    icon('chevronDown', 14, 'acct-chev')].filter(Boolean));
}

function openAcctMenu() {
  const btn = $('#acctSwitch');
  if (openMenu.el && openMenu.anchor === btn) return closeMenu();
  const menu = h('div', { class: 'pop-menu acct-menu', role: 'menu' },
    h('div', { class: 'pop-head' }, 'Hesaplar'),
    accounts().map((a, i) => {
      const { running, attention } = acctLive(a.id);
      const on = a.id === state.active;
      return h('button', {
        class: 'pop-item acct-opt' + (on ? ' checked' : ''), role: 'menuitem', 'data-id': a.id, style: `--c:${a.color}`,
        title: tilde(a.configDir || '~/.claude'),
        onclick: (e) => { e.stopPropagation(); closeMenu(); selectAccount(a.id); },
      },
        h('span', { class: 'avatar' }, initial(a)),
        h('span', { class: 'pop-label' }, h('span', { class: 'acct-name' }, a.name), a.note ? h('small', {}, a.note) : null),
        attention ? h('span', { class: 'pulse', title: 'Claude sizi bekliyor' }) : running ? h('span', { class: 'badge', title: `${running} açık oturum` }, running) : null,
        i < 9 ? h('kbd', {}, `⌘${i + 1}`) : null,
        on ? icon('check', 15, 'pop-check') : null);
    }),
    h('div', { class: 'pop-sep' }),
    h('button', { class: 'pop-item', role: 'menuitem', onclick: (e) => { e.stopPropagation(); closeMenu(); openSettings('accounts'); } },
      icon('briefcase', 15), h('span', { class: 'pop-label' }, h('span', {}, 'Hesapları yönet…'))));
  openPopover(btn, menu);
}

// ---------- Web / Yerel Code anahtarı ----------

function renderModeSwitch() {
  const v = state.view[state.active] || 'code';
  for (const b of document.querySelectorAll('#modeSwitch button')) {
    const on = b.dataset.view === v;
    b.classList.toggle('on', on);
    b.setAttribute('aria-pressed', String(on));
  }
}

// ---------- Geri / ileri ----------
// Gezinme geçmişi: hesap + görünüm + sekme (ya da yeni sohbet ekranı) ve Artifacts. Konum bir kare sonra kaydedilir:
// sekme açmak gibi birkaç adımlı geçişlerin ara hâli (önce hesap seçilir, sonra sekme) geçmişe girmesin. Kapanan sekme atlanır.

const navHist = { back: [], fwd: [], cur: null, raf: 0 };

function navLoc() {
  if (state.page === 'artifacts') return { page: 'artifacts', acct: state.active };
  const view = state.view[state.active] || 'code';
  return { page: 'account', acct: state.active, view, tab: view === 'code' ? state.activeTab[state.active] || null : null };
}
const navSame = (a, b) => !!a && !!b && a.page === b.page && a.acct === b.acct && a.view === b.view && a.tab === b.tab;
const navValid = (l) => !!acct(l.acct) && (!l.tab || (state.tabs[l.acct] || []).includes(l.tab));

function navSoon() {
  if (navHist.raf) return;
  navHist.raf = requestAnimationFrame(() => {
    navHist.raf = 0;
    if (!acct(state.active)) return;
    const loc = navLoc();
    if (navSame(loc, navHist.cur)) return;
    if (navHist.cur) navHist.back.push(navHist.cur);
    if (navHist.back.length > 50) navHist.back.shift();
    navHist.cur = loc;
    navHist.fwd = [];
    updateNavButtons();
  });
}

function navGo(dir) {
  const from = dir < 0 ? navHist.back : navHist.fwd;
  const to = dir < 0 ? navHist.fwd : navHist.back;
  let loc;
  while ((loc = from.pop()) && (!navValid(loc) || navSame(loc, navHist.cur)));
  if (!loc) return updateNavButtons();
  if (navHist.cur) to.push(navHist.cur);
  navHist.cur = loc;
  if (loc.page === 'artifacts') showArtifacts(null);
  else if (loc.view === 'chat') selectAccount(loc.acct, 'chat');
  else if (loc.tab) showTab(loc.acct, loc.tab);
  else showLauncher(loc.acct);
  updateNavButtons();
}

function updateNavButtons() {
  const b = $('#navBack'), f = $('#navFwd');
  if (!b) return;
  b.disabled = !navHist.back.some(navValid);
  f.disabled = !navHist.fwd.some(navValid);
}

// ---------- Çizim ----------

// Hesap seçici, görünüm anahtarı ve liste. Ahtapot bölmeleri yalnız renderSidebar'da (app.js çağırır) yenilenir.
function renderSideParts() {
  if (!acct(state.active)) return;
  renderAcctSwitch();
  renderModeSwitch();
  renderSideList();
  updateNavButtons();
  loadSideSessions(state.active);
}

function renderSidebar() {
  renderSideParts();
  refreshOctopusPanes(); // sekmeler ya da kayıt değişti: başın "Ahtapot" düğmesi ve açık ahtapot bölmeleri
}

// Sekme durumları (çalışıyor, bekliyor, başlık) sık değişir: liste karede bir kez çizilir
function sidebarSoon() {
  if (sidebarSoon.raf) return;
  sidebarSoon.raf = requestAnimationFrame(() => { sidebarSoon.raf = 0; renderSideParts(); });
}

function wireSidebar() {
  $('#acctSwitch').onclick = openAcctMenu;
  $('#navBack').onclick = () => navGo(-1);
  $('#navFwd').onclick = () => navGo(1);
  for (const b of document.querySelectorAll('#modeSwitch button')) b.onclick = () => selectAccount(state.active, b.dataset.view);
}
