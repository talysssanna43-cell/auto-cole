(function () {
    const videos = window.BRETEUIL_DRIVING_REVIEW_VIDEOS || {};
    const entries = Object.entries(videos);
    const resolveId = id => videos[id] ? id : entries.find(([, video]) => video.objective === id?.split('_').slice(0, 2).join('_'))?.[0];
    let player = document.getElementById('library-video');
    let selectedId;
    const choice = document.getElementById('video-choice');
    const format = seconds => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
    const error = document.getElementById('video-error');
    const list = document.getElementById('library-list');
    const themeCount = new Set(entries.map(([id, video]) => video.objective || id.split('_').slice(0, 2).join('_'))).size;
    document.getElementById('library-count').textContent = `${themeCount} thèmes · ${entries.length} vidéos · ${Math.round(entries.reduce((n,[,v]) => n+v.durationSeconds,0)/60)} min`;
    for (let c = 1; c <= 4; c++) {
        if (!entries.some(([id]) => id.startsWith(`c${c}_`))) continue;
        const details = document.createElement('details'); details.open = c === 1;
        const summary = document.createElement('summary'); summary.textContent = `Compétence ${c}`; details.append(summary);
        const group = document.createElement('optgroup'); group.label = `Compétence ${c}`; choice.append(group);
        for (const [id, video] of entries.filter(([id]) => id.startsWith(`c${c}_`))) {
            const button = document.createElement('button'); button.type = 'button'; button.dataset.lesson = id;
            const number = document.createElement('small'); number.textContent = id.split('_')[1];
            const name = document.createElement('span'); name.textContent = video.title; button.append(number, name);
            button.addEventListener('click', () => select(id)); details.append(button);
            const option = document.createElement('option'); option.value = id; option.textContent = `${id.split('_')[1]}. ${video.title}`; group.append(option);
        }
        list.append(details);
    }
    function resetPlayer(video, resumeAt) {
        const previous = player;
        const next = previous.cloneNode(false);
        next.removeAttribute('src'); next.removeAttribute('poster');
        next.volume = previous.volume; next.muted = previous.muted;
        next.playbackRate = previous.playbackRate;
        // Release the previous media pipeline before loading another lesson.
        previous.pause(); previous.removeAttribute('src'); previous.replaceChildren(); previous.load();
        previous.replaceWith(next); player = next;
        next.addEventListener('error', () => { if (player === next) error.hidden = false; });
        if (video.poster) next.poster = video.poster;
        if (video.captions) {
            const track = document.createElement('track'); track.kind = 'captions'; track.srclang = 'fr'; track.label = 'Français'; track.src = video.captions; next.append(track);
        }
        if (Number.isFinite(resumeAt) && resumeAt > 0) next.addEventListener('loadedmetadata', () => {
            if (player === next && resumeAt < next.duration) next.currentTime = resumeAt;
        }, { once: true });
        next.src = video.src; next.load();
    }
    function select(id, resumeAt = 0) {
        id = resolveId(id);
        const video = videos[id]; if (!video) return;
        selectedId = id; error.hidden = true;
        document.getElementById('video-category').textContent = `COMPÉTENCE ${id[1]} · THÈME ${id.split('_')[1]}`;
        document.getElementById('video-title').textContent = video.title;
        document.getElementById('video-duration').textContent = format(video.durationSeconds);
        const audioLabel = document.getElementById('video-audio-label');
        if (audioLabel) audioLabel.textContent = video.audioLabel || 'Audio d’origine';
        document.getElementById('video-review-status').textContent = video.reviewReason || '';
        resetPlayer(video, resumeAt); choice.value = id;
        for (const button of list.querySelectorAll('button')) {
            const selected = button.dataset.lesson === id;
            button.setAttribute('aria-current', String(selected));
            if (selected) button.closest('details').open = true;
        }
        const changes = document.getElementById('visual-changes'); changes.replaceChildren();
        document.getElementById('visual-changes-title').hidden = !(video.visualChanges || []).length;
        for (const [index, change] of (video.visualChanges || []).entries()) {
            const button = document.createElement('button'); button.type = 'button';
            const time = document.createElement('time'); time.textContent = format(change.start);
            const title = document.createElement('span'); title.textContent = change.title || `Passage ${index + 1}`; button.append(time, title);
            button.addEventListener('click', () => { player.currentTime = change.start; player.play().catch(() => player.focus()); player.scrollIntoView({block:'center',behavior:'smooth'}); }); changes.append(button);
        }
        const chapters = document.getElementById('video-chapters'); chapters.replaceChildren();
        chapters.previousElementSibling.hidden = !(video.chapters || []).length;
        for (const chapter of video.chapters || []) {
            const button = document.createElement('button'); button.type = 'button';
            const time = document.createElement('time'); time.textContent = format(chapter.start);
            const title = document.createElement('span'); title.textContent = chapter.title; button.append(time, title);
            button.addEventListener('click', () => { player.currentTime = chapter.start; player.play().catch(() => player.focus()); player.scrollIntoView({block:'center',behavior:'smooth'}); }); chapters.append(button);
        }
        history.replaceState(null, '', `#${id}`);
    }
    document.getElementById('retry-video').addEventListener('click', () => select(selectedId, player.currentTime));
    choice.addEventListener('change', () => select(choice.value));
    window.addEventListener('hashchange', () => select(location.hash.slice(1)));
    select(resolveId(location.hash.slice(1)) || entries[0]?.[0]);
})();
