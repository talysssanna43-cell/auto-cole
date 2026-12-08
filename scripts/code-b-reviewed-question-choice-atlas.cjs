'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const candidatePath = 'candidate-s17-q10-choice-atlas-builder-independent-20261126/choice-atlas-evidence.json';
const imagePath = 'assets/images/code-b-rousseau-local/images-series17-s17-q10-priorite-sens-inverse-v2.png';
const sourceImagePath = 'images-series17/s17-q10-priorite-sens-inverse-v2.png';
const sourceImageSha = '399aa7885f846ad829ed77aa5df95f54d03ed7ee01632e7f6cdc80718f1eaac0';
const regionNames = ['road', 'A', 'B', 'C', 'D'];
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

function verifiedFile(corpus, ref) {
  assert.ok(ref && typeof ref.path === 'string' && /^[a-f0-9]{64}$/.test(ref.sha256), 'Invalid Q10 proof reference');
  assert.ok(!path.isAbsolute(ref.path) && !ref.path.includes(':'), 'Q10 proof must be corpus-relative');
  const absolute = fs.realpathSync(path.resolve(corpus, ref.path));
  const relative = path.relative(corpus, absolute);
  assert.ok(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), 'Q10 proof leaves the corpus');
  const bytes = fs.readFileSync(absolute);
  assert.equal(sha(bytes), ref.sha256, 'Q10 proof changed: ' + ref.path);
  return bytes;
}

function buildReviewedChoiceAtlas({ source, data, question, selectedImage, copiedImage }) {
  const ref = data.reviewedQuestionChoiceAtlas;
  if (!ref || question.number !== 10) return null;
  assert.equal(data.seriesNumber, 17);
  assert.equal(ref.path, candidatePath);
  assert.equal(selectedImage, sourceImagePath);
  assert.equal(copiedImage, imagePath);

  const corpus = fs.realpathSync(source);
  const evidence = JSON.parse(verifiedFile(corpus, ref));
  assert.equal(evidence.kind, 's17-q10-reviewed-choice-atlas-builder-input');
  assert.equal(evidence.series, 17);
  assert.equal(evidence.question, 10);
  assert.deepEqual(evidence.questionIdentity, {
    text: question.text, choices: question.choices, correct: question.correct
  });

  const bitmap = verifiedFile(corpus, evidence.originalBitmap);
  assert.equal(evidence.originalBitmap.path, sourceImagePath);
  assert.equal(evidence.originalBitmap.sha256, sourceImageSha);
  assert.equal(bitmap.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
  const { width, height, regions, revealSeconds } = evidence.atlas;
  assert.deepEqual([width, height], [bitmap.readUInt32BE(16), bitmap.readUInt32BE(20)]);
  assert.deepEqual(Object.keys(regions), regionNames);
  for (const region of Object.values(regions)) {
    const { x, y, width: w, height: h, alt } = region;
    assert.ok([x, y, w, h].every(Number.isInteger) && x >= 0 && y >= 0 && w > 0 && h > 0
      && x + w <= width && y + h <= height && typeof alt === 'string' && alt.trim(), 'Invalid Q10 atlas region');
  }

  const reference = JSON.parse(verifiedFile(corpus, evidence.independentManualReview));
  assert.equal(reference.timing.exactRevealSeconds, null, 'An approximate reveal may not be claimed as native timing');
  assert.deepEqual(evidence.observations.roadOnly, reference.timing.lastRoadOnly);
  assert.deepEqual(evidence.observations.panelsVisible, reference.timing.firstChoiceGrid);
  assert.ok(revealSeconds > reference.timing.lastRoadOnly[1] && revealSeconds < reference.timing.firstChoiceGrid[0]);
  const rehearsedData = JSON.parse(verifiedFile(corpus, evidence.ordinaryReaderTrialData));
  const reviewedQuestion = rehearsedData.sessions.find(item => item.id === 'series-17')?.questions.find(item => item.id === 'series-17-q10');
  assert.ok(reviewedQuestion?.choiceAtlas, 'Missing Q10 atlas tested in the ordinary reader');
  const { src: reviewedPath, ...testedAtlas } = reviewedQuestion.choiceAtlas;
  assert.equal(reviewedPath, 'assets/images/code-b-rousseau-prepared/s17-q10-399aa7885f846ad8.png');
  assert.deepEqual(evidence.atlas, testedAtlas, 'Released geometry and timing must match the reviewed reader');
  const rehearsal = JSON.parse(verifiedFile(corpus, evidence.illustratedBrowserTrial));
  assert.equal(rehearsal.question, 10);
  assert.equal(rehearsal.passed, true);
  assert.equal(rehearsal.literalChoiceLabelsAlwaysVisible, true);
  assert.deepEqual(rehearsal.end.labels, question.choices);
  assert.deepEqual(rehearsal.end.visibleCards, regionNames.slice(1));
  assert.equal(rehearsal.end.ended, true);
  assert.ok(rehearsal.evidence.some(frame => !frame.gridVisible && frame.clock < revealSeconds));
  assert.ok(rehearsal.evidence.some(frame => frame.gridVisible && frame.clock >= revealSeconds && frame.clock < rehearsal.end.duration));

  return { src: copiedImage, width, height, regions, revealSeconds };
}

module.exports = { buildReviewedChoiceAtlas, candidatePath, imagePath, sourceImagePath };
