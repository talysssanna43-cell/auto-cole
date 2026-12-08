const FORM_VERSION='breteuil-public-consent-v1-20261117';
const COMMERCIAL_VERSION='breteuil-commercial-offers-v1-20261117';

function requirePublicFormConsent(body){
    // Requests from the currently published forms remain compatible until release.
    if(body.form_consent_version==null)return;
    if(body.form_consent_version!==FORM_VERSION||body.form_terms_accepted!==true){
        const error=new Error('FORM_TERMS_REQUIRED');error.code='FORM_TERMS_REQUIRED';throw error;
    }
}

function registrationCommunicationPreferences(details,input,now=new Date()){
    if(input.commercial_notice_version!==COMMERCIAL_VERSION||typeof input.commercial_consent!=='boolean')return details;
    return {...details,communication_preferences:{
        email_offers:input.commercial_consent,notice_version:COMMERCIAL_VERSION,recorded_at:now.toISOString()
    }};
}

function preserveRegistrationCommunicationPreferences(details,profile){
    const recorded=profile?.contract_student_details?.communication_preferences;
    if(recorded?.notice_version!==COMMERCIAL_VERSION||typeof recorded.email_offers!=='boolean'
        ||typeof recorded.recorded_at!=='string'||!Number.isFinite(Date.parse(recorded.recorded_at)))return details;
    return {...details,communication_preferences:{email_offers:recorded.email_offers,
        notice_version:COMMERCIAL_VERSION,recorded_at:recorded.recorded_at}};
}

module.exports={FORM_VERSION,COMMERCIAL_VERSION,requirePublicFormConsent,registrationCommunicationPreferences,preserveRegistrationCommunicationPreferences};
