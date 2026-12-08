// Gestion du blocage de créneaux indisponibles

window.openIndisponibleModal = function() {
    console.log('🔵 openIndisponibleModal appelée');
    const modal = document.getElementById('indisponibleModal');
    if (modal) {
        console.log('✅ Modal trouvée');
        const blockModal = document.getElementById('indisponibleModal');
        if (blockModal) blockModal.style.display = 'none';
        modal.style.display = 'flex';
        // Pré-remplir avec la date du jour
        const today = new Date().toISOString().split('T')[0];
        const dateInput = document.getElementById('indisponibleDate');
        if (dateInput) {
            dateInput.value = today;
        }
    } else {
        console.error('❌ Modal indisponibleModal non trouvée');
    }
};

window.closeIndisponibleModal = function() {
    const modal = document.getElementById('indisponibleModal');
    if (modal) {
        modal.style.display = 'none';
        document.getElementById('indisponibleForm').reset();
    }
};

function unavailableTimeToMinutes(value) {
    const parts = String(value || '00:00').split(':').map(Number);
    return ((parts[0] || 0) * 60) + (parts[1] || 0);
}

function unavailableSlotStart(value) {
    return String(value || '').split('|')[0];
}

function unavailableSlotEnd(value) {
    return String(value || '').split('|')[1] || '';
}

function buildUnavailableSlots(date, startTime, endTime, instructor, reason) {
    const requestedStart = unavailableTimeToMinutes(startTime);
    const requestedEnd = unavailableTimeToMinutes(endTime);
    const rows = typeof window.getTimeRows === 'function'
        ? window.getTimeRows(instructor)
        : [];

    const planningSlots = rows
        .map((row) => {
            const start = unavailableSlotStart(row);
            const end = unavailableSlotEnd(row) || (typeof window.getEndForStart === 'function' ? window.getEndForStart(instructor, row, date) : '');
            return { start, end };
        })
        .filter((slot) => slot.start && slot.end)
        .filter((slot) => unavailableTimeToMinutes(slot.start) >= requestedStart && unavailableTimeToMinutes(slot.end) <= requestedEnd);

    if (planningSlots.length) {
        return planningSlots.map((slot) => ({
            date,
            start_time: slot.start,
            end_time: slot.end,
            instructor,
            reason
        }));
    }

    const slots = [];
    let currentTime = startTime;
    while (currentTime < endTime) {
        const parts = currentTime.split(':').map(Number);
        const nextHours = parts[0] + 2;
        const nextTime = `${String(nextHours).padStart(2, '0')}:${String(parts[1] || 0).padStart(2, '0')}`;
        if (nextTime > endTime) break;
        slots.push({
            date,
            start_time: currentTime,
            end_time: nextTime,
            instructor,
            reason
        });
        currentTime = nextTime;
    }
    return slots;
}

const unavailableBlockMessages = Object.freeze({
    AUTH_REQUIRED: 'Session admin expirée. Reconnecte-toi puis réessaie.',
    SLOT_NOT_AVAILABLE: 'Une séance, un examen ou une indisponibilité occupe déjà cette plage. Aucune modification effectuée.',
    RESERVATION_EXISTS: 'Une réservation existe sur cette plage. Elle ne peut pas être remplacée par une indisponibilité.',
    SLOT_HAS_RESERVATIONS: 'Ce créneau conserve une ancienne réservation. Ses horaires ne peuvent pas être modifiés sans toucher à son historique.',
    INVALID_SLOT_DATA: 'Vérifie la date et les heures de début et de fin.',
    INVALID_SLOT_DURATION: 'Vérifie les heures de début et de fin.',
    UNAVAILABLE_BLOCK_NOT_INSTALLED: 'La mise à jour du blocage des créneaux doit être installée dans Supabase. Aucun créneau modifié.',
    INSTRUCTOR_NOT_FOUND: 'Ce moniteur n’est pas rattaché au planning. Vérifie son nom ou ouvre directement un de ses créneaux.',
    AMBIGUOUS_INSTRUCTOR: 'Plusieurs moniteurs portent ce nom. Utilise le prénom et le nom complets.',
    SLOT_IN_PAST: 'La plage sélectionnée est déjà terminée.'
});

function unavailableBlockErrorMessage(error) {
    return unavailableBlockMessages[error?.message]
        || unavailableBlockMessages[error?.payload?.error]
        || 'Le serveur n’a pas confirmé le blocage. Vérifie le planning avant de réessayer.';
}

function showUnavailableNotice(message, type = 'success') {
    if (typeof document === 'undefined' || !document.body || typeof document.createElement !== 'function') return;

    let notice = document.getElementById('unavailablePlanningNotice');
    if (!notice) {
        notice = document.createElement('div');
        notice.id = 'unavailablePlanningNotice';
        notice.setAttribute('role', 'status');
        notice.setAttribute('aria-live', 'polite');
        Object.assign(notice.style, {
            position: 'fixed',
            top: '78px',
            right: '18px',
            zIndex: '11000',
            maxWidth: 'min(390px, calc(100vw - 36px))',
            padding: '13px 16px',
            border: '1px solid #e4e7ec',
            borderLeft: '4px solid #19a96b',
            borderRadius: '8px',
            background: '#ffffff',
            color: '#11182f',
            boxShadow: '0 12px 30px rgba(17, 24, 47, .16)',
            fontSize: '14px',
            fontWeight: '650',
            lineHeight: '1.45',
            whiteSpace: 'pre-line',
            opacity: '0',
            transform: 'translateY(-8px)',
            transition: 'opacity .18s ease, transform .18s ease'
        });
        document.body.appendChild(notice);
    }

    window.clearTimeout(window.unavailableNoticeTimer);
    notice.textContent = message;
    notice.style.borderLeftColor = type === 'error' ? '#d92d20' : type === 'pending' ? '#087cff' : '#19a96b';
    notice.style.opacity = '1';
    notice.style.transform = 'translateY(0)';
    if (type !== 'pending') window.unavailableNoticeTimer = window.setTimeout(() => {
        notice.style.opacity = '0';
        notice.style.transform = 'translateY(-8px)';
    }, type === 'error' ? 6000 : 3200);
}
window.showPlanningNotice = showUnavailableNotice;

async function requestUnavailableBlock({ date, startTime, endTime, instructor, reason }) {
    const token = window.authSession?.getToken?.();
    if (!token) throw new Error('AUTH_REQUIRED');
    const response = await fetch('/.netlify/functions/admin-block-unavailable', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ date, start_time: startTime, end_time: endTime, instructor, reason }),
        cache: 'no-store'
    });
    const payload = await response.json().catch(() => ({ ok: false, error: 'INVALID_SERVER_RESPONSE' }));
    if (!response.ok || !payload.ok) {
        const error = new Error(payload.error || 'BLOCK_UNAVAILABLE_FAILED');
        error.payload = payload;
        throw error;
    }
    return payload;
}

function refreshUnavailablePlanning(change = {}) {
    if (typeof window.refreshPlanningAfterChange === 'function') {
        window.refreshPlanningAfterChange(change);
    } else if (typeof window.refreshPlanning === 'function') {
        Promise.resolve(window.refreshPlanning()).catch(error => {
            console.warn('Créneau enregistré, actualisation du planning:', error);
            showUnavailableNotice('Le changement est enregistré. Réessaie l’actualisation du planning.', 'error');
        });
    }
}

function unavailableSuccessMessage({ date, startTime, endTime, instructor }) {
    return `Créneau indisponible enregistré.\n\nDate: ${date}\nHoraire: ${startTime} - ${endTime}\nMoniteur: ${instructor}`;
}

window.submitIndisponibleBlock = async function(event) {
    event.preventDefault();
    const button = event.target?.querySelector('button[type="submit"]');
    if (window.unavailableBlockSubmitting) return;
    
    const date = document.getElementById('indisponibleDate').value;
    const startTime = document.getElementById('indisponibleStartTime').value;
    const endTime = document.getElementById('indisponibleEndTime').value;
    const instructor = document.getElementById('indisponibleInstructor').value;
    const reason = document.getElementById('indisponibleReason').value || 'Indisponible';
    
    console.log('📝 Blocage de créneaux indisponibles:', { date, startTime, endTime, instructor, reason });
    
    // Vérifier que l'heure de fin est après l'heure de début
    if (endTime <= startTime) {
        showUnavailableNotice('L\'heure de fin doit être après l\'heure de début.', 'error');
        return;
    }
    
    window.unavailableBlockSubmitting = true;
    if (button) button.disabled = true;
    showUnavailableNotice('Enregistrement de l’indisponibilité…', 'pending');
    try {
        const payload = await requestUnavailableBlock({ date, startTime, endTime, instructor, reason });
        closeIndisponibleModal();
        refreshUnavailablePlanning(payload);
        showUnavailableNotice(unavailableSuccessMessage({ date, startTime, endTime, instructor }));
    } catch (err) {
        console.error('Erreur lors du blocage des créneaux:', err);
        showUnavailableNotice(unavailableBlockErrorMessage(err), 'error');
    } finally {
        window.unavailableBlockSubmitting = false;
        if (button) button.disabled = false;
    }
};

// Shortcut used from an available planning cell: no second form to complete.
window.blockPlanningSlotUnavailable = async function(slotInfo) {
    const date = String(slotInfo?.dateStr || '').trim();
    const startTime = String(slotInfo?.start || '').trim();
    const endTime = String(slotInfo?.end || '').trim();
    const instructor = String(slotInfo?.instructor || '').trim();
    const reason = 'Indisponible depuis le planning';
    if (!date || !startTime || !endTime || !instructor || endTime <= startTime) {
        showUnavailableNotice('Les informations de ce créneau sont incomplètes. Recharge le planning puis réessaie.', 'error');
        return;
    }
    if (window.unavailableBlockSubmitting) return;

    window.unavailableBlockSubmitting = true;
    showUnavailableNotice('Enregistrement de l’indisponibilité…', 'pending');
    try {
        const payload = await requestUnavailableBlock({ date, startTime, endTime, instructor, reason });
        refreshUnavailablePlanning(payload);
        showUnavailableNotice(unavailableSuccessMessage({ date, startTime, endTime, instructor }));
    } catch (err) {
        console.error('Erreur lors du blocage direct du créneau:', err);
        showUnavailableNotice(unavailableBlockErrorMessage(err), 'error');
    } finally {
        window.unavailableBlockSubmitting = false;
    }
};

function unavailableHtml(value) {
    return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

window.openUnavailablePlanningSlot = function(encoded) {
    const slot = JSON.parse(decodeURIComponent(encoded));
    const format = value => new Date(value).toLocaleString('fr-FR', {
        timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', year: 'numeric',
        hour: '2-digit', minute: '2-digit'
    });
    return window.deleteIndisponibleSlot(slot.id,
        `${slot.instructor || ''} : ${format(slot.start_at)} au ${format(slot.end_at)}`);
};

window.openClosedPlanningSlot = async function(slot) {
    const date = slot.dateStr || slot.date;
    if (window.unavailableReopening) return;
    window.unavailableReopening = true;
    showUnavailableNotice('Ouverture du créneau…', 'pending');
    try {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('Session expirée. Reconnecte-toi.');
        const result = await fetch('/.netlify/functions/admin-open-planning-slot', {
            method:'POST', headers:{Authorization:`Bearer ${token}`, 'Content-Type':'application/json'},
            body:JSON.stringify({date,start_time:slot.start,end_time:slot.end,instructor:slot.instructor})
        });
        const payload = await result.json();
        if (!result.ok || !payload.ok) throw new Error(payload.message || payload.error || 'Ouverture impossible');
        refreshUnavailablePlanning(payload);
        showUnavailableNotice(`Créneau rendu disponible.\n${date} · ${slot.start} - ${slot.end} · ${slot.instructor}`);
    } catch(error) {
        showUnavailableNotice(error.message, 'error');
    } finally {
        window.unavailableReopening = false;
    }
};

window.openDeleteIndisponibleModal = async function() {
    try {
        const token = window.authSession?.getToken?.();
        if (!token) {
            alert('Session admin expirée. Reconnecte-toi.');
            return;
        }
        const res = await fetch('/.netlify/functions/admin-delete-unavailable-slot', {
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store'
        });
        const payload = await res.json().catch(() => ({ ok: false, error: 'INVALID_SERVER_RESPONSE' }));
        if (!res.ok || !payload.ok) {
            alert('❌ Erreur lors de la récupération: ' + (payload.error || 'DELETE_UNAVAILABLE_SLOT_FAILED'));
            return;
        }
        const indisponibleSlots = payload.slots || [];
        
        if (!indisponibleSlots || indisponibleSlots.length === 0) {
            alert('ℹ️ Aucun créneau indisponible à supprimer.');
            return;
        }
        
        // Garder les créneaux d'aujourd'hui et à venir, même si l'heure de début est déjà passée.
        const now = new Date();
        now.setHours(0, 0, 0, 0);
        const futureIndisponibleSlots = indisponibleSlots.filter(slot => {
            const slotDate = new Date(slot.start_at);
            slotDate.setHours(0, 0, 0, 0);
            return slotDate >= now;
        });
        
        const pastSlots = indisponibleSlots.filter(slot => !futureIndisponibleSlots.includes(slot));
        
        // Construire la liste HTML
        const listHtml = [...futureIndisponibleSlots, ...pastSlots].map(slot => {
            const startDate = new Date(slot.start_at);
            const endDate = new Date(slot.end_at);
            const dateStr = startDate.toLocaleDateString('fr-FR', { 
                weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris'
            });
            const startTime = startDate.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
            const endTime = endDate.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' });
            const reason = slot.notes ? slot.notes.replace('INDISPONIBLE - ', '').replace('CONGÉS - ', '') : 'Non renseigné';
            
            return `
                <div style="display: flex; justify-content: space-between; align-items: center; padding: 12px; border: 1px solid var(--border); border-radius: 8px; margin-bottom: 8px; background: rgba(220, 53, 69, 0.08);">
                    <div style="flex: 1;">
                        <div style="font-weight: 600; color: #c82333; font-size: 0.9rem;">
                            <i class="fas fa-ban"></i> ${dateStr}
                        </div>
                        <div style="font-size: 0.85rem; color: var(--text2); margin-top: 4px;">
                            ${startTime} - ${endTime} · ${unavailableHtml(slot.instructor)} · ${unavailableHtml(reason)}
                        </div>
                    </div>
                    <button onclick="deleteIndisponibleSlot('${unavailableHtml(encodeURIComponent(slot.id))}')"
                        style="padding: 8px 14px; border: none; border-radius: 6px; background: #dc3545; color: white; font-weight: 600; cursor: pointer; font-size: 0.85rem;">
                        <i class="fas fa-unlock"></i> Rendre disponible
                    </button>
                </div>
            `;
        }).join('');
        
        // Créer / afficher la modal
        let modal = document.getElementById('deleteIndisponibleModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'deleteIndisponibleModal';
            modal.className = 'modal-overlay';
            modal.style.display = 'none';
            document.body.appendChild(modal);
        }
        
        modal.innerHTML = `
            <div class="modal" style="max-width: 700px;">
                <div class="modal-header">
                    <h3>Indisponibilités · Tous les moniteurs</h3>
                    <button class="modal-close" onclick="closeDeleteIndisponibleModal()"><i class="fas fa-times"></i></button>
                </div>
                <div class="modal-body">
                    <p style="margin-bottom: 16px; color: var(--text2); font-size: 0.9rem;">
                        ${indisponibleSlots.length} créneaux bloqués. Les créneaux à venir apparaissent en premier. Les fermetures habituelles restent applicables.
                    </p>
                    <div style="max-height: 400px; overflow-y: auto;">
                        ${listHtml}
                    </div>
                </div>
            </div>
        `;
        
        modal.style.display = 'flex';
        
    } catch (err) {
        console.error('Erreur:', err);
        alert('❌ Erreur: ' + err.message);
    }
};

window.closeDeleteIndisponibleModal = function() {
    const modal = document.getElementById('deleteIndisponibleModal');
    if (modal) modal.style.display = 'none';
};

window.deleteIndisponibleSlot = async function(slotId, description = '') {
    if (window.unavailableReopening) return;
    window.unavailableReopening = true;
    showUnavailableNotice('Ouverture du créneau…', 'pending');
    try {
        const token = window.authSession?.getToken?.();
        if (!token) {
            showUnavailableNotice('Session admin expirée. Reconnecte-toi.', 'error');
            return;
        }

        const res = await fetch('/.netlify/functions/admin-delete-unavailable-slot', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ slot_id: slotId }),
            cache: 'no-store'
        });
        const payload = await res.json().catch(() => ({ ok: false, error: 'INVALID_SERVER_RESPONSE' }));
        
        if (!res.ok || !payload.ok) {
            showUnavailableNotice('Erreur lors de la suppression : ' + (payload.error || 'DELETE_UNAVAILABLE_SLOT_FAILED'), 'error');
            return;
        }

        closeDeleteIndisponibleModal();
        refreshUnavailablePlanning({ ...payload, removedSlotIds: [slotId] });
        showUnavailableNotice(`Indisponibilité retirée.${description ? `\n${description}` : ''}`);
    } catch (err) {
        console.error('Erreur:', err);
        showUnavailableNotice('Erreur : ' + err.message, 'error');
    } finally {
        window.unavailableReopening = false;
    }
};
