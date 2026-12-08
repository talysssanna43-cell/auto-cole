(function(root){
 'use strict';
 const icons={planning:'M4 5h16v16H4ZM4 9h16M8 2v5m8-5v5',contact:'M4 5h16v14H4ZM4 5l8 7 8-7',support:'M4 4h16v13H9l-5 4ZM8 8h8M8 12h5',factures:'M5 2h14v20l-4-2-3 2-3-2-4 2ZM8 7h8M8 12h8',posts:'M8 8a4 4 0 1 0 8 0 4 4 0 0 0-8 0ZM4 21a8 8 0 0 1 16 0',analytics:'M4 3v18h17M8 17v-5m5 5V8m5 9V4',vehicles:'M3 11l3-6h12l3 6v8h-3v-3H6v3H3ZM3 11h18M7 13h1m8 0h1',more:'M4 6h16M4 12h16M4 18h16',other:'M5 4h14v16H5ZM8 8h8M8 12h8M8 16h4'};
 const routes=[
 ['admin-planning.html','Planning','planning','Quotidien'],['admin-contact.html','Contact','contact','Quotidien'],['admin-support.html','Support','support','Quotidien'],
 ['admin-factures.html','Factures / charges','factures','Gestion'],['admin-moniteurs.html','Postes','posts','Gestion'],['admin-vehicules.html','Véhicules','vehicles','Gestion'],['admin-analytics.html','Statistiques','analytics','Gestion'],['admin-comptabilite.html','Comptabilité','factures','Gestion'],
 ['admin-partenaires.html','Partenaires','posts','Suivi'],['admin-candidatures.html','Candidatures','posts','Suivi'],['admin-code-rousseau.html','Accès au code','other','Suivi'],['admin-reviews.html','Avis','other','Suivi'],
 ['admin-marketing.html','Inscriptions cette année','analytics','Mon activité']
 ];
 const escape=value=>String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function role(user){return user?.app_role || user?.role || '';}
 function allowed(r){return routes.filter(item=>r==='admin'?item[0]!=='admin-marketing.html':r==='secretary'?['admin-planning.html','admin-contact.html','admin-support.html'].includes(item[0]):r==='marketing'?item[0]==='admin-marketing.html':false);}

 function mountCountBadge(doc, { path, anchor, endpoint, countField, describe, refreshEvent }) {
  const badges = [...doc.querySelectorAll(`[data-aa-badge="${path}"]`)];
  if (!badges.length || typeof root.fetch !== 'function') return;

  function displayCount(count) {
   for (const badge of badges) {
    const link = badge.closest('a');
    badge.hidden = count === 0;
    badge.textContent = String(count);
    badge.setAttribute('aria-hidden', 'true');
    link.setAttribute('href', count ? `${path}#${anchor}` : path);
    if (count) link.setAttribute('aria-label', describe(count));
    else link.removeAttribute('aria-label');
   }
  }

  let inFlight = null;
  let requestToken = null;
  let revision = 0;
  function refresh(force = false) {
   const token = root.authSession?.getToken?.();
   if (!token || role(root.authSession?.getCachedUser?.()) !== 'admin') {
    if (requestToken) {
     requestToken = null;
     revision += 1;
     displayCount(0);
    }
    return;
   }
   if (doc.hidden || (!force && inFlight && requestToken === token)) return;
   if (requestToken && requestToken !== token) displayCount(0);
   requestToken = token;
   const current = ++revision;
   const request = (async () => {
    try {
     const response = await root.fetch(`/.netlify/functions/${endpoint}?view=count`, {
      headers: { Authorization: `Bearer ${token}` }, cache: 'no-store'
     });
     const result = await response.json();
     if (current !== revision || root.authSession?.getToken?.() !== token) return;
     const count = result[countField];
     if (response.ok && result.ok && Number.isSafeInteger(count) && count >= 0) displayCount(count);
    } catch (error) {
     // The next visible refresh can recover from a transient failure.
     root.console?.warn?.('Compteur de notifications indisponible :', error);
    }
   })().finally(() => {
    if (inFlight === request) inFlight = null;
   });
   inFlight = request;
  }

  if (refreshEvent) root.addEventListener?.(refreshEvent, () => refresh(true));
  root.addEventListener?.('auth-session-ready', () => refresh());
  doc.addEventListener('visibilitychange', () => { if (!doc.hidden) refresh(); });
  root.setInterval?.(refresh, 30000);
  refresh();
 }

 function init(){
  const doc=root.document;if(!doc||doc.querySelector('.aa-header'))return;
  const user=root.authSession?.getCachedUser?.();const currentRole=role(user);if(!['admin','secretary','marketing'].includes(currentRole))return;
  const available=allowed(currentRole);const page=root.location.pathname.split('/').pop(),current=page==='admin-review-reminders.html'?'admin-reviews.html':page;doc.body.classList.add('admin-app');
  const main=doc.querySelector('main,.main,.request-center,.seo-main,.container');if(main)main.classList.add('aa-main');
  const svg=key=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${icons[key] || icons.other}"/></svg>`;
  const link=(item,short=false)=>{
   const label=short&&item[2]==='factures'?'Factures':item[1];
   return `<a href="${item[0]}"${item[0]===current?' class="active" aria-current="page"':''}>${svg(item[2])}<span>${escape(label)}</span><i data-aa-badge="${item[0]}" hidden></i></a>`;
  };
  const grouped=()=>[...new Set(available.map(item=>item[3]))].map(group=>`<p class="aa-group">${group}</p>${available.filter(item=>item[3]===group).map(item=>link(item)).join('')}`).join('');
  const name=[user.prenom,user.nom].filter(Boolean).join(' ') || (currentRole==='admin'?'Administration':currentRole==='secretary'?'Secrétariat':'Marketing et communication');
  const profile=`<div class="aa-profile"><strong>${escape(name)}</strong><span>${escape(user.email || '')}</span></div>`;
  const footer='<a href="index.html">Retour au site</a><button type="button" data-aa-logout>Déconnexion</button>';
  const primary=available.filter(item=>(currentRole==='secretary'?['planning','contact','support']:currentRole==='marketing'?['analytics']:['planning','contact','factures']).includes(item[2])&&(!['admin-comptabilite.html','admin-analytics.html'].includes(item[0])||currentRole==='marketing'));
  doc.body.insertAdjacentHTML('afterbegin',`<header class="aa-header"><a href="${available[0][0]}" class="aa-brand"><img src="assets/logo.png" alt="" width="36" height="36"><span>Auto-École<strong>Breteuil</strong></span></a><span>${currentRole==='admin'?'Administration':currentRole==='secretary'?'Secrétariat':'Marketing et communication'}</span>${currentRole==='admin'?'<a class="aa-new-registration" href="inscription.html?admin=true" aria-label="Inscrire un élève avec un paiement en espèces ou par chèque">+ Inscrire un élève</a>':''}</header><aside class="aa-sidebar" aria-label="Navigation du personnel">${profile}${grouped()}${footer}</aside><nav class="aa-bottom" aria-label="Navigation mobile du personnel">${primary.map(item=>link(item,true)).join('')}<button type="button" data-aa-menu aria-label="Ouvrir le menu" aria-expanded="false">${svg('more')}<span>Menu</span></button></nav><div class="aa-overlay" hidden><section role="dialog" aria-modal="true" aria-label="Menu du personnel" class="aa-menu"><header><h2>Menu</h2><button type="button" data-aa-close aria-label="Fermer le menu">✕</button></header>${profile}${grouped()}${footer}</section></div>`);
  doc.querySelector('.aa-bottom').style.setProperty('--aa-columns',String(primary.length+1));
  const overlay=doc.querySelector('.aa-overlay'),toggle=doc.querySelector('[data-aa-menu]');
  function close(){overlay.hidden=true;toggle.setAttribute('aria-expanded','false');doc.body.classList.remove('aa-menu-open');}
  toggle.addEventListener('click',()=>{overlay.hidden=false;toggle.setAttribute('aria-expanded','true');doc.body.classList.add('aa-menu-open');doc.querySelector('[data-aa-close]').focus();});
  doc.querySelector('[data-aa-close]').addEventListener('click',()=>{close();toggle.focus();});overlay.addEventListener('click',event=>{if(event.target===overlay)close();});
  overlay.addEventListener('keydown',event=>{if(event.key==='Escape'){close();toggle.focus();}if(event.key==='Tab'){const focus=[...overlay.querySelectorAll('a,button')];if(event.shiftKey&&doc.activeElement===focus[0]){event.preventDefault();focus.at(-1).focus();}else if(!event.shiftKey&&doc.activeElement===focus.at(-1)){event.preventDefault();focus[0].focus();}}});
  doc.querySelectorAll('[data-aa-logout]').forEach(btn=>btn.addEventListener('click',async()=>{try{await root.authSession?.logout?.();}finally{root.location.href='connexion.html';}}));
  // Mirror the existing notification badges without creating additional data reads.
  const badges={contactBadge:'admin-contact.html',supportBadge:'admin-support.html',candidaturesBadge:'admin-candidatures.html',reviewsBadge:'admin-reviews.html',codeRousseuBadge:'admin-code-rousseau.html'};
  function syncBadges(){for(const [id,path] of Object.entries(badges)){const source=doc.getElementById(id);if(!source)continue;const count=Number(source.textContent);doc.querySelectorAll(`[data-aa-badge="${path}"]`).forEach(target=>{target.hidden=!(count>0&&!source.hidden&&source.style.display!=='none');target.textContent=count>99?'99+':String(count);});}}
  if(root.MutationObserver){for(const id of Object.keys(badges)){const source=doc.getElementById(id);if(source)new root.MutationObserver(syncBadges).observe(source,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['hidden','style']});}}syncBadges();
  if (currentRole === 'admin') {
   mountCountBadge(doc, {
    path: 'admin-comptabilite.html', anchor: 'encaissements-a-verifier', endpoint: 'admin-pack-payment-receipts',
    countField: 'count', refreshEvent: 'accounting-receipts-updated',
    describe: count => `Comptabilité, ${count} encaissement${count === 1 ? '' : 's'} à vérifier`
   });
   if (doc.body.hasAttribute('data-friday-code-count')) {
    mountCountBadge(doc, {
     path: 'admin-partenaires.html', anchor: 'code-du-vendredi', endpoint: 'friday-code-sessions', countField: 'pending_count',
     describe: count => `Partenaires, ${count} demande${count === 1 ? '' : 's'} de cours de code à répartir`
    });
   }
  }
  doc.documentElement.removeAttribute('data-app-render');
 }
 root.BreteuilAdminApp={init,allowed};if(typeof module==='object'&&module.exports)module.exports={allowed};
 if(root.document){root.addEventListener?.('auth-session-ready',init);if(root.document.readyState==='loading')root.document.addEventListener('DOMContentLoaded',init,{once:true});else init();}
})(typeof window==='object'?window:{});
