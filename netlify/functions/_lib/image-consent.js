const crypto = require('node:crypto');
const { getEnv } = require('./auth');
const { isMinor, validBirthDate, normalizeContractRegistrationDetails } = require('./contract-registration-details');
const { escapeHtml, sendResendEmail } = require('./exam-email');

const VERSION = 'breteuil-image-voix-20261028-v2';
const CHANNELS = ['Instagram', 'Facebook', 'TikTok', 'YouTube'];
const GENERAL_CONTENT = 'Présenter les apprentissages de la conduite, les conseils des moniteurs et la vie de l’Auto-École Breteuil.';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const HASH = /^[a-f0-9]{64}$/;
const clean = (value, max = 200) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const email = value => clean(value, 254).toLowerCase();
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const fault = code => Object.assign(new Error(code), { code });
function stable(value) {
    if (Array.isArray(value)) return '[' + value.map(stable).join(',') + ']';
    if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + stable(value[key])).join(',') + '}';
    return JSON.stringify(value);
}
function parisDay(now = new Date()) {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
function defaultScope() {
    return { title: 'Cours de conduite et vie de l’Auto-École Breteuil',
        description: GENERAL_CONTENT,
        channels: [...CHANNELS], account_urls: [], duration_months: 24, paid_ads: false };
}
function normalizeScope(input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw fault('SCOPE_REQUIRED');
    const title = clean(input.title, 140);
    const channels = [...new Set(Array.isArray(input.channels) ? input.channels : [])];
    if (!title || !channels.length || channels.length > CHANNELS.length || channels.some(item => !CHANNELS.includes(item))
        || Number(input.duration_months) !== 24 || input.paid_ads !== false) throw fault('INVALID_SCOPE');
    // Only platform names are required for the school's publications. No handle,
    // account URL or personal social account is needed from the pupil or admin.
    // New requests use the school's general scope, without dates or a description
    // to complete. Frozen historical invitations keep their original document.
    return { title, description: GENERAL_CONTENT, channels, account_urls: [], duration_months: 24, paid_ads: false };
}
function studentIdentity(user) {
    return { first_name: clean(user.prenom, 100), last_name: clean(user.nom, 100), email: email(user.email), birth_date: clean(user.date_nais, 10) };
}
function representativeSuggestions(user) {
    const representative = normalizeContractRegistrationDetails({ contract_student_details: user.contract_student_details }).legal_representative;
    return representative ? [{ first_name: representative.first_name || '', last_name: representative.last_name || '', email: representative.email || '' }] : [];
}
function prepareSnapshot(user, body, now = new Date()) {
    const student = studentIdentity(user);
    if (!student.first_name || !student.last_name || !validEmail(student.email) || user.account_deleted_at) throw fault('STUDENT_IDENTITY_INCOMPLETE');
    const birthRecorded = validBirthDate(student.birth_date, now);
    if (!birthRecorded) student.birth_date = clean(body.student_birth_date_if_missing, 10);
    if (!validBirthDate(student.birth_date, now)) throw fault('STUDENT_BIRTH_DATE_REQUIRED');
    const minor = isMinor(student.birth_date, now) === true;
    const scope = normalizeScope(body.scope, now);
    let guardians = [], authorityMode = 'none', authorityReference = '';
    if (minor) {
        authorityMode = body.authority_mode;
        authorityReference = clean(body.authority_reference, 300);
        if (!['joint', 'sole'].includes(authorityMode) || body.authority_verified !== true || !authorityReference) throw fault('PARENTAL_AUTHORITY_VERIFICATION_REQUIRED');
        guardians = (Array.isArray(body.guardians) ? body.guardians : []).map(parent => ({ first_name: clean(parent.first_name, 100), last_name: clean(parent.last_name, 100), email: email(parent.email) }));
        if (guardians.length !== (authorityMode === 'joint' ? 2 : 1) || guardians.some(parent => !parent.first_name || !parent.last_name || !validEmail(parent.email))
            || new Set([student.email, ...guardians.map(parent => parent.email)]).size !== guardians.length + 1) throw fault('LEGAL_REPRESENTATIVES_REQUIRED');
    }
    return { student, scope, requires_representative: minor, guardians, authority_mode: authorityMode,
        authority_reference: authorityReference, authority_verified: minor, birth_date_source: birthRecorded ? 'student_profile' : 'admin_verified_for_this_request' };
}
function documentContent(snapshot) {
    // Historical invitations must keep their exact clauses after a later template update.
    if (snapshot.document && typeof snapshot.document.version === 'string' && Array.isArray(snapshot.document.sections)) return snapshot.document;
    const student = snapshot.student, scope = snapshot.scope;
    const representatives = snapshot.guardians || [];
    return { version: VERSION, title: 'Autorisation de droit à l’image et à la voix',
        sections: [
            { title: 'La personne concernée', paragraphs: [`${student.first_name} ${student.last_name}, né(e) le ${student.birth_date}, élève de l’Auto-École Breteuil.`,
                ...(representatives.length ? [`Représentant(s) légal(aux) : ${representatives.map(parent => `${parent.first_name} ${parent.last_name}`).join(' ; ')}. L’assentiment de l’élève et l’accord de tous les représentants requis sont nécessaires.`] : [])] },
            { title: 'Le projet et les contenus', paragraphs: [`Projet : ${scope.title}.`, scope.description,
                'Photos, vidéos et enregistrements de la voix réalisés dans le cadre de ce projet et où la personne est reconnaissable.'] },
            { title: 'Les publications autorisées', paragraphs: [`Uniquement sur les comptes officiels de l’Auto-École Breteuil sur les plateformes suivantes : ${scope.channels.join(', ')}.`,
                'Présentation pédagogique et communication sur l’activité de l’auto-école, à titre gratuit. Aucune publicité payante, aucune vente ou cession des contenus à un tiers et aucune réutilisation pour un autre projet ne sont autorisées par cette fiche.',
                'Le montage, le recadrage et les sous-titres sont permis pour présenter le projet, sans dénaturer les propos ni porter atteinte à la dignité, à la réputation ou à la vie privée. Aucun clonage de la voix, visage de synthèse, entraînement d’une intelligence artificielle, faux propos ou montage trompeur n’est autorisé. Le nom complet, les coordonnées et les informations du dossier élève ne seront pas publiés.'] },
            { title: 'Durée et liberté du choix', paragraphs: ['L’autorisation de publication dure 24 mois à compter du dernier accord requis. Elle n’est valable qu’après réception de tous les accords nécessaires.',
                'Accepter est facultatif. Refuser ou retirer son accord n’a aucune incidence sur l’inscription, les cours, l’évaluation ou la présentation à l’examen. Le silence ne vaut pas accord.'] },
            { title: 'Retirer son accord et protéger ses données', paragraphs: ['Le retrait est possible à tout moment depuis ce même lien personnel, auprès de l’équipe ou par e-mail à breteuilautoecole@gmail.com. Les nouvelles utilisations cessent et l’auto-école retire les contenus de ses comptes dans les meilleurs délais. Le retrait ne rend pas illicites les utilisations réalisées avant celui-ci.',
                'Les réseaux sociaux rendent les contenus accessibles au public, y compris hors de l’Union européenne. Malgré le retrait sur les comptes de l’auto-école, des copies ou partages déjà effectués par des tiers peuvent subsister.',
                'Responsable : Auto-École Breteuil, 1A rue Édouard Delanglade, 13006 Marseille, 04 91 53 36 98, breteuilautoecole@gmail.com. La base du traitement est le consentement. Les données d’identité, le choix, la version de la fiche et la date de décision sont conservés pour gérer et prouver cet accord, avec accès limité aux personnes habilitées et aux prestataires techniques. La preuve est conservée pendant 5 ans après la fin de l’autorisation, puis supprimée ; les invitations sans réponse sont supprimées après 90 jours.',
                'Pour exercer ses droits d’accès, de rectification, d’effacement ou de limitation, contacter l’auto-école. Une réclamation peut être adressée à la CNIL (cnil.fr).'] }
        ],
        acceptance_text: snapshot.requires_representative
            ? 'J’ai lu cette fiche préremplie, je confirme être la personne destinataire indiquée et je donne mon accord au projet, aux comptes et à la durée indiqués. Pour l’élève mineur, ce choix vaut assentiment et doit être complété par les accords des représentants légaux requis.'
            : 'J’ai lu cette fiche préremplie, je confirme être la personne concernée et j’autorise l’utilisation de mon image et de ma voix pour le projet, les comptes et la durée indiqués.' };
}
function documentHash(snapshot) { return hash(stable({ version: VERSION, snapshot, document: documentContent(snapshot) })); }
function freezeSnapshot(snapshot) { return { ...snapshot, document: documentContent(snapshot) }; }
async function rpc(db, name, args) { const { data, error } = await db.rpc(name, args); if (error) throw error; return data; }
async function readConsent(db, id) {
    const consentResult = await db.from('student_image_consents').select('*').eq('id', id).maybeSingle();
    if (consentResult.error) throw consentResult.error;
    if (!consentResult.data) throw fault('IMAGE_CONSENT_NOT_FOUND');
    const signerResult = await db.from('student_image_consent_signers').select('*').eq('consent_id', id).order('ordinal', { ascending: true });
    if (signerResult.error) throw signerResult.error;
    return { row: consentResult.data, signers: signerResult.data || [] };
}
async function resolveRecipient(db, token, now = new Date()) {
    if (!TOKEN.test(String(token || ''))) throw fault('INVALID_TOKEN');
    const { data, error } = await db.from('student_image_consent_signers').select('*').eq('token_sha256', hash(token)).maybeSingle();
    if (error) throw error;
    if (!data) throw fault('IMAGE_CONSENT_NOT_FOUND');
    const found = await readConsent(db, data.consent_id);
    if (new Date(found.row.invite_expires_at) <= now && data.status === 'pending') throw fault('IMAGE_CONSENT_EXPIRED');
    const account = await db.from('users').select('id,account_deleted_at').ilike('email', found.row.student_email.replace(/[\\%_]/g, '\\$&')).maybeSingle();
    if (account.error) throw account.error;
    if (!account.data || account.data.account_deleted_at) throw fault('IMAGE_CONSENT_NOT_FOUND');
    return { ...found, recipient: data };
}
async function readStudent(db, studentEmail) {
    const { data, error } = await db.from('users').select('id,email,prenom,nom,date_nais,contract_student_details,account_deleted_at').ilike('email', email(studentEmail).replace(/[\\%_]/g, '\\$&')).maybeSingle();
    if (error) throw error;
    if (!data || data.account_deleted_at) throw fault('STUDENT_NOT_FOUND');
    return data;
}
function missingStorage(error) { return ['42P01', 'PGRST205', 'PGRST202', '42883'].includes(error?.code); }
function effectiveStatus(row, now = new Date()) {
    if (row.status === 'pending' && new Date(row.invite_expires_at) <= now) return 'expired';
    if (row.status === 'accepted' && new Date(row.valid_until) <= now) return 'expired';
    return row.status;
}
function publicConsent(row, signers = [], recipient = null, { admin = false, now = new Date() } = {}) {
    const snapshot = row.snapshot, status = effectiveStatus(row, now);
    const current = recipient ? signers.find(signer => signer.id === recipient.id) : null;
    const result = { id: row.id, status, created_at: row.created_at, sent_at: row.sent_at, accepted_at: row.accepted_at,
        declined_at: row.declined_at, revoked_at: row.revoked_at, valid_until: row.valid_until, invite_expires_at: row.invite_expires_at,
        document_version: row.document_version, document_sha256: row.document_sha256, student: snapshot.student, scope: snapshot.scope,
        requires_representative: snapshot.requires_representative, authority_mode: snapshot.authority_mode,
        signers: signers.map(signer => ({ role: signer.role, name: signer.name, ...(admin ? { email: signer.email, email_status: signer.email_status, sent_at: signer.sent_at } : {}), status: signer.status, decided_at: signer.decided_at })),
        recipient: current ? { role: current.role, name: current.name, email: current.email, status: current.status, decided_at: current.decided_at } : null,
        can_accept: Boolean(current && current.status === 'pending' && status === 'pending'),
        can_revoke: Boolean(current && current.status === 'accepted' && !['declined', 'revoked', 'superseded'].includes(row.status)),
        pdf_url: '/.netlify/functions/image-consent-pdf?id=' + encodeURIComponent(row.id) };
    if (admin) result.authority_reference = snapshot.authority_reference;
    return result;
}
function invitationEmail(row, signer, token) {
    if (!TOKEN.test(token)) throw fault('INVALID_TOKEN');
    const site = String(getEnv('URL') || getEnv('SITE_URL') || 'https://autoecolebreteuil.com').replace(/\/$/, '');
    const link = `${site}/droit-image.html#token=${token}`;
    return { to: signer.email, subject: 'Ton accord pour l’image et la voix — Auto-École Breteuil',
        html: `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#1a1a2e;line-height:1.65"><img src="${escapeHtml(site)}/assets/logo.png" alt="Auto-École Breteuil" width="100"><h1 style="color:#ed267d;font-size:26px">Ton choix pour ton image et ta voix</h1><p>Bonjour ${escapeHtml(signer.name)},</p><p>${signer.role === 'representative' ? 'Nous te sollicitons en qualité de représentant légal pour' : 'Nous te proposons de participer au projet'} <strong>${escapeHtml(row.snapshot.scope.title)}</strong>${signer.role === 'representative' ? ', concernant ' + escapeHtml(row.snapshot.student.first_name + ' ' + row.snapshot.student.last_name) : ''}.</p><p>La fiche est déjà remplie et jointe en PDF : consulte-la, puis accepte ou refuse librement avec le bouton ci-dessous. Le simple fait d’ouvrir ce message ou le lien ne donne aucun accord.</p><p><a href="${escapeHtml(link)}" style="display:inline-block;padding:15px 23px;background:#ed267d;color:white;border-radius:26px;text-decoration:none;font-weight:bold">Lire ma fiche et choisir</a></p><p>Ton choix est facultatif, sans incidence sur la formation. Le lien permet de répondre pendant 30 jours et reste utilisable pour retirer un accord donné. Garde ce lien personnel et ne le transfère pas.</p><p>${row.snapshot.requires_representative ? 'L’autorisation ne sera active qu’après l’assentiment de l’élève et tous les accords des représentants légaux requis.' : 'L’autorisation de publication dure 24 mois après ton accord.'}</p><p>L’équipe de l’Auto-École Breteuil<br>1A rue Édouard Delanglade, 13006 Marseille<br>04 91 53 36 98 — breteuilautoecole@gmail.com</p></div>`,
        replyTo: 'breteuilautoecole@gmail.com', idempotencyKey: `image-consent/${row.id}/${signer.id}`, timeoutMs: 5000 };
}
async function deliverInvitations(db, row, signers, tokens, { send = sendResendEmail, render } = {}) {
    const renderer = render || require('./image-consent-pdf').renderImageConsentPdf;
    let pdf;
    try { pdf = await renderer({ ...row, signers }); }
    catch (_) {
        await Promise.all(signers.map(signer => rpc(db, 'image_consent_finish_email', { p_signer_id: signer.id, p_state: 'failed', p_provider_id: null }).catch(() => false)));
        return signers.map(signer => ({ id: signer.id, sent: false }));
    }
    // At most three recipients exist (one pupil and, when required, two representatives).
    return Promise.all(signers.map(async signer => {
        if (!tokens[signer.id]) throw fault('INVITATION_TOKEN_UNAVAILABLE');
        try {
            const result = await send({ ...invitationEmail(row, signer, tokens[signer.id]), attachments: [{ filename: `Autorisation_image_Breteuil_${row.id}.pdf`, content: pdf.toString('base64') }] });
            if (!result?.id) throw fault('EMAIL_PROVIDER_ACK_MISSING');
            if (!await rpc(db, 'image_consent_finish_email', { p_signer_id: signer.id, p_state: 'sent', p_provider_id: clean(result.id, 200) })) throw fault('EMAIL_ACKNOWLEDGEMENT_NOT_SAVED');
            return { id: signer.id, sent: true };
        } catch (_) {
            try { await rpc(db, 'image_consent_finish_email', { p_signer_id: signer.id, p_state: 'failed', p_provider_id: null }); } catch (_) { /* never resend automatically after an uncertain provider acknowledgement */ }
            return { id: signer.id, sent: false };
        }
    }));
}
module.exports = { VERSION, CHANNELS, UUID, TOKEN, HASH, clean, email, validEmail, hash, stable, fault, parisDay, defaultScope, normalizeScope,
    studentIdentity, representativeSuggestions, prepareSnapshot, documentContent, documentHash, freezeSnapshot, rpc, readStudent, readConsent, resolveRecipient,
    missingStorage, publicConsent, effectiveStatus, invitationEmail, deliverInvitations };
