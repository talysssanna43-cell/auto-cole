(function (root, factory) {
    const api = factory(root);
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.BreteuilLessonMessaging = api;
})(typeof window === 'object' ? window : {}, function (root) {
    const owners = new WeakMap(), drafts = new Map(), pendingSends = new Map();
    let nextInstance = 0;
    const endpoint = '/.netlify/functions/student-instructor-chat';
    const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
    const errors = {
        AUTH_REQUIRED:'Reconnecte-toi pour ouvrir tes messages.', FORBIDDEN:'Cette discussion n’est pas disponible.',
        CHAT_UNAVAILABLE:'La messagerie sera disponible après activation de la mise à jour.',
        CHAT_MIGRATION_REQUIRED:'La messagerie sera disponible après activation de la mise à jour.',
        INVALID_MESSAGE:'Écris un message de 1 à 2 000 caractères.', MESSAGE_TOO_LONG:'Le message doit contenir au maximum 2 000 caractères.',
        CHAT_RECIPIENT_UNAVAILABLE:'Cette personne ne peut pas recevoir de nouveaux messages.',
        CHAT_NOT_ALLOWED:'Cette discussion n’est pas disponible.', CHAT_NOT_FOUND:'Cette discussion n’est pas disponible.',
        MESSAGE_REQUIRED:'Écris un message de 1 à 2 000 caractères.',
        MESSAGE_RATE_LIMIT:'Patiente un instant avant de renvoyer un message.',
        RATE_LIMITED:'Patiente un instant avant de renvoyer un message.'
    };
    const date = value => {
        const parsed = new Date(value || '');
        return Number.isFinite(parsed.getTime()) ? parsed.toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'2-digit',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}) : '';
    };
    const compareIds = (a,b) => String(a).length - String(b).length || String(a).localeCompare(String(b));
    function messageId() {
        if(root.crypto?.randomUUID)return root.crypto.randomUUID();
        const bytes=new Uint8Array(16);root.crypto.getRandomValues(bytes);bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
        const hex=Array.from(bytes,value=>value.toString(16).padStart(2,'0')).join('');
        return `${hex.slice(0,8)}-${hex.slice(8,12)}-${hex.slice(12,16)}-${hex.slice(16,20)}-${hex.slice(20)}`;
    }
    function quickMessage(value, contact) {
        const firstName=String(contact?.peer_first_name || contact?.peer_name || '').trim().split(/\s+/)[0];
        if (value === 'birthday' && contact?.peer_role === 'student') {
            const instructor = root.authSession?.getCachedUser?.() || {};
            const name = String(instructor.prenom || '').trim() || String(instructor.instructor_name || '').trim().split(/\s+/)[0];
            const key = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
            const student = firstName ? ` ${firstName}` : '';
            if (key === 'nail') return `Joyeux anniversaire${student} ! 🥳 Profite bien de ta journée. On se retrouve bientôt au volant ! — ${name}`;
            if (key === 'said') return `Salut${student}, je te souhaite un super anniversaire ! 🎉 Passe une belle journée et à très vite pour la suite de ta conduite. — ${name}`;
            if (/^jean[\s-]+yves$/.test(key)) return `Très bon anniversaire${student} ! 🎈 Je te souhaite une belle journée, pleine de bonnes surprises. À bientôt ! — ${name}`;
            return `Un petit mot pour te souhaiter un joyeux anniversaire${student} ! 🥳🎉🎈 Profite bien de cette journée et à bientôt à l’auto-école.${name ? ` — ${name}` : ''}`;
        }
        const greeting=firstName ? `Salut ${firstName}` : 'Salut';
        return {
            late:`${greeting}, je vais avoir [minutes] minutes de retard. Merci pour ta patience, à tout de suite !`,
            arrived:`${greeting}, je suis sur place et je t’attends. À tout de suite !`,
            meeting:`${greeting}, tu peux me préciser où on se retrouve pour le cours de conduite ? Merci et à bientôt !`,
            finding:`${greeting}, je suis au point de rendez-vous, mais je ne te vois pas encore. Tu peux me dire où tu es ? Merci !`,
        }[value] || '';
    }
    function quickMessagesMarkup(contact, instance, actorRole) {
        if (contact?.peer_role === 'student') {
            return `<div class="lm-quick"><label for="lm-quick-${instance}">Message rapide</label><select id="lm-quick-${instance}" data-lm-quick><option value="">Choisir un message rapide…</option>${actorRole==='admin'?'<option value="arrived">Je suis sur place</option><option value="finding">Je ne te trouve pas</option>':''}<option value="birthday">Joyeux anniversaire 🥳</option></select></div>`;
        }
        if(contact?.peer_role!=='instructor')return '';
        return `<div class="lm-quick"><label for="lm-quick-${instance}">Message rapide</label><select id="lm-quick-${instance}" data-lm-quick><option value="">Choisir un message rapide…</option><option value="late">Je serai en retard</option><option value="meeting">Où est le rendez-vous ?</option><option value="arrived">Je suis sur place</option><option value="finding">Je ne te trouve pas</option></select></div>`;
    }
    function preferredInstructor(contacts) {
        const instructors=contacts.filter(contact=>contact.peer_role==='instructor');
        const upcoming=instructors.filter(contact=>Number.isFinite(Date.parse(contact.next_lesson_at)));
        return upcoming.sort((a,b)=>Date.parse(a.next_lesson_at)-Date.parse(b.next_lesson_at))[0] || instructors[0];
    }
    function mount(container, options = {}) {
        if (!container) return null;
        owners.get(container)?.destroy();
        const token = () => root.authSession?.getToken?.() || '';
        const owner = token();
        const instance = ++nextInstance;
        const node = root.document.createElement('section');
        node.className = `lm-app${options.compact ? ' lm-compact' : ''}`;
        node.setAttribute('aria-label',options.readOnly?'Historique des échanges élève–moniteurs':'Messagerie de l’auto-école');
        node.innerHTML = `<div class="lm-global-feedback" role="status" aria-live="polite"></div><div class="lm-layout"><aside class="lm-contacts" aria-label="Discussions"><div class="lm-contacts-heading"><h2>Discussions</h2><button type="button" class="lm-icon-button" data-lm-refresh aria-label="Actualiser les messages">↻</button></div><div data-lm-contacts><p class="lm-empty">Chargement des discussions…</p></div></aside><div class="lm-thread"><div data-lm-thread><p class="lm-empty">Choisis une discussion pour envoyer un message.</p></div></div></div>`;
        container.appendChild(node);
        let destroyed=false, contacts=[], selected=null, conversationId=null, messages=[], before=null, hasMore=false;
        let generation=0, sending=false, reading=null, timer=null, lastRead=null, retryAction=null;
        let viewerRole=options.actorRole || '', search='', searchTimer=null, contactsGeneration=0, totalUnread=null;
        const threadAction=options.readOnly?'history_thread':'thread';
        const contextQuery=options.readOnly?{student_id:String(options.studentId)}:{};
        const contactQuery=contact=>options.readOnly?{conversation_id:contact.conversation_id}:{peer_id:contact.peer_id};
        const description=contact=>contact?.peer_role==='admin'?'Administration':contact?.peer_role==='instructor'?(options.readOnly?'Moniteur':'Ton moniteur'):'Élève';
        if(options.searchable){
            node.querySelector('.lm-contacts-heading').insertAdjacentHTML('afterend','<label class="lm-search">Rechercher un élève<input type="search" data-lm-search maxlength="100" placeholder="Nom ou adresse email" autocomplete="off"></label>');
            node.querySelector('[data-lm-search]').addEventListener('input',event=>{
                search=event.target.value.trim();++contactsGeneration;
                if(searchTimer)root.clearTimeout(searchTimer);
                searchTimer=root.setTimeout(()=>loadContacts().catch(error=>status(errors[error.message] || 'La recherche a échoué. Réessaie.',true)),250);
            });
        }
        const retryButton=root.document.createElement('button');retryButton.type='button';retryButton.className='lm-older';retryButton.textContent='Réessayer';retryButton.hidden=true;node.querySelector('.lm-global-feedback').after(retryButton);
        const controller = {ready:null,refresh,open:openThread,openDraft,destroy};
        owners.set(container,controller);
        const current = () => !destroyed && node.isConnected && owners.get(container)===controller && owner===token() && options.isCurrent?.()!==false;
        const visible = () => current() && !root.document.hidden && options.isActive?.()!==false && !!node.getClientRects?.().length;
        const status = (message, failure=false) => {
            if (!current()) return;
            const field=node.querySelector('.lm-global-feedback'); field.textContent=message || ''; field.setAttribute('role',failure?'alert':'status');
            if(!failure){retryAction=null;retryButton.hidden=true;}
        };
        const fail=(message,action)=>{status(message,true);retryAction=action;retryButton.hidden=false;};
        retryButton.addEventListener('click',()=>{const action=retryAction;status('Chargement…');action?.();});
        const draftKey = peer => `${owner}:${peer || ''}`;
        function saveDraft() { const field=node.querySelector('[data-lm-body]'); if (field && selected) drafts.set(draftKey(selected.peer_id),field.value); }
        async function request(query={},body=null) {
            if (!owner || owner!==token()) throw Error('AUTH_REQUIRED');
            const response=await root.fetch(endpoint+(Object.keys(query).length?'?'+new URLSearchParams(query):''),{
                method:body?'POST':'GET',headers:{Authorization:`Bearer ${owner}`,...(body?{'Content-Type':'application/json'}:{})},cache:'no-store',...(body?{body:JSON.stringify(body)}:{})
            });
            const data=await response.json().catch(()=>({}));
            if (!response.ok || data.ok!==true) throw Error(data.error || 'CHAT_REQUEST_FAILED');
            return data;
        }
        function renderContacts() {
            const target=node.querySelector('[data-lm-contacts]');
            target.innerHTML=contacts.length ? contacts.map(contact=>`<button type="button" class="lm-contact${selected?.peer_id===contact.peer_id?' active':''}" data-lm-peer="${escape(contact.peer_id)}"${selected?.peer_id===contact.peer_id?' aria-current="page"':''}><span class="lm-contact-avatar" aria-hidden="true">${escape((contact.peer_name || '?').slice(0,1).toUpperCase())}</span><span class="lm-contact-copy"><strong>${escape(contact.peer_name || 'Discussion')}</strong><small>${escape(contact.last_message_preview || description(contact))}</small></span>${Number(contact.unread_count)>0?`<span class="lm-unread" aria-label="${Number(contact.unread_count)} message(s) non lu(s)">${Number(contact.unread_count)}</span>`:''}</button>`).join('')+(options.searchable && contacts.length>=100?'<p class="lm-empty">Affinez la recherche pour retrouver un autre élève.</p>':'') : `<p class="lm-empty">${options.readOnly?'Aucun échange enregistré avec un moniteur.':options.searchable?'Aucun élève trouvé.':'Tes discussions apparaîtront ici dès qu’un cours sera réservé.'}</p>`;
            target.querySelectorAll('[data-lm-peer]').forEach(button=>button.addEventListener('click',()=>{
                const contact=contacts.find(item=>item.peer_id===button.dataset.lmPeer);if(contact)openThread(contactQuery(contact));
            }));
            const chooser=node.querySelector('[data-lm-recipient]');
            if(chooser && root.document.activeElement!==chooser){
                chooser.innerHTML=contacts.filter(contact=>['instructor','admin'].includes(contact.peer_role)).map(contact=>`<option value="${escape(contact.peer_id)}">${escape(contact.peer_name)}</option>`).join('');
                chooser.value=selected?.peer_id || '';
            }
            const unread=totalUnread ?? contacts.reduce((sum,item)=>sum+Math.max(0,Number(item.unread_count)||0),0);
            if (!options.readOnly && root.CustomEvent) root.document.dispatchEvent(new root.CustomEvent('lesson-messages-updated',{detail:{unread_count:unread,viewer_role:viewerRole}}));
        }
        function threadShell() {
            const target=node.querySelector('[data-lm-thread]');
            target.innerHTML=`<header class="lm-thread-heading"><button type="button" class="lm-back lm-icon-button" data-lm-back aria-label="Retour aux discussions">←</button><div><h2>${escape(selected?.peer_name || 'Discussion')}</h2><p>${description(selected)}</p></div><button type="button" class="lm-icon-button" data-lm-thread-refresh aria-label="Actualiser la discussion">↻</button></header><div class="lm-scroll" data-lm-scroll tabindex="0" aria-label="Historique des messages"><button type="button" class="lm-older" data-lm-older hidden>Messages précédents</button><div data-lm-messages></div></div><button type="button" class="lm-new" data-lm-new hidden>Nouveaux messages ↓</button>${options.readOnly?'<p class="lm-readonly-note">Consultation des échanges avec ce moniteur.</p>':`<form class="lm-compose"><label class="lm-field-label" for="lm-body-${instance}-${generation}">Ton message</label><textarea id="lm-body-${instance}-${generation}" data-lm-body rows="2" maxlength="2000" placeholder="Écris ton message…" required></textarea><div class="lm-compose-bottom"><span class="lm-count" data-lm-count>0 / 2 000</span><button type="submit" class="lm-send">Envoyer <span aria-hidden="true">↗</span></button></div>${selected.email_notifications===false?'':'<p class="lm-email-note">Un mail prévient ton interlocuteur à chaque nouveau message.</p>'}</form>`}`;
            if(!options.readOnly && ['instructor','admin'].includes(selected.peer_role)){
                const heading=target.querySelector('.lm-thread-heading h2');heading.classList.add('lm-recipient-title');
                heading.parentElement.querySelector('p').remove();
                heading.insertAdjacentHTML('afterend',`<label class="lm-recipient-label" for="lm-recipient-${instance}">${contacts.some(contact=>contact.peer_role==='admin')?'Destinataire':'Moniteur'}</label><select class="lm-recipient-select" id="lm-recipient-${instance}" data-lm-recipient></select>`);
                target.querySelector('[data-lm-recipient]').addEventListener('change',event=>openThread({peer_id:event.target.value}));
                target.querySelector('[data-lm-back]').hidden=true;
            }
            if(!options.readOnly){
            const field=target.querySelector('[data-lm-body]'); field.value=drafts.get(draftKey(selected.peer_id)) || '';
            const count=()=>{target.querySelector('[data-lm-count]').textContent=`${field.value.length} / 2 000`;saveDraft();};
            field.addEventListener('input',count); count();
            let lastQuickText='';
            const quickMarkup=quickMessagesMarkup(selected,instance,viewerRole);
            if(quickMarkup)target.querySelector('.lm-compose').insertAdjacentHTML('afterbegin',quickMarkup);
            target.querySelector('[data-lm-quick]')?.addEventListener('change',event=>{
                const chosen=quickMessage(event.target.value,selected);event.target.value='';if(!chosen)return;
                const existing=field.value.trim();
                const next=existing && existing!==lastQuickText ? `${field.value}\n\n${chosen}` : chosen;
                if(next.length>2000){status('Raccourcis ton brouillon avant d’ajouter ce message rapide.',true);return;}
                field.value=next;lastQuickText=next;count();status('');field.focus();
                const placeholder=next.indexOf('[minutes]');
                if(placeholder>=0)field.setSelectionRange?.(placeholder,placeholder+'[minutes]'.length);
            });
            target.querySelector('form').addEventListener('submit',send);
            }
            target.querySelector('[data-lm-back]').addEventListener('click',()=>{saveDraft();generation++;selected=null;conversationId=null;messages=[];node.classList.remove('lm-selected');renderContacts();status('');});
            target.querySelector('[data-lm-thread-refresh]').addEventListener('click',()=>refresh().catch(()=>{}));
            target.querySelector('[data-lm-older]').addEventListener('click',older);
            target.querySelector('[data-lm-new]').addEventListener('click',()=>{const list=target.querySelector('[data-lm-scroll]');list.scrollTop=list.scrollHeight;target.querySelector('[data-lm-new]').hidden=true;markRead();});
            target.querySelector('[data-lm-scroll]').addEventListener('scroll',()=>{const list=target.querySelector('[data-lm-scroll]');if(list.scrollHeight-list.clientHeight-list.scrollTop<60){target.querySelector('[data-lm-new]').hidden=true;markRead();}});
        }
        function drawMessages({initial=false,prepend=false}={}) {
            const list=node.querySelector('[data-lm-scroll]'), holder=node.querySelector('[data-lm-messages]');
            if (!list || !holder) return;
            const oldHeight=list.scrollHeight, oldTop=list.scrollTop, atBottom=oldHeight-list.clientHeight-oldTop<80;
            holder.innerHTML=messages.length ? messages.map(message=>`<article class="lm-message${message.is_own || message.align_right?' own':''}" data-lm-message-id="${escape(message.id)}"><div class="lm-bubble">${escape(message.body)}</div><p class="lm-message-meta">${escape(message.sender_name || (message.is_own?'Moi':selected.peer_name))} · <time datetime="${escape(message.created_at)}">${escape(date(message.created_at))}</time></p></article>`).join('') : `<p class="lm-empty">${options.readOnly?'Aucun message enregistré.':'Écris le premier message.'}</p>`;
            node.querySelector('[data-lm-older]').hidden=!hasMore;
            if (prepend) list.scrollTop=oldTop+(list.scrollHeight-oldHeight);
            else if (initial || atBottom) {list.scrollTop=list.scrollHeight;markRead();}
            else node.querySelector('[data-lm-new]').hidden=false;
        }
        function merge(incoming) {
            const map=new Map(messages.map(item=>[String(item.id),item]));
            for(const item of incoming || []) map.set(String(item.id),item);
            messages=[...map.values()].sort((a,b)=>compareIds(a.id,b.id));
        }
        async function loadContacts() {
            const version=++contactsGeneration;
            const data=await request({action:options.readOnly?'history_contacts':'contacts',...contextQuery,...(options.searchable?{search}:{})});
            if (!current() || version!==contactsGeneration) return;
            viewerRole=data.viewer_role || viewerRole;totalUnread=Number.isInteger(data.total_unread_count)?data.total_unread_count:null;
            contacts=data.contacts || [];renderContacts();
        }
        async function openThread(query={}) {
            saveDraft(); const version=++generation; status('Chargement de la discussion…');
            try {
                const data=await request({action:threadAction,...contextQuery,...query});
                if(!current() || version!==generation) return;
                selected=data.contact; conversationId=data.conversation_id || null; messages=[];lastRead=null;
                if(!selected?.peer_id) throw Error('FORBIDDEN');
                merge(data.messages);before=data.next_before || messages[0]?.id || null;hasMore=!!data.has_more;
                node.classList.add('lm-selected');threadShell();renderContacts();drawMessages({initial:true});status('');
                options.onSelect?.(selected);
                schedule();
                return true;
            } catch(error) {if(current() && version===generation){fail(errors[error.message] || 'La discussion n’a pas pu être chargée. Réessaie.',()=>openThread(query));}}
            schedule();
            return false;
        }
        async function openDraft(peerId, suggestion) {
            await controller.ready;
            if (!current() || !await openThread({peer_id:peerId})) return false;
            const field = node.querySelector('[data-lm-body]');
            const existing = field.value.trim();
            const draft = existing && !existing.includes(suggestion) ? existing + '\n\n' + suggestion : existing || suggestion;
            if (draft.length <= field.maxLength) {
                field.value = draft;
                field.dispatchEvent(new root.Event('input'));
            } else {
                status('Ton brouillon est conservé. Le texte d’anniversaire reste disponible dans les messages rapides.');
            }
            field.focus();
            return true;
        }
        async function markRead() {
            if (options.readOnly || !current() || !selected || !conversationId || root.document.hidden || options.isActive?.()===false) return;
            const last=messages.at(-1)?.id;if(!last || lastRead===last || reading===last) return;
            const peer=selected.peer_id, version=generation;reading=last;
            try {
                await request({}, {action:'read',conversation_id:conversationId,last_read_message_id:String(last)});
                if(!current() || version!==generation) return;
                lastRead=last;const contact=contacts.find(item=>item.peer_id===peer);if(contact){if(totalUnread!==null)totalUnread=Math.max(0,totalUnread-(Number(contact.unread_count)||0));contact.unread_count=0;}renderContacts();
            } catch { /* A failed read receipt does not lose or block a message. */ }
            finally {if(reading===last)reading=null;}
        }
        async function older() {
            if(!selected || !before || !hasMore) return;
            const version=generation, button=node.querySelector('[data-lm-older]');button.disabled=true;
            try {
                const data=await request({action:threadAction,...contextQuery,...contactQuery({...selected,conversation_id:conversationId}),before:String(before)});
                if(!current() || version!==generation)return;
                merge(data.messages);before=data.next_before || messages[0]?.id;hasMore=!!data.has_more;drawMessages({prepend:true});
            } catch(error){status(errors[error.message] || 'Impossible de charger les messages précédents.',true);}
            finally{if(current() && version===generation)button.disabled=false;}
        }
        async function send(event) {
            event.preventDefault();if(options.readOnly || sending || !selected || !current())return;
            const field=node.querySelector('[data-lm-body]'), body=field.value.trim();
            if(!body || body.length>2000){status(errors.INVALID_MESSAGE,true);field.focus();return;}
            if(body.includes('[minutes]')){status('Indique le nombre de minutes de retard avant d’envoyer.',true);field.focus();return;}
            const version=generation, peer=selected.peer_id, button=node.querySelector('.lm-send');
            const key=draftKey(peer);
            let pendingSend=pendingSends.get(key);
            if(!pendingSend || pendingSend.body!==body){
                try{pendingSend={body,id:messageId()};pendingSends.set(key,pendingSend);}
                catch{status('Ton navigateur n’a pas pu préparer l’envoi. Recharge la page ; ton message est conservé.',true);return;}
            }
            sending=true;button.disabled=true;button.textContent='Envoi…';status('');
            try {
                const data=await request({}, {action:'send',peer_id:peer,body,client_message_id:pendingSend.id});
                if(!data.message?.id)throw Error('CHAT_INVALID_RESPONSE');
                if(pendingSends.get(key)===pendingSend)pendingSends.delete(key);
                if(drafts.get(key)?.trim()===body)drafts.delete(key);
                if(!current() || version!==generation)return;
                conversationId=data.conversation_id;merge([data.message]);
                if(field.value.trim()===body){field.value='';drafts.delete(draftKey(peer));node.querySelector('[data-lm-count]').textContent='0 / 2 000';}
                drawMessages({initial:true});status('Message envoyé.');
                await loadContacts().catch(()=>{});
            } catch(error){if(current() && version===generation)status(errors[error.message] || 'L’envoi n’a pas pu être confirmé. Ton message est conservé ; réessaie.',true);}
            finally{sending=false;if(current() && version===generation){button.disabled=false;button.innerHTML='Envoyer <span aria-hidden="true">↗</span>';}}
        }
        async function refresh() {
            if(!current())return;
            const version=generation;
            try {
                await loadContacts();
                if(!current() || version!==generation)return;
                if(selected){const data=await request({action:threadAction,...contextQuery,...contactQuery({...selected,conversation_id:conversationId}),...(messages.at(-1)?.id?{after:String(messages.at(-1).id)}:{})});
                    if(!current() || version!==generation)return;
                    conversationId=data.conversation_id || conversationId;if(data.messages?.length){merge(data.messages);drawMessages();}
                }
                status('');
            }catch(error){if(current())status(errors[error.message] || 'Impossible d’actualiser les messages. Tu peux réessayer.',true);}
        }
        function schedule(){if(timer)root.clearTimeout(timer);if(destroyed)return;timer=root.setTimeout(async()=>{if(!current()){destroy();return;}if(visible() && !sending)await refresh();schedule();},selected?15000:30000);}
        function wake(){if(visible())refresh().catch(()=>{});}
        function destroy(){if(destroyed)return;saveDraft();destroyed=true;generation++;if(timer)root.clearTimeout(timer);if(searchTimer)root.clearTimeout(searchTimer);root.document.removeEventListener('visibilitychange',wake);root.removeEventListener?.('focus',wake);if(owners.get(container)===controller)owners.delete(container);node.remove();}
        node.querySelector('[data-lm-refresh]').addEventListener('click',()=>refresh().catch(()=>{}));
        root.document.addEventListener('visibilitychange',wake);root.addEventListener?.('focus',wake);
        async function initialize(){
            try {
                await loadContacts();if(!current())return;
                if(options.conversationId)await openThread({conversation_id:options.conversationId});
                else if(options.peerId)await openThread({peer_id:options.peerId});
                else if(options.studentEmail)await openThread({student_email:options.studentEmail});
                else if(options.instructorId)await openThread({peer_id:'i:'+options.instructorId});
                else if(preferredInstructor(contacts))await openThread(contactQuery(preferredInstructor(contacts)));
                else if(contacts.length===1)await openThread(contactQuery(contacts[0]));
            }catch(error){fail(errors[error.message] || 'La messagerie n’a pas pu être chargée. Réessaie.',initialize);}
            schedule();
        }
        controller.ready=initialize();
        return controller;
    }
    return {mount,birthdayMessage: contact => quickMessage('birthday', {...contact,peer_role:'student'})};
});
