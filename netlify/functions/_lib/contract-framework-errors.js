'use strict';
const messages = {
    PUBLIC_REGISTRATION_FUNDER_INQUIRY_REQUIRED: 'Fais une demande de financement depuis la page Contact.',
    REGISTRATION_CONCLUSION_MODE_UNSUPPORTED: 'Le mode de conclusion transmis ne correspond pas à ce parcours d’inscription. Recharge la page pour poursuivre.',
    CONTRACT_FRAMEWORK_REQUIRED: 'L’objectif, le payeur et le mode de conclusion doivent être précisés avec l’agence avant de signer ou de payer ce dossier.',
    ONLINE_CONCLUSION_MODE_REQUIRED: 'Ce formulaire prépare une signature en ligne. Recharge la page pour poursuivre. Si tu as déjà un contrat conclu en agence, utilise les modalités indiquées dans ce contrat.',
    CONTRACT_FUNDER_WORKFLOW_REQUIRED: 'Ce financement nécessite le dossier et l’accord de l’employeur ou de l’organisme. Aucun paiement ne doit être effectué par ce parcours élève. Contacte l’agence pour poursuivre avec le dispositif concerné.',
    PROFESSIONAL_CONTRACT_PAYMENT_REQUIRED: require('./professional-training-contract').PAYMENT_MESSAGE,
    OFF_PREMISES_PAYMENT_WAIT_REQUIRED: 'Ce contrat a été conclu hors de l’établissement. L’agence doit vérifier la date de conclusion et le délai de sept jours sans encaissement avant de proposer un règlement.'
};
function contractFrameworkFailure(error) {
    const code=error?.code || error?.message;
    return messages[code] ? { ok:false,error:code,message:messages[code],
        ...(Array.isArray(error.missing) ? {missing:error.missing} : {}) } : null;
}
function publicFrameworkState(data){
    const state=require('./contract-framework').frameworkState(data);
    return {kind:state.kind,label:state.label,payer:state.payer_label,conclusion:state.conclusion_label,
        instruction:state.instruction,can_sign:state.can_attribute===true,rules:state.rules};
}
module.exports={contractFrameworkFailure,publicFrameworkState,messages};
