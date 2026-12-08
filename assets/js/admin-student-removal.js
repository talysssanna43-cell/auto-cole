(function(){
 'use strict';
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const messages={AUTH_REQUIRED:'Reconnecte-toi à ton compte admin.',PROTECTED_ACCOUNT:'Les comptes admin et moniteur sont protégés.',STUDENT_NOT_FOUND:'Ce compte n’existe plus.',ACCOUNT_ALREADY_REMOVED:'Ce compte a déjà été retiré.',STUDENT_REMOVAL_STALE:'Le dossier a changé. Recharge la fiche avant de confirmer.',STUDENT_HAS_FUTURE_RESERVATIONS:'Annule d’abord les cours futurs de cet élève depuis le planning.',REMOVAL_NOT_INSTALLED:'La mise à jour Supabase de la suppression doit être installée.',CONFIRMATION_EXPIRED:'La confirmation a expiré. Recharge le récapitulatif.'};
 function mount(container,student){
  if(!container||!student?.email||container.querySelector('[data-student-removal]'))return;
  const panel=document.createElement('section');panel.className='student-removal-panel';panel.dataset.studentRemoval='';
  panel.innerHTML='<button type="button" class="student-removal-open">Supprimer l’élève</button><div class="student-removal-confirm" hidden></div><p role="status" aria-live="polite" class="student-removal-feedback"></p>';
  container.appendChild(panel);
  const open=panel.querySelector('button'),area=panel.querySelector('.student-removal-confirm'),feedback=panel.querySelector('[role="status"]');let busy=false;
  async function request(options={}){
   const token=window.authSession?.getToken?.();if(!token)throw Error('AUTH_REQUIRED');
   const res=await fetch('/.netlify/functions/admin-remove-student'+(options.method==='POST'?'':'?email='+encodeURIComponent(student.email)),{...options,cache:'no-store',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token}});
   const result=await res.json();if(token!==window.authSession?.getToken?.()||!panel.isConnected)throw Error('SESSION_CHANGED');
   if(!res.ok||!result.ok)throw Error(result.error||'REMOVAL_FAILED');return result;
  }
  open.addEventListener('click',async()=>{
   if(busy)return;busy=true;open.disabled=true;feedback.textContent='Vérification du dossier…';
   try{
    const result=await request(),info=result.student;
    const archived=info.mode==='archived',blocked=info.future_reservations>0;
    area.innerHTML=`<h4>${escape(info.name||info.email)}</h4><p>${archived?'Le compte sera retiré des élèves actifs et son accès sera désactivé. Les cours, contrats, factures et documents historiques seront conservés.':'Ce compte sans activité sera supprimé définitivement de Supabase.'}</p>${blocked?'<p class="student-removal-error">Cet élève a '+Number(info.future_reservations)+' cours futur(s). Annule-les depuis le planning avant de supprimer son compte.</p>':`<label>Pour confirmer, saisis l’adresse email de l’élève<input type="email" autocomplete="off" aria-label="Adresse email de confirmation" placeholder="${escape(info.email)}"></label>`}<div class="student-removal-actions"><button type="button" data-cancel>Annuler</button>${blocked?'':'<button type="button" data-confirm disabled>Confirmer la suppression</button>'}</div>`;
    area.hidden=false;open.hidden=true;feedback.textContent='';
    area.querySelector('[data-cancel]').addEventListener('click',()=>{if(busy)return;area.hidden=true;area.replaceChildren();open.hidden=false;feedback.textContent='';});
    const input=area.querySelector('input'),confirm=area.querySelector('[data-confirm]');
    input?.addEventListener('input',()=>{confirm.disabled=input.value.trim().toLowerCase()!==info.email.toLowerCase();});
    confirm?.addEventListener('click',async()=>{
     if(busy||confirm.disabled)return;busy=true;confirm.disabled=true;input.disabled=true;area.querySelector('[data-cancel]').disabled=true;feedback.textContent='Suppression en cours…';
     try{
      const saved=await request({method:'POST',body:JSON.stringify({email:input.value.trim(),confirmation:result.confirmation})});
      area.hidden=true;feedback.textContent=saved.mode==='deleted'?'Compte sans activité supprimé définitivement.':'Compte retiré des élèves actifs. Archives conservées.';
      try {
      window.invalidateAdminPlanningData?.();
      window.dispatchEvent(new CustomEvent('student-account-removed',{detail:saved}));
      document.getElementById('studentModal')?.classList.remove('active');window.closeStudentDetails?.();
      Promise.resolve(window.refreshPlanningAfterChange?.({type:'student-account-removed',email:saved.email})).catch(()=>{});
      window.showPlanningNotice?.(feedback.textContent);
      } catch { /* The removal is confirmed even if refreshing the interface fails. */ }
     }catch(error){if(error.message!=='SESSION_CHANGED'){feedback.textContent=messages[error.message]||'La suppression n’a pas été confirmée. Recharge la fiche avant de réessayer.';confirm.disabled=false;input.disabled=false;area.querySelector('[data-cancel]').disabled=false;}}
     finally{busy=false;}
    });
   }catch(error){if(error.message!=='SESSION_CHANGED')feedback.textContent=messages[error.message]||'Impossible de vérifier le dossier. Réessaie.';}
   finally{busy=false;open.disabled=false;}
  });
 }
 window.adminStudentRemoval={mount};
})();
