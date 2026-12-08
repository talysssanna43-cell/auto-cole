// Vehicle identifiers in old lesson notes remain valid after retirement.
const VEHICLE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const VEHICLE_FIELDS = 'id,name,registration,transmission,active_from,retired_on,is_active,created_at,updated_at';
const COST_FIELDS = 'id,vehicle_id,effective_date,hourly_rate,monthly_insurance,monthly_financing,monthly_other_costs,energy_cost_per_hour,daily_capacity_hours,cost_source,created_at';
const COST_NUMBERS = ['hourly_rate','monthly_insurance','monthly_financing','monthly_other_costs','energy_cost_per_hour','daily_capacity_hours'];

function failure(message, statusCode = 400) { const error = new Error(message); error.statusCode = statusCode; return error; }
function dateOnly(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === value ? value : null;
}
function parisDate(value = new Date()) {
    const parts = new Intl.DateTimeFormat('en-CA',{ timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit' }).formatToParts(new Date(value));
    return ['year','month','day'].map(type => parts.find(part => part.type === type).value).join('-');
}
function validVehicleId(value) { return typeof value === 'string' && VEHICLE_ID.test(value); }
function currentVehicleCosts(vehicle, date = parisDate()) {
    return [...(vehicle.cost_settings || [])].filter(row => row.effective_date <= date)
        .sort((a,b) => b.effective_date.localeCompare(a.effective_date))[0] || null;
}
function isVehicleAvailable(vehicle, date = parisDate()) {
    return Boolean(vehicle && date >= vehicle.active_from && (!vehicle.retired_on || date < vehicle.retired_on)
        && (vehicle.is_active !== false || Boolean(vehicle.retired_on)));
}
function isMissingRegistry(error) {
    return ['42P01','PGRST205','PGRST202'].includes(error?.code)
        || /(?:vehicles|vehicle_cost_settings).*schema cache|could not find.*(?:vehicles|vehicle_registry)/i.test(String(error?.message || ''));
}
async function readVehicleRegistry(supabase, { includeRetired = true } = {}) {
    async function fetchAll(table,fields,field,ascending) {
        const rows=[];
        for(let from=0;from<100000;from+=1000) {
            const result=await supabase.from(table).select(fields).order(field,{ascending}).order('id',{ascending:true}).range(from,from+999);
            if(result.error)return result;
            rows.push(...(result.data || []));
            if((result.data || []).length<1000)return {data:rows,error:null};
        }
        throw failure('VEHICLE_REGISTRY_TOO_LARGE',503);
    }
    const [vehicles,costs] = await Promise.all([
        fetchAll('vehicles',VEHICLE_FIELDS,'created_at',true),
        fetchAll('vehicle_cost_settings',COST_FIELDS,'effective_date',false)
    ]);
    if (vehicles.error || costs.error) {
        const error = vehicles.error || costs.error;
        if (isMissingRegistry(error)) throw failure('VEHICLE_REGISTRY_MIGRATION_REQUIRED',424);
        throw error;
    }
    return (vehicles.data || []).map(vehicle => {
        const entry = { ...vehicle, cost_settings:(costs.data || []).filter(row => row.vehicle_id === vehicle.id) };
        entry.current_cost_settings = currentVehicleCosts(entry);
        return entry;
    }).filter(vehicle => includeRetired || isVehicleAvailable(vehicle));
}
function sanitizeVehicle(value, creating = false) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw failure('INVALID_VEHICLE_DATA');
    const output = {};
    if (creating || Object.hasOwn(value,'name')) {
        if (typeof value.name !== 'string' || !value.name.trim() || value.name.trim().length > 120 || /[<>\x00-\x1f]/.test(value.name)) throw failure('INVALID_VEHICLE_NAME');
        output.name = value.name.trim();
    }
    if (creating || Object.hasOwn(value,'registration')) {
        if (value.registration != null && typeof value.registration !== 'string') throw failure('INVALID_VEHICLE_REGISTRATION');
        output.registration = value.registration ? value.registration.trim().toUpperCase() : null;
        if (output.registration && (!/^[A-Z0-9 -]{2,24}$/.test(output.registration))) throw failure('INVALID_VEHICLE_REGISTRATION');
    }
    if (creating || Object.hasOwn(value,'transmission')) {
        if (!['manual','auto'].includes(value.transmission)) throw failure('INVALID_VEHICLE_TRANSMISSION');
        output.transmission = value.transmission;
    }
    if (creating || Object.hasOwn(value,'active_from')) {
        output.active_from = dateOnly(value.active_from);
        if (!output.active_from) throw failure('INVALID_VEHICLE_DATE');
    }
    if (Object.hasOwn(value,'is_active')) {
        if (typeof value.is_active !== 'boolean') throw failure('INVALID_VEHICLE_DATA');
        output.is_active = value.is_active;
    }
    if (Object.hasOwn(value,'retired_on')) {
        output.retired_on = value.retired_on === null ? null : dateOnly(value.retired_on);
        if (value.retired_on !== null && !output.retired_on) throw failure('INVALID_VEHICLE_DATE');
    }
    return output;
}
function sanitizeCosts(value, required = false) {
    if (value == null && !required) return null;
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw failure('VEHICLE_COST_SETTINGS_REQUIRED');
    const result = { effective_date: dateOnly(value.effective_date) };
    if (!result.effective_date) throw failure('INVALID_VEHICLE_COST_DATE');
    for (const field of COST_NUMBERS) {
        if (!Object.hasOwn(value,field) || value[field] === '' || value[field] === null || typeof value[field] === 'boolean') throw failure('VEHICLE_COST_SETTINGS_REQUIRED');
        const number = Number(value[field]);
        if (!Number.isFinite(number) || number < 0 || number > 1000000 || (field === 'daily_capacity_hours' && (number <= 0 || number > 24))) throw failure('INVALID_VEHICLE_COST_SETTINGS');
        result[field] = Number(number.toFixed(2));
    }
    return result;
}

module.exports = { VEHICLE_FIELDS,COST_FIELDS,COST_NUMBERS,dateOnly,parisDate,validVehicleId,currentVehicleCosts,isVehicleAvailable,isMissingRegistry,readVehicleRegistry,listVehicleRecords:readVehicleRegistry,sanitizeVehicle,sanitizeCosts };
