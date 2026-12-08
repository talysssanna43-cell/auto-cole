(async function(){
 'use strict';
 const admin=document.body.dataset.partnerView==='admin',demo=['localhost','127.0.0.1','[::1]'].includes(location.hostname)&&new URLSearchParams(location.search).get('apercu')==='1';
 const $=id=>document.getElementById(id),esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 let data=null,sequence=0,selectedOrg='';
 const money=cents=>new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR'}).format(cents/100);
 const date=value=>value?new Intl.DateTimeFormat('fr-FR',{dateStyle:'medium',timeZone:'Europe/Paris'}).format(new Date(value)):'Non renseignée';
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 function setRange(){const mode=$('partnerPeriod').value;$('partnerTo').value=today;$('partnerFrom').value=mode==='all'?'2020-01-01':mode==='year'?today.slice(0,4)+'-01-01':today.slice(0,7)+'-01';for(const id of ['partnerFrom','partnerTo'])$(id).disabled=mode!=='custom';}
 function message(text,error=false){$('partnerFeedback').textContent=text;$('partnerFeedback').className=error?'pp-error':'';}
 const errorText={PARTNER_PORTAL_MIGRATION_REQUIRED:'L’espace partenaire est préparé. Son installation en base reste à valider.',PARTNER_ALREADY_LINKED:'Cet élève est déjà rattaché à un organisme, ou ce compte existe déjà.',EMAIL_ALREADY_USED:'Cette adresse possède déjà un compte sur le site.',INVALID_PASSWORD:'Le mot de passe doit comprendre entre 12 et 128 caractères.',STUDENT_NOT_FOUND:'Aucun compte élève actif ne correspond à cette adresse.',AUTH_REQUIRED:'Votre session a expiré. Reconnectez-vous.',INVALID_PERIOD:'Choisissez une période valide de dix ans maximum.',INVALID_QUOTE_ADDITIONAL_LESSONS:'Vérifiez le nombre de cours supplémentaires.',
  QUOTE_DRIVING_CALENDAR_UNAVAILABLE:'Le planning est momentanément indisponible. Réessayez dans un instant.'};
 async function request(body,query=''){
  if(demo)return demoRequest(body);
  const token=window.authSession?.getToken?.();if(!token)throw Error('AUTH_REQUIRED');
  const reply=await fetch('/.netlify/functions/'+(admin?'admin-partners':'partner-portal')+query,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const result=await reply.json();if(!reply.ok||!result.ok)throw requestError(result);return result;
 }
 function requestError(result){
  return Object.assign(Error(result.error||'PARTNER_PORTAL_UNAVAILABLE'),{
   amountCents:result.amount_cents,baseAmountCents:result.base_amount_cents,examFees:result.exam_fees,
   additionalLessonUnitCents:result.additional_lesson_unit_cents,quoteSaved:result.quote_saved===true,
   nextAvailableDate:result.next_available_date,drivingPlan:result.plan
  });
 }
 function metricCards(metrics){$('partnerMetrics').innerHTML=[['Candidats orientés',metrics.referred],['Élèves rattachés',metrics.enrolled],['Devis créés',metrics.quotes]].map(([title,n])=>`<article class="pp-metric"><span>${title}</span><strong>${n}</strong><span>Sur la période choisie</span></article>`).join('');}
 function chart(series){const max=Math.max(1,...series.map(row=>row.referred));$('partnerChart').innerHTML=series.length?`<div class="pp-bars" role="img" aria-label="Candidats orientés par mois. Les valeurs sont indiquées à côté de chaque barre.">${series.map(row=>`<div class="pp-bar-row"><span>${esc(row.period)}</span><div class="pp-bar-track"><div class="pp-bar" style="width:${row.referred/max*100}%"></div></div><strong>${row.referred}</strong></div>`).join('')}</div><p class="pp-chart-note">Nombre de candidats distincts orientés chaque mois.</p>`:'<p class="pp-empty">Aucune donnée sur cette période.</p>';}
 function learningProgress(progress,name){
  if(!progress)return '<div class="pp-learning-state"><span class="pp-status pending">En attente d’inscription</span><small>Le suivi s’affichera après rattachement de l’élève.</small></div>';
  const goal=Number(progress.goal),completed=Number(progress.completed),reserved=Number(progress.reserved),codeOnly=/^code(?:\b|$)/i.test(progress.pack||'');
  const code=`<span class="pp-code-state${progress.code_obtained?' complete':''}">${progress.code_obtained?'✓ Code obtenu':'Code en préparation'}</span>`;
  if(codeOnly&&!(goal>0))return `<div class="pp-learning-state"><strong>Code de la route</strong>${code}<small>${Number(progress.code_series)||0} séries terminées</small></div>`;
  if(progress.format_known===false||!Number.isFinite(goal)||goal<=0||!Number.isFinite(completed))return `<div class="pp-learning-state"><strong>Volume de conduite à confirmer</strong>${code}</div>`;
  const done=Math.max(0,completed),percent=Math.round(Math.min(1,done/goal)*100),unit=progress.unit==='heures'?'h':'cours',number=value=>new Intl.NumberFormat('fr-FR',{maximumFractionDigits:2}).format(value);
  return `<div class="pp-candidate-progress"><div class="pp-progress-caption"><span>Conduite</span><strong class="pp-progress-percent">${percent}<span> %</span></strong></div><progress class="pp-progress" value="${Math.min(done,goal)}" max="${goal}" aria-label="Conduite de ${esc(name)}" aria-valuetext="${number(done)} ${unit} effectués sur ${number(goal)}, ${percent} %"></progress><p class="pp-progress-count"><strong>${number(done)} / ${number(goal)} ${unit}</strong> effectués${Number.isFinite(reserved)&&reserved>0?`<small>${number(reserved)} ${unit} réservés</small>`:''}</p>${code}</div>`;
 }
 function candidateTable(candidates){return candidates.length?`<div class="pp-scroll"><table class="pp-candidates"><thead><tr><th>Candidat</th><th>Progression</th><th>Examen du permis</th><th></th></tr></thead><tbody>${candidates.map(row=>`<tr><td><strong class="pp-candidate-name">${esc(row.prenom)} ${esc(row.nom)}</strong><small>${esc(row.email)}</small><small>Orienté le ${date(row.referred_at)}</small>${row.link_unavailable?'<span class="pp-status pending">Accès à vérifier</span>':''}</td><td class="pp-candidate-learning">${learningProgress(row.progress,row.prenom+' '+row.nom)}</td><td class="pp-candidate-exam">${row.progress?(row.progress.exam_date?`<span class="pp-status">${date(row.progress.exam_date)}</span>`:'<span class="pp-not-scheduled">Non programmé</span>'):'—'}</td><td><div class="pp-candidate-actions"><button type="button" class="pp-secondary" data-candidate="${esc(row.id)}">Voir le détail</button><button type="button" class="pp-invoices-button pp-secondary" data-invoices="${esc(row.id)}">Factures</button></div></td></tr>`).join('')}</tbody></table></div>`:'<p class="pp-empty">Aucun candidat pour cet organisme.</p>';}
 async function invoiceRequest(candidateId,invoiceId){
  const query=new URLSearchParams({candidate_id:candidateId,...(admin?{organization_id:selectedOrg}:{}),...(invoiceId?{invoice_id:invoiceId}:{})});
  if(demo){
   if(invoiceId){const reply=await fetch('/__preview/partenaires/facture?'+query);const result=await reply.json();if(!reply.ok||!result.ok)throw Error('INVOICES_UNAVAILABLE');return result;}
   return {ok:true,invoices:[1,2].map(number=>({id:'44444444-4444-4444-8444-44444444444'+number,invoice_number:'DEMO-202611-'+number,payment_date:today,description:'Permis Premium · boîte automatique · 13 cours',amount_cents:29950,method:'Carte bancaire',installment_count:2,installment_number:number,received_installments:2}))};
  }
  const reply=await fetch('/.netlify/functions/partner-invoices?'+query,{headers:{Authorization:'Bearer '+window.authSession.getToken()},cache:'no-store'});
  const result=await reply.json();if(!reply.ok||!result.ok)throw Error(result.error||'INVOICES_UNAVAILABLE');return result;
 }
 function invoiceCards(invoices,candidateId){
  return invoices.length?`<div class="pp-invoice-list">${invoices.map(invoice=>`<article class="pp-invoice"><div class="pp-invoice-heading"><div><strong>${esc(invoice.invoice_number)}</strong><small>${date(invoice.issued_at||invoice.payment_date)}</small>${invoice.billing_recipient?'<small>Facturé à '+esc(invoice.billing_recipient)+'</small>':''}</div><strong class="pp-invoice-amount">${money(invoice.amount_cents)}<small>TTC facturés</small></strong></div><p>${esc(invoice.description)}</p><div class="pp-invoice-payment">${invoicePayment(invoice)}</div><button type="button" class="pp-secondary" data-invoice-pdf="${esc(invoice.id)}" data-invoice-candidate="${esc(candidateId)}">Télécharger la facture PDF</button></article>`).join('')}</div>`:'<p class="pp-empty">Aucune facture disponible pour ce candidat.</p>';
 }
 function invoicePayment(invoice){
  if(invoice.invoice_kind==='organization_invoice')return `<strong>Échéance le ${date(invoice.due_date)}</strong><small>À payer à l’émission · ${money(invoice.remaining_due_cents)}</small>`;
  return `<strong>${invoice.installment_count===1?'En une fois':invoice.installment_count?`En ${invoice.installment_count} fois`:'Échéancier non renseigné'} · ${esc(invoice.method)}</strong>${invoice.installment_number&&invoice.installment_count>1?`<span>Cette facture : versement ${invoice.installment_number}/${invoice.installment_count}</span>`:''}${invoice.received_installments!=null&&invoice.installment_count>1?`<span class="pp-status${invoice.received_installments<invoice.installment_count?' pending':''}">${invoice.received_installments} versement${invoice.received_installments>1?'s':''} reçu${invoice.received_installments>1?'s':''} sur ${invoice.installment_count}</span>`:''}${invoice.payment_note?`<small>${esc(invoice.payment_note)}</small>`:''}`;
 }
 function render(){
  let metrics=data.metrics;
  if(admin){
   const select=$('partnerOrganization');select.innerHTML='<option value="">Tous les organismes</option>'+data.organizations.map(org=>`<option value="${org.id}">${esc(org.name)}${org.is_active?'':' · désactivé'}</option>`).join('');select.value=selectedOrg;
   const organizations=selectedOrg?data.organizations.filter(org=>org.id===selectedOrg):data.organizations;
   metrics=organizations.reduce((sum,org)=>({referred:sum.referred+org.metrics.referred,enrolled:sum.enrolled+org.metrics.enrolled,quotes:sum.quotes+org.metrics.quotes,series:[...sum.series,...org.metrics.series]}),{referred:0,enrolled:0,quotes:0,series:[]});
   const bins=new Map();for(const row of metrics.series){const previous=bins.get(row.period)||{period:row.period,referred:0};previous.referred+=row.referred;bins.set(row.period,previous);}metrics.series=[...bins.values()].sort((a,b)=>a.period.localeCompare(b.period));
   $('partnerLink').hidden=!selectedOrg;$('partnerOrgTeam').hidden=!selectedOrg;$('partnerListTitle').textContent=selectedOrg?'Candidats de '+(organizations[0]?.name||'l’organisme'):'Les organismes';
   $('partnerList').innerHTML=selectedOrg?candidateTable(data.candidates):organizations.length?`<div class="pp-scroll"><table><thead><tr><th>Organisme / contact</th><th>Orientations</th><th>Élèves</th><th>Statut</th><th></th></tr></thead><tbody>${organizations.map(org=>`<tr><td><strong>${esc(org.name)}</strong><small>${esc(org.prenom)} ${esc(org.nom)} · ${esc(org.email)}</small></td><td>${org.metrics.referred}</td><td>${org.metrics.enrolled}</td><td><span class="pp-status${org.is_active?'':' pending'}">${org.is_active?'Actif':'Désactivé'}</span></td><td><div class="pp-org-actions"><button class="pp-secondary" type="button" data-org="${org.id}">Ouvrir</button><button class="pp-secondary" type="button" data-account="${org.id}">Voir les accès</button></div></td></tr>`).join('')}</tbody></table></div>`:'<p class="pp-empty">Créez le premier compte partenaire pour démarrer le suivi.</p>';
  }else{
   $('partnerName').textContent=data.organization.name;$('partnerList').innerHTML=candidateTable(data.candidates);
   renderPartnerQuotes();
  }
  metricCards(metrics);chart(metrics.series);message('');
 }
 function renderPartnerQuotes(){
  const reviews=new Map((data.quote_requests||[]).map(review=>[review.source_quote_id,review]));
  const items=data.quotes.map(quote=>{
   const review=reviews.get(quote.id);
   const firm=review?.approved_quote;
   const approved=review?.status==='approved';
   const pending=review?.status==='requested';
   const declined=review?.status==='declined';
   const expired=approved&&firm?.validUntil&&firm.validUntil.slice(0,10)<today;
   const status=expired?'Devis expiré':approved?'Devis validé':pending?'En attente de l’agence':declined?'Demande non validée':'Estimation';
   return `<article class="pp-invoice">
    <div class="pp-invoice-heading">
     <div><strong>${esc(firm?.reference||quote.reference)}</strong><small>${date(quote.created_at)}</small></div>
     <span class="pp-status${approved&&!expired?'':' pending'}">${status}</span>
    </div>
    ${approved&&firm?.validUntil?`<p>Valable jusqu’au ${date(firm.validUntil)}</p>`:''}
    ${declined&&review.review_note?`<p>${esc(review.review_note)}</p>`:''}
    <div class="pp-quote-actions">
     ${approved?`<button type="button" data-firm-quote="${esc(review.id)}">Télécharger le devis validé</button>`:''}
     <button type="button" class="pp-secondary" data-download="${esc(quote.id)}">Télécharger l’estimation</button>
     ${!review&&data.firm_quotes_available!==false?`<button type="button" data-request-quote="${esc(quote.id)}">Demander un devis définitif</button>`:''}
    </div>
   </article>`;
  });
  $('partnerQuotes').innerHTML=items.length?`<div class="pp-invoice-list">${items.join('')}</div>`:'<p class="pp-empty">Vos estimations et devis seront disponibles ici.</p>';
 }
 async function load(){const run=++sequence;message('Chargement…');try{const params=new URLSearchParams({from:$('partnerFrom').value,to:$('partnerTo').value,...(selectedOrg?{organization_id:selectedOrg}:{})});const result=await request(null,'?'+params);if(run!==sequence)return;data=result;render();}catch(error){if(run===sequence)message(errorText[error.message]||'Le chargement a échoué. Réessayez dans un instant.',true);}}
 function dialog(title,html){delete $('partnerDialog').dataset.invoiceCandidate;$('partnerDialogTitle').textContent=title;$('partnerDialogBody').innerHTML=html;$('partnerDialogFeedback').textContent='';$('partnerDialog').showModal();}
 function organizationMembers(members, organizationActive){
  return `<ul class="pp-org-members">${members.map(member=>{
   const active=organizationActive&&member.status==='active';
   const expired=member.invitation_expires_at&&Date.parse(member.invitation_expires_at)<=Date.now();
   const status=active?'Actif':!organizationActive?'Organisme désactivé':member.status==='pending'?(expired?'Invitation expirée':'Invitation en attente'):'Accès retiré';
   return `<li><div><strong>${esc(member.prenom)} ${esc(member.nom)}</strong><small>${member.kind==='manager'?'Responsable':'Collaborateur'}</small><small>${esc(member.email)}${member.telephone?' · '+esc(member.telephone):''}</small></div><span class="pp-status${active?'':' pending'}">${status}</span></li>`;
  }).join('')}</ul>`;
 }
 async function openOrganizationAccess(id){
  const org=data.organizations.find(item=>item.id===id);
  if(!org)return;
  const manager={...org,kind:'manager',status:org.is_active?'active':'revoked'};
  dialog('Accès · '+org.name,`
   <p>${esc(org.address)}</p>
   <div id="partnerOrgMembers" aria-live="polite">${organizationMembers([manager],org.is_active)}<p>Chargement des collaborateurs…</p></div>
   <details class="pp-org-settings">
    <summary>Paramètres de l’organisme</summary>
    <form id="partnerResetForm" class="pp-form">
     ${field('password','Nouveau mot de passe du responsable',{type:'password',extra:'minlength="12" maxlength="128" autocomplete="new-password"'})}
     <button type="submit">Changer le mot de passe</button>
    </form>
    <button type="button" id="partnerToggle" class="pp-secondary">${org.is_active?'Désactiver les accès de l’organisme':'Réactiver les accès de l’organisme'}</button>
   </details>`);
  $('partnerResetForm').addEventListener('submit',event=>formSubmit(event,value=>({action:'reset_password',organization_id:id,...value}),async()=>{
   $('partnerDialog').close();message('Mot de passe modifié.');
  }));
  $('partnerToggle').addEventListener('click',async event=>{
   const button=event.currentTarget;
   button.disabled=true;
   try{
    await request({action:'set_active',organization_id:id,is_active:!org.is_active});
    $('partnerDialog').close();await load();
   }catch(error){
    $('partnerDialogFeedback').textContent=errorText[error.message]||'Modification impossible.';
    button.disabled=false;
   }
  });
  const list=$('partnerOrgMembers');
  if(demo){
   const members=[manager];
   if(org.id===demoData.organizations[0].id){
    try{
     const saved=JSON.parse(window.localStorage.getItem('breteuil-partner-members-preview-v1'));
     if(Array.isArray(saved))members.push(...saved.filter(member=>member.kind==='member'));
     else members.push({prenom:'Sami',nom:'Belaïd',email:'sami.belaid@example.test',status:'active'});
    }catch{ /* The organization preview works without storage. */ }
   }
   list.innerHTML=organizationMembers(members,org.is_active);
   return;
  }
  try{
   const params=new URLSearchParams({organization_id:id});
   const reply=await fetch('/.netlify/functions/partner-members?'+params,{headers:{Authorization:'Bearer '+window.authSession.getToken()},cache:'no-store'});
   const result=await reply.json();
   if(!reply.ok||!result.ok||!Array.isArray(result.members))throw Error('PARTNER_MEMBERS_UNAVAILABLE');
   list.innerHTML=organizationMembers(result.members,org.is_active);
  }catch{
   list.innerHTML=organizationMembers([manager],org.is_active)+'<p class="pp-error">La liste des collaborateurs est indisponible.</p>';
  }
 }
 function showCandidateDetails(candidate){
  const name=candidate.prenom+' '+candidate.nom;
  const progress=candidate.progress;
  const followUp=progress?`
   <div class="pp-full"><span>Forfait choisi</span><strong>${esc(progress.pack_label||progress.pack||'Non renseigné')}</strong></div>
   <div class="pp-full">${learningProgress(progress,name)}</div>
   <div><span>Code de la route</span><strong>${progress.code_obtained?'Obtenu':'En préparation'} · ${progress.code_series} séries terminées</strong></div>
   <div><span>Examen du permis</span><strong>${date(progress.exam_date)}${progress.exam_result?' · '+esc(progress.exam_result):''}</strong></div>
   ${progress.pack_completed===true?`<div class="pp-full"><span>Cours supplémentaires recommandés</span><strong>${progress.supplemental_courses==null?'À confirmer avec l’auto-école':Number(progress.supplemental_courses)+' minimum selon les bilans'}${progress.supplemental_assessment_incomplete?' · bilan à compléter':''}</strong></div>`:''}
  `:'<p class="pp-full">Le suivi sera disponible après rattachement du compte élève par l’auto-école.</p>';
  dialog(name,`<div class="pp-detail">
   <div><span>E-mail</span><strong>${esc(candidate.email)}</strong></div>
   <div><span>Téléphone</span><strong>${esc(candidate.telephone)}</strong></div>
   ${followUp}
  </div>`);
 }
 function field(name,title,{type='text',required=true,value='',extra=''}={}){return `<label>${title}<input name="${name}" type="${type}" ${required?'required':''} value="${esc(value)}" ${extra}></label>`;}
 async function formSubmit(event,makeBody,onSuccess,onError){
  event.preventDefault();const form=event.target,button=form.querySelector('[type="submit"]');
  if(button.disabled)return;
  button.disabled=true;$('partnerDialogFeedback').textContent='Enregistrement…';
  let submitted;
  try{submitted=makeBody(Object.fromEntries(new FormData(form)));const value=await request(submitted);await onSuccess(value);}
  catch(error){
   if(onError?.(error,submitted))return;
   $('partnerDialogFeedback').textContent=error.quoteSaved
    ? 'L’estimation est enregistrée. Réessayez pour transmettre la demande à l’agence.'
    : errorText[error.message]||'Enregistrement impossible. Vérifiez les informations puis réessayez.';
  }finally{if(button.isConnected)button.disabled=false;}
 }
 function download(result){const bytes=Uint8Array.from(atob(result.pdf),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:'application/pdf'})),a=document.createElement('a');a.href=url;a.download=result.reference+'.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}
 function validQuoteDay(value){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(value||''))return false;
  const day=new Date(value+'T12:00:00Z');
  return Number.isFinite(day.getTime())&&day.toISOString().slice(0,10)===value;
 }
 async function requestQuoteCalendar(query){
  const token=window.authSession?.getToken?.();
  if(!demo&&!token)throw Error('AUTH_REQUIRED');
  const path=demo?'/__preview/partenaires/planning':'/.netlify/functions/partner-driving-calendar';
  const response=await fetch(path+'?'+new URLSearchParams(query),{method:'GET',cache:'no-store',headers:demo?{}:{Authorization:'Bearer '+token}});
  const result=await response.json();
  if(!response.ok||!result.ok)throw requestError(result);
  return result;
 }
 function quoteDrivingSchedule(form,starts,ends,onStartUnavailable){
  const panel=form.querySelector('[data-quote-driving-plan]'),description=form.querySelector('[data-quote-driving-plan-status]');
  const distribution=form.querySelector('[data-quote-driving-distribution]');
  const groups=form.querySelector('[data-quote-driving-weeks]');
  let context={key:'',kind:'',start:''},result=null,sequence=0,loading=false,manualEnd=false;
  const mode=id=>/^tarif-(?:accelere-(?:auto-)?|(?:aac|supervisee)-(?:auto-)?accelere-)\d+$/.test(id)?'accelerated'
   : /^tarif-premium-(?:auto-)?\d+$/.test(id)?'premium':'';
  const minimum=()=>result?.min_end_date||'';
  const recommendation=()=>context.kind==='accelerated'?result?.recommended_end_date||'':minimum();
  const limit=()=>context.kind==='accelerated'?result?.month_end_date||'':'';

  function capacityError(){
   if(!context.kind||!context.start)return '';
   if(loading)return 'Calcul des disponibilités en cours.';
   if(context.kind==='accelerated'&&result?.within_month===false){
    return 'Le volume choisi ne peut pas être planifié dans les 30 jours à partir de cette date. Essayez un autre départ ou ajustez le nombre de cours.';
   }
   if(!minimum()||!Number.isSafeInteger(result.min_days)||result.min_days<1
      ||(context.kind==='accelerated'&&(result.within_month!==true||!limit()||!recommendation()
        ||recommendation()<minimum()||recommendation()>limit()))){
    return 'Les disponibilités ne permettent pas de confirmer une date de fin. Réessayez ou choisissez un autre départ.';
   }
   return '';
  }
  function endError(){
   if(!context.kind||!context.start||!minimum()||!validQuoteDay(ends.value))return '';
   if(ends.value<minimum())return `La date de fin ne peut pas être antérieure au ${date(minimum())}.`;
   if(limit()&&ends.value>limit())return `La date de fin doit rester dans les 30 jours, au plus tard le ${date(limit())}.`;
   return '';
  }
  function renderDistribution(){
   const days=result?.suggested_days||[];
   distribution.hidden=context.kind!=='accelerated'||Boolean(capacityError())||!days.length;
   if(distribution.hidden){groups.textContent='';return;}
   const weeks=new Map();
   for(const day of days){
    const monday=new Date(day.date+'T12:00:00Z');
    monday.setUTCDate(monday.getUTCDate()-(monday.getUTCDay()+6)%7);
    const key=monday.toISOString().slice(0,10);
    if(!weeks.has(key))weeks.set(key,[]);
    weeks.get(key).push(day);
   }
   const note=ends.value&&ends.value!==recommendation()?'<p class="pp-quote-course-note">Cette répartition correspond à la date de fin proposée.</p>':'';
   groups.innerHTML=note+[...weeks].map(([monday,items])=>`<div class="pp-driving-week"><strong>Semaine du ${esc(date(monday))}</strong>
     <ul>${items.map(day=>`<li><span>${esc(date(day.date))}</span><strong>${day.courses} cours</strong></li>`).join('')}</ul></div>`).join('');
  }
  function render(){
   panel.hidden=!context.kind||!context.start;
   ends.min=minimum()||(validQuoteDay(starts.value)?starts.value:today);
   ends.max=limit();
   const capacity=capacityError(),end=endError(),suggested=recommendation();
   const days=result?.min_days;
   const duration=minimum()&&Number.isSafeInteger(days)&&days>0
    ? `Au plus tôt le ${esc(date(minimum()))}, soit ${days} jour${days===1?'':'s'} depuis le début de la conduite.`:'';
   description.innerHTML=`${duration?`<p><strong>${duration}</strong></p>`:''}
    ${capacity?`<p${loading?'':' class="pp-driving-plan-error"'}>${esc(capacity)}</p>`:''}
    ${!loading&&capacity&&result?.within_month!==false?'<button type="button" class="pp-secondary" data-quote-driving-plan-retry>Réessayer</button>':''}
    ${!capacity&&context.kind==='accelerated'&&suggested?`<p>Fin proposée le ${esc(date(suggested))}. Fin au plus tard le ${esc(date(limit()))}.</p>`:''}
    ${!capacity&&end?`<p class="pp-driving-plan-error">${esc(end)}</p>`:''}
    ${!capacity&&(end||!ends.value)&&suggested?`<button type="button" class="pp-secondary" data-quote-driving-plan-end>Choisir le ${esc(date(suggested))}</button>`:''}`;
   renderDistribution();
  }
  function apply(plan){
   loading=false;
   result=plan&&{
    min_end_date:validQuoteDay(plan.min_end_date)&&plan.min_end_date>=context.start?plan.min_end_date:'',
    min_days:plan.min_days,
    within_month:plan.within_month,
    recommended_end_date:validQuoteDay(plan.recommended_end_date)&&plan.recommended_end_date>=context.start?plan.recommended_end_date:'',
    month_end_date:validQuoteDay(plan.month_end_date)&&plan.month_end_date>=context.start?plan.month_end_date:'',
    suggested_days:Array.isArray(plan.suggested_days)?plan.suggested_days.filter(day=>
     validQuoteDay(day?.date)&&day.date>=context.start&&day.date<=plan.recommended_end_date
     &&Number.isSafeInteger(day.courses)&&day.courses>0).sort((first,second)=>first.date.localeCompare(second.date)):[]
   };
   if(!manualEnd&&!capacityError()&&recommendation())ends.value=recommendation();
   render();
  }
  async function load(keepCurrentBounds=false){
   const run=++sequence;
   if(!keepCurrentBounds)result=null;
   loading=true;
   if(!manualEnd)ends.value='';
   render();
   try{
    const response=await requestQuoteCalendar({pack_id:context.packId,start:context.start,total_courses:context.courses});
    if(run===sequence&&form.isConnected)apply(response.plan);
   }catch(error){
    if(run!==sequence||!form.isConnected)return;
    if(error.message==='QUOTE_DRIVING_START_UNAVAILABLE')onStartUnavailable(error.nextAvailableDate);
    else apply(keepCurrentBounds?result:null);
   }
  }
  ends.addEventListener('change',()=>{manualEnd=true;render();});
  description.addEventListener('click',event=>{
   if(event.target.closest('[data-quote-driving-plan-retry]'))load();
   else if(event.target.closest('[data-quote-driving-plan-end]')){
    manualEnd=false;
    ends.value=recommendation();
    render();
    ends.focus();
   }
  });
  return {
   sync(packId,courses,start){
    const kind=mode(packId),key=[packId,courses,start].join('|');
    if(key===context.key)return;
    if(context.kind&&!manualEnd)ends.value='';
    context={key,kind,packId,courses,start};
    if(kind&&start)load();
    else{sequence++;apply(null);}
   },
   refresh(plan){
    sequence++;
    apply(plan);
    if(context.kind==='accelerated'&&result?.within_month===true&&minimum()&&!recommendation())load(true);
   },
   error:()=>capacityError()||endError()
  };
 }
 function quoteDrivingCalendar(form){
  const starts=form.querySelector('[name="driving_starts_on"]'),ends=form.querySelector('[name="driving_ends_on"]');
  const board=form.querySelector('[data-quote-calendar-board]'),slots=form.querySelector('[data-quote-calendar-slots]');
  const status=form.querySelector('[data-quote-calendar-status]'),heading=form.querySelector('[data-quote-calendar-heading]');
  const previous=form.querySelector('[data-quote-calendar-month="-1"]'),next=form.querySelector('[data-quote-calendar-month="1"]');
  const firstMonth=today.slice(0,7),horizon=new Date(today+'T12:00:00Z');
  horizon.setUTCDate(horizon.getUTCDate()+90-(horizon.getUTCDay()+6)%7);
  const lastDay=horizon.toISOString().slice(0,10),lastMonth=lastDay.slice(0,7);
  const formatMonth=new Intl.DateTimeFormat('fr-FR',{month:'long',year:'numeric',timeZone:'UTC'});
  const formatDay=new Intl.DateTimeFormat('fr-FR',{weekday:'long',day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
  const months=new Map();
  let packId,totalCourses,month=firstMonth,loading=false,failed=false,sequence=0,suggestion='',rejectedStart='';
  const schedule=quoteDrivingSchedule(form,starts,ends,unavailable);
  starts.min=ends.min=today;
  starts.max=lastDay;
  const inRange=value=>validQuoteDay(value)&&value>=today&&value<=lastDay;
  const openings=value=>months.get(value.slice(0,7))?.get(value)||[];
  function syncSchedule(){
   const start=starts.value;
   schedule.sync(packId,totalCourses,inRange(start)&&openings(start).length?start:'');
  }
  function unavailable(nextAvailableDate){
   suggestion=nextAvailableDate;
   rejectedStart=starts.value;
   months.get(rejectedStart.slice(0,7))?.delete(rejectedStart);
   syncSchedule();
   render();
  }
  function render(){
   const first=new Date(month+'-01T12:00:00Z'),days=months.get(month);
   heading.textContent=formatMonth.format(first);
   previous.disabled=month<=firstMonth;
   next.disabled=month>=lastMonth;
   board.setAttribute('aria-busy',String(loading));
   const selected=starts.value;
   const selectedOpenings=openings(selected);
   const selectedMonth=months.get(selected.slice(0,7));
   const nextDay=selected===rejectedStart&&inRange(suggestion)&&suggestion>selected
    ? suggestion : [...(selectedMonth||days||[])].find(([day])=>day>selected)?.[0];
   const closedDay=selected&&!selectedOpenings.length
    && ((!loading&&selectedMonth)||selected<today||selected===rejectedStart);
   status.innerHTML=closedDay
    ? `<span>${selected<today?'Cette date est passée.':'Aucun créneau disponible à la date choisie.'} ${nextDay?'Choisissez le prochain jour disponible.':'Choisissez une date entourée en vert.'}</span>
     ${nextDay?`<button class="pp-secondary" type="button" data-quote-calendar-suggested="${esc(nextDay)}">${esc(date(nextDay))}</button>`:''}`
    : selected&&validQuoteDay(selected)&&selected>lastDay
     ? `Le planning affiche les départs jusqu’au ${esc(date(lastDay))}.` : '';
   if(loading)board.innerHTML='<p role="status">Chargement des disponibilités…</p>';
   else if(failed)board.innerHTML='<p role="alert">Les disponibilités n’ont pas pu être vérifiées. <button class="pp-secondary" type="button" data-quote-calendar-retry>Réessayer</button></p>';
   else if(days){
    const blankDays=(first.getUTCDay()+6)%7;
    const last=new Date(first);
    last.setUTCMonth(last.getUTCMonth()+1,0);
    const weekdays=['Lun.','Mar.','Mer.','Jeu.','Ven.','Sam.','Dim.'];
    const buttons=Array.from({length:last.getUTCDate()},(_,index)=>{
     const number=index+1,key=month+'-'+String(number).padStart(2,'0'),available=days.has(key);
     const label=formatDay.format(new Date(key+'T12:00:00Z'))+', '+(available?'créneaux disponibles':'aucun créneau disponible');
     return `<button type="button" data-quote-calendar-date="${key}" aria-label="${esc(label)}" aria-pressed="${selected===key}"${available?'':' disabled'}><span>${number}</span></button>`;
    }).join('');
    board.innerHTML=`<div class="pp-driving-month"><div class="pp-driving-weekdays" aria-hidden="true">${weekdays.map(day=>`<span>${day}</span>`).join('')}</div>
     <div class="pp-driving-days" role="group" aria-label="Jours du mois">${'<span aria-hidden="true"></span>'.repeat(blankDays)}${buttons}</div>
     <p class="pp-driving-legend">${days.size?'Jours avec créneaux libres':'Aucun créneau libre ce mois-ci'}</p></div>`;
   }else board.textContent='';
   slots.hidden=!selectedOpenings.length;
   const clock=value=>value.replace(':',' h ');
   slots.innerHTML=selectedOpenings.length?`<h4>Horaires disponibles le ${esc(date(selected))}</h4>
    <ul>${selectedOpenings.map(item=>`<li>${esc(clock(item.start))} – ${esc(clock(item.end))}</li>`).join('')}</ul>`:'';
  }
  async function loadMonth(value){
   month=value;
   const run=++sequence;
   loading=!months.has(month);
   failed=false;
   render();
   if(!loading||!packId)return;
   try{
    const result=await requestQuoteCalendar({pack_id:packId,month});
    if(run!==sequence||!form.isConnected)return;
    if(!Array.isArray(result.days))throw Error('CALENDAR_UNAVAILABLE');
    const clock=/^(?:[01]\d|2[0-3]):[0-5]\d$/;
    const rows=new Map();
    for(const entry of result.days){
     if(!inRange(entry?.date)||entry.date===rejectedStart||!entry.date.startsWith(month)||!Array.isArray(entry.slots))continue;
     const times=entry.slots.filter(item=>clock.test(item?.start)&&clock.test(item?.end));
     if(times.length)rows.set(entry.date,times);
    }
    months.set(month,new Map([...rows].sort(([first],[second])=>first.localeCompare(second))));
   }catch{if(run===sequence)failed=true;}
   if(run===sequence&&form.isConnected){loading=false;syncSchedule();render();}
  }
  function selectStart(value,focus=false){
   starts.value=value;
   syncSchedule();
   const target=inRange(value)?value.slice(0,7):firstMonth;
   loadMonth(target).then(()=>{
    syncSchedule();
    if(focus&&starts.value===value)board.querySelector(`[data-quote-calendar-date="${value}"]:not(:disabled)`)?.focus();
   });
  }
  for(const trigger of [previous,next])trigger.addEventListener('click',()=>{
   if(trigger.disabled)return;
   const target=new Date(month+'-01T12:00:00Z');
   target.setUTCMonth(target.getUTCMonth()+Number(trigger.dataset.quoteCalendarMonth));
   loadMonth(target.toISOString().slice(0,7));
  });
  board.addEventListener('click',event=>{
   const trigger=event.target.closest('button');
   if(!trigger||trigger.disabled)return;
   if(trigger.dataset.quoteCalendarDate)selectStart(trigger.dataset.quoteCalendarDate,true);
   else if(trigger.hasAttribute('data-quote-calendar-retry'))loadMonth(month);
  });
  status.addEventListener('click',event=>{
   const value=event.target.closest('[data-quote-calendar-suggested]')?.dataset.quoteCalendarSuggested;
   if(inRange(value)){
    if(!openings(value).length)months.delete(value.slice(0,7));
    selectStart(value,true);
   }
  });
  starts.addEventListener('change',()=>selectStart(starts.value));
  return {
   open(id,courses){
    if(packId!==id){packId=id;months.clear();suggestion=rejectedStart='';}
    totalCourses=courses;
    selectStart(starts.value);
   },
   unavailable,
   refreshSchedule:plan=>schedule.refresh(plan),
   observeOffer(id,courses){
    if(id===packId&&courses===totalCourses)return;
    schedule.sync(id,courses,'');
   },
   dates:()=>({starts_on:starts.value,ends_on:ends.value}),
   error(){
    if(!inRange(starts.value))return 'Choisissez une date de début possible sur le planning.';
    if(!openings(starts.value).length)return loading?'Vérification de la date de début en cours.':'Choisissez une date de début avec un créneau disponible.';
    return schedule.error()||(!validQuoteDay(ends.value)||ends.value<starts.value
     ? 'Choisissez une date de fin égale ou postérieure à la date de début.' : '');
   }
  };
 }
 $('partnerCreate')?.addEventListener('click',()=>{
  dialog('Créer un compte partenaire',`<form id="partnerCreateForm" class="pp-form">${field('name','Nom de l’organisme')}${field('email','E-mail du contact',{type:'email'})}${field('prenom','Prénom')}${field('nom','Nom')}${field('telephone','Téléphone',{type:'tel'})}${field('address','Adresse postale complète')}${field('password','Mot de passe initial',{type:'password',extra:'minlength="12" maxlength="128" autocomplete="new-password"'})}<p class="pp-full">Le compte est créé sans envoi d’e-mail. Transmettez ses accès à votre contact.</p><button class="pp-full" type="submit">Créer le compte</button></form>`);
  $('partnerCreateForm').addEventListener('submit',event=>formSubmit(event,value=>({action:'create',...value}),async()=>{$('partnerDialog').close();await load();message('Compte partenaire créé.');}));
 });
 $('partnerQuote')?.addEventListener('click',()=>{
  if(!data)return;
  const planner=window.partnerQuotePlan;
  if(!planner){
   dialog('Demander un devis','<p>Le formulaire est temporairement indisponible. Actualisez la page puis réessayez.</p>');
   return;
  }
  const offers=data.offers;
  const requestReview=data.firm_quotes_available!==false;
  const submissionId=requestReview?window.crypto.randomUUID():null;
  const organization=data.organization;
  const organizationFields=`<div class="pp-quote-organization">
   <label class="pp-full">Organisme<input value="${esc(organization.name)}" readonly></label>
   <label>Contact<input value="${esc([organization.prenom,organization.nom].filter(Boolean).join(' '))}" readonly></label>
   <label>Téléphone<input value="${esc(organization.telephone)}" readonly></label>
   <label class="pp-full">E-mail<input value="${esc(organization.email)}" readonly></label>
   <label class="pp-full">Adresse postale<textarea rows="2" readonly>${esc(organization.address)}</textarea></label>
  </div>`;
  const yesNo=[['yes','Oui'],['no','Non']];
  const choice=(name,question,options=yesNo)=>`<fieldset class="pp-quote-choice">
   <legend>${esc(question)}</legend><div class="pp-quote-choices">${options.map(([value,label])=>
    `<label><input type="radio" name="${name}" value="${value}"><span>${esc(label)}</span></label>`).join('')}</div>
  </fieldset>`;
  const submitLabel=requestReview?'Envoyer la demande et télécharger l’estimation':'Créer et télécharger l’estimation';
  dialog(requestReview?'Demander un devis pour votre candidat':'Estimation pour votre candidat',`<form id="partnerQuoteForm" class="pp-quote-wizard">
   <p class="pp-quote-progress" id="partnerQuoteProgress">Étape 1 sur 5</p>
   <section data-quote-step="1" aria-labelledby="partnerQuoteNeeds">
    <h3 id="partnerQuoteNeeds" tabindex="-1">Les besoins du candidat</h3>
    ${choice('exam_within_month','Souhaite-t-il une date de convocation à l’examen pratique du permis de conduire dans les 30 jours suivant la fin de sa formation ?')}
    ${choice('training_within_month','Souhaite-t-il suivre la formation en un mois ?')}
    <p class="pp-quote-course-note">Pour le parcours classique, une formation en un mois correspond au forfait Accéléré.</p>
   </section>
   <section data-quote-step="2" aria-labelledby="partnerQuoteCode" hidden>
    <h3 id="partnerQuoteCode" tabindex="-1">Code de la route</h3>
    ${choice('has_code','Le candidat a-t-il déjà obtenu le code de la route ?')}
   </section>
   <section data-quote-step="3" aria-labelledby="partnerQuoteDriving" hidden>
    <h3 id="partnerQuoteDriving" tabindex="-1">Boîte et nombre de cours</h3>
    ${choice('transmission','Sur quelle boîte souhaite-t-il apprendre ?', [['manual','Boîte manuelle'],['auto','Boîte automatique']])}
    <div class="pp-form">
     <label>Parcours de formation<select name="path">
      <option value="standard" selected>Formation classique</option>
      <option value="aac">Conduite accompagnée</option>
      <option value="supervisee">Conduite supervisée</option>
     </select></label>
     <label>Nombre total de cours<select name="courses" disabled></select></label>
    </div>
    <p class="pp-quote-course-note" id="partnerQuoteCourseInfo" role="status"></p>
   </section>
   <section data-quote-step="4" aria-labelledby="partnerQuoteCalendarTitle" hidden>
    <h3 id="partnerQuoteCalendarTitle" tabindex="-1">Calendrier de conduite</h3>
    <p class="pp-quote-course-note">Choisissez une date de début avec un créneau libre, puis vérifiez la date de fin. Le planning est consultatif.</p>
    <p class="pp-quote-course-note" data-quote-code-start hidden>Le candidat pourra commencer le code dès son inscription.</p>
    <fieldset id="partnerQuoteCalendarDates" class="pp-form pp-quote-candidate" disabled>
     ${field('driving_starts_on','Début de conduite souhaité',{type:'date'})}
     ${field('driving_ends_on','Fin de formation souhaitée',{type:'date'})}
    </fieldset>
    <div class="pp-driving-calendar">
     <div class="pp-driving-header">
      <button type="button" class="pp-secondary" data-quote-calendar-month="-1" aria-label="Mois précédent">‹</button>
      <strong data-quote-calendar-heading aria-live="polite"></strong>
      <button type="button" class="pp-secondary" data-quote-calendar-month="1" aria-label="Mois suivant">›</button>
     </div>
     <div data-quote-calendar-board></div>
     <div class="pp-driving-status" data-quote-calendar-status role="status"></div>
     <div class="pp-driving-slots" data-quote-calendar-slots hidden></div>
    </div>
    <div class="pp-driving-plan" data-quote-driving-plan hidden>
     <div data-quote-driving-plan-status role="status"></div>
     <details data-quote-driving-distribution hidden>
      <summary>Voir la répartition proposée</summary>
      <div class="pp-driving-weeks" data-quote-driving-weeks></div>
     </details>
    </div>
   </section>
   <section data-quote-step="5" aria-labelledby="partnerQuoteFinish" hidden>
    <h3 id="partnerQuoteFinish" tabindex="-1">Coordonnées et récapitulatif</h3>
    <div class="pp-quote-price" data-quote-price aria-live="polite" aria-atomic="true"></div>
    <fieldset class="pp-form pp-quote-candidate" id="partnerQuoteCandidate" disabled>
     ${field('prenom','Prénom du candidat')}${field('nom','Nom du candidat')}
     ${field('email','E-mail du candidat',{type:'email'})}${field('telephone','Téléphone du candidat',{type:'tel'})}
     ${field('age','Âge',{type:'number',extra:'min="14" max="99"'})}
     <label class="pp-full">Précisions<textarea name="message" maxlength="1000"></textarea></label>
    </fieldset>
    <details class="pp-quote-organization-details">
     <summary>Coordonnées de l’organisme</summary>
     ${organizationFields}
    </details>
    ${requestReview?'<p class="pp-quote-course-note">L’estimation est disponible immédiatement. Le devis définitif sera disponible ici après validation par l’agence.</p>':''}
   </section>
   <div class="pp-quote-navigation">
    <button class="pp-secondary" type="button" data-quote-back hidden>Précédent</button>
    <button type="button" data-quote-next>Continuer</button>
    <button type="submit" hidden>${submitLabel}</button>
   </div>
  </form>`);
  const form=$('partnerQuoteForm'),pathSelect=form.querySelector('[name="path"]'),courseSelect=form.querySelector('[name="courses"]');
  const stages=Array.from(form.querySelectorAll('[data-quote-step]'));
  const feedback=$('partnerDialogFeedback'),next=form.querySelector('[data-quote-next]'),back=form.querySelector('[data-quote-back]');
  const submit=form.querySelector('[type="submit"]'),summary=form.querySelector('[data-quote-price]');
  const calendar=quoteDrivingCalendar(form),lastStep=stages.length;
  const updatedPrices=new Map();
  let step=1;
  const answer=name=>Array.from(form.querySelectorAll(`[name="${name}"]`)).find(input=>input.checked)?.value;
  const selection=()=>({
   examWithinMonth:answer('exam_within_month')==='yes',trainingWithinMonth:answer('training_within_month')==='yes',
   transmission:answer('transmission'),path:pathSelect.value,courses:Number(courseSelect.value)
  });
  const selectedPlan=()=>planner.resolve(offers,selection());
  const codeOption=()=>answer('has_code')==='yes'?'without_code':'with_code';
  function selectedPrice({pack,additionalLessons},code,updated=updatedPrices.get(pack.id)){
   const base=updated?.baseAmountCents??Math.round(pack.price*100);
   const fees=updated?.examFees??pack.exam_fees;
   const withCode=code==='with_code',unit=updated?.unitCents??pack.additional_lesson_unit_cents;
   const codeFees=withCode?fees?.preparation_cents+fees?.theory_cents:0;
   const accompaniment=fees?.accompaniment_cents,additional=additionalLessons?additionalLessons*unit:0;
   if(![base,codeFees,accompaniment,additional].every(Number.isSafeInteger))return null;
   return {withCode,formation:base+codeFees,accompaniment,unit,additional,total:base+codeFees+accompaniment+additional};
  }
  function courseNote(){
   const {path,examWithinMonth,trainingWithinMonth}=selection();
   if(path==='standard')return examWithinMonth||trainingWithinMonth
    ? 'Les délais sont confirmés selon le dossier, le niveau du candidat et les disponibilités.' : '';
   return [
    examWithinMonth?'Ce parcours ne comprend pas de date de convocation à l’examen sous 30 jours.':'',
    trainingWithinMonth?'Le calendrier accéléré concerne la formation initiale.':''
   ].filter(Boolean).join(' ');
  }
  function packLabel(pack){
   return pack.label.replace(/\s+[-·]\s+\d+\s+cours$/i,'').replace(/^Accelere\b/,'Accéléré').replace(/^AAC\b/,'Conduite accompagnée')
    .replace(/\bboite\b/i,'boîte').replace(/\baccompagnee\b/i,'accompagnée').replace(/\bsupervisee\b/i,'supervisée');
  }
  function showPrice(plan,price){
   if(!plan||!price){summary.textContent='Tarif momentanément indisponible.';return;}
   const {pack,additionalLessons:count}=plan;
   const note=courseNote();
   const dates=calendar.dates();
   summary.innerHTML=`<p class="pp-quote-package"><strong>${esc(packLabel(pack))}</strong>
    <span>${pack.courses+count} cours au total${count?` · ${pack.courses} inclus et ${count} supplémentaire${count===1?'':'s'}`:''}</span>
    <span>Conduite souhaitée du ${esc(date(dates.starts_on))} au ${esc(date(dates.ends_on))}</span>
    ${price.withCode?'<span>Code dès l’inscription</span>':''}</p>
    <p class="pp-quote-course-note">Tarif organisme sans réduction promotionnelle.</p>
    <dl><div><dt>${price.withCode?'Forfait de formation · Examen du code inclus':'Forfait de formation sans code de la route'}</dt><dd>${money(price.formation)}</dd></div>
    ${count?`<div><dt>${count} cours supplémentaire${count===1?'':'s'} × ${money(price.unit)}</dt><dd>${money(price.additional)}</dd></div>`:''}
    <div><dt>Accompagnement à l’examen pratique</dt><dd>${money(price.accompaniment)}</dd></div>
    <div class="pp-quote-price-total"><dt>Total TTC, accompagnement inclus</dt><dd>${money(price.total)}</dd></div></dl>
    ${note?`<p class="pp-quote-course-note">${note}</p>`:''}`;
  }
  function showCourseInfo(){
   const {transmission,courses}=selection(),plan=selectedPlan(),note=courseNote();
   calendar.observeOffer(plan?.pack.id,courses);
   const price=plan&&selectedPrice(plan,codeOption());
   $('partnerQuoteCourseInfo').textContent=price
    ? [`${packLabel(plan.pack)} · Total estimé ${money(price.total)} TTC.`,note].filter(Boolean).join(' ')
    : transmission?'Aucun forfait disponible pour ces choix. Modifiez le parcours ou revenez aux besoins du candidat.'
     :'Sélectionnez une boîte pour afficher les cours disponibles.';
  }
  function updateCourses(reset=false){
   const options=planner.courseOptions(offers,selection());
   const current=reset?0:Number(courseSelect.value);
   const suggested=planner.defaultCourses(selection().transmission);
   const choice=options.includes(current)?current:options.includes(suggested)?suggested:options[0];
   courseSelect.innerHTML=options.map(count=>`<option value="${count}"${count===choice?' selected':''}>${count} cours</option>`).join('');
   courseSelect.disabled=!options.length;
   showCourseInfo();
  }
  function showStep(value){
   step=value;
   stages.forEach((stage,index)=>{stage.hidden=index!==value-1;});
   $('partnerQuoteProgress').textContent=`Étape ${value} sur ${lastStep}`;
   $('partnerQuoteCandidate').disabled=step!==lastStep;
   $('partnerQuoteCalendarDates').disabled=step!==4;
   back.hidden=step===1;
   next.hidden=step===lastStep;
   submit.hidden=step!==lastStep;
   feedback.textContent='';
   if(step===3)updateCourses();
   if(step===4){
    form.querySelector('[data-quote-code-start]').hidden=codeOption()!=='with_code';
    calendar.open(selectedPlan()?.pack.id,selection().courses);
   }
   if(step===lastStep){
    const plan=selectedPlan();
    showPrice(plan,plan&&selectedPrice(plan,codeOption()));
   }
   $('partnerDialog').scrollTop=0;
   stages[step-1].querySelector('h3').focus();
  }
  function advance(){
   if(step===1&&(!answer('exam_within_month')||!answer('training_within_month'))){
    feedback.textContent='Répondez aux deux questions pour continuer.';
   }else if(step===2&&!answer('has_code')){
    feedback.textContent='Indiquez si le candidat a déjà obtenu le code.';
   }else if(step===3&&!answer('transmission')){
    feedback.textContent='Choisissez une boîte de vitesses.';
   }else if(step===3&&!selectedPlan()){
    feedback.textContent='Choisissez une combinaison disponible pour continuer.';
   }else if(step===4&&calendar.error()){
    feedback.textContent=calendar.error();
   }else if(step<lastStep)showStep(step+1);
  }
  next.addEventListener('click',advance);
  back.addEventListener('click',()=>showStep(step-1));
  form.addEventListener('change',event=>{
   if(step===lastStep)return;
   feedback.textContent='';
   submit.textContent=submitLabel;
   if(step!==3)return;
   if(event.target===courseSelect)showCourseInfo();
   else updateCourses(event.target.name==='transmission');
  });
  form.addEventListener('submit',async event=>{
   event.preventDefault();
   if(step<lastStep){advance();return;}
   if(submit.disabled)return;
   const plan=selectedPlan(),code=codeOption();
   const price=plan&&selectedPrice(plan,code);
   if(!price){feedback.textContent='Le tarif est indisponible. Revenez au choix du nombre de cours puis réessayez.';return;}
   if(calendar.error()){showStep(4);feedback.textContent=calendar.error();return;}
   back.disabled=true;
   try{
    await formSubmit(event,({prenom,nom,email,telephone,age,message})=>({
     action:'quote',prenom,nom,email,telephone,age,message,pack_id:plan.pack.id,code_option:code,additional_lessons:plan.additionalLessons,
     request_review:requestReview,submission_id:submissionId,expected_amount_cents:price.total,driving_calendar:calendar.dates()
    }),async result=>{download(result);$('partnerDialog').close();await load();message(result.review_request?'Demande de devis envoyée à l’agence.':'Estimation '+result.reference+' créée.');},(error,submitted)=>{
     if(error.message==='QUOTE_DRIVING_START_UNAVAILABLE'){
      calendar.unavailable(error.nextAvailableDate);
      showStep(4);
      feedback.textContent='Le créneau de départ n’est plus disponible. Choisissez une nouvelle date de début.';
      return true;
     }
     if(['QUOTE_DRIVING_END_TOO_SOON','QUOTE_DRIVING_MONTH_UNAVAILABLE','QUOTE_DRIVING_CAPACITY_UNAVAILABLE'].includes(error.message)){
      showStep(4);
      calendar.refreshSchedule(error.drivingPlan);
      feedback.textContent={
       QUOTE_DRIVING_END_TOO_SOON:'Les disponibilités ont changé. Vérifiez la nouvelle date de fin.',
       QUOTE_DRIVING_MONTH_UNAVAILABLE:error.drivingPlan?.within_month===false
        ?'Le volume choisi ne tient plus dans les 30 jours à partir de cette date.':'Vérifiez que la date de fin reste dans les 30 jours.',
       QUOTE_DRIVING_CAPACITY_UNAVAILABLE:'Les disponibilités ont changé. La date de fin doit être vérifiée.'
      }[error.message];
      return true;
     }
     if(error.message!=='QUOTE_PRICE_CHANGED'||!submitted||!Number.isSafeInteger(error.baseAmountCents)||!error.examFees)return false;
     const updated={baseAmountCents:error.baseAmountCents,examFees:error.examFees,unitCents:error.additionalLessonUnitCents};
     const revisedPrice=selectedPrice(plan,code,updated);
     if(revisedPrice?.total!==error.amountCents)return false;
     updatedPrices.set(plan.pack.id,updated);
     showPrice(plan,revisedPrice);
     feedback.textContent=`Le tarif est maintenant de ${money(error.amountCents)}. Vérifiez-le puis confirmez pour créer le document.`;
     submit.textContent='Confirmer le tarif et créer le document';
     return true;
    });
   }finally{back.disabled=false;}
  });
 });
 $('partnerLink')?.addEventListener('click',()=>{dialog('Rattacher un élève à cet organisme',`<form id="partnerLinkForm" class="pp-form">${field('email','E-mail du compte élève',{type:'email'})}<p class="pp-full">Ce rattachement ouvre à l’organisme le suivi de formation de cet élève. Un élève compte pour un seul organisme.</p><button type="submit" class="pp-full">Confirmer le rattachement</button></form>`);$('partnerLinkForm').addEventListener('submit',event=>formSubmit(event,value=>({action:'link_student',organization_id:selectedOrg,...value}),async()=>{$('partnerDialog').close();await load();}));});
 $('partnerOrgTeam')?.addEventListener('click',()=>openOrganizationAccess(selectedOrg));
 document.addEventListener('click',async event=>{
  const button=event.target.closest('button');if(!button)return;
  if(button.dataset.invoices){
   const candidate=data.candidates.find(row=>row.id===button.dataset.invoices);if(!candidate)return;
   dialog('Factures · '+candidate.prenom+' '+candidate.nom,'<p>Chargement des factures…</p>');
   const candidateId=candidate.id;$('partnerDialog').dataset.invoiceCandidate=candidateId;
   try{const result=await invoiceRequest(candidateId);if($('partnerDialog').open&&$('partnerDialog').dataset.invoiceCandidate===candidateId)$('partnerDialogBody').innerHTML=invoiceCards(result.invoices,candidateId);}
   catch{if($('partnerDialog').open&&$('partnerDialog').dataset.invoiceCandidate===candidateId)$('partnerDialogFeedback').textContent='Les factures sont indisponibles. Réessayez dans un instant.';}
  }
  if(button.dataset.invoicePdf){button.disabled=true;try{download(await invoiceRequest(button.dataset.invoiceCandidate,button.dataset.invoicePdf));}catch{$('partnerDialogFeedback').textContent='Téléchargement indisponible. Réessayez dans un instant.';}finally{button.disabled=false;}}
  if(button.dataset.org){selectedOrg=button.dataset.org;await load();}
  if(button.dataset.candidate){
   const candidate=data.candidates.find(row=>row.id===button.dataset.candidate);
   if(candidate)showCandidateDetails(candidate);
  }
  if(button.dataset.account)await openOrganizationAccess(button.dataset.account);
  if(button.dataset.download||button.dataset.firmQuote){
   button.disabled=true;
   try{download(await request(button.dataset.firmQuote?{action:'download_approved_quote',request_id:button.dataset.firmQuote}:{action:'download_quote',quote_id:button.dataset.download}));}
   catch(error){message(errorText[error.message]||'Téléchargement indisponible.',true);}
   finally{button.disabled=false;}
  }
  if(button.dataset.requestQuote){
   button.disabled=true;
   try{
    await request({action:'request_quote_review',quote_id:button.dataset.requestQuote});
    await load();
    message('Demande de devis envoyée à l’agence.');
   }catch(error){message(errorText[error.message]||'Demande de devis indisponible. Réessayez dans un instant.',true);}
   finally{button.disabled=false;}
  }
 });
 $('partnerDialogClose').addEventListener('click',()=>$('partnerDialog').close());
 $('partnerReload').addEventListener('click',load);$('partnerPeriod').addEventListener('change',()=>{setRange();load();});for(const id of ['partnerFrom','partnerTo'])$(id).addEventListener('change',load);
 if(!admin)window.addEventListener?.('partner-candidate-submitted',()=>load());
 $('partnerOrganization')?.addEventListener('change',event=>{selectedOrg=event.target.value;load();});
 $('partnerLogout')?.addEventListener('click',()=>{if(!demo)window.authSession?.logout?.();location.assign('/connexion.html');});
 let demoData,demoOffers=[];
 function demoRequest(body){
  if(!demoData){
   const insurer=new URLSearchParams(location.search).get('assureur');
   const name={assu2000:'ASSU 2000 Marseille Baille',arthur:'Arthur Assurances Rome'}[insurer]||'Organisme Horizon — fictif';
   const org={id:'11111111-1111-4111-8111-111111111111',name,prenom:'Camille',nom:'Exemple',email:'contact@example.test',telephone:'04 00 00 00 00',address:'1 rue Exemple, 13006 Marseille',is_active:true};
   demoData={organizations:[org],candidates:[{id:'22222222-2222-4222-8222-222222222222',organization_id:org.id,prenom:'Alex',nom:'Exemple',email:'alex@example.test',telephone:'06 00 00 00 00',referred_at:today+'T09:00:00Z',linked_at:today+'T10:00:00Z',progress:{pack:'Premium · boîte automatique · 13 cours',unit:'cours',goal:13,completed:8,reserved:2,code_obtained:true,code_series:12,exam_date:null,pack_completed:false,supplemental_courses:null}},{id:'33333333-3333-4333-8333-333333333333',organization_id:org.id,prenom:'Lou',nom:'Exemple',email:'lou@example.test',telephone:'06 00 00 00 01',referred_at:today+'T10:00:00Z',progress:null}],quotes:[],quoteRequests:[]};
  }
  if(body){
   if(body.action==='create'){const {password,...value}=body;demoData.organizations.push({...value,id:crypto.randomUUID(),is_active:true});}
   if(body.action==='set_active')Object.assign(demoData.organizations.find(org=>org.id===body.organization_id),{is_active:body.is_active});
   if(body.action==='link_student')throw Error('STUDENT_NOT_FOUND');
   if(body.action==='download_quote'){const quote=demoData.quotes.find(q=>q.id===body.quote_id);if(!quote)throw Error('QUOTE_NOT_FOUND');return {ok:true,pdf:quote.pdf,reference:quote.reference};}
   if(body.action==='request_quote_review'){
    const quote=demoData.quotes.find(q=>q.id===body.quote_id);if(!quote)throw Error('QUOTE_NOT_FOUND');
    const review=demoData.quoteRequests.find(row=>row.source_quote_id===quote.id)||{id:crypto.randomUUID(),source_quote_id:quote.id,status:'requested'};
    if(!demoData.quoteRequests.includes(review))demoData.quoteRequests.push(review);
    return {ok:true,review_request:review};
   }
   if(body.action==='quote'){
    return fetch('/__preview/partenaires/devis',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
     .then(reply=>reply.json()).then(result=>{
      if(!result.ok)throw requestError(result);
      const organizationId=demoData.organizations[0].id;
      const candidateEmail=body.email.trim().toLowerCase();
      let candidate=demoData.candidates.find(row=>row.organization_id===organizationId&&row.email===candidateEmail);
      if(!candidate){
       candidate={prenom:body.prenom,nom:body.nom,telephone:body.telephone,email:candidateEmail,id:crypto.randomUUID(),
        organization_id:organizationId,referred_at:new Date().toISOString(),progress:null};
       demoData.candidates.push(candidate);
      }
      demoData.quotes.push({id:result.quote_id,candidate_id:candidate.id,created_at:new Date().toISOString(),reference:result.reference,pdf:result.pdf});
      return {...result,...(body.request_review?demoRequest({action:'request_quote_review',quote_id:result.quote_id}):{})};
     });
   }
   return {ok:true};
  }
  const range={from:$('partnerFrom').value,to:$('partnerTo').value},inside=value=>value.slice(0,10)>=range.from&&value.slice(0,10)<=range.to;
  const candidates=demoData.candidates.filter(c=>!selectedOrg||c.organization_id===selectedOrg);
  const metrics=list=>{
   const referrals=list.filter(candidate=>inside(candidate.referred_at));
   const series=[];
   for(const month=new Date(range.from.slice(0,7)+'-01T12:00:00Z');Number.isFinite(+month)&&month.toISOString().slice(0,7)<=range.to.slice(0,7);month.setUTCMonth(month.getUTCMonth()+1)){
    const period=month.toISOString().slice(0,7);
    series.push({period,referred:referrals.filter(candidate=>candidate.referred_at.startsWith(period)).length});
   }
   return {referred:referrals.length,enrolled:list.filter(candidate=>candidate.linked_at&&inside(candidate.linked_at)).length,
    quotes:demoData.quotes.filter(quote=>inside(quote.created_at)&&list.some(candidate=>candidate.id===quote.candidate_id)).length,series};
  };
  return {ok:true,range,organization:demoData.organizations[0],organizations:demoData.organizations.map(org=>({...org,metrics:metrics(demoData.candidates.filter(c=>c.organization_id===org.id))})),candidates,quotes:demoData.quotes,quote_requests:demoData.quoteRequests,metrics:metrics(candidates),offers:demoOffers};
 }
 setRange();
 if(demo){
  $('partnerDemo').hidden=false;
  if(!admin){
   try{const reply=await fetch('/__preview/partenaires/devis');const result=await reply.json();if(reply.ok&&Array.isArray(result.offers))demoOffers=result.offers;}catch{}
  }
 }else{
  const role=admin?'admin':'partner';
  const access=admin&&window.pageAuthGuard
   ? window.pageAuthGuard.requireInitialRole(role)
   : window.authSession?.requireRole([role]);
  const user=await access?.catch(()=>null);
  if(!user){
   const inbox=role==='partner'&&location.hash==='#insurancePartnerPanel'?location.hash:'';
   location.replace('/connexion.html?redirect='+encodeURIComponent(location.pathname+inbox));
   return;
  }
 }
 await load();
})();
