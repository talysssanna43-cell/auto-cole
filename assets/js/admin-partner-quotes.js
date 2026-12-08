(() => {
    'use strict';

    const panel = document.getElementById('partnerQuoteReviewPanel');
    if (!panel) return;

    const get = id => document.getElementById(id);
    const list = get('partnerQuoteReviewList');
    const dialog = get('partnerQuoteReviewDialog');
    const form = get('partnerQuoteReviewForm');
    const fields = get('partnerQuoteReviewFields');
    const training = get('partnerQuoteTrainingProgram');
    const trainingRate = get('partnerQuoteTrainingRate');
    const feedback = get('partnerQuoteReviewFeedback');
    const dialogError = get('partnerQuoteReviewError');
    const formatMoney = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });
    const formatDate = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'medium', timeZone: 'Europe/Paris' });
    const formatRate = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 2 });
    const parisDate = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
    });
    let rows = [];
    let selected = null;
    let read = null;
    let readToken = null;
    let revision = 0;
    const trainingTextFields = ['objectives', 'content', 'means', 'delivery', 'tracking', 'assessment', 'payment_terms'];

    function currentToken() {
        const user = window.authenticatedUser || window.authSession?.getCachedUser?.();
        return (user?.app_role || user?.role) === 'admin' ? window.authSession?.getToken?.() : null;
    }

    async function request(token, body, query = '') {
        const reply = await fetch('/.netlify/functions/admin-partner-quotes' + query, {
            method: body ? 'POST' : 'GET',
            headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            cache: 'no-store',
            ...(body ? { body: JSON.stringify(body) } : {})
        });
        const result = await reply.json().catch(() => ({}));
        if (!reply.ok || !result.ok) {
            const error = new Error(result.error || 'PARTNER_QUOTE_UNAVAILABLE');
            error.nextAvailableDate = result.next_available_date;
            error.minEndDate = result.plan?.min_end_date;
            throw error;
        }
        return result;
    }

    function label(value, tag = 'span') {
        const element = document.createElement(tag);
        element.textContent = value;
        return element;
    }

    function showCodeOption(element, option) {
        element.textContent = option === 'with_code' ? 'Examen du code inclus'
            : option === 'without_code' ? 'Sans code' : 'Option code non renseignée';
        element.toggleAttribute('data-code-included', option === 'with_code');
        return element;
    }

    function button(text, attribute, value, primary = false) {
        const element = label(text, 'button');
        element.type = 'button';
        element.className = primary ? 'prospect-offer-button' : 'btn-refresh';
        element.setAttribute(attribute, value);
        return element;
    }

    function render(result) {
        rows = result.requests;
        const pending = result.count ?? rows.filter(row => row.status === 'requested').length;
        get('partnerQuoteReviewCount').textContent = pending
            ? pending + (pending === 1 ? ' demande à valider' : ' demandes à valider')
            : 'Aucune demande à valider';
        list.replaceChildren(...rows.map(row => {
            const card = document.createElement('article');
            card.className = 'partner-quote-row';
            const identity = document.createElement('div');
            identity.className = 'partner-quote-identity';
            const estimate = row.estimate;
            const firm = row.approved_quote;
            const code = showCodeOption(label(''), row.code_option);
            code.className = 'partner-quote-code';
            identity.append(
                label(estimate.organisme || 'Organisme partenaire', 'strong'),
                label([estimate.prenom, estimate.nom, estimate.offerName].filter(Boolean).join(' · ')),
                code,
            );
            const lessons = (firm || estimate).partnerAdditionalLessons;
            if (lessons) identity.append(label(`${lessons.baseCourses} cours du pack + ${lessons.additionalCourses} ajoutés · ${lessons.totalCourses} cours au total`, 'small'));
            identity.append(label([firm?.reference || estimate.reference, formatMoney.format((firm?.amountCents ?? estimate.amountCents) / 100)].join(' · '), 'small'));
            if (firm?.validUntil) identity.append(label('Valable jusqu’au ' + formatDate.format(new Date(firm.validUntil)), 'small'));
            const actions = document.createElement('div');
            actions.className = 'partner-quote-actions';
            if (row.status === 'requested') {
                actions.append(button('Examiner', 'data-review-quote', row.id, true));
            } else if (row.status === 'approved') {
                actions.append(button('Télécharger le devis', 'data-download-review-quote', row.id));
                if (firm?.buyer?.type === 'organization') {
                    actions.append(button('Préparer la facture', 'data-organization-invoice-quote', row.id));
                    const fundingLink = label('Suivre le financement', 'a');
                    fundingLink.className = 'funding-quote-link';
                    fundingLink.href = '/admin-suivi-financeurs.html?quote_id=' + encodeURIComponent(row.id);
                    actions.append(fundingLink);
                }
            } else {
                actions.append(label('Demande non validée'));
            }
            card.append(identity, actions);
            return card;
        }));
    }

    function load(force = false) {
        const token = currentToken();
        if (!token) {
            panel.hidden = true;
            return Promise.resolve();
        }
        if (!force && read && readToken === token) return read;
        const run = ++revision;
        readToken = token;
        panel.hidden = false;
        feedback.textContent = '';
        const pending = request(token).then(result => {
            if (currentToken() === token && run === revision) render(result);
        }).catch(() => {
            if (currentToken() === token && run === revision) {
                feedback.textContent = 'Les demandes de devis sont indisponibles. Utilisez Actualiser pour réessayer.';
            }
        }).finally(() => {
            if (read === pending) read = null;
        });
        read = pending;
        return pending;
    }

    function input(name, title, { type = 'text', value = '', required = true, wide = false, ...attributes } = {}) {
        const wrapper = label(title, 'label');
        wrapper.classList.toggle('partner-quote-review-wide', wide);
        const field = document.createElement(type === 'textarea' ? 'textarea' : 'input');
        if (type !== 'textarea') field.type = type;
        field.name = name;
        field.value = value;
        field.required = required;
        for (const [key, data] of Object.entries(attributes)) field.setAttribute(key, data);
        wrapper.appendChild(field);
        return wrapper;
    }

    function durationMinutes(value) {
        const time = /^(\d+)(?::([0-5]\d))?$/.exec(String(value ?? '').trim());
        if (!time) return null;
        const minutes = Number(time[1]) * 60 + Number(time[2] ?? 0);
        return Number.isSafeInteger(minutes) ? minutes : null;
    }

    function showTrainingRate() {
        const onsite = durationMinutes(training.querySelector('[name="training_onsite_hours"]').value);
        const remote = durationMinutes(training.querySelector('[name="training_remote_hours"]').value);
        const total = onsite + remote;
        const valid = onsite !== null && remote !== null && Number.isSafeInteger(total) && total > 0;
        const hours = Math.floor(total / 60);
        const minutes = total % 60;
        trainingRate.hidden = !valid;
        trainingRate.textContent = valid
            ? `Total ${hours} h${minutes ? ' ' + String(minutes).padStart(2, '0') : ''} · ${formatRate.format(remote / total)} à distance`
            : '';
    }

    function validDate(value) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
        const date = new Date(value + 'T12:00:00Z');
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
    }

    function trainingProgram(values) {
        const fields = Object.fromEntries(trainingTextFields.map(name => [name, String(values[`training_${name}`] ?? '').trim()]));
        if (Object.values(fields).some(value => !value)) throw Error('QUOTE_TRAINING_PROGRAM_REQUIRED');
        const starts_on = values.training_starts_on;
        const ends_on = values.training_ends_on;
        if (!validDate(starts_on) || !validDate(ends_on) || ends_on < starts_on) throw Error('INVALID_QUOTE_TRAINING_DATES');
        const onsite_minutes = durationMinutes(values.training_onsite_hours);
        const remote_minutes = durationMinutes(values.training_remote_hours);
        const total = onsite_minutes + remote_minutes;
        if (onsite_minutes === null || remote_minutes === null || !Number.isSafeInteger(total) || total < 1) {
            throw Error('INVALID_QUOTE_TRAINING_DURATION');
        }
        return { ...fields, starts_on, ends_on, onsite_minutes, remote_minutes };
    }

    function showTrainingProgram(row) {
        const proposal = row.proposed_training_program || row.estimate.trainingProgram;
        const datedByPartner = Boolean(row.estimate.drivingCalendar && proposal);
        const duration = minutes => Number.isSafeInteger(minutes)
            ? `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}` : '';
        const values = proposal ? {
            ...proposal,
            onsite_hours: duration(proposal.onsite_minutes),
            remote_hours: duration(proposal.remote_minutes),
            payment_terms: ''
        } : {};
        for (const field of training.querySelectorAll('[name]')) {
            const key = field.name.replace(/^training_/, '');
            field.value = values[key] || '';
            field.readOnly = datedByPartner && key !== 'payment_terms';
        }
        get('partnerQuoteTrainingHint').textContent = datedByPartner
            ? 'Programme calculé à partir du pack. Dates de conduite proposées par le partenaire.'
            : 'Ces informations figurent dans l’annexe du devis validé.';
        get('partnerQuoteTrainingHoursHint').hidden = datedByPartner;
        showTrainingRate();
    }

    function showReview(row) {
        selected = row;
        dialogError.textContent = '';
        const estimate = row.estimate;
        get('partnerQuoteReviewRecipient').textContent = [estimate.organisme, estimate.prenom, estimate.nom, estimate.offerName].filter(Boolean).join(' · ');
        showCodeOption(get('partnerQuoteReviewCode'), row.code_option);
        const buyerLabel = label('Destinataire du devis', 'label');
        const buyer = document.createElement('select');
        buyer.name = 'buyer_type';
        buyer.required = true;
        for (const [value, display] of [['', 'Choisir le destinataire'], ['organization', 'Organisme partenaire acheteur'], ['student', 'Candidat']]) {
            const option = label(display, 'option');
            option.value = value;
            buyer.appendChild(option);
        }
        buyerLabel.appendChild(buyer);
        const buyerName = input('buyer_name', 'Nom ou raison sociale', { maxlength: '180' });
        const buyerAddress = input('buyer_address', 'Adresse complète du destinataire', { maxlength: '360', wide: true });
        const buyerEmail = input('buyer_email', 'E-mail du destinataire', { type: 'email', maxlength: '254' });
        const siren = input('buyer_siren', 'SIREN de l’organisme', { required: false, inputmode: 'numeric', pattern: '[0-9]{9}', maxlength: '9' });
        const vat = input('buyer_vat_number', 'N° de TVA, si applicable', { required: false, maxlength: '24' });
        siren.hidden = vat.hidden = true;
        buyer.addEventListener('change', () => {
            const organizationBuyer = buyer.value === 'organization';
            buyerName.querySelector('input').value = buyer.value === 'organization'
                ? row.organization.name
                : buyer.value === 'student' ? [row.candidate.prenom, row.candidate.nom].filter(Boolean).join(' ') : '';
            buyerAddress.querySelector('input').value = organizationBuyer ? row.organization.address : '';
            buyerEmail.querySelector('input').value = organizationBuyer ? row.organization.email : buyer.value === 'student' ? row.candidate.email : '';
            siren.hidden = vat.hidden = !organizationBuyer;
            for (const field of [siren, vat]) field.querySelector('input').disabled = !organizationBuyer;
            siren.querySelector('input').value = organizationBuyer ? row.organization.siren || '' : '';
            vat.querySelector('input').value = organizationBuyer ? row.organization.vat_number || '' : '';
        });
        const exam = estimate.partnerExamBundle;
        const lessons = estimate.partnerAdditionalLessons;
        const codeCents = exam ? exam.theoryCents + (exam.preparationCents || 0) : 0;
        const fixedCents = (exam?.accompanimentCents || 0) + codeCents + (lessons?.amountCents || 0);
        const amount = input('amount_eur', 'Prix TTC en euros', {
            type: 'number', value: (estimate.amountCents / 100).toFixed(2),
            min: (Math.max(1, fixedCents) / 100).toFixed(2), step: '0.01'
        });
        if (exam) {
            const breakdown = label('', 'small');
            const fixed = [
                `Accompagnement à l’examen pratique ${formatMoney.format(exam.accompanimentCents / 100)}`,
                codeCents ? `Examen du code inclus ${formatMoney.format(codeCents / 100)}` : 'Formule sans code',
                ...(lessons ? [`${lessons.additionalCourses} cours ajoutés à ${formatMoney.format(lessons.unitCents / 100)} · ${formatMoney.format(lessons.amountCents / 100)} TTC`] : [])
            ].join('. ') + '.';
            const subtotal = () => {
                const cents = Math.round(Number(amount.querySelector('input').value) * 100) - fixedCents;
                breakdown.textContent = cents >= 0
                    ? `Forfait de base : ${formatMoney.format(cents / 100)} TTC. ${fixed}`
                    : `Prévoir au moins ${formatMoney.format(fixedCents / 100)} TTC pour les prestations comprises. ${fixed}`;
            };
            subtotal();
            amount.querySelector('input').addEventListener('input', subtotal);
            amount.appendChild(breakdown);
        }
        fields.replaceChildren(
            amount,
            input('valid_until', 'Valable jusqu’au', { type: 'date', min: parisDate.format(new Date()) }),
            buyerLabel, buyerName, buyerAddress, buyerEmail, siren, vat,
            input('included', 'Prestations et durées', { type: 'textarea', value: (estimate.packDetails?.included || []).join('\n'), rows: '5', maxlength: '2800', wide: true }),
            input('supplies', 'Frais administratifs et fournitures inclus', { type: 'textarea', rows: '2', maxlength: '1000', wide: true, placeholder: 'Précisez chaque élément inclus ou indiquez « Aucun ».' }),
            input('excluded', 'Frais et prestations à régler en plus', { type: 'textarea', value: (estimate.packDetails?.notIncluded || []).join('\n'), rows: '4', maxlength: '1800', wide: true }),
            ...(estimate.drivingCalendar ? [] : [input('duration', 'Répartition Code et conduite, dont les heures au-delà du minimum applicable', { type: 'textarea', rows: '2', maxlength: '500', wide: true })]),
            input('conditions', 'Conditions de la formation, de l’examen et du dossier', { type: 'textarea', rows: '3', maxlength: '1800', wide: true })
        );
        showTrainingProgram(row);
        dialog.showModal();
    }

    function download(result) {
        const bytes = Uint8Array.from(atob(result.pdf), value => value.charCodeAt(0));
        const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = result.reference + '.pdf';
        anchor.click();
        setTimeout(() => URL.revokeObjectURL(url), 30000);
    }

    list.addEventListener('click', async event => {
        const trigger = event.target.closest('button');
        if (!trigger) return;
        const row = rows.find(item => item.id === (trigger.dataset.reviewQuote || trigger.dataset.downloadReviewQuote));
        if (!row) return;
        if (trigger.dataset.reviewQuote) {
            showReview(row);
            return;
        }
        const token = currentToken();
        if (!token) return;
        trigger.disabled = true;
        try {
            const result = await request(token, { action: 'download', request_id: row.id });
            if (currentToken() === token) download(result);
        } catch {
            feedback.textContent = 'Le devis est indisponible. Réessayez dans un instant.';
        } finally {
            trigger.disabled = false;
        }
    });

    form.addEventListener('submit', async event => {
        event.preventDefault();
        const token = currentToken();
        if (!selected || !token) return;
        const submit = form.querySelector('[type="submit"]');
        if (submit.disabled) return;
        submit.disabled = true;
        dialogError.textContent = '';
        const values = Object.fromEntries(new FormData(form));
        const lines = value => String(value || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
        try {
            await request(token, {
                action: 'approve', request_id: selected.id, expected_revision: selected.revision,
                amount_cents: Math.round(Number(values.amount_eur) * 100), valid_until: values.valid_until,
                buyer_type: values.buyer_type, buyer_name: values.buyer_name, buyer_address: values.buyer_address,
                buyer_email: values.buyer_email, buyer_siren: values.buyer_siren, buyer_vat_number: values.buyer_vat_number,
                included: [...lines(values.included), `Frais administratifs et fournitures inclus (${lines(values.supplies).join(', ')})`],
                not_included: lines(values.excluded),
                conditions: [...lines(values.duration), ...lines(values.conditions)],
                training_program: trainingProgram(values)
            });
            if (currentToken() !== token) return;
            dialog.close();
            await load(true);
            feedback.textContent = 'Devis validé et disponible dans l’espace de l’organisme.';
            window.dispatchEvent(new Event('contact-badge-refresh'));
        } catch (error) {
            const message = {
                QUOTE_AMOUNT_BELOW_EXAM_FEES: 'Le montant TTC doit couvrir les prestations au tarif fixé dans le devis.',
                QUOTE_DRIVING_START_UNAVAILABLE: error.nextAvailableDate
                    ? `La date de début proposée n’est plus disponible. Le prochain jour libre est le ${formatDate.format(new Date(error.nextAvailableDate + 'T12:00:00Z'))}. Demandez un calendrier actualisé au partenaire.`
                    : 'La date de début proposée n’est plus disponible. Demandez un calendrier actualisé au partenaire.',
                QUOTE_DRIVING_END_TOO_SOON: error.minEndDate
                    ? `Avec les créneaux libres, la formation peut finir au plus tôt le ${formatDate.format(new Date(error.minEndDate + 'T12:00:00Z'))}. Demandez un calendrier actualisé au partenaire.`
                    : 'La date de fin proposée est trop proche. Demandez un calendrier actualisé au partenaire.',
                QUOTE_DRIVING_MONTH_UNAVAILABLE: 'Les créneaux ne permettent plus de terminer la formation accélérée en 30 jours à partir de ce départ. Demandez une nouvelle date de début au partenaire.',
                QUOTE_DRIVING_CAPACITY_UNAVAILABLE: 'Les créneaux sont insuffisants pour planifier tous les cours. Demandez un calendrier actualisé au partenaire.',
                QUOTE_DRIVING_CALENDAR_UNAVAILABLE: 'Le planning de conduite est temporairement indisponible. Réessayez dans un instant.',
                QUOTE_TRAINING_PROGRAM_REQUIRED: 'Renseignez le programme de formation avant de valider le devis.',
                INVALID_QUOTE_TRAINING_PROGRAM: 'Vérifiez les informations du programme de formation.',
                INVALID_QUOTE_TRAINING_DATES: 'Indiquez les dates prévues de début et de fin. La fin doit être à la date de début ou après.',
                INVALID_QUOTE_TRAINING_DURATION: 'Vérifiez les durées prévues. Utilisez le format h:mm et indiquez au moins une minute de formation au total.'
            }[error.message];
            dialogError.textContent = message || (/REVISION|ALREADY_REVIEWED/.test(error.message)
                ? 'Cette demande a été modifiée. Fermez la fiche et ouvrez-la de nouveau.'
                : 'Le devis n’a pas pu être validé. Vérifiez les informations puis réessayez.');
            if (/REVISION|ALREADY_REVIEWED/.test(error.message)) load(true);
        } finally {
            submit.disabled = false;
        }
    });

    training.addEventListener('input', event => {
        if (['training_onsite_hours', 'training_remote_hours'].includes(event.target.name)) showTrainingRate();
    });
    get('partnerQuoteReviewClose').addEventListener('click', () => dialog.close());
    get('adminContactRefresh').addEventListener('click', () => load(true));
    window.addEventListener('partner-quote-count-changed', () => load());
    window.addEventListener('auth-session-ready', () => load());
    load();
})();
