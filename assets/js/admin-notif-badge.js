// Script pour afficher les badges de notifications admin
(async function() {
    'use strict';
    const role=()=>window.authenticatedUser?.app_role || window.authenticatedUser?.role || window.authSession?.getCachedUser?.()?.app_role || window.authSession?.getCachedUser?.()?.role;
    async function updateCodeRousseuBadge() {
        if(role()!=='admin')return;
        try {
            const token = window.authSession?.getToken?.();
            if (!token) return;
            const response = await fetch('/.netlify/functions/admin-page-data?resource=code-count', {
                headers: { Authorization: `Bearer ${token}` },
                cache: 'no-store'
            });
            const result = await response.json().catch(() => ({}));
            if (window.authSession?.getToken?.() !== token) return;
            if (!response.ok || !result.ok) return;
            const count = Number(result.count || 0);
            const badge = document.getElementById('codeRousseuBadge');
            if (!badge) return;
            badge.textContent = count;
            badge.style.display = count > 0 ? 'inline-flex' : 'none';
        } catch (err) {
            console.error('Erreur chargement notifications Code Rousseau:', err);
        }
    }
    
    let supportBadgeInFlight = null;
    let supportBadgeToken = null;
    let supportBadgeRevision = 0;
    function displaySupportCount(count) {
        const badge = document.getElementById('supportBadge');
        if (!badge) return;
        badge.textContent = String(count);
        badge.hidden = count <= 0;
        badge.style.display = count > 0 ? 'inline-flex' : 'none';
    }
    function pendingSupportCount(items) {
        return (items || []).filter(item => {
            if (item.status !== 'pending' || item.metadata?.kind === 'evaluation_depart_intake'
                || String(item.source_reference || '').startsWith('evaluation-depart:')) return false;
            const metadata = item.metadata || {};
            return !(metadata.admin_seen_at && Number.isFinite(Date.parse(metadata.admin_seen_at))
                && String(metadata.admin_seen_by || '').trim()
                && metadata.admin_seen_updated_at === (item.updated_at || item.created_at || null));
        }).length;
    }
    function updateSupportBadge() {
        if(!['admin','secretary'].includes(role()))return Promise.resolve();
        const token = window.authSession?.getToken?.();
        if (!token || document.hidden) return Promise.resolve();
        if (supportBadgeInFlight && supportBadgeToken === token) return supportBadgeInFlight;
        supportBadgeToken = token;
        const revision = ++supportBadgeRevision;
        const pending = (async () => {
        try {
            const response = await fetch('/.netlify/functions/admin-page-data?resource=support', {
                headers: { Authorization: `Bearer ${token}` },
                cache: 'no-store'
            });
            const result = await response.json().catch(() => ({}));
            if (window.authSession?.getToken?.() !== token || revision !== supportBadgeRevision) return;
            if (!response.ok || !result.ok) return;
            displaySupportCount(Number.isInteger(result.unseen_count) && result.unseen_count >= 0
                ? result.unseen_count : pendingSupportCount(result.items));
        } catch (err) {
            console.error('Erreur chargement notifications Support:', err);
        }
        })().finally(() => {
            if (supportBadgeInFlight === pending) supportBadgeInFlight = null;
        });
        supportBadgeInFlight = pending;
        return pending;
    }
    window.addEventListener('support-updated', event => {
        if (window.authSession?.getToken?.() && Number.isInteger(event.detail?.count) && event.detail.count >= 0) {
            ++supportBadgeRevision;
            displaySupportCount(event.detail.count);
        } else updateSupportBadge();
    });
    
    let candidaturesBadgeRevision = 0;
    function displayCandidaturesCount(count) {
        const badge = document.getElementById('candidaturesBadge');
        if (!badge) return;
        badge.textContent = String(count);
        badge.hidden = count <= 0;
        badge.style.display = count > 0 ? 'inline-flex' : 'none';
    }
    async function updateCandidaturesBadge() {
        if(role()!=='admin')return;
        const revision = ++candidaturesBadgeRevision;
        try {
            const token = window.authSession?.getToken?.();
            if (!token) return;
            const response = await fetch('/.netlify/functions/admin-candidatures?count=1', {
                headers: { Authorization: `Bearer ${token}` }, cache: 'no-store'
            });
            const result = await response.json().catch(() => ({}));
            
            if (window.authSession?.getToken?.() !== token || revision !== candidaturesBadgeRevision) return;
            if (response.ok && result.ok && Number.isFinite(result.count)) {
                displayCandidaturesCount(result.count);
            }
        } catch (err) {
            console.error('Erreur chargement notifications Candidatures:', err);
        }
    }
    window.addEventListener('candidatures-updated', (event) => {
        if (window.authSession?.getToken?.() && Number.isInteger(event.detail?.count) && event.detail.count >= 0) {
            ++candidaturesBadgeRevision;
            displayCandidaturesCount(event.detail.count);
        } else updateCandidaturesBadge();
    });
    
    let contactBadgeRevision = 0;
    let contactBadgeToken;
    let contactRequestCount = 0;
    let contactQuoteCount = 0;
    function displayContactCount() {
        const badge = document.getElementById('contactBadge');
        if (!badge) return;
        const count = contactRequestCount + contactQuoteCount;
        badge.textContent = String(count);
        badge.hidden = count === 0;
        badge.style.display = count > 0 ? 'inline-flex' : 'none';
    }
    function setContactBadgeToken(token) {
        if (contactBadgeToken === token) return;
        contactBadgeToken = token;
        contactRequestCount = 0;
        contactQuoteCount = 0;
    }
    async function countPartnerQuoteRequests(token) {
        const reply = await fetch('/.netlify/functions/admin-partner-quotes?count=1', {
            headers: { Authorization: `Bearer ${token}` }, cache: 'no-store'
        });
        const payload = await reply.json();
        return reply.ok && payload.ok && Number.isSafeInteger(payload.count) ? payload.count : null;
    }
    async function updateContactBadge() {
        if(!['admin','secretary'].includes(role()))return;
        const token = window.authSession?.getToken?.();
        if (!token || !document.getElementById('contactBadge')) return;
        setContactBadgeToken(token);
        const revision = ++contactBadgeRevision;
        const valid = () => window.authSession?.getToken?.() === token && revision === contactBadgeRevision;
        const quoteCount = role() === 'admin'
            ? countPartnerQuoteRequests(token).then(count => {
                if (!valid() || count === null) return;
                const changed = contactQuoteCount !== count;
                contactQuoteCount = count;
                displayContactCount();
                if (changed && typeof CustomEvent === 'function') {
                    window.dispatchEvent(new CustomEvent('partner-quote-count-changed'));
                }
            }).catch(() => {})
            : Promise.resolve();
        try {
            let data,exactCount,error;
            if(role()==='secretary') {
                const result=await fetch('/.netlify/functions/admin-page-data?resource=contact',{headers:{Authorization:`Bearer ${token}`},cache:'no-store'});
                const payload=await result.json();if(!result.ok||!payload.ok)return;
                exactCount=(payload.items||[]).filter(row=>row.status==='nouveau').length;
            } else ({ data, count: exactCount, error } = await window.supabaseClient
                .from('contact_requests')
                .select('id', { count: 'exact', head: true })
                .eq('status', 'nouveau'));
            
            if (!valid()) return;
            if (!error && (Number.isFinite(exactCount) || data)) {
                contactRequestCount = Number.isFinite(exactCount) ? exactCount : data.length;
                displayContactCount();
            }
        } catch (err) {
            console.error('Erreur chargement notifications Contact:', err);
        }
        await quoteCount;
    }
    window.addEventListener('contact-badge-refresh', updateContactBadge);
    
    let allBadgesInFlight = null;
    let allBadgesToken = null;
    function updateAllBadges() {
        const token = window.authSession?.getToken?.();
        if (!token || document.hidden || !window.supabaseClient) return Promise.resolve();
        if (allBadgesInFlight && allBadgesToken === token) return allBadgesInFlight;
        allBadgesToken = token;
        const pending = Promise.allSettled([
            updateCodeRousseuBadge(), updateSupportBadge(), updateCandidaturesBadge(), updateContactBadge()
        ]).finally(() => {
            if (allBadgesInFlight === pending) allBadgesInFlight = null;
        });
        allBadgesInFlight = pending;
        return pending;
    }

    let initializedToken = null;
    let timerStarted = false;
    function initializeBadges() {
        const token = window.authSession?.getToken?.();
        if (!token || document.hidden || !window.supabaseClient) return;
        if (initializedToken === token) return;
        initializedToken = token;
        updateAllBadges();
    }
    
    // Attendre que Supabase soit disponible
    function waitForSupabase() {
        if (!window.supabaseClient) {
            setTimeout(waitForSupabase, 100);
            return;
        }
        initializeBadges();
        // Mettre à jour toutes les 30 secondes
        if (!timerStarted) {
            timerStarted = true;
            setInterval(updateAllBadges, 30000);
        }
    }
    
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', waitForSupabase);
    } else {
        waitForSupabase();
    }
    window.addEventListener('auth-session-ready', initializeBadges);
    document.addEventListener('visibilitychange', () => {
        if (!document.hidden) updateAllBadges();
    });
})();
