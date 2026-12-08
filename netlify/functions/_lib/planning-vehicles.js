// Scheduling needs resource metadata, never the fleet's financial settings.
const FIELDS='id,name,registration,transmission,active_from,retired_on,is_active';
const LEGACY_VEHICLES=Object.freeze([
 {id:'c3-1',name:'C3 N°1 EW-426-SR',registration:'EW-426-SR',transmission:'manual'},
 {id:'c3-2',name:'C3 N°2 permis',registration:null,transmission:'manual'},
 {id:'c4',name:'Boîte auto n°1',registration:null,transmission:'auto'},
 {id:'auto-2',name:'Boîte auto n°2',registration:null,transmission:'auto'}
].map(vehicle=>Object.freeze({...vehicle,active_from:'1900-01-01',retired_on:null,is_active:true})));
function missingVehicleTable(error) {
 const message=String(error?.message || '');
 return error?.code==='42P01' && (!message || /\bvehicles\b/.test(message))
     || error?.code==='PGRST205' && /(?:public\.)?vehicles\b/i.test(message);
}
async function readPlanningVehicles(supabase) {
 const rows=[];
 for(let from=0;from<100000;from+=1000) {
  const {data,error}=await supabase.from('vehicles').select(FIELDS).order('id',{ascending:true}).range(from,from+999);
  if(error) {
   if(missingVehicleTable(error))return LEGACY_VEHICLES.map(row=>({...row}));
   throw error;
  }
  rows.push(...(data || []));
  if((data || []).length<1000)return rows;
 }
 throw new Error('VEHICLE_REGISTRY_TOO_LARGE');
}
function parisDate(value) {
 const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(value));
 return ['year','month','day'].map(type=>parts.find(part=>part.type===type).value).join('-');
}
function vehicleAvailableForRange(vehicle,start,end=start) {
 if(!vehicle)return false;
 const from=new Date(start),to=new Date(end);
 if(!Number.isFinite(from.getTime()) || !Number.isFinite(to.getTime()) || to<from)return false;
 const startDate=parisDate(from),endDate=parisDate(to);
 const finalParts=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/Paris',hourCycle:'h23',hour:'2-digit',minute:'2-digit',second:'2-digit'}).format(to);
 return Boolean(startDate>=vehicle.active_from
   && (!vehicle.retired_on || startDate<vehicle.retired_on)
   && (!vehicle.retired_on || endDate<vehicle.retired_on || endDate===vehicle.retired_on && finalParts==='00:00:00' && to.getMilliseconds()===0)
   && (vehicle.is_active!==false || Boolean(vehicle.retired_on)));
}
function planningVehicleId(value,vehicles=LEGACY_VEHICLES) {
 const raw=String(value || '').toLowerCase().trim();
 const exact=vehicles.find(vehicle=>vehicle.id===raw);
 if(exact)return exact.id;
 const legacyId=/ew[- ]426[- ]sr|c3 n[\u00b0 ]?1/.test(raw)?'c3-1'
  :/c3 n[\u00b0 ]?2|c3 2/.test(raw) || raw.includes('c3') && raw.includes('permis')?'c3-2':null;
 return legacyId && vehicles.some(vehicle=>vehicle.id===legacyId)?legacyId:null;
}
module.exports={FIELDS,LEGACY_VEHICLES,missingVehicleTable,readPlanningVehicles,vehicleAvailableForRange,planningVehicleId,parisDate};
