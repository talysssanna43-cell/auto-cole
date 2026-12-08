const { StandardFontEmbedder } = require('pdf-lib');
const { legacyQuotePackDetails } = require('./quote-pack-details');
const { QUOTE_DOCUMENT_VERSION, APPROVED_QUOTE_VERSION, quoteValidityText } = require('./quote-document');
const { buildProfessionalQuotePdf } = require('./quote-pdf-layout');
const fontMetrics = [StandardFontEmbedder.for('Helvetica'), StandardFontEmbedder.for('Helvetica-Bold')];

function cleanPdfText(value) {
    return String(value || '')
        .replace(/€/g, 'EUR')
        .replace(/[’‘]/g, "'").replace(/[–—−]/g, '-')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^\x20-\x7E]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

function pdfEscape(value) {
    return cleanPdfText(value)
        .replace(/\\/g, '\\\\')
        .replace(/\(/g, '\\(')
        .replace(/\)/g, '\\)');
}

function escapeHtml(value) {
    return String(value || '').replace(/[&<>'"]/g, (character) => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        "'": '&#39;',
        '"': '&quot;'
    })[character]);
}

function formatMoney(amountCents) {
    return `${(Number(amountCents || 0) / 100).toFixed(2).replace('.', ',')} EUR TTC`;
}

function formatDate(value) {
    const date = value instanceof Date ? value : new Date(value || Date.now());
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleDateString('fr-FR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
    });
}

function makePdfLine(text, x, y, size = 10, bold = false) {
    return `BT /F${bold ? '2' : '1'} ${size} Tf ${x} ${y} Td (${pdfEscape(text)}) Tj ET\n`;
}

function wrapText(value, width = 511, size = 9, bold = false) {
    const font = fontMetrics[bold ? 1 : 0];
    const fits = text => font.encodeTextAsGlyphs(text).reduce((sum, glyph) => sum + font.widthOfGlyph(glyph.name), 0) * size / 1000 <= width;
    const lines = [];
    let line = '';
    for (const word of cleanPdfText(value).split(/\s+/).filter(Boolean)) {
        if (fits(line ? line + ' ' + word : word)) { line = line ? line + ' ' + word : word; continue; }
        if (line) { lines.push(line); line = ''; }
        for (const char of word) {
            if (!fits(line + char) && line) { lines.push(line); line = ''; }
            line += char;
        }
    }
    if (line) lines.push(line);
    return lines;
}

function buildQuotePdf(quote) {
    if ([QUOTE_DOCUMENT_VERSION, APPROVED_QUOTE_VERSION].includes(quote.documentVersion)) return buildProfessionalQuotePdf(quote);
    const pages = [];
    let stream = '', y = 0;
    const details = quote.packDetails || legacyQuotePackDetails(quote);
    function newPage() {
        if (stream) pages.push(stream);
        stream = '0.90 0.00 0.47 rg 0 758 595 84 re f\n1 1 1 rg\n';
        stream += makePdfLine('AUTO-ECOLE BRETEUIL', 42, 807, 20, true);
        stream += makePdfLine('1A Rue Edouard Delanglade - 13006 Marseille', 42, 787, 9);
        stream += makePdfLine('DEVIS ESTIMATIF', 407, 791, 13, true);
        stream += '0.10 0.10 0.10 rg\n';
        stream += makePdfLine('Reference : ' + quote.reference, 42, 730, 10, true);
        stream += makePdfLine('Date : ' + formatDate(quote.createdAt), 355, 730, 9);
        stream += makePdfLine('Valable jusqu au : ' + formatDate(quote.validUntil), 355, 714, 9);
        y = 686;
    }
    function ensure(height) { if (y - height < 88) newPage(); }
    function paragraph(value, {size = 9, bold = false, color = '0.10 0.10 0.10', indent = 0, gap = 5} = {}) {
        const lineHeight = size + 5;
        const lines = wrapText(value, 511 - indent, size, bold);
        for (const text of lines) {
            ensure(lineHeight);
            stream += color + ' rg\n' + makePdfLine(text, 42 + indent, y, size, bold);
            y -= lineHeight;
        }
        y -= gap;
    }
    function heading(value) {
        ensure(45); y -= 8;
        paragraph(value, {size: 10, bold: true, color: '0.70 0.00 0.36', gap: 7});
    }
    function total() {
        ensure(65); y -= 8;
        stream += '0.97 0.95 0.96 rg 32 ' + (y - 40) + ' 531 50 re f\n0.10 0.10 0.10 rg\n';
        stream += makePdfLine('TOTAL DU PACK TTC', 46, y - 20, 11, true);
        stream += '0.70 0.00 0.36 rg\n' + makePdfLine(formatMoney(quote.amountCents), 385, y - 21, 16, true);
        y -= 65;
    }
    newPage();
    heading('CLIENT');
    paragraph(quote.prenom + ' ' + quote.nom, {size: 11, bold: true});
    paragraph(quote.email + ' | ' + quote.telephone);
    paragraph('Age : ' + quote.age + ' ans');
    heading('FORMATION DEMANDEE');
    paragraph(quote.offerName, {size: 11, bold: true});
    paragraph('Transmission : ' + quote.transmissionLabel);
    heading('CONTENU DU PACK');
    for (const item of details.included) paragraph('- ' + item, {indent: 8, gap: 2});
    if (details.notIncluded.length) {
        paragraph('Non inclus dans cette formule :', {size: 8, bold: true, color: '0.38 0.38 0.38', gap: 3});
        for (const item of details.notIncluded) paragraph('- ' + item, {size: 8, indent: 8, color: '0.38 0.38 0.38', gap: 1});
    }
    for (const condition of details.conditions) paragraph(condition, {size: 8, color: '0.38 0.38 0.38', gap: 4});
    total();
    const requestDetails = [
        'Financement : ' + quote.financement + ' | Organisme : ' + quote.organisme,
        quote.organismeAddress && 'Adresse de l organisme : ' + quote.organismeAddress,
        quote.organismeContact && 'Contact organisme : ' + quote.organismeContact + (quote.organismeEmail ? ' | ' + quote.organismeEmail : '') + (quote.organismeTelephone ? ' | ' + quote.organismeTelephone : ''),
        quote.disponibilite && 'Disponibilites : ' + quote.disponibilite,
        quote.objectif && 'Objectif : ' + quote.objectif,
        quote.message && 'Informations complementaires : ' + quote.message
    ].filter(Boolean);
    heading('INFORMATIONS DE LA DEMANDE');
    for (const text of requestDetails) paragraph(text, {size: 8});
    heading('CONDITIONS');
    paragraph('Ce devis estimatif est etabli d apres les informations transmises en ligne. La validation definitive depend du dossier, des disponibilites et de la signature du contrat.', {size: 8, color: '0.38 0.38 0.38'});
    pages.push(stream);
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [' + pages.map((_, i) => (5 + i * 2) + ' 0 R').join(' ') + '] /Count ' + pages.length + ' >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
    ];
    pages.forEach((page, index) => {
        page += '0.38 0.38 0.38 rg\n';
        page += makePdfLine('Auto-Ecole Breteuil - 04 91 53 36 98 - breteuilautoecole@gmail.com', 42, 57, 8);
        page += makePdfLine('TVA : FR89398665596 - Prix indique TTC', 42, 43, 8);
        page += makePdfLine('Page ' + (index + 1) + ' / ' + pages.length, 506, 43, 8);
        const contentId = 6 + index * 2;
        objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + contentId + ' 0 R >>');
        objects.push('<< /Length ' + Buffer.byteLength(page, 'binary') + ' >>\nstream\n' + page + 'endstream');
    });
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((object, index) => { offsets.push(Buffer.byteLength(pdf, 'binary')); pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n'; });
    const xrefOffset = Buffer.byteLength(pdf, 'binary');
    pdf += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
    for (const offset of offsets.slice(1)) pdf += String(offset).padStart(10, '0') + ' 00000 n \n';
    pdf += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xrefOffset + '\n%%EOF';
    return Buffer.from(pdf, 'binary');
}

function packDetailsEmailHtml(quote) {
    const details = quote.packDetails || legacyQuotePackDetails(quote);
    return '<div style="margin:16px 0;"><strong>Contenu du pack</strong><ul style="padding-left:20px;margin:8px 0;">'
        + details.included.map(item => '<li>' + escapeHtml(item) + '</li>').join('') + '</ul>'
        + (details.notIncluded.length ? '<p style="margin:8px 0;color:#606066;"><strong>Non inclus :</strong> ' + details.notIncluded.map(escapeHtml).join(' ; ') + '.</p>' : '')
        + details.conditions.map(item => '<p style="margin:6px 0;color:#606066;font-size:13px;">' + escapeHtml(item) + '</p>').join('') + '</div>';
}

function quoteFileName(reference) {
    const safeReference = cleanPdfText(reference).replace(/[^A-Za-z0-9_-]/g, '_');
    return `Devis_Auto_Ecole_Breteuil_${safeReference}.pdf`;
}

function clientQuoteEmailHtml(quote) {
    const estimate = quote.documentVersion === QUOTE_DOCUMENT_VERSION;
    return `
        <div style="font-family:Arial,sans-serif;max-width:680px;margin:0 auto;color:#17172d;line-height:1.65;">
            <div style="background:#ec287e;color:#fff;padding:26px 28px;">
                <h1 style="margin:0 0 8px;font-size:26px;">${estimate ? 'Votre estimation est prête' : 'Votre devis est prêt'}</h1>
                <p style="margin:0;">Référence ${escapeHtml(quote.reference)}</p>
            </div>
            <div style="padding:28px;background:#fff;border:1px solid #e5e7eb;border-top:0;">
                <p>Bonjour ${escapeHtml(quote.prenom)},</p>
                <p>Nous avons bien reçu votre demande. Le document Auto-Ecole Breteuil est joint à cet e-mail au format PDF.</p>
                <div style="background:#f8fafc;border-left:4px solid #ec287e;padding:16px 18px;margin:22px 0;">
                    <p style="margin:0 0 8px;"><strong>Formation :</strong> ${escapeHtml(quote.offerName)}</p>
                    ${packDetailsEmailHtml(quote)}
                    <p style="margin:0;font-size:22px;color:#db2777;"><strong>${escapeHtml(formatMoney(quote.amountCents))}</strong></p>
                </div>
                <p>${escapeHtml(quoteValidityText(quote))} L'équipe vous contactera pour vérifier votre dossier, vos disponibilités et préparer le devis définitif.</p>
                <p>Une question ? Appelez-nous au <strong>04 91 53 36 98</strong> ou répondez directement à cet e-mail.</p>
                <p style="margin-top:26px;"><strong>L'équipe Auto-Ecole Breteuil</strong><br>1A Rue Edouard Delanglade, 13006 Marseille</p>
            </div>
        </div>
    `;
}

function adminQuoteEmailHtml(quote) {
    const rows = [
        ['Référence', quote.reference],
        ['Client', `${quote.prenom} ${quote.nom}`],
        ['Âge / nationalité', `${quote.age} ans / ${quote.nationalite}`],
        ['E-mail', quote.email],
        ['Téléphone', quote.telephone],
        ['Formation', quote.offerName],
        ['Total du pack TTC', formatMoney(quote.amountCents)],
        ['Financement', quote.financement],
        ['Organisme', quote.organisme],
        ["E-mail de l'organisme", quote.organismeEmail || 'Non renseigné'],
        ['Disponibilités', quote.disponibilite || 'Non renseignées'],
        ['Objectif', quote.objectif || 'Non renseigné'],
        ['Message', quote.message || 'Aucun message']
    ];

    return `
        <div style="font-family:Arial,sans-serif;max-width:720px;margin:0 auto;color:#17172d;line-height:1.55;">
            <div style="background:#17172d;color:#fff;padding:24px 26px;">
                <h1 style="color:#ec4899;margin:0 0 8px;font-size:25px;">Nouvelle demande de devis</h1>
                <p style="margin:0;">Le PDF envoyé au client est également joint à cet e-mail.</p>
            </div>
            <div style="border:1px solid #e5e7eb;border-top:0;background:#fff;">
                ${rows.map(([label, value]) => `
                    <div style="display:flex;gap:16px;padding:12px 18px;border-bottom:1px solid #f1f5f9;">
                        <strong style="width:180px;color:#db2777;">${escapeHtml(label)}</strong>
                        <span style="flex:1;">${escapeHtml(value)}</span>
                    </div>
                `).join('')}
            </div>
            ${packDetailsEmailHtml(quote)}
            <p style="margin-top:22px;">
                <a href="mailto:${escapeHtml(quote.email)}" style="display:inline-block;background:#16a34a;color:#fff;text-decoration:none;padding:12px 18px;font-weight:700;">Répondre au client</a>
                <a href="tel:${escapeHtml(String(quote.telephone).replace(/[^\d+]/g, ''))}" style="display:inline-block;margin-left:8px;background:#17172d;color:#fff;text-decoration:none;padding:12px 18px;font-weight:700;">Appeler le client</a>
            </p>
        </div>
    `;
}

module.exports = {
    buildQuotePdf,
    clientQuoteEmailHtml,
    adminQuoteEmailHtml,
    formatMoney,
    quoteFileName
};
