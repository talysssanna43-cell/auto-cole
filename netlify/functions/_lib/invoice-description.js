const LABELS = Object.freeze({chill:'Permis Chill',zen:'Permis Chill',premium:'Permis Premium',accelere:'Permis Accéléré',
    aac:'Conduite accompagnée',supervisee:'Conduite supervisée','aac-accelere':'Conduite accompagnée accélérée',
    'supervisee-accelere':'Conduite supervisée accélérée',express:'Permis Express'});

function invoiceDescription(invoice = {}) {
    const id = String(invoice.pack_id || invoice.forfait || '').trim();
    const match = /^tarif-(.+)-(\d+)$/.exec(id);
    const family = match?.[1].replace(/-auto(?=-|$)/, '');
    const knownPack = !!(match && LABELS[family]);
    const minutes = Number(invoice.lesson_unit_minutes);
    const currentUnit = minutes === 45 || (!minutes && knownPack);
    const volume = Number(invoice.hours_purchased) > 0 ? Number(invoice.hours_purchased) : knownPack ? Number(match[2]) : 0;
    let description = String(invoice.description || (id ? `Forfait ${id}` : 'Achat'));
    if (invoice.invoice_kind === 'classic_switch_balance' || invoice.issuance_snapshot?.invoice_kind === 'classic_switch_balance') {
        return { description: invoice.issuance_snapshot?.description || description, durationLine: '', volume: null };
    }
    if (currentUnit && knownPack) {
        const label = `${LABELS[family]} - boîte ${/-auto(?:-|$)/.test(id) ? 'automatique' : 'manuelle'}`;
        description = description.split(id).join(label);
    }
    if (currentUnit && volume > 0) description = description.replace(/(\d+)\s+heure(?:\(s\)|s)?/gi, '$1 cours');
    const driving = currentUnit && volume > 0 && (knownPack || /conduite|cours|forfait|permis/i.test(description));
    return { description, durationLine: driving ? `${volume} cours de conduite de 45 minutes` : '', volume: driving ? volume : null };
}
module.exports = { invoiceDescription };
