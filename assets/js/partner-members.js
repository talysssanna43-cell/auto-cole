(function () {
    'use strict';

    const $ = id => document.getElementById(id);
    const endpoint = '/.netlify/functions/partner-members';
    const activationPath = '/activation-partenaire.html';
    const demoKey = 'breteuil-partner-members-preview-v1';
    const params = new URLSearchParams(location.search);
    const preview = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) && params.get('apercu') === '1';
    const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
    const errors = {
        AUTH_REQUIRED: 'Votre session a expiré. Reconnectez-vous.',
        FORBIDDEN: 'Vous ne disposez pas des droits nécessaires pour gérer cette équipe.',
        INVALID_PARTNER_MEMBER: 'Vérifiez le prénom, le nom, l’adresse e-mail et le téléphone.',
        EMAIL_ALREADY_USED: 'Cette adresse e-mail est déjà associée à un compte ou à une invitation.',
        PARTNER_INVITATION_INVALID: 'Ce lien a expiré, a déjà été utilisé ou a été annulé. Demandez un nouveau lien.',
        PARTNER_MEMBER_NOT_FOUND: 'Ce collègue n’est plus disponible dans votre équipe.',
        INVALID_PASSWORD: 'Choisissez un mot de passe de 12 à 128 caractères, avec une majuscule, une minuscule et un chiffre.',
        RATE_LIMITED: 'Trop de tentatives. Réessayez dans quelques minutes.',
        PARTNER_MEMBERS_MIGRATION_REQUIRED: 'La gestion de l’équipe est temporairement indisponible.',
        PARTNER_MEMBERS_UNAVAILABLE: 'Le service est temporairement indisponible. Réessayez dans un instant.'
    };
    const statusLabels = {pending: 'Invitation en attente', active: 'Accès actif', revoked: 'Accès retiré'};
    const deadlineFormat = new Intl.DateTimeFormat('fr-FR', {dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Paris'});

    function showMessage(node, text, error = false) {
        node.textContent = text;
        node.hidden = !text;
        node.classList.toggle('pp-error', error);
    }

    function fullName(member) {
        return [member.prenom, member.nom].filter(Boolean).join(' ') || member.email;
    }

    let demoMembers = [
        {id: 'gestionnaire-fictif', kind: 'manager', prenom: 'Camille', nom: 'Exemple',
            email: 'contact@example.test', telephone: '04 00 00 00 00', status: 'active'},
        {id: 'collaborateur-fictif', kind: 'member', prenom: 'Sami', nom: 'Belaïd',
            email: 'sami.belaid@example.test', status: 'active'}
    ];

    function readDemoMembers() {
        try {
            const saved = JSON.parse(window.localStorage.getItem(demoKey));
            if (Array.isArray(saved)) demoMembers = saved;
        } catch { /* The same-tab preview works without storage. */ }
        return demoMembers;
    }

    function demoRequest(body) {
        const members = readDemoMembers();
        const canManage = params.get('profil') !== 'collegue';
        const publicMember = ({token, ...member}) => member;
        if (!body) return {ok: true, can_manage: canManage, members: canManage ? members.map(publicMember) : []};
        if (body.action === 'activate') {
            const member = members.find(row => row.status === 'pending' && row.token === body.token
                && new Date(row.invitation_expires_at).getTime() > Date.now());
            if (!member) throw Error('PARTNER_INVITATION_INVALID');
            member.status = 'active';
            delete member.token;
            demoWrite();
            return {ok: true};
        }
        if (!canManage) throw Error('FORBIDDEN');
        if (body.action === 'invite') {
            const email = body.email.toLowerCase();
            if (members.some(row => row.email === email && row.status !== 'revoked')) throw Error('EMAIL_ALREADY_USED');
            const token = (window.crypto.randomUUID() + window.crypto.randomUUID()).replace(/-/g, '').slice(0, 43);
            const member = {...body, id: window.crypto.randomUUID(), kind: 'member', email, status: 'pending', token,
                invitation_expires_at: new Date(Date.now() + 7 * 86400000).toISOString()};
            delete member.action;
            members.push(member);
            demoWrite();
            return {ok: true, member: publicMember(member), invite_path: activationPath + '#' + token};
        }
        const member = members.find(row => row.kind === 'member' && row.id === body.member_id);
        if (!member) throw Error('PARTNER_MEMBER_NOT_FOUND');
        member.status = 'revoked';
        delete member.token;
        demoWrite();
        return {ok: true, member: publicMember(member)};

        function demoWrite() {
            try { window.localStorage.setItem(demoKey, JSON.stringify(members)); }
            catch { /* Demo state remains available in this tab. */ }
        }
    }

    async function request(body, guest = false) {
        if (preview) return demoRequest(body);
        const token = guest ? '' : window.authSession?.getToken?.();
        if (!guest && !token) throw Error('AUTH_REQUIRED');
        const headers = {};
        if (token) headers.Authorization = 'Bearer ' + token;
        if (body) headers['Content-Type'] = 'application/json';
        const response = await fetch(endpoint, {method: body ? 'POST' : 'GET', headers, cache: 'no-store',
            referrerPolicy: 'no-referrer', ...(body ? {body: JSON.stringify(body)} : {})});
        const result = await response.json();
        if (!guest && window.authSession?.getToken?.() !== token) throw Error('AUTH_REQUIRED');
        if (!response.ok || !result?.ok) throw Error(result?.error || 'PARTNER_MEMBERS_UNAVAILABLE');
        return result;
    }

    function textNode(tag, text, className) {
        const node = document.createElement(tag);
        node.textContent = text;
        if (className) node.className = className;
        return node;
    }

    function deadlineLabel(value) {
        const date = value && new Date(value);
        return date && Number.isFinite(date.getTime()) ? 'Invitation valable jusqu’au ' + deadlineFormat.format(date) + '.' : '';
    }

    function mountTeam(panel) {
        const shortcut = $('partnerMembersShortcut');
        const list = $('partnerMembersList');
        const status = $('partnerMembersStatus');
        const dialog = $('partnerMemberDialog');
        const close = $('partnerMemberClose');
        const form = $('partnerMemberForm');
        const feedback = $('partnerMemberFeedback');
        const submit = form.querySelector('button[type="submit"]');
        const share = $('partnerMemberShare');
        const link = $('partnerMemberLink');
        const previewLink = $('partnerMemberPreviewLink');
        let members = [];
        let sending = false;

        function renderMembers() {
            list.replaceChildren(...members.map(member => {
                const item = textNode('li', '', 'pm-member');
                const identity = textNode('div', '');
                identity.append(textNode('strong', fullName(member)), textNode('small', member.email));
                if (member.telephone) identity.append(textNode('small', member.telephone));
                if (member.status === 'pending' && deadlineLabel(member.invitation_expires_at)) {
                    identity.append(textNode('small', deadlineLabel(member.invitation_expires_at)));
                }
                const label = member.kind === 'manager' ? 'Gestionnaire' : statusLabels[member.status] || 'Statut indisponible';
                item.append(identity, textNode('span', label,
                    'pp-status' + (member.status === 'pending' ? ' pending' : member.status === 'revoked' ? ' pm-revoked' : '')));
                if (member.kind === 'member' && ['active', 'pending'].includes(member.status)) {
                    const action = member.status === 'pending' ? 'Annuler l’invitation' : 'Retirer l’accès';
                    const button = textNode('button', action, 'pp-secondary');
                    button.type = 'button';
                    button.setAttribute('aria-label', action + ' de ' + fullName(member));
                    button.addEventListener('click', () => revokeAccess(member, button));
                    item.append(button);
                }
                return item;
            }));
        }

        function updateMember(member) {
            const index = members.findIndex(row => row.id === member.id);
            if (index < 0) members.push(member);
            else members[index] = member;
            renderMembers();
        }

        async function revokeAccess(member, button) {
            const name = fullName(member);
            const pending = member.status === 'pending';
            const confirmation = pending
                ? 'Annuler l’invitation de ' + name + ' ? Son lien d’activation sera désactivé.'
                : 'Retirer immédiatement l’accès de ' + name + ' ? Sa session sera bloquée dès la confirmation.';
            if (button.disabled || !window.confirm(confirmation)) return;
            button.disabled = true;
            showMessage(status, '');
            try {
                const result = await request({action: 'revoke', member_id: member.id});
                updateMember(result.member);
                showMessage(status, pending ? 'Invitation annulée pour ' + name + '.' : 'Accès retiré pour ' + name + '.');
            } catch (error) {
                showMessage(status, errors[error.message] || 'Impossible de retirer l’accès. Réessayez dans un instant.', true);
                button.disabled = false;
            }
        }

        function clearLink() {
            link.value = '';
            previewLink.removeAttribute('href');
            previewLink.hidden = true;
        }

        $('partnerMemberOpen').addEventListener('click', () => {
            form.reset();
            form.hidden = false;
            share.hidden = true;
            showMessage(feedback, '');
            clearLink();
            dialog.showModal();
        });
        close.addEventListener('click', () => dialog.close());
        dialog.addEventListener('cancel', event => { if (sending) event.preventDefault(); });
        dialog.addEventListener('close', clearLink);
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (sending) return;
            const fields = Object.fromEntries(new FormData(form));
            const {prenom, nom, email, telephone} = fields;
            if (!prenom.trim() || !nom.trim() || !email.trim()) {
                showMessage(feedback, errors.INVALID_PARTNER_MEMBER, true);
                return;
            }
            sending = submit.disabled = close.disabled = true;
            showMessage(feedback, '');
            try {
                const result = await request({action: 'invite', prenom: prenom.trim(), nom: nom.trim(),
                    email: email.trim(), telephone: telephone.trim()});
                if (typeof result.invite_path !== 'string' || !result.invite_path.startsWith(activationPath + '#')
                    || !tokenPattern.test(result.invite_path.slice(activationPath.length + 1))) {
                    throw Error('PARTNER_MEMBERS_UNAVAILABLE');
                }
                const invitation = new URL(result.invite_path, location.origin);
                if (preview) invitation.searchParams.set('apercu', '1');
                updateMember(result.member);
                link.value = invitation.href;
                showMessage($('partnerMemberExpiry'), deadlineLabel(result.member.invitation_expires_at));
                if (preview) {
                    previewLink.href = invitation.href;
                    previewLink.hidden = false;
                }
                share.hidden = false;
                form.hidden = true;
                link.focus();
            } catch (error) {
                showMessage(feedback, errors[error.message] || 'Impossible de créer l’invitation. Réessayez dans un instant.', true);
            } finally {
                sending = submit.disabled = close.disabled = false;
            }
        });
        $('partnerMemberCopy').addEventListener('click', async () => {
            if (!link.value) return;
            try {
                await window.navigator.clipboard.writeText(link.value);
                showMessage(feedback, 'Lien copié.');
            } catch {
                link.focus();
                link.select();
                showMessage(feedback, 'Le lien est sélectionné. Copiez-le pour le transmettre à votre collègue.');
            }
        });

        async function refresh() {
            try {
                const result = await request();
                panel.hidden = shortcut.hidden = result.can_manage !== true;
                members = result.can_manage === true ? (result.members || []) : [];
                renderMembers();
            } catch (error) {
                if (error.message === 'AUTH_REQUIRED' || error.message === 'FORBIDDEN') {
                    panel.hidden = shortcut.hidden = true;
                    members = [];
                    renderMembers();
                } else if (!panel.hidden) {
                    showMessage(status, errors[error.message] || 'Impossible d’actualiser les accès.', true);
                }
            }
        }
        if (preview) {
            window.addEventListener('storage', event => { if (event.key === demoKey) refresh(); });
        }
        return refresh().then(() => {
            if (!panel.hidden && location.hash === '#' + panel.id) panel.scrollIntoView({block: 'start'});
        });
    }

    function mountActivation() {
        const form = $('partnerActivationForm');
        const status = $('partnerActivationStatus');
        const login = $('partnerActivationLogin');
        const token = location.hash.slice(1);
        if (preview) {
            $('partnerActivationPreview').hidden = false;
            login.href = '/espace-partenaire.html?apercu=1&profil=collegue';
            login.textContent = 'Ouvrir l’espace collègue en aperçu';
        }
        if (!tokenPattern.test(token)) {
            showMessage(status, errors.PARTNER_INVITATION_INVALID, true);
            return;
        }
        form.hidden = false;
        const submit = form.querySelector('button[type="submit"]');
        form.addEventListener('submit', async event => {
            event.preventDefault();
            if (submit.disabled) return;
            const {password, confirm_password: confirmation} = Object.fromEntries(new FormData(form));
            if (password !== confirmation) {
                showMessage(status, 'Les deux mots de passe doivent correspondre.', true);
                return;
            }
            if (password.length < 12 || password.length > 128 || password !== password.trim()
                || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password)) {
                showMessage(status, errors.INVALID_PASSWORD, true);
                return;
            }
            submit.disabled = true;
            showMessage(status, '');
            try {
                await request({action: 'activate', token, password}, true);
            } catch (error) {
                showMessage(status, errors[error.message] || 'Impossible d’activer l’accès. Réessayez dans un instant.', true);
                submit.disabled = false;
                if (error.message === 'PARTNER_INVITATION_INVALID') {
                    form.reset();
                    form.hidden = true;
                }
                return;
            }
            form.reset();
            form.hidden = true;
            window.history.replaceState(null, '', location.pathname + location.search);
            $('partnerActivationTitle').textContent = 'Votre accès est activé';
            showMessage(status, 'Vous pouvez maintenant accéder à l’espace partenaire avec votre adresse e-mail et votre mot de passe.');
            login.hidden = false;
            login.focus();
        });
    }

    const panel = $('equipe-partenaire');
    if ($('partnerActivation')) mountActivation();
    else if (panel) {
        if (preview) mountTeam(panel);
        else window.authSession?.requireRole?.(['partner']).then(user => { if (user) mountTeam(panel); }).catch(() => {});
    }
})();
