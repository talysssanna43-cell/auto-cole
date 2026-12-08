// Staff teaching views communicate through the authenticated lesson messenger.
// Do not expose a student's stored telephone through embedded planning notes.
function redactPhones(value) {
    return String(value || '')
        .replace(/(?<![\w])(?:(?:\+|00)33[\s().-]*|0)[1-9](?:[\s().-]*\d){8}(?!\d)/g, '[numéro masqué]')
        .replace(/(?<![\w])(?:\+|00)[1-9](?:[\s().-]*\d){7,14}(?!\d)/g, '[numéro masqué]');
}

function privatePhoneKey(key) {
    const normalized = String(key || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/gi, '').toLowerCase();
    return normalized === 'tel' || /phone|telephone|mobile|portable/.test(normalized);
}

function instructorStudentView(value, field = '') {
    if (Array.isArray(value)) return value.map(item => instructorStudentView(item, field));
    if (value && typeof value === 'object') {
        return Object.fromEntries(Object.entries(value)
            .filter(([key]) => !privatePhoneKey(key))
            .map(([key, item]) => [key, instructorStudentView(item, key)]));
    }
    if (typeof value !== 'string') return value;
    if (/(?:^|_)id$|(?:^|_)email$/i.test(field)
        || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return value;
    const prefix = 'PERMIS_JSON::';
    if (value.trim().startsWith(prefix)) {
        try { return prefix + JSON.stringify(instructorStudentView(JSON.parse(value.trim().slice(prefix.length)))); }
        catch { /* Malformed legacy text is still redacted below. */ }
    }
    return redactPhones(value);
}

module.exports = { instructorStudentView, redactPhones };
