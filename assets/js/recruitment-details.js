(function (root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    else root.BreteuilRecruitmentDetails = api;
})(typeof window !== 'undefined' ? window : this, function () {
    'use strict';
    const DAYS = { monday: 'Lundi', tuesday: 'Mardi', wednesday: 'Mercredi', thursday: 'Jeudi', friday: 'Vendredi' };
    const PERIODS = { morning: 'Matin', afternoon: 'Après-midi', evening: 'Soir' };
    const DIPLOMAS = { ecsr: 'Titre professionnel ECSR', bepecaser: 'BEPECASER', capec: 'CAPEC', capp: 'CAPP', other: 'Autre qualification reconnue' };
    const AUTHORIZATIONS = { valid: 'Valide', initial_pending: 'Première demande en cours', renewal_pending: 'Renouvellement en cours', expired: 'Expirée' };
    const COMMUNICATION_POSITION = 'Communication et réseaux';
    const COMMUNICATION_PROFILES = { internship: 'Stage', graduate: 'Diplômé(e)' };
    function clean(value, length = 500) { return String(value || '').replace(/[<>]/g, '').trim().slice(0, length); }
    function date(value) {
        const text = clean(value, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return '';
        const parsed = new Date(text + 'T12:00:00Z');
        return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === text ? text : '';
    }
    function selected(values, choices, emptyAllowed = false) {
        if (!Array.isArray(values) || (!emptyAllowed && !values.length) || values.some(value => !Object.hasOwn(choices, value))) throw Error('INVALID_RECRUITMENT_DETAILS');
        return Object.keys(choices).filter(value => values.includes(value));
    }
    function communicationText(value, length, required = false) {
        if (value !== undefined && value !== null && typeof value !== 'string') throw Error('INVALID_RECRUITMENT_DETAILS');
        const result = clean(value, length + 1);
        try { encodeURIComponent(result); } catch (_) { throw Error('INVALID_RECRUITMENT_DETAILS'); }
        if (result.length > length || (required && !result)) throw Error('INVALID_RECRUITMENT_DETAILS');
        return result;
    }
    function safePortfolioUrl(value) {
        const raw = communicationText(value, 1200);
        if (!raw) return '';
        if (!/^https?:\/\//i.test(raw) || /[\u0000-\u0020\u007f\\]/.test(raw)) throw Error('INVALID_RECRUITMENT_DETAILS');
        let parsed;
        try { parsed = new URL(raw); } catch (_) { throw Error('INVALID_RECRUITMENT_DETAILS'); }
        if (!['http:', 'https:'].includes(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password) throw Error('INVALID_RECRUITMENT_DETAILS');
        // A fragment does not identify another video and must not inflate the portfolio count.
        parsed.hash = '';
        const normalized = parsed.href;
        if (normalized.length > 1200) throw Error('INVALID_RECRUITMENT_DETAILS');
        return normalized;
    }
    function communicationDetails(value) {
        if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.hasOwn(COMMUNICATION_PROFILES, value.profile)
            || (value.video_urls !== undefined && (!Array.isArray(value.video_urls) || value.video_urls.length > 12))) throw Error('INVALID_RECRUITMENT_DETAILS');
        const videos = [...new Set((value.video_urls || []).map(safePortfolioUrl).filter(Boolean))];
        const result = { profile: value.profile, portfolio_url: safePortfolioUrl(value.portfolio_url), video_urls: videos };
        if (!result.portfolio_url) throw Error('INVALID_RECRUITMENT_DETAILS');
        if (value.profile === 'internship') {
            result.internship_duration = communicationText(value.internship_duration, 120, true);
            result.school = communicationText(value.school, 200, true);
            result.study_program = communicationText(value.study_program, 200, true);
            if (videos.length < 4) throw Error('INVALID_RECRUITMENT_DETAILS');
        }
        return result;
    }
    function normalize(input, position, today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Paris' })) {
        if (!input || typeof input !== 'object' || Array.isArray(input) || input.version !== 1) throw Error('INVALID_RECRUITMENT_DETAILS');
        const startDate = date(input.start_date);
        if (!startDate) throw Error('INVALID_RECRUITMENT_DETAILS');
        if (position === COMMUNICATION_POSITION) {
            const result = { version: 1, start_date: startDate, communication: communicationDetails(input.communication) };
            // Pretty JSON counts at least as much whitespace as PostgreSQL's JSONB text representation.
            // Keep the existing 6,000 UTF-8 byte column budget.
            let bytes;
            try { bytes = encodeURIComponent(JSON.stringify(result, null, 1)).replace(/%[A-F\d]{2}/gi, 'x').length; }
            catch (_) { throw Error('INVALID_RECRUITMENT_DETAILS'); }
            if (bytes > 6000) throw Error('INVALID_RECRUITMENT_DETAILS');
            return result;
        }
        if (!['full_time', 'half_time'].includes(input.workload) || typeof input.saturday !== 'boolean') throw Error('INVALID_RECRUITMENT_DETAILS');
        const result = { version: 1, workload: input.workload, weekdays: selected(input.weekdays, DAYS, input.saturday),
            periods: selected(input.periods, PERIODS), saturday: input.saturday, start_date: startDate,
            hours_note: clean(input.hours_note) };
        if (position !== 'Moniteur') return result;
        if (!Object.hasOwn(DIPLOMAS, input.diploma) || !Object.hasOwn(AUTHORIZATIONS, input.authorization_status)) throw Error('INVALID_RECRUITMENT_DETAILS');
        const extra = clean(input.diploma_other, 200), expires = date(input.authorization_expiry),
            renewed = date(input.authorization_renewed), requested = date(input.authorization_requested),
            expected = date(input.authorization_expected);
        if (input.diploma === 'other' && !extra) throw Error('INVALID_RECRUITMENT_DETAILS');
        if (['valid', 'expired'].includes(input.authorization_status) && !expires) throw Error('INVALID_RECRUITMENT_DETAILS');
        if (input.authorization_status === 'valid' && expires < today) throw Error('AUTHORIZATION_DATE_MISMATCH');
        if (input.authorization_status === 'expired' && expires >= today) throw Error('AUTHORIZATION_DATE_MISMATCH');
        const pending = ['initial_pending', 'renewal_pending'].includes(input.authorization_status);
        if (pending && (!requested || requested > today)) throw Error('INVALID_RECRUITMENT_DETAILS');
        if ((input.authorization_expiry && !expires) || (input.authorization_renewed && (!renewed || renewed > today))
            || (input.authorization_expected && (!expected || (requested && expected < requested)))
            || (renewed && expires && renewed > expires)) throw Error('INVALID_RECRUITMENT_DETAILS');
        return { ...result, diploma: input.diploma, diploma_other: input.diploma === 'other' ? extra : '',
            authorization_status: input.authorization_status, authorization_expiry: expires,
            authorization_renewed: renewed, authorization_requested: pending ? requested : '',
            authorization_expected: pending ? expected : '' };
    }
    function formatDate(value) { return date(value) ? value.split('-').reverse().join('/') : ''; }
    function fields(details, position) {
        if (!details || details.version !== 1) return [];
        if (position === COMMUNICATION_POSITION) {
            const rows = [['Début possible', formatDate(details.start_date)]], communication = details.communication;
            if (communication) {
                rows.push(['Profil', COMMUNICATION_PROFILES[communication.profile]]);
                if (communication.profile === 'internship') rows.push(['Durée du stage', communication.internship_duration],
                    ['École / établissement', communication.school], ['Filière', communication.study_program]);
                rows.push(['Portfolio', communication.portfolio_url]);
                if (Array.isArray(communication.video_urls)) communication.video_urls.forEach((url, index) => rows.push([`Vidéo montée ${index + 1}`, url]));
            }
            return rows.filter(([, value]) => value);
        }
        const rows = [
            ['Travail souhaité', details.workload === 'full_time' ? 'Plein temps' : details.workload === 'half_time' ? 'Mi-temps' : ''],
            ['Jours disponibles', (details.weekdays || []).map(value => DAYS[value]).filter(Boolean).join(', ')],
            ['Horaires souhaités', (details.periods || []).map(value => PERIODS[value]).filter(Boolean).join(', ')],
            ['Les samedis', details.saturday === true ? 'Oui' : details.saturday === false ? 'Non' : ''],
            ['Début possible', formatDate(details.start_date)], ['Précisions horaires', details.hours_note]
        ];
        if (position === 'Moniteur') rows.push(['Diplôme', details.diploma === 'other' ? details.diploma_other : DIPLOMAS[details.diploma]],
            ['Autorisation d’enseigner', AUTHORIZATIONS[details.authorization_status]],
            ['Expiration', formatDate(details.authorization_expiry)], ['Dernier renouvellement', formatDate(details.authorization_renewed)],
            ['Demande déposée le', formatDate(details.authorization_requested)], ['Renouvellement / délivrance prévu', formatDate(details.authorization_expected)]);
        return rows.filter(([, value]) => value);
    }
    return { normalize, fields, DAYS, PERIODS, DIPLOMAS, AUTHORIZATIONS, COMMUNICATION_POSITION, COMMUNICATION_PROFILES, safePortfolioUrl };
});
