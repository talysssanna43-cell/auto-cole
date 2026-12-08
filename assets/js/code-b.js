(function () {
  'use strict';
  const readyCatalog = window.BreteuilCodeReady;
  if (readyCatalog?.isLocalPreview(location)) {
    void readyCatalog.mountPreview(document, window);
    return;
  }
  const D = window.BreteuilCodeData, C = window.BreteuilCode;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g,c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const icon = name => `<i class="fa-solid fa-${name}" aria-hidden="true"></i>`;
  const img = slug => D.images[slug] || `assets/images/code-b/${slug}.png`;
  const date = time => new Date(time).toLocaleDateString('fr-FR',{day:'numeric',month:'short',year:'numeric'});
  const localPreview = window.BreteuilCodePreview?.isLocalPreview(location) || false;
  const editorialReview = !localPreview && (window.BreteuilCodePreview?.isEditorialReview(location) || false);
  const preview = localPreview || editorialReview;
  const own = (o,k) => Object.prototype.hasOwnProperty.call(o,k);
  let user, key, state, active, ready = false, saving = false, remoteLoaded = preview, timer, noticeTimer, imageTrigger, setupSession;
  let mediaGeneration=0, speechFallback=null, mediaWatchdog, imageWatchdog, imageOwners=new Map();
  let reviewStatus=null, pendingReview=new Set(), reviewedMedia=new Set();
  let integratedCatalog=null;
  let integratedEnabled=false;
  let integratedTracking=false, integratedRecords=[];
  const narration=$('cbNarration');
  const slot=(id,mode)=>`${id}|${mode}`;
  const themeSession=topic=>D.sessions.find(s=>s.scope==='theme' && s.topic===topic && isVerifiedSession(s));
  const audioUrl=(id,part)=>D.audio?.[`${id}-${part}`] || `assets/audio/code-b/${id}-${part}.mp3`;
  const missingScene=(label='Brouillon · Visuel non disponible')=>`<div class="cb-missing-scene" role="status">${icon('image')}<span>${esc(label)}</span></div>`;
  function refreshImageOwners() {
    imageOwners=new Map();
    for(const q of D.questions)for(const slug of [q.image,q.correctionImage].filter(Boolean)) {
      const path=img(slug),owners=imageOwners.get(path) || new Set();owners.add(q.id);imageOwners.set(path,owners);
    }
  }
  function hasExclusiveImage(q,slug=q?.image) {
    return Boolean(q && reviewedMedia.has(q.id) && slug===q.image && !window.BreteuilCodeMedia?.requiresReview(D,slug) && imageOwners.get(img(slug))?.size===1);
  }
  function unavailableScene(q) {
    return missingScene(q.editorialPreview ? 'Brouillon · Visuel original en production' : 'Visuel original en production');
  }
  function notice(message) { $('cbNotice').textContent=message; $('cbNotice').hidden=false; clearTimeout(noticeTimer); noticeTimer=setTimeout(() => {$('cbNotice').hidden=true;},8000); }
  function read() { try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; } }
  function persist() {
    try { localStorage.setItem(key,JSON.stringify(state)); return true; }
    catch { notice('La sauvegarde sur cet appareil est indisponible. Garde cette page ouverte.'); return false; }
  }
  function load() {
    const stored=read();
    state={drafts:{},records:[],courses:[],pending:{},pendingCourses:[],active:null,settings:{mode:'test',sound:true},archive:stored.archive || {}};
    for(const [id,a] of Object.entries(stored.drafts || {})) {
      if(C.valid(a))state.drafts[slot(a.sessionId,a.mode)]=a;
      else state.archive[id]=a;
    }
    for(const record of Array.isArray(stored.records) ? stored.records : []) {
      if(C.validRecord(record))state.records.push(record);
      else if(record?.id)state.archive['record-'+record.id]=record;
    }
    state.courses=Array.isArray(stored.courses) ? stored.courses.filter(id=>D.topics.some(t=>t.id===id)) : [];
    for(const [id,a] of Object.entries(stored.pending || {})) {
      if(C.valid(a) && a.finishedAt!==null && id===a.id)state.pending[id]=a;
      else state.archive['pending-'+id]=a;
    }
    state.pendingCourses=Array.isArray(stored.pendingCourses) ? stored.pendingCourses.filter(id=>D.topics.some(t=>t.id===id)) : [];
    if(state.drafts[stored.active])state.active=stored.active;
    if(stored.settings?.mode==='exam')state.settings.mode='exam';
    state.settings.sound=stored.settings?.sound!==false;
  }
  async function request(options) {
    if (preview) throw new Error('PREVIEW_NO_REMOTE');
    if (window.authSession.getCachedUser()?.id !== user.id) throw new Error('ACCOUNT_CHANGED');
    const response=await fetch('/.netlify/functions/code-b-learning',{...options,cache:'no-store',headers:{Authorization:`Bearer ${window.authSession.getToken()}`,'Content-Type':'application/json'}});
    const body=await response.json().catch(() => ({}));
    if (!response.ok || !body.ok) throw new Error(response.status===401 ? 'AUTH_REQUIRED' : body.error || 'SAVE_FAILED');
    return body;
  }
  function mergeRecords(records) { state.records=[...new Map([...state.records,...records].map(r => [r.id,r])).values()]; }
  async function sync() {
    if (preview || saving || !ready) return;
    saving=true;
    let synced=false;
    try {
      for (const [id,attempt] of Object.entries(state.pending)) {
        const result=await request({method:'POST',body:JSON.stringify({attempt})});
        mergeRecords([result.record]); delete state.pending[id]; persist();
      }
      for (const topic of [...state.pendingCourses]) {
        await request({method:'POST',body:JSON.stringify({kind:'course',topic})});
        state.pendingCourses=state.pendingCourses.filter(id => id!==topic); persist();
      }
      const result=await request();
      integratedEnabled=result.rousseauEnabled===true && Boolean(readyCatalog?.isLocalHost(location));
      integratedTracking=result.rousseauEnabled===true;
      integratedRecords=integratedTracking && Array.isArray(result.rousseauRecords) ? result.rousseauRecords : [];
      mergeRecords(result.records || []); state.courses=[...new Set([...state.courses,...(result.courses || [])])]; remoteLoaded=true; synced=true; persist();
      if (location.hash==='#progress' || location.hash.startsWith('#result:') || integratedCatalog && ['','#tests','#themes','#exams'].includes(location.hash)) render(false);
    } catch (error) {
      notice(error.message==='AUTH_REQUIRED' || error.message==='ACCOUNT_CHANGED' ? 'Reconnecte-toi pour synchroniser tes résultats. Tes réponses restent sur cet appareil.' : 'Synchronisation indisponible. Tes résultats restent sur cet appareil ; une nouvelle tentative sera faite à la reconnexion.');
    } finally {
      saving=false;
      remoteLoaded=true;
      if (location.hash.startsWith('#result:')) render(false);
      if (synced && pendingCount()) void sync();
    }
  }
  const pendingCount = () => Object.keys(state.pending).length+state.pendingCourses.length;
  const meter = (value,max,label) => `<progress class="cb-meter" value="${Number(value)||0}" max="${Number(max)||1}" aria-label="${esc(label)}"></progress>`;
  const source = id => `<a class="cb-source" href="${esc(D.sources[id][1])}" target="_blank" rel="noopener">${esc(D.sources[id][0])} ${icon('arrow-up-right-from-square')}</a>`;
  const heading = (title,text,actions='') => `<div class="cb-heading"><div><p class="cb-eyebrow">Auto-École Breteuil · Code B</p><h1>${esc(title)}</h1><p>${esc(text)}</p></div>${actions}</div>`;
  const status = () => preview ? 'Essai de prévalidation enregistré sur cet appareil' : pendingCount() ? `${pendingCount()} enregistrement(s) à synchroniser` : 'Résultats enregistrés dans ton compte';
  function reviewCounts(session) {
    const total=session.questionIds.length;
    return {total,editorial:session.questionIds.filter(id=>!pendingReview.has(id)).length,visual:session.questionIds.filter(id=>reviewedMedia.has(id)).length};
  }
  function isVerifiedSession(session) {
    return Boolean(reviewStatus && session && !session.archived && session.questionIds.length && session.questionIds.every(id => !pendingReview.has(id) && hasExclusiveImage(C.questions[id])));
  }
  function allowSession(sessionId) {
    if(isVerifiedSession(C.sessions[sessionId]))return true;
    notice('Cette séance est retirée du catalogue pendant son contrôle qualité. Tes essais restent conservés.');
    return false;
  }
  function installReviewThemes() {
    const staged=[];
    for(const topic of D.topics) {
      const questions=D.questions.filter(q=>q.topic===topic.id && !pendingReview.has(q.id) && reviewedMedia.has(q.id) && hasExclusiveImage(q));
      for(let offset=0;offset<questions.length;offset+=20) {
        const questionIds=questions.slice(offset,offset+20).map(q=>q.id);
        let hash=2166136261;for(const c of questionIds.join('|'))hash=Math.imul(hash^c.charCodeAt(0),16777619)>>>0;
        staged.push({id:`review-theme-${topic.id}-${hash.toString(16)}`,title:`${topic.title} · Lot ${Math.floor(offset/20)+1}`,scope:'theme',topic:topic.id,
          kind:'test',catalogs:[],questionIds,editorialPreview:true,editorialReviewTheme:true});
      }
    }
    D.sessions.unshift(...staged);
    for(const session of staged)C.sessions[session.id]=session;
  }
  async function loadReviewStatus() {
    const response=await fetch('assets/data/code-b-review-status.json',{cache:'no-store'});
    if(!response.ok)throw new Error('REVIEW_STATUS_UNAVAILABLE');
    const status=await response.json();
    if(status.schemaVersion!==1 || status.catalogVersion!==D.version || (preview && status.totalQuestions!==D.questions.length) ||
      !Array.isArray(status.pendingQuestionIds) || !Array.isArray(status.visuallyReviewedQuestionIds) || !Array.isArray(status.visualApprovals) ||
      status.instructorApproval!=='pending' || status.readyForStudentRelease!==false)throw new Error('REVIEW_STATUS_INVALID');
    const ids=new Set(D.questions.map(q=>q.id));
    if(preview && [...status.pendingQuestionIds,...status.visuallyReviewedQuestionIds].some(id=>!ids.has(id)))throw new Error('REVIEW_STATUS_OUT_OF_SYNC');
    reviewStatus=status;pendingReview=new Set(status.pendingQuestionIds);reviewedMedia=new Set();
    // Approval is bound to the reviewed wording and image, not just a reusable id.
    for(const approval of status.visualApprovals) {
      const q=C.questions[approval.questionId];
      if(!q || !ids.has(q.id) || !status.visuallyReviewedQuestionIds.includes(q.id) || q.mediaSha256!==approval.imageSha256 || img(q.image)!==approval.path)continue;
      const bytes=new TextEncoder().encode(JSON.stringify([q.id,q.prompt,q.choices,q.correct,q.explanation,q.visual || null]));
      const hash=[...new Uint8Array(await crypto.subtle.digest('SHA-256',bytes))].map(v=>v.toString(16).padStart(2,'0')).join('');
      if(hash===approval.questionHash)reviewedMedia.add(q.id);
    }
    if(preview)installReviewThemes();
  }
  function resumeBlock(scope) {
    const unfinished=Object.values(state.drafts).filter(a=>a.finishedAt===null && isVerifiedSession(C.sessions[a.sessionId]) && C.sessions[a.sessionId].scope===scope);
    return unfinished.map(a=>`<div class="cb-resume"><div><strong>${esc(C.sessions[a.sessionId].title)}</strong><p>${Object.keys(a.answers).length} / ${a.questionIds.length} questions traitées · ${a.mode==='exam' ? 'Mode examen' : a.mode==='review' ? 'Révision' : 'Mode pédagogique'}</p></div><button class="cb-btn primary" data-resume="${esc(slot(a.sessionId,a.mode))}">${icon('play')}Reprendre</button></div>`).join('');
  }
  function renderCatalog(view) {
    if (!preview && readyCatalog && ['tests','themes','exams'].includes(view)) {
      $('cbMain').innerHTML = integratedCatalog
        ? readyCatalog.render(view, integratedCatalog, {studentEnabled:integratedEnabled})
        : heading('Catalogue indisponible', 'Les contenus terminés ne peuvent pas être vérifiés pour le moment. Aucune séance en préparation n’est ouverte.');
      return;
    }
    const courses=view==='courses',exams=view==='exams',themes=view==='themes';
    const data=C.progress(state.records,state.courses);
    const list=courses ? D.topics : themes ? D.sessions.filter(s=>s.scope==='theme' && isVerifiedSession(s)) : D.sessions.filter(s=>s.scope==='full' && s.catalogs?.includes(exams ? 'exams' : 'tests') && isVerifiedSession(s));
    const distinct=courses || themes ? 0 : new Set(list.flatMap(s=>s.questionIds)).size;
    $('cbMain').innerHTML=heading(courses ? 'Comprendre les règles' : exams ? 'Examens blancs' : themes ? 'Par thème' : 'Par série',
      courses ? `${D.topics.length} cours · ${data.courses.length} lus` : themes ? 'Questions ciblées · Mode pédagogique' : `${list.length} ${exams ? 'examens blancs' : 'séries'} vérifiés · ${distinct} questions distinctes · Objectif 35 / 40`,
      !courses ? '<a class="cb-btn" href="#progress">'+icon('chart-line')+'Mes résultats</a>' : '')+
      (!courses && preview && reviewStatus ? `<p class="cb-draft-notice">Prévalidation éditoriale : ${(D.questions.length-pendingReview.size).toLocaleString('fr-FR')} / ${D.questions.length.toLocaleString('fr-FR')} questions relues · ${reviewedMedia.size} associations question-image retenues après contrôle visuel.</p>` : '')+
      (!courses && !list.length ? `<p class="cb-empty">Aucune ${themes ? 'séance' : 'série complète'} disponible après contrôle qualité.${!themes && D.sessions.some(s=>s.scope==='theme' && isVerifiedSession(s)) ? ' <a href="#themes">Voir les entraînements par thème</a>' : ''}</p>` : '')+
      (!courses ? resumeBlock(themes ? 'theme' : 'full') : '')+
      `<div class="cb-grid">${list.map((item,index)=>{
        const t=courses ? item : themes && reviewStatus ? D.topics.find(topic=>topic.id===item.topic) : themes ? item : D.topics[index%D.topics.length];
        const s=courses ? themeSession(t.id) : themes && reviewStatus ? item : themes ? themeSession(t.id) : item;
        const mode=themes ? 'test' : exams ? 'exam' : state.settings.mode;
        const prior=state.records.filter(r=>r.sessionId===s?.id && r.mode===mode && r.protocol===C.PROTOCOL);
        const best=prior.length ? Math.max(...prior.map(r=>C.result(r).score)) : null;
        const readCourse=data.courses.includes(t.id);
        const wrong=data.wrong.filter(id=>s?.questionIds.includes(id));
        const counts=reviewStatus && !courses ? reviewCounts(s) : null;
        const thumbnail=reviewStatus && !courses ? s.questionIds.map(id=>C.questions[id]).find(q=>hasExclusiveImage(q)) : null;
        return `<article class="cb-card"><img class="cb-card-image" src="${thumbnail ? img(thumbnail.image) : img(t.image)}" alt="${esc(thumbnail ? thumbnail.alt : t.alt)}" width="1536" height="1024" loading="lazy"><div class="cb-card-body"><div class="cb-meta"><span>${courses ? 'COURS' : item.editorialPreview ? 'BROUILLON' : themes ? 'THÈME' : 'SÉRIE'} ${String(index+1).padStart(2,'0')}</span><span>${courses ? '3 chapitres' : s.questionIds.length+' questions'}</span></div><h2>${esc(courses ? t.title : themes && reviewStatus ? s.title : themes ? t.title : s.title)}</h2><p>${esc(courses || themes && !reviewStatus ? t.intro : s.editorialPreview ? 'Questionnaire en cours de validation.' : 'Les dix thèmes du code de la route.')}</p>${counts ? `<p>Relecture ${counts.editorial} / ${counts.total} · Visuels ${counts.visual} / ${counts.total}</p>` : ''}${courses ? `<p>${readCourse ? icon('circle-check')+' Cours lu' : 'À lire'}</p>` : `<p>${best!==null ? 'Meilleur résultat : '+best+' / '+s.questionIds.length : 'Pas encore de résultat dans ce mode'}</p>`}<div class="cb-actions">${courses ? `<a class="cb-btn primary" href="#course:${t.id}">${icon('book-open')}${readCourse ? 'Relire' : 'Lire le cours'}</a>` : `<button class="cb-btn primary" data-start="${s.id}">${icon('play')}${themes ? 'Commencer' : 'Choisir le mode'}</button>${wrong.length ? `<button class="cb-btn" data-review="${s.id}">${icon('rotate-right')}${wrong.length} à revoir</button>` : ''}`}</div></div></article>`;
      }).join('')}</div>`+(themes && !reviewStatus ? draftExtras() : '');
  }
  function draftExtras() {
    const ids=D.previewCatalog?.extraThemeSessionIds || [];
    if(!ids.length)return '';
    return `<section class="cb-draft-extras"><h2>Questions en préparation</h2><div class="cb-grid">${ids.map(id=>{
      const s=C.sessions[id],t=D.topics.find(t=>t.id===C.questions[s.questionIds[0]].topic);
      return `<article class="cb-card"><img class="cb-card-image" src="${img(t.image)}" alt="${esc(t.alt)}" width="1536" height="1024" loading="lazy"><div class="cb-card-body"><p class="cb-meta"><span>BROUILLON</span><span>${s.questionIds.length} questions</span></p><h2>${esc(t.title)}</h2><button class="cb-btn primary" data-start="${s.id}">${icon('play')}Commencer</button></div></article>`;
    }).join('')}</div></section>`;
  }
  function setup(sessionId) {
    if(!allowSession(sessionId))return;
    const s=C.sessions[sessionId];if(!s)return;
    setupSession=sessionId;
    const mode=s.scope==='theme' ? 'test' : location.hash==='#exams' ? 'exam' : state.settings.mode;
    $('cbStartTitle').textContent=s.title;
    $('cbStartMeta').textContent=s.questionIds.length+' questions · '+Math.round(C.ANSWER_MS/1000)+' secondes par question'+(s.scope==='full' ? ' · Objectif 35 / 40' : '')+(s.editorialPreview ? ' · Prévalidation éditoriale' : '');
    $('cbExamChoice').hidden=s.scope==='theme';
    document.querySelector('[name="sessionMode"][value="exam"]').disabled=s.scope==='theme';
    document.querySelector('[name="sessionMode"][value="'+mode+'"]').checked=true;
    $('cbStartSound').checked=state.settings.sound;
    updateSetup();$('cbStartDialog').showModal();
  }
  function updateSetup() {
    const mode=document.querySelector('[name="sessionMode"]:checked').value;
    const prior=state.drafts[slot(setupSession,mode)],resume=prior?.finishedAt===null;
    $('cbResumeHint').textContent=resume ? Object.keys(prior.answers).length+' questions déjà traitées. La question en cours conserve son délai.' : '';
    $('cbLaunchLabel').textContent=resume ? 'Reprendre' : 'Commencer';
  }
  function start(sessionId,mode='test',review=false) {
    if(!allowSession(sessionId))return;
    const draftKey=slot(sessionId,review ? 'review' : mode),prior=state.drafts[draftKey];
    const wrong=review ? C.progress(state.records,state.courses).wrong : null;
    if(!prior || prior.finishedAt!==null) {
      if(review && !C.sessions[sessionId].questionIds.some(id=>wrong.includes(id))){notice('Ces erreurs ont déjà été retravaillées.');return;}
      state.drafts[draftKey]=C.create(sessionId,crypto.randomUUID(),Date.now(),{mode,reviewIds:wrong});
    }
    resume(draftKey);
  }
  function resume(draftKey) {
    if(!state.drafts[draftKey])return;
    if(!allowSession(state.drafts[draftKey].sessionId))return;
    state.active=draftKey;active=state.drafts[draftKey];persist();
    if(location.hash==='#session')render();else location.hash='session';
  }
  function stopAudio() {
    mediaGeneration++;clearTimeout(mediaWatchdog);
    narration.onended=null;narration.onerror=null;narration.ontimeupdate=null;
    narration.pause();narration.removeAttribute('src');
    window.speechSynthesis?.cancel();speechFallback=null;
  }
  function playAudio(q,part,onEnd=()=>{}) {
    stopAudio();const generation=mediaGeneration;let fallbackStarted=false;
    const finish=()=>{if(generation!==mediaGeneration)return;clearTimeout(mediaWatchdog);onEnd();};
    if(!state.settings.sound){finish();return;}
    const speak=()=>{
      if(!window.speechSynthesis || typeof SpeechSynthesisUtterance==='undefined' || !state.settings.sound)return false;
      speechFallback=new SpeechSynthesisUtterance(C.narrationText(q,part));speechFallback.lang='fr-FR';speechFallback.rate=.95;
      const voice=window.speechSynthesis.getVoices?.().find(v=>v.lang.toLowerCase().startsWith('fr'));
      if(voice)speechFallback.voice=voice;
      const utterance=speechFallback;
      utterance.onend=finish;utterance.onerror=()=>{if(generation===mediaGeneration)showAudioRetry(part);};
      mediaWatchdog=setTimeout(()=>{
        if(generation!==mediaGeneration)return;
        utterance.onend=null;utterance.onerror=null;window.speechSynthesis.cancel();showAudioRetry(part);
      },Math.max(30000,utterance.text.length*200));
      try {window.speechSynthesis.speak(utterance);return true;}
      catch {clearTimeout(mediaWatchdog);return false;}
    };
    const unavailable=()=>{
      if(generation!==mediaGeneration || fallbackStarted)return;
      fallbackStarted=true;
      clearTimeout(mediaWatchdog);narration.onended=null;narration.onerror=null;narration.ontimeupdate=null;narration.pause();
      if(!speak())showAudioRetry(part);
    };
    if(q.editorialPreview) {
      if(!state.settings.sound)finish();
      else if(!speak())showAudioRetry(part);
      return;
    }
    narration.src=audioUrl(q.id,part);narration.muted=!state.settings.sound;
    narration.onended=finish;narration.onerror=unavailable;
    const watchProgress=()=>{clearTimeout(mediaWatchdog);mediaWatchdog=setTimeout(unavailable,15000);};
    narration.ontimeupdate=()=>{if(generation===mediaGeneration)watchProgress();};
    narration.play().catch(error=>{
      if(generation!==mediaGeneration)return;
      if(error.name==='NotAllowedError')showAudioRetry(part);else unavailable();
    });
    watchProgress();
  }
  function showAudioRetry(part) {
    clearTimeout(mediaWatchdog);
    const box=$('cbAudioStatus');
    if(box)box.innerHTML=part==='question' ? '<span>Lecture audio en attente.</span> <button class="cb-btn" data-action="read-question">Lire la question</button> <button class="cb-btn" data-action="begin">Répondre sans audio</button>' : '<span>Lecture audio indisponible.</span> <button class="cb-btn" data-action="read-correction">Réécouter</button>';
    else notice('La lecture audio est indisponible. Réessaie depuis la correction.');
  }
  function showImage(button) {
    imageTrigger=button;const q=C.questions[active.questionIds[active.index]];
    const corrected=active.phase==='correction' && active.mode!=='exam';
    const slug=corrected && q.correctionImage ? q.correctionImage : q.image;if(!hasExclusiveImage(q,slug))return;
    $('cbFullScene').innerHTML=`<img id="cbFullImage" src="${img(slug)}" alt="${esc(q.alt)}">${evidence(q,corrected && !q.correctionImage)}`;
    $('cbImageDialog').showModal();
  }
  function beginAnswer() {
    if(!active || location.hash!=='#session' || !C.begin(active))return;
    stopAudio();persist();render(false);
  }
  function readQuestion() {
    if(!active || active.phase!=='reading')return;
    const photo=$('cbQuestionImage');
    const q=C.questions[active.questionIds[active.index]];
    if(hasExclusiveImage(q) && (!photo?.complete || !photo.naturalWidth)){notice('La photo doit être chargée avant de commencer.');return;}
    document.querySelectorAll('[name="answer"]').forEach(input=>{input.disabled=false;});
    document.querySelectorAll('[data-answer]').forEach(button=>{button.disabled=false;});
    updateSelection();
    const box=$('cbAudioStatus');if(box)box.textContent=q.editorialPreview ? 'Voix de l’appareil · Brouillon' : 'Lecture de la question';
    playAudio(C.questions[active.questionIds[active.index]],'question',beginAnswer);
  }
  function watchQuestionImage() {
    const photo=$('cbQuestionImage');if(!photo)return;
    const current=()=>location.hash==='#session' && $('cbQuestionImage')===photo;
    const loaded=()=>{
      if(!current())return;
      clearTimeout(imageWatchdog);
      photo.closest('.cb-scene').classList.remove('cb-scene-unavailable');
      $('cbImageStatus').hidden=true;
      document.querySelector('[data-action="zoom"]').disabled=false;
      if(active.phase==='reading')readQuestion();
    };
    const failed=()=>{
      if(!current())return;
      clearTimeout(imageWatchdog);
      photo.closest('.cb-scene').classList.add('cb-scene-unavailable');
      const box=$('cbImageStatus');box.hidden=false;
      box.innerHTML=`<strong>Impossible de charger la photo</strong><p>${active.phase==='reading' ? 'La question reste en attente. Tes réponses précédentes sont conservées.' : 'Tes réponses sont conservées.'}</p><button class="cb-btn" data-action="retry-media">${icon('rotate-right')}Réessayer</button>`;
      document.querySelector('[data-action="zoom"]').disabled=true;
      if(active.phase==='reading'){
        $('cbTimer').textContent='Photo indisponible';
        $('cbAudioStatus').textContent='La lecture commencera après le chargement de la photo.';
      }
    };
    photo.addEventListener('load',loaded,{once:true});
    photo.addEventListener('error',failed,{once:true});
    if(photo.complete){if(photo.naturalWidth)loaded();else failed();}
    else imageWatchdog=setTimeout(failed,15000);
  }
  function evidence(q,enabled) {
    if(!enabled || !q.highlights?.length)return '';
    return '<div class="cb-evidence" aria-hidden="true">'+q.highlights.map((h,i)=>
      `<span class="cb-evidence-box" style="left:${h.x}%;top:${h.y}%;width:${h.width}%;height:${h.height}%"><b>${i+1}</b></span>`
    ).join('')+'</div>';
  }
  function evidenceKey(q) {
    return q.highlights?.length ? '<ol class="cb-evidence-key">'+q.highlights.map(h=>`<li>${esc(h.label)}</li>`).join('')+'</ol>' : '';
  }
  function updateSelection() {
    const values=active.selected[active.questionIds[active.index]] || [];
    document.querySelectorAll('[name="answer"]').forEach(el=>{el.checked=values.includes(Number(el.value));});
    document.querySelectorAll('[data-answer]').forEach(el=>{el.setAttribute('aria-pressed',String(values.includes(Number(el.dataset.answer))));});
    const status=$('cbSelectionStatus');if(status)status.textContent=selectionText(values);
    const submit=$('cbSubmitAnswer');
    if(submit){
      const label=values.length
        ? active.mode==='exam' ? 'Valider et passer à la question suivante' : 'Valider et voir la correction'
        : 'Passer sans répondre (question comptée fausse)';
      submit.disabled=!['reading','answering'].includes(active.phase);
      submit.setAttribute('aria-label',label);
      submit.title=label;
      const visible=submit.querySelector('span');if(visible)visible.textContent=values.length ? 'Valider' : 'Passer sans répondre';
      const glyph=submit.querySelector('i');if(glyph)glyph.className=`fa-solid fa-${values.length ? 'check' : 'arrow-right'}`;
    }
  }
  function renderSession() {
    active=state.drafts[state.active];
    if(!active || !C.valid(active)){location.hash='tests';return;}
    if(active.finishedAt!==null){location.hash='result:'+active.id;return;}
    if(!allowSession(active.sessionId)){active=null;location.hash='themes';return;}
    if(C.expired(active)){closeQuestion();return;}
    if(active.phase==='correction' && active.mode==='exam'){next();return;}
    const s=C.sessions[active.sessionId],q=C.questions[active.questionIds[active.index]];
    const answering=active.phase==='answering',correction=active.phase==='correction' && active.mode!=='exam';
    const values=active.selected[q.id] || [],correct=correction && C.same(active.answers[q.id],q.correct);
    const topic=D.topics.find(t=>t.id===q.topic);
    const mode=(active.mode==='exam' ? 'Mode examen' : active.mode==='review' ? 'Révision' : 'Mode pédagogique')+(s.editorialPreview ? ' · Brouillon' : '');
    const back=s.scope==='theme' ? 'themes' : active.mode==='exam' ? 'exams' : 'tests';
    const photoSlug=correction && q.correctionImage ? q.correctionImage : q.image;
    const visualReady=hasExclusiveImage(q,photoSlug);
    const soundLabel=state.settings.sound ? 'Couper le son' : 'Activer le son';
    const nextLabel=active.index===active.questionIds.length-1 ? 'Voir mon résultat' : 'Question suivante';
    const submitLabel=values.length ? (active.mode==='exam' ? 'Valider et passer à la question suivante' : 'Valider et voir la correction') : 'Passer sans répondre (question comptée fausse)';
    const answerClass=i=>correction && q.correct.includes(i) ? 'correct' : correction && values.includes(i) ? 'wrong' : '';
    $('cbMain').innerHTML=`<section class="cb-player" aria-label="Séance de code">
      <header class="cb-session-top">
        <a class="cb-icon" href="#${back}" aria-label="Retour aux séries" title="Retour aux séries">${icon('arrow-left')}</a>
        <div class="cb-session-title"><h1>${esc(s.title)}</h1><span>${mode}</span></div>
        <div class="cb-session-meta"><strong>Question ${active.index+1} / ${active.questionIds.length}</strong><span id="cbTimer" role="timer">${correction ? 'Correction' : 'Lecture audio'}</span><progress id="cbQuestionClock" class="cb-meter cb-question-clock" value="${answering ? Math.max(0,active.deadline-Date.now()) : C.ANSWER_MS}" max="${C.ANSWER_MS}" aria-label="Temps pour répondre" ${answering ? '' : 'hidden'}></progress></div>
        <button class="cb-icon" data-action="sound" aria-label="${soundLabel}" aria-pressed="${state.settings.sound}" title="${soundLabel}">${icon(state.settings.sound ? 'volume-high' : 'volume-xmark')}</button>
      </header>
      ${meter(active.index,active.questionIds.length,'Avancement de la série')}
      <div class="cb-session ${visualReady ? '' : 'cb-text-draft'}">
        ${visualReady ? `<figure class="cb-photo"><div class="cb-scene"><img id="cbQuestionImage" src="${img(photoSlug)}" alt="${esc(q.alt)}" width="1536" height="1024">${evidence(q,correction && !q.correctionImage)}<div id="cbImageStatus" class="cb-image-status" role="status" hidden></div></div><button class="cb-icon" type="button" data-action="zoom" title="Agrandir la photo" aria-label="Agrandir la photo" disabled>${icon('expand')}</button></figure>` : unavailableScene(q)}
        <div class="cb-question-panel">
          <p class="cb-eyebrow">${esc(topic.title)}</p>
          <h2 class="cb-question" id="cbQuestionTitle">${esc(q.prompt)}</h2>
          <p class="cb-choice-hint" id="cbChoiceHint">${q.correct.length>1 ? 'Plusieurs réponses attendues' : 'Une réponse attendue'}</p>
          <fieldset class="cb-choices" aria-labelledby="cbQuestionTitle" aria-describedby="cbChoiceHint">
            ${active.order[q.id].map((i,n)=>`<label class="cb-option ${answerClass(i)}"><input type="checkbox" name="answer" value="${i}" ${values.includes(i) ? 'checked' : ''} ${answering ? '' : 'disabled'}><b class="cb-option-letter" aria-hidden="true">${String.fromCharCode(65+n)}</b><span>${esc(q.choices[i])}</span>${correction && q.correct.includes(i) ? icon('check') : ''}</label>`).join('')}
          </fieldset>
          <div id="cbAudioStatus" class="cb-media-status" role="status">${answering ? '' : correction ? 'Correction de la question' : 'Chargement de la lecture…'}</div>
        </div>
      </div>
      ${correction ? `<section class="cb-correction ${correct ? '' : 'error'}" role="status" tabindex="-1"><div><strong>${correct ? 'Bonne réponse' : active.answers[q.id].length ? 'Réponse incorrecte' : 'Aucune réponse sélectionnée'}</strong><p class="cb-answer-key">Réponse${q.correct.length>1 ? 's' : ''} attendue${q.correct.length>1 ? 's' : ''} : ${q.correct.map(i=>String.fromCharCode(65+active.order[q.id].indexOf(i))).join(', ')}</p></div><div>${evidenceKey(q)}<p>${esc(q.explanation)}</p>${source(q.source)}<div class="cb-actions"><button class="cb-btn" data-action="read-correction">${icon('volume-high')}Réécouter</button><a href="#course:${q.topic}">Revoir le cours</a></div></div></section>` : ''}
      <footer class="cb-answer-dock"><p id="cbSelectionStatus" class="cb-response-status" aria-live="polite">${answering || correction ? selectionText(values) : ''}</p>
        <div class="cb-answer-keys" style="--choice-count:${active.order[q.id].length}" role="group" aria-label="Boîtier de réponses">
          ${active.order[q.id].map((i,n)=>`<button type="button" class="cb-answer-button ${answerClass(i)}" data-answer="${i}" aria-label="Réponse ${String.fromCharCode(65+n)} : ${esc(q.choices[i])}" aria-pressed="${values.includes(i)}" ${answering ? '' : 'disabled'}>${String.fromCharCode(65+n)}${correction && q.correct.includes(i) ? icon('check') : ''}</button>`).join('')}
        </div>
        ${correction ? `<button class="cb-btn cb-next cb-next-labeled" data-action="next" title="${nextLabel}" aria-label="${nextLabel}"><span>${nextLabel}</span>${icon('arrow-right')}</button>` : `<button type="button" id="cbSubmitAnswer" class="cb-btn cb-next cb-next-labeled" data-action="submit" data-question="${q.id}" title="${submitLabel}" aria-label="${submitLabel}"><span>${values.length ? 'Valider' : 'Passer sans répondre'}</span>${icon(values.length ? 'check' : 'arrow-right')}</button>`}
      </footer>
    </section>`;
    if(answering){updateTimer();timer=setInterval(updateTimer,100);}
    else if(correction){if(state.settings.sound)playAudio(q,'correction');}
    if(!visualReady){if(!answering && !correction)readQuestion();}
    else watchQuestionImage();
  }
  function selectionText(values=active.selected[active.questionIds[active.index]] || []) {
    return values.length ? values.length+' réponse'+(values.length>1 ? 's sélectionnées' : ' sélectionnée') : 'Aucune réponse sélectionnée';
  }
  function updateTimer() {
    if(!active || active.phase!=='answering')return;
    const remaining=Math.max(0,active.deadline-Date.now()),seconds=Math.ceil(remaining/1000);
    const label=$('cbTimer'),bar=$('cbQuestionClock');
    if(label)label.textContent=seconds+' s restantes';
    if(bar){bar.value=remaining;bar.classList.toggle('urgent',seconds<=5);}
    if(!remaining)closeQuestion();
  }
  function closeQuestion(action='expired') {
    if(!active)return;
    const now=Date.now();
    const expired=C.expired(active,now);
    const id=active.questionIds[active.index];
    const selected=active.selected[id] || [];
    const closed=expired ? C.closeQuestion(active,now)
      : action==='submit' ? selected.length ? C.submit(active,now) : C.skip(active,now)
      : C.closeQuestion(active,now);
    if(!closed)return;
    clearInterval(timer);stopAudio();persist();
    if($('cbImageDialog').open)$('cbImageDialog').close();
    if(active.mode==='exam')next();
    else {
      render(false);
      if(action==='submit')document.querySelector('.cb-correction')?.focus();
    }
  }
  function next() {
    stopAudio();if(!active || active.phase!=='correction')return;
    if(active.index===active.questionIds.length-1)finish();
    else if(C.advance(active)){persist();render();}
  }
  function finish() {
    if(!C.finish(active))return;
    stopAudio();clearInterval(timer);
    const record=C.record(active);mergeRecords([record]);
    if(!preview)state.pending[active.id]=JSON.parse(JSON.stringify(active));
    persist();location.hash='result:'+record.id;void sync();
  }
  function scoreTone(score) {
    return score.total===40 ? (score.score>=35 ? 'cb-score-pass' : 'cb-score-fail') : '';
  }
  function answerReview(q,selected=[]) {
    const order=C.optionOrder(q.id,q.choices.length);
    return `<ul class="cb-review-answers">${order.map((choiceIndex,n)=>{
      const chosen=selected.includes(choiceIndex),expected=q.correct.includes(choiceIndex);
      const tone=expected ? 'correct' : chosen ? 'wrong' : 'neutral';
      const status=expected ? (chosen ? 'Réponse juste choisie' : 'Réponse juste non choisie') : chosen ? 'Réponse fausse choisie' : 'Non choisie';
      return `<li class="${tone}"><b>${String.fromCharCode(65+n)}</b><span>${esc(q.choices[choiceIndex])}</span><small>${status}</small></li>`;
    }).join('')}</ul>`;
  }
  function renderResult(id) {
    const r=state.records.find(r => r.id===id);
    if (!r) {
      $('cbMain').innerHTML=heading('Bilan de la séance',remoteLoaded ? 'Ce résultat est indisponible. Réessaie la synchronisation.' : 'Chargement du résultat…')+(remoteLoaded ? '<button class="cb-btn" data-action="sync">Réessayer</button>' : '');
      return;
    }
    const score=C.result(r);
    if(r.mode==='exam'){
      $('cbMain').innerHTML=heading(r.title,`${date(r.finishedAt)} · ${status()}`,`<a class="cb-btn" href="#progress">${icon('chart-line')}Ma progression</a>`)+
        `<div class="cb-metrics cb-exam-metrics"><div class="cb-metric ${scoreTone(score)}"><strong>${score.score} / ${score.total}</strong><span>Note de l’examen blanc</span></div><div class="cb-metric"><strong>${score.wrong.length}</strong><span>Questions fausses ou sans réponse</span></div><div class="cb-metric ${scoreTone(score)}"><strong>${score.passed ? 'Réussi' : 'Non réussi'}</strong><span>Seuil de 35 / 40</span></div></div>`+
        `<h2>Résultat des 40 questions</h2><p class="cb-choice-hint">En mode examen, seul le résultat vrai ou faux de chaque question est affiché.</p>`+
        `<ol class="cb-exam-verdicts">${r.questionIds.map((questionId,index)=>{
          const correct=C.same(r.answers[questionId],C.questions[questionId].correct);
          return `<li class="${correct ? 'correct' : 'error'}"><span>Question ${index+1}</span><strong>${correct ? 'Vrai' : 'Faux'}</strong></li>`;
        }).join('')}</ol><div class="cb-actions"><a class="cb-btn primary" href="#exams">${icon('list-check')}Tous les examens blancs</a>${pendingCount() ? `<button class="cb-btn" data-action="sync">${icon('rotate')}Synchroniser ma note</button>` : ''}</div>`;
      return;
    }
    $('cbMain').innerHTML=heading(r.mode==='review' ? 'Bilan de la révision' : r.title,`${date(r.finishedAt)} · ${status()}`,`<a class="cb-btn" href="#progress">${icon('chart-line')}Ma progression</a>`)+
      `<div class="cb-metrics"><div class="cb-metric ${scoreTone(score)}"><strong>${score.score} / ${score.total}</strong><span>Bonnes réponses</span></div><div class="cb-metric"><strong>${score.wrong.length}</strong><span>Questions à retravailler</span></div><div class="cb-metric ${scoreTone(score)}"><strong>${Math.round(score.score/score.total*100)} %</strong><span>Réussite sur cette série</span></div><div class="cb-metric ${scoreTone(score)}"><strong>${score.passed!==null ? score.passed ? 'Réussi' : 'Non réussi' : 'Terminé'}</strong><span>${score.passed!==null ? 'Seuil de 35 / 40' : 'Entraînement par thème'}</span></div></div><div class="cb-actions">${score.wrong.length && isVerifiedSession(C.sessions[r.sessionId]) ? `<button class="cb-btn primary" data-review="${r.sessionId}">${icon('rotate-right')}Retravailler les erreurs</button>` : ''}<a class="cb-btn" href="#${r.mode==='exam' ? 'exams' : 'tests'}">${icon('list-check')}Toutes les séries</a>${pendingCount() ? `<button class="cb-btn" data-action="sync">${icon('rotate')}Synchroniser</button>` : ''}</div><div class="cb-review-list"><h2>Correction de la série</h2><p class="cb-choice-hint">Une question est fausse dès qu’une réponse attendue manque ou qu’une réponse incorrecte est sélectionnée.</p>${r.questionIds.map((id,i) => {
        const q=C.questions[id], correct=C.same(r.answers[id],q.correct);
        return `<details class="${correct ? 'correct' : 'error'}"><summary>${i+1}. ${correct ? 'Correct' : 'Faux'} · ${esc(q.prompt)}</summary><div class="cb-review-content">${hasExclusiveImage(q,q.correctionImage || q.image) ? `<figure class="cb-photo"><div class="cb-scene"><img src="${img(q.correctionImage || q.image)}" alt="${esc(q.alt)}" width="1536" height="1024" loading="lazy">${evidence(q,!q.correctionImage)}</div></figure>` : unavailableScene(q)}<div>${answerReview(q,r.answers[id] || [])}${evidenceKey(q)}<p>${esc(q.explanation)}</p>${source(q.source)}<p><button class="cb-btn cb-result-audio" data-result-audio="${q.id}">${icon('volume-high')}Écouter la correction</button></p><p><a href="#course:${q.topic}">Revoir le cours</a></p></div></div></details>`;
      }).join('')}</div>`;
  }
  function renderCourse(topicId) {
    const t=D.topics.find(t => t.id===topicId); if (!t) { location.hash='courses'; return; }
    const complete=state.courses.includes(t.id);
    $('cbMain').innerHTML=heading(t.title,t.intro,`<a class="cb-btn" href="#courses">${icon('arrow-left')}Tous les cours</a>`)+`<div class="cb-course"><aside><strong>Dans ce cours</strong>${t.sections.map((s,i) => `<a href="#course:${t.id}" data-scroll="chapter-${i}">${i+1}. ${esc(s[0])}</a>`).join('')}<p style="margin-top:20px">${complete ? `${icon('circle-check')} Cours lu` : 'Lecture en cours'}</p></aside><article><img src="${img(t.image)}" alt="${esc(t.alt)}" width="1536" height="1024">${t.sections.map((section,i) => `<section id="chapter-${i}"><h2>${i+1}. ${esc(section[0])}</h2>${section.slice(1).map(p => `<p>${esc(p)}</p>`).join('')}</section>`).join('')}<div class="cb-note"><strong>Références</strong><p>${[...new Set([t.source,...D.questions.filter(q => q.topic===t.id && !q.editorialPreview).map(q => q.source)])].map(source).join('<br>')}</p></div><div class="cb-actions" style="margin-top:24px"><button class="cb-btn ${complete ? '' : 'primary'}" data-complete-course="${t.id}" ${complete ? 'disabled' : ''}>${icon('check')}${complete ? 'Cours marqué comme lu' : 'Marquer comme lu'}</button>${themeAction(t.id,false)}</div></article></div>`;
  }
  function themeAction(topic,review) {
    const session=themeSession(topic);
    if(!session)return '';
    return `<button class="cb-btn" data-${review ? 'review' : 'start'}="${session.id}">${icon(review ? 'rotate-right' : 'list-check')}${review ? 'Réviser' : 'Tester mes connaissances'}</button>`;
  }
  function renderProgress() {
    const p=C.progress(state.records,state.courses);
    const weak=p.themes.filter(t => t.attempted && t.percent<80).sort((a,b) => a.percent-b.percent).slice(0,3);
    $('cbMain').innerHTML=heading('Ma progression',status(),`<button class="cb-btn" data-action="sync">${icon('rotate')}Actualiser</button>`)+
      `<div class="cb-metrics"><div class="cb-metric"><strong>${p.seen} / ${p.total}</strong><span>Questions rencontrées</span></div><div class="cb-metric"><strong>${p.courses.length} / ${D.topics.length}</strong><span>Cours lus</span></div><div class="cb-metric"><strong>${p.examAverage===null ? '—' : p.examAverage+' / 40'}</strong><span>Moyenne des 5 derniers examens</span></div><div class="cb-metric"><strong>${p.passedExams} / ${p.exams}</strong><span>Examens au seuil de 35 / 40</span></div></div><div class="cb-two-col"><section><h2>Résultats par thème</h2><p class="cb-choice-hint">Dernière réponse enregistrée à chaque question rencontrée.</p>${p.themes.map(t => `<div class="cb-topic-row"><span>${esc(t.title)}</span><strong>${t.percent===null ? 'Pas encore testé' : t.percent+' %'}</strong>${meter(t.correct,t.attempted,'Réussite : '+t.title)}<small>${t.attempted} / ${t.total} questions rencontrées</small><a href="#course:${t.id}">Cours</a></div>`).join('')}</section><section><h2>À retravailler</h2>${weak.length ? weak.map(t => `<div class="cb-resume"><div><strong>${esc(t.title)}</strong><p>${t.percent} % sur ${t.attempted} questions rencontrées</p></div>${themeAction(t.id,true)}</div>`).join('') : `<p class="cb-empty">${p.seen ? 'Aucun thème testé sous 80 %. Continue avec des questions et des séries variées.' : 'Tes thèmes à retravailler apparaîtront après tes premières réponses.'}</p>`}<p class="cb-note">${p.seen} questions rencontrées sur ${p.total}. Un bon résultat sur cette banque ne garantit pas la réussite à l’examen officiel.</p></section></div><section style="margin-top:36px"><h2>Dernières séances</h2>${p.recent.length ? `<div class="cb-table-scroll"><table><thead><tr><th>Date</th><th>Séance</th><th>Mode</th><th>Résultat</th><th><span class="cb-sr">Correction</span></th></tr></thead><tbody>${p.recent.map(r => `<tr><td>${date(r.finishedAt)}</td><td>${esc(r.title)}</td><td>${r.mode==='exam' ? 'Examen blanc' : r.mode==='review' ? 'Révision' : 'Entraînement'}</td><td>${C.result(r).score} / ${r.questionIds.length}</td><td><a href="#result:${r.id}">Bilan</a></td></tr>`).join('')}</tbody></table></div>` : '<p class="cb-empty">Aucune séance terminée.</p>'}</section>`;
  }
  function render(focus=true) {
    if (!ready) return;
    clearInterval(timer); clearTimeout(imageWatchdog); stopAudio();
    const [view,detail]=location.hash.replace(/^#/,'').split(':');
    document.body.classList.toggle('cb-in-session',view==='session');
    document.querySelectorAll('[data-view]').forEach(a => { const current=(['course','courses'].includes(view) ? 'themes' : view==='result' ? 'progress' : view || 'tests')===a.dataset.view; if(current) a.setAttribute('aria-current','page'); else a.removeAttribute('aria-current'); });
    if (view==='session') renderSession();
    else if (view==='result') renderResult(detail);
    else if (view==='course') renderCourse(detail);
    else if (view==='progress') {
      renderProgress();
      if(!preview && integratedCatalog && integratedTracking && readyCatalog?.renderProgress) {
        $('cbMain').innerHTML=readyCatalog.renderProgress(integratedCatalog,integratedRecords,$('cbMain').innerHTML);
      }
    }
    else renderCatalog(['courses','exams','themes'].includes(view) ? view : 'tests');
    if (focus) { $('cbMain').focus({preventScroll:true}); window.scrollTo(0,0); }
  }
  $('cbMain').addEventListener('change',e => {
    if (!e.target.matches('[name="answer"]') || !active) return;
    const selected=[...document.querySelectorAll('[name="answer"]:checked')].map(el => Number(el.value));
    if (C.select(active,active.questionIds[active.index],selected)) { persist(); updateSelection(); }
    else if (C.expired(active)) closeQuestion();
  });
  $('cbMain').addEventListener('click',e => {
    const b=e.target.closest('button,a'); if (!b) return;
    if (b.dataset.scroll) { e.preventDefault(); $(b.dataset.scroll)?.scrollIntoView({behavior:'auto'}); }
    else if (b.dataset.start) setup(b.dataset.start);
    else if (b.dataset.resume) resume(b.dataset.resume);
    else if (b.dataset.review) start(b.dataset.review,'test',true);
    else if (b.dataset.completeCourse) { state.courses=[...new Set([...state.courses,b.dataset.completeCourse])]; if(!preview) state.pendingCourses=[...new Set([...state.pendingCourses,b.dataset.completeCourse])]; persist(); render(false); void sync(); }
    else if (b.dataset.resultAudio) { state.settings.sound=true; persist(); playAudio(C.questions[b.dataset.resultAudio],'correction'); }
    else if (b.hasAttribute('data-answer') && !b.disabled && active) {
      const id=active.questionIds[active.index],value=Number(b.dataset.answer),prior=active.selected[id] || [];
      const selected=prior.includes(value) ? prior.filter(i=>i!==value) : [...prior,value];
      if(C.select(active,id,selected)){persist();updateSelection();}
      else if(C.expired(active))closeQuestion();
    }
    else if (b.dataset.action==='zoom' && !b.disabled) showImage(b);
    else if (b.dataset.action==='read-question') readQuestion();
    else if (b.dataset.action==='begin') beginAnswer();
    else if (b.dataset.action==='retry-media') render(false);
    else if (b.dataset.action==='read-correction') { state.settings.sound=true; persist(); playAudio(C.questions[active.questionIds[active.index]],'correction'); }
    else if (b.dataset.action==='submit' && !b.disabled && active && b.dataset.question===active.questionIds[active.index]) closeQuestion('submit');
    else if (b.dataset.action==='sound') {
      state.settings.sound=!state.settings.sound; persist(); narration.muted=!state.settings.sound;
      b.innerHTML=icon(state.settings.sound ? 'volume-high' : 'volume-xmark');
      b.setAttribute('aria-pressed',String(state.settings.sound));
      b.setAttribute('aria-label',state.settings.sound ? 'Couper le son' : 'Activer le son');
      b.title=state.settings.sound ? 'Couper le son' : 'Activer le son';
      if (speechFallback && !state.settings.sound) { window.speechSynthesis?.cancel(); if(active?.phase==='reading') beginAnswer(); }
    }
    else if (b.dataset.action==='next') next();
    else if (b.dataset.action==='reload') location.reload();
    else if (b.dataset.action==='sync') { if(preview) notice('Aperçu local : aucun compte élève n’est modifié.'); else void sync(); }
  });
  $('cbCancelStart').addEventListener('click',() => $('cbStartDialog').close());
  $('cbStartForm').addEventListener('change',updateSetup);
  $('cbStartForm').addEventListener('submit',e => {
    e.preventDefault();
    const mode=$('cbStartForm').querySelector('[name="sessionMode"]:checked').value;
    state.settings.mode=mode; state.settings.sound=$('cbStartSound').checked;
    $('cbStartDialog').close(); start(setupSession,mode);
  });
  $('cbCloseImage').addEventListener('click',() => $('cbImageDialog').close());
  $('cbImageDialog').addEventListener('close',() => imageTrigger?.focus());
  window.addEventListener('hashchange',() => render());
  window.addEventListener('online',() => void sync());
  window.addEventListener('pagehide',() => {clearTimeout(imageWatchdog);stopAudio();});
  window.addEventListener('storage',event => { if (!preview && ['ae_user','ae_access_token'].includes(event.key)) location.reload(); });
  async function init() {
    try {
      if (preview) {
        if(editorialReview) {
          user=await window.authSession.requireRole(['admin']);
          if(!user) {
            $('cbMain').innerHTML=heading('Accès réservé','La prévalidation du Code B est réservée à l’administration.')+'<a class="cb-btn primary" href="connexion.html?redirect='+encodeURIComponent('code-b.html?prevalidation=1'+location.hash)+'">Se connecter</a>';
            return;
          }
          import('/assets/js/issue-launcher.js?v=20261112')
            .then(({ mountIssueLauncher }) => mountIssueLauncher('admin')).catch(() => {});
          user={id:`editorial-${user.id}`};
          $('cbPreview').textContent='Prévalidation éditoriale · Essais locaux sans effet sur les comptes élèves · Contenu non publié aux élèves.';
          document.querySelector('.cb-back').href='admin-code-rousseau.html';
        } else user={id:'preview'};
        $('cbPreview').hidden=false;
        if(window.BreteuilCodePreview) {
          try {await window.BreteuilCodePreview.load(D,C,location,fetch);}
          catch {
            $('cbMain').innerHTML=heading('Chargement des séries indisponible','Les essais enregistrés sur cet appareil sont conservés.')+'<button class="cb-btn primary" data-action="reload">Réessayer</button>';
            return;
          }
        }
      }
      else {
        user=await window.authSession.requireRole(['student']);
        if (!user) { location.replace('connexion.html?redirect='+encodeURIComponent('code-b.html'+location.hash)); return; }
        import('/assets/js/issue-launcher.js?v=20261112')
          .then(({ mountIssueLauncher }) => mountIssueLauncher('student')).catch(() => {});
        if(readyCatalog) {
          try {integratedCatalog=await readyCatalog.load(fetch);}
          catch {integratedCatalog=null;}
        }
      }
      if(preview && window.BreteuilCodeMedia) {
        try {await window.BreteuilCodeMedia.load(D,C,location,fetch);}
        catch(error) {
          console.warn('Code B : chargement des visuels locaux indisponible.',error);
          $('cbPreview').textContent+=' Visuels locaux indisponibles.';
        }
      }
      refreshImageOwners();
      {
        try {await loadReviewStatus();}
        catch {
          $('cbMain').innerHTML=heading('Contrôle qualité indisponible','Le bilan éditorial ne correspond pas au catalogue chargé. Aucune séance n’a été ouverte.')+'<button class="cb-btn primary" data-action="reload">Réessayer</button>';
          return;
        }
      }
      refreshImageOwners();key=`breteuil.code-b.v${D.version}.${user.id}`; load(); ready=true; render(); void sync();
    } catch { $('cbMain').innerHTML=heading('Formation indisponible','La connexion n’a pas pu être vérifiée.')+'<a class="cb-btn primary" href="code-b.html">Réessayer</a>'; }
  }
  void init();
})();
