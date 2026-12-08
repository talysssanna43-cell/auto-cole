(function () {
    // Keep previously saved boundaries selectable when editing an old profile.
    const schedule = window.BreteuilLessonSchedule;
    const boundaries = [...new Set([
        ...schedule.courseRanges('').flatMap(range => [range.start, range.end]),
        ...schedule.courseRanges({ name: 'Nouveau moniteur', no_automatic_breaks: true })
            .flatMap(range => [range.start, range.end]),
        ...schedule.courseRanges({ name: 'Nouveau moniteur', extra_ten_minute_breaks: true })
            .flatMap(range => [range.start, range.end])
    ])].sort();
    for (const select of document.querySelectorAll('#scheduleDetails select')) {
        const value = select.value;
        const existing = [...select.options].map(option => option.value).filter(Boolean);
        const times = [...new Set([...boundaries, ...existing])].sort();
        const closed = document.createElement('option');
        closed.value = ''; closed.textContent = 'Fermé';
        select.replaceChildren(closed);
        for (const time of times) {
            const option = document.createElement('option');
            option.value = time; option.textContent = time; select.append(option);
        }
        select.value = value;
    }
})();
