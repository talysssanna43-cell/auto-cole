const PDFDocument = require('pdfkit');
const path = require('node:path');
const fs = require('node:fs');

const SCHOOL = {
    name: 'Auto-École Breteuil', address: '1A rue Édouard Delanglade, 13006 Marseille',
    email: 'breteuilautoecole@gmail.com', phone: '04 91 53 36 98', siret: '398 665 596 00027'
};
const STATUS = { pending: 'En attente des accords nécessaires', accepted: 'Autorisation acceptée',
    declined: 'Autorisation refusée', revoked: 'Autorisation retirée', expired: 'Autorisation expirée',
    superseded: 'Demande remplacée', cancelled: 'Demande annulée' };
const DECISION = { pending: 'En attente', accepted: 'Accord enregistré', declined: 'Refus enregistré', revoked: 'Accord retiré' };
function date(value, time = false) {
    if (!value) return 'Pas encore enregistré';
    const parsed = new Date(value.length === 10 ? value + 'T12:00:00Z' : value);
    if (!Number.isFinite(parsed.getTime())) return 'Date non disponible';
    return new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: 'long', year: 'numeric',
        ...(time ? { hour: '2-digit', minute: '2-digit' } : {}) }).format(parsed);
}
function safe(value) { return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[\u2010-\u2015]/g, '-'); }

async function renderImageConsentPdf(consent, options = {}) {
    const { documentContent, effectiveStatus } = require('./image-consent');
    if (!consent?.snapshot?.student || !consent?.snapshot?.scope) throw Error('IMAGE_CONSENT_PDF_DATA_REQUIRED');
    const document = options.document || documentContent(consent.snapshot);
    if (!Array.isArray(document.sections) || !document.sections.length) throw Error('IMAGE_CONSENT_PDF_DOCUMENT_REQUIRED');
    const now = options.now || new Date();
    const status = effectiveStatus(consent, now);
    const chunks = [];
    const pdf = new PDFDocument({ size: 'A4', margin: 44, autoFirstPage: false, bufferPages: true,
        info: { Title: safe(document.title), Author: SCHOOL.name,
            Subject: 'Fiche préremplie et preuve du choix relatif à l’image et à la voix' } });
    const result = new Promise((resolve, reject) => { pdf.on('data', chunk => chunks.push(chunk)); pdf.on('end', () => resolve(Buffer.concat(chunks))); pdf.on('error', reject); });
    const left = 44, width = 507, bottom = 777;
    let cursor = 0;
    function header() {
        const logo = path.resolve(__dirname, '../../../assets/logo.png');
        if (fs.existsSync(logo)) pdf.image(logo, left, 30, { width: 41 });
        pdf.font('Helvetica-Bold').fontSize(14).fillColor('#171728').text('AUTO-ÉCOLE', left + 54, 34, { lineBreak: false });
        pdf.fillColor('#EC006C').text('BRETEUIL', left + 163, 34, { lineBreak: false });
        pdf.font('Helvetica').fontSize(8.3).fillColor('#363642')
            .text(SCHOOL.address + '  |  ' + SCHOOL.phone, left, 71, { width, lineBreak: true })
            .text(SCHOOL.email + '  |  autoecolebreteuil.com', left, 83, { width, lineBreak: true });
        cursor = 109;
    }
    function page() { pdf.addPage(); header(); }
    function ensure(height) { if (cursor + height > bottom) page(); }
    function text(value, { size = 10, bold = false, gap = 7, color = '#252532' } = {}) {
        const content = safe(value);
        pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size);
        const height = pdf.heightOfString(content, { width, lineGap: 2.5, lineBreak: true });
        ensure(height + gap);
        pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color)
            .text(content, left, cursor, { width, lineGap: 2.5, lineBreak: true });
        cursor += height + gap;
    }
    function heading(value) {
        ensure(60); cursor += 6;
        text(value, { size: 11.5, bold: true, color: '#171728', gap: 7 });
    }
    page();
    text(document.title, { size: 19, bold: true, color: '#171728', gap: 11 });
    text('Fiche préremplie pour ' + [consent.snapshot.student.first_name, consent.snapshot.student.last_name].filter(Boolean).join(' '), { bold: true, gap: 7 });
    text('Lis cette fiche puis accepte ou refuse depuis ton lien personnel. Son ouverture ou son téléchargement ne donne aucun accord.', { size: 9, gap: 10 });
    text('Référence ' + safe(consent.id || 'APERÇU') + '  |  Fiche établie le ' + date(consent.created_at), { size: 8.7, gap: 10 });
    for (const section of document.sections) {
        heading(section.title);
        for (const paragraph of section.paragraphs || []) text(paragraph);
    }
    heading('Le choix donné en ligne');
    text(document.acceptance_text || '', { size: 9.5 });
    heading('État de la demande');
    text(STATUS[status] || 'En attente', { bold: true, color: status === 'accepted' ? '#166534' : '#171728' });
    if (consent.accepted_at) text('Tous les accords requis ont été reçus le ' + date(consent.accepted_at, true) + '.', { size: 9 });
    if (consent.valid_until) text('Fin de l’autorisation de publication le ' + date(consent.valid_until) + '.', { size: 9 });
    for (const signer of consent.signers || []) {
        const role = signer.role === 'representative' ? 'Représentant légal' : consent.snapshot.requires_representative ? 'Élève mineur' : 'Élève majeur';
        text(role + ' - ' + safe(signer.name) + ' : ' + (DECISION[signer.status] || 'En attente')
            + (signer.decided_at ? ', le ' + date(signer.decided_at, true) : '') + '.', { size: 9 });
    }
    text('Le statut ci-dessus correspond à la date de génération du PDF. La fiche personnelle en ligne et le profil admin affichent le statut actuel, notamment en cas de retrait ultérieur.', { size: 8.5 });
    text('Version ' + safe(consent.document_version || document.version) + '\nEmpreinte SHA-256 du document et des informations préremplies\n' + safe(consent.document_sha256 || 'APERÇU SANS VALEUR D’ACCORD'), { size: 7.8, gap: 3 });
    const range = pdf.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
        pdf.switchToPage(i);
        const originalBottomMargin = pdf.page.margins.bottom;
        pdf.page.margins.bottom = 0;
        pdf.font('Helvetica').fontSize(7.2).fillColor('#52525D');
        pdf.text('AUTO ECOLE BRETEUIL  |  SARL  |  SIRET ' + SCHOOL.siret, left, 808, { width: 380, lineBreak: false });
        pdf.text('Page ' + (i + 1) + ' / ' + range.count, 470, 808, { width: 81, align: 'right', lineBreak: false });
        pdf.page.margins.bottom = originalBottomMargin;
    }
    pdf.end();
    return result;
}

module.exports = { renderImageConsentPdf, SCHOOL };
