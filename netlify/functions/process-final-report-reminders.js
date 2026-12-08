const {getSupabaseAdmin}=require('./_lib/auth');
const {requireScheduledInvocation}=require('./_lib/scheduled');
const {missingFinalLessons,notifyMissingFinalReports}=require('./_lib/final-report-reminders');
const {response}=require('./_lib/http');
const {annotateLessonAttendance}=require('./_lib/lesson-attendance');
async function pages(query) {
    const rows=[];
    for(let offset=0;;offset+=200) {
        const result=await query().range(offset,offset+199);
        if(result.error) throw result.error;
        rows.push(...(result.data || []));
        if((result.data || []).length<200) return rows;
    }
}
exports.handler=async event=>{
    const denied=requireScheduledInvocation(event); if(denied) return denied;
    const db=getSupabaseAdmin(); let sent=0,failed=0;
    try {
        // Sweep outstanding lessons too, so downtime and mail failures can retry.
        const now=new Date();
        const [users,bookings,reports,claims]=await Promise.all([
            pages(()=>db.from('users').select('email,prenom,nom,hours_goal,hours_completed_initial,lesson_unit_minutes,transmission_type,forfait,active_lesson_contract_id').order('email')),
            pages(()=>db.from('reservations').select('id,email,slot_id,status,lesson_contract_id,first_name,last_name,slots!inner(id,start_at,end_at,instructor)').in('status',['upcoming','booked','pending','done','completed']).lte('slots.end_at',now.toISOString()).order('id')),
            pages(()=>db.from('lesson_reports').select('*').order('id')),
            pages(()=>db.from('final_report_reminders').select('reservation_id').eq('status','sent').order('reservation_id'))
        ]);
        const notified=new Set(claims.map(row=>String(row.reservation_id)));
        const byEmail=rows=>rows.reduce((map,row)=>{
            const email=String(row.email || row.student_email || '').toLowerCase();
            if(!map.has(email)) map.set(email,[]);
            map.get(email).push(row);return map;
        },new Map());
        const studentBookings=byEmail(await annotateLessonAttendance(db,bookings)),studentReports=byEmail(reports);
        const deadline=Date.now()+18000;
        for(const user of users) {
            const email=String(user.email || '').toLowerCase();
            const lessons=studentBookings.get(email) || [],evaluations=studentReports.get(email) || [];
            if(!missingFinalLessons(user,lessons,evaluations,now).some(row=>!notified.has(String(row.id)))) continue;
            if(sent>=10 || failed>=3 || Date.now()>=deadline) break;
            try { sent+=(await notifyMissingFinalReports(db,user,lessons,evaluations,undefined,{limit:10-sent,deadline,skip:notified})).sent; }
            catch(error) {failed++;console.error('final-report-reminder:',error.code || error.message);}
        }
        console.log('final-report-reminders:',JSON.stringify({checked:users.length,sent,failed}));
        return response(failed?500:200,{ok:!failed,sent,failed});
    }catch(error){console.error('final-report-reminders:',error.code || error.message);return response(500,{ok:false,error:'FINAL_REPORT_REMINDERS_FAILED'});}
};
