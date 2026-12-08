const { isCurrentContract } = require('./lesson-contracts');
const { isComplete, loadTransferredMockSlotIds } = require('./pending-lesson-reports');
const { getPackDefinition } = require('./catalog');
const { reportObjectiveIds, curriculumFor } = require('./student-journey');
const { sendResendEmail } = require('./exam-email');
const { annotateLessonAttendance, isAbsent } = require('./lesson-attendance');
const esc = value => String(value || '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
function missingFinalLessons(user, reservations, reports, now = new Date()) {
    const active = (reservations || []).filter(row => isCurrentContract(user,row) && ['upcoming','booked','pending','done','completed'].includes(row.status) && row.slots?.end_at);
    const completed = active.filter(row => new Date(row.slots.end_at) <= now);
    const unit = Number(user.lesson_unit_minutes) === 45 ? 45 : 60;
    const consumed = completed.reduce((sum,row) => sum + (new Date(row.slots.end_at)-new Date(row.slots.start_at))/(unit*60000),Number(user.hours_completed_initial || 0));
    const original=String(user.forfait || '').startsWith('tarif-') ? getPackDefinition(user.forfait)?.hours : null;
    const goal=Number(original || user.hours_goal);
    if (!(goal>0) || consumed < goal) return [];
    return completed.filter(row => !isAbsent(row) && !reports.some(report => String(report.reservation_id) === String(row.id) && isComplete(report)));
}
async function notifyMissingFinalReports(db, user, reservations, reports, send = sendResendEmail, {limit=10,deadline=Date.now()+18000,skip=new Set()}={}) {
    reservations = await annotateLessonAttendance(db, reservations);
    let missing = missingFinalLessons(user,reservations,reports);
    if (!missing.length) return {sent:0,missing:0};
    const transferredMocks = await loadTransferredMockSlotIds(db, missing.map(row=>({
        slot:{id:row.slot_id || row.slots?.id},reservation:{email:row.email || user.email}
    })));
    missing = missing.filter(row=>!transferredMocks.has(String(row.slot_id || row.slots?.id)));
    if (!missing.length) return {sent:0,missing:0};
    const {data:teachers,error} = await db.from('instructors').select('id,prenom,nom,email');
    if (error) throw error;
    let sent=0;
    for (const row of missing) {
        if(skip.has(String(row.id))) continue;
        if(sent>=limit || Date.now()>=deadline) break;
        const label=String(row.slots.instructor || '').trim().toLowerCase();
        const matches=(teachers || []).filter(teacher => label === String(teacher.prenom || '').trim().toLowerCase() || label === `${teacher.prenom || ''} ${teacher.nom || ''}`.trim().toLowerCase());
        if (matches.length !== 1 || !matches[0].email) continue;
        const teacher=matches[0];
        const released=await db.from('final_report_reminders').delete().eq('reservation_id',row.id).eq('status','sending').lt('created_at',new Date(Date.now()-15*60000).toISOString());
        if(released.error) throw released.error;
        const {data:claim,error:claimError}=await db.from('final_report_reminders').insert({reservation_id:row.id,instructor_email:teacher.email,status:'sending'}).select('reservation_id').maybeSingle();
        if (claimError?.code === '23505') continue;
        if (claimError) throw claimError;
        if (!claim) continue;
        try {
            const report=reports.find(item=>String(item.reservation_id)===String(row.id));
            const titles=new Map(curriculumFor(user).flatMap(group=>group.objectives.map(objective=>[objective.id,objective.title])));
            const ids=reportObjectiveIds(report).filter(id=>![1,3].includes(Number(report?.competencies?.[id])));
            const date=new Date(row.slots.start_at).toLocaleString('fr-FR',{timeZone:'Europe/Paris'});
            const student=`${user.prenom || row.first_name || ''} ${user.nom || row.last_name || ''}`.trim();
            const url=`${String(process.env.SITE_URL || 'https://autoecolebreteuil.com').replace(/\/$/,'')}/espace-moniteur.html?bilanSlot=${encodeURIComponent(row.slot_id || row.slots.id)}`;
            await send({to:teacher.email,subject:`Bilan à compléter : ${student} a terminé son pack`,
                idempotencyKey:`final-report-${row.id}`,timeoutMs:10000,
                html:`<p>Bonjour ${esc(teacher.prenom)},</p><p>${esc(student)} a terminé tous les cours de son pack.</p><p><strong>Tu dois compléter le bilan de ton cours du ${esc(date)} pour que l’élève puisse consulter son bilan final.</strong></p>${ids.length ? `<ul>${ids.map(id=>`<li>${esc(titles.get(id) || id)}</li>`).join('')}</ul>` : '<p>Ouvre ce cours pour compléter ses thèmes et ses évaluations.</p>'}<p><a href="${esc(url)}">Compléter le bilan de ce cours</a></p>`});
            const result=await db.from('final_report_reminders').update({status:'sent',sent_at:new Date().toISOString()}).eq('reservation_id',row.id);
            if(result.error) throw result.error;
            sent++;
            skip.add(String(row.id));
        } catch(error) {
            await db.from('final_report_reminders').delete().eq('reservation_id',row.id).eq('status','sending');
            throw error;
        }
    }
    return {sent,missing:missing.length};
}
module.exports={missingFinalLessons,notifyMissingFinalReports};
