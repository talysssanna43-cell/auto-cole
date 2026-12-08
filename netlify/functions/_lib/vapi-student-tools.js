const crypto = require('crypto');
const auth = require('./auth');
const { consumeRateLimit } = require('./rate-limit');
const lessonSchedule = require('../../../assets/js/lesson-schedule');
const { isRetiredInstructor } = require('./instructor-visibility');

const OTP_TTL_MS = 10 * 60 * 1000;
const SESSION_TTL_MS = 20 * 60 * 1000;
const IDENTITY_TTL_MS = 10 * 60 * 1000;
const READ_SESSION_TTL_MS = 10 * 60 * 1000;
const MAX_BIRTHDATE_ATTEMPTS = 3;
const MAX_SLOT_RESULTS = 6;
const LEGACY_INSTRUCTORS = new Set(['mylene', 'sammy', 'nail', 'daho']);

function clean(value, max = 254) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, max);
}

function normalizeEmail(value) {
    return clean(value).replace(/^mailto:/i, '').replace(/\s+/g, '').toLowerCase();
}

function escapeLikePattern(value) {
    return String(value || '').replace(/[\\%_]/g, '\\$&');
}

function normalizeName(value) {
    return clean(value, 120).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

function phoneDigits(value) {
    const digits = String(value || '').replace(/\D/g, '');
    if (/^0033[1-9]\d{8}$/.test(digits)) return `0${digits.slice(4)}`;
    if (/^33[1-9]\d{8}$/.test(digits)) return `0${digits.slice(2)}`;
    if (/^[1-9]\d{8}$/.test(digits)) return `0${digits}`;
    if (/^0[1-9]\d{8}$/.test(digits)) return digits;
    return '';
}

function toE164French(value) {
    const digits = phoneDigits(value);
    return /^0[1-9]\d{8}$/.test(digits) ? `+33${digits.slice(1)}` : '';
}

function callIdFrom(message) {
    return clean(message?.call?.id || message?.callId, 160);
}

function callerPhoneFrom(message) {
    const number = message?.customer?.number
        || message?.call?.customer?.number
        || message?.call?.customer?.phoneNumber
        || '';
    // Some carrier-forwarded calls expose the bureau or transfer mobile as
    // caller ID. Neither identifies the person who actually placed the call.
    return ['0491533698', '0606608176'].includes(phoneDigits(number)) ? '' : number;
}

function maskEmail(value) {
    const [local, domain] = normalizeEmail(value).split('@');
    if (!local || !domain) return 'adresse enregistree';
    return `${local.slice(0, 1)}***@${domain}`;
}

function randomCode() {
    return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

function challengeHash(callId, challengeId, code) {
    const secret = auth.getEnv('VAPI_SESSION_SECRET') || auth.getEnv('VAPI_WEBHOOK_SECRET');
    if (!secret) throw new Error('VAPI_TOKEN_SECRET_NOT_CONFIGURED');
    return crypto.createHmac('sha256', secret).update(`vapi-otp:${callId}:${challengeId}:${code}`).digest('hex');
}

function sessionHash(callId, token) {
    const secret = auth.getEnv('VAPI_SESSION_SECRET') || auth.getEnv('VAPI_WEBHOOK_SECRET');
    if (!secret) throw new Error('VAPI_TOKEN_SECRET_NOT_CONFIGURED');
    return crypto.createHmac('sha256', secret).update(`vapi-session:${callId}:${token}`).digest('hex');
}

function identityHash(callId, token) {
    return sessionHash(callId, `identity:${token}`);
}

function readSessionHash(callId, token) {
    return sessionHash(callId, `birthdate-read:${token}`);
}

function officialIdentity(student) {
    return {
        firstName: clean(student.prenom, 80),
        lastName: clean(student.nom, 80),
        fullName: clean(`${student.prenom || ''} ${student.nom || ''}`, 160)
    };
}

function normalizeBirthdate(value) {
    const input = String(value || '').trim();
    const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input);
    const french = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(input);
    if (!iso && !french) return '';
    const [year, month, day] = iso ? iso.slice(1).map(Number) : [Number(french[3]), Number(french[2]), Number(french[1])];
    if (year < 1900 || year > new Date().getUTCFullYear()) return '';
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day || date.getTime() > Date.now()) return '';
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

async function tokenRecord(supabase, hash) {
    const { data, error } = await supabase.from('password_reset_tokens')
        .select('id,user_email,expires_at,used_at').eq('token_hash', hash)
        .is('used_at', null).gt('expires_at', new Date().toISOString()).maybeSingle();
    if (error) throw error;
    return data;
}

async function uniqueStudentByEmail(supabase, email, includeBirthdate = false) {
    const columns = `id,prenom,nom,email,telephone${includeBirthdate ? ',date_nais' : ''}`;
    const rows = await loadEmailCandidates(supabase, normalizeEmail(email), columns);
    const exact = rows.filter((row) => normalizeEmail(row.email) === normalizeEmail(email));
    if (exact.length !== 1) throw new Error('VERIFIED_STUDENT_NOT_UNIQUE');
    return exact[0];
}

async function resolveRecognition(args, message) {
    const callId = callIdFrom(message);
    const token = clean(args.identityToken, 200);
    if (!callId || !token) throw new Error('STUDENT_IDENTITY_REQUIRED');
    const supabase = auth.getSupabaseAdmin();
    const record = await tokenRecord(supabase, identityHash(callId, token));
    if (!record) throw new Error('STUDENT_IDENTITY_REQUIRED');
    return { supabase, record, email: normalizeEmail(record.user_email), callId };
}

// The existing unique token_hash constraint reserves at most three attempts,
// across function instances, calls and renewed recognition tokens.
// The hash contains no readable date of birth and the rows cannot be sessions.
async function reserveBirthdateAttempt(supabase, callId, email) {
    for (let slot = 0; slot < MAX_BIRTHDATE_ATTEMPTS; slot += 1) {
        const { error } = await supabase.from('password_reset_tokens').insert({
            user_email: email,
            token_hash: sessionHash('birthdate-account-budget', `birthdate-attempt:${new Date().toISOString().slice(0, 10)}:${normalizeEmail(email)}:${slot}`),
            expires_at: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(),
            used_at: new Date().toISOString()
        });
        if (!error) return slot + 1;
        if (error.code !== '23505') throw error;
    }
    return 0;
}

function sameStudent(left, right) {
    if (!left || !right) return false;
    if (left.id != null && right.id != null) return String(left.id) === String(right.id);
    const leftEmail = normalizeEmail(left.email);
    const rightEmail = normalizeEmail(right.email);
    return Boolean(leftEmail && rightEmail && leftEmail === rightEmail);
}

function selectStudentMatch(rows, requested = {}) {
    const requestedEmail = normalizeEmail(requested.email);
    const suppliedPhone = clean(requested.telephone || requested.phone, 80);
    const requestedPhone = phoneDigits(suppliedPhone);
    if (suppliedPhone && !requestedPhone) {
        return { student: null, error: 'INVALID_PHONE', recoveryAction: 'CONFIRM_PHONE', retryable: true };
    }
    const emailMatches = requestedEmail
        ? rows.filter((row) => normalizeEmail(row.email) === requestedEmail)
        : [];
    const phoneMatches = /^0[1-9]\d{8}$/.test(requestedPhone)
        ? rows.filter((row) => phoneDigits(row.telephone) === requestedPhone)
        : [];

    if (requestedPhone && !phoneMatches.length) {
        return { student: null, error: 'STUDENT_NOT_FOUND', recoveryAction: 'COLLECT_DECLARED_IDENTITY', retryable: false };
    }

    // Sessions are keyed by email, so even a unique phone cannot safely split
    // distinct accounts that share the same email address.
    if (emailMatches.length > 1) {
        return { student: null, error: 'STUDENT_MATCH_AMBIGUOUS', recoveryAction: 'REQUEST_TEAM_CALLBACK', retryable: false };
    }

    const emailStudent = emailMatches[0] || null;
    if (emailStudent && phoneMatches.length && !phoneMatches.some((row) => sameStudent(row, emailStudent))) {
        return { student: null, error: 'CONTACT_DETAILS_CONFLICT', recoveryAction: 'REQUEST_TEAM_CALLBACK', retryable: false };
    }
    if (phoneMatches.length > 1 && !emailStudent) {
        return { student: null, error: 'STUDENT_MATCH_AMBIGUOUS', recoveryAction: 'ASK_ACCOUNT_EMAIL', retryable: true };
    }

    const phoneStudent = emailStudent && phoneMatches.some((row) => sameStudent(row, emailStudent))
        ? emailStudent
        : phoneMatches.length === 1 ? phoneMatches[0] : null;
    const student = phoneStudent || emailStudent;
    if (!student) return {
        student: null,
        error: 'STUDENT_NOT_FOUND',
        recoveryAction: requestedEmail && !requestedPhone ? 'ASK_ACCOUNT_PHONE' : 'ASK_ACCOUNT_EMAIL',
        retryable: true
    };

    return {
        student,
        error: null,
        matchedBy: phoneStudent && emailStudent ? 'telephone_et_email' : phoneStudent ? 'telephone' : 'email',
        contactMismatch: Boolean(
            (requestedEmail && !emailStudent)
            || (requestedPhone && !phoneStudent)
        )
    };
}

function mergeStudents(...groups) {
    const merged = [];
    for (const row of groups.flat()) {
        if (!row) continue;
        if (!merged.some((candidate) => sameStudent(candidate, row))) merged.push(row);
    }
    return merged;
}

function hasOptionalColumnError(error) {
    return /lesson_unit_minutes|schema cache|column/i.test(String(error?.message || error?.details || ''));
}

async function loadEmailCandidates(supabase, requestedEmail, columns) {
    if (!requestedEmail) return [];
    const { data, error } = await supabase
        .from('users')
        .select(columns)
        .ilike('email', escapeLikePattern(requestedEmail))
        .limit(2);
    if (error) throw error;
    return data || [];
}

async function loadPhoneCandidates(supabase, columns, requestedPhone) {
    const rows = [];
    const pageSize = 1000;
    for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await supabase
            .from('users')
            .select(columns)
            .not('telephone', 'is', null)
            .order('id', { ascending: true })
            .range(offset, offset + pageSize - 1);
        if (error) throw error;
        rows.push(...(data || []).filter((row) => phoneDigits(row.telephone) === requestedPhone));
        if ((data || []).length < pageSize) return rows;
    }
}

async function findStudent(supabase, args, message) {
    const requestedEmail = normalizeEmail(args.email);
    const suppliedPhone = clean(args.telephone || args.phone, 80);
    const explicitPhone = phoneDigits(suppliedPhone);
    if (suppliedPhone && !explicitPhone) {
        return { student: null, error: 'INVALID_PHONE', recoveryAction: 'CONFIRM_PHONE', retryable: true };
    }
    const callerPhone = phoneDigits(callerPhoneFrom(message));
    const requestedPhone = explicitPhone || callerPhone;
    if (!/^0[1-9]\d{8}$/.test(requestedPhone)) {
        return { student: null, error: 'PHONE_REQUIRED', recoveryAction: 'ASK_ACCOUNT_PHONE', retryable: true };
    }

    const columnsWithUnit = 'id,prenom,nom,email,telephone';
    const fallbackColumns = columnsWithUnit;
    let emailCandidates;
    let phoneCandidates;
    try {
        [emailCandidates, phoneCandidates] = await Promise.all([
            loadEmailCandidates(supabase, requestedEmail, columnsWithUnit),
            requestedPhone ? loadPhoneCandidates(supabase, columnsWithUnit, requestedPhone) : Promise.resolve([])
        ]);
    } catch (error) {
        if (!hasOptionalColumnError(error)) throw error;
        [emailCandidates, phoneCandidates] = await Promise.all([
            loadEmailCandidates(supabase, requestedEmail, fallbackColumns),
            requestedPhone ? loadPhoneCandidates(supabase, fallbackColumns, requestedPhone) : Promise.resolve([])
        ]);
    }

    return selectStudentMatch(mergeStudents(emailCandidates, phoneCandidates), {
        email: requestedEmail,
        telephone: requestedPhone
    });
}

async function sendCodeBySms(phone, code) {
    const sid = auth.getEnv('TWILIO_ACCOUNT_SID');
    const token = auth.getEnv('TWILIO_AUTH_TOKEN');
    const from = auth.getEnv('TWILIO_FROM_NUMBER');
    const to = toE164French(phone);
    if (!sid || !token || !from || !to) return false;

    const body = new URLSearchParams({
        To: to,
        From: from,
        Body: `Auto-Ecole Breteuil : votre code de verification Emma est ${code}. Il expire dans 10 minutes.`
    });
    const result = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: 'POST',
        headers: {
            Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
            'Content-Type': 'application/x-www-form-urlencoded'
        },
        body: body.toString()
    });
    if (!result.ok) throw new Error('SMS_PROVIDER_ERROR');
    return true;
}

async function sendCodeByEmail(student, code) {
    const apiKey = auth.getEnv('RESEND_API_KEY');
    const from = auth.getEnv('RESEND_FROM_EMAIL');
    if (!apiKey || !from || !student.email) throw new Error('VERIFICATION_DELIVERY_NOT_CONFIGURED');
    const result = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            from,
            to: student.email,
            subject: 'Votre code de verification Emma',
            html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:auto;color:#202033;line-height:1.6"><h1 style="font-size:22px">Verification de votre dossier</h1><p>Bonjour ${clean(student.prenom, 80)},</p><p>Votre code pour confirmer une demande pendant votre appel avec Auto-Ecole Breteuil est :</p><p style="font-size:32px;font-weight:700;letter-spacing:7px">${code}</p><p>Ce code expire dans 10 minutes. Ne le communiquez que pendant votre appel en cours avec Emma.</p><p>Si vous n'etes pas a l'origine de cette demande, ignorez ce message.</p></div>`
        })
    });
    if (!result.ok) throw new Error('EMAIL_PROVIDER_ERROR');
}

async function identifyStudent(args, message, event) {
    const callId = callIdFrom(message);
    if (!callId) return { ok: false, error: 'CALL_CONTEXT_REQUIRED', message: "La verification n'est disponible que pendant un appel." };
    const contact = phoneDigits(args.telephone || args.phone || callerPhoneFrom(message)) || normalizeEmail(args.email) || 'unknown';
    const rate = await consumeRateLimit(event || { headers: {} }, { scope: 'vapi-student-identify', identifier: contact, limit: 6, windowMs: 30 * 60 * 1000 });
    if (!rate.allowed) return { ok: false, error: 'TOO_MANY_ATTEMPTS', message: "Trop de recherches ont ete effectuees. Recueille la demande precise pour la transmettre a l'equipe." };

    const supabase = auth.getSupabaseAdmin();
    const match = await findStudent(supabase, args, message);
    if (match.error === 'PHONE_REQUIRED') return {
        ok: false, error: match.error, recoveryAction: 'ASK_ACCOUNT_PHONE', retryable: true,
        message: "Le numero de l'appelant n'est pas disponible. Demande le numero enregistre sur le dossier, confirme ses dix chiffres, puis recherche ce numero."
    };
    if (match.error === 'INVALID_PHONE') {
        return {
            ok: false,
            error: match.error,
            recoveryAction: match.recoveryAction,
            retryable: true,
            message: "Le numero dicte n'est pas un numero francais valide. Fais confirmer les dix chiffres par groupes de deux puis rappelle identifier_eleve avec le numero corrige. Ne remplace pas ce numero par celui de l'appelant."
        };
    }
    if (match.error === 'CONTACT_DETAILS_CONFLICT') {
        return {
            ok: false,
            error: match.error,
            recoveryAction: match.recoveryAction,
            retryable: false,
            message: "Le telephone et l'adresse email correspondent a deux dossiers differents. Ne choisis aucun dossier et propose un rappel par l'equipe."
        };
    }
    if (match.error === 'STUDENT_MATCH_AMBIGUOUS') {
        return {
            ok: false,
            error: match.error,
            recoveryAction: match.recoveryAction,
            retryable: match.retryable,
            message: match.recoveryAction === 'ASK_ACCOUNT_EMAIL'
                ? "Ce numero ne suffit pas a identifier un dossier unique. Demande l'adresse email exacte du compte, fais-la epeler si necessaire, puis rappelle identifier_eleve avec cet email et le meme telephone. Ne propose et ne revele aucune identite."
                : "Le dossier ne peut pas etre identifie de facon unique. Ne revele aucune identite et propose un rappel par l'equipe."
        };
    }
    const student = match.student;
    if (!student) {
        return {
            ok: false,
            error: 'STUDENT_NOT_FOUND',
            recoveryAction: 'COLLECT_DECLARED_IDENTITY',
            retryable: false,
            message: "Ce numero n'a pas permis de retrouver un dossier. Demande les nom, prenom, telephone et email declares ainsi que la demande precise afin de transmettre un compte rendu a l'equipe. Ne devine aucun dossier et ne demande pas de date de naissance sans dossier reconnu."
        };
    }

    // Every later operation is keyed by email: do not disclose a name when a
    // unique telephone happens to lead to a duplicated email identity.
    let uniqueStudent;
    try {
        uniqueStudent = await uniqueStudentByEmail(supabase, student.email);
    } catch (error) {
        if (error.message !== 'VERIFIED_STUDENT_NOT_UNIQUE') throw error;
        return { ok: false, error: 'STUDENT_MATCH_AMBIGUOUS', recoveryAction: 'REQUEST_TEAM_CALLBACK', retryable: false,
            message: "Le dossier ne peut pas etre rattache a une identite unique. Ne revele aucune identite et recueille la demande pour l'equipe." };
    }
    const identityToken = `ident_${crypto.randomBytes(32).toString('base64url')}`;
    const { error } = await supabase.from('password_reset_tokens').insert({
        user_email: normalizeEmail(uniqueStudent.email),
        token_hash: identityHash(callId, identityToken),
        expires_at: new Date(Date.now() + IDENTITY_TTL_MS).toISOString()
    });
    if (error) throw error;
    return {
        ok: true, identityToken,
        matchedBy: match.matchedBy, contactMismatch: match.contactMismatch,
        verificationLevel: 'recognized', personalInfoAuthorized: false, expiresInMinutes: 10,
        recoveryAction: 'ASK_DECLARED_NAME_THEN_BIRTHDATE',
        message: "Demande a l'appelant de donner son nom et son prenom, sans proposer une identite du dossier. Si une information personnelle est necessaire, demande sa date de naissance puis appelle verifier_date_naissance. Aucun nom officiel ni information de compte ne peut etre communique avant une verification reussie. Aucun code n'a ete envoye."
    };
}

async function verifyBirthdate(args, message) {
    if (args.identityConfirmed !== true) return {
        ok: false, error: 'IDENTITY_CONFIRMATION_REQUIRED',
        message: "Recueille d'abord le nom et le prenom declares par l'appelant. Ne propose aucune identite issue du dossier."
    };
    const resolved = await resolveRecognition(args, message);
    const { supabase, record, callId, email } = resolved;
    let student;
    try {
        student = await uniqueStudentByEmail(supabase, email, true);
    } catch (error) {
        if (!/date_nais|column|schema cache/i.test(String(error.message || ''))) throw error;
        return { ok: false, error: 'BIRTHDATE_UNAVAILABLE', recoveryAction: 'REQUEST_VERIFICATION_CODE',
            message: "La verification par date de naissance est indisponible. Propose un code au contact enregistre ou une transmission a l'equipe, sans communiquer d'information personnelle." };
    }
    const expected = normalizeBirthdate(student.date_nais);
    if (!expected) return { ok: false, error: 'BIRTHDATE_UNAVAILABLE', recoveryAction: 'REQUEST_VERIFICATION_CODE',
        message: "La verification par date de naissance est indisponible pour ce dossier. Propose un code au contact enregistre ou une transmission a l'equipe, sans communiquer d'information personnelle." };
    const attempt = await reserveBirthdateAttempt(supabase, callId, email);
    if (!attempt) return { ok: false, error: 'TOO_MANY_BIRTHDATE_ATTEMPTS', recoveryAction: 'REQUEST_VERIFICATION_CODE',
        message: "La verification est bloquee apres plusieurs essais. Ne propose aucune date. Propose un code au contact enregistre ou une transmission a l'equipe." };
    const supplied = normalizeBirthdate(args.dateNaissance);
    if (!supplied || supplied !== expected) return {
        ok: false, error: 'IDENTITY_VERIFICATION_FAILED',
        attemptsRemaining: MAX_BIRTHDATE_ATTEMPTS - attempt,
        recoveryAction: attempt < MAX_BIRTHDATE_ATTEMPTS ? 'CONFIRM_BIRTHDATE' : 'REQUEST_VERIFICATION_CODE',
        message: attempt < MAX_BIRTHDATE_ATTEMPTS
            ? "La verification n'a pas abouti. Fais confirmer la date complete, jour, mois et annee. Ne suggere aucune date et ne communique aucune information de compte."
            : "La verification n'a pas abouti et les essais sont epuises. Propose un code au contact enregistre ou une transmission a l'equipe, sans communiquer d'information de compte."
    };
    const { data: consumed, error: consumeError } = await supabase.from('password_reset_tokens')
        .update({ used_at: new Date().toISOString() }).eq('id', record.id).is('used_at', null).select('user_email').maybeSingle();
    if (consumeError) throw consumeError;
    if (!consumed) return { ok: false, error: 'IDENTITY_ALREADY_USED', message: 'Cette verification a deja ete utilisee. Ne la rejoue pas.' };
    const sessionToken = `read_${crypto.randomBytes(32).toString('base64url')}`;
    const { error: sessionError } = await supabase.from('password_reset_tokens').insert({
        user_email: email, token_hash: readSessionHash(callId, sessionToken),
        expires_at: new Date(Date.now() + READ_SESSION_TTL_MS).toISOString()
    });
    if (sessionError) throw sessionError;
    return {
        ok: true, sessionToken, verificationLevel: 'birthdate', permissions: ['read'],
        officialIdentity: officialIdentity(student), expiresInMinutes: 10,
        message: "La date de naissance correspond au dossier confirme. La consultation du solde, du planning et des disponibilites est autorisee pendant cet appel. Une reservation exige encore un code envoye au contact enregistre; appelle demander_code_verification si necessaire. Ne repete ni la date ni les jetons."
    };
}

async function requestVerificationCode(args, message, event) {
    if (args.identityConfirmed !== true) return { ok: false, error: 'IDENTITY_CONFIRMATION_REQUIRED',
        message: "Recueille le nom et le prenom declares avant de demander un code, sans proposer une identite du dossier." };
    const callId = callIdFrom(message);
    const resolved = args.sessionToken ? await authorizeStudent(args, message) : await resolveRecognition(args, message);
    const { supabase, email } = resolved;
    const student = await uniqueStudentByEmail(supabase, email);
    const rate = await consumeRateLimit(event || { headers: {} }, { scope: 'vapi-student-code-send', identifier: callId, limit: 3, windowMs: 30 * 60 * 1000 });
    if (!rate.allowed) return { ok: false, error: 'TOO_MANY_ATTEMPTS', message: "Trop de codes ont ete demandes. Recueille la demande pour l'equipe." };

    const challengeId = crypto.randomBytes(18).toString('base64url');
    const code = randomCode();
    const expiresAt = new Date(Date.now() + OTP_TTL_MS).toISOString();
    const { error } = await supabase.from('password_reset_tokens').insert({
        user_email: normalizeEmail(student.email),
        token_hash: challengeHash(callId, challengeId, code),
        expires_at: expiresAt
    });
    if (error) throw error;

    let channel = 'email';
    try {
        const smsSent = await sendCodeBySms(student.telephone, code);
        if (smsSent) channel = 'SMS';
        else await sendCodeByEmail(student, code);
    } catch (deliveryError) {
        await supabase.from('password_reset_tokens').update({ used_at: new Date().toISOString() }).eq('token_hash', challengeHash(callId, challengeId, code));
        throw deliveryError;
    }

    return {
        ok: true,
        challengeId,
        channel,
        destination: channel === 'SMS' ? 'numero enregistre' : maskEmail(student.email),
        expiresInMinutes: 10,
        message: `Un code a six chiffres a ete envoye par ${channel} au contact enregistre. Demande ce code sans jamais le repeter ensuite.`
    };
}

async function verifyCode(args, message, event) {
    const callId = callIdFrom(message);
    const challengeId = clean(args.challengeId, 100);
    const code = String(args.code || '').replace(/\D/g, '').slice(0, 6);
    if (!callId || !challengeId || !/^\d{6}$/.test(code)) {
        return { ok: false, error: 'INVALID_VERIFICATION', message: 'Le code doit contenir exactement six chiffres.' };
    }
    const rate = await consumeRateLimit(event, { scope: 'vapi-student-verify', identifier: `${callId}:${challengeId}`, limit: 5, windowMs: OTP_TTL_MS });
    if (!rate.allowed) return { ok: false, error: 'TOO_MANY_ATTEMPTS', message: 'Verification bloquee apres trop de tentatives. Propose un rappel.' };

    const supabase = auth.getSupabaseAdmin();
    const now = new Date().toISOString();
    const hash = challengeHash(callId, challengeId, code);
    const { data: challenge, error } = await supabase
        .from('password_reset_tokens')
        .select('id,user_email,expires_at,used_at')
        .eq('token_hash', hash)
        .is('used_at', null)
        .gt('expires_at', now)
        .maybeSingle();
    if (error) throw error;
    if (!challenge) return { ok: false, error: 'CODE_INVALID_OR_EXPIRED', message: 'Le code est incorrect ou expire.' };

    const { data: consumed, error: consumeError } = await supabase
        .from('password_reset_tokens')
        .update({ used_at: now })
        .eq('id', challenge.id)
        .is('used_at', null)
        .select('user_email')
        .maybeSingle();
    if (consumeError) throw consumeError;
    if (!consumed) return { ok: false, error: 'CODE_ALREADY_USED', message: 'Ce code a deja ete utilise.' };

    const verifiedEmail = normalizeEmail(consumed.user_email);
    const { data: verifiedStudents, error: studentError } = await supabase
        .from('users')
        .select('id,prenom,nom,email')
        .ilike('email', escapeLikePattern(verifiedEmail))
        .limit(3);
    if (studentError) throw studentError;
    const exactVerifiedStudents = (verifiedStudents || []).filter((student) => normalizeEmail(student.email) === verifiedEmail);
    if (exactVerifiedStudents.length !== 1) {
        return {
            ok: false,
            error: 'VERIFIED_STUDENT_NOT_UNIQUE',
            message: "Le code est valide mais le dossier ne peut pas etre rattache a une identite unique. Ne revele aucun nom et propose un rappel par l'equipe."
        };
    }
    const verifiedStudent = exactVerifiedStudents[0];

    const sessionToken = crypto.randomBytes(32).toString('base64url');
    const sessionExpiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    const { error: sessionError } = await supabase.from('password_reset_tokens').insert({
        user_email: verifiedEmail,
        token_hash: sessionHash(callId, sessionToken),
        expires_at: sessionExpiresAt
    });
    if (sessionError) throw sessionError;
    return {
        ok: true,
        sessionToken,
        verificationLevel: 'code', permissions: ['read', 'book'],
        officialIdentity: officialIdentity(verifiedStudent),
        expiresInMinutes: 20,
        message: "Identite verifiee. Utilise desormais uniquement le prenom et le nom officiels renvoyes dans officialIdentity, jamais une orthographe entendue pendant l'appel. N'annonce jamais le jeton de session."
    };
}

async function authorizeStudent(args, message, { requireCode = false } = {}) {
    const callId = callIdFrom(message);
    const token = clean(args.sessionToken, 200);
    if (!callId || !token) throw new Error('STUDENT_AUTH_REQUIRED');
    const supabase = auth.getSupabaseAdmin();
    const readOnly = token.startsWith('read_');
    const { data, error } = await supabase
        .from('password_reset_tokens')
        .select('user_email,expires_at,used_at')
        .eq('token_hash', readOnly ? readSessionHash(callId, token) : sessionHash(callId, token))
        .is('used_at', null)
        .gt('expires_at', new Date().toISOString())
        .maybeSingle();
    if (error) throw error;
    if (!data) throw new Error('STUDENT_AUTH_REQUIRED');
    if (requireCode && readOnly) throw new Error('STUDENT_STRONG_AUTH_REQUIRED');
    return { supabase, email: normalizeEmail(data.user_email), verificationLevel: readOnly ? 'birthdate' : 'code' };
}

// This server-only helper supplies trusted contacts to the escalation email,
// never to the public recognition response. User-supplied record IDs are ignored.
async function resolveEscalationIdentity(args, message) {
    let resolved;
    try {
        resolved = args.sessionToken ? await authorizeStudent(args, message) : await resolveRecognition(args, message);
    } catch (error) {
        if (['STUDENT_AUTH_REQUIRED', 'STUDENT_IDENTITY_REQUIRED'].includes(error.message)) return { status: 'declared', officialIdentity: null };
        throw error;
    }
    let student;
    try {
        student = await uniqueStudentByEmail(resolved.supabase, resolved.email);
    } catch (error) {
        if (error.message === 'VERIFIED_STUDENT_NOT_UNIQUE') return { status: 'declared', officialIdentity: null };
        throw error;
    }
    return {
        status: resolved.verificationLevel === 'code' ? 'verified_code' : resolved.verificationLevel === 'birthdate' ? 'verified_birthdate' : 'matched_not_verified',
        officialIdentity: { ...officialIdentity(student), studentId: student.id, email: normalizeEmail(student.email), phone: phoneDigits(student.telephone) }
    };
}

function inferLessonUnitMinutes(user) {
    const explicit = Number(user?.lesson_unit_minutes || 0);
    if (explicit === 45 || explicit === 120) return explicit;
    return String(user?.forfait || '').toLowerCase().startsWith('tarif-') ? 45 : 120;
}

function durationHours(slot) {
    const start = new Date(slot?.start_at);
    const end = new Date(slot?.end_at);
    const hours = (end.getTime() - start.getTime()) / 3600000;
    return Number.isFinite(hours) && hours > 0 ? hours : 0;
}

async function loadStudentState(supabase, email) {
    let { data: user, error } = await supabase
        .from('users')
        .select('id,prenom,nom,email,telephone,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes,transmission_type,active_lesson_contract_id')
        .ilike('email', escapeLikePattern(email))
        .maybeSingle();
    if (error && /lesson_unit_minutes|transmission_type|schema cache|column/i.test(String(error.message || error.details || ''))) {
        const fallback = await supabase
            .from('users')
            .select('id,prenom,nom,email,telephone,forfait,hours_goal,hours_completed_initial')
            .ilike('email', escapeLikePattern(email))
            .maybeSingle();
        user = fallback.data;
        error = fallback.error;
    }
    if (error) throw error;
    if (!user) throw new Error('STUDENT_NOT_FOUND');

    const { data: reservations, error: reservationError } = await supabase
        .from('reservations')
        .select('id,status,lesson_contract_id,slots(id,start_at,end_at,instructor,status)')
        .ilike('email', escapeLikePattern(email))
        .in('status', ['upcoming', 'booked', 'pending', 'done', 'completed']);
    if (reservationError) throw reservationError;
    const lessonUnitMinutes = inferLessonUnitMinutes(user);
    const unitHours = lessonUnitMinutes === 45 ? 0.75 : 1;
    const toUnits = (hours) => Math.max(0, Math.round((Number(hours) || 0) / unitHours));
    const used = (reservations || []).filter(item => (item.lesson_contract_id || null) === (user.active_lesson_contract_id || null))
        .reduce((total, item) => total + toUnits(durationHours(item.slots)), Math.max(Number(user.hours_completed_initial || 0), 0));
    const purchased = Math.max(Number(user.hours_goal || 0), 0);
    return { user, reservations: reservations || [], lessonUnitMinutes, purchased, used, remaining: Math.max(0, purchased - used) };
}

async function consultStudent(args, message) {
    const { supabase, email } = await authorizeStudent(args, message);
    const state = await loadStudentState(supabase, email);
    const now = Date.now();
    const upcoming = state.reservations
        .filter((item) => ['upcoming', 'booked', 'pending'].includes(item.status) && new Date(item.slots?.start_at).getTime() >= now)
        .sort((a, b) => new Date(a.slots.start_at) - new Date(b.slots.start_at))
        .slice(0, 5)
        .map((item) => ({ id: item.id, startAt: item.slots.start_at, endAt: item.slots.end_at, instructor: item.slots.instructor, status: item.status }));
    return {
        ok: true,
        currentDate: dateKeyInParis(new Date()),
        timeZone: 'Europe/Paris',
        student: { firstName: state.user.prenom || '', pack: state.user.forfait || '', transmission: state.user.transmission_type || '' },
        balance: { purchased: state.purchased, used: state.used, remaining: state.remaining, unit: state.lessonUnitMinutes === 45 ? 'cours' : 'heures' },
        upcoming
    };
}

function addMinutes(time, minutes) {
    const [hour, minute] = String(time).split(':').map(Number);
    const total = (hour * 60) + minute + minutes;
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function timeRows(start, end, step) {
    const values = [];
    for (let value = start; value < end; value = addMinutes(value, step)) values.push(value);
    return values;
}

function dateKeyInParis(date) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function parisDate(dateKey, time = '00:00') {
    for (const offset of ['+02:00', '+01:00']) {
        const date = new Date(`${dateKey}T${time}:00${offset}`);
        if (Number.isNaN(date.getTime())) continue;
        const localTime = new Intl.DateTimeFormat('en-GB', {
            timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
        }).format(date);
        if (dateKeyInParis(date) === dateKey && localTime === time) return date;
    }
    return new Date(NaN);
}

function addDateDays(dateKey, days) {
    const date = new Date(`${dateKey}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

function studentTransmission(user) {
    if (['manual', 'auto'].includes(user?.transmission_type)) return user.transmission_type;
    const pack = String(user?.forfait || '').toLowerCase();
    if (pack === 'boite-auto' || pack === 'am' || /(?:^|-)auto(?:-|$)/.test(pack)) return 'auto';
    return '';
}

function supportsTransmission(instructor, transmission) {
    const specialties = Array.isArray(instructor.specialites) ? instructor.specialites : [];
    // Empty legacy profiles do not provide reliable gearbox restrictions.
    if (!transmission || !specialties.length) return true;
    return specialties.includes(transmission);
}

function weekdayInParis(date) {
    const key = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Paris', weekday: 'short' }).format(date);
    return { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[key];
}

function easterSunday(year) {
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31);
    const day = ((h + l - 7 * m + 114) % 31) + 1;
    return new Date(Date.UTC(year, month - 1, day));
}

function frenchHolidayKeys(year) {
    const fixed = ['01-01', '05-01', '05-08', '07-14', '08-15', '11-01', '11-11', '12-25'].map((value) => `${year}-${value}`);
    const easter = easterSunday(year);
    const relative = [1, 39, 50].map((days) => {
        const date = new Date(easter);
        date.setUTCDate(date.getUTCDate() + days);
        return date.toISOString().slice(0, 10);
    });
    return new Set([...fixed, ...relative]);
}

function candidateTimes(instructor, dateKey, lessonUnitMinutes) {
    const name = clean(instructor.prenom, 80);
    const key = normalizeName(name);
    if (isRetiredInstructor(name)) return [];
    const date = parisDate(dateKey);
    const weekday = weekdayInParis(date);
    if (weekday === 0 || frenchHolidayKeys(Number(dateKey.slice(0, 4))).has(dateKey)) return [];

    if (lessonUnitMinutes === 45) {
        if (key === 'nail' && !lessonSchedule.usesCourseSchedule(name, dateKey)) {
            if (weekday < 1 || weekday > 5) return [];
            return [['15:00', '15:45'], ['15:45', '16:30']];
        }
        if (LEGACY_INSTRUCTORS.has(key) && !lessonSchedule.usesCourseSchedule(name, dateKey)) return [];
        return lessonSchedule.courseRanges(instructor, dateKey)
            .filter(({start}) => !lessonSchedule.isDefaultUnavailable(name,dateKey,start))
            .map(({ start, end }) => [start, end]);
    }

    if (!LEGACY_INSTRUCTORS.has(key) || lessonSchedule.usesCourseSchedule(name, dateKey)) return [];
    const starts = ['07:00', '09:00', '11:00', '13:00', '15:00', '17:00'];
    if (key === 'daho') {
        if (date < parisDate('2026-05-01')) return [];
        if (weekday === 1) return [['15:00', '17:00'], ['17:00', '19:00']];
        if (weekday >= 2 && weekday <= 5) return [['17:00', '19:00']];
        if (weekday === 6) return [['07:00', '09:00'], ['09:00', '11:00'], ['11:00', '13:00']];
        return [];
    }
    return starts
        .filter((start) => !(key === 'nail' && (start === '15:00' || start === '17:00')))
        .map((start) => [start, addMinutes(start, 120)]);
}

function withinCustomSchedule(instructor, dateKey, start, end) {
    if (instructor.work_schedule !== 'part_time' || !instructor.custom_schedule) return true;
    const date = parisDate(dateKey);
    const dayNames = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
    const schedule = lessonSchedule.customScheduleForDate(instructor, dateKey)?.[dayNames[weekdayInParis(date)]];
    if (!schedule?.start || !schedule?.end) return false;
    return start >= schedule.start && end <= schedule.end;
}

function overlaps(startAt, endAt, slot) {
    return new Date(slot.start_at).getTime() < endAt.getTime() && new Date(slot.end_at).getTime() > startAt.getTime();
}

async function loadPlanningInstructors(supabase) {
    // As in student-planning-data, the actual future planning identifies the
    // teachers: legacy Nail/Daho schedules may have no row in instructors.
    let { data: profiles, error } = await supabase.from('instructors')
        .select('id,prenom,nom,is_active,visible_to_students,work_schedule,custom_schedule,specialites,extra_ten_minute_breaks')
        .order('prenom', { ascending: true });
    if (error && /work_schedule|custom_schedule|specialites|schema cache|column/i.test(String(error.message || error.details || ''))) {
        const fallback = await supabase.from('instructors')
            .select('id,prenom,nom,is_active,visible_to_students').order('prenom', { ascending: true });
        profiles = fallback.data;
        error = fallback.error;
    }
    if (error) throw error;
    const now = new Date();
    const planningEnd = new Date(now.getTime() + 120 * 86400000);
    const planned = [];
    for (let offset = 0; offset < 3000; offset += 1000) {
        const { data, error: planningError } = await supabase.from('slots')
            .select('instructor,instructor_id,start_at,end_at,status,notes')
            .gte('start_at', now.toISOString()).lte('start_at', planningEnd.toISOString())
            .in('status', ['available', 'booked', 'permis'])
            .order('start_at', { ascending: true }).range(offset, offset + 999);
        if (planningError) throw planningError;
        planned.push(...(data || []));
        if (!data || data.length < 1000) break;
    }
    const names = [...new Set(planned.map((slot) => clean(slot.instructor, 120)).filter(Boolean))];
    for (const profile of profiles || []) {
        if (profile.is_active !== true || profile.visible_to_students === false || !profile.prenom) continue;
        const knownNames = [normalizeName(profile.prenom), normalizeName(`${profile.prenom} ${profile.nom || ''}`)];
        if (names.some(name => knownNames.includes(normalizeName(name)))
            || planned.some(slot => profile.id && slot.instructor_id === profile.id)) continue;
        names.push(clean(profile.prenom, 80));
    }
    return names.flatMap((name) => {
        if (isRetiredInstructor(name)) return [];
        const slots = planned.filter((slot) => normalizeName(slot.instructor) === normalizeName(name));
        const profile = (profiles || []).find((item) => (item.id && slots.some((slot) => slot.instructor_id === item.id))
            || normalizeName(item.prenom) === normalizeName(name)
            || normalizeName(`${item.prenom || ''} ${item.nom || ''}`) === normalizeName(name));
        // A real profile's explicit restrictions remain authoritative.
        if (profile && (profile.is_active === false || profile.visible_to_students === false || isRetiredInstructor(profile.prenom))) return [];
        const givenName = clean(profile?.prenom || name.split(/\s+/)[0], 80);
        return [{
            ...(profile || {}), prenom: givenName, nom: profile?.nom || '', planning_name: name,
            work_schedule: profile?.work_schedule || 'planning',
            // Only known legacy schedules may be generated without a profile.
            // Unknown teachers require an explicitly available stored slot.
            planning_only: !profile && !LEGACY_INSTRUCTORS.has(normalizeName(givenName)),
            observed_available: slots.filter((slot) => slot.status === 'available')
        }];
    });
}

function planningCandidateTimes(instructor, dateKey, lessonUnitMinutes) {
    const futureNail = normalizeName(instructor.prenom)==='nail' && lessonSchedule.usesCourseSchedule(instructor.prenom,dateKey);
    if (!instructor.planning_only && !futureNail) return candidateTimes(instructor, dateKey, lessonUnitMinutes);
    const times = futureNail ? candidateTimes(instructor,dateKey,lessonUnitMinutes) : [];
    for (const slot of instructor.observed_available || []) {
        if (dateKeyInParis(new Date(slot.start_at)) !== dateKey) continue;
        const minutes = durationHours(slot) * 60;
        if (lessonUnitMinutes === 45 ? minutes !== 45 : minutes !== 120) continue;
        const formatter = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
        const start = formatter.format(new Date(slot.start_at)), end = formatter.format(new Date(slot.end_at));
        if (lessonSchedule.usesCourseSchedule(instructor.prenom, dateKey)
            && (lessonUnitMinutes !== 45 || !lessonSchedule.isCourseRange(instructor, start, end, dateKey))) continue;
        if (futureNail && (!String(slot.notes || '').includes('[ADMIN_OPEN]') || start<'13:00')) continue;
        if(times.some(([from,to])=>from===start&&to===end))continue;
        times.push([start, end]);
    }
    return times;
}

async function availableSlotsForState(supabase, state, args, options = {}) {
    const requestedFrom = /^\d{4}-\d{2}-\d{2}$/.test(String(args.dateFrom || '')) ? String(args.dateFrom) : dateKeyInParis(new Date());
    const days = Math.min(Math.max(Number(args.days || 14), 1), 31);
    const rangeStart = parisDate(requestedFrom, '00:00');
    if (Number.isNaN(rangeStart.getTime())) throw new Error('INVALID_SEARCH_DATE');
    const rangeEnd = parisDate(addDateDays(requestedFrom, days));
    const maxResults = options.maxResults || MAX_SLOT_RESULTS;
    const timeFrom = args.timeFrom || '00:00';
    const timeTo = args.timeTo || '23:59';
    if (![timeFrom, timeTo].every((time) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) || timeFrom >= timeTo) {
        throw new Error('INVALID_TIME_WINDOW');
    }

    const instructors = await loadPlanningInstructors(supabase);

    const { data: blocked, error: blockedError } = await supabase
        .from('slots')
        .select('id,start_at,end_at,status,instructor')
        .gte('end_at', rangeStart.toISOString())
        .lte('start_at', rangeEnd.toISOString())
        .in('status', ['booked', 'permis', 'indisponible']);
    if (blockedError) throw blockedError;
    const requestedInstructor = normalizeName(args.instructor);
    const nowPlusLeadTime = Date.now() + (2 * 60 * 60 * 1000);
    const results = [];

    for (let offset = 0; offset < days && results.length < maxResults; offset += 1) {
        const dateKey = addDateDays(requestedFrom, offset);
        for (const instructor of (instructors || [])) {
            if (requestedInstructor && normalizeName(instructor.prenom) !== requestedInstructor && normalizeName(`${instructor.prenom} ${instructor.nom}`) !== requestedInstructor) continue;
            if (!supportsTransmission(instructor, studentTransmission(state.user))) continue;
            for (const [start, end] of planningCandidateTimes(instructor, dateKey, state.lessonUnitMinutes)) {
                if (start < timeFrom || end > timeTo) continue;
                if (!withinCustomSchedule(instructor, dateKey, start, end)) continue;
                const startAt = parisDate(dateKey, start);
                const endAt = parisDate(dateKey, end);
                const requiredUnits = durationHours({ start_at: startAt, end_at: endAt }) / (state.lessonUnitMinutes === 45 ? 0.75 : 1);
                if (requiredUnits > state.remaining) continue;
                if (startAt.getTime() <= nowPlusLeadTime) continue;
                if ((blocked || []).some((slot) => normalizeName(slot.instructor) === normalizeName(instructor.prenom) && overlaps(startAt, endAt, slot))) continue;
                if (state.reservations.some((item) => ['upcoming', 'booked', 'pending'].includes(item.status) && overlaps(startAt, endAt, item.slots))) continue;
                results.push({ startAt: startAt.toISOString(), endAt: endAt.toISOString(), date: dateKey, start, end, instructor: instructor.prenom });
                if (results.length >= maxResults) break;
            }
            if (results.length >= maxResults) break;
        }
    }
    return results;
}

async function searchSlots(args, message) {
    const { supabase, email } = await authorizeStudent(args, message);
    const state = await loadStudentState(supabase, email);
    if (state.remaining <= 0) return { ok: false, error: 'INSUFFICIENT_BALANCE', message: "Aucun cours n'est disponible sur le pack. Propose un rappel par l'equipe." };
    if (state.lessonUnitMinutes === 120 && state.remaining < 2) return { ok: false, error: 'INSUFFICIENT_BALANCE_FOR_SLOT', remaining: state.remaining, unit: 'heures', message: "Le solde ne suffit pas pour les creneaux de deux heures de ce planning. Demande a l'equipe d'organiser le reliquat; ne propose pas un creneau qui sera refuse." };
    const slots = await availableSlotsForState(supabase, state, args);
    return { ok: true, currentDate: dateKeyInParis(new Date()), timeZone: 'Europe/Paris', remaining: state.remaining, unit: state.lessonUnitMinutes === 45 ? 'cours' : 'heures', slots, message: slots.length ? 'Propose au maximum trois de ces creneaux.' : "Aucun creneau compatible n'a ete trouve dans cette periode." };
}

async function bookLesson(args, message) {
    if (args.confirmed !== true) return { ok: false, error: 'EXPLICIT_CONFIRMATION_REQUIRED', message: "Lis le jour, l'heure et le moniteur puis obtiens un oui explicite avant de reserver." };
    const authState = await authorizeStudent(args, message, { requireCode: true });
    const state = await loadStudentState(authState.supabase, authState.email);
    if (![args.startAt, args.endAt].every((value) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(String(value || '')))) {
        return { ok: false, error: 'INVALID_SLOT_DATA', message: 'Utilise les dates ISO exactes renvoyees par rechercher_creneaux.' };
    }
    const requestedStart = new Date(args.startAt);
    const requestedEnd = new Date(args.endAt);
    const instructor = clean(args.instructor, 120);
    if (!instructor || Number.isNaN(requestedStart.getTime()) || Number.isNaN(requestedEnd.getTime())) {
        return { ok: false, error: 'INVALID_SLOT_DATA', message: 'Le creneau est incomplet.' };
    }
    if (requestedStart.getTime() <= Date.now() || requestedEnd.getTime() <= requestedStart.getTime()) {
        return { ok: false, error: 'INVALID_SLOT_DATA', message: 'Le creneau doit etre a venir et avoir une duree positive. Recherche de nouveaux creneaux.' };
    }
    const alreadyBooked = state.reservations.find((item) => ['upcoming', 'booked', 'pending'].includes(item.status)
        && new Date(item.slots?.start_at).getTime() === requestedStart.getTime()
        && new Date(item.slots?.end_at).getTime() === requestedEnd.getTime()
        && normalizeName(item.slots?.instructor) === normalizeName(instructor));
    if (alreadyBooked) {
        return {
            ok: true, alreadyBooked: true, reservationId: alreadyBooked.id,
            slot: { startAt: alreadyBooked.slots.start_at, endAt: alreadyBooked.slots.end_at, instructor: alreadyBooked.slots.instructor },
            remaining: state.remaining, unit: state.lessonUnitMinutes === 45 ? 'cours' : 'heures',
            message: 'Ce creneau figure deja dans le planning de cet eleve. Aucun cours supplementaire n a ete deduit.'
        };
    }
    const dateFrom = dateKeyInParis(requestedStart);
    const available = await availableSlotsForState(authState.supabase, state, { dateFrom, days: 1, instructor }, { maxResults: Number.MAX_SAFE_INTEGER });
    const exact = available.find((slot) => slot.startAt === requestedStart.toISOString() && slot.endAt === requestedEnd.toISOString() && normalizeName(slot.instructor) === normalizeName(instructor));
    if (!exact) return { ok: false, error: 'SLOT_NOT_AVAILABLE', message: "Ce creneau n'est plus disponible. Recherche de nouveaux creneaux." };

    const token = auth.signSession({
        id: state.user.id,
        email: state.user.email,
        prenom: state.user.prenom,
        nom: state.user.nom,
        telephone: state.user.telephone,
        role: 'student'
    });
    const booking = require('../student-book-slot');
    const result = await booking.handler({
        httpMethod: 'POST',
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify({ start_at: exact.startAt, end_at: exact.endAt, instructor: exact.instructor })
    });
    const body = JSON.parse(result.body || '{}');
    if (result.statusCode !== 200 || !body.ok) {
        if (body.error === 'AGENCY_SECOND_INSTALLMENT_NOT_RECEIVED') {
            return {
                ok: false,
                error: body.error,
                message: 'L’agence a marqué le deuxième règlement par chèque ou virement comme non reçu. Invite l’élève à contacter l’auto-école. Attends la confirmation du règlement avant de proposer une réservation.'
            };
        }
        if (body.error === 'CASH_SECOND_INSTALLMENT_OVERDUE') {
            return {
                ok: false,
                error: body.error,
                message: 'La deuxième échéance en espèces est en retard. Invite l’élève à passer à l’agence pour régler le montant restant. Attends l’enregistrement du paiement avant de proposer une réservation.'
            };
        }
        if (body.error === 'STRIPE_SECOND_INSTALLMENT_OVERDUE') {
            return {
                ok: false,
                error: body.error,
                message: 'La deuxième échéance Stripe est en retard. Invite l’élève à la régler ou à contacter l’agence. Attends la confirmation du règlement avant de proposer une réservation.'
            };
        }
        return { ok: false, error: body.error || 'BOOKING_FAILED', message: "La reservation n'a pas abouti. Ne confirme rien et propose d'autres creneaux ou un rappel." };
    }
    let updated = null;
    try {
        updated = await loadStudentState(authState.supabase, authState.email);
    } catch (_) {
        // The booking endpoint already confirmed the committed reservation.
        // A balance refresh failure must never turn that success into a failure.
    }
    return {
        ok: true,
        reservationId: body.reservation_id,
        slot: exact,
        remaining: updated ? updated.remaining : null,
        unit: state.lessonUnitMinutes === 45 ? 'cours' : 'heures',
        balanceRefreshRequired: !updated,
        message: updated
            ? 'Reservation confirmee. Repete une seule fois la date, l heure et le moniteur, puis indique le solde restant.'
            : 'Reservation confirmee, mais le solde n a pas pu etre recharge. Confirme le creneau et consulte a nouveau le solde; ne reserve pas une deuxieme fois.'
    };
}

async function handleStudentTool(name, args, message, event) {
    if (name === 'identifier_eleve') return identifyStudent(args, message, event);
    if (name === 'verifier_date_naissance') return verifyBirthdate(args, message);
    if (name === 'demander_code_verification') return requestVerificationCode(args, message, event);
    if (name === 'verifier_code') return verifyCode(args, message, event);
    if (name === 'consulter_solde_et_planning') return consultStudent(args, message);
    if (name === 'rechercher_creneaux') return searchSlots(args, message);
    if (name === 'reserver_cours') return bookLesson(args, message);
    return null;
}

module.exports = {
    handleStudentTool,
    resolveEscalationIdentity,
    _test: {
        candidateTimes,
        addDateDays,
        availableSlotsForState,
        challengeHash,
        identityHash,
        readSessionHash,
        normalizeBirthdate,
        escapeLikePattern,
        findStudent,
        frenchHolidayKeys,
        normalizeEmail,
        phoneDigits,
        parisDate,
        supportsTransmission,
        selectStudentMatch,
        sessionHash,
        toE164French
    }
};
