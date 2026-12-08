const parisDate = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
});

function isLessonBirthday(startAt, birthDate, attendanceStatus) {
    if (attendanceStatus === 'absent') return false;
    const birth = String(birthDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(birth)) return false;
    const parsedBirth = new Date(birth + 'T00:00:00Z');
    const start = new Date(startAt || '');
    if (!Number.isFinite(+parsedBirth) || parsedBirth.toISOString().slice(0, 10) !== birth
        || !Number.isFinite(+start)) return false;
    const day = parisDate.format(start);
    return birth < day && birth.slice(5) === day.slice(5);
}

module.exports = { isLessonBirthday };
