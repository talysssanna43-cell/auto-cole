const { getEnv } = require('./auth');
const { escapeHtml, sendResendEmail } = require('./exam-email');
const detailsApi = require('../../../assets/js/recruitment-details');

const EXTENSIONS = {
    'application/pdf': 'pdf',
    'application/msword': 'doc',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
    'application/rtf': 'rtf', 'text/rtf': 'rtf',
    'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/webp': 'webp'
};

function documentAttachment(data, label) {
    if (!data) return null;
    const match = String(data).match(/^data:([^;]+);base64,([A-Za-z0-9+/]+={0,2})$/);
    const extension = match && EXTENSIONS[match[1].toLowerCase()];
    if (!extension) throw new Error('INVALID_DOCUMENT');
    return { filename: `${label}.${extension}`, content: match[2] };
}

function recruitmentEmail(application) {
    const name = `${application.prenom} ${application.nom}`.trim();
    const fields = [
        ['Nom', name], ['Poste recherché', application.poste],
        ['E-mail', application.email], ['Téléphone', application.telephone],
        ...(application.recruitment_details ? detailsApi.fields(application.recruitment_details, application.poste)
            : [['Disponibilités', application.disponibilites || 'Non précisées']])
    ];
    return {
        to: getEnv('ADMIN_EMAIL') || 'breteuilautoecole@gmail.com',
        replyTo: application.email,
        subject: `Nouvelle candidature — ${name.replace(/[\r\n]/g, ' ')} — ${String(application.poste).replace(/[\r\n]/g, ' ')}`,
        html: `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;color:#1a1a2e;line-height:1.6">
            <h1 style="color:#ed267d;font-size:24px">Nouvelle candidature</h1>
            ${fields.map(([label, value]) => `<p><strong>${label} :</strong> ${escapeHtml(value)}</p>`).join('')}
            ${application.message ? `<p><strong>Message :</strong></p><p style="white-space:pre-wrap">${escapeHtml(application.message)}</p>` : ''}
            <p>Le CV${application.lettre_url ? ' et la lettre de motivation sont joints' : ' est joint'} à ce mail.</p>
            <p><a href="https://autoecolebreteuil.com/admin-candidatures.html">Consulter les candidatures dans l’espace admin</a></p>
        </div>`,
        attachments: [documentAttachment(application.cv_url, 'CV'),
            documentAttachment(application.lettre_url, 'Lettre-de-motivation')].filter(Boolean),
        idempotencyKey: `recruitment/${application.id}`,
        timeoutMs: 7000
    };
}

async function notifyRecruitment(application, send = sendResendEmail) {
    const result = await send(recruitmentEmail(application));
    if (!result?.id) throw new Error('EMAIL_PROVIDER_ACK_MISSING');
    return result;
}

module.exports = { notifyRecruitment, recruitmentEmail, documentAttachment };
