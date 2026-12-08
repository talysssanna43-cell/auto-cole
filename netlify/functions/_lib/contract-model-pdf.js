const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const PDFKit = require('pdfkit');
const { PDFDocument, PDFArray, PDFDict, PDFName, PDFNumber, PDFString, StandardFonts, rgb } = require('pdf-lib');
const { DIGITAL_SOURCE, validDigitalContractEvaluation, digitalEvaluationContent } = require('./digital-evaluation-pdf-data');

const TEMPLATE_PATH = path.join(__dirname, '../../templates/contract-breteuil-20261014.pdf');
const TEMPLATE_SHA256 = '7a5ee24261b3936b5fc8c7668352c34aba12a3e297520e011311fde19c386ae4';
const CLAUSES = require('../../templates/contract-breteuil-20261014-text.json').pages;
const MODEL_VERSION = 'B-2024';
const SCHOOL_STAMP = Object.freeze({
    id: 'breteuil-owner-stamp-20261021-v1',
    sha256: '2dad3f9f03810b6ceca22931ffa812c30cf303cea1380f71169c91c6f4c7ab74',
    path: path.join(__dirname, '../../templates/breteuil-school-stamp-20261021-v1.png')
});
const DELEGATED_SCHOOL_STAMP = Object.freeze({
    id: 'breteuil-owner-stamp-20261114-v2',
    sha256: 'cc332aa3be9b6fe6c36c44b9fd4e96bd0bb017038203a50d65bf1777339dd7ee',
    path: path.join(__dirname, '../../templates/breteuil-school-stamp-20261114-v2.png')
});
const SCHOOL_STAMP_TARGET = PDFName.of('BreteuilSchoolStampTarget');
const SCHOOL_STAMP_APPLIED = PDFName.of('BreteuilSchoolStampApplied');
const SIGNATURE_SLOTS = PDFName.of('BreteuilContractSignatureSlots');
const PINK = '#e61c79', INK = '#202335', MUTED = '#5b6474';
const WITHDRAWAL_URL = 'https://autoecolebreteuil.com/retractation.html';
const clean = value => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[\u00ad\u2011\u2013\u2014●]/g, '-').replace(/☐/g, '[ ]').replace(/☒/g, '[X]').replace(/\s+/g, ' ').trim();
const money = cents => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(Number(cents) / 100);
const sha256 = buffer => crypto.createHash('sha256').update(buffer).digest('hex');
function dateFr(value) {
    const raw = clean(value).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return 'Non renseignée';
    const instant = new Date(raw + 'T12:00:00Z');
    if (Number.isNaN(instant.getTime()) || instant.toISOString().slice(0, 10) !== raw) return 'Non renseignée';
    return instant.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric' });
}
function timestampParis(value) {
    const instant = new Date(value);
    if (Number.isNaN(instant.getTime())) throw Error('INVALID_SIGNATURE_DATE');
    const parts = Object.fromEntries(new Intl.DateTimeFormat('fr-FR', {
        timeZone: 'Europe/Paris', day: 'numeric', month: 'long', year: 'numeric',
        hour: 'numeric', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(instant).map(({ type, value: part }) => [type, part]));
    const time = `${Number(parts.hour)} h${parts.minute === '00' ? '' : ` ${parts.minute}`}`;
    return `${parts.day} ${parts.month} ${parts.year} à ${time}, heure de Paris`;
}
function hours(minutes) { return Number((Number(minutes) / 60).toFixed(2)).toLocaleString('fr-FR'); }
function lessonFacts(training = {}) {
    const count = training.includes_practical ? Number(training.practical_lessons) : 0;
    const roadMinutes = training.includes_practical ? Number(training.lesson_unit_minutes) : 0;
    if (!Number.isInteger(count) || count < 0 || (training.includes_practical && (!Number.isFinite(roadMinutes) || roadMinutes <= 0))) throw Error('INVALID_CONTRACT_LESSONS');
    return { count, roadMinutes, onlineMinutes: training.includes_practical ? Number(training.online_minutes_per_lesson ?? 15) : 0,
        totalRoadMinutes: count * roadMinutes };
}
function paymentFacts(data) {
    const base = Number(data.pricing?.total_cents);
    const paid = Number(data.payment?.paid_cents || 0);
    if (!Number.isSafeInteger(base) || base <= 0 || !Number.isSafeInteger(paid) || paid < 0) throw Error('INVALID_CONTRACT_PRICE');
    const installment = data.payment?.plan === 'installments' && !require('./professional-training-contract').isSelfFundedProfessional(data);
    if (installment && (data.payment?.installment_fee_cents === undefined || data.payment?.total_due_cents === undefined)) throw Error('CONTRACT_PAYMENT_SCHEDULE_REQUIRED');
    const fees = Number(data.payment?.installment_fee_cents || 0);
    const total = Number(data.payment?.total_due_cents ?? base + fees);
    if (![fees, total].every(Number.isSafeInteger) || fees < 0 || total < base || paid > total) throw Error('INVALID_CONTRACT_PAYMENT');
    return { base, paid, fees, total, remaining: Math.max(0, total - paid), installment };
}
function requireEvaluation(data) {
    const evaluation = data.evaluation || {};
    if (evaluation.source === 'student_questionnaire') throw Error('VALIDATED_EVALUATION_REQUIRED');
    if (evaluation.source === DIGITAL_SOURCE) {
        if (!validDigitalContractEvaluation(evaluation)) throw Error('EVALUATION_REQUIRED');
        return;
    }
    if (!Array.isArray(evaluation.answers) || !evaluation.answers.length || dateFr(evaluation.date) === 'Non renseignée'
        || !clean(evaluation.method) || !clean(evaluation.evaluator_name) || !(Number(evaluation.estimated_hours) > 0)
        || evaluation.sheet_attached !== true) throw Error('EVALUATION_REQUIRED');
}

// Every immutable clause copied here is extracted from the owner's source PDF.
// Replaced pages contain all their clauses plus the verified personal fields.
function renderPage(reference, title, draw, options = {}) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        const doc = new PDFKit({ size: 'A4', margins: { top: 108, bottom: 58, left: 46, right: 46 }, autoFirstPage: false, bufferPages: true,
            info: { Title: title + ' - ' + reference, Author: 'Auto-École Breteuil', Subject: 'Contrat individuel ' + MODEL_VERSION } });
        doc.on('data', chunk => chunks.push(chunk)); doc.on('error', reject); doc.on('end', () => resolve(Buffer.concat(chunks)));
        const width = 503.28, bottom = 783.89;
        function header() {
            doc.save().fillColor(PINK).rect(0, 0, doc.page.width, 60).fill();
            doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(13).text('AUTO-ÉCOLE BRETEUIL', 46, 20, { width, lineBreak: false });
            doc.font('Helvetica').fontSize(8).text('Contrat individuel - ' + clean(reference) + ' - modèle ' + MODEL_VERSION, 46, 40, { width, lineBreak: false });
            doc.restore(); doc.font('Helvetica-Bold').fontSize(17).fillColor(INK).text(title, 46, 76, { width, lineGap: 2 });
            doc.y = Math.max(115, doc.y + 12); doc.x = 46;
        }
        doc.on('pageAdded', header); doc.addPage();
        function ensure(height) { if (doc.y + height > bottom) doc.addPage(); }
        function p(value, options = {}) {
            const valueText = clean(value); if (!valueText) return;
            const size = options.size || 9.5;
            doc.font(options.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
            ensure(Math.min(100, doc.heightOfString(valueText, { width, lineGap: 3 }) + 9));
            doc.fillColor(options.color || MUTED).text(valueText, 46, doc.y, { width, lineGap: 3, paragraphGap: 4, align: options.align || 'left',
                ...(options.link ? { link: options.link, underline: true } : {}) });
            doc.moveDown(.2);
        }
        function h(value) { ensure(55); p(value, { bold: true, size: 12, color: PINK }); }
        function field(label, value) { p(label + ' : ' + (clean(value) || 'Non renseigné'), { color: INK }); }
        function schoolStamp(bytes) {
            ensure(105);
            const top = doc.y + 5;
            doc.image(bytes, 46, top, { fit: [188, 94], align: 'center', valign: 'center' });
            doc.x = 46;
            doc.y = top + 99;
        }
        function choice(label, checked) { p((checked ? '[X] ' : '[ ] ') + label, { color: checked ? INK : MUTED }); }
        function table(rows, headings = ['Prestation', 'Qté', 'Unitaire TTC', 'Total TTC'], columns = [285, 50, 84, 84]) {
            function row(values, headerRow = false) {
                doc.font(headerRow ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5);
                const height = Math.max(27, ...values.map((v, i) => doc.heightOfString(clean(v), { width: columns[i] - 14, lineGap: 2 }) + 16));
                ensure(height + 5); const y = doc.y; let x = 46;
                values.forEach((v, i) => { doc.rect(x, y, columns[i], height).fillAndStroke(headerRow ? '#fff0f6' : '#ffffff', '#dfe3e8'); doc.fillColor(INK).text(clean(v), x + 7, y + 8, { width: columns[i] - 14, lineGap: 2 }); x += columns[i]; });
                doc.x = 46; doc.y = y + height;
            }
            row(headings, true); rows.forEach(values => row(values)); doc.y += 12;
        }
        function clauses(value) {
            clean(value).replace(/([45](?:\.\d){1,2})\s*(?=[A-Za-zÀ-ÿ])/g, '$1 ')
                .split(/(?=\b(?:4\.1\.[1-5]|4\.2\.[1-6]|5\.[1-4])\s)/).forEach(part => p(part));
        }
        function reserveSchoolStamp() {
            const height = 156, stampWidth = 240;
            ensure(height + 12);
            const x = 46, top = doc.y, bottomY = doc.page.height - top - height;
            doc.save().lineWidth(.6).strokeColor('#dfe3e8').rect(x, top, stampWidth, height).stroke().restore();
            options.onSchoolStampTarget?.({ pageIndex: doc.bufferedPageRange().count - 1,
                rect: [x + 8, bottomY + 18, stampWidth - 16, height - 28, x + 8, bottomY + 6] });
            doc.x = 46; doc.y = top + height + 12;
        }
        function reserveOnlineSignatures(entries) {
            const height = 148, gap = 10, cardWidth = (width - (entries.length - 1) * gap) / entries.length;
            ensure(height + 12);
            const top = doc.y, slots = {};
            for (const [index, { role, label, name }] of entries.entries()) {
                const x = 46 + index * (cardWidth + gap);
                doc.save().lineWidth(.6).strokeColor('#dfe3e8').roundedRect(x, top, cardWidth, height, 6).stroke().restore();
                doc.font('Helvetica-Bold').fontSize(9.5).fillColor(INK).text(label, x + 11, top + 11, { width: cardWidth - 22 });
                doc.font('Helvetica').fontSize(8).fillColor(MUTED).text(clean(name), x + 11, top + 30, { width: cardWidth - 22, height: 22, ellipsis: true });
                slots[role] = [x + 11, doc.page.height - top - 137, cardWidth - 22, 85];
            }
            options.onSignatureSlots?.({ pageIndex: doc.bufferedPageRange().count - 1, slots });
            doc.x = 46; doc.y = top + height + 12;
        }
        try {
            draw({ doc, p, h, field, choice, table, clauses, ensure, reserveSchoolStamp, schoolStamp, reserveOnlineSignatures });
            const range = doc.bufferedPageRange();
            for (let i = 0; i < range.count; i++) {
                doc.switchToPage(i);
                const previousBottom = doc.page.margins.bottom; doc.page.margins.bottom = 0;
                doc.fillColor(MUTED).font('Helvetica').fontSize(7.5).text('Auto-École Breteuil - ' + clean(reference) + ' - ' + (i + 1) + '/' + range.count, 46, 810, { width, lineBreak: false });
                doc.page.margins.bottom = previousBottom;
            }
            doc.end();
        } catch (error) { doc.destroy(); reject(error); }
    });
}

function dynamicPages(data) {
    const { school = {}, student = {}, evaluation = {}, training = {}, pricing = {}, payment = {}, mandates = {}, document = {} } = data;
    const digitalEvaluation = evaluation.source === DIGITAL_SOURCE;
    const reference = clean(document.reference);
    const lessons = lessonFacts(training), amounts = paymentFacts(data);
    const fullName = [student.first_name, student.last_name].map(clean).join(' ');
    const surnameFirst = [student.last_name, student.first_name].map(clean).join(' ');
    const plans = { deposit: 'Arrhes et solde', single: 'Paiement comptant en un seul versement', per_service: 'À l’unité, après chaque prestation', installments: 'Paiement échelonné', one_euro: 'Permis à un euro par jour', other: 'Autre financement' };
    const map = new Map();
    const make = (page, title, draw) => {
        const render = () => {
            render.schoolStampTargets = [];
            render.signatureSlots = null;
            return renderPage(reference, title, draw, {
                onSchoolStampTarget: target => render.schoolStampTargets.push(target),
                onSignatureSlots: slots => { render.signatureSlots = slots; }
            });
        };
        map.set(page, render);
    };
    make(1, 'Contrat de formation - prestations et documents', ({ h, field, p }) => {
        field('Établissement', `${school.legal_name}, ${school.legal_form}, capital ${school.share_capital}, ${school.rcs}`);
        field('Adresse et contact', `${school.address} - ${school.phone} - ${school.email}`);
        field('Représenté par', `${school.operator_name}, ${school.operator_capacity}`);
        field('Élève', fullName); field('Adresse', `${student.address}, ${student.postal_code} ${student.city}`);
        if (student.is_minor) field('Représentant légal', student.legal_representative);
        h('I. DESCRIPTION DES PRESTATIONS'); p('L’Élève a sélectionné les prestations suivantes :'); field('Forfait', training.pack_label);
        const purpose = require('./professional-training-contract').professionalPurpose(data);
        if (purpose?.professional_need) {
            field('Projet professionnel', purpose.project);
            field('Rôle du permis', purpose.permit_role);
        }
        for (const item of pricing.items || []) field('Comprenant', item.label);
        if (training.includes_practical) p(`${lessons.count} leçons de ${lessons.roadMinutes} minutes de conduite en circulation, soit ${hours(lessons.totalRoadMinutes)} heures en circulation. ${lessons.onlineMinutes} minutes de préparation ou révision en ligne par leçon sont distinctes du temps de conduite en circulation.`);
        field('Prix de la formation TTC', money(amounts.base));
        h('II. DOCUMENTATION CONTRACTUELLE');
        p('Le présent contrat ainsi que les documents intitulés « Conditions Générales », « Conditions Particulières » et « Annexes » constituent l’intégralité des engagements existant entre les Parties (ci-après ensemble désigné le « Contrat »). Il remplace et annule tout engagement oral ou écrit antérieur relatif à l’objet du Contrat.');
        p('Le Contrat est formé des documents contractuels suivants présentés par ordre hiérarchique de valeur juridique décroissante : le présent document ; les Conditions Particulières applicables à la (aux) prestations sélectionnées par l’élève (Formation théorique seule, formation au permis B, formation à un permis deux roues) ; les Conditions Générales ; les Annexes des Conditions Générales de Vente et aux conditions particulières.');
        p('En cas de contradiction entre une et/ou plusieurs dispositions figurant dans l’un quelconque de ces documents, le document de rang supérieur prévaudra, sans préjudice des dispositions réglementaires applicables. Il est formellement convenu entre les Parties que toute tolérance ou renonciation d’une des Parties, dans l’application de tout ou partie des engagements prévus au Contrat, quelles que puissent en être la fréquence et la durée, ne saurait valoir modification du Contrat, ni être susceptible de créer un droit quelconque.');
        const framework = require('./contract-framework').frameworkState(data);
        if (framework.kind === 'personal_driving' && framework.framework?.conclusion_mode === 'distance') {
            h('III. EXERCER LE DROIT DE RÉTRACTATION EN LIGNE');
            p('La déclaration et son accusé de réception sont accessibles depuis la page suivante. Le formulaire demande les informations nécessaires pour identifier le contrat.');
            p(WITHDRAWAL_URL, { link: WITHDRAWAL_URL, color: PINK });
        }
    });
    make(5, 'Conditions particulières permis B - les parties', ({ h, field, p }) => {
        h('ENTRE : l’École de Conduite');
        field('Raison sociale / forme juridique', `${school.legal_name} / ${school.legal_form}`); field('Capital social', school.share_capital);
        field('SIREN / SIRET', `${school.siren} / ${school.siret}`); field('RCS', school.rcs); field('Adresse de l’établissement et du siège', school.address);
        field('Téléphone / courriel', `${school.phone} / ${school.email}`); field('TVA', school.vat_number || 'Non applicable');
        if (school.activity_declaration_number) field('Déclaration d’activité de formation', school.activity_declaration_number);
        field('Exploitant / responsable', `${school.operator_name} - ${school.operator_capacity}`); field('Agrément', school.approval_number);
        field('Autorité / date de décision', `${school.approval_authority} - ${dateFr(school.approval_date)}`);
        h('ET : l’Élève'); field('Nom et prénom', surnameFirst); field('Naissance', `${dateFr(student.birth_date)} à ${student.birth_place}`);
        field('Adresse', `${student.address}, ${student.postal_code} ${student.city}`); field('Téléphone / courriel', `${student.phone} / ${student.email}`);
        field('NEPH', student.neph || 'Non encore attribué');
        if (student.is_minor) {
            field('Représentant légal', student.legal_representative); field('Adresse du représentant légal', student.parent_address);
            field('Téléphone du représentant légal', student.parent_phone); field('Courriel du représentant légal', student.parent_email);
        } else p('Élève majeur : représentant légal non applicable.');
        p('Ci-après désigné(e) l’« Élève », d’autre part.');
        if (clean(school.financial_guarantee).toLowerCase() === 'oui') {
            h('Garantie financière');
            field('Garantie financière', 'Oui');
            field('Organisme garant', school.guarantor_name);
            field('Adresse du garant', school.guarantor_address);
            field('N° de police de garantie', school.guarantee_contract_number);
            field('Durée de validité', `Du ${dateFr(school.guarantee_valid_from)} au ${dateFr(school.guarantee_valid_until)}`);
            field('Montant garanti', school.guarantee_amount);
            if (school.guarantee_renewal_date) field('Date de renouvellement', dateFr(school.guarantee_renewal_date));
        }
    });
    make(6, 'Évaluation préalable et objet du contrat', ({ h, p, field, choice }) => {
        h('ÉVALUATION PRÉALABLE DE L’ÉLÈVE');
        p('L’évaluation du niveau de l’Élève avant l’entrée en formation est obligatoire. En application de l’article L.213-2 du Code de la route, le présent Contrat est conclu après une évaluation préalable du candidat, afin de déterminer le nombre prévisionnel d’heures de formation pratique à la conduite nécessaires.');
        field('Date de l’évaluation initiale', dateFr(evaluation.date));
        if (digitalEvaluation) {
            field('Moyen utilisé', evaluation.method);
            field('Organisme', evaluation.evaluator_name);
            const presentation = digitalEvaluationContent(evaluation);
            field(presentation.scoreLabel, presentation.score);
            field('Nombre d’heures prévisionnel après évaluation', `${evaluation.estimated_hours} heures`);
            p(presentation.note);
        } else {
            field('Enseignant et moyen utilisé', `${evaluation.evaluator_name} - ${evaluation.method}`);
            field('Autorisation d’enseigner', `${evaluation.authorization_number} - ${dateFr(evaluation.authorization_date)}`);
            field('Nombre d’heures prévisionnel après évaluation', `${evaluation.estimated_hours} heures`);
        }
        p('La fiche correspondant aux réponses enregistrées lors de cette évaluation est annexée au présent Contrat.');
        h('1. OBJET DU CONTRAT');
        for (const [label, value] of require('./professional-training-contract').professionalTrainingSections(data)) field(label, value);
        p('Conformément aux articles L. 213-2 et R. 213-3 du code de la route et à l’arrêté du 22 décembre 2009 relatif à l’apprentissage de la conduite des véhicules à moteur de la catégorie B, le présent Contrat a pour objet d’établir les conditions et les modalités de l’enseignement pratique seul ou de l’enseignement théorique et pratique, de la conduite des véhicules à moteur de la catégorie B et de la sécurité routière.');
        choice('Formation B traditionnelle', training.mode === 'standard'); choice('Apprentissage anticipé de la conduite (AAC)', training.mode === 'aac'); choice('Conduite supervisée', training.mode === 'supervised');
        choice('Boîte manuelle', training.transmission === 'manual'); choice('Boîte automatique', training.transmission === 'automatic');
        h('2. DATE DE PRISE D’EFFET ET DURÉE DU CONTRAT');
        if (document.signature_pending === true) {
            p(`Le présent Contrat prend effet à la date de conclusion après accord des parties, précisée au reçu de contre-signature de l’auto-école. Sa durée est de ${training.duration_months} mois à compter de cette date ; il prend fin ${training.duration_months} mois après cette date.`);
        } else {
            p(`Le présent Contrat entre en vigueur entre les Parties au jour de sa signature pour une durée de ${training.duration_months} mois. Date de prise d’effet prévue : ${dateFr(training.start_date)} ; date de fin prévue : ${dateFr(training.end_date)}.`);
        }
        if (require('./classic-contract-switch-document').isClassicContractSwitch({contract_data: data})) {
            const previousReference = clean(data.traceability.previous_contract_reference);
            p(`Le passage en formation classique prend effet après signature des parties et confirmation du règlement du solde, si un solde est dû. À cette date, le présent contrat remplace le contrat professionnel ${previousReference} pour la suite du forfait.`);
            p('Les prestations réalisées, les cours réservés et les règlements vérifiés restent rattachés au dossier. Le délai de rétractation et, le cas échéant, la demande de début anticipé du présent contrat s’appliquent à la poursuite de la formation.');
        }
        p('Les tarifs, les prix détaillés et les termes du Contrat ne sont pas révisables pendant toute la durée du Contrat sauf modification législative ou règlementaire.');
        p('Le Contrat peut faire l’objet de trois (3) prolongations au maximum, par avenant à l’initiative de l’une ou l’autre des Parties. Chaque prolongation est de quatre (4) mois au prix de 100 € TTC. Les conditions applicables sont détaillées dans le Règlement Intérieur annexé au présent Contrat.');
        choice('Formation théorique : ' + (training.theory_description || 'Non souscrite'), training.includes_theory);
        choice(`Formation pratique : ${lessons.count} leçons de ${lessons.roadMinutes} minutes en circulation (${hours(lessons.totalRoadMinutes)} heures en circulation)`, training.includes_practical);
        if (training.includes_practical) p(`Les ${lessons.onlineMinutes} minutes en ligne associées à chaque leçon sont indiquées séparément. Le volume estimé après l’évaluation ne constitue pas un achat obligatoire de cours supplémentaires.`);
    });
    make(7, '3. Tarifs des prestations et prix de la formation', ({ p, table, field }) => {
        p('Le tarif des prestations applicable pendant la durée du Contrat est le suivant :');
        table((pricing.items || []).map(item => [item.label, item.quantity ?? 1, money(item.unit_cents ?? item.total_cents), money(item.total_cents)]));
        field('TOTAL FORMATION TTC', money(amounts.base));
        p('Les prestations supplémentaires nécessitent un accord écrit précisant leur nombre et leur prix. Les prestations incluses au forfait sont celles décrites dans le tableau ci-dessus.');
        // Owner-confirmed update: evaluation costs 80 EUR as on the current site.
        // Other unit prices remain those of the preserved source contract.
        p('Grille des prestations unitaires : évaluation préalable 80 € ; gestion de l’élève 0 € ; rendez-vous pédagogique théorique AAC 55 € ; rendez-vous préalable AAC ou conduite supervisée 80 € ; rendez-vous pédagogiques pratiques AAC 80 € ; accompagnement théorique 80 €. Les cours de code, tests, examens blancs et accès e-learning compris dans le forfait sont décrits dans la grille individuelle ; ils ne sont pas facturés une seconde fois.');
        p('Redevance pour le passage de l’épreuve théorique générale : 30 € TTC (*), distincte du prix de formation, réglée directement auprès du centre d’examen ou par son intermédiaire sans frais supplémentaires.');
        p('Frais de mandat pour inscription sur le site de l’ANTS ; frais de mandat pour demande de fabrication du titre ; livret d’apprentissage ; frais de résiliation ; cours thématiques avec ou sans enseignant ; forfait théorique : lorsqu’une de ces prestations est facturée, elle doit figurer avec son prix dans la grille individuelle ci-dessus.');
    });
    make(8, '3. Tarifs pratiques - durée des leçons et précisions', ({ p, field }) => {
        field('Formule souscrite', training.pack_label); field('Nombre de leçons comprises', lessons.count);
        if (training.includes_practical) {
            field('Conduite en circulation par leçon', `${lessons.roadMinutes} minutes`); field('Temps total de conduite en circulation compris', `${lessons.totalRoadMinutes} minutes, soit ${hours(lessons.totalRoadMinutes)} heures`);
            field('Préparation / révision en ligne distincte', `${lessons.onlineMinutes} minutes par leçon, soit ${hours(lessons.count * lessons.onlineMinutes)} heures en ligne`);
        }
        p('Tarifs des leçons à l’unité : leçon de conduite individuelle en boîte manuelle 50 € (45 minutes en circulation + 15 minutes en ligne ; équivalent indicatif pour 60 minutes en circulation : 66,67 €). Leçon en boîte automatique 60 € (45 minutes en circulation + 15 minutes en ligne ; équivalent indicatif pour 60 minutes en circulation : 80 €). Accompagnement examen : manuelle 65 € / automatique 80 €.');
        p('Leçon de conduite collective / écoute pédagogique ; leçon sur piste ; leçon sur véhicule spécialement adapté ; leçon sur simulateur avec ou sans enseignant ; séance de vérification ; bilan de compétence en fin de formation ou à la demande de l’élève : les prestations achetées et facturées sont détaillées dans la grille individuelle.');
        field('Accompagnement pratique inclus dans la formule', training.exam_accompaniment_included ? 'Oui' : 'Non');
        p(CLAUSES['8'].slice(CLAUSES['8'].indexOf('(*) Telle')));
    });
    make(9, '4. Programme et déroulement - formation théorique', ({ p, choice, clauses }) => {
        const raw = CLAUSES['9']; clauses(raw.slice(0, raw.indexOf("L'enseignement théorique se déroule")));
        choice('Sur place', ['onsite', 'both'].includes(training.theory_delivery)); choice('À distance', ['distance', 'both'].includes(training.theory_delivery));
        choice('Cours individuel', ['individual', 'both'].includes(training.theory_format)); choice('Cours collectif', ['group', 'both'].includes(training.theory_format));
        clauses(raw.slice(raw.indexOf('4.1.3'), raw.indexOf('☒ Il s')));
        choice('L’élève se rend à l’épreuve théorique par ses propres moyens', mandates.theory_exam_transport === 'student');
        choice('L’École de Conduite accompagne l’élève à l’épreuve théorique au tarif de la grille', mandates.theory_exam_transport === 'school');
        p(raw.slice(raw.indexOf('En application des dispositions')));
    });
    make(10, '4. Programme et déroulement - formation pratique', ({ p, choice, clauses }) => {
        const raw = CLAUSES['10']; clauses(raw.slice(0, raw.indexOf('☒  Sur voies')));
        const locations = training.practical_locations || [];
        choice('Sur voies ouvertes à la circulation', locations.includes('open_roads')); choice('Sur piste', locations.includes('track'));
        choice('Sur simulateur sans enseignant', locations.includes('simulator_without_instructor')); choice('Sur simulateur avec enseignant', locations.includes('simulator_with_instructor'));
        choice('Les quatre lieux', locations.length === 4); choice('En cours individuel', ['individual', 'both'].includes(training.practical_format)); choice('En cours collectif', ['group', 'both'].includes(training.practical_format));
        choice('Sur boîte manuelle', training.transmission === 'manual'); choice('Sur boîte automatique', training.transmission === 'automatic');
        clauses(raw.slice(raw.indexOf('La durée de chaque leçon')));
    });
    make(12, '5. Obligations des parties et mandats', ({ p, choice, clauses }) => {
        const raw = CLAUSES['12']; clauses(raw.slice(0, raw.indexOf("L'inscription à l'épreuve théorique générale du code de la route est réalisée")));
        choice('Inscription théorique réalisée par l’élève', mandates.theory_exam === 'student'); choice('Inscription théorique réalisée par l’École de Conduite', mandates.theory_exam === 'school');
        choice('Inscription pratique réalisée par l’élève', mandates.practical_exam === 'student'); choice('Inscription pratique réalisée par l’École de Conduite', mandates.practical_exam === 'school');
        choice('Mandat démarches administratives à l’École de Conduite', mandates.administration === true);
        clauses(raw.slice(raw.indexOf('5.3')));
    });
    make(13, '6. Modalités de paiement', ({ h, p, field, choice }) => {
        field('Moyen de paiement enregistré', payment.method); field('Modalité de règlement', plans[payment.plan]); field('Échéancier / exigibilité enregistré', payment.schedule);
        field('Prix formation TTC', money(amounts.base)); field('Déjà versé et vérifié', money(amounts.paid));
        if (amounts.installment) { field('Frais du paiement échelonné (3 %)', money(amounts.fees)); field('Total exigible avec frais', money(amounts.total)); }
        field('Solde restant', money(amounts.remaining));
        const { PROFESSIONAL_PAYMENT_INSTRUCTIONS, professionalPaymentSchedule, professionalPaymentStageTerms } = require('./professional-training-contract');
        const professionalSchedule = professionalPaymentSchedule(data);
        if (professionalSchedule) {
            h(payment.professional_schedule_confirmed === true ? 'Échéancier de formation autofinancée validé' : 'Échéancier proposé à vérifier avant signature');
            p(`Aucun paiement exigible pendant les ${professionalSchedule.withdrawal_days} jours du délai applicable après la conclusion par les deux parties, sous réserve des prolongations légales.`);
            if (professionalSchedule.version) {
                p(PROFESSIONAL_PAYMENT_INSTRUCTIONS);
                p('Pour cet échéancier, le prix du forfait est réparti à parts égales entre les cours prévus. La part d’un versement qui ne couvre pas un cours entier est reportée au versement suivant.');
            }
            for (const stage of professionalSchedule.stages) {
                const terms = professionalPaymentStageTerms(stage);
                field(stage.label, `${money(stage.amount_cents)}${terms ? `, ${terms}` : ''}`);
            }
        }
        for (const [plan, label] of Object.entries(plans)) choice(label, payment.plan === plan);
        const raw = CLAUSES['13'];
        const fundingStart = raw.indexOf('Permis à 1 euro par jour');
        p(raw.slice(fundingStart, raw.indexOf('Échelonné en trois')).replace(/^Permis à 1 euro par jour\s*:/, 'Pour tout financement permis à un euro par jour :').replace(/☐/g, ''));
        if (amounts.installment) p(`Paiement échelonné selon l’échéancier enregistré ci-dessus. Les frais de 3 % sont ${money(amounts.fees)} et s’ajoutent au prix de la formation. Le total exigible est ${money(amounts.total)}.`);
        if (!clean(payment.schedule)) throw Error('CONTRACT_PAYMENT_SCHEDULE_REQUIRED');
    });
    make(17, 'Signature du contrat individuel', ({ p, field, h, reserveSchoolStamp, reserveOnlineSignatures }) => {
        field('Lieu', document.signing_city); field('Date de préparation', dateFr(document.created_at)); field('Référence', reference);
        if (document.signature_channel === 'online' && !document.automatic_school_stamp) {
            const entries = [{ role: 'student', label: 'Élève', name: fullName }];
            if (student.is_minor) entries.push({ role: 'representative', label: 'Représentant légal', name: student.legal_representative });
            entries.push({ role: 'school', label: 'Auto-école', name: school.operator_name });
            reserveOnlineSignatures(entries);
            p(CLAUSES['17'].slice(CLAUSES['17'].indexOf('[1]')));
            return;
        }
        p('Les signatures électroniques et leur date sont enregistrées dans les reçus annexés après validation dans l’espace élève. Le PDF effectivement consulté est conservé avec ces preuves.');
        h('Élève'); field('Nom', fullName); p('Signature électronique et date : voir le reçu de signature annexé après validation.');
        if (student.is_minor) { h('Représentant légal de l’élève mineur'); field('Nom', student.legal_representative); p('Signature électronique et date : voir l’accord du représentant légal dans le reçu annexé après validation.'); }
        h('Responsable de l’École de Conduite'); field('Responsable et qualité', `${school.operator_name} - ${school.operator_capacity}`);
        p('La signature personnelle datée d’une personne habilitée de l’auto-école est requise. Le cachet apposé seul constate une apposition de cachet et ne vaut pas signature des deux parties.');
        reserveSchoolStamp();
        p(CLAUSES['17'].slice(CLAUSES['17'].indexOf('[1]')));
    });
    make(28, digitalEvaluation ? 'Annexe 2 - Fiche d’évaluation préalable en ligne' : 'Annexe 2 - évaluation initiale', ({ p, field, h, table, ensure }) => {
        if (digitalEvaluation) {
            field('Élève', fullName);
            field('Date de l’évaluation', dateFr(evaluation.date));
            field('Moyen utilisé', evaluation.method);
            field('Organisme', evaluation.evaluator_name);
            field('Volume prévisionnel de formation pratique', `${evaluation.estimated_hours} heures`);
            field('Version du barème', evaluation.rubric_version);
            const presentation = digitalEvaluationContent(evaluation);
            field(presentation.scoreLabel, presentation.score);
            p(presentation.note);
            for (const [index, answer] of evaluation.answers.entries()) {
                ensure(120);
                h(`${index + 1}. ${answer.question}`);
                for (const [label, value] of presentation.rows(answer)) field(label, value);
            }
            return;
        }
        field('Élève', fullName); field('Date de l’évaluation', dateFr(evaluation.date)); field('Moyen utilisé', evaluation.method); field('Évaluateur', evaluation.evaluator_name);
        field('Autorisation d’enseigner', `${evaluation.authorization_number} - ${dateFr(evaluation.authorization_date)}`);
        field('Boîte / parcours', `${training.transmission === 'automatic' ? 'Automatique' : 'Manuelle'} / ${training.mode === 'aac' ? 'AAC' : training.mode === 'supervised' ? 'Conduite supervisée' : 'B traditionnelle'}`);
        field('Volume prévisionnel', `${evaluation.estimated_hours} heures`);
        if (evaluation.score_total !== null && evaluation.score_total !== undefined) field('Score enregistré', `${evaluation.score_total} / ${evaluation.score_max}`);
        h('Réponses effectivement enregistrées');
        table(evaluation.answers.map(answer => [answer.category, answer.question, answer.score == null ? 'Non noté' : answer.score,
            Array.isArray(answer.selection) && answer.selection.length ? answer.selection.map(clean).join(', ') : '-']),
        ['Rubrique', 'Question évaluée', 'Score', 'Choix enregistrés'], [95, 257, 55, 96]);
        if (evaluation.evaluation_notes) { h('Observations enregistrées'); p(evaluation.evaluation_notes); }
        p('Cette annexe reproduit l’évaluation officielle enregistrée. Le questionnaire provisoire rempli lors de l’inscription n’est pas présenté comme une évaluation réalisée par un enseignant. Le volume prévisionnel constitue une estimation et peut évoluer avec la progression ; les leçons supplémentaires nécessitent l’accord écrit de l’élève.');
    });
    return map;
}

async function buildIndividualContractPdf(data) {
    requireEvaluation(data);
    if (require('./professional-training-contract').professionalContractMissing(data).length) throw Error('PROFESSIONAL_CONTRACT_INCOMPLETE');
    if (require('./professional-training-contract').isSelfFundedProfessional(data)) {
        // The professional payment regime must not inherit the model's general
        // monthly debit/three-percent clauses. The complete B dossier and annexes
        // are rendered with its explicit withdrawal and progress-based schedule.
        return require('./contract-pdf').buildContractPdf(data, { draft: false });
    }
    if (!clean(data.document?.reference)) throw Error('CONTRACT_REFERENCE_REQUIRED');
    if (data.student?.is_minor && !clean(data.student?.legal_representative)) throw Error('LEGAL_REPRESENTATIVE_REQUIRED');
    const templateBytes = fs.readFileSync(TEMPLATE_PATH);
    if (sha256(templateBytes) !== TEMPLATE_SHA256) throw Error('CONTRACT_MODEL_CHANGED');
    const source = await PDFDocument.load(templateBytes, { updateMetadata: false });
    if (source.getPageCount() !== 49) throw Error('CONTRACT_MODEL_INVALID');
    const output = await PDFDocument.create();
    const dynamic = dynamicPages(data);
    const pages = [1, ...(data.training?.includes_theory ? [2, 3, 4] : []), ...Array.from({ length: 13 }, (_, i) => i + 5), 23, 24, 25, 26, 27, 28, ...Array.from({ length: 14 }, (_, i) => i + 31)];
    // Copy shared source resources once; copying each page independently would
    // duplicate the large embedded fonts for every preserved source page.
    const staticNumbers = pages.filter(number => !dynamic.has(number));
    const staticPages = await output.copyPages(source, staticNumbers.map(number => number - 1));
    const originals = new Map(staticNumbers.map((number, index) => [number, staticPages[index]]));
    for (const number of pages) {
        if (dynamic.has(number)) {
            const render = dynamic.get(number);
            const section = await PDFDocument.load(await render());
            const copied = await output.copyPages(section, section.getPageIndices());
            for (const [index, page] of copied.entries()) {
                const target = render.schoolStampTargets?.find(value => value.pageIndex === index);
                if (target) page.node.set(SCHOOL_STAMP_TARGET, output.context.obj([1, ...target.rect]));
                if (render.signatureSlots?.pageIndex === index) page.node.set(SIGNATURE_SLOTS, output.context.obj(render.signatureSlots.slots));
                output.addPage(page);
            }
        } else output.addPage(originals.get(number));
    }
    const footerFont = await output.embedFont(StandardFonts.Helvetica);
    const count = output.getPageCount();
    output.getPages().forEach((page, index) => {
        page.drawRectangle({ x: 0, y: 0, width: page.getWidth(), height: 42, color: rgb(1, 1, 1) });
        page.drawText(`Auto-École Breteuil - ${clean(data.document.reference)} - ${index + 1} / ${count}`, { x: 46, y: 23, size: 7.5, font: footerFont, color: rgb(.36, .39, .45) });
    });
    output.setTitle(`Contrat individuel - ${clean(data.document.reference)}`); output.setAuthor('Auto-École Breteuil');
    output.setSubject(`Modèle ${MODEL_VERSION}; source SHA-256 ${TEMPLATE_SHA256}`);
    output.setKeywords([MODEL_VERSION, 'contrat individuel', 'évaluation officielle']);
    return Buffer.from(await output.save());
}

async function appendContractSignaturePdf(originalBuffer, evidence = {}) {
    if (!Buffer.isBuffer(originalBuffer) || originalBuffer.subarray(0, 4).toString() !== '%PDF') throw Error('CONTRACT_PDF_UNAVAILABLE');
    const exactHash = sha256(originalBuffer);
    const isSchool = evidence.signer_role === 'school' || evidence.role === 'school' || evidence.signature_type === 'school';
    const isAutomaticStamp = isSchool && evidence.signature_method === 'automatic_school_stamp';
    const isDelegated = isSchool && evidence.signature_method === 'delegated_school_approval';
    const at = evidence.signed_at || evidence.decided_at || evidence.timestamp;
    const name = clean(evidence.full_name || evidence.school_full_name || evidence.signer_name);
    const approval = clean(evidence.approval_text);
    if (!name || !approval || !at) throw Error('SIGNATURE_EVIDENCE_REQUIRED');
    const parisStamp = timestampParis(at);
    if (isSchool && (evidence.effective_date || evidence.end_date)) {
        if (dateFr(evidence.effective_date) === 'Non renseignée' || dateFr(evidence.end_date) === 'Non renseignée'
            || String(evidence.end_date).slice(0, 10) <= String(evidence.effective_date).slice(0, 10)) throw Error('INVALID_CONTRACT_EFFECTIVE_DATES');
    }
    if (evidence.original_pdf_sha256 && evidence.original_pdf_sha256 !== exactHash) throw Error('CONTRACT_DOCUMENT_CHANGED');
    if (isAutomaticStamp && (evidence.stamp_id !== SCHOOL_STAMP.id || evidence.stamp_sha256 !== SCHOOL_STAMP.sha256
        || !clean(evidence.authorization_reference) || !Number.isFinite(new Date(evidence.authorized_at).getTime())
        || new Date(evidence.authorized_at) > new Date(at))) throw Error('SCHOOL_STAMP_AUTHORIZATION_REQUIRED');
    let delegatedStamp;
    if (isDelegated) {
        if (evidence.stamp_id !== DELEGATED_SCHOOL_STAMP.id || evidence.stamp_sha256 !== DELEGATED_SCHOOL_STAMP.sha256
            || !evidence.authority_approval_id || !Number.isFinite(Date.parse(evidence.authority_approved_at))
            || Date.parse(evidence.authority_approved_at) > Date.parse(at)
            || !/^[a-f0-9]{64}$/.test(evidence.contract_initial_sha256 || '')
            || evidence.original_pdf_sha256 !== exactHash) throw Error('SCHOOL_ADVANCE_APPROVAL_REQUIRED');
        delegatedStamp = fs.readFileSync(DELEGATED_SCHOOL_STAMP.path);
        if (sha256(delegatedStamp) !== DELEGATED_SCHOOL_STAMP.sha256) throw Error('SCHOOL_STAMP_ASSET_CHANGED');
    }
    const earlyStart = isSchool ? null : evidence.consumer_early_start;
    const requestedEarlyStart = earlyStart?.requested === true && earlyStart.full_performance_acknowledged === true;
    const original = await PDFDocument.load(originalBuffer, { updateMetadata: false });
    const onlineSignature = original.getPages().some(page => page.node.has(SIGNATURE_SLOTS));
    const technicalProof = {
        contract_reference: evidence.contract_reference || evidence.reference || null,
        signature_method: evidence.signature_method || null,
        signer_role: isSchool ? 'school' : 'student',
        signer_name: name,
        approval_text: approval,
        signed_at_utc: new Date(at).toISOString(),
        preceding_pdf_sha256: exactHash,
        ...(evidence.contract_initial_sha256 ? { initial_pdf_sha256: evidence.contract_initial_sha256 } : {}),
        ...(evidence.effective_date && evidence.end_date ? { effective_date: evidence.effective_date, end_date: evidence.end_date } : {}),
        ...(evidence.representative_full_name ? {
            representative_name: evidence.representative_full_name,
            representative_approval_text: evidence.representative_approval_text,
            representative_signed_at_utc: new Date(evidence.representative_signed_at || at).toISOString()
        } : {}),
        ...(isAutomaticStamp || isDelegated ? {
            authorization_reference: isDelegated ? evidence.authority_approval_id : evidence.authorization_reference,
            authorized_at_utc: new Date(isDelegated ? evidence.authority_approved_at : evidence.authorized_at).toISOString(),
            stamp_version: evidence.stamp_id,
            stamp_sha256: evidence.stamp_sha256
        } : {}),
        ...(isDelegated && evidence.authority_approval_scope === 'template' ? { authorization_text: evidence.authority_authorization_text } : {}),
        ...(requestedEarlyStart ? { early_start: {
            requested_at_utc: new Date(earlyStart.requested_at).toISOString(),
            wording_version: earlyStart.wording_version,
            ...(earlyStart.request_wording_version ? { request_wording_version: earlyStart.request_wording_version } : {}),
            document_sha256: earlyStart.document_sha256
        } } : {})
    };
    const receiptTitle = isAutomaticStamp ? 'Reçu d’apposition du cachet de l’auto-école' : isSchool ? 'Reçu de contresignature de l’auto-école' : 'Reçu de signature du contrat';
    const receipt = !onlineSignature || requestedEarlyStart ? await renderPage(evidence.contract_reference || evidence.reference || 'signature', receiptTitle, ({ h, field, p, schoolStamp }) => {
        if (isDelegated) {
            field('Nom et prénom', name);
            field('Date de signature', parisStamp);
            schoolStamp(delegatedStamp);
            return;
        }
        field('Rôle du signataire', isAutomaticStamp ? 'Auto-école - cachet automatique autorisé' : isSchool ? 'Représentant habilité de l’auto-école' : 'Élève'); field(isAutomaticStamp ? 'Établissement' : 'Nom et prénom', name);
        field(isAutomaticStamp ? 'Mode d’apposition' : 'Mention approuvée personnellement', approval);
        field('Date de signature', parisStamp);
        if (isAutomaticStamp) {
            field('Autorisation enregistrée le', timestampParis(evidence.authorized_at));
            p('Le cachet fourni par l’auto-école a été apposé automatiquement après validation de la signature de l’élève et, le cas échéant, de son représentant légal. Ce reçu trace cette apposition automatique.');
        }
        if (isSchool && !isAutomaticStamp && evidence.effective_date && evidence.end_date) {
            h('Prise d’effet et durée du contrat');
            field('Date de prise d’effet après accord des parties', dateFr(evidence.effective_date));
            field('Date de fin du contrat', dateFr(evidence.end_date));
        }
        if (!isSchool && evidence.representative_full_name) {
            if (!evidence.representative_approval_text || evidence.representative_confirmed !== true) throw Error('LEGAL_REPRESENTATIVE_REQUIRED');
            h('Accord personnel du représentant légal'); field('Nom et prénom', evidence.representative_full_name); field('Mention approuvée', evidence.representative_approval_text);
            field('Date de signature', timestampParis(evidence.representative_signed_at || at));
            p(evidence.representative_email
                ? 'Le représentant légal a indiqué son identité, confirmé la lecture du contrat et donné son accord depuis le lien personnel reçu par e-mail.'
                : 'Le représentant légal a confirmé personnellement son identité, la lecture du même document et son accord dans l’espace élève.');
        }
        if (requestedEarlyStart) {
            h('Demande expresse de début anticipé');
            field(earlyStart.signer_role === 'legal_representative' ? 'Représentant légal' : 'Élève', earlyStart.signer_name);
            field('Demande enregistrée', earlyStart.request_text);
            field('Reconnaissance enregistrée', earlyStart.acknowledgement_text);
            field('Date de la demande', timestampParis(earlyStart.requested_at));
            p(WITHDRAWAL_URL, { link: WITHDRAWAL_URL, color: PINK });
        }
        if (evidence.account_email) field('Compte authentifié', evidence.account_email);
        if (isAutomaticStamp) p('Ce reçu constate le cachet. La signature personnelle datée d’une personne habilitée reste requise pour constater l’accord des deux parties.');
        if (!isSchool && !onlineSignature) p('La contre-signature de l’auto-école sera enregistrée dans un reçu distinct.');
    }) : null;
    const output = await PDFDocument.create();
    for (const page of await output.copyPages(original, original.getPageIndices())) output.addPage(page);
    if (onlineSignature) {
        if (isAutomaticStamp) throw Error('SCHOOL_STAMP_TARGET_UNAVAILABLE');
        const targets = output.getPages().filter(page => page.node.has(SIGNATURE_SLOTS));
        if (targets.length !== 1) throw Error('CONTRACT_SIGNATURE_TARGET_UNAVAILABLE');
        const page = targets[0], slots = page.node.lookup(SIGNATURE_SLOTS, PDFDict);
        const font = await output.embedFont(StandardFonts.Helvetica);
        const bold = await output.embedFont(StandardFonts.HelveticaBold);
        function drawSignature(role, date, stamp) {
            const key = PDFName.of(role);
            const applied = PDFName.of(`BreteuilSignatureApplied_${role}`);
            const target = slots.lookupMaybe(key, PDFArray);
            if (page.node.has(applied)) throw Error('CONTRACT_SIGNATURE_ALREADY_APPLIED');
            if (!target || target.size() !== 4) throw Error('CONTRACT_SIGNATURE_TARGET_UNAVAILABLE');
            const [x, y, width, height] = target.asArray().map(value => output.context.lookup(value, PDFNumber).asNumber());
            if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width < 100 || height < 70
                || x + width > page.getWidth() || y + height > page.getHeight()) throw Error('CONTRACT_SIGNATURE_TARGET_UNAVAILABLE');
            const [day, time] = timestampParis(date).split(' à ');
            const color = rgb(.13, .15, .21), top = y + height;
            const dateTop = role === 'school' ? top : top - 12;
            if (role !== 'school') page.drawText('Signature électronique', { x, y: top - 9, size: 9, font: bold, color });
            page.drawText(day, { x, y: dateTop - 9, size: 8, font, color });
            page.drawText(time, { x, y: dateTop - 20, size: 8, font, color });
            if (stamp) {
                const scale = Math.min(width / stamp.width, (height - 26) / stamp.height);
                page.drawImage(stamp, { x, y: dateTop - 26 - stamp.height * scale, width: stamp.width * scale, height: stamp.height * scale });
            }
            page.node.set(applied, PDFString.of(new Date(date).toISOString()));
        }
        if (isSchool) {
            if (!page.node.has(PDFName.of('BreteuilSignatureApplied_student'))) throw Error('STUDENT_SIGNATURE_REQUIRED');
            if (slots.has(PDFName.of('representative')) && !page.node.has(PDFName.of('BreteuilSignatureApplied_representative'))) throw Error('LEGAL_REPRESENTATIVE_REQUIRED');
            drawSignature('school', at, delegatedStamp ? await output.embedPng(delegatedStamp) : null);
        } else {
            drawSignature('student', at);
            if (evidence.representative_full_name) {
                if (!evidence.representative_approval_text || evidence.representative_confirmed !== true) throw Error('LEGAL_REPRESENTATIVE_REQUIRED');
                drawSignature('representative', evidence.representative_signed_at || at);
            }
        }
    } else if (isAutomaticStamp) {
        const targets = output.getPages().filter(page => page.node.has(SCHOOL_STAMP_TARGET));
        if (targets.length !== 1) throw Error('SCHOOL_STAMP_TARGET_UNAVAILABLE');
        const page = targets[0];
        if (page.node.has(SCHOOL_STAMP_APPLIED)) throw Error('SCHOOL_STAMP_ALREADY_APPLIED');
        const target = page.node.lookup(SCHOOL_STAMP_TARGET, PDFArray);
        if (target.size() !== 7 || target.lookup(0, PDFNumber).asNumber() !== 1) throw Error('SCHOOL_STAMP_TARGET_UNAVAILABLE');
        const values = target.asArray().slice(1).map(value => output.context.lookup(value, PDFNumber).asNumber());
        const [x, y, width, height, dateX, dateY] = values;
        if (!values.every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0
            || x + width > page.getWidth() || y + height > page.getHeight() || dateX < 0 || dateY < 0) throw Error('SCHOOL_STAMP_TARGET_UNAVAILABLE');
        const stampBytes = fs.readFileSync(SCHOOL_STAMP.path);
        if (sha256(stampBytes) !== SCHOOL_STAMP.sha256) throw Error('SCHOOL_STAMP_ASSET_CHANGED');
        const stamp = await output.embedPng(stampBytes);
        const scale = Math.min(width / stamp.width, height / stamp.height);
        page.drawImage(stamp, { x: x + (width - stamp.width * scale) / 2, y: y + (height - stamp.height * scale) / 2,
            width: stamp.width * scale, height: stamp.height * scale });
        const font = await output.embedFont(StandardFonts.Helvetica);
        page.drawText('Cachet apposé le ' + dateFr(at) + ' - preuve horodatée en annexe', { x: dateX, y: dateY, size: 6.5, font, color: rgb(.28, .3, .34) });
        page.node.set(SCHOOL_STAMP_APPLIED, PDFString.of(SCHOOL_STAMP.id));
    }
    if (receipt) {
        const appended = await PDFDocument.load(receipt);
        for (const page of await output.copyPages(appended, appended.getPageIndices())) output.addPage(page);
    }
    await output.attach(originalBuffer, isSchool ? 'contrat-avant-contre-signature.pdf' : 'contrat-original-consulte.pdf', { mimeType: 'application/pdf', description: 'Octets exacts du document consulté avant cette signature' });
    await output.attach(Buffer.from(JSON.stringify(technicalProof, null, 2)), 'preuves-de-signature.json', {
        mimeType: 'application/json', description: 'Données techniques de vérification de cette signature'
    });
    output.setTitle(isSchool ? 'Contrat - signature auto-école' : 'Contrat - signature élève'); output.setAuthor('Auto-École Breteuil');
    output.setSubject('Reçu et preuves de signature');
    return Buffer.from(await output.save());
}

module.exports = { buildIndividualContractPdf, appendContractSignaturePdf, MODEL_VERSION, TEMPLATE_PATH, TEMPLATE_SHA256, SCHOOL_STAMP, DELEGATED_SCHOOL_STAMP,
    _test: { dateFr, timestampParis, lessonFacts, paymentFacts, requireEvaluation, sha256, dynamicPages } };
