'use strict';
// Explicit fixed-scene contract. The historical pose descriptor is never relabelled.
const assert=require('node:assert/strict');
function fixedScenePack({entry,q,pack,sourceFile,signature,sourceNarrationUrl,proof,copiedAsset}){
 assert.equal(entry.series,16);assert.equal(entry.question,35);
 assert.equal(pack.kind,'fixed-scene-original-animation-reader-assets');assert.equal(pack.publication,false);
 assert.equal(pack.series,entry.series);assert.equal(pack.question,entry.question);assert.equal(pack.sourceFile,sourceFile);
 assert.equal(pack.questionContentSha256,signature(q));
 for(const k of ['number','text','sourceHeading','choices','correct','subquestions','sourceChoiceGroups'])assert.deepEqual(pack.sourceQuestionSnapshot[k],q[k],'Fixed-scene literal differs '+k);
 const a=pack.animation,d=proof(a.sourceDescriptor),review=proof(a.sourcePrototypeReview);
 assert.equal(d.kind,'q35-fixed-background-local-animation-preview');assert.equal(d.series,16);assert.equal(d.question,35);assert.equal(d.publication,false);
 assert.equal(review.kind,'independent-s16-q35-v4-prototype-playback-review');
 assert.equal(review.verdict,'accepted_prototype_on_recorded_playback_and_selected_visual_evidence');
 assert.ok(review.frozenPrototype.some(x=>x.path===a.sourceDescriptor.path&&x.sha256===a.sourceDescriptor.sha256));
 assert.equal(review.sourceConformance.descriptorSha256,a.sourceDescriptor.sha256);
 assert.ok(Object.values(review.sourceConformance.descriptorAuthoringChecks).every(x=>x===true));
 assert.equal(review.sourceConformance.questionChoicesCorrectKeysAndGroupsExact,true);
 for(const ref of [d.dossier,d.poseReview,d.lampReview])proof(ref);
 for(const k of ['number','text','sourceHeading','choices','correct','subquestions','sourceChoiceGroups'])assert.deepEqual(d.sourceQuestion[k],q[k],'Reviewed descriptor literal differs '+k);
 assert.equal(a.usage,'local_only');assert.equal(a.schemaVersion,1);assert.deepEqual(a.stages,d.stages);
 for(const k of ['width','height','background','layers','compositions','captions'])assert.deepEqual(a.fixedScene[k],d[k],'Fixed scene differs '+k);
 assert.equal(a.stages.Q.afterAudio,'continue');assert.equal(a.stages.R.afterAudio,'freeze');assert.equal(a.stages.R.repeatTail,undefined);
 assert.deepEqual(Object.keys(a.frames).sort(),Object.keys(d.originals).sort());
 const qFrames=new Set([...a.stages.Q.timeline,...a.stages.Q.repeatTail.steps].map(x=>x.frameId));assert.deepEqual([...qFrames].sort(),['road_all_dark','road_lower_amber']);
 const images=[],audio=[];
 for(const [id,frame]of Object.entries(a.frames)){
  const original=d.originals[id],asset=pack.assets.find(x=>x.source===original.path&&x.output===frame.src&&x.sha256===original.sha256);
  assert.ok(asset,'Missing original fixed-scene PNG '+id);assert.equal(frame.sha256,original.sha256);assert.deepEqual(frame.allowedStages,qFrames.has(id)?['Q','R']:['R']);
  images.push(copiedAsset(asset,'image'));
 }
 for(const stage of ['Q','R']){
  const declared=d.audio[stage],voice=a.narration[stage],local=q.localNarrationAssets?.[stage];assert.ok(local,'Fixed-scene voice needs an observed local binding '+stage);
  for(const k of ['src','sha256','durationSeconds','sourceUrl'])assert.equal(voice[k],local[k],'Fixed-scene local voice differs '+stage+' '+k);
  assert.equal(voice.sourceUrl,sourceNarrationUrl(q,stage));assert.equal(voice.sha256,declared.sha256);assert.equal(voice.durationSeconds,declared.durationSeconds);
  const asset=pack.audioAssets.find(x=>x.phase===stage&&x.source===declared.path&&x.output===voice.src&&x.sha256===voice.sha256);assert.ok(asset,'Missing fixed-scene source voice '+stage);audio.push(copiedAsset(asset,'audio'));
 }
 return{animation:structuredClone(a),images,audio};
}
module.exports={fixedScenePack};
