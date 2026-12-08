'use strict';
const { getCurrentPack, getPack } = require('./pack-change');
const { annotateLessonAttendance } = require('./lesson-attendance');
const { PACK_PRICES_CENTS, TARIF_PACK_PRICES_CENTS, getBaseAmount, getHourlyPriceCents } = require('./catalog');
const { PARTNER_THEORY_EXAM_CENTS, PARTNER_CODE_PREPARATION_CENTS, MAX_QUOTE_AMOUNT_CENTS } = require('./quote-document');
const { curriculumPackLessonCount } = require('./student-journey');
const { listFinancedPacks } = require('../../../assets/js/financed-pack-prices');
const clean = (value, max=180) => String(value ?? '').trim().slice(0,max);
const email = value => clean(value,254).toLowerCase();
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
const PUBLIC_ORG = 'id,name,email,telephone,prenom,nom,address,is_active,created_at';
const missing = error => ['42P01','PGRST205'].includes(error?.code);
async function read(query) { const result=await query;if(result.error)throw result.error;return result.data; }
async function rows(factory) {
 const result=[];for(let offset=0;;offset+=200){const page=await read(factory().range(offset,offset+199));result.push(...page);if(page.length<200)return result;}
}
function account(body) {
 const value={name:clean(body.name),email:email(body.email),telephone:clean(body.telephone,30),prenom:clean(body.prenom,100),nom:clean(body.nom,100),address:clean(body.address,500)};
 if(value.name.length<2||!validEmail(value.email)||!value.prenom||!value.nom||value.telephone.replace(/\D/g,'').length<8||value.address.length<6)throw Error('INVALID_PARTNER');
 return value;
}
function period(query={}) {
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const date=/^\d{4}-\d{2}-\d{2}$/;
 const from=query.from||today.slice(0,4)+'-01-01',to=query.to||today;
 if(!date.test(from)||!date.test(to)||from>to||![from,to].every(v=>new Date(v+'T12:00:00Z').toISOString().slice(0,10)===v)||Number(to.slice(0,4))-Number(from.slice(0,4))>10)throw Error('INVALID_PERIOD');
 return {from,to};
}
const parisDay=value=>new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Paris',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(value));
function metrics(candidates,quotes,range) {
 const inside=value=>{const day=parisDay(value);return day>=range.from&&day<=range.to;};
 const selected=candidates.filter(row=>inside(row.referred_at));
 const bins=new Map();
 for(let value=new Date(range.from.slice(0,7)+'-01T12:00:00Z');value.toISOString().slice(0,7)<=range.to.slice(0,7);value.setUTCMonth(value.getUTCMonth()+1))bins.set(value.toISOString().slice(0,7),{period:value.toISOString().slice(0,7),referred:0,enrolled:0,quotes:0});
 for(const row of selected){const bin=bins.get(parisDay(row.referred_at).slice(0,7));bin.referred++;}
 for(const row of candidates.filter(row=>row.linked_at&&inside(row.linked_at)))bins.get(parisDay(row.linked_at).slice(0,7)).enrolled++;
 for(const row of quotes.filter(row=>inside(row.created_at)))bins.get(parisDay(row.created_at).slice(0,7)).quotes++;
 return {referred:selected.length,enrolled:candidates.filter(row=>row.linked_at&&inside(row.linked_at)).length,quotes:quotes.filter(row=>inside(row.created_at)).length,series:[...bins.values()]};
}
function examFeeOptions(pack) {
 const base = Math.round(pack.price * 100);
 const accompaniment = PACK_PRICES_CENTS[`carte-accompagnement-${pack.transmission}`];
 return {
  theory_cents: PARTNER_THEORY_EXAM_CENTS,
  preparation_cents: PARTNER_CODE_PREPARATION_CENTS,
  accompaniment_cents: accompaniment,
  with_code_total_cents: base + accompaniment + PARTNER_CODE_PREPARATION_CENTS + PARTNER_THEORY_EXAM_CENTS,
  without_code_total_cents: base + accompaniment
 };
}
const additionalLessonUnitCents = pack => pack.courses > 0 ? getHourlyPriceCents(pack.transmission) : 0;
function validateAdditionalLessonQuantity(quantity, pack) {
 if (!Number.isSafeInteger(quantity) || quantity < 0 || (quantity > 0 && !additionalLessonUnitCents(pack))) {
  throw Error('INVALID_QUOTE_ADDITIONAL_LESSONS');
 }
 return quantity;
}
function pricePartnerOffer(pack, codeOption, additionalCourses = 0) {
 if (!['with_code', 'without_code'].includes(codeOption)) throw Error('INVALID_QUOTE_CODE_OPTION');
 validateAdditionalLessonQuantity(additionalCourses, pack);
 const fees = examFeeOptions(pack);
 const withCode = codeOption === 'with_code';
 const examBundle = {
  version: 1, codeOption, baseCents: Math.round(pack.price * 100),
  accompanimentCents: fees.accompaniment_cents,
  preparationCents: withCode ? fees.preparation_cents : 0,
  theoryCents: withCode ? fees.theory_cents : 0
 };
 const unitCents = additionalLessonUnitCents(pack);
 const additionalCents = unitCents * additionalCourses;
 const amountCents = (withCode ? fees.with_code_total_cents : fees.without_code_total_cents) + additionalCents;
 if (amountCents > MAX_QUOTE_AMOUNT_CENTS) throw Error('INVALID_QUOTE_ADDITIONAL_LESSONS');
 return { amountCents, examBundle, ...(additionalCourses ? { additionalLessons: {
  baseCourses:pack.courses, additionalCourses, totalCourses:pack.courses + additionalCourses, unitCents, amountCents:additionalCents
 } } : {}) };
}
function offers() {
 const names = { chill: 'Chill', premium: 'Premium', accelere: 'Accéléré' };
 const standard = listFinancedPacks().map(({ tier, transmission, courses, price }) => {
  const gearbox = transmission === 'auto' ? '-auto' : '';
  const id = `tarif-${tier}${gearbox}-${courses}`;
  const label = `${names[tier]} boîte ${gearbox ? 'automatique' : 'manuelle'} - ${courses} cours`;
  return { id, label, courses, transmission, price };
 });
 const accompanied = Object.entries(TARIF_PACK_PRICES_CENTS)
  .filter(([base]) => /^(?:aac|supervisee)(?:-|$)/.test(base))
  .flatMap(([base, prices]) => Object.keys(prices).map(n => getPack(`tarif-${base}-${n}`)))
  .filter(Boolean)
  .map(pack => ({ ...pack, price: getBaseAmount({ hours: pack.courses, transmission: pack.transmission }, pack.id) / 100 }));
 return [...standard, ...accompanied].map(pack => ({
  ...pack, exam_fees: examFeeOptions(pack), additional_lesson_unit_cents: additionalLessonUnitCents(pack)
 }));
}
async function candidateProgress(db,candidate) {
 if(!candidate.student_id)return {...candidate,progress:null};
 // The admin link, plus both identifiers, must still identify the same account.
 const user=await read(db.from('users').select('id,email,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes,active_lesson_contract_id,account_deleted_at').eq('id',candidate.student_id).maybeSingle());
 if(!user||user.account_deleted_at||email(user.email)!==email(candidate.email))return {...candidate,progress:null,link_unavailable:true};
 const minutes=Number(user.lesson_unit_minutes);
 const formatKnown=[45,120].includes(minutes);
 const emailPattern=email(user.email).replace(/[\\%_]/g,'\\$&');
 const { loadSupplementalContext, missingMigration } = require('./supplemental-lesson-storage');
 const { buildSupplementalLessonPlan } = require('./supplemental-lesson-plan');
 const [reservations,registration]=await Promise.all([
  formatKnown?rows(()=>{let query=db.from('reservations').select('id,status,lesson_contract_id,slots(start_at,end_at)').ilike('email',emailPattern).order('id');return user.active_lesson_contract_id?query.eq('lesson_contract_id',user.active_lesson_contract_id):query.is('lesson_contract_id',null);}):Promise.resolve([]),
  read(db.from('inscription_notifications').select('code_obtained').ilike('user_email',emailPattern).in('status',['approved','accepted']).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(1).maybeSingle())
 ]);
 const [exams,code,attendance]=await Promise.all([
  read(db.from('driving_exam_dates').select('exam_date,result').ilike('student_email',emailPattern).order('exam_date',{ascending:false}).limit(1)),
  rows(()=>db.from('student_code_progress').select('completed_at').ilike('student_email',emailPattern).order('created_at').order('id')),
  annotateLessonAttendance(db,reservations)
 ]);
 const {completed,reserved}=formatKnown?require('./partner-lesson-progress').summarizePartnerLessons(user,attendance):{completed:Number(user.hours_completed_initial||0),reserved:0};
 const goal=Number(user.hours_goal||0);
 const packCourses=minutes===45?curriculumPackLessonCount(user):null;
 const packCompleted=Number.isFinite(packCourses)&&packCourses>0&&completed>=packCourses;
 const supplemental=packCompleted?await loadSupplementalContext(db,user.email).then(context=>buildSupplementalLessonPlan({
  user:context.user,reservations:context.reservations,reports:context.reports,
  existingAssignments:context.assignments,transferredMockSlotIds:context.transferred_mock_slot_ids||[]
 })).catch(error=>{if(missingMigration(error))return null;throw error;}):null;
 return {...candidate,progress:{
  pack:user.forfait,pack_label:getCurrentPack(user).label,format_known:formatKnown,
  unit:minutes===45?'cours':minutes===120?'heures':'à confirmer',goal,completed,reserved,
  code_obtained:registration?.code_obtained===true,code_series:code.filter(row=>row.completed_at).length,
  exam_date:exams?.[0]?.exam_date||null,exam_result:exams?.[0]?.result||null,pack_completed:packCompleted,
  supplemental_courses:supplemental&&!supplemental.reason?supplemental.minimumLessonsToRework:null,
  supplemental_assessment_incomplete:supplemental?.assessmentIncomplete===true
 }};
}
async function progressRows(db,candidates){const result=[];for(let offset=0;offset<candidates.length;offset+=6)result.push(...await Promise.all(candidates.slice(offset,offset+6).map(candidate=>candidateProgress(db,candidate))));return result;}
module.exports={clean,email,validEmail,UUID,PUBLIC_ORG,missing,read,rows,account,period,metrics,offers,pricePartnerOffer,validateAdditionalLessonQuantity,candidateProgress,progressRows};
