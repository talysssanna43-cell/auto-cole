const { createHash } = require('node:crypto');

const TABLE = 'consecutive_lesson_report_drafts';
const FIELDS = 'revision,draft';
const UNAVAILABLE = { ready: false, draft: null };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const failure = (message, statusCode) => Object.assign(new Error(message), { statusCode });
const missingDrafts = error => ['42P01', 'PGRST205'].includes(error?.code);

function draftScope({ studentId, actorEmail, slots }) {
    const authorEmail = String(actorEmail || '').trim().toLowerCase();
    if (!/^[1-9]\d*$/.test(String(studentId)) || !authorEmail || !Array.isArray(slots) || !slots.length
        || !slots.every(slot => UUID.test(slot.reservation_id) && UUID.test(slot.slot_id))) return null;

    return {
        student_id: studentId,
        author_email: authorEmail,
        group_key: createHash('sha256').update(JSON.stringify(slots.map(slot => [slot.reservation_id, slot.slot_id]))).digest('hex')
    };
}

function normalizeDraft(value) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const { summary, strengths, next_objective: nextObjective, fields } = value;
    if (![summary, strengths, nextObjective].every(text => typeof text === 'string' && text.length <= 1200)
        || !fields || typeof fields !== 'object' || Array.isArray(fields)) return null;
    const entries = Object.entries(fields);
    if (entries.length > 512 || !entries.every(([key, field]) =>
        /^[a-z0-9_:-]{1,140}$/i.test(key) && (typeof field === 'boolean' || typeof field === 'string' && field.length <= 100))) return null;
    return { summary, strengths, next_objective: nextObjective, fields: Object.fromEntries(entries) };
}

function present(row) {
    return row ? { ...row.draft, revision: row.revision } : null;
}

async function loadConsecutiveDraft(db, context) {
    const scope = draftScope(context);
    if (!scope) return UNAVAILABLE;

    const { data, error } = await db.from(TABLE).select(FIELDS).match(scope).maybeSingle();
    if (missingDrafts(error)) return UNAVAILABLE;
    if (error) throw error;
    return { ready: true, groupKey: scope.group_key, draft: present(data) };
}

async function saveConsecutiveDraft(db, context, value, expectedRevision = 0, groupKey) {
    const scope = draftScope(context);
    const draft = normalizeDraft(value);
    if (!scope || !draft || !Number.isInteger(expectedRevision) || expectedRevision < 0 || expectedRevision >= 2147483647) {
        throw failure('INVALID_CONSECUTIVE_DRAFT', 400);
    }
    if (groupKey !== scope.group_key) throw failure('CONSECUTIVE_REPORTS_CHANGED', 409);

    const table = db.from(TABLE);
    const update = { draft, revision: expectedRevision + 1 };
    const mutation = expectedRevision
        ? table.update(update).match(scope).eq('revision', expectedRevision)
        : table.insert({ ...scope, ...update, anchor_reservation_id: context.slots[0].reservation_id });
    const { data, error } = await mutation.select(FIELDS).maybeSingle();
    if (missingDrafts(error)) throw failure('CONSECUTIVE_DRAFTS_UNAVAILABLE', 503);
    if (error?.code === '23505' || !error && !data) throw failure('CONSECUTIVE_DRAFT_CHANGED', 409);
    if (error) throw error;
    return present(data);
}

async function clearConsecutiveDraft(db, context) {
    const scope = draftScope(context);
    if (!scope) return;
    const { error } = await db.from(TABLE).delete().match(scope);
    if (error && !missingDrafts(error)) throw error;
}

module.exports = { loadConsecutiveDraft, saveConsecutiveDraft, clearConsecutiveDraft };
