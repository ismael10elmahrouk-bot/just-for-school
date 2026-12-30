// Progression : graphique « Moyenne par période » dans Aperçu
// et calculateur « Objectif de moyenne » dans Simulateur.
(function () {
  'use strict';

  var LS_GOAL = 'jfs_goal_v1';
  var scheduled = false;
  var chartSeq = 0;

  var STYLE = [
    '.jfs-period-card .jfs-periods-chart{display:flex;align-items:flex-end;justify-content:space-around;gap:8px;margin-top:6px}',
    '.jfs-period{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:4px}',
    '.jfs-period-value{font-size:.85rem;font-weight:800;color:var(--text,#0f172a)}',
    '.jfs-period-track{position:relative;width:100%;max-width:74px;height:118px;display:flex;align-items:flex-end;justify-content:center;background:linear-gradient(to top,var(--surface-alt,#f1f5f9),transparent);border-radius:10px}',
    '.jfs-period-bar{width:30px;border-radius:8px 8px 4px 4px;background:linear-gradient(180deg,var(--primary,#0f766e),rgba(20,184,166,.65));min-height:4px;transition:height .35s ease}',
    '.jfs-period-bar.jfs-na{background:var(--border,#cbd5e1)}',
    '.jfs-period-class{position:absolute;left:8%;right:8%;height:0;border-top:2px dashed var(--warning,#d97706);opacity:.9}',
    '.jfs-period-name{font-size:.74rem;font-weight:700;text-align:center;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}',
    '.jfs-period-class-txt{font-size:.66rem;color:var(--text-muted,#64748b);white-space:nowrap}',
    '.jfs-period-trend{margin-top:12px;padding-top:10px;border-top:1px solid var(--border,#e2e8f0);font-size:.8rem;font-weight:700;color:var(--text-muted,#64748b);display:flex;flex-wrap:wrap;gap:6px;align-items:center}',
    '.jfs-period-trend strong{color:var(--text,#0f172a)}',
    '.jfs-trend-up{color:#059669}',
    '.jfs-trend-down{color:#dc2626}',
    '.jfs-goal-card .jfs-goal-now{font-size:.8rem;color:var(--text-muted,#64748b);margin:0 0 10px}',
    '.jfs-goal-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:10px}',
    '.jfs-goal-field label{display:block;font-size:.74rem;font-weight:700;color:var(--text-muted,#64748b);margin-bottom:4px}',
    '.jfs-goal-field input{width:100%;border-radius:10px;border:1px solid var(--border,#e2e8f0);background:var(--surface-alt,#f8fafc);color:var(--text,#0f172a);padding:10px 10px;font:inherit;font-weight:700;outline:none}',
    '.jfs-goal-field input:focus{border-color:var(--primary,#0f766e)}',
    '.jfs-goal-result{border-radius:12px;padding:11px 12px;background:var(--surface-alt,#f8fafc);border:1px solid var(--border,#e2e8f0);font-size:.86rem;line-height:1.45}',
    '.jfs-goal-result strong{font-weight:800}',
    '.jfs-goal-ok{border-color:rgba(5,150,105,.4);background:var(--success-soft,rgba(5,150,105,.12))}',
    '.jfs-goal-warn{border-color:rgba(217,119,6,.4);background:var(--warning-soft,rgba(217,119,6,.12))}',
    '.jfs-goal-ko{border-color:rgba(220,38,38,.35);background:var(--danger-soft,rgba(220,38,38,.1))}',
    '.jfs-goal-note{margin:8px 0 0;font-size:.72rem;color:var(--text-muted,#64748b)}',
    '.jfs-goal-presets{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}',
    '.jfs-goal-presets button{border:1px solid var(--border,#e2e8f0);background:var(--surface,#fff);color:var(--text-muted,#64748b);border-radius:999px;padding:5px 10px;font-size:.74rem;font-weight:700;cursor:pointer;font-family:inherit}'
  ].join('');

  function injectStyle() {
    if (document.getElementById('jfs-progress-style')) return;
    var style = document.createElement('style');
    style.id = 'jfs-progress-style';
    style.textContent = STYLE;
    document.head.appendChild(style);
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function getApp() { return window.__jfsApp || null; }

  function fmt(value) {
    if (value === null || value === undefined || !Number.isFinite(Number(value))) return '—';
    return Number(value).toFixed(2).replace('.', ',');
  }

  function grade20(g) {
    if (!g || g.value === null || g.value === undefined) return null;
    var v = Number(g.value);
    if (!Number.isFinite(v)) return null;
    var outOf = Number(g.outOf) > 0 ? Number(g.outOf) : 20;
    return v / outOf * 20;
  }

  function weightedStats(grades) {
    var sum = 0;
    var weights = 0;
    var count = 0;
    (grades || []).forEach(function (g) {
      if (g.isBonus) return;
      var n = grade20(g);
      if (n === null) return;
      var c = Number(g.coefficient);
      if (!Number.isFinite(c) || c <= 0) c = 1;
      sum += n * c;
      weights += c;
      count += 1;
    });
    return { average: weights > 0 ? sum / weights : null, weights: weights, count: count };
  }

  // Moyenne "Pronote" d'une période : moyenne des moyennes officielles par matière,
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

  function classAverageOf(data) {
    if (data && data.officialClassAverage !== null && data.officialClassAverage !== undefined && Number.isFinite(Number(data.officialClassAverage))) {
      return Number(data.officialClassAverage);
    }
    // Repli : moyenne des moyennes de classe des matières.
    var sum = 0;
    var n = 0;
    ((data && data.subjects) || []).forEach(function (subj) {
      if (subj.classAverage !== null && subj.classAverage !== undefined && Number.isFinite(Number(subj.classAverage))) {
        sum += Number(subj.classAverage);
        n += 1;
      }
    });
    return n > 0 ? sum / n : null;
  }

  function readGoal() {
    try {
      var raw = localStorage.getItem(LS_GOAL);
      var val = raw ? JSON.parse(raw) : null;
      if (val && typeof val === 'object') {
        return {
          target: Number.isFinite(Number(val.target)) ? Math.min(20, Math.max(0, Number(val.target))) : 15,
          coeff: Number.isFinite(Number(val.coeff)) && Number(val.coeff) > 0 ? Number(val.coeff) : 1
        };
      }
    } catch (e) {}
    return { target: 15, coeff: 1 };
  }

  function writeGoal(goal) {
    try { localStorage.setItem(LS_GOAL, JSON.stringify(goal)); } catch (e) {}
  }

  // ---------- Aperçu : moyenne par période ----------
  function ensurePeriodCard() {
    var app = getApp();
    if (!app || !app.client || app.activeTab !== 'overview' || !app.activePeriodData) return;
    var main = document.querySelector('.main-content');
    if (!main) return;
    var card = document.getElementById('jfs-period-card');
    if (card && card.parentNode !== main) {
      // L'ancienne carte appartient à un rendu précédent.
      card = null;
    }
    if (card) return;

    card = el('section', 'card jfs-period-card');
    card.id = 'jfs-period-card';
    var head = el('div', 'card-header');
    head.appendChild(el('h2', 'card-title', '📈 Moyenne par période'));
    card.appendChild(head);
    var body = el('div', 'jfs-periods-body', 'Chargement de la progression…');
    body.style.color = 'var(--text-muted,#64748b)';
    body.style.fontSize = '.84rem';
    card.appendChild(body);
    main.appendChild(card);
    loadPeriodChart(card, body, app, app.client);
  }

  function loadPeriodChart(card, body, app, client) {
    var seq = ++chartSeq;
    var periods = [];
    try { periods = client.getPeriods() || []; } catch (e) { periods = []; }
    periods = periods.filter(function (p) { return p && !/^ann[ée]e/i.test(String(p.name || '')); });
    if (!periods.length) {
      body.textContent = 'Aucune période disponible.';
      return;
    }
    Promise.all(periods.map(function (p) {
      return Promise.resolve().then(function () { return client.getGradesForPeriod(p.id); }).then(function (data) {
        return { period: p, data: data };
      }).catch(function () { return { period: p, data: null }; });
    })).then(function (results) {
      if (seq !== chartSeq) return;
      var cur = getApp();
      if (!cur || cur.client !== client || !card.parentNode) return;
      renderPeriodChart(body, results);
    }).catch(function () {
      if (seq !== chartSeq) return;
      body.textContent = 'Impossible de charger la progression par période.';
    });
  }

  function renderPeriodChart(body, results) {
    while (body.firstChild) body.removeChild(body.firstChild);
    body.removeAttribute('style');

    var chart = el('div', 'jfs-periods-chart');
    var numericValues = [];
    results.forEach(function (entry) {
      var label = entry.period && entry.period.name ? entry.period.name : 'Période';
      var stats = weightedStats(entry.data && entry.data.grades);
      var currentApp = getApp();
      var avg = subjectOverall(entry.data, currentApp && currentApp.subjectCoeffs);
      if (avg === null) avg = stats.average;
      var cls = entry.data ? classAverageOf(entry.data) : null;
      if (avg !== null) numericValues.push({ name: label, value: avg });

      var col = el('div', 'jfs-period');
      col.appendChild(el('div', 'jfs-period-value', avg === null ? '—' : fmt(avg)));
      var track = el('div', 'jfs-period-track');
      var bar = el('div', 'jfs-period-bar' + (avg === null ? ' jfs-na' : ''));
      bar.style.height = avg === null ? '4px' : Math.max(4, Math.min(100, avg / 20 * 100)).toFixed(1) + '%';
      track.appendChild(bar);
      if (cls !== null && avg !== null) {
        var marker = el('div', 'jfs-period-class');
        marker.style.bottom = Math.max(2, Math.min(98, cls / 20 * 100)).toFixed(1) + '%';
        marker.title = 'Moyenne de classe : ' + fmt(cls) + '/20';
        track.appendChild(marker);
      }
      col.appendChild(track);
      col.appendChild(el('div', 'jfs-period-name', label));
      col.title = label + ' : ' + (avg === null ? 'pas de note' : fmt(avg) + '/20') + (cls !== null ? ' · classe ' + fmt(cls) + '/20' : '');
      col.appendChild(el('div', 'jfs-period-class-txt', cls === null ? '' : 'Classe ' + fmt(cls)));
      chart.appendChild(col);
    });
    body.appendChild(chart);

    if (numericValues.length) {
      var trend = el('div', 'jfs-period-trend');
      if (numericValues.length >= 2) {
        var first = numericValues[0];
        var lastV = numericValues[numericValues.length - 1];
        var delta = lastV.value - first.value;
        trend.appendChild(document.createTextNode(first.name + ' ' + fmt(first.value) + ' → ' + lastV.name + ' ' + fmt(lastV.value)));
        var deltaEl = el('span', delta >= 0 ? 'jfs-trend-up' : 'jfs-trend-down', (delta >= 0 ? '▲ +' : '▼ ') + fmt(delta) + ' pt' + (Math.abs(delta) >= 2 ? 's' : ''));
        trend.appendChild(deltaEl);
      } else {
        trend.appendChild(document.createTextNode('Moyenne ' + numericValues[0].name + ' : '));
        trend.appendChild(el('strong', '', fmt(numericValues[0].value) + '/20'));
      }
      trend.appendChild(el('span', '', '· barre pleine = toi, pointillés = classe'));
      trend.style.fontWeight = '600';
      body.appendChild(trend);
    } else {
      body.appendChild(el('div', 'jfs-period-trend', 'Pas encore de notes chiffrées sur ces périodes.'));
    }
  }

  // ---------- Simulateur : objectif de moyenne ----------
  function ensureGoalCard() {
    var app = getApp();
    if (!app || !app.client || app.activeTab !== 'simulator' || !app.activePeriodData) return;
    var main = document.querySelector('.main-content');
    if (!main) return;
    var existing = document.getElementById('jfs-goal-card');
    if (existing && existing.parentNode === main) return;

    var stats = weightedStats(app.activePeriodData.grades);
    var overall = subjectOverall(app.activePeriodData, app.subjectCoeffs);
    var currentAverage = overall !== null ? overall : stats.average;
    var saved = readGoal();
    var card = el('section', 'card jfs-goal-card');
    card.id = 'jfs-goal-card';

    var head = el('div', 'card-header');
    head.appendChild(el('h2', 'card-title', '🎯 Objectif de moyenne'));
    card.appendChild(head);

    card.appendChild(el('p', 'jfs-goal-now', currentAverage === null ? 'Aucune note chiffrée pour calculer ta moyenne actuelle.' : 'Moyenne actuelle (Pronote) : ' + fmt(currentAverage) + '/20 · ' + stats.count + ' note' + (stats.count > 1 ? 's' : '') + ' · total coeff. ' + fmt(stats.weights)));

    var presets = el('div', 'jfs-goal-presets');
    [12, 14, 15, 16, 18].forEach(function (val) {
      var b = el('button', '', 'Objectif ' + val);
      b.type = 'button';
      b.addEventListener('click', function () {
        targetInput.value = String(val);
        current.target = val;
        writeGoal(current);
        updateResult();
      });
      presets.appendChild(b);
    });
    card.appendChild(presets);

    var grid = el('div', 'jfs-goal-grid');
    var f1 = el('div', 'jfs-goal-field');
    var targetLabel = el('label', '', 'Moyenne visée (sur 20)');
    targetLabel.setAttribute('for', 'jfs-goal-target');
    f1.appendChild(targetLabel);
    var targetInput = el('input');
    targetInput.id = 'jfs-goal-target';
    targetInput.type = 'number';
    targetInput.inputMode = 'decimal';
    targetInput.min = '0';
    targetInput.max = '20';
    targetInput.step = '0.1';
    targetInput.value = String(saved.target);
    f1.appendChild(targetInput);
    grid.appendChild(f1);

    var f2 = el('div', 'jfs-goal-field');
    var coeffLabel = el('label', '', 'Coefficient du prochain contrôle');
    coeffLabel.setAttribute('for', 'jfs-goal-coeff');
    f2.appendChild(coeffLabel);
    var coeffInput = el('input');
    coeffInput.id = 'jfs-goal-coeff';
    coeffInput.type = 'number';
    coeffInput.inputMode = 'decimal';
    coeffInput.min = '0.5';
    coeffInput.step = '0.5';
    coeffInput.value = String(saved.coeff);
    f2.appendChild(coeffInput);
    grid.appendChild(f2);
    card.appendChild(grid);

    var result = el('div', 'jfs-goal-result');
    card.appendChild(result);
    card.appendChild(el('p', 'jfs-goal-note', 'Calcul sur tes notes réelles de la période sélectionnée (hors notes simulées et bonus).'));

    var current = { target: saved.target, coeff: saved.coeff };

    function parseInput(input, fallback) {
      var raw = String(input.value || '').replace(',', '.').trim();
      var num = Number(raw);
      return raw !== '' && Number.isFinite(num) ? num : fallback;
    }

    function updateResult() {
      var target = parseInput(targetInput, current.target);
      var coeff = parseInput(coeffInput, current.coeff);
      target = Math.min(20, Math.max(0, target));
      if (!(coeff > 0)) coeff = 1;
      current.target = target;
      current.coeff = coeff;
      writeGoal(current);

      var M = currentAverage;
      var W = stats.weights;
      var required = M === null ? target : (target * (W + coeff) - M * W) / coeff;
      var newWithZero = M === null ? 0 : (M * W) / (W + coeff);
      result.className = 'jfs-goal-result';

      while (result.firstChild) result.removeChild(result.firstChild);
      if (M === null) {
        result.classList.add('jfs-goal-warn');
        result.appendChild(document.createTextNode('Il te faut '));
        result.appendChild(el('strong', '', fmt(required) + '/20'));
        result.appendChild(document.createTextNode(' à ce contrôle (coeff. ' + fmt(coeff) + ') pour avoir ' + fmt(target) + ' de moyenne.'));
        return;
      }
      if (required <= 0) {
        result.classList.add('jfs-goal-ok');
        result.appendChild(document.createTextNode('Objectif déjà assuré 🎉 Même avec 0/20, ta moyenne serait de '));
        result.appendChild(el('strong', '', fmt(newWithZero) + '/20'));
        result.appendChild(document.createTextNode(', au-dessus de ton objectif de ' + fmt(target) + '.'));
      } else if (required <= 20) {
        result.classList.add('jfs-goal-warn');
        result.appendChild(document.createTextNode('Il te faut au moins '));
        result.appendChild(el('strong', '', fmt(required) + '/20'));
        result.appendChild(document.createTextNode(' à ce prochain contrôle (coeff. ' + fmt(coeff) + ') pour atteindre ' + fmt(target) + ' de moyenne.'));
      } else {
        result.classList.add('jfs-goal-ko');
        result.appendChild(document.createTextNode('Impossible avec ce seul contrôle : il faudrait '));
        result.appendChild(el('strong', '', fmt(required) + '/20'));
        result.appendChild(document.createTextNode(' (plus de 20). Augmente le coefficient, ajoute un autre contrôle ou vise ' + fmt(target) + ' plus tard.'));
      }
    }

    targetInput.addEventListener('input', updateResult);
    coeffInput.addEventListener('input', updateResult);
    targetInput.addEventListener('change', updateResult);
    coeffInput.addEventListener('change', updateResult);

    main.appendChild(card);
    updateResult();
  }

  function evaluate() {
    try {
      ensurePeriodCard();
      ensureGoalCard();
    } catch (e) {
      if (window.console) console.warn('[progress-plus]', e && e.message ? e.message : e);
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    window.requestAnimationFrame(function () {
      scheduled = false;
      evaluate();
    });
  }

  function start() {
    injectStyle();
    var observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    setInterval(evaluate, 900);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start);
  } else {
    start();
  }
})();
