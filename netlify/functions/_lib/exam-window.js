const { getPackDefinition, getOfficialHours } = require('./catalog');
const { isCurrentContract } = require('./lesson-contracts');
const { loadLessonReports, summarizeCompetencies, reportObjectiveIds } = require('./student-journey');
const { isComplete } = require('./pending-lesson-reports');
const { annotateLessonAttendance, isAbsent } = require('./lesson-attendance');
const DAY = 86400000;
const activeStatuses = ['upcoming','booked','pending','done','completed'];
const messages = {
    EXAM_DEADLINE_EXPIRED: 'Le délai d’examen de ce pack est dépassé. Un nouveau pack est nécessaire pour bénéficier d’un nouveau délai.',
    EXAM_TRAINING_DEADLINE_EXPIRED: 'Les cours du pack accéléré n’ont pas été terminés dans le mois. Contacte l’agence pour une nouvelle formule.',
    EXAM_DATES_REQUIRE_REVIEW: 'Les dates de ce pack doivent être vérifiées par l’agence avant de confirmer un délai d’examen.',
    EXAM_ASSESSMENTS_REQUIRED: 'Le moniteur doit compléter tous les bilans et valider les compétences pratiques avant la demande d’examen.'
};
function packDays(pack) {
    const value = String(pack || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
    if (value.includes('express')) return 7;
    return /premium|accelere/.test(value) ? 30 : 365;
}
function scopeFor(user) { return user.active_lesson_contract_id || 'legacy'; }
function calculateWindow(user, reservations, reports, now = new Date(), contract = null) {
    const definition = getPackDefinition(user.forfait);
    if(!contract?.original_courses && !String(user.forfait).startsWith('tarif-') && getOfficialHours(user.forfait).length>1) return {status:'review',reason:'EXAM_DATES_REQUIRE_REVIEW'};
    const included = Number(contract?.original_courses || definition?.hours || 0);
    const days = packDays(user.forfait);
    const rows = reservations.filter(row => isCurrentContract(user,row) && activeStatuses.includes(row.status)
        && new Date(row.slots?.end_at).getTime() <= now.getTime())
        .sort((a,b)=>new Date(a.slots.end_at)-new Date(b.slots.end_at) || String(a.id).localeCompare(String(b.id)));
    if (!included || !rows.length || Number(user.hours_completed_initial || 0)>0) return {status:'review',reason:'EXAM_DATES_REQUIRE_REVIEW'};
    const seconds = Number(user.lesson_unit_minutes)===45 ? 2700 : 3600;
    let used=0; const original=[];
    for(const row of rows) {
        if (used>=included) break;
        const duration=(new Date(row.slots.end_at)-new Date(row.slots.start_at))/1000;
        if (!(duration>0) || duration%seconds!==0) return {status:'review',reason:'EXAM_DATES_REQUIRE_REVIEW'};
        original.push(row); used+=duration/seconds;
    }
    if (used<included) return {status:'training',reason:'EXAM_ASSESSMENTS_REQUIRED'};
    const startedAt=new Date(original[0].slots.start_at);
    const trainingDeadline=days<=30 ? new Date(startedAt.getTime()+30*DAY) : null;
    if (trainingDeadline && new Date(original.at(-1).slots.end_at)>trainingDeadline) return {status:'expired',reason:'EXAM_TRAINING_DEADLINE_EXPIRED'};
    const attendedOriginal=original.filter(row=>!isAbsent(row));
    if(!attendedOriginal.every(row=>reports.some(report=>String(report.reservation_id)===String(row.id) && isComplete(report)))) return {status:'training',reason:'EXAM_ASSESSMENTS_REQUIRED'};
    const acquired=attendedOriginal.filter(row=>reports.some(report=>String(report.reservation_id)===String(row.id) && isComplete(report)
        && reportObjectiveIds(report).some(id=>Number(report.competencies?.[id])===3)));
    if (!acquired.length) return {status:'review',reason:'EXAM_DATES_REQUIRE_REVIEW'};
    const anchor=acquired.at(-1);
    const anchorAt=new Date(anchor.slots.end_at);
    const deadline=new Date(anchorAt.getTime()+days*DAY);
    return {status:deadline<now?'expired':'valid',reason:deadline<now?'EXAM_DEADLINE_EXPIRED':null,
        pack:user.forfait,included_lessons:included,pack_started_at:startedAt.toISOString(),
        training_deadline_at:trainingDeadline?.toISOString() || null,exam_anchor_at:anchorAt.toISOString(),
        anchor_reservation_id:anchor.id,deadline_at:deadline.toISOString(),deadline_days:days};
}
async function loadWindow(db, studentEmail, {now = new Date(), requireReady = false, examAt = null} = {}) {
    const emailPattern=String(studentEmail).toLowerCase().replace(/[\\%_]/g,'\\$&');
    const fields='id,email,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes,transmission_type,active_lesson_contract_id';
    let profile=await db.from('users').select(fields+',pack_amendment_id').ilike('email',emailPattern).maybeSingle();
    // Keep the existing path operational before the cash-pack migration is installed.
    if(['42703','PGRST204'].includes(profile.error?.code)) profile=await db.from('users').select(fields).ilike('email',emailPattern).maybeSingle();
    if(profile.error) throw profile.error;
    if(!profile.data) throw Object.assign(new Error('STUDENT_NOT_FOUND'),{statusCode:404});
    const user={...profile.data,email:studentEmail.toLowerCase()};
    const bookings={data:[]};
    for(let offset=0;;offset+=200) {
        const result=await db.from('reservations').select('id,status,lesson_contract_id,slots(start_at,end_at)').ilike('email',emailPattern).order('id').range(offset,offset+199);
        if(result.error) throw result.error;
        bookings.data.push(...(result.data || []));
        if((result.data || []).length<200) break;
    }
    bookings.data=await annotateLessonAttendance(db,bookings.data);
    const absentIds=new Set(bookings.data.filter(isAbsent).map(row=>String(row.id)));
    const reports=(await loadLessonReports(db,user.email,false,user.id)).filter(report=>!absentIds.has(String(report.reservation_id)));
    let amendment=null;
    if(user.pack_amendment_id) {
        const result=await db.from('admin_pack_change_operations').select('id,quote,contract_id').eq('id',user.pack_amendment_id).eq('user_email',user.email).eq('applied',true).maybeSingle();
        if(result.error) throw result.error;
        if(result.data?.quote?.mode==='amendment' && result.data.quote.new_pack===user.forfait
            && (result.data.contract_id || null)===(user.active_lesson_contract_id || null)) amendment=result.data;
    }
    const scope=scopeFor(user)+(amendment?':amendment:'+amendment.id:'');
    const saved=await db.from('exam_deadline_entitlements').select('*').eq('user_email',user.email).eq('contract_scope',scope).maybeSingle();
    if(saved.error) throw saved.error;
    let contract=null;
    if(user.active_lesson_contract_id) {
        const result=await db.from('lesson_contracts').select('id,pack_order_id,pack_purchase_orders!lesson_contracts_pack_order_id_fkey(courses)').eq('id',user.active_lesson_contract_id).maybeSingle();
        if(result.error) throw result.error;
        const order=Array.isArray(result.data?.pack_purchase_orders)?result.data.pack_purchase_orders[0]:result.data?.pack_purchase_orders;
        contract={original_courses:order?.courses};
    }
    if(amendment) contract={original_courses:Number(amendment.quote.courses)};
    let window=saved.data ? {...saved.data,deadline_days:packDays(saved.data.pack),status:new Date(saved.data.deadline_at)<now?'expired':'valid',reason:new Date(saved.data.deadline_at)<now?'EXAM_DEADLINE_EXPIRED':null}
        : calculateWindow(user,bookings.data || [],reports,now,contract);
    if(window.pack && window.pack!==user.forfait) window={status:'review',reason:'EXAM_DATES_REQUIRE_REVIEW'};
    // Freeze the original deadline before extra courses are purchased. Never update it after a top-up.
    if(!saved.data && window.deadline_at) {
        const {status,reason,deadline_days,...dates}=window;
        const inserted=await db.from('exam_deadline_entitlements').insert({user_email:user.email,contract_scope:scope,...dates}).select('*').maybeSingle();
        if(inserted.error && inserted.error.code!=='23505') throw inserted.error;
        if(inserted.error?.code==='23505') return loadWindow(db,studentEmail,{now,requireReady,examAt});
    }
    const current=(bookings.data || []).filter(row=>!isAbsent(row) && isCurrentContract(user,row) && activeStatuses.includes(row.status) && new Date(row.slots?.end_at)<=now);
    const practical=summarizeCompetencies(reports.filter(report=>report.published===true),user).items.filter(group=>['c1','c2','c3'].includes(group.id));
    const ready=practical.length===3 && practical.every(group=>group.validated)
        && current.length>0 && current.every(row=>reports.some(report=>String(report.reservation_id)===String(row.id) && isComplete(report)));
    window.practical_ready=ready;
    if(examAt && window.deadline_at && new Date(examAt)>new Date(window.deadline_at)) window={...window,status:'expired',reason:'EXAM_DEADLINE_EXPIRED'};
    if(requireReady && (!ready || window.status!=='valid')) throw Object.assign(new Error(window.reason || 'EXAM_ASSESSMENTS_REQUIRED'),{statusCode:409,publicMessage:messages[window.reason || 'EXAM_ASSESSMENTS_REQUIRED']});
    return window;
}
module.exports={calculateWindow,loadWindow,packDays,messages};
