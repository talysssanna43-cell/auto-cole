'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const assert = require('node:assert/strict');
const C = require('../assets/js/code-b-rousseau-local-core.js');
const { questionContentSignature } = require('./code-b-source-video.cjs');
const { createSourceNarrationReadiness, verifyObservedNarrationAssets } = require('./code-b-source-narration-readiness.cjs');
const { createCorrectionPresentations, verifiedVideoCorrection, usesCorrection40ForNativeQuestion } = require('./code-b-correction-presentations.cjs');
const { fixedScenePack } = require('./code-b-fixed-scene-animation.cjs');
const { questionOnlyPack, questionOnlyPlayback } = require('./code-b-question-only-animation.cjs');
const { buildReviewedChoiceAtlas, imagePath: questionAtlasOutput, sourceImagePath: questionAtlasOriginal } = require('./code-b-reviewed-question-choice-atlas.cjs');
function requiredAudioUsesVerifiedQuestionNarration({data,q,assets,narrationUrl,narrationReady}){
 if(q.requiresAudio!==true||data.requiresSourceNarration!==true||!narrationReady||typeof q.sourceAudioUrlObserved!=='string'||q.sourceAudioUrlObserved!==narrationUrl(q,'Q'))return false;
 const local=q.localNarrationAssets?.Q;
 return Boolean(local&&assets.some(a=>a.series===data.seriesNumber&&a.question===q.number&&a.phase==='Q'&&a.sourceUrl===q.sourceAudioUrlObserved&&a.output===local.src&&a.sha256===local.sha256&&a.fullDecodeVerified===true));
}
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const encode = value => JSON.stringify(value);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
const requireFlag = (condition, code) => { if (!condition) throw Error(code); };
const nativeChecks = ['timerWaitsForPresentation', 'earlyValidationStopsMedia', 'nextQuestionRemainsStable', 'skippedQuestionMarkedWrong'];
const animationChecks = ['questionTimelineMatches', 'correctionTimelineMatches', 'questionFlashesAfterNarration', 'questionNeverUsesCorrectionPoses', 'narrationBindingsVerified', 'timerAfterNarration20Seconds', 'earlyValidationStopsMedia', 'skipStopsMediaAndMarksWrong', 'nextQuestionRemainsStable', 'navigationStopsMedia', 'imageLoadingVerified', 'examCorrectionDeferred'];
const playerFiles = ['assets/js/code-b-rousseau-local.js', 'assets/css/code-b-rousseau-local.css'];

function createCatalog({ site = path.resolve(__dirname, '..'), source, corpus, manifest } = {}) {
    site = path.resolve(site);
    corpus ||= read(path.join(site, 'assets/data/code-b-rousseau-local.json'));
    manifest ||= read(path.join(site, 'assets/data/code-b-rousseau-local-manifest.json'));
    source = path.resolve(source || manifest.sourceDirectory);
    const checked = new Map();
    const jsonCache = new Map();
    function local(base, name) {
        requireFlag(typeof name === 'string' && name && !path.isAbsolute(name) && !name.includes(':') && !/[?#]/.test(name), 'UNSAFE_MEDIA_PATH');
        const target = path.resolve(base, name);
        const relative = path.relative(fs.realpathSync(base), fs.realpathSync(target));
        requireFlag(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), 'UNSAFE_MEDIA_PATH');
        return target;
    }
    function verified(base, name, expected) {
        requireFlag(/^[a-f0-9]{64}$/.test(expected || ''), 'MISSING_MEDIA_HASH');
        const filename = local(base, name);
        if (!checked.has(filename)) checked.set(filename, digest(fs.readFileSync(filename)));
        requireFlag(checked.get(filename) === expected, 'MEDIA_HASH_MISMATCH');
        return filename;
    }
    function proof(ref) {
        const filename = verified(source, ref?.path ?? ref?.file, ref?.sha256);
        if (!jsonCache.has(filename)) jsonCache.set(filename, read(filename));
        return jsonCache.get(filename);
    }
    function currentPlayers(review, files = playerFiles) {
        requireFlag(files.every(file => {
            const entry = review.playerFiles?.find(p => p.path === file);
            return entry && verified(site, file, entry.sha256);
        }), 'PLAYER_REVIEW_MISSING');
    }
    const assetMap = new Map();
    for (const [kind, folder] of [['assets', 'assets/images/code-b-rousseau-local/'], ['audioAssets', 'assets/audio/code-b-rousseau-local/'], ['videoAssets', 'assets/video/code-b-rousseau-local/'], ['animationAssets', ''], ['animationAudioAssets', ''], ['narrationAssets', '']]) {
        for (const item of manifest[kind] || []) {
            const filename = item.output?.startsWith('assets/') ? item.output : folder + item.output;
            const previous = assetMap.get(filename);
            requireFlag(!previous || previous.sha256 === item.sha256, 'CONFLICTING_MEDIA_HASH');
            assetMap.set(filename, item);
        }
    }
    function media(filename) {
        const entry = assetMap.get(filename);
        requireFlag(entry, 'MEDIA_NOT_IN_MANIFEST');
        verified(site, filename, entry.sha256);
        verified(source, entry.source, entry.sha256);
        return entry;
    }
    let nativeSelection, animationSelection, correctionLoader;
    function native(question, session, correctionContract) {
        nativeSelection ||= read(local(source, 'local-source-video-selection.json'));
        requireFlag(nativeSelection.schemaVersion === 1 && nativeSelection.publicationStatus === 'local_only', 'VIDEO_SELECTION_INVALID');
        const authorization = proof(nativeSelection.authorization);
        requireFlag(authorization.localSourceVideoPlaybackAuthorized === true && authorization.publicationAuthorized === false, 'VIDEO_AUTHORIZATION_INVALID');
        const q = question.sourceQuestion, video = question.video;
        const entry = nativeSelection.items.find(e => e.series === Number(session.id.slice(7)) && e.question === q.number);
        requireFlag(entry && question.videoComplete === true && entry.sourceFile === session.sourceFile && entry.questionContentSha256 === questionContentSignature(q), 'VIDEO_BINDING_INVALID');
        requireFlag(entry.sourcePath === q.sourceVideo && q.sourceMediaKind === 'video' && entry.sourceMediaId === q.sourceMediaId && entry.hasEmbeddedAudio === false && q.requiresAudioVisualSync !== true, 'VIDEO_SOURCE_INVALID');
        const asset = media(video.file);
        if (q.requiresSourceCorrectionPresentation === true || entry.correctionPresentation) {
            if (usesCorrection40ForNativeQuestion(session.id, q.number) && q.requiresSourceCorrectionPresentation === true && !entry.correctionPresentation) {
                const correction = verifiedVideoCorrection(correctionContract?.videoCorrectionAuthority, { sessionId: session.id, sourceFile: session.sourceFile, sourceHash: session.sourceHash, q });
                requireFlag(correction, 'VIDEO_CORRECTION_INCOMPLETE');
                assert.deepEqual(asset.correction40, correction, 'Compiled video correction40 evidence changed');
            } else {
                const correction = require('./code-b-source-correction.cjs').sourceCorrection({ source, site, entry, q, sourceFile: session.sourceFile, video });
                requireFlag(correction.complete === true, 'VIDEO_CORRECTION_INCOMPLETE');
                for (const [field, value] of Object.entries(correction.fields)) assert.deepEqual(video[field], value, 'Compiled correction descriptor changed: ' + field);
            }
        }
        requireFlag(asset.source === entry.sourcePath && asset.sha256 === entry.sha256 && video.sha256 === entry.sha256 && video.sourcePath === entry.sourcePath && video.sourceFile === session.sourceFile && video.durationSeconds === entry.durationSeconds, 'VIDEO_ASSET_INVALID');
        const semantic = proof(entry.semanticReview);
        const decision = semantic.items?.find(e => e.series === entry.series && e.question === q.number);
        requireFlag(decision && decision.sourcePath === entry.sourcePath && decision.sha256 === entry.sha256 && decision.sceneMatchVerified === true && decision.completeQuestionClipVerified === true && decision.sourceMediaId === entry.sourceMediaId && decision.hasEmbeddedAudio === false && Math.abs(decision.durationSeconds - entry.durationSeconds) <= .05, 'VIDEO_SEMANTIC_REVIEW_INVALID');
        requireFlag(questionContentSignature({ number: q.number, ...decision.questionSignature }) === entry.questionContentSha256, 'VIDEO_QUESTION_REVIEW_INVALID');
        const review = proof(entry.playbackReview);
        requireFlag(review.kind === 'native-source-video-browser-review' && review.publication === false && nativeChecks.every(k => review.interactionChecks?.[k] === true), 'VIDEO_PLAYBACK_REVIEW_INVALID');
        currentPlayers(review);
        const played = review.videos?.find(e => e.series === entry.series && e.question === q.number && e.sourcePath === entry.sourcePath && e.sha256 === entry.sha256);
        requireFlag(played && played.browserPlaybackVerified === true && played.startedAtSeconds === 0 && played.ended === true && played.visibleSceneMatched === true && Math.abs(played.observedDurationSeconds - entry.durationSeconds) <= .05, 'VIDEO_PLAYBACK_INCOMPLETE');
    }
    function animation(question, session) {
        animationSelection ||= read(local(source, 'local-source-animation-selection.json'));
        requireFlag(animationSelection.schemaVersion === 1 && animationSelection.publicationStatus === 'local_only', 'ANIMATION_SELECTION_INVALID');
        const q = question.sourceQuestion, animation = question.animation;
        const entry = animationSelection.items.find(e => e.series === Number(session.id.slice(7)) && e.question === q.number);
        requireFlag(entry && question.animationComplete === true && entry.sourceFile === session.sourceFile && q.requiresAudio !== true && q.requiresAudioVisualSync !== true, 'ANIMATION_BINDING_INVALID');
        const pack = proof(entry.animationAssets);
        if (pack.kind === 'question-only-original-animation-reader-assets') {
            const checked = questionOnlyPack({ entry, q, pack, sourceFile: session.sourceFile, proof, media(binding) {
                const selected = media(binding.output);
                requireFlag(selected.source === binding.source && selected.sha256 === binding.sha256, 'ANIMATION_ASSET_INVALID');
                return selected;
            } });
            assert.deepEqual(animation, checked.animation, 'Compiled question-only descriptor changed');
            const verifiedPlayback = questionOnlyPlayback({ entry, q, animation, proof, playerMatches: (review, file) => {
                const matching = review.playerFiles?.find(player => player.path === file);
                return matching && verified(site, file, matching.sha256);
            } });
            requireFlag(verifiedPlayback, 'QUESTION_ANIMATION_PLAYBACK_INCOMPLETE');
            return;
        }
        requireFlag(entry.questionContentSha256 === questionContentSignature(q), 'ANIMATION_BINDING_INVALID');
        if (pack.kind === 'fixed-scene-original-animation-reader-assets') {
            const rebuilt = fixedScenePack({ entry, q, pack, sourceFile: session.sourceFile, signature: questionContentSignature, sourceNarrationUrl: C.sourceNarrationUrl, proof,
                copiedAsset(asset) {
                    const selected = media(asset.output);
                    requireFlag(selected.source === asset.source && selected.sha256 === asset.sha256, 'ANIMATION_ASSET_INVALID');
                    return selected;
                } });
            assert.deepEqual(animation, rebuilt.animation, 'Compiled fixed-scene descriptor changed');
        } else {
            requireFlag(pack.kind === 'staged-original-animation-reader-assets' && pack.publication === false && pack.series === entry.series && pack.question === q.number && pack.sourceFile === session.sourceFile && pack.questionContentSha256 === entry.questionContentSha256, 'ANIMATION_PACK_INVALID');
            assert.deepEqual(animation, pack.animation);
            for (const key of ['number', 'text', 'sourceHeading', 'choices', 'correct', 'subquestions', 'sourceChoiceGroups']) assert.deepEqual(pack.sourceQuestionSnapshot[key], q[key]);
            const descriptor = proof(animation.sourceDescriptor), timing = proof(animation.timingReview);
            requireFlag(descriptor.kind === 'reviewed-pose-animation-preview' && descriptor.publication === false && descriptor.series === entry.series && descriptor.question === q.number && timing.decision === 'accepted_for_isolated_browser_QA_only' && ['questionCorrectionAttributionPassed', 'allMeasuredSourceTransitionsRetained', 'audioPairingPassed'].every(k => timing.checks?.[k] === true), 'ANIMATION_TIMING_REVIEW_INVALID');
            assert.deepEqual(animation.stages, descriptor.stages);
            assert.deepEqual(Object.keys(animation.frames).sort(), Object.keys(descriptor.frames).sort());
            for (const [id, frame] of Object.entries(animation.frames)) {
                const original = descriptor.frameEvidence[id], asset = media(frame.src);
                requireFlag(asset.sha256 === frame.sha256 && original.image.sha256 === frame.sha256 && original.image.path === asset.source, 'ANIMATION_FRAME_INVALID');
                assert.deepEqual(frame.allowedStages, original.allowedStages);
                proof(original.review); proof(original.production);
            }
            const audio = media(animation.narration.R.src), audioReview = proof(entry.correctionAudioReview);
            requireFlag(audio.sha256 === animation.narration.R.sha256 && audioReview.series === entry.series && audioReview.question === q.number && audioReview.sourceAudio.sha256 === audio.sha256 && audioReview.sourceAudio.observedUrl === C.sourceNarrationUrl(q, 'R') && animation.narration.Q.src === C.sourceNarrationUrl(q, 'Q'), 'ANIMATION_NARRATION_INVALID');
        }
        const review = proof(entry.playbackReview);
        requireFlag(review.kind === 'source-animation-reader-browser-review' && review.publication === false && review.readerIntegrationVerified === true && animationChecks.every(k => review.checks?.[k] === true), 'ANIMATION_PLAYBACK_REVIEW_INVALID');
        currentPlayers(review, [...playerFiles, 'assets/js/code-b-rousseau-animation.js']);
        const played = review.items?.find(e => e.series === entry.series && e.question === q.number);
        requireFlag(played && played.animationAssetsSha256 === entry.animationAssets.sha256 && played.descriptorSha256 === animation.sourceDescriptor.sha256 && played.questionContentSha256 === entry.questionContentSha256 && played.questionPlaybackVerified === true && played.correctionPlaybackVerified === true, 'ANIMATION_PLAYBACK_INCOMPLETE');
    }
    const catalog = {
        schemaVersion: 1, publicationStatus: 'local_only', ready: false,
        sourceCorpusSha256: digest(encode(corpus)), sourceManifestSha256: digest(encode(manifest)),
        sessions: [], themes: [], exams: [],
        excluded: { sessions: [], themes: [], exams: [{ reason: 'no-distinct-completed-mock-exam-source' }] },
        requirements: { narration: 'source-online', networkRequired: true, recordedThemeNarrationRequired: true },
        counts: {}, evidence: {}
    };
    const seen = new Set();
    for (const session of corpus.sessions || []) {
        if (session.kind === 'course-quiz') {
            catalog.excluded.themes.push({ id: session.id, title: session.title, reason: 'browser-speech-is-not-finalized-recorded-narration' });
            continue;
        }
        try {
            requireFlag(/^series-[1-9]\d*$/.test(session.id) && !seen.has(session.id), 'DUPLICATE_OR_INVALID_SESSION');
            seen.add(session.id);
            requireFlag(session.kind === 'training-series' && session.trainingEnabled === true && session.questions?.length === 40 && session.questions.every(q => q.visualComplete === true && q.audioComplete === true), 'INCOMPLETE_SESSION_MEDIA');
            const sourceRecord = manifest.sourceFiles.find(e => e.file === session.sourceFile);
            const canonical = read(local(source, session.sourceFile));
            requireFlag(sourceRecord && sourceRecord.sha256 === session.sourceHash && digest(encode(canonical)) === session.sourceHash && canonical.questions?.length === 40 && canonical.questionsAndAnswersComplete === true, 'SOURCE_TRANSCRIPT_MISMATCH');
            const numbers = new Set();
            const narrationReady = createSourceNarrationReadiness({ source, site, data: canonical, narrationUrl: C.sourceNarrationUrl });
            const observedNarrationAssets = canonical.requiresSourceNarration === true ? verifyObservedNarrationAssets({ source, site, data: canonical, narrationUrl: C.sourceNarrationUrl }) : [];
            requireFlag(Boolean(session.requiresCorrectionPresentations) === (canonical.requiresCorrectionPresentations === true), 'CORRECTION_REQUIREMENT_MISMATCH');
            let correctionContract;
            if (canonical.requiresCorrectionPresentations === true) {
                correctionLoader ||= createCorrectionPresentations({ source, site });
                const questions = structuredClone(session.questions);
                correctionContract = correctionLoader.select({ sessionId: session.id, sourceFile: session.sourceFile, sourceHash: session.sourceHash, questions, required: true });
                requireFlag(correctionContract.complete === true && session.correctionPresentationsComplete === true, 'CORRECTION_PRESENTATIONS_INCOMPLETE');
                for (const collection of [corpus.correctionPresentations, manifest.correctionPresentations]) {
                    const bindings = (collection || []).filter(item => item.sessionId === session.id);
                    requireFlag(bindings.length === 1, 'CORRECTION_BINDING_MISSING');
                    assert.deepEqual(bindings[0], correctionContract.binding, 'Compiled correction40 binding changed');
                }
                for (const [index, question] of session.questions.entries()) assert.deepEqual(question.correctionPresentation, questions[index].correctionPresentation, 'Compiled correction40 question changed');
            }
            for (const [index, question] of session.questions.entries()) {
                const q = question.sourceQuestion;
                assert.deepEqual(q, canonical.questions[index]);
                requireFlag(q.number === index + 1 && question.id === session.id + '-q' + q.number && question.sessionId === session.id && !numbers.has(q.number), 'QUESTION_IDENTITY_INVALID');
                numbers.add(q.number);
                requireFlag(C.sourceNarrationUrl(q, 'Q') && C.sourceNarrationUrl(q, 'R') && narrationReady(q), 'QUESTION_NARRATION_INCOMPLETE');
                requireFlag(q.requiresAudioReview !== true, 'QUESTION_AUDIO_REVIEW_PENDING');
                requireFlag(q.requiresAudio !== true || question.audio || requiredAudioUsesVerifiedQuestionNarration({ data: canonical, q, assets: observedNarrationAssets, narrationUrl: C.sourceNarrationUrl, narrationReady: narrationReady(q) }), 'REQUIRED_QUESTION_AUDIO_MISSING');
                requireFlag(question.image || question.sequenceImages?.length || Object.keys(question.choiceImages || {}).length || question.video || question.animation, 'QUESTION_VISUAL_MISSING');
                for (const filename of [question.image, question.audio, ...(question.sequenceImages || []).map(e => e.file), ...Object.values(question.choiceImages || {})].filter(Boolean)) media(filename);
                if (canonical.seriesNumber===17 && q.number===10 && (canonical.reviewedQuestionChoiceAtlas || question.image===questionAtlasOutput)) {
                    const asset = (manifest.assets || []).find(item => 'assets/images/code-b-rousseau-local/'+item.output===question.image);
                    requireFlag(asset?.source===questionAtlasOriginal, 'QUESTION_CHOICE_ATLAS_ASSET_MISSING');
                    const atlas = buildReviewedChoiceAtlas({ source, data: canonical, question: q, selectedImage: asset.source, copiedImage: question.image });
                    requireFlag(atlas && question.choiceAtlas, 'QUESTION_CHOICE_ATLAS_INCOMPLETE');
                    assert.deepEqual(question.choiceAtlas, atlas, 'Compiled choice atlas changed');
                }
                if (question.video) native(question, session, correctionContract);
                if (question.animation) animation(question, session);
                requireFlag(!(question.video && question.animation), 'CONFLICTING_TEMPORAL_MEDIA');
            }
            catalog.sessions.push({ id: session.id, title: session.title, sourceHash: session.sourceHash, questionCount: 40,
                videoCount: session.questions.filter(q => q.video).length, animationCount: session.questions.filter(q => q.animation).length, narration: 'source-online' });
        } catch (error) {
            catalog.excluded.sessions.push({ id: session.id, title: session.title, reason: /^[A-Z_]+$/.test(error.message) ? error.message : 'READINESS_VERIFICATION_FAILED' });
        }
    }
    catalog.ready = catalog.sessions.length > 0;
    catalog.counts = { sessions: catalog.sessions.length, questions: catalog.sessions.reduce((n, s) => n + s.questionCount, 0), videos: catalog.sessions.reduce((n, s) => n + s.videoCount, 0), animations: catalog.sessions.reduce((n, s) => n + s.animationCount, 0), themes: 0, exams: 0 };
    catalog.evidence = { checkedFiles: checked.size, nativePlaybackChecks: nativeChecks, animationPlaybackChecks: animationChecks, playerFiles: [...new Set([...playerFiles, 'assets/js/code-b-rousseau-animation.js'])].filter(f => fs.existsSync(path.join(site, f))).map(f => ({ path: f, sha256: digest(fs.readFileSync(path.join(site, f))) })) };
    return catalog;
}

function build(site = path.resolve(__dirname, '..')) {
    const catalog = createCatalog({ site });
    const filename = path.join(site, 'assets/data/code-b-ready-catalog.json');
    const content = JSON.stringify(catalog, null, 2) + '\n';
    const changed = !fs.existsSync(filename) || fs.readFileSync(filename, 'utf8') !== content;
    if (changed) fs.writeFileSync(filename, content);
    return { changed, ...catalog.counts, ready: catalog.ready, excluded: catalog.excluded };
}
if (require.main === module) console.log(JSON.stringify(build(process.argv[2] && path.resolve(process.argv[2]))));
module.exports = { createCatalog, build };
