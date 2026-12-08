const { verifySession, getBearerToken } = require('./_lib/auth');
const { response, handleOptions } = require('./_lib/http');
const dashboard = require('./student-dashboard-data');

// Uses the same active-account validation and totals as the student space.
// No caller-supplied student identity, no writes, no free-form database tool.
exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false });
    try { verifySession(getBearerToken(event), ['student']); }
    catch { return response(401, { ok: false, error: 'AUTH_REQUIRED' }); }
    const result = await dashboard.handler({ ...event, queryStringParameters: {} });
    if (result.statusCode !== 200) return response(result.statusCode, { ok: false, error: 'STUDENT_UNAVAILABLE' });
    try {
        const data = JSON.parse(result.body);
        if (!data.ok) throw new Error('UNAVAILABLE');
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        const next = data.sessions.filter(s => ['upcoming', 'booked', 'pending'].includes(s.status) && s.date >= today)
            .sort((a,b) => `${a.date}T${a.start_time}`.localeCompare(`${b.date}T${b.start_time}`))[0];
        return response(200, { ok: true, firstName: data.user.prenom, pack: data.user.forfait,
            unit: data.user.lesson_unit_minutes === 45 ? 'cours de 45 minutes' : 'heures',
            remaining: data.user.lesson_format_needs_review ? null : data.totals.remaining_hours,
            next: next ? { date: next.date, start: next.start_time, end: next.end_time, instructor: next.instructor } : null });
    } catch { return response(503, { ok: false, error: 'STUDENT_UNAVAILABLE' }); }
};
