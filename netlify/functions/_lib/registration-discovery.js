const { response } = require('./http');

const SOURCES = new Set(['google', 'word_of_mouth', 'social_media', 'artificial_intelligence', 'other']);
const owns = (input, key) => Object.prototype.hasOwnProperty.call(input || {}, key);

function discoveryError(code) {
    return Object.assign(new Error(code), { code });
}

function normalizeRegistrationDiscovery(input) {
    // Older clients and registrations already awaiting payment have no answer.
    if (!owns(input, 'discovery_source') && !owns(input, 'discovery_source_detail')) return {};
    if (typeof input.discovery_source !== 'string' || !SOURCES.has(input.discovery_source.trim())) {
        throw discoveryError('REGISTRATION_DISCOVERY_INVALID');
    }
    const source = input.discovery_source.trim();
    let detail = null;
    if (source === 'other') {
        if (typeof input.discovery_source_detail !== 'string') throw discoveryError('REGISTRATION_DISCOVERY_INVALID');
        detail = input.discovery_source_detail.trim();
        if (!detail || Array.from(detail).length > 200) throw discoveryError('REGISTRATION_DISCOVERY_INVALID');
    }
    return { discovery_source: source, discovery_source_detail: detail };
}

async function assertRegistrationDiscoveryStorage(supabase, discovery) {
    if (!discovery.discovery_source) return;
    // Check before account creation or any Stripe mutation, so an answer is never silently lost.
    const result = await supabase.from('inscription_notifications')
        .select('discovery_source,discovery_source_detail').limit(0);
    if (result.error) throw discoveryError('REGISTRATION_DISCOVERY_NOT_INSTALLED');
}

function registrationDiscoveryResponse(error) {
    if (error.code === 'REGISTRATION_DISCOVERY_INVALID') {
        return response(400, { ok: false, error: error.code, message: 'Indique comment tu as connu l’auto-école. Si tu choisis « Autre », précise ta réponse (200 caractères maximum).' });
    }
    if (error.code === 'REGISTRATION_DISCOVERY_NOT_INSTALLED') {
        return response(503, { ok: false, error: error.code, message: 'L’inscription est temporairement indisponible. Aucun paiement n’a été effectué.' });
    }
    return null;
}

module.exports = { normalizeRegistrationDiscovery, assertRegistrationDiscoveryStorage, registrationDiscoveryResponse };
