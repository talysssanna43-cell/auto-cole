// Gestion du blocage de créneaux pour les examens de permis
const PERMIS_BLOCK_NOTES_PREFIX = 'PERMIS_JSON::';

function permisCleanText(value, max = 200) {
    return String(value || '').replace(/[<>]/g, '').trim().slice(0, max);
}

function permisEscapeHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
}

function parsePermisBlockNotes(notes) {
    const raw = String(notes || '').trim();
    if (raw.startsWith(PERMIS_BLOCK_NOTES_PREFIX)) {
        try {
            const data = JSON.parse(raw.slice(PERMIS_BLOCK_NOTES_PREFIX.length));
            return {
                location: permisCleanText(data.location, 60),
                examDate: permisCleanText(data.examDate, 10),
                candidates: Array.isArray(data.candidates) ? data.candidates.map((candidate) => ({
                    name: permisCleanText(candidate.name, 180),
                    phone: permisCleanText(candidate.phone, 30),
                    email: permisCleanText(candidate.email, 180).toLowerCase(),
                    transmission: permisCleanText(candidate.transmission, 10)
                })).filter((candidate) => candidate.name || candidate.email) : []
            };
        } catch (_) {}
    }

    const parts = raw.split('|').map((part) => part.trim()).filter(Boolean);
    const location = permisCleanText((parts[0] || '').replace(/^PERMIS\s*-\s*/i, ''), 60);
    const candidates = [];
    parts.slice(1).forEach((part) => {
        if (/^Eleve\s*:/i.test(part) || /^Candidats?\s*:/i.test(part)) {
            part.replace(/^Eleve\s*:\s*/i, '').replace(/^Candidats?\s*:\s*/i, '').split(',').forEach((name) => {
                const cleanName = permisCleanText(name.replace(/\s+-\s+Tel.*$/i, '').replace(/\s+-\s+(BM|BA)$/i, ''), 180);
                if (cleanName) candidates.push({ name: cleanName, phone: '', email: '', transmission: '' });
            });
        }
    });
    return { location, examDate: '', candidates };
}

function encodePermisBlockNotes(data) {
    return `${PERMIS_BLOCK_NOTES_PREFIX}${JSON.stringify({
        location: permisCleanText(data.location, 60),
        examDate: permisCleanText(data.examDate, 10),
        candidates: (data.candidates || []).map((candidate) => ({
            name: permisCleanText(candidate.name, 180),
            phone: permisCleanText(candidate.phone, 30),
            email: permisCleanText(candidate.email, 180).toLowerCase(),
            transmission: permisCleanText(candidate.transmission, 10)
        })).filter((candidate) => candidate.name || candidate.email)
    })}`;
}

function mergePermisBlockCandidates(existingNotes, nextCandidates, meta) {
    const parsed = parsePermisBlockNotes(existingNotes);
    const candidates = [...parsed.candidates];
    nextCandidates.forEach((candidate) => {
        const email = permisCleanText(candidate.email, 180).toLowerCase();
        const name = permisCleanText(candidate.name, 180).toLowerCase();
        const exists = candidates.some((current) => {
            const currentEmail = permisCleanText(current.email, 180).toLowerCase();
            const currentName = permisCleanText(current.name, 180).toLowerCase();
            return (email && currentEmail === email) || (!email && name && currentName === name);
        });
        if (!exists) candidates.push(candidate);
    });
    return encodePermisBlockNotes({
        location: meta.location || parsed.location,
        examDate: meta.examDate || parsed.examDate,
        candidates
    });
}

window.openDeletePermisModal = async function() {
    // Récupérer tous les créneaux permis depuis la base de données
    try {
        const { data: permisSlots, error } = await window.supabaseClient
            .from('slots')
            .select('id, start_at, end_at, instructor, notes')
            .eq('status', 'permis')
            .order('start_at', { ascending: true });
        
        if (error) {
            alert('❌ Erreur lors de la récupération: ' + error.message);
            return;
        }
        
        if (!permisSlots || permisSlots.length === 0) {
            alert('ℹ️ Aucun créneau permis à supprimer.');
            return;
        }
        
        // Filtrer pour ne garder que les créneaux à venir (pas encore passés)
        const now = new Date();
        const futurePermisSlots = permisSlots.filter(slot => {
            const slotDate = new Date(slot.start_at);
            return slotDate >= now;
        });
        
        if (futurePermisSlots.length === 0) {
            alert('ℹ️ Aucun créneau permis à venir. Les créneaux passés sont automatiquement masqués.');
            return;
        }
        
        // Construire la liste HTML
        const listHtml = futurePermisSlots.map(slot => {
            const startDate = new Date(slot.start_at);
            const endDate = new Date(slot.end_at);
            const dateStr = startDate.toLocaleDateString('fr-FR', { 
                weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris'
            });
            const timeOptions = { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' };
            const startTime = startDate.toLocaleTimeString('fr-FR', timeOptions);
            const endTime = endDate.toLocaleTimeString('fr-FR', timeOptions);
            const details = parsePermisBlockNotes(slot.notes);
            const location = details.location || 'Non renseigné';
            const candidateCount = details.candidates.length;
            
            return `
                <div style="display: flex; justify-content: space-between; align-items: center; padding: 12px; border: 1px solid var(--border); border-radius: 8px; margin-bottom: 8px; background: rgba(156, 39, 176, 0.08);">
                    <div style="flex: 1;">
                        <div style="font-weight: 600; color: #7b1fa2; font-size: 0.9rem;">
                            <i class="fas fa-id-card"></i> ${dateStr}
                        </div>
                        <div style="font-size: 0.85rem; color: var(--text2); margin-top: 4px;">
                            ${startTime} - ${endTime} · ${permisEscapeHtml(slot.instructor)} · ${permisEscapeHtml(location)}${candidateCount ? ` · ${candidateCount} élève${candidateCount > 1 ? 's' : ''}` : ''}
                        </div>
                    </div>
                    <button onclick="deletePermisSlot('${slot.id}')"
                        style="padding: 8px 14px; border: none; border-radius: 6px; background: #dc3545; color: white; font-weight: 600; cursor: pointer; font-size: 0.85rem;">
                        <i class="fas fa-trash"></i> Supprimer
                    </button>
                </div>
            `;
        }).join('');
        
        // Créer / afficher la modal
        let modal = document.getElementById('deletePermisModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'deletePermisModal';
            modal.className = 'student-details-modal';
            modal.style.display = 'flex';
            document.body.appendChild(modal);
        }
        modal.innerHTML = `
            <div class="student-details-content" style="max-width: 600px; max-height: 80vh; overflow-y: auto;">
                <div class="student-details-header">
                    <h3><i class="fas fa-id-card" style="margin-right:8px; color: #ffc107;"></i> Supprimer un créneau permis</h3>
                    <button class="modal-close" onclick="closeDeletePermisModal()"><i class="fas fa-times"></i></button>
                </div>
                <div style="padding: 20px;">
                    <p style="margin-bottom: 16px; color: var(--text2); font-size: 0.9rem;">
                        Sélectionne le créneau à supprimer. Il redeviendra disponible pour les élèves.
                    </p>
                    ${listHtml}
                </div>
            </div>
        `;
        modal.style.display = 'flex';
    } catch (err) {
        console.error('Erreur:', err);
        alert('❌ Erreur: ' + err.message);
    }
};

window.closeDeletePermisModal = function() {
    const modal = document.getElementById('deletePermisModal');
    if (modal) modal.style.display = 'none';
};

window.deletePermisSlot = async function(slotId) {
    if (!confirm('Supprimer ce créneau permis ?\n\nIl redeviendra disponible pour les élèves.')) {
        return;
    }
    
    try {
        const { data, error } = await window.supabaseClient
            .from('slots')
            .delete()
            .eq('id', slotId)
            .eq('status', 'permis')
            .select('id');
        
        if (error) {
            alert('❌ Erreur lors de la suppression: ' + error.message);
            return;
        }

        if (!data?.length) {
            alert('Ce créneau a changé ou a déjà été supprimé. Actualise le planning.');
            return;
        }
        
        closeDeletePermisModal();
        if (typeof window.refreshPlanningAfterChange === 'function') {
            window.refreshPlanningAfterChange({ removedSlotIds: [slotId] });
        } else if (typeof window.refreshPlanning === 'function') {
            Promise.resolve(window.refreshPlanning()).catch(error => console.warn('Examen supprimé, actualisation:', error));
        }
        if (window.showPlanningNotice) window.showPlanningNotice('Créneau permis supprimé.');
        else alert('✅ Créneau supprimé ! Il est à nouveau disponible.');
    } catch (err) {
        console.error('Erreur:', err);
        alert('❌ Erreur: ' + err.message);
    }
};

// Liste des candidats sélectionnés
let selectedCandidates = [];

window.openPermisModal = function() {
    console.log('🔵 openPermisModal appelée');
    const modal = document.getElementById('permisModal');
    if (modal) {
        console.log('✅ Modal trouvée');
        modal.style.display = 'flex';
        // Pré-remplir avec la date du jour
        const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
        const dateInput = document.getElementById('permisDate');
        if (dateInput) {
            dateInput.value = today;
        }
        
        // Réinitialiser la liste des candidats
        selectedCandidates = [];
        window.updateCandidatesList();
    } else {
        console.error('❌ Modal permisModal non trouvée');
    }
};

window.closePermisModal = function() {
    const modal = document.getElementById('permisModal');
    if (modal) {
        modal.style.display = 'none';
        document.getElementById('permisForm').reset();
        selectedCandidates = [];
    }
};

// Autocomplétion pour rechercher les élèves
let candidateAutocompleteTimeout = null;
window.searchCandidate = async function(input) {
    const searchTerm = input.value.trim();
    const suggestionsContainer = document.getElementById('candidateSuggestions');
    
    if (!suggestionsContainer) return;
    
    if (searchTerm.length < 2) {
        suggestionsContainer.style.display = 'none';
        return;
    }
    
    clearTimeout(candidateAutocompleteTimeout);
    candidateAutocompleteTimeout = setTimeout(async () => {
        try {
            const safeSearch = searchTerm.replace(/[\\%_(),."]/g, ' ').trim();
            if (safeSearch.length < 2) return;
            const { data: users, error } = await window.supabaseClient
                .from('users')
                .select('email, prenom, nom, telephone, transmission_type, forfait')
                .or(`prenom.ilike.%${safeSearch}%,nom.ilike.%${safeSearch}%,email.ilike.%${safeSearch}%`)
                .limit(10);
            
            if (error) {
                console.error('Erreur recherche:', error);
                return;
            }
            
            if (!users || users.length === 0) {
                suggestionsContainer.innerHTML = '<div style="padding: 0.75rem; color: #999;">Aucun élève trouvé</div>';
                suggestionsContainer.style.display = 'block';
                return;
            }
            
            suggestionsContainer.innerHTML = users.map(user => `
                <div class="candidate-suggestion" data-permis-candidate="${permisEscapeHtml(JSON.stringify([user.email, user.prenom, user.nom, user.telephone || '', user.transmission_type || '', user.forfait || '']))}"
                    style="padding: 0.75rem; cursor: pointer; border-bottom: 1px solid #eee; transition: background 0.2s;"
                    onmouseover="this.style.background='#f5f5f5'" onmouseout="this.style.background='white'">
                    <div style="font-weight: 600;">${permisEscapeHtml(user.prenom)} ${permisEscapeHtml(user.nom)}</div>
                    <div style="font-size: 0.85rem; color: #666;">${permisEscapeHtml(user.email)}</div>
                </div>
            `).join('');
            
            suggestionsContainer.style.display = 'block';
            
        } catch (err) {
            console.error('Erreur autocomplétion:', err);
        }
    }, 300);
};

function permisTransmissionLabel(value, forfait) {
    const raw = String(value || forfait || '').toLowerCase();
    if (raw.includes('auto') || raw.includes('ba')) return 'BA';
    if (raw.includes('manual') || raw.includes('manuelle') || raw.includes('bm')) return 'BM';
    return '';
}

window.selectCandidate = function(email, prenom, nom, telephone = '', transmissionType = '', forfait = '') {
    // Vérifier si déjà ajouté
    if (selectedCandidates.find(c => c.email === email)) {
        alert('Ce candidat est déjà dans la liste');
        return;
    }
    
    selectedCandidates.push({
        email,
        prenom,
        nom,
        telephone,
        transmission: permisTransmissionLabel(transmissionType, forfait)
    });
    window.updateCandidatesList();
    
    // Réinitialiser le champ de recherche
    const input = document.getElementById('candidateSearch');
    if (input) input.value = '';
    
    const suggestionsContainer = document.getElementById('candidateSuggestions');
    if (suggestionsContainer) suggestionsContainer.style.display = 'none';
};

window.removeCandidate = function(email) {
    selectedCandidates = selectedCandidates.filter(c => c.email !== email);
    window.updateCandidatesList();
};

window.updateCandidatesList = function() {
    const container = document.getElementById('selectedCandidatesList');
    if (!container) return;
    
    if (selectedCandidates.length === 0) {
        container.innerHTML = '<p style="color: #999; font-style: italic; text-align: center; padding: 1rem;">Aucun candidat ajouté</p>';
        return;
    }
    
    container.innerHTML = selectedCandidates.map(candidate => `
        <div style="display: flex; justify-content: space-between; align-items: center; padding: 0.75rem; background: #f8f9fa; border-radius: 8px; margin-bottom: 0.5rem;">
            <div>
                <div style="font-weight: 600;">${permisEscapeHtml(candidate.prenom)} ${permisEscapeHtml(candidate.nom)}</div>
                <div style="font-size: 0.85rem; color: #666;">${permisEscapeHtml(candidate.email)}</div>
            </div>
            <button type="button" data-permis-remove="${permisEscapeHtml(candidate.email)}"
                style="padding: 0.5rem 0.75rem; border: none; border-radius: 6px; background: #dc3545; color: white; cursor: pointer; font-size: 0.85rem;">
                <i class="fas fa-times"></i>
            </button>
        </div>
    `).join('');
}

window.submitPermisBlock = async function(event) {
    event.preventDefault();
    
    const date = document.getElementById('permisDate').value;
    const startTime = document.getElementById('permisStartTime').value;
    const endTime = document.getElementById('permisEndTime').value;
    const instructor = document.getElementById('permisInstructor').value;
    const location = document.getElementById('permisLocation').value;
    
    console.log('📝 Blocage de créneaux pour permis:', { date, startTime, endTime, instructor, location });
    
    // Vérifier que l'heure de fin est après l'heure de début
    if (endTime <= startTime) {
        alert('❌ L\'heure de fin doit être après l\'heure de début.');
        return;
    }
    
    // Vérifier qu'au moins un candidat est sélectionné
    if (selectedCandidates.length === 0) {
        alert('❌ Veuillez ajouter au moins un candidat au permis.');
        return;
    }
    
    const permisCandidates = selectedCandidates.map((candidate) => ({
        name: `${candidate.prenom || ''} ${candidate.nom || ''}`.trim(),
        phone: candidate.telephone || '',
        email: candidate.email || '',
        transmission: candidate.transmission || ''
    }));
    const submitButton = event.target?.querySelector('button[type="submit"]');
    if (submitButton?.disabled) return;
    if (submitButton) submitButton.disabled = true;
    window.showPlanningNotice?.('Enregistrement du permis…', 'pending');
    try {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('Session expirée. Reconnecte-toi.');
        const response = await fetch('/.netlify/functions/admin-block-exam', {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({ date, start_time: startTime, end_time: endTime, instructor, location, candidates: permisCandidates })
        });
        const result = await response.json();
        if (!response.ok || !result.ok) {
            const messages = {
                EXAM_SLOT_ALREADY_BOOKED: 'Un examen est déjà enregistré sur cette plage. Vérifie l’horaire choisi.',
                SLOT_NOT_AVAILABLE: 'Un examen est déjà enregistré sur cette plage. Vérifie l’horaire choisi.',
                EXAM_LOCATION_CONFLICT: 'Un examen est déjà enregistré sur ce créneau pour un autre centre. Vérifie le centre choisi.',
                INSTRUCTOR_NOT_AVAILABLE: 'Sélectionne un moniteur actif dans la liste.',
                INSTRUCTOR_NOT_FOUND: 'Sélectionne un moniteur actif dans la liste.',
                EXAM_VEHICLE_NOT_CONFIGURED: 'Aucun véhicule compatible n’est configuré pour cet examen.',
                STUDENT_EXAM_CONFLICT: 'Un candidat a déjà un autre examen sur cette plage. Choisis un autre horaire.',
                STUDENT_TIME_CONFLICT: 'Ce créneau ne peut pas être enregistré pour l’un des candidats.',
                STUDENT_NOT_FOUND: 'Un candidat est introuvable. Sélectionne des élèves existants.',
                AUTH_REQUIRED: 'Session expirée. Reconnecte-toi.',
                INVALID_EXAM_CANDIDATE: 'Vérifie le type de boîte et les coordonnées de chaque candidat.'
            };
            throw new Error(messages[result.error] || 'Le permis n’a pas été enregistré. Vérifie les horaires et les candidats.');
        }
        closePermisModal();
        // Show the confirmed row first; the full week refresh runs in the background.
        if (typeof window.refreshPlanningAfterChange === 'function') {
            window.refreshPlanningAfterChange(result, result.slot || {
                instructor, start_at: buildExamDateIso(date, startTime)
            });
        } else if (typeof window.refreshPlanning === 'function') {
            Promise.resolve(window.refreshPlanning()).catch(error => console.warn('Examen enregistré, actualisation:', error));
        }
        const candidatesNames = permisCandidates.map(candidate => candidate.name).join(', ');
        const message = `Créneau permis enregistré.\n${date} · ${startTime} - ${endTime} · ${instructor}\n${candidatesNames}`;
        if (window.showPlanningNotice) window.showPlanningNotice(message);
        else alert(message);
        
    } catch (err) {
        console.error('Erreur lors du blocage des créneaux:', err);
        if (window.showPlanningNotice) window.showPlanningNotice(err.message || 'Le permis n’a pas été enregistré.', 'error');
        else alert(err.message || 'Erreur lors du blocage. Réessaie.');
    } finally { if (submitButton) submitButton.disabled = false; }
};

// Fermer le modal en cliquant en dehors
document.addEventListener('click', (e) => {
    const candidate = e.target.closest?.('[data-permis-candidate]');
    if (candidate) window.selectCandidate(...JSON.parse(candidate.dataset.permisCandidate));
    const remove = e.target.closest?.('[data-permis-remove]');
    if (remove) window.removeCandidate(remove.dataset.permisRemove);
    const modal = document.getElementById('permisModal');
    if (modal && e.target === modal) {
        closePermisModal();
    }
});
