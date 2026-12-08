// One public announcement per visit, permanently dismissed on this browser.
(function () {
    const deadline = Date.parse('2026-10-19T00:00:00+02:00');
    const key = 'aeb-office-notice-2026-10-18';
    if (Date.now() >= deadline || /\/(?:admin|espace-|moniteur-|evaluation-depart|apercu-|prototype-)/.test(location.pathname)) return;
    function read(name, storage) { try { return window[storage].getItem(name); } catch { return null; } }
    function save(name, storage) { try { window[storage].setItem(name, '1'); } catch { /* Storage can be disabled. */ } }
    function show() {
        if (document.getElementById('holidayNoticeModal') || read(key, 'localStorage') || read(key + '-seen', 'sessionStorage')) return;
        save(key + '-seen', 'sessionStorage');
        const style = document.createElement('style');
        style.textContent = `
            #holidayNoticeModal { position:fixed; inset:0; width:min(480px,calc(100% - 32px)); max-height:calc(100dvh - 32px); margin:auto; padding:28px; border:0; border-radius:8px; background:#fff; color:#171a33; box-shadow:0 16px 60px #171a3333; font:inherit; }
            #holidayNoticeModal::backdrop { background:rgb(23 26 51 / 48%); }
            #holidayNoticeModal .office-notice-label { display:block; margin-bottom:12px; color:#f00078; font-size:12px; font-weight:800; }
            #holidayNoticeModal h2 { margin:0 0 16px; font-size:25px; line-height:1.25; letter-spacing:0; }
            #holidayNoticeModal p { margin:12px 0; font-size:15px; line-height:1.65; }
            #holidayNoticeModal a { color:#f00078; font-weight:700; text-decoration:underline; }
            #holidayNoticeClose { width:100%; min-height:46px; margin-top:12px; padding:12px 20px; border:0; border-radius:999px; background:#f00078; color:#fff; font:inherit; font-weight:700; cursor:pointer; }
            #holidayNoticeModal :focus-visible { outline:3px solid #3568c9; outline-offset:3px; }
            body.office-notice-open { overflow:hidden; }
        `;
        document.head.appendChild(style);
        const dialog = document.createElement('dialog');
        dialog.id = 'holidayNoticeModal';
        dialog.setAttribute('aria-labelledby', 'holidayNoticeTitle');
        dialog.setAttribute('aria-describedby', 'holidayNoticeDescription');
        dialog.innerHTML = `<span class="office-notice-label">Semaine du 12 au 16 octobre 2026</span>
            <h2 id="holidayNoticeTitle">Accueil au bureau</h2>
            <div id="holidayNoticeDescription"><p><strong>Du 12 au 16 octobre, seul le bureau sera fermé de <span style="white-space:nowrap">17 h à 19 h.</span></strong></p>
            <p>Les <strong>cours de conduite continuent normalement</strong>.</p>
            <p>Nous continuons à répondre à vos demandes envoyées depuis notre page <a href="contact.html">Contact</a>.</p></div>
            <button id="holidayNoticeClose" type="button" autofocus>Fermer</button>`;
        document.body.appendChild(dialog);
        const previousFocus = document.activeElement;
        function dismiss() { save(key, 'localStorage'); dialog.close(); }
        dialog.querySelector('button').addEventListener('click', dismiss);
        dialog.querySelector('a').addEventListener('click', dismiss);
        dialog.addEventListener('cancel', (event) => { event.preventDefault(); dismiss(); });
        dialog.addEventListener('close', () => {
            document.body.classList.remove('office-notice-open');
            dialog.remove(); style.remove(); previousFocus?.focus();
        }, { once: true });
        document.body.classList.add('office-notice-open');
        dialog.showModal();
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', show, { once: true });
    else show();
})();
