(async function () {
  'use strict';

  const main = document.getElementById('rousseauMain');
  const C = window.RousseauLocalCore;
  const studentPage = document.body.dataset.rousseauMode === 'student';
  const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const QUESTION_SECONDS = 20;
  const LOCAL_NARRATION_PATH = /^assets\/audio\/code-b-rousseau-local\/[A-Za-z0-9][A-Za-z0-9_-]*\.mp3$/;
  const storageKey = 'breteuil.rousseau-authorized.local-preview.v2.scores';
  const esc = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));
  // Reviewed whole-panel native context. The raw atlas must never be exposed as a plain img.
  const nativeContextCropSha = '8b26f17a02e5315b1e77b2200dbfb0824d0a91bde41568ccb6b2aeda7fa771ba';
  const nativeContextCropReview = '1243aa2b9bd90fd508c55fe6cb965edbe2e86f3ac037bb5017d40bc9a49e825f';
  const nativeContextCropPaths = [
    'assets/images/code-b-rousseau-prepared/s16-q32-8b26f17a02e5315b.png',
    'assets/images/code-b-rousseau-local/images-series16-q32-native-context-atlas-v1.png'
  ];
  const nativeContextChecks = new Map();
  function needsNativeContextCrop(question) {
    return question.imageCropRequired === true || Object.prototype.hasOwnProperty.call(question, 'contextCrop')
      || question.imageSha256 === nativeContextCropSha
      || /8b26f17a02e5315b|q32-native-context-atlas/.test(String(question.image || ''));
  }
  function validNativeContextCrop(question) {
    const c = question.contextCrop;
    return localHost && ['prepared-series-16-q32','series-16-q32'].includes(question.id)
      && question.sourceQuestion?.number === 32 && question.imageCropRequired === true
      && nativeContextCropPaths.includes(question.image) && question.imageSha256 === nativeContextCropSha
      && c?.schemaVersion === 1 && c.kind === 'reviewed-native-panel' && c.assetSha256 === nativeContextCropSha
      && c.sourceWidth === 1254 && c.sourceHeight === 1254
      && c.x === 4 && c.y === 4 && c.width === 1246 && c.height === 470
      && c.review?.path === 's16-q32-isolated-context-independent-review-20261118.json'
      && c.review.sha256 === nativeContextCropReview;
  }
  function contextImageMarkup(question, alt, {lazy = false, enlarged = false, questionPhase = false} = {}) {
    if (questionPhase && localHost && question.id === 'series-18-q26' && question.sourceQuestion?.number === 26
      && question.image === 'assets/images/code-b-rousseau-local/images-series18-s18-q26-reviewed-7b73a04ee3b906ad.png') {
      return `<div class="scene" data-question-context-outline="s18-q26" style="position:relative;container-type:inline-size;overflow:hidden;aspect-ratio:1672/941;max-height:none;${enlarged ? 'width:1672px;max-width:none;' : 'width:100%;'}">`
        + `<img src="${esc(question.image)}" alt="${esc(alt)}" width="1672" height="941"${lazy ? ' loading="lazy"' : ''} style="display:block;width:100%;height:100%;object-fit:contain">`
        + '<span class="native-question-marker" aria-hidden="true" style="left:57.9%;top:32.2%;width:6.9%;height:19.3%;border-color:#fff23d;border-width:clamp(2px,.7cqi,5px);border-radius:6px"></span>'
        + '</div>';
    }
    if (!needsNativeContextCrop(question))
      return `<img${enlarged ? '' : ' class="scene"'} src="${esc(question.image)}"${lazy ? ' loading="lazy"' : ''} alt="${esc(alt)}">`;
    if (!validNativeContextCrop(question)) return '<p class="notice" role="status">Illustration indisponible.</p>';
    const c = question.contextCrop;
    return `<div class="scene native-context-crop" data-native-context-crop style="position:relative;overflow:hidden;aspect-ratio:1246/470;max-height:none;${enlarged ? 'width:1246px;max-width:none;' : 'width:100%;'}">`
      + `<img data-native-context-image data-native-context-path="${esc(question.image)}" src="${esc(question.image)}" alt="${esc(alt)}"${lazy ? ' loading="lazy"' : ''}`
      + ` style="position:absolute;visibility:hidden;min-width:0;max-width:none;max-height:none;margin:0;border-radius:0;left:${-100*c.x/c.width}%;top:${-100*c.y/c.height}%;width:${100*c.sourceWidth/c.width}%;height:${100*c.sourceHeight/c.height}%">`
      + '</div>';
  }
  function failNativeContextImage(image) {
    const frame = image.closest('[data-native-context-crop]');
    image.style.visibility = 'hidden'; image.removeAttribute('src');
    if (frame) { frame.replaceChildren(); frame.textContent = 'Illustration indisponible.'; frame.style.aspectRatio = 'auto'; }
  }
  async function verifyNativeContextImage(image) {
    try {
      const asset = image.dataset.nativeContextPath;
      if (!localHost || !nativeContextCropPaths.includes(asset) || image.naturalWidth !== 1254 || image.naturalHeight !== 1254) throw Error('CROP_IMAGE');
      const url = new URL(asset, document.baseURI), loaded = new URL(image.currentSrc || image.src, document.baseURI);
      if (url.origin !== location.origin || loaded.href !== url.href) throw Error('CROP_SOURCE');
      if (!nativeContextChecks.has(url.href)) nativeContextChecks.set(url.href, (async () => {
        const response = await window.fetch(url.href, {credentials:'omit',cache:'no-store',redirect:'error'});
        if (!response.ok) throw Error('CROP_FETCH');
        const hash = await window.crypto.subtle.digest('SHA-256', await response.arrayBuffer());
        if ([...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,'0')).join('') !== nativeContextCropSha) throw Error('CROP_HASH');
      })().catch(error => { nativeContextChecks.delete(url.href); throw error; }));
      await nativeContextChecks.get(url.href);
      if (!image.isConnected) return;
      if (new URL(image.currentSrc || image.src, document.baseURI).href !== url.href) throw Error('CROP_CHANGED');
      image.style.visibility = 'visible';
    } catch { failNativeContextImage(image); }
  }
  main.addEventListener('load', event => {
    if (event.target?.matches?.('img[data-native-context-image]')) void verifyNativeContextImage(event.target);
  }, true);
  main.addEventListener('error', event => {
    if (event.target?.matches?.('img[data-native-context-image]')) failNativeContextImage(event.target);
  }, true);

  let data;
  let correctionPresentations = null;
  let correctionPresentationPlayback = null;
  let preparedSessions = [];
  let preparedLoadStatus = 'loading';
  let active = null;
  let lastResult = null;
  let deadlineTimer = null;
  let displayTimer = null;
  let narrationWatchdog = null;
  let narrationGeneration = 0;
  let nativeVideoPlayback = null;
  let nativeCorrectionFramePlayback = null;
  let nativeCorrectionOverlayPlayback = null;
  let nativeCorrectionScenePlayback = null;
  let animationPlayback = null;
  let student = null;
  let accountRecords = [];
  let accountStatus = 'loading';
  let pendingKey = null;
  let initialAccountProgress = null;
  let chosenSyntheticVoice;

  if (!studentPage && !localHost) {
    main.innerHTML = '<p class="notice">Cet aperçu est disponible sur le serveur local uniquement.</p>';
    return;
  }

  if (studentPage) {
    try {
      student = await window.authSession.requireRole(['student']);
      if (!student) {
        location.replace('connexion.html?redirect=' + encodeURIComponent('code-b-rousseau.html' + location.hash));
        return;
      }
      pendingKey = `breteuil.rousseau.v1.pending.${student.id}`;
    } catch {
      main.innerHTML = '<p class="notice">Connexion élève indisponible. La séance ne peut pas être enregistrée sur votre compte.</p>';
      return;
    }
    try {
      initialAccountProgress = await accountRequest();
      if (initialAccountProgress.rousseauEnabled !== true) {
        main.innerHTML = '<p class="notice">Les séries relevées ne sont pas encore ouvertes aux comptes élèves.</p>';
        return;
      }
      accountRecords = Array.isArray(initialAccountProgress.rousseauRecords) ? initialAccountProgress.rousseauRecords : [];
      accountStatus = 'ready';
    } catch {
      main.innerHTML = '<p class="notice">La disponibilité des séries ne peut pas être vérifiée. Réessayez lorsque le service fonctionne.</p>';
      return;
    }
  }

  try {
    const response = await fetch('assets/data/code-b-rousseau-local.json', { cache: 'no-store' });
    if (!response.ok) throw Error('LOAD');
    data = await response.json();
  } catch {
    main.textContent = 'Le corpus local est indisponible. Relancer son générateur.';
    return;
  }

  if (localHost && data.correctionPresentations?.length) {
    try {
      correctionPresentations = await window.RousseauCorrectionPresentations.load({
        bindings: data.correctionPresentations, sessions: data.sessions, window, document, hostname: location.hostname
      });
    } catch { correctionPresentations = null; }
  }
  const hasCorrectionPresentation = question => Boolean(correctionPresentations?.has(question));
  function mountCorrectionPresentation(question, container, isCurrent) {
    try { correctionPresentationPlayback = correctionPresentations.mount({question, container, isCurrent}); }
    catch { if (container) container.textContent = 'La présentation complète de cette correction est indisponible.'; }
  }

  // This optional corpus is available only in the local consultation page.
  // Its flags are deliberately not trusted: prepared sessions cannot become exercises.
  async function loadPrepared() {
    let loadTimeout;
    try {
      const prepared = await Promise.race([
        (async () => {
          const response = await fetch('assets/data/code-b-rousseau-prepared.json', { cache: 'no-store' });
          if (!response.ok) throw Error('PREPARED_LOAD');
          return response.json();
        })(),
        new Promise((_, reject) => { loadTimeout = setTimeout(() => reject(Error('PREPARED_TIMEOUT')), 8000); })
      ]);
      if (prepared.publicationStatus !== 'local_only' || prepared.purpose !== 'prepared_read_only_consultation'
        || !Array.isArray(prepared.sessions)) throw Error('PREPARED_FORMAT');
      const ids = new Set();
      const flags = { prepared: true, contextOnly: true, visualComplete: false, audioComplete: false,
        mediaComplete: false, temporalReconstructionComplete: false, trainingEnabled: false };
      preparedSessions = prepared.sessions.map(session => {
        const number = Number(/^prepared-series-(\d+)$/.exec(session.id)?.[1]);
        if (!Number.isInteger(number) || number < 15 || number > 120 || session.seriesNumber !== number
          || session.prepared !== true || ids.has(session.id) || !Array.isArray(session.questions)
          || session.questions.length !== 40) throw Error('PREPARED_SESSION');
        ids.add(session.id);
        const questions = session.questions.map((question, index) => {
          const source = question.sourceQuestion;
          if (!source || source.number !== index + 1 || !Array.isArray(source.choices) || !source.choices.length
            || !Array.isArray(source.correct) || !source.correct.length
            || new Set(source.correct).size !== source.correct.length
            || !source.correct.every(answer => Number.isInteger(answer) && answer >= 0 && answer < source.choices.length)
            || C.groups(source).flatMap(group => group.indexes).join(',') !== source.choices.map((_, i) => i).join(',')) {
            throw Error('PREPARED_QUESTION');
          }
          const image = typeof question.image === 'string'
            && new RegExp(`^assets/images/code-b-rousseau-prepared/s${number}-q${String(index + 1).padStart(2, '0')}-[a-f0-9]{16}\\.png$`).test(question.image)
            ? question.image : null;
          return { ...question, ...flags, sourceQuestion: source,
            id: `${session.id}-q${index + 1}`, sessionId: session.id, image,
            audio: null, video: null, videoComplete: false, animation: null, animationComplete: false, choiceImages: {}, sequenceImages: [],
            contextReservations: Array.isArray(question.contextReservations)
              ? question.contextReservations.filter(note => typeof note === 'string') : [] };
        });
        return { ...session, ...flags, kind: 'prepared-series', title: `Série ${number}`,
          questions, illustratedQuestions: questions.filter(question => question.image).length };
      });
      preparedLoadStatus = 'ready';
    } catch {
      preparedSessions = [];
      preparedLoadStatus = 'unavailable';
    } finally {
      clearTimeout(loadTimeout);
    }
  }

  const find = id => data.sessions.find(session => session.id === id) || preparedSessions.find(session => session.id === id);
  const isPrepared = session => session?.prepared === true || session?.kind === 'prepared-series'
    || /^prepared-series-/.test(session?.id || '');
  const canTrain = session => Boolean(session && !isPrepared(session) && session.trainingEnabled === true
    && (session.requiresCorrectionPresentations !== true || session.correctionPresentationsComplete === true && correctionPresentations?.isReady(session))
    && session.questions.every(question => !question.video || (question.videoComplete === true && questionVideo(question)))
    && session.questions.every(question => !question.animation || (question.animationComplete === true && questionAnimation(question) && window.RousseauAnimation))
    && (!studentPage || session.kind === 'training-series' && session.questions.length === 40));
  const currentQuestion = () => active?.session.questions[active.index];

  async function accountRequest(options = {}) {
    if (!studentPage || !student || window.authSession.getCachedUser()?.id !== student.id) throw Error('SESSION_CHANGED');
    const token = window.authSession.getToken();
    if (!token) throw Error('AUTH_REQUIRED');
    const response = await fetch('/.netlify/functions/code-b-learning', {
      ...options, cache: 'no-store',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body.ok) throw Error(response.status === 401 ? 'AUTH_REQUIRED' : body.error || 'SAVE_FAILED');
    return body;
  }

  async function loadAccountRecords() {
    try {
      const result = await accountRequest();
      accountRecords = result.rousseauEnabled === true && Array.isArray(result.rousseauRecords) ? result.rousseauRecords : [];
      accountStatus = result.rousseauEnabled === true ? 'ready' : 'not-released';
    } catch {
      accountStatus = 'unavailable';
    }
    if (!location.hash || location.hash === '#') render();
  }

  function readPending() {
    if (!pendingKey) return [];
    try {
      const value = JSON.parse(localStorage.getItem(pendingKey) || '[]');
      return Array.isArray(value) ? value.filter(item => item && typeof item.id === 'string') : [];
    } catch { return []; }
  }

  function writePending(items) {
    try { localStorage.setItem(pendingKey, JSON.stringify(items.slice(-50))); return true; }
    catch { return false; }
  }

  function queuePending(attempt) {
    return writePending([...readPending().filter(item => item.id !== attempt.id), attempt]);
  }

  function removePending(id) {
    writePending(readPending().filter(item => item.id !== id));
  }

  async function syncPendingAttempts() {
    for (const attempt of readPending()) {
      try {
        const response = await accountRequest({ method: 'POST', body: JSON.stringify({ kind: 'rousseau_series', attempt }) });
        if (response.record?.id !== attempt.id) throw Error('INVALID_SERVER_RESULT');
        removePending(attempt.id);
        accountRecords = [response.record, ...accountRecords.filter(item => item.id !== attempt.id)];
        accountStatus = 'ready';
      } catch { break; }
    }
    if (!location.hash || location.hash === '#') render();
  }

  function stopTimer() {
    if (deadlineTimer !== null) clearTimeout(deadlineTimer);
    if (displayTimer !== null) clearInterval(displayTimer);
    deadlineTimer = null;
    displayTimer = null;
  }

  function stopNarration(preserveVideo = false) {
    for (const marker of main.querySelectorAll('[data-native-question-marker]')) marker.hidden = true;
    narrationGeneration += 1;
    correctionPresentationPlayback?.dispose();
    correctionPresentationPlayback = null;
    nativeCorrectionScenePlayback?.dispose();
    nativeCorrectionScenePlayback = null;
    nativeCorrectionOverlayPlayback?.dispose();
    nativeCorrectionOverlayPlayback = null;
    nativeCorrectionFramePlayback?.dispose();
    nativeCorrectionFramePlayback = null;
    animationPlayback?.dispose();
    animationPlayback = null;
    if (narrationWatchdog !== null) clearTimeout(narrationWatchdog);
    narrationWatchdog = null;
    nativeVideoPlayback?.dispose();
    nativeVideoPlayback = null;
    for (const media of main.querySelectorAll(preserveVideo ? 'audio' : 'audio, video')) {
      media.pause();
      try { media.currentTime = 0; } catch { /* Metadata may not be loaded yet. */ }
    }
    window.speechSynthesis?.cancel();
  }

  function stopPresentation() {
    stopTimer();
    window.RousseauSequence?.stop();
    stopNarration();
  }

  function questionVideo(question) {
    const video = question.video;
    // Native source clips are approved for local use only. A valid file may be
    // consulted before videoComplete is approved, but never enables practice.
    return localHost && video?.usage === 'local_only'
      && /^assets\/video\/code-b-rousseau-local\/[a-zA-Z0-9_-]+\.webm$/.test(video.file || '')
      && /^[a-f0-9]{64}$/i.test(video.sha256 || '') && video.mimeType === 'video/webm'
      && Number.isFinite(video.durationSeconds) && video.durationSeconds > 0
      && video.hasEmbeddedAudio === false
      && typeof video.sourceFile === 'string' && video.sourceFile.length > 0
      && typeof video.reviewReference === 'string' && video.reviewReference.length > 0
      && (!video.markersRequired || Array.isArray(video.markers) && video.markers.length===2
        && video.markers.map(m=>m.label).join(',')==='A,B'
        && video.markers.every(m=>Array.isArray(m.box)&&m.box.length===4&&m.box.every(Number.isFinite)
          &&m.box[0]>=0&&m.box[1]>=0&&m.box[2]>0&&m.box[3]>0&&m.box[0]+m.box[2]<=100&&m.box[1]+m.box[3]<=100))
      ? video : null;
  }

  function questionOnlyAnimation(question, value) {
    const source = question.sourceQuestion;
    const number = source?.number;
    if (question.sessionId !== 'series-18' || question.id !== 'series-18-q' + number
      || ![1, 7, 13, 25, 28, 30, 40].includes(number) || value.phaseScope !== 'question_only'
      || question.video || question.choiceAtlas) return false;
    const voice = value.narration?.Q;
    const local = source.localNarrationAssets?.Q;
    if (!voice || !local || Object.keys(value.narration).length !== 1
      || typeof voice.src !== 'string' || !LOCAL_NARRATION_PATH.test(voice.src)
      || !/^[a-f0-9]{64}$/.test(voice.sha256)
      || !Number.isFinite(voice.durationSeconds) || voice.durationSeconds <= 0
      || !voice.sourceUrl || voice.sourceUrl !== C.sourceNarrationUrl(source, 'Q')
      || ['src', 'sha256', 'sourceUrl', 'durationSeconds'].some(key => local[key] !== voice[key])) return false;

    const frames = value.frames;
    const stage = value.stages?.Q;
    if (!frames || typeof frames !== 'object' || Array.isArray(frames)
      || typeof value.fallbackFrameId !== 'string' || !Object.hasOwn(frames, value.fallbackFrameId)
      || !Object.values(frames).every(frame => typeof frame?.src === 'string'
        && (frame.alt === undefined || typeof frame.alt === 'string')
        && /^assets\/images\/code-b-rousseau-(?:local|prepared)\/[A-Za-z0-9][A-Za-z0-9_-]*\.png$/.test(frame.src)
        && /^[a-f0-9]{64}$/.test(frame.sha256)
        && Array.isArray(frame.allowedStages) && frame.allowedStages.length === 1 && frame.allowedStages[0] === 'Q')
      || !stage || Object.keys(value.stages).length !== 1 || stage.afterAudio !== 'freeze'
      || Object.hasOwn(stage, 'repeatTail') || !Array.isArray(stage.timeline) || stage.timeline[0]?.atSeconds !== 0
      || !stage.timeline.every((step, index) => step && typeof step.frameId === 'string' && Object.hasOwn(frames, step.frameId)
        && Number.isFinite(step.atSeconds) && step.atSeconds <= voice.durationSeconds
        && (index === 0 || step.atSeconds > stage.timeline[index - 1].atSeconds))) return false;

    if (value.fixedScene !== undefined) return false;
    return number !== 7 || (value.fallbackFrameId === 'off' && Object.keys(frames).length === 2
      && Object.hasOwn(frames, 'on') && frames.on.src !== frames.off.src && frames.on.sha256 !== frames.off.sha256);
  }

  function questionAnimation(question, stage = 'Q') {
    const value = question.animation;
    if (value?.schemaVersion === 2) {
      return localHost && value.usage === 'local_only' && stage === 'Q' && questionOnlyAnimation(question, value) ? value : null;
    }
    if (stage !== 'Q' && stage !== 'R') return null;
    const localFile = (src, extension) => typeof src === 'string' && !src.startsWith('//')
      && !/[\\:?#]/.test(src) && src.endsWith(extension) && src.trim() === src;
    return localHost && value?.usage === 'local_only' && value.schemaVersion === 1
      && value.frames && typeof value.frames === 'object' && !Array.isArray(value.frames)
      && Object.keys(value.frames).length > 0
      && Object.values(value.frames).every(frame => localFile(typeof frame === 'string' ? frame : frame?.src, '.png'))
      && Array.isArray(value.stages?.Q?.timeline) && Array.isArray(value.stages?.R?.timeline)
      && value.stages.Q.afterAudio === 'continue' && value.stages.R.afterAudio === 'freeze'
      && typeof value.narration?.Q?.src === 'string'
      && value.narration.Q.src.length > 0
      && value.narration.Q.src === (value.fixedScene ? recordedNarrationSource(question, 'Q') : C.sourceNarrationUrl(question.sourceQuestion, 'Q'))
      && (!value.fixedScene || value.narration.R?.src === recordedNarrationSource(question, 'R'))
      && localFile(value.narration?.R?.src, '.mp3') ? value : null;
  }

  function fixedAnimationFrame(article, descriptor) {
    const scene = article.querySelector('[data-fixed-animation-scene]');
    if (!scene) return null;
    const {width, height, background, layers, compositions, captions} = descriptor.fixedScene;
    const percentX = x => `${100 * x / width}%`;
    const percentY = y => `${100 * y / height}%`;
    const caption = scene.querySelector('[data-fixed-animation-caption]');
    const picture = (id, clipPath) => {
      const image = document.createElement('img');
      image.alt = '';
      image.src = descriptor.frames[id].src;
      if (clipPath) image.style.clipPath = clipPath;
      scene.insertBefore(image, caption);
      return image;
    };
    for (const image of scene.querySelectorAll('img')) image.remove();
    delete scene.dataset.frame;
    scene.hidden = true;
    scene.style.aspectRatio = `${width}/${height}`;
    const base = picture(background);
    const parts = layers.map(layer => {
      const clip = layer.shape === 'ellipse'
        ? `ellipse(${percentX(layer.radii[0])} ${percentY(layer.radii[1])} at ${percentX(layer.center[0])} ${percentY(layer.center[1])})`
        : `polygon(${layer.points.map(([x, y]) => `${percentX(x)} ${percentY(y)}`).join(', ')})`;
      const image = picture(layer.donor, clip);
      image.hidden = true;
      return {id: layer.id, image};
    });
    return {
      ready: Promise.all([base, ...parts.map(part => part.image)].map(image => image.decode())),
      paint(frameId, time, stage, ended) {
        if (scene.dataset.frame !== frameId) {
          const visible = new Set(compositions[frameId]);
          for (const part of parts) part.image.hidden = !visible.has(part.id);
          scene.dataset.frame = frameId;
          scene.hidden = false;
          scene.setAttribute('aria-label', {
            road_all_dark: 'Feu et répétiteur éteints.',
            road_lower_amber: 'Feu et répétiteur allumés en jaune dans la lentille du bas.',
            road_button_all_dark: 'Un piéton actionne le bouton. Les feux sont éteints.',
            road_button_middle_amber: 'Le piéton est près du bouton. Les lentilles du milieu s’allument en jaune.',
            road_crossing_upper_red: 'Le piéton traverse. Les lentilles du haut sont rouges.',
          }[frameId]);
        }
        const cue = stage === 'R' && !ended && captions.find(item => item.startSeconds <= time && time < item.endSeconds);
        caption.textContent = cue?.text || '';
      },
    };
  }

  function playAnimation(question, stage, { practice: inPractice = false, scope = main } = {}) {
    if (stage === 'R' && question.animation?.schemaVersion === 2) return;
    stopNarration();
    window.RousseauSequence?.stop();
    const generation = narrationGeneration;
    const descriptor = questionAnimation(question, stage);
    const article = scope.matches?.('article') ? scope : scope.querySelector('article');
    const image = article?.querySelector('[data-animation-image]');
    const fallback = article?.querySelector('[data-animation-fallback]');
    const fixedView = article?.querySelector('[data-fixed-animation-scene]');
    const status = article?.querySelector('[data-animation-status]');
    const retry = article?.querySelector('[data-action="retry-animation"]');
    const toggle = !inPractice && article?.querySelector('[data-action="toggle-animation"]');
    let audio = article?.querySelector(stage === 'Q' ? '[data-question-audio]' : '[data-correction-audio]');
    if (descriptor?.fixedScene && audio) {
      const freshAudio = audio.cloneNode();
      audio.replaceWith(freshAudio);
      audio = freshAudio;
    }
    const matches = () => generation === narrationGeneration && article?.isConnected
      && (!descriptor?.fixedScene || audio?.isConnected)
      && (inPractice ? currentQuestion()?.id === question.id && active?.phase === (stage === 'Q' ? 'answering' : 'feedback')
        && (stage !== 'R' || active.mode === 'pedagogique')
        : !studentPage && location.hash === `#consult:${question.sessionId}`);
    let disposed = false, failed = false, player = null, watchdog = null, narrationEnded = false, started = false;
    let fixedScene = null;
    const listeners = [], cancellations = [];
    const current = () => !disposed && !failed && matches();
    const message = text => { if (matches() && status) status.textContent = text; };
    const clearWatch = () => { if (watchdog !== null) clearTimeout(watchdog); watchdog = null; };
    const dispose = () => {
      if (disposed) return;
      disposed = true; clearWatch();
      for (const [target, type, handler] of listeners) target.removeEventListener(type, handler);
      for (const cancel of cancellations) cancel();
      player?.dispose();
      if (toggle) toggle.hidden = true;
    };
    const fail = text => {
      if (!current()) return;
      failed = true;
      if (inPractice && stage === 'Q') {
        if (active.deadline !== null) active.animationRemaining = Math.max(0, active.deadline - Date.now());
        active.deadline = null; stopTimer();
        const timer = main.querySelector('[data-timer]');
        if (timer) timer.textContent = 'Présentation interrompue. Relancez la lecture ou répondez.';
      }
      dispose(); audio?.pause();
      if (fallback) {
        fallback.hidden = false;
        if (image) image.hidden = true;
        if (fixedView) fixedView.hidden = true;
      }
      message(text + ' Relancez la présentation complète.');
      if (retry && matches()) { retry.hidden = false; retry.dataset.animationStage = stage; }
    };
    const wait = () => { if (!current() || narrationEnded) return; clearWatch(); watchdog = setTimeout(() => fail('Le chargement de la narration est interrompu.'), 30000); };
    const listen = (target, type, handler) => { const guarded = event => { if (current()) handler(event); }; listeners.push([target, type, guarded]); target.addEventListener(type, guarded); };
    animationPlayback = { dispose, toggle: () => {
      if (!current() || !player || !started) return;
      if (player.snapshot().status === 'paused') {
        Promise.resolve(player.play(stage, {audio})).then(() => {
          if (!current()) return;
          if (!narrationEnded) return audio.play();
          message('Question lue. La situation continue pendant votre réponse.');
        }).catch(() => fail('La reprise n’a pas démarré.'));
        toggle.textContent = 'Mettre en pause';
      } else {
        player.pause();
        audio.pause();
        toggle.textContent = 'Reprendre';
        message('Lecture en pause.');
      }
    } };
    if (image) image.hidden = true;
    if (fallback) {
      fallback.hidden = false;
      if (fixedView) fixedView.hidden = true;
    }
    if (retry) retry.hidden = true;
    if (!descriptor || !image || !audio || !window.RousseauAnimation || !['Q', 'R'].includes(stage)) { fail('Animation ou narration indisponible.'); return; }
    message('Chargement de toutes les illustrations et de la narration…');
    const timingTolerance = descriptor.schemaVersion === 2 ? 0.05 : 0.25;
    const declaredDuration = descriptor.narration[stage].durationSeconds;
    const durationMatches = () => Number.isFinite(audio.duration) && audio.duration > 0
      && (declaredDuration === undefined || Number.isFinite(declaredDuration) && declaredDuration > 0
        && Math.abs(audio.duration - declaredDuration) <= timingTolerance);
    // Load/reset media before attaching the state player: load() may queue emptied.
    const metadata = new Promise(resolve => {
      cancellations.push(() => resolve(false));
      const loaded = () => { if (!current()) return; if (!durationMatches()) { fail('La durée de narration ne correspond pas au média attendu.'); resolve(false); } else resolve(true); };
      listen(audio, 'loadedmetadata', loaded);
      listen(audio, 'error', () => { fail('La narration ne peut pas être chargée.'); resolve(false); });
      if (audio.readyState >= 1 && !audio.error) loaded();
      else { try { audio.preload = 'metadata'; audio.load(); wait(); } catch { fail('La narration ne peut pas être chargée.'); resolve(false); } }
    });
    if (!current()) return;
    try {
      if (descriptor.fixedScene) fixedScene = fixedAnimationFrame(article, descriptor);
      if (fixedScene) listen(audio, 'timeupdate', () => {
        const frameId = player?.snapshot().frameId;
        if (frameId) fixedScene.paint(frameId, audio.currentTime, stage, audio.ended);
      });
      player = window.RousseauAnimation.create({ imageElement: image, frames: descriptor.frames, stages: descriptor.stages,
        onState: state => {
          if (!current() || !state.frameId) return;
          if (fixedScene) fixedScene.paint(state.frameId, state.elapsedSeconds, stage, audio.ended);
          else image.hidden = false;
          if (fallback) fallback.hidden = true;
        },
        onError: () => fail('Une illustration ou la narration synchronisée est indisponible.') });
    } catch { fail('Le descriptif de l’animation est invalide.'); return; }
    void (async () => {
      try {
        const [, metadataReady] = await Promise.all([player.ready, metadata, fixedScene?.ready]);
        if (!current() || !metadataReady) return;
        clearWatch(); audio.currentTime = 0; audio.playbackRate = 1;
        listen(audio, 'playing', () => {
          started = true; clearWatch();
          if (toggle) { toggle.hidden = false; toggle.textContent = 'Mettre en pause'; }
          message(stage === 'Q' ? 'Lecture de la question et de la situation.' : 'Lecture de l’explication et de sa situation.');
        });
        listen(audio, 'waiting', wait); listen(audio, 'stalled', wait);
        listen(audio, 'pause', () => {
          if (inPractice && started && !narrationEnded && !audio.ended) fail('La narration a été interrompue.');
        });
        listen(audio, 'seeking', () => { if (!narrationEnded && audio.currentTime > 0.05) fail('La présentation doit être lue depuis le début.'); });
        listen(audio, 'ratechange', () => { if (audio.playbackRate !== 1) fail('La narration doit être lue à sa vitesse d’origine.'); });
        listen(audio, 'ended', () => {
          if (narrationEnded) return;
          if (!started || !audio.ended || !durationMatches() || audio.currentTime < audio.duration - timingTolerance) { fail('La narration doit être lue entièrement.'); return; }
          narrationEnded = true; clearWatch();
          if (fixedScene) fixedScene.paint(player.snapshot().frameId, audio.currentTime, stage, true);
          if (toggle && (stage === 'R' || descriptor.schemaVersion === 2)) toggle.hidden = true;
          message(stage === 'R' ? 'Explication terminée.'
            : descriptor.schemaVersion === 2 ? 'Lecture de la question terminée.'
              : 'Question lue. La situation continue pendant votre réponse.');
          if (inPractice && stage === 'Q') beginResponseTime(question.id);
        });
        await player.play(stage, { audio });
        if (!current()) return;
        wait();
        Promise.resolve(audio.play()).catch(() => fail('La lecture audio n’a pas démarré.'));
      } catch { fail('La présentation synchronisée ne peut pas être lue.'); }
    })();
  }

  function presentNativeVideo(metadata, current, onComplete, reload = false) {
    const video = main.querySelector('[data-question-video]');
    const status = main.querySelector('[data-video-status]');
    const retry = main.querySelector('[data-action="retry-presentation"]');
    let disposed = false, failed = false, finished = false, started = false, watchdog = null;
    const live = () => !disposed && current();
    const message = text => { if (live() && status?.isConnected) status.textContent = text; };
    const clearWatchdog = () => { if (watchdog !== null) clearTimeout(watchdog); watchdog = null; };
    const fail = text => {
      if (!live() || finished || failed) return;
      failed = true;
      clearWatchdog();
      video?.pause();
      message(text + ' Relancez la présentation, validez votre réponse ou passez la question.');
      if (retry) retry.hidden = false;
    };
    const wait = () => {
      if (!live() || finished || failed) return;
      clearWatchdog();
      watchdog = setTimeout(() => fail('La vidéo ne peut pas poursuivre sa lecture.'), 30000);
    };
    const durationMatches = () => Number.isFinite(video.duration)
      && Math.abs(video.duration - metadata.durationSeconds) <= 0.25;
    const handlers = {
      onloadedmetadata() {
        if (live() && !durationMatches()) fail('La durée de la vidéo ne correspond pas à la situation attendue.');
      },
      onplaying() {
        if (!live() || failed || finished) return;
        started = true;
        clearWatchdog();
        message('Lecture de la vidéo de la situation.');
      },
      onpause() {
        if (!live() || !started || failed || finished || video.ended) return;
        clearWatchdog();
        message('Vidéo en pause. Vous pouvez reprendre avec votre lecteur ou relancer la présentation.');
        if (retry) retry.hidden = false;
      },
      onended() {
        if (!live() || failed || finished) return;
        if (!started || !video.ended || !durationMatches()
          || video.currentTime < metadata.durationSeconds - 0.25) {
          fail('La vidéo n’a pas été lue entièrement.');
          return;
        }
        finished = true;
        clearWatchdog();
        message('Vidéo terminée.');
        onComplete();
      },
      onerror: () => fail('La vidéo est indisponible.'),
      onwaiting: wait,
      onstalled: wait,
      onseeking() {
        if (live() && !finished && video.currentTime > 0.05) fail('La présentation doit être lue depuis le début.');
      },
      onratechange() {
        if (live() && !finished && video.playbackRate !== 1) fail('La vidéo doit être lue à sa vitesse d’origine.');
      }
    };
    const controller = {
      dispose() {
        disposed = true;
        clearWatchdog();
        if (video) for (const [name, handler] of Object.entries(handlers)) {
          if (video[name] === handler) video[name] = null;
        }
      }
    };
    if (!video) {
      fail('La vidéo de la situation manque.');
      return controller;
    }
    if (retry) retry.hidden = true;
    message('Chargement de la vidéo de la situation…');
    try {
      if (reload) video.load();
      Object.assign(video, handlers);
      video.currentTime = 0;
      video.playbackRate = 1;
      video.muted = true;
      wait();
      Promise.resolve(video.play()).catch(() => fail('La lecture de la vidéo n’a pas démarré.'));
    } catch { fail('La vidéo est indisponible.'); }
    return controller;
  }

  function presentNativeCorrectionContext(question, current, onInvalidated) {
    const metadata = questionVideo(question);
    const context = metadata?.correctionContext;
    const video = main.querySelector('[data-question-video]');
    const status = main.querySelector('[data-native-correction-context-status]');
    let disposed = false, failed = false, seekRequested = false, seekFinished = false, revealed = false, watchdog = null;
    let frameCallback = null, presentedTime = null;
    const canObserveFrame = typeof video?.requestVideoFrameCallback === 'function';
    let settle;
    const ready = new Promise(resolve => { settle = resolve; });
    const listeners = [];
    const live = () => !disposed && !failed && current() && video?.isConnected
      && main.querySelector('[data-question-video]') === video
      && video.closest('article')?.dataset.questionId === question.id;
    const message = text => { if (current() && status?.isConnected) status.textContent = text; };
    const clearListeners = () => {
      if (watchdog !== null) clearTimeout(watchdog);
      watchdog = null;
      if (frameCallback !== null) video.cancelVideoFrameCallback?.(frameCallback);
      frameCallback = null;
      for (const [type, handler] of listeners) video.removeEventListener(type, handler);
      listeners.length = 0;
    };
    const hide = state => {
      if (!video) return;
      video.hidden = true;
      video.style.visibility = '';
      video.dataset.correctionContextState = state;
      delete video.dataset.correctionContextFrameIndex;
      delete video.dataset.correctionContextPresentedTime;
      delete video.dataset.correctionContextFrameVerified;
    };
    const fail = () => {
      if (disposed || failed || !current()) return;
      failed = true;
      clearListeners();
      hide('failed');
      video?.pause();
      message('L’image de l’explication est indisponible. Relancez l’explication.');
      settle(false);
      onInvalidated();
    };
    const controller = { ready, isAvailable: () => revealed && live(), dispose() {
      if (disposed) return;
      disposed = true;
      clearListeners();
      hide('disposed');
      settle(false);
    } };
    hide('loading');
    message('Chargement de la situation commentée…');
    const validHash = value => /^[a-f0-9]{64}$/.test(value || '');
    const validReference = ref => ref && typeof ref.path === 'string'
      && /^[A-Za-z0-9_/-]+\.(?:json|png)$/.test(ref.path)
      && !ref.path.startsWith('/') && !ref.path.includes('..') && validHash(ref.sha256);
    // This is an explicitly reviewed frame interval, never an automatic final-frame guess.
    // The build/QA fixture binds the referenced evidence to these exact source bytes.
    const valid = video && metadata && context?.kind === 'native_frame'
      && context.questionNumber === question.sourceQuestion.number
      && context.sourceFile === metadata.sourceFile
      && context.nativeSha256 === metadata.sha256 && validHash(context.nativeSha256)
      && Number.isInteger(context.frameIndexZeroBased) && context.frameIndexZeroBased >= 0
      && Number.isFinite(context.frameStartSeconds) && context.frameStartSeconds >= 0
      && Number.isFinite(context.frameEndSeconds) && context.frameEndSeconds > context.frameStartSeconds
      && context.frameEndSeconds <= metadata.durationSeconds
      && Number.isFinite(context.timeSeconds) && context.timeSeconds >= context.frameStartSeconds
      && context.timeSeconds < context.frameEndSeconds
      && validReference(context.sourceCorrectionCapture) && validReference(context.independentReview)
      && context.annotationsReproduced === false;
    if (!valid) { fail(); return controller; }
    const listen = (type, callback) => {
      const handler = () => { if (live()) callback(); };
      listeners.push([type, handler]);
      video.addEventListener(type, handler);
    };
    const durationMatches = () => Number.isFinite(video.duration)
      && Math.abs(video.duration - metadata.durationSeconds) <= 0.05;
    const inFrame = () => Number.isFinite(video.currentTime)
      && video.currentTime >= context.frameStartSeconds && video.currentTime < context.frameEndSeconds;
    const reveal = () => {
      if (!live() || revealed || !seekFinished || video.seeking || video.readyState < 2) return;
      if (!durationMatches() || !inFrame()) { fail(); return; }
      if (canObserveFrame && !(Number.isFinite(presentedTime)
          && presentedTime >= context.frameStartSeconds && presentedTime < context.frameEndSeconds)) return;
      revealed = true;
      if (watchdog !== null) clearTimeout(watchdog);
      watchdog = null;
      if (frameCallback !== null) video.cancelVideoFrameCallback?.(frameCallback);
      frameCallback = null;
      video.dataset.correctionContextState = canObserveFrame ? 'frame-presented' : 'positioned-unverified';
      video.dataset.correctionContextFrameIndex = String(context.frameIndexZeroBased);
      video.dataset.correctionContextFrameVerified = String(canObserveFrame);
      if (canObserveFrame) video.dataset.correctionContextPresentedTime = String(presentedTime);
      video.style.visibility = '';
      video.hidden = false;
      message('Situation commentée dans l’explication.');
      settle(true);
    };
    const observeFrame = () => {
      if (!live() || revealed || !canObserveFrame || frameCallback !== null) return;
      try {
        frameCallback = video.requestVideoFrameCallback((_now, frame) => {
          frameCallback = null;
          if (!live() || revealed) return;
          presentedTime = frame?.mediaTime;
          reveal();
          if (!revealed) observeFrame();
        });
      } catch { fail(); }
    };
    const seek = () => {
      if (!live() || video.readyState < 1) return;
      if (!durationMatches()) { fail(); return; }
      if (seekRequested) return;
      seekRequested = true;
      try {
        video.pause();
        // Keep layout/compositing available for a decoded-frame callback, without exposing frame0.
        video.style.visibility = 'hidden';
        video.hidden = false;
        observeFrame();
        video.currentTime = context.timeSeconds;
      }
      catch { fail(); }
    };
    listen('loadedmetadata', seek);
    listen('durationchange', () => { if (video.readyState >= 1 && !durationMatches()) fail(); });
    listen('seeked', () => { if (seekRequested) { seekFinished = true; reveal(); } });
    listen('loadeddata', () => { if (seekFinished) reveal(); });
    listen('seeking', () => { if (revealed) fail(); });
    listen('timeupdate', () => { if (revealed && !inFrame()) fail(); });
    listen('playing', fail);
    listen('error', fail);
    listen('emptied', fail);
    watchdog = setTimeout(fail, 30000);
    if (video.error) fail();
    else if (video.readyState >= 1) seek();
    // preload=metadata is already on this fresh feedback element. No play() is needed.
    return controller;
  }

  function recordedNarrationSource(question, phase) {
    const source = question.sourceQuestion;
    const recorded = C.sourceNarrationUrl(source, phase);
    const local = source.localNarrationAssets?.[phase];
    if (localHost && recorded && local?.sourceUrl === recorded
        && /^[a-f0-9]{64}$/.test(String(local.sha256 || ''))
        && LOCAL_NARRATION_PATH.test(String(local.src || '')))
      return local.src;
    return recorded;
  }

  function questionAudioTracks(question) {
    if (question.animation) {
      const animation = questionAnimation(question);
      return { voice: animation ? (animation.schemaVersion === 2 ? animation.narration.Q.src : recordedNarrationSource(question, 'Q')) : '', context: '' };
    }
    const source = question.sourceQuestion;
    const id = String(source.sourceMediaId || '');
    const sourceVoice = recordedNarrationSource(question, 'Q');
    const localAudio = String(question.audio || '').trim();
    // The bundled S13 Q16 recording was verified bit-for-bit against _BT_Q.
    // Other local clips include sounds needed to understand the situation.
    const bundledVoice = id === '003013' && /source-captures-series13-q16-question-source-audio\.mp3$/i.test(localAudio);
    return {
      voice: bundledVoice ? localAudio : sourceVoice,
      context: localAudio && !bundledVoice ? localAudio : ''
    };
  }

  function audioMarkup(question) {
    const tracks = questionAudioTracks(question);
    if (question.animation) return tracks.voice ? `<audio hidden preload="none" data-question-audio src="${esc(tracks.voice)}"></audio>` : '';
    return (tracks.voice
      ? `<p><audio controls preload="metadata" data-question-audio src="${esc(tracks.voice)}" aria-label="Lecture de la question ${question.sourceQuestion.number} et de ses propositions" style="max-width:100%">Votre navigateur ne peut pas lire cette question.</audio></p>`
      : '')
      + (tracks.context
        ? `<p><audio controls preload="metadata" data-context-audio src="${esc(tracks.context)}" aria-label="Son de la situation de la question ${question.sourceQuestion.number}" style="max-width:100%">Votre navigateur ne peut pas lire ce son de situation.</audio></p>`
        : '')
      + (question.sourceQuestion.requiresAudio && !tracks.context && !tracks.voice
        ? '<p class="notice">Le son nécessaire pour répondre à cette question reste à intégrer.</p>' : '');
  }

  function correctionMaterial(question) {
    const source = question.sourceQuestion;
    const courseCorrection = find(question.sessionId)?.kind === 'course-quiz'
      ? String(source.correction || '').replace(/^\s*Réponse\s*:?\s*/i, '').trim()
      : '';
    const fullText = String(source.fullAudioCorrection || source.correctionExplanation || courseCorrection).trim();
    const excerpt = String(source.visibleCorrectionText || source.visibleCorrectionExcerpt || '').trim();
    const hasAnimatedCorrection = Boolean(question.animation && question.animation.schemaVersion !== 2);
    let sourceAudio = recordedNarrationSource(question, 'R');
    if (hasAnimatedCorrection) sourceAudio = questionAnimation(question, 'R')?.narration.R.src || '';
    else if (question.animation?.schemaVersion === 2 && !LOCAL_NARRATION_PATH.test(sourceAudio || '')) sourceAudio = '';
    return { fullText, excerpt, sourceAudio, hasAnimatedCorrection };
  }

  function correction(question, practice = false) {
    const source = question.sourceQuestion;
    if (hasCorrectionPresentation(question)) return '<h3>Explication de la réponse</h3><p><strong>Réponses source : '
      + source.correct.map(index => String.fromCharCode(65 + index)).join(', ') + '</strong></p>'
      + (practice ? '' : '<button type="button" data-action="consult-correction">Lire l’explication</button>')
      + '<div data-correction-presentation></div>';
    const material = correctionMaterial(question);
    const visualFields = ['visibleCorrectionDescription', 'visibleCorrectionDiagramDescription', 'visibleCorrectionDiagramLabel'];
    const explanation = material.fullText
      ? `<p class="source-text">${esc(material.fullText)}</p>`
      : material.excerpt ? `<p class="source-text"><strong>Extrait de la correction relevée :</strong> ${esc(material.excerpt)}</p>` : '';
    const audio = material.hasAnimatedCorrection ? material.sourceAudio
      ? `<audio hidden preload="none" data-correction-audio src="${esc(material.sourceAudio)}"></audio>`
        + (!practice ? `<button type="button" data-action="animation-R">Lire l’explication animée</button>` : '') : ''
      : material.sourceAudio
      ? `<p><audio controls preload="metadata" data-correction-audio src="${esc(material.sourceAudio)}" aria-label="Explication audio source de la question ${source.number}" style="max-width:100%">Votre navigateur ne peut pas lire cette explication audio.</audio></p>` : '';
    const sourceStatus = material.sourceAudio || material.fullText ? ''
      : `<p class="notice">${material.excerpt ? 'Cet extrait ne couvre pas toute l’explication. Le commentaire pédagogique complet reste à intégrer.' : 'L’explication de cette réponse reste à intégrer depuis la source.'}</p>`;
    return `<h3>Explication de la réponse</h3><p><strong>Réponses source : ${source.correct.map(index => String.fromCharCode(65 + index)).join(', ')}</strong></p>`
      + audio + explanation
      + (visualFields.filter(field => source[field]).length || source.visibleCorrectionLabels?.length
        ? `<details><summary>Éléments visuels relevés dans la correction</summary>${visualFields.filter(field => source[field]).map(field => `<p class="source-text">${esc(source[field])}</p>`).join('')}${source.visibleCorrectionLabels ? `<p>${source.visibleCorrectionLabels.map(esc).join(' · ')}</p>` : ''}</details>` : '')
      + sourceStatus
      + (practice ? '<p class="muted" data-correction-status role="status" aria-live="polite"></p>' : '');
  }


  function choiceAtlasMarkup(question, reveal) {
    const atlas = question.choiceAtlas;
    const allowedAtlasPaths = [
      'assets/images/code-b-rousseau-prepared/s17-q10-399aa7885f846ad8.png',
      'assets/images/code-b-rousseau-local/images-series17-s17-q10-priorite-sens-inverse-v2.png'
    ];
    if (!localHost || !atlas || question.image !== atlas.src || !allowedAtlasPaths.includes(atlas.src)
      || !Number.isFinite(atlas.width) || atlas.width <= 0 || !Number.isFinite(atlas.height) || atlas.height <= 0
      || !Number.isFinite(atlas.revealSeconds) || atlas.revealSeconds <= 0) return '';
    const cards = ['road', 'A', 'B', 'C', 'D'].map(label => {
      const region = atlas.regions?.[label];
      if (!region || ![region.x, region.y, region.width, region.height].every(Number.isInteger)
        || region.x < 0 || region.y < 0 || region.width <= 0 || region.height <= 0
        || region.x + region.width > atlas.width || region.y + region.height > atlas.height) return null;
      const pct = value => (100 * value / region.width).toFixed(8) + '%';
      return '<div data-choice-atlas-card="' + label + '" style="position:relative;overflow:hidden;border-radius:.45rem;aspect-ratio:'
        + region.width + '/' + region.height + '"><img src="' + esc(atlas.src) + '" alt="' + esc(region.alt || label)
        + '" style="position:absolute;display:block;max-width:none;height:auto;width:' + pct(atlas.width)
        + ';left:' + pct(-region.x) + ';top:' + (100 * -region.y / region.height).toFixed(8) + '%"></div>';
    });
    if (cards.some(card => card === null)) return '';
    return '<div data-choice-atlas>' + cards[0] + '<section aria-label="Panneaux A à D" data-choice-atlas-grid'
      + (reveal ? '' : ' hidden') + '><div style="display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:.5rem;margin-top:.65rem">'
      + cards.slice(1).join('') + '</div></section></div>';
  }
  function card(question, practice = false, reveal = false) {
    const source = question.sourceQuestion;
    const selected = active?.answers[question.id] || [];
    const groups = C.groups(source);
    const heading = C.heading(source);
    const choices = groups.map((group, groupIndex) => {
      const headingIsGroup = groupIndex === 0 && heading && group.label === heading;
      const choiceMarkup = group.indexes.map(index => {
        const choice = source.choices[index];
        const label = typeof choice === 'string' ? choice : choice.text;
        const image = question.choiceImages?.[index];
        const answerClass = reveal && source.correct.includes(index) ? 'correct' : reveal && selected.includes(index) ? 'wrong' : '';
        return `<label class="choice ${answerClass}">`
          + (practice ? `<input type="${group.type}" name="${esc(question.id + '-' + group.id)}" data-choice="${index}" ${selected.includes(index) ? 'checked' : ''} ${reveal ? 'disabled' : ''}>` : '')
          + `<b>${String.fromCharCode(65 + index)}</b>`
          + (image ? `<img class="choice-image" src="${esc(image)}" alt="Choix ${String.fromCharCode(65 + index)}">` : '')
          + `<span>${esc(label)}</span></label>`;
      }).join(group.sourceChoiceConnector || C.connector(source)
        ? `<p class="source-choice-connector">${esc(group.sourceChoiceConnector || C.connector(source))}</p>`
        : '');
      return `<fieldset class="choices"${headingIsGroup ? ` aria-label="${esc(group.label)}"` : ''}>`
        + (headingIsGroup ? '' : `<legend>${esc(group.label)}</legend>`)
        + choiceMarkup + '</fieldset>';
    }).join('');
    // S6 Q21 was checked against the full WAV extracted from its source video.
    // A question narration track has a different clock, even in the same article.
    const contextAligned = question.id === 'series-6-q21'
      && source.requiresAudioVisualSync === true && source.audioVisualPlaybackVerified === true
      && /audio-reference-series6-q21-source-audio\.wav$/.test(questionAudioTracks(question).context);
    const sequenceClock = contextAligned ? ' data-sequence-clock="context-audio" data-audio-offset="0"' : '';
    const sequenceDuration = Number.isFinite(source.sourceVideoDurationSeconds)
      ? ` data-source-duration="${source.sourceVideoDurationSeconds}"` : '';
    const nativeVideo = questionVideo(question);
    const nativeMarkers = !reveal && nativeVideo?.markersRequired ? nativeVideo.markers : [];
    const deferQuestion = practice && !reveal && nativeVideo?.questionReveal === 'after_native_end';
    const correctionScenes = practice && reveal && nativeVideo
      && Object.prototype.hasOwnProperty.call(nativeVideo, 'correctionSceneTimeline');
    const correctionContext = practice && reveal && nativeVideo
      && (correctionScenes || Object.prototype.hasOwnProperty.call(nativeVideo, 'correctionContext'));
    const correctionOverlays = practice && reveal && nativeVideo
      && Object.prototype.hasOwnProperty.call(nativeVideo, 'correctionOverlayTimeline');
    const correctionVisuals = correctionOverlays || correctionScenes;
    const originalFigures = question.sequenceImages?.length
      ? question.sequenceImages.map(frame => `<figure><img class="scene" src="${esc(frame.file)}" alt="${esc(frame.caption)}"><figcaption>${esc(frame.caption)}</figcaption></figure>`).join('')
      : question.image ? contextImageMarkup(question, `Illustration de la question ${source.number}`) : '';
    const animation = questionAnimation(question);
    const questionOnlyFeedback = practice && reveal && question.animation?.schemaVersion === 2;
    const illustration = questionOnlyFeedback ? '' : choiceAtlasMarkup(question, !practice || reveal) || (question.animation
      ? animation ? '<section data-animation-presentation>'
        + (animation.schemaVersion === 2 ? `<div data-animation-fallback><img class="scene" src="${esc(animation.frames[animation.fallbackFrameId].src)}" alt="Situation de la question ${source.number}"></div>` : '')
        + `<img${animation.fixedScene ? '' : ' class="scene"'} hidden data-animation-image alt="Situation de la question ${source.number}">`
        + (animation.fixedScene ? '<div class="fixed-animation-scene" data-fixed-animation-scene role="img" hidden><p data-fixed-animation-caption></p></div>' : '')
        + `<p class="muted" data-animation-status role="status">${practice ? 'Préparation de la présentation…' : 'Lecture uniquement sur demande.'}</p>`
        + (!practice ? '<button type="button" data-action="animation-Q">Lire la question animée</button>' : '')
        + (!practice && animation.fixedScene ? '<button type="button" data-action="toggle-animation" hidden>Mettre en pause</button>' : '')
        + '<button type="button" data-action="retry-animation" hidden>Relancer la présentation depuis le début</button></section>'
        + (!practice && question.animationComplete !== true ? '<p class="muted">Animation en contrôle local. Entraînement non validé.</p>' : '')
        + (!practice && originalFigures ? `<details><summary>Consulter les illustrations préparées</summary>${originalFigures}</details>` : '')
      : '<p class="notice">Cette animation n’est pas disponible dans cet environnement.</p>'
      : nativeVideo
      ? `<section class="native-situation">${nativeMarkers.length ? '<div class="native-question-video-frame">' : ''}${correctionVisuals ? '<div data-native-correction-scene style="position:relative">' : ''}<video class="scene source-video" data-question-video ${correctionContext || correctionOverlays ? 'hidden' : ''} ${correctionVisuals ? 'style="margin:0"' : ''} ${!practice ? 'controls' : ''} preload="metadata" playsinline src="${esc(nativeVideo.file)}" aria-label="${correctionContext ? 'Situation commentée dans l’explication' : 'Vidéo de la situation'} de la question ${source.number}">Votre navigateur ne peut pas lire cette vidéo.</video>${correctionVisuals ? '</div>' : ''}`
        + (nativeMarkers.length ? `${nativeMarkers.map(({label, box:[x,y,w,h]})=>`<span class="native-question-marker" data-native-question-marker hidden style="left:${x}%;top:${y}%;width:${w}%;height:${h}%"><b>${esc(label)}</b></span>`).join('')}</div>` : '')
        + (correctionContext ? '<p class="muted" data-native-correction-context-status role="status" aria-live="polite">Chargement de la situation commentée…</p>' : '')
        + (practice && !reveal ? '<p class="muted" data-video-status role="status" aria-live="polite"></p><button type="button" data-action="retry-presentation" hidden>Relancer la vidéo et la question depuis le début</button>' : '')
        + (!practice && question.videoComplete !== true ? '<p class="muted">Vidéo disponible en consultation. Sa validation pour l’entraînement reste à terminer.</p>' : '')
        + '</section>'
        + (!practice && originalFigures ? `<details class="original-illustrations"><summary>Consulter les illustrations préparées</summary>${originalFigures}</details>` : '')
      : question.sequenceImages?.length
      ? `<section class="source-sequence"${sequenceClock}${sequenceDuration} aria-label="Vues successives de la situation">${question.sequenceImages.map(frame => `<figure${Number.isFinite(frame.sourceTimeSeconds) ? ` data-source-time="${frame.sourceTimeSeconds}"` : ''}><img class="scene" src="${esc(frame.file)}" alt="${esc(frame.caption)}"><figcaption>${esc(frame.caption)}</figcaption></figure>`).join('')}</section>`
      : question.image
        ? contextImageMarkup(question, `${isPrepared(find(question.sessionId)) ? 'Illustration de contexte' : 'Situation'} de la question ${source.number}`, {lazy:isPrepared(find(question.sessionId)), questionPhase:!reveal})
        : question.visualComplete ? '' : '<p class="notice">Illustration en attente. Cette séance est consultable ; son entraînement est désactivé.</p>');
    return `<article id="q${source.number}" data-question-id="${esc(question.id)}"><p class="number">Question ${source.number} / ${find(question.sessionId).questions.length}</p>`
      + (!deferQuestion && heading ? `<h3>${esc(heading)}</h3>` : '')
      + (isPrepared(find(question.sessionId)) ? preparedQuestionNotice(question)
        : source.temporalReconstructionComplete === false && question.videoComplete !== true && question.animationComplete !== true ? '<p class="notice">Illustration en cours de validation : la distance et la durée nécessaires à cette question ne sont pas encore garanties. L’entraînement de cette série est désactivé.</p>' : '')
      + (question.reviewNote ? `<p class="notice">Relecture enseignante : ${esc(question.reviewNote)}</p>` : '')
      + illustration + (practice && reveal ? '' : audioMarkup(question))
      + (deferQuestion ? `<section data-native-question-copy hidden>${heading ? `<h3>${esc(heading)}</h3>` : ''}${choices}</section>` : choices)
      + (practice
        ? reveal ? `<section class="correction">${correction(question, true)}</section>` : ''
        : `<details><summary>Réponses et éléments de correction relevés</summary>${correction(question)}</details>`)
      + '</article>';
  }

  function preparedQuestionNotice(question) {
    const source = question.sourceQuestion;
    const strings = value => typeof value === 'string' ? [value] : Array.isArray(value)
      ? value.flatMap(strings) : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : [];
    const notes = [...new Set([...question.contextReservations,
      ...Object.entries(source).filter(([key]) => /reservation|limitation|note|scope/i.test(key)).flatMap(([, value]) => strings(value))])];
    const sequenceRequired = Object.prototype.hasOwnProperty.call(source, 'requiresVisualSequence')
      ? source.requiresVisualSequence : source.requiresSequence;
    const temporal = sequenceRequired === true
      ? 'La séquence nécessaire reste à compléter ; cette image fixe ne démontre pas son déroulement.'
      : sequenceRequired === false
        ? 'Les médias et la validation pédagogique de cette question restent à compléter.'
        : 'La nature temporelle du média source reste à confirmer. Une image fixe ne certifie ni mouvement ni durée.';
    return `<section class="notice" data-prepared-context><p><strong>Illustration de contexte uniquement.</strong> ${temporal}</p>`
      + (notes.length ? `<details><summary>Réserves et observations conservées (${notes.length})</summary><ul>${notes.map(note => `<li>${esc(note)}</li>`).join('')}</ul></details>` : '')
      + '</section>';
  }

  function speechText(question) {
    const source = question.sourceQuestion;
    const heading = C.heading(source);
    const parts = [heading || `Question ${source.number}.`];
    for (const group of C.groups(source)) {
      if (group.label && group.label !== heading) parts.push(group.label);
      for (const [position, index] of group.indexes.entries()) {
        const choice = source.choices[index];
        const label = typeof choice === 'string' ? choice : choice.text;
        // An audited description can be added to an image-only choice without
        // guessing what the image depicts from its filename or answer key.
        const spokenDescription = typeof choice === 'object' ? String(choice.spokenDescription || '').trim() : '';
        const spokenChoice = spokenDescription || label?.trim() || 'Réponse illustrée, description orale à compléter';
        parts.push(`${String.fromCharCode(65 + index)}. ${spokenChoice}${/[.!?…]$/.test(spokenChoice) ? '' : '.'}`);
        if (position < group.indexes.length - 1 && (group.sourceChoiceConnector || C.connector(source))) {
          parts.push(group.sourceChoiceConnector || C.connector(source));
        }
      }
    }
    return parts.join(' ');
  }

  function configureSyntheticVoice(utterance) {
    if (chosenSyntheticVoice === undefined) {
      const voices = window.speechSynthesis?.getVoices?.() || [];
      const french = [...voices].filter(voice => /^fr(?:-|$)/i.test(String(voice.lang || '')));
      const key = voice => `${String(voice.lang).toLowerCase() === 'fr-fr' ? '0' : '1'}|${String(voice.lang).toLowerCase()}|${String(voice.name || '').toLowerCase()}|${String(voice.voiceURI || '')}`;
      french.sort((left, right) => key(left) < key(right) ? -1 : key(left) > key(right) ? 1 : 0);
      chosenSyntheticVoice = french[0] || null;
    }
    if (chosenSyntheticVoice) utterance.voice = chosenSyntheticVoice;
    utterance.lang = chosenSyntheticVoice?.lang || 'fr-FR';
    utterance.rate = 0.95;
  }

  function narrate(question, replayVoiceOnly = false, reloadVideo = false) {
    if (question.animation) { playAnimation(question, 'Q', { practice: true }); return; }
    const status = main.querySelector('[data-voice-status]');
    const audio = main.querySelector('[data-question-audio]');
    const contextAudio = main.querySelector('[data-context-audio]');
    const questionId = question.id;
    const nativeVideo = questionVideo(question);
    stopNarration(Boolean(nativeVideo && replayVoiceOnly));
    const generation = narrationGeneration;
    const current = () => generation === narrationGeneration && active?.phase === 'answering' && currentQuestion()?.id === questionId;
    const setStatus = message => {
      if (current() && status.isConnected) status.textContent = message;
    };
    const removeManualTimer = () => main.querySelector('[data-action="begin-time"]')?.remove();
    const offerManualTimer = message => {
      if (!current() || active?.phase !== 'answering' || active.deadline !== null) return;
      setStatus(message);
      if (question.sourceQuestion.requiresAudio) {
        removeManualTimer();
        setStatus(message + ' Le son fait partie de cette question : relancez la lecture, validez votre réponse ou passez la question.');
        return;
      }
      if (nativeVideo) {
        removeManualTimer();
        setStatus(message + ' Relancez la vidéo et la question, validez votre réponse ou passez la question.');
        const retry = main.querySelector('[data-action="retry-presentation"]');
        if (retry) retry.hidden = false;
        return;
      }
      const actions = main.querySelector('[data-session-actions]');
      if (!actions || actions.querySelector('[data-action="begin-time"]')) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.action = 'begin-time';
      button.textContent = 'Commencer les 20 s sans lecture audio';
      actions.append(button);
    };
    const clearWatchdog = () => {
      if (narrationWatchdog !== null) clearTimeout(narrationWatchdog);
      narrationWatchdog = null;
    };
    let completed = false;
    let voiceFinished = false;
    let sequenceFinished = true;
    let videoFinished = !nativeVideo || replayVoiceOnly;
    let soundFinished = false;
    const done = () => {
      soundFinished = true;
      if (completed || !current()) return;
      if (!videoFinished) {
        setStatus('Lecture terminée. Les 20 secondes commenceront après la fin de la vidéo.');
        return;
      }
      if (!sequenceFinished) {
        setStatus('Présentation de la situation en cours. Les 20 secondes commenceront après les vues.');
        return;
      }
      completed = true;
      clearWatchdog();
      beginResponseTime(questionId);
    };
    const playContext = () => {
      if (nativeVideo && contextAudio) contextAudio.hidden = false;
      // The sequence player never uses the narration as its clock. Sound-linked
      // sequences are driven by contextAudio below; the others run independently.
      const sequence = nativeVideo ? null : window.RousseauSequence?.present?.(main);
      if (sequence) {
        sequenceFinished = false;
        sequence.then(() => {
          if (!current()) return;
          sequenceFinished = true;
          if (soundFinished) done();
        });
      }
      if (!contextAudio) {
        done();
        return;
      }
      let contextFailed = false;
      const unavailable = () => {
        if (contextFailed || completed || !current()) return;
        contextFailed = true;
        clearWatchdog();
        offerManualTimer('Le son de la situation est indisponible. Réessayez avec son lecteur ou passez cette question.');
      };
      const waitForContext = () => {
        if (!current() || completed || contextFailed) return;
        clearWatchdog();
        narrationWatchdog = setTimeout(unavailable, 30000);
      };
      contextAudio.onended = () => {
        if (!current() || completed || contextFailed) return;
        setStatus('Son de la situation terminé.');
        done();
      };
      contextAudio.onerror = unavailable;
      contextAudio.onplaying = () => {
        if (!current() || completed) return;
        contextFailed = false;
        clearWatchdog();
        removeManualTimer();
      };
      contextAudio.onwaiting = waitForContext;
      contextAudio.onstalled = waitForContext;
      setStatus('Lecture du son de la situation après la question.');
      try {
        waitForContext();
        Promise.resolve(contextAudio.play()).catch(error => {
          if (!current() || completed) return;
          if (error?.name === 'NotAllowedError') {
            clearWatchdog();
            offerManualTimer('Lancez le son de la situation avec son lecteur. Les 20 secondes commenceront après sa fin.');
          } else unavailable();
        });
      } catch { unavailable(); }
    };
    const afterVoice = () => {
      if (voiceFinished || completed || !current()) return;
      voiceFinished = true;
      clearWatchdog();
      playContext();
    };
    const speakFallback = sourceFailed => {
      if (completed || !current()) return;
      clearWatchdog();
      if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
        offerManualTimer(sourceFailed
          ? 'Son source indisponible et lecture vocale impossible : lisez la question affichée.'
          : 'Lecture vocale indisponible sur ce navigateur.');
        return;
      }
      const utterance = new SpeechSynthesisUtterance(speechText(question));
      configureSyntheticVoice(utterance);
      const voiceLabel = sourceFailed
        ? 'Son source indisponible : lecture de la question par voix de synthèse.'
        : find(question.sessionId)?.kind === 'course-quiz'
          ? 'Lecture de la question et des réponses par voix française de synthèse.'
          : studentPage ? 'Lecture par voix de synthèse.' : 'Lecture par voix de synthèse de l’aperçu local.';
      utterance.onstart = () => {
        if (!current() || completed || voiceFinished) return;
        clearWatchdog();
        removeManualTimer();
        setStatus(voiceLabel);
      };
      utterance.onend = () => {
        setStatus('Lecture terminée. Vous pouvez réécouter la question.');
        afterVoice();
      };
      utterance.onerror = () => {
        if (!current() || completed || voiceFinished) return;
        clearWatchdog();
        offerManualTimer('Lecture vocale indisponible : lisez la question affichée.');
      };
      try {
        narrationWatchdog = setTimeout(() => {
          if (!current() || completed || voiceFinished) return;
          window.speechSynthesis.cancel();
          offerManualTimer('La lecture vocale n’a pas démarré : lisez la question affichée.');
        }, 30000);
        window.speechSynthesis.speak(utterance);
        setStatus(voiceLabel);
      } catch {
        clearWatchdog();
        offerManualTimer('Lecture vocale indisponible : lisez la question affichée.');
      }
    };
    let narrationStarted = false;
    const startNarration = () => {
      if (narrationStarted || !current()) return;
      narrationStarted = true;
      if (audio) audio.hidden = false;
      const signOptions = main.querySelector('[data-choice-atlas-grid]');
      if (audio && signOptions) {
        const followNarration = () => {
          if (current() && signOptions.isConnected) signOptions.hidden = audio.currentTime < question.choiceAtlas.revealSeconds;
        };
        audio.ontimeupdate = followNarration;
        audio.onseeked = followNarration;
        followNarration();
      }
      const copy = main.querySelector('[data-native-question-copy]');
      if (copy) copy.hidden = false;
      for (const marker of main.querySelectorAll('[data-native-question-marker]')) marker.hidden = false;
      if (!audio) {
        speakFallback(false);
        return;
      }
      let mediaFailed = false;
      const fallbackFromAudio = () => {
        if (mediaFailed || voiceFinished || completed || !current()) return;
        mediaFailed = true;
        audio.pause();
        speakFallback(true);
      };
      const waitForMedia = () => {
        if (!current() || completed || mediaFailed || voiceFinished) return;
        clearWatchdog();
        narrationWatchdog = setTimeout(fallbackFromAudio, 30000);
      };
      audio.onended = () => {
        if (mediaFailed) return;
        setStatus('Lecture de la question terminée. Vous pouvez la réécouter.');
        afterVoice();
      };
      audio.onerror = fallbackFromAudio;
      audio.onplaying = () => {
        if (!current() || completed || mediaFailed || voiceFinished) return;
        clearWatchdog();
        removeManualTimer();
      };
      audio.onwaiting = waitForMedia;
      audio.onstalled = waitForMedia;
      setStatus('Lecture de la question et des propositions par la voix source.');
      try {
        waitForMedia();
        Promise.resolve(audio.play()).catch(error => {
          if (!current() || completed) return;
          if (error?.name === 'NotAllowedError') {
            clearWatchdog();
            offerManualTimer('Lecture automatique bloquée : lancez le lecteur audio, puis les 20 secondes commenceront à la fin.');
          } else fallbackFromAudio();
        });
      } catch { fallbackFromAudio(); }
    };
    if (nativeVideo && !replayVoiceOnly) {
      // Observed source order: the complete silent clip, then Q/choices, then any context sound.
      // Answering remains available throughout; stale video callbacks cannot launch a later voice.
      if (audio) audio.hidden = true;
      if (contextAudio) contextAudio.hidden = true;
      const copy = main.querySelector('[data-native-question-copy]');
      if (copy) copy.hidden = true;
      for (const marker of main.querySelectorAll('[data-native-question-marker]')) marker.hidden = true;
      setStatus('Observez la vidéo. La question et les réponses seront lues ensuite.');
      nativeVideoPlayback = presentNativeVideo(nativeVideo, current, () => {
        videoFinished = true;
        startNarration();
      }, reloadVideo);
    } else startNarration();

  }

  function narrateCorrection(question) {
    if (hasCorrectionPresentation(question)) {
      stopNarration();
      const generation = narrationGeneration;
      const current = () => generation === narrationGeneration && active?.mode === 'pedagogique'
        && active.phase === 'feedback' && currentQuestion()?.id === question.id;
      for (const visual of main.querySelectorAll('article > .scene, article > .native-situation, article > .source-sequence, article > [data-animation-presentation]')) visual.hidden = true;
      mountCorrectionPresentation(question, main.querySelector('[data-correction-presentation]'), current);
      return;
    }
    const material = correctionMaterial(question);
    if (material.hasAnimatedCorrection) { playAnimation(question, 'R', { practice: true }); return; }
    const status = main.querySelector('[data-correction-status]');
    const audio = main.querySelector('[data-correction-audio]');
    const questionId = question.id;
    const needsScenes = Object.prototype.hasOwnProperty.call(question.video || {}, 'correctionSceneTimeline');
    const needsOverlays = Object.prototype.hasOwnProperty.call(question.video || {}, 'correctionOverlayTimeline');
    const needsCorrectionContext = needsScenes || needsOverlays || Object.prototype.hasOwnProperty.call(question.video || {}, 'correctionContext');
    let correctionContextValid = !needsCorrectionContext;
    stopNarration();
    const generation = narrationGeneration;
    const current = () => generation === narrationGeneration && active?.phase === 'feedback'
      && active.mode === 'pedagogique' && currentQuestion()?.id === questionId;
    const setSceneStatus = message => {
      if (!needsScenes || !current()) return;
      const visualStatus = main.querySelector('[data-native-correction-context-status]');
      if (visualStatus?.isConnected) { visualStatus.textContent = message; visualStatus.hidden = !message; }
    };
    const setStatus = message => {
      if (current() && status?.isConnected) status.textContent = message;
    };
    const invalidated = () => {
      if (!current()) return;
      correctionContextValid = false;
      nativeCorrectionScenePlayback?.dispose();
      nativeCorrectionScenePlayback = null;
      nativeCorrectionOverlayPlayback?.dispose();
      nativeCorrectionOverlayPlayback = null;
      if (audio) { audio.pause(); audio.hidden = true; }
      if (needsOverlays || needsScenes) {
        const video = main.querySelector('[data-question-video]');
        if (video) video.hidden = true;
      }
      window.speechSynthesis?.cancel();
      setSceneStatus('La situation commentée ne peut pas être affichée. Relancez l’explication.');
      setStatus('La situation commentée ne peut pas être affichée. Relancez l’explication.');
    };
    const startCorrection = () => {
    if (!current() || !correctionContextValid) return;
    setSceneStatus('');
    const setStatus = message => {
      if (current() && correctionContextValid && status?.isConnected) status.textContent = message;
    };
    if (audio) audio.hidden = false;
    const speakText = () => {
      const explanation = material.fullText || material.excerpt;
      if (!explanation) {
        setStatus('L’explication audio de cette question reste à intégrer.');
        return;
      }
      if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) {
        setStatus('Lecture vocale indisponible. Le texte relevé est affiché ci-dessus.');
        return;
      }
      const isExcerpt = !material.fullText;
      const utterance = new SpeechSynthesisUtterance((isExcerpt ? 'Extrait de la correction : ' : 'Explication de la réponse : ') + explanation);
      configureSyntheticVoice(utterance);
      utterance.onstart = () => setStatus(isExcerpt ? 'Lecture de l’extrait relevé par voix de synthèse.' : 'Lecture de l’explication par voix de synthèse.');
      utterance.onend = () => setStatus(isExcerpt ? 'Extrait terminé. L’explication complète reste à intégrer.' : 'Explication terminée. Vous pouvez la réécouter.');
      utterance.onerror = () => setStatus('Lecture vocale indisponible. Le texte relevé est affiché ci-dessus.');
      try {
        window.speechSynthesis.speak(utterance);
        setStatus(isExcerpt ? 'Lecture de l’extrait relevé par voix de synthèse.' : 'Lecture de l’explication par voix de synthèse.');
      } catch {
        setStatus('Lecture vocale indisponible. Le texte relevé est affiché ci-dessus.');
      }
    };
    if (!audio) {
      speakText();
      return;
    }
    const fallback = () => {
      if (!current() || !correctionContextValid) return;
      if (needsOverlays || needsScenes) {
        invalidated();
        return;
      }
      if (material.fullText || material.excerpt) speakText();
      else setStatus('Le son de la correction ne peut pas être lu sur ce navigateur.');
    };
    audio.onended = () => setStatus('Explication audio terminée. Vous pouvez la réécouter.');
    audio.onerror = fallback;
    setStatus('Lecture de l’explication audio source.');
    try {
      if (typeof audio.play !== 'function') throw Error('AUDIO_UNAVAILABLE');
      Promise.resolve(audio.play()).catch(() => setStatus('Lecture automatique bloquée. Utilisez « Réécouter l’explication » ou le lecteur audio.'));
    } catch { fallback(); }
    };
    const startRepers = contextPlayback => {
      if (!needsOverlays) { startCorrection(); return; }
      try {
        setStatus('Chargement de l’explication et de ses repères…');
        const api = window.RousseauNativeCorrectionOverlays;
        const video = main.querySelector('[data-question-video]');
        const localR = question.sourceQuestion.localNarrationAssets?.R;
        const scene = needsScenes ? question.video.correctionSceneDimensions : { width: video?.videoWidth, height: video?.videoHeight };
        if (!api || !audio || !video || !localR || !current()) throw Error('CORRECTION_OVERLAYS_UNAVAILABLE');
        const overlayPlayback = api.create({
          container: main.querySelector('[data-native-correction-scene]'), audio,
          descriptor: question.video.correctionOverlayTimeline,
          expected: { questionNumber: question.sourceQuestion.number, sourceFile: question.video.sourceFile,
            nativeSha256: question.video.sha256, scene,
            narration: { src: recordedNarrationSource(question, 'R'), sourceUrl: C.sourceNarrationUrl(question.sourceQuestion, 'R'),
              sha256: localR.sha256, durationSeconds: localR.durationSeconds } },
          // Scene seeking temporarily covers the presentation; it does not make
          // this question stale. The overlay handles the same audio seek itself.
          isCurrent: () => current() && correctionContextValid && (needsScenes || contextPlayback.isAvailable()), onError: invalidated
        });
        nativeCorrectionOverlayPlayback = overlayPlayback;
        void overlayPlayback.ready.then(ready => {
          if (!current()) return;
          if (ready && correctionContextValid && contextPlayback.isAvailable()) startCorrection(); else invalidated();
        });
      } catch { invalidated(); }
    };
    if (needsScenes) {
      if (audio) audio.hidden = true;
      try {
        const api = window.RousseauCorrectionScenes, localR = question.sourceQuestion.localNarrationAssets?.R;
        if (!api || !audio || !localR || !current()) throw Error('CORRECTION_SCENES_UNAVAILABLE');
        const dims = question.video.correctionSceneDimensions;
        setSceneStatus('Chargement de la situation commentée…');
        setStatus('Chargement des images de l’explication…');
        const scenes = api.create({container: main.querySelector('[data-native-correction-scene]'), audio,
          descriptor: question.video.correctionSceneTimeline,
          expected: {questionNumber: question.sourceQuestion.number, sourceFile: question.video.sourceFile,
            native: {src: question.video.file, sha256: question.video.sha256, durationSeconds: question.video.durationSeconds,
              width: dims?.width, height: dims?.height}, images: question.video.correctionSceneImages || {},
            narration: {src: recordedNarrationSource(question, 'R'), sourceUrl: C.sourceNarrationUrl(question.sourceQuestion, 'R'),
              sha256: localR.sha256, durationSeconds: localR.durationSeconds}},
          isCurrent: current, onError: invalidated});
        nativeCorrectionScenePlayback = scenes;
        void scenes.ready.then(ready => {
          if (!current()) return;
          if (!ready || !scenes.isAvailable()) { invalidated(); return; }
          correctionContextValid = true; startRepers(scenes);
        });
      } catch { invalidated(); }
    } else if (needsCorrectionContext) {
      if (audio) audio.hidden = true;
      const contextPlayback = presentNativeCorrectionContext(question, current, invalidated);
      nativeCorrectionFramePlayback = contextPlayback;
      void contextPlayback.ready.then(positioned => {
        if (!current()) return;
        if (positioned && contextPlayback.isAvailable()) { correctionContextValid = true; startRepers(contextPlayback); }
        else setStatus('La situation commentée ne peut pas être affichée. Relancez l’explication.');
      });
    } else startCorrection();
  }

  function list(sessions) {
    return `<div class="cards">${sessions.map(session => `<section class="card"><h3>${esc(session.title)}</h3><p>${session.questions.length} questions · ${session.illustratedQuestions} ${isPrepared(session) ? 'images de contexte' : 'illustrées'}</p><div class="actions">${studentPage ? '' : `<a class="button" href="#consult:${esc(session.id)}">Consulter</a>`}${isPrepared(session) ? '' : `<button class="primary" data-start="${esc(session.id)}" ${canTrain(session) ? '' : 'disabled'}>Essayer la séance</button>`}</div>${canTrain(session) ? '' : '<p class="muted">Entraînement disponible après intégration de tous les médias nécessaires.</p>'}</section>`).join('')}</div>`;
  }

  function accountHistory() {
    if (!studentPage) return '';
    const pending = readPending().length;
    const rows = accountRecords.filter(record => record?.kind === 'rousseau_series')
      .sort((left, right) => right.finishedAt - left.finishedAt).slice(0, 20);
    const status = accountStatus === 'loading' ? '<p role="status">Chargement de vos notes…</p>'
      : accountStatus === 'unavailable' ? '<p class="notice" role="status">Vos notes ne peuvent pas être chargées actuellement. Réessayez après reconnexion.</p>'
      : rows.length ? `<ol>${rows.map(record => `<li>${esc(record.title)} · mode ${record.mode === 'examen' ? 'examen' : 'pédagogique'} · <strong>${Number(record.score)} / ${Number(record.total)}</strong> · ${esc(new Date(record.finishedAt).toLocaleDateString('fr-FR'))}</li>`).join('')}</ol>`
      : '<p>Aucune note enregistrée sur votre compte pour ces séries.</p>';
    return `<section class="card"><h2>Mes notes enregistrées</h2>${pending ? `<p class="notice">${pending} note${pending > 1 ? 's' : ''} en attente d’enregistrement sur votre compte. Une nouvelle tentative sera faite automatiquement.</p>` : ''}${status}<button data-action="refresh-results">Actualiser</button></section>`;
  }

  function catalogue() {
    active = null;
    if (studentPage && accountStatus === 'not-released') {
      main.innerHTML = '<p class="notice">Les séries relevées ne sont pas encore ouvertes aux comptes élèves.</p>';
      return;
    }
    main.innerHTML = (studentPage
      ? '<p class="notice">Seules les séries de 40 questions dont tous les médias nécessaires sont intégrés peuvent être essayées. La note est enregistrée après confirmation du serveur.</p>'
      : '<p class="notice">Aperçu local sans compte : les essais ne sont pas enregistrés sur un compte élève.</p>')
      + accountHistory()
      + (studentPage ? '' : '<h2>Quiz de cours</h2>' + list(data.sessions.filter(session => session.kind === 'course-quiz')))
      + '<h2>Séries relevées</h2>' + list(data.sessions.filter(session => session.kind === 'training-series'))
      + (studentPage ? '' : '<section data-prepared-catalogue><h2>En préparation</h2>'
        + (preparedLoadStatus === 'loading'
          ? '<p role="status">Chargement des séries en préparation…</p>'
          : preparedLoadStatus === 'unavailable'
          ? '<p class="notice" role="status">Le catalogue des séries en préparation est indisponible. Les séances relevées restent accessibles.</p>'
          : preparedSessions.length ? '<p class="notice">Consultation locale des questions, réponses et images de contexte revues. Les médias et la validation pédagogique restent à compléter ; ces séries ne peuvent pas être essayées.</p>' + list(preparedSessions)
            : '<p>Aucune série en préparation disponible dans cet aperçu.</p>') + '</section>');
  }

  function setup(session) {
    active = null;
    main.innerHTML = `<a href="#">Toutes les séances</a><section class="card setup"><h2>${esc(session.title)}</h2>`
      + `<p>${session.questions.length} questions dans l’ordre source · 20 secondes pour répondre après la lecture de chaque question · réponse et validation possibles pendant la lecture · retour à la question précédente impossible.</p>`
      + (studentPage ? '<p class="notice">La note sur 40 sera envoyée à votre compte élève à la fin. Son enregistrement sera confirmé sur cette page.</p>' : '<p class="notice">Aperçu local sans compte : la note de cet essai ne sera pas enregistrée sur un compte élève.</p>')
      + '<fieldset class="mode-picker"><legend>Choisir le mode</legend>'
      + '<label><input type="radio" name="session-mode" value="pedagogique" data-mode> <strong>Mode pédagogique</strong><span> Réponse et explication audio après chaque question.</span></label>'
      + '<label><input type="radio" name="session-mode" value="examen" data-mode> <strong>Mode examen</strong><span> Verdict vrai ou faux seulement à la fin, sans explication.</span></label>'
      + '</fieldset><div class="actions"><button class="primary" data-begin disabled>Démarrer la séance</button></div>'
      + '</section>';
  }

  function updateCountdown() {
    if (!active || active.phase !== 'answering' || active.deadline === null) return;
    const remaining = Math.max(0, Math.ceil((active.deadline - Date.now()) / 1000));
    const number = main.querySelector('[data-remaining]');
    const progress = main.querySelector('[data-timer-progress]');
    if (number) number.textContent = String(remaining);
    if (progress) progress.value = remaining;
  }

  function armTimer() {
    if (active.deadline === null) return;
    const questionId = currentQuestion().id;
    updateCountdown();
    displayTimer = setInterval(updateCountdown, 250);
    deadlineTimer = setTimeout(() => {
      if (active?.phase === 'answering' && currentQuestion()?.id === questionId) completeCurrent('timeout');
    }, Math.max(0, active.deadline - Date.now()));
  }

  function beginResponseTime(questionId = currentQuestion()?.id) {
    if (!active || active.phase !== 'answering' || active.deadline !== null || currentQuestion()?.id !== questionId) return;
    const responseMilliseconds = active.animationRemaining ?? QUESTION_SECONDS * 1000;
    active.animationRemaining = null;
    active.deadline = Date.now() + responseMilliseconds;
    const timer = main.querySelector('[data-timer]');
    if (timer) timer.innerHTML = `<span>Temps restant : <strong data-remaining>${QUESTION_SECONDS}</strong> s</span><progress data-timer-progress max="${QUESTION_SECONDS}" value="${QUESTION_SECONDS}" aria-label="Temps restant pour répondre"></progress>`;
    const begin = main.querySelector('[data-action="begin-time"]');
    begin?.remove();
    const retry = main.querySelector('[data-action="retry-presentation"]');
    if (retry) retry.hidden = true;
    const actions = main.querySelector('[data-session-actions]');
    if (actions && !actions.querySelector('[data-action="replay"]')) {
      const replay = document.createElement('button');
      replay.type = 'button';
      replay.dataset.action = 'replay';
      replay.textContent = 'Réécouter la question';
      actions.append(replay);
    }
    const validate = main.querySelector('[data-action="validate"]');
    if (validate) validate.disabled = (active.answers[questionId] || []).length === 0;
    updateCountdown();
    armTimer();
  }

  function practice() {
    const question = currentQuestion();
    const feedback = active.phase === 'feedback';
    const pedagogicalFeedback = feedback && active.mode === 'pedagogique';
    const verdict = active.outcomes[active.index];
    const time = feedback ? '' : active.deadline === null
      ? '<div class="question-timer" data-timer><span>Lecture de la question… 20 s de réponse ensuite.</span></div>'
      : `<div class="question-timer" data-timer><span>Temps restant : <strong data-remaining>${QUESTION_SECONDS}</strong> s</span><progress data-timer-progress max="${QUESTION_SECONDS}" value="${QUESTION_SECONDS}" aria-label="Temps restant pour répondre"></progress></div>`;
    const correctionMedia = pedagogicalFeedback ? correctionMaterial(question) : null;
    const canReplayCorrection = hasCorrectionPresentation(question) || correctionMedia && (correctionMedia.sourceAudio || correctionMedia.fullText || correctionMedia.excerpt);
    const controls = feedback
      ? `${canReplayCorrection ? '<button data-action="replay-correction">Réécouter l’explication</button>' : ''}<button class="primary" data-action="next">${active.index === active.session.questions.length - 1 ? 'Voir ma note' : 'Question suivante'}</button>`
      : `<button class="primary" data-action="validate" ${(active.answers[question.id] || []).length ? '' : 'disabled'}>${active.mode === 'pedagogique' ? 'Valider et voir la correction' : 'Valider et continuer'}</button><button data-action="skip">Passer sans répondre (faux)</button>`;
    main.innerHTML = `<a href="#">Quitter la séance</a><div class="session-toolbar"><h2>${esc(active.session.title)}</h2><p>Mode ${active.mode === 'pedagogique' ? 'pédagogique' : 'examen'} · question ${active.index + 1} / ${active.session.questions.length}</p>${time}</div>`
      + `<p class="muted">${studentPage ? 'Compte élève' : 'Aperçu local sans compte'} · vous pouvez valider pendant la lecture · 20 s de réponse après la lecture · aucun retour en arrière.</p>`
      + card(question, true, pedagogicalFeedback)
      + (pedagogicalFeedback ? `<p class="answer-verdict ${verdict.correct ? 'is-correct' : 'is-wrong'}"><strong>${verdict.correct ? 'Vrai' : 'Faux'}</strong>${verdict.unanswered ? ' · Question sans réponse' : ''}${verdict.timedOut ? ' · Temps écoulé' : ''}</p>` : '')
      + `<div class="actions" data-session-actions>${controls}${!feedback && active.deadline !== null ? '<button data-action="replay">Réécouter la question</button>' : ''}</div>`
      + (feedback ? '' : '<p class="muted" data-voice-status role="status"></p>');
    window.RousseauSequence?.mount(main);
    if (!feedback) {
      if (active.deadline !== null) armTimer();
      narrate(question);
    } else if (pedagogicalFeedback) {
      narrateCorrection(question);
    }
  }

  function saveLocalResult(result) {
    try {
      const scores = JSON.parse(localStorage.getItem(storageKey) || '[]');
      if (!Array.isArray(scores)) throw Error('INVALID_LOCAL_HISTORY');
      scores.push({
        sessionId: result.session.id,
        sourceHash: result.session.sourceHash,
        mode: result.mode,
        at: Date.now(),
        correct: result.correct,
        total: result.total,
        outcomes: result.outcomes.map(outcome => ({
          number: outcome.number,
          correct: outcome.correct,
          unanswered: outcome.unanswered,
          timedOut: outcome.timedOut
        }))
      });
      localStorage.setItem(storageKey, JSON.stringify(scores.slice(-100)));
      return true;
    } catch {
      return false;
    }
  }

  async function saveAccountResult(result) {
    result.saveState = 'saving';
    if (lastResult === result) render();
    try {
      const response = await accountRequest({
        method: 'POST', keepalive: true,
        body: JSON.stringify({ kind: 'rousseau_series', attempt: result.attempt })
      });
      const record = response.record;
      if (record?.id !== result.attempt.id || record.sessionId !== result.session.id
        || record.sourceHash !== result.session.sourceHash || record.total !== 40
        || !Number.isInteger(record.score)) throw Error('INVALID_SERVER_RESULT');
      result.correct = record.score;
      result.saveState = 'saved';
      removePending(result.attempt.id);
      accountRecords = [record, ...accountRecords.filter(item => item.id !== record.id)];
      accountStatus = 'ready';
    } catch (error) {
      result.saveState = error.message === 'AUTH_REQUIRED' || error.message === 'SESSION_CHANGED' ? 'auth-required' : 'failed';
    }
    if (lastResult === result && location.hash === `#result:${result.session.id}`) render();
  }

  function finish() {
    const result = {
      session: active.session,
      mode: active.mode,
      outcomes: active.outcomes,
      correct: active.outcomes.filter(outcome => outcome.correct).length,
      total: active.session.questions.length
    };
    if (studentPage) {
      result.attempt = {
        id: crypto.randomUUID(), sessionId: active.session.id,
        sourceHash: active.session.sourceHash, mode: active.mode,
        startedAt: active.startedAt, finishedAt: Date.now(),
        answers: Object.fromEntries(active.session.questions.map(question => [question.id, [...(active.answers[question.id] || [])]]))
      };
      result.pendingLocal = queuePending(result.attempt);
      result.saveState = 'saving';
    } else result.saved = saveLocalResult(result);
    lastResult = result;
    active = null;
    history.replaceState(null, '', `#result:${result.session.id}`);
    render();
    if (studentPage) void saveAccountResult(result);
  }

  function results() {
    const result = lastResult;
    const verdicts = result.outcomes.map(outcome => `<li class="result-item ${outcome.correct ? 'is-correct' : 'is-wrong'}"><span>Question ${outcome.number}</span><strong>${outcome.correct ? 'Vrai' : 'Faux'}</strong>${outcome.unanswered ? '<small>Sans réponse</small>' : ''}${result.mode === 'pedagogique' && hasCorrectionPresentation(result.session.questions.find(q => q.sourceQuestion.number === outcome.number)) ? '<button data-action="review-explanation" data-question="' + outcome.number + '">Revoir l’explication</button>' : ''}</li>`).join('');
    const saveMessage = !studentPage
      ? `Aperçu local sans compte : cette note n’est pas enregistrée sur un compte élève. ${result.saved ? 'Elle est conservée uniquement sur cet appareil.' : 'Le stockage local est indisponible.'}`
      : result.saveState === 'saved' ? 'Note enregistrée sur votre compte élève.'
      : result.saveState === 'saving' ? 'Enregistrement de la note sur votre compte en cours…'
      : result.saveState === 'auth-required' ? `Note non enregistrée : reconnectez-vous à votre compte élève, puis réessayez.${result.pendingLocal ? ' Votre essai reste sur cet appareil.' : ''}`
      : `Note non enregistrée sur votre compte : le service est indisponible. Réessayez.${result.pendingLocal ? ' Votre essai reste sur cet appareil.' : ''}`;
    main.innerHTML = `<a href="#">Toutes les séances</a><section class="card"><h2>${esc(result.session.title)} : ${result.correct} / ${result.total}</h2>`
      + `<p>Mode ${result.mode === 'pedagogique' ? 'pédagogique' : 'examen'} · ${result.total - result.correct} erreur${result.total - result.correct > 1 ? 's' : ''}.</p>`
      + `<p class="notice" role="status">${saveMessage}</p>`
      + (studentPage && ['failed', 'auth-required'].includes(result.saveState) ? '<button class="primary" data-action="retry-save">Réessayer l’enregistrement</button>' : '')
      + '<h3>Résultat des questions</h3><ol class="result-grid">' + verdicts + '</ol><section data-result-explanation hidden></section></section>';
  }

  function render() {
    stopPresentation();
    const [view, id] = location.hash.slice(1).split(':');
    const showFeedback = view === 'practice' && active?.phase === 'feedback';
    if (view === 'consult' && !studentPage && find(id)) {
      active = null;
      const session = find(id);
      main.innerHTML = `<a href="#">Toutes les séances</a><h2>${esc(session.title)}${isPrepared(session) ? ' · En préparation' : ''}</h2><p class="notice">${isPrepared(session)
        ? 'Consultation locale en lecture seule. Images de contexte uniquement : les séquences, les sons nécessaires et la validation pédagogique restent à compléter. Les lectures source déjà repérées sont proposées lorsqu’elles sont disponibles. Aucun entraînement ni enregistrement de note.'
        : 'Consultation en lecture seule. L’entraînement lance les questions une par une.'}</p><nav>${session.questions.map(question => `<a href="#q${question.sourceQuestion.number}" data-jump="q${question.sourceQuestion.number}">${question.sourceQuestion.number}</a>`).join('')}</nav>${session.questions.map(question => card(question)).join('')}`;
      window.RousseauSequence?.mount(main);
    } else if (view === 'setup' && canTrain(find(id))) {
      setup(find(id));
    } else if (view === 'practice' && active && active.session.id === id && canTrain(active.session)) {
      practice();
    } else if (view === 'result' && lastResult?.session.id === id) {
      results();
    } else {
      catalogue();
    }
    if (showFeedback) main.querySelector('.correction')?.scrollIntoView?.({ block: 'start' });
    else window.scrollTo?.(0, 0);
  }

  function advanceOrFinish() {
    if (active.index === active.session.questions.length - 1) {
      finish();
    } else {
      active.index += 1;
      active.phase = 'answering';
      active.deadline = null;
      active.animationRemaining = null;
      render();
    }
  }

  function completeCurrent(reason) {
    if (!active || active.phase !== 'answering') return;
    if (active.deadline !== null && Date.now() >= active.deadline) reason = 'timeout';
    const question = currentQuestion();
    const selected = reason === 'skip' ? [] : [...(active.answers[question.id] || [])];
    if (reason === 'validate' && selected.length === 0) return;
    active.answers[question.id] = selected;
    active.outcomes.push({
      number: question.sourceQuestion.number,
      correct: selected.length > 0 && C.same(selected, question.sourceQuestion.correct),
      unanswered: selected.length === 0,
      timedOut: reason === 'timeout'
    });
    stopPresentation();
    if (active.mode === 'pedagogique') {
      active.phase = 'feedback';
      render();
    } else {
      advanceOrFinish();
    }
  }

  // Media events do not bubble. Limit this listener to the ordinary Q9
  // consultation card; practice and correction players retain their own controls.
  function updateQ9ConsultationMarkers(event) {
    if (active || studentPage || location.hash !== '#consult:series-16') return;
    const video = event.target;
    if (!video?.matches?.('video[data-question-video]') || !video.isConnected || !main.contains(video)) return;
    const article = video.closest('article[data-question-id]');
    if (article?.dataset.questionId !== 'series-16-q9'
      || article.querySelector('[data-question-video]') !== video
      || video.closest('[data-correction-presentation]')) return;
    const markers = article.querySelectorAll('[data-native-question-marker]');
    const question = find('series-16')?.questions.find(item => item.id === article.dataset.questionId);
    const metadata = questionVideo(question || {});
    const ended = event.type === 'ended' && question?.sourceQuestion?.number === 9
      && metadata?.markersRequired === true && markers.length === 2
      && video.getAttribute('src') === metadata.file && video.ended && !video.seeking && !video.error
      && Number.isFinite(video.duration) && Math.abs(video.duration - metadata.durationSeconds) <= 0.25
      && video.currentTime >= metadata.durationSeconds - 0.25;
    for (const marker of markers) marker.hidden = !ended;
  }
  for (const type of ['ended', 'play', 'seeking', 'emptied', 'error']) {
    main.addEventListener(type, updateQ9ConsultationMarkers, true);
  }

  main.addEventListener('click', event => {
    const control = event.target.closest('[data-start],[data-begin],[data-action],[data-jump]');
    if (!control) return;
    if (control.dataset.jump) {
      event.preventDefault();
      document.getElementById(control.dataset.jump)?.scrollIntoView();
      return;
    }
    if (control.dataset.start) {
      const session = find(control.dataset.start);
      if (canTrain(session)) location.hash = `setup:${session.id}`;
      return;
    }
    if (control.hasAttribute('data-begin')) {
      const [, id] = location.hash.slice(1).split(':');
      const session = find(id);
      const mode = main.querySelector('[name="session-mode"]:checked')?.value;
      if (!canTrain(session) || !['pedagogique', 'examen'].includes(mode)) return;
      chosenSyntheticVoice = undefined;
      active = { session, mode, index: 0, answers: {}, outcomes: [], phase: 'answering', deadline: null, startedAt: Date.now() };
      lastResult = null;
      history.replaceState(null, '', `#practice:${session.id}`);
      render();
      return;
    }
    if (control.dataset.action === 'refresh-results' && studentPage) {
      accountStatus = 'loading';
      render();
      void loadAccountRecords().then(syncPendingAttempts);
      return;
    }
    if (control.dataset.action === 'retry-save' && studentPage && lastResult && ['failed', 'auth-required'].includes(lastResult.saveState)) {
      void saveAccountResult(lastResult);
      return;
    }
    const action = control.dataset.action;
    if (!active && !studentPage && /^#consult:/.test(location.hash) && ['animation-Q', 'animation-R', 'retry-animation', 'toggle-animation'].includes(action)) {
      const session = find(location.hash.slice(1).split(':')[1]);
      const article = control.closest('article');
      const question = session?.questions.find(item => item.id === article?.dataset.questionId);
      if (action === 'toggle-animation') { animationPlayback?.toggle?.(); return; }
      const stage = action === 'retry-animation' ? control.dataset.animationStage : action.slice(-1);
      if (questionAnimation(question || {}, stage)) playAnimation(question, stage, { scope: article });
      return;
    }
    if (action === 'consult-correction' && !active && !studentPage && /^#consult:/.test(location.hash)) {
      const session = find(location.hash.slice(1).split(':')[1]), article = control.closest('article');
      const question = session?.questions.find(q => q.id === article?.dataset.questionId);
      if (!hasCorrectionPresentation(question)) return;
      stopNarration(); const generation = narrationGeneration, fragment = location.hash;
      mountCorrectionPresentation(question, article.querySelector('[data-correction-presentation]'),
        () => generation === narrationGeneration && article.isConnected && location.hash === fragment);
      return;
    }
    if (action === 'review-explanation' && lastResult?.mode === 'pedagogique') {
      const result = lastResult, question = result.session.questions.find(q => q.sourceQuestion.number === Number(control.dataset.question));
      const container = main.querySelector('[data-result-explanation]');
      if (!container || !hasCorrectionPresentation(question)) return;
      stopNarration(); container.hidden = false;
      container.innerHTML = '<h3>Explication de la question ' + question.sourceQuestion.number + '</h3><button data-action="close-explanation">Fermer l’explication</button><div data-result-explanation-body></div>';
      const generation = narrationGeneration;
      mountCorrectionPresentation(question, container.querySelector('[data-result-explanation-body]'),
        () => generation === narrationGeneration && lastResult === result && container.isConnected && location.hash === '#result:' + result.session.id);
      container.scrollIntoView?.({block:'start'}); return;
    }
    if (action === 'close-explanation' && lastResult?.mode === 'pedagogique') {
      stopNarration(); const container = main.querySelector('[data-result-explanation]');
      if (container) { container.hidden = true; container.replaceChildren(); } return;
    }
    if (!active) return;
    if (action === 'retry-animation' && currentQuestion()?.animation) {
      const stage = control.dataset.animationStage;
      if (questionAnimation(currentQuestion(), stage)
        && (stage === 'Q' && active.phase === 'answering' || stage === 'R' && active.phase === 'feedback' && active.mode === 'pedagogique')) {
        playAnimation(currentQuestion(), stage, { practice: true });
      }
      return;
    }
    if (action === 'replay' && active.phase === 'answering' && active.deadline !== null) {
      narrate(currentQuestion(), true);
    }
    else if (action === 'retry-presentation' && active.phase === 'answering' && active.deadline === null
      && currentQuestion()?.videoComplete === true && questionVideo(currentQuestion())) {
      narrate(currentQuestion(), false, true);
    }
    else if (action === 'replay-correction' && active.phase === 'feedback' && active.mode === 'pedagogique') {
      narrateCorrection(currentQuestion());
    }
    else if (action === 'begin-time' && active.phase === 'answering') {
      if (currentQuestion()?.sourceQuestion.requiresAudio || currentQuestion()?.video || currentQuestion()?.animation) return;
      stopNarration();
      const questionId = currentQuestion()?.id, generation = narrationGeneration;
      const sequence = window.RousseauSequence?.present?.(main);
      if (sequence) {
        control.disabled = true;
        control.textContent = 'Présentation de la situation…';
        sequence.then(() => {
          if (generation === narrationGeneration) beginResponseTime(questionId);
        });
      } else beginResponseTime(questionId);
    }
    else if (action === 'validate') completeCurrent('validate');
    else if (action === 'skip') completeCurrent('skip');
    else if (action === 'next' && active.phase === 'feedback') advanceOrFinish();
  });

  main.addEventListener('change', event => {
    if (event.target.matches('[data-mode]')) {
      const begin = main.querySelector('[data-begin]');
      if (begin) begin.disabled = false;
      return;
    }
    if (!active || active.phase !== 'answering' || !event.target.matches('[data-choice]')) return;
    if (active.deadline !== null && Date.now() >= active.deadline) {
      completeCurrent('timeout');
      return;
    }
    const question = currentQuestion();
    active.answers[question.id] = C.select(question.sourceQuestion, active.answers[question.id] || [], Number(event.target.dataset.choice));
    const validate = main.querySelector('[data-action="validate"]');
    if (validate) validate.disabled = active.answers[question.id].length === 0;
  });

  window.addEventListener('hashchange', render);
  window.addEventListener('pagehide', stopPresentation);
  render();
  if (studentPage) void syncPendingAttempts();
  else {
    // Keep ordinary sessions usable while this optional local file loads.
    await loadPrepared();
    if (!active && (!location.hash || location.hash === '#'
      || /^#(?:consult|setup|practice):prepared-series-/.test(location.hash))) render();
  }
})();
