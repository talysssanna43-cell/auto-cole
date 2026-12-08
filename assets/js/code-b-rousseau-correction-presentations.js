(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RousseauCorrectionPresentations = api;
})(globalThis, function () {
  'use strict';
  const nativeFeedback = new Set(); // All 40 standalone routes, including R9/R14/R35, are mounted by this bridge.
  const validLocalPath = value => typeof value === 'string' && !value.includes('%') && !/[?#\\]/.test(value) && !value.includes('..')
    && ['/outputs/rousseau-authorized-20261004/','/site-source/assets/','/assets/'].some(prefix => value.startsWith(prefix));
  // Exact S18 correction routes, in the reviewed question order.
  const s18CorrectionRoutes = Object.freeze([
    "candidate-s18-correction40-assembly-independent-20261127/apercu-correction-01.html",
    "candidate-s18-r02-narrated-proof-v2-independent-20261126/apercu-correction-02.html",
    "candidate-s18-r03-narrated-proof-independent-20261126/apercu-correction-03.html",
    "candidate-s18-r04-narrated-proof-independent-20261126/apercu-correction-04.html",
    "candidate-s18-correction40-assembly-independent-20261127/apercu-correction-05.html",
    "candidate-s18-r06-narrated-root-20261126/apercu-correction-06.html",
    "candidate-s18-q07-r07-states-root-20261126/apercu-correction-07.html",
    "candidate-s18-r08-narrated-root-20261126/apercu-correction-08.html",
    "candidate-s18-r09-narrated-v2-root-20261126/apercu-correction-09.html",
    "candidate-s18-r10-narrated-root-20261126/apercu-correction-10.html",
    "candidate-s18-r11-narrated-proof-independent-20261126/apercu-correction-11.html",
    "candidate-s18-r12-narrated-root-20261126/apercu-correction-12.html",
    "candidate-s18-r13-narrated-proof-independent-20261126/apercu-correction-13.html",
    "candidate-s18-r14-narrated-proof-v2-independent-20261126/apercu-correction-14.html",
    "candidate-s18-r15-narrated-proof-v2-independent-20261126/apercu-correction-15.html",
    "candidate-s18-r16-narrated-proof-independent-20261126/apercu-correction-16.html",
    "candidate-s18-r17-narrated-proof-v2-independent-20261126/apercu-correction-17.html",
    "candidate-s18-r18-narrated-proof-independent-20261126/apercu-correction-18.html",
    "candidate-s18-r19-narrated-root-20261126/apercu-correction-19.html",
    "candidate-s18-r20-narrated-proof-independent-20261126/apercu-correction-20.html",
    "candidate-s18-r21-narrated-proof-independent-20261126/apercu-correction-21.html",
    "candidate-s18-r22-narrated-proof-v2-independent-20261126/apercu-correction-22.html",
    "candidate-s18-r23-narrated-root-20261126/apercu-correction-23.html",
    "candidate-s18-r24-narrated-proof-independent-20261126/apercu-correction-24.html",
    "candidate-s18-r25-narrated-root-20261126/apercu-correction-25.html",
    "candidate-s18-r26-narrated-proof-v3-independent-20261126/apercu-correction-26.html",
    "candidate-s18-r27-narrated-proof-independent-20261126/apercu-correction-27.html",
    "candidate-s18-r28-narrated-root-20261126/apercu-correction-28.html",
    "candidate-s18-r29-narrated-proof-independent-20261126/apercu-correction-29.html",
    "candidate-s18-r30-narrated-proof-v2-independent-20261126/apercu-correction-30.html",
    "candidate-s18-r31-narrated-root-20261126/apercu-correction-31.html",
    "candidate-s18-r32-narrated-proof-independent-20261126/apercu-correction-32.html",
    "candidate-s18-r33-narrated-proof-independent-20261126/apercu-correction-33.html",
    "candidate-s18-r34-narrated-illustrated-v4-independent-20261126/apercu-correction-34.html",
    "candidate-s18-r35-narrated-root-20261126/apercu-correction-35.html",
    "candidate-s18-r36-narrated-root-20261126/apercu-correction-36.html",
    "candidate-s18-r37-narrated-root-20261126/apercu-correction-37.html",
    "candidate-s18-r38-narrated-root-20261126/apercu-correction-38-v2.html",
    "candidate-s18-r39-narrated-root-20261126/apercu-correction-39-v2.html",
    "candidate-s18-r40-narrated-root-20261126/apercu-correction-40-v2.html",
  ]);
  // SHA-256 of the sorted runtime URLs in the reviewed preparatory manifest.
  const s18ResourceUrlsSha256 = "acc0d07a4181d560c1daa762b0876e660284348ec22f247888858cc095f1b09a";
  async function hexDigest(window, bytes) {
    return [...new Uint8Array(await window.crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2,'0')).join('');
  }
  async function s18ResourcePins(manifest, window, localPrefix) {
    const pins = new Map();
    for (const resource of manifest.resources) {
      const url = resource?.url;
      if (!validLocalPath(url) || !url.startsWith(localPrefix) || pins.has(url)
        || !/^[a-f0-9]{64}$/.test(resource.sha256)) throw Error('CORRECTION_RESOURCE_REFUSED');
      pins.set(url, resource.sha256);
    }
    const urls = JSON.stringify([...pins.keys()].sort());
    if (await hexDigest(window, new TextEncoder().encode(urls)) !== s18ResourceUrlsSha256)
      throw Error('CORRECTION_RESOURCE_REFUSED');
    return pins;
  }
  function s18EntryAllowed(entry, localPrefix, pins) {
    return entry.series === 18 && entry.entryPoint === s18CorrectionRoutes[entry.question - 1]
      && pins.get(localPrefix + entry.entryPoint) === entry.sha256
      && Array.isArray(entry.audioPaths) && entry.audioPaths.length === 1
      && entry.audioPaths.every(url => validLocalPath(url) && url.startsWith(localPrefix)
        && url.endsWith('.mp3') && pins.get(url) === entry.voice?.sha256);
  }
  async function bind({manifest, window, document, hostname}) {
    if (!['localhost','127.0.0.1','[::1]'].includes(hostname)
      || ![16,17,18].includes(manifest?.series) || manifest.schemaVersion !== 1
      || manifest.accepted.map(item => item.question).join(',') !== manifest.acceptedQuestions.join(',')
      || new Set(manifest.acceptedQuestions).size !== manifest.acceptedQuestions.length
      || !manifest.acceptedQuestions.every(number => Number.isInteger(number) && number >= 1 && number <= 40)
      || manifest.items.length !== 40 || manifest.trainingEnabled !== false || manifest.publication !== false
      || manifest.acceptedQuestions.join(',') !== Array.from({length:40},(_,i)=>i+1).join(','))
      throw Error('CORRECTION_MANIFEST_INCOMPATIBLE');
    const entries = new Map(manifest.accepted.map(item => [item.question, item]));
    const localPrefix = '/outputs/rousseau-authorized-20261004/';
    const s18Pins = manifest.series === 18 ? await s18ResourcePins(manifest, window, localPrefix) : null;
    for (const entry of entries.values()) {
      const entryPath = manifest.series === 16 ? /^([a-z0-9-]+\/)?s16-[a-z0-9-]+\.html$/ : /^[a-z0-9-]+\/(?:apercu-correction-q(?:0[1-9]|[1-3][0-9]|40)(?:-v[0-9]+)?|s17-r09)\.html$/;
      const allowedEntry = s18Pins ? s18EntryAllowed(entry, localPrefix, s18Pins) : entryPath.test(entry.entryPoint);
      if (!allowedEntry
        || !/^[a-f0-9]{64}$/.test(entry.voice.sha256)
        || !entry.audioPaths.every(value => value.startsWith('/') && !value.includes('..')))
        throw Error('CORRECTION_ENTRY_INCOMPATIBLE');
    }
    // Freeze the actual scripts/styles/HTML embedded by the accepted presentations.
    for (const resource of manifest.resources) {
      if (!validLocalPath(resource.url)) throw Error('CORRECTION_RESOURCE_REFUSED');
      const response = await window.fetch(resource.url, {credentials:'omit', redirect:'error', cache:'no-store'});
      if (!response.ok) throw Error('CORRECTION_RESOURCE_UNAVAILABLE');
      const bytes = await response.arrayBuffer();
      const hash = await hexDigest(window, bytes);
      if (hash !== resource.sha256) throw Error('CORRECTION_RESOURCE_CHANGED');
    }
    const has = number => entries.has(number);
    const feedback = number => has(number) && !nativeFeedback.has(number);
    function mount({question, container, isCurrent}) {
      const entry = entries.get(question?.sourceQuestion?.number);
      const voice = question?.sourceQuestion?.localNarrationAssets?.R;
      if (!entry || !container || !isCurrent() || voice?.sha256 !== entry.voice.sha256
        || voice.src !== entry.voice.src || voice.durationSeconds !== entry.voice.durationSeconds
        || question.sourceQuestion.correct.join(',') !== entry.correct.join(','))
        throw Error('CORRECTION_QUESTION_INCOMPATIBLE');
      const frame = document.createElement('iframe');
      frame.title = 'Explication de la question ' + entry.question;
      frame.setAttribute('allow','autoplay');
      frame.setAttribute('referrerpolicy','no-referrer');
      frame.className = 'integrated-correction-frame';
      const status = document.createElement('p');
      status.setAttribute('role','status');
      status.textContent = 'Chargement de l’explication…';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.textContent = 'Relancer l’explication';
      retry.hidden = true;
      let closed = false, observer, resize, deadline, started = false, child, errorShown = false;
      const current = () => !closed && isCurrent() && container.isConnected;
      const listeners = [];
      function listen(target, event, callback, options) {
        target.addEventListener(event,callback,options);
        listeners.push(() => target.removeEventListener(event,callback,options));
      }
      function silence() {
        for (const media of child?.querySelectorAll('audio,video') || []) media.pause();
      }
      function fail(message) {
        if (!current()) return;
        errorShown = true;
        window.clearTimeout(deadline);
        silence();
        status.textContent = message;
        retry.hidden = false;
      }
      function resized() {
        if (!current() || !child) return;
        // documentElement.scrollHeight includes the iframe viewport; measuring
        // it here would grow the frame again on each caption mutation.
        const body = child.body;
        const height = Math.max(body?.getBoundingClientRect?.().height || 0, body?.scrollHeight || 0);
        if (height > 0) {
          const next = Math.min(4000,Math.ceil(height) + 16) + 'px';
          if (frame.style.height !== next) frame.style.height = next;
        }
      }
      function checkPlaying(event) {
        if (!current() || event.target.tagName !== 'AUDIO') return;
        const media = event.target;
        const file = new URL(media.currentSrc || media.src, child.baseURI).pathname;
        if (!entry.audioPaths.includes(file)) {
          media.pause();
          fail('Cette piste ne correspond pas à la correction.');
          return;
        }
        errorShown = false;
        window.clearTimeout(deadline);
        status.textContent = 'Lecture de l’explication source.';
        retry.hidden = true;
      }
      function launch(force = false) {
        if (!current() || !child || errorShown && !force || started && !force) return;
        // Q35's original preview also has QUESTION/debug controls. They are not
        // part of the correction route and cannot launch a second presentation.
        for (const selector of entry.hide || []) for (const node of child.querySelectorAll(selector)) {
          if (!node.hidden) node.hidden = true;
          if ('disabled' in node && !node.disabled) node.disabled = true;
        }
        const button = entry.start ? child.querySelector(entry.start) : null;
        const audio = child.querySelector(entry.audio);
        if (entry.start ? !button || button.disabled : !audio?.getAttribute('src')) return;
        // Direct players install a loadedmetadata handler which writes their
        // ready status. Starting before that event lets it overwrite "playing".
        // Button-driven sequences own their metadata order and remain intact.
        if (!button && (!(audio.readyState >= 1) || audio.error)) return;
        started = true;
        errorShown = false;
        if (button) button.click();
        else {
          audio.currentTime = 0;
          Promise.resolve(audio.play()).catch(() => fail('Lancez l’explication avec son lecteur audio.'));
        }
        resized();
      }
      listen(frame,'load', () => {
        if (!current()) return;
        child = frame.contentDocument;
        if (!child?.body) { fail('L’explication ne peut pas être chargée.'); return; }
        // A retired frame may still resolve an old metadata/play promise. Keep
        // its own media prototype closed after disposal, even after listeners
        // are removed. This does not alter the parent or other presentations.
        const media = child.defaultView?.HTMLMediaElement?.prototype;
        if (typeof media?.play === 'function') {
          const nativePlay = media.play;
          media.play = function (...args) {
            if (!current()) { this.pause(); return Promise.reject(Error('CORRECTION_RETIRED')); }
            return nativePlay.apply(this,args);
          };
        }
        listen(child,'playing',checkPlaying,true);
        for (const event of ['loadedmetadata','canplay']) listen(child,event, () => {
          // Finish the child's own metadata listeners before starting audio.
          void Promise.resolve().then(() => launch());
        },true);
        function syncMediaStatus(event) {
          if (!current() || event.target.tagName !== 'AUDIO' || errorShown) return;
          const audio = event.target;
          const file = new URL(audio.currentSrc || audio.src, child.baseURI).pathname;
          if (!entry.audioPaths.includes(file) || audio.error) return;
          status.textContent = audio.ended ? 'Explication terminée. Vous pouvez la réécouter.'
            : audio.paused ? 'Explication en pause.' : 'Lecture de l’explication source.';
        }
        for (const event of ['ended','pause','seeked']) listen(child,event,syncMediaStatus,true);
        listen(child,'error',event => {
          if (['AUDIO','VIDEO'].includes(event.target.tagName)) fail('Un média de l’explication est indisponible. Relancez sa lecture.');
        },true);
        observer = new window.MutationObserver(() => { launch(); resized(); });
        observer.observe(child.body,{childList:true,subtree:true,attributes:true});
        if (window.ResizeObserver) { resize = new window.ResizeObserver(resized); resize.observe(child.body); }
        launch(); resized();
      });
      function armTimeout() {
        window.clearTimeout(deadline);
        deadline = window.setTimeout(() => { if (!started) fail('L’explication attend une relance de lecture.'); },30000);
      }
      listen(retry,'click', () => {
        started = false; errorShown = false; retry.hidden = true;
        status.textContent = 'Chargement de l’explication…';
        armTimeout();
        const audio = child?.querySelector(entry.audio);
        if (!entry.start && audio?.error) audio.load?.();
        launch(true);
      });
      listen(window,'pagehide',dispose);
      armTimeout();
      frame.src = localPrefix + entry.entryPoint;
      container.replaceChildren(frame,status,retry);
      function dispose() {
        if (closed) return;
        closed = true;
        window.clearTimeout(deadline);
        observer?.disconnect(); resize?.disconnect();
        silence();
        for (const remove of listeners) remove();
        frame.remove(); status.remove(); retry.remove();
      }
      return {dispose};
    }
    return {has, feedback, mount, status(number) { return manifest.items.find(item => item.question === number)?.status || 'unclassified'; }};
  }
  // Load the frozen local presentations without changing training/authentication flags.
  async function load({bindings = [], sessions = [], window, document, hostname}) {
    const questions = new WeakMap(), ready = new WeakSet();
    if (!['localhost','127.0.0.1','[::1]'].includes(hostname)) throw Error('LOCAL_CORRECTIONS_ONLY');
    if (!Array.isArray(bindings) || new Set(bindings.map(b => b.sessionId)).size !== bindings.length) throw Error('CORRECTION_BINDINGS_INCOMPATIBLE');
    for (const binding of bindings) {
      const session = sessions.find(s => s.id === binding.sessionId);
      if (!session || session.kind !== 'training-series' || session.prepared === true || session.requiresCorrectionPresentations !== true
        || binding.usage !== 'local_only' || binding.feedbackMode !== 'iframe' || binding.sourceHash !== session.sourceHash
        || binding.sessionId !== 'series-' + binding.series || session.questions.length !== 40
        || !validLocalPath(binding.manifest?.url) || !/^[a-f0-9]{64}$/.test(binding.manifest?.sha256 || '')) throw Error('CORRECTION_SESSION_INCOMPATIBLE');
      const response = await window.fetch(binding.manifest.url, {credentials:'omit', redirect:'error', cache:'no-store'});
      if (!response.ok) throw Error('CORRECTION_MANIFEST_UNAVAILABLE');
      const bytes = await response.arrayBuffer();
      const hash = [...new Uint8Array(await window.crypto.subtle.digest('SHA-256',bytes))].map(n => n.toString(16).padStart(2,'0')).join('');
      if (hash !== binding.manifest.sha256) throw Error('CORRECTION_MANIFEST_CHANGED');
      const manifest = JSON.parse(new TextDecoder().decode(bytes));
      if (manifest.series !== binding.series) throw Error('CORRECTION_SERIES_INCOMPATIBLE');
      const api = await bind({manifest, window, document, hostname});
      for (const [i,question] of session.questions.entries()) {
        const entry = manifest.accepted[i], token = question.correctionPresentation, voice = question.sourceQuestion?.localNarrationAssets?.R;
        if (question.sessionId !== session.id || question.sourceQuestion?.number !== i + 1
          || token?.sessionId !== session.id || token.question !== entry.question || token.manifestSha256 !== binding.manifest.sha256
          || token.entryPoint !== entry.entryPoint || token.voiceSha256 !== entry.voice.sha256
          || !voice || ['src','sha256','sourceUrl','durationSeconds'].some(k => voice[k] !== entry.voice[k])
          || question.sourceQuestion.correct.join(',') !== entry.correct.join(',')) throw Error('CORRECTION_QUESTION_INCOMPATIBLE');
        questions.set(question,api);
      }
      ready.add(session);
    }
    return {
      isReady: session => ready.has(session),
      has: question => Boolean(question && questions.has(question)),
      mount(options) {
        const api = questions.get(options.question);
        if (!api) throw Error('CORRECTION_QUESTION_UNBOUND');
        return api.mount(options);
      }
    };
  }

  return {bind,load};
});
