'use strict';
// Builder-side evidence contract. It reads proofs, never activates a series.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{createHash}=require('node:crypto');
const sha=b=>createHash('sha256').update(b).digest('hex'),read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
// Authorities exist only in memory after the complete40 proof and exact canonical check.
// A JSON selection or a caller-supplied {complete:true} cannot manufacture one.
const verifiedVideoAuthorities=new WeakMap();
const nativeCorrectionQuestions = new Map([
 ['series-16', new Set([9, 14, 22, 30])],
 ['series-17', new Set([7, 18, 22, 30])],
 ['series-18', new Set([14, 20, 24, 32])],
]);
function usesCorrection40ForNativeQuestion(sessionId, number) {
 return nativeCorrectionQuestions.get(sessionId)?.has(number) === true;
}
function verifiedVideoCorrection(authority,{sessionId,sourceFile,sourceHash,q}){
 if(!authority)return null;
 const verified=verifiedVideoAuthorities.get(authority);assert.ok(verified,'Unverified correction40 authority');
 assert.equal(verified.sessionId,sessionId,'Correction40 authority belongs to another series');
 assert.equal(verified.sourceFile,sourceFile,'Correction40 authority belongs to another canonical file');
 assert.equal(verified.sourceHash,sourceHash,'Correction40 canonical hash changed');
 const item=verified.questions.get(q.number);assert.ok(item,'Question absent from verified correction40');
 assert.equal(item.literalAndMediaSha256,sha(JSON.stringify(q)),'Correction40 question, key or local voice changed');
 return {...structuredClone(verified.reference),question:q.number,voiceSha256:item.voiceSha256,entryPoint:item.entryPoint};
}
function createCorrectionPresentations({source,site,selectionPath=path.join(source,'local-correction-presentation-selection.json')}){
 const evidence=[],bindings=[],selection=fs.existsSync(selectionPath)?read(selectionPath):{schemaVersion:1,usage:'local_only',sessions:[]};
 assert.equal(selection.schemaVersion,1);assert.equal(selection.usage,'local_only');assert.ok(Array.isArray(selection.sessions));
 const selected=new Map();for(const item of selection.sessions){assert.match(item.sessionId,/^series-\d+$/);assert.ok(!selected.has(item.sessionId));selected.set(item.sessionId,item);}
 function within(root,relative){assert.ok(typeof relative==='string'&&!relative.includes('\\')&&!relative.includes('%')&&!path.isAbsolute(relative));const p=path.resolve(root,relative),r=path.relative(root,p);assert.ok(r&&!r.startsWith('..')&&!path.isAbsolute(r));return p;}
 function proof(ref,root=source){assert.match(ref?.sha256||'',/^[a-f0-9]{64}$/);const p=within(root,ref.path),bytes=fs.readFileSync(p);assert.equal(sha(bytes),ref.sha256,'Changed evidence '+ref.path);evidence.push({...ref});return p;}
 function resource(url){assert.ok(typeof url==='string'&&!url.includes('%')&&!/[?#\\]/.test(url)&&!url.includes('..'));
  const base='/outputs/rousseau-authorized-20261004/';if(url.startsWith(base))return within(source,url.slice(base.length));
  if(url.startsWith('/site-source/assets/'))return within(site,url.slice('/site-source/'.length));
  if(url.startsWith('/assets/'))return within(site,url.slice(1));throw Error('Unapproved local correction resource '+url);}
 function select({sessionId,sourceFile,sourceHash,questions,required=false}){
  const pick=selected.get(sessionId);if(!pick)return {required,complete:!required,binding:null};
  assert.equal(required,true,'Canonical transcript must explicitly require the correction contract');assert.equal(pick.sourceHash,sourceHash,'Final canonical snapshot differs');
  const number=Number(sessionId.slice(7)),manifestFile=proof(pick.manifest),manifest=read(manifestFile),review=read(proof(pick.approval));
  assert.equal(review.kind,`s${number}-integrated40-final-independent-review`);
  assert.ok(['accepted_for_local_gallery_trial','accepted_for_local_correction_gallery_trial_with_question_context_reservation'].includes(review.verdict));
  // The current40 review explicitly reserves Q32's question context. Its
  // correction map is consultable, but that receipt cannot enable training.
  const complete=review.verdict==='accepted_for_local_gallery_trial';
  const receiptFile=proof(review.candidateBuild),receipt=read(receiptFile),pinnedManifest=receipt.outputs.find(f=>f.path==='correction-manifest.json');
  assert.ok(pinnedManifest);assert.equal(pinnedManifest.sha256,pick.manifest.sha256);assert.equal(path.dirname(manifestFile),path.dirname(receiptFile));
  proof(review.technicalReview);proof(review.actualBrowserReview);
  assert.equal(manifest.schemaVersion,1);assert.equal(manifest.series,number);assert.equal(manifest.trainingEnabled,false);assert.equal(manifest.publication,false);
  const ordered=Array.from({length:40},(_,i)=>i+1);assert.deepEqual(manifest.acceptedQuestions,ordered);assert.deepEqual(manifest.accepted.map(x=>x.question),ordered);assert.equal(manifest.items.length,40);
  assert.equal(questions.length,40);const pinned=new Map();
  for(const item of manifest.resources){assert.match(item.sha256,/^[a-f0-9]{64}$/);assert.ok(!pinned.has(item.url));assert.equal(sha(fs.readFileSync(resource(item.url))),item.sha256,item.url);pinned.set(item.url,item.sha256);}
  for(const [i,question]of questions.entries()){
   const q=question.sourceQuestion,entry=manifest.accepted[i],voice=q.localNarrationAssets?.R;assert.equal(question.sessionId,sessionId);assert.equal(q.number,i+1);assert.equal(entry.series,number);
   assert.deepEqual(entry.correct,q.correct);assert.ok(voice);for(const k of ['src','sha256','sourceUrl','durationSeconds'])assert.equal(entry.voice[k],voice[k],`R voice mismatch Q${q.number} ${k}`);
   assert.equal(pinned.get('/outputs/rousseau-authorized-20261004/'+entry.entryPoint),entry.sha256,'Entrypoint absent from frozen resource map');
   proof(entry.independentReview);if(entry.browserReview)proof(entry.browserReview);
   question.correctionPresentation={sessionId,question:q.number,manifestSha256:pick.manifest.sha256,voiceSha256:voice.sha256,entryPoint:entry.entryPoint};
  }
  const binding={sessionId,series:number,sourceHash,usage:'local_only',feedbackMode:'iframe',manifest:{url:'/outputs/rousseau-authorized-20261004/'+pick.manifest.path,sha256:pick.manifest.sha256},approval:pick.approval,
   sourceReviewVerdict:review.verdict,sourceReviewLimits:review.limits||[],trainingContractComplete:complete};
  let videoCorrectionAuthority=null;
  if(complete&&nativeCorrectionQuestions.has(sessionId)&&typeof sourceFile==='string'){
   const canonical=read(within(source,sourceFile));
   assert.equal(canonical.requiresCorrectionPresentations,true,'Video bridge requires the canonical correction40 requirement');
   assert.equal(sha(JSON.stringify(canonical)),sourceHash,'Video bridge requires the exact canonical snapshot');
   assert.deepEqual(canonical.questions,questions.map(x=>x.sourceQuestion),'Video bridge canonical question payload differs');
   const rows=new Map();
   for(const [i, question] of questions.entries()){
    const q=question.sourceQuestion;
    if(!usesCorrection40ForNativeQuestion(sessionId,q.number)||q.requiresSourceCorrectionPresentation!==true)continue;
    rows.set(q.number,{literalAndMediaSha256:sha(JSON.stringify(q)),voiceSha256:q.localNarrationAssets.R.sha256,entryPoint:manifest.accepted[i].entryPoint});
   }
   videoCorrectionAuthority=Object.freeze({});
   verifiedVideoAuthorities.set(videoCorrectionAuthority,{sessionId,sourceFile,sourceHash,questions:rows,
    reference:{kind:'verified-correction40',manifest:structuredClone(pick.manifest),approval:structuredClone(pick.approval),sourceHash}});
  }
  bindings.push(binding);return {required:true,available:true,complete,binding,videoCorrectionAuthority};
 }
 return {select,bindings,evidence,selection:fs.existsSync(selectionPath)?{path:path.basename(selectionPath),sha256:sha(fs.readFileSync(selectionPath))}:null};
}
module.exports={createCorrectionPresentations,verifiedVideoCorrection,usesCorrection40ForNativeQuestion};
