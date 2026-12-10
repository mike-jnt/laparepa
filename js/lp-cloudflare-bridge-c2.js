/* C2.13.34 - Puente GitHub Pages -> Cloudflare Workers; Firebase por defecto. */
(function(g){
  'use strict';
  const CONFIG=g.LP_RUNTIME_CONFIG||Object.freeze({transport:'firebase',workerURL:''});
  function workerUrl(){
    const text=String(CONFIG.workerURL||'').trim().replace(/\/$/,'');
    if(!text || !/^https:\/\/[a-z0-9.-]+(?::443)?$/i.test(text)) throw new Error('Falta URL HTTPS valida del Worker.');
    return text;
  }
  g.lpFiscalCallable=function(firebaseFunctions,name){
    if(CONFIG.transport!=='cloudflare'){
      if(!firebaseFunctions || typeof firebaseFunctions.httpsCallable!=='function')throw new Error('Firebase Functions no disponible.');
      return firebaseFunctions.httpsCallable(name);
    }
    if(!/^[A-Za-z0-9]+$/.test(name))throw new Error('Nombre de funcion invalido.');
    return async function(data){
      const user=g.firebase?.auth?.().currentUser;
      if(!user)throw new Error('Inicia sesion para utilizar facturacion.');
      const token=await user.getIdToken();
      const res=await fetch(`${workerUrl()}/api/${encodeURIComponent(name)}`,{
        method:'POST',mode:'cors',headers:{'Content-Type':'application/json','Authorization':`Bearer ${token}`},
        body:JSON.stringify({data:data||{}}),cache:'no-store'
      });
      let obj={};try{obj=await res.json();}catch{}
      if(!res.ok || obj.error){const e=new Error(obj.error?.message||`Cloudflare HTTP ${res.status}`);e.code=obj.error?.status||`HTTP_${res.status}`;throw e;}
      return {data:obj.result};
    };
  };
  g.lpFiscalBridgeStatus=()=>({transport:CONFIG.transport,configured:!!CONFIG.workerURL});
})(window);
