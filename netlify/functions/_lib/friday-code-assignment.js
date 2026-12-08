'use strict';

const { createHmac, timingSafeEqual } = require('node:crypto');
const { getEnv } = require('./auth');
const { dateOnly, parisDate } = require('./vehicle-registry');

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function validFriday(week) {
    return dateOnly(week) && new Date(week + 'T12:00:00Z').getUTCDay() === 5;
}

function sign(id, week) {
    const secret = (getEnv('SUPABASE_JWT_SECRET') || getEnv('APP_SESSION_SECRET'));
    if (secret.length < 32) throw Error('SESSION_SECRET_NOT_CONFIGURED');
    return createHmac('sha256', secret).update(`friday-code-assignment:v1:${id}:${week}`).digest();
}

function assignmentLink(id, week, now = new Date()) {
    if (!uuid.test(id || '') || !validFriday(week) || week < parisDate(now)) return null;
    return `/code-vendredi.html#${id}.${week}.${sign(id, week).toString('base64url')}`;
}

function readAssignmentTicket(ticket, now = new Date()) {
    if (typeof ticket !== 'string' || ticket.length !== 91) return null;
    const [id, week, signature] = ticket.split('.');
    if (!uuid.test(id || '') || !validFriday(week) || week < parisDate(now)
        || !/^[A-Za-z0-9_-]{43}$/.test(signature || '')) return null;
    const supplied = Buffer.from(signature, 'base64url');
    const expected = sign(id, week);
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)
        || supplied.toString('base64url') !== signature) return null;
    return { id, week };
}

module.exports = { assignmentLink, readAssignmentTicket };
