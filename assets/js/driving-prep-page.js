(function () {
    const STORAGE_KEY = 'quizProgress';
    let serverProgress = {};
    let hasServerStorage = false;
    let accessReady = false;
    let accessToken = '';
    const storageKey = () => window.permitProgressKey?.() || STORAGE_KEY;
    const pendingKey = () => `permitPending:${window.authSession?.getCachedUser?.()?.id || 'anonymous'}`;
    let flushInFlight = null;

    function pendingProgress(key = pendingKey()) {
        try {
            const saved=JSON.parse(localStorage.getItem(key)||'{}');
            return { answers:saved.answers && typeof saved.answers==='object' ? saved.answers : {},
                completions:Array.isArray(saved.completions) ? saved.completions : [] };
        } catch { return { answers:{},completions:[] }; }
    }
    function savePending(pending,key = pendingKey()) {
        try { localStorage.setItem(key,JSON.stringify(pending)); }
        catch { console.warn('Questions du permis : sauvegarde de synchronisation indisponible.'); }
    }

    function readLocalProgress() {
        try {
            return JSON.parse(localStorage.getItem(storageKey()) || '{}') || {};
        } catch (error) {
            return {};
        }
    }

    function writeLocalProgress(progress) {
        try {
            localStorage.setItem(storageKey(), JSON.stringify(progress || {}));
        } catch (error) {
            console.warn('Preparation conduite: stockage local indisponible', error);
        }
    }

    function mergeProgress(localProgress, remoteProgress) {
        const merged = { ...(localProgress || {}) };
        Object.entries(remoteProgress || {}).forEach(([sessionId, remote]) => {
            const local = merged[sessionId];
            if (!local || Number(remote.score || 0) >= Number(local.score || 0)) {
                merged[sessionId] = remote;
            }
        });
        return merged;
    }

    function normalizeItems(items) {
        return (items || []).reduce((map, item) => {
            if (Number(item.total_questions||0)<1) return map;
            const sessionId = String(item.session_id);
            map[sessionId] = {
                score: Number(item.best_score || 0),
                total: Number(item.total_questions || 0),
                date: item.last_reviewed_at || item.updated_at || item.first_reviewed_at || new Date().toISOString(),
                attempts: Number(item.attempts || 0),
                stored: true
            };
            return map;
        }, {});
    }

    function token() {
        return window.authSession?.getToken?.() || '';
    }

    function escapeHtml(value) {
        return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    }

    const officialPermitQuestionsVideo = Object.freeze({
        url: 'https://youtu.be/JSRctG-efQQ?si=cS-Os5bxdfEs9doq',
        title: 'Les 100 questions du permis',
        description: 'Les 100 questions susceptibles d’être posées le jour de l’examen. Seulement 3 questions seront tirées le jour J.'
    });

    async function loadPermitVideos() {
        const target = document.getElementById('permitVideos');
        if (!target || !token()) return;
        try {
            const response = await fetch('/.netlify/functions/student-portal-content', { headers: { Authorization: `Bearer ${token()}` }, cache: 'no-store' });
            const payload = await response.json().catch(() => ({}));
            const videos = (payload.videos || []).filter((video) => video.url);
            const availableVideos = [officialPermitQuestionsVideo, ...(response.ok && payload.ok ? videos : [])]
                .filter((video, index, items) => items.findIndex((item) => item.url === video.url) === index);
            target.innerHTML = `<h2><i class="fas fa-circle-play" aria-hidden="true"></i> Mes vidéos</h2><div class="permit-video-grid">${availableVideos.map((video) => `<a class="permit-video-card" href="${escapeHtml(video.url)}" target="_blank" rel="noopener"><i class="fas fa-play" aria-hidden="true"></i><div><strong>${escapeHtml(video.title)}</strong><span>${escapeHtml(video.description || 'Auto École Breteuil')}</span></div></a>`).join('')}</div>`;
            target.hidden = false;
        } catch (error) {
            target.innerHTML = `<h2><i class="fas fa-circle-play" aria-hidden="true"></i> Mes vidéos</h2><div class="permit-video-grid"><a class="permit-video-card" href="${escapeHtml(officialPermitQuestionsVideo.url)}" target="_blank" rel="noopener"><i class="fas fa-play" aria-hidden="true"></i><div><strong>${escapeHtml(officialPermitQuestionsVideo.title)}</strong><span>${escapeHtml(officialPermitQuestionsVideo.description)}</span></div></a></div>`;
            target.hidden = false;
            console.warn('Questions du permis: videos complémentaires indisponibles', error);
        }
    }

    async function loadRemoteProgress() {
        if (!window.authSession?.requireRole) throw new Error('AUTH_UNAVAILABLE');
        const user = await window.authSession.requireRole('student');
        if (!user) {
            window.location.href = 'connexion.html?redirect=cours-theorique.html';
            return false;
        }
        import('/assets/js/issue-launcher.js?v=20261112')
            .then(({ mountIssueLauncher }) => mountIssueLauncher('student')).catch(() => {});

        const requestedToken=token();
        const requestedAccount=pendingKey();
        const response = await fetch('/.netlify/functions/driving-prep-progress', {
            headers: { Authorization: `Bearer ${requestedToken}` },
            cache: 'no-store'
        });
        const payload = await response.json().catch(() => ({}));
        if (token()!==requestedToken || pendingKey()!==requestedAccount) throw new Error('AUTH_REQUIRED');

        if (response.status === 403 && payload.error === 'NO_DRIVING_PACK') {
            showLockedState();
            return false;
        }
        if (!response.ok || !payload.ok) {
            throw new Error(payload.error || 'PREPARATION_PROGRESS_LOAD_FAILED');
        }

        hasServerStorage = payload.storage_ready !== false;
        accessToken=requestedToken;
        serverProgress = normalizeItems(payload.items || []);
        const merged = mergeProgress(readLocalProgress(), serverProgress);
        writeLocalProgress(merged);
        if (!hasServerStorage) showStorageWarning();
        return true;
    }

    async function flushPending() {
        if (!accessReady || flushInFlight) return flushInFlight;
        const authToken = token();
        if (!authToken || authToken!==accessToken) return;
        const queueKey=pendingKey();
        const active=()=>token()===authToken && pendingKey()===queueKey;
        const pendingRun=(async()=> {
        try { while(active()) {
            const pending=pendingProgress(queueKey);
            const completion=pending.completions[0];
            const sessionId=Number(completion?.session_id||Object.keys(pending.answers).find(id=>Object.keys(pending.answers[id]||{}).length));
            if (!sessionId) break;
            const answers=pending.answers[sessionId]||{};
            const response = await fetch('/.netlify/functions/driving-prep-progress', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${authToken}`
                },
                body: JSON.stringify({
                    session_id: Number(sessionId),
                    question_answers: answers,
                    ...(completion ? { best_score:completion.score,total_questions:completion.total,attempt_key:completion.attempt_key,
                        ...(completion.attempt_answers ? { attempt_answers:completion.attempt_answers } : {}) } : {})
                })
            });
            const payload = await response.json().catch(() => ({}));
            if (!response.ok || !payload.ok) throw new Error(payload.error || 'SAVE_FAILED');
            if (!active()) return;
            hasServerStorage = payload.storage_ready !== false;
            serverProgress = normalizeItems(payload.items || []);
            const current=pendingProgress(queueKey);
            for (const [id,answer] of Object.entries(answers)) {
                const latest=current.answers[sessionId]?.[id];
                if (latest?.answered_at===answer.answered_at && latest?.answer_index===answer.answer_index) delete current.answers[sessionId][id];
            }
            if (current.answers[sessionId] && !Object.keys(current.answers[sessionId]).length) delete current.answers[sessionId];
            if (completion) current.completions=current.completions.filter(item=>item.attempt_key!==completion.attempt_key||item.session_id!==completion.session_id);
            savePending(current,queueKey);
            const warning=document.getElementById('permitSyncWarning');
            if (warning) warning.remove();
        }
        } catch (error) {
            console.warn('Preparation conduite: suivi serveur non enregistre', error);
            if (active()) showSyncWarning();
        }
        })();
        flushInFlight=pendingRun;
        try { await pendingRun; } finally { if (flushInFlight===pendingRun) flushInFlight=null; }
    }

    function showSyncWarning() {
        if (document.getElementById('permitSyncWarning')) return;
        const target=document.querySelector('.container');
        if (!target) return;
        const warning=document.createElement('div');warning.id='permitSyncWarning';warning.setAttribute('role','status');
        warning.style.cssText='padding:.8rem 1rem;background:#fff7ed;border:1px solid #fb923c;border-radius:12px;margin-bottom:1rem;';
        warning.innerHTML='<p>Ta révision est enregistrée sur cet appareil. La synchronisation avec ton dossier doit être réessayée.</p><button type="button" class="secondary">Réessayer la synchronisation</button>';
        warning.querySelector('button').addEventListener('click',()=>void flushPending());target.prepend(warning);
    }

    function installProgressBridge() {
        const originalGetProgress = window.getProgress;
        const originalSaveProgress = window.saveProgress;

        window.getProgress = function getProgressBridge() {
            return mergeProgress(
                typeof originalGetProgress === 'function' ? originalGetProgress() : readLocalProgress(),
                token()===accessToken ? serverProgress : {}
            );
        };

        window.recordPermitAnswer = function recordPermitAnswer(sessionId,questionId,answerIndex) {
            if (!accessReady || !token() || token()!==accessToken || !Number.isInteger(answerIndex)) return;
            const pending=pendingProgress();
            pending.answers[sessionId]=pending.answers[sessionId]||{};
            pending.answers[sessionId][questionId]={answer_index:answerIndex,answered_at:new Date().toISOString()};
            savePending(pending);void flushPending();
        };

        window.saveProgress = function saveProgressBridge(sessionId, score, total, metadata = {}) {
            if (!accessReady || token()!==accessToken) return;
            if (typeof originalSaveProgress === 'function') originalSaveProgress(sessionId, score, total);
            const current = readLocalProgress();
            const previous = current[sessionId];
            if (!previous || Number(score || 0) >= Number(previous.score || 0)) {
                current[sessionId] = {
                    score: Number(score || 0),
                    total: Number(total || 0),
                    date: new Date().toISOString()
                };
                writeLocalProgress(current);
            }
            if (!accessReady || !token()) return;
            const pending=pendingProgress();
            const attemptKey=metadata.attempt_key||`${sessionId}:${Date.now()}`;
            if (!pending.completions.some(item=>item.session_id===Number(sessionId)&&item.attempt_key===attemptKey))
                pending.completions.push({session_id:Number(sessionId),score:Number(score||0),total:Number(total||0),attempt_key:attemptKey,
                    ...(metadata.attempt_answers ? { attempt_answers:{...metadata.attempt_answers} } : {})});
            savePending(pending);void flushPending();
        };
    }

    function showStorageWarning() {
        const header = document.querySelector('.quiz-header p');
        if (!header || document.getElementById('prepStorageWarning')) return;
        const warning = document.createElement('p');
        warning.id = 'prepStorageWarning';
        warning.style.cssText = 'margin-top:.6rem;color:#fef3c7;font-size:.85rem;';
        warning.textContent = "Vos résultats sont conservés sur cet appareil. La synchronisation avec votre dossier est temporairement indisponible.";
        header.insertAdjacentElement('afterend', warning);
    }

    function showLockedState() {
        const container = document.querySelector('.container');
        if (!container) return;
        container.innerHTML = `
            <div class="results-card" style="display:block;">
                <div class="results-score average"><i class="fas fa-lock"></i></div>
                <h2>Accès réservé aux packs conduite</h2>
                <p>Les séances sont accessibles dès qu’un pack avec cours de conduite est actif sur votre dossier.</p>
                <div class="results-actions">
                    <button class="btn-back" onclick="window.location.href='espace-eleve.html'">Retour à mon espace</button>
                </div>
            </div>
        `;
    }

    async function init() {
        installProgressBridge();
        try {
            accessReady = await loadRemoteProgress();
        } catch (error) {
            console.warn('Preparation conduite: chargement serveur indisponible', error);
            accessReady = false;
            const loading = document.getElementById('loadingView');
            if (loading) {
                loading.innerHTML = '<div><p>Impossible de vérifier votre accès pour le moment.</p><button class="secondary" id="retryPermitAccess">Réessayer</button></div>';
                document.getElementById('retryPermitAccess').addEventListener('click', () => window.location.reload());
            }
        }
        if (accessReady && typeof window.renderSessions === 'function') {
            window.renderSessions();
        }
        if (accessReady) loadPermitVideos();
        if (accessReady) void flushPending();
    }

    window.addEventListener('online',()=>void flushPending());

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init, { once: true });
    } else {
        init();
    }
})();
