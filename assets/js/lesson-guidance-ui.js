(function (root) {
    const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
    const euros = value => new Intl.NumberFormat('fr-FR', {style:'currency',currency:'EUR',maximumFractionDigits:0}).format(value / 100);
    function purchaseChoices(options, deadline = 'relaxed') {
        if (!options) return '';
        const families = { relaxed:'chill', month:'premium' };
        const family = families[deadline];
        const eligible = (options.packs || []).filter(pack => pack.courses >= options.minimum);
        const pack = eligible.filter(item => item.family === family).sort((a,b) => a.courses-b.courses || a.priceCents-b.priceCents)[0];
        const labels = {chill:'Chill',premium:'Premium',accelere:'Accéléré',express:'Express'};
        const profile = `/espace-eleve.html?minimumCourses=${options.minimum}&transmission=${options.transmission}`;
        return `<div class="lg-purchase"><h3>Choisis la suite qui te convient</h3>
            <label>Ton objectif pour l’examen<select data-lg-deadline><option value="relaxed" ${deadline === 'relaxed' ? 'selected' : ''}>À mon rythme</option><option value="month" ${deadline === 'month' ? 'selected' : ''}>D’ici 30 jours</option></select></label>
            ${pack ? `<div class="lg-pack-recommendation"><small>Conseillé pour toi · ${pack.courses >= options.minimum ? 'couvre tes besoins' : ''}</small><strong>${labels[pack.family]} · ${pack.courses} cours</strong><span class="lg-pack-price">${euros(pack.priceCents)}</span><p>${pack.family === 'premium' ? 'Pour avancer vers ton objectif d’examen sous 30 jours.' : 'Pour progresser à ton rythme, avec des cours en plus pour consolider.'}</p><a class="lg-pack-cta" data-lg-pay="pack" data-pack-id="${pack.id}" data-quantity="${pack.courses}" data-transmission="${options.transmission}" href="${profile}&recommendedPack=${pack.id}#mon-parcours-profile">Continuer avec ce pack →</a></div>` : '<p>Aucun pack de cette formule ne couvre ce minimum. Contacte l’agence pour un programme adapté.</p>'}
            ${options.unitsBlocked ? '<p class="lg-unit-deadline"><strong>Le délai de ton ancien pack est dépassé. Choisis un nouveau pack pour continuer avec un nouveau délai d’examen.</strong></p>' : `<a class="lg-purchase-option" data-lg-pay="units" data-quantity="${options.minimum}" data-transmission="${options.transmission}" href="${profile}&quantity=${options.minimum}#mon-parcours-profile"><span>Mes ${options.minimum} cours supplémentaires<small>${options.minimum} cours de 45 min · ${euros(options.unitPriceCents)} / cours</small></span><b>${euros(options.minimum * options.unitPriceCents)} →</b></a>`}
            <p class="lg-unit-deadline"><strong>À l’unité : aucun nouveau délai d’examen inclus.</strong><br>Le délai de ton ancien pack reste applicable si tes cours supplémentaires sont terminés dans les temps et validés par le moniteur. Si ce délai est dépassé, choisis un nouveau pack pour bénéficier d’un nouveau délai.</p>
            <details class="lg-exam-deadline"><summary>Comprendre le délai d’examen</summary><p>En conduite accélérée, les cours doivent être effectués dans le mois. Le passage à l’examen est prévu dans le mois à partir du dernier cours validé acquis, avec l’accord du moniteur.</p><p>Les cours à l’unité ne prolongent pas le délai de l’ancien pack. La demande d’examen peut être transmise si ce délai reste valable et si le moniteur valide ta préparation.</p></details>
            ${eligible.length ? `<details><summary>Autres packs adaptés</summary><ul>${eligible.filter(item => item.family !== 'express').map(item => `<li><a data-lg-pay="pack" data-pack-id="${item.id}" data-quantity="${item.courses}" data-transmission="${options.transmission}" href="${profile}&recommendedPack=${item.id}#mon-parcours-profile">${labels[item.family]} · ${item.courses} cours · ${euros(item.priceCents)}</a></li>`).join('')}</ul></details>` : ''}
            <small>La date souhaitée reste à confirmer selon ton niveau et les places disponibles.${options.provisional ? ' Le nombre de cours peut changer après les bilans manquants.' : ''}</small></div>`;
    }
    if (typeof document !== 'undefined') document.addEventListener('change', event => {
        if (!event.target.matches('[data-lg-deadline]')) return;
        const container = event.target.closest('[data-lg-options]');
        container.innerHTML = purchaseChoices(JSON.parse(decodeURIComponent(container.dataset.lgOptions)),event.target.value);
    });
    if (typeof document !== 'undefined') document.addEventListener('click', async event => {
        const button = event.target.closest('[data-lg-pay]');
        if (!button) return;
        event.preventDefault();
        if (button.dataset.busy === 'true') return;
        const quantity = Number(button.dataset.quantity);
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 40) return;
        button.dataset.busy = 'true';
        button.setAttribute('aria-disabled', 'true');
        const card = button.closest('.lg-end-card') || button.parentElement;
        let feedback = card.querySelector('.lg-payment-feedback');
        if (!feedback) { feedback = document.createElement('p'); feedback.className = 'lg-payment-feedback'; feedback.setAttribute('role','status'); card.appendChild(feedback); }
        try {
            const choice = {kind:button.dataset.lgPay, packId:button.dataset.packId, quantity, transmission:button.dataset.transmission};
            const token = root.authSession?.getToken?.();
            if (!token) throw new Error('Reconnecte-toi à ton espace élève pour régler ces cours.');
            if (!root.aebLegal) throw new Error('Recharge la page pour consulter les conditions de vente.');
            const acceptance = await root.aebLegal.requestAcceptance();
            if (!acceptance) return;
            feedback.textContent = 'Ouverture du paiement sécurisé…';
            const isPack = choice.kind === 'pack';
            const user = root.dashboardState?.user || root.authSession?.getCachedUser?.() || {};
            const requestId = !isPack ? root.aebDrivingCredit.requestId({ owner: user.id || user.email, quantity, transmission: choice.transmission }) : undefined;
            const response = await fetch('/.netlify/functions/' + (isPack ? 'create-pack-upgrade-checkout' : 'create-checkout-session'), {
                method:'POST', headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},
                body:JSON.stringify(isPack ? {...acceptance,new_pack:choice.packId,intent:'purchase'} : {...acceptance,packId:'heures-conduite',quantity,gearboxType:choice.transmission,request_id:requestId})
            });
            const result = await response.json().catch(()=>({}));
            if (requestId && root.aebDrivingCredit.releaseClosedRequest(result, requestId)) throw new Error('Le paiement précédent a expiré. Réessaie pour préparer un nouveau paiement.');
            if (!response.ok || result.ok === false || (result.completed === true && result.ok !== true)) throw new Error(result.message || 'Impossible d’ouvrir le paiement. Réessaie.');
            if (result.completed === true && requestId) {
                root.aebDrivingCredit.finishRequest(requestId);
                const message = root.aebDrivingCredit.completionMessage(result);
                feedback.textContent = message;
                await root.aebDrivingCredit.refreshStudent();
                if (feedback.isConnected === false) root.alert(message);
                return;
            }
            if (!result.url) throw new Error('Impossible d’ouvrir le paiement. Réessaie.');
            if (requestId) root.aebDrivingCredit.rememberCheckout(result.checkout_session_id, requestId);
            root.location.assign(result.url);
        } catch(error) { feedback.textContent = error.message; }
        finally { button.dataset.busy = 'false'; button.removeAttribute('aria-disabled'); }
    });
    function revisions(next, staff = false) {
        const supplemental = next?.isSupplemental === true;
        const supplementalStatus = next?.supplementalStatus;
        const waitingSupplemental = supplemental && ['awaiting_assessment', 'needs_instructor_preparation', 'all_acquired'].includes(supplementalStatus);
        const includedObjectives = next?.includedObjectives || [];
        const objectives = waitingSupplemental ? includedObjectives : next?.objectives || [];
        const onlineObjectives = (next?.onlineObjectives || []).filter(objective => /^c4_[1-7]$/.test(objective?.id));
        const attribution = includedObjectives.length && waitingSupplemental ? 'Thèmes du programme'
            : supplemental ? supplementalStatus === 'all_acquired' ? 'Tous les thèmes sont acquis'
            : supplementalStatus === 'awaiting_assessment' ? 'Bilan précédent en attente'
                : supplementalStatus === 'needs_instructor_preparation' ? 'Thèmes à préparer par le moniteur'
                : next?.assignedInAdvance ? 'Thèmes attribués à ce cours à l’avance'
                    : 'Thèmes à préparer par le moniteur'
            : next?.preparedByInstructor ? 'Thèmes choisis par le moniteur'
                : next?.choiceRequired ? 'Choix de fin de forfait'
                    : next?.packFinishChoice === 'mock_exam' ? 'Examen blanc'
                        : next?.packFinishChoice === 'refinement' ? 'Perfectionnement'
                            : objectives.length ? 'Thèmes du programme' : 'Thèmes à préciser par le moniteur';
        const empty = next?.choiceRequired ? 'Choisis l’examen blanc ou le perfectionnement pour tes dernières séances.'
            : next?.packFinishChoice === 'mock_exam' ? 'Cette séance est consacrée à l’examen blanc.'
                : 'Ton moniteur précisera le contenu de cette séance.';
        return `<section class="lg-revision"><h2>${staff ? 'Avant le cours' : 'À réviser avant ton prochain cours'}</h2>
            <p>Prochaine séance : n° ${Number(next?.courseNumber || 1)} · ${attribution}</p>
            ${waitingSupplemental ? `<p>${supplementalStatus === 'all_acquired' ? 'Le moniteur doit confirmer le contenu de cette séance et ta préparation à l’examen.' : supplementalStatus === 'awaiting_assessment' ? 'Le bilan du cours précédent doit être complété avant d’attribuer le prochain thème à retravailler.' : 'Le moniteur doit attribuer le thème précis de ce cours. Il sera visible ici avant la séance.'}</p>` : ''}
            ${objectives.length ? `<ul>${objectives.map((objective) => `<li><a href="livret-apprentissage.html?competence=${esc(objective.competency)}&objectif=${esc(objective.id)}">${esc(objective.title)}</a>${staff && objective.question ? `<p><strong>Question avant de démarrer :</strong> ${esc(objective.question)}</p>` : ''}</li>`).join('')}</ul>` : waitingSupplemental ? '' : `<p>${empty}</p>`}
            ${onlineObjectives.length ? `<div class="lg-online-prep"><h3>À préparer en ligne</h3><ul>${onlineObjectives.map(objective => `<li><a href="livret-apprentissage.html?competence=c4&amp;objectif=${objective.id}">${esc(objective.title)}</a></li>`).join('')}</ul></div>` : ''}</section>`;
    }
    function supplementalSchedule(entries, staff = false, summary = null) {
        entries = Array.isArray(entries) ? entries : [];
        const parisDate = value => {
            if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)) return null;
            const [year, month, day, hour, minute] = value.match(/\d+/g).slice(0, 5).map(Number);
            const calendar = new Date(0);
            calendar.setUTCFullYear(year, month - 1, day);
            if (calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day || hour > 23 || minute > 59) return null;
            const date = new Date(value);
            return Number.isFinite(date.getTime()) ? date : null;
        };
        const dateLabel = date => new Intl.DateTimeFormat('fr-FR', { timeZone:'Europe/Paris', weekday:'long', day:'numeric', month:'long', year:'numeric' }).format(date);
        const timeLabel = date => new Intl.DateTimeFormat('fr-FR', { timeZone:'Europe/Paris', hour:'2-digit', minute:'2-digit' }).format(date).replace(':', ' h ');
        const dateKey = date => new Intl.DateTimeFormat('en-CA', { timeZone:'Europe/Paris', year:'numeric', month:'2-digit', day:'2-digit' }).format(date);
        const waiting = {
            awaiting_assessment: ['Bilan précédent en attente', 'Le moniteur doit compléter le bilan précédent pour attribuer le thème de ce cours.'],
            needs_instructor_preparation: ['Thème à préparer par le moniteur', 'Le thème de ce cours doit être précisé par le moniteur. Il apparaîtra ici dès son attribution.'],
            all_acquired: ['Tous les thèmes sont acquis', 'Le moniteur doit confirmer le contenu de cette séance et ta préparation à l’examen.']
        };
        const cards = entries.filter(entry => entry && typeof entry === 'object').map(entry => {
            const start = parisDate(entry.startAt);
            const end = parisDate(entry.endAt);
            const validEnd = start && end && end > start;
            const timing = start ? `<time datetime="${esc(start.toISOString())}">${esc(dateLabel(start))} · ${esc(timeLabel(start))}</time>${validEnd ? ` – ${dateKey(start) !== dateKey(end) ? esc(dateLabel(end)) + ' · ' : ''}${esc(timeLabel(end))}` : '<span class="lg-supplemental-end-pending"> · Fin à confirmer</span>'}` : '<span>Horaire à confirmer</span>';
            const objective = entry.objective;
            const id = typeof objective?.id === 'string' ? objective.id : '';
            const competency = typeof objective?.competency === 'string' ? objective.competency : '';
            const validObjective = /^c[1-4]_\d{1,2}$/.test(id) && competency === id.split('_')[0] && typeof objective?.title === 'string' && objective.title.trim();
            const assigned = entry.status === 'assigned' && validObjective && (!entry.objectiveId || entry.objectiveId === id);
            const [state, explanation] = Object.prototype.hasOwnProperty.call(waiting, entry.status) ? waiting[entry.status] : waiting.needs_instructor_preparation;
            const theme = assigned
                ? `<p class="lg-supplemental-state">Thème attribué à ce cours${entry.source === 'instructor' ? ' par le moniteur' : ''}</p><h3>${esc(objective.title)}</h3><a class="lg-supplemental-link" href="livret-apprentissage.html?competence=${encodeURIComponent(competency)}&amp;objectif=${encodeURIComponent(id)}">${staff ? 'Voir les révisions de ce thème' : 'Réviser ce thème dans mon livret'}<span aria-hidden="true"> →</span></a>`
                : `<h3>${esc(state)}</h3><p>${esc(explanation)}</p>`;
            return `<li class="lg-supplemental-card ${assigned ? 'lg-supplemental-assigned' : 'lg-supplemental-pending'}"${entry.reservationId ? ` data-reservation-id="${esc(entry.reservationId)}"` : ''}><p class="lg-supplemental-date">${timing}</p><p class="lg-supplemental-instructor">Moniteur : ${esc(entry.instructor || 'à confirmer')}</p>${theme}</li>`;
        });
        const backlog = Array.isArray(summary?.remainingUnassignedThemes) ? summary.remainingUnassignedThemes
            : Array.isArray(summary?.reworkSummary) ? summary.reworkSummary.filter(objective => !objective?.reservationId)
                : Array.isArray(summary?.nonAcquiredObjectives) ? summary.nonAcquiredObjectives : [];
        const pending = [...new Map(backlog.filter(objective => objective && /^c[1-3]_\d{1,2}$/.test(objective.id)
            && typeof objective.title === 'string' && objective.title.trim() && Number(objective.level) !== 3)
            .map(objective => [objective.id, objective])).values()];
        const toPlan = pending.length ? `<div class="lg-supplemental-to-plan"><h3>Reste à planifier</h3><p>Ces thèmes non acquis ne sont pas encore rattachés à un cours réservé.</p><ul class="lg-supplemental-list">${pending.map(objective => `<li class="lg-supplemental-card"><h4>${esc(objective.title)}</h4><p><strong>1 cours de 45 minutes minimum</strong></p><a class="lg-supplemental-link" href="livret-apprentissage.html?competence=${encodeURIComponent(objective.id.split('_')[0])}&amp;objectif=${encodeURIComponent(objective.id)}">${staff ? 'Voir les révisions de ce thème' : 'Réviser ce thème dans mon livret'}<span aria-hidden="true"> →</span></a></li>`).join('')}</ul>${summary?.assessmentIncomplete ? '<p>Des bilans restent à compléter ; ce minimum peut évoluer.</p>' : ''}</div>` : '';
        if (!cards.length && !pending.length) return '';
        return `<section class="lg-supplemental-schedule"><h2>${staff ? 'Cours supplémentaires · thèmes à réviser' : 'Tes cours supplémentaires · thèmes à réviser'}</h2><p>Un thème précis par cours de 45 minutes, attribué à l’avance dès que le bilan précédent le permet.</p>${cards.length ? `<ol class="lg-supplemental-list">${cards.join('')}</ol>` : ''}${toPlan}<p class="lg-supplemental-note">Si un thème reste non acquis après le bilan du moniteur, un autre cours sur ce thème reste nécessaire. Aucun cours n’est réservé ou facturé automatiquement.</p></section>`;
    }
    function summary(plan = {}) {
        if (plan.atPackEnd) {
            const nonAcquired = plan.nonAcquiredObjectives || (plan.pendingObjectives || []).filter(item => item.level > 0 && item.level < 3);
            const unassessed = plan.unassessedPackObjectiveItems || plan.unassessedObjectiveItems || [];
            const minimum = Number(plan.minimumExtraLessons ?? nonAcquired.length);
            const incomplete = Boolean(plan.packAssessmentIncomplete ?? plan.assessmentIncomplete);
            const canBuyUnits = minimum > 0 && Boolean(plan.purchaseOptions) && !incomplete
                && !plan.assessmentIncomplete && plan.examWindow?.status !== 'expired';
            const unitUrl = '/espace-eleve.html' + '?minimumCourses=' + minimum + '&transmission=' + plan.transmission + '&quantity=' + minimum + '#mon-parcours-profile';
            const shortTitles = {
                c1_1:'Commandes et vérifications', c1_2:'Installation au volant', c1_3:'Volant et trajectoire',
                c1_4:'Démarrer et s’arrêter', c1_5:'Accélérer et freiner', c1_6:'Passer les vitesses',
                c1_7:'Diriger la voiture', c1_8:'Observer et avertir', c1_9:'Reculer et faire demi-tour',
                c2_7:'Stationnement', c3_8:'Conduite autonome'
            };
            const title = incomplete ? 'Bilan final en attente' : minimum > 0 ? 'Thèmes à retravailler'
                : plan.practicalReady ? 'Tous les thèmes sont acquis' : 'Thèmes du forfait acquis';
            const action = incomplete ? 'Ton moniteur doit terminer les évaluations de ce forfait.' : '';
            const evaluator = objective => objective.evaluation?.instructorName
                ? `<small>Évalué par ${esc(objective.evaluation.instructorName)}${objective.evaluation.evaluatedAt ? ` · ${esc(new Date(objective.evaluation.evaluatedAt).toLocaleDateString('fr-FR', { timeZone:'Europe/Paris' }))}` : ''}</small>` : '';
            return `<section class="lg-summary lg-end-card ${minimum > 0 ? 'lg-end-rework' : incomplete ? 'lg-end-waiting' : 'lg-end-ready'}">
                <p class="lg-end-eyebrow">Fin de ton pack · ${Number(plan.includedLessons || 0)} cours</p>
                <div class="lg-end-counts"><div class="lg-count-nonacquired"><strong data-nonacquired-count>${nonAcquired.length}</strong><span>thèmes non acquis</span></div><div class="lg-count-acquired"><strong data-acquired-count>${(plan.acquiredObjectives || []).length}</strong><span>thèmes acquis</span></div></div>
                <h2>${title}</h2>
                <${canBuyUnits ? 'a' : 'div'} class="lg-end-total" ${canBuyUnits ? `href="${unitUrl}" data-lg-pay="units" data-quantity="${minimum}" data-transmission="${plan.transmission}" aria-label="Mes ${minimum} cours supplémentaires"` : ''}><strong data-minimum-courses>${minimum > 0 || !incomplete ? minimum : '…'}</strong><span>${minimum > 0 ? `cours supplémentaire${minimum > 1 ? 's' : ''}<br><b>minimum à reprendre</b>` : incomplete ? 'En attente<br><b>du bilan du moniteur</b>' : 'cours supplémentaire<br><b>à reprendre</b>'}</span></${canBuyUnits ? 'a' : 'div'}>
                ${canBuyUnits ? `<a class="lg-minimum-cta" data-lg-minimum-link data-lg-pay="units" data-quantity="${minimum}" data-transmission="${plan.transmission}" href="${unitUrl}">Mes ${minimum} cours supplémentaires</a>` : ''}
                ${incomplete && minimum > 0 ? '<p class="lg-end-pending">Minimum provisoire : des évaluations manquent.</p>' : ''}
                ${nonAcquired.length ? `<h3>À retravailler</h3><ul class="lg-end-themes">${nonAcquired.map(objective => `<li><span>${esc(shortTitles[objective.id] || objective.title)}</span><b>1 cours min.</b></li>`).join('')}</ul>` : ''}
                <p class="lg-end-action">${action}</p>
                ${plan.examWindow?.deadline_at ? `<p class="lg-unit-deadline"><strong>Délai de ton pack : jusqu’au ${esc(new Date(plan.examWindow.deadline_at).toLocaleDateString('fr-FR',{timeZone:'Europe/Paris'}))}${plan.examWindow.status === 'expired' ? ' · dépassé' : ''}.</strong></p>` : plan.examWindow?.status === 'review' ? '<p class="lg-unit-deadline"><strong>Ton délai d’examen doit être vérifié par l’agence.</strong></p>' : ''}
                ${minimum > 0 && !incomplete && plan.purchaseOptions ? `<div data-lg-options="${esc(encodeURIComponent(JSON.stringify({...plan.purchaseOptions,unitsBlocked:!canBuyUnits})))}">${purchaseChoices({...plan.purchaseOptions,unitsBlocked:!canBuyUnits})}</div>` : ''}
                <details class="lg-end-details"><summary>Voir le détail du bilan</summary>
                    <p>Un cours de 45 minutes minimum par thème non acquis. Le moniteur devra ensuite valider les thèmes « Acquis ». D’autres cours peuvent être nécessaires selon les progrès.</p>
                    ${nonAcquired.length ? `<ul>${nonAcquired.map(objective => `<li>${esc(objective.title)}${evaluator(objective)}</li>`).join('')}</ul>` : ''}
                    ${unassessed.length ? `<h3>Évaluations en attente (${unassessed.length})</h3><ul>${unassessed.map(objective => `<li>${esc(objective.title)}</li>`).join('')}</ul><p>Le minimum sera actualisé après ces évaluations.</p>` : ''}
                    ${plan.missingReports ? `<p>${Number(plan.missingReports)} cours avec un bilan à compléter.</p>` : ''}
                    <p>Compétence 4 : parcours en ligne à compléter. La présentation à l’examen doit être confirmée par le moniteur.</p>
                </details></section>`;
        }
        return `<section class="lg-summary"><h2>Suivi du forfait · ${Number(plan.includedLessons || 0)} cours</h2>
            <dl class="lg-metrics"><div><dt>Cours réalisés</dt><dd>${Number(plan.completedLessons || 0)}</dd></div></dl>
            ${plan.missingReports ? `<p class="lg-alert">${Number(plan.missingReports)} cours avec un bilan à compléter.</p>` : ''}
            <p>Les thèmes à retravailler seront repris dans le bilan de fin de forfait.</p></section>`;
    }
    function history(reports = []) {
        const assessedAt = value => {
            const date = new Date(value);
            return value && Number.isFinite(date.getTime()) ? `<time datetime="${esc(date.toISOString())}">${esc(date.toLocaleString('fr-FR', { timeZone:'Europe/Paris', day:'numeric', month:'long', year:'numeric', hour:'2-digit', minute:'2-digit' }))}</time>` : '';
        };
        return `<section class="lg-history"><h2>Bilans pédagogiques</h2>${reports.length ? reports.map((report) => {
            const unitCount = Number(report.unit_count ?? report.supplemental_unit_count);
            const unitReport = Number.isInteger(unitCount) && unitCount > 0;
            const completedUnits = Number.isInteger(Number(report.completed_unit_count)) ? Number(report.completed_unit_count)
                : new Set((report.objective_assessments || report.supplemental_unit_assessments || []).map(objective => Number(objective.unit_index))
                    .filter(index => Number.isInteger(index) && index > 0 && index <= unitCount)).size;
            const partial = unitReport && (report.is_partial_assessment || report.report_complete === false || completedUnits < unitCount);
            const standalone = report.assessment_source === 'standalone_admin';
            const heading = standalone ? 'Bilan hors séance' : unitReport ? partial
                ? `Bilan partiel · ${completedUnits} / ${unitCount} cours de 45 minutes évalués`
                : `Bilan du créneau · ${completedUnits} / ${unitCount} cours de 45 minutes évalués`
                : report.is_preparation ? 'Cours préparé' : `Cours ${Number(report.course_number || 1)}`;
            const headingDate = standalone ? assessedAt(report.lesson_date) : '';
            return `<article><h3>${heading} · ${esc(standalone ? 'Administration' : report.instructor_name || 'Moniteur')}</h3>${headingDate}<p>${esc(report.summary || '')}</p>${partial ? '<p>Les autres cours de ce créneau attendent leur propre bilan. Ils ne sont pas indiqués comme évalués.</p>' : ''}<ul>${(report.objective_assessments || []).map((objective) => {
                const unitIndex = Number(objective.unit_index);
                const unitLabel = Number.isInteger(unitIndex) && unitIndex > 0 ? `<span class="lg-history-unit">Cours de 45 minutes n° ${unitIndex} · </span>` : '';
                const date = unitLabel ? assessedAt(objective.assessed_at) : '';
                return `<li>${unitLabel}${esc(objective.title)} <strong class="lg-state ${objective.level === 3 ? 'lg-acquired' : ''}">${objective.level === 3 ? 'Acquis' : objective.level > 0 ? 'En cours d’acquisition' : 'À travailler'}</strong>${date ? `<p>Bilan enregistré le ${date}</p>` : ''}</li>`;
            }).join('')}</ul>${report.next_objective ? `<p><strong>Prochain cours :</strong> ${esc(report.next_objective)}</p>` : ''}</article>`;
        }).join('') : '<p>Le premier bilan apparaîtra après le cours évalué.</p>'}</section>`;
    }
    root.BreteuilLessonUI = { revisions, supplementalSchedule, summary, history, purchaseChoices };
})(window);
