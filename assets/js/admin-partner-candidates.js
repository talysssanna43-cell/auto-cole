(() => {
    'use strict';

    const inbox = document.getElementById('profils-a-etudier');
    if (!inbox || document.body.dataset.partnerView !== 'admin') return;

    const byId = id => document.getElementById(id);
    const list = byId('partnerCandidateInboxList');
    const organization = byId('partnerOrganization');
    const alert = byId('partnerCandidateInboxFeedback');
    const dialog = byId('partnerCandidateReviewDialog');
    const detail = byId('partnerCandidateReviewFields');
    const done = byId('partnerCandidateReviewDone');
    const detailAlert = byId('partnerCandidateReviewFeedback');
    const dates = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'medium' });
    const training = { permis: 'Permis B', aac: 'Conduite accompagnée', supervisee: 'Conduite supervisée', code: 'Code de la route' };
    const gearboxes = { auto: 'Boîte automatique', manual: 'Boîte manuelle' };
    const genres = { homme: 'Homme', femme: 'Femme', autre: 'Autre' };
    const demo = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
        && new URLSearchParams(location.search).get('apercu') === '1';
    const sample = [{ id: '35250c4e-2f9f-4200-971e-f1a743540a4f', status: 'pending', submitted_at: new Date().toISOString(),
        organization: { id: '11111111-1111-4111-8111-111111111111', name: 'Organisme Horizon — fictif' },
        profile: { prenom: 'Camille', nom: 'Exemple', email: 'camille@example.test', telephone: '06 00 00 00 00', date_naissance: '2000-09-10',
            lieu_naissance: 'Marseille', adresse: '1 rue Exemple', code_postal: '13006', ville: 'Marseille',
            formation: 'permis', transmission: 'auto', code_obtenu: false, finance_par_organisme: null } }];
    let active = null;
    let read = 0;
    let badgeCount = null;
    let countRequest = null;
    let write = false;
    let sessionToken = null;

    function element(tag, value, className) {
        const node = document.createElement(tag);
        if (value) node.textContent = value;
        if (className) node.className = className;
        return node;
    }

    function report(node, message) {
        node.textContent = message;
        node.hidden = !message;
    }

    function formatDate(value) {
        if (!value) return '';
        const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? value + 'T12:00:00Z' : value);
        return Number.isFinite(+date) ? dates.format(date) : '';
    }

    async function request(filters = {}, body) {
        if (demo) {
            const items = filters.organization_id ? sample.filter(row => row.organization.id === filters.organization_id) : sample;
            if (body) {
                const item = sample.find(row => row.id === body.submission_id);
                item.status = 'processed';
                item.reviewed_at = new Date().toISOString();
                return { ok: true, item };
            }
            return { ok: true, items, pending_count: items.filter(item => item.status === 'pending').length };
        }
        if (!sessionToken || window.authSession?.getToken?.() !== sessionToken) throw Error('AUTH_REQUIRED');
        const query = new URLSearchParams(filters).toString();
        const response = await fetch('/.netlify/functions/partner-candidate-submissions' + (query ? '?' + query : ''), {
            cache: 'no-store', method: body ? 'POST' : 'GET',
            headers: { Authorization: 'Bearer ' + sessionToken, ...(body ? { 'Content-Type': 'application/json' } : {}) },
            ...(body ? { body: JSON.stringify(body) } : {})
        });
        const result = await response.json().catch(() => ({}));
        if (window.authSession?.getToken?.() !== sessionToken) throw Error('AUTH_REQUIRED');
        if (!response.ok || !result.ok) throw Error(result.error || 'SUBMISSION_UNAVAILABLE');
        return result;
    }

    function setBadge(count) {
        const badge = byId('partnerCandidateInboxBadge');
        badgeCount = count;
        badge.hidden = count === 0;
        badge.textContent = String(count);
        const link = byId('partnerCandidateInboxLink');
        if (count) link.setAttribute('aria-label', `Profils reçus, ${count} à étudier`);
        else link.removeAttribute('aria-label');
    }

    function render(result) {
        const pending = result.pending_count;
        byId('partnerCandidateInboxCount').textContent = pending
            ? pending + (pending === 1 ? ' profil à étudier' : ' profils à étudier') : 'Aucun profil à étudier';
        inbox.classList.toggle('pp-inbox-alert', pending > 0);
        if (!organization.value) setBadge(pending);
        const ordered = [...result.items].sort((a, b) => Number(b.status === 'pending') - Number(a.status === 'pending'));
        list.replaceChildren(...ordered.map(row => {
            const card = element('article', null, 'pp-invoice');
            const heading = element('div', null, 'pp-invoice-heading');
            const name = element('div');
            name.append(
                element('strong', [row.profile.prenom, row.profile.nom].filter(Boolean).join(' ')),
                element('small', [row.organization?.name, formatDate(row.submitted_at)].filter(Boolean).join(' · '))
            );
            const pending = row.status === 'pending';
            heading.append(name, element('span', pending ? 'À étudier' : 'Étudié', 'pp-status' + (pending ? ' pending' : '')));
            const open = element('button', pending ? 'Examiner le profil' : 'Voir le profil', 'pp-secondary');
            open.type = 'button';
            open.dataset.candidateSubmission = row.id;
            open.addEventListener('click', () => showProfile(row));
            card.append(heading, element('p', training[row.profile.formation] || 'Formation à préciser'), open);
            return card;
        }));
        if (!ordered.length) list.append(element('p', 'Aucun profil transmis pour cette sélection.', 'pp-empty'));
    }

    async function load() {
        const run = ++read;
        const filter = organization.value ? { organization_id: organization.value } : {};
        try {
            const result = await request(filter);
            if (run !== read) return;
            report(alert, '');
            render(result);
        } catch (error) {
            if (run !== read || error.message === 'AUTH_REQUIRED') return;
            report(alert, error.message === 'CANDIDATE_SUBMISSIONS_MIGRATION_REQUIRED'
                ? 'Les profils reçus seront disponibles après la mise à jour de la base.'
                : 'Les profils reçus sont indisponibles. Utilisez Actualiser pour réessayer.');
        }
    }

    function showProfile(row) {
        active = row;
        report(detailAlert, '');
        const p = row.profile;
        const rep = p.representant || {};
        const yesNo = value => value === true ? 'Oui' : value === false ? 'Non' : '';
        byId('partnerCandidateReviewTitle').textContent = [p.prenom, p.nom].filter(Boolean).join(' ');
        const fields = [
            ['Organisme', row.organization?.name], ['Envoyé le', formatDate(row.submitted_at)],
            ['E-mail', p.email], ['Téléphone', p.telephone], ['Genre', genres[p.genre]], ['Date de naissance', formatDate(p.date_naissance)],
            ['Lieu de naissance', p.lieu_naissance], ['Adresse', [p.adresse, p.code_postal, p.ville].filter(Boolean).join(' ')],
            ['Formation souhaitée', [training[p.formation], gearboxes[p.transmission]].filter(Boolean).join(' · ')],
            ['Code obtenu', yesNo(p.code_obtenu)], ['NEPH', p.neph],
            ['Financement par un organisme', yesNo(p.finance_par_organisme)], ['Financeur', p.organisme_financeur],
            ['Représentant légal', [rep.prenom, rep.nom, rep.lien].filter(Boolean).join(' · ')],
            ['E-mail du représentant', rep.email], ['Téléphone du représentant', rep.telephone],
            ['Adresse du représentant', [rep.adresse, rep.code_postal, rep.ville].filter(Boolean).join(' ')],
            ['Information sur la transmission', p.transmission_requested === true ? 'Demande de transmission indiquée par le partenaire' : ''],
            ['Étudié le', formatDate(row.reviewed_at)]
        ];
        detail.replaceChildren(...fields.filter(([, value]) => value).map(([label, value]) => {
            const item = element('div');
            item.append(element('dt', label), element('dd', value));
            return item;
        }));
        done.hidden = row.status !== 'pending';
        dialog.showModal();
    }

    function refreshCount() {
        if (document.hidden || demo || countRequest) return;
        countRequest = request({ view: 'count' }).then(async result => {
            if (result.pending_count === badgeCount) return;
            setBadge(result.pending_count);
            await load();
        }).catch(() => {}).finally(() => { countRequest = null; });
    }

    done.addEventListener('click', async () => {
        if (write || !active || active.status !== 'pending') return;
        write = done.disabled = true;
        report(detailAlert, '');
        try {
            const result = await request({}, { action: 'review', submission_id: active.id });
            if (result.item?.id !== active.id || result.item.status !== 'processed') throw Error('UNCONFIRMED_REVIEW');
            dialog.close();
            await load();
            if (organization.value) refreshCount();
        } catch {
            report(detailAlert, 'Le traitement du profil n’a pas été confirmé. Réessayez.');
        } finally {
            write = done.disabled = false;
        }
    });

    byId('partnerCandidateReviewClose').addEventListener('click', () => { if (!write) dialog.close(); });
    dialog.addEventListener('cancel', event => { if (write) event.preventDefault(); });
    organization.addEventListener('change', load);
    byId('partnerReload').addEventListener('click', load);
    async function start() {
        if (!demo) {
            const auth = await (window.pageAuthGuard?.requireInitialRole('admin') || window.authSession?.requireRole(['admin']));
            if ((auth?.app_role || auth?.role) !== 'admin') return;
            sessionToken = window.authSession.getToken();
        }
        await load();
        if (!demo) {
            document.addEventListener('visibilitychange', refreshCount);
            setInterval(refreshCount, 30000);
        }
    }
    start().catch(() => {});
})();
