(function (root, factory) {
  'use strict';
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root && root.window === root) root.RousseauAnimation = api;
})(typeof globalThis === 'object' ? globalThis : this, function (root) {
  'use strict';
  const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  function problem(code, message) { const error = new Error(message); error.code = code; return error; }
  function requireValue(condition, message) { if (!condition) throw problem('INVALID_INPUT', message); }
  function callback(fn, value) { if (typeof fn === 'function') { try { fn(value); } catch (_) { /* Host callbacks cannot interrupt cleanup. */ } } }

  function normalize(frames, stages) {
    requireValue(frames && typeof frames === 'object' && !Array.isArray(frames), 'frames must be an object');
    const normalizedFrames = new Map();
    for (const id of Object.keys(frames)) {
      const item = typeof frames[id] === 'string' ? { src: frames[id] } : frames[id];
      requireValue(id.length > 0 && item && typeof item.src === 'string' && item.src.trim().length > 0, 'Each frame needs an id and src');
      requireValue(/\.png(?:[?#].*)?$/i.test(item.src), 'Frame sources must be PNG paths');
      requireValue(item.alt === undefined || typeof item.alt === 'string', 'Frame alt must be a string');
      normalizedFrames.set(id, Object.freeze({ src: item.src, alt: item.alt || '' }));
    }
    requireValue(normalizedFrames.size > 0, 'At least one frame is required');
    requireValue(stages && typeof stages === 'object' && !Array.isArray(stages), 'stages must be an object');
    const normalizedStages = new Map();
    function steps(input, timeKey, label, upperBound) {
      requireValue(Array.isArray(input) && input.length > 0, label + ' must be nonempty');
      let previous = -1;
      return input.map((step, index) => {
        requireValue(step && finite(step[timeKey]) && step[timeKey] >= 0 && step[timeKey] > previous, label + ' times must strictly increase');
        requireValue(index !== 0 || step[timeKey] === 0, label + ' must start at zero');
        requireValue(upperBound === undefined || step[timeKey] < upperBound, label + ' offsets must be inside the period');
        requireValue(typeof step.frameId === 'string' && normalizedFrames.has(step.frameId), label + ' refers to an unknown frame');
        previous = step[timeKey];
        return Object.freeze({ time: step[timeKey], frameId: step.frameId });
      });
    }
    for (const id of Object.keys(stages)) {
      const stage = stages[id];
      requireValue(id.length > 0 && stage && typeof stage === 'object', 'Each stage needs an id and object');
      const timeline = steps(stage.timeline, 'atSeconds', id + ' timeline');
      const afterAudio = stage.afterAudio === undefined ? 'freeze' : stage.afterAudio;
      requireValue(afterAudio === 'freeze' || afterAudio === 'continue', 'afterAudio must be freeze or continue');
      let tail = null;
      if (stage.repeatTail !== undefined) {
        const value = stage.repeatTail;
        requireValue(value && finite(value.fromSeconds) && value.fromSeconds >= timeline[timeline.length - 1].time, 'repeatTail must start at or after the last timeline state');
        requireValue(finite(value.periodSeconds) && value.periodSeconds > 0, 'repeatTail period must be positive');
        const tailSteps = steps(value.steps, 'offsetSeconds', id + ' repeatTail', value.periodSeconds);
        requireValue(value.fromSeconds !== timeline[timeline.length - 1].time || tailSteps[0].frameId === timeline[timeline.length - 1].frameId, 'repeatTail and timeline disagree at the boundary');
        tail = Object.freeze({ from: value.fromSeconds, period: value.periodSeconds, steps: tailSteps });
      }
      normalizedStages.set(id, Object.freeze({ timeline, tail, afterAudio }));
    }
    requireValue(normalizedStages.size > 0, 'At least one stage is required');
    return { frames: normalizedFrames, stages: normalizedStages };
  }

  function create(options) {
    requireValue(options && typeof options === 'object', 'Options required');
    const image = options.imageElement;
    requireValue(image && typeof image.addEventListener === 'function' && typeof image.removeEventListener === 'function', 'imageElement must support image events');
    const data = normalize(options.frames, options.stages);
    const clock = options.clock || (() => root.performance.now() / 1000);
    const scheduler = options.scheduler || { setTimeout: (fn, ms) => root.setTimeout(fn, ms), clearTimeout: id => root.clearTimeout(id) };
    const imageFactory = options.imageFactory || (() => new root.Image());
    const interval = options.tickMilliseconds === undefined ? 25 : options.tickMilliseconds;
    const loadTimeout = options.loadTimeoutMilliseconds === undefined ? 15000 : options.loadTimeoutMilliseconds;
    requireValue(typeof clock === 'function' && scheduler && typeof scheduler.setTimeout === 'function' && typeof scheduler.clearTimeout === 'function', 'Invalid clock/scheduler');
    requireValue(typeof imageFactory === 'function' && finite(interval) && interval > 0 && finite(loadTimeout) && loadTimeout > 0, 'Invalid loader/timing options');
    let status = 'loading', epoch = 0, disposed = false, run = null, lastError = null, currentFrame = null;
    let preloadSettled = false, cancelPreload = null;
    const loadedImages = new Map();
    const now = () => { const time = clock(); if (!finite(time)) throw problem('CLOCK_ERROR', 'Clock must return finite seconds'); return time; };
    function snapshot() { return Object.freeze({ status, stage: run ? run.id : null, frameId: currentFrame, elapsedSeconds: run ? run.elapsed : 0, clockSource: run ? run.mode : null, disposed, error: lastError ? { code: lastError.code, message: lastError.message } : null }); }
    function emit() { callback(options.onState, snapshot()); }
    function setStatus(value) { if (status !== value) { status = value; emit(); } }
    function present(value) { return !disposed && run === value && value.token === epoch; }
    function live(value) { return present(value) && !value.finished; }
    function clearTimer(value) { if (value.timer !== null) { scheduler.clearTimeout(value.timer); value.timer = null; } }
    function detachAudio(value) { for (const [type, listener] of value.audioListeners) value.audio.removeEventListener(type, listener); value.audioListeners = []; }
    function detachImage(value) { if (value.imageError) { image.removeEventListener('error', value.imageError); value.imageError = null; } }
    function cleanup(value) { if (!value) return; clearTimer(value); detachAudio(value); detachImage(value); }
    function fatal(error) { if (disposed) return; epoch++; cleanup(run); if (run) run.finished = true; lastError = error; setStatus('error'); callback(options.onError, error); }
    function selectFrame(stage, elapsed) {
      let steps = stage.timeline, time = elapsed;
      if (stage.tail && elapsed >= stage.tail.from) { steps = stage.tail.steps; time = (elapsed - stage.tail.from) % stage.tail.period; }
      let low = 0, high = steps.length;
      while (low + 1 < high) { const middle = (low + high) >>> 1; if (steps[middle].time <= time) low = middle; else high = middle; }
      return steps[low].frameId;
    }
    function render(value) {
      if (!live(value)) return;
      const frameId = selectFrame(value.stage, value.elapsed);
      if (frameId === currentFrame && value.rendered) return;
      const frame = data.frames.get(frameId);
      if (!loadedImages.has(frameId)) { fatal(problem('IMAGE_NOT_READY', 'Frame was not loaded: ' + frameId)); return; }
      detachImage(value);
      const renderToken = ++value.renderToken;
      value.imageError = () => { if (present(value) && value.renderToken === renderToken) fatal(problem('IMAGE_DISPLAY_ERROR', 'Cannot display frame: ' + frameId)); };
      image.addEventListener('error', value.imageError);
      currentFrame = frameId; value.rendered = true;
      try { image.alt = frame.alt; image.src = frame.src; } catch (_) { fatal(problem('IMAGE_DISPLAY_ERROR', 'Cannot display frame: ' + frameId)); return; }
      emit();
    }
    function audioTime(value) { const time = value.audio.currentTime; if (!finite(time) || time < 0) throw problem('AUDIO_CLOCK_ERROR', 'Invalid audio currentTime'); return time; }
    function capture(value) {
      if (value.mode === 'audio') value.elapsed = audioTime(value);
      else if (value.mode === 'monotonic') value.elapsed = value.originElapsed + Math.max(0, now() - value.originClock);
    }
    function schedule(value) {
      if (!live(value) || value.manualPaused || value.waiting || (value.mode === 'audio' && value.audio.paused) || value.timer !== null) return;
      const handle = scheduler.setTimeout(() => { if (!live(value) || value.timer !== handle) return; value.timer = null; tick(value); }, interval);
      value.timer = handle;
    }
    function tick(value) {
      if (!live(value) || value.manualPaused || value.waiting) return;
      if (value.mode === 'audio' && value.audio.paused) { setStatus('paused'); return; }
      if (value.mode === 'audio' && value.audio.readyState < 3) { value.waiting = true; clearTimer(value); setStatus('waiting'); return; }
      try { capture(value); render(value); } catch (error) { fatal(error); return; }
      if (!live(value)) return;
      if (value.mode === 'monotonic' && !value.stage.tail && value.elapsed >= value.stage.timeline[value.stage.timeline.length - 1].time) {
        value.finished = true; clearTimer(value); detachAudio(value); setStatus('ended'); return;
      }
      setStatus('playing'); schedule(value);
    }
    function ended(value) {
      if (!live(value) || value.mode !== 'audio') return;
      if (value.manualPaused) { value.pendingEnded = true; return; }
      try { value.elapsed = audioTime(value); render(value); } catch (error) { fatal(error); return; }
      if (!live(value)) return;
      clearTimer(value); detachAudio(value); value.waiting = false;
      if (value.stage.afterAudio === 'freeze') { value.mode = 'frozen'; value.finished = true; setStatus('ended'); }
      else { value.mode = 'monotonic'; value.originElapsed = value.elapsed; value.originClock = now(); tick(value); }
    }
    function bindAudio(value) {
      const listen = (type, fn) => { const listener = () => { if (!live(value) || value.mode !== 'audio') return; try { fn(); } catch (error) { fatal(error); } }; value.audioListeners.push([type, listener]); value.audio.addEventListener(type, listener); };
      const hold = waiting => { if (value.manualPaused) return; if (!value.waiting) value.elapsed = audioTime(value); render(value); if (!live(value)) return; value.waiting = waiting; clearTimer(value); setStatus(waiting ? 'waiting' : 'paused'); };
      listen('waiting', () => hold(true)); listen('stalled', () => hold(true)); listen('seeking', () => hold(true));
      listen('pause', () => hold(false));
      listen('play', () => { if (!value.manualPaused) { value.waiting = true; clearTimer(value); setStatus('waiting'); } });
      const resumeAudio = () => { if (value.manualPaused) return; value.waiting = value.audio.readyState < 3; if (value.waiting) { setStatus('waiting'); return; } tick(value); };
      listen('playing', resumeAudio); listen('seeked', resumeAudio); listen('canplay', resumeAudio);
      listen('timeupdate', () => { if (!value.manualPaused && !value.waiting) tick(value); });
      listen('ended', () => ended(value));
      listen('error', () => fatal(problem('AUDIO_ERROR', 'Narration failed')));
      listen('emptied', () => fatal(problem('AUDIO_EMPTIED', 'Narration source was cleared')));
    }

    const ready = new Promise((resolve, reject) => {
      const pending = [];
      const clean = () => { for (const item of pending) { item.image.removeEventListener('load', item.ok); item.image.removeEventListener('error', item.bad); if (item.timer !== null) scheduler.clearTimeout(item.timer); item.timer = null; } };
      const fail = (error, silent) => { if (preloadSettled) return; preloadSettled = true; clean(); if (!silent && status !== 'stopped') fatal(error); reject(error); };
      cancelPreload = () => fail(problem('DISPOSED', 'Disposed before images loaded'), true);
      let remaining = data.frames.size;
      for (const [id, frame] of data.frames) {
        if (preloadSettled) break;
        let loader;
        try { loader = imageFactory(); requireValue(loader && typeof loader.addEventListener === 'function' && typeof loader.removeEventListener === 'function', 'Invalid imageFactory result'); }
        catch (error) { fail(problem('IMAGE_LOAD_ERROR', 'Cannot create image loader: ' + error.message)); break; }
        const item = { image: loader, timer: null, done: false };
        item.bad = () => fail(problem('IMAGE_LOAD_ERROR', 'Cannot load frame: ' + id));
        item.ok = () => {
          if (preloadSettled || item.done) return;
          if (!(loader.naturalWidth > 0 && loader.naturalHeight > 0)) { item.bad(); return; }
          item.done = true; loadedImages.set(id, loader);
          loader.removeEventListener('load', item.ok); loader.removeEventListener('error', item.bad); scheduler.clearTimeout(item.timer); item.timer = null;
          if (--remaining === 0) { preloadSettled = true; clean(); if (status === 'loading') setStatus('ready'); resolve(snapshot()); }
        };
        pending.push(item); loader.addEventListener('load', item.ok); loader.addEventListener('error', item.bad);
        item.timer = scheduler.setTimeout(() => fail(problem('IMAGE_LOAD_TIMEOUT', 'Timed out loading frame: ' + id)), loadTimeout);
        try { loader.src = frame.src; if (loader.complete) item.ok(); } catch (_) { item.bad(); }
      }
    });
    // A caller may install its rejection handler later; retain the original rejecting promise.
    ready.catch(() => {});

    async function play(id, settings) {
      if (disposed) throw problem('DISPOSED', 'Player is disposed');
      if (!data.stages.has(id)) throw problem('INVALID_STAGE', 'Unknown stage: ' + id);
      const supplied = settings || {};
      const audio = own(supplied, 'audio') ? supplied.audio : (run && run.id === id && run.manualPaused ? run.audio : null);
      if (audio !== null && audio !== undefined) requireValue(typeof audio.addEventListener === 'function' && typeof audio.removeEventListener === 'function', 'audio must support media events');
      if (run && run.id === id && run.manualPaused && run.audio === (audio || null) && !run.finished) {
        run.manualPaused = false;
        if (run.mode === 'monotonic') { run.originClock = now(); run.originElapsed = run.elapsed; }
        if (run.mode === 'audio' && (run.pendingEnded || run.audio.ended)) ended(run);
        else { run.waiting = run.mode === 'audio' && !run.audio.paused && run.audio.readyState < 3; tick(run); }
        return snapshot();
      }
      const token = ++epoch; cleanup(run); run = null;
      try { await ready; } catch (error) { if (disposed || token !== epoch) return snapshot(); if (lastError !== error) fatal(error); throw error; }
      if (disposed || token !== epoch) return snapshot();
      lastError = null;
      const value = { token, id, stage: data.stages.get(id), audio: audio || null, audioListeners: [], imageError: null, renderToken: 0, rendered: false, timer: null, manualPaused: false, pendingEnded: false, waiting: false, finished: false, elapsed: 0, mode: audio ? 'audio' : 'monotonic', originClock: now(), originElapsed: 0 };
      run = value;
      try {
        if (audio) { value.elapsed = audioTime(value); value.waiting = !audio.paused && audio.readyState < 3; bindAudio(value); }
        render(value);
        if (!live(value)) return snapshot();
        if (audio && audio.ended) ended(value);
        else if (value.waiting) setStatus('waiting');
        else tick(value);
      } catch (error) { fatal(error); throw error; }
      return snapshot();
    }
    function pause() {
      if (!run || !live(run) || run.manualPaused) return snapshot();
      try { if (!run.waiting && !(run.mode === 'audio' && run.audio.paused)) capture(run); render(run); } catch (error) { fatal(error); return snapshot(); }
      if (!live(run)) return snapshot();
      run.manualPaused = true; clearTimer(run); setStatus('paused'); return snapshot();
    }
    function stop() { if (disposed) return snapshot(); epoch++; cleanup(run); run = null; setStatus('stopped'); return snapshot(); }
    function dispose() { if (disposed) return snapshot(); epoch++; cleanup(run); run = null; disposed = true; if (!preloadSettled) cancelPreload(); loadedImages.clear(); setStatus('disposed'); return snapshot(); }
    return Object.freeze({ ready, preload: () => ready, play, pause, stop, dispose, snapshot });
  }
  return Object.freeze({ create, version: '0.1.0-local-review' });
});
