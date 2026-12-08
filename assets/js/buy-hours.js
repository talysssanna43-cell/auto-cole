const PRICE_PER_COURSE = Object.freeze({ manual: 50, auto: 60, automatic: 60 });
let additionalHoursBusy = false;

function getStudentSession() {
    const user = window.dashboardState?.user || window.authSession?.getCachedUser();
    const token = window.authSession?.getToken();
    return { user, token };
}

window.buyAdditionalHours = async function buyAdditionalHours(quantity, totalAmount, gearboxType = 'manual') {
    if (additionalHoursBusy) return;
    const courses = Number(quantity);
    const transmission = ['auto', 'automatic'].includes(gearboxType) ? 'auto' : 'manual';
    const { user, token } = getStudentSession();

    if (!user?.email || !token) {
        alert('Ta session a expiré. Reconnecte-toi avant de payer.');
        window.location.href = 'connexion.html?redirect=espace-eleve.html';
        return;
    }

    if (!Number.isInteger(courses) || courses < 1 || courses > 40) {
        alert('Choisis un nombre de cours compris entre 1 et 40.');
        return;
    }

    additionalHoursBusy = true;
    try {
        if (!window.aebLegal) throw new Error('Recharge la page pour consulter les conditions de vente.');
        const acceptance = await window.aebLegal.requestAcceptance();
        if (!acceptance) return;
        const requestId = window.aebDrivingCredit.requestId({ owner: user.id || user.email, quantity: courses, transmission });
        sessionStorage.setItem('pendingHoursPurchase', JSON.stringify({
            quantity: courses,
            gearboxType: transmission,
            totalAmount: totalAmount || courses * PRICE_PER_COURSE[transmission],
            request_id: requestId
        }));

        const response = await fetch('/.netlify/functions/create-checkout-session', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`
            },
            body: JSON.stringify({
                ...acceptance,
                packId: 'heures-conduite',
                request_id: requestId,
                quantity: courses,
                gearboxType: transmission,
                customerEmail: user.email
            })
        });
        const result = await response.json().catch(() => ({}));
        if (window.aebDrivingCredit.releaseClosedRequest(result, requestId)) throw new Error('Le paiement précédent a expiré. Réessaie pour préparer un nouveau paiement.');
        if (!response.ok || result.ok === false || (result.completed === true && result.ok !== true)) {
            throw new Error(result.message || 'Impossible de créer la session de paiement.');
        }

        if (typeof window.closeBuyHoursModal === 'function') window.closeBuyHoursModal();
        if (result.completed === true) {
            window.aebDrivingCredit.finishRequest(requestId);
            sessionStorage.removeItem('pendingHoursPurchase');
            await window.aebDrivingCredit.refreshStudent();
            alert(window.aebDrivingCredit.completionMessage(result));
            return;
        }
        if (!result.url) throw new Error('Impossible de créer la session de paiement.');
        window.aebDrivingCredit.rememberCheckout(result.checkout_session_id, requestId);
        window.location.assign(result.url);
    } catch (error) {
        console.error('Achat de cours:', error);
        alert(`${error.message}\n\nTu peux contacter l'auto-école au 04 91 53 36 98.`);
    } finally { additionalHoursBusy = false; }
};

async function confirmCheckoutReturn(checkoutSessionId) {
    const { token } = getStudentSession();
    if (!token) throw new Error('Ta session a expiré. Reconnecte-toi pour vérifier le paiement.');

    const response = await fetch('/.netlify/functions/confirm-payment', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`
        },
        body: JSON.stringify({ checkoutSessionId })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) {
        throw new Error('La confirmation du paiement est encore en cours. Recharge la page dans quelques instants.');
    }
    return result.result || {};
}

window.addEventListener('DOMContentLoaded', async () => {
    const url = new URL(window.location.href);
    const paymentSuccess = url.searchParams.get('payment_success');
    const servicePurchase = url.searchParams.get('purchase') === 'service';
    if (paymentSuccess === 'false') {
        alert(servicePurchase ? 'Le paiement a été annulé. Aucune prestation n’a été achetée.' : 'Le paiement a été annulé. Aucun cours n’a été ajouté.');
        url.searchParams.delete('payment_success');
        url.searchParams.delete('purchase');
        window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
        return;
    }
    if (paymentSuccess !== 'true') return;

    const checkoutSessionId = url.searchParams.get('session_id');
    if (!checkoutSessionId) {
        alert("Référence de paiement manquante. Contacte l'auto-école si ton compte a été débité.");
        return;
    }

    try {
        const confirmation = await confirmCheckoutReturn(checkoutSessionId);
        window.aebDrivingCredit?.finishCheckout(checkoutSessionId);
        sessionStorage.removeItem('pendingHoursPurchase');
        url.searchParams.delete('payment_success');
        url.searchParams.delete('session_id');
        url.searchParams.delete('purchase');
        window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
        if (confirmation.activation_status === 'pending_review') {
            alert('Paiement reçu. Le contrat a changé depuis cet achat : l’agence doit vérifier son affectation. Aucun solde n’a été modifié.');
            return;
        }
        if (servicePurchase) {
            alert('Paiement confirmé. Ta prestation figure dans tes factures. Contacte l’agence pour organiser le rendez-vous.');
            await window.aebDrivingCredit?.refreshStudent();
            return;
        }
        const coursesAvailable = Number(confirmation.hours_available);
        const added = Number(confirmation.hours_credited);
        const unit = Number(confirmation.lesson_unit_minutes) === 45 ? 'cours' : 'heures';
        alert(`Paiement confirmé.${added > 0 ? ` Ajout : ${added} ${unit}.` : ''}${Number.isFinite(coursesAvailable) ? `\n\nTotal du forfait : ${coursesAvailable} ${unit}` : ''}`);

        await window.aebDrivingCredit?.refreshStudent();
        url.searchParams.delete('payment_success');
        url.searchParams.delete('session_id');
        window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
    } catch (error) {
        console.error('Confirmation du paiement:', error);
        alert(error.message);
    }
});
