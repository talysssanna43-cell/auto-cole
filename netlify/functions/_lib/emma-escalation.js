const crypto = require('crypto');
const auth = require('./auth');
const mailer = require('./exam-email');
const studentTools = require('./vapi-student-tools');

// Never accept an email destination from a caller, tool arguments or a transcript.
const RECIPIENT = 'breteuilautoecole@gmail.com';
const SUBJECTS = new Set(['inscription', 'tarifs', 'planning', 'cpf', 'reclamation', 'autre']);
const DETAILS = {
    dates: 'Dates demandees', horaires: 'Horaires demandes (Paris)', moniteur: 'Moniteur souhaite',
    coursConcerne: 'Cours concerne', disponibilites: 'Disponibilites', contraintes: 'Contraintes',
    referencePaiementOuDocument: 'Reference paiement/document (sans donnee bancaire)'
};
const MAX_RETRY_AGE_MS = 23 * 60 * 60 * 1000;
const IDENTITY_LABELS = {
    verified_birthdate: 'Dossier retrouve, nom confirme et date de naissance verifiee (lecture seule)',
    verified_code: 'Dossier retrouve et code de verification valide',
    matched_not_verified: 'Dossier retrouve, identite personnelle non verifiee',
    declared: 'Identite declaree par le correspondant, non verifiee'
};

function scalar(value, max = 600) {
    return typeof value === 'string' || typeof value === 'number'
        ? String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, max)
        : '';
}
function email(value) {
    const address = scalar(value, 254).toLowerCase();
    return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(address) && !/\.local$/i.test(address) ? address : '';
}
function phone(value) { return scalar(value, 40).replace(/[^0-9+(). -]/g, ''); }
function escapeHtml(value) {
    return String(value || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function hash(value) { return crypto.createHash('sha256').update(value).digest('hex'); }
function plainObject(value) { return value && typeof value === 'object' && !Array.isArray(value) ? value : {}; }
function asObject(value) {
    if (typeof value !== 'string') return plainObject(value);
    try { return plainObject(JSON.parse(value)); } catch { return {}; }
}

function scrubber(args, message) {
    const blocked = new Set();
    const scan = (input, depth = 0) => {
        if (depth > 5 || !input || typeof input !== 'object') return;
        for (const [key, value] of Object.entries(input)) {
            if (/token|secret|password|mot.?de.?passe|date.?de.?naissance|date.?naissance|birth.?date|dateOfBirth|^dob$|^code$/i.test(key)) {
                if (typeof value === 'string' && value.length >= 4) blocked.add(value);
            } else if (key === 'arguments' || key === 'parameters') scan(asObject(value), depth + 1);
            else if (typeof value === 'object') scan(value, depth + 1);
        }
    };
    scan(args);
    // Only structured tool fields are inspected; transcript and analysis are never copied.
    for (const item of (message?.artifact?.messages || []).slice(0, 500)) {
        if (Array.isArray(item.toolCalls)) for (const call of item.toolCalls) scan(call);
    }
    return (value, max = 600) => {
        let result = scalar(value, max);
        for (const secret of blocked) result = result.split(secret).join('[donnee de verification retiree]');
        return result
            .replace(/\bBearer\s+[^\s]+/gi, '[jeton retire]')
            .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[jeton retire]')
            .replace(/(?:date\s*(?:de\s*)?naissance|ne[eé]?\s+le|birth\s*date|dateOfBirth|\bdob)\s*[:=]?\s*[^\n;,]{1,90}/gi, '[date de naissance non transmise]')
            .replace(/(?:code\s*(?:de\s*)?(?:verification|vérification|securite|sécurité|OTP)|mot\s*de\s*passe|password)\s*[:=]?\s*[^\n;,]{1,90}/gi, '[secret non transmis]')
            .replace(/\b\d{6}\b/g, '[code ou reference sensible retire]');
    };
}

function reportFrom(args, message, resolved = {}) {
    const clean = scrubber(args, message);
    const official = plainObject(resolved.officialIdentity);
    const identityStatus = official.firstName || official.lastName ? resolved.status : 'declared';
    const officialKnown = identityStatus !== 'declared' && Boolean(IDENTITY_LABELS[identityStatus]);
    const fullName = clean(args.nomComplet || args.fullName, 200);
    const identity = {
        status: officialKnown ? identityStatus : 'declared',
        firstName: clean(officialKnown ? official.firstName : args.prenom, 100),
        lastName: clean(officialKnown ? official.lastName : args.nom, 100),
        declaredFullName: officialKnown ? '' : fullName,
        accountEmail: officialKnown ? email(official.email) : '',
        accountPhone: officialKnown ? phone(official.phone) : '',
        declaredEmail: email(args.email),
        declaredPhone: phone(args.telephone || args.phone),
        callerPhone: phone(message?.customer?.number || message?.call?.customer?.number || message?.call?.customer?.phoneNumber)
    };
    const details = plainObject(args.detailsDemande);
    const missing = Array.isArray(args.informationsManquantes)
        ? args.informationsManquantes.slice(0, 12).map((item) => clean(item, 220)).filter(Boolean) : [];
    if (!identity.firstName && !identity.lastName && !identity.declaredFullName) missing.push('Nom et prenom non recueillis');
    if (!identity.accountEmail && !identity.declaredEmail) missing.push('Adresse e-mail de reponse non recueillie');
    if (!identity.accountPhone && !identity.declaredPhone && !identity.callerPhone) missing.push('Numero de telephone non recueilli');
    return {
        identity,
        subject: SUBJECTS.has(args.sujet || args.subject) ? args.sujet || args.subject : 'autre',
        reason: clean(args.motif || args.reason || args.message, 1200),
        requestedOutcome: clean(args.resultatSouhaite, 1000),
        blockage: clean(args.raisonBlocage, 800),
        details: Object.entries(DETAILS).map(([key, label]) => [label, clean(details[key], 500)]).filter(([, value]) => value),
        attempts: Array.isArray(args.actionsTentees) ? args.actionsTentees.slice(0, 8).map((entry) => ({
            action: clean(entry?.action, 250), result: clean(entry?.resultat, 400)
        })).filter((item) => item.action || item.result) : [],
        missing: [...new Set(missing)],
        urgency: ['normale', 'urgente'].includes(args.urgence) ? args.urgence : 'non_precisee',
        urgencyReason: clean(args.motifUrgence, 300),
        replyChannel: ['email', 'telephone', 'aucun'].includes(args.canalReponse) ? args.canalReponse : 'non_precise',
        callbackWindow: clean(args.creneauRappel || args.preferredCallback, 150)
    };
}

function reportLines(report, callId) {
    const i = report.identity;
    return [
        'Demande non resolue recueillie par Emma. Informations fournies par le correspondant, sauf identite du dossier explicitement indiquee.',
        `Identite: ${[i.firstName, i.lastName].filter(Boolean).join(' ') || i.declaredFullName || 'Non recueillie'}`,
        `Verification: ${IDENTITY_LABELS[i.status]}`,
        i.accountPhone && `Telephone du dossier: ${i.accountPhone}`,
        i.accountEmail && `E-mail du dossier: ${i.accountEmail}`,
        i.declaredPhone && `Telephone communique pour le suivi: ${i.declaredPhone}`,
        i.declaredEmail && `E-mail communique pour le suivi (declare): ${i.declaredEmail}`,
        i.callerPhone && `Numero appelant transmis par la telephonie (ne prouve pas l identite): ${i.callerPhone}`,
        `Motif initial: ${report.reason}`,
        `Resultat souhaite: ${report.requestedOutcome}`,
        `Pourquoi Emma n a pas pu terminer: ${report.blockage}`,
        ...report.details.map(([label, value]) => `${label}: ${value}`),
        `Actions deja tentees et resultats: ${report.attempts.length ? report.attempts.map((item, index) => `${index + 1}. ${item.action} — ${item.result || 'Resultat non precise'}`).join('\n') : 'Non precises'}`,
        `Informations manquantes: ${report.missing.length ? report.missing.join('; ') : 'Aucune signalee par le correspondant (a verifier selon la demande)'}`,
        `Urgence declaree: ${report.urgency === 'non_precisee' ? 'Non precisee' : report.urgency}${report.urgencyReason ? ` — ${report.urgencyReason}` : ''}`,
        `Canal de reponse souhaite: ${report.replyChannel}`,
        report.callbackWindow && `Creneau de rappel seulement si necessaire: ${report.callbackWindow}`,
        'Accord pour transmettre ce recapitulatif a l equipe: oui, recueilli pendant l appel.',
        'A traiter avec les informations disponibles. Aucun engagement de resolution, delai ou absence de rappel n a ete donne.',
        `ID appel Vapi: ${callId}`
    ].filter(Boolean);
}

function markerState(message) {
    const raw = String(message || '');
    return {
        status: /\[EMMA_MAIL:(pending|accepted)\]/.exec(raw)?.[1] || 'pending',
        createdAt: /\[EMMA_CREATED:([^\]]+)\]/.exec(raw)?.[1] || '',
        reportHash: /\[EMMA_REPORT:([a-f0-9]{64})\]/.exec(raw)?.[1] || ''
    };
}

// The administrative journal keeps diagnostics; the email contains only
// information the team needs to handle the caller's request.
function reportHtml(report) {
    const i = report.identity;
    const name = [i.firstName, i.lastName].filter(Boolean).join(' ') || i.declaredFullName;
    const telephone = i.declaredPhone || i.accountPhone || i.callerPhone;
    const address = i.declaredEmail || i.accountEmail;
    const paragraph = (label, value, emphasis = false) => value
        ? `<p style="margin:0 0 12px;white-space:pre-wrap"><strong>${escapeHtml(label)} :</strong> ${emphasis ? '<strong>' : ''}${escapeHtml(value)}${emphasis ? '</strong>' : ''}</p>`
        : '';
    const labels = {
        'Dates demandees': 'Dates souhaitées',
        'Horaires demandes (Paris)': 'Horaires souhaités',
        'Moniteur souhaite': 'Moniteur souhaité',
        'Cours concerne': 'Cours concerné',
        'Disponibilites': 'Disponibilités',
        'Contraintes': 'Précisions utiles',
        'Reference paiement/document (sans donnee bancaire)': 'Référence du paiement ou document'
    };
    return `<div style="font-family:Arial,sans-serif;line-height:1.6;max-width:680px;color:#202033">`
        + '<h1 style="font-size:21px;margin:0 0 20px">Demande reçue par Emma</h1>'
        + paragraph(i.status === 'declared' ? 'Nom communiqué' : 'Élève', name, true)
        + paragraph('Téléphone', telephone, true)
        + paragraph('E-mail', address, true)
        + paragraph('Demande', report.reason)
        + paragraph('À faire', report.requestedOutcome, true)
        + report.details.map(([label, value]) => paragraph(labels[label] || label, value, true)).join('')
        + (report.urgency === 'urgente' && report.urgencyReason ? paragraph('Échéance ou urgence signalée', report.urgencyReason, true) : '')
        + paragraph('Disponibilité pour un rappel si nécessaire', report.callbackWindow)
        + '</div>';
}

function bounded(query, ms = 2500) {
    return typeof query?.abortSignal === 'function' ? query.abortSignal(AbortSignal.timeout(ms)) : query;
}

async function identityFor(args, message) {
    if (typeof studentTools.resolveEscalationIdentity !== 'function') return { status: 'declared' };
    let timer;
    try {
        return await Promise.race([
            studentTools.resolveEscalationIdentity(args, message),
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('IDENTITY_TIMEOUT')), 3000); })
        ]);
    } catch { return { status: 'declared' }; }
    finally { clearTimeout(timer); }
}

function resultStatus({ stored, accepted, duplicate = false, uncertain = false, error = null }) {
    return {
        ok: accepted,
        requestStored: stored,
        emailStatus: accepted ? 'provider_accepted' : uncertain ? 'unknown' : 'not_sent',
        deliveryConfirmed: false,
        duplicate,
        ...(error ? { error } : {}),
        message: accepted
            ? `Le fournisseur de messagerie a accepte le recapitulatif pour l equipe.${stored ? ' La demande est aussi enregistree.' : ' L enregistrement dans le suivi du site a echoue.'} Confirme la transmission, pas la livraison ou lecture du mail, ni un delai, une resolution ou une absence de rappel.`
            : `${stored ? 'La demande est enregistree, mais' : 'La demande n est pas enregistree et'} l envoi du mail n est pas confirme. Ne dis pas que l equipe a recu un mail. ${uncertain ? 'Une verification de l envoi est necessaire; ne pas multiplier les demandes.' : 'Propose le contact du bureau; ne garantis aucun rappel.'}`
    };
}

async function sendEscalation(args, message, options = {}) {
    const callId = scalar(message?.call?.id || message?.callId, 160);
    const requestId = scalar(args.requestId, 100);
    if (args.consentementTransmission !== true) return { ok: false, error: 'TRANSMISSION_CONSENT_REQUIRED', message: 'Demande l accord pour transmettre le recapitulatif detaille a l equipe avant de l envoyer.' };
    if (!callId || !/^[A-Za-z0-9._:-]{1,100}$/.test(requestId)) return { ok: false, error: 'ESCALATION_REFERENCE_REQUIRED', message: 'Une reference stable de demande et un identifiant appel sont requis. Reutilise la meme reference lors d un nouvel essai de la meme demande.' };
    if (!scalar(args.motif || args.reason || args.message) || !scalar(args.resultatSouhaite) || !scalar(args.raisonBlocage)) {
        return { ok: false, error: 'ESCALATION_DETAILS_REQUIRED', message: 'Recueille le motif initial, le resultat souhaite et la raison precise du blocage. Ne les invente pas.' };
    }
    const resolved = await identityFor(args, message);
    const report = reportFrom(args, message, resolved);
    const reference = hash(`${callId}:${requestId}`);
    const marker = `[EMMA_REQUEST:${reference}]`;
    const description = reportLines(report, callId).join('\n');
    const reportHash = hash(description);
    let stored = false;
    let row = null;
    let supabase;
    const createdAt = new Date().toISOString();
    const pendingMessage = `${description}\n${marker}\n[EMMA_MAIL:pending]\n[EMMA_CREATED:${createdAt}]\n[EMMA_REPORT:${reportHash}]`;
    try {
        supabase = auth.getSupabaseAdmin();
        const existing = await bounded(supabase.from('contact_requests').select('id,message').like('message', `%${marker}%`).limit(1));
        if (existing.error) throw existing.error;
        row = existing.data?.[0] || null;
        if (row) {
            stored = true;
            const previous = markerState(row.message);
            if (previous.status === 'accepted') return resultStatus({ stored, accepted: true, duplicate: true });
            if (previous.reportHash !== reportHash) return resultStatus({ stored, accepted: false, error: 'ESCALATION_REQUEST_CONFLICT' });
            if (!previous.createdAt || Date.now() - Date.parse(previous.createdAt) > MAX_RETRY_AGE_MS) {
                return resultStatus({ stored, accepted: false, uncertain: true, error: 'EMAIL_RETRY_REQUIRES_REVIEW' });
            }
        } else {
            const i = report.identity;
            const request = {
                prenom: i.firstName || i.declaredFullName || 'Non recueilli',
                nom: i.lastName || 'Non recueilli',
                email: i.accountEmail || i.declaredEmail || `appel-${reference.slice(0, 20)}@auto-ecole-breteuil.local`,
                telephone: i.accountPhone || i.declaredPhone || i.callerPhone || null,
                sujet: report.subject, message: pendingMessage, newsletter: false, status: 'nouveau'
            };
            const inserted = await bounded(supabase.from('contact_requests').insert(request).select('id,message').single());
            if (inserted.error) throw inserted.error;
            row = inserted.data;
            stored = Boolean(row?.id);
        }
    } catch { /* Email remains useful when the student database is unavailable. */ }

    // Resend keeps idempotency keys for 24 hours. Do not replay an old report
    // without a durable journal: the provider might otherwise create a new email.
    const callTime = message?.call?.startedAt || message?.call?.createdAt;
    const age = callTime ? Date.now() - Date.parse(callTime) : NaN;
    if ((!stored && Number.isFinite(age) && age > MAX_RETRY_AGE_MS)
        || (!stored && options.endOfCall && !Number.isFinite(age))) {
        return resultStatus({ stored, accepted: false, uncertain: true, error: 'EMAIL_RETRY_REQUIRES_REVIEW' });
    }
    const identityName = [report.identity.firstName, report.identity.lastName].filter(Boolean).join(' ')
        || report.identity.declaredFullName || 'Correspondant non identifie';
    let accepted = false;
    try {
        const mail = await mailer.sendResendEmail({
            to: RECIPIENT,
            replyTo: report.identity.declaredEmail || report.identity.accountEmail,
            subject: `Emma — demande a traiter — ${scalar(identityName, 140).replace(/[\r\n]/g, ' ')}`,
            html: reportHtml(report),
            idempotencyKey: `emma-escalation-${reference}`,
            timeoutMs: 4500
        });
        accepted = typeof mail?.id === 'string' && Boolean(mail.id);
    } catch (error) {
        return resultStatus({ stored, accepted: false, uncertain: error?.message !== 'EMAIL_NOT_CONFIGURED', error: error?.message === 'EMAIL_NOT_CONFIGURED' ? 'EMAIL_NOT_CONFIGURED' : 'EMAIL_ACCEPTANCE_UNCONFIRMED' });
    }
    if (!accepted) return resultStatus({ stored, accepted: false, uncertain: true, error: 'EMAIL_ACCEPTANCE_UNCONFIRMED' });
    if (stored && row?.id) {
        try {
            const updated = await bounded(supabase.from('contact_requests').update({ message: String(row.message || pendingMessage).replace('[EMMA_MAIL:pending]', '[EMMA_MAIL:accepted]') }).eq('id', row.id));
            if (updated.error) throw updated.error;
        } catch { /* Provider acceptance is true even when its local journal update fails. */ }
    }
    return resultStatus({ stored, accepted });
}

async function replayInterruptedEscalations(message) {
    const messages = Array.isArray(message?.artifact?.messages) ? message.artifact.messages : [];
    const requests = [];
    for (const entry of messages.slice(0, 500)) {
        // Never interpret spoken text, summaries or arbitrary analysis as permission.
        if (!['assistant', 'tool_calls'].includes(entry.role)) continue;
        const calls = Array.isArray(entry.toolCalls) ? entry.toolCalls : Array.isArray(entry.tool_calls) ? entry.tool_calls : [];
        for (const call of calls) {
            if ((call?.function?.name || call?.name) !== 'collect_lead') continue;
            const args = asObject(call?.function?.arguments || call?.arguments || call?.parameters);
            if (args.consentementTransmission === true && args.requestId) requests.push(args);
        }
    }
    const unique = [...new Map(requests.map((args) => [scalar(args.requestId, 100), args])).values()].slice(0, 3);
    const results = [];
    for (const args of unique) results.push(await sendEscalation(args, message, { endOfCall: true }));
    return { attempted: results.length, accepted: results.filter((item) => item.ok).length };
}

module.exports = { sendEscalation, replayInterruptedEscalations, _test: { RECIPIENT, reportFrom, reportLines, reportHtml, scrubber, markerState } };
