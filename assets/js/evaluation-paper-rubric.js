(function(root,factory){const rubric=factory();if(typeof module==='object'&&module.exports)module.exports=rubric;else root.evaluationPaperRubric=rubric;})(typeof window==='undefined'?globalThis:window,function(){
    const version='fiche-ecole-v1';
    const option=(id,label,points)=>({id,label,points});
    const fsb=(f,b)=>[option('F','F · Faible',f),option('S','S · Satisfaisant',0),option('B','B · Bien',b)];
    const yn=[option('no','Non',0),option('yes','Oui',1)];
    const fields=[
        {id:'paper_permits',section:'Expérience de la conduite',label:'Permis déjà obtenus',multiple:true,options:[option('none','Aucun',0),option('B1','B1',1),option('AM','AM',2),option('A1','A1',2)]},
        {id:'paper_car',section:'Expérience de la conduite',label:'Conduite auto',options:[option('never','Jamais',0),option('under-five','Moins de 5 h',1),option('over-five','Plus de 5 h',2)]},
        {id:'paper_with',section:'Expérience de la conduite',label:'Avec qui ?',multiple:true,options:[option('friends','Amis',-1),option('parents','Parents',1),option('school','Auto-école',2)]},
        {id:'paper_where',section:'Expérience de la conduite',label:'Où, sauf auto-école ?',multiple:true,options:[option('city','Ville',-2),option('road','Route',-1),option('path','Chemin',0)]},
        {id:'paper_other',section:'Expérience de la conduite',label:'Si pas de conduite auto',multiple:true,options:[option('none','Aucun',0),option('bicycle','Vélo',0),option('moped','Cyclo',1),option('motorcycle','Moto',2),option('other','Autre véhicule',1)]},
        ...[['direction','Direction'],['gears','Boîte de vitesses'],['clutch','Embrayage'],['brakes','Freinage']].map(([id,label])=>({id:'paper_'+id,section:'Connaissance du véhicule',label,options:yn})),
        {id:'paper_attitude',section:'Attitude à l’égard de l’apprentissage et de la sécurité',label:'Réponses de l’élève',multiple:true,options:[option('controls','Maîtriser la voiture et connaître le code',-2),option('anticipation','Prévoir les difficultés et savoir y faire face',2),option('necessity','L’apprentissage est une nécessité',-2),option('desire','Réel désir d’apprendre à conduire',2)]},
        {id:'paper_installation',section:'Habiletés',label:'Installation au poste de conduite',options:fsb(-2,2)},
        {id:'paper_startstop',section:'Habiletés',label:'Démarrage et arrêt',options:fsb(-3,2)},
        {id:'paper_steering',section:'Habiletés',label:'Manipulation du volant',options:fsb(-2,2)},
        {id:'paper_comprehension',section:'Compréhension et mémoire',label:'Compréhension',options:fsb(-1,1)},
        {id:'paper_memory',section:'Compréhension et mémoire',label:'Mémoire',options:fsb(-1,1)},
        {id:'paper_trajectory',section:'Perception',label:'Trajectoire',options:fsb(-4,3)},
        {id:'paper_observation',section:'Perception',label:'Observation',options:fsb(-1,1)},
        {id:'paper_orientation',section:'Perception',label:'Orientation',options:fsb(-1,1)},
        {id:'paper_gaze',section:'Perception',label:'Regard',options:[option('F1','F1',-1),option('F2','F2',-2),option('F3','F3',-3),option('S','S · Satisfaisant',0),option('B','B · Bien',2)]},
        {id:'paper_emotion',section:'Émotivité',label:'En général',options:fsb(-1,1)},
        {id:'paper_tension',section:'Émotivité',label:'Crispation',options:fsb(-1,1)}
    ];
    function activeFields(answers){
        const byId=new Map(answers.map(answer=>[answer.id,answer]));
        const car=byId.get('paper_car')?.selection;
        const never=car?.includes('never');
        const withWho=byId.get('paper_with')?.selection;
        return fields.filter(field=>!(never&&['paper_with','paper_where'].includes(field.id))
            && !(car&& !never &&field.id==='paper_other')
            && !(field.id==='paper_where' &&withWho?.length===1 &&withWho[0]==='school'));
    }
    function calculate(input,{complete=false}={}){
        if(!Array.isArray(input))throw Error('INVALID_EVALUATION');
        const byId=new Map();
        for(const answer of input){
            const field=fields.find(field=>field.id===answer?.id);
            if(!field || byId.has(answer.id) || (answer.selection!==null && (!Array.isArray(answer.selection) || !answer.selection.length
                || new Set(answer.selection).size!==answer.selection.length || (!field.multiple&&answer.selection.length!==1)
                || answer.selection.some(id=>!field.options.some(option=>option.id===id))
                || (answer.selection.includes('none')&&answer.selection.length>1))))throw Error('INVALID_EVALUATION');
            byId.set(answer.id,answer);
        }
        const active=activeFields(input),activeIds=new Set(active.map(field=>field.id));
        let positive=0,negative=0,observed=0;
        const partials={};
        const answers=fields.map(field=>{
            const selection=activeIds.has(field.id)?byId.get(field.id)?.selection || null:null;
            let plus=0,minus=0;
            if(selection){observed++;for(const id of selection){const points=field.options.find(option=>option.id===id).points;if(points>0)plus+=points;else minus-=points;}}
            positive+=plus;negative+=minus;
            partials[field.section] ||= {positive:0,negative:0,total:0};
            partials[field.section].positive+=plus;partials[field.section].negative+=minus;partials[field.section].total+=plus-minus;
            return {id:field.id,category:field.section,question:field.label,selection,score:selection?plus-minus:null,rubric_version:version};
        });
        const incomplete=active.filter(field=>!byId.get(field.id)?.selection).map(field=>field.label);
        if(complete&&incomplete.length)throw Error('INCOMPLETE_EVALUATION');
        return {answers,positive,negative,total:positive-negative,max:0,observed,expected:active.length,incomplete,partials};
    }
    const isPaper=answers=>Array.isArray(answers)&&answers.some(answer=>String(answer?.id||'').startsWith('paper_'));
    return {version,fields,calculate,activeFields,isPaper};
});
