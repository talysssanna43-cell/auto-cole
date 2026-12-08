const PDFDocument = require('pdfkit');
const { COMPETENCY_GROUPS } = require('./student-journey');
const { PACK_PRICES_CENTS, getHourlyPriceCents } = require('./catalog');
const { frameworkState, labels } = require('./contract-framework');
const { PROFESSIONAL_PAYMENT_INSTRUCTIONS, professionalContractMissing, professionalPaymentSchedule, professionalPaymentStageTerms, professionalTrainingSections } = require('./professional-training-contract');
const { DIGITAL_SOURCE, QUESTIONNAIRE_METHOD, validDigitalContractEvaluation, digitalEvaluationContent } = require('./digital-evaluation-pdf-data');
const ONLINE_WITHDRAWAL_URL = 'https://autoecolebreteuil.com/retractation.html';

const COLORS = {
    ink: '#17172d',
    muted: '#626579',
    pink: '#ed267d',
    pinkSoft: '#fff1f7',
    border: '#e3e5eb',
    panel: '#f7f8fb',
    green: '#168653',
    warning: '#9a5b05'
};

function text(value, fallback = '') {
    const result = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
    return result || fallback;
}

function teachingDuration(minutes) {
    if (!Number.isSafeInteger(minutes)) return 'À préciser';
    const hours = Math.floor(minutes / 60);
    const remainder = minutes % 60;
    return [hours ? `${hours} h` : '', remainder || !hours ? `${remainder} min` : ''].filter(Boolean).join(' ');
}

function dateFr(value, fallback = 'À compléter') {
    if (!value) return fallback;
    const date = new Date(`${String(value).slice(0, 10)}T12:00:00`);
    if (Number.isNaN(date.getTime())) return fallback;
    return date.toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
}

function money(cents) {
    // Helvetica uses WinAnsi, which cannot encode the narrow grouping space.
    return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' })
        .format(Number(cents || 0) / 100)
        .replaceAll('\u202f', '\u00a0');
}

function checked(value) {
    return value ? '[X]' : '[ ]';
}

function contractFileName(reference) {
    return `Contrat_Auto_Ecole_Breteuil_${text(reference, 'projet').replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;
}

function looksUnverified(value) {
    const normalized = text(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return !normalized || /a (?:confirmer|completer)|non renseigne|inconnu|\[[^\]]+\]/.test(normalized);
}

function requiredSchoolFields(school = {}, { onDate } = {}) {
    const checks = {
        legal_name: 'Raison sociale',
        legal_form: 'Forme juridique',
        share_capital: 'Capital social',
        siren: 'SIREN',
        siret: 'SIRET',
        rcs: 'Immatriculation RCS/RNE',
        address: 'Adresse de l’établissement',
        phone: 'Téléphone',
        email: 'Adresse e-mail',
        operator_name: 'Nom de l’exploitant ou responsable',
        operator_capacity: 'Qualité de l’exploitant ou responsable',
        approval_number: 'Numéro d’agrément préfectoral',
        approval_date: 'Date de délivrance ou renouvellement de l’agrément',
        approval_authority: 'Autorité ayant délivré l’agrément',
        insurer_name: 'Assureur de responsabilité civile des véhicules-école',
        insurance_policy_number: 'Numéro de la police couvrant les véhicules-école',
        financial_guarantee: 'Situation de la garantie financière',
        privacy_contact: 'Contact pour les données personnelles',
        mediator_name: 'Nom du médiateur de la consommation',
        mediator_address: 'Coordonnées postales du médiateur',
        mediator_email: 'Adresse e-mail du médiateur',
        quality_label: 'Situation du label qualité',
        data_processors: 'Catégories de sous-traitants et finalités RGPD'
    };
    const missing = Object.entries(checks).filter(([key]) => looksUnverified(school[key])).map(([key, label]) => ({ key, label }));
    const addInvalid = (key, label, invalid) => {
        if (invalid && !missing.some((item) => item.key === key)) missing.push({ key, label });
    };
    addInvalid('email', checks.email, !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(school.email)));
    addInvalid('mediator_email', checks.mediator_email, !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text(school.mediator_email)));
    addInvalid('approval_date', checks.approval_date, !/^\d{4}-\d{2}-\d{2}$/.test(text(school.approval_date)));
    addInvalid('financial_guarantee', checks.financial_guarantee, !/^(oui|non)$/i.test(text(school.financial_guarantee)));
    addInvalid('quality_label', checks.quality_label, !/^(oui|non)$/i.test(text(school.quality_label)));
    if (/^oui$/i.test(text(school.financial_guarantee))) {
        const guaranteeChecks = {
            guarantor_name: 'Nom de l’organisme garant', guarantor_address: 'Adresse de l’organisme garant',
            guarantee_contract_number: 'Numéro du contrat de garantie', guarantee_valid_from: 'Début de validité de la garantie',
            guarantee_valid_until: 'Fin de validité de la garantie', guarantee_amount: 'Montant garanti'
        };
        Object.entries(guaranteeChecks).forEach(([key, label]) => {
            if (looksUnverified(school[key])) missing.push({ key, label });
        });
        const starts = text(school.guarantee_valid_from);
        const ends = text(school.guarantee_valid_until);
        const isDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value)
            && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().startsWith(value + 'T');
        addInvalid('guarantee_valid_from', guaranteeChecks.guarantee_valid_from, !isDate(starts));
        addInvalid('guarantee_valid_until', guaranteeChecks.guarantee_valid_until, !isDate(ends) || ends < starts);
        if (onDate) addInvalid('financial_guarantee', 'Garantie financière : couverture à vérifier à la date de signature', onDate < starts || onDate > ends);
    }
    if (/^oui$/i.test(text(school.quality_label))) {
        if (looksUnverified(school.quality_label_authority)) missing.push({ key: 'quality_label_authority', label: 'Nom et adresse de la préfecture ayant délivré le label' });
        if (looksUnverified(school.quality_label_valid_until)) missing.push({ key: 'quality_label_valid_until', label: 'Date de validité du label qualité' });
        addInvalid('financial_guarantee', checks.financial_guarantee, !/^oui$/i.test(text(school.financial_guarantee)));
    }
    return missing;
}

function validateContractData(data = {}, { signingDay = data.document?.signing_date } = {}) {
    const framework = frameworkState(data);
    const missing = requiredSchoolFields(data.school, { onDate: signingDay }).map((item) => `Établissement : ${item.label}`);
    missing.push(...framework.missing, ...professionalContractMissing(data));
    const studentChecks = {
        first_name: 'prénom de l’élève', last_name: 'nom de l’élève', birth_date: 'date de naissance',
        birth_place: 'lieu de naissance', address: 'adresse de l’élève', postal_code: 'code postal', city: 'ville', email: 'e-mail', phone: 'téléphone'
    };
    Object.entries(studentChecks).forEach(([key, label]) => { if (!text(data.student?.[key])) missing.push(`Élève : ${label}`); });
    const questionnaire = data.evaluation?.source === 'student_questionnaire';
    const digital = data.evaluation?.source === DIGITAL_SOURCE;
    if (questionnaire) missing.push('Évaluation préalable : évaluation à terminer ; questionnaire provisoire conservé');
    const evaluationChecks = digital || questionnaire ? { date:'date de l’évaluation initiale', method:'moyen d’évaluation' } : {
        date: 'date de l’évaluation préalable', method: 'moyen d’évaluation', evaluator_name: 'nom de l’évaluateur',
        authorization_number: 'numéro d’autorisation d’enseigner', authorization_date: 'date de l’autorisation', estimated_hours: 'volume prévisionnel'
    };
    Object.entries(evaluationChecks).forEach(([key, label]) => { if (!text(data.evaluation?.[key])) missing.push(`Évaluation : ${label}`); });
    if (questionnaire && !require('./questionnaire-contract-evaluation').validContractQuestionnaire(data.evaluation)) missing.push('Évaluation : fiche initiale PDF et estimation du barème requises');
    if (digital && !validDigitalContractEvaluation(data.evaluation)) missing.push(data.evaluation.method === QUESTIONNAIRE_METHOD
        ? 'Évaluation : résultat du questionnaire et fiche numérique complète requis'
        : 'Évaluation : résultat des exercices et fiche numérique complète requis');
    if (text(data.evaluation?.estimated_hours) && Number(data.evaluation.estimated_hours) <= 0) missing.push('Évaluation : le volume prévisionnel doit être supérieur à zéro');
    const trainingChecks = { start_date: 'date de prise d’effet', end_date: 'date de fin', duration_months: 'durée du contrat', transmission: 'type de boîte', pack_label: 'formule souscrite' };
    Object.entries(trainingChecks).forEach(([key, label]) => { if (!text(data.training?.[key])) missing.push(`Formation : ${label}`); });
    const includesTheory = data.training?.includes_theory === true;
    const includesPractical = data.training?.includes_practical === true;
    if (!includesTheory && !includesPractical) missing.push('Formation : sélectionner l’enseignement théorique et/ou pratique');
    if (includesTheory) {
        if (!text(data.training?.theory_description)) missing.push('Formation : contenu théorique');
        if (!['onsite', 'distance', 'both'].includes(data.training?.theory_delivery)) missing.push('Formation : lieu de l’enseignement théorique');
        if (!['individual', 'group', 'both'].includes(data.training?.theory_format)) missing.push('Formation : format de l’enseignement théorique');
        if (!['student', 'school'].includes(data.mandates?.theory_exam)) missing.push('Mandat : inscription à l’épreuve théorique');
        if (!['student', 'school'].includes(data.mandates?.theory_exam_transport)) missing.push('Code : trajet vers le centre d’examen');
    }
    if (includesPractical) {
        if (!text(data.training?.practical_lessons) || Number(data.training.practical_lessons) <= 0) missing.push('Formation : nombre de leçons pratiques supérieur à zéro');
        if (!text(data.training?.lesson_unit_minutes) || Number(data.training.lesson_unit_minutes) <= 0) missing.push('Formation : durée d’une leçon pratique');
        if (!Array.isArray(data.training?.practical_locations) || !data.training.practical_locations.length) missing.push('Formation : lieu de l’enseignement pratique');
        if (!['individual', 'group', 'both'].includes(data.training?.practical_format)) missing.push('Formation : format de l’enseignement pratique');
        if (!['student', 'school'].includes(data.mandates?.practical_exam)) missing.push('Mandat : inscription à l’épreuve pratique');
    }
    if (!text(data.training?.delivery_method)) missing.push('Formation : moyens pédagogiques et organisation');
    if (!Array.isArray(data.pricing?.items) || !data.pricing.items.length) missing.push('Tarifs : détail des prestations');
    if (data.pricing?.tariff_schedule_confirmed !== true) missing.push('Tarifs : grille des prestations à compléter et valider avant signature');
    const totalCents = Number(data.pricing?.total_cents);
    const paidCents = Number(data.payment?.paid_cents || 0);
    if (!Number.isFinite(totalCents) || totalCents <= 0) missing.push('Tarifs : total TTC supérieur à zéro');
    if (Number.isFinite(totalCents) && Number.isFinite(paidCents) && paidCents > totalCents) missing.push('Paiement : le montant versé dépasse le total du contrat');
    if (!framework.requires_funding_agreement && !text(data.payment?.method)) missing.push('Paiement : modalité de règlement');
    if (!framework.requires_funding_agreement && !['deposit', 'single', 'per_service', 'installments', 'one_euro', 'other'].includes(data.payment?.plan)) missing.push('Paiement : type d’échéancier');
    if (framework.kind === 'personal_driving' && !text(data.payment?.schedule)) missing.push('Paiement : échéancier ou date d’exigibilité');
    if (!text(data.document?.signing_city)) missing.push('Document : lieu de signature');
    if (!text(data.document?.signing_date)) missing.push('Document : date de signature');
    if (data.evaluation?.sheet_attached !== true) missing.push('Annexe : fiche d’évaluation préalable');
    if (!Array.isArray(data.evaluation?.answers) || !data.evaluation.answers.length) missing.push('Annexe : grille pédagogique de l’évaluation préalable');
    if (data.document?.program_attached !== true) missing.push('Annexe : programme et calendrier prévisionnel');
    const birthDate = new Date(`${String(data.student?.birth_date || '').slice(0, 10)}T12:00:00`);
    const signingDate = new Date(`${String(data.document?.signing_date || '').slice(0, 10)}T12:00:00`);
    const evaluationDate = new Date(`${String(data.evaluation?.date || '').slice(0, 10)}T12:00:00`);
    const startDate = new Date(`${String(data.training?.start_date || '').slice(0, 10)}T12:00:00`);
    const endDate = new Date(`${String(data.training?.end_date || '').slice(0, 10)}T12:00:00`);
    if (!Number.isNaN(evaluationDate.getTime()) && !Number.isNaN(signingDate.getTime()) && evaluationDate > signingDate) missing.push('Évaluation : la date doit précéder ou correspondre à la signature');
    if (!Number.isNaN(startDate.getTime()) && !Number.isNaN(endDate.getTime()) && endDate <= startDate) missing.push('Formation : la date de fin doit suivre la prise d’effet');
    const consumerRemote = framework.kind === 'personal_driving' && framework.rules.withdrawal_days > 0;
    if (!consumerRemote && (data.document?.early_start_requested === true || data.document?.full_performance_waiver === true)) missing.push('Rétractation : la demande de début anticipé ne correspond pas au cadre retenu');
    if (data.document?.full_performance_waiver === true && data.document?.early_start_requested !== true) missing.push('Rétractation : la renonciation suppose une demande de début anticipé');
    if (!Number.isNaN(birthDate.getTime()) && !Number.isNaN(signingDate.getTime())) {
        let age = signingDate.getFullYear() - birthDate.getFullYear();
        const monthDifference = signingDate.getMonth() - birthDate.getMonth();
        if (monthDifference < 0 || (monthDifference === 0 && signingDate.getDate() < birthDate.getDate())) age -= 1;
        const minimumAge = data.training?.mode === 'aac' ? 15 : 16;
        if (age < minimumAge) missing.push(`Élève : âge minimal de ${minimumAge} ans pour le parcours sélectionné`);
        if (age < 18 && !text(data.student?.legal_representative)) missing.push('Élève mineur : représentant légal');
    }
    if (data.school?.legal_confirmed !== true) missing.push('Établissement : confirmation de l’exactitude des mentions légales');
    return missing;
}

function buildContractPdf(data = {}, options = {}) {
    const framework = frameworkState(data);
    const selfFunded = framework.kind === 'self_funded_professional';
    const funded = framework.requires_funding_agreement;
    const personalDistance = framework.kind === 'personal_driving' && framework.framework.conclusion_mode === 'distance';
    const conventionOnly = funded && options.conventionOnly === true;
    const draft = Boolean(options.draft) || !framework.can_prepare || (funded && !conventionOnly);
    const school = data.school || {};
    const student = data.student || {};
    const training = data.training || {};
    const evaluation = data.evaluation || {};
    const digitalEvaluation = evaluation.source === DIGITAL_SOURCE;
    const digitalPresentation = digitalEvaluation ? digitalEvaluationContent(evaluation) : null;
    const provisionalEvaluation = evaluation.source === 'student_questionnaire';
    const evaluationScore = digitalEvaluation && evaluation.score_max
        ? [digitalPresentation.scoreLabel, digitalPresentation.score]
        : provisionalEvaluation
            ? ['Score du questionnaire provisoire', Number.isFinite(evaluation.score_total) ? `${evaluation.score_total > 0 ? '+' : ''}${evaluation.score_total} points` : 'À compléter']
            : ['Résultat de l’évaluation', evaluation.score_max ? `${text(evaluation.score_total)} / ${text(evaluation.score_max)}`
                : evaluation.answers?.some(answer => answer.rubric_version === 'fiche-ecole-v1') ? `${text(evaluation.score_total)} points · fiche école` : 'Non renseigné'];
    const evaluationOrganizer = digitalEvaluation ? [['Organisme', evaluation.evaluator_name]]
        : provisionalEvaluation ? [] : [['Évaluateur', evaluation.evaluator_name]];
    const evaluationVolume = evaluation.estimated_hours ? `${text(evaluation.estimated_hours)} h de formation pratique` : '';
    const pricing = data.pricing || {};
    const payment = data.payment || {};
    const mandates = data.mandates || {};
    const document = data.document || {};
    const reference = text(document.reference, 'PROJET');

    return new Promise((resolve, reject) => {
        const chunks = [];
        const doc = new PDFDocument({
            size: 'A4', margins: { top: 66, right: 46, bottom: 72, left: 46 },
            bufferPages: true, info: { Title: `${framework.document_title} - ${reference}`, Author: 'Auto-Ecole Breteuil', Subject: 'Contrat catégorie B' }
        });
        doc.on('data', (chunk) => chunks.push(chunk));
        doc.on('error', reject);
        doc.on('end', () => resolve(Buffer.concat(chunks)));

        const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;

        function ensureSpace(height = 80) {
            if (doc.y + height > doc.page.height - doc.page.margins.bottom) doc.addPage();
        }

        function heading(title, number = '') {
            ensureSpace(115);
            doc.x = doc.page.margins.left;
            doc.moveDown(0.45);
            doc.fillColor(COLORS.pink).font('Helvetica-Bold').fontSize(9).text(number ? `ARTICLE ${number}` : 'SECTION', doc.page.margins.left, doc.y, { width, characterSpacing: 0.4 });
            doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(16).text(title, doc.page.margins.left, doc.y, { width, lineGap: 2 });
            doc.moveDown(0.45);
        }

        function paragraph(value, opts = {}) {
            ensureSpace(opts.minHeight || 45);
            doc.fillColor(opts.color || COLORS.muted).font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(opts.size || 9.2)
                .text(text(value), doc.page.margins.left, doc.y, { width, align: opts.align || 'justify', lineGap: opts.lineGap ?? 3, paragraphGap: opts.paragraphGap ?? 7,
                    ...(opts.link ? { link: opts.link, underline: true } : {}) });
        }

        function onlineWithdrawalLink() {
            paragraph('Le formulaire « Renoncer au contrat ici » est accessible à l’adresse suivante.');
            paragraph(ONLINE_WITHDRAWAL_URL, { link: ONLINE_WITHDRAWAL_URL, color: COLORS.ink, align: 'left' });
        }

        function labelValue(label, value, x, y, boxWidth) {
            doc.fillColor(COLORS.muted).font('Helvetica-Bold').fontSize(7.5).text(label.toUpperCase(), x, y, { width: boxWidth });
            doc.fillColor(COLORS.ink).font('Helvetica').fontSize(9.3).text(text(value, 'À compléter'), x, y + 13, { width: boxWidth, lineGap: 2 });
        }

        function infoGrid(rows) {
            const columns = 2;
            const gap = 10;
            const cellWidth = (width - gap) / columns;
            for (let index = 0; index < rows.length; index += columns) {
                const row = rows.slice(index, index + columns);
                const bodyHeight = Math.max(...row.map(([, value]) => doc.font('Helvetica').fontSize(9.3)
                    .heightOfString(text(value, 'À compléter'), { width: cellWidth - 24, lineGap: 2 })));
                const cellHeight = Math.max(50, 31 + bodyHeight);
                ensureSpace(cellHeight + 10);
                const y = doc.y;
                row.forEach(([label, value], offset) => {
                    const x = doc.page.margins.left + offset * (cellWidth + gap);
                    doc.roundedRect(x, y, cellWidth, cellHeight, 5).fillAndStroke(COLORS.panel, COLORS.border);
                    labelValue(label, value, x + 12, y + 9, cellWidth - 24);
                });
                doc.y = y + cellHeight + 9;
                doc.x = doc.page.margins.left;
            }
        }

        function callout(title, body, tone = 'pink') {
            ensureSpace(90);
            const tones = {
                pink: { fill: COLORS.pinkSoft, color: COLORS.pink },
                green: { fill: '#edf9f3', color: COLORS.green },
                warning: { fill: '#fff8e8', color: COLORS.warning },
                neutral: { fill: '#f3f4f6', color: COLORS.ink, border: COLORS.border }
            };
            const { fill, color, border = color } = tones[tone];
            doc.font('Helvetica').fontSize(8.8);
            const bodyHeight = doc.heightOfString(text(body), { width: width - 32, lineGap: 3 });
            const height = Math.max(72, bodyHeight + 42);
            const y = doc.y;
            doc.roundedRect(doc.page.margins.left, y, width, height, 6).fillAndStroke(fill, border);
            doc.fillColor(color).font('Helvetica-Bold').fontSize(10).text(title, doc.page.margins.left + 16, y + 13, { width: width - 32 });
            doc.fillColor(COLORS.ink).font('Helvetica').fontSize(8.8).text(text(body), doc.page.margins.left + 16, y + 31, { width: width - 32, lineGap: 3 });
            doc.y = y + height + 10;
            doc.x = doc.page.margins.left;
        }

        function bullet(value) {
            ensureSpace(35);
            const y = doc.y;
            doc.circle(doc.page.margins.left + 3, y + 5, 2).fill(COLORS.pink);
            doc.fillColor(COLORS.muted).font('Helvetica').fontSize(9).text(text(value), doc.page.margins.left + 13, y, { width: width - 13, lineGap: 2, paragraphGap: 5 });
        }

        function checkboxLine(value, isChecked) {
            ensureSpace(25);
            doc.fillColor(isChecked ? COLORS.ink : COLORS.muted).font(isChecked ? 'Helvetica-Bold' : 'Helvetica').fontSize(9.2)
                .text(`${checked(isChecked)} ${text(value)}`, doc.page.margins.left, doc.y, { width, lineGap: 2, paragraphGap: 4 });
        }

        function subheading(title) {
            ensureSpace(72);
            doc.moveDown(0.55);
            doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(11).text(title, doc.page.margins.left, doc.y, { width, paragraphGap: 6 });
        }

        function annexArticle(number, title) {
            subheading(`Article ${number} - ${title}`);
        }

        function withdrawalForm() {
            doc.addPage();
            heading('Annexe 1 - Formulaire de rétractation');
            paragraph(selfFunded
                ? 'Ce formulaire permet d’exercer la rétractation dans le délai indiqué au contrat. Envoie-le par lettre recommandée avec avis de réception ou adresse une déclaration écrite claire par courriel.'
                : 'Ce formulaire peut être envoyé par courrier ou par courriel. Une autre déclaration claire peut également être utilisée dans le délai de rétractation.');
            if (personalDistance) onlineWithdrawalLink();
            callout('Destinataire', `${text(school.legal_name)} - ${text(school.address)} - ${text(school.email)}`);
            paragraph(`Je soussigné(e) ${text(student.first_name, '................................')} ${text(student.last_name, '................................')}, demeurant ${text(student.address, '................................................................................................')}, vous notifie ma rétractation du contrat référencé ${reference}.`);
            infoGrid([
                ['Contrat conclu le', dateFr(document.signing_date, '................................')], ['Demande envoyée le', '................................'],
                ['Nom de l’élève', `${text(student.first_name, '................................')} ${text(student.last_name, '')}`], ['Adresse', `${text(student.address, '................................')}, ${text(student.postal_code)} ${text(student.city)}`]
            ]);
            paragraph('Signature en cas d’envoi sur papier');
            ensureSpace(130);
            doc.roundedRect(doc.page.margins.left, doc.y + 8, width, 105, 6).stroke(COLORS.border);
        }

        if (!conventionOnly) renderDrivingContract();

        function renderDrivingContract() {
        doc.fillColor(COLORS.pink).rect(0, 0, doc.page.width, 128).fill();
        doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(10).text('AUTO-ÉCOLE BRETEUIL', 46, 34, { characterSpacing: 0.8 });
        doc.fontSize(20).text(framework.document_title, 46, 55, { width, lineGap: 2 });
        doc.font('Helvetica').fontSize(11).text('Catégorie B du permis de conduire', 46, 108);
        doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(11).text(`Référence ${reference}`, 46, 151);
        doc.fillColor(COLORS.muted).font('Helvetica').fontSize(9).text(`Établi le ${dateFr(document.created_at, dateFr(new Date().toISOString()))}`, 46, 169);
        doc.y = 205;

        callout(framework.label, `Payeur : ${framework.payer_label}. Conclusion : ${framework.conclusion_label}. ${framework.instruction}`, 'neutral');

        heading('Votre formation en bref');
        infoGrid([
            ['Formule choisie', training.pack_label],
            ['Transmission', training.transmission === 'automatic' ? 'Boîte automatique' : training.transmission === 'manual' ? 'Boîte manuelle' : 'Véhicule adapté'],
            ['Cours pratiques compris', training.includes_practical ? `${text(training.practical_lessons, 'À compléter')} cours de conduite de ${text(training.lesson_unit_minutes, '45')} min` : 'Aucun'],
            ['Évaluation préalable', provisionalEvaluation ? 'À terminer · questionnaire provisoire enregistré' : evaluation.date ? `Réalisée le ${dateFr(evaluation.date)}` : 'À réaliser avant la signature'],
            ['Volume prévisionnel estimé', evaluationVolume || 'À compléter après l’évaluation'],
            ['Prix du forfait', money(pricing.total_cents)]
        ]);
        paragraph('Le volume estimé après l’évaluation peut être différent du nombre de cours compris dans le forfait choisi. Aucun cours complémentaire n’est imposé : son nombre et son prix nécessitent un accord écrit de l’élève.');

        heading('Type de formation');
        checkboxLine('Formation B traditionnelle', training.mode === 'standard');
        checkboxLine('Apprentissage anticipé de la conduite (AAC)', training.mode === 'aac');
        checkboxLine('Conduite supervisée', training.mode === 'supervised');
        checkboxLine('Boîte manuelle', training.transmission === 'manual');
        checkboxLine('Boîte automatique', training.transmission === 'automatic');
        checkboxLine('Véhicule spécialement adapté', training.transmission === 'adapted');

        doc.addPage();
        heading('Les parties', '1');
        paragraph('Entre l’établissement d’enseignement de la conduite désigné ci-dessous et l’élève, ou son représentant légal lorsque l’élève est mineur, il est convenu ce qui suit.');
        infoGrid([
            ['Raison sociale', school.legal_name], ['Nom commercial', school.trade_name],
            ['Forme juridique', school.legal_form], ['Capital social', school.share_capital],
            ['SIREN / SIRET', `${text(school.siren)} / ${text(school.siret)}`], ['RCS / RNE', school.rcs],
            ['N° TVA', school.vat_number || 'Non applicable'], ['Adresse', school.address],
            ['Téléphone / e-mail', `${text(school.phone)} · ${text(school.email)}`], ['Responsable', `${text(school.operator_name)} · ${text(school.operator_capacity)}`],
            ['Agrément préfectoral', `${text(school.approval_number)} · délivré ou renouvelé le ${dateFr(school.approval_date)}${school.approval_valid_until ? ` · valable jusqu’au ${dateFr(school.approval_valid_until)}` : ''}`],
            ['Autorité', school.approval_authority]
        ]);

        paragraph('Élève', { bold: true, color: COLORS.ink, size: 11 });
        infoGrid([
            ['Nom et prénom', `${text(student.last_name)} ${text(student.first_name)}`], ['Né(e) le / à', `${dateFr(student.birth_date)} · ${text(student.birth_place, 'À compléter')}`],
            ['Adresse', `${text(student.address)}, ${text(student.postal_code)} ${text(student.city)}`], ['Téléphone / e-mail', `${text(student.phone)} · ${text(student.email)}`],
            ['NEPH', student.neph || 'Non attribué ou à compléter'], ['Représentant légal', student.legal_representative || 'Non applicable']
        ]);

        if (framework.framework?.payer === 'relative') {
            const payer = framework.framework;
            paragraph(`Règlement prévu par ${text(payer.funder_name, 'proche à identifier')}. ${[payer.address, payer.contact].filter(Boolean).join(' · ')}`);
        }

        heading('Évaluation préalable obligatoire', '2');
        paragraph('Le présent contrat est conclu après une évaluation préalable du niveau de l’élève. La fiche d’évaluation correspondante doit être annexée au contrat. Cette estimation peut évoluer selon la progression constatée, sans rendre obligatoires des heures supplémentaires non acceptées.');
        infoGrid([
            ['Date', dateFr(evaluation.date)], ['Moyen utilisé', evaluation.method],
            ...evaluationOrganizer,
            ...(digitalEvaluation || provisionalEvaluation ? [] : [['Autorisation d’enseigner', evaluation.authorization_number ? `${text(evaluation.authorization_number)} · délivrée le ${dateFr(evaluation.authorization_date)}` : 'À compléter']]),
            ['Volume prévisionnel', evaluationVolume || 'À compléter'],
            evaluationScore,
            ['Fiche d’évaluation', provisionalEvaluation ? 'Évaluation préalable à terminer' : evaluation.sheet_attached ? 'Annexée' : 'À joindre avant signature']
        ]);
        if (evaluation.evaluation_notes && !digitalEvaluation) paragraph(`${provisionalEvaluation ? 'Précision de l’élève' : 'Observations de l’enseignant'} : ${text(evaluation.evaluation_notes)}`);
        if (digitalEvaluation) paragraph(digitalPresentation.note);
        else if (provisionalEvaluation) paragraph('Le questionnaire provisoire fournit une première estimation. L’évaluation préalable doit être terminée avant la signature.');
        else paragraph('Le score et le volume indiqués sont une estimation pédagogique interne, révisable pendant la formation ; ils ne constituent ni une garantie de niveau ni une garantie de réussite.');

        heading('Objet, prise d’effet et durée', '3');
        for (const [label, value] of professionalTrainingSections(data)) {
            paragraph(label, { bold: true, color: COLORS.ink });
            paragraph(value || 'À compléter avant signature');
        }
        paragraph('Le contrat organise l’enseignement théorique et/ou pratique de la conduite des véhicules de catégorie B et de la sécurité routière, conformément aux textes applicables. Il prend effet le jour de sa signature par les parties.');
        infoGrid([
            ['Prise d’effet', dateFr(training.start_date)], ['Fin prévue', dateFr(training.end_date)],
            ['Durée', `${text(training.duration_months)} mois`], ['Formule', training.pack_label],
            ['Formation théorique', training.includes_theory ? training.theory_description : 'Non souscrite'],
            ['Formation pratique', training.includes_practical ? `${text(training.practical_lessons, 'À compléter')} cours : ${text(training.lesson_unit_minutes, '45')} min de conduite effective par cours` : 'Non souscrite']
        ]);
        checkboxLine('L’élève souscrit à l’enseignement théorique', training.includes_theory === true);
        checkboxLine('L’élève souscrit à l’enseignement pratique', training.includes_practical === true);
        if (training.online_revision_included === true && training.includes_theory !== true) {
            paragraph('La formule comprend les contrôles de connaissances théoriques sans enseignant et l’accès e-learning pour réviser. Elle ne comprend pas la formation au code ni le livre « code de la route » ; le code doit déjà être obtenu.');
        }
        paragraph('Les prix et les stipulations contractuelles ne sont pas révisables pendant cette durée, sauf modification législative ou réglementaire. Une prolongation peut être convenue par avenant écrit.');

        heading('Tarifs des prestations et prix de la formation', '4');
        paragraph('La colonne « Unité TTC » indique les tarifs des prestations. « Compris » signale une composante déjà couverte par le prix du forfait, sans supplément ni addition des valeurs unitaires. Un tiret signifie que la prestation n’est pas retenue dans cet exemplaire, sans signifier qu’elle est gratuite. Les quantités doivent être arrêtées avant signature.', { align: 'left' });
        const manualLessonPrice = getHourlyPriceCents('manual');
        const automaticLessonPrice = getHourlyPriceCents('auto');
        paragraph(`Le tarif d’un cours de conduite de 45 min est de ${money(manualLessonPrice)} en boîte manuelle et de ${money(automaticLessonPrice)} en boîte automatique. Rapportés à 60 min de formation pratique, ces tarifs correspondent à environ ${money(manualLessonPrice * 60 / 45)} et ${money(automaticLessonPrice * 60 / 45)}.`, { align: 'left' });
        const tableX = doc.page.margins.left;
        const col = [width * 0.43, width * 0.08, width * 0.16, width * 0.14, width * 0.19];
        const codeIncluded = training.includes_theory === true;
        const onlineRevisionIncluded = codeIncluded || training.online_revision_included === true;
        const drivingIncluded = training.includes_practical === true;
        const examIncluded = training.exam_accompaniment_included === true;
        const preliminaryAppointmentIncluded = training.preliminary_appointment_included === true;
        const tariffRows = [
            { group: 'FRAIS ADMINISTRATIFS' },
            ['Évaluation préalable (si non déjà réalisée)', 'X', money(PACK_PRICES_CENTS['carte-evaluation']), evaluation.sheet_attached ? '1' : '—', evaluation.sheet_attached ? 'Compris' : '—'],
            ['Gestion de l’élève et ouverture du dossier', '—', '—', '—', '—'],
            ['Mandat pour inscription sur l’ANTS', '—', '20,00 €', mandates.administration ? '1' : '—', mandates.administration ? 'Compris' : '—'],
            ['Mandat pour fabrication du titre après réussite', '—', '—', '—', '—'],
            ['Livret d’apprentissage numérique (espace élève)', 'X', '55,00 €', drivingIncluded ? '1' : '—', drivingIncluded ? 'Compris' : '—'],
            ['Frais de résiliation avant la pratique, si applicables', '—', '—', '—', '—'],
            { group: 'FORMATION THÉORIQUE' },
            ['Livre « code de la route » en ligne', '—', '190,00 €', codeIncluded ? '1' : '—', codeIncluded ? 'Compris' : '—'],
            ['Cours thématique sans enseignant', '—', '—', '—', '—'],
            ['Cours de code avec enseignant', '—', '—', '—', '—'],
            ['Contrôle de connaissances sans enseignant', '—', '190,00 €', onlineRevisionIncluded ? '1' : '—', onlineRevisionIncluded ? 'Compris' : '—'],
            ['Contrôle de connaissances avec enseignant', '—', '—', '—', '—'],
            ['Accès e-learning', '—', '150,00 €', onlineRevisionIncluded ? '1' : '—', onlineRevisionIncluded ? 'Compris' : '—'],
            ['Accompagnement à l’ETG', '—', '—', '—', '—'],
            { group: 'FORMATION PRATIQUE' },
            ['Rendez-vous préalable (AAC ou supervisée)', 'Si requis', money(PACK_PRICES_CENTS['carte-rdv']), preliminaryAppointmentIncluded ? '1' : '—', preliminaryAppointmentIncluded ? 'Compris' : '—'],
            ['Rendez-vous pédagogique (AAC)', 'Si requis', money(PACK_PRICES_CENTS['carte-rdv']), '—', '—'],
            ['Cours de conduite individuel B manuelle (45 min)', '—', money(manualLessonPrice), training.includes_practical && training.transmission === 'manual' ? text(training.practical_lessons, '—') : '—', training.includes_practical && training.transmission === 'manual' ? 'Dans forfait' : '—'],
            ['Cours de conduite individuel B automatique (45 min)', '—', money(automaticLessonPrice), training.includes_practical && training.transmission === 'automatic' ? text(training.practical_lessons, '—') : '—', training.includes_practical && training.transmission === 'automatic' ? 'Dans forfait' : '—'],
            ['Leçon collective ou écoute pédagogique', '—', '—', '—', '—'],
            ['Leçon sur piste hors circulation (catégorie B)', '—', '—', '—', '—'],
            ['Leçon en véhicule spécialement adapté', '—', '—', '—', '—'],
            ['Leçon sur simulateur sans enseignant', '—', '—', '—', '—'],
            ['Leçon sur simulateur avec enseignant', '—', '—', '—', '—'],
            ['Livre de vérification', '—', '150,00 €', drivingIncluded ? '1' : '—', drivingIncluded ? 'Compris' : '—'],
            ['Séance de vérification', '—', '—', '—', '—'],
            ['Bilan de compétences de fin de formation', 'X', '—', drivingIncluded ? '1' : '—', drivingIncluded ? 'Compris' : '—'],
            ['Bilan demandé en cours de formation', '—', '—', '—', '—'],
            ['Accompagnement à l’examen pratique B manuelle', '—', money(PACK_PRICES_CENTS['carte-accompagnement-manual']), examIncluded && training.transmission === 'manual' ? '1' : '—', examIncluded && training.transmission === 'manual' ? 'Compris' : '—'],
            ['Accompagnement à l’examen pratique B automatique', '—', money(PACK_PRICES_CENTS['carte-accompagnement-auto']), examIncluded && training.transmission === 'automatic' ? '1' : '—', examIncluded && training.transmission === 'automatic' ? 'Compris' : '—']
        ];
        (pricing.items || []).forEach((item) => tariffRows.push([
            text(item.label), '—', draft && !Number(item.unit_cents) ? 'À compléter' : money(item.unit_cents),
            text(item.quantity, '1'), draft && !Number(item.total_cents) ? 'À compléter' : money(item.total_cents)
        ]));
        function tariffHeader() {
            ensureSpace(42);
            const y = doc.y;
            doc.rect(tableX, y, width, 33).fill(COLORS.ink);
            ['Prestation', 'Oblig.', 'Unité TTC', 'Qté pack', 'Montant TTC'].forEach((label, index) => {
                const x = tableX + col.slice(0, index).reduce((sum, value) => sum + value, 0);
                doc.fillColor('#fff').font('Helvetica-Bold').fontSize(7.3).text(label, x + 5, y + 9, { width: col[index] - 10, align: index > 1 ? 'right' : 'left' });
            });
            doc.y = y + 33;
        }
        tariffHeader();
        tariffRows.forEach((row, index) => {
            doc.font('Helvetica').fontSize(7.4);
            const rowHeight = row.group ? 24 : Math.max(29, doc.heightOfString(row[0], { width: col[0] - 10, lineGap: 1 }) + 12);
            const pageBefore = doc.page;
            ensureSpace(rowHeight + 2);
            if (doc.page !== pageBefore) tariffHeader();
            const y = doc.y;
            doc.rect(tableX, y, width, rowHeight).fillAndStroke(row.group ? COLORS.pinkSoft : index % 2 ? '#fff' : COLORS.panel, COLORS.border);
            if (row.group) {
                doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(7.6).text(row.group, tableX + 6, y + 7, { width: width - 12 });
            } else row.forEach((value, cellIndex) => {
                const x = tableX + col.slice(0, cellIndex).reduce((sum, amount) => sum + amount, 0);
                doc.fillColor(COLORS.ink).font(cellIndex === 4 ? 'Helvetica-Bold' : 'Helvetica').fontSize(7.4)
                    .text(value, x + 5, y + 6, { width: col[cellIndex] - 10, align: cellIndex > 1 ? 'right' : 'left', lineGap: 1 });
            });
            doc.y = y + rowHeight;
        });
        ensureSpace(48);
        const totalY = doc.y;
        doc.rect(tableX, totalY, width, 40).fill(COLORS.pinkSoft);
        doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(10).text('PRIX TOTAL TTC', tableX + 12, totalY + 14, { width: width * 0.55 });
        doc.fillColor(COLORS.pink).font('Helvetica-Bold').fontSize(14).text(draft && !Number(pricing.total_cents) ? 'À compléter' : money(pricing.total_cents), tableX + width * 0.65, totalY + 11, { width: width * 0.32, align: 'right' });
        doc.y = totalY + 51;
        if (!draft) infoGrid([
            ['Mode de paiement', payment.method], ['Échéancier', selfFunded ? 'Versements liés à l’avancement, détaillés ci-dessous.' : payment.schedule],
            ['Montant déjà versé', money(payment.paid_cents)], ['Solde restant', draft && !Number(pricing.total_cents) ? 'À compléter' : money(Math.max(0, Number(pricing.total_cents || 0) - Number(payment.paid_cents || 0)))]
        ]);
        paragraph('Modalités de paiement prévues par le contrat', { bold: true, color: COLORS.ink, size: 10 });
        const professionalSchedule = professionalPaymentSchedule(data);
        if (funded) {
            paragraph('Les règles de règlement figurent dans le dossier de prise en charge en annexe. Les versements attendus du financeur suivent l’accord correspondant. Aucun prélèvement sur l’élève n’est prévu par le présent projet.');
        } else if (professionalSchedule) {
            paragraph(payment.professional_schedule_confirmed === true ? 'Échéancier de formation autofinancée validé' : 'Échéancier proposé à vérifier avant signature', { bold: true });
            paragraph(`Aucun paiement exigible pendant les ${professionalSchedule.withdrawal_days} jours du délai applicable après la conclusion par les deux parties, sous réserve des prolongations légales.`);
            paragraph(professionalSchedule.version ? PROFESSIONAL_PAYMENT_INSTRUCTIONS
                : 'Chaque versement est payable par carte bancaire depuis « Mon contrat » dans l’espace élève, dès que l’échéance est ouverte. La facture est disponible après confirmation du paiement.');
            if (professionalSchedule.version) paragraph('Pour cet échéancier, le prix du forfait est réparti à parts égales entre les cours prévus. La part d’un versement qui ne couvre pas un cours entier est reportée au versement suivant.');
            for (const stage of professionalSchedule.stages) {
                const terms = professionalPaymentStageTerms(stage);
                paragraph(`${stage.label} — ${money(stage.amount_cents)}${terms ? `, ${terms}` : ''}.`);
            }
        } else if (selfFunded) {
            paragraph('Cet échéancier s’applique aux forfaits d’au moins quatre cours de 45 minutes, répartis en trois versements couvrant chacun au moins un cours. Les montants et les cours couverts doivent être établis avant signature.');
        } else if (framework.kind === 'personal_driving') {
            if (framework.rules.payment_wait_days) paragraph('Hors établissement, aucun paiement ne peut être reçu avant l’expiration du délai de sept jours à compter de la conclusion.');
            if (payment.schedule) paragraph(`Échéancier convenu : ${text(payment.schedule)}`);
            checkboxLine('Carte bancaire', /carte/i.test(text(payment.method)));
            checkboxLine('Chèque', /ch[eè]que/i.test(text(payment.method)));
            checkboxLine('Virement', /virement/i.test(text(payment.method)));
            checkboxLine('Espèces', /esp[eè]ce/i.test(text(payment.method)));
            checkboxLine('Prélèvement SEPA', /pr[eé]l[eè]vement|sepa/i.test(text(payment.method)));
            checkboxLine('Avec arrhes et règlement du solde', payment.plan === 'deposit');
            checkboxLine('Paiement comptant en un versement', payment.plan === 'single');
            checkboxLine('Paiement à l’unité après chaque prestation', payment.plan === 'per_service');
            checkboxLine('Paiement échelonné en plusieurs versements sans frais', payment.plan === 'installments');
            checkboxLine('Financement « permis à un euro par jour » avec annexe spécifique', payment.plan === 'one_euro');
            checkboxLine('Autre financement décrit dans l’échéancier', payment.plan === 'other');
        } else {
            paragraph('Le mode et les échéances de règlement seront établis après vérification du cadre et du prix.');
        }
        paragraph('L’établissement délivre une note avant paiement. Pour un forfait, cette note détaille les prestations comprises. Une note est délivrée pour toute prestation d’au moins 25 € TTC et, en dessous de ce montant, sur simple demande de l’élève.');

        heading('Programme et organisation de la formation', '5');
        paragraph('La formation théorique porte sur les règles de circulation, les comportements sûrs, le partage de la route, les risques, l’assurance, l’environnement et les documents liés au véhicule. La formation pratique suit les quatre compétences du livret d’apprentissage :');
        bullet('Maîtriser le maniement du véhicule dans un trafic faible ou nul.');
        bullet('Appréhender la route et circuler dans des conditions normales.');
        bullet('Circuler dans des conditions difficiles et partager la route avec les autres usagers.');
        bullet('Pratiquer une conduite autonome, sûre et économique.');
        if (training.includes_theory) {
            paragraph('Organisation de l’enseignement théorique', { bold: true, color: COLORS.ink, size: 10 });
            checkboxLine('Sur place', training.theory_delivery === 'onsite' || training.theory_delivery === 'both');
            checkboxLine('À distance', training.theory_delivery === 'distance' || training.theory_delivery === 'both');
            checkboxLine('En cours individuel', training.theory_format === 'individual' || training.theory_format === 'both');
            checkboxLine('En cours collectif', training.theory_format === 'group' || training.theory_format === 'both');
            paragraph(`Moyens pédagogiques, durée d’accès, plages et éventuelles limitations : ${text(training.delivery_method)}`);
            checkboxLine('L’élève se rend par ses propres moyens à l’épreuve théorique', mandates.theory_exam_transport === 'student');
            checkboxLine('L’école accompagne l’élève à l’épreuve théorique au tarif détaillé', mandates.theory_exam_transport === 'school');
            paragraph('L’élève doit présenter une pièce d’identité valide pour pouvoir passer l’épreuve théorique.');
        }
        if (training.includes_practical) {
            paragraph('Organisation de l’enseignement pratique', { bold: true, color: COLORS.ink, size: 10 });
            checkboxLine('Sur voies ouvertes à la circulation', training.practical_locations?.includes('open_roads'));
            checkboxLine('Sur piste', training.practical_locations?.includes('track'));
            checkboxLine('Sur simulateur avec enseignant', training.practical_locations?.includes('simulator_with_instructor'));
            checkboxLine('Sur simulateur sans enseignant', training.practical_locations?.includes('simulator_without_instructor'));
            checkboxLine('En cours individuel', training.practical_format === 'individual' || training.practical_format === 'both');
            checkboxLine('En cours collectif', training.practical_format === 'group' || training.practical_format === 'both');
            paragraph('Chaque cours comprend 45 minutes de conduite effective et 15 minutes en ligne consacrées à l’enseignement théorique et au bilan pédagogique, soit 60 minutes au total. Le calendrier est établi avec l’élève selon ses disponibilités, celles des enseignants et des véhicules, ainsi que les places d’examen disponibles.');
            if (preliminaryAppointmentIncluded) {
                paragraph('Un rendez-vous préalable à la conduite avec l’accompagnateur est compris dans le prix de cette formule.');
            }
            if (training.premium_followup_included === true) {
                paragraph(training.priority_planning_included === true
                    ? 'La formule Premium comprend le suivi Premium et un accès prioritaire aux créneaux de conduite disponibles.'
                    : 'La formule Premium comprend le suivi Premium.');
            }
            if (training.intensive_planning_included === true) {
                paragraph('La formule Accéléré prévoit des séances rapprochées. Le rythme est convenu avec l’élève selon les créneaux disponibles et sa progression. La date d’examen est fixée lorsque son niveau est validé et qu’une place est attribuée.');
            }
        }
        paragraph('Des bilans de compétence sont réalisés au fil du parcours et, en principe, lors de la dernière leçon prévue. L’élève peut en demander pendant la formation. Si les heures prévues ne suffisent pas ou après un échec, l’école peut proposer un complément motivé. L’élève reste libre de l’accepter ou de le refuser; le volume et le prix font alors l’objet d’un accord écrit ou d’un avenant.');

        heading('Engagements de l’auto-école', '6');
        bullet('Délivrer une formation conforme, avec des enseignants autorisés et des véhicules adaptés, assurés et entretenus.');
        bullet('Informer clairement l’élève de sa progression, de ses besoins pédagogiques, des tarifs et de toute modification proposée.');
        bullet('Établir les cours d’un commun accord et restituer ou reporter toute séance annulée par l’école. Aucune annulation à moins de 48 heures, sauf force majeure ou motif légitime expliqué à l’élève.');
        bullet('Présenter l’élève aux épreuves à une date convenue avec lui, sous réserve des conditions réglementaires, de son niveau objectivé et des places attribuées.');
        bullet('Protéger les données, remettre les justificatifs de paiement et répondre aux demandes ou réclamations.');

        heading('Engagements de l’élève', '7');
        callout('Ce à quoi l’élève s’engage', 'Fournir des informations et justificatifs exacts, payer selon l’échéancier, respecter les rendez-vous et le règlement intérieur, suivre les consignes de sécurité, présenter les documents obligatoires et utiliser ses accès numériques uniquement pour son propre parcours.');
        bullet('Prévenir l’école au moins 48 heures avant une leçon à annuler. À défaut, la leçon peut être due, sauf force majeure ou motif légitime dûment justifié.');
        bullet('Avoir l’âge réglementaire applicable au parcours choisi et être en capacité de suivre la formation.');
        bullet('Détenir pendant les leçons pratiques le livret d’apprentissage et le dossier ou justificatif administratif requis.');
        bullet('Adopter un comportement respectueux envers l’équipe et les autres usagers, et ne pas se présenter à une leçon dans un état incompatible avec une conduite sûre.');
        bullet('Signaler sans délai tout changement d’adresse, de coordonnées, d’état administratif ou de situation pouvant affecter la formation.');
        bullet('Consulter les informations de planning et rester acteur de son apprentissage. La signature du contrat ne garantit pas une date d’examen déterminée ni la réussite à l’épreuve.');

        heading('Absences, annulations et suspension', '8');
        paragraph('Une leçon non décommandée au moins 48 heures à l’avance peut être facturée, sauf force majeure ou motif légitime dûment justifié. Lorsqu’une annulation est imputable à l’école, la séance est reportée ou remboursée. En cas d’empêchement durable justifié, les parties examinent de bonne foi un report, une suspension ou la résiliation du contrat.');
        paragraph('L’école peut interrompre une séance lorsque la sécurité ne peut être assurée. Elle explique alors les motifs et les suites proposées. Toute mesure durable est notifiée à l’élève par écrit.');

        heading('Examens et mandats', '9');
        checkboxLine('Inscription à l’épreuve théorique par l’élève', mandates.theory_exam === 'student');
        checkboxLine('Inscription à l’épreuve théorique par l’école', mandates.theory_exam === 'school');
        checkboxLine('Inscription à l’épreuve pratique par l’élève', mandates.practical_exam === 'student');
        checkboxLine('Inscription à l’épreuve pratique par l’école', mandates.practical_exam === 'school');
        checkboxLine('Mandat donné à l’école pour les démarches administratives du dossier', mandates.administration === true);
        paragraph('Tout mandat confié à l’école peut être révoqué par l’élève. Les frais éventuellement dus à cette occasion sont strictement limités aux moyens réellement engagés avant la révocation. L’élève remet les pièces nécessaires; l’école dépose le dossier lorsqu’il est complet et communique le NEPH dès qu’il est disponible.');
        paragraph('La présentation à l’épreuve pratique ne peut pas être facturée par l’école de conduite. Les éventuels frais d’accompagnement à l’épreuve pratique figurent dans le tableau des prix et ne peuvent dépasser le prix d’une heure de conduite.');

        heading('Résiliation, dossier et sommes dues', '10');
        if (!selfFunded) paragraph('Si l’élève ne souhaite pas conclure le contrat individuel proposé après son évaluation préalable, les sommes versées pour le forfait de formation non commencé lui sont restituées. Une évaluation achetée séparément est traitée selon les conditions annoncées pour cet achat et les droits légaux applicables. Aucun frais non annoncé ou prestation non réalisée n’est déduit du forfait.');
        paragraph('L’élève peut résilier à tout moment un contrat conclu dans l’auto-école, ou après le délai de rétractation lorsqu’il a été conclu à distance. Il adresse sa décision par lettre recommandée, envoi recommandé électronique avec avis de réception ou courriel aux coordonnées de l’établissement. Seules les prestations réalisées restent dues.');
        paragraph('La résiliation demandée par l’élève prend effet 15 jours après la première présentation de l’envoi recommandé, ou immédiatement en présence d’un motif légitime. L’école peut résilier en cas de violence avérée, mise en danger d’autrui, incivilités ou manquements répétés, notamment un retard de paiement non régularisé, après une mise en demeure motivée envoyée par lettre ou envoi recommandé électronique. La résiliation par l’école prend effet 15 jours après cette notification et peut être contestée par l’élève.');
        if (selfFunded) paragraph('En cas d’arrêt de la formation, l’établissement établit un décompte des prestations réalisées et des versements encaissés. Les sommes versées pour des prestations non réalisées sont remboursées au prorata. En cas de force majeure dûment reconnue, seules les prestations dispensées sont dues, à proportion de leur valeur prévue au contrat.');
        else paragraph('La fin du contrat entraîne l’apurement définitif des comptes : les prestations réalisées sont facturées et les sommes payées d’avance pour des prestations non consommées sont remboursées au prorata. Avant tout début de formation pratique, en l’absence de motif légitime et hors paiement par arrhes, seuls des frais de résiliation expressément prévus au tableau des prix et dûment justifiés peuvent être retenus.');
        paragraph('Le dossier administratif numérique et personnel de l’élève est restitué gratuitement, à tout moment, à sa demande ou à celle d’un tiers mandaté. Le retrait de l’agrément de l’école résilie le contrat de plein droit et entraîne le remboursement sans délai des prestations payées et non réalisées.');

        heading('Assurance et garantie financière', '11');
        paragraph('L’école déclare être couverte par une assurance de responsabilité civile garantissant ses véhicules et les dommages pouvant être causés aux tiers ainsi qu’aux personnes présentes dans les véhicules pendant la formation ou les examens pratiques.');
        const hasFinancialGuarantee = /^oui$/i.test(text(school.financial_guarantee));
        const guaranteeDetailsFallback = /^non$/i.test(text(school.financial_guarantee)) ? 'Non applicable' : 'À confirmer';
        const guaranteeRenewal = hasFinancialGuarantee ? dateFr(school.guarantee_renewal_date, '') : '';
        const guaranteeAmount = hasFinancialGuarantee ? text(school.guarantee_amount, 'À compléter') : guaranteeDetailsFallback;
        const hasQualityLabel = /^oui$/i.test(text(school.quality_label));
        infoGrid([
            ['Assureur', school.insurer_name || 'À renseigner depuis le contrat d’assurance des véhicules'], ['Police n°', school.insurance_policy_number || 'À renseigner'],
            ['Garantie financière', school.financial_guarantee || 'À confirmer'], ['Garant', hasFinancialGuarantee ? school.guarantor_name : guaranteeDetailsFallback],
            ['Adresse du garant', hasFinancialGuarantee ? school.guarantor_address : guaranteeDetailsFallback], ['Contrat de garantie', hasFinancialGuarantee ? (school.guarantee_contract_number || school.guarantor_reference) : guaranteeDetailsFallback],
            ['Validité de la garantie', hasFinancialGuarantee ? `${dateFr(school.guarantee_valid_from)} au ${dateFr(school.guarantee_valid_until)}` : guaranteeDetailsFallback],
            [guaranteeRenewal ? 'Montant / renouvellement' : 'Montant garanti', guaranteeRenewal ? `${guaranteeAmount} · ${guaranteeRenewal}` : guaranteeAmount],
            ['Label qualité', school.quality_label || 'À compléter'], ['Préfecture / validité du label', hasQualityLabel ? `${text(school.quality_label_authority)} · ${dateFr(school.quality_label_valid_until)}` : 'Non applicable']
        ]);
        if (hasFinancialGuarantee) paragraph('Dans les conditions et limites de la police, l’organisme garant rembourse directement au titulaire du contrat les prestations payées d’avance et non consommées lorsque l’établissement ne peut plus exécuter les contrats du fait d’une fermeture définitive ou d’une fermeture ininterrompue d’au moins trois mois résultant d’une décision administrative ou judiciaire.');

        heading('Rétractation', '12');
        if (selfFunded) {
            paragraph(`L’élève dispose de ${framework.rules.withdrawal_days} jours à compter de la conclusion. ${framework.rules.withdrawal_days === 14 ? 'Le contrat accorde quatorze jours. Le minimum prévu par le Code du travail est de dix jours. ' : ''}Aucune somme n’est exigible avant expiration. Les conditions d’exercice sont précisées à l’article 3. Le formulaire figure en annexe.`);
        } else if (funded) {
            paragraph('Le dossier du financeur précise les conditions d’annulation et de prise en charge. Les droits applicables au contrat de conduite restent réservés.');
        } else if (framework.kind === 'personal_driving' && framework.rules.withdrawal_days) {
            paragraph(`Le contrat est conclu ${framework.framework.conclusion_mode === 'distance' ? 'à distance' : 'hors établissement'}. Le délai de rétractation est de 14 jours à compter de sa conclusion, sous réserve des prolongations légales. Le formulaire figure en annexe.`);
            if (personalDistance) onlineWithdrawalLink();
            if (personalDistance && document.consumer_early_start_version) {
                paragraph('Lors de la signature en ligne, l’élève ou son représentant légal peut demander expressément de commencer avant la fin du délai et reconnaître la perte du droit après exécution complète. Les choix acceptés sont joints à la preuve de signature.');
            } else {
                checkboxLine('Demande expresse de début anticipé formulée par l’élève', document.early_start_requested === true);
                checkboxLine('Reconnaissance expresse de la perte du droit après exécution complète', document.full_performance_waiver === true);
            }
            paragraph('En cas de demande expresse de début anticipé et de rétractation, le décompte est proportionnel aux prestations effectivement réalisées, dans les conditions du Code de la consommation.');
            if (framework.rules.payment_wait_days) paragraph('Aucun paiement ni contrepartie ne peut être reçu avant l’expiration du délai de sept jours.');
        } else if (framework.kind === 'personal_driving') {
            paragraph('Contrat conclu à l’agence. Les conditions de résiliation figurent à l’article 10.');
        } else {
            paragraph('Les conditions applicables dépendent du mode de conclusion et du financement à préciser.');
        }

        heading('Données personnelles et communications', '13');
        paragraph(`Les données strictement nécessaires sont traitées pour l’inscription, l’exécution du contrat, la gestion administrative et financière, le planning, le suivi pédagogique, les examens et les obligations légales. Les catégories de sous-traitants et leurs finalités déclarées par l’établissement sont : ${text(school.data_processors, 'à compléter')}. Ils agissent pour le compte de l’école dans le cadre d’engagements conformes au RGPD.`);
        paragraph(`Les données sont conservées pendant la durée du contrat puis ${text(school.data_retention_years, '5')} ans à compter de son terme. Les droits d’accès, portabilité, rectification, effacement, limitation et opposition peuvent être exercés auprès de ${text(school.privacy_contact, school.email)}. L’élève peut également saisir la CNIL.`);
        checkboxLine('L’élève accepte l’utilisation de ses données par les partenaires de l’école à des fins de prospection', document.marketing_consent === true);
        paragraph('L’élève peut s’inscrire gratuitement sur la liste d’opposition au démarchage téléphonique Bloctel. Les communications indispensables au suivi du contrat ne constituent pas du démarchage commercial.');

        heading('Réclamations et règlement des litiges', '14');
        paragraph(`Toute réclamation relative à la validité, à l’exécution ou à la résiliation du contrat est adressée à l’établissement : ${text(school.email)} – ${text(school.address)}. L’école et l’élève recherchent d’abord une solution amiable.`);
        paragraph(`Après une réclamation écrite préalable restée sans solution, l’élève peut saisir gratuitement le médiateur de la consommation dans le délai d’un an : ${text(school.mediator_name, 'À compléter')} – ${text(school.mediator_address, 'À compléter')} – ${text(school.mediator_email, 'À compléter')}.`);
        paragraph('Le contrat est soumis au droit français. Le consommateur peut saisir une juridiction territorialement compétente selon le code de procédure civile, ou celle du lieu où il demeurait lors de la conclusion du contrat ou de la survenance du fait dommageable. Aucune clause ne le prive d’un droit impératif prévu par le droit de la consommation.');

        heading('Règlement intérieur et annexes', '15');
        checkboxLine('L’établissement dispose d’un règlement intérieur remis avant signature', school.internal_rules === true);
        checkboxLine('Fiche d’évaluation préalable annexée', evaluation.sheet_attached === true);
        checkboxLine('Programme et calendrier prévisionnel annexés', document.program_attached === true);
        checkboxLine('Tarifs détaillés remis à l’élève', true);
        paragraph('Les annexes remises en même temps que le contrat en font partie intégrante. En cas de contradiction, une disposition légale impérative prévaut.');

        if (framework.kind !== 'self_funded_professional') {
            doc.addPage();
            heading('Conditions particulières de vente - formations théoriques seules');
            callout('Champ d’application', 'Cette section s’applique uniquement si l’élève souscrit une formation théorique sans formation pratique dans le même contrat. Elle ne modifie pas le contrat de formation B comprenant des leçons de conduite.');
            annexArticle(1, 'Objet et accès au code');
            paragraph('La prestation porte sur la préparation à l’épreuve théorique générale du permis de conduire. Le support, le nombre de cours ou de séries, le mode de correction et la durée d’accès sont ceux indiqués dans la commande individualisée. L’accès personnel est communiqué après confirmation de l’inscription et selon les conditions de paiement convenues. Aucun nombre de questions ou taux de réussite n’est garanti en dehors de la description de la formule.');
            annexArticle(2, 'Utilisation de l’espace en ligne');
            paragraph('L’élève conserve ses identifiants confidentiels et signale une utilisation non autorisée. Il utilise un équipement et une connexion compatibles. En cas d’indisponibilité imputable au service, l’école recherche une remise en accès ou une solution pédagogique équivalente. Les contenus sont réservés à l’apprentissage personnel et ne peuvent être diffusés sans autorisation.');
            annexArticle(3, 'Examen théorique et règlement');
            paragraph('L’inscription à l’ETG est effectuée par l’élève ou par l’école selon le mandat coché. Le déplacement vers le centre d’examen n’est compris que s’il est explicitement prévu. Une nouvelle présentation après échec est traitée selon les prestations réellement achetées.');
            annexArticle(4, 'Durée, sortie et données');
            paragraph('La durée contractuelle et la fin de l’accès numérique figurent dans le contrat ou le récapitulatif accepté. Une prolongation ou un renouvellement suppose un nouvel accord sur son prix. L’élève peut obtenir gratuitement la restitution de son dossier. Rétractation, résiliation, remboursement et données personnelles suivent les articles du contrat et les droits impératifs du consommateur.');
        }

        doc.addPage();
        heading('Conditions particulières de vente - conduite permis B');
        callout('Champ d’application', 'Cette section complète uniquement un contrat individuel de formation pratique à la catégorie B, en boîte manuelle ou automatique, y compris lorsque la théorie est également souscrite.');
        annexArticle(1, 'Évaluation, volume et parcours');
        paragraph('La formation pratique est précédée de l’évaluation obligatoire jointe en annexe 2. Son volume prévisionnel est distinct des leçons comprises dans le forfait. Les compétences sont suivies dans le livret d’apprentissage. Les éventuels minima réglementaires de formation et de circulation doivent être réellement accomplis; une quantité de cours vendue ne les remplace pas. Les parcours AAC et conduite supervisée nécessitent les modalités et rendez-vous spécifiques prévus par les textes et un contrat adapté.');
        annexArticle(2, 'Leçon et réservation');
        paragraph('Une leçon Breteuil comprend 45 minutes de conduite effective et 15 minutes en ligne consacrées à l’enseignement théorique et au bilan pédagogique. Les créneaux confirmés, lieux de rendez-vous, enseignants et véhicules sont communiqués à l’élève. Le suivi pédagogique et les bilans permettent de décider des objectifs suivants. L’élève signale une absence dès que possible; les délais d’annulation, motifs légitimes et conséquences financières figurent aux articles 7 et 8.');
        annexArticle(3, 'Dossier, examen et prestations supplémentaires');
        paragraph('L’élève peut confier certaines formalités à l’école par mandat révocable. Les pièces de son dossier lui sont restituées gratuitement. La date d’examen pratique est convenue en fonction des places disponibles et du niveau constaté. Sa présentation est gratuite. L’accompagnement, lorsqu’il est choisi ou compris, est identifié et tarifé séparément ou explicitement dans la formule, dans la limite légale. Les cours supplémentaires nécessitent l’accord préalable de l’élève sur leur quantité et leur prix.');
        annexArticle(4, 'Paiement et fin de formation');
        paragraph('Le tableau des prestations individualisé précise ce qui est dû et payé. Le contrat prend effet et se termine aux dates inscrites. En cas de rétractation ou de résiliation, le décompte porte sur les prestations effectivement exécutées et les sommes versées; les prestations payées d’avance et non réalisées sont traitées selon l’article 10 et le droit applicable. La réussite à l’examen ne peut être promise.');

        if (framework.kind !== 'self_funded_professional') {
            doc.addPage();
            heading('Conditions particulières de vente - conduite permis AM');
            callout('Champ d’application limité', 'Breteuil présente une formation AM option quadricycle léger à moteur (voiture sans permis). Les présentes conditions ne concernent pas l’option cyclomoteur. Elles ne s’appliquent pas au contrat catégorie B et ne remplacent pas un contrat AM individualisé indiquant son prix, ses dates et ses signataires.', 'warning');
            annexArticle(1, 'Prérequis et formation');
            paragraph('L’élève vérifie son éligibilité et fournit l’ASSR 1, l’ASSR 2 ou l’ASR lorsqu’elle est exigée. Le parcours AM comprend au minimum huit heures sur au moins deux jours, sans dépasser quatre heures de formation par jour. Il comprend cinq séquences : représentations de la conduite, conduite hors circulation, apports de code, conduite sur voies ouvertes à la circulation, puis sensibilisation aux risques. Le livret de formation est remis selon la réglementation.');
            annexArticle(2, 'Mineurs et attestation');
            paragraph('Pour un élève mineur, le représentant légal intervient à la conclusion du contrat et participe à la séquence finale lorsque la réglementation l’exige. La formation suppose assiduité, participation active et respect des règles de sécurité. L’attestation de suivi, option quadricycle léger, n’est délivrée que si ces conditions sont remplies. Les démarches de délivrance du titre suivent ensuite les règles administratives applicables.');
            annexArticle(3, 'Prix et limites de l’offre');
            paragraph('Le prix, les séquences comprises, le calendrier et les éventuels frais complémentaires sont indiqués dans le contrat AM propre à l’élève. Aucune épreuve pratique du permis B ni accompagnement à celle-ci n’est incluse dans une formule AM. Un dépassement de la durée minimale de formation requiert l’accord de l’élève ou de son représentant légal lorsqu’il est mineur.');
        }

        ensureSpace(250);
        heading('Signatures');
        const onlineSignatureSlots = !draft && !funded && framework.framework?.conclusion_mode === 'distance'
            && document.signature_channel === 'online' ? {} : null;
        const signingCity = text(document.signing_city, 'Marseille');
        paragraph(onlineSignatureSlots || (selfFunded && draft) ? `Fait à ${signingCity}.`
            : `Fait à ${signingCity}, le ${dateFr(document.signing_date)} en deux exemplaires, un pour chaque partie.`);
        ensureSpace(190);
        const signatureY = doc.y + 8;
        const signatureGap = 10;
        const signatureWidth = (width - signatureGap * 2) / 3;
        [
            ['student', 'L’élève', `${text(student.first_name)} ${text(student.last_name)}`, 'Lu et approuvé'],
            ['representative', 'Représentant légal', student.legal_representative || 'Non applicable', 'Signature si l’élève est mineur'],
            ['school', 'L’établissement', onlineSignatureSlots ? text(school.operator_name)
                : `${text(school.operator_name)}\n${text(school.operator_capacity)}`, 'Signature et cachet']
        ].forEach(([role, title, name, note], index) => {
            const x = doc.page.margins.left + index * (signatureWidth + signatureGap);
            const innerWidth = signatureWidth - 22;
            doc.roundedRect(x, signatureY, signatureWidth, 150, 6).stroke(COLORS.border);
            doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(9.5).text(title, x + 11, signatureY + 12, { width: innerWidth });
            doc.fillColor(COLORS.muted).font('Helvetica').fontSize(8).text(name, x + 11, signatureY + 31, {
                width: innerWidth, ...(onlineSignatureSlots ? { height: 22, ellipsis: true } : {})
            });
            if (!onlineSignatureSlots) {
                doc.fillColor(COLORS.muted).font('Helvetica-Oblique').fontSize(7.5).text(note, x + 11, signatureY + 128, { width: innerWidth });
            } else if (role !== 'representative' || student.is_minor === true) {
                onlineSignatureSlots[role] = [x + 11, doc.page.height - signatureY - 140, innerWidth, 85];
            }
        });
        if (onlineSignatureSlots) doc.page.dictionary.data.BreteuilContractSignatureSlots = onlineSignatureSlots;
        doc.y = signatureY + 165;
        if (document.online_acceptance?.decided_at) {
            paragraph(`Accord exprimé en ligne par ${text(document.online_acceptance.full_name)} le ${dateFr(document.online_acceptance.decided_at)} depuis son compte élève authentifié. Empreinte SHA-256 de la proposition acceptée : ${text(document.online_acceptance.original_pdf_sha256)}. La trace détaillée de cette action est conservée séparément par l’établissement.`, { minHeight: 85, align: 'left' });
        }

        if (framework.rules.withdrawal_days > 0) withdrawalForm();
        }

        if (funded) {
            const funder = framework.framework;
            const convention = funder.funder_type && funder.funder_type !== 'cpf';
            const program = framework.training_program;
            const perCourse = training.convention_per_course === true && program?.pack_minutes > 0;
            const buyerName = funder.buyer_is_funder === true ? funder.funder_name : funder.buyer_name;
            const buyerAddress = funder.buyer_is_funder === true ? funder.address : funder.buyer_address;
            if (!conventionOnly) doc.addPage();
            heading(funder.funder_type === 'cpf' ? 'Dossier Mon Compte Formation'
                : conventionOnly ? 'Convention de formation professionnelle' : convention ? 'Projet de convention de formation' : 'Dossier de financement à compléter');
            if (conventionOnly) paragraph(`Permis B · Référence ${reference}`, { align: 'left' });
            else paragraph(framework.instruction);
            const fundingRows = [
                ...(convention ? [
                    ['Organisme de formation', [school.legal_name, school.address].filter(Boolean).join(' · ')],
                    ['Acheteur de la formation', [buyerName, buyerAddress].filter(Boolean).join(' · ')],
                    ['Représentant de l’acheteur', funder.buyer_representative]
                ] : []),
                ['Dispositif', labels.funder_type[funder.funder_type]],
                ['Financeur', funder.funder_name],
                ['Adresse et contact', [funder.address, funder.contact].filter(Boolean).join(' · ')],
                ['Référence de prise en charge', funder.agreement_reference],
                ['Formation et durée', `${text(training.pack_label)} · ${text(training.duration_months)} mois`],
                ...(conventionOnly ? [
                    ['Représentant de l’organisme', [school.operator_name, school.operator_capacity, school.siret ? `SIRET ${school.siret}` : '', school.approval_number ? `Agrément ${school.approval_number}` : ''].filter(Boolean).join(' · ')],
                    ['Bénéficiaire', [student.first_name, student.last_name].filter(Boolean).join(' ')],
                    ...professionalTrainingSections(data),
                    ['Évaluation préalable', `${dateFr(evaluation.date)} · ${text(evaluation.method)} · ${text(evaluation.estimated_hours)} h de pratique préconisées. Fiche en annexe.`]
                ] : []),
                ...(convention ? [
                    ['Période de réalisation prévue', `Du ${dateFr(training.start_date)} au ${dateFr(training.end_date)}`],
                    [perCourse ? 'Format des séances du forfait' : 'Pratique incluse dans le forfait', perCourse
                        ? `${text(training.practical_lessons)} séances de 60 min : 45 min de conduite et 15 min de théorie à distance par séance.`
                        : program.pack_minutes > 0
                            ? `${text(training.practical_lessons)} cours de ${text(training.lesson_unit_minutes)} min, soit ${teachingDuration(program.pack_minutes)}` : 'À préciser'],
                    ['Formation pratique au programme', `${teachingDuration(funder.practical_minutes)}, dont ${teachingDuration(funder.road_minutes)} sur voies ouvertes à la circulation${funder.supervised_simulator_minutes > 0 ? ` et ${teachingDuration(funder.supervised_simulator_minutes)} sur simulateur en présence de l’enseignant` : ''}`],
                    ['Enseignement à distance', teachingDuration(funder.distance_minutes)],
                    ...(funder.distance_minutes > 0 ? [['Modalités de l’enseignement à distance', funder.distance_delivery]] : []),
                    ...(!perCourse ? [['Autres enseignements en présentiel', teachingDuration(funder.other_in_person_minutes)]] : []),
                    ['Durée totale des enseignements', teachingDuration(program.total_minutes)],
                    ['Part des enseignements à distance sur la durée totale', program.total_minutes > 0
                        ? new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 2 }).format(funder.distance_teaching_percent / 100)
                        : 'À calculer selon le programme'],
                    ...(funder.practice_exception ? [['Dispense de volume minimal', 'Autre catégorie de permis déjà détenue, hors AM et B1. Justificatif à contrôler.']] : []),
                    ...(funder.practice_included_in_price === true && funder.practical_minutes > program.pack_minutes && program.pack_minutes > 0
                        ? [['Complément compris dans le prix total', teachingDuration(funder.practical_minutes - program.pack_minutes)]] : []),
                    ...(funder.practice_explanation ? [['Organisation de la pratique et prise en charge', funder.practice_explanation]] : [])
                ] : []),
                ['Prix total TTC', Number(pricing.total_cents) > 0 ? money(pricing.total_cents) : 'À confirmer'],
                ['Prise en charge annoncée', funder.coverage_amount_cents > 0 ? money(funder.coverage_amount_cents) : 'À confirmer'],
                ['Part personnelle', framework.student_share_cents == null ? 'À confirmer' : money(framework.student_share_cents)],
                ['Modalités de facturation et de règlement', funder.payment_terms]
            ];
            for (const [label, value] of fundingRows) {
                paragraph(label, { bold: true, color: COLORS.ink, minHeight: 66 });
                paragraph(value || 'À compléter');
            }
            if (perCourse && training.transmission === 'manual' && funder.practical_minutes < 1200 && !funder.practice_exception) {
                paragraph('Le forfait décrit ici couvre une partie du parcours. Pour un premier permis B manuel, le minimum réglementaire est de 20 h de formation pratique. Le parcours complet doit être vérifié avant de finaliser la convention.');
            }
            if (conventionOnly) {
                paragraph('Le calendrier individuel est communiqué au bénéficiaire et à l’acheteur avant le démarrage. Le livret, les bilans et les justificatifs de réalisation permettent de suivre la formation. Les parties conservent un exemplaire daté et signé de la convention et ses annexes.');
                paragraph('En cas de report ou d’arrêt anticipé, l’organisme informe l’acheteur et le financeur et établit un décompte des prestations réalisées. Tout changement du prix, du programme ou de la période est convenu par écrit, selon les conditions de prise en charge.');
            } else paragraph('Le projet est à rapprocher du contrat B et de son évaluation préalable, du programme, du calendrier, des modalités de formation et du justificatif de prise en charge. L’accord du financeur et les signatures prévues par le dispositif doivent être vérifiés avant la finalisation.');
            if (framework.requires_individual_student_contract) paragraph('La part payée personnellement nécessite un contrat individuel distinct. Le délai sans paiement et le plafond de 30 % portent sur cette part.');
            if (convention) {
                ensureSpace(200);
                subheading('Signatures de la convention à recueillir');
                const boxY = doc.y;
                const boxWidth = (width - 10) / 2;
                const signatories = [
                    ['Pour l’acheteur', buyerName, funder.buyer_representative],
                    ['Pour l’organisme de formation', school.legal_name, [school.operator_name, school.operator_capacity].filter(Boolean).join(' · ')]
                ];
                signatories.forEach(([title, entity, representative], index) => {
                    const x = doc.page.margins.left + index * (boxWidth + 10);
                    doc.roundedRect(x, boxY, boxWidth, 143, 6).stroke(COLORS.border);
                    doc.fillColor(COLORS.ink).font('Helvetica-Bold').fontSize(9.5).text(title, x + 11, boxY + 12, { width: boxWidth - 22 });
                    doc.fillColor(COLORS.muted).font('Helvetica').fontSize(8).text(text(entity, 'Entité à préciser'), x + 11, boxY + 33, { width: boxWidth - 22 });
                    doc.text(text(representative, 'Représentant habilité à préciser'), x + 11, doc.y + 3, { width: boxWidth - 22 });
                    doc.text('Date et signature', x + 11, boxY + 117, { width: boxWidth - 22 });
                });
                doc.y = boxY + 152;
                doc.x = doc.page.margins.left;
                if (funder.buyer_is_funder === false) paragraph('L’accord de prise en charge du financeur est recueilli séparément, selon les modalités du dispositif.');
            }
        }

        if ((evaluation.sheet_attached === true && Array.isArray(evaluation.answers) && evaluation.answers.length) || draft) {
            doc.addPage();
            const evaluationAnnexTitle = digitalEvaluation ? 'Fiche d’évaluation préalable en ligne'
                : provisionalEvaluation ? 'Questionnaire provisoire' : 'Fiche d’évaluation préalable';
            heading(`${conventionOnly ? 'Annexe' : 'Annexe 2'} - ${evaluationAnnexTitle}`);
            if (digitalEvaluation) paragraph(digitalPresentation.note);
            else if (provisionalEvaluation) paragraph('Cette fiche reproduit les réponses déclarées par l’élève et la première estimation calculée avec le barème du questionnaire.');
            else paragraph('Cette grille reprend les observations pédagogiques enregistrées par l’enseignant. Elle accompagne l’estimation initiale et ne constitue pas une garantie de réussite à l’examen. Les déclarations de santé ou besoins sensibles de l’élève ne figurent pas dans cette annexe.');
            infoGrid([
                ['Date', dateFr(evaluation.date)], ...evaluationOrganizer,
                ['Méthode', evaluation.method], ['Volume prévisionnel', evaluationVolume || 'À compléter'],
                ...(digitalEvaluation ? [['Version du barème', evaluation.rubric_version]] : []),
                ...(!digitalEvaluation && !provisionalEvaluation && (conventionOnly || framework.kind === 'self_funded_professional')
                    ? [['Autorisation d’enseigner', evaluation.authorization_number], ['Date de l’autorisation', dateFr(evaluation.authorization_date)]] : []),
                evaluationScore
            ]);
            let previousCategory = '';
            const answers = evaluation.answers || [];
            for (const answer of digitalEvaluation ? answers : answers.slice(0, 40)) {
                const category = text(answer.category);
                if (digitalEvaluation) ensureSpace(category !== previousCategory ? 135 : 105);
                if (category && category !== previousCategory) {
                    ensureSpace(85);
                    paragraph(category, { bold: true, color: COLORS.ink, size: 10 });
                    previousCategory = category;
                }
                if (digitalEvaluation) {
                    paragraph(text(answer.question), { bold: true, color: COLORS.ink, size: 10, align: 'left' });
                    for (const [label, value] of digitalPresentation.rows(answer)) paragraph(`${label} : ${text(value)}`, { align: 'left' });
                    continue;
                }
                const result = answer.score === null ? 'Non noté ou non applicable'
                    : answer.rubric_version === 'fiche-ecole-v1' && answer.selection?.length
                        ? `${text(answer.score)} points (${answer.selection.map(value => text(value)).join(', ')})`
                        : `${text(answer.score)} points`;
                paragraph(`${text(answer.question, 'Observation')} : ${result}`, { minHeight: 35, align: 'left' });
            }
            if (evaluation.evaluation_notes && !digitalEvaluation) paragraph(`${provisionalEvaluation ? 'Précision de l’élève' : 'Observations de l’enseignant'} : ${text(evaluation.evaluation_notes)}`);
            if (!evaluation.answers?.length) callout('Fiche à joindre', 'Le présent exemplaire est un modèle. La fiche d’évaluation individuelle, datée et complétée par l’enseignant, doit être annexée avant toute signature.', 'warning');
        }

        if (!conventionOnly) renderDrivingAnnexes();

        function renderDrivingAnnexes() {
        internalRules();

        if (document.program_attached === true) {
            doc.addPage();
            heading('Annexe 4 - Programme et déroulement des formations');
            paragraph(`Formation : ${text(training.pack_label)}. Période prévisionnelle du ${dateFr(training.start_date)} au ${dateFr(training.end_date)}. Le rythme et les créneaux sont fixés avec l’élève selon ses disponibilités et les places réellement ouvertes au planning ; cette période ne garantit pas une date d’examen.`);
            if (training.includes_theory === true) paragraph(`Enseignement théorique : ${text(training.theory_description)}. Modalités : ${text(training.theory_delivery)} ; ${text(training.theory_format)}.`);
            if (training.includes_practical === true) {
                paragraph(`${text(training.practical_lessons)} cours pratiques compris dans le forfait, comprenant chacun ${text(training.lesson_unit_minutes)} minutes de conduite effective. La progression suit les quatre compétences du REMC : maîtriser le maniement du véhicule, appréhender la route, circuler dans des conditions difficiles, puis pratiquer une conduite autonome, sûre et économique.`);
                if (framework.kind === 'self_funded_professional' && Number(training.lesson_unit_minutes) === 45) {
                    const count = Number(training.practical_lessons);
                    if (Number.isSafeInteger(count) && count > 0) {
                        paragraph(`Le forfait comprend ${teachingDuration(count * 45)} de conduite effective et ${teachingDuration(count * 15)} d’enseignement théorique et de bilan en ligne, soit ${teachingDuration(count * 60)} au total. Le temps en ligne est distinct de la durée pratique.`);
                    }
                }
                if (framework.training_program?.total_minutes > 0) paragraph('La durée du programme de formation et les modalités des heures pratiques complémentaires figurent dans la convention.');
                paragraph(`Organisation et moyens : ${text(training.delivery_method)}`);
            }
            paragraph('Le calendrier individuel détaillé est communiqué dans le planning élève au fur et à mesure des réservations confirmées. Les éventuelles heures complémentaires nécessitent un accord préalable sur leur prix.');

            if (training.includes_theory === true) {
                annexArticle(1, 'Programme théorique - code de la route');
                paragraph('Le parcours prépare à l’épreuve théorique générale. Les thèmes travaillés sont sélectionnés selon les besoins de l’élève; le nombre de séries, la durée d’accès et les supports effectivement inclus sont ceux indiqués dans la formule souscrite. Aucun volume de questions ni accès illimité n’est garanti par la présente annexe.');
                [
                    'Circulation routière : signalisation, priorités, intersections, vitesse et positionnement.',
                    'Conducteur : vigilance, perception, fatigue, alcool, stupéfiants et distractions.',
                    'Route : adhérence, visibilité, ouvrages routiers et conduite selon les conditions.',
                    'Autres usagers : piétons, cyclistes, deux-roues, véhicules lourds et partage de la route.',
                    'Réglementation et documents : permis, assurance, infractions et responsabilités.',
                    'Secours et sécurité : protéger, alerter, secourir et comportements en cas d’incident.',
                    'Véhicule : commandes, entretien, équipements de sécurité et vérifications.',
                    'Environnement : écoconduite, consommation, nuisances et conduite anticipative.'
                ].forEach(bullet);
                paragraph('Le suivi des acquis théoriques repose sur les séries et corrections accessibles selon la formule, puis sur les échanges avec l’enseignant. L’inscription à l’ETG et son paiement suivent les choix cochés dans le contrat. Le résultat dépend de l’organisme d’examen, non de l’école.');
            }
            if (training.includes_practical === true) {
                annexArticle(2, 'Programme pratique - compétences du permis B');
                COMPETENCY_GROUPS.forEach((group, index) => {
                    subheading(`Compétence ${index + 1} - ${group.title}`);
                    group.objectives.forEach((objective, objectiveIndex) => bullet(`${String(objectiveIndex + 1).padStart(2, '0')}. ${objective.title}`));
                });
                paragraph('La progression est individualisée : l’ordre, le lieu et le temps consacré à chaque objectif dépendent de l’évaluation initiale puis des acquis constatés. Les compétences sont suivies dans le livret d’apprentissage. Les manœuvres ne sont réalisées que lorsque leur environnement est approprié.');
                paragraph('Une leçon de 60 minutes comprend 45 minutes de conduite effective et 15 minutes en ligne consacrées à l’enseignement théorique et au bilan pédagogique. Les minima réglementaires de formation, notamment sur voies ouvertes à la circulation, s’apprécient sur le temps réellement effectué. Un forfait commercial ne dispense pas d’atteindre ces minima ni le niveau requis avant la présentation à l’examen.');
            }
        }

        doc.addPage();
        heading('Annexe 4 - Modalités et calendrier de formation');
        annexArticle(3, 'Accès, réservation et suivi');
        paragraph('Les supports numériques éventuellement compris dans la formule sont personnels. Leur activation, leur durée et leur périmètre sont ceux annoncés sur le récapitulatif de commande et le tableau des prestations. L’accès peut nécessiter un équipement et une connexion internet à la charge de l’élève. Une interruption technique signalée à l’école donne lieu à une solution raisonnable de continuité; elle ne doit pas supprimer une prestation payée.');
        paragraph('Les leçons sont prises au planning après confirmation d’un créneau. Un souhait de date, une demande ou une inscription sur liste d’attente ne constitue pas une réservation ferme. Toute modification est portée à la connaissance de l’élève. L’école ne remplace pas une leçon pratique par un contenu en ligne sans son accord.');
        annexArticle(4, 'Constitution du dossier et mandats');
        paragraph('L’élève fournit les pièces exactes nécessaires à l’enregistrement et signale les modifications de situation. Un mandat administratif, s’il est coché, limite l’intervention de l’école aux démarches explicitement confiées. Il n’emporte ni cession du dossier ni pouvoir de choisir à la place de l’élève une prestation payante. Les originaux ou accès personnels sont restitués selon les règles applicables.');
        annexArticle(5, 'Examens et accompagnement');
        paragraph('L’école informe l’élève des conditions réglementaires de présentation. Une date n’est ferme qu’après confirmation par le système de réservation compétent et communication à l’élève. La présentation à l’examen pratique est gratuite; un accompagnement par un enseignant et un véhicule-école ne sont compris dans le forfait que si une ligne tarifaire ou une mention de la formule l’indique expressément. Les frais d’accompagnement facturables restent dans la limite légale. Un échec ou une absence ne crée pas automatiquement un droit à une nouvelle place d’examen incluse.');
        annexArticle(6, 'Prestations complémentaires et changement de formule');
        paragraph('Le contrat individuel et son tableau de prix prévalent pour identifier ce qui est inclus. Toute leçon, accès, rendez-vous ou accompagnement non compris fait l’objet d’un prix communiqué avant achat. Un changement de formule ou un ajout de cours est formalisé par accord écrit précisant les prestations, le prix, les sommes déjà versées et l’effet sur le calendrier. Les prestations déjà exécutées ne sont pas réputées non consommées du seul fait du changement.');
        annexArticle(7, 'Écarts entre estimation et forfait');
        paragraph('L’évaluation préalable estime un besoin de formation; elle ne transforme pas automatiquement ce besoin en commande. Si la formule contient moins de leçons que le volume estimé, cet écart est expliqué à l’élève avant signature. Un achat de cours supplémentaires relève de son choix, sous réserve des minima légaux et de l’appréciation pédagogique pour la présentation à l’examen.');

        function internalRules() {
        doc.addPage();
        heading('Annexe 3 - Règlement intérieur de l’école');
        paragraph('Version du 2 octobre 2026. Ce règlement s’applique aux élèves de l’Auto-École Breteuil dans les locaux, les véhicules, pendant les formations et dans les espaces numériques. Il est remis avant la conclusion du contrat. Le contrat individualisé et la loi prévalent pour les prestations, prix, annulations, résiliation et remboursements; une modification ultérieure du règlement ne change pas rétroactivement un contrat signé.');
        annexArticle(1, 'Accueil, respect et locaux');
        paragraph('Chaque élève respecte le personnel, les autres élèves et les usagers de la route. Les menaces, violences, insultes, propos discriminatoires et dégradations sont interdits. Les locaux, sanitaires, véhicules et équipements sont utilisés avec soin et laissés propres. Il est interdit de fumer ou vapoter dans les locaux et les véhicules. Nourriture et animaux ne sont pas admis dans les salles de cours et véhicules, sauf accord de l’école ou obligation légale. Le bureau du personnel et son matériel ne sont accessibles qu’avec autorisation. Les téléphones sont mis en silencieux pendant les enseignements.');
        paragraph('L’élève suit les consignes de sécurité et d’évacuation affichées dans l’établissement. Il signale sans délai tout accident, malaise ou dégradation à l’équipe. En cas d’incendie, il suit les indications du personnel, quitte les locaux par les issues indiquées et n’entrave pas l’intervention des secours.');
        annexArticle(2, 'Dossier et évaluation préalable');
        paragraph('L’élève transmet des renseignements exacts et les pièces nécessaires à son parcours, puis signale tout changement utile. L’évaluation de départ précède le contrat de formation pratique et estime un volume prévisionnel; elle ne garantit ni une durée définitive ni une date de réussite. Une évaluation déjà réalisée chez Breteuil et conservée au dossier n’est pas automatiquement répétée lors d’un achat complémentaire ou d’un changement de formule. Le livret d’apprentissage et les bilans permettent de suivre la progression.');
        annexArticle(3, 'Compte personnel et ressources numériques');
        paragraph('L’élève garde ses identifiants confidentiels, signale un accès suspect et utilise les contenus dans un cadre personnel. L’accès au code, aux contrôles théoriques ou à l’e-learning dépend exclusivement de la formule souscrite. Un pack Express peut donner accès aux contrôles théoriques et à l’e-learning sans comprendre une formation au code; il exige le code déjà obtenu. Les supports protégés ne sont ni enregistrés ni diffusés sans autorisation. L’élève peut gérer les autorisations de consultation accordées à un parent depuis son espace; aucun partage supplémentaire n’est présumé.');
        paragraph('L’élève consulte son planning, son livret et ses bilans dans son espace. Il vérifie les notifications de l’école et signale toute erreur concernant son dossier ou ses réservations. Une difficulté d’accès numérique peut être signalée à l’accueil pour obtenir une solution adaptée.');
        annexArticle(4, 'Réservation et déroulement des leçons');
        paragraph('Les cours sont réservés dans le planning selon les disponibilités de l’élève, des enseignants et des véhicules. Une demande ou un créneau en attente n’est confirmé que lorsque l’école l’a validé. Le lieu, la date et l’heure confirmés sont communiqués à l’élève. Pour les nouvelles formules exprimées en cours, chaque séance comprend 45 minutes de conduite effective et 15 minutes en ligne consacrées à l’enseignement théorique et au bilan. Les anciens contrats exprimés en heures conservent leur unité et leur solde.');
        paragraph('L’élève se présente à l’heure, avec les justificatifs requis et des chaussures permettant l’usage sûr des pédales. Il informe l’école dès qu’il connaît un empêchement. Les conséquences d’une absence, d’un retard ou d’une annulation sont celles du contrat : sauf force majeure ou motif légitime dûment justifié, une leçon non décommandée au moins 48 heures à l’avance peut être due. Une séance annulée par l’école n’est pas débitée et fait l’objet d’un report ou d’un remboursement selon le contrat.');
        paragraph('En cas de retard, l’élève prévient l’école dès que possible. La durée de conduite restante et la possibilité de réaliser la séance dépendent des conditions de sécurité et du planning; toute conséquence financière est appréciée selon le contrat. L’élève vérifie le lieu de rendez-vous indiqué pour chaque leçon et attend l’enseignant avant d’accéder au véhicule.');
        annexArticle(5, 'Sécurité de la conduite');
        paragraph('L’élève suit les instructions de l’enseignant, porte sa ceinture, règle son installation et n’utilise pas son téléphone pendant la conduite. Il ne conduit pas sous l’effet de l’alcool, de stupéfiants ou d’un produit incompatible avec une conduite sûre. Il signale à l’enseignant toute difficulté pouvant compromettre la sécurité, sans être obligé de divulguer un diagnostic à d’autres élèves. L’enseignant choisit les exercices et peut interrompre une séance en cas de danger immédiat; il en explique la raison et en consigne la suite. Le traitement financier dépend des faits et du contrat, sans pénalité automatique.');
        paragraph('L’élève ne pénètre pas seul dans un véhicule-école, ne le déplace pas sans enseignant et ne transporte aucun tiers non autorisé. Une personne accompagnante n’est admise que dans les conditions convenues avec l’école et compatibles avec la formation. L’élève préserve le véhicule, signale immédiatement tout incident et respecte les consignes d’installation et de sécurité, y compris lors des manœuvres et des changements de place.');
        annexArticle(6, 'Code, examens et parcours particuliers');
        paragraph('L’élève suit les consignes propres aux cours de code qu’il a achetés. Il se présente aux épreuves avec une pièce d’identité valide et les documents requis. Une date d’examen n’est ferme qu’après confirmation et communication à l’élève. La présentation à l’examen pratique ne donne lieu à aucun frais de présentation. L’accompagnement avec enseignant et véhicule-école n’est inclus que si la formule souscrite le prévoit; un prix distinct est communiqué avant tout achat complémentaire. La conduite accompagnée ou supervisée suppose les rendez-vous, accompagnateurs et assurances requis pour ce parcours.');
        paragraph('Pendant une séance de code, l’élève respecte le calme nécessaire au travail de tous, le matériel mis à disposition et les consignes de l’enseignant. Il ne se substitue pas à un autre candidat lors d’un contrôle ou d’un examen. L’accès à une plateforme de préparation et la remise des supports pédagogiques sont limités à ce qui figure dans sa formule.');
        paragraph('L’enseignant suit les compétences et propose, si nécessaire, des leçons complémentaires motivées; elles ne sont ajoutées qu’avec l’accord de l’élève sur leur prix. Après un échec, un nouveau parcours et une nouvelle présentation sont discutés individuellement. Aucun résultat ni délai de nouvelle place ne peut être garanti.');
        annexArticle(7, 'Effets personnels, images et confidentialité');
        paragraph('L’élève garde ses effets personnels avec lui et signale immédiatement toute perte. Il ne photographie, filme ni enregistre le personnel ou les autres élèves sans leur accord. Il ne diffuse pas les images, documents ou données auxquels il a accès dans le cadre de sa formation. Ces règles n’empêchent pas l’élève de conserver les documents contractuels et pédagogiques qui lui sont destinés.');
        annexArticle(8, 'Difficultés, réclamations et fin de formation');
        paragraph('L’élève peut signaler une difficulté pédagogique, une erreur de planning ou un problème de dossier à l’école. En cas d’incident de comportement, l’école recherche d’abord une explication et une mesure proportionnée. Une suspension immédiate est possible pour protéger les personnes; une résiliation définitive suit les conditions et délais du contrat, avec notification motivée et décompte des prestations. L’élève peut demander gratuitement la restitution de son dossier personnel. Les droits de rétractation, de résiliation, de remboursement et de médiation figurent au contrat et ne sont pas réduits par ce règlement.');
        }

        doc.addPage();
        heading('Annexe 5 - Mentions légales et données');
        annexArticle(1, 'Éditeur et établissement');
        infoGrid([
            ['Éditeur', `${text(school.legal_name)} - ${text(school.legal_form)}`],
            ['Capital / RCS', `${text(school.share_capital)} - ${text(school.rcs)}`],
            ['SIREN / SIRET', `${text(school.siren)} / ${text(school.siret)}`],
            ['TVA', school.vat_number || 'À compléter'],
            ['Siège / établissement', school.address],
            ['Contact', `${text(school.phone)} - ${text(school.email)}`],
            ['Publication', `${text(school.operator_name)} - ${text(school.operator_capacity)}`],
            ['Agrément', `${text(school.approval_number)} - ${text(school.approval_authority)}`]
        ]);
        annexArticle(2, 'Site et hébergement');
        paragraph('Le site autoecolebreteuil.com est édité par l’établissement indiqué ci-dessus. L’hébergement public déclaré dans les mentions légales du site est assuré par Netlify, Inc., 101 2nd Street, San Francisco, CA 94105, États-Unis. Les services de gestion des comptes et des dossiers peuvent faire intervenir les sous-traitants décrits dans la politique de confidentialité en vigueur.');
        annexArticle(3, 'Propriété intellectuelle et cookies');
        paragraph('Les contenus du site et de la formation restent soumis aux droits de leurs titulaires. Les cookies strictement nécessaires au fonctionnement du service sont distingués des cookies soumis au consentement. La signature du contrat ne vaut pas acceptation des cookies facultatifs. Les préférences sont gérées depuis le site.');
        annexArticle(4, 'Hiérarchie des documents');
        paragraph('Font partie du dossier remis à l’élève : le présent contrat individualisé et son tableau des prix, la fiche d’évaluation préalable, le programme et calendrier prévisionnel, le règlement de fonctionnement et le formulaire de rétractation lorsque celui-ci est pertinent. Les informations publiques du site ou d’une publicité ne remplacent pas les prestations cochées et tarifées dans ce contrat. Toute condition générale complémentaire ne s’applique que si elle a été remise avant la signature et acceptée sans contredire une règle impérative.');
        annexArticle(5, 'Rétractation, résiliation et remboursement');
        if (selfFunded) paragraph('Le délai et les modalités propres à la formation autofinancée figurent aux articles 3 et 12. En cas d’arrêt anticipé, l’auto-école établit le décompte des prestations réalisées et des sommes à rembourser ou à régler.');
        else if (funded) paragraph('Les modalités du dispositif et de l’accord du financeur complètent les conditions de résiliation et de rétractation applicables au contrat de conduite.');
        else if (framework.rules.withdrawal_days) paragraph('Le droit de rétractation et les éventuelles exceptions sont régis par le Code de la consommation. L’élève peut notifier sa décision sans motif au moyen du formulaire annexé ou de toute déclaration non équivoque.');
        paragraph('Hors rétractation, les conditions de résiliation et l’apurement des comptes figurent à l’article 10. Une difficulté financière personnelle ne supprime pas, à elle seule, les sommes dues pour des prestations déjà réalisées; elle ne permet pas non plus de retenir le prix de prestations payées d’avance et non réalisées. Le décompte de clôture identifie les prestations réalisées, les sommes versées et le solde.');
        annexArticle(6, 'Force majeure et empêchement');
        paragraph('Un événement de force majeure au sens du code civil suspend les obligations empêchées pendant sa durée. Les parties recherchent d’abord un report réalisable; si l’exécution devient définitivement impossible, le contrat prend fin selon les règles légales avec restitution des sommes afférentes aux prestations non réalisées. Les absences ordinaires ne sont pas automatiquement assimilées à la force majeure.');
        annexArticle(7, 'Preuve et signature électronique');
        paragraph('Le contrat peut être signé sur support papier ou par un procédé électronique permettant d’identifier le signataire, de recueillir son consentement et de conserver l’intégrité du document. Un simple paiement ou une case cochée dans un parcours distinct ne vaut pas, à lui seul, signature du présent contrat. Chaque partie reçoit un exemplaire durable et peut demander l’historique des avenants.');
        annexArticle(8, 'Vie privée et droits');
        paragraph('Les finalités, catégories de destinataires et coordonnées du responsable de traitement sont précisées à l’article 13. Les informations relatives à la santé, au handicap ou aux besoins d’aménagement ne sont recueillies que dans la mesure nécessaire, avec des garanties renforcées et un accès limité aux personnes habilitées. Elles ne figurent pas dans la copie contractuelle ou pédagogique accessible sans nécessité. Un accès parent à la progression d’un élève majeur repose sur ses autorisations spécifiques et révocables.');
        paragraph('La politique de confidentialité du site décrit les traitements numériques plus largement. Les cookies non essentiels et la prospection obéissent à des choix distincts de la signature du contrat. Une réclamation sur les données peut être adressée au contact indiqué à l’article 13, puis à la CNIL.');

        doc.addPage();
        heading('Annexe 6 - Information relative aux formations post-permis');
        annexArticle(1, 'Public de la formation complémentaire');
        paragraph('Le dispositif s’adresse aux conducteurs titulaires d’un premier permis relevant du régime probatoire, dans les conditions fixées par la réglementation. La formation est suivie entre le sixième et le douzième mois après l’obtention du permis. Elle dure une journée de sept heures et doit être dispensée par un établissement habilité à cet effet.');
        annexArticle(2, 'Objectifs et déroulement');
        paragraph('Ce stage collectif repose sur le retour d’expérience des premiers mois de conduite autonome : situations à risque, perception du danger, influence du groupe, vitesse, partage de la route et mobilité responsable. Il ne remplace ni la formation initiale ni un stage de récupération de points.');
        annexArticle(3, 'Effets possibles sur la période probatoire');
        paragraph('Sous réserve du respect des conditions légales, notamment l’absence d’infraction entraînant un retrait de points pendant la période considérée, la formation complémentaire peut réduire la durée de la période probatoire. L’effet exact dépend du parcours initial et de la situation du conducteur; il est vérifié auprès des sources officielles au moment de l’inscription. Aucune réduction automatique de durée ou de points n’est garantie par le présent contrat.');

        }

        const range = doc.bufferedPageRange();
        for (let pageIndex = range.start; pageIndex < range.start + range.count; pageIndex += 1) {
            doc.switchToPage(pageIndex);
            if (pageIndex > 0) {
                doc.fillColor(COLORS.pink).rect(0, 0, doc.page.width, 7).fill();
                doc.fillColor(COLORS.muted).font('Helvetica-Bold').fontSize(7.5)
                    .text('AUTO-ÉCOLE BRETEUIL · DOSSIER CONTRACTUEL', 46, 28, { width: width, characterSpacing: 0.35 });
            }
            const previousBottomMargin = doc.page.margins.bottom;
            doc.page.margins.bottom = 0;
            doc.fillColor(COLORS.muted).font('Helvetica').fontSize(7.2)
                .text(`${reference} · Page ${pageIndex + 1}/${range.count}`, 46, doc.page.height - 35, { width, align: 'right', lineBreak: false });
            doc.page.margins.bottom = previousBottomMargin;
            if (draft) {
                doc.save().opacity(0.10).fillColor(COLORS.pink).font('Helvetica-Bold').fontSize(34)
                    .rotate(-34, { origin: [doc.page.width / 2, doc.page.height / 2] })
                    .text('PROJET À COMPLÉTER · NON SIGNABLE', 55, doc.page.height / 2, { width: doc.page.width - 110, align: 'center', lineBreak: false })
                    .restore();
            }
        }

        doc.end();
    });
}

function buildFundingConventionPdf(data, { draft = false } = {}) {
    const framework = frameworkState(data);
    const missing = validateContractData(data);
    if (!framework.training_program || (!draft && missing.length)) {
        const error = new Error(framework.training_program ? 'CONTRACT_INCOMPLETE' : 'FUNDING_CONVENTION_NOT_AVAILABLE');
        error.details = missing;
        throw error;
    }
    return buildContractPdf(data, { conventionOnly: true, draft });
}

module.exports = {
    buildContractPdf,
    buildFundingConventionPdf,
    contractFileName,
    dateFr,
    money,
    requiredSchoolFields,
    validateContractData
};
