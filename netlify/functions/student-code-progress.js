const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { normalizeEmail } = require('./_lib/code-access');
const { handleOptions, response } = require('./_lib/http');

const CATEGORY_LABELS = {
    tests: 'Test B',
    courses: 'Cours B',
    mock_exams: 'Examen blanc'
};

function isMissingProgressStorage(error) {
    return /student_code_progress|schema cache|relation .* does not exist|table .* does not exist/i.test(String(error?.message || error?.details || ''));
}

function safeRow(row) {
    const category = CATEGORY_LABELS[row?.category] ? row.category : 'tests';
    const score = Number(row?.score);
    const scoreMax = Number(row?.score_max);
    const percent = Number(row?.percent);
    const safePercent = Number.isFinite(percent)
        ? Math.max(0, Math.min(100, Math.round(percent)))
        : Number.isFinite(score) && Number.isFinite(scoreMax) && scoreMax > 0
            ? Math.max(0, Math.min(100, Math.round((score / scoreMax) * 100)))
            : 0;
    return {
        id: String(row?.id || ''),
        category,
        category_label: CATEGORY_LABELS[category],
        title: String(row?.title || CATEGORY_LABELS[category]),
        support: String(row?.support || 'PassRousseau'),
        score: Number.isFinite(score) ? score : null,
        score_max: Number.isFinite(scoreMax) ? scoreMax : null,
        score_label: Number.isFinite(score) && Number.isFinite(scoreMax) && scoreMax > 0 ? `${score} / ${scoreMax}` : `${safePercent}%`,
        percent: safePercent,
        completed_at: row?.completed_at || row?.created_at || null
    };
}

function summarize(rows) {
    const summary = {
        tests: { completed: 0, total: 126, percent: 0 },
        courses: { completed: 0, total: 10, percent: 0 },
        mock_exams: { completed: 0, total: 12, percent: 0 }
    };
    rows.forEach((row) => {
        const bucket = summary[row.category];
        if (!bucket) return;
        bucket.completed += 1;
    });
    Object.values(summary).forEach((bucket) => {
        bucket.percent = bucket.total ? Math.min(100, Math.round((bucket.completed / bucket.total) * 100)) : 0;
    });
    return summary;
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
    try {
        const supabase = getSupabaseAdmin();
        const session = await assertSessionActive(verifySession(getBearerToken(event), ['student']), supabase);
        const result = await supabase
            .from('student_code_progress')
            .select('id,student_email,category,title,support,score,score_max,percent,completed_at,created_at')
            .eq('student_email', normalizeEmail(session.email))
            .order('completed_at', { ascending: false })
            .limit(200);

        if (result.error && isMissingProgressStorage(result.error)) {
            return response(200, { ok: true, storage_ready: false, summary: summarize([]), recent: [] });
        }
        if (result.error) throw result.error;

        const rows = (result.data || []).map(safeRow);
        return response(200, {
            ok: true,
            storage_ready: true,
            summary: summarize(rows),
            recent: rows.slice(0, 8)
        });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : 500;
        console.error('student-code-progress:', error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : 'CODE_PROGRESS_FAILED' });
    }
};

exports._test = { isMissingProgressStorage, safeRow, summarize };
