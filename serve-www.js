// Petit serveur statique local pour prévisualiser mobile/www dans un navigateur.
// Usage : node serve-www.js   (ou via preview.ps1)
// Aucune dépendance : modules natifs de Node 26 uniquement.
//
// En plus des fichiers statiques, il expose :
//   - /__preview-shim.js   : script injecté dans index.html pour rediriger les fetch vers le proxy ;
//   - /__pronote_proxy     : relais HTTP(S) vers Pronote (contourne le CORS du navigateur) ;
//   - /__pronote_auth      : endpoint de connexion PRONOTE (logique côté serveur, Pawnote).
// Ces éléments n'existent que dans cet aperçu PC : l'APK garde son fonctionnement natif.

const http = require('node:http');
const https = require('node:https');
const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, timingSafeEqual, createHmac } = require('node:crypto');
const fiches = require('./fiches-store');
const { login, serializeSession, describeError } = require('./pronote-backend');

const root = path.resolve(__dirname, 'www');
const shimFile = path.join(__dirname, 'preview-shim.js');
const port = Number(process.env.PORT || 3000);
// 0.0.0.0 par défaut pour être joignable depuis un hébergement ou le Wi-Fi local.
const host = process.env.HOST || '0.0.0.0';

// Protection facultative de l'accès (utile seulement si l'app est en ligne) :
// définir APP_USER et APP_PASS dans les variables d'environnement de l'hébergeur.
const appUser = process.env.APP_USER || '';
const appPass = process.env.APP_PASS || '';

// Hôtes autorisés pour le relais (évite un proxy ouvert / SSRF sur un serveur public).
const allowedHostSuffixes = (process.env.PROXY_ALLOWED_HOSTS || 'index-education.net,moncollege-valdoise.fr')
  .split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
function isAllowedHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return allowedHostSuffixes.some((s) => h === s || h.endsWith(`.${s}`));
}

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readBody(req, limit = 10 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('Corps de requête trop volumineux'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// --- Jar de cookies minimal, isolé par navigateur ------------------------------
// Chaque visiteur reçoit un identifiant (cookie jfs_sid) et possède son propre
// jar : deux personnes connectées en même temps ne mélangent jamais leurs sessions.
const cookieJars = new Map(); // sid -> { at, hosts: Map(hostname -> Map(name -> value)) }
const JAR_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const JAR_MAX_CLIENTS = 200;

function getJar(sid) {
  let entry = cookieJars.get(sid);
  if (!entry) { entry = { at: Date.now(), hosts: new Map() }; cookieJars.set(sid, entry); }
  entry.at = Date.now();
  return entry;
}

function pruneJars() {
  const now = Date.now();
  for (const [sid, entry] of cookieJars) {
    if (now - entry.at > JAR_MAX_AGE_MS) cookieJars.delete(sid);
  }
  while (cookieJars.size > JAR_MAX_CLIENTS) {
    cookieJars.delete(cookieJars.keys().next().value);
  }
}

function storeCookies(sid, urlStr, setCookies) {
  if (!setCookies || !setCookies.length) return;
  let hostname;
  try { hostname = new URL(urlStr).hostname; } catch (_) { return; }
  const entry = getJar(sid);
  let jar = entry.hosts.get(hostname);
  if (!jar) { jar = new Map(); entry.hosts.set(hostname, jar); }
  for (const sc of setCookies) {
    const first = String(sc).split(';')[0];
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    const lower = String(sc).toLowerCase();
    if (/max-age=0\b/.test(lower) || /max-age=-\d+/.test(lower)) { jar.delete(name); continue; }
    const exp = /expires=([^;]+)/i.exec(String(sc));
    if (exp) {
      const t = Date.parse(exp[1]);
      if (!Number.isNaN(t) && t < Date.now()) { jar.delete(name); continue; }
    }
    jar.set(name, value);
  }
}

function cookieHeaderFor(sid, urlStr, appCookies, appCookieHost) {
  const parts = [];
  let hostname = '';
  try { hostname = new URL(urlStr).hostname; } catch (_) {}
  const jar = cookieJars.get(sid)?.hosts.get(hostname);
  if (jar) for (const [k, v] of jar) parts.push(`${k}=${v}`);
  if (appCookies && hostname === appCookieHost) parts.push(appCookies);
  return parts.join('; ');
}

function readCookie(req, name) {
  const raw = String(req.headers.cookie || '');
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    if (part.slice(0, idx).trim() === name) {
      try { return decodeURIComponent(part.slice(idx + 1).trim()); } catch (_) { return ''; }
    }
  }
  return '';
}

// --- Statistiques de connexion (privées, stockées dans Render Key Value) ------
const ADMIN_KEY = process.env.ADMIN_KEY || '';
const STATS_REDIS_URL = process.env.STATS_REDIS_URL || '';
const ADMIN_TOKEN = ADMIN_KEY
  ? createHmac('sha256', ADMIN_KEY).update('jfs-admin-v1').digest('hex')
  : '';
let statsClient = null;

const APP_ICON_REDIS_KEY = 'jfs:app-icon';

async function initAppIcon() {
  if (!statsClient) return;
  try {
    const prev = await statsClient.get(APP_ICON_REDIS_KEY);
    if (prev) globalThis.__APP_ICON_SVG = prev;
  } catch (_) {}
}

async function initStats() {
  if (!STATS_REDIS_URL) return;
  try {
    const { createClient } = require('redis');
    const client = createClient({
      url: STATS_REDIS_URL,
      socket: {
        connectTimeout: 5000,
        reconnectStrategy: (retries) => Math.min(retries * 500, 5000),
      },
    });
    client.on('error', (err) => console.log(`[stats] redis : ${err.message}`));
    await client.connect();
    statsClient = client;
    console.log('[stats] connecté');
  } catch (err) {
    console.log(`[stats] indisponible : ${err.message}`);
  }
}

async function recordLogin(username) {
  if (!statsClient) return;
  const now = new Date();
  const day = now.toISOString().slice(0, 10);
  const user = String(username || '').trim().toLowerCase().slice(0, 120) || 'inconnu';
  try {
    const prev = await statsClient.hGet('jfs:users', user);
    let entry = { count: 0, first: now.toISOString() };
    if (prev) { try { entry = JSON.parse(prev); } catch (_) {} }
    entry.count = (Number(entry.count) || 0) + 1;
    entry.last = now.toISOString();
    await Promise.all([
      statsClient.incr('jfs:total'),
      statsClient.hIncrBy('jfs:days', day, 1),
      statsClient.hSet('jfs:users', user, JSON.stringify(entry)),
    ]);
  } catch (err) {
    console.log(`[stats] écriture impossible : ${err.message}`);
  }
}

function escapeHtml(value) {
  return String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function sendHtml(res, status, html) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(html);
}

const adminStyle = `
  *{box-sizing:border-box}body{margin:0;padding:24px;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#0f1115;color:#f2f4f8}
  h1{font-size:1.35rem;margin:0 0 4px}p.sub{margin:0 0 22px;color:#98a2b3;font-size:.85rem}
  form{max-width:340px;background:#171a21;padding:20px;border-radius:14px;border:1px solid #262b36}
  label{display:block;font-size:.8rem;color:#98a2b3;margin-bottom:6px}
  input{width:100%;padding:12px;border-radius:10px;border:1px solid #2c3240;background:#0f1115;color:#fff;font-size:1rem}
  button{margin-top:14px;width:100%;padding:12px;border:0;border-radius:10px;background:#00ae42;color:#fff;font-weight:700;font-size:1rem;cursor:pointer}
  .cards{display:flex;flex-wrap:wrap;gap:12px;margin-bottom:22px}
  .card{flex:1 1 150px;background:#171a21;border:1px solid #262b36;border-radius:14px;padding:16px}
  .card .n{font-size:1.7rem;font-weight:700}.card .l{font-size:.78rem;color:#98a2b3;margin-top:2px}
  table{width:100%;border-collapse:collapse;font-size:.88rem;background:#171a21;border-radius:14px;overflow:hidden}
  th,td{padding:10px 12px;text-align:left;border-bottom:1px solid #232833}th{color:#98a2b3;font-weight:600;font-size:.75rem;text-transform:uppercase;letter-spacing:.04em}
  tr:last-child td{border-bottom:0}.muted{color:#98a2b3}
`;

function adminForm(error) {
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Statistiques - just for school</title><style>${adminStyle}</style></head><body>
  <h1>Statistiques privées</h1><p class="sub">just for school</p>
  <form method="post" action="/__admin">
    <label for="key">Clé d'accès</label>
    <input id="key" name="key" type="password" autocomplete="current-password" required>
    ${error ? '<p class="sub" style="color:#ff6b6b;margin:10px 0 0">Clé incorrecte.</p>' : ''}
    <button type="submit">Voir les statistiques</button>
  </form></body></html>`;
}

async function adminDashboard() {
  if (!statsClient) {
    return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Statistiques</title><style>${adminStyle}</style></head><body><h1>Statistiques</h1><p class="sub">Stockage des statistiques indisponible pour le moment.</p></body></html>`;
  }
  const [totalRaw, usersRaw, daysRaw] = await Promise.all([
    statsClient.get('jfs:total'),
    statsClient.hGetAll('jfs:users'),
    statsClient.hGetAll('jfs:days'),
  ]);
  const total = Number(totalRaw) || 0;
  const users = Object.entries(usersRaw || {}).map(([name, raw]) => {
    let info = {};
    try { info = JSON.parse(raw); } catch (_) {}
    return { name, count: Number(info.count) || 0, first: info.first, last: info.last };
  }).sort((a, b) => String(b.last || '').localeCompare(String(a.last || '')));
  const unique = users.length;
  const today = new Date().toISOString().slice(0, 10);
  const todayCount = Number((daysRaw || {})[today]) || 0;
  const last30 = (() => {
    let sum = 0;
    for (let i = 0; i < 30; i += 1) {
      const d = new Date(Date.now() - i * 86400000).toISOString().slice(0, 10);
      sum += Number((daysRaw || {})[d]) || 0;
    }
    return sum;
  })();
  const fmt = (iso) => {
    if (!iso) return '-';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '-';
    return d.toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'short', timeStyle: 'short' });
  };
  const rows = users.length
    ? users.map((u) => `<tr><td>${escapeHtml(u.name)}</td><td>${u.count}</td><td class="muted">${fmt(u.first)}</td><td class="muted">${fmt(u.last)}</td></tr>`).join('')
    : '<tr><td colspan="4" class="muted">Personne ne s\'est encore connecté.</td></tr>';
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Statistiques - just for school</title><style>${adminStyle}</style></head><body>
  <h1>Statistiques de connexion</h1><p class="sub">Mise à jour à chaque chargement · heure de Paris</p>
  <div class="cards">
    <div class="card"><div class="n">${unique}</div><div class="l">Personnes distinctes</div></div>
    <div class="card"><div class="n">${total}</div><div class="l">Connexions au total</div></div>
    <div class="card"><div class="n">${todayCount}</div><div class="l">Aujourd'hui</div></div>
    <div class="card"><div class="n">${last30}</div><div class="l">30 derniers jours</div></div>
  </div>
  <p style="margin:0 0 18px"><a href="/__admin/fiches" style="color:#00d26a;font-weight:700;text-decoration:none">Gérer les fiches de révision →</a></p>
  <table><thead><tr><th>Identifiant</th><th>Connexions</th><th>Première</th><th>Dernière</th></tr></thead><tbody>${rows}</tbody></table>
  </body></html>`;
}


// --- Requête HTTP(S) native avec délai et relance ----------------------------
// On n'utilise pas fetch() ici : son délai de connexion interne (10 s) est trop
// court pour un serveur Pronote parfois lent, et il ne se règle pas facilement.
const PROXY_TIMEOUT_MS = 25000;
const PROXY_ATTEMPTS = 3;

function requestOnce(urlStr, method, headers, body, timeoutMs) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlStr);
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(url, { method, headers }, (upstream) => {
      const chunks = [];
      upstream.on('data', (chunk) => chunks.push(chunk));
      upstream.on('error', reject);
      upstream.on('end', () => {
        const responseHeaders = {};
        for (const [key, value] of Object.entries(upstream.headers)) {
          if (key.toLowerCase() === 'set-cookie') continue;
          responseHeaders[key] = Array.isArray(value) ? value.join(', ') : value;
        }
        resolve({
          status: upstream.statusCode || 0,
          statusText: upstream.statusMessage || '',
          headers: responseHeaders,
          setCookies: upstream.headers['set-cookie'] || [],
          location: upstream.headers.location || null,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`délai d'attente dépassé (${Math.round(timeoutMs / 1000)} s)`));
    });
    req.on('error', reject);
    if (body && body.length) req.write(body);
    req.end();
  });
}

async function requestWithRetry(urlStr, method, headers, body) {
  let lastError;
  for (let attempt = 1; attempt <= PROXY_ATTEMPTS; attempt += 1) {
    try {
      return await requestOnce(urlStr, method, headers, body, PROXY_TIMEOUT_MS);
    } catch (err) {
      lastError = err;
      if (attempt < PROXY_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
      }
    }
  }
  throw lastError;
}

// --- Relais vers Pronote ------------------------------------------------------
async function handleProxy(req, res, targetParam, sid) {
  let targetUrl;
  try {
    targetUrl = new URL(String(targetParam || ''));
  } catch (_) {
    sendJson(res, 400, { error: 'URL cible invalide' });
    return;
  }
  if (targetUrl.protocol !== 'https:' && targetUrl.protocol !== 'http:') {
    sendJson(res, 400, { error: 'Seuls http et https sont autorisés' });
    return;
  }
  if (!isAllowedHost(targetUrl.hostname)) {
    sendJson(res, 403, { error: 'Hôte non autorisé pour le relais' });
    return;
  }

  let method = String(req.headers['x-ardoise-method'] || 'GET').toUpperCase();
  const redirectMode = req.headers['x-ardoise-redirect'] === 'manual' ? 'manual' : 'follow';
  let appCookies = '';
  try { appCookies = decodeURIComponent(String(req.headers['x-ardoise-cookie'] || '')); } catch (_) { appCookies = ''; }
  let extraHeaders = {};
  try { extraHeaders = JSON.parse(decodeURIComponent(String(req.headers['x-ardoise-headers'] || '%7B%7D'))); } catch (_) { extraHeaders = {}; }

  let body;
  try { body = await readBody(req); } catch (err) {
    sendJson(res, 413, { error: err.message || 'Corps trop volumineux' });
    return;
  }

  const skip = new Set([
    'host', 'content-length', 'connection', 'origin', 'referer', 'cookie', 'accept-encoding',
    'content-type', 'transfer-encoding', 'x-ardoise-method', 'x-ardoise-cookie',
    'x-ardoise-headers', 'x-ardoise-redirect', 'sec-fetch-mode', 'sec-fetch-site', 'sec-fetch-dest',
  ]);
  const headers = {};
  for (const key of Object.keys(extraHeaders || {})) {
    const value = extraHeaders[key];
    if (value === undefined || value === null) continue;
    if (skip.has(key.toLowerCase())) continue;
    headers[key] = String(value);
  }

  const appCookieHost = targetUrl.hostname;
  let currentUrl = targetUrl.href;
  let currentMethod = method;
  let currentBody = body.length ? body : undefined;
  let response;
  let hops = 0;

  try {
    for (;;) {
      if (!isAllowedHost(new URL(currentUrl).hostname)) {
        throw new Error(`hôte non autorisé : ${new URL(currentUrl).hostname}`);
      }
      const h = { ...headers };
      const cookie = cookieHeaderFor(sid, currentUrl, appCookies, appCookieHost);
      if (cookie) h['Cookie'] = cookie;

      response = await requestWithRetry(
        currentUrl,
        currentMethod,
        h,
        (currentMethod === 'GET' || currentMethod === 'HEAD') ? undefined : currentBody,
      );

      storeCookies(sid, currentUrl, response.setCookies);

      const location = response.location;
      const isRedirect = [301, 302, 303, 307, 308].includes(response.status) && location;
      if (redirectMode === 'follow' && isRedirect && hops < 10) {
        hops += 1;
        if ([301, 302, 303].includes(response.status) && currentMethod !== 'GET' && currentMethod !== 'HEAD') {
          currentMethod = 'GET';
          currentBody = undefined;
          for (const k of Object.keys(headers)) if (k.toLowerCase() === 'content-type') delete headers[k];
        }
        currentUrl = new URL(location, currentUrl).href;
        continue;
      }
      break;
    }

    sendJson(res, 200, {
      status: response.status,
      statusText: response.statusText,
      url: currentUrl,
      headers: response.headers,
      body: response.body.toString('utf8'),
    });
  } catch (err) {
    sendJson(res, 502, { error: `Pronote injoignable depuis le PC (${PROXY_ATTEMPTS} tentatives) : ${err && err.message ? err.message : err}` });
  }
}

function isAdmin(req) {
  if (!ADMIN_TOKEN) return false;
  const given = Buffer.from(readCookie(req, 'jfs_admin'));
  const expected = Buffer.from(ADMIN_TOKEN);
  return given.length === expected.length && timingSafeEqual(given, expected);
}

function setAdminCookie(req, res) {
  const secure = /https/i.test(String(req.headers['x-forwarded-proto'] || '')) ? '; Secure' : '';
  res.setHeader('Set-Cookie', `jfs_admin=${ADMIN_TOKEN}; Path=/; HttpOnly; SameSite=Strict; Max-Age=43200${secure}`);
}

function parseMultipart(req) {
  return new Promise((resolve, reject) => {
    let busboy;
    try { busboy = require('busboy'); } catch (_) { reject(new Error('Module d’envoi indisponible.')); return; }
    const bb = busboy({ headers: req.headers, limits: { files: 1, fileSize: fiches.MAX_FILE_BYTES, fields: 20 } });
    const fields = {};
    let file = null;
    let tooBig = false;
    bb.on('file', (name, stream, info) => {
      const chunks = [];
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('limit', () => { tooBig = true; });
      stream.on('end', () => {
        if (!tooBig && chunks.length) {
          file = { filename: info.filename, mime: info.mimeType, buffer: Buffer.concat(chunks) };
        }
      });
    });
    bb.on('field', (name, value) => { fields[name] = value; });
    bb.on('close', () => {
      if (tooBig) reject(new Error('Fichier trop volumineux (max 2,5 Mo).'));
      else resolve({ fields, file });
    });
    bb.on('error', reject);
    req.pipe(bb);
  });
}

function formatSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} Ko`;
  return `${(n / (1024 * 1024)).toFixed(1)} Mo`;
}

async function getAppIcon() {
  if (!statsClient) return null;
  try {
    const svg = await statsClient.get(APP_ICON_REDIS_KEY);
    return svg || '';
  } catch (_) {
    return '';
  }
}

async function setAppIconFromAdmin(req) {
  if (!isAdmin(req)) return '';
  // Parse multipart form data
  let fields = {};
  let file = null;
  try { const form = await parseMultipart(req); fields = form.fields; file = form.file; } catch (_) { return ''; }
  if (!file || !file.buffer) return '';
  try {
    const svgText = file.buffer.toString('utf8'); // texte brut du SVG
    await statsClient.set(APP_ICON_REDIS_KEY, svgText);
    return svgText;
  } catch (_) {
    return '';
  }
}

async function adminFichesPage(error) {
  const extraStyle = `
    .panel{background:#171a21;border:1px solid #262b36;border-radius:14px;padding:16px;margin-bottom:16px}
    .panel h2{font-size:1rem;margin:0 0 12px}
    .row{display:flex;flex-wrap:wrap;gap:10px}.row>*{flex:1 1 180px}
    input,select{width:100%;padding:11px;border-radius:10px;border:1px solid #2c3240;background:#0f1115;color:#fff;font-size:.95rem}
    label{display:block;font-size:.78rem;color:#98a2b3;margin:0 0 6px}
    button{padding:11px 14px;border:0;border-radius:10px;background:#00ae42;color:#fff;font-weight:700;cursor:pointer}
    button.danger{background:#3b1d22;color:#ff8a8a;border:1px solid #5a2a32;padding:7px 10px;font-size:.78rem}
    .inline{display:inline}.tree-subject{margin:18px 0 8px;font-size:1rem;font-weight:700;display:flex;align-items:center;gap:10px}
    .tree-chapter{margin:10px 0 6px;font-size:.9rem;font-weight:600;color:#c8d0dc;display:flex;align-items:center;gap:10px}
    .sheet{display:flex;align-items:center;gap:10px;justify-content:space-between;background:#0f1115;border:1px solid #232833;border-radius:10px;padding:9px 12px;margin:6px 0}
    .sheet a{color:#00d26a;font-weight:600;text-decoration:none}
    .muted{color:#98a2b3;font-size:.8rem}
    .notice{padding:10px 12px;border-radius:10px;margin-bottom:14px;font-size:.88rem}
    .notice.ok{background:#0d2a1a;color:#7ff0b0;border:1px solid #1d5137}
    .notice.err{background:#2a1216;color:#ffb3b3;border:1px solid #51202a}
    .top{display:flex;justify-content:space-between;align-items:center;gap:10px;margin-bottom:18px}
    .top a{color:#00d26a;font-weight:700;text-decoration:none;font-size:.85rem}
  `;
  if (!statsClient) {
    return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fiches - just for school</title><style>${adminStyle}${extraStyle}</style></head><body><h1>Fiches de révision</h1><p class="sub">Stockage indisponible pour le moment.</p></body></html>`;
  }

  let tree = [];
  try { tree = await fiches.getTree(statsClient); } catch (_) {}
  const subjectOptions = tree.map((s) => `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)}</option>`).join('');
  const chapterOptions = tree.flatMap((s) => s.chapters.map((c) => `<option value="${escapeHtml(c.id)}" data-subject="${escapeHtml(s.id)}">${escapeHtml(s.name)} — ${escapeHtml(c.name)}</option>`)).join('');

  const subjectSelect = (id) => `<select id="${id}" name="subjectId" required><option value="">Choisir une matière…</option>${subjectOptions}</select>`;
  const chapterSelect = (id) => `<select id="${id}" name="chapterId" required><option value="">Choisir un chapitre…</option>${chapterOptions}</select>`;

  const treeHtml = tree.length ? tree.map((subject) => `
    <div class="tree-subject">
      <span>${escapeHtml(subject.name)}</span>
      <form class="inline" method="post" action="/__admin/fiches" onsubmit="return confirm('Supprimer cette matière et tout son contenu ?')">
        <input type="hidden" name="action" value="delete-subject"><input type="hidden" name="id" value="${escapeHtml(subject.id)}">
        <button class="danger" type="submit">Supprimer</button>
      </form>
    </div>
    ${subject.chapters.length ? subject.chapters.map((chapter) => `
      <div class="tree-chapter">
        <span>${escapeHtml(chapter.name)}</span>
        <form class="inline" method="post" action="/__admin/fiches" onsubmit="return confirm('Supprimer ce chapitre et ses fiches ?')">
          <input type="hidden" name="action" value="delete-chapter"><input type="hidden" name="id" value="${escapeHtml(chapter.id)}">
          <button class="danger" type="submit">Supprimer</button>
        </form>
      </div>
      ${chapter.sheets.length ? chapter.sheets.map((sheet) => `
        <div class="sheet">
          <div><a href="/__fiches/file/${escapeHtml(sheet.id)}" target="_blank" rel="noopener">${escapeHtml(sheet.title)}</a>
          <div class="muted">${escapeHtml(sheet.filename)} · ${formatSize(sheet.size)}</div></div>
          <form class="inline" method="post" action="/__admin/fiches" onsubmit="return confirm('Supprimer cette fiche ?')">
            <input type="hidden" name="action" value="delete-sheet"><input type="hidden" name="id" value="${escapeHtml(sheet.id)}">
            <button class="danger" type="submit">Supprimer</button>
          </form>
        </div>`).join('') : '<p class="muted">Aucune fiche dans ce chapitre.</p>'}
    `).join('') : '<p class="muted">Aucun chapitre.</p>'}
  `).join('') : '<p class="muted">Aucune matière pour le moment.</p>';

  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fiches - just for school</title><style>${adminStyle}${extraStyle}</style></head><body>
  <div class="top"><div><h1>Fiches de révision</h1><p class="sub">Matières → chapitres → fiches · BETA côté élève</p></div><a href="/__admin">← Statistiques</a></div>
  ${error ? `<div class="notice err">${escapeHtml(error)}</div>` : ''}
  <div class="panel"><h2>Ajouter une matière</h2>
    <form method="post" action="/__admin/fiches"><input type="hidden" name="action" value="add-subject">
      <label>Nom de la matière</label><div class="row"><input name="name" required placeholder="Mathématiques"><button type="submit">Ajouter</button></div>
    </form>
  </div>
  <div class="panel"><h2>Ajouter un chapitre</h2>
    <form method="post" action="/__admin/fiches"><input type="hidden" name="action" value="add-chapter">
      <div class="row"><div><label>Matière</label>${subjectSelect('chap-subject')}</div><div><label>Nom du chapitre</label><input name="name" required placeholder="Théorème de Pythagore"></div><button type="submit">Ajouter</button></div>
    </form>
  </div>
  <div class="panel"><h2>Ajouter une fiche</h2>
    <form method="post" action="/__admin/fiches" enctype="multipart/form-data">
      <input type="hidden" name="action" value="upload">
      <div class="row"><div><label>Matière</label>${subjectSelect('up-subject')}</div><div><label>Chapitre</label>${chapterSelect('up-chapter')}</div></div>
      <div class="row" style="margin-top:10px"><div><label>Titre de la fiche</label><input name="title" required placeholder="Fiche de révision"></div><div><label>Fichier (max 2,5 Mo)</label><input type="file" name="file" required accept=".pdf,.png,.jpg,.jpeg,.webp,.gif,.txt,.md,.docx,.pptx,.xlsx"></div><button type="submit">Envoyer</button></div>
      <p class="muted">Formats : PDF, images, TXT, MD, DOCX, PPTX, XLSX.</p>
    </form>
  </div>
  <div class="panel"><h2>Contenu</h2>${treeHtml}</div>
  <script>
    (function(){
      var subject = document.getElementById('up-subject');
      var chapter = document.getElementById('up-chapter');
      if (!subject || !chapter) return;
      function filter(){
        var value = subject.value;
        Array.prototype.forEach.call(chapter.options, function(option){
          if (!option.value) return;
          var show = option.getAttribute('data-subject') === value;
          option.hidden = !show;
        });
        var current = chapter.options[chapter.selectedIndex];
        if (current && current.hidden) chapter.value = '';
      }
      subject.addEventListener('change', filter);
      filter();
    })();
  </script>
  </body></html>`;
}


const server = http.createServer(async (req, res) => {
  // Sonde de santé Render : doit répondre sans authentification.
  if ((req.url || '').split('?')[0] === '/__health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end('{"ok":true}');
    return;
  }
  if (appUser && appPass) {
    const [scheme, creds] = String(req.headers.authorization || '').split(' ');
    const expected = Buffer.from(`${appUser}:${appPass}`).toString('base64');
    if (scheme !== 'Basic' || creds !== expected) {
      res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="just for school"' });
      res.end('Authentification requise');
      return;
    }
  }
  let parsed;
  try {
    parsed = new URL(req.url, `http://${req.headers.host || '127.0.0.1'}`);
  } catch (_) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Requête invalide');
    return;
  }

  if (parsed.pathname === '/__admin') {
    if (!ADMIN_KEY) { res.writeHead(404); res.end('Introuvable'); return; }
    if (req.method === 'GET') {
      sendHtml(res, 200, isAdmin(req) ? await adminDashboard() : adminForm(false));
      return;
    }
    if (req.method === 'POST') {
      let bodyText = '';
      try { bodyText = (await readBody(req, 4096)).toString('utf8'); } catch (_) {}
      const key = new URLSearchParams(bodyText).get('key') || '';
      const given = Buffer.from(key);
      const expected = Buffer.from(ADMIN_KEY);
      const ok = given.length === expected.length && timingSafeEqual(given, expected);
      if (!ok) { sendHtml(res, 401, adminForm(true)); return; }
      setAdminCookie(req, res);
      res.writeHead(303, { Location: '/__admin' });
      res.end();
      return;
    }
    res.writeHead(405); res.end('Méthode non autorisée');
    return;
  }

  if (parsed.pathname === '/__admin/fiches') {
    if (!isAdmin(req)) { res.writeHead(303, { Location: '/__admin' }); res.end(); return; }
    if (req.method === 'GET') {
      sendHtml(res, 200, await adminFichesPage(''));
      return;
    }
    if (req.method === 'POST') {
      if (!statsClient) {
        sendHtml(res, 503, await adminFichesPage('Stockage indisponible pour le moment.'));
        return;
      }
      try {
        const type = String(req.headers['content-type'] || '');
        let action = '';
        let fields = {};
        let file = null;
        if (type.includes('multipart/form-data')) {
          const form = await parseMultipart(req);
          fields = form.fields;
          file = form.file;
          action = 'upload';
        } else {
          const params = new URLSearchParams((await readBody(req, 100000)).toString('utf8'));
          params.forEach((value, key) => { fields[key] = value; });
          action = fields.action || '';
        }
        if (action === 'add-subject') {
          await fiches.addSubject(statsClient, fields.name);
        } else if (action === 'add-chapter') {
          await fiches.addChapter(statsClient, fields.subjectId, fields.name);
        } else if (action === 'delete-subject') {
          await fiches.deleteSubject(statsClient, fields.id);
        } else if (action === 'delete-chapter') {
          await fiches.deleteChapter(statsClient, fields.id);
        } else if (action === 'delete-sheet') {
          await fiches.deleteSheet(statsClient, fields.id);
        } else if (action === 'upload') {
          if (!file) throw new Error('Aucun fichier reçu.');
          await fiches.addSheet(statsClient, {
            subjectId: fields.subjectId,
            chapterId: fields.chapterId,
            title: fields.title,
            filename: file.filename,
            buffer: file.buffer,
          });
        } else {
          throw new Error('Action inconnue.');
        }
        res.writeHead(303, { Location: '/__admin/fiches' });
        res.end();
      } catch (err) {
        sendHtml(res, 400, await adminFichesPage(err.message || 'Erreur inconnue.'));
      }
      return;
    }
    res.writeHead(405); res.end('Méthode non autorisée');
    return;
  }

  // icône de l'application
  if (parsed.pathname === '/__app-icon') {
    try {
      const svg = await getAppIcon();
      res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8' });
      res.end(svg);
    } catch (_) {
      res.writeHead(500); res.end('Erreur');
    }
    return;
  }

  if (parsed.pathname === '/__admin/icon') {
    if (!isAdmin(req)) { res.writeHead(303, { Location: '/__admin' }); res.end(); return; }
    const svgBase64 = await setAppIconFromAdmin(req);
    // After uploading, redirect back to admin dashboard
    res.writeHead(303, { Location: '/__admin' });
    res.end();
    return;
  }

  if (parsed.pathname === '/__fiches') {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    if (!statsClient) { sendJson(res, 503, { error: 'Fiches indisponibles pour le moment.' }); return; }
    try {
      sendJson(res, 200, { subjects: await fiches.getTree(statsClient) });
    } catch (err) {
      console.log(`[fiches] lecture impossible : ${err.message}`);
      sendJson(res, 500, { error: 'Erreur de chargement des fiches.' });
    }
    return;
  }

  if (parsed.pathname.startsWith('/__fiches/file/')) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }
    if (!statsClient) { sendJson(res, 503, { error: 'Fiches indisponibles.' }); return; }
    const fileId = parsed.pathname.slice('/__fiches/file/'.length);
    try {
      const file = await fiches.getFile(statsClient, fileId);
      if (!file) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Fiche introuvable'); return; }
      const inline = /^application\/pdf/.test(file.meta.mime) || /^image\//.test(file.meta.mime);
      res.writeHead(200, {
        'Content-Type': file.meta.mime || 'application/octet-stream',
        'Content-Length': file.buffer.length,
        'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(file.meta.filename || 'fiche')}`,
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(file.buffer);
    } catch (err) {
      console.log(`[fiches] fichier impossible : ${err.message}`);
      sendJson(res, 500, { error: 'Erreur de lecture du fichier.' });
    }
    return;
  }

  if (parsed.pathname === '/__preview-shim.js') {
    fs.readFile(shimFile, (err, data) => {
      if (err) { res.writeHead(500); res.end('Shim introuvable'); return; }
      res.writeHead(200, { 'Content-Type': mime['.js'], 'Cache-Control': 'no-store' });
      res.end(data);
    });
    return;
  }

  if (parsed.pathname === '/__pronote_proxy') {
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'Méthode non autorisée' });
      return;
    }
    let sid = readCookie(req, 'jfs_sid');
    if (!/^[a-f0-9]{32}$/.test(sid)) {
      sid = randomBytes(16).toString('hex');
      res.setHeader('Set-Cookie', `jfs_sid=${sid}; Path=/; HttpOnly; SameSite=Lax; Max-Age=2592000`);
    }
    pruneJars();
    await handleProxy(req, res, parsed.searchParams.get('url'), sid);
    return;
  }

  if (parsed.pathname === '/__pronote_auth') {
    if (req.method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Méthode non autorisée' });
      return;
    }
    let payload;
    try {
      payload = JSON.parse((await readBody(req)).toString('utf8'));
    } catch (_) {
      console.log(`[${new Date().toISOString()}] [PRONOTE:request] corps JSON invalide`);
      sendJson(res, 400, { ok: false, code: 'BAD_REQUEST', message: 'Requête invalide.' });
      return;
    }
    const missingFields = ['url', 'username', 'password'].filter((key) => !payload || !payload[key]);
    if (missingFields.length) {
      console.log(`[${new Date().toISOString()}] [PRONOTE:request] champs absents : ${missingFields.join(', ')} (valeurs jamais journalisées)`);
      sendJson(res, 400, { ok: false, code: 'MISSING_FIELDS', message: 'URL, identifiant et mot de passe sont obligatoires.' });
      return;
    }
    try {
      const result = await login(payload, (line) => console.log(line));
      recordLogin(result.username).catch(() => {});
      sendJson(res, 200, {
        ok: true,
        session: serializeSession(result.session),
        username: result.username,
        mode: result.mode,
      });
    } catch (err) {
      const detail = describeError(err);
      sendJson(res, detail.httpStatus, {
        ok: false,
        code: detail.code,
        message: detail.message,
        detail: detail.detail,
        name: detail.name,
      });
    }
    return;
  }

  let pathname;
  try {
    pathname = decodeURIComponent(parsed.pathname);
  } catch (_) {
    res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Requête invalide');
    return;
  }

  const relative = pathname === '/' ? '/index.html' : pathname;
  const target = path.resolve(root, `.${relative}`);
  if (target !== root && !target.startsWith(root + path.sep)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Accès refusé');
    return;
  }

  fs.stat(target, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Fichier introuvable');
      return;
    }

    // index.html : on injecte le shim de prévisualisation (jamais dans le fichier sur disque).
    if (relative === '/index.html') {
      fs.readFile(target, 'utf8', (readErr, html) => {
        if (readErr) { res.writeHead(500); res.end('Erreur de lecture'); return; }
        const injected = html.replace('</head>', '<script src="/__preview-shim.js"></script></head>');
        res.writeHead(200, { 'Content-Type': mime['.html'], 'Cache-Control': 'no-store' });
        res.end(injected);
      });
      return;
    }

    res.writeHead(200, {
      'Content-Type': mime[path.extname(target).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    fs.createReadStream(target).pipe(res);
  });
});

server.listen(port, host, () => {
  initStats();
  initAppIcon();
  console.log(`just for school — serveur web : http://${host}:${port}`);
  console.log('Relais Pronote actif (/__pronote_proxy) pour contourner le CORS du navigateur.');
  console.log('Connexion PRONOTE côté serveur active (/__pronote_auth), logs détaillés dans cette console.');
  console.log('Ctrl+C pour arrêter.');
});
