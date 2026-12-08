(function () {
    'use strict';
    const labels = { 3: 'Très bien', 2: 'Bien', 1: 'À améliorer' };
    const endpoint = () => window.BreteuilLessonFeedbackEndpoint || '/.netlify/functions/lesson-feedback';
    const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
    const date = value => new Date(value).toLocaleString('fr-FR',{timeZone:'Europe/Paris',day:'numeric',month:'long',year:'numeric',hour:'2-digit',minute:'2-digit'});
    const state = { items: [], loading: false, loaded: false, more: false, staff: false, filter: 'unread', hosts: [], request: 0 };
    async function request(method, body, query = '') {
        const token = window.authSession?.getToken?.();
        if (!token) throw Error('AUTH_REQUIRED');
        const response = await fetch(endpoint() + query,{ method, cache:'no-store',
            headers:{Authorization:`Bearer ${token}`,...(body ? {'Content-Type':'application/json'} : {})},
            ...(body ? {body:JSON.stringify(body)} : {}) });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) throw Error(result.error || 'FEEDBACK_UNAVAILABLE');
        return result;
    }
    function errorText(error) {
        if (error.message === 'AUTH_REQUIRED') return 'Reconnecte-toi pour retrouver tes retours.';
        if (error.message === 'LESSON_NOT_ELIGIBLE') return 'Cette séance ne permet plus de laisser un retour. Actualise la page.';
        if (error.message === 'TOO_MANY_REQUESTS') return 'Attends un moment avant de réessayer.';
        return 'Le retour n’a pas pu être enregistré. Ton texte est conservé ici ; tu peux réessayer.';
    }
    function studentItem(item, hostIndex) {
        const saved = item.feedback;
        const id = `lf-${hostIndex}-${item.reservation_id}`;
        return `<details class="lf-lesson" data-feedback-id="${escape(item.reservation_id)}"><summary><span><strong>${escape(date(item.start_at))}</strong><small>Avec ${escape(item.instructor_name)}</small></span><span class="lf-action">${saved ? 'Voir / modifier mon retour' : 'Donner mon avis'}</span></summary>
            <form class="lf-form" data-lesson-feedback-form><fieldset><legend>Comment as-tu vécu ce cours ?</legend><div class="lf-options">${[3,2,1].map(value=>`<label><input type="radio" name="feeling" value="${value}" ${saved?.feeling === value ? 'checked' : ''} required><span>${labels[value]}</span></label>`).join('')}</div></fieldset>
            <label for="${id}">Un mot pour l’équipe <small>Facultatif · 500 caractères maximum</small></label><textarea id="${id}" name="comment" maxlength="500" rows="3" placeholder="Ce qui t’a aidé, ce qui pourrait être amélioré…">${escape(saved?.comment || '')}</textarea>
            <div class="lf-form-bottom"><span data-lf-counter>${String(saved?.comment || '').length} / 500</span><button type="submit">${saved ? 'Enregistrer la modification' : 'Envoyer mon retour'}</button></div><p class="lf-status" role="status" aria-live="polite"></p></form></details>`;
    }
    function staffItem(item) {
        return `<article class="lf-staff-item" data-feedback-id="${escape(item.reservation_id)}"><header><div><h2>${escape(item.student_name)}</h2><p>${escape(date(item.start_at))} · ${escape(item.instructor_name)}</p></div><span class="lf-feeling lf-feeling-${item.feedback.feeling}">${escape(labels[item.feedback.feeling])}</span></header>
            <p class="lf-comment">${escape(item.feedback.comment || 'Aucun commentaire ajouté.')}</p><footer><small>${item.feedback.reviewed_at ? `Lu le ${escape(date(item.feedback.reviewed_at))}` : 'À lire'}</small>${item.feedback.reviewed_at ? '' : '<button type="button" data-lf-review>Marquer comme lu</button>'}</footer><p class="lf-status" role="status" aria-live="polite"></p></article>`;
    }
    function render() {
        state.hosts.forEach((host, index) => {
            if (!host.isConnected) return;
            if (state.staff) {
                host.innerHTML = `<div class="lf-staff-tools"><label>Afficher<select data-lf-filter><option value="unread">À lire</option><option value="all">Tous les retours</option><option value="improve">À améliorer</option></select></label><button type="button" data-lf-refresh>Actualiser</button></div><div class="lf-items">${state.items.length ? state.items.map(staffItem).join('') : '<p class="lf-empty">Aucun retour dans cette sélection.</p>'}</div>${state.more ? '<button class="lf-more" type="button" data-lf-more>Afficher la suite</button>' : ''}`;
                host.querySelector('[data-lf-filter]').value = state.filter;
            } else {
                host.innerHTML = `<header class="lf-heading"><div><h2>Ton avis sur tes cours</h2><p>Un retour facultatif pour améliorer tes prochaines séances.</p></div><span class="lf-optional">Facultatif</span></header><p class="lf-privacy">Ton retour est partagé avec l’administration et le moniteur concerné. Il n’est pas publié.</p>${state.items.length ? state.items.map(item => studentItem(item,index)).join('') : '<p class="lf-empty">Tu pourras donner ton avis après un cours terminé.</p>'}${state.more ? '<button class="lf-more" type="button" data-lf-more>Voir les séances précédentes</button>' : ''}`;
            }
            bind(host);
        });
    }
    async function load(append = false) {
        if (state.loading) return;
        state.loading = true;
        const requestId = ++state.request;
        state.hosts.forEach(host => host.setAttribute('aria-busy','true'));
        try {
            const result = await request('GET',null,`?offset=${append ? state.items.length : 0}&state=${state.staff ? state.filter : 'all'}`);
            if (requestId !== state.request) return;
            state.items = append ? [...state.items,...result.items] : result.items;
            state.more = Boolean(result.has_more);
            state.loaded = true;
            render();
        } catch (error) {
            state.hosts.forEach(host => {
                if (state.loaded) {
                    let message = host.querySelector('.lf-load-error');
                    if (!message) { message = document.createElement('p'); message.className = 'lf-load-error'; message.setAttribute('role','status'); host.append(message); }
                    message.textContent = 'La liste ne peut pas être actualisée. Les retours affichés restent disponibles.';
                } else {
                    host.innerHTML = '<p class="lf-empty" role="status">Les retours de séance ne sont pas disponibles pour le moment.</p><button type="button" data-lf-refresh>Réessayer</button>';
                    bind(host);
                }
            });
        } finally {
            state.loading = false;
            state.hosts.forEach(host => host.removeAttribute('aria-busy'));
        }
    }
    function bind(host) {
        host.querySelector('[data-lf-filter]')?.addEventListener('change', event => { state.filter = event.target.value; load(); });
        host.querySelector('[data-lf-refresh]')?.addEventListener('click', () => load());
        host.querySelector('[data-lf-more]')?.addEventListener('click', () => load(true));
        host.querySelectorAll('[data-lesson-feedback-form]').forEach(form => {
            const text = form.elements.comment;
            text.addEventListener('input',()=>{ form.querySelector('[data-lf-counter]').textContent = `${text.value.length} / 500`; });
            form.addEventListener('submit',async event => {
                event.preventDefault();
                if (form.dataset.saving === 'true' || !form.reportValidity()) return;
                const button = form.querySelector('button[type="submit"]');
                const message = form.querySelector('.lf-status');
                form.dataset.saving = 'true'; button.disabled = true; message.textContent = 'Enregistrement…';
                const reservationId = form.closest('[data-feedback-id]').dataset.feedbackId;
                try {
                    const result = await request('POST',{reservation_id:reservationId,feeling:Number(form.elements.feeling.value),comment:text.value});
                    const item = state.items.find(item => item.reservation_id === reservationId);
                    if (item) item.feedback = result.feedback;
                    message.textContent = 'Merci, ton retour a été transmis à l’équipe.';
                    button.textContent = 'Enregistrer la modification';
                    form.closest('details').querySelector('.lf-action').textContent = 'Voir / modifier mon retour';
                } catch (error) { message.textContent = errorText(error); }
                finally { delete form.dataset.saving; button.disabled = false; }
            });
        });
        host.querySelectorAll('[data-lf-review]').forEach(button => button.addEventListener('click',async()=>{
            if (button.disabled) return;
            button.disabled = true;
            const card = button.closest('[data-feedback-id]');
            try { await request('PATCH',{reservation_id:card.dataset.feedbackId}); await load(); }
            catch { card.querySelector('.lf-status').textContent = 'La lecture n’a pas pu être enregistrée. Réessaie.'; button.disabled = false; }
        }));
    }
    function mount() {
        const staffHost = document.querySelector('[data-lesson-feedback-staff]');
        if (staffHost) {
            state.staff = true; state.hosts = [staffHost];
            if (!state.loaded && !state.loading) load();
            return;
        }
        const overview = document.querySelector('[data-sj-panel="overview"]');
        if (!overview || !overview.querySelector('.sj-heading')) return;
        let host = overview.querySelector('[data-lesson-feedback-student]');
        // The parent journey refreshes its HTML. Reattach the same component
        // node so a draft, focus or in-flight submission is never discarded.
        if (!host) {
            host = state.hosts.find(node => node.hasAttribute('data-lesson-feedback-student')) || document.createElement('section');
            host.className = 'lf-student-card'; host.dataset.lessonFeedbackStudent = '';
            const details = overview.querySelector('.sj-home-details');
            if (details) details.before(host); else overview.append(host);
        }
        state.hosts = [host];
        if (!state.loaded && !state.loading) load();
    }
    document.addEventListener('student-journey-updated',mount);
    window.BreteuilLessonFeedback = { mount };
    function init() {
        if (document.querySelector('[data-lesson-feedback-staff]')) {
            const timer = setInterval(()=>{if(window.authSession?.getToken?.()){clearInterval(timer);mount();}},100);
            setTimeout(()=>clearInterval(timer),15000);
        } else mount();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',init,{once:true}); else init();
})();
