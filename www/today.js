// Page « Aujourd'hui » : mini tableau de bord à l'ouverture de l'app.
// Affiche le compte à rebours du Brevet, les cours de demain, les devoirs à rendre
// dans les 3 jours, la dernière note et la fiche du jour. Aucun serveur requis.
(function () {
  'use strict';

  var LS_HW_LOCAL = 'jfs_hw_local_v1';
  var LS_BREVET = 'jfs_brevet_date_v1';

  var overlay = null;
  var bodyEl = null;
  var isOpen = false;
  var autoShown = false;
  var lastClient = null;
  var tomorrowCache = { key: '', at: 0, status: 'idle', lessons: [], error: '' };
  var refreshTimer = null;

  var STYLE = [
    '.jft-layer{position:fixed;inset:0;z-index:10400;overflow-y:auto;-webkit-overflow-scrolling:touch;background:var(--bg,#0f1115);color:var(--text,#f2f4f8);padding:calc(env(safe-area-inset-top,0px) + 16px) 16px calc(env(safe-area-inset-bottom,0px) + 28px)}',
    '.jft-layer[hidden]{display:none}',
    '.jft-head{display:flex;align-items:flex-start;gap:10px;margin-bottom:14px}',
    '.jft-head-main{flex:1;min-width:0}',
    '.jft-hello{margin:0;font-size:1.35rem;font-weight:800;letter-spacing:-.02em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.jft-date{margin-top:2px;color:var(--text-muted,#98a2b3);font-size:.82rem;text-transform:capitalize}',
    '.jft-close{width:40px;height:40px;border-radius:12px;border:1px solid var(--border,#262b36);background:var(--surface,#171a21);color:var(--text,#f2f4f8);font-size:1.05rem;display:flex;align-items:center;justify-content:center;flex:0 0 auto;cursor:pointer}',
    '.jft-grid2{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px}',
    '.jft-stat{background:var(--surface,#171a21);border:1px solid var(--border,#262b36);border-radius:16px;padding:13px 14px;min-width:0}',
    '.jft-stat-label{font-size:.68rem;font-weight:800;letter-spacing:.07em;text-transform:uppercase;color:var(--text-muted,#98a2b3)}',
    '.jft-stat-value{font-size:1.5rem;font-weight:800;line-height:1.2;margin-top:4px;letter-spacing:-.02em}',
    '.jft-stat-value small{font-size:.8rem;font-weight:700;color:var(--text-muted,#98a2b3);letter-spacing:0}',
    '.jft-stat-sub{font-size:.74rem;color:var(--text-muted,#98a2b3);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.jft-stat-brevet{background:linear-gradient(135deg,var(--surface,#171a21),rgba(245,158,11,.13));border-color:rgba(245,158,11,.45)}',
    '.jft-card{background:var(--surface,#171a21);border:1px solid var(--border,#262b36);border-radius:16px;padding:14px;margin-bottom:10px}',
    '.jft-card-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px}',
    '.jft-card-title{margin:0;font-size:.95rem;font-weight:800}',
    '.jft-link{border:0;background:transparent;color:var(--primary,#00ae42);font-weight:700;font-size:.78rem;cursor:pointer;padding:4px 2px;font-family:inherit}',
    '.jft-daily{display:flex;align-items:center;gap:12px;width:100%;text-align:left;background:linear-gradient(135deg,var(--surface,#171a21),rgba(245,158,11,.12));border:1px solid rgba(245,158,11,.5);border-radius:16px;padding:13px 14px;margin-bottom:10px;color:var(--text,#f2f4f8);font:inherit;cursor:pointer}',
    '.jft-daily-emoji{font-size:1.4rem;flex:0 0 auto}',
    '.jft-daily-main{flex:1;min-width:0}',
    '.jft-daily-label{font-size:.66rem;font-weight:800;letter-spacing:.07em;text-transform:uppercase;color:#d97706}',
    '.jft-daily-title{font-weight:800;font-size:.94rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px}',
    '.jft-daily-meta{font-size:.74rem;color:var(--text-muted,#98a2b3);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:1px}',
    '.jft-daily-go{font-size:.78rem;font-weight:800;color:var(--primary,#00ae42);flex:0 0 auto}',
    '.jft-row{display:flex;align-items:flex-start;gap:10px;padding:9px 0;border-top:1px solid var(--border,#262b36)}',
    '.jft-row:first-child{border-top:0;padding-top:0}',
    '.jft-row:last-child{padding-bottom:0}',
    '.jft-row-time{flex:0 0 52px;font-weight:800;font-size:.8rem;padding-top:1px}',
    '.jft-row-main{flex:1;min-width:0}',
    '.jft-row-title{font-weight:700;font-size:.88rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.jft-row-sub{font-size:.75rem;color:var(--text-muted,#98a2b3);margin-top:1px;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}',
    '.jft-badge{flex:0 0 auto;font-size:.62rem;font-weight:800;border-radius:999px;padding:3px 7px;background:var(--surface-alt,#1e293b);color:var(--text-muted,#98a2b3)}',
    '.jft-badge-cancel{background:rgba(220,38,38,.16);color:#ef4444}',
    '.jft-badge-test{background:rgba(245,158,11,.16);color:#d97706}',
    '.jft-badge-late{background:rgba(220,38,38,.16);color:#ef4444}',
    '.jft-badge-today{background:rgba(0,174,66,.16);color:var(--primary,#00ae42)}',
    '.jft-dot{width:8px;height:8px;border-radius:50%;flex:0 0 auto;margin-top:5px}',
    '.jft-hw{display:flex;align-items:flex-start;gap:10px;padding:9px 0;border-top:1px solid var(--border,#262b36)}',
    '.jft-hw:first-child{border-top:0;padding-top:0}',
    '.jft-hw:last-child{padding-bottom:0}',
    '.jft-hw input{width:19px;height:19px;margin:2px 0 0;accent-color:var(--primary,#00ae42);flex:0 0 auto}',
    '.jft-hw-main{flex:1;min-width:0}',
    '.jft-hw-top{display:flex;align-items:center;gap:6px;flex-wrap:wrap}',
    '.jft-hw-subject{font-weight:700;font-size:.86rem}',
    '.jft-hw-desc{font-size:.76rem;color:var(--text-muted,#98a2b3);margin-top:2px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
    '.jft-empty{color:var(--text-muted,#98a2b3);font-size:.84rem;padding:4px 0 2px}',
    '.jft-note{display:flex;align-items:center;gap:12px}',
    '.jft-note-value{font-size:1.45rem;font-weight:800;letter-spacing:-.02em;flex:0 0 auto}',
    '.jft-note-value small{font-size:.78rem;color:var(--text-muted,#98a2b3);font-weight:700}',
    '.jft-note-main{flex:1;min-width:0}',
    '.jft-note-subject{font-weight:700;font-size:.88rem;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
    '.jft-note-meta{font-size:.74rem;color:var(--text-muted,#98a2b3);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:1px}',
    '.jft-quick{display:flex;gap:8px;flex-wrap:wrap;margin-top:4px}',
    '.jft-quick button{flex:1;min-width:90px;border:1px solid var(--border,#262b36);background:var(--surface,#171a21);color:var(--text,#f2f4f8);border-radius:12px;padding:10px 8px;font-size:.8rem;font-weight:700;cursor:pointer;font-family:inherit}',
    '.jft-toast{position:fixed;left:50%;bottom:calc(env(safe-area-inset-bottom,0px) + 18px);transform:translateX(-50%);z-index:10450;background:var(--text,#f2f4f8);color:var(--bg,#0f1115);padding:9px 14px;border-radius:999px;font-size:.8rem;font-weight:700;max-width:88vw;text-align:center;box-shadow:0 6px 22px rgba(0,0,0,.3)}'
  ].join('');

  function injectStyle() {
    if (document.getElementById('jft-style')) return;
    var style = document.createElement('style');
    style.id = 'jft-style';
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

  function app() {
    return window.__jfsApp || null;
  }

  function localDone() {
    return readJson(LS_HW_LOCAL, {});
  }

  function isDone(assignment) {
    if (!assignment) return false;
    if (assignment.done) return true;
    var local = localDone();
    return !!local[assignment.id];
  }

  function setDone(assignment, done) {
    var local = localDone();
    if (done) local[assignment.id] = Date.now();
    else delete local[assignment.id];
    writeJson(LS_HW_LOCAL, local);
    assignment.done = !!done;
    var a = app();
    if (a && a.client && typeof a.client.setAssignmentDone === 'function') {
      a.client.setAssignmentDone(assignment.id, !!done).catch(function () {
        showToast(done ? 'Fait — enregistré sur le téléphone (synchro Pronote impossible).' : 'À refaire — enregistré sur le téléphone.');
      });
    }
    if (a && typeof a.render === 'function') { try { a.render(); } catch (e) {} }
  }

  function showToast(msg) {
    var old = document.getElementById('jft-toast');
    if (old) old.remove();
    if (!msg) return;
    var node = el('div', 'jft-toast', msg);
    node.id = 'jft-toast';
    document.body.appendChild(node);
    setTimeout(function () { if (node.parentNode) node.parentNode.removeChild(node); }, 3000);
  }

  // ---------- Dates ----------
  var DAYS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
  var MONTHS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];

  function startOfDay(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function hhmm(d) {
    return String(d.getHours()).padStart(2, '0') + 'h' + String(d.getMinutes()).padStart(2, '0');
  }
  function longDate(d) {
    return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
  }
  function shortDay(d) {
    var today = startOfDay(new Date());
    var diff = Math.round((startOfDay(d).getTime() - today.getTime()) / 86400000);
    if (diff === 0) return 'Aujourd’hui';
    if (diff === 1) return 'Demain';
    return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()];
  }

  function lastThursdayOfJune(year) {
    var d = new Date(year, 5, 30);
    while (d.getDay() !== 4) d.setDate(d.getDate() - 1);
    return d;
  }

  function brevetTarget() {
    try {
      var saved = localStorage.getItem(LS_BREVET);
      if (saved && /^\d{4}-\d{2}-\d{2}$/.test(saved)) {
        var parts = saved.split('-');
        var custom = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
        if (!isNaN(custom.getTime())) return custom;
      }
    } catch (e) {}
    var now = new Date();
    var target = lastThursdayOfJune(now.getFullYear());
    // Si la session est terminée (après le vendredi soir), on vise l'année suivante.
    if (now.getTime() > target.getTime() + 2 * 86400000) target = lastThursdayOfJune(now.getFullYear() + 1);
    return target;
  }

  function brevetInfo() {
    var now = new Date();
    var target = brevetTarget();
    var days = Math.ceil((startOfDay(target).getTime() - startOfDay(now).getTime()) / 86400000);
    return { target: target, days: days };
  }

  // ---------- Données notes ----------
  function numericGrade(g) {
    if (!g || g.value === null || g.value === undefined) return null;
    var v = Number(g.value);
    if (!Number.isFinite(v)) return null;
    var outOf = Number(g.outOf) > 0 ? Number(g.outOf) : 20;
    return v / outOf * 20;
  }

  function weightedAverage(grades) {
    var sum = 0;
    var weights = 0;
    (grades || []).forEach(function (g) {
      if (g.isBonus) return;
      var n = numericGrade(g);
      if (n === null) return;
      var c = Number(g.coefficient);
      if (!Number.isFinite(c) || c <= 0) c = 1;
      sum += n * c;
      weights += c;
    });
    return weights > 0 ? sum / weights : null;
  }

  // Moyenne "Pronote" de la période : moyennes officielles par matière
  // pondérées par les coefficients de matière (1 par défaut).
  function subjectOverall(data, coeffs) {
    var sum = 0;
    var weights = 0;
    ((data && data.subjects) || []).forEach(function (subj) {
      var v = subj && subj.officialAverage;
      if (v === null || v === undefined || !Number.isFinite(Number(v))) return;
      var c = Number(coeffs && (coeffs[subj.subjectId] !== undefined ? coeffs[subj.subjectId] : coeffs[subj.subjectName]));
      if (!Number.isFinite(c) || c <= 0) c = 1;
      sum += Number(v) * c;
      weights += c;
    });
    return weights > 0 ? sum / weights : null;
  }

  function fmt(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    return Number(value).toFixed(2).replace('.', ',');
  }

  function fmtNote(g) {
    if (!g || g.value === null || g.value === undefined) return '—';
    var outOf = Number(g.outOf) > 0 ? Number(g.outOf) : 20;
    var raw = Number(g.value);
    var txt = (Number.isInteger(raw) ? String(raw) : String(Math.round(raw * 100) / 100)).replace('.', ',') + '/' + outOf;
    if (outOf !== 20) txt += ' (' + fmt(numericGrade(g)) + '/20)';
    return txt;
  }

  function latestGrade() {
    var a = app();
    var data = a && a.activePeriodData;
    if (!data || !Array.isArray(data.grades)) return null;
    var best = null;
    data.grades.forEach(function (g) {
      if (numericGrade(g) === null) return;
      var t = g.date instanceof Date ? g.date.getTime() : new Date(g.date).getTime();
      if (!Number.isFinite(t)) return;
      if (!best || t > best.t) best = { g: g, t: t };
    });
    return best ? best.g : null;
  }

  // ---------- Cours de demain ----------
  function tomorrowKey() {
    var d = addDays(new Date(), 1);
    return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate();
  }

  function loadTomorrow() {
    var a = app();
    if (!a || !a.client || typeof a.client.getTimetable !== 'function') return;
    var key = tomorrowKey();
    if (tomorrowCache.key === key && (tomorrowCache.status === 'loading' || (tomorrowCache.status === 'ok' && Date.now() - tomorrowCache.at < 60000))) return;
    tomorrowCache = { key: key, at: Date.now(), status: 'loading', lessons: [], error: '' };
    var d = addDays(new Date(), 1);
    var start = startOfDay(d);
    var end = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
    Promise.resolve()
      .then(function () { return a.client.getTimetable(start, end); })
      .then(function (lessons) {
        if (tomorrowCache.key !== key) return;
        var list = Array.isArray(lessons) ? lessons.slice() : [];
        list.sort(function (x, y) {
          return new Date(x.startDate).getTime() - new Date(y.startDate).getTime();
        });
        tomorrowCache.status = 'ok';
        tomorrowCache.lessons = list;
        tomorrowCache.at = Date.now();
        if (isOpen) renderBody();
      })
      .catch(function () {
        if (tomorrowCache.key !== key) return;
        tomorrowCache.status = 'error';
        if (isOpen) renderBody();
      });
  }

  // ---------- Rendu ----------
  function renderBody() {
    if (!bodyEl) return;
    while (bodyEl.firstChild) bodyEl.removeChild(bodyEl.firstChild);
    var a = app();
    if (!a || !a.client) {
      bodyEl.appendChild(el('div', 'jft-empty', 'Connecte-toi pour voir ton tableau de bord.'));
      return;
    }

    var profile = {};
    try { profile = a.client.getProfile() || {}; } catch (e) {}
    var firstName = String(profile.name || '').trim().split(/\s+/)[0] || '';

    // En-tête
    var head = el('div', 'jft-head');
    var headMain = el('div', 'jft-head-main');
    headMain.appendChild(el('h1', 'jft-hello', 'Bonjour' + (firstName ? ' ' + firstName : '') + ' 👋'));
    headMain.appendChild(el('div', 'jft-date', longDate(new Date())));
    head.appendChild(headMain);
    var close = el('button', 'jft-close', '✕');
    close.type = 'button';
    close.setAttribute('aria-label', 'Fermer Aujourd’hui');
    close.addEventListener('click', closeOverlay);
    head.appendChild(close);
    bodyEl.appendChild(head);

    // Brevet + moyenne
    var brevet = brevetInfo();
    var period = a.activePeriodData && a.activePeriodData.period ? a.activePeriodData.period : null;
    var grades = a.activePeriodData && Array.isArray(a.activePeriodData.grades) ? a.activePeriodData.grades : [];
    var avg = subjectOverall(a.activePeriodData, a.subjectCoeffs);
    if (avg === null) avg = weightedAverage(grades);
    var grid = el('div', 'jft-grid2');
    var brevetCard = el('div', 'jft-stat jft-stat-brevet');
    brevetCard.appendChild(el('div', 'jft-stat-label', '🎓 Brevet'));
    var brevetValue = el('div', 'jft-stat-value');
    if (brevet.days > 1) {
      brevetValue.appendChild(document.createTextNode('J-' + brevet.days));
    } else if (brevet.days === 1) {
      brevetValue.appendChild(document.createTextNode('J-1'));
    } else if (brevet.days === 0) {
      brevetValue.appendChild(document.createTextNode('Jour J'));
    } else {
      brevetValue.appendChild(document.createTextNode('Terminé'));
    }
    brevetCard.appendChild(brevetValue);
    brevetCard.appendChild(el('div', 'jft-stat-sub', 'Épreuves : ' + brevet.target.getDate() + ' ' + MONTHS[brevet.target.getMonth()] + ' ' + brevet.target.getFullYear()));
    grid.appendChild(brevetCard);

    var avgCard = el('div', 'jft-stat');
    avgCard.appendChild(el('div', 'jft-stat-label', '📊 Moyenne' + (period && period.name ? ' · ' + period.name : '')));
    var avgValue = el('div', 'jft-stat-value');
    avgValue.appendChild(document.createTextNode(avg === null ? '—' : fmt(avg)));
    if (avg !== null) {
      var small = el('small', '', ' /20');
      avgValue.appendChild(small);
    }
    avgCard.appendChild(avgValue);
    avgCard.appendChild(el('div', 'jft-stat-sub', grades.length + ' note' + (grades.length > 1 ? 's' : '') + ' sur la période'));
    grid.appendChild(avgCard);
    bodyEl.appendChild(grid);

    // Fiche du jour
    var ficheApi = window.JustForSchoolFiches;
    if (ficheApi) {
      var daily = null;
      try { daily = ficheApi.getDaily(); } catch (e) {}
      if (daily) {
        var dailyBtn = el('button', 'jft-daily');
        dailyBtn.type = 'button';
        dailyBtn.appendChild(el('span', 'jft-daily-emoji', '💡'));
        var dailyMain = el('span', 'jft-daily-main');
        dailyMain.appendChild(el('span', 'jft-daily-label', 'Fiche du jour'));
        dailyMain.appendChild(el('span', 'jft-daily-title', daily.title));
        dailyMain.appendChild(el('span', 'jft-daily-meta', daily.subjectName + ' · ' + daily.chapterName));
        dailyBtn.appendChild(dailyMain);
        dailyBtn.appendChild(el('span', 'jft-daily-go', 'Réviser →'));
        dailyBtn.addEventListener('click', function () {
          closeOverlay();
          if (ficheApi && typeof ficheApi.openById === 'function') ficheApi.openById(daily.id);
        });
        bodyEl.appendChild(dailyBtn);
      }
    }

    // Cours de demain
    var lessonsCard = el('section', 'jft-card');
    var lessonsHead = el('div', 'jft-card-head');
    lessonsHead.appendChild(el('h2', 'jft-card-title', '📚 Cours de demain'));
    var ttLink = el('button', 'jft-link', 'Emploi du temps →');
    ttLink.type = 'button';
    ttLink.addEventListener('click', function () { goTab('timetable'); });
    lessonsHead.appendChild(ttLink);
    lessonsCard.appendChild(lessonsHead);
    if (tomorrowCache.status === 'loading' || tomorrowCache.status === 'idle') {
      lessonsCard.appendChild(el('div', 'jft-empty', 'Chargement des cours…'));
    } else if (tomorrowCache.status === 'error') {
      lessonsCard.appendChild(el('div', 'jft-empty', 'Cours de demain indisponibles pour le moment.'));
    } else if (!tomorrowCache.lessons.length) {
      lessonsCard.appendChild(el('div', 'jft-empty', 'Pas de cours demain 🎉'));
    } else {
      tomorrowCache.lessons.slice(0, 9).forEach(function (lesson) {
        var row = el('div', 'jft-row');
        var sd = new Date(lesson.startDate);
        var ed = new Date(lesson.endDate);
        row.appendChild(el('div', 'jft-row-time', hhmm(sd)));
        var dot = el('div', 'jft-dot');
        dot.style.backgroundColor = lesson.canceled ? '#ef4444' : (lesson.backgroundColor || lesson.subjectColor || '#00ae42');
        row.appendChild(dot);
        var main = el('div', 'jft-row-main');
        var title = lesson.subjectName || 'Cours';
        main.appendChild(el('div', 'jft-row-title', title));
        var meta = [hhmm(sd) + '–' + hhmm(ed)];
        var rooms = lesson.classrooms || [];
        if (rooms.length) meta.push(rooms.join(', '));
        if (lesson.teachers && lesson.teachers.length) meta.push(lesson.teachers.join(', '));
        main.appendChild(el('div', 'jft-row-sub', meta.join(' · ')));
        row.appendChild(main);
        if (lesson.canceled) row.appendChild(el('span', 'jft-badge jft-badge-cancel', 'Annulé'));
        else if (lesson.test) row.appendChild(el('span', 'jft-badge jft-badge-test', 'DS'));
        lessonsCard.appendChild(row);
      });
    }
    bodyEl.appendChild(lessonsCard);

    // Devoirs à rendre dans les 3 jours
    var hwCard = el('section', 'jft-card');
    var hwHead = el('div', 'jft-card-head');
    hwHead.appendChild(el('h2', 'jft-card-title', '📝 Devoirs à rendre'));
    var hwLink = el('button', 'jft-link', 'Tout voir →');
    hwLink.type = 'button';
    hwLink.addEventListener('click', function () { goTab('homework'); });
    hwHead.appendChild(hwLink);
    hwCard.appendChild(hwHead);
    var now = new Date();
    var limit = new Date(now.getTime() + 3 * 86400000);
    var upcoming = (a.assignments || []).filter(function (item) {
      if (isDone(item)) return false;
      var d = item.deadline instanceof Date ? item.deadline : new Date(item.deadline);
      return !isNaN(d.getTime()) && d.getTime() <= limit.getTime();
    }).sort(function (x, y) {
      return new Date(x.deadline).getTime() - new Date(y.deadline).getTime();
    });
    if (!upcoming.length) {
      hwCard.appendChild(el('div', 'jft-empty', 'Rien à rendre dans les 3 prochains jours 🎉'));
    } else {
      upcoming.slice(0, 6).forEach(function (item) {
        var row = el('div', 'jft-hw');
        var cb = el('input');
        cb.type = 'checkbox';
        cb.checked = false;
        cb.setAttribute('aria-label', 'Marquer ' + (item.subjectName || 'ce devoir') + ' comme fait');
        cb.addEventListener('change', function () {
          if (cb.checked) {
            setDone(item, true);
            renderBody();
          }
        });
        row.appendChild(cb);
        var dot = el('div', 'jft-dot');
        dot.style.backgroundColor = item.subjectColor || '#00ae42';
        row.appendChild(dot);
        var main = el('div', 'jft-hw-main');
        var top = el('div', 'jft-hw-top');
        top.appendChild(el('span', 'jft-hw-subject', item.subjectName || 'Devoir'));
        var d = new Date(item.deadline);
        var dayDiff = Math.round((startOfDay(d).getTime() - startOfDay(now).getTime()) / 86400000);
        var badgeText = shortDay(d) + ' · ' + hhmm(d);
        var badgeClass = 'jft-badge';
        if (d.getTime() < now.getTime()) badgeClass += ' jft-badge-late';
        else if (dayDiff === 0) badgeClass += ' jft-badge-today';
        top.appendChild(el('span', badgeClass, badgeText));
        main.appendChild(top);
        var desc = String(item.description || '').replace(/\s+/g, ' ').trim();
        if (desc) main.appendChild(el('div', 'jft-hw-desc', desc));
        row.appendChild(main);
        hwCard.appendChild(row);
      });
    }
    bodyEl.appendChild(hwCard);

    // Dernière note
    var noteCard = el('section', 'jft-card');
    var noteHead = el('div', 'jft-card-head');
    noteHead.appendChild(el('h2', 'jft-card-title', '🎯 Dernière note'));
    var noteLink = el('button', 'jft-link', 'Toutes les notes →');
    noteLink.type = 'button';
    noteLink.addEventListener('click', function () { goTab('grades'); });
    noteHead.appendChild(noteLink);
    noteCard.appendChild(noteHead);
    var latest = latestGrade();
    if (!latest) {
      noteCard.appendChild(el('div', 'jft-empty', 'Aucune note chiffrée pour le moment.'));
    } else {
      var noteRow = el('div', 'jft-note');
      var val = el('div', 'jft-note-value');
      val.appendChild(document.createTextNode(fmtNote(latest)));
      noteRow.appendChild(val);
      var noteMain = el('div', 'jft-note-main');
      noteMain.appendChild(el('div', 'jft-note-subject', latest.subjectName || 'Matière'));
      var metaParts = [];
      if (latest.coefficient) metaParts.push('coeff. ' + latest.coefficient);
      var nd = latest.date instanceof Date ? latest.date : new Date(latest.date);
      if (!isNaN(nd.getTime())) metaParts.push(nd.getDate() + ' ' + MONTHS[nd.getMonth()]);
      if (latest.comment) metaParts.push(String(latest.comment).slice(0, 70));
      noteMain.appendChild(el('div', 'jft-note-meta', metaParts.join(' · ')));
      noteRow.appendChild(noteMain);
      noteCard.appendChild(noteRow);
    }
    bodyEl.appendChild(noteCard);

    // Accès rapides
    var quick = el('div', 'jft-quick');
    [['grades', '⭐ Notes'], ['homework', '📝 Devoirs'], ['timetable', '📅 Emploi du temps'], ['simulator', '🧮 Simulateur']].forEach(function (pair) {
      var b = el('button', '', pair[1]);
      b.type = 'button';
      b.addEventListener('click', function () { goTab(pair[0]); });
      quick.appendChild(b);
    });
    bodyEl.appendChild(quick);
  }

  function goTab(tab) {
    closeOverlay();
    var a = app();
    if (!a) return;
    a.activeTab = tab;
    if (tab === 'simulator') a.selectedSubjectId = '';
    if (typeof a.render === 'function') a.render();
  }

  // ---------- Ouverture / fermeture ----------
  function ensureOverlay() {
    if (overlay) return;
    overlay = el('div', 'jft-layer');
    overlay.hidden = true;
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-label', 'Aujourd’hui');
    bodyEl = el('div');
    overlay.appendChild(bodyEl);
    document.body.appendChild(overlay);
  }

  function openOverlay() {
    ensureOverlay();
    isOpen = true;
    overlay.hidden = false;
    document.body.style.overflow = 'hidden';
    overlay.scrollTop = 0;
    loadTomorrow();
    if (window.JustForSchoolFiches) {
      try { window.JustForSchoolFiches.prefetch(); } catch (e) {}
    }
    renderBody();
  }

  function closeOverlay() {
    if (!overlay) return;
    isOpen = false;
    overlay.hidden = true;
    document.body.style.overflow = '';
    var ficheLayer = document.querySelector('.jfs-layer:not([hidden]), .jfs-layer');
    // Si l'onglet Fiches est ouvert par-dessus, on laisse le verrou de scroll.
    var anyOpen = false;
    var layers = document.querySelectorAll('.jfs-layer');
    for (var i = 0; i < layers.length; i += 1) {
      if (!layers[i].hidden) anyOpen = true;
    }
    if (anyOpen) document.body.style.overflow = 'hidden';
  }

  // ---------- Tiroir ----------
  function countDueSoon() {
    var a = app();
    if (!a || !Array.isArray(a.assignments)) return 0;
    var now = new Date();
    var limit = new Date(now.getTime() + 3 * 86400000);
    var n = 0;
    a.assignments.forEach(function (item) {
      if (isDone(item)) return;
      var d = item.deadline instanceof Date ? item.deadline : new Date(item.deadline);
      if (!isNaN(d.getTime()) && d.getTime() <= limit.getTime()) n += 1;
    });
    return n;
  }

  function ensureDrawerItem() {
    var footer = document.querySelector('.drawer-footer');
    if (!footer || !footer.parentNode) return;
    if (document.querySelector('[data-jft-drawer]')) return;
    var button = el('button', 'drawer-item');
    button.type = 'button';
    button.setAttribute('data-jft-drawer', '1');
    button.appendChild(el('span', 'nav-icon', '☀️'));
    button.appendChild(el('span', 'drawer-label', 'Aujourd’hui'));
    var due = countDueSoon();
    if (due > 0) button.appendChild(el('span', 'nav-badge', due > 99 ? '99+' : String(due)));
    button.addEventListener('click', function () {
      var ov = document.querySelector('.drawer-overlay');
      if (ov) ov.click();
      openOverlay();
    });
    var items = document.querySelectorAll('.drawer-item');
    var first = null;
    for (var i = 0; i < items.length; i += 1) {
      if (items[i] !== button) { first = items[i]; break; }
    }
    if (first && first.parentNode) first.parentNode.insertBefore(button, first);
    else if (footer.parentNode) footer.parentNode.insertBefore(button, footer);
  }

  // ---------- Cycle de vie ----------
  function syncAutoOpen() {
    var a = app();
    if (!a) return;
    if (!a.client) {
      if (lastClient) {
        lastClient = null;
        autoShown = false;
        tomorrowCache = { key: '', at: 0, status: 'idle', lessons: [], error: '' };
        if (isOpen) closeOverlay();
      }
      return;
    }
    if (a.client !== lastClient) {
      lastClient = a.client;
      tomorrowCache = { key: '', at: 0, status: 'idle', lessons: [], error: '' };
    }
    if (!autoShown && !a.isLoadingData && a.activePeriodData) {
      autoShown = true;
      openOverlay();
    }
  }

  function start() {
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
    setInterval(function () {
      syncAutoOpen();
      ensureDrawerItem();
    }, 600);
    window.addEventListener('jfs-fiches-ready', function () {
      if (isOpen) renderBody();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
