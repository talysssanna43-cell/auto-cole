(function (root) {
  'use strict';
  const D = typeof module === 'object' && module.exports ? require('./code-b-data') : root.BreteuilCodeData;
  const shuffle = (typeof module === 'object' && module.exports ? require('./permit-questions-core') : root.PermitQuiz).shuffle;
  const questions = Object.fromEntries(D.questions.map(q => [q.id,q]));
  const sessions = Object.fromEntries(D.sessions.map(s => [s.id,s]));
  const PROTOCOL = 2, ANSWER_MS = 20000;
  const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
  const same = (a,b) => Array.isArray(a) && a.length === b.length && new Set(a).size === a.length && a.every(value => b.includes(value));
  const answerValid = (id,a) => own(questions,id) && Array.isArray(a) && a.length<=4 && new Set(a).size===a.length && a.every(i => Number.isInteger(i) && i>=0 && i<questions[id].choices.length);
  function optionOrder(id,count=questions[id]?.choices.length) {
    // Stable per question so recorded narration and on-screen letters always agree.
    let seed=[...id].reduce((n,c)=>(Math.imul(n,31)+c.charCodeAt(0))>>>0,17);
    if(!Number.isInteger(count) || count<2 || count>4)throw new Error('INVALID_CHOICE_COUNT');
    return shuffle(Array.from({length:count},(_,i)=>i),()=>{seed=(Math.imul(1664525,seed)+1013904223)>>>0; return seed/4294967296;});
  }
  function narrationText(q,part) {
    const order=optionOrder(q.id,q.choices.length);
    if (part==='question') return [q.prompt,...order.map((i,n)=>String.fromCharCode(65+n)+'. '+q.choices[i])].join('. ');
    return 'Réponse'+(q.correct.length>1 ? 's' : '')+' attendue'+(q.correct.length>1 ? 's' : '')+' : '+q.correct.map(i=>String.fromCharCode(65+order.indexOf(i))+'. '+q.choices[i]).join('. ')+'. '+q.explanation;
  }
  function create(sessionId,id,now=Date.now(),options={}) {
    if (!own(sessions,sessionId)) throw new Error('UNKNOWN_SESSION');
    const session=sessions[sessionId];
    const ids=options.reviewIds ? session.questionIds.filter(q=>options.reviewIds.includes(q)) : session.questionIds;
    if (!ids.length) throw new Error('EMPTY_REVIEW');
    const mode=options.reviewIds ? 'review' : options.mode || 'test';
    if (!['test','exam','review'].includes(mode) || (mode==='exam' && session.scope!=='full')) throw new Error('INVALID_MODE');
    return {version:D.version,protocol:PROTOCOL,id,sessionId,mode,questionIds:shuffle(ids),answers:{},selected:{},timings:{},index:0,
      order:Object.fromEntries(ids.map(q=>[q,optionOrder(q)])),startedAt:now,deadline:null,phase:'reading',finishedAt:null};
  }
  function validRecord(r) {
    if (!r || r.version!==D.version || !own(sessions,r.sessionId) || !Array.isArray(r.questionIds) || !r.questionIds.length || new Set(r.questionIds).size!==r.questionIds.length) return false;
    if (!['test','exam','review'].includes(r.mode) || !r.questionIds.every(id=>sessions[r.sessionId].questionIds.includes(id))) return false;
    if (r.mode!=='review' && !same(r.questionIds,sessions[r.sessionId].questionIds)) return false;
    return r.answers && r.questionIds.every(id=>answerValid(id,r.answers[id])) && Number.isFinite(r.finishedAt);
  }
  function valid(a) {
    if (!a || a.protocol!==PROTOCOL || a.version!==D.version || !own(sessions,a.sessionId)) return false;
    const session=sessions[a.sessionId];
    if (typeof a.id!=='string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(a.id)) return false;
    if (!['test','exam','review'].includes(a.mode) || (a.mode==='exam' && session.scope!=='full')) return false;
    if (!Array.isArray(a.questionIds) || !a.questionIds.length || new Set(a.questionIds).size!==a.questionIds.length || !a.questionIds.every(id=>session.questionIds.includes(id))) return false;
    if (a.mode!=='review' && !same(a.questionIds,session.questionIds)) return false;
    if (!Number.isInteger(a.index) || a.index<0 || a.index>=a.questionIds.length || !Number.isFinite(a.startedAt)) return false;
    if (!['reading','answering','correction','complete'].includes(a.phase) || !a.answers || !a.selected || !a.order || !a.timings) return false;
    if ([a.answers,a.selected,a.order,a.timings].some(v=>typeof v!=='object' || Array.isArray(v))) return false;
    if (![a.answers,a.selected].every(map=>Object.entries(map).every(([id,values])=>a.questionIds.includes(id) && answerValid(id,values)))) return false;
    if (!a.questionIds.every(id=>Array.isArray(a.order[id]) && a.order[id].join(',')===optionOrder(id).join(','))) return false;
    const current=a.questionIds[a.index];
    if (a.phase==='reading' && (a.deadline!==null || own(a.answers,current))) return false;
    if (a.phase==='answering' && (a.deadline!==a.timings[current]?.openedAt+ANSWER_MS || own(a.answers,current))) return false;
    if (a.phase==='correction' && (!own(a.answers,current) || a.deadline!==null)) return false;
    if (a.phase==='complete' ? !Number.isFinite(a.finishedAt) || a.finishedAt<a.startedAt || !validRecord(a) || a.deadline!==null : a.finishedAt!==null) return false;
    if (a.questionIds.slice(0,a.index).some(id=>!own(a.answers,id)) || a.questionIds.slice(a.index+1).some(id=>own(a.answers,id))) return false;
    if (a.questionIds.slice(a.index+1).some(id=>own(a.timings,id) || own(a.selected,id))) return false;
    if (a.phase==='reading' && own(a.timings,current)) return false;
    for (const [id,t] of Object.entries(a.timings)) {
      if (!a.questionIds.includes(id) || !t || !Number.isFinite(t.openedAt) || t.openedAt<a.startedAt) return false;
      const previous=a.timings[a.questionIds[a.questionIds.indexOf(id)-1]];
      if (previous && t.openedAt<previous.closedAt) return false;
      if (own(t,'submitted') && t.submitted!==true) return false;
      if (own(t,'skipped') && (t.skipped!==true || !t.submitted)) return false;
      if (own(a.answers,id)) {
        if (!Number.isFinite(t.closedAt)) return false;
        if (t.submitted ? (!a.answers[id].length && !t.skipped) || (t.skipped && a.answers[id].length) || t.closedAt<t.openedAt || t.closedAt>=t.openedAt+ANSWER_MS : t.skipped || t.closedAt!==t.openedAt+ANSWER_MS) return false;
      } else if (own(t,'closedAt') || own(t,'submitted')) return false;
    }
    if (a.finishedAt!==null && a.finishedAt<a.timings[current]?.closedAt) return false;
    return Object.keys(a.answers).every(id=>own(a.timings,id) && same(a.answers[id],a.selected[id] || []));
  }
  function begin(a,now=Date.now()) {
    if (a.phase!=='reading' || a.finishedAt!==null) return false;
    const id=a.questionIds[a.index];
    a.timings[id]={openedAt:now}; a.deadline=now+ANSWER_MS; a.phase='answering'; return true;
  }
  function expired(a,now=Date.now()) { return a.phase==='answering' && now>=a.deadline; }
  function select(a,id,values,now=Date.now()) {
    if (!['reading','answering'].includes(a.phase) || a.finishedAt!==null || expired(a,now) || a.questionIds[a.index]!==id || !answerValid(id,values)) return false;
    a.selected[id]=[...values]; return true;
  }
  function commitAnswer(a,closedAt,submitted=false,skipped=false) {
    const id=a.questionIds[a.index];
    a.answers[id]=[...(a.selected[id] || [])];
    a.timings[id].closedAt=closedAt;
    if (submitted) a.timings[id].submitted=true;
    if (skipped) a.timings[id].skipped=true;
    a.deadline=null; a.phase='correction'; return true;
  }
  function closeQuestion(a,now=Date.now()) {
    if (!expired(a,now)) return false;
    return commitAnswer(a,a.deadline);
  }
  function submit(a,now=Date.now()) {
    if (!['reading','answering'].includes(a.phase) || a.finishedAt!==null || expired(a,now) || !Number.isFinite(now) || now<a.startedAt) return false;
    const id=a.questionIds[a.index],values=a.selected[id];
    if (!answerValid(id,values) || !values.length) return false;
    if (a.phase==='reading') {
      const previous=a.timings[a.questionIds[a.index-1]];
      if (previous && now<previous.closedAt) return false;
      if (!begin(a,now)) return false;
    }
    if (now<a.timings[id].openedAt) return false;
    return commitAnswer(a,now,true);
  }
  function skip(a,now=Date.now()) {
    if (!['reading','answering'].includes(a.phase) || a.finishedAt!==null || expired(a,now) || !Number.isFinite(now) || now<a.startedAt) return false;
    const id=a.questionIds[a.index];
    if ((a.selected[id] || []).length) return false;
    if (a.phase==='reading') {
      const previous=a.timings[a.questionIds[a.index-1]];
      if (previous && now<previous.closedAt) return false;
      if (!begin(a,now)) return false;
    }
    if (now<a.timings[id].openedAt) return false;
    a.selected[id]=[];
    return commitAnswer(a,now,true,true);
  }
  function advance(a) {
    if (a.phase!=='correction' || a.index===a.questionIds.length-1) return false;
    a.index++; a.phase='reading'; return true;
  }
  function finish(a,now=Date.now()) {
    if (a.phase!=='correction' || a.index!==a.questionIds.length-1 || a.questionIds.some(id=>!own(a.answers,id))) return false;
    a.phase='complete'; a.finishedAt=now; return true;
  }
  function result(a) {
    const wrong=a.questionIds.filter(id=>!same(a.answers[id],questions[id].correct));
    const score=a.questionIds.length-wrong.length;
    return {score,total:a.questionIds.length,wrong,passed:a.questionIds.length===40 && a.mode!=='review' ? score>=35 : null};
  }
  function record(a) {
    if (!valid(a) || a.finishedAt===null) throw new Error('INVALID_ATTEMPT');
    return {version:D.version,protocol:PROTOCOL,id:a.id,sessionId:a.sessionId,title:sessions[a.sessionId].title,mode:a.mode,questionIds:[...a.questionIds],answers:a.answers,
      startedAt:a.startedAt,finishedAt:a.finishedAt,...result(a)};
  }
  function progress(records=[],courses=[]) {
    const seen=new Map();
    const items=[...new Map(records.filter(validRecord).map(r=>[r.id,r])).values()].sort((a,b)=>a.finishedAt-b.finishedAt);
    for (const r of items) for (const id of r.questionIds) if(!questions[id].archived)seen.set(id,same(r.answers[id],questions[id].correct));
    const themes=D.topics.map(t=>{const ids=D.questions.filter(q=>q.topic===t.id).map(q=>q.id);const attempted=ids.filter(id=>seen.has(id)).length,correct=ids.filter(id=>seen.get(id)).length;return {id:t.id,title:t.title,attempted,correct,total:ids.length,percent:attempted ? Math.round(correct/attempted*100) : null};});
    const exams=items.filter(r=>r.mode==='exam' && r.questionIds.length===40 && r.protocol===PROTOCOL).map(r=>({...r,...result(r)}));
    return {themes,seen:seen.size,total:D.questions.length,wrong:[...seen].filter(([,correct])=>!correct).map(([id])=>id),
      courses:[...new Set(courses.filter(id=>D.topics.some(t=>t.id===id)))],exams:exams.length,passedExams:exams.filter(e=>e.passed).length,
      examAverage:exams.length ? Math.round(exams.slice(-5).reduce((n,e)=>n+e.score,0)/Math.min(5,exams.length)*10)/10 : null,recent:items.slice(-20).reverse()};
  }
  const api={PROTOCOL,ANSWER_MS,questions,sessions,optionOrder,narrationText,create,valid,validRecord,begin,select,submit,skip,closeQuestion,advance,expired,result,finish,record,progress,same};
  if (typeof module==='object' && module.exports) module.exports=api;
  root.BreteuilCode=api;
})(typeof globalThis!=='undefined' ? globalThis : this);
