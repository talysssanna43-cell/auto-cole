(function(root){
 'use strict';let installed=false,version=0;
 const escape=value=>String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function init(){
  const user=root.authSession?.getCachedUser?.();if(installed||(user?.app_role || user?.role)!=='secretary')return;installed=true;
  const doc=root.document;doc.body.classList.add('secretary-planning');
  const unsupported=['openCongesModal','openDeleteCongesModal','openExamDateModal','openExamRequestModal','openPermisModal','openDeletePermisModal','toggleDocumentReviewPanel','toggleInscriptionPanel'];
  doc.querySelectorAll('[onclick]').forEach(button=>{if(unsupported.some(name=>(button.getAttribute('onclick') || '').startsWith(name+'(')))button.hidden=true;});
  const date=value=>value?new Date(value).toLocaleString('fr-FR',{dateStyle:'medium',timeStyle:'short'}):'Date à préciser';
  async function details(student){
   if(!student?.email)return;const modal=doc.getElementById('studentDetailsModal'),body=doc.getElementById('studentDetailsBody');if(!modal||!body)return;
   const key=++version,token=root.authSession?.getToken?.();modal.classList.add('active');body.innerHTML='<p role="status">Chargement de la fiche…</p>';
   const current=()=>key===version&&token===root.authSession?.getToken?.()&&modal.classList.contains('active');
   try{const response=await root.fetch('/.netlify/functions/admin-planning-data?'+new URLSearchParams({type:'student-details',email:student.email}),{headers:{Authorization:'Bearer '+token},cache:'no-store'}),data=await response.json();if(!response.ok||!data.ok||!data.student)throw Error(data.error || 'PROFILE_UNAVAILABLE');if(!current())return;
    const person=data.student;let expected=person.notes_admin ?? null;
    body.innerHTML=`<h2>${escape([person.prenom,person.nom].filter(Boolean).join(' '))}</h2><p>${escape(person.email)}</p>${person.telephone?`<p>${escape(person.telephone)}</p>`:''}<p>${person.transmission_type==='auto'?'Boîte automatique':'Boîte manuelle'}</p><div style="display:flex;gap:12px;flex-wrap:wrap;margin:18px 0"><button type="button" data-sec-plan class="action-btn">Planifier un cours</button></div><form data-sec-notes><label for="secretary-notes">Notes pour l’équipe</label><textarea id="secretary-notes" maxlength="4000" rows="4" style="display:block;width:100%;margin:10px 0">${escape(expected || '')}</textarea><button type="submit" class="action-btn"${person.id?'':' disabled'}>Enregistrer les notes</button><p data-sec-feedback role="status" aria-live="polite"></p></form><h3 style="margin:24px 0 12px">Séances</h3><div class="sec-session-history">${(data.reservations || []).map(item=>`<article style="padding:14px 0;border-bottom:1px solid #ddd"><strong>${escape(date(item.slots?.start_at))}</strong><p>${escape(item.slots?.instructor || '')} · ${escape(item.attendance_status==='absent'?'Absent · cours décompté':(['done','completed'].includes(item.status)||(['upcoming','booked','pending'].includes(item.status)&&Date.parse(item.slots?.end_at)<=Date.now()))?'Effectué':item.status==='cancelled'?'Annulé':'Planifié')}</p></article>`).join('') || '<p>Aucune séance enregistrée.</p>'}</div>`;
    body.querySelector('[data-sec-plan]').addEventListener('click',()=>{modal.classList.remove('active');root.showSlotSelectionForStudent?.(person.email);});
    const form=body.querySelector('form');form.addEventListener('submit',async event=>{event.preventDefault();const button=form.querySelector('button'),feedback=form.querySelector('[data-sec-feedback]'),notes=form.querySelector('textarea').value;button.disabled=true;feedback.textContent='Enregistrement…';try{const response=await root.fetch('/.netlify/functions/admin-student-notes',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({student_id:person.id,notes_admin:notes,expected})}),data=await response.json();if(!current())return;if(!response.ok||!data.ok)throw Error(data.error);expected=notes;feedback.textContent='Notes enregistrées.';}catch(error){if(current())feedback.textContent=error.message==='NOTE_STALE'?'Ces notes ont été modifiées par un autre membre de l’équipe. Réouvre la fiche pour les actualiser ; ta saisie reste ici.':'Enregistrement impossible. Ta saisie est conservée.';}finally{if(current())button.disabled=false;}});
   }catch{if(current())body.innerHTML='<p role="alert">La fiche n’est pas disponible. Ferme-la puis réessaie.</p>';}
  }
  root.displayStudentDetails=details;root.showStudent=details;
 }
 root.SecretaryPlanningUI={init};root.addEventListener?.('auth-session-ready',init);if(root.document?.readyState==='loading')root.document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})(typeof window==='object'?window:{});
