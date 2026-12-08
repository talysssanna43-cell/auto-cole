(function (root) {
    'use strict';
    const approved = root.BRETEUIL_APPROVED_VIDEOS || {};
    for (const [id, video] of Object.entries(approved)) {
        const theme = root.BRETEUIL_C1_CONTENT?.themes?.[id];
        if (theme) theme.videos = [{ ...video }];
        const competency = id.split('_')[0];
        const lesson = root.BRETEUIL_DRIVING_LESSONS?.competencies?.[competency]?.lessons?.[id];
        if (!lesson) continue;
        let inserted = false;
        lesson.sections = lesson.sections.flatMap(section => {
            if (section.type !== 'video') return [section];
            if (inserted) return [];
            inserted = true;
            return [{ ...section, ...video, type: 'video', hiddenWhenEmpty: false }];
        });
        if (!inserted) lesson.sections.unshift({ id: id + '-video', type: 'video', ...video });
    }
})(typeof window !== 'undefined' ? window : globalThis);
