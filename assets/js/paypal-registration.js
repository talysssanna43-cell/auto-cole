(function () {
    let sdkPromise = null;
    let prepared = null;

    const container = () => document.getElementById('paypalButtonContainer');
    const feedback = () => document.getElementById('paypalPaymentFeedback');
    const option = () => document.getElementById('paypalPaymentOption');

    function message(value, kind = '') {
        const element = feedback();
        if (!element) return;
        element.className = `payment-feedback ${kind}`;
        element.textContent = value;
    }

    async function call(name, body) {
        const reply = await fetch(`/.netlify/functions/${name}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const result = await reply.json().catch(() => ({}));
        if (result.error === 'EMAIL_VERIFICATION_REQUIRED') return result;
        if (!reply.ok) {
            const known = {
                ACCOUNT_EXISTS: 'Un compte existe déjà avec cette adresse e-mail.',
                REGISTRATION_ALREADY_STARTED: 'Une inscription est déjà commencée avec cette adresse e-mail. Contacte l’auto-école.',
                PAYMENT_ALREADY_PROCESSING: 'Ce paiement est déjà en cours de finalisation.',
                ORDER_SUPERSEDED: 'Cette tentative de paiement a été remplacée. Reprends la dernière inscription.',
                PAYMENT_REQUIRES_REVIEW: 'Le paiement a été reçu et doit être rapproché par l’agence. Ne paie pas à nouveau ; contacte l’auto-école.',
                EXPRESS_APPROVAL_REQUIRED: 'Le Permis Express nécessite un lien personnel approuvé.',
                PAYMENT_NOT_COMPLETED: 'PayPal n’a pas encore confirmé le paiement.'
            };
            const error = new Error(known[result.error] || 'Le paiement PayPal n’a pas pu être confirmé. Réessaie ou contacte l’auto-école.');
            error.code = result.error;
            throw error;
        }
        return result;
    }

    async function loadSdk() {
        if (sdkPromise) return sdkPromise;
        const reply = await fetch('/.netlify/functions/paypal-config');
        const config = await reply.json().catch(() => ({}));
        if (!reply.ok || !config.enabled || !config.clientId) throw new Error('PayPal est momentanément indisponible.');
        sdkPromise = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            const sandboxBuyer = config.mode === 'sandbox' ? '&buyer-country=FR' : '';
            script.src = `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(config.clientId)}&currency=EUR&locale=fr_FR&components=buttons,funding-eligibility&enable-funding=paylater${sandboxBuyer}`;
            script.onload = () => window.paypal ? resolve(window.paypal) : reject(new Error('PayPal ne répond pas.'));
            script.onerror = () => reject(new Error('Le chargement de PayPal a échoué.'));
            document.head.appendChild(script);
        });
        return sdkPromise;
    }

    async function finalize(orderId) {
        message('Vérification du paiement auprès de PayPal…', 'processing');
        try {
            const result = await call('paypal-capture-order', { orderId });
            message('Paiement confirmé. Finalisation de votre inscription…', 'success');
            if (!window.adminInscriptionMode) window.registrationDraft?.clear();
            window.location.replace('inscription-success.html');
            return result;
        } catch (error) {
            message(`${error.message} Si PayPal indique que vous avez payé, ne recommencez pas un autre paiement : utilisez le bouton de vérification ci-dessous.`, 'error');
            const retry = document.createElement('button');
            retry.type = 'button';
            retry.className = 'btn-secondary';
            retry.textContent = 'Vérifier mon paiement PayPal';
            retry.addEventListener('click', () => { retry.remove(); finalize(orderId); });
            container()?.replaceChildren(retry);
        }
    }

    window.preparePayPalRegistration = async (formData, documents, purchase) => {
        prepared = {
            source: 'registration',
            ...window.registrationEmailProofPayload(),
            expressRequest: new URLSearchParams(window.location.search).get('expressRequest'),
            expressToken: new URLSearchParams(window.location.search).get('expressToken'),
            cgvAccepted: document.getElementById('cgv')?.checked === true,
            cgvVersion: '2026-11-21',
            amount: purchase.amountCents,
            currency: 'eur',
            packId: purchase.packId,
            packLabel: purchase.packLabel,
            hours: purchase.hours,
            transmission: purchase.transmission,
            customerEmail: formData.email,
            description: `Inscription Auto-Ecole Breteuil - ${purchase.packLabel}`,
            registration: {
                commercial_consent: formData.commercial_consent,
                commercial_notice_version: formData.commercial_notice_version,
                prenom: formData.prenom,
                nom: formData.nom,
                email: formData.email,
                telephone: formData.telephone,
                password: formData.password,
                dateNaissance: formData.dateNaissance,
                genre: formData.genre,
                adresse: formData.adresse,
                codePostal: formData.codePostal,
                ville: formData.ville,
                numeroNeph: formData.numeroNeph,
                codeObtained: formData.codeObtained,
                contract_student_details: window.getContractRegistrationDetails(formData),
                ...window.getRegistrationDiscoveryData(formData),
                referralCode: window.referralCode || null,
                documents
            }
        };
        let order;
        try { order = await call('paypal-create-order', prepared); }
        catch (error) {
            message(error.message, 'error');
            if (error.code === 'REGISTRATION_ALREADY_STARTED') window.appendRegistrationRecoveryLink?.(feedback());
            throw error;
        }
        if (window.handleRegistrationEmailResponse(order)) { prepared = null; return; }
        const paypal = await loadSdk();
        if (!paypal.FUNDING?.PAYLATER) throw new Error('Le paiement en plusieurs fois PayPal n’est pas proposé pour cet achat.');
        const snapshot = prepared;
        let priceChanged = false;
        const buttons = paypal.Buttons({
            fundingSource: paypal.FUNDING.PAYLATER,
            createOrder: async () => {
                if (prepared !== snapshot) throw new Error('Le formulaire a changé. Valide-le à nouveau.');
                window.refreshSeasonalRegistrationPrices?.();
                if (window.getSelectedPurchaseDetails().amountCents !== snapshot.amount) {
                    priceChanged = true;
                    throw new Error('Le tarif du forfait a changé.');
                }
                return order.orderId;
            },
            onApprove: async (data) => finalize(data.orderID),
            onCancel: () => message('Paiement PayPal annulé. Aucun dossier élève n’a été créé.'),
            onError: (error) => {
                if (error?.code === 'PAYMENT_REQUIRES_REVIEW') {
                    message('Le paiement a été reçu et doit être rapproché par l’agence. Ne paie pas à nouveau ; contacte l’auto-école.', 'error');
                    return;
                }
                if (priceChanged) {
                    prepared = null;
                    container()?.replaceChildren();
                    message('Le tarif du forfait a changé. Vérifie le nouveau total, puis clique à nouveau sur Continuer avec PayPal.', 'error');
                    return;
                }
                message('PayPal n’a pas pu terminer le paiement. Réessaie ou contacte l’auto-école.', 'error');
                if (error?.code === 'REGISTRATION_ALREADY_STARTED' || /inscription.*commenc/i.test(String(error?.message || error)))
                    window.appendRegistrationRecoveryLink?.(feedback());
            }
        });
        if (!buttons.isEligible()) throw new Error('PayPal ne propose pas le paiement en plusieurs fois pour cet achat.');
        container().replaceChildren();
        await buttons.render('#paypalButtonContainer');
        message('Poursuis avec le bouton PayPal. Les options disponibles seront indiquées par PayPal.');
    };

    document.addEventListener('DOMContentLoaded', async () => {
        const form = document.getElementById('inscriptionForm');
        const invalidate = () => {
            if (!prepared) return;
            prepared = null;
            container()?.replaceChildren();
            message('Le formulaire a changé. Valide-le à nouveau avant de payer.');
        };
        form?.addEventListener('input', invalidate);
        form?.addEventListener('change', invalidate);
        try {
            const reply = await fetch('/.netlify/functions/paypal-config');
            const config = await reply.json().catch(() => ({}));
            if (reply.ok && config.enabled && config.clientId && option()) {
                option().dataset.available = 'true';
                option().hidden = false;
                if (typeof window.updatePaymentMethod === 'function') window.updatePaymentMethod();
            }
        } catch (_) {
            // Stripe remains available if PayPal is not configured.
        }
    });
})();
