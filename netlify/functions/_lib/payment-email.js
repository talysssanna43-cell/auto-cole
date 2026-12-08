const { createInvoicePdf, invoiceSource } = require('./invoice-pdf');
const { issuedInvoicePdf } = require('./issued-invoice-document');
const { getEnv } = require('./auth');

function euro(value) {
    return `${Number(value || 0).toFixed(2).replace('.', ',')} EUR`;
}

function cleanText(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\x20-\x7E]/g, '')
        .trim();
}

function escapeHtml(value) {
    return String(value || '').replace(/[&<>'"]/g, (character) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;'
    })[character]);
}

function siteBaseUrl() {
    return (getEnv('URL', ['SITE_URL']) || 'https://autoecolebreteuil.com').replace(/\/$/, '');
}

function hasDrivingPreparationAccess(invoice) {
    const hours = Number(invoice.hours_purchased || invoice.hours || 0);
    const pack = String(invoice.forfait || invoice.pack_id || invoice.pack || '').toLowerCase();
    if (hours > 0) return true;
    if (!pack || pack.includes('code') || pack.includes('carte-rdv') || pack.includes('carte-evaluation') || pack.includes('accompagnement')) return false;
    return [
        'tarif-',
        'chill',
        'zen',
        'premium',
        'accelere',
        'boite-auto',
        'aac',
        'supervisee',
        'second-chance',
        'am',
        'heure-conduite',
        'heures-conduite'
    ].some((prefix) => pack.startsWith(prefix) || pack === prefix);
}

function unitLabel(invoice, quantity) {
    const pack = String(invoice.forfait || invoice.pack_id || invoice.pack || '').toLowerCase();
    const explicit = Number(invoice.lesson_unit_minutes || 0);
    const courseBased = explicit === 45 || (explicit !== 120 && pack.startsWith('tarif-'));
    if (courseBased) return `cours`;
    return Number(quantity || 0) > 1 ? 'heures' : 'heure';
}

function buildInvoicePdf(invoice) {
    return createInvoicePdf(invoice);
}

function buildHtml(invoice, hoursAvailable) {
    const current = invoice;
    const issued = invoiceSource(invoice);
    invoice = { ...issued, contract_review_required: current.contract_review_required ?? issued.contract_review_required,
        driving_credit_used_cents: current.driving_credit_used_cents ?? issued.driving_credit_used_cents,
        hours_purchased: current.hours_purchased ?? issued.hours_purchased };
    const hours = Math.max(0, Number(hoursAvailable ?? invoice.hours_purchased ?? 0) || 0);
    const studentName = escapeHtml(invoice.student_name);
    const description = escapeHtml(invoice.description || 'votre formation');
    const baseUrl = siteBaseUrl();
    const studentSpaceUrl = `${baseUrl}/connexion.html?redirect=espace-eleve.html`;
    const preparationUrl = `${baseUrl}/cours-theorique.html`;
    const unit = unitLabel(invoice, hours);
    const creditedPurchase = Boolean(invoice.driving_credit_order_id);
    const creditAmount = Number(invoice.driving_credit_used_cents || 0) / 100;
    const reservedAmount = Math.max(0, Number(invoice.driving_credit_total_cents || 0) / 100 - Number(invoice.amount || 0));
    const purchaseText = creditedPurchase
        ? invoice.contract_review_required
            ? `Votre complément de <strong>${euro(invoice.amount)}</strong> pour <strong>${description}</strong> est enregistré. Votre avoir de <strong>${euro(reservedAmount)}</strong> reste réservé, sans être débité.`
            : `Votre achat de <strong>${description}</strong> est réglé : <strong>${euro(creditAmount)} d’avoir utilisé</strong>${Number(invoice.amount) > 0 ? ` et <strong>${euro(invoice.amount)} payés par carte</strong>` : ', sans nouveau paiement par carte'}.`
        : `Nous vous confirmons que votre paiement pour <strong>${description}</strong> a bien été effectué.`;
    const hoursText = invoice.contract_review_required
        ? 'Votre paiement est enregistré. Son affectation au contrat doit être vérifiée par l’agence ; aucun solde de conduite n’a été modifié.'
        : creditedPurchase
        ? `L’ajout de <strong>${Number(invoice.hours_purchased || 0)} ${unitLabel(invoice, invoice.hours_purchased)}</strong> à votre formation est confirmé. Retrouvez votre solde disponible à jour dans votre espace élève.`
        : hours > 0
        ? `Votre solde de conduite a été mis à jour : vous disposez maintenant de <strong>${hours} ${unit}</strong> sur votre espace élève.`
        : 'Votre paiement est bien enregistré dans votre dossier élève.';
    const preparationBlock = hasDrivingPreparationAccess(invoice)
        ? `<div style="margin:24px 0;padding:18px;border-radius:18px;background:#f8fbff;border:1px solid #dbeafe">
                <p style="margin:0 0 10px;font-weight:700;color:#17172a">Votre plateforme de préparation conduite est ouverte.</p>
                <p style="margin:0 0 14px;color:#475569">Avant vos cours, vous pouvez réviser les points utiles au permis. Votre progression est enregistrée pour que vous et l'auto-école puissiez voir les séances validées et celles à revoir.</p>
                <a href="${preparationUrl}" style="display:inline-block;background:#13ce66;color:#fff;text-decoration:none;font-weight:700;padding:12px 20px;border-radius:999px">Accéder à ma préparation</a>
           </div>`
        : '';

    return `
        <div style="font-family:Arial,sans-serif;max-width:640px;margin:0 auto;background:#f7f7fb;color:#17172a">
            <div style="background:#17172a;padding:26px 30px">
                <h1 style="margin:0;color:#ec4899;font-size:24px">Auto-Ecole Breteuil</h1>
                <p style="margin:8px 0 0;color:#fff">Confirmation de paiement</p>
            </div>
            <div style="padding:30px;background:#fff">
                <p>Bonjour ${studentName},</p>
                <p>${purchaseText}</p>
                <p>${hoursText}</p>
                <p>Votre document de règlement est disponible en pièce jointe de cet e-mail, au format PDF.</p>
                ${preparationBlock}
                <p>Vous pouvez consulter votre solde de conduite, votre suivi et vos rendez-vous depuis votre espace élève :</p>
                <p style="margin:24px 0">
                    <a href="${studentSpaceUrl}" style="display:inline-block;background:#ec4899;color:#fff;text-decoration:none;font-weight:700;padding:13px 22px;border-radius:999px">Accéder à mon espace élève</a>
                </p>
                <p>Pour toute question, l'auto-école reste disponible au <strong>04 91 53 36 98</strong> ou à <strong>breteuilautoecole@gmail.com</strong>.</p>
                <p style="margin-top:26px">Toute l'équipe de l'Auto-Ecole Breteuil vous remercie pour votre confiance et vous dit à très bientôt.</p>
                <p><strong>L'équipe Auto-Ecole Breteuil</strong></p>
            </div>
        </div>`;
}

async function sendPaymentEmail(invoice, hoursAvailable, { db } = {}) {
    const apiKey = getEnv('RESEND_API_KEY');
    const from = getEnv('RESEND_FROM_EMAIL');
    if (!apiKey || !from) throw new Error('EMAIL_NOT_CONFIGURED');

    const pdf = await issuedInvoicePdf(db, invoice);
    const pdfBase64 = pdf.toString('base64');
    const filename = `Facture_${cleanText(invoice.invoice_number).replace(/\s+/g, '_')}.pdf`;
    const mailResponse = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            from,
            to: invoice.user_email,
            subject: 'Confirmation de paiement - Auto-Ecole Breteuil',
            html: buildHtml(invoice, hoursAvailable),
            attachments: [{ filename, content: pdfBase64 }]
        })
    });
    const result = await mailResponse.json().catch(() => ({}));
    if (!mailResponse.ok) throw new Error(`EMAIL_PROVIDER_ERROR:${JSON.stringify(result)}`);
    return result;
}

module.exports = { buildHtml, buildInvoicePdf, sendPaymentEmail };
