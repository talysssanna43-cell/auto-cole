(function(root,factory){const api=factory(root);if(typeof module==='object'&&module.exports)module.exports=api;else{root.InstructorSpaceApp=api;api.init();}})(typeof window==='object'?window:{},function(root){
 const paths={planning:'M4 5h16v16H4ZM4 9h16M8 2v5m8-5v5',frais:'M5 2h14v20l-4-2-3 2-3-2-4 2ZM8 7h8M8 12h8M8 17h4',primes:'M8 3h8v7a4 4 0 0 1-8 0ZM8 5H3v3a5 5 0 0 0 5 5m8-8h5v3a5 5 0 0 1-5 5M12 14v7M8 21h8',conges:'M3 12a9 9 0 0 1 18 0ZM12 3v17a2 2 0 0 1-4 0',annulations:'M4 5h16v16H4ZM4 9h16M8 2v5m8-5v5M9 13l6 5m0-5-6 5',more:'M4 6h16M4 12h16M4 18h16'};
 const icon=name=>`<svg class="im-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[name] || paths.more}"/></svg>`;
 paths.bilans='M8 4H5v17h14V4h-3M8 3h8v4H8ZM8 12l2 2 5-5m-7 8h8';
 const primary=[['planning','Planning'],['bilans','Bilans']],secondary=[['frais','Factures'],['primes','Primes'],['conges','Congés'],['annulations','Annulations'],['profil','Mon profil']];
 const escape=value=>String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function profile(doc){
  const user=root.authSession?.getCachedUser?.() || {},name=[user.prenom,user.nom].filter(Boolean).join(' ').trim() || user.instructor_name || 'Moniteur';
  doc.querySelectorAll('[data-im-profile]').forEach(node=>{node.innerHTML=`<strong>${escape(name)}</strong><span>${escape(user.email || '')}</span><small>Moniteur</small>`;});
 }
 function init(){
  const doc=root.document;if(!doc||doc.body.classList.contains('instructor-app'))return;
  const standalone=doc.body.dataset.instructorPage;
  const main=doc.querySelector('.main') || (standalone?doc.querySelector('.container'):null);if(!main)return;
  doc.body.classList.add('instructor-app');
  const button=([key,label])=>`<button type="button" data-im-tab="${key}">${icon(key)}<span>${label}</span>${key==='bilans'?'<span class="im-unread-dot" data-im-pending-report hidden aria-hidden="true"></span>':''}</button>`;
  const reportUrl=root.BreteuilUnifiedSitePreview?'/__preview/signalements/moniteur':'signaler-un-probleme.html';
  const report=`<a href="${reportUrl}">Signaler un problème</a>`;
  doc.body.insertAdjacentHTML('afterbegin',`<header class="im-header"><a href="index.html" class="im-brand"><img src="assets/logo.png" alt="" width="38" height="38"><span>Auto-École<strong>Breteuil</strong></span></a><span class="im-space-title">Espace moniteur</span></header><aside class="im-sidebar" aria-label="Navigation moniteur">${primary.map(button).join('')}<p>Mon activité</p>${secondary.map(button).join('')}${report}<a href="index.html">Retour au site</a><button type="button" data-im-logout>Déconnexion</button></aside><nav class="im-bottom" aria-label="Navigation mobile moniteur">${primary.map(button).join('')}<button type="button" class="im-menu-toggle" aria-label="Ouvrir le menu" aria-expanded="false">${icon('more')}<span>Menu</span></button></nav><div class="im-menu-overlay" hidden><section class="im-menu" role="dialog" aria-modal="true" aria-label="Menu moniteur"><header><h2>Menu</h2><button type="button" data-im-close aria-label="Fermer le menu">✕</button></header><div class="im-profile-summary" data-im-profile></div>${[...primary,...secondary].map(button).join('')}${report}<a href="index.html">Retour au site</a><button type="button" data-im-logout>Déconnexion</button></section></div>`);
  doc.querySelectorAll('.im-sidebar,.im-menu').forEach(menu=>menu.querySelector('a[href="index.html"]')?.insertAdjacentHTML('beforebegin','<a href="retours-cours.html">Retours après les cours</a>'));
  profile(doc);doc.addEventListener('DOMContentLoaded',()=>profile(doc),{once:true});
  if(standalone){
   main.classList.add('main');doc.body.dataset.instructorTab=standalone;
   const overlay=doc.querySelector('.im-menu-overlay'),toggle=doc.querySelector('.im-menu-toggle');
   const close=()=>{overlay.hidden=true;toggle.setAttribute('aria-expanded','false');doc.body.classList.remove('im-menu-open');};
   doc.querySelectorAll('[data-im-tab]').forEach(btn=>{btn.classList.toggle('active',btn.dataset.imTab===standalone);btn.addEventListener('click',()=>{root.location.href='espace-moniteur.html#'+btn.dataset.imTab;});});
   toggle.addEventListener('click',()=>{overlay.hidden=false;toggle.setAttribute('aria-expanded','true');doc.body.classList.add('im-menu-open');doc.querySelector('[data-im-close]').focus();});
   doc.querySelector('[data-im-close]').addEventListener('click',close);overlay.addEventListener('click',event=>{if(event.target===overlay)close();});
   overlay.addEventListener('keydown',event=>{if(event.key==='Escape'){close();toggle.focus();}});
   doc.querySelectorAll('[data-im-logout]').forEach(btn=>btn.addEventListener('click',()=>root.authSession?.logout?.()));
   doc.documentElement.removeAttribute('data-app-render');return;
  }
  const tabs=doc.querySelector('.topbar-tabs');
  for(const [key,label] of [...primary,...secondary].filter(([key])=>!doc.getElementById('tab-'+key))){const btn=doc.createElement('button');btn.type='button';btn.dataset.tab=key;btn.textContent=label;tabs.appendChild(btn);const panel=doc.createElement('div');panel.className='tab-content';panel.id='tab-'+key;main.appendChild(panel);}
  doc.getElementById('tab-bilans').innerHTML='<section class="section-card im-report-panel" id="pendingLessonReports" aria-live="polite"><div class="section-body"><p role="status">Vérification des bilans à compléter…</p></div></section>';
  doc.getElementById('tab-profil').innerHTML='<section class="section-card"><div class="section-body"><div class="im-profile-summary" data-im-profile></div></div></section>';profile(doc);
  const bonus=doc.getElementById('bonusProgressCard');if(bonus)doc.getElementById('tab-primes').appendChild(bonus);
  doc.getElementById('tab-primes').insertAdjacentHTML('afterbegin','<p class="il-intro">Retrouve ta progression et tes primes dès qu’elles sont calculées.</p>');
  const heading=doc.createElement('div');heading.className='im-heading';heading.innerHTML='<h1>Planning</h1>';main.prepend(heading);
  const overlay=doc.querySelector('.im-menu-overlay'),toggle=doc.querySelector('.im-menu-toggle');let leaveController;
  function close(){overlay.hidden=true;toggle.setAttribute('aria-expanded','false');doc.body.classList.remove('im-menu-open');}
  function sync(key){
   doc.body.dataset.instructorTab=key;doc.querySelectorAll('[data-im-tab]').forEach(btn=>{btn.classList.toggle('active',btn.dataset.imTab===key);if(btn.dataset.imTab===key)btn.setAttribute('aria-current','page');else btn.removeAttribute('aria-current');});
   heading.querySelector('h1').textContent=[...primary,...secondary].find(item=>item[0]===key)?.[1] || 'Planning';
   root.history?.replaceState(null,'','#'+key);close();
   if(key==='conges'&&!leaveController)leaveController=root.InstructorLeaveUI?.mount(doc.getElementById('tab-conges'));
   if(key==='conges'&&leaveController)leaveController.refresh();if(key==='profil')profile(doc);
   if(key==='bilans')root.BreteuilLessonReports?.refreshPending?.();
  }
  function navigate(key){doc.querySelector(`.topbar-tabs button[data-tab="${key}"]`)?.click();root.scrollTo?.({top:0,behavior:'instant'});}
  doc.querySelectorAll('.topbar-tabs button').forEach(btn=>btn.addEventListener('click',()=>sync(btn.dataset.tab)));
  doc.querySelectorAll('[data-im-tab]').forEach(btn=>btn.addEventListener('click',()=>navigate(btn.dataset.imTab)));
  toggle.addEventListener('click',()=>{overlay.hidden=false;toggle.setAttribute('aria-expanded','true');doc.body.classList.add('im-menu-open');doc.querySelector('[data-im-close]').focus();});
  doc.querySelector('[data-im-close]').addEventListener('click',close);overlay.addEventListener('click',event=>{if(event.target===overlay)close();});
  overlay.addEventListener('keydown',event=>{if(event.key==='Escape'){close();toggle.focus();}if(event.key==='Tab'){const controls=[...overlay.querySelectorAll('button,a')],first=controls[0],last=controls.at(-1);if(event.shiftKey&&doc.activeElement===first){event.preventDefault();last.focus();}else if(!event.shiftKey&&doc.activeElement===last){event.preventDefault();first.focus();}}});
  doc.querySelectorAll('[data-im-logout]').forEach(btn=>btn.addEventListener('click',()=>doc.getElementById('logoutBtn')?.click()));
  const initial=root.location?.hash.slice(1),route=[...primary,...secondary].some(item=>item[0]===initial)?initial:'planning';sync(route);
  const activate=()=>{
   navigate(doc.body.dataset.instructorTab || route);
   doc.documentElement.removeAttribute('data-app-render');
  };
  if(doc.readyState==='loading')doc.addEventListener('DOMContentLoaded',activate,{once:true});else root.setTimeout(activate,0);
 }
 return {init,icon};
});
