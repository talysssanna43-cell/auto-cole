(function (root, factory) {
    'use strict';
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root && root.document) {
        root.AdminVehicles = api;
        root.addEventListener('DOMContentLoaded', function () { api.mount(root); });
    }
})(typeof window === 'undefined' ? null : window, function () {
    'use strict';
    const COST_FIELDS = ['hourly_rate', 'monthly_insurance', 'monthly_financing', 'monthly_other_costs', 'energy_cost_per_hour', 'daily_capacity_hours'];
    const moneyFormatter = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR', maximumFractionDigits: 2 });
    const numberFormatter = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
    const errors = {
        AUTH_REQUIRED: 'Ta session a expiré. Reconnecte-toi avant d’enregistrer.',
        FORBIDDEN: 'Cette action est réservée à l’administration.',
        LOCAL_SCHEDULE_PREVIEW_READ_ONLY: 'Cet aperçu local est en lecture seule : aucun véhicule ne peut y être enregistré ou retiré. Tes saisies sont conservées. Utilise l’aperçu interactif pour essayer la gestion des véhicules avec des données fictives.',
        VEHICLE_HAS_FUTURE_BOOKINGS: 'Ce véhicule est encore utilisé par des cours ou examens à venir. Réattribue-les dans le planning avant de le retirer.',
        VEHICLE_COST_DATE_CONFLICT: 'Une période de coûts existe déjà à cette date. Choisis une autre date d’effet pour conserver l’historique.',
        VEHICLE_CREATE_REQUEST_CONFLICT: 'Cette création a déjà été reçue avec des informations différentes. Actualise la liste pour vérifier le véhicule enregistré avant d’ouvrir un nouveau formulaire.',
        VEHICLE_HISTORY_DATE_CONFLICT: 'Cette date modifierait une période déjà utilisée par des cours. L’historique doit être conservé : choisis une date compatible avec les cours existants.',
        VEHICLE_HAS_HISTORY: 'Ce véhicule possède déjà un historique. Sa boîte de vitesses et sa date de mise en service ne peuvent plus être modifiées.',
        INVALID_VEHICLE_DATE: 'Renseigne une date de mise en service ou de retrait valide.',
        INVALID_VEHICLE_COST_DATE: 'À la création, la date des coûts doit être celle de la mise en service. Pour une nouvelle période, choisis aujourd’hui ou une date future, à partir de la mise en service.',
        INVALID_VEHICLE_NAME: 'Le nom doit contenir de 1 à 120 caractères, sans chevrons ni caractères de contrôle.',
        INVALID_VEHICLE_REGISTRATION: 'L’immatriculation doit contenir de 2 à 24 caractères : lettres, chiffres, espaces ou tirets uniquement.',
        INVALID_VEHICLE_TRANSMISSION: 'Choisis une boîte manuelle ou automatique. La transmission d’un véhicule possédant un historique ne peut plus être modifiée.',
        VEHICLE_COST_SETTINGS_REQUIRED: 'Renseigne chaque coût, même s’il est égal à 0, ainsi que la capacité quotidienne.',
        INVALID_VEHICLE_COST_SETTINGS: 'Les montants doivent être compris entre 0 et 1 000 000 €. La capacité quotidienne doit être supérieure à 0 et ne pas dépasser 24 heures.',
        VEHICLE_REGISTRATION_EXISTS: 'Cette immatriculation est déjà utilisée par un autre véhicule.',
        VEHICLE_NOT_FOUND: 'Ce véhicule n’existe plus dans le registre. Actualise la liste.',
        VEHICLE_REGISTRY_NOT_INSTALLED: 'La gestion des véhicules doit encore être activée dans la base de données. Aucun changement n’a été enregistré.',
        VEHICLE_REGISTRY_MIGRATION_REQUIRED: 'La gestion des véhicules doit encore être activée dans la base de données. Aucun changement n’a été enregistré.',
        INVALID_SERVER_RESPONSE: 'Le serveur a renvoyé une réponse illisible. Vérifie le registre avant de réessayer.'
    };

    function escapeHtml(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
            return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character];
        });
    }

    function parisDate(now) {
        const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now || new Date());
        const value = Object.fromEntries(parts.map(function (part) { return [part.type, part.value]; }));
        return value.year + '-' + value.month + '-' + value.day;
    }

    function validDate(value) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return false;
        const parsed = new Date(value + 'T00:00:00Z');
        return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    }

    function numeric(value) {
        if (value === '' || value == null || typeof value === 'boolean') return null;
        const number = Number(value);
        return Number.isFinite(number) ? number : null;
    }

    function costSummary(cost) {
        if (!cost) return null;
        const values = Object.fromEntries(COST_FIELDS.map(function (field) { return [field, numeric(cost[field])]; }));
        if (Object.values(values).some(function (value) { return value === null || value < 0; })) return null;
        return {
            fixedMonthly: values.monthly_insurance + values.monthly_financing + values.monthly_other_costs,
            hourlyReference: values.hourly_rate,
            energyHourly: values.energy_cost_per_hour,
            dailyCapacity: values.daily_capacity_hours
        };
    }

    function buildPayload(data, editing, includeCosts) {
        const vehicle = {
            name: String(data.name || '').trim(),
            registration: String(data.registration || '').trim().toUpperCase(),
            transmission: data.transmission,
            active_from: data.active_from
        };
        if (!vehicle.name || vehicle.name.length > 120 || /[<>\x00-\x1f]/.test(vehicle.name)) throw new Error('INVALID_VEHICLE_NAME');
        if (vehicle.registration && !/^[A-Z0-9 -]{2,24}$/.test(vehicle.registration)) throw new Error('INVALID_VEHICLE_REGISTRATION');
        if (!['manual', 'auto'].includes(vehicle.transmission)) throw new Error('Choisis une boîte manuelle ou automatique.');
        if (!validDate(vehicle.active_from)) throw new Error('Renseigne une date de mise en service valide.');
        const payload = { vehicle: vehicle };
        if (editing) payload.id = String(data.id);
        if (!editing && data.request_id) payload.request_id = String(data.request_id);
        if (includeCosts) {
            if (!validDate(data.effective_date)) throw new Error('Renseigne une date d’effet des coûts valide.');
            if (data.effective_date < vehicle.active_from) throw new Error('Les coûts ne peuvent pas prendre effet avant la mise en service.');
            if (!editing && data.effective_date !== vehicle.active_from) throw new Error('À la création, la date d’effet des coûts doit être identique à la mise en service.');
            if (editing && data.effective_date < parisDate()) throw new Error('Une nouvelle période de coûts doit commencer aujourd’hui ou à une date future. Les anciennes valeurs sont conservées.');
            const cost = { effective_date: data.effective_date };
            COST_FIELDS.forEach(function (field) {
                const value = numeric(data[field]);
                if (value === null || value < 0 || value > 1000000) throw new Error('Renseigne chaque montant entre 0 et 1 000 000 € ; indique 0 lorsqu’il n’y a aucun coût.');
                cost[field] = value;
            });
            if (cost.daily_capacity_hours <= 0 || cost.daily_capacity_hours > 24) throw new Error('La capacité quotidienne doit être supérieure à 0 et ne pas dépasser 24 heures.');
            payload.cost_settings = cost;
        }
        return payload;
    }

    function friendlyError(error) {
        if (errors[error && error.message]) return errors[error.message];
        if (error && (error.name === 'TypeError' || error.message === 'Failed to fetch')) return 'Connexion interrompue : vérifie la liste avec « Actualiser » avant de réessayer. Tes saisies sont conservées.';
        const code = String(error && error.message || '');
        if (code.includes('REGISTRATION') || code.includes('DUPLICATE_PLATE')) return 'Cette immatriculation est déjà utilisée par un autre véhicule.';
        if (code.includes('MIGRATION') || code.includes('NOT_INSTALLED') || code.includes('REGISTRY_UNAVAILABLE')) return 'La gestion des véhicules est indisponible. Vérifie l’activation de sa migration dans la base de données ; tes saisies sont conservées.';
        if (/^[A-Z_]+$/.test(code)) return 'L’enregistrement a échoué. Vérifie les informations et la disponibilité du registre ; tes saisies sont conservées.';
        return code || 'L’enregistrement a échoué. Tes saisies sont conservées.';
    }

    function interactivePreviewUrl(win, error) {
        const hostname = String(win && win.location && win.location.hostname || '').toLowerCase();
        return error && error.message === 'LOCAL_SCHEDULE_PREVIEW_READ_ONLY' && ['localhost', '127.0.0.1'].includes(hostname)
            ? 'http://localhost:8895/admin-vehicules.html' : null;
    }

    function dateLabel(date) {
        if (!validDate(date)) return 'à renseigner';
        return date.slice(8, 10) + '/' + date.slice(5, 7) + '/' + date.slice(0, 4);
    }

    function unknownHistoricalDate(date) {
        return date === '1900-01-01';
    }

    function displayCost(vehicle, today) {
        if (vehicle.current_cost_settings) return { value: vehicle.current_cost_settings, planned: false };
        const upcoming = (Array.isArray(vehicle.cost_settings) ? vehicle.cost_settings : []).filter(function (cost) { return validDate(cost.effective_date) && cost.effective_date > (today || parisDate()); }).sort(function (a, b) { return a.effective_date.localeCompare(b.effective_date); });
        return { value: upcoming[0] || null, planned: Boolean(upcoming.length) };
    }

    function isArchived(vehicle, today) {
        return Boolean(vehicle.retired_on ? vehicle.retired_on <= (today || parisDate()) : vehicle.is_active === false);
    }

    function cardHtml(vehicle) {
        const today = parisDate();
        const archived = isArchived(vehicle, today);
        const planned = !archived && vehicle.active_from > today;
        const displayed = displayCost(vehicle);
        const current = displayed.value;
        const summary = costSummary(current);
        const history = Array.isArray(vehicle.cost_settings) ? vehicle.cost_settings : [];
        const esc = escapeHtml;
        const serviceDate = unknownHistoricalDate(vehicle.active_from) ? 'Date de mise en service à renseigner'
            : (planned ? 'Mise en service prévue : ' : 'Mise en service : ') + dateLabel(vehicle.active_from);
        const costDate = current && unknownHistoricalDate(current.effective_date) ? 'Date d’effet des coûts à renseigner.'
            : (displayed.planned ? 'Coûts planifiés à partir du ' : 'Coûts en vigueur depuis le ') + dateLabel(current && current.effective_date) + '.';
        const legacyNote = current && current.cost_source === 'legacy-settings' ? '<p class="message warning">Valeurs reprises de l’ancien calcul : hypothèses à confirmer dans une nouvelle période de coûts.</p>' : '';
        const costHtml = (summary
            ? '<dl><dt>Coûts fixes mensuels</dt><dd>' + moneyFormatter.format(summary.fixedMonthly) + '</dd><dt>Énergie par heure</dt><dd>' + moneyFormatter.format(summary.energyHourly) + '</dd><dt>Valeur de production / h</dt><dd>' + moneyFormatter.format(summary.hourlyReference) + '</dd><dt>Capacité quotidienne</dt><dd>' + numberFormatter.format(summary.dailyCapacity) + ' h</dd></dl><p class="dates">' + esc(costDate) + '</p>'
            : '<p class="message warning">Coûts à renseigner : la rentabilité ne peut pas être calculée correctement pour ce véhicule.</p>') + legacyNote;
        const historyHtml = history.length ? '<details><summary>Historique des coûts (' + history.length + ')</summary><ul class="cost-history">' + history.slice().sort(function (a, b) { return String(b.effective_date).localeCompare(String(a.effective_date)); }).map(function (cost) {
            const entry = costSummary(cost);
            const periodDate = unknownHistoricalDate(cost.effective_date) ? 'Date d’effet à renseigner' : 'À partir du ' + dateLabel(cost.effective_date);
            return '<li><strong>' + esc(periodDate) + '</strong><br>' + (entry ? 'Coûts fixes : ' + moneyFormatter.format(entry.fixedMonthly) + ' / mois. Énergie : ' + moneyFormatter.format(entry.energyHourly) + ' / h. Production : ' + moneyFormatter.format(entry.hourlyReference) + ' / h. Capacité : ' + numberFormatter.format(entry.dailyCapacity) + ' h / jour.' : 'Informations incomplètes.') + (cost.cost_source === 'legacy-settings' ? '<br>Hypothèses de l’ancien calcul à confirmer.' : '') + '</li>';
        }).join('') + '</ul></details>' : '';
        return '<article class="vehicle-card' + (archived ? ' is-archived' : '') + '"><div class="card-heading"><h3>' + esc(vehicle.name) + '</h3><span class="badge ' + (archived ? 'archived' : vehicle.transmission === 'manual' ? 'manual' : '') + '">' + (archived ? 'Retiré' : planned ? 'Planifié' : vehicle.transmission === 'auto' ? 'BA' : 'BM') + '</span></div><p class="registration">' + (vehicle.registration ? esc(vehicle.registration) : 'Immatriculation non renseignée') + '</p><p class="dates">' + esc(serviceDate) + (vehicle.retired_on ? (archived ? '<br>Retrait : ' : '<br>Retrait prévu : ') + esc(dateLabel(vehicle.retired_on)) : '') + '</p>' + costHtml + historyHtml + (archived ? '<p class="historical-note">Historique conservé pour les calculs des périodes passées.</p>' : '<div class="card-actions"><button class="btn-secondary" type="button" data-action="edit" data-id="' + esc(vehicle.id) + '">Modifier</button><button class="btn-danger" type="button" data-action="archive" data-id="' + esc(vehicle.id) + '">Retirer</button></div>') + '</article>';
    }

    async function request(win, method, body) {
        const token = win.authSession && win.authSession.getToken && win.authSession.getToken();
        if (!token) {
            win.location.href = 'connexion.html?redirect=admin-vehicules.html';
            throw new Error('AUTH_REQUIRED');
        }
        const response = await win.fetch('/.netlify/functions/admin-vehicles', {
            method: method,
            cache: 'no-store',
            headers: { Authorization: 'Bearer ' + token, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            ...(body ? { body: JSON.stringify(body) } : {})
        });
        const result = await response.json().catch(function () { throw new Error('INVALID_SERVER_RESPONSE'); });
        if (!response.ok || !result.ok) {
            const error = new Error(result.error || 'ADMIN_VEHICLES_FAILED');
            error.status = response.status;
            throw error;
        }
        return result;
    }

    function mount(win) {
        const document = win.document;
        const byId = function (id) { return document.getElementById(id); };
        if (!byId('vehicleForm')) return null;
        const state = { vehicles: [], editing: false, mutating: false, loading: false, loaded: false, readOnly: false, archiving: null };
        const form = byId('vehicleForm');
        function message(id, text, kind) {
            const element = byId(id);
            element.textContent = text || '';
            element.hidden = !text;
            element.className = 'message' + (kind ? ' ' + kind : '');
            delete element.dataset.errorCode;
        }
        function busy(value) {
            state.mutating = value;
            document.querySelectorAll('#vehicleForm button, #archiveForm button, #vehiclesGrid button, #addVehicle, #cancelEditor').forEach(function (button) { button.disabled = value; });
            byId('saveVehicle').disabled = value || state.readOnly;
            byId('confirmArchive').disabled = value || state.readOnly;
            byId('saveVehicle').textContent = value ? 'Enregistrement…' : state.readOnly ? 'Aperçu en lecture seule' : 'Enregistrer le véhicule';
        }
        function reportError(id, error) {
            if (error && error.message === 'LOCAL_SCHEDULE_PREVIEW_READ_ONLY') {
                state.readOnly = true;
                busy(state.mutating);
            }
            message(id, friendlyError(error), 'error');
            byId(id).dataset.errorCode = String(error && error.message || '');
            const previewUrl = interactivePreviewUrl(win, error);
            if (previewUrl) {
                const link = document.createElement('a');
                link.href = previewUrl;
                link.textContent = 'Ouvrir l’aperçu interactif (données fictives)';
                byId(id).appendChild(document.createTextNode(' '));
                byId(id).appendChild(link);
            }
        }
        function render() {
            const filtered = state.vehicles.filter(function (vehicle) { return byId('showArchived').checked || !isArchived(vehicle); });
            byId('vehiclesGrid').innerHTML = filtered.map(cardHtml).join('');
            byId('emptyVehicles').hidden = !state.loaded || filtered.length !== 0;
        }
        async function load(preserveMessage) {
            if (state.loading) return false;
            state.loading = true;
            byId('loadingVehicles').hidden = false;
            byId('refreshVehicles').disabled = true;
            if (!preserveMessage) message('pageMessage', '');
            try {
                const result = await request(win, 'GET');
                if (!Array.isArray(result.vehicles)) throw new Error('INVALID_SERVER_RESPONSE');
                state.vehicles = result.vehicles;
                state.loaded = true;
                state.readOnly = false;
                ['formMessage', 'archiveMessage'].forEach(function (id) {
                    if (byId(id).dataset.errorCode === 'LOCAL_SCHEDULE_PREVIEW_READ_ONLY') message(id, '');
                });
                busy(state.mutating);
                render();
                return true;
            } catch (error) {
                reportError('pageMessage', error);
                return false;
            } finally {
                state.loading = false;
                byId('loadingVehicles').hidden = true;
                byId('refreshVehicles').disabled = false;
            }
        }
        function setCostVisibility() {
            const include = !state.editing || byId('changeCosts').checked;
            byId('costFields').hidden = !include;
            byId('costFields').disabled = !include;
        }
        function updatePreview() {
            const fields = ['monthly_insurance', 'monthly_financing', 'monthly_other_costs'];
            const values = fields.map(function (name) { return numeric(form.elements.namedItem(name).value); });
            byId('costPreview').textContent = values.every(function (number) { return number !== null && number >= 0; })
                ? 'Total des coûts fixes : ' + moneyFormatter.format(values.reduce(function (total, number) { return total + number; }, 0)) + ' par mois, hors énergie et rémunération des moniteurs.'
                : 'Les coûts fixes seront calculés à partir des montants renseignés.';
        }
        function openEditor(vehicle) {
            if (state.mutating) return;
            let requestId = '';
            if (!vehicle) {
                try { requestId = win.crypto.randomUUID(); }
                catch (error) { message('pageMessage', 'Impossible de préparer une création sécurisée. Recharge la page dans un navigateur récent avant d’ajouter un véhicule.', 'error'); return; }
            }
            form.reset();
            state.editing = Boolean(vehicle);
            byId('vehicleId').value = vehicle ? vehicle.id : '';
            byId('vehicleRequestId').value = requestId;
            ['name', 'registration', 'transmission', 'active_from'].forEach(function (field) { form.elements.namedItem(field).value = vehicle ? (vehicle[field] || '') : ''; });
            byId('editorTitle').textContent = vehicle ? 'Modifier le véhicule' : 'Ajouter un véhicule';
            byId('changeCostsChoice').hidden = !vehicle;
            byId('changeCosts').checked = false;
            const cost = vehicle && displayCost(vehicle).value;
            COST_FIELDS.forEach(function (field) { form.elements.namedItem(field).value = cost && cost[field] != null ? cost[field] : (field === 'daily_capacity_hours' ? '12' : ''); });
            byId('costEffectiveDate').value = vehicle ? parisDate() : '';
            byId('costEffectiveDate').min = vehicle ? (vehicle.active_from > parisDate() ? vehicle.active_from : parisDate()) : '';
            byId('costEffectiveDate').readOnly = !vehicle;
            byId('effectiveDateHelp').textContent = vehicle ? 'Les anciennes périodes restent conservées. Choisis la date à partir de laquelle ces coûts s’appliquent.' : 'À la création, elle correspond à la mise en service.';
            setCostVisibility();
            updatePreview();
            message('formMessage', '');
            if (state.readOnly) reportError('formMessage', new Error('LOCAL_SCHEDULE_PREVIEW_READ_ONLY'));
            byId('vehicleEditor').hidden = false;
            byId('editorTitle').focus();
        }
        function closeEditor() {
            if (state.mutating) return;
            byId('vehicleEditor').hidden = true;
            byId('addVehicle').focus();
        }
        byId('addVehicle').addEventListener('click', function () { openEditor(null); });
        byId('cancelEditor').addEventListener('click', closeEditor);
        byId('cancelForm').addEventListener('click', closeEditor);
        byId('changeCosts').addEventListener('change', setCostVisibility);
        byId('vehicleActiveFrom').addEventListener('input', function () { if (!state.editing) { byId('costEffectiveDate').value = this.value; byId('costEffectiveDate').min = this.value; } });
        form.addEventListener('input', updatePreview);
        byId('showArchived').addEventListener('change', render);
        byId('refreshVehicles').addEventListener('click', function () { load(); });
        form.addEventListener('submit', async function (event) {
            event.preventDefault();
            if (state.mutating || state.readOnly || !form.reportValidity()) return;
            message('formMessage', '');
            let payload;
            try {
                payload = buildPayload(Object.fromEntries(new win.FormData(form).entries()), state.editing, !state.editing || byId('changeCosts').checked);
                if (!state.editing && !payload.request_id) throw new Error('Actualise la liste puis ouvre un nouveau formulaire avant de créer le véhicule.');
            }
            catch (error) { message('formMessage', friendlyError(error), 'error'); return; }
            busy(true);
            try {
                await request(win, state.editing ? 'PUT' : 'POST', payload);
                byId('vehicleRequestId').value = '';
                byId('vehicleEditor').hidden = true;
                const refreshed = await load(true);
                message('pageMessage', refreshed ? 'Véhicule enregistré. Ses informations sont prises en compte dans les calculs.' : 'Le véhicule a été enregistré, mais la liste n’a pas pu être actualisée. Utilise « Actualiser » pour vérifier le résultat.', refreshed ? '' : 'warning');
            } catch (error) { reportError('formMessage', error); }
            finally { busy(false); }
        });
        byId('vehiclesGrid').addEventListener('click', async function (event) {
            const button = event.target.closest('button[data-action]');
            if (!button || state.mutating) return;
            const vehicle = state.vehicles.find(function (candidate) { return String(candidate.id) === button.dataset.id; });
            if (!vehicle) return;
            if (button.dataset.action === 'edit') { openEditor(vehicle); return; }
            if (button.dataset.action === 'archive') {
                if (state.readOnly) { reportError('pageMessage', new Error('LOCAL_SCHEDULE_PREVIEW_READ_ONLY')); return; }
                state.archiving = vehicle;
                byId('archiveName').textContent = vehicle.name;
                byId('retiredOn').value = parisDate();
                byId('retiredOn').min = vehicle.active_from || '';
                message('archiveMessage', '');
                byId('archiveDialog').showModal();
                return;
            }
        });
        byId('cancelArchive').addEventListener('click', function () { if (!state.mutating) byId('archiveDialog').close(); });
        byId('archiveDialog').addEventListener('cancel', function (event) { if (state.mutating) event.preventDefault(); });
        byId('archiveForm').addEventListener('submit', async function (event) {
            event.preventDefault();
            if (state.mutating || state.readOnly || !state.archiving || !this.reportValidity()) return;
            const retiredOn = byId('retiredOn').value;
            if (!validDate(retiredOn)) { message('archiveMessage', 'Renseigne une date de retrait valide.', 'error'); return; }
            busy(true);
            message('archiveMessage', '');
            try {
                await request(win, 'DELETE', { id: state.archiving.id, retired_on: retiredOn });
                byId('archiveDialog').close();
                const refreshed = await load(true);
                message('pageMessage', refreshed ? 'Véhicule retiré. Son historique est conservé.' : 'Le retrait a été enregistré. Actualise pour vérifier la liste.', refreshed ? '' : 'warning');
            } catch (error) { reportError('archiveMessage', error); }
            finally { busy(false); }
        });
        load();
        return { state: state, load: load, openEditor: openEditor };
    }

    return { COST_FIELDS: COST_FIELDS, escapeHtml: escapeHtml, parisDate: parisDate, validDate: validDate, numeric: numeric, costSummary: costSummary, buildPayload: buildPayload, friendlyError: friendlyError, interactivePreviewUrl: interactivePreviewUrl, displayCost: displayCost, isArchived: isArchived, cardHtml: cardHtml, request: request, mount: mount };
});
