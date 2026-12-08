const { TARIF_PACK_PRICES_CENTS } = require('./catalog');
const { PACKS } = require('./pack-change');
const { packCategory } = require('./analytics-metrics');

const FAMILY_LABELS = Object.freeze({
    chill: 'Chill', premium: 'Premium', accelere: 'Accéléré', express: 'Express',
    aac: 'AAC', supervisee: 'Supervisée',
    'aac-accelere': 'AAC Accéléré', 'supervisee-accelere': 'Supervisée Accéléré',
    am: 'Voiture sans permis (AM)', code: 'Code seul',
    lessons: 'Cours à la carte', evaluation: 'Évaluation initiale',
    meeting: 'Rendez-vous pédagogique', accompaniment: 'Accompagnement à l’examen',
    'second-chance': 'Seconde chance', unknown: 'Pack non renseigné'
});
const LEGACY_FAMILIES = Object.freeze({
    chill: 'chill', zen: 'chill', '20h': 'chill',
    'boite-auto': 'chill', 'chill-auto': 'chill', 'zen-auto': 'chill',
    premium: 'premium', accelere: 'accelere', aac: 'aac', supervisee: 'supervisee',
    'aac-auto-accelere': 'aac-accelere', 'supervisee-auto-accelere': 'supervisee-accelere',
    am: 'am', 'heures-conduite': 'lessons', 'heure-conduite': 'lessons',
    'heure-conduite-manual': 'lessons', 'heure-conduite-auto': 'lessons',
    'carte-evaluation': 'evaluation', 'carte-rdv': 'meeting',
    'carte-accompagnement-manual': 'accompaniment', 'carte-accompagnement-auto': 'accompaniment',
    'second-chance': 'second-chance'
});

function recordedVolume(record) {
    const value = Number(record.hours_purchased);
    return Number.isSafeInteger(value) && value > 0 && value <= 1000 ? value : null;
}

function recordedUnit(record) {
    const minutes = Number(record.lesson_unit_minutes);
    if (minutes === 45) return 'courses';
    // In the old contract format the purchased quantity is stored in hours,
    // even when a driving appointment occupied a two-hour slot.
    if (minutes === 60 || minutes === 120) return 'hours';
    return 'unknown';
}

function detail(key, family, category, volume, unit) {
    const transmission = category === 'manual' ? 'BM' : category === 'auto' ? 'BA' : '';
    const quantity = volume === null ? 'Volume non renseigné'
        : unit === 'courses' ? `${volume} cours`
            : unit === 'hours' ? `${volume} h` : `${volume} (unité non renseignée)`;
    return { key, label: [FAMILY_LABELS[family], transmission, quantity].filter(Boolean).join(' · '),
        category, family, volume, unit };
}

function descriptorKey(family, category, volume, unit) {
    const drivingFamily = ['chill', 'premium', 'accelere', 'express', 'aac', 'supervisee',
        'aac-accelere', 'supervisee-accelere'].includes(family);
    if (drivingFamily && ['manual', 'auto'].includes(category) && volume !== null) {
        const base = category === 'manual' ? family
            : /^(aac|supervisee)-accelere$/.test(family) ? family.replace('-accelere', '-auto-accelere')
                : `${family}-auto`;
        const canonicalId = `tarif-${base}-${volume}`;
        return unit === 'courses' ? canonicalId : `legacy:${canonicalId}:${unit}`;
    }
    return `legacy:${category}:${family}:${volume ?? 'unknown'}:${unit}`;
}

function buildPackDetail(record = {}) {
    record = record || {};
    const rawPack = record.pack || record.forfait || record.pack_id || '';
    const pack = String(rawPack).trim().toLowerCase()
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    // Match the existing BA/BM chart classification even for an old or malformed
    // identifier; normalizing its label must not move the registration's total.
    const category = packCategory({ ...record, pack: rawPack });
    const match = pack.match(/^tarif-(.+)-([1-9]\d{0,2})$/);
    if (match) {
        const base = match[1];
        const canonicalBase = base.replace(/^zen(?=-|$)/, 'chill');
        const volume = Number(match[2]);
        const family = canonicalBase.replace(/-auto(?=-|$)/, '');
        const historicalThirty = ['chill', 'zen', 'premium', 'accelere'].includes(base) && volume === 30;
        if (FAMILY_LABELS[family] && (TARIF_PACK_PRICES_CENTS[base]?.[volume] || historicalThirty)) {
            const hasRecordedFormat = record.lesson_unit_minutes != null
                && String(record.lesson_unit_minutes).trim() !== '';
            const unit = hasRecordedFormat ? recordedUnit(record) : 'courses';
            return detail(descriptorKey(family, category, volume, unit), family, category, volume, unit);
        }
    }

    const family = /^code(?:-|$)/.test(pack) ? 'code' : LEGACY_FAMILIES[pack] || 'unknown';
    const volume = recordedVolume(record);
    const unit = recordedUnit(record);
    // Explicit alias metadata joins the equivalent tariff bucket. Hours and
    // unknown units remain distinct; no default pack size changes a purchase.
    return detail(descriptorKey(family, category, volume, unit),
        family, category, volume, unit);
}

function buildPackCatalog() {
    // These are the current selectable packs, including Express without a stay.
    // Old aliases, removed 30-course packs and Express with a stay are excluded.
    const ids = [
        ...Object.entries(PACKS).filter(([id, pack]) => id.startsWith('tarif-') && !pack.legacy)
            .map(([id]) => id),
        ...['express', 'express-auto'].flatMap(base => Object.keys(TARIF_PACK_PRICES_CENTS[base])
            .map(volume => `tarif-${base}-${volume}`))
    ];
    return [...new Set(ids)].map(pack => buildPackDetail({ pack }));
}

module.exports = { buildPackDetail, buildPackCatalog };
