(function (root, factory) {
    const model = factory();
    if (typeof module === 'object' && module.exports) module.exports = model;
    else root.BreteuilDrivingLog = model;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    const schema = 'breteuil-driving-log-v1';
    function mode(pack) {
        const match = String(pack || '').trim().toLowerCase().match(/^(?:tarif-)?(aac|supervisee)(?:-auto)?(?:-accelere)?(?:-\d+)?$/);
        return match ? match[1] : null;
    }
    function today() {
        return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    }
    function validate(input) {
        const fail = () => { throw new Error('INVALID_TRIP'); };
        if (!input || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(input.id || '')) fail();
        const date = String(input.date || '');
        const parsed = new Date(`${date}T12:00:00Z`);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date || date > today() || date < '1900-01-01') fail();
        const duration = Number(input.duration_minutes), distance = Number(input.distance_km);
        if (!Number.isInteger(duration) || duration < 1 || duration > 1440 || !Number.isFinite(distance) || distance <= 0 || distance > 9999.9 || Math.abs(distance * 10 - Math.round(distance * 10)) > 0.00001) fail();
        const text = (key, max, required = true) => {
            if (typeof input[key] !== 'string' || input[key].length > max || (required && !input[key].trim())) fail();
            return input[key].trim();
        };
        return { id: input.id.toLowerCase(), date, duration_minutes: duration, distance_km: distance,
            departure: text('departure', 200), arrival: text('arrival', 200), companion: text('companion', 160),
            weather: text('weather', 120), notes: text('notes', 2000, false) };
    }
    function encode(trip, email) {
        // Versioned structured details in the existing text column; historical rows remain untouched.
        return { id: trip.id, user_email: email, date: trip.date, duration_minutes: trip.duration_minutes,
            distance_km: trip.distance_km, route: `${trip.departure} → ${trip.arrival}`, conditions: trip.weather,
            remarks: JSON.stringify({ schema, departure: trip.departure, arrival: trip.arrival, companion: trip.companion, notes: trip.notes }) };
    }
    function decode(row) {
        let details = null;
        try { const value = JSON.parse(row.remarks); if (value?.schema === schema) details = value; } catch {}
        return { id: row.id, date: row.date, duration_minutes: Number(row.duration_minutes) || 0,
            distance_km: Number(row.distance_km) || 0, route: String(row.route || ''), weather: String(row.conditions || ''),
            departure: details ? String(details.departure || '') : '', arrival: details ? String(details.arrival || '') : '',
            companion: details ? String(details.companion || '') : '', notes: details ? String(details.notes || '') : String(row.remarks || '') };
    }
    function totals(trips) {
        return { count: trips.length, minutes: trips.reduce((n, t) => n + Number(t.duration_minutes || 0), 0),
            km: trips.reduce((n, t) => n + Math.round(Number(t.distance_km || 0) * 10), 0) / 10 };
    }
    return { mode, today, validate, encode, decode, totals };
});
