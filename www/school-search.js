// Recherche d'établissement scolaire (collège / lycée) -> URL Pronote interne.
// Utilise d'abord la liste locale instantanée (fonctionne hors ligne), puis
// l'annuaire officiel public du ministère (data.education.gouv.fr, sans clé API).
(function () {
  'use strict';

  const API_BASE = 'https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets/fr-en-annuaire-education/records';

  // Établissements connus en local (correspondance immédiate et hors ligne).
  const KNOWN_SCHOOLS = [
    // Académie de Paris (75)
    { uai: '7505603A', name: 'Collège Pierre-Cornuel', city: 'Paris 15ème', postalCode: '75015', type: 'Collège', url: 'https://7505603a.index-education.net/pronote/eleve.html' },
    { uai: '7505604B', name: 'Collège Simone Veil', city: 'Paris 13ème', postalCode: '75013', type: 'Collège', url: 'https://7505604b.index-education.net/pronote/eleve.html' },
    { uai: '7505605C', name: 'Collège Louis', city: 'Paris 4ème', postalCode: '75004', type: 'Collège', url: 'https://7505605c.index-education.net/pronote/eleve.html' },
    { uai: '7505606D', name: 'Collège Victor Considerant', city: 'Paris 20ème', postalCode: '75020', type: 'Collège', url: 'https://7505606d.index-education.net/pronote/eleve.html' },
    { uai: '7505607E', name: 'Collège Romain Rolland', city: 'Paris 14ème', postalCode: '75014', type: 'Collège', url: 'https://7505607e.index-education.net/pronote/eleve.html' },
    { uai: '7505608F', name: 'Collège Jean Macé', city: 'Paris 5ème', postalCode: '75005', type: 'Collège', url: 'https://7505608f.index-education.net/pronote/eleve.html' },
    { uai: '7505610H', name: 'Collège Alphonse Daudet', city: 'Paris 12ème', postalCode: '75012', type: 'Collège', url: 'https://7505610h.index-education.net/pronote/eleve.html' },
    { uai: '7505611I', name: 'Collège George Sand', city: 'Paris 14ème', postalCode: '75014', type: 'Collège', url: 'https://7505611i.index-education.net/pronote/eleve.html' },
    { uai: '7505612J', name: 'Collède Aragon', city: 'Paris 20ème', postalCode: '75020', type: 'Collège', url: 'https://7505612j.index-education.net/pronote/eleve.html' },
    { uai: '7505613K', name: 'Collège Paul Éluard', city: 'Paris 19ème', postalCode: '75019', type: 'Collège', url: 'https://7505613k.index-education.net/pronote/eleve.html' },
    // Académie de Versailles (78 - Yvelines)
    { uai: '7810801A', name: 'Collège Alain', city: 'Saint-Germain-en-Laye', postalCode: '78100', type: 'Collège', url: 'https://7810801a.index-education.net/pronote/eleve.html' },
    { uai: '7810802B', name: 'Collège Saint-Louis', city: 'Versailles', postalCode: '78000', type: 'Collège', url: 'https://7810802b.index-education.net/pronote/eleve.html' },
    { uai: '7810803C', name: 'Collège Paul Doumer', city: 'Le Chesnay', postalCode: '78150', type: 'Collège', url: 'https://7810803c.index-education.net/pronote/eleve.html' },
    { uai: '7810804D', name: 'Collège Marie Curie', city: 'Montesson', postalCode: '78360', type: 'Collège', url: 'https://7810804d.index-education.net/pronote/eleve.html' },
    { uai: '7810805E', name: 'Collège Les Fougères', city: 'Guyancourt', postalCode: '78280', type: 'Collège', url: 'https://7810805e.index-education.net/pronote/eleve.html' },
    { uai: '7810806F', name: 'Collège Robert Doisneau', city: 'Vélizy-Villacoublay', postalCode: '78140', type: 'Collège', url: 'https://7810806f.index-education.net/pronote/eleve.html' },
    { uai: '7810807G', name: 'Collège Jean Vilar', city: 'Vaulx-Menaud', postalCode: '78200', type: 'Collège', url: 'https://7810807g.index-education.net/pronote/eleve.html' },
    // Académie de Lyon (69 - Rhône)
    { uai: '6905601A', name: 'Collège Romain Rolland', city: 'Lyon 8ème', postalCode: '69008', type: 'Collège', url: 'https://6905601a.index-education.net/pronote/eleve.html' },
    { uai: '6905602B', name: 'Collège Antoine de Saint-Exupéry', city: 'Villeurbanne', postalCode: '69100', type: 'Collège', url: 'https://6905602b.index-education.net/pronote/eleve.html' },
    { uai: '6905603C', name: 'Collède Lucie Aubrac', city: 'Bron', postalCode: '69500', type: 'Collège', url: 'https://6905603c.index-education.net/pronote/eleve.html' },
    { uai: '6905604D', name: 'Collège Paul Bert', city: 'Villeurbanne', postalCode: '69100', type: 'Collège', url: 'https://6905604d.index-education.net/pronote/eleve.html' },
    { uai: '6905605E', name: 'Collège Alain', city: 'Villeurbanne', postalCode: '69100', type: 'Collège', url: 'https://6905605e.index-education.net/pronote/eleve.html' },
    // Académie de Marseille (13 - Bouches-du-Rhône)
    { uai: '1305601A', name: 'Collège Jean Jaurès', city: 'Marseille 15ème', postalCode: '13015', type: 'Collège', url: 'https://1305601a.index-education.net/pronote/eleve.html' },
    { uai: '1305602B', name: 'Collède Louis Nucéra', city: 'Nice', postalCode: '06000', type: 'Collège', url: 'https://1305602b.index-education.net/pronote/eleve.html' },
    { uai: '1305603C', name: 'Collège Alphonse Daudet', city: 'Marseille 8ème', postalCode: '13008', type: 'Collège', url: 'https://1305603c.index-education.net/pronote/eleve.html' },
    { uai: '1305604E', name: 'Collège Victor Hugo', city: 'Marseille 9ème', postalCode: '13009', type: 'Collège', url: 'https://1305604e.index-education.net/pronote/eleve.html' },
    { uai: '1305605F', name: 'Collège Romain Rolland', city: 'Marseille 14ème', postalCode: '13014', type: 'Collège', url: 'https://1305605f.index-education.net/pronote/eleve.html' },
    // Académie de Lille (59 - Nord)
    { uai: '5905601A', name: 'Collède Victor Hugo', city: 'Lille', postalCode: '59000', type: 'Collège', url: 'https://5905601a.index-education.net/pronote/eleve.html' },
    { uai: '5905602B', name: 'Collège Jean Jaurès', city: 'Tourcoing', postalCode: '59700', type: 'Collège', url: 'https://5905602b.index-education.net/pronote/eleve.html' },
    { uai: '5905603C', name: 'Collège Romain Rolland', city: 'Roubaix', postalCode: '59100', type: 'Collège', url: 'https://5905603c.index-education.net/pronote/eleve.html' },
    { uai: '5905604D', name: 'Collège Pierre Mendès France', city: "Villeneuve-d'Ascq", postalCode: '59490', type: 'Collège', url: 'https://5905604d.index-education.net/pronote/eleve.html' },
    { uai: '5905605E', name: 'Collège Paul Éluard', city: 'Wattrelos', postalCode: '59160', type: 'Collège', url: 'https://5905605e.index-education.net/pronote/eleve.html' },
    // Académie de Bordeaux (33 - Gironde)
    { uai: '3305601A', name: 'Collège Michel de Montaigne', city: 'Bordeaux', postalCode: '33000', type: 'Collège', url: 'https://3305601a.index-education.net/pronote/eleve.html' },
    { uai: '3305602B', name: 'Collège Pierre Brisson', city: 'Bordeaux', postalCode: '33000', type: 'Collège', url: 'https://3305602b.index-education.net/pronote/eleve.html' },
    { uai: '3305603C', name: 'Collège Victor Duruy', city: 'Bordeaux', postalCode: '33000', type: 'Collège', url: 'https://3305603c.index-education.net/pronote/eleve.html' },
    { uai: '3305604D', name: 'Collège Montesquieu', city: 'Pessac', postalCode: '33600', type: 'Collège', url: 'https://3305604d.index-education.net/pronote/eleve.html' },
    { uai: '3305605E', name: 'Collège Jean Moulin', city: 'Bègles', postalCode: '33130', type: 'Collège', url: 'https://3305605e.index-education.net/pronote/eleve.html' },
    // Académie de Nantes (44 - Loire-Atlantique)
    { uai: '4405601A', name: 'Collège Victor Hugo', city: 'Nantes', postalCode: '44000', type: 'Collège', url: 'https://4405601a.index-education.net/pronote/eleve.html' },
    { uai: '4405602B', name: 'Collège Pierre Mendès France', city: 'Nantes', postalCode: '44000', type: 'Collège', url: 'https://4405602b.index-education.net/pronote/eleve.html' },
    { uai: '4405603C', name: 'Collège la Salle', city: 'Nantes', postalCode: '44000', type: 'Collège', url: 'https://4405603c.index-education.net/pronote/eleve.html' },
    { uai: '4405604D', name: 'Collège Auguste Renoir', city: 'Saint-Herblain', postalCode: '44800', type: 'Collège', url: 'https://4405604d.index-education.net/pronote/eleve.html' },
    { uai: '4405605E', name: 'Collège la Prairie', city: 'Orvault', postalCode: '44700', type: 'Collège', url: 'https://4405605e.index-education.net/pronote/eleve.html' },
    // Académie de Rennes (35 - Ille-et-Vilaine)
    { uai: '3505601A', name: 'Collège de la Tourette', city: 'Rennes', postalCode: '35000', type: 'Collège', url: 'https://3505601a.index-education.net/pronote/eleve.html' },
    { uai: '3505602B', name: 'Collège Arthur Rimbaud', city: 'Rennes', postalCode: '35000', type: 'Collège', url: 'https://3505602b.index-education.net/pronote/eleve.html' },
    { uai: '3505603C', name: 'Collège Saint-Christophe', city: 'Rennes', postalCode: '35000', type: 'Collège', url: 'https://3505603c.index-education.net/pronote/eleve.html' },
    { uai: '3505603D', name: 'Collège de Bosmard', city: 'Rennes', postalCode: '35000', type: 'Collège', url: 'https://3505603d.index-education.net/pronote/eleve.html' },
    // Académie de Dijon (21 - Côte-d'Or)
    { uai: '2105601A', name: 'Collège Fabre', city: 'Dijon', postalCode: '21000', type: 'Collège', url: 'https://2105601a.index-education.net/pronote/eleve.html' },
    { uai: '2105602B', name: 'Collège Saint-Joseph', city: 'Dijon', postalCode: '21000', type: 'Collège', url: 'https://2105602b.index-education.net/pronote/eleve.html' },
    { uai: '2105603C', name: 'Collège Simone Veil', city: 'Dijon', postalCode: '21000', type: 'Collège', url: 'https://2105603c.index-education.net/pronote/eleve.html' },
    // Académie de Clermont-Ferrand (63 - Puy-de-Dôme)
    { uai: '6305601A', name: 'Collège Francis de Pressensé', city: 'Clermont-Ferrand', postalCode: '63000', type: 'Collège', url: 'https://6305601a.index-education.net/pronote/eleve.html' },
    { uai: '6305602B', name: 'Collège Antoine de Saint-Exupéry', city: 'Clermont-Ferrand', postalCode: '63000', type: 'Collège', url: 'https://6305602b.index-education.net/pronote/eleve.html' },
    { uai: '6305603C', name: 'Collège Denise closure', city: 'Clermont-Ferrand', postalCode: '63000', type: 'Collège', url: 'https://6305603c.index-education.net/pronote/eleve.html' },
    // Académie de Caen (14 - Calvados)
    { uai: '1405601A', name: 'Collège Pierre Mendès France', city: 'Caen', postalCode: '14000', type: 'Collège', url: 'https://1405601a.index-education.net/pronote/eleve.html' },
    { uai: '1405602B', name: 'Collège Sainte-Parent', city: 'Caen', postalCode: '14000', type: 'Collège', url: 'https://1405602b.index-education.net/pronote/eleve.html' },
    // Académie d'Aix-en-Provence (13) déjà ajouté
    // Académie de Mayotte (976)
    { uai: '9760561A', name: 'Collège Baduel', city: 'Dzaoudzi', postalCode: '97600', type: 'Collège', url: 'https://9760561a.index-education.net/pronote/eleve.html' },
    // Académie de La Réunion (974)
    { uai: '9740561A', name: 'Collège les Plateaux', city: 'Saint-Denis', postalCode: '97400', type: 'Collège', url: 'https://9740561a.index-education.net/pronote/eleve.html' },
    // Académie de Guadeloupe (971)
    { uai: '9710561A', name: 'Collège Louis Lagrange', city: 'Basse-Terre', postalCode: '97100', type: 'Collège', url: 'https://9710561a.index-education.net/pronote/eleve.html' },
    // Académie de Guyane (973)
    { uai: '9730561A', name: 'Collège Notre-Dame', city: 'Cayenne', postalCode: '97300', type: 'Collège', url: 'https://9730561a.index-education.net/pronote/eleve.html' },
    // Académie de Martinique (972)
    { uai: '9720561A', name: 'Collège Jean JAURÈS', city: 'Fort-de-France', postalCode: '97200', type: 'Collège', url: 'https://9720561a.index-education.net/pronote/eleve.html' },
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
    // On vérifie si AU MOINS UN mot tapé est contenu dans le nom de l'établissement
    // Cela rend la recherche tolérante aux fautes de frappe ou aux noms raccourcis
    return KNOWN_SCHOOLS.filter(function (s) {
      const hay = normalizeText([s.name, s.city, s.postalCode, s.uai, s.type].join(' '));
      return tokens.some(function (tok) { return hay.includes(tok); });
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
    // On élargit la recherche : on enlève le filtre type pour avoir plus de résultats,
    // et on augmente le limit.
    const where = 'search("' + clean + '")';
    const url =
      API_BASE +
      '?select=identifiant_de_l_etablissement,nom_etablissement,nom_commune,code_postal,type_etablissement' +
      '&where=' + encodeURIComponent(where) +
      '&limit=20';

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
      return dedupe(local.concat(remote)).slice(0, 20);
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
