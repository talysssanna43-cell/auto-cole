(function () {
  'use strict';
  const sourceTimeToleranceSeconds = 0.00001;
  const players = new Set();
  const now = () => window.performance.now() / 1000;
  function stop() {
    for (const player of players) player.dispose();
    players.clear();
  }
  // Narration and source video have separate clocks. The context audio, when
  // explicitly aligned, is started by narrate() rather than by this method.
  function present(root) {
    const pending = [...players].filter(p => root.contains(p.section) && !p.audio).map(p => p.present());
    return pending.length ? Promise.all(pending) : null;
  }
  function mount(root) {
    for (const section of root.querySelectorAll('.source-sequence')) {
      const frames = Array.from(section.querySelectorAll('figure'));
      if (frames.length < 2 || section.dataset.playerReady) continue;
      section.dataset.playerReady = 'true';
      const sourceTimes = frames.map(frame => Number(frame.dataset.sourceTime));
      const hasTimes = frames.every(frame => frame.hasAttribute('data-source-time'))
        && sourceTimes.every((time, i) => Number.isFinite(time) && time >= 0 && (!i || time > sourceTimes[i - 1]));
      const offset = Number(section.dataset.audioOffset);
      const audio = hasTimes && section.dataset.sequenceClock === 'context-audio'
        && section.hasAttribute('data-audio-offset') && Number.isFinite(offset)
        ? section.closest('article')?.querySelector('audio[data-context-audio]') : null;
      const times = hasTimes ? sourceTimes : frames.map((_, i) => i);
      const startTime = hasTimes ? times[0] : 0;
      const duration = Number(section.dataset.sourceDuration);
      const endTime = hasTimes
        ? (Number.isFinite(duration) && duration >= times.at(-1) ? duration : times.at(-1))
        : frames.length;
      let index = 0, timer = null, position = startTime, startedAt = 0, disposed = false;
      const waiting = new Set(), listeners = [];
      const controls = document.createElement('div');
      controls.className = 'actions';
      const play = document.createElement('button');
      play.type = 'button';
      const next = document.createElement('button');
      next.type = 'button';
      next.textContent = 'Vue suivante';
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.textContent = 'Recommencer';
      const status = document.createElement('span');
      status.className = 'muted';
      const note = document.createElement('p');
      note.className = 'muted';
      note.textContent = audio
        ? 'Les vues suivent le son de la situation dont le calage a été vérifié. Elles montrent des étapes fixes ; le mouvement continu reste à valider.'
        : hasTimes
          ? 'Les vues respectent les écarts entre les instants relevés dans la vidéo, indépendamment de la voix. Les intervalles sont montrés par des images fixes ; le mouvement continu n’est pas reproduit.'
          : 'Lecture des vues à 1 seconde par vue. La vitesse de la scène d’origine n’est pas reproduite.';
      function show() {
        frames.forEach((frame, i) => { frame.hidden = i !== index; });
        section.dataset.frameIndex = String(index);
        status.textContent = 'Vue ' + (index + 1) + ' / ' + frames.length;
        next.disabled = index === frames.length - 1;
      }
      function follow(time) {
        index = 0;
        for (let i = 1; i < times.length; i++) if (time + sourceTimeToleranceSeconds >= times[i]) index = i;
        show();
      }
      function paintPaused() {
        play.textContent = audio ? 'Lire avec le son de la situation' : 'Lire les vues';
        play.setAttribute('aria-pressed', 'false');
      }
      function settle() {
        for (const resolve of waiting) resolve();
        waiting.clear();
      }
      function pause() {
        if (timer !== null) {
          position = Math.min(endTime, position + now() - startedAt);
          window.clearInterval(timer);
          timer = null;
        }
        if (audio) audio.pause();
        paintPaused();
      }
      function start() {
        if (disposed) return;
        for (const other of players) if (other !== player) other.pause();
        if (audio) {
          if (audio.ended) audio.currentTime = 0;
          Promise.resolve(audio.play()).catch(() => {
            pause();
            status.textContent = 'Lecture du son indisponible. Utilisez le lecteur audio.';
          });
          return;
        }
        if (timer !== null) return;
        if (position >= endTime) position = startTime;
        follow(position);
        startedAt = now();
        play.textContent = 'Pause';
        play.setAttribute('aria-pressed', 'true');
        timer = window.setInterval(() => {
          const time = Math.min(endTime, position + now() - startedAt);
          follow(time);
          if (time + sourceTimeToleranceSeconds >= endTime) {
            pause();
            position = endTime;
            index = frames.length - 1;
            show();
            settle();
          }
        }, 50);
      }
      function listen(target, event, handler) {
        target.addEventListener(event, handler);
        listeners.push(() => target.removeEventListener(event, handler));
      }
      const player = {
        section, audio, pause,
        present() {
          if (disposed) return Promise.resolve();
          pause();
          position = startTime;
          const promise = new Promise(resolve => waiting.add(resolve));
          start();
          return promise;
        },
        dispose() {
          disposed = true;
          pause();
          listeners.forEach(remove => remove());
          settle();
          controls.remove();
          note.remove();
          delete section.dataset.playerReady;
        }
      };
      listen(play, 'click', () => {
        if (audio ? !audio.paused : timer !== null) pause(); else start();
      });
      listen(next, 'click', () => {
        pause();
        index = Math.min(index + 1, frames.length - 1);
        position = times[index];
        if (audio) audio.currentTime = Math.max(0, times[index] - offset);
        show();
      });
      listen(reset, 'click', () => {
        pause();
        position = startTime;
        if (audio) audio.currentTime = 0;
        index = 0;
        show();
      });
      controls.append(play, next, reset, status);
      section.prepend(controls, note);
      players.add(player);
      if (audio) {
        const followAudio = () => follow(audio.currentTime + offset);
        listen(audio, 'timeupdate', followAudio);
        listen(audio, 'seeked', followAudio);
        listen(audio, 'ended', () => { followAudio(); paintPaused(); });
        listen(audio, 'pause', paintPaused);
        listen(audio, 'play', () => {
          for (const other of players) if (other !== player) other.pause();
          play.textContent = 'Pause';
          play.setAttribute('aria-pressed', 'true');
        });
      }
      paintPaused();
      show();
    }
  }
  window.RousseauSequence = { mount, stop, present };
  window.addEventListener('pagehide', stop);
})();
