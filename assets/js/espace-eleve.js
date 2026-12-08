// Fonction pour récupérer l'utilisateur depuis le localStorage
function getStoredUser() {
    try {
        const stored = localStorage.getItem('ae_user');
        if (!stored) return null;
        return JSON.parse(stored);
    } catch (err) {
        console.error('Erreur lecture utilisateur:', err);
        return null;
    }
}

// Liste des moniteurs - sera chargée dynamiquement depuis Supabase
let INSTRUCTORS = {};

function safeInstructorImage(value, fallback) {
    const url = String(value || '');
    return /^(https:\/\/|assets\/[a-z0-9._/-]+$)/i.test(url) ? url : fallback;
}

function ensureNailInstructorForNewPacks() {
    if (!isNewLessonFormat() || INSTRUCTORS.nail) return;
    INSTRUCTORS.nail = {
        id: null,
        name: 'Nail',
        fullName: 'Nail',
        phone: '',
        gender: 'female',
        workSchedule: 'full_time',
        customSchedule: null,
        visibleToStudents: true,
        calendarUrl: '',
        slotBlueprintKey: 'nail'
    };
}

// Charger les moniteurs visibles aux éléves depuis Supabase
async function loadVisibleInstructors({ isCurrent = () => true } = {}) {
    try {
        const token = window.authSession?.getToken?.();
        if (token) {
            const response = await fetch('/.netlify/functions/student-planning-data?type=instructors', {
                headers: { Authorization: `Bearer ${token}` },
                cache: 'no-store'
            });
            const result = await response.json().catch(() => null);
            if (!isCurrent() || token !== window.authSession?.getToken?.()) return false;
            if (response.ok && result?.ok) {
                INSTRUCTORS = {};

                (result.instructors || []).forEach(instructor => {
                    const key = normalizeInstructorKey(instructor.prenom);
                    if (!key || ['daho', 'eric'].includes(key.replace(/[^a-z0-9]+/g, ' ').trim().split(' ')[0])) return;
                    INSTRUCTORS[key] = {
                        id: instructor.id,
                        name: instructor.prenom,
                        planningName: instructor.planning_name || instructor.prenom,
                        specialties: Array.isArray(instructor.specialites) ? instructor.specialites : [],
                        fullName: `${instructor.prenom || ''} ${instructor.nom || ''}`.trim() || instructor.prenom,
                        phone: instructor.telephone || '',
                        gender: instructor.gender || 'male',
                        workSchedule: instructor.work_schedule || 'full_time',
                        extraTenMinuteBreaks: instructor.extra_ten_minute_breaks === true,
                        noAutomaticBreaks: instructor.no_automatic_breaks === true,
                        breakScheduleHistory: instructor.break_schedule_history || [],
                        customSchedule: instructor.custom_schedule,
                        _lesson_schedule_preview: instructor._lesson_schedule_preview,
                        visibleToStudents: instructor.visible_to_students || false,
                        avatarUrl: instructor.photo_url || '',
                        ratingAverage: Number(instructor.rating_average || 0),
                        reviewCount: Number(instructor.review_count || 0),
                        planning: instructor.planning || {},
                        calendarUrl: '',
                        slotBlueprintKey: key
                    };
                });

                const uniqueInstructors = new Set();
                (result.bonuses || []).forEach(bonus => {
                    if (bonus.instructor) uniqueInstructors.add(bonus.instructor);
                });
                uniqueInstructors.forEach(instructorName => {
                    const key = normalizeInstructorKey(instructorName);
                    if (!key || ['daho', 'eric'].includes(key.replace(/[^a-z0-9]+/g, ' ').trim().split(' ')[0]) || INSTRUCTORS[key]) return;
                    const gender = (instructorName === 'Nail' || instructorName === 'Mylène' || instructorName === 'Myléne') ? 'female' : 'male';
                    INSTRUCTORS[key] = {
                        id: null,
                        name: instructorName,
                        fullName: instructorName,
                        gender,
                        workSchedule: 'full_time',
                        customSchedule: null,
                        visibleToStudents: false,
                        calendarUrl: '',
                        slotBlueprintKey: key
                    };
                });

                ensureNailInstructorForNewPacks();
                window.BreteuilLessonSchedule?.setInstructorProfiles(Object.values(INSTRUCTORS));
                updateInstructorSelect();
                createInstructorCards();
                return true;
            }
            console.warn('student-planning-data instructors unavailable:', result?.error || response.status);
        }

        // Charger depuis la table instructors (seulement ceux visibles aux éléves)
        const { data: instructors, error: error1 } = await window.supabaseClient
            .from('instructors')
            .select('*')
            .eq('is_active', true)
            .eq('visible_to_students', true)
            .order('prenom', { ascending: true });

        if (error1) {
            console.error('Erreur chargement instructors:', error1);
            return false;
        }

        // Charger depuis la table instructor_bonuses
        const { data: bonusInstructors, error: error2 } = await window.supabaseClient
            .from('instructor_bonuses')
            .select('instructor')
            .eq('status', 'active');

        if (!isCurrent() || token !== window.authSession?.getToken?.()) return false;

        if (error2) {
            console.error('Erreur chargement instructor_bonuses:', error2);
        }

        console.log('?? Moniteurs (instructors):', instructors);
        console.log('?? Moniteurs (bonuses):', bonusInstructors);

        // Construire l'objet INSTRUCTORS
        INSTRUCTORS = {};
        
        // Ajouter les moniteurs de la table instructors
        (instructors || []).forEach(instructor => {
            const key = normalizeInstructorKey(instructor.prenom);
            if (!key || ['daho', 'eric'].includes(key.replace(/[^a-z0-9]+/g, ' ').trim().split(' ')[0])) return;
            INSTRUCTORS[key] = {
                id: instructor.id,
                name: instructor.prenom,
                planningName: instructor.prenom,
                specialties: Array.isArray(instructor.specialites) ? instructor.specialites : [],
                fullName: `${instructor.prenom} ${instructor.nom}`,
                phone: instructor.telephone || '',
                gender: instructor.gender || 'male',
                workSchedule: instructor.work_schedule || 'full_time',
                extraTenMinuteBreaks: instructor.extra_ten_minute_breaks === true,
                noAutomaticBreaks: instructor.no_automatic_breaks === true,
                        breakScheduleHistory: instructor.break_schedule_history || [],
                customSchedule: instructor.custom_schedule,
                _lesson_schedule_preview: instructor._lesson_schedule_preview,
                visibleToStudents: instructor.visible_to_students || false,
                calendarUrl: '',
                slotBlueprintKey: key
            };
        });

        // Ajouter les moniteurs de instructor_bonuses (s'ils n'existent pas déjé)
        const uniqueInstructors = new Set();
        (bonusInstructors || []).forEach(bonus => {
            const instructorName = bonus.instructor;
            if (instructorName) {
                uniqueInstructors.add(instructorName);
            }
        });

        uniqueInstructors.forEach(instructorName => {
            const key = normalizeInstructorKey(instructorName);
            // N'ajouter que si pas déjé présent
            if (key && !['daho', 'eric'].includes(key.replace(/[^a-z0-9]+/g, ' ').trim().split(' ')[0]) && !INSTRUCTORS[key]) {
                // Déterminer le genre selon le nom (heuristique simple)
                const gender = (instructorName === 'Nail' || instructorName === 'Myléne') ? 'female' : 'male';
                
                INSTRUCTORS[key] = {
                    id: null,
                    name: instructorName,
                    fullName: instructorName,
                    gender: gender,
                    workSchedule: 'full_time',
                    customSchedule: null,
                    visibleToStudents: false, // Par défaut, pas de réservation automatique pour les anciens moniteurs
                    calendarUrl: '',
                    slotBlueprintKey: key
                };
            }
        });

        ensureNailInstructorForNewPacks();
        window.BreteuilLessonSchedule?.setInstructorProfiles(Object.values(INSTRUCTORS));
        // Mettre é jour le select des moniteurs
        updateInstructorSelect();
        
        // Créer les cartes des moniteurs
        createInstructorCards();
        return true;

    } catch (err) {
        console.error('Erreur:', err);
        return false;
    }
}

// Mettre é jour le select des moniteurs dans le formulaire de réservation
function updateInstructorSelect() {
    const select = document.getElementById('bookingInstructor');
    if (!select || select.type === 'hidden') return;
    const selectedInstructor = select.value;
    const planningDate = getStudentPlanningContextDate(true);

    // Garder l'option par défaut
    select.innerHTML = '<option value="">Choisis un moniteur</option>';

    let instructors = Object.values(INSTRUCTORS).filter((instructor) => !['daho', 'eric'].includes(normalizeInstructorKey(instructor.name).replace(/[^a-z0-9]+/g, ' ').trim().split(' ')[0]));
    if (isNewLessonFormat()) {
        const newInstructors = instructors.filter((instructor) => isInstructorCompatibleWithCurrentFormat(instructor.name, planningDate));
        if (newInstructors.length > 0) instructors = newInstructors;
    } else if (usesInstructorCourseSchedule('Moniteur', planningDate)) {
        instructors = instructors.filter((instructor) => normalizeInstructorKey(instructor.name) === 'nail');
    }

    // Ajouter les moniteurs visibles
    instructors.forEach(instructor => {
        const option = document.createElement('option');
        option.value = instructor.name;
        option.textContent = instructor.fullName;
        select.appendChild(option);
    });
    if (instructors.some((instructor) => instructor.name === selectedInstructor)) select.value = selectedInstructor;

    console.log('? Select moniteurs mis é jour:', Object.keys(INSTRUCTORS).length, 'moniteurs');
}

// Créer les cartes des moniteurs avec avatars
function createInstructorCards() {
    const container = document.getElementById('instructorToggle');
    if (!container) return;

    // Vider le conteneur
    container.innerHTML = '';

    let instructorEntries = Object.entries(INSTRUCTORS).filter(([, instructor]) => !['daho', 'eric'].includes(normalizeInstructorKey(instructor.name).replace(/[^a-z0-9]+/g, ' ').trim().split(' ')[0]));
    const planningDate = getStudentPlanningContextDate();
    if (isNewLessonFormat()) {
        const newInstructorEntries = instructorEntries.filter(([, instructor]) => isInstructorCompatibleWithCurrentFormat(instructor.name, planningDate));
        if (newInstructorEntries.length > 0) instructorEntries = newInstructorEntries;
    } else if (usesInstructorCourseSchedule('Moniteur', planningDate)) {
        instructorEntries = instructorEntries.filter(([, instructor]) => normalizeInstructorKey(instructor.name) === 'nail');
    }

    // Créer une carte pour chaque moniteur
    instructorEntries.forEach(([key, instructor], index) => {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = 'coach-card';
        card.dataset.instructorKey = key;
        card.id = `${key}Card`;

        // Avatar selon le genre
        const avatarClass = instructor.gender === 'female' ? 'female' : 'male';
        const fallbackAvatar = instructor.gender === 'female' ? 'assets/Nail.png' : 'assets/Daho.png';
        const avatarImage = safeInstructorImage(instructor.avatarUrl, fallbackAvatar);
        const avatarMarkup = /^assets\/Nail\.png$/i.test(avatarImage)
            ? `<picture><source type="image/webp" srcset="/assets/performance/coach-nail-400-3ded762c2a1c.webp 400w" sizes="60px"><img src="${avatarImage}" alt="Avatar de ${instructor.name}" loading="lazy" decoding="async" width="60" height="60"></picture>`
            : `<img src="${avatarImage}" alt="Avatar de ${instructor.name}" loading="lazy">`;
        const rating = Number(instructor.ratingAverage || 0);
        const reviewCount = Number(instructor.reviewCount || 0);

        card.innerHTML = `
            <span class="coach-avatar ${avatarClass}">
                ${avatarMarkup}
            </span>
            <span class="coach-info">
                <span class="coach-name">${instructor.name}</span>
                <span class="coach-rating">${reviewCount ? `<i class="fas fa-star"></i> ${rating.toFixed(1)} · ${reviewCount} avis` : '<i class="far fa-calendar-check"></i> Au planning'}</span>
            </span>
        `;

        container.appendChild(card);
    });

    console.log('? Cartes moniteurs créées:', instructorEntries.length);
    
    // Définir le premier moniteur comme actif par défaut
    if (instructorEntries.length > 0 && !instructorEntries.some(([key]) => key === dashboardState.activeInstructorKey)) {
        dashboardState.activeInstructorKey = instructorEntries[0][0];
    }
    renderInstructorToggle();
}

// Les fonctions de planning avec tableau ont été supprimées
// Le systéme utilise maintenant le méme affichage que Daho et Nail (cartes colorées)

// Jours fériés franéais 2026
const JOURS_FERIES_2026 = [
    '2026-01-01', // Jour de l'an
    '2026-04-06', // Lundi de Péques
    '2026-05-01', // Féte du travail
    '2026-05-08', // Victoire 1945
    '2026-05-14', // Ascension
    '2026-05-25', // Lundi de Pentecéte
    '2026-07-14', // Féte nationale
    '2026-08-15', // Assomption
    '2026-11-01', // Toussaint
    '2026-11-11', // Armistice 1918
    '2026-12-25'  // Noél
];

function isJourFerie(dateStr) {
    return JOURS_FERIES_2026.includes(dateStr);
}

const dashboardState = {
    user: null,
    sessions: [],
    rawSessions: [],
    totalHours: 0,
    completedHours: 0,
    reservedHours: 0,
    balanceLoaded: false,
    hoursGoal: 20,
    initialCompletedHours: 0,
    lessonUnitMinutes: null,
    availableSlots: [],
    planningMonth: null,
    planningDate: null,
    selectedSlotId: null,
    selectedSlotEnd: '',
    bookedSlotIds: new Set(),
    bookedSlots: [],
    planningLoading: true,
    planningError: false,
    favoriteInstructor: null,
    activeInstructorKey: 'nail', // Nail par défaut é partir du 1er mai 2026
    weekOffset: getInitialStudentPlanningWeekOffset() // 0 = semaine courante, 1 = semaine suivante, etc.
};
window.dashboardState = dashboardState;

// The server decides which new registrations need the questionnaire. Never
// infer this from a cached profile, a new pack, or confidential answers.
let firstBookingGateRead = 0;
let firstBookingGatePending = null;
let studentContractGateRevision = 0;
let studentPaymentGateRevision = 0;
const studentPaymentBookingErrors = {
    STRIPE_SECOND_INSTALLMENT_OVERDUE: 'stripe_installment_overdue',
    CASH_SECOND_INSTALLMENT_OVERDUE: 'cash_installment_overdue',
    AGENCY_SECOND_INSTALLMENT_NOT_RECEIVED: 'agency_installment_not_received'
};
const studentPaymentBookingMessages = {
    cash_installment_overdue: 'Ta deuxième échéance en espèces est en retard. Passe à l’agence pour régler le solde ou contacte-la si tu as déjà payé.',
    agency_installment_not_received: 'L’agence a marqué ton deuxième règlement par chèque ou virement comme non reçu. Règle le solde auprès de l’auto-école ou contacte-la si tu as déjà payé.',
    agency_transfer_second_installment_not_received: 'L’agence a marqué ton deuxième virement comme non reçu. Règle le solde auprès de l’auto-école ou contacte-la si tu as déjà payé. Si le virement reste non confirmé 24 h avant une séance, son créneau sera libéré automatiquement.',
    stripe_installment_overdue: 'Nous n’avons pas encore reçu la confirmation Stripe de la deuxième échéance. Contacte l’auto-école pour régler le solde ou vérifier ton paiement si tu as déjà payé.'
};

function studentContractGateMessage(gate) {
    if (gate?.pack_change) {
        if (gate.reason === 'evaluation_required') return 'Ton forfait est actif. Consulte ton évaluation de départ pour la préparation de ton contrat.';
        if (gate.reason === 'pack_contract_details_required') return 'Complète les informations de ton nouveau forfait dans Mon parcours ou contacte l’agence.';
        if (gate.reason === 'pack_contract_review_required') return 'L’agence doit vérifier ton nouveau contrat. Contacte-nous pour finaliser ton dossier.';
        if (gate.reason === 'contract_preparing') return 'Le contrat de ton nouveau forfait est en préparation.';
        if (gate.reason === 'contract_signature_required') return 'Signe le contrat de ton nouveau forfait dans Mon parcours avant de réserver.';
    }
    const messages = {
        evaluation_required: 'Consulte ta fiche d’évaluation dans ton espace élève.',
        contract_preparing: 'Ton contrat est en cours de préparation. Tu pourras réserver dès qu’il sera signé.',
        signature_with_agency_required: 'Ton contrat est prêt. Contacte l’agence pour le signer selon le mode choisi.',
        funding_evidence_required: 'L’agence vérifie la prise en charge de ta formation.',
        contract_signature_required: 'Signe ton contrat dans Mon parcours avant de réserver tes cours.',
        representative_signature_required: 'Ton contrat attend la signature de ton représentant légal. Suis son avancement dans Mon contrat.',
        school_signature_required: 'Ton contrat attend la signature de l’agence. Tu pourras réserver dès qu’il sera signé.',
        contract_declined: 'Ton contrat a été refusé. Contacte l’agence pour recevoir un contrat à signer avant de réserver.'
    };
    return messages[gate?.reason] || messages.contract_signature_required;
}

function setStudentContractBookingGate(gate) {
    if (!gate || typeof gate.required !== 'boolean' || typeof gate.completed !== 'boolean'
        || typeof gate.blocked !== 'boolean' || gate.blocked !== (gate.required && !gate.completed)) {
        throw new Error('STUDENT_CONTRACT_STATUS_UNAVAILABLE');
    }
    dashboardState.studentContractGate = { required: gate.required, completed: gate.completed, blocked: gate.blocked,
        reason: gate.reason, contract_id: gate.contract_id || null,
        contract_url: 'espace-eleve.html#mon-parcours-contract', evaluation_completed: gate.evaluation_completed === true,
        ...(gate.pack_change === true ? { pack_change: true } : {}) };
    dashboardState.studentContractGateState = 'ready';
    studentContractGateRevision++;
    renderFirstBookingGate();
}
window.setStudentContractBookingGate = setStudentContractBookingGate;

function focusStudentPaymentBookingNotice() {
    const notice = document.getElementById('studentPaymentBookingNotice');
    notice?.focus?.({ preventScroll: true });
    notice?.scrollIntoView?.({ block: 'center' });
}

function isStudentSessionInFuture(session, now = new Date()) {
    if (session.start_at) return Date.parse(session.start_at) > now.getTime();
    const date = String(session.date_local || session.date || '').slice(0, 10);
    const start = String(session.start_time || session.start || session.startTime || '').slice(0, 5).padStart(5, '0');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(start)) return false;
    const paris = parisSessionParts(now);
    return `${date}T${start}` > `${paris.year}-${paris.month}-${paris.day}T${paris.hour}:${paris.minute}`;
}

function isStudentSessionPaymentSuspended(session, now = new Date()) {
    if (!session || !['upcoming', 'booked'].includes(session.status || 'upcoming')
        || session.attendance_status === 'absent' || session.attendance?.status === 'absent') return false;
    const blocked = dashboardState.studentPaymentBookingBlocked ?? session.payment_suspended;
    return blocked === true && isStudentSessionInFuture(session, now);
}
window.isStudentSessionPaymentSuspended = isStudentSessionPaymentSuspended;

function setStudentPaymentBookingGate(gate) {
    const previousStatus = dashboardState.studentPaymentBookingBlocked;
    const previousReason = dashboardState.studentPaymentBookingReason;
    dashboardState.studentPaymentBookingBlocked = gate.blocked;
    dashboardState.studentPaymentBookingReason = gate.blocked ? gate.reason : null;
    const changed = previousStatus !== gate.blocked || (gate.blocked && previousReason !== gate.reason);
    if (changed && (previousStatus || gate.blocked || dashboardState.sessions.some(session => session.payment_suspended))) {
        renderStats();
        renderSessionsTable();
        renderSlotGrid();
        window.studentJourney?.refreshUpcomingPaymentStatus?.();
    }
}

function renderStudentPaymentNotice() {
    const paymentNotice = document.getElementById('studentPaymentBookingNotice');
    if (!paymentNotice) return;
    const suspended = dashboardState.sessions.find(session => isStudentSessionPaymentSuspended(session));
    paymentNotice.hidden = dashboardState.studentPaymentBookingBlocked !== true && !suspended;
    const title = paymentNotice.querySelector('#studentPaymentBookingTitle');
    if (title) title.textContent = suspended ? 'Séances suspendues' : 'Réservations en pause';
    const message = paymentNotice.querySelector('[data-payment-booking-message]');
    if (message) {
        const reason = suspended?.payment_suspension_reason || dashboardState.studentPaymentBookingReason;
        message.textContent = studentPaymentBookingMessages[reason || (dashboardState.studentPaymentBookingBlocked ? 'stripe_installment_overdue' : '')]
            || 'Ton deuxième règlement reste à vérifier. Règle le solde auprès de l’auto-école ou contacte-la si tu as déjà payé.';
    }
}

function renderFirstBookingGate() {
    renderStudentPaymentNotice();
    const form = document.getElementById('bookingForm');
    if (!form) return;
    const paymentBlocked = dashboardState.studentPaymentBookingBlocked === true;
    let panel = document.getElementById('firstBookingEvaluationGate');
    if (!panel) {
        panel = document.createElement('section');
        panel.id = 'firstBookingEvaluationGate';
        panel.setAttribute('aria-live', 'polite');
        panel.style.cssText = 'margin:0 0 1rem;padding:1.1rem 1.25rem;border-radius:16px;background:#ff7b00;color:#fff;line-height:1.5;';
        form.insertAdjacentElement('beforebegin', panel);
    }
    const state = dashboardState.firstBookingGateState;
    const contractBlocked = dashboardState.studentContractGate?.blocked === true;
    const contractUnavailable = dashboardState.studentContractGateState === 'error';
    const blocked = dashboardState.firstBookingGate?.blocked === true || contractBlocked;
    const unavailable = ['error', 'payment-error'].includes(state) || contractUnavailable;
    const checking = state === 'loading';
    panel.hidden = !blocked && !unavailable && !checking;
    panel.setAttribute('aria-busy', String(checking));
    if (checking) {
        panel.style.background = '#087cff';
        panel.innerHTML = '<strong>Vérification de ta fiche de départ…</strong>';
    } else if (unavailable) {
        panel.style.background = '#087cff';
        const verification = state === 'payment-error' ? 'ton paiement' : contractUnavailable ? 'ton contrat' : 'ta fiche';
        panel.innerHTML = `<strong>La vérification de ${verification} est momentanément indisponible.</strong><p style="margin:.35rem 0 .8rem">Réessaie pour pouvoir confirmer ta réservation.</p><button type="button" data-evaluation-gate-retry style="padding:.65rem 1rem;border:2px solid #fff;border-radius:10px;background:transparent;color:#fff;font:inherit;font-weight:700;cursor:pointer">Réessayer</button>`;
        panel.querySelector('[data-evaluation-gate-retry]').addEventListener('click', () => refreshFirstBookingGate({ force: true }));
    } else if (contractBlocked) {
        panel.style.background = '#ff7b00';
        const gate = dashboardState.studentContractGate;
        const needsPackEvaluation = gate.pack_change && gate.reason === 'evaluation_required';
        const actionUrl = needsPackEvaluation ? 'evaluation-depart.html' : 'espace-eleve.html#mon-parcours-contract';
        const actionLabel = needsPackEvaluation ? 'Voir mon évaluation de départ' : 'Signer mon contrat';
        panel.innerHTML = `<strong style="font-size:1.1rem">Ton contrat avant la réservation</strong><p style="margin:.35rem 0 .8rem">${studentContractGateMessage(gate)}</p><a href="${actionUrl}" style="display:inline-block;padding:.65rem 1rem;border:2px solid #fff;border-radius:10px;color:#fff;font-weight:700;text-decoration:none">${actionLabel}</a>`;
    } else if (blocked) {
        panel.style.background = '#ff7b00';
        panel.innerHTML = '<strong style="font-size:1.1rem">Avant ta première réservation</strong><p style="margin:.35rem 0 .8rem">Complète ta fiche générale dans <strong>Menu → Évaluation de départ</strong>. Les réponses confidentielles restent facultatives.</p><a href="evaluation-depart.html" style="display:inline-block;padding:.65rem 1rem;border:2px solid #fff;border-radius:10px;color:#fff;font-weight:700;text-decoration:none">Compléter ma fiche</a>';
    }
    const submit = form.querySelector('button[type="submit"]');
    if (!submit) return;
    if (paymentBlocked || blocked || unavailable || checking) {
        if (!submit.hasAttribute('data-evaluation-gate-disabled')) {
            submit.dataset.evaluationGateDisabled = dashboardState.bookingSubmitting
                ? submit.dataset.bookingBeforeSubmitDisabled || 'false'
                : String(submit.disabled);
        }
        submit.disabled = true;
    } else if (submit.hasAttribute('data-evaluation-gate-disabled')) {
        submit.disabled = submit.dataset.evaluationGateDisabled === 'true' || dashboardState.bookingSubmitting === true;
        delete submit.dataset.evaluationGateDisabled;
    }
}

function setFirstBookingGate(gate) {
    if (!gate || typeof gate.required !== 'boolean' || typeof gate.completed !== 'boolean' || typeof gate.blocked !== 'boolean'
        || gate.blocked !== (gate.required && !gate.completed)) {
        throw new Error('INITIAL_EVALUATION_STATUS_UNAVAILABLE');
    }
    dashboardState.firstBookingGate = { required: gate.required, completed: gate.completed, blocked: gate.blocked };
    dashboardState.firstBookingGateState = 'ready';
    renderFirstBookingGate();
}

function renderStudentBookingEarlyStart(options) {
    window.contractEarlyStartRequest?.mount(document.getElementById('studentBookingEarlyStart'), options, {
        onSaved() {
            const feedback = document.getElementById('bookingFeedback');
            if (feedback?.dataset?.earlyStartRequired === 'true') {
                feedback.textContent = '';
                delete feedback.dataset.earlyStartRequired;
            }
        }
    });
}

function refreshFirstBookingGate({ force = false } = {}) {
    if (firstBookingGatePending && !force) return firstBookingGatePending;
    const token = window.authSession?.getToken?.();
    if (!token) return Promise.resolve(null);
    const read = ++firstBookingGateRead;
    const contractRevision = studentContractGateRevision;
    const paymentRevision = studentPaymentGateRevision;
    // Keep the already confirmed missing fiche visible while checking whether
    // it has just been saved in another tab.
    if (!dashboardState.firstBookingGate?.blocked && !dashboardState.studentPaymentBookingBlocked) {
        dashboardState.firstBookingGateState = 'loading';
    }
    renderFirstBookingGate();
    const pending = (async () => {
        try {
            const response = await fetch('/.netlify/functions/student-first-booking-status', {
                headers: { Authorization: `Bearer ${token}` }, cache: 'no-store'
            });
            const data = await response.json().catch(() => null);
            if (!response.ok || !data?.ok) throw new Error(data?.error || 'INITIAL_EVALUATION_STATUS_UNAVAILABLE');
            if (read !== firstBookingGateRead || token !== window.authSession?.getToken?.()) return null;
            if (paymentRevision === studentPaymentGateRevision && typeof data.paymentGate?.blocked === 'boolean') {
                setStudentPaymentBookingGate(data.paymentGate);
            }
            setFirstBookingGate(data.bookingGate);
            if (data.contractGate && contractRevision === studentContractGateRevision) setStudentContractBookingGate(data.contractGate);
            renderStudentBookingEarlyStart(data.earlyStart);
            return dashboardState.firstBookingGate;
        } catch (error) {
            if (read !== firstBookingGateRead || token !== window.authSession?.getToken?.()) return null;
            if (error.message === 'STUDENT_CONTRACT_STATUS_UNAVAILABLE' && contractRevision === studentContractGateRevision) {
                dashboardState.studentContractGateState = 'error';
            }
            dashboardState.firstBookingGateState = error.message === 'STUDENT_PAYMENT_STATUS_UNAVAILABLE'
                ? 'payment-error' : 'error';
            renderFirstBookingGate();
            return null;
        }
    })().finally(() => { if (firstBookingGatePending === pending) firstBookingGatePending = null; });
    firstBookingGatePending = pending;
    return pending;
}
window.refreshStudentBookingEarlyStart = () => refreshFirstBookingGate({ force: true });

function initFirstBookingGate() {
    if (!dashboardState.firstBookingGateBound) {
        dashboardState.firstBookingGateBound = true;
        const recheck = () => {
            if (dashboardState.firstBookingGate?.blocked || ['error', 'payment-error'].includes(dashboardState.firstBookingGateState)
                || dashboardState.studentContractGate?.blocked || dashboardState.studentContractGateState === 'error'
                || dashboardState.studentPaymentBookingBlocked
                || document.getElementById('sessionsTab')?.classList.contains('active')) refreshFirstBookingGate();
        };
        document.querySelector('[data-payment-booking-recheck]')?.addEventListener('click', async event => {
            const button = event.currentTarget;
            button.disabled = true;
            try { await (window.refreshStudentSessions?.() || refreshFirstBookingGate()); } finally { button.disabled = false; }
        });
        const saved = (message) => {
            const email = String(dashboardState.user?.email || '').trim().toLowerCase();
            if (email && String(message?.email || '').trim().toLowerCase() === email) refreshFirstBookingGate({ force: true });
        };
        window.addEventListener('student-evaluation-saved', event => saved(event.detail));
        window.addEventListener('student-contract-signed', event => saved(event.detail));
        window.addEventListener('student-contract-updated', event => saved(event.detail));
        window.addEventListener('storage', event => {
            if (!['ae_evaluation_saved', 'ae_contract_signed'].includes(event.key) || !event.newValue) return;
            try { saved(JSON.parse(event.newValue)); } catch (error) { /* Ignore unrelated or invalid cache entries. */ }
        });
        window.addEventListener('focus', recheck);
        window.addEventListener('pageshow', recheck);
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') recheck(); });
    }
    refreshFirstBookingGate();
}

// Fonctions identiques é admin-planning pour synchronisation parfaite
const LEGACY_INSTRUCTOR_KEYS = new Set(['mylene', 'mylène', 'sammy', 'nail', 'daho']);

function normalizeInstructorKey(value) {
    return String(value || '')
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
}

function isLegacyInstructorName(value) {
    return LEGACY_INSTRUCTOR_KEYS.has(normalizeInstructorKey(value));
}

function isCourseBasedPack(value) {
    return String(value || '').toLowerCase().trim().startsWith('tarif-');
}

function isNewLessonFormat() {
    const explicitUnit = Number(dashboardState.lessonUnitMinutes || dashboardState.user?.lesson_unit_minutes || 0);
    if (explicitUnit === 45 || explicitUnit === 120) return explicitUnit === 45;
    return isCourseBasedPack(dashboardState.user?.forfait || dashboardState.user?.pack);
}

function lessonUnitsForDuration(hours) {
    const unitHours = isNewLessonFormat() ? 0.75 : 1;
    return Math.max(0, Math.round((Number(hours) || 0) / unitHours));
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

function compareSlotStartCodes(a, b) {
    const startDiff = timeToMinutes(a) - timeToMinutes(b);
    if (startDiff !== 0) return startDiff;
    return timeToMinutes(slotStartCodeEnd(a)) - timeToMinutes(slotStartCodeEnd(b));
}

function formatSlotRange(startCode, endFallback = '') {
    const start = slotStartCodeStart(startCode);
    const end = slotStartCodeEnd(startCode) || endFallback;
    const labelStart = start.replace(':', 'h');
    return end ? `${labelStart}-${String(end).replace(':', 'h')}` : labelStart;
}

function formatAvailabilityRange(start, end) {
    return `${String(start).replace(':', 'h')}-${String(end).replace(':', 'h')}`;
}

function getAvailabilitySlotOptionsForCurrentFormat() {
    const stepMinutes = isNewLessonFormat() ? 45 : 120;
    if (stepMinutes === 45 && typeof window !== 'undefined' && window.BreteuilLessonSchedule) {
        return window.BreteuilLessonSchedule.availabilityRanges().map(({ start, end }) => ({
            value: `${start}-${end}`, label: formatAvailabilityRange(start, end)
        }));
    }
    return buildTimeRows('07:00', '19:00', stepMinutes).map((start) => {
        const end = addMinutesToTime(start, stepMinutes);
        return {
            value: `${start}-${end}`,
            label: formatAvailabilityRange(start, end)
        };
    });
}

function renderAvailabilityTimeChoices(containerSelector) {
    const options = getAvailabilitySlotOptionsForCurrentFormat();
    document.querySelectorAll(containerSelector).forEach((container) => {
        const previousChecked = new Set(
            Array.from(container.querySelectorAll('input[type="checkbox"]:checked')).map((input) => input.value)
        );
        const gridCols = isNewLessonFormat()
            ? 'repeat(auto-fill, minmax(118px, 1fr))'
            : 'repeat(auto-fill, minmax(150px, 1fr))';
        container.innerHTML = `
            <div style="display: grid; grid-template-columns: ${gridCols}; gap: 0.75rem;">
                ${options.map((slot) => `
                    <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem;">
                        <input type="checkbox" value="${slot.value}" ${previousChecked.has(slot.value) ? 'checked' : ''}> ${slot.label}
                    </label>
                `).join('')}
            </div>
        `;
    });
}

function getAvailabilitySlotLabel(value) {
    const found = getAvailabilitySlotOptionsForCurrentFormat().find((slot) => slot.value === value);
    if (found) return found.label;
    const [start, end] = String(value || '').split('-');
    return start && end ? formatAvailabilityRange(start, end) : String(value || '');
}

async function requestStudentAvailability(method = 'GET', payload = null) {
    const token = window.authSession?.getToken?.();
    if (!token) throw new Error('AUTH_REQUIRED');
    const options = {
        method,
        headers: { Authorization: `Bearer ${token}` },
        cache: 'no-store'
    };
    if (payload) {
        options.headers['Content-Type'] = 'application/json';
        options.body = JSON.stringify(payload);
    }
    const response = await fetch('/.netlify/functions/student-availability', options);
    const result = await response.json().catch(() => null);
    if (token !== window.authSession?.getToken?.()) throw new Error('AUTH_REQUIRED');
    if (!response.ok || !result?.ok) {
        throw new Error(result?.error || 'STUDENT_AVAILABILITY_FAILED');
    }
    return result.availability || null;
}

function isWeekdayDateStr(dateStr) {
    if (!dateStr) return false;
    const date = new Date(`${dateStr}T00:00:00`);
    if (Number.isNaN(date.getTime())) return false;
    const day = date.getDay();
    return day >= 1 && day <= 5;
}

function isNailNewPackSlot(dateStr, start, end) {
    if (usesInstructorCourseSchedule('Nail', dateStr)) {
        return isNewLessonFormat() && window.BreteuilLessonSchedule.isCourseRange('Nail', start, end, dateStr);
    }
    return isNewLessonFormat()
        && isWeekdayDateStr(dateStr)
        && ((start === '15:00' && end === '15:45') || (start === '15:45' && end === '16:30'));
}

function isLegacyNailAfternoonSlot(instructor, start, end, dateStr = '') {
    return !usesInstructorCourseSchedule(instructor, dateStr) && !isNewLessonFormat()
        && normalizeInstructorKey(instructor) === 'nail'
        && timeToMinutes(slotStartCodeStart(start)) < 17 * 60
        && timeToMinutes(end) > 15 * 60;
}

function drivingUnitLabel(plural = true) {
    if (isNewLessonFormat()) return 'cours';
    return plural ? 'heures' : 'heure';
}

function formatDrivingUnits(value) {
    const numeric = Math.max(0, Number(value) || 0);
    if (isNewLessonFormat()) return `${Math.round(numeric)}`;
    return `${Number.isInteger(numeric) ? numeric : numeric.toFixed(1).replace('.', ',')}h`;
}
function getStudentPlanningContextDate(preferBookingDate = false) {
    const bookingDate = preferBookingDate && document.getElementById('bookingDate')?.value;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(bookingDate || ''))) return bookingDate;
    const week = startOfWeek(new Date());
    week.setDate(week.getDate() + (Number(dashboardState.weekOffset) || 0) * 7);
    return toInputDate(week);
}

function getInstructorCustomScheduleForDate(instructorData, dateStr) {
    return window.BreteuilLessonSchedule?.customScheduleForDate(instructorData, dateStr)
        || instructorData?.customSchedule || null;
}

function usesInstructorCourseSchedule(instructor, dateStr = '') {
    return typeof window !== 'undefined'
        && Boolean(window.BreteuilLessonSchedule?.usesCourseSchedule(instructor, dateStr || getStudentPlanningContextDate()));
}

function isInstructorCompatibleWithCurrentFormat(instructor, dateStr = '') {
    const key = normalizeInstructorKey(instructor);
    if (['daho', 'eric'].includes(key.replace(/[^a-z0-9]+/g, ' ').trim().split(' ')[0])) return false;
    if (usesInstructorCourseSchedule(instructor, dateStr)) return isNewLessonFormat();
    if (isNewLessonFormat()) return key === 'nail' || !isLegacyInstructorName(instructor);
    return isLegacyInstructorName(instructor);
}

function getStudentPlanningMonthInstructors() {
    const user = dashboardState.user || {};
    const pack = String(user.forfait || '').toLowerCase();
    const transmission = ['auto', 'manual'].includes(user.transmission_type) ? user.transmission_type
        : /(?:^|-)auto(?:-|$)/.test(pack) ? 'auto' : '';
    return Object.entries(INSTRUCTORS).filter(([, instructor]) => instructor.visibleToStudents === true
        && (instructor.id || instructor.planningName)
        && (!transmission || !instructor.specialties?.length || instructor.specialties.includes(transmission)));
}

function getTimeRows(instructor, dateStr = '') {
    dateStr = dateStr || getStudentPlanningContextDate();
    if (usesInstructorCourseSchedule(instructor, dateStr)) {
        return isNewLessonFormat() ? window.BreteuilLessonSchedule.courseStarts(instructor, dateStr) : [];
    }
    if (isNewLessonFormat() && instructor === 'Nail') {
        return ['15:00|15:45', '15:45|16:30'];
    }
    if (instructor === 'Nail') {
        return ['07:00', '09:00', '11:00', '13:00', '17:00'];
    }

    if (isNewLessonFormat() && !isLegacyInstructorName(instructor)) {
        return typeof window !== 'undefined' && window.BreteuilLessonSchedule
            ? window.BreteuilLessonSchedule.courseStarts(instructor, dateStr)
            : buildTimeRows('07:00', '19:00', 45);
    }

    // Daho: afficher tous les créneaux (matin et aprés-midi) pour tous les jours
    // Les créneaux hors horaires seront marqués comme indispo
    if (instructor === 'Daho') {
        if (!dateStr) return ['07:00', '09:00', '11:00', '13:00', '15:00', '17:00']; // Fallback
        const date = new Date(dateStr);
        const dayOfWeek = date.getDay(); // 0 = dimanche, 1 = lundi, etc.
        
        // Pour tous les jours, afficher tous les créneaux possibles
        // La logique de disponibilité sera gérée par isDahoSlotAvailable
        return ['07:00', '09:00', '11:00', '13:00', '15:00', '17:00'];
    }
    // Nail: tous les créneaux de 7h é 19h
    return ['07:00', '09:00', '11:00', '13:00', '15:00', '17:00'];
}

function getEndForStart(instructor, start, dateStr = '') {
    const encodedEnd = slotStartCodeEnd(start);
    start = slotStartCodeStart(start);
    if (usesInstructorCourseSchedule(instructor, dateStr)) {
        return isNewLessonFormat() ? (encodedEnd || addMinutesToTime(start, 45)) : '';
    }
    if (isLegacyNailAfternoonSlot(instructor, start, encodedEnd || addMinutesToTime(start, 120), dateStr)) return '';
    if (encodedEnd) return encodedEnd;

    if (isNewLessonFormat() && instructor === 'Nail') {
        if (start === '15:00') return '15:45';
        if (start === '15:45') return '16:30';
        return '';
    }

    if (isNewLessonFormat() && (usesInstructorCourseSchedule(instructor, dateStr) || !isLegacyInstructorName(instructor))) {
        return addMinutesToTime(start, 45);
    }

    if (instructor === 'Daho') {
        if (start === '07:00') return '09:00';
        if (start === '09:00') return '11:00';
        if (start === '11:00') return '13:00';
        if (start === '13:00') return '15:00';
        if (start === '15:00') return '17:00';
        if (start === '17:00') return '19:00';
    }

    // Tous les autres moniteurs (Nail, Myléne et nouveaux moniteurs) : créneaux de 2h
    if (start === '07:00') return '09:00';
    if (start === '09:00') return '11:00';
    if (start === '11:00') return '13:00';
    if (start === '13:00') return '15:00';
    if (start === '15:00') return '17:00';
    if (start === '17:00') return '19:00';
    return '';
}

// Vérifier si un créneau est disponible pour Daho selon ses horaires de travail
function isDahoSlotAvailable(dateStr, start) {
    const date = new Date(dateStr);
    const dayOfWeek = date.getDay(); // 0 = dimanche, 1 = lundi, etc.
    
    if (dayOfWeek === 1) {
        // Lundi: 15H é 19H disponible
        return start === '15:00' || start === '17:00';
    } else if (dayOfWeek >= 2 && dayOfWeek <= 5) {
        // Mardi é vendredi: 17H é 19H disponible
        return start === '17:00';
    } else if (dayOfWeek === 6) {
        // Samedi: 7H é 13H disponible (matin)
        return start === '07:00' || start === '09:00' || start === '11:00';
    } else {
        // Dimanche: fermé
        return false;
    }
}

// Vérifier si un créneau est disponible pour Nail selon ses horaires de travail
function isNailSlotAvailable(dateStr, start) {
    const startCode = start;
    start = slotStartCodeStart(start);
    const date = new Date(dateStr);
    const dayOfWeek = date.getDay(); // 0 = dimanche, 1 = lundi, etc.
    
    // Dimanche: fermé (géré par isJourFerme)
    if (dayOfWeek === 0) return false;

    if (usesInstructorCourseSchedule('Nail', dateStr)) {
        return isNailNewPackSlot(dateStr, start, getEndForStart('Nail', startCode, dateStr))
            && !window.BreteuilLessonSchedule.isDefaultUnavailable('Nail', dateStr, start);
    }

    if (isNewLessonFormat()) {
        const end = getEndForStart('Nail', startCode, dateStr);
        return isNailNewPackSlot(dateStr, start, end);
    }
    
    if (isLegacyNailAfternoonSlot('Nail', start, slotStartCodeEnd(startCode) || addMinutesToTime(start, 120))) return false;

    // Les autres horaires existants restent inchanges.
    return start !== '17:00';
}

function startOfWeek(date) {
    const d = new Date(date);
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    d.setHours(0, 0, 0, 0);
    return d;
}

function getInitialStudentPlanningWeekOffset(now = new Date()) {
    const preview = typeof window !== 'undefined' && window.BreteuilLocalLessonSchedulePreview;
    if (!preview?.readOnly || !preview.effectiveDate) return 0;
    const effectiveWeek = startOfWeek(new Date(`${preview.effectiveDate}T12:00:00`));
    if (!Number.isFinite(effectiveWeek.getTime())) return 0;
    if (toInputDate(effectiveWeek) < preview.effectiveDate) effectiveWeek.setDate(effectiveWeek.getDate() + 7);
    const currentWeek = startOfWeek(now);
    return Math.max(0, Math.round((effectiveWeek - currentWeek) / (7 * 24 * 60 * 60 * 1000)));
}

function addDays(date, days) {
    const d = new Date(date);
    d.setDate(d.getDate() + days);
    return d;
}

function toInstructorKey(instructorLabel) {
    if (!instructorLabel) return dashboardState.activeInstructorKey;
    const normalized = normalizeInstructorKey(instructorLabel);
    const found = Object.keys(INSTRUCTORS).find((key) => {
        const instructor = INSTRUCTORS[key];
        return normalizeInstructorKey(key) === normalized
            || normalizeInstructorKey(instructor?.name) === normalized
            || normalizeInstructorKey(instructor?.fullName) === normalized;
    });
    if (found) return found;
    if (normalized.includes('nail')) return 'nail';
    if (normalized.includes('daho')) return 'daho';
    return dashboardState.activeInstructorKey || normalized;
}

function getEndTimeForSlot(startTime, instructorLabel, dateStr = '') {
    const key = toInstructorKey(instructorLabel);
    const instructor = INSTRUCTORS[key]?.name || instructorLabel || 'Daho';
    return getEndForStart(instructor, startTime, dateStr);
}

function padNumber(value) {
    return String(value).padStart(2, '0');
}

function toInputDate(dateObj) {
    return `${dateObj.getFullYear()}-${padNumber(dateObj.getMonth() + 1)}-${padNumber(dateObj.getDate())}`;
}

function buildSlotId(dateStr, start) {
    return `${dateStr}|${start}`;
}

function buildGeneratedSlotId(dateStr, startCode, end, instructor) {
    const bookingStart = slotStartCodeStart(startCode);
    if (isNewLessonFormat() && normalizeInstructorKey(instructor) === 'nail') {
        return `${dateStr}|${bookingStart}|${end}`;
    }
    return buildSlotId(dateStr, bookingStart);
}

function getPlanningSlotDurationMinutes(slot) {
    if (!slot?.start || !slot?.end) return 0;
    const start = timeToMinutes(slot.start);
    const end = timeToMinutes(slot.end);
    return Number.isFinite(start) && Number.isFinite(end) ? end - start : 0;
}

function isSlotRowVisibleForCurrentLessonFormat(slot) {
    if (!slot?.adminOpening && isLegacyNailAfternoonSlot(slot?.instructor, slot?.start, slot?.end, slot?.date)) return false;
    if (isBlockingPlanningSlot(slot)) return true;
    const minutes = getPlanningSlotDurationMinutes(slot);
    if (usesInstructorCourseSchedule(slot?.instructor, slot?.date)) {
        return isNewLessonFormat() && window.BreteuilLessonSchedule.isCourseRange(slot.instructor, slot.start, slot.end, slot.date);
    }
    if (isNewLessonFormat()) return minutes === 45;
    return minutes === 120;
}

function markSundaySlotClosedForStudents(slot) {
    if (slot?.adminOpening) return slot;
    if (!slot?.date) return slot;
    const day = new Date(`${slot.date}T00:00:00`);
    if (!Number.isNaN(day.getTime()) && day.getDay() === 0) {
        slot.isJourFerme = true;
        slot.isUnavailable = true;
    }
    return slot;
}

function getLocalDateFromSession(session) {
    if (session.date_local) return session.date_local;
    if (session.date) {
        const parsed = new Date(session.date);
        if (!Number.isNaN(parsed.getTime())) {
            return toInputDate(parsed);
        }
    }
    return null;
}

function getSessionSlotId(session) {
    if (!session) return null;
    const start = session.start_time || session.start || session.startTime;
    const localDate = getLocalDateFromSession(session);
    if (!start || !localDate) return null;
    return buildSlotId(localDate, start);
}

function generateUpcomingSlots(instructorKey = dashboardState.activeInstructorKey, planningDays = null) {
    const slots = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    
    // Calculer le début de la semaine en fonction de weekOffset
    const weekStart = startOfWeek(today);
    weekStart.setDate(weekStart.getDate() + (dashboardState.weekOffset * 7));
    
    // Récupérer le nom du moniteur depuis INSTRUCTORS
    const instructorData = INSTRUCTORS[instructorKey];
    if (!instructorData) {
        console.warn('Moniteur non trouvé:', instructorKey);
        return slots;
    }
    
    const instructor = instructorData.name;
    
    // Générer les créneaux pour les 7 jours de la semaine
    const days = planningDays || Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
    
    days.forEach((day) => {
        const dateStr = toInputDate(day);
        const times = getTimeRows(instructor, dateStr);
        
        // Afficher les dimanches mais les marquer comme fermés
        const jsDay = day.getDay();
        const isJourFerme = (jsDay === 0); // Seulement dimanche fermé
        
        // Daho est disponible é partir du 1er mai 2026
        if (instructor === 'Daho') {
            const slotDate = new Date(dateStr);
            const mayFirst2026 = new Date('2026-05-01T00:00:00');
            if (slotDate < mayFirst2026) return;
        }
        
        // Pour les jours fermés (dimanche), créer des créneaux marqués comme fermés
        if (isJourFerme) {
            times.forEach((start) => {
                const end = getEndForStart(instructor, start, dateStr);
                const bookingStart = slotStartCodeStart(start);
                if (!end) return;
                
                slots.push({
                    id: buildGeneratedSlotId(dateStr, start, end, instructor),
                    date: dateStr,
                    start: bookingStart,
                    gridStart: start,
                    end: end,
                    instructor: instructor,
                    dayLabel: day.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' }),
                    label: `${bookingStart.replace(':', 'h')} - ${end.replace(':', 'h')}`,
                    isJourFerme: true
                });
            });
            return;
        }
        
        // Pour les jours fériés, créer des créneaux spéciaux marqués comme fériés
        if (isJourFerie(dateStr)) {
            times.forEach((start) => {
                const end = getEndForStart(instructor, start, dateStr);
                const bookingStart = slotStartCodeStart(start);
                if (!end) return;
                
                slots.push({
                    id: buildGeneratedSlotId(dateStr, start, end, instructor),
                    date: dateStr,
                    start: bookingStart,
                    gridStart: start,
                    end: end,
                    instructor: instructor,
                    dayLabel: day.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' }),
                    label: `${bookingStart.replace(':', 'h')} - ${end.replace(':', 'h')}`,
                    isFerie: true
                });
            });
            return;
        }
        
        times.forEach((start) => {
            const end = getEndForStart(instructor, start, dateStr);
            const bookingStart = slotStartCodeStart(start);
            if (!end) return;
            
            // Vérifier la disponibilité du moniteur selon son horaire personnalisé
            let isUnavailable = false;
            
            // Pour les moniteurs avec horaires personnalisés (mi-temps)
            const customSchedule = getInstructorCustomScheduleForDate(instructorData, dateStr);
            if (customSchedule && instructorData.workSchedule === 'part_time') {
                const dayOfWeek = day.getDay(); // 0 = dimanche, 1 = lundi, etc.
                const dayNames = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
                const dayName = dayNames[dayOfWeek];
                const daySchedule = customSchedule[dayName];
                
                // Si pas d'horaire défini pour ce jour ? indisponible
                if (!daySchedule || !daySchedule.start || !daySchedule.end) {
                    isUnavailable = true;
                } else {
                    // Vérifier si le créneau est DANS la plage horaire du moniteur
                    const slotStartValue = slotStartCodeStart(start);
                    const slotStartHour = parseInt(slotStartValue.split(':')[0]);
                    const slotStartMinute = parseInt(slotStartValue.split(':')[1]);
                    const scheduleStartHour = parseInt(daySchedule.start.split(':')[0]);
                    const scheduleStartMinute = parseInt(daySchedule.start.split(':')[1]);
                    const scheduleEndHour = parseInt(daySchedule.end.split(':')[0]);
                    const scheduleEndMinute = parseInt(daySchedule.end.split(':')[1]);
                    
                    const slotStartInMinutes = slotStartHour * 60 + slotStartMinute;
                    const scheduleStartInMinutes = scheduleStartHour * 60 + scheduleStartMinute;
                    const scheduleEndInMinutes = scheduleEndHour * 60 + scheduleEndMinute;
                    
                    // Le créneau est disponible SEULEMENT s'il commence dans la plage horaire
                    if (slotStartInMinutes < scheduleStartInMinutes || timeToMinutes(end) > scheduleEndInMinutes) {
                        isUnavailable = true;
                    }
                }
            }
            // Pour Daho (logique existante)
            else if (instructor === 'Daho' && !usesInstructorCourseSchedule(instructor, dateStr) && !isDahoSlotAvailable(dateStr, start)) {
                isUnavailable = true;
            }
            // Pour Nail (logique existante)
            if (instructor === 'Nail' && !isNailSlotAvailable(dateStr, start)) {
                isUnavailable = true;
            }
            
            slots.push({
                id: buildGeneratedSlotId(dateStr, start, end, instructor),
                date: dateStr,
                start: bookingStart,
                gridStart: start,
                end: end,
                instructor: instructor,
                dayLabel: day.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' }),
                label: `${bookingStart.replace(':', 'h')} - ${end.replace(':', 'h')}`,
                isUnavailable: isUnavailable
            });
        });
    });

    return slots;
}

window.changeStudentPlanningMonth = async function(direction) {
    const month = getStudentPlanningMonth();
    const first = new Date(month.first.getFullYear(), month.first.getMonth() + direction, 1);
    if (first < month.earliestMonth || first > month.latestMonth) return;
    dashboardState.planningMonth = toInputDate(first);
    dashboardState.planningDate = null;
    const firstWeek = startOfWeek(first);
    dashboardState.weekOffset = Math.max(0, Math.round((firstWeek - startOfWeek(new Date())) / (7 * 86400000)));
    updateInstructorSelect();
    createInstructorCards();
    updateWeekDisplay();
    await refreshSlotsForCurrentWeek();
};

// Recharger les sessions depuis Supabase
function parisSessionParts(value) {
    return Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    }).formatToParts(value).map(part => [part.type, part.value]));
}

function effectiveSessionStatus(value, endAt = null, now = new Date()) {
    const status = String(value || 'upcoming').toLowerCase();
    if (status === 'done' || status === 'completed') return 'done';
    const endMs = endAt == null ? NaN : new Date(endAt).getTime();
    if (['upcoming', 'booked', 'pending'].includes(status) && Number.isFinite(endMs) && endMs <= now.getTime()) return 'done';
    return status === 'booked' ? 'upcoming' : status;
}

async function reloadSessionsFromSupabase() {
    try {
        const user = dashboardState.user || getStoredUser();
        if (!user || !user.email) {
            console.warn('Pas d\'utilisateur connecté');
            return;
        }

        const now = new Date();
        
        console.log('?? Rechargement des réservations pour:', user.email);
        
        // Récupérer les réservations de l'utilisateur depuis Supabase
        const { data: reservations, error: fetchError } = await window.supabaseClient
            .from('reservations')
            .select(`
                *,
                slots (
                    start_at,
                    end_at,
                    instructor
                )
            `)
            .eq('email', user.email);
        
        if (fetchError) {
            console.error('? Erreur chargement réservations:', fetchError);
            return;
        }
        
        console.log('?? Réservations rechargées:', (reservations || []).length);
        if (reservations && reservations.length > 0) {
            console.log('?? Détail des réservations:', reservations.map(r => ({
                id: r.id,
                instructor: r.slots?.instructor,
                start: r.slots?.start_at
            })));
        }
        
        // Construire les sessions depuis Supabase
        const sessions = (reservations || []).map(reservation => {
            const slot = reservation.slots;
            
            if (!slot) {
                console.warn('Réservation sans slot:', reservation.id);
                return null;
            }
            
            // Extraire date et heures depuis start_at et end_at
            const startAt = new Date(slot.start_at);
            const endAt = new Date(slot.end_at);
            const startParis = parisSessionParts(startAt);
            const endParis = parisSessionParts(endAt);
            const date = `${startParis.year}-${startParis.month}-${startParis.day}`;
            const start_time = `${startParis.hour}:${startParis.minute}`;
            const end_time = `${endParis.hour}:${endParis.minute}`;
            const duration_hours = (endAt - startAt) / (1000 * 60 * 60);
            
            const status = effectiveSessionStatus(reservation.status, endAt, now);
            
            return {
                id: reservation.id,
                date: date,
                start_time: start_time,
                end_time: end_time,
                duration_hours: duration_hours,
                instructor: slot.instructor,
                status: status,
                notes: reservation.notes,
                lesson_contract_id: reservation.lesson_contract_id || null,
                lesson_unit_minutes: reservation.lesson_unit_minutes || user.lesson_unit_minutes,
                counts_toward_balance: (reservation.lesson_contract_id || null) === (user.active_lesson_contract_id || null)
            };
        }).filter(s => s !== null);
        
        // Dédoublonner par ID (au cas oé Supabase retourne des doublons)
        const uniqueSessions = [];
        const seenIds = new Set();
        sessions.forEach(session => {
            if (!seenIds.has(session.id)) {
                seenIds.add(session.id);
                uniqueSessions.push(session);
            } else {
                console.warn('?? Session en double ignorée:', session.id);
            }
        });
        
        // Mettre é jour le state avec les sessions uniques
        dashboardState.rawSessions = uniqueSessions;
        dashboardState.sessions = uniqueSessions.map(normalizeSessionForState);
        
        // Sauvegarder dans le localStorage
        saveSessionsToStorage(uniqueSessions);
        
        console.log('? Sessions rechargées:', uniqueSessions.length);
        
    } catch (err) {
        console.error('Erreur rechargement sessions:', err);
    }
}

let planningRequestRevision = 0;
let planningAvailabilityGeneration = 0;
const pendingPlanningRequests = new Map();

function invalidateStudentPlanning() {
    planningAvailabilityGeneration++;
    planningRequestRevision++;
}
window.invalidateStudentPlanning = invalidateStudentPlanning;

function planningContextKey() {
    return JSON.stringify([window.authSession?.getToken?.(), dashboardState.user?.email,
        dashboardState.weekOffset, dashboardState.planningMonth, dashboardState.activeInstructorKey, dashboardState.lessonUnitMinutes,
        planningAvailabilityGeneration]);
}

async function refreshSlotsForCurrentWeek({ background = false } = {}) {
    const revision = ++planningRequestRevision;
    const context = planningContextKey();
    if (!background) {
        dashboardState.planningLoading = true;
        dashboardState.planningError = false;
        clearStudentPlanningSlotSelection();
        renderSlotGrid();
    }
    // Générer les slots depuis les blueprints
    const month = document.getElementById('studentDayPlanning') ? getStudentPlanningMonth() : null;
    if (month) month.instructors = getStudentPlanningMonthInstructors();
    const generatedSlots = month ? month.instructors.flatMap(([key, instructor]) =>
        generateUpcomingSlots(key, month.days.filter(date => isInstructorCompatibleWithCurrentFormat(instructor.name, toInputDate(date)))))
        : generateUpcomingSlots(dashboardState.activeInstructorKey);
    
    // Récupérer les slots réservés depuis Supabase
    const bookedData = await fetchBookedSlotsFromSupabase(month);
    if (revision !== planningRequestRevision || context !== planningContextKey()) return false;
    dashboardState.planningLoading = false;
    dashboardState.planningError = Boolean(bookedData.failed);
    if (bookedData.failed) {
        dashboardState.availableSlots = [];
        renderSlotGrid();
        return false;
    }
    dashboardState.bookedSlotIds = bookedData.ids;
    dashboardState.bookedSlots = bookedData.slots || [];
    
    // Fusionner les slots générés avec les slots réservés
    const allSlots = [...generatedSlots];
    bookedData.slots.forEach(bookedSlot => {
        // Afficher tous les slots, y compris dimanche et lundi
        // (mais ils seront marqués comme non réservables)
        const slotDate = new Date(bookedSlot.date);
        const jsDay = slotDate.getDay();
        
        // Daho est disponible é partir du 1er mai 2026
        if (bookedSlot.instructor === 'Daho') {
            const mayFirst2026 = new Date('2026-05-01T00:00:00');
            if (slotDate < mayFirst2026) return;
        }
        
        // Garder les anciens blocs en base comme blocage, sans créer de fausses lignes horaires.
        const existing = allSlots.findIndex((slot) => slot.date === bookedSlot.date
            && normalizeInstructorKey(slot.instructor) === normalizeInstructorKey(bookedSlot.instructor)
            && slot.start === bookedSlot.start && slot.end === bookedSlot.end);
        if (existing >= 0) allSlots[existing] = bookedSlot;
        else allSlots.push(bookedSlot);
    });
    
    dashboardState.availableSlots = allSlots;
    applyStudentPlanningOpenings();
    renderSlotGrid();
    updateBookingCourseChoices();
    return true;
}

function hasStudentPlanningOpening(date, instructor, start, end) {
    return (dashboardState.availableSlots || []).some(slot => slot.adminOpening && slot.date === date
        && normalizeInstructorKey(slot.instructor) === normalizeInstructorKey(instructor)
        && slot.start === start && slot.end === end);
}
window.refreshStudentPlanning = refreshSlotsForCurrentWeek;

function applyStudentPlanningOpenings() {
    const openings = (dashboardState.bookedSlots || []).filter(slot => slot.adminOpening);
    dashboardState.bookedSlots = (dashboardState.bookedSlots || []).filter(slot => !slot.adminOpening);
    for (const opening of openings) {
        if (!isSlotRowVisibleForCurrentLessonFormat(opening)) continue;
        // Replace only the identical generated cell; never remove overlapping reservations.
        dashboardState.availableSlots = dashboardState.availableSlots.filter(slot =>
            !(slot.date === opening.date && slot.start === opening.start && slot.end === opening.end
                && normalizeInstructorKey(slot.instructor) === normalizeInstructorKey(opening.instructor)));
        dashboardState.availableSlots.push(opening);
    }
}

function updateWeekDisplay() {
    const weekLabel = document.getElementById('weekLabel');
    if (!weekLabel) return;
    if (document.getElementById('studentDayPlanning')) {
        const month = getStudentPlanningMonth();
        weekLabel.textContent = month.first.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' });
        document.getElementById('prevMonthBtn').disabled = month.first <= month.earliestMonth;
        document.getElementById('nextMonthBtn').disabled = month.first >= month.latestMonth;
        return;
    }
    
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const weekStart = startOfWeek(today);
    weekStart.setDate(weekStart.getDate() + (dashboardState.weekOffset * 7));
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);
    
    const startStr = weekStart.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
    const endStr = weekEnd.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
    
    weekLabel.textContent = `${startStr} - ${endStr}`;
    
    // Désactiver le bouton précédent si on est é la semaine courante
    const prevBtn = document.getElementById('prevWeekBtn');
    const nextBtn = document.getElementById('nextWeekBtn');
    if (prevBtn) prevBtn.disabled = dashboardState.weekOffset === 0;
    if (nextBtn) nextBtn.disabled = dashboardState.weekOffset >= 12;
}

function isSlotOverlappingBookedSlot(slot) {
    if (!slot?.date || !slot?.start || !slot?.end) return false;
    const slotStart = new Date(`${slot.date}T${slot.start}:00`).getTime();
    const slotEnd = new Date(`${slot.date}T${slot.end}:00`).getTime();
    if (!Number.isFinite(slotStart) || !Number.isFinite(slotEnd)) return false;

    const blockers = [...(dashboardState.bookedSlots || []),
        ...(dashboardState.availableSlots || []).filter(isBlockingPlanningSlot)];
    const bookedFromOthers = blockers.some((booked) => {
        if (!booked?.date || !booked?.start || !booked?.end) return false;
        if (booked.date !== slot.date) return false;
        if (normalizeInstructorKey(booked.instructor) !== normalizeInstructorKey(slot.instructor)) return false;
        const bookedStart = new Date(`${booked.date}T${booked.start}:00`).getTime();
        const bookedEnd = new Date(`${booked.date}T${booked.end}:00`).getTime();
        return Number.isFinite(bookedStart) && Number.isFinite(bookedEnd)
            && bookedStart < slotEnd
            && bookedEnd > slotStart;
    });
    if (bookedFromOthers) return true;

    return (dashboardState.rawSessions || []).some((session) => {
        const status = String(session?.status || '').toLowerCase();
        if (status.includes('cancel')) return false;
        const sessionDate = getLocalDateFromSession(session);
        const sessionStart = session.start_time || session.start || session.startTime;
        const sessionEnd = session.end_time || session.end || session.endTime;
        if (!sessionDate || !sessionStart || !sessionEnd || sessionDate !== slot.date) return false;
        const bookedStart = new Date(`${sessionDate}T${sessionStart}:00`).getTime();
        const bookedEnd = new Date(`${sessionDate}T${sessionEnd}:00`).getTime();
        return Number.isFinite(bookedStart) && Number.isFinite(bookedEnd)
            && bookedStart < slotEnd
            && bookedEnd > slotStart;
    });
}

function arePlanningSlotsOverlapping(slotA, slotB) {
    if (!slotA || !slotB) return false;
    if (!slotA.date || !slotA.start || !slotA.end || !slotB.date || !slotB.start || !slotB.end) return false;
    if (slotA.date !== slotB.date) return false;
    if (normalizeInstructorKey(slotA.instructor) !== normalizeInstructorKey(slotB.instructor)) return false;
    const startA = new Date(`${slotA.date}T${slotA.start}:00`).getTime();
    const endA = new Date(`${slotA.date}T${slotA.end}:00`).getTime();
    const startB = new Date(`${slotB.date}T${slotB.start}:00`).getTime();
    const endB = new Date(`${slotB.date}T${slotB.end}:00`).getTime();
    return Number.isFinite(startA) && Number.isFinite(endA) && Number.isFinite(startB) && Number.isFinite(endB)
        && startA < endB
        && endA > startB;
}

function getPlanningSlotRowKey(slot) {
    if (!slot) return '';
    const start = slot.start || slotStartCodeStart(slot.gridStart);
    const end = slot.end || slotStartCodeEnd(slot.gridStart);
    if (!start || !end) return '';
    if (slot.isPause && usesInstructorCourseSchedule(slot.instructor, slot.date)) {
        return window.BreteuilLessonSchedule.breaks(slot.instructor, slot.date)
            .some(pause => pause.start === start && pause.end === end) ? `${start}|${end}` : '';
    }
    // Stored bookings can have another duration. They block overlapping cells,
    // but must never add a second, overlapping clock to the displayed grid.
    const rowKey = `${start}|${end}`;
    const rows = new Set(getTimeRows(slot.instructor, slot.date)
        .map(row => getPlanningRowKey(slot.instructor, row, slot.date)));
    if (rows.has(rowKey)) return rowKey;
    const duration = timeToMinutes(end) - timeToMinutes(start);
    if (isNewLessonFormat() && [90, 135].includes(duration)) {
        for (let offset = 0; offset < duration; offset += 45) {
            if (!rows.has(`${addMinutesToTime(start, offset)}|${addMinutesToTime(start, offset + 45)}`)) return '';
        }
        return `${start}|${addMinutesToTime(start, 45)}`;
    }
    return '';
}

function isBlockingPlanningSlot(slot) {
    return Boolean(slot?.isBooked || slot?.isPermis || slot?.isIndisponible || slot?.isUnavailable || slot?.isJourFerme || slot?.isFerie);
}

function addPlanningSlotToGrid(slotsByDay, timeSlots, dayKey, slot) {
    const rowKey = getPlanningSlotRowKey(slot);
    if (!rowKey) return;
    if (!slotsByDay[dayKey]) slotsByDay[dayKey] = {};

    const current = slotsByDay[dayKey][rowKey];
    if (!current || slot.paymentSuspended || (!isBlockingPlanningSlot(current) && isBlockingPlanningSlot(slot))) {
        slotsByDay[dayKey][rowKey] = slot;
    }
    timeSlots.add(rowKey);
}

function getStudentPlanningSessionSlots(instructor, gridDays) {
    return (dashboardState.rawSessions || []).filter((session) => !String(session?.status || '').toLowerCase().includes('cancel'))
        .map((session) => ({
            id: getSessionSlotId(session), slotUuid: session.slot_id || session.slotId || '',
            sessionId: session.id || session.reservation_id || '', date: getLocalDateFromSession(session),
            start: String(session.start_time || session.start || session.startTime || '').slice(0, 5),
            end: String(session.end_time || session.end || session.endTime || '').slice(0, 5),
            instructor: session.instructor, isBooked: true, isOwnSession: true,
            paymentSuspended: window.isStudentSessionPaymentSuspended?.(session)
        })).filter((slot) => slot.date && slot.start && slot.end
            && (!instructor || normalizeInstructorKey(slot.instructor) === normalizeInstructorKey(instructor))
            && gridDays.some((day) => day.dateStr === slot.date));
}

function getStudentPlanningMonth() {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const thisWeek = startOfWeek(today);
    const lastDay = addDays(thisWeek, 12 * 7 + 6);
    const earliestMonth = new Date(today.getFullYear(), today.getMonth(), 1);
    const latestMonth = new Date(lastDay.getFullYear(), lastDay.getMonth(), 1);
    const planningWeek = addDays(thisWeek, dashboardState.weekOffset * 7);
    const reference = dashboardState.planningMonth ? new Date(`${dashboardState.planningMonth}T00:00:00`)
        : planningWeek > today ? planningWeek : today;
    const requestedMonth = new Date(reference.getFullYear(), reference.getMonth(), 1);
    const first = requestedMonth < earliestMonth ? earliestMonth : requestedMonth > latestMonth ? latestMonth : requestedMonth;
    const nextMonth = new Date(first.getFullYear(), first.getMonth() + 1, 1);
    const end = nextMonth <= lastDay ? nextMonth : addDays(lastDay, 1);
    const start = first > today ? first : today;
    const days = [];
    for (let day = start; day < end; day = addDays(day, 1)) days.push(day);
    return { first, nextMonth, earliestMonth, latestMonth, start, end, days };
}

function getPlanningGridDays(date = null) {
    const weekStart = date ? startOfWeek(date) : addDays(startOfWeek(new Date()), dashboardState.weekOffset * 7);

    return Array.from({ length: 7 }).map((_, index) => {
        const date = addDays(weekStart, index);
        const dateStr = toInputDate(date);
        return {
            date,
            dateStr,
            key: date.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })
        };
    });
}

function getPlanningRowKey(instructor, row, dateStr) {
    const start = slotStartCodeStart(row);
    const end = slotStartCodeEnd(row) || getEndForStart(instructor, row, dateStr);
    if (isLegacyNailAfternoonSlot(instructor, start, end, dateStr)) return '';
    return start && end ? `${start}|${end}` : '';
}

function isSlotUnavailableForSchedule(dayInfo, rowKey, instructor, instructorData) {
    if (instructor === 'Nail' && !isNailSlotAvailable(dayInfo.dateStr, rowKey)) return true;
    const customSchedule = getInstructorCustomScheduleForDate(instructorData, dayInfo.dateStr);
    if (customSchedule && instructorData.workSchedule === 'part_time') {
        const dayNames = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
        const daySchedule = customSchedule[dayNames[dayInfo.date.getDay()]];
        if (!daySchedule || !daySchedule.start || !daySchedule.end) return true;

        const slotStartInMinutes = timeToMinutes(rowKey);
        const scheduleStartInMinutes = timeToMinutes(daySchedule.start);
        const scheduleEndInMinutes = timeToMinutes(daySchedule.end);
        return slotStartInMinutes < scheduleStartInMinutes || timeToMinutes(slotStartCodeEnd(rowKey)) > scheduleEndInMinutes;
    }
    if (instructor === 'Daho' && !usesInstructorCourseSchedule(instructor, dayInfo.dateStr)) return !isDahoSlotAvailable(dayInfo.dateStr, rowKey);
    if (instructor === 'Nail') return !isNailSlotAvailable(dayInfo.dateStr, rowKey);
    return false;
}

function buildFallbackSlotForGridCell(dayInfo, rowKey, instructor, instructorData) {
    const start = slotStartCodeStart(rowKey);
    const end = slotStartCodeEnd(rowKey) || getEndForStart(instructor, rowKey, dayInfo.dateStr);
    if (!start || !end || isLegacyNailAfternoonSlot(instructor, start, end, dayInfo.dateStr)) return null;
    const isPause = usesInstructorCourseSchedule(instructor, dayInfo.dateStr)
        && window.BreteuilLessonSchedule.breaks(instructor, dayInfo.dateStr).some((pause) => pause.start === start && pause.end === end);
    const scheduled = getTimeRows(instructor, dayInfo.dateStr).some((row) => slotStartCodeStart(row) === start
        && getEndForStart(instructor, row, dayInfo.dateStr) === end);
    if (!scheduled && !isPause) return null;

    const slot = {
        id: buildGeneratedSlotId(dayInfo.dateStr, rowKey, end, instructor),
        date: dayInfo.dateStr,
        start,
        gridStart: rowKey,
        end,
        instructor,
        isPause,
        dayLabel: dayInfo.date.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' }),
        label: `${start.replace(':', 'h')} - ${end.replace(':', 'h')}`
    };

    if (dayInfo.date.getDay() === 0) {
        slot.isJourFerme = true;
    } else if (isJourFerie(dayInfo.dateStr)) {
        slot.isFerie = true;
    } else {
        slot.isUnavailable = isPause || isSlotUnavailableForSchedule(dayInfo, rowKey, instructor, instructorData);
    }

    return slot;
}

function clearStudentPlanningSlotSelection({ preserveFeedback = false } = {}) {
    if (!dashboardState.selectedSlotId) return;
    dashboardState.selectedSlotId = null;
    dashboardState.selectedSlotEnd = '';
    const time = document.getElementById('bookingStart');
    if (time) time.value = '';
    const assigned = document.getElementById('studentBookingInstructorName');
    if (assigned) {
        assigned.textContent = '';
        document.getElementById('bookingInstructor').value = '';
        document.getElementById('studentBookingTime').textContent = '';
        document.getElementById('studentBookingConfirmation').hidden = true;
    }
    const feedback = document.getElementById('bookingFeedback');
    if (feedback && !preserveFeedback) feedback.textContent = '';
    updateBookingCourseChoices();
}

function renderStudentDayPlanning(agenda, month) {
    const header = agenda.parentElement.querySelector('.student-planner-calendar-header');
    agenda.setAttribute('aria-busy', String(dashboardState.planningLoading));
    if (dashboardState.planningLoading) {
        if (header) header.hidden = false;
        agenda.innerHTML = '<p class="planning-feedback" role="status">Chargement des créneaux…</p>';
        return;
    }
    if (dashboardState.planningError) {
        if (header) header.hidden = false;
        agenda.innerHTML = '<div class="planning-feedback" role="alert">Les créneaux n’ont pas pu être vérifiés. <button type="button" data-planning-retry>Réessayer</button></div>';
        agenda.querySelector('[data-planning-retry]').addEventListener('click', () => refreshSlotsForCurrentWeek());
        return;
    }

    const days = month.days.map(date => ({ date, dateStr: toInputDate(date), available: new Map(), sessions: [] }));
    const dayByDate = new Map(days.map(day => [day.dateStr, day]));
    const now = Date.now();
    const isFuture = (date, time) => new Date(`${date}T${time}:00`).getTime() >= now;
    const seenSlots = new Set();
    for (const storedSlot of dashboardState.availableSlots || []) {
        const day = dayByDate.get(storedSlot.date);
        if (!day) continue;
        const slot = markSundaySlotClosedForStudents({ ...storedSlot });
        const key = `${normalizeInstructorKey(slot.instructor)}|${slot.id}`;
        if (seenSlots.has(key) || !slot.id || slot.isPause || isBlockingPlanningSlot(slot)
            || !isFuture(slot.date, slot.start) || !isSlotRowVisibleForCurrentLessonFormat(slot)
            || !getPlanningSlotRowKey(slot) || isSlotOverlappingBookedSlot(slot)) continue;
        seenSlots.add(key);
        const time = `${slot.start}|${slot.end}`;
        if (!day.available.has(time)) day.available.set(time, []);
        day.available.get(time).push(slot);
    }
    for (const slot of getStudentPlanningSessionSlots(null, days)) {
        if (isFuture(slot.date, slot.end)) dayByDate.get(slot.date).sessions.push(slot);
    }

    const selected = dayByDate.get(dashboardState.planningDate);
    if (header) header.hidden = Boolean(selected);
    if (selected) renderStudentPlanningTimes(agenda, selected);
    else renderStudentPlanningMonth(agenda, month, dayByDate);
}

function renderStudentPlanningMonth(agenda, month, dayByDate) {
    agenda.innerHTML = `<div class="student-planner-month">
        <div class="student-planner-weekdays" aria-hidden="true"><span>Lun.</span><span>Mar.</span><span>Mer.</span><span>Jeu.</span><span>Ven.</span><span>Sam.</span><span>Dim.</span></div>
        <div class="student-planner-days" role="group" aria-label="Jours du mois"></div>
        <p class="student-planner-legend">Créneaux libres au planning</p>
    </div>`;
    const daysGrid = agenda.querySelector('.student-planner-days');
    const blankDays = (month.first.getDay() + 6) % 7;
    for (let i = 0; i < blankDays; i++) {
        const blank = document.createElement('span');
        blank.setAttribute('aria-hidden', 'true');
        daysGrid.appendChild(blank);
    }
    for (let date = month.first; date < month.nextMonth; date = addDays(date, 1)) {
        const dateStr = toInputDate(date);
        const day = dayByDate.get(dateStr);
        const available = day?.available.size || 0;
        const reserved = Boolean(day?.sessions.length);
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'student-planner-day';
        button.dataset.plannerDate = dateStr;
        button.dataset.available = String(available > 0);
        const label = date.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
        const status = available === 1 ? '1 créneau disponible' : available ? `${available} créneaux disponibles`
            : reserved ? 'cours réservé' : 'aucun créneau disponible';
        button.setAttribute('aria-label', `${label}, ${status}`);
        button.disabled = !available && !reserved;
        button.innerHTML = `<span class="student-planner-date-number">${date.getDate()}</span>`;
        button.addEventListener('click', () => {
            dashboardState.planningDate = dateStr;
            clearStudentPlanningSlotSelection();
            renderSlotGrid();
            agenda.querySelector('[data-planner-back]')?.focus();
        });
        daysGrid.appendChild(button);
    }
}

function renderStudentPlanningTimes(agenda, selected) {
    agenda.innerHTML = `<section class="student-planner-times" aria-labelledby="studentPlannerDate">
        <div class="student-planner-times-heading"><button type="button" class="student-planner-back" data-planner-back><i class="fas fa-arrow-left" aria-hidden="true"></i> Retour au calendrier</button><h3 id="studentPlannerDate"></h3></div>
        <h4>Horaires disponibles</h4>
        <div class="student-planner-slots"></div><div class="student-planner-reserved"></div>
    </section>`;
    agenda.querySelector('[data-planner-back]').addEventListener('click', () => {
        dashboardState.planningDate = null;
        clearStudentPlanningSlotSelection();
        renderSlotGrid();
        agenda.querySelector(`[data-planner-date="${selected.dateStr}"]:not(:disabled)`)?.focus();
    });
    agenda.querySelector('#studentPlannerDate').textContent = selected.date.toLocaleDateString('fr-FR', {
        weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
    });
    const timeLabel = clock => clock.replace(':', ' h ');
    const orderByStart = (first, second) => first.start.localeCompare(second.start);
    const times = agenda.querySelector('.student-planner-slots');
    if (selected.available.size) {
        for (const [time, candidates] of [...selected.available].sort(([first], [second]) => first.localeCompare(second))) {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'student-planner-slot';
            const slotKey = slot => `${normalizeInstructorKey(slot.instructor)}|${slot.id}`;
            const chosen = candidates.some(slot => dashboardState.selectedSlotId === slotKey(slot));
            button.setAttribute('aria-pressed', String(chosen));
            const [start, end] = time.split('|');
            const from = timeLabel(start);
            const to = timeLabel(end);
            button.setAttribute('aria-label', `Sélectionner le créneau de ${from} à ${to}`);
            button.innerHTML = `<span class="student-planner-car"><i class="fas fa-car" aria-hidden="true"></i></span><span><strong>${from}</strong><small>jusqu’à ${to}</small></span><span class="student-planner-action">${chosen ? 'Sélectionné' : 'Sélectionner'}</span>`;
            Object.assign(button.dataset, { slotDate: selected.dateStr, slotStart: start, slotEnd: end });
            button.addEventListener('click', () => {
                let selectedSlot = candidates[0];
                let longest = -1;
                for (const slot of candidates) {
                    const count = bookingCourseChoices(slot.date, slot.start, slot.instructor).length;
                    if (count > longest) { selectedSlot = slot; longest = count; }
                }
                button.dataset.slotId = slotKey(selectedSlot);
                button.dataset.slotInstructor = selectedSlot.instructor;
                handleSlotSelection(button);
            });
            times.appendChild(button);
        }
    } else {
        times.innerHTML = '<p class="student-planner-empty">Aucun créneau disponible ce jour. Essaie une autre date.</p>';
    }

    const reservations = agenda.querySelector('.student-planner-reserved');
    for (const slot of selected.sessions.sort(orderByStart)) {
        const note = document.createElement('p');
        const status = slot.paymentSuspended ? 'Cours suspendu' : 'Ton cours réservé';
        note.textContent = `${status} · ${timeLabel(slot.start)} à ${timeLabel(slot.end)}`;
        reservations.appendChild(note);
    }
}

function renderSlotGrid(displayDays = null, targetGrid = null) {
    const grid = targetGrid || document.getElementById('slotGrid');
    const agenda = !targetGrid && document.getElementById('studentDayPlanning');
    if (agenda) {
        const month = getStudentPlanningMonth();
        renderStudentDayPlanning(agenda, month);
        if (!document.getElementById('studentPlanningWeekDetails')?.open) return;
        const date = dashboardState.planningDate ? new Date(`${dashboardState.planningDate}T00:00:00`) : month.start;
        displayDays = getPlanningGridDays(date).filter(day => day.date >= month.start && day.date < month.end);
    }
    if (!grid) return;
    grid.setAttribute('aria-busy', String(dashboardState.planningLoading));
    if (dashboardState.planningLoading) {
        grid.innerHTML = '<div class="planning-feedback" role="status"><i class="fas fa-spinner fa-spin" aria-hidden="true"></i> Chargement des créneaux…</div>';
        return;
    }
    if (dashboardState.planningError) {
        grid.innerHTML = '<div class="planning-feedback" role="alert">Les créneaux ne peuvent pas être vérifiés. <button type="button" data-planning-retry>Réessayer</button></div>';
        grid.querySelector('[data-planning-retry]').addEventListener('click', () => refreshSlotsForCurrentWeek());
        return;
    }

    const bookedSet = new Set(
        (dashboardState.rawSessions || [])
            .map(getSessionSlotId)
            .filter(Boolean)
    );

    (dashboardState.bookedSlotIds || []).forEach((id) => bookedSet.add(id));

    const now = Date.now();

    // Organiser les créneaux par jour et horaire
    const slotsByDay = {};
    const timeSlots = new Set();
    const activeInstr = INSTRUCTORS[dashboardState.activeInstructorKey];
    const instructor = activeInstr ? activeInstr.name : 'Nail';
    const gridDays = displayDays || getPlanningGridDays();
    const periods = [];
    gridDays.forEach((day) => {
        const paused = usesInstructorCourseSchedule(instructor, day.dateStr);
        let period = periods[periods.length - 1];
        if (!period || period.paused !== paused) periods.push(period = { paused, days: [] });
        period.days.push(day);
    });
    if (!displayDays && periods.length > 1) {
        grid.replaceChildren();
        periods.forEach((period) => {
            const activeSessions = getStudentPlanningSessionSlots(instructor, period.days);
            const activeSlots = [...(dashboardState.availableSlots || []), ...(dashboardState.bookedSlots || [])]
                .some(slot => period.days.some(day => day.dateStr === slot.date)
                    && normalizeInstructorKey(slot.instructor) === normalizeInstructorKey(instructor)
                    && (slot.isBooked || slot.isPermis || slot.adminOpening));
            const closedSunday = period.days.every(day => day.date.getDay() === 0) && !activeSessions.length && !activeSlots;
            const section = document.createElement(closedSunday ? 'details' : 'section');
            section.className = `planning-period${closedSunday ? ' planning-period-closed' : ''}`;
            section.dataset.schedulePeriod = period.paused ? 'pauses' : 'historical';
            section.style.cssText = 'min-width:0;margin-bottom:20px';
            const heading = document.createElement(closedSunday ? 'summary' : 'h3');
            const dateLabel = day => day.date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long' });
            heading.textContent = `${dateLabel(period.days[0])}${period.days.length > 1 ? ` – ${dateLabel(period.days[period.days.length - 1])}` : ''} · ${closedSunday ? 'Fermé le dimanche' : period.paused ? 'Nouveaux horaires' : 'Horaires habituels'}`;
            heading.style.cssText = 'margin:0 0 14px;padding:8px 0;font-size:1rem;font-weight:700';
            const periodGrid = document.createElement('div');
            periodGrid.className = 'planning-period-grid';
            renderSlotGrid(period.days, periodGrid);
            section.appendChild(heading);
            section.appendChild(periodGrid);
            grid.appendChild(section);
        });
        return;
    }

    gridDays.forEach((day) => {
        slotsByDay[day.key] = {};
        getTimeRows(instructor, day.dateStr).forEach((row) => {
            const rowKey = getPlanningRowKey(instructor, row, day.dateStr);
            if (rowKey) timeSlots.add(rowKey);
        });
        if (usesInstructorCourseSchedule(instructor, day.dateStr)) {
            window.BreteuilLessonSchedule.breaks(instructor, day.dateStr).forEach(({ start, end }) => timeSlots.add(`${start}|${end}`));
        }
    });
    
    (dashboardState.availableSlots || []).forEach(storedSlot => {
        if (normalizeInstructorKey(storedSlot.instructor) !== normalizeInstructorKey(instructor)) return;
        const slot = markSundaySlotClosedForStudents({ ...storedSlot });
        if (!gridDays.some(day => day.dateStr === slot.date)) return;
        if (!isSlotRowVisibleForCurrentLessonFormat(slot)) return;
        const date = new Date(slot.date);
        const dayKey = date.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' });
        addPlanningSlotToGrid(slotsByDay, timeSlots, dayKey, slot);
    });

    getStudentPlanningSessionSlots(instructor, gridDays).forEach((slot) => {
        const day = gridDays.find((item) => item.dateStr === slot.date);
        addPlanningSlotToGrid(slotsByDay, timeSlots, day.key, slot);
    });

    gridDays.forEach((day) => {
        Array.from(timeSlots).forEach((rowKey) => {
            if (slotsByDay[day.key]?.[rowKey]) return;
            const slot = buildFallbackSlotForGridCell(day, rowKey, instructor, activeInstr);
            if (slot) addPlanningSlotToGrid(slotsByDay, timeSlots, day.key, slot);
        });
    });

    // Trier les horaires
    let sortedTimes = Array.from(timeSlots).sort(compareSlotStartCodes);
    
    // Pour Daho, ne pas afficher les créneaux du matin sauf samedi (il commence é 15h le lundi, 17h mardi-vendredi, 7h samedi)
    if (dashboardState.activeInstructorKey === 'daho') {
        sortedTimes = sortedTimes.filter(time => {
            // Afficher tous les créneaux pour Daho, la logique de disponibilité est gérée par isDahoSlotAvailable
            return true;
        });
    }
    
    // Pour Nail, afficher tous les créneaux
    if (dashboardState.activeInstructorKey === 'nail') {
        sortedTimes = sortedTimes.filter(time => {
            // Afficher tous les créneaux pour Nail
            return true;
        });
    }
    
    const days = gridDays.map((day) => day.key);

    // Construire la grille HTML
    let html = '<table class="weekly-planning-grid">';
    
    // En-téte avec les jours
    html += '<thead><tr><th class="time-header">Horaire</th>';
    days.forEach(day => {
        // Extraire la date du slot pour vérifier si c'est un jour férié ou fermé
        const daySlots = slotsByDay[day];
        const firstSlot = daySlots ? Object.values(daySlots)[0] : null;
        const isFerie = firstSlot && isJourFerie(firstSlot.date);
        const isJourFerme = firstSlot && firstSlot.isJourFerme;
        
        let headerClass = '';
        let emoji = '';
        if (isJourFerme) {
            headerClass = ' jour-ferme';
            emoji = '';
        } else if (isFerie) {
            headerClass = ' jour-ferie';
            emoji = '';
        }
        
        html += `<th class="day-header${headerClass}">${day}${emoji}</th>`;
    });
    html += '</tr></thead>';
    
    // Corps avec les créneaux
    html += '<tbody>';
    sortedTimes.forEach((time, index) => {
        html += '<tr>';
        
        // Une heure sur chaque frontière, sans répéter la fin au début du cours suivant.
        const activeInstr = INSTRUCTORS[dashboardState.activeInstructorKey];
        const instructor = activeInstr ? activeInstr.name : 'Nail';
        const firstSlotForTime = days.map((day) => slotsByDay[day]?.[time]).find(Boolean);
        const endTime = slotStartCodeEnd(time) || firstSlotForTime?.end || getEndForStart(instructor, time, firstSlotForTime?.date || '');
        const startTime = slotStartCodeStart(time);
        const nextStart = sortedTimes[index + 1] ? slotStartCodeStart(sortedTimes[index + 1]) : '';
        const showEnd = endTime && (!nextStart || nextStart !== endTime);
        const endClass = nextStart ? 'time-boundary-end-gap' : 'time-boundary-end';
        const endBoundary = showEnd ? `<span class="${endClass}" data-time="${endTime}">${Number(endTime.slice(0, 2))}h${endTime.slice(3)}</span>` : '';
        html += `<td class="time-cell"><span class="time-boundary-start" data-time="${startTime}">${Number(startTime.slice(0, 2))}h${startTime.slice(3)}</span>${endBoundary}</td>`;
        
        days.forEach(day => {
            const slot = slotsByDay[day][time];
            
            if (slot) {
                const slotTime = new Date(`${slot.date}T${slot.start}:00`).getTime();
                const isPast = slotTime < now;
                const isClosed = Boolean(slot.isJourFerme);
                const isUnavailable = isClosed || slot.isUnavailable || slot.isPermis || slot.isIndisponible || false;
                const isBooked = !isUnavailable && (bookedSet.has(slot.id) || slot.isBooked || isSlotOverlappingBookedSlot(slot));
                const isDisabled = isPast || isBooked || isUnavailable;
                const isSelected = !isDisabled && dashboardState.selectedSlotId === slot.id;
                
                let classes = ['planning-slot'];
                if (isDisabled) {
                    classes.push('is-booked');
                } else {
                    classes.push('available');
                }
                if (isSelected) classes.push('is-selected');
                
                // Utiliser la méme fonction que admin-planning
                const activeInstrSlot = INSTRUCTORS[dashboardState.activeInstructorKey];
                const instructor = activeInstrSlot ? activeInstrSlot.name : 'Nail';
                const rowKey = getPlanningSlotRowKey(slot);
                const endTime = slot.end || getEndForStart(instructor, rowKey || slot.gridStart || slot.start, slot.date);
                const label = endTime ? `${slot.start.replace(':', 'h')} - ${endTime.replace(':', 'h')}` : slot.start;
                
                let slotContent = '';
                if (slot.paymentSuspended) {
                    classes = ['planning-slot', 'is-booked', 'is-payment-suspended'];
                    slotContent = `<span class="slot-label">${label}</span><span class="slot-status">Suspendue</span>`;
                } else if (slot.isPause) {
                    classes = ['planning-slot', 'is-booked', 'planning-pause'];
                    slotContent = `<span class="slot-label">${label}</span><span class="slot-status">PAUSE</span>`;
                } else if (isClosed) {
                    classes = ['planning-slot', 'jour-ferme'];
                    slotContent = `
                        <span class="slot-label">${label}</span>
                        <span class="slot-status">FERMÉ</span>
                    `;
                } else if (isUnavailable) {
                    classes = ['planning-slot', 'is-booked'];
                    slotContent = `<span class="slot-label">${label}</span><span class="slot-status">INDISPONIBLE</span>`;
                } else if (isDisabled) {
                    classes = ['planning-slot', 'is-booked'];
                    slotContent = `
                        <span class="slot-label">${label}</span>
                        <span class="slot-status">RéSERVé</span>
                    `;
                } else {
                    // Créneau disponible : afficher DISPONIBLE
                    slotContent = `
                        <span class="slot-label">${label}</span>
                        <span class="slot-status" style="color: #155724; font-weight: 700;">DISPO</span>
                    `;
                }
                
                html += `
                    <td class="slot-cell">
                        <button type="button"
                            class="${classes.join(' ')}"
                            data-slot-id="${slot.id}"
                            data-slot-date="${slot.date}"
                            data-slot-start="${slot.start}"
                            data-slot-end="${slot.end || endTime || ''}"
                            data-slot-instructor="${slot.instructor}"
                            ${(isDisabled || slot.isJourFerme) ? 'disabled' : ''}>
                            ${slotContent}
                        </button>
                    </td>
                `;
            } else {
                html += '<td class="slot-cell empty"></td>';
            }
        });
        
        html += '</tr>';
    });
    html += '</tbody></table>';

    grid.innerHTML = html;

    grid.querySelectorAll('.planning-slot').forEach((card) => {
        card.addEventListener('click', () => handleSlotSelection(card));
    });
}

function renderInstructorToggle() {
    const toggle = document.getElementById('instructorToggle');
    if (!toggle) return;
    toggle.querySelectorAll('button').forEach((button) => {
        const key = button.dataset.instructorKey;
        if (!key) return;
        const isActive = key === dashboardState.activeInstructorKey;
        button.classList.toggle('is-active', isActive);
        button.setAttribute('aria-pressed', String(isActive));
        if (button.dataset.instructorBound) return;
        button.dataset.instructorBound = 'true';
        button.addEventListener('click', async () => {
            if (dashboardState.activeInstructorKey === key) return;
            dashboardState.activeInstructorKey = key;
            renderInstructorToggle();
            updateCalendarIframe();
            await refreshSlotsForCurrentWeek();
        });
    });
}

function updateCalendarIframe() {
    const iframe = document.getElementById('instructorCalendarFrame');
    const instructor = INSTRUCTORS[dashboardState.activeInstructorKey];
    if (iframe && instructor) {
        iframe.src = instructor.calendarUrl;
    }
}

function handleSlotSelection(card) {
    if (!card || card.disabled || dashboardState.planningLoading || dashboardState.planningError) return;
    if (dashboardState.studentPaymentBookingBlocked) {
        focusStudentPaymentBookingNotice();
        return;
    }
    const slotId = card.dataset.slotId;
    if (!slotId) return;

    dashboardState.selectedSlotId = slotId;
    dashboardState.selectedSlotEnd = card.dataset.slotEnd || '';
    dashboardState.planningDate = card.dataset.slotDate || dashboardState.planningDate;

    const dateInput = document.getElementById('bookingDate');
    if (dateInput) dateInput.value = card.dataset.slotDate || '';

    const startSelect = document.getElementById('bookingStart');
    if (startSelect && card.dataset.slotStart) {
        const encodedValue = card.dataset.slotEnd ? `${card.dataset.slotStart}|${card.dataset.slotEnd}` : card.dataset.slotStart;
        if (startSelect.type === 'hidden') {
            startSelect.value = encodedValue;
            document.getElementById('studentBookingTime').textContent = `${card.dataset.slotStart.replace(':', ' h ')} – ${card.dataset.slotEnd.replace(':', ' h ')}`;
        } else {
            ensureTimeSlotsForInstructor(card.dataset.slotInstructor);
            startSelect.value = Array.from(startSelect.options).some(option => option.value === encodedValue) ? encodedValue : card.dataset.slotStart;
        }
    }

    const instructorSelect = document.getElementById('bookingInstructor');
    if (instructorSelect?.type === 'hidden') {
        instructorSelect.value = card.dataset.slotInstructor;
        document.getElementById('studentBookingInstructorName').textContent = INSTRUCTORS[toInstructorKey(card.dataset.slotInstructor)]?.fullName || card.dataset.slotInstructor;
    } else if (instructorSelect) {
        const optionExists = Array.from(instructorSelect.options).some((opt) => opt.value === card.dataset.slotInstructor);
        if (optionExists) {
            instructorSelect.value = card.dataset.slotInstructor;
        }
    }

    const feedback = document.getElementById('bookingFeedback');
    if (feedback) {
        feedback.textContent = dashboardState.studentContractGate?.blocked
            ? studentContractGateMessage(dashboardState.studentContractGate)
            : dashboardState.firstBookingGate?.blocked
                ? 'Complète ta fiche générale avant de confirmer ta première réservation.'
                : 'Créneau sélectionné. Vérifie la durée puis confirme ta réservation.';
        feedback.className = 'form-feedback info';
    }

    updateBookingCourseChoices();
    renderSlotGrid();
    const confirmation = document.getElementById('studentBookingConfirmation');
    if (confirmation) {
        confirmation.hidden = false;
        confirmation.open = true;
        confirmation.querySelector('summary')?.focus({ preventScroll: true });
        confirmation.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
    }
}

function bookingCourseChoices(date, start, instructor) {
    if (dashboardState.planningLoading || dashboardState.planningError) return [];
    if (!isNewLessonFormat() || !date || !start || !instructor) return [];
    const balance = getStudentDrivingBalance();
    if (!balance) return [];
    const from = timeToMinutes(start);
    const slots = (dashboardState.availableSlots || []).filter(slot => slot.date === date
        && normalizeInstructorKey(slot.instructor) === normalizeInstructorKey(instructor));
    const choices = [];
    for (let count = 1; count <= Math.min(3, balance.remaining); count++) {
        const end = addMinutesToTime(start, count * 45);
        const to = from + count * 45;
        const schedule = typeof window !== 'undefined' && window.BreteuilLessonSchedule;
        if (to > timeToMinutes(schedule ? schedule.dayEnd(instructor, date) : '19:00')) break;
        if (usesInstructorCourseSchedule(instructor, date) && !schedule.isCourseRange(instructor, start, end, date)) break;
        const blocked = slots.some(slot => timeToMinutes(slot.start) < to && timeToMinutes(slot.end) > from
            && (isBlockingPlanningSlot(slot) || isSlotOverlappingBookedSlot(slot)));
        if (blocked || isSlotOverlappingBookedSlot({date,start,end,instructor})) break;
        // Every 45-minute segment must be available, including work breaks and closures.
        const covered = Array.from({length: count}, (_, i) => from + i * 45).every(minute =>
            slots.some(slot => !isBlockingPlanningSlot(slot) && timeToMinutes(slot.start) <= minute
                && timeToMinutes(slot.end) >= minute + 45));
        if (!covered) break;
        choices.push({count,end,label:count === 1 ? '1 cours · 45 min' : count === 2 ? '2 cours · 1 h 30' : '3 cours · 2 h 15'});
    }
    return choices;
}

function updateBookingCourseChoices() {
    const select = document.getElementById('bookingCourseCount');
    const field = document.getElementById('bookingCourseCountField');
    if (!select || !field) return;
    field.hidden = !isNewLessonFormat();
    const choices = bookingCourseChoices(document.getElementById('bookingDate')?.value,
        slotStartCodeStart(document.getElementById('bookingStart')?.value),
        document.getElementById('bookingInstructor')?.value);
    const previous = select.value;
    const paidLimitReached = Number.isSafeInteger(dashboardState.professionalPaidCourses)
        && getStudentDrivingBalance()?.remaining === 0;
    select.innerHTML = choices.length ? choices.map(choice => `<option value="${choice.count}">${choice.label}</option>`).join('')
        : paidLimitReached ? '<option value="">Aucun cours réservable pour le moment</option>'
            : '<option value="">Choisis un créneau disponible</option>';
    if (choices.some(choice => String(choice.count) === previous)) select.value = previous;
    select.disabled = !choices.length;
    const range = document.getElementById('bookingCourseRange');
    const chosen = choices.find(choice => String(choice.count) === select.value);
    const start = slotStartCodeStart(document.getElementById('bookingStart')?.value);
    const reviewTime = document.getElementById('studentBookingTime');
    if (reviewTime && chosen) reviewTime.textContent = `${start.replace(':', ' h ')} – ${chosen.end.replace(':', ' h ')}`;
    if (range) range.textContent = chosen ? `De ${start.replace(':', ' h ')} à ${chosen.end.replace(':', ' h ')}.`
        : paidLimitReached ? 'Retrouve tes cours et tes versements dans Mon parcours.' : 'Jusqu’à 3 cours consécutifs (2 h 15).';
}

function formatDate(dateStr) {
    if (!dateStr) return 'Date inconnue';
    
    // Gérer les différents formats de date
    let date;
    if (dateStr.includes('T')) {
        // Format ISO: 2026-02-25T12:00:00.000Z
        date = new Date(dateStr);
    } else if (dateStr.includes('-')) {
        // Format: 2026-02-25
        const [year, month, day] = dateStr.split('-');
        date = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
    } else {
        date = new Date(dateStr);
    }
    
    if (isNaN(date.getTime())) {
        console.warn('Invalid date:', dateStr);
        return 'Date invalide';
    }
    
    return date.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' });
}

function formatTimeRange(start, end) {
    return `${start} - ${end}`;
}

function computeStats() {
    const raw = (dashboardState.rawSessions || []).filter(s => s.counts_toward_balance !== false && (s.lesson_contract_id || null) === (dashboardState.user?.active_lesson_contract_id || null));
    console.log('Computing stats from sessions:', raw);
    
    // Seules les séances avec statut 'done' comptent comme heures réalisées
    const completed = raw
        .filter((s) => {
            const status = (s.status || 'upcoming');
            console.log('Session:', s.id, 'Status:', status, 'Duration:', s.duration_hours || s.durationHours);
            return status === 'done' || status === 'completed';
        })
        .reduce((sum, s) => sum + lessonUnitsForDuration(s.duration_hours || s.durationHours || 0), 0);
    const reserved = raw
        .filter((s) => ['upcoming','booked','pending'].includes(s.status || 'upcoming'))
        .reduce((sum, s) => sum + lessonUnitsForDuration(s.duration_hours || s.durationHours || 0), 0);

    console.log('Completed hours:', completed, 'Reserved hours:', reserved);
    
    dashboardState.completedHours = completed;
    dashboardState.reservedHours = reserved;
    dashboardState.totalHours = completed + reserved;

    persistUserHoursStats();
}

function persistUserHoursStats() {
    try {
        const user = dashboardState.user || getStoredUser();
        if (!user) return;
        const updated = {
            ...user,
            hours_completed: dashboardState.completedHours,
            hours_reserved: dashboardState.reservedHours,
            hours_goal: dashboardState.hoursGoal,
            lesson_unit_minutes: dashboardState.lessonUnitMinutes
        };
        localStorage.setItem('ae_user', JSON.stringify(updated));
        dashboardState.user = updated;
    } catch (e) {
    }
}

function getStudentDrivingBalance() {
    if (!dashboardState.balanceLoaded || dashboardState.user?.lesson_format_needs_review) return null;
    const values = [dashboardState.hoursGoal, dashboardState.completedHours,
        dashboardState.initialCompletedHours, dashboardState.reservedHours];
    if (values.some(value => value == null || !Number.isFinite(Number(value)) || Number(value) < 0)) return null;
    const [purchased, completed, initial, reserved] = values.map(Number);
    const paidCourses = dashboardState.professionalPaidCourses;
    const bookingGoal = Number.isSafeInteger(paidCourses) ? Math.min(purchased, paidCourses) : purchased;
    return { remaining: Math.max(bookingGoal - completed - initial - reserved, 0),
        unit: isNewLessonFormat() ? 'cours' : 'heures' };
}
window.getStudentDrivingBalance = getStudentDrivingBalance;

function renderStats() {
    const completedEl = document.getElementById('hoursCompleted');
    const remainingEl = document.getElementById('hoursRemaining');
    const nextSessionEl = document.getElementById('nextSession');
    const instructorEl = document.getElementById('favoriteInstructor');
    const completedTitle = completedEl?.closest('.stat-card')?.querySelector('h3');
    const remainingTitle = remainingEl?.closest('.stat-card')?.querySelector('h3');
    if (completedTitle) completedTitle.textContent = isNewLessonFormat() ? 'Cours réalisés' : 'Heures réalisées';
    if (remainingTitle) remainingTitle.textContent = Number.isSafeInteger(dashboardState.professionalPaidCourses)
        ? 'Cours réservables' : isNewLessonFormat() ? 'Cours restants' : 'Heures restantes';

    // Ajouter les heures initiales aux heures complétées
    const totalCompleted = dashboardState.completedHours + (dashboardState.initialCompletedHours || 0);
    
    if (completedEl) completedEl.textContent = formatDrivingUnits(totalCompleted);
    if (remainingEl) {
        const balance = getStudentDrivingBalance();
        remainingEl.textContent = balance ? formatDrivingUnits(balance.remaining) : '--';
    }

    const upcoming = dashboardState.sessions
        .filter((s) => s.attendance_status !== 'absent' && s.attendance?.status !== 'absent' && ['upcoming', 'booked', 'pending'].includes(s.status))
        .sort((a, b) => `${a.date}T${a.start_time || ''}`.localeCompare(`${b.date}T${b.start_time || ''}`))[0];
    if (upcoming && nextSessionEl) {
        // Format date as DD/MM/YY (shorter year)
        const date = new Date(upcoming.date);
        const formattedDate = `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}/${String(date.getFullYear()).slice(-2)}`;
        // Simplify slot format: remove spaces around dash
        const slot = upcoming.slot.replace(' - ', '-');
        nextSessionEl.textContent = `${formattedDate} ${slot}${window.isStudentSessionPaymentSuspended?.(upcoming) ? ' · Suspendue' : ''}`;
    } else if (nextSessionEl) {
        nextSessionEl.textContent = '--';
    }

    if (instructorEl) {
        instructorEl.textContent = dashboardState.favoriteInstructor || '--';
    }
}
window.renderStats = renderStats;

function getInstructorPhone(instructorName) {
    if (!instructorName) return '';
    const name = instructorName.toLowerCase();
    // Chercher d'abord dans les moniteurs chargés depuis Supabase
    const instructor = INSTRUCTORS[name] || Object.values(INSTRUCTORS).find(i => i.name.toLowerCase() === name);
    if (instructor && instructor.phone) return instructor.phone;
    // Fallback pour les anciens moniteurs (instructor_bonuses)
    if (name.includes('daho')) return '06 02 45 08 11';
    if (name.includes('nail')) return '04.91.53.36.98';
    return '';
}

function renderSessionsTable() {
    renderStudentPaymentNotice();
    const releasedNotice = document.getElementById('studentTransferCancellationNotice');
    if (releasedNotice) {
        const released = dashboardState.sessions.filter(session => wasStudentSessionCancelledForTransfer(session) && isStudentSessionInFuture(session));
        releasedNotice.hidden = !released.length;
        const detail = releasedNotice.querySelector('[data-transfer-cancellation-detail]');
        if (detail) {
            if (released.length === 1) {
                const session = released[0];
                detail.textContent = `La séance du ${formatDate(session.date)} à ${session.start_time} a été annulée. Son créneau a été libéré car le virement était encore non confirmé 24 h avant le cours. Tu peux la retrouver dans ton historique.`;
            } else if (released.length > 1) {
                detail.textContent = `${released.length} séances ont été annulées car le virement était encore non confirmé 24 h avant les cours. Tu peux les retrouver dans ton historique.`;
            } else {
                detail.textContent = '';
            }
        }
    }
    const tbody = document.querySelector('#sessionsTable tbody');
    if (!tbody) return;

    if (!dashboardState.sessions.length) {
        tbody.innerHTML = `
            <tr class="sp-session-empty">
                <td colspan="7" style="text-align:center; padding: 2rem 0; color: var(--text-light);">
                    Aucune séance enregistrée pour le moment.
                </td>
            </tr>
        `;
        window.studentPortalRefreshSessions?.();
        return;
    }

    tbody.innerHTML = dashboardState.sessions.map((session) => {
        let statusClass, statusLabel;
        const absent = session.attendance_status === 'absent' || session.attendance?.status === 'absent';
        const transferCancellation = wasStudentSessionCancelledForTransfer(session);
        if (absent) {
            statusClass = 'status-chip status-missed';
            statusLabel = 'Absent · cours décompté';
        } else if (transferCancellation) {
            statusClass = 'status-chip status-missed';
            statusLabel = 'Annulée · virement non reçu';
        } else if (window.isStudentSessionPaymentSuspended?.(session)) {
            statusClass = 'status-chip status-payment-suspended';
            statusLabel = 'Suspendue';
        } else if (session.status === 'done') {
            statusClass = 'status-chip status-done';
            statusLabel = 'Réalisée';
        } else if (session.status === 'pending') {
            statusClass = 'status-chip status-pending';
            statusLabel = 'En attente';
        } else if (session.status === 'cancelled_refused') {
            statusClass = 'status-chip status-refused';
            statusLabel = 'Refusée';
        } else if (session.status === 'upcoming') {
            statusClass = 'status-chip status-upcoming';
            statusLabel = 'À venir';
        } else if (session.status === 'cancelled' || session.status === 'missed') {
            // Vérifier si c'est une annulation acceptée par l'admin
            if (session.notes && session.notes.includes('refusée')) {
                statusClass = 'status-chip status-refused';
                statusLabel = 'Refusée';
            } else if (session.penaltyApplied) {
                statusClass = 'status-chip status-missed';
                statusLabel = 'Annulée (déduite)';
            } else {
                statusClass = 'status-chip status-accepted';
                statusLabel = 'Acceptée';
            }
        } else {
            statusClass = 'status-chip status-missed';
            statusLabel = 'Annulée';
        }

        const canCancel = !absent && (session.status === 'upcoming' || session.status === 'pending') && !!session.sessionId;
        const cancelBtn = (session.status === 'upcoming' && canCancel)
            ? `<button type="button" class="btn-secondary" data-cancel-session-id="${session.sessionId}">Annuler</button>`
            : (session.status === 'pending' ? '<span style="font-size:0.8rem;color:#888;">Demande en cours</span>' : '');

        return `
            <tr data-session-status="${session.status}" data-session-attendance="${absent ? 'absent' : ''}">
                <td data-label="Date">${formatDate(session.date)}</td>
                <td data-label="Créneau">${session.slot}</td>
                <td data-label="Durée">${session.lesson_unit_minutes === 120 ? `${session.durationHours}h` : session.lesson_unit_minutes === 45 ? `${Math.round(session.durationHours / 0.75)} cours` : `${session.durationHours}h`}${session.counts_toward_balance === false && !transferCancellation ? ' · ancien contrat' : ''}</td>
                <td data-label="Moniteur">
                    <div style="font-weight: 600;">${session.instructor}</div>
                    <div style="font-size: 0.85rem; color: var(--text-light); margin-top: 2px;">
                        <i class="fas fa-phone" style="font-size: 0.75rem;"></i> ${getInstructorPhone(session.instructor)}
                    </div>
                </td>
                <td data-label="Lieu">${transferCancellation ? '—' : ['upcoming', 'pending'].includes(session.status) ? 'Métro Saint-Barnabé' : "À confirmer avec l'agence"}</td>
                <td data-label="Statut"><span class="${statusClass}">${statusLabel}</span></td>
                <td data-label="Action">${cancelBtn}</td>
            </tr>
        `;
    }).join('');

    tbody.querySelectorAll('[data-cancel-session-id]').forEach((btn) => {
        if (btn.dataset.bound === 'true') return;
        btn.dataset.bound = 'true';
        btn.addEventListener('click', () => handleCancelSession(btn.dataset.cancelSessionId));
    });
    window.studentPortalRefreshSessions?.();
}

function wasStudentSessionCancelledForTransfer(session) {
    return session.status === 'cancelled' && session.payment_cancellation_reason === 'bank_transfer_not_received';
}

function normalizeSessionForState(session) {
    const endTime = session.end_time || getEndTimeForSlot(session.start_time, session.instructor) || '10:00';
    
    // Normaliser le nom du moniteur
    let instructorName = session.instructor || 'Moniteur Auto-Ecole';
    if (instructorName && typeof instructorName === 'string') {
        // Capitaliser la premiére lettre
        instructorName = instructorName.charAt(0).toUpperCase() + instructorName.slice(1).toLowerCase();
    }
    
    return {
        sessionId: session.id || null,
        date: session.date,
        start_time: session.start_time,
        end_time: endTime,
        start_at: session.start_at,
        slot: formatTimeRange(
            (session.start_time || '08:00').replace(':', 'h'),
            endTime.replace(':', 'h')
        ),
        durationHours: session.duration_hours || session.durationHours || 2,
        lesson_contract_id: session.lesson_contract_id || null,
        lesson_unit_minutes: session.lesson_unit_minutes || dashboardState.lessonUnitMinutes,
        counts_toward_balance: session.counts_toward_balance !== false,
        instructor: instructorName,
        status: effectiveSessionStatus(session.status),
        payment_suspended: session.payment_suspended === true,
        payment_suspension_reason: session.payment_suspension_reason || null,
        payment_cancellation_reason: session.payment_cancellation_reason || null,
        attendance_status: session.attendance_status || session.attendance?.status || 'unrecorded',
        attendance: session.attendance || null,
        notes: session.notes || '',
        penaltyApplied: session.penalty_applied === true
    };
}

function getSessionStartDateTime(session) {
    if (!session) return null;
    const start = session.start_time;
    const localDate = getLocalDateFromSession(session);
    if (!start || !localDate) return null;
    const dt = new Date(`${localDate}T${start}:00`);
    return Number.isNaN(dt.getTime()) ? null : dt;
}

function calculateBusinessHoursUntil(targetDate) {
    const now = new Date();
    let current = new Date(now);
    let hoursCount = 0;
    
    while (current < targetDate) {
        const dayOfWeek = current.getDay();
        // Exclure samedi (6) et dimanche (0)
        if (dayOfWeek !== 0 && dayOfWeek !== 6) {
            hoursCount++;
        }
        current.setHours(current.getHours() + 1);
    }
    
    return hoursCount;
}

const studentCancellationRequests = new Map();

function requestStudentCancellation(reservationId) {
    if (studentCancellationRequests.has(reservationId)) return studentCancellationRequests.get(reservationId);
    const pending = (async () => {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('AUTH_REQUIRED');
        const response = await fetch('/.netlify/functions/student-cancel-slot', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ reservation_id: reservationId })
        });
        const result = await response.json().catch(() => null);
        if (token !== window.authSession?.getToken?.()) throw new Error('AUTH_REQUIRED');
        if (!response.ok || !result?.ok) throw new Error(result?.error || 'STUDENT_CANCEL_SLOT_FAILED');
        return result;
    })().finally(() => studentCancellationRequests.delete(reservationId));
    studentCancellationRequests.set(reservationId, pending);
    return pending;
}

async function handleCancelSession(sessionId) {
    if (studentCancellationRequests.has(sessionId)) return;
    const feedback = document.getElementById('bookingFeedback');
    const rawSessions = loadSessionsFromStorage();
    const session = rawSessions.find((s) => String(s.id) === String(sessionId));
    if (!session) return;

    const startDt = getSessionStartDateTime(session);
    if (!startDt) return;

    // Calculer les heures ouvrées (hors week-end) jusqu'é la séance
    const businessHoursUntil = calculateBusinessHoursUntil(startDt);
    const isFreeCancel = businessHoursUntil >= 48;

    if (isFreeCancel) {
        // Annulation > 48h (hors week-end) : confirmation simple et annulation immédiate
        const confirmed = window.confirm(
            `Annuler ce créneau ?\n\nTu annules plus de 48h é l'avance (hors week-ends) : le créneau ne sera pas déduit de ton forfait et redeviendra disponible.`
        );
        if (!confirmed) return;

        try {
            if (feedback) {
                feedback.textContent = 'Annulation en cours...';
                feedback.className = 'form-feedback info';
            }

            await requestStudentCancellation(sessionId);
            window.invalidateStudentPlanning?.();

            window.invalidateStudentSessions?.();
            const nextSessions = (dashboardState.rawSessions || rawSessions).filter((s) => String(s.id) !== String(sessionId));

            saveSessionsToStorage(nextSessions);
            dashboardState.rawSessions = nextSessions;
            dashboardState.sessions = nextSessions.map(normalizeSessionForState);
            
            computeStats();
            renderStats();
            renderSessionsTable();
            if (feedback) {
                feedback.textContent = 'Créneau annulé. Il n\'est pas déduit de ton forfait.';
                feedback.className = 'form-feedback success';
            }
            window.synchronizeConfirmedStudentBooking?.();
        } catch (err) {
            console.error('Cancel session error:', err);
            if (err.message === 'JUSTIFICATION_REQUIRED') {
                openCancelModal(sessionId);
                return;
            }
            if (feedback) {
                feedback.textContent = err.message === 'AUTH_REQUIRED'
                    ? 'Ta session a expiré. Reconnecte-toi pour annuler ta séance.'
                    : 'Annulation non confirmée. Actualise tes séances avant de réessayer.';
                feedback.className = 'form-feedback error';
            }
        }
    } else {
        // Annulation < 48h : ouvrir la modal pour demander un justificatif
        openCancelModal(sessionId);
    }
}

function openCancelModal(sessionId) {
    const modal = document.getElementById('cancelModal');
    const sessionIdInput = document.getElementById('cancelSessionId');
    if (modal && sessionIdInput) {
        sessionIdInput.value = sessionId;
        modal.classList.add('active');
    }
}

function closeCancelModal() {
    const modal = document.getElementById('cancelModal');
    if (modal) {
        modal.classList.remove('active');
        document.getElementById('cancelReason').value = '';
        document.getElementById('cancelJustification').value = '';
    }
}

function fileToBase64(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(file);
    });
}

async function handleCancelJustificationSubmit(event) {
    event.preventDefault();
    
    const sessionId = document.getElementById('cancelSessionId').value;
    const reason = document.getElementById('cancelReason').value.trim();
    const fileInput = document.getElementById('cancelJustification');
    const file = fileInput.files[0];
    const feedback = document.getElementById('bookingFeedback');
    
    if (!sessionId || !reason || !file) {
        alert('Veuillez remplir tous les champs et joindre un justificatif.');
        return;
    }

    // Vérifier la taille du fichier (max 5 Mo)
    if (file.size > 5 * 1024 * 1024) {
        alert('Le fichier est trop volumineux. Taille maximale : 5 Mo.');
        return;
    }

    try {
        const submitBtn = event.target.querySelector('button[type="submit"]');
        if (submitBtn) {
            submitBtn.disabled = true;
            submitBtn.textContent = 'Envoi en cours...';
        }

        // Convertir le fichier en Base64
        const fileBase64 = await fileToBase64(file);
        const user = dashboardState.user || getStoredUser();

        // Récupérer les infos de la session pour les enregistrer
        const rawSessions = loadSessionsFromStorage();
        const session = rawSessions.find((s) => String(s.id) === String(sessionId));
        
        const token = window.authSession?.getToken?.();
        if (!token) {
            throw new Error('AUTH_REQUIRED');
        }

        const response = await fetch('/.netlify/functions/student-cancellation-request', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                reservation_id: sessionId,
                user_name: `${user?.prenom || ''} ${user?.nom || ''}`.trim(),
                reason,
                justification_file: fileBase64,
                justification_filename: file.name
            })
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.ok) {
            console.error('Error saving cancellation request:', result);
            throw new Error(result?.error || 'STUDENT_CANCELLATION_REQUEST_FAILED');
        }

        // Mettre é jour le statut de la session en "pending" (en attente)
        const nextSessions = rawSessions.map((s) => {
            if (String(s.id) !== String(sessionId)) return s;
            return { ...s, status: 'pending', cancellation_pending: true };
        });

        saveSessionsToStorage(nextSessions);
        dashboardState.rawSessions = nextSessions;
        dashboardState.sessions = nextSessions.map(normalizeSessionForState);

        computeStats();
        renderStats();
        renderSessionsTable();

        closeCancelModal();

        if (feedback) {
            feedback.textContent = 'Demande d\'annulation envoyée. Vous serez informé(e) de la décision par email.';
            feedback.className = 'form-feedback success';
        }

        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Envoyer la demande';
        }
    } catch (err) {
        console.error('Cancel justification submit error:', err);
        alert('Erreur lors de l\'envoi de la demande. Veuillez réessayer.');
        const submitBtn = event.target.querySelector('button[type="submit"]');
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.textContent = 'Envoyer la demande';
        }
    }
}

function initCancelModal() {
    const closeBtn = document.getElementById('closeCancelModal');
    const cancelBtn = document.getElementById('cancelModalCancel');
    const form = document.getElementById('cancelJustificationForm');
    const modal = document.getElementById('cancelModal');

    if (closeBtn) closeBtn.addEventListener('click', closeCancelModal);
    if (cancelBtn) cancelBtn.addEventListener('click', closeCancelModal);
    if (form) form.addEventListener('submit', handleCancelJustificationSubmit);
    if (modal) {
        modal.addEventListener('click', (e) => {
            if (e.target === modal) closeCancelModal();
        });
    }
}

function getSessionStorageKey() {
    const user = dashboardState.user || getStoredUser();
    const email = user?.email || 'unknown';
    return `ae_sessions_${email}`;
}

function loadSessionsFromStorage() {
    try {
        const key = getSessionStorageKey();
        const raw = localStorage.getItem(key);
        if (!raw) return [];
        const sessions = JSON.parse(raw);
        return Array.isArray(sessions) ? sessions : [];
    } catch (error) {
        console.warn('Impossible de lire les sessions :', error);
        return [];
    }
}

function saveSessionsToStorage(sessions) {
    // Dédoublonner avant de sauvegarder
    const uniqueSessions = [];
    const seenIds = new Set();
    (sessions || []).forEach(session => {
        if (session && session.id && !seenIds.has(session.id)) {
            seenIds.add(session.id);
            uniqueSessions.push(session);
        }
    });
    
    const key = getSessionStorageKey();
    localStorage.setItem(key, JSON.stringify(uniqueSessions,
        (field, value) => ['payment_suspended', 'payment_suspension_reason'].includes(field) ? undefined : value));
    
    if (uniqueSessions.length !== (sessions || []).length) {
        console.warn('?? Doublons supprimés lors de la sauvegarde:', (sessions || []).length - uniqueSessions.length);
    }
}

async function fetchBookedSlotsFromSupabase(month = null) {
    const context = planningContextKey();
    if (pendingPlanningRequests.has(context)) return pendingPlanningRequests.get(context);
    const pending = loadBookedSlotsFromSupabase(month);
    pendingPlanningRequests.set(context, pending);
    try {
        return await pending;
    } finally {
        if (pendingPlanningRequests.get(context) === pending) pendingPlanningRequests.delete(context);
    }
}

async function loadBookedSlotsFromSupabase(month = null) {
    try {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const weekStart = startOfWeek(today);
        weekStart.setDate(weekStart.getDate() + (dashboardState.weekOffset * 7));
        const weekEnd = new Date(weekStart);
        weekEnd.setDate(weekStart.getDate() + 7);
        
        console.log('?? Plage de recherche des créneaux réservés:');
        console.log('  - Début:', weekStart.toISOString(), '?', weekStart.toLocaleDateString('fr-FR'));
        console.log('  - Fin:', weekEnd.toISOString(), '?', weekEnd.toLocaleDateString('fr-FR'));
        console.log('  - Offset semaine:', dashboardState.weekOffset);

        // Récupérer les créneaux réservés via la table reservations
        // Filtrer seulement les réservations confirmées (status = upcoming, completed, done)
        // ET vérifier que le slot n'est pas 'available' (sinon c'est une réservation annulée)
        // IMPORTANT: Ne pas afficher les réservations de l'éléve actuel comme "réservées"
        const currentUser = dashboardState.user || getStoredUser();
        const currentUserEmail = currentUser?.email;
        
        // Récupérer le nom du moniteur actif
        const activeInstructor = INSTRUCTORS[dashboardState.activeInstructorKey];
        const activeInstructorName = activeInstructor?.name;
        
        console.log('?? Moniteur actif:', activeInstructorName);

        const token = window.authSession?.getToken?.();
        const instructorNames = month ? [...new Set((month.instructors || []).flatMap(([, instructor]) =>
            [instructor.name, instructor.planningName].filter(Boolean)))] : [];
        if (month && !instructorNames.length) return { ids: new Set(), slots: [] };
        if (token && (month || activeInstructorName)) {
            const params = new URLSearchParams({
                type: month ? 'calendar-month' : 'booked-slots',
                start: (month?.start || weekStart).toISOString(),
                end: (month?.end || weekEnd).toISOString()
            });
            if (month) params.set('instructors', JSON.stringify(instructorNames));
            else params.set('instructor', activeInstructorName);
            const response = await fetch(`/.netlify/functions/student-planning-data?${params.toString()}`, {
                headers: { Authorization: `Bearer ${token}` },
                cache: 'no-store'
            });
            const result = await response.json().catch(() => null);
            if (response.ok && result?.ok && (!month || (result.range?.start === params.get('start')
                && result.range?.end === params.get('end')))) {
                const ids = new Set();
                const slots = [];
                (result.items || []).forEach(slot => {
                    const d = new Date(slot.start_at);
                    const endD = new Date(slot.end_at);
                    if (Number.isNaN(d.getTime()) || Number.isNaN(endD.getTime())) return;
                    const dateStr = toInputDate(d);
                    const startStr = `${padNumber(d.getHours())}:${padNumber(d.getMinutes())}`;
                    const endStr = `${padNumber(endD.getHours())}:${padNumber(endD.getMinutes())}`;
                    const slotId = buildSlotId(dateStr, startStr);
                    // The single-instructor legacy grid uses IDs without a teacher component.
                    // The pooled calendar instead checks the returned busy ranges per teacher.
                    if (!month && slot.status === 'booked') ids.add(slotId);
                    slots.push({
                        id: slotId,
                        slotUuid: slot.id,
                        date: dateStr,
                        start: startStr,
                        end: endStr,
                        instructor: month?.instructors.find(([, instructor]) => [instructor.name, instructor.planningName]
                            .includes(slot.instructor))?.[1].name || slot.instructor,
                        dayLabel: d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' }),
                        label: `${startStr.replace(':', 'h')} - ${endStr.replace(':', 'h')}`,
                        adminOpening: slot.status === 'available' && String(slot.notes || '').includes('[ADMIN_OPEN]'),
                        isBooked: slot.status === 'booked',
                        isPermis: slot.status === 'permis',
                        isIndisponible: slot.status === 'indisponible'
                    });
                });
                return { ids, slots };
            }
            console.warn('student-planning-data booked-slots unavailable:', result?.error || response.status);
            return { ids: new Set(), slots: [], failed: true };
        }

        if (month || !window.supabaseClient) return { ids: new Set(), slots: [], failed: true };
        
        let query = window.supabaseClient
            .from('reservations')
            .select('slot_id, status, email, slots!inner(start_at, end_at, instructor, status)')
            .in('status', ['upcoming', 'completed', 'done'])
            .neq('slots.status', 'available')
            .gte('slots.start_at', weekStart.toISOString())
            .lt('slots.start_at', weekEnd.toISOString());
        
        // Filtrer par moniteur actif si défini
        if (activeInstructorName) {
            query = query.eq('slots.instructor', activeInstructorName);
        }
        
        const { data, error } = await query;
        
        // Récupérer aussi les créneaux bloqués pour permis et indisponibles
        let blockedQuery = window.supabaseClient
            .from('slots')
            .select('id, start_at, end_at, instructor, status')
            .in('status', ['booked', 'permis', 'indisponible'])
            .gte('start_at', weekStart.toISOString())
            .lt('start_at', weekEnd.toISOString());
        
        // Filtrer par moniteur actif si défini
        if (activeInstructorName) {
            blockedQuery = blockedQuery.eq('instructor', activeInstructorName);
        }
        
        const { data: blockedSlots, error: blockedError } = await blockedQuery;
        
        if (blockedError) {
            console.warn('Erreur récupération créneaux bloqués:', blockedError);
            return { ids: new Set(), slots: [], failed: true };
        } else if (blockedSlots && blockedSlots.length > 0) {
            console.log('?? Créneaux bloqués (permis + indisponible):', blockedSlots.length);
        }

        if (error) {
            console.warn('Supabase slots fetch error:', error);
            return { ids: new Set(), slots: [], failed: true };
        }

        console.log('?? Réservations trouvées dans Supabase:', data?.length || 0);
        if (data && data.length > 0) {
            console.log('?? Exemple de réservation:', data[0]);
        }

        const ids = new Set();
        const slots = [];
        const ownBookedSlotIds = new Set(
            (data || [])
                .filter((reservation) => currentUserEmail && reservation.email === currentUserEmail)
                .map((reservation) => reservation.slot_id)
        );
        (data || []).forEach((reservation) => {
            // IMPORTANT: Ignorer les réservations de l'éléve actuel
            // Elles ne doivent pas étre marquées comme "réservées" dans le planning
            if (currentUserEmail && reservation.email === currentUserEmail) {
                console.log(`?? SKIP: Réservation de l'éléve actuel ignorée`);
                return;
            }
            
            const slot = reservation.slots;
            if (!slot || !slot.start_at) return;
            
            // CRITIQUE: Vérifier que le slot n'est pas 'available'
            // Si le slot est 'available', cela signifie que la réservation a été annulée
            // et le créneau est redevenu libre
            if (slot.status === 'available') {
                console.log(`?? SKIP: Créneau avec status 'available' ignoré (réservation annulée)`);
                return;
            }
            
            const d = new Date(slot.start_at);
            const endD = new Date(slot.end_at);
            if (Number.isNaN(d.getTime())) return;
            
            // CRITIQUE: Ignorer les créneaux de Daho avant le 1er mai 2026
            // Car Daho est disponible é partir du 1er mai 2026
            const mayFirst2026 = new Date('2026-05-01T00:00:00');
            if (slot.instructor === 'Daho' && d < mayFirst2026) {
                console.log(`?? SKIP: Créneau Daho avant le 1er mai ignoré (${toInputDate(d)} ${padNumber(d.getHours())}:${padNumber(d.getMinutes())})`);
                return;
            }

            const dateStr = toInputDate(d);
            const startStr = `${padNumber(d.getHours())}:${padNumber(d.getMinutes())}`;
            const endStr = `${padNumber(endD.getHours())}:${padNumber(endD.getMinutes())}`;
            const slotId = buildSlotId(dateStr, startStr);
            
            console.log(`?? Créneau réservé: ${dateStr} ${startStr} ? ID: ${slotId} (Instructeur: ${slot.instructor}, Status: ${slot.status})`);
            
            if (slot.status === 'booked') ids.add(slotId);
            slots.push({
                id: slotId,
                slotUuid: slot.id,
                date: dateStr,
                start: startStr,
                end: endStr,
                instructor: slot.instructor,
                dayLabel: d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' }),
                label: `${startStr.replace(':', 'h')} - ${endStr.replace(':', 'h')}`,
                isBooked: slot.status === 'booked'
            });
        });
        
        // Ajouter les créneaux bloqués pour permis et indisponibles é la liste des créneaux réservés
        (blockedSlots || []).forEach(slot => {
            if (!slot || !slot.start_at) return;
            if (slot.status === 'booked' && ownBookedSlotIds.has(slot.id)) return;
            
            const d = new Date(slot.start_at);
            const endD = new Date(slot.end_at);
            if (Number.isNaN(d.getTime())) return;

            const dateStr = toInputDate(d);
            const startStr = `${padNumber(d.getHours())}:${padNumber(d.getMinutes())}`;
            const endStr = `${padNumber(endD.getHours())}:${padNumber(endD.getMinutes())}`;
            const slotId = buildSlotId(dateStr, startStr);
            
            console.log(`?? Créneau bloqué (permis): ${dateStr} ${startStr} ? ID: ${slotId} (Instructeur: ${slot.instructor})`);
            
            if (slot.status === 'booked') ids.add(slotId);
            slots.push({
                id: slotId,
                date: dateStr,
                start: startStr,
                end: endStr,
                instructor: slot.instructor,
                dayLabel: d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'long' }),
                label: `${startStr.replace(':', 'h')} - ${endStr.replace(':', 'h')}`,
                isBooked: slot.status === 'booked',
                isPermis: slot.status === 'permis',
                isIndisponible: slot.status === 'indisponible'
            });
        });

        console.log('?? IDs de créneaux réservés:', Array.from(ids));
        return { ids, slots };
    } catch (err) {
        console.warn('Supabase slots fetch exception:', err);
        return { ids: new Set(), slots: [], failed: true };
    }
}

let studentSessionRevision = 0;
let studentSessionRequest = null;
let verifiedStudentPackProfile = null;
let studentPackProfileRevision = 0;

function getVerifiedStudentPackProfile() {
    const token = window.authSession?.getToken?.();
    if (!token || verifiedStudentPackProfile?.token !== token || verifiedStudentPackProfile.email !== dashboardState.user?.email) return undefined;
    return verifiedStudentPackProfile.onboarding;
}
window.getVerifiedStudentPackProfile = getVerifiedStudentPackProfile;
window.isStudentPackProfileStale = () => getVerifiedStudentPackProfile() !== undefined && verifiedStudentPackProfile.stale === true;

window.acceptVerifiedStudentPackOnboarding = (onboarding, token) => {
    const email = dashboardState.user?.email;
    if (!email || !token || token !== window.authSession?.getToken?.()) return false;
    studentPackProfileRevision++;
    verifiedStudentPackProfile = { token, email, onboarding };
    dashboardState.user.professional_onboarding = onboarding;
    window.renderStudentProfile?.();
    return true;
};

function invalidateStudentSessions() {
    studentSessionRevision++;
    invalidateStudentPlanning();
}
window.invalidateStudentSessions = invalidateStudentSessions;

function fetchSessions(user, options) {
    const token = window.authSession?.getToken?.();
    const promise = loadSessions(user, options);
    const request = { token, email: user?.email, promise };
    studentSessionRequest = request;
    const clearRequest = () => { if (studentSessionRequest === request) studentSessionRequest = null; };
    promise.then(clearRequest, clearRequest);
    return promise;
}

window.refreshStudentPackProfile = () => {
    const token = window.authSession?.getToken?.();
    const user = dashboardState.user;
    if (!token || !user?.email) return Promise.resolve(false);
    if (studentSessionRequest?.token === token && studentSessionRequest.email === user.email) return studentSessionRequest.promise;
    return fetchSessions(user, { refreshPlanning: false });
};

async function loadSessions(user, { refreshPlanning = true } = {}) {
    const revision = ++studentSessionRevision;
    const tokenAtStart = window.authSession?.getToken?.() || '';
    const packProfileRevision = studentPackProfileRevision;
    const previousPackProfile = studentPackProfileSignature();
    const currentRequest = () => revision === studentSessionRevision
        && tokenAtStart === (window.authSession?.getToken?.() || '')
        && String(user?.email || '').toLowerCase() === String(dashboardState.user?.email || '').toLowerCase();
    invalidateStudentPlanning();
    const now = new Date();
    let loadedFromServer = false;
    let sessionRejected = false;
    let currentPackOnboarding;
    dashboardState.balanceLoaded = false;

    if (window.authSession?.getToken && user?.email) {
        try {
            const token = window.authSession.getToken();
            if (token) {
                const response = await fetch('/.netlify/functions/student-dashboard-data', {
                    headers: { Authorization: `Bearer ${token}` },
                    cache: 'no-store',
                    signal: globalThis.AbortSignal?.timeout?.(8000)
                });
                sessionRejected = response.status === 401 || response.status === 403;
                const result = await response.json().catch(() => null);
                if (!currentRequest()) return false;
                if (response.ok && result?.ok) {
                    const serverUser = result.user || {};
                    if (Object.hasOwn(serverUser, 'professional_onboarding')) {
                        currentPackOnboarding = serverUser.professional_onboarding;
                    } else if (typeof serverUser.professional_pack_review === 'boolean') {
                        // The previous authenticated dashboard already distinguishes applicants from ordinary packs.
                        currentPackOnboarding = null;
                    }
                    dashboardState.packPurchases = result.pack_purchases || [];
                    dashboardState.pendingPackChanges = result.pending_pack_changes || [];
                    dashboardState.lessonContractHistory = result.lesson_contract_history || [];
                    dashboardState.packPurchaseEnabled = result.pack_purchase_enabled === true;
                    dashboardState.user = {
                        ...user,
                        ...serverUser,
                        professional_onboarding: packProfileRevision === studentPackProfileRevision
                            ? currentPackOnboarding : getVerifiedStudentPackProfile(),
                        forfait: serverUser.forfait || user.forfait,
                        pack: serverUser.pack || user.pack
                    };
                    dashboardState.lessonUnitMinutes = Number(
                        serverUser.lesson_unit_minutes
                        || dashboardState.user.lesson_unit_minutes
                        || (isCourseBasedPack(dashboardState.user.forfait || dashboardState.user.pack) ? 45 : 120)
                    );
                    dashboardState.hoursGoal = Number(result.totals?.hours_goal ?? serverUser.hours_goal ?? 0);
                    dashboardState.professionalPaidCourses = Number.isSafeInteger(result.totals?.professional_paid_courses)
                        ? result.totals.professional_paid_courses : null;
                    dashboardState.initialCompletedHours = Number(result.totals?.hours_completed_initial || serverUser.hours_completed_initial || 0);

                    const serverSessions = (result.sessions || []).map((session) => ({
                        ...session,
                        durationHours: session.duration_hours,
                        slot: `${session.start_time} - ${session.end_time}`
                    }));
                    const storedSessions = loadSessionsFromStorage();
                    const serverIds = new Set(serverSessions.map((session) => String(session.id)));
                    const localOnlySessions = storedSessions.filter((session) => {
                        if (serverIds.has(String(session.id))) return false;
                        return session.status === 'cancelled_refused' || session.status === 'cancelled_pending';
                    });

                    dashboardState.rawSessions = [...serverSessions, ...localOnlySessions];
                    saveSessionsToStorage(dashboardState.rawSessions);
                    localStorage.setItem('ae_user', JSON.stringify(dashboardState.user));
                    loadedFromServer = true;
                } else {
                    console.warn('student-dashboard-data unavailable:', result?.error || response.status);
                }
            }
        } catch (error) {
            console.warn('student-dashboard-data error:', error);
        }
    }
    
    if (!currentRequest()) return false;
    // Charger les sessions directement depuis Supabase
    if (!loadedFromServer && window.supabaseClient && user?.email) {
        try {
            console.log('?? Chargement des réservations pour:', user.email);
            const { data: reservations, error: fetchError } = await window.supabaseClient
                .from('reservations')
                .select(`
                    *,
                    slots (
                        start_at,
                        end_at,
                        instructor
                    )
                `)
                .eq('email', user.email);
            if (!currentRequest()) return false;
            
            if (fetchError) {
                console.error('Error fetching reservations:', fetchError);
            }
            
            console.log('?? Réservations trouvées:', (reservations || []).length);
            if (reservations && reservations.length > 0) {
                console.log('?? Exemple de réservation avec slot:', reservations[0]);
            }
            
            // Construire les sessions depuis Supabase
            const sessions = (reservations || []).map(reservation => {
                const slot = reservation.slots;
                
                if (!slot) {
                    console.warn('Réservation sans slot:', reservation.id);
                    return null;
                }
                
                // Extraire date et heures depuis start_at et end_at
                const startAt = new Date(slot.start_at);
                const endAt = new Date(slot.end_at);
                const startParis = parisSessionParts(startAt);
                const endParis = parisSessionParts(endAt);
                const date = `${startParis.year}-${startParis.month}-${startParis.day}`;
                const start_time = `${startParis.hour}:${startParis.minute}`;
                const end_time = `${endParis.hour}:${endParis.minute}`;
                const duration_hours = (endAt - startAt) / (1000 * 60 * 60);
                
                // Label elapsed lessons without changing their database status.
                const status = effectiveSessionStatus(reservation.status, endAt, now);
                
                return {
                    id: reservation.id,
                    date: date,
                    start_time: start_time,
                    end_time: end_time,
                    duration_hours: duration_hours,
                    lesson_contract_id: reservation.lesson_contract_id || null,
                    lesson_unit_minutes: reservation.lesson_unit_minutes || null,
                    counts_toward_balance: (reservation.lesson_contract_id || null) === (user.active_lesson_contract_id || null),
                    instructor: slot.instructor,
                    status: status,
                    notes: reservation.notes
                };
            }).filter(s => s !== null);
            
            // Ajouter les sessions locales (cancelled_refused + upcoming non trouvées en base)
            const storedSessions = loadSessionsFromStorage();
            const supabaseIds = new Set(sessions.map(s => String(s.id)));
            
            // Une séance absente de la base ne doit jamais réapparaître depuis le cache local.
            const localOnlySessions = storedSessions.filter(s => {
                if (!supabaseIds.has(String(s.id))) {
                    return s.status === 'cancelled_refused' || s.status === 'cancelled_pending' || wasStudentSessionCancelledForTransfer(s);
                }
                return false;
            });
            
            const allSessions = [...sessions, ...localOnlySessions];
            
            console.log('?? Total sessions:', allSessions.length, '(Supabase:', sessions.length, '+ Local:', localOnlySessions.length + ')');
            
            saveSessionsToStorage(allSessions);
            dashboardState.rawSessions = allSessions;
        } catch (err) {
            if (!currentRequest()) return false;
            console.warn('Error fetching sessions from Supabase:', err);
            dashboardState.rawSessions = loadSessionsFromStorage();
        }
    } else if (!loadedFromServer) {
        dashboardState.rawSessions = loadSessionsFromStorage();
    }
    
    if (!currentRequest()) return false;
    if (packProfileRevision === studentPackProfileRevision) {
        if (loadedFromServer && currentPackOnboarding !== undefined) {
            verifiedStudentPackProfile = { token: tokenAtStart, email: dashboardState.user?.email, onboarding: currentPackOnboarding };
        } else if (sessionRejected || getVerifiedStudentPackProfile() === undefined) {
            verifiedStudentPackProfile = null;
        } else {
            verifiedStudentPackProfile = { ...verifiedStudentPackProfile, stale: true };
        }
    }
    dashboardState.sessions = dashboardState.rawSessions.map(normalizeSessionForState);
    dashboardState.favoriteInstructor = dashboardState.sessions[0]?.instructor || dashboardState.favoriteInstructor;

    updateInstructorSelect();
    createInstructorCards();
    // Show the verified balance and lesson history without waiting for the planning query.
    dashboardState.balanceLoaded = loadedFromServer;
    computeStats();
    hydrateHeader(dashboardState.user || user);
    renderStats();
    renderSessionsTable();
    if (previousPackProfile !== studentPackProfileSignature()) window.renderStudentProfile?.();
    window.studentJourney?.refreshUpcomingPaymentStatus?.();
    renderInstructorToggle();
    updateCalendarIframe();
    if (refreshPlanning) await refreshSlotsForCurrentWeek();
    return loadedFromServer;
}

function studentPackProfileSignature() {
    const onboarding = getVerifiedStudentPackProfile();
    if (onboarding === undefined) return '';
    const user = dashboardState.user;
    return JSON.stringify([onboarding, verifiedStudentPackProfile.stale === true, user?.professional_pack_review, user?.professional_pack_renewal_available,
        user?.professional_pack_renewal_reason, dashboardState.packPurchaseEnabled, user?.forfait, dashboardState.hoursGoal,
        dashboardState.completedHours, dashboardState.reservedHours, dashboardState.packPurchases, dashboardState.pendingPackChanges]);
}

function synchronizeConfirmedStudentBooking() {
    // Refresh after the committed mutation without extending the confirmation wait.
    // The balance stays unavailable until the protected dashboard confirms its contract.
    dashboardState.balanceLoaded = false;
    dashboardState.planningLoading = true;
    renderStats();
    renderSlotGrid();
    return fetchSessions(dashboardState.user).catch(error => {
        console.warn('Student booking synchronization:', error);
        dashboardState.planningLoading = false;
        dashboardState.planningError = true;
        renderSlotGrid();
        return false;
    });
}
window.synchronizeConfirmedStudentBooking = synchronizeConfirmedStudentBooking;
window.refreshStudentSessions = async () => {
    const [verified] = await Promise.all([synchronizeConfirmedStudentBooking(), refreshFirstBookingGate()]);
    return verified;
};

function requireAuth() {
    const user = getStoredUser();
    if (!user) {
        window.location.replace('connexion.html?redirect=espace-eleve.html');
        return null;
    }
    return user;
}

async function refreshUserProfile(user) {
    if (!window.supabaseClient || !user || !user.email) return user;
    try {
        const { data, error } = await window.supabaseClient
            .from('users')
            .select('id, prenom, nom, email, telephone, forfait')
            .ilike('email', user.email)
            .limit(1)
            .maybeSingle();
        if (!error && data) {
            const updated = {
                ...user,
                nom: data.nom,
                telephone: data.telephone,
                prenom: data.prenom,
                forfait: data.forfait,
                lesson_unit_minutes: data.lesson_unit_minutes || user.lesson_unit_minutes || (isCourseBasedPack(data.forfait || user.forfait) ? 45 : 120)
            };
            dashboardState.lessonUnitMinutes = Number(updated.lesson_unit_minutes || 120);
            localStorage.setItem('ae_user', JSON.stringify(updated));
            dashboardState.user = updated;
            
            // Récupérer le pack de l'utilisateur pour définir l'objectif d'heures
            await fetchUserPackAndSetGoal(data.forfait);
            
            return updated;
        }
    } catch (e) {
        console.warn('refreshUserProfile error:', e);
    }
    return user;
}

async function legacyFetchUserPackAndSetGoal(forfait) {
    try {
        console.log('?? Pack récupéré depuis users.forfait:', forfait);
        
        // Récupérer les heures depuis inscription_notifications
        const user = dashboardState.user;
        if (user && user.email) {
            // Récupérer toutes les inscriptions de l'utilisateur (triées par date décroissante)
            const { data: inscriptions, error: inscError } = await window.supabaseClient
                .from('inscription_notifications')
                .select('hours_purchased, pack, created_at')
                .eq('user_email', user.email)
                .order('created_at', { ascending: false });
            
            if (!inscError && inscriptions && inscriptions.length > 0) {
                // Calculer le total des heures achetées
                const totalHoursPurchased = inscriptions.reduce((sum, ins) => {
                    return sum + (ins.hours_purchased || 0);
                }, 0);
                
                dashboardState.hoursGoal = totalHoursPurchased;
                console.log('? Total heures achetées depuis inscription_notifications:', dashboardState.hoursGoal);
                
                // Packs sans heures de conduite : toujours 0h
                const packsWithoutDriving = ['code'];
                const latestPack = inscriptions[0].pack;
                if (packsWithoutDriving.includes(latestPack)) {
                    dashboardState.hoursGoal = 0;
                    console.log('? Forfait', latestPack, '? 0 cours de conduite');
                }
            } else {
                console.warn('?? Aucune inscription trouvée dans inscription_notifications');
            }
            
            // Récupérer hours_completed_initial depuis users
            const { data: userData, error: userError } = await window.supabaseClient
                .from('users')
                .select('hours_completed_initial')
                .eq('email', user.email)
                .maybeSingle();
            
            if (!userError && userData) {
                console.log('?? hours_completed_initial dans la DB:', userData.hours_completed_initial);
                
                if (userData.hours_completed_initial !== null && userData.hours_completed_initial !== undefined) {
                    dashboardState.initialCompletedHours = userData.hours_completed_initial;
                    console.log('? Heures déjé effectuées avant inscription:', dashboardState.initialCompletedHours);
                } else {
                    dashboardState.initialCompletedHours = 0;
                    console.log('?? Aucune heure initiale trouvée, défaut é 0');
                }
            }
            
            if (dashboardState.hoursGoal !== undefined && dashboardState.hoursGoal > 0) return;
        }
        
        // Fallback to pack-based mapping if hours_goal not in DB
        if (forfait) {
            // Définir les heures par forfait
            const packHours = {
                'code': 0,              // Code de la route uniquement, pas de conduite
                'aac': 20,
                'supervisee': 20,
                'boite-auto': 13,
                'chill': 20,
                'chill-auto': 13,
                'zen': 20,
                'zen-auto': 13,
                'am': 8,
                'second-chance': 6
            };
            
            dashboardState.hoursGoal = packHours[forfait] !== undefined ? packHours[forfait] : 20;
            console.log('? Pack détecté:', forfait, '- Objectif heures (fallback):', dashboardState.hoursGoal);
        } else {
            console.warn('?? Aucun forfait trouvé, utilisation de 20h par défaut');
            dashboardState.hoursGoal = 20;
        }
        
        if (!dashboardState.initialCompletedHours) {
            dashboardState.initialCompletedHours = 0;
        }
    } catch (e) {
        console.error('? fetchUserPackAndSetGoal error:', e);
        dashboardState.hoursGoal = 20;
        dashboardState.initialCompletedHours = 0;
    }
}

async function fetchUserPackAndSetGoal(forfait) {
    const user = dashboardState.user;
    if (!user?.email || !window.supabaseClient) {
        dashboardState.hoursGoal = 0;
        dashboardState.initialCompletedHours = 0;
        return;
    }

    try {
        // `hours_goal` is updated exclusively by the server after a verified
        // payment. Pending or rejected registration notifications never count.
        const { data, error } = await window.supabaseClient
            .from('users')
            .select('hours_goal, hours_completed_initial, forfait')
            .ilike('email', user.email)
            .maybeSingle();
        if (error) throw error;

        const legacyHours = {
            code: 0,
            'code-etudiant': 0,
            'code-classique': 0,
            aac: 20,
            supervisee: 20,
            'boite-auto': 13,
            am: 8,
            '20h': 20,
            chill: 20,
            accelere: 20,
            'second-chance': 6
        };
        const selectedForfait = data?.forfait || forfait;
        const storedGoal = Number(data?.hours_goal);
        dashboardState.hoursGoal = Number.isFinite(storedGoal) && storedGoal >= 0
            ? storedGoal
            : (legacyHours[selectedForfait] ?? 0);

        const initialHours = Number(data?.hours_completed_initial);
        dashboardState.initialCompletedHours = Number.isFinite(initialHours) && initialHours >= 0
            ? initialHours
            : 0;
        dashboardState.lessonUnitMinutes = Number(data?.lesson_unit_minutes || user.lesson_unit_minutes || (isCourseBasedPack(selectedForfait) ? 45 : 120));
    } catch (error) {
        console.error('Impossible de charger le solde d\'heures:', error);
        dashboardState.hoursGoal = 0;
        dashboardState.initialCompletedHours = 0;
    }
}

function hydrateHeader(user) {
    const nameEl = document.getElementById('studentName');
    const emailEl = document.getElementById('studentEmail');
    if (nameEl) nameEl.textContent = user.prenom || 'éléve';
    if (emailEl) emailEl.textContent = user.email || '';
}

function handleBookingSubmission(event) {
    event.preventDefault();
    if (dashboardState.bookingSubmitting) return;
    if (dashboardState.studentPaymentBookingBlocked) {
        focusStudentPaymentBookingNotice();
        return;
    }
    const form = event.currentTarget;
    const feedback = document.getElementById('bookingFeedback');
    if (feedback?.dataset) delete feedback.dataset.earlyStartRequired;
    if (dashboardState.studentContractGate?.blocked || dashboardState.studentContractGateState === 'error') {
        renderFirstBookingGate();
        if (feedback) {
            feedback.textContent = dashboardState.studentContractGateState === 'error'
                ? 'Vérifie ton contrat avec le bouton Réessayer avant de réserver.'
                : studentContractGateMessage(dashboardState.studentContractGate);
            feedback.className = 'form-feedback info';
        }
        document.getElementById('firstBookingEvaluationGate')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        return;
    }
    const bookingGateState = dashboardState.firstBookingGateState;
    if (dashboardState.firstBookingGate?.blocked || ['loading', 'error', 'payment-error'].includes(bookingGateState)) {
        renderFirstBookingGate();
        if (feedback) {
            feedback.textContent = bookingGateState === 'payment-error'
                ? 'Réessaie la vérification de ton paiement avant de réserver.'
                : bookingGateState === 'error'
                ? 'Vérifie ta fiche de départ avec le bouton Réessayer avant de réserver.'
                : bookingGateState === 'loading'
                    ? 'Vérification de ta fiche de départ en cours…'
                    : 'Complète ta fiche générale avant de réserver ton premier cours.';
            feedback.className = 'form-feedback info';
        }
        document.getElementById('firstBookingEvaluationGate')?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
        return;
    }
    if (dashboardState.planningLoading || dashboardState.planningError) {
        if (feedback) {
            feedback.textContent = 'Attends la vérification des créneaux avant de réserver.';
            feedback.className = 'form-feedback info';
        }
        return;
    }
    if (!getStudentDrivingBalance()) {
        if (feedback) {
            feedback.textContent = 'Vérification de ton solde en cours. Actualise tes séances si la vérification ne se termine pas.';
            feedback.className = 'form-feedback info';
        }
        return;
    }
    if (feedback) {
        feedback.textContent = '';
        feedback.className = 'form-feedback';
    }

    const submitBtn = form.querySelector('button[type="submit"]');

    let user = dashboardState.user || getStoredUser();
    if (!user) {
        window.location.href = getLoginUrl('espace-eleve.html');
        return;
    }

    const dateValue = form.elements['date']?.value;
    const startSelection = form.elements['start']?.value || '';
    const [selectedStartValue, selectedEndValue] = startSelection.split('|');
    const startValue = selectedStartValue || startSelection;
    const instructorValue = form.elements['instructor']?.value;
    const statusValue = form.elements['status']?.value || 'upcoming';
    const notesValue = form.elements['notes']?.value?.trim();
    const courseCount = Number(form.elements['course_count']?.value || 0);
    const endValue = isNewLessonFormat() && courseCount > 0
        ? addMinutesToTime(startValue, courseCount * 45)
        : selectedEndValue || getEndTimeForSlot(startValue, instructorValue, dateValue);

    if (!dateValue || !startValue || !instructorValue || !endValue) {
        if (feedback) {
            feedback.textContent = 'Merci de remplir tous les champs obligatoires.';
            feedback.classList.add('error');
        }
        return;
    }

    dashboardState.bookingSubmitting = true;
    if (submitBtn) {
        submitBtn.dataset.bookingBeforeSubmitDisabled = String(submitBtn.disabled);
        submitBtn.disabled = true;
    }
    (async () => {
        try {
            const balance = getStudentDrivingBalance();
            if (Number.isSafeInteger(dashboardState.professionalPaidCourses) && balance
                && (balance.remaining === 0 || courseCount > balance.remaining)) {
                throw new Error(dashboardState.professionalPaidCourses === 0 ? 'PROFESSIONAL_FIRST_PAYMENT_REQUIRED' : 'PROFESSIONAL_NEXT_PAYMENT_REQUIRED');
            }
            if (isNewLessonFormat() && !bookingCourseChoices(dateValue, startValue, instructorValue).some(choice => choice.count === courseCount)) {
                throw new Error('SLOT_NOT_AVAILABLE');
            }
            if (submitBtn) {
                submitBtn.dataset.originalText = submitBtn.dataset.originalText || submitBtn.textContent;
                submitBtn.textContent = 'Confirmation...';
            }

            const startAt = new Date(`${dateValue}T${startValue}:00`);
            const endAt = new Date(`${dateValue}T${endValue}:00`);
            
            // Vérifier que ce n'est pas un dimanche (auto-école fermée)
            const bookingDay = startAt.getDay();
            if (bookingDay === 0 && !hasStudentPlanningOpening(dateValue, instructorValue, startValue, endValue)) {
                if (feedback) {
                    feedback.textContent = 'Les réservations ne sont pas possibles le dimanche.';
                    feedback.className = 'form-feedback error';
                }
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = submitBtn.dataset.originalText || 'Réserver';
                }
                return;
            }
            
            // Vérifier si l'utilisateur a un forfait avec conduite
            if (dashboardState.hoursGoal === 0) {
                if (feedback) {
                    feedback.innerHTML = `Ton forfait ne comprend pas de ${drivingUnitLabel()} de conduite.<br><a href="inscription.html" style="color: var(--primary-color); text-decoration: underline;">Acheter un pack conduite</a>`;
                    feedback.className = 'form-feedback error';
                }
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = submitBtn.dataset.originalText || 'Réserver';
                }
                return;
            }

            // Vérifier si l'utilisateur a assez de solde disponible
            const hoursToBook = (endAt - startAt) / (1000 * 60 * 60); // Durée en heures
            const unitsToBook = lessonUnitsForDuration(hoursToBook);
            const totalReservedAfter = dashboardState.reservedHours + unitsToBook;
            const remainingUnits = dashboardState.hoursGoal - dashboardState.completedHours;
            
            if (totalReservedAfter > remainingUnits) {
                const missingUnits = totalReservedAfter - remainingUnits;
                if (feedback) {
                    const missingText = `${formatDrivingUnits(missingUnits)} ${drivingUnitLabel(missingUnits > 1)}`;
                    feedback.innerHTML = `Solde insuffisant. Il te manque <strong>${missingText}</strong>.<br><a href="#" onclick="openExtraHoursPayment(${Math.ceil(missingUnits)}); return false;" style="color: var(--primary-color); text-decoration: underline;">Ajouter du solde</a>`;
                    feedback.className = 'form-feedback error';
                }
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = submitBtn.dataset.originalText || 'Réserver';
                }
                return;
            }

            const selectedSlotInfo = {
                id: buildSlotId(dateValue, startValue),
                date: dateValue,
                start: startValue,
                end: endValue,
                instructor: instructorValue
            };
            if ((dashboardState.bookedSlotIds || new Set()).has(selectedSlotInfo.id) || isSlotOverlappingBookedSlot(selectedSlotInfo)) {
                if (feedback) {
                    feedback.textContent = 'Ce créneau est déjà réservé ou bloqué sur cette plage horaire. Choisis-en un autre.';
                    feedback.className = 'form-feedback error';
                }
                await refreshSlotsForCurrentWeek({ background: form.elements.instructor?.type === 'hidden' });
                renderSlotGrid();
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = submitBtn.dataset.originalText || 'Réserver';
                }
                return;
            }

            // The booking endpoint reads the current profile, contract and balance itself.
            const token = window.authSession?.getToken?.();
            if (!token) {
                window.location.href = getLoginUrl('espace-eleve.html');
                return;
            }

            const response = await fetch('/.netlify/functions/student-book-slot', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({
                    start_at: startAt.toISOString(),
                    end_at: endAt.toISOString(),
                    instructor: instructorValue
                })
            });
            const data = await response.json().catch(() => null);
            if (token !== window.authSession?.getToken?.()) return;
            const error = !response.ok || !data?.ok ? new Error(data?.error || 'BOOKING_FAILED') : null;

            if (error) {
                error.bookingGate = data?.bookingGate;
                error.contractGate = data?.contractGate;
                throw error;
            }

            console.log('?? book_slot response:', JSON.stringify(data));

            if (!data || data.ok !== true) {
                const reason = data?.error || 'UNKNOWN_ERROR';
                console.error('? échec de book_slot:', reason);
                
                if (feedback) {
                    let errorMessage = 'Impossible de confirmer la réservation. Réessaie.';
                    
                    if (reason === 'SLOT_NOT_AVAILABLE' || reason.includes('duplicate key') || reason.includes('reservations_slot_unique')) {
                        errorMessage = 'Ce créneau vient d\'être réservé par quelqu\'un d\'autre. Choisis-en un autre.';
                    }
                    
                    feedback.textContent = errorMessage;
                    feedback.className = 'form-feedback error';
                }
                
                // Recharger les créneaux pour mettre é jour l'affichage
                await refreshSlotsForCurrentWeek();
                renderSlotGrid();
                
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = submitBtn.dataset.originalText || 'Réserver';
                }
                
                // ARRéTER ICI - Ne PAS sauvegarder en localStorage si book_slot échoue
                return;
            }
            
            // Vérifier que slot_id et reservation_id sont bien retournés
            if (!data.slot_id || !data.reservation_id) {
                console.error('? book_slot n\'a pas retourné slot_id ou reservation_id:', data);
                if (feedback) {
                    feedback.textContent = 'Erreur technique lors de la réservation. Contacte l\'auto-école.';
                    feedback.className = 'form-feedback error';
                }
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.textContent = submitBtn.dataset.originalText || 'Réserver';
                }
                return;
            }

            // Réservation créée avec succés dans Supabase
            console.log('? Réservation créée - Slot ID:', data.slot_id, 'Reservation ID:', data.reservation_id);
            
            // The server returns success only after the reservation transaction has committed.
            
            studentSessionRevision++;
            invalidateStudentPlanning();
            const sessionExists = dashboardState.rawSessions.some(s => String(s.id) === String(data.reservation_id));
            if (!sessionExists) {
                // The committed IDs confirm this lesson. Its contract and balance are
                // refreshed from the server rather than inferred from the old profile.
                const manualSession = {
                    id: data.reservation_id,
                    date: dateValue,
                    start_time: startValue,
                    end_time: endValue,
                    duration_hours: (endAt - startAt) / (1000 * 60 * 60),
                    lesson_contract_id: dashboardState.user?.active_lesson_contract_id || null,
                    lesson_unit_minutes: dashboardState.lessonUnitMinutes,
                    counts_toward_balance: false,
                    instructor: instructorValue,
                    status: 'upcoming',
                    notes: notesValue
                };
                dashboardState.rawSessions.push(manualSession);
                dashboardState.sessions.push(normalizeSessionForState(manualSession));
                saveSessionsToStorage(dashboardState.rawSessions);
            }

            dashboardState.balanceLoaded = false;
            renderSessionsTable();

            showBookingNotification({
                id: data.reservation_id,
                date: startAt.toISOString(),
                start_time: startValue,
                end_time: endValue,
                instructor: instructorValue
            }, dateValue, startValue, endValue, instructorValue, data.reservation_id);

            if (feedback) {
                feedback.textContent = 'Réservation confirmée. Actualisation de ton solde en cours…';
                feedback.className = 'form-feedback success';
            }

            form.reset();
            if (form.elements.instructor?.type === 'hidden') clearStudentPlanningSlotSelection({ preserveFeedback: true });
            updateBookingCourseChoices();
            dashboardState.selectedSlotId = null;
            dashboardState.selectedSlotEnd = '';
            const confirmationText = feedback?.textContent;
            synchronizeConfirmedStudentBooking().then(verified => {
                if (feedback?.textContent !== confirmationText) return;
                feedback.textContent = verified
                    ? `Réservation confirmée. Ton compteur de ${drivingUnitLabel()} a été mis à jour.`
                    : 'Réservation confirmée. Ton solde ne peut pas être actualisé pour le moment ; actualise tes séances.';
            });
        } catch (err) {
            console.error('Erreur réservation Supabase:', err);
            if (Object.hasOwn(studentPaymentBookingErrors, err.message)) {
                studentPaymentGateRevision++;
                setStudentPaymentBookingGate({ blocked: true, reason: studentPaymentBookingErrors[err.message] });
                renderFirstBookingGate();
                focusStudentPaymentBookingNotice();
                return;
            }
            if (err.message === 'CONTRACT_EARLY_START_CONSENT_REQUIRED') {
                if (feedback) {
                    feedback.textContent = 'Ce créneau est avant la fin du délai de rétractation.';
                    feedback.className = 'form-feedback info';
                    if (feedback.dataset) feedback.dataset.earlyStartRequired = 'true';
                }
                void refreshFirstBookingGate({ force: true }).then(() => {
                    if (feedback?.dataset?.earlyStartRequired !== 'true') return;
                    const notice = document.getElementById('studentBookingEarlyStart');
                    if (notice && !notice.hidden) {
                        feedback.textContent = 'Pour ce créneau, consulte la section « Début des cours » ci-dessus.';
                        notice.focus?.({ preventScroll: true });
                        notice.scrollIntoView?.({ block: 'center' });
                    } else {
                        feedback.textContent = 'Choisis une séance après ton délai de rétractation ou contacte l’auto-école.';
                    }
                });
                return;
            }
            if (err.message === 'STUDENT_CONTRACT_REQUIRED') {
                setStudentContractBookingGate(err.contractGate || { required: true, completed: false, blocked: true,
                    reason: 'contract_signature_required' });
                if (feedback) {
                    feedback.textContent = studentContractGateMessage(dashboardState.studentContractGate);
                    feedback.className = 'form-feedback info';
                }
                return;
            }
            if (err.message === 'STUDENT_CONTRACT_STATUS_UNAVAILABLE') {
                dashboardState.studentContractGateState = 'error';
                renderFirstBookingGate();
                if (feedback) {
                    feedback.textContent = 'La vérification de ton contrat est momentanément indisponible. Réessaie avec le bouton au-dessus.';
                    feedback.className = 'form-feedback info';
                }
                return;
            }
            if (err.message === 'INITIAL_EVALUATION_REQUIRED' || err.message === 'EVALUATION_INTAKE_REQUIRED') {
                setFirstBookingGate(err.bookingGate || { required: true, completed: false, blocked: true });
                if (feedback) {
                    feedback.textContent = 'Complète ta fiche générale avant de réserver ton premier cours. Les réponses confidentielles restent facultatives.';
                    feedback.className = 'form-feedback info';
                }
                return;
            }
            if (err.message === 'INITIAL_EVALUATION_STATUS_UNAVAILABLE') {
                dashboardState.firstBookingGateState = 'error';
                renderFirstBookingGate();
                if (feedback) {
                    feedback.textContent = 'La vérification de ta fiche est momentanément indisponible. Réessaie avec le bouton au-dessus.';
                    feedback.className = 'form-feedback info';
                }
                return;
            }
            if (feedback) {
                const messages = {
                    PROFESSIONAL_FIRST_PAYMENT_REQUIRED: 'Tu pourras réserver dès que Stripe aura confirmé ton premier versement. Retrouve-le dans Mon parcours.',
                    PROFESSIONAL_NEXT_PAYMENT_REQUIRED: 'Ce créneau dépasse le nombre de cours que tu as réglés. Choisis un créneau plus court ou consulte ton échéancier dans Mon parcours.',
                    INCOMPATIBLE_PLANNING_MODE: 'Ce créneau est réservé à un autre type de forfait.',
                    LESSON_FORMAT_REQUIRED: 'La durée de ton forfait doit être confirmée par l’agence avant de réserver. Contacte-nous : tes heures sont conservées.',
                    INVALID_SLOT_DURATION: 'Ce créneau ne correspond pas à la durée de ton forfait.',
                    SLOT_NOT_AVAILABLE: 'Ce créneau est déjà réservé ou bloqué sur cette plage horaire. Choisis-en un autre.',
                    STUDENT_TIME_CONFLICT: 'Tu as déjà une séance sur ce même horaire.',
                    INSUFFICIENT_BALANCE: 'Ton solde est insuffisant pour réserver ce créneau.',
                    CONSECUTIVE_COURSE_LIMIT: 'Tu peux réserver au maximum 3 cours consécutifs, soit 2 h 15. Choisis un créneau séparé par une pause.',
                    WEEKLY_COURSE_LIMIT: "Ton forfait hors accéléré permet de réserver au maximum 4 cours de conduite par semaine, du lundi au dimanche. Les cours déjà effectués et les réservations de l'agence comptent aussi. Choisis une autre semaine ou contacte l'agence.",
                    SUNDAY_CLOSED: 'L auto-école est fermée le dimanche.'
                };
                feedback.textContent = messages[err.message] || 'Erreur lors de la réservation. Réessaie dans quelques secondes.';
                feedback.className = 'form-feedback error';
            }
            invalidateStudentPlanning();
            refreshSlotsForCurrentWeek({ background: form.elements.instructor?.type === 'hidden' })
                .catch(error => console.warn('Student planning refresh:', error));
        } finally {
            dashboardState.bookingSubmitting = false;
            if (submitBtn) {
                submitBtn.disabled = submitBtn.dataset.bookingBeforeSubmitDisabled === 'true';
                delete submitBtn.dataset.bookingBeforeSubmitDisabled;
                submitBtn.textContent = submitBtn.dataset.originalText || 'Confirmer ma réservation';
            }
            renderFirstBookingGate();
        }
    })();
}

function showBookingNotification(session, dateValue, startValue, endValue, instructorValue, reservationId) {
    const formattedDate = new Date(dateValue).toLocaleDateString('fr-FR', { 
        weekday: 'long', 
        day: 'numeric', 
        month: 'long', 
        year: 'numeric' 
    });
    const startDate = new Date(`${dateValue}T${startValue}:00`);
    const endDate = new Date(`${dateValue}T${endValue}:00`);
    const durationHours = (endDate - startDate) / (1000 * 60 * 60);
    const durationLabel = isNewLessonFormat()
        ? `${lessonUnitsForDuration(durationHours)} cours (${durationHours === 0.75 ? '45 min' : durationHours === 1.5 ? '1 h 30' : durationHours === 2.25 ? '2 h 15' : `${durationHours}h`})`
        : `${durationHours} heure${durationHours > 1 ? 's' : ''}`;

    const notificationHTML = `
        <div class="booking-notification" id="bookingNotification">
            <div class="notification-content sp-booking-success">
                <div class="notification-icon">
                    <i class="fas fa-check-circle"></i>
                </div>
                <h3>Réservation confirmée !</h3>
                <div class="notification-details">
                    <p><i class="fas fa-calendar"></i> <strong>Date :</strong> ${formattedDate}</p>
                    <p><i class="fas fa-clock"></i> <strong>Horaire :</strong> ${startValue.replace(':', 'h')} - ${endValue.replace(':', 'h')}</p>
                    <p><i class="fas fa-user-tie"></i> <strong>Moniteur :</strong> ${instructorValue}</p>
                    <p><i class="fas fa-hourglass-half"></i> <strong>Durée :</strong> ${durationLabel}</p>
                    ${session.notes ? `<p><i class="fas fa-sticky-note"></i> <strong>Note :</strong> ${session.notes}</p>` : ''}
                </div>
                
                <div class="sp-cancellation-invite">
                    <span class="sp-cancellation-icon"><i class="fas fa-bell"></i></span>
                    <div>
                        <h4>Être prévenu si une place se libère ?</h4>
                        <p>Ajoute tes disponibilités pour que l’agence puisse te proposer un créneau annulé.</p>
                    </div>
                    <div class="sp-cancellation-actions">
                        <button onclick="handleCancellationInterest(true)" class="sp-button primary" type="button">
                            <i class="fas fa-calendar-plus"></i> Ajouter mes disponibilités
                        </button>
                        <button onclick="handleCancellationInterest(false)" class="sp-button secondary" type="button">
                            Plus tard
                        </button>
                    </div>
                </div>
                
                <button class="sp-booking-close" onclick="closeBookingNotification()" type="button">
                    Fermer la confirmation
                </button>
            </div>
        </div>
    `;
    
    const existingNotification = document.getElementById('bookingNotification');
    if (existingNotification) {
        existingNotification.remove();
    }
    
    document.body.insertAdjacentHTML('beforeend', notificationHTML);
    
    setTimeout(() => {
        const notification = document.getElementById('bookingNotification');
        if (notification) {
            notification.classList.add('show');
        }
    }, 100);
}

window.handleCancellationInterest = function(interested) {
    // Marquer que l'utilisateur a répondu (ne pas supprimer la réservation)
    const notification = document.getElementById('bookingNotification');
    if (!notification) return;
    
    notification.removeAttribute('data-reservation-id');
    
    if (!interested) {
        // Si non intéressé, fermer la popup (sans supprimer la réservation)
        closeBookingNotification();
        return;
    }
    
    // Si intéressé, afficher le formulaire de sélection des créneaux dans la popup
    
    const content = notification.querySelector('.notification-content');
    if (!content) return;
    
    // Remplacer le contenu de la popup par le formulaire de sélection
    content.innerHTML = `
        <div style="position: relative;">
            <button onclick="closeBookingNotification()" style="position: absolute; top: -0.5rem; right: -0.5rem; width: 28px; height: 28px; border-radius: 50%; border: none; background: #ff3b30; color: white; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 0.9rem; z-index: 10;">
                <i class="fas fa-times"></i>
            </button>
        </div>
        <h3 style="font-size: 1.1rem; margin-bottom: 0.5rem;">Sélectionne tes disponibilités</h3>
        <p style="color: #6c757d; margin-bottom: 1rem; font-size: 0.85rem;">
            Choisis les semaines, jours et créneaux oé tu es disponible en cas de désistement.
        </p>
        
        <!-- Sélection des semaines -->
        <div style="background: #e3f2fd; padding: 0.75rem; border-radius: 10px; margin-bottom: 1rem; border-left: 3px solid #2196f3;">
            <h4 style="margin: 0 0 0.5rem 0; font-size: 0.85rem; font-weight: 600; color: #0d47a1;">
                <i class="fas fa-calendar-week"></i> Semaines
            </h4>
            <div id="weeksContainer" style="display: grid; grid-template-columns: 1fr; gap: 0.4rem;">
                <!-- Les semaines seront générées dynamiquement avec les dates -->
            </div>
        </div>
        
        <div id="availabilityDaysSelection" style="max-height: 200px; overflow-y: auto; margin-bottom: 0.75rem;">
            <!-- Lundi -->
            <div style="background: #f8f9fa; padding: 1rem; border-radius: 12px; margin-bottom: 1rem;">
                <label style="display: flex; align-items: center; gap: 0.75rem; margin-bottom: 0.75rem; font-weight: 600; cursor: pointer;">
                    <input type="checkbox" class="day-checkbox-popup" data-day="lundi" style="width: 20px; height: 20px; cursor: pointer;">
                    <span>Lundi</span>
                </label>
                <div class="time-slots-popup" data-day="lundi" style="display: none; padding-left: 1.5rem;">
                    <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.5rem;">
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="07:00-09:00"> 07h-09h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="09:00-11:00"> 09h-11h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="11:00-13:00"> 11h-13h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="13:00-15:00"> 13h-15h (Daho)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="15:00-17:00"> 15h-17h (Daho)
                        </label>
                    </div>
                </div>
            </div>
            
            <!-- Mardi -->
            <div style="background: #f8f9fa; padding: 1rem; border-radius: 12px; margin-bottom: 1rem;">
                <label style="display: flex; align-items: center; gap: 0.75rem; margin-bottom: 0.75rem; font-weight: 600; cursor: pointer;">
                    <input type="checkbox" class="day-checkbox-popup" data-day="mardi" style="width: 20px; height: 20px; cursor: pointer;">
                    <span>Mardi</span>
                </label>
                <div class="time-slots-popup" data-day="mardi" style="display: none; padding-left: 1.5rem;">
                    <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.5rem;">
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="07:00-09:00"> 07h-09h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="09:00-11:00"> 09h-11h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="11:00-13:00"> 11h-13h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="13:00-15:00"> 13h-15h (Daho)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="15:00-17:00"> 15h-17h (Daho)
                        </label>
                    </div>
                </div>
            </div>
            
            <!-- Mercredi -->
            <div style="background: #f8f9fa; padding: 1rem; border-radius: 12px; margin-bottom: 1rem;">
                <label style="display: flex; align-items: center; gap: 0.75rem; margin-bottom: 0.75rem; font-weight: 600; cursor: pointer;">
                    <input type="checkbox" class="day-checkbox-popup" data-day="mercredi" style="width: 20px; height: 20px; cursor: pointer;">
                    <span>Mercredi</span>
                </label>
                <div class="time-slots-popup" data-day="mercredi" style="display: none; padding-left: 1.5rem;">
                    <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.5rem;">
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="07:00-09:00"> 07h-09h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="09:00-11:00"> 09h-11h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="11:00-13:00"> 11h-13h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="13:00-15:00"> 13h-15h (Daho)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="15:00-17:00"> 15h-17h (Daho)
                        </label>
                    </div>
                </div>
            </div>
            
            <!-- Jeudi -->
            <div style="background: #f8f9fa; padding: 1rem; border-radius: 12px; margin-bottom: 1rem;">
                <label style="display: flex; align-items: center; gap: 0.75rem; margin-bottom: 0.75rem; font-weight: 600; cursor: pointer;">
                    <input type="checkbox" class="day-checkbox-popup" data-day="jeudi" style="width: 20px; height: 20px; cursor: pointer;">
                    <span>Jeudi</span>
                </label>
                <div class="time-slots-popup" data-day="jeudi" style="display: none; padding-left: 1.5rem;">
                    <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.5rem;">
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="07:00-09:00"> 07h-09h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="09:00-11:00"> 09h-11h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="11:00-13:00"> 11h-13h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="13:00-15:00"> 13h-15h (Daho)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="15:00-17:00"> 15h-17h (Daho)
                        </label>
                    </div>
                </div>
            </div>
            
            <!-- Vendredi -->
            <div style="background: #f8f9fa; padding: 1rem; border-radius: 12px; margin-bottom: 1rem;">
                <label style="display: flex; align-items: center; gap: 0.75rem; margin-bottom: 0.75rem; font-weight: 600; cursor: pointer;">
                    <input type="checkbox" class="day-checkbox-popup" data-day="vendredi" style="width: 20px; height: 20px; cursor: pointer;">
                    <span>Vendredi</span>
                </label>
                <div class="time-slots-popup" data-day="vendredi" style="display: none; padding-left: 1.5rem;">
                    <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.5rem;">
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="07:00-09:00"> 07h-09h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="09:00-11:00"> 09h-11h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="11:00-13:00"> 11h-13h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="13:00-15:00"> 13h-15h (Daho)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="15:00-17:00"> 15h-17h (Daho)
                        </label>
                    </div>
                </div>
            </div>
            
            <!-- Samedi -->
            <div style="background: #f8f9fa; padding: 1rem; border-radius: 12px; margin-bottom: 1rem;">
                <label style="display: flex; align-items: center; gap: 0.75rem; margin-bottom: 0.75rem; font-weight: 600; cursor: pointer;">
                    <input type="checkbox" class="day-checkbox-popup" data-day="samedi" style="width: 20px; height: 20px; cursor: pointer;">
                    <span>Samedi</span>
                </label>
                <div class="time-slots-popup" data-day="samedi" style="display: none; padding-left: 1.5rem;">
                    <div style="display: grid; grid-template-columns: repeat(2, 1fr); gap: 0.5rem;">
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="07:00-09:00"> 07h-09h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="09:00-11:00"> 09h-11h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="11:00-13:00"> 11h-13h (Sammy)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="13:00-15:00"> 13h-15h (Daho)
                        </label>
                        <label style="display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; cursor: pointer;">
                            <input type="checkbox" value="15:00-17:00"> 15h-17h (Daho)
                        </label>
                    </div>
                </div>
            </div>
        </div>
        
        <p id="availabilityFeedbackPopup" style="text-align: center; font-weight: 600; margin-bottom: 1rem;"></p>
        
        <button class="btn-close-notification" onclick="saveAvailabilityFromPopup()" style="margin-bottom: 0.75rem;">
            <i class="fas fa-save"></i> Enregistrer mes disponibilités
        </button>
        <button class="btn-secondary" onclick="closeBookingNotification()" style="width: 100%; padding: 0.75rem; border: none; border-radius: 50px; cursor: pointer; font-size: 1rem; font-weight: 700;">
            <i class="fas fa-times"></i> Fermer
        </button>
    `;

    renderAvailabilityTimeChoices('.time-slots-popup');
    
    // The form is already mounted; bind its controls before the next user action.
    (() => {
        const weeksContainer = document.getElementById('weeksContainer');
        if (weeksContainer) {
            const today = new Date();
            const weeks = [];
            
            // Trouver le lundi de cette semaine
            const currentDay = today.getDay(); // 0 = dimanche, 1 = lundi, etc.
            const daysUntilMonday = currentDay === 0 ? -6 : 1 - currentDay; // Si dimanche, reculer de 6 jours
            const thisMonday = new Date(today);
            thisMonday.setDate(today.getDate() + daysUntilMonday);
            
            for (let i = 0; i < 4; i++) {
                const weekStart = new Date(thisMonday);
                weekStart.setDate(thisMonday.getDate() + (i * 7));
                const weekEnd = new Date(weekStart);
                weekEnd.setDate(weekStart.getDate() + 6);
                
                const startStr = weekStart.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
                const endStr = weekEnd.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
                
                weeks.push(`
                    <label style="display: flex; align-items: center; gap: 0.4rem; cursor: pointer; font-size: 0.8rem;">
                        <input type="checkbox" class="week-checkbox-popup" value="semaine${i + 1}" style="width: 15px; height: 15px; cursor: pointer;">
                        <span>Du ${startStr} au ${endStr}</span>
                    </label>
                `);
            }
            
            weeks.push(`
                <label style="display: flex; align-items: center; gap: 0.4rem; cursor: pointer; font-size: 0.8rem;">
                    <input type="checkbox" class="week-checkbox-popup" value="toutes" style="width: 15px; height: 15px; cursor: pointer;">
                    <span><strong>Toutes les semaines</strong></span>
                </label>
            `);
            
            weeksContainer.innerHTML = weeks.join('');
        }
        
        // Ajouter les event listeners pour les checkboxes de jours
        document.querySelectorAll('.day-checkbox-popup').forEach(checkbox => {
            checkbox.addEventListener('change', function() {
                const day = this.dataset.day;
                const timeSlots = document.querySelector(`.time-slots-popup[data-day="${day}"]`);
                if (timeSlots) {
                    timeSlots.style.display = this.checked ? 'block' : 'none';
                    if (!this.checked) {
                        timeSlots.querySelectorAll('input[type="checkbox"]').forEach(cb => cb.checked = false);
                    }
                }
            });
        });
    })();
};

window.saveAvailabilityFromPopup = async function() {
    const button = document.querySelector('[onclick="saveAvailabilityFromPopup()"]');
    if (button?.disabled) return;
    if (button) button.disabled = true;
    try {
        const userEmail = dashboardState.user?.email;
        const userName = dashboardState.user ? `${dashboardState.user.prenom} ${dashboardState.user.nom}` : '';
        const userPhone = dashboardState.user?.telephone || '';
        
        if (!userEmail) {
            alert('Erreur: utilisateur non connecté');
            return;
        }
        
        const feedback = document.getElementById('availabilityFeedbackPopup');
        if (feedback) { feedback.textContent = 'Vérification et envoi des disponibilités…'; feedback.style.color = ''; }
        
        // Charger les disponibilités existantes pour fusionner
        let existingSlots = {};
        let existingWeeks = [];
        try {
            const data = await requestStudentAvailability('GET');
            if (data) {
                existingSlots = typeof data.availability_slots === 'string'
                    ? JSON.parse(data.availability_slots) 
                    : (data.availability_slots || {});
                existingWeeks = data.availability_weeks || [];
            }
        } catch (e) {
            console.error('Erreur chargement dispo existantes:', e);
            throw e;
        }
        
        // Collect selected weeks
        const selectedWeeks = [];
        document.querySelectorAll('.week-checkbox-popup:checked').forEach(weekCheckbox => {
            selectedWeeks.push(weekCheckbox.value);
        });
        
        // Validate: must select at least one week
        if (selectedWeeks.length === 0) {
            if (feedback) {
                feedback.textContent = 'Sélectionne au moins une semaine de disponibilité';
                feedback.style.color = '#d32f2f';
            }
            return;
        }
        
        // Collect selected slots
        const newSlots = {};
        document.querySelectorAll('.day-checkbox-popup:checked').forEach(dayCheckbox => {
            const day = dayCheckbox.dataset.day;
            const timeSlots = document.querySelector(`.time-slots-popup[data-day="${day}"]`);
            if (timeSlots) {
                const selectedTimes = [];
                timeSlots.querySelectorAll('input[type="checkbox"]:checked').forEach(cb => {
                    selectedTimes.push(cb.value);
                });
                if (selectedTimes.length > 0) {
                    newSlots[day] = selectedTimes;
                }
            }
        });
        
        // Validate: must select at least one slot
        if (Object.keys(newSlots).length === 0) {
            if (feedback) {
                feedback.textContent = 'Sélectionne au moins un jour et un créneau horaire';
                feedback.style.color = '#d32f2f';
            }
            return;
        }
        
        // Fusionner avec les disponibilités existantes
        const mergedSlots = { ...existingSlots };
        Object.keys(newSlots).forEach(day => {
            const existing = mergedSlots[day] || [];
            const merged = [...new Set([...existing, ...newSlots[day]])];
            mergedSlots[day] = merged;
        });
        
        const mergedWeeks = [...new Set([...existingWeeks, ...selectedWeeks])];
        
        console.log('?? Sauvegarde fusionnée - Semaines:', mergedWeeks, 'Créneaux:', mergedSlots);
        
        const payload = {
            user_email: userEmail,
            user_name: userName,
            user_phone: userPhone,
            wants_cancellation_notifications: true,
            availability_weeks: mergedWeeks,
            availability_slots: mergedSlots,
            updated_at: new Date().toISOString()
        };
        
        try {
            await requestStudentAvailability('POST', payload);
            window.studentPortal?.loadTickets?.({ force: true });
        } catch (error) {
            console.error('Error saving availability:', error);
            if (feedback) {
                feedback.textContent = '? Erreur lors de l\'enregistrement';
                feedback.style.color = '#d32f2f';
            }
            return;
        }
        
        if (feedback) {
            feedback.textContent = 'Disponibilités envoyées à l’équipe. La réponse sera visible dans Assistance.';
            feedback.style.color = '#0a8e47';
        }
        
        // Fermer la popup aprés 2 secondes
        setTimeout(() => {
            closeBookingNotification();
        }, 2000);
        
    } catch (err) {
        console.error('Error saving availability:', err);
        const feedback = document.getElementById('availabilityFeedbackPopup');
        if (feedback) {
            feedback.textContent = '? Erreur lors de l\'enregistrement';
            feedback.style.color = '#d32f2f';
        }
    } finally { if (button) button.disabled = false; }
};

window.closeBookingNotification = async function() {
    const notification = document.getElementById('bookingNotification');
    if (notification) {
        // Vérifier si on a un ID de réservation temporaire é supprimer
        const reservationId = notification.dataset.reservationId;
        
        if (reservationId) {
            // Supprimer la réservation de la base de données car l'utilisateur a fermé sans confirmer
            try {
                await requestStudentCancellation(reservationId);
                
                console.log('Réservation annulée car popup fermée sans confirmation');
                
                // Recharger les données pour mettre é jour l'interface
                if (typeof loadUserReservations === 'function') {
                    await loadUserReservations();
                }
                if (typeof renderSlotGrid === 'function') {
                    renderSlotGrid();
                }
            } catch (err) {
                console.error('Erreur lors de l\'annulation de la réservation:', err);
            }
        }
        
        notification.classList.remove('show');
        setTimeout(() => notification.remove(), 300);
    }
};

function ensureTimeSlotsForInstructor(instructor) {
    const startSelect = document.getElementById('bookingStart');
    if (!startSelect || startSelect.type === 'hidden') return;

    if (!instructor) {
        startSelect.innerHTML = '<option value="">Choisis d\'abord un moniteur</option>';
        startSelect.value = '';
        startSelect.disabled = true;
        startSelect.setAttribute('disabled', 'disabled');
        return;
    }

    startSelect.disabled = false;
    startSelect.removeAttribute('disabled');
    
    // Chercher le moniteur dans INSTRUCTORS
    const instructorKey = normalizeInstructorKey(instructor);
    const instructorData = INSTRUCTORS[instructorKey];
    const openingDate = document.getElementById('bookingDate')?.value || '';
    const instructorName = instructorData?.name || instructor;
    const timeSlots = getTimeRows(instructorName, openingDate).filter((time) => {
        if (window.BreteuilLessonSchedule?.isDefaultUnavailable(instructorName, openingDate, slotStartCodeStart(time))) return false;
        if (!openingDate || !instructorData?.customSchedule || instructorData.workSchedule !== 'part_time') return true;
        return !isSlotUnavailableForSchedule({ dateStr: openingDate, date: new Date(`${openingDate}T12:00:00`) },
            `${slotStartCodeStart(time)}|${getEndForStart(instructorName, time, openingDate)}`, instructorName, instructorData);
    });
    
    // Générer les options
    let html = '<option value="">Sélectionne une heure</option>';
    timeSlots.forEach(time => {
        const end = getEndForStart(instructorName, time, openingDate);
        if (!end) return;
        const bookingStart = slotStartCodeStart(time);
        const optionValue = slotStartCodeEnd(time) ? `${bookingStart}|${end}` : bookingStart;
        const labelStart = bookingStart.replace(':', 'h');
        const labelEnd = String(end || '').replace(':', 'h');
        html += `<option value="${optionValue}">${labelStart} - ${labelEnd}</option>`;
    });
    
    (dashboardState.availableSlots || []).filter(slot => slot.adminOpening && slot.date === openingDate
        && normalizeInstructorKey(slot.instructor) === normalizeInstructorKey(instructor)
        && isSlotRowVisibleForCurrentLessonFormat(slot)).forEach(slot => {
        const value = `${slot.start}|${slot.end}`;
        if (!html.includes(`value="${value}"`)) html += `<option value="${value}">${slot.start} - ${slot.end}</option>`;
    });
    startSelect.innerHTML = html;
    startSelect.value = '';
}

function initBookingForm() {
    const form = document.getElementById('bookingForm');
    if (!form) return;
    form.addEventListener('submit', handleBookingSubmission);
    form.addEventListener('change', updateBookingCourseChoices);
    document.getElementById('studentPlanningWeekDetails')?.addEventListener('toggle', event => {
        if (event.currentTarget.open) renderSlotGrid();
    });
    updateBookingCourseChoices();
    renderFirstBookingGate();

    // Bloquer la sélection de dimanche sur le champ date (auto-école fermée)
    const dateInput = document.getElementById('bookingDate');
    if (dateInput) {
        dateInput.addEventListener('change', function() {
            const selectedDate = new Date(this.value + 'T00:00:00');
            if (!isNaN(selectedDate)) {
                const day = selectedDate.getDay();
                const feedback = document.getElementById('bookingFeedback');
                
                if (day === 0 && !(dashboardState.availableSlots || []).some(slot => slot.adminOpening && slot.date === this.value)) {
                    this.value = '';
                    if (feedback) {
                        feedback.textContent = 'Les réservations ne sont pas possibles le dimanche.';
                        feedback.className = 'form-feedback error';
                    }
                } else if (feedback && feedback.textContent.includes('dimanche')) {
                    feedback.textContent = '';
                    feedback.className = 'form-feedback';
                }
            }
            updateInstructorSelect();
            ensureTimeSlotsForInstructor(document.getElementById('bookingInstructor')?.value || '');
            updateBookingCourseChoices();
        });
    }

    // Filtrer les créneaux horaires selon le moniteur choisi
    const instructorSelect = document.getElementById('bookingInstructor');
    if (instructorSelect) {
        instructorSelect.addEventListener('change', function handleInstructorChange() {
            ensureTimeSlotsForInstructor(this.value);
        });
        ensureTimeSlotsForInstructor(instructorSelect.value);
    } else {
        ensureTimeSlotsForInstructor('');
    }
}

async function initStudentDashboard() {
    const authorize = window.authSession?.requirePageRole || window.authSession?.requireRole;
    const user = await authorize?.call(window.authSession, 'student');
    if (!user) {
        window.location.replace('connexion.html?redirect=espace-eleve.html');
        return;
    }
    if (!user) return;
    dashboardState.user = user;
    initFirstBookingGate();
    hydrateHeader(user);
    initTabs();
    initCancelModal();
    initAvailabilityConfig();
    updateWeekDisplay();

    // These independent checks used to run one after another.
    const [examData] = await Promise.all([
        window.checkStudentExamStatus ? window.checkStudentExamStatus(user.email) : null,
        loadVisibleInstructors(),
        fetchSessions(user, { refreshPlanning: false })
    ]);
    
    // Vérifier si l'éléve a réussi son permis
    if (window.checkStudentExamStatus) {
        if (examData) {
            // L'éléve a réussi son permis, afficher le message de félicitations
            console.log('? éléve a réussi son permis, blocage des réservations');
            if (window.displaySuccessMessage) {
                window.displaySuccessMessage(examData);
            }
            return; // Arréter l'initialisation du dashboard
        }
    }
    // The protected dashboard endpoint already returns the fresh profile and pack balance.
    await refreshSlotsForCurrentWeek();
    initBookingForm();
    
    // Afficher le carnet de bord si AAC/Supervisée
    await checkAndShowDrivingLog();
}
window.loadUserData = initStudentDashboard;

// ============================================
// CARNET DE BORD - AAC/SUPERVISéE
// ============================================

async function checkAndShowDrivingLog() {
    const user = dashboardState.user || getStoredUser();
    window.studentDrivingLog?.syncAccess(user);
}

function initTabs() {
    const tabBtns = document.querySelectorAll('.tab-btn');
    renderStudentEvaluationPreview();
    
    tabBtns.forEach(btn => {
        if (btn.dataset.tabBound) return;
        btn.dataset.tabBound = 'true';
        btn.addEventListener('click', () => {
            const targetTab = btn.dataset.tab;
            
            // Retirer la classe active de tous les boutons et contenus
            document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
            document.querySelectorAll('.tab-content').forEach(c => c.classList.remove('active'));
            
            // Ajouter la classe active au bouton et contenu ciblés
            btn.classList.add('active');
            if (targetTab === 'sessions') {
                document.getElementById('sessionsTab').classList.add('active');
                refreshFirstBookingGate();
            } else if (targetTab === 'invoices') {
                document.getElementById('invoicesTab').classList.add('active');
                // The administrator can issue a new invoice while this account is open.
                loadInvoices();
            } else if (targetTab === 'driving-log') {
                document.getElementById('drivingLogTab').classList.add('active');
            } else if (targetTab === 'evaluation') {
                document.getElementById('evaluationTab').classList.add('active');
            } else if (targetTab === 'profile') {
                document.getElementById('profileTab')?.classList.add('active');
                if (typeof window.renderStudentProfile === 'function') {
                    window.renderStudentProfile();
                }
            }
        });
    });
}

function renderStudentEvaluationPreview() {
    const target = document.getElementById('studentEvaluationPreview');
    if (!target) return;
    target.innerHTML = '<p>Tes réponses constituent ton évaluation initiale. Après transmission, retrouve ta fiche PDF, le barème de chaque question et ton estimation de cours.</p><a class="btn btn-primary" href="evaluation-depart.html">Consulter mon évaluation initiale</a>';
}


// Fonction pour ouvrir le modal de paiement d'heures supplémentaires
window.openExtraHoursPayment = function(missingHours) {
    const modal = document.getElementById('extraHoursModal');
    if (modal) {
        modal.classList.add('active');
        document.body.style.overflow = 'hidden';
        
        // Pré-remplir avec le nombre d'heures manquantes (arrondi é la paire supérieure)
        const hoursNeeded = Math.ceil(missingHours / 2) * 2;
        const input = document.getElementById('extraHoursInput');
        if (input) {
            input.value = hoursNeeded;
            updateExtraHoursPrice();
        }
    }
};

window.closeExtraHoursModal = function() {
    const modal = document.getElementById('extraHoursModal');
    if (modal) {
        modal.classList.remove('active');
        document.body.style.overflow = '';
    }
};

window.updateExtraHoursPrice = function() {
    const hoursInput = document.getElementById('extraHoursInput');
    const transmissionInput = document.querySelector('input[name="extraTransmission"]:checked');
    const totalPriceEl = document.getElementById('extraHoursTotalPrice');
    
    if (!hoursInput || !totalPriceEl) return;
    
    let hours = parseInt(hoursInput.value) || 0;
    
    // Ensure even number
    if (hours % 2 !== 0) {
        hours = Math.floor(hours / 2) * 2;
        hoursInput.value = hours;
    }
    
    const pricePerHour = transmissionInput ? parseInt(transmissionInput.dataset.price) || 0 : 0;
    const totalPrice = hours * pricePerHour;
    
    totalPriceEl.textContent = totalPrice > 0 ? totalPrice + 'é' : '0é';
};

window.submitExtraHours = async function(e) {
    e.preventDefault();
    
    const hours = parseInt(document.getElementById('extraHoursInput').value) || 0;
    const transmissionInput = document.querySelector('input[name="extraTransmission"]:checked');
    
    if (hours <= 0 || hours % 2 !== 0) {
        alert('Le nombre d\'heures doit être pair (2, 4, 6, 8, etc.)');
        return;
    }
    
    if (!transmissionInput) {
        alert('Veuillez sélectionner un type de boîte');
        return;
    }
    
    const pricePerHour = parseInt(transmissionInput.dataset.price);
    const totalPrice = hours * pricePerHour;
    const transmissionType = transmissionInput.value;
    const packName = `${hours} cours de conduite - Boîte ${transmissionType === 'manual' ? 'manuelle' : 'automatique'}`;
    
    // Rediriger vers tarifs avec les données
    localStorage.setItem('extraHoursPurchase', JSON.stringify({
        hours: hours,
        transmission: transmissionType,
        price: totalPrice,
        packName: packName
    }));
    
    window.location.href = 'tarifs.html#payer-heures';
};


// ============================================
// AVAILABILITY FOR CANCELLATIONS
// ============================================

async function initAvailabilityConfig() {
    const wantsNotifCheckbox = document.getElementById('wantsCancellationNotif');
    const availabilityConfig = document.getElementById('availabilityConfig');
    const saveButton = document.getElementById('saveAvailability');
    
    if (!wantsNotifCheckbox || !availabilityConfig || !saveButton) return;
    if (saveButton.dataset.availabilityBound) return;
    saveButton.dataset.availabilityBound = 'true';

    renderAvailabilityTimeChoices('.time-slots');
    
    // Toggle availability config when checkbox changes
    wantsNotifCheckbox.addEventListener('change', function() {
        availabilityEditRevision++;
        if (this.checked) {
            availabilityConfig.style.display = 'block';
        } else {
            availabilityConfig.style.display = 'none';
        }
    });
    
    // Toggle time slots when day checkbox changes
    document.querySelectorAll('.day-checkbox').forEach(checkbox => {
        checkbox.addEventListener('change', function() {
            availabilityEditRevision++;
            const day = this.dataset.day;
            const timeSlots = document.querySelector(`.time-slots[data-day="${day}"]`);
            if (timeSlots) {
                timeSlots.style.display = this.checked ? 'block' : 'none';
                // Uncheck all time slots if day is unchecked
                if (!this.checked) {
                    timeSlots.querySelectorAll('input[type="checkbox"]').forEach(cb => cb.checked = false);
                }
            }
        });
    });
    
    // Save availability preferences
    saveButton.addEventListener('click', saveAvailabilityPreferences);
    availabilityConfig.addEventListener('change', () => { availabilityEditRevision++; });
    loadAvailabilityPreferences();
}

let availabilityEditRevision = 0;
async function loadAvailabilityPreferences() {
    const revision = availabilityEditRevision;
    const token = window.authSession?.getToken?.();
    try {
        const userEmail = dashboardState.user?.email;
        if (!userEmail) return;
        
        const data = await requestStudentAvailability('GET');
        if (revision !== availabilityEditRevision || token !== window.authSession?.getToken?.()) return;
        if (data) {
            // Set checkbox
            const wantsNotifCheckbox = document.getElementById('wantsCancellationNotif');
            if (wantsNotifCheckbox) {
                wantsNotifCheckbox.checked = data.wants_cancellation_notifications;
                if (data.wants_cancellation_notifications) {
                    document.getElementById('availabilityConfig').style.display = 'block';
                }
            }
            
            // Set availability slots
            if (data.availability_slots) {
                const slots = typeof data.availability_slots === 'string' 
                    ? JSON.parse(data.availability_slots) 
                    : data.availability_slots;
                
                Object.keys(slots).forEach(day => {
                    // Check day checkbox
                    const dayCheckbox = document.querySelector(`.day-checkbox[data-day="${day}"]`);
                    if (dayCheckbox) {
                        dayCheckbox.checked = true;
                        const timeSlots = document.querySelector(`.time-slots[data-day="${day}"]`);
                        if (timeSlots) {
                            timeSlots.style.display = 'block';
                            // Check time slot checkboxes
                            slots[day].forEach(timeSlot => {
                                const checkbox = timeSlots.querySelector(`input[value="${timeSlot}"]`);
                                if (checkbox) checkbox.checked = true;
                            });
                        }
                    }
                });
            }
        }
    } catch (err) {
        console.error('Error loading availability preferences:', err);
    }
}

async function saveAvailabilityPreferences() {
    const button = document.getElementById('saveAvailability');
    if (button?.disabled) return;
    if (button) button.disabled = true;
    availabilityEditRevision++;
    try {
        const userEmail = dashboardState.user?.email;
        const userName = dashboardState.user ? `${dashboardState.user.prenom} ${dashboardState.user.nom}` : '';
        const userPhone = dashboardState.user?.telephone || '';
        
        if (!userEmail) {
            alert('Erreur: utilisateur non connecté');
            return;
        }
        
        const wantsNotif = document.getElementById('wantsCancellationNotif').checked;
        const feedback = document.getElementById('availabilityFeedback');
        
        // Collect selected slots
        const availabilitySlots = {};
        document.querySelectorAll('.day-checkbox:checked').forEach(dayCheckbox => {
            const day = dayCheckbox.dataset.day;
            const timeSlots = document.querySelector(`.time-slots[data-day="${day}"]`);
            if (timeSlots) {
                const selectedTimes = [];
                timeSlots.querySelectorAll('input[type="checkbox"]:checked').forEach(cb => {
                    selectedTimes.push(cb.value);
                });
                if (selectedTimes.length > 0) {
                    availabilitySlots[day] = selectedTimes;
                }
            }
        });
        
        // Validate: if wants notifications, must select at least one slot
        if (wantsNotif && Object.keys(availabilitySlots).length === 0) {
            feedback.textContent = 'Sélectionne au moins un créneau horaire';
            feedback.style.color = '#d32f2f';
            return;
        }
        
        const payload = {
            user_email: userEmail,
            user_name: userName,
            user_phone: userPhone,
            wants_cancellation_notifications: wantsNotif,
            availability_slots: availabilitySlots,
            updated_at: new Date().toISOString()
        };
        
        try {
            feedback.textContent = 'Envoi des disponibilités…'; feedback.style.color = '';
            await requestStudentAvailability('POST', payload);
            window.studentPortal?.loadTickets?.({ force: true });
        } catch (error) {
            console.error('Error saving availability:', error);
            feedback.textContent = '? Erreur lors de l\'enregistrement';
            feedback.style.color = '#d32f2f';
            return;
        }
        
        feedback.textContent = 'Disponibilités envoyées à l’équipe. La réponse sera visible dans Assistance.';
        feedback.style.color = '#0a8e47';
        
        setTimeout(() => {
            feedback.textContent = '';
        }, 3000);
        
    } catch (err) {
        console.error('Error saving availability:', err);
        const feedback = document.getElementById('availabilityFeedback');
        feedback.textContent = '? Erreur lors de l\'enregistrement';
        feedback.style.color = '#d32f2f';
    } finally { if (button) button.disabled = false; }
}

// ============================================
// INITIALIZATION
// ============================================

// Rafraéchissement automatique des créneaux toutes les 30 secondes
let autoRefreshInterval = null;
let studentScheduleRefreshPromise = null;
let studentScheduleRevision = 0;
function refreshStudentSchedule({ force = false } = {}) {
    if (!force && studentScheduleRefreshPromise) return studentScheduleRefreshPromise;
    const user = dashboardState.user;
    const token = window.authSession?.getToken?.();
    if (!user?.email || dashboardState.bookingSubmitting || (!force && pendingPlanningRequests.size)) return Promise.resolve(false);
    const revision = ++studentScheduleRevision;
    const isCurrent = () => revision === studentScheduleRevision
        && token === window.authSession?.getToken?.() && user.email === dashboardState.user?.email;
    const pending = (async () => {
        const [profilesLoaded] = await Promise.all([
            loadVisibleInstructors({ isCurrent }),
            fetchSessions(user, { refreshPlanning: false })
        ]);
        if (!isCurrent()) return false;
        if (profilesLoaded === false) {
            dashboardState.planningLoading = false;
            dashboardState.planningError = true;
            renderSlotGrid();
            return false;
        }
        return refreshSlotsForCurrentWeek({ background: true });
    })().finally(() => {
        if (studentScheduleRefreshPromise === pending) studentScheduleRefreshPromise = null;
    });
    studentScheduleRefreshPromise = pending;
    return pending;
}
window.refreshStudentSchedule = refreshStudentSchedule;
function refreshVisibleStudentSchedule() {
    const visible = document.getElementById('sessionsTab')?.classList.contains('active')
        || document.querySelector('#journeyTab.active [data-sj-panel="overview"].active');
    if (document.hidden || !visible || dashboardState.planningLoading || pendingPlanningRequests.size) return;
    refreshStudentSchedule().catch(error => console.warn('Actualisation des horaires:', error));
}

function startAutoRefresh() {
    // Arréter l'intervalle existant s'il y en a un
    if (autoRefreshInterval) {
        clearInterval(autoRefreshInterval);
    }
    
    // Rafraéchir toutes les 30 secondes
    autoRefreshInterval = setInterval(refreshVisibleStudentSchedule, 30000);
    document.removeEventListener('visibilitychange',refreshVisibleStudentSchedule);
    document.addEventListener('visibilitychange',refreshVisibleStudentSchedule);
    
    console.log('? Rafraéchissement automatique activé (30s)');
}

function stopAutoRefresh() {
    if (autoRefreshInterval) {
        clearInterval(autoRefreshInterval);
        autoRefreshInterval = null;
        console.log('?? Rafraéchissement automatique désactivé');
    }
}

window.downloadInvoicePDF = (id, button) => window.packInvoices.download(id, button);

// Fonction pour charger les factures de l'éléve
async function loadInvoices() {
    const container = document.getElementById('invoicesList');
    if (!container) return;
    window.invoicesLoaded = await window.packInvoices.load(container);
}

// ============================================
// OPEN AVAILABILITY MODAL (bouton "Mes disponibilités")
// ============================================

window.openAvailabilityModal = async function() {
    // Supprimer toute notification existante
    const existingNotif = document.getElementById('bookingNotification');
    if (existingNotif) {
        existingNotif.remove();
    }
    document.body.insertAdjacentHTML('beforeend', '<div id="bookingNotification" class="booking-notification show"><div class="notification-content"><h3>Mes disponibilités</h3><p role="status"><i class="fas fa-spinner fa-spin"></i> Chargement de tes disponibilités…</p><button class="btn-secondary" onclick="closeBookingNotification()" type="button">Fermer</button></div></div>');
    const openingNotification = document.getElementById('bookingNotification');
    
    const userEmail = dashboardState.user?.email;
    
    // Charger les disponibilités existantes
    let existingAvailability = null;
    if (userEmail) {
        try {
            existingAvailability = await requestStudentAvailability('GET');
        } catch (e) {
            console.error('Erreur chargement dispo:', e);
        }
    }
    if (document.getElementById('bookingNotification') !== openingNotification || !openingNotification.classList.contains('show')) return;
    openingNotification.remove();
    
    // Créer la popup de disponibilités
    const notificationHTML = `
        <div id="bookingNotification" class="booking-notification">
            <div class="notification-content">
                <div style="position: relative;">
                    <button onclick="closeBookingNotification()" style="position: absolute; top: -0.5rem; right: -0.5rem; width: 28px; height: 28px; border-radius: 50%; border: none; background: #ff3b30; color: white; cursor: pointer; display: flex; align-items: center; justify-content: center; font-size: 0.9rem; z-index: 10;">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
                <h3 style="font-size: 1.1rem; margin-bottom: 0.5rem;"><i class="fas fa-calendar-check"></i> Mes disponibilités</h3>
                <p style="color: #6c757d; margin-bottom: 1rem; font-size: 0.85rem;">
                    ${existingAvailability ? 'Voici tes disponibilités actuelles. Tu peux les modifier ci-dessous.' : 'Indique-nous quand tu es disponible pour qu\'on puisse te proposer des créneaux en cas de désistement.'}
                </p>
                ${existingAvailability ? `
                    <div id="currentAvailabilityDisplay" style="background: #e8f5e9; padding: 1rem; border-radius: 12px; margin-bottom: 1rem; border-left: 4px solid #34c759;">
                        <h4 style="margin: 0 0 0.75rem 0; font-size: 0.95rem; color: #2e7d32; font-weight: 700;">
                            <i class="fas fa-check-circle"></i> Tes disponibilités enregistrées
                        </h4>
                        <div id="availabilitySummary" style="font-size: 0.85rem; color: #2e7d32;"></div>
                    </div>
                    <div style="display: flex; gap: 0.5rem;">
                        <button onclick="showAvailabilityEditForm()" style="flex: 1; padding: 0.75rem; border: none; border-radius: 12px; background: #0071e3; color: white; font-weight: 700; cursor: pointer;">
                            <i class="fas fa-edit"></i> Modifier
                        </button>
                        <button onclick="deleteMyAvailability()" style="flex: 1; padding: 0.75rem; border: none; border-radius: 12px; background: #ff3b30; color: white; font-weight: 700; cursor: pointer;">
                            <i class="fas fa-trash"></i> Supprimer
                        </button>
                    </div>
                ` : ''}
            </div>
        </div>
    `;
    
    document.body.insertAdjacentHTML('beforeend', notificationHTML);
    
    // Render the loaded content immediately; the shell already acknowledged the click.
    (() => {
        const notification = document.getElementById('bookingNotification');
        if (notification) {
            notification.classList.add('show');
            
            if (existingAvailability) {
                // Afficher le résumé des disponibilités
                displayAvailabilitySummary(existingAvailability);
            } else {
                // Pas de dispo, afficher directement le formulaire
                handleCancellationInterest(true);
            }
        }
    })();
};

// Afficher le résumé des disponibilités
function displayAvailabilitySummary(availability) {
    const summaryDiv = document.getElementById('availabilitySummary');
    if (!summaryDiv) return;
    
    console.log('?? DEBUG - Disponibilités brutes:', availability);
    
    const weeks = availability.availability_weeks || [];
    const slots = typeof availability.availability_slots === 'string' 
        ? JSON.parse(availability.availability_slots) 
        : availability.availability_slots;
    
    console.log('?? Semaines:', weeks);
    console.log('?? Créneaux parsés:', slots);
    console.log('?? Clés des créneaux:', Object.keys(slots));
    
    const daysMap = { lundi: 'Lundi', mardi: 'Mardi', mercredi: 'Mercredi', jeudi: 'Jeudi', vendredi: 'Vendredi', samedi: 'Samedi' };
    
    // Fonction pour calculer les dates d'une semaine
    const getWeekDates = (weekKey) => {
        if (weekKey === 'toutes') return 'Toutes les semaines';
        
        const weekNum = parseInt(weekKey.replace('semaine', ''));
        const today = new Date();
        const currentDay = today.getDay();
        const diff = currentDay === 0 ? -6 : 1 - currentDay;
        const monday = new Date(today);
        monday.setDate(today.getDate() + diff + ((weekNum - 1) * 7));
        
        const saturday = new Date(monday);
        saturday.setDate(monday.getDate() + 5);
        
        const startStr = monday.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
        const endStr = saturday.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short' });
        
        return `${startStr} ? ${endStr}`;
    };
    
    let html = '<div style="margin-bottom: 0.75rem;"><strong><i class="fas fa-calendar-week"></i> Semaines :</strong> ';
    if (weeks.includes('toutes')) {
        html += 'Toutes les semaines';
    } else {
        html += weeks.map(w => getWeekDates(w)).join(', ');
    }
    html += '</div>';
    
    html += '<div style="margin-bottom: 0.5rem;"><strong><i class="fas fa-clock"></i> Créneaux :</strong></div>';
    
    // Trier les jours dans l'ordre de la semaine
    const daysOrder = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
    const sortedDays = Object.keys(slots).sort((a, b) => daysOrder.indexOf(a) - daysOrder.indexOf(b));
    
    console.log('?? Jours triés:', sortedDays);
    
    sortedDays.forEach(day => {
        console.log(`   Jour ${day}:`, slots[day]);
        if (slots[day] && slots[day].length > 0) {
            const daySlots = slots[day].map(s => getAvailabilitySlotLabel(s)).join(', ');
            html += `<div style="margin-left: 1rem; margin-top: 0.25rem;">- <strong>${daysMap[day] || day}</strong> : ${daySlots}</div>`;
        }
    });
    
    summaryDiv.innerHTML = html;
}

// Afficher le formulaire d'édition
window.showAvailabilityEditForm = async function() {
    const userEmail = dashboardState.user?.email;
    
    // Charger les disponibilités existantes
    let existingAvailability = null;
    if (userEmail) {
        try {
            existingAvailability = await requestStudentAvailability('GET');
        } catch (e) {
            console.error('Erreur chargement dispo:', e);
        }
    }
    
    // Afficher le formulaire
    handleCancellationInterest(true);
    
    // Controls are generated synchronously by handleCancellationInterest.
    (() => {
        if (existingAvailability) {
            console.log('?? Pré-remplissage du formulaire avec:', existingAvailability);
            
            // Pré-cocher les semaines
            const weeks = existingAvailability.availability_weeks || [];
            weeks.forEach(week => {
                const weekCheckbox = document.querySelector(`.week-checkbox-popup[value="${week}"]`);
                if (weekCheckbox) {
                    weekCheckbox.checked = true;
                }
            });
            
            // Pré-cocher les jours et créneaux
            const slots = typeof existingAvailability.availability_slots === 'string' 
                ? JSON.parse(existingAvailability.availability_slots) 
                : existingAvailability.availability_slots;
            
            Object.keys(slots).forEach(day => {
                // Cocher le jour
                const dayCheckbox = document.querySelector(`.day-checkbox-popup[data-day="${day}"]`);
                if (dayCheckbox) {
                    dayCheckbox.checked = true;
                    // Afficher les créneaux
                    const timeSlots = document.querySelector(`.time-slots-popup[data-day="${day}"]`);
                    if (timeSlots) {
                        timeSlots.style.display = 'block';
                    }
                }
                
                // Cocher les créneaux horaires
                slots[day].forEach(timeSlot => {
                    const timeCheckbox = document.querySelector(`.time-slots-popup[data-day="${day}"] input[value="${timeSlot}"]`);
                    if (timeCheckbox) {
                        timeCheckbox.checked = true;
                    }
                });
            });
            
            console.log('? Formulaire pré-rempli avec les disponibilités existantes');
        }
    })();
};

// Supprimer les disponibilités
window.deleteMyAvailability = async function() {
    if (!confirm('Es-tu sûr(e) de vouloir supprimer toutes tes disponibilités ?\n\nTu ne recevras plus de notifications pour les créneaux de désistement.')) {
        return;
    }
    
    const userEmail = dashboardState.user?.email;
    if (!userEmail) {
        alert('Erreur: utilisateur non connecté');
        return;
    }
    
    try {
        await requestStudentAvailability('DELETE');
        
        alert('Tes disponibilités ont été supprimées avec succès !');
        closeBookingNotification();
        
    } catch (err) {
        console.error('Erreur:', err);
        alert('? Erreur lors de la suppression');
    }
};

// Initialisation au chargement de la page
async function initEspaceEleve() {
    // Masquer Daho é partir du 1er mai 2026
    const today = new Date();
    const mayFirst2026 = new Date('2026-05-01T00:00:00');
    const myleneCard = document.getElementById('myleneCard');
    
    if (myleneCard && today >= mayFirst2026) {
        myleneCard.style.display = 'none';
        console.log('?? Daho masquée - indisponible é partir du 1er mai 2026');
    }
    
    await initStudentDashboard();
    startAutoRefresh();
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initEspaceEleve);
} else {
    initEspaceEleve();
}

