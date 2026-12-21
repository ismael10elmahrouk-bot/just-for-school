// Injecté uniquement par serve-www.js dans l'aperçu navigateur (jamais embarqué dans l'APK).
// Redirige les appels fetch vers Pronote via le proxy local /__pronote_proxy,
// pour contourner le CORS du navigateur. Le proxy transmet aussi l'en-tête
// Cookie que l'app pose elle-même (interdit par fetch dans un navigateur).
(function () {
  'use strict';

  // Active le chemin « authentification côté serveur » ajouté au bundle pour
  // l'aperçu PC. Sur Android, ce drapeau n'existe pas : l'APK garde CapacitorHttp.
  window.__PRONOTE_BACKEND__ = true;

  const origFetch = window.fetch.bind(window);
  const PROXY_PATH = '/__pronote_proxy?url=';

  function headersToObject(h) {
    const out = {};
    if (!h) return out;
    if (typeof h.forEach === 'function' && !Array.isArray(h)) {
      h.forEach(function (value, key) { out[String(key).toLowerCase()] = value; });
    } else if (Array.isArray(h)) {
      for (const pair of h) out[String(pair[0]).toLowerCase()] = pair[1];
    } else if (typeof h === 'object') {
      for (const key of Object.keys(h)) out[String(key).toLowerCase()] = h[key];
    }
    return out;
  }

  window.fetch = async function (input, init) {
    init = init || {};

    let rawUrl;
    let requestMethod = init.method;
    let requestHeaders = init.headers;
    let requestBody = init.body;
    if (typeof input === 'string' || input instanceof URL) {
      rawUrl = typeof input === 'string' ? input : input.href;
    } else if (input && typeof input === 'object' && typeof input.url === 'string') {
      rawUrl = input.url;
      requestMethod = requestMethod || input.method;
      requestHeaders = requestHeaders || input.headers;
      // Pawnote passe un objet { url, method, headers, content, redirect } :
      // `content` est le corps de la requête et doit être transmis au proxy.
      if (requestBody === undefined && input.content !== undefined) requestBody = input.content;
      if (requestBody === undefined && input.body) {
        try { requestBody = await input.clone().arrayBuffer(); } catch (_) { requestBody = undefined; }
      }
    } else {
      return origFetch(input, init);
    }

    let target;
    try { target = new URL(rawUrl, location.href); } catch (_) { return origFetch(input, init); }

    // Requêtes locales (fichiers de l'app, proxy lui-même) : comportement normal.
    if (target.origin === location.origin) return origFetch(input, init);
    if (target.protocol !== 'https:' && target.protocol !== 'http:') return origFetch(input, init);

    const method = String(requestMethod || 'GET').toUpperCase();
    const headers = headersToObject(requestHeaders);
    const cookie = headers.cookie || '';
    delete headers.cookie;
    // Le navigateur interdit ces en-têtes en fetch ; le proxy les recevra via X-Ardoise-Headers.
    delete headers.host;
    delete headers['content-length'];

    let proxyResponse;
    try {
      proxyResponse = await origFetch(PROXY_PATH + encodeURIComponent(target.href), {
        method: 'POST',
        headers: {
          'X-Ardoise-Method': method,
          'X-Ardoise-Cookie': encodeURIComponent(cookie),
          'X-Ardoise-Headers': encodeURIComponent(JSON.stringify(headers)),
          'X-Ardoise-Redirect': init.redirect || input.redirect || 'follow',
          'Content-Type': 'application/octet-stream',
        },
        body: (method === 'GET' || method === 'HEAD') ? undefined : requestBody,
      });
    } catch (err) {
      throw new TypeError('Proxy local injoignable : ' + (err && err.message ? err.message : err));
    }

    if (!proxyResponse.ok) {
      let detail = '';
      try { detail = await proxyResponse.text(); } catch (_) {}
      throw new TypeError('Erreur du proxy local (' + proxyResponse.status + ') : ' + detail.slice(0, 300));
    }

    let payload;
    try { payload = await proxyResponse.json(); } catch (_) {
      throw new TypeError('Réponse invalide du proxy local.');
    }
    if (payload.error) throw new TypeError('Proxy local : ' + payload.error);

    const responseHeaders = new Headers();
    const blocked = new Set(['set-cookie', 'content-encoding', 'content-length', 'transfer-encoding', 'connection']);
    for (const key of Object.keys(payload.headers || {})) {
      if (blocked.has(key.toLowerCase())) continue;
      try { responseHeaders.set(key, payload.headers[key]); } catch (_) {}
    }

    const nullBodyStatus = [101, 204, 205, 304];
    const body = nullBodyStatus.indexOf(payload.status) >= 0 ? null : String(payload.body == null ? '' : payload.body);
    return new Response(body, {
      status: payload.status,
      statusText: payload.statusText || '',
      headers: responseHeaders,
    });
  };
})();
