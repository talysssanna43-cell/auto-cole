function normalizeContractPurchaseSnapshot(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    const snapshot = {
        pack_id: typeof value.pack_id === 'string' ? value.pack_id.trim().slice(0, 100) : '',
        hours_purchased: value.hours_purchased,
        lesson_unit_minutes: value.lesson_unit_minutes,
        transmission_type: value.transmission_type,
        base_amount_cents: value.base_amount_cents,
        total_due_cents: value.total_due_cents,
        installment_fee_cents: value.installment_fee_cents,
        quoted_at: typeof value.quoted_at === 'string' ? value.quoted_at : ''
    };
    if (!snapshot.pack_id || !Number.isInteger(snapshot.hours_purchased) || snapshot.hours_purchased < 0
        || ![45, 120].includes(snapshot.lesson_unit_minutes)
        || !['manual', 'auto', 'none'].includes(snapshot.transmission_type)
        || !['base_amount_cents', 'total_due_cents', 'installment_fee_cents'].every(key => Number.isInteger(snapshot[key]) && snapshot[key] >= 0)
        || snapshot.base_amount_cents + snapshot.installment_fee_cents !== snapshot.total_due_cents
        || !/^\d{4}-\d{2}-\d{2}T/.test(snapshot.quoted_at) || !Number.isFinite(new Date(snapshot.quoted_at).getTime())) return {};
    return snapshot;
}

function buildContractPurchaseSnapshot({ packId, hours, transmission, baseAmountCents, totalDueCents,
    lessonUnitMinutes = 45, quotedAt = new Date().toISOString() }) {
    const snapshot = normalizeContractPurchaseSnapshot({
        pack_id: packId, hours_purchased: hours, lesson_unit_minutes: lessonUnitMinutes, transmission_type: transmission,
        base_amount_cents: baseAmountCents, total_due_cents: totalDueCents,
        installment_fee_cents: totalDueCents - baseAmountCents, quoted_at: quotedAt
    });
    if (!Object.keys(snapshot).length) throw Error('CONTRACT_PURCHASE_SNAPSHOT_INVALID');
    return snapshot;
}

module.exports = { buildContractPurchaseSnapshot, normalizeContractPurchaseSnapshot };
