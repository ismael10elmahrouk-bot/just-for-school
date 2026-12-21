// Onglet « Fiches de révision » (BETA) — module autonome injecté dans le tiroir.
// Arborescence : matières -> chapitres -> fiches. Les données viennent de /__fiches.
(function () {
  'use strict';

  var data = null;
  var loading = false;
  var loadError = '';
  var subjectId = null;
  var chapterId = null;
  var layer = null;

  var STYLE = [
    '.jfs-layer{position:fixed;inset:0;z-index:10000;overflow-y:auto;-webkit-overflow-scrolling:touch;background:var(--bg,#0f1115);color:var(--text,#f2f4f8);padding:calc(env(safe-area-inset-top,0px) + 14px) 16px calc(env(safe-area-inset-bottom,0px) + 28px)}',
    '.jfs-layer[hidden]{display:none}',
    '.jfs-head{display:flex;align-items:center;gap:10px;margin-bottom:4px}',
    '.jfs-back{width:40px;height:40px;border-radius:12px;border:1px solid var(--border,#262b36);background:var(--surface,#171a21);color:var(--text,#f2f4f8);font-size:1.05rem;display:flex;align-items:center;justify-content:center;flex:0 0 auto;cursor:pointer}',
    '.jfs-title{margin:0;font-size:1.2rem;font-weight:800;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.jfs-beta{flex:0 0 auto;font-size:.66rem;font-weight:800;letter-spacing:.08em;background:#f59e0b;color:#1a1205;border-radius:999px;padding:4px 9px}',
    '.jfs-sub{margin:0 0 16px 50px;color:var(--text-muted,#98a2b3);font-size:.8rem;min-height:1em}',
    '.jfs-chips{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 14px}',
    '.jfs-chip{border:1px solid var(--border,#262b36);background:var(--surface,#171a21);color:var(--text-muted,#98a2b3);border-radius:999px;padding:6px 11px;font-size:.78rem;font-weight:600;cursor:pointer}',
    '.jfs-chip.on{background:var(--primary-soft,rgba(0,174,66,.15));border-color:var(--primary,#00ae42);color:var(--primary,#00ae42)}',
    '.jfs-list{display:flex;flex-direction:column;gap:9px}',
    '.jfs-item{display:flex;align-items:center;gap:12px;width:100%;text-align:left;background:var(--surface,#171a21);border:1px solid var(--border,#262b36);border-radius:14px;padding:14px;color:var(--text,#f2f4f8);font:inherit;cursor:pointer}',
    '.jfs-item:active{transform:scale(.99)}',
    '.jfs-emoji{font-size:1.25rem;flex:0 0 auto}',
    '.jfs-item-main{flex:1;min-width:0}',
    '.jfs-item-title{font-weight:700;font-size:.95rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.jfs-item-meta{color:var(--text-muted,#98a2b3);font-size:.76rem;margin-top:2px}',
    '.jfs-arrow{color:var(--text-muted,#98a2b3);font-size:1.1rem;flex:0 0 auto}',
    '.jfs-state{padding:28px 10px;text-align:center;color:var(--text-muted,#98a2b3);font-size:.9rem}',
    '.jfs-retry{margin-top:12px;padding:10px 16px;border-radius:10px;border:0;background:var(--primary,#00ae42);color:#fff;font-weight:700;cursor:pointer}',
    '.jfs-drawer-beta{margin-left:auto;font-size:.62rem;font-weight:800;letter-spacing:.06em;background:#f59e0b;color:#1a1205;border-radius:999px;padding:2px 7px}'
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

  function formatSize(bytes) {
    var n = Number(bytes) || 0;
    if (n < 1024) return n + ' o';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' Ko';
    return (n / (1024 * 1024)).toFixed(1).replace('.', ',') + ' Mo';
  }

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
  }

  function ensureLayer() {
    if (layer) return;
    layer = el('div', 'jfs-layer');
    layer.hidden = true;
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-label', 'Fiches de révision');
    document.body.appendChild(layer);
  }

  function openPanel() {
    ensureLayer();
    subjectId = null;
    chapterId = null;
    layer.hidden = false;
    document.body.style.overflow = 'hidden';
    layer.scrollTop = 0;
    render();
    if (!data && !loading) load();
    else if (!loading) load();
  }

  function closePanel() {
    if (layer) layer.hidden = true;
    document.body.style.overflow = '';
  }

  function load() {
    loading = true;
    loadError = '';
    render();
    fetch('/__fiches', { cache: 'no-store', credentials: 'same-origin' })
      .then(function (response) {
        if (!response.ok) throw new Error('HTTP ' + response.status);
        return response.json();
      })
      .then(function (payload) {
        data = payload && Array.isArray(payload.subjects) ? payload : { subjects: [] };
      })
      .catch(function (err) {
        loadError = 'Impossible de charger les fiches.';
        if (window.console) console.warn('[fiches]', err && err.message ? err.message : err);
      })
      .then(function () {
        loading = false;
        render();
      });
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
    if (!subject || !chapterId) return null;
    for (var i = 0; i < subject.chapters.length; i += 1) {
      if (subject.chapters[i].id === chapterId) return subject.chapters[i];
    }
    return null;
  }

  function goBack() {
    if (chapterId) { chapterId = null; render(); layer.scrollTop = 0; return; }
    if (subjectId) { subjectId = null; render(); layer.scrollTop = 0; return; }
    closePanel();
  }

  function countSheets(subject) {
    var total = 0;
    (subject.chapters || []).forEach(function (chapter) { total += (chapter.sheets || []).length; });
    return total;
  }

  function makeItem(emoji, title, meta, onOpen, badge) {
    var button = el('button', 'jfs-item');
    button.type = 'button';
    button.appendChild(el('span', 'jfs-emoji', emoji));
    var main = el('span', 'jfs-item-main');
    main.appendChild(el('span', 'jfs-item-title', title));
    if (meta) main.appendChild(el('span', 'jfs-item-meta', meta));
    button.appendChild(main);
    if (badge) button.appendChild(el('span', 'jfs-item-meta', badge));
    button.appendChild(el('span', 'jfs-arrow', '›'));
    button.addEventListener('click', onOpen);
    return button;
  }

  function render() {
    if (!layer) return;
    while (layer.firstChild) layer.removeChild(layer.firstChild);

    var subject = currentSubject();
    var chapter = currentChapter();

    var title = 'Fiches de révision';
    var subtitle = 'Choisis une matière';
    var emoji = '📄';
    if (chapter) { title = chapter.name; subtitle = 'Choisis une fiche'; emoji = '📝'; }
    else if (subject) { title = subject.name; subtitle = 'Choisis un chapitre'; emoji = '📚'; }

    var head = el('div', 'jfs-head');
    var back = el('button', 'jfs-back', (subject || chapter) ? '←' : '✕');
    back.type = 'button';
    back.setAttribute('aria-label', (subject || chapter) ? 'Retour' : 'Fermer');
    back.addEventListener('click', goBack);
    head.appendChild(back);
    head.appendChild(el('h2', 'jfs-title', title));
    head.appendChild(el('span', 'jfs-beta', 'BETA'));
    layer.appendChild(head);
    layer.appendChild(el('p', 'jfs-sub', subtitle));

    if (subject) {
      var chips = el('div', 'jfs-chips');
      var subjectChip = el('button', 'jfs-chip' + (chapter ? '' : ' on'), subject.name);
      subjectChip.type = 'button';
      subjectChip.addEventListener('click', function () { chapterId = null; render(); layer.scrollTop = 0; });
      chips.appendChild(subjectChip);
      if (chapter) {
        var chapterChip = el('button', 'jfs-chip on', chapter.name);
        chapterChip.type = 'button';
        chips.appendChild(chapterChip);
      }
      layer.appendChild(chips);
    }

    if (loading) {
      layer.appendChild(el('div', 'jfs-state', 'Chargement des fiches…'));
      return;
    }

    if (loadError) {
      var state = el('div', 'jfs-state');
      state.appendChild(el('div', '', loadError));
      var retry = el('button', 'jfs-retry', 'Réessayer');
      retry.type = 'button';
      retry.addEventListener('click', load);
      state.appendChild(retry);
      layer.appendChild(state);
      return;
    }

    var list = el('div', 'jfs-list');

    if (!subject) {
      var subjects = (data && data.subjects) || [];
      if (!subjects.length) {
        layer.appendChild(el('div', 'jfs-state', 'Aucune fiche disponible pour le moment.'));
        return;
      }
      subjects.forEach(function (item) {
        var count = countSheets(item);
        var meta = (item.chapters || []).length + ' chapitre' + ((item.chapters || []).length > 1 ? 's' : '') + ' · ' + count + ' fiche' + (count > 1 ? 's' : '');
        list.appendChild(makeItem('📚', item.name, meta, function () {
          subjectId = item.id;
          chapterId = null;
          render();
          layer.scrollTop = 0;
        }));
      });
      layer.appendChild(list);
      return;
    }

    if (!chapter) {
      var chapters = subject.chapters || [];
      if (!chapters.length) {
        layer.appendChild(el('div', 'jfs-state', 'Aucun chapitre dans cette matière.'));
        return;
      }
      chapters.forEach(function (item) {
        var sheetCount = (item.sheets || []).length;
        var meta = sheetCount + ' fiche' + (sheetCount > 1 ? 's' : '');
        list.appendChild(makeItem('📝', item.name, meta, function () {
          chapterId = item.id;
          render();
          layer.scrollTop = 0;
        }));
      });
      layer.appendChild(list);
      return;
    }

    var sheets = chapter.sheets || [];
    if (!sheets.length) {
      layer.appendChild(el('div', 'jfs-state', 'Aucune fiche dans ce chapitre.'));
      return;
    }
    sheets.forEach(function (sheet) {
      var meta = String(sheet.filename || '') + ' · ' + formatSize(sheet.size);
      list.appendChild(makeItem('📄', sheet.title, meta, function () {
        window.open('/__fiches/file/' + encodeURIComponent(sheet.id), '_blank', 'noopener');
      }));
    });
    layer.appendChild(list);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', startObserver);
  } else {
    startObserver();
  }
})();
