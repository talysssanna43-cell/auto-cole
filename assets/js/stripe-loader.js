(function () {
    'use strict';
    let pending = null;

    // Always load the genuine SDK from Stripe. A failed download can be retried.
    window.ensureStripeSdk = function () {
        if (typeof window.Stripe === 'function') return Promise.resolve(window.Stripe);
        if (pending) return pending;
        pending = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = 'https://js.stripe.com/v3/';
            script.async = true;
            const timer = setTimeout(() => finish(new Error('Le chargement du paiement sécurisé a pris trop de temps. Réessaie.')), 20000);
            function finish(error) {
                clearTimeout(timer);
                script.onload = null;
                script.onerror = null;
                if (error) {
                    script.remove();
                    reject(error);
                } else {
                    resolve(window.Stripe);
                }
            }
            script.onload = () => finish(typeof window.Stripe === 'function'
                ? null : new Error('Le paiement sécurisé ne s’est pas chargé. Réessaie.'));
            script.onerror = () => finish(new Error('Le paiement sécurisé ne s’est pas chargé. Vérifie ta connexion et réessaie.'));
            document.head.appendChild(script);
        }).catch(error => {
            pending = null;
            throw error;
        });
        return pending;
    };
})();
