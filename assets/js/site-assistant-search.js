(function (root, factory) {
    if (typeof module === 'object' && module.exports) module.exports = factory();
    else root.BreteuilAssistantSearch = factory();
})(typeof window !== 'undefined' ? window : this, function () {
    const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const stop = new Set('je tu il elle on nous vous ils elles le la les un une des de du et en au aux pour par sur est sont mon ma mes ton ta tes son sa ses quel quelle quels quelles comment pourquoi combien puis peux peut avoir avec dans que qui quoi quand veut veux voudrais savoir bonjour merci votre notre auto ecole breteuil faire dois doit faut possible besoin aimerais'.split(' '));
    function tokens(value) {
        return [...new Set(normalize(value).replace(/\b(inscrire|inscription|inscriptions)\b/g, 'inscription').replace(/\b(lecons?|seances?)\b/g, 'cours').replace(/\b(document|documents|piece|pieces)\b/g, 'documents').replace(/\b(parrainer|parraine|parrainage|parrain)\b/g, 'parrainage').replace(/\b(prix|cout|coute|tarif|tarifs)\b/g, 'prix').replace(/\b(auto|automatique)\b/g, 'automatique').replace(/\b(manuelle|manuel)\b/g, 'manuelle').split(/[^a-z0-9]+/).filter(w => w.length > 1 && !stop.has(w)))];
    }
    function search(data, question) {
        const words = tokens(question);
        if (!words.length) return [];
        return data.records.map(record => {
            const body = new Set(tokens(record.text));
            const heading = new Set(tokens(record.title));
            const hits = words.filter(w => body.has(w) || heading.has(w));
            return { ...record, score: hits.length / words.length + hits.filter(w => heading.has(w)).length * 0.15, hits: hits.length };
        }).filter(r => r.hits >= Math.min(words.length, 2) && r.score >= 0.55)
            .sort((a, b) => b.score - a.score).filter((r, i, list) => list.findIndex(x => x.text === r.text) === i).slice(0, 3);
    }
    function packLabel(family) {
        const labels = { chill: 'Chill', premium: 'Premium', accelere: 'Accéléré', express: 'Express', aac: 'Conduite accompagnée', supervisee: 'Conduite supervisée' };
        const base = family.replace('-auto', '').replace('-accelere', '');
        return `${labels[base] || base}${family.includes('-accelere') ? ' accélérée' : ''} · ${family.includes('-auto') ? 'BA' : 'BM'}`;
    }
    const descriptions = {
        chill: 'Chill est la formule la plus économique : le code, l’évaluation de départ et tes cours de conduite. Tu avances à ton rythme.',
        premium: 'Premium comprend le code, l’évaluation et tes cours, avec une présentation à l’examen dans la continuité de ta formation, selon les conditions du pack et la validation de ton moniteur.',
        accelere: 'Accéléré regroupe le code, l’évaluation et des cours rapprochés sur 30 jours. Il faut pouvoir venir régulièrement ; les cours du samedi sont aussi proposés selon les places.',
        express: 'Express est un programme intensif pour une personne qui a déjà son code et des acquis de conduite. L’accompagnement à l’examen est compris. Le dossier et le calendrier doivent être validés avec l’équipe.',
        aac: 'En conduite accompagnée, tu commences avec un moniteur, puis tu t’entraînes avec un proche après validation du rendez-vous préalable.',
        supervisee: 'En conduite supervisée, tu commences avec un moniteur, puis tu peux poursuivre avec un accompagnateur si ton dossier et ton niveau permettent ce parcours.'
    };
    function transmissionOf(q) {
        if (/\b(ba|automatique|auto)\b/.test(q)) return 'auto';
        if (/\b(bm|manuelle|manuel)\b/.test(q)) return 'manual';
        return null;
    }
    function familyOf(q) {
        if (/\baccompagnee?\b|\baac\b/.test(q)) return 'aac';
        if (/supervise/.test(q)) return 'supervisee';
        return ['chill','premium','accelere','express'].find(f => q.includes(f));
    }
    function learningAnswer(data, q, previous, result) {
        const mentionsSyllabus = /\bthemes?\b|\bcompetences?\b|objectifs? (?:du cours|de conduite|a valider)/.test(q);
        const syllabusFollowup = previous.topic === 'curriculum' && (/\b(bm|ba|manuelle?|automatique|auto)\b/.test(q) || /lesquels|lesquelles|liste|details|en ligne|quiz/.test(q));
        if ((!mentionsSyllabus && !syllabusFollowup) || !data.curriculum) return null;
        // Code-series themes and individual progress are different from the driving syllabus.
        if (/\bcode\b|\betg\b/.test(q)) return null;
        if (/frais|prix|tarif|cout|payer|regler/.test(q)) return null;
        const asksExplanation = /\b(?:combien|nombre|total|quels|quelles|lesquels|lesquelles|liste|cite|voir)\b|qu.est.ce|c.est quoi|ce que sont|signifi|comprends?/.test(q);
        if (/examen|\bpermis\b/.test(q) && !asksExplanation) return null;
        if (/\bquiz\b/.test(q) && !/combien|nombre|me reste|restant/.test(q)) {
            return result('Les quiz servent à réviser et à vérifier tes connaissances. Ils ne remplacent pas l’évaluation de ta conduite par le moniteur : réussir un quiz ne rend pas automatiquement un thème acquis dans ton bilan de conduite.',{context:{topic:'curriculum',transmission:transmissionOf(q)||previous.transmission},links:[{text:'Ouvrir mon livret',url:'/livret-apprentissage.html'}],feedback:true});
        }
        if (/combien.*(?:me reste|j.ai|j’ai).*(?:valide|acquis|theme|competence)|(?:mes themes|mes competences).*(?:acquis|valide|restant|progression)|(?:themes|competences).*(?:me reste|j.ai acquis|j’ai acquis|j.ai valide|j’ai valide)|(?:ou|comment).*(?:voir|trouver|consulter).*(?:mes themes|mes competences)/.test(q)) {
            return result('Pour savoir quels thèmes sont acquis ou restent à travailler dans ton dossier, consulte « Mes compétences » dans ton espace élève. Je peux t’expliquer le parcours, mais je ne peux pas lire tes évaluations personnelles ici.',{links:[{text:'Voir mes compétences',url:'/espace-eleve.html#mon-parcours-skills'}],feedback:true});
        }
        const transmission = transmissionOf(q) || previous.transmission;
        const mode = data.curriculum[transmission === 'auto' ? 'auto' : 'manual'];
        const count = syllabus => syllabus.groups.reduce((sum,group) => sum + group.themes.length,0);
        const totals = transmission ? `${count(mode)} thèmes en boîte ${transmission === 'auto' ? 'automatique' : 'manuelle'}` : `${count(data.curriculum.manual)} thèmes en manuelle et ${count(data.curriculum.auto)} en automatique`;
        const assessment = transmission ? `${mode.drivingThemeIds.length} thèmes sont évalués dans les bilans de conduite` : `${data.curriculum.manual.drivingThemeIds.length} thèmes en manuelle ou ${data.curriculum.auto.drivingThemeIds.length} en automatique sont évalués dans les bilans de conduite`;
        const online = mode.onlineThemeIds.length;
        const context = {topic:'curriculum',transmission};
        const links = [{text:'Ouvrir mon livret',url:'/livret-apprentissage.html'}];
        if (/en ligne|quiz/.test(q)) return result(`Les ${online} thèmes de « ${mode.groups.find(group => group.id === 'c4').short} » se travaillent dans le parcours en ligne. Les quiz servent à réviser ; ils ne remplacent pas l’évaluation de ta conduite par le moniteur.`,{context,links,feedback:true});
        const listThemes = /(?:liste|citer|cite|voir|quels|lesquels|lesquelles).*(?:themes|objectifs)|(?:themes|objectifs).*(?:lesquels|lesquelles|liste|details)/.test(q);
        if (listThemes && !transmission) return result('Pour afficher les thèmes de ton parcours, tu apprends en boîte manuelle ou automatique ?',{context:{...context,listThemes:true},choices:['Boîte manuelle','Boîte automatique']});
        if (listThemes || previous.topic === 'curriculum' && previous.listThemes && transmission && !asksExplanation) {
            return result(`Voici les ${count(mode)} thèmes de ton livret en boîte ${transmission === 'auto' ? 'automatique' : 'manuelle'} :\n${mode.groups.map(group => `${group.short} (${group.themes.length})\n${group.themes.map(theme => `• ${theme.title}`).join('\n')}`).join('\n\n')}`,{context,links,feedback:true});
        }
        const listCompetencies = /competences/.test(q) && /lesquelles|quelles|liste|citer|cite|voir/.test(q);
        if (listCompetencies) return result(`Les ${mode.groups.length} grandes compétences du parcours sont :\n${mode.groups.map((group,index) => `${index+1}. ${group.short}`).join('\n')}\nElles regroupent ${totals}. Le moniteur valide tes acquis en conduite.`,{context,links,choices:['Voir les thèmes'],feedback:true});
        return result(`Un thème est un savoir-faire à apprendre, par exemple franchir un giratoire ou se garer.\nLe livret du permis B regroupe ${mode.groups.length} grandes compétences et ${totals}.\nDans ton parcours, ${assessment} ; les ${online} autres se travaillent en ligne. Ton moniteur indique ce qui est acquis ou à retravailler. Tu avances progressivement, cours après cours.`,{context,links,choices:[`Voir les ${mode.groups.length} compétences`,'Voir les thèmes'],feedback:true});
    }
    function meetingAnswer(data, q, result) {
        const asksLocation = /\b(rdv|rendez[ -]vous)\b/.test(q) && /metro|metre|barnabe|lieu|adresse|endroit|se font|se fait|\bou\b/.test(q)
            || /\b(?:ou|lieu|endroit|point de rencontre|point de depart)\b.*\b(?:cours|conduite|lecon)\b|\b(?:metro|metre) saint[ -]?barnabe/.test(q);
        if (!asksLocation || !data.meetingPoint) return null;
        return result(data.meetingPoint.text,{links:[{text:'Voir mes séances et le lieu',url:'/espace-eleve.html#tab-sessions'}],feedback:true});
    }
    function examAnswer(data, q, previous, result) {
        const fees = data.examFees;
        if (!fees) return null;
        const money = cents => (cents / 100).toLocaleString('fr-FR', {style:'currency', currency:'EUR', maximumFractionDigits:0});
        const code = /\b(code|etg)\b/.test(q);
        const exam = /examen|epreuve/.test(q);
        const codeExam = code && (exam || /passer|passage|passe/.test(q));
        const accompaniment = /accompagnement|accompagner|jour j/.test(q) && (/examen|epreuve|permis/.test(q) || ['exam-fees','exam'].includes(previous.topic));
        const feesQuestion = /frais|couts? (?:supplementaires?|caches?)|supplements? a (?:payer|regler)|payer (?:autre|plus|en plus)/.test(q);
        const included = /compris|comprend|inclu|offert|gratuit|payer|regler|prix|tarif|cout|coute|cher/.test(q);
        const feesFollowup = previous.topic === 'exam-fees' && (/^(?:et )?(?:en )?(?:boite )?(?:bm|ba|manuelle?|automatique|auto)[ !?.]*$/.test(q) || /^(?:c.est|est.ce|et)?[\s-]*(?:compris|inclus|gratuit)[ !?.]*$/.test(q));
        const family = familyOf(q) || previous.family;
        const expressIncluded = family === 'express' && fees.expressAccompanimentIncluded;
        const installments = /plusieurs fois|[23] fois|fractionn|echeances?|mensualites?/.test(q);
        if (installments && /paiement|payer|regler|frais|cout|prix|possible|peut|puis/.test(q)) {
            return result(family === 'express' ? 'Express se règle en une seule fois : le paiement fractionné n’est pas proposé pour cette formule.' : `Tu peux régler en 2 fois avec Stripe, sauf pour Express. Cette option ajoute ${fees.installmentSurchargePercent} % de frais, affichés dans le récapitulatif avant validation. Le paiement en une fois n’ajoute pas ces frais.`,{context:{topic:'payment',family},links:[{text:'Voir les options de paiement',url:'/inscription.html'}],feedback:true});
        }
        if (feesQuestion && !codeExam && !accompaniment) {
            const detail = expressIncluded ? `Dans Express, la date et l’accompagnement à l’examen du permis sont compris. Tu dois déjà avoir obtenu ton code pour t’inscrire. L’examen du code à ${money(fees.codeCents)} est une dépense séparée.` : `Voici ce qui n’est pas compris dans le pack :\n• L’examen du code : ${money(fees.codeCents)}.\n• L’accompagnement à l’examen du permis : ${money(fees.manualAccompanimentCents)} en boîte manuelle ou ${money(fees.autoAccompanimentCents)} en automatique, sauf Express où il est compris.\nLa date d’examen est comprise dans le pack ; l’accompagnement le jour J est une prestation différente.`;
            const paymentDetail = family === 'express' ? '' : `\nSi tu choisis le paiement en 2 fois avec Stripe (hors Express), ${fees.installmentSurchargePercent} % de frais sont affichés avant validation.`;
            return result(`Non, aucun frais n’est caché. ${detail}\nSi ton niveau nécessite des cours supplémentaires, leur prix est annoncé avant tout achat.${paymentDetail}`, {context:{topic:'exam-fees',family}, links:[{text:'Voir les tarifs',url:'/tarifs.html'}], feedback:true});
        }
        if (codeExam && (included || feesQuestion)) {
            return result(`L’examen du code coûte ${money(fees.codeCents)} et n’est pas compris dans le pack. La préparation au code en ligne est offerte : c’est différent de l’inscription à l’examen.`, {context:{topic:'exam-fees',item:'code'},links:[{text:'Préparer le code',url:'/code.html'}],feedback:true});
        }
        if (accompaniment || (feesFollowup && previous.item !== 'code')) {
            const transmission = transmissionOf(q) || previous.transmission;
            if (expressIncluded) return result(`Dans Express, la date et l’accompagnement à l’examen du permis sont compris. Tu n’as donc pas les ${money(fees.manualAccompanimentCents)} ou ${money(fees.autoAccompanimentCents)} d’accompagnement à ajouter au prix de ce pack.`,{context:{topic:'exam-fees',item:'accompaniment',family,transmission},links:[{text:'Voir Express',url:'/permis-intensif.html'}],feedback:true});
            const price = transmission === 'manual' ? `${money(fees.manualAccompanimentCents)} en boîte manuelle` : transmission === 'auto' ? `${money(fees.autoAccompanimentCents)} en boîte automatique` : `${money(fees.manualAccompanimentCents)} en boîte manuelle ou ${money(fees.autoAccompanimentCents)} en automatique`;
            const exception = fees.expressAccompanimentIncluded && !family ? '\nException : l’accompagnement est compris dans Express.' : '';
            return result(`L’accompagnement à l’examen du permis coûte ${price}. Il n’est pas compris dans le pack.\nLa date d’examen est comprise : elle est différente de l’accompagnement avec le moniteur et la voiture le jour J.${exception}`,{context:{topic:'exam-fees',item:'accompaniment',family,transmission},links:[{text:'Voir les tarifs',url:'/tarifs.html'}],feedback:true});
        }
        if (feesFollowup && previous.item === 'code') return result(`L’examen du code à ${money(fees.codeCents)} est à régler séparément. Seule la préparation au code en ligne est offerte.`,{context:{...previous},feedback:true});
        const endOfPack = /fin|dernier|termine|apres/.test(q) && /cours|pack|forfait|formation/.test(q);
        const examTiming = /quand|delai|date|automatiquement/.test(q);
        if (!code && (exam || /passer|passe|passage/.test(q) && /\bpermis\b/.test(q)) && (endOfPack || examTiming)) {
            const timing = family === 'chill' ? 'Chill ne prévoit pas de délai d’examen garanti.' : 'Le délai dépend de ta formule et des places d’examen disponibles.';
            const inclusion = expressIncluded ? 'La date et l’accompagnement à l’examen sont compris dans Express.' : 'La date d’examen est comprise dans le pack.';
            return result(`L’objectif est de passer le permis dans la continuité de tes cours. Ton moniteur doit valider que tu es prêt et une place d’examen doit être confirmée.\nSi certains thèmes ne sont pas acquis, des cours supplémentaires peuvent être nécessaires.\n${inclusion} ${timing}`, {context:{topic:'exam',family,transmission:transmissionOf(q)||previous.transmission},links:[{text:'Les conditions de ta formule',url:'/tarifs.html'}],feedback:true});
        }
        return null;
    }
    function guidedPack(data, q, previous, result) {
        const ctx = previous.topic === 'pack-guide' ? {...previous} : {topic:'pack-guide'};
        const transmission = transmissionOf(q);
        if (transmission) ctx.transmission=transmission;
        if (/debut|jamais|aucune experience|premier permis/.test(q)) ctx.experience='beginner';
        else if (/deja conduit|deja des cours|reprise|perfection|remise a niveau/.test(q)) ctx.experience='experienced';
        if (/rapid|vite|intensif|urgent/.test(q)) ctx.pace='fast';
        else if (/mon rythme|tranquille|pas presse|sans urgence/.test(q)) ctx.pace='steady';
        if (/prix le plus bas|econom|petit budget|moins cher/.test(q)) ctx.priority='budget';
        else if (/continuite|premium|examen apres|examen a la fin/.test(q)) ctx.priority='exam';
        const name=ctx.transmission==='auto'?'boîte automatique':'boîte manuelle';
        const next=(text,choices,step)=>result(text,{context:{...ctx,step},choices});
        if(!ctx.transmission) return next('Un pack regroupe ta préparation au code, une évaluation de départ et des cours avec un moniteur. Pour te guider, tu souhaites apprendre en boîte automatique ou manuelle ?', ['Boîte automatique','Boîte manuelle'],'transmission');
        if(!ctx.experience) return next(`${ctx.transmission==='manual'?'En boîte manuelle, tu apprends à utiliser l’embrayage et à passer les vitesses.':'En boîte automatique, tu conduis sans embrayage ni vitesses à passer.'}\nLe pack regroupe le code, l’évaluation de départ et tes cours avec un moniteur.\nTu débutes ou tu as déjà pris des cours ?`,['Je débute','J’ai déjà conduit'],'experience');
        if(!ctx.pace) return next(`${ctx.experience==='beginner'?'On commencera par évaluer ton niveau pour choisir le bon nombre de cours.':'Ton expérience permettra d’adapter le nombre de cours après évaluation.'}\nTu préfères apprendre à ton rythme ou avancer rapidement ?`,['À mon rythme','Rapidement'],'pace');
        if(ctx.pace==='fast' && ctx.available===undefined) {
            if(ctx.step==='availability') {
                if(/plusieurs jours|oui|disponible souvent/.test(q)) ctx.available=true;
                else if(/peu disponible|non|seulement|une fois/.test(q)) ctx.available=false;
            }
            if(ctx.available===undefined) return next('Pour une formation rapide, il faut pouvoir prendre des cours rapprochés. Peux-tu te libérer plusieurs jours par semaine ?', ['Oui, plusieurs jours','Je suis peu disponible'],'availability');
        }
        if(ctx.pace==='steady' && !ctx.priority) return next('Tu privilégies le prix le plus bas, ou une formule qui prévoit l’examen dans la continuité des cours ?', ['Le prix le plus bas','L’examen dans la continuité'],'priority');
        ctx.family=ctx.pace==='fast'?(ctx.available?'accelere':'premium'):(ctx.priority==='budget'?'chill':'premium');
        const advice=ctx.family==='accelere'?`Pour ton objectif et tes disponibilités, je te conseille Accéléré en ${name}.`:ctx.family==='chill'?`Pour limiter ton budget, je te conseille Chill en ${name}.`:ctx.pace==='fast'?`Avec tes disponibilités limitées, je te conseille Premium en ${name}.`:`Je te conseille Premium en ${name} pour ton objectif d’examen.`;
        if(/voir le prix|combien|prix|tarif/.test(q) && ctx.step==='recommendation') {
            const courses=ctx.transmission==='auto'?13:20;
            const pack=data.packs.find(p=>p.family===ctx.family+(ctx.transmission==='auto'?'-auto':'')&&p.courses===courses);
            if(!pack) return result('Un conseiller peut te préciser le tarif adapté à ton niveau.',{advisor:true});
            return result(`Pour te donner un repère : ${ctx.family==='accelere'?'Accéléré':ctx.family==='premium'?'Premium':'Chill'} en ${name}, avec ${courses} cours, coûte ${(pack.cents/100).toLocaleString('fr-FR',{style:'currency',currency:'EUR'})}.\nChaque cours comprend 15 minutes de préparation en ligne et 45 minutes de conduite. Le nombre de cours dont tu auras besoin sera précisé après évaluation.`,{context:{...ctx,step:'recommendation'},links:[{text:'Voir cette formule',url:'/tarifs.html'}],choices:['Être conseillé pour mon inscription'],feedback:true});
        }
        return result(`${advice}\n${descriptions[ctx.family]}\nLe nombre de cours dépendra de ton évaluation. ${ctx.family==='chill'?'Cette formule ne prévoit pas de délai d’examen.':'La date d’examen nécessite un niveau validé et une place disponible.'}`,{context:{...ctx,step:'recommendation'},choices:['Voir le prix','Être conseillé pour mon inscription']});
    }
    function reply(data, question, previous = {}) {
        const q = normalize(question).trim();
        const result = (text, extras={}) => ({text,links:[],choices:[],context:{},...extras});
        if (/^(bonjour|bonsoir|salut|hello|coucou)[ !?.]*$/.test(q)) return result('Bonjour ! Je suis l’assistant de l’Auto-école Breteuil. Comment puis-je t’aider ?', {choices:['Je veux passer le permis','J’ai une question']});
        if (q==='j’ai une question' || q==="j'ai une question") return result('Je t’écoute. Écris ta question, et je vais t’aider à y voir plus clair.');
        if (/conseiller|conseille pour mon inscription|rappel|recontact|humain/.test(q)) return result('Bien sûr. Laisse tes coordonnées avec le bouton ci-dessous : un conseiller prendra le relais.',{advisor:true});
        if (/^(merci|merci beaucoup|c.est bon|oui merci)[ !?.]*$/.test(q)) return result('Avec plaisir ! Est-ce que ta demande est résolue ?', {feedback:true});
        const learningReply = learningAnswer(data, q, previous, result);
        if (learningReply) return learningReply;
        const meetingReply = meetingAnswer(data, q, result);
        if (meetingReply) return meetingReply;
        // Exam fees and conditions take priority over pack guidance and dossier lookups.
        const examReply = examAnswer(data, q, previous, result);
        if (examReply) return examReply;
        if (/\b(mon|mes|ma|me reste|j.ai)\b/.test(q) && /solde|prochain|dossier|reste|forfait|facture|document|bilan/.test(q) && !/changer|annuler|acheter/.test(q)) return result('',{student:true});
        const knownPack=['packs','pack-guide'].includes(previous.topic) && previous.family && previous.transmission;
        if(knownPack && /comprend|compris|inclu|contenu|contient/.test(q)) {
            return result(`${descriptions[previous.family]}\nChaque cours comprend 15 minutes de préparation en ligne et 45 minutes de conduite.`,{context:{...previous,clarify:false},links:[{text:'Les détails de cette formule',url:'/tarifs.html'}],feedback:true});
        }
        if(knownPack && previous.clarify && /\b(5|8|10|13|20|25|30)\s*cours\b/.test(q) && !/heures/.test(q)) {
            return reply(data,`prix ${previous.family} ${previous.transmission==='auto'?'automatique':'manuelle'} ${q.match(/\b(5|8|10|13|20|25|30)\s*cours\b/)[1]} cours`,{topic:'packs',family:previous.family,transmission:previous.transmission});
        }
        const priceQuestion = /prix|tarif|cout|coute|combien.*(?:pack|cours)|choisir.*(?:pack|formule)|(?:pack|formule).*choisir/.test(q);
        if (priceQuestion && /\bcode\b/.test(q)) return result(`La préparation au code en ligne est offerte. Tu peux choisir « Code en ligne » à l’inscription, sans paiement. L’examen du code coûte ${(data.examFees.codeCents/100).toLocaleString('fr-FR',{style:'currency',currency:'EUR',maximumFractionDigits:0})} et se règle séparément.`, {links:[{text:'S’inscrire au code',url:'/inscription.html'}],feedback:true});
        const explicitFamily=familyOf(q);
        const wantGuidance=/aide.*choisir|guide|conseille.*(?:pack|formule)|veux.*permis|voudrais.*permis|souhaite.*permis|passer.*permis|passee.*permis|fonction.*packs/.test(q) || (previous.topic!=='packs' && /^(bm|ba|boite manuelle|boite automatique|manuelle|automatique)[ !?.]*$/.test(q));
        const guidanceAnswer=/debut|jamais|deja conduit|deja des cours|mon rythme|tranquille|rapid|vite|plusieurs jours|peu disponible|prix le plus bas|continuite|voir le prix/.test(q) || /^(oui|non)[ !?.]*$/.test(q);
        if(wantGuidance || (previous.topic==='pack-guide' && guidanceAnswer) || ((priceQuestion || q==='packs') && !explicitFamily && previous.topic!=='packs')) return guidedPack(data,q,previous,result);
        const shortFollowup = /^(?:et )?(?:en )?(?:boite |conduite )?(auto(?:matique)?|manuell?e?|bm|ba|chill|premium|accelere|express|aac|accompagnee?|supervisee?|\d+(?: cours)?)[ ?!.]*$/.test(q);
        if (priceQuestion || q === 'packs' || (previous.topic==='packs' && shortFollowup)) {
            const ctx = previous.topic==='packs' ? {...previous} : {topic:'packs'};
            if(transmissionOf(q)) ctx.transmission=transmissionOf(q);
            for(const family of ['chill','premium','accelere','express','aac','supervisee']) if(q.includes(family))ctx.family=family;
            if(/accompagne/.test(q))ctx.family='aac';
            if(/supervise/.test(q))ctx.family='supervisee';
            const count=q.match(/\b(5|8|10|13|20|25|30)\b/);if(count)ctx.courses=Number(count[1]);
            if(!ctx.transmission)return result('Tu cherches un pack en boîte automatique ou manuelle ?', {context:ctx,choices:['Automatique','Manuelle']});
            if(!ctx.family)return guidedPack(data,q,{topic:'pack-guide',transmission:ctx.transmission},result);
            const family=ctx.family+(ctx.transmission==='auto'?'-auto':'');
            const packs=data.packs.filter(p=>p.family===family && (!ctx.courses || p.courses===ctx.courses)).sort((a,b)=>a.courses-b.courses);
            if(!packs.length)return result('Je ne trouve pas cette combinaison dans le catalogue. Tu peux choisir un autre volume ou demander conseil à l’équipe.',{context:{...ctx,courses:undefined},links:[{text:'Voir les formules disponibles',url:'/tarifs.html'}],advisor:true});
            if(!ctx.courses) return result(`${descriptions[ctx.family]}\nTu connais déjà le nombre de cours souhaité ? Indique-le, ou je peux t’aider à choisir.`,{context:ctx,choices:['Aide-moi à choisir']});
            return result(`${packLabel(family)} : ${ctx.courses} cours à ${(packs[0].cents/100).toLocaleString('fr-FR',{style:'currency',currency:'EUR'})}.\n${descriptions[ctx.family]}\nChaque cours comprend 15 minutes de préparation en ligne et 45 minutes de conduite.`,{context:ctx,links:[{text:'Voir ce que comprend la formule',url:'/tarifs.html'}],feedback:true});
        }
        const found = search(data,question);
        if(!found.length)return result('Je n’ai pas trouvé de réponse assez précise à ta question. Tu peux la reformuler, ou demander à être recontacté par un conseiller.',{advisor:true,feedback:true});
        const best=found[0];
        return result(best.text,{links:[{text:'En savoir plus',url:best.url}],feedback:true});
    }
    return { normalize, tokens, search, packLabel, reply };
});
