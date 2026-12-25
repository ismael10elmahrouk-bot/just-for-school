// Onglet « Fiches de révision » (BETA) — module autonome injecté dans le tiroir.
// Arborescence : matières -> chapitres -> fiches. Les données viennent de /__fiches.
// Bonus : recherche, favoris, fiches lues, téléchargement hors-ligne (IndexedDB),
// reprise de lecture, fiche du jour et fiche aléatoire.
(function () {
  'use strict';

  var API_BASE = (function () {
    try {
      if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
        return 'https://just-for-school.onrender.com';
      }
    } catch (e) {}
    return '';
  })();

  function api(path) { return API_BASE + path; }

  var LS_TREE = 'jfs_fiches_tree_v1';
  var LS_FAVS = 'jfs_fiches_favs_v1';
  var LS_READ = 'jfs_fiches_read_v1';
  var LS_LAST = 'jfs_fiches_last_v1';
  var DB_NAME = 'jfs-fiches-db';
  var STORE = 'files';

  var data = null;
  var loading = false;
  var loadPromise = null;
  var loadError = '';
  var lastFailAt = 0;
  var offlineTree = false;
  var subjectId = null;
  var chapterId = null;
  var topFilter = 'all';
  var query = '';
  var layer = null;
  var headerEl = null;
  var bodyEl = null;
  var searchEl = null;
  var searchWrapEl = null;
  var index = [];
  var byId = {};
  var favs = {};
  var readMap = {};
  var last = null;
  var offlineIds = {};
  var downloading = {};
  var memOffline = {};
  var dbPromise = null;
  var toastMsg = '';
  var toastTimer = null;

  var STYLE = [
    '.jfs-layer{position:fixed;inset:0;z-index:10000;overflow-y:auto;-webkit-overflow-scrolling:touch;background:var(--bg,#0f1115);color:var(--text,#f2f4f8);padding:calc(env(safe-area-inset-top,0px) + 14px) 16px calc(env(safe-area-inset-bottom,0px) + 28px)}',
    '.jfs-layer[hidden]{display:none}',
    '.jfs-head{display:flex;align-items:center;gap:10px;margin-bottom:4px}',
    '.jfs-back{width:40px;height:40px;border-radius:12px;border:1px solid var(--border,#262b36);background:var(--surface,#171a21);color:var(--text,#f2f4f8);font-size:1.05rem;display:flex;align-items:center;justify-content:center;flex:0 0 auto;cursor:pointer}',
    '.jfs-title{margin:0;font-size:1.2rem;font-weight:800;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.jfs-beta{flex:0 0 auto;font-size:.66rem;font-weight:800;letter-spacing:.08em;background:#f59e0b;color:#1a1205;border-radius:999px;padding:4px 9px}',
    '.jfs-sub{margin:0 0 14px 50px;color:var(--text-muted,#98a2b3);font-size:.8rem;min-height:1em}',
    '.jfs-search{display:flex;align-items:center;gap:8px;background:var(--surface,#171a21);border:1px solid var(--border,#262b36);border-radius:14px;padding:0 12px;margin:0 0 12px}',
    '.jfs-search:focus-within{border-color:var(--primary,#00ae42)}',
    '.jfs-search-ico{color:var(--text-muted,#98a2b3);font-size:.95rem}',
    '.jfs-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:var(--text,#f2f4f8);padding:12px 0;font:inherit;font-size:.92rem}',
    '.jfs-search-clear{border:0;background:transparent;color:var(--text-muted,#98a2b3);font-size:1rem;padding:6px;cursor:pointer}',
    '.jfs-progress{background:var(--surface,#171a21);border:1px solid var(--border,#262b36);border-radius:16px;padding:13px 14px;margin-bottom:10px}',
    '.jfs-progress-top{display:flex;align-items:center;justify-content:space-between;gap:10px;font-size:.84rem}',
    '.jfs-progress-top strong{font-weight:800}',
    '.jfs-progress-top span{color:var(--text-muted,#98a2b3);font-size:.78rem}',
    '.jfs-progress-track{height:7px;border-radius:999px;background:var(--surface-alt,#1e293b);overflow:hidden;margin-top:8px}',
    '.jfs-progress-fill{height:100%;border-radius:999px;background:var(--primary,#00ae42);transition:width .25s ease}',
    '.jfs-hero{display:flex;align-items:center;gap:12px;width:100%;text-align:left;background:var(--surface,#171a21);border:1px solid var(--border,#262b36);border-radius:16px;padding:12px 14px;margin-bottom:10px;color:var(--text,#f2f4f8);font:inherit;cursor:pointer}',
    '.jfs-hero:active{transform:scale(.995)}',
    '.jfs-hero-daily{border-color:rgba(245,158,11,.55);background:linear-gradient(135deg,var(--surface,#171a21),rgba(245,158,11,.12))}',
    '.jfs-hero-emoji{font-size:1.35rem;flex:0 0 auto}',
    '.jfs-hero-main{flex:1;min-width:0}',
    '.jfs-hero-label{font-size:.68rem;font-weight:800;letter-spacing:.07em;text-transform:uppercase;color:var(--text-muted,#98a2b3)}',
    '.jfs-hero-daily .jfs-hero-label{color:#d97706}',
    '.jfs-hero-title{font-weight:800;font-size:.94rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:1px}',
    '.jfs-hero-meta{color:var(--text-muted,#98a2b3);font-size:.74rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:1px}',
    '.jfs-hero-go{font-size:.78rem;font-weight:800;color:var(--primary,#00ae42);flex:0 0 auto}',
    '.jfs-chips{display:flex;flex-wrap:wrap;gap:6px;margin:2px 0 12px;align-items:center}',
    '.jfs-chip{border:1px solid var(--border,#262b36);background:var(--surface,#171a21);color:var(--text-muted,#98a2b3);border-radius:999px;padding:6px 11px;font-size:.78rem;font-weight:600;cursor:pointer;font-family:inherit}',
    '.jfs-chip.on{background:var(--primary-soft,rgba(0,174,66,.15));border-color:var(--primary,#00ae42);color:var(--primary,#00ae42)}',
    '.jfs-chip-random{margin-left:auto;border-style:dashed}',
    '.jfs-list{display:flex;flex-direction:column;gap:9px}',
    '.jfs-item{display:flex;align-items:center;gap:12px;width:100%;text-align:left;background:var(--surface,#171a21);border:1px solid var(--border,#262b36);border-radius:14px;padding:14px;color:var(--text,#f2f4f8);font:inherit;cursor:pointer}',
    '.jfs-item:active{transform:scale(.99)}',
    '.jfs-emoji{font-size:1.25rem;flex:0 0 auto}',
    '.jfs-item-main{flex:1;min-width:0;display:block}',
    '.jfs-item-title{display:block;font-weight:700;font-size:.95rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.jfs-item-meta{display:block;color:var(--text-muted,#98a2b3);font-size:.76rem;margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.jfs-arrow{color:var(--text-muted,#98a2b3);font-size:1.1rem;flex:0 0 auto}',
    '.jfs-sheet{display:flex;align-items:stretch;background:var(--surface,#171a21);border:1px solid var(--border,#262b36);border-radius:14px;overflow:hidden}',
    '.jfs-sheet.is-read{border-color:rgba(0,174,66,.35)}',
    '.jfs-sheet-main{flex:1;min-width:0;display:flex;align-items:center;gap:12px;text-align:left;background:transparent;border:0;padding:13px 6px 13px 14px;color:var(--text,#f2f4f8);font:inherit;cursor:pointer}',
    '.jfs-sheet-main:active{background:var(--surface-alt,#1e293b)}',
    '.jfs-sheet-actions{display:flex;align-items:center;gap:2px;padding:0 6px 0 2px}',
    '.jfs-icon-btn{width:36px;height:36px;border-radius:10px;border:0;background:transparent;color:var(--text-muted,#98a2b3);font-size:1rem;display:flex;align-items:center;justify-content:center;cursor:pointer;flex:0 0 auto}',
    '.jfs-icon-btn:active{background:var(--surface-alt,#1e293b)}',
    '.jfs-icon-btn.on{color:#f59e0b}',
    '.jfs-icon-btn.off{color:var(--primary,#00ae42)}',
    '.jfs-tags{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}',
    '.jfs-tag{font-size:.64rem;font-weight:800;border-radius:999px;padding:2px 7px;background:var(--surface-alt,#1e293b);color:var(--text-muted,#98a2b3);letter-spacing:.02em}',
    '.jfs-tag-read{background:rgba(0,174,66,.15);color:var(--primary,#00ae42)}',
    '.jfs-tag-off{background:rgba(59,130,246,.16);color:#3b82f6}',
    '.jfs-tag-fav{background:rgba(245,158,11,.16);color:#d97706}',
    '.jfs-state{padding:28px 10px;text-align:center;color:var(--text-muted,#98a2b3);font-size:.9rem}',
    '.jfs-retry{margin-top:12px;padding:10px 16px;border-radius:10px;border:0;background:var(--primary,#00ae42);color:#fff;font-weight:700;cursor:pointer}',
    '.jfs-drawer-beta{margin-left:auto;font-size:.62rem;font-weight:800;letter-spacing:.06em;background:#f59e0b;color:#1a1205;border-radius:999px;padding:2px 7px}',
    '.jfs-toast{position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 18px);transform:translateX(-50%);z-index:10050;background:var(--text,#f2f4f8);color:var(--bg,#0f1115);padding:9px 14px;border-radius:999px;font-size:.8rem;font-weight:700;max-width:88vw;text-align:center;box-shadow:0 6px 22px rgba(0,0,0,.3)}'
  ].join('');

  function injectStyle() {
    if (document.getElementById('jfs-fiches-style')) return;
    var style = document.createElement('style');
    style.id = 'jfs-fiches-style';
    style.textContent = STYLE;
    document.head.appendChild(style);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function readJson(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      if (!raw) return fallback;
      var val = JSON.parse(raw);
      return val && typeof val === 'object' ? val : fallback;
    } catch (e) { return fallback; }
  }

  function writeJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }

  function toast(msg) {
    toastMsg = msg;
    var old = document.getElementById('jfs-fiches-toast');
    if (old) old.remove();
    if (!msg) return;
    var node = el('div', 'jfs-toast', msg);
    node.id = 'jfs-fiches-toast';
    document.body.appendChild(node);
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      var cur = document.getElementById('jfs-fiches-toast');
      if (cur) cur.remove();
    }, 2600);
  }

  function formatSize(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + ' o';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' Ko';
    return (n / (1024 * 1024)).toFixed(1).replace('.', ',') + ' Mo';
  }

  function norm(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  }

  // ---------- IndexedDB (fiches hors-ligne) ----------
  function openDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!window.indexedDB) { reject(new Error('indexedDB indisponible')); return; }
      var req;
      try { req = window.indexedDB.open(DB_NAME, 1); } catch (e) { reject(e); return; }
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB indisponible')); };
    });
    return dbPromise;
  }

  function idbOp(mode, fn) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx, store, result;
        try {
          tx = db.transaction(STORE, mode);
          store = tx.objectStore(STORE);
          result = fn(store);
        } catch (e) { reject(e); return; }
        tx.oncomplete = function () { resolve(result && typeof result === 'object' ? result.result : undefined); };
        tx.onerror = function () { reject(tx.error || new Error('Erreur IndexedDB')); };
        tx.onabort = function () { reject(tx.error || new Error('Erreur IndexedDB')); };
      });
    });
  }

  function loadOfflineKeys() {
    return idbOp('readonly', function (store) { return store.getAllKeys(); })
      .then(function (keys) {
        offlineIds = {};
        (keys || []).forEach(function (key) { offlineIds[String(key)] = true; });
      })
      .catch(function () {});
  }

  function getOffline(id) {
    return idbOp('readonly', function (store) { return store.get(id); })
      .then(function (rec) { return rec || memOffline[id] || null; })
      .catch(function () { return memOffline[id] || null; });
  }

  function putOffline(id, record) {
    memOffline[id] = record;
    offlineIds[id] = true;
    return idbOp('readwrite', function (store) { store.put(record, id); }).catch(function () {});
  }

  function deleteOffline(id) {
    delete memOffline[id];
    delete offlineIds[id];
    return idbOp('readwrite', function (store) { store.delete(id); }).catch(function () {});
  }

  // ---------- Données ----------
  function rebuildIndex() {
    index = [];
    byId = {};
    var subjects = (data && data.subjects) || [];
    subjects.forEach(function (subject) {
      (subject.chapters || []).forEach(function (chapter) {
        (chapter.sheets || []).forEach(function (sheet) {
          var entry = {
            id: sheet.id,
            title: sheet.title || sheet.filename || 'Fiche',
            filename: sheet.filename || '',
            size: sheet.size || 0,
            mime: sheet.mime || '',
            subjectId: subject.id,
            subjectName: subject.name || 'Matière',
            chapterId: chapter.id,
            chapterName: chapter.name || 'Chapitre',
            haystack: norm([sheet.title, sheet.filename, subject.name, chapter.name].join(' '))
          };
          index.push(entry);
          byId[entry.id] = entry;
        });
      });
    });
  }

  function applyTree(payload, fromCache) {
    data = payload && Array.isArray(payload.subjects) ? payload : { subjects: [] };
    offlineTree = !!fromCache;
    loadError = '';
    rebuildIndex();
    // Nettoyer les favoris / lus / hors-ligne qui ne correspondent plus à une fiche.
    var changed = false;
    Object.keys(favs).forEach(function (id) { if (!byId[id]) { delete favs[id]; changed = true; } });
    if (changed) writeJson(LS_FAVS, favs);
    var changedRead = false;
    Object.keys(readMap).forEach(function (id) { if (!byId[id]) { delete readMap[id]; changedRead = true; } });
    if (changedRead) writeJson(LS_READ, readMap);
    Object.keys(offlineIds).forEach(function (id) { if (!byId[id]) { delete offlineIds[id]; deleteOffline(id); } });
  }

  function load(force) {
    if (loading && loadPromise) return loadPromise;
    if (data && !force) return Promise.resolve(data);
    loading = true;
    loadError = '';
    if (layer) render();
    loadPromise = fetch(api('/__fiches'), { cache: 'no-store', credentials: 'omit' })
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function (payload) {
        applyTree(payload, false);
        writeJson(LS_TREE, payload);
      })
      .catch(function (err) {
        if (window.console) console.warn('[fiches]', err && err.message ? err.message : err);
        var cached = readJson(LS_TREE, null);
        if (cached && cached.subjects) {
          applyTree(cached, true);
        } else {
          loadError = 'Impossible de charger les fiches.';
          lastFailAt = Date.now();
        }
      })
      .then(function () {
        loading = false;
        loadPromise = null;
        if (layer) render();
        try { window.dispatchEvent(new CustomEvent('jfs-fiches-ready')); } catch (e) {}
        return data;
      });
    return loadPromise;
  }

  function prefetch() {
    if (data) return Promise.resolve(data);
    if (loading && loadPromise) return loadPromise;
    // Après un échec récent, on évite de relancer une requête en boucle.
    if (loadError && Date.now() - lastFailAt < 15000) return Promise.resolve(null);
    return load(false);
  }

  function currentSubject() {
    if (!data || !subjectId) return null;
    for (var i = 0; i < data.subjects.length; i += 1) {
      if (data.subjects[i].id === subjectId) return data.subjects[i];
    }
    return null;
  }

  function currentChapter() {
    var subject = currentSubject();
    if (!subject) return null;
    var chapters = subject.chapters || [];
    for (var i = 0; i < chapters.length; i += 1) {
      if (chapters[i].id === chapterId) return chapters[i];
    }
    return null;
  }

  function lastEntry() {
    if (!last || !last.id || !byId[last.id]) return null;
    return byId[last.id];
  }

  function dailyEntry() {
    if (!index.length) return null;
    var now = new Date();
    var key = now.getFullYear() + '-' + (now.getMonth() + 1) + '-' + now.getDate();
    var hash = 0;
    for (var i = 0; i < key.length; i += 1) hash = (hash * 31 + key.charCodeAt(i)) >>> 0;
    return index[hash % index.length];
  }

  function markRead(id) {
    readMap[id] = Date.now();
    writeJson(LS_READ, readMap);
  }

  function saveLast(entry) {
    last = {
      id: entry.id,
      title: entry.title,
      subjectName: entry.subjectName,
      chapterName: entry.chapterName,
      at: Date.now()
    };
    writeJson(LS_LAST, last);
  }

  function toggleFav(id) {
    if (favs[id]) delete favs[id];
    else favs[id] = Date.now();
    writeJson(LS_FAVS, favs);
    render();
  }

  // ---------- Ouverture d'une fiche ----------
  function blobToBase64(blob) {
    return new Promise(function (resolve, reject) {
      try {
        var fr = new FileReader();
        fr.onload = function () {
          var s = String(fr.result || '');
          var comma = s.indexOf(',');
          resolve(comma >= 0 ? s.slice(comma + 1) : s);
        };
        fr.onerror = function () { reject(fr.error || new Error('Lecture impossible')); };
        fr.readAsDataURL(blob);
      } catch (e) { reject(e); }
    });
  }

  function nativePdfBridge() {
    return !!(window.JfsNative && typeof window.JfsNative.openPdf === 'function');
  }

  function openOfflineRecord(rec, entry, preWin) {
    var blob = rec && rec.blob;
    if (!blob) return false;
    var isPdf = /pdf/i.test(entry.filename || '') || /pdf/i.test(entry.mime || '');
    if (isPdf && nativePdfBridge()) {
      blobToBase64(blob).then(function (b64) {
        try { window.JfsNative.openPdf(b64, entry.filename || 'fiche.pdf'); }
        catch (e) { toast('Ouverture hors-ligne impossible.'); }
      }).catch(function () { toast('Lecture de la fiche impossible.'); });
      return true;
    }
    var url;
    try { url = URL.createObjectURL(blob); } catch (e) { return false; }
    // Si un onglet a été pré-ouvert (pour ne pas être bloqué par le navigateur),
    // on y navigue directement.
    var opened = false;
    if (preWin && !preWin.closed) {
      try { preWin.location.href = url; opened = true; } catch (e) {}
    }
    if (!opened) {
      var win = null;
      try { win = window.open(url, '_blank'); } catch (e) {}
      if (!win) {
        try {
          var a = document.createElement('a');
          a.href = url;
          a.target = '_blank';
          a.rel = 'noopener';
          document.body.appendChild(a);
          a.click();
          a.remove();
        } catch (e2) {}
      }
    }
    setTimeout(function () { try { URL.revokeObjectURL(url); } catch (e) {} }, 120000);
    return true;
  }

  function openOnline(entry) {
    var url = api('/__fiches/file/' + encodeURIComponent(entry.id));
    try {
      var win = window.open(url, '_blank');
      if (win) { try { win.opener = null; } catch (e) {} }
      else {
        var a = document.createElement('a');
        a.href = url;
        a.target = '_blank';
        a.rel = 'noopener';
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch (e) { toast('Ouverture impossible.'); }
  }

  function openSheet(entry) {
    if (!entry) return;
    markRead(entry.id);
    saveLast(entry);
    if (layer) render();
    var onlineUrl = api('/__fiches/file/' + encodeURIComponent(entry.id));
    var wasOffline = !!offlineIds[entry.id];
    if (!wasOffline) {
      // Ouverture en ligne synchrone : conserve le geste utilisateur (Safari iOS).
      openOnline(entry);
      if (offlineTree) toast('Fiche non téléchargée : ouverture en ligne nécessaire.');
      return;
    }
    var useBridge = nativePdfBridge() && (/pdf/i.test(entry.filename || '') || /pdf/i.test(entry.mime || ''));
    var preWin = null;
    if (!useBridge) {
      // Pré-ouverture d'un onglet pour éviter le blocage des pop-ups après la lecture IndexedDB.
      try { preWin = window.open('about:blank', '_blank'); } catch (e) { preWin = null; }
      if (preWin) { try { preWin.opener = null; } catch (e) {} }
    }
    getOffline(entry.id).then(function (rec) {
      if (rec && rec.blob) {
        openOfflineRecord(rec, entry, preWin);
      } else {
        delete offlineIds[entry.id];
        if (preWin && !preWin.closed) {
          try { preWin.location.href = onlineUrl; return; } catch (e) {}
        }
        openOnline(entry);
      }
    });
  }

  function openLoadedEntry(entry) {
    if (!entry) { toast('Fiche introuvable.'); return; }
    ensureLayer();
    subjectId = entry.subjectId;
    chapterId = entry.chapterId;
    layer.hidden = false;
    document.body.style.overflow = 'hidden';
    layer.scrollTop = 0;
    render();
    openSheet(entry);
  }

  function openById(id) {
    // Si l'arbre est déjà chargé, on ouvre dans le geste utilisateur (Safari iOS).
    if (data) { openLoadedEntry(byId[id]); return Promise.resolve(); }
    return prefetch().then(function () { openLoadedEntry(byId[id]); });
  }

  function openRandom() {
    // Si l'arbre est déjà chargé, on ouvre dans le geste utilisateur (Safari iOS).
    if (data) { pickRandom(); return Promise.resolve(); }
    return prefetch().then(pickRandom);
  }

  function pickRandom() {
    if (!index.length) { toast('Aucune fiche disponible.'); return; }
    var pool = index;
    if (pool.length > 1 && byId[last && last.id]) {
      pool = pool.filter(function (entry) { return entry.id !== last.id; });
    }
    openLoadedEntry(pool[Math.floor(Math.random() * pool.length)]);
  }

  function downloadSheet(id) {
    if (downloading[id]) return;
    var entry = byId[id];
    if (!entry) return;
    downloading[id] = true;
    if (layer) render();
    fetch(api('/__fiches/file/' + encodeURIComponent(id)), { cache: 'no-store', credentials: 'omit' })
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.blob();
      })
      .then(function (blob) {
        return putOffline(id, {
          sheetId: id,
          title: entry.title,
          filename: entry.filename || 'fiche.pdf',
          mime: entry.mime || blob.type || 'application/pdf',
          savedAt: Date.now(),
          blob: blob
        });
      })
      .then(function () {
        toast('Fiche enregistrée hors-ligne.');
      })
      .catch(function (err) {
        if (window.console) console.warn('[fiches:download]', err && err.message ? err.message : err);
        toast('Téléchargement impossible (réseau).');
      })
      .then(function () {
        delete downloading[id];
        if (layer) render();
      });
  }

  function removeOffline(id) {
    deleteOffline(id).then(function () { toast('Copie hors-ligne supprimée.'); });
    if (layer) render();
  }

  // ---------- Tiroir ----------
  function ensureDrawerItem() {
    var footer = document.querySelector('.drawer-footer');
    if (!footer || !footer.parentNode) return;
    if (document.querySelector('[data-jfs-fiches]')) return;
    var button = el('button', 'drawer-item');
    button.type = 'button';
    button.setAttribute('data-jfs-fiches', '1');
    button.appendChild(el('span', 'nav-icon', '📄'));
    button.appendChild(el('span', 'drawer-label', 'Fiches'));
    button.appendChild(el('span', 'jfs-drawer-beta', 'BETA'));
    button.addEventListener('click', function () {
      var overlay = document.querySelector('.drawer-overlay');
      if (overlay) overlay.click();
      openPanel();
    });
    var items = document.querySelectorAll('.drawer-item');
    var anchor = null;
    for (var i = 0; i < items.length; i += 1) {
      var label = items[i].querySelector('.drawer-label');
      if (label && label.textContent.trim() === 'Couleurs') { anchor = items[i]; break; }
    }
    if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(button, anchor);
    else if (footer.parentNode) footer.parentNode.insertBefore(button, footer);
  }

  function startObserver() {
    injectStyle();
    favs = readJson(LS_FAVS, {});
    readMap = readJson(LS_READ, {});
    last = readJson(LS_LAST, null);
    var scheduled = false;
    var observer = new MutationObserver(function () {
      if (scheduled) return;
      scheduled = true;
      window.requestAnimationFrame(function () {
        scheduled = false;
        ensureDrawerItem();
      });
    });
    observer.observe(document.body, { childList: true, subtree: true });
    ensureDrawerItem();
    loadOfflineKeys();
  }

  // ---------- Interface ----------
  function ensureLayer() {
    if (layer) return;
    layer = el('div', 'jfs-layer');
    layer.hidden = true;
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-label', 'Fiches de révision');
    headerEl = el('div', 'jfs-header');
    bodyEl = el('div', 'jfs-body');
    layer.appendChild(headerEl);
    layer.appendChild(bodyEl);
    document.body.appendChild(layer);
  }

  function openPanel() {
    ensureLayer();
    subjectId = null;
    chapterId = null;
    topFilter = 'all';
    query = '';
    if (searchEl) searchEl.value = '';
    layer.hidden = false;
    document.body.style.overflow = 'hidden';
    layer.scrollTop = 0;
    render();
    load(false);
    loadOfflineKeys().then(function () { if (layer && !layer.hidden) render(); });
  }

  function closePanel() {
    if (layer) layer.hidden = true;
    document.body.style.overflow = '';
  }

  function goBack() {
    if (chapterId) { chapterId = null; render(); layer.scrollTop = 0; return; }
    if (subjectId) { subjectId = null; render(); layer.scrollTop = 0; return; }
    closePanel();
  }

  function ensureSearchEl() {
    if (searchEl) return;
    searchWrapEl = el('div', 'jfs-search');
    searchWrapEl.appendChild(el('span', 'jfs-search-ico', '🔍'));
    searchEl = el('input');
    searchEl.type = 'search';
    searchEl.setAttribute('placeholder', 'Rechercher une fiche (Pythagore, Brevet…)');
    searchEl.setAttribute('aria-label', 'Rechercher une fiche');
    searchEl.setAttribute('autocomplete', 'off');
    searchEl.setAttribute('spellcheck', 'false');
    searchEl.addEventListener('input', function () {
      query = searchEl.value || '';
      updateClearButton();
      renderBody();
    });
    searchWrapEl.appendChild(searchEl);
    clearBtn = el('button', 'jfs-search-clear', '✕');
    clearBtn.type = 'button';
    clearBtn.setAttribute('aria-label', 'Effacer la recherche');
    clearBtn.addEventListener('click', function () {
      query = '';
      searchEl.value = '';
      updateClearButton();
      renderBody();
      try { searchEl.focus(); } catch (e) {}
    });
    searchWrapEl.appendChild(clearBtn);
  }

  var clearBtn = null;
  function updateClearButton() {
    if (clearBtn) clearBtn.style.display = query ? '' : 'none';
  }

  function countSheets(subject) {
    var total = 0;
    (subject.chapters || []).forEach(function (chapter) { total += (chapter.sheets || []).length; });
    return total;
  }

  function renderHeader() {
    if (!headerEl) return;
    while (headerEl.firstChild) headerEl.removeChild(headerEl.firstChild);
    var subject = currentSubject();
    var chapter = currentChapter();
    var title = 'Fiches de révision';
    var subtitle = 'Choisis une matière';
    if (index.length) {
      var subjectsCount = (data && data.subjects) ? data.subjects.length : 0;
      if (!subject) subtitle = index.length + ' fiche' + (index.length > 1 ? 's' : '') + ' · ' + subjectsCount + ' matière' + (subjectsCount > 1 ? 's' : '');
    }
    if (chapter) { title = chapter.name; subtitle = 'Choisis une fiche'; }
    else if (subject) { title = subject.name; subtitle = 'Choisis un chapitre'; }

    var head = el('div', 'jfs-head');
    var back = el('button', 'jfs-back', (subject || chapter) ? '←' : '✕');
    back.type = 'button';
    back.setAttribute('aria-label', (subject || chapter) ? 'Retour' : 'Fermer');
    back.addEventListener('click', goBack);
    head.appendChild(back);
    head.appendChild(el('h2', 'jfs-title', title));
    head.appendChild(el('span', 'jfs-beta', 'BETA'));
    headerEl.appendChild(head);
    headerEl.appendChild(el('p', 'jfs-sub', subtitle));

    if (!subject) {
      ensureSearchEl();
      updateClearButton();
      headerEl.appendChild(searchWrapEl);
    } else if (searchWrapEl && searchWrapEl.parentNode) {
      searchWrapEl.parentNode.removeChild(searchWrapEl);
    }
  }

  function makeSheetRow(entry, showPath) {
    var row = el('div', 'jfs-sheet' + (readMap[entry.id] ? ' is-read' : ''));
    var main = el('button', 'jfs-sheet-main');
    main.type = 'button';
    main.appendChild(el('span', 'jfs-emoji', readMap[entry.id] ? '✅' : '📄'));
    var info = el('span', 'jfs-item-main');
    info.appendChild(el('span', 'jfs-item-title', entry.title));
    var metaText;
    if (showPath) metaText = entry.subjectName + ' · ' + entry.chapterName;
    else metaText = (entry.filename || 'Fiche') + ' · ' + formatSize(entry.size);
    info.appendChild(el('span', 'jfs-item-meta', metaText));
    var tags = el('span', 'jfs-tags');
    if (readMap[entry.id]) tags.appendChild(el('span', 'jfs-tag jfs-tag-read', 'Révisée'));
    if (favs[entry.id]) tags.appendChild(el('span', 'jfs-tag jfs-tag-fav', '★ Favori'));
    if (offlineIds[entry.id]) tags.appendChild(el('span', 'jfs-tag jfs-tag-off', '📥 Hors-ligne'));
    if (tags.childNodes.length) info.appendChild(tags);
    main.appendChild(info);
    main.addEventListener('click', function () { openSheet(entry); });
    row.appendChild(main);

    var actions = el('div', 'jfs-sheet-actions');
    var favBtn = el('button', 'jfs-icon-btn' + (favs[entry.id] ? ' on' : ''), favs[entry.id] ? '★' : '☆');
    favBtn.type = 'button';
    favBtn.setAttribute('aria-label', favs[entry.id] ? 'Retirer des favoris' : 'Ajouter aux favoris');
    favBtn.title = favs[entry.id] ? 'Retirer des favoris' : 'Ajouter aux favoris';
    favBtn.addEventListener('click', function (ev) { ev.stopPropagation(); toggleFav(entry.id); });
    actions.appendChild(favBtn);

    var offBtn;
    if (downloading[entry.id]) {
      offBtn = el('button', 'jfs-icon-btn', '…');
      offBtn.type = 'button';
      offBtn.disabled = true;
      offBtn.title = 'Téléchargement…';
    } else if (offlineIds[entry.id]) {
      offBtn = el('button', 'jfs-icon-btn off', '📥');
      offBtn.type = 'button';
      offBtn.title = 'Disponible hors-ligne — appuyer pour supprimer';
      offBtn.setAttribute('aria-label', 'Supprimer la copie hors-ligne');
      offBtn.addEventListener('click', function (ev) { ev.stopPropagation(); removeOffline(entry.id); });
    } else {
      offBtn = el('button', 'jfs-icon-btn', '⬇');
      offBtn.type = 'button';
      offBtn.title = 'Télécharger pour lire hors-ligne';
      offBtn.setAttribute('aria-label', 'Télécharger pour lire hors-ligne');
      offBtn.addEventListener('click', function (ev) { ev.stopPropagation(); downloadSheet(entry.id); });
    }
    actions.appendChild(offBtn);
    row.appendChild(actions);
    return row;
  }

  function makeItem(emoji, title, meta, onOpen) {
    var button = el('button', 'jfs-item');
    button.type = 'button';
    button.appendChild(el('span', 'jfs-emoji', emoji));
    var main = el('span', 'jfs-item-main');
    main.appendChild(el('span', 'jfs-item-title', title));
    if (meta) main.appendChild(el('span', 'jfs-item-meta', meta));
    button.appendChild(main);
    button.appendChild(el('span', 'jfs-arrow', '›'));
    button.addEventListener('click', onOpen);
    return button;
  }

  function makeHero(entry, opts) {
    var button = el('button', 'jfs-hero' + (opts.daily ? ' jfs-hero-daily' : ''));
    button.type = 'button';
    button.appendChild(el('span', 'jfs-hero-emoji', opts.emoji));
    var main = el('span', 'jfs-hero-main');
    main.appendChild(el('span', 'jfs-hero-label', opts.label));
    main.appendChild(el('div', 'jfs-hero-title', entry.title));
    main.appendChild(el('div', 'jfs-hero-meta', entry.subjectName + ' · ' + entry.chapterName));
    button.appendChild(main);
    button.appendChild(el('span', 'jfs-hero-go', opts.action || 'Ouvrir →'));
    button.addEventListener('click', function () { openSheet(entry); });
    return button;
  }

  function filteredEntries() {
    if (query.trim()) {
      var terms = norm(query).trim().split(/\s+/).filter(Boolean);
      if (!terms.length) return index.slice();
      return index.filter(function (entry) {
        for (var i = 0; i < terms.length; i += 1) {
          if (entry.haystack.indexOf(terms[i]) === -1) return false;
        }
        return true;
      });
    }
    if (topFilter === 'favs') return index.filter(function (entry) { return !!favs[entry.id]; });
    if (topFilter === 'offline') return index.filter(function (entry) { return !!offlineIds[entry.id]; });
    if (topFilter === 'read') return index.filter(function (entry) { return !!readMap[entry.id]; });
    return null;
  }

  function buildSearchList() {
    var entries = filteredEntries() || [];
    var list = el('div', 'jfs-list');
    if (query.trim()) {
      var countLine = el('div', 'jfs-sub', entries.length + ' résultat' + (entries.length > 1 ? 's' : '') + ' pour « ' + query.trim() + ' »');
      countLine.style.margin = '0 0 4px';
      bodyEl.appendChild(countLine);
    }
    if (!entries.length) {
      var msg = query.trim() ? 'Aucune fiche ne correspond à ta recherche.' : (topFilter === 'favs' ? 'Aucune fiche en favori pour le moment. Appuie sur ☆ pour en ajouter.' : topFilter === 'offline' ? 'Aucune fiche téléchargée. Appuie sur ⬇ pour lire une fiche hors-ligne.' : 'Aucune fiche révisée pour le moment.');
      bodyEl.appendChild(el('div', 'jfs-state', msg));
      return;
    }
    entries.forEach(function (entry) { list.appendChild(makeSheetRow(entry, true)); });
    bodyEl.appendChild(list);
  }

  function renderBody() {
    if (!bodyEl) return;
    while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);

    if (loading && !data) {
      bodyEl.appendChild(el('div', 'jfs-state', 'Chargement des fiches…'));
      return;
    }
    if (loadError && !data) {
      var state = el('div', 'jfs-state');
      state.appendChild(el('div', '', loadError));
      var retry = el('button', 'jfs-retry', 'Réessayer');
      retry.type = 'button';
      retry.addEventListener('click', function () { load(true); });
      state.appendChild(retry);
      bodyEl.appendChild(state);
      return;
    }
    if (!data) {
      bodyEl.appendChild(el('div', 'jfs-state', 'Chargement des fiches…'));
      return;
    }

    var subject = currentSubject();
    var chapter = currentChapter();

    if (subject) {
      if (!chapter) {
        var chapters = subject.chapters || [];
        if (!chapters.length) {
          bodyEl.appendChild(el('div', 'jfs-state', 'Aucun chapitre dans cette matière.'));
          return;
        }
        var chapterList = el('div', 'jfs-list');
        chapters.forEach(function (item) {
          var sheets = item.sheets || [];
          var readCount = 0;
          sheets.forEach(function (sheet) { if (readMap[sheet.id]) readCount += 1; });
          var meta = sheets.length + ' fiche' + (sheets.length > 1 ? 's' : '') + (readCount ? ' · ' + readCount + ' révisée' + (readCount > 1 ? 's' : '') : '');
          chapterList.appendChild(makeItem('📝', item.name, meta, function () {
            chapterId = item.id;
            render();
            layer.scrollTop = 0;
          }));
        });
        bodyEl.appendChild(chapterList);
        return;
      }
      var sheets = chapter.sheets || [];
      if (!sheets.length) {
        bodyEl.appendChild(el('div', 'jfs-state', 'Aucune fiche dans ce chapitre.'));
        return;
      }
      var sheetList = el('div', 'jfs-list');
      sheets.forEach(function (sheet) {
        var entry = byId[sheet.id];
        if (entry) sheetList.appendChild(makeSheetRow(entry, false));
      });
      bodyEl.appendChild(sheetList);
      return;
    }

    // Niveau racine
    var subjects = data.subjects || [];
    if (!index.length && !subjects.length) {
      bodyEl.appendChild(el('div', 'jfs-state', 'Aucune fiche disponible pour le moment.'));
      return;
    }
    if (offlineTree) {
      var hint = el('div', 'jfs-state', 'Mode hors-ligne : les fiches téléchargées (📥) restent lisibles sans réseau.');
      hint.style.padding = '10px 10px 12px';
      bodyEl.appendChild(hint);
    }

    var total = index.length;
    var readCount = 0;
    index.forEach(function (entry) { if (readMap[entry.id]) readCount += 1; });
    var progress = el('div', 'jfs-progress');
    var pTop = el('div', 'jfs-progress-top');
    pTop.appendChild(el('strong', '', 'Ma révision'));
    pTop.appendChild(el('span', '', readCount + ' / ' + total + ' fiche' + (total > 1 ? 's' : '') + ' révisée' + (readCount === 1 ? '' : 's')));
    progress.appendChild(pTop);
    var track = el('div', 'jfs-progress-track');
    var fill = el('div', 'jfs-progress-fill');
    fill.style.width = (total ? Math.round(readCount / total * 100) : 0) + '%';
    track.appendChild(fill);
    progress.appendChild(track);
    bodyEl.appendChild(progress);

    if (!query.trim() && topFilter === 'all') {
      var daily = dailyEntry();
      var lastE = lastEntry();
      if (lastE && daily && lastE.id !== daily.id) {
        bodyEl.appendChild(makeHero(lastE, { emoji: '↩️', label: 'Reprendre où j’en étais', action: 'Continuer →' }));
      }
      if (daily) {
        bodyEl.appendChild(makeHero(daily, { emoji: '💡', label: 'Fiche du jour', action: 'Réviser →', daily: true }));
      }
    }

    var chips = el('div', 'jfs-chips');
    var favCount = 0;
    var offCount = 0;
    index.forEach(function (entry) {
      if (favs[entry.id]) favCount += 1;
      if (offlineIds[entry.id]) offCount += 1;
    });
    var chipDefs = [
      { id: 'all', label: 'Tout' },
      { id: 'favs', label: '⭐ Favoris (' + favCount + ')' },
      { id: 'offline', label: '📥 Hors-ligne (' + offCount + ')' },
      { id: 'read', label: '✅ Révisées (' + readCount + ')' }
    ];
    chipDefs.forEach(function (def) {
      var chip = el('button', 'jfs-chip' + (topFilter === def.id ? ' on' : ''), def.label);
      chip.type = 'button';
      chip.addEventListener('click', function () {
        topFilter = def.id;
        renderBody();
      });
      chips.appendChild(chip);
    });
    var random = el('button', 'jfs-chip jfs-chip-random', '🎲 Révise-moi');
    random.type = 'button';
    random.title = 'Ouvrir une fiche au hasard';
    random.addEventListener('click', openRandom);
    chips.appendChild(random);
    bodyEl.appendChild(chips);

    if (query.trim() || topFilter !== 'all') {
      buildSearchList();
      return;
    }

    if (!subjects.length) {
      bodyEl.appendChild(el('div', 'jfs-state', 'Aucune matière pour le moment.'));
      return;
    }
    var list = el('div', 'jfs-list');
    subjects.forEach(function (item) {
      var count = countSheets(item);
      var subjectRead = 0;
      (item.chapters || []).forEach(function (ch) {
        (ch.sheets || []).forEach(function (sheet) { if (readMap[sheet.id]) subjectRead += 1; });
      });
      var meta = (item.chapters || []).length + ' chapitre' + ((item.chapters || []).length > 1 ? 's' : '') + ' · ' + count + ' fiche' + (count > 1 ? 's' : '');
      if (subjectRead) meta += ' · ' + subjectRead + ' révisée' + (subjectRead > 1 ? 's' : '');
      list.appendChild(makeItem('📚', item.name, meta, function () {
        subjectId = item.id;
        chapterId = null;
        render();
        layer.scrollTop = 0;
      }));
    });
    bodyEl.appendChild(list);
  }

  function render() {
    if (!layer) return;
    renderHeader();
    renderBody();
  }

  // API publique (utilisée par l'onglet Aujourd'hui)
  window.JustForSchoolFiches = {
    open: openPanel,
    prefetch: prefetch,
    getDaily: function () { return dailyEntry(); },
    openById: openById,
    getSheet: function (id) { return byId[id] || null; },
    getProgress: function () {
      var readCount = 0;
      index.forEach(function (entry) { if (readMap[entry.id]) readCount += 1; });
      return { read: readCount, total: index.length };
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver);
  } else {
    startObserver();
  }
})();
