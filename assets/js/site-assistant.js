(() => {
    const S=window.BreteuilAssistantSearch;
    const dialog=document.createElement('dialog');
    dialog.id='breteuil-assistant';dialog.setAttribute('aria-labelledby','ba-title');
    dialog.innerHTML=`<header><span class="ba-avatar" aria-hidden="true">B</span><div><strong id="ba-title">Auto-école Breteuil</strong><small>Ton assistant · réponses du site</small></div><button type="button" data-close aria-label="Fermer le chat">×</button></header>
    <div class="ba-scroll"><div class="ba-messages" role="log" aria-label="Conversation avec l’assistant" aria-live="polite" aria-relevant="additions"></div>
    <form class="ba-callback" hidden><h2>Être recontacté</h2><p>Un conseiller prendra le relais pour répondre à ta demande.</p>
    <label>Prénom<input name="prenom" autocomplete="given-name" maxlength="100" required></label><label>Nom<input name="nom" autocomplete="family-name" maxlength="100" required></label>
    <label>Téléphone<input name="telephone" type="tel" autocomplete="tel" maxlength="30" required></label><label>E-mail<input name="email" type="email" autocomplete="email" maxlength="254" required></label>
    <label>Quand te rappeler ?<input name="callback_slot" maxlength="120" placeholder="Ex. en semaine après 17 h" required></label>
    <label>Sujet<select name="subject"><option value="Assistant du site — demande à traiter">Autre question</option><option value="Inscription">Inscription</option><option value="Tarifs">Tarifs</option><option value="CPF ou financement">CPF ou financement</option></select></label>
    <label>Ta demande<textarea name="message" maxlength="1200" rows="3" required></textarea></label>
    <label class="ba-followup-opt-in"><input type="checkbox" name="prospect_offer_consent" value="true" disabled><span>J’accepte de recevoir des offres commerciales.</span></label>
    <label class="ba-followup-opt-in"><input type="checkbox" name="form_terms_accepted" value="true" required><span>J’ai lu et j’accepte les <a href="cgv.html" target="_blank" rel="noopener">CGV</a> et la <a href="confidentialite.html#droits" target="_blank" rel="noopener">politique de confidentialité des données</a>.</span></label>
    <p class="ba-privacy">Tes coordonnées servent à traiter ta demande. <a href="/confidentialite.html#droits">Utilisation de tes données et droits</a>. Ne communique pas de mot de passe ni de coordonnées bancaires.</p>
    <button type="submit">Envoyer ma demande</button><p class="ba-send-status" role="status"></p></form></div>
    <footer><button type="button" class="ba-advisor" data-advisor>Être recontacté par un conseiller</button>
    <form class="ba-compose"><label class="ba-sr-only" for="ba-question">Ton message</label><textarea id="ba-question" rows="1" maxlength="500" placeholder="Écris ton message…" required></textarea><button type="submit" aria-label="Envoyer le message">➤</button></form>
    <small>Assistant gratuit, sans IA générative.</small></footer>`;
    document.body.appendChild(dialog);
    const log=dialog.querySelector('.ba-messages'),scroller=dialog.querySelector('.ba-scroll'),form=dialog.querySelector('.ba-compose'),input=dialog.querySelector('#ba-question'),callback=dialog.querySelector('.ba-callback');
    const subject=callback.querySelector('[name="subject"]'),offerConsent=callback.querySelector('[name="prospect_offer_consent"]');
    function updateOfferConsent(){
        offerConsent.disabled=!['Inscription','Tarifs','CPF ou financement'].includes(subject.value);
        if(offerConsent.disabled)offerConsent.checked=false;
    }
    subject.addEventListener('change',updateOfferConsent);
    let knowledge,context={},generation=0,busy=false,sending=false,needsFeedback=false,closeAsked=false,lastQuestion='',personalToken=null;
    function node(tag,text,parent){const el=document.createElement(tag);el.textContent=text;parent.appendChild(el);return el;}
    function scroll(){scroller.scrollTop=scroller.scrollHeight;}
    function message(text,role='assistant'){
        const item=node('div','',log);item.className=`ba-message ba-${role}`;item.setAttribute('aria-label',role==='user'?'Toi':'Auto-école Breteuil');
        node('p',text,item);scroll();return item;
    }
    function choices(item,values){const row=node('div','',item);row.className='ba-choices';values.forEach(value=>{const b=node('button',value,row);b.type='button';b.onclick=()=>send(value);});}
    function clarifyNeed(){
        needsFeedback=false;closeAsked=false;context={...context,clarify:true};
        log.querySelectorAll('.ba-resolution').forEach(el=>el.remove());
        message('D’accord, reprenons. Qu’est-ce qui te manque dans ma réponse ? Dis-moi ce que tu souhaites savoir ou ce qui n’est pas clair, je t’écoute.');
        input.focus();scroll();
    }
    function feedback(item){needsFeedback=true;node('small','Est-ce que cela répond à ta question ?',item);const row=node('div','',item);row.className='ba-choices ba-resolution';
        const yes=node('button','Oui, merci',row),no=node('button','Pas encore',row);yes.type=no.type='button';
        yes.onclick=()=>{if(busy)return;message('Oui, merci','user');message('Avec plaisir ! Si tu as une autre question, je suis là.');needsFeedback=false;row.remove();if(closeAsked)close();};
        no.onclick=()=>{if(busy)return;message('Pas encore','user');clarifyNeed();};
    }
    function show(reply,item){
        item.querySelector('p').textContent=reply.text;
        for(const source of reply.links||[]){const a=node('a',source.text,item);a.href=source.url;}
        if(reply.choices?.length)choices(item,reply.choices);
        if(reply.advisor){const b=node('button','Être recontacté par un conseiller',item);b.type='button';b.onclick=advisor;}
        if(reply.feedback)feedback(item);scroll();
    }
    async function data(){if(!knowledge)knowledge=fetch('/assets/data/site-assistant.json',{cache:'no-cache',signal:AbortSignal.timeout(10000)}).then(r=>{if(!r.ok)throw Error();return r.json();}).catch(e=>{knowledge=null;throw e;});return knowledge;}
    function token(){if(window.authSession)return window.authSession.getToken();try{return localStorage.getItem('ae_access_token')||sessionStorage.getItem('ae_access_token')||'';}catch{return '';}}
    async function student(){
        const auth=token();
        if(!auth)return{text:'Connecte-toi à ton espace élève pour que je puisse consulter ton dossier.',links:[{text:'Me connecter',url:'/connexion.html?redirect=espace-eleve.html'}],feedback:true};
        const r=await fetch('/.netlify/functions/assistant-student',{headers:{Authorization:`Bearer ${auth}`},cache:'no-store',signal:AbortSignal.timeout(15000)});const p=await r.json();
        if(auth!==token())throw Error();if(!r.ok||!p.ok)return{text:'Je ne peux pas consulter ton dossier actuellement. Vérifie ta connexion ou demande un rappel.',links:[{text:'Mon espace élève',url:'/espace-eleve.html'}],advisor:true};
        personalToken=auth;
        const match=/^tarif-(.+)-(\d+)$/.exec(p.pack||'');
        const pack=match?`${S.packLabel(match[1])}, ${match[2]} cours`:p.pack||'à confirmer avec l’agence';
        let text=`${p.firstName?`${p.firstName}, voici`:'Voici'} les informations de ton dossier.\nForfait : ${pack}.\n`;
        text+=p.remaining===null?'Ton solde doit être confirmé par l’agence.':`Disponible à réserver : ${p.remaining} ${p.unit}.`;
        if(p.next){const n=p.next;const date=new Date(`${n.date}T12:00:00`).toLocaleDateString('fr-FR',{day:'numeric',month:'long'});text+=`\nProchain cours : ${date}, de ${n.start} à ${n.end}, avec ${n.instructor}.`;}
        else text+='\nAucun prochain cours trouvé.';
        return{text,links:[{text:'Ouvrir mon espace élève',url:'/espace-eleve.html#tab-sessions'}],feedback:true};
    }
    async function send(value){
        const text=String(value||'').trim();if(!text||busy)return;
        if(personalToken && personalToken!==token())reset();
        if(needsFeedback && /^(oui|oui merci|merci|non|pas encore)[ !.]*$/.test(S.normalize(text))){
            message(text,'user');input.value='';log.querySelectorAll('.ba-resolution').forEach(el=>el.remove());
            if(/^(oui|merci)/.test(S.normalize(text))){needsFeedback=false;message('Avec plaisir ! Je reste disponible si tu as une autre question.');if(closeAsked)close();}
            else{clarifyNeed();}
            return;
        }
        log.querySelectorAll('.ba-resolution').forEach(el=>el.remove());needsFeedback=false;
        lastQuestion=text;input.value='';closeAsked=false;message(text,'user');
        const item=message('Un instant…');const current=generation;busy=true;form.querySelector('button').disabled=true;
        try{
            let reply=S.reply(await data(),text,context);context=reply.context||{};
            if(reply.student)reply=await student();
            if(current!==generation||!dialog.open)return;
            show(reply,item);
        }catch{if(current===generation&&dialog.open)show({text:'Je n’arrive pas à accéder à cette information pour le moment. Un conseiller peut t’aider.',advisor:true},item);}
        finally{if(current===generation){busy=false;form.querySelector('button').disabled=false;input.focus();scroll();}}
    }
    function advisor(){callback.hidden=false;if(!callback.elements.message.value)callback.elements.message.value=lastQuestion;scroll();callback.elements.prenom.focus();}
    function reset(){generation++;log.replaceChildren();context={};personalToken=null;needsFeedback=false;closeAsked=false;busy=false;lastQuestion='';input.value='';form.querySelector('button').disabled=false;
        if(!sending){callback.reset();callback.querySelectorAll('input,textarea,select,button').forEach(el=>el.disabled=false);updateOfferConsent();callback.querySelector('.ba-send-status').textContent='';callback.hidden=true;}
    }
    function welcome(){const item=message('Bonjour 👋 Je suis l’assistant de l’Auto-école Breteuil. Comment puis-je t’aider ?');choices(item,['Je veux passer le permis','J’ai une question']);}
    function close(){dialog.close();reset();document.getElementById('breteuil-help')?.focus();}
    function requestClose(){
        if(sending){scroll();return;}
        if(needsFeedback&&!closeAsked){closeAsked=true;const item=message('Avant de terminer, as-tu obtenu la réponse à ta demande ?');feedback(item);const skip=node('button','Fermer le chat',item);skip.type='button';skip.onclick=close;scroll();return;}
        close();
    }
    form.onsubmit=e=>{e.preventDefault();send(input.value);};
    input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();send(input.value);}});
    dialog.querySelector('[data-close]').onclick=requestClose;dialog.querySelector('[data-advisor]').onclick=advisor;
    dialog.addEventListener('cancel',e=>{e.preventDefault();requestClose();});
    callback.onsubmit=async e=>{
        e.preventDefault();if(sending)return;sending=true;const button=callback.querySelector('[type=submit]'),status=callback.querySelector('.ba-send-status');button.disabled=true;status.textContent='Envoi de ta demande…';
        try{
            const body=Object.fromEntries(new FormData(callback));body.source='site-assistant';
            body.prospect_followup_consent=false;
            body.prospect_offer_consent=offerConsent.checked===true&&!offerConsent.disabled;
            body.form_terms_accepted=callback.querySelector('[name="form_terms_accepted"]')?.checked===true;
            body.form_consent_version='breteuil-public-consent-v1-20261117';
            const r=await fetch('/.netlify/functions/advisor-contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(25000)});const result=await r.json();if(!r.ok||!result.ok)throw Error();
            status.textContent='Ta demande est enregistrée et reste à traiter par un conseiller. Il te recontactera pour répondre à ta question.';needsFeedback=false;callback.querySelectorAll('input,textarea,select,button').forEach(el=>el.disabled=true);
        }catch{status.textContent='Je ne peux pas confirmer l’enregistrement. Pour vérifier ta demande, appelle le 04 91 53 36 98.';button.disabled=false;}
        finally{sending=false;scroll();}
    };
    window.addEventListener('storage',e=>{if(e.key==='ae_access_token'||e.key==='ae_user'||e.key===null){reset();if(dialog.open)welcome();}});
    window.BreteuilAssistant={open(){if(!dialog.open){dialog.showModal();if(!log.children.length)welcome();input.focus();}}};
})();
