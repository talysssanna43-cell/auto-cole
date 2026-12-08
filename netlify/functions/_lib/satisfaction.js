const { getEnv } = require('./auth');
const { sendResendEmail } = require('./exam-email');

const themes = ['accueil', 'tarifs', 'evaluation', 'code', 'conduite', 'suivi', 'organisation', 'examen', 'besoins', 'global'];
const questions = ['aide', 'ameliorations', 'recommandation', 'remarque'];
const escape = (value) => String(value || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

function validateAnswers(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    const answers = { themes: {}, questions: {} };
    for (const key of themes) {
        const value = body.themes?.[key];
        if (!value || !['tres-satisfait', 'satisfait', 'peu-satisfait', 'non-concerne'].includes(value.rating)
            || typeof value.comment !== 'string' || value.comment.length > 1000) return null;
        answers.themes[key] = { rating: value.rating, comment: value.comment.trim() };
    }
    for (const key of questions) {
        const value = body.questions?.[key];
        if (typeof value !== 'string' || value.length > 2000) return null;
        answers.questions[key] = value.trim();
    }
    return answers;
}

function invitationHtml(survey) {
    const base = (getEnv('URL') || getEnv('SITE_URL') || 'https://autoecolebreteuil.com').replace(/\/$/, '');
    return `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;background:#f1f5fc;color:#19192e;padding:28px;line-height:1.7">
      <p style="font-size:20px;font-weight:bold">AUTO-ÉCOLE <span style="color:#ec1680">BRETEUIL</span></p>
      <h1 style="font-size:28px">Bravo pour ton permis !</h1>
      <p>Bonjour ${escape(survey.student_name)},</p>
      <p>Ton résultat favorable est enregistré. Comment as-tu vécu ta formation ? Ton avis nous aide à améliorer l'accueil, les cours et le suivi.</p>
      <p><a href="${escape(base)}/satisfaction.html" style="display:inline-block;border-radius:999px;padding:14px 24px;background:#ec1680;color:#fff;font-weight:bold;text-decoration:none">Donner mon avis sur ma formation</a></p>
      <p>Quelques minutes suffisent. Connecte-toi à ton espace élève pour répondre. La participation est facultative, tes réponses restent privées et ne sont pas publiées sur Google. Le questionnaire est disponible pendant 90 jours.</p>
      <p>Merci pour ta confiance,<br>L'équipe Breteuil<br>1A rue Édouard Delanglade, 13006 Marseille<br>04 91 53 36 98</p>
      <p><a href="${escape(base)}/confidentialite.html#satisfaction">Confidentialité et droits sur tes réponses</a></p></div>`;
}

function isMissingSatisfactionStorage(error) {
    return ['42P01', 'PGRST205', 'PGRST202', '42883'].includes(error?.code)
        && /\b(?:satisfaction_surveys|claim_satisfaction_surveys)\b/i.test(`${error?.message || ''} ${error?.details || ''}`);
}

async function sendSatisfactionInvitations(supabase, email = null, { beforeDelivery = null } = {}) {
    const { data, error } = await supabase.rpc('claim_satisfaction_surveys', { p_email: email });
    if (error) throw error;
    if (!Array.isArray(data || [])) throw new Error('INVALID_SATISFACTION_CLAIM_RESPONSE');
    if (beforeDelivery) await beforeDelivery();
    let sent = 0;
    for (const survey of data || []) {
        try {
            await sendResendEmail({ to: survey.student_email, subject: 'Ton avis compte - Auto-École Breteuil',
                html: invitationHtml(survey), idempotencyKey: `satisfaction-v1-${survey.id}`, timeoutMs: 5000 });
            const { error: updateError } = await supabase.from('satisfaction_surveys')
                .update({ sent_at: new Date().toISOString(), claimed_at: null }).eq('id', survey.id);
            if (updateError) throw updateError;
            sent++;
        } catch (error) {
            // Keep the lease and stable payload/key for a safe scheduled retry.
            console.error('satisfaction delivery failed', survey.id);
        }
    }
    return sent;
}
module.exports = { themes, questions, validateAnswers, invitationHtml, isMissingSatisfactionStorage, sendSatisfactionInvitations };
