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
const { randomBytes } = require('node:crypto');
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

// --- Serveur HTTP -------------------------------------------------------------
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
  console.log(`just for school — serveur web : http://${host}:${port}`);
  console.log('Relais Pronote actif (/__pronote_proxy) pour contourner le CORS du navigateur.');
  console.log('Connexion PRONOTE côté serveur active (/__pronote_auth), logs détaillés dans cette console.');
  console.log('Ctrl+C pour arrêter.');
});
