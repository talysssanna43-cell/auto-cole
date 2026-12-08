'use strict';

const { randomBytes } = require('node:crypto');
const {
    getSupabaseAdmin, getBearerToken, verifySession, assertSessionActive, getEnv, hashPassword, sha256
} = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { consumeRateLimit } = require('./_lib/rate-limit');
const { UUID, email, validEmail, rows, read } = require('./_lib/partner-portal');

const MEMBERS = 'partner_organization_members';
const FIELDS = 'id,organization_id,prenom,nom,email,telephone,status,created_at,invitation_expires_at,activated_at,revoked_at';
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const AUTH_ERRORS = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'ACCOUNT_DISABLED'];
const MISSING_CODES = ['42P01', '42883', 'PGRST202', 'PGRST204', 'PGRST205'];

function publicMember(row, kind = 'member') {
    return {
        id: row.id, kind, prenom: row.prenom, nom: row.nom, email: row.email,
        telephone: row.telephone ?? '', status: row.status,
        created_at: row.created_at ?? null, invitation_expires_at: row.invitation_expires_at ?? null,
        activated_at: row.activated_at ?? null, revoked_at: row.revoked_at ?? null
    };
}

function memberInput(body) {
    const text = (value, max) => {
        if (typeof value !== 'string' || value.length > max || /[\u0000-\u001f\u007f<>]/.test(value)) {
            throw Error('INVALID_PARTNER_MEMBER');
        }
        return value.trim();
    };
    const prenom = text(body.prenom, 100), nom = text(body.nom, 100), address = email(text(body.email, 254));
    const telephone = text(body.telephone ?? '', 30);
    if (!prenom || !nom || !validEmail(address)
        || (telephone && (!/^\+?[\d\s.()\-]+$/.test(telephone) || !/^\d{8,15}$/.test(telephone.replace(/\D/g, ''))))) {
        throw Error('INVALID_PARTNER_MEMBER');
    }
    if (address === email(getEnv('ADMIN_EMAIL'))) throw Error('EMAIL_ALREADY_USED');
    return { prenom, nom, email: address, telephone };
}

function validPassword(value) {
    return typeof value === 'string' && value.length >= 12 && value.length <= 128 && value === value.trim()
        && /[A-Z]/.test(value) && /[a-z]/.test(value) && /\d/.test(value);
}

async function roster(db, organizationId) {
    const organization = await read(db.from('partner_organizations')
        .select('id,prenom,nom,email,telephone,is_active,created_at').eq('id', organizationId).maybeSingle());
    if (!organization) throw Error('PARTNER_ORGANIZATION_NOT_FOUND');
    const members = await rows(() => db.from(MEMBERS).select(FIELDS).eq('organization_id', organization.id)
        .order('created_at', { ascending: false }).order('id'));
    return [
        publicMember({ ...organization, status: organization.is_active ? 'active' : 'revoked' }, 'manager'),
        ...members.map(member => publicMember(member))
    ];
}

async function activate(event, body) {
    if (typeof body.token !== 'string' || !TOKEN.test(body.token)) throw Error('PARTNER_INVITATION_INVALID');
    if (!validPassword(body.password)) throw Error('INVALID_PASSWORD');
    const rate = await consumeRateLimit(event, { scope: 'partner-member-activate', limit: 8, windowMs: 15 * 60 * 1000 });
    if (!rate.allowed) return response(429, { ok: false, error: 'RATE_LIMITED' }, { 'Retry-After': String(rate.retryAfter) });
    const activated = await read(getSupabaseAdmin().rpc('activate_partner_organization_member', {
        p_token_hash: sha256(body.token), p_password_hash: hashPassword(body.password)
    }));
    if (!activated?.id) throw Error('PARTNER_INVITATION_INVALID');
    return response(200, { ok: true });
}

function errorResponse(error) {
    const code = error?.message;
    if (AUTH_ERRORS.includes(code)) return response(403, { ok: false, error: 'AUTH_REQUIRED' });
    if (MISSING_CODES.includes(error?.code)) return response(503, { ok: false, error: 'PARTNER_MEMBERS_MIGRATION_REQUIRED' });
    const errors = {
        FORBIDDEN: 403, INVALID_PARTNER_MEMBER: 400, INVALID_PASSWORD: 400,
        PARTNER_INVITATION_INVALID: 400, PARTNER_ORGANIZATION_NOT_FOUND: 404,
        PARTNER_MEMBER_NOT_FOUND: 404, EMAIL_ALREADY_USED: 409
    };
    if (error?.code === '23505') return response(409, { ok: false, error: 'EMAIL_ALREADY_USED' });
    if (Object.hasOwn(errors, code)) return response(errors[code], { ok: false, error: code });
    return response(503, { ok: false, error: 'PARTNER_MEMBERS_UNAVAILABLE' });
}

exports.handler = async event => {
    const options = handleOptions(event);
    if (options) return options;
    if (!['GET', 'POST'].includes(event.httpMethod)) return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    const body = event.httpMethod === 'POST' && event.body?.length <= 4096 ? parseJsonBody(event) : null;
    try {
        if (event.httpMethod === 'POST' && !body) throw Error('INVALID_PARTNER_MEMBER');
        if (body?.action === 'activate') return await activate(event, body);
        const session = verifySession(getBearerToken(event), ['partner', 'admin']);
        const db = getSupabaseAdmin();
        await assertSessionActive(session, db);
        const canManage = session.app_role === 'partner' && !session.profile?.partner_member_id
            && session.profile?.can_manage_partner_access !== false;
        if (event.httpMethod === 'POST' && !canManage) throw Error('FORBIDDEN');
        const organizationId = session.app_role === 'admin'
            ? event.queryStringParameters?.organization_id : session.profile?.id;
        if (typeof organizationId !== 'string' || !UUID.test(organizationId)) throw Error('INVALID_PARTNER_MEMBER');
        if (event.httpMethod === 'GET') {
            const members = canManage || session.app_role === 'admin' ? await roster(db, organizationId) : [];
            return response(200, { ok: true, can_manage: canManage, members });
        }
        if (body.action === 'invite') {
            const member = memberInput(body);
            const token = randomBytes(32).toString('base64url');
            const invited = await read(db.rpc('invite_partner_organization_member', {
                p_organization_id: organizationId, p_actor: session.email,
                p_prenom: member.prenom, p_nom: member.nom, p_email: member.email,
                p_telephone: member.telephone, p_token_hash: sha256(token)
            }));
            return response(201, { ok: true, member: publicMember(invited), invite_path: '/activation-partenaire.html#' + token });
        }
        if (body.action === 'revoke' && typeof body.member_id === 'string' && UUID.test(body.member_id)) {
            const revoked = await read(db.rpc('revoke_partner_organization_member', {
                p_organization_id: organizationId, p_actor: session.email, p_member_id: body.member_id
            }));
            return response(200, { ok: true, member: publicMember(revoked) });
        }
        throw Error('INVALID_PARTNER_MEMBER');
    } catch (error) {
        return errorResponse(error);
    }
};
