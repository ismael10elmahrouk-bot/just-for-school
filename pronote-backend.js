// Authentification PRONOTE côté serveur (utilisée par l'aperçu PC et le script de test).
// Aucune dépendance à l'interface : on utilise directement la bibliothèque Pawnote.
// Le mot de passe n'est jamais journalisé, ni renvoyé au navigateur.

const fs = require('node:fs');
const http = require('node:http');
const https = require('node:https');
const path = require('node:path');
const Module = require('node:module');
const { createHash, randomUUID } = require('node:crypto');

// Pawnote 1.6.2 n'expose pas publiquement les primitives ENT/CAS. On charge le
// même dist que `require('pawnote')` en ajoutant uniquement des exports internes
// à la fin du module : aucun fichier de node_modules n'est modifié.
function loadPawnote() {
  const file = require.resolve('pawnote');
  const source = fs.readFileSync(file, 'utf8');
  const patched = source + '\nexports.__internals = { j, ae, re, J, oe, Ae, Ce, ve, i };\n';
  const loaded = new Module(file, module);
  loaded.filename = file;
  loaded.paths = Module._nodeModulePaths(path.dirname(file));
  loaded._compile(patched, file);
  return loaded.exports;
}

const pawnote = loadPawnote();
const {
  AccountKind,
  BadCredentialsError,
  RateLimitedError,
  SuspendedIPError,
  AccountDisabledError,
  AccessDeniedError,
  AuthenticateError,
  BusyPageError,
  PageUnavailableError,
  ServerSideError,
  SessionExpiredError,
  createSessionHandle,
  cleanURL,
  instance,
  loginCredentials,
  clearPresenceInterval,
} = pawnote;
const internals = pawnote.__internals;

const MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 PRONOTE Mobile APP Version/2.0.11';

const ERROR_MAP = new Map([
  [BadCredentialsError, { code: 'BAD_CREDENTIALS', httpStatus: 401, message: 'Identifiant ou mot de passe incorrect.' }],
  [RateLimitedError, { code: 'RATE_LIMITED', httpStatus: 429, message: 'Trop de tentatives. Patientez quelques minutes avant de réessayer.' }],
  [SuspendedIPError, { code: 'IP_SUSPENDED', httpStatus: 429, message: 'Adresse IP temporairement suspendue par Pronote. Réessayez plus tard.' }],
  [AccountDisabledError, { code: 'ACCOUNT_DISABLED', httpStatus: 403, message: 'Ce compte Pronote est désactivé.' }],
  [AccessDeniedError, { code: 'ACCESS_DENIED', httpStatus: 403, message: 'Accès refusé par l’établissement.' }],
  [AuthenticateError, { code: 'EXTRA_SECURITY', httpStatus: 403, message: 'Pronote demande une validation de sécurité supplémentaire (double authentification ou changement de mot de passe) depuis le site officiel.' }],
  [BusyPageError, { code: 'SERVER_BUSY', httpStatus: 502, message: 'Le serveur Pronote est momentanément indisponible ou surchargé.' }],
  [PageUnavailableError, { code: 'SERVER_BUSY', httpStatus: 502, message: 'Le serveur Pronote est momentanément indisponible ou surchargé.' }],
  [ServerSideError, { code: 'SERVER_ERROR', httpStatus: 502, message: 'Pronote a renvoyé une erreur interne.' }],
  [SessionExpiredError, { code: 'SESSION_EXPIRED', httpStatus: 401, message: 'La session Pronote a expiré. Veuillez vous reconnecter.' }],
]);

function describeError(err) {
  if (!err) return { name: 'Error', code: 'UNKNOWN', httpStatus: 500, message: 'Erreur inconnue.', detail: 'Erreur inconnue.' };
  // Erreur déjà normalisée par ce module.
  if (err.code && err.detail && typeof err.httpStatus === 'number') {
    return {
      name: err.name || err.code,
      code: err.code,
      httpStatus: err.httpStatus,
      message: err.message,
      detail: err.detail,
    };
  }
  const name = err.name || 'Error';
  const rawMessage = err.message || '';
  let mapped = null;
  for (const [klass, value] of ERROR_MAP) {
    if (err instanceof klass) { mapped = value; break; }
  }
  if (!mapped) {
    const text = rawMessage.toLowerCase();
    if (/url|invalid|clean/.test(text)) mapped = { code: 'BAD_URL', httpStatus: 400, message: 'URL Pronote invalide.' };
    else if (/timeout|timed out|délai|socket|network|connect|fetch failed/.test(text)) mapped = { code: 'NETWORK', httpStatus: 502, message: 'Pronote est injoignable depuis le PC (réseau ou délai dépassé).' };
    else mapped = { code: 'LOGIN_FAILED', httpStatus: 401, message: rawMessage || 'Connexion Pronote refusée.' };
  }
  return {
    name,
    code: mapped.code,
    httpStatus: mapped.httpStatus,
    message: mapped.message,
    detail: `${name}: ${rawMessage || '(sans message)'}`,
  };
}

function logStep(log, step, message, extra) {
  const safeExtra = extra && typeof extra === 'object'
    ? ' ' + JSON.stringify(extra)
    : extra ? ` ${extra}` : '';
  log(`[${new Date().toISOString()}] [PRONOTE:${step}] ${message}${safeExtra}`);
}

function safeUrl(url) {
  try {
    const u = url instanceof URL ? url : new URL(String(url));
    return `${u.host}${u.pathname}`;
  } catch (_) {
    return '(URL illisible)';
  }
}

// --- Requêtes HTTP natives : délai long et relances, comme le proxy de l'aperçu.
const FETCH_TIMEOUT_MS = 25000;
const FETCH_ATTEMPTS = 3;

function requestOnce(url, method, headers, body) {
  return new Promise((resolve, reject) => {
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
    req.setTimeout(FETCH_TIMEOUT_MS, () => {
      req.destroy(new Error(`délai d'attente dépassé (${FETCH_TIMEOUT_MS / 1000} s)`));
    });
    req.on('error', reject);
    if (body && body.length) req.write(body);
    req.end();
  });
}

async function requestWithRetry(url, method, headers, body) {
  let lastError;
  for (let attempt = 1; attempt <= FETCH_ATTEMPTS; attempt += 1) {
    try {
      return await requestOnce(url, method, headers, body);
    } catch (err) {
      lastError = err;
      if (attempt < FETCH_ATTEMPTS) await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
  throw lastError;
}

function storeCookies(jar, url, setCookies) {
  if (!setCookies || !setCookies.length) return;
  let host;
  try { host = new URL(url).hostname; } catch (_) { return; }
  let cookies = jar.get(host);
  if (!cookies) { cookies = new Map(); jar.set(host, cookies); }
  for (const sc of setCookies) {
    const first = String(sc).split(';')[0];
    const eq = first.indexOf('=');
    if (eq <= 0) continue;
    const name = first.slice(0, eq).trim();
    const value = first.slice(eq + 1).trim();
    const lower = String(sc).toLowerCase();
    if (/max-age=0\b/.test(lower) || /max-age=-\d+/.test(lower)) { cookies.delete(name); continue; }
    const exp = /expires=([^;]+)/i.exec(String(sc));
    if (exp) {
      const t = Date.parse(exp[1]);
      if (!Number.isNaN(t) && t < Date.now()) { cookies.delete(name); continue; }
    }
    cookies.set(name, value);
  }
}

function cookieHeader(jar, url) {
  let host;
  try { host = new URL(url).hostname; } catch (_) { return ''; }
  const cookies = jar.get(host);
  if (!cookies) return '';
  return [...cookies].map(([k, v]) => `${k}=${v}`).join('; ');
}

function entRedirectError(from, to) {
  const err = new Error('Redirection ENT/CAS détectée : connecte-toi d’abord au portail de ton établissement.');
  err.name = 'ENTRedirectError';
  err.code = 'ENT_REDIRECT';
  err.httpStatus = 400;
  err.detail = `redirection hors de Pronote : ${safeUrl(from)} -> ${safeUrl(to)} (${new URL(to).host})`;
  return err;
}

function casError(code, httpStatus, message, detail) {
  const err = new Error(message);
  Object.assign(err, {
    name: code,
    code,
    httpStatus,
    detail: detail || `${code}: ${message}`,
  });
  return err;
}

// Pronote 2026.2.9 écrit `Start({...});}catch` alors que Pawnote cherche
// `Start({...})}catch`. On normalise ce motif avant de lire le JSON.
function parseStartFromPage(text) {
  const compat = String(text).replace(/\)\s*;\s*\}\s*catch/g, ')}catch');
  const compact = compat.replace(/ /g, '').replace(/\n/g, '');
  const match = /Start\((\{.*?\})\)\}catch/.exec(compact);
  if (!match) return null;
  try {
    return JSON.parse(match[1]);
  } catch (_) {
    return null;
  }
}

function parsePronoteVersion(text) {
  const match = />PRONOTE\s+(\d+\.\d+\.\d+)/i.exec(String(text));
  return match ? match[1].split('.').map(Number) : null;
}

function extractLoginAction(text) {
  const match = /"loginAction"\s*:\s*"([^"]+)"/.exec(String(text));
  if (!match) return null;
  try {
    return JSON.parse(`"${match[1]}"`);
  } catch (_) {
    return match[1].replace(/\\\//g, '/').replace(/\\"/g, '"');
  }
}

function casRequiresMfa(text) {
  // On ne signale qu'un véritable formulaire de second facteur, pas une simple
  // mention « double authentification » dans une page d'aide.
  return /name\s*=\s*["'](?:otp|totp|code|authn_code)["']/i.test(text)
    || /type\s*=\s*["'](?:tel|number)["'][^>]*name\s*=\s*["'][^"']*(?:otp|code|token)/i.test(text)
    || /\b(?:multi[- ]?factor|mfa|authentification à deux facteurs)\b/i.test(text);
}

function casCredentialsRejected(text) {
  return /(?:identifiant|nom d'utilisateur|username|email).{0,80}(?:incorrect|invalide|introuvable)|(?:mot de passe|password).{0,80}(?:incorrect|invalide|erroné)|invalid.*(?:credential|username|password)/i.test(text);
}

/**
 * Fetcher Pawnote instrumenté : chaque requête est journalisée sans secret.
 * Détecte les redirections ENT/CAS et les réponses de double authentification.
 */
function createLoggedFetcher(log) {
  const jar = new Map();
  let twoFactorSeen = false;
  let rateLimitSeen = false;

  return async (request) => {
    let current;
    try {
      current = new URL(request.url instanceof URL ? request.url.href : String(request.url));
    } catch (err) {
      const wrapped = new Error('URL de requête Pronote invalide.');
      Object.assign(wrapped, { code: 'BAD_URL', httpStatus: 400, detail: `${err.name}: ${err.message}` });
      throw wrapped;
    }

    const method = String(request.method || 'GET').toUpperCase();
    // L'UA mobile est indispensable : sans lui, les pages ENT/CAS ne contiennent
    // pas le Start(...) attendu par Pawnote.
    const baseHeaders = { 'User-Agent': MOBILE_UA, ...(request.headers || {}) };
    delete baseHeaders['content-length'];
    const body = (method === 'GET' || method === 'HEAD' || request.content === undefined)
      ? undefined
      : Buffer.from(String(request.content));

    let hops = 0;
    for (;;) {
      const headers = { ...baseHeaders };
      const cookie = cookieHeader(jar, current);
      if (cookie) headers.Cookie = cookie;

      let response;
      try {
        response = await requestWithRetry(current, method, headers, body);
      } catch (err) {
        logStep(log, 'http', `échec réseau ${method} ${safeUrl(current)} après ${FETCH_ATTEMPTS} tentatives`, {
          erreur: err && err.message ? err.message : String(err),
        });
        const wrapped = new Error('Pronote est injoignable depuis le PC (réseau ou délai dépassé).');
        Object.assign(wrapped, {
          code: 'NETWORK',
          httpStatus: 502,
          detail: `${err && err.name ? err.name : 'Error'}: ${err && err.message ? err.message : err}`,
        });
        throw wrapped;
      }

      storeCookies(jar, current, response.setCookies);
      const text = response.body.toString('utf8');
      logStep(log, 'http', `${method} ${safeUrl(current)} -> HTTP ${response.status}`, {
        octets: response.body.length,
        ...(response.location ? { redirection: safeUrl(new URL(response.location, current)) } : {}),
      });

      // On cible la clé JSON exacte : les pages Pronote contiennent aussi des
      // URL de FAQ « DoubleAuthentification » sans aucun lien avec une 2FA requise.
      if (/"actionsDoubleAuth"\s*:/i.test(text) && !twoFactorSeen) {
        twoFactorSeen = true;
        const extra = process.env.PRONOTE_DEBUG_2FA
          ? { extraits: (text.match(/.{0,60}"actionsDoubleAuth".{0,120}/gi) || []).slice(0, 3) }
          : undefined;
        logStep(log, '2fa', 'clé actionsDoubleAuth renvoyée par Pronote', extra);
      }
      const rateLimitMatch = /"G"\s*:\s*23|nombre d'erreurs d'authentification/i.exec(text);
      if (rateLimitMatch && !rateLimitSeen) {
        // Faux positif possible : la mention peut figurer dans des données de page
        // normales. On ne signale que si l'erreur est un enveloppe d'erreur.
        const isErrorEnvelope = /"Erreur"\s*:/.test(text) || /AccesMessage/.test(text) || /dépassé le nombre d'erreurs/.test(text);
        if (isErrorEnvelope) {
          rateLimitSeen = true;
          let serverMessage = '';
          try {
            const parsed = JSON.parse(text);
            serverMessage = (parsed.Erreur && parsed.Erreur.Message) || parsed.Message || '';
          } catch (_) {
            serverMessage = (text.match(/"Message"\s*:\s*"([^"]+)"/) || [])[1] || '';
          }
          logStep(log, 'rate-limit', `Pronote signale trop de tentatives (code G:23)${serverMessage ? ` : ${String(serverMessage).replace(/\s+/g, ' ').trim()}` : ''}`);
        } else {
          logStep(log, 'rate-limit', 'mention « nombre d’erreurs d’authentification » dans des données de page (non bloquant)');
        }
      }
      if (/identifiant ou mot de passe incorrect/i.test(text)) {
        logStep(log, 'credentials', 'Pronote a répondu « identifiant ou mot de passe incorrect »');
      }

      const isRedirect = [301, 302, 303, 307, 308].includes(response.status) && Boolean(response.location);
      if (isRedirect) {
        const next = new URL(response.location, current);
        if (next.host !== current.host) {
          logStep(log, 'redirect', `redirection ENT/CAS vers ${next.host}${next.pathname}`);
          throw entRedirectError(current, next);
        }
        if (hops < 5) {
          hops += 1;
          current = next;
          continue;
        }
        logStep(log, 'redirect', 'boucle de redirections locale, arrêt après 5 sauts');
      }

      // Compatibilité Pronote 2026.2.9 : la page renvoie `Start({...});}catch`
      // alors que Pawnote 1.6.2 cherche encore `)}catch`. On normalise uniquement
      // ce motif avant de laisser le parseur lire le Start(...).
      const compat = text.replace(/\)\s*;\s*\}\s*catch/g, ')}catch');
      if (compat !== text) logStep(log, 'compat', 'normalisation de Start(...);}catch pour Pronote 2026.2.9');

      return { status: response.status, content: compat, headers: response.headers };
    }
  };
}

/**
 * Tente une connexion PRONOTE avec identifiant + mot de passe.
 * @param {{url:string, username:string, password:string, navigatorIdentifier?:string}} auth
 * @param {(line:string)=>void} log
 */
async function loginWithPassword(auth, log = () => {}) {
  const username = String(auth.username || '').trim();
  if (!auth.url || !username || !auth.password) {
    logStep(log, 'fields', 'champs obligatoires absents (mot de passe jamais journalisé)');
    const err = new Error('URL, identifiant et mot de passe sont obligatoires.');
    Object.assign(err, {
      name: 'MISSING_FIELDS',
      code: 'MISSING_FIELDS',
      httpStatus: 400,
      detail: 'Champs obligatoires absents (mot de passe jamais journalisé).',
    });
    throw err;
  }

  let base;
  try {
    base = cleanURL(auth.url);
  } catch (err) {
    const detail = describeError(err);
    logStep(log, 'url', `URL invalide : ${detail.detail}`);
    const wrapped = new Error(detail.message);
    Object.assign(wrapped, detail, { name: detail.code });
    throw wrapped;
  }

  const session = createSessionHandle(createLoggedFetcher(log));
  const deviceUUID = randomUUID();
  logStep(log, 'start', `connexion à ${new URL(base).host}, identifiant=${username}, mot de passe masqué`);

  try {
    logStep(log, 'session', 'session PRONOTE créée (clé AES et IV générés localement)');
    const refresh = await loginCredentials(session, {
      url: base,
      kind: AccountKind.STUDENT,
      username,
      password: String(auth.password),
      deviceUUID,
      navigatorIdentifier: auth.navigatorIdentifier,
    });
    const name = session.user && (session.user.name || (session.userResource && session.userResource.name));
    logStep(log, 'success', 'authentification réussie', {
      compte: name || '(nom non fourni)',
      tokenPresent: Boolean(refresh && refresh.token),
    });
    // Le « heartbeat » Pronote est démarré côté navigateur sur la session réhydratée,
    // pas ici : sinon le serveur garderait un intervalle ouvert pour rien.
    return { session, refresh, username };
  } catch (err) {
    const detail = describeError(err);
    logStep(log, 'error', `échec : ${detail.code} — ${detail.detail}`);
    try { clearPresenceInterval(session); } catch (_) {}
    const wrapped = new Error(detail.message);
    Object.assign(wrapped, detail, { name: detail.code, cause: err });
    throw wrapped;
  }
}

/**
 * Connexion via l'ENT fédéré (CAS Keycloak).
 * Le mot de passe sert uniquement au portail ENT ; Pronote reçoit ensuite les
 * jetons techniques `e`/`f` du Start(...) renvoyé par la redirection CAS.
 * @param {{url:string, username:string, password:string, navigatorIdentifier?:string}} auth
 * @param {(line:string)=>void} log
 * @param {object=} preloadedInfo résultat éventuel de `instance()` (évite un appel réseau).
 */
async function loginWithCAS(auth, log = () => {}, preloadedInfo = null) {
  const username = String(auth.username || '').trim();
  if (!auth.url || !username || !auth.password) {
    logStep(log, 'fields', 'champs obligatoires absents (mot de passe jamais journalisé)');
    throw casError('MISSING_FIELDS', 400, 'URL, identifiant et mot de passe sont obligatoires.');
  }

  let base;
  try {
    base = cleanURL(auth.url);
  } catch (err) {
    const detail = describeError(err);
    logStep(log, 'url', `URL invalide : ${detail.detail}`);
    throw casError(detail.code, detail.httpStatus, detail.message, detail.detail);
  }

  const fetcher = createLoggedFetcher(log);
  const info = preloadedInfo || await instance(base, fetcher);
  if (!info || !info.casURL) {
    throw casError('NO_CAS', 400, 'Ce compte n’est pas relié à un ENT/CAS.', `aucune casURL renvoyée pour ${new URL(base).host}`);
  }

  // Jar séparée pour le portail ENT : les cookies Keycloak ne doivent pas être
  // envoyés à Pronote, et inversement.
  const jar = new Map();
  const casRequest = async (target, method = 'GET', headers = {}, body) => {
    const url = target instanceof URL ? target : new URL(String(target));
    const finalHeaders = { 'User-Agent': MOBILE_UA, ...headers };
    const cookie = cookieHeader(jar, url);
    if (cookie) finalHeaders.Cookie = cookie;
    let response;
    try {
      response = await requestWithRetry(url, method, finalHeaders, body);
    } catch (err) {
      logStep(log, 'cas-http', `échec réseau ${method} ${safeUrl(url)}`, { erreur: err && err.message ? err.message : String(err) });
      throw casError('CAS_NETWORK', 502, 'Le portail ENT est injoignable depuis le PC (réseau ou délai dépassé).', `${err && err.name ? err.name : 'Error'}: ${err && err.message ? err.message : err}`);
    }
    storeCookies(jar, url, response.setCookies);
    const text = response.body.toString('utf8');
    logStep(log, 'cas-http', `${method} ${safeUrl(url)} -> HTTP ${response.status}`, {
      octets: response.body.length,
      ...(response.location ? { redirection: safeUrl(new URL(response.location, url)) } : {}),
    });
    return { ...response, text };
  };

  logStep(log, 'cas', 'portail ENT détecté', { hote: safeUrl(info.casURL), service: safeUrl(`${base}/mobile.eleve.html`) });

  const service = `${base}/mobile.eleve.html`;
  const loginURL = new URL(info.casURL.replace(/\/$/, '') + '/login');
  loginURL.searchParams.set('service', service);

  let response = await casRequest(loginURL);
  if (casRequiresMfa(response.text)) {
    throw casError('CAS_MFA', 403, 'Le portail ENT demande une validation supplémentaire (double authentification).');
  }
  const action = extractLoginAction(response.text);
  if (!action) {
    throw casError('CAS_LOGIN_PAGE', 502, 'Le portail ENT n’a pas renvoyé de formulaire de connexion exploitable.', 'loginAction introuvable dans la page CAS');
  }

  const form = new URLSearchParams();
  form.set('username', username);
  form.set('password', String(auth.password));
  form.set('credentialId', '');
  for (const key of ['client_id', 'tab_id', 'session_code', 'execution', 'client_data']) {
    const match = new RegExp(`[?&]${key}=([^&"']+)`).exec(action);
    if (match) form.set(key, decodeURIComponent(match[1]));
  }
  logStep(log, 'cas', 'identifiants envoyés au portail ENT (mot de passe masqué)');

  const actionURL = new URL(action);
  response = await casRequest(actionURL, 'POST', { 'Content-Type': 'application/x-www-form-urlencoded' }, Buffer.from(form.toString()));
  let current = actionURL;
  let text = response.text;

  if (!response.location) {
    if (casRequiresMfa(text)) throw casError('CAS_MFA', 403, 'Le portail ENT demande une validation supplémentaire (double authentification).');
    if (casCredentialsRejected(text)) throw casError('CAS_BAD_CREDENTIALS', 401, 'Identifiant ou mot de passe ENT incorrect.');
    throw casError('CAS_LOGIN_FAILED', 401, 'Le portail ENT a refusé la connexion.', `HTTP ${response.status} sans redirection`);
  }

  for (let hop = 0; hop < 10 && response.location; hop += 1) {
    const next = new URL(response.location, current);
    if (!/^https?:$/.test(next.protocol)) {
      throw casError('CAS_REDIRECT', 400, 'Le portail ENT a renvoyé une redirection inattendue.', `protocole ${next.protocol}`);
    }
    current = next;
    response = await casRequest(current);
    text = response.text;
  }

  if (casRequiresMfa(text)) {
    throw casError('CAS_MFA', 403, 'Le portail ENT demande une validation supplémentaire (double authentification).');
  }

  const start = parseStartFromPage(text);
  const version = parsePronoteVersion(text);
  if (!start || !start.e || !start.f || !version) {
    throw casError('CAS_START_MISSING', 400, 'La session ENT a été acceptée mais Pronote n’a pas renvoyé les données de session attendues.', `Start(e/f)=${Boolean(start && start.e && start.f)}, version=${Boolean(version)}, octets=${Buffer.byteLength(text)}`);
  }
  logStep(log, 'cas', 'session ENT obtenue (jetons techniques masqués)', {
    id: start.h,
    espace: start.a,
    genre: start.g,
    version: version.join('.'),
  });

  const session = createSessionHandle(fetcher);
  session.information = internals.j(start, base, version);
  session.instance = { version };
  session.instance = await internals.ae(session, auth.navigatorIdentifier);

  let identity;
  try {
    identity = await internals.re(session, {
      username: start.e,
      deviceUUID: randomUUID(),
      requestFirstMobileAuthentication: false,
      reuseMobileAuthentication: false,
      requestFromQRCode: false,
      useCAS: true,
    });
  } catch (err) {
    logStep(log, 'ent', `identification ENT refusée : ${describeError(err).code}`);
    throw err;
  }
  logStep(log, 'ent', 'identification Pronote en mode ENT envoyée (pourENT=true)');

  // Le mode ENT chiffre le challenge avec SHA256(f) en hexadécimal majuscule.
  const key = internals.i.default.util.createBuffer(
    createHash('sha256').update(String(start.f)).digest('hex').toUpperCase(),
    'utf8',
  );
  const challenge = internals.J.encrypt(
    internals.i.default.util.createBuffer(String(identity.challenge), 'utf8'),
    key,
    internals.i.default.util.createBuffer(session.information.aesIV),
  );
  let authResponse;
  try {
    authResponse = await internals.oe(session, challenge);
  } catch (err) {
    logStep(log, 'ent', `authentification ENT refusée : ${describeError(err).code}`);
    if (err instanceof BadCredentialsError) {
      throw casError('ENT_CHALLENGE', 401, 'Pronote a refusé le challenge ENT (jetons techniques invalides ou session expirée). Réessaie depuis le portail ENT.');
    }
    throw err;
  }
  logStep(log, 'ent', 'authentification Pronote en mode ENT envoyée', {
    acces: typeof authResponse.Acces === 'number' ? authResponse.Acces : '(absent)',
  });

  if (internals.Ce(authResponse)) {
    throw casError('EXTRA_SECURITY', 403, 'Pronote demande une validation de sécurité supplémentaire depuis le site officiel.');
  }
  if (!authResponse.cle) {
    throw casError('ENT_CHALLENGE', 401, 'Pronote a refusé le challenge ENT.');
  }
  try {
    internals.Ae(session, authResponse, key);
  } catch (err) {
    throw casError('ENT_CHALLENGE', 401, 'Pronote a refusé le challenge ENT (clé de session invalide).');
  }
  let refresh;
  try {
    refresh = await internals.ve(session, authResponse, identity, start.e);
  } catch (err) {
    logStep(log, 'ent', `finalisation ENT refusée : ${describeError(err).code} — ${describeError(err).detail}`);
    throw err;
  }

  const name = session.user && (session.user.name || (session.userResource && session.userResource.name));
  logStep(log, 'success', 'authentification ENT réussie', {
    compte: name || '(nom non fourni)',
    tokenPresent: Boolean(refresh && refresh.token),
  });
  return { session, refresh, username: String(auth.username), mode: 'cas', casURL: info.casURL };
}

/**
 * Point d'entrée unique : `auto` détecte la fédération CAS via `instance()`,
 * sinon `cas` et `password` forcent un des deux chemins.
 */
async function login(auth, log = () => {}) {
  const requested = String(auth.mode || process.env.PRONOTE_MODE || 'auto').toLowerCase();
  if (requested === 'cas' || requested === 'ent') return loginWithCAS(auth, log);
  if (requested === 'password' || requested === 'direct') return loginWithPassword(auth, log);
  if (requested !== 'auto') {
    throw casError('BAD_MODE', 400, 'Mode de connexion inconnu (auto, cas ou password).', `PRONOTE_MODE=${requested}`);
  }

  let info = null;
  try {
    const base = cleanURL(auth.url);
    info = await instance(base, createLoggedFetcher(log));
    logStep(log, 'detect', info.casURL ? 'compte fédéré à un ENT/CAS' : 'compte Pronote local');
  } catch (err) {
    const detail = describeError(err);
    logStep(log, 'detect', `détection ENT impossible : ${detail.code} — aucun essai direct ne sera lancé`);
    // La détection échoue sur infoMobileApp.json : le serveur Pronote est
    // injoignable, un essai direct échouerait de la même façon. On refuse
    // plutôt que de risquer un blocage G:23 inutile sur un compte ENT.
    const wrapped = new Error(detail.message);
    Object.assign(wrapped, detail, { name: detail.code });
    throw wrapped;
  }
  if (info && info.casURL) return loginWithCAS(auth, log, info);
  return loginWithPassword(auth, log);
}

// Le handle Pawnote contient des fonctions (fetcher, queue) : on ne sérialise
// que les données, le front recrée ces fonctions côté navigateur.
// Map/Set/Date sont conservés via des marqueurs : Pawnote utilise notamment
// `userResource.tabs` comme Map (avec .get()), un JSON brut la casserait.
function marked(key, value) {
  // `this[key]` donne la valeur brute : Date.toJSON() a déjà transformé la Date en chaîne avant le replacer.
  const raw = this[key];
  if (raw instanceof Date) return { __pawnoteDate: raw.toISOString() };
  if (raw instanceof Map) return { __pawnoteMap: [...raw.entries()] };
  if (raw instanceof Set) return { __pawnoteSet: [...raw] };
  return value;
}

function serializeSession(session) {
  return JSON.parse(JSON.stringify({
    information: session.information,
    instance: session.instance,
    user: session.user,
    userResource: session.userResource,
  }, marked));
}

module.exports = {
  login,
  loginWithPassword,
  loginWithCAS,
  serializeSession,
  describeError,
  clearPresenceInterval,
  ERROR_MAP,
};
