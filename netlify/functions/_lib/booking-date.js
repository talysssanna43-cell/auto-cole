function parseIsoDate(value) {
    if (typeof value !== 'string') return null;
    const parts = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.exec(value);
    if (!parts) return null;
    const [, year, month, day, hour, minute, second] = parts.map(Number);
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if (month < 1 || month > 12 || day < 1 || day > days[month - 1] || hour > 23 || minute > 59 || second > 59) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

function parseParisLocal(dateKey, time) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey || '') || !/^\d{2}:\d{2}$/.test(time || '')) return null;
    const anchor = parseIsoDate(`${dateKey}T${time}:00Z`);
    if (!anchor) return null;
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    for (const hours of [2, 1]) {
        const candidate = new Date(anchor.getTime() - hours * 3600000);
        const parts = Object.fromEntries(formatter.formatToParts(candidate).map(part => [part.type, part.value]));
        if (`${parts.year}-${parts.month}-${parts.day}` === dateKey && `${parts.hour}:${parts.minute}` === time) return candidate;
    }
    return null;
}

module.exports = { parseIsoDate, parseParisLocal };
