(function (root) {
    'use strict';
    let owner = 'preview', records = {}, syncState = 'local', initialized = false;
    const endpoint = '/.netlify/functions/livret-quiz-progress';
    const key = () => `breteuil_c1_progress_v1:${owner}`;
    const emit = () => root.dispatchEvent(new CustomEvent('breteuil:c1-progress'));
    function persist() {
        try { localStorage.setItem(key(), JSON.stringify(records)); }
        catch (_) { syncState = 'unavailable'; }
        emit();
    }
    function status(id) {
        const theme = root.BRETEUIL_C1_CONTENT.themes[id];
        const record = records[id];
        return theme && record?.version === theme.quizVersion ? record : { answers: {}, passed: false };
    }
    async function sync(id) {
        if (owner === 'preview') return;
        const record = status(id), requestOwner = owner;
        try {
            const response = await fetch(endpoint, {
                signal: root.AbortSignal?.timeout?.(8000),
                method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${root.authSession.getToken()}` },
                body: JSON.stringify({ themeId: id, answers: record.answers })
            });
            const result = await response.json();
            if (!response.ok || !result.ok) throw new Error('SAVE_FAILED');
            if (requestOwner !== owner) return;
            records[id].synced = true;
            syncState = 'saved';
            persist();
        } catch (_) { if (requestOwner === owner) { syncState = 'pending'; emit(); } }
    }
    async function init(user) {
        const nextOwner = user ? String(user.id || user.email).toLowerCase() : 'preview';
        if (initialized && owner === nextOwner) return;
        owner = nextOwner;
        initialized = true;
        try { records = JSON.parse(localStorage.getItem(key()) || '{}'); if (!records || Array.isArray(records) || typeof records !== 'object') records = {}; }
        catch (_) { records = {}; }
        emit();
        if (owner === 'preview') return;
        const requestOwner = owner;
        syncState = 'loading';
        try {
            const response = await fetch(endpoint, { headers: { Authorization: `Bearer ${root.authSession.getToken()}` }, cache: 'no-store', signal: root.AbortSignal?.timeout?.(8000) });
            const result = await response.json();
            if (!response.ok || !result.ok) throw new Error('LOAD_FAILED');
            if (owner !== requestOwner) return;
            for (const id of result.passed) {
                const theme = root.BRETEUIL_C1_CONTENT.themes[id];
                if (theme) records[id] = { ...status(id), passed: true, synced: true, version: theme.quizVersion };
            }
            syncState = 'saved';
            persist();
            for (const id of Object.keys(records)) if (status(id).passed && !status(id).synced) await sync(id);
        } catch (_) { if (owner === requestOwner) { syncState = 'pending'; emit(); } }
    }
    function record(id, answers) {
        const theme = root.BRETEUIL_C1_CONTENT.themes[id], previous = status(id);
        const merged = { ...previous.answers };
        theme.quizzes[theme.quizId].forEach((question, index) => {
            if (answers[index] === question.answer) merged[index] = answers[index];
        });
        const passed = theme.quizzes[theme.quizId].every((question, index) => merged[index] === question.answer);
        records[id] = { ...previous, answers: merged, passed: previous.passed || passed, version: theme.quizVersion };
        persist();
        if (passed && !previous.synced) void sync(id);
    }
    root.BRETEUIL_C1_PROGRESS = {
        init, record, status,
        get owner() { return owner; },
        message() {
            if (syncState === 'unavailable') return 'La sauvegarde locale est indisponible dans ce navigateur.';
            if (owner === 'preview') return 'Aperçu : progression enregistrée sur cet appareil.';
            if (syncState === 'pending') return 'Progression conservée sur cet appareil. Synchronisation à réessayer.';
            if (syncState === 'loading') return 'Chargement de tes acquis…';
            return 'Tes thèmes validés sont enregistrés dans ton espace élève.';
        },
        retry() { for (const id of Object.keys(records)) if (status(id).passed && !status(id).synced) void sync(id); }
    };
    root.addEventListener('breteuil:c1-progress', () => {
        document.querySelectorAll('[data-theme-status]').forEach(el => {
            const passed = status(el.dataset.themeStatus).passed;
            el.classList.toggle('is-acquired', passed);
            el.querySelector('strong').textContent = passed ? 'Thème validé · Acquis' : 'Thème à valider';
            if (passed) el.querySelector('span').textContent = 'Quiz réussi';
        });
        document.querySelectorAll('[data-save-status]').forEach(el => { el.textContent = root.BRETEUIL_C1_PROGRESS.message(); });
    });
    root.addEventListener('online', () => root.BRETEUIL_C1_PROGRESS.retry());
})(typeof globalThis !== 'undefined' ? globalThis : this);
