'use strict';

const { getSupabaseAdmin, getBearerToken, verifySession, assertSessionActive } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const { email, validEmail, UUID, read } = require('./_lib/partner-portal');

const partnerPageSize = 50;
const retentionMs = 90 * 24 * 60 * 60 * 1000;
const rosterTokenPattern = /^[a-f0-9]{32}$/;
const validRoles = ['student', 'partner', 'admin'];
const errorStatuses = new Map([
    ['AUTH_REQUIRED', 401], ['INVALID_SESSION', 401], ['SESSION_EXPIRED', 401], ['ACCOUNT_DISABLED', 403],
    ['FORBIDDEN', 403], ['NOT_ELIGIBLE', 403], ['INSCRIPTION_PENDING', 403], ['INSCRIPTION_REJECTED', 403],
    ['INVALID_REQUEST', 400], ['INSURER_NOT_FOUND', 404],
    ['INSURER_LIST_CHANGED', 409], ['REQUEST_CONFLICT', 409]
]);

function publicOrganization(row) {
    return { id: row.id, name: row.name };
}

const profileFields = 'id,prenom,nom,email,telephone,date_nais,code_postal,ville';
const isObject = value => Boolean(value && typeof value === 'object' && !Array.isArray(value));
const escapeEmailPattern = value => value.replace(/[\\%_]/g, '\\$&');

async function studentProfile(db, session) {
    const address = email(session.email);
    if (!validEmail(address)) throw new Error('ACCOUNT_DISABLED');
    const query = db.from('users').select(profileFields).is('account_deleted_at', null);
    if (session.profile?.id != null) query.eq('id', session.profile.id);
    const profile = await read(query.ilike('email', escapeEmailPattern(address)).maybeSingle());
    if (!profile || email(profile.email) !== address) throw new Error('ACCOUNT_DISABLED');
    return { ...profile, email: address };
}

async function studentContext(db, session, now) {
    const { id, ...profile } = await studentProfile(db, session);
    const examDate = await read(db.rpc('auto_insurance_passed_exam_date', { p_student_email: profile.email }));
    if (!examDate) return { eligible: false, profile: null, partners: [], last_request: null };
    const [roster, request] = await Promise.all([
        read(db.rpc('auto_insurance_current_roster')),
        read(db.from('auto_insurance_requests').select('id,created_at,auto_insurance_request_partners(organization_id,organization_name)')
            .eq('student_id', String(id)).gt('created_at', new Date(now.getTime() - retentionMs).toISOString())
            .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle())
    ]);
    const lastRequest = request ? { id: request.id, created_at: request.created_at,
        partners: (request.auto_insurance_request_partners || []).map(row => ({ id: row.organization_id, name: row.organization_name })) } : null;
    return { eligible: true, profile, exam_date: examDate, partners: roster.partners,
        partner_roster: roster.partner_roster, last_request: lastRequest };
}

function checkedText(value, limit, required = false) {
    if (value == null && !required) return null;
    if (typeof value !== 'string') throw new Error('INVALID_REQUEST');
    const result = value.trim().replace(/[\r\n]+/g, ' ');
    if (result.length > limit || (required && result.length === 0) || /[\p{Cc}<>]/u.test(result)) throw new Error('INVALID_REQUEST');
    return result || null;
}

function checkedInt(value, min, max, required = true) {
    if (!required && (value == null || value === '')) return null;
    if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) throw new Error('INVALID_REQUEST');
    const result = Number(value);
    if (!Number.isInteger(result) || result < min || result > max) throw new Error('INVALID_REQUEST');
    return result;
}

function checkedOption(value, choices) {
    if (!choices.includes(value)) throw new Error('INVALID_REQUEST');
    return value;
}

function checkedDate(value, latest) {
    if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(value) || value < '1900-01-01' || value > latest) throw new Error('INVALID_REQUEST');
    const date = new Date(`${value}T00:00:00Z`);
    if (!Number.isFinite(date.valueOf()) || date.toISOString().slice(0, 10) !== value) throw new Error('INVALID_REQUEST');
    return value;
}

function checkedBonus(value, previouslyInsured) {
    if (!previouslyInsured || value == null || value === '') return null;
    const text = String(value).replace(',', '.');
    const result = Number(text);
    if (!/^\d(?:\.\d{1,2})?$/.test(text) || result < 0.5 || result > 3.5) throw new Error('INVALID_REQUEST');
    return result;
}

function checkedRosterSnapshot(body) {
    if (!isObject(body.partner_names) || typeof body.partner_roster !== 'string'
        || !rosterTokenPattern.test(body.partner_roster)) throw new Error('INVALID_REQUEST');
    const names = new Map();
    for (const [id, name] of Object.entries(body.partner_names)) {
        if (!UUID.test(id) || names.has(id.toLowerCase()) || typeof name !== 'string' || name.length < 1 || name.length > 180) {
            throw new Error('INVALID_REQUEST');
        }
        names.set(id.toLowerCase(), name);
    }
    if (!names.size) throw new Error('INVALID_REQUEST');
    return Object.fromEntries(names);
}

function checkedDetails(body, studentEmail, now) {
    const vehicle = body.vehicle;
    if (!isObject(vehicle) || typeof vehicle.previously_insured !== 'boolean') throw new Error('INVALID_REQUEST');
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
    const birthDate = checkedDate(body.birth_date, today);
    const licenseDate = checkedDate(vehicle.license_date, today);
    const postalCode = checkedText(vehicle.postal_code, 5, true);
    if (birthDate >= licenseDate || !/^\d{5}$/.test(postalCode)) throw new Error('INVALID_REQUEST');
    const preferredContact = checkedOption(body.preferred_contact, ['email', 'phone']);
    const telephone = checkedText(body.telephone, 30, preferredContact === 'phone');
    if (telephone && (!/^[0-9+(). -]+$/.test(telephone) || telephone.replace(/\D/g, '').length < 8)) throw new Error('INVALID_REQUEST');
    const registrationNumber = checkedText(vehicle.registration_number, 18)?.toUpperCase() || null;
    if (registrationNumber && !/^[A-Z0-9 -]+$/.test(registrationNumber)) throw new Error('INVALID_REQUEST');
    return {
        first_name: checkedText(body.first_name, 100, true), last_name: checkedText(body.last_name, 100, true),
        email: studentEmail, telephone, birth_date: birthDate, preferred_contact: preferredContact,
        vehicle: {
            make: checkedText(vehicle.make, 70, true), model: checkedText(vehicle.model, 100, true),
            year: checkedInt(vehicle.year, 1900, Number(today.slice(0, 4)) + 1), registration_number: registrationNumber,
            fuel: checkedOption(vehicle.fuel, ['petrol', 'diesel', 'hybrid', 'electric', 'other']),
            annual_km: checkedInt(vehicle.annual_km, 1, 150000), usage: checkedOption(vehicle.usage, ['personal', 'commute', 'professional']),
            parking: checkedOption(vehicle.parking, ['street', 'private', 'garage']),
            postal_code: postalCode, city: checkedText(vehicle.city, 100, true), license_date: licenseDate,
            previously_insured: vehicle.previously_insured, bonus_malus: checkedBonus(vehicle.bonus_malus, vehicle.previously_insured),
            claims_last_36_months: vehicle.previously_insured ? checkedInt(vehicle.claims_last_36_months, 0, 30, false) : null
        }
    };
}

async function submitStudentRequest(db, session, body, now) {
    if (body.action !== 'submit' || body.sharing_consent !== true || typeof body.request_id !== 'string' || !UUID.test(body.request_id)) {
        throw new Error('INVALID_REQUEST');
    }
    const names = checkedRosterSnapshot(body);
    const profile = await studentProfile(db, session);
    const details = checkedDetails(body, profile.email, now);
    return read(db.rpc('submit_auto_insurance_request', {
        p_id: body.request_id.toLowerCase(), p_student_id: String(profile.id), p_student_email: profile.email,
        p_details: details, p_partner_names: names, p_partner_roster: body.partner_roster
    }));
}

async function adminOrganizations(db) {
    const rows = await read(db.from('partner_organizations').select('id,name,is_active,auto_insurance_authorized_at').order('name').order('id'));
    return (rows || []).map(row => ({ ...publicOrganization(row), is_active: row.is_active,
        insurance_enabled: Boolean(row.auto_insurance_authorized_at) }));
}

async function updateInsurer(db, session, body) {
    if (body.action !== 'set_insurer' || typeof body.enabled !== 'boolean'
        || typeof body.organization_id !== 'string' || !UUID.test(body.organization_id)) throw new Error('INVALID_REQUEST');
    const updated = await read(db.rpc('set_auto_insurance_partner', {
        p_organization_id: body.organization_id, p_enabled: body.enabled, p_admin_email: email(session.email)
    }));
    if (!updated) throw new Error('INSURER_NOT_FOUND');
}

function createHandler({ getDb = getSupabaseAdmin, authenticate = verifySession, checkSession = assertSessionActive,
    now = () => new Date(), limit = consumeRateLimit } = {}) {
    return async event => {
        const options = handleOptions(event);
        if (options) return options;
        const method = event.httpMethod;
        if (method !== 'GET' && method !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
        try {
            const session = authenticate(getBearerToken(event), validRoles);
            const db = getDb();
            await checkSession(session, db);
            if (method === 'GET') {
                if (session.app_role === 'student') return response(200, { ok: true, ...await studentContext(db, session, now()) });
                if (session.app_role === 'admin') return response(200, { ok: true, organizations: await adminOrganizations(db) });
                const page = checkedInt(event.queryStringParameters?.page ?? 0, 0, 1000);
                const list = await read(db.rpc('list_auto_insurance_partner_requests', {
                    p_organization_id: session.profile.id, p_organization_email: email(session.email), p_offset: page * partnerPageSize
                }));
                return response(200, { ok: true, ...list });
            }
            if (session.app_role === 'partner') throw new Error('FORBIDDEN');
            const rate = await limit(event, { scope: 'auto-insurance', identifier: session.profile?.id || session.email, limit: 15, windowMs: 3600000 });
            if (!rate.allowed) return response(429, { ok: false, error: 'TOO_MANY_REQUESTS' }, { 'Retry-After': String(rate.retryAfter) });
            const body = event.body?.length <= 512 * 1024 ? parseJsonBody(event) : null;
            if (!isObject(body)) throw new Error('INVALID_REQUEST');
            if (session.app_role === 'admin') {
                await updateInsurer(db, session, body);
                return response(200, { ok: true });
            }
            const request = await submitStudentRequest(db, session, body, now());
            return response(201, { ok: true, request });
        } catch (error) {
            const known = errorStatuses.get(error.message);
            if (!known) console.error('auto-insurance: operation unavailable');
            return response(known || 503, { ok: false, error: known ? error.message : 'TEMPORARILY_UNAVAILABLE' });
        }
    };
}

exports.handler = createHandler();
exports._test = { createHandler };
