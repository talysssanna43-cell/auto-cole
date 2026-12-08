(function(){
    const rubric=window.evaluationPaperRubric;
    const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const groups=new Map();
    rubric.fields.forEach(field=>{
        if(!groups.has(field.section))groups.set(field.section,[]);
        groups.get(field.section).push(field);
    });
    document.getElementById('criteria').innerHTML=[...groups].map(([section,fields])=>`<details><summary>${escape(section)}</summary>${fields.map(field=>`<h3>${escape(field.label)}</h3><ul>${field.options.map(option=>`<li>${escape(option.label)} : <strong>${option.points>0?'+':''}${option.points}</strong></li>`).join('')}</ul>`).join('')}</details>`).join('');
    const model=window.evaluationProvisional;
    const labels=['11 et plus','9 à 10','5 à 8','0 à 4','−5 à −1','−6 et moins'];
    const cell=range=>{const min=Math.ceil(range.minHours*60/45),max=Math.ceil(range.maxHours*60/45);return `${model.formatRange(range)}<br><small>${min===max?min:`${min} à ${max}`} cours de 45 min</small>`;};
    document.getElementById('provisionalBands').innerHTML=`<table><thead><tr><th>Points</th><th>Manuelle</th><th>Automatique</th></tr></thead><tbody>${model.bands.map((band,index)=>`<tr><td>${labels[index]}</td><td>${cell(model.rangeForScore(Number.isFinite(band.minimum)?band.minimum:-6,'manual'))}</td><td>${cell(model.rangeForScore(Number.isFinite(band.minimum)?band.minimum:-6,'auto'))}</td></tr>`).join('')}</tbody></table>`;
    document.getElementById('questionnaireRules').innerHTML=window.evaluationDisplay.questions.map((question,index)=>`<details><summary>${index+1}. ${escape(question.title)}</summary><p>${escape(window.evaluationInitial.rules[question.key]||'Question d’information et d’accompagnement : aucun point attribué. Elle ne modifie pas l’estimation.')}</p></details>`).join('');
})();
