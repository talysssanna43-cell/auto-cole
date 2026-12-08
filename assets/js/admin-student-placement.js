(function () {
    const groups = ['Moins de 25 %', '25–49 %', '50–74 %', '75–99 %'];
    const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
    let sequence = 0;
    let students = [];
    let activeGroup = 0;
    let dataToken = '';
    let inFlight = null;
    let refreshQueued = false;
    let updateTimer = null;
    let pollingTimer = null;
    const token = () => window.authSession?.getToken?.() || '';
    const element = (tag, className, text) => {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    };
    const amount = value => number.format(Math.max(0, Number(value) || 0));
    const units = (student, value) => `${amount(value)} ${student.unit === 'hours' ? 'h' : 'cours'}`;

    function bind() {
        const button = document.getElementById('studentPlacementDetailsButton');
        const panel = document.getElementById('studentPlacementDetails');
        if (!button || !panel) return;

        function close() {
            sequence++;
            stopUpdates();
            inFlight = null;
            refreshQueued = false;
            students = [];
            dataToken = '';
            panel.hidden = true;
            panel.replaceChildren();
            panel.removeAttribute('aria-busy');
            button.textContent = 'Détails';
            button.setAttribute('aria-expanded', 'false');
        }

        function stopUpdates() {
            clearTimeout(updateTimer);
            clearInterval(pollingTimer);
            updateTimer = null;
            pollingTimer = null;
        }

        function startUpdates() {
            if (pollingTimer || document.hidden || panel.hidden || !token()) return;
            // App sessions authenticate Netlify reads. The Supabase browser
            // client is anonymous, so never subscribe it to private records.
            pollingTimer = setInterval(() => load(true), 5000);
        }

        function scheduleUpdate() {
            if (panel.hidden || document.hidden || !current()) return;
            if (updateTimer) return;
            updateTimer = setTimeout(() => {
                updateTimer = null;
                load(true);
            }, 100);
        }

        function current() {
            if (!dataToken || token() !== dataToken) {
                close();
                return false;
            }
            return !panel.hidden;
        }

        function renderGroup() {
            if (!current()) return;
            panel.querySelectorAll('[data-placement-group]').forEach(tab => {
                tab.setAttribute('aria-pressed', String(Number(tab.dataset.placementGroup) === activeGroup));
            });
            const list = panel.querySelector('.placement-students');
            list.replaceChildren();
            const selected = students.filter(student => student.group === activeGroup);
            if (!selected.length) {
                list.append(element('p', 'placement-empty', 'Aucun élève dans ce groupe.'));
                return;
            }
            selected.forEach(student => {
                const row = element('article', 'placement-student');
                const identity = element('div', 'placement-identity');
                const name = [student.prenom, student.nom].filter(Boolean).join(' ').trim() || student.email;
                const profile = element('button', 'placement-name', name);
                profile.type = 'button';
                profile.addEventListener('click', () => {
                    if (current()) window.selectStudent?.(student);
                });
                identity.append(profile);
                if (student.pack_label || student.forfait) identity.append(element('p', 'placement-pack', student.pack_label || student.forfait));
                if (student.telephone) {
                    const phone = element('a', 'placement-phone', student.telephone);
                    phone.href = 'tel:' + String(student.telephone).replace(/[^\d+]/g, '');
                    identity.append(phone);
                } else {
                    identity.append(element('span', 'placement-no-phone', 'Téléphone non renseigné'));
                }
                const balance = element('div', 'placement-balance');
                balance.append(element('strong', 'placement-remaining', `${units(student, student.unplaced_units)} à placer`));
                balance.append(element('span', 'placement-progress-label', `${amount(student.placed_units)} sur ${units(student, student.total_units)} ${student.unit === 'hours' ? 'placées' : 'placés'}`));
                const progress = element('progress', 'placement-progress');
                progress.max = Math.max(1, Number(student.total_units) || 1);
                progress.value = Math.min(progress.max, Math.max(0, Number(student.placed_units) || 0));
                progress.setAttribute('aria-label', 'Cours effectués ou réservés pour ' + name);
                balance.append(progress);
                row.append(identity, balance);
                list.append(row);
            });
        }

        function render(payload) {
            // An unchanged poll must not move keyboard focus or rebuild a list
            // the admin is reading. Only replace the content when it changes.
            const signature = JSON.stringify({ items: students, review_count: payload.review_count || 0 });
            if (panel.dataset.placementSnapshot === signature && panel.querySelector('.placement-groups')) return;
            panel.dataset.placementSnapshot = signature;
            panel.replaceChildren();
            const heading = element('div', 'placement-heading');
            heading.append(element('h3', '', 'Cours à placer'));
            heading.append(element('span', 'placement-cohort', 'Packs depuis octobre 2026'));
            panel.append(heading);
            if (Number(payload.review_count) > 0) {
                panel.append(element('p', 'placement-review', `${payload.review_count} dossier${payload.review_count > 1 ? 's' : ''} avec un relevé incomplet à vérifier.`));
            }
            if (!students.length) {
                panel.append(element('p', 'placement-empty', Number(payload.review_count) > 0
                    ? 'Aucun cours à placer dans les dossiers vérifiés.' : 'Tous les cours disponibles sont placés.'));
                return;
            }
            const controls = element('div', 'placement-groups');
            controls.setAttribute('aria-label', 'Cours du pack déjà effectués ou réservés');
            panel.append(element('p', 'placement-group-label', 'Cours placés'));
            groups.forEach((label, index) => {
                const tab = element('button', 'placement-group');
                tab.type = 'button';
                tab.dataset.placementGroup = index;
                const count = students.filter(student => student.group === index).length;
                tab.append(element('strong', 'placement-percent', label), element('span', 'placement-group-count', `${count} élève${count > 1 ? 's' : ''}`));
                tab.addEventListener('click', () => { activeGroup = index; renderGroup(); });
                controls.append(tab);
            });
            panel.append(controls, element('div', 'placement-students'));
            renderGroup();
        }

        function load(background = false) {
            if (background && (panel.hidden || document.hidden || !current())) return Promise.resolve();
            if (inFlight) {
                refreshQueued = true;
                return inFlight;
            }
            const request = ++sequence;
            const session = token();
            if (!background) {
                students = [];
                dataToken = session;
                panel.hidden = false;
                delete panel.dataset.placementSnapshot;
                button.textContent = 'Masquer';
                button.setAttribute('aria-expanded', 'true');
                panel.replaceChildren(element('p', 'placement-empty', 'Chargement des cours à placer…'));
            }
            if (!session) {
                panel.replaceChildren(element('p', 'placement-empty', 'Connecte-toi à ton compte admin pour consulter les élèves.'));
                return Promise.resolve();
            }
            startUpdates();
            panel.setAttribute('aria-busy', 'true');
            const pending = (async () => {
            try {
                const response = await fetch('/.netlify/functions/admin-student-placement', {
                    headers: { Authorization: 'Bearer ' + session }, cache: 'no-store'
                });
                if ([401, 403].includes(response.status)) throw Object.assign(new Error('AUTH_REQUIRED'), { authFailed: true });
                const payload = await response.json();
                if (request !== sequence || panel.hidden) return;
                if (token() !== session) { close(); return; }
                if (!response.ok || !payload.ok || !Array.isArray(payload.items)) throw new Error('PLACEMENT_UNAVAILABLE');
                students = payload.items.filter(student => Number(student.unplaced_units) > 0 && [0, 1, 2, 3].includes(student.group)
                    && !/^(?:heures?-conduite|code)(?:$|-)/i.test(student.forfait || ''));
                if (!background && !students.some(student => student.group === activeGroup)) {
                    activeGroup = students[0]?.group || 0;
                }
                panel.querySelector('.placement-refresh-error')?.remove();
                render(payload);
            } catch (error) {
                if (request !== sequence || panel.hidden) return;
                if (token() !== session) { close(); return; }
                if (responseAuthFailed(error)) { close(); return; }
                if (background && panel.querySelector('.placement-groups')) {
                    let notice = panel.querySelector('.placement-refresh-error');
                    if (!notice) { notice = element('p', 'placement-refresh-error'); panel.append(notice); }
                    notice.textContent = 'Actualisation indisponible. Nouvelle tentative automatique…';
                    return;
                }
                const message = element('p', 'placement-empty', 'Impossible de charger les cours à placer. Réessaie.');
                panel.replaceChildren(message);
                delete panel.dataset.placementSnapshot;
                const retry = element('button', 'placement-refresh', 'Réessayer');
                retry.type = 'button';
                retry.addEventListener('click', () => load());
                panel.append(retry);
            } finally {
                if (request === sequence) {
                    panel.removeAttribute('aria-busy');
                    if (inFlight === pending) inFlight = null;
                    if (refreshQueued) {
                        refreshQueued = false;
                        if (!panel.hidden && !document.hidden) load(true);
                    }
                }
            }
            })();
            inFlight = pending;
            return pending;
        }

        function responseAuthFailed(error) { return error?.authFailed === true; }

        button.addEventListener('click', () => panel.hidden ? load() : close());
        window.addEventListener('auth-session-ready', close);
        window.addEventListener('admin-planning-data-changed', scheduleUpdate);
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) stopUpdates();
            else if (!panel.hidden && current()) { startUpdates(); load(true); }
        });
        window.addEventListener('pagehide', close);
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind);
    else bind();
})();
