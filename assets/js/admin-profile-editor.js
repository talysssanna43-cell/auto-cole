(function(){
 'use strict';
 const fields=[['prenom','Prénom','text',80],['nom','Nom','text',100],['email','Adresse email','email',320],['telephone','Téléphone','tel',40],['date_nais','Date de naissance','date',10],['adresse','Adresse','text',260],['code_postal','Code postal','text',15],['ville','Ville','text',100],['numero_neph','Numéro NEPH','text',12]];
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const normalized=(key,value)=>key==='email'?String(value??'').trim().toLowerCase():key==='date_nais'?(String(value??'').slice(0,10)||null):key==='numero_neph'?String(value??'').replace(/\s/g,''):String(value??'').trim();
 const errors={EMAIL_ALREADY_USED:'Cette adresse est déjà utilisée par un autre compte.',EMAIL_REGISTRATION_ALREADY_EXISTS:'Une autre inscription utilise déjà cette adresse. Vérifie le dossier avant de les rapprocher.',PROFILE_STALE:'Cette information vient de changer. Ferme le formulaire et recharge la fiche avant de modifier.',INVALID_EMAIL:'Vérifie l’adresse email.',INVALID_PHONE:'Vérifie le numéro de téléphone.',INVALID_NEPH:'Le numéro NEPH doit contenir 12 chiffres.',INVALID_BIRTH_DATE:'Vérifie la date de naissance.',PROFILE_EDITOR_NOT_INSTALLED:'La mise à jour Supabase de ce formulaire n’est pas encore installée.',EMAIL_CORRECTION_STUDENT_ONLY:'Ce formulaire est réservé aux fiches élèves.',AUTH_REQUIRED:'Reconnecte-toi à ton espace admin.'};
 function mount(container,student){
  if(!container||!student?.id||!student.email)return;
  const section=container.querySelector('.info-section'),heading=section?.querySelector('h3'),grid=section?.querySelector('.info-grid');
  if(!heading||!grid||section.querySelector('[data-edit-student]'))return;
  section.classList.add('profile-editor-panel');
  const header=document.createElement('div');header.className='profile-editor-header';heading.replaceWith(header);header.appendChild(heading);
  const button=document.createElement('button');button.type='button';button.className='profile-editor-open';button.dataset.editStudent='';button.textContent='Modifier';button.setAttribute('aria-expanded','false');header.appendChild(button);
  const form=document.createElement('form');form.className='profile-editor-form';form.hidden=true;
  form.innerHTML=`<div class="profile-editor-fields">${fields.map(([key,label,type,limit])=>`<label>${escape(label)}<input name="${key}" type="${type}" maxlength="${limit}" value="${escape(normalized(key,student[key])??'')}" ${key==='email'?'required':''} ${key==='numero_neph'?'inputmode="numeric"':''}></label>`).join('')}</div><p role="status" aria-live="polite" data-profile-edit-feedback></p><div class="profile-editor-actions"><button type="button" data-profile-edit-cancel>Annuler</button><button type="submit" data-profile-edit-save>Enregistrer</button></div>`;
  section.appendChild(form);
  const feedback=form.querySelector('[data-profile-edit-feedback]'),save=form.querySelector('[data-profile-edit-save]'),cancel=form.querySelector('[data-profile-edit-cancel]');
  let busy=false;
  const close=()=>{if(busy)return;for(const[key]of fields)form.querySelector('[name="'+key+'"]').value=normalized(key,student[key])??'';feedback.textContent='';feedback.className='';form.hidden=true;grid.hidden=false;button.setAttribute('aria-expanded','false');button.focus();};
  button.addEventListener('click',()=>{if(busy)return;form.hidden=!form.hidden;grid.hidden=!form.hidden;button.setAttribute('aria-expanded',String(!form.hidden));if(!form.hidden)form.querySelector('input').focus();});
  cancel.addEventListener('click',close);
  form.addEventListener('submit',async event=>{
   event.preventDefault();if(busy)return;
   const changes={},expected={};
   for(const[key]of fields){const value=normalized(key,form.querySelector('[name="'+key+'"]').value);if(value!==normalized(key,student[key])){changes[key]=value;expected[key]=student[key]??null;}}
   if(!Object.keys(changes).length){feedback.textContent='Aucune modification.';return;}
   const token=window.authSession?.getToken?.();if(!token){feedback.textContent=errors.AUTH_REQUIRED;return;}
   busy=true;save.disabled=true;cancel.disabled=true;button.disabled=true;form.querySelectorAll('input').forEach(input=>input.disabled=true);feedback.className='';feedback.textContent='Enregistrement…';save.textContent='Enregistrement…';
   try{
    const response=await fetch('/.netlify/functions/admin-update-student-profile',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify({student_id:String(student.id),changes,expected})});
    const payload=await response.json();if(window.authSession?.getToken?.()!==token||!form.isConnected)return;
    if(!response.ok||!payload.ok)throw Error(payload.error||'PROFILE_UPDATE_FAILED');
    window.invalidateAdminPlanningData?.();
    try{Promise.resolve(window.refreshPlanningAfterChange?.({type:'student-profile',email:payload.student.email})).catch(()=>{});}catch(_){/* The saved profile still refreshes below. */}
    const displayed=await window.displayStudentDetails({...student,...payload.student});
    if(window.authSession?.getToken?.()!==token)return;
    const current=document.getElementById('studentDetailsBody');
    if(current?.dataset.studentEmail===payload.student.email){const notice=document.createElement('p');notice.className='profile-editor-success';notice.setAttribute('role','status');notice.textContent=displayed===false?'Informations enregistrées. Réessaie pour recharger la fiche.':'Informations enregistrées.';current.prepend(notice);}
   }catch(error){if(form.isConnected){feedback.className='profile-editor-error';feedback.textContent=errors[error.message]||'Enregistrement non confirmé. Réessaie ; les modifications précédentes seront vérifiées.';}}
   finally{busy=false;if(form.isConnected){save.disabled=false;cancel.disabled=false;button.disabled=false;form.querySelectorAll('input').forEach(input=>input.disabled=false);save.textContent='Enregistrer';}}
  });
 }
 window.adminProfileEditor={mount};
})();
