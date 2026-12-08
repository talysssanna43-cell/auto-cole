(() => {
    document.getElementById('reportIssueBtn')?.remove();
    if (document.getElementById('breteuil-help')) return;
    const button = document.createElement('button');
    button.id = 'breteuil-help'; button.type = 'button'; button.textContent = 'Une question ?';
    button.setAttribute('aria-haspopup', 'dialog');
    button.style.cssText = 'position:fixed;right:18px;bottom:calc(20px + env(safe-area-inset-bottom,0px));z-index:900;background:#f00078;color:white;border:2px solid white;border-radius:999px;padding:13px 19px;font:600 15px system-ui;box-shadow:0 4px 20px #0002;cursor:pointer';
    document.body.appendChild(button);
    let pending;
    function script(src) { return new Promise((resolve, reject) => { const tag = document.createElement('script'); tag.src = src; tag.onload = resolve; tag.onerror = () => { tag.remove(); reject(new Error('LOAD_FAILED')); }; document.head.appendChild(tag); }); }
    button.addEventListener('click', async () => {
        button.disabled = true;
        try {
            if (!pending) pending = (async () => {
                const css = document.createElement('link'); css.rel = 'stylesheet'; css.href = '/assets/css/site-assistant.css?v=20261110-prospect-offer'; document.head.appendChild(css);
                if (!window.BreteuilAssistantSearch) await script('/assets/js/site-assistant-search.js?v=20261013-exam65');
                if (!window.BreteuilAssistant) await script('/assets/js/site-assistant.js?v=20261110-prospect-offer');
            })().catch(error => { pending = null; throw error; });
            await pending; window.BreteuilAssistant.open();
        } catch { window.location.assign('/conseiller.html'); }
        finally { button.disabled = false; }
    });
})();
