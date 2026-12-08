(function(){
    'use strict';
    const key='aeb.registration.draft.v1',version=1,termsVersion='2026-11-21',ttl=30*24*60*60*1000;
    const ids=['prenom','nom','email','telephone','dateNaissance','lieuNaissance','genre','adresse','codePostal','ville','numeroNeph',
        'parentPrenom','parentNom','parentEmail','parentTelephone','parentAdresse','parentCodePostal','parentVille','parentAdresseIdentique',
        'registrationContractPurpose','registrationContractPayer','registrationConclusion','registrationProfessionalProject','registrationPermitRole',
        'registrationOrganizationFunding','registrationOrganizationName','discoverySource','discoverySourceDetail','nombreHeures','codeCustomerOfferConsent','cgv',
        'registrationPickerTransmission','registrationPickerFormation','registrationPickerFamily'];
    const radioNames=['codeObtained','hasNeph','isHeberge','permisInvalide','genre','pack','packTransmissionType','transmissionType'];
    const defaultedSelects = new Set(['registrationContractPurpose', 'registrationOrganizationFunding']);
    let complete=false,persisted=false,restoring=false,passwordPrompt=null;
    const admin=()=>window.adminInscriptionMode===true || new URLSearchParams(window.location.search).get('admin')==='true';
    const field=id=>document.getElementById(id);
    function clear(){complete=false;persisted=false;try{localStorage.removeItem(key);}catch{}field('registrationResumeNotice')?.remove();}
    function snapshot(){
        const values={};
        for(const id of ids){const input=field(id);if(input)values[id]=input.type==='checkbox'?input.checked:input.value;}
        const radios={};
        for(const name of radioNames){const selected=document.querySelector(`input[name="${name}"]:checked`);if(selected)radios[name]=selected.value;}
        return {version,termsVersion,savedAt:Date.now(),expiresAt:Date.now()+ttl,values,radios};
    }
    function save(){
        if(admin()||!complete||restoring)return false;
        try{localStorage.setItem(key,JSON.stringify(snapshot()));persisted=true;return true;}
        catch{persisted=false;const status=field('registrationDraftStatus');if(status){status.hidden=false;status.textContent='Ton navigateur ne permet pas de conserver cette inscription pour une prochaine visite.';}showNotice();return false;}
    }
    function showNotice(){
        const message=persisted?'Tes informations sont enregistrées sur cet appareil.':'Tes informations restent disponibles pendant cette visite. Ton navigateur ne permet pas de les conserver pour une prochaine visite.';
        if(field('registrationResumeNotice')){field('registrationResumeNotice').querySelector('p').textContent=message;return;}
        const notice=document.createElement('div');notice.id='registrationResumeNotice';notice.className='registration-resume-notice';
        const copy=document.createElement('p');copy.textContent=message;
        const back=document.createElement('button');back.type='button';back.textContent='Modifier mes informations';back.addEventListener('click',()=>showRegistrationStep(1));
        const restart=document.createElement('button');restart.type='button';restart.textContent='Recommencer';restart.addEventListener('click',()=>{clear();window.location.assign('inscription.html?nouvelle=1');});
        notice.append(copy,back,restart);field('inscriptionForm')?.prepend(notice);
    }
    function onStepChange(step){if(!complete)return;save();showNotice();field('registrationResumeNotice').hidden=step===1;}
    function completeInformation(){if(admin())return;complete=true;if(save())showNotice();}
    function restore(){
        if(admin())return false;
        if(new URLSearchParams(window.location.search).get('nouvelle')==='1'){clear();return false;}
        let draft;
        try{const raw=localStorage.getItem(key);if(!raw)return false;draft=JSON.parse(raw);}catch{clear();return false;}
        if(!draft||draft.version!==version||!Number.isFinite(draft.expiresAt)||draft.expiresAt<Date.now()||!draft.values||typeof draft.values.email!=='string'){clear();return false;}
        restoring=true;
        try{
            const requestedPack=new URLSearchParams(window.location.search).get('pack');
            const explicitPack=typeof normalizePackId==='function'?normalizePackId(requestedPack):requestedPack;
            for(const name of radioNames){
                if(name==='pack'&&explicitPack&&Array.from(document.querySelectorAll('input[name="pack"]')).some(input=>input.value===explicitPack))continue;
                const value=draft.radios?.[name];
                if(typeof value!=='string'||value.length>120)continue;
                for(const input of document.querySelectorAll(`input[name="${name}"]`))input.checked=input.value===value;
            }
            for(const id of ids){
                const input=field(id),value=draft.values[id];if(!input)continue;
                if(input.type==='checkbox')input.checked=value===true&&(id!=='cgv'||draft.termsVersion===termsVersion);
                else if(typeof value==='string' && (value !== '' || !defaultedSelects.has(id)))input.value=value.slice(0,input.maxLength>0?input.maxLength:600);
            }
            // A password never enters localStorage or a resume URL.
            if(field('motdepasse'))field('motdepasse').value='';
            complete=true;persisted=true;
            if(typeof checkAge==='function')checkAge();
            if(typeof syncFreeCodeRegistration==='function')syncFreeCodeRegistration();
            if(typeof updateSummary==='function')updateSummary();
            if(typeof toggleTransmissionTypeSection==='function')toggleTransmissionTypeSection();
            if(typeof toggleHeuresConduiteConfig==='function')toggleHeuresConduiteConfig();
            showRegistrationStep(2);showNotice();field('registrationResumeNotice').hidden=false;
            return true;
        }finally{restoring=false;}
    }
    async function ensurePassword(){
        const original=field('motdepasse');if(admin()||original?.value)return true;
        if(!complete)return false;
        if(passwordPrompt)return passwordPrompt;
        passwordPrompt=new Promise(resolve=>{
            const dialog=document.createElement('dialog');dialog.className='registration-password-dialog';
            dialog.setAttribute('aria-labelledby','registrationResumePasswordTitle');
            dialog.innerHTML='<form><h2 id="registrationResumePasswordTitle">Ton mot de passe</h2><p>Pour protéger tes informations, ton mot de passe n’a pas été conservé sur cet appareil. Saisis-le pour finaliser ton inscription.</p><label for="registrationResumePassword">Mot de passe</label><input id="registrationResumePassword" type="password" autocomplete="new-password" minlength="8" maxlength="128" required><div class="form-actions"><button type="button" class="btn-secondary" data-cancel>Retour</button><button type="submit" class="btn-primary">Continuer</button></div></form>';
            document.body.append(dialog);const input=dialog.querySelector('input');
            let finished=false;
            const finish=accepted=>{if(finished)return;finished=true;if(accepted)original.value=input.value;input.value='';dialog.close();dialog.remove();resolve(accepted);};
            dialog.querySelector('form').addEventListener('submit',event=>{event.preventDefault();if(input.reportValidity())finish(true);});
            dialog.querySelector('[data-cancel]').addEventListener('click',()=>finish(false));
            dialog.addEventListener('cancel',event=>{event.preventDefault();finish(false);});
            dialog.showModal();input.focus();
        });
        try{return await passwordPrompt;}finally{passwordPrompt=null;}
    }
    window.registrationDraft={clear,save,restore,completeInformation,onStepChange,ensurePassword};
    document.addEventListener('DOMContentLoaded',()=>{
        if(admin())return;
        restore();
        const form=field('inscriptionForm');form?.addEventListener('input',save);form?.addEventListener('change',save);
        document.querySelector('[data-toggle-registration-password]')?.addEventListener('click',event=>{
            const input=field('motdepasse'),button=event.currentTarget,visible=input.type==='password';
            input.type=visible?'text':'password';button.setAttribute('aria-pressed',String(visible));button.setAttribute('aria-label',visible?'Masquer le mot de passe':'Afficher le mot de passe');
        });
    });
    window.addEventListener('pagehide',()=>{save();if(field('motdepasse'))field('motdepasse').value='';});
})();
