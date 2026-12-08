// Gestion du modal de résultat d'examen
let selectedRating = 0;
let selectedScheduledExam = null;
let examResultModalRevision = 0;
let scheduledExamLoadKey = '';
let scheduledExamLoadPending = null;
let scheduledExamLoadRevision = 0;
let insuranceInvitationAvailable = false;

function currentExamResultModal(revision, token, modal) {
    return revision === examResultModalRevision
        && token === (window.authSession?.getToken?.() || '')
        && modal === document.getElementById('examResultModal')
        && modal?.classList.contains('active');
}

function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error || new Error('FILE_READ_FAILED'));
        reader.readAsDataURL(file);
    });
}

function updateExamInsuranceConsent() {
    const section = document.getElementById('examInsuranceConsent');
    if (!section) return;
    const passed = document.querySelector('#examResultForm [name="examResult"]:checked')?.value === 'passed';
    section.hidden = !insuranceInvitationAvailable || !passed;
    if (section.hidden) section.querySelector('input').checked = false;
}

async function loadExamInsuranceAvailability(revision, token, modal) {
    if (!document.getElementById('examInsuranceConsent')) return;
    try {
        const response = await fetch('/.netlify/functions/auto-insurance-invitation-status', { cache: 'no-store' });
        const result = response.ok ? await response.json() : {};
        if (!currentExamResultModal(revision, token, modal)) return;
        insuranceInvitationAvailable = result.enabled === true;
        updateExamInsuranceConsent();
    } catch (_) {
        // The exam result remains available even if the optional invitation cannot load.
    }
}

// Ouvrir le modal
window.openExamResultModal = async function({ scheduledExam = null } = {}) {
    const modal = document.getElementById('examResultModal');
    if (!modal) return;
    
    const revision = ++examResultModalRevision;
    const token = window.authSession?.getToken?.() || '';
    modal.classList.add('active');
    document.body.style.overflow = 'hidden';
    insuranceInvitationAvailable = false;
    updateExamInsuranceConsent();
    void loadExamInsuranceAvailability(revision, token, modal);
    selectedScheduledExam = scheduledExam;
    const instructorInput = document.getElementById('selectedInstructor');
    const instructorInfo = document.getElementById('instructorInfo');
    const idInput = document.getElementById('examDateId');
    if (instructorInput) instructorInput.value = '';
    if (idInput) idInput.value = scheduledExam?.id || '';
    if (scheduledExam) {
        const dateInput = document.querySelector('#examResultForm input[name="examDate"]');
        if (dateInput) dateInput.value = scheduledExam.exam_date;
        if (instructorInput) instructorInput.value = scheduledExam.instructor;
        if (instructorInfo) {
            instructorInfo.innerHTML = '<div style="font-weight:700;color:#333;"></div><div style="font-size:0.85rem;color:#666;"></div>';
            instructorInfo.children[0].textContent = scheduledExam.instructor;
            instructorInfo.children[1].textContent = `Examen à ${scheduledExam.location}`;
        }
        return;
    }
    if (instructorInfo) instructorInfo.textContent = 'Chargement des informations du moniteur…';
    await calculateMainInstructor({ revision, token });
};

// Fermer le modal
function loadScheduledExamFromUrl() {
    const id = new URLSearchParams(window.location.search).get('exam_result');
    const token = window.authSession?.getToken?.() || '';
    if (!id || !window.supabaseClient || !token) return Promise.resolve(false);
    const key = JSON.stringify([token, id]);
    if (scheduledExamLoadKey === key) return scheduledExamLoadPending;
    scheduledExamLoadKey = key;
    const loadRevision = ++scheduledExamLoadRevision;
    const revision = examResultModalRevision;
    scheduledExamLoadPending = (async () => { try {
        const authorize = window.authSession?.requirePageRole || window.authSession?.requireRole;
        if (!authorize) return false;
        const [user] = await Promise.all([authorize.call(window.authSession, 'student'), examResultDomReady]);
        if (!user || token !== window.authSession?.getToken?.() || loadRevision !== scheduledExamLoadRevision
            || scheduledExamLoadKey !== key || revision !== examResultModalRevision) return false;
        const { data, error } = await window.supabaseClient
            .from('driving_exam_dates')
            .select('id,exam_date,instructor,location,result')
            .eq('id', id)
            .maybeSingle();
        if (token !== window.authSession?.getToken?.() || loadRevision !== scheduledExamLoadRevision
            || scheduledExamLoadKey !== key || revision !== examResultModalRevision
            || id !== new URLSearchParams(window.location.search).get('exam_result') || error || !data || data.result) return false;
        await window.openExamResultModal({ scheduledExam: data });
        return true;
    } catch (error) {
        console.error('Chargement date examen:', error);
        return false;
    } })();
    return scheduledExamLoadPending;
}

window.closeExamResultModal = function() {
    examResultModalRevision++;
    selectedScheduledExam = null;
    const modal = document.getElementById('examResultModal');
    if (modal) {
        modal.classList.remove('active');
        document.body.style.overflow = '';
        
        // Reset form
        document.getElementById('examResultForm').reset();
        updateExamInsuranceConsent();
        selectedRating = 0;
        updateStarDisplay();
    }
};

// Définir la note (étoiles)
window.setRating = function(rating) {
    selectedRating = rating;
    document.getElementById('ratingValue').value = rating;
    updateStarDisplay();
};

// Mettre à jour l'affichage des étoiles
function updateStarDisplay() {
    const stars = document.querySelectorAll('.rating-star');
    stars.forEach((star, index) => {
        if (index < selectedRating) {
            star.classList.remove('far');
            star.classList.add('fas');
            star.style.color = '#FFD700';
        } else {
            star.classList.remove('fas');
            star.classList.add('far');
            star.style.color = '#ddd';
        }
    });
}

// Calculer le moniteur principal (75% des heures)
async function calculateMainInstructor({ revision = examResultModalRevision, token = window.authSession?.getToken?.() || '' } = {}) {
    const modal = document.getElementById('examResultModal');
    const current = () => currentExamResultModal(revision, token, modal);
    const instructorInfo = document.getElementById('instructorInfo');
    const selectedInstructorInput = document.getElementById('selectedInstructor');
    
    if (!window.supabaseClient || !window.dashboardState?.user?.email) {
        if (!current()) return;
        showManualInstructorSelection();
        return;
    }
    
    try {
        // Récupérer toutes les séances effectuées de l'élève via la table reservations avec jointure sur slots
        const { data: reservations, error } = await window.supabaseClient
            .from('reservations')
            .select(`
                *,
                slots (
                    instructor
                )
            `)
            .eq('email', window.dashboardState.user.email)
            .eq('status', 'done');
        if (!current()) return;
        
        if (error) {
            console.error('Erreur Supabase:', error);
            showManualInstructorSelection();
            return;
        }
        
        if (!reservations || reservations.length === 0) {
            showManualInstructorSelection('Aucune séance effectuée');
            return;
        }
        
        // Compter les heures par moniteur
        const instructorHours = {};
        reservations.forEach(reservation => {
            const instructor = reservation.slots?.instructor || 'Inconnu';
            instructorHours[instructor] = (instructorHours[instructor] || 0) + 1;
        });
        
        // Trouver le moniteur avec le plus d'heures
        let mainInstructor = null;
        let maxHours = 0;
        let totalHours = reservations.length;
        
        for (const [instructor, hours] of Object.entries(instructorHours)) {
            if (hours > maxHours) {
                maxHours = hours;
                mainInstructor = instructor;
            }
        }
        
        const percentage = Math.round((maxHours / totalHours) * 100);
        
        if (percentage >= 75) {
            instructorInfo.innerHTML = `
                <div style="display: flex; align-items: center; gap: 0.75rem;">
                    <i class="fas fa-user-tie" style="font-size: 1.5rem; color: #1976d2;"></i>
                    <div>
                        <div style="font-weight: 700; font-size: 1.1rem; color: #333;">${mainInstructor}</div>
                        <div style="font-size: 0.9rem; color: #666;">${maxHours}/${totalHours} séances (${percentage}%)</div>
                    </div>
                </div>
            `;
            selectedInstructorInput.value = mainInstructor;
        } else {
            // Afficher sélection manuelle si aucun moniteur n'atteint 75%
            showManualInstructorSelection(`Aucun moniteur principal (max: ${mainInstructor} ${percentage}%)`, instructorHours);
        }
        
    } catch (err) {
        if (!current()) return;
        console.error('Erreur calcul moniteur:', err);
        showManualInstructorSelection('Erreur de calcul');
    }
}

// Afficher la sélection manuelle du moniteur
function showManualInstructorSelection(message = '', instructorHours = {}) {
    const instructorInfo = document.getElementById('instructorInfo');
    const selectedInstructorInput = document.getElementById('selectedInstructor');
    
    // Liste des moniteurs disponibles
    const availableInstructors = Object.keys(instructorHours).length > 0
        ? Object.keys(instructorHours).filter(name => name.trim().toLowerCase() !== 'daho')
        : ['Sammy', 'Nail'];
    
    let html = '';
    if (message) {
        html += `<div style="color: #FF9800; margin-bottom: 0.75rem; font-size: 0.85rem;">
            <i class="fas fa-info-circle"></i> ${message}
        </div>`;
    }
    
    html += `<div style="font-weight: 600; margin-bottom: 0.5rem; font-size: 0.9rem;">Sélectionne ton moniteur principal :</div>`;
    html += `<select id="manualInstructorSelect" onchange="document.getElementById('selectedInstructor').value = this.value" style="width: 100%; padding: 0.6rem; border: 2px solid #ddd; border-radius: 8px; font-size: 0.95rem;">
        <option value="">-- Choisir un moniteur --</option>`;
    
    availableInstructors.forEach(instructor => {
        const hours = instructorHours[instructor] || 0;
        const label = hours > 0 ? `${instructor} (${hours} séances)` : instructor;
        html += `<option value="${instructor}">${label}</option>`;
    });
    
    html += `</select>`;
    
    instructorInfo.innerHTML = html;
    selectedInstructorInput.value = '';
}

// Soumettre le résultat d'examen
window.submitExamResult = async function(event) {
    event.preventDefault();
    
    const form = event.target;
    const submitButton = form.querySelector('button[type="submit"]');
    const originalButtonText = submitButton.innerHTML;
    
    // Vérifier que la note est définie
    if (!selectedRating || selectedRating < 1) {
        alert('Merci de donner une note au moniteur (1 a 5 etoiles).');
        return;
    }
    
    // Vérifier qu'un moniteur est sélectionné
    const instructor = document.getElementById('selectedInstructor').value;
    if (!instructor) {
        alert('Impossible de determiner le moniteur principal. Tu dois avoir effectue au moins 75% de tes heures avec un meme moniteur.');
        return;
    }
    
    submitButton.disabled = true;
    submitButton.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Envoi en cours...';
    
    try {
        const formData = new FormData(form);
        const pdfFile = document.getElementById('resultPdf')?.files?.[0] || null;
        if (pdfFile && pdfFile.type && pdfFile.type !== 'application/pdf') {
            alert('Merci de joindre uniquement une fiche resultat en PDF.');
            submitButton.disabled = false;
            submitButton.innerHTML = originalButtonText;
            return;
        }
        if (pdfFile && pdfFile.size > 4.5 * 1024 * 1024) {
            alert('Le PDF est trop lourd. Merci de joindre un fichier de moins de 4,5 Mo.');
            submitButton.disabled = false;
            submitButton.innerHTML = originalButtonText;
            return;
        }
        const data = {
            student_email: dashboardState.user.email,
            student_name: `${dashboardState.user.prenom || ''} ${dashboardState.user.nom || ''}`.trim(),
            result: formData.get('examResult'),
            exam_date: formData.get('examDate'),
            exam_date_id: formData.get('examDateId') || selectedScheduledExam?.id || '',
            instructor: instructor,
            rating: parseInt(selectedRating),
            appreciation: formData.get('appreciation') || null,
            submitted_at: new Date().toISOString()
        };
        if (data.result === 'passed' && insuranceInvitationAvailable && formData.has('insuranceEmailOptIn')) {
            data.insurance_email_opt_in = true;
        }
        if (pdfFile) {
            data.result_pdf = {
                name: pdfFile.name,
                type: pdfFile.type || 'application/pdf',
                size: pdfFile.size,
                data: await fileToDataUrl(pdfFile)
            };
        }
        
        const token = window.authSession?.getToken();
        if (!token) throw new Error('AUTH_REQUIRED');
        const response = await fetch('/.netlify/functions/submit-exam-result', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify(data)
        });
        const resultResponse = await response.json().catch(() => ({}));
        if (!response.ok || !resultResponse.ok) {
            throw new Error(resultResponse.error || 'EXAM_RESULT_FAILED');
        }
        
        // Succès
        closeExamResultModal();
        
        const resultText = data.result === 'passed' ? 'Felicitations !' : 'Courage pour la prochaine fois !';
        const insuranceFeedback = !data.insurance_email_opt_in ? '' : resultResponse.insurance_invitation_scheduled
            ? '\n\nTon invitation pour l’assurance auto est programmée pour demain.'
            : '\n\nTon invitation pour l’assurance auto n’a pas pu être programmée.';
        alert(`${resultText}\n\nTon resultat a ete enregistre avec succes.\n\nMerci pour ton retour sur ${instructor} !${insuranceFeedback}`);
        
    } catch (err) {
        console.error('Erreur soumission résultat:', err);
        alert('Une erreur est survenue. Veuillez reessayer.');
        submitButton.disabled = false;
        submitButton.innerHTML = originalButtonText;
    }
};

const examResultDomReady = document.readyState === 'loading'
    ? new Promise(resolve => document.addEventListener('DOMContentLoaded', resolve, { once: true }))
    : Promise.resolve();
examResultDomReady.then(() => {
    document.getElementById('examResultForm')?.addEventListener('change', event => {
        if (event.target.name === 'examResult') updateExamInsuranceConsent();
    });
});
window.addEventListener('auth-session-ready', loadScheduledExamFromUrl);
// requirePageRole also handles a guard that finished before this script registered.
loadScheduledExamFromUrl();


