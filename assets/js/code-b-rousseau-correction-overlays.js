(function (root, factory) {
  'use strict';
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.RousseauNativeCorrectionOverlays = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  const finite = value => typeof value === 'number' && Number.isFinite(value);
  const number = (value, min, max) => finite(value) && value >= min && value <= max;
  const reference = value => value && typeof value.path === 'string'
    && /^[A-Za-z0-9_/-]+\.(?:json|png|jpe?g)$/.test(value.path) && !value.path.startsWith('/')
    && !value.path.includes('..') && hash(value.sha256);
  const fail = code => { const error = Error(code); error.code = code; throw error; };
  const requireValue = (condition, code) => { if (!condition) fail(code); };

  function validPolygon(points) {
    if (!Array.isArray(points) || points.length < 3 || points.length > 32
      || !points.every(point => Array.isArray(point) && point.length === 2
        && point.every(value => number(value, 0, 1)))) return false;
    if (new Set(points.map(point => point.join(','))).size !== points.length) return false;
    const cross = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const onSegment = (a, b, c) => Math.abs(cross(a, b, c)) <= 1e-10
      && c[0] >= Math.min(a[0], b[0]) && c[0] <= Math.max(a[0], b[0])
      && c[1] >= Math.min(a[1], b[1]) && c[1] <= Math.max(a[1], b[1]);
    const intersects = (a, b, c, d) => (cross(a, b, c) * cross(a, b, d) < 0
      && cross(c, d, a) * cross(c, d, b) < 0)
      || onSegment(a, b, c) || onSegment(a, b, d) || onSegment(c, d, a) || onSegment(c, d, b);
    let twiceArea = 0;
    for (let i = 0; i < points.length; i++) {
      const a = points[i], b = points[(i + 1) % points.length];
      twiceArea += a[0] * b[1] - b[0] * a[1];
      for (let j = i + 1; j < points.length; j++) {
        if (j === i + 1 || (i === 0 && j === points.length - 1)) continue;
        if (intersects(a, b, points[j], points[(j + 1) % points.length])) return false;
      }
    }
    return Math.abs(twiceArea) > 1e-6;
  }

  function validate(descriptor, expected) {
    requireValue(expected && Number.isInteger(expected.questionNumber) && expected.questionNumber >= 1
      && expected.questionNumber <= 40 && typeof expected.sourceFile === 'string' && expected.sourceFile,
    'OVERLAY_EXPECTED_BINDING_MISSING');
    requireValue(descriptor?.schemaVersion === 1 && descriptor.kind === 'native-correction-overlay-timeline'
      && descriptor.usage === 'local_only' && descriptor.status === 'source_observed_pending_local_QA', 'OVERLAY_DESCRIPTOR_INVALID');
    requireValue(descriptor.questionNumber === expected.questionNumber && descriptor.sourceFile === expected.sourceFile
      && hash(descriptor.nativeSha256) && descriptor.nativeSha256 === expected.nativeSha256, 'OVERLAY_QUESTION_BINDING_INVALID');
    const narration = descriptor.narration, audio = expected.narration;
    requireValue(narration && audio && narration.src === audio.src && narration.sourceUrl === audio.sourceUrl
      && hash(narration.sha256) && narration.sha256 === audio.sha256
      && number(narration.durationSeconds, 0.01, 3600) && narration.durationSeconds === audio.durationSeconds,
    'OVERLAY_NARRATION_BINDING_INVALID');
    requireValue(reference(descriptor.sourceTimeline) && reference(descriptor.independentReview), 'OVERLAY_EVIDENCE_MISSING');
    requireValue(number(descriptor.scene?.width, 1, 10000) && number(descriptor.scene?.height, 1, 10000)
      && Number.isInteger(descriptor.scene.width) && Number.isInteger(descriptor.scene.height)
      && descriptor.scene.width === expected.scene?.width && descriptor.scene.height === expected.scene?.height,
    'OVERLAY_SCENE_INVALID');
    requireValue(['freeze_at_end', 'clear_at_end'].includes(descriptor.afterAudio), 'OVERLAY_END_STATE_UNSPECIFIED');
    requireValue(Array.isArray(descriptor.cues), 'OVERLAY_CUES_INVALID');
    const ids = new Set();
    for (const cue of descriptor.cues) {
      requireValue(typeof cue.id === 'string' && /^[a-z0-9_-]+$/.test(cue.id) && !ids.has(cue.id), 'OVERLAY_CUE_ID_INVALID');
      ids.add(cue.id);
      requireValue(number(cue.fromSeconds, 0, narration.durationSeconds) && finite(cue.toSeconds)
        && cue.toSeconds > cue.fromSeconds && cue.toSeconds <= narration.durationSeconds, 'OVERLAY_CUE_TIME_INVALID');
      requireValue(reference(cue.beforeCapture) && reference(cue.afterCapture), 'OVERLAY_CUE_EVIDENCE_MISSING');
      requireValue(number(cue.startBoundary?.lower, 0, narration.durationSeconds)
        && number(cue.startBoundary?.upper, cue.startBoundary.lower, narration.durationSeconds)
        && cue.fromSeconds >= cue.startBoundary.lower && cue.fromSeconds <= cue.startBoundary.upper,
      'OVERLAY_START_BOUNDARY_INVALID');
      requireValue(['arrow', 'ellipse', 'caption', 'callout', 'polygon', 'label', 'panel'].includes(cue.type), 'OVERLAY_TYPE_INVALID');
      requireValue(number(cue.x, 0, 1) && number(cue.y, 0, 1)
        && number(cue.width, 0.001, 1 - cue.x) && number(cue.height, 0.001, 1 - cue.y), 'OVERLAY_BOUNDS_INVALID');
      requireValue(/^#[a-f0-9]{6}$/i.test(cue.color || ''), 'OVERLAY_COLOR_INVALID');
      if (cue.type === 'arrow') requireValue(['left', 'right', 'up', 'down'].includes(cue.direction), 'OVERLAY_ARROW_INVALID');
      if (cue.type === 'polygon') {
        requireValue(validPolygon(cue.points), 'OVERLAY_POLYGON_INVALID');
        requireValue(number(cue.fillOpacity, .05, 1), 'OVERLAY_POLYGON_OPACITY_INVALID');
      }
      if (cue.type === 'panel') {
        requireValue(number(cue.fillOpacity, .01, 1) && number(cue.radius, 0, .2)
          && cue.radius * descriptor.scene.height <= Math.min(cue.width * descriptor.scene.width, cue.height * descriptor.scene.height) / 2
          && /^#[a-f0-9]{6}$/i.test(cue.borderColor || '') && number(cue.borderWidth, .0001, .02), 'OVERLAY_PANEL_STYLE_INVALID');
      }
      if (cue.type === 'caption' || cue.type === 'callout' || cue.type === 'label') {
        requireValue(cue.align === undefined || ['left', 'center'].includes(cue.align), 'OVERLAY_TEXT_ALIGN_INVALID');
        requireValue(Array.isArray(cue.lines) && cue.lines.length > 0 && cue.lines.length <= 6
          && cue.lines.every(line => typeof line === 'string' && line.trim() && line.length <= 240 && !/[\r\n\t]/.test(line)), 'OVERLAY_TEXT_INVALID');
        requireValue(number(cue.fontSize, 0.01, 0.3), 'OVERLAY_TEXT_SIZE_INVALID');
        requireValue(cue.fontSize * cue.lines.length * 1.1 <= cue.height, 'OVERLAY_TEXT_BOUNDS_INVALID');
      }
    }
    return descriptor;
  }

  function create({ container, audio, descriptor, expected, isCurrent = () => true,
    scheduler, measureText = node => {
      requireValue(typeof node.getComputedTextLength === 'function', 'OVERLAY_TEXT_MEASUREMENT_UNAVAILABLE');
      return node.getComputedTextLength();
    }, onState = () => {}, onError = () => {} }) {
    validate(descriptor, expected);
    descriptor = JSON.parse(JSON.stringify(descriptor));
    expected = JSON.parse(JSON.stringify(expected));
    requireValue(container?.ownerDocument && audio?.addEventListener, 'OVERLAY_ELEMENTS_MISSING');
    requireValue(typeof measureText === 'function', 'OVERLAY_TEXT_MEASURER_INVALID');
    const document = container.ownerDocument, view = document.defaultView;
    scheduler ||= { request: callback => view.requestAnimationFrame(callback), cancel: id => view.cancelAnimationFrame(id),
      timeout: (callback, ms) => view.setTimeout(callback, ms), clearTimeout: id => view.clearTimeout(id) };
    requireValue(['request', 'cancel', 'timeout', 'clearTimeout'].every(key => typeof scheduler[key] === 'function'), 'OVERLAY_SCHEDULER_INVALID');
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${descriptor.scene.width} ${descriptor.scene.height}`);
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Repères de la correction');
    svg.setAttribute('data-native-correction-overlays', '');
    Object.assign(svg.style, { position: 'absolute', inset: '0', width: '100%', height: '100%', pointerEvents: 'none', zIndex:'2' });
    if (!container.style.position) container.style.position = 'relative';
    container.append(svg);
    let disposed = false, failed = false, metadataReady = false, seeking = false, ended = false;
    let frameRequest = null, watchdog = null, lastIds = null, settle;
    const ready = new Promise(resolve => { settle = resolve; });
    const listeners = [];
    const live = () => !disposed && !failed && isCurrent() && container.isConnected && audio.isConnected;
    const hide = () => { svg.style.display = 'none'; svg.replaceChildren(); lastIds = null; };
    const stopFrame = () => { if (frameRequest !== null) scheduler.cancel(frameRequest); frameRequest = null; };
    const stopWatch = () => { if (watchdog !== null) scheduler.clearTimeout(watchdog); watchdog = null; };
    const clean = () => {
      stopFrame(); stopWatch();
      for (const [type, handler] of listeners) audio.removeEventListener(type, handler);
      listeners.length = 0;
    };
    const cancelStale = () => {
      if (disposed || failed) return;
      disposed = true; clean(); hide(); svg.remove(); settle(false);
    };
    const error = code => {
      if (disposed || failed) return;
      const notify = isCurrent() && container.isConnected && audio.isConnected;
      failed = true; clean(); hide(); settle(false);
      if (notify) { audio.pause(); onError({ code }); }
      else svg.remove();
    };
    const element = (tag, attributes, parent = svg) => {
      const node = document.createElementNS(NS, tag);
      for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
      parent.append(node); return node;
    };
    const paint = cue => {
      const w = descriptor.scene.width, h = descriptor.scene.height;
      const x = cue.x * w, y = cue.y * h, width = cue.width * w, height = cue.height * h;
      const group = element('g', { 'data-overlay-cue': cue.id });
      if (cue.type === 'panel') {
        element('rect', {x,y,width,height,rx:cue.radius*h,fill:cue.color,'fill-opacity':cue.fillOpacity,
          stroke:cue.borderColor,'stroke-width':cue.borderWidth*w},group);
      } else if (cue.type === 'ellipse') {
        element('ellipse', { cx: x + width / 2, cy: y + height / 2, rx: width / 2, ry: height / 2,
          fill: 'none', stroke: cue.color, 'stroke-width': Math.max(1, w * 0.003) }, group);
      } else if (cue.type === 'polygon') {
        element('polygon', { points: cue.points.map(([a, b]) => [x + a * width, y + b * height].join(',')).join(' '),
          fill: cue.color, 'fill-opacity': cue.fillOpacity, stroke: 'none' }, group);
      } else if (cue.type === 'arrow') {
        const points = [[0, .5], [.4, 0], [.4, .28], [1, .28], [1, .72], [.4, .72], [.4, 1]];
        const direction = ([a, b]) => cue.direction === 'right' ? [1 - a, b]
          : cue.direction === 'up' ? [b, a] : cue.direction === 'down' ? [b, 1 - a] : [a, b];
        element('polygon', { points: points.map(direction).map(([a, b]) => [x + a * width, y + b * height].join(',')).join(' '),
          fill: cue.color, stroke: '#555555', 'stroke-width': Math.max(.5, w * .001) }, group);
      } else {
        if (cue.type !== 'label') element('rect', { x, y, width, height, rx: w * .005, fill: '#000000', 'fill-opacity': cue.type === 'callout' ? .55 : .65 }, group);
        const font = cue.fontSize * h;
        const centered = (cue.align || (cue.type === 'caption' ? 'center' : 'left')) === 'center';
        const anchor = centered ? x + width / 2 : x + width * .02;
        const text = element('text', { x: anchor, y: y + (height - font * cue.lines.length * 1.1) / 2 + font,
          'text-anchor':centered?'middle':'start',fill: cue.color, 'font-family': 'Arial, sans-serif', 'font-weight': '700', 'font-size': font }, group);
        for (const [index, line] of cue.lines.entries()) {
          const span = element('tspan', { x: anchor, ...(index ? { dy: font * 1.1 } : {}) }, text);
          span.textContent = line;
        }
        return { spans: [...text.children], availableWidth: width * .96 };
      }
    };
    const verifyTextLayouts = () => {
      // visibility:hidden retains SVG text layout; display:none would return no usable measurement.
      svg.style.display = '';
      svg.style.visibility = 'hidden';
      try {
        for (const cue of descriptor.cues.filter(cue => cue.type === 'caption' || cue.type === 'callout' || cue.type === 'label')) {
          const layout = paint(cue);
          for (const span of layout.spans) {
            const width = measureText(span);
            requireValue(finite(width) && width > 0, 'OVERLAY_TEXT_MEASUREMENT_INVALID');
            requireValue(width <= layout.availableWidth, 'OVERLAY_TEXT_WIDTH_INVALID');
          }
        }
      } finally {
        svg.style.visibility = '';
        hide();
      }
    };
    const durationMatches = () => finite(audio.duration) && Math.abs(audio.duration - expected.narration.durationSeconds) <= .05;
    const sourceMatches = () => {
      const src = audio.currentSrc || audio.getAttribute('src');
      if (src === expected.narration.src) return true;
      try { return new URL(src, document.baseURI).href === new URL(expected.narration.src, document.baseURI).href; }
      catch { return false; }
    };
    const render = () => {
      if (!live()) { cancelStale(); return; }
      if (!metadataReady || seeking) { hide(); return; }
      if (!sourceMatches() || !durationMatches()) { error('OVERLAY_MEDIA_CHANGED'); return; }
      const time = audio.currentTime, duration = expected.narration.durationSeconds;
      if (!finite(time) || time < 0 || time > duration + .05) { error('OVERLAY_AUDIO_POSITION_INVALID'); return; }
      if (ended && descriptor.afterAudio === 'clear_at_end') { hide(); return; }
      // Natural timeupdate/pause can report duration before ended. Hold the last valid
      // pose throughout this event ordering; clear_at_end still waits for ended.
      const position = ended || time >= duration ? Math.max(0, duration - 0.000001) : time;
      const cues = descriptor.cues.filter(cue => cue.fromSeconds <= position && position < cue.toSeconds);
      const ids = cues.map(cue => cue.id).join(',');
      if (ids !== lastIds) {
        svg.replaceChildren(); cues.forEach(paint); lastIds = ids;
        svg.style.display = cues.length ? '' : 'none';
        onState({ audioTimeSeconds: time, cueIds: cues.map(cue => cue.id), afterAudio: ended, sourceObservedOnly: true });
      }
    };
    const tick = () => {
      frameRequest = null; render();
      if (live() && metadataReady && !audio.paused && !ended && !seeking) frameRequest = scheduler.request(tick);
    };
    const startFrame = () => { if (frameRequest === null && live() && !audio.paused && !ended && !seeking) frameRequest = scheduler.request(tick); };
    const listen = (type, callback) => {
      const handler = () => { if (live()) callback(); else cancelStale(); };
      listeners.push([type, handler]); audio.addEventListener(type, handler);
    };
    const metadata = () => {
      if (!live()) { cancelStale(); return; }
      if (!sourceMatches() || !durationMatches()) { error('OVERLAY_MEDIA_BINDING_INVALID'); return; }
      try { verifyTextLayouts(); }
      catch (failure) { error(failure.code || 'OVERLAY_TEXT_LAYOUT_INVALID'); return; }
      metadataReady = true; stopWatch(); render();
      // render validates the initial clock/source too. Never settle true before it can fail.
      if (!live()) { cancelStale(); return; }
      settle(true); startFrame();
    };
    hide();
    listen('loadedmetadata', metadata);
    listen('durationchange', () => { if (metadataReady && !durationMatches()) error('OVERLAY_DURATION_CHANGED'); });
    listen('playing', () => { ended = false; render(); startFrame(); });
    listen('timeupdate', render);
    listen('pause', () => { stopFrame(); render(); });
    listen('seeking', () => { seeking = true; stopFrame(); hide(); });
    listen('seeked', () => { seeking = false; ended = false; render(); startFrame(); });
    listen('ended', () => {
      if (!durationMatches() || !audio.ended || audio.currentTime < audio.duration - .05) { error('OVERLAY_PREMATURE_END'); return; }
      ended = true; stopFrame(); render();
    });
    listen('error', () => error('OVERLAY_AUDIO_ERROR'));
    listen('emptied', () => error('OVERLAY_AUDIO_EMPTIED'));
    watchdog = scheduler.timeout(() => error('OVERLAY_METADATA_TIMEOUT'), 30000);
    if (!live()) { cancelStale(); }
    else if (audio.error) error('OVERLAY_AUDIO_ERROR');
    else if (audio.readyState >= 1) metadata();
    else audio.preload = 'metadata';
    return { ready, dispose() {
      if (disposed) return;
      disposed = true; clean(); hide(); svg.remove(); settle(false);
    } };
  }
  return { validate, create };
});
