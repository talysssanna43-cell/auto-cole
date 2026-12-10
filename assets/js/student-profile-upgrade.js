(function () {
    const PACKS = Object.freeze({
        'tarif-express-5': { label: 'Permis Express boite manuelle - 5 cours', price: 699, courses: 5, transmission: 'BM' },
        'tarif-express-8': { label: 'Permis Express boite manuelle - 8 cours', price: 999, courses: 8, transmission: 'BM' },
        'tarif-express-10': { label: 'Permis Express boite manuelle - 10 cours', price: 1199, courses: 10, transmission: 'BM' },
        'tarif-express-13': { label: 'Permis Express boite manuelle - 13 cours', price: 1299, courses: 13, transmission: 'BM' },
        'tarif-express-20': { label: 'Permis Express boite manuelle - 20 cours', price: 1799, courses: 20, transmission: 'BM' },
        'tarif-express-auto-5': { label: 'Permis Express boite automatique - 5 cours', price: 799, courses: 5, transmission: 'BA' },
        'tarif-express-auto-8': { label: 'Permis Express boite automatique - 8 cours', price: 1099, courses: 8, transmission: 'BA' },
        'tarif-express-auto-10': { label: 'Permis Express boite automatique - 10 cours', price: 1299, courses: 10, transmission: 'BA' },
        'tarif-express-auto-13': { label: 'Permis Express boite automatique - 13 cours', price: 1399, courses: 13, transmission: 'BA' },
        'tarif-chill-5': { label: 'Chill boite manuelle - 5 cours', price: 245, courses: 5, transmission: 'BM' },
        'tarif-chill-10': { label: 'Chill boite manuelle - 10 cours', price: 495, courses: 10, transmission: 'BM' },
        'tarif-chill-20': { label: 'Chill boite manuelle - 20 cours', price: 799, courses: 20, transmission: 'BM' },
        'tarif-chill-25': { label: 'Chill boite manuelle - 25 cours', price: 999, courses: 25, transmission: 'BM' },
        'tarif-chill-30': { label: 'Chill boite manuelle - 30 cours', price: 1149, courses: 30, transmission: 'BM' },
        'tarif-premium-5': { label: 'Premium boite manuelle - 5 cours', price: 389, courses: 5, transmission: 'BM' },
        'tarif-premium-10': { label: 'Premium boite manuelle - 10 cours', price: 595, courses: 10, transmission: 'BM' },
        'tarif-premium-20': { label: 'Premium boite manuelle - 20 cours', price: 829, courses: 20, transmission: 'BM' },
        'tarif-premium-25': { label: 'Premium boite manuelle - 25 cours', price: 1095, courses: 25, transmission: 'BM' },
        'tarif-premium-30': { label: 'Premium boite manuelle - 30 cours', price: 1249, courses: 30, transmission: 'BM' },
        'tarif-accelere-5': { label: 'Accelere boite manuelle - 5 cours', price: 495, courses: 5, transmission: 'BM' },
        'tarif-accelere-10': { label: 'Accelere boite manuelle - 10 cours', price: 745, courses: 10, transmission: 'BM' },
        'tarif-accelere-20': { label: 'Accelere boite manuelle - 20 cours', price: 965, courses: 20, transmission: 'BM' },
        'tarif-accelere-25': { label: 'Accelere boite manuelle - 25 cours', price: 1199, courses: 25, transmission: 'BM' },
        'tarif-accelere-30': { label: 'Accelere boite manuelle - 30 cours', price: 1399, courses: 30, transmission: 'BM' },
        'tarif-chill-auto-5': { label: 'Chill boite automatique - 5 cours', price: 269, courses: 5, transmission: 'BA' },
        'tarif-chill-auto-10': { label: 'Chill boite automatique - 10 cours', price: 535, courses: 10, transmission: 'BA' },
        'tarif-chill-auto-13': { label: 'Chill boite automatique - 13 cours', price: 565, courses: 13, transmission: 'BA' },
        'tarif-premium-auto-5': { label: 'Premium boite automatique - 5 cours', price: 379, courses: 5, transmission: 'BA' },
        'tarif-premium-auto-10': { label: 'Premium boite automatique - 10 cours', price: 595, courses: 10, transmission: 'BA' },
        'tarif-premium-auto-13': { label: 'Premium boite automatique - 13 cours', price: 599, courses: 13, transmission: 'BA' },
        'tarif-accelere-auto-5': { label: 'Accelere boite automatique - 5 cours', price: 499, courses: 5, transmission: 'BA' },
        'tarif-accelere-auto-10': { label: 'Accelere boite automatique - 10 cours', price: 645, courses: 10, transmission: 'BA' },
        'tarif-accelere-auto-13': { label: 'Accelere boite automatique - 13 cours', price: 775, courses: 13, transmission: 'BA' },
        'tarif-aac-20': { label: 'Conduite accompagnee - 20 cours', price: 889, courses: 20, transmission: 'BM' },
        'tarif-supervisee-20': { label: 'Conduite supervisee - 20 cours', price: 889, courses: 20, transmission: 'BM' },
        'tarif-aac-auto-13': { label: 'AAC boite automatique - 13 cours', price: 639, courses: 13, transmission: 'BA' },
        'tarif-supervisee-auto-13': { label: 'Supervisee boite automatique - 13 cours', price: 639, courses: 13, transmission: 'BA' },
        'tarif-aac-accelere-20': { label: 'Conduite accompagnée accélérée boîte manuelle - 20 cours', price: 999, courses: 20, transmission: 'BM' },
        'tarif-supervisee-accelere-20': { label: 'Conduite supervisée accélérée boîte manuelle - 20 cours', price: 999, courses: 20, transmission: 'BM' },
        'tarif-aac-auto-accelere-13': { label: 'Conduite accompagnée accélérée boîte automatique - 13 cours', price: 739, courses: 13, transmission: 'BA' },
        'tarif-supervisee-auto-accelere-13': { label: 'Conduite supervisée accélérée boîte automatique - 13 cours', price: 739, courses: 13, transmission: 'BA' },
        '20h': { label: 'Chill boite manuelle - 20 cours', price: 799, courses: 20, transmission: 'BM' },
        chill: { label: 'Chill boite manuelle - 20 cours', price: 799, courses: 20, transmission: 'BM' },
        zen: { label: 'Chill boite manuelle - 20 cours', price: 799, courses: 20, transmission: 'BM' },
        'boite-auto': { label: 'Chill boite automatique - 13 cours', price: 565, courses: 13, transmission: 'BA' },
        accelere: { label: 'Accelere boite manuelle - 20 cours', price: 899, courses: 20, transmission: 'BM' },
        aac: { label: 'Conduite accompagnee - 20 cours', price: 889, courses: 20, transmission: 'BM' },
        supervisee: { label: 'Conduite supervisee - 20 cours', price: 889, courses: 20, transmission: 'BM' },
        am: { label: 'Voiture sans permis AM', price: 350, courses: 8, transmission: 'BA' }
    });

    const UPGRADE_PACK_IDS = [
        'tarif-chill-5', 'tarif-chill-10', 'tarif-chill-20', 'tarif-chill-25',
        'tarif-premium-5', 'tarif-premium-10', 'tarif-premium-20', 'tarif-premium-25',
        'tarif-accelere-5', 'tarif-accelere-10', 'tarif-accelere-20', 'tarif-accelere-25',
        'tarif-chill-auto-5', 'tarif-chill-auto-10', 'tarif-chill-auto-13', 'tarif-premium-auto-5', 'tarif-premium-auto-10', 'tarif-premium-auto-13',
        'tarif-accelere-auto-5', 'tarif-accelere-auto-10', 'tarif-accelere-auto-13',
        'tarif-aac-20', 'tarif-supervisee-20', 'tarif-aac-auto-13', 'tarif-supervisee-auto-13',
        'tarif-aac-accelere-20', 'tarif-supervisee-accelere-20', 'tarif-aac-auto-accelere-13', 'tarif-supervisee-auto-accelere-13',
        'am'
    ];

    const DOCUMENT_LABELS = Object.freeze({
        pieceIdentite: 'Pièce d’identité',
        assr: 'ASSR',
        jdc: 'JDC ou attestation de recensement',
        justifDomicile: 'Justificatif de domicile',
        ephoto: 'E-photo',
        certifHebergement: 'Certificat d’hébergement',
        pieceHebergeur: 'Pièce d’identité de l’hébergeur',
        pieceIdentiteParent: 'Pièce d’identité du représentant légal',
        codeStudentCardFile: 'Carte étudiante'
    });
    const pendingDocumentFiles = new Map();
    const pendingDocumentUploads = new Map();
    const pendingPreviewUrls = new Map();
    const storedDocumentUrls = new Set();
    let documentUploadInFlight = false;
    let documentRenderSequence = 0;
    let documentOwnerToken = '';
    let documentWorkspace = null;
    let packRefresh = null;
    const onboardingSteps = Object.freeze({
        evaluation_required: { message: 'Termine ton évaluation de départ pour préparer ton contrat de formation.', label: 'Faire mon évaluation', href: 'evaluation-depart.html' },
        contract_preparing: { message: 'Ton évaluation est enregistrée. Ton contrat est en préparation.', label: 'Suivre mon contrat', href: 'espace-eleve.html#mon-parcours-contract', contract: true },
        open_contract: { message: 'Ton contrat et les étapes de règlement sont disponibles dans ton espace élève.', label: 'Ouvrir mon contrat', href: 'espace-eleve.html#mon-parcours-contract', contract: true },
        needs_review: { message: 'L’agence doit vérifier des informations de ton dossier pour que tu puisses poursuivre.', label: 'Ouvrir Assistance', href: 'espace-eleve.html#mon-parcours-support' }
    });

    function syncDocumentOwner() {
        const token = window.authSession?.getToken?.() || '';
        if (token !== documentOwnerToken) {
            documentOwnerToken = token;
            documentRenderSequence++;
            documentUploadInFlight = false;
            documentWorkspace = null;
            pendingDocumentFiles.clear();
            pendingDocumentUploads.clear();
            for (const key of pendingPreviewUrls.keys()) clearPendingPreview(key);
            for (const url of storedDocumentUrls) URL.revokeObjectURL(url);
            storedDocumentUrls.clear();
            const list = document.getElementById('studentDocumentsList');
            if (list) list.innerHTML = '<div class="student-document-row"><div class="student-document-main"><strong>Chargement des documents…</strong></div></div>';
            for (const id of ['studentDocumentsProgress', 'studentDocumentsFeedback']) { const element = document.getElementById(id); if (element) element.textContent = ''; }
            const submit = document.getElementById('studentDocumentsSubmit');
            if (submit) submit.disabled = true;
        }
        return token;
    }

    function formatEuros(value) {
        return `${Number(value || 0).toLocaleString('fr-FR')}€`;
    }

    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function getState() {
        return window.dashboardState || {};
    }

    function getUser() {
        return getState().user || window.authSession?.getCachedUser?.() || {};
    }

    function verifiedPackOnboarding() {
        const onboarding = window.getVerifiedStudentPackProfile?.();
        if (onboarding === null || Object.hasOwn(onboardingSteps, onboarding?.stage)) return onboarding;
        return undefined;
    }

    function renderOnboardingStep(onboarding) {
        if (onboarding === undefined) return '';
        const step = onboardingSteps[onboarding.stage];
        return `<h3>Poursuivre mon inscription</h3>${onboarding.pack_label ? `<p><strong>${escapeHtml(onboarding.pack_label)}</strong></p>` : ''}
            <p>${step.message}</p><a class="pack-change-submit profile-pack-action" href="${step.href}"${step.contract ? ' data-open-renewal-contract' : ''}>${step.label}</a>`;
    }

    function packPaymentReady() {
        return verifiedPackOnboarding() === null && !window.isStudentPackProfileStale?.();
    }

    function refreshVisiblePackProfile() {
        const token = window.authSession?.getToken?.();
        const refresh = window.refreshStudentPackProfile;
        const visiblePackPanel = '#journeyTab.active [data-sj-panel="packs"].active, #profileTab.active';
        const activePanel = document.querySelector(visiblePackPanel);
        const needsRefresh = () => verifiedPackOnboarding() === undefined || window.isStudentPackProfileStale?.();
        if (document.hidden || !activePanel || !token || !refresh || !needsRefresh() || packRefresh?.token === token) return;
        const request = { token };
        packRefresh = request;
        function showStatus(message) {
            const status = activePanel.querySelector('[data-profile-pack-status]');
            if (status && packRefresh === request && token === window.authSession?.getToken?.()) status.textContent = message;
        }
        function check() {
            let timeout;
            return Promise.race([
                Promise.resolve().then(refresh).catch(() => false),
                new Promise(resolve => { timeout = setTimeout(resolve, 8500); })
            ]).finally(() => clearTimeout(timeout));
        }
        showStatus(verifiedPackOnboarding() === undefined ? 'Vérification de ton dossier…' : 'Dernier état confirmé affiché. Actualisation en cours…');
        (async () => {
            await check();
            if (!needsRefresh() || token !== window.authSession?.getToken?.()) return;
            await new Promise(resolve => setTimeout(resolve, 1500));
            if (packRefresh !== request || activePanel !== document.querySelector(visiblePackPanel) || document.hidden || token !== window.authSession?.getToken?.()) return;
            if (needsRefresh()) await check();
            if (needsRefresh()) showStatus(verifiedPackOnboarding() === undefined
                ? 'Ton dossier n’a pas pu être vérifié. La vérification reprendra automatiquement à la réouverture de cette page.'
                : 'Dernier état confirmé affiché. Le paiement sera disponible après vérification du dossier.');
        })().finally(() => { if (packRefresh === request) packRefresh = null; });
    }

    function followOnboardingResponse(result, token) {
        if (result.error !== 'PROFESSIONAL_ONBOARDING_REQUIRED' || !Object.hasOwn(onboardingSteps, result.professional_onboarding?.stage)
            || token !== window.authSession?.getToken?.()) return false;
        return window.acceptVerifiedStudentPackOnboarding?.(result.professional_onboarding, token) === true;
    }

    function getCurrentPack() {
        const user = getUser();
        const id = user.forfait || user.pack || '';
        const pack = PACKS[id];
        const unknown = user.lesson_format_needs_review || (!user.lesson_unit_minutes && id.startsWith('tarif-'));
        const legacy = !unknown && (Number(user.lesson_unit_minutes) === 120 || (Number(user.lesson_unit_minutes) !== 45 && !id.startsWith('tarif-')));
        const courses = Number(user.hours_goal ?? getState().hoursGoal ?? 0);
        if (unknown) return { id, label: 'Forfait : format à confirmer par l’agence', price: null, courses, transmission: 'À confirmer', unit: '', review: true };
        if (legacy) return {
            id, label: `Ancien forfait ${id === 'boite-auto' ? 'boîte automatique' : id} · ${courses} heures`,
            price: null, courses, transmission: pack?.transmission || (user.transmission_type === 'auto' ? 'BA' : 'BM'), unit: 'heures'
        };
        return pack ? { ...pack, id, courses, unit: 'cours de 45 min' } : {
            id: user.forfait || user.pack || '',
            label: user.forfait || user.pack || 'Forfait actuel',
            price: 0,
            courses: Number(getState().hoursGoal || user.hours_goal || 0),
            transmission: user.transmission_type === 'auto' ? 'BA' : 'BM'
        };
    }

    function getCompletedCourses() {
        const state = getState();
        return Math.max(0, Number(state.completedHours || 0) + Number(state.initialCompletedHours || 0));
    }

    function getReservedCourses() {
        return Math.max(0, Number(getState().reservedHours || 0));
    }

    function setActiveTab(tab) {
        document.querySelectorAll('.tab-btn').forEach((button) => button.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach((content) => content.classList.remove('active'));
        const button = document.querySelector(`.tab-btn[data-tab="${tab}"]`);
        const content = document.getElementById(`${tab}Tab`);
        if (button) button.classList.add('active');
        if (content) content.classList.add('active');
        if (tab === 'profile') renderProfile();
        if (tab === 'documents') renderDocuments();
    }

    function injectStyles() {
        if (document.getElementById('studentProfileUpgradeStyles')) return;
        const style = document.createElement('style');
        style.id = 'studentProfileUpgradeStyles';
        style.textContent = `
            .profile-panel { display: grid; gap: 14px; }
            .profile-section { padding: 20px; border: 1px solid #e3e7ef; border-radius: 6px; background: #fff; }
            .profile-section > h2, .profile-section > h3 { margin: 0; color: #11182f; font-size: 16px; }
            .profile-section > p { margin: 6px 0 0; color: #687287; font-size: 11px; line-height: 1.6; }
            .profile-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; margin-top: 16px; }
            .profile-info-card { min-width: 0; border: 1px solid #e5e9f0; border-radius: 5px; padding: 14px; background: #f8fafc; }
            .profile-info-card span { display: block; color: #687287; font-size: 9px; font-weight: 800; text-transform: uppercase; }
            .profile-info-card strong { display: block; margin-top: 5px; color: #11182f; font-size: 12px; word-break: break-word; }
            .pack-change-box { border: 1px solid #e3e7ef; border-left: 3px solid #f00078; border-radius: 6px; padding: 20px; background: #fff; }
            .pack-change-box h3 { margin: 0; color: #11182f; font-size: 16px; }
            .pack-change-box > p { margin: 6px 0 0 !important; color: #687287 !important; font-size: 11px; line-height: 1.6; }
            .pack-change-form { display: grid; grid-template-columns: minmax(220px, 1fr) auto; gap: 12px; align-items: end; margin-top: 16px; }
            #studentPackChangeForm { grid-template-columns: repeat(2, minmax(0, 1fr)); }
            #studentPackMandateLabel { grid-column: 1 / -1; }
            #studentPackMandateLabel span { font-size: .84rem; font-weight: 500; }
            #studentPackPayPalButtons:not(:empty) { margin-top: 1rem; }
            .pack-change-form label { display: grid; gap: 6px; color: #23314a; font-size: 10px; font-weight: 800; }
            .pack-change-form select { min-height: 46px; min-width: 0; width: 100%; border: 1px solid #cfd6e2; border-radius: 5px; padding: 0 12px; color: #11182f; font: inherit; font-size: 11px; background: #fff; }
            .pack-choice { grid-column: 1 / -1; min-inline-size: 0; margin: 0; padding: 0; border: 0; }
            .pack-choice legend { margin-bottom: 10px; color: #11182f; font-size: 1rem; font-weight: 800; }
            .pack-choice-options { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
            .pack-choice-options label { display: flex; gap: 10px; align-items: flex-start; padding: 12px; border: 1px solid #d4d9e1; border-radius: 12px; cursor: pointer; }
            .pack-choice-options label:has(input:checked) { border-color: #f00078; box-shadow: inset 0 0 0 1px #f00078; }
            .pack-choice-options input[type="radio"] { flex: 0 0 1rem; width: 1rem; min-width: 1rem; height: 1rem; min-height: 0; margin: 3px 0 0; padding: 0; accent-color: #f00078; }
            .pack-choice-options label > span { min-width: 0; overflow-wrap: anywhere; }
            .pack-choice-options strong { display: block; font-size: .95rem; }
            .pack-choice-options small { display: block; margin-top: 4px; color: #4c576c; font-weight: 500; font-size: .84rem; line-height: 1.35; }
            .pack-change-summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 9px; margin-top: 12px; }
            .pack-change-box .pack-change-summary:empty, .pack-change-box .pack-change-feedback:empty { display: none; }
            .pack-change-summary div { min-width: 0; border-radius: 5px; padding: 12px; background: #f8fafc; border: 1px solid #e5e9f0; }
            .pack-change-summary span { display: block; color: #687287; font-size: 8px; font-weight: 800; text-transform: uppercase; }
            .pack-change-summary strong { display: block; margin-top: 4px; color: #11182f; font-size: 11px; }
            .pack-change-submit { min-height: 46px; padding: 0 16px; border: 0; border-radius: 5px; background: #f00078; color: #fff; font: inherit; font-size: 10px; font-weight: 900; cursor: pointer; }
            .pack-change-submit:disabled { cursor: not-allowed; background: #e8e9ed; color: #4c576c; opacity: 1; box-shadow: none; }
            .pack-change-submit.profile-pack-action { display: inline-flex; align-items: center; justify-content: center; min-height: 48px; margin-top: 14px; padding: 10px 20px; border-radius: 999px; color: #080808; font-size: 14px; text-align: center; text-decoration: none; }
            .profile-pack-action:focus-visible { outline: 3px solid #080808; outline-offset: 3px; }
            .pack-change-feedback { min-height: 18px; margin: 10px 0 0 !important; color: #687287; font-size: 10px !important; font-weight: 800; }
            .pack-change-feedback.success { color: #157a45 !important; }
            .pack-change-feedback.error { color: #b42318 !important; }
            .pack-change-feedback.local-payment { font-size: 13px !important; line-height: 1.5; }
            .local-payment-link { display: inline-block; margin-top: 8px; padding: 10px 14px; border-radius: 10px; background: #f00078; color: #fff !important; text-decoration: none; }
            .profile-addons { margin-top: 22px; padding-top: 20px; border-top: 1px solid #e3e7ef; }
            .profile-addons h3 { margin: 0; }
            .profile-addons .pack-change-form { grid-template-columns: minmax(220px, 1fr) minmax(110px, 140px) auto; }
            .profile-addons [hidden] { display: none !important; }
            .profile-addons small { display: block; margin-top: 8px; color: #687287; }
            .student-drawer-profile-card { margin: 4px 0 10px; padding: 14px; border-radius: 18px; background: linear-gradient(135deg, #f5f5f7 0%, #edf7ff 100%); border: 1px solid rgba(28,28,36,0.18); }
            .student-drawer-profile-card strong { display: block; color: #14152b; font-size: 1rem; }
            .student-drawer-profile-card span { display: block; color: #64748b; font-size: .82rem; margin-top: 4px; }
            .student-drawer-profile-actions { display: grid; grid-template-columns: 1fr; gap: 8px; margin-top: 12px; }
            .student-drawer-profile-actions a { display: flex !important; align-items: center; justify-content: center; gap: 8px; background: #fff !important; color: #123b70 !important; border: 1px solid #dbeafe; }
            .student-drawer-profile-actions a:last-child { background: #13ce66 !important; color: #fff !important; border-color: #13ce66; }
            .student-documents-box { border: 1px solid #e3e7ef; border-radius: 6px; padding: 20px; background: #fff; }
            .student-documents-page .student-documents-box { margin-top: 0; }
            .student-documents-box h3 { margin: 0 0 .35rem; color: #14152b; }
            .student-documents-list { display: grid; gap: 10px; }
            .student-document-row { display: grid; grid-template-columns: minmax(180px, 1fr) auto; gap: 12px; align-items: center; padding: 14px; border: 1px solid #e5e9f0; border-radius: 5px; background: #f8fafc; }
            .student-document-main { min-width: 0; overflow-wrap: anywhere; }
            .student-document-main strong { display: block; color: #14152b; }
            .student-document-main small { display: block; margin-top: .25rem; color: #64748b; }
            .student-document-link { display: inline-flex; align-items: center; gap: .4rem; margin-top: .5rem; color: #2563eb; font-weight: 850; text-decoration: none; }
            .student-document-status { display: inline-flex; align-items: center; width: fit-content; margin-top: 6px; padding: 5px 8px; font-size: 12px; font-weight: 850; }
            .student-document-status.pending { background: #fff7ed; color: #c2410c; }
            .student-document-status.accepted { background: #dcfce7; color: #15803d; }
            .student-document-status.rejected { background: #ffe4e6; color: #be123c; }
            .student-document-status.missing { background: #f1f5f9; color: #475569; }
            .student-document-actions { display: flex; align-items: center; justify-content: flex-end; gap: .55rem; flex-wrap: wrap; }
            .student-document-upload { position: relative; display: inline-flex; align-items: center; justify-content: center; min-height: 42px; padding: 0 13px; border: 0; border-radius: 5px; background: #f00078; color: #fff; font: inherit; font-size: 14px; font-weight: 800; cursor: pointer; }
            .student-document-upload input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
            .student-document-upload:focus-within { outline: 3px solid #f00078; outline-offset: 3px; }
            .student-document-remove { min-height: 42px; padding: 0 13px; border: 1px solid #f5f5f7; border-radius: 5px; background: #fff; color: #f00078; font: inherit; font-weight: 750; cursor: pointer; }
            .student-document-send { min-height: 48px; padding: 12px 22px; border: 0; border-radius: 999px; background: #f00078; color: #fff; font: inherit; font-size: 15px; font-weight: 850; cursor: pointer; }
            .student-document-send:disabled { cursor: not-allowed; opacity: .45; }
            .student-documents-submitbar { display: flex; align-items: center; flex-wrap: wrap; gap: 12px; margin: 14px 0 20px; padding: 16px; border-radius: 12px; background: #f5f5f7; }
            .student-documents-submitbar p { flex: 1 1 230px; margin: 0; color: #535970; font-size: 14px; line-height: 1.5; }
            .student-documents-submitbar .student-document-feedback { flex: 1 1 100%; margin: 0; }
            .student-document-row-feedback { grid-column: 1 / -1; margin: 0; font-size: 14px; font-weight: 700; }
            .student-document-status.draft { background: #eaf2ff; color: #1d4d8b; }
            .student-document-feedback { line-height: 1.5; overflow-wrap: anywhere; }
            .student-document-preview { min-width: 0; grid-column: 1 / -1; display: none; align-items: center; gap: .8rem; padding: .75rem; border: 1px dashed #cbd5e1; border-radius: 14px; background: #fff; overflow-wrap: anywhere; }
            .student-document-preview.active { display: flex; }
            .student-document-preview img { width: 62px; height: 62px; object-fit: cover; border-radius: 10px; border: 1px solid #e5e7eb; }
            .student-document-preview a { color: #2563eb; font-weight: 850; text-decoration: none; }
            .student-document-feedback { margin-top: .75rem; font-weight: 800; }
            @media (max-width: 720px) { .profile-section, .pack-change-box { padding: 16px; } .profile-grid, .pack-change-summary, .pack-change-form, .profile-addons .pack-change-form, #studentPackChangeForm, .pack-choice-options { grid-template-columns: minmax(0, 1fr); } .profile-pack-action { width: 100%; } .student-document-row { grid-template-columns: 1fr; } .student-document-actions { justify-content: flex-start; } }
        `;
        document.head.appendChild(style);
    }

    function ensureProfileTab(forceLegacy = false) {
        if (!forceLegacy && document.querySelector('script[src*="student-journey.js"]') && !document.querySelector('[data-sj-panel="profile"]')) return false;
        const tabs = document.querySelector('.tabs-navigation');

        if (!document.querySelector('[data-sj-panel="profile"]') && !document.getElementById('profileTab')) {
            const panel = document.createElement('div');
            panel.className = 'tab-content';
            panel.id = 'profileTab';
            panel.innerHTML = '<div class="profile-panel" id="studentProfilePanel"></div>';
            const invoices = document.getElementById('invoicesTab');
            (invoices?.parentNode || document.querySelector('.student-dashboard .container') || document.body)
                .insertBefore(panel, invoices || null);
        }

        if (!document.getElementById('documentsTab')) {
            const panel = document.createElement('div');
            panel.className = 'tab-content';
            panel.id = 'documentsTab';
            panel.innerHTML = `
                <div class="student-documents-page">
                    <div class="sj-heading">
                        <div><p class="sj-eyebrow">Dossier candidat</p><h1>Ajouter mes documents</h1><p>Ajoute toutes les pièces, puis clique sur « Valider et envoyer le dossier ». Tu peux changer ou supprimer un fichier avant l’envoi.</p></div>
                    </div>
                    <div class="student-documents-box" id="studentDocumentsBox">
                        <p id="studentDocumentsProgress" role="status"></p>
                        <div class="student-documents-list" id="studentDocumentsList">
                            <div class="student-document-row"><div class="student-document-main"><strong>Chargement des documents...</strong></div></div>
                        </div>
                        <div class="student-document-feedback" id="studentDocumentsFeedback"></div>
                    </div>
                </div>
            `;
            const invoices = document.getElementById('invoicesTab');
            (invoices?.parentNode || document.querySelector('.student-dashboard .container') || document.body)
                .insertBefore(panel, invoices || null);
        }

        const drawer = document.getElementById('studentMobileDrawer');
        if (drawer && !drawer.querySelector('.student-drawer-profile-card')) {
            const card = document.createElement('div');
            card.className = 'student-drawer-profile-card';
            card.innerHTML = `
                <strong>Mon profil</strong>
                <span>Infos, forfait et changement de formule</span>
                <div class="student-drawer-profile-actions">
                    <a href="#tab-profile"><i class="fas fa-user"></i> Voir mon profil</a>
                    <a href="#mon-parcours-packs" data-focus-pack-change><i class="fas fa-rotate"></i> Mes forfaits</a>
                </div>
            `;
            const firstLink = drawer.querySelector('a');
            drawer.insertBefore(card, firstLink || drawer.querySelector('[data-logout]'));
            card.querySelectorAll('a').forEach((link) => {
                link.addEventListener('click', event => {
                    if (!window.studentJourney) return;
                    event.preventDefault();
                    window.studentJourney.showJourney(link.hasAttribute('data-focus-pack-change') ? 'packs' : 'profile');
                });
            });
        }
        return true;
    }

    function renderProfile() {
        const panel = document.getElementById('studentProfilePanel');
        if (!panel) return;
        const packsPanel = document.getElementById('studentPacksPanel');
        const workspace = packsPanel || panel;
        const previousIntent = workspace.querySelector('input[name="studentPackIntent"]:checked')?.value;
        const user = getUser();
        const onboarding = verifiedPackOnboarding();
        const canManagePack = onboarding === null;
        const stale = window.isStudentPackProfileStale?.() === true;
        const professionalRenewal = user.professional_pack_renewal_available === true;
        const professionalReview = professionalRenewal || user.professional_pack_review === true || Number.isSafeInteger(getState().professionalPaidCourses);
        const renewalReason = user.professional_pack_renewal_reason;
        const renewalAlreadyOpen = renewalReason === 'PROFESSIONAL_RENEWAL_ALREADY_OPEN';
        const pack = getCurrentPack();
        const pendingPackChanges = getState().pendingPackChanges || [];
        const completed = getCompletedCourses();
        const reserved = getReservedCourses();
        const hasAbsences = (getState().sessions || []).some(row => row.counts_toward_balance !== false && (row.attendance_status === 'absent' || row.attendance?.status === 'absent'));
        const remaining = Math.max(0, Number(user.hours_goal ?? getState().hoursGoal ?? 0) - completed - reserved);
        const expressParams = new URLSearchParams(window.location.search);
        const minimumCourses = Math.max(0, Number(expressParams.get('minimumCourses')) || 0);
        const recommendedPack = expressParams.get('recommendedPack');
        const currentTransmission = user.transmission_type === 'auto' ? 'auto' : 'manual';
        const approvedExpressPack = !professionalReview && expressParams.get('expressToken') && PACKS[expressParams.get('pack')]?.label?.startsWith('Permis Express')
            ? expressParams.get('pack') : '';
        const baseCourses = pack.unit === 'cours de 45 min' ? PACKS[pack.id]?.courses : pack.courses;
        const preferredIntent = previousIntent || (recommendedPack || approvedExpressPack || baseCourses > 0 && completed >= baseCourses ? 'purchase' : 'upgrade');

        const profileMarkup = `
            <div class="sj-heading">
                <div><p class="sj-eyebrow">Compte élève</p><h1>Mon profil</h1><p>Tes informations et ton forfait actuel.</p></div>
            </div>
            <div class="profile-section">
                <h2>Informations du compte</h2><p>Pour corriger une information d’identité, contacte l’auto-école.</p>
                <div class="profile-grid">
                    <div class="profile-info-card"><span>Nom</span><strong>${escapeHtml(`${user.prenom || ''} ${user.nom || ''}`.trim() || '-')}</strong></div>
                    <div class="profile-info-card"><span>E-mail</span><strong>${escapeHtml(user.email || '-')}</strong></div>
                    <div class="profile-info-card"><span>Téléphone</span><strong>${escapeHtml(user.telephone || '-')}</strong></div>
                    ${user.numero_neph ? `<div class="profile-info-card"><span>Numéro NEPH</span><strong>${escapeHtml(user.numero_neph)}</strong></div>` : ''}
                    <div class="profile-info-card"><span>${onboarding ? 'Forfait choisi' : 'Forfait actuel'}</span><strong>${escapeHtml(onboarding?.pack_label || pack.label)}</strong></div>
                    <div class="profile-info-card"><span>Type de boîte</span><strong>${escapeHtml(pack.transmission || (user.transmission_type === 'auto' ? 'BA' : 'BM'))}</strong></div>
                    <div class="profile-info-card"><span>Progression (${escapeHtml(pack.unit || 'à confirmer')})</span><strong>${pack.review ? 'Relevé à vérifier par l’agence' : `${completed} ${hasAbsences ? 'décompté(s)' : 'réalisé(s)'} · ${reserved} réservé(s) · ${remaining} disponible(s)`}</strong></div>
                </div>
            </div>
        `;
        const packMarkup = `
            <div class="pack-change-box">
                <p role="status" data-profile-pack-status>${onboarding === undefined ? 'Vérification de ton dossier…'
                    : stale ? 'Dernier état confirmé affiché. Actualisation en cours…' : 'Dossier vérifié'}</p>
                ${!canManagePack ? renderOnboardingStep(onboarding) : `
                ${(getState().packPurchases || []).map(order => `<p class="pack-change-feedback" role="status">${escapeHtml(order.pack_label)} · paiement confirmé. L’activation du forfait est à vérifier. Ne paie pas une seconde fois.</p>`).join('')}
                ${pendingPackChanges.map(order => `<p class="pack-change-feedback" role="status"><strong>${escapeHtml(order.pack_label || 'Changement de forfait')}</strong> · ${formatEuros(order.amount_cents / 100)} encaissés. L’activation du forfait est à vérifier. Ne paie pas une seconde fois.</p>`).join('')}
                <h3>${professionalReview ? 'Changer de forfait professionnel' : 'Choisir un forfait'}</h3>
                <p>Forfait actuel · <strong>${escapeHtml(pack.label)}</strong></p>
                ${(!professionalReview || professionalRenewal) && getState().packPurchaseEnabled === false ? '<p>Le renouvellement en ligne est temporairement suspendu.</p>' : ''}
                ${professionalRenewal
                    ? '<p>Choisis ton nouveau pack pour consulter son prix et son échéancier dans le contrat. Les versements seront proposés dans « Mon contrat » après les signatures et le délai de rétractation.</p>'
                    : professionalReview
                        ? (renewalAlreadyOpen ? '' : '<p>Retrouve la prochaine étape de ton dossier dans <a href="#mon-parcours-contract" data-open-renewal-contract>Mon contrat</a>.</p>')
                        : ''}
                ${renewalAlreadyOpen ? '<p>Un contrat de renouvellement est déjà ouvert. <a href="#mon-parcours-contract" data-open-renewal-contract>Voir mon contrat</a></p>' : ''}
                ${renewalReason === 'PROFESSIONAL_RENEWAL_NOT_READY' ? '<p>Termine les cours et règle le solde du forfait actuel pour préparer un nouveau contrat.</p>' : ''}
                ${renewalReason === 'PROFESSIONAL_RENEWAL_REMAINDER'
                    ? Number.isSafeInteger(getState().professionalPaidCourses)
                        ? '<p>Consulte les prochaines échéances de ton forfait actuel. <a href="#mon-parcours-contract">Voir mes versements</a></p>'
                        : '<p>L’agence doit vérifier les cours ou les versements encore en attente.</p>'
                    : ''}
                ${!professionalReview || professionalRenewal ? `
                <form class="pack-change-form" id="studentPackChangeForm">
                    ${professionalRenewal ? '' : `<fieldset class="pack-choice"><legend>Que veux-tu faire ?</legend><div class="pack-choice-options">
                        <label><input type="radio" name="studentPackIntent" value="upgrade"${preferredIntent === 'upgrade' ? ' checked' : ''}><span><strong>Changer mon forfait</strong><small>Payer la différence pour modifier mon pack en cours.</small></span></label>
                        <label><input type="radio" name="studentPackIntent" value="purchase"${preferredIntent === 'purchase' ? ' checked' : ''}><span><strong>Acheter un nouveau pack</strong><small>Repartir sur un pack après avoir terminé le précédent.</small></span></label>
                    </div></fieldset>`}
                    <label>
                        Nouveau forfait
                        <select id="studentNewPackSelect" required>
                            <option value="" disabled selected>Choisir un forfait</option>
                            ${[...UPGRADE_PACK_IDS.filter(id => id.startsWith('tarif-')), ...(approvedExpressPack ? [approvedExpressPack] : [])].map((id) => {
                                const item = PACKS[id];
                                if (minimumCourses && (item.courses < minimumCourses || (id.includes('-auto-') ? 'auto' : 'manual') !== currentTransmission)) return '';
                                return `<option value="${id}">${item.label}${professionalReview ? '' : ` - ${formatEuros(item.price)}`}</option>`;
                            }).join('')}
                        </select>
                    </label>
                    <label id="studentPackPaymentLabel"${professionalReview ? ' hidden style="display:none"' : ''}>Mode de paiement
                        <select id="studentPackPaymentMethod">
                            <option value="stripe_checkout">1 fois par carte</option>
                            <option value="stripe_card_installment">2 fois par carte (+3 %)</option>
                            <option value="paypal" hidden disabled>4 fois avec PayPal</option>
                        </select>
                    </label>
                    <label id="studentPackMandateLabel" hidden style="display:none">
                        <span><input type="checkbox" id="studentPackMandate"> J’autorise le prélèvement de la deuxième échéance sur cette carte le mois prochain.</span>
                    </label>
                    <button class="pack-change-submit" type="submit">Continuer</button>
                </form>
                <div id="studentPackPayPalButtons"></div>
                <div class="pack-change-summary" id="studentPackChangeSummary"></div>
                <p class="pack-change-feedback" id="studentPackChangeFeedback" role="status"></p>
                ` : ''}
                <div class="profile-addons">
                    <h3>Prestations à la carte</h3>
                    <p>Ajoute une prestation sans changer ton forfait. Les cours supplémentaires rejoignent ton contrat actuel ; les autres prestations n’ajoutent pas de cours.</p>
                    <div id="studentDrivingCredit" hidden></div>
                    <form class="pack-change-form" id="studentAddonForm">
                        <label>Prestation
                            <select id="studentAddonSelect" required>
                                <option value="heures-conduite">Cours de conduite (${user.transmission_type === 'auto' ? 'boîte automatique' : 'boîte manuelle'})</option>
                                <option value="carte-rdv">Rendez-vous préalable ou pédagogique · 80 €</option>
                                <option value="carte-accompagnement-manual">Accompagnement examen pratique (manuelle) · 65 €</option>
                                <option value="carte-accompagnement-auto">Accompagnement examen pratique (automatique) · 80 €</option>
                            </select>
                        </label>
                        <label id="studentAddonQuantityLabel">Nombre de cours
                            <select id="studentAddonQuantity">${Array.from({ length: 40 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('')}</select>
                        </label>
                        <button class="pack-change-submit" type="submit" id="studentAddonSubmit"${stale ? ' disabled' : ''}>Payer sur Stripe</button>
                    </form>
                    <small id="studentAddonDetails"></small>
                    <p class="pack-change-feedback" id="studentAddonFeedback" role="status"></p>
                </div>
                `}
            </div>
            ${(getState().lessonContractHistory || []).length ? `<section class="profile-section"><h3>Anciens contrats</h3>${getState().lessonContractHistory.map(contract=>`<p><strong>${escapeHtml(contract.forfait)}</strong> · ${contract.hours_goal} ${contract.lesson_unit_minutes===45?'cours de 45 minutes':'heures'} · archivé${Number(contract.hours_completed_initial)>0?` · reprise antérieure confirmée : ${contract.hours_completed_initial}`:''}. Les séances datées restent dans ton historique.</p>`).join('')}</section>` : ''}
        `;
        if (packsPanel) {
            panel.innerHTML = `${profileMarkup}<a class="sj-secondary-button" href="#mon-parcours-packs" data-open-student-packs>Gérer mes forfaits</a>`;
            panel.querySelector('[data-open-student-packs]').addEventListener('click', event => {
                event.preventDefault();
                window.studentJourney?.showJourney('packs');
            });
            packsPanel.innerHTML = `<div class="sj-heading"><div><h1>Mes forfaits</h1></div></div>${packMarkup}`;
        } else panel.innerHTML = profileMarkup + packMarkup;

        workspace.querySelectorAll('[data-open-renewal-contract]').forEach(link => {
            link.addEventListener('click', event => { event.preventDefault(); openRenewalContract(); });
        });
        if (stale || !canManagePack) refreshVisiblePackProfile();
        if (!canManagePack) return;

        const form = document.getElementById('studentPackChangeForm');
        if (form) bindPackChangeForm(form, { approvedExpressPack, recommendedPack, professionalRenewal, pendingPackChanges });
        const addonSelect = document.getElementById('studentAddonSelect');
        const addonQuantity = document.getElementById('studentAddonQuantity');
        const requestedQuantity = Number(expressParams.get('quantity'));
        if (Number.isInteger(requestedQuantity) && requestedQuantity >= 1 && requestedQuantity <= 40) addonQuantity.value = String(Math.max(minimumCourses, requestedQuantity));
        const addonPrices = { 'carte-rdv': 80, 'carte-accompagnement-manual': 65, 'carte-accompagnement-auto': 80 };
        const updateAddon = () => {
            const selected = addonSelect.value || 'heures-conduite';
            const service = selected !== 'heures-conduite';
            const price = service ? addonPrices[selected] : Number(addonQuantity.value || 1) * (user.transmission_type === 'auto' ? 60 : 50);
            document.getElementById('studentAddonQuantityLabel').hidden = service;
            document.getElementById('studentAddonSubmit').textContent = service ? `Payer ${formatEuros(price)} sur Stripe` : `Ajouter ${Number(addonQuantity.value || 1)} cours supplémentaire${Number(addonQuantity.value || 1) > 1 ? 's' : ''}`;
            document.getElementById('studentAddonDetails').textContent = service ? 'Prestation seule, sans modification du forfait.' : `Ajout au contrat actuel. ${pack.unit === 'heures' ? 'Ancien format : heure de conduite.' : 'Un cours correspond à 45 minutes de conduite.'}`;
        };
        addonSelect.addEventListener('change', updateAddon);
        addonQuantity.addEventListener('change', updateAddon);
        updateAddon();
        window.aebDrivingCredit?.mountCard(document.getElementById('studentDrivingCredit'), { token: window.authSession?.getToken?.() });
        document.getElementById('studentAddonForm').addEventListener('submit', submitAddonPurchase);
        if (minimumCourses) {
            const target = document.getElementById(recommendedPack ? 'studentPackChangeForm' : requestedQuantity ? 'studentAddonForm' : 'studentPackChangeForm');
            if (target) {
                target.style.outline = '2px solid #f00078';
                target.style.outlineOffset = '10px';
                requestAnimationFrame(() => target.scrollIntoView({ block:'center', behavior:'smooth' }));
            }
        }
    }
    window.renderStudentProfile = renderProfile;

    function packIntent() {
        return document.querySelector('input[name="studentPackIntent"]:checked')?.value;
    }

    function bindPackChangeForm(form, { approvedExpressPack, recommendedPack, professionalRenewal, pendingPackChanges }) {
        const select = document.getElementById('studentNewPackSelect');
        if (approvedExpressPack) select.value = approvedExpressPack;
        else if (recommendedPack && [...select.options].some(option => option.value === recommendedPack)) select.value = recommendedPack;
        const intentInputs = form.querySelectorAll('input[name="studentPackIntent"]');
        const submit = form.querySelector('button[type="submit"]');
        const payment = document.getElementById('studentPackPaymentMethod');
        const paymentLabel = document.getElementById('studentPackPaymentLabel');
        const summary = document.getElementById('studentPackChangeSummary');
        const feedback = document.getElementById('studentPackChangeFeedback');
        const mandateLabel = document.getElementById('studentPackMandateLabel');
        const mandate = document.getElementById('studentPackMandate');
        const paypalOption = payment.querySelector('[value="paypal"]');
        const installmentsOption = payment.querySelector('[value="stripe_card_installment"]');
        const paypalButtons = document.getElementById('studentPackPayPalButtons');
        let paypalAvailable = false;
        let changeQuoteSequence = 0;
        const updateSummary = () => {
            const quoteSequence = ++changeQuoteSequence;
            const next = PACKS[select.value];
            if (pendingPackChanges.length || (getState().packPurchases || []).length) {
                summary.replaceChildren();
                submit.textContent = 'Activation à vérifier';
                submit.disabled = true;
                return;
            }
            if (getState().packPurchaseEnabled === false) {
                submit.disabled = true;
                return;
            }
            if (!packPaymentReady()) {
                submit.disabled = true;
                submit.textContent = 'Dossier en cours de vérification';
                return;
            }
            if (packIntent() === 'upgrade') {
                const selectedPack = select.value;
                const token = window.authSession?.getToken?.();
                paymentLabel.hidden = false;
                paymentLabel.style.display = '';
                payment.value = 'stripe_checkout';
                installmentsOption.disabled = installmentsOption.hidden = true;
                paypalOption.disabled = paypalOption.hidden = true;
                mandateLabel.hidden = true;
                mandateLabel.style.display = 'none';
                mandate.required = false;
                submit.disabled=true;submit.textContent='Payer le complément';
                if (!next || !token) { summary.replaceChildren(); return; }
                summary.innerHTML='<div><span>Complément à régler</span><strong>Calcul en cours…</strong></div>';
                requestPackPayment('student-pack-change-quote',token,{new_pack:selectedPack}).then(({reply,result})=>{
                    if(quoteSequence!==changeQuoteSequence||!summary.isConnected)return;
                    if(followOnboardingResponse(result,token))return;
                    if(!reply.ok||!result.ok){summary.innerHTML='<div><span>Complément</span><strong>À vérifier</strong></div>';feedback.textContent=result.message||'Le complément ne peut pas être calculé pour ce forfait.';return;}
                    summary.innerHTML=`<div><span>Nouveau forfait TTC</span><strong>${formatEuros(result.total_cents/100)}</strong></div><div><span>Déjà réglé et vérifié</span><strong>${formatEuros(result.prior_paid_cents/100)}</strong></div><div><span>Complément à payer</span><strong>${formatEuros(result.amount_due_cents/100)}</strong></div>`;
                    feedback.textContent='Le changement sera enregistré automatiquement après confirmation du paiement. Tes cours effectués et ton historique sont conservés.';
                    submit.disabled=false;
                }).catch(()=>{if(quoteSequence===changeQuoteSequence&&summary.isConnected){summary.innerHTML='<div><span>Complément</span><strong>Indisponible</strong></div>';feedback.textContent='Impossible de calculer le complément pour le moment.';}});
                return;
            }
            const express = /^tarif-express(?:-auto)?-/.test(select.value);
            paymentLabel.hidden = professionalRenewal;
            paymentLabel.style.display = professionalRenewal ? 'none' : '';
            installmentsOption.disabled = express;
            installmentsOption.hidden = express;
            paypalOption.disabled = express || !paypalAvailable;
            paypalOption.hidden = paypalOption.disabled;
            if ((payment.value === 'paypal' && paypalOption.disabled)
                || (payment.value === 'stripe_card_installment' && installmentsOption.disabled)) {
                payment.value = 'stripe_checkout';
            }
            const installment = !professionalRenewal && payment.value === 'stripe_card_installment';
            const viaPayPal = !professionalRenewal && payment.value === 'paypal';
            mandateLabel.hidden = !installment;
            mandateLabel.style.display = installment ? '' : 'none';
            mandate.required = installment;
            const base = Math.round(Number(next?.price || 0) * 100);
            const due = installment ? Math.round(base * 1.03) : base;
            if (next) {
                summary.innerHTML = `
                    <div><span>Nouveau pack</span><strong>${next.courses} cours de 45 min</strong></div>
                    <div><span>Total</span><strong>${professionalRenewal ? 'Indiqué dans le contrat' : formatEuros(due / 100)}</strong></div>
                    ${installment ? `<div><span>Aujourd’hui</span><strong>${formatEuros(Math.ceil(due / 2) / 100)}</strong></div>
                    <div><span>Le mois prochain</span><strong>${formatEuros(Math.floor(due / 2) / 100)}</strong></div>` : ''}
                    ${viaPayPal ? '<div><span>4 fois</span><strong>Selon ton éligibilité PayPal</strong></div>' : ''}
                `;
            } else summary.replaceChildren();
            submit.disabled = !next;
            submit.textContent = professionalRenewal ? 'Préparer mon contrat' : viaPayPal ? 'Continuer avec PayPal' : 'Continuer vers le paiement';
        };
        function resetPaymentChoice() {
            mandate.checked = false;
            paypalButtons.replaceChildren();
            feedback.textContent = '';
            updateSummary();
        }
        select.addEventListener('change', resetPaymentChoice);
        payment.addEventListener('change', resetPaymentChoice);
        intentInputs.forEach(input => input.addEventListener('change', resetPaymentChoice));
        updateSummary();
        if (!professionalRenewal) getPackPayPalConfig().then(config => {
            if (!form.isConnected || !config) return;
            paypalAvailable = true;
            if (packIntent() !== 'upgrade') updateSummary();
        });
        form.addEventListener('submit', event => submitPackChange(event, professionalRenewal));
    }

    function documentStatusInfo(document) {
        const status = String(document?.status || (document?.data || document?.has_file ? 'draft' : 'missing')).toLowerCase();
        if (status === 'accepted') return { cls: 'accepted', label: 'Validé' };
        if (status === 'rejected') return { cls: 'rejected', label: 'À remplacer' };
        if (status === 'pending') return { cls: 'pending', label: 'En vérification' };
        if (status === 'draft') return { cls: 'draft', label: 'Ajouté, pas encore envoyé' };
        return { cls: 'missing', label: 'Manquant' };
    }

    async function loadDocuments() {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('AUTH_REQUIRED');
        const response = await fetch('/.netlify/functions/student-documents', {
            headers: { Authorization: `Bearer ${token}` },
            cache: 'no-store'
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok || !payload.ok) throw new Error(payload.error || 'DOCUMENTS_LOAD_FAILED');
        return payload;
    }

    function renderDocumentRow(key, stored, submitted = false) {
        const status = documentStatusInfo(stored);
        const canUpload = stored?.editable !== false && status.cls !== 'accepted';
        const hasFile = !!(stored?.data || stored?.has_file);
        if (!submitted && status.cls === 'pending') { status.cls = 'draft'; status.label = 'Ajouté, pas encore envoyé'; }
        const comment = stored?.admin_comment ? `<small style="white-space:pre-wrap;color:#be123c;">Motif du refus : ${escapeHtml(stored.admin_comment)}</small>` : '';
        const existingLink = hasFile
            ? `<button type="button" class="student-document-link" data-document-open="${escapeHtml(key)}"><i class="fas fa-eye"></i> Voir ma pièce jointe</button>`
            : '';
        return `
            <div class="student-document-row" data-document-key="${escapeHtml(key)}">
                <div class="student-document-main">
                    <strong>${escapeHtml(DOCUMENT_LABELS[key] || key)}</strong>
                    <small>${stored?.name ? escapeHtml(stored.name) : 'Aucun fichier ajouté'}</small>
                    ${comment}
                    <span class="student-document-status ${status.cls}">${status.label}</span>
                    ${existingLink}
                </div>
                ${canUpload ? `<div class="student-document-actions">
                    <label class="student-document-upload">
                        ${hasFile ? 'Changer le fichier' : 'Choisir un fichier'}
                        <input type="file" accept="image/png,image/jpeg,image/webp,.pdf" data-document-input="${escapeHtml(key)}">
                    </label>
                    ${hasFile || pendingDocumentFiles.has(key) ? `<button type="button" class="student-document-remove" data-document-delete="${escapeHtml(key)}">Supprimer</button>` : ''}
                </div>` : '<small>Pièce validée : contacte l’auto-école pour la modifier.</small>'}
                <div class="student-document-preview" data-document-preview="${escapeHtml(key)}"></div>
                <p class="student-document-row-feedback" data-document-feedback="${escapeHtml(key)}" role="status" aria-live="polite"></p>
            </div>
        `;
    }

    function ensureDocumentSubmitControl() {
        let button = document.getElementById('studentDocumentsSubmit');
        if (button) return button;
        const list = document.getElementById('studentDocumentsList');
        if (!list) return null;
        const bar = document.createElement('div');
        bar.className = 'student-documents-submitbar';
        bar.innerHTML = '<button type="button" class="student-document-send" id="studentDocumentsSubmit">Valider et envoyer le dossier</button><p>Toutes les pièces demandées doivent être ajoutées. PDF, JPEG, PNG ou WebP : 20 Mo maximum par fichier. Rien n’est transmis à l’administration avant ta validation.</p>';
        list.parentNode.insertBefore(bar, list);
        button = document.getElementById('studentDocumentsSubmit');
        button.addEventListener('click', submitDocumentWorkspace);
        const feedback = document.getElementById('studentDocumentsFeedback');
        if (feedback) { feedback.setAttribute('role', 'status'); feedback.setAttribute('aria-live', 'polite'); bar.append(feedback); }
        return button;
    }

    function updateDocumentControls() {
        const button = ensureDocumentSubmitControl();
        const sent = !!documentWorkspace?.submission?.submitted && !pendingDocumentFiles.size;
        const inactive = documentWorkspace?.submission?.workflow_enabled === false;
        if (button) {
            button.disabled = documentUploadInFlight || !documentWorkspace || inactive || sent;
            button.textContent = documentUploadInFlight ? 'Enregistrement en cours…' : sent ? 'Dossier envoyé' : 'Valider et envoyer le dossier';
            button.hidden = !!documentWorkspace && !(documentWorkspace.expected || []).length;
        }
        document.querySelectorAll('[data-document-input], [data-document-delete]').forEach(item => { item.disabled = documentUploadInFlight || inactive; });
    }

    async function renderDocuments(savedPayload) {
        const list = document.getElementById('studentDocumentsList');
        if (!list) return;
        const token = syncDocumentOwner(), sequence = ++documentRenderSequence;
        ensureDocumentSubmitControl();
        try {
            const payload = savedPayload || await loadDocuments();
            if (sequence !== documentRenderSequence || token !== (window.authSession?.getToken?.() || '')) return;
            documentWorkspace = payload;
            const docs = payload.documents || {};
            for (const key of pendingDocumentFiles.keys()) {
                if (docs[key]?.status === 'accepted' || docs[key]?.editable === false) {
                    pendingDocumentFiles.delete(key);
                    pendingDocumentUploads.delete(key);
                    clearPendingPreview(key);
                }
            }
            const keys = [...new Set([...(payload.expected || []), ...Object.keys(docs)])];
            list.innerHTML = keys.length
                ? keys.map((key) => renderDocumentRow(key, docs[key], !!payload.submission?.submitted)).join('')
                : '<div class="student-document-row"><div class="student-document-main"><strong>Aucun document attendu pour le moment.</strong></div></div>';
            list.querySelectorAll('[data-document-input]').forEach((input) => {
                input.addEventListener('change', handleDocumentSelection);
            });
            list.querySelectorAll('[data-document-delete]').forEach(button => button.addEventListener('click', deleteDocument));
            list.querySelectorAll('[data-document-open]').forEach(button => button.addEventListener('click', openStoredDocument));
            for (const [key, file] of pendingDocumentFiles) showPendingDocumentPreview(key, file);
            const progress = document.getElementById('studentDocumentsProgress');
            const missing = payload.submission?.missing || (payload.expected || []).filter(key => !docs[key]?.has_file && !docs[key]?.data || docs[key]?.status === 'rejected');
            if (progress) progress.textContent = missing.length
                ? `${(payload.expected || []).length - missing.length} sur ${(payload.expected || []).length} pièces ajoutées. Ajoute toutes les pièces pour pouvoir envoyer ton dossier.`
                : payload.submission?.submitted ? 'Ton dossier a été envoyé à l’administration pour vérification.' : 'Toutes les pièces sont ajoutées : valide maintenant l’envoi de ton dossier.';
            updateDocumentControls();
            if (payload.submission?.workflow_enabled === false) documentFeedback('La validation du dossier sera disponible après activation de la mise à jour. Tes pièces déjà enregistrées restent consultables.', true);
        } catch (error) {
            if (sequence !== documentRenderSequence || token !== (window.authSession?.getToken?.() || '')) return;
            if (error.message === 'AUTH_REQUIRED') {
                setTimeout(renderDocuments, 500);
                return;
            }
            list.innerHTML = '<div class="student-document-row"><div class="student-document-main"><strong>Documents indisponibles</strong><small>Recharge la page ou reconnecte-toi.</small></div></div>';
            documentWorkspace = null;
            updateDocumentControls();
        }
    }

    function clearPendingPreview(key) {
        const previousUrl = pendingPreviewUrls.get(key);
        if (previousUrl) URL.revokeObjectURL(previousUrl);
        pendingPreviewUrls.delete(key);
    }

    async function openStoredDocument(event) {
        const button = event.currentTarget;
        if (button.disabled) return;
        const token = syncDocumentOwner();
        button.disabled = true;
        const feedback = document.getElementById('studentDocumentsFeedback');
        try {
            if (!token) throw new Error('AUTH_REQUIRED');
            const response = await fetch(`/.netlify/functions/student-documents?documentKey=${encodeURIComponent(button.dataset.documentOpen)}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
            const payload = await response.json().catch(() => ({}));
            if (token !== (window.authSession?.getToken?.() || '') || !button.isConnected) return;
            if (!response.ok || !payload.ok) throw new Error('DOCUMENT_LOAD_FAILED');
            let blob;
            if (payload.download_url) {
                const url = new URL(payload.download_url);
                if (url.protocol !== 'https:') throw new Error('INVALID_DOCUMENT');
                const download = await fetch(url.href, { credentials: 'omit', cache: 'no-store' });
                if (token !== (window.authSession?.getToken?.() || '')) return;
                if (!download.ok || Number(download.headers?.get?.('content-length')) > 20_000_000) throw new Error('INVALID_DOCUMENT');
                blob = await download.blob();
                if (blob.size > 20_000_000) throw new Error('INVALID_DOCUMENT');
            } else {
                const match = String(payload.document?.data || '').match(/^data:([^;,]+);base64,([A-Za-z0-9+/=\r\n]+)$/);
                if (!match || !['application/pdf','image/png','image/jpeg','image/jpg','image/webp'].includes(match[1].toLowerCase())) throw new Error('INVALID_DOCUMENT');
                const bytes = atob(match[2].replace(/\s/g,''));
                blob = new Blob([Uint8Array.from(bytes, char => char.charCodeAt(0))], { type: match[1] });
            }
            if (token !== (window.authSession?.getToken?.() || '') || !button.isConnected) return;
            const url = URL.createObjectURL(blob);
            storedDocumentUrls.add(url);
            const link = document.createElement('a');
            link.href = url; link.download = payload.document.name || 'document';
            document.body.append(link); link.click(); link.remove();
        } catch {
            if (token !== (window.authSession?.getToken?.() || '')) return;
            if (feedback) { feedback.textContent = 'Impossible de récupérer cette pièce. Réessaie.'; feedback.style.color = '#be123c'; }
        } finally { if (button.isConnected && token === (window.authSession?.getToken?.() || '')) button.disabled = false; }
    }

    function showPendingDocumentPreview(key, file) {
        const row = [...document.querySelectorAll('[data-document-key]')].find(item => item.dataset.documentKey === key);
        const preview = row?.querySelector('[data-document-preview]');
        const previewUrl = pendingPreviewUrls.get(key);
        if (!preview || !previewUrl) return;
        preview.classList.add('active');
        preview.innerHTML = `${file.type.startsWith('image/') ? `<img src="${previewUrl}" alt="">` : '<i class="fas fa-file-pdf" style="font-size:2rem;color:#be123c;"></i>'}
            <div><strong style="display:block;color:#14152b;">Pièce à enregistrer</strong><small style="display:block;color:#64748b;">${escapeHtml(file.name)}</small><a href="${previewUrl}" target="_blank" rel="noopener">Vérifier le fichier</a></div>`;
    }

    function documentFeedback(message, error = false, key) {
        const feedback = document.getElementById('studentDocumentsFeedback');
        if (feedback) { feedback.textContent = message; feedback.style.color = error ? '#be123c' : '#15803d'; }
        if (key) {
            const row = [...document.querySelectorAll('[data-document-key]')].find(item => item.dataset.documentKey === key);
            const inline = row?.querySelector('[data-document-feedback]');
            if (inline) { inline.textContent = message; inline.style.color = error ? '#be123c' : '#15803d'; }
        }
    }

    function documentErrorMessage(error) {
        if (error.message === 'DOCUMENT_UPLOAD_QUOTA_EXCEEDED') return 'La limite de transferts de ton dossier est atteinte. Contacte l’auto-école pour poursuivre. Tes documents sont conservés.';
        if (error.message === 'DOCUMENT_TOO_LARGE') return 'Fichier trop lourd : choisis un fichier de 20 Mo maximum.';
        if (['DOCUMENT_UPLOAD_TICKET_EXPIRED', 'DOCUMENT_UPLOAD_EXPIRED'].includes(error.message)) return 'Le délai de transfert a expiré. Ta sélection est conservée : clique sur « Valider et envoyer le dossier » pour réessayer.';
        if (error.message === 'DOCUMENT_STORAGE_UNAVAILABLE') return 'Le transfert sécurisé des fichiers est momentanément indisponible. Ta sélection est conservée : réessaie dans quelques instants.';
        if (error.message === 'DOCUMENT_UNSUPPORTED_TYPE') return 'Choisis un PDF ou une image JPEG, PNG ou WebP. Pour une photo HEIC, exporte-la en JPEG.';
        if (error.message === 'DOCUMENT_READ_FAILED') return 'Impossible de lire ce fichier. Choisis-le à nouveau.';
        if (error.message === 'DOCUMENT_ALREADY_ACCEPTED') return 'Cette pièce est déjà validée. Contacte l’auto-école pour la modifier.';
        if (error.message === 'DOCUMENT_MIGRATION_REQUIRED') return 'L’enregistrement du dossier doit être activé. Contacte l’auto-école.';
        if (error.message === 'DOCUMENT_CHANGED') return 'Ton dossier a changé. Vérifie les pièces affichées puis valide à nouveau.';
        if (error.message === 'AUTH_REQUIRED') return 'Reconnecte-toi pour enregistrer ton dossier.';
        return 'Impossible d’enregistrer la pièce. Ta sélection est conservée : clique sur « Valider et envoyer le dossier » pour réessayer.';
    }

    async function postDocumentAction(token, body) {
        if (!token) throw new Error('AUTH_REQUIRED');
        const response = await fetch('/.netlify/functions/student-documents', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body)
        });
        const payload = await response.json().catch(() => ({}));
        if (token !== (window.authSession?.getToken?.() || '')) throw new Error('DOCUMENT_SESSION_CHANGED');
        if (!response.ok || !payload.ok) {
            const error = new Error(payload.error || 'DOCUMENT_UPLOAD_FAILED');
            error.workspace = payload.documents ? payload : null;
            throw error;
        }
        return payload;
    }

    async function savePendingDocument(token, key, file) {
        let upload = pendingDocumentUploads.get(key);
        if (!upload || upload.file !== file) {
            const target = await postDocumentAction(token, { action: 'upload-url', documentKey: key, name: file.name, type: file.type, size: file.size });
            const url = new URL(target.upload_url);
            if (url.protocol !== 'https:' || !target.ticket) throw new Error('DOCUMENT_UPLOAD_FAILED');
            upload = { file, url: url.href, ticket: target.ticket, uploaded: false };
            pendingDocumentUploads.set(key, upload);
        }
        if (token !== (window.authSession?.getToken?.() || '')) throw new Error('DOCUMENT_SESSION_CHANGED');
        if (!upload.uploaded) {
            const transfer = await fetch(upload.url, { method: 'PUT', headers: { 'Content-Type': file.type, 'x-upsert': 'false' }, credentials: 'omit', body: file });
            if (token !== (window.authSession?.getToken?.() || '')) throw new Error('DOCUMENT_SESSION_CHANGED');
            if (!transfer.ok) {
                const result = await transfer.json().catch(() => ({}));
                const duplicate = transfer.status === 409 || String(result.statusCode) === '409' || result.error === 'Duplicate';
                if (!duplicate) {
                    if ([400, 401, 403].includes(transfer.status)) {
                        pendingDocumentUploads.delete(key);
                        throw new Error('DOCUMENT_UPLOAD_TICKET_EXPIRED');
                    }
                    throw new Error('DOCUMENT_UPLOAD_FAILED');
                }
            }
            // The server checks the stored object before attaching it, including after an ambiguous retry.
            upload.uploaded = true;
        }
        let payload;
        try {
            payload = await postDocumentAction(token, { action: 'save-upload', documentKey: key, ticket: upload.ticket });
        } catch (error) {
            if (error.message === 'DOCUMENT_UPLOAD_EXPIRED') pendingDocumentUploads.delete(key);
            throw error;
        }
        if (pendingDocumentFiles.get(key) === file) { pendingDocumentFiles.delete(key); pendingDocumentUploads.delete(key); clearPendingPreview(key); }
        await renderDocuments(payload);
        return payload;
    }

    async function refreshChangedDocuments(error) {
        if (error.workspace) await renderDocuments(error.workspace);
        else if (['DOCUMENT_CHANGED', 'DOCUMENT_ALREADY_ACCEPTED'].includes(error.message)) await renderDocuments();
    }

    async function handleDocumentSelection(event) {
        const token = syncDocumentOwner();
        const input = event.currentTarget;
        const file = input.files?.[0];
        const key = input.dataset.documentInput;
        if (!file || !key || documentUploadInFlight || documentWorkspace?.submission?.workflow_enabled === false) return;
        documentUploadInFlight = true;
        documentRenderSequence++;
        updateDocumentControls();
        documentFeedback('Enregistrement de la pièce, sans envoi à l’administration…', false, key);
        try {
            if (!token) throw new Error('AUTH_REQUIRED');
            if (!window.BreteuilDocumentFile?.prepare) throw new Error('DOCUMENT_READ_FAILED');
            const prepared = await window.BreteuilDocumentFile.prepare(file);
            if (token !== (window.authSession?.getToken?.() || '')) return;
            clearPendingPreview(key);
            pendingDocumentUploads.delete(key);
            pendingPreviewUrls.set(key, URL.createObjectURL(prepared));
            pendingDocumentFiles.set(key, prepared);
            showPendingDocumentPreview(key, prepared);
            await savePendingDocument(token, key, prepared);
            documentFeedback('Pièce ajoutée. Tu peux la changer ou la supprimer avant de valider le dossier.', false, key);
        } catch (error) {
            if (token !== (window.authSession?.getToken?.() || '')) return;
            await refreshChangedDocuments(error);
            // Keep a failed upload selectable for the central retry button.
            if (pendingDocumentFiles.has(key)) await renderDocuments(documentWorkspace);
            documentFeedback(documentErrorMessage(error), true, key);
        } finally {
            if (token !== (window.authSession?.getToken?.() || '')) return;
            input.value = '';
            documentUploadInFlight = false;
            updateDocumentControls();
        }
    }

    async function deleteDocument(event) {
        const token = syncDocumentOwner();
        const button = event.currentTarget;
        const key = button?.dataset.documentDelete;
        if (!key || documentUploadInFlight || documentWorkspace?.submission?.workflow_enabled === false) return;
        const stored = documentWorkspace?.documents?.[key];
        documentUploadInFlight = true;
        documentRenderSequence++;
        updateDocumentControls();
        try {
            const payload = stored?.has_file || stored?.data
                ? await postDocumentAction(token, { action: 'delete', documentKey: key, documentRevision: stored.document_revision })
                : documentWorkspace;
            pendingDocumentFiles.delete(key);
            pendingDocumentUploads.delete(key);
            clearPendingPreview(key);
            await renderDocuments(payload);
            documentFeedback('Pièce supprimée. Ajoute le bon fichier avant de valider ton dossier.', false, key);
        } catch (error) {
            if (token !== (window.authSession?.getToken?.() || '')) return;
            await refreshChangedDocuments(error);
            documentFeedback(['DOCUMENT_CHANGED', 'DOCUMENT_ALREADY_ACCEPTED'].includes(error.message) ? documentErrorMessage(error) : 'Impossible de supprimer la pièce. Réessaie.', true, key);
        } finally {
            if (token !== (window.authSession?.getToken?.() || '')) return;
            documentUploadInFlight = false;
            updateDocumentControls();
        }
    }

    async function submitDocumentWorkspace() {
        const token = syncDocumentOwner();
        if (documentUploadInFlight || !documentWorkspace || documentWorkspace.submission?.workflow_enabled === false || documentWorkspace.submission?.submitted && !pendingDocumentFiles.size) return;
        documentUploadInFlight = true;
        documentRenderSequence++;
        updateDocumentControls();
        documentFeedback('Vérification de ton dossier…');
        try {
            for (const [key, file] of pendingDocumentFiles) await savePendingDocument(token, key, file);
            if (token !== (window.authSession?.getToken?.() || '')) return;
            const missing = documentWorkspace.submission?.missing || [];
            if (missing.length) {
                documentFeedback(`Tous les documents doivent être ajoutés avant l’envoi. Il manque : ${missing.map(key => DOCUMENT_LABELS[key] || key).join(', ')}.`, true);
                return;
            }
            const payload = await postDocumentAction(token, { action: 'submit', workspaceRevision: documentWorkspace.submission?.revision });
            await renderDocuments(payload);
            documentFeedback('Ton dossier complet a été transmis à l’administration pour vérification.');
            Promise.resolve(window.studentJourney?.loadJourney?.()).catch(() => {});
        } catch (error) {
            if (token !== (window.authSession?.getToken?.() || '')) return;
            await refreshChangedDocuments(error);
            if (error.message === 'DOCUMENTS_INCOMPLETE') {
                const missing = documentWorkspace?.submission?.missing || [];
                documentFeedback(`Tous les documents doivent être ajoutés avant l’envoi.${missing.length ? ` Il manque : ${missing.map(key => DOCUMENT_LABELS[key] || key).join(', ')}.` : ''}`, true);
            } else documentFeedback(documentErrorMessage(error), true);
        } finally {
            if (token !== (window.authSession?.getToken?.() || '')) return;
            documentUploadInFlight = false;
            updateDocumentControls();
        }
    }

    async function submitAddonPurchase(event) {
        event.preventDefault();
        if (!packPaymentReady()) return;
        const token = window.authSession?.getToken?.();
        const user = getUser();
        const button = document.getElementById('studentAddonSubmit');
        const feedback = document.getElementById('studentAddonFeedback');
        if (button.disabled) return;
        if (!token || !user.email) {
            feedback.textContent = 'Reconnecte-toi avant de payer.';
            feedback.className = 'pack-change-feedback error';
            return;
        }
        if (!window.aebLegal) {
            feedback.textContent = 'Recharge la page pour consulter les conditions de vente.';
            feedback.className = 'pack-change-feedback error';
            return;
        }
        const packId = document.getElementById('studentAddonSelect').value;
        const gearboxType = packId === 'carte-accompagnement-auto' ? 'auto'
            : packId === 'carte-accompagnement-manual' ? 'manual'
                : user.transmission_type === 'auto' ? 'auto' : 'manual';
        const quantity = packId === 'heures-conduite' ? Number(document.getElementById('studentAddonQuantity').value) : 1;
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 40) {
            feedback.textContent = 'Choisis un nombre de cours compris entre 1 et 40.';
            feedback.className = 'pack-change-feedback error';
            return;
        }
        button.disabled = true;
        feedback.textContent = 'Préparation du paiement...';
        feedback.className = 'pack-change-feedback';
        try {
            const acceptance = await window.aebLegal.requestAcceptance();
            if (!acceptance) { feedback.textContent = ''; return; }
            if (token !== window.authSession?.getToken?.() || !button.isConnected || !packPaymentReady()) return;
            const requestId = packId === 'heures-conduite' ? window.aebDrivingCredit.requestId({ owner: user.id || user.email, quantity, transmission: gearboxType }) : undefined;
            const response = await fetch('/.netlify/functions/create-checkout-session', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({ ...acceptance, packId, quantity, gearboxType, customerEmail: user.email, ...(requestId ? { request_id: requestId } : {}) })
            });
            const result = await response.json().catch(() => ({}));
            if (token !== window.authSession?.getToken?.() || !button.isConnected) return;
            if (requestId && window.aebDrivingCredit.releaseClosedRequest(result, requestId)) throw new Error('Le paiement précédent a expiré. Réessaie pour préparer un nouveau paiement.');
            if (!response.ok || result.ok === false || (result.completed === true && result.ok !== true)) throw new Error(result.message || 'Impossible de préparer le paiement.');
            if (result.completed === true && requestId) {
                window.aebDrivingCredit.finishRequest(requestId);
                await window.aebDrivingCredit.refreshStudent();
                const currentFeedback = document.getElementById('studentAddonFeedback') || feedback;
                currentFeedback.textContent = window.aebDrivingCredit.completionMessage(result);
                currentFeedback.className = 'pack-change-feedback success';
                return;
            }
            if (!result.url) throw new Error('Impossible de préparer le paiement.');
            if (requestId) window.aebDrivingCredit.rememberCheckout(result.checkout_session_id, requestId);
            window.location.assign(result.url);
        } catch (error) {
            feedback.textContent = `${error.message} Si l’enregistrement n’est pas confirmé, réessaie la même demande ou contacte l’agence.`;
            feedback.className = 'pack-change-feedback error';
        } finally { button.disabled = false; }
    }

    let packPayPalConfig;
    let packPayPalSdk;
    function getPackPayPalConfig() {
        if (!packPayPalConfig) {
            packPayPalConfig = (async () => {
                const reply = await fetch('/.netlify/functions/paypal-config');
                const config = await reply.json();
                return reply.ok && config.enabled && config.clientId
                    && (config.mode === 'sandbox' || !isLocalPage()) ? config : null;
            })().catch(() => null);
        }
        return packPayPalConfig;
    }

    async function loadPackPayPalSdk() {
        const config = await getPackPayPalConfig();
        if (!config) throw new Error('Le 4 fois PayPal est momentanément indisponible.');
        if (!packPayPalSdk) {
            packPayPalSdk = new Promise((resolve, reject) => {
                const script = document.createElement('script');
                const sandboxBuyer = config.mode === 'sandbox' ? '&buyer-country=FR' : '';
                script.src = `https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(config.clientId)}&currency=EUR&locale=fr_FR&components=buttons,funding-eligibility&enable-funding=paylater${sandboxBuyer}`;
                script.onload = () => window.paypal ? resolve(window.paypal) : reject(new Error('PayPal ne répond pas.'));
                script.onerror = () => reject(new Error('Le chargement de PayPal a échoué.'));
                document.head.appendChild(script);
            }).catch(error => { packPayPalSdk = null; throw error; });
        }
        return packPayPalSdk;
    }

    async function requestPackPayment(path, token, body) {
        const reply = await fetch('/.netlify/functions/' + path, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
            body: JSON.stringify(body)
        });
        return { reply, result: await reply.json().catch(() => ({})) };
    }

    async function showPackPayPal(token, body, feedback) {
        const paypal = await loadPackPayPalSdk();
        const container = document.getElementById('studentPackPayPalButtons');
        if (!container || token !== window.authSession?.getToken?.() || !packPaymentReady()) return;
        const buttons = paypal.Buttons({
            fundingSource: paypal.FUNDING.PAYLATER,
            createOrder: async () => {
                if (token !== window.authSession?.getToken?.() || !container.isConnected || !packPaymentReady())
                    throw new Error('PACK_PROFILE_CHANGED');
                const { reply, result } = await requestPackPayment('create-pack-upgrade-checkout', token, body);
                if (followOnboardingResponse(result, token)) throw new Error('PROFESSIONAL_ONBOARDING_REQUIRED');
                if (!reply.ok || !result.orderId) {
                    feedback.textContent = result.message || 'Le paiement PayPal est indisponible.';
                    feedback.className = 'pack-change-feedback error';
                    throw new Error(result.error || 'PAYPAL_ORDER_UNAVAILABLE');
                }
                return result.orderId;
            },
            onApprove: ({ orderID }) => confirm(orderID),
            onCancel: () => { feedback.textContent = 'Paiement PayPal annulé.'; },
            onError: () => {
                if (!feedback.textContent) feedback.textContent = 'PayPal a interrompu le paiement. Réessaie ou contacte l’agence.';
            }
        });
        if (!buttons.isEligible()) throw new Error('PayPal ne propose pas le 4 fois pour cet achat.');
        container.replaceChildren();
        await buttons.render(container);

        async function confirm(orderID) {
            feedback.textContent = 'Vérification du paiement PayPal…';
            try {
                const { reply, result } = await requestPackPayment('confirm-pack-upgrade', token, { paypalOrderId: orderID });
                if (result.error === 'PAYPAL_INSTRUMENT_DECLINED') {
                    feedback.textContent = result.message || 'Le paiement a été refusé. Choisis un autre moyen de paiement.';
                    feedback.className = 'pack-change-feedback error';
                    return;
                }
                if (!reply.ok || !result.ok) throw new Error('PAYPAL_CONFIRMATION_PENDING');
                alert(packConfirmationMessage(result));
                window.location.replace('espace-eleve.html#mon-parcours-packs');
            } catch (_) {
                feedback.textContent = 'La confirmation PayPal est en attente. Vérifie le même paiement avant de recommencer.';
                feedback.className = 'pack-change-feedback error';
                const retry = document.createElement('button');
                retry.type = 'button';
                retry.textContent = 'Vérifier mon paiement';
                retry.addEventListener('click', () => { retry.disabled = true; confirm(orderID); });
                container.replaceChildren(retry);
            }
        }
    }

    function openRenewalContract() {
        if (window.studentJourney?.showJourney) window.studentJourney.showJourney('contract');
        else window.location.assign('espace-eleve.html#mon-parcours-contract');
    }

    async function submitPackChange(event, professionalRenewal) {
        event.preventDefault();
        if (!packPaymentReady() || getState().packPurchaseEnabled === false
            || getState().pendingPackChanges?.length || getState().packPurchases?.length) return;
        const select = document.getElementById('studentNewPackSelect');
        const newPack = select?.value;
        const intent = professionalRenewal ? 'professional_contract' : packIntent();
        if (!['purchase', 'upgrade', 'professional_contract'].includes(intent)) return;
        const token = window.authSession?.getToken?.();
        if (!newPack || !token) {
            alert('Ta session a expire. Reconnecte-toi avant de changer de forfait.');
            window.location.href = 'connexion.html?redirect=espace-eleve.html';
            return;
        }

        const button = event.currentTarget.querySelector('button[type="submit"]');
        const feedback = document.getElementById('studentPackChangeFeedback');
        if (button?.disabled) return;
        const buttonText = button?.textContent;
        if (button) {
            button.disabled = true;
            button.textContent = 'Traitement en cours...';
        }
        if (feedback) {
            feedback.textContent = '';
            feedback.className = 'pack-change-feedback';
        }

        try {
            const expressPack = /^tarif-express(?:-auto)?-/.test(newPack);
            let acceptance = {};
            if (['purchase','upgrade'].includes(intent)) {
                if (!window.aebLegal) throw new Error('Recharge la page pour consulter les conditions de vente.');
                acceptance = await window.aebLegal.requestAcceptance();
                if (!acceptance) return;
                if (token !== window.authSession?.getToken?.() || !button?.isConnected || !packPaymentReady()) return;
            }
            const method = document.getElementById('studentPackPaymentMethod')?.value || 'stripe_checkout';
            const body = { new_pack: newPack, intent, ...acceptance, ...(['purchase','upgrade'].includes(intent) ? { payment_method: method } : {}) };
            if (expressPack && intent === 'purchase') {
                const params = new URLSearchParams(window.location.search);
                body.expressRequest = params.get('expressRequest');
                body.expressToken = params.get('expressToken');
            }
            if (intent === 'purchase' && method === 'stripe_card_installment') {
                body.installmentMandate = document.getElementById('studentPackMandate')?.checked === true;
                body.installmentTotalCents = Math.round(Math.round(PACKS[newPack].price * 100) * 1.03);
            }
            if (intent === 'purchase' && method === 'paypal') {
                await showPackPayPal(token, body, feedback);
                return;
            }
            const { reply: response, result } = await requestPackPayment('create-pack-upgrade-checkout', token, body);
            if (token !== window.authSession?.getToken?.()) return;
            if (followOnboardingResponse(result, token)) return;
            if (!button?.isConnected) return;
            if (intent === 'professional_contract' && ((response.ok && result.professional_contract === true)
                || result.error === 'PROFESSIONAL_RENEWAL_ALREADY_OPEN')) {
                openRenewalContract();
                return;
            }
            if (!response.ok || !result.url) {
                if (['STRIPE_LIVE_BLOCKED_ON_LOCALHOST', 'STRIPE_NOT_CONFIGURED'].includes(result.error) && isLocalPage()) {
                    showLocalPaymentNotice(feedback, result.error, newPack);
                    return;
                }
                if (result.error === 'NO_PAYMENT_REQUIRED') throw new Error('Aucun complément à payer pour ce changement.');
                if (result.error === 'SAME_PACK') throw new Error('Tu as deja ce forfait.');
                throw new Error(result.message || (intent === 'professional_contract'
                    ? 'Impossible de préparer le contrat pour le forfait choisi.'
                    : 'Impossible de préparer le paiement.'));
            }
            window.location.assign(result.url);
        } catch (error) {
            console.error('Changement de forfait:', error);
            if (feedback) {
                feedback.textContent = `${error.message} Tu peux contacter l’auto-école au 04 91 53 36 98.`;
                feedback.className = 'pack-change-feedback error';
            } else alert(`${error.message}\n\nTu peux contacter l'auto-ecole au 04 91 53 36 98.`);
        } finally {
            if (button) {
                button.disabled = false;
                button.textContent = buttonText;
            }
        }
    }

    function packConfirmationMessage(result) {
        return result.message || (result.activation_status === 'active'
            ? 'Paiement confirmé. Ton nouveau forfait est actif.'
            : 'Paiement confirmé. L’activation du forfait est à vérifier. Ne paie pas une seconde fois.');
    }

    function isLocalPage() {
        return /localhost|127\.0\.0\.1/i.test(window.location.hostname);
    }

    function showLocalPaymentNotice(feedback, error, newPack) {
        if (!feedback) return;
        feedback.className = 'pack-change-feedback local-payment';
        feedback.textContent = error === 'STRIPE_LIVE_BLOCKED_ON_LOCALHOST'
            ? 'Les paiements réels sont bloqués dans cet aperçu localhost. Pour acheter ton pack, connecte-toi sur le site en ligne. Aucun paiement ni changement de forfait n’a été effectué.'
            : 'Stripe n’est pas configuré dans cet aperçu localhost. Pour acheter ton pack, connecte-toi sur le site en ligne. Aucun paiement ni changement de forfait n’a été effectué.';
        const url = new URL('https://autoecolebreteuil.com/espace-eleve.html');
        if (UPGRADE_PACK_IDS.includes(newPack)) url.searchParams.set('recommendedPack', newPack);
        url.hash = 'mon-parcours-profile';
        const link = document.createElement('a');
        link.className = 'local-payment-link';
        link.href = url.href;
        link.textContent = 'Continuer sur le site en ligne';
        feedback.append(document.createElement('br'), link);
    }


    async function confirmPackUpgradeReturn() {
        const url = new URL(window.location.href);
        const status = url.searchParams.get('pack_upgrade_success');
        if (status === 'false') {
            alert('Retour du paiement. Ton forfait n’a pas été modifié. Consulte tes factures pour vérifier un éventuel règlement.');
            url.searchParams.delete('pack_upgrade_success');
            window.history.replaceState({}, document.title, `${url.pathname}${url.search}${url.hash}`);
            return;
        }
        if (status !== 'true') return;

        const checkoutSessionId = url.searchParams.get('session_id');
        const token = window.authSession?.getToken?.();
        if (!checkoutSessionId || !token) return;

        try {
            const response = await fetch('/.netlify/functions/confirm-pack-upgrade', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({ checkoutSessionId })
            });
            const result = await response.json().catch(() => ({}));
            if (!response.ok || !result.ok) throw new Error('La confirmation du paiement n’a pas pu être vérifiée. Ne paie pas une seconde fois : contacte l’agence.');

            alert(packConfirmationMessage(result));
            window.location.replace('espace-eleve.html#mon-parcours-packs');
        } catch (error) {
            console.error('Confirmation changement forfait:', error);
            alert(error.message);
        }
    }

    function bindHashNavigation() {
        const go = () => {
            if (window.location.hash === '#tab-profile') window.studentJourney?.showJourney('profile');
            if (window.location.hash === '#tab-documents') {
                setActiveTab('documents');
            }
        };
        window.addEventListener('hashchange', go);
        go();
    }

    function waitForDashboardThenRender(attempt = 0) {
        if (!ensureProfileTab(attempt > 30)) {
            setTimeout(() => waitForDashboardThenRender(attempt + 1), 80);
            return;
        }
        if (getUser()?.email || attempt > 30) {
            renderProfile();
            bindHashNavigation();
            return;
        }
        setTimeout(() => waitForDashboardThenRender(attempt + 1), 250);
    }

    window.studentProfileTabs = { activate: setActiveTab };
    document.addEventListener('student-section-change', event => {
        if (event.detail?.section === 'packs') refreshVisiblePackProfile();
    });
    document.addEventListener('visibilitychange', refreshVisiblePackProfile);
    window.addEventListener('online', refreshVisiblePackProfile);
    window.addEventListener('pagehide', () => {
        documentRenderSequence++;
        pendingDocumentFiles.clear();
        pendingDocumentUploads.clear();
        for (const key of pendingPreviewUrls.keys()) clearPendingPreview(key);
        for (const url of storedDocumentUrls) URL.revokeObjectURL(url);
        storedDocumentUrls.clear();
    });

    document.addEventListener('DOMContentLoaded', () => {
        injectStyles();
        confirmPackUpgradeReturn();
        waitForDashboardThenRender();
    });
})();
