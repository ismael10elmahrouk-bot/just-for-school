// Recherche d'établissement scolaire (collège / lycée) -> URL Pronote interne.
// Utilise d'abord la liste locale instantanée (fonctionne hors ligne), puis
// l'annuaire officiel public du ministère (data.education.gouv.fr, sans clé API).
(function () {
  'use strict';

  const API_BASE = 'https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/fr-en-annuaire-education/records';

  // Établissements connus en local (correspondance immédiate et hors ligne).
  const KNOWN_SCHOOLS = [
    {
      uai: '0951725J',
      name: 'Collège Jacques-Yves Cousteau',
      city: 'Méry-sur-Oise',
      postalCode: '95540',
      type: 'Collège',
      url: 'https://0951725j.index-education.net/pronote/eleve.html',
    },
  ];

  function normalizeText(value) {
    return String(value || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/['’\-_,./]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function uaiToUrl(uai) {
    const clean = String(uai || '').trim().toLowerCase();
    if (!/^[0-9]{7}[a-z]$/.test(clean)) return '';
    return 'https://' + clean + '.index-education.net/pronote/eleve.html';
  }

  function extractUaiFromUrl(rawUrl) {
    const s = String(rawUrl || '').trim();
    const m = /^https?:\/\/([0-9]{7}[a-z])\.index-education\.net\b/i.exec(s);
    return m ? m[1].toUpperCase() : '';
  }

  function isDirectUrl(raw) {
    const s = String(raw || '').trim();
    return /^https?:\/\//i.test(s) || /^[a-z0-9-]+(?:\.[a-z0-9-]+)+\/pronote\b/i.test(s);
  }

  function normalizeDirectUrl(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    if (/^https?:\/\//i.test(s)) return s;
    return 'https://' + s;
  }

  function formatLabel(school) {
    const loc = [school.city, school.postalCode ? '(' + school.postalCode + ')' : '']
      .filter(Boolean)
      .join(' ');
    return loc ? school.name + ' · ' + loc : school.name;
  }

  function findKnownByUrl(rawUrl) {
    const uai = extractUaiFromUrl(rawUrl);
    if (!uai) return null;
    return KNOWN_SCHOOLS.find(function (s) { return s.uai === uai; }) || null;
  }

  function matchLocal(query) {
    const q = normalizeText(query);
    if (!q) return [];
    const tokens = q.split(' ').filter(Boolean);
    return KNOWN_SCHOOLS.filter(function (s) {
      const hay = normalizeText([s.name, s.city, s.postalCode, s.uai, s.type].join(' '));
      return tokens.every(function (tok) { return hay.includes(tok); });
    });
  }

  function escapeOds(value) {
    return String(value || '')
      .replace(/\\/g, ' ')
      .replace(/"/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function dedupe(items) {
    const seen = new Set();
    const out = [];
    for (const item of items) {
      if (!item || !item.url) continue;
      const key = item.uai || item.url.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(item);
    }
    return out;
  }

  async function queryOfficialApi(query) {
    const clean = escapeOds(query);
    if (clean.length < 2) return [];
    const where = 'search("' + clean + '") AND (type_etablissement="Collège" OR type_etablissement="Lycée")';
    const url =
      API_BASE +
      '?select=identifiant_de_l_etablissement,nom_etablissement,nom_commune,code_postal,type_etablissement' +
      '&where=' + encodeURIComponent(where) +
      '&limit=8';

    const res = await fetch(url, { method: 'GET', headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error('Annuaire indisponible (HTTP ' + res.status + ')');
    const data = await res.json();
    const rows = Array.isArray(data && data.results) ? data.results : [];
    const mapped = [];
    for (const row of rows) {
      const uai = String(row.identifiant_de_l_etablissement || '').trim().toUpperCase();
      const pronoteUrl = uaiToUrl(uai);
      if (!pronoteUrl) continue;
      mapped.push({
        uai: uai,
        name: String(row.nom_etablissement || '').trim() || uai,
        city: String(row.nom_commune || '').trim(),
        postalCode: String(row.code_postal || '').trim(),
        type: String(row.type_etablissement || '').trim(),
        url: pronoteUrl,
      });
    }
    return mapped;
  }

  async function searchSchools(query) {
    const raw = String(query || '').trim();
    if (!raw || isDirectUrl(raw)) return [];

    if (/^[0-9]{7}[a-zA-Z]$/.test(raw)) {
      const uai = raw.toUpperCase();
      const known = KNOWN_SCHOOLS.find(function (s) { return s.uai === uai; });
      if (known) return [known];
      try {
        const apiHits = await queryOfficialApi(uai);
        const exact = apiHits.find(function (s) { return s.uai === uai; });
        if (exact) return [exact];
      } catch (_) {}
      return [{ uai: uai, name: 'Établissement ' + uai, city: '', postalCode: '', type: '', url: uaiToUrl(uai) }];
    }

    const local = matchLocal(raw);
    if (normalizeText(raw).length < 2) return local;

    try {
      const remote = await queryOfficialApi(raw);
      return dedupe(local.concat(remote)).slice(0, 8);
    } catch (_) {
      return local;
    }
  }

  async function resolveSchool(query) {
    const raw = String(query || '').trim();
    if (!raw) return { status: 'empty', matches: [] };
    if (isDirectUrl(raw)) {
      const url = normalizeDirectUrl(raw);
      const known = findKnownByUrl(url);
      return {
        status: 'ok',
        school: known || { uai: extractUaiFromUrl(url), name: url, city: '', postalCode: '', type: '', url: url },
        matches: [],
      };
    }

    const matches = await searchSchools(raw);
    if (!matches.length) return { status: 'not_found', matches: [] };
    if (matches.length === 1) return { status: 'ok', school: matches[0], matches: matches };

    const q = normalizeText(raw);
    const exact = matches.filter(function (s) { return normalizeText(s.name) === q; });
    if (exact.length === 1) return { status: 'ok', school: exact[0], matches: matches };

    return { status: 'ambiguous', matches: matches };
  }

  window.JustForSchoolLookup = {
    KNOWN_SCHOOLS: KNOWN_SCHOOLS,
    uaiToUrl: uaiToUrl,
    extractUaiFromUrl: extractUaiFromUrl,
    isDirectUrl: isDirectUrl,
    normalizeDirectUrl: normalizeDirectUrl,
    formatLabel: formatLabel,
    findKnownByUrl: findKnownByUrl,
    matchLocal: matchLocal,
    searchSchools: searchSchools,
    resolveSchool: resolveSchool,
  };
})();
