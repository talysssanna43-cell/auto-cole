(function (root, factory) {
    const attach = factory();
    if (typeof module === 'object' && module.exports) module.exports = attach;
    if (root && root.BRETEUIL_DRIVING_LESSONS) attach(root.BRETEUIL_DRIVING_LESSONS, root.BRETEUIL_DRIVING_VIDEOS || {}, root.BRETEUIL_DRIVING_LIVE_VIDEOS || {});
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    function safeMedia(value) {
        if (typeof value !== 'string' || !value || value.includes('..') || /[<>"'\s]/.test(value)) return '';
        return /^assets\/videos\/[a-z0-9_./%-]+$/i.test(value) || /^https:\/\//i.test(value) ? value : '';
    }
    function duration(seconds) {
        const value = Math.round(seconds);
        return `${Math.floor(value / 60)} min ${String(value % 60).padStart(2, '0')}`;
    }
    return function attach(content, videos, liveVideos = {}) {
        for (const group of Object.values(content.competencies)) {
            for (const [id, lesson] of Object.entries(group.lessons)) {
                const animationKeys = [id];
                if (id.startsWith('c3_') || id.startsWith('c4_')) {
                    animationKeys.push(...Object.keys(videos).filter(key => key.startsWith(`${id}_`)));
                }
                const original = lesson.sections.find(section => section.type === 'video' && section.mediaKind !== 'animation');
                if (!original) continue;
                const live = liveVideos[id] || {};
                const liveSrc = safeMedia(live.src);
                const filmed = {
                    ...original,
                    mediaKind: 'live',
                    src: liveSrc,
                    captions: safeMedia(live.captions),
                    title: live.title || original.title,
                    description: live.description || 'La démonstration avec ton auto-école.',
                    poster: live.poster || original.fallbackPoster || 'assets/acceuil.png',
                    hiddenWhenEmpty: true,
                    duration: live.duration || '',
                    chapters: live.chapters || original.chapters,
                    expectedSrc: original.expectedSrc || `assets/videos/competence-${id[1]}/${id.replace('_', '-')}-demonstration.mp4`
                };
                const replacement = [];
                for (const animationKey of animationKeys) {
                    const animation = videos[animationKey];
                    if (!animation || !safeMedia(animation.src)) continue;
                    replacement.push({
                        id: `animation-${animationKey}`, type: 'video', mediaKind: 'animation', step: 'Animation',
                        title: animation.title, description: 'Explications illustrées et question d’application.',
                        src: animation.src, captions: safeMedia(animation.captions), poster: animation.poster,
                        duration: duration(animation.durationSeconds), chapters: animation.chapters
                    });
                }
                replacement.push(filmed);
                const sections = lesson.sections.filter(section => section.mediaKind !== 'animation');
                const position = sections.indexOf(original);
                sections.splice(position, 1, ...replacement);
                lesson.sections = sections;
            }
        }
        return content;
    };
});
