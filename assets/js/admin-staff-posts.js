(function(root){
 'use strict';
 const doc=root.document;if(!doc?.getElementById('staffRole'))return;
 const labels={instructor:'Moniteur',secretary:'Secrétaire',marketing:'Marketing et communication'};
 const descriptions={instructor:'Planning de conduite, élèves et outils du moniteur.',secretary:'Accès au planning, aux demandes de contact et au support. Aucun accès à la comptabilité ni à la gestion des postes.',marketing:'Accès uniquement au graphique « Inscriptions cette année » et à ses détails statistiques. Aucun accès aux profils des élèves ni aux finances.'};
 const escape=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const form=doc.getElementById('instructorForm'),role=doc.getElementById('staffRole'),password=doc.getElementById('password'),feedback=doc.getElementById('staffFormFeedback');
 let staff=[],editing=null,busy=false,requestId=null;
 const drivingIds=['gender','teachingAuthorizationNumber','teachingAuthorizationDate','monthlySalaryCharges','workSchedule','extraTenMinuteBreaks','visibleToStudents','preferredAutomaticVehicle'];
 const drivingGroups=[...new Set([...drivingIds.map(id=>doc.getElementById(id)?.closest('.form-group')),doc.querySelector('[name=specialite]')?.closest('.form-group'),doc.getElementById('scheduleDetails')].filter(Boolean))];
 const originalRequired=new Map([...form.querySelectorAll('input,select,textarea')].map(el=>[el,el.required]));
 const show=(text,error=false)=>{feedback.textContent=text;feedback.setAttribute('role',error?'alert':'status');};
 function mode(){
  const isInstructor=role.value==='instructor';doc.getElementById('staffRoleDescription').textContent=descriptions[role.value] || '';
  drivingGroups.forEach(group=>{group.toggleAttribute('data-staff-driving-hidden',!isInstructor);group.querySelectorAll('input,select,textarea').forEach(input=>{input.disabled=!isInstructor;input.required=isInstructor&&originalRequired.get(input)===true;});});
  password.minLength=isInstructor?0:12;password.required=isInstructor?(!doc.getElementById('instructorId').value):!editing;
  const activeLabel=doc.getElementById('isActive').parentElement.querySelector('span');if(activeLabel)activeLabel.textContent=isInstructor?'Moniteur actif (peut recevoir des réservations)':'Compte actif (peut se connecter)';
  const hint=password.parentElement.querySelector('small');if(hint)hint.textContent=isInstructor?'Le moniteur utilisera cet email et ce mot de passe pour se connecter.':'Ce compte utilise la page de connexion du site. Mot de passe : au moins 12 caractères.';
  doc.getElementById('modalTitle').textContent=(editing||doc.getElementById('instructorId').value?'Modifier le poste':'Créer un poste');
 }
 async function request(body){
  const owner=root.authSession?.getToken?.();if(!owner)throw Error('AUTH_REQUIRED');
  const response=await root.fetch('/.netlify/functions/admin-staff',{method:body?'POST':'GET',cache:'no-store',headers:{Authorization:'Bearer '+owner,...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
  const data=await response.json().catch(()=>null);if(owner!==root.authSession?.getToken?.())throw Error('AUTH_REQUIRED');if(!response.ok||!data?.ok)throw Error(data?.error || 'STAFF_REQUEST_FAILED');return data;
 }
 function errorText(error){if(/MIGRATION|SCHEMA|RELATION|STORAGE/i.test(error.message))return 'Les nouveaux postes seront disponibles après activation de la mise à jour. Tes saisies sont conservées.';if(/PASSWORD/i.test(error.message))return 'Choisis un mot de passe d’au moins 12 caractères.';if(/DUPLICATE|EXISTS|EMAIL/i.test(error.message))return 'Vérifie l’adresse email : un compte utilise peut-être déjà cette adresse.';if(error.message==='AUTH_REQUIRED')return 'Reconnecte-toi pour enregistrer ce poste.';return 'L’enregistrement n’a pas pu être confirmé. Tes saisies sont conservées : réessaie.';}
 async function refresh(){
  const load=doc.getElementById('staffLoadFeedback'),grid=doc.getElementById('staffAccountsGrid');load.textContent='Chargement des postes…';
  try{const data=await request();staff=data.staff || [];load.textContent=staff.length?'':'Aucun poste de secrétariat ou de communication pour le moment.';
   grid.innerHTML=staff.map(item=>`<article class="staff-card"><h3>${escape(item.prenom)} ${escape(item.nom)}</h3><p class="staff-role">${escape(labels[item.role] || item.role)}</p><p>${escape(item.email)}</p><p>${item.is_active?'Compte actif':'Compte désactivé'}</p><p>${escape(descriptions[item.role])}</p><div class="staff-actions"><button type="button" data-staff-edit="${escape(item.id)}">Modifier</button>${item.is_active?`<button type="button" data-staff-archive="${escape(item.id)}">Désactiver</button>`:''}</div></article>`).join('');
   grid.querySelectorAll('[data-staff-edit]').forEach(btn=>btn.addEventListener('click',()=>edit(btn.dataset.staffEdit)));
   grid.querySelectorAll('[data-staff-archive]').forEach(btn=>btn.addEventListener('click',()=>archive(btn)));
  }catch(error){grid.replaceChildren();load.textContent=errorText(error);load.setAttribute('role','alert');}
 }
 function reset(){editing=null;requestId=null;role.disabled=false;role.value='instructor';show('');mode();}
 const originalOpen=root.openAddModal,originalEdit=root.editInstructor,originalSave=root.saveInstructor;
 root.openAddModal=function(...args){reset();originalOpen?.apply(this,args);mode();};
 root.editInstructor=async function(...args){reset();role.disabled=true;await originalEdit?.apply(this,args);mode();};
 function edit(id){const item=staff.find(row=>row.id===id);if(!item)return;originalOpen?.();editing=item.id;role.disabled=false;role.value=item.role;requestId=null;for(const key of ['prenom','nom','email','telephone'])doc.getElementById(key).value=item[key] || '';doc.getElementById('isActive').checked=item.is_active;password.value='';show('');mode();}
 async function archive(btn){if(busy||!root.confirm('Désactiver ce poste ? La connexion de cette personne sera bloquée.'))return;busy=true;btn.disabled=true;try{await request({action:'archive',id:btn.dataset.staffArchive});await refresh();}catch(error){root.alert(errorText(error));}finally{busy=false;if(btn.isConnected)btn.disabled=false;}}
 root.saveInstructor=async function(event){
  if(role.value==='instructor')return originalSave?.call(this,event);event.preventDefault();if(busy)return;
  if(!form.checkValidity()){form.reportValidity();return;}if(!requestId)requestId=root.crypto.randomUUID();
  const body={action:editing?'update':'create',id:editing || requestId,role:role.value,is_active:doc.getElementById('isActive').checked};for(const key of ['prenom','nom','email','telephone'])body[key]=doc.getElementById(key).value.trim();if(password.value)body.password=password.value;
  busy=true;form.classList.add('staff-form-busy');form.querySelector('[type=submit]').disabled=true;show('Enregistrement…');
  try{await request(body);show('Poste enregistré.');root.closeModal?.();form.reset();editing=null;requestId=null;await refresh();}catch(error){show(errorText(error),true);}finally{busy=false;form.classList.remove('staff-form-busy');form.querySelector('[type=submit]').disabled=false;}
 };
 role.addEventListener('change',()=>{requestId=null;show('');mode();});mode();
 root.addEventListener('load',refresh,{once:true});root.BreteuilStaffPosts={refresh,mode};
})(typeof window==='object'?window:{});
