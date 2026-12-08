console.log('ADMIN-PLANNING.JS V80 CHARGE - DELEGATION ACTIVE');

function startOfWeek(date) {
    const d = new Date(date);
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    d.setHours(0, 0, 0, 0);
    return d;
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

function formatHeaderDate(dateObj) {
    return dateObj.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short' });
}

function formatWeekLabel(start, end) {
    const s = start.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
    const e = end.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' });
    return `${s} - ${e}`;
}

const INSTRUCTOR_NAME_ALIASES = new Map([
    ['mylene', 'Mylène'],
    ['mylène', 'Mylène'],
    ['myl?ne', 'Mylène'],
    ['myl?f?ne', 'Mylène'],
    ['sammy', 'Sammy'],
    ['nail', 'Nail'],
    ['daho', 'Daho']
]);

function normalizeInstructorKey(value) {
    return String(value || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
}

function normalizeInstructor(value) {
    const raw = String(value || '').trim();
    const key = normalizeInstructorKey(raw);
    return INSTRUCTOR_NAME_ALIASES.get(key) || raw || 'Mylène';
}

function buildSlotId(dateStr, startTime) {
    return `${dateStr}|${startTime}`;
}

// Variable d'état globale pour le planning
const LEGACY_INSTRUCTOR_KEYS = new Set(['mylene', 'mylène', 'myl?ne', 'sammy', 'nail', 'daho']);

function isLegacyInstructorName(value) {
    return LEGACY_INSTRUCTOR_KEYS.has(normalizeInstructorKey(value));
}

function isCourseBasedPack(value) {
    const id = String(value || '').toLowerCase().trim();
    return id.startsWith('tarif-');
}

function addMinutesToTime(start, minutes) {
    const [h, m] = String(start || '00:00').split(':').map(Number);
    const total = (h * 60) + (m || 0) + minutes;
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function buildTimeRows(start = '07:00', end = '19:00', stepMinutes = 120) {
    const rows = [];
    let current = start;
    while (current < end) {
        rows.push(current);
        current = addMinutesToTime(current, stepMinutes);
    }
    return rows;
}

function slotStartCodeStart(value) {
    return String(value || '').split('|')[0];
}

function slotStartCodeEnd(value) {
    const parts = String(value || '').split('|');
    return parts[1] || '';
}

function timeToMinutes(value) {
    const cleanValue = slotStartCodeStart(value);
    const [hours, minutes] = String(cleanValue || '00:00').split(':').map(Number);
    return ((hours || 0) * 60) + (minutes || 0);
}

function isCourseBasedStudent(student) {
    const explicitUnit = Number(student?.lesson_unit_minutes || 0);
    if (explicitUnit === 45 || explicitUnit === 120) return explicitUnit === 45;
    return isCourseBasedPack(student?.forfait || student?.pack || student?.pack_id);
}

function isCourseBasedInstructor(instructor) {
    return !isLegacyInstructorName(instructor);
}

function usesInstructorCourseSchedule(instructor, dateStr = '') {
    return typeof window !== 'undefined'
        && Boolean(window.BreteuilLessonSchedule?.usesCourseSchedule(instructor, dateStr));
}

function isWeekdayDateStr(dateStr) {
    if (!dateStr) return false;
    const date = new Date(`${dateStr}T00:00:00`);
    if (Number.isNaN(date.getTime())) return false;
    const day = date.getDay();
    return day >= 1 && day <= 5;
}

function isNailNewPackSlot(slotInfo) {
    const instructor = normalizeInstructor(slotInfo?.instructor || '');
    const start = slotStartCodeStart(slotInfo?.start || '');
    const end = String(slotInfo?.end || '');
    return instructor === 'Nail'
        && !usesInstructorCourseSchedule(instructor, slotInfo?.dateStr)
        && isWeekdayDateStr(slotInfo?.dateStr)
        && ((start === '15:00' && end === '15:45') || (start === '15:45' && end === '16:30'));
}

function lessonUnitsForDuration(student, hours) {
    const unitHours = isCourseBasedStudent(student) ? 0.75 : 1;
    return Math.max(0, Math.round((Number(hours) || 0) / unitHours));
}

function formatStudentBalance(student, value) {
    if (student?.lesson_format_needs_review) return 'Format &agrave; confirmer';
    const numeric = Math.max(0, Number(value) || 0);
    if (isCourseBasedStudent(student)) return `${Math.round(numeric)} cours`;
    return `${Number.isInteger(numeric) ? numeric : numeric.toFixed(1).replace('.', ',')}h`;
}

function studentUnitLabel(student, plural = true) {
    if (isCourseBasedStudent(student)) return 'cours';
    return plural ? 'heures' : 'heure';
}

function safePhoneHref(value) {
    const phone = String(value || '').replace(/[\s().-]/g, '');
    return /^\+?\d{6,15}$/.test(phone) ? 'tel:' + phone : '#';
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
                phone: String(candidate.phone || '').trim(),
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
    const candidate = { name: '', phone: '', email: '', transmission: '' };
    const candidates = [];

    parts.slice(1).forEach((part) => {
        if (/^Candidats?\s*:/i.test(part)) {
            part.replace(/^Candidats?\s*:\s*/i, '').split(',').map((name) => name.trim()).filter(Boolean).forEach((name) => {
                candidates.push({ name, phone: '', email: '', transmission: '' });
            });
        } else if (/^Eleve\s*:/i.test(part)) {
            candidate.name = part.replace(/^Eleve\s*:\s*/i, '').trim();
        } else if (/^Tel(?:ephone)?\s*:/i.test(part)) {
            candidate.phone = part.replace(/^Tel(?:ephone)?\s*:\s*/i, '').trim();
        } else if (/^Transmission\s*:/i.test(part)) {
            candidate.transmission = part.replace(/^Transmission\s*:\s*/i, '').trim();
        }
    });

    if (candidate.name || candidate.phone || candidate.transmission) candidates.unshift(candidate);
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

function renderExamLessonOverlap(booking) {
    return booking.exam_lesson_overlap_emails?.length
        ? '<span class="planning-exam-lesson-overlap">Cours au même créneau</span>'
        : '';
}

function canBookLessonFromExam(slot) {
    const role = window.authenticatedUser?.role || window.authSession?.getCachedUser?.()?.role;
    return role === 'admin' && !window.BreteuilLocalLessonSchedulePreview?.readOnly
        && Boolean(slot.slotId && slot.instructor && Date.parse(slot.start_at) > Date.now());
}

function examLessonOptions(student, exam, bookedSlots, now = Date.now()) {
    const examStart = new Date(exam.start_at);
    const examEnd = new Date(exam.end_at);
    if (!(examStart < examEnd) || examStart <= now) return [];
    const dateStr = toInputDate(examStart);
    if (examStart.getDay() === 0) return [];
    const blocked = Array.from(bookedSlots.values())
        .filter(slot => ['booked', 'done', 'completed', 'indisponible'].includes(slot.status));
    return getTimeRows(exam.instructor, dateStr).flatMap(row => {
        const start = slotStartCodeStart(row);
        const end = getEndForStart(exam.instructor, row, dateStr);
        if (!end) return [];
        const startAt = new Date(`${dateStr}T${start}:00`);
        const endAt = new Date(`${dateStr}T${end}:00`);
        const slotInfo = { instructor: exam.instructor, dateStr, start, end };
        if (startAt <= now || startAt >= examEnd || endAt <= examStart
            || bookingSlotError(student, exam.instructor, startAt, endAt, slotInfo)
            || blocked.some(slot => Date.parse(slot.start_at) < endAt && Date.parse(slot.end_at) > startAt)) return [];
        return [slotInfo];
    });
}

async function bookLessonFromExam(exam, candidate, modal, button, feedback) {
    if (button.disabled || !canBookLessonFromExam(exam)) return;
    const buttons = modal.querySelectorAll('[data-book-exam-lesson]');
    buttons.forEach(control => { control.disabled = true; });
    feedback.textContent = 'Vérification des créneaux…';
    try {
        const weekStart = startOfWeek(new Date(exam.start_at));
        const [profile, bookedSlots] = await Promise.all([
            fetchAdminPlanningData({ type: 'student-details', purpose: 'booking', email: candidate.email }),
            fetchBookedSlots(exam.instructor, weekStart, addDays(weekStart, 6))
        ]);
        if (!modal.isConnected) return;
        if (!profile.student) {
            feedback.textContent = 'Le dossier de cet élève est introuvable.';
            return;
        }
        const currentExam = Array.from(bookedSlots.values()).find(slot => slot.slot_uuid === exam.slotId && slot.status === 'permis');
        if (!currentExam || !parsePermisNotes(currentExam.notes).candidates.some(person => person.email.toLowerCase() === candidate.email.toLowerCase())) {
            feedback.textContent = 'Cet examen a changé. Rouvre sa fiche dans le planning.';
            return;
        }
        if (currentExam.exam_lesson_overlap_emails?.includes(candidate.email.toLowerCase())) {
            feedback.textContent = 'Cet élève a déjà un cours au même créneau.';
            return;
        }
        const ranges = examLessonOptions(profile.student, { ...currentExam, instructor: exam.instructor }, bookedSlots);
        if (!ranges.length) {
            feedback.textContent = 'Aucun créneau de cours compatible et libre pour ce moniteur pendant l’examen.';
            return;
        }
        feedback.textContent = '';
        const options = ranges.map(({ start, end }) => ({ value: start, label: `${start} – ${end}` }));
        const choice = await showAdminChoiceDialog({ title: 'Placer un cours', message: `${candidate.name || 'Élève'} · ${exam.instructor}`, options });
        const selected = ranges.find(({ start }) => start === choice);
        if (!selected || !modal.isConnected) return;
        const student = { ...profile.student, _reservations: profile.reservations || [] };
        if (await window.bookStudentOnSlot(student, selected)) modal.remove();
    } catch (error) {
        feedback.textContent = 'Impossible de vérifier le dossier ou le planning. Réessaie.';
        console.warn('Placement du cours depuis l’examen :', error.message);
    } finally {
        buttons.forEach(control => { control.disabled = false; });
    }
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
    const candidates = details.candidates.length ? details.candidates : [{ name: 'Eleve', phone: '', email: '', transmission: '' }];
    const lessonOverlapEmails = new Set(Array.isArray(slot.exam_lesson_overlap_emails) ? slot.exam_lesson_overlap_emails : []);
    const canBookLesson = canBookLessonFromExam(slot);
    const existing = document.getElementById('permisDetailsModal');
    if (existing) existing.remove();

    const candidateRows = candidates.map((candidate, index) => `
        <div style="padding:12px 0;border-top:1px solid #f0f0f0;">
            <div style="font-weight:800;color:#1d1d1f;font-size:0.98rem;">${escapeHtml(candidate.name || 'Eleve')}</div>
            ${lessonOverlapEmails.has(candidate.email.toLowerCase()) ? '<span class="planning-exam-lesson-overlap">Cours au même créneau</span>' : ''}
            <div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:7px;color:#60646c;font-size:0.86rem;">
                ${candidate.transmission ? `<span style="background:#f5f5f7;border-radius:999px;padding:5px 9px;font-weight:700;">${escapeHtml(candidate.transmission)}</span>` : ''}
                ${candidate.phone ? `<a href="${safePhoneHref(escapeHtml(candidate.phone))}" style="color:#f00078;text-decoration:none;font-weight:700;">${escapeHtml(candidate.phone)}</a>` : ''}
                ${candidate.email ? `<a href="${escapeHtml("mailto:" + encodeURIComponent(candidate.email))}" style="color:#60646c;text-decoration:none;">${escapeHtml(candidate.email)}</a>` : ''}
            </div>
            ${canBookLesson && candidate.email.includes('@') && !lessonOverlapEmails.has(candidate.email.toLowerCase())
                ? `<button type="button" class="planning-exam-lesson-button" data-book-exam-lesson="${index}">Placer un cours</button><p class="planning-exam-lesson-feedback" role="status"></p>` : ''}
        </div>
    `).join('');

    const modal = document.createElement('div');
    modal.id = 'permisDetailsModal';
    modal.style.cssText = 'position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.42);padding:20px;';
    modal.onclick = (event) => { if (event.target === modal) modal.remove(); };
    modal.innerHTML = `
        <div role="dialog" aria-modal="true" aria-labelledby="permisDetailsTitle" style="width:min(520px,94vw);max-height:88vh;overflow:auto;background:white;border-radius:18px;box-shadow:0 24px 80px rgba(0,0,0,0.22);">
            <div style="padding:20px 22px;border-bottom:1px solid #eee;display:flex;justify-content:space-between;gap:16px;align-items:start;">
                <div>
                    <div style="font-size:0.78rem;text-transform:uppercase;letter-spacing:0.04em;color:#86868b;font-weight:800;">Creneau permis</div>
                    <h3 id="permisDetailsTitle" style="margin:4px 0 0;font-size:1.25rem;color:#1d1d1f;">${escapeHtml(details.location || 'Lieu non precise')}</h3>
                    <div style="margin-top:6px;color:#60646c;font-weight:650;">${escapeHtml(slot.instructor || '')} · ${escapeHtml(slot.date || '')} · ${escapeHtml(slot.start || '')} - ${escapeHtml(slot.end || '')}</div>
                </div>
                <button type="button" onclick="var modal=document.getElementById('permisDetailsModal'); if(modal) modal.remove();" style="width:34px;height:34px;border-radius:50%;border:0;background:#f5f5f7;color:#60646c;cursor:pointer;"><i class="fas fa-times"></i></button>
            </div>
            <div style="padding:8px 22px 22px;">
                ${candidateRows}
                ${slot.slotId ? '<button type="button" id="cancelExamBlockButton" style="margin-top:14px;padding:10px 14px;border:1px solid #dc3545;border-radius:8px;background:white;color:#b42332;font-weight:700;cursor:pointer;"><i class="fas fa-trash-alt"></i> Supprimer cette date de permis</button>' : ''}
            </div>
        </div>
    `;
    document.body.appendChild(modal);
    modal.querySelectorAll('[data-book-exam-lesson]').forEach(button => button.addEventListener('click', () => {
        const candidate = candidates[Number(button.dataset.bookExamLesson)];
        void bookLessonFromExam(slot, candidate, modal, button, button.nextElementSibling);
    }));
    document.getElementById('cancelExamBlockButton')?.addEventListener('click', async (event) => {
        if (!confirm('Supprimer cette date de permis et les convocations associées pour tous les élèves de ce créneau ?')) return;
        const button = event.currentTarget;
        button.disabled = true;
        try {
            const token = window.authSession?.getToken?.();
            if (!token) throw new Error('Session expirée. Reconnecte-toi.');
            const res = await fetch('/.netlify/functions/admin-cancel-exam-block', {
                method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({ slot_id: slot.slotId })
            });
            const result = await res.json();
            if (!res.ok || !result.ok) throw new Error(result.error || 'EXAM_CANCEL_FAILED');
            modal.remove();
            window.refreshPlanningAfterChange?.({ removedSlotIds: [slot.slotId] });
            if (typeof window.loadExamRequests === 'function') {
                Promise.resolve(window.loadExamRequests()).catch(error => console.warn('Examen supprimé, demandes:', error));
            }
            alert('Date de permis supprimée. Préviens les élèves qui avaient déjà reçu leur convocation.');
        } catch (error) {
            alert(`Suppression impossible : ${error.message}`);
            button.disabled = false;
        }
    });
};

function studentPlanningMode(student) {
    if (student?.lesson_format_needs_review) return {
        key: 'review', label: 'FORMAT A CONFIRMER', shortLabel: 'A confirmer',
        description: 'Durée d’un cours non renseignée : vérifier le contrat d’origine avant de réserver. Ce message ne signifie pas que le paiement est absent.',
        color: '#92400e', bg: '#fef3c7', border: '#f59e0b', icon: 'fa-triangle-exclamation'
    };
    return isCourseBasedStudent(student)
        ? {
            key: 'course',
            label: 'COURS 45 MIN',
            shortLabel: '45 min',
            description: 'A placer uniquement avec les nouveaux moniteurs',
            color: '#047857',
            bg: '#d1fae5',
            border: '#10b981',
            icon: 'fa-stopwatch'
        }
        : {
            key: 'hour',
            label: 'HEURES 2H',
            shortLabel: '2h',
            description: 'A placer uniquement avec les moniteurs historiques',
            color: '#92400e',
            bg: '#fef3c7',
            border: '#f59e0b',
            icon: 'fa-clock'
        };
}

function studentPlanningModeBadge(student, compact = false) {
    const mode = studentPlanningMode(student);
    const padding = compact ? '0.14rem 0.45rem' : '0.28rem 0.6rem';
    const fontSize = compact ? '0.68rem' : '0.75rem';
    return `<span title="${escapeHtml(mode.description)}" style="display:inline-flex;align-items:center;gap:0.3rem;padding:${padding};background:${mode.bg};color:${mode.color};border:1px solid ${mode.border};border-radius:999px;font-size:${fontSize};font-weight:800;letter-spacing:0;text-transform:uppercase;white-space:nowrap;"><i class="fas ${mode.icon}"></i>${mode.label}</span>`;
}

function isStudentCompatibleWithInstructor(student, instructor, slotInfo = null) {
    if (student?.lesson_format_needs_review) return false;
    if (isNailNewPackSlot(slotInfo)) return isCourseBasedStudent(student);
    if (usesInstructorCourseSchedule(instructor, slotInfo?.dateStr || '')) return isCourseBasedStudent(student);
    return isCourseBasedStudent(student) === isCourseBasedInstructor(instructor);
}

function bookingSlotError(student, instructor, startAt, endAt, slotInfo = null) {
    if (student?.lesson_format_needs_review) return 'Le format du forfait doit être confirmé avant la réservation.';
    const minutes = (new Date(endAt) - new Date(startAt)) / 60000;
    const coursePack = isCourseBasedStudent(student);
    const dateStr = slotInfo?.dateStr || String(startAt || '').slice(0, 10);
    if (coursePack && usesInstructorCourseSchedule(instructor, dateStr)) {
        const start = slotInfo?.start || new Date(startAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
        const end = slotInfo?.end || new Date(endAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });
        if (!window.BreteuilLessonSchedule.isCourseRange(instructor, start, end, dateStr)) {
            return 'Choisis un créneau de cours qui respecte les pauses du moniteur.';
        }
    }
    if (!Number.isFinite(minutes) || !(coursePack ? [45, 90, 135] : [60, 120]).includes(minutes)) {
        return coursePack
            ? 'Ce créneau ne correspond pas à un cours de 45 minutes. Choisis un créneau de 45 minutes avec un moniteur compatible.'
            : 'Ce créneau ne correspond pas au format horaire de ce forfait. Choisis un créneau de 1 ou 2 heures avec un moniteur compatible.';
    }
    if (!isStudentCompatibleWithInstructor(student, instructor, slotInfo)) {
        return coursePack
            ? 'Ce forfait de 45 minutes doit être réservé avec un nouveau moniteur, ou sur le créneau dédié de Nail.'
            : 'Ce forfait horaire doit être réservé avec un moniteur du planning historique.';
    }
    return '';
}

function planningModeWarning(student, instructor) {
    if (isCourseBasedStudent(student)) {
        return `${student.prenom || 'Cet élève'} est en pack COURS 45 MIN. Normalement, il doit être placé avec un nouveau moniteur qui a des créneaux de 45 minutes.`;
    }
    return `${student.prenom || 'Cet élève'} est en ancien pack HEURES 2H. Normalement, il doit être placé avec un moniteur historique et des créneaux de 2h.`;
}
let state = {
    weekStart: startOfWeek(new Date()),
    instructor: 'Nail',
    instructors: [] // Liste des moniteurs chargés depuis Supabase
};

// Charger les moniteurs depuis Supabase
async function loadInstructors({ isCurrent = () => true } = {}) {
    console.log('?Y"" loadInstructors() appel?');
    try {
        console.log('?Y"? Requ?te serveur pour charger les moniteurs...');
        const payload = await fetchAdminPlanningData({ type: 'instructors' });
        if (!isCurrent()) return false;
        const data = payload.instructors || [];
        if (Array.isArray(payload.vehicles)) setPlanningVehicles(payload.vehicles);

        console.log('?Y"? Donn?es brutes re?ues de Supabase:', data);

        // Ajouter les moniteurs de la BDD à la liste
        state.instructors = data.filter(inst => !['daho', 'eric'].includes(normalizeInstructorKey(inst.prenom).replace(/[^a-z0-9]+/g, ' ').trim().split(' ')[0])).map(inst => ({
            name: `${inst.prenom} ${inst.nom}`,
            prenom: inst.prenom,
            id: inst.id,
            email: inst.email,
            preferred_automatic_vehicle_id: inst.preferred_automatic_vehicle_id || null,
            extra_ten_minute_breaks: inst.extra_ten_minute_breaks === true,
            no_automatic_breaks: inst.no_automatic_breaks === true,
            break_schedule_history: inst.break_schedule_history || []
        }));

        window.BreteuilLessonSchedule?.setInstructorProfiles(state.instructors);

        console.log('Moniteurs chargés et mappés:', state.instructors);

        // Mettre à jour l'interface
        updateInstructorButtons();
        updateInstructorSelects();
        return true;
    } catch (err) {
        console.error('Exception chargement moniteurs:', err);
        return false;
    }
}

window.refreshPlanningInstructors = loadInstructors;

// Ajouter les boutons des nouveaux moniteurs SANS toucher aux boutons existants
function updateInstructorButtons() {
    const segment = document.getElementById('instructorSegment');
    if (!segment) return;
    segment.querySelectorAll('button[data-instructor]').forEach(button => {
        if (['daho', 'eric'].includes(normalizeInstructorKey(button.dataset.instructor).replace(/[^a-z0-9]+/g, ' ').trim().split(' ')[0])) button.remove();
    });

    state.instructors.forEach(inst => {
        // Vérifier si un bouton existe déjà pour ce moniteur
        const existing = segment.querySelector(`button[data-instructor="${inst.prenom}"]`);
        if (existing) return;

        // Créer et ajouter le bouton du nouveau moniteur.
        // Pas de listener individuel : la délégation d'événement sur
        // #instructorSegment (voir IIFE) gère tous les clics.
        const btn = document.createElement('button');
        btn.dataset.instructor = inst.prenom;
        btn.textContent = inst.prenom;
        segment.appendChild(btn);
        console.log('?z. Bouton moniteur ajouté:', inst.prenom);
    });
}

// Mettre à jour les selects de moniteurs dans les modals
function updateInstructorSelects() {
    const selects = ['permisInstructor', 'examDateInstructor', 'indisponibleInstructor', 'congesInstructor'];
    
    selects.forEach(selectId => {
        const select = document.getElementById(selectId);
        if (!select) return;

        const previousValue = select.value;
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = 'Sélectionner un moniteur';
        select.replaceChildren(placeholder);

        state.instructors.forEach(inst => {
            const option = document.createElement('option');
            option.value = inst.prenom;
            option.textContent = inst.name || inst.prenom;
            select.appendChild(option);
        });

        select.value = state.instructors.some(inst => inst.prenom === previousValue) ? previousValue : '';
    });
}

function getTimeRows(instructor, dateStr = '') {
    if (usesInstructorCourseSchedule(instructor, dateStr)) {
        return window.BreteuilLessonSchedule.courseStarts(instructor, dateStr);
    }
    if (!isLegacyInstructorName(instructor)) {
        return typeof window !== 'undefined' && window.BreteuilLessonSchedule
            ? window.BreteuilLessonSchedule.courseStarts(instructor, dateStr)
            : buildTimeRows('07:00', '19:00', 45);
    }

    if (instructor === 'Sammy') {
        return ['07:00', '09:00', '11:00'];
    }
    if (instructor === 'Daho') {
        // Daho: Lundi 15h-17h, Mardi-Vendredi 17h-19h, Samedi 7h-13h
        return ['07:00', '09:00', '11:00', '15:00', '17:00'];
    }
    if (instructor === 'Nail') {
        return ['07:00', '09:00', '11:00', '13:00', '15:00|15:45', '15:45|16:30', '17:00'];
    }
    // Anciens moniteurs: créneaux historiques de 2h.
    return ['07:00', '09:00', '11:00', '13:00', '15:00', '17:00'];
}

function getEndForStart(instructor, start, dateStr = '') {
    const encodedEnd = slotStartCodeEnd(start);
    if (encodedEnd) return encodedEnd;
    start = slotStartCodeStart(start);

    if (usesInstructorCourseSchedule(instructor, dateStr) || !isLegacyInstructorName(instructor)) {
        return addMinutesToTime(start, 45);
    }

    if (instructor === 'Sammy') {
        if (start === '07:00') return '09:00';
        if (start === '09:00') return '11:00';
        if (start === '11:00') return '13:00';
    }
    if (instructor === 'Daho') {
        // Daho: créneaux de 2h
        if (start === '07:00') return '09:00';
        if (start === '09:00') return '11:00';
        if (start === '11:00') return '13:00';
        if (start === '15:00') return '17:00';
        if (start === '17:00') return '19:00';
    }
    if (instructor === 'Nail') {
        if (start === '15:45') return '16:30';
        if (start === '15:00' && isWeekdayDateStr(dateStr)) return '15:45';
    }
    // Pour tous les autres moniteurs historiques: créneaux de 2h
    if (start === '07:00') return '09:00';
    if (start === '09:00') return '11:00';
    if (start === '11:00') return '13:00';
    if (start === '13:00') return '15:00';
    if (start === '15:00') return '17:00';
    if (start === '17:00') return '19:00';
    return '';
}

window.getTimeRows = getTimeRows;
window.getEndForStart = getEndForStart;

function setFeedback(el, text, type) {
    if (!el) return;
    el.textContent = text || '';
    el.className = `feedback${type ? ` ${type}` : ''}`;
}

function requireAdmin() {
    const user = window.authenticatedUser;
    if (!user || !['admin','secretary'].includes(user.role)) return { ok: false, error: new Error('NOT_AUTHORIZED') };
    return { ok: true, email: user.email };
}

function logout() {
    if (window.authSession?.logout) {
        window.authSession.logout();
    }
    localStorage.removeItem('ae_user');
    localStorage.removeItem('ae_access_token');
    sessionStorage.removeItem('ae_user');
    sessionStorage.removeItem('ae_access_token');
    window.location.href = 'index.html';
}

function getAdminAuthHeaders() {
    const token = window.authSession?.getToken?.();
    if (!token) throw new Error('AUTH_REQUIRED');
    return { Authorization: `Bearer ${token}` };
}

const adminPlanningDataInFlight = new Map();
let adminPlanningDataGeneration = 0;
window.invalidateAdminPlanningData = function({ studentIndex = true } = {}) {
    adminPlanningDataGeneration++;
    adminPlanningDataInFlight.clear();
    if (studentIndex) {
        studentSearchCache.loadedAt = 0;
        studentSearchCache.loading = null;
    }
    window.dispatchEvent?.(new Event('admin-planning-data-changed'));
};

function isTemporaryAdminPlanningFailure(status, payload) {
    if ([502, 503, 504].includes(status)) return true;
    const message = typeof payload?.error === 'string' ? payload.error : '';
    return message === 'ADMIN_PLANNING_TEMPORARILY_UNAVAILABLE'
        || (status === 500 && /<(?:!doctype|html|head|body)\b/i.test(message)
            && /\b50[234]\b/.test(message));
}

function adminPlanningReadError(response, payload) {
    const temporary = isTemporaryAdminPlanningFailure(response.status, payload);
    const message = typeof payload?.error === 'string' && !/<(?:!doctype|html|head|body)\b/i.test(payload.error)
        ? payload.error : 'INVALID_SERVER_RESPONSE';
    const error = new Error(temporary ? 'ADMIN_PLANNING_TEMPORARILY_UNAVAILABLE' : message);
    error.status = response.status;
    error.payload = temporary ? { ok: false, error: error.message } : { ...payload, error: message };
    error.temporary = temporary;
    return error;
}

function fetchAdminPlanningData(params) {
    const query = new URLSearchParams(params);
    query.sort();
    const headers = getAdminAuthHeaders();
    const key = headers.Authorization + '\n' + query.toString();
    if (adminPlanningDataInFlight.has(key)) return adminPlanningDataInFlight.get(key);
    const pending = (async () => {
    // Retry a temporary read once. Mutating actions use postAdminAction and
    // must never be repeated automatically after an uncertain response.
    for (let attempt = 0; attempt < 2; attempt++) {
        if (getAdminAuthHeaders().Authorization !== headers.Authorization) throw new Error('AUTH_REQUIRED');
        let response;
        try {
            response = await fetch(`/.netlify/functions/admin-planning-data?${query.toString()}`, {
                method: 'GET',
                headers,
                cache: 'no-store'
            });
        } catch (cause) {
            if (getAdminAuthHeaders().Authorization !== headers.Authorization) throw new Error('AUTH_REQUIRED');
            if (!/failed to fetch|fetch failed|networkerror|network request failed|load failed/i.test(String(cause?.message || ''))) throw cause;
            const error = new Error('ADMIN_PLANNING_TEMPORARILY_UNAVAILABLE');
            error.temporary = true;
            if (attempt) throw error;
            await new Promise(resolve => setTimeout(resolve, 600));
            continue;
        }
        const body = await response.json().catch(() => null);
        const payload = body && typeof body === 'object' && !Array.isArray(body)
            ? body : { ok: false, error: 'INVALID_SERVER_RESPONSE' };
        if (getAdminAuthHeaders().Authorization !== headers.Authorization) throw new Error('AUTH_REQUIRED');
        if (response.ok && payload.ok) return payload;
        const error = adminPlanningReadError(response, payload);
        if (!error.temporary || attempt) throw error;
        await new Promise(resolve => setTimeout(resolve, 600));
    }
    })().finally(() => {
        if (adminPlanningDataInFlight.get(key) === pending) adminPlanningDataInFlight.delete(key);
    });
    adminPlanningDataInFlight.set(key, pending);
    return pending;
}

function setQuickStatValue(id, value) {
    const element = document.getElementById(id);
    if (!element) return;
    element.textContent = String(Math.max(0, Number(value) || 0));
}

let adminQuickStatsLoading = null;
let adminQuickStatsLoadedAt = 0;
function loadAdminQuickStats() {
    if (adminQuickStatsLoading) return adminQuickStatsLoading;
    if (Date.now() - adminQuickStatsLoadedAt < 30000) return Promise.resolve();
    adminQuickStatsLoading = fetchAdminQuickStats().then(() => {
        adminQuickStatsLoadedAt = Date.now();
    }).finally(() => { adminQuickStatsLoading = null; });
    return adminQuickStatsLoading;
}

async function fetchAdminQuickStats() {
    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const todayEnd = addDays(todayStart, 1);
    const weekStart = startOfWeek(todayStart);
    const weekEnd = addDays(weekStart, 7);

    const payload = await fetchAdminPlanningData({
        type: 'global-stats',
        todayStart: todayStart.toISOString(),
        todayEnd: todayEnd.toISOString(),
        weekStart: weekStart.toISOString(),
        weekEnd: weekEnd.toISOString()
    });

    const stats = payload.stats || {};
    setQuickStatValue('statActive', stats.activeStudents);
}

async function postAdminAction(functionName, body) {
    const response = await fetch(`/.netlify/functions/${functionName}`, {
        method: 'POST',
        headers: {
            ...getAdminAuthHeaders(),
            'Content-Type': 'application/json'
        },
        body: JSON.stringify(body || {}),
        cache: 'no-store'
    });
    const payload = await response.json().catch(() => ({ ok: false, error: 'INVALID_SERVER_RESPONSE' }));
    if (!response.ok || !payload.ok) {
        const error = new Error(payload.error || `${functionName.toUpperCase()}_FAILED`);
        error.status = response.status;
        error.payload = payload;
        throw error;
    }
    window.invalidateAdminPlanningData();
    return payload;
}

async function checkAdminBookingSlot(instructor, startAt, endAt) {
    try {
        const { conflict } = await fetchAdminPlanningData({
            type: 'booking-slot-check',
            instructor,
            start_at: startAt,
            end_at: endAt
        });
        if (conflict === null) return true;
        if (conflict?.reason === 'INSTRUCTOR_BLOCKED') {
            const detail = conflict.detail && conflict.detail !== 'Indisponible depuis le planning'
                ? ` (${conflict.detail})` : '';
            alert(`Ce créneau est marqué indisponible dans le planning${detail}. Choisis un autre créneau ou actualise le planning.`);
            return false;
        }
        if (conflict?.reason === 'INSTRUCTOR_BOOKED') {
            alert('Ce moniteur a déjà un cours sur cet horaire. Choisis un autre créneau ou actualise le planning.');
            return false;
        }
    } catch (error) {
        if (error.message === 'AUTH_REQUIRED') {
            alert('Ta session a expiré. Reconnecte-toi pour réserver.');
            return false;
        }
    }
    alert('La disponibilité de ce créneau n’a pas pu être vérifiée. Actualise le planning puis réessaie.');
    return false;
}

async function postAdminBookingWithWeeklyWarning(body) {
    try {
        return await postAdminAction('admin-book-slot', body);
    } catch (error) {
        if (error.message === 'WEEKLY_LIMIT_CONFIRMATION_REQUIRED') {
            const weekly = error.payload?.weekly;
            const message = "Cet élève ne bénéficie pas d'un pack accéléré. La limite habituelle est de 4 cours de conduite dans la même semaine.\n\n"
                + (weekly ? `Déjà prévus ou effectués : ${weekly.used} cours. Avec cette réservation : ${weekly.total} cours.\n\n` : '')
                + "En tant qu'administrateur, veux-tu autoriser exceptionnellement ce dépassement ?";
            if (!confirm(message)) return null;
            return postAdminAction('admin-book-slot', { ...body, confirm_weekly_override: true });
        }
        if (error.message === 'WEEKLY_COURSE_LIMIT') {
            error.message = 'Cet élève ne bénéficie pas d’un pack accéléré : maximum 4 cours par semaine, du lundi au dimanche. Choisis une autre semaine.';
        } else if (error.message === 'CONSECUTIVE_COURSE_LIMIT') {
            error.message = 'Maximum 3 cours consécutifs (2 h 15). Choisis un créneau séparé par une pause.';
        }
        throw error;
    }
}

const PLANNING_VEHICLES = [
    { id: 'c3-1', name: 'C3 N°1 EW-426-SR', label: 'BM', transmission: 'manual', owner: 'Elodie' },
    { id: 'c3-2', name: 'C3 N°2 permis', label: 'BM', transmission: 'manual' },
    { id: 'c4', name: 'Boîte auto n°1', label: 'BA', shortLabel: 'BA 1', transmission: 'auto' },
    { id: 'auto-2', name: 'Boîte auto n°2', label: 'BA', shortLabel: 'BA 2', transmission: 'auto' }
];

function setPlanningVehicles(vehicles) {
    PLANNING_VEHICLES.splice(0, PLANNING_VEHICLES.length, ...vehicles.map(vehicle => ({
        ...vehicle,
        label: vehicle.transmission === 'auto' ? 'BA' : 'BM',
        shortLabel: vehicle.id === 'c4' ? 'BA 1' : vehicle.id === 'auto-2' ? 'BA 2' : undefined
    })));
}

function vehicleAvailableOn(vehicle, startAt) {
    const date = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(startAt || Date.now()));
    return (!vehicle.active_from || date >= vehicle.active_from)
        && (!vehicle.retired_on || date < vehicle.retired_on)
        && (vehicle.is_active !== false || Boolean(vehicle.retired_on));
}

function isAutoStudent(student) {
    const value = [
        student?.transmission_type,
        student?.forfait,
        student?.pack
    ].filter(Boolean).join(' ').toLowerCase();
    return value.includes('auto') || value.includes('ba');
}

function defaultVehicleForInstructor(instructor, student) {
    if (isAutoStudent(student)) {
        const profile = state.instructors.find((item) => normalizeInstructorKey(item.prenom) === normalizeInstructorKey(instructor));
        return PLANNING_VEHICLES.find((vehicle) => vehicle.transmission === 'auto' && vehicle.id === profile?.preferred_automatic_vehicle_id) || null;
    }
    const key = normalizeInstructor(instructor).toLowerCase();
    if (key === 'elodie' || key === 'élodie') return PLANNING_VEHICLES.find((vehicle) => vehicle.id === 'c3-1');
    if (key === 'eric' || key === 'éric') return PLANNING_VEHICLES.find((vehicle) => vehicle.id === 'c3-2');
    return null;
}

function vehicleFromNotes(notes) {
    const value = String(notes || '').toLowerCase();
    const marker = value.match(/\bvehicle:([a-z0-9-]+)\b/);
    if (marker) return PLANNING_VEHICLES.find((vehicle) => vehicle.id === marker[1]) || null;
    if (value.includes('vehicle:c3-1') || value.includes('ew-426-sr') || value.includes('ew 426 sr') || value.includes('c3 n°1') || value.includes('c3 n 1')) return PLANNING_VEHICLES.find(vehicle => vehicle.id === 'c3-1') || null;
    if (value.includes('vehicle:c3-2') || value.includes('c3 n°2') || value.includes('c3 n 2') || value.includes('c3 2') || (value.includes('c3') && value.includes('permis'))) return PLANNING_VEHICLES.find(vehicle => vehicle.id === 'c3-2') || null;
    if (/\bc4(?![a-z0-9-])/.test(value)) return PLANNING_VEHICLES.find(vehicle => vehicle.id === 'c4') || null;
    return null;
}

function showAdminChoiceDialog({ title, message = '', options = [], multiline = false, placeholder = '', required = false, selectedValue = '' }) {
    return new Promise((resolve) => {
        const overlay = document.createElement('div');
        overlay.style.cssText = 'position:fixed;inset:0;z-index:20000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.48);padding:20px;';
        const field = options.length
            ? `<select data-dialog-field style="width:100%;min-height:48px;padding:12px;border:1px solid #d1d5db;border-radius:8px;font:inherit;background:white;">${options.map((option) => `<option value="${escapeHtml(option.value)}"${option.value === selectedValue ? ' selected' : ''}>${escapeHtml(option.label)}</option>`).join('')}</select>`
            : multiline
                ? `<textarea data-dialog-field rows="4" placeholder="${escapeHtml(placeholder)}" style="width:100%;padding:12px;border:1px solid #d1d5db;border-radius:8px;font:inherit;resize:vertical;"></textarea>`
                : `<input data-dialog-field type="text" placeholder="${escapeHtml(placeholder)}" style="width:100%;padding:12px;border:1px solid #d1d5db;border-radius:8px;font:inherit;">`;
        overlay.innerHTML = `
            <div role="dialog" aria-modal="true" aria-labelledby="adminChoiceTitle" style="width:min(460px,100%);background:white;border-radius:8px;box-shadow:0 24px 70px rgba(0,0,0,.25);padding:22px;">
                <h3 id="adminChoiceTitle" style="margin:0 0 8px;font-size:1.15rem;">${escapeHtml(title)}</h3>
                ${message ? `<p style="margin:0 0 16px;color:#60646c;line-height:1.45;">${escapeHtml(message)}</p>` : ''}
                ${field}
                <p data-dialog-error style="display:none;color:#b42318;margin:8px 0 0;font-size:.88rem;">Ce champ est obligatoire.</p>
                <div style="display:flex;justify-content:flex-end;gap:10px;margin-top:18px;">
                    <button type="button" data-dialog-cancel style="padding:10px 16px;border:1px solid #d1d5db;border-radius:8px;background:white;cursor:pointer;">Annuler</button>
                    <button type="button" data-dialog-submit style="padding:10px 16px;border:0;border-radius:8px;background:#0071e3;color:white;font-weight:600;cursor:pointer;">Valider</button>
                </div>
            </div>`;
        const fieldElement = overlay.querySelector('[data-dialog-field]');
        const finish = (value) => {
            document.removeEventListener('keydown', onKeydown);
            overlay.remove();
            resolve(value);
        };
        const submit = () => {
            const value = String(fieldElement?.value || '').trim();
            if (required && !value) {
                overlay.querySelector('[data-dialog-error]').style.display = 'block';
                fieldElement?.focus();
                return;
            }
            finish(value);
        };
        const onKeydown = (event) => {
            if (event.key === 'Escape') finish(null);
            if (event.key === 'Enter' && !multiline) submit();
        };
        overlay.querySelector('[data-dialog-cancel]').addEventListener('click', () => finish(null));
        overlay.querySelector('[data-dialog-submit]').addEventListener('click', submit);
        overlay.addEventListener('click', (event) => { if (event.target === overlay) finish(null); });
        document.addEventListener('keydown', onKeydown);
        document.body.appendChild(overlay);
        fieldElement?.focus();
    });
}

async function resolveVehicleForBooking(student, slotInfo) {
    // Refresh before offering a vehicle: another admin may have changed the fleet.
    const payload = await fetchAdminPlanningData({ type: 'vehicles', _refresh: Date.now() });
    if (!Array.isArray(payload.vehicles)) throw new Error('Liste des véhicules indisponible. Réessaie avant de réserver.');
    setPlanningVehicles(payload.vehicles);
    const lessonDate = slotInfo.start_at || slotInfo.startAt || (slotInfo.dateStr ? `${slotInfo.dateStr}T${slotInfo.start || '12:00'}:00` : null);
    const preferred = defaultVehicleForInstructor(slotInfo.instructor, student);
    const automatic = isAutoStudent(student);
    if (!automatic && preferred && vehicleAvailableOn(preferred, lessonDate)) return preferred;

    const vehicles = PLANNING_VEHICLES.filter((vehicle) => vehicle.transmission === (automatic ? 'auto' : 'manual') && vehicleAvailableOn(vehicle, lessonDate));
    if (!vehicles.length) {
        alert('Aucun véhicule compatible actif à cette date. Ajoute un véhicule ou choisis une autre date.');
        return null;
    }
    const choice = await showAdminChoiceDialog({
        title: automatic ? 'Choisir la boîte automatique' : 'Choisir le véhicule',
        message: automatic ? 'Quelle voiture automatique sera utilisée pour cette séance ?' : 'Quel véhicule boîte manuelle sera utilisé pour cette séance ?',
        options: vehicles.map((vehicle) => ({ value: vehicle.id, label: vehicle.owner ? `${vehicle.name} (${vehicle.owner})` : vehicle.name })),
        selectedValue: vehicles.some(vehicle => vehicle.id === preferred?.id) ? preferred.id : '',
        required: true
    });
    return vehicles.find((vehicle) => vehicle.id === choice) || null;
}

const studentSearchCache = {
    students: [],
    loadedAt: 0,
    loading: null
};
window.addEventListener('student-account-removed', ({ detail }) => {
    const email = String(detail?.email || '').toLowerCase();
    studentSearchCache.students = studentSearchCache.students.filter(student => String(student.email || '').toLowerCase() !== email);
    studentSearchCache.loadedAt = 0;
    document.querySelectorAll('[data-student-email]').forEach(item => {
        if (String(item.dataset.studentEmail || '').toLowerCase() === email) item.remove();
    });
});

// An address may be corrected in Supabase while this tab is in the background.
// Refresh only the next search; never open a student record automatically.
window.addEventListener('focus', () => { studentSearchCache.loadedAt = 0; });
document.addEventListener('visibilitychange', () => {
    if (!document.hidden) studentSearchCache.loadedAt = 0;
});

const adminBookingLocks = new Set();

function normalizeAdminSearchText(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

function buildStudentSearchText(student) {
    return normalizeAdminSearchText([
        student?.prenom,
        student?.nom,
        student?.email,
        student?.telephone,
        student?.user_name
    ].join(' '));
}

async function loadStudentSearchIndex(force = false) {
    if (force) window.invalidateAdminPlanningData();
    const token = getAdminAuthHeaders().Authorization;
    if (studentSearchCache.authToken !== token) {
        studentSearchCache.authToken = token;
        studentSearchCache.students = [];
        studentSearchCache.loadedAt = 0;
        studentSearchCache.loading = null;
    }
    const cacheAge = Date.now() - studentSearchCache.loadedAt;
    if (!force && studentSearchCache.students.length && cacheAge < 5 * 60 * 1000) {
        return studentSearchCache.students;
    }
    if (studentSearchCache.loading) return studentSearchCache.loading;

    const generation = adminPlanningDataGeneration;
    const pending = fetchAdminPlanningData({ type: 'student-index' })
        .then((payload) => {
            if (generation !== adminPlanningDataGeneration || studentSearchCache.authToken !== token) return studentSearchCache.students;
            studentSearchCache.students = (payload.students || []).map((student) => ({
                ...student,
                _searchText: buildStudentSearchText(student)
            }));
            studentSearchCache.loadedAt = Date.now();
            return studentSearchCache.students;
        })
        .finally(() => {
            if (studentSearchCache.loading === pending) studentSearchCache.loading = null;
        });
    studentSearchCache.loading = pending;
    return pending;
}

async function getMatchingStudents(searchTerm, limit = 30) {
    const q = normalizeAdminSearchText(searchTerm);
    if (q.length < 2) return [];
    const students = await loadStudentSearchIndex();
    return students
        .filter((student) => student._searchText?.includes(q))
        .slice(0, limit);
}

function warmStudentSearchIndexWhenReady(attempt = 0) {
    if (window.authSession?.getToken?.()) {
        loadStudentSearchIndex().catch((error) => console.warn('Prechargement recherche eleves impossible:', error));
        return;
    }
    if (attempt < 50) {
        setTimeout(() => warmStudentSearchIndexWhenReady(attempt + 1), 100);
    }
}

document.addEventListener('DOMContentLoaded', () => {
    warmStudentSearchIndexWhenReady();
});

async function fetchBookedSlots(instructor, weekStart, weekEnd) {
    const normalizedInstructor = normalizeInstructor(instructor);
    const start = new Date(weekStart);
    const end = new Date(weekEnd);
    end.setHours(23, 59, 59, 999);

    console.log('?Y"? Fetching booked slots for:', normalizedInstructor, 'from', start.toISOString(), 'to', end.toISOString());

    const { data, error } = await window.supabaseClient
        .from('slots')
        .select('id, start_at, end_at, status, instructor, notes, reservations(id,first_name,last_name,phone,email)')
        .eq('instructor', normalizedInstructor)
        .gte('start_at', start.toISOString())
        .lte('start_at', end.toISOString())
        .order('start_at', { ascending: true });

    if (error) throw error;
    
    console.log('?Y"S Slots r?cup?r?s:', data?.length || 0);
    data?.forEach((slot, i) => {
        console.log(`Slot ${i+1}:`, slot.id, slot.start_at, 'Reservations:', slot.reservations);
    });
    
    // Toujours chercher les réservations manuellement pour ?viter les probl?mes de relation
    console.log('?Y"? Recherche manuelle des réservations pour tous les slots...');
    const slotIds = (data || []).map(s => s.id);
    
    if (slotIds.length > 0) {
        const { data: manualReservations, error: resError } = await window.supabaseClient
            .from('reservations')
            .select('slot_id, first_name, last_name, phone, email')
            .in('slot_id', slotIds);
        
        if (resError) {
            console.error('?O Erreur récupération réservations:', resError);
        } else {
            console.log('?Y"< Réservations trouv?es manuellement:', manualReservations?.length || 0);
            manualReservations?.forEach(r => {
                console.log('  -', r.first_name, r.last_name, 'pour slot', r.slot_id);
            });
            
            // Associer les réservations aux slots et corriger les slots orphelins
            const orphanSlots = [];
            if (manualReservations && manualReservations.length > 0) {
                data.forEach(slot => {
                    const reservation = manualReservations.find(r => r.slot_id === slot.id);
                    if (reservation) {
                        slot.reservations = [reservation];
                        console.log('?o. Réservation associ?e au slot', slot.id, ':', reservation.first_name, reservation.last_name);
                    } else if (slot.status === 'booked') {
                        console.warn('?s?? Slot orphelin d?tect? (marqu? "booked" sans réservation):', slot.id);
                        orphanSlots.push(slot.id);
                        // Corriger localement le statut pour l'affichage
                        slot.status = 'available';
                    }
                });
            } else {
                // Aucune réservation trouv?e, tous les slots 'booked' sont orphelins
                data.forEach(slot => {
                    if (slot.status === 'booked') {
                        console.warn('?s?? Slot orphelin d?tect? (marqu? "booked" sans réservation):', slot.id);
                        orphanSlots.push(slot.id);
                        slot.status = 'available';
                    }
                });
            }
            
            // Auto-correction en base de données des slots orphelins
            if (orphanSlots.length > 0) {
                console.log('?Y"? Auto-correction de', orphanSlots.length, 'slot(s) orphelin(s)...');
                const { error: updateError } = await window.supabaseClient
                    .from('slots')
                    .update({ status: 'available' })
                    .in('id', orphanSlots);
                
                if (updateError) {
                    console.error('?O Erreur lors de la correction des slots orphelins:', updateError);
                } else {
                    console.log('?o. Slots orphelins corrig?s automatiquement');
                }
            }
        }
    }

    // Récupérer les emails des élèves pour obtenir leur pack et transmission_type
    const emails = (data || []).map(row => {
        const res = Array.isArray(row.reservations) ? row.reservations[0] : row.reservations;
        return res?.email;
    }).filter(Boolean);

    let packMap = new Map();
    let transmissionMap = new Map();
    let forfaitMap = new Map();
    let hoursCompletedMap = new Map();
    let hoursGoalMap = new Map();
    let lessonUnitMap = new Map();
    let phoneMap = new Map();
    let nameMap = new Map(); // Map pour stocker les noms (prenom + nom) par email
    
    if (emails.length > 0) {
        const { data: inscriptions } = await window.supabaseClient
            .from('inscription_notifications')
            .select('user_email, pack, transmission_type, created_at')
            .in('user_email', [...new Set(emails)])
            .order('created_at', { ascending: false });
        
        // Prendre la plus r?cente inscription pour chaque email
        (inscriptions || []).forEach(ins => {
            if (!packMap.has(ins.user_email)) {
                packMap.set(ins.user_email, ins.pack);
                transmissionMap.set(ins.user_email, ins.transmission_type);
            }
        });
        
        // Récupérer forfait, heures, téléphone et nom depuis users
        let { data: users, error: usersError } = await window.supabaseClient
            .from('users')
            .select('email, forfait, hours_goal, telephone, transmission_type, nom, prenom, lesson_unit_minutes')
            .in('email', [...new Set(emails)]);
        if (usersError && String(usersError.message || '').includes('lesson_unit_minutes')) {
            const fallback = await window.supabaseClient
                .from('users')
                .select('email, forfait, hours_goal, telephone, transmission_type, nom, prenom')
                .in('email', [...new Set(emails)]);
            users = fallback.data;
        }
        
        (users || []).forEach(user => {
            forfaitMap.set(user.email, user.forfait);
            hoursGoalMap.set(user.email, user.hours_goal);
            lessonUnitMap.set(user.email, user.lesson_unit_minutes || (isCourseBasedPack(user.forfait) ? 45 : 120));
            phoneMap.set(user.email, user.telephone);
            // Utiliser transmission_type de users si disponible, sinon garder celui d'inscription
            if (user.transmission_type && !transmissionMap.has(user.email)) {
                transmissionMap.set(user.email, user.transmission_type);
            }
            // Stocker le nom complet
            const fullName = user.prenom && user.nom ? `${user.prenom} ${user.nom}` : null;
            if (fullName) {
                nameMap.set(user.email, fullName);
            }
        });
        
        // Calculer les heures effectuées en comptant les réservations pass?es
        const { data: completedReservations } = await window.supabaseClient
            .from('reservations')
            .select('email, slots(start_at, end_at)')
            .in('email', [...new Set(emails)])
            .eq('status', 'done');
        
        const hoursCountMap = new Map();
        (completedReservations || []).forEach(res => {
            if (res.slots) {
                const startAt = new Date(res.slots.start_at);
                const endAt = new Date(res.slots.end_at);
                const hours = (endAt - startAt) / (1000 * 60 * 60);
                const fakeStudent = {
                    lesson_unit_minutes: lessonUnitMap.get(res.email) || (isCourseBasedPack(forfaitMap.get(res.email) || packMap.get(res.email)) ? 45 : 120),
                    forfait: forfaitMap.get(res.email),
                    pack: packMap.get(res.email)
                };
                hoursCountMap.set(res.email, (hoursCountMap.get(res.email) || 0) + lessonUnitsForDuration(fakeStudent, hours));
            }
        });
        
        hoursCountMap.forEach((hours, email) => {
            hoursCompletedMap.set(email, hours);
        });
    }

    const bookedMap = new Map();
    (data || []).forEach((row) => {
        // Inclure les slots r?serv?s, permis, indisponible OU ceux qui ont des réservations
        const hasReservation = Array.isArray(row.reservations) ? row.reservations.length > 0 : !!row.reservations;
        const isLessonSlot = ['booked', 'done', 'completed'].includes(row.status);
        const isPermis = row.status === 'permis';
        const isIndisponible = row.status === 'indisponible';
        
        // Debug: log pour voir les créneaux permis
        if (row.status === 'permis' || (row.notes && row.notes.includes('PERMIS'))) {
            console.log('?YY? Créneau PERMIS d?tect?:', {
                id: row.id,
                start_at: row.start_at,
                status: row.status,
                notes: row.notes,
                isPermis: isPermis
            });
        }
        
        if (!isLessonSlot && !hasReservation && !isPermis && !isIndisponible) return;
        
        const d = new Date(row.start_at);
        const dateStr = toInputDate(d);
        const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        const id = buildSlotId(dateStr, timeStr);

        const res = Array.isArray(row.reservations) ? row.reservations[0] : row.reservations;
        const email = res?.email || '';
        const pack = packMap.get(email) || '';
        const transmissionType = transmissionMap.get(email) || null;
        
        // Log détaillé pour d?boguer les réservations sans nom (sauf pour les créneaux permis et indisponibles)
        if (!isPermis && !isIndisponible && (!res?.first_name || !res?.last_name)) {
            console.warn('?s?? Réservation sans nom pour le slot:', {
                slotId: row.id,
                startAt: row.start_at,
                reservation: res,
                email: email
            });
        }
        
        bookedMap.set(id, {
            start_at: row.start_at,
            end_at: row.end_at,
            status: row.status,
            notes: row.notes || '',
            slot_uuid: row.id, // Stocker le vrai UUID du slot
            student: (isPermis || isIndisponible) ? null : {
                reservation_id: res?.id || null,
                attendance: res?.attendance || null, attendance_status: res?.attendance_status || 'unrecorded',
                first_name: nameMap.get(email)?.split(' ')[0] || res?.first_name || email.split('@')[0] || 'Réservé',
                last_name: nameMap.get(email)?.split(' ').slice(1).join(' ') || res?.last_name || '',
                phone: phoneMap.get(email) || res?.phone || '',
                email: email,
                pack: pack,
                transmission_type: transmissionMap.get(email) || transmissionType,
                forfait: forfaitMap.get(email) || '',
                hours_completed: hoursCompletedMap.get(email) || 0,
                hours_goal: hoursGoalMap.get(email) || 0,
                lesson_unit_minutes: lessonUnitMap.get(email) || (isCourseBasedPack(forfaitMap.get(email) || pack) ? 45 : 120)
            }
        });
    });
    
    // Debug: afficher tous les créneaux permis et indisponibles dans la map
    console.log('?Y"< Créneaux dans bookedMap:', bookedMap.size);
    bookedMap.forEach((value, key) => {
        if (value.status === 'permis') {
            console.log(`  ?YY? ${key}' PERMIS (${value.notes})`);
        }
        if (value.status === 'indisponible') {
            console.log(`  ?Y"? ${key}' INDISPONIBLE (${value.notes})`);
        }
    });

    return bookedMap;
}

fetchBookedSlots = async function fetchBookedSlotsViaAdminEndpoint(instructor, weekStart, weekEnd) {
    const normalizedInstructor = normalizeInstructor(instructor);
    const start = new Date(weekStart);
    const end = new Date(weekEnd);
    end.setHours(23, 59, 59, 999);

    const payload = await fetchAdminPlanningData({
        type: 'booked-slots',
        instructor: normalizedInstructor,
        start: start.toISOString(),
        end: end.toISOString()
    });

    const bookedMap = new Map();
    (payload.items || []).forEach((item) => {
        if (!item?.start_at || !item?.booking) return;
        const d = new Date(item.start_at);
        const dateStr = toInputDate(d);
        const timeStr = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        const baseKey = buildSlotId(dateStr, timeStr);
        const identity = item.booking.slot_uuid || item.booking.id || '';
        const existing = bookedMap.get(baseKey);
        const key = !existing || identity && identity === (existing.slot_uuid || existing.id)
            ? baseKey : `${baseKey}|${identity || bookedMap.size}`;
        bookedMap.set(key, item.booking);
    });

    return bookedMap;
};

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

function getPlanningCellBooking(bookedSet, dateStr, start, end, instructor = '') {
    if (!(bookedSet instanceof Map)) return null;
    const exact = bookedSet.get(buildSlotId(dateStr, start));
    const exactEnd = exact?.end_at ? `${String(new Date(exact.end_at).getHours()).padStart(2, '0')}:${String(new Date(exact.end_at).getMinutes()).padStart(2, '0')}` : '';
    const usesNewGrid = usesInstructorCourseSchedule(instructor || exact?.instructor || '', dateStr);
    const alignedLesson = exact && usesNewGrid
        && window.BreteuilLessonSchedule.isCourseRange(instructor || exact.instructor || '', start, exactEnd, dateStr);
    const exactMatches = exact && (!exact.end_at || toInputDate(new Date(exact.end_at)) === dateStr
        && (exactEnd === end || alignedLesson));
    const cellStart = new Date(`${dateStr}T${start}:00`).getTime();
    const cellEnd = new Date(`${dateStr}T${end}:00`).getTime();
    const overlaps = Array.from(bookedSet.values()).filter(booking => booking.status !== 'available'
        && new Date(booking.start_at).getTime() < cellEnd && new Date(booking.end_at).getTime() > cellStart);
    const hasExamAndAnotherBlock = overlaps.some(booking => booking.status === 'permis')
        && overlaps.some(booking => booking.status !== 'permis');
    if (hasExamAndAnotherBlock) return { ...(exactMatches && exact.status !== 'available' ? exact : overlaps[0]),
        overlappingBooking: true, overlappingBookings: overlaps };
    // An exact booking must not hide a second source UUID in the same cell.
    if (exactMatches && (exact.status !== 'available' || !overlaps.length)
        && (!usesNewGrid || overlaps.length < 2)) return exact;
    const overlapping = overlaps[0] || null;
    if (!overlapping || overlapping.status === 'indisponible' && !usesNewGrid) return overlapping;
    if (usesNewGrid || usesInstructorCourseSchedule(instructor || overlapping.instructor || '', dateStr)) {
        return { ...(exactMatches && exact.status !== 'available' ? exact : overlapping), overlappingBooking: true, overlappingBookings: overlaps };
    }
    return { ...overlapping, status: 'indisponible', overlappingBooking: true,
        notes: 'INDISPONIBLE - Séance déjà planifiée' };
}

function planningPaymentSuspendedBadge(booking, now = Date.now()) {
    const suspended = booking?.payment_suspended === true || booking?.student?.payment_suspended === true;
    return suspended && booking.status === 'booked' && new Date(booking.start_at).getTime() > now
        ? '<span class="planning-payment-suspended" title="Deuxième règlement à confirmer">Suspendue</span>' : '';
}

function renderPlanningScheduledOccupants(booking, instructor, dateStr, continuation = false) {
    const readOnly = window.BreteuilLocalLessonSchedulePreview?.readOnly === true;
    const seen = new Set();
    const lessons = (booking.overlappingBookings || [booking]).filter((row) => {
        if (row.status === 'available') return false;
        const key = row.slot_uuid || row.id || `${row.start_at}|${row.end_at}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
    return lessons.map((row) => {
        const begin = new Date(row.start_at), finish = new Date(row.end_at);
        const clock = (date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
        const actualDate = toInputDate(begin), actualStart = clock(begin), actualEnd = clock(finish);
        const sourceUuid = row.slot_uuid || row.id || '';
        if (row.status === 'indisponible') {
            const canReopenUnavailable = !readOnly && !row.reopen_blocked && Boolean(sourceUuid) && (!row.overlappingBooking
                || row.overlappingBookings?.some(source => source.status === 'indisponible'
                    && (source.slot_uuid || source.id) === sourceUuid));
            const action = canReopenUnavailable ? `openUnavailablePlanningSlot('${encodeURIComponent(JSON.stringify({
                id: sourceUuid, start_at: row.start_at, end_at: row.end_at, instructor })).replace(/'/g, '%27')}')` : '';
            const reason = String(row.notes || '').replace('INDISPONIBLE - ', '').trim();
            return `<div class="ev indisponible planning-scheduled-occupant" data-slot-id="${escapeHtml(sourceUuid)}" ${action ? `onclick="${escapeHtml(action)}"` : readOnly ? 'style="cursor:default"' : ''}>${canReopenUnavailable ? '<button type="button" class="add-student-btn" aria-label="Rendre disponible" title="Rendre disponible" onclick="event.stopPropagation(); this.parentElement.click();"><i class="fas fa-unlock" aria-hidden="true"></i><span>Ouvrir</span></button>' : ''}<div class="ev-status">Indisponible${reason ? `<br><small>${escapeHtml(reason)}</small>` : ''}</div><div class="ev-time">${actualStart} - ${actualEnd}</div></div>`;
        }
        if (row.status === 'permis') {
            const details = encodeURIComponent(JSON.stringify({ slotId: sourceUuid, notes: row.notes || '',
                date: begin.toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }),
                start: actualStart, end: actualEnd, start_at: row.start_at, end_at: row.end_at, instructor,
                exam_lesson_overlap_emails: row.exam_lesson_overlap_emails })).replace(/'/g, '%27');
            return `<button type="button" class="ev permis planning-scheduled-occupant${continuation ? ' planning-continuation' : ''}" data-slot-id="${escapeHtml(sourceUuid)}" onclick="${continuation ? 'void ' : ''}showPermisDetails('${details}')"><div class="ev-status">${renderPermisLabel(row.notes)}</div><div class="ev-time">${actualStart} - ${actualEnd}</div>${renderExamLessonOverlap(row)}${continuation ? '<span class="planning-continuation-action">Voir l’examen</span>' : ''}</button>`;
        }
        const student = row.student || {};
        const name = `${student.first_name || ''} ${student.last_name || ''}`.trim() || 'Élève';
        const vehicle = vehicleFromNotes(row.notes || '');
        const transmission = vehicle?.transmission || student.transmission_type;
        const transmissionClass = transmission === 'auto' ? 'transmission-auto' : transmission === 'manual' ? 'transmission-manual' : '';
        const transmissionLabel = transmission === 'auto' ? (vehicle?.shortLabel || 'BA') : transmission === 'manual' ? 'BM' : 'Réservé';
        const preserved = window.BreteuilLessonSchedule.isPreservedLesson(instructor, actualDate, actualStart, actualEnd, row.slot_uuid || row.id);
        const needsAdjustment = !preserved && (actualDate !== toInputDate(finish)
            || !window.BreteuilLessonSchedule.isCourseRange(instructor, actualStart, actualEnd, actualDate));
        const completed = ['done', 'completed'].includes(row.status) || begin.getTime() < Date.now();
        const paymentBadge = planningPaymentSuspendedBadge(row);
        const data = { prenom: student.first_name, nom: student.last_name, telephone: student.phone,
            email: student.email, pack: student.pack, forfait: student.forfait,
            hours_completed: student.hours_completed, hours_goal: student.hours_goal,
            hours_completed_initial: student.hours_completed_initial,
            active_lesson_contract_id: student.active_lesson_contract_id || null,
            lesson_unit_minutes: student.lesson_unit_minutes, slotDate: actualDate,
            slotStart: actualStart, slotEnd: actualEnd, instructor,
            slotId: buildSlotId(actualDate, actualStart), slotUuid: row.slot_uuid || row.id || null,
            reservationId: student.reservation_id || null, payment_suspended: Boolean(paymentBadge) };
        if (continuation) {
            return `<button type="button" class="ev planning-continuation" data-slot-id="${escapeHtml(sourceUuid)}" data-occupied-slot-ids="${escapeHtml(JSON.stringify([sourceUuid]))}" title="${escapeHtml(`Voir le cours de ${name} : ${actualStart} - ${actualEnd}`)}" onclick="${escapeHtml(`void showStudent(${JSON.stringify(data)})`)}"><span class="ev-status">Suite du cours</span>${paymentBadge}<span class="ev-time">${actualStart} - ${actualEnd}</span><span class="planning-continuation-action">${escapeHtml(name)}</span></button>`;
        }
        return `<button type="button" class="ev ${completed ? 'done' : 'booked'} ${transmissionClass} planning-scheduled-occupant" data-slot-id="${escapeHtml(data.slotUuid || '')}" title="Séance enregistrée : ${actualStart} - ${actualEnd}" onclick="${escapeHtml(`showStudent(${JSON.stringify(data)})`)}"><div class="ev-status">${transmissionLabel}${student.attendance_status === 'absent' || student.attendance?.status === 'absent' ? ' · ABSENT' : ''}${needsAdjustment ? '<span class="planning-adjustment-label">À ajuster</span>' : ''}</div>${paymentBadge}<div class="ev-time">${actualStart} - ${actualEnd}</div><div class="ev-name">${escapeHtml(name)}</div>${student.birthday_on_lesson === true ? '<span class="planning-birthday">🥳🎉🎈 Anniversaire</span>' : ''}</button>`;
    }).join('');
}

function getPlanningDisplayRows(instructor, days, bookedSet) {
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
    if (bookedSet instanceof Map) bookedSet.forEach((booking) => {
        if (!booking?.start_at || !booking?.end_at) return;
        const start = new Date(booking.start_at), end = new Date(booking.end_at);
        if (!days.some((day) => toInputDate(day) === toInputDate(start))) return;
        const clock = (date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
        if (usesInstructorCourseSchedule(instructor, toInputDate(start))) {
            if (['available', 'indisponible'].includes(booking.status)) return;
            const dateStr = toInputDate(start);
            const clockStart = `${String(start.getHours()).padStart(2, '0')}:${String(start.getMinutes()).padStart(2, '0')}`;
            const clockEnd = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`;
            if (dateStr >= window.BreteuilLessonSchedule.timetableEffectiveDate
                && (clockEnd <= '07:00' || clockStart >= window.BreteuilLessonSchedule.dayEnd(instructor, dateStr))) return;
            const intersectsCourse = getTimeRows(instructor, dateStr).some((row) => {
                const rowStart = slotStartCodeStart(row), rowEnd = getEndForStart(instructor, row, dateStr);
                return rowEnd && start.getTime() < new Date(`${dateStr}T${rowEnd}:00`).getTime()
                    && end.getTime() > new Date(`${dateStr}T${rowStart}:00`).getTime();
            });
            // Keep an exceptional recorded lesson in the calendar itself, never in a second list.
            if (intersectsCourse) return;
        }
        rows.add(`${clock(start)}|${clock(end)}`);
    });
    return Array.from(rows).sort((a, b) => timeToMinutes(a) - timeToMinutes(b)
        || timeToMinutes(slotStartCodeEnd(a)) - timeToMinutes(slotStartCodeEnd(b)));
}

function getPlanningActualBookings(bookedSet, days) {
    const seen = new Set();
    return Array.from(bookedSet instanceof Map ? bookedSet.values() : []).filter((booking) => {
        if (!booking?.start_at || !booking?.end_at || !days.some((day) => toInputDate(day) === toInputDate(new Date(booking.start_at)))) return false;
        const id = booking.slot_uuid || booking.id || `${booking.start_at}|${booking.end_at}|${booking.status}`;
        if (seen.has(id)) return false;
        seen.add(id);
        return true;
    });
}

function renderPlanning(grid, instructor, weekStart, bookedSet, displayDays = null) {
    const readOnly = window.BreteuilLocalLessonSchedulePreview?.readOnly === true;
    const days = displayDays || Array.from({ length: 7 }).map((_, i) => addDays(weekStart, i));
    const periods = [];
    days.forEach(day => {
        const pauses = usesInstructorCourseSchedule(instructor, toInputDate(day));
        const previous = periods[periods.length - 1];
        if (previous && previous.pauses === pauses) previous.days.push(day);
        else periods.push({ pauses, days: [day] });
    });
    grid.style.setProperty('--planning-day-count', String(days.length));
    grid.classList.toggle('planning-split-grid', periods.length > 1);
    // A transition week has two timetables, never a union of their clock rows.
    if (periods.length > 1) {
        grid.innerHTML = '';
        let totalSlots = 0;
        periods.forEach(period => {
            const section = document.createElement('section');
            section.className = 'planning-period';
            section.dataset.schedulePeriod = period.pauses ? 'pauses' : 'historical';
            section.style.cssText = 'grid-column:1 / -1;min-width:0;';
            const first = period.days[0], last = period.days[period.days.length - 1];
            const range = period.days.length === 1
                ? first.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })
                : `${first.getDate()}–${last.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' })}`;
            const records = getPlanningActualBookings(bookedSet, period.days);
            const closedSunday = period.days.every(day => day.getDay() === 0)
                && !records.some(row => row.status !== 'indisponible'
                    && (row.status !== 'available' || String(row.notes || '').includes('[ADMIN_OPEN]')));
            const host = closedSunday ? document.createElement('details') : section;
            const title = document.createElement(closedSunday ? 'summary' : 'h3');
            title.textContent = `${range} · ${closedSunday ? 'Fermé le dimanche' : period.pauses ? 'Nouveaux horaires' : 'Horaires habituels'}`;
            title.style.cssText = `margin:12px 0;padding:8px 0;font-size:1rem;${closedSunday ? 'cursor:pointer;' : ''}`;
            host.appendChild(title);
            const periodGrid = document.createElement('div');
            periodGrid.className = 'cal-grid planning-period-grid';
            host.appendChild(periodGrid);
            if (closedSunday) section.appendChild(host);
            grid.appendChild(section);
            totalSlots += renderPlanning(periodGrid, instructor, weekStart, bookedSet, period.days).totalSlots;
        });
        const lessons = getPlanningActualBookings(bookedSet, days)
            .filter(booking => !['available', 'permis', 'indisponible'].includes(booking.status));
        const doneCount = lessons.filter(booking => new Date(booking.start_at).getTime() < Date.now()
            || ['done', 'completed'].includes(booking.status)).length;
        for (const [id, value] of [['statTotal', totalSlots], ['statBooked', lessons.length - doneCount], ['statDone', doneCount]]) {
            const stat = document.getElementById(id);
            if (stat) stat.textContent = value;
        }
        setQuickStatValue('statWeek', lessons.length);
        setQuickStatValue('statToday', lessons.filter(booking => isToday(new Date(booking.start_at))).length);
        return { totalSlots };
    }
    const times = getPlanningDisplayRows(instructor, days, bookedSet);
    const now = Date.now();
    const actualBookings = getPlanningActualBookings(bookedSet, days);
    const lessonIdentity = booking => booking.slot_uuid || booking.id || `${booking.start_at}|${booking.end_at}|${booking.status}`;
    const primaryLessonCells = new Map();
    actualBookings.filter(booking => !['available', 'indisponible'].includes(booking.status)).forEach(booking => {
        const begin = new Date(booking.start_at), finish = new Date(booking.end_at);
        const dateStr = toInputDate(begin);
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
        const clock = date => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
        primaryLessonCells.set(lessonIdentity(booking), primary?.key || `${dateStr}|${clock(begin)}|${clock(finish)}`);
    });
    
    // Pour d?terminer si un créneau est pass?, on compare uniquement la date (pas l'heure)
    // Cela permet de placer des élèves sur tous les créneaux de la semaine affich?e
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayTimestamp = today.getTime();

    // Track stats
    let totalSlots = 0, bookedCount = 0, doneCount = 0, visibleTodayCount = 0, visibleWeekCount = 0;

    // Header row
    const headerRow = [
        `<div class="cal-head corner"></div>`,
        ...days.map((d) => {
            const todayClass = isToday(d) ? ' today' : '';
            return `<div class="cal-head${todayClass}">
                <div class="day-name">${formatDayName(d)}</div>
                <div class="day-num">${formatDayNum(d)}</div>
            </div>`;
        })
    ].join('');

    // Body rows
    const bodyRows = times.map((start, rowIndex) => {
        const timeCellStart = slotStartCodeStart(start);

        const dayCells = days.map((d) => {
            const dateStr = toInputDate(d);
            const end = getEndForStart(instructor, start, dateStr);
            if (!end) return '<div class="cal-cell"></div>';
            const bookingStart = slotStartCodeStart(start);
            const id = buildSlotId(dateStr, bookingStart);
            const exactStored = bookedSet instanceof Map ? bookedSet.get(id) : null;
            const storedMatchesRow = exactStored?.end_at
                && new Date(exactStored.end_at).getTime() === new Date(`${dateStr}T${end}:00`).getTime();
            const isPause = usesInstructorCourseSchedule(instructor, dateStr)
                && window.BreteuilLessonSchedule.breaks(instructor, dateStr).some((pause) => pause.start === bookingStart && pause.end === end);
            if (isPause) {
                return `<div class="cal-cell"><div class="ev planning-pause" aria-label="Pause ${bookingStart} à ${end}"><span class="ev-icon"><i class="fas fa-mug-hot"></i></span><div class="ev-status">PAUSE</div><div class="ev-time">${bookingStart} - ${end}</div></div></div>`;
            }
            const isScheduledRow = getTimeRows(instructor, dateStr).some((row) => slotStartCodeStart(row) === bookingStart
                && getEndForStart(instructor, row, dateStr) === end);
            if (!isScheduledRow && !storedMatchesRow) return '<div class="cal-cell"></div>';
            const sourceCellBooking = getPlanningCellBooking(bookedSet, dateStr, bookingStart, end, instructor);
            const nailGridBlocks = usesInstructorCourseSchedule(instructor, dateStr)
                && window.BreteuilLessonSchedule.instructorKey(instructor) === 'nail'
                && sourceCellBooking && (sourceCellBooking.overlappingBookings || [sourceCellBooking]).every(source => source.status === 'indisponible' && !source.reopen_blocked);
            const nailCanOpenBlock = nailGridBlocks && (sourceCellBooking.overlappingBookings || [sourceCellBooking])
                .every(source => toInputDate(new Date(source.start_at)) === toInputDate(new Date(source.end_at))
                    && new Date(source.end_at) - new Date(source.start_at) <= 12 * 60 * 60 * 1000);
            // Old two-hour closures occupy these 45-minute cells, never their own extra rows.
            const cellBooking = nailGridBlocks ? { ...sourceCellBooking, id: null, slot_uuid: null,
                start_at: new Date(`${dateStr}T${bookingStart}:00`).toISOString(), end_at: new Date(`${dateStr}T${end}:00`).toISOString(),
                overlappingBooking: false, overlappingBookings: undefined } : sourceCellBooking;
            if (cellBooking?.overlappingBookings && !usesInstructorCourseSchedule(instructor, dateStr)
                && cellBooking.overlappingBookings.some(source => source.status === 'permis')
                && cellBooking.overlappingBookings.some(source => source.status !== 'permis')) {
                return `<div class="cal-cell${isToday(d) ? ' today-col' : ''} planning-occupied-cell">${renderPlanningScheduledOccupants(cellBooking, instructor, dateStr)}</div>`;
            }
            if (cellBooking && usesInstructorCourseSchedule(instructor, dateStr)) {
                const sources = cellBooking.overlappingBookings || [cellBooking];
                const lessons = sources.filter(source => !['available', 'indisponible'].includes(source.status));
                if (lessons.length) {
                    const key = `${dateStr}|${bookingStart}|${end}`;
                    const primary = lessons.filter(source => primaryLessonCells.get(lessonIdentity(source)) === key);
                    const otherBlocks = sources.filter(source => source.status === 'indisponible');
                    const continuingExams = lessons.filter(source => source.status === 'permis'
                        && !primary.includes(source));
                    // A Nail cell that partly contains a real lesson cannot reopen
                    // an older closure covering its other half.
                    const occupants = renderPlanningScheduledOccupants({ overlappingBookings:
                        window.BreteuilLessonSchedule.instructorKey(instructor) === 'nail'
                            ? primary : [...primary, ...otherBlocks] }, instructor, dateStr);
                    const continuation = renderPlanningScheduledOccupants({ overlappingBookings: lessons }, instructor, dateStr, true);
                    const examsBesideLesson = occupants ? renderPlanningScheduledOccupants({ overlappingBookings: continuingExams }, instructor, dateStr, true) : '';
                    return `<div class="cal-cell${isToday(d) ? ' today-col' : ''} planning-occupied-cell">${occupants ? occupants + examsBesideLesson : continuation}</div>`;
                }
            }
            const isOpening = cellBooking?.status === 'available'
                && String(cellBooking.notes || '').includes('[ADMIN_OPEN]')
                && new Date(cellBooking.end_at).getTime() === new Date(`${dateStr}T${end}:00`).getTime();
            const booking = cellBooking?.status === 'available' ? null : cellBooking;
            const isScheduleOverlap = Boolean(booking?.overlappingBooking);
            const isRetiredOpening = !isScheduledRow && cellBooking?.status === 'available';
            const isBooked = !!booking;
            const displayEnd = booking && !booking.overlappingBooking && booking.end_at
                ? `${String(new Date(booking.end_at).getHours()).padStart(2, '0')}:${String(new Date(booking.end_at).getMinutes()).padStart(2, '0')}` : end;
            const isSundayClosed = d.getDay() === 0 && !isBooked && !isOpening;
            const slotStart = new Date(`${dateStr}T${bookingStart}:00`).getTime();
            
            // Vérifier si c'est un créneau permis
            const isPermis = booking && booking.status === 'permis';
            const permisLabel = isPermis ? renderPermisLabel(booking.notes) : '';
            
            // Vérifier si c'est un créneau indisponible
            const isIndisponible = booking && booking.status === 'indisponible';
            const unavailableSlotId = isIndisponible ? booking.slot_uuid || booking.id || '' : '';
            const canReopenUnavailable = !readOnly && !booking?.reopen_blocked && Boolean(unavailableSlotId) && (!isScheduleOverlap
                || booking.overlappingBookings?.some((source) => source.status === 'indisponible'
                    && (source.slot_uuid || source.id) === unavailableSlotId));
            let indisponibleReason = '';
            if (isIndisponible && booking.notes) {
                indisponibleReason = booking.notes.replace('INDISPONIBLE - ', '').trim();
            }
            
            // Vérifier si c'est un créneau de cong?s (d?tect? via les notes)
            const isConges = isIndisponible && booking.notes && booking.notes.includes('CONGES');
            let congesInfo = '';
            if (isConges && booking.notes) {
                congesInfo = booking.notes.replace('CONGES - ', '').trim();
            }
            
            // Logique sp?cifique pour Daho: filtrer selon les jours
            let isDahoUnavailable = false;
            if (instructor === 'Daho' && !usesInstructorCourseSchedule(instructor, dateStr) && !isBooked && !isOpening) {
                const dayOfWeek = d.getDay(); // 0=Dimanche, 1=Lundi, ..., 6=Samedi
                
                // Lundi (1): 15h-19h disponible
                if (dayOfWeek === 1 && !['15:00', '17:00'].includes(start)) {
                    isDahoUnavailable = true;
                }
                // Mardi-Vendredi (2-5): seulement 17h-19h disponible
                else if (dayOfWeek >= 2 && dayOfWeek <= 5 && start !== '17:00') {
                    isDahoUnavailable = true;
                }
                // Samedi (6): seulement 7h-13h (7h, 9h, 11h)
                else if (dayOfWeek === 6 && !['07:00', '09:00', '11:00'].includes(start)) {
                    isDahoUnavailable = true;
                }
                // Dimanche (0): ferm?
                else if (dayOfWeek === 0) {
                    isDahoUnavailable = true;
                }
            }

            const isNailAfternoonClosed = !isBooked && !isOpening
                && window.BreteuilLessonSchedule?.isDefaultUnavailable(instructor, dateStr, bookingStart);
            let isNailSpecialUnavailable = Boolean(isNailAfternoonClosed || nailCanOpenBlock);
            if (instructor === 'Nail' && !usesInstructorCourseSchedule(instructor, dateStr) && !isBooked && !isOpening) {
                const specialSlot = isNailNewPackSlot({ instructor, dateStr, start: bookingStart, end });
                const dayOfWeek = d.getDay();
                if (slotStartCodeEnd(start) && !specialSlot) {
                    isNailSpecialUnavailable = true;
                } else if (bookingStart === '15:45' && !specialSlot) {
                    isNailSpecialUnavailable = true;
                } else if (bookingStart === '15:00' && dayOfWeek >= 1 && dayOfWeek <= 5 && !specialSlot) {
                    isNailSpecialUnavailable = true;
                }
            }
            
            // Un créneau est pass? seulement si la DATE est ant?rieure ? aujourd'hui
            // Cela permet de placer des élèves sur tous les créneaux de la semaine affich?e
            const slotDate = new Date(dateStr);
            slotDate.setHours(0, 0, 0, 0);
            const isPast = slotDate.getTime() < todayTimestamp;
            
            // Un créneau est "done" si r?serv? ET l'heure est pass?e,
            // ou si l'ancien statut en base indique deja une seance terminee.
            const isDone = isBooked && !isPermis && !isIndisponible && !isConges
                && (slotStart < now || ['done', 'completed'].includes(booking.status));

            totalSlots++;
            if (isDone) doneCount++;
            else if (isBooked && !isPermis && !isIndisponible && !isConges) bookedCount++;
            if (isBooked && !isPermis && !isIndisponible && !isConges) {
                visibleWeekCount++;
                if (isToday(d)) visibleTodayCount++;
            }

            const canPlaceStudent = !readOnly && !isBooked && !isRetiredOpening && !isSundayClosed && !isDahoUnavailable && !isNailSpecialUnavailable;
            const paymentBadge = planningPaymentSuspendedBadge(booking, now);
            const statusClass = isRetiredOpening || isSundayClosed || isDahoUnavailable || isNailSpecialUnavailable ? 'indisponible' : isConges ? 'conges' : isIndisponible ? 'indisponible' : isPermis ? 'permis' : isDone ? 'done' : isBooked ? 'booked' : 'available';
            const statusLabel = isRetiredOpening ? 'ANCIEN CRÉNEAU' : isSundayClosed
                ? 'FERMÉ LE DIMANCHE'
                : isDahoUnavailable
                ? `INDISPONIBLE<br><small style="font-size: 0.75rem; opacity: 0.9;">Hors horaires</small>`
                : isNailSpecialUnavailable
                ? `Indisponible${isNailAfternoonClosed || nailCanOpenBlock ? '' : '<br><small>Réservé nouveaux packs</small>'}`
                : isConges
                ? `CONGES<br><small style="font-size: 0.75rem; opacity: 0.9;">${congesInfo}</small>`
                : isIndisponible
                ? `INDISPONIBLE${indisponibleReason ? `<br><small style="font-size: 0.75rem; opacity: 0.9;">${indisponibleReason}</small>` : ''}`
                : isPermis 
                ? permisLabel
                : isDone ? 'Réalisé' : isBooked ? 'Réservé' : 'DISPO';
            const todayCol = isToday(d) ? ' today-col' : '';

            const studentName = isBooked && !isPermis && !isIndisponible && !isConges
                ? `${(booking.student?.first_name || '').trim()} ${(booking.student?.last_name || '').trim()}`.trim()
                : '';
            const studentPhone = isBooked && !isPermis && !isIndisponible && !isConges ? (booking.student?.phone || '') : '';

            const icon = isConges ? 'fa-umbrella-beach' : isSundayClosed || isDahoUnavailable || isNailSpecialUnavailable || isIndisponible ? 'fa-ban' : isPermis ? 'fa-id-card' : isDone ? 'fa-check' : isBooked ? 'fa-user' : readOnly ? 'fa-calendar-alt' : 'fa-plus';
            
            // Determiner le type de vehicule depuis le vehicule affecte, puis depuis la transmission.
            const transmissionType = isBooked ? (booking?.student?.transmission_type || null) : null;
            const assignedVehicle = isBooked ? vehicleFromNotes(booking?.notes || '') : null;
            let vehicleType = assignedVehicle?.shortLabel || assignedVehicle?.label || '';
            let transmissionClass = '';
            
            if (assignedVehicle?.transmission === 'auto' || transmissionType === 'auto') {
                vehicleType = assignedVehicle?.shortLabel || 'BA';
                transmissionClass = 'transmission-auto';
            } else if (assignedVehicle?.transmission === 'manual' || transmissionType === 'manual') {
                vehicleType = 'BM';
                transmissionClass = 'transmission-manual';
            }
            
            const studentData = isBooked ? escapeHtml(JSON.stringify({
                prenom: booking.student?.first_name,
                nom: booking.student?.last_name,
                telephone: booking.student?.phone,
                email: booking.student?.email,
                pack: booking.student?.pack,
                forfait: booking.student?.forfait,
                hours_completed: booking.student?.hours_completed,
                payment_suspended: Boolean(paymentBadge),
                hours_goal: booking.student?.hours_goal,
                hours_completed_initial: booking.student?.hours_completed_initial,
                active_lesson_contract_id: booking.student?.active_lesson_contract_id || null,
                lesson_unit_minutes: booking.student?.lesson_unit_minutes,
                slotDate: dateStr,
                slotStart: bookingStart,
                slotEnd: displayEnd,
                instructor: instructor,
                slotId: id,
                slotUuid: booking.slot_uuid || null,
                reservationId: booking.student?.reservation_id || null
            })) : '';

            // Pour les créneaux disponibles, ajouter un bouton '+' pour placer un élève
            const slotData = escapeHtml(JSON.stringify({
                dateStr: dateStr,
                start: bookingStart,
                end: end,
                instructor: instructor
            }));
            const permisData = isPermis ? encodeURIComponent(JSON.stringify({
                slotId: booking.slot_uuid || booking.id,
                notes: booking.notes || '',
                date: d.toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }),
                start: bookingStart,
                end: displayEnd,
                start_at: booking.start_at,
                end_at: booking.end_at,
                instructor,
                exam_lesson_overlap_emails: booking.exam_lesson_overlap_emails
            })).replace(/'/g, '%27') : '';
            
            return `
                <div class="cal-cell${todayCol}">
                    <div class="ev ${statusClass} ${transmissionClass}" ${isRetiredOpening ? '' : canReopenUnavailable ? `onclick="openUnavailablePlanningSlot('${encodeURIComponent(JSON.stringify({ id: unavailableSlotId, start_at: booking.start_at, end_at: booking.end_at, instructor })).replace(/'/g, '%27')}')" style="cursor:pointer;"` : isScheduleOverlap ? '' : isPermis ? `onclick="showPermisDetails('${permisData}')" style="cursor:pointer;"` : !readOnly && (isNailSpecialUnavailable || isSundayClosed || isDahoUnavailable) ? `onclick="openClosedPlanningSlot(${slotData})" style="cursor:pointer;"` : isIndisponible || isConges ? '' : isBooked ? `onclick="showStudent(${studentData})" style="cursor:pointer;"` : canPlaceStudent ? `onclick="openSlotActionMenu(${slotData})" style="cursor:pointer;"` : ''}>
                        ${!readOnly && !isRetiredOpening && (canReopenUnavailable || !isScheduleOverlap && (isNailSpecialUnavailable || isSundayClosed || isDahoUnavailable)) ? `<button type="button" class="add-student-btn" aria-label="Rendre disponible" title="Rendre disponible" onclick="event.stopPropagation(); this.parentElement.click();"><i class="fas fa-unlock" aria-hidden="true"></i><span>Ouvrir</span></button>` : ''}
                        ${canPlaceStudent ? `<button type="button" class="add-student-btn" onclick="event.stopPropagation(); openStudentSearchModal(${slotData});" title="Placer un élève"><i class="fas fa-plus" aria-hidden="true"></i><span>Placer</span></button>` : ''}
                        <span class="ev-icon"><i class="fas ${icon}"></i></span>
                        <div class="ev-status">${isBooked && !isPermis && !isIndisponible && !isConges ? (vehicleType || 'BM/BA') : statusLabel}${isBooked && (booking.student?.attendance_status === 'absent' || booking.student?.attendance?.status === 'absent') ? ' · ABSENT' : ''}</div>
                        ${paymentBadge}
                        <div class="ev-time">${bookingStart} - ${displayEnd}</div>
                        ${isPermis ? renderExamLessonOverlap(booking) : ''}
                        ${isBooked && !isPermis && !isIndisponible && !isConges ? `<div class="ev-name">${studentName || 'Eleve'}${vehicleType ? ` <span class="vehicle-badge" title="${escapeHtml(assignedVehicle?.name || vehicleType)}">[${vehicleType}]</span>` : ''}</div>` : ''}
                        ${isBooked && !isPermis && !isIndisponible && !isConges && booking.student?.birthday_on_lesson === true ? '<span class="planning-birthday">🥳🎉🎈 Anniversaire</span>' : ''}
                        ${isBooked && !isPermis && !isIndisponible && !isConges && studentPhone ? `<div class="ev-phone"><i class="fas fa-phone" style="font-size:0.55rem;margin-right:3px;"></i>${studentPhone}</div>` : ''}
                    </div>
                </div>
            `;
        }).join('');

        const firstDay = days[0] ? toInputDate(days[0]) : '';
        const rowEnd = getEndForStart(instructor, start, firstDay);
        const nextStart = rowIndex + 1 < times.length ? slotStartCodeStart(times[rowIndex + 1]) : '';
        const startLabel = timeCellStart.replace(/^0(?=\d:)/, '').replace(':', 'h');
        const showEnd = rowEnd && (!nextStart || rowEnd !== nextStart);
        const endLabel = rowEnd ? rowEnd.replace(/^0(?=\d:)/, '').replace(':', 'h') : '';
        const timeCell = `<div class="cal-time"><span class="time-boundary-start" data-time="${timeCellStart}">${startLabel}</span>${showEnd ? `<span class="time-boundary-end${nextStart ? ' time-boundary-end-gap' : ''}" data-time="${rowEnd}">${endLabel}</span>` : ''}</div>`;
        return timeCell + dayCells;
    }).join('');

    grid.innerHTML = headerRow + bodyRows;
    const outsideHours = actualBookings.filter((booking) => {
        if (booking.status === 'available') return false;
        const begin = new Date(booking.start_at), finish = new Date(booking.end_at);
        const dateStr = toInputDate(begin);
        if (dateStr < window.BreteuilLessonSchedule.timetableEffectiveDate) return false;
        const clock = (date) => `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
        return clock(finish) <= '07:00' || clock(begin) >= window.BreteuilLessonSchedule.dayEnd(instructor, dateStr);
    });
    if (outsideHours.length) {
        const section = document.createElement('section');
        section.className = 'planning-exceptions';
        section.innerHTML = `<h3>Créneaux enregistrés hors nouveaux horaires (${outsideHours.length})</h3>
            <p>Ces cours restent réservés jusqu’à leur déplacement. Les créneaux correspondants seront ensuite libérés.</p>
            <div class="planning-exceptions-list">${outsideHours.map((booking) => {
                const begin = new Date(booking.start_at);
                const date = escapeHtml(begin.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }));
                return `<div class="planning-exception"><strong>${date}</strong>${renderPlanningScheduledOccupants({ overlappingBookings: [booking] }, instructor, toInputDate(begin))}</div>`;
            }).join('')}</div>`;
        grid.appendChild(section);
    }
    const actualLessons = getPlanningActualBookings(bookedSet, days)
        .filter((booking) => !['available', 'permis', 'indisponible'].includes(booking.status));
    doneCount = actualLessons.filter((booking) => new Date(booking.start_at).getTime() < now || ['done', 'completed'].includes(booking.status)).length;
    bookedCount = actualLessons.length - doneCount;
    visibleWeekCount = actualLessons.length;
    visibleTodayCount = actualLessons.filter((booking) => isToday(new Date(booking.start_at))).length;

    // Update quick stats
    const statTotal = document.getElementById('statTotal');
    const statBooked = document.getElementById('statBooked');
    const statDone = document.getElementById('statDone');
    if (statTotal) statTotal.textContent = totalSlots;
    if (statBooked) statBooked.textContent = bookedCount;
    if (statDone) statDone.textContent = doneCount;
    setQuickStatValue('statToday', visibleTodayCount);
    setQuickStatValue('statWeek', visibleWeekCount);

    // Update instructor name in header
    const instrName = document.getElementById('instructorName');
    if (instrName) instrName.textContent = instructor;
    return { totalSlots };
}

// Fonction pour sauvegarder l'?tat (globale pour être accessible partout)
function saveState() {
    localStorage.setItem('admin_planning_state', JSON.stringify({
        weekStart: state.weekStart.toISOString(),
        instructor: state.instructor
    }));
}

(function init() {
    console.log('?YY? IIFE admin-planning v80 - Initialisation du planning');
    const loginSection = document.getElementById('loginSection');
    const planningSection = document.getElementById('planningSection');
    const adminActions = document.getElementById('adminActions');
    const logoutBtn = document.getElementById('logoutBtn');

    const prevWeekBtn = document.getElementById('prevWeekBtn');
    const nextWeekBtn = document.getElementById('nextWeekBtn');
    const weekLabel = document.getElementById('weekLabel');

    const planningFeedback = document.getElementById('planningFeedback');
    const planningGrid = document.getElementById('planningGrid');

    // Support both old <select> and new segment control
    const instructorSelectEl = document.getElementById('instructorSelect');
    const segmentBtns = document.querySelectorAll('#instructorSegment button');

    // Restaurer l'état sauvegardé
    const savedState = localStorage.getItem('admin_planning_state');
    if (savedState) {
        state = JSON.parse(savedState);
    } else {
        state.instructor = instructorSelectEl ? normalizeInstructor(instructorSelectEl.value) : 'Mylène';
        const preview = window.BreteuilLocalLessonSchedulePreview;
        if (preview?.readOnly && /^\d{4}-\d{2}-\d{2}$/.test(String(preview.effectiveDate || ''))) {
            const effective = new Date(`${preview.effectiveDate}T00:00:00`);
            if (Number.isFinite(effective.getTime())) {
                const firstWeek = startOfWeek(effective);
                state.weekStart = firstWeek < effective ? addDays(firstWeek, 7) : firstWeek;
            }
        }
    }
    
    // Convertir weekStart en Date si c'est une string
    if (typeof state.weekStart === 'string') {
        state.weekStart = new Date(state.weekStart);
    }

    // Fonction pour mettre à jour le bouton actif du moniteur
    function updateActiveInstructorButton() {
        segmentBtns.forEach(btn => {
            const btnInstructor = normalizeInstructor(btn.dataset.instructor);
            if (btnInstructor === state.instructor) {
                btn.classList.add('active');
            } else {
                btn.classList.remove('active');
            }
        });
    }

    let planningReadVersion = 0;
    let displayedPlanning = null;
    const recentPlanningViews = new Map();
    function planningViewKey(view) {
        return `${window.authSession?.getToken?.() || ''}\n${view.instructor}\n${view.weekStart.getTime()}`;
    }
    function planningView() {
        return { instructor: state.instructor, weekStart: new Date(state.weekStart) };
    }
    function samePlanningView(a, b) {
        return a?.instructor === b?.instructor && a?.weekStart?.getTime() === b?.weekStart?.getTime();
    }
    function showPlanningView(view) {
        if (weekLabel) weekLabel.textContent = formatWeekLabel(view.weekStart, addDays(view.weekStart, 6));
        updateActiveInstructorButton();
    }
    function setPlanningBusy(busy) {
        if (!planningGrid) return;
        planningGrid.setAttribute('aria-busy', String(busy));
        // Do not let clicks on the old week book under the newly selected heading.
        planningGrid.inert = busy && !samePlanningView(displayedPlanning, planningView());
    }

    async function refresh({ background = false, automatic = false, force = false } = {}) {
        const version = ++planningReadVersion;
        const view = planningView();
        const isCurrent = () => version === planningReadVersion && samePlanningView(view, planningView());
        if (force) {
            window.invalidateAdminPlanningData?.({ studentIndex: false });
            recentPlanningViews.clear();
        }
        if (!background && planningFeedback) setFeedback(planningFeedback, 'Chargement du planning...', '');
        showPlanningView(view);
        setPlanningBusy(true);
        try {
            const check = requireAdmin();
            if (!check.ok) {
                window.location.href = 'connexion.html';
                return;
            }

            if (loginSection) loginSection.style.display = 'none';
            if (planningSection) planningSection.classList.add('visible');
            if (adminActions) adminActions.style.display = '';

            const cached = recentPlanningViews.get(planningViewKey(view));
            if (!background && cached && Date.now() - cached.loadedAt < 30000) {
                displayedPlanning = { ...view, booked: new Map(cached.booked) };
                if (planningGrid) renderPlanning(planningGrid, view.instructor, view.weekStart, displayedPlanning.booked);
                setPlanningBusy(true);
                if (planningFeedback) setFeedback(planningFeedback, 'Actualisation du planning…', '');
            }
            const weekEnd = addDays(view.weekStart, 6);
            const [booked, profilesLoaded] = await Promise.all([
                fetchBookedSlots(view.instructor, view.weekStart, weekEnd),
                window.refreshPlanningInstructors?.({ isCurrent })
            ]);
            if (!isCurrent()) return false;
            if (profilesLoaded === false) throw new Error('INSTRUCTOR_SCHEDULE_READ_FAILED');
            displayedPlanning = { ...view, booked: new Map(booked) };
            recentPlanningViews.set(planningViewKey(view), { booked: new Map(booked), loadedAt: Date.now() });
            if (recentPlanningViews.size > 8) recentPlanningViews.delete(recentPlanningViews.keys().next().value);
            if (planningGrid) renderPlanning(planningGrid, view.instructor, view.weekStart, booked);
            setPlanningBusy(false);
            loadAdminQuickStats().catch((statsError) => {
                console.warn('Impossible de charger les compteurs admin:', statsError);
            });

            if (planningFeedback) setFeedback(planningFeedback, '', '');
            return true;
        } catch (err) {
            if (!isCurrent()) return false;
            console.error(err);
            setPlanningBusy(false);
            if (planningGrid && !samePlanningView(displayedPlanning, view)) planningGrid.inert = true;
            if (planningFeedback) {
                setFeedback(planningFeedback, automatic ? 'Le planning n’a pas pu être actualisé. Réessaie pour vérifier les horaires.' : background
                    ? 'Le changement est enregistré. La vérification du planning a échoué.'
                    : 'Impossible de charger le planning. Vérifie ta connexion.', 'error');
                const retry = document.createElement('button');
                retry.type = 'button';
                retry.textContent = 'Réessayer';
                retry.addEventListener('click', () => refresh());
                planningFeedback.appendChild(retry);
            }
            return false;
        }
    }

    window.refreshPlanningAfterChange = function(change = {}, focus = null) {
        // Invalidate any read that started before this confirmed server response.
        ++planningReadVersion;
        window.invalidateAdminPlanningData?.({ studentIndex: false });
        recentPlanningViews.clear();
        try {
        if (focus?.instructor && focus?.start_at && Number.isFinite(new Date(focus.start_at).getTime())) {
            state.instructor = normalizeInstructor(focus.instructor);
            state.weekStart = startOfWeek(new Date(focus.start_at));
            saveState();
        }
        const view = planningView();
        showPlanningView(view);
        if (samePlanningView(displayedPlanning, view)) {
            const booked = new Map(displayedPlanning.booked);
            const removed = new Set(change.removedSlotIds || []);
            const slots = Array.isArray(change.slots) ? change.slots : change.slot ? [change.slot] : [];
            for (const slot of slots) {
                if (!slot?.id || !slot.start_at || !slot.end_at
                    || !['available', 'indisponible', 'permis', 'booked', 'done', 'completed'].includes(slot.status)
                    || normalizeInstructor(slot.instructor) !== view.instructor) continue;
                const isLesson = ['booked', 'done', 'completed'].includes(slot.status);
                if (isLesson && (!slot.student?.email || !slot.student?.reservation_id)) continue;
                const date = new Date(slot.start_at);
                if (!Number.isFinite(date.getTime()) || date < view.weekStart || date >= addDays(view.weekStart, 7)) continue;
                removed.add(slot.id);
                for (const [key, item] of booked) if (item.slot_uuid === slot.id) booked.delete(key);
                const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
                const baseKey = buildSlotId(toInputDate(date), time);
                const key = booked.has(baseKey) ? `${baseKey}|${slot.id}` : baseKey;
                booked.set(key, {
                    start_at: slot.start_at, end_at: slot.end_at, status: slot.status,
                    notes: slot.notes || '', slot_uuid: slot.id, student: isLesson ? slot.student : null
                });
                // The replacement row must survive removal of its former representation.
                removed.delete(slot.id);
            }
            for (const [key, item] of booked) if (removed.has(item.slot_uuid)) booked.delete(key);
            displayedPlanning.booked = booked;
            if (planningGrid) renderPlanning(planningGrid, view.instructor, view.weekStart, booked);
            setPlanningBusy(false);
        }
        } catch (error) {
            console.warn('Changement enregistré, affichage du planning:', error);
        }
        // Rendering the confirmed change never waits for the full-week verification.
        refresh({ background: true }).catch(error => console.warn('Changement enregistré, vérification:', error));
    };

    const todayBtn = document.getElementById('todayBtn');

    if (logoutBtn) {
        logoutBtn.addEventListener('click', () => logout());
    }

    // Segment control for instructor selection.
    // Un seul listener sur le conteneur gère TOUS les boutons, y compris ceux
    // ajoutés dynamiquement (nouveaux moniteurs comme test3).
    const instructorSegment = document.getElementById('instructorSegment');
    if (instructorSegment) {
        instructorSegment.addEventListener('click', async (e) => {
            const btn = e.target.closest('button[data-instructor]');
            if (!btn || !instructorSegment.contains(btn)) return;

            instructorSegment.querySelectorAll('button').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            state.instructor = normalizeInstructor(btn.dataset.instructor);
            saveState();
            console.log('?Y-?? Moniteur sélectionn?:', state.instructor);
            // Mettre à jour l'affichage des taux de r?ussite pour ce moniteur
            if (window.refreshInstructorDisplay) {
                window.refreshInstructorDisplay(state.instructor);
            }
            await refresh();
        });
    }

    // Old select fallback
    if (instructorSelectEl) {
        instructorSelectEl.addEventListener('change', async () => {
            state.instructor = normalizeInstructor(instructorSelectEl.value);
            saveState();
            await refresh();
        });
    }

    // "Aujourd'hui" button
    if (todayBtn) {
        todayBtn.addEventListener('click', async () => {
            state.weekStart = startOfWeek(new Date());
            saveState();
            await refresh();
        });
    }

    if (prevWeekBtn) {
        prevWeekBtn.addEventListener('click', async () => {
            state.weekStart = addDays(state.weekStart, -7);
            saveState();
            await refresh();
        });
    }

    if (nextWeekBtn) {
        nextWeekBtn.addEventListener('click', async () => {
            state.weekStart = addDays(state.weekStart, 7);
            saveState();
            await refresh();
        });
    }

    // Exposer refresh globalement pour les boutons de moniteurs ajoutés dynamiquement
    window.refreshPlanning = refresh;
    const refreshVisibleSchedule = () => {
        if (!document.hidden && planningGrid?.getAttribute('aria-busy') !== 'true') refresh({background:true,automatic:true});
    };
    setInterval(refreshVisibleSchedule, 30000);
    document.addEventListener('visibilitychange', refreshVisibleSchedule);

    window.addEventListener('auth-session-ready', () => refresh(), { once: true });
    if (['admin','secretary'].includes(window.authenticatedUser?.role)) refresh();
})();

// ?.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.?
// GESTION DES DEMANDES D'ANNULATION
// ?.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.?

let cancellationRequests = [];
let documentReviews = [];
const DOCUMENT_REVIEW_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
let documentReviewLastRequestedAt = null;
let documentReviewLoad = null;
let documentReviewLoadFailed = false;
let documentReviewRequestSequence = 0;

function loadDocumentReviewNotifications({ afterChange = false } = {}) {
    if (documentReviewLoad && !afterChange) return documentReviewLoad;
    const requestSequence = ++documentReviewRequestSequence;
    documentReviewLastRequestedAt = Date.now();
    documentReviewLoad = (async () => {
        try {
            const payload = await fetchAdminPlanningData({ type: 'document-reviews' });
            if (requestSequence !== documentReviewRequestSequence) return;
            documentReviews = payload.reviews || [];
            documentReviewLoadFailed = false;
        } catch (error) {
            if (requestSequence !== documentReviewRequestSequence) return;
            console.error('Erreur chargement documents a verifier:', error);
            documentReviewLoadFailed = true;
        }
    })().finally(() => {
        if (requestSequence !== documentReviewRequestSequence) return;
        documentReviewLoad = null;
        updateDocumentReviewUI();
    });
    return documentReviewLoad;
}

function updateDocumentReviewUI() {
    const pill = document.getElementById('documentReviewPill');
    const countElement = document.getElementById('statDocumentReviews');
    const list = document.getElementById('documentReviewList');
    const pendingCount = documentReviews.reduce((total, review) => total + Number(review.pending_count || 0), 0);

    if (pill) {
        pill.style.display = 'flex';
        pill.dataset.attention = String(pendingCount > 0 || documentReviewLoadFailed);
        pill.setAttribute('aria-label', documentReviewLoadFailed ? 'Documents à vérifier : actualisation indisponible' : `${pendingCount} document${pendingCount === 1 ? '' : 's'} à vérifier`);
    }
    if (countElement) countElement.textContent = documentReviewLoadFailed ? '!' : pendingCount;
    const dot = document.getElementById('documentTaskDot');
    if (dot) dot.hidden = !(pendingCount > 0 || documentReviewLoadFailed);
    const taskStatus = document.getElementById('documentTaskStatus');
    const taskLabel = documentReviewLoadFailed ? 'Vérification indisponible' : pendingCount > 0 ? 'Action requise' : 'Aucun document en attente';
    if (taskStatus && taskStatus.textContent !== taskLabel) taskStatus.textContent = taskLabel;
    if (!list) return;

    if (documentReviewLoadFailed) {
        list.innerHTML = '<p role="alert">Documents temporairement indisponibles. Le compteur n\'a pas pu être actualisé.</p><button type="button" data-retry-document-reviews>Réessayer</button>';
        list.querySelector('[data-retry-document-reviews]').addEventListener('click', loadDocumentReviewNotifications);
        return;
    }

    if (!documentReviews.length) {
        list.innerHTML = '<p class="empty-message">Aucun document en attente de verification.</p>';
        return;
    }

    list.innerHTML = documentReviews.map((review) => {
        const uploadedAt = review.last_uploaded_at ? new Date(review.last_uploaded_at) : null;
        const uploadedLabel = uploadedAt && !Number.isNaN(uploadedAt.getTime())
            ? uploadedAt.toLocaleString('fr-FR', { dateStyle: 'medium', timeStyle: 'short' })
            : 'En attente de verification';
        return `
            <div class="cancellation-card">
                <div class="card-header">
                    <div class="student-info">
                        <h4>${escapeHtml(review.user_name || review.user_email)}</h4>
                        <p><i class="fas fa-envelope"></i> ${escapeHtml(review.user_email)}</p>
                        <p style="margin-top:4px;"><i class="fas fa-clock"></i> ${escapeHtml(uploadedLabel)}</p>
                    </div>
                    <div class="slot-badge" style="background:#e8f2ff;color:#0066cc;">
                        <i class="fas fa-file-circle-check"></i>
                        ${Number(review.pending_count || 0)} document(s) a verifier
                    </div>
                </div>
                <div class="card-actions">
                    <button type="button" class="btn-accept" data-open-document-review="${escapeHtml(review.user_email)}" style="background:#0071e3;">
                        <i class="fas fa-folder-open"></i> Verifier les documents
                    </button>
                </div>
            </div>
        `;
    }).join('');

    list.querySelectorAll('[data-open-document-review]').forEach((button) => {
        button.addEventListener('click', () => window.viewInscriptionDocuments(button.dataset.openDocumentReview, true));
    });
}

window.toggleDocumentReviewPanel = function() {
    const panel = document.getElementById('documentReviewPanel');
    if (panel) {
        const open = panel.style.display === 'none' || !panel.style.display;
        panel.style.display = open ? 'block' : 'none';
        document.getElementById('documentReviewPill')?.setAttribute('aria-expanded', String(open));
        if (open) {
            panel.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
            loadDocumentReviewNotifications();
        }
    }
};

async function loadCancellationRequests() {
    try {
        const payload = await fetchAdminPlanningData({ type: 'cancellation-requests' });
        cancellationRequests = payload.requests || [];
        updateCancellationUI();
    } catch (err) {
        console.error('Exception loading cancellation requests:', err);
        const pill = document.getElementById('cancellationPill');
        if (pill) {
            pill.dataset.attention = 'true';
            pill.setAttribute('aria-label', "Demandes d'annulation : actualisation indisponible");
        }
        for (const id of ['statCancellations', 'cancellationActionCount']) {
            const counter = document.getElementById(id);
            if (counter) counter.textContent = '!';
        }
        const dot = document.getElementById('cancellationTaskDot');
        if (dot) dot.hidden = false;
        const status = document.getElementById('cancellationTaskStatus');
        if (status) status.textContent = 'Vérification indisponible';
        const list = document.getElementById('cancellationList');
        if (list) {
            list.innerHTML = '<p role="alert">Les demandes d’annulation n’ont pas pu être actualisées.</p><button type="button" data-retry-cancellations>Réessayer</button>';
            list.querySelector('[data-retry-cancellations]')?.addEventListener('click', loadCancellationRequests);
        }
    }
}

function updateCancellationUI() {
    const pill = document.getElementById('cancellationPill');
    const statEl = document.getElementById('statCancellations');
    const actionCountEl = document.getElementById('cancellationActionCount');
    const listEl = document.getElementById('cancellationList');

    const count = cancellationRequests.length;

    if (pill) {
        pill.style.display = 'flex';
        pill.dataset.attention = String(count > 0);
        pill.setAttribute('aria-label', `${count} demande${count === 1 ? '' : 's'} d’annulation en attente`);
    }
    const dot = document.getElementById('cancellationTaskDot');
    if (dot) dot.hidden = count === 0;
    const status = document.getElementById('cancellationTaskStatus');
    if (status) status.textContent = count > 0 ? 'Action requise' : 'Aucune annulation en attente';
    if (statEl) {
        statEl.textContent = count;
    }
    if (actionCountEl) {
        actionCountEl.textContent = count;
    }

    if (listEl) {
        if (count === 0) {
            listEl.innerHTML = '<p class="empty-message">Aucune demande d\'annulation en attente.</p>';
        } else {
            listEl.innerHTML = cancellationRequests.map(req => {
                const safeId = escapeHtml(req.id);
                const safeName = escapeHtml(req.user_name || 'élève inconnu');
                const safeEmail = escapeHtml(req.user_email || '-');
                const safeReason = escapeHtml(req.reason || 'Aucun motif fourni');
                const safeInstructor = escapeHtml(req.instructor || 'Moniteur inconnu');
                const createdAt = new Date(req.created_at).toLocaleDateString('fr-FR', {
                    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
                });
                
                const slotDate = req.slot_date ? new Date(req.slot_date).toLocaleDateString('fr-FR', {
                    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric'
                }) : 'Date inconnue';
                
                const slotTime = escapeHtml(req.slot_time || 'Heure inconnue');
                
                const justificationLink = req.justification_file 
                    ? `<a href="${escapeHtml(req.justification_file)}" target="_blank" class="justification-link" download="${escapeHtml(req.justification_filename || 'justificatif')}">
                        <i class="fas fa-paperclip"></i> Voir le justificatif (${escapeHtml(req.justification_filename || 'fichier')})
                       </a>`
                    : req.justification_filename
                    ? `<button type="button" class="justification-link" data-cancellation-attachment="${safeId}" style="border:0;cursor:pointer;font:inherit;">
                        <i class="fas fa-paperclip"></i> Voir le justificatif (${escapeHtml(req.justification_filename)})
                       </button>`
                    : '<span style="font-size:0.8rem;color:var(--text2);"><i class="fas fa-exclamation-triangle"></i> Aucun justificatif fourni</span>';

                return `
                    <div class="cancellation-card" data-request-id="${safeId}">
                        <div class="card-header">
                            <div class="student-info">
                                <h4>${safeName}</h4>
                                <p><i class="fas fa-envelope"></i> ${safeEmail}</p>
                                <p style="margin-top:4px;"><i class="fas fa-clock"></i> Demande du ${createdAt}</p>
                            </div>
                            <div style="text-align:right;">
                                <div class="slot-badge" style="margin-bottom:6px;">
                                    <i class="fas fa-calendar"></i> ${slotDate}
                                </div>
                                <div style="font-size:0.85rem;font-weight:600;color:var(--orange);">
                                    <i class="fas fa-clock"></i> ${slotTime} - ${safeInstructor}
                                </div>
                            </div>
                        </div>
                        <div class="reason-section">
                            <label>Motif de l'annulation</label>
                            <p>${safeReason}</p>
                        </div>
                        ${justificationLink}
                        <div class="reason-section" style="margin-top:10px;">
                            <label>Motif admin si refus</label>
                            <textarea data-admin-reason-for="${safeId}" rows="2" placeholder="Exemple : justificatif insuffisant ou demande hors délai..." style="width:100%;margin-top:6px;padding:10px;border:1px solid var(--border);border-radius:10px;font:inherit;resize:vertical;"></textarea>
                        </div>
                        <div class="card-actions">
                            <button class="btn-accept" onclick="handleCancellationDecision('${safeId}', 'accepted')">
                                <i class="fas fa-check"></i> Accepter
                            </button>
                            <button class="btn-refuse" onclick="handleCancellationDecision('${safeId}', 'refused')">
                                <i class="fas fa-times"></i> Refuser
                            </button>
                        </div>
                    </div>
                `;
            }).join('');
            listEl.querySelectorAll('[data-cancellation-attachment]').forEach((button) => {
                button.addEventListener('click', () => window.openCancellationJustification(button.dataset.cancellationAttachment));
            });
        }
    }
}

window.toggleCancellationPanel = function() {
    const panel = document.getElementById('cancellationPanel');
    if (panel) {
        const open = panel.style.display === 'none' || !panel.style.display;
        panel.style.display = open ? 'block' : 'none';
        document.getElementById('cancellationPill')?.setAttribute('aria-expanded', String(open));
        if (open) panel.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    }
};

window.handleCancellationDecision = async function(requestId, decision) {
    const adminReasonInput = document.querySelector(`[data-admin-reason-for="${requestId}"]`);
    const adminReason = (adminReasonInput?.value || '').trim();
    if (decision === 'refused' && adminReason.length < 3) {
        alert('Ajoute un motif admin avant de refuser la demande. Il sera envoyé à l’élève par email.');
        adminReasonInput?.focus();
        return;
    }

    const confirmMsg = decision === 'accepted'
        ? 'Accepter cette demande d\'annulation ?\n\nLe créneau redeviendra disponible pour les autres élèves.'
        : `Refuser cette demande d'annulation ?\n\nMotif envoyé à l'élève : ${adminReason}\n\nL'heure restera comptée dans le forfait de l'élève.`;

    if (!confirm(confirmMsg)) return;

    try {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('AUTH_REQUIRED');

        const response = await fetch('/.netlify/functions/admin-cancellation-decision', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ request_id: requestId, decision, admin_reason: adminReason })
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.ok) {
            throw new Error(result?.error || 'ADMIN_CANCELLATION_DECISION_FAILED');
        }

        cancellationRequests = cancellationRequests.filter(request => String(request.id) !== String(requestId));
        updateCancellationUI();
        window.refreshPlanningAfterChange(result);
        Promise.allSettled([loadCancellationRequests(), loadDesistementsPlanning()]).then(results => {
            for (const check of results) if (check.status === 'rejected') console.warn('Décision enregistrée, vérification:', check.reason);
        });

        if (decision === 'accepted' && result.slot_id && typeof showAvailableStudentsForSlot === 'function') {
            showAvailableStudentsForSlot(result.slot_id).catch((error) => {
                console.warn('Impossible d afficher les eleves disponibles apres annulation:', error);
            });
        }
        
        alert(decision === 'accepted' 
            ? `Demande acceptée. Le créneau est maintenant disponible.${result.email_sent ? ' Email envoyé à l’élève.' : ' Attention : email non envoyé.'}` 
            : `Demande refusée. L'heure reste comptée.${result.email_sent ? ' Email envoyé à l’élève.' : ' Attention : email non envoyé.'}`);

    } catch (err) {
        console.error('Error handling cancellation decision:', err);
        alert('Erreur lors du traitement de la demande.');
    }
};

window.openCancellationJustification = async function(requestId) {
    try {
        const payload = await fetchAdminPlanningData({ type: 'cancellation-attachment', requestId });
        const attachment = payload.attachment || {};
        const url = String(attachment.justification_file || '').trim();
        if (!url) throw new Error('JUSTIFICATION_NOT_FOUND');
        const link = document.createElement('a');
        link.href = url;
        link.target = '_blank';
        link.rel = 'noopener';
        link.download = String(attachment.justification_filename || 'justificatif');
        document.body.appendChild(link);
        link.click();
        link.remove();
    } catch (err) {
        console.error('Impossible de charger le justificatif:', err);
        alert(err.message === 'JUSTIFICATION_NOT_FOUND'
            ? 'Le justificatif n’est plus disponible.'
            : 'Impossible de charger le justificatif. Réessaie dans quelques instants.');
    }
};

let adminSecondaryPanelsLoaded = false;

function loadAdminSecondaryPanelsWhenReady(attempt = 0) {
    if (!window.authSession?.getToken?.()) {
        if (attempt < 60) setTimeout(() => loadAdminSecondaryPanelsWhenReady(attempt + 1), 100);
        return;
    }
    if (adminSecondaryPanelsLoaded) return;
    adminSecondaryPanelsLoaded = true;
    const canReviewDocuments = window.authSession?.getCachedUser?.()?.role !== 'secretary';
    loadCancellationRequests();
    if (canReviewDocuments) {
        loadInscriptionNotifications();
        loadDocumentReviewNotifications();
    }
    loadDesistementsPlanning();
    if (canReviewDocuments) {
        const refreshVisibleQueues = () => {
            if (document.hidden || !window.authSession?.getToken?.()) return;
            loadCancellationRequests();
            loadInscriptionNotifications();
            if (documentReviewLastRequestedAt === null ||
                Date.now() - documentReviewLastRequestedAt >= DOCUMENT_REVIEW_REFRESH_INTERVAL_MS) {
                loadDocumentReviewNotifications();
            }
        };
        setInterval(refreshVisibleQueues, 30000);
        document.addEventListener('visibilitychange', refreshVisibleQueues);
    }
}

window.addEventListener('auth-session-ready', () => loadAdminSecondaryPanelsWhenReady());
setTimeout(() => loadAdminSecondaryPanelsWhenReady(), 250);

// ?.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.?
// STUDENT SEARCH FUNCTIONALITY
// ?.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.?

window.searchStudent = async function() {
    const searchInput = document.getElementById('slotStudentSearch') || document.getElementById('studentSearchInput');
    const resultsDiv = document.getElementById('slotAutocompleteSuggestions') || document.getElementById('autocompleteSuggestions');
    const searchTerm = searchInput?.value.trim().toLowerCase();
    
    if (!searchTerm || searchTerm.length < 2) {
        if (resultsDiv) {
            resultsDiv.innerHTML = '';
            resultsDiv.classList.remove('active');
        }
        return;
    }
    
    try {
        const results = await getMatchingStudents(searchTerm);
        
        if (!results || results.length === 0) {
            if (resultsDiv) {
                resultsDiv.innerHTML = `
                    <div style="padding: 1rem; color: #86868b; text-align: center;">
                        Aucun élève trouv?<br>
                        <small>Voulez-vous <a href="inscription.html?admin=true" style="color: var(--primary);">inscrire un nouvel élève</a> ?</small>
                    </div>
                `;
                resultsDiv.classList.add('active');
            }
            return;
        }
        
        // Afficher la liste des resultats
        if (resultsDiv) {
            resultsDiv.innerHTML = results.map(student => {
                const displayName = student.nom && student.prenom 
                    ? `${student.prenom} ${student.nom}` 
                    : student.email;
                const transmission = student.transmission_type === 'manual' ? 'BM' : student.transmission_type === 'auto' ? 'BA' : '';
                const pendingBadge = student._pending ? `<span style="margin-left: 0.5rem; padding: 0.15rem 0.5rem; background: #9c27b0; color: white; border-radius: 4px; font-size: 0.7rem; font-weight: 700;">À valider</span>` : '';
                const compatible = !window.currentSlotInfo || isStudentCompatibleWithInstructor(student, window.currentSlotInfo.instructor, window.currentSlotInfo);
                const disabledStyle = compatible ? '' : 'border-left:4px solid #f59e0b;background:#fffbeb;';
                const specialSlotNote = window.currentSlotInfo && isNailNewPackSlot(window.currentSlotInfo)
                    ? 'Créneau Nail réservé aux nouveaux packs'
                    : 'Attention : planning différent, confirmation demandée';
                const compatibilityNote = compatible ? '' : `<div style="font-size:0.75rem;color:#92400e;font-weight:700;margin-top:0.25rem;">${specialSlotNote}</div>`;
                
                return `
                    <div class="suggestion-item" data-student-email="${escapeHtml(student.email)}" style="${disabledStyle}">
                        <div style="display: flex; align-items: center; gap: 0.75rem;">
                            <div style="width: 40px; height: 40px; min-width: 40px; border-radius: 50%; background: var(--primary); color: white; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 1.1rem;">
                                ${escapeHtml((student.prenom?.[0] || student.email[0]).toUpperCase())}
                            </div>
                            <div style="flex: 1; min-width: 0;">
                                <div style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap;">
                                    <span style="font-weight: 600; color: var(--dark); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(displayName)}</span>
                                    ${studentPlanningModeBadge(student, true)}
                                </div>
                                <div style="font-size: 0.85rem; color: #86868b; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">
                                    ${escapeHtml(student.telephone || student.email)}
                                    ${transmission ? `<span style="margin-left: 0.5rem; padding: 0.15rem 0.5rem; background: ${transmission === 'BM' ? '#ff9500' : '#0071e3'}; color: white; border-radius: 4px; font-size: 0.7rem; font-weight: 700;">${transmission}</span>` : ''}${pendingBadge}
                                </div>
                                ${compatibilityNote}
                            </div>
                        </div>
                    </div>
                `;
            }).join('');
            resultsDiv.classList.add('active');
        }
        
    } catch (err) {
        console.error('Search error:', err);
        const resultsDiv = document.getElementById('slotAutocompleteSuggestions');
        if (resultsDiv) {
            resultsDiv.innerHTML = '<div style="padding: 1rem; color: #dc3545; text-align: center;">Erreur lors de la recherche</div>';
            resultsDiv.classList.add('active');
        }
    }
};

let studentDetailsRequestSequence = 0;
function studentHistorySessionState(reservation, now = new Date()) {
    const status = String(reservation.status || '').toLowerCase();
    const start = new Date(reservation.slots?.start_at || NaN);
    const end = new Date(reservation.slots?.end_at || NaN);
    const validRange = Number.isFinite(start.getTime()) && Number.isFinite(end.getTime()) && end > start;
    if (status === 'cancelled_refused') return { statusClass: 'cancelled', statusLabel: 'Refusée' };
    if (status.includes('cancelled') || status === 'canceled' || status === 'refused') {
        return { statusClass: 'cancelled', statusLabel: status === 'refused' ? 'Refusée' : 'Annulée' };
    }
    if (!['upcoming', 'booked', 'pending', 'done', 'completed'].includes(status)) {
        return { statusClass: 'pending', statusLabel: 'Statut à vérifier' };
    }
    if (!validRange) return { statusClass: 'pending', statusLabel: 'Créneau introuvable' };
    if (reservation.attendance_status === 'absent' || reservation.attendance?.status === 'absent') {
        return { statusClass: 'absent', statusLabel: 'Absent · cours décompté', absent: true,
            completed: end <= now, upcoming: end > now };
    }
    if (status === 'done' || status === 'completed' || end <= now) {
        return { statusClass: 'completed', statusLabel: 'Effectué', completed: true };
    }
    if (reservation.payment_suspended === true && start > now) {
        return { statusClass: 'suspended', statusLabel: 'Suspendue', upcoming: true };
    }
    return { statusClass: status === 'pending' ? 'pending' : 'upcoming',
        statusLabel: start < now ? 'En cours' : status === 'pending' ? 'En attente' : 'À venir', upcoming: true };
}
window.displayStudentDetails = async function(student) {
    const requestSequence = ++studentDetailsRequestSequence;
    const modalBody = document.getElementById('studentDetailsBody');
    const modal = document.getElementById('studentDetailsModal');
    if (!modalBody || !modal || (!student?.email && !student?.id)) return false;
    modalBody.dataset.studentEmail = student.email || '';
    modalBody.dataset.profileRequest = String(requestSequence);
    modalBody.setAttribute('aria-busy', 'true');
    modalBody.innerHTML = '<p role="status">Chargement de la fiche de ' + escapeHtml([student.prenom, student.nom].filter(Boolean).join(' ') || student.email || 'l’élève') + '…</p>';
    modal.classList.add('active');
    try {
        const detailsPayload = await fetchAdminPlanningData({ type: 'student-details', purpose: 'profile', ...(student.email ? { email: student.email } : {}),
            ...(student.id ? { student_id: String(student.id) } : {}) });
        if (requestSequence !== studentDetailsRequestSequence || !modal.classList.contains('active')) return false;
        if (!detailsPayload.student) {
            window.invalidateAdminPlanningData();
            throw new Error('STUDENT_NOT_FOUND');
        }
        student = { ...detailsPayload.student, ...(detailsPayload.confirmed_profile || {}) };
        modalBody.dataset.studentEmail = student.email;
        const reservations = detailsPayload.reservations || [];
        const cancellations = detailsPayload.cancellations || [];
        
        // Calculer les statistiques
        const now = new Date();
        
        // Use the same active statuses and end-of-course boundary as the planning.
        const consumedSessions = (reservations || []).filter(r => r.counts_toward_balance !== false).filter(r => {
            return studentHistorySessionState(r, now).completed;
        });
        const completedSessions = consumedSessions.filter(r => !studentHistorySessionState(r, now).absent);
        const totalHours = consumedSessions.reduce((sum, reservation) => {
            const slot = reservation.slots;
            if (!slot?.start_at || !slot?.end_at) return sum;
            const duration = (new Date(slot.end_at) - new Date(slot.start_at)) / (1000 * 60 * 60);
            return sum + lessonUnitsForDuration(student, duration);
        }, 0);
        
        // Compter les annulations acceptées (status 'accepted' ou 'approved')
        const totalCancellations = (cancellations || []).filter(c => 
            c.status === 'accepted' || c.status === 'approved'
        ).length;
        
        // A course remains reserved until it ends, including booked/pending rows.
        const upcomingSessions = (reservations || []).filter(r => r.counts_toward_balance !== false).filter(r => {
            const state = studentHistorySessionState(r, now);
            return state.upcoming && !state.absent;
        });
        
        // Construire le HTML
        const mode = studentPlanningMode(student);
        const totalCompletedForChange = totalHours + Math.max(0, Number(student.hours_completed_initial || 0));
        const hasAbsences = reservations.some(r => r.counts_toward_balance !== false && (r.attendance_status === 'absent' || r.attendance?.status === 'absent'));
        const completedLabel = hasAbsences ? (isCourseBasedStudent(student) ? 'Cours décomptés (absences incluses)' : 'Heures décomptées (absences incluses)') : isCourseBasedStudent(student) ? 'Cours effectués' : 'Heures effectuées';
        const actionTitle = isCourseBasedStudent(student) ? 'Ajouter des cours (paiement cash)' : 'Ajouter des heures (paiement cash)';
        const actionInputLabel = isCourseBasedStudent(student) ? 'Nombre de cours (1-20)' : "Nombre d'heures (1-20)";
        const emailArgument = escapeHtml(JSON.stringify(student.email));
        const prenomArgument = escapeHtml(JSON.stringify(student.prenom || ''));
        const nomArgument = escapeHtml(JSON.stringify(student.nom || ''));
        const packArgument = escapeHtml(JSON.stringify(student.forfait || ''));
        const nameArgument = escapeHtml(JSON.stringify([student.prenom,student.nom].filter(Boolean).join(' ')));
        const user = window.authenticatedUser || window.authSession?.getCachedUser?.();
        const canManageReports = (user?.app_role || user?.role) === 'admin';
        const reportSessions = new Map();
        
        modalBody.innerHTML = `
            <!-- Informations personnelles -->
            <div class="info-section">
                <h3><i class="fas fa-user"></i> Informations personnelles</h3>
                <div class="info-grid">
                    <div class="info-item">
                        <label>Nom complet</label>
                        <span>${escapeHtml(student.prenom || '-')} ${escapeHtml(student.nom || '-')}</span>
                    </div>
                    <div class="info-item">
                        <label>Email</label>
                        <span>${escapeHtml(student.email || '-')}</span>
                    </div>
                    <div class="info-item">
                        <label>Téléphone</label>
                        <span>${escapeHtml(student.telephone || '-')}</span>
                    </div>
                    <div class="info-item">
                        <label>Date de naissance</label>
                        <span>${student.date_nais ? new Date(student.date_nais).toLocaleDateString('fr-FR') : '-'}</span>
                    </div>
                    <div class="info-item">
                        <label><i class="fas fa-car"></i> Transmission</label>
                        <span style="font-weight: 600; color: ${student.transmission_type === 'manual' ? '#FF6B6B' : '#4CAF50'};">
                            ${student.transmission_type === 'manual' ? 'Manuelle (BM)' : student.transmission_type === 'auto' ? 'Automatique (BA)' : 'Non renseigné'}
                        </span>
                    </div>
                    <div class="info-item" style="border-left: 4px solid ${mode.border}; background: ${mode.bg};">
                        <label><i class="fas ${mode.icon}"></i> Mode planning</label>
                        <span style="font-weight: 800; color: ${mode.color};">${mode.label}</span>
                        <small style="display:block;margin-top:0.35rem;color:${mode.color};font-weight:600;">${mode.description}</small>
                    </div>
                    <div class="info-item">
                        <label>Adresse</label>
                        <span>${escapeHtml(student.adresse || '-')}</span>
                    </div>
                    <div class="info-item">
                        <label>Code postal</label>
                        <span>${escapeHtml(student.code_postal || '-')}</span>
                    </div>
                    <div class="info-item">
                        <label>Ville</label>
                        <span>${escapeHtml(student.ville || '-')}</span>
                    </div>
                    <div class="info-item">
                        <label><i class="fas fa-id-card"></i> Numéro NEPH</label>
                        <span style="font-family: monospace; font-weight: 600; color: ${student.numero_neph ? '#0071e3' : 'inherit'};">
                            ${escapeHtml(student.numero_neph || 'Non renseigné')}
                        </span>
                    </div>
                </div>
            </div>
            
            <!-- Forfait et statistiques -->
            <div class="info-section">
                <h3><i class="fas fa-chart-line"></i> Forfait et statistiques</h3>
                <div class="info-grid">
                    <div class="info-item">
                        <label>Forfait choisi</label>
                        <span>${student.forfait || 'Non défini'}</span>
                    </div>
                    <div class="info-item">
                        <label>${completedLabel}</label>
                        <span style="color: var(--green); font-weight: 700;">${formatStudentBalance(student, totalCompletedForChange)}</span>
                    </div>
                    <div class="info-item">
                        <label>Séances réalisées</label>
                        <span>${completedSessions.length}</span>
                    </div>
                    <div class="info-item">
                        <label>Séances à venir</label>
                        <span>${upcomingSessions.length}</span>
                    </div>
                    <div class="info-item">
                        <label>Annulations</label>
                        <span style="color: var(--red); font-weight: 700;">${totalCancellations}</span>
                    </div>
                    <div class="info-item">
                        <label>Date d'inscription</label>
                        <span>${student.created_at ? new Date(student.created_at).toLocaleDateString('fr-FR') : '-'}</span>
                    </div>
                </div>
            </div>
            
            <section class="info-section" data-admin-student-payments hidden>
                <h3><i class="fas fa-money-bill" aria-hidden="true"></i> Paiements du forfait</h3>
                <div data-student-payment-content><p role="status">Chargement des règlements…</p></div>
            </section>

            <!-- Historique des séances -->
            <div class="info-section">
                <h3><i class="fas fa-history"></i> Historique des séances (${(reservations || []).length})</h3>
                <details class="ap-course-details" data-profile-session-history>
                    <summary>${canManageReports && reservations.length ? 'Séances et bilans' : 'Détails des séances'}</summary>
                ${reservations.some(reservation => reservation.counts_toward_balance === false) ? '<p style="font-size:.85rem;color:var(--text2);">L’historique inclut les anciens forfaits. Les statistiques ci-dessus concernent le forfait actuel.</p>' : ''}
                ${(reservations || []).length === 0 ? '<p style="color: var(--text2); font-style: italic;">Aucune séance enregistrée.</p>' : `
                    <table class="sessions-table">
                        <thead>
                            <tr>
                                <th>Date</th>
                                <th>Horaire</th>
                                <th>Moniteur</th>
                                <th>Statut</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${[...reservations].sort((a, b) => {
                                const dateA = a.slots?.start_at ? new Date(a.slots.start_at) : new Date(0);
                                const dateB = b.slots?.start_at ? new Date(b.slots.start_at) : new Date(0);
                                return dateB - dateA; // Tri décroissant (plus récent en premier)
                            }).map(res => {
                                const slotDate = res.slots?.start_at ? new Date(res.slots.start_at) : null;
                                const dateStr = slotDate ? slotDate.toLocaleDateString('fr-FR', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }) : '-';
                                const slotEnd = res.slots?.end_at ? new Date(res.slots.end_at) : null;
                                const clock = value => `${String(value.getHours()).padStart(2, '0')}:${String(value.getMinutes()).padStart(2, '0')}`;
                                const timeStr = slotDate ? `${clock(slotDate)}${slotEnd ? ` – ${clock(slotEnd)}` : ''}` : '-';
                                const instructor = res.slots?.instructor || res.instructor || '-';
                                const { statusClass, statusLabel, completed, upcoming, absent } = studentHistorySessionState(res, now);
                                const slotId = res.slots?.id;
                                const reservationId = String(res.id || '');
                                let reportAction = '';
                                if (canManageReports && reservationId && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(slotId || '')
                                    && (completed || upcoming) && !absent) {
                                    const label = slotDate > now ? 'Préparer les thèmes' : 'Ouvrir le bilan';
                                    reportSessions.set(reservationId, { slotId, reservationId, email: student.email, prenom: student.prenom, nom: student.nom, date: dateStr });
                                    reportAction = `<button type="button" class="ap-action-button ap-session-report" data-profile-session-report="${escapeHtml(reservationId)}" aria-label="${label} du ${escapeHtml(dateStr)} à ${escapeHtml(timeStr)}">${label}</button>`;
                                }

                                return `
                                    <tr>
                                        <td>${dateStr}</td>
                                        <td>${timeStr}</td>
                                        <td><strong>${escapeHtml(instructor)}</strong></td>
                                        <td><span class="status-badge ${statusClass}" data-payment-session-status="${escapeHtml(res.id || '')}">${statusLabel}</span>${res.counts_toward_balance === false ? '<small style="display:block;margin-top:4px;color:var(--text2);">Ancien forfait · hors solde actuel</small>' : ''}${reportAction}</td>
                                    </tr>
                                `;
                            }).join('')}
                        </tbody>
                    </table>
                `}
                </details>
            </div>
        `;
        
        // Section Notes Admin
        modalBody.innerHTML += `
            <div class="info-section ap-profile-notes">
                <h3><i class="fas fa-sticky-note"></i> Notes admin (non incluses dans le PDF/Email)</h3>
                <div style="margin-top: 1rem;">
                    <textarea id="adminNotesTextarea" 
                        class="ap-notes-field"
                        placeholder="Ajoutez des notes ou commentaires sur cet élève (visible uniquement côté admin)...">${escapeHtml(student.notes_admin || '')}</textarea>
                    <div style="margin-top: 0.75rem; display: flex; flex-wrap: wrap; gap: 0.75rem;">
                        <button id="adminNotesSaveButton" type="button" class="ap-action-button ap-action-primary" onclick="saveAdminNotes(${emailArgument}, this)">
                            <i class="fas fa-save"></i> Sauvegarder les notes
                        </button>
                        <button id="adminNotesClearButton" type="button" class="ap-action-button" onclick="clearAdminNotes(${emailArgument}, this)">
                            <i class="fas fa-eraser"></i> Effacer
                        </button>
                    </div>
                    <p id="adminNotesFeedback" role="status" aria-live="polite" style="margin: 0.75rem 0 0;"></p>
                </div>
            </div>
        `;
        
        // Boutons d'action
        modalBody.innerHTML += `
            <div class="info-section ap-profile-actions">
                <h3><i class="fas fa-calendar-plus"></i> Actions</h3>
                <div class="ap-action-grid">
                    <button class="ap-action-button ap-action-primary" onclick="showSlotSelectionForStudent(${emailArgument}, ${prenomArgument}, ${nomArgument})">
                        <i class="fas fa-calendar-check"></i> Placer sur le planning
                    </button>
                    ${reportSessions.size ? '<button class="ap-action-button" type="button" data-profile-show-session-history><i class="fas fa-clipboard-check" aria-hidden="true"></i> Choisir une séance pour le bilan</button>' : ''}
                    ${canManageReports ? '<button class="ap-action-button" type="button" data-profile-evaluate-themes><i class="fas fa-list-check" aria-hidden="true"></i> Évaluer les thèmes</button>' : ''}
                    <button class="ap-action-button" onclick="openChangeForfaitModal(${emailArgument}, ${prenomArgument}, ${nomArgument}, ${packArgument}, ${totalCompletedForChange})">
                        <i class="fas fa-exchange-alt"></i> Changer de forfait
                    </button>
                    <button class="ap-action-button" onclick="downloadStudentPDF(${emailArgument})">
                        <i class="fas fa-file-pdf"></i> Télécharger le récapitulatif élève
                    </button>
                    <a class="ap-action-button" href="admin-evaluation.html?student=${encodeURIComponent(student.email)}">
                        <i class="fas fa-clipboard-check" aria-hidden="true"></i> Voir l’évaluation de départ
                    </a>
                    <span data-profile-evaluation-actions></span>
                    <button class="ap-action-button" onclick="sendStudentPDFByEmail(${emailArgument})">
                        <i class="fas fa-envelope"></i> Envoyer par email
                    </button>
                    <button class="ap-action-button" onclick="viewInscriptionDocuments(${emailArgument})">
                        <i class="fas fa-file-alt"></i> Documents
                    </button>
                    <button class="ap-action-button" onclick="openAdminExamResultModal(${emailArgument}, ${nameArgument})">
                        <i class="fas fa-trophy"></i> Saisir résultat examen
                    </button>
                </div>
            </div>
            
            <!-- Ajout d'heures (paiement cash) -->
            <div class="info-section ap-profile-balance">
                <h3><i class="fas fa-clock"></i> ${actionTitle}</h3>
                <div style="margin-top: 1rem; display: flex; gap: 1rem; align-items: flex-end;">
                    <div style="flex: 1;">
                        <label style="display: block; font-weight: 600; margin-bottom: 6px; font-size: 0.9rem;">
                            ${actionInputLabel}
                        </label>
                        <input type="number" id="addHoursInput" min="1" max="20" placeholder="1-20"
                            style="width: 100%; padding: 10px; border: 1px solid #ccc; border-radius: 8px; font-size: 0.95rem;">
                    </div>
                    <button class="ap-action-button ap-action-primary" onclick="addStudentHours(${emailArgument}, this)">
                        <i class="fas fa-check"></i> Ajouter
                    </button>
                </div>
            </div>
        `;
        
        // Afficher la modal
        if (modal) {
            modal.classList.add('active');
        }
        const sessionHistory = modalBody.querySelector('[data-profile-session-history]');
        modalBody.querySelector('[data-profile-show-session-history]')?.addEventListener('click', () => {
            sessionHistory.open = true;
            sessionHistory.querySelector('[data-profile-session-report]')?.focus();
        });
        sessionHistory.addEventListener('click', event => {
            const button = event.target.closest('[data-profile-session-report]');
            const lesson = reportSessions.get(button?.dataset.profileSessionReport);
            if (lesson && requestSequence === studentDetailsRequestSequence && modal.classList.contains('active')) {
                window.BreteuilLessonReports?.open(lesson);
            }
        });
        window.evaluationProfile.mount(modalBody, { ...student, role: 'admin' });
        window.adminProfileEvaluation?.mount(modalBody, student);
        window.adminProfileEditor?.mount(modalBody, student);
        window.adminStudentRemoval?.mount(modalBody, student);
        window.adminStudentArchive?.mountProfile(modalBody, student);
        window.adminStudentContract?.mount(modalBody, student);
        window.adminImageConsent?.mount(modalBody, student);
        window.packFinishUI?.mountProfile(modalBody, { ...student, role: 'admin' });
        window.adminStudentPayments?.mount(modalBody.querySelector('[data-admin-student-payments]'), student, () => {
            window.refreshPlanningAfterChange?.();
            fetchAdminPlanningData({ type: 'student-details', purpose: 'profile', email: student.email }).then(fresh => {
                if (requestSequence !== studentDetailsRequestSequence || !modal.classList.contains('active')) return;
                const byId = new Map((fresh.reservations || []).map(reservation => [String(reservation.id), reservation]));
                modalBody.querySelectorAll('[data-payment-session-status]').forEach(badge => {
                    const reservation = byId.get(badge.dataset.paymentSessionStatus);
                    if (!reservation) return;
                    const { statusClass, statusLabel } = studentHistorySessionState(reservation);
                    badge.className = `status-badge ${statusClass}`;
                    badge.textContent = statusLabel;
                });
            }).catch(error => console.warn('Encaissement enregistré, vérification de la fiche:', error));
        });
        const history = document.createElement('section');
        history.className = 'info-section';
        history.innerHTML = '<h3>Bilans pédagogiques</h3><details class="ap-course-details"><summary aria-label="Détails des bilans pédagogiques">Détails</summary><div data-admin-pedagogical-history>Chargement…</div></details>';
        modalBody.appendChild(history);
        const pedagogicalHistory = history.querySelector('[data-admin-pedagogical-history]');
        const isCurrent = () => requestSequence === studentDetailsRequestSequence && modal.classList.contains('active');
        const refreshPedagogicalHistory = () => {
            if (isCurrent()) return renderAdminPedagogicalHistory(student.email, pedagogicalHistory);
        };
        modalBody.querySelector('[data-profile-evaluate-themes]')?.addEventListener('click', () => {
            if (isCurrent()) window.BreteuilAdminStudentCompetencies?.open(student, { isCurrent, onSaved: refreshPedagogicalHistory });
        });
        refreshPedagogicalHistory();
        modalBody.setAttribute('aria-busy', 'false');
        return true;
        
    } catch (err) {
        if (requestSequence !== studentDetailsRequestSequence || !modal.classList.contains('active')) return false;
        console.error('Error displaying student details:', err);
        modalBody.setAttribute('aria-busy', 'false');
        modalBody.innerHTML = '<p role="alert">Impossible de charger cette fiche pour le moment.</p><button type="button" data-retry-profile>Réessayer</button>';
        modalBody.querySelector('[data-retry-profile]').onclick = () => window.displayStudentDetails(student);
        return false;
    }
};

window.addEventListener?.('breteuil:lesson-report-saved', ({ detail }) => {
    const profile = document.getElementById('studentDetailsBody');
    const savedReservationId = String(detail?.reservationId || '');
    if (profile && savedReservationId && document.getElementById('studentDetailsModal')?.classList.contains('active')
        && [...profile.querySelectorAll('[data-profile-session-report]')].some(button => button.dataset.profileSessionReport === savedReservationId)) {
        renderAdminPedagogicalHistory(profile.dataset.studentEmail, profile.querySelector('[data-admin-pedagogical-history]'));
    }
    const calendarProfile = document.getElementById('studentDetails');
    const history = calendarProfile?.querySelector('#adminPedagogicalHistory');
    if (detail?.slotId && calendarProfile?.dataset.attendanceSlot === detail.slotId
        && document.getElementById('studentModal')?.classList.contains('active') && history?.dataset.studentEmail) {
        renderAdminPedagogicalHistory(history.dataset.studentEmail, history);
    }
});

// Fonction pour ajouter des heures à un élève (paiement cash)
const adminBalanceAdditionRequests = new Map();
const adminBalanceAdditionLocks = new Set();
function pendingAdminBalanceAddition(requestKey, units) {
    const storageKey = 'admin_balance_pending:' + requestKey;
    let pending = adminBalanceAdditionRequests.get(requestKey);
    if (!pending) {
        try {
            const stored = JSON.parse(window.sessionStorage?.getItem(storageKey) || 'null');
            if (stored && Object.keys(stored).sort().join(',') === 'requestId,units'
                && Number.isInteger(stored.units) && stored.units >= 1 && stored.units <= 20
                && typeof stored.requestId === 'string'
                && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(stored.requestId)) pending = stored;
        } catch (_) { /* The in-memory key still protects retries when storage is unavailable. */ }
    }
    if (!pending || pending.units !== units) pending = { units, requestId: crypto.randomUUID() };
    adminBalanceAdditionRequests.set(requestKey, pending);
    try { window.sessionStorage?.setItem(storageKey, JSON.stringify(pending)); } catch (_) { /* Keep the in-memory key. */ }
    return pending;
}
window.addStudentHours = async function(studentEmail, submitButton = null) {
    const input = submitButton
        ? submitButton.parentElement?.querySelector('#addHoursInput')
        : document.getElementById('addHoursInput');
    const hoursToAdd = Number(input?.value);
    
    if (!Number.isInteger(hoursToAdd) || hoursToAdd < 1 || hoursToAdd > 20) {
        alert('Entre une quantité entière comprise entre 1 et 20.');
        return;
    }
    if (submitButton?.disabled) return;
    const originalButtonHtml = submitButton?.innerHTML;
    let lockKey = null;
    try {
        const access = requireAdmin();
        const token = window.authSession?.getToken?.();
        if (!access.ok) throw new Error('AUTH_REQUIRED');
        const actor = String(access.email || '').trim().toLowerCase();
        if (!token || !actor) throw new Error('AUTH_REQUIRED');
        const email = String(studentEmail || '').trim().toLowerCase();
        const requestKey = JSON.stringify([actor, email]);
        if (adminBalanceAdditionLocks.has(requestKey)) return;
        lockKey = requestKey;
        adminBalanceAdditionLocks.add(lockKey);
        if (submitButton) {
            submitButton.disabled = true;
            submitButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Ajout...';
        }
        const pending = pendingAdminBalanceAddition(requestKey, hoursToAdd);
        const response = await fetch('/.netlify/functions/admin-lesson-contracts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify({ action: 'add-hours', email, units: hoursToAdd, request_id: pending.requestId, confirmed: true })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) throw new Error(result.error || 'BALANCE_UPDATE_FAILED');
        const afterGoal = Number(result.after_goal);
        const unit = Number(result.lesson_unit_minutes);
        if (!Number.isFinite(afterGoal) || afterGoal < 0 || ![45, 120].includes(unit)) {
            throw new Error('INVALID_BALANCE_RESPONSE');
        }
        adminBalanceAdditionRequests.delete(requestKey);
        try { window.sessionStorage?.removeItem('admin_balance_pending:' + requestKey); } catch (_) { /* No pending in-memory operation remains. */ }
        const unitLabel = value => unit === 45 ? 'cours' : value === 1 ? 'heure' : 'heures';
        alert(`Ajout enregistré : ${hoursToAdd} ${unitLabel(hoursToAdd)}. Volume total du forfait : ${afterGoal.toLocaleString('fr-FR')} ${unitLabel(afterGoal)}.`);
        if (input) input.value = '';
        try {
            window.invalidateAdminPlanningData();
            await window.displayStudentDetails({ email });
        } catch (refreshError) {
            console.warn('Solde enregistré ; actualisation de la fiche indisponible.', refreshError);
        }
    } catch (err) {
        console.error('Error adding student hours:', err);
        if (err.message === 'STUDENT_NOT_FOUND') {
            alert("Ce dossier n'a pas encore de compte élève actif. Finalise d'abord son inscription avant d'ajouter du solde.");
        } else if (err.message === 'AUTH_REQUIRED') {
            alert('Ta session administrateur a expiré. Reconnecte-toi puis recommence.');
        } else if (err.message === 'REQUEST_ID_CONFLICT') {
            // The database rejected this operation before any write. Keep the
            // quantity, but let the next explicit click use a new request ID.
            adminBalanceAdditionRequests.delete(lockKey);
            try { window.sessionStorage?.removeItem('admin_balance_pending:' + lockKey); } catch (_) { /* The in-memory entry is cleared. */ }
            alert('Cet ajout utilise l’identifiant d’une autre opération. Aucun nouveau solde n’a été ajouté. Vérifie la fiche puis réessaie.');
        } else if (err.message === 'CONTRACT_BALANCE_MISMATCH') {
            alert('Le solde du contrat a changé. Recharge la fiche avant de recommencer.');
        } else if (err.message === 'LOCAL_SCHEDULE_PREVIEW_READ_ONLY') {
            alert('Cette action est désactivée dans cet aperçu local. Aucun solde modifié.');
        } else {
            alert('L’ajout n’a pas pu être confirmé. Réessaie avec la même quantité pour éviter un doublon.');
        }
    } finally {
        if (lockKey) adminBalanceAdditionLocks.delete(lockKey);
        if (submitButton && lockKey) {
            submitButton.disabled = false;
            submitButton.innerHTML = originalButtonHtml;
        }
    }
};

window.closeStudentDetails = function() {
    studentDetailsRequestSequence++;
    const modal = document.getElementById('studentDetailsModal');
    if (modal) {
        modal.classList.remove('active');
    }
};

// Autocomplete functionality
let autocompleteTimeout = null;
let autocompleteRequestSequence = 0;

window.showSuggestions = async function(searchTerm) {
    const requestSequence = ++autocompleteRequestSequence;
    const suggestionsContainer = document.getElementById('autocompleteSuggestions');
    if (!suggestionsContainer) return;
    
    if (!searchTerm) {
        suggestionsContainer.classList.remove('active');
        return;
    }
    
    try {
        const users = await getMatchingStudents(searchTerm, 5);
        if (requestSequence !== autocompleteRequestSequence) return;
        
        if (!users || users.length === 0) {
            suggestionsContainer.classList.remove('active');
            return;
        }
        
        suggestionsContainer.innerHTML = users.map((user, index) => {
            const initials = `${user.prenom?.[0] || ''}${user.nom?.[0] || ''}`.toUpperCase();
            return `
                <div class="suggestion-item" data-user-index="${index}">
                    <div class="suggestion-icon">${escapeHtml(initials)}</div>
                    <div class="suggestion-info">
                        <div class="suggestion-name" style="display:flex;align-items:center;gap:0.45rem;flex-wrap:wrap;">
                            <span>${escapeHtml(user.prenom || '')} ${escapeHtml(user.nom || '')}</span>
                            ${studentPlanningModeBadge(user, true)}
                        </div>
                        <div class="suggestion-email">${escapeHtml(user.email || '')}</div>
                    </div>
                </div>
            `;
        }).join('');
        
        // Add mousedown event listeners to each suggestion (mousedown se d?clenche avant blur)
        const suggestionItems = suggestionsContainer.querySelectorAll('.suggestion-item');
        suggestionItems.forEach((item, index) => {
            item.addEventListener('mousedown', (e) => {
                e.preventDefault(); // Emp?cher le blur de l'input
                selectStudent(users[index]);
            });
        });
        
        suggestionsContainer.classList.add('active');
        
    } catch (err) {
        console.error('Autocomplete error:', err);
    }
};

window.hideSuggestions = function() {
    clearTimeout(autocompleteTimeout);
    autocompleteRequestSequence++;
    const suggestionsContainer = document.getElementById('autocompleteSuggestions');
    if (suggestionsContainer) {
        suggestionsContainer.classList.remove('active');
        suggestionsContainer.innerHTML = '';
    }
};

window.selectStudent = async function(user) {
    try {
        hideSuggestions();
        const searchInput = document.getElementById('studentSearchInput');
        if (searchInput) {
            searchInput.value = `${user.prenom || ''} ${user.nom || ''}`.trim();
        }
        
        await displayStudentDetails(user);
        
    } catch (err) {
        console.error('Error selecting student:', err);
    }
};

// Typing and Enter only list matches; selecting a suggestion opens the profile.
document.addEventListener('DOMContentLoaded', () => {
    const searchInput = document.getElementById('studentSearchInput');
    if (searchInput) {
        searchInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                hideSuggestions();
                const searchTerm = searchInput.value.trim().toLowerCase();
                if (searchTerm.length >= 2) showSuggestions(searchTerm);
            }
        });
        
        // Autocomplete on input - afficher les suggestions pendant la frappe
        searchInput.addEventListener('input', (e) => {
            hideSuggestions();
            
            const searchTerm = e.target.value.trim().toLowerCase();
            
            if (searchTerm.length >= 2) {
                autocompleteTimeout = setTimeout(() => {
                    showSuggestions(searchTerm);
                }, 40);
            }
        });
    }
});

// ?.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.?
// INSCRIPTION NOTIFICATIONS FUNCTIONALITY
// ?.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.?

function registrationDiscoveryHtml(notification = {}) {
    const labels = {
        google: 'Google',
        word_of_mouth: 'Bouche à oreille',
        social_media: 'Réseaux sociaux',
        artificial_intelligence: 'Intelligence artificielle',
        other: 'Autre'
    };
    const source = String(notification.discovery_source || '').trim();
    const label = Object.prototype.hasOwnProperty.call(labels, source) ? labels[source] : 'Non renseigné';
    const detail = source === 'other' && typeof notification.discovery_source_detail === 'string'
        ? notification.discovery_source_detail.trim().slice(0, 200) : '';
    return (detail ? `${label} : ${detail}` : label).replace(/[&<>"']/g, (character) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[character]));
}

window.toggleInscriptionPanel = function() {
    const panel = document.getElementById('inscriptionPanel');
    if (panel) {
        const open = panel.style.display === 'none' || !panel.style.display;
        panel.style.display = open ? 'block' : 'none';
        document.getElementById('inscriptionPill')?.setAttribute('aria-expanded', String(open));
        if (open) panel.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    }
};

// Compatibility alias: use the current escaped registration renderer.
window.loadLegacyInscriptionNotifications = (...args) => window.loadInscriptionNotifications(...args);

let inscriptionNotificationsSequence = 0;
function updateRegistrationTaskIndicator(count, failed = false) {
    const pending = Number(count) > 0;
    const pill = document.getElementById('inscriptionPill');
    if (pill) {
        pill.style.display = 'flex';
        pill.dataset.attention = String(pending || failed);
        pill.setAttribute('aria-label', failed ? 'Inscriptions à traiter : actualisation indisponible' : `${count} inscription${Number(count) === 1 ? '' : 's'} à traiter`);
    }
    const counter = document.getElementById('statInscriptions');
    if (counter) counter.textContent = failed ? '!' : String(count);
    const dot = document.getElementById('inscriptionTaskDot');
    if (dot) dot.hidden = !(pending || failed);
    const status = document.getElementById('inscriptionTaskStatus');
    const label = failed ? 'Vérification indisponible' : pending ? 'Action requise' : 'Aucune inscription en attente';
    if (status && status.textContent !== label) status.textContent = label;
}
window.loadInscriptionNotifications = async function() {
    const sequence = ++inscriptionNotificationsSequence;
    const inscriptionList = document.getElementById('inscriptionList');
    try {
        const response = await fetch('/.netlify/functions/admin-page-data?resource=registrations', {
            headers: getAdminAuthHeaders(), cache: 'no-store'
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) throw new Error(payload.error || 'REGISTRATIONS_FAILED');
        if (sequence !== inscriptionNotificationsSequence) return;
        const notifications = Array.isArray(payload.items) ? payload.items : [];
        updateRegistrationTaskIndicator(notifications.length);
        if (!inscriptionList) return;
        if (!notifications.length) {
            inscriptionList.innerHTML = '<p class="empty-message">Aucune inscription en ligne &agrave; analyser.</p>';
            return;
        }

        inscriptionList.innerHTML = notifications.map((notif) => {
            const date = new Date(notif.created_at);
            const fullName = notif.user_name || `${notif.user_prenom || ''} ${notif.user_nom || ''}`.trim() || 'Nouvel élève';
            const initials = fullName.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
            const contractReview = notif.payment_method === 'contract_review';
            const codeLabel = notif.code_obtained === true ? 'D&eacute;j&agrave; obtenu' : notif.code_obtained === false ? '&Agrave; activer' : 'Non renseign&eacute;';
            return `
                <div class="inscription-card" data-registration-id="${escapeHtml(notif.id)}">
                    <div class="inscription-card-header">
                        <div class="inscription-user-info">
                            <div class="user-avatar-large">${escapeHtml(initials)}</div>
                            <div><h3 class="inscription-user-name">${escapeHtml(fullName)}</h3><p class="inscription-user-email"><i class="fas fa-envelope"></i> ${escapeHtml(notif.user_email || '-')}</p></div>
                        </div>
                        <div class="inscription-timestamp"><div class="timestamp-date">${escapeHtml(date.toLocaleDateString('fr-FR'))}</div><div class="timestamp-time">${escapeHtml(date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }))}</div></div>
                    </div>
                    <div class="inscription-card-body">
                        <div class="inscription-info-grid">
                            <div class="info-badge pack-badge"><i class="fas fa-box"></i><div><span class="info-label">Pack</span><span class="info-value">${escapeHtml(notif.pack_label || notif.pack || 'Sans pack')}</span></div></div>
                            <div class="info-badge docs-badge"><i class="fas fa-road"></i><div><span class="info-label">Code de la route</span><span class="info-value">${codeLabel}</span></div></div>
                            <div class="info-badge docs-badge discovery-badge"><i class="fas fa-bullhorn" aria-hidden="true"></i><div><span class="info-label">Comment avez-vous connu l’auto-école Breteuil ?</span><span class="info-value">${registrationDiscoveryHtml(notif)}</span></div></div>
                        </div>
                        <div style="margin-top:1rem;padding:1rem;background:#f8f9fa;border-radius:8px;display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:0.75rem;font-size:0.9rem;">
                            <div><strong>T&eacute;l&eacute;phone</strong><br>${escapeHtml(notif.user_telephone || 'Non renseigné')}</div>
                            <div><strong>Date de naissance</strong><br>${escapeHtml(notif.user_date_naissance ? new Date(notif.user_date_naissance).toLocaleDateString('fr-FR') : 'Non renseignée')}</div>
                            <div><strong>Adresse</strong><br>${escapeHtml([notif.user_adresse, notif.user_code_postal, notif.user_ville].filter(Boolean).join(', ') || 'Non renseignée')}</div>
                            <div><strong>NEPH</strong><br>${escapeHtml(notif.numero_neph || 'Non renseigné')}</div>
                            <div><strong>Paiement</strong><br>${escapeHtml(contractReview ? 'Contrat à préparer' : notif.payment_method || 'Non renseigné')}${Number(notif.amount_paid || 0) > 0 ? ` · ${escapeHtml(Number(notif.amount_paid).toFixed(2))} €` : ''}</div>
                            ${contractReview ? '' : `<div><strong>Cours achet&eacute;s</strong><br>${escapeHtml(notif.hours_purchased ?? 'Non renseigné')}</div>`}
                        </div>
                    </div>
                    <div class="inscription-card-footer">
                        ${Number(notif.documents_count || 0) > 0 ? `<button class="btn-inscription-view" onclick="viewInscriptionDocuments(${escapeHtml(JSON.stringify(notif.user_email))})"><i class="fas fa-folder-open"></i><span>Voir les documents</span></button>` : '<span></span>'}
                        ${contractReview && notif.user_email ? `<a class="btn-inscription-accept" href="admin-contracts.html?student=${encodeURIComponent(notif.user_email)}&amp;tab=prepare"><i class="fas fa-file-signature"></i><span>Préparer le contrat</span></a>` : ''}
                        <button class="btn-inscription-accept" onclick="acknowledgeRegistration(${escapeHtml(JSON.stringify(notif.id))},${escapeHtml(JSON.stringify(notif.created_at))},this)"><i class="fas fa-check-circle"></i><span>OK, analys&eacute;e</span></button>
                    </div>
                </div>`;
        }).join('');
    } catch (error) {
        if (sequence !== inscriptionNotificationsSequence) return;
        console.error('Inscriptions admin:', error);
        updateRegistrationTaskIndicator(0, true);
        if (inscriptionList) inscriptionList.innerHTML = '<p class="empty-message">Impossible de charger les inscriptions pour le moment.</p>';
    }
};

window.acknowledgeRegistration = async function(id, createdAt, button) {
    if (button) button.disabled = true;
    try {
        const response = await fetch('/.netlify/functions/admin-page-data?resource=registrations', {
            method: 'POST',
            headers: { ...getAdminAuthHeaders(), 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'update', id, acknowledged: true, created_at: createdAt })
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) throw new Error(payload.error || 'REGISTRATION_ACK_FAILED');
        ++inscriptionNotificationsSequence;
        const list = document.getElementById('inscriptionList');
        const card = [...(list?.querySelectorAll('[data-registration-id]') || [])]
            .find(row => row.dataset.registrationId === String(id));
        if (card) {
            card.remove();
            const count = list.querySelectorAll('[data-registration-id]').length;
            updateRegistrationTaskIndicator(count);
            if (!count) list.innerHTML = '<p class="empty-message">Aucune inscription en ligne à analyser.</p>';
        }
        Promise.resolve(window.loadInscriptionNotifications()).catch(error => console.warn('Inscription analysée, vérification:', error));
    } catch (error) {
        console.error('Validation inscription:', error);
        if (button) button.disabled = false;
        alert('Impossible de retirer cette notification pour le moment.');
    }
};

function parseAdminDocumentMap(value) {
    if (!value) return {};
    if (typeof value === 'string') {
        try {
            const parsed = JSON.parse(value);
            return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
        } catch (error) {
            return {};
        }
    }
    return typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function adminDocumentLabel(key) {
    return {
        pieceIdentite: 'Pi&egrave;ce d\'identit&eacute;',
        assr: 'ASSR',
        jdc: 'Journ&eacute;e D&eacute;fense et Citoyennet&eacute;',
        justifDomicile: 'Justificatif de domicile',
        ephoto: 'E-photo',
        certifHebergement: 'Certificat d\'h&eacute;bergement',
        pieceHebergeur: 'Pi&egrave;ce d\'identit&eacute; h&eacute;bergeur',
        pieceIdentiteParent: 'Pi&egrave;ce d\'identit&eacute; du repr&eacute;sentant l&eacute;gal',
        codeStudentCardFile: 'Carte &eacute;tudiant / Certificat de scolarit&eacute;'
    }[key] || escapeHtml(key);
}

function documentStatusBadge(doc) {
    if (doc?.status === 'accepted') {
        return '<div style="margin-top:0.35rem;color:#15803d;font-weight:800;">Document accept&eacute;</div>';
    }
    if (doc?.status === 'rejected') {
        return `
            <div style="margin-top:0.35rem;color:#be123c;font-weight:800;">Document incorrect</div>
            ${doc?.admin_comment ? `<small style="display:block;margin-top:0.25rem;color:#f00078;">${escapeHtml(doc.admin_comment)}</small>` : ''}
        `;
    }
    return '<div style="margin-top:0.35rem;color:#92400e;font-weight:800;">A verifier</div>';
}

const adminDocumentFiles = new Map();
const adminDocumentBlobUrls = new Set();
function clearAdminDocumentFiles() {
    adminDocumentFiles.clear();
    for (const url of adminDocumentBlobUrls) URL.revokeObjectURL(url);
    adminDocumentBlobUrls.clear();
}

function loadAdminDocumentFile(email, key, source, notificationId) {
    const token = getAdminAuthHeaders().Authorization;
    const identity = [token, email.toLowerCase(), key, source, notificationId || ''].join('\n');
    if (adminDocumentFiles.has(identity)) return adminDocumentFiles.get(identity);
    const pending = (async () => {
        const result = await fetchAdminPlanningData({ type: 'student-details', purpose: 'document', email,
            document_key: key, document_source: source, ...(notificationId ? { notification_id: notificationId } : {}) });
        if (getAdminAuthHeaders().Authorization !== token) throw Error('AUTH_REQUIRED');
        const file = result.document;
        if (result.download_url) {
            const mime = String(file?.type || '').toLowerCase().replace(/^image\/jpg$/, 'image/jpeg');
            const signed = new URL(result.download_url);
            if (signed.protocol !== 'https:' || !['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(mime)) throw Error('DOCUMENT_FILE_UNAVAILABLE');
            const response = await fetch(signed.href, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(60000) });
            if (!response.ok || Number(response.headers.get('Content-Length') || 0) > 20_000_000) throw Error('DOCUMENT_FILE_UNAVAILABLE');
            const blob = await response.blob();
            if (blob.size > 20_000_000) throw Error('DOCUMENT_FILE_UNAVAILABLE');
            if (getAdminAuthHeaders().Authorization !== token) throw Error('AUTH_REQUIRED');
            if (adminDocumentFiles.get(identity) !== pending) throw Error('DOCUMENT_VIEW_CLOSED');
            const url = URL.createObjectURL(new Blob([blob], { type: mime }));
            adminDocumentBlobUrls.add(url);
            return { url, type: mime, name: file.name || 'document' };
        }
        const match = String(file?.data || '').match(/^data:([^;,]+);base64,([A-Za-z0-9+/=\s]+)$/i);
        const mime = match?.[1]?.toLowerCase().replace(/^image\/jpg$/, 'image/jpeg');
        if (!match || !['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(mime)) throw Error('DOCUMENT_FILE_UNAVAILABLE');
        const bytes = atob(match[2].replace(/\s/g, ''));
        const values = new Uint8Array(bytes.length);
        for (let index = 0; index < bytes.length; index++) values[index] = bytes.charCodeAt(index);
        const url = URL.createObjectURL(new Blob([values], { type: mime }));
        if (adminDocumentFiles.get(identity) !== pending) { URL.revokeObjectURL(url); throw Error('DOCUMENT_VIEW_CLOSED'); }
        adminDocumentBlobUrls.add(url);
        return { url, type: mime, name: file.name || 'document' };
    })().catch(error => {
        if (adminDocumentFiles.get(identity) === pending) adminDocumentFiles.delete(identity);
        throw error;
    });
    adminDocumentFiles.set(identity, pending);
    return pending;
}

window.openAdminRegistrationDocument = async function(button, action = 'view') {
    const row = button.closest('[data-admin-document-row]');
    const modalBody = document.getElementById('inscriptionDocumentsBody');
    const modal = document.getElementById('inscriptionDocumentsModal');
    if (!row || !modalBody || !modal?.classList.contains('active') || button.disabled) return;
    const requestSequence = inscriptionDocumentsRequestSequence;
    const original = button.innerHTML;
    const feedback = row.querySelector('[data-file-feedback]');
    button.disabled = true;
    button.textContent = 'Chargement…';
    feedback.textContent = '';
    try {
        const file = await loadAdminDocumentFile(row.dataset.ownerEmail, row.dataset.documentKey, row.dataset.documentSource, row.dataset.notificationId);
        if (requestSequence !== inscriptionDocumentsRequestSequence || !row.isConnected || !modal.classList.contains('active')) return;
        if (action === 'download') {
            const link = document.createElement('a');
            link.href = file.url; link.download = file.name;
            document.body.appendChild(link); link.click(); link.remove();
        } else {
            const preview = row.querySelector('[data-file-preview]');
            preview.replaceChildren();
            const element = document.createElement(file.type === 'application/pdf' ? 'iframe' : 'img');
            element.src = file.url;
            if (file.type === 'application/pdf') { element.title = file.name; element.style.height = '420px'; }
            else { element.alt = file.name; element.style.maxHeight = '600px'; element.style.objectFit = 'contain'; }
            element.style.width = '100%';
            preview.appendChild(element);
            preview.hidden = false;
        }
    } catch (error) {
        if (requestSequence !== inscriptionDocumentsRequestSequence || !row.isConnected || !modal.classList.contains('active')) return;
        feedback.textContent = error.message === 'DOCUMENT_TOO_LARGE'
            ? 'Ce fichier dépasse la taille autorisée pour cet affichage. Contacte l’agence pour récupérer le document.'
            : 'Impossible de charger ce fichier. Clique à nouveau pour réessayer.';
    } finally {
        if (row.isConnected) { button.disabled = false; button.innerHTML = original; }
    }
};

function renderAdminDocumentRow(ownerEmail, key, doc) {
    const safeEmail = escapeHtml(ownerEmail);
    const safeKey = escapeHtml(key);
    const fileName = escapeHtml(doc?.name || 'document');
    const hasFile = doc?.has_file === true;

    return `
        <div data-admin-document-row data-owner-email="${safeEmail}" data-document-key="${safeKey}" data-document-revision="${escapeHtml(doc?.document_revision || '')}" data-document-source="${escapeHtml(doc?.source || 'user')}" data-notification-id="${escapeHtml(doc?.notification_id || '')}" style="background:white;padding:1rem;border-radius:8px;margin-bottom:0.75rem;">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap;">
                <div>
                    <strong>${adminDocumentLabel(key)}</strong><br>
                    <small style="color:var(--text2);">${fileName}</small>
                    <span data-document-review-status>${documentStatusBadge(doc)}</span>
                </div>
                ${hasFile ? `
                    <div style="display:flex;gap:0.5rem;flex-wrap:wrap;">
                        <button type="button" class="btn-secondary" onclick="openAdminRegistrationDocument(this, 'view')">Afficher</button>
                        <button type="button" class="btn-primary" onclick="openAdminRegistrationDocument(this, 'download')"><i class="fas fa-download"></i> Télécharger</button>
                    </div>
                ` : '<span style="color:var(--text2);font-weight:700;">Fichier indisponible</span>'}
            </div>
            <p data-file-feedback role="status" style="color:#b42318;line-height:1.5;"></p>
            <div data-file-preview hidden style="margin-top:1rem;"></div>
            <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-top:0.8rem;">
                <button type="button" class="btn-inscription-accept" onclick="setInscriptionDocumentStatus(this.closest('[data-admin-document-row]').dataset.ownerEmail, this.closest('[data-admin-document-row]').dataset.documentKey, 'accepted')" style="padding:0.45rem 0.8rem;">
                    Accepter
                </button>
                <button type="button" class="btn-inscription-reject" onclick="showDocumentRejectionForm(this.closest('[data-admin-document-row]').dataset.documentKey)" style="padding:0.45rem 0.8rem;">
                    Incorrect
                </button>
            </div>
            <div id="documentRejectionForm-${safeKey}" hidden style="margin-top:0.9rem;padding:0.9rem;background:#fff1f2;border:1px solid #fecdd3;border-radius:8px;">
                <label for="documentRejectionComment-${safeKey}" style="display:block;font-weight:800;color:#f00078;margin-bottom:0.45rem;">Motif du refus</label>
                <textarea id="documentRejectionComment-${safeKey}" rows="3" maxlength="800" placeholder="Explique ce que l'eleve doit corriger" style="width:100%;resize:vertical;padding:0.7rem;border:1px solid #fda4af;border-radius:6px;"></textarea>
                <p id="documentRejectionError-${safeKey}" style="display:none;color:#be123c;font-weight:700;margin:0.35rem 0 0;"></p>
                <div style="display:flex;gap:0.5rem;flex-wrap:wrap;margin-top:0.65rem;">
                    <button type="button" class="btn-inscription-reject" onclick="submitDocumentRejection(this.closest('[data-admin-document-row]').dataset.ownerEmail, this.closest('[data-admin-document-row]').dataset.documentKey)" style="padding:0.45rem 0.8rem;">Confirmer le refus</button>
                    <button type="button" class="btn-secondary" onclick="hideDocumentRejectionForm(this.closest('[data-admin-document-row]').dataset.documentKey)" style="padding:0.45rem 0.8rem;">Annuler</button>
                </div>
            </div>
        </div>
    `;
}

window.showDocumentRejectionForm = function(documentKey) {
    const form = document.getElementById(`documentRejectionForm-${documentKey}`);
    if (!form) return;
    form.hidden = false;
    document.getElementById(`documentRejectionComment-${documentKey}`)?.focus();
};

window.hideDocumentRejectionForm = function(documentKey) {
    const form = document.getElementById(`documentRejectionForm-${documentKey}`);
    const error = document.getElementById(`documentRejectionError-${documentKey}`);
    if (form) form.hidden = true;
    if (error) error.style.display = 'none';
};

window.submitDocumentRejection = async function(userEmail, documentKey) {
    const input = document.getElementById(`documentRejectionComment-${documentKey}`);
    const error = document.getElementById(`documentRejectionError-${documentKey}`);
    const comment = String(input?.value || '').trim();
    if (!comment) {
        if (error) {
            error.textContent = 'Indique le motif avant de confirmer.';
            error.style.display = 'block';
        }
        input?.focus();
        return;
    }
    await window.setInscriptionDocumentStatus(userEmail, documentKey, 'rejected', comment);
};

let reviewingPendingDocuments = false;

function isPendingAdminDocument(doc) {
    const status = String(doc?.status || '').trim().toLowerCase();
    return status === 'pending' || (!status && Boolean(doc?.has_file || doc?.data || doc?.name));
}

let inscriptionDocumentsRequestSequence = 0;
window.viewInscriptionDocuments = async function(userEmail, pendingOnly = false) {
    const requestSequence = ++inscriptionDocumentsRequestSequence;
    clearAdminDocumentFiles();
    const modalBody = document.getElementById('inscriptionDocumentsBody');
    const modal = document.getElementById('inscriptionDocumentsModal');
    if (!modalBody || !modal) return;
    modalBody.innerHTML = '<p role="status">Chargement des documents…</p>';
    modalBody.dataset.studentEmail = userEmail;
    modal.classList.add('active');
    reviewingPendingDocuments = pendingOnly;
    try {
        const details = await fetchAdminPlanningData({ type: 'student-details', purpose: 'document-index', email: userEmail });
        if (requestSequence !== inscriptionDocumentsRequestSequence || !modal.classList.contains('active')) return;
        const student = details.student || { email: userEmail };
        const notification = details.notification || (details.notifications || [])[0] || null;
        const notificationDocs = parseAdminDocumentMap(notification?.documents);
        const userDocs = parseAdminDocumentMap(student.documents);
        const allDocuments = parseAdminDocumentMap(details.documents || (Object.keys(userDocs).length ? userDocs : notificationDocs));
        const documents = pendingOnly
            ? Object.fromEntries(Object.entries(allDocuments).filter(([, doc]) => isPendingAdminDocument(doc)))
            : allDocuments;
        const ownerEmail = notification?.user_email || student.email || userEmail;

        const fullName = `${student.prenom || notification?.user_prenom || ''} ${student.nom || notification?.user_nom || ''}`.trim() || ownerEmail;
        const phone = student.telephone || notification?.user_telephone || '-';
        const pack = student.forfait || notification?.pack_label || notification?.pack || '-';
        const note = notification?.notes_admin || student.notes_admin || '';
        const documentsCount = Number(notification?.documents_count || student.documents_count || 0);

        const header = `
            <div style="margin-bottom:1.5rem;">
                <h3 style="margin-bottom:0.5rem;">${escapeHtml(fullName)}</h3>
                <p style="color:var(--text2);margin:0;">
                    <i class="fas fa-envelope"></i> ${escapeHtml(ownerEmail)}<br>
                    <i class="fas fa-phone"></i> ${escapeHtml(phone)}<br>
                    <i class="fas fa-box"></i> Pack: <strong>${escapeHtml(pack)}</strong>
                </p>
            </div>
        `;

        if (!Object.keys(allDocuments).length && documentsCount > 0) {
            modalBody.innerHTML = `
                ${header}
                <div style="background:#fff3cd;border-left:4px solid #ffc107;padding:1rem;border-radius:8px;color:#856404;">
                    ${documentsCount} document(s) sont indiques pour cette inscription, mais le fichier n'est pas disponible dans la base.
                </div>
            `;
        } else {
            modalBody.innerHTML = `
                ${header}
                ${note ? `
                    <div style="background:#fff9e6;padding:1.5rem;border-radius:12px;margin-bottom:1.5rem;border-left:4px solid #ffc107;">
                        <h4 style="margin-bottom:0.75rem;color:#856404;">
                            <i class="fas fa-comment-dots"></i> Commentaire de l'&eacute;l&egrave;ve
                        </h4>
                        <p style="margin:0;color:#856404;white-space:pre-wrap;">${escapeHtml(note)}</p>
                    </div>
                ` : ''}
                <div style="background:#f8f9fa;padding:1.5rem;border-radius:12px;">
                    <h4 style="margin-bottom:1rem;"><i class="fas fa-file-alt"></i> ${pendingOnly ? 'Documents &agrave; v&eacute;rifier' : 'Documents fournis'}</h4>
                    ${Object.keys(documents).length === 0
                        ? `<p style="color:var(--text2);font-style:italic;">${pendingOnly ? 'Aucun document en attente de v&eacute;rification.' : 'Aucun document fourni.'}</p>`
                        : Object.entries(documents).map(([key, doc]) => renderAdminDocumentRow(ownerEmail, key, doc)).join('')
                    }
                </div>
            `;
        }

        if (modal) modal.classList.add('active');
    } catch (err) {
        if (requestSequence !== inscriptionDocumentsRequestSequence || !modal.classList.contains('active')) return;
        console.error('Error viewing documents:', err);
        modalBody.innerHTML = '<p role="alert">Impossible de charger les documents pour le moment.</p><button type="button" data-retry-documents>Réessayer</button>';
        modalBody.querySelector('[data-retry-documents]').onclick = () => window.viewInscriptionDocuments(userEmail, pendingOnly);
    }
};

const adminDocumentStatusLocks = new Set();
window.setInscriptionDocumentStatus = async function(userEmail, documentKey, status, providedComment = '') {
    const lockKey = `${userEmail}\n${documentKey}`;
    if (adminDocumentStatusLocks.has(lockKey)) return;
    const row = [...document.querySelectorAll('[data-admin-document-row]')]
        .find(item => item.dataset.ownerEmail === userEmail && item.dataset.documentKey === documentKey);
    const requestSequence = inscriptionDocumentsRequestSequence;
    const authorization = getAdminAuthHeaders().Authorization;
    const isSameDocumentSession = () => {
        try {
            return authorization === getAdminAuthHeaders().Authorization;
        } catch {
            return false;
        }
    };
    const canUpdateDocumentView = () => requestSequence === inscriptionDocumentsRequestSequence
        && isSameDocumentSession()
        && document.getElementById('inscriptionDocumentsModal')?.classList.contains('active')
        && document.getElementById('inscriptionDocumentsBody')?.dataset.studentEmail === userEmail;
    try {
        const comment = String(providedComment || '').trim();
        if (status === 'rejected' && !comment) {
            window.showDocumentRejectionForm(documentKey);
            return;
        }
        adminDocumentStatusLocks.add(lockKey);
        row?.querySelectorAll('button').forEach(button => { button.disabled = true; });

        const response = await fetch('/.netlify/functions/admin-document-status', {
            method: 'POST',
            headers: {
                ...getAdminAuthHeaders(),
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ userEmail, documentKey, status, comment, documentRevision: row?.dataset.documentRevision || '' })
        });
        const result = await response.json().catch(() => ({ ok: false }));
        if (!response.ok || !result.ok) {
            throw new Error(result.error || 'DOCUMENT_STATUS_FAILED');
        }
        window.invalidateAdminPlanningData();
        if (isSameDocumentSession()) {
            Promise.resolve(loadDocumentReviewNotifications({ afterChange: true })).catch(error => console.warn('Document enregistré, vérification:', error));
        }
        if (!canUpdateDocumentView()) return;
        if (row?.isConnected) {
            const badge = row.querySelector('[data-document-review-status]');
            if (badge) badge.innerHTML = documentStatusBadge({ status, admin_comment: comment });
            window.hideDocumentRejectionForm(documentKey);
            if (reviewingPendingDocuments) row.remove();
        }
        const message = status === 'accepted' ? 'Document accepté.' : 'Document marqué comme incorrect.';
        if (window.showPlanningNotice) window.showPlanningNotice(message);
        else alert(message);
    } catch (error) {
        console.error('Erreur statut document:', error);
        if (!canUpdateDocumentView()) return;
        if (error.message === 'DOCUMENT_CHANGED') {
            alert('L’élève a remplacé cette pièce. Le dossier est actualisé : vérifie sa nouvelle version avant de décider.');
            window.invalidateAdminPlanningData();
            await window.viewInscriptionDocuments(userEmail, reviewingPendingDocuments);
        } else alert('Impossible de mettre à jour ce document pour le moment. Réessaie.');
    } finally {
        adminDocumentStatusLocks.delete(lockKey);
        if (row?.isConnected) row.querySelectorAll('button').forEach(button => { button.disabled = false; });
    }
};

window.closeInscriptionDocuments = function() {
    inscriptionDocumentsRequestSequence++;
    clearAdminDocumentFiles();
    const modal = document.getElementById('inscriptionDocumentsModal');
    if (modal) {
        modal.classList.remove('active');
    }
};

window.legacyHandleInscriptionDecision = async function(notificationId, decision) {
    let rejectionMessage = '';
    
    if (decision === 'rejected') {
        rejectionMessage = await showAdminChoiceDialog({
            title: 'Refuser l inscription',
            message: 'Ce motif sera envoye par e-mail a l eleve.',
            multiline: true,
            placeholder: 'Motif du refus',
            required: true
        });
        
        if (rejectionMessage === null) return; // User cancelled
        
        if (!rejectionMessage.trim()) {
            alert('Vous devez fournir une raison pour le refus.');
            return;
        }
    } else {
        const confirmMsg = 'Valider cette inscription ?';
        if (!confirm(confirmMsg)) return;
    }
    
    try {
        // Get notification details for email
        const { data: notification, error: notifError } = await window.supabaseClient
            .from('inscription_notifications')
            .select('*')
            .eq('id', notificationId)
            .single();
        
        if (notifError || !notification) {
            console.error('Error fetching notification:', notifError);
            alert('Erreur lors de la récupération des données.');
            return;
        }
        
        // Update notification status
        console.log('Updating notification:', notificationId, 'to status:', decision);
        const { data: updateData, error } = await window.supabaseClient
            .from('inscription_notifications')
            .update({ 
                status: decision,
                reviewed_at: new Date().toISOString(),
                reviewed_by: 'admin',
                rejection_message: decision === 'rejected' ? rejectionMessage : null
            })
            .eq('id', notificationId)
            .select();
        
        console.log('Update result:', updateData, 'Error:', error);
        
        if (error) {
            console.error('Error updating notification:', error);
            alert('Erreur lors de la mise à jour.');
            return;
        }
        
        if (!updateData || updateData.length === 0) {
            console.error('No rows updated!');
            alert('Erreur: Aucune ligne mise à jour.');
            return;
        }
        
        console.log('Notification updated successfully:', updateData[0]);
        
        // Si l'inscription est approuv?e, cr?er le compte utilisateur
        if (decision === 'approved') {
            console.log('?o. Inscription approuv?e - Cr?ation du compte utilisateur...');
            
            try {
                // Hasher le mot de passe
                const passwordHash = await window.hashPassword(notification.user_password);
                
                // Calculer hours_goal selon le pack
                let hoursGoal = 20; // Par d?faut
                if (notification.pack) {
                    if (notification.pack === 'heures-conduite') {
                        hoursGoal = notification.hours_purchased || 0;
                    } else if (notification.pack === 'boite-auto') {
                        hoursGoal = 13;
                    } else if (notification.pack === 'am') {
                        hoursGoal = 8;
                    } else if (notification.pack === 'second-chance') {
                        hoursGoal = 6;
                    } else if (notification.pack === 'code') {
                        hoursGoal = 0;
                    }
                } else {
                    // Pas de pack = pas d'heures
                    hoursGoal = 0;
                }
                
                // Cr?er ou mettre à jour le compte utilisateur (upsert pour ?viter les doublons)
                const { data: userData, error: userError } = await window.supabaseClient
                    .from('users')
                    .upsert({
                        prenom: notification.user_prenom,
                        nom: notification.user_nom,
                        email: notification.user_email,
                        password_hash: passwordHash,
                        telephone: notification.user_telephone,
                        date_nais: notification.user_date_naissance,
                        genre: notification.genre || null,
                        adresse: notification.user_adresse,
                        code_postal: notification.user_code_postal,
                        ville: notification.user_ville,
                        numero_neph: notification.numero_neph || null,
                        forfait: notification.pack || null,
                        hours_goal: hoursGoal,
                        hours_completed_initial: 0,
                        lesson_unit_minutes: notification.lesson_unit_minutes || 45,
                        notes_admin: notification.notes_admin || null
                    }, { onConflict: 'email' });
                
                if (userError) {
                    console.error('?O Erreur cr?ation compte utilisateur:', userError);
                    alert(`Erreur lors de la création du compte: ${userError.message}`);
                    return;
                }
                
                console.log('?o. Compte utilisateur cr?? avec succès');
            } catch (createError) {
                console.error('Erreur lors de la création du compte:', createError);
                alert('Erreur lors de la création du compte utilisateur.');
                return;
            }
        }
        
        // Si l'inscription est approuv?e, cr?diter l'heure de parrainage si applicable
        if (decision === 'approved' && notification.referral_code) {
            console.log('?YZ? Inscription approuv?e avec code de parrainage:', notification.referral_code);
            
            // Récupérer le parrainage correspondant
            const { data: referralData, error: referralError } = await window.supabaseClient
                .from('referrals')
                .select('id, referrer_email, reward_credited')
                .eq('referral_code', notification.referral_code)
                .eq('referee_email', notification.user_email)
                .maybeSingle();
            
            if (referralError) {
                console.error('?O Erreur récupération parrainage:', referralError);
            } else if (referralData && !referralData.reward_credited) {
                console.log('Credit de l\'heure de parrainage au parrain:', referralData.referrer_email);
                
                // Cr?diter 1h au parrain
                const { data: creditResult, error: creditError } = await window.supabaseClient
                    .rpc('credit_referral_reward', { referral_id: referralData.id });
                
                if (creditError) {
                    console.error('?O Erreur cr?dit parrainage:', creditError);
                } else {
                    console.log('?o. Heure de parrainage cr?dit?e avec succès !', creditResult);
                }
            } else if (referralData && referralData.reward_credited) {
                console.log('?"?? R?compense déjà cr?dit?e pour ce parrainage');
            } else {
                console.log('?"?? Aucun parrainage trouv? pour ce code');
            }
        }
        
        // Send email notification (async, don't wait)
        sendInscriptionEmail(notification.user_email, notification.user_name, decision, rejectionMessage, notification.user_password)
            .then(() => {
                console.log('Email sent successfully');
            })
            .catch(err => {
                console.error('Email sending failed:', err);
            });
        
        // Reload notifications to remove the card immediately
        await loadInscriptionNotifications();
        
    } catch (err) {
        console.error('Error handling inscription decision:', err);
        alert('Erreur lors du traitement.');
    }
};

window.handleInscriptionDecision = async function(notificationId, decision) {
    let rejectionMessage = '';
    if (decision === 'rejected') {
        rejectionMessage = await showAdminChoiceDialog({
            title: 'Refuser l inscription',
            message: 'Ce motif sera envoye par e-mail a l eleve.',
            multiline: true,
            placeholder: 'Motif du refus',
            required: true
        });
        if (rejectionMessage === null) return;
        if (!rejectionMessage.trim()) {
            alert('Une raison est n&eacute;cessaire pour refuser une inscription.');
            return;
        }
    } else if (!confirm('Valider cette inscription ?')) {
        return;
    }

    const token = window.authSession?.getToken();
    if (!token) {
        alert('Ta session administrateur a expir&eacute;. Reconnecte-toi.');
        window.location.href = 'connexion.html';
        return;
    }

    try {
        const response = await fetch('/.netlify/functions/send-registration-decision', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({ notificationId, decision, rejectionMessage })
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) {
            throw new Error(result.error || 'DECISION_FAILED');
        }
        await loadInscriptionNotifications();
    } catch (error) {
        console.error('Decision inscription:', error);
        alert('Impossible de mettre &agrave; jour cette inscription. R&eacute;essaie.');
    }
};

async function sendInscriptionEmail(userEmail, userName, decision, rejectionMessage, userPassword = null) {
    try {
        // Toujours utiliser l'URL de production dans les emails
        // (même si l'admin valide depuis localhost)
        const siteUrl = 'https://autoecolebreteuil.com';
        
        const isApproved = decision === 'approved';
        const subject = isApproved 
            ? 'Votre inscription a été validée - Auto-École Breteuil'
            : 'Votre inscription a été refusée - Auto-École Breteuil';
        
        const htmlContent = isApproved ? `
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset="UTF-8">
                <style>
                    body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
                    .container { max-width: 600px; margin: 0 auto; padding: 20px; }
                    .header { background: linear-gradient(135deg, #11998e 0%, #38ef7d 100%); color: white; padding: 30px; text-align: center; border-radius: 10px 10px 0 0; }
                    .content { background: #f8f9fa; padding: 30px; border-radius: 0 0 10px 10px; }
                    .credentials-box { background: white; border-left: 4px solid #11998e; padding: 20px; margin: 20px 0; border-radius: 5px; }
                    .button { display: inline-block; background: #11998e; color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; margin-top: 20px; }
                    .footer { text-align: center; margin-top: 30px; color: #666; font-size: 0.9em; }
                </style>
            </head>
            <body>
                <div class="container">
                    <div class="header">
                        <h1>Inscription validée !</h1>
                    </div>
                    <div class="content">
                        <p>Bonjour <strong>${userName}</strong>,</p>
                        <p>Nous avons le plaisir de vous informer que votre inscription à l'Auto-École Breteuil a été <strong>validée avec succès</strong> !</p>
                        
                        <div class="credentials-box">
                            <h3 style="margin-top: 0; color: #11998e;">Vos identifiants de connexion</h3>
                            <p><strong>Email :</strong> ${userEmail}</p>
                            <p><strong>Mot de passe :</strong> ${userPassword || '(voir email précédent)'}</p>
                            <p style="font-size: 0.9em; color: #666; margin-top: 15px;">Conservez ces identifiants en lieu sûr. Vous en aurez besoin pour accéder à votre espace élève.</p>
                        </div>
                        
                        <p>Vous pouvez dès maintenant accéder à votre espace élève pour :</p>
                        <ul>
                            <li>Consulter votre planning de cours</li>
                            <li>Réserver vos heures de conduite</li>
                            <li>Suivre votre progression</li>
                        </ul>
                        <p style="text-align: center;">
                            <a href="${siteUrl}/connexion.html" class="button">Accéder à mon espace</a>
                        </p>
                        <p>Bienvenue dans notre auto-école !</p>
                    </div>
                    <div class="footer">
                        <p>Auto-École Breteuil<br>
                        1A Ruedouard Delanglade, 13006 Marseille<br>
                        04 91 53 36 98 | breteuilautoecole@gmail.com</p>
                    </div>
                </div>
            </body>
            </html>
        ` : `
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset="UTF-8">
                <style>
                    body { font-family: Arial, sans-serif; line-height: 1.6; color: #333; }
                    .container { max-width: 600px; margin: 0 auto; padding: 20px; }
                    .header { background: linear-gradient(135deg, #f00078 0%, #ff6a00 100%); color: white; padding: 30px; text-align: center; border-radius: 10px 10px 0 0; }
                    .content { background: #f8f9fa; padding: 30px; border-radius: 0 0 10px 10px; }
                    .message-box { background: white; border-left: 4px solid #f00078; padding: 15px; margin: 20px 0; border-radius: 5px; }
                    .button { display: inline-block; background: #0071e3; color: white; padding: 12px 30px; text-decoration: none; border-radius: 5px; margin-top: 20px; }
                    .footer { text-align: center; margin-top: 30px; color: #666; font-size: 0.9em; }
                </style>
            </head>
            <body>
                <div class="container">
                    <div class="header">
                        <h1>Inscription refusée</h1>
                    </div>
                    <div class="content">
                        <p>Bonjour <strong>${userName}</strong>,</p>
                        <p>Nous vous informons que votre inscription à l'Auto-École Breteuil n'a malheureusement pas pu être validée.</p>
                        <div class="message-box">
                            <strong>Raison du refus :</strong>
                            <p>${rejectionMessage}</p>
                        </div>
                        <p>Si vous souhaitez obtenir plus d'informations ou corriger votre dossier, n'hésitez pas à nous contacter.</p>
                        <p style="text-align: center;">
                            <a href="mailto:breteuilautoecole@gmail.com" class="button">Nous contacter</a>
                        </p>
                    </div>
                    <div class="footer">
                        <p>Auto-École Breteuil<br>
                        1A Ruedouard Delanglade, 13006 Marseille<br>
                        04 91 53 36 98 | breteuilautoecole@gmail.com</p>
                    </div>
                </div>
            </body>
            </html>
        `;
        
        // Send via EmailJS
        const response = await fetch('https://api.emailjs.com/api/v1.0/email/send', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                service_id: '',
                template_id: '',
                user_id: '',
                template_params: {
                    to_email: userEmail,
                    to_name: userName,
                    subject: subject,
                    html_content: htmlContent
                }
            })
        });
        
        if (!response.ok) {
            const errorText = await response.text();
            console.error('Error sending email:', errorText);
            throw new Error('Failed to send email');
        }
        
        console.log('Email sent successfully to', userEmail);
        
    } catch (err) {
        console.error('Error sending inscription email:', err);
        throw err;
    }
}

// Client-side decision emails are disabled. The authenticated server endpoint
// sends the official decision notification after the database update.
sendInscriptionEmail = async () => {
    throw new Error('CLIENT_EMAIL_DISABLED');
};

async function renderAdminPedagogicalHistory(studentEmail, element) {
    const target = element || document.getElementById('adminPedagogicalHistory');
    if (!target || !studentEmail) return;
    target.dataset.studentEmail = studentEmail;
    const token = window.authSession?.getToken?.();
    if (!token) {
        target.innerHTML = '<p style="color:#b42318;">Session admin introuvable.</p>';
        return;
    }
    try {
        const response = await fetch(`/.netlify/functions/student-journey-data?email=${encodeURIComponent(studentEmail)}`, {
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store'
        });
        const payload = await response.json().catch(() => ({}));
        if (!target.isConnected || target.dataset.studentEmail !== studentEmail) return;
        if (!response.ok || !payload.ok) throw new Error(payload.error || 'LOAD_FAILED');
        const reports = payload.reports || [];
        const plan = payload.pedagogical || {};
        target.innerHTML = `
            <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:12px;">
                <div style="padding:10px;background:#f8fafc;border-radius:8px;"><small>Bilans</small><strong style="display:block;">${Number(plan.completedLessons || 0)}</strong></div>
                ${plan.atPackEnd && plan.minimumExtraLessons > 0 ? `<div style="padding:10px;background:#fff8ed;border-radius:8px;"><small>Cours supplémentaires minimum</small><strong style="display:block;">${Number(plan.minimumExtraLessons)}</strong></div>` : ''}
            </div>
            ${reports.length ? reports.map((report) => `<article class="ap-course-report" style="padding:11px 0;border-top:1px solid #e5e7eb;"><strong>Cours ${Number(report.course_number || 0) || '-'} · ${escapeHtml(report.instructor_name || 'Moniteur')}${report.is_correction ? ' · Correction' : ''}</strong><p style="margin:4px 0;color:#666;font-size:.82rem;">${escapeHtml(report.summary || 'Bilan enregistré')}</p><small>${new Date(report.lesson_date).toLocaleDateString('fr-FR')}</small></article>`).join('') : '<p style="color:#666;">Aucun bilan pédagogique enregistré.</p>'}
        `;
        if (target.firstElementChild && window.BreteuilLessonUI) target.firstElementChild.outerHTML =
            window.BreteuilLessonUI.revisions(plan.next, true) + window.BreteuilLessonUI.summary(plan);
        target.querySelectorAll('article').forEach((article, index) => {
            const report = reports[index];
            if (report.assessment_source === 'standalone_admin') article.querySelector('strong').textContent = 'Bilan hors séance · Administration';
            else if (report.is_preparation) article.querySelector('strong').textContent = 'Thèmes préparés · ' + (report.instructor_name || 'Moniteur');
            article.insertAdjacentHTML('beforeend', `<ul>${(report.objective_assessments || []).map((objective) => `<li>${escapeHtml(objective.title)} <strong class="ap-learning-state ${Number(objective.level) === 3 ? 'ap-acquired' : Number(objective.level) > 0 ? 'ap-learning' : 'ap-not-assessed'}">${Number(objective.level) === 3 ? 'Acquis' : Number(objective.level) > 0 ? 'En cours d’acquisition' : 'À travailler'}</strong></li>`).join('')}</ul>${report.next_objective ? `<p>Prochain cours : ${escapeHtml(report.next_objective)}</p>` : ''}`);
        });
    } catch (error) {
        if (target.isConnected && target.dataset.studentEmail === studentEmail) target.innerHTML = '<p style="color:#b42318;">Impossible de charger les bilans pédagogiques.</p>';
    }
}

// Show student details modal
let lessonStudentModalSequence = 0;
window.showStudent = async function(student) {
    const profileSequence = ++lessonStudentModalSequence;
    const modal = document.getElementById('studentModal');
    const details = document.getElementById('studentDetails');
    const closeBtn = document.getElementById('closeModal');

    // Calculer les heures effectuées AVANT cette séance
    let hoursBeforeThisSession = 0;
    let sessionDuration = 0;
    let hourStart = 0;
    let hourEnd = 0;
    let totalHoursCompleted = student.hours_completed || 0;
    
    if (student.email && student.slotDate) {
        try {
            const slotDateTime = new Date(`${student.slotDate}T${student.slotStart}`);
            
            // Récupérer TOUTES les réservations de cet élève (done ET upcoming)
            const { data: allReservations } = await window.supabaseClient
                .from('reservations')
                .select('slots(start_at, end_at), status, created_at, lesson_contract_id')
                .eq('email', student.email);
            
            // Trier par date et compter jusqu'à cette séance incluse
            const sortedSessions = (allReservations || [])
                .filter(res => res.slots && res.slots.start_at &&
                    (res.lesson_contract_id || null) === (student.active_lesson_contract_id || null) &&
                    ['upcoming','booked','pending','done','completed'].includes(res.status || 'upcoming'))
                .sort((a, b) => new Date(a.slots.start_at) - new Date(b.slots.start_at));
            
            let cumulativeHours = Number(student.hours_completed_initial || 0);
            for (const res of sortedSessions) {
                const sessionStart = new Date(res.slots.start_at);
                const sessionEnd = new Date(res.slots.end_at);
                const hours = (sessionEnd - sessionStart) / (1000 * 60 * 60);
                
                // Compter jusqu'? et incluant cette séance
            if (sessionStart <= slotDateTime && sessionEnd <= new Date()) {
                    cumulativeHours += lessonUnitsForDuration(student, hours);
                    
                    // Si c'est exactement cette séance, on s'arr?te
                    if (sessionStart.getTime() === slotDateTime.getTime()) {
                        break;
                    }
                }
            }
            
            hourEnd = Math.ceil(cumulativeHours);
            
            console.log(`?Y"S ${student.prenom} - Créneau ${student.slotDate} ${student.slotStart}: ${hourEnd}h cumul?es`);
        } catch (err) {
            console.error('Error calculating hours:', err);
        }
    }

    // Formater la date et l'heure du créneau
    let slotInfo = '';
    if (student.slotDate && student.slotStart && student.slotEnd) {
        const slotDate = new Date(student.slotDate);
        const dateStr = slotDate.toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
        
        slotInfo = `
            <div class="info-row" style="background: #f0f7ff; padding: 12px; border-radius: 8px; margin-bottom: 12px;">
                <span class="info-label" style="color: #0071e3; font-weight: 600;"><i class="fas fa-calendar-alt"></i> Créneau</span>
                <span class="info-value" style="color: #0071e3; font-weight: 600;">${escapeHtml(dateStr)} - ${escapeHtml(student.slotStart)} ? ${escapeHtml(student.slotEnd)}</span>
            </div>
            <div class="info-row">
                <span class="info-label">Moniteur</span>
                <span class="info-value">${escapeHtml(student.instructor || '-')}</span>
            </div>
        `;
    }

    if (profileSequence !== lessonStudentModalSequence || !modal || !details) return;
    details.dataset.attendanceSlot = String(student.slotUuid || '');
    const completedBalance = hourEnd > 0 ? hourEnd : (student.hours_completed || 0);
    const balanceProgressText = `${formatStudentBalance(student, completedBalance)} décompté(s) / ${formatStudentBalance(student, student.hours_goal || 0)} au forfait`;
    const addBalanceLabel = isCourseBasedStudent(student) ? 'Cours ? ajouter (paiement cash)' : 'Heures ? ajouter (paiement cash)';
    const addBalancePlaceholder = isCourseBasedStudent(student) ? 'Nombre de cours (1-20)' : "Nombre d'heures (1-20)";

    details.innerHTML = `
        ${slotInfo}
        ${student.slotUuid || student.reservationId ? '<div data-admin-lesson-attendance></div>' : ''}
        ${student.payment_suspended === true ? '<section class="info-section" data-admin-cash-installments hidden><h3>Règlements en espèces</h3><div data-cash-installment-content></div></section>' : ''}
        <div class="info-row">
            <span class="info-label">Pr?nom</span>
            <span class="info-value">${escapeHtml(student.prenom || '-')}</span>
        </div>
        <div class="info-row">
            <span class="info-label">Nom</span>
            <span class="info-value">${escapeHtml(student.nom || '-')}</span>
        </div>
        <div class="info-row">
            <span class="info-label">Téléphone</span>
            <span class="info-value"><a href="${safePhoneHref(student.telephone)}">${escapeHtml(student.telephone || '-')}</a></span>
        </div>
        <div class="info-row">
            <span class="info-label">Email</span>
            <span class="info-value"><a href="${escapeHtml("mailto:" + encodeURIComponent(student.email))}">${escapeHtml(student.email || '-')}</a></span>
        </div>
        <div class="info-row" style="background: #fff3cd; padding: 12px; border-radius: 8px; margin-top: 12px;">
            <span class="info-label" style="color: #856404; font-weight: 600;"><i class="fas fa-graduation-cap"></i> Forfait</span>
            <span class="info-value" style="color: #856404; font-weight: 600;">${escapeHtml(student.forfait || student.pack || '-')}</span>
        </div>
        <div class="info-row" style="background: #d1ecf1; padding: 12px; border-radius: 8px; margin-top: 8px;">
            <span class="info-label" style="color: #0c5460; font-weight: 600;"><i class="fas fa-clock"></i> Solde conduite</span>
            <span class="info-value" style="color: #0c5460; font-weight: 600;">
                ${balanceProgressText}
            </span>
        </div>
        <section style="margin-top:20px;padding-top:18px;border-top:1px solid #e0e0e0;">
            <a class="ap-profile-link" href="admin-evaluation.html?student=${encodeURIComponent(student.email || '')}" style="display:inline-block;margin-bottom:16px;font-weight:600;">Compléter la grille du moniteur</a>
            <h3 style="margin:0 0 10px;font-size:1rem;"><i class="fas fa-clipboard-check" style="color:#f00078;"></i> Bilans pédagogiques</h3>
            <details class="ap-course-details"><summary aria-label="Détails des bilans pédagogiques">Détails</summary><div id="adminPedagogicalHistory"><p style="color:#666;">Chargement des bilans...</p></div></details>
        </section>
        ${student.slotUuid ? `
            <div style="margin-top: 20px; padding-top: 20px; border-top: 1px solid #e0e0e0;">
                <button class="ap-action-button ap-action-full" onclick="cancelDisplayedReservation(this)" data-cancel-student="${escapeHtml(JSON.stringify(student))}">
                    <i class="fas fa-trash-alt"></i> Supprimer ce créneau
                </button>
                <p style="margin-top: 8px; font-size: 0.8rem; color: #666; text-align: center; font-style: italic;">
                    <i class="fas fa-info-circle"></i> Le créneau sera libéré et l'heure sera recréditée à l'élève
                </p>
            </div>
        ` : ''}
        <div style="margin-top: 20px; padding-top: 20px; border-top: 1px solid #e0e0e0;">
            <div style="margin-bottom: 12px;">
                <label style="display: block; font-weight: 600; margin-bottom: 6px; font-size: 0.9rem;">
                    <i class="fas fa-clock"></i> ${addBalanceLabel}
                </label>
                <input type="number" id="addHoursInput" min="1" max="20" placeholder="${addBalancePlaceholder}"
                    style="width: 100%; padding: 10px; border: 1px solid #e0e0e0; border-radius: 8px; font-size: 0.95rem;">
            </div>
            <button class="ap-action-button ap-action-primary ap-action-full" onclick="addStudentHours(${escapeHtml(JSON.stringify(student.email))}, this)">
                <i class="fas fa-check"></i> Ajouter du solde
            </button>
        </div>
    `;

    modal.classList.add('active');
    const attendanceHost = details.querySelector('[data-admin-lesson-attendance]');
    if (attendanceHost) {
        const lesson = { slotId: student.slotUuid, reservationId: student.reservationId };
        const isCurrent = () => profileSequence === lessonStudentModalSequence &&
            modal.classList.contains('active') && details.dataset.attendanceSlot === String(student.slotUuid || '');
        let fundedEvidence;
        window.BreteuilLessonAttendance?.mount(attendanceHost, lesson, {
            getHeaders: getAdminAuthHeaders,
            isCurrent,
            onChange: async () => {
                void fundedEvidence?.refresh();
                window.invalidateAdminPlanningData?.();
                if (window.refreshPlanning) await window.refreshPlanning();
            }
        });
        fundedEvidence = window.BreteuilFundedTrainingEvidence?.mount(attendanceHost, lesson,
            { getHeaders: getAdminAuthHeaders, isCurrent, canCorrect: true });
    }
    window.evaluationProfile.mount(details, { ...student, role: 'admin' });
    window.adminStudentRemoval?.mount(details, student);
    window.packFinishUI?.mountProfile(details, { ...student, role: 'admin' });
    window.adminCashInstallments?.mount(details.querySelector('[data-admin-cash-installments]'), student.email,
        () => window.refreshPlanningAfterChange?.());
    renderAdminPedagogicalHistory(student.email);

    // Close modal handlers
    if (closeBtn) {
        closeBtn.onclick = () => modal.classList.remove('active');
    }
    modal.onclick = (e) => {
        if (e.target === modal) modal.classList.remove('active');
    };
};

// ============================================
// AVAILABLE STUDENTS FOR CANCELLATIONS
// ============================================

async function showAvailableStudentsForSlot(slotId) {
    try {
        // Get slot details
        const { data: slot, error: slotError } = await window.supabaseClient
            .from('slots')
            .select('*')
            .eq('id', slotId)
            .single();
        
        if (slotError || !slot) {
            console.error('Error fetching slot:', slotError);
            return;
        }
        
        // Get day of week from slot date
        const slotDate = new Date(slot.date);
        const dayNames = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
        const dayName = dayNames[slotDate.getDay()];
        
        // Get time slot (e.g., "14:00-16:00")
        const startTime = slot.start_time.substring(0, 5); // "14:00"
        const endTime = slot.end_time.substring(0, 5); // "16:00"
        const timeSlot = `${startTime}-${endTime}`;
        
        // Find students who are available for this day and time
        const { availabilities: availableStudents = [] } = await fetchAdminPlanningData({ type: 'student-availabilities' });
        const studentsError = null;
        const weekStart = new Date(slotDate);
        weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
        const weekKey = `${weekStart.getFullYear()}-${String(weekStart.getMonth() + 1).padStart(2, '0')}-${String(weekStart.getDate()).padStart(2, '0')}`;
        
        if (studentsError) {
            console.error('Error fetching available students:', studentsError);
            return;
        }
        
        // Filter students who match this specific day and time slot
        const matchingStudents = availableStudents.filter(student => {
            if (!student.availability_weeks?.includes(weekKey)) return false;
            if (!student.availability_slots) return false;
            
            const slots = typeof student.availability_slots === 'string' 
                ? JSON.parse(student.availability_slots) 
                : student.availability_slots;
            
            // Check if student is available on this day and time
            if (slots[dayName]) {
                return slots[dayName].some(time => {
                    // Check if the time slot matches or overlaps
                    const [from, to] = time.split('-');
                    return from <= startTime && to >= endTime;
                });
            }
            return false;
        });
        
        if (matchingStudents.length === 0) {
            alert('Aucun élève disponible pour ce créneau.\n\nCréneau libéré : ' + 
                  dayName.charAt(0).toUpperCase() + dayName.slice(1) + ' ' + timeSlot);
            return;
        }
        
        // Display available students in a modal
        const studentsList = matchingStudents.map(student => `
            <div style="background: #f8f9fa; padding: 1.25rem; border-radius: 12px; margin-bottom: 1rem; border-left: 4px solid #10b981;">
                <div style="display: flex; justify-content: space-between; align-items: start; margin-bottom: 0.75rem;">
                    <div>
                        <h4 style="margin: 0 0 0.5rem 0; font-size: 1.1rem; color: #1d1d1f;">
                            <i class="fas fa-user" style="color: #10b981;"></i> ${escapeHtml(student.user_name)}
                        </h4>
                        <p style="margin: 0; color: #6c757d; font-size: 0.9rem;">
                            <i class="fas fa-envelope"></i> ${escapeHtml(student.user_email)}
                        </p>
                        ${student.user_phone ? `
                        <p style="margin: 0.25rem 0 0 0; color: #6c757d; font-size: 0.9rem;">
                            <i class="fas fa-phone"></i> <a href="${safePhoneHref(escapeHtml(student.user_phone))}" style="color: #0071e3;">${escapeHtml(student.user_phone)}</a>
                        </p>
                        ` : ''}
                    </div>
                    <a href="${safePhoneHref(student.user_phone || '')}" class="btn-primary" style="padding: 0.5rem 1rem; font-size: 0.9rem; text-decoration: none;">
                        <i class="fas fa-phone"></i> Appeler
                    </a>
                </div>
                <div style="background: white; padding: 0.75rem; border-radius: 8px; font-size: 0.85rem;">
                    <strong style="color: #495057;">Disponibilit?s :</strong><br>
                    ${Object.entries(typeof student.availability_slots === 'string' ? JSON.parse(student.availability_slots) : student.availability_slots)
                        .map(([day, times]) => `<span style="color: #6c757d;">${day.charAt(0).toUpperCase() + day.slice(1)}: ${times.join(', ')}</span>`)
                        .join('<br>')}
                </div>
            </div>
        `).join('');
        
        const message = `
            <div style="background: white; border-radius: 16px; padding: 2rem; max-width: 600px; margin: 0 auto;">
                <div style="text-align: center; margin-bottom: 2rem;">
                    <i class="fas fa-users" style="font-size: 3rem; color: #10b981; margin-bottom: 1rem;"></i>
                    <h2 style="margin: 0 0 0.5rem 0; color: #1d1d1f;">élèves disponibles</h2>
                    <p style="color: #6c757d; margin: 0;">
                        ${matchingStudents.length} élève(s) disponible(s) pour ce créneau
                    </p>
                </div>
                
                <div style="background: #e3f2fd; padding: 1rem; border-radius: 12px; margin-bottom: 1.5rem; border-left: 4px solid #2196f3;">
                    <p style="margin: 0; color: #0d47a1; font-weight: 600;">
                        <i class="fas fa-calendar-alt"></i> Créneau libéré :
                    </p>
                    <p style="margin: 0.5rem 0 0 0; color: #1565c0; font-size: 1.1rem;">
                        ${dayName.charAt(0).toUpperCase() + dayName.slice(1)} ${slotDate.toLocaleDateString('fr-FR')} - ${timeSlot}
                    </p>
                </div>
                
                <div style="max-height: 400px; overflow-y: auto;">
                    ${studentsList}
                </div>
                
                <div style="margin-top: 1.5rem; text-align: center;">
                    <button onclick="closeAvailableStudentsModal()" class="btn-secondary" style="padding: 0.75rem 2rem;">
                        <i class="fas fa-times"></i> Fermer
                    </button>
                </div>
            </div>
        `;
        
        // Create and show modal
        const existingModal = document.getElementById('availableStudentsModal');
        if (existingModal) {
            existingModal.remove();
        }
        
        const modal = document.createElement('div');
        modal.id = 'availableStudentsModal';
        modal.style.cssText = `
            position: fixed;
            top: 0;
            left: 0;
            width: 100%;
            height: 100%;
            background: rgba(0, 0, 0, 0.7);
            display: flex;
            align-items: center;
            justify-content: center;
            z-index: 10000;
            padding: 2rem;
            overflow-y: auto;
        `;
        modal.innerHTML = message;
        document.body.appendChild(modal);
        
        // Close on background click
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                modal.remove();
            }
        });
        
    } catch (err) {
        console.error('Error showing available students:', err);
    }
}

window.closeAvailableStudentsModal = function() {
    const modal = document.getElementById('availableStudentsModal');
    if (modal) {
        modal.remove();
    }
};

// ============================================
// PLACEMENT D'??L?^VE SUR LE PLANNING
// ============================================

// Un clic sur un créneau libre propose les deux actions sûres les plus courantes.
window.openSlotActionMenu = function(slotInfo) {
    if (window.BreteuilLocalLessonSchedulePreview?.readOnly === true) {
        window.BreteuilLocalLessonSchedulePreview.explainReadOnly?.();
        return;
    }
    if (!slotInfo?.dateStr || !slotInfo?.start || !slotInfo?.end || !slotInfo?.instructor) {
        alert('Les informations de ce créneau sont incomplètes. Recharge le planning puis réessaie.');
        return;
    }
    const existingModal = document.getElementById('slotActionModal');
    if (existingModal) existingModal.remove();
    if (!document.getElementById('slotActionModalStyles')) {
        const style = document.createElement('style');
        style.id = 'slotActionModalStyles';
        style.textContent = `
            .slot-action-modal { position:fixed; inset:0; z-index:10003; display:flex; align-items:center; justify-content:center; padding:20px; background:rgba(10, 20, 45, .55); }
            .slot-action-content { width:min(100%, 460px); background:#fff; border-radius:12px; box-shadow:0 16px 40px rgba(8, 18, 42, .28); overflow:hidden; }
            .slot-action-header { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:20px 22px; border-bottom:1px solid #e7ebf2; }
            .slot-action-header h2 { margin:0; color:#101a3b; font-size:1.2rem; }
            .slot-action-close { border:0; background:transparent; color:#53617e; cursor:pointer; font-size:1.25rem; line-height:1; padding:6px; }
            .slot-action-details { margin:18px 22px; padding:14px; border-radius:8px; background:#f4f7fc; color:#344363; line-height:1.6; }
            .slot-action-buttons { display:grid; gap:10px; padding:0 22px 22px; }
            .slot-action-button { display:flex; align-items:center; justify-content:center; gap:10px; min-height:48px; border-radius:8px; border:1px solid transparent; padding:12px 16px; cursor:pointer; font:inherit; font-weight:700; }
            .slot-action-button.student { background:#f00078; color:#fff; }
            .slot-action-button.unavailable { background:#fff; color:#b42318; border-color:#f2b8b5; }
            .slot-action-button:hover { filter:brightness(.97); }
            @media (max-width:560px) { .slot-action-modal { padding:14px; } .slot-action-header { padding:18px; } .slot-action-details { margin:16px 18px; } .slot-action-buttons { padding:0 18px 18px; } }
        `;
        document.head.appendChild(style);
    }
    const formattedDate = new Date(`${slotInfo.dateStr}T12:00:00`).toLocaleDateString('fr-FR', {
        weekday: 'long', day: '2-digit', month: 'long', year: 'numeric'
    });
    document.body.insertAdjacentHTML('beforeend', `
        <div class="slot-action-modal" id="slotActionModal" role="dialog" aria-modal="true" aria-labelledby="slotActionTitle">
            <div class="slot-action-content">
                <div class="slot-action-header">
                    <h2 id="slotActionTitle">Action sur le créneau</h2>
                    <button type="button" class="slot-action-close" onclick="closeSlotActionMenu()" aria-label="Fermer"><i class="fas fa-times"></i></button>
                </div>
                <div class="slot-action-details">
                    <div><i class="fas fa-calendar"></i> ${escapeHtml(formattedDate)}</div>
                    <div><i class="fas fa-clock"></i> ${escapeHtml(slotInfo.start)} - ${escapeHtml(slotInfo.end)}</div>
                    <div><i class="fas fa-user-tie"></i> ${escapeHtml(slotInfo.instructor)}</div>
                </div>
                <div class="slot-action-buttons">
                    <button type="button" class="slot-action-button student" onclick="chooseStudentForSlotAction()"><i class="fas fa-user-plus"></i> Placer un élève</button>
                    <button type="button" class="slot-action-button unavailable" onclick="chooseUnavailableForSlotAction()"><i class="fas fa-ban"></i> Rendre le créneau indisponible</button>
                </div>
            </div>
        </div>
    `);
    window.currentSlotActionInfo = { ...slotInfo };
    const modal = document.getElementById('slotActionModal');
    modal?.addEventListener('click', (event) => {
        if (event.target === modal) window.closeSlotActionMenu();
    });
};

window.closeSlotActionMenu = function() {
    document.getElementById('slotActionModal')?.remove();
};

window.chooseStudentForSlotAction = function() {
    const slotInfo = window.currentSlotActionInfo;
    window.closeSlotActionMenu();
    window.currentSlotActionInfo = null;
    if (slotInfo) window.openStudentSearchModal(slotInfo);
};

window.chooseUnavailableForSlotAction = async function() {
    const slotInfo = window.currentSlotActionInfo;
    window.closeSlotActionMenu();
    window.currentSlotActionInfo = null;
    if (!slotInfo) return;
    if (typeof window.blockPlanningSlotUnavailable !== 'function') {
        alert('Le raccourci est indisponible. Recharge la page puis réessaie.');
        return;
    }
    await window.blockPlanningSlotUnavailable(slotInfo);
};

// Ouvrir la modal de recherche d'élève pour un créneau sp?cifique
window.openStudentSearchModal = function(slotInfo) {
    if (window.BreteuilLocalLessonSchedulePreview?.readOnly === true) {
        window.BreteuilLocalLessonSchedulePreview.explainReadOnly?.();
        return;
    }
    const modalHtml = `
        <div class="student-search-modal" id="studentSearchModalSlot">
            <div class="student-search-content">
                <div class="student-search-header">
                    <h2><i class="fas fa-user-plus"></i> Placer un élève sur le créneau</h2>
                    <button type="button" class="close-btn" onclick="closeStudentSearchModal()" aria-label="Fermer la recherche d’élève">
                        <i class="fas fa-times" aria-hidden="true"></i>
                    </button>
                </div>
                <div class="student-search-body">
                    <div class="slot-info-box">
                        <div class="slot-info-item">
                            <i class="fas fa-calendar"></i>
                            <span>${new Date(slotInfo.dateStr).toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}</span>
                        </div>
                        <div class="slot-info-item">
                            <i class="fas fa-clock"></i>
                            <span>${slotInfo.start} - ${slotInfo.end}</span>
                        </div>
                        <div class="slot-info-item">
                            <i class="fas fa-user-tie"></i>
                            <span>Moniteur : ${slotInfo.instructor}</span>
                        </div>
                    </div>
                    
                    <div class="search-input-container">
                        <label for="slotStudentSearch">Rechercher un élève</label>
                        <div style="position: relative;">
                            <input 
                                type="text" 
                                id="slotStudentSearch" 
                                placeholder="Tapez le nom ou prénom de l'élève..."
                                autocomplete="off"
                                oninput="window.showSlotSuggestions && window.showSlotSuggestions(this.value)"
                                style="width: 100%; padding: 12px 16px; border: 2px solid #e0e0e0; border-radius: 8px; font-size: 1rem;"
                            />
                            <i class="fas fa-search" style="position: absolute; right: 14px; top: 50%; transform: translateY(-50%); color: #999; pointer-events: none;"></i>
                        </div>
                        <div class="slot-autocomplete-suggestions" id="slotAutocompleteSuggestions"></div>
                    </div>
                    
                    <p style="margin-top: 1rem; font-size: 0.9rem; color: #666; font-style: italic;">
                        <i class="fas fa-info-circle"></i> Tapez au moins 2 lettres pour voir les suggestions
                    </p>
                </div>
            </div>
        </div>
    `;
    
    // Ajouter le CSS si n?cessaire
    if (!document.getElementById('studentSearchModalStyles')) {
        const style = document.createElement('style');
        style.id = 'studentSearchModalStyles';
        style.textContent = `
            .student-search-modal {
                position: fixed;
                top: 0;
                left: 0;
                width: 100%;
                height: 100%;
                background: rgba(0, 0, 0, 0.6);
                display: flex;
                align-items: center;
                justify-content: center;
                z-index: 10002;
                padding: 20px;
            }
            .student-search-content {
                background: white;
                border-radius: 16px;
                max-width: 600px;
                width: 100%;
                max-height: 90vh;
                overflow: hidden;
                display: flex;
                flex-direction: column;
                box-shadow: 0 10px 40px rgba(0,0,0,0.3);
            }
            .student-search-header {
                padding: 24px;
                border-bottom: 2px solid #e0e0e0;
                display: flex;
                justify-content: space-between;
                align-items: center;
                background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                color: white;
                border-radius: 16px 16px 0 0;
            }
            .student-search-header h2 {
                margin: 0;
                font-size: 1.5rem;
            }
            .student-search-body {
                padding: 24px;
                overflow-y: auto;
            }
            .slot-info-box {
                background: #f8f9fa;
                border-radius: 12px;
                padding: 16px;
                margin-bottom: 24px;
                display: flex;
                flex-direction: column;
                gap: 12px;
            }
            .slot-info-item {
                display: flex;
                align-items: center;
                gap: 12px;
                font-size: 0.95rem;
                color: #333;
            }
            .slot-info-item i {
                width: 20px;
                color: #667eea;
            }
            .search-input-container {
                margin-bottom: 16px;
            }
            .search-input-container label {
                display: block;
                margin-bottom: 8px;
                font-weight: 600;
                color: #333;
            }
            .slot-autocomplete-suggestions {
                position: relative;
                background: white;
                border: 2px solid #667eea;
                border-top: none;
                border-radius: 0 0 12px 12px;
                max-height: 300px;
                overflow-y: auto;
                box-shadow: 0 4px 12px rgba(0,0,0,0.15);
                display: none;
                margin-top: -2px;
            }
            .slot-autocomplete-suggestions.active {
                display: block;
            }
            .slot-suggestion-item {
                padding: 12px 16px;
                cursor: pointer;
                transition: background 0.2s;
                border-bottom: 1px solid #e0e0e0;
                display: flex;
                align-items: center;
                gap: 12px;
            }
            .slot-suggestion-item:last-child {
                border-bottom: none;
            }
            .slot-suggestion-item:hover {
                background: #f8f9fa;
            }
            .slot-suggestion-icon {
                width: 36px;
                height: 36px;
                border-radius: 50%;
                background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
                color: white;
                display: flex;
                align-items: center;
                justify-content: center;
                font-weight: 600;
                font-size: 0.9rem;
            }
            .slot-suggestion-info {
                flex: 1;
            }
            .slot-suggestion-name {
                font-weight: 600;
                color: #333;
                margin-bottom: 2px;
            }
            .slot-suggestion-email {
                font-size: 0.8rem;
                color: #666;
            }
        `;
        document.head.appendChild(style);
    }
    
    // Supprimer l'ancienne modal si elle existe
    const existingModal = document.getElementById('studentSearchModalSlot');
    if (existingModal) {
        existingModal.remove();
    }
    
    // Ajouter la nouvelle modal
    document.body.insertAdjacentHTML('beforeend', modalHtml);
    
    // Stocker les infos du créneau pour utilisation ult?rieure
    window.currentSlotInfo = slotInfo;
    
    // Ajouter l'?v?nement de recherche
    const searchInput = document.getElementById('slotStudentSearch');
    const suggestions = document.getElementById('slotAutocompleteSuggestions');
    if (searchInput) {
        let searchTimeout = null;
        searchInput.addEventListener('input', (e) => {
            clearTimeout(searchTimeout);
            const searchTerm = e.target.value.trim().toLowerCase();
            
            searchTimeout = setTimeout(() => {
                showSlotSuggestions(searchTerm);
            }, 40);
        });
        
        // Focus automatique sur le champ de recherche
        setTimeout(() => searchInput.focus(), 100);
        if (window.planningStudentToPlace?.email) {
            showSlotSuggestions(window.planningStudentToPlace.email);
        }
    }

    if (suggestions) {
        suggestions.addEventListener('click', (event) => {
            const item = event.target.closest('.suggestion-item[data-student-email]');
            if (!item) return;
            event.preventDefault();
            event.stopPropagation();
            selectStudentForSlot(item.dataset.studentEmail);
        });
    }
    
    // Fermer au clic sur le fond
    const modal = document.getElementById('studentSearchModalSlot');
    if (modal) {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                closeStudentSearchModal();
            }
        });
    }
};

window.closeStudentSearchModal = function() {
    const modal = document.getElementById('studentSearchModalSlot');
    if (modal) {
        modal.remove();
    }
    window.currentSlotInfo = null;
};

window.showSlotSuggestions = async function(searchTerm) {
    const input = document.getElementById('slotStudentSearch');
    if (input && typeof searchTerm === 'string' && input.value !== searchTerm) {
        input.value = searchTerm;
    }
    await window.searchStudent();
};

window.selectStudentForSlot = async function(studentEmail) {
    if (window.BreteuilLocalLessonSchedulePreview?.readOnly === true) {
        window.BreteuilLocalLessonSchedulePreview.explainReadOnly?.();
        return;
    }
    if (!window.currentSlotInfo) {
        alert('Erreur: Informations du créneau manquantes.');
        return;
    }
    
    try {
        const detailsPayload = await fetchAdminPlanningData({ type: 'student-details', purpose: 'booking', email: studentEmail });
        const student = detailsPayload.student;
        if (!student) {
            alert('Ce compte eleve n est pas disponible. Verifiez d abord que son inscription a bien ete validee.');
            return;
        }
        student._reservations = detailsPayload.reservations || [];
        
        const slotInfo = window.currentSlotInfo;
        if (!slotInfo) {
            alert('Erreur: Informations du creneau manquantes.');
            return;
        }
        
        // R?server le créneau pour cet élève
        await bookStudentOnSlot(student, slotInfo);
        closeStudentSearchModal();
        
    } catch (err) {
        console.error('Error in selectStudentForSlot:', err);
        const expired = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'ACCOUNT_DISABLED'].includes(err.message);
        alert(expired ? 'Session admin expirée. Reconnecte-toi puis réessaie.'
            : `Impossible de charger les données nécessaires à la réservation (${err.message}${err.status ? ', HTTP ' + err.status : ''}). Aucune séance n’a été ajoutée.`);
    }
};

// Cr?e (ou met à jour) un compte utilisateur ? partir d'une notification d'inscription
// Utilis? quand un élève a pay? mais n'a pas encore de compte dans la table users
async function ensureUserAccountFromNotification(notif) {
    try {
        // Calculer le total des heures achet?es (somme de toutes les inscriptions)
        const { data: allNotifs } = await window.supabaseClient
            .from('inscription_notifications')
            .select('hours_purchased')
            .eq('user_email', notif.user_email);
        
        const hoursGoal = (allNotifs || []).reduce((sum, n) => sum + (n.hours_purchased || 0), 0);
        
        const parts = (notif.user_name || '').split(' ');
        const payload = {
            prenom: notif.user_prenom || parts[0] || '',
            nom: notif.user_nom || parts.slice(1).join(' ') || '',
            email: notif.user_email,
            telephone: notif.user_telephone || '',
            date_nais: notif.user_date_naissance || null,
            genre: notif.genre || null,
            adresse: notif.user_adresse || null,
            code_postal: notif.user_code_postal || null,
            ville: notif.user_ville || null,
            numero_neph: notif.numero_neph || null,
            forfait: notif.pack || null,
            hours_goal: hoursGoal,
            hours_completed_initial: 0,
            lesson_unit_minutes: notif.lesson_unit_minutes || 45,
            transmission_type: notif.transmission_type || 'manual'
        };
        
        // Hasher le mot de passe si disponible
        if (notif.user_password && window.hashPassword) {
            payload.password_hash = await window.hashPassword(notif.user_password);
        }
        
        const { error } = await window.supabaseClient
            .from('users')
            .upsert(payload, { onConflict: 'email' });
        
        if (error) {
            console.error('?O Erreur cr?ation compte depuis notification:', error);
            alert(`Erreur lors de la création du compte de l'élève: ${error.message}`);
            return null;
        }
        
        console.log('?o. Compte cr?? automatiquement depuis inscription_notifications:', notif.user_email);
        
        const { data: created } = await window.supabaseClient
            .from('users')
            .select('*')
            .eq('email', notif.user_email)
            .maybeSingle();
        
        return created;
    } catch (e) {
        console.error('?O Exception ensureUserAccountFromNotification:', e);
        alert('Erreur lors de la création du compte de l\'élève.');
        return null;
    }
}

function confirmedPlanningBooking(result, request, student) {
    if (result?.ok !== true || !result.slot_id || !result.reservation_id) return result;
    return { ...result, slot: {
        id: result.slot_id, start_at: request.start_at, end_at: request.end_at,
        instructor: request.instructor, status: 'booked', notes: request.vehicle_id ? `vehicle:${request.vehicle_id}` : '',
        student: {
            reservation_id: result.reservation_id, email: request.email,
            first_name: request.first_name || student.prenom || '', last_name: request.last_name || student.nom || '',
            phone: request.phone || student.telephone || '', forfait: student.forfait || student.pack || '', pack: student.pack || '',
            transmission_type: request.transmission_type || student.transmission_type || '',
            hours_completed: student.hours_completed || 0, hours_goal: student.hours_goal || 0,
            hours_completed_initial: student.hours_completed_initial || 0,
            active_lesson_contract_id: student.active_lesson_contract_id || null,
            lesson_unit_minutes: request.lesson_unit_minutes || student.lesson_unit_minutes
        }
    } };
}

window.bookStudentOnSlot = async function(student, slotInfo) {
    if (window.BreteuilLocalLessonSchedulePreview?.readOnly === true) {
        window.BreteuilLocalLessonSchedulePreview.explainReadOnly?.();
        return;
    }
    const bookingLockKey = student?.email && slotInfo
        ? `${student.email}|${slotInfo.dateStr}|${slotInfo.start}|${slotInfo.instructor}`
        : null;
    if (bookingLockKey && adminBookingLocks.has(bookingLockKey)) return;
    if (bookingLockKey) adminBookingLocks.add(bookingLockKey);
    try {
        if (!student || !slotInfo || !slotInfo.instructor || !slotInfo.dateStr || !slotInfo.start || !slotInfo.end) {
            alert('Erreur: informations de reservation incompletes. Recharge la page puis reessaie.');
            return;
        }
        if (isNailNewPackSlot(slotInfo) && !isCourseBasedStudent(student)) {
            alert('Ce créneau Nail de 15h00 à 16h30 est réservé aux élèves avec un nouveau pack en cours de conduite.');
            return;
        }

        const slotError = bookingSlotError(student, slotInfo.instructor,
            `${slotInfo.dateStr}T${slotInfo.start}:00`, `${slotInfo.dateStr}T${slotInfo.end}:00`, slotInfo);
        if (slotError) {
            alert(slotError);
            return;
        }

        const startAt = new Date(`${slotInfo.dateStr}T${slotInfo.start}:00`);
        const endAt = new Date(`${slotInfo.dateStr}T${slotInfo.end}:00`);
        const normalizedInstructor = normalizeInstructor(slotInfo.instructor);
        if (!await checkAdminBookingSlot(normalizedInstructor, startAt.toISOString(), endAt.toISOString())) return;

        // Vérifier les heures restantes de l'élève
        const hoursGoal = student.hours_goal || 0;
        const hoursCompleted = student.hours_completed_initial || 0;
        
        let reservations = student._reservations || [];
        if (!reservations.length && window.authSession?.getCachedUser?.()?.role !== 'secretary') {
            try {
                const { data, error: resError } = await window.supabaseClient
                    .from('reservations')
                    .select('*, slots(*)')
                    .eq('email', student.email)
                    .in('status', ['upcoming', 'booked', 'pending', 'done', 'completed']);

                if (resError) {
                    console.warn('Reservations directes indisponibles, utilisation du serveur uniquement:', resError);
                } else {
                    reservations = data || [];
                }
            } catch (resErr) {
                console.warn('Reservations directes indisponibles:', resErr);
            }
        }
        
        const hoursReserved = (reservations || []).filter(r => (r.lesson_contract_id || null) === (student.active_lesson_contract_id || null) && ['upcoming','booked','pending','done','completed'].includes(r.status || 'upcoming')).reduce((sum, reservation) => {
            const slot = reservation.slots;
            if (!slot?.start_at || !slot?.end_at) return sum;
            const duration = (new Date(slot.end_at) - new Date(slot.start_at)) / (1000 * 60 * 60);
            return sum + lessonUnitsForDuration(student, duration);
        }, 0);
        const paidCourses = student.professional_paid_courses;
        const bookingGoal = Number.isSafeInteger(paidCourses) ? Math.min(hoursGoal, paidCourses) : hoursGoal;
        const hoursRemaining = bookingGoal - hoursCompleted - hoursReserved;
        const slotDuration = (endAt - startAt) / (1000 * 60 * 60);
        const unitsToBook = lessonUnitsForDuration(student, slotDuration);
        if (Number.isSafeInteger(paidCourses) && hoursRemaining < unitsToBook) {
            throw new Error(paidCourses === 0 ? 'PROFESSIONAL_FIRST_PAYMENT_REQUIRED' : 'PROFESSIONAL_NEXT_PAYMENT_REQUIRED');
        }
        const hoursRemainingAfter = Math.max(0, hoursRemaining - unitsToBook);
        const selectedVehicle = await resolveVehicleForBooking(student, slotInfo);
        if (!selectedVehicle) {
            alert('Choisis un véhicule pour placer cette séance.');
            return;
        }
        
        if (hoursRemaining < unitsToBook) {
            const shouldContinue = confirm(
                `ATTENTION : ${student.prenom} ${student.nom} n'a plus assez de ${studentUnitLabel(student)} disponibles dans son forfait.\n\n` +
                `Total : ${formatStudentBalance(student, hoursGoal)}\n` +
                `Effectué : ${formatStudentBalance(student, hoursCompleted)}\n` +
                `Réservé : ${formatStudentBalance(student, hoursReserved)}\n` +
                `Restant : ${formatStudentBalance(student, Math.max(0, hoursRemaining))}\n\n` +
                `Après cette réservation : ${formatStudentBalance(student, hoursRemainingAfter)} (forfait épuisé)\n\n` +
                `Voulez-vous quand même placer cet élève sur ce créneau ?`
            );
            
            if (!shouldContinue) {
                return;
            }
        }
        
        // Confirmer la réservation
        const slotDate = new Date(slotInfo.dateStr);
        const confirmMsg = `Confirmer la réservation ?\n\n` +
            `élève : ${student.prenom} ${student.nom}\n` +
            `Email : ${student.email}\n` +
            `Moniteur : ${slotInfo.instructor}\n` +
            `Véhicule : ${selectedVehicle.name} (${selectedVehicle.label})\n` +
            `Date : ${slotDate.toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}\n` +
            `Horaire : ${slotInfo.start} - ${slotInfo.end}\n\n` +
            `Solde restant après cette réservation : ${formatStudentBalance(student, hoursRemainingAfter)} / ${formatStudentBalance(student, hoursGoal)}`;
        
        if (!confirm(confirmMsg)) {
            return;
        }
        
        // R?server le créneau via la fonction serveur admin.
        console.log('?Y". Tentative de réservation:', {
            start: startAt.toISOString(),
            end: endAt.toISOString(),
            instructor: normalizedInstructor,
            instructorOriginal: slotInfo.instructor,
            student: `${student.prenom} ${student.nom}`,
            email: student.email
        });
        
        const bookingRequest = {
            start_at: startAt.toISOString(),
            end_at: endAt.toISOString(),
            instructor: normalizedInstructor,
            email: student.email,
            first_name: student.prenom,
            last_name: student.nom,
            phone: student.telephone || '',
            forfait: student.forfait || student.pack || '',
            lesson_unit_minutes: isCourseBasedStudent(student) ? 45 : 120,
            transmission_type: isAutoStudent(student) ? 'auto' : 'manual',
            vehicle_id: selectedVehicle.id,
            vehicle_name: selectedVehicle.name
        };
        const bookingResult = await postAdminBookingWithWeeklyWarning(bookingRequest);
        
        if (!bookingResult) return;
        window.clearPlanningStudent?.();
        console.log('?o. Réservation cr??e avec succès! Slot ID:', bookingResult.slot_id, 'Reservation ID:', bookingResult.reservation_id);
        
        // Mettre à jour l'?tat pour afficher la semaine et le moniteur du créneau ajouté
        state.instructor = normalizedInstructor;
        state.weekStart = startOfWeek(new Date(slotInfo.dateStr));
        saveState();
        
        // Rafra?chir le planning sans recharger la page
        window.refreshPlanningAfterChange(confirmedPlanningBooking(bookingResult, bookingRequest, student));
        return true;
        
    } catch (err) {
        const conflict = err.message === 'INSUFFICIENT_BALANCE' || err.payload?.error === 'INSUFFICIENT_BALANCE';
        if (conflict) console.warn('Réservation refusée : solde insuffisant.', err);
        else console.error('Error booking student on slot:', err);
        const messages = {
            SLOT_NOT_AVAILABLE: 'Ce créneau vient d’être réservé ou bloqué. Actualise le planning avant de réessayer.',
            PROFESSIONAL_FIRST_PAYMENT_REQUIRED: 'Stripe doit confirmer le premier versement de cet élève avant la réservation.',
            PROFESSIONAL_NEXT_PAYMENT_REQUIRED: 'Ce créneau dépasse les cours couverts par les versements confirmés. Choisis un créneau plus court ou attends le prochain versement.',
            CONTRACT_EARLY_START_CONSENT_REQUIRED: 'Pour un cours avant la fin du délai de rétractation, l’élève peut confirmer le début des cours dans son espace. Pour un élève mineur, son représentant légal utilise le lien de signature.',
            STUDENT_TIME_CONFLICT: 'Cet eleve a deja une seance sur ce meme horaire.',
            VEHICLE_TIME_CONFLICT: 'Ce vehicule est deja utilise sur ce meme horaire. Choisis un autre vehicule ou un autre creneau.',
            INVALID_VEHICLE: 'Le véhicule ne correspond pas à la boîte de l’élève. Rouvre sa fiche puis réessaie.',
            STUDENT_PROFILE_CHANGED: 'La fiche de l’élève a changé pendant la réservation. Rouvre-la puis réessaie.',
            INSTRUCTOR_NOT_AVAILABLE: 'Ce moniteur est indisponible pour ce créneau. Vérifie son planning. Aucune séance n’a été ajoutée.',
            INCOMPATIBLE_PLANNING_MODE: 'Ce creneau est reserve a un autre type de forfait.',
            INSUFFICIENT_BALANCE: 'Le solde disponible ne couvre pas la durée de ce créneau. Aucune séance n’a été ajoutée. Vérifie le contrat ou enregistre le pack réglé avant de réserver.',
            LESSON_FORMAT_REQUIRED: 'Le format de ce forfait doit etre confirme avant reservation. Verifie le contrat : heures ou cours de 45 minutes. Aucun solde modifie.',
            SUNDAY_CLOSED: 'L auto-ecole est fermee le dimanche.',
            INVALID_SLOT_DATA: 'Les informations du creneau sont incompletes.',
            INVALID_SLOT_DURATION: 'La durée de ce créneau ne correspond pas au forfait de cet élève. Choisis un créneau compatible.',
            AUTH_REQUIRED: 'Ta session admin a expire. Reconnecte-toi.'
        };
        alert(messages[err.message] || messages[err.payload?.error] || 'Erreur lors de la reservation. Recharge la page puis reessaie.');
    } finally {
        if (bookingLockKey) adminBookingLocks.delete(bookingLockKey);
    }
};

window.clearPlanningStudent = function() {
    window.planningStudentToPlace = null;
    document.getElementById('planningStudentToPlace')?.remove();
};

window.showSlotSelectionForStudent = async function(studentEmail) {
    try {
        const payload = await fetchAdminPlanningData({ type: 'student-details', purpose: 'booking', email: studentEmail });
        const student = payload.student;
        if (!student) throw new Error('STUDENT_NOT_FOUND');
        if (student.lesson_format_needs_review) throw new Error('LESSON_FORMAT_REQUIRED');

        const instructors = Array.from(document.querySelectorAll('#instructorSegment button[data-instructor]'))
            .map((button) => normalizeInstructor(button.dataset.instructor));
        if (!isStudentCompatibleWithInstructor(student, state.instructor)) {
            const compatible = instructors.find((name) => isStudentCompatibleWithInstructor(student, name));
            // Nail also accepts the dedicated 45-minute afternoon slots.
            if (compatible) state.instructor = compatible;
            else if (isCourseBasedStudent(student) && instructors.includes('Nail')) state.instructor = 'Nail';
            else throw new Error('NO_COMPATIBLE_INSTRUCTOR');
        }
        state.weekStart = startOfWeek(new Date());
        saveState();
        closeStudentDetails();
        window.clearPlanningStudent();
        window.planningStudentToPlace = student;

        const banner = document.createElement('div');
        banner.id = 'planningStudentToPlace';
        banner.setAttribute('role', 'status');
        banner.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px;border-left:3px solid #f00078;margin-bottom:12px;background:#fff;';
        const label = document.createElement('strong');
        label.textContent = `Placement : ${student.prenom || ''} ${student.nom || ''} (${studentUnitLabel(student)})`;
        const cancel = document.createElement('button');
        cancel.type = 'button';
        cancel.setAttribute('aria-label', 'Annuler le placement');
        cancel.title = 'Annuler le placement';
        cancel.innerHTML = '<i class="fas fa-times" aria-hidden="true"></i>';
        cancel.addEventListener('click', window.clearPlanningStudent);
        banner.append(label, cancel);
        document.getElementById('planningGrid')?.before(banner);
        await window.refreshPlanning();
        banner.scrollIntoView({ block: 'start', behavior: 'smooth' });
    } catch (error) {
        const messages = {
            STUDENT_NOT_FOUND: 'Le compte de cet eleve est introuvable. Verifie son inscription.',
            LESSON_FORMAT_REQUIRED: 'Le format du forfait doit etre confirme avant de choisir un creneau. Aucun solde modifie.',
            NO_COMPATIBLE_INSTRUCTOR: 'Aucun moniteur compatible avec ce format de forfait n est disponible.'
        };
        alert(messages[error.message] || 'Le planning ne peut pas etre charge. Reessaie.');
    }
};

window.switchInstructorTab = function(instructor) {
    // Mettre à jour les onglets
    document.querySelectorAll('.instructor-tab').forEach(tab => {
        if (tab.dataset.instructor === instructor) {
            tab.classList.add('active');
        } else {
            tab.classList.remove('active');
        }
    });
    
    // Mettre à jour les panneaux
    document.querySelectorAll('.instructor-panel').forEach(panel => {
        if (panel.dataset.instructor === instructor) {
            panel.classList.add('active');
        } else {
            panel.classList.remove('active');
        }
    });
};

window.closeSlotSelection = function() {
    const modal = document.getElementById('slotSelectionModal');
    if (modal) {
        modal.remove();
    }
};

window.bookSlotForStudent = async function(slotId, studentEmail, studentFirstName, studentLastName, instructor, startAt, endAt) {
    const lockKey = `legacy:${studentEmail}:${startAt}`;
    if (adminBookingLocks.has(lockKey)) return;
    adminBookingLocks.add(lockKey);
    try {
        // Vérifier si l'élève existe dans la base de données
        const { data: student, error: studentError } = await window.supabaseClient
            .from('users')
            .select('*')
            .eq('email', studentEmail)
            .maybeSingle();
        
        if (studentError) {
            console.error('Error checking student:', studentError);
            alert('Erreur lors de la vérification de l\'élève.');
            return;
        }
        
        if (!student) {
            // L'élève n'existe pas dans la base de données
            const shouldRedirect = confirm(
                `L'élève ${studentFirstName} ${studentLastName} (${studentEmail}) n'est pas inscrit dans notre base de données.\n\n` +
                `Voulez-vous l'inscrire maintenant ?`
            );
            
            if (shouldRedirect) {
                // Rediriger vers la page d'inscription admin
                window.location.href = `inscription.html?admin=true&email=${encodeURIComponent(studentEmail)}&prenom=${encodeURIComponent(studentFirstName)}&nom=${encodeURIComponent(studentLastName)}`;
            }
            return;
        }

        const slotError = bookingSlotError(student, instructor, startAt, endAt);
        if (slotError) {
            alert(slotError);
            return;
        }
        
        if (!await checkAdminBookingSlot(normalizeInstructor(instructor), startAt, endAt)) return;

        // Vérifier les heures restantes de l'élève
        const hoursGoal = student.hours_goal || 0;
        const hoursCompleted = student.hours_completed_initial || 0;
        
        // Récupérer le nombre d'heures déjà r?serv?es
        const { data: reservations, error: resError } = await window.supabaseClient
            .from('reservations')
            .select('*, slots(*)')
            .eq('email', studentEmail)
            .in('status', ['upcoming', 'booked', 'pending', 'done', 'completed']);
        
        if (resError) {
            console.error('Error fetching reservations:', resError);
        }
        
        const hoursReserved = (reservations || []).filter(r => (r.lesson_contract_id || null) === (student.active_lesson_contract_id || null) && ['upcoming','booked','pending','done','completed'].includes(r.status || 'upcoming')).reduce((sum, reservation) => {
            const slot = reservation.slots;
            if (!slot?.start_at || !slot?.end_at) return sum;
            const duration = (new Date(slot.end_at) - new Date(slot.start_at)) / (1000 * 60 * 60);
            return sum + lessonUnitsForDuration(student, duration);
        }, 0);
        const hoursRemaining = hoursGoal - hoursCompleted - hoursReserved;
        const slotDuration = (new Date(endAt) - new Date(startAt)) / (1000 * 60 * 60);
        const unitsToBook = lessonUnitsForDuration(student, slotDuration);
        
        if (hoursRemaining < unitsToBook) {
            const shouldContinue = confirm(
                `Attention : ${studentFirstName} ${studentLastName} n'a plus assez de ${studentUnitLabel(student)} disponibles dans son forfait.\n\n` +
                `Total : ${formatStudentBalance(student, hoursGoal)}\n` +
                `Effectué : ${formatStudentBalance(student, hoursCompleted)}\n` +
                `Réservé : ${formatStudentBalance(student, hoursReserved)}\n` +
                `Restant : ${formatStudentBalance(student, hoursRemaining)}\n\n` +
                `Voulez-vous quand même placer cet élève sur ce créneau ?`
            );
            
            if (!shouldContinue) {
                return;
            }
        }
        
        const vehicle = await resolveVehicleForBooking(student, { instructor, startAt, endAt });
        if (!vehicle) return;

        // Confirmer la réservation
        const confirmMsg = `Confirmer la réservation ?\n\n` +
            `élève : ${studentFirstName} ${studentLastName}\n` +
            `Email : ${studentEmail}\n` +
            `Moniteur : ${instructor}\n` +
            `Véhicule : ${vehicle.name} (${vehicle.label})\n` +
            `Date : ${new Date(startAt).toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}\n` +
            `Horaire : ${new Date(startAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} - ${new Date(endAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}\n\n` +
            `Solde restant après cette réservation : ${formatStudentBalance(student, hoursRemaining - unitsToBook)}`;
        
        if (!confirm(confirmMsg)) {
            return;
        }
        
        // Récupérer le téléphone de l'élève
        const studentPhone = student.telephone || '';
        
        const bookingRequest = {
            start_at: startAt, end_at: endAt, instructor, email: studentEmail,
            first_name: studentFirstName, last_name: studentLastName, phone: studentPhone,
            vehicle_id: vehicle.id, transmission_type: isAutoStudent(student) ? 'auto' : 'manual'
        };
        const bookingResult = await postAdminBookingWithWeeklyWarning(bookingRequest);
        if (!bookingResult) return;
        
        // Fermer la modal de sélection
        closeSlotSelection();
        
        // Mettre à jour l'?tat pour afficher la semaine et le moniteur du créneau ajouté
        state.instructor = normalizeInstructor(instructor);
        state.weekStart = startOfWeek(new Date(startAt));
        saveState();
        
        // Rafra?chir le planning sans recharger la page
        window.refreshPlanningAfterChange(confirmedPlanningBooking(bookingResult, bookingRequest, student));
        
    } catch (err) {
        console.error('Error booking slot for student:', err);
        alert('La réservation n’a pas été confirmée. Recharge le planning avant de réessayer.');
    } finally {
        adminBookingLocks.delete(lockKey);
    }
};

// ============================================
// LISTE D'ATTENTE POUR D?SISTEMENTS
// ============================================

function showAdminAvailabilityLoadError(container, retryLoad) {
    container.querySelector('[data-availability-load-error]')?.remove();
    const hasPreviousData = container.dataset.availabilityLoaded === 'true';
    const notice = document.createElement('div');
    notice.dataset.availabilityLoadError = 'true';
    notice.setAttribute('role', 'alert');
    notice.style.cssText = 'padding:1rem;margin-bottom:1rem;border:1px solid #fecdd3;background:#fff1f2;color:#f00078;border-radius:12px;';
    const message = document.createElement('p');
    message.textContent = hasPreviousData
        ? 'Impossible d’actualiser les disponibilités. Les dernières données affichées peuvent être anciennes.'
        : 'Les disponibilités sont momentanément inaccessibles. Réessaie dans quelques instants.';
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = 'Réessayer';
    button.style.cssText = 'min-height:48px;padding:0.5rem 1rem;border:1px solid currentColor;border-radius:8px;background:white;color:inherit;cursor:pointer;';
    button.addEventListener('click', async () => {
        button.disabled = true;
        try { await retryLoad(); }
        finally { button.disabled = false; }
    });
    notice.append(message, button);
    if (hasPreviousData) container.prepend(notice);
    else container.replaceChildren(notice);
}

async function loadWaitlist() {
    const container = document.getElementById('waitlistContainer');
    if (!container) return;
    
    try {
        // Charger tous les élèves intéressés par les d?sistements
        const { availabilities: students = [] } = await fetchAdminPlanningData({ type: 'student-availabilities' });
        container.dataset.availabilityLoaded = 'true';
        
        if (!students || students.length === 0) {
            container.innerHTML = `
                <div style="text-align: center; padding: 2rem; color: var(--text2);">
                    <i class="fas fa-inbox" style="font-size: 2rem; margin-bottom: 1rem;"></i>
                    <p>Aucun élève n'a configur? ses disponibilités pour le moment</p>
                </div>
            `;
            return;
        }
        
        // Afficher les élèves
        const daysMap = {
            'lundi': 'Lundi',
            'mardi': 'Mardi',
            'mercredi': 'Mercredi',
            'jeudi': 'Jeudi',
            'vendredi': 'Vendredi',
            'samedi': 'Samedi'
        };
        
        const studentsHTML = students.map(student => {
            const availabilitySlots = student.availability_slots || {};
            const availabilityWeeks = student.availability_weeks || [];
            const daysWithSlots = Object.keys(availabilitySlots).filter(day => availabilitySlots[day] && availabilitySlots[day].length > 0);
            
            // Formater les semaines avec les vraies dates
            const getWeekDates = (weekValue) => {
                if (weekValue === 'toutes') return 'Toutes les semaines';
                
                const today = new Date();
                const currentDay = today.getDay();
                const daysUntilMonday = currentDay === 0 ? -6 : 1 - currentDay;
                const thisMonday = new Date(today);
                thisMonday.setDate(today.getDate() + daysUntilMonday);
                
                const weekNumber = parseInt(weekValue.replace('semaine', '')) - 1;
                const weekStart = new Date(thisMonday);
                weekStart.setDate(thisMonday.getDate() + (weekNumber * 7));
                const weekEnd = new Date(weekStart);
                weekEnd.setDate(weekStart.getDate() + 6);
                
                const startStr = weekStart.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
                const endStr = weekEnd.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
                
                return `Du ${startStr} au ${endStr}`;
            };
            
            const weeksHTML = availabilityWeeks.length > 0 ? `
                <div style="margin-bottom: 1rem; padding: 0.75rem; background: #fff3e0; border-radius: 8px; border-left: 3px solid #ff9800;">
                    <strong style="color: #e65100; display: block; margin-bottom: 0.5rem;">
                        <i class="fas fa-calendar-week"></i> Semaines disponibles:
                    </strong>
                    <div style="color: #f57c00; font-size: 0.9rem;">
                        ${availabilityWeeks.map(week => getWeekDates(week)).join(', ')}
                    </div>
                </div>
            ` : '';
            
            // Cr?er un mini-planning visuel
            // Les créneaux stock?s sont au format '07:00-09:00', '09:00-11:00', etc.
            // Les jours sont en minuscule : 'lundi', 'mardi', etc.
            const miniTimeSlots = [
                { label: '07-09h', value: '07:00-09:00' },
                { label: '09-11h', value: '09:00-11:00' },
                { label: '11-13h', value: '11:00-13:00' },
                { label: '13-15h', value: '13:00-15:00' },
                { label: '15-17h', value: '15:00-17:00' },
                { label: '17-19h', value: '17:00-19:00' }
            ];
            
            const miniDaysOrder = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
            const miniDaysLabels = { lundi: 'Lun', mardi: 'Mar', mercredi: 'Mer', jeudi: 'Jeu', vendredi: 'Ven', samedi: 'Sam' };
            
            const availabilityHTML = `
                <div style="background: white; border-radius: 8px; overflow: hidden; border: 1px solid #e0e0e0;">
                    <table style="width: 100%; border-collapse: collapse; font-size: 0.75rem;">
                        <thead>
                            <tr style="background: #f5f5f5;">
                                <th style="padding: 6px; border: 1px solid #e0e0e0; font-weight: 600; text-align: left; width: 60px;"></th>
                                ${miniDaysOrder.map(day => `
                                    <th style="padding: 4px; border: 1px solid #e0e0e0; font-weight: 600; text-align: center; font-size: 0.7rem;">
                                        ${miniDaysLabels[day]}
                                    </th>
                                `).join('')}
                            </tr>
                        </thead>
                        <tbody>
                            ${miniTimeSlots.map(slot => `
                                <tr>
                                    <td style="padding: 4px; border: 1px solid #e0e0e0; font-weight: 600; color: #666; background: #fafafa; font-size: 0.65rem;">
                                        ${slot.label}
                                    </td>
                                    ${miniDaysOrder.map(day => {
                                        const isAvailable = availabilitySlots[day] && availabilitySlots[day].includes(slot.value);
                                        return `
                                            <td style="padding: 4px; border: 1px solid #e0e0e0; text-align: center; background: ${isAvailable ? '#d4edda' : 'white'};">
                                                ${isAvailable ? '<i class="fas fa-check" style="color: #28a745; font-size: 0.8rem;"></i>' : ''}
                                            </td>
                                        `;
                                    }).join('')}
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            `;
            
            return `
                <div style="background: #f8f9fa; border-radius: 12px; padding: 1.5rem; margin-bottom: 1rem; border-left: 4px solid var(--orange); position: relative;">
                    <!-- Bouton de suppression -->
                    <button onclick="deleteStudentAvailability(${escapeHtml(JSON.stringify(student.user_email))})" style="position: absolute; top: 1rem; right: 1rem; width: 32px; height: 32px; border-radius: 50%; border: none; background: var(--red); color: white; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 1rem; transition: all 0.2s;" title="Supprimer les disponibilités de cet élève">
                        <i class="fas fa-times"></i>
                    </button>
                    
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1.5rem;">
                        <!-- Informations personnelles -->
                        <div>
                            <h3 style="font-size: 1.1rem; font-weight: 700; margin-bottom: 1rem; color: var(--text); padding-right: 2.5rem;">
                                <i class="fas fa-user" style="color: var(--orange);"></i>
                                ${escapeHtml(student.user_name || 'Nom non renseign?')}
                            </h3>
                            <div style="display: flex; flex-direction: column; gap: 0.75rem;">
                                <div style="display: flex; align-items: center; gap: 0.5rem;">
                                    <i class="fas fa-envelope" style="color: var(--text2); width: 20px;"></i>
                                    <a href="${escapeHtml("mailto:" + encodeURIComponent(student.user_email))}" style="color: var(--blue); text-decoration: none;">
                                        ${escapeHtml(student.user_email)}
                                    </a>
                                </div>
                                ${student.user_phone ? `
                                    <div style="display: flex; align-items: center; gap: 0.5rem;">
                                        <i class="fas fa-phone" style="color: var(--text2); width: 20px;"></i>
                                        <a href="${safePhoneHref(escapeHtml(student.user_phone))}" style="color: var(--blue); text-decoration: none; font-weight: 600;">
                                            ${escapeHtml(student.user_phone)}
                                        </a>
                                    </div>
                                ` : ''}
                                <div style="display: flex; align-items: center; gap: 0.5rem;">
                                    <i class="fas fa-clock" style="color: var(--text2); width: 20px;"></i>
                                    <span style="color: var(--text2); font-size: 0.9rem;">
                                        Inscrit le ${new Date(student.created_at).toLocaleDateString('fr-FR')}
                                    </span>
                                </div>
                            </div>
                        </div>
                        
                        <!-- Disponibilit?s -->
                        <div>
                            <h4 style="font-size: 1rem; font-weight: 600; margin-bottom: 1rem; color: var(--text);">
                                <i class="fas fa-calendar-check" style="color: var(--green);"></i>
                                Disponibilit?s
                            </h4>
                            <div style="font-size: 0.9rem; color: var(--text);">
                                ${weeksHTML}
                                ${availabilityHTML || '<p style="color: var(--text2);">Aucune disponibilit? configur?e</p>'}
                            </div>
                        </div>
                    </div>
                    
                    <!-- Actions -->
                    <div style="margin-top: 1rem; padding-top: 1rem; border-top: 1px solid rgba(0,0,0,0.1); display: flex; gap: 0.75rem;">
                        ${student.user_phone ? `
                            <a href="${safePhoneHref(escapeHtml(student.user_phone))}" style="padding: 0.5rem 1rem; border-radius: 8px; background: var(--green); color: white; text-decoration: none; font-size: 0.9rem; font-weight: 600; display: inline-flex; align-items: center; gap: 0.5rem;">
                                <i class="fas fa-phone"></i> Appeler
                            </a>
                        ` : ''}
                        <a href="${escapeHtml("mailto:" + encodeURIComponent(student.user_email))}" style="padding: 0.5rem 1rem; border-radius: 8px; background: var(--blue); color: white; text-decoration: none; font-size: 0.9rem; font-weight: 600; display: inline-flex; align-items: center; gap: 0.5rem;">
                            <i class="fas fa-envelope"></i> Envoyer un email
                        </a>
                    </div>
                </div>
            `;
        }).join('');
        
        container.innerHTML = `
            <div style="margin-bottom: 1rem; padding: 1rem; background: #e3f2fd; border-radius: 8px; border-left: 4px solid var(--blue);">
                <p style="margin: 0; color: #0d47a1; font-weight: 600;">
                    <i class="fas fa-info-circle"></i> 
                    ${students.length} élève${students.length > 1 ? 's' : ''} dans la liste d'attente
                </p>
            </div>
            ${studentsHTML}
        `;
        
    } catch (err) {
        console.error('Error loading waitlist:', err);
        showAdminAvailabilityLoadError(container, loadWaitlist);
    }
}

window.refreshWaitlist = function() {
    loadWaitlist();
};

window.deleteStudentAvailability = async function(userEmail) {
    if (!confirm(`Supprimer les disponibilités de cet élève ?\n\nEmail : ${userEmail}\n\nCette action est irréversible.`)) {
        return;
    }
    
    try {
        const { error } = await window.supabaseClient
            .from('student_availability')
            .delete()
            .eq('user_email', userEmail);
        
        if (error) {
            console.error('Error deleting availability:', error);
            alert('Erreur lors de la suppression. Réessaie.');
            return;
        }
        
        alert('Disponibilités supprimées avec succès !');
        loadWaitlist(); // Recharger la liste
        
    } catch (err) {
        console.error('Error deleting availability:', err);
        alert('Erreur lors de la suppression. Réessaie.');
    }
};

// ?.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.?
// NOTES ADMIN FUNCTIONALITY
// ?.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.??.?

// Une seule écriture de notes à la fois pour la fiche ouverte.
const adminNotesSaving = new WeakSet();

async function persistAdminNotes(studentEmail, notes, actionButton) {
    const textarea = document.getElementById('adminNotesTextarea');
    if (!textarea || adminNotesSaving.has(textarea)) return false;

    const feedback = document.getElementById('adminNotesFeedback');
    const button = actionButton || document.getElementById(notes === null ? 'adminNotesClearButton' : 'adminNotesSaveButton');
    const buttons = ['adminNotesSaveButton', 'adminNotesClearButton']
        .map(id => document.getElementById(id)).filter(Boolean);
    if (button && !buttons.includes(button)) buttons.push(button);
    const buttonStates = buttons.map(control => ({ control, disabled: control.disabled }));
    const originalText = button?.innerHTML;
    const originalReadOnly = textarea.readOnly;
    const submittedValue = textarea.value;
    const setFeedback = (message, color) => {
        if (!feedback) return;
        feedback.textContent = message;
        feedback.style.color = color;
    };

    adminNotesSaving.add(textarea);
    buttons.forEach(control => { control.disabled = true; });
    textarea.readOnly = true;
    if (button) button.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Enregistrement…';
    setFeedback('Enregistrement des notes…', '#856404');

    try {
        const { error } = await window.supabaseClient
            .from('users')
            .update({ notes_admin: notes })
            .eq('email', studentEmail);
        if (error) throw error;

        // Ne pas effacer une éventuelle nouvelle saisie faite pendant la requête.
        if (notes === null && textarea.value === submittedValue) textarea.value = '';
        setFeedback(notes === null ? 'Notes effacées.' : 'Notes sauvegardées.', '#166534');
        return true;
    } catch (err) {
        console.error('Erreur sauvegarde notes:', err);
        setFeedback('Enregistrement impossible. Tes notes sont conservées ; réessaie.', '#b91c1c');
        return false;
    } finally {
        if (button) button.innerHTML = originalText;
        buttonStates.forEach(({ control, disabled }) => { control.disabled = disabled; });
        textarea.readOnly = originalReadOnly;
        adminNotesSaving.delete(textarea);
    }
}

// Le bouton est transmis explicitement : aucun événement global après le await.
window.saveAdminNotes = async function(studentEmail, button) {
    const textarea = document.getElementById('adminNotesTextarea');
    if (!textarea) return false;
    return persistAdminNotes(studentEmail, textarea.value.trim(), button);
};

window.clearAdminNotes = async function(studentEmail, button) {
    const textarea = document.getElementById('adminNotesTextarea');
    if (!textarea || adminNotesSaving.has(textarea)) return false;
    if (!confirm('Effacer ces notes ?')) return false;
    return persistAdminNotes(studentEmail, null, button);
};

// Charger la liste d'attente au chargement de la page
document.addEventListener('DOMContentLoaded', () => {
    // Masquer Mylène à partir du 1er mai 2026
    const today = new Date();
    const mayFirst2026 = new Date('2026-05-01T00:00:00');
    const myleneBtn = document.getElementById('myleneBtn');
    
    if (myleneBtn && today >= mayFirst2026) {
        myleneBtn.style.display = 'none';
        console.log('Mylène masquée - indisponible à partir du 1er mai 2026');
    }
    
    // Attendre un peu pour s'assurer que Supabase est charg?
    console.log('?? setTimeout d?clench? pour charger les moniteurs...');
    setTimeout(() => {
        console.log('?o. setTimeout ex?cut?, appel de loadInstructors()...');
        loadWaitlist();
        
        // Charger les taux de r?ussite et d?tecter le moniteur actif
        if (window.authSession?.getCachedUser?.()?.role !== 'secretary') loadInstructorSuccessRates().then(() => {
            // D?tecter le moniteur actif après le chargement des données
            const activeBtn = document.querySelector('#instructorSegment button.active');
            const currentInstructor = activeBtn ? activeBtn.dataset.instructor : null;
            
            if (currentInstructor && window.refreshInstructorDisplay) {
                window.refreshInstructorDisplay(currentInstructor);
            }
        });
        
        if (window.authSession?.getCachedUser?.()?.role !== 'secretary') startSuccessRateAutoRefresh();
        
        // Note : la sélection de moniteur (planning + taux de r?ussite) est
        // g?r?e par la d?l?gation d'?v?nement sur #instructorSegment dans l'IIFE.
        // Pas besoin d'attacher d'?couteurs individuels ici.
    }, 500);
});

// ============================================
// PLANNING D?SISTEMENTS
// ============================================

setInterval(() => {
    if (!document.hidden) loadDesistementsPlanning();
}, 60000);

async function loadDesistementsPlanning() {
    const container = document.getElementById('desistementsPlanning');
    try {
        console.log('?Y". Chargement du planning d?sistements...');
        
        if (!container) return;
        
        const payload = await fetchAdminPlanningData({ type: 'student-availabilities' });
        const enrichedAvailabilities = payload.availabilities || [];

        console.log(`?o. ${enrichedAvailabilities.length} élèves avec disponibilités`);
        
        // G?n?rer le planning visuel
        generateDesistementsGrid(enrichedAvailabilities, container);
        container.dataset.availabilityLoaded = 'true';

    } catch (err) {
        console.error('Erreur:', err);
        if (container) {
            showAdminAvailabilityLoadError(container, loadDesistementsPlanning);
        }
    }
}

function generateDesistementsGrid(availabilities, container) {
    const daysOfWeek = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
    const daysLabels = { lundi: 'LUN', mardi: 'MAR', mercredi: 'MER', jeudi: 'JEU', vendredi: 'VEN', samedi: 'SAM' };
    
    const adminWeekOffset = Math.max(0, Number(desistementWeekOffset || 0));
    const targetSemaineKey = `semaine${adminWeekOffset + 1}`;
    
    const today = new Date();
    const currentDay = today.getDay();
    const diff = currentDay === 0 ? -6 : 1 - currentDay;
    const monday = new Date(today);
    monday.setDate(today.getDate() + diff + (adminWeekOffset * 7));
    
    const weekDates = [];
    for (let i = 0; i < 6; i++) {
        const d = new Date(monday);
        d.setDate(monday.getDate() + i);
        weekDates.push(d);
    }
    
    const weekStartStr = weekDates[0].toLocaleDateString('fr-FR', { day: '2-digit', month: 'long' });
    const weekEndStr = weekDates[5].toLocaleDateString('fr-FR', { day: '2-digit', month: 'long', year: 'numeric' });
    
    // Stocker les dispo pour le onclick
    window._desistAvailabilities = availabilities;
    
    function normalizePackText(value) {
        return String(value || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    }

    function isAcceleratedAvailability(student) {
        const profile = student?._profile || {};
        return normalizePackText([
            student.forfait,
            student.pack,
            student.pack_label,
            profile.forfait,
            profile.pack
        ].filter(Boolean).join(' ')).includes('accelere');
    }

    function isCourseBasedAvailability(student) {
        const profile = student?._profile || {};
        const explicitUnit = Number(student?.lesson_unit_minutes || profile.lesson_unit_minutes || 0);
        if (explicitUnit === 45 || explicitUnit === 120) return explicitUnit === 45;
        return [
            student.forfait,
            student.pack,
            student.pack_label,
            profile.forfait,
            profile.pack
        ].some(isCourseBasedPack);
    }

    function desistementColor(student) {
        return isAcceleratedAvailability(student)
            ? { bg: '#ef4444', shadow: 'rgba(239,68,68,0.28)', label: 'Ancien pack accelere prioritaire' }
            : { bg: '#34c759', shadow: 'rgba(52,199,89,0.24)', label: 'Disponible' };
    }

    function formatDesistementTime(value) {
        return String(value || '').replace(':', 'h');
    }

    function parseDesistementSlot(value) {
        const match = String(value || '').match(/^(\d{2}:\d{2})-(\d{2}:\d{2})$/);
        if (!match) return null;
        const startMinutes = timeToMinutes(match[1]);
        const endMinutes = timeToMinutes(match[2]);
        if (endMinutes <= startMinutes) return null;
        return {
            label: formatDesistementTime(match[1]),
            value,
            end: formatDesistementTime(match[2]),
            startMinutes,
            endMinutes
        };
    }

    function parseAvailabilityWeeks(avail) {
        const rawWeeks = avail?.availability_weeks || [];
        if (Array.isArray(rawWeeks)) return rawWeeks;
        try {
            const parsed = JSON.parse(rawWeeks);
            return Array.isArray(parsed) ? parsed : [];
        } catch (error) {
            return String(rawWeeks || '')
                .split(',')
                .map((week) => week.trim())
                .filter(Boolean);
        }
    }

    function parseAvailabilitySlots(avail) {
        const rawSlots = avail?.availability_slots || {};
        if (rawSlots && typeof rawSlots === 'object') return rawSlots;
        try {
            return JSON.parse(rawSlots || '{}') || {};
        } catch (error) {
            return {};
        }
    }

    function availabilityWeeksMatch(avail) {
        const weeks = parseAvailabilityWeeks(avail);
        const dateKey = `${monday.getFullYear()}-${String(monday.getMonth() + 1).padStart(2, '0')}-${String(monday.getDate()).padStart(2, '0')}`;
        return weeks.includes(dateKey);
    }

    const weekAvailabilities = availabilities.filter(availabilityWeeksMatch);
    const weekCourseCount = weekAvailabilities.filter(isCourseBasedAvailability).length;
    const weekHourCount = Math.max(0, weekAvailabilities.length - weekCourseCount);
    const otherWeekCourseCount = availabilities.filter((avail) => isCourseBasedAvailability(avail) && !availabilityWeeksMatch(avail)).length;

    const timeSlotMap = new Map();
    weekAvailabilities.forEach((avail) => {
        const slots = parseAvailabilitySlots(avail);
        Object.values(slots || {}).forEach((daySlots) => {
            (Array.isArray(daySlots) ? daySlots : []).forEach((value) => {
                const slot = parseDesistementSlot(value);
                if (slot) timeSlotMap.set(value, slot);
            });
        });
    });

    const timeSlots = Array.from(timeSlotMap.values()).sort((a, b) => {
        const startDiff = a.startMinutes - b.startMinutes;
        return startDiff || (a.endMinutes - b.endMinutes);
    });

    let html = `
        <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: 1.25rem;">
            <div style="font-size: 1.05rem; font-weight: 600; color: #1d1d1f; letter-spacing: -0.01em;">
                ${weekStartStr} &rarr; ${weekEndStr}
            </div>
            <div style="display: flex; gap: 6px;">
                <button onclick="changeDesistementWeek(-1)" style="width: 36px; height: 36px; border: none; border-radius: 10px; background: #f5f5f7; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.2s; color: #1d1d1f;" onmouseover="this.style.background='#e8e8ed'" onmouseout="this.style.background='#f5f5f7'">
                    <i class="fas fa-chevron-left" style="font-size: 0.8rem;"></i>
                </button>
                <button onclick="changeDesistementWeek(1)" style="width: 36px; height: 36px; border: none; border-radius: 10px; background: #f5f5f7; cursor: pointer; display: flex; align-items: center; justify-content: center; transition: all 0.2s; color: #1d1d1f;" onmouseover="this.style.background='#e8e8ed'" onmouseout="this.style.background='#f5f5f7'">
                    <i class="fas fa-chevron-right" style="font-size: 0.8rem;"></i>
                </button>
            </div>
        </div>
        <div style="display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 1rem;">
            <span style="display:inline-flex;align-items:center;gap:6px;padding:7px 10px;border-radius:999px;background:#f4f4f5;color:#27272a;font-size:0.8rem;font-weight:600;">
                ${weekAvailabilities.length} élève(s) cette semaine
            </span>
            <span style="display:inline-flex;align-items:center;gap:6px;padding:7px 10px;border-radius:999px;background:#fff1f2;color:#be123c;font-size:0.8rem;font-weight:700;">
                ${weekCourseCount} nouveau(x) pack(s) 45 min
            </span>
            <span style="display:inline-flex;align-items:center;gap:6px;padding:7px 10px;border-radius:999px;background:#f0fdf4;color:#166534;font-size:0.8rem;font-weight:700;">
                ${weekHourCount} ancien(s) pack(s) 2h
            </span>
            ${otherWeekCourseCount > 0 ? `<span style="display:inline-flex;align-items:center;gap:6px;padding:7px 10px;border-radius:999px;background:#fff7ed;color:#9a3412;font-size:0.8rem;font-weight:700;">${otherWeekCourseCount} nouveau(x) pack(s) sur une autre semaine</span>` : ''}
        </div>
    `;

    if (timeSlots.length === 0) {
        html += `
            <div style="padding: 1rem; border: 1px solid #e5e7eb; background: #f8fafc; color: #475569; border-radius: 12px; line-height: 1.45;">
                <strong>Aucune disponibilité déclarée sur cette semaine.</strong>
                ${otherWeekCourseCount > 0 ? `<br>${otherWeekCourseCount} élève(s) en nouveau pack ont déclaré des disponibilités sur une autre semaine. Utilise la flèche de droite pour les afficher.` : ''}
            </div>
        `;
        container.innerHTML = html;
        return;
    }

    html += `
        <div style="background: white; border-radius: 16px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,0.06), 0 0 0 1px rgba(0,0,0,0.04);">
            <table style="width: 100%; border-collapse: collapse; table-layout: fixed;">
                <colgroup>
                    <col style="width: 80px;">
                    <col span="6">
                </colgroup>
                <thead>
                    <tr>
                        <th style="padding: 14px 4px; text-align: center; background: white; border-bottom: 1px solid #f0f0f0;"></th>
                        ${daysOfWeek.map((day, i) => {
                            const isToday = weekDates[i].toDateString() === today.toDateString();
                            return `
                            <th style="padding: 12px 4px; text-align: center; background: white; border-bottom: 1px solid #f0f0f0;">
                                <div style="font-size: 0.7rem; font-weight: 600; color: ${isToday ? '#f00078' : '#86868b'}; text-transform: uppercase; letter-spacing: 0.05em; margin-bottom: 4px;">${daysLabels[day]}</div>
                                <div style="font-size: 1.25rem; font-weight: 700; color: ${isToday ? 'white' : '#1d1d1f'}; width: 34px; height: 34px; line-height: 34px; margin: 0 auto; border-radius: 50%; ${isToday ? 'background: #f00078;' : ''}">${weekDates[i].getDate()}</div>
                            </th>`;
                        }).join('')}
                    </tr>
                </thead>
                <tbody>
    `;
    
    timeSlots.forEach((slot, slotIdx) => {
        html += `<tr>`;
        html += `<td style="padding: 8px 4px; text-align: center; font-size: 0.78rem; font-weight: 600; color: #86868b; vertical-align: middle; border-bottom: 1px solid #f5f5f5;">
            <div>${slot.label}</div>
            <div style="font-size: 0.62rem; font-weight: 400; color: #b0b0b5;">${slot.end}</div>
        </td>`;
        
        daysOfWeek.forEach((dayName, dayIdx) => {
            const availableStudents = weekAvailabilities.filter(avail => {
                const slots = parseAvailabilitySlots(avail);
                if (!slots || !slots[dayName]) return false;
                return slots[dayName].includes(slot.value);
            });
            
            const dateStr = weekDates[dayIdx].toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
            const creneauStr = `${slot.label} - ${slot.end}`;
            
            html += `<td style="padding: 4px; vertical-align: top; border-bottom: 1px solid #f5f5f5; border-left: 1px solid #f5f5f5;">`;
            
            if (availableStudents.length > 0) {
                availableStudents.forEach(student => {
                    const escapedEmail = escapeHtml(JSON.stringify(student.user_email || ""));
                    const initials = (student.user_name || '').split(' ').map(n => n[0]).join('').toUpperCase();
                    const studentColor = desistementColor(student);
                    html += `
                        <div onclick="showDesistementStudentModal(${escapedEmail}, ${escapeHtml(JSON.stringify(dateStr))}, ${escapeHtml(JSON.stringify(creneauStr))})"
                             title="${studentColor.label}"
                             style="background: ${studentColor.bg}; color: white; padding: 4px 6px; border-radius: 8px; margin: 2px; font-size: 0.72rem; font-weight: 600; cursor: pointer; transition: all 0.15s ease; display: flex; align-items: center; gap: 4px; overflow: hidden;"
                             onmouseover="this.style.transform='translateY(-1px)'; this.style.boxShadow='0 3px 10px ${studentColor.shadow}';"
                             onmouseout="this.style.transform='translateY(0)'; this.style.boxShadow='none';">
                            <span style="width: 20px; height: 20px; min-width: 20px; border-radius: 50%; background: rgba(255,255,255,0.25); display: flex; align-items: center; justify-content: center; font-size: 0.58rem;">${escapeHtml(initials)}</span>
                            <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${escapeHtml(student.user_name)}</span>
                            ${isAcceleratedAvailability(student) ? '<span style="margin-left:auto;font-size:0.58rem;font-weight:800;background:rgba(255,255,255,0.22);border-radius:999px;padding:2px 5px;">30J</span>' : ''}
                        </div>
                    `;
                });
            }
            
            html += `</td>`;
        });
        
        html += `</tr>`;
    });
    
    html += `
                </tbody>
            </table>
        </div>
    `;
    
    container.innerHTML = html;
}

// Navigation par semaine du planning d?sistements
let desistementWeekOffset = 0;

window.changeDesistementWeek = async function(direction) {
    desistementWeekOffset += direction;
    if (desistementWeekOffset < 0) desistementWeekOffset = 0;
    if (desistementWeekOffset > 11) desistementWeekOffset = 11;
    
    if (!window.planningState) window.planningState = {};
    window.planningState.weekOffset = desistementWeekOffset;
    
    await loadDesistementsPlanning();
};

// Modal détaillée de l'élève (style Apple)
window.showDesistementStudentModal = async function(email, dateStr, creneauStr) {
    const cachedAvailability = (window._desistAvailabilities || []).find((item) => (
        String(item.user_email || '').toLowerCase() === String(email || '').toLowerCase()
    ));

    let studentData = cachedAvailability?._profile || null;
    let availData = cachedAvailability || null;

    if (!studentData && window.supabaseClient) {
        try {
            const { data } = await window.supabaseClient
                .from('users')
                .select('prenom, nom, email, telephone, forfait, hours_completed, hours_goal, lesson_unit_minutes')
                .eq('email', email)
                .maybeSingle();
            studentData = data;
        } catch (e) {
            console.error('Erreur récupération élève:', e);
        }
    }
    
    if (!availData && window.supabaseClient) {
        try {
            const { data } = await window.supabaseClient
                .from('student_availability')
                .select('user_name, user_phone')
                .eq('user_email', email)
                .maybeSingle();
            availData = data;
        } catch (e) {}
    }
    
    const prenom = studentData?.prenom || availData?.user_name?.split(' ')[0] || '-';
    const nom = studentData?.nom || availData?.user_name?.split(' ').slice(1).join(' ') || '-';
    const telephone = studentData?.telephone || availData?.user_phone || '-';
    const forfait = studentData?.forfait || '-';
    const hoursCompleted = studentData?.hours_completed || 0;
    const hoursGoal = studentData?.hours_goal || 0;
    const balanceText = `${formatStudentBalance(studentData, hoursCompleted)} / ${formatStudentBalance(studentData, hoursGoal)}`;
    const initials = `${prenom[0] || ''}${nom[0] || ''}`.toUpperCase();
    
    // Supprimer modal existante
    const existing = document.getElementById('desistementModal');
    if (existing) existing.remove();
    
    const modalHTML = `
        <div id="desistementModal" style="position: fixed; inset: 0; z-index: 10000; display: flex; align-items: center; justify-content: center; background: rgba(0,0,0,0.4); backdrop-filter: blur(8px); -webkit-backdrop-filter: blur(8px); animation: fadeIn 0.2s ease;" onclick="if(event.target===this) this.remove()">
            <div style="background: white; border-radius: 20px; width: 420px; max-width: 92vw; box-shadow: 0 24px 80px rgba(0,0,0,0.2); overflow: hidden; animation: slideUp 0.3s ease;">
                
                <!-- Header -->
                <div style="padding: 24px 24px 16px; display: flex; align-items: center; justify-content: space-between;">
                    <div style="display: flex; align-items: center; gap: 12px;">
                        <div style="width: 44px; height: 44px; border-radius: 50%; background: linear-gradient(135deg, #34c759, #30b350); color: white; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 1rem;">${escapeHtml(initials)}</div>
                        <h3 style="font-size: 1.15rem; font-weight: 700; color: #1d1d1f; margin: 0;">Détails de l'élève</h3>
                    </div>
                    <button onclick="document.getElementById('desistementModal').remove()" style="width: 32px; height: 32px; border-radius: 50%; border: none; background: #f5f5f7; cursor: pointer; display: flex; align-items: center; justify-content: center; color: #86868b; transition: all 0.15s;" onmouseover="this.style.background='#e8e8ed'" onmouseout="this.style.background='#f5f5f7'">
                        <i class="fas fa-times" style="font-size: 0.85rem;"></i>
                    </button>
                </div>
                
                <!-- Créneau -->
                <div style="margin: 0 24px; padding: 12px 16px; background: #fff8e1; border-radius: 12px; display: flex; align-items: center; gap: 10px;">
                    <i class="fas fa-calendar" style="color: #f5a623; font-size: 1rem;"></i>
                    <div>
                        <div style="font-weight: 700; color: #1d1d1f; font-size: 0.9rem;">CRÉNEAU</div>
                        <div style="color: #0071e3; font-weight: 600; font-size: 0.85rem;">${dateStr} - ${creneauStr}</div>
                    </div>
                </div>
                
                <!-- Infos -->
                <div style="padding: 20px 24px;">
                    <div style="display: flex; justify-content: space-between; padding: 14px 0; border-bottom: 1px solid #f0f0f0;">
                        <span style="font-weight: 600; color: #86868b; font-size: 0.9rem;">PRÉNOM</span>
                        <span style="font-weight: 700; color: #1d1d1f; font-size: 0.9rem;">${escapeHtml(prenom.toUpperCase())}</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; padding: 14px 0; border-bottom: 1px solid #f0f0f0;">
                        <span style="font-weight: 600; color: #86868b; font-size: 0.9rem;">NOM</span>
                        <span style="font-weight: 700; color: #1d1d1f; font-size: 0.9rem;">${escapeHtml(nom.toUpperCase())}</span>
                    </div>
                    <div style="display: flex; justify-content: space-between; padding: 14px 0; border-bottom: 1px solid #f0f0f0;">
                        <span style="font-weight: 600; color: #86868b; font-size: 0.9rem;">TÉLÉPHONE</span>
                        <a href="${safePhoneHref(telephone)}" style="font-weight: 700; color: #0071e3; text-decoration: none; font-size: 0.9rem;">${escapeHtml(telephone)}</a>
                    </div>
                    <div style="display: flex; justify-content: space-between; padding: 14px 0; border-bottom: 1px solid #f0f0f0;">
                        <span style="font-weight: 600; color: #86868b; font-size: 0.9rem;">EMAIL</span>
                        <a href="${escapeHtml("mailto:" + encodeURIComponent(email))}" style="font-weight: 700; color: #0071e3; text-decoration: none; font-size: 0.9rem;">${escapeHtml(email)}</a>
                    </div>
                    
                    <!-- Forfait -->
                    <div style="margin-top: 16px; padding: 12px 16px; background: #fff8e1; border-radius: 12px; display: flex; justify-content: space-between; align-items: center;">
                        <span style="font-weight: 700; color: #1d1d1f; font-size: 0.9rem;"><i class="fas fa-box" style="color: #f5a623; margin-right: 6px;"></i> FORFAIT</span>
                        <span style="font-weight: 600; color: #1d1d1f; font-size: 0.9rem;">${forfait}</span>
                    </div>
                    
                    <!-- Heures -->
                    <div style="margin-top: 8px; padding: 12px 16px; background: #e8f5e9; border-radius: 12px; display: flex; justify-content: space-between; align-items: center;">
                        <span style="font-weight: 700; color: #1d1d1f; font-size: 0.9rem;"><i class="fas fa-clock" style="color: #34c759; margin-right: 6px;"></i> HEURES DE CONDUITE</span>
                        <span style="font-weight: 600; color: #1d1d1f; font-size: 0.9rem;">${balanceText}</span>
                    </div>
                </div>
                
                <!-- Actions -->
                <div style="padding: 0 24px 24px; display: flex; gap: 8px;">
                    ${telephone && telephone !== '-' ? `
                        <a href="${safePhoneHref(telephone)}" style="flex: 1; padding: 14px; border-radius: 14px; background: #34c759; color: white; text-decoration: none; text-align: center; font-weight: 700; font-size: 0.95rem; transition: all 0.15s;" onmouseover="this.style.transform='scale(1.02)'" onmouseout="this.style.transform='scale(1)'">
                            <i class="fas fa-phone"></i> Appeler
                        </a>
                    ` : ''}
                    <a href="${escapeHtml("mailto:" + encodeURIComponent(email))}" style="flex: 1; padding: 14px; border-radius: 14px; background: #0071e3; color: white; text-decoration: none; text-align: center; font-weight: 700; font-size: 0.95rem; transition: all 0.15s;" onmouseover="this.style.transform='scale(1.02)'" onmouseout="this.style.transform='scale(1)'">
                        <i class="fas fa-envelope"></i> Email
                    </a>
                </div>
            </div>
        </div>
        <style>
            @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
            @keyframes slideUp { from { transform: translateY(20px); opacity: 0; } to { transform: translateY(0); opacity: 1; } }
        </style>
    `;
    
    document.body.insertAdjacentHTML('beforeend', modalHTML);
};

