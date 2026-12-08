const { getSupabaseAdmin } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { _test: planningData } = require('./student-planning-data');

function clean(value, max = 120) {
    return String(value || '').trim().slice(0, max);
}

function toPublicInstructor(instructor) {
    const reviewCount = Math.max(0, Number(instructor?.review_count || 0));
    const rating = Math.max(0, Math.min(5, Number(instructor?.rating_average || 0)));
    const availableCount = Math.max(0, Number(instructor?.planning?.available_count || 0));

    return {
        prenom: clean(instructor?.prenom, 80) || 'Moniteur',
        photo_url: clean(instructor?.photo_url, 500) || 'assets/moniteur.png',
        rating_average: reviewCount ? Number(rating.toFixed(1)) : null,
        review_count: reviewCount,
        available_count: availableCount
    };
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const supabase = getSupabaseAdmin();
        const data = await planningData.loadInstructors(supabase);
        const instructors = (data.instructors || []).slice(0, 8).map(toPublicInstructor);
        return response(200, { ok: true, instructors }, {
            'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600'
        });
    } catch (error) {
        console.error('public-instructors:', error.message);
        return response(503, { ok: false, error: 'INSTRUCTORS_UNAVAILABLE' }, {
            'Cache-Control': 'no-store'
        });
    }
};

exports._test = { toPublicInstructor };
