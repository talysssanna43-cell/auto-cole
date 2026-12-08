const {getSupabaseAdmin,getBearerToken,verifySession,assertSessionActive}=require('./_lib/auth');
const {handleOptions,parseJsonBody,response}=require('./_lib/http');
const {quoteStudentPackChange,failure}=require('./_lib/student-pack-change');
exports.handler=async event=>{
 const options=handleOptions(event);if(options)return options;if(event.httpMethod!=='POST')return response(405,{ok:false,error:'METHOD_NOT_ALLOWED'});
 try{
  const db=getSupabaseAdmin(),session=verifySession(getBearerToken(event),['student']);await assertSessionActive(session,db);
  const quote=await quoteStudentPackChange(db,session.email,parseJsonBody(event)?.new_pack);
  return response(200,{ok:true,amount_due_cents:quote.amount_due_cents,prior_paid_cents:quote.prior_paid_cents,total_cents:quote.total_cents,courses:quote.courses,new_goal:quote.new_goal,unit:quote.new_lesson_unit_minutes});
 }catch(error){const detail=failure(error);return response(detail?409:403,{ok:false,...(detail||{error:'PACK_CHANGE_UNAVAILABLE',message:'Le complément ne peut pas être calculé pour le moment. Aucun paiement créé.'})});}
};
