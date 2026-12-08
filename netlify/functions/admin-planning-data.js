const { assertSessionActive, getBearerToken, getSupabaseAdmin, verifySession } = require('./_lib/auth');
const { handleOptions, response } = require('./_lib/http');
const { findExamSlotConflict } = require('./_lib/exam-slot-conflict');
const { parseIsoDate } = require('./_lib/booking-date');
const { Buffer } = require('node:buffer');
const { parseStorageReference, signedDocumentRead } = require('./_lib/student-document-storage');
const { isLessonBirthday } = require('./_lib/lesson-birthday');
const { planningSlotWithReservations } = require('./_lib/planning-booking-state');
const { readPlanningVehicles } = require('./_lib/planning-vehicles');
const { isRetiredInstructor } = require('./_lib/instructor-visibility');
const { annotateLessonAttendance } = require('./_lib/lesson-attendance');
const { assertPlanningAccess } = require('./_lib/staff-access');
const { installmentSuspendedStudents, isPaymentSuspendedLesson } = require('./_lib/student-payment-gate');
const { confirmedStudentProfile } = require('./_lib/confirmed-student-profile');
const { professionalPaidCourses } = require('./_lib/lesson-contracts');

function secretaryProfile(details) {
    const pick=(row,keys)=>row?Object.fromEntries(keys.filter(key=>Object.hasOwn(row,key)).map(key=>[key,row[key]])):null;
    return {student:pick(details.student,['id','prenom','nom','email','telephone','forfait','hours_goal','hours_completed_initial','lesson_unit_minutes','active_lesson_contract_id','transmission_type','notes_admin','lesson_format_needs_review']),
        reservations:(details.reservations||[]).map(row=>({...pick(row,['id','status','slot_id','lesson_contract_id','lesson_unit_minutes','attendance_status','counts_toward_balance','payment_suspended']),attendance:pick(row.attendance,['status','marked_at','updated_at']),slots:pick(row.slots,['id','start_at','end_at','instructor'])})),
        cancellations:(details.cancellations||[]).map(row=>pick(row,['id','status']))};
}

function sanitizeText(value, max = 200) {
    return String(value || '').trim().slice(0, max);
}

function normalize(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

function parseDate(value, fallback) {
    const date = new Date(value || fallback);
    return Number.isNaN(date.getTime()) ? new Date(fallback) : date;
}

function clampWeekRange(start, end) {
    const maxSpanMs = 1000 * 60 * 60 * 24 * 10;
    if (end.getTime() <= start.getTime()) {
        const next = new Date(start);
        next.setDate(next.getDate() + 7);
        return next;
    }
    if (end.getTime() - start.getTime() > maxSpanMs) {
        const next = new Date(start);
        next.setTime(start.getTime() + maxSpanMs);
        return next;
    }
    return end;
}

async function fetchAll(buildQuery, maxRows = 10000) {
    const pageSize = 1000;
    const rows = [];
    for (let from = 0; from < maxRows; from += pageSize) {
        const to = Math.min(from + pageSize, maxRows) - 1;
        const { data, error } = await buildQuery().range(from, to);
        if (error) throw error;
        rows.push(...(data || []));
        if (!data || data.length < to - from + 1) break;
    }
    return rows;
}

function firstReservation(slot) {
    return Array.isArray(slot.reservations) ? slot.reservations[0] : slot.reservations;
}

async function loadSearchStudents(supabase, query, options = {}) {
    const includeAll = Boolean(options.includeAll);
    const q = normalize(query);
    if (q.length < 2 && !includeAll) return [];

    // Keep the search index lightweight: document payloads can contain several
    // base64 files and are loaded only when the admin opens a student record.
    const [users, notifications] = await Promise.all([
        fetchAll(() => supabase
            .from('users')
            .select('id,email,prenom,nom,telephone,transmission_type,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes,active_lesson_contract_id,account_deleted_at')
            .order('nom', { ascending: true }), 3000),
        loadSearchNotifications(supabase)
    ]);

    const studentsByEmail = new Map();
    const removedEmails = new Set(users.filter(user => user.account_deleted_at).map(user => String(user.email || '').toLowerCase()));

    users.forEach((user) => {
        const email = String(user.email || '').toLowerCase();
        if (!email || removedEmails.has(email)) return;
        const haystack = normalize([
            user.prenom,
            user.nom,
            user.email,
            user.telephone
        ].join(' '));
        if (!includeAll && !haystack.includes(q)) return;
        studentsByEmail.set(email, {
            ...user,
            lesson_format_needs_review: lessonFormatNeedsReview(user),
            lesson_unit_minutes: inferLessonUnitMinutes(user),
            _pending: false
        });
    });

    notifications.forEach((notification) => {
        const email = String(notification.user_email || '').toLowerCase();
        if (!email || removedEmails.has(email) || studentsByEmail.has(email)) return;
        const haystack = normalize([
            notification.user_prenom,
            notification.user_nom,
            notification.user_name,
            notification.user_email,
            notification.user_telephone
        ].join(' '));
        if (!includeAll && !haystack.includes(q)) return;
        const parts = String(notification.user_name || '').split(/\s+/).filter(Boolean);
        studentsByEmail.set(email, {
            email: notification.user_email,
            prenom: notification.user_prenom || parts[0] || '',
            nom: notification.user_nom || parts.slice(1).join(' ') || '',
            telephone: notification.user_telephone || '',
            transmission_type: notification.transmission_type || null,
            forfait: notification.pack || '',
            hours_goal: notification.hours_purchased || 0,
            lesson_unit_minutes: inferLessonUnitMinutes(notification),
            status: notification.status,
            _pending: true
        });
    });

    return Array.from(studentsByEmail.values()).slice(0, includeAll ? 5000 : 30);
}

async function loadSearchNotifications(supabase) {
    try {
        return await fetchAll(() => supabase
            .from('inscription_notifications')
            .select('user_email,user_prenom,user_nom,user_telephone,user_name,transmission_type,status,created_at,lesson_unit_minutes,pack,hours_purchased')
            .order('created_at', { ascending: false }), 3000);
    } catch (error) {
        const message = String(error?.message || error?.details || '');
        const missingLessonUnit = error?.code === '42703' || error?.code === 'PGRST204' || /lesson_unit_minutes|schema cache|column/i.test(message);
        if (!missingLessonUnit) throw error;

        const notifications = await fetchAll(() => supabase
            .from('inscription_notifications')
            .select('user_email,user_prenom,user_nom,user_telephone,user_name,transmission_type,status,created_at,pack,hours_purchased')
            .order('created_at', { ascending: false }), 3000);
        return notifications.map((notification) => ({
            ...notification,
            lesson_unit_minutes: inferLessonUnitMinutes(notification)
        }));
    }
}

function notificationHasDocuments(notification) {
    if (!notification) return false;
    if (Number(notification.documents_count || 0) > 0) return true;
    if (!notification.documents) return false;
    if (typeof notification.documents === 'string') return notification.documents.trim().length > 2;
    return typeof notification.documents === 'object' && !Array.isArray(notification.documents) && Object.keys(notification.documents).length > 0;
}

const { NOTIFICATION_START } = require('./_lib/notification-start');

async function loadDocumentReviews(supabase) {
    // Aggregate next to the files: never download every student's base64 attachments.
    const { data, error } = await supabase.rpc('admin_document_review_queue', { p_since: NOTIFICATION_START });
    if (error) throw error;
    return (data || []).sort((a, b) => new Date(b.last_uploaded_at || 0) - new Date(a.last_uploaded_at || 0));
}

const PROFILE_USER_FIELDS = 'id,email,prenom,nom,telephone,date_nais,adresse,code_postal,ville,numero_neph,forfait,hours_goal,hours_completed_initial,lesson_unit_minutes,active_lesson_contract_id,transmission_type,notes_admin,created_at,account_deleted_at';
const PROFILE_NOTIFICATION_FIELDS = 'id,created_at,user_email,user_name,user_prenom,user_nom,user_telephone,user_date_naissance,user_adresse,user_code_postal,user_ville,numero_neph,pack,pack_label,hours_purchased,transmission_type,payment_method,amount_paid,documents_count,parent_prenom,parent_nom,permis_invalide,is_heberge,notes_admin,status,lesson_unit_minutes';

async function loadNotificationsForEmail(supabase, email, { includeDocuments = true, explicitFields = false } = {}) {
    try {
        return await fetchAll(() => supabase
            .from('inscription_notifications')
            .select(includeDocuments ? explicitFields ? PROFILE_NOTIFICATION_FIELDS + ',documents' : '*' : PROFILE_NOTIFICATION_FIELDS)
            .ilike('user_email', email.replace(/[\\%_]/g, '\\$&'))
            .order('created_at', { ascending: false }), 20);
    } catch (error) {
        const missingTable = error.code === '42P01' || error.code === 'PGRST205';
        if (missingTable) return [];
        throw error;
    }
}

function notificationToStudent(notification, fallbackEmail) {
    if (!notification) return null;
    const parts = String(notification.user_name || '').trim().split(/\s+/).filter(Boolean);
    return {
        email: notification.user_email || fallbackEmail,
        prenom: notification.user_prenom || parts[0] || '',
        nom: notification.user_nom || parts.slice(1).join(' ') || '',
        telephone: notification.user_telephone || '',
        genre: notification.genre || '',
        date_nais: notification.user_date_naissance || null,
        adresse: notification.user_adresse || '',
        code_postal: notification.user_code_postal || '',
        ville: notification.user_ville || '',
        numero_neph: notification.numero_neph || '',
        forfait: notification.pack_label || notification.pack || '',
        pack: notification.pack || '',
        pack_label: notification.pack_label || '',
        hours_goal: Number(notification.hours_purchased || 0),
        hours_completed_initial: Number(notification.hours_completed_initial || 0),
        lesson_unit_minutes: inferLessonUnitMinutes(notification),
        transmission_type: notification.transmission_type || '',
        notes_admin: notification.notes_admin || '',
        documents: notification.documents || null,
        documents_count: Number(notification.documents_count || 0),
        created_at: notification.created_at || null,
        _pending: notification.status === 'pending'
    };
}

async function loadStudentDetails(supabase, email, { purpose = 'legacy' } = {}) {
    const normalizedEmail = sanitizeText(email, 320).toLowerCase();
    if (!normalizedEmail) {
        const error = new Error('EMAIL_REQUIRED');
        error.statusCode = 400;
        throw error;
    }

    const includeDocuments = purpose !== 'profile';
    const emailPattern = normalizedEmail.replace(/[\\%_]/g, '\\$&');
    const loadCancellations = async () => {
        try {
            return await fetchAll(() => supabase.from('cancellation_requests')
                .select('id,status').ilike('user_email', emailPattern), 3000);
        } catch (error) {
            if (error.code !== '42P01' && error.code !== 'PGRST205') throw error;
            return [];
        }
    };
    const [studentResult, notifications, reservations, cancellations, paymentHolds] = await Promise.all([
        supabase.from('users')
            .select(includeDocuments ? '*' : PROFILE_USER_FIELDS)
            .ilike('email', emailPattern).maybeSingle(),
        loadNotificationsForEmail(supabase, normalizedEmail, { includeDocuments }),
        fetchAll(() => supabase.from('reservations')
            .select(includeDocuments ? '*, slots(*)' : 'id,email,status,slot_id,lesson_contract_id,lesson_unit_minutes,slots(id,start_at,end_at,instructor)')
            .ilike('email', emailPattern).order('created_at', { ascending: false }), 3000),
        loadCancellations(),
        installmentSuspendedStudents(supabase, [normalizedEmail])
    ]);
    const { data: student, error: studentError } = studentResult;
    if (studentError) throw studentError;
    if (student?.account_deleted_at) throw Object.assign(new Error('STUDENT_NOT_FOUND'), { statusCode: 404 });
    const notification = notifications.find(notificationHasDocuments) || notifications[0] || null;
    const fallbackStudent = notificationToStudent(notification, normalizedEmail);
    const mergedStudent = student
        ? {
            ...fallbackStudent,
            ...student,
            documents: student.documents || fallbackStudent?.documents || null,
            documents_count: Number(student.documents_count || fallbackStudent?.documents_count || 0),
            lesson_format_needs_review: lessonFormatNeedsReview(student),
            lesson_unit_minutes: inferLessonUnitMinutes(student)
        }
        : fallbackStudent;

    return { student: mergedStudent, notification, notifications,
        confirmed_profile: purpose === 'profile' ? confirmedStudentProfile(student, notifications, normalizedEmail) : undefined,
        reservations: (await annotateLessonAttendance(supabase,reservations,{includeActor:true})).map(row => ({
            ...row,
            counts_toward_balance: (row.lesson_contract_id || null) === (student?.active_lesson_contract_id || null),
            ...(isPaymentSuspendedLesson(paymentHolds, normalizedEmail, row.slots?.start_at, row.status) ? { payment_suspended: true } : {})
        })), cancellations };
}

async function loadStudentDocumentDetails(supabase, email) {
    const normalizedEmail = sanitizeText(email, 320).toLowerCase();
    if (!normalizedEmail) throw Object.assign(new Error('EMAIL_REQUIRED'), { statusCode: 400 });
    const [studentResult, notifications] = await Promise.all([
        supabase.from('users').select(PROFILE_USER_FIELDS + ',documents')
            .ilike('email', normalizedEmail.replace(/[\\%_]/g, '\\$&')).maybeSingle(),
        loadNotificationsForEmail(supabase, normalizedEmail, { explicitFields: true })
    ]);
    if (studentResult.error) throw studentResult.error;
    const notification = notifications.find(notificationHasDocuments) || notifications[0] || null;
    const fallback = notificationToStudent(notification, normalizedEmail);
    const hasDocumentMap = value => {
        if (typeof value === 'string') {
            try { value = JSON.parse(value); } catch { return false; }
        }
        return value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0;
    };
    const userDocuments = studentResult.data?.documents;
    const documents = hasDocumentMap(userDocuments) ? userDocuments : fallback?.documents || userDocuments || null;
    const student = studentResult.data ? {
        ...fallback, ...studentResult.data,
        documents,
        documents_count: Number(studentResult.data.documents_count || fallback?.documents_count || 0)
    } : fallback;
    // The reader needs one merged document map, not the same base64 files again
    // in the selected registration and every historical registration.
    const metadata = row => {
        const { documents, ...rest } = row || {};
        return rest;
    };
    return {
        student,
        notification: notification ? metadata(notification) : null,
        notifications: notifications.map(metadata),
        document_source: hasDocumentMap(userDocuments) ? 'user' : 'notification',
        document_notification_id: notification?.id || null
    };
}

function parseDocumentMap(value) {
    if (typeof value === 'string') {
        try { value = JSON.parse(value); } catch { return {}; }
    }
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
}

function documentMetadata(document = {}, source, notificationId) {
    return {
        name: sanitizeText(document.name, 180),
        type: sanitizeText(document.type, 100),
        status: sanitizeText(document.status, 40),
        admin_comment: sanitizeText(document.admin_comment, 800),
        reviewed_at: sanitizeText(document.reviewed_at, 80),
        uploaded_at: sanitizeText(document.uploaded_at, 80),
        size_bytes: Number.isInteger(Number(document.size_bytes)) && Number(document.size_bytes)>0 ? Number(document.size_bytes) : null,
        has_file: typeof document.data === 'string' && document.data.length > 0,
        data_length_chars: typeof document.data === 'string' ? document.data.length : 0,
        document_revision: typeof document.data === 'string' ? require('node:crypto').createHash('md5').update(document.data).digest('hex') : '',
        source,
        notification_id: source === 'notification' ? notificationId : null
    };
}

async function loadStudentDocumentIndex(supabase, email) {
    const details = await loadStudentDocumentDetails(supabase, email);
    const documents = {};
    for (const [key, document] of Object.entries(parseDocumentMap(details.student?.documents))) {
        if (!/^[a-zA-Z0-9_-]{1,60}$/.test(key) || !document || typeof document !== 'object' || Array.isArray(document)) continue;
        documents[key] = documentMetadata(document, details.document_source, details.document_notification_id);
    }
    return {
        ...details,
        student: details.student ? { ...details.student, documents } : null,
        documents
    };
}

async function loadStudentDocument(supabase, email, params) {
    const normalizedEmail = sanitizeText(email, 320).toLowerCase();
    if (!normalizedEmail) throw Object.assign(new Error('EMAIL_REQUIRED'), { statusCode: 400 });
    const key = String(params.document_key || '');
    const source = String(params.document_source || '');
    const notificationId = String(params.notification_id || '');
    if (!/^[a-zA-Z0-9_-]{1,60}$/.test(key) || !['user', 'notification'].includes(source)
        || (source === 'notification' && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(notificationId))
        || (source === 'user' && notificationId)) {
        throw Object.assign(new Error('INVALID_DOCUMENT_REQUEST'), { statusCode: 400 });
    }
    const table = source === 'user' ? 'users' : 'inscription_notifications';
    const emailColumn = source === 'user' ? 'email' : 'user_email';
    const query = fields => {
        let result = supabase.from(table).select(fields)
            .ilike(emailColumn, normalizedEmail.replace(/[\\%_]/g, '\\$&'));
        if (source === 'notification') result = result.eq('id', notificationId);
        return result.maybeSingle();
    };
    // Validated JSON key: PostgREST projects this file, not the other files.
    const result = await query('document:documents->' + key);
    if (result.error) throw result.error;
    let document = result.data?.document;
    if (!document && result.data) {
        // Some historical jsonb values contain a JSON string, rather than an
        // object. Retain access without rewriting that historical storage.
        const legacy = await query('documents');
        if (legacy.error) throw legacy.error;
        document = parseDocumentMap(legacy.data?.documents)[key];
    }
    if (!document || typeof document !== 'object' || Array.isArray(document) || typeof document.data !== 'string' || !document.data) {
        throw Object.assign(new Error('DOCUMENT_NOT_FOUND'), { statusCode: 404 });
    }
    if (parseStorageReference(document.data)) {
        return {document:documentMetadata(document,source,notificationId),document_key:key,source,
            download_url:await signedDocumentRead(supabase,document)};
    }
    if (!/^data:(?:image\/(?:png|jpeg|jpg|webp)|application\/pdf);base64,[a-zA-Z0-9+/=\r\n]+$/i.test(document.data)) {
        throw Object.assign(new Error('DOCUMENT_INVALID_FILE'), { statusCode: 422 });
    }
    const payload = {
        document: { ...documentMetadata(document, source, notificationId), data: document.data },
        document_key: key,
        source
    };
    // Keep a margin below Netlify's buffered response limit. Do not issue a
    // truncated file, change stored data, or let an oversized JSON become HTTP 500.
    if (Buffer.byteLength(JSON.stringify(payload), 'utf8') > 5_500_000) {
        throw Object.assign(new Error('DOCUMENT_TOO_LARGE'), { statusCode: 413 });
    }
    return payload;
}

async function loadStudentBookingDetails(supabase, email) {
    const normalizedEmail = sanitizeText(email, 320).toLowerCase();
    if (!normalizedEmail) throw Object.assign(new Error('EMAIL_REQUIRED'), { statusCode: 400 });
    const emailPattern = normalizedEmail.replace(/[\\%_]/g, '\\$&');
    // Booking does not need identity documents, passwords or repeated registration attachments.
    const { data: student, error } = await supabase.from('users')
        .select('id,email,prenom,nom,telephone,forfait,hours_goal,hours_completed_initial,transmission_type,lesson_unit_minutes,active_lesson_contract_id')
        .ilike('email', emailPattern).maybeSingle();
    if (error) throw error;
    if (!student) return { student: null, reservations: [] };
    const [reservations, paidCourses] = await Promise.all([
        fetchAll(() => supabase.from('reservations')
            .select('id,slot_id,email,status,lesson_contract_id,lesson_unit_minutes,slots(id,start_at,end_at,instructor)')
            .ilike('email', emailPattern).order('created_at', { ascending: false }), 10000),
        professionalPaidCourses(supabase, student.active_lesson_contract_id)
    ]);
    return {
        student: { ...student,
            ...(paidCourses === null ? {} : { professional_paid_courses: paidCourses }),
            lesson_format_needs_review: lessonFormatNeedsReview(student),
            lesson_unit_minutes: inferLessonUnitMinutes(student) },
        reservations: (await annotateLessonAttendance(supabase,reservations,{includeActor:true})).map(row => ({ ...row,
            counts_toward_balance: (row.lesson_contract_id || null) === (student.active_lesson_contract_id || null) }))
    };
}

async function loadInstructors(supabase) {
    const { withInstructorColumns } = require('./_lib/instructor-profile-columns');
    const profiles = await withInstructorColumns(fields => fetchAll(() => supabase
            .from('instructors')
            .select(fields)
            .eq('is_active', true)
            .order('prenom', { ascending: true }), 3000),
        'id,prenom,nom,email,telephone,specialites,is_active,visible_to_students,gender,extra_ten_minute_breaks,no_automatic_breaks,break_schedule_history,preferred_automatic_vehicle_id'.split(','),
        ['extra_ten_minute_breaks', 'no_automatic_breaks', 'break_schedule_history', 'preferred_automatic_vehicle_id']);
    const activeProfiles = profiles.filter((profile) => !isRetiredInstructor(profile.prenom));
    const knownNames = new Set(activeProfiles.map((profile) => String(profile.prenom || '').trim().toLocaleLowerCase('fr-FR')));
    const operationalFallbacks = ['Nail'];
    operationalFallbacks.forEach((prenom) => {
        if (knownNames.has(prenom.toLocaleLowerCase('fr-FR'))) return;
        activeProfiles.push({
            id: null,
            prenom,
            nom: '',
            email: '',
            telephone: '',
            specialites: [],
            is_active: true,
            visible_to_students: true,
            gender: prenom === 'Nail' ? 'female' : 'male',
            planning_only: true
        });
    });
    return activeProfiles.sort((left, right) => String(left.prenom || '').localeCompare(String(right.prenom || ''), 'fr'));
}

async function loadUsersForEmails(supabase, emails) {
    try {
        return await fetchAll(() => supabase
            .from('users')
            .select('email,forfait,hours_goal,hours_completed_initial,telephone,transmission_type,nom,prenom,date_nais,lesson_unit_minutes,active_lesson_contract_id')
            .in('email', emails), 3000);
    } catch (error) {
        const message = String(error?.message || error?.details || '');
        const missingLessonUnit = error?.code === '42703' || error?.code === 'PGRST204' || /lesson_unit_minutes|schema cache|column/i.test(message);
        if (!missingLessonUnit) throw error;

        const users = await fetchAll(() => supabase
            .from('users')
            .select('email,forfait,hours_goal,telephone,transmission_type,nom,prenom,date_nais')
            .in('email', emails), 3000);
        return users.map((user) => ({
            ...user,
            lesson_unit_minutes: inferLessonUnitMinutes(user)
        }));
    }
}

function isCourseBasedPack(value) {
    return String(value || '').toLowerCase().trim().startsWith('tarif-');
}

function lessonFormatNeedsReview(record) {
    return isCourseBasedPack(record?.forfait || record?.pack)
        && ![45, 120].includes(Number(record?.lesson_unit_minutes));
}

function inferLessonUnitMinutes(record) {
    const explicit = Number(record?.lesson_unit_minutes || 0);
    if (explicit === 45 || explicit === 120) return explicit;
    return isCourseBasedPack(record?.forfait || record?.pack) ? 45 : 120;
}

const EXAM_NOTES_PREFIX = 'PERMIS_JSON::';

function candidateEmail(value) {
    return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function examCandidateEmails(notes) {
    const text = String(notes || '').trim();
    if (!text.startsWith(EXAM_NOTES_PREFIX)) return [];
    try {
        const { candidates } = JSON.parse(text.slice(EXAM_NOTES_PREFIX.length)) || {};
        if (!Array.isArray(candidates)) return [];
        return [...new Set(candidates.map(candidate => candidateEmail(candidate?.email)).filter(Boolean))];
    } catch {
        return [];
    }
}

async function loadExamLessonOverlaps(supabase, slots) {
    const exams = slots.filter(slot => slot.status === 'permis').map(slot => ({
        id: slot.id, start: Date.parse(slot.start_at), end: Date.parse(slot.end_at), emails: examCandidateEmails(slot.notes)
    })).filter(exam => exam.emails.length && exam.start < exam.end);
    const overlaps = new Map();
    if (!exams.length) return overlaps;

    // The time bounds span the displayed exams. An instructor filter would
    // miss courses given by a colleague, including those across a day boundary.
    const earliestStart = new Date(Math.min(...exams.map(exam => exam.start))).toISOString();
    const latestEnd = new Date(Math.max(...exams.map(exam => exam.end))).toISOString();
    const candidateEmails = new Set(exams.flatMap(exam => exam.emails));
    const reservations = await fetchAll(() => supabase.from('reservations')
        .select('email,status,slots!inner(start_at,end_at,status)')
        .lt('slots.start_at', latestEnd).gt('slots.end_at', earliestStart).order('id'));

    const lessonsByEmail = new Map();
    for (const reservation of reservations) {
        const email = candidateEmail(reservation.email);
        const lesson = reservation.slots;
        if (!candidateEmails.has(email) || !lesson) continue;
        if (!['upcoming', 'booked', 'pending', 'done', 'completed'].includes(normalize(reservation.status || 'upcoming'))
            || ['permis', 'indisponible', 'cancelled', 'canceled'].includes(normalize(lesson.status))) continue;
        const start = Date.parse(lesson.start_at);
        const end = Date.parse(lesson.end_at);
        if (!(start < end)) continue;
        if (!lessonsByEmail.has(email)) lessonsByEmail.set(email, []);
        lessonsByEmail.get(email).push({ start, end });
    }

    for (const exam of exams) {
        overlaps.set(exam.id, exam.emails.filter(email => lessonsByEmail.get(email)
            ?.some(lesson => lesson.start < exam.end && lesson.end > exam.start)));
    }
    return overlaps;
}

async function loadBookingSlotConflict(supabase, instructor, start, end) {
    const [profiles, slots] = await Promise.all([
        supabase.from('instructors').select('id,prenom,nom').order('id').limit(300),
        supabase.from('slots').select('status,instructor,instructor_id,notes')
            .in('status', ['indisponible', 'booked', 'done', 'completed'])
            .lt('start_at', end.toISOString()).gt('end_at', start.toISOString()).limit(500)
    ]);
    if (profiles.error) throw profiles.error;
    if (slots.error) throw slots.error;

    const name = normalize(instructor);
    const profileNames = profile => [normalize(profile.prenom), normalize(`${profile.prenom || ''} ${profile.nom || ''}`)];
    const profile = (profiles.data || []).find(candidate => profileNames(candidate).includes(name));
    const names = profile ? profileNames(profile) : [name];
    const conflicts = (slots.data || []).filter(slot =>
        (profile && slot.instructor_id) ? slot.instructor_id === profile.id : names.includes(normalize(slot.instructor)));

    const blocked = conflicts.find(slot => slot.status === 'indisponible');
    if (blocked) {
        const detail = /^INDISPONIBLE - (.+)/i.exec(blocked.notes || '')?.[1];
        return { reason: 'INSTRUCTOR_BLOCKED', detail: sanitizeText(detail, 200) };
    }
    // Exams have their own scheduling rules and remain subject to the atomic booking checks.
    return conflicts.length ? { reason: 'INSTRUCTOR_BOOKED' } : null;
}

async function loadBookedSlots(supabase, params, { showExamLessonOverlaps = false } = {}) {
    const instructor = sanitizeText(params?.instructor, 120);
    if (!instructor) {
        const error = new Error('INSTRUCTOR_REQUIRED');
        error.statusCode = 400;
        throw error;
    }

    const now = new Date();
    const defaultStart = new Date(now);
    defaultStart.setDate(defaultStart.getDate() - defaultStart.getDay() + 1);
    defaultStart.setHours(0, 0, 0, 0);
    const defaultEnd = new Date(defaultStart);
    defaultEnd.setDate(defaultEnd.getDate() + 7);

    const start = parseDate(params?.start, defaultStart.toISOString());
    const end = clampWeekRange(start, parseDate(params?.end, defaultEnd.toISOString()));
    end.setHours(23, 59, 59, 999);

    const slots = await fetchAll(() => supabase
        .from('slots')
        .select('id,start_at,end_at,status,instructor,notes')
        .eq('instructor', instructor)
        .gte('start_at', start.toISOString())
        .lte('start_at', end.toISOString())
        .order('start_at', { ascending: true }), 3000);

    const slotIds = slots.map((slot) => slot.id).filter(Boolean);
    let reservations = [];
    if (slotIds.length) {
        reservations = await fetchAll(() => supabase
            .from('reservations')
            .select('id,slot_id,first_name,last_name,phone,email,status')
            .in('slot_id', slotIds), 5000);
    }

    reservations = await annotateLessonAttendance(supabase,reservations,{includeActor:true});
    const reservationsBySlot = new Map();
    reservations.forEach((reservation) => {
        if (!reservation.slot_id) return;
        if (!reservationsBySlot.has(reservation.slot_id)) reservationsBySlot.set(reservation.slot_id, []);
        reservationsBySlot.get(reservation.slot_id).push(reservation);
    });

    const displaySlots = slots.map(slot => planningSlotWithReservations(slot, reservationsBySlot.get(slot.id) || []));
    const emails = Array.from(new Set(displaySlots.flatMap(slot => slot.reservations)
        .map((reservation) => String(reservation.email || '').toLowerCase()).filter(Boolean)));
    const packMap = new Map();
    const transmissionMap = new Map();
    const forfaitMap = new Map();
    const hoursCompletedMap = new Map();
    const hoursGoalMap = new Map();
    const contractMap = new Map();
    const initialCompletedMap = new Map();
    const lessonUnitMap = new Map();
    const phoneMap = new Map();
    const nameMap = new Map();
    const birthDates = new Map();
    let paymentHolds = new Set();

    // The overlap check is exclusive to admins and runs alongside the student reads.
    const [studentData, examLessonOverlaps] = await Promise.all([
        emails.length ? Promise.all([
            fetchAll(() => supabase
                .from('inscription_notifications')
                .select('user_email,pack,transmission_type,created_at')
                .in('user_email', emails)
                .order('created_at', { ascending: false }), 3000),
            loadUsersForEmails(supabase, emails),
            fetchAll(() => supabase
                .from('reservations')
                .select('email,status,lesson_contract_id,slots(start_at,end_at)')
                .in('email', emails)
                .in('status', ['done','completed','upcoming','booked','pending']), 5000),
            installmentSuspendedStudents(supabase, emails)
        ]) : null,
        showExamLessonOverlaps ? loadExamLessonOverlaps(supabase, displaySlots) : null
    ]);
    if (studentData) {
        const [inscriptions, users, completedReservations, suspendedStudents] = studentData;
        paymentHolds = suspendedStudents;

        inscriptions.forEach((inscription) => {
            const email = String(inscription.user_email || '').toLowerCase();
            if (!email || packMap.has(email)) return;
            packMap.set(email, inscription.pack || '');
            transmissionMap.set(email, inscription.transmission_type || null);
        });

        users.forEach((user) => {
            const email = String(user.email || '').toLowerCase();
            if (!email) return;
            forfaitMap.set(email, user.forfait || '');
            hoursGoalMap.set(email, user.hours_goal || 0);
            contractMap.set(email, user.active_lesson_contract_id || null);
            initialCompletedMap.set(email, Number(user.hours_completed_initial || 0));
            hoursCompletedMap.set(email, Number(user.hours_completed_initial || 0));
            lessonUnitMap.set(email, inferLessonUnitMinutes(user));
            phoneMap.set(email, user.telephone || '');
            birthDates.set(email, user.date_nais);
            if (user.transmission_type) transmissionMap.set(email, user.transmission_type);
            const fullName = [user.prenom, user.nom].filter(Boolean).join(' ').trim();
            if (fullName) nameMap.set(email, fullName);
        });

        completedReservations.forEach((reservation) => {
            const email = String(reservation.email || '').toLowerCase();
            if (!email || !reservation.slots?.start_at || !reservation.slots?.end_at) return;
            if ((reservation.lesson_contract_id || null) !== (contractMap.get(email) || null)) return;
            const startAt = new Date(reservation.slots.start_at);
            const endAt = new Date(reservation.slots.end_at);
            if (!['done','completed'].includes(reservation.status) && endAt > now) return;
            const hours = (endAt.getTime() - startAt.getTime()) / (1000 * 60 * 60);
            if (Number.isFinite(hours) && hours > 0) {
                const units = hours / (lessonUnitMap.get(email) === 45 ? 0.75 : 1);
                hoursCompletedMap.set(email, (hoursCompletedMap.get(email) || 0) + units);
            }
        });
    }

    const items = [];
    displaySlots.forEach((slot) => {
        const slotReservations = slot.reservations;
        const isPermis = slot.status === 'permis';
        const isIndisponible = slot.status === 'indisponible';
        const isOpening = slot.status === 'available' && String(slot.notes || '').includes('[ADMIN_OPEN]');
        if (slot.status !== 'booked' && !slotReservations.length && !isPermis && !isIndisponible && !isOpening) return;

        const reservation = firstReservation({ reservations: slotReservations });
        const email = String(reservation?.email || '').toLowerCase();
        const paymentSuspended = reservation && !isPermis && !isIndisponible
            && isPaymentSuspendedLesson(paymentHolds, email, slot.start_at, reservation.status, now.getTime());
        const fullName = nameMap.get(email) || '';
        const firstName = fullName ? fullName.split(' ')[0] : (reservation?.first_name || (email ? email.split('@')[0] : 'Réservé'));
        const lastName = fullName ? fullName.split(' ').slice(1).join(' ') : (reservation?.last_name || '');

        items.push({
            start_at: slot.start_at,
            booking: {
                start_at: slot.start_at,
                end_at: slot.end_at,
                status: slot.status,
                source_slot_status: slot.source_slot_status,
                booking_status_mismatch: slot.booking_status_mismatch,
                ...(paymentSuspended ? { payment_suspended: true } : {}),
                attendance: reservation?.attendance || null, attendance_status: reservation?.attendance_status || 'unrecorded',
                ...(slot.reopen_blocked ? { reopen_blocked: true } : {}),
                ...(isPermis && examLessonOverlaps ? { exam_lesson_overlap_emails: examLessonOverlaps.get(slot.id) || [] } : {}),
                notes: slot.notes || '',
                slot_uuid: slot.id,
                student: (isPermis || isIndisponible) ? null : {
                    reservation_id: reservation?.id || null,
                    ...(paymentSuspended ? { payment_suspended: true } : {}),
                    attendance: reservation?.attendance || null, attendance_status: reservation?.attendance_status || 'unrecorded',
                    attendance_storage_ready: reservation?.attendance_storage_ready !== false,
                    birthday_on_lesson: isLessonBirthday(slot.start_at, birthDates.get(email), reservation?.attendance_status),
                    first_name: firstName,
                    last_name: lastName,
                    phone: phoneMap.get(email) || reservation?.phone || '',
                    email,
                    pack: packMap.get(email) || '',
                    transmission_type: transmissionMap.get(email) || null,
                    forfait: forfaitMap.get(email) || '',
                    hours_completed: hoursCompletedMap.get(email) || 0,
                    hours_goal: hoursGoalMap.get(email) || 0,
                    active_lesson_contract_id: contractMap.get(email) || null,
                    hours_completed_initial: initialCompletedMap.get(email) || 0,
                    lesson_unit_minutes: lessonUnitMap.get(email) || inferLessonUnitMinutes({ forfait: forfaitMap.get(email), pack: packMap.get(email) })
                }
            }
        });
    });

    return {
        range: { start: start.toISOString(), end: end.toISOString() },
        items,
        totals: {
            slots: slots.length,
            reservations: reservations.length,
            displayed: items.length
        }
    };
}

function shouldRetryWithoutColumn(error) {
    const message = String(error?.message || error?.details || '');
    return error?.code === '42703' || error?.code === 'PGRST204' || /column|schema cache/i.test(message);
}

async function loadUsersForActiveStats(supabase) {
    const selects = [
        'email,is_admin,is_active,forfait,hours_goal,lesson_unit_minutes',
        'email,is_admin,forfait,hours_goal,lesson_unit_minutes',
        'email,is_active,forfait,hours_goal,lesson_unit_minutes',
        'email,forfait,hours_goal,lesson_unit_minutes',
        'email,is_admin,is_active,forfait,hours_goal',
        'email,is_admin,forfait,hours_goal',
        'email,is_active,forfait,hours_goal',
        'email,forfait,hours_goal'
    ];

    let lastError = null;
    for (const columns of selects.map(value => value + ',account_deleted_at')) {
        try {
            return await fetchAll(() => supabase
                .from('users')
                .select(columns), 10000);
        } catch (error) {
            lastError = error;
            if (!shouldRetryWithoutColumn(error)) throw error;
        }
    }
    throw lastError || new Error('USERS_STATS_LOAD_FAILED');
}

function isCountableReservation(reservation) {
    const status = normalize(reservation?.status);
    return status && !status.includes('cancelled') && status !== 'canceled' && status !== 'refused';
}

function isCountableStudent(user) {
    const email = String(user?.email || '').trim();
    if (!email) return false;
    if (user.account_deleted_at) return false;
    if (user?.is_admin === true) return false;
    if (user?.is_active === false) return false;
    return true;
}

async function loadPassedPermitEmails(supabase) {
    const emails = new Set();
    const groups = await Promise.all(['exam_results', 'driving_exam_dates'].map(async table => {
        try {
            return await fetchAll(() => supabase.from(table)
                .select('student_email,result').eq('result', 'passed'), 10000);
        } catch (error) {
            const missing = error?.code === '42P01' || error?.code === 'PGRST205';
            if (!missing && !shouldRetryWithoutColumn(error)) throw error;
            return [];
        }
    }));
    groups.flat().forEach(row => {
        const email = String(row.student_email || '').trim().toLowerCase();
        if (email) emails.add(email);
    });

    return emails;
}

async function loadGlobalStats(supabase, params) {
    const now = new Date();
    const defaultTodayStart = new Date(now);
    defaultTodayStart.setHours(0, 0, 0, 0);
    const defaultTodayEnd = new Date(defaultTodayStart);
    defaultTodayEnd.setDate(defaultTodayEnd.getDate() + 1);
    const defaultWeekStart = new Date(defaultTodayStart);
    const day = defaultWeekStart.getDay();
    defaultWeekStart.setDate(defaultWeekStart.getDate() + (day === 0 ? -6 : 1 - day));
    const defaultWeekEnd = new Date(defaultWeekStart);
    defaultWeekEnd.setDate(defaultWeekEnd.getDate() + 7);

    const todayStart = parseDate(params?.todayStart || params?.today_start, defaultTodayStart.toISOString());
    const todayEnd = parseDate(params?.todayEnd || params?.today_end, defaultTodayEnd.toISOString());
    const weekStart = parseDate(params?.weekStart || params?.week_start, defaultWeekStart.toISOString());
    const weekEnd = parseDate(params?.weekEnd || params?.week_end, defaultWeekEnd.toISOString());

    const loadWeek = async () => {
        const slots = await fetchAll(() => supabase
            .from('slots')
            .select('id,start_at,end_at,status,instructor,notes')
            .gte('start_at', weekStart.toISOString())
            .lt('start_at', weekEnd.toISOString()), 10000);
        const lessonSlotIds = slots
            .filter((slot) => {
                const status = normalize(slot.status);
                if (!slot.id) return false;
                return !['permis', 'indisponible', 'available'].includes(status);
            })
            .map((slot) => slot.id);
        const reservations = lessonSlotIds.length ? await fetchAll(() => supabase
            .from('reservations').select('slot_id,email,status').in('slot_id', lessonSlotIds), 10000) : [];
        return { slots, reservations };
    };
    const [{ slots, reservations }, users, passedPermitEmails] = await Promise.all([
        loadWeek(), loadUsersForActiveStats(supabase), loadPassedPermitEmails(supabase)
    ]);

    const slotById = new Map(slots.map((slot) => [slot.id, slot]));
    const todayEmails = new Set();
    const weekEmails = new Set();

    reservations.forEach((reservation) => {
        if (!isCountableReservation(reservation)) return;
        const email = String(reservation.email || '').trim().toLowerCase();
        if (!email) return;
        const slot = slotById.get(reservation.slot_id);
        if (!slot?.start_at) return;
        const startAt = new Date(slot.start_at);
        if (startAt >= weekStart && startAt < weekEnd) weekEmails.add(email);
        if (startAt >= todayStart && startAt < todayEnd) todayEmails.add(email);
    });

    const activeStudents = users.filter((user) => {
        if (!isCountableStudent(user)) return false;
        const email = String(user.email || '').trim().toLowerCase();
        return !passedPermitEmails.has(email);
    }).length;

    return {
        todayStudents: todayEmails.size,
        weekStudents: weekEmails.size,
        activeStudents,
        todaySessions: reservations.filter((reservation) => {
            if (!isCountableReservation(reservation)) return false;
            const startAt = new Date(slotById.get(reservation.slot_id)?.start_at || 0);
            return startAt >= todayStart && startAt < todayEnd;
        }).length,
        weekSessions: reservations.filter(isCountableReservation).length
    };
}

async function loadPendingCancellationRequests(supabase) {
    try {
        // This panel is informational. Keep its query small so a slow legacy
        // cancellation table never prevents the rest of the planning from loading.
        const { data, error } = await supabase
            .from('cancellation_requests')
            .select('id,reservation_id,user_email,user_name,reason,justification_filename,status,slot_date,slot_time,instructor,created_at')
            .eq('status', 'pending')
            .gte('created_at', NOTIFICATION_START)
            .limit(100);
        if (error) throw error;
        return (data || []).sort((left, right) => {
            return new Date(right?.created_at || 0).getTime() - new Date(left?.created_at || 0).getTime();
        });
    } catch (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') return [];
        // PostgreSQL may cancel an expensive historical query. Do not make
        // booking or the calendar unusable because this secondary panel is slow.
        if (error.code === '57014' || /statement timeout/i.test(String(error.message || ''))) return [];
        throw error;
    }
}

async function loadCancellationAttachment(supabase, requestId) {
    const { data, error } = await supabase
        .from('cancellation_requests')
        .select('justification_file,justification_filename')
        .eq('id', requestId)
        .maybeSingle();
    if (error) throw error;
    return data?.justification_file ? data : null;
}

const { normalizeAvailabilitySlots } = require('./_lib/availability-format');
const { weeklySlots } = require('./_lib/weekly-availability');

async function loadStudentAvailabilities(supabase) {
    let availabilities = [];
    try {
        availabilities = await fetchAll(() => supabase
            .from('student_availability')
            .select('*')
            .eq('wants_cancellation_notifications', true), 3000);
    } catch (error) {
        if (error.code === '42P01' || error.code === 'PGRST205') return [];
        throw error;
    }

    const emails = [...new Set(availabilities.map((item) => String(item.user_email || '').toLowerCase()).filter(Boolean))];
    const loadPassed = async () => {
        const passed = new Set();
        for (let i = 0; i < emails.length; i += 100) {
            const results = await fetchAll(() => supabase.from('exam_results').select('student_email')
                .in('student_email', emails.slice(i, i + 100)).eq('result', 'passed').order('id'));
            results.forEach((row) => passed.add(row.student_email.toLowerCase()));
        }
        return passed;
    };
    const [profiles, passed] = await Promise.all([
        emails.length ? loadUsersForEmails(supabase, emails) : [], loadPassed()
    ]);
    const profilesByEmail = new Map(profiles.map((profile) => [String(profile.email || '').toLowerCase(), profile]));
    return availabilities.flatMap((availability) => {
        const email = String(availability.user_email || '').toLowerCase();
        if (passed.has(email)) return [];
        const profile = profilesByEmail.get(email) || null;
        return Object.entries(weeklySlots(availability, profile)).map(([week, slots]) => ({
            ...availability, availability_slots: slots, availability_weeks: [week], _profile: profile
        }));
    });
}

function isTemporaryPlanningInfrastructureError(error) {
    const networkCodes = new Set(['ECONNRESET', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH',
        'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_SOCKET']);
    for (let current = error, depth = 0; current && depth < 4; current = current.cause, depth++) {
        if ([502, 503, 504].includes(Number(current.statusCode || current.status))) return true;
        if (networkCodes.has(current.code)) return true;
        const message = String(current.message || '');
        if (/^(?:TypeError:\s*)?(?:fetch failed|Failed to fetch|Network request failed)$/i.test(message.trim())) return true;
        // PostgREST can expose a proxy error as its message without an HTTP status.
        // Require both an HTML document and a gateway status, not arbitrary text.
        if (/<(?:!doctype\s+html|html|head|body|title)\b/i.test(message)
            && /\b(?:502\s+Bad Gateway|503\s+Service (?:Temporarily )?Unavailable|504\s+Gateway Time[- ]?out)\b/i.test(message)) return true;
    }
    return false;
}

exports.handler = async (event) => {
    const options = handleOptions(event);
    if (options) return options;
    if (event.httpMethod !== 'GET') return response(405, { ok: false, error: 'METHOD_NOT_ALLOWED' });

    try {
        const session = verifySession(getBearerToken(event), ['admin','secretary']);
        const supabase = getSupabaseAdmin();
        await assertSessionActive(session, supabase);

        const params = event.queryStringParameters || {};
        const type = sanitizeText(params.type, 80);
        assertPlanningAccess(session,type);

        if (type === 'students') {
            const students = await loadSearchStudents(supabase, params.q || params.search || '');
            return response(200, { ok: true, students });
        }

        if (type === 'student-index') {
            const students = await loadSearchStudents(supabase, '', { includeAll: true });
            return response(200, { ok: true, students });
        }

        if (type === 'student-details') {
            let email = params.email;
            if (params.student_id) {
                const id = String(params.student_id);
                if (!/^[1-9][0-9]*$/.test(id)) return response(400, { ok: false, error: 'INVALID_STUDENT_ID' });
                const account = await supabase.from('users').select('email').eq('id', id).maybeSingle();
                if (account.error) throw account.error;
                if (!account.data) return response(404, { ok: false, error: 'STUDENT_NOT_FOUND' });
                email = account.data.email;
            }
            if (session.app_role==='secretary') {
                return response(200,{ok:true,...secretaryProfile(await loadStudentDetails(supabase,email,{purpose:'profile'}))});
            }
            const details = params.purpose === 'booking'
                ? await loadStudentBookingDetails(supabase, email)
                : params.purpose === 'document'
                    ? await loadStudentDocument(supabase, email, params)
                    : params.purpose === 'document-index'
                        ? await loadStudentDocumentIndex(supabase, email)
                        : params.purpose === 'documents'
                            ? await loadStudentDocumentDetails(supabase, email)
                            : await loadStudentDetails(supabase, email, { purpose: params.purpose });
            return response(200, { ok: true, ...details });
        }

        if (type === 'instructors') {
            const [instructors, vehicles] = await Promise.all([loadInstructors(supabase), readPlanningVehicles(supabase)]);
            return response(200, { ok: true, instructors, vehicles });
        }

        if (type === 'vehicles') {
            return response(200, { ok: true, vehicles: await readPlanningVehicles(supabase) });
        }

        if (type === 'exam-slot-check') {
            const conflict = await findExamSlotConflict(supabase, {
                startAt: params.start_at,
                endAt: params.end_at,
                instructor: sanitizeText(params.instructor, 120)
            });
            return response(200, { ok: true, available: !conflict, conflict });
        }

        if (type === 'booking-slot-check') {
            const start = parseIsoDate(params.start_at);
            const end = parseIsoDate(params.end_at);
            const instructor = sanitizeText(params.instructor, 120);
            if (!instructor || !start || !end || end <= start || end - start > 135 * 60_000) {
                return response(400, { ok: false, error: 'INVALID_SLOT_DATA' });
            }
            const conflict = await loadBookingSlotConflict(supabase, instructor, start, end);
            return response(200, { ok: true, conflict });
        }

        if (type === 'booked-slots') {
            const result = await loadBookedSlots(supabase, params, { showExamLessonOverlaps: session.app_role === 'admin' });
            return response(200, { ok: true, ...result });
        }

        if (type === 'global-stats') {
            const stats = await loadGlobalStats(supabase, params);
            return response(200, { ok: true, stats });
        }

        if (type === 'cancellation-requests') {
            const requests = await loadPendingCancellationRequests(supabase);
            return response(200, { ok: true, requests });
        }

        if (type === 'cancellation-attachment') {
            const requestId = sanitizeText(params.requestId, 80);
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) {
                return response(400, { ok: false, error: 'INVALID_REQUEST_ID' });
            }
            const attachment = await loadCancellationAttachment(supabase, requestId);
            return attachment
                ? response(200, { ok: true, attachment })
                : response(404, { ok: false, error: 'JUSTIFICATION_NOT_FOUND' });
        }

        if (type === 'document-reviews') {
            const reviews = await loadDocumentReviews(supabase);
            return response(200, { ok: true, reviews });
        }

        if (type === 'student-availabilities') {
            const availabilities = await loadStudentAvailabilities(supabase);
            return response(200, { ok: true, availabilities });
        }

        return response(400, { ok: false, error: 'INVALID_TYPE' });
    } catch (error) {
        const authErrors = ['AUTH_REQUIRED', 'INVALID_SESSION', 'SESSION_EXPIRED', 'FORBIDDEN', 'ACCOUNT_DISABLED'];
        if (!authErrors.includes(error.message) && isTemporaryPlanningInfrastructureError(error)) {
            console.error('admin-planning-data:', 'ADMIN_PLANNING_TEMPORARILY_UNAVAILABLE');
            return response(503, { ok: false, error: 'ADMIN_PLANNING_TEMPORARILY_UNAVAILABLE' }, { 'Retry-After': '1' });
        }
        const status = error.statusCode || (authErrors.includes(error.message) ? 401 : error.message==='DOCUMENT_READ_FAILED' ? 502 : 500);
        console.error('admin-planning-data:', error.message);
        return response(status, {
            ok: false,
            error: status === 401 ? 'AUTH_REQUIRED' : (error.message || 'ADMIN_PLANNING_DATA_FAILED')
        });
    }
};

// Local isolated profiling; Netlify exposes only handler, not these read helpers.
exports._test = { secretaryProfile, loadStudentDetails, loadStudentDocumentDetails, loadStudentDocumentIndex, loadStudentDocument, loadGlobalStats, loadSearchStudents, loadInstructors };
