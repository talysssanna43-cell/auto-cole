const { needsPaymentEvidence } = require('./invoice-access');
const { invoiceDescription } = require('./invoice-description');
const { StandardFontEmbedder, StandardFonts } = require('pdf-lib');

const FONT_METRICS = {
    regular: StandardFontEmbedder.for(StandardFonts.Helvetica),
    bold: StandardFontEmbedder.for(StandardFonts.HelveticaBold)
};

const DEFAULT_ISSUER = Object.freeze({
    legal_name: 'AUTO ECOLE BRETEUIL', legal_form: 'SARL', share_capital: '7 622,45 EUR',
    siren: '398 665 596', siret: '398 665 596 00027', rcs: '398 665 596 RCS Marseille',
    vat_number: 'FR89398665596', address: '1A rue Edouard Delanglade, 13006 Marseille',
    approval_number: 'E1501300290',
    phone: '04 91 53 36 98', email: 'breteuilautoecole@gmail.com'
});

function amountCents(value) {
    const amount = Number(value);
    if (value == null || value === '' || !Number.isFinite(amount)) return null;
    const result = Math.round(amount * 100);
    return Number.isSafeInteger(result) ? result : null;
}

function integerCents(value) {
    return Number.isSafeInteger(value) ? value : null;
}

function money(cents) {
    if (cents == null) return 'À vérifier';
    return new Intl.NumberFormat('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        .format(cents / 100).replace(/[\u00a0\u202f]/g, ' ') + ' EUR';
}

function dateFr(value) {
    if (!value) return 'Non renseignée';
    const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value);
    return Number.isFinite(date.getTime()) ? date.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' }) : 'Non renseignée';
}

function taxFromGross(grossCents, rateBps) {
    const numerator = Math.abs(grossCents) * 10000;
    const denominator = 10000 + rateBps;
    if (!Number.isSafeInteger(numerator) || denominator <= 0) throw Error('INVOICE_TAX_AMOUNT_INVALID');
    const ht = Math.sign(grossCents) * Math.floor((numerator + denominator / 2) / denominator);
    return { ht, vat: grossCents - ht, rateBps };
}

function invoiceSource(invoice = {}) {
    const saved = invoice.issuance_snapshot;
    if (!saved || saved.version !== 1 || typeof saved !== 'object' || Array.isArray(saved)) return invoice;
    // Frozen values keep subsequent copies independent of account corrections
    // and later operational changes such as activation of the lesson contract.
    return { ...saved, id: invoice.id, invoice_number: saved.invoice_number || invoice.invoice_number,
        amount: Number.isSafeInteger(saved.amount_cents) ? saved.amount_cents / 100 : saved.amount,
        student_name: saved.student?.name, user_email: saved.student?.email };
}

function invoiceDocument(invoice = {}) {
    const source = invoiceSource(invoice);
    const explicitCollected = integerCents(source.collected_cents);
    const collected = explicitCollected ?? integerCents(source.amount_cents) ?? amountCents(source.amount) ?? 0;
    const usedCredit = integerCents(source.driving_credit_used_cents) ?? 0;
    const issuedCredit = integerCents(source.credit_issued_cents) ?? 0;
    const creditedPurchase = Boolean(source.driving_credit_order_id) || usedCredit > 0;
    const purchaseTotal = integerCents(source.driving_credit_total_cents) ?? collected + usedCredit;
    const creditNeedsReview = creditedPurchase && source.credit_tax_treatment_confirmed !== true;
    const pending = source.contract_review_required === true;
    const gross = integerCents(source.total_ttc_cents) ?? (creditedPurchase ? purchaseTotal : collected);
    const explicitHt = integerCents(source.subtotal_ht_cents);
    const explicitVat = integerCents(source.vat_amount_cents);
    let rate = integerCents(source.vat_rate_bps);
    const historicalDrivingService = !invoice.issuance_snapshot && !source.tax_exemption_reason
        && (['20h', 'boite-auto', 'chill', 'zen', 'premium', 'accelere', 'aac', 'supervisee', 'heures-conduite', 'second-chance'].includes(source.forfait)
            || /^tarif-(chill|zen|premium|accelere|express|aac|supervisee|second-chance)(?:-auto|-accelere)*-\d+$/.test(source.forfait || ''));
    if (rate == null && historicalDrivingService && !creditNeedsReview) rate = 2000;
    let tax = null;
    if (explicitHt != null && explicitVat != null) {
        if (explicitHt + explicitVat !== gross) throw Error('INVOICE_TAX_TOTAL_MISMATCH');
        tax = { ht: explicitHt, vat: explicitVat, rateBps: rate };
    } else if (!creditNeedsReview && rate != null && rate >= 0 && rate <= 100000) {
        tax = taxFromGross(gross, rate);
    }
    const presentation = invoiceDescription(source);
    const organizationBilling = source.invoice_kind === 'organization_invoice';
    const student = source.billing_client || (organizationBilling ? {} : source.student) || {};
    const personal = organizationBilling ? {} : source;
    const client = {
        name: student.name || personal.student_name || personal.user_email || 'Client non renseigné',
        contact_name: student.contact_name || '',
        email: student.email || personal.user_email || '', phone: student.phone || personal.student_phone || '',
        address: student.address || personal.student_address || '',
        postal_code: student.postal_code || personal.student_postal_code || '',
        city: student.city || personal.student_city || '',
        siren: student.siren || '', vat_number: student.vat_number || '',
        address_opposed: student.address_opposed === true,
        business: student.type === 'business' || student.kind === 'business'
    };
    const agencyInstallment = /^agency_cash_installment_([12])$/.exec(source.invoice_kind || '');
    const installment = source.installment || (agencyInstallment ? {
        number: Number(agencyInstallment[1]), count: 2, total_cents: integerCents(source.pack_total_cents)
    } : null);
    const amendment = source.invoice_kind === 'pack_amendment';
    const classicBalance = source.invoice_kind === 'classic_switch_balance';
    const classicSwitch = classicBalance && source.classic_switch;
    let inclusions = Array.isArray(source.pack_inclusions) ? source.pack_inclusions : [];
    if (!inclusions.length && invoice.issuance_snapshot?.version === 1 && !amendment && !classicBalance
        && !creditedPurchase && /^tarif-/.test(source.forfait || '')) {
        const { quotePackDetails } = require('./quote-pack-details');
        const courses = source.pack_total_courses || source.hours_purchased;
        inclusions = quotePackDetails({ packId: source.forfait, hours: courses,
            transmission: source.transmission_type }).included;
    }
    inclusions = inclusions.filter(value => typeof value === 'string' && !/disponib|samedi/i.test(value));
    let title = 'FACTURE';
    if (amendment) title = 'FACTURE COMPLÉMENTAIRE';
    if (classicBalance && classicSwitch?.review_required !== true) title = 'FACTURE DE SOLDE';
    if (installment || /^agency_cash_installment_[12]$/.test(source.invoice_kind || '')) title = "FACTURE D'ACOMPTE";
    if (source.invoice_kind === 'credit_note') title = "FACTURE D'AVOIR";
    if (creditNeedsReview) title = 'JUSTIFICATIF DE RÈGLEMENT';
    const lines = Array.isArray(source.invoice_items) && source.invoice_items.length
        ? source.invoice_items.map(item => ({
            description: String(item.description || ''), quantity: item.quantity,
            unitHt: integerCents(item.unit_price_ht_cents), ht: integerCents(item.total_ht_cents),
            vat: integerCents(item.vat_cents), gross: integerCents(item.total_ttc_cents),
            rateBps: integerCents(item.vat_rate_bps), discountHt: integerCents(item.discount_ht_cents)
        }))
        : [{ description: presentation.description, quantity: 1, unitHt: tax?.ht ?? null,
            ht: tax?.ht ?? null, vat: tax?.vat ?? null, gross, rateBps: tax?.rateBps ?? null, discountHt: null }];
    for (const line of lines) {
        if (line.ht != null && line.vat != null && line.gross != null && line.ht + line.vat !== line.gross) {
            throw Error('INVOICE_LINE_TOTAL_MISMATCH');
        }
    }
    const completeLineTotals = lines.every(line => line.gross != null);
    if (!creditNeedsReview && completeLineTotals && lines.reduce((sum, line) => sum + line.gross, 0) !== gross) {
        throw Error('INVOICE_LINE_TOTAL_MISMATCH');
    }
    const savedIssuer = source.issuer || DEFAULT_ISSUER;
    const issuer = { ...savedIssuer,
        share_capital: savedIssuer.share_capital || (savedIssuer.capital_euros ? `${savedIssuer.capital_euros} EUR` : ''),
        full_address: [savedIssuer.address, savedIssuer.postal_code, savedIssuer.city].filter(Boolean).join(' '),
        rcs: String(savedIssuer.rcs || '').includes('RCS') ? savedIssuer.rcs : `RCS ${savedIssuer.rcs || 'non renseigné'}` };
    return { source, collected, collectionExplicit: explicitCollected != null, usedCredit, issuedCredit, purchaseTotal, creditNeedsReview, pending, gross, tax,
        issuer, client, installment, amendment, classicSwitch, title, lines, inclusions, paymentEvidenceRequired: needsPaymentEvidence(invoice),
        durationLine: presentation.durationLine };
}

function printableText(value) {
    const text = String(value ?? '').normalize('NFC').replace(/[\s\u00a0\u202f]+/g, ' ');
    return Array.from(text, character => {
        try {
            FONT_METRICS.regular.encodeText(character);
            return character;
        } catch {
            const fallback = character.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
            return /^[\x20-\x7e]*$/.test(fallback) ? fallback : '?';
        }
    }).join('');
}

function pdfEscape(value) {
    // The font metrics and the literal bytes both use WinAnsi. This keeps French
    // accents, curly apostrophes and the euro symbol intact in downloaded copies.
    const bytes = FONT_METRICS.regular.encodeText(printableText(value)).asBytes();
    return Buffer.from(bytes).toString('latin1').replace(/([\\()])/g, '\\$1');
}

function textLine(text, x, y, size = 10, bold = false) {
    return `BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x} ${y} Td (${pdfEscape(text)}) Tj ET`;
}

function wrapText(value, width, size, bold) {
    const words = printableText(value).split(/\s+/);
    const lines = [];
    let line = '';
    const metrics = bold ? FONT_METRICS.bold : FONT_METRICS.regular;
    const fits = text => metrics.widthOfTextAtSize(text, size) <= width;
    for (const word of words) {
        const candidate = (line + ' ' + word).trim();
        if (fits(candidate)) {
            line = candidate;
            continue;
        }
        if (line) lines.push(line);
        line = '';
        for (const character of word) {
            if (!fits(line + character)) {
                lines.push(line);
                line = '';
            }
            line += character;
        }
    }
    if (line) lines.push(line);
    return lines;
}

function buildPdf(pages) {
    const pageIds = pages.map((_, index) => 5 + index * 2);
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
    ];
    for (const [index, content] of pages.entries()) {
        objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageIds[index] + 1} 0 R >>`);
        objects.push(`<< /Length ${Buffer.byteLength(content, 'binary')} >>\nstream\n${content}\nendstream`);
    }
    let output = '%PDF-1.4\n';
    const offsets = [0];
    for (const [index, object] of objects.entries()) {
        offsets.push(Buffer.byteLength(output, 'binary'));
        output += `${index + 1} 0 obj\n${object}\nendobj\n`;
    }
    const xref = Buffer.byteLength(output, 'binary');
    output += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets.slice(1)) output += `${String(offset).padStart(10, '0')} 00000 n \n`;
    output += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
    return Buffer.from(output, 'binary');
}

function createInvoicePdf(invoice) {
    const document = invoiceDocument(invoice);
    const { source, issuer, client } = document;
    const number = source.invoice_number || source.id || 'Non renseigné';
    const palette = {
        fuchsia: '0.9412 0 0.4706', ink: '0.1059 0.1059 0.1216',
        muted: '0.4078 0.4078 0.4431', line: '0.8902 0.8902 0.9059',
        light: '0.9647 0.9647 0.9725', pale: '1 0.9412 0.9725', white: '1 1 1'
    };
    const pages = [[]];
    let page = pages[0];
    let cursor = 0;
    const bottom = 765;
    const status = document.paymentEvidenceRequired ? 'RÈGLEMENT À CONFIRMER'
        : document.amendment && document.collected === 0 ? 'AUCUN COMPLÉMENT À RÉGLER'
        : document.pending ? 'Affectation en attente'
        : document.usedCredit > 0 && document.collected === 0 ? 'RÉGLÉ PAR CRÉDIT DU COMPTE'
        : document.collectionExplicit && document.gross > 0 && document.collected === 0 ? 'À PAYER'
        : document.collectionExplicit && document.collected + document.usedCredit < document.gross ? 'PAIEMENT PARTIEL' : 'PAYÉ';

    function rectangle(x, top, width, height, fill, border = null) {
        page.push(`${fill} rg ${x} ${842 - top - height} ${width} ${height} re f`);
        if (border) page.push(`${border} RG 0.6 w ${x} ${842 - top - height} ${width} ${height} re S`);
    }

    function rule(top, x = 36, width = 523, color = palette.line, thickness = 0.6) {
        page.push(`${color} RG ${thickness} w ${x} ${842 - top} m ${x + width} ${842 - top} l S`);
    }

    function text(value, x, top, { size = 9, bold = false, color = palette.ink, align = 'left' } = {}) {
        const normalized = printableText(value);
        const metrics = bold ? FONT_METRICS.bold : FONT_METRICS.regular;
        const width = metrics.widthOfTextAtSize(normalized, size);
        const left = align === 'right' ? x - width : align === 'center' ? x - width / 2 : x;
        page.push(`${color} rg`, textLine(value, left, 842 - top - size, size, bold));
    }

    function multiline(value, x, top, width, options = {}) {
        const size = options.size || 9;
        const leading = options.leading || size + 4;
        const lines = wrapText(value, width, size, options.bold === true);
        for (const [index, line] of lines.entries()) text(line, x, top + index * leading, options);
        return lines.length * leading;
    }

    function header(first) {
        if (invoice.preview_document === true) {
            rectangle(474, 14, 85, 16, palette.pale);
            text('SPECIMEN', 516.5, 17.5, { size: 8, bold: true, color: palette.fuchsia, align: 'center' });
        }
        text('AUTO-ÉCOLE', 36, first ? 35 : 27, { size: first ? 8.5 : 8, bold: true, color: palette.muted });
        text('BRETEUIL', 36, first ? 46 : 38, { size: first ? 25 : 18, bold: true, color: palette.fuchsia });
        if (first) {
            let size = 27;
            while (size > 14 && FONT_METRICS.bold.widthOfTextAtSize(document.title, size) > 335) size--;
            text(document.title, 559, 38, { size, bold: true, align: 'right' });
            const statusWidth = Math.min(335, FONT_METRICS.bold.widthOfTextAtSize(status, 8) + 22);
            rectangle(559 - statusWidth, 74, statusWidth, 19, palette.pale);
            text(status, 548, 79, { size: 8, bold: true, align: 'right', color: palette.fuchsia });
            rule(106, 36, 523, palette.fuchsia, 1.5);
            cursor = 124;
        } else {
            text(document.title, 559, 31, { size: 12, bold: true, align: 'right' });
            text(number, 559, 49, { size: 8.5, align: 'right', color: palette.muted });
            rule(77, 36, 523, palette.fuchsia, 1);
            cursor = 94;
        }
    }

    function newPage() {
        page = [];
        pages.push(page);
        header(false);
    }

    function ensureSpace(height) {
        if (cursor + height > bottom) newPage();
    }

    function paragraph(value, { size = 9, bold = false, color = palette.ink, gap = 7, indent = 36, width = 523 } = {}) {
        const leading = size + 4;
        for (const line of wrapText(value, width, size, bold)) {
            ensureSpace(leading);
            text(line, indent, cursor, { size, bold, color });
            cursor += leading;
        }
        cursor += gap;
    }

    function heading(value) {
        ensureSpace(45);
        text(value, 36, cursor, { size: 9, bold: true, color: palette.fuchsia });
        cursor += 21;
    }

    header(true);
    const referenceHeight = Math.max(41, wrapText(number, 196, 10.5, true).length * 14 + 19);
    rectangle(36, cursor, 523, referenceHeight, palette.light);
    text('RÉFÉRENCE', 48, cursor + 10, { size: 7.5, bold: true, color: palette.muted });
    multiline(number, 48, cursor + 23, 196, { size: 10.5, bold: true, leading: 14 });
    text("Date d'émission", 278, cursor + 10, { size: 7.5, color: palette.muted });
    text(dateFr(source.issued_at || source.created_at), 278, cursor + 23, { size: 10, bold: true });
    text('Date de paiement', 420, cursor + 10, { size: 7.5, color: palette.muted });
    text(dateFr(source.payment_date), 420, cursor + 23, { size: 10, bold: true });
    cursor += referenceHeight + 22;

    const sellerRows = [
        { value: issuer.legal_name || 'Émetteur non renseigné', bold: true, size: 10 },
        { value: `${issuer.legal_form || ''} au capital de ${issuer.share_capital || 'non renseigné'}` },
        { value: issuer.full_address || 'Adresse émetteur non renseignée' },
        { value: [issuer.phone, issuer.email].filter(Boolean).join(' - ') },
        { value: `SIREN ${issuer.siren || 'non renseigné'}` },
        { value: `SIRET ${issuer.siret || 'non renseigné'}` },
        { value: issuer.rcs || 'RCS non renseigné' },
        { value: `TVA ${issuer.vat_number || 'non renseignée'}` },
        { value: `Agrément auto-école : ${issuer.approval_number || 'non renseigné'}` }
    ];
    const buyerRows = [{ value: client.name, bold: true, size: 11 }];
    if (client.contact_name) buyerRows.push({ value: `À l’attention de ${client.contact_name}` });
    if (!client.address_opposed) {
        buyerRows.push({ value: client.address || 'Adresse du client non renseignée' });
        const locality = [client.postal_code, client.city].filter(Boolean).join(' ');
        if (locality && (source.invoice_kind !== 'organization_invoice' || !client.address.trim().toLowerCase().endsWith(locality.toLowerCase()))) {
            buyerRows.push({ value: locality });
        }
    }
    if (client.email) buyerRows.push({ value: client.email });
    if (client.phone) buyerRows.push({ value: client.phone });
    if (client.siren) buyerRows.push({ value: `SIREN client : ${client.siren}` });
    if (client.vat_number) buyerRows.push({ value: `TVA client : ${client.vat_number}` });
    if (source.purchase_order_number) buyerRows.push({ value: `Bon de commande : ${source.purchase_order_number}` });
    if (source.invoice_kind === 'organization_invoice' && source.student?.name) {
        buyerRows.push({ value: `Bénéficiaire de la formation : ${source.student.name}` });
    }
    const partyHeight = rows => rows.reduce((height, row) => height + wrapText(row.value, 223, row.size || 8.5, row.bold === true).length * 12 + 3, 29);
    const partiesHeight = Math.max(partyHeight(sellerRows), partyHeight(buyerRows));
    if (partiesHeight > bottom - cursor) newPage();
    rectangle(310, cursor, 249, partiesHeight, palette.light);
    function party(label, rows, x) {
        text(label, x, cursor + 9, { size: 7.5, bold: true, color: palette.fuchsia });
        let top = cursor + 27;
        for (const row of rows) top += multiline(row.value, x, top, 223, { size: row.size || 8.5, bold: row.bold === true, leading: 12 }) + 3;
    }
    party('ÉMETTEUR', sellerRows, 36);
    party(client.business ? 'CLIENT PROFESSIONNEL' : 'FACTURÉ À', buyerRows, 323);
    cursor += partiesHeight + 22;

    const serviceDates = [];
    if (source.service_date) serviceDates.push(`Date de prestation : ${dateFr(source.service_date)}`);
    if (source.service_period_start || source.service_period_end) serviceDates.push(`Période de prestation : ${dateFr(source.service_period_start)} au ${dateFr(source.service_period_end)}`);
    if (source.due_date) serviceDates.push(`Date d'échéance : ${dateFr(source.due_date)}`);
    if (!invoice.issuance_snapshot) serviceDates.push('Reproduction depuis le dossier historique.');
    for (const detail of serviceDates) paragraph(detail, { size: 8, color: palette.muted, gap: 5 });

    function tableHeader() {
        ensureSpace(58);
        rectangle(36, cursor, 523, 27, palette.light);
        text('DÉSIGNATION', 48, cursor + 9, { size: 7.5, bold: true, color: palette.muted });
        text('QTÉ', 307, cursor + 9, { size: 7.5, bold: true, color: palette.muted, align: 'center' });
        text('P.U. HT', 398, cursor + 9, { size: 7.5, bold: true, color: palette.muted, align: 'right' });
        text('TVA', 436, cursor + 9, { size: 7.5, bold: true, color: palette.muted, align: 'center' });
        text(document.creditNeedsReview ? 'PRIX DES COURS' : 'TOTAL TTC', 547, cursor + 9, { size: 7.5, bold: true, color: palette.muted, align: 'right' });
        cursor += 27;
    }
    tableHeader();
    for (const [index, line] of document.lines.entries()) {
        const description = wrapText(line.description, 232, 9.5, true);
        const discount = line.discountHt != null && line.discountHt !== 0 ? `Remise HT : ${money(line.discountHt)}` : '';
        const fullHeight = Math.max(48, description.length * 13 + 19 + (discount ? 14 : 0));
        // A normal designation and its figures stay on the same page. Only a
        // single row taller than an entire fresh table page may be continued.
        if (fullHeight > bottom - cursor && fullHeight <= bottom - 94 - 27) {
            newPage();
            tableHeader();
        }
        let offset = 0;
        while (offset < description.length || offset === 0) {
            if (bottom - cursor < 57) { newPage(); tableHeader(); }
            const remainingLines = description.length - offset;
            const remainingHeight = Math.max(48, remainingLines * 13 + 19 + (discount ? 14 : 0));
            const availableLines = remainingHeight <= bottom - cursor ? remainingLines
                : Math.max(1, Math.floor((bottom - cursor - 19 - (discount ? 14 : 0)) / 13));
            const segment = description.slice(offset, offset + availableLines);
            const lastSegment = offset + segment.length >= description.length;
            const rowHeight = Math.max(48, segment.length * 13 + 19 + (lastSegment && discount ? 14 : 0));
            rectangle(36, cursor, 523, rowHeight, index % 2 ? palette.light : palette.white);
            for (const [lineIndex, value] of segment.entries()) text(value, 48, cursor + 12 + lineIndex * 13, { size: 9.5, bold: true });
            if (lastSegment && discount) text(discount, 48, cursor + 12 + segment.length * 13, { size: 8, color: palette.muted });
            if (offset === 0) {
                const top = cursor + 15;
                text(line.quantity ?? '-', 307, top, { size: 9, align: 'center' });
                text(money(document.creditNeedsReview ? null : line.unitHt), 398, top, { size: 8.5, align: 'right' });
                text(document.creditNeedsReview || line.rateBps == null ? '-' : `${line.rateBps / 100}%`, 436, top, { size: 8.5, align: 'center' });
                const rowAmount = document.creditNeedsReview && document.lines.length === 1 ? document.purchaseTotal : line.gross;
                text(money(rowAmount), 547, top, { size: 9.5, bold: true, align: 'right' });
            }
            rule(cursor + rowHeight);
            cursor += rowHeight;
            offset += segment.length || 1;
            if (!lastSegment) { newPage(); tableHeader(); }
        }
    }
    cursor += 15;
    const inclusionSpecifiesDuration = document.inclusions.some(value => /cours de conduite de 45 minutes/.test(value));
    if (document.durationLine && !inclusionSpecifiesDuration) paragraph(document.durationLine, { size: 8.5, color: palette.muted });
    if (document.inclusions.length) {
        heading(document.amendment || document.installment ? 'PRESTATIONS DU FORFAIT DE RÉFÉRENCE' : 'PRESTATIONS COMPRISES DANS LE FORFAIT');
        for (const included of document.inclusions) paragraph(`- ${included}`, { size: 8.5, gap: 4, color: palette.muted });
        cursor += 4;
    }

    const method = { cash: 'Espèces', cheque: 'Chèque', virement: 'Virement', stripe: 'Carte bancaire',
        stripe_checkout: 'Carte bancaire', stripe_checkout_parent: 'Carte bancaire',
        stripe_card: 'Carte bancaire', stripe_card_installment: 'Carte bancaire en plusieurs fois',
        stripe_card_and_credit: 'Carte bancaire et crédit du compte', driving_credit: 'Crédit du compte', paypal: 'PayPal',
        oney: 'Oney', free: 'Gratuit', none: 'Non renseigné', contract_review: 'À vérifier', admin: 'Saisie administrative' }[source.payment_method];
    const paymentRows = [
        { value: `${document.paymentEvidenceRequired ? 'Montant à confirmer' : 'Montant encaissé'} : ${money(document.collected)}`, bold: true, size: 11 }
    ];
    const unpaidBusiness = client.business && document.collectionExplicit && document.collected === 0;
    if (!unpaidBusiness || source.payment_method) paymentRows.push({ value: `${unpaidBusiness ? 'Mode de règlement prévu' : 'Mode de paiement'} : ${method || source.payment_method || 'Non renseigné'}` });
    if (source.stripe_payment_intent_id || source.payment_reference) paymentRows.push({ value: `Référence paiement : ${source.stripe_payment_intent_id || source.payment_reference}` });
    if (document.installment) {
        const installment = document.installment;
        paymentRows.push({ value: `Règlement ${installment.number || '?'} / ${installment.count || '?'}`, bold: true });
        if (Number.isSafeInteger(installment.total_cents)) paymentRows.push({ value: `Prix total du forfait : ${money(installment.total_cents)}` });
        if (installment.number === 1 && Number.isSafeInteger(installment.total_cents)
            && installment.total_cents >= document.collected + document.usedCredit
            && !document.paymentEvidenceRequired && !document.creditNeedsReview) {
            paymentRows.push({ value: `Solde du forfait après cet acompte : ${money(installment.total_cents - document.collected - document.usedCredit)}`, bold: true });
        }
    }
    let due = integerCents(source.remaining_due_cents);
    if (due == null && !document.paymentEvidenceRequired && !document.creditNeedsReview) due = Math.max(0, document.gross - document.collected - document.usedCredit);
    if (due != null && document.classicSwitch?.review_required !== true) {
        paymentRows.push({ value: `Reste à payer sur cette facture : ${money(due)}`, bold: true });
    }
    if (document.usedCredit > 0) paymentRows.push({ value: `Avoir utilisé : ${money(document.usedCredit)}` });
    const paymentHeight = paymentRows.reduce((height, row) => height + wrapText(row.value, 245, row.size || 8.5, row.bold === true).length * 13 + 5, 31);
    const totalHeight = document.tax ? 112 : 94;
    const summaryHeight = Math.max(paymentHeight, totalHeight);
    ensureSpace(summaryHeight + 15);
    rectangle(36, cursor, 271, summaryHeight, palette.light);
    text(client.business && document.collectionExplicit ? 'SITUATION À L’ÉMISSION' : 'RÈGLEMENT', 49, cursor + 12, { size: 8, bold: true, color: palette.muted });
    let paymentTop = cursor + 31;
    for (const row of paymentRows) paymentTop += multiline(row.value, 49, paymentTop, 245, { size: row.size || 8.5, bold: row.bold === true, leading: 13 }) + 5;
    const totalsX = 327;
    rectangle(totalsX, cursor, 232, totalHeight, palette.light);
    if (document.tax) {
        text('Total HT', totalsX + 13, cursor + 12, { size: 9 });
        text(money(document.tax.ht), 546, cursor + 12, { size: 9, align: 'right' });
        const vatLabel = document.tax.rateBps == null ? 'TVA' : `TVA ${document.tax.rateBps / 100}%`;
        text(vatLabel, totalsX + 13, cursor + 33, { size: 9 });
        text(money(document.tax.vat), 546, cursor + 33, { size: 9, align: 'right' });
    } else {
        multiline('Ventilation HT / TVA du document à vérifier.', totalsX + 13, cursor + 12, 206, { size: 8.5, color: palette.muted });
    }
    const totalTop = cursor + totalHeight - 55;
    rectangle(totalsX, totalTop, 232, 55, palette.fuchsia);
    text(document.creditNeedsReview ? 'MONTANT ENCAISSÉ' : 'TOTAL TTC', totalsX + 13, totalTop + 10, { size: 8, bold: true, color: palette.white });
    text(money(document.creditNeedsReview ? document.collected : document.gross), 546, totalTop + 25, { size: 21, bold: true, align: 'right', color: palette.white });
    cursor += summaryHeight + 21;
    if (Number.isSafeInteger(source.discount_cents) && source.discount_cents > 0) paragraph(`Remise TTC : ${money(source.discount_cents)}`, { size: 9 });

    for (const advance of source.advance_invoices || []) paragraph(`Acompte : facture ${advance.invoice_number || advance.id || 'référence non renseignée'} du ${dateFr(advance.issued_at || advance.payment_date)} - ${money(integerCents(advance.amount_cents))}`, { size: 8.5, color: palette.muted });
    if (document.amendment) {
        heading('CHANGEMENT DE PACK');
        if (Number.isSafeInteger(source.pack_total_cents)) paragraph(`Prix total du nouveau pack : ${money(source.pack_total_cents)}`);
        if (Number.isSafeInteger(source.prior_paid_cents)) paragraph(`Règlement antérieur pris en compte : ${money(source.prior_paid_cents)}`);
        paragraph(`Complément facturé et encaissé : ${money(document.collected)}`, { bold: true });
        for (const reference of source.supersedes_invoice_ids || []) paragraph(`Facture antérieure : ${reference}`, { size: 8.5, color: palette.muted });
        if (document.issuedCredit > 0) paragraph(`Avoir conservé sur le compte élève : ${money(document.issuedCredit)}`, { bold: true });
    }
    if (document.classicSwitch) {
        const detail = document.classicSwitch;
        heading(detail.review_required === true ? 'RAPPROCHEMENT EN COURS' : 'DÉCOMPTE DU CONTRAT CLASSIQUE');
        paragraph(`Nouveau contrat : ${detail.new_contract_reference}`, { gap: 4 });
        paragraph(`Contrat d’origine : ${detail.original_contract_reference}`, { gap: 4 });
        if (detail.review_required === true) {
            paragraph(`Versement facturé et encaissé : ${money(document.collected)}`, { bold: true, gap: 4 });
            paragraph('Le décompte du forfait est en cours de vérification.', { gap: 4 });
        } else {
            paragraph(`Prix total du forfait TTC : ${money(integerCents(detail.total_cents))}`, { gap: 4 });
            paragraph(`Versements déjà encaissés : ${money(integerCents(detail.prior_paid_cents))}`, { gap: 4 });
            paragraph(`Solde facturé et encaissé : ${money(document.collected)}`, { bold: true, gap: 4 });
            if (Number.isSafeInteger(detail.paid_cents)) paragraph(`Total encaissé pour le forfait : ${money(detail.paid_cents)}`, { gap: 4 });
            for (const invoice of detail.prior_invoices || []) {
                paragraph(`Facture antérieure ${invoice.invoice_number} du ${dateFr(invoice.issued_at || invoice.payment_date)} : ${money(integerCents(invoice.amount_cents))}`,
                    { size: 8.5, color: palette.muted, gap: 4 });
            }
        }
    }
    if (document.creditNeedsReview || document.usedCredit > 0) {
        heading(document.pending ? 'AFFECTATION DES COURS À VÉRIFIER' : 'RÈGLEMENT DES COURS');
        paragraph(`Prix des cours : ${money(document.purchaseTotal)}`);
        if (document.pending) paragraph(`Avoir réservé : ${money(Math.max(0, document.purchaseTotal - document.collected))}`);
        if (document.creditNeedsReview) paragraph('Le traitement fiscal du crédit doit être rapproché du document d’origine.', { size: 8.5, color: palette.muted });
    }
    if (source.payment_terms || source.discount_terms || source.late_payment_terms || source.tax_exemption_reason) {
        ensureSpace(34);
        rule(cursor);
        cursor += 13;
    }
    const paymentConditions = [source.payment_terms, source.discount_terms, client.business && source.late_payment_terms].filter(Boolean);
    if (client.business) {
        if (paymentConditions.length) paragraph(paymentConditions.join(' '), { size: 8.5, color: palette.muted });
    } else {
        for (const condition of paymentConditions) paragraph(condition, { size: 8.5, color: palette.muted });
    }
    if (source.tax_exemption_reason) paragraph(source.tax_exemption_reason, { size: 8.5, color: palette.muted });

    return buildPdf(pages.map((commands, index) => [
        ...commands, `${palette.line} RG 0.6 w 36 53 m 559 53 l S`, `${palette.muted} rg`,
        textLine(`Facture n° ${number}`, 36, 36, 7.5),
        textLine(`Page ${index + 1}/${pages.length}`, 514, 36, 7.5),
        textLine('Auto-École Breteuil - Document généré électroniquement.', 36, 22, 7)
    ].join('\n')));
}

module.exports = { createInvoicePdf, invoiceDocument, invoiceSource, DEFAULT_ISSUER };
