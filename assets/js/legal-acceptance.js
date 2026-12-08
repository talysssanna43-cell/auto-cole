(function () {
    'use strict';
    const version = '2026-11-21';
    let opened = false;
    window.aebLegal = {
        version,
        async requestAcceptance() {
            if (opened) return null;
            opened = true;
            const dialog = document.createElement('dialog');
            dialog.setAttribute('aria-labelledby', 'purchaseTermsTitle');
            dialog.style.cssText = 'margin:auto;padding:24px;border:1px solid #cbd3e1;border-radius:8px;max-width:560px;width:calc(100% - 24px);color:#17172a;';
            dialog.innerHTML = '<form method="dialog"><h2 id="purchaseTermsTitle" style="font-size:1.4rem">Avant le paiement</h2>' +
                '<p style="margin:1rem 0">Les conditions du nouvel achat ne modifient pas vos anciens contrats. Les droits de rétractation et les modalités de résiliation figurent dans les CGV.</p>' +
                '<label style="display:flex;gap:12px;align-items:flex-start"><input type="checkbox" required style="margin-top:5px;width:20px;height:20px;flex:none">' +
                '<span>J’accepte les <a href="/assets/legal/cgv-breteuil-2026-11-21.pdf" target="_blank" rel="noopener" style="color:#f00078">CGV du 21 novembre 2026 (PDF)</a> pour cet achat.</span></label>' +
                '<p style="margin:1rem 0">Cette acceptation ne vaut ni consentement publicitaire ni renonciation au droit de rétractation.</p>' +
                '<div style="display:flex;flex-wrap:wrap;gap:12px"><button class="btn-secondary" type="button" data-cancel>Annuler</button><button class="btn-primary" value="accepted">Continuer vers le paiement</button></div></form>';
            document.body.appendChild(dialog);
            return new Promise(resolve => {
                dialog.querySelector('[data-cancel]').addEventListener('click', () => dialog.close('cancelled'));
                dialog.addEventListener('close', () => {
                    const result = dialog.returnValue === 'accepted' && dialog.querySelector('input').checked
                        ? { cgvAccepted: true, cgvVersion: version } : null;
                    opened = false;
                    dialog.remove();
                    resolve(result);
                }, { once: true });
                dialog.showModal();
            });
        }
    };
})();
