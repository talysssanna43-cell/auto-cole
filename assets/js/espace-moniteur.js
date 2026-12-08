// ── Utility Functions ──
function startOfWeek(date) {
    const d = new Date(date);
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    d.setHours(0, 0, 0, 0);
    return d;
}

function getInitialInstructorPlanningWeek(now = new Date()) {
    const currentWeek = startOfWeek(now);
    const preview = typeof window !== 'undefined' && window.BreteuilLocalLessonSchedulePreview;
    if (!preview?.readOnly) return currentWeek;
    const effectiveDate = preview.effectiveDate || window.BreteuilLessonSchedule?.effectiveDate;
    if (effectiveDate && toInputDate(currentWeek) < effectiveDate) {
        const effectiveDay = new Date(`${effectiveDate}T12:00:00`);
        const effectiveWeek = startOfWeek(effectiveDay);
        if (toInputDate(effectiveWeek) < effectiveDate) effectiveWeek.setDate(effectiveWeek.getDate() + 7);
        return effectiveWeek;
    }
    return currentWeek;
}

function addDays(date, days) {
    const d = new Date(date);
    d.setDate(d.getDate() + days);
    return d;
}

function toInputDate(dateObj) {
    const y = dateObj.getFullYear();
    const m = String(dateObj.getMonth() + 1).padStart(2, '0');
    const d = String(dateObj.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

function isToday(dateObj) {
    const now = new Date();
    return dateObj.getFullYear() === now.getFullYear() &&
           dateObj.getMonth() === now.getMonth() &&
           dateObj.getDate() === now.getDate();
}

function formatDayName(dateObj) {
    return dateObj.toLocaleDateString('fr-FR', { weekday: 'short' }).replace('.', '');
}

function formatDayNum(dateObj) {
    return dateObj.getDate();
}

function formatWeekLabel(start, end) {
    const s = start.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
    const e = end.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
    return `${s} → ${e}`;
}

function buildSlotId(dateStr, startTime) {
    return `${dateStr}|${startTime}`;
}

function slotStartCodeStart(value) {
    return String(value || '').split('|')[0];
}

function slotStartCodeEnd(value) {
    const parts = String(value || '').split('|');
    return parts[1] || '';
}

function escapeHtml(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

const PERMIS_NOTES_PREFIX = 'PERMIS_JSON::';

function parsePermisNotes(notes) {
    const raw = String(notes || '').trim();
    if (raw.startsWith(PERMIS_NOTES_PREFIX)) {
        try {
            const data = JSON.parse(raw.slice(PERMIS_NOTES_PREFIX.length));
            const candidates = Array.isArray(data.candidates) ? data.candidates.map((candidate) => ({
                name: String(candidate.name || '').trim(),
                email: String(candidate.email || '').trim(),
                transmission: String(candidate.transmission || '').trim()
            })).filter((candidate) => candidate.name || candidate.email) : [];
            return {
                location: String(data.location || '').trim(),
                examDate: String(data.examDate || '').trim(),
                candidates
            };
        } catch (error) {
            console.warn('Notes permis illisibles:', error);
        }
    }

    const parts = raw.split('|').map((part) => part.trim()).filter(Boolean);
    const location = (parts[0] || '').replace(/^PERMIS\s*-\s*/i, '').trim();
    const candidate = { name: '', email: '', transmission: '' };
    const candidates = [];

    parts.slice(1).forEach((part) => {
        if (/^Candidats?\s*:/i.test(part)) {
            part.replace(/^Candidats?\s*:\s*/i, '').split(',').map((name) => name.trim()).filter(Boolean).forEach((name) => {
                candidates.push({ name, email: '', transmission: '' });
            });
        } else if (/^Eleve\s*:/i.test(part)) {
            candidate.name = part.replace(/^Eleve\s*:\s*/i, '').trim();

        } else if (/^Transmission\s*:/i.test(part)) {
            candidate.transmission = part.replace(/^Transmission\s*:\s*/i, '').trim();
        }
    });

    if (candidate.name || candidate.transmission) candidates.unshift(candidate);
    return { location, examDate: '', candidates };
}

function renderPermisLabel(notes) {
    const { location, candidates } = parsePermisNotes(notes);
    const names = candidates.map((candidate) => candidate.name).filter(Boolean);
    const transmissions = [...new Set(candidates.map((candidate) => candidate.transmission).filter(Boolean))];
    const mainName = names.length > 1 ? `${names[0]} +${names.length - 1}` : (names[0] || 'Eleve');
    const transmissionText = transmissions.length ? transmissions.join('/') : '';
    return `
        <span style="display:block;font-size:0.78rem;font-weight:800;line-height:1.05;">PERMIS</span>
        ${location ? `<span style="display:block;font-size:0.72rem;font-weight:800;line-height:1.1;">${escapeHtml(location)}</span>` : ''}
        <span style="display:block;font-size:0.7rem;font-weight:700;line-height:1.15;margin-top:3px;">${escapeHtml(mainName)}${transmissionText ? ` · ${escapeHtml(transmissionText)}` : ''}</span>
    `;
}

window.showPermisDetails = function(encodedSlot) {
    let slot = {};
    try {
        slot = JSON.parse(decodeURIComponent(encodedSlot || ''));
    } catch (error) {
        console.error('Details permis invalides:', error);
        return;
    }

    const details = parsePermisNotes(slot.notes);
    const candidates = details.candidates.length ? details.candidates : [{ name: 'Eleve', email: '', transmission: '' }];
    const existing = document.getElementById('permisDetailsModal');
    if (existing) existing.remove();

    const candidateRows = candidates.map((candidate) => `
        <div style="padding:12px 0;border-top:1px solid #f0f0f0;">
            <div style="font-weight:800;color:#1d1d1f;font-size:0.98rem;">${escapeHtml(candidate.name || 'Eleve')}</div>
            <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:7px;color:#60646c;font-size:0.86rem;">
                ${candidate.transmission ? `<span style="background:#f5f5f7;border-radius:999px;padding:5px 9px;font-weight:700;">${escapeHtml(candidate.transmission)}</span>` : ''}
                ${candidate.email ? `<a href="mailto:${escapeHtml(candidate.email)}" style="color:#60646c;text-decoration:none;">${escapeHtml(candidate.email)}</a>` : ''}
            </div>
        </div>
    `).join('');

    const modal = document.createElement('div');
    modal.id = 'permisDetailsModal';
    modal.style.cssText = 'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.42);padding:20px;';
    modal.onclick = (event) => { if (event.target === modal) modal.remove(); };
    modal.innerHTML = `
        <div style="width:min(520px,94vw);max-height:88vh;overflow:auto;background:white;border-radius:18px;box-shadow:0 24px 80px rgba(0,0,0,0.22);">
            <div style="padding:20px 22px;border-bottom:1px solid #eee;display:flex;justify-content:space-between;gap:16px;align-items:start;">
                <div>
                    <div style="font-size:0.78rem;text-transform:uppercase;letter-spacing:0.04em;color:#86868b;font-weight:800;">Creneau permis</div>
                    <h3 style="margin:4px 0 0;font-size:1.25rem;color:#1d1d1f;">${escapeHtml(details.location || 'Lieu non precise')}</h3>
                    <div style="margin-top:6px;color:#60646c;font-weight:650;">${escapeHtml(slot.instructor || '')} · ${escapeHtml(slot.date || '')} · ${escapeHtml(slot.start || '')} - ${escapeHtml(slot.end || '')}</div>
                </div>
                <button type="button" onclick="var modal=document.getElementById('permisDetailsModal'); if(modal) modal.remove();" style="width:34px;height:34px;border-radius:50%;border:0;background:#f5f5f7;color:#60646c;cursor:pointer;"><i class="fas fa-times"></i></button>
            </div>
            <div style="padding:8px 22px 22px;">
                ${candidateRows}
            </div>
        </div>
    `;
    document.body.appendChild(modal);
};

const LEGACY_INSTRUCTOR_KEYS = new Set(['sammy', 'daho', 'nail', 'mylene']);
const NEW_INSTRUCTOR_TIME_ROWS = [
    '07:00', '07:45', '08:30', '09:15',
    '10:00', '10:45', '11:30', '12:15',
    '13:00', '13:45', '14:30', '15:15',
    '16:00', '16:45', '17:30', '18:15'
];

function normalizeInstructorName(value) {
    return String(value || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
}

function isLegacyInstructorName(value) {
    return LEGACY_INSTRUCTOR_KEYS.has(normalizeInstructorName(value));
}

function usesInstructorCourseSchedule(instructor, dateStr = '') {
    return typeof window !== 'undefined'
        && Boolean(window.BreteuilLessonSchedule?.usesCourseSchedule(instructor, dateStr));
}

function getTimeRows(instructor, dateStr = '') {
    const key = normalizeInstructorName(instructor);
    if (usesInstructorCourseSchedule(instructor, dateStr)) {
        return window.BreteuilLessonSchedule.courseStarts(instructor, dateStr);
    }
    if (!isLegacyInstructorName(instructor)) {
        return typeof window !== 'undefined' && window.BreteuilLessonSchedule
            ? window.BreteuilLessonSchedule.courseStarts(instructor, dateStr) : NEW_INSTRUCTOR_TIME_ROWS;
    }
    if (key === 'sammy') {
        return ['07:00', '09:00', '11:00'];
    }
    if (key === 'daho') {
        // Daho: Lundi 17h-19h, Mardi-Vendredi 17h-19h, Samedi 7h-13h
        return ['07:00', '09:00', '11:00', '15:00', '17:00'];
    }
    if (key === 'nail') {
        return ['07:00', '09:00', '11:00', '13:00', '15:00|15:45', '15:45|16:30', '17:00'];
    }
    // TOUS les autres moniteurs (y compris les nouveaux créés dynamiquement) : 7h-19h
    return ['07:00', '09:00', '11:00', '13:00', '15:00', '17:00'];
}

function getEndForStart(instructor, start, dateStr = '') {
    const encodedEnd = slotStartCodeEnd(start);
    if (encodedEnd) return encodedEnd;
    start = slotStartCodeStart(start);
    const key = normalizeInstructorName(instructor);
    if (usesInstructorCourseSchedule(instructor, dateStr) || !isLegacyInstructorName(instructor)) {
        const [hours, minutes] = start.split(':').map(Number);
        const date = new Date();
        date.setHours(hours, minutes + 45, 0, 0);
        return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
    }
    if (key === 'sammy') {
        if (start === '07:00') return '09:00';
        if (start === '09:00') return '11:00';
        if (start === '11:00') return '13:00';
    }
    if (key === 'daho') {
        if (start === '07:00') return '09:00';
        if (start === '09:00') return '11:00';
        if (start === '11:00') return '13:00';
        if (start === '15:00') return '17:00';
        if (start === '17:00') return '19:00';
    }
    if (key === 'nail') {
        if (start === '07:00') return '09:00';
        if (start === '09:00') return '11:00';
        if (start === '11:00') return '13:00';
        if (start === '13:00') return '15:00';
        if (start === '15:00') return '15:45';
        if (start === '15:45') return '16:30';
        if (start === '17:00') return '19:00';
    }
    if (key === 'mylene') {
        if (start === '07:00') return '09:00';
        if (start === '09:00') return '11:00';
        if (start === '11:00') return '13:00';
        if (start === '13:00') return '15:00';
        if (start === '15:00') return '17:00';
        if (start === '17:00') return '19:00';
    }
    if (start === '13:00') return '15:00';
    if (start === '15:00') return '17:00';
    if (start === '17:00') return '19:00';
    return '';
}

// ── Auth Check ──
function requireMoniteur() {
    // Vérifier d'abord la nouvelle session instructors
    const instructorSession = sessionStorage.getItem('instructorSession');
    if (instructorSession) {
        try {
            const instructor = JSON.parse(instructorSession);
            return { 
                ok: true, 
                user: {
                    prenom: instructor.prenom,
                    nom: instructor.nom,
                    email: instructor.email,
                    // L'admin enregistre les créneaux sous le prénom (state.instructor = prénom)
                    // donc on filtre par prénom pour retrouver les créneaux du moniteur
                    instructor_name: instructor.prenom,
                    is_moniteur: true
                }
            };
        } catch (e) {
            console.error('Erreur parsing instructorSession:', e);
        }
    }
    
    // Fallback: ancien système avec localStorage
    const cached = window.authSession?.getCachedUser?.();
    if (cached) {
        const isInstructor = cached.role === 'instructor' || cached.is_moniteur || cached.instructor_name;
        return isInstructor ? {
            ok: true,
            user: {
                ...cached,
                instructor_name: cached.instructor_name || cached.prenom
            }
        } : { ok: false };
    }

    const raw = localStorage.getItem('ae_user') || sessionStorage.getItem('ae_user');
    if (!raw) return { ok: false };
    try {
        const user = JSON.parse(raw);
        if (user.role !== 'instructor' && !user.is_moniteur && !user.instructor_name) return { ok: false };
        return { ok: true, user: { ...user, instructor_name: user.instructor_name || user.prenom } };
    } catch (e) {
        return { ok: false };
    }
}

function logout() {
    window.authSession?.logout?.();
    sessionStorage.removeItem('instructorSession');
    localStorage.removeItem('ae_user');
    sessionStorage.removeItem('ae_user');
    window.location.href = 'index.html';
}

// ── Fetch Data ──
async function fetchMySlots(instructor, weekStart, weekEnd, isCurrent = () => true) {
    const token = window.authSession?.getToken?.();
    if (!token) throw new Error('AUTH_REQUIRED');
    const start = new Date(weekStart), end = new Date(weekEnd);
    end.setHours(23, 59, 59, 999);
    const params = new URLSearchParams({ instructor, start:start.toISOString(), end:end.toISOString() });
    const response = await fetch(`/.netlify/functions/instructor-planning-data?${params}`, {
        headers:{ Authorization:`Bearer ${token}` }, cache:'no-store'
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result?.ok) throw new Error(result?.error || 'INSTRUCTOR_PLANNING_FAILED');
    if (!isCurrent() || token !== window.authSession?.getToken?.()) return [];
    window.BreteuilLessonSchedule?.setInstructorProfiles([{
        prenom:instructor, extra_ten_minute_breaks:result.extra_ten_minute_breaks === true,
        no_automatic_breaks:result.no_automatic_breaks === true,
        break_schedule_history:result.break_schedule_history || []
    }]);
    return result.slots || [];
}

async function fetchCancellations(instructor) {
    return fetchInstructorInbox('cancellations');
}

async function fetchInstructorInbox(type) {
    const token = window.authSession?.getToken?.();
    if (!token) throw new Error('AUTH_REQUIRED');
    const result = await fetch(`/.netlify/functions/instructor-planning-data?type=${type}`, {
        headers: { Authorization: `Bearer ${token}` }
    });
    const data = await result.json();
    if (!result.ok || !data.ok) throw new Error(data.error || 'INSTRUCTOR_INBOX_FAILED');
    return data[type] || [];
}

// ── Render Planning ──
// COPIE EXACTE DU PLANNING ADMIN (version lecture seule pour moniteur)
function getPlanningDisplayRows(instructor, days, slots) {
    const rows = new Set();
    days.forEach((day) => {
        const dateStr = toInputDate(day);
        getTimeRows(instructor, dateStr).forEach((start) => {
            const end = getEndForStart(instructor, start, dateStr);
            if (end) rows.add(`${slotStartCodeStart(start)}|${end}`);
        });
        if (usesInstructorCourseSchedule(instructor, dateStr)) {
            window.BreteuilLessonSchedule.breaks(instructor, dateStr).forEach(({ start, end }) => rows.add(`${start}|${end}`));
        }
    });
    (slots || []).forEach((slot) => {
        if (!slot?.start_at || !slot?.end_at) return;
        const start = new Date(slot.start_at), end = new Date(slot.end_at);
        if (!days.some((day) => toInputDate(day) === toInputDate(start))) return;
        if (usesInstructorCourseSchedule(instructor, toInputDate(start))) return;
        const clock = (date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
        rows.add(`${clock(start)}|${clock(end)}`);
    });
    const minutes = (code) => {
        const [hours, mins] = slotStartCodeStart(code).split(':').map(Number);
        return hours * 60 + mins;
    };
    return Array.from(rows).sort((a, b) => minutes(a) - minutes(b)
        || minutes(slotStartCodeEnd(a)) - minutes(slotStartCodeEnd(b)));
}

function getPlanningActualSlots(slots, days) {
    const seen = new Set();
    return (slots || []).filter((slot) => {
        if (!slot?.start_at || !slot?.end_at || !days.some((day) => toInputDate(day) === toInputDate(new Date(slot.start_at)))) return false;
        const id = slot.id || `${slot.start_at}|${slot.end_at}|${slot.status}`;
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
    });
}

function renderPlanningExceptions(instructor, days, slots, renderedLessonIds = new Set()) {
    const clock = (value) => `${String(new Date(value).getHours()).padStart(2, '0')}:${String(new Date(value).getMinutes()).padStart(2, '0')}`;
    const exceptions = getPlanningActualSlots(slots, days).filter((slot) => {
        const dateStr = toInputDate(new Date(slot.start_at));
        if (slot.status === 'indisponible' && window.BreteuilLessonSchedule.instructorKey(instructor) === 'nail'
            && usesInstructorCourseSchedule(instructor, dateStr)) return false;
        return slot.status !== 'available' && !renderedLessonIds.has(slot.id || `${slot.start_at}|${slot.end_at}|${slot.status}`)
            && usesInstructorCourseSchedule(instructor, dateStr)
            && (toInputDate(new Date(slot.end_at)) !== dateStr
                || !window.BreteuilLessonSchedule.isCourseRange(instructor, clock(slot.start_at), clock(slot.end_at), dateStr));
    });
    if (!exceptions.length) return '';
    const cards = exceptions.map((slot) => {
        const date = new Date(slot.start_at), dateStr = toInputDate(date);
        const start = clock(slot.start_at), end = clock(slot.end_at);
        const dayIndex = days.findIndex((day) => toInputDate(day) === dateStr);
        const res = Array.isArray(slot.reservations) ? slot.reservations[0] : slot.reservations;
        let action = '', status = slot.status, label = '';
        if (status === 'permis') {
            label = 'Permis';
            action = `showPermisDetails('${encodeURIComponent(JSON.stringify({ notes: slot.notes || '',
                date: date.toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }), start, end, instructor })).replace(/'/g, '%27')}')`;
        } else if (status === 'indisponible') {
            label = 'Indisponible';
        } else {
            const absent = slot.attendance_status === 'absent' || slot.attendance?.status === 'absent' || res?.attendance?.status === 'absent';
            status = absent ? 'absent' : ['done', 'completed'].includes(status) || date.getTime() < Date.now() ? 'done' : 'booked';
            label = `${res?.first_name || ''} ${res?.last_name || ''}`.trim() || 'Élève';
            if (absent) label += ' · Absent';
            if (res) action = `showStudent(${JSON.stringify({ prenom: res.first_name, nom: res.last_name,
                email: res.email, telephone: res.telephone || res.phone || '', slotId: slot.id, reservationId: res.id, attendance: slot.attendance || res.attendance,
                date: dateStr, start, end })})`;
        }
        const isLesson = !['permis', 'indisponible'].includes(slot.status);
        const transmission = String(slot.transmission_type || res?.transmission_type || '').toLowerCase();
        const vehicleType = /auto|^ba$/.test(transmission) ? 'BA' : /manual|manuell|^bm$/.test(transmission) ? 'BM' : '';
        const transmissionClass = isLesson && vehicleType ? vehicleType === 'BA' ? 'transmission-auto' : 'transmission-manual' : '';
        const identity = slot.id || `${slot.start_at}|${slot.end_at}|${slot.status}`;
        const preserved = window.BreteuilLessonSchedule.isPreservedLesson?.(instructor, dateStr, start, end, slot.id) === true;
        return `<div class="ev ${status} ${transmissionClass} planning-exception" data-slot-id="${escapeHtml(identity)}" data-day-index="${dayIndex}" style="min-height:0;min-width:0;width:100%;display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:10px 12px" ${action ? `onclick="${escapeHtml(action)}"` : ''}><span>${escapeHtml(date.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }))}</span><strong class="ev-time">${start} – ${end}</strong><span class="ev-name">${escapeHtml(label)}${isLesson && vehicleType ? ` <span class="vehicle-badge">[${vehicleType}]</span>` : ''}</span>${isLesson && slot.birthday_on_lesson === true ? '<span class="planning-birthday">🥳🎉🎈 Anniversaire</span>' : ''}${isLesson && !preserved ? '<span class="planning-adjustment">À ajuster</span>' : ''}</div>`;
    }).join('');
    return `<section class="planning-exceptions" style="grid-column:1 / -1;margin-top:12px"><h3 style="font-size:1rem;margin:0 0 8px">Autres créneaux cette semaine</h3><div style="display:grid;gap:6px">${cards}</div></section>`;
}

function renderPlanning(grid, instructor, weekStart, slots, displayDays = null) {
    const days = displayDays || Array.from({ length: 7 }).map((_, i) => addDays(weekStart, i));
    const periods = [];
    days.forEach((day) => {
        const paused = usesInstructorCourseSchedule(instructor, toInputDate(day));
        let period = periods[periods.length - 1];
        if (!period || period.paused !== paused) periods.push(period = { paused, days: [] });
        period.days.push(day);
    });
    if (!displayDays && periods.length > 1) {
        grid.replaceChildren();
        const mobile = document.getElementById('planningMobile');
        const mobileDays = [];
        periods.forEach((period) => {
            const actual = getPlanningActualSlots(slots, period.days);
            const closedSunday = period.days.every(day => day.getDay() === 0)
                && !actual.some(slot => !['available', 'indisponible'].includes(slot.status)
                    || String(slot.notes || '').includes('[ADMIN_OPEN]'));
            const section = document.createElement(closedSunday ? 'details' : 'section');
            section.className = `planning-period${closedSunday ? ' planning-period-closed' : ''}`;
            section.dataset.schedulePeriod = period.paused ? 'pauses' : 'historical';
            section.style.cssText = 'grid-column:1 / -1;min-width:0;margin-bottom:20px';
            const heading = document.createElement(closedSunday ? 'summary' : 'h3');
            const dateLabel = date => date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
            heading.textContent = `${dateLabel(period.days[0])}${period.days.length > 1 ? ` – ${dateLabel(period.days[period.days.length - 1])}` : ''} · ${closedSunday ? 'Fermé le dimanche' : period.paused ? 'Nouveaux horaires' : 'Horaires habituels'}`;
            heading.style.cssText = 'margin:0 0 14px;padding:8px 0;font-size:1rem;font-weight:700';
            const periodGrid = document.createElement('div');
            periodGrid.className = 'cal-grid planning-period-grid';
            renderPlanning(periodGrid, instructor, weekStart, slots, period.days);
            periodGrid.style.gridTemplateColumns = `60px repeat(${period.days.length}, minmax(130px, 1fr))`;
            periodGrid.style.minWidth = '0';
            section.appendChild(heading);
            section.appendChild(periodGrid);
            grid.appendChild(section);
            if (mobile) mobileDays.push(...mobile.children);
        });
        if (mobile) mobile.replaceChildren(...mobileDays);
        const lessons = getPlanningActualSlots(slots, days)
            .filter(slot => !['available', 'permis', 'indisponible'].includes(slot.status));
        document.getElementById('statWeek').textContent = lessons.length;
        document.getElementById('statToday').textContent = lessons.filter(slot => isToday(new Date(slot.start_at))).length;
        document.getElementById('statDone').textContent = lessons.filter(slot => slot.attendance_status !== 'absent' && slot.attendance?.status !== 'absent'
            && (new Date(slot.start_at).getTime() < Date.now() || ['done', 'completed'].includes(slot.status))).length;
        return;
    }
    
    const times = getPlanningDisplayRows(instructor, days, slots);
    const now = Date.now();
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTimestamp = today.getTime();

    // Build lookup map
    const slotMap = new Map();
    slots.forEach(slot => {
        const d = new Date(slot.start_at);
        const dateStr = toInputDate(d);
        const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        const id = buildSlotId(dateStr, timeStr);
        const sameStart = slotMap.get(id) || [];
        sameStart.push(slot);
        slotMap.set(id, sameStart);
    });

    // Stats
    let weekTotal = 0, todayTotal = 0, doneTotal = 0;

    // Header (identique à l'admin)
    const headerRow = [
        `<div class="cal-head corner"></div>`,
        ...days.map(d => {
            const todayClass = isToday(d) ? ' today' : '';
            return `<div class="cal-head${todayClass}">
                <div class="day-name">${formatDayName(d)}</div>
                <div class="day-num">${formatDayNum(d)}</div>
            </div>`;
        })
    ].join('');

    // These read-only cards always describe the actual lesson, even when it
    // occupies several new grid cells or shares one cell with another lesson.
    const actualSlots = getPlanningActualSlots(slots, days);
    const lessonIdentity = slot => slot.id || `${slot.start_at}|${slot.end_at}|${slot.status}`;
    const primaryLessonCells = new Map();
    const renderedLessonIds = new Set();
    actualSlots.filter(slot => !['available', 'permis', 'indisponible'].includes(slot.status)).forEach(slot => {
        const begin = new Date(slot.start_at), finish = new Date(slot.end_at), dateStr = toInputDate(begin);
        if (!usesInstructorCourseSchedule(instructor, dateStr)) return;
        let primary = null;
        for (const row of getTimeRows(instructor, dateStr)) {
            const start = slotStartCodeStart(row), end = getEndForStart(instructor, row, dateStr);
            if (!end || window.BreteuilLessonSchedule.breaks(instructor, dateStr).some(pause => pause.start === start && pause.end === end)) continue;
            const cellStart = new Date(`${dateStr}T${start}:00`).getTime(), cellEnd = new Date(`${dateStr}T${end}:00`).getTime();
            const intersection = Math.min(finish.getTime(), cellEnd) - Math.max(begin.getTime(), cellStart);
            if (intersection <= 0) continue;
            const exact = begin.getTime() === cellStart;
            if (!primary || exact && !primary.exact || exact === primary.exact && intersection > primary.intersection) {
                primary = { key: `${dateStr}|${start}|${end}`, exact, intersection };
            }
        }
        if (primary) primaryLessonCells.set(lessonIdentity(slot), primary.key);
    });
    const clock = (value) => `${String(new Date(value).getHours()).padStart(2, '0')}:${String(new Date(value).getMinutes()).padStart(2, '0')}`;
    function lessonCard(slot, dayIndex) {
        const actualDate = new Date(slot.start_at);
        const actualDateStr = toInputDate(actualDate);
        const actualStart = clock(slot.start_at), actualEnd = clock(slot.end_at);
        const isPermis = slot.status === 'permis';
        const isIndisponible = slot.status === 'indisponible';
        const isConges = isIndisponible && String(slot.notes || '').includes('CONGÉS');
        const res = Array.isArray(slot.reservations) ? slot.reservations[0] : slot.reservations;
        const isLesson = !isPermis && !isIndisponible;
        const isAbsent = isLesson && (slot.attendance_status === 'absent' || slot.attendance?.status === 'absent' || res?.attendance?.status === 'absent');
        const isDone = isLesson && !isAbsent && (actualDate.getTime() < now || ['done', 'completed'].includes(slot.status));
        const isOffGrid = isLesson && usesInstructorCourseSchedule(instructor, actualDateStr)
            && window.BreteuilLessonSchedule.isPreservedLesson?.(instructor, actualDateStr, actualStart, actualEnd, slot.id) !== true
            && (toInputDate(new Date(slot.end_at)) !== actualDateStr
                || !window.BreteuilLessonSchedule.isCourseRange(instructor, actualStart, actualEnd, actualDateStr));
        const transmission = String(slot.transmission_type || res?.transmission_type || '').toLowerCase();
        const vehicleType = /auto|^ba$/.test(transmission) ? 'BA' : /manual|manuell|^bm$/.test(transmission) ? 'BM' : '';
        const transmissionClass = vehicleType === 'BA' ? 'transmission-auto' : vehicleType === 'BM' ? 'transmission-manual' : '';
        const statusClass = isConges ? 'conges' : isIndisponible ? 'indisponible' : isPermis ? 'permis' : isAbsent ? 'absent' : isDone ? 'done' : 'booked';
        const reason = String(slot.notes || '').replace('INDISPONIBLE - ', '').replace('CONGÉS - ', '').trim();
        const statusLabel = isConges ? `CONGÉS${reason ? `<br><small>${escapeHtml(reason)}</small>` : ''}`
            : isIndisponible ? `INDISPONIBLE${reason ? `<br><small>${escapeHtml(reason)}</small>` : ''}`
                : isPermis ? renderPermisLabel(slot.notes) : isAbsent ? 'ABSENT' : vehicleType || 'BM/BA';
        const name = res && isLesson ? `${res.first_name || ''} ${res.last_name || ''}`.trim() : '';
        const studentData = res && isLesson ? { prenom: res.first_name, nom: res.last_name, email: res.email, telephone: res.telephone || res.phone || '',
            slotId: slot.id, reservationId: res.id, attendance: slot.attendance || res.attendance,
            date: actualDateStr, start: actualStart, end: actualEnd } : null;
        const permisData = isPermis ? encodeURIComponent(JSON.stringify({ notes: slot.notes || '',
            date: actualDate.toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }),
            start: actualStart, end: actualEnd, instructor })).replace(/'/g, '%27') : '';
        const action = isPermis ? `showPermisDetails('${permisData}')` : studentData ? `showStudent(${JSON.stringify(studentData)})` : '';
        const identity = slot.id || `${slot.start_at}|${slot.end_at}|${slot.status}`;
        return `<div class="ev ${statusClass} ${transmissionClass}${slot.overlappingBooking ? ' planning-overlap' : ''}" data-slot-id="${escapeHtml(identity)}" data-slot-date="${actualDateStr}" data-slot-start="${actualStart}" data-slot-end="${actualEnd}" data-day-index="${dayIndex}" ${action ? `onclick="${escapeHtml(action)}"` : ''}>
            <div class="ev-status">${statusLabel}</div><div class="ev-time">${actualStart} – ${actualEnd}</div>
            ${isLesson && slot.birthday_on_lesson === true ? '<span class="planning-birthday">🥳🎉🎈 Anniversaire</span>' : ''}
            ${name ? `<div class="ev-name">${escapeHtml(name)}${vehicleType ? ` <span class="vehicle-badge">[${vehicleType}]</span>` : ''}</div>` : ''}
            ${isOffGrid ? '<span class="planning-adjustment">À ajuster</span>' : ''}
        </div>`;
    }
    const bodyRows = times.map((start, rowIndex) => {
        const bookingStart = slotStartCodeStart(start);
        const rowEnd = slotStartCodeEnd(start);
        const nextStart = rowIndex + 1 < times.length ? slotStartCodeStart(times[rowIndex + 1]) : '';
        const startLabel = bookingStart.replace(/^0(?=\d:)/, '').replace(':', 'h');
        const showEnd = rowEnd && (!nextStart || rowEnd !== nextStart);
        const endLabel = rowEnd ? rowEnd.replace(/^0(?=\d:)/, '').replace(':', 'h') : '';
        const timeCell = `<div class="cal-time"><span class="time-boundary-start" data-time="${bookingStart}">${startLabel}</span>${showEnd ? `<span class="time-boundary-end${nextStart ? ' time-boundary-end-gap' : ''}" data-time="${rowEnd}">${endLabel}</span>` : ''}</div>`;
        const dayCells = days.map((day, dayIndex) => {
            const dateStr = toInputDate(day);
            const end = getEndForStart(instructor, start, dateStr);
            const sameStart = slotMap.get(buildSlotId(dateStr, bookingStart)) || [];
            const stored = sameStart.find(slot => clock(slot.end_at) === end) || sameStart[0];
            const storedEnd = stored?.end_at ? clock(stored.end_at) : '';
            const alignedLesson = stored && usesInstructorCourseSchedule(instructor, dateStr)
                && window.BreteuilLessonSchedule.isCourseRange(instructor, bookingStart, storedEnd, dateStr);
            const storedMatchesRow = stored?.end_at && toInputDate(new Date(stored.end_at)) === dateStr
                && (new Date(stored.end_at).getTime() === new Date(`${dateStr}T${end}:00`).getTime() || alignedLesson);
            const isPause = usesInstructorCourseSchedule(instructor, dateStr)
                && window.BreteuilLessonSchedule.breaks(instructor, dateStr).some(pause => pause.start === bookingStart && pause.end === end);
            if (isPause) return `<div class="cal-cell" data-day-index="${dayIndex}"><div class="ev planning-pause"><span class="ev-icon"><i class="fas fa-mug-hot"></i></span><div class="ev-status">PAUSE</div><div class="ev-time">${bookingStart} – ${end}</div></div></div>`;
            const isScheduledRow = getTimeRows(instructor, dateStr).some(row => slotStartCodeStart(row) === bookingStart
                && getEndForStart(instructor, row, dateStr) === end);
            if (!isScheduledRow && !storedMatchesRow) return `<div class="cal-cell" data-day-index="${dayIndex}"></div>`;
            const cellStart = new Date(`${dateStr}T${bookingStart}:00`).getTime();
            const cellEnd = new Date(`${dateStr}T${end}:00`).getTime();
            const overlappingSlots = actualSlots.filter(slot => slot.status !== 'available'
                && new Date(slot.start_at).getTime() < cellEnd && new Date(slot.end_at).getTime() > cellStart);
            const cellKey = `${dateStr}|${bookingStart}|${end}`;
            const nailCellHasLesson = usesInstructorCourseSchedule(instructor, dateStr)
                && window.BreteuilLessonSchedule.instructorKey(instructor) === 'nail'
                && overlappingSlots.some(slot => !['permis', 'indisponible'].includes(slot.status));
            const hasExamAndAnotherBlock = overlappingSlots.some(slot => slot.status === 'permis')
                && overlappingSlots.some(slot => slot.status !== 'permis');
            const displayedSlots = usesInstructorCourseSchedule(instructor, dateStr)
                ? overlappingSlots.filter(slot => slot.status === 'permis' || !nailCellHasLesson && slot.status === 'indisponible'
                    || primaryLessonCells.get(lessonIdentity(slot)) === cellKey)
                : hasExamAndAnotherBlock ? overlappingSlots : storedMatchesRow && stored?.status !== 'available' ? [stored] : [];
            const cards = displayedSlots.map(slot => {
                if (!['permis', 'indisponible'].includes(slot.status)) renderedLessonIds.add(lessonIdentity(slot));
                const primary = new Date(slot.start_at).getTime() === cellStart
                    && (new Date(slot.end_at).getTime() === cellEnd || storedMatchesRow && slot === stored);
                return lessonCard(primary ? slot : { ...slot, overlappingBooking: true }, dayIndex);
            }).join('');
            const isOpening = storedMatchesRow && stored?.status === 'available'
                && String(stored.notes || '').includes('[ADMIN_OPEN]');
            const defaultClosed = window.BreteuilLessonSchedule?.isDefaultUnavailable(instructor, dateStr, bookingStart);
            const nailGridBlocks = usesInstructorCourseSchedule(instructor, dateStr)
                && window.BreteuilLessonSchedule.instructorKey(instructor) === 'nail'
                && overlappingSlots.length > 0 && overlappingSlots.every(slot => slot.status === 'indisponible');
            const closed = (defaultClosed || nailGridBlocks) && !isOpening;
            const free = '<div class="ev ' + (closed ? 'indisponible' : 'available') + '"><div class="ev-status">' + (closed ? 'Indisponible' : 'Libre') + '</div><div class="ev-time">' + bookingStart + ' – ' + end + '</div></div>';
            const occupied = !cards && overlappingSlots.length
                ? usesInstructorCourseSchedule(instructor, dateStr)
                    ? `<div class="ev planning-continuation" data-occupied-slot-ids="${escapeHtml(JSON.stringify(overlappingSlots.map(lessonIdentity)))}" title="Ce cours est déjà réservé"><div class="ev-status">INDISPONIBLE<br><small>Cours réservé</small></div><div class="ev-time">${bookingStart} – ${end}</div></div>`
                    : `<div class="ev indisponible"><div class="ev-status">INDISPONIBLE<br><small>Séance déjà planifiée</small></div><div class="ev-time">${bookingStart} – ${end}</div></div>` : '';
            return `<div class="cal-cell${isToday(day) ? ' today-col' : ''}${!nailGridBlocks && displayedSlots.length > 1 ? ' planning-shared-cell' : ''}" data-day-index="${dayIndex}">${nailGridBlocks ? free : cards || occupied || free}</div>`;
        }).join('');
        return timeCell + dayCells;
    }).join('');

    grid.innerHTML = headerRow + bodyRows + renderPlanningExceptions(instructor, days, slots, renderedLessonIds);
    const actualLessons = getPlanningActualSlots(slots, days)
        .filter((slot) => !['available', 'permis', 'indisponible'].includes(slot.status));
    weekTotal = actualLessons.length;
    todayTotal = actualLessons.filter((slot) => isToday(new Date(slot.start_at))).length;
    doneTotal = actualLessons.filter((slot) => slot.attendance_status !== 'absent' && slot.attendance?.status !== 'absent'
        && (new Date(slot.start_at).getTime() < now || ['done', 'completed'].includes(slot.status))).length;

    const mobile = document.getElementById('planningMobile');
    if (mobile) {
        mobile.replaceChildren();
        days.forEach((day, index) => {
            const section = document.createElement('section');
            section.className = `agenda-day${isToday(day) ? ' today' : ''}`;
            const heading = document.createElement('h3');
            heading.textContent = day.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
            section.appendChild(heading);
            const events = document.createElement('div');
            events.className = 'agenda-events';
            const seenSlots = new Set();
            function appendActualEvent(event) {
                const identity = event.dataset.slotId;
                if (identity && seenSlots.has(identity)) return;
                if (identity) seenSlots.add(identity);
                events.appendChild(event.cloneNode(true));
            }
            grid.querySelectorAll(`.cal-cell[data-day-index="${index}"] .ev:not(.available):not(.planning-continuation)`).forEach(appendActualEvent);
            grid.querySelectorAll(`.planning-exception[data-day-index="${index}"]`).forEach(appendActualEvent);
            if (!events.children.length) {
                const empty = document.createElement('p');
                empty.className = 'agenda-empty';
                empty.textContent = 'Aucune séance prévue';
                section.appendChild(empty);
            } else {
                section.appendChild(events);
            }
            mobile.appendChild(section);
        });
    }
    [grid, mobile].filter(Boolean).forEach((container) => {
        container.querySelectorAll('.ev[onclick]').forEach((event) => {
            event.tabIndex = 0;
            event.setAttribute('role', 'button');
            event.setAttribute('aria-label', event.textContent.trim().replace(/\s+/g, ' '));
            event.addEventListener('keydown', (keyEvent) => {
                if (keyEvent.key !== 'Enter' && keyEvent.key !== ' ') return;
                keyEvent.preventDefault();
                event.click();
            });
        });
    });

    // Update stats
    document.getElementById('statWeek').textContent = weekTotal;
    document.getElementById('statToday').textContent = todayTotal;
    document.getElementById('statDone').textContent = doneTotal;
}

// ── Render Cancellations ──
function renderCancellations(container, cancellations) {
    if (!cancellations.length) {
        container.innerHTML = `<div class="empty-state"><i class="fas fa-calendar-check"></i><p>Aucune annulation récente</p></div>`;
        return;
    }

    document.getElementById('statCancelled').textContent = cancellations.length;

    container.innerHTML = cancellations.map(c => {
        const res = c.reservations;
        const name = res ? `${res.first_name || ''} ${res.last_name || ''}`.trim() : 'Élève';
        const date = new Date(c.created_at).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

        return `
            <div class="list-item">
                <div class="item-icon red"><i class="fas fa-calendar-times"></i></div>
                <div class="item-content">
                    <div class="item-title">${escapeHtml(name)}</div>
                    <div class="item-subtitle">${escapeHtml(c.reason || 'Annulation de cours')}</div>
                </div>
                <div class="item-time">${date}</div>
            </div>
        `;
    }).join('');
}

function setExpenseFeedback(message, type = '') {
    const feedback = document.getElementById('expenseFeedback');
    if (!feedback) return;
    feedback.textContent = message || '';
    feedback.className = `expense-feedback ${type}`;
}

function formatExpenseMotif(motif) {
    return String(motif || 'Frais vehicule').split('|').map((part) => part.trim());
}

let instructorExpenseReceipt = null;
let instructorExpenseSaving = false;

function instructorExpenseToday() {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(new Date());
}

function instructorReceiptLink(value) {
    if (typeof value !== 'string') return '';
    const embedded = /^data:(image\/jpeg|application\/pdf);base64,[a-z0-9+/]+={0,2}$/i.exec(value);
    if (embedded) {
        const extension = embedded[1].split('/')[1];
        return `<a href="${value}" download="justificatif.${extension}">Télécharger le justificatif</a>`;
    }
    try {
        const url = new URL(value);
        if (['https:', 'http:'].includes(url.protocol)) {
            return `<a href="${escapeHtml(url.href)}" target="_blank" rel="noopener">Voir le justificatif</a>`;
        }
    } catch (_) {}
    return '';
}

async function fetchInstructorExpenses() {
    const token = window.authSession?.getToken?.();
    if (!token) throw new Error('AUTH_REQUIRED');
    const response = await fetch('/.netlify/functions/instructor-expenses', {
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store'
    });
    const payload = await response.json().catch(() => ({ ok: false, error: 'INVALID_SERVER_RESPONSE' }));
    if (!response.ok || !payload.ok) throw new Error(payload.error || 'INSTRUCTOR_EXPENSES_FAILED');
    return payload.expenses || [];
}

function renderInstructorExpenses(expenses) {
    const container = document.getElementById('expenseHistory');
    if (!container) return;
    if (!expenses.length) {
        container.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-receipt"></i>
                <p>Aucun frais saisi pour le moment</p>
            </div>
        `;
        return;
    }
    container.innerHTML = expenses.map((expense) => {
        const parts = formatExpenseMotif(expense.motif);
        const title = parts.shift() || 'Frais vehicule';
        const date = expense.date ? new Date(`${expense.date}T12:00:00`).toLocaleDateString('fr-FR') : '-';
        const amount = Number(expense.montant || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
        const receiptLink = instructorReceiptLink(expense.photo_url);
        return `
            <div class="expense-history-item">
                <div>
                    <div class="expense-history-title">${escapeHtml(title)}</div>
                    <div class="expense-history-meta">${date}${parts.length ? ` · ${escapeHtml(parts.join(' · '))}` : ''}</div>
                    ${receiptLink ? `<div class="expense-history-meta">${receiptLink}</div>` : ''}
                </div>
                <div class="expense-history-amount">${amount}</div>
            </div>
        `;
    }).join('');
}

async function refreshInstructorExpenses() {
    try {
        renderInstructorExpenses(await fetchInstructorExpenses());
    } catch (error) {
        console.error('Error loading instructor expenses:', error);
        const container = document.getElementById('expenseHistory');
        if (container) {
            container.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-triangle-exclamation"></i>
                    <p>Impossible de charger les frais.</p>
                </div>
            `;
        }
    }
}

async function submitInstructorExpense(event) {
    event.preventDefault();
    if (instructorExpenseSaving || instructorExpenseReceipt?.isBusy() || instructorExpenseReceipt?.isBlocked()) return;
    const token = window.authSession?.getToken?.();
    if (!token) {
        setExpenseFeedback('Connexion moniteur introuvable. Reconnecte-toi.', 'error');
        return;
    }

    const form = event.currentTarget;
    const kind = document.getElementById('expenseKind')?.value || 'fuel';
    const body = {
        kind,
        plate: document.getElementById('expensePlate')?.value || '',
        date: document.getElementById('expenseDate')?.value || '',
        time: document.getElementById('expenseTime')?.value || '',
        amount: Number(document.getElementById('expenseAmount')?.value || 0),
        vendor: document.getElementById('expenseVendor')?.value || '',
        reference: document.getElementById('expenseReference')?.value || '',
        incident_type: document.getElementById('incidentType')?.value || '',
        photo_url: document.getElementById('expensePhoto')?.value || '',
        comment: document.getElementById('expenseComment')?.value || ''
    };

    const controls = [...form.querySelectorAll('input,select,textarea,button')].filter(control => !control.disabled);
    instructorExpenseSaving = true;
    controls.forEach(control => { control.disabled = true; });
    setExpenseFeedback('Envoi en cours...', '');
    try {
        body.attachmentDataUrl = await instructorExpenseReceipt?.readDataUrl() || '';
        const response = await fetch('/.netlify/functions/instructor-expenses', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(body)
        });
        const payload = await response.json().catch(() => ({ ok: false, error: 'INVALID_SERVER_RESPONSE' }));
        if (!response.ok || !payload.ok) throw new Error(payload.error || 'INSTRUCTOR_EXPENSE_FAILED');

        form.reset();
        const dateInput = document.getElementById('expenseDate');
        if (dateInput) dateInput.value = instructorExpenseToday();
        const incidentWrap = document.getElementById('incidentTypeWrap');
        if (incidentWrap) incidentWrap.style.display = 'none';
        setExpenseFeedback('Frais envoyé. Il est maintenant pris en compte dans la rentabilité admin.', 'success');
    } catch (error) {
        console.error('Error submitting instructor expense:', error);
        const messages = {
            MISSING_PLATE: "La plaque d'immatriculation est obligatoire.",
            INVALID_AMOUNT: 'Le montant doit être supérieur à 0.',
            INVALID_DATE: 'La date est invalide.',
            MISSING_INCIDENT_TYPE: "Précise le type d'incident.",
            INVALID_ATTACHMENT: 'Le justificatif est illisible. Reprends la photo ou choisis un JPG ou un PDF.',
            FILE_TOO_LARGE: 'Le justificatif est trop volumineux. Choisis un fichier plus léger.',
            INVALID_FILE_TYPE: 'Utilise une photo ou un PDF.',
            FILE_READ_FAILED: 'Impossible de lire le justificatif.'
        };
        setExpenseFeedback(messages[error.message] || "Impossible d'envoyer ce frais.", 'error');
    } finally {
        instructorExpenseSaving = false;
        controls.forEach(control => { control.disabled = false; });
    }
    refreshInstructorExpenses();
}

async function loadStudentLessonThemes(modal, section) {
    const heading = section.querySelector('h4');
    const content = section.querySelector('[data-lesson-theme-content]');
    const loading = document.createElement('p');
    loading.textContent = 'Chargement…';
    heading.textContent = 'Thèmes du cours';
    content.replaceChildren(loading);
    const token = window.authSession?.getToken?.();
    const isCurrent = () => loading.isConnected && modal.classList.contains('active')
        && token === window.authSession?.getToken?.();
    try {
        if (!token) throw new Error('AUTH_REQUIRED');
        const params = new URLSearchParams({ slot_id: section.dataset.lessonThemes, summary: '1' });
        if (section.dataset.lessonReservation) params.set('reservation_id', section.dataset.lessonReservation);
        const response = await fetch(`/.netlify/functions/instructor-lesson-report?${params}`, {
            headers: { Authorization: `Bearer ${token}` }, cache: 'no-store'
        });
        const data = await response.json();
        if (!isCurrent()) return;
        if (!response.ok || data.ok !== true || !Array.isArray(data.lesson?.objective_ids)
            || !Array.isArray(data.objectives)) throw new Error('LESSON_THEMES_UNAVAILABLE');
        const titles = new Map(data.objectives.map(({ id, title }) => [id, title]));
        const assigned = data.lesson.objective_ids.map(id => titles.get(id)).filter(Boolean);
        if (!assigned.length) {
            loading.textContent = data.lesson.choice_required ? 'En attente du choix de fin de forfait.'
                : data.lesson.pack_finish_choice === 'mock_exam' ? 'Examen blanc.'
                    : 'À préciser dans le compte rendu du cours.';
            return;
        }
        if (data.lesson.themes_source === 'programme') heading.textContent = 'Thèmes prévus au programme';
        if (data.lesson.themes_source === 'refinement') heading.textContent = 'Thèmes à retravailler';
        const list = document.createElement('ul');
        for (const title of assigned) {
            const item = document.createElement('li');
            item.textContent = title;
            list.appendChild(item);
        }
        content.replaceChildren(list);
    } catch {
        if (isCurrent()) loading.textContent = 'Thèmes indisponibles pour le moment.';
    }
}

// ── Show Student Modal ──
window.showStudent = function(student) {
    const modal = document.getElementById('studentModal');
    const details = document.getElementById('studentDetails');
    const slotPattern = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
    const slotId = slotPattern.test(student.slotUuid || '') ? student.slotUuid : student.slotId;
    const hasLesson = slotPattern.test(slotId || '');
    const reservationId = slotPattern.test(student.reservationId || '') ? student.reservationId : '';

    const actualLessonDate = /^\d{4}-\d{2}-\d{2}$/.test(String(student.date || ''))
        ? new Date(`${student.date}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) : '';
    details.innerHTML = `
        ${actualLessonDate ? `<div class="info-row"><span class="info-label">Séance</span><span class="info-value">${escapeHtml(actualLessonDate)}${student.start && student.end ? ` · ${escapeHtml(student.start)} – ${escapeHtml(student.end)}` : ''}</span></div>` : ''}
        ${hasLesson ? `<section class="student-lesson-themes" data-lesson-themes="${escapeHtml(slotId)}" data-lesson-reservation="${escapeHtml(reservationId)}">
            <h4>Thèmes du cours</h4>
            <div data-lesson-theme-content role="status"></div>
        </section>` : ''}
        <div class="info-row">
            <span class="info-label">Prénom</span>
            <span class="info-value">${escapeHtml(student.prenom || '-')}</span>
        </div>
        <div class="info-row">
            <span class="info-label">Nom</span>
            <span class="info-value">${escapeHtml(student.nom || '-')}</span>
        </div>
        <div class="info-row">
            <span class="info-label">Téléphone</span>
            <span class="info-value">${student.telephone || student.phone
                ? `<a href="tel:${escapeHtml(String(student.telephone || student.phone).replace(/[^+0-9]/g, ''))}">${escapeHtml(student.telephone || student.phone)}</a>`
                : 'Non renseigné'}</span>
        </div>
        <div class="info-row">
            <span class="info-label">Email</span>
            <span class="info-value"><a href="mailto:${escapeHtml(student.email || '')}">${escapeHtml(student.email || '-')}</a></span>
        </div>
    `;

    modal.classList.add('active');
    const themes = details.querySelector('[data-lesson-themes]');
    if (themes) void loadStudentLessonThemes(modal, themes);
    const updateAttendanceActions = result => {
        const absent = result?.attendance?.status === 'absent';
        student.attendance = result?.attendance || null;
        const report = details.querySelector('[data-lr-launch]');
        if (report) { report.disabled = absent; report.title = absent ? 'Annule le signalement d’absence pour compléter un compte rendu.' : ''; }
    };
    const isCurrent = () => modal.classList.contains('active');
    let fundedEvidence;
    window.BreteuilLessonAttendance?.mount(details, student, {
        isCurrent,
        onState: updateAttendanceActions,
        onChange: async result => {
            updateAttendanceActions(result);
            void fundedEvidence?.refresh();
            window.BreteuilLessonReports?.refreshPending?.({ invalidate: true });
            await window.refreshInstructorPlanning?.({background:true});
        }
    });
    fundedEvidence = window.BreteuilFundedTrainingEvidence?.mount(details, student, { isCurrent });
    window.evaluationProfile.mount(details, { ...student, role: 'instructor' }, 'append');
};

// ── Init ──
(function init() {
    const check = requireMoniteur();
    if (!check.ok) {
        window.location.href = 'index.html';
        return;
    }

    const user = check.user;
    const instructor = user.instructor_name || user.prenom;
    
    // Stocker le nom du moniteur dans localStorage pour les autres scripts
    localStorage.setItem('instructorName', instructor);
    console.log('💾 Instructor name saved to localStorage:', instructor);

    // Update UI with user info
    document.getElementById('userName').textContent = user.prenom || instructor;
    document.getElementById('userFullName').textContent = user.prenom || instructor;
    document.getElementById('userAvatar').textContent = (user.prenom || instructor).charAt(0).toUpperCase();

    // Elements
    const planningGrid = document.getElementById('planningGrid');
    const weekLabel = document.getElementById('weekLabel');
    const prevWeekBtn = document.getElementById('prevWeekBtn');
    const nextWeekBtn = document.getElementById('nextWeekBtn');
    const todayBtn = document.getElementById('todayBtn');
    const logoutBtn = document.getElementById('logoutBtn');
    const closeModal = document.getElementById('closeModal');
    const studentModal = document.getElementById('studentModal');
    window.addEventListener?.('breteuil:lesson-report-saved', event => {
        if (!studentModal.classList.contains('active')) return;
        const themes = studentModal.querySelector('[data-lesson-themes]');
        if (themes && themes.dataset.lessonThemes === event.detail?.slotId
            && (!themes.dataset.lessonReservation || !event.detail.reservationId
                || themes.dataset.lessonReservation === event.detail.reservationId)) {
            void loadStudentLessonThemes(studentModal, themes);
        }
    });
    const tabBtns = document.querySelectorAll('.topbar-tabs button');
    const annulationsList = document.getElementById('annulationsList');
    const expenseForm = document.getElementById('expenseForm');
    const expenseKind = document.getElementById('expenseKind');
    const incidentTypeWrap = document.getElementById('incidentTypeWrap');
    const expenseDate = document.getElementById('expenseDate');

    let state = {
        weekStart: getInitialInstructorPlanningWeek()
    };

    const planningMobile = document.getElementById('planningMobile');
    const planningFeedback = document.createElement('div');
    planningFeedback.id = 'instructorPlanningFeedback';
    planningFeedback.setAttribute('role', 'status');
    planningFeedback.setAttribute('aria-live', 'polite');
    planningFeedback.style.cssText = 'padding:12px 18px;font-size:.85rem;font-weight:600';
    planningFeedback.hidden = true;
    (planningGrid.closest('.calendar-scroll') || planningGrid).before(planningFeedback);
    let planningReadVersion = 0;
    let displayedPlanningWeek = null;
    let currentPlanningRead = null;
    const activePlanningReads = new Set();
    let planningReadFailed = false;
    let planningLoadedAt = 0;
    let refreshWhenVisible = false;

    function setPlanningBusy(busy) {
        const staleWeek = displayedPlanningWeek !== state.weekStart.getTime();
        [planningGrid, planningMobile].filter(Boolean).forEach(element => {
            element.setAttribute('aria-busy', String(busy));
            element.inert = staleWeek;
        });
    }

    function setPlanningFeedback(message, failed = false) {
        planningFeedback.replaceChildren();
        planningFeedback.hidden = !message;
        planningFeedback.setAttribute('role', failed ? 'alert' : 'status');
        planningFeedback.style.color = failed ? '#b91c1c' : '#087cff';
        if (!message) return;
        planningFeedback.append(document.createTextNode(message));
        if (failed) {
            const retry = document.createElement('button');
            retry.type = 'button'; retry.textContent = 'Réessayer';
            retry.style.cssText = 'margin-left:12px;padding:8px 12px;border:0;border-radius:6px;background:#087cff;color:#fff;font:inherit;cursor:pointer';
            retry.addEventListener('click', () => refreshPlanning());
            planningFeedback.appendChild(retry);
        }
    }

    function refreshPlanning({ background = false, automatic = false, force = false } = {}) {
        if (document.hidden) {
            refreshWhenVisible = true;
            return Promise.resolve(false);
        }
        if (automatic && (planningReadFailed || activePlanningReads.size)) return Promise.resolve(false);
        const weekStart = new Date(state.weekStart);
        const weekTime = weekStart.getTime();
        if (!force && currentPlanningRead?.weekTime === weekTime && activePlanningReads.has(currentPlanningRead.version)) {
            return currentPlanningRead.promise;
        }
        const version = ++planningReadVersion;
        const weekEnd = addDays(weekStart, 6);
        weekLabel.textContent = formatWeekLabel(weekStart, weekEnd);
        activePlanningReads.add(version);
        planningReadFailed = false;
        refreshWhenVisible = false;
        if (!background) setPlanningFeedback('Chargement du planning…');
        setPlanningBusy(true);
        const isCurrent = () => version === planningReadVersion && state.weekStart.getTime() === weekTime;
        const promise = (async () => {
            try {
                const slots = await fetchMySlots(instructor, weekStart, weekEnd, isCurrent);
                if (!isCurrent()) return false;
                renderPlanning(planningGrid, instructor, weekStart, slots);
                displayedPlanningWeek = weekTime;
                planningLoadedAt = Date.now();
                setPlanningBusy(false);
                setPlanningFeedback('');
                return true;
            } catch (err) {
                if (!isCurrent()) return false;
                console.error('Error loading planning:', err);
                planningReadFailed = true;
                setPlanningBusy(false);
                setPlanningFeedback('Le planning n’a pas pu être actualisé. Les cours affichés restent ceux du dernier chargement.', true);
                return false;
            } finally {
                activePlanningReads.delete(version);
            }
        })();
        currentPlanningRead = { version, weekTime, promise };
        return promise;
    }

    window.refreshInstructorPlanning = (options = {}) => refreshPlanning({ ...options, force: true });

    async function refreshCancellations() {
        try {
            const cancellations = await fetchCancellations(instructor);
            renderCancellations(annulationsList, cancellations);
        } catch (err) {
            console.error('Error loading cancellations:', err);
            annulationsList.innerHTML = '<p role="alert">Les annulations n’ont pas pu être chargées. Réessaie en ouvrant cet onglet.</p>';
        }
    }

    // Tab switching
    tabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            tabBtns.forEach(b => b.classList.remove('active'));
            btn.classList.add('active');

            document.querySelectorAll('.tab-content').forEach(t => t.classList.remove('active'));
            document.getElementById(`tab-${btn.dataset.tab}`).classList.add('active');

            if (btn.dataset.tab === 'annulations') refreshCancellations();
            if (btn.dataset.tab === 'frais') refreshInstructorExpenses();
        });
    });

    if (expenseDate) expenseDate.value = instructorExpenseToday();
    if (expenseKind && incidentTypeWrap) {
        expenseKind.addEventListener('change', () => {
            incidentTypeWrap.style.display = expenseKind.value === 'incident' ? '' : 'none';
        });
    }
    if (expenseForm) {
        instructorExpenseReceipt = window.AdminExpenseReceipt?.connect(expenseForm, instructorExpenseToday) || null;
        expenseForm.addEventListener('submit', submitInstructorExpense);
    }

    // Week navigation
    prevWeekBtn.addEventListener('click', () => {
        state.weekStart = addDays(state.weekStart, -7);
        refreshPlanning();
    });

    nextWeekBtn.addEventListener('click', () => {
        state.weekStart = addDays(state.weekStart, 7);
        refreshPlanning();
    });

    todayBtn.addEventListener('click', () => {
        state.weekStart = startOfWeek(new Date());
        refreshPlanning();
    });

    // Logout
    logoutBtn.addEventListener('click', logout);

    // Modal close
    closeModal.addEventListener('click', () => {
        studentModal.classList.remove('active');
    });
    studentModal.addEventListener('click', (e) => {
        if (e.target === studentModal) {
            studentModal.classList.remove('active');
        }
    });

    // Initial load
    refreshPlanning();
    
    // Vérifier les changements sans multiplier les lectures ni effacer une erreur.
    setInterval(() => {
        refreshPlanning({ background: true, automatic: true });
    }, 15000);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden && !planningReadFailed && (refreshWhenVisible || Date.now() - planningLoadedAt >= 15000)) {
            refreshPlanning({ background: true, automatic: true });
        }
    });
    
    // Charger les données de primes avec un délai pour s'assurer que le DOM est prêt
    setTimeout(() => {
        console.log('⏰ Attempting to load bonus progress...');
        if (typeof window.loadBonusProgress === 'function') {
            console.log('✅ loadBonusProgress function found, calling it...');
            window.loadBonusProgress();
        } else {
            console.error('❌ loadBonusProgress function not found!');
        }
    }, 500);
})();
