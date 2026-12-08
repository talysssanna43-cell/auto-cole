(() => {
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    document.querySelectorAll('.eco-short-media').forEach(container => {
        const video = container.querySelector('video');
        const button = container.querySelector('button');
        let userPaused = false;
        let visible = false;
        video.muted = true;
        video.controls = false;
        button.hidden = false;
        function update() {
            const label = video.paused ? 'Lire la vidéo' : 'Mettre la vidéo en pause';
            button.setAttribute('aria-label', label + ' ' + container.querySelector('.eco-short-label').textContent);
            button.title = label;
            button.querySelector('i').className = 'fa-solid ' + (video.paused ? 'fa-play' : 'fa-pause');
        }
        const play = () => video.play().catch(update);
        button.addEventListener('click', () => {
            userPaused = !video.paused;
            if (video.paused) play(); else video.pause();
        });
        video.addEventListener('play', update);
        video.addEventListener('pause', update);
        video.addEventListener('error', () => {
            video.controls = true;
            button.hidden = true;
        });
        function sync() {
            if (!visible || document.hidden || reduced.matches || navigator.connection?.saveData || userPaused) video.pause();
            else play();
        }
        new IntersectionObserver(entries => {
            visible = entries[0].isIntersecting;
            sync();
        }, {threshold:0.4}).observe(video);
        document.addEventListener('visibilitychange', sync);
        reduced.addEventListener('change', sync);
        update();
    });
})();
