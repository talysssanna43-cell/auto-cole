'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const {sourceCorrection}=require('./code-b-source-correction.cjs');
const {verifiedVideoCorrection,usesCorrection40ForNativeQuestion}=require('./code-b-correction-presentations.cjs');
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const signature=q=>digest(JSON.stringify({number:q.number,sourceHeading:q.sourceHeading,choices:q.choices,correct:q.correct,subquestions:q.subquestions??null}));

function inside(base,file){
  assert.ok(typeof file==='string'&&file&&!path.isAbsolute(file)&&!file.includes(':'),'Video evidence requires a relative path');
  const target=path.resolve(base,file),relative=path.relative(base,target);
  assert.ok(relative&&relative!=='..'&&!relative.startsWith('..'+path.sep)&&!path.isAbsolute(relative),'Video evidence must remain in its directory');
  const realBase=fs.realpathSync(base),realTarget=fs.realpathSync(target),realRelative=path.relative(realBase,realTarget);
  assert.ok(realRelative&&realRelative!=='..'&&!realRelative.startsWith('..'+path.sep)&&!path.isAbsolute(realRelative),'Video evidence must not follow a link outside its directory');
  return target;
}
function proof(base,reference){
  assert.ok(reference&&typeof reference.path==='string'&&/^[a-f0-9]{64}$/.test(reference.sha256),'A hashed evidence reference is required');
  const file=inside(base,reference.path),bytes=fs.readFileSync(file);
  assert.equal(digest(bytes),reference.sha256,'Video evidence changed: '+reference.path);
  return JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
}
function reviewedPlayback(source,site,entry){
  if(!entry.playbackReview)return false;
  const review=proof(source,entry.playbackReview);
  assert.equal(review.kind,'native-source-video-browser-review');
  assert.equal(review.publication,false);
  if(!['timerWaitsForPresentation','earlyValidationStopsMedia','nextQuestionRemainsStable','skippedQuestionMarkedWrong'].every(key=>review.interactionChecks?.[key]===true))return false;
  const files=['assets/js/code-b-rousseau-local.js','assets/css/code-b-rousseau-local.css'];
  if(!files.every(file=>review.playerFiles?.some(p=>p.path===file&&p.sha256===digest(fs.readFileSync(inside(site,file))))))return false;
  const record=review.videos?.find(v=>v.series===entry.series&&v.question===entry.question&&v.sourcePath===entry.sourcePath&&v.sha256===entry.sha256);
  return Boolean(record&&record.browserPlaybackVerified===true&&record.startedAtSeconds===0&&record.ended===true&&record.visibleSceneMatched===true&&Number.isFinite(record.observedDurationSeconds)&&Math.abs(record.observedDurationSeconds-entry.durationSeconds)<=0.05);
}

function createSourceVideoAssets({source,site}){
  source=path.resolve(source);site=path.resolve(site);
  const filename='local-source-video-selection.json',file=path.join(source,filename),assets=[];
  const pendingCorrection40=new Map();
  function completeWithCorrectionContract({id,sourceFile,sourceHash,question,authority}){
    if(!authority)return null;
    const q=question.sourceQuestion,record=pendingCorrection40.get(id+'-q'+q.number);
    if(!record?.eligible)return null;
    assert.equal(record.sourceFile,sourceFile);assert.equal(record.questionSha256,digest(JSON.stringify(q)),'Video question changed after source review');
    assert.equal(record.videoJson,JSON.stringify(question.video),'Video payload changed after source review');
    const correction=verifiedVideoCorrection(authority,{sessionId:id,sourceFile,sourceHash,q});
    assert.ok(correction,'Complete correction40 authority is required');
    // Only the R factor changes. Q still requires its actual current-player playback.
    const complete=record.questionPlaybackComplete===true;
    question.videoComplete=complete;record.evidence.videoComplete=complete;
    record.evidence.correction40=correction;
    return complete;
  }
  if(!fs.existsSync(file))return{assets,selection:null,select:()=>null,completeWithCorrectionContract};
  const config=read(file);
  assert.equal(config.schemaVersion,1);assert.equal(config.publicationStatus,'local_only');
  const authorization=proof(source,config.authorization);
  assert.equal(authorization.localSourceVideoPlaybackAuthorized,true);assert.equal(authorization.publicationAuthorized,false);
  assert.ok(Array.isArray(config.items));
  const entries=new Map();
  for(const entry of config.items){
    assert.ok(Number.isInteger(entry.series)&&entry.series>0&&Number.isInteger(entry.question)&&entry.question>=1&&entry.question<=40);
    const key='series-'+entry.series+'-q'+entry.question;
    assert.ok(!entries.has(key),'Duplicate source video binding '+key);entries.set(key,entry);
  }
  function select(id,q,sourceFile){
    const entry=entries.get(id+'-q'+q.number);if(!entry)return null;
    assert.equal(entry.sourceFile,sourceFile);assert.equal(entry.sourcePath,q.sourceVideo,'Only the exact canonical question video may be selected');
    assert.equal(q.sourceMediaKind,'video','The canonical situation must identify a video');
    assert.equal(entry.sourceMediaId,q.sourceMediaId);assert.equal(entry.questionContentSha256,signature(q),'Video belongs to another question or answer version');
    assert.equal(entry.mimeType,'video/webm');assert.ok(Number.isFinite(entry.durationSeconds)&&entry.durationSeconds>0);
    assert.equal(entry.hasEmbeddedAudio,false,'Embedded-audio videos require a separate synchronization review before integration');
    assert.equal(q.requiresAudioVisualSync===true,false,'Do not replace a synchronized audio situation without a specific review');
    if(Number.isFinite(q.sourceVideoDurationSeconds))assert.ok(Math.abs(q.sourceVideoDurationSeconds-entry.durationSeconds)<=0.05,'Canonical video duration differs');
    const semantic=proof(source,entry.semanticReview);
    const decision=semantic.items?.find(v=>v.series===entry.series&&v.question===entry.question);
    assert.ok(decision&&decision.sourcePath===entry.sourcePath&&decision.sha256===entry.sha256&&decision.sceneMatchVerified===true&&decision.completeQuestionClipVerified===true,'Exact question video requires an independent source identity review');
    assert.equal(decision.sourceMediaId,entry.sourceMediaId);
    assert.equal(signature({number:entry.question,...decision.questionSignature}),entry.questionContentSha256,'Independent video review must cover the exact wording and answer');
    assert.ok(Math.abs(decision.durationSeconds-entry.durationSeconds)<=0.05&&decision.hasEmbeddedAudio===entry.hasEmbeddedAudio,'Semantic and technical video evidence differ');
    if(entry.questionReveal!==undefined||q.sourceQuestionReveal!==undefined||decision.questionReveal!==undefined){
      assert.equal(entry.questionReveal,'after_native_end','Unknown source question reveal rule');
      assert.equal(q.sourceQuestionReveal,entry.questionReveal,'Canonical question reveal rule differs');
      assert.equal(decision.questionReveal,entry.questionReveal,'Independent source reveal review missing');
      assert.equal(decision.questionNarrationStartsAfterNativeEnd,true,'Independent source question-voice order missing');
      const strictOrder=decision.questionAndChoicesHiddenDuringNativeClip===true;
      const reviewedEquivalent=decision.questionRevealEquivalentAtObservedResolution===true
        &&Array.isArray(decision.questionRevealLimitations)&&decision.questionRevealLimitations.length>0
        &&decision.questionRevealLimitations.every(note=>typeof note==='string'&&note.trim());
      assert.ok(strictOrder||reviewedEquivalent,'Source reveal order needs direct or explicitly qualified independent approval');
      proof(source,decision.questionRevealEvidence);
    }
    if(entry.markers!==undefined){
      assert.deepEqual(entry.markers,decision.markers,'Question markers need independent exact approval');
      assert.equal(entry.width,decision.width);assert.equal(entry.height,decision.height);
      assert.ok(Number.isFinite(entry.width)&&entry.width>0&&Number.isFinite(entry.height)&&entry.height>0);
      assert.ok(Array.isArray(entry.markers)&&entry.markers.every(m=>typeof m.label==='string'&&/^[AB]$/.test(m.label)&&Array.isArray(m.box)&&m.box.length===4&&m.box.every(Number.isFinite)&&m.box[0]>=0&&m.box[1]>=0&&m.box[2]>0&&m.box[3]>0&&m.box[0]+m.box[2]<=100&&m.box[1]+m.box[3]<=100));
    }
    if(entry.series===16&&entry.question===9)assert.deepEqual(entry.markers?.map(m=>m.label),['A','B'],'Q9 requires both observed question targets');
    const native=inside(source,entry.sourcePath),bytes=fs.readFileSync(native);
    assert.equal(path.extname(native).toLowerCase(),'.webm');
    assert.ok(bytes.length>44&&bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3])),'Source video must be a WebM with an EBML signature');
    assert.equal(digest(bytes),entry.sha256,'Source video bytes changed');
    const output='s'+entry.series+'-q'+String(entry.question).padStart(2,'0')+'-'+entry.sha256.slice(0,16)+'.webm';
    const folder=path.join(site,'assets/video/code-b-rousseau-local'),target=path.join(folder,output);
    fs.mkdirSync(folder,{recursive:true});
    if(!fs.existsSync(target)||digest(fs.readFileSync(target))!==entry.sha256)fs.writeFileSync(target,bytes);
    const video={file:'assets/video/code-b-rousseau-local/'+output,usage:'local_only',sha256:entry.sha256,mimeType:entry.mimeType,durationSeconds:entry.durationSeconds,hasEmbeddedAudio:entry.hasEmbeddedAudio,sourceFile,sourcePath:entry.sourcePath,reviewReference:entry.semanticReview.path,playbackReviewReference:entry.playbackReview?.path??null};
    if(entry.questionReveal)video.questionReveal=entry.questionReveal;
    if(entry.markers?.length){video.markers=structuredClone(entry.markers);video.width=entry.width;video.height=entry.height;video.markersRequired=true;}
    if(decision.questionRevealLimitations)video.questionRevealSourceLimitations=decision.questionRevealLimitations;
    const correction=sourceCorrection({source,site,entry,q,sourceFile,video});
    const questionPlaybackComplete=reviewedPlayback(source,site,entry);
    const complete=questionPlaybackComplete&&correction.complete;
    const evidence={series:entry.series,question:entry.question,source:entry.sourcePath,sourceFile,output,sha256:entry.sha256,durationSeconds:entry.durationSeconds,hasEmbeddedAudio:entry.hasEmbeddedAudio,semanticReview:entry.semanticReview,playbackReview:entry.playbackReview??null,videoComplete:complete,...(correction.evidence?{correctionPresentation:correction.evidence}:{})};
    assets.push(evidence);
    const result={video:{...video,...correction.fields},videoComplete:complete};
    pendingCorrection40.set(id+'-q'+q.number,{sourceFile,questionSha256:digest(JSON.stringify(q)),videoJson:JSON.stringify(result.video),
      eligible:usesCorrection40ForNativeQuestion(id,q.number)&&q.requiresSourceCorrectionPresentation===true&&!entry.correctionPresentation,
      questionPlaybackComplete,evidence});
    return result;
  }
  return{assets,selection:{path:filename,sha256:digest(fs.readFileSync(file)),authorization:config.authorization},select,completeWithCorrectionContract};
}
module.exports={createSourceVideoAssets,questionContentSignature:signature};
