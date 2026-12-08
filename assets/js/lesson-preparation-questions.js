(function (root, factory) {
    const questions = factory();
    if (typeof module === 'object' && module.exports) module.exports = questions;
    else root.BRETEUIL_LESSON_QUESTIONS = questions;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    return Object.freeze({
        c1_1: 'À l’arrêt, montre au moniteur où lire la vitesse, le régime et le carburant. Puis retrouve une commande de visibilité sans la manipuler au hasard.',
        c1_2: 'Dans quel ordre règles-tu ton poste de conduite, tes rétroviseurs et ta ceinture ? Que vérifies-tu avant de sortir ?',
        c1_3: 'Où poses-tu les mains sur le volant et où portes-tu le regard pour garder ta trajectoire ?',
        c1_4: 'Quels contrôles fais-tu avant de démarrer, puis comment prépares-tu un arrêt en sécurité ?',
        c1_5: 'Comment doses-tu les pédales pour accélérer et ralentir progressivement, sans à-coup ?',
        c1_6: 'Quels indices te permettent de choisir un rapport et comment coordonnes-tu embrayage et accélérateur ?',
        c1_7: 'Où regardes-tu et comment adaptes-tu ton allure avant une courbe ?',
        c1_8: 'Quand contrôles-tu les rétroviseurs et l’angle mort ? À quel moment avertis-tu les autres usagers ?',
        c1_9: 'Quels contrôles répètes-tu pendant une marche arrière et comment choisis-tu un lieu sûr pour un demi-tour ?',
        c2_1: 'Quels panneaux, marquages et indices recherches-tu à l’approche d’une intersection ?',
        c2_2: 'Comment choisis-tu ta voie et ton placement avant de changer de direction ?',
        c2_3: 'Quels indices t’amènent à ralentir même lorsque tu restes sous la vitesse autorisée ?',
        c2_4: 'Comment prépares-tu un virage en ville et quels usagers vérifies-tu avant de tourner ?',
        c2_5: 'Comment identifies-tu la règle de priorité et décides-tu si tu peux franchir une intersection ?',
        c2_6: 'Quels contrôles et quelle signalisation préparent ton entrée, ton placement et ta sortie d’un giratoire ?',
        c2_7: 'Comment choisis-tu une place, prépares-tu la manœuvre et surveilles-tu les autres usagers pendant le stationnement ?',
        c2_8: 'Comment enchaînes-tu observation, placement et changement de direction dans une intersection complexe ?',
        c3_1: 'Comment évalues-tu ton espace de sécurité et dans quelles situations dois-tu l’augmenter ?',
        c3_2: 'Quelles conditions vérifies-tu avant de dépasser et comment facilites-tu un croisement ou un dépassement ?',
        c3_3: 'Comment prépares-tu ton allure avant un virage, une montée ou une descente ?',
        c3_4: 'Quels usagers demandent une attention particulière et comment leur laisses-tu de l’espace ?',
        c3_5: 'Comment adaptes-tu ton allure et tes contrôles pour t’insérer sur une voie rapide puis en sortir ?',
        c3_6: 'Comment gardes-tu une marge de sécurité dans une file dense, même à faible vitesse ?',
        c3_7: 'Comment repères-tu les deux-roues en inter-files et évites-tu de les surprendre ?',
        c3_8: 'Que changes-tu dans ton allure, tes distances et tes commandes si la visibilité ou l’adhérence diminue ?',
        c3_9: 'Que vérifies-tu avant un tunnel ou un pont et comment anticipes-tu une variation de lumière ou de vent ?'
    });
});
