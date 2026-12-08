let examDateSearchTimer = null;

function showExamSlotStatus(message) {
    const status = document.getElementById('examDateSlotStatus');
    if (!status) return;
    status.textContent = message;
    status.style.display = message ? 'block' : 'none';
    status.style.color = '#b91c1c';
}

function examSlotFields() {
    const date = document.getElementById('examDateDate')?.value;
    const startTime = document.getElementById('examDateStartTime')?.value;
    const endTime = document.getElementById('examDateEndTime')?.value;
    return {
        start_at: date && startTime ? buildExamDateIso(date, startTime) : '',
        end_at: date && endTime ? buildExamDateIso(date, endTime) : ''
    };
}

for (const id of ['examDateDate', 'examDateStartTime', 'examDateEndTime', 'examDateInstructor']) {
    document.getElementById(id)?.addEventListener('change', () => {
        const fields = examSlotFields();
        const invalidTime = fields.start_at && fields.end_at && fields.end_at <= fields.start_at;
        showExamSlotStatus(invalidTime ? "L'heure de fin doit être après l'heure de début." : '');
    });
}

function escapeExamDateHtml(value) {
    return String(value || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
}

window.openExamDateModal = function openExamDateModal() {
    const modal = document.getElementById('examDateModal');
    if (!modal) return;
    window.currentExamRequestId = '';
    document.getElementById('examDateForm')?.reset();
    document.getElementById('examDateStudentEmail').value = '';
    document.getElementById('examDateStudentName').value = '';
    document.getElementById('examDateSelectedStudent').style.display = 'none';
    document.getElementById('examDateStudentSuggestions').classList.remove('active');
    showExamSlotStatus('');
    if (typeof window.refreshPlanningInstructors === 'function') {
        window.refreshPlanningInstructors();
    }
    modal.style.display = 'flex';
    document.documentElement.classList.add('exam-date-modal-open');
    const formBody = modal.querySelector('.modal-body');
    if (formBody) formBody.scrollTop = 0;
};

window.closeExamDateModal = function closeExamDateModal() {
    const modal = document.getElementById('examDateModal');
    if (modal) modal.style.display = 'none';
    document.documentElement.classList.remove('exam-date-modal-open');
};

function buildExamDateIso(date, time) {
    const value = new Date(`${date}T${time}:00`);
    if (Number.isNaN(value.getTime())) return '';
    return value.toISOString();
}

window.searchExamDateStudent = function searchExamDateStudent(value) {
    clearTimeout(examDateSearchTimer);
    const term = String(value || '').trim();
    const box = document.getElementById('examDateStudentSuggestions');
    if (!box || term.length < 2) {
        if (box) box.classList.remove('active');
        return;
    }

    examDateSearchTimer = setTimeout(async () => {
        try {
            const token = window.authSession?.getToken();
            if (!token) throw new Error('AUTH_REQUIRED');

            const response = await fetch(`/.netlify/functions/search-students?q=${encodeURIComponent(term)}`, {
                headers: { Authorization: `Bearer ${token}` },
                cache: 'no-store'
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.ok) throw new Error(result.error || 'STUDENT_SEARCH_FAILED');

            const students = result.students || [];
            if (students.length === 0) {
                box.innerHTML = '<div class="suggestion-item">Aucun élève trouvé</div>';
                box.classList.add('active');
                return;
            }

            box.innerHTML = students.map((student) => {
                const name = student.name || `${student.prenom || ''} ${student.nom || ''}`.trim() || student.email;
                return `
                    <div class="suggestion-item" onclick="selectExamDateStudent('${encodeURIComponent(student.email)}','${encodeURIComponent(name)}')">
                        <strong>${escapeExamDateHtml(name)}</strong>
                        <div class="suggestion-email">${escapeExamDateHtml(student.email)}</div>
                    </div>
                `;
            }).join('');
            box.classList.add('active');
        } catch (error) {
            console.error('Recherche élève examen:', error);
            box.innerHTML = `<div class="suggestion-item">${error.message === 'AUTH_REQUIRED' ? 'Reconnecte-toi à l’espace admin' : 'Erreur de recherche'}</div>`;
            box.classList.add('active');
        }
    }, 250);
};

window.selectExamDateStudent = function selectExamDateStudent(encodedEmail, encodedName) {
    const email = decodeURIComponent(encodedEmail);
    const name = decodeURIComponent(encodedName);
    document.getElementById('examDateStudentEmail').value = email;
    document.getElementById('examDateStudentName').value = name;
    document.getElementById('examDateStudentSearch').value = name;
    const selected = document.getElementById('examDateSelectedStudent');
    selected.textContent = `${name} - ${email}`;
    selected.style.display = 'block';
    document.getElementById('examDateStudentSuggestions').classList.remove('active');
};

window.submitExamDate = async function submitExamDate(event) {
    event.preventDefault();
    const submitButton = event.target.querySelector('button[type="submit"]');
    if (submitButton.disabled) return;
    const original = submitButton.innerHTML;
    const payload = {
        student_email: document.getElementById('examDateStudentEmail').value,
        student_name: document.getElementById('examDateStudentName').value,
        location: document.getElementById('examDateLocation').value,
        exam_date: document.getElementById('examDateDate').value,
        start_time: document.getElementById('examDateStartTime').value,
        end_time: document.getElementById('examDateEndTime').value,
        start_at: buildExamDateIso(document.getElementById('examDateDate').value, document.getElementById('examDateStartTime').value),
        end_at: buildExamDateIso(document.getElementById('examDateDate').value, document.getElementById('examDateEndTime').value),
        instructor: document.getElementById('examDateInstructor').value,
        exam_request_id: window.currentExamRequestId || ''
    };

    if (!payload.student_email || !payload.student_name) {
        alert('Sélectionne un élève dans la liste.');
        return;
    }
    if (!payload.start_at || !payload.end_at || payload.end_at <= payload.start_at) {
        alert("Indique un créneau d'examen valide.");
        return;
    }
    if (!payload.instructor) {
        alert('Sélectionne un moniteur dans la liste.');
        return;
    }

    try {
        submitButton.disabled = true;
        submitButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Envoi...';
        showExamSlotStatus('');
        const token = window.authSession?.getToken();
        if (!token) throw new Error('AUTH_REQUIRED');
        window.showPlanningNotice?.('Enregistrement de la date d’examen…', 'pending');
        const response = await fetch('/.netlify/functions/create-exam-date', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify(payload)
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.ok) {
            const error = new Error(result.error || 'EXAM_DATE_FAILED');
            error.details = result.message || '';
            throw error;
        }
        closeExamDateModal();
        if (typeof window.refreshPlanningAfterChange === 'function') {
            window.refreshPlanningAfterChange(result, result.slot || {
                instructor: payload.instructor, start_at: payload.start_at
            });
        } else if (typeof window.refreshPlanning === 'function') {
            Promise.resolve(window.refreshPlanning()).catch(error => console.warn('Examen enregistré, actualisation:', error));
        }
        if (typeof window.loadExamRequests === 'function') {
            Promise.resolve(window.loadExamRequests({ force: true })).catch(error => console.warn('Examen enregistré, demandes:', error));
        }
        window.currentExamRequestId = '';
        const message = result.email_sent
            ? "Date d'examen enregistrée. Le mail de convocation a été envoyé à l'élève."
            : "Date d'examen enregistrée. L'envoi du mail sera retenté automatiquement.";
        if (window.showPlanningNotice) window.showPlanningNotice(message);
        else alert(message);
    } catch (error) {
        console.error('Date examen:', error);
        // Clear the pending notice before showing the existing specific error message.
        window.showPlanningNotice?.('La date d’examen n’a pas été enregistrée.', 'error');
        if (error.details && /^EXAM_(?:DEADLINE|TRAINING_DEADLINE|DATES|ASSESSMENTS)/.test(error.message)) {
            alert(error.details);
        } else if (error.message === 'EXAM_DATE_TABLE_MISSING') {
            alert("La fonctionnalité date d'examen doit être installée dans Supabase. Ouvre le fichier sql/exam-date-workflow.sql et exécute-le dans l'éditeur SQL Supabase.");
        } else if (error.message === 'EXAM_LOCATION_CONFLICT') {
            showExamSlotStatus('Un examen est déjà enregistré sur ce créneau pour un autre centre. Vérifie le centre choisi.');
        } else if (error.message === 'EXAM_SLOT_ALREADY_BOOKED' || error.message === 'SLOT_NOT_AVAILABLE') {
            showExamSlotStatus('Un examen est déjà enregistré sur cette plage. Vérifie l’horaire choisi.');
        } else if (error.message === 'EXAM_VEHICLE_NOT_CONFIGURED') {
            showExamSlotStatus('Aucun véhicule compatible n’est configuré pour cet examen.');
        } else if (error.message === 'INSTRUCTOR_NOT_AVAILABLE' || error.message === 'INSTRUCTOR_NOT_FOUND') {
            showExamSlotStatus('Sélectionne un moniteur actif dans la liste.');
        } else if (error.message === 'AUTH_REQUIRED') {
            showExamSlotStatus('Reconnecte-toi à l’espace admin pour enregistrer la date d’examen.');
        } else if (error.message === 'STUDENT_EXAM_CONFLICT') {
            showExamSlotStatus('Cet élève a déjà un autre examen sur cette plage. Choisis un autre horaire.');
        } else if (error.message === 'STUDENT_TIME_CONFLICT') {
            showExamSlotStatus('Ce créneau ne peut pas être enregistré pour cet élève.');
        } else {
            showExamSlotStatus('Impossible d’enregistrer la date d’examen. Vérifie les informations puis réessaie.');
        }
    } finally {
        submitButton.disabled = false;
        submitButton.innerHTML = original;
    }
};
