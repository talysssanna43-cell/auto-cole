const auth=require('./_lib/auth');
const {handleOptions,response}=require('./_lib/http');
const {isRegistrationNotification}=require('./_lib/analytics-pack-reconciliation');
const {packCategory}=require('./_lib/analytics-metrics');
const {getPack}=require('./_lib/pack-change');
const paris=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit'});
function monthOf(value){const date=new Date(value);if(!Number.isFinite(+date))return '';const p=Object.fromEntries(paris.formatToParts(date).map(x=>[x.type,x.value]));return p.year+'-'+p.month;}
const evolution=(count,previous)=>previous?Math.round((count-previous)/previous*10000)/100:count?null:0;
function aggregate(rows,year,selectedMonth=''){
 const records=rows.filter(isRegistrationNotification).map(row=>({...row,month:monthOf(row.created_at)}));
 const current=records.filter(row=>row.month.startsWith(year+'-')),previous=records.filter(row=>row.month.startsWith((year-1)+'-'));
 const months=Array.from({length:12},(_,i)=>{const suffix=String(i+1).padStart(2,'0'),month=year+'-'+suffix,count=current.filter(row=>row.month===month).length,previous_count=previous.filter(row=>row.month===(year-1)+'-'+suffix).length;return {month,label:new Date(Date.UTC(year,i,15)).toLocaleDateString('fr-FR',{month:'long',timeZone:'Europe/Paris'}),count,previous_count,evolution_percent:evolution(count,previous_count)};});
 const detail=selectedMonth?current.filter(row=>row.month===selectedMonth):current;
 const group=key=>{const map=new Map();detail.forEach(row=>{const label=key(row);map.set(label,(map.get(label)||0)+1);});return [...map].map(([label,count])=>({label,count})).sort((a,b)=>b.count-a.count||a.label.localeCompare(b.label));};
 return {year,total:current.length,previous_total:previous.length,evolution_percent:evolution(current.length,previous.length),months,selected_month:selectedMonth||null,detail_total:detail.length,
  basis:'approved_registrations_excluding_balance_additions_and_standalone_lessons',
  details:{packs:group(row=>getPack(row.pack)?.label || 'Autre formule'),transmissions:group(row=>({auto:'Boîte automatique',manual:'Boîte manuelle',code:'Code de la route',am:'Permis AM'}[packCategory(row)]||'Autre')),months:selectedMonth?months.filter(row=>row.month===selectedMonth):months}};
}
function createHandler(deps={}){return async event=>{
 const options=handleOptions(event);if(options)return options;if(event.httpMethod!=='GET')return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
 try{
  const session=(deps.verify||auth.verifySession)(auth.getBearerToken(event),['admin','marketing']);const db=(deps.getDb||auth.getSupabaseAdmin)();await(deps.active||auth.assertSessionActive)(session,db);
  const currentYear=Number(new Intl.DateTimeFormat('en',{timeZone:'Europe/Paris',year:'numeric'}).format(new Date()));
  const year=Number(event.queryStringParameters?.year || currentYear),month=String(event.queryStringParameters?.month||'');
  if(!Number.isInteger(year)||year<2020||year>currentYear+1||(month&&!new RegExp('^'+year+'-(0[1-9]|1[0-2])$').test(month)))return response(400,{ok:false,error:'INVALID_PERIOD'});
  const rows=[];for(let offset=0;offset<20000;offset+=1000){const result=await db.from('inscription_notifications').select('id,created_at,pack,status,transmission_type').gte('created_at',(year-2)+'-12-31T23:00:00Z').lt('created_at',year+'-12-31T23:00:00Z').order('created_at',{ascending:true}).range(offset,offset+999);if(result.error)throw result.error;rows.push(...(result.data||[]));if(!result.data||result.data.length<1000)return response(200,{ok:true,...aggregate(rows,year,month)});}
  throw Error('RESULT_LIMIT');
 }catch(error){const forbidden=error.message==='FORBIDDEN',unauthorized=['AUTH_REQUIRED','INVALID_SESSION','SESSION_EXPIRED','ACCOUNT_DISABLED'].includes(error.message);return response(forbidden?403:unauthorized?401:503,{ok:false,error:forbidden?'FORBIDDEN':unauthorized?'AUTH_REQUIRED':'MARKETING_DATA_UNAVAILABLE'});}
};}
exports.handler=createHandler();exports._test={createHandler,aggregate};
