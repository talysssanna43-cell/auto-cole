'use strict';

const { StandardFontEmbedder } = require('pdf-lib');
const { quoteValidityText, APPROVED_QUOTE_VERSION, validatePartnerExamBundle, validatePartnerAdditionalLessons } = require('./quote-document');
const { durationLabel } = require('./quote-pack-details');

const fonts = [StandardFontEmbedder.for('Helvetica'), StandardFontEmbedder.for('Helvetica-Bold')];
const ink = '0.094 0.094 0.094';
const muted = '0.365 0.365 0.365';
const pink = '0.941176 0 0.470588'; // Breteuil #f00078
const line = '0.88 0.88 0.88';
const wash = '0.969 0.969 0.969';
const margin = 42, width = 511, bottom = 115, pageTop = 724;
const glyphCache = new Map();

function printable(value) {
    return Array.from(String(value ?? '').normalize('NFC').replace(/[\u00a0\u202f]/g, ' ').replace(/\s+/g, ' ').trim())
        .map(char => {
            if (glyphCache.has(char)) return glyphCache.get(char);
            let result = char;
            try { fonts[0].encodeText(char); }
            catch { result = char.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7e]/g, '') || '?'; }
            glyphCache.set(char, result);
            return result;
        }).join('');
}

function literal(value) {
    return '(' + Array.from(fonts[0].encodeText(printable(value)).asBytes()).map(byte => {
        if (byte < 32 || byte > 126) return '\\' + byte.toString(8).padStart(3, '0');
        const char = String.fromCharCode(byte);
        return /[\\()]/.test(char) ? '\\' + char : char;
    }).join('') + ')';
}

function measure(value, size, bold = false) {
    const font = fonts[bold ? 1 : 0];
    return font.encodeTextAsGlyphs(printable(value)).reduce((sum, glyph) => sum + font.widthOfGlyph(glyph.name), 0) * size / 1000;
}

function wrap(value, available, size, bold = false) {
    const result = [];
    let current = '';
    for (const word of printable(value).split(' ').filter(Boolean)) {
        if (measure(current ? current + ' ' + word : word, size, bold) <= available) {
            current = current ? current + ' ' + word : word;
            continue;
        }
        if (current) { result.push(current); current = ''; }
        for (const char of word) {
            if (current && measure(current + char, size, bold) > available) { result.push(current); current = ''; }
            current += char;
        }
    }
    if (current) result.push(current);
    return result;
}

function date(value) {
    return new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(value));
}

function declarationText({number, region}) {
    const formattedNumber = String(number).replace(/\s/g, '').replace(/^(\d{2})(\d{2})(\d{5})(\d{2})$/, '$1 $2 $3 $4');
    return `Déclaration d’activité enregistrée sous le numéro ${formattedNumber} auprès du préfet de région de ${region}`;
}

function buildProfessionalQuotePdf(quote) {
    const details = quote.packDetails;
    const issuer = quote.issuer;
    const approved = quote.documentVersion === APPROVED_QUOTE_VERSION;
    const trainingProgram = approved ? quote.trainingProgram : null;
    const declaration = issuer.trainingDeclaration;
    const lessons = validatePartnerAdditionalLessons(quote.partnerAdditionalLessons);
    const exam = quote.partnerExamBundle === undefined ? null : validatePartnerExamBundle(quote.partnerExamBundle, quote.amountCents, lessons?.amountCents);
    const pages = [];
    let stream = '', y = pageTop, section = '';
    let inTrainingAnnex = false;

    function text(value, x, baseline, size = 9.5, bold = false, color = ink) {
        stream += `${color} rg\nBT /F${bold ? 2 : 1} ${size} Tf ${x.toFixed(2)} ${baseline.toFixed(2)} Td ${literal(value)} Tj ET\n`;
    }
    function right(value, edge, baseline, size, bold, color) {
        text(value, edge - measure(value, size, bold), baseline, size, bold, color);
    }
    function rule(x1, top, x2, color = line, weight = 0.6) {
        stream += `${color} RG ${weight} w ${x1} ${top} m ${x2} ${top} l S\n`;
    }
    function rect(x, top, w, h, color = wash) {
        stream += `${color} rg ${x} ${top - h} ${w} ${h} re f\n`;
    }
    function frame(x, top, w, h) {
        stream += `${line} RG 0.6 w ${x} ${top - h} ${w} ${h} re S\n`;
    }
    function newPage(repeatSection = true) {
        if (stream) pages.push(stream);
        stream = '';
        const continuation = pages.length > 0;
        text('AUTO-ÉCOLE', margin, 803, 8.5, true, muted);
        text('BRETEUIL', margin, 777, 25, true, pink);
        const documentTitle = inTrainingAnnex ? 'ANNEXE · PROGRAMME DE FORMATION' : approved ? 'DEVIS VALIDÉ' : 'ESTIMATION TARIFAIRE';
        right(documentTitle, 553, 803, 10, true, ink);
        right(quote.reference, 553, 784, 8.8, false, muted);
        right((approved ? 'Émis le ' : 'Émise le ') + date(quote.createdAt), 553, 768, 8.8, false, muted);
        if (quote.preview_document === true) right('SPÉCIMEN · DONNÉES FICTIVES', 553, 750, 7.7, true, pink);
        rule(margin, 739, 553);
        y = pageTop;
        if (continuation) {
            const name = quote.prenom + ' ' + quote.nom;
            text(measure(name, 9.4, true) <= width ? name : 'Détail de votre demande', margin, y, 9.4, true);
            y -= 18;
            if (section && repeatSection) { text(section + ' · suite', margin, y, 10, true, muted); y -= 24; }
        }
    }
    function ensure(height, repeatSection = true) {
        if (y - height >= bottom) return false;
        newPage(repeatSection);
        return true;
    }
    function heading(title, nextHeight = 32, after = 20) {
        ensure(6 + after + nextHeight, false);
        section = title;
        y -= 6;
        rect(margin, y + 9, 3, 14, pink);
        text(title, margin + 11, y, 11, true);
        y -= after;
    }
    function paragraph(value, { size = 9.2, leading = 12.8, gap = 6, color = muted, x = margin, available = width, bold = false, keepTogether = true } = {}) {
        const rows = wrap(value, available, size, bold);
        if (keepTogether && rows.length * leading + gap < pageTop - bottom - 50) ensure(rows.length * leading + gap);
        for (const row of rows) {
            ensure(leading);
            text(row, x, y, size, bold, color);
            y -= leading;
        }
        y -= gap;
    }
    function tick(x, top) {
        stream += `${pink} RG 1.15 w ${x} ${top - 4} m ${x + 2.8} ${top - 7} l ${x + 8.2} ${top - 0.7} l S\n`;
    }

    function signatures() {
        const gutter = 14, cardWidth = (width - gutter) / 2;
        const cards = [
            {title: 'Pour l’organisme de formation', identity: issuer.name, signature: 'Signature'},
            {
                title: quote.buyer.type === 'organization' ? 'Pour l’organisme acheteur' : 'Pour l’acheteur',
                identity: quote.buyer.name,
                signature: 'Signature · Bon pour accord'
            }
        ].map(card => ({...card, rows: wrap(card.identity, cardWidth - 28, 10, true)}));
        const extraHeight = 12.5 * (Math.max(...cards.map(card => card.rows.length)) - 1);
        const height = 166 + extraHeight;
        heading('Signatures du devis', height);
        cards.forEach((card, index) => {
            const x = margin + index * (cardWidth + gutter), left = x + 14, rightEdge = x + cardWidth - 14;
            frame(x, y, cardWidth, height);
            text(card.title, left, y - 20, 9.2, true, muted);
            card.rows.forEach((row, i) => text(row, left, y - 36 - i * 12.5, 10, true));

            const fieldsY = y - 46 - extraHeight;
            text('Nom et qualité du signataire', left, fieldsY - 8, 8.5, false, muted);
            rule(left, fieldsY - 25, rightEdge);
            text('Date', left, fieldsY - 39, 8.5, false, muted);
            rule(left + 25, fieldsY - 40, rightEdge);
            text(card.signature, left, fieldsY - 57, 8.5, false, muted);
            frame(left, fieldsY - 64, cardWidth - 28, 45);
        });
        y -= height;
    }

    function printDrivingDistribution(plan) {
        if (plan?.within_month !== true || !plan.suggested_days?.length) return;
        const weeks = new Map();
        for (const {date: day, courses} of plan.suggested_days) {
            const monday = new Date(day + 'T12:00:00Z');
            monday.setUTCDate(monday.getUTCDate() - (monday.getUTCDay() + 6) % 7);
            const key = monday.toISOString().slice(0, 10);
            if (!weeks.has(key)) weeks.set(key, []);
            weeks.get(key).push(`${date(day)} : ${courses} cours`);
        }
        heading('Répartition prévisionnelle des cours', 34, 16);
        for (const [monday, allocations] of weeks) {
            paragraph(`Semaine du ${date(monday)} : ${allocations.join(' · ')}`);
        }
    }

    function appendTrainingAnnex(program) {
        inTrainingAnnex = true;
        section = '';
        newPage(false);
        paragraph(quote.offerName, {size: 14, leading: 18, gap: 5, bold: true, color: ink});
        heading(quote.drivingCalendar ? 'Calendrier de conduite et durée' : 'Calendrier et durée', 48, 16);
        const total = program.onsite_minutes + program.remote_minutes;
        const remoteRate = new Intl.NumberFormat('fr-FR', {maximumFractionDigits: 2}).format(100 * program.remote_minutes / total);
        paragraph(`Du ${date(program.starts_on)} au ${date(program.ends_on)} · Durée totale : ${durationLabel(total)}`, {bold: true, color: ink});
        paragraph(`En présentiel : ${durationLabel(program.onsite_minutes)} · À distance : ${durationLabel(program.remote_minutes)} (${remoteRate} %)`);
        printDrivingDistribution(quote.drivingPlan);

        for (const [label, value] of [
            ['Objectifs pédagogiques', program.objectives],
            ['Contenu de la formation', program.content],
            ['Moyens pédagogiques et techniques', program.means],
            ['Modalités de réalisation', program.delivery],
            ['Suivi de l’exécution', program.tracking],
            ['Évaluation des acquis', program.assessment],
            ['Modalités de règlement', program.payment_terms]
        ]) {
            const sections = (Array.isArray(value) ? value : [value]).flatMap(part => String(part ?? '').split(/\r?\n/))
                .map(part => part.trim()).filter(Boolean);
            if (!sections.length) continue;
            heading(label, 22, 16);
            for (const part of sections) paragraph(part, {keepTogether: false});
        }
        signatures();
    }

    newPage();

    // The new partner marker distinguishes a requester from a confirmed funder.
    // Unmarked archived snapshots keep the labels used when they were issued.
    const partnerRequest = quote.partnerRequest?.version === 1 && quote.partnerRequest.fundingStatus === 'unconfirmed';
    const leftWidth = 294, rightX = 366, rightWidth = 173;
    const nameRows = wrap(approved ? quote.buyer.name : quote.prenom + ' ' + quote.nom, leftWidth, 12, true);
    const buyerContact = approved ? [quote.buyer.address,quote.buyer.email,quote.buyer.siren ? 'SIREN '+quote.buyer.siren : '',quote.buyer.vat_number ? 'TVA '+quote.buyer.vat_number : ''].filter(Boolean).join(' · ') : quote.email;
    const emailRows = wrap(buyerContact, leftWidth, 9.2);
    const orgRows = wrap(approved ? quote.prenom+' '+quote.nom : quote.organisme, rightWidth, 9.2, true);
    const fundingRows = approved
        ? [...wrap(quote.email,rightWidth,8.8),...wrap(quote.telephone+(quote.age?' · '+quote.age+' ans':''),rightWidth,8.8)]
        : wrap(quote.financement, rightWidth, 8.8);
    const recipientHeight = Math.max(61 + (exam && !approved ? 9 : 0) + (nameRows.length - 1) * 15 + (emailRows.length - 1) * 12.5,
        34 + orgRows.length * 12.5 + fundingRows.length * 12.5) + 5;
    rect(margin, y, width, recipientHeight);
    const recipientTop = y;
    text(approved ? 'ACHETEUR' : partnerRequest ? 'CANDIDAT' : 'DESTINATAIRE', margin + 14, y - 17, 7.8, true, muted);
    let nameY = y - 36;
    for (const row of nameRows) { text(row, margin + 14, nameY, 12, true); nameY -= 15; }
    for (const row of emailRows) { text(row, margin + 14, nameY - 1, 9.2, false, muted); nameY -= 12.5; }
    if (!approved) text(quote.telephone + (quote.age ? ' · ' + quote.age + ' ans' : ''), margin + 14, nameY - 2, 9.2, false, muted);
    text(approved ? 'BÉNÉFICIAIRE' : partnerRequest ? 'ORGANISME DEMANDEUR' : 'FINANCEMENT DÉCLARÉ', rightX, recipientTop - 17, 7.8, true, muted);
    let orgY = recipientTop - 35;
    for (const row of orgRows) { text(row, rightX, orgY, 9.2, true); orgY -= 12.5; }
    for (const row of fundingRows) { text(row, rightX, orgY, 8.8, false, muted); orgY -= 12.5; }
    y = recipientTop - recipientHeight - 19;

    text('FORMATION DEMANDÉE', margin, y, 7.8, true, muted);
    y -= 19;
    const titleRows = wrap(quote.offerName, width, 17, true);
    if (titleRows.length === 2 && measure(titleRows[1], 17, true) < width * 0.28) {
        const first = titleRows[0].split(' '), last = titleRows[1].split(' ');
        while (first.length > 2 && measure(last.join(' '), 17, true) < width * 0.34) last.unshift(first.pop());
        titleRows.splice(0, 2, first.join(' '), last.join(' '));
    }
    for (const row of titleRows) { text(row, margin, y, 17, true); y -= 21; }
    y -= 6;
    if (quote.transmissionLabel !== 'Non applicable' && !/bo[iî]te\s+(automatique|manuelle)/i.test(quote.offerName)) {
        paragraph('Transmission : ' + quote.transmissionLabel, { size: 9.2, leading: 13, gap: 8 });
    }

    const taxes = approved && quote.buyer.type === 'organization';
    const formatTtc = amountCents => (amountCents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
    const groupedCode = Boolean(exam?.preparationCents);
    const items = exam ? [
        groupedCode
            ? ['Forfait de formation · Examen du code inclus', exam.baseCents + exam.preparationCents + exam.theoryCents]
            : [`Forfait de formation · ${exam.codeOption === 'with_code' ? 'avec code' : 'sans code'}`, exam.baseCents],
        ...(lessons ? [[`${lessons.additionalCourses} cours supplémentaire${lessons.additionalCourses > 1 ? 's' : ''} × ${formatTtc(lessons.unitCents)}`, lessons.amountCents]] : []),
        ['Un accompagnement à l’épreuve pratique', exam.accompanimentCents],
        ...(!groupedCode && exam.theoryCents ? [['Un passage de l’épreuve théorique du Code (ETG)', exam.theoryCents]] : [])
    ] : [];
    ensure((taxes ? 101 : 76) + (exam ? 21 + 18 * items.length : 0));
    if (exam) {
        text('DÉTAIL DES PRESTATIONS TTC', margin, y, 9.2, true);
        y -= 18;
        for (const [label, cents] of items) {
            text(label, margin, y, 9.4);
            right(formatTtc(cents), 536, y, 9.4, true, ink);
            rule(margin, y - 6, margin + width);
            y -= 18;
        }
        y -= 3;
    }
    rect(margin, y + 3, width, taxes ? 81 : 56);
    rect(margin, y + 3, 4, taxes ? 81 : 56, pink);
    text(approved || lessons ? 'TOTAL DU DEVIS TTC' : 'TOTAL DU PACK TTC', margin + 17, y - 20, 10, true);
    text('Toutes taxes comprises', margin + 17, y - 37, 8.8, false, muted);
    const money = formatTtc(quote.amountCents);
    right(money, 536, y - 28, 27, true, pink);
    if (taxes) text(`Montant HT : ${(quote.pricing.subtotal_ht_cents/100).toFixed(2).replace('.',',')} €  ·  TVA ${quote.pricing.vat_rate} % : ${(quote.pricing.vat_cents/100).toFixed(2).replace('.',',')} €`,margin+17,y-62,9,false,muted);
    y -= taxes ? 93 : 68;

    // Keep every word of the frozen disclosure; give the promotion sentence its own line.
    const disclosure = quoteValidityText(quote);
    const promotion = disclosure.match(approved ? /Prix et prestations valables jusqu’au .+?\(heure de Paris\)\./ : /Le tarif promotionnel affiché s’applique jusqu’au .+?\(heure de Paris\), sous réserve de disponibilité\./);
    if (promotion) paragraph(promotion[0], { size: 9, leading: 12.3, gap: 5, bold: true, color: pink });
    paragraph(promotion ? disclosure.replace(promotion[0], '').replace(/\s+/g, ' ').trim() : disclosure,
        { size: 8.8, leading: 12.3, gap: 6 });

    heading('Compris dans votre formule');
    for (const item of details.included) {
        const rows = wrap(item, width - 18, 9.4);
        ensure(rows.length * 13 + 3);
        tick(margin + 1, y + 3);
        paragraph(item, { size: 9.4, leading: 13, gap: 3, x: margin + 18, available: width - 18, color: ink });
    }

    if (details.notIncluded.length) {
        heading('Prestations non incluses', 50);
        const columns = details.notIncluded.length === 1 ? 1 : 2;
        const gutter = 12, cardWidth = (width - gutter * (columns - 1)) / columns;
        for (let i = 0; i < details.notIncluded.length; i += columns) {
            const cards = details.notIncluded.slice(i, i + columns).map(item => wrap(item, cardWidth - 24, 8.9));
            const height = Math.max(...cards.map(rows => rows.length * 12.5 + 17));
            ensure(height + 10);
            const top = y + 9;
            cards.forEach((rows, column) => {
                const x = margin + column * (cardWidth + gutter);
                rect(x, top, cardWidth, height);
                let baseline = top - 17;
                for (const row of rows) { text(row, x + 12, baseline, 8.9, false, muted); baseline -= 12.5; }
            });
            y = top - height - 15;
        }
    }

    heading('Modalités de formation', wrap(details.conditions[0] || '', width, 9.2).length * 12.8 + 6);
    for (const condition of details.conditions) paragraph(condition);

    const requestRows = [
        !approved && quote.drivingCalendar && ['Calendrier de conduite', `Du ${date(quote.drivingCalendar.starts_on + 'T12:00:00Z')} au ${date(quote.drivingCalendar.ends_on + 'T12:00:00Z')}`],
        approved && ['Organisme demandeur',quote.organisme],
        quote.organismeAddress && ['Adresse de l’organisme', quote.organismeAddress],
        quote.organismeContact && ['Contact de l’organisme', [quote.organismeContact, quote.organismeEmail, quote.organismeTelephone].filter(Boolean).join(' · ')],
        quote.disponibilite && ['Disponibilités', quote.disponibilite],
        quote.objectif && ['Objectif déclaré', quote.objectif],
        quote.message && ['Précisions transmises', quote.message]
    ].filter(Boolean);
    if (requestRows.length) {
        heading('Informations de votre demande');
        for (const [label, value] of requestRows) {
            const rows = wrap(value, width - 128, 9.2), height = rows.length * 12.8 + 14;
            if (height < pageTop - bottom - 50) ensure(height);
            text(label, margin, y, 8.5, true, muted);
            paragraph(value, { size: 9.2, leading: 12.8, gap: 7, color: ink, x: margin + 128, available: width - 128 });
            rule(margin, y + 3, 553);
            y -= 5;
        }
    }

    if (trainingProgram) appendTrainingAnnex(trainingProgram);
    pages.push(stream);
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [' + pages.map((_, i) => (5 + i * 2) + ' 0 R').join(' ') + '] /Count ' + pages.length + ' >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>'
    ];
    pages.forEach((page, index) => {
        stream = page;
        rule(margin, 101, 553);
        const footer = [
            `${issuer.name} · ${issuer.legalForm} au capital de ${issuer.capital}`,
            `Siège : ${issuer.address}`,
            `SIREN ${issuer.siren} · SIRET ${issuer.siret} · ${issuer.rcs}`,
            `Agrément préfectoral ${issuer.approval} · TVA ${issuer.vat}`,
            ...(declaration ? [declarationText(declaration)] : []),
            `${issuer.phone} · ${issuer.email}`
        ];
        const footerSpacing = declaration ? 10.1 : 11.6;
        footer.forEach((value, row) => text(value, margin, 86 - row * footerSpacing, 7.5, false, muted));
        right(`${index + 1} / ${pages.length}`, 553, 24, 8, true, muted);
        if (quote.preview_document === true) text('SPÉCIMEN · aucune inscription ni aucun paiement', margin, 24, 7.5, true, pink);
        const contentId = 6 + index * 2;
        objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ' + contentId + ' 0 R >>');
        objects.push('<< /Length ' + Buffer.byteLength(stream, 'binary') + ' >>\nstream\n' + stream + 'endstream');
    });
    let pdf = '%PDF-1.4\n';
    const offsets = [0];
    objects.forEach((object, index) => { offsets.push(Buffer.byteLength(pdf, 'binary')); pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n'; });
    const xref = Buffer.byteLength(pdf, 'binary');
    pdf += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
    for (const offset of offsets.slice(1)) pdf += String(offset).padStart(10, '0') + ' 00000 n \n';
    pdf += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF';
    return Buffer.from(pdf, 'binary');
}

module.exports = { buildProfessionalQuotePdf };
