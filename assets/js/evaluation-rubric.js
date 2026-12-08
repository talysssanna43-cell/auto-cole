(function(root,factory){
    const rubric=factory();
    if(typeof module==='object' && module.exports)module.exports=rubric;
    else root.evaluationRubric=rubric;
})(typeof window==='undefined'?globalThis:window,function(){
    const questions = [
        ['sensorimotor','Capacités sensori-motrices','Identifier les commandes et les organes principaux du véhicule.'],
        ['sensorimotor','Capacités sensori-motrices','Démarrer, s’arrêter et immobiliser le véhicule en sécurité.'],
        ['sensorimotor','Capacités sensori-motrices','Utiliser les pédales et le volant avec une coordination adaptée.'],
        ['sensorimotor','Capacités sensori-motrices','Changer de rapport ou sélectionner le mode de transmission approprié.'],
        ['comprehension','Compréhension et traitement','Comprendre une consigne et la reformuler avant d’agir.'],
        ['comprehension','Compréhension et traitement','Mémoriser un itinéraire ou une suite d’actions simples.'],
        ['comprehension','Compréhension et traitement','Appliquer une procédure de sécurité sans rappel permanent.'],
        ['comprehension','Compréhension et traitement','Adapter son action à une situation de circulation nouvelle.'],
        ['emotion','Aspects émotionnels et affectifs','Rester suffisamment disponible face à une difficulté.'],
        ['emotion','Aspects émotionnels et affectifs','Accepter une correction et reprendre l’action calmement.'],
        ['emotion','Aspects émotionnels et affectifs','Identifier ses limites et demander une explication.'],
        ['will','Facteurs de volonté','Montrer une motivation régulière pour progresser.'],
        ['will','Facteurs de volonté','Persévérer après une erreur ou un exercice difficile.'],
        ['will','Facteurs de volonté','Accepter de répéter un exercice jusqu’à sa compréhension.'],
        ['perception','Perception, évaluation et décision','Rechercher les indices utiles autour du véhicule.'],
        ['perception','Perception, évaluation et décision','Évaluer une distance, une vitesse et un intervalle.'],
        ['perception','Perception, évaluation et décision','Anticiper une évolution probable de la circulation.'],
        ['perception','Perception, évaluation et décision','Prendre une décision adaptée et renoncer en cas de doute.'],
        ['attention','Attention et mémoire de travail','Répartir son attention entre trajectoire, signalisation et environnement.'],
        ['attention','Attention et mémoire de travail','Maintenir une consigne en mémoire pendant l’action.'],
        ['comprehension','Compréhension et expérience','Retenir à distance une consigne déjà expliquée.'],
        ['comprehension','Compréhension et expérience','Comprendre une situation routière présentée par l’enseignant.'],
        ['comprehension','Compréhension et expérience','Décrire son expérience comme passager avant d’un véhicule.'],
        ['comprehension','Compréhension et expérience','Connaître les procédures élémentaires de sécurité avant le départ.'],
        ['comprehension','Compréhension et expérience','Décrire avec justesse son niveau actuel et ses limites.'],
        ['emotion','Aspects émotionnels et affectifs','Manifester un intérêt pour la conduite et son apprentissage.'],
        ['emotion','Aspects émotionnels et affectifs','Exprimer son ressenti et son plaisir éventuel à apprendre.'],
        ['emotion','Aspects émotionnels et affectifs','Réagir à une difficulté ou à un échec pendant l’exercice.'],
        ['emotion','Aspects émotionnels et affectifs','Évaluer sa facilité à apprendre sans surestimer ses acquis.'],
        ['perception','Perception, évaluation et décision','Percevoir et sélectionner les indices utiles.'],
        ['perception','Perception, évaluation et décision','Prendre en compte les indices repérés.'],
        ['perception','Perception, évaluation et décision','Prévoir et anticiper une évolution de la situation.'],
        ['perception','Perception, évaluation et décision','Évaluer les distances et les vitesses.'],
        ['perception','Perception, évaluation et décision','Prendre ou différer une décision adaptée.'],
        ['perception','Perception, évaluation et décision','Se représenter l’espace autour du véhicule.'],
        ['perception','Perception, évaluation et décision','Traiter l’information et réagir dans un délai adapté.'],
        ['experience','Expérience de circulation','Décrire son expérience de la conduite d’un deux-roues motorisé.'],
        ['experience','Expérience de circulation','Conduire en circulation si l’expérience et les conditions de sécurité le permettent.']
    ];
    const scale=[{score:0,label:'Non acquis'},{score:1,label:'Fragile'},{score:2,label:'Partiel'},{score:3,label:'Satisfaisant'},{score:4,label:'Très bon'}];
    function summarize(answers){
        const observed=answers.filter(answer=>Number.isInteger(answer.score) && answer.score>=0 && answer.score<=4);
        return {observed:observed.length,total:observed.reduce((sum,answer)=>sum+answer.score,0),max:observed.length*4};
    }
    return {questions,scale,summarize,minimumObserved:8,minimumNotes:30};
});
