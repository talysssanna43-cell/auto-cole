(function () {
    const model = window.BreteuilDrivingLog;
    let mounted = false, busy = false, requestId = null, currentMode = null;
    let currentData = null, currentDataToken = '', loadPending = null, loadPendingToken = '', loadRevision = 0;
    let pendingOpen = location.hash === '#tab-driving-log';
    const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const number = value => Number(value).toLocaleString('fr-FR', { maximumFractionDigits: 1 });
    async function request(method = 'GET', body) {
        const sessionToken = window.authSession?.getToken?.() || '';
        discardOtherAccountData();
        const res = await fetch('/.netlify/functions/student-driving-log', { method, cache: 'no-store',
            headers: { Authorization: `Bearer ${sessionToken}`, 'Content-Type': 'application/json' },
            ...(body ? { body: JSON.stringify(body) } : {}) });
        const result = await res.json().catch(() => ({}));
        if (sessionToken !== (window.authSession?.getToken?.() || '')) throw new Error('STALE_SESSION');
        if (!res.ok || !result.ok) throw new Error(result.error || 'DRIVING_LOG_UNAVAILABLE');
        return result;
    }
    function feedback(text, error = false) {
        const node = document.getElementById('dlFeedback');
        if (node) { node.textContent = text; node.className = `dl-feedback${error ? ' error' : ''}`; }
    }
    function mount() {
        if (mounted) return;
        const panel = document.getElementById('drivingLogTab');
        if (!panel) return;
        mounted = true;
        panel.innerHTML = `<div class="driving-journal"><header class="sj-heading"><div><p class="sj-eyebrow" id="dlMode"></p><h1>Carnet de conduite</h1></div><button type="button" class="sp-button secondary" id="dlRefresh" title="Actualiser le carnet" aria-label="Actualiser le carnet"><i class="fas fa-rotate"></i></button></header>
            <div id="dlSummary" aria-live="polite"></div><p id="dlFeedback" role="status" class="dl-feedback"></p>
            <section class="dl-entry"><h2>Nouveau trajet</h2><form id="dlForm"><div class="dl-fields">
            <label>Date<input name="date" type="date" required max="${model.today()}"></label>
            <label>Distance (km)<input name="distance_km" type="number" min="0.1" max="9999.9" step="0.1" required></label>
            <label>Durée (minutes)<input name="duration_minutes" type="number" min="1" max="1440" step="1" required></label>
            <label>Lieu de départ<input name="departure" maxlength="200" required autocomplete="off"></label>
            <label>Lieu d’arrivée<input name="arrival" maxlength="200" required autocomplete="off"></label>
            <label>Accompagnateur<input name="companion" maxlength="160" required autocomplete="off"></label>
            <label>Météo<select name="weather" required><option value="">Choisir</option><option>Ensoleillé</option><option>Nuageux</option><option>Pluie</option><option>Brouillard</option><option>Neige / verglas</option><option>Variable</option></select></label>
            <label class="dl-notes">Observations<textarea name="notes" maxlength="2000" rows="2"></textarea></label></div>
            <button type="submit" class="sp-button primary"><i class="fas fa-plus"></i>Enregistrer le trajet</button></form></section>
            <section class="dl-history"><h2>Mes trajets</h2><div id="dlTrips">Chargement du carnet…</div></section></div>`;
        panel.querySelector('#dlRefresh').addEventListener('click', () => load());
        panel.querySelector('#dlForm').addEventListener('submit', save);
        panel.querySelector('#dlTrips').addEventListener('click', async event => {
            const button = event.target.closest('[data-delete-trip]');
            if (!button || busy || !confirm('Supprimer ce trajet du carnet ?')) return;
            busy = true; button.disabled = true; feedback('Suppression…');
            try {
                await request('DELETE', { id: button.dataset.deleteTrip });
                invalidateLoad();
                if (currentData) renderTrips(currentData.trips.filter(trip => String(trip.id) !== button.dataset.deleteTrip));
                feedback('Trajet supprimé.');
                load({ silent: true });
            }
            catch { feedback('Le trajet n’a pas pu être supprimé. Réessaie.', true); }
            finally { busy = false; button.disabled = false; }
        });
    }
    function render(data) {
        currentData = data;
        currentDataToken = window.authSession?.getToken?.() || '';
        currentMode = data.mode;
        document.getElementById('dlMode').textContent = currentMode === 'aac' ? 'Conduite accompagnée' : 'Conduite supervisée';
        const { km, minutes, count } = data.totals;
        document.getElementById('dlSummary').innerHTML = `<dl class="dl-totals"><div><dt>Distance parcourue</dt><dd>${number(km)} <small>km</small></dd></div><div><dt>Temps de conduite</dt><dd>${Math.floor(minutes / 60)}<small> h ${minutes % 60} min</small></dd></div><div><dt>Trajets enregistrés</dt><dd>${count}</dd></div></dl>${currentMode === 'aac' ? `<div class="dl-goal"><div><strong>Objectif de distance AAC : 3 000 km</strong><span>${number(Math.max(0, 3000 - km))} km restants</span></div><progress max="3000" value="${Math.min(3000, km)}" aria-label="Progression vers 3 000 kilomètres"></progress></div>` : ''}`;
        document.getElementById('dlTrips').innerHTML = data.trips.length ? data.trips.map(trip => `<article class="dl-trip"><header><time>${esc(new Date(`${trip.date}T12:00:00`).toLocaleDateString('fr-FR'))}</time><button type="button" class="sp-button secondary" data-delete-trip="${esc(trip.id)}" title="Supprimer ce trajet" aria-label="Supprimer ce trajet du ${esc(trip.date)}"><i class="fas fa-trash"></i></button></header><h3>${esc(trip.route)}</h3><dl><div><dt>Distance</dt><dd>${number(trip.distance_km)} km</dd></div><div><dt>Durée</dt><dd>${trip.duration_minutes} min</dd></div><div><dt>Météo</dt><dd>${esc(trip.weather || 'Non renseignée')}</dd></div><div><dt>Accompagnateur</dt><dd>${esc(trip.companion || 'Non renseigné')}</dd></div></dl>${trip.notes ? `<p>${esc(trip.notes)}</p>` : ''}</article>`).join('') : '<p class="dl-empty">Aucun trajet enregistré.</p>';
    }
    function invalidateLoad() { loadRevision++; loadPending = null; }
    function discardOtherAccountData() {
        if (!currentDataToken || currentDataToken === (window.authSession?.getToken?.() || '')) return;
        currentData = null; currentDataToken = '';
        const summary = document.getElementById('dlSummary'), trips = document.getElementById('dlTrips');
        if (summary) summary.innerHTML = '';
        if (trips) trips.textContent = 'Chargement du carnet…';
    }
    function renderTrips(trips) { render({ ...currentData, trips, totals: model.totals(trips) }); }
    function load({ silent = false } = {}) {
        mount();
        if (!mounted) return Promise.resolve(false);
        const sessionToken = window.authSession?.getToken?.() || '';
        discardOtherAccountData();
        if (loadPending && loadPendingToken === sessionToken) return loadPending;
        const revision = ++loadRevision;
        loadPendingToken = sessionToken;
        if (!silent) feedback('Chargement…');
        const pending = (async () => {
            try {
                const data = await request();
                if (revision !== loadRevision || sessionToken !== (window.authSession?.getToken?.() || '')) return false;
                render(data); if (!silent) feedback(''); return true;
            } catch {
                if (revision === loadRevision && sessionToken === (window.authSession?.getToken?.() || '')) feedback(silent
                    ? 'La modification est enregistrée. Le carnet ne peut pas être actualisé pour le moment.'
                    : 'Le carnet ne peut pas être chargé. Réessaie avec le bouton Actualiser.', true);
                return false;
            } finally { if (loadPending === pending) loadPending = null; }
        })();
        loadPending = pending;
        return pending;
    }
    async function save(event) {
        event.preventDefault();
        if (busy) return;
        const form = event.target, button = form.querySelector('[type="submit"]');
        requestId ||= crypto.randomUUID();
        let trip;
        try { trip = model.validate({ ...Object.fromEntries(new FormData(form)), id: requestId }); }
        catch { feedback('Vérifie la date, la distance, la durée et les informations du trajet.', true); return; }
        busy = true; button.disabled = true; feedback('Enregistrement…');
        try {
            const result = await request('POST', trip);
            invalidateLoad();
            if (currentData && result.trip) renderTrips([result.trip, ...currentData.trips.filter(row => String(row.id) !== String(result.trip.id))]
                .sort((a, b) => String(b.date).localeCompare(String(a.date)) || String(b.id).localeCompare(String(a.id))));
            requestId = null; form.reset();
            feedback('Trajet enregistré.');
            load({ silent: true });
        } catch (error) { feedback(error.message === 'TRIP_CONFLICT' ? 'Ce trajet a déjà été transmis avec des informations différentes. Actualise le carnet avant de réessayer.' : 'Enregistrement non confirmé. Tes informations sont conservées, tu peux réessayer.', true); }
        finally { busy = false; button.disabled = false; }
    }
    function syncAccess(user) {
        discardOtherAccountData();
        currentMode = model.mode(user?.forfait);
        document.querySelectorAll('[data-driving-log-nav]').forEach(node => { node.hidden = !currentMode; });
        const legacy = document.getElementById('drivingLogTabBtn');
        if (legacy) legacy.style.display = currentMode ? 'flex' : 'none';
        if (currentMode) mount();
        if (currentMode && pendingOpen && window.studentJourney) {
            pendingOpen = false;
            setTimeout(() => window.studentJourney.handleTarget('driving-log'), 0);
        }
        return Boolean(currentMode);
    }
    window.studentDrivingLog = { syncAccess, load };
})();
