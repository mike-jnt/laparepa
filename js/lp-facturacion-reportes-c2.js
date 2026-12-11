/* La Parepa C2.13.30 - Centro de Facturación Electrónica en Reportes */
(function (global) {
  'use strict';
  if (global.__LP_CENTRO_FE_REPORTES_C21316__) return;
  global.__LP_CENTRO_FE_REPORTES_C21316__ = true;

  const VERSION = 'C2.13.30';
  const PAGE_SIZE = 25;
  const INVOICE_PAGE_SIZE = 20;
  const state = {
    config: {},
    counter: null,
    salesPages: [],
    salesPageIndex: 0,
    salesLoading: false,
    selectedSaleId: null,
    invoices: [],
    invoicePage: 0,
    invoicesLoading: false,
    activeTab: 'ventas',
    initialized: false,
    creditNoteDraft: null,
    creditNoteRequestId: null
  };

  function role() {
    const raw=String(global.rolActual || localStorage.getItem('rolActual') || '').trim().toLowerCase();
    if(raw==='administrador') return 'admin';
    if(raw==='contador'||raw==='contable') return 'contabilidad';
    return raw;
  }
  function canView(){ return ['admin','contabilidad'].includes(role()); }
  function canManage(){ return role()==='admin'; }
  function db(){ return global.firestoreDb || global.firebase?.firestore?.(); }
  function esc(v){
    const d=document.createElement('div'); d.textContent=String(v??''); return d.innerHTML;
  }
  function money(v){
    try { return global.formatearCOP?.(Number(v||0)) || `$${Number(v||0).toLocaleString('es-CO')}`; }
    catch(_){ return `$${Number(v||0).toLocaleString('es-CO')}`; }
  }
  /* LP_NUMERO_VENTA_FISCAL_VISIBLE_V322: numero visible derivado, sin modificar ventas. */
  function numeroInternoV322(sale={}) {
    const raw=String(sale.comanda ?? sale.recibo ?? '').trim();
    if(!/^\d+$/.test(raw) || !/[1-9]/.test(raw)) return 'INTERNO-PENDIENTE';
    const dia=String(sale.diaClave ?? '').trim();
    return /^\d{4}-\d{2}-\d{2}$/.test(dia) ? 'INT-'+dia.replace(/-/g,'')+'-'+raw.padStart(4,'0') : 'INT-'+raw.padStart(4,'0');
  }
  function folioAutorizadoV322(sale={}) {
    const fe=sale.facturacionElectronica||{};
    const prefix=String(fe.prefix??'').trim();
    const number=String(fe.number??'').trim();
    return saleFEState(sale)==='autorizado' && prefix && /^\d+$/.test(number) && /[1-9]/.test(number) ? prefix+number : '';
  }
  function numeroVentaV322(sale={}) {
    return folioAutorizadoV322(sale) || numeroInternoV322(sale);
  }

  function normalizeSale(raw){
    return typeof global.normalizarVenta==='function' ? global.normalizarVenta(raw||{}) : (raw||{});
  }
  function isCancelled(v){
    try { return Boolean(global.esVentaCancelada?.(v)); }
    catch(_){ return ['cancelada','cancelado','anulada','anulado'].includes(String(v?.estado||'').toLowerCase()); }
  }
  function timestampMs(v){
    if(!v) return 0;
    if(typeof v.toMillis==='function') return v.toMillis();
    if(typeof v.toDate==='function') return v.toDate().getTime();
    const d=new Date(v); return Number.isNaN(d.getTime())?0:d.getTime();
  }
  function formatDate(v){
    const ms=timestampMs(v);
    if(!ms && typeof v==='string') {
      const d=new Date(v); if(!Number.isNaN(d.getTime())) return d.toLocaleString('es-CO',{dateStyle:'medium',timeStyle:'short'});
      return v||'-';
    }
    if(!ms) return '-';
    return new Date(ms).toLocaleString('es-CO',{dateStyle:'medium',timeStyle:'short'});
  }
  function dateKeyCO(date=new Date()){
    const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'America/Bogota',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(date);
    const m=Object.fromEntries(parts.map(p=>[p.type,p.value]));
    return `${m.year}-${m.month}-${m.day}`;
  }
  function daysAgoKey(days){
    return dateKeyCO(new Date(Date.now()-Number(days||0)*86400000));
  }
  function byId(id){ return document.getElementById(id); }
  function environmentLabel(v){
    const x=String(v||'').toLowerCase();
    return x==='produccion'?'Producción':x==='habilitacion'?'Habilitación / pruebas':'Sin definir';
  }
  function renderProductionShortcutStatus(unlocked) {
    const el=byId('lpFEProductionShortcutStatus');
    if(!el) return;
    if(!canManage()){
      el.className='mt-3 rounded-xl border border-gray-200 bg-gray-50 p-3 text-sm text-gray-600';
      el.innerHTML='🔒 El cambio de ambiente a Producción solo puede hacerlo el administrador.';
      return;
    }
    if(unlocked){
      el.className='mt-3 rounded-xl border border-green-300 bg-green-50 p-3 text-sm text-green-900';
      el.innerHTML='🔓 <strong>Producción habilitada temporalmente.</strong> La edición volverá a bloquearse al cerrar la configuración.';
    } else {
      el.className='mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm';
      el.innerHTML='🔒 <strong>Producción protegida.</strong> Presiona <kbd class="px-2 py-1 rounded border bg-white font-black">Ctrl + A</kbd> desde este centro para abrir y habilitar la configuración de Producción.';
    }
  }

  function environmentBadge(v){
    const x=String(v||'').toLowerCase();
    if(x==='produccion') return '<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-green-100 text-green-800">PRODUCCIÓN</span>';
    if(x==='habilitacion') return '<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-amber-100 text-amber-800">PRUEBAS</span>';
    return '<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-red-100 text-red-800">SIN DEFINIR</span>';
  }
  function invoiceState(inv={}){
    const s=String(inv.estado||'').toLowerCase();
    if((inv.autorizado===true || s==='autorizado') && inv.verificadoDian!==false) return 'autorizado';
    if(['confirmando_dian','pendiente_verificacion'].includes(s)) return 'verificando';
    if(['rechazado','validacion_error','error_corregible'].includes(s)) return 'rechazado';
    if(s==='duplicado_detectado') return 'pendiente';
    if(['reservada','enviando','envio_incierto'].includes(s)) return 'pendiente';
    if(s==='error') return 'error';
    return s||'sin_estado';
  }
  function stateBadge(inv={}){
    const s=invoiceState(inv);
    if(s==='autorizado') return '<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-green-100 text-green-800">✅ DIAN verificada</span>';
    if(s==='verificando') return '<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-yellow-100 text-yellow-800">🔎 Verificando CUFE</span>';
    if(s==='rechazado') return '<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-red-100 text-red-800">⚠️ Rechazada</span>';
    if(s==='pendiente') return '<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-blue-100 text-blue-800">⏳ Pendiente</span>';
    if(s==='error') return '<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-red-100 text-red-800">❌ Error</span>';
    return `<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-gray-100 text-gray-700">${esc(s)}</span>`;
  }
  function saleFEState(sale={}){
    const fe=sale.facturacionElectronica||{};
    const s=String(fe.estado||'').toLowerCase();
    if(s==='autorizado') return fe.verificadoDian===false?'pendiente':'autorizado';
    if(['confirmando_dian','pendiente_verificacion'].includes(s)) return 'pendiente';
    if(['rechazado','validacion_error','error_corregible','error'].includes(s)) return 'rechazado';
    if(s==='duplicado_detectado') return 'pendiente';
    if(['reservada','enviando','envio_incierto'].includes(s)) return 'pendiente';
    return 'sin_factura';
  }
  function saleStateBadge(sale={}){
    const s=saleFEState(sale);
    if(s==='autorizado') return '<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-green-100 text-green-800">✅ Facturada</span>';
    if(s==='rechazado') return '<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-red-100 text-red-800">⚠️ Requiere revisión</span>';
    if(s==='pendiente') return '<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-blue-100 text-blue-800">⏳ En proceso</span>';
    return '<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-gray-100 text-gray-700">Sin facturar</span>';
  }

  function createView(){
    if(byId('facturacionElectronicaVista')) return;
    const main=document.createElement('main');
    main.id='facturacionElectronicaVista';
    main.className='p-3 sm:p-4 md:p-6 hidden lp-fe-center';
    main.innerHTML=`
      <div class="max-w-[1500px] mx-auto space-y-5">
        <section class="lp-fe-hero rounded-3xl text-white p-5 md:p-7 shadow-xl">
          <div class="flex flex-col xl:flex-row xl:items-center justify-between gap-5">
            <div>
              <p class="text-xs uppercase tracking-[.22em] font-black text-amber-300">Reportes · DIAN · Nextpyme</p>
              <h2 class="text-2xl md:text-3xl font-black mt-1">🧾 Centro de Facturación Electrónica</h2>
              <p class="text-slate-200 mt-2 max-w-3xl">Factura ventas nuevas o antiguas directamente desde Firestore, consulta documentos emitidos, estados DIAN, CUFE, descargas, resolución y configuración.</p>
            </div>
            <div class="flex flex-wrap gap-2">
              <button type="button" onclick="lpFEReportActualizarTodo()" class="lp-fe-btn px-4 py-3 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 font-bold">↻ Actualizar</button>
              <button id="lpFEReportConfigTop" type="button" onclick="lpFEReportAbrirConfig()" class="lp-fe-btn px-4 py-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black">⚙️ Configuración</button>
            </div>
          </div>
          <div id="lpFEReportEnvironmentNotice" class="mt-5 rounded-2xl border border-white/20 bg-white/10 p-4 text-sm"></div>
        </section>

        <section class="lp-fe-kpis grid sm:grid-cols-2 xl:grid-cols-5 gap-3">
          <div class="bg-white rounded-2xl border shadow-sm p-4"><p class="text-xs font-bold text-gray-500">Ambiente</p><div id="lpFECardEnvironment" class="mt-2">—</div></div>
          <div class="bg-white rounded-2xl border shadow-sm p-4"><p class="text-xs font-bold text-gray-500">Próximo consecutivo</p><p id="lpFECardNextNumber" class="text-xl font-black text-gray-900 mt-1">—</p><p id="lpFECardRange" class="text-xs text-gray-500 mt-1">—</p></div>
          <div class="bg-white rounded-2xl border shadow-sm p-4"><p class="text-xs font-bold text-gray-500">Autorizadas cargadas</p><p id="lpFECardAuthorized" class="text-2xl font-black text-green-700 mt-1">0</p><p class="text-xs text-gray-500">Historial consultado</p></div>
          <div class="bg-white rounded-2xl border shadow-sm p-4"><p class="text-xs font-bold text-gray-500">Requieren revisión</p><p id="lpFECardIssues" class="text-2xl font-black text-red-700 mt-1">0</p><p class="text-xs text-gray-500">Rechazadas / error</p></div>
          <div class="bg-white rounded-2xl border shadow-sm p-4"><p class="text-xs font-bold text-gray-500">Vigencia reportada</p><p id="lpFECardValidity" class="text-sm font-black text-gray-900 mt-1">—</p><p class="text-xs text-gray-500">Última respuesta Nextpyme</p></div>
        </section>

        <section class="lp-fe-workspace bg-white rounded-3xl border shadow-sm overflow-hidden">
          <div class="lp-fe-tabs flex flex-wrap gap-2 p-3 border-b">
            <button id="lpFETabVentas" onclick="lpFEReportTab('ventas')" class="lp-fe-btn lp-fe-btn--dark px-4 py-2.5 rounded-xl font-black bg-slate-900 text-white">🛒 Ventas por facturar</button>
            <button id="lpFETabFacturas" onclick="lpFEReportTab('facturas')" class="lp-fe-btn px-4 py-2.5 rounded-xl font-black bg-white border">✅ Facturas emitidas</button>
            <button id="lpFETabConfig" onclick="lpFEReportTab('config')" class="lp-fe-btn px-4 py-2.5 rounded-xl font-black bg-white border">⚙️ Configuración</button>
          </div>

          <div id="lpFEPanelVentas" class="p-4 md:p-5 space-y-4">
            <div class="lp-fe-filter-card rounded-2xl border p-4">
              <div class="grid md:grid-cols-2 xl:grid-cols-6 gap-3">
                <div><label class="text-xs font-black text-gray-600">Desde</label><input id="lpFEFilterFrom" type="date" class="mt-1 w-full border rounded-xl p-3 bg-white"></div>
                <div><label class="text-xs font-black text-gray-600">Hasta</label><input id="lpFEFilterTo" type="date" class="mt-1 w-full border rounded-xl p-3 bg-white"></div>
                <div class="xl:col-span-2"><label class="text-xs font-black text-gray-600">Buscar en página</label><input id="lpFEFilterSearch" type="text" placeholder="Cliente, comanda, venta ID..." class="mt-1 w-full border rounded-xl p-3 bg-white" oninput="lpFEReportRenderVentas()"></div>
                <div><label class="text-xs font-black text-gray-600">Estado</label><select id="lpFEFilterStatus" class="mt-1 w-full border rounded-xl p-3 bg-white" onchange="lpFEReportRenderVentas()"><option value="todos">Todos</option><option value="sin_factura">Sin facturar</option><option value="autorizado">Facturadas</option><option value="rechazado">Requieren revisión</option><option value="pendiente">En proceso</option></select></div>
                <div class="flex items-end"><button onclick="lpFEReportBuscarVentas(true)" class="lp-fe-btn w-full p-3 rounded-xl bg-amber-400 hover:bg-amber-500 font-black">Buscar ventas</button></div>
              </div>
              <div class="flex flex-wrap gap-2 mt-3">
                <button onclick="lpFEReportRango(0)" class="lp-fe-btn px-3 py-2 rounded-lg border bg-white text-sm font-bold">Hoy</button>
                <button onclick="lpFEReportRango(7)" class="lp-fe-btn px-3 py-2 rounded-lg border bg-white text-sm font-bold">7 días</button>
                <button onclick="lpFEReportRango(30)" class="lp-fe-btn px-3 py-2 rounded-lg border bg-white text-sm font-bold">30 días</button>
                <button onclick="lpFEReportRango(365)" class="lp-fe-btn px-3 py-2 rounded-lg border bg-white text-sm font-bold">1 año</button>
                <button onclick="lpFEReportTodoHistorico()" class="lp-fe-btn px-3 py-2 rounded-lg border bg-white text-sm font-black text-red-700">Todo el histórico</button>
              </div>
              <div class="mt-4 border-t pt-4 grid md:grid-cols-[1fr_auto] gap-2">
                <div><label class="text-xs font-black text-gray-600">Buscar una venta exacta</label><input id="lpFEExactSaleSearch" type="text" class="mt-1 w-full border rounded-xl p-3 bg-white" placeholder="ID de venta, número de comanda o recibo"></div>
                <div class="flex items-end"><button onclick="lpFEReportBuscarVentaExacta()" class="lp-fe-btn lp-fe-btn--danger w-full md:w-auto px-5 py-3 rounded-xl bg-red-600 text-white font-black">Buscar venta exacta</button></div>
              </div>
              <p class="text-xs text-gray-500 mt-2">Puedes buscar ventas actuales o antiguas. Cuando aparezca la venta, selecciónala y usa “Facturar venta seleccionada”.</p>
            </div>

            <div id="lpFESelectedSaleBar" class="rounded-2xl border border-red-100 bg-red-50/50 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div><p class="text-xs font-black uppercase text-red-700">Venta seleccionada</p><div id="lpFESelectedSaleText" class="font-bold text-gray-800 mt-1">Ninguna venta seleccionada.</div></div>
              <button id="lpFEInvoiceSelectedBtn" type="button" onclick="lpFEReportFacturarSeleccionada()" disabled class="lp-fe-btn lp-fe-btn--danger px-5 py-3 rounded-xl bg-red-600 text-white font-black disabled:opacity-40">🧾 Facturar venta seleccionada</button>
            </div>
            <div id="lpFESalesStatus" class="text-sm text-gray-500"></div>
            <div class="lp-fe-table-wrap overflow-x-auto border rounded-2xl">
              <table class="lp-fe-table w-full min-w-[1050px] text-sm">
                <thead class="bg-slate-900 text-white">
                  <tr><th class="p-3 text-center">Elegir</th><th class="p-3 text-left">Fecha</th><th class="p-3 text-left">N.º de venta</th><th class="p-3 text-left">Cliente</th><th class="p-3 text-left">Tipo / pago</th><th class="p-3 text-right">Total</th><th class="p-3 text-left">Estado FE</th><th class="p-3 text-left">Acciones</th></tr>
                </thead>
                <tbody id="lpFESalesBody"></tbody>
              </table>
            </div>
            <div class="flex items-center justify-between gap-3">
              <button id="lpFESalesPrev" onclick="lpFEReportVentasPagina(-1)" class="lp-fe-btn px-4 py-2 rounded-xl border font-bold">← Anterior</button>
              <span id="lpFESalesPage" class="text-sm font-bold text-gray-600">Página 1</span>
              <button id="lpFESalesNext" onclick="lpFEReportVentasPagina(1)" class="lp-fe-btn px-4 py-2 rounded-xl border font-bold">Siguiente →</button>
            </div>
          </div>

          <div id="lpFEPanelFacturas" class="hidden p-4 md:p-5 space-y-4">
            <div class="flex flex-col lg:flex-row gap-3 lg:items-end justify-between">
              <div class="grid sm:grid-cols-3 gap-3 flex-1">
                <div><label class="text-xs font-black text-gray-600">Buscar</label><input id="lpFEInvoiceSearch" type="text" placeholder="Documento, CUFE o venta ID" class="mt-1 w-full border rounded-xl p-3" oninput="lpFEReportRenderFacturas()"></div>
                <div><label class="text-xs font-black text-gray-600">Estado</label><select id="lpFEInvoiceStatus" class="mt-1 w-full border rounded-xl p-3" onchange="lpFEReportFacturaFiltroCambio()"><option value="todos">Todos</option><option value="autorizado">Autorizadas</option><option value="rechazado">Rechazadas</option><option value="pendiente">Pendientes</option><option value="error">Error</option></select></div>
                <div><label class="text-xs font-black text-gray-600">Ambiente</label><select id="lpFEInvoiceEnv" class="mt-1 w-full border rounded-xl p-3" onchange="lpFEReportFacturaFiltroCambio()"><option value="todos">Todos</option><option value="produccion">Producción</option><option value="habilitacion">Habilitación / pruebas</option></select></div>
              </div>
              <div class="flex gap-2">
                <button onclick="lpFEReportCargarFacturas()" class="lp-fe-btn px-4 py-3 rounded-xl border font-bold">↻ Recargar</button>
                <button onclick="lpFEReportExportarCSV()" class="lp-fe-btn lp-fe-btn--success px-4 py-3 rounded-xl bg-green-700 text-white font-bold">⬇ CSV</button>
              </div>
            </div>
            <p id="lpFEInvoicesStatus" class="text-sm text-gray-500"></p>
            <div class="lp-fe-table-wrap overflow-x-auto border rounded-2xl">
              <table class="lp-fe-table w-full min-w-[1250px] text-sm">
                <thead class="bg-slate-900 text-white">
                  <tr><th class="p-3 text-left">Documento</th><th class="p-3 text-left">Venta</th><th class="p-3 text-left">Cliente</th><th class="p-3 text-right">Total</th><th class="p-3 text-left">Ambiente</th><th class="p-3 text-left">Estado DIAN</th><th class="p-3 text-left">Respaldo</th><th class="p-3 text-left">CUFE</th><th class="p-3 text-left">Actualización</th><th class="p-3 text-left">Acciones</th></tr>
                </thead>
                <tbody id="lpFEInvoicesBody"></tbody>
              </table>
            </div>
            <div class="flex items-center justify-between gap-3">
              <button id="lpFEInvoicesPrev" onclick="lpFEReportFacturasPagina(-1)" class="lp-fe-btn px-4 py-2 rounded-xl border font-bold">← Anterior</button>
              <span id="lpFEInvoicesPage" class="text-sm font-bold text-gray-600">Página 1</span>
              <button id="lpFEInvoicesNext" onclick="lpFEReportFacturasPagina(1)" class="lp-fe-btn px-4 py-2 rounded-xl border font-bold">Siguiente →</button>
            </div>
          </div>

          <div id="lpFEPanelConfig" class="hidden p-4 md:p-5 space-y-5">
            <div class="grid lg:grid-cols-2 gap-4">
              <div class="border rounded-2xl p-5 bg-slate-50">
                <div class="flex justify-between gap-3 items-start"><div><p class="text-xs font-black uppercase text-gray-500">Emisor y ambiente</p><h3 class="text-lg font-black mt-1">Configuración activa</h3></div><div id="lpFEConfigEnvBadge"></div></div>
                <dl id="lpFEConfigSummary" class="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm"></dl>
              </div>
              <div class="border rounded-2xl p-5">
                <p class="text-xs font-black uppercase text-gray-500">Numeración</p>
                <h3 class="text-lg font-black mt-1">Resolución y consecutivo</h3>
                <div id="lpFECounterSummary" class="mt-4 space-y-3 text-sm"></div>
              </div>
            </div>
            <div class="grid lg:grid-cols-2 gap-4">
              <div class="border rounded-2xl p-5">
                <h3 class="font-black">🔐 Seguridad</h3>
                <p class="text-sm text-gray-600 mt-2">El Bearer Token de Nextpyme no se muestra ni se guarda en el navegador. La Function lo obtiene desde Firebase Secret Manager mediante <code>NEXTPYME_TOKEN</code>.</p>
              </div>
              <div class="border rounded-2xl p-5">
                <h3 class="font-black">🧭 Control de ambiente</h3>
                <p class="text-sm text-gray-600 mt-2">Habilitación/pruebas y Producción permanecen diferenciados. La combinación conocida SETP / 18760000001 / 990000xxx no puede marcarse como producción.</p>
                <div id="lpFEProductionShortcutStatus" class="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3 text-sm">
                  🔒 <strong>Producción protegida.</strong> Administrador: presiona <kbd class="px-2 py-1 rounded border bg-white font-black">Ctrl + A</kbd> desde este centro para abrir y habilitar la configuración de Producción.
                </div>
              </div>
            </div>
            <div class="flex flex-wrap gap-2">
              <button id="lpFEEditConfigBtn" onclick="lpFEReportAbrirConfig()" class="lp-fe-btn px-5 py-3 rounded-xl bg-amber-400 hover:bg-amber-500 font-black">⚙️ Editar configuración</button>
              <button onclick="lpFEReportActualizarConfig()" class="lp-fe-btn px-5 py-3 rounded-xl border font-bold">↻ Actualizar información</button>
            </div>
          </div>
        </section>
      </div>


      <div id="lpFECreditNoteModal" class="lp-fe-detail-modal hidden fixed inset-0 z-[2147483004] bg-slate-950/75 backdrop-blur-[3px] px-3 py-4 sm:px-5 lg:px-8 overflow-y-auto">
        <div class="min-h-full flex items-start justify-center py-2 sm:py-4">
          <div class="w-full max-w-[1100px] bg-white rounded-[28px] shadow-2xl overflow-hidden border border-violet-200">
            <div class="p-5 border-b bg-violet-50 flex items-center justify-between gap-3">
              <div><p class="text-xs uppercase tracking-[.18em] text-violet-700 font-black">Documento electrónico de ajuste</p><h3 class="text-xl font-black">↩️ Crear Nota Crédito</h3></div>
              <button type="button" onclick="lpFECerrarNotaCredito()" class="lp-fe-btn w-10 h-10 rounded-full border bg-white">✕</button>
            </div>
            <div class="p-5 space-y-4">
              <div id="lpFENCOriginal" class="rounded-2xl border bg-slate-50 p-4 text-sm"></div>
              <div class="grid md:grid-cols-2 gap-3">
                <div>
                  <label class="text-xs font-black">Resolución a utilizar *</label>
                  <select id="lpFENCResolution" class="mt-1 w-full border rounded-xl p-3 bg-white"></select>
                </div>
                <div>
                  <label class="text-xs font-black">Caso *</label>
                  <select id="lpFENCReason" onchange="lpFENCReasonChanged()" class="mt-1 w-full border rounded-xl p-3 bg-white">
                    <option value="1">1 · Devolución parcial de los bienes</option>
                    <option value="2">2 · Anulación de factura electrónica</option>
                  </select>
                </div>
              </div>
              <div>
                <label class="text-xs font-black">Motivo / descripción *</label>
                <textarea id="lpFENCDescription" rows="3" maxlength="500" class="mt-1 w-full border rounded-xl p-3" placeholder="Ej.: Cliente devolvió 1 producto / Cliente canceló la compra completa."></textarea>
              </div>
              <div class="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm">
                <strong>Importante:</strong> una Nota Crédito no borra la factura original. La referencia mediante <code>billing_reference</code> mantiene la trazabilidad fiscal. Para anulación total se acreditará la factura completa; para devolución parcial debes indicar las cantidades devueltas.
              </div>
              <div>
                <div class="flex items-center justify-between gap-3 mb-2">
                  <h4 class="font-black">Productos disponibles para acreditar</h4>
                  <span id="lpFENCTotal" class="font-black text-violet-800">—</span>
                </div>
                <div id="lpFENCLines" class="space-y-2"></div>
              </div>
              <div id="lpFENCResult" class="hidden rounded-2xl border p-4 text-sm"></div>
              <div class="sticky bottom-0 bg-white/95 backdrop-blur border-t -mx-5 px-5 py-4 flex flex-col sm:flex-row justify-end gap-2">
                <button type="button" onclick="lpFECerrarNotaCredito()" class="lp-fe-btn px-4 py-3 rounded-xl border font-bold">Cerrar</button>
                <button id="lpFENCEmitBtn" type="button" onclick="lpFEEmitirNotaCredito()" class="lp-fe-btn lp-fe-btn--violet px-5 py-3 rounded-xl bg-violet-700 text-white font-black">Emitir Nota Crédito</button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div id="lpFEReportDetailModal" class="lp-fe-detail-modal hidden fixed inset-0 z-[2147483002] bg-slate-950/70 backdrop-blur-[3px] px-3 py-4 sm:px-5 lg:px-8 overflow-y-auto">
        <div class="min-h-full flex items-start justify-center py-2 sm:py-4 lg:py-6">
          <div class="lp-fe-modal-card bg-white w-full max-w-[1080px] rounded-[28px] shadow-2xl overflow-hidden border border-slate-200">
            <div class="sticky top-0 z-20 p-5 sm:p-6 bg-slate-900 text-white flex justify-between gap-3 items-center shadow-sm">
              <div><p class="text-xs uppercase font-black text-amber-300">Registro electrónico</p><h3 class="text-xl font-black">Detalle de factura</h3></div>
              <button onclick="lpFEReportCerrarDetalle()" class="lp-fe-btn w-10 h-10 rounded-full bg-white/10 border border-white/20">✕</button>
            </div>
            <div id="lpFEReportDetailContent" class="p-5 sm:p-6 space-y-4 bg-white"></div>
          </div>
        </div>
      </div>`;
    const host=byId('appContent') || document.body;
    host.appendChild(main);
  }

  function setDefaultDates(){
    const f=byId('lpFEFilterFrom'), t=byId('lpFEFilterTo');
    if(f && !f.value) f.value=daysAgoKey(30);
    if(t && !t.value) t.value=dateKeyCO();
  }

  function currentRange(){
    setDefaultDates();
    const from=byId('lpFEFilterFrom')?.value;
    const to=byId('lpFEFilterTo')?.value;
    if(!from||!to) throw new Error('Selecciona fecha inicial y final.');
    if(from>to) throw new Error('La fecha inicial no puede ser posterior a la fecha final.');
    return {
      from, to,
      startISO:new Date(`${from}T00:00:00-05:00`).toISOString(),
      endISO:new Date(`${to}T23:59:59.999-05:00`).toISOString()
    };
  }

  async function loadConfig(){
    const ref=db()?.collection('configuracion').doc('facturacionElectronica');
    if(!ref) throw new Error('Firestore no está disponible.');
    let snap;
    try { snap=await ref.get({source:'server'}); } catch(_){ snap=await ref.get(); }
    state.config=snap.exists?(snap.data()||{}):{};
    return state.config;
  }

  function counterKey(cfg={}){
    return `${String(cfg.prefix||'').trim()}_${String(cfg.resolutionNumber||'').trim()}`.replace(/[^A-Za-z0-9_-]/g,'_') || 'principal';
  }

  async function loadCounter(){
    const cfg=state.config||{};
    if(!cfg.prefix||!cfg.resolutionNumber){ state.counter=null; return null; }
    try {
      const snap=await db().collection('facturacionConsecutivos').doc(counterKey(cfg)).get();
      state.counter=snap.exists?(snap.data()||{}):null;
    } catch(e) {
      console.warn('[Centro FE] No se pudo leer consecutivo:',e);
      state.counter=null;
    }
    return state.counter;
  }

  function renderConfig(){
    const cfg=state.config||{};
    const env=String(cfg.environment||cfg.ambiente||'').toLowerCase();
    const start=Number(cfg.numeroInicial||0), end=Number(cfg.numeroFinal||0);
    const last=Number(state.counter?.ultimoNumero||0);
    const next=last>0?last+1:start;
    const used=start>0&&end>=start&&last>=start ? Math.max(0,last-start+1) : 0;
    const total=start>0&&end>=start ? end-start+1 : 0;
    const pct=total?Math.min(100,(used/total)*100):0;

    if(byId('lpFEConfigEnvBadge')) byId('lpFEConfigEnvBadge').innerHTML=environmentBadge(env);
    if(byId('lpFEConfigSummary')) byId('lpFEConfigSummary').innerHTML=`
      <dt class="font-bold text-gray-500">Estado</dt><dd>${cfg.enabled===true?'<span class="font-black text-green-700">Habilitada</span>':'<span class="font-black text-red-700">Deshabilitada</span>'}</dd>
      <dt class="font-bold text-gray-500">Razón social</dt><dd class="font-semibold">${esc(cfg.company||'-')}</dd>
      <dt class="font-bold text-gray-500">Nombre comercial</dt><dd>${esc(cfg.tradeName||'-')}</dd>
      <dt class="font-bold text-gray-500">NIT</dt><dd>${esc(cfg.nitEmisor||'-')}</dd>
      <dt class="font-bold text-gray-500">Dirección</dt><dd>${esc(cfg.issuerAddress||'-')}</dd>
      <dt class="font-bold text-gray-500">Ciudad</dt><dd>${esc(cfg.issuerCity||'-')}</dd>
      <dt class="font-bold text-gray-500">Teléfono</dt><dd>${esc(cfg.issuerPhone||'-')}</dd>
      <dt class="font-bold text-gray-500">Correo</dt><dd>${esc(cfg.issuerEmail||'-')}</dd>
      <dt class="font-bold text-gray-500">Datos contacto</dt><dd>${esc(cfg.issuerContactPlacement==='footer'?'Pie de factura':cfg.issuerContactPlacement==='none'?'No agregar':'Encabezado')}</dd>
      <dt class="font-bold text-gray-500">Ambiente</dt><dd>${esc(environmentLabel(env))}</dd>
      <dt class="font-bold text-gray-500">Impuesto</dt><dd>${cfg.taxMode==='tax'?`${esc(cfg.taxId||'-')} · ${Number(cfg.taxPercent||0)}%`:'Sin impuesto configurado'}</dd>
      <dt class="font-bold text-gray-500">Software</dt><dd>${esc(cfg.software||'La Parepa POS')}</dd>`;
    if(byId('lpFECounterSummary')) byId('lpFECounterSummary').innerHTML=`
      <div><span class="text-gray-500">Resolución factura:</span> <strong>${esc(cfg.resolutionNumber||'-')}</strong></div>
      <div><span class="text-gray-500">Prefijo factura:</span> <strong>${esc(cfg.prefix||'-')}</strong></div>
      <div class="rounded-xl border border-violet-200 bg-violet-50 p-3 mt-2"><span class="text-violet-700">Resolución Nota Crédito:</span> <strong>${esc(cfg.notaCredito?.resolutionNumber||'-')}</strong> · Prefijo <strong>${esc(cfg.notaCredito?.prefix||'-')}</strong> · ${cfg.notaCredito?.enabled===true?'✅ habilitada':'⛔ deshabilitada'}</div>
      <div><span class="text-gray-500">Rango:</span> <strong>${start||'-'} → ${end||'-'}</strong></div>
      <div><span class="text-gray-500">Último reservado:</span> <strong>${last||'Aún ninguno'}</strong></div>
      <div><span class="text-gray-500">Próximo:</span> <strong class="${next>end&&end>0?'text-red-700':'text-green-700'}">${next||'-'}${next>end&&end>0?' · RANGO AGOTADO':''}</strong></div>
      <div class="h-2 rounded-full bg-gray-200 overflow-hidden"><div class="h-full bg-amber-400" style="width:${pct.toFixed(2)}%"></div></div>
      <div class="text-xs text-gray-500">${used.toLocaleString('es-CO')} de ${total.toLocaleString('es-CO')} números utilizados/reservados según el contador del sistema.</div>`;

    if(byId('lpFECardEnvironment')) byId('lpFECardEnvironment').innerHTML=environmentBadge(env);
    if(byId('lpFECardNextNumber')) byId('lpFECardNextNumber').textContent=next?`${cfg.prefix||''}${next}`:'—';
    if(byId('lpFECardRange')) byId('lpFECardRange').textContent=start&&end?`Rango ${start} – ${end}`:'Rango sin configurar';

    const notice=byId('lpFEReportEnvironmentNotice');
    if(notice){
      if(env==='produccion'){
        notice.innerHTML='✅ <strong>Producción:</strong> los documentos autorizados en este ambiente se tratan como facturación fiscal real. Verifica siempre resolución y rango vigentes.';
      } else if(env==='habilitacion'){
        notice.innerHTML='🧪 <strong>Habilitación / pruebas:</strong> los documentos generados aquí NO deben tratarse como facturas fiscales de producción.';
      } else {
        notice.innerHTML='⛔ <strong>Ambiente sin definir:</strong> configura la facturación antes de emitir documentos.';
      }
    }

    renderProductionShortcutStatus(Boolean(global.lpFEProduccionDesbloqueada?.()));

    const edit=byId('lpFEEditConfigBtn'), top=byId('lpFEReportConfigTop');
    [edit,top].forEach(el=>{
      if(!el) return;
      el.classList.toggle('hidden',!canManage());
    });
  }

  async function loadInvoices(){
    if(state.invoicesLoading) return;
    state.invoicesLoading=true;
    if(byId('lpFEInvoicesStatus')) byId('lpFEInvoicesStatus').textContent='Cargando historial electrónico…';
    try {
      let snap;
      try {
        snap=await db().collection('facturasElectronicas').orderBy('creadoEn','desc').limit(300).get();
      } catch(_) {
        snap=await db().collection('facturasElectronicas').limit(300).get();
      }
      state.invoices=snap.docs.map(d=>({saleId:d.id,_docId:d.id,...d.data()})).sort((a,b)=>{
        return Math.max(timestampMs(b.respuestaActualizadaEn),timestampMs(b.creadoEn))-Math.max(timestampMs(a.respuestaActualizadaEn),timestampMs(a.creadoEn));
      });
      state.invoicePage=0;
      await renderInvoices();
      renderCards();
    } catch(e) {
      console.error('[Centro FE] Error cargando facturas:',e);
      if(byId('lpFEInvoicesStatus')) byId('lpFEInvoicesStatus').textContent=`No se pudo cargar el historial: ${e.message||e}`;
    } finally { state.invoicesLoading=false; }
  }

  async function hydrateInvoiceSales(items){
    await Promise.all(items.map(async inv=>{
      if(inv._saleLoaded) return;
      if(inv.ventaResumen && (inv.ventaResumen.cliente||inv.ventaResumen.fechaISO)){ inv._saleLoaded=true; return; }
      try {
        const snap=await db().collection('ventas').doc(inv.saleId).get();
        if(snap.exists){
          const s=normalizeSale({_docId:snap.id,...snap.data()});
          inv.ventaResumen={
            comanda:s.comanda??s.recibo??null, cliente:s.cliente||'', fechaISO:s.fechaISO||s.fecha||'',
            totalCobrado:Number(s.totalCobrado ?? s.total ?? 0), formaPago:s.formaPago||s.metodoPago||'', tipoPedido:s.tipoPedido||''
          };
        }
      } catch(_){}
      inv._saleLoaded=true;
    }));
  }

  function filteredInvoices(){
    const q=String(byId('lpFEInvoiceSearch')?.value||'').trim().toLowerCase();
    const st=String(byId('lpFEInvoiceStatus')?.value||'todos');
    const env=String(byId('lpFEInvoiceEnv')?.value||'todos');
    return state.invoices.filter(inv=>{
      if(st!=='todos' && invoiceState(inv)!==st) return false;
      if(env!=='todos' && String(inv.environment||'').toLowerCase()!==env) return false;
      if(q){
        const hay=[inv.saleId,inv.prefix,inv.number,inv.cufe,inv.uuid_dian,inv.statusCode,inv.ventaResumen?.cliente,inv.ventaResumen?.comanda].join(' ').toLowerCase();
        if(!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function storageBadge(inv={}){
    const st=String(inv.backupStorage?.estado||'').toLowerCase();
    const count=Number(inv.backupStorage?.archivosRespaldados||Object.keys(inv.documentosStorage||{}).filter(k=>['pdf','xml','attached'].includes(k)&&inv.documentosStorage?.[k]?.path).length||0);
    if(st==='completo'||count===3) return '<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-green-100 text-green-800">☁️ 3/3</span>';
    if(count>0||st==='parcial') return `<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-amber-100 text-amber-800">☁️ ${count}/3</span>`;
    if(st==='error') return '<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-red-100 text-red-800">Storage error</span>';
    return '<span class="inline-flex px-2 py-1 rounded-full text-xs font-black bg-gray-100 text-gray-700">Sin respaldo</span>';
  }

  async function backupInvoiceDocuments(saleId){
    if(!saleId) return;
    try{
      const funcs=global.firebase?.app?.().functions ? global.firebase.app().functions('us-central1') : null;
      if(!funcs) return alert('Firebase Functions no está disponible.');
      const btns=[...document.querySelectorAll(`[data-lp-fe-backup="${CSS.escape(String(saleId))}"]`)];
      btns.forEach(b=>{b.disabled=true;b.textContent='Respaldando…';});
      const response=await window.lpFiscalCallable(funcs,'respaldarDocumentosElectronicos')({saleId:String(saleId)});
      const result=response?.data||{};
      if(result.estado==='completo') alert('PDF, XML y AttachedDocument quedaron respaldados en '+(window.lpFiscalBridgeStatus?.().transport==='cloudflare'?'Cloudflare R2':'Firebase Storage')+'.');
      else alert(`Respaldo parcial: ${result.archivosRespaldados||0} de 3 archivos.`);
      await loadInvoices();
    }catch(e){
      console.error(e);
      alert(String(e?.message||'No se pudo respaldar la factura.').replace(/^FirebaseError:\s*/i,''));
      await loadInvoices();
    }
  }

  async function renderInvoices(){
    const list=filteredInvoices();
    const pages=Math.max(1,Math.ceil(list.length/INVOICE_PAGE_SIZE));
    if(state.invoicePage>=pages) state.invoicePage=pages-1;
    const start=state.invoicePage*INVOICE_PAGE_SIZE;
    const items=list.slice(start,start+INVOICE_PAGE_SIZE);
    await hydrateInvoiceSales(items);

    const body=byId('lpFEInvoicesBody');
    if(body){
      body.innerHTML=items.length?items.map(inv=>{
        const s=inv.ventaResumen||{};
        const doc=`${inv.prefix||''}${inv.number||''}`||'-';
        const cufe=String(inv.cufe||inv.uuid_dian||'');
        const authorized=invoiceState(inv)==='autorizado';
        const rejected=invoiceState(inv)==='rechazado';
        return `<tr class="border-b hover:bg-gray-50">
          <td class="p-3"><div class="font-black">${esc(doc)}</div>${inv.automaticoQr===true||inv.origenEmision==='qr_la_parepa_automatico'?'<div class="mt-1 inline-flex rounded-full bg-emerald-100 px-2 py-1 text-[10px] font-black text-emerald-800">QR automático</div>':''}<div class="text-xs text-gray-500 mt-1">DIAN ${esc(inv.statusCode||'-')}</div></td>
          <td class="p-3"><div class="font-bold">${esc(s.comanda??'-')}</div><div class="text-[11px] text-gray-400 max-w-[140px] truncate" title="${esc(inv.saleId)}">${esc(inv.saleId)}</div></td>
          <td class="p-3">${esc(s.cliente||'-')}</td>
          <td class="p-3 text-right font-black">${money(s.totalCobrado||0)}</td>
          <td class="p-3">${environmentBadge(inv.environment)}</td>
          <td class="p-3">${stateBadge(inv)}</td>
          <td class="p-3">${storageBadge(inv)}</td>
          <td class="p-3"><div class="max-w-[180px] truncate font-mono text-xs" title="${esc(cufe)}">${esc(cufe||'-')}</div></td>
          <td class="p-3">${esc(formatDate(inv.respuestaActualizadaEn||inv.creadoEn))}</td>
          <td class="p-3"><div class="flex flex-wrap gap-1">
            <button onclick="lpFEReportDetalle('${esc(inv.saleId)}')" class="lp-fe-btn lp-fe-btn--dark px-2 py-1.5 rounded-lg bg-slate-800 text-white text-xs font-bold">Detalle</button>
            ${authorized?`<button onclick="lpFEDescargarVenta('${esc(inv.saleId)}','pdf')" class="lp-fe-btn lp-fe-btn--success px-2 py-1.5 rounded-lg bg-green-700 text-white text-xs font-bold">PDF</button><button onclick="lpFEDescargarVenta('${esc(inv.saleId)}','xml')" class="lp-fe-btn lp-fe-btn--dark px-2 py-1.5 rounded-lg bg-gray-700 text-white text-xs font-bold">XML</button>`:''}
            ${authorized&&String(inv.backupStorage?.estado||'')!=='completo'?`<button data-lp-fe-backup="${esc(inv.saleId)}" onclick="lpFEReportRespaldar('${esc(inv.saleId)}')" class="lp-fe-btn lp-fe-btn--info px-2 py-1.5 rounded-lg bg-blue-700 text-white text-xs font-bold">☁️ Respaldar</button>`:''}
            ${rejected&&canManage()?`<button onclick="lpFEReportCorregirFactura('${esc(inv.saleId)}')" class="lp-fe-btn lp-fe-btn--warning px-2 py-1.5 rounded-lg bg-amber-500 text-slate-950 text-xs font-black">✏️ Corregir</button>`:''}
            ${cufe?`<button onclick="lpFEControlEstado('${esc(inv.saleId)}')" class="lp-fe-btn lp-fe-btn--info px-2 py-1.5 rounded-lg bg-sky-700 text-white text-xs font-bold">↻ DIAN</button><button onclick="lpFEReportCopiar('${esc(cufe)}')" class="lp-fe-btn px-2 py-1.5 rounded-lg border text-xs font-bold">CUFE</button>`:''}
            ${authorized&&canManage()?`<button onclick="lpFEControlReenviar('${esc(inv.saleId)}','${esc(inv?.cliente?.email||inv?.ultimoReenvioCorreo?.email||'')}')" class="lp-fe-btn lp-fe-btn--violet px-2 py-1.5 rounded-lg bg-violet-700 text-white text-xs font-bold">✉</button>`:''}
          </div></td>
        </tr>`;
      }).join(''):`<tr><td colspan="10" class="p-8 text-center text-gray-500">No hay registros que coincidan con los filtros.</td></tr>`;
    }
    if(byId('lpFEInvoicesStatus')) byId('lpFEInvoicesStatus').textContent=`${list.length} registros coinciden · historial cargado: ${state.invoices.length} documentos (máx. 300 por actualización).`;
    if(byId('lpFEInvoicesPage')) byId('lpFEInvoicesPage').textContent=`Página ${state.invoicePage+1} de ${pages}`;
    if(byId('lpFEInvoicesPrev')) byId('lpFEInvoicesPrev').disabled=state.invoicePage<=0;
    if(byId('lpFEInvoicesNext')) byId('lpFEInvoicesNext').disabled=state.invoicePage>=pages-1;
  }

  function renderCards(){
    const list=state.invoices;
    const auth=list.filter(x=>invoiceState(x)==='autorizado').length;
    const issues=list.filter(x=>['rechazado','error'].includes(invoiceState(x))).length;
    if(byId('lpFECardAuthorized')) byId('lpFECardAuthorized').textContent=String(auth);
    if(byId('lpFECardIssues')) byId('lpFECardIssues').textContent=String(issues);
    const latest=list.find(x=>x.certificate_days_left!=null||x.resolution_days_left!=null);
    if(byId('lpFECardValidity')){
      byId('lpFECardValidity').innerHTML=latest
        ? `Certificado: <b>${esc(latest.certificate_days_left??'—')} d</b><br>Resolución: <b>${esc(latest.resolution_days_left??'—')} d</b>`
        : 'Sin dato reciente';
    }
  }

  async function loadSales(reset=true){
    if(state.salesLoading) return;
    if(!canView()) return alert('No tienes permiso para consultar este reporte.');
    state.salesLoading=true;
    try {
      const range=currentRange();
      if(reset){ state.salesPages=[]; state.salesPageIndex=0; state.selectedSaleId=null; renderSelectedSaleBar(); }
      const target=state.salesPageIndex;
      if(state.salesPages[target]){
        renderSales();
        return;
      }
      let q=db().collection('ventas')
        .where('fechaISO','>=',range.startISO)
        .where('fechaISO','<=',range.endISO)
        .orderBy('fechaISO','desc');
      if(target>0){
        const prev=state.salesPages[target-1];
        if(!prev?.lastDoc){ state.salesPageIndex=Math.max(0,target-1); renderSales(); return; }
        q=q.startAfter(prev.lastDoc);
      }
      const snap=await q.limit(PAGE_SIZE).get();
      const data=snap.docs.map(d=>normalizeSale({_docId:d.id,...d.data()}));
      state.salesPages[target]={data,lastDoc:snap.docs[snap.docs.length-1]||null,hasNext:snap.size===PAGE_SIZE};
      renderSales();
    } catch(e){
      console.error('[Centro FE] Error cargando ventas:',e);
      if(byId('lpFESalesStatus')) byId('lpFESalesStatus').textContent=`No se pudieron cargar las ventas: ${e.message||e}`;
    } finally { state.salesLoading=false; }
  }

  function saleFromLoadedPages(saleId){
    const sid=String(saleId||'');
    for(const page of state.salesPages){
      const found=(page?.data||[]).find(s=>String(s._docId||'')===sid);
      if(found) return found;
    }
    return null;
  }

  function renderSelectedSaleBar(){
    const sale=saleFromLoadedPages(state.selectedSaleId);
    const text=byId('lpFESelectedSaleText');
    const btn=byId('lpFEInvoiceSelectedBtn');
    if(!sale){
      if(text) text.textContent='Ninguna venta seleccionada.';
      if(btn) btn.disabled=true;
      return;
    }
    const canceled=isCancelled(sale);
    const authorized=saleFEState(sale)==='autorizado';
    if(text) text.innerHTML=`Venta N.º <b>${esc(numeroVentaV322(sale))}</b> (interno: ${esc(numeroInternoV322(sale))}) · ${esc(sale.cliente||'Consumidor final')} · <b>${money(sale.totalCobrado??sale.total)}</b> · ${esc(formatDate(sale.fechaISO||sale.fecha))}`;
    if(btn){
      btn.disabled=!canManage()||canceled||authorized;
      btn.textContent=authorized?'✅ Ya está facturada':canceled?'⛔ Venta cancelada':'🧾 Facturar venta seleccionada';
    }
  }

  function selectSale(saleId){
    state.selectedSaleId=String(saleId||'');
    renderSelectedSaleBar();
    renderSales();
  }

  async function invoiceSelected(){
    if(!state.selectedSaleId) return alert('Selecciona primero la venta que deseas facturar.');
    return invoiceSale(state.selectedSaleId);
  }

  async function searchExactSale(){
    const raw=String(byId('lpFEExactSaleSearch')?.value||'').trim();
    if(!raw) return alert('Escribe el ID de venta, número de comanda o recibo.');
    if(!canView()) return alert('No tienes permiso para consultar ventas.');
    const found=new Map();
    const salesRef=db().collection('ventas');
    const addSnap=(snap)=>{ if(snap?.exists) found.set(snap.id,normalizeSale({_docId:snap.id,...snap.data()})); };
    const addQuery=(snap)=>{ snap?.docs?.forEach(d=>found.set(d.id,normalizeSale({_docId:d.id,...d.data()}))); };
    try{ addSnap(await salesRef.doc(raw).get()); }catch(_){}
    const values=[raw];
    if(/^\d+$/.test(raw)) values.push(Number(raw));
    const tasks=[];
    for(const field of ['comanda','recibo']) for(const value of values) tasks.push(salesRef.where(field,'==',value).limit(20).get());
    const results=await Promise.allSettled(tasks);
    results.forEach(x=>{ if(x.status==='fulfilled') addQuery(x.value); });
    const data=[...found.values()].sort((a,b)=>String(b.fechaISO||b.fecha||'').localeCompare(String(a.fechaISO||a.fecha||'')));
    if(!data.length) return alert('No encontré una venta con ese ID, comanda o recibo. Prueba también con el rango de fechas.');
    state.salesPages=[{data,lastDoc:null,hasNext:false,exact:true}];
    state.salesPageIndex=0;
    state.selectedSaleId=data.length===1?String(data[0]._docId):null;
    renderSales();
    renderSelectedSaleBar();
  }

  async function allHistory(){
    if(byId('lpFEFilterFrom')) byId('lpFEFilterFrom').value='2000-01-01';
    if(byId('lpFEFilterTo')) byId('lpFEFilterTo').value=dateKeyCO();
    await loadSales(true);
  }

  function currentSalesFiltered(){
    const page=state.salesPages[state.salesPageIndex]?.data||[];
    const q=String(byId('lpFEFilterSearch')?.value||'').trim().toLowerCase();
    const st=String(byId('lpFEFilterStatus')?.value||'todos');
    return page.filter(s=>{
      if(st!=='todos'&&saleFEState(s)!==st) return false;
      if(q){
        const hay=[s._docId,s.comanda,s.recibo,s.cliente,s.tipoPedido,s.formaPago,s.metodoPago].join(' ').toLowerCase();
        if(!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderSales(){
    const rows=currentSalesFiltered();
    const body=byId('lpFESalesBody');
    if(body){
      body.innerHTML=rows.length?rows.map(s=>{
        const fe=s.facturacionElectronica||{};
        const canceled=isCancelled(s);
        const authorized=saleFEState(s)==='autorizado';
        const action=canManage()
          ? (canceled
            ? '<span class="text-xs font-bold text-red-600">Venta cancelada</span>'
            : authorized
              ? `<button onclick="lpFEReportDetalle('${esc(s._docId)}')" class="lp-fe-btn lp-fe-btn--dark px-3 py-2 rounded-lg bg-slate-800 text-white text-xs font-bold">Ver factura</button>`
              : `<button onclick="lpFEReportFacturarVenta('${esc(s._docId)}')" class="lp-fe-btn lp-fe-btn--success px-3 py-2 rounded-lg bg-emerald-600 text-white text-xs font-black">${saleFEState(s)==='rechazado'?'Corregir / reenviar mismo #':'Emitir factura'}</button>`)
          : (authorized?`<button onclick="lpFEReportDetalle('${esc(s._docId)}')" class="lp-fe-btn lp-fe-btn--dark px-3 py-2 rounded-lg bg-slate-800 text-white text-xs font-bold">Ver factura</button>`:'<span class="text-xs text-gray-500">Solo lectura</span>');
        const checked=String(state.selectedSaleId||'')===String(s._docId||'')?'checked':'';
        return `<tr class="border-b ${canceled?'bg-red-50':''} ${checked?'ring-1 ring-inset ring-red-200 bg-red-50/40':''}">
          <td class="p-3 text-center"><input type="radio" name="lpFESelectedSale" ${checked} onchange="lpFEReportSeleccionarVenta('${esc(s._docId)}')" class="w-4 h-4 accent-red-600" aria-label="Seleccionar venta"></td>
          <td class="p-3">${esc(formatDate(s.fechaISO||s.fecha))}</td>
          <td class="p-3 font-black"><div class="text-sm">${esc(numeroVentaV322(s))}</div><div class="text-[11px] text-gray-500 font-normal">Interno: ${esc(numeroInternoV322(s))}</div></td>
          <td class="p-3"><div class="font-semibold">${esc(s.cliente||'Consumidor final')}</div><div class="text-[11px] text-gray-400 max-w-[170px] truncate" title="${esc(s._docId)}">${esc(s._docId)}</div></td>
          <td class="p-3">${esc(s.tipoPedido||'-')}<div class="text-xs text-gray-500">${esc(s.formaPago||s.metodoPago||'-')}</div></td>
          <td class="p-3 text-right font-black">${money(s.totalCobrado??s.total)}</td>
          <td class="p-3">${saleStateBadge(s)}${authorized&&fe.prefix?`<div class="text-xs font-bold mt-1">${esc(fe.prefix)}${esc(fe.number||'')}</div>`:''}</td>
          <td class="p-3">${action}</td>
        </tr>`;
      }).join(''):`<tr><td colspan="8" class="p-8 text-center text-gray-500">No hay ventas visibles con estos filtros en esta página.</td></tr>`;
    }
    const p=state.salesPages[state.salesPageIndex]||{data:[],hasNext:false};
    if(byId('lpFESalesStatus')) byId('lpFESalesStatus').textContent=`Página consultada: ${p.data.length} ventas · visibles con filtro: ${rows.length}.`;
    if(byId('lpFESalesPage')) byId('lpFESalesPage').textContent=`Página ${state.salesPageIndex+1}`;
    if(byId('lpFESalesPrev')) byId('lpFESalesPrev').disabled=state.salesPageIndex<=0;
    if(byId('lpFESalesNext')) byId('lpFESalesNext').disabled=!p.hasNext;
    renderSelectedSaleBar();
  }

  async function invoiceBySaleId(saleId){
    let inv=state.invoices.find(x=>x.saleId===saleId);
    if(inv) return inv;
    const snap=await db().collection('facturasElectronicas').doc(saleId).get();
    if(!snap.exists) return null;
    inv={saleId:snap.id,_docId:snap.id,...snap.data()};
    return inv;
  }

  async function detail(saleId){
    try {
      const inv=await invoiceBySaleId(saleId);
      if(!inv) return alert('Esta venta todavía no tiene registro de factura electrónica.');
      await hydrateInvoiceSales([inv]);
      const s=inv.ventaResumen||{};
      const err=Array.isArray(inv.errorMessage)?inv.errorMessage.join('\n'):typeof inv.errorMessage==='object'?JSON.stringify(inv.errorMessage,null,2):String(inv.errorMessage||'');
      const authorized=invoiceState(inv)==='autorizado';
      const cufe=String(inv.cufe||inv.uuid_dian||'');
      byId('lpFEReportDetailContent').innerHTML=`
        <div class="flex flex-wrap gap-2">${environmentBadge(inv.environment)} ${stateBadge(inv)}</div>
        <div class="grid sm:grid-cols-2 gap-3 text-sm">
          <div class="rounded-xl bg-gray-50 p-3"><span class="text-gray-500">Documento</span><div class="font-black text-lg">${esc(inv.prefix||'')}${esc(inv.number||'')}</div></div>
          <div class="rounded-xl bg-gray-50 p-3"><span class="text-gray-500">Venta / comanda</span><div class="font-black">${esc(s.comanda??'-')}</div></div>
          <div class="rounded-xl bg-gray-50 p-3"><span class="text-gray-500">Cliente</span><div class="font-black">${esc(s.cliente||'-')}</div></div>
          <div class="rounded-xl bg-gray-50 p-3"><span class="text-gray-500">Total venta</span><div class="font-black">${money(s.totalCobrado||0)}</div></div>
          <div class="rounded-xl bg-gray-50 p-3"><span class="text-gray-500">Código DIAN</span><div class="font-black">${esc(inv.statusCode||'-')}</div></div>
          <div class="rounded-xl bg-gray-50 p-3"><span class="text-gray-500">Actualizado</span><div class="font-black">${esc(formatDate(inv.respuestaActualizadaEn||inv.creadoEn))}</div></div>
        </div>
        <div class="rounded-xl border p-3 text-sm"><div class="font-black">Mensaje DIAN</div><div class="mt-1">${esc(inv.statusMessage||inv.statusDescription||inv.message||'-')}</div></div>
        ${err?`<div class="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm"><div class="font-black">Detalle / notificaciones DIAN</div><pre class="whitespace-pre-wrap text-xs mt-2">${esc(err)}</pre></div>`:''}
        ${inv.diagnosticoError?`<div class="rounded-xl border ${inv.diagnosticoError.nivel==='critico'?'border-red-300 bg-red-50':'border-amber-300 bg-amber-50'} p-4 text-sm">
          <div class="font-black text-base">${esc(inv.diagnosticoError.titulo||'Diagnóstico del error')}</div>
          <div class="mt-1">${esc(inv.diagnosticoError.resumen||'')}</div>
          ${inv.diagnosticoError.codigoPrincipal?`<div class="mt-2 text-xs font-bold">Código: ${esc(inv.diagnosticoError.codigoPrincipal)}</div>`:''}
          ${Array.isArray(inv.diagnosticoError.camposARevisar)&&inv.diagnosticoError.camposARevisar.length?`<div class="mt-3 space-y-2">${inv.diagnosticoError.camposARevisar.map(g=>`<div class="bg-white/80 border rounded-lg p-2"><b>${esc(g.campo||'Dato')}</b><div class="text-xs mt-1">${esc(g.detalle||'')}</div><div class="text-xs mt-1">→ ${esc(g.accion||'')}</div></div>`).join('')}</div>`:''}
          <div class="mt-3 font-bold">${inv.diagnosticoError.puedeReenviarMismoConsecutivo===true?'✅ Se puede corregir y reenviar conservando exactamente el mismo consecutivo.':inv.diagnosticoError.requiereConsultaAntesReenvio===true?'⛔ No reenvíes todavía: primero confirma estado DIAN por CUFE/UUID.':'⚠️ Requiere revisión antes de reenviar.'}</div>
        </div>`:''}
        <div class="rounded-xl border p-3 text-sm"><div class="font-black">CUFE / UUID</div><div class="break-all font-mono text-xs mt-1">${esc(cufe||'-')}</div></div>
        ${inv.QRStr?`<div class="rounded-xl border border-sky-100 bg-sky-50 p-3 text-sm"><div class="font-black">QR DIAN almacenado</div><div class="text-xs text-gray-600 mt-1 break-all max-h-24 overflow-auto">${esc(inv.QRStr)}</div></div>`:''}
        <div class="grid sm:grid-cols-2 gap-3">
          <div class="rounded-xl border p-3 text-sm"><div class="font-black">Correo automático</div><div class="mt-1">${inv.send_email_success===true?'✅ Enviado':inv.send_email_success===false?'⚠️ No confirmado':'—'}${inv.send_email_date_time?` · ${esc(inv.send_email_date_time)}`:''}</div></div>
          <div class="rounded-xl border p-3 text-sm"><div class="font-black">Vigencias</div><div class="mt-1">Certificado: <b>${esc(inv.certificate_days_left??'—')} días</b> · Resolución: <b>${esc(inv.resolution_days_left??'—')} días</b></div></div>
          <div class="rounded-xl border p-3 text-sm"><div class="font-black">Verificación adicional DIAN</div><div class="mt-1">${inv.verificadoDian===true?'✅ CUFE confirmado nuevamente en DIAN':String(inv.estadoVerificacionDian||'').toLowerCase()==='pendiente'||['confirmando_dian','pendiente_verificacion'].includes(String(inv.estado||'').toLowerCase())?'⏳ Consulta CUFE pendiente':'—'}</div></div>
        </div>
        <div class="rounded-xl border p-3 text-sm"><div class="font-black">Respaldo de documentos</div><div class="mt-2">${storageBadge(inv)}</div><div class="text-xs text-gray-500 mt-2">Los archivos se guardan en Firebase Storage; Firestore conserva únicamente rutas y metadatos.</div></div>
        <div class="flex flex-wrap gap-2">
          ${authorized?`<button onclick="lpFEDescargarVenta('${esc(saleId)}','pdf')" class="lp-fe-btn lp-fe-btn--success px-4 py-2 rounded-xl bg-green-700 text-white font-bold">PDF</button><button onclick="lpFEDescargarVenta('${esc(saleId)}','xml')" class="lp-fe-btn lp-fe-btn--dark px-4 py-2 rounded-xl bg-gray-800 text-white font-bold">XML</button><button onclick="lpFEDescargarVenta('${esc(saleId)}','attached')" class="lp-fe-btn lp-fe-btn--info px-4 py-2 rounded-xl bg-blue-700 text-white font-bold">AttachedDocument</button>`:''}
          ${authorized&&String(inv.backupStorage?.estado||'')!=='completo'?`<button data-lp-fe-backup="${esc(saleId)}" onclick="lpFEReportRespaldar('${esc(saleId)}')" class="lp-fe-btn lp-fe-btn--info px-4 py-2 rounded-xl bg-sky-700 text-white font-bold">☁️ Respaldar en Storage</button>`:''}
          ${authorized&&inv.verificadoDian===true&&canManage()?`<button onclick="lpFEAbrirNotaCredito('${esc(saleId)}')" class="lp-fe-btn lp-fe-btn--violet px-4 py-2 rounded-xl bg-violet-700 text-white font-black">↩️ Crear Nota Crédito</button>`:''}
          ${invoiceState(inv)==='rechazado'&&canManage()?`<button onclick="lpFEReportCorregirFactura('${esc(saleId)}')" class="lp-fe-btn lp-fe-btn--warning px-4 py-2 rounded-xl bg-amber-500 text-slate-950 font-black">✏️ Corregir ${esc(inv.prefix||'')}${esc(inv.number||'')}</button>`:''}
          ${cufe?`<button onclick="lpFEControlEstado('${esc(saleId)}')" class="lp-fe-btn lp-fe-btn--info px-4 py-2 rounded-xl bg-sky-700 text-white font-bold">↻ Consultar estado DIAN</button><button onclick="lpFEReportCopiar('${esc(cufe)}')" class="lp-fe-btn px-4 py-2 rounded-xl border font-bold">Copiar CUFE</button>`:''}
          ${authorized&&canManage()?`<button onclick="lpFEControlReenviar('${esc(saleId)}','${esc(inv?.cliente?.email||inv?.ultimoReenvioCorreo?.email||'')}')" class="lp-fe-btn lp-fe-btn--violet px-4 py-2 rounded-xl bg-violet-700 text-white font-bold">✉ Reenviar correo</button>`:''}
          ${authorized?`<button onclick="lpFEControlTrazabilidad('${esc(saleId)}','${esc(inv?.cliente?.email||inv?.ultimoReenvioCorreo?.email||'')}')" class="lp-fe-btn lp-fe-btn--violet px-4 py-2 rounded-xl bg-indigo-700 text-white font-bold">📬 Trazabilidad correo</button>`:''}
        </div>`;
      byId('lpFEReportDetailModal').classList.remove('hidden');
    } catch(e){ console.error(e); alert(e.message||'No se pudo abrir el detalle.'); }
  }

  async function invoiceSale(saleId){
    if(!canManage()) return alert('Solo el administrador puede facturar ventas desde Reportes.');
    try {
      const snap=await db().collection('ventas').doc(String(saleId)).get();
      if(!snap.exists) return alert('La venta ya no existe en Firestore.');
      const sale=normalizeSale({_docId:snap.id,...snap.data()});
      if(isCancelled(sale)) return alert('Una venta cancelada no puede facturarse.');
      if(typeof global.lpAbrirFacturaElectronicaVenta!=='function') return alert('El módulo de facturación electrónica aún no está cargado.');
      await global.lpAbrirFacturaElectronicaVenta(sale,-1);
    } catch(e){ console.error(e); alert(e.message||'No se pudo preparar la venta para facturar.'); }
  }

  function switchTab(tab){
    byId('lpFEPanelAuditoria')?.classList.add('hidden');
    const auditBtn=byId('lpFETabAuditoria');
    if(auditBtn) auditBtn.className='lp-fe-btn px-4 py-2.5 rounded-xl font-black';
    state.activeTab=['ventas','facturas','config'].includes(tab)?tab:'ventas';
    ['ventas','facturas','config'].forEach(x=>{
      byId(`lpFEPanel${x[0].toUpperCase()+x.slice(1)}`)?.classList.toggle('hidden',x!==state.activeTab);
      const btn=byId(x==='ventas'?'lpFETabVentas':x==='facturas'?'lpFETabFacturas':'lpFETabConfig');
      if(btn){
        btn.className=`lp-fe-btn ${x===state.activeTab?'lp-fe-btn--warning':' '} px-4 py-2.5 rounded-xl font-black`;
      }
    });
    if(state.activeTab==='facturas'&&!state.invoices.length) loadInvoices();
    if(state.activeTab==='config') refreshConfig();
  }

  async function refreshConfig(){
    try { await loadConfig(); await loadCounter(); renderConfig(); }
    catch(e){ console.error(e); alert(e.message||'No se pudo cargar la configuración.'); }
  }

  async function refreshAll(){
    await refreshConfig();
    await Promise.all([loadInvoices(),loadSales(true)]);
  }

  function openConfig(){
    if(!canManage()) return alert('La configuración solo puede editarla el administrador.');
    if(typeof global.lpAbrirConfigFacturacion==='function') global.lpAbrirConfigFacturacion();
  }

  async function salesPage(delta){
    const next=state.salesPageIndex+Number(delta||0);
    if(next<0) return;
    if(delta>0&&!state.salesPages[state.salesPageIndex]?.hasNext) return;
    state.salesPageIndex=next;
    await loadSales(false);
  }

  function invoicePage(delta){
    const list=filteredInvoices();
    const pages=Math.max(1,Math.ceil(list.length/INVOICE_PAGE_SIZE));
    const next=state.invoicePage+Number(delta||0);
    if(next<0||next>=pages) return;
    state.invoicePage=next;
    renderInvoices();
  }

  function invoiceFilterChanged(){
    state.invoicePage=0;
    renderInvoices();
  }

  function setRange(days){
    if(byId('lpFEFilterTo')) byId('lpFEFilterTo').value=dateKeyCO();
    if(byId('lpFEFilterFrom')) byId('lpFEFilterFrom').value=daysAgoKey(Number(days||0));
    loadSales(true);
  }

  async function copyText(text){
    try { await navigator.clipboard.writeText(String(text||'')); }
    catch(_){
      const ta=document.createElement('textarea'); ta.value=String(text||''); document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove();
    }
    alert('CUFE copiado.');
  }

  function exportCSV(){
    const list=filteredInvoices();
    if(!list.length) return alert('No hay facturas visibles para exportar.');
    const rows=[['Documento','Venta ID','Comanda','Cliente','Total','Ambiente','Estado','Codigo DIAN','CUFE','Fecha']];
    list.forEach(inv=>{
      const s=inv.ventaResumen||{};
      rows.push([`${inv.prefix||''}${inv.number||''}`,inv.saleId,s.comanda??'',s.cliente||'',s.totalCobrado||0,inv.environment||'',invoiceState(inv),inv.statusCode||'',inv.cufe||inv.uuid_dian||'',formatDate(inv.respuestaActualizadaEn||inv.creadoEn)]);
    });
    const csv='\ufeff'+rows.map(r=>r.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(';')).join('\r\n');
    const blob=new Blob([csv],{type:'text/csv;charset=utf-8'});
    const url=URL.createObjectURL(blob); const a=document.createElement('a'); a.href=url; a.download=`facturacion-electronica-${dateKeyCO()}.csv`; document.body.appendChild(a); a.click(); a.remove(); setTimeout(()=>URL.revokeObjectURL(url),3000);
  }

  async function openCenter(){
    if(!canView()) return alert('Este reporte está disponible para administración y contabilidad.');
    createView();
    if(typeof global.lpMostrarVistaPrincipal==='function') global.lpMostrarVistaPrincipal('facturacionElectronicaVista');
    else {
      document.querySelectorAll('#appContent main').forEach(x=>x.classList.add('hidden'));
      byId('facturacionElectronicaVista')?.classList.remove('hidden');
    }
    setDefaultDates();
    renderConfig();
    if(!state.initialized){
      state.initialized=true;
      await refreshAll();
    } else {
      await refreshConfig();
      renderSales();
      renderInvoices();
    }
    global.scrollTo({top:0,behavior:'smooth'});
  }

  function init(){
    createView();
    setDefaultDates();
    global.addEventListener('lp:facturacion-electronica-actualizada', async ()=>{
      await Promise.all([loadInvoices(), loadSales(true)]);
    });
    global.addEventListener('lp:fe-production-unlock-changed', (event)=>{
      renderProductionShortcutStatus(Boolean(event?.detail?.unlocked));
    });
  }



  function callable(name,data={}){
    const f=global.firebase?.app?.().functions?.('us-central1');
    if(!f) throw new Error('Firebase Functions no está disponible.');
    return window.lpFiscalCallable(f,name)(data);
  }

  function creditNoteLineHtml(g,index){
    return `<div class="rounded-xl border p-3 grid grid-cols-[1fr_auto] gap-3 items-center" data-nc-line="${esc(g.lineKey)}">
      <div>
        <div class="font-black">${esc(g.description||'Producto')}</div>
        <div class="text-xs text-gray-500 mt-1">Precio: ${money(g.unitPrice||0)} · Facturada: ${esc(g.originalQty||0)} · Ya acreditada: ${esc(g.creditedQty||0)} · Disponible: <b>${esc(g.availableQty||0)}</b></div>
      </div>
      <div class="w-28">
        <label class="text-[10px] uppercase font-black text-gray-500">Cantidad</label>
        <input type="number" min="0" max="${esc(g.availableQty||0)}" step="1" value="0" data-nc-qty="${esc(g.lineKey)}" oninput="lpFENCCalc()" class="w-full border rounded-lg p-2 text-center font-black" />
      </div>
    </div>`;
  }

  async function openCreditNote(saleId){
    if(!canManage()) return alert('Solo administración puede emitir Notas Crédito.');
    try{
      const response=await callable('prepararNotaCredito',{saleId:String(saleId)});
      const d=response?.data||{};
      state.creditNoteDraft=d;
      state.creditNoteRequestId=(global.crypto?.randomUUID?.()||`${Date.now()}_${Math.random().toString(36).slice(2)}`).replace(/[^A-Za-z0-9_-]/g,'');
      byId('lpFENCOriginal').innerHTML=`<strong>Factura original:</strong> ${esc(d.invoice?.prefix||'')}${esc(d.invoice?.number||'')} · ${money(d.invoice?.total||0)}<br><strong>Fecha:</strong> ${esc(d.invoice?.invoiceDate||'-')} · <strong>CUFE/UUID:</strong> <span class="font-mono text-xs break-all">${esc(d.invoice?.uuid_dian||d.invoice?.cufe||'-')}</span>`;
      const sel=byId('lpFENCResolution');
      sel.innerHTML=d.resolution?.resolutionNumber
        ? `<option value="configured">${esc(d.resolution.prefix||'')} · Resolución ${esc(d.resolution.resolutionNumber)} · Rango ${esc(d.resolution.numeroInicial)}–${esc(d.resolution.numeroFinal)}</option>`
        : '<option value="">Sin resolución de Nota Crédito configurada</option>';
      byId('lpFENCDescription').value='';
      byId('lpFENCReason').value='1';
      byId('lpFENCResult').classList.add('hidden');
      byId('lpFENCResult').innerHTML='';
      byId('lpFENCLines').innerHTML=(d.groups||[]).map(creditNoteLineHtml).join('')||'<div class="text-sm text-red-700">No hay cantidades disponibles para acreditar.</div>';
      byId('lpFENCEmitBtn').disabled=Boolean(d.fullAlreadyCredited)||!d.resolution?.resolutionNumber;
      byId('lpFENCEmitBtn').textContent=d.fullAlreadyCredited?'Factura totalmente acreditada':'Emitir Nota Crédito';
      byId('lpFECreditNoteModal').classList.remove('hidden');
      creditReasonChanged();
      calcCredit();
    }catch(e){
      console.error(e);
      alert(String(e?.message||'No se pudo preparar la Nota Crédito.').replace(/^FirebaseError:\s*/i,''));
    }
  }

  function creditReasonChanged(){
    const full=String(byId('lpFENCReason')?.value||'1')==='2';
    const groups=state.creditNoteDraft?.groups||[];
    for(const g of groups){
      const input=document.querySelector(`[data-nc-qty="${CSS.escape(String(g.lineKey))}"]`);
      if(!input) continue;
      input.disabled=full;
      input.value=full?String(g.availableQty||0):'0';
    }
    calcCredit();
  }

  function creditSelections(){
    const groups=state.creditNoteDraft?.groups||[];
    return groups.map(g=>{
      const input=document.querySelector(`[data-nc-qty="${CSS.escape(String(g.lineKey))}"]`);
      return {lineKey:g.lineKey,qty:Math.floor(Math.max(0,Number(input?.value||0)))};
    }).filter(x=>x.qty>0);
  }

  function calcCredit(){
    const groups=state.creditNoteDraft?.groups||[];
    const map=new Map(groups.map(g=>[g.lineKey,g]));
    let total=0;
    for(const s of creditSelections()){
      const g=map.get(s.lineKey);
      if(g) total+=Number(g.unitPrice||0)*Number(s.qty||0);
    }
    byId('lpFENCTotal').textContent=`Productos seleccionados: ${money(total)}`;
  }

  async function emitCreditNote(){
    const d=state.creditNoteDraft;
    if(!d?.saleId) return alert('No hay factura preparada.');
    const reasonCode=Number(byId('lpFENCReason')?.value||0);
    const description=String(byId('lpFENCDescription')?.value||'').trim();
    if(!description) return alert('Escribe el motivo de la Nota Crédito.');
    const selections=creditSelections();
    if(reasonCode===1 && !selections.length) return alert('Selecciona al menos un producto y cantidad para la devolución.');
    const btn=byId('lpFENCEmitBtn');
    btn.disabled=true;
    btn.textContent='Emitiendo Nota Crédito…';
    try{
      const response=await callable('emitirNotaCredito',{
        saleId:d.saleId,
        requestId:state.creditNoteRequestId,
        reasonCode,
        description,
        selections
      });
      const r=response?.data||{};
      const box=byId('lpFENCResult');
      box.classList.remove('hidden');
      box.className=`rounded-2xl border p-4 text-sm ${r.autorizado?'border-green-300 bg-green-50 text-green-900':r.estado==='rechazado'||r.estado==='validacion_error'?'border-red-300 bg-red-50 text-red-900':'border-amber-300 bg-amber-50 text-amber-900'}`;
      box.innerHTML=`<div class="font-black text-base">${r.autorizado?'✅ Nota Crédito autorizada y verificada':'⚠️ Nota Crédito '+esc(r.estado||'pendiente')}</div>
        <div class="mt-2">Documento: <b>${esc(r.prefix||'')}${esc(r.number||'')}</b>${r.total?` · Valor: <b>${money(r.total)}</b>`:''}</div>
        ${r.statusMessage?`<div class="mt-1">DIAN: ${esc(r.statusMessage)}</div>`:''}
        ${r.message?`<div class="mt-1">${esc(r.message)}</div>`:''}`;
      if(r.autorizado){
        btn.textContent='Nota Crédito emitida';
        global.lpFEReportCargarFacturas?.();
      }else{
        btn.disabled=false;
        btn.textContent='Revisar / reintentar según estado';
      }
    }catch(e){
      btn.disabled=false;
      btn.textContent='Emitir Nota Crédito';
      alert(String(e?.message||'No se pudo emitir la Nota Crédito.').replace(/^FirebaseError:\s*/i,''));
    }
  }

  async function correctInvoice(saleId){
    if(!canManage()) return alert('Solo el administrador puede corregir facturas desde Reportes.');
    return invoiceSale(saleId);
  }

  global.lpAbrirCentroFacturacion=openCenter;
  global.lpFEReportTab=switchTab;
  global.lpFEReportActualizarTodo=refreshAll;
  global.lpFEReportBuscarVentas=loadSales;
  global.lpFEReportBuscarVentaExacta=searchExactSale;
  global.lpFEReportTodoHistorico=allHistory;
  global.lpFEReportSeleccionarVenta=selectSale;
  global.lpFEReportFacturarSeleccionada=invoiceSelected;
  global.lpFEReportRenderVentas=renderSales;
  global.lpFEReportVentasPagina=salesPage;
  global.lpFEReportCargarFacturas=loadInvoices;
  global.lpFEReportRenderFacturas=renderInvoices;
  global.lpFEReportFacturaFiltroCambio=invoiceFilterChanged;
  global.lpFEReportFacturasPagina=invoicePage;
  global.lpFEReportDetalle=detail;
  global.lpFEReportRespaldar=backupInvoiceDocuments;
  global.lpFEReportCerrarDetalle=()=>byId('lpFEReportDetailModal')?.classList.add('hidden');
  global.lpFEReportFacturarVenta=invoiceSale;
  global.lpFEReportCorregirFactura=correctInvoice;
  global.lpFEAbrirNotaCredito=openCreditNote;
  global.lpFECerrarNotaCredito=()=>byId('lpFECreditNoteModal')?.classList.add('hidden');
  global.lpFENCReasonChanged=creditReasonChanged;
  global.lpFENCCalc=calcCredit;
  global.lpFEEmitirNotaCredito=emitCreditNote;
  global.lpFEReportAbrirConfig=openConfig;
  global.lpFEReportActualizarConfig=refreshConfig;
  global.lpFEReportRango=setRange;
  global.lpFEReportCopiar=copyText;
  global.lpFEReportExportarCSV=exportCSV;

  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',init,{once:true});
  else init();
})(window);
