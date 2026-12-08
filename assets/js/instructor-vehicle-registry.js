(function (root, factory) {
    'use strict';
    const api = factory();
    if (typeof module === 'object' && module.exports) module.exports = api;
    if (root) root.InstructorVehicleRegistry = api;
})(typeof window === 'undefined' ? null : window, function () {
    'use strict';
    function escapeHtml(value) {
        return String(value == null ? '' : value).replace(/[&<>"']/g, function (character) {
            return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character];
        });
    }
    function parisDate(now) {
        const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now || new Date());
        const values = Object.fromEntries(parts.map(function (part) { return [part.type, part.value]; }));
        return values.year + '-' + values.month + '-' + values.day;
    }
    function isAvailable(vehicle, date) {
        const today = date || parisDate();
        return Boolean(vehicle && (!vehicle.active_from || today >= vehicle.active_from) && (!vehicle.retired_on || today < vehicle.retired_on) && (vehicle.is_active !== false || Boolean(vehicle.retired_on)));
    }
    function serviceLabel(vehicle, today) {
        const date = today || parisDate();
        if (vehicle.retired_on && date >= vehicle.retired_on) return ' (retiré)';
        if (vehicle.is_active === false && !vehicle.retired_on) return ' (inactif)';
        if (vehicle.active_from && date < vehicle.active_from) return ' (mise en service prévue le ' + vehicle.active_from.split('-').reverse().join('/') + ')';
        if (vehicle.retired_on) return ' (retrait prévu le ' + vehicle.retired_on.split('-').reverse().join('/') + ')';
        return '';
    }
    function create(win) {
        const state = { vehicles: [], loading: null };
        const select = function () { return win.document.getElementById('preferredAutomaticVehicle'); };
        const status = function (text) {
            const element = win.document.getElementById('automaticVehicleRegistryStatus');
            if (element) element.textContent = text;
        };
        function label(id) {
            if (!id) return '';
            const vehicle = state.vehicles.find(function (item) { return String(item.id) === String(id); });
            return vehicle ? String(vehicle.name || vehicle.id) + serviceLabel(vehicle) : 'Véhicule enregistré : ' + id;
        }
        function render(selected, preserveStored) {
            const input = select();
            if (!input) return;
            const value = String(selected || '');
            input.replaceChildren();
            const empty = win.document.createElement('option');
            empty.value = '';
            empty.textContent = 'Choisir lors de la réservation';
            input.appendChild(empty);
            state.vehicles.filter(function (vehicle) { return vehicle.transmission === 'auto' && isAvailable(vehicle); }).forEach(function (vehicle) {
                const option = win.document.createElement('option');
                option.value = vehicle.id;
                option.textContent = String(vehicle.name || vehicle.id) + serviceLabel(vehicle);
                input.appendChild(option);
            });
            const hasOption = Array.from(input.options).some(function (option) { return option.value === value; });
            if (value && preserveStored && !hasOption) {
                const saved = win.document.createElement('option');
                saved.value = value;
                saved.textContent = label(value) + ' — choix conservé';
                saved.disabled = true;
                input.appendChild(saved);
            }
            input.value = hasOption || preserveStored ? value : '';
        }
        async function load() {
            if (state.loading) return state.loading;
            state.loading = (async function () {
                await Promise.resolve();
                const input = select();
                const selected = input ? input.value : '';
                try {
                    const token = win.authSession && win.authSession.getToken && win.authSession.getToken();
                    if (!token) throw new Error('AUTH_REQUIRED');
                    const response = await win.fetch('/.netlify/functions/admin-planning-data?type=vehicles', { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' });
                    const result = await response.json();
                    if (!response.ok || result.ok === false || !Array.isArray(result.vehicles)) throw new Error(result.error || 'VEHICLE_REGISTRY_UNAVAILABLE');
                    state.vehicles = result.vehicles;
                    // Preserve a value changed while the registry request was running.
                    render(input ? input.value : selected, true);
                    const active = state.vehicles.some(function (vehicle) { return vehicle.transmission === 'auto' && isAvailable(vehicle); });
                    status(active ? '' : 'Aucune voiture automatique active. Ajoute un véhicule dans la page Véhicules.');
                    return true;
                } catch (error) {
                    status('Impossible de charger les véhicules. Le choix enregistré est conservé ; vérifie le registre avant de le modifier.');
                    return false;
                } finally {
                    state.loading = null;
                }
            })();
            return state.loading;
        }
        return { state: state, load: load, render: render, label: label };
    }
    return { create: create, escapeHtml: escapeHtml, parisDate: parisDate, isAvailable: isAvailable, serviceLabel: serviceLabel };
});
