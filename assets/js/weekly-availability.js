(function () {
    const days = ['lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'];
    const time = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
    async function request(method = 'GET', body) {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('Connecte-toi pour modifier tes disponibilités.');
        const response = await fetch('/.netlify/functions/student-availability', {
            method, cache: 'no-store', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
            ...(body ? { body: JSON.stringify(body) } : {})
        });
        const result = await response.json();
        if (!response.ok || !result.ok) throw new Error(result.error === 'EXAM_ALREADY_PASSED'
            ? 'Ton permis est obtenu : les disponibilités sont désactivées.'
            : result.error === 'AVAILABILITY_CHANGED' ? 'Les disponibilités ont changé. Recharge la page avant de réessayer.'
                : 'Impossible d’enregistrer les disponibilités. Réessaie.');
        return result;
    }
    async function mount(host) {
        host.textContent = 'Chargement des disponibilités…';
        let result;
        try { result = await request(); } catch (error) { host.textContent = error.message; return; }
        if (result.passed) {
            host.textContent = 'Félicitations pour ton permis ! Tes disponibilités de conduite sont désactivées.';
            return;
        }
        const schedules = result.availability?.weekly_slots || {};
        const drafts = structuredClone(schedules);
        const step = result.lesson_unit_minutes === 45 ? 45 : 120;
        const first = new Date(`${result.current_week}T12:00:00Z`);
        const weeks = Array.from({ length: 12 }, (_, index) => {
            const start = new Date(first.getTime() + index * 7 * 86400000);
            const end = new Date(start.getTime() + 5 * 86400000);
            const format = (date) => date.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', day: 'numeric', month: 'long', year: 'numeric' });
            return { key: start.toISOString().slice(0, 10), label: `Du ${format(start)} au ${format(end)}` };
        });
        host.innerHTML = '<label style="display:block;margin:12px 0;font-weight:600">Semaine <select aria-label="Semaine de disponibilité" style="display:block;max-width:100%;padding:10px;margin-top:8px"></select></label><p class="wa-notice"></p><div class="wa-days"></div><div style="display:flex;flex-wrap:wrap;gap:12px;margin-top:16px"><button type="button" class="sp-button primary wa-save">Enregistrer cette semaine</button><button type="button" class="sp-button secondary wa-clear">Aucune disponibilité cette semaine</button></div><p class="wa-feedback" role="status" style="margin-top:12px"></p>';
        const select = host.querySelector('select');
        for (const week of weeks) select.add(new Option(week.label, week.key));
        host.querySelector('.wa-notice').textContent = result.availability?.needs_confirmation
            ? 'Tes anciennes disponibilités sans dates doivent être confirmées semaine par semaine.' : '';
        const panel = host.querySelector('.wa-days');
        const feedback = host.querySelector('.wa-feedback');
        function render() {
            panel.replaceChildren();
            const slots = drafts[select.value] || {};
            days.forEach((day, dayIndex) => {
                const date = new Date(`${select.value}T12:00:00Z`);
                date.setUTCDate(date.getUTCDate() + dayIndex);
                const section = document.createElement('details');
                section.style.cssText = 'padding:12px 0;border-bottom:1px solid #e5e7eb';
                section.open = Boolean(slots[day]?.length);
                const title = document.createElement('summary');
                title.textContent = date.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long' });
                const grid = document.createElement('div');
                grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:12px';
                const ranges = step === 45 ? window.BreteuilLessonSchedule.availabilityRanges(select.value)
                    : Array.from({ length: 6 }, (_, index) => ({ start: time(420 + index * 120), end: time(540 + index * 120) }));
                for (const range of ranges) {
                    const value = `${range.start}-${range.end}`;
                    const label = document.createElement('label');
                    label.style.cssText = 'display:flex;align-items:center;gap:8px;padding:6px 0';
                    const checkbox = document.createElement('input');
                    checkbox.type = 'checkbox'; checkbox.value = value; checkbox.dataset.day = day;
                    checkbox.checked = slots[day]?.includes(value) || false;
                    label.append(checkbox, document.createTextNode(value + (range.instructor ? ` (${range.instructor})` : ''))); grid.append(label);
                }
                section.append(title, grid); panel.append(section);
            });
        }
        panel.addEventListener('change', () => {
            const slots = {};
            panel.querySelectorAll('input:checked').forEach((input) => (slots[input.dataset.day] ||= []).push(input.value));
            drafts[select.value] = slots;
            feedback.textContent = 'Modifications non enregistrées pour cette semaine.';
        });
        select.addEventListener('change', () => { render(); feedback.textContent = ''; });
        async function save(clear = false) {
            const week = select.value;
            const slots = clear ? {} : drafts[week] || {};
            const buttons = host.querySelectorAll('button');
            buttons.forEach((button) => { button.disabled = true; }); select.disabled = true;
            try {
                await request('POST', { week_start: week, availability_slots: slots });
                drafts[week] = slots;
                render();
                feedback.textContent = clear ? 'Aucune disponibilité pour cette semaine. Les autres semaines sont conservées.' : 'Disponibilités enregistrées pour cette semaine.';
                host.querySelector('.wa-notice').textContent = '';
            } catch (error) { feedback.textContent = error.message; }
            finally { buttons.forEach((button) => { button.disabled = false; }); select.disabled = false; }
        }
        host.querySelector('.wa-save').addEventListener('click', () => save());
        host.querySelector('.wa-clear').addEventListener('click', () => save(true));
        render();
    }
    function open() {
        let notification = document.getElementById('bookingNotification');
        if (!notification) {
            notification = document.createElement('div');
            notification.id = 'bookingNotification'; notification.className = 'booking-notification';
            const content = document.createElement('div'); content.className = 'notification-content';
            notification.append(content); document.body.append(notification);
        }
        const content = notification?.querySelector('.notification-content');
        if (!content) return;
        notification.removeAttribute('data-reservation-id');
        content.className = 'notification-content sp-availability-dialog';
        content.replaceChildren();
        const close = document.createElement('button');
        close.type = 'button'; close.textContent = 'Fermer'; close.className = 'sp-button secondary';
        close.addEventListener('click', () => window.closeBookingNotification());
        const host = document.createElement('div');
        host.style.cssText = 'max-height:70vh;overflow:auto';
        content.append(close, host); notification.classList.add('show'); mount(host);
    }
    window.weeklyAvailability = { mount, open };
    window.openAvailabilityModal = open;
})();
