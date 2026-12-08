(() => {
    'use strict';

    const form = document.getElementById('prospectOfferForm');
    if (!form) return;

    const endpoint = '/.netlify/functions/admin-prospect-offer';
    const contactFields = ['firstName', 'lastName', 'email'];
    const fields = [...contactFields, 'category'];
    const courseCounts = new Map([
        ['manuelle', { options: [5, 10, 20], defaultCount: 20 }],
        ['automatique', { options: [5, 10, 13], defaultCount: 13 }]
    ]);
    const categoryInput = form.elements.category;
    const courseCountInput = form.elements.courseCount;
    const courseCountChoice = document.getElementById('prospectOfferCourseChoice');
    const generate = document.getElementById('prospectOfferGenerate');
    const feedback = document.getElementById('prospectOfferFeedback');
    const preview = document.getElementById('prospectOfferPreview');
    const previewTitle = document.getElementById('prospectOfferPreviewTitle');
    const recipient = document.getElementById('prospectOfferRecipient');
    const category = document.getElementById('prospectOfferCategory');
    const subject = document.getElementById('prospectOfferSubject');
    const period = document.getElementById('prospectOfferPeriod');
    const frame = document.getElementById('prospectOfferFrame');
    const consent = document.getElementById('prospectOfferConsent');
    const send = document.getElementById('prospectOfferSend');

    let approvedPreview = null;
    let busy = '';
    let revision = 0;

    function setFeedback(message = '', state = '') {
        feedback.textContent = message;
        feedback.dataset.state = state;
    }

    function readOnlyPreview() {
        return window.BreteuilLocalLessonSchedulePreview?.readOnly === true;
    }

    function syncControls() {
        generate.disabled = Boolean(busy);
        for (const field of fields) form.elements[field].disabled = busy === 'send';
        courseCountInput.disabled = courseCountChoice.hidden || busy === 'send';
        consent.disabled = busy === 'send';
        send.disabled = Boolean(busy) || !approvedPreview || !consent.checked || readOnlyPreview();
    }

    function clearPreview() {
        approvedPreview = null;
        preview.hidden = true;
        consent.checked = false;
        frame.removeAttribute('srcdoc');
        recipient.textContent = '';
        category.textContent = '';
        subject.textContent = '';
        period.textContent = '';
        syncControls();
    }

    function formValues() {
        const values = Object.fromEntries(fields.map((field) => [field, form.elements[field].value.trim()]));
        if (courseCounts.has(values.category)) values.courseCount = Number(courseCountInput.value);
        return values;
    }

    function matchesForm(values) {
        const current = formValues();
        return fields.every((field) => current[field] === values[field]) && current.courseCount === values.courseCount;
    }

    function loadCourseCounts() {
        const selection = courseCounts.get(categoryInput.value);
        courseCountChoice.hidden = !selection;
        const options = selection?.options || [];
        courseCountInput.replaceChildren(...options.map((count) => new Option(`${count} cours`, count)));
        if (selection) courseCountInput.value = String(selection.defaultCount);
    }

    function campaignText(campaign) {
        const labels = {
            standard: 'Breteuil · hors fête', 'black-friday': 'Black Friday', noel: 'Noël',
            'nouvel-an': 'Nouvel An', 'saint-valentin': 'Saint-Valentin', paques: 'Pâques',
            'paques-printemps': 'Pâques · vacances de printemps', halloween: 'Halloween',
        };
        if (typeof campaign === 'string') return labels[campaign] || 'Hors campagne';
        if (!campaign) return 'Hors campagne';
        const interval = campaign.period || campaign.periodLabel || [campaign.start, campaign.end].filter(Boolean).join(' au ');
        return [campaign.label, interval].filter(Boolean).join(' · ') || 'Hors campagne';
    }

    async function request(body) {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('AUTH_REQUIRED');
        const response = await fetch(endpoint, {
            method: 'POST',
            cache: 'no-store',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.ok) {
            if (response.status === 401) throw new Error('AUTH_REQUIRED');
            if (response.status === 403) throw new Error('FORBIDDEN');
            throw new Error(result?.error || 'REQUEST_FAILED');
        }
        return result;
    }

    function errorText(error, fallback) {
        if (['AUTH_REQUIRED', 'SESSION_EXPIRED'].includes(error.message)) {
            return 'Reconnectez-vous à votre espace pour continuer.';
        }
        if (error.message === 'FORBIDDEN') return 'Votre compte ne peut pas effectuer cette action.';
        if (error.message === 'PREVIEW_CHANGED') return 'La période ou l’offre a changé. Générez un nouvel aperçu avant de valider.';
        if (error.message === 'INVALID_OFFER_CATEGORY') return 'Choisissez une catégorie de forfaits proposée dans le formulaire.';
        if (error.message === 'INVALID_OFFER_COURSE_COUNT') return 'Choisissez un nombre de cours proposé pour cette catégorie.';
        if (error.message === 'PROSPECT_INELIGIBLE') return 'Cette adresse est déjà inscrite ou s’est désabonnée.';
        if (error.message === 'PROSPECT_OFFER_EXISTS') return 'Une offre a déjà été mise en attente ou envoyée à cette adresse.';
        return fallback;
    }

    loadCourseCounts();
    syncControls();
    form.addEventListener('input', (event) => {
        if (event.target === categoryInput) loadCourseCounts();
        revision += 1;
        clearPreview();
        setFeedback();
    });
    consent.addEventListener('change', syncControls);

    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (busy) return;
        const values = formValues();
        if (contactFields.some((field) => !values[field])) {
            setFeedback('Renseignez le prénom, le nom et l’adresse e-mail du prospect.', 'error');
            return;
        }
        if (!values.category) {
            setFeedback('Choisissez une catégorie de forfaits.', 'error');
            categoryInput.focus();
            return;
        }
        const courseSelection = courseCounts.get(values.category);
        if (courseSelection && !courseSelection.options.includes(values.courseCount)) {
            setFeedback('Choisissez un nombre de cours proposé pour cette catégorie.', 'error');
            courseCountInput.focus();
            return;
        }

        const requestedRevision = revision;
        busy = 'preview';
        clearPreview();
        setFeedback('Préparation du mail…');
        try {
            const result = await request({ action: 'preview', ...values });
            if (requestedRevision !== revision || !matchesForm(values)) return;
            const mail = result.preview;
            if (!mail?.approval || typeof mail.subject !== 'string' || typeof mail.html !== 'string') {
                throw new Error('INVALID_PREVIEW');
            }

            approvedPreview = { values, approval: mail.approval };
            recipient.textContent = `${values.firstName} ${values.lastName} <${values.email}>`;
            const categoryLabel = categoryInput.selectedOptions[0]?.textContent.trim() || '';
            category.textContent = values.courseCount ? `${categoryLabel} · ${values.courseCount} cours` : categoryLabel;
            subject.textContent = mail.subject;
            period.textContent = campaignText(mail.campaign);
            frame.srcdoc = mail.html;
            preview.hidden = false;
            setFeedback(readOnlyPreview() ? 'Aperçu en lecture seule. L’envoi est désactivé.' : 'Aperçu prêt à relire.');
            previewTitle.focus();
        } catch (error) {
            if (requestedRevision === revision) {
                setFeedback(errorText(error, 'Le mail n’a pas pu être préparé. Vérifiez le formulaire puis réessayez.'), 'error');
            }
        } finally {
            busy = '';
            syncControls();
        }
    });

    send.addEventListener('click', async () => {
        if (busy || !approvedPreview || !consent.checked || readOnlyPreview()) return;
        const { values, approval } = approvedPreview;
        if (!matchesForm(values)) {
            clearPreview();
            setFeedback('Le formulaire a changé. Générez un nouvel aperçu.', 'error');
            return;
        }

        busy = 'send';
        syncControls();
        setFeedback('Validation de l’envoi…');
        try {
            const result = await request({ action: 'send', ...values, approval, consent: true });
            const status = {
                queued: 'L’envoi est en file d’attente.',
                sent: 'Le mail a été envoyé.',
                duplicate: 'Cet envoi a déjà été pris en compte.',
            };
            if (!Object.hasOwn(status, result.status)) throw new Error('UNKNOWN_SEND_STATUS');
            setFeedback(status[result.status]);
        } catch (error) {
            setFeedback(errorText(error, 'L’envoi n’a pas pu être confirmé. Vérifiez son état avant de réessayer.'), 'error');
        } finally {
            busy = '';
            clearPreview();
            feedback.focus();
        }
    });
})();
