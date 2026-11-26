/**
 * Vercel Serverless Function — /api/login
 * Proxy hacia el signin de KonnectPro. Recibe {subdomain, login, password},
 * devuelve {token, apiKey, subdomain} para que el frontend los use en /api/report.
 *
 * La API key es propia de cada subdominio: viene fija en el JS del sitio
 * https://<sub>.konnectpro.cl, así que se lee de ahí. El token es nuevo en cada login.
 * La contraseña no se guarda en ningún lado.
 */

export const SUB_RE = /^[a-z0-9-]{1,40}$/;

// "blinatal", "blinatal.konnectpro.cl" o "https://blinatal.konnectpro.cl/" → "blinatal"
export const normalizeSub = s =>
  String(s || '').trim().toLowerCase().replace(/^https?:\/\//, '').split(/[./]/)[0];

export const extractApiKey = js => js.match(/"X-Api-Key","([^"]+)"/i)?.[1] || null;

const keyCache = {}; // ponytail: por instancia de función; si la key rota, se renueva al reiniciar la instancia

async function getApiKey(sub) {
  if (keyCache[sub]) return keyCache[sub];
  const site = `https://${sub}.konnectpro.cl`;
  const html = await (await fetch(site)).text();
  const appJs = html.match(/src="(\/_next\/static\/chunks\/pages\/_app-[^"]+\.js)"/)?.[1];
  if (!appJs) return null;
  const key = extractApiKey(await (await fetch(site + appJs)).text());
  if (key) keyCache[sub] = key;
  return key;
}

const pick = (obj, keys) => {
  for (const k of keys) {
    const v = k.split('.').reduce((o, p) => o?.[p], obj);
    if (typeof v === 'string' && v) return v;
  }
  return null;
};

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const { login, password } = req.body || {};
  const sub = normalizeSub(req.body?.subdomain);
  if (!SUB_RE.test(sub)) {
    return res.status(400).json({ error: 'Subdominio inválido.' });
  }
  if (!login || !password) {
    return res.status(400).json({ error: 'Usuario y contraseña son requeridos.' });
  }

  try {
    const apiKey = await getApiKey(sub);
    if (!apiKey) {
      return res.status(502).json({ error: `No se pudo obtener la API key de ${sub}.konnectpro.cl` });
    }

    const apiRes = await fetch(`https://api-${sub}.konnectgo.cl/api/v2/users/signin?is_system_side=false&locale=es`, {
      method: 'POST',
      headers: {
        'accept':        'application/json',
        'content-type':  'application/json; charset=UTF-8',
        'cache-control': 'no-store',
        'category_type': '1',
        'x-api-key':     apiKey,
      },
      body: JSON.stringify({ user: { login, password } }),
    });

    const text = await apiRes.text();
    let body = {};
    try { body = JSON.parse(text); } catch {}

    // KonnectPro responde 200 con {success:false, message} cuando las credenciales fallan
    if (!apiRes.ok || body.success === false) {
      const msg = pick(body, ['error', 'message', 'errors.0']) || 'Credenciales inválidas.';
      return res.status(apiRes.ok ? 401 : apiRes.status).json({ error: msg });
    }

    const token = (
      pick(body, ['auth_token', 'user.auth_token', 'data.auth_token', 'data.user.auth_token',
                  'body.auth_token', 'body.user.auth_token', 'result.auth_token', 'token']) ||
      apiRes.headers.get('authorization') || ''
    ).replace(/^Bearer\s+/i, '');

    if (!token) {
      // Solo nombres de campos, nunca valores, para ajustar `pick`.
      const shape = o => o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k, shape(v)])) : typeof o;
      return res.status(502).json({ error: 'Login OK pero no se encontró auth_token. Estructura: ' + JSON.stringify(shape(body)).slice(0, 400) });
    }

    res.setHeader('Cache-Control', 'no-store');
    // KonnectPro puede indicar un usuario "cambiado" que su frontend reenvía en cada llamada
    const switchedUserId = apiRes.headers.get('x-switched-user-id') || pick(body, ['switched_user_id', 'data.switched_user_id']);
    return res.status(200).json({ token, apiKey, subdomain: sub, ...(switchedUserId ? { switchedUserId } : {}) });

  } catch (err) {
    return res.status(502).json({ error: 'No se pudo conectar con KonnectPro.', detail: err.message });
  }
}
