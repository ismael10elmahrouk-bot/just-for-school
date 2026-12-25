// Devoirs : coche « fait » mémorisée sur le téléphone (même hors-ligne)
// + filtre « En retard » et badges de retard sur les cartes de devoirs.
(function () {
  'use strict';

  var LS_HW_LOCAL = 'jfs_hw_local_v1';
  var lateOnly = false;
  var scheduled = false;

  var STYLE = [
    '.jfs-late-only .assignment-card:not(.jfs-late){display:none}',
    '.jfs-late-only .date-group-title.jfs-late-hidden{display:none}',
    '.jfs-late-empty{padding:6px 2px 2px;color:var(--text-muted,#98a2b3);font-size:.85rem}',
    '.jfs-late-empty[hidden]{display:none}',
    '.jfs-badge-late{display:inline-block;margin-bottom:6px;font-size:.64rem;font-weight:800;letter-spacing:.03em;padding:2px 8px;border-radius:999px;background:var(--danger-soft,rgba(220,38,38,.16));color:var(--danger,#dc2626)}',
    '.jfs-hw-chip{white-space:nowrap}'
  ].join('');

  function injectStyle() {
    if (document.getElementById('jfs-hw-style')) return;
    var style = document.createElement('style');
    style.id = 'jfs-hw-style';
    style.textContent = STYLE;
    document.head.appendChild(style);
  }

  function readLocal() {
    try {
      var raw = localStorage.getItem(LS_HW_LOCAL);
      var val = raw ? JSON.parse(raw) : {};
      return val && typeof val === 'object' ? val : {};
    } catch (e) { return {}; }
  }

  function writeLocal(value) {
    try { localStorage.setItem(LS_HW_LOCAL, JSON.stringify(value)); } catch (e) {}
  }

  function getApp() { return window.__jfsApp || null; }

  function descText(item) {
    return String((item && item.description) || '').replace(/\s+/g, ' ').trim() || 'Aucune consigne détaillée.';
  }

  function norm(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
  }

  // Reporte les devoirs cochés localement dans les données de l'app (pour que les
  // filtres, le compteur du tiroir et l'aperçu restent cohérents, même hors-ligne).
  function hydrate() {
    var app = getApp();
    if (!app || !app.client || !Array.isArray(app.assignments)) return false;
    var local = readLocal();
    var changed = false;
    app.assignments.forEach(function (item) {
      if (local[item.id] && !item.done) {
        item.done = true;
        changed = true;
      }
    });
    return changed;
  }

  function findAssignmentById(id) {
    var app = getApp();
    if (!app || !Array.isArray(app.assignments)) return null;
    for (var i = 0; i < app.assignments.length; i += 1) {
      if (app.assignments[i].id === id) return app.assignments[i];
    }
    return null;
  }

  function overdueCount() {
    var app = getApp();
    if (!app || !Array.isArray(app.assignments)) return 0;
    var local = readLocal();
    var now = Date.now();
    var n = 0;
    app.assignments.forEach(function (item) {
      var done = !!item.done || !!local[item.id];
      var t = item.deadline instanceof Date ? item.deadline.getTime() : new Date(item.deadline).getTime();
      if (!done && Number.isFinite(t) && t < now) n += 1;
    });
    return n;
  }

  // Associe chaque carte de devoir affichée à son devoir (pour le badge « En retard »).
  function annotateCards() {
    var app = getApp();
    if (!app || !Array.isArray(app.assignments)) return;
    var cards = document.querySelectorAll('.assignment-card');
    if (!cards.length) return;

    var buckets = {};
    app.assignments.forEach(function (item) {
      var key = norm(item.subjectName) + '\n' + norm(descText(item));
      if (!buckets[key]) buckets[key] = [];
      buckets[key].push(item);
    });

    var local = readLocal();
    var now = Date.now();
    for (var i = 0; i < cards.length; i += 1) {
      var card = cards[i];
      var subjectEl = card.querySelector('.assignment-subject');
      var descEl = card.querySelector('.assignment-desc');
      var key = norm(subjectEl ? subjectEl.textContent : '') + '\n' + norm(descEl ? descEl.textContent : '');
      var list = buckets[key];
      var item = list && list.length ? list.shift() : null;
      if (!item) continue;

      card.setAttribute('data-jfs-hw-id', item.id);
      var check = card.querySelector('.assignment-check');
      if (check) check.setAttribute('data-jfs-hw-id', item.id);

      var done = !!item.done || !!local[item.id];
      if (check && check.checked !== done) check.checked = done;
      if (done) card.classList.add('done');
      else card.classList.remove('done');

      var t = item.deadline instanceof Date ? item.deadline.getTime() : new Date(item.deadline).getTime();
      var isLate = !done && Number.isFinite(t) && t < now;
      card.classList.toggle('jfs-late', isLate);
      var body = card.querySelector('.assignment-body');
      var badge = card.querySelector('.jfs-badge-late');
      if (isLate && body) {
        if (!badge) {
          badge = document.createElement('span');
          badge.className = 'jfs-badge-late';
          badge.textContent = '⏰ En retard';
          body.insertBefore(badge, body.firstChild);
        }
      } else if (badge && badge.parentNode) {
        badge.parentNode.removeChild(badge);
      }
    }
  }

  function applyLateFilter() {
    var main = document.querySelector('.main-content');
    if (!main) return;
    main.classList.toggle('jfs-late-only', lateOnly);

    // Masque les titres de date qui ne contiennent que des devoirs non en retard.
    var titles = main.querySelectorAll('.date-group-title');
    for (var i = 0; i < titles.length; i += 1) {
      var title = titles[i];
      var hasLate = false;
      var node = title.nextElementSibling;
      while (node && !(node.classList && node.classList.contains('date-group-title'))) {
        if (node.classList && node.classList.contains('jfs-late')) { hasLate = true; break; }
        node = node.nextElementSibling;
      }
      title.classList.toggle('jfs-late-hidden', !hasLate);
    }

    var empty = document.querySelector('.jfs-late-empty');
    if (empty) empty.hidden = !lateOnly || overdueCount() > 0;
  }

  function ensureLateChip() {
    var row = document.querySelector('.main-content .filter-bar .chip-row');
    if (!row) return;
    var app = getApp();
    if (app && app.activeTab !== 'homework') return;

    var count = overdueCount();
    var chip = row.querySelector('[data-jfs-late-chip]');
    if (!chip) {
      chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'chip jfs-hw-chip';
      chip.setAttribute('data-jfs-late-chip', '1');
      chip.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        lateOnly = !lateOnly;
        chip.classList.toggle('chip-active', lateOnly);
        updateChipLabel(chip);
        applyLateFilter();
      });
      row.appendChild(chip);

      var bar = row.parentNode;
      if (bar && bar.parentNode) {
        var empty = document.createElement('div');
        empty.className = 'jfs-late-empty';
        empty.textContent = 'Aucun devoir en retard 🎉';
        empty.hidden = true;
        bar.parentNode.insertBefore(empty, bar.nextSibling);
      }
    }
    chip.classList.toggle('chip-active', lateOnly);
    updateChipLabel(chip, count);
  }

  function updateChipLabel(chip, count) {
    var n = typeof count === 'number' ? count : overdueCount();
    chip.textContent = '⏰ En retard' + (n > 0 ? ' (' + n + ')' : '');
  }

  function enhance() {
    if (!getApp() || !getApp().client) return;
    annotateCards();
    ensureLateChip();
    applyLateFilter();
  }

  function run() {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(function () {
      scheduled = false;
      try {
        // Si des devoirs cochés localement ne sont pas marqués faits dans l'app,
        // on les hydrate puis on redessine une fois.
        if (hydrate()) {
          var app = getApp();
          if (app && typeof app.render === 'function') app.render();
        }
      } catch (e) {
        if (window.console) console.warn('[homework-plus]', e && e.message ? e.message : e);
      }
      enhance();
    });
  }

  document.addEventListener('change', function (ev) {
    var target = ev.target;
    if (!target || !target.classList || !target.classList.contains('assignment-check')) return;
    var id = target.getAttribute('data-jfs-hw-id');
    if (!id) return;
    var local = readLocal();
    if (target.checked) local[id] = Date.now();
    else delete local[id];
    writeLocal(local);
    var item = findAssignmentById(id);
    if (item) item.done = !!target.checked;
    scheduleEnhance();
  }, false);

  // Quand on appuie sur un autre filtre de l'app, on quitte le filtre « En retard ».
  document.addEventListener('click', function (ev) {
    var target = ev.target;
    if (!target || !target.closest) return;
    var chip = target.closest('.filter-bar .chip');
    if (!chip || chip.hasAttribute('data-jfs-late-chip')) return;
    lateOnly = false;
    scheduleEnhance();
  }, true);

  function scheduleEnhance() {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(function () {
      scheduled = false;
      enhance();
    });
  }

  function start() {
    injectStyle();
    var observer = new MutationObserver(function () { run(); });
    observer.observe(document.body, { childList: true, subtree: true });
    // Au cas où la page change d'onglet sans mutation détectée.
    setInterval(run, 800);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
