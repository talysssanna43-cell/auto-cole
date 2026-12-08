(function () {
  'use strict';
  const C = window.PermitQuiz;
  const sessions = window.quizSessions;
  const $ = id => document.getElementById(id);
  const french = value => String(value ?? '').replace(/ ([?!;:])/g, '\u00a0$1');
  const esc = value => french(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = name => `<i class="fa-solid fa-${name}" aria-hidden="true"></i>`;
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const clock = n => `${Math.floor(Math.max(0, n) / 60)}:${String(Math.floor(Math.max(0, n) % 60)).padStart(2, '0')}`;
  let attempt, session, state, screen = 'sessions', authorized = false, audioGeneration = 0;
  let audioPart = 'question', noticeTimer, timeWarning = false, zoomTrigger;
  const audio = $('narration');
  const key = () => `breteuil.permit.v2.${window.authSession?.getCachedUser?.()?.id || 'local'}`;

  function read(k, fallback) { try { return JSON.parse(localStorage.getItem(k)) || fallback; } catch { return fallback; } }
  function write(k, value) {
    try { localStorage.setItem(k, JSON.stringify(value)); }
    catch { notice('La sauvegarde sur cet appareil est indisponible.'); }
  }
  function loadState() {
    const stored = read(key(), {});
    state = { attempts: {}, mistakes: {}, settings: { auto: false, speed: 1, mode: 'practice' } };
    if (stored && typeof stored === 'object') {
      for (const s of sessions) {
        if (C.valid(stored.attempts?.[s.id], s)) state.attempts[s.id] = stored.attempts[s.id];
        const ids = stored.mistakes?.[s.id];
        if (Array.isArray(ids)) state.mistakes[s.id] = [...new Set(ids)].filter(id => s.questions.some(q => q.id === id));
      }
      state.settings.auto = stored.settings?.auto === true;
      if ([0.85, 1, 1.15, 1.3].includes(stored.settings?.speed)) state.settings.speed = stored.settings.speed;
      if (stored.settings?.mode === 'timed') state.settings.mode = 'timed';
    }
  }
  function persist() { if (state) write(key(), state); }
  function notice(message) {
    $('notice').textContent = message;
    $('notice').hidden = false;
    clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => { $('notice').hidden = true; }, 6000);
  }

  // These hooks are intentionally global: the existing authenticated progress bridge wraps them.
  window.permitProgressKey = () => `quizProgress:${window.authSession?.getCachedUser?.()?.id || 'anonymous'}`;
  window.getProgress = () => read(window.permitProgressKey(), {});
  window.saveProgress = (id, score, total) => {
    const progress = window.getProgress();
    if (!progress[id] || score >= Number(progress[id].score || 0)) {
      progress[id] = { score, total, date: new Date().toISOString() };
      write(window.permitProgressKey(), progress);
    }
  };
  window.renderSessions = function () {
    authorized = true;
    if (!state) loadState();
    stopAudio();
    screen = 'sessions';
    $('sessionsView').hidden = false;
    $('practiceView').hidden = true;
    $('resultsView').hidden = true;
    $('loadingView').hidden = true;
    const progress = window.getProgress();
    const completed = sessions.filter(s => Number(progress[s.id]?.total) === s.questions.length);
    $('sessionCount').textContent = `${completed.length} / 7`;
    $('bestCount').textContent = `${sessions.reduce((n, s) => n + Math.min(s.questions.length, Math.max(0, Number(progress[s.id]?.score) || 0)), 0)} / 98`;
    $('mistakeCount').textContent = Object.values(state.mistakes).reduce((n, ids) => n + ids.length, 0);
    document.querySelectorAll('[name="mode"]').forEach(input => { input.checked = input.value === state.settings.mode; });
    $('sessionGrid').innerHTML = sessions.map(s => {
      const a = state.attempts[s.id];
      const resume = a && a.finishedAt === null;
      const done = a ? Object.keys(a.answers).length : 0;
      const best = progress[s.id];
      const mistakes = state.mistakes[s.id]?.length || 0;
      const thumb = s.questions[[4, 4, 6, 2, 1, 9, 0][s.id - 1]];
      return `<article class="session-card" style="--accent:${esc(s.color)}">
        <img class="session-image" src="${esc(thumb.img)}" alt="" width="${thumb.width || 1200}" height="${thumb.height || 760}" loading="lazy">
        <div class="session-body"><div class="session-meta"><span>SÉANCE ${s.id.toString().padStart(2, '0')}</span><span>14 questions</span></div>
        <h2>${esc(s.title)}</h2><p>${esc(s.description)}</p>
        <div class="session-status">${resume ? `${icon('circle-half-stroke')} ${done} / ${a.questionIds.length} validées · ${a.mode === 'timed' ? 'Chronométré' : a.mode === 'review' ? 'Révision' : 'Entraînement'}` : best ? `${icon('circle-check')} Meilleur résultat : ${Number(best.score) || 0} / 14` : `${icon('circle')} À découvrir`}</div>
        <div class="track" aria-hidden="true"><span style="width:${resume ? done / a.questionIds.length * 100 : Math.min(100, (Number(best?.score) || 0) / 14 * 100)}%"></span></div>
        <div class="session-actions"><button class="primary" data-start="${s.id}">${icon(resume ? 'play' : 'arrow-right')} ${resume ? 'Reprendre' : best ? 'Recommencer' : 'Commencer'}</button>
        ${resume ? `<button class="icon-button" data-restart="${s.id}" aria-label="Recommencer la séance ${s.id}" title="Recommencer">${icon('rotate-left')}</button>` : a?.finishedAt !== null && a ? `<button class="icon-button" data-result="${s.id}" aria-label="Bilan de la séance ${s.id}" title="Voir le bilan">${icon('chart-simple')}</button>` : ''}</div>
        ${mistakes ? `<button class="text-button mistakes-link" data-review="${s.id}">${icon('rotate-right')} ${mistakes} question${mistakes > 1 ? 's' : ''} à revoir</button>` : '<div class="mistakes-spacer" aria-hidden="true"></div>'}</div></article>`;
    }).join('');
    $('sessionsHeading').focus({ preventScroll: true });
  };

  function start(id, fresh = false, review = false, replaceConfirmed = false) {
    if (!authorized) return;
    session = sessions.find(s => s.id === Number(id));
    if (!session) return;
    const prior = state.attempts[session.id];
    const ids = review ? state.mistakes[session.id] : null;
    if (review && !ids?.length) return;
    if (prior?.finishedAt === null && (fresh || review) && !replaceConfirmed) {
      $('confirmRestart').dataset.session = String(session.id);
      $('confirmRestart').dataset.review = String(review);
      $('restartTitle').textContent = review ? 'Passer à la révision des erreurs ?' : 'Recommencer cette séance ?';
      $('restartDialog').showModal();
      return;
    }
    attempt = !fresh && !review && prior?.finishedAt === null ? prior : C.create(session, state.settings.mode, ids);
    state.attempts[session.id] = attempt;
    persist();
    timeWarning = false;
    screen = 'practice';
    $('sessionsView').hidden = true;
    $('resultsView').hidden = true;
    $('practiceView').hidden = false;
    $('autoRead').checked = state.settings.auto;
    $('voiceSpeed').value = String(state.settings.speed);
    window.scrollTo({ top: 0, behavior: 'instant' });
    if (C.expired(attempt)) { finish(); return; }
    renderQuestion();
  }
  function question() { return session.questions.find(q => q.id === attempt.questionIds[attempt.index]); }
  function renderQuestion() {
    stopAudio();
    const q = question(), answered = own(attempt.answers, q.id), count = Object.keys(attempt.answers).length;
    $('activeSession').textContent = `Séance ${session.id} · ${session.title}`;
    $('questionPosition').textContent = `Question ${attempt.index + 1} / ${attempt.questionIds.length}`;
    $('activeMode').textContent = attempt.mode === 'review' ? 'Révision des erreurs' : attempt.mode === 'timed' ? 'Chronométré' : 'Entraînement';
    $('answeredCount').textContent = `${count} / ${attempt.questionIds.length} validées`;
    $('questionProgress').value = count;
    $('questionProgress').max = attempt.questionIds.length;
    $('questionNav').innerHTML = attempt.questionIds.map((id, i) => {
      const item = session.questions.find(item => item.id === id);
      const done = own(attempt.answers, id), good = done && attempt.answers[id] === item.correct;
      return `<button class="question-dot ${done ? good ? 'done-good' : 'done-wrong' : ''}" data-question="${i}" ${i === attempt.index ? 'aria-current="step"' : ''} aria-label="Question ${i + 1}${done ? good ? ', correcte' : ', à revoir' : ', non validée'}"><span>${i + 1}</span>${done ? icon(good ? 'check' : 'xmark') : ''}</button>`;
    }).join('');
    $('questionImage').src = q.img;
    $('questionImage').width = q.width || 1200;
    $('questionImage').height = q.height || 760;
    $('questionImage').alt = q.alt || q.q;
    $('imageError').hidden = true;
    $('questionImage').hidden = false;
    const origin = q.imageOrigin === 'owner-media' ? 'Photo Breteuil' : q.imageOrigin === 'imagegen' ? 'Illustration générée' : 'Illustration';
    $('figureLabel').textContent = `${session.id.toString().padStart(2, '0')} / ${(session.questions.indexOf(q) + 1).toString().padStart(2, '0')} · ${origin}`;
    $('questionTitle').textContent = french(q.q);
    $('answers').innerHTML = attempt.order[q.id].map((original, index) => {
      const chosen = (answered ? attempt.answers[q.id] : attempt.selected[q.id]) === original;
      const good = answered && original === q.correct, bad = answered && chosen && !good;
      return `<label class="answer ${chosen ? 'selected' : ''} ${good ? 'correct' : ''} ${bad ? 'incorrect' : ''}"><input type="radio" name="answer" value="${original}" ${chosen ? 'checked' : ''} ${answered ? 'disabled' : ''}><span class="answer-letter" aria-hidden="true">${String.fromCharCode(65 + index)}</span><span class="answer-text">${esc(q.choices[original])}</span><span class="answer-mark">${good ? icon('circle-check') : bad ? icon('circle-xmark') : chosen ? icon('circle-dot') : icon('circle')}<span class="sr-only">${good ? 'Bonne réponse' : bad ? 'Votre réponse, incorrecte' : ''}</span></span></label>`;
    }).join('');
    $('feedback').hidden = !answered;
    if (answered) {
      const good = attempt.answers[q.id] === q.correct;
      $('feedback').className = `feedback ${good ? 'is-good' : 'is-wrong'}`;
      $('feedbackTitle').innerHTML = `${icon(good ? 'circle-check' : 'arrow-rotate-left')} ${good ? 'Bien vu !' : 'À retenir'}`;
      $('feedbackText').textContent = french(q.explanation);
      $('sourceLink').href = q.source.url;
      $('sourceLink').textContent = q.source.label;
    }
    $('validateAnswer').hidden = answered;
    $('validateAnswer').disabled = !own(attempt.selected, q.id);
    $('nextQuestion').hidden = !answered;
    const complete = count === attempt.questionIds.length;
    $('nextQuestion').innerHTML = `${complete ? 'Voir mon bilan' : 'Continuer'} ${icon(complete ? 'chart-simple' : 'arrow-right')}`;
    $('previousQuestion').disabled = attempt.index === 0;
    $('skipQuestion').hidden = answered;
    $('voicePart').options[1].disabled = !answered;
    setAudioPart(answered ? 'correction' : 'question', state.settings.auto);
    $('questionTitle').focus({ preventScroll: true });
    tick();
  }
  function go(index) {
    if (screen !== 'practice' || C.expired(attempt)) { tick(); return; }
    attempt.index = Math.max(0, Math.min(attempt.questionIds.length - 1, index));
    persist();
    renderQuestion();
    $('practiceView').scrollIntoView({ behavior: 'instant', block: 'start' });
  }
  function nextUnanswered() {
    for (let step = 1; step <= attempt.questionIds.length; step++) {
      const index = (attempt.index + step) % attempt.questionIds.length;
      if (!own(attempt.answers, attempt.questionIds[index])) return index;
    }
    return -1;
  }
  function finish() {
    if (C.finish(attempt, session)) {
      const result = C.summary(attempt, session);
      if (attempt.mode === 'review') {
        const previous = state.mistakes[session.id] || [];
        state.mistakes[session.id] = [...new Set([...previous.filter(id => !attempt.questionIds.includes(id)), ...result.wrong])];
      } else {
        state.mistakes[session.id] = result.wrong;
        window.saveProgress(session.id, result.score, result.total, { attempt_key: `${session.id}:${attempt.startedAt}`, attempt_answers: { ...attempt.answers } });
      }
      persist();
    }
    if (attempt.finishedAt !== null) renderResults();
  }
  function renderResults() {
    stopAudio();
    screen = 'results';
    $('sessionsView').hidden = true;
    $('practiceView').hidden = true;
    $('resultsView').hidden = false;
    const r = C.summary(attempt, session);
    $('resultEyebrow').textContent = `Séance ${session.id} · ${attempt.mode === 'review' ? 'Révision des erreurs' : 'Bilan'}`;
    $('resultTitle').textContent = r.score === r.total ? 'Tout juste !' : r.score >= Math.ceil(r.total * 0.7) ? 'De bons repères.' : 'On consolide les bases.';
    $('resultScore').textContent = r.score;
    $('resultTotal').textContent = `/ ${r.total}`;
    $('resultSummary').textContent = `${r.score} bonne${r.score > 1 ? 's' : ''} réponse${r.score > 1 ? 's' : ''}${r.wrong.length ? ` · ${r.wrong.length} à revoir` : ''}.`;
    $('resultTiming').textContent = attempt.expired ? `Temps écoulé · ${r.total - r.answered} question${r.total - r.answered > 1 ? 's' : ''} non validée${r.total - r.answered > 1 ? 's' : ''}.` : `Durée : ${clock((attempt.finishedAt - attempt.startedAt) / 1000)}${attempt.mode === 'review' ? ' · Révision hors score de séance' : ''}`;
    $('retryMistakes').hidden = !(state.mistakes[session.id]?.length);
    $('resultReview').innerHTML = attempt.questionIds.map((id, index) => {
      const q = session.questions.find(q => q.id === id), answer = attempt.answers[id], good = answer === q.correct;
      return `<details class="review-item ${good ? 'review-good' : 'review-wrong'}"><summary>${icon(good ? 'circle-check' : 'circle-xmark')}<span><small>QUESTION ${index + 1}</small>${esc(q.q)}</span>${icon('chevron-down')}</summary><div class="review-content"><img src="${esc(q.img)}" alt="${esc(q.alt || q.q)}" width="${q.width || 1200}" height="${q.height || 760}" loading="lazy"><div>${!good ? `<p class="review-chosen">Votre réponse : ${answer === undefined ? 'non validée' : esc(q.choices[answer])}</p>` : ''}<p class="review-answer">${icon('check')} ${esc(q.choices[q.correct])}</p><p>${esc(q.explanation)}</p><a class="source" href="${esc(q.source.url)}" target="_blank" rel="noopener">${esc(q.source.label)} ${icon('arrow-up-right-from-square')}</a><button class="text-button review-audio" data-listen="${q.id}">${icon('volume-high')} Écouter la correction</button></div></div></details>`;
    }).join('');
    window.scrollTo({ top: 0, behavior: 'instant' });
    $('resultTitle').focus({ preventScroll: true });
  }

  function stopAudio() {
    audioGeneration++;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    $('voiceStatus').textContent = '';
    $('audioSeek').value = 0;
    $('audioSeek').disabled = true;
    $('audioTime').textContent = '0:00 / 0:00';
    $('audioPlay').innerHTML = icon('play');
    $('audioPlay').setAttribute('aria-label', 'Écouter');
    document.querySelectorAll('.review-audio').forEach(b => { b.innerHTML = `${icon('volume-high')} Écouter la correction`; });
  }
  function setAudioPart(part, play = false) {
    stopAudio();
    audioPart = part;
    $('voicePart').value = part;
    audio.src = question().audio[part];
    audio.playbackRate = state.settings.speed;
    if (play) playAudio();
  }
  async function playAudio() {
    const generation = audioGeneration;
    $('voiceStatus').textContent = 'Chargement…';
    try {
      if (audio.error) audio.load();
      await audio.play();
      if (generation === audioGeneration) $('voiceStatus').textContent = '';
    } catch (error) {
      if (generation !== audioGeneration || error.name === 'AbortError') return;
      $('voiceStatus').textContent = error.name === 'NotAllowedError' ? 'Appuyez sur lecture pour écouter.' : 'Audio indisponible. Réessayez avec lecture.';
      if (screen === 'results') notice('La correction audio est indisponible. Réessayez.');
    }
  }
  function tick() {
    if (screen !== 'practice' || !attempt) return;
    $('timer').hidden = attempt.mode !== 'timed';
    if (attempt.mode !== 'timed') return;
    const left = Math.max(0, Math.ceil((attempt.deadline - Date.now()) / 1000));
    $('timerValue').textContent = clock(left);
    $('timer').classList.toggle('urgent', left <= 60);
    if (left <= 60 && !timeWarning && left > 0) { notice('Il reste moins d’une minute.'); timeWarning = true; }
    if (!left) finish();
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || button.disabled) return;
    if (button.dataset.start) start(button.dataset.start);
    if (button.dataset.review) start(button.dataset.review, true, true);
    if (button.dataset.restart) {
      $('confirmRestart').dataset.session = button.dataset.restart;
      $('confirmRestart').dataset.review = 'false';
      $('restartTitle').textContent = 'Recommencer cette séance ?';
      $('restartDialog').showModal();
    }
    if (button.dataset.result) {
      session = sessions.find(s => s.id === Number(button.dataset.result));
      attempt = state.attempts[session.id];
      if (attempt?.finishedAt !== null) renderResults();
    }
    if (button.hasAttribute('data-home')) window.renderSessions();
    if (button.hasAttribute('data-question')) go(Number(button.dataset.question));
    if (button.dataset.listen) {
      const q = session.questions.find(q => q.id === button.dataset.listen);
      const same = audio.getAttribute('src') === q.audio.correction && !audio.paused;
      stopAudio();
      if (!same) {
        audio.src = q.audio.correction;
        audio.playbackRate = state.settings.speed;
        button.innerHTML = `${icon('pause')} Mettre en pause`;
        playAudio();
      }
    }
  });
  document.addEventListener('change', event => {
    const input = event.target;
    if (input.name === 'mode' && state) { state.settings.mode = input.value; persist(); }
    if (input.name === 'answer' && screen === 'practice') {
      if (!C.select(attempt, question().id, Number(input.value))) { tick(); return; }
      persist();
      document.querySelectorAll('.answer').forEach(label => {
        const chosen = label.querySelector('input').checked;
        label.classList.toggle('selected', chosen);
        label.querySelector('.answer-mark').innerHTML = icon(chosen ? 'circle-dot' : 'circle');
      });
      $('validateAnswer').disabled = false;
    }
  });
  $('validateAnswer').addEventListener('click', () => {
    if (!C.confirm(attempt, question().id)) { tick(); return; }
    persist();
    window.recordPermitAnswer?.(session.id, question().id, attempt.answers[question().id]);
    renderQuestion();
    $('feedback').focus({ preventScroll: true });
    $('feedback').scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'nearest' });
  });
  $('nextQuestion').addEventListener('click', () => { const next = nextUnanswered(); next === -1 ? finish() : go(next); });
  $('skipQuestion').addEventListener('click', () => go(nextUnanswered()));
  $('previousQuestion').addEventListener('click', () => go(attempt.index - 1));
  $('retrySession').addEventListener('click', () => start(session.id, true));
  $('retryMistakes').addEventListener('click', () => start(session.id, true, true));
  $('confirmRestart').addEventListener('click', () => { const id = $('confirmRestart').dataset.session, review = $('confirmRestart').dataset.review === 'true'; $('restartDialog').close(); start(id, true, review, true); });
  $('cancelRestart').addEventListener('click', () => $('restartDialog').close());
  $('autoRead').addEventListener('change', e => { state.settings.auto = e.target.checked; persist(); });
  $('voiceSpeed').addEventListener('change', e => { state.settings.speed = Number(e.target.value); audio.playbackRate = state.settings.speed; persist(); });
  $('voicePart').addEventListener('change', e => setAudioPart(e.target.value, true));
  $('audioPlay').addEventListener('click', () => { if (audio.paused) playAudio(); else audio.pause(); });
  $('audioSeek').addEventListener('input', e => { if (Number.isFinite(audio.duration)) audio.currentTime = Number(e.target.value) / 1000 * audio.duration; });
  audio.addEventListener('play', () => { $('audioPlay').innerHTML = icon('pause'); $('audioPlay').setAttribute('aria-label', 'Mettre en pause'); });
  audio.addEventListener('pause', () => { $('audioPlay').innerHTML = icon('play'); $('audioPlay').setAttribute('aria-label', 'Écouter'); });
  audio.addEventListener('ended', () => { document.querySelectorAll('.review-audio').forEach(b => { b.innerHTML = `${icon('volume-high')} Écouter la correction`; }); });
  audio.addEventListener('timeupdate', () => {
    if (!Number.isFinite(audio.duration)) return;
    $('audioTime').textContent = `${clock(audio.currentTime)} / ${clock(audio.duration)}`;
    $('audioSeek').value = Math.round(audio.currentTime / audio.duration * 1000);
    $('audioSeek').setAttribute('aria-valuetext', `${clock(audio.currentTime)} sur ${clock(audio.duration)}`);
  });
  audio.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      $('audioTime').textContent = `0:00 / ${clock(audio.duration)}`;
      $('audioSeek').disabled = false;
    }
  });
  audio.addEventListener('error', () => { if (audio.getAttribute('src')) $('voiceStatus').textContent = 'Audio indisponible. Réessayez avec lecture.'; });
  $('questionImage').addEventListener('error', () => { $('questionImage').hidden = true; $('imageError').hidden = false; });
  $('retryImage').addEventListener('click', () => { $('questionImage').src = `${question().img}?retry=${Date.now()}`; $('questionImage').hidden = false; $('imageError').hidden = true; });
  $('zoomImage').addEventListener('click', event => {
    zoomTrigger = event.currentTarget;
    $('zoomedImage').src = question().img;
    $('zoomedImage').alt = $('questionImage').alt;
    $('zoomedImage').width = $('questionImage').width;
    $('zoomedImage').height = $('questionImage').height;
    $('zoomTitle').textContent = french(question().q);
    $('imageDialog').showModal();
  });
  $('closeZoom').addEventListener('click', () => $('imageDialog').close());
  $('imageDialog').addEventListener('close', () => zoomTrigger?.focus());
  document.addEventListener('visibilitychange', () => { if (document.hidden) audio.pause(); else tick(); });
  window.addEventListener('pagehide', () => { audio.pause(); persist(); });
  setInterval(tick, 500);
})();
