const { assertSessionActive,getBearerToken,getSupabaseAdmin,verifySession } = require('./_lib/auth');
const { handleOptions,parseJsonBody,response } = require('./_lib/http');
const { dateOnly,parisDate,validVehicleId,sanitizeVehicle,sanitizeCosts,readVehicleRegistry,isMissingRegistry } = require('./_lib/vehicle-registry');

const CONFLICTS = new Set(['VEHICLE_HAS_FUTURE_BOOKINGS','VEHICLE_HISTORY_DATE_CONFLICT','VEHICLE_COST_DATE_CONFLICT','VEHICLE_REGISTRATION_EXISTS','VEHICLE_HAS_HISTORY','VEHICLE_REACTIVATION_REQUIRES_NEW_ENTRY','VEHICLE_CREATE_REQUEST_CONFLICT']);
function statusFor(error) {
    if (['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','FORBIDDEN','ACCOUNT_DISABLED'].includes(error.message)) return 401;
    if (error.statusCode) return error.statusCode;
    if (CONFLICTS.has(error.message) || error.code === '23505') return 409;
    if (error.message === 'VEHICLE_NOT_FOUND') return 404;
    if (isMissingRegistry(error)) return 424;
    if (/^INVALID_VEHICLE|^VEHICLE_COST_SETTINGS_REQUIRED/.test(error.message)) return 400;
    return 500;
}
exports.handler = async event => {
    const options = handleOptions(event); if (options) return options;
    try {
        const session = verifySession(getBearerToken(event),['admin']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session,supabase);
        if (event.httpMethod === 'GET') return response(200,{ok:true,vehicles:await readVehicleRegistry(supabase)});
        if (!['POST','PUT','DELETE'].includes(event.httpMethod)) return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
        const body = event.body ? parseJsonBody(event) : {};
        if (!body) return response(400,{ok:false,error:'INVALID_BODY'});
        const id = body.id || event.queryStringParameters?.id || null;
        if (id !== null && !validVehicleId(id)) return response(400,{ok:false,error:'INVALID_VEHICLE_ID'});
        if ((event.httpMethod === 'PUT' || event.httpMethod === 'DELETE') && !id) return response(400,{ok:false,error:'INVALID_VEHICLE_ID'});
        const creating = event.httpMethod === 'POST' && !id;
        const requestId=typeof body.request_id==='string' ? body.request_id.toLowerCase() : '';
        if (creating && !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(requestId)) {
            return response(400,{ok:false,error:'INVALID_VEHICLE_REQUEST_ID'});
        }
        const vehicle = event.httpMethod === 'DELETE'
            ? {is_active:false,retired_on:dateOnly(body.retired_on || event.queryStringParameters?.retired_on || parisDate())}
            : sanitizeVehicle(body.vehicle || body,creating);
        if (event.httpMethod === 'DELETE' && !vehicle.retired_on) return response(400,{ok:false,error:'INVALID_VEHICLE_DATE'});
        const costs = event.httpMethod === 'DELETE' ? null : sanitizeCosts(body.cost_settings,creating);
        const result = await supabase.rpc('admin_save_vehicle_registry',{
            p_id:creating ? `vehicle-${requestId}` : id,p_vehicle:vehicle,p_costs:costs,p_actor_email:session.email,p_create:creating
        });
        if (result.error) throw result.error;
        const vehicles = await readVehicleRegistry(supabase);
        return response(200,{ok:true,vehicle:vehicles.find(row => row.id === result.data?.id) || result.data,vehicles});
    } catch (error) {
        const status = statusFor(error);
        const reason = status === 401 ? 'AUTH_REQUIRED' : status === 424 ? 'VEHICLE_REGISTRY_MIGRATION_REQUIRED'
            : error.code === '23505' ? 'VEHICLE_REGISTRATION_EXISTS' : status === 500 ? 'ADMIN_VEHICLES_FAILED' : error.message;
        if (status === 500) console.error('admin-vehicles:',error.code || 'UNEXPECTED_ERROR');
        return response(status,{ok:false,error:reason});
    }
};
exports._test = { statusFor };
