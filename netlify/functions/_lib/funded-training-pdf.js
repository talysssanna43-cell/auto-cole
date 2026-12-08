'use strict';

const PDFDocument = require('pdfkit');

const titles = {
    invoice: 'Projet de facture',
    presence: 'Relevé de présence',
    certificate: 'Certificat de réalisation'
};
const parisDate = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris' });
const euro = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' });

function dateFr(value) {
    if (typeof value !== 'string' || !value) return '';
    const parsed = new Date(value.length === 10 ? value + 'T12:00:00Z' : value);
    return Number.isFinite(+parsed) ? parisDate.format(parsed) : '';
}

function money(cents) {
    return euro.format(cents / 100).replace(/[\u00a0\u202f]/g, ' ');
}

function duration(minutes) {
    const hours = Math.floor(minutes / 60), remainder = minutes % 60;
    return hours ? `${hours} h ${String(remainder).padStart(2, '0')}` : `${remainder} min`;
}

function fundedTrainingPdf(kind, bill) {
    const model = bill?.snapshot;
    if (!titles[kind] || !model?.quote_snapshot || !model.payer || !model.milestone
        || !Array.isArray(model.evidence) || !model.evidence.length) {
        throw Error('FUNDED_TRAINING_DOCUMENT_NOT_FOUND');
    }

    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({
            size: 'A4', margin: 48, bufferPages: true,
            info: { Title: titles[kind] + ' – Auto-École Breteuil', Author: 'Auto-École Breteuil' }
        });
        const chunks = [];
        doc.on('data', chunk => chunks.push(chunk));
        doc.on('error', reject);
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        const quote = model.quote_snapshot, issuer = quote.issuer || {};
        const student = [quote.prenom, quote.nom].filter(Boolean).join(' ');
        const font = (bold = false) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fillColor('#202534');
        const line = (content, bold = false) => font(bold).fontSize(10).text(content, { lineGap: 3 });
        const item = (label, value) => line(`${label}  ${value || '—'}`);
        const heading = label => {
            doc.moveDown(0.9);
            font(true).fontSize(12).text(label);
            doc.moveDown(0.45);
        };
        const checkRoom = height => {
            if (doc.y + height > doc.page.height - doc.page.margins.bottom) doc.addPage();
        };
        const serviceDates = `du ${dateFr(model.service_from)} au ${dateFr(model.service_through)}`;
        const serviceDescription = quote.offerName || quote.packId || 'Préparation au permis B';

        font(true).fontSize(11).text('AUTO-ÉCOLE BRETEUIL');
        font(true).fillColor('#c90062').fontSize(26).text(titles[kind]);
        doc.moveDown(0.65);
        line(kind === 'invoice' ? 'Document préparatoire à reprendre en comptabilité'
            : kind === 'certificate' ? 'À dater et signer par le représentant de l’organisme'
                : 'Suivi cumulé des présences et absences à cette échéance');

        heading('Organisme de formation');
        line(issuer.name || 'AUTO ECOLE BRETEUIL', true);
        item('Adresse', issuer.address);
        item('SIRET', issuer.siret);
        if (issuer.vat) item('N° de TVA', issuer.vat);
        if (issuer.trainingDeclaration?.number) item('Déclaration d’activité', issuer.trainingDeclaration.number);

        heading(kind === 'invoice' ? 'Destinataire de la facture' : 'Dossier de formation');
        line(model.payer.name, true);
        if (kind === 'invoice') {
            item('Adresse de facturation', model.payer.address);
            if (model.payer.identifier) item('Identifiant', model.payer.identifier);
        }
        item('Bénéficiaire', student);
        item('Formation', serviceDescription);
        item('Devis', model.quote_reference);
        item('Accord', model.agreement_reference);
        item('Échéance', `${model.milestone.label} · ${dateFr(model.milestone.due_on)}`);
        item('Période réalisée', serviceDates);

        if (kind === 'invoice') {
            heading('Montant préparé');
            const total = model.amount_cents;
            const vatRate = quote.pricing?.vat_rate;
            if (typeof vatRate === 'number' && Number.isFinite(vatRate) && vatRate >= 0) {
                const subtotal = Math.round(total / (1 + vatRate / 100));
                item('Montant HT', money(subtotal));
                item(`TVA à ${vatRate} %`, money(total - subtotal));
            }
            line(`Montant TTC  ${money(total)}`, true);
            if (bill.issue_number) item('Référence comptable rattachée', bill.issue_number);
            if (quote.trainingProgram?.payment_terms) item('Conditions du programme', quote.trainingProgram.payment_terms);
        }

        heading('Durées réalisées à cette échéance');
        item('Conduite en voiture', duration(model.driving_minutes));
        item('Activités à distance', duration(model.remote_minutes));
        line(`Total  ${duration(model.driving_minutes + model.remote_minutes)}`, true);

        if (kind === 'presence') {
            heading('Séances et activités');
            for (const entry of model.evidence) {
                checkRoom(92);
                doc.moveDown(0.55);
                const mode = entry.delivery_mode === 'driving' ? 'Conduite en voiture' : 'Formation à distance';
                const attendance = entry.attendance === 'present' ? duration(entry.duration_minutes) : 'Absence';
                line(`${dateFr(entry.occurred_on)} · ${mode} · ${attendance}`, true);
                if (entry.activity_label) line(entry.activity_label);
                if (entry.activity_reference) item('Référence de la preuve', entry.activity_reference);
                else if (entry.reservation_id) item('Référence de séance', entry.reservation_id);
                item('Validation enregistrée', dateFr(entry.validated_at));
            }
        }
        if (kind !== 'invoice') {
            checkRoom(130);
            heading('Attestation de l’organisme');
            line(kind === 'certificate'
                ? 'Le représentant atteste la réalisation des heures indiquées, sur la période précisée.'
                : 'Date et signature du représentant de l’organisme.');
            doc.moveDown(1.2);
            line('Nom et qualité ________________________________________');
            line('Fait le __________________ à __________________________');
            line('Signature de l’organisme _________________________________');
            line('Signature du bénéficiaire, si demandée ______________________');
        }
        doc.end();
    });
}

module.exports = { fundedTrainingPdf };
