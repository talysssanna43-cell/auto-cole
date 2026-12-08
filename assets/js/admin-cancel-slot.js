// ============================================
// FONCTION DE SUPPRESSION DE CRÉNEAU
// ============================================

window.cancelDisplayedReservation = async function(button) {
    const student = JSON.parse(button.dataset.cancelStudent || '{}');
    button.disabled = true;
    try {
        await window.cancelSlotReservation(student.slotUuid, student.email, student.prenom, student.nom,
            student.slotDate, student.slotStart, student.reservationId);
    } finally { button.disabled = false; }
};

window.cancelSlotReservation = async function(slotId, studentEmail, studentFirstName, studentLastName, slotDate, slotStart, reservationId) {
    try {
        const token = window.authSession?.getToken?.();
        if (!token) {
            alert('Session administrateur expirée. Reconnecte-toi puis réessaie.');
            return;
        }
        if (!reservationId) {
            alert('Actualise le planning avant d\'annuler ce cours.');
            return;
        }

        // Confirmer la suppression
        const slotDateObj = new Date(slotDate);
        const confirmMsg = `⚠️ Confirmer la suppression de ce créneau ?\n\n` +
            `Élève : ${studentFirstName} ${studentLastName}\n` +
            `Email : ${studentEmail}\n` +
            `Date : ${slotDateObj.toLocaleDateString('fr-FR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' })}\n` +
            `Horaire : ${slotStart}\n\n` +
            `✅ Le créneau sera libéré\n` +
            `✅ Le solde de conduite sera recalculé pour l'élève`;
        
        if (!confirm(confirmMsg)) {
            return;
        }
        
        console.log('🗑️ Suppression du créneau:', slotId);
        window.showPlanningNotice?.('Annulation du cours en cours…', 'pending');
        
        const response = await fetch('/.netlify/functions/admin-cancel-slot', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ slot_id: slotId, reservation_id: reservationId })
        });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result?.ok) {
            console.error('Erreur suppression serveur:', result);
            window.showPlanningNotice?.('Le cours n’a pas été annulé. Réessaie.', 'error');
            alert('Erreur lors de la suppression du créneau.');
            return;
        }
        
        console.log('✅ Slot libéré');
        
        const balance = result.balance;
        const hoursMessage = balance
            ? `\n\nDisponible : ${balance.remaining} ${balance.unit} / ${balance.purchased}`
            : '';
        
        // 5. Fermer la modal
        const modal = document.getElementById('studentModal');
        if (modal) {
            modal.classList.remove('active');
        }
        
        // The confirmed transaction updates the planning without reloading the page.
        if (window.refreshPlanningAfterChange) {
            window.refreshPlanningAfterChange(result);
        } else if (window.refreshPlanning) {
            Promise.resolve(window.refreshPlanning()).catch(error => console.warn('Cours annulé, vérification du planning:', error));
        }

        const successMessage = `✅ Créneau supprimé avec succès !\n\n` +
            `Le créneau du ${slotDateObj.toLocaleDateString('fr-FR')} à ${slotStart} a été libéré.\n` +
            `${studentFirstName} ${studentLastName} peut maintenant réserver un autre créneau.` +
            hoursMessage;
        if (window.showPlanningNotice) window.showPlanningNotice(successMessage);
        else alert(successMessage);
        
    } catch (err) {
        console.error('Erreur lors de la suppression du créneau:', err);
        window.showPlanningNotice?.('Le cours n’a pas été annulé. Vérifie ta connexion puis réessaie.', 'error');
        alert('Erreur lors de la suppression du créneau.');
    }
};
