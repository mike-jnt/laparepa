/* La Parepa C2.13.30 - Facturación Electrónica Nextpyme / DIAN · Ambiente seguro */
(function (global) {
  'use strict';

  if (global.__LP_FACTURACION_ELECTRONICA_C21323__) return;
  global.__LP_FACTURACION_ELECTRONICA_C21323__ = true;

  const VERSION = 'C2.13.30';
  const CONFIG_PATH = ['configuracion', 'facturacionElectronica'];
  const REGION = 'us-central1';
  const state = {
    venta: null,
    ventaIndex: -1,
    config: null,
    resultado: null,
    busy: false,
    productionConfigUnlocked: false,
    municipalities: [],
    municipalityByCode: new Map(),
    municipalityById: new Map(),
    municipalitiesLoaded: false,
    rutLookupBusy: false,
    existingInvoice: null,
    correctionMode: false
  };

  function role() {
    const raw = String(global.rolActual || localStorage.getItem('rolActual') || '').trim().toLowerCase();
    if (raw === 'administrador') return 'admin';
    if (raw === 'contador' || raw === 'contable') return 'contabilidad';
    return raw;
  }
  function isAdmin() { return role() === 'admin'; }
  function canInvoice() { return ['admin','cajero'].includes(role()); }
  function services() {
    return {
      db: global.firestoreDb || global.firebase?.firestore?.(),
      auth: global.firebaseAuth || global.firebase?.auth?.(),
      functions: global.firebase?.app?.().functions ? global.firebase.app().functions(REGION) : null
    };
  }
  function esc(v) {
    const div = document.createElement('div');
    div.textContent = String(v ?? '');
    return div.innerHTML;
  }
  function money(v) {
    try { return global.formatearCOP?.(Number(v || 0)) || `$${Number(v || 0).toLocaleString('es-CO')}`; }
    catch (_) { return `$${Number(v || 0).toLocaleString('es-CO')}`; }
  }
  function saleId(v) { return String(v?._docId || v?._localId || '').trim(); }
  function isCancelled(v) {
    try { return Boolean(global.esVentaCancelada?.(v)); }
    catch (_) { return String(v?.estado || '').toLowerCase() === 'cancelada'; }
  }
  function configRef() {
    const db = services().db;
    if (!db) throw new Error('Firebase Firestore no está disponible.');
    return db.collection(CONFIG_PATH[0]).doc(CONFIG_PATH[1]);
  }
  function modal(id) { return document.getElementById(id); }
  function bringToFront(el){ if(!el) return; if(el.parentElement!==document.body) document.body.appendChild(el); try{ el.scrollTop=0; }catch(_){} }
  function show(id) { const el=modal(id); if(!el) return; bringToFront(el); el.classList.remove('hidden'); document.body.classList.add('overflow-hidden','lp-fe-modal-open'); }
  function hide(id) { const el=modal(id); if(!el) return; el.classList.add('hidden'); if(!document.querySelector('.lp-fe-modal:not(.hidden), .lp-fe-detail-modal:not(.hidden)')) document.body.classList.remove('overflow-hidden','lp-fe-modal-open'); }
  function setText(id, text) { const el=document.getElementById(id); if(el) el.textContent=String(text ?? ''); }
  function setHtml(id, html) { const el=document.getElementById(id); if(el) el.innerHTML=html; }

  async function loadConfig(force=false) {
    if (state.config && !force) return state.config;
    let snap;
    try { snap = await configRef().get({source:'server'}); }
    catch (_) { snap = await configRef().get(); }
    state.config = snap.exists ? (snap.data() || {}) : {};
    return state.config;
  }

  function knownHabilitationSignature(cfg={}) {
    const prefix=String(cfg.prefix||'').trim().toUpperCase();
    const resolution=String(cfg.resolutionNumber||'').trim();
    const start=Number(cfg.numeroInicial||0);
    return prefix==='SETP' && resolution==='18760000001' && start>=990000000 && start<=995000000;
  }

  function inferEnvironment(cfg={}) {
    const stored=String(cfg.environment||cfg.ambiente||'').trim().toLowerCase();
    if (['habilitacion','produccion'].includes(stored)) return stored;
    return knownHabilitationSignature(cfg) ? 'habilitacion' : '';
  }

  function environmentLabel(env) {
    return env==='produccion' ? 'PRODUCCIÓN' : env==='habilitacion' ? 'HABILITACIÓN / PRUEBAS' : 'SIN DEFINIR';
  }

  function configReady(cfg={}) {
    const env=inferEnvironment(cfg);
    if (!['habilitacion','produccion'].includes(env)) return false;
    if (env==='produccion' && knownHabilitationSignature(cfg)) return false;
    return Boolean(
      cfg.enabled === true &&
      String(cfg.nitEmisor || '').trim() &&
      String(cfg.resolutionNumber || '').trim() &&
      String(cfg.prefix || '').trim() &&
      Number(cfg.numeroInicial) > 0 &&
      Number(cfg.numeroFinal) >= Number(cfg.numeroInicial) &&
      ['none','tax'].includes(String(cfg.taxMode || ''))
    );
  }

  function ensureModals() {
    if (!document.getElementById('lpFacturaElectronicaModal')) {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = `
      <div id="lpFacturaElectronicaModal" class="lp-fe-modal hidden fixed inset-0 z-[2147483000] bg-slate-950/70 backdrop-blur-[3px] px-3 py-4 sm:px-5 lg:px-8 overflow-y-auto">
        <div class="min-h-full flex items-start justify-center py-2 sm:py-4 lg:py-6">
          <div class="lp-fe-modal-card w-full max-w-[1180px] rounded-[28px] bg-white shadow-2xl overflow-hidden border border-yellow-200">
            <div class="sticky top-0 z-20 flex items-center justify-between gap-3 p-5 sm:p-6 bg-yellow-50 border-b border-yellow-100 shadow-sm">
              <div><p class="text-xs font-black uppercase text-yellow-700">DIAN · Nextpyme</p><h3 class="text-xl font-black text-gray-900">🧾 Factura electrónica</h3></div>
              <button type="button" onclick="lpCerrarFacturaElectronica()" class="lp-fe-btn w-10 h-10 rounded-full border bg-white hover:bg-yellow-100">✕</button>
            </div>
            <div class="p-5 sm:p-6 space-y-5 bg-gradient-to-b from-white to-amber-50/30">
              <div id="lpFEVentaResumen" class="rounded-2xl border border-yellow-200 bg-yellow-50 p-4 text-sm shadow-sm"></div>
              <div id="lpFECorrectionBanner" class="hidden rounded-2xl border p-4 text-sm"></div>
              <div id="lpFEEnvironmentBanner" class="hidden rounded-2xl border p-4 text-sm font-bold"></div>
              <div id="lpFEConfigWarning" class="hidden rounded-2xl border border-red-200 bg-red-50 p-4 text-sm text-red-800"></div>
              <div id="lpFEIssuerPreview" class="rounded-2xl border border-red-100 bg-red-50/40 p-4 text-sm shadow-sm"></div>
              <div class="rounded-2xl border p-4 space-y-3 bg-white shadow-sm">
                <div class="flex items-center justify-between gap-3"><div><p class="text-xs font-black uppercase text-red-700">Datos de esta factura</p><h4 class="font-black">Pago y observaciones</h4></div><span class="text-xs text-gray-500">Puedes cambiarlos antes de emitir</span></div>
                <div class="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div><label class="text-xs font-bold text-gray-600">Forma de pago</label><select id="lpFEPaymentForm" class="w-full mt-1 border rounded-xl p-3" onchange="lpFETogglePaymentFields()"><option value="1">Contado</option><option value="2">Crédito</option></select></div>
                  <div><label class="text-xs font-bold text-gray-600">Medio de pago</label><select id="lpFEPaymentMethod" class="w-full mt-1 border rounded-xl p-3"><option value="auto">Automático según la venta (QR la parepa → ID 30)</option><option value="10">Efectivo</option><option value="30">Transferencia débito bancaria</option><option value="42">Consignación bancaria</option><option value="47">Transferencia crédito bancaria</option><option value="71">Instrumento no definido</option><option value="75">Tarjeta de crédito</option></select></div>
                  <div id="lpFECreditDaysWrap" class="hidden"><label class="text-xs font-bold text-gray-600">Plazo en días</label><input id="lpFEDurationDays" type="number" min="1" value="30" class="w-full mt-1 border rounded-xl p-3" /></div>
                </div>
                <div><label class="text-xs font-bold text-gray-600">Observaciones de la factura</label><textarea id="lpFEInvoiceNotes" rows="2" maxlength="500" class="w-full mt-1 border rounded-xl p-3" placeholder="Ej: Venta La Parepa · comanda 20"></textarea></div>
              </div>
              <div>
                <label class="block text-sm font-bold text-gray-700 mb-2">Facturar a</label>
                <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button type="button" id="lpFETipoFinalBtn" onclick="lpFECambiarTipoCliente('final')" class="lp-fe-btn rounded-xl border px-4 py-3 font-bold bg-yellow-400 border-yellow-500">Consumidor final</button>
                  <button type="button" id="lpFETipoIdentBtn" onclick="lpFECambiarTipoCliente('identificado')" class="lp-fe-btn rounded-xl border px-4 py-3 font-bold bg-white border-gray-300">Cliente identificado</button>
                </div>
                <input type="hidden" id="lpFETipoCliente" value="final" />
              </div>
              <div id="lpFEClienteIdentificado" class="hidden grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4 rounded-2xl border p-4 bg-white shadow-sm">
                <div class="md:col-span-2 xl:col-span-3 rounded-xl border border-blue-200 bg-blue-50 p-3">
                  <div class="flex flex-col md:flex-row md:items-end gap-2">
                    <div class="flex-1"><label class="text-xs font-bold text-gray-600">Consultar cliente en RUT/RUES</label><div class="text-[11px] text-gray-500 mt-1">Escribe la cédula o NIT, selecciona el tipo de documento y consulta. Los datos disponibles se autocompletarán.</div></div>
                    <button id="lpFERutLookupBtn" type="button" onclick="lpFEConsultarRutRues()" class="lp-fe-btn lp-fe-btn--info px-4 py-3 rounded-xl bg-blue-700 text-white font-black">🔎 Consultar DIAN / RUT-RUES</button>
                  </div>
                  <div id="lpFERutLookupStatus" class="hidden mt-2 text-xs rounded-lg p-2"></div>
                </div>
                <div><label class="text-xs font-bold text-gray-600">Nombre / Razón social *</label><input id="lpFEName" class="w-full mt-1 border rounded-xl p-3" /></div>
                <div><label class="text-xs font-bold text-gray-600">Identificación *</label><input id="lpFEIdentification" inputmode="numeric" autocomplete="off" class="w-full mt-1 border rounded-xl p-3" onkeydown="if(event.key==='Enter'){event.preventDefault();lpFEConsultarRutRues();}" /></div>
                <div><label class="text-xs font-bold text-gray-600">Tipo documento *</label><select id="lpFEDocType" class="w-full mt-1 border rounded-xl p-3"><option value="3">Cédula de Ciudadanía</option><option value="6">NIT</option><option value="5">Cédula de Extranjería</option><option value="7">Pasaporte</option><option value="2">Tarjeta de Identidad</option><option value="11">NUIP</option></select></div>
                <div><label class="text-xs font-bold text-gray-600">DV (si aplica)</label><input id="lpFEDv" inputmode="numeric" maxlength="1" class="w-full mt-1 border rounded-xl p-3" /></div>
                <div><label class="text-xs font-bold text-gray-600">Organización *</label><select id="lpFEOrganization" class="w-full mt-1 border rounded-xl p-3"><option value="2">Persona Natural</option><option value="1">Persona Jurídica</option></select></div>
                <div><label class="text-xs font-bold text-gray-600">Régimen *</label><select id="lpFERegime" class="w-full mt-1 border rounded-xl p-3"><option value="2">No Responsable de IVA</option><option value="1">Responsable de IVA</option></select></div>
                <div><label class="text-xs font-bold text-gray-600">Responsabilidad fiscal ID *</label><input id="lpFELiability" inputmode="numeric" value="117" class="w-full mt-1 border rounded-xl p-3" /></div>
                <div>
                  <label class="text-xs font-bold text-gray-600">Municipio *</label>
                  <input id="lpFEMunicipalitySearch" list="lpFEMunicipalityList" autocomplete="off" placeholder="Escribe municipio, departamento o código" class="w-full mt-1 border rounded-xl p-3" oninput="lpFESincronizarMunicipio()" onchange="lpFESincronizarMunicipio()" />
                  <input id="lpFEMunicipality" type="hidden" value="" />
                  <datalist id="lpFEMunicipalityList"></datalist>
                  <div id="lpFEMunicipalitySelected" class="text-[11px] text-gray-500 mt-1">Selecciona un municipio. Verás el código DANE, pero la factura enviará el ID interno requerido por Nextpyme.</div>
                </div>
                <div><label class="text-xs font-bold text-gray-600">Teléfono</label><input id="lpFEPhone" inputmode="tel" class="w-full mt-1 border rounded-xl p-3" /></div>
                <div><label class="text-xs font-bold text-gray-600">Correo</label><input id="lpFEEmail" type="email" class="w-full mt-1 border rounded-xl p-3" /></div>
                <div class="md:col-span-2 xl:col-span-3"><label class="text-xs font-bold text-gray-600">Dirección</label><input id="lpFEAddress" class="w-full mt-1 border rounded-xl p-3" /></div>
                <div class="md:col-span-2 xl:col-span-3"><label class="text-xs font-bold text-gray-600">Matrícula mercantil</label><input id="lpFEMerchant" value="0000000-00" class="w-full mt-1 border rounded-xl p-3" /></div>
              </div>
              <div class="rounded-xl border border-blue-100 bg-blue-50 p-3 text-sm text-blue-900">✉️ <strong>Envío automático:</strong> si el cliente identificado tiene un correo válido, Nextpyme enviará automáticamente los documentos electrónicos al receptor.</div>
              <input id="lpFESendmail" type="checkbox" class="hidden" />
              <div id="lpFEResult" class="hidden rounded-2xl border p-4 text-sm"></div>
              <div class="sticky bottom-0 z-20 -mx-5 sm:-mx-6 mt-2 px-5 sm:px-6 py-4 border-t border-gray-200 bg-white/95 backdrop-blur flex flex-col sm:flex-row gap-2 justify-end">
                <button type="button" onclick="lpCerrarFacturaElectronica()" class="lp-fe-btn rounded-xl border px-4 py-3 font-bold bg-white">Cerrar</button>
                <button type="button" id="lpFEEmitBtn" onclick="lpEmitirFacturaElectronica()" class="lp-fe-btn lp-fe-btn--success rounded-xl bg-green-600 hover:bg-green-700 text-white px-5 py-3 font-black">Emitir factura electrónica</button>
              </div>
            </div>
          </div>
        </div>
      </div>`;
      const invoiceModal = wrapper.firstElementChild;
      document.body.appendChild(invoiceModal);
      invoiceModal.addEventListener('click', (e)=>{ if(e.target===invoiceModal) hide('lpFacturaElectronicaModal'); });
    }

    if (!document.getElementById('lpFEConfigModal')) {
      const wrapper = document.createElement('div');
      wrapper.innerHTML = `
      <div id="lpFEConfigModal" class="lp-fe-modal hidden fixed inset-0 z-[2147483001] bg-slate-950/70 backdrop-blur-[3px] px-3 py-4 sm:px-5 lg:px-8 overflow-y-auto">
        <div class="min-h-full flex items-start justify-center py-2 sm:py-4 lg:py-6">
          <div class="lp-fe-modal-card w-full max-w-[1180px] rounded-[28px] bg-white shadow-2xl overflow-hidden border border-yellow-200">
            <div class="flex items-center justify-between gap-3 p-5 bg-yellow-50 border-b">
              <div><p class="text-xs font-black uppercase text-yellow-700">Administrador</p><h3 class="text-xl font-black">⚙️ Configuración de facturación electrónica</h3></div>
              <button type="button" onclick="lpCerrarConfigFacturacion()" class="lp-fe-btn w-10 h-10 rounded-full border bg-white">✕</button>
            </div>
            <div class="p-5 space-y-4">
              <div class="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm"><strong>El Bearer Token no se guarda aquí.</strong> Se configura como secreto de Firebase Functions con <code>firebase functions:secrets:set NEXTPYME_TOKEN</code>.</div>
              <label class="flex gap-2 items-center font-bold"><input id="lpFECfgEnabled" type="checkbox" /> Facturación electrónica habilitada</label>
              <div class="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm">
                <strong>Ambiente obligatorio.</strong> Usa <b>Habilitación / pruebas</b> mientras trabajes con numeración de pruebas. Cambia a <b>Producción</b> solo cuando Nextpyme te entregue la resolución, prefijo, rango y token correspondientes a producción.
              </div>
              <div id="lpFEProductionLockBanner" class="rounded-xl border border-slate-300 bg-slate-50 p-4 text-sm">
                🔒 <strong>Producción protegida.</strong> Para habilitar el cambio o edición del ambiente de Producción, presiona <kbd class="px-2 py-1 rounded border bg-white font-black">Ctrl + A</kbd>.
              </div>
              <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                <div class="md:col-span-2 xl:col-span-3"><label class="text-xs font-bold">Ambiente de facturación *</label><select id="lpFECfgEnvironment" class="w-full mt-1 border rounded-xl p-3" onchange="lpFEAplicarBloqueoProduccion()"><option value="">Seleccionar ambiente</option><option value="habilitacion">Habilitación / pruebas (NO fiscal en producción)</option><option value="produccion">Producción (facturación fiscal real)</option></select></div>
                <div><label class="text-xs font-bold">Razón social emisora *</label><input id="lpFECfgCompany" class="w-full mt-1 border rounded-xl p-3" placeholder="GRUPO NYDS S.A.S." /></div>
                <div><label class="text-xs font-bold">NIT emisor *</label><input id="lpFECfgNit" class="w-full mt-1 border rounded-xl p-3" /></div>
                <div><label class="text-xs font-bold">Nombre comercial</label><input id="lpFECfgTradeName" class="w-full mt-1 border rounded-xl p-3" placeholder="La Parepa Normandía" /></div>
                <div><label class="text-xs font-bold">Teléfono emisor</label><input id="lpFECfgIssuerPhone" inputmode="tel" class="w-full mt-1 border rounded-xl p-3" /></div>
                <div class="md:col-span-2 xl:col-span-3"><label class="text-xs font-bold">Dirección del establecimiento</label><input id="lpFECfgIssuerAddress" class="w-full mt-1 border rounded-xl p-3" placeholder="Dirección que deseas mostrar" /></div>
                <div><label class="text-xs font-bold">Ciudad / Departamento</label><input id="lpFECfgIssuerCity" class="w-full mt-1 border rounded-xl p-3" placeholder="Bogotá D.C." /></div>
                <div><label class="text-xs font-bold">Correo emisor</label><input id="lpFECfgIssuerEmail" type="email" class="w-full mt-1 border rounded-xl p-3" /></div>
                <div><label class="text-xs font-bold">Resolución DIAN / Nextpyme *</label><input id="lpFECfgResolution" class="w-full mt-1 border rounded-xl p-3" /></div>
                <div><label class="text-xs font-bold">Prefijo *</label><input id="lpFECfgPrefix" class="w-full mt-1 border rounded-xl p-3 uppercase" /></div>
                <div><label class="text-xs font-bold">Primer número habilitado *</label><input id="lpFECfgStart" type="number" min="1" class="w-full mt-1 border rounded-xl p-3" /></div>
                <div><label class="text-xs font-bold">Último número habilitado *</label><input id="lpFECfgEnd" type="number" min="1" class="w-full mt-1 border rounded-xl p-3" /></div>

                <div class="md:col-span-2 xl:col-span-3 rounded-2xl border-2 border-violet-200 bg-violet-50 p-4 mt-2">
                  <div class="flex flex-col md:flex-row md:items-center justify-between gap-3 mb-4">
                    <div>
                      <p class="text-xs uppercase tracking-[.18em] font-black text-violet-700">Documento de ajuste · type_document_id 4</p>
                      <h4 class="text-lg font-black text-violet-950">Resolución independiente para Nota Crédito</h4>
                      <p class="text-sm text-violet-900 mt-1">Se utilizará para devoluciones de productos y para anular fiscalmente una factura autorizada cuando el cliente cancele.</p>
                    </div>
                    <label class="flex items-center gap-2 font-bold bg-white border rounded-xl px-3 py-2"><input id="lpFECfgNCEnabled" type="checkbox" /> Habilitar Nota Crédito</label>
                  </div>
                  <div class="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                    <div><label class="text-xs font-bold">Resolución Nota Crédito *</label><input id="lpFECfgNCResolution" class="w-full mt-1 border rounded-xl p-3 bg-white" /></div>
                    <div><label class="text-xs font-bold">Prefijo Nota Crédito *</label><input id="lpFECfgNCPrefix" class="w-full mt-1 border rounded-xl p-3 bg-white uppercase" placeholder="NC" /></div>
                    <div><label class="text-xs font-bold">Primer número *</label><input id="lpFECfgNCStart" type="number" min="1" class="w-full mt-1 border rounded-xl p-3 bg-white" /></div>
                    <div><label class="text-xs font-bold">Último número *</label><input id="lpFECfgNCEnd" type="number" min="1" class="w-full mt-1 border rounded-xl p-3 bg-white" /></div>
                    <div><label class="text-xs font-bold">Fecha resolución</label><input id="lpFECfgNCResolutionDate" type="date" class="w-full mt-1 border rounded-xl p-3 bg-white" /></div>
                    <div><label class="text-xs font-bold">Vigencia desde</label><input id="lpFECfgNCDateFrom" type="date" class="w-full mt-1 border rounded-xl p-3 bg-white" /></div>
                    <div><label class="text-xs font-bold">Vigencia hasta</label><input id="lpFECfgNCDateTo" type="date" class="w-full mt-1 border rounded-xl p-3 bg-white" /></div>
                    <div><label class="text-xs font-bold">Clave técnica (si aplica)</label><input id="lpFECfgNCTechnicalKey" class="w-full mt-1 border rounded-xl p-3 bg-white" /></div>
                  </div>
                  <div class="mt-3 flex flex-wrap gap-2 items-center">
                    <button type="button" onclick="lpFERegistrarResolucionNCNextpyme()" class="lp-fe-btn lp-fe-btn--violet px-4 py-2.5 rounded-xl bg-violet-700 text-white font-black">☁️ Registrar resolución NC en Nextpyme</button>
                    <span id="lpFECfgNCStatus" class="text-xs text-violet-900"></span>
                  </div>
                </div>

                <div><label class="text-xs font-bold">Tratamiento tributario de productos *</label><select id="lpFECfgTaxMode" class="w-full mt-1 border rounded-xl p-3" onchange="lpFEToggleTaxConfig()"><option value="">Seleccionar</option><option value="none">Líneas sin impuesto</option><option value="tax">Impuesto incluido en precio</option></select></div>
                <div id="lpFECfgTaxFields" class="hidden grid grid-cols-2 gap-2 xl:col-span-1"><div><label class="text-xs font-bold">tax_id</label><select id="lpFECfgTaxId" class="w-full mt-1 border rounded-xl p-3"><option value="1">IVA</option><option value="4">INC</option><option value="22">No aplica</option></select></div><div><label class="text-xs font-bold">%</label><input id="lpFECfgTaxPercent" type="number" min="0" step="0.01" class="w-full mt-1 border rounded-xl p-3" /></div></div>
                <div><label class="text-xs font-bold">Software integrador</label><input id="lpFECfgSoftware" class="w-full mt-1 border rounded-xl p-3" value="La Parepa POS" /></div>
                <div><label class="text-xs font-bold">Ubicación de datos de contacto</label><select id="lpFECfgContactPlacement" class="w-full mt-1 border rounded-xl p-3"><option value="header">Agregar al encabezado</option><option value="footer">Agregar al pie</option><option value="none">No agregar automáticamente</option></select></div>
                <div class="md:col-span-2 xl:col-span-3"><label class="text-xs font-bold">Observación predeterminada</label><textarea id="lpFECfgInvoiceNoteTemplate" rows="2" maxlength="500" class="w-full mt-1 border rounded-xl p-3" placeholder="Venta La Parepa · comanda {comanda}"></textarea><p class="text-[11px] text-gray-500 mt-1">Variables: {comanda}, {ventaId}, {cliente}, {fecha}</p></div>
                <div class="md:col-span-2 xl:col-span-3"><label class="text-xs font-bold">Nota de encabezado</label><textarea id="lpFECfgHead" rows="2" maxlength="500" class="w-full mt-1 border rounded-xl p-3"></textarea></div>
                <div class="md:col-span-2 xl:col-span-3"><label class="text-xs font-bold">Nota de pie</label><textarea id="lpFECfgFoot" rows="2" maxlength="500" class="w-full mt-1 border rounded-xl p-3"></textarea></div>
              </div>
              <div class="rounded-xl border border-blue-200 bg-blue-50 p-4 text-sm"><strong>Importante sobre el encabezado del PDF:</strong> la razón social, dirección, teléfono y correo que Nextpyme imprime en la cabecera principal pueden depender del perfil del emisor registrado en Nextpyme. Estos campos se guardan en La Parepa y, si eliges encabezado o pie, se incorporan usando los campos documentados <code>head_note</code>/<code>foot_note</code>.</div>
              <label class="flex items-center gap-2"><input id="lpFECfgSendMe" type="checkbox" /> Enviar copia al correo del emisor (sendmailtome)</label>
              <div class="sticky bottom-0 z-20 -mx-5 sm:-mx-6 mt-2 px-5 sm:px-6 py-4 border-t border-gray-200 bg-white/95 backdrop-blur flex flex-col sm:flex-row gap-2 justify-end"><button type="button" onclick="lpCerrarConfigFacturacion()" class="lp-fe-btn px-4 py-3 border rounded-xl font-bold bg-white">Cerrar</button><button type="button" onclick="lpGuardarConfigFacturacion()" class="lp-fe-btn lp-fe-btn--warning px-5 py-3 bg-yellow-500 hover:bg-yellow-600 rounded-xl font-black">Guardar configuración</button></div>
            </div>
          </div>
        </div>
      </div>`;
      const configModal = wrapper.firstElementChild;
      document.body.appendChild(configModal);
      configModal.addEventListener('click', (e)=>{ if(e.target===configModal) hide('lpFEConfigModal'); });
    }
  }

  function normalizeText(value='') {
    return String(value||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
  }

  function municipalityLabel(m={}) {
    const dep=m.department ? ` · ${m.department}` : '';
    return `${m.name||''}${dep} · DANE ${m.code5||String(m.code||'').padStart(5,'0')}`;
  }

  async function loadMunicipalities() {
    if(state.municipalitiesLoaded) return state.municipalities;
    try {
      const response=await fetch(`data/municipalities.json?v=${VERSION}`,{cache:'force-cache'});
      if(!response.ok) throw new Error(`HTTP ${response.status}`);
      const data=await response.json();
      if(!Array.isArray(data)||!data.length) throw new Error('Tabla de municipios vacía.');
      state.municipalities=data;
      state.municipalityByCode=new Map(data.map(m=>[String(Number(m.code)),m]));
      state.municipalityById=new Map(data.map(m=>[String(Number(m.id)),m]));
      const list=document.getElementById('lpFEMunicipalityList');
      if(list){
        list.innerHTML=data.map(m=>`<option value="${esc(municipalityLabel(m))}"></option>`).join('');
      }
      state.municipalitiesLoaded=true;
      return data;
    } catch(error) {
      console.error('[FE] No se pudo cargar municipalities.json',error);
      const status=document.getElementById('lpFEMunicipalitySelected');
      if(status) status.textContent='No se pudo cargar la tabla de municipios. Recarga la página.';
      return [];
    }
  }

  function resolveMunicipality(inputValue='', {idValue=null,nameValue=''}={}) {
    const raw=String(inputValue||'').trim();
    const digits=raw.match(/(?:^|·|\s)(\d{4,5})\s*$/)?.[1] || (/^\d{4,5}$/.test(raw)?raw:'');
    if(digits){
      const byCode=state.municipalityByCode.get(String(Number(digits)));
      if(byCode) return byCode;
    }
    if(idValue!==null && idValue!==undefined && String(idValue)!==''){
      const byId=state.municipalityById.get(String(Number(idValue)));
      if(byId) return byId;
      const byCode=state.municipalityByCode.get(String(Number(idValue)));
      if(byCode) return byCode;
    }
    const target=normalizeText(nameValue||raw.split('·')[0]);
    if(target){
      const matches=state.municipalities.filter(m=>normalizeText(m.name)===target);
      if(matches.length===1) return matches[0];
    }
    return null;
  }

  function setMunicipality(m) {
    const search=document.getElementById('lpFEMunicipalitySearch');
    const hidden=document.getElementById('lpFEMunicipality');
    const status=document.getElementById('lpFEMunicipalitySelected');
    if(!m){
      if(hidden) hidden.value='';
      if(status) status.textContent='Selecciona un municipio válido de la lista.';
      return false;
    }
    if(search) search.value=municipalityLabel(m);
    // municipality_id de Nextpyme exige el ID interno del catálogo.
    // El código DANE se conserva solo como referencia visible.
    if(hidden) hidden.value=String(Number(m.id));
    if(status) status.innerHTML=`Seleccionado: <b>${esc(m.name)}</b>${m.department?` · ${esc(m.department)}`:''} · DANE <b>${esc(m.code5||String(m.code).padStart(5,'0'))}</b> · ID API <b>${esc(m.id)}</b>`;
    return true;
  }

  function syncMunicipalityFromInput() {
    const search=document.getElementById('lpFEMunicipalitySearch');
    if(!search) return false;
    return setMunicipality(resolveMunicipality(search.value));
  }

  function deepFind(obj, keys, depth=0) {
    if(!obj || typeof obj!=='object' || depth>5) return undefined;
    const wanted=new Set(keys.map(k=>normalizeText(k).replace(/[^a-z0-9]/g,'')));
    for(const [key,value] of Object.entries(obj)){
      const nk=normalizeText(key).replace(/[^a-z0-9]/g,'');
      if(wanted.has(nk) && value!==null && value!==undefined && value!=='') return value;
    }
    for(const value of Object.values(obj)){
      if(value && typeof value==='object'){
        const found=deepFind(value,keys,depth+1);
        if(found!==undefined) return found;
      }
    }
    return undefined;
  }

  function setIfValue(id,value){
    if(value===undefined||value===null||String(value).trim()==='') return false;
    const el=document.getElementById(id); if(!el) return false;
    el.value=String(value).trim(); return true;
  }

  async function consultarRutRues() {
    if(state.rutLookupBusy) return;
    if(!canInvoice()) return alert('Solo administrador o cajero pueden consultar clientes para facturación.');
    const identification=String(document.getElementById('lpFEIdentification')?.value||'').trim();
    const docType=Number(document.getElementById('lpFEDocType')?.value||0);
    if(!identification) return alert('Escribe primero la cédula o NIT del cliente.');
    if(![3,5,6,7].includes(docType)) return alert('La consulta RUT/RUES de Nextpyme admite CC, CE, NIT o Pasaporte. Para otros documentos completa los datos manualmente.');
    const funcs=services().functions; if(!funcs) return alert('Firebase Functions no está disponible.');
    const btn=document.getElementById('lpFERutLookupBtn');
    const status=document.getElementById('lpFERutLookupStatus');
    state.rutLookupBusy=true;
    if(btn){btn.disabled=true;btn.textContent='Consultando…';}
    if(status){status.className='mt-2 text-xs rounded-lg p-2 bg-blue-100 text-blue-800';status.textContent='Consultando RUT/RUES mediante Nextpyme…';status.classList.remove('hidden');}
    try{
      await loadMunicipalities();
      const call=window.lpFiscalCallable(funcs,'consultarRutRuesCliente');
      const response=await call({identification_number:identification,type_document_identification_id:docType});
      const result=response?.data||{};
      if(!result.ok) throw new Error(result.message||'La consulta no devolvió información.');
      const data=result.data||{};
      let filled=0;
      const name=deepFind(data,['business_name','businessName','name','nombre','razon_social','razón social','full_name','legal_name']);
      const dv=deepFind(data,['dv','verification_digit','digito_verificacion','dígito_verificación']);
      const phone=deepFind(data,['phone','telefono','teléfono','telephone','mobile','celular']);
      const address=deepFind(data,['address','direccion','dirección','main_address']);
      const email=deepFind(data,['email','correo','correo_electronico']);
      const org=deepFind(data,['type_organization_id','organization_type_id','tipo_organizacion_id']);
      const regime=deepFind(data,['type_regime_id','regime_id','tipo_regimen_id']);
      const liability=deepFind(data,['type_liability_id','liability_id','responsibility_id','responsabilidad_id']);
      const merchant=deepFind(data,['merchant_registration','registration_number','matricula_mercantil','matrícula_mercantil']);
      const munCode=deepFind(data,['municipality_code','municipio_codigo','codigo_municipio','city_code','code_municipality']);
      const munId=deepFind(data,['municipality_id','municipio_id','city_id']);
      const munName=deepFind(data,['municipality_name','municipio','city_name','ciudad']);
      if(setIfValue('lpFEName',name)) filled++;
      if(setIfValue('lpFEDv',dv)) filled++;
      if(setIfValue('lpFEPhone',phone)) filled++;
      if(setIfValue('lpFEAddress',address)) filled++;
      if(setIfValue('lpFEEmail',email)) filled++;
      if(setIfValue('lpFEMerchant',merchant)) filled++;
      if(setIfValue('lpFEOrganization',org)) filled++; else setIfValue('lpFEOrganization',docType===6?1:2);
      if(setIfValue('lpFERegime',regime)) filled++;
      if(setIfValue('lpFELiability',liability)) filled++;
      const m=resolveMunicipality(munCode||'',{idValue:munId,nameValue:munName||''});
      if(m){setMunicipality(m);filled++;}
      if(status){
        status.className='mt-2 text-xs rounded-lg p-2 bg-green-100 text-green-800';
        status.textContent=`Consulta RUT/RUES procesada (HTTP ${result.httpStatus||200}). Se autocompletaron ${filled} datos disponibles. Revisa la información antes de emitir.`;
      }
    }catch(error){
      console.error('[FE] RUT/RUES',error);
      if(status){status.className='mt-2 text-xs rounded-lg p-2 bg-red-100 text-red-800';status.textContent=String(error?.message||'No se pudo consultar RUT/RUES.').replace(/^FirebaseError:\s*/i,'');}
    }finally{
      state.rutLookupBusy=false;
      if(btn){btn.disabled=false;btn.textContent='🔎 Consultar DIAN / RUT-RUES';}
    }
  }

  function setClientType(type) {
    const final = type !== 'identificado';
    document.getElementById('lpFETipoCliente').value = final ? 'final' : 'identificado';
    document.getElementById('lpFEClienteIdentificado').classList.toggle('hidden', final);
    document.getElementById('lpFETipoFinalBtn').className = `rounded-xl border px-4 py-3 font-bold ${final?'bg-yellow-400 border-yellow-500':'bg-white border-gray-300'}`;
    document.getElementById('lpFETipoIdentBtn').className = `rounded-xl border px-4 py-3 font-bold ${!final?'bg-yellow-400 border-yellow-500':'bg-white border-gray-300'}`;
    if (final) {
      document.getElementById('lpFESendmail').checked = false;
      const payment=document.getElementById('lpFEPaymentForm');
      if(payment && String(payment.value)==='2') payment.value='1';
      togglePaymentFields(true);
    } else loadMunicipalities();
  }


  async function loadExistingInvoiceRecord(sid){
    const db=services().db;
    if(!db||!sid) return null;
    try{
      const snap=await db.collection('facturasElectronicas').doc(String(sid)).get({source:'server'});
      return snap.exists?{saleId:snap.id,...(snap.data()||{})}:null;
    }catch(_){
      try{
        const snap=await db.collection('facturasElectronicas').doc(String(sid)).get();
        return snap.exists?{saleId:snap.id,...(snap.data()||{})}:null;
      }catch(__){return null;}
    }
  }

  function correctionAllowed(inv={}){
    return inv?.diagnosticoError?.puedeReenviarMismoConsecutivo===true ||
      (['rechazado','validacion_error','error_corregible'].includes(String(inv?.estado||'').toLowerCase()) &&
       inv?.diagnosticoError?.categoria!=='duplicado_posible');
  }

  function correctionBlocked(inv={}){
    const s=String(inv?.estado||'').toLowerCase();
    return ['envio_incierto','confirmando_dian','pendiente_verificacion','duplicado_detectado'].includes(s) ||
      inv?.diagnosticoError?.requiereConsultaAntesReenvio===true;
  }

  function diagnosisHtml(diag={}){
    if(!diag||typeof diag!=='object'||!diag.titulo) return '';
    const guides=Array.isArray(diag.camposARevisar)?diag.camposARevisar:[];
    const recs=Array.isArray(diag.recomendaciones)?diag.recomendaciones:[];
    return `<div class="mt-3 rounded-xl border ${diag.nivel==='critico'?'border-red-300 bg-red-50':'border-amber-300 bg-amber-50'} p-3">
      <div class="font-black">${esc(diag.titulo)}</div>
      <div class="mt-1">${esc(diag.resumen||'')}</div>
      ${diag.codigoPrincipal?`<div class="mt-1 text-xs font-bold">Código: ${esc(diag.codigoPrincipal)}</div>`:''}
      ${guides.length?`<div class="mt-3 space-y-2">${guides.map(g=>`<div class="rounded-lg bg-white/80 border p-2"><b>${esc(g.campo||'Dato')}</b><div class="text-xs mt-1">${esc(g.detalle||'')}</div><div class="text-xs mt-1 text-gray-700">→ ${esc(g.accion||'')}</div></div>`).join('')}</div>`:''}
      ${recs.length?`<div class="mt-3"><b>Qué hacer:</b><ul class="list-disc ml-5 mt-1 text-xs space-y-1">${recs.map(r=>`<li>${esc(r)}</li>`).join('')}</ul></div>`:''}
    </div>`;
  }

  async function prefillCorrection(inv={}){
    if(!inv||!correctionAllowed(inv)) return;
    state.correctionMode=true;
    const customer=inv.cliente||{};
    const final=String(customer.identification_number||'')==='222222222222' || String(customer.name||'').toUpperCase()==='CONSUMIDOR FINAL';
    setClientType(final?'final':'identificado');

    if(!final){
      await loadMunicipalities().catch(()=>{});
      const set=(id,v)=>{const el=document.getElementById(id);if(el&&v!==undefined&&v!==null)el.value=String(v);};
      set('lpFEName',customer.name||'');
      set('lpFEIdentification',customer.identification_number||'');
      set('lpFEDv',customer.dv??'');
      set('lpFEPhone',customer.phone||'');
      set('lpFEEmail',customer.email||'');
      set('lpFEAddress',customer.address||'');
      set('lpFEMerchant',customer.merchant_registration||'0000000-00');
      set('lpFEDocType',customer.type_document_identification_id||3);
      set('lpFEOrganization',customer.type_organization_id||2);
      set('lpFERegime',customer.type_regime_id||2);
      set('lpFELiability',customer.type_liability_id||117);
      const mid=Number(customer.municipality_id||0);
      if(mid){
        set('lpFEMunicipality',mid);
        const m=state.municipalityById.get(mid);
        if(m){
          set('lpFEMunicipalitySearch',m.label||m.name||'');
          const st=document.getElementById('lpFEMunicipalitySelected');
          if(st)st.textContent=`Seleccionado: ${m.label||m.name||''} · ID Nextpyme ${mid}.`;
        }
      }
    }

    const pf=inv.paymentForm||{};
    const payment=document.getElementById('lpFEPaymentForm');
    if(payment)payment.value=String(pf.payment_form_id||1);
    const method=document.getElementById('lpFEPaymentMethod');
    if(method)method.value=String(pf.payment_method_id||'auto');
    const days=document.getElementById('lpFEDurationDays');
    if(days)days.value=String(Number(pf.duration_measure||0)>0?pf.duration_measure:30);
    const notes=document.getElementById('lpFEInvoiceNotes');
    if(notes&&inv.invoiceNotes!==undefined)notes.value=String(inv.invoiceNotes||'');
    togglePaymentFields(true);
  }

  async function openInvoiceSale(venta, index=-1) {
    if (!canInvoice()) return alert('Solo administrador o cajero pueden emitir factura electrónica.');
    ensureModals();
    if (!venta) return alert('No se encontró la venta seleccionada.');
    if (isCancelled(venta)) return alert('Una venta cancelada no puede facturarse.');
    if (!saleId(venta) || !venta._docId) return alert('La venta debe estar sincronizada con Firebase antes de facturar.');

    state.venta = venta;
    state.ventaIndex = Number.isFinite(Number(index)) ? Number(index) : -1;
    state.resultado = null;
    state.existingInvoice = await loadExistingInvoiceRecord(saleId(venta));
    state.correctionMode = false;
    setClientType('final');
    document.getElementById('lpFEName').value = String(venta.cliente || '');
    ['lpFEIdentification','lpFEDv','lpFEPhone','lpFEEmail','lpFEAddress','lpFEMunicipality','lpFEMunicipalitySearch'].forEach(id => { const el=document.getElementById(id); if(el) el.value=''; });
    const munStatus=document.getElementById('lpFEMunicipalitySelected'); if(munStatus) munStatus.textContent='Selecciona un municipio. El sistema enviará el ID interno de Nextpyme.';
    const rutStatus=document.getElementById('lpFERutLookupStatus'); if(rutStatus){rutStatus.classList.add('hidden');rutStatus.textContent='';}
    document.getElementById('lpFEMerchant').value='0000000-00';
    document.getElementById('lpFESendmail').checked=false;
    setHtml('lpFEResult',''); modal('lpFEResult').classList.add('hidden');

    const cfg = await loadConfig(true).catch(() => ({}));
    const env = inferEnvironment(cfg);
    const ready = configReady(cfg);

    const issuerPreview=document.getElementById('lpFEIssuerPreview');
    if(issuerPreview){
      const issuerContact=[cfg.issuerAddress,cfg.issuerCity,cfg.issuerPhone,cfg.issuerEmail].filter(Boolean).join(' · ');
      issuerPreview.innerHTML=`<div class="font-black text-red-800">Emisor configurado</div><div class="mt-1"><b>${esc(cfg.company||'-')}</b>${cfg.tradeName?` · ${esc(cfg.tradeName)}`:''} · NIT ${esc(cfg.nitEmisor||'-')}</div><div class="text-gray-600 mt-1">${esc(issuerContact||'Sin datos de contacto configurados')}</div>`;
    }
    document.getElementById('lpFEPaymentForm').value='1';
    document.getElementById('lpFEPaymentMethod').value='auto';
    document.getElementById('lpFEDurationDays').value='30';
    document.getElementById('lpFEInvoiceNotes').value=renderInvoiceNoteTemplate(cfg.invoiceNoteTemplate,venta);
    togglePaymentFields();

    const envBanner = modal('lpFEEnvironmentBanner');
    if (envBanner) {
      envBanner.classList.remove('hidden','border-amber-300','bg-amber-50','text-amber-900','border-green-300','bg-green-50','text-green-900','border-red-300','bg-red-50','text-red-900');
      if (env === 'habilitacion') {
        envBanner.classList.add('border-amber-300','bg-amber-50','text-amber-900');
        envBanner.innerHTML = '🧪 <strong>AMBIENTE DE HABILITACIÓN / PRUEBAS.</strong> Los documentos emitidos aquí son pruebas y no deben tratarse como facturas fiscales de producción.';
      } else if (env === 'produccion') {
        envBanner.classList.add('border-green-300','bg-green-50','text-green-900');
        envBanner.innerHTML = '✅ <strong>AMBIENTE DE PRODUCCIÓN.</strong> Verifica que resolución, prefijo, rango y token correspondan a producción antes de emitir.';
      } else {
        envBanner.classList.add('border-red-300','bg-red-50','text-red-900');
        envBanner.innerHTML = '⛔ <strong>AMBIENTE SIN DEFINIR.</strong> Un administrador debe configurarlo antes de emitir.';
      }
    }

    const warn = modal('lpFEConfigWarning');
    if (warn) {
      warn.classList.toggle('hidden', ready);
      warn.innerHTML = ready ? '' : (
        env === 'produccion' && knownHabilitationSignature(cfg)
          ? 'Configuración bloqueada: la combinación SETP / 18760000001 / 990000xxx corresponde a la firma de habilitación configurada. No puede marcarse como producción.'
          : 'La facturación electrónica aún no está lista. Un administrador debe definir ambiente, NIT, resolución, prefijo, rango de numeración y tratamiento tributario.'
      );
    }
    const status = venta.facturacionElectronica || {};
    const existing=state.existingInvoice||{};
    setHtml('lpFEVentaResumen', `
      <div class="flex flex-wrap justify-between gap-3"><div><strong>Venta / comanda:</strong> ${esc(venta.comanda ?? venta.recibo ?? '-') }<br><strong>Cliente POS:</strong> ${esc(venta.cliente || '-')}</div><div class="text-right"><strong>Total cobrado:</strong> ${money(venta.totalCobrado ?? venta.total)}<br><strong>Estado FE:</strong> ${esc(existing.estado||status.estado||'No emitida')}</div></div>`);

    const correctionBanner=document.getElementById('lpFECorrectionBanner');
    if(correctionBanner){
      correctionBanner.classList.add('hidden');
      correctionBanner.innerHTML='';
      if(correctionAllowed(existing)){
        state.correctionMode=true;
        correctionBanner.className='rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950';
        correctionBanner.innerHTML=`✏️ <strong>Modo corrección.</strong> Vas a corregir y reenviar la factura <b>${esc(existing.prefix||'')}${esc(existing.number||'')}</b> usando <strong>exactamente el mismo consecutivo</strong>.${diagnosisHtml(existing.diagnosticoError||{})}`;
        await prefillCorrection(existing);
      }else if(correctionBlocked(existing)){
        correctionBanner.className='rounded-2xl border border-red-300 bg-red-50 p-4 text-sm text-red-900';
        correctionBanner.innerHTML=`⛔ <strong>Reenvío bloqueado para evitar duplicados.</strong> Se conserva el consecutivo <b>${esc(existing.prefix||'')}${esc(existing.number||'')}</b>, pero primero debes confirmar el estado DIAN por CUFE/UUID.${diagnosisHtml(existing.diagnosticoError||{})}`;
      }
    }

    if (String(existing.estado||status.estado || '') === 'autorizado') {
      const statusEnv = String(status.environment||'').toLowerCase()
        || ((String(status.prefix||'').toUpperCase()==='SETP' && Number(status.number||0)>=990000000 && Number(status.number||0)<=995000000) ? 'habilitacion' : env);
      renderResult({ok:true, autorizado:true, ...status, environment:statusEnv, alreadyAuthorized:true});
    }
    const btn=modal('lpFEEmitBtn');
    if(btn){
      const blocked=correctionBlocked(existing);
      const authorized=String(existing.estado||status.estado||'')==='autorizado';
      btn.disabled=!ready || authorized || blocked;
      if(state.correctionMode && existing.number){
        btn.textContent=`Corregir y reenviar ${existing.prefix||''}${existing.number} · mismo consecutivo`;
      }else if(blocked){
        btn.textContent='Consultar DIAN antes de reenviar';
      }else{
        btn.textContent=env==='habilitacion'?'Emitir prueba electrónica':'Emitir factura electrónica';
      }
    }
    show('lpFacturaElectronicaModal');
  }


  async function openInvoice(index) {
    const ventas = global.obtenerVentasStorage?.() || [];
    const venta = ventas[Number(index)];
    return openInvoiceSale(venta, Number(index));
  }

  function renderInvoiceNoteTemplate(template, venta={}) {
    const base=String(template||'Venta La Parepa · comanda {comanda}');
    const replacements={
      '{comanda}':String(venta.comanda ?? venta.recibo ?? '-'),
      '{ventaId}':String(saleId(venta)||''),
      '{cliente}':String(venta.cliente||'Consumidor final'),
      '{fecha}':String(venta.fechaISO||venta.fecha||'')
    };
    return Object.entries(replacements).reduce((text,[k,v])=>text.split(k).join(v),base).slice(0,500);
  }

  function togglePaymentFields(silent=false) {
    const payment=document.getElementById('lpFEPaymentForm');
    const isFinal=String(document.getElementById('lpFETipoCliente')?.value||'final')==='final';
    let credit=String(payment?.value||'1')==='2';
    if(isFinal && credit){
      if(payment) payment.value='1';
      credit=false;
      if(!silent) alert('Consumidor Final (222222222222) no puede facturarse a crédito. Identifica al cliente para usar la forma de pago Crédito.');
    }
    document.getElementById('lpFECreditDaysWrap')?.classList.toggle('hidden',!credit);
  }

  function collectInvoiceOptions() {
    const paymentFormId=Number(document.getElementById('lpFEPaymentForm')?.value||1);
    const methodRaw=String(document.getElementById('lpFEPaymentMethod')?.value||'auto');
    const durationMeasure=paymentFormId===2 ? Number(document.getElementById('lpFEDurationDays')?.value||0) : 0;
    if(![1,2].includes(paymentFormId)) throw new Error('Selecciona una forma de pago válida.');
    const isFinal=String(document.getElementById('lpFETipoCliente')?.value||'final')==='final';
    const identification=String(document.getElementById('lpFEIdentification')?.value||'').replace(/\D/g,'');
    const isGeneric=isFinal || identification==='222222222222';
    if(isGeneric && paymentFormId===2) throw new Error('Consumidor Final (222222222222) no puede facturarse a crédito. Identifica a un cliente real.');
    if(paymentFormId===2 && (!Number.isFinite(durationMeasure)||durationMeasure<1)) throw new Error('Para crédito, indica un plazo de al menos 1 día.');
    const allowed=['auto','10','30','42','47','71','75'];
    if(!allowed.includes(methodRaw)) throw new Error('Selecciona un medio de pago válido.');
    return {
      paymentFormId,
      paymentMethodId:methodRaw==='auto'?'auto':Number(methodRaw),
      durationMeasure,
      notes:String(document.getElementById('lpFEInvoiceNotes')?.value||'').trim().slice(0,500)
    };
  }

  function collectCustomer() {
    const type = document.getElementById('lpFETipoCliente').value;
    if (type === 'final') return { type:'final', sendmail:false };
    const customer = {
      type:'identificado',
      identification_number:String(document.getElementById('lpFEIdentification').value||'').trim(),
      dv:String(document.getElementById('lpFEDv').value||'').trim(),
      name:String(document.getElementById('lpFEName').value||'').trim(),
      phone:String(document.getElementById('lpFEPhone').value||'').trim(),
      address:String(document.getElementById('lpFEAddress').value||'').trim(),
      email:String(document.getElementById('lpFEEmail').value||'').trim(),
      merchant_registration:String(document.getElementById('lpFEMerchant').value||'0000000-00').trim(),
      type_document_identification_id:Number(document.getElementById('lpFEDocType').value||0),
      type_organization_id:Number(document.getElementById('lpFEOrganization').value||0),
      type_liability_id:Number(document.getElementById('lpFELiability').value||0),
      municipality_id:Number(document.getElementById('lpFEMunicipality').value||0), // ID interno de municipalities.csv / Nextpyme
      type_regime_id:Number(document.getElementById('lpFERegime').value||0),
      sendmail:Boolean(String(document.getElementById('lpFEEmail').value||'').trim())
    };
    if (!customer.identification_number || !customer.name || !customer.type_document_identification_id || !customer.type_organization_id || !customer.type_liability_id || !customer.municipality_id || !customer.type_regime_id) {
      throw new Error('Completa los campos obligatorios del cliente identificado y selecciona un municipio válido.');
    }
    const municipality=state.municipalityById.get(String(Number(customer.municipality_id)));
    if(state.municipalitiesLoaded && !municipality) throw new Error('Selecciona un municipio válido de la tabla suministrada.');
    if (customer.sendmail && !/^\S+@\S+\.\S+$/.test(customer.email)) throw new Error('Ingresa un correo válido para enviar la factura.');
    return customer;
  }

  function formatDianErrorMessage(value) {
    if (!value) return '';
    if (Array.isArray(value)) return value.map(v => `• ${String(v)}`).join('\n');
    if (typeof value === 'object') {
      try { return JSON.stringify(value, null, 2); } catch (_) { return String(value); }
    }
    return String(value);
  }

  function renderResult(result={}) {
    const box = modal('lpFEResult'); if (!box) return;
    box.classList.remove('hidden','border-green-200','bg-green-50','text-green-900','border-red-200','bg-red-50','text-red-900','border-yellow-200','bg-yellow-50','text-yellow-900');
    const ok = result.autorizado === true && result.verificadoDian !== false;
    const pendingVerification=['confirmando_dian','pendiente_verificacion','envio_incierto'].includes(String(result.estado||'').toLowerCase());
    const env = String(result.environment || result.ambiente || '').toLowerCase();
    const isHab = env === 'habilitacion';
    box.classList.add(pendingVerification?'border-yellow-200':ok?(isHab?'border-yellow-200':'border-green-200'):'border-red-200', pendingVerification?'bg-yellow-50':ok?(isHab?'bg-yellow-50':'bg-green-50'):'bg-red-50', pendingVerification?'text-yellow-900':ok?(isHab?'text-yellow-900':'text-green-900'):'text-red-900');
    const number = `${result.prefix||''}${result.number||''}`;
    const downloads = ok ? `<div class="mt-3 flex flex-wrap gap-2"><button onclick="lpFEDescargar('pdf')" class="lp-fe-btn lp-fe-btn--success px-3 py-2 rounded-lg bg-green-700 text-white font-bold">PDF</button><button onclick="lpFEDescargar('xml')" class="lp-fe-btn lp-fe-btn--dark px-3 py-2 rounded-lg bg-gray-800 text-white font-bold">XML</button><button onclick="lpFEDescargar('attached')" class="lp-fe-btn lp-fe-btn--info px-3 py-2 rounded-lg bg-blue-700 text-white font-bold">AttachedDocument</button><button onclick="lpFEConsultarEstadoActual()" class="lp-fe-btn lp-fe-btn--info px-3 py-2 rounded-lg bg-sky-700 text-white font-bold">↻ Confirmar DIAN</button><button onclick="lpFEReenviarCorreoActual()" class="lp-fe-btn lp-fe-btn--violet px-3 py-2 rounded-lg bg-violet-700 text-white font-bold">✉ Reenviar</button></div>` : '';
    const dianErrors = formatDianErrorMessage(result.errorMessage);
    const title = pendingVerification
      ? '⏳ Factura enviada · verificación DIAN por CUFE pendiente'
      : ok
        ? (isHab ? '🧪 Documento autorizado y VERIFICADO en HABILITACIÓN / PRUEBAS' : '✅ Factura autorizada y VERIFICADA por DIAN en PRODUCCIÓN')
        : '⚠️ Factura no autorizada';
    const envNote = isHab ? '<div class="mt-2 rounded-lg border border-amber-300 bg-white/70 p-3"><b>NO ES FACTURA FISCAL DE PRODUCCIÓN.</b> Este documento pertenece al ambiente de habilitación/pruebas.</div>' : '';
    const storage=result.storageBackup;
    const storageNote=ok&&storage
      ? `<div class="mt-2 rounded-lg border ${storage.estado==='completo'?'border-green-300 bg-green-50 text-green-900':'border-amber-300 bg-amber-50 text-amber-900'} p-3"><b>Respaldo Firebase Storage:</b> ${storage.estado==='completo'?'PDF + XML + AttachedDocument guardados correctamente.':`${esc(storage.archivosRespaldados||0)} de 3 archivos respaldados.`}</div>`
      : '';
    box.innerHTML = `<strong>${title}</strong><br>${number?`Documento: <b>${esc(number)}</b><br>`:''}${env?`Ambiente: <b>${esc(environmentLabel(env))}</b><br>`:''}${result.cufe?`CUFE: <span class="break-all">${esc(result.cufe)}</span><br>`:''}${result.statusCode?`Código DIAN: <b>${esc(result.statusCode)}</b><br>`:''}${result.statusMessage?`DIAN: ${esc(result.statusMessage)}<br>`:''}${result.verificadoDian===true?'Verificación CUFE: <b>✅ CONFIRMADA</b><br>':pendingVerification?'Verificación CUFE: <b>⏳ PENDIENTE</b><br>':''}${result.send_email_success===true?`Correo: <b>enviado</b>${result.send_email_date_time?` · ${esc(result.send_email_date_time)}`:''}<br>`:result.send_email_success===false?'Correo: <b>no confirmado</b><br>':''}${result.QRStr?'QR DIAN: <b>guardado</b><br>':''}${envNote}${storageNote}${dianErrors?`<div class="mt-2 rounded-lg border border-amber-300 bg-white/70 p-3"><b>${ok?'Notificaciones DIAN':'Detalle DIAN'}:</b><pre class="mt-1 whitespace-pre-wrap text-xs">${esc(dianErrors)}</pre></div>`:''}${result.message?`<div class="mt-2">${esc(result.message)}</div>`:''}${result.errors?`<pre class="mt-2 whitespace-pre-wrap text-xs">${esc(JSON.stringify(result.errors,null,2))}</pre>`:''}${diagnosisHtml(result.diagnosticoError||{})}${result.reusedSameNumber===true?`<div class="mt-3 rounded-lg border border-green-300 bg-green-50 p-3 font-bold text-green-900">♻️ Reenvío realizado conservando el mismo consecutivo ${esc(number)}.</div>`:''}${downloads}`;
  }

  async function emitInvoice() {
    if (state.busy || !state.venta) return;

    const cfg = state.config || await loadConfig(true).catch(() => ({}));
    const env = inferEnvironment(cfg);
    if (!configReady(cfg)) return alert('La configuración de facturación electrónica no está lista o el ambiente es inválido.');
    if (env === 'habilitacion') {
      const ok = confirm('Vas a emitir en HABILITACIÓN / PRUEBAS. Este documento NO será una factura fiscal de producción.\n\n¿Deseas continuar con la prueba?');
      if (!ok) return;
    }

    let customer, invoiceOptions;
    try { customer = collectCustomer(); invoiceOptions = collectInvoiceOptions(); } catch (e) { return alert(e.message); }
    const funcs = services().functions;
    if (!funcs) return alert('Firebase Functions no está disponible. Publica las funciones de C2.13.30.');
    state.busy=true;
    const btn=modal('lpFEEmitBtn'); if(btn){btn.disabled=true;btn.textContent='Enviando a DIAN…';}
    try {
      const call = window.lpFiscalCallable(funcs,'emitirFacturaElectronica');
      const response = await call({ saleId: saleId(state.venta), customer, invoiceOptions });
      const result = response?.data || {};
      state.resultado = result;
      renderResult(result);
      try {
        global.dispatchEvent(new CustomEvent('lp:facturacion-electronica-actualizada', {
          detail: { saleId: saleId(state.venta), result }
        }));
      } catch (_) {}
      if (result.autorizado) {
        const envResult = String(result.environment||'').toLowerCase();
        alert(envResult==='habilitacion'
          ? `Documento ${result.prefix||''}${result.number||''} autorizado en HABILITACIÓN / PRUEBAS. No es una factura fiscal de producción.`
          : `Factura ${result.prefix||''}${result.number||''} autorizada por DIAN en PRODUCCIÓN.`);
        try { global.escucharVentasFirestore?.(); global.mostrarVentas?.(); } catch (_) {}
      }
    } catch (error) {
      console.error('[FE] Error emitiendo factura:', error);
      renderResult({autorizado:false,message:error?.message || 'No fue posible emitir la factura.'});
    } finally {
      state.busy=false;
      if(btn){
        const diag=state.resultado?.diagnosticoError||{};
        const canRetry=diag?.puedeReenviarMismoConsecutivo===true;
        const blocked=diag?.requiereConsultaAntesReenvio===true;
        btn.disabled=Boolean(state.resultado?.autorizado)||blocked;
        if(canRetry && state.resultado?.number){
          btn.textContent=`Corregir y reenviar ${state.resultado?.prefix||''}${state.resultado.number} · mismo consecutivo`;
        }else if(blocked){
          btn.textContent='Consultar DIAN antes de reenviar';
        }else{
          btn.textContent=(inferEnvironment(state.config||{})==='habilitacion')?'Emitir prueba electrónica':'Emitir factura electrónica';
        }
      }
    }
  }

  function base64ToBlob(base64, mime) {
    const binary=atob(base64); const bytes=new Uint8Array(binary.length);
    for(let i=0;i<binary.length;i++) bytes[i]=binary.charCodeAt(i);
    return new Blob([bytes],{type:mime||'application/octet-stream'});
  }
  async function downloadBySaleId(saleIdValue, type) {
    const sid=String(saleIdValue||'').trim();
    if (!sid) return alert('No se encontró la venta asociada a la factura.');
    const funcs=services().functions; if(!funcs) return alert('Firebase Functions no está disponible.');
    try {
      const call=window.lpFiscalCallable(funcs,'descargarDocumentoElectronico');
      const response=await call({saleId:sid, tipo:type});
      const d=response?.data||{};
      if(!d.ok||!d.base64) throw new Error(d.message||'No se pudo descargar el documento.');
      const url=URL.createObjectURL(base64ToBlob(d.base64,d.mime));
      const a=document.createElement('a');
      a.href=url;
      a.download=d.filename||`factura.${type==='pdf'?'pdf':'xml'}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),5000);
      return true;
    } catch(e){
      console.error('[FE] Error descargando documento:', e);
      const raw=String(e?.message||'No se pudo descargar el documento.');
      const clean=raw.replace(/^FirebaseError:\s*/i,'');
      alert(clean);
      return false;
    }
  }

  async function download(type) {
    if (!state.venta) return;
    return downloadBySaleId(saleId(state.venta), type);
  }

  const PRODUCTION_PROTECTED_FIELDS = [
    'lpFECfgEnabled','lpFECfgEnvironment','lpFECfgCompany','lpFECfgNit','lpFECfgTradeName',
    'lpFECfgIssuerPhone','lpFECfgIssuerAddress','lpFECfgIssuerCity','lpFECfgIssuerEmail',
    'lpFECfgResolution','lpFECfgPrefix','lpFECfgStart','lpFECfgEnd',
    'lpFECfgTaxMode','lpFECfgTaxId','lpFECfgTaxPercent','lpFECfgSoftware',
    'lpFECfgContactPlacement','lpFECfgInvoiceNoteTemplate','lpFECfgHead','lpFECfgFoot','lpFECfgSendMe'
  ];

  function configModalVisible() {
    const el=document.getElementById('lpFEConfigModal');
    return Boolean(el && !el.classList.contains('hidden'));
  }

  function reportCenterVisible() {
    const el=document.getElementById('facturacionElectronicaVista');
    return Boolean(el && !el.classList.contains('hidden'));
  }

  function productionOption() {
    return document.querySelector('#lpFECfgEnvironment option[value="produccion"]');
  }

  function applyProductionConfigLock() {
    const select=document.getElementById('lpFECfgEnvironment');
    const banner=document.getElementById('lpFEProductionLockBanner');
    const unlocked=state.productionConfigUnlocked===true;
    const current=String(select?.value||inferEnvironment(state.config||{})).toLowerCase();
    const currentIsProduction=current==='produccion';

    const option=productionOption();
    if(option) option.disabled=!unlocked;

    PRODUCTION_PROTECTED_FIELDS.forEach(id=>{
      const el=document.getElementById(id);
      if(!el) return;
      const shouldDisable=currentIsProduction && !unlocked;
      if(currentIsProduction){
        el.disabled=shouldDisable;
        if(shouldDisable) el.dataset.lpProductionLocked='1';
        else delete el.dataset.lpProductionLocked;
      } else if(el.dataset.lpProductionLocked==='1'){
        el.disabled=false;
        delete el.dataset.lpProductionLocked;
      }
    });

    if(banner){
      if(unlocked){
        banner.className='rounded-xl border border-green-300 bg-green-50 p-4 text-sm text-green-900';
        banner.innerHTML='🔓 <strong>Configuración de Producción desbloqueada.</strong> Puedes seleccionar Producción y editar sus datos. Las validaciones DIAN y el bloqueo de datos de habilitación continúan activos.';
      } else {
        banner.className='rounded-xl border border-slate-300 bg-slate-50 p-4 text-sm';
        banner.innerHTML='🔒 <strong>Producción protegida.</strong> Para habilitar el cambio o edición del ambiente de Producción, presiona <kbd class="px-2 py-1 rounded border bg-white font-black">Ctrl + A</kbd>.';
      }
    }
  }

  function notifyProductionUnlock(unlocked) {
    try { global.dispatchEvent(new CustomEvent('lp:fe-production-unlock-changed',{detail:{unlocked:Boolean(unlocked)}})); } catch(_){}
  }

  function unlockProductionConfig() {
    if(!isAdmin()) return false;
    state.productionConfigUnlocked=true;
    applyProductionConfigLock();
    notifyProductionUnlock(true);
    return true;
  }

  function lockProductionConfig() {
    state.productionConfigUnlocked=false;
    applyProductionConfigLock();
    notifyProductionUnlock(false);
  }

  function closeConfig() {
    hide('lpFEConfigModal');
    lockProductionConfig();
  }

  function installProductionShortcut() {
    if(global.__LP_FE_CTRLA_PRODUCTION_SHORTCUT__) return;
    global.__LP_FE_CTRLA_PRODUCTION_SHORTCUT__=true;
    document.addEventListener('keydown', async (event)=>{
      if(!isAdmin()) return;
      const key=String(event.key||'').toLowerCase();
      if(!(event.ctrlKey && !event.altKey && !event.shiftKey && key==='a')) return;
      const modalOpen=configModalVisible();
      const centerOpen=reportCenterVisible();
      if(!modalOpen && !centerOpen) return;
      const tag=String(event.target?.tagName||'').toUpperCase();
      if(!modalOpen && ['INPUT','TEXTAREA','SELECT'].includes(tag)) return;
      event.preventDefault();
      event.stopPropagation();
      if(!state.productionConfigUnlocked){
        state.productionConfigUnlocked=true;
        if(!modalOpen){
          try { await openConfig(); } catch(e) { console.error(e); }
        }
        applyProductionConfigLock();
        notifyProductionUnlock(true);
        alert('🔓 Configuración de Producción habilitada. Las validaciones de seguridad continúan activas.');
      } else {
        applyProductionConfigLock();
      }
    }, true);
  }

  async function openConfig() {
    if (!isAdmin()) return alert('Solo administrador puede configurar facturación electrónica.');
    ensureModals();
    const cfg=await loadConfig(true).catch(()=>({}));
    document.getElementById('lpFECfgEnabled').checked=cfg.enabled===true;
    document.getElementById('lpFECfgEnvironment').value=inferEnvironment(cfg);
    document.getElementById('lpFECfgCompany').value=cfg.company||'';
    document.getElementById('lpFECfgNit').value=cfg.nitEmisor||'';
    document.getElementById('lpFECfgTradeName').value=cfg.tradeName||'';
    document.getElementById('lpFECfgIssuerPhone').value=cfg.issuerPhone||'';
    document.getElementById('lpFECfgIssuerAddress').value=cfg.issuerAddress||'';
    document.getElementById('lpFECfgIssuerCity').value=cfg.issuerCity||'';
    document.getElementById('lpFECfgIssuerEmail').value=cfg.issuerEmail||'';
    document.getElementById('lpFECfgResolution').value=cfg.resolutionNumber||'';
    document.getElementById('lpFECfgPrefix').value=cfg.prefix||'';
    document.getElementById('lpFECfgStart').value=cfg.numeroInicial||'';
    document.getElementById('lpFECfgEnd').value=cfg.numeroFinal||'';
    const nc=cfg.notaCredito||{};
    document.getElementById('lpFECfgNCEnabled').checked=nc.enabled===true;
    document.getElementById('lpFECfgNCResolution').value=nc.resolutionNumber||'';
    document.getElementById('lpFECfgNCPrefix').value=nc.prefix||'';
    document.getElementById('lpFECfgNCStart').value=nc.numeroInicial||'';
    document.getElementById('lpFECfgNCEnd').value=nc.numeroFinal||'';
    document.getElementById('lpFECfgNCResolutionDate').value=nc.resolutionDate||'';
    document.getElementById('lpFECfgNCDateFrom').value=nc.dateFrom||'';
    document.getElementById('lpFECfgNCDateTo').value=nc.dateTo||'';
    document.getElementById('lpFECfgNCTechnicalKey').value=nc.technicalKey||'';
    const ncStatus=document.getElementById('lpFECfgNCStatus');
    if(ncStatus) ncStatus.textContent=nc.registradaNextpyme===true?'✅ Resolución registrada/sincronizada con Nextpyme.':'Aún no confirmada en Nextpyme.';
    document.getElementById('lpFECfgTaxMode').value=cfg.taxMode||'';
    document.getElementById('lpFECfgTaxId').value=String(cfg.taxId||1);
    document.getElementById('lpFECfgTaxPercent').value=cfg.taxPercent ?? '';
    document.getElementById('lpFECfgSoftware').value=cfg.software||'La Parepa POS';
    document.getElementById('lpFECfgContactPlacement').value=cfg.issuerContactPlacement||'header';
    document.getElementById('lpFECfgInvoiceNoteTemplate').value=cfg.invoiceNoteTemplate||'Venta La Parepa · comanda {comanda}';
    document.getElementById('lpFECfgHead').value=cfg.headNote||'';
    document.getElementById('lpFECfgFoot').value=cfg.footNote||'';
    document.getElementById('lpFECfgSendMe').checked=cfg.sendmailtome===true;
    toggleTaxConfig();
    show('lpFEConfigModal');
    applyProductionConfigLock();
  }
  function toggleTaxConfig() {
    const tax=String(document.getElementById('lpFECfgTaxMode')?.value||'')==='tax';
    document.getElementById('lpFECfgTaxFields')?.classList.toggle('hidden',!tax);
  }
  async function saveConfig() {
    if (!isAdmin()) return alert('Solo administrador puede guardar esta configuración.');
    const taxMode=String(document.getElementById('lpFECfgTaxMode').value||'');
    const cfg={
      enabled:Boolean(document.getElementById('lpFECfgEnabled').checked),
      environment:String(document.getElementById('lpFECfgEnvironment').value||'').trim().toLowerCase(),
      company:String(document.getElementById('lpFECfgCompany').value||'').trim(),
      nitEmisor:String(document.getElementById('lpFECfgNit').value||'').trim(),
      tradeName:String(document.getElementById('lpFECfgTradeName').value||'').trim(),
      issuerPhone:String(document.getElementById('lpFECfgIssuerPhone').value||'').trim(),
      issuerAddress:String(document.getElementById('lpFECfgIssuerAddress').value||'').trim(),
      issuerCity:String(document.getElementById('lpFECfgIssuerCity').value||'').trim(),
      issuerEmail:String(document.getElementById('lpFECfgIssuerEmail').value||'').trim(),
      resolutionNumber:String(document.getElementById('lpFECfgResolution').value||'').trim(),
      prefix:String(document.getElementById('lpFECfgPrefix').value||'').trim().toUpperCase(),
      numeroInicial:Number(document.getElementById('lpFECfgStart').value||0),
      numeroFinal:Number(document.getElementById('lpFECfgEnd').value||0),
      notaCredito:{
        enabled:Boolean(document.getElementById('lpFECfgNCEnabled').checked),
        resolutionNumber:String(document.getElementById('lpFECfgNCResolution').value||'').trim(),
        prefix:String(document.getElementById('lpFECfgNCPrefix').value||'').trim().toUpperCase(),
        numeroInicial:Number(document.getElementById('lpFECfgNCStart').value||0),
        numeroFinal:Number(document.getElementById('lpFECfgNCEnd').value||0),
        resolutionDate:String(document.getElementById('lpFECfgNCResolutionDate').value||'').trim(),
        dateFrom:String(document.getElementById('lpFECfgNCDateFrom').value||'').trim(),
        dateTo:String(document.getElementById('lpFECfgNCDateTo').value||'').trim(),
        technicalKey:String(document.getElementById('lpFECfgNCTechnicalKey').value||'').trim(),
        registradaNextpyme:state.config?.notaCredito?.registradaNextpyme===true
      },
      taxMode,
      taxId:taxMode==='tax'?Number(document.getElementById('lpFECfgTaxId').value||0):null,
      taxPercent:taxMode==='tax'?Number(document.getElementById('lpFECfgTaxPercent').value||0):0,
      software:String(document.getElementById('lpFECfgSoftware').value||'La Parepa POS').trim(),
      issuerContactPlacement:String(document.getElementById('lpFECfgContactPlacement').value||'header').trim(),
      invoiceNoteTemplate:String(document.getElementById('lpFECfgInvoiceNoteTemplate').value||'').trim(),
      headNote:String(document.getElementById('lpFECfgHead').value||'').trim(),
      footNote:String(document.getElementById('lpFECfgFoot').value||'').trim(),
      sendmailtome:Boolean(document.getElementById('lpFECfgSendMe').checked),
      actualizadoEn:global.firebase.firestore.FieldValue.serverTimestamp(),
      versionSistema:VERSION
    };
    if (!['habilitacion','produccion'].includes(cfg.environment)) return alert('Selecciona el ambiente de facturación: Habilitación / pruebas o Producción.');
    if(cfg.environment==='produccion' && state.productionConfigUnlocked!==true) return alert('Producción está protegida. Presiona Ctrl + A dentro de esta configuración para habilitarla antes de guardar.');
    if (!cfg.company || !cfg.nitEmisor || !cfg.resolutionNumber || !cfg.prefix || cfg.numeroInicial<=0 || cfg.numeroFinal<cfg.numeroInicial || !['none','tax'].includes(cfg.taxMode)) return alert('Completa todos los campos obligatorios y verifica que el número final sea mayor o igual al inicial.');
    if(cfg.environment==='produccion' && knownHabilitationSignature(cfg)) return alert('No se puede guardar como PRODUCCIÓN: SETP / 18760000001 / numeración 990000xxx corresponde a la configuración de habilitación/pruebas detectada. Ingresa la resolución y numeración reales de producción.');
    if(cfg.notaCredito.enabled && (!cfg.notaCredito.resolutionNumber || !cfg.notaCredito.prefix || cfg.notaCredito.numeroInicial<=0 || cfg.notaCredito.numeroFinal<cfg.notaCredito.numeroInicial)) return alert('Completa resolución, prefijo y rango válidos para Nota Crédito.');
    if(cfg.taxMode==='tax' && (!cfg.taxId || !Number.isFinite(cfg.taxPercent) || cfg.taxPercent<0)) return alert('Configura correctamente el impuesto.');
    if(!['header','footer','none'].includes(cfg.issuerContactPlacement)) return alert('Selecciona dónde deseas mostrar los datos de contacto del emisor.');
    if(cfg.issuerEmail && !/^\S+@\S+\.\S+$/.test(cfg.issuerEmail)) return alert('El correo del emisor no es válido.');

    if(cfg.environment==='habilitacion' && cfg.enabled){
      const ok=confirm('Guardarás la facturación como HABILITACIÓN / PRUEBAS. Los documentos emitidos no deben tratarse como facturas fiscales de producción.\n\n¿Guardar configuración?');
      if(!ok) return;
    }

    if(cfg.environment==='produccion'){
      const ok=confirm('⚠️ Vas a guardar el ambiente de PRODUCCIÓN.\n\nConfirma que resolución, prefijo, rango, NIT y cuenta/token de Nextpyme corresponden realmente a producción.\n\n¿Continuar?');
      if(!ok) return;
    }

    await configRef().set(cfg,{merge:true});
    state.config=cfg;
    alert(`Configuración guardada. Ambiente: ${environmentLabel(cfg.environment)}.`);
    closeConfig();
  }


  async function registrarResolucionNCNextpyme(){
    if(!isAdmin()) return alert('Solo administrador puede registrar resoluciones.');
    const ncEnabled=Boolean(document.getElementById('lpFECfgNCEnabled')?.checked);
    if(!ncEnabled) return alert('Primero habilita y guarda la configuración de Nota Crédito.');
    const status=document.getElementById('lpFECfgNCStatus');
    try{
      if(status) status.textContent='Registrando resolución de Nota Crédito en Nextpyme…';
      // Guardar los datos locales antes de registrarlos.
      await saveConfig();
      const funcs=services().functions;
      const response=await window.lpFiscalCallable(funcs,'guardarResolucionNotaCreditoNextpyme')({});
      if(response?.data?.ok){
        if(status) status.textContent='✅ Resolución de Nota Crédito registrada en Nextpyme.';
        alert('Resolución de Nota Crédito registrada en Nextpyme con type_document_id 4.');
      }
    }catch(error){
      if(status) status.textContent='❌ No se pudo registrar.';
      alert(String(error?.message||'No se pudo registrar la resolución de Nota Crédito.').replace(/^FirebaseError:\s*/i,''));
    }
  }

  function syncConfigButton() {
    const btn=document.getElementById('lpFEConfigBtn');
    if(btn) btn.classList.toggle('hidden', !isAdmin());
  }

  function installConfigButton() {
    const section=document.getElementById('ventasSeccion'); if(!section||document.getElementById('lpFEConfigBtn')) return;
    const h=section.querySelector('h3'); if(!h) return;
    const row=document.createElement('div'); row.className='flex flex-wrap items-center justify-between gap-2 mb-3';
    h.parentNode.insertBefore(row,h); row.appendChild(h);
    const btn=document.createElement('button'); btn.id='lpFEConfigBtn'; btn.type='button'; btn.className='hidden bg-gray-900 hover:bg-black text-white px-3 py-2 rounded-xl text-sm font-bold'; btn.textContent='⚙️ Facturación electrónica'; btn.onclick=openConfig; row.appendChild(btn);
    syncConfigButton();
    try {
      services().auth?.onAuthStateChanged?.(() => setTimeout(syncConfigButton, 400));
    } catch (_) {}
  }


  async function consultarEstadoActual(){
    const sid=saleId(state.venta);
    if(!sid) return alert('No hay una venta activa para consultar.');
    try{
      const funcs=services().functions;
      const response=await window.lpFiscalCallable(funcs,'consultarEstadoFacturaElectronica')({saleId:sid});
      const result=response?.data||{};
      renderResult({...state.resultado,...result,autorizado:result.estado==='autorizado',cufe:result?.respuesta?.cufe||state.resultado?.cufe||'',environment:state.resultado?.environment||inferEnvironment(state.config||{})});
      global.dispatchEvent(new CustomEvent('lp:facturacion-electronica-actualizada',{detail:{saleId:sid}}));
    }catch(error){
      alert(String(error?.message||'No se pudo consultar el estado DIAN.').replace(/^FirebaseError:\s*/i,''));
    }
  }

  async function reenviarCorreoActual(){
    const sid=saleId(state.venta);
    if(!sid) return alert('No hay una factura activa.');
    const current=String(document.getElementById('lpFEEmail')?.value||'').trim();
    const email=prompt('Correo al que deseas reenviar la factura:',current);
    if(email===null) return;
    if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) return alert('Escribe un correo válido.');
    try{
      const funcs=services().functions;
      const response=await window.lpFiscalCallable(funcs,'reenviarFacturaElectronica')({saleId:sid,email:String(email).trim()});
      if(response?.data?.ok) alert(`Factura reenviada a ${String(email).trim()}.`);
    }catch(error){
      alert(String(error?.message||'No se pudo reenviar la factura.').replace(/^FirebaseError:\s*/i,''));
    }
  }

  global.lpAbrirFacturaElectronica=openInvoice;
  global.lpAbrirFacturaElectronicaVenta=openInvoiceSale;
  global.lpFEDescargarVenta=downloadBySaleId;
  global.lpCerrarFacturaElectronica=()=>hide('lpFacturaElectronicaModal');
  global.lpFECambiarTipoCliente=setClientType;
  global.lpEmitirFacturaElectronica=emitInvoice;
  global.lpFEDescargar=download;
  global.lpAbrirConfigFacturacion=openConfig;
  global.lpCerrarConfigFacturacion=closeConfig;
  global.lpGuardarConfigFacturacion=saveConfig;
  global.lpFEToggleTaxConfig=toggleTaxConfig;
  global.lpFERegistrarResolucionNCNextpyme=registrarResolucionNCNextpyme;
  global.lpFETogglePaymentFields=togglePaymentFields;
  global.lpFEConsultarEstadoActual=consultarEstadoActual;
  global.lpFEReenviarCorreoActual=reenviarCorreoActual;
  global.lpFEConsultarRutRues=consultarRutRues;
  global.lpFESincronizarMunicipio=syncMunicipalityFromInput;
  global.lpFEDesbloquearProduccion=unlockProductionConfig;
  global.lpFEBloquearProduccion=lockProductionConfig;
  global.lpFEProduccionDesbloqueada=()=>state.productionConfigUnlocked===true;
  global.lpFEAplicarBloqueoProduccion=applyProductionConfigLock;

  function init(){ ensureModals(); installConfigButton(); loadMunicipalities(); }
  installProductionShortcut();
  if(document.readyState==='loading') document.addEventListener('DOMContentLoaded',init,{once:true}); else init();
})(window);
