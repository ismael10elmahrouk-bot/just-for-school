// Sélecteur de couleur d'accentuation pour "just for school" (V4.1+).
// Stocké dans localStorage (jfs_accent_v1) et appliqué immédiatement au chargement.
(function () {
  'use strict';

  const STORAGE_KEY = 'jfs_accent_v1';

  const PRESETS = [
    { id: 'green', label: 'Vert', light: '#00ae42', dark: '#00c853', darkText: '#052e16' },
    { id: 'blue', label: 'Bleu', light: '#2563eb', dark: '#60a5fa', darkText: '#0b1e3f' },
    { id: 'violet', label: 'Violet', light: '#7c3aed', dark: '#a78bfa', darkText: '#1e1040' },
    { id: 'orange', label: 'Orange', light: '#ea580c', dark: '#fb923c', darkText: '#3b1404' },
    { id: 'rose', label: 'Rose', light: '#e11d48', dark: '#fb7185', darkText: '#3d0818' },
    { id: 'teal', label: 'Turquoise', light: '#0d9488', dark: '#2dd4bf', darkText: '#042f2e' },
    { id: 'amber', label: 'Jaune ambre', light: '#d97706', dark: '#fbbf24', darkText: '#3b2003' },
    { id: 'slate', label: 'Graphite', light: '#334155', dark: '#cbd5e1', darkText: '#0f172a' },
  ];

  function safeStorage() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) return window.localStorage;
    } catch (_) {}
    return null;
  }

  function isValidHex(hex) {
    return /^#[0-9a-fA-F]{6}$/.test(String(hex || '').trim());
  }

  function hexToRgb(hex) {
    const clean = String(hex || '').replace('#', '');
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }

  function luminance(hex) {
    const rgb = hexToRgb(hex);
    return (0.299 * rgb.r + 0.587 * rgb.g + 0.114 * rgb.b) / 255;
  }

  function isDarkActive() {
    const root = document.documentElement;
    const explicit = root.getAttribute('data-theme');
    if (explicit === 'dark') return true;
    if (explicit === 'light') return false;
    try {
      return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    } catch (_) {
      return false;
    }
  }

  function getSavedAccent() {
    const s = safeStorage();
    if (!s) return { presetId: 'green', customHex: '#00ae42' };
    try {
      const raw = s.getItem(STORAGE_KEY);
      if (!raw) return { presetId: 'green', customHex: '#00ae42' };
      const parsed = JSON.parse(raw);
      if (parsed && parsed.presetId === 'custom' && isValidHex(parsed.customHex)) {
        return { presetId: 'custom', customHex: parsed.customHex.toLowerCase() };
      }
      const match = PRESETS.find(function (p) { return p.id === (parsed && parsed.presetId); });
      if (match) return { presetId: match.id, customHex: match.light };
    } catch (_) {}
    return { presetId: 'green', customHex: '#00ae42' };
  }

  function saveAccent(accent) {
    const s = safeStorage();
    if (!s) return;
    try {
      s.setItem(STORAGE_KEY, JSON.stringify(accent));
    } catch (_) {}
  }

  function applyAccent(accentInput) {
    const accent = accentInput || getSavedAccent();
    const dark = isDarkActive();
    let primary = '#00ae42';
    let primaryText = '#ffffff';

    if (accent.presetId === 'custom' && isValidHex(accent.customHex)) {
      primary = accent.customHex;
      primaryText = luminance(primary) > 0.62 ? '#111827' : '#ffffff';
    } else {
      const preset = PRESETS.find(function (p) { return p.id === accent.presetId; }) || PRESETS[0];
      primary = dark ? preset.dark : preset.light;
      primaryText = dark ? preset.darkText : '#ffffff';
    }

    const rgb = hexToRgb(primary);
    const softAlpha = dark ? 0.18 : 0.12;
    const shadowAlpha = dark ? 0.34 : 0.26;
    const root = document.documentElement;
    root.style.setProperty('--primary', primary);
    root.style.setProperty('--primary-soft', 'rgba(' + rgb.r + ',' + rgb.g + ',' + rgb.b + ',' + softAlpha + ')');
    root.style.setProperty('--primary-text', primaryText);
    root.style.setProperty('--primary-shadow', 'rgba(' + rgb.r + ',' + rgb.g + ',' + rgb.b + ',' + shadowAlpha + ')');

    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', primary);

    return { primary: primary, primaryText: primaryText };
  }

  function setPreset(id) {
    const preset = PRESETS.find(function (p) { return p.id === id; }) || PRESETS[0];
    const next = { presetId: preset.id, customHex: preset.light };
    saveAccent(next);
    applyAccent(next);
    return next;
  }

  function setCustom(hex) {
    if (!isValidHex(hex)) return getSavedAccent();
    const next = { presetId: 'custom', customHex: String(hex).toLowerCase() };
    saveAccent(next);
    applyAccent(next);
    return next;
  }

  function reset() {
    return setPreset('green');
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function renderPanel(options) {
    const opts = options || {};
    const wrap = el('div', 'colors-panel');

    const card = el('section', 'card colors-card');
    const head = el('div', 'card-header');
    head.appendChild(el('h2', 'card-title', 'Couleurs & apparence'));
    const resetBtn = el('button', 'btn btn-secondary btn-sm', 'Réinitialiser');
    resetBtn.type = 'button';
    head.appendChild(resetBtn);
    card.appendChild(head);

    card.appendChild(el('p', 'colors-subtitle', 'Choisis la couleur principale de l’application. Elle est enregistrée automatiquement sur cet appareil.'));

    const grid = el('div', 'color-preset-grid');
    const customSection = el('div', 'color-custom-row');
    const customLabel = el('div', 'color-custom-meta');
    customLabel.appendChild(el('strong', '', 'Couleur personnalisée'));
    const hexBadge = el('span', 'color-hex-badge', '');
    customLabel.appendChild(hexBadge);
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.className = 'color-native-input';
    picker.setAttribute('aria-label', 'Choisir une couleur personnalisée');
    customSection.appendChild(customLabel);
    customSection.appendChild(picker);

    const preview = el('div', 'color-preview-card');
    preview.appendChild(el('div', 'color-preview-label', 'Aperçu en direct'));
    const previewRow = el('div', 'color-preview-actions');
    const pBtn = el('button', 'btn btn-primary btn-sm', 'Bouton principal');
    pBtn.type = 'button';
    const pChip = el('span', 'chip chip-active color-preview-chip', 'Filtre actif');
    const pBadge = el('span', 'color-preview-pill', '15,5 / 20');
    previewRow.appendChild(pBtn);
    previewRow.appendChild(pChip);
    previewRow.appendChild(pBadge);
    preview.appendChild(previewRow);

    function syncUI() {
      const current = getSavedAccent();
      const applied = applyAccent(current);
      hexBadge.textContent = applied.primary.toUpperCase();
      picker.value = current.presetId === 'custom' ? current.customHex : applied.primary;

      const btns = grid.querySelectorAll('.color-preset-btn');
      btns.forEach(function (btn) {
        const active = btn.getAttribute('data-preset') === current.presetId;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      });
    }

    for (const preset of PRESETS) {
      const btn = el('button', 'color-preset-btn');
      btn.type = 'button';
      btn.setAttribute('data-preset', preset.id);
      const swatch = el('span', 'color-swatch');
      swatch.style.background = isDarkActive() ? preset.dark : preset.light;
      btn.appendChild(swatch);
      btn.appendChild(el('span', 'color-preset-name', preset.label));
      btn.addEventListener('click', function () {
        setPreset(preset.id);
        syncUI();
      });
      grid.appendChild(btn);
    }

    picker.addEventListener('input', function () {
      setCustom(picker.value);
      syncUI();
    });

    resetBtn.addEventListener('click', function () {
      reset();
      syncUI();
    });

    card.appendChild(grid);
    card.appendChild(customSection);
    card.appendChild(preview);

    if (typeof opts.onCycleTheme === 'function') {
      const modeRow = el('div', 'color-mode-row');
      modeRow.appendChild(el('span', '', 'Mode d’affichage'));
      const modeBtn = el('button', 'btn btn-secondary btn-sm', 'Thème : ' + (opts.themeLabel ? opts.themeLabel() : 'Système'));
      modeBtn.type = 'button';
      modeBtn.addEventListener('click', function () {
        opts.onCycleTheme();
      });
      modeRow.appendChild(modeBtn);
      card.appendChild(modeRow);
    }

    wrap.appendChild(card);
    syncUI();
    return wrap;
  }

  // Applique immédiatement la couleur mémorisée et réagit au changement clair/sombre.
  applyAccent();
  try {
    if (typeof MutationObserver !== 'undefined') {
      const observer = new MutationObserver(function () { applyAccent(); });
      observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    }
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      if (mq.addEventListener) mq.addEventListener('change', function () { applyAccent(); });
    }
  } catch (_) {}

  window.JustForSchoolTheme = {
    PRESETS: PRESETS,
    getSavedAccent: getSavedAccent,
    applyAccent: applyAccent,
    setPreset: setPreset,
    setCustom: setCustom,
    reset: reset,
    renderPanel: renderPanel,
  };
})();
