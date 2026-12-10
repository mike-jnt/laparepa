/* La Parepa C2.13.30 - Control integral DIAN / Nextpyme */
(function(global){
  'use strict';
  if(global.__LP_FE_CONTROL_C21325__) return;
  global.__LP_FE_CONTROL_C21325__=true;

  const REGION='us-central1';
  const state={infra:null,resolutions:[],busy:false};

  function role(){
    const raw=String(global.rolActual||localStorage.getItem('rolActual')||'').trim().toLowerCase();
    if(raw==='administrador') return 'admin';
    if(raw==='contador'||raw==='contable') return 'contabilidad';
    return raw;
  }
  function canView(){return ['admin','contabilidad'].includes(role());}
  function canManage(){return role()==='admin';}
  function byId(id){return document.getElementById(id);}
  function esc(v){const d=document.createElement('div');d.textContent=String(v??'');return d.innerHTML;}
  function funcs(){return global.firebase?.app?.().functions?global.firebase.app().functions(REGION):null;}
  function call(name,data={}){const f=funcs();if(!f)throw new Error('Firebase Functions no está disponible.');return window.lpFiscalCallable(f,name)(data);}
  function deep(value,keys,depth=0){
    if(depth>8||value==null)return null;
    const wanted=new Set(keys.map(k=>String(k).toLowerCase()));
    if(Array.isArray(value)){for(const v of value){const x=deep(v,keys,depth+1);if(x!=null&&x!=='')return x;}return null;}
    if(typeof value==='object'){
      for(const [k,v] of Object.entries(value))if(wanted.has(String(k).toLowerCase())&&v!=null&&v!=='')return v;
      for(const v of Object.values(value)){const x=deep(v,keys,depth+1);if(x!=null&&x!=='')return x;}
    }
    return null;
  }
  function arr(value,keys=[]){
    if(Array.isArray(value)) return value;
    for(const key of keys){
      const x=deep(value,[key]);
      if(Array.isArray(x))return x;
    }
    return [];
  }
  function downloadBase64(base64,filename,mime='application/octet-stream'){
    const binary=atob(base64);const bytes=new Uint8Array(binary.length);
    for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
    const blob=new Blob([bytes],{type:mime});const url=URL.createObjectURL(blob);
    const a=document.createElement('a');a.href=url;a.download=filename||'archivo';document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),3000);
  }

  function ensurePanel(){
    const center=byId('facturacionElectronicaVista');
    if(!center||byId('lpFEPanelAuditoria')) return;

    const tabs=center.querySelector('.lp-fe-tabs');
    if(tabs){
      const b=document.createElement('button');
      b.id='lpFETabAuditoria';b.type='button';b.className='px-4 py-2.5 rounded-xl font-black bg-white border';
      b.textContent='🛡️ Auditoría DIAN';
      b.onclick=openPanel;tabs.appendChild(b);
    }

    const workspace=center.querySelector('.lp-fe-workspace');
    const panel=document.createElement('div');
    panel.id='lpFEPanelAuditoria';
    panel.className='hidden p-4 md:p-5 space-y-5';
    panel.innerHTML=`
      <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div><p class="text-xs uppercase tracking-[.18em] font-black text-red-700">Control integral</p><h3 class="text-xl font-black">DIAN / Nextpyme</h3><p class="text-sm text-gray-600 mt-1">Resoluciones, certificado, folios, cola de conciliación, ambiente y presentación de documentos.</p></div>
        <div class="flex flex-wrap gap-2"><button onclick="lpFEControlActualizar()" class="lp-fe-btn lp-fe-btn--dark px-4 py-3 rounded-xl bg-slate-900 text-white font-black">↻ Diagnóstico</button>${canManage()?'<button onclick="lpFEControlProcesarCola()" class="lp-fe-btn lp-fe-btn--info px-4 py-3 rounded-xl bg-sky-700 text-white font-black">⏳ Procesar cola</button>':''}</div>
      </div>
      <div id="lpFEControlStatus" class="rounded-2xl border bg-slate-50 p-4 text-sm">Presiona <b>Diagnóstico</b> para consultar Nextpyme/DIAN.</div>
      <div class="grid sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div class="rounded-2xl border p-4"><p class="text-xs font-bold text-gray-500">Ambiente Nextpyme</p><div id="lpFEControlEnv" class="font-black mt-2">—</div></div>
        <div class="rounded-2xl border p-4"><p class="text-xs font-bold text-gray-500">Certificado</p><div id="lpFEControlCert" class="font-black mt-2">—</div></div>
        <div class="rounded-2xl border p-4"><p class="text-xs font-bold text-gray-500">Folios disponibles</p><div id="lpFEControlFolios" class="text-2xl font-black mt-2">—</div></div>
        <div class="rounded-2xl border p-4"><p class="text-xs font-bold text-gray-500">Software DIAN</p><div id="lpFEControlSoftware" class="font-mono text-xs break-all mt-2">—</div></div>
      </div>
      <div class="grid xl:grid-cols-2 gap-4">
        <section class="rounded-2xl border p-4 space-y-3">
          <div><p class="text-xs uppercase font-black text-gray-500">Numeración</p><h4 class="font-black text-lg">Resoluciones vigentes DIAN</h4></div>
          <div id="lpFEControlResoluciones" class="text-sm text-gray-500">Sin consultar.</div>
        </section>
        <section class="rounded-2xl border p-4 space-y-3">
          <div><p class="text-xs uppercase font-black text-gray-500">Nextpyme</p><h4 class="font-black text-lg">Resoluciones configuradas</h4></div>
          <div id="lpFEControlResolucionesApi" class="text-sm text-gray-500">Sin consultar.</div>
        </section>
      </div>
      ${canManage()?`
      <div class="grid xl:grid-cols-2 gap-4">
        <section class="rounded-2xl border p-4 space-y-3">
          <h4 class="font-black">🎨 Presentación de documentos</h4>
          <p class="text-sm text-gray-600">Configura el logo oficial de La Parepa o cambia la plantilla PDF soportada por Nextpyme.</p>
          <div class="flex flex-wrap gap-2">
            <button onclick="lpFEControlLogo()" class="lp-fe-btn lp-fe-btn--danger px-4 py-3 rounded-xl bg-red-600 text-white font-black">Subir logo oficial</button>
            <select id="lpFEControlTemplate" class="border rounded-xl px-3 py-2"><option value="one">Plantilla one</option><option value="two">Plantilla two</option><option value="four">Plantilla four</option><option value="2">Plantilla 2</option></select>
            <button onclick="lpFEControlTemplate()" class="lp-fe-btn px-4 py-3 rounded-xl bg-amber-400 font-black">Aplicar plantilla</button>
          </div>
        </section>
        <section class="rounded-2xl border p-4 space-y-3">
          <h4 class="font-black">🧭 Sincronizar ambiente</h4>
          <p class="text-sm text-gray-600">Cambia explícitamente el ambiente de facturación en Nextpyme y lo alinea con La Parepa. Producción exige confirmación adicional.</p>
          <div class="flex flex-wrap gap-2">
            <select id="lpFEControlEnvironment" class="border rounded-xl px-3 py-2"><option value="habilitacion">Habilitación / pruebas</option><option value="produccion">Producción</option></select>
            <button onclick="lpFEControlAmbiente()" class="lp-fe-btn lp-fe-btn--dark px-4 py-3 rounded-xl bg-slate-900 text-white font-black">Sincronizar ambiente</button>
          </div>
        </section>
      </div>`:''}
      <section class="rounded-2xl border p-4">
        <h4 class="font-black">🧪 Matriz de pruebas incluida</h4>
        <p class="text-sm text-gray-600 mt-1">La versión incluye <code>PRUEBAS_FACTURACION_C2.13.30.json</code> con escenarios de autorización, rechazo, timeout/cola, crédito, correo, Storage, resoluciones y trazabilidad. Las pruebas reales contra DIAN/Nextpyme deben ejecutarse después del despliegue.</p>
      </section>`;
    workspace?.appendChild(panel);
  }

  function openPanel(){
    if(!canView())return alert('Este módulo es para administración y contabilidad.');
    ensurePanel();
    ['Ventas','Facturas','Config'].forEach(x=>byId(`lpFEPanel${x}`)?.classList.add('hidden'));
    ['Ventas','Facturas','Config'].forEach(x=>{const b=byId(`lpFETab${x}`);if(b)b.className='px-4 py-2.5 rounded-xl font-black bg-white border';});
    byId('lpFEPanelAuditoria')?.classList.remove('hidden');
    const b=byId('lpFETabAuditoria');if(b)b.className='px-4 py-2.5 rounded-xl font-black bg-slate-900 text-white';
    refresh();
  }

  function renderInfra(data={}){
    state.infra=data;
    const company=data.company||{};
    const software=data.software||{};
    const certificate=data.certificate||{};
    const plan=data.plan||{};
    const env=deep(company,['type_environment_id','environment','ambiente','environment_name']);
    const certDays=deep(certificate,['certificate_days_left','days_left','dias_restantes','remaining_days']);
    const folios=deep(plan,['docs_left_absolut','documents_left','docs_left']);
    const softwareId=data.softwareId||deep(software,['identifier','IDSoftware','software_id']);
    if(byId('lpFEControlEnv'))byId('lpFEControlEnv').textContent=env==1?'Producción':env==2?'Habilitación / pruebas':String(env??data.localEnvironment??'—');
    if(byId('lpFEControlCert'))byId('lpFEControlCert').innerHTML=certDays!=null?`${Number(certDays)<=30?'⚠️':'✅'} ${esc(certDays)} días`:'Consultar respuesta';
    if(byId('lpFEControlFolios'))byId('lpFEControlFolios').textContent=folios??'—';
    if(byId('lpFEControlSoftware'))byId('lpFEControlSoftware').textContent=softwareId||'—';

    const dianRaw=data.dianResolutions||{};
    state.resolutions=arr(dianRaw,['resolutions','data']);
    const dianBox=byId('lpFEControlResoluciones');
    if(dianBox){
      dianBox.innerHTML=state.resolutions.length?state.resolutions.map((r,i)=>{
        const prefix=deep(r,['prefix','Prefix'])||'-';
        const resolution=deep(r,['resolution','resolution_number','ResolutionNumber'])||'-';
        const from=deep(r,['from','From'])||'-';
        const to=deep(r,['to','To'])||'-';
        const dateTo=deep(r,['date_to','DateTo','valid_to'])||'-';
        return `<div class="border rounded-xl p-3 mb-2"><div class="font-black">${esc(prefix)} · ${esc(resolution)}</div><div class="text-xs text-gray-600 mt-1">Rango ${esc(from)} – ${esc(to)} · hasta ${esc(dateTo)}</div>${canManage()?`<button onclick="lpFEControlGuardarResolucion(${i})" class="lp-fe-btn lp-fe-btn--success mt-2 px-3 py-2 rounded-lg bg-green-700 text-white text-xs font-black">Guardar en Nextpyme</button>`:''}</div>`;
      }).join(''):'No se encontraron resoluciones DIAN en la respuesta.';
    }

    const configured=arr(data.resolutions||{},['data','resolutions']);
    const apiBox=byId('lpFEControlResolucionesApi');
    if(apiBox){
      apiBox.innerHTML=configured.length?configured.map(r=>`<div class="border rounded-xl p-3 mb-2"><pre class="text-xs whitespace-pre-wrap break-all">${esc(JSON.stringify(r,null,2))}</pre></div>`).join(''):'No se encontraron resoluciones configuradas.';
    }

    const errors=data.errors||{};
    const st=byId('lpFEControlStatus');
    if(st){
      const count=Object.keys(errors).length;
      st.className=`rounded-2xl border p-4 text-sm ${count?'border-amber-200 bg-amber-50 text-amber-900':'border-green-200 bg-green-50 text-green-900'}`;
      st.innerHTML=count?`Diagnóstico completado con ${count} advertencia(s): <pre class="mt-2 whitespace-pre-wrap text-xs">${esc(JSON.stringify(errors,null,2))}</pre>`:'✅ Diagnóstico completado sin errores reportados por las consultas.';
    }
  }

  async function refresh(){
    if(state.busy)return;
    state.busy=true;
    const st=byId('lpFEControlStatus');if(st)st.textContent='Consultando empresa, software, resoluciones, certificado y folios…';
    try{
      const r=await call('consultarInfraestructuraFacturacion');
      renderInfra(r?.data||{});
    }catch(e){
      if(st){st.className='rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800';st.textContent=String(e?.message||e).replace(/^FirebaseError:\s*/i,'');}
    }finally{state.busy=false;}
  }

  async function saveResolution(index){
    const r=state.resolutions[Number(index)];
    if(!r)return alert('No se encontró la resolución seleccionada.');
    if(!confirm('¿Guardar/actualizar esta resolución en la API de Nextpyme?'))return;
    try{
      const x=await call('guardarResolucionNextpyme',{resolution:r});
      alert(x?.data?.ok?'Resolución guardada en Nextpyme.':'La API no confirmó el guardado.');
      await refresh();
    }catch(e){alert(String(e?.message||e).replace(/^FirebaseError:\s*/i,''));}
  }

  async function processQueue(){
    if(!canManage())return;
    try{
      const r=await call('procesarColaFacturacion');
      alert(`Cola procesada: ${r?.data?.procesados||0} registro(s). Los casos sin CUFE/UUID quedan para revisión manual y no se reenvían automáticamente.`);
      global.lpFEReportCargarFacturas?.();
    }catch(e){alert(String(e?.message||e).replace(/^FirebaseError:\s*/i,''));}
  }

  async function statusInvoice(saleId){
    try{
      const r=await call('consultarEstadoFacturaElectronica',{saleId:String(saleId)});
      const d=r?.data||{};
      alert(`Estado DIAN: ${d.estado||'-'}\nCódigo: ${d.dian?.statusCode||'-'}\n${d.dian?.statusMessage||''}`);
      global.lpFEReportCargarFacturas?.();
    }catch(e){alert(String(e?.message||e).replace(/^FirebaseError:\s*/i,''));}
  }

  async function resend(saleId,current=''){
    if(!canManage())return alert('Solo administración puede reenviar desde Reportes.');
    const email=prompt('Correo alternativo para reenviar la factura:',String(current||''));
    if(email===null)return;
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim()))return alert('Correo inválido.');
    try{
      const r=await call('reenviarFacturaElectronica',{saleId:String(saleId),email:String(email).trim()});
      if(r?.data?.ok)alert(`Factura reenviada a ${String(email).trim()}.`);
    }catch(e){alert(String(e?.message||e).replace(/^FirebaseError:\s*/i,''));}
  }

  async function traceEmail(saleId,current=''){
    let email=String(current||'').trim();
    if(!email)email=String(prompt('Correo usado para enviar la factura:','')||'').trim();
    if(!email)return;
    try{
      const r=await call('consultarTrazabilidadCorreo',{saleId:String(saleId),email});
      const d=r?.data||{};
      if(!d.total)return alert('RelayNx no encontró mensajes para esa factura/correo.');
      const first=d.details?.[0]||{};
      const detail=first.detail?.data||first.detail||{};
      const events=detail.events||{};
      const messageId=first.message?.message_id||detail.message_id||'';
      const summary=[
        `Mensajes: ${d.total}`,
        `Enviados: ${events.sent?.length||0}`,
        `Abiertos: ${events.opened?.length||0}`,
        `Rebotes: ${events.bounced?.length||0}`,
        `Fallos: ${events.deliveryFailed?.length||0}`
      ].join('\n');
      if(messageId && confirm(`${summary}\n\n¿Descargar constancia de entrega PDF del primer mensaje?`)){
        await certificate(messageId);
      }else{
        alert(summary);
      }
    }catch(e){alert(String(e?.message||e).replace(/^FirebaseError:\s*/i,''));}
  }

  async function certificate(messageId){
    try{
      const r=await call('descargarConstanciaCorreo',{messageId});
      const d=r?.data||{};
      if(d.base64)downloadBase64(d.base64,d.filename||'constancia-correo.pdf',d.mime||'application/pdf');
    }catch(e){alert(String(e?.message||e).replace(/^FirebaseError:\s*/i,''));}
  }

  async function setLogo(){
    if(!canManage())return;
    if(!confirm('¿Configurar en Nextpyme el logo oficial incluido en La Parepa?'))return;
    try{await call('configurarPresentacionNextpyme',{action:'logo'});alert('Logo oficial enviado a Nextpyme.');}
    catch(e){alert(String(e?.message||e).replace(/^FirebaseError:\s*/i,''));}
  }
  async function setTemplate(){
    if(!canManage())return;
    const template=String(byId('lpFEControlTemplate')?.value||'one');
    try{await call('configurarPresentacionNextpyme',{action:'template',template});alert(`Plantilla ${template} configurada en Nextpyme.`);}
    catch(e){alert(String(e?.message||e).replace(/^FirebaseError:\s*/i,''));}
  }
  async function setEnvironment(){
    if(!canManage())return;
    const environment=String(byId('lpFEControlEnvironment')?.value||'habilitacion');
    let confirmation='';
    if(environment==='produccion'){
      if(!confirm('⚠️ Vas a cambiar Nextpyme a PRODUCCIÓN. Verifica resolución, prefijo, rango y token reales.'))return;
      confirmation=prompt('Escribe PRODUCCION para confirmar:','')||'';
      if(confirmation.toUpperCase()!=='PRODUCCION')return alert('Cambio cancelado.');
    }else if(!confirm('¿Cambiar Nextpyme a HABILITACIÓN / PRUEBAS?'))return;
    try{
      await call('sincronizarAmbienteNextpyme',{environment,confirmation});
      alert('Ambiente sincronizado.');
      global.lpFEReportActualizarConfig?.();
      await refresh();
    }catch(e){alert(String(e?.message||e).replace(/^FirebaseError:\s*/i,''));}
  }

  function init(){setTimeout(ensurePanel,0);}
  global.lpFEControlAbrir=openPanel;
  global.lpFEControlActualizar=refresh;
  global.lpFEControlGuardarResolucion=saveResolution;
  global.lpFEControlProcesarCola=processQueue;
  global.lpFEControlEstado=statusInvoice;
  global.lpFEControlReenviar=resend;
  global.lpFEControlTrazabilidad=traceEmail;
  global.lpFEControlConstancia=certificate;
  global.lpFEControlLogo=setLogo;
  global.lpFEControlTemplate=setTemplate;
  global.lpFEControlAmbiente=setEnvironment;

  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})(window);
