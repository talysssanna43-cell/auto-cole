const { normalizeAvailabilitySlots } = require('./availability-format');
const lessonSchedule = require('../../../assets/js/lesson-schedule');
const DAYS = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];

function mondayKey(now = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
    const value = (type) => parts.find((part) => part.type === type).value;
    const date = new Date(`${value('year')}-${value('month')}-${value('day')}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
    return date.toISOString().slice(0, 10);
}

function validWeek(key, now = new Date()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(key))) return false;
    const date = new Date(`${key}T00:00:00Z`);
    const first = Date.parse(`${mondayKey(now)}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === key
        && date.getUTCDay() === 1 && date.getTime() >= first && date.getTime() < first + 12 * 7 * 86400000;
}

function weeklySlots(row, profile, now = new Date()) {
    let source = row?.availability_slots || {};
    if (typeof source === 'string') { try { source = JSON.parse(source); } catch { source = {}; } }
    return Object.fromEntries(Object.entries(source.__weeks || {})
        .filter(([week]) => validWeek(week, now))
        .map(([week, slots]) => [week, normalizeAvailabilitySlots(slots, profile, week)]));
}

function cleanWeekSlots(source, profile, week = '') {
    const slots = {};
    for (const day of DAYS) {
        const values = source?.[day];
        if (!Array.isArray(values)) continue;
        slots[day] = [...new Set(values.filter((value) => {
            const match = String(value).match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
            if (!match) return false;
            const [, h, m, eh, em] = match.map(Number);
            const endLimit = week && lessonSchedule.usesPauseSchedule('', week) ? 1200 : 1140;
            return m < 60 && em < 60 && h * 60 + m >= 420 && eh * 60 + em <= endLimit && eh * 60 + em > h * 60 + m;
        }))];
    }
    return normalizeAvailabilitySlots(slots, profile, week);
}

async function hasPassedExam(supabase, email) {
    const { data, error } = await supabase.from('exam_results').select('id')
        .ilike('student_email', email.replace(/[\\%_]/g, '\\$&')).eq('result', 'passed').limit(1);
    if (error) throw error;
    return Boolean(data?.length);
}

async function disablePassedAvailability(supabase, email) {
    const emailPattern = email.replace(/[\\%_]/g, '\\$&');
    const { error } = await supabase.from('student_availability')
        .update({ wants_cancellation_notifications: false, updated_at: new Date().toISOString() }).ilike('user_email', emailPattern);
    if (error) throw error;
    const tickets = await supabase.from('support_tickets').update({ status: 'resolved', resolved_at: new Date().toISOString() })
        .ilike('user_email', emailPattern).eq('category', 'availability').eq('status', 'pending');
    if (tickets.error) throw tickets.error;
}

module.exports = { mondayKey, validWeek, weeklySlots, cleanWeekSlots, hasPassedExam, disablePassedAvailability };
