(function () {
    const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[char]);
    async function api(email, body) {
        const token = window.authSession?.getToken?.();
        if (!token) throw new Error('Session administrateur requise.');
        const result = await fetch('/.netlify/functions/admin-lesson-contracts' + (body ? '' : '?email=' + encodeURIComponent(email)), {
            method: body ? 'POST' : 'GET', headers: { Authorization: 'Bearer ' + token, 'Content-Type':'application/json' },
            ...(body ? { body: JSON.stringify({ ...body, email }) } : {})
        });
        const data = await result.json();
        if (!result.ok || !data.ok) throw new Error(data.message || 'Contrats indisponibles. Aucun solde modifié.');
        return data;
    }
    window.openLessonContractsModal = async function (email) {
        let modal = document.getElementById('lessonContractsModal');
        if (!modal) { modal = document.createElement('div'); modal.id='lessonContractsModal'; modal.className='student-details-modal'; document.body.appendChild(modal); }
        modal.style.display='flex'; modal.classList.add('active');
        modal.innerHTML='<div class="student-details-content lesson-contract-panel" role="dialog" aria-modal="true" aria-labelledby="lessonContractTitle"><header class="lesson-contract-heading"><h2 id="lessonContractTitle">Contrats et relevé de conduite</h2><button type="button" data-close aria-label="Fermer">Fermer</button></header><div data-contract-content>Chargement…</div></div>';
        modal.querySelector('[data-close]').onclick=()=>{ modal.style.display='none'; };
        const content=modal.querySelector('[data-contract-content]');
        try {
            const data=await api(email);
            const user=data.student;
            content.innerHTML=`<p><strong>${esc(user.prenom)} ${esc(user.nom)}</strong> · ${esc(user.forfait)}</p>
                <h3>Achats</h3><div>${data.orders.length ? data.orders.map(order=>`<p>${esc(order.pack_label)} · ${(order.amount_cents/100).toFixed(2)} € · <strong>${order.status==='active'?'Actif':order.status==='paid_pending_review'?'Payé, relevé à valider':'Non payé'}</strong>
                    ${order.status==='paid_pending_review'?`<button type="button" data-activate="${esc(order.id)}">Activer le pack payé</button>`:''}</p>`).join(''):'Aucun nouvel achat enregistré.'}</div>
                ${(data.pending_pack_changes || []).length ? `<h3>Compléments payés à rapprocher</h3><div>${data.pending_pack_changes.map(order => `<p><strong>${esc(order.pack_label || 'Changement de forfait')}</strong> · ${(order.amount_cents / 100).toFixed(2)} € · Payé le ${esc(new Date(order.paid_at).toLocaleDateString('fr-FR'))}<br>Référence Stripe : ${esc(order.payment_reference)}. Vérifiez le relevé du forfait et la demande dans « Assistance ».</p>`).join('')}</div>` : ''}
                <h3>Contrats conservés</h3><div>${data.contracts.map(contract=>`<p>${esc(contract.forfait)} · ${contract.hours_goal} ${contract.lesson_unit_minutes===45?'cours de 45 minutes':'heures'} · ${contract.status==='active'?'Actif':'Archivé'} · reprise antérieure : ${contract.hours_completed_initial}</p>`).join('') || 'Le contrat actuel sera archivé lors du renouvellement.'}</div>
                <details><summary>Rapprocher les heures déjà réalisées</summary>
                <form data-reconcile style="display:grid;gap:12px;padding:16px 0">
                    <label>Format confirmé du contrat <select name="minutes" required><option value="">Choisir</option><option value="120">Ancien forfait en heures</option><option value="45">Cours de 45 minutes</option></select></label>
                    <label>Boîte confirmée <select name="transmission" required><option value="">Choisir</option><option value="auto">Automatique</option><option value="manual">Manuelle</option></select></label>
                    <label>Total réellement effectué sur ce contrat <input name="completed" type="number" min="0" max="${Number(user.hours_goal)||0}" step="1" required></label>
                    <label>Justificatif ou confirmation du responsable <textarea name="evidence" minlength="30" maxlength="4000" rows="4" required></textarea></label>
                    <label class="contract-confirmation"><input type="checkbox" name="confirmed" required> <span>Je confirme ce total d’après le relevé ou une confirmation documentée. Aucune séance datée ne sera inventée.</span></label>
                    <button type="submit">Enregistrer le rapprochement</button>
                </form></details>
                <div>${data.reconciliations.map(audit=>`<p>Rapprochement du ${new Date(audit.created_at).toLocaleDateString('fr-FR')} : ${esc(audit.evidence)} · reprise : ${esc(audit.after_state.hours_completed_initial)}</p>`).join('')}</div>
                <p data-feedback role="status"></p>`;
            const feedback=content.querySelector('[data-feedback]');
            for (const button of content.querySelectorAll('[data-activate]')) button.onclick=async()=>{
                button.disabled=true;
                try { const result=await api(email,{action:'activate',order_id:button.dataset.activate});
                    if(result.activation_status!=='active') {feedback.textContent='Activation en attente : vérifie le format des anciens cours, le pack initial effectué et les éventuels changements intervenus depuis le paiement.';return;}
                    await window.openLessonContractsModal(email);
                    window.loadStudentSearchIndex?.(true);
                    window.closeStudentDetails?.();
                } catch(error) {feedback.textContent=error.message;} finally {button.disabled=false;}
            };
            content.querySelector('[data-reconcile]').onsubmit=async event=>{
                event.preventDefault(); const form=event.currentTarget; const fields=new FormData(form); const button=form.querySelector('button'); button.disabled=true;
                try { await api(email,{action:'reconcile',confirmed:fields.get('confirmed')==='on',expected_goal:user.hours_goal,
                    expected_initial:user.hours_completed_initial||0,expected_contract:user.active_lesson_contract_id,
                    lesson_unit_minutes:Number(fields.get('minutes')),completed_units:Number(fields.get('completed')),
                    transmission:fields.get('transmission'),evidence:fields.get('evidence')});
                    await window.openLessonContractsModal(email);
                    window.loadStudentSearchIndex?.(true);
                    window.closeStudentDetails?.();
                } catch(error) {feedback.textContent=error.message;} finally {button.disabled=false;}
            };
        } catch(error) {content.textContent=error.message;}
    };
})();
