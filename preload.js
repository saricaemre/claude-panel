const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('panel', {
  getConfig: () => ipcRenderer.invoke('config:get'),
  saveConfig: (patch) => ipcRenderer.invoke('config:save', patch),
  envCheck: (text) => ipcRenderer.invoke('env:check', text),
  info: () => ipcRenderer.invoke('app:info'),
  pickFolder: (defaultPath) => ipcRenderer.invoke('dialog:pickFolder', defaultPath),
  rebuildMenu: () => ipcRenderer.send('menu:rebuild'),

  ptyCreate: (opts) => ipcRenderer.invoke('pty:create', opts),
  ptyWrite: (id, data) => ipcRenderer.send('pty:write', id, data),
  ptyResize: (id, cols, rows) => ipcRenderer.send('pty:resize', id, cols, rows),
  ptyKill: (id) => ipcRenderer.send('pty:kill', id),
  onPtyData: (cb) => ipcRenderer.on('pty:data', (_e, id, data) => cb(id, data)),
  onPtyExit: (cb) => ipcRenderer.on('pty:exit', (_e, id, code) => cb(id, code)),
  // Claude'un terminal aracı (terminals.js): ana süreç sorar, arayüz xterm arabelleğinden yanıtlar
  onTermQuery: (cb) => ipcRenderer.on('term:query', (_e, id, op, args) => cb(id, op, args)),
  termReply: (id, reply) => ipcRenderer.send('term:reply', id, reply),

  // Sesli dikte (dikte.js): ses arayüzün mikrofonundan 16 kHz Int16 PCM olarak gider, metin dikte:event ile döner
  dikteStart: () => ipcRenderer.invoke('dikte:start'),
  dikteAudio: (id, chunk) => ipcRenderer.send('dikte:audio', id, chunk),
  dikteStop: (id) => ipcRenderer.send('dikte:stop', id),
  dikteCancel: (id) => ipcRenderer.send('dikte:cancel', id),
  dikteLocales: () => ipcRenderer.invoke('dikte:locales'),
  dikteMicSettings: () => ipcRenderer.invoke('dikte:micSettings'),
  onDikte: (cb) => ipcRenderer.on('dikte:event', (_e, id, msg) => cb(id, msg)),

  chatStart: (opts) => ipcRenderer.invoke('chat:start', opts),
  chatSend: (id, content, uuid) => ipcRenderer.send('chat:send', id, content, uuid), // uuid: mesajın kimliği (geri sarma)
  chatRewindPreview: (id, uuid) => ipcRenderer.invoke('chat:rewindPreview', id, uuid),
  chatRewind: (id, uuid, choice) => ipcRenderer.invoke('chat:rewind', id, uuid, choice), // choice: { code, convo }
  chatStopTask: (id, taskId) => ipcRenderer.invoke('chat:stopTask', id, taskId), // arka plandaki tek görevi durdur
  chatBackgroundTask: (id, toolUseId) => ipcRenderer.invoke('chat:backgroundTask', id, toolUseId), // ön plandaki komutu arka plana al
  // Seçilen/bırakılan dosyanın diskteki yolu (Electron 32+'da File.path yok); panodan gelen görselde boş
  filePath: (file) => { try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } },
  chatPermissionReply: (id, rid, reply) => ipcRenderer.send('chat:permissionReply', id, rid, reply),
  chatElicitationOpen: (id, rid) => ipcRenderer.invoke('chat:elicitationOpen', id, rid),
  chatInterrupt: (id) => ipcRenderer.invoke('chat:interrupt', id), // { ok, cancelled: kuyruktan çekilen mesajların kimlikleri }
  chatWithdraw: (id, uuid) => ipcRenderer.invoke('chat:withdraw', id, uuid), // kuyruktaki mesajı geri al: { ok, taken }
  chatSendNow: (id, uuid) => ipcRenderer.invoke('chat:sendNow', id, uuid), // kuyruktaki mesajı hemen gönder: { ok, uuid: yeni kimlik, taken }
  // "!" kabuk kipi (kabuk.js): komut sohbetin klasöründe çalışır, bitince Claude'a kayıt eki olarak gider: { ok, sent, code, ms, stopped… }
  chatShell: (id, runId, cmd) => ipcRenderer.invoke('chat:shell', id, runId, cmd),
  chatShellStop: (id, runId) => ipcRenderer.invoke('chat:shellStop', id, runId),
  onChatShellData: (cb) => ipcRenderer.on('chat:shellData', (_e, id, runId, stream, text) => cb(id, runId, stream, text)),
  chatSetModel: (id, model) => ipcRenderer.invoke('chat:setModel', id, model),
  chatSetMode: (id, mode) => ipcRenderer.invoke('chat:setMode', id, mode),
  chatSetEffort: (id, level) => ipcRenderer.invoke('chat:setEffort', id, level),
  chatClose: (id) => ipcRenderer.send('chat:close', id),
  accountInfo: (accountId, force) => ipcRenderer.invoke('account:info', accountId, force),
  accountLogin: (accountId) => ipcRenderer.invoke('account:login', accountId), // ilk açılış: giriş yapılmış mı (token harcamaz)
  mcpList: (accountId, cwd, withStatus) => ipcRenderer.invoke('mcp:list', accountId, cwd, withStatus),
  mcpToggle: (accountId, cwd, name, enabled) => ipcRenderer.invoke('mcp:toggle', accountId, cwd, name, enabled),
  pluginsList: (accountId, cwd) => ipcRenderer.invoke('plugins:list', accountId, cwd),
  pluginsToggle: (accountId, id, enabled) => ipcRenderer.invoke('plugins:toggle', accountId, id, enabled),
  skillsList: (accountId, cwd, force) => ipcRenderer.invoke('skills:list', accountId, cwd, force),
  skillsSet: (accountId, skill, mode) => ipcRenderer.invoke('skills:set', accountId, skill, mode),
  skillsCreate: (accountId, name, description) => ipcRenderer.invoke('skills:create', accountId, name, description),
  chatCommands: (chatId) => ipcRenderer.invoke('chat:commands', chatId),
  chatSessions: (accountId, cwd) => ipcRenderer.invoke('chat:sessions', accountId, cwd),
  chatAllSessions: (accountId) => ipcRenderer.invoke('chat:allSessions', accountId),
  chatHistory: (accountId, sessionId, cwd) => ipcRenderer.invoke('chat:history', accountId, sessionId, cwd),
  onChatMsg: (cb) => ipcRenderer.on('chat:msg', (_e, id, msg) => cb(id, msg)),
  onChatEnd: (cb) => ipcRenderer.on('chat:end', (_e, id, err) => cb(id, err)),
  onChatPermission: (cb) => ipcRenderer.on('chat:permission', (_e, id, req) => cb(id, req)),
  onChatPermissionDone: (cb) => ipcRenderer.on('chat:permissionDone', (_e, id, rid, why) => cb(id, rid, why)),
  onChatModels: (cb) => ipcRenderer.on('chat:models', (_e, id, models) => cb(id, models)),
  // Bağlam doluluğu ve otomatik sıkıştırma izni (compaction.js); kayıt saklama süresi önerisi
  onChatContext: (cb) => ipcRenderer.on('chat:context', (_e, id, u) => cb(id, u)),
  onCompactBlocked: (cb) => ipcRenderer.on('chat:compactBlocked', (_e, id, info) => cb(id, info)),
  // Sınav (sinav.js): sıkıştırmadan sonra kart; eşiğin üstünde "Sınavı yap" / "Atla"
  onExam: (cb) => ipcRenderer.on('sinav:event', (_e, id, ev) => cb(id, ev)),
  examRun: (chatId) => ipcRenderer.invoke('sinav:run', chatId),
  examSkip: (chatId) => ipcRenderer.invoke('sinav:skip', chatId),
  // Yeniden doğuş (dogus.js): tahmini bedel, başlatma, adımlar
  rebirthPlan: (chatId) => ipcRenderer.invoke('dogus:plan', chatId),
  rebirthStart: (chatId) => ipcRenderer.invoke('dogus:start', chatId),
  onRebirth: (cb) => ipcRenderer.on('dogus:event', (_e, id, ev) => cb(id, ev)),
  retention: (accountId) => ipcRenderer.invoke('settings:retention', accountId),
  setRetention: (accountId) => ipcRenderer.invoke('settings:setRetention', accountId),

  onChatArtifact: (cb) => ipcRenderer.on('chat:artifact', (_e, id, info) => cb(id, info)),

  artifactsList: () => ipcRenderer.invoke('artifacts:list'),
  artifactsRead: (id, n) => ipcRenderer.invoke('artifacts:read', id, n),
  artifactsAddFile: (filePath, source) => ipcRenderer.invoke('artifacts:addFile', filePath, source),
  artifactsAddContent: (opts) => ipcRenderer.invoke('artifacts:addContent', opts),
  artifactsUpdate: (id, patch) => ipcRenderer.invoke('artifacts:update', id, patch),
  artifactsRemove: (id) => ipcRenderer.invoke('artifacts:remove', id),
  artifactsDownload: (id, n) => ipcRenderer.invoke('artifacts:download', id, n),
  artifactsOpenExternal: (id, n) => ipcRenderer.invoke('artifacts:openExternal', id, n),
  artifactsReveal: (id) => ipcRenderer.invoke('artifacts:reveal', id),
  onArtifactsChanged: (cb) => ipcRenderer.on('artifacts:changed', () => cb()),

  simDevices: () => ipcRenderer.invoke('sim:devices'),
  simStatus: () => ipcRenderer.invoke('sim:status'),
  simAttach: (choice) => ipcRenderer.invoke('sim:attach', choice),
  simDetach: () => ipcRenderer.invoke('sim:detach'),
  simShutdown: (udid) => ipcRenderer.invoke('sim:shutdown', udid),
  simScreenshot: () => ipcRenderer.invoke('sim:screenshot'),
  simInput: (obj) => ipcRenderer.send('sim:input', obj),
  onSimState: (cb) => ipcRenderer.on('sim:state', (_e, st) => cb(st)),
  onSimFrame: (cb) => ipcRenderer.on('sim:frame', (_e, jpeg) => cb(jpeg)),
  onSimOpen: (cb) => ipcRenderer.on('sim:open', (_e, chatId) => cb(chatId)),

  browserAttach: (chatId, wcId) => ipcRenderer.invoke('browser:attach', chatId, wcId),
  browserUserNav: (chatId, url, wcId) => ipcRenderer.send('browser:userNav', chatId, url, wcId),
  browserViewport: (chatId, opts) => ipcRenderer.invoke('browser:viewport', chatId, opts),
  browserScreenshot: (chatId) => ipcRenderer.invoke('browser:screenshot', chatId),
  onBrowserOpen: (cb) => ipcRenderer.on('browser:open', (_e, chatId) => cb(chatId)),
  onBrowserViewport: (cb) => ipcRenderer.on('browser:viewport', (_e, chatId, size, wcId) => cb(chatId, size, wcId)),
  // Önizleme (preview.js): launch.json'daki sunucular; durum değişince bütün sekmelere
  previewList: (chatId) => ipcRenderer.invoke('preview:list', chatId),
  previewStart: (chatId, name) => ipcRenderer.invoke('preview:start', chatId, name),
  previewStop: (chatId, name) => ipcRenderer.invoke('preview:stop', chatId, name),
  onPreviewStatus: (cb) => ipcRenderer.on('preview:status', (_e, s) => cb(s)),
  // Yan oturumlar (sessions.js): ana süreç sekme açtırır / mesaj yazdırır; tur sonu bildirimi başlatan sohbete
  onSessionQuery: (cb) => ipcRenderer.on('session:query', (_e, id, op, args) => cb(id, op, args)),
  sessionReply: (id, reply) => ipcRenderer.send('session:reply', id, reply),
  onSessionEvent: (cb) => ipcRenderer.on('session:event', (_e, parentId, ev) => cb(parentId, ev)),
  // Octopus (octopus.js): hesabın ahtapotları, klasörün durumu (ahtapotu var mı, geçmişi var mı), açık sohbeti beyin yapma, kayıt değişince bildirim
  octopusList: (accountId) => ipcRenderer.invoke('octopus:list', accountId),
  octopusFolder: (accountId, cwd) => ipcRenderer.invoke('octopus:folder', accountId, cwd),
  octopusAdopt: (chatId) => ipcRenderer.invoke('octopus:adopt', chatId),
  octopusCloseArm: (octoId, armId) => ipcRenderer.invoke('octopus:closeArm', octoId, armId),
  onOctopusChanged: (cb) => ipcRenderer.on('octopus:changed', (_e, accountId) => cb(accountId)),
  // "Projeyi Octopus'a al" (alma.js): klasörü yalnız okuyarak tara, ahtapotu kur; ahtapotun ayarları (kol sınırı, hafıza)
  octopusSurvey: (accountId, cwd) => ipcRenderer.invoke('octopus:survey', accountId, cwd),
  octopusImport: (accountId, opts) => ipcRenderer.invoke('octopus:import', accountId, opts),
  octopusDelete: (octoId) => ipcRenderer.invoke('octopus:delete', octoId),
  octopusSettings: (octoId, patch) => ipcRenderer.invoke('octopus:settings', octoId, patch),
  // Defter (defter.js): ahtapotun satırları, arayüzden yazma (add, edit, supersede, pin, unpin, close, revert), satırın kaynağı, değişince bildirim
  defterList: (octoId) => ipcRenderer.invoke('defter:list', octoId),
  defterApply: (octoId, op, args) => ipcRenderer.invoke('defter:apply', octoId, op, args),
  defterSource: (octoId, id) => ipcRenderer.invoke('defter:source', octoId, id),
  defterImport: (octoId, patterns) => ipcRenderer.invoke('defter:import', octoId, patterns), // içe aktarma deseni (ahtapot kaydına)
  onDefterChanged: (cb) => ipcRenderer.on('defter:changed', (_e, octoId) => cb(octoId)),
  // Hafıza dizini (hafiza.js): Türkçeye uyumlu arama ({ query, project, account, limit }), durum, şimdi tara
  hafizaAra: (q) => ipcRenderer.invoke('hafiza:ara', q),
  hafizaDurum: (o) => ipcRenderer.invoke('hafiza:durum', o),
  hafizaTara: () => ipcRenderer.invoke('hafiza:tara'),
  // Ayarlar: hafızadaki projeler ve boyutlar, ahtapotu olmayan proje ekle/çıkar, "Hafızayı sil" (dizin ve arşiv)
  hafizaKapsam: () => ipcRenderer.invoke('hafiza:kapsam'),
  memoryAdd: (accountId, cwd) => ipcRenderer.invoke('memory:add', accountId, cwd),
  memoryRemove: (accountId, key) => ipcRenderer.invoke('memory:remove', accountId, key),
  hafizaSil: () => ipcRenderer.invoke('hafiza:sil'),
  // "Hafızada ara" penceresi: sohbetin hesabı ve klasörüyle ({ accountId, cwd, query, scope: 'proje'|'hesap', limit })
  hafizaSohbetteAra: (o) => ipcRenderer.invoke('hafiza:sohbetteAra', o),
  onWorktreeKept: (cb) => ipcRenderer.on('worktree:kept', (_e, info) => cb(info)),
  awakeStatus: () => ipcRenderer.invoke('awake:status'),
  // Kanca günlüğü (hooks.js): sohbetin aldığı Claude Code kanca olayları
  hooksLog: (chatId) => ipcRenderer.invoke('hooks:log', chatId),
  widgetRegister: (code) => ipcRenderer.invoke('widget:register', code),
  changesList: (cwd) => ipcRenderer.invoke('changes:list', cwd),
  changesDiff: (root, file) => ipcRenderer.invoke('changes:diff', root, file),
  fileRead: (file) => ipcRenderer.invoke('file:read', file),
  filesMentionable: (cwd) => ipcRenderer.invoke('files:mentionable', cwd), // `@dosya` önerileri (renderer/mentions.js)
  fileOpen: (file, line) => ipcRenderer.invoke('file:open', file, line),
  editorList: () => ipcRenderer.invoke('editor:list'),
  fileReveal: (file) => ipcRenderer.send('file:reveal', file),
  onChangesOpen: (cb) => ipcRenderer.on('changes:open', (_e, chatId, opts) => cb(chatId, opts)),
  // PR / CI izleme (prwatch.js): durum düğmesi ve olay kartları
  onPrState: (cb) => ipcRenderer.on('pr:state', (_e, chatId, st) => cb(chatId, st)),
  onPrEvent: (cb) => ipcRenderer.on('pr:event', (_e, chatId, ev) => cb(chatId, ev)),
  prAutofix: (chatId, on) => ipcRenderer.invoke('pr:autofix', chatId, on),
  prRefresh: (chatId) => ipcRenderer.invoke('pr:refresh', chatId),
  prUnwatch: (chatId) => ipcRenderer.invoke('pr:unwatch', chatId),
  onBrowserDownload: (cb) => ipcRenderer.on('browser:download', (_e, chatId, name) => cb(chatId, name)),

  onMenu: (cb) => ipcRenderer.on('menu:cmd', (_e, cmd, arg) => cb(cmd, arg)),
  openExternal: (url) => ipcRenderer.send('open:external', url),
  openFolder: (dir) => ipcRenderer.send('open:folder', dir),
  notify: (title, body) => ipcRenderer.send('notify', { title, body }),
});
