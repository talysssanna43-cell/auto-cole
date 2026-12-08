'use strict';
// Compilation gate only. An authoring draft, a PNG or synthetic tests cannot enable a correction.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const signature=q=>digest(JSON.stringify({number:q.number,sourceHeading:q.sourceHeading,choices:q.choices,correct:q.correct,subquestions:q.subquestions??null}));
function inside(base,relative){
 assert.ok(typeof relative==='string'&&relative&&!path.isAbsolute(relative)&&!relative.includes(':'),'Correction evidence must be relative');
 const file=path.resolve(base,relative),realBase=fs.realpathSync(base),realFile=fs.realpathSync(file);
 const rel=path.relative(realBase,realFile);
 assert.ok(rel&&!rel.startsWith('..'+path.sep)&&rel!=='..'&&!path.isAbsolute(rel),'Correction evidence must stay inside its directory');
 return file;
}
function bytes(base,ref){
 assert.ok(ref&&typeof ref.path==='string'&&/^[a-f0-9]{64}$/.test(ref.sha256),'Pinned correction evidence required');
 const value=fs.readFileSync(inside(base,ref.path));assert.equal(digest(value),ref.sha256,'Correction evidence changed: '+ref.path);return value;
}
const json=(base,ref)=>JSON.parse(bytes(base,ref).toString('utf8').replace(/^\uFEFF/,''));
const playerPaths=['assets/js/code-b-rousseau-local.js','assets/css/code-b-rousseau-local.css',
 'assets/js/code-b-rousseau-local-core.js','assets/js/code-b-rousseau-sequence.js','assets/js/code-b-rousseau-animation.js',
 'assets/js/code-b-rousseau-correction-scenes.js','assets/js/code-b-rousseau-correction-overlays.js'];
function sourceCorrection({source,site,entry,q,sourceFile,video,validators}){
 const required=q.requiresSourceCorrectionPresentation===true;
 if(!entry.correctionPresentation)return{fields:{},complete:!required,evidence:null};
 assert.equal(required,true,'A selected correction must have an explicit canonical requirement');
 const pack=json(source,entry.correctionPresentation);
 assert.equal(pack.kind,'source-correction-local-presentation');assert.equal(pack.publication,false);
 assert.equal(pack.series,entry.series);assert.equal(pack.question,q.number);assert.equal(pack.sourceFile,sourceFile);
 assert.equal(pack.questionContentSha256,signature(q),'Correction wording/key binding changed');
 const expected=pack.expected,scenes=pack.sceneTimeline,overlays=pack.overlayTimeline;
 assert.equal(expected.questionNumber,q.number);assert.equal(expected.sourceFile,sourceFile);
 assert.equal(expected.native.src,video.file);assert.equal(expected.native.sha256,video.sha256);
 assert.equal(expected.native.durationSeconds,video.durationSeconds);
 assert.deepEqual(expected.narration,q.localNarrationAssets?.R,'Correction must use the exact captured local R');
 assert.ok(expected.narration?.sourceUrl.endsWith('_BT_R.mp3'));
 if(!validators)validators={
  scenes:require(path.join(site,'assets/js/code-b-rousseau-correction-scenes.js')),
  overlays:require(path.join(site,'assets/js/code-b-rousseau-correction-overlays.js'))};
 validators.scenes.validate(scenes,expected);
 validators.overlays.validate(overlays,{...expected,nativeSha256:video.sha256,scene:scenes.scene});
 // Rehash all actual source references and local assets, including cue captures and production journals.
 const checked=new Set();
 function walk(value){
  if(!value||typeof value!=='object')return;
  if(typeof value.path==='string'&&/^[a-f0-9]{64}$/.test(value.sha256||'')){
   const key='source:'+value.path+':'+value.sha256;if(!checked.has(key)){bytes(source,value);checked.add(key);}}
  if(typeof value.src==='string'&&value.src.startsWith('assets/')&&/^[a-f0-9]{64}$/.test(value.sha256||'')){
   const key='site:'+value.src+':'+value.sha256;if(!checked.has(key)){bytes(site,{path:value.src,sha256:value.sha256});checked.add(key);}}
  for(const child of Object.values(value))walk(child);
 }
 walk({scenes,overlays,expected});
 const sourceReview=json(source,pack.sourceComparisonReview),playback=json(source,pack.playbackReview);
 assert.equal(sourceReview.kind,'source-correction-source-comparison-review');assert.equal(sourceReview.publication,false);
 assert.equal(playback.kind,'source-correction-local-reader-playback-review');assert.equal(playback.publication,false);
 const item=report=>report.items?.find(i=>i.series===entry.series&&i.question===q.number);
 const semantic=item(sourceReview),runtime=item(playback);
 assert.ok(semantic&&runtime,'Both source comparison and actual browser review are required');
 for(const r of[semantic,runtime]){
  assert.equal(r.questionContentSha256,signature(q));assert.equal(r.nativeSha256,video.sha256);
  assert.equal(r.narrationSha256,expected.narration.sha256);
  assert.equal(r.sceneTimelineSha256,digest(JSON.stringify(scenes)));
  assert.equal(r.overlayTimelineSha256,digest(JSON.stringify(overlays)));
 }
 for(const key of['completeSourcePresentationVerified','sourceScenesVerified','sourceAnnotationsVerified','sourceCaptionTextVerified','sourceEndingVerified'])assert.equal(semantic[key],true,'Source comparison incomplete: '+key);
 assert.ok(Array.isArray(semantic.evidence)&&semantic.evidence.length>0);semantic.evidence.forEach(r=>bytes(source,r));
 for(const key of['browserPlaybackVerified','visibleSceneMatched','allSceneStatesObserved','allLayerStatesObserved','allCueStatesObserved','stateAfterEndedMatches','noMediaErrors'])assert.equal(runtime[key],true,'Actual correction playback incomplete: '+key);
 assert.equal(runtime.startedAtSeconds,0);assert.equal(runtime.ended,true);
 assert.ok(Number.isFinite(runtime.durationSeconds)&&Math.abs(runtime.durationSeconds-expected.narration.durationSeconds)<=.05);
 assert.ok(Array.isArray(runtime.evidence)&&runtime.evidence.length>0);runtime.evidence.forEach(r=>bytes(source,r));
 for(const file of playerPaths){
  const player=playback.playerFiles?.find(p=>p.path===file);assert.ok(player,'Current correction player binding missing: '+file);bytes(site,player);
 }
 return{complete:true,fields:{correctionSceneTimeline:scenes,correctionSceneDimensions:scenes.scene,
  correctionSceneImages:expected.images,correctionOverlayTimeline:overlays,
  correctionPresentationReference:entry.correctionPresentation.path},
  evidence:{presentation:entry.correctionPresentation,sourceComparisonReview:pack.sourceComparisonReview,
   playbackReview:pack.playbackReview,complete:true,verifiedInputPins:checked.size}};
}
module.exports={sourceCorrection,questionContentSignature:signature,playerPaths};
