const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, parseJsonBody, response } = require('./_lib/http');
const { dateOnly, validVehicleId, readVehicleRegistry } = require('./_lib/vehicle-registry');

const VEHICLE_COST_KINDS = new Set(['insurance', 'financing', 'energy', 'other', 'unplanned']);

const CATEGORIES = new Set([
    'Personnel',
    'Vehicules',
    'Local',
    'Informatique & logiciels',
    'Comptabilite & administratif',
    'Marketing & commercial',
    'Banque & paiements',
    'Fiscalite & taxes',
    'Pedagogie & reglementation',
    'Entretien general & fournitures',
    'Assurances',
    'Telecommunications',
    'Imprevus & pertes',
    'Amortissements hors vehicules',
    'Dirigeant'
]);

function clean(value, max = 500) {
    return String(value || '').trim().slice(0, max);
}

function validDate(value) {
    return Boolean(dateOnly(value));
}

function todayDate() {
    return new Date().toISOString().slice(0, 10);
}

function buildMotif(body) {
    return [
        `Categorie: ${clean(body.category, 80)}`,
        `Libelle: ${clean(body.label, 180)}`,
        body.vendor ? `Fournisseur: ${clean(body.vendor, 160)}` : '',
        body.reference ? `Reference: ${clean(body.reference, 120)}` : '',
        body.notes ? `Note: ${clean(body.notes, 700)}` : ''
    ].filter(Boolean).join(' | ');
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'POST') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const session = verifySession(getBearerToken(event), ['admin']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        const body = parseJsonBody(event);
        if (!body) return response(400, { ok: false, error: 'INVALID_JSON' });

        const category = clean(body.category, 80);
        const label = clean(body.label, 180);
        const date = clean(body.date || todayDate(), 20);
        const amount = Number(body.amount);
        const attachmentDataUrl = clean(body.attachmentDataUrl, 1200000);

        if (!CATEGORIES.has(category)) return response(400, { ok: false, error: 'INVALID_CATEGORY' });
        if (!label) return response(400, { ok: false, error: 'MISSING_LABEL' });
        if (!validDate(date)) return response(400, { ok: false, error: 'INVALID_DATE' });
        if (!Number.isFinite(amount) || amount <= 0) return response(400, { ok: false, error: 'INVALID_AMOUNT' });

        const vehicle = clean(body.vehicle_id, 64);
        const costKind = clean(body.vehicle_cost_kind, 30);
        if ((vehicle && (!validVehicleId(vehicle) || !VEHICLE_COST_KINDS.has(costKind))) || (!vehicle && costKind)) {
            return response(400, { ok: false, error: 'INVALID_VEHICLE_COST' });
        }
        if (vehicle) {
            const fleet = await readVehicleRegistry(supabase);
            if (!fleet.some(row => row.id === vehicle)) return response(400, { ok: false, error: 'INVALID_VEHICLE' });
        }
        const attribution = vehicle ? { vehicle_id: vehicle, vehicle_cost_kind: costKind } : {};

        const { data, error } = await supabase
            .from('expenses')
            .insert({
                instructor_name: 'ADMIN COMPTA',
                motif: buildMotif(body),
                montant: Number(amount.toFixed(2)),
                date,
                photo_url: attachmentDataUrl || clean(body.attachmentUrl, 1000) || null,
                ...attribution
            })
            .select('id, motif, montant, date, created_at, photo_url, instructor_name' + (vehicle ? ', vehicle_id, vehicle_cost_kind' : ''))
            .single();

        if (error) throw error;
        return response(200, { ok: true, expense: data });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        const status = authErrors.includes(error.message) ? 401 : error.statusCode || 500;
        console.error('admin-accounting-expense:', error.code || error.message);
        return response(status, { ok: false, error: status === 401 ? 'AUTH_REQUIRED' : status === 424 ? 'VEHICLE_REGISTRY_MIGRATION_REQUIRED' : 'ACCOUNTING_EXPENSE_FAILED' });
    }
};
