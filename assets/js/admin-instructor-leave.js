(function(root){
 const escape=value=>String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 let records=[],sequence=0;
 async function request(body){const token=root.authSession?.getToken?.();const response=await root.fetch('/.netlify/functions/instructor-leave-requests',{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,...(body?{'Content-Type':'application/json'}:{})},cache:'no-store',...(body?{body:JSON.stringify(body)}:{})});const data=await response.json();if(!response.ok||!data.ok)throw Error(data.error || 'LEAVE_REQUEST_FAILED');return data;}
 async function refresh(){
  const modal=root.document.getElementById('congesModal'),form=root.document.getElementById('congesForm');if(!modal||!form)return;
  let section=modal.querySelector('[data-admin-leaves]');if(!section){section=root.document.createElement('section');section.dataset.adminLeaves='true';section.style.cssText='margin:0 0 24px;padding:16px;border:1px solid #ddd;border-radius:14px';form.before(section);}
  const version=++sequence,token=root.authSession?.getToken?.();section.innerHTML='<h3>Demandes de congés des moniteurs</h3><p role="status">Chargement…</p>';
  try{const data=await request();if(version!==sequence||token!==root.authSession?.getToken?.()||!section.isConnected)return;records=(data.requests || []).filter(item=>item.status==='pending');section.innerHTML='<h3>Demandes de congés des moniteurs</h3>'+records.map(item=>`<article style="margin-top:16px;padding-top:12px;border-top:1px solid #eee"><strong>${escape(item.instructor_name)}</strong><p>Du ${escape(item.start_date)} au ${escape(item.end_date)}</p>${item.note?`<p>${escape(item.note)}</p>`:''}<button type="button" data-prepare-leave="${escape(item.id)}" style="min-height:48px;padding:10px 16px;background:#f00078;color:#fff;border:0;border-radius:99px">Préparer ces congés</button> <button type="button" data-reject-leave="${escape(item.id)}" style="min-height:48px;padding:10px 16px;background:#fff;border:1px solid #ccc;border-radius:99px">Refuser</button></article>`).join('')+(!records.length?'<p>Aucune demande en attente.</p>':'<p style="font-size:14px;color:#666;margin-top:16px">La demande est validée après le blocage de toute la période. Les cours déjà réservés doivent d’abord être déplacés.</p>');
   section.querySelectorAll('[data-prepare-leave]').forEach(btn=>btn.addEventListener('click',()=>{
    const item=records.find(row=>row.id===btn.dataset.prepareLeave),select=root.document.getElementById('congesInstructor');
    const normalize=value=>String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().trim();
    const matches=[...select.options].filter(option=>normalize(option.value)===normalize(item.instructor_name)||normalize(option.value)===normalize(item.instructor_name.split(' ')[0]));
    if(matches.length!==1){root.alert('Choisis d’abord le moniteur correspondant dans le planning.');return;}
    select.value=matches[0].value;root.document.getElementById('congesStartDate').value=item.start_date;root.document.getElementById('congesEndDate').value=item.end_date;root.document.getElementById('congesStartTime').value='00:00';root.document.getElementById('congesEndTime').value='23:59';form.dataset.leaveRequest=JSON.stringify({...item,planning_name:select.value});root.document.getElementById('congesStartDate').focus();
   }));
   section.querySelectorAll('[data-reject-leave]').forEach(btn=>btn.addEventListener('click',async()=>{const comment=root.prompt('Motif à communiquer au moniteur (facultatif) :','');if(comment===null)return;btn.disabled=true;try{await request({action:'review',request_id:btn.dataset.rejectLeave,status:'rejected',comment});await refresh();}catch{root.alert('La décision n’a pas pu être enregistrée. Actualise les demandes.');if(btn.isConnected)btn.disabled=false;}}));
  }catch(error){if(version===sequence)section.innerHTML='<h3>Demandes de congés</h3><p>Les demandes ne sont pas disponibles pour le moment. Réouvre cette fenêtre pour réessayer.</p>';}
 }
 async function completeBlock(result){
  const form=root.document.getElementById('congesForm');let item;try{item=JSON.parse(form.dataset.leaveRequest || 'null');}catch{return null;}if(!item)return null;
  const completePeriod=result.startDate===item.start_date&&result.endDate===item.end_date&&result.instructor===item.planning_name;
  const fullCount=root.buildCongesSlots?.(item.start_date,item.end_date,'00:00','23:59',result.instructor).length;
  if(!completePeriod||result.errorCount||result.skippedCount||!fullCount||result.successCount<fullCount)return {message:'La demande reste en attente : toute la période doit être bloquée et les cours réservés déplacés.'};
  try{await request({action:'review',request_id:item.id,status:'approved',comment:'Période complète bloquée dans le planning par l’administration.'});delete form.dataset.leaveRequest;return {message:'La demande du moniteur est validée.'};}catch{return {message:'Créneaux bloqués ; le statut de la demande n’a pas pu être confirmé. Réouvre les demandes pour réessayer.'};}
 }
 const open=root.openCongesModal;if(open)root.openCongesModal=function(...args){const value=open.apply(this,args);delete root.document.getElementById('congesForm').dataset.leaveRequest;refresh();return value;};
 root.InstructorLeaveAdmin={refresh,completeBlock};
})(typeof window==='object'?window:{});
