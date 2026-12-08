
'use strict';

const assert = require('node:assert/strict');
const {questionNarrationSignature} = require('./code-b-source-narration-readiness.cjs');
const {sourceNarrationUrl} = require('../assets/js/code-b-rousseau-local-core.js');

const questions = [1, 7, 13, 25, 28, 30, 40];
const playerFiles = ['assets/js/code-b-rousseau-local.js', 'assets/js/code-b-rousseau-animation.js', 'assets/css/code-b-rousseau-local.css'];
const interactionChecks = ['timerAfterNarration20Seconds', 'earlyValidationStopsMedia', 'skipStopsMediaAndMarksWrong',
  'nextQuestionRemainsStable', 'navigationStopsMedia', 'examCorrectionDeferred'];

function exactKeys(value, expected) {
  assert.deepEqual(Object.keys(value).sort(), [...expected].sort());
}

function questionOnlyPack({entry, q, pack, sourceFile, proof, media}) {
  assert.equal(entry.series, 18);
  assert(questions.includes(q.number));
  assert.equal(entry.question, q.number);
  assert.equal(pack.kind, 'question-only-original-animation-reader-assets');
  assert.equal(pack.schemaVersion, 2);
  assert.equal(pack.series, entry.series);
  assert.equal(pack.question, q.number);
  assert.equal(pack.phase, 'Q');
  assert.equal(pack.sourceFile, sourceFile);
  assert.equal(entry.sourceFile, sourceFile);
  assert.equal(pack.questionSourceMediaId, q.sourceMediaId);
  assert.equal(pack.publication, false);
  assert.equal(pack.animationComplete, false);
  assert.notEqual(q.requiresAudio, true);
  assert.notEqual(q.requiresAudioVisualSync, true);
  assert.equal(entry.questionContentSha256, questionNarrationSignature(q));
  assert.equal(pack.questionContentSha256, entry.questionContentSha256);
  assert.equal(questionNarrationSignature(pack.identity), entry.questionContentSha256);

  const animation = pack.animation;
  assert.equal(animation.schemaVersion, 2);
  assert.equal(animation.usage, 'local_only');
  assert.equal(animation.phaseScope, 'question_only');
  exactKeys(animation.stages, ['Q']);
  exactKeys(animation.narration, ['Q']);
  exactKeys(animation.stages.Q, ['afterAudio', 'timeline']);
  assert.equal(animation.stages.Q.afterAudio, 'freeze');

  const descriptor = proof(animation.sourceDescriptor);
  const timing = proof(animation.timingReview);
  for (const record of [descriptor, timing]) {
    assert.equal(record.series, 18);
    assert.equal(record.question, q.number);
    assert.equal(record.phase, 'Q');
    assert.equal(record.sourceId, q.sourceMediaId);
    assert.equal(record.publication, false);
  }
  assert.equal(descriptor.questionContentSha256, entry.questionContentSha256);
  assert.deepEqual(timing.descriptor, animation.sourceDescriptor);
  assert.deepEqual(timing.candidate, descriptor.candidate);
  assert.deepEqual(timing.timeline, animation.stages.Q.timeline);
  assert.deepEqual(descriptor.fixedScene, animation.fixedScene);
  assert.equal(animation.fixedScene, undefined, 'Each question-only state must be a complete original image');
  if (q.number === 7) {
    exactKeys(animation.frames, ['off','on']);
    assert.equal(descriptor.basis, 'whole_frame_reverse_edit_sampled_windows');
  }
  assert.equal(descriptor.fallbackFrameId, animation.fallbackFrameId);
  assert(Object.hasOwn(animation.frames, animation.fallbackFrameId));

  const voice = animation.narration.Q;
  assert.deepEqual(voice, q.localNarrationAssets.Q);
  assert.equal(voice.sourceUrl, sourceNarrationUrl(q, 'Q'));
  assert.deepEqual(pack.narrationAsset, {phase:'Q', source:descriptor.narrationSource.path, output:voice.src,
    sha256:voice.sha256, sourceUrl:voice.sourceUrl, durationSeconds:voice.durationSeconds, reuseFromNarrationSelection:true});
  assert.equal(descriptor.narrationSource.sha256, voice.sha256);
  assert(Number.isFinite(voice.durationSeconds) && voice.durationSeconds > 0);

  const checkedImages = new Map();
  const stem = 'assets/images/code-b-rousseau-local/s18-q'+String(q.number).padStart(2, '0')+'-animation-';
  exactKeys(animation.frames, Object.keys(descriptor.frames));
  for (const [id, frame] of Object.entries(animation.frames)) {
    exactKeys(frame, ['src', 'sha256', 'allowedStages']);
    assert.match(frame.sha256, /^[a-f0-9]{64}$/);
    assert.deepEqual(frame.allowedStages, ['Q']);
    assert.equal(frame.src, stem+frame.sha256.slice(0, 16)+'.png');
    const original = descriptor.frames[id];
    assert.equal(frame.sha256, original.sha256);
    const asset = pack.assets.find(row => row.output === frame.src);
    assert.deepEqual(asset, {source:original.path, output:frame.src, sha256:frame.sha256});
    if (!checkedImages.has(frame.src)) checkedImages.set(frame.src, asset);
  }
  assert.equal(checkedImages.size, pack.assets.length);
  const timeline = animation.stages.Q.timeline;
  assert.ok(Array.isArray(timeline) && timeline.length >= 2);
  assert.equal(timeline[0].atSeconds, 0);
  let previous = -1;
  for (const stage of timeline) {
    exactKeys(stage, ['frameId', 'atSeconds']);
    assert(Number.isFinite(stage.atSeconds) && stage.atSeconds > previous && stage.atSeconds <= voice.durationSeconds);
    assert(Object.hasOwn(animation.frames, stage.frameId));
    previous = stage.atSeconds;
  }
  assert.equal(timing.holdAtEnd, timeline.at(-1).frameId);
  if (q.number === 40) assert(checkedImages.size === 1 || entry.sourceContinuityReview,
    'A different Q40 intermediate scene needs direct source evidence');

  for (const asset of checkedImages.values()) media(asset, 'image');
  media(pack.narrationAsset, 'audio');
  return {animation:structuredClone(animation), images:[...checkedImages.values()], audio:pack.narrationAsset};
}

function questionOnlyPlayback({entry, q, animation, proof, playerMatches}) {
  if (!entry.playbackReview) return false;
  const review = proof(entry.playbackReview);
  assert.equal(review.kind, 'question-only-source-animation-reader-browser-review');
  assert.equal(review.publication, false);
  assert.equal(review.series, entry.series);
  if (!playerFiles.every(file => playerMatches(review, file))) return false;
  if (!interactionChecks.every(key => review.interactionChecks?.[key] === true)) return false;
  const played = review.items?.find(row => row.question === entry.question);
  if (!played || played.sourcePresentationAccepted !== true) return false;
  assert.equal(played.animationAssetsSha256, entry.animationAssets.sha256);
  assert.equal(played.questionContentSha256, entry.questionContentSha256);
  assert.equal(played.descriptorSha256, animation.sourceDescriptor.sha256);
  const receipt = proof(played.ordinaryReceipt);
  assert.equal(receipt.question, q.number);
  assert.equal(receipt.bundle?.sha256, review.bundle.sha256);
  assert.equal(receipt.published, false);
  assert.equal(receipt.trainedRealAccount, false);
  assert.deepEqual(receipt.expectedKey, q.correct);
  for (const phase of ['Q', 'R']) {
    const voice = q.localNarrationAssets[phase], actual = receipt[phase];
    assert.equal(actual.phase, phase);
    assert.equal(actual.sourceUrl, voice.sourceUrl);
    assert.equal(actual.localAssetSha256, voice.sha256);
    assert.equal(actual.startedAtSeconds, 0);
    assert.equal(actual.ended, true);
    assert.equal(actual.playbackRate, 1);
  }
  const displayed = receipt.Q.stagedObservations?.animation;
  assert(displayed?.observed?.length > 0);
  if (q.number === 40 && displayed.sourceStillReservation) {
    if (!entry.sourceContinuityReview) return false;
    const continuity = proof(entry.sourceContinuityReview);
    assert.equal(continuity.kind, 's18-q40-observed-question-visual-continuity-independent-review');
    assert.equal(continuity.sourceId, q.sourceMediaId);
    assert.equal(continuity.verdict, 'accepted_for_sampled_visual_continuity_only');
    assert.equal(continuity.series, entry.series);
    assert.equal(continuity.question, q.number);
    assert.equal(continuity.phase, 'Q');
    assert.equal(continuity.middlePaintingInsideDeclaredQ02WindowDemonstrated, true);
    assert.equal(continuity.allProtectedInputsUnchanged, true);
    assert.equal(continuity.publication, false);
  }
  return true;
}

module.exports = {questionOnlyPack, questionOnlyPlayback};
