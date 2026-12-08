const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');

test('Les dates impossibles et les horaires sans fuseau sont rejetes', () => {
    const { parseIsoDate } = require('../netlify/functions/_lib/booking-date');
    for (const value of ['2030-02-30T13:00:00Z','2030-02-29T13:00:00Z','2030-04-31T13:00:00Z','2030-07-01T24:00:00Z','2030-07-01T13:00:00','',null,123]) {
        assert.equal(parseIsoDate(value),null,String(value));
    }
    assert.equal(parseIsoDate('2032-02-29T15:00:00+01:00').toISOString(),'2032-02-29T14:00:00.000Z');
});

function endpoint(role, options={}) {
    const file=path.join(__dirname,'../netlify/functions/_lib/booking-rpc.js');
    const originalRequire=createRequire(file), calls=[], fromCalls=[],profileWrites=[];
    const db={
        from(table) {
            fromCalls.push(table);
            if(table==='vehicles') return {select(){return this;},order(){return this;},async range(){return options.vehicleError?{error:options.vehicleError}:{data:options.vehicles || require('../netlify/functions/_lib/planning-vehicles').LEGACY_VEHICLES,error:null};}};
            if (table === 'instructors') return {
                select() { return this; }, eq() { return this; },
                async limit() { return { data: [], error: null }; }
            };
            if ((options.fallback || options.profile) && table==='users') {
                let patch=null;
                return {
                select(){return this;},ilike(){return this;},
                update(value){patch=value;profileWrites.push(value);return this;},eq(){return this;},is(){return this;},
                async maybeSingle(){return {data:{...(options.profile || {id:1,email:'a_b@recette.invalid',forfait:options.pack || 'tarif-accelere-10',lesson_unit_minutes:45,transmission_type:'manual'}),...(patch || {})}};}
            };}
            if (options.fallback && table==='reservations') return {
                select(){return this;},ilike(){return this;},async limit(){return {data:options.reservations || []};}
            };
            throw new Error('Non-transactional database call');
        },
        async rpc(name,args) {
            calls.push({name,args});
            if (name==='has_planning_opening') return {data:options.opening === true,error:null};
            if(options.fallback && name==='book_lesson_with_weekly_limit') return {error:{code:'PGRST202',message:'book_lesson_with_weekly_limit missing'}};
            return options.error ? {data:null,error:options.error} :
                {data:options.data || {ok:true,slot_id:'slot-1',reservation_id:'reservation-1'},error:null};
        }
    };
    const context=vm.createContext({module:{exports:{}},console:{error(){}},Date,Set,require(id) {
        // These cases isolate the atomic booking contract. Eligibility is
        // exercised against real database-shaped reads in first-booking-evaluation.test.js.
        if(id==='./first-booking-evaluation') return {
            firstBookingEvaluationStatus:async()=>({required:false,completed:false,blocked:false,reason:'existing_student'})
        };
        if(id==='./student-contract-gate') return {
            ...originalRequire(id), studentContractBookingStatus:async()=>originalRequire(id).inactiveContractGate()
        };
        if(id==='./supplemental-lesson-integration') return {
            refreshSupplementalPlan:async()=>({entries:[],storage_ready:false,persisted:false})
        };
        if(id==='./auth') return {
            verifySession(token,roles) { assert.deepEqual(Array.from(roles),role === 'admin' ? ['admin','secretary'] : [role]); if(options.sessionRole && !roles.includes(options.sessionRole)) throw new Error('FORBIDDEN'); if(options.unauthorized) throw new Error('AUTH_REQUIRED'); return {email:'a_b@recette.invalid',app_role:options.sessionRole || role}; },
            getBearerToken:()=>'',getSupabaseAdmin:()=>db,assertSessionActive:async()=>{if(options.disabled)throw new Error('ACCOUNT_DISABLED');}
        };
        return originalRequire(id);
    }});
    vm.runInContext(fs.readFileSync(file,'utf8'),context);
    const handler=context.module.exports.makeBookHandler(role);
    const body={instructor:'Marc',email:'a_b@recette.invalid',start_at:'2030-07-01T12:05:00Z',end_at:'2030-07-01T12:50:00Z',vehicle_id:'c3-1',transmission_type:'manual'};
    return {calls,fromCalls,profileWrites,request:async(changes={},method='POST')=>{
        const result=await handler({httpMethod:method,headers:{},body:JSON.stringify({...body,...changes})});
        return {statusCode:result.statusCode,data:JSON.parse(result.body)};
    }};
}

test('student sees the Stripe installment refusal, including through the legacy booking fallback', async () => {
    for (const fallback of [false, true]) {
        const api = endpoint('student', { fallback, error: { message: 'STRIPE_SECOND_INSTALLMENT_OVERDUE', code: 'P0001' } });
        const result = await api.request();
        assert.equal(result.statusCode, 409);
        assert.equal(result.data.error, 'STRIPE_SECOND_INSTALLMENT_OVERDUE');
        assert.deepEqual(result.data.paymentGate, { blocked: true });
        assert.match(result.data.message, /confirmation Stripe.+deuxième échéance/);
        assert.deepEqual(api.profileWrites, []);
    }
});

test('student sees a distinct cash installment refusal with the agency instructions', async () => {
    const api = endpoint('student', { error: { message: 'CASH_SECOND_INSTALLMENT_OVERDUE', code: 'P0001' } });
    const result = await api.request();
    assert.equal(result.statusCode, 409);
    assert.deepEqual(result.data.paymentGate, { blocked: true, reason: 'cash_installment_overdue' });
    assert.match(result.data.message, /espèces.+agence.+reste de ton forfait/);
    assert.deepEqual(api.profileWrites, []);
});

test('student sees the manual installment refusal with the correct reason', async () => {
    const api = endpoint('student', { error: { message: 'AGENCY_SECOND_INSTALLMENT_NOT_RECEIVED', code: 'P0001' } });
    const result = await api.request();
    assert.equal(result.statusCode, 409);
    assert.deepEqual(result.data.paymentGate, { blocked: true, reason: 'agency_installment_not_received' });
    assert.match(result.data.message, /Règle le solde.+Si tu as déjà payé, contacte directement l’auto-école/);
    assert.deepEqual(api.profileWrites, []);
});

for(const role of ['student','admin']) {
    test(role + ': retired Eric variants are rejected before reading or changing lessons, profiles or balances', async () => {
        for (const instructor of ['Eric', 'ÉRIC', ' eric ', 'Éric Exemple', 'eric-exemple', 'Daho']) {
            const api = endpoint(role, { opening: true, fallback: true, profile: {
                id: 1, email: 'a_b@recette.invalid', forfait: 'tarif-accelere-auto-13',
                lesson_unit_minutes: 45, transmission_type: 'manual'
            } });
            const result = await api.request({ instructor, transmission_type: 'auto', vehicle_id: 'c4' });
            assert.equal(result.statusCode, 409, instructor);
            assert.equal(result.data.error, 'INSTRUCTOR_NOT_AVAILABLE');
            assert.deepEqual(api.calls, [], 'no booking/opening RPC may be attempted');
            assert.deepEqual(api.fromCalls, [], 'retirement must not touch slots, reservations or student records');
            assert.deepEqual(api.profileWrites, [], 'no automatic profile repair before retirement check');
        }
        const other = endpoint(role);
        assert.equal((await other.request({ instructor: 'Erica' })).statusCode, 200,
            'a different instructor whose first name starts with Eric remains eligible');
    });
    test(role + ': October stale Nail 15-17 booking is rejected after a read-only opening check, without writes', async () => {
        for (const day of ['2026-10-19', '2026-10-24']) {
            const api = endpoint(role);
            const result = await api.request({ instructor:'Nail', start_at: `${day}T13:00:00Z`, end_at: `${day}T15:00:00Z` });
            assert.equal(result.statusCode, 409);
            assert.equal(result.data.error, 'INCOMPATIBLE_PLANNING_MODE');
            assert.deepEqual(api.calls.map(call=>call.name), ['has_planning_opening']);
            assert.deepEqual(api.fromCalls, ['instructors']);
        }
    });
    test(role + ': October explicit opening still passes through the guarded atomic booking path', async () => {
        const api = endpoint(role,{opening:true});
        const result = await api.request({instructor:'Nail',start_at:'2026-10-19T13:00:00Z',end_at:'2026-10-19T15:00:00Z'});
        assert.equal(result.statusCode,200);
        assert.deepEqual(api.calls.map(call=>call.name),['has_planning_opening','book_lesson_with_weekly_limit']);
        assert.deepEqual(api.fromCalls,role==='admin'?['instructors','vehicles']:['instructors']);
    });
    test(role + ': November explicit openings cannot restore hourly Nail slots', async () => {
        const api = endpoint(role,{opening:true});
        const result = await api.request({instructor:'Nail',start_at:'2026-11-02T14:00:00Z',end_at:'2026-11-02T16:00:00Z'});
        assert.equal(result.statusCode,400);
        assert.equal(result.data.error,'INVALID_SLOT_TIME');
        assert.deepEqual(api.calls,[]);
    });
    test(role + ': November Nail afternoons require a confirmed opening before the atomic booking', async () => {
        for(const opening of [false,true]) {
            const api=endpoint(role,{opening});
            const result=await api.request({instructor:'Nail',start_at:'2026-11-02T12:00:00Z',end_at:'2026-11-02T12:45:00Z'});
            assert.equal(result.statusCode,opening?200:409);
            if(!opening)assert.equal(result.data.error,'INSTRUCTOR_NOT_AVAILABLE');
            assert.deepEqual(api.calls.map(call=>call.name),opening?['has_planning_opening','book_lesson_with_weekly_limit']:['has_planning_opening']);
        }
    });
    test(role+': legacy RPC success remains HTTP 200 for accelerated and regular packs',async()=>{
        for(const pack of ['tarif-accelere-10','tarif-accelere-auto-13','tarif-chill-5']) {
            const api=endpoint(role,{fallback:true,pack});
            const result=await api.request();
            assert.equal(result.statusCode,200,pack);
            assert.equal(result.data.reservation_id,'reservation-1');
            assert.deepEqual(api.calls.map(call=>call.name),['book_lesson_with_weekly_limit','book_lesson_atomic']);
            assert.equal(api.fromCalls.includes('slots'),false);
        }
    });
    test(role+': une seule transaction enregistre le creneau et la reservation',async()=>{
        const api=endpoint(role), result=await api.request();
        assert.equal(result.statusCode,200);
        assert.equal(result.data.reservation_id,'reservation-1');
        assert.equal(api.calls.length,1);
        assert.equal(api.calls[0].name,'book_lesson_with_weekly_limit');
        assert.equal(api.calls[0].args.p_actor_role,role);
        assert.equal(api.calls[0].args.p_email,'a_b@recette.invalid');
        assert.deepEqual(api.fromCalls,role==='admin'?['instructors','vehicles']:['instructors']);
        const delegate=fs.readFileSync(path.join(__dirname,'../netlify/functions/'+role+'-book-slot.js'),'utf8');
        assert.ok(delegate.includes("makeBookHandler('"+role+"')"));
    });
    test(role+': tous les conflits transactionnels deviennent des reponses 409',async()=>{
        for(const error of ['SLOT_NOT_AVAILABLE','STUDENT_TIME_CONFLICT','VEHICLE_TIME_CONFLICT','INSUFFICIENT_BALANCE','SUNDAY_CLOSED','SLOT_IN_PAST','INCOMPATIBLE_PLANNING_MODE','INSTRUCTOR_NOT_AVAILABLE','OUTSIDE_WORKING_HOURS']) {
            const api=endpoint(role,{error:{message:error,code:'P0001'}});
            const result=await api.request();
            assert.equal(result.statusCode,409,error);
            assert.equal(result.data.error,error);
            assert.equal(api.calls.length,1);
            assert.deepEqual(api.fromCalls,role==='admin'?['instructors','vehicles']:['instructors']);
        }
    });
    test(role+': an unavailable instructor never creates a temporary slot through the fallback',async()=>{
        const api=endpoint(role,{fallback:true,error:{message:'INSTRUCTOR_NOT_AVAILABLE',code:'P0001'}});
        const result=await api.request();
        assert.equal(result.statusCode,409);
        assert.equal(result.data.error,'INSTRUCTOR_NOT_AVAILABLE');
        assert.deepEqual(api.calls.map(call=>call.name),['book_lesson_with_weekly_limit','book_lesson_atomic']);
        assert.equal(api.fromCalls.includes('slots'),false);
    });
    test(role+': aucune compensation apres un timeout potentiellement valide',async()=>{
        const api=endpoint(role,{error:{message:'Sensitive internal connection details',code:'ETIMEDOUT'}});
        const result=await api.request();
        assert.equal(result.statusCode,500);
        assert.equal(result.data.error,role.toUpperCase()+'_BOOK_SLOT_FAILED');
        assert.equal(api.calls.length,1);
        assert.deepEqual(api.fromCalls,role==='admin'?['instructors','vehicles']:['instructors']);
    });
    test(role+': authentification et dates invalides refusees avant la transaction',async()=>{
        for(const [settings,changes,status] of [[{unauthorized:true},{},401],[{},{start_at:'2030-07-01T13:00:00'},400],[{},{end_at:'2030-07-01T12:00:00Z'},400]]) {
            const api=endpoint(role,settings);
            assert.equal((await api.request(changes)).statusCode,status);
            assert.equal(api.calls.length,0);
        }
    });
    test(role+': une reponse RPC incomplete ne devient pas une confirmation',async()=>{
        const api=endpoint(role,{data:{}});
        assert.equal((await api.request()).statusCode,500);
    });
}
test('secretary booking is an explicitly delegated planning operation, revoked staff cannot book, marketing cannot enter',async()=>{
    const secretary=endpoint('admin',{sessionRole:'secretary'});
    assert.equal((await secretary.request()).statusCode,200);
    assert.equal(secretary.calls.length,1);assert.equal(secretary.calls[0].args.p_email,'a_b@recette.invalid');
    const revoked=endpoint('admin',{sessionRole:'secretary',disabled:true});assert.equal((await revoked.request()).statusCode,401);assert.equal(revoked.calls.length,0);
    const marketing=endpoint('admin',{sessionRole:'marketing'});assert.equal((await marketing.request()).statusCode,401);assert.equal(marketing.calls.length,0);
});

test('Un eleve ne choisit ni une autre identite ni le role administrateur',async()=>{
    const api=endpoint('student');
    assert.equal((await api.request({email:'autre@recette.invalid',p_actor_role:'admin',lesson_unit_minutes:120,confirm_weekly_override:true,forfait:'accelere'})).statusCode,200);
    assert.equal(api.calls[0].args.p_email,'a_b@recette.invalid');
    assert.equal(api.calls[0].args.p_actor_role,'student');
    assert.equal(api.calls[0].args.p_vehicle_id,null);
    assert.equal('lesson_unit_minutes' in api.calls[0].args,false);
    assert.equal(api.calls[0].args.p_confirm_weekly_override,false);
    assert.equal('forfait' in api.calls[0].args,false);
});

test('Accelerated fallback returns a committed booking without dereferencing a missing weekly quota',async()=>{
    const { _test } = require('../netlify/functions/_lib/booking-rpc');
    for (const error of [null, {message:'SLOT_NOT_AVAILABLE'}, {code:'ETIMEDOUT',message:'timeout'}]) {
        const calls=[];
        const db={
            from(table) {
                assert.equal(table,'users');
                return {select(){return this;},ilike(){return this;},async maybeSingle(){return {data:{id:1,email:'fixture@example.invalid',forfait:'tarif-accelere-10',lesson_unit_minutes:45,transmission_type:'manual'}};}};
            },
            async rpc(name,args){calls.push({name,args});return {data:error?null:{ok:true,slot_id:'slot',reservation_id:'reservation'},error};}
        };
        const args={p_email:'fixture@example.invalid',p_instructor:'Nail',p_actor_role:'admin',p_vehicle_id:'c3-1',p_start_at:'2030-09-09T13:00:00Z',p_end_at:'2030-09-09T13:45:00Z'};
        if(error) await assert.rejects(_test.bookWithWeeklyFallback(db,args),actual=>actual===error);
        else assert.equal((await _test.bookWithWeeklyFallback(db,args)).ok,true);
        assert.equal(calls.length,1);
        assert.equal(calls[0].name,'book_lesson_atomic');
    }
});

test('Weekly quota preserves counts and accepts an explicit override only from an admin', async()=>{
    for (const [role,error] of [['student','WEEKLY_COURSE_LIMIT'],['admin','WEEKLY_LIMIT_CONFIRMATION_REQUIRED']]) {
        const api=endpoint(role,{data:{ok:false,error,weekly:{used:4,requested:1,total:5}}});
        const result=await api.request();
        assert.equal(result.statusCode,409); assert.equal(result.data.error,error);
        assert.equal(result.data.weekly.total,5); assert.equal(api.calls.length,1);
    }
    const admin=endpoint('admin'); await admin.request({confirm_weekly_override:true});
    assert.equal(admin.calls[0].args.p_confirm_weekly_override,true);
    const student=endpoint('student'); await student.request({confirm_weekly_override:true});
    assert.equal(student.calls[0].args.p_confirm_weekly_override,false);
    const invalid=endpoint('admin'); await invalid.request({confirm_weekly_override:'true'});
    assert.equal(invalid.calls[0].args.p_confirm_weekly_override,false);
});
test('Legacy weekly fallback blocks a student override and requires explicit admin confirmation',async()=>{
    const options={fallback:true,pack:'tarif-chill-5',reservations:[{status:'done',lesson_unit_minutes:45,
        slots:{start_at:'2030-07-01T07:00:00Z',end_at:'2030-07-01T10:00:00Z'}}]};
    for(const [role,confirm,error] of [['student',true,'WEEKLY_COURSE_LIMIT'],['admin',false,'WEEKLY_LIMIT_CONFIRMATION_REQUIRED']]) {
        const api=endpoint(role,options),result=await api.request({confirm_weekly_override:confirm});
        assert.equal(result.statusCode,409);assert.equal(result.data.error,error);assert.equal(result.data.weekly.used,4);
        assert.equal(api.calls.some(call=>call.name==='book_lesson_atomic'),false);
    }
    const admin=endpoint('admin',options),approved=await admin.request({confirm_weekly_override:true});
    assert.equal(approved.statusCode,200);assert.equal(approved.data.weekly_override,true);assert.equal(approved.data.weekly.total,5);
    assert.equal(admin.calls.filter(call=>call.name==='book_lesson_atomic').length,1);
});
test('Un vehicule admin inconnu est refuse avant la transaction',async()=>{
    const api=endpoint('admin');
    assert.equal((await api.request({vehicle_id:'inconnu'})).statusCode,400);
    assert.equal(api.calls.length,0);
});

test('admin automatic bookings keep the explicit car instead of forcing the historical C4', async () => {
    const profile = { id: 1, email: 'a_b@recette.invalid', forfait: 'tarif-accelere-auto-20',
        lesson_unit_minutes: 45, transmission_type: 'auto' };
    for (const vehicle of ['c4', 'auto-2']) {
        const api = endpoint('admin', { profile });
        const result = await api.request({ transmission_type: 'auto', vehicle_id: vehicle });
        assert.equal(result.statusCode, 200);
        assert.equal(api.calls[0].args.p_vehicle_id, vehicle);
    }
    const legacy = endpoint('admin', { profile });
    assert.equal((await legacy.request({ transmission_type: 'auto', vehicle_id: undefined })).statusCode, 200);
    assert.equal(legacy.calls[0].args.p_vehicle_id, 'c4');
});

test('admin cannot override transmission checks with a contradictory car identifier', async () => {
    for (const [transmission, vehicle] of [['auto', 'c3-1'], ['manual', 'auto-2'], ['auto', 'invented']]) {
        const api = endpoint('admin');
        assert.equal((await api.request({ transmission_type: transmission, vehicle_id: vehicle })).statusCode, 400);
        assert.equal(api.calls.length, 0);
    }
});

test('admin booking accepts a registered new automatic resource and repairs only an unambiguous stored automatic pack',async()=>{
 const vehicles=[{id:'vehicle-new',name:'Auto3',transmission:'auto',active_from:'2026-01-01',is_active:true,retired_on:null}];
 const profile={id:1,email:'a_b@recette.invalid',forfait:'tarif-accelere-auto-13',lesson_unit_minutes:45,transmission_type:'manual'};
 const api=endpoint('admin',{vehicles,profile});
 assert.equal((await api.request({vehicle_id:'vehicle-new',transmission_type:'auto'})).statusCode,200);
 assert.equal(api.calls[0].args.p_vehicle_id,'vehicle-new');assert.deepEqual(JSON.parse(JSON.stringify(api.profileWrites)),[{transmission_type:'auto'}]);
 for(const changes of [{vehicles:[]},{vehicles:[{...vehicles[0],retired_on:'2028-01-01',is_active:false}]},
  {vehicles:[{...vehicles[0],active_from:'2031-01-01'}]}]) {
  const bad=endpoint('admin',{...changes,profile});assert.equal((await bad.request({vehicle_id:'vehicle-new',transmission_type:'auto'})).statusCode,400);assert.equal(bad.profileWrites.length,0);assert.equal(bad.calls.length,0);
 }
});

test('admin booking legacy fallback requires a genuinely missing table and never masks an empty registry or failed read',async()=>{
 const legacy=endpoint('admin',{vehicleError:{code:'42P01',message:'relation public.vehicles does not exist'}});
 assert.equal((await legacy.request()).statusCode,200);
 for(const options of [{vehicles:[]},{vehicleError:{code:'42501',message:'permission denied'}},{vehicleError:{code:'ETIMEDOUT',message:'network'}}]) {
  const api=endpoint('admin',options);assert.notEqual((await api.request()).statusCode,200);assert.equal(api.calls.length,0);
 }
});
