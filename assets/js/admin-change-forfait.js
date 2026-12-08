// ===== CHANGEMENT DE FORFAIT ELEVE =====

const changeForfaitCatalog = Object.freeze({
    'tarif-chill-5': { label: 'Chill boite manuelle', price: 245, courses: 5, transmission: 'manual', group: 'Permis Chill' },
    'tarif-chill-10': { label: 'Chill boite manuelle', price: 495, courses: 10, transmission: 'manual', group: 'Permis Chill' },
    'tarif-chill-20': { label: 'Chill boite manuelle', price: 799, courses: 20, transmission: 'manual', group: 'Permis Chill' },
    'tarif-chill-25': { label: 'Chill boite manuelle', price: 999, courses: 25, transmission: 'manual', group: 'Permis Chill' },
    'tarif-chill-30': { label: 'Chill boite manuelle', price: 1149, courses: 30, transmission: 'manual', group: 'Ancien pack', legacy: true },
    'tarif-premium-5': { label: 'Premium boite manuelle', price: 389, courses: 5, transmission: 'manual', group: 'Permis Premium' },
    'tarif-premium-10': { label: 'Premium boite manuelle', price: 595, courses: 10, transmission: 'manual', group: 'Permis Premium' },
    'tarif-premium-20': { label: 'Premium boite manuelle', price: 829, courses: 20, transmission: 'manual', group: 'Permis Premium' },
    'tarif-premium-25': { label: 'Premium boite manuelle', price: 1095, courses: 25, transmission: 'manual', group: 'Permis Premium' },
    'tarif-premium-30': { label: 'Premium boite manuelle', price: 1249, courses: 30, transmission: 'manual', group: 'Ancien pack', legacy: true },
    'tarif-accelere-5': { label: 'Accelere boite manuelle', price: 495, courses: 5, transmission: 'manual', group: 'Permis Accelere' },
    'tarif-accelere-10': { label: 'Accelere boite manuelle', price: 745, courses: 10, transmission: 'manual', group: 'Permis Accelere' },
    'tarif-accelere-20': { label: 'Accelere boite manuelle', price: 965, courses: 20, transmission: 'manual', group: 'Permis Accelere' },
    'tarif-accelere-25': { label: 'Accelere boite manuelle', price: 1199, courses: 25, transmission: 'manual', group: 'Permis Accelere' },
    'tarif-accelere-30': { label: 'Accelere boite manuelle', price: 1399, courses: 30, transmission: 'manual', group: 'Ancien pack', legacy: true },
    'tarif-chill-auto-5': { label: 'Chill boite automatique', price: 269, courses: 5, transmission: 'auto', group: 'Chill BA' },
    'tarif-chill-auto-10': { label: 'Chill boite automatique', price: 535, courses: 10, transmission: 'auto', group: 'Chill BA' },
    'tarif-chill-auto-13': { label: 'Chill boite automatique', price: 565, courses: 13, transmission: 'auto', group: 'Chill BA' },
    'tarif-premium-auto-5': { label: 'Premium boite automatique', price: 379, courses: 5, transmission: 'auto', group: 'Premium BA' },
    'tarif-premium-auto-10': { label: 'Premium boite automatique', price: 595, courses: 10, transmission: 'auto', group: 'Premium BA' },
    'tarif-premium-auto-13': { label: 'Premium boite automatique', price: 599, courses: 13, transmission: 'auto', group: 'Premium BA' },
    'tarif-accelere-auto-5': { label: 'Accelere boite automatique', price: 499, courses: 5, transmission: 'auto', group: 'Accelere BA' },
    'tarif-accelere-auto-10': { label: 'Accelere boite automatique', price: 645, courses: 10, transmission: 'auto', group: 'Accelere BA' },
    'tarif-accelere-auto-13': { label: 'Accelere boite automatique', price: 775, courses: 13, transmission: 'auto', group: 'Accelere BA' },
    'tarif-aac-20': { label: 'Conduite accompagnee', price: 889, courses: 20, transmission: 'manual', group: 'AAC' },
    'tarif-supervisee-20': { label: 'Conduite supervisee', price: 889, courses: 20, transmission: 'manual', group: 'Supervisee' },
    'tarif-aac-auto-13': { label: 'AAC boite automatique', price: 639, courses: 13, transmission: 'auto', group: 'AAC BA' },
    'tarif-supervisee-auto-13': { label: 'Supervisee boite automatique', price: 639, courses: 13, transmission: 'auto', group: 'Supervisee BA' },
    'tarif-aac-accelere-20': { label: 'Conduite accompagnée accélérée boîte manuelle', price: 999, courses: 20, transmission: 'manual', group: 'AAC accélérée' },
    'tarif-supervisee-accelere-20': { label: 'Conduite supervisée accélérée boîte manuelle', price: 999, courses: 20, transmission: 'manual', group: 'Supervisée accélérée' },
    'tarif-aac-auto-accelere-13': { label: 'Conduite accompagnée accélérée boîte automatique', price: 739, courses: 13, transmission: 'auto', group: 'AAC accélérée BA' },
    'tarif-supervisee-auto-accelere-13': { label: 'Conduite supervisée accélérée boîte automatique', price: 739, courses: 13, transmission: 'auto', group: 'Supervisée accélérée BA' },
    code: { label: 'Code en ligne offert', price: 0, courses: 0, transmission: 'none', group: 'Code' },
    'code-etudiant': { label: 'Ancien Code etudiant', price: 15, courses: 0, transmission: 'none', group: 'Historique', legacy: true },
    am: { label: 'Voiture sans permis AM', price: 350, courses: 8, transmission: 'auto', group: 'AM' },
    'boite-auto': { label: 'Chill boite automatique', price: 565, courses: 13, transmission: 'auto', group: 'Ancien alias' },
    '20h': { label: 'Chill boite manuelle', price: 799, courses: 20, transmission: 'manual', group: 'Ancien alias' },
    chill: { label: 'Chill boite manuelle', price: 799, courses: 20, transmission: 'manual', group: 'Ancien alias' },
    zen: { label: 'Chill boite manuelle', price: 799, courses: 20, transmission: 'manual', group: 'Ancien alias' },
    accelere: { label: 'Accelere boite manuelle', price: 899, courses: 20, transmission: 'manual', group: 'Ancien alias' },
    aac: { label: 'Conduite accompagnee', price: 889, courses: 20, transmission: 'manual', group: 'Ancien alias' },
    supervisee: { label: 'Conduite supervisee', price: 889, courses: 20, transmission: 'manual', group: 'Ancien alias' }
});


(function () {
    const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[character]));
    const euro = cents => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(Number(cents) / 100);
    const parisDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' });
    const frenchDate = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'long' });
    const accountingLink = '<a href="admin-comptabilite.html#encaissements-a-verifier">Encaissements à vérifier</a>';
    const errors = {
        LESSON_FORMAT_REQUIRED: 'Le format de cet ancien contrat doit être vérifié dans le relevé.',
        CONTRACT_BALANCE_MISMATCH: 'Le solde et les cours enregistrés doivent être vérifiés dans le relevé.',
        PACK_VOLUME_REQUIRES_REVIEW: 'Le volume du pack actuel doit être vérifié dans le relevé.',
        PACK_TOO_SMALL: 'Ce pack ne couvre pas les cours déjà effectués ou réservés.',
        PACK_TRANSMISSION_CHANGE_NOT_ALLOWED: 'Ce changement conserve la boîte de vitesses et le solde de l’élève.',
        PACK_TIER_CHANGE_NOT_ALLOWED: 'Choisis une autre gamme Chill, Premium ou Accéléré pour ce changement.',
        EXPRESS_ELIGIBILITY_REQUIRED: 'Le Permis Express est réservé aux adultes de 18 ans et plus ayant déjà obtenu le code.',
        PACK_UNCHANGED: 'Choisis un autre pack ou un volume différent.',
        CUSTOM_COURSE_VOLUME_UNAVAILABLE: 'Ce dossier ne permet pas d’ajuster le volume du pack depuis cet écran.',
        INVALID_CUSTOM_COURSE_COUNT: 'Saisis un nombre entier de 1 à 40 cours.',
        CATALOG_PRICE_CONFIRMATION_REQUIRED: 'Confirme le maintien du tarif du pack sélectionné.',
        FUTURE_TRANSMISSION_REQUIRES_REVIEW: 'Des cours sont réservés avec la boîte actuelle. Vérifie ces réservations avant de changer de boîte.',
        PRIOR_PAYMENT_DECLARATION_REQUIRED: 'Indique le montant réellement déjà réglé pour ce pack.',
        PRIOR_PAYMENT_MISMATCH: 'Le règlement antérieur a changé. Ferme puis rouvre le changement de pack.',
        INVALID_PRIOR_PAYMENT: 'Vérifie le montant déjà réglé.',
        CREDIT_REQUIRES_DECISION: 'Le nouveau pack coûte moins que le montant déjà réglé. Aucun changement ni remboursement enregistré.',
        UNSUPPORTED_PACK_CHANGE_INPUT: 'Le formulaire a été mis à jour. Ferme puis rouvre le changement de pack.',
        AUTOMATIC_PACK_CHANGE_NOT_INSTALLED: 'Le calcul est prêt. L’enregistrement nécessite l’activation de la mise à jour Supabase.',
        LEGACY_PROFILE_UPDATE_NOT_INSTALLED: 'Le calcul est prêt. La mise à jour Supabase des anciennes fiches doit être activée avant l’enregistrement. Aucun forfait modifié.',
        PACK_CHANGE_CAPABILITIES_UNAVAILABLE: 'Impossible de vérifier l’activation de ce changement. Réessaie.',
        STALE_PACK_CHANGE: 'Le compte a changé depuis le calcul. Ferme puis rouvre le changement de pack.',
        QUOTE_EXPIRED: 'Le calcul a expiré. Clique à nouveau sur « Calculer le changement ».',
        PACK_CHECKOUT_ALREADY_OPEN: 'Un achat en ligne est déjà en cours. Termine-le ou attends son expiration avant d’enregistrer le règlement.',
        NON_DRIVING_PROFILE: 'Ce compte relève du code ou de la formation AM. Son historique doit rester distinct du nouveau forfait de conduite.',
        FORMAT_CONFIRMATION_NOT_INSTALLED: 'La confirmation du format est indisponible pour le moment. Le dossier reste conservé.',
        INVALID_FORMAT_CONFIRMATION: 'Choisis le format et renseigne le justificatif avant de confirmer.',
        FORMAT_EVIDENCE_CONFLICT: 'Le format choisi ne correspond pas aux cours ou au contrat enregistrés. Vérifie le relevé.',
        NON_STUDENT_PROFILE: 'Cette fiche ne correspond pas à un compte élève à modifier.',
        STALE_LESSON_FORMAT_REVIEW: 'Le dossier a changé. Ferme puis rouvre cette vérification.',
        LESSON_FORMAT_ALREADY_CONFIRMED: 'Un format est déjà confirmé. Recharge la fiche pour continuer.',
        RESERVATION_FORMAT_CONFLICT: 'Les formats enregistrés dans les cours se contredisent. Vérifie le relevé avant de confirmer.',
        HISTORICAL_DURATION_MISMATCH: 'Les durées des cours ne correspondent pas au format choisi. Vérifie le contrat.',
        CONTRACT_FORMAT_IMMUTABLE: 'Le format du contrat actif doit être conservé.',
        TRANSMISSION_CHANGE_NOT_ALLOWED: 'La boîte déjà renseignée est conservée pendant cette vérification.',
        TRANSMISSION_REVIEW_REQUIRED: 'Confirme la boîte de vitesses avant de continuer.',
        SESSION_HISTORY_REQUIRES_REVIEW: 'Le relevé de séances de cet élève nécessite une vérification.',
        AUTH_REQUIRED: 'Reconnecte-toi à ton compte administrateur.',
        PAYMENT_CONFIRMATION_REQUIRED: 'Confirme le montant exact encaissé et la référence du règlement.',
        CASH_INSTALLMENTS_NOT_INSTALLED: 'Le paiement en deux fois est momentanément indisponible.',
        CASH_INSTALLMENT_ALREADY_OPEN: 'Une échéance reste à régler sur ce compte. Vérifie-la depuis la fiche élève.',
        INVALID_CASH_INSTALLMENT: 'Le premier encaissement doit être positif et inférieur au prix du nouveau pack.',
        INVALID_CASH_PAYMENT_DATE: 'Indique la date réelle du premier encaissement, au plus tard aujourd’hui.',
        INVALID_AGENCY_PAYMENT_REFERENCE: 'Indique une référence de règlement de 3 à 200 caractères.',
        CASH_INSTALLMENT_CONFIRMATION_UNAVAILABLE: 'Impossible de vérifier le premier encaissement. Consulte la fiche élève ou réessaie avec les mêmes informations.',
        AGENCY_PAYMENT_FOLLOWUP_NOT_INSTALLED: 'Le suivi comptable des chèques et virements est momentanément indisponible.',
        AGENCY_PAYMENT_REQUIRES_RENEWAL: 'Choisis un renouvellement au prix intégral pour ce mode de règlement.',
        AGENCY_PAYMENT_CONFIRMATION_UNAVAILABLE: 'Impossible de vérifier le suivi du règlement. Consulte la comptabilité ou réessaie avec les mêmes informations.',
        INVALID_QUOTE_BALANCE: 'Le solde n’a pas pu être calculé. Aucun changement enregistré.'
    };
    function paymentDay(value) {
        const day = new Date(value + 'T12:00:00Z');
        return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(day.getTime())
            && day.toISOString().slice(0, 10) === value ? day : null;
    }
    function nextCashDueDate(paidOn) {
        const due = paymentDay(paidOn);
        const paidDay = due.getUTCDate();
        due.setUTCMonth(due.getUTCMonth() + 2, 0);
        due.setUTCDate(Math.min(paidDay, due.getUTCDate()));
        return due;
    }
    const duration = seconds => {
        const hours = Math.floor(seconds / 3600);
        const minutes = Math.floor((seconds % 3600) / 60);
        const remainder = seconds % 60;
        return [hours ? hours + ' h' : '', minutes ? minutes + ' min' : '', remainder ? remainder + ' s' : ''].filter(Boolean).join(' ') || '0 min';
    };
    function currentBalance(state, mode) {
        const unit = Number(state.lesson_unit_minutes);
        const goal = Number(state.hours_goal), used = Number(state.used), initial = Number(state.hours_completed_initial);
        if (![45, 120].includes(unit) || ![goal, used, initial].every(value => Number.isFinite(value) && value >= 0) || Number(state.invalid) !== 0) return '';
        // Contract usage already includes reserved lessons. Legacy balances remain in hours.
        const secondsPerUnit = unit === 45 ? 2700 : 3600;
        const included = Math.round(goal * secondsPerUnit);
        const remaining = included - Math.round(used * secondsPerUnit) - Math.round(initial * secondsPerUnit);
        if (!Number.isSafeInteger(included) || !Number.isSafeInteger(remaining)) return '';
        if (remaining < 0) return '<div class="admin-pack-balance" data-current-balance><span>Ancien forfait</span><strong>' +
            (mode === 'renewal' ? 'Entièrement consommé' : 'Volume dépassé de ' + esc(duration(-remaining))) +
            '</strong><small>' + (mode === 'renewal' ? 'Nouvel achat au prix intégral. Les anciens cours et compteurs restent dans l’historique.' : 'Le nouveau pack doit couvrir les cours déjà effectués et réservés.') + '</small></div>';
        const value = unit === 45 ? (remaining / 2700).toLocaleString('fr-FR') + ' cours' : duration(remaining);
        return '<div class="admin-pack-balance" data-current-balance><span>Conduite disponible</span><strong>' + esc(value) + '</strong><small>Volume actuel : ' + esc(duration(included)) + '</small></div>';
    }
    async function api(email, body) {
        const token = window.authSession?.getToken?.();
        if (!token) throw Error('AUTH_REQUIRED');
        const response = await fetch('/.netlify/functions/admin-change-forfait' + (body ? '' : '?email=' + encodeURIComponent(email)), {
            method: body ? 'POST' : 'GET',
            headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            cache: 'no-store',
            ...(body ? { body: JSON.stringify({ ...body, email }) } : {})
        });
        const data = await response.json();
        if (!response.ok || !data.ok) {
            const error = new Error(data.error || 'PACK_CHANGE_UNAVAILABLE');
            error.detail = data.message;
            throw error;
        }
        return data;
    }
    async function formatReviewApi(email, body) {
        const token = window.authSession?.getToken?.();
        if (!token) throw Error('AUTH_REQUIRED');
        const response = await fetch('/.netlify/functions/admin-lesson-format-review' + (body ? '' : '?email=' + encodeURIComponent(email)), {
            method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
            cache: 'no-store', ...(body ? { body: JSON.stringify({ ...body, email }) } : {})
        });
        const result = await response.json();
        if (!response.ok || !result.ok) throw Error(result.error || 'FORMAT_CONFIRMATION_NOT_INSTALLED');
        return result;
    }
    function showContractReviewButton(content, email) {
        if (typeof window.openLessonContractsModal !== 'function') return;
        const button = document.createElement('button');
        button.type = 'button'; button.textContent = 'Voir les contrats et le relevé';
        button.onclick = () => { window.closeChangeForfaitModal(); window.openLessonContractsModal(email); };
        content.appendChild(button);
    }
    async function showFormatReview(email, modal, content, feedback) {
        const current = () => modal.contains(content) && modal.style.display !== 'none';
        try {
            const review = await formatReviewApi(email);
            if (!current()) return;
            const student = review.student, evidence = review.evidence || {};
            const durations = (evidence.duration_minutes || []).map(row => esc(row.count) + ' × ' + esc(row.minutes) + ' min').join(' · ');
            const options = review.format_options || [];
            content.innerHTML = '<section class="admin-pack-format-review"><p class="admin-pack-name"><strong>' +
                esc([student.prenom, student.nom].filter(Boolean).join(' ')) + '</strong></p><h3>Confirmer le format de l’ancien forfait</h3>' +
                '<p>Cette information manque au dossier. Vérifie le contrat ou le relevé avant de choisir l’unité du compteur.</p>' +
                '<div class="admin-pack-info"><p>Forfait : <strong>' + esc(student.forfait || 'Non renseigné') + '</strong></p>' +
                '<p>Volume enregistré : <strong>' + esc(student.hours_goal) + '</strong> · Reprise antérieure : <strong>' + esc(student.hours_completed_initial || 0) + '</strong></p>' +
                '<p>Cours enregistrés : ' + esc(evidence.reservation_count || 0) + (durations ? ' (' + durations + ')' : '') + '</p></div>' +
                (review.can_confirm ? '<form data-format-confirm><label>Unité confirmée du compteur<select name="minutes" required><option value="">Choisir après vérification</option>' +
                    options.map(option => '<option value="' + esc(option.minutes) + '"' + (option.compatible ? '' : ' disabled') + '>' +
                        (option.minutes === 45 ? 'Cours de 45 minutes' : 'Ancien forfait compté en heures') + '</option>').join('') + '</select></label>' +
                    (['manual', 'auto'].includes(student.transmission_type) ? '<p>Boîte conservée : ' + (student.transmission_type === 'auto' ? 'automatique' : 'manuelle') + '</p>' :
                        '<label>Boîte confirmée<select name="transmission" required><option value="">Choisir</option><option value="manual">Manuelle</option><option value="auto">Automatique</option></select></label>') +
                    '<label>Justificatif ou confirmation du responsable<textarea name="evidence" minlength="30" maxlength="1000" rows="3" required placeholder="Référence du contrat ou confirmation documentée du format"></textarea></label>' +
                    '<label class="admin-pack-check"><input type="checkbox" name="confirmed" required><span>Je confirme l’unité du compteur. Les quantités et les cours enregistrés seront conservés.</span></label>' +
                    '<button type="submit" class="admin-pack-primary">Confirmer puis choisir le pack</button></form>' :
                    '<p>Les données du dossier nécessitent une vérification du relevé avant de confirmer ce format.</p>') + '</section>';
            showContractReviewButton(content, email);
            const form = content.querySelector('[data-format-confirm]');
            if (!form) return;
            const requestId = crypto.randomUUID();
            let pending = false;
            form.onsubmit = async event => {
                event.preventDefault();
                if (pending || !current()) return;
                const fields = form.elements, minutes = Number(fields.minutes.value), proof = fields.evidence.value.trim();
                const transmission = ['manual', 'auto'].includes(student.transmission_type) ? student.transmission_type : fields.transmission?.value;
                if (!fields.confirmed.checked || proof.length < 30 || proof.length > 1000 || !options.some(option => option.minutes === minutes && option.compatible)
                    || !['manual', 'auto'].includes(transmission)) { feedback.textContent = errors.INVALID_FORMAT_CONFIRMATION; return; }
                pending = true;
                const button = form.querySelector('button[type=submit]'); button.disabled = true;
                feedback.textContent = 'Confirmation du format…';
                try {
                    await formatReviewApi(email, { expected: review.expected, lesson_unit_minutes: minutes, transmission_type: transmission,
                        evidence: proof, confirmed: true, request_id: requestId });
                    if (!current()) return;
                    await window.openChangeForfaitModal(email);
                    Promise.resolve().then(() => window.loadStudentSearchIndex?.(true)).catch(() => {});
                } catch (error) {
                    if (current()) feedback.textContent = errors[error.message] || 'Confirmation non reçue. Tu peux réessayer avec les mêmes informations.';
                } finally { pending = false; button.disabled = false; }
            };
        } catch (error) {
            if (!current()) return;
            content.textContent = errors[error.message] || 'Le format ne peut pas être vérifié pour le moment.';
            showContractReviewButton(content, email);
        }
    }
    window.closeChangeForfaitModal = function () {
        const modal = document.getElementById('changeForfaitModal');
        if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('active');
        }
    };
    function showProfessionalPackRenewal({ email, context, modal, content, feedback }) {
        const studentName = [context.student.prenom, context.student.nom].filter(Boolean).join(' ');
        content.innerHTML = '<p class="admin-pack-name"><strong>' + esc(studentName) + '</strong></p>' +
            '<p>Pack actuel : <strong>' + esc(changeForfaitCatalog[context.student.forfait]?.label || context.student.forfait) + '</strong></p>';
        const offers = (context.offers || []).filter(pack => pack?.available !== false && /^tarif-(?!express-)/.test(pack?.id));
        if (context.professional_pack_renewal_available !== true || !offers.length) {
            const messages = {
                PROFESSIONAL_RENEWAL_NOT_READY: 'Le forfait actuel doit être terminé et son solde réglé avant de préparer un nouveau contrat.',
                PROFESSIONAL_RENEWAL_REMAINDER: 'Vérifie le relevé des cours et les versements en attente avant de préparer le nouveau contrat.',
                PROFESSIONAL_RENEWAL_ALREADY_OPEN: 'Un contrat de renouvellement est déjà ouvert dans l’espace élève.'
            };
            const message = messages[context.professional_pack_renewal_reason] || 'Vérifie le dossier de formation et les demandes en cours avant de préparer le nouveau contrat.';
            content.insertAdjacentHTML('beforeend', '<p>' + esc(message) + '</p>' +
                '<a href="admin-support.html">Voir les demandes</a>');
            showContractReviewButton(content, email);
            return;
        }
        content.insertAdjacentHTML('beforeend', '<p>Le nouveau contrat apparaîtra dans l’espace élève pour signature. L’échéancier s’ouvrira après les signatures et le délai de rétractation.</p>' +
            '<form data-professional-pack><label>Nouveau pack<select name="pack" required><option value="">Choisir un pack</option>' +
            offers.map(pack => '<option value="' + esc(pack.id) + '">' + esc(pack.label) + '</option>').join('') +
            '</select></label><button type="submit" class="admin-pack-primary">Préparer le contrat</button></form>');
        const form = content.querySelector('[data-professional-pack]');
        const pack = form.querySelector('select');
        const submit = form.querySelector('button');
        form.onsubmit = async event => {
            event.preventDefault();
            if (submit.disabled || !offers.some(offer => offer.id === pack.value)) return;
            submit.disabled = true;
            pack.disabled = true;
            feedback.textContent = 'Préparation du contrat…';
            try {
                const result = await api(email, { action: 'prepare_professional_contract', new_pack: pack.value });
                if (result.professional_contract !== true || !result.contract_id) throw new Error('PACK_CHANGE_UNAVAILABLE');
                if (!modal.contains(content)) return;
                form.remove();
                feedback.textContent = 'Contrat prêt à signer dans Mon parcours → Mon contrat.';
            } catch (error) {
                if (!modal.contains(content)) return;
                feedback.textContent = error.detail || errors[error.message] || 'Le contrat ne peut pas être préparé pour le moment.';
                submit.disabled = false;
                pack.disabled = false;
            }
        };
    }
    window.openChangeForfaitModal = async function (email) {
        let modal = document.getElementById('changeForfaitModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'changeForfaitModal';
            modal.className = 'student-details-modal';
            document.body.appendChild(modal);
        }
        modal.style.display = 'flex';
        modal.classList.add('active');
        modal.innerHTML = '<div class="student-details-content admin-pack-change" role="dialog" aria-modal="true" aria-labelledby="adminPackTitle"><header><h2 id="adminPackTitle">Changer le pack</h2><button type="button" data-close>Fermer</button></header><div data-content>Chargement du compte…</div><p data-feedback role="status" aria-live="polite"></p><footer><button type="button" data-invoices>Voir les factures</button></footer></div>';
        modal.querySelector('[data-close]').onclick = window.closeChangeForfaitModal;
        modal.querySelector('[data-invoices]').onclick = () => window.openStudentPackInvoices(email);
        const content = modal.querySelector('[data-content]');
        const feedback = modal.querySelector('[data-feedback]');
        try {
            const context = await api(email);
            if (!modal.contains(content)) return;
            if (context.professional_pack_review === true || context.professional_pack_renewal_available === true) {
                showProfessionalPackRenewal({ email, context, modal, content, feedback });
                return;
            }
            const renewal = context.mode === 'renewal';
            const legacy = !renewal && context.state.lesson_unit_minutes === 120;
            const priorKnown = renewal || context.prior_payment_known === true;
            const baseNeedsConfirmation = !renewal && context.base_courses_known === false;
            const recordingAvailable = context.recording_available !== false && context.automatic_recording_available === true;
            const student = context.student;
            const fullCatalog = Array.isArray(context.catalog_offers);
            const compatible = new Set((context.offers || []).map(pack => pack.id));
            const offers = (fullCatalog ? context.catalog_offers : context.offers || []).filter(pack => !/sejour/i.test(pack.id))
                .slice().sort((a, b) => Number(a.id.includes('express')) - Number(b.id.includes('express')) || a.price - b.price);
            const available = pack => Boolean(pack) && (fullCatalog ? compatible.has(pack.id) && pack.available !== false : pack.available !== false);
            const previousPaid = Number(context.previous_paid_cents);
            const minimumPrior = Number(context.minimum_prior_paid_cents ?? 0);
            if (!Number.isSafeInteger(minimumPrior) || minimumPrior < 0) throw Error('INVALID_PRIOR_PAYMENT');
            const packLabel = label => legacy ? String(label).replace(/\s*[-·]?\s*\d+\s*cours\b/gi, '').trim() : label;
            content.innerHTML = '<p class="admin-pack-name"><strong>' + esc([student.prenom, student.nom].filter(Boolean).join(' ')) + '</strong></p>' +
                '<p>Pack actuel : <strong>' + esc(changeForfaitCatalog[student.forfait]?.label || student.forfait) + '</strong></p>' +
                currentBalance(context.state, context.mode) +
                '<div class="admin-pack-info"><strong>' + (renewal ? 'Pack terminé · nouvel achat' : 'Changer de pack') + '</strong><p>' +
                (renewal ? 'L’ancien pack et ses factures restent dans l’historique.' : 'Les cours effectués et réservés sont conservés. Le solde est recalculé selon le nouveau pack.') + '</p></div>' +
                '<form data-choice><label>Nouveau pack<select name="pack" required><option value="">Choisir un pack</option>' +
                offers.map(pack => '<option value="' + esc(pack.id) + '">' + esc(pack.label) + ' · ' + euro(Math.round(pack.price * 100)) + '</option>').join('') +
                '</select></label><p class="admin-pack-selected" data-pack-selected hidden></p><p class="admin-pack-selection-hint" data-pack-guidance role="status" hidden></p>' +
                (offers.some(pack => pack.custom_course_volume_available === true)
                    ? '<div data-course-override hidden><label class="admin-pack-check"><input type="checkbox" name="customize_courses"><span>Choisir un autre nombre de cours</span></label>' +
                '<div data-course-override-fields hidden><label>Nombre de cours de 45 min<input type="number" name="custom_course_count" min="1" max="40" step="1"></label>' +
                '<label class="admin-pack-check"><input type="checkbox" name="keep_catalog_price_confirmed"><span data-custom-price></span></label></div></div>' : '') + (renewal ? '' : priorKnown
                    ? '<p class="admin-pack-known">Déjà réglé : <strong>' + euro(previousPaid) + '</strong></p>'
                    : '<label>Montant déjà réglé pour ce pack (€)<input name="prior" type="number" min="' + (minimumPrior / 100).toFixed(2) + '" step="0.01" required placeholder="Montant réellement reçu"></label>' +
                        (minimumPrior > 0 ? '<p class="admin-pack-hint">Au moins ' + euro(minimumPrior) + ' de règlement est déjà confirmé.</p>' : '')) +
                (baseNeedsConfirmation ? '<fieldset data-base-review><legend>Volume initial à confirmer</legend><p class="admin-pack-hint">Le volume de base de cet ancien forfait n’est pas renseigné. Reporte celui du contrat, sans les achats supplémentaires, pour conserver les crédits déjà ajoutés.</p>' +
                    '<label>' + (legacy ? 'Heures prévues dans le forfait initial' : 'Cours prévus dans le forfait initial') + '<input name="base_courses" type="number" min="1" max="1000" step="1" required></label>' +
                    '<label>Justificatif du volume initial<textarea name="base_evidence" minlength="30" maxlength="1000" rows="3" required></textarea></label>' +
                    '<label class="admin-pack-check"><input name="base_confirmed" type="checkbox" required><span>Je confirme ce volume initial d’après le contrat ou le relevé.</span></label></fieldset>' : '') +
                '<button type="submit" class="admin-pack-primary">' + (renewal ? 'Calculer le nouvel achat' : 'Calculer le changement') + '</button></form><div data-driving-credit hidden></div><div data-confirm></div>';
            window.aebDrivingCredit?.mountCard(content.querySelector('[data-driving-credit]'), { token: window.authSession?.getToken?.(), email });
            if (!recordingAvailable) feedback.textContent = context.profile_metadata_required
                ? 'Calcul disponible. La mise à jour Supabase des anciennes fiches doit être activée pour enregistrer ce pack.'
                : 'Calcul disponible. L’enregistrement attend l’activation de la mise à jour Supabase.';
            const form = content.querySelector('[data-choice]');
            const confirm = content.querySelector('[data-confirm]');
            const guidance = form.querySelector('[data-pack-guidance]');
            const selectedSummary = form.querySelector('[data-pack-selected]');
            const calculateButton = form.querySelector('button[type="submit"]');
            const customVolume = form.querySelector('[data-course-override]');
            const customFields = form.querySelector('[data-course-override-fields]');
            const customToggle = form.querySelector('[name="customize_courses"]');
            const customCount = form.querySelector('[name="custom_course_count"]');
            const keepPrice = form.querySelector('[name="keep_catalog_price_confirmed"]');
            const initialBalance = content.querySelector('[data-current-balance]');
            let requestId = crypto.randomUUID();
            let quoteResult = null;
            let busy = false;
            const choiceControls = [...form.querySelectorAll('input,select,textarea,button')];
            const choosingCustomVolume = pack => pack?.custom_course_volume_available === true && customToggle?.checked === true;
            function updatePackGuidance() {
                const pack = offers.find(offer => offer.id === form.elements.pack.value);
                const custom = choosingCustomVolume(pack);
                if (customVolume) {
                    customVolume.hidden = pack?.custom_course_volume_available !== true;
                    customFields.hidden = !custom;
                    customCount.required = custom;
                    keepPrice.required = custom;
                    if (custom) {
                        customVolume.querySelector('[data-custom-price]').textContent =
                            'Je confirme le tarif du pack de ' + euro(Math.round(pack.price * 100)) + ' pour ce volume.';
                    }
                }
                selectedSummary.hidden = !pack;
                selectedSummary.textContent = pack ? pack.label + ' · ' + euro(Math.round(pack.price * 100)) : '';
                guidance.hidden = !pack;
                const allowed = available(pack) || custom;
                guidance.classList.toggle('is-unavailable', Boolean(pack) && !allowed);
                guidance.textContent = !pack ? '' : allowed
                    ? renewal ? 'Ce pack sera ajouté après le pack terminé. Les anciennes factures restent accessibles.'
                        : 'Le solde est recalculé automatiquement. Le calcul affiche les cours disponibles et la différence à régler ou l’avoir.'
                    : errors[pack.unavailable_reason] || 'Ce pack nécessite une vérification avant le changement.';
                if (allowed && context.state.future > 0 && pack.transmission && pack.transmission !== context.state.transmission_type) {
                    guidance.textContent += ' Les séances déjà réservées gardent leur véhicule actuel : adapte leur planning si tu changes de boîte.';
                }
                calculateButton.disabled = Boolean(pack) && !allowed;
            }
            function invalidateQuote() {
                if (busy) return;
                quoteResult = null;
                requestId = crypto.randomUUID();
                confirm.innerHTML = '';
                if (initialBalance) initialBalance.hidden = false;
                feedback.textContent = '';
                updatePackGuidance();
            }
            form.oninput = invalidateQuote;
            form.onchange = invalidateQuote;
            if (customToggle) {
                const resetCustomChoice = () => {
                    customToggle.checked = false;
                    keepPrice.checked = false;
                    customCount.value = '';
                };
                const packControl = form.querySelector('[name="pack"]');
                packControl.addEventListener('input', resetCustomChoice);
                packControl.addEventListener('change', resetCustomChoice);
                customCount.addEventListener('input', () => { keepPrice.checked = false; });
            }
            form.onsubmit = async event => {
                event.preventDefault();
                if (busy) return;
                const selected = offers.find(pack => pack.id === form.elements.pack.value);
                const custom = choosingCustomVolume(selected);
                if (!available(selected) && !custom) {
                    updatePackGuidance();
                    feedback.textContent = selected ? guidance.textContent : 'Choisis un pack.';
                    return;
                }
                const request = { action: 'quote', request_id: requestId, new_pack: form.elements.pack.value };
                if (custom) {
                    const count = Number(customCount.value);
                    if (!Number.isSafeInteger(count) || count < 1 || count > 40 || !keepPrice.checked) {
                        feedback.textContent = !keepPrice.checked ? errors.CATALOG_PRICE_CONFIRMATION_REQUIRED : errors.INVALID_CUSTOM_COURSE_COUNT;
                        return;
                    }
                    request.custom_course_count = count;
                    request.keep_catalog_price_confirmed = true;
                }
                if (baseNeedsConfirmation) {
                    const base = Number(form.elements.base_courses.value), proof = form.elements.base_evidence.value.trim();
                    if (!Number.isSafeInteger(base) || base < 1 || base > 1000 || !form.elements.base_confirmed.checked || proof.length < 30 || proof.length > 1000) {
                        feedback.textContent = errors.PACK_VOLUME_REQUIRES_REVIEW;
                        return;
                    }
                    request.previous_base_courses = base;
                    request.previous_base_courses_confirmed = true;
                    request.previous_base_courses_evidence = proof;
                }
                if (!renewal && !priorKnown) {
                    const entered = String(form.elements.prior.value).trim();
                    const priorPaid = Math.round(Number(entered) * 100);
                    if (!entered || !Number.isSafeInteger(priorPaid) || priorPaid < minimumPrior) {
                        feedback.textContent = entered && priorPaid < minimumPrior ? 'Le montant doit être au moins de ' + euro(minimumPrior) + ', déjà confirmé.' : errors.PRIOR_PAYMENT_DECLARATION_REQUIRED;
                        return;
                    }
                    request.prior_paid_cents = priorPaid;
                    request.prior_payment_declared = true;
                }
                busy = true;
                feedback.textContent = 'Calcul…';
                choiceControls.forEach(control => { control.disabled = true; });
                try {
                    quoteResult = await api(email, request);
                    if (!modal.contains(content)) return;
                    const q = quoteResult.quote;
                    const balance = q.balance;
                    const difference = Number(q.difference_cents ?? q.amount_due_cents);
                    const amountDue = Number(q.amount_due_cents);
                    const creditIssued = Number(q.credit_issued_cents ?? 0);
                    if (!Number.isSafeInteger(difference) || !balance || !Number.isSafeInteger(balance.remaining_seconds) || balance.remaining_seconds < 0
                        || !Number.isSafeInteger(balance.included_seconds) || balance.included_seconds < 0
                        || !Number.isSafeInteger(amountDue) || amountDue < 0 || !Number.isSafeInteger(creditIssued) || creditIssued < 0
                        || (difference < 0 ? amountDue !== 0 || creditIssued !== -difference : amountDue !== difference || creditIssued !== 0)) throw Error('INVALID_QUOTE_BALANCE');
                    const remainingCourses = balance.remaining_course_count;
                    const hasCourseCount = typeof remainingCourses === 'number' && Number.isFinite(remainingCourses) && remainingCourses >= 0;
                    const balanceValue = hasCourseCount ? remainingCourses.toLocaleString('fr-FR') + ' cours' : duration(balance.remaining_seconds);
                    const balanceDetail = hasCourseCount ? duration(balance.remaining_seconds) + ' de conduite' : 'Volume de formation conservé : ' + duration(balance.included_seconds);
                    const balanceSummary = '<div class="admin-pack-balance"><span>Conduite disponible</span><strong>' + esc(balanceValue) + '</strong><small>' + esc(balanceDetail) + '</small></div>';
                    const priceSummary = '<dl><div><dt>Prix du nouveau pack</dt><dd>' + euro(q.total_cents) + '</dd></div>' +
                        (renewal ? '' : '<div><dt>Déjà réglé</dt><dd>' + euro(q.prior_paid_cents) + '</dd></div>') +
                        '<div class="admin-pack-due"><dt>' + (creditIssued > 0 ? 'Avoir conservé sur le compte' : amountDue === 0 ? 'Aucun complément à régler' : renewal ? 'Montant à encaisser' : 'Différence à encaisser') +
                        '</dt><dd>' + euro(creditIssued > 0 ? creditIssued : amountDue) + '</dd></div></dl>';
                    confirm.innerHTML = '<section class="admin-pack-review"><h3>' + esc(packLabel(q.pack_label)) + '</h3>' + balanceSummary + priceSummary +
                        (creditIssued > 0 ? '<p class="admin-pack-hint">Cet avoir pourra régler de futurs cours de conduite après confirmation du changement.</p>' : '') + '</section>';
                    if (initialBalance) initialBalance.hidden = true;
                    const noComplement = amountDue === 0;
                    const fullRenewal = renewal && q.mode === 'renewal' && amountDue > 0
                        && amountDue === Number(q.total_cents) && creditIssued === 0;
                    const canSplitCash = fullRenewal && amountDue > 1 && context.cash_installments_available === true;
                    const canSplitManual = fullRenewal && amountDue > 1 && context.agency_manual_installments_available === true;
                    const canSplit = canSplitCash || canSplitManual;
                    const canFollowPayment = fullRenewal && context.agency_payment_followup_available === true;
                    const disabledNonCash = renewal && !canFollowPayment && !canSplitManual ? ' disabled' : '';
                    const internalReference = 'Changement de pack sans encaissement · ' + (q.request_id || requestId);
                    confirm.querySelector('.admin-pack-review').insertAdjacentHTML('beforeend',
                        '<form data-payment><label' + (noComplement ? ' hidden' : '') + '>Mode de règlement<select name="method"><option value="cash" selected>Espèces</option>' +
                        '<option value="cheque"' + disabledNonCash + '>' + (renewal ? 'Chèque' : 'Chèque encaissé') + '</option>' +
                        '<option value="virement"' + disabledNonCash + '>' + (renewal ? 'Virement' : 'Virement reçu') + '</option></select></label>' +
                        (canSplit ? '<label data-cash-schedule>Nombre de règlements<select name="cash_schedule"><option value="once" selected>En une fois</option><option value="twice">En deux fois</option></select></label>' : '') +
                        '<label><span data-paid-label>' + (noComplement ? 'Complément à encaisser (€)' : 'Montant réellement encaissé (€)') + '</span>' +
                        '<input name="paid" type="number" step="0.01" min="0" required ' + (noComplement ? 'readonly ' : '') + 'value="' + (amountDue / 100).toFixed(2) + '"></label>' +
                        (canSplit ? '<div class="admin-pack-split" data-cash-split hidden><label>Date réelle du premier encaissement<input type="date" name="first_paid_on"></label><p class="admin-pack-hint" data-cash-balance role="status"></p></div>' : '') +
                        (noComplement ? '' : '<label>Référence du reçu ou du règlement<input name="reference" minlength="3" maxlength="200" required></label>') +
                        '<p class="admin-pack-hint" data-payment-accounting hidden>À rapprocher dans « ' + accountingLink + ' ». Les réservations de l’élève restent accessibles.</p>' +
                        '<label class="admin-pack-check"><input type="checkbox" name="confirmed" required><span data-payment-confirmation>' +
                        (!renewal && !priorKnown ? 'Je confirme le montant déjà réglé de ' + euro(q.prior_paid_cents) + '. ' : '') +
                        (creditIssued > 0 ? 'Je confirme le changement et les ' + euro(creditIssued) + ' d’avoir conservés sur le compte. Aucun nouveau règlement n’est encaissé.' : noComplement ? 'Je confirme le changement. Aucun nouveau règlement n’est encaissé.' : 'Je confirme avoir reçu exactement ' + euro(amountDue) + '. Enregistrer le pack et sa facture.') +
                        '</span></label><button type="submit" class="admin-pack-primary">Enregistrer le pack et la facture</button></form>');
                    const payment = confirm.querySelector('[data-payment]');
                    const paymentControls = [...payment.querySelectorAll('input,select,button')];
                    const methodInput = payment.querySelector('[name="method"]');
                    const scheduleInput = payment.querySelector('[name="cash_schedule"]');
                    const paidInput = payment.querySelector('[name="paid"]');
                    const dateInput = payment.querySelector('[name="first_paid_on"]');
                    const referenceInput = payment.querySelector('[name="reference"]');
                    const confirmationInput = payment.querySelector('[name="confirmed"]');
                    const submitButton = payment.querySelector('button');
                    const paymentAccounting = payment.querySelector('[data-payment-accounting]');
                    const isManualMethod = () => ['cheque', 'virement'].includes(methodInput.value);
                    const canSplitSelectedMethod = () => methodInput.value === 'cash' ? canSplitCash : isManualMethod() && canSplitManual;
                    const isSplitPayment = () => canSplitSelectedMethod() && scheduleInput?.value === 'twice';
                    const isAccountingMethod = () => canFollowPayment && isManualMethod() && !isSplitPayment();
                    const amountEntered = () => /^\d+(?:\.\d{1,2})?$/.test(paidInput.value) ? Math.round(Number(paidInput.value) * 100) : NaN;
                    const priorConfirmation = !renewal && !priorKnown ? 'Je confirme le montant déjà réglé de ' + euro(q.prior_paid_cents) + '. ' : '';
                    function updateSecondPayment() {
                        if (!isSplitPayment()) return;
                        const paid = amountEntered();
                        const date = paymentDay(dateInput.value);
                        const summary = payment.querySelector('[data-cash-balance]');
                        summary.textContent = '';
                        if (!Number.isSafeInteger(paid) || paid <= 0 || paid >= amountDue) return;
                        const due = date && dateInput.value <= dateInput.max ? ' le ' + frenchDate.format(nextCashDueDate(dateInput.value)) : '';
                        summary.textContent = 'Deuxième règlement' + due + ' · ' + euro(amountDue - paid);
                    }
                    function updatePaymentChoice() {
                        if (noComplement) return;
                        if (scheduleInput) {
                            scheduleInput.closest('label').hidden = !canSplitSelectedMethod();
                            const onlySplit = isManualMethod() && canSplitManual && !canFollowPayment;
                            scheduleInput.querySelector('[value="once"]').disabled = onlySplit;
                            if (onlySplit) scheduleInput.value = 'twice';
                            if (!canSplitSelectedMethod()) scheduleInput.value = 'once';
                        }
                        const wasSplit = dateInput?.required;
                        const split = isSplitPayment();
                        const accounting = isAccountingMethod();
                        confirmationInput.checked = false;
                        paymentAccounting.hidden = !accounting;
                        if (scheduleInput) {
                            payment.querySelector('[data-cash-split]').hidden = !split;
                            dateInput.required = split;
                            dateInput.max = parisDay.format(new Date());
                            dateInput.value ||= dateInput.max;
                        }
                        if (!split) paidInput.value = (amountDue / 100).toFixed(2);
                        if (split && !wasSplit) paidInput.value = '';
                        paidInput.min = split ? '0.01' : '0';
                        paidInput.max = ((split ? amountDue - 1 : amountDue) / 100).toFixed(2);
                        paidInput.readOnly = accounting;
                        referenceInput.closest('label').hidden = accounting;
                        referenceInput.required = !accounting;
                        payment.querySelector('[data-paid-label]').textContent = accounting ? 'Montant à rapprocher (€)'
                            : split ? 'Premier montant encaissé (€)' : 'Montant réellement encaissé (€)';
                        payment.querySelector('[data-payment-confirmation]').textContent = priorConfirmation + (accounting
                            ? 'Je confirme le changement de forfait et le montant à rapprocher.'
                            : split
                            ? 'Je confirme avoir reçu le premier règlement.'
                            : 'Je confirme avoir reçu exactement ' + euro(amountDue) + '. Enregistrer le pack et sa facture.');
                        if (recordingAvailable) submitButton.textContent = accounting ? 'Enregistrer le pack et le suivi du règlement'
                            : split ? 'Enregistrer le pack et le premier règlement' : 'Enregistrer le pack et la facture';
                        updateSecondPayment();
                    }
                    methodInput.onchange = () => {
                        if (referenceInput) referenceInput.value = '';
                        updatePaymentChoice();
                    };
                    if (scheduleInput) scheduleInput.onchange = updatePaymentChoice;
                    payment.oninput = event => {
                        if (event.target !== paidInput && event.target !== dateInput && event.target !== referenceInput) return;
                        confirmationInput.checked = false;
                        updateSecondPayment();
                    };
                    updatePaymentChoice();
                    if (!recordingAvailable) {
                        submitButton.disabled = true;
                        submitButton.textContent = 'Activation Supabase requise';
                        feedback.textContent = 'La mise à jour Supabase doit être activée avant l’enregistrement.';
                    } else feedback.textContent = '';
                    payment.onsubmit = async event => {
                        event.preventDefault();
                        if (busy || !quoteResult) return;
                        if (!recordingAvailable) {
                            feedback.textContent = 'La mise à jour Supabase doit être activée avant l’enregistrement.';
                            return;
                        }
                        const method = methodInput.value;
                        const paid = amountEntered();
                        const split = isSplitPayment();
                        const accounting = isAccountingMethod();
                        if (renewal && isManualMethod() && !split && !accounting) {
                            feedback.textContent = errors.AGENCY_PAYMENT_FOLLOWUP_NOT_INSTALLED;
                            return;
                        }
                        const reference = noComplement ? internalReference : accounting ? '' : referenceInput.value.trim();
                        if (split && (!Number.isSafeInteger(paid) || paid <= 0 || paid >= amountDue)) {
                            feedback.textContent = errors.INVALID_CASH_INSTALLMENT;
                            return;
                        }
                        if (split && (!paymentDay(dateInput.value) || dateInput.value > parisDay.format(new Date()))) {
                            feedback.textContent = errors.INVALID_CASH_PAYMENT_DATE;
                            return;
                        }
                        if ((!split && paid !== quoteResult.quote.amount_due_cents) || !confirmationInput.checked
                            || !['cash', 'cheque', 'virement'].includes(method)
                            || (!accounting && reference.length < 3)) {
                            feedback.textContent = errors.PAYMENT_CONFIRMATION_REQUIRED;
                            return;
                        }
                        busy = true;
                        choiceControls.forEach(control => { control.disabled = true; });
                        paymentControls.forEach(control => { control.disabled = true; });
                        feedback.textContent = 'Enregistrement…';
                        try {
                            const result = await api(email, {
                                action: 'commit', quote_token: quoteResult.token, amount_paid_cents: accounting ? 0 : paid,
                                payment_method: method, payment_reference: reference, confirmed: true,
                                ...(split ? { cash_installment: { first_amount_cents: paid, first_paid_on: dateInput.value } } : {}),
                                ...(accounting ? { payment_confirmation: 'pending' } : {})
                            });
                            const cashPlan = result.cash_installment;
                            const dueOn = cashPlan ? paymentDay(cashPlan.second_due_on) : null;
                            if (split && (!cashPlan?.id || !dueOn || cashPlan.second_amount_cents !== amountDue - paid
                                || (cashPlan.payment_method || 'cash') !== method)) throw Error('CASH_INSTALLMENT_CONFIRMATION_UNAVAILABLE');
                            if (accounting && (result.payment_pending !== true || !result.pending_payment?.id
                                || result.pending_payment.status !== 'pending' || result.pending_payment.payment_method !== method
                                || result.pending_payment.amount_cents !== amountDue || result.invoice_id != null)) throw Error('AGENCY_PAYMENT_CONFIRMATION_UNAVAILABLE');
                            if (!modal.contains(content)) return;
                            content.innerHTML = '<div class="admin-pack-success"><h3>Pack enregistré</h3>' +
                                (result.pack_contract_required ? '<p>Le contrat correspondant doit être signé dans Mon parcours → Mon contrat avant la réservation.</p>' : '') +
                                (result.contract_manual_review ? '<p>Ce dossier est comptabilisé en heures. Prépare le contrat correspondant dans l’espace Contrats.</p>' : '') +
                                (accounting ? '<p>Le pack est actif. Retrouve le règlement de ' + euro(amountDue) + ' dans « ' + accountingLink + ' ».</p>'
                                    : split ? '<p>Premier règlement encaissé. Deuxième échéance le ' + esc(frenchDate.format(dueOn)) + ' · <strong>' + euro(cashPlan.second_amount_cents) + '</strong>.</p>' +
                                        (method === 'cash' ? '' : '<p>Retrouve le solde dans « ' + accountingLink + ' ».</p>')
                                        : '<p>Le compte et la facture de l’élève sont à jour.</p>') +
                                (creditIssued > 0 ? '<p><strong>' + euro(creditIssued) + ' d’avoir ajoutés au compte.</strong> À utiliser pour de futurs cours de conduite.</p>' : '') +
                                (result.invoice_id ? '<button type="button" data-download>' + (split ? 'Télécharger la facture du premier règlement' : 'Télécharger la facture') + '</button>' : '') +
                                (accounting ? '' : '<button type="button" data-all>Voir les factures</button>') + '</div>';
                            feedback.textContent = '';
                            if (result.invoice_id) content.querySelector('[data-download]').onclick = event => window.packInvoices.download(result.invoice_id, event.currentTarget, email);
                            if (!accounting) content.querySelector('[data-all]').onclick = () => window.openStudentPackInvoices(email);
                            // A profile refresh failure must not turn an accepted payment into a second attempt.
                            Promise.resolve().then(() => {
                                window.invalidateAdminPlanningData?.();
                                return window.loadStudentSearchIndex?.(true);
                            }).catch(() => {});
                            if (result.student) Promise.resolve().then(() => window.displayStudentDetails?.(result.student)).catch(() => {});
                        } catch (error) {
                            feedback.textContent = errors[error.message] || 'Enregistrement non confirmé. Réessaie avec les mêmes informations ; un double clic ne créera pas une deuxième facture.';
                            paymentControls.forEach(control => { control.disabled = false; });
                            choiceControls.forEach(control => { control.disabled = false; });
                        } finally { busy = false; }
                    };
                } catch (error) {
                    quoteResult = null;
                    confirm.innerHTML = '';
                    if (initialBalance) initialBalance.hidden = false;
                    feedback.textContent = errors[error.message] || 'Impossible de calculer ce changement pour le moment.';
                } finally {
                    busy = false;
                    choiceControls.forEach(control => { control.disabled = false; });
                    updatePackGuidance();
                }
            };
        } catch (error) {
            if (!modal.contains(content)) return;
            if (error.message === 'LESSON_FORMAT_REQUIRED') await showFormatReview(email, modal, content, feedback);
            else {
                content.textContent = errors[error.message] || 'Le changement de pack est indisponible pour le moment.';
                if (['CONTRACT_BALANCE_MISMATCH', 'SESSION_HISTORY_REQUIRES_REVIEW', 'PACK_CHECKOUT_ALREADY_OPEN'].includes(error.message)) showContractReviewButton(content, email);
            }
        }
    };
})();
