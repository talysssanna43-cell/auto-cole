(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RousseauCorrectionScenes = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const finite = n => typeof n === 'number' && Number.isFinite(n);
  const range = (n, a, b) => finite(n) && n >= a && n <= b;
  const hash = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
  const ref = r => r && typeof r.path === 'string' && /^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:json|png|jpe?g)$/.test(r.path)
    && !r.path.startsWith('/') && !r.path.includes('..') && hash(r.sha256);
  const localMedia = s => typeof s === 'string'
    && /^assets\/(?:images|video)\/code-b-rousseau-local\/[A-Za-z0-9_-]+\.(?:png|webm)$/.test(s);
  const fail = code => { const error = Error(code); error.code = code; throw error; };
  const requireValue = (condition, code) => { if (!condition) fail(code); };

  function validate(data, expected) {
    requireValue(data?.schemaVersion === 1 && data.kind === 'correction-scene-timeline'
      && data.usage === 'local_only' && data.status === 'source_observed_pending_local_QA', 'SCENES_DESCRIPTOR_INVALID');
    requireValue(expected && Number.isInteger(expected.questionNumber) && range(expected.questionNumber, 1, 40)
      && data.questionNumber === expected.questionNumber && data.sourceFile === expected.sourceFile
      && typeof expected.sourceFile === 'string' && expected.sourceFile, 'SCENES_QUESTION_BINDING_INVALID');
    const native = expected.native, voice = expected.narration;
    requireValue(native && localMedia(native.src) && native.src.endsWith('.webm') && hash(native.sha256)
      && data.nativeSha256 === native.sha256 && range(native.durationSeconds, .01, 3600)
      && Number.isInteger(native.width) && native.width > 0 && Number.isInteger(native.height) && native.height > 0,
    'SCENES_NATIVE_BINDING_INVALID');
    requireValue(data.scene?.width === native.width && data.scene?.height === native.height, 'SCENES_DIMENSIONS_INVALID');
    requireValue(voice && data.narration?.src === voice.src && data.narration.sourceUrl === voice.sourceUrl
      && hash(voice.sha256) && data.narration.sha256 === voice.sha256
      && range(voice.durationSeconds, .01, 3600) && data.narration.durationSeconds === voice.durationSeconds,
    'SCENES_NARRATION_BINDING_INVALID');
    requireValue(ref(data.sourceTimeline) && ref(data.independentReview), 'SCENES_EVIDENCE_MISSING');
    requireValue(['freeze_at_end', 'clear_at_end'].includes(data.afterAudio), 'SCENES_END_STATE_INVALID');
    const assets = data.assets;
    requireValue(assets && typeof assets === 'object' && !Array.isArray(assets)
      && Object.keys(assets).length > 0 && Object.keys(assets).length <= 32, 'SCENES_ASSETS_INVALID');
    for (const [id, asset] of Object.entries(assets)) {
      requireValue(/^[a-z0-9_-]+$/.test(id) && ref(asset.independentReview), 'SCENES_ASSET_PROOF_INVALID');
      if (asset.kind === 'native_frame') {
        requireValue(asset.src === native.src && asset.sha256 === native.sha256 && ref(asset.sourceEvidence)
          && Number.isInteger(asset.frameIndex) && asset.frameIndex >= 0
          && range(asset.ptsSeconds, 0, native.durationSeconds - .000001), 'SCENES_FRAME_BINDING_INVALID');
      } else if (asset.kind === 'original_image') {
        const allowed = expected.images?.[id];
        requireValue(allowed && localMedia(asset.src) && asset.src.endsWith('.png')
          && asset.src === allowed.src && hash(asset.sha256) && asset.sha256 === allowed.sha256
          && Number.isInteger(asset.width) && asset.width > 0 && asset.width === allowed.width
          && Number.isInteger(asset.height) && asset.height > 0 && asset.height === allowed.height
          && ref(asset.production), 'SCENES_IMAGE_BINDING_INVALID');
      } else fail('SCENES_ASSET_KIND_INVALID');
    }
    const used = new Set(), ids = new Set(), duration = voice.durationSeconds;
    const interval = (item, colorPanel = false) => {
      requireValue(item && typeof item.id === 'string' && /^[a-z0-9_-]+$/.test(item.id) && !ids.has(item.id), 'SCENES_ITEM_ID_INVALID');
      ids.add(item.id);
      if (!colorPanel) { requireValue(Object.hasOwn(assets, item.assetId), 'SCENES_ITEM_ASSET_INVALID'); used.add(item.assetId); }
      else requireValue(item.kind === 'color_panel' && /^#[a-f0-9]{6}$/i.test(item.color), 'SCENES_COLOR_PANEL_INVALID');
      requireValue(range(item.fromSeconds, 0, duration) && range(item.toSeconds, 0, duration)
        && item.toSeconds > item.fromSeconds, 'SCENES_ITEM_TIME_INVALID');
      requireValue(ref(item.beforeCapture) && ref(item.afterCapture)
        && range(item.startBoundary?.lower, 0, duration)
        && range(item.startBoundary?.upper, item.startBoundary.lower, duration)
        && range(item.fromSeconds, item.startBoundary.lower, item.startBoundary.upper), 'SCENES_ITEM_EVIDENCE_INVALID');
    };
    requireValue(Array.isArray(data.scenes) && data.scenes.length > 0 && data.scenes.length <= 16, 'SCENES_TIMELINE_INVALID');
    let end = 0;
    for (const scene of data.scenes) {
      interval(scene);
      requireValue(scene.fromSeconds === end && ['contain', 'cover'].includes(scene.fit)
        && /^#[a-f0-9]{6}$/i.test(scene.backgroundColor), 'SCENES_COVERAGE_INVALID');
      end = scene.toSeconds;
    }
    requireValue(end === duration, 'SCENES_COVERAGE_INVALID');
    requireValue(Array.isArray(data.layers) && data.layers.length <= 32, 'SCENES_LAYERS_INVALID');
    for (const layer of data.layers) {
      const colorPanel = layer.kind === 'color_panel'; interval(layer, colorPanel);
      requireValue((colorPanel || assets[layer.assetId].kind === 'original_image') && range(layer.x, 0, 1) && range(layer.y, 0, 1)
        && range(layer.width, .001, 1 - layer.x) && range(layer.height, .001, 1 - layer.y)
        && range(layer.opacity, .01, 1), 'SCENES_LAYER_BOUNDS_INVALID');
    }
    requireValue(used.size === Object.keys(assets).length, 'SCENES_UNUSED_ASSET');
    return data;
  }

  function create({container, audio, descriptor, expected, isCurrent = () => true, scheduler,
    createElement, onState = () => {}, onError = () => {}}) {
    validate(descriptor, expected);
    descriptor = JSON.parse(JSON.stringify(descriptor)); expected = JSON.parse(JSON.stringify(expected));
    requireValue(container?.ownerDocument && audio?.addEventListener, 'SCENES_ELEMENTS_MISSING');
    const doc = container.ownerDocument, view = doc.defaultView;
    createElement ||= tag => doc.createElement(tag);
    scheduler ||= {request: fn => view.requestAnimationFrame(fn), cancel: id => view.cancelAnimationFrame(id),
      timeout: (fn, ms) => view.setTimeout(fn, ms), clearTimeout: id => view.clearTimeout(id)};
    requireValue(['request', 'cancel', 'timeout', 'clearTimeout'].every(k => typeof scheduler[k] === 'function'), 'SCENES_SCHEDULER_INVALID');
    const pool = doc.createElement('div'), cover = doc.createElement('div');
    pool.setAttribute('data-correction-scenes', '');
    Object.assign(pool.style, {position:'absolute', inset:'0', overflow:'hidden', zIndex:'0'});
    Object.assign(cover.style, {position:'absolute', inset:'0', background:'#111111', color:'#ffffff', zIndex:'100',
      display:'flex', alignItems:'center', justifyContent:'center'});
    cover.textContent = 'Chargement de la situation commentée…'; cover.setAttribute('role', 'status');
    if (!container.style.position) container.style.position = 'relative';
    container.style.aspectRatio = `${descriptor.scene.width}/${descriptor.scene.height}`;
    container.append(pool, cover);
    let disposed = false, failed = false, prepared = false, metadataReady = false, seeking = false, ended = false;
    let pending = descriptor.scenes.length + descriptor.layers.length, frameRequest = null, watchdog = null, lastState = null, settle;
    const ready = new Promise(resolve => { settle = resolve; }), cleanup = [], videos = [], presentations = [];
    const connected = () => container.isConnected && audio.isConnected;
    const live = () => !disposed && !failed && isCurrent() && connected();
    const matches = (element, src) => {
      const actual = element.currentSrc || element.getAttribute('src');
      try { return new URL(actual, doc.baseURI).href === new URL(src, doc.baseURI).href; } catch { return actual === src; }
    };
    const durationMatches = () => finite(audio.duration) && Math.abs(audio.duration - expected.narration.durationSeconds) <= .05;
    const stopFrame = () => { if (frameRequest !== null) scheduler.cancel(frameRequest); frameRequest = null; };
    const setCover = visible => { cover.hidden = !visible; cover.style.display = visible ? 'flex' : 'none'; };
    const hide = () => { for (const p of presentations) { p.node.hidden = true; p.node.style.display = 'none'; } };
    const clear = () => {
      stopFrame(); if (watchdog !== null) scheduler.clearTimeout(watchdog); watchdog = null;
      for (const fn of cleanup.splice(0)) fn();
    };
    const error = code => {
      if (disposed || failed) return;
      const notify = isCurrent() && connected();
      failed = true; clear(); hide(); settle(false);
      if (notify) { setCover(true); cover.textContent = 'Situation indisponible.'; audio.pause(); onError({code}); }
      else { pool.remove(); cover.remove(); }
    };
    const listen = (node, event, handler) => {
      const guarded = (...args) => { if (!disposed && !failed) { if (!isCurrent() || !connected()) error('SCENES_STALE_PRESENTATION'); else handler(...args); } };
      node.addEventListener(event, guarded); cleanup.push(() => node.removeEventListener(event, guarded));
    };
    const position = () => {
      requireValue(matches(audio, expected.narration.src) && durationMatches(), 'SCENES_AUDIO_CHANGED');
      requireValue(range(audio.currentTime, 0, expected.narration.durationSeconds + .05), 'SCENES_AUDIO_POSITION_INVALID');
      // timeupdate/pause can reach duration before the ended event. Keep the final scene valid,
      // while applying clear_at_end only after the genuine ended event has been checked.
      return ended || audio.currentTime >= expected.narration.durationSeconds
        ? Math.max(0, expected.narration.durationSeconds - .000001) : audio.currentTime;
    };
    const render = () => {
      if (!live()) { error('SCENES_STALE_PRESENTATION'); return false; }
      // Do not remove preparing videos from layout: their decoded-frame callback still has to arrive.
      if (!prepared || !metadataReady) { setCover(true); return false; }
      if (seeking) { hide(); setCover(true); return false; }
      let time; try { time = position(); } catch (failure) { error(failure.code); return false; }
      if (ended && descriptor.afterAudio === 'clear_at_end') { hide(); setCover(false); return true; }
      const scene = descriptor.scenes.find(p => p.fromSeconds <= time && time < p.toSeconds);
      if (!scene) { error('SCENES_POSITION_WITHOUT_SCENE'); return false; }
      const layers = descriptor.layers.filter(p => p.fromSeconds <= time && time < p.toSeconds);
      const visible = new Set([scene.id, ...layers.map(p => p.id)]);
      for (const p of presentations) { const shown = visible.has(p.item.id); p.node.hidden = !shown; p.node.style.display = shown ? 'block' : 'none'; }
      pool.style.background = scene.backgroundColor;
      const state = [scene.id, ...layers.map(p => p.id)].join(',');
      if (state !== lastState) { lastState = state; onState({audioTimeSeconds:audio.currentTime, sceneId:scene.id,
        layerIds:layers.map(p=>p.id), sourceObservedOnly:true, afterAudio:ended}); }
      setCover(false); return true;
    };
    const tick = () => { frameRequest = null; render(); if (live() && !audio.paused && !ended && !seeking) frameRequest = scheduler.request(tick); };
    const startFrame = () => { if (frameRequest === null && live() && prepared && metadataReady && !audio.paused && !ended && !seeking) frameRequest = scheduler.request(tick); };
    const maybeReady = () => {
      if (!live()) { error('SCENES_STALE_PRESENTATION'); return; }
      if (pending || !metadataReady) return;
      prepared = true;
      if (!render()) return;
      if (watchdog !== null) scheduler.clearTimeout(watchdog); watchdog = null;
      settle(true); startFrame();
    };
    const prepare = (item, layer) => {
      const colorPanel = layer && item.kind === 'color_panel';
      const asset = colorPanel ? null : descriptor.assets[item.assetId], native = asset?.kind === 'native_frame';
      const node = createElement(colorPanel ? 'div' : native ? 'video' : 'img'); node.setAttribute('data-correction-presentation', item.id);
      node.setAttribute('data-correction-asset', colorPanel ? 'color-panel' : item.assetId);
      Object.assign(node.style, {position:'absolute', inset:layer?'auto':'0', width:layer?`${item.width*100}%`:'100%',
        height:layer?`${item.height*100}%`:'100%', objectFit:layer?'contain':item.fit, margin:'0', zIndex:layer?'1':'0'});
      if (layer) Object.assign(node.style, {left:`${item.x*100}%`, top:`${item.y*100}%`, opacity:String(item.opacity)});
      // Media stays in layout behind the opaque cover until all instances are decoded and R is bound.
      node.hidden = false; pool.append(node); presentations.push({item,node});
      let done = false;
      const complete = () => { if (done || !live()) return; done = true; pending--; maybeReady(); };
      listen(node, 'error', () => error('SCENES_ASSET_ERROR'));
      if (colorPanel) { node.style.background = item.color; complete(); return; }
      if (!native) {
        node.alt = 'Illustration de la correction'; node.decoding = 'async';
        const loaded = () => {
          if (!matches(node, asset.src) || node.naturalWidth !== asset.width || node.naturalHeight !== asset.height) { error('SCENES_IMAGE_DIMENSIONS_INVALID'); return; }
          try { Promise.resolve(typeof node.decode === 'function' ? node.decode() : undefined).then(() => {
            if (!disposed && !failed) { if (live()) complete(); else error('SCENES_STALE_PRESENTATION'); }
          }, () => error('SCENES_IMAGE_DECODE_FAILED')); } catch { error('SCENES_IMAGE_DECODE_FAILED'); }
        };
        listen(node,'load',loaded); node.setAttribute('src',asset.src);
        if (node.complete && node.naturalWidth) loaded();
        return;
      }
      videos.push(node); node.preload = 'auto'; node.muted = true; node.playsInline = true; node.controls = false;
      let metadataSeen = false, seekDone = false, frameSeen = false, presentedTime = null, request = null;
      const binding = () => matches(node, expected.native.src) && finite(node.duration)
        && Math.abs(node.duration - expected.native.durationSeconds) <= .05
        && node.videoWidth === expected.native.width && node.videoHeight === expected.native.height;
      const cancel = () => { if (request !== null) node.cancelVideoFrameCallback?.(request); request = null; };
      cleanup.push(cancel);
      const finish = () => { if (!done && metadataSeen && seekDone && frameSeen && !node.seeking && node.readyState >= 2) {
        if (!binding() || node.paused !== true) { error('SCENES_NATIVE_STATE_INVALID'); return; }
        node.dataset.presentedMediaTime = String(presentedTime);
        node.dataset.expectedFrameTime = String(asset.ptsSeconds); complete();
      } };
      const frame = (_now, info) => {
        request = null; if (!live() || done) return;
        // Readiness must describe the most recently presented frame, rather than
        // a correct frame seen earlier while the seek was still pending.
        frameSeen = false; presentedTime = null;
        if (finite(info?.mediaTime) && Math.abs(info.mediaTime - asset.ptsSeconds) <= .001
          && info.width === expected.native.width && info.height === expected.native.height) {
          frameSeen = true; presentedTime = info.mediaTime;
        }
        finish();
        if (!done && live()) request = node.requestVideoFrameCallback(frame);
      };
      const metadata = () => {
        if (!binding()) { error('SCENES_NATIVE_BINDING_INVALID'); return; }
        if (metadataSeen) return;
        metadataSeen = true;
        if (typeof node.requestVideoFrameCallback !== 'function' || typeof node.cancelVideoFrameCallback !== 'function') { error('SCENES_FRAME_OBSERVATION_UNAVAILABLE'); return; }
        node.pause(); request = node.requestVideoFrameCallback(frame);
        if (asset.ptsSeconds === 0 && !node.seeking) seekDone = true;
        else try { node.currentTime = Math.min(asset.ptsSeconds + .0005, expected.native.durationSeconds - .0001); }
        catch { error('SCENES_SEEK_FAILED'); }
      };
      listen(node,'loadedmetadata',metadata);
      listen(node,'durationchange',() => { if (metadataSeen && !binding()) error('SCENES_NATIVE_BINDING_INVALID'); });
      listen(node,'loadeddata',finish);
      listen(node,'seeked',() => { if (done) { error('SCENES_NATIVE_MOVED_AFTER_PRELOAD'); return; } seekDone = true; finish(); });
      listen(node,'seeking',() => { if (done) error('SCENES_NATIVE_MOVED_AFTER_PRELOAD'); });
      listen(node,'playing',() => error('SCENES_NATIVE_PLAYBACK_FORBIDDEN'));
      listen(node,'emptied',() => error('SCENES_NATIVE_EMPTIED'));
      node.setAttribute('src',asset.src);
      if (node.readyState >= 1) metadata();
    };
    const metadata = () => {
      if (!matches(audio,expected.narration.src) || !durationMatches()) { error('SCENES_AUDIO_BINDING_INVALID'); return; }
      metadataReady = true; maybeReady();
    };
    watchdog = scheduler.timeout(() => error('SCENES_PRELOAD_TIMEOUT'),30000);
    listen(audio,'loadedmetadata',metadata);
    listen(audio,'durationchange',() => { if (metadataReady && !durationMatches()) error('SCENES_AUDIO_DURATION_CHANGED'); });
    listen(audio,'playing',() => { ended = false; render(); startFrame(); });
    listen(audio,'timeupdate',render);
    listen(audio,'pause',() => { stopFrame(); render(); });
    listen(audio,'seeking',() => { seeking = true; stopFrame(); if (prepared) hide(); setCover(true); });
    listen(audio,'seeked',() => { seeking = false; ended = false; maybeReady(); startFrame(); });
    listen(audio,'ended',() => {
      if (!audio.ended || !durationMatches() || audio.currentTime < audio.duration - .05) { error('SCENES_PREMATURE_AUDIO_END'); return; }
      ended = true; stopFrame(); render();
    });
    listen(audio,'error',() => error('SCENES_AUDIO_ERROR'));
    listen(audio,'emptied',() => error('SCENES_AUDIO_EMPTIED'));
    if (!live()) error('SCENES_STALE_PRESENTATION');
    else {
      for (const item of descriptor.scenes) { if (!failed) prepare(item,false); }
      for (const item of descriptor.layers) { if (!failed) prepare(item,true); }
      if (audio.error) error('SCENES_AUDIO_ERROR'); else if (audio.readyState >= 1) metadata(); else audio.preload = 'metadata';
    }
    return {ready, isAvailable: () => live() && prepared && metadataReady && !seeking,
      dispose() { if (disposed) return; disposed = true; clear(); hide();
        for (const video of videos) { video.pause(); video.removeAttribute('src'); try { video.load(); } catch {} }
        pool.remove(); cover.remove(); settle(false);
      }};
  }
  return {validate, create};
});
