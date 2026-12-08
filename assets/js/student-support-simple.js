(function (root) {
    'use strict';
    const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[character]));
    function parisParts(value = new Date()) {
        const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone:'Europe/Paris', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit', hourCycle:'h23' }).formatToParts(value).map(part => [part.type,part.value]));
        return { date:`${parts.year}-${parts.month}-${parts.day}`, time:`${parts.hour}:${parts.minute}` };
    }
    function validCallback(date, time, phone, now = new Date()) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return false;
        const parsed = new Date(date + 'T12:00:00Z');
        if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0,10) !== date) return false;
        const today = parisParts(now);
        return (date > today.date || (date === today.date && time > today.time))
            && /^[+()\d .-]{6,30}$/.test(phone) && phone.replace(/\D/g,'').length >= 8;
    }
    function mount(panel, options = {}) {
        if (!panel || panel.dataset.supportSimpleMounted === 'true') return;
        panel.dataset.supportSimpleMounted = 'true';
        const getUser = options.getUser || (() => root.dashboardState?.user || root.authSession?.getCachedUser?.() || {});
        const now = options.now || (() => new Date());
        const request = options.request || (async (url, input) => {
            const token = root.authSession?.getToken?.() || '';
            const response = await root.fetch(url, { ...input, headers:{ 'Content-Type':'application/json', ...(token ? {Authorization:`Bearer ${token}`} : {}), ...(input?.headers || {}) } });
            const result = await response.json().catch(() => ({}));
            if (token !== (root.authSession?.getToken?.() || '')) throw Error('STALE_SESSION');
            if (!response.ok || result.ok !== true) { const error = Error(result.error || 'REQUEST_FAILED'); error.status = response.status; throw error; }
            return result;
        });
        const user = getUser();
        panel.innerHTML = `<section class="ss-help" aria-label="Aide et assistance">
            <header class="ss-help-header"><i class="fas fa-phone" aria-hidden="true"></i><h1>Aide &amp; Assistance</h1><button type="button" class="ss-help-close" data-support-close aria-label="Fermer l’aide"><i class="fas fa-times" aria-hidden="true"></i></button></header>
            <div class="ss-help-body"><div data-support-screen="choice"><p class="ss-help-intro">Envoie un message ou planifie un appel pour être recontacté.</p>
                <section class="ss-choice"><i class="far fa-envelope ss-choice-icon" aria-hidden="true"></i><h2>Souhaites-tu envoyer un message à un conseiller ?</h2><div class="ss-choice-buttons"><button type="button" class="ss-yes" data-support-yes="message">Oui</button><button type="button" class="ss-no" data-support-no="message" aria-pressed="false">Non</button></div><p class="ss-choice-feedback" data-support-declined="message" role="status" hidden>D’accord.</p></section>
                <section class="ss-choice"><i class="fas fa-phone ss-choice-icon" aria-hidden="true"></i><h2>Souhaites-tu être rappelé par un conseiller ?</h2><div class="ss-choice-buttons"><button type="button" class="ss-yes" data-support-yes="callback">Oui</button><button type="button" class="ss-no" data-support-no="callback" aria-pressed="false">Non</button></div><p class="ss-choice-feedback" data-support-declined="callback" role="status" hidden>D’accord.</p></section>
            </div>
            <div data-support-screen="message" hidden><button type="button" class="ss-back" data-support-back><i class="fas fa-arrow-left" aria-hidden="true"></i>Retour</button><h2 class="ss-form-title">Ton message</h2>
                <form id="spSupportForm" class="ss-form"><input type="hidden" id="spSupportCategory" value="other"><label for="spSupportSubject">Objet<input id="spSupportSubject" required maxlength="120" placeholder="Le sujet de ta demande"></label><label for="spSupportMessage">Message<textarea id="spSupportMessage" required maxlength="4000" rows="6" placeholder="Comment pouvons-nous t’aider ?"></textarea></label><button class="ss-submit" type="submit"><i class="fas fa-paper-plane" aria-hidden="true"></i>Envoyer mon message</button><p id="spSupportFeedback" class="ss-feedback" role="status" aria-live="polite"></p></form>
            </div>
            <div data-support-screen="callback" hidden><button type="button" class="ss-back" data-support-back><i class="fas fa-arrow-left" aria-hidden="true"></i>Retour</button><h2 class="ss-form-title">Quand souhaites-tu être rappelé ?</h2>
                <form id="spSupportCallbackForm" class="ss-form"><div class="ss-form-row"><label for="spCallbackDate">Le jour<input id="spCallbackDate" type="date" required min="${parisParts(now()).date}"></label><label for="spCallbackTime">À quelle heure ?<input id="spCallbackTime" type="time" required></label></div><label for="spCallbackPhone">Ton téléphone<input id="spCallbackPhone" type="tel" required maxlength="30" autocomplete="tel" inputmode="tel" value="${escape(user.telephone || user.phone || '')}"></label><p class="ss-help-note">L’équipe fera son maximum pour respecter cet horaire.</p><button class="ss-submit" type="submit"><i class="fas fa-phone" aria-hidden="true"></i>Demander un rappel</button><p id="spCallbackFeedback" class="ss-feedback" role="status" aria-live="polite"></p></form>
            </div>
            <div data-support-screen="success" class="ss-success" hidden><span class="ss-success-icon" aria-hidden="true"><i class="fas fa-check"></i></span><h2 data-support-success-title>Demande envoyée</h2><p data-support-success-message role="status" aria-live="polite"></p><button type="button" class="ss-submit" data-support-back>Revenir à l’aide</button></div>
            </div></section>
            <details class="ss-help-history"><summary>Mes demandes et réponses<i class="fas fa-chevron-down" aria-hidden="true"></i></summary><div class="sp-list" id="spTicketList"><div class="sp-empty"><i class="fas fa-spinner fa-spin" aria-hidden="true"></i>Chargement…</div></div></details>`;
        let busy = false;
        const current = () => panel.isConnected;
        const screen = name => {
            panel.querySelectorAll('[data-support-screen]').forEach(node => { node.hidden = node.dataset.supportScreen !== name; });
            panel.dataset.supportScreen = name;
            const field = name === 'message' ? '#spSupportSubject' : name === 'callback' ? '#spCallbackDate' : name === 'choice' ? '[data-support-yes="message"]' : '[data-support-success-title]';
            panel.querySelector(field)?.focus();
        };
        panel.querySelectorAll('[data-support-yes]').forEach(button => button.addEventListener('click', () => { if (!busy) screen(button.dataset.supportYes); }));
        panel.querySelectorAll('[data-support-no]').forEach(button => button.addEventListener('click', () => {
            const feedback = panel.querySelector(`[data-support-declined="${button.dataset.supportNo}"]`);
            const declined = button.getAttribute('aria-pressed') !== 'true';
            button.setAttribute('aria-pressed', String(declined)); feedback.hidden = !declined;
        }));
        panel.querySelectorAll('[data-support-back]').forEach(button => button.addEventListener('click', () => { if (!busy) screen('choice'); }));
        panel.querySelector('[data-support-close]').addEventListener('click', () => { if (!busy) (options.onClose || (() => root.studentJourney?.handleTarget('overview')))(); });
        function feedback(id, message, error = false) { const node = panel.querySelector(id); node.textContent = message; node.classList.toggle('error', error); }
        async function send(form, endpoint, payload, feedbackId, successMessage, ticket = false) {
            if (busy) return;
            const button = form.querySelector('[type="submit"]');
            busy = true; button.disabled = true; feedback(feedbackId, 'Envoi en cours…');
            try {
                const result = await request(endpoint, { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) });
                if (!current()) return;
                feedback(feedbackId, '');
                if (ticket) { panel.querySelector('#spSupportSubject').value = ''; panel.querySelector('#spSupportMessage').value = ''; }
                panel.querySelector('[data-support-success-title]').textContent = ticket ? 'Message envoyé' : 'Rappel demandé';
                panel.querySelector('[data-support-success-message]').textContent = successMessage;
                screen('success');
                if (ticket && result.ticket) { try { options.onTicket?.(result.ticket); } catch (_) {} }
                if (ticket) { try { Promise.resolve(options.refreshTickets?.()).catch(() => {}); } catch (_) {} }
            } catch (error) {
                if (!current() || error.message === 'STALE_SESSION') return;
                feedback(feedbackId, error.status === 429 ? 'Tu as déjà envoyé plusieurs demandes. Réessaie plus tard ou appelle le 04 91 53 36 98.' : 'L’envoi a échoué. Tes saisies sont conservées ; tu peux réessayer.', true);
            } finally { busy = false; button.disabled = false; }
        }
        panel.querySelector('#spSupportForm').addEventListener('submit', event => {
            event.preventDefault();
            const subject = panel.querySelector('#spSupportSubject').value.trim(), message = panel.querySelector('#spSupportMessage').value.trim();
            if (!subject || !message) { feedback('#spSupportFeedback', 'Renseigne l’objet et ton message.', true); return; }
            send(event.currentTarget, '/.netlify/functions/student-support-tickets', {category:panel.querySelector('#spSupportCategory').value || 'other',subject,message}, '#spSupportFeedback', 'L’équipe a reçu ton message. Tu retrouveras sa réponse dans « Mes demandes et réponses ».', true);
        });
        panel.querySelector('#spSupportCallbackForm').addEventListener('submit', event => {
            event.preventDefault();
            const callbackDate = panel.querySelector('#spCallbackDate').value, callbackTime = panel.querySelector('#spCallbackTime').value, phone = panel.querySelector('#spCallbackPhone').value.trim();
            if (!validCallback(callbackDate, callbackTime, phone, now())) { feedback('#spCallbackFeedback', 'Choisis une date et un horaire à venir, puis vérifie ton numéro de téléphone.', true); return; }
            const identity = getUser();
            if (!identity.prenom || !identity.nom || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(identity.email || '')) { feedback('#spCallbackFeedback', 'Complète tes nom, prénom et e-mail dans ton profil avant de demander un rappel.', true); return; }
            send(event.currentTarget, '/.netlify/functions/advisor-contact', {prenom:identity.prenom,nom:identity.nom,email:identity.email,telephone:phone,
                callback_date:callbackDate,callback_slot:`à ${callbackTime}`,source:'student-space',subject:'Rappel demandé depuis l’espace élève',message:'Élève déjà inscrit — demande de rappel depuis son espace personnel.',prospect_followup_consent:false}, '#spCallbackFeedback', 'Ta demande de rappel est enregistrée. Un conseiller reviendra vers toi au plus proche de l’horaire souhaité.');
        });
        panel.dataset.supportScreen = 'choice';
        return { show:screen };
    }
    const api = { mount, validCallback, parisParts };
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.studentSupportSimple = api;
})(typeof window === 'object' ? window : {});
