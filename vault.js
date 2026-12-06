(() => {
  'use strict';
  const base = new URL('./', location.href);
  const form = document.getElementById('vault-form');
  const input = document.getElementById('vault-code');
  const button = document.getElementById('vault-submit');
  const status = document.getElementById('vault-status');
  const gate = document.getElementById('vault-gate');
  const gallery = document.getElementById('vault-gallery');
  const objectURLs = new Set();
  let epoch = 0, fetchController = null, appScript = null;
  const decoder = new TextDecoder('utf-8', {fatal:true});
  function decode64(value, url=false) {
    if (typeof value !== 'string') throw new Error('Format invalide');
    const normalized = url ? value.replace(/-/g,'+').replace(/_/g,'/') : value;
    const binary = atob(normalized + '='.repeat((4-normalized.length%4)%4));
    return Uint8Array.from(binary, character => character.charCodeAt(0));
  }
  function conceal(focus=true) {
    epoch++;
    fetchController?.abort(); fetchController=null;
    window.MEMORY_GALLERY_DESTROY?.();
    window.MEMORIES=undefined;
    for (const url of objectURLs) URL.revokeObjectURL(url);
    objectURLs.clear();
    appScript?.remove(); appScript=null;
    for (const id of ['memory-carousel','memory-progress','memory-caption','memory-announcement']) document.getElementById(id)?.replaceChildren();
    for (const id of ['memory-year','memory-position','memory-total']) {const node=document.getElementById(id);if(node)node.textContent='—';}
    gallery.hidden=true;gate.hidden=false;input.value='';button.disabled=false;
    document.title='Galerie privée';
    if(focus)input.focus();
  }
  async function unlock(event) {
    event.preventDefault();
    const attempt=++epoch;
    button.disabled=true;status.textContent='Ouverture des souvenirs…';
    let rawKey=null, plain=null, key=null, code=input.value.trim(), pack=null;
    input.value='';
    try {
      if(!isSecureContext||!crypto.subtle)throw new Error('HTTPS requis');
      if(!/^[A-Za-z0-9_-]{43}$/.test(code))throw new Error('Code invalide');
      rawKey=decode64(code,true);code='';if(rawKey.length!==32)throw new Error('Code invalide');
      key=await crypto.subtle.importKey('raw',rawKey,'AES-GCM',false,['decrypt']);
      rawKey.fill(0);rawKey=null;
      if(attempt!==epoch)return;
      fetchController=new AbortController();
      const fetchOptions={cache:'no-store',credentials:'omit',redirect:'error',signal:fetchController.signal};
      const manifestResponse=await fetch(new URL('vault.json',base),fetchOptions);
      if(!manifestResponse.ok)throw new Error('Indisponible');
      const manifest=await manifestResponse.json();
      if(attempt!==epoch)return;
      if(manifest.version!==1||manifest.aad!=='mobile-demo:v1'||!/^vault-[a-f0-9]{32}\.bin$/.test(manifest.file))throw new Error('Manifeste invalide');
      const response=await fetch(new URL(manifest.file,base),fetchOptions);
      if(!response.ok||Number(response.headers.get('content-length')||0)>20*1024*1024)throw new Error('Indisponible');
      const encrypted=new Uint8Array(await response.arrayBuffer());
      if(attempt!==epoch)return;
      if(encrypted.byteLength<28||encrypted.byteLength>20*1024*1024)throw new Error('Indisponible');
      plain=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:encrypted.subarray(0,12),additionalData:new TextEncoder().encode(manifest.aad),tagLength:128},key,encrypted.subarray(12)));
      key=null;if(attempt!==epoch)return;pack=JSON.parse(decoder.decode(plain));plain.fill(0);plain=null;
      if(attempt!==epoch)return;
      if(pack.version!==1||!Array.isArray(pack.memories)||pack.memories.length!==3)throw new Error('Souvenirs indisponibles');
      const memories=[];
      for(const [index,item] of pack.memories.entries()) {
        if(item.mime!=='image/jpeg'||typeof item.data!=='string'||item.data.length>8*1024*1024||!Number.isInteger(item.year)||item.year<1800||item.year>2200)throw new Error('Souvenir invalide');
        const bytes=decode64(item.data);const blob=new Blob([bytes],{type:item.mime});bytes.fill(0);
        const src=URL.createObjectURL(blob);objectURLs.add(src);
        memories.push({id:String(index+1),src,year:item.year,dateLabel:'Année estimée',alt:`Souvenir de famille ${index+1}`});
        item.data='';
      }
      pack=null;
      if(attempt!==epoch)return;
      window.MEMORIES=memories;
      gallery.hidden=false;gate.hidden=true;status.textContent='';document.title='Nos souvenirs';
      appScript=document.createElement('script');appScript.src=new URL('app.js',base).href;
      await new Promise((resolve,reject)=>{appScript.onload=resolve;appScript.onerror=()=>reject(new Error('Interface indisponible'));document.body.append(appScript);});
      if(attempt!==epoch)return;
      document.getElementById('memory-carousel')?.focus({preventScroll:true});
    } catch {
      if(attempt===epoch){conceal();status.textContent='Ouverture impossible. Vérifie le code et ta connexion, puis réessaie.';}
    } finally {
      code='';key=null;rawKey?.fill(0);plain?.fill(0);pack=null;
      if(attempt===epoch)button.disabled=false;
    }
  }
  form.addEventListener('submit',unlock);
  document.querySelector('[data-lock]')?.addEventListener('click',()=>{conceal();status.textContent='Galerie verrouillée.';});
  window.addEventListener('pagehide',()=>conceal(false));
  window.addEventListener('pageshow',event=>{if(event.persisted)conceal(false);});
})();
