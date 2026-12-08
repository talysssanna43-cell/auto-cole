'use strict';
const { isAbsent } = require('./lesson-attendance');
// The balance RPC includes future bookings. Partners need their actual duration
// separated from completed lessons, including 90-minute double lessons.
function summarizePartnerLessons(user,reservations,now=Date.now()){
 const minutes=Number(user.lesson_unit_minutes);
 if(![45,120].includes(minutes))throw Error('LESSON_FORMAT_REQUIRED');
 const divisor=minutes===45?45:60,goal=Number(user.hours_goal),initial=Number(user.hours_completed_initial||0);
 if(!Number.isFinite(goal)||!Number.isFinite(initial)||goal<0||initial<0)throw Error('INVALID_LESSON_BALANCE');
 let completed=initial,reserved=0;
 const seen=new Set();
 for(const row of reservations){
  if(row.lesson_contract_id!=null?String(row.lesson_contract_id)!==String(user.active_lesson_contract_id):user.active_lesson_contract_id!=null)continue;
  if(seen.has(String(row.id)))continue;seen.add(String(row.id));
  if(isAbsent(row)||!['upcoming','booked','pending','done','completed'].includes(row.status||'upcoming'))continue;
  const slot=Array.isArray(row.slots)?row.slots[0]:row.slots;
  const start=Date.parse(slot?.start_at),end=Date.parse(slot?.end_at),units=(end-start)/60000/divisor;
  if(!Number.isFinite(units)||units<=0)throw Error('INVALID_LESSON_DURATION');
  if(['done','completed'].includes(row.status)||end<=Number(now))completed+=units;
  else reserved+=units;
 }
 return {goal,completed,reserved,remaining:Math.max(0,goal-completed-reserved)};
}
module.exports={summarizePartnerLessons};
