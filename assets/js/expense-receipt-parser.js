(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.ExpenseReceiptParser = factory();
})(typeof globalThis === 'object' ? globalThis : this, function () {
    'use strict';

    const fold = value => value.normalize('NFKD').replace(/\p{M}/gu, '').replace(/[’‘]/g, "'").toLowerCase();
    const totalLabel = /^(?:(?:montant\s+)?total\s+(?:t\.?\s*t\.?\s*c\b\.?|a\s+payer\b|toutes\s+taxes\s+comprises\b)|(?:prix|montant)\s+t\.?\s*t\.?\s*c\b\.?|(?:net|montant)\s+a\s+payer\b|a\s+payer\b)/;
    const money = /^(?:(eur|euros?|€)\s*)?(\d{1,3}(?:[ .]\d{3})+|\d+)(?:([,.])(\d{2}))?\s*(eur|euros?|€)?$/;
    const otherDate = /\b(?:echeance|validite|valable|expiration|naissance|livraison|impression|date\s+limite|date\s+d[' ]edition|a\s+payer\s+avant|periode\s+du)\b/;
    const issuedDate = /^(?:date\s*[:=]|date\s+(?:d[' ]achat|de\s+(?:facture|paiement|transaction)|du\s+ticket)\b|(?:achat|paiement)\s+le\b)/;
    const dateToken = /\b(\d{4})-(\d{2})-(\d{2})\b|\b(\d{1,2})([/.-])(\d{1,2})\5(\d{4}|\d{2})\b/g;
    const referenceLead = /^(?:(?:ticket(?:\s+de\s+caisse)?|facture)\s*(?:n(?:o\.?|[°º])\s*|numero\s+|#\s*|[:=]\s*)|(?:n(?:o\.?|[°º])|numero|ref(?:erence)?\.?)\s*(?:d[e'u]+\s+(?:la\s+)?)?(?:ticket(?:\s+de\s+caisse)?|facture)\b\s*[:=]?\s*)/;
    const fuelLine = /^(?:carburant|gazole|gasoil|diesel|sans\s+plomb|sp\s?(?:95|98)(?:[- ]e10)?|e85)\b/;
    const addressLine = /^\d{1,5}(?:\s*(?:bis|ter))?\s+(?:rue|avenue|av\.?|boulevard|bd\.?|chemin|route|rte\.?|place|impasse|allee|quai)\b|^\d{5}\s+[a-z]/;
    const metadataLine = /^(?:siret|siren|rcs|tva|www\.|https?:|tel\b|telephone\b|fax\b|iban\b|naf\b|client\b|ticket\b|facture\b|duplicata\b|date\b|merci\b|bonjour\b|bienvenue\b)/;

    function unique(values, key = value => value) {
        const found = new Map();
        for (const value of values) {
            if (value && !found.has(key(value))) found.set(key(value), value);
        }
        return found.size === 1 ? found.values().next().value : '';
    }

    function readAmount(value) {
        const match = money.exec(value.trim());
        if (!match) return '';
        const [, leadingCurrency, whole, separator, fraction, trailingCurrency] = match;
        if ((!fraction && !leadingCurrency && !trailingCurrency) || (whole.includes('.') && separator === '.')) return '';
        const cents = Number(whole.replace(/[ .]/g, '')) * 100 + Number(fraction || 0);
        return Number.isSafeInteger(cents) && cents > 0 ? (cents / 100).toFixed(2) : '';
    }

    function totalAmount(lines) {
        if (lines.some(line => /^(?:avoir|note\s+de\s+credit)\b/.test(line.normal))) return '';
        const amounts = [];
        for (const [i, line] of lines.entries()) {
            const match = totalLabel.exec(line.normal);
            if (!match) continue;
            const tail = line.normal.slice(match[0].length).replace(/^[\s:=]+/, '').trim();
            const amount = readAmount(tail || lines[i + 1]?.normal || '');
            if (amount) amounts.push(amount);
        }
        return unique(amounts);
    }

    function calendarDate(year, month, day) {
        if (year < 2000 || year > 2099 || month < 1 || month > 12 || day < 1 || day > 31) return '';
        const date = new Date(Date.UTC(year, month - 1, day));
        if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return '';
        return date.toISOString().slice(0, 10);
    }

    function receiptDate(lines) {
        const labelled = [];
        const all = [];
        for (const line of lines) {
            if (otherDate.test(line.normal) || addressLine.test(line.normal)) continue;
            const ref = referenceLead.exec(line.normal);
            const dateText = ref ? line.normal.slice(ref[0].length).replace(/^\S+/, '') : line.normal;
            for (const match of dateText.matchAll(dateToken)) {
                const [, isoYear, isoMonth, isoDay, frenchDay, , frenchMonth, frenchYear] = match;
                const year = isoYear || (frenchYear.length === 2 ? `20${frenchYear}` : frenchYear);
                const value = calendarDate(Number(year), Number(isoMonth || frenchMonth), Number(isoDay || frenchDay));
                if (!value) continue;
                all.push(value);
                if (issuedDate.test(line.normal)) labelled.push(value);
            }
        }
        return unique(labelled.length ? labelled : all);
    }

    function receiptReference(lines) {
        return unique(lines.map(({ normal, original }) => {
            const lead = referenceLead.exec(normal);
            if (!lead) return '';
            const match = /^\s*[:=]?\s*([\p{L}0-9][\p{L}0-9./_-]{1,39})(?=\s|$)/u.exec(original.slice(lead[0].length));
            const value = match?.[1] || '';
            if (!/\d/.test(value) || /^\d{4}-\d{2}-\d{2}$|^\d{1,2}([/.-])\d{1,2}\1\d{2,4}$/.test(value)) return '';
            return value;
        }), fold);
    }

    function namedText(value) {
        const normal = fold(value);
        if (value.length < 3 || value.length > 80 || !/\p{L}{2}/u.test(value) || metadataLine.test(normal) || addressLine.test(normal)) return '';
        if (/(?:https?:\/\/|www\.|@|\d{9,}|\d[,.]\d{2}\s*€)/.test(normal)) return '';
        return value;
    }

    function supplier(lines) {
        const labelled = lines.map(line => {
            const match = /^(?:fournisseur|commercant|raison\s+sociale|enseigne)\s*[:=]\s*/.exec(line.normal);
            return match ? namedText(line.original.slice(match[0].length)) : '';
        }).filter(Boolean);
        if (labelled.length) return unique(labelled, fold);

        const names = [];
        for (const [i, line] of lines.slice(0, 4).entries()) {
            if (metadataLine.test(line.normal) || addressLine.test(line.normal)) continue;
            const legalName = /\b(?:sas|sasu|sarl|eurl|scop|snc)\b/.test(line.normal);
            const followedByAddress = lines.slice(i + 1, i + 3).some(next => addressLine.test(next.normal));
            if (legalName || followedByAddress) names.push(namedText(line.original));
        }
        return unique(names, fold);
    }

    function receiptLabel(lines, vendor) {
        const labels = lines.map(line => {
            const match = /^(?:objet|libelle|designation)\s*[:=]\s*/.exec(line.normal);
            return match ? namedText(line.original.slice(match[0].length)) : '';
        }).filter(Boolean);
        if (labels.length) return unique(labels, fold);

        const categories = [];
        for (const line of lines) {
            if (line.original === vendor || metadataLine.test(line.normal)) continue;
            if (fuelLine.test(line.normal)) categories.push('Carburant');
            if (/^(?:peage|autoroute\s+peage)\b/.test(line.normal)) categories.push('Péage');
            if (/^(?:parking|stationnement)\b/.test(line.normal)) categories.push('Stationnement');
            if (/^(?:lavage|lavage\s+auto)\b/.test(line.normal)) categories.push('Lavage');
        }
        return unique(categories);
    }

    function parse(text) {
        const lines = (typeof text === 'string' ? text.slice(0, 20000) : '')
            .split(/\r\n?|\n/).map(value => value.normalize('NFC').replace(/\s+/g, ' ').trim()).filter(Boolean)
            .map(original => ({ original, normal: fold(original) }));
        const vendor = supplier(lines);
        const label = receiptLabel(lines, vendor);
        const fuelQuantity = label === 'Carburant' && lines.some(line => fuelLine.test(line.normal)
            && /\b\d{1,4}(?:[,.]\d{1,3})?\s*(?:l|litres?)\b/.test(line.normal));
        return {
            amount: totalAmount(lines), date: receiptDate(lines), reference: receiptReference(lines), vendor, label,
            ...(fuelQuantity ? { category: 'Vehicules' } : {})
        };
    }

    return { parse };
});
