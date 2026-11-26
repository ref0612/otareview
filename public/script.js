/* =============================================
   VENTAS POR PORTAL — script.js (Vercel)
   Llama a /api/report (serverless function).
   El token se obtiene en /api/login y vive en sessionStorage.
   ============================================= */

const MAX_DAYS = 10;
const COL = {
  USUARIO:0,SUCURSAL:1,TIPO:2,DESCRIPCION:3,
  TARIFA:4,DESCUENTO:5,CUPON:6,MONTO_NETO:7,
  TRANSACC:8,DEVOLUCION:9,FECHA_CREA:10,FECHA_MOD:11,
  ORIGEN:12,DESTINO:13,SERVICIO:14,FECHA_VIAJE:15,
  FECHA_EMBAR:16,PASAJERO:17,TIPO_DOC:18,N_DOC:19,
};
const PORTAL_COLORS = ['#f5a623','#4d8ef5','#2ecc87','#9b6dff','#e8471e','#00d4ff','#ff6b6b','#51cf66','#ffd43b','#cc5de8','#339af0','#ff8787'];

let parsedData=null, currentView='resumen', allRows=[], sortCol=null, sortDir=1;
const _pidx={};
const $=id=>document.getElementById(id);

// ── INIT ──────────────────────────────────────
document.addEventListener('DOMContentLoaded',()=>{
  const today=new Date(), fmt=d=>d.toISOString().split('T')[0];
  $('toDate').value=$('fromDate').value=fmt(today);
  $('fromDate').max=$('toDate').max=fmt(today);

  document.querySelectorAll('.nav-link').forEach(l=>l.addEventListener('click',()=>switchView(l.dataset.view)));
  $('fetchBtn').addEventListener('click', doFetch);
  $('fromDate').addEventListener('change', validateDates);
  $('toDate').addEventListener('change', validateDates);
  $('fileInput').addEventListener('change', e=>loadFile(e.target.files[0]));
  $('exportBtn').addEventListener('click', doExportCSV);
  $('tableSearch').addEventListener('input', applyFilters);
  $('filterPortal').addEventListener('change', applyFilters);
  $('filterDevuelto').addEventListener('change', applyFilters);
  $('loginForm').addEventListener('submit', doLogin);
  $('logoutBtn').addEventListener('click', logout);
  const ses=getSession(); if(!ses) showLogin(); else showCompany(ses.subdomain);
});

// ── SESSION ───────────────────────────────────
const SESSION_KEY='ota_session';
function getSession(){ try{ return JSON.parse(sessionStorage.getItem(SESSION_KEY)); }catch{ return null; } }
function showLogin(msg){
  $('loginScreen').style.display='flex';
  try{ $('loginSub').value ||= localStorage.getItem('ota_sub')||''; }catch{}
  $('loginError').textContent=msg||''; $('loginError').style.display=msg?'block':'none';
  $('loginUser').focus();
}
function showCompany(sub){ $('brandCompany').textContent=sub?`Empresa: ${sub}`:'Reporte OTA'; }
function logout(){ try{ sessionStorage.removeItem(SESSION_KEY); }catch{} showCompany(''); showLogin(); }

async function doLogin(e){
  e.preventDefault();
  $('loginBtn').disabled=true; $('loginError').style.display='none';
  try{
    const res=await fetch('/api/login',{
      method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({subdomain:$('loginSub').value, login:$('loginUser').value.trim(), password:$('loginPass').value}),
    });
    const data=await res.json().catch(()=>({}));
    if(!res.ok) return showLogin(data.error||`Error ${res.status}`);
    try{ sessionStorage.setItem(SESSION_KEY, JSON.stringify(data)); localStorage.setItem('ota_sub', data.subdomain); }catch{}
    $('loginPass').value='';
    $('loginScreen').style.display='none';
    showCompany(data.subdomain);
  }catch(err){ showLogin('Error de conexión: '+err.message); }
  finally{ $('loginBtn').disabled=false; }
}

// ── DATE VALIDATION ───────────────────────────
function validateDates(){
  const from=$('fromDate').value, to=$('toDate').value;
  if(!from||!to){hideErr();return true;}
  const fD=new Date(from), tD=new Date(to);
  if(tD<fD){ $('toDate').value=from; hideErr(); return true; }
  const diff=(tD-fD)/(864e5);
  if(diff>=MAX_DAYS){
    const cap=new Date(fD); cap.setDate(cap.getDate()+MAX_DAYS-1);
    $('toDate').value=cap.toISOString().split('T')[0];
    showErr(`Rango ajustado a ${MAX_DAYS} días máximo.`);
    setTimeout(hideErr,3000); return true;
  }
  hideErr(); return true;
}
function showErr(m){const e=$('dateError');e.textContent=m;e.style.display='block';}
function hideErr(){$('dateError').style.display='none';}

// ── FETCH via /api/report ─────────────────────
async function doFetch(){
  if(!validateDates()) return;
  const from=$('fromDate').value, to=$('toDate').value;
  if(!from||!to){setStatus('Selecciona fechas.','error');return;}

  const qs=new URLSearchParams({
    from_date: formatDateForApi(from),
    to_date:   formatDateForApi(to),
  });

  showLoading(true,'Consultando API...');
  const session=getSession();
  if(!session){ showLoading(false); return showLogin(); }

  try {
    const res = await fetch(`/api/report?${qs}`, {
      headers:{ authorization:`Bearer ${session.token}`, 'x-api-key':session.apiKey, 'x-subdomain':session.subdomain,
                ...(session.switchedUserId ? {'x-switched-user-id':session.switchedUserId} : {}) },
    });
    const data = await res.json();

    if(res.status===401){
      showLoading(false);
      try{ sessionStorage.removeItem(SESSION_KEY); }catch{}
      showLogin((data.error||'Sesión expirada. Inicia sesión nuevamente.')+(data.detail?' — '+data.detail:''));
      return;
    }
    if(!res.ok){
      showLoading(false);
      setStatus((data.error||`Error ${res.status}`),'error');
      return;
    }
    $('dateRangeLabel').textContent=`${formatDateLabel(from)} → ${formatDateLabel(to)}`;
    processAndRender(data);
    setStatus('✓ Datos cargados','success');

  } catch(err){
    showLoading(false);
    setStatus('Error de conexión: '+err.message,'error');
  }
}

// ── FILE LOAD ─────────────────────────────────
function loadFile(file){
  if(!file) return;
  showLoading(true,'Leyendo archivo...');
  const r=new FileReader();
  r.onload=e=>setTimeout(()=>{
    try{ processAndRender(JSON.parse(e.target.result)); setStatus(`✓ ${file.name}`,'success'); }
    catch(e){ showLoading(false); setStatus('JSON inválido','error'); }
  },50);
  r.readAsText(file,'UTF-8');
}

// ── PROCESS ───────────────────────────────────
function processAndRender(data){
  showLoading(true,'Procesando...');
  setTimeout(()=>{
    try{
      parsedData=extractKonnectData(data);
      allRows=parsedData.rows;
      showLoading(false);
      $('emptyState').style.display='none';
      $('dashboardContent').style.display='flex';
      $('exportBtn').style.display='';
      $('lastUpdated').textContent='Act. '+new Date().toLocaleTimeString('es');
      renderKPIs(parsedData); renderPortalSummary(parsedData);
      renderPortalCards(parsedData); buildDetailTable(); populatePortalFilter(parsedData.portales);
      switchView(currentView);
    }catch(err){showLoading(false);setStatus('Error: '+err.message,'error');console.error(err);}
  },50);
}

// ── EXTRACT DATA ──────────────────────────────
function extractKonnectData(data){
  const body=data?.data?.data_body;
  if(!body) throw new Error('Estructura JSON inesperada.');
  // main: columnas por nombre de encabezado; ota_booked: orden fijo (COL)
  const mh=(data?.data?.data_header?.main||[]).map(h=>String(h).trim());
  const mi=(name,fb)=>{const i=mh.indexOf(name);return i>=0?i:fb;};
  const M={desc:mi('Descripción',2),tarifa:mi('Tarifa',3),monto:mi('Monto Neto',6),pago:mi('Transacciones',7),
    dev:mi('Devoluciones',10),crea:mi('Fecha Creado',12),mod:mi('Fecha Modificado',13),orig:mi('Origen',14),
    dest:mi('Destino',15),serv:mi('Servicio',17),viaje:mi('Fecha de Viaje',18),pas:mi('Nombre del pasajero',20),doc:mi('N° Doc.',22)};
  const t=v=>String(v??'').trim();
  const fromMain=(pn,r)=>({portal:pn,descripcion:t(r[M.desc]),tarifa:parseAmount(r[M.tarifa]),montoNeto:parseAmount(r[M.monto]),
    medioPago:t(r[M.pago]),devolucion:parseAmount(r[M.dev]),fechaCreado:t(r[M.crea]),fechaMod:t(r[M.mod]),origen:t(r[M.orig]),
    destino:t(r[M.dest]),servicio:t(r[M.serv]),fechaViaje:t(r[M.viaje]),pasajero:t(r[M.pas]),nDoc:t(r[M.doc])});
  const fromOta=(pn,r)=>({portal:pn,descripcion:t(r[COL.DESCRIPCION]),tarifa:parseAmount(r[COL.TARIFA]),montoNeto:parseAmount(r[COL.MONTO_NETO]),
    medioPago:t(r[COL.TRANSACC]),devolucion:parseAmount(r[COL.DEVOLUCION]),fechaCreado:t(r[COL.FECHA_CREA]),fechaMod:t(r[COL.FECHA_MOD]),
    origen:t(r[COL.ORIGEN]),destino:t(r[COL.DESTINO]),servicio:t(r[COL.SERVICIO]),fechaViaje:t(r[COL.FECHA_VIAJE]),pasajero:t(r[COL.PASAJERO]),nDoc:t(r[COL.N_DOC])});

  // Formato nuevo: portals{ nombre:{main,ota} }. Formato antiguo (JSON cargado a mano): ota_booked + main
  const portals=body.portals||Object.fromEntries([
    ...Object.entries(body.ota_booked||{}).map(([k,v])=>[k,{main:[],ota:v?.data||[]}]),
    ...(Array.isArray(body.main)&&body.main.length?[['Venta directa (sin OTA)',{main:body.main,ota:[]}]]:[]),
  ]);

  const rows=[],pm={};
  for(const[name,p] of Object.entries(portals)){
    const pn=name.trim()||'Sin nombre';
    const st=pm[pn]={name:pn,count:0,devueltos:0,amount:0,devolucionTotal:0};
    const list=[...(p.main||[]).filter(Array.isArray).map(r=>fromMain(pn,r)),...(p.ota||[]).filter(Array.isArray).map(r=>fromOta(pn,r))];
    for(const r of list){
      // Igual que KonnectPro: boleto vendido = monto > 0; devolución = monto devuelto > 0
      r.esDevuelto=r.devolucion>0||r.descripcion.toUpperCase().includes('DEVUELTO');
      if(r.montoNeto>0)st.count++;
      if(r.devolucion>0){st.devueltos++;st.devolucionTotal+=r.devolucion;}
      st.amount+=r.montoNeto;
      rows.push(r);
    }
  }
  const portales=Object.values(pm).sort((a,b)=>b.amount-a.amount);
  const sum=k=>portales.reduce((s,p)=>s+p[k],0);
  return{portales,rows,totals:{amount:sum('amount'),count:sum('count'),devolucion:sum('devolucionTotal'),devueltos:sum('devueltos')}};
}

// ── KPIs ──────────────────────────────────────
function renderKPIs({portales,totals}){
  const neto=totals.amount-totals.devolucion;
  const kpis=[
    {label:'Vendido (A)',         value:fmtMoney(totals.amount), sub:'monto neto de boletos',   color:'#f5a623'},
    {label:'Devoluciones (B)',    value:'−'+fmtMoney(totals.devolucion), sub:`${fmtNum(totals.devueltos)} boletos devueltos`, color:'#e8471e'},
    {label:'Total (A − B)',       value:fmtMoney(neto),          sub:'neto recaudado',           color:'#2ecc87'},
    {label:'Boletos',             value:fmtNum(totals.count),    sub:'emitidos en el rango',     color:'#4d8ef5'},
    {label:'Portales',            value:portales.length,         sub:'canales activos',           color:'#9b6dff'},
    {label:'Ticket Promedio',     value:totals.count>0?fmtMoney(totals.amount/totals.count):'$0',sub:'por transacción',color:'#00d4ff'},
  ];
  $('kpiGrid').innerHTML=kpis.map(k=>`<div class="kpi-card" style="--kpi-color:${k.color}">
    <div class="kpi-label">${k.label}</div>
    <div class="kpi-value">${k.value}</div>
    <div class="kpi-sub">${k.sub}</div></div>`).join('');
}

// ── PORTAL SUMMARY (resumen) ──────────────────
function renderPortalSummary({portales,totals}){
  const body=$('portalSummaryBody'), foot=$('portalSummaryFoot');
  if(!portales.length){body.innerHTML='<tr><td colspan="7" class="no-data">Sin ventas en este rango.</td></tr>';foot.innerHTML='';return;}
  body.innerHTML=portales.map(p=>{
    const share=totals.amount>0?p.amount/totals.amount*100:0, c=PORTAL_COLORS[pidx(p.name)%12];
    return `<tr class="clickable-row" tabindex="0" data-portal="${esc(p.name)}" aria-label="Ver detalle de ${esc(p.name)}">
      <td class="text-field portal-cell"><span class="portal-dot" style="background:${c}" aria-hidden="true"></span>${esc(p.name)}</td>
      <td class="align-right">${fmtNum(p.count)}</td>
      <td class="align-right">${fmtMoney(p.amount)}</td>
      <td class="align-right ${p.devolucionTotal>0?'devuelto-cell':'muted-cell'}">${p.devolucionTotal>0?'−'+fmtMoney(p.devolucionTotal):'—'}</td>
      <td class="align-right amount strong">${fmtMoney(p.amount-p.devolucionTotal)}</td>
      <td class="share-col"><div class="share"><div class="share-track"><div class="share-fill" style="width:${share.toFixed(1)}%;background:${c}"></div></div><span>${share.toFixed(1)}%</span></div></td>
      <td class="align-right ${p.devueltos?'devuelto-cell':'muted-cell'}">${fmtNum(p.devueltos)}</td>
    </tr>`;}).join('');
  foot.innerHTML=`<tr>
    <th scope="row" class="text-field">Total</th>
    <td class="align-right">${fmtNum(totals.count)}</td>
    <td class="align-right">${fmtMoney(totals.amount)}</td>
    <td class="align-right devuelto-cell">−${fmtMoney(totals.devolucion)}</td>
    <td class="align-right amount strong">${fmtMoney(totals.amount-totals.devolucion)}</td>
    <td class="share-col">100%</td>
    <td class="align-right">${fmtNum(totals.devueltos)}</td></tr>`;
  body.querySelectorAll('tr[data-portal]').forEach(tr=>{
    const go=()=>{$('filterPortal').value=tr.dataset.portal;$('tableSearch').value='';switchView('detalle');};
    tr.addEventListener('click',go);
    tr.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();go();}});
  });
}

// ── PORTAL CARDS ──────────────────────────────
function renderPortalCards({portales,totals}){
  const maxA=Math.max(...portales.map(p=>p.amount),1);
  $('portalCards').innerHTML=portales.map((p,i)=>{
    const c=PORTAL_COLORS[i%12],share=totals.amount>0?(p.amount/totals.amount*100).toFixed(1):0;
    return `<div class="portal-card">
      <div class="portal-name"><span class="portal-badge" style="background:${c}"></span>${esc(p.name)}</div>
      <div class="portal-stats">
        <div><div class="pstat-label">Monto Neto</div><div class="pstat-value" style="color:${c}">${fmtMoney(p.amount)}</div></div>
        <div><div class="pstat-label">Tickets</div><div class="pstat-value">${fmtNum(p.count)}</div></div>
        <div><div class="pstat-label">Devoluciones</div><div class="pstat-value" style="color:var(--red)">${fmtMoney(p.devolucionTotal)}</div></div>
        <div><div class="pstat-label">Neto Real</div><div class="pstat-value" style="color:var(--green)">${fmtMoney(p.amount-p.devolucionTotal)}</div></div>
        <div><div class="pstat-label">% del Total</div><div class="pstat-value" style="font-size:14px">${share}%</div></div>
        <div><div class="pstat-label">Devueltos</div><div class="pstat-value" style="font-size:14px;color:var(--red)">${fmtNum(p.devueltos)}</div></div>
      </div>
      <div class="portal-bar"><div class="portal-bar-fill" style="width:${(p.amount/maxA*100).toFixed(1)}%;background:${c}"></div></div>
    </div>`;
  }).join('');
}

// ── TABLE ─────────────────────────────────────
function buildDetailTable(){
  $('tableHead').innerHTML=`<tr>
    <th data-col="portal">Portal</th>
    <th data-col="descripcion">Código / Desc</th>
    <th data-col="pasajero">Pasajero</th>
    <th data-col="origen">Origen</th>
    <th data-col="destino">Destino</th>
    <th data-col="fechaViaje">F. Viaje</th>
    <th data-col="fechaCreado">F. Creado</th>
    <th data-col="montoNeto" class="align-right">Monto</th>
    <th data-col="devolucion" class="align-right">Devolución</th>
    <th data-col="medioPago">Medio Pago</th>
  </tr>`;
  document.querySelectorAll('#tableHead th').forEach(th=>th.addEventListener('click',()=>{
    sortDir=sortCol===th.dataset.col?sortDir*-1:1; sortCol=th.dataset.col; applyFilters();
  }));
}
function populatePortalFilter(portales){
  $('filterPortal').innerHTML='<option value="">Todos los portales</option>'+
    portales.map(p=>`<option value="${esc(p.name)}">${esc(p.name)} (${fmtNum(p.count)})</option>`).join('');
}
function applyFilters(){
  const s=$('tableSearch').value.trim().toLowerCase(),fp=$('filterPortal').value,fd=$('filterDevuelto').value;
  let f=allRows.filter(r=>{
    if(fp&&r.portal!==fp)return false;
    if(fd==='si'&&!r.esDevuelto)return false;
    if(fd==='no'&&r.esDevuelto)return false;
    if(s&&![r.pasajero,r.origen,r.destino,r.descripcion,r.nDoc,r.portal].join(' ').toLowerCase().includes(s))return false;
    return true;
  });
  if(sortCol)f.sort((a,b)=>{const va=a[sortCol]??'',vb=b[sortCol]??'';return typeof va==='number'?sortDir*(va-vb):sortDir*String(va).localeCompare(String(vb),'es');});
  $('rowCount').textContent=`${fmtNum(f.length)} de ${fmtNum(allRows.length)} filas`;
  document.querySelectorAll('#tableHead th').forEach(th=>th.setAttribute('aria-sort',th.dataset.col===sortCol?(sortDir>0?'ascending':'descending'):'none'));
  const tm=f.reduce((a,r)=>a+r.montoNeto,0), td=f.reduce((a,r)=>a+r.devolucion,0);
  $('tableFoot').innerHTML=`<tr><th scope="row" class="text-field" colspan="7">Total filtrado · ${fmtNum(f.filter(r=>r.montoNeto>0).length)} boletos · ${fmtNum(f.filter(r=>r.devolucion>0).length)} devoluciones · neto ${fmtMoney(tm-td)}</th>
    <td class="align-right amount strong">${fmtMoney(tm)}</td><td class="align-right devuelto-cell">${td?'−'+fmtMoney(td):'—'}</td><td></td></tr>`;
  $('tableBody').innerHTML=f.map(r=>{
    const ci=pidx(r.portal)%12;
    return `<tr class="${r.esDevuelto?'row-devuelto':''}">
      <td class="text-field portal-cell"><span class="portal-dot" style="background:${PORTAL_COLORS[ci]}"></span>${esc(r.portal)}</td>
      <td class="text-field mono-sm" title="${esc(r.descripcion)}">${esc(short(r.descripcion,22))}</td>
      <td class="text-field">${esc(r.pasajero)}</td>
      <td class="text-field">${esc(r.origen)}</td>
      <td class="text-field">${esc(r.destino)}</td>
      <td>${esc(r.fechaViaje)}</td>
      <td class="muted-cell">${esc(r.fechaCreado)}</td>
      <td class="amount align-right">${fmtMoney(r.montoNeto)}</td>
      <td class="align-right ${r.devolucion>0?'devuelto-cell':'muted-cell'}">${r.devolucion>0?fmtMoney(r.devolucion):'—'}</td>
      <td class="text-field">${esc(r.medioPago)}</td>
    </tr>`;
  }).join('');
}

// ── EXPORT ────────────────────────────────────
function doExportCSV(){
  if(!parsedData)return;
  const cols=['portal','descripcion','pasajero','origen','destino','fechaViaje','fechaCreado','montoNeto','devolucion','medioPago'];
  const hdr=['Portal','Descripción','Pasajero','Origen','Destino','Fecha Viaje','Fecha Creado','Monto Neto','Devolución','Medio Pago'];
  const csv=[hdr,...allRows.map(r=>cols.map(c=>String(r[c]??'').replace(/"/g,'""')))].map(r=>r.map(v=>`"${v}"`).join(',')).join('\n');
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob(['\uFEFF'+csv],{type:'text/csv;charset=utf-8'}));
  a.download=`cobranza_${$('fromDate').value}.csv`; a.click();
}

// ── NAV ───────────────────────────────────────
function switchView(v){
  currentView=v;
  document.querySelectorAll('.nav-link').forEach(l=>{const on=l.dataset.view===v;l.classList.toggle('active',on);on?l.setAttribute('aria-current','page'):l.removeAttribute('aria-current');});
  document.querySelectorAll('.view').forEach(el=>el.style.display='none');
  const el=$(`view-${v}`); if(el)el.style.display='';
  $('viewTitle').textContent={resumen:'Resumen General',portales:'Ventas por Portal',detalle:'Detalle de Transacciones'}[v]||v;
  if(v==='detalle')applyFilters();
}

// ── UTILS ─────────────────────────────────────
function parseAmount(v){if(!v&&v!==0)return 0;if(typeof v==='number')return v;return parseFloat(String(v).replace(/[$.\s]/g,'').replace(',','.'))||0;}
function fmtMoney(v){const n=Math.round(parseFloat(v)||0);return(n<0?'−':'')+'$'+Math.abs(n).toLocaleString('es-CL');}
function fmtNum(v){return parseInt(v||0).toLocaleString('es-CL');}
function short(s,m){s=String(s||'');return s.length>m?s.slice(0,m)+'…':s;}
function esc(s){return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
function formatDateForApi(iso){const[y,m,d]=iso.split('-');return`${d}/${m}/${y}`;}
function formatDateLabel(iso){const[y,m,d]=iso.split('-');return`${d}/${m}/${y}`;}
function setStatus(m,t){$('statusMsg').textContent=m;$('statusMsg').className='status-msg'+(t?' '+t:'');}
function showLoading(s,m){$('loadingState').style.display=s?'flex':'none';if(m)$('loadingMsg').textContent=m;if(s){$('emptyState').style.display='none';$('dashboardContent').style.display='none';}}
function pidx(n){if(_pidx[n]===undefined)_pidx[n]=Object.keys(_pidx).length;return _pidx[n];}