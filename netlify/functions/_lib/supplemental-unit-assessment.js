const UNIT_MS = 45 * 60000;
const OBJECTIVE = /^c(1_[1-9]|2_[1-8]|3_[1-9])$/;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/;
const invalid = () => new Error('SUPPLEMENTAL_UNIT_ASSESSMENTS_INVALID');
const time = value => value == null || value === '' ? NaN : new Date(value).getTime();

function normalizeUnitAssessments(value, { unitCount = 64, now, startAt } = {}) {
    if (!Number.isInteger(Number(unitCount)) || Number(unitCount) < 1 || Number(unitCount) > 64 || !Array.isArray(value)
        || value.length > Number(unitCount)) throw invalid();
    const start = time(startAt), cutoff = now === undefined ? Infinity : time(now);
    if (now !== undefined && !Number.isFinite(cutoff)) throw invalid();
    const seen = new Set();
    return value.map(fact => {
        if (!fact || typeof fact !== 'object' || Array.isArray(fact)
            || Object.keys(fact).some(key => !['unit_index', 'objective_id', 'level', 'assessed_at', 'summary_only'].includes(key))
            || !Number.isInteger(fact.unit_index) || fact.unit_index < 1 || fact.unit_index > Number(unitCount)
            || seen.has(fact.unit_index) || (fact.summary_only === true ? fact.objective_id !== null || fact.level !== null
                : typeof fact.objective_id !== 'string' || !OBJECTIVE.test(fact.objective_id) || ![1, 3].includes(fact.level)
                    || Object.hasOwn(fact, 'summary_only'))
            || typeof fact.assessed_at !== 'string' || !ISO.test(fact.assessed_at)) throw invalid();
        const assessed = time(fact.assessed_at);
        const [year, month, day] = fact.assessed_at.slice(0, 10).split('-').map(Number);
        const calendar = new Date(Date.UTC(year, month - 1, day));
        if (!Number.isFinite(assessed) || calendar.getUTCFullYear() !== year || calendar.getUTCMonth() !== month - 1 || calendar.getUTCDate() !== day
            || assessed > cutoff || Number.isFinite(start) && assessed < start + fact.unit_index * UNIT_MS) throw invalid();
        seen.add(fact.unit_index);
        // Keep immutable database timestamps byte-for-byte, including their
        // PostgreSQL microseconds; Date normalization would lose that evidence.
        return { unit_index: fact.unit_index, objective_id: fact.objective_id, level: fact.level,
            ...(fact.summary_only === true ? { summary_only: true } : {}), assessed_at: fact.assessed_at };
    }).sort((a, b) => a.unit_index - b.unit_index);
}

function hasUnitAssessmentModel(report) {
    return report?.supplemental_unit_count != null || Array.isArray(report?.supplemental_unit_assessments) && report.supplemental_unit_assessments.length > 0;
}

function unitAssessmentFacts(report, options = {}) {
    if (!hasUnitAssessmentModel(report)) return [];
    try {
        // Validate the stored envelope independently of a viewing cutoff. A later
        // fact is simply not visible yet, rather than invalidating earlier facts.
        const facts = normalizeUnitAssessments(report.supplemental_unit_assessments || [], {
            unitCount: Number(report.supplemental_unit_count), ...(options.startAt ? { startAt: options.startAt } : {})
        });
        const cutoff = options.now === undefined ? Infinity : time(options.now);
        return facts.filter(fact => time(fact.assessed_at) <= cutoff);
    } catch (_) { return []; }
}

/** null means the legacy whole-reservation predicate still applies. */
function unitAssessmentComplete(report) {
    if (!hasUnitAssessmentModel(report)) return null;
    const count = Number(report.supplemental_unit_count), facts = unitAssessmentFacts(report);
    return Number.isInteger(count) && count > 0 && count <= 64 && facts.length === count
        && facts.every((fact, index) => fact.unit_index === index + 1);
}

function unitAssessmentFor(report, unitIndex, options = {}) {
    return unitAssessmentFacts(report, options).find(fact => fact.unit_index === Number(unitIndex)) || null;
}

/**
 * Scalar competencies are only a compatibility projection for unit reports.
 * Expand immutable facts at the physical unit end before calculating levels.
 * A late assessment of an older course cannot override a later performance,
 * and a later unit's grade never appears at the beginning of its reservation.
 */
function expandUnitAssessmentReports(reports, options = {}) {
    return (Array.isArray(reports) ? reports : []).flatMap((report, index) => {
        if (report?._supplemental_unit_fact || !hasUnitAssessmentModel(report)) return [report];
        const facts = unitAssessmentFacts(report, options);
        const key = String(report.reservation_id || report.id || `anonymous-${index}`);
        const start = time(report.lesson_date);
        const expanded = facts.filter(fact => fact.summary_only !== true).map(fact => ({ ...report,
            id: `${report.id || key}:unit:${fact.unit_index}`,
            reservation_id: `${key}:unit:${fact.unit_index}`,
            original_reservation_id: report.reservation_id || null,
            lesson_date: Number.isFinite(start) ? new Date(start + fact.unit_index * UNIT_MS).toISOString() : fact.assessed_at,
            updated_at: fact.assessed_at, supplemental_unit_assessed_at: fact.assessed_at,
            target_objective_ids: [fact.objective_id], competencies: { [fact.objective_id]: fact.level },
            supplemental_unit_index: fact.unit_index, _supplemental_unit_fact: true,
            supplemental_unit_assessments: undefined, supplemental_unit_count: undefined
        }));
        const actual = new Set(facts.map(fact => fact.objective_id));
        const pending = (Array.isArray(report.target_objective_ids) ? report.target_objective_ids : [])
            .filter(objective => typeof objective === 'string' && OBJECTIVE.test(objective) && !actual.has(objective));
        if (pending.length || !facts.length) expanded.push({ ...report,
            id: `${report.id || key}:pending-units`, reservation_id: `${key}:pending-units`,
            original_reservation_id: report.reservation_id || null,
            target_objective_ids: [...new Set(pending)], competencies: {},
            _supplemental_unit_fact: true, _supplemental_pending_units: true,
            supplemental_unit_assessments: undefined, supplemental_unit_count: undefined
        });
        return expanded;
    });
}

module.exports = { normalizeUnitAssessments, hasUnitAssessmentModel, unitAssessmentFacts,
    unitAssessmentComplete, unitAssessmentFor, expandUnitAssessmentReports };
