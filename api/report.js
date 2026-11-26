/**
 * Vercel Serverless Function — /api/report
 * Ventas por portal (OTA), igual que el filtro "OTA_AGENTS" del reporte 888 en KonnectPro:
 *   1. Lista de OTAs del subdominio:   reports/get_report_filters/888  → gds_agent { id: nombre }
 *   2. Resumen 888 → usuario de integración OTA ("Konnect") y su sucursal.
 *   3. Detalle de Konnect filtrado por cada OTA (gds_agent=id) + uno sin filtro.
 *      Cada OTA = main (ventas) + ota_booked (ventas/devoluciones registradas a la OTA).
 *      Lo del detalle sin filtro que no cae en ninguna OTA = "Venta directa (sin OTA)".
 * Token, API key y subdominio llegan del frontend (obtenidos en /api/login).
 */

import { SUB_RE } from './login.js';

const REPORT_ID = 888;
const DIRECT = 'Venta directa (sin OTA)';
// ponytail: el usuario de integración se identifica por nombre; si otro subdominio lo llama distinto, ajustar
const OTA_USER_RE = /konnect|ticket\s*simply/i; // nombres conocidos del usuario de integración OTA

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const token    = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const apiKey   = req.headers['x-api-key'];
  const sub      = req.headers['x-subdomain'];
  const switched = req.headers['x-switched-user-id'];

  if (!token || !apiKey || !sub) {
    return res.status(401).json({ error: 'Sesión no iniciada.' });
  }
  if (!SUB_RE.test(sub)) {
    return res.status(400).json({ error: 'Subdominio inválido.' });
  }

  const { from_date, to_date } = req.query;
  if (!from_date || !to_date) {
    return res.status(400).json({ error: 'from_date y to_date son requeridos.' });
  }
  const parseDate = s => { const [d, m, y] = s.split('/'); return new Date(`${y}-${m}-${d}`); };
  if ((parseDate(to_date) - parseDate(from_date)) / 864e5 > 10) {
    return res.status(400).json({ error: 'El rango máximo permitido es 10 días.' });
  }

  const api = `https://api-${sub}.konnectgo.cl/api/v2/reports`;
  const headers = {
    'accept':          'application/json',
    'accept-language': 'es-ES,es;q=0.9',
    'authorization':   `Bearer ${token}`,
    'cache-control':   'no-store',
    'category_type':   '1',
    'x-api-key':       apiKey,
    ...(switched ? { 'switched-user-id': String(switched) } : {}),
  };

  const get = async url => {
    const r = await fetch(url, { headers });
    if (r.status === 401) throw Object.assign(new Error('KonnectPro rechazó el token (401). Inicia sesión nuevamente.'), { status: 401 });
    if (!r.ok) throw Object.assign(new Error(`API error ${r.status}`), { status: r.status, detail: (await r.text()).slice(0, 200) });
    return r.json();
  };
  const report = qs => get(`${api}/branch_collection_report/${REPORT_ID}?${qs}`);

  try {
    // 1. OTAs del subdominio + resumen (en paralelo)
    const [filters, summary] = await Promise.all([
      get(`${api}/get_report_filters/${REPORT_ID}?locale=es`),
      report(new URLSearchParams({
        page_limit: '0-1000', date_range: '4', from_date, to_date,
        branch_user: '', date_wise: '2', currency: '', user: '', gds_agent: '-1', locale: 'es',
      })),
    ]);
    const otas = Object.entries(filters?.data?.gds_agent || {}).filter(([id]) => id !== '-1');

    // 2. Usuario de integración OTA en todas las sucursales del resumen
    //    data_body = [[{ body_data: { travel_branch_id, tickets_hash: { userId: {user} } } }], ...]
    const users = [summary?.data?.data_body || []].flat(2)
      .flatMap(b => Object.entries(b?.body_data?.tickets_hash || {})
        .filter(([, t]) => OTA_USER_RE.test(t?.user || ''))
        .map(([uid, t]) => ({ uid, branch: String(b.body_data.travel_branch_id), name: t.user })));

    if (!users.length) {
      return res.status(404).json({ error: 'No hay ventas del usuario de integración OTA (Konnect) en este rango.' });
    }

    const detail = (u, gds) => report(new URLSearchParams({
      more_link: 'true', is_detailed_view: 'true', user_id: u.uid, date_type: '2', date_range: '4',
      from_date, to_date, user: u.branch, branch_user: `${u.branch}:${u.uid}`,
      report_type: String(REPORT_ID), user_name: u.name, currency_symbol: '$',
      currency_converted_value: '0.0', gds_agent: gds, locale: 'es',
    }));

    // 3. Detalle por (usuario × OTA) + detalle sin filtro, todo en paralelo
    const jobs = users.flatMap(u => [
      ...otas.map(([id, name]) => detail(u, id).then(d => ({ portal: name.trim(), d }))),
      detail(u, '').then(d => ({ portal: null, d })),
    ]);
    const results = await Promise.all(jobs);

    // 4. Armar portales: main + ota_booked de cada OTA; lo no asignado va a venta directa
    const portals = {};
    const assigned = new Set();
    let data_header = {};
    for (const { portal, d } of results.filter(r => r.portal)) {
      const body = d?.data?.data_body || {};
      data_header = d?.data?.data_header || data_header;
      const p = (portals[portal] ||= { main: [], ota: [] });
      for (const row of body.main || []) { p.main.push(row); assigned.add(JSON.stringify(row)); }
      for (const v of Object.values(body.ota_booked || {})) p.ota.push(...(v?.data || []));
    }
    for (const { d } of results.filter(r => !r.portal)) {
      const body = d?.data?.data_body || {};
      data_header = d?.data?.data_header || data_header;
      const rest = (body.main || []).filter(row => !assigned.has(JSON.stringify(row)));
      if (rest.length) (portals[DIRECT] ||= { main: [], ota: [] }).main.push(...rest);
    }
    for (const [k, v] of Object.entries(portals)) if (!v.main.length && !v.ota.length) delete portals[k];

    res.setHeader('Cache-Control', 'private, no-store');
    return res.status(200).json({ data: { data_header, data_body: { portals } } });

  } catch (err) {
    return res.status(err.status || 502).json({ error: err.message || 'No se pudo conectar con KonnectPro.', detail: err.detail });
  }
}
