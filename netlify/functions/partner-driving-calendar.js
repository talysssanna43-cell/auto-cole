'use strict';

const { getSupabaseAdmin, getBearerToken, verifySession, assertSessionActive } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { offers } = require('./_lib/partner-portal');
const { calendarMonth, planDrivingCalendar } = require('./_lib/partner-driving-calendar');

const AUTH_ERRORS = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];

function createHandler({
    getDb = getSupabaseAdmin, authenticate = verifySession, checkSession = assertSessionActive, now = () => new Date()
} = {}) {
    return async event => {
        const options = handleOptions(event);
        if (options) return options;
        if (event.httpMethod !== 'GET') return response(405, {ok: false, error: 'METHOD_NOT_ALLOWED'});
        try {
            const session = authenticate(getBearerToken(event), ['partner']);
            const db = getDb();
            await checkSession(session, db);
            const today = now();
            const { pack_id: packId, month, start, total_courses: totalCourses } = event.queryStringParameters || {};
            const pack = offers().find(offer => offer.id === packId);
            if (month !== undefined) return response(200, {ok: true, days: await calendarMonth(db, pack, month, today)});
            if (!/^\d{1,2}$/.test(totalCourses || '')) throw new Error('INVALID_QUOTE_CALENDAR_COURSES');
            return response(200, {ok: true, plan: await planDrivingCalendar(db, pack, start, Number(totalCourses), today)});
        } catch (error) {
            if (AUTH_ERRORS.includes(error.message)) return response(403, {ok: false, error: 'AUTH_REQUIRED'});
            if (['INVALID_QUOTE_CALENDAR_MONTH', 'INVALID_QUOTE_CALENDAR_PACK', 'INVALID_QUOTE_CALENDAR_COURSES', 'INVALID_QUOTE_TRAINING_DATES'].includes(error.message)) {
                return response(400, {ok: false, error: error.message});
            }
            if (error.message === 'QUOTE_DRIVING_START_UNAVAILABLE') {
                return response(409, {ok: false, error: error.message, next_available_date: error.nextAvailableDate});
            }
            console.error('Partner driving calendar:', error?.cause?.code || error?.code || 'UNAVAILABLE');
            return response(503, {ok: false, error: 'QUOTE_DRIVING_CALENDAR_UNAVAILABLE'});
        }
    };
}

module.exports = { handler: createHandler(), createHandler };
