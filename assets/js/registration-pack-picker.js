(function(){
    'use strict';
    const names={manual:'Boîte manuelle',auto:'Boîte automatique',standard:'Formation standard',aac:'Conduite accompagnée',supervisee:'Conduite supervisée',chill:'Flexible (Chill)',premium:'Premium',accelere:'Accélérée'};
    let root,details,linked=false,confirmed=false,selecting=false;
    let state={gearbox:null,training:null,family:null,count:null};
    const previewCounts=new Map();
    const field=id=>document.getElementById(id);
    const escaped=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const selected=()=>document.querySelector('input[name="pack"]:checked');
    const money=amount=>new Intl.NumberFormat('fr-FR',{style:'currency',currency:'EUR',maximumFractionDigits:2,minimumFractionDigits:0}).format(amount);
    function classify(id){
        const match=/^tarif-(chill|premium|accelere|aac|supervisee)(-auto)?-(\d+)$/.exec(id||'');
        return match?{gearbox:match[2]?'auto':'manual',training:['aac','supervisee'].includes(match[1])?match[1]:'standard',family:match[1],count:Number(match[3])}:null;
    }
    function variants(family=state.family){
        return inscriptionPackCatalog.filter(pack=>{const item=classify(pack.id);return item&&item.gearbox===state.gearbox&&item.training===state.training&&item.family===family;});
    }
    function sync(){
        selecting=true;
        try{selected()?.dispatchEvent(new Event('change',{bubbles:true}));
            if(typeof syncFreeCodeRegistration==='function')syncFreeCodeRegistration();
            if(typeof updateSummary==='function')updateSummary();
        }finally{selecting=false;}
    }
    function save(){
        for(const [key,id]of [['gearbox','registrationPickerTransmission'],['training','registrationPickerFormation'],['family','registrationPickerFamily']])if(field(id))field(id).value=state[key]||'';
        window.registrationDraft?.save();
    }
    function clearSelection(){document.querySelectorAll('input[name="pack"]').forEach(input=>{input.checked=false;});confirmed=false;}
    function updateScrollClearance(){
        if(!root)return;
        let bottom=0;
        for(const element of document.querySelectorAll('#navbar,#seasonal-offer-banner,header')){
            const box=element.getBoundingClientRect?.(),position=window.getComputedStyle?.(element)?.position;
            if(box&&['fixed','sticky'].includes(position)&&box.top<160&&box.width>(window.innerWidth||0)*.8)bottom=Math.max(bottom,box.bottom);
        }
        root.style.setProperty('--registration-sticky-clearance',Math.max(120,Math.ceil(bottom)+12)+'px');
    }
    function scrollToChoice(target=root){updateScrollClearance();target?.scrollIntoView?.({block:'start',behavior:'instant'});}
    function choiceIllustration(value){
        const pictures={
            manual:'<path d="M22 27v27m18-27v27m18-27v27M22 40h36" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round"/><g fill="currentColor" text-anchor="middle" font-size="15" font-weight="700"><text x="22" y="20">1</text><text x="40" y="20">3</text><text x="58" y="20">5</text><text x="22" y="71">2</text><text x="40" y="71">4</text><text x="58" y="71">R</text></g><circle cx="40" cy="40" r="6" fill="#f00078"/>',
            auto:'<rect x="17" y="5" width="46" height="70" rx="15" fill="#fff" stroke="currentColor" stroke-width="2"/><path d="M48 17v46" stroke="#b6bbc4" stroke-width="3" stroke-linecap="round"/><g fill="currentColor" font-size="14" font-weight="700" text-anchor="middle"><text x="34" y="22">P</text><text x="34" y="38">R</text><text x="34" y="54">N</text></g><circle cx="34" cy="65" r="10" fill="#f00078"/><text x="34" y="70" fill="#fff" text-anchor="middle" font-size="14" font-weight="700">D</text><path d="m44 59 4 5 4-5" fill="none" stroke="#f00078" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
            code:'<path d="M13 20c10-4 18-3 27 3 9-6 17-7 27-3v40c-10-4-18-3-27 3-9-6-17-7-27-3Z" fill="#fff" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/><path d="M40 23v40M21 32l11 2m-11 8 11 2" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="57" cy="50" r="15" fill="#148544"/><path d="m50 50 5 5 9-10" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>',
            standard:'<circle cx="40" cy="40" r="26" fill="#fff" stroke="currentColor" stroke-width="4"/><circle cx="40" cy="40" r="8" fill="#f00078"/><path d="M15 35h17m16 0h17M40 48v17" fill="none" stroke="currentColor" stroke-width="4"/>',
            accompanied:'<circle cx="24" cy="20" r="10" fill="#fff" stroke="currentColor" stroke-width="3"/><path d="M8 62V47c0-9 7-15 16-15 6 0 11 3 14 8" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/><circle cx="55" cy="29" r="9" fill="#fff" stroke="currentColor" stroke-width="3"/><path d="M40 68V54a15 15 0 0 1 30 0v14" fill="#fff" stroke="currentColor" stroke-width="3.5" stroke-linecap="round"/><circle cx="55" cy="61" r="10" fill="#fff" stroke="#f00078" stroke-width="3.5"/><circle cx="55" cy="61" r="2" fill="#f00078"/><path d="m47 56 6 4m10-4-6 4m-2 3v8" fill="none" stroke="#f00078" stroke-width="2.5" stroke-linecap="round"/>'
        };
        const picture=pictures[value]||(['aac','supervisee'].includes(value)?pictures.accompanied:'');
        return picture?`<span class="registration-choice-illustration" aria-hidden="true"><svg viewBox="0 0 80 80" width="80" height="80" focusable="false">${picture}</svg></span>`:'';
    }
    function choice(kind,value,title,copy=''){
        const heading=value==='code'?'Code <span class="registration-code-offered">offert</span>':escaped(title);
        return `<button type="button" class="registration-choice" data-picker-kind="${kind}" data-picker-value="${value}">${choiceIllustration(value)}<span class="registration-choice-text"><strong>${heading}</strong>${copy?`<span class="registration-choice-copy">${escaped(copy)}</span>`:''}</span><span class="registration-choice-arrow" aria-hidden="true">→</span></button>`;
    }
    function breadcrumbs(){
        const items=[['gearbox',state.gearbox],['training',state.training]].filter(([,value])=>value);
        return items.length?`<nav class="registration-pack-crumbs" aria-label="Tes choix de formation">${items.map(([kind,value])=>`<button type="button" data-picker-back="${kind}">${escaped(names[value])}<span aria-hidden="true"> · Modifier</span></button>`).join('')}</nav>`:'';
    }
    function previewPack(family){
        const packs=variants(family),count=previewCounts.get(state.gearbox+':'+family)||((state.family===family&&state.count)?state.count:state.gearbox==='auto'?13:20);
        return packs.find(pack=>pack.hours===count)||packs[packs.length-1];
    }
    function tariffFeatures(pack, content) {
        const list = document.createElement('ul');
        list.className = 'features-list';
        list.innerHTML = content?.features.replaceAll('{{courses}}', String(pack.hours))
            || pack.items.map(text => `<li><i class="fas fa-check-circle" aria-hidden="true"></i>${escaped(text)}</li>`).join('');
        for (const item of list.children) {
            const icon = item.firstElementChild;
            const label = document.createElement('span');
            label.className = 'registration-pack-detail-label';
            for (const node of [...item.childNodes]) {
                if (node !== icon) label.append(node);
            }
            item.append(label);
        }
        return list.outerHTML;
    }
    function tariffCard(pack,{fixed=false,amount=packPrices[pack.id]}={}){
        const item=classify(pack.id),content=window.BreteuilRegistrationTariffContent?.[item.family+'-'+item.gearbox];
        const packs=fixed?[pack]:variants(item.family);
        const reference=inscriptionPublicPrices[pack.id]||0;
        const title=(content?.title||pack.title).replace(/ boîte (?:automatique|manuelle)$/i,'');
        let highlight = '';
        if (item.family === 'premium') {
            highlight = `<p class="premium-exam-preview"><strong class="premium-exam-label">${escaped(content?.highlight || "Date de convocation à l'examen sous 30 jours")}</strong></p>`;
        } else if (item.family !== 'accelere') {
            highlight = `<p class="card-highlight">${escaped(content?.highlight || names[item.family])}</p>`;
        }
        const choices=packs.map(option=>`${fixed?'<div':`<button type="button" data-picker-course="${option.id}" aria-pressed="${option.id===pack.id}"`} class="hour-option${option.id===pack.id?' selected':''}"><span class="hour-number">${option.hours}</span><span class="hour-label">cours</span>${fixed?'</div>':'</button>'}`).join('');
        return `<article class="pricing-card${item.family==='premium'?' popular':''}" data-registration-family="${item.family}" data-registration-pack="${pack.id}" data-mobile-pack-ready="true"${fixed?` data-confirmed-pack="${pack.id}"`:''}>
            <div class="card-header"><h3>${escaped(title)} <span class="registration-pack-transmission">${names[item.gearbox]}</span></h3>${content?.vehicle||''}${highlight}</div>
            <div class="hours-selector${fixed?' hours-summary':''}" style="grid-template-columns:repeat(${packs.length},minmax(0,1fr))" aria-label="Nombre de cours · ${escaped(title)}">${choices}</div>
            <div class="price-display" data-registration-price="${pack.id}" data-registration-amount="${amount}">${reference>amount?`<div class="price-top-row"><strong class="price-label">Tarif du pack</strong><div class="price-right"><span>Prix public </span><del class="old-price">${money(reference)}</del></div></div>`:''}<div class="price">${new Intl.NumberFormat('fr-FR',{maximumFractionDigits:2}).format(amount)}<span class="price-asterisk">€</span></div><p class="registration-card-tax">Prix total TTC</p></div>
            <ul class="registration-pack-essentials"><li><i class="fas fa-check-circle" aria-hidden="true"></i><span class="cours-count">${pack.hours}</span> cours de conduite <span class="registration-course-duration">· 45 min</span></li><li><i class="fas fa-check-circle" aria-hidden="true"></i>Évaluation initiale</li><li><i class="fas fa-check-circle" aria-hidden="true"></i>Formation au Code</li></ul>
            <div class="registration-pack-tariff-features"><p class="features-title">Contenu du pack :</p>${tariffFeatures(pack, content)}</div>
            <button type="button" class="registration-pack-content" data-picker-details="${pack.id}">Tout le contenu du pack <span aria-hidden="true">＋</span></button>
            ${fixed?`<button type="button" class="registration-picker-change" data-picker-change>Choisir un autre forfait</button>`:`<button type="button" class="btn btn-primary card-cta" data-picker-pack="${pack.id}">Choisir ce forfait</button>`}
        </article>`;
    }
    function tariffGrid(packs,{fixed=false,amount}={}){
        return `<div id="packs" class="registration-tariff-cards eco-page"><div id="packs-${state.gearbox}" class="eco-packs registration-tariff-grid${packs.length===1?' registration-tariff-single':''}">${packs.map(pack=>tariffCard(pack,{fixed,...(amount===undefined?{}:{amount})})).join('')}</div></div>`;
    }
    function enhancePrices(scope=root){
        for(const display of scope.querySelectorAll('[data-registration-price]')){
            const pack=inscriptionPackCatalog.find(item=>item.id===display.dataset.registrationPrice);
            if(!pack)continue;
            const amount=Number(display.dataset.registrationAmount),regular=regularPricesOfDiscountedPacks.get(pack.id)??pack.price;
            const offer=window.BreteuilSeasonalOffer?.getPriceCents(pack.id)!=null?window.BreteuilSeasonalOffer.getOffer?.():null;
            const seasonalDiscount=Boolean(offer)&&amount<regular;
            window.BreteuilPackDiscounts?.render(display,amount,seasonalDiscount?regular:inscriptionPublicPrices[pack.id]||0,offer,seasonalDiscount?'Tarif habituel':'Prix public');
            const offerLabel=display.querySelector('.seasonal-price-line>strong');if(offerLabel)offerLabel.textContent='Offre';
            const referenceLabel=display.querySelector('.seasonal-price-comparison>span:first-child');if(referenceLabel)referenceLabel.textContent='Avant';
            const publicReference=display.querySelector('.price-right>span:first-child');if(publicReference)publicReference.textContent='Avant';
            window.BreteuilSeasonalOffer?.renderPackDecoration?.(display.closest('.pricing-card'),offer?.id);
        }
    }
    function showPackDetails(id){
        const card=[...root.querySelectorAll('[data-registration-pack]')].find(card=>card.dataset.registrationPack===id);
        if(!card)return;
        const content=card.querySelector('.registration-pack-tariff-features .features-list').cloneNode(true);
        for(const tip of content.querySelectorAll('.info-tooltip')){
            const text=tip.querySelector('.tooltip-text')?.textContent||'';
            if(/préparation.*45|45.*conduite/i.test(text)){tip.remove();continue;}
            const note=document.createElement('small');note.className='registration-pack-detail-note';note.textContent=text;tip.replaceWith(note);
        }
        const title=card.querySelector('h3').firstChild.textContent.trim(),transmission=card.querySelector('.registration-pack-transmission').textContent;
        let modal=field('registrationTariffDetails');
        if(!modal){modal=document.createElement('dialog');modal.id='registrationTariffDetails';modal.setAttribute('aria-labelledby','registrationTariffDetailsTitle');document.body.append(modal);modal.addEventListener('click',event=>{if(event.target.closest('[data-close-pack-details]')||event.target===modal)modal.close();});}
        modal.innerHTML=`<div class="registration-pack-dialog-head"><div><h2 id="registrationTariffDetailsTitle">${escaped(title)}</h2><p class="registration-pack-dialog-subtitle">${escaped(transmission)}</p></div><button type="button" data-close-pack-details aria-label="Fermer le contenu du pack">×</button></div><div class="registration-pack-dialog-body"><p class="registration-pack-dialog-intro">Chaque cours comprend 45 minutes de conduite et 15 minutes de préparation en ligne.</p><div class="registration-tariff-cards eco-page">${content.outerHTML}</div></div><div class="registration-pack-dialog-footer"><button type="button" class="registration-pack-dialog-back" data-close-pack-details>Revenir aux forfaits</button></div>`;
        modal.showModal();
    }
    function summary(){
        const input=selected();if(!input)return '';
        const pack=inscriptionPackCatalog.find(item=>item.id===input.value);
        let purchase;
        try{purchase=getSelectedPurchaseDetails();}catch(error){return `<p class="registration-picker-error">${escaped(error.message)}</p><button type="button" class="registration-picker-change" data-picker-change>Choisir un autre forfait</button>`;}
        if(classify(input.value))return tariffGrid([pack],{fixed:true,amount:purchase.amountEuros})+(linked?`<label class="registration-pack-confirm"><input type="checkbox" id="registrationLinkedPackConfirm" ${confirmed?'checked':''}><span>Je confirme que c’est bien ce forfait.</span></label>`:'');
        const caption=pack?.title||purchase.packLabel||'Ton forfait';
        const duration=input.value==='code'?'Code en ligne, sans cours de conduite':input.value==='am'?`${purchase.hours} heures de formation`:
            purchase.hours>0?`${purchase.hours} cours de conduite de 45 minutes`:'Prestation à la carte';
        const amount=input.value==='code'?'Offert':money(purchase.amountEuros);
        const included=(pack?.items||[]).filter(item=>item!==`${purchase.hours} cours de conduite`&&!/^Boîte (manuelle|automatique)$/.test(item));
        return `<article class="registration-chosen-pack" data-confirmed-pack="${escaped(input.value)}"><p class="registration-picker-eyebrow">${linked?'Le forfait que tu as choisi':'Ton forfait'}</p><h3>${escaped(caption)}</h3><p class="registration-chosen-duration">${escaped(duration)}</p>${purchase.hours>0&&input.value!=='am'?`<p>${purchase.transmission==='auto'?'Boîte automatique':'Boîte manuelle'}</p>`:''}${included.length?`<ul>${included.map(item=>`<li>${escaped(item)}</li>`).join('')}</ul>`:''}<div class="registration-chosen-total"><span>Prix total TTC</span><strong>${escaped(amount)}</strong></div>${linked?`<label class="registration-pack-confirm"><input type="checkbox" id="registrationLinkedPackConfirm" ${confirmed?'checked':''}><span>Je confirme que c’est bien ce forfait.</span></label>`:''}<button type="button" class="registration-picker-change" data-picker-change>Choisir un autre forfait</button></article>`;
    }
    function ready(){return Boolean(selected())&&(!linked||confirmed);}
    function render(){
        if(!root)return;
        let content;
        if(linked||selected())content=`<h2>${linked?'Confirme ton forfait':'Ton choix de formation'}</h2>${summary()}`;
        else if(!state.gearbox)content=`<h2>Choisis ta formation</h2><div class="registration-choices">${choice('gearbox','manual','Boîte manuelle','3 pédales · Tu passes les vitesses')}${choice('gearbox','auto','Boîte automatique','2 pédales · Les vitesses passent seules')}${choice('code','code','Code offert','Code en ligne, sans cours de conduite')}</div>`;
        else if(!state.training)content=`${breadcrumbs()}<h2>Quelle formation veux-tu suivre ?</h2><div class="registration-choices">${choice('training','standard','Formation standard','Tu apprends à conduire avec ton moniteur')}${choice('training','aac','Conduite accompagnée (dès 15 ans)','Avec un accompagnateur, avant le permis')}${choice('training','supervisee','Conduite supervisée (dès 18 ans)','Avec un accompagnateur, pour compléter ta formation')}</div>`;
        else content=`${breadcrumbs()}<h2>${state.training==='standard'?'Choisis ton forfait':names[state.training]}</h2><p class="registration-picker-duration">Chaque cours comprend 45 minutes de conduite et 15 minutes de préparation en ligne.</p>${tariffGrid((state.training==='standard'?['chill','premium','accelere']:[state.training]).map(previewPack).filter(Boolean))}`;
        root.innerHTML=content+'<p id="registrationPickerFeedback" class="registration-picker-error" role="alert" hidden></p>';
        details.hidden=!ready();document.body.dataset.registrationPackReady=String(ready());
        document.body.classList.toggle('registration-choosing-tariffs',!linked&&!selected()&&Boolean(state.training));
        enhancePrices();
    }
    function choose(kind,value){
        if(kind==='code'&&value==='code'){
            clearSelection();state={gearbox:null,training:null,family:null,count:null};
            const input=field('pack-code');if(!input)return;
            input.checked=true;sync();save();render();scrollToChoice();return;
        }
        clearSelection();
        if(kind==='gearbox'&&['manual','auto'].includes(value))state={gearbox:value,training:null,family:null,count:null};
        else if(kind==='training'&&['standard','aac','supervisee'].includes(value))state={...state,training:value,family:value==='standard'?null:value,count:null};
        else if(kind==='family'&&['chill','premium','accelere'].includes(value)&&state.training==='standard')state={...state,family:value,count:null};
        else return;
        sync();save();render();scrollToChoice(kind==='training'?root.querySelector('.pricing-card'):root);
    }
    function changePack(){
        linked=false;confirmed=false;preselectedRegistrationPack=false;clearSelection();previewCounts.clear();state={gearbox:null,training:null,family:null,count:null};
        try{const url=new URL(window.location.href);for(const key of ['pack','price','hours','transmission','expressRequest','expressToken'])url.searchParams.delete(key);window.history.replaceState({},'',url.pathname+url.search+url.hash);}catch{}
        sync();save();render();scrollToChoice();
    }
    function validate(){
        if(!root)return true;if(ready())return true;
        const error=field('registrationPickerFeedback');error.hidden=false;
        error.textContent=linked?'Confirme le forfait choisi pour continuer.':'Choisis ta boîte, ta formation et le nombre de cours pour continuer.';
        (field('registrationLinkedPackConfirm')||root.querySelector('button'))?.focus();return false;
    }
    function mount(){
        if(root||window.adminInscriptionMode)return;
        const offer=field('registrationOfferFields');if(!offer)return;
        root=document.createElement('section');root.id='registrationGuidedPackPicker';root.setAttribute('aria-label','Choix du forfait');
        details=document.createElement('div');details.id='registrationPackDetails';
        for(const child of [...offer.children])if(child.id!=='registrationPackPickerTitle'&&!child.matches('.pack-selection,[data-registration-picker-state]'))details.append(child);
        offer.prepend(root);offer.append(details);document.body.classList.add('registration-guided-packs');
        const params=new URLSearchParams(window.location.search),explicit=normalizePackId(params.get('pack'));
        linked=Boolean(explicit&&selected()?.value===explicit);
        const resumed=Boolean(field('registrationResumeNotice'));
        if(!linked&&!resumed)clearSelection();
        const known=classify(selected()?.value);
        if(known)state=known;
        else if(resumed&&selected())linked=true;
        else{
            const gearbox=field('registrationPickerTransmission')?.value,training=field('registrationPickerFormation')?.value,family=field('registrationPickerFamily')?.value;
            if(['manual','auto'].includes(gearbox))state.gearbox=gearbox;
            if(state.gearbox&&['standard','aac','supervisee'].includes(training))state.training=training;
            if(state.training&&['chill','premium','accelere','aac','supervisee'].includes(family))state.family=state.training==='standard'&&['chill','premium','accelere'].includes(family)?family:state.training!=='standard'?state.training:null;
        }
        root.addEventListener('click',event=>{
            const button=event.target.closest('button');if(!button||!root.contains(button))return;
            if(button.dataset.pickerDetails){showPackDetails(button.dataset.pickerDetails);return;}
            if(button.hasAttribute('data-picker-change')){changePack();return;}
            if(button.dataset.pickerBack){
                const key=button.dataset.pickerBack;clearSelection();
                if(key==='gearbox')state={gearbox:null,training:null,family:null,count:null};
                else if(key==='training')state={...state,training:null,family:null,count:null};
                else state={...state,family:null,count:null};
                sync();save();render();scrollToChoice();return;
            }
            const course=button.dataset.pickerCourse;
            if(course){
                const item=classify(course),pack=item&&variants(item.family).find(option=>option.id===course);if(!pack)return;
                previewCounts.set(item.gearbox+':'+item.family,item.count);state={...state,family:item.family,count:item.count};
                const holder=document.createElement('div');holder.innerHTML=tariffCard(pack);
                const card=holder.firstElementChild;button.closest('.pricing-card').replaceWith(card);enhancePrices(card);save();
                card.querySelector(`[data-picker-course="${course}"]`)?.focus({preventScroll:true});return;
            }
            const id=button.dataset.pickerPack;
            if(id){const item=classify(id),pack=item&&variants(item.family).find(option=>option.id===id);if(!pack)return;field('pack-'+id).checked=true;state=item;sync();save();render();scrollToChoice(root.querySelector('.pricing-card')||root);return;}
            choose(button.dataset.pickerKind,button.dataset.pickerValue);
        });
        root.addEventListener('change',event=>{if(event.target.id==='registrationLinkedPackConfirm'){confirmed=event.target.checked;details.hidden=!ready();document.body.dataset.registrationPackReady=String(ready());field('registrationPickerFeedback').hidden=true;}});
        document.getElementById('inscriptionForm').addEventListener('change',event=>{
            if(selecting||event.target.name!=='pack')return;
            const next=classify(selected()?.value);if(next)state=next;confirmed=false;save();render();
        });
        render();
        window.addEventListener?.('resize',updateScrollClearance,{passive:true});
    }
    window.registrationPackPicker={mount,validate,refresh:render,onStepChange:step=>{if(step===2)render();},getState:()=>({...state,linked,confirmed,packId:selected()?.value||null})};
    document.addEventListener('DOMContentLoaded',mount);
})();
