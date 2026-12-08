(function () {
    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function injectStyles() {
        if (document.getElementById('adminDrivingPrepStyles')) return;
        const style = document.createElement('style');
        style.id = 'adminDrivingPrepStyles';
        style.textContent = `
            .driving-prep-admin { background:#f8fbff; border-left:4px solid #0071e3; }
            .driving-prep-summary { display:grid; grid-template-columns:repeat(auto-fit,minmax(140px,1fr)); gap:.75rem; margin:1rem 0; }
            .driving-prep-pill { border:1px solid #dbeafe; border-radius:14px; padding:.85rem; background:#fff; }
            .driving-prep-pill strong { display:block; color:#f00078; font-size:1.45rem; }
            .driving-prep-pill span { color:#64748b; font-weight:800; font-size:.82rem; }
            .driving-prep-list { display:grid; gap:.55rem; }
            .driving-prep-row { display:grid; grid-template-columns:minmax(160px,1fr) 110px 120px; gap:.75rem; align-items:center; padding:.75rem; border-radius:12px; background:#fff; border:1px solid #e8eef7; }
            .driving-prep-row-title { font-weight:800; color:#18233f; }
            .driving-prep-status { justify-self:start; border-radius:999px; padding:.25rem .65rem; font-weight:900; font-size:.78rem; }
            .driving-prep-status.ok { background:#dcfce7; color:#15803d; }
            .driving-prep-status.review { background:#ffedd5; color:#c2410c; }
            .driving-prep-status.empty { background:#f1f5f9; color:#64748b; }
            .driving-prep-bar { height:8px; border-radius:999px; background:#e5e7eb; overflow:hidden; }
            .driving-prep-bar span { display:block; height:100%; background:#0071e3; border-radius:inherit; }
            .driving-prep-admin-header { display:flex;gap:.75rem;align-items:center;justify-content:space-between;flex-wrap:wrap; }
            .driving-prep-admin-header h3 { margin:0; }
            .driving-prep-details-button { border:0;border-radius:12px;padding:.65rem 1rem;background:#f00078;color:#fff;font:inherit;font-weight:800;cursor:pointer; }
            .driving-prep-details-button:disabled { opacity:.65;cursor:wait; }
            .driving-prep-admin [hidden] { display:none!important; }
            .driving-prep-details-note { color:#64748b;font-size:.84rem; }
            .driving-prep-topic { border:1px solid #e8eef7;border-radius:12px;background:#fff;padding:.75rem;margin:.65rem 0; }
            .driving-prep-topic > summary { cursor:pointer;font-weight:800;display:flex;justify-content:space-between;gap:.65rem;flex-wrap:wrap; }
            .driving-prep-topic > summary small { color:#64748b;font-weight:600; }
            .driving-prep-question { border-top:1px solid #e8eef7;margin-top:.75rem;padding-top:.75rem; }
            .driving-prep-question > summary { cursor:pointer;display:flex;align-items:flex-start;gap:.65rem;justify-content:space-between; }
            .driving-prep-question > summary > span:first-child { flex:1;min-width:0; }
            .driving-prep-question p { font-size:.88rem;margin:.6rem 0; }
            .driving-prep-question time { color:#64748b;display:block;font-size:.78rem;margin-top:.4rem; }
            .driving-prep-error { color:#b91c1c;font-weight:700; }
            @media (max-width:720px) { .driving-prep-row { grid-template-columns:1fr; } }
        `;
        document.head.appendChild(style);
    }

    const prepInFlight = new Map();
    function fetchPrep(email, detailed = false) {
        const token = window.authSession?.getToken?.();
        if (!token || !email) return Promise.resolve(null);
        const key = token + '\n' + email.toLowerCase() + '\n' + detailed;
        if (prepInFlight.has(key)) return prepInFlight.get(key);
        const pending = (async () => {
        const response = await fetch(`/.netlify/functions/driving-prep-progress?email=${encodeURIComponent(email)}${detailed ? '&details=1' : ''}`, {
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store'
        });
        const payload = await response.json().catch(() => ({}));
        if (window.authSession?.getToken?.() !== token) throw new Error('AUTH_REQUIRED');
        if (!response.ok || !payload.ok) throw new Error(payload.error || 'PREP_LOAD_FAILED');
        return payload;
        })().finally(() => { if (prepInFlight.get(key) === pending) prepInFlight.delete(key); });
        prepInFlight.set(key, pending);
        return pending;
    }

    function dateLabel(value) {
        const date = new Date(value);
        return value && Number.isFinite(date.getTime()) ? date.toLocaleString('fr-FR', { dateStyle:'short', timeStyle:'short' }) : '';
    }

    function buildDetails(details) {
        if (!details || !Array.isArray(details.sessions)) throw new Error('PREP_DETAILS_MISSING');
        const states = {
            correct: { cls:'ok', label:'Bonne réponse' }, to_review: { cls:'review', label:'À revoir' },
            not_reviewed: { cls:'empty', label:'Non révisée' }, not_recorded: { cls:'empty', label:'Non enregistré' }
        };
        return `<p><strong>${Number(details.revised_questions)||0} / ${Number(details.total_questions)||98} questions révisées</strong></p>
            ${Number(details.unknown_questions)>0 ? '<p class="driving-prep-details-note">Les anciens quiz conservent leur résultat. Leur détail question par question n’avait pas été enregistré.</p>' : ''}
            ${details.sessions.map(session => {
                const answered = (session.questions||[]).filter(q=>['correct','to_review'].includes(q.status)).length;
                const quiz = Number(session.attempts)>0 ? ` · Meilleur quiz : ${Number(session.best_score)||0} / ${Number(session.quiz_total_questions||session.total_questions)||14}` : '';
                return `<details class="driving-prep-topic"><summary><span>${escapeHtml(session.title)}</span><small>${answered} / ${Number(session.total_questions)||14} révisées${quiz}</small></summary>
                    ${(session.questions||[]).map((question,index)=> {
                        const state=states[question.status]||states.not_recorded;
                        return `<details class="driving-prep-question"><summary><span>${index+1}. ${escapeHtml(question.question)}</span><span class="driving-prep-status ${state.cls}">${state.label}</span></summary>
                            ${question.student_answer !== null && question.student_answer !== undefined ? `<p><strong>Réponse de l’élève :</strong> ${escapeHtml(question.student_answer)}</p>` : ''}
                            <p><strong>Réponse attendue :</strong> ${escapeHtml(question.expected_answer)}</p>
                            ${dateLabel(question.answered_at) ? `<time datetime="${escapeHtml(question.answered_at)}">Révisée le ${escapeHtml(dateLabel(question.answered_at))}</time>` : ''}
                        </details>`;
                    }).join('')}</details>`;
            }).join('')}`;
    }

    function buildSection(payload) {
        const summary = payload?.summary || {};
        const storageWarning = payload?.storage_ready === false
            ? '<p style="color:#c2410c;font-weight:800;margin:.75rem 0 0;">Table de suivi Supabase manquante : le suivi admin complet sera actif apres application du script SQL.</p>'
            : '';
        return `
            <div class="info-section driving-prep-admin" id="adminDrivingPrepSection">
                <div class="driving-prep-admin-header"><h3><i class="fas fa-graduation-cap"></i> Révision des questions du permis</h3>
                <button type="button" class="driving-prep-details-button" aria-expanded="false" aria-controls="adminDrivingPrepDetails">Détails</button></div>
                <div class="driving-prep-details" id="adminDrivingPrepDetails" hidden>
                <div class="driving-prep-summary">
                    <div class="driving-prep-pill"><strong>${summary.validated_sessions || 0}/${summary.total_sessions || 7}</strong><span>Quiz réussis</span></div>
                    <div class="driving-prep-pill"><strong>${summary.to_review_sessions || 0}</strong><span>Quiz à revoir</span></div>
                    <div class="driving-prep-pill"><strong>${summary.missing_sessions || 0}</strong><span>Non commencés</span></div>
                    <div class="driving-prep-pill"><strong>${summary.best_average || 0}%</strong><span>Moyenne des quiz</span></div>
                </div>
                <p style="color:#64748b;font-size:.78rem;font-weight:700;margin:.2rem 0 .8rem;"><i class="fas fa-circle-info"></i> Ces résultats de révision ne valident aucune compétence du livret d’apprentissage.</p>
                ${storageWarning}
                <div data-driving-prep-questions></div>
                </div>
            </div>
        `;
    }

    async function injectPrepSection(student, prepared, requestToken) {
        const modalBody = document.getElementById('studentDetailsBody');
        const modal = document.getElementById('studentDetailsModal');
        if (!modalBody || !student?.email || modalBody.dataset.studentEmail !== student.email) return;
        const profileRequest = modalBody.dataset.profileRequest;
        try {
            const result = await prepared;
            if (result.error) throw result.error;
            const payload = result.payload;
            if (!payload || !modalBody.isConnected || modalBody.dataset.studentEmail !== student.email
                || modalBody.dataset.profileRequest !== profileRequest || !modal?.classList.contains('active')
                || !requestToken || window.authSession?.getToken?.() !== requestToken) return;
            modalBody.querySelectorAll('#adminDrivingPrepSection').forEach(section => section.remove());
            const wrapper = document.createElement('div');
            wrapper.innerHTML = buildSection(payload);
            const actionsSection = [...modalBody.querySelectorAll('.info-section')]
                .find((section) => /Actions/i.test(section.textContent || ''));
            const section = wrapper.firstElementChild;
            modalBody.insertBefore(section, actionsSection || null);
            const button=section.querySelector('.driving-prep-details-button');
            const content=section.querySelector('.driving-prep-details');
            const questions=section.querySelector('[data-driving-prep-questions]');
            let loaded=false;
            button.addEventListener('click',async()=> {
                const current=()=>section.isConnected && modalBody.dataset.studentEmail===student.email
                    && modalBody.dataset.profileRequest===profileRequest && modal?.classList.contains('active')
                    && window.authSession?.getToken?.()===requestToken;
                if (!current() || button.disabled) return;
                if (loaded) {
                    content.hidden=!content.hidden;
                    button.textContent=content.hidden?'Détails':'Masquer';
                    button.setAttribute('aria-expanded',String(!content.hidden));return;
                }
                button.disabled=true;button.textContent='Chargement…';
                content.hidden=false;questions.innerHTML='<p role="status">Chargement des révisions…</p>';
                button.setAttribute('aria-expanded','true');
                try {
                    const detail=await fetchPrep(student.email,true);
                    if (!current()) return;
                    questions.innerHTML=buildDetails(detail?.details);loaded=true;button.textContent='Masquer';
                } catch(error) {
                    if (!current()) return;
                    questions.innerHTML='<p class="driving-prep-error" role="alert">Impossible de charger les révisions. Réessaie avec le bouton Détails.</p>';
                    button.textContent='Détails';
                } finally { if (current()) button.disabled=false; }
            });
            window.fixTextEncoding?.(modalBody);
        } catch (error) {
            if (error.message === 'NO_DRIVING_PACK') return;
            console.warn('Suivi preparation permis indisponible:', error);
        }
    }

    function wrapDisplayStudentDetails() {
        const original = window.displayStudentDetails;
        if (typeof original !== 'function' || original.__drivingPrepWrapped) return;
        const wrapped = async function wrappedDisplayStudentDetails(student) {
            const requestToken = window.authSession?.getToken?.();
            const prepared = fetchPrep(student?.email).then(payload => ({ payload }), error => ({ error }));
            const displayed = await original.apply(this, arguments);
            if (displayed !== false) {
                const canonicalEmail = document.getElementById('studentDetailsBody')?.dataset.studentEmail;
                if (canonicalEmail) {
                    const currentStudent = { ...student, email: canonicalEmail };
                    const currentPrepared = canonicalEmail === student?.email ? prepared
                        : fetchPrep(canonicalEmail).then(payload => ({ payload }), error => ({ error }));
                    void injectPrepSection(currentStudent, currentPrepared, requestToken);
                }
            }
            return displayed;
        };
        wrapped.__drivingPrepWrapped = true;
        window.displayStudentDetails = wrapped;
    }

    function init() {
        injectStyles();
        wrapDisplayStudentDetails();
        setTimeout(wrapDisplayStudentDetails, 800);
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
