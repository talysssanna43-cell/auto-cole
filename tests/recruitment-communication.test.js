const { test } = require('node:test');
const assert = require('node:assert/strict');
const details = require('../assets/js/recruitment-details');
const { _test: submit } = require('../netlify/functions/submit-candidature');
const { recruitmentEmail } = require('../netlify/functions/_lib/recruitment-email');

const position = 'Communication et réseaux';
const videos = [1, 2, 3, 4].map(number => `https://video.example.invalid/montage-${number}`);
const base = { version: 1, start_date: '2026-11-02' };
const internship = { profile: 'internship', internship_duration: '3 mois', school: 'École Exemple',
    study_program: 'BTS Communication', portfolio_url: 'https://portfolio.example.invalid/', video_urls: videos };
const normalize = communication => details.normalize({ ...base, communication }, position, '2026-10-28');
const application = { prenom: 'Camille', nom: 'Exemple', email: 'candidat@example.invalid', telephone: '0600000000',
    poste: position, cv: 'data:application/pdf;base64,' + Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64') };
const event = body => ({ httpMethod: 'POST', headers: {}, body: JSON.stringify(body) });

function harness() {
    const saved = [], mailed = [];
    const handler = submit.createHandler({ rateLimit: () => ({ allowed: true }),
        getDb: () => ({ from(table) { assert.equal(table, 'candidatures'); return { insert(value) {
            saved.push(value); return { select: () => ({ single: async () => ({ data: { id: 'local-candidate' }, error: null }) }) };
        } }; } }),
        notify: async value => { assert.equal(saved.length, 1); mailed.push(['admin', value]); },
        receipt: async (_, value) => { assert.equal(saved.length, 1); mailed.push(['candidate', value]); return { sent: true }; }
    });
    return { saved, mailed, handler };
}

test('un stage demande la date de début, le portfolio, quatre vidéos distinctes et les informations de l’école sans disponibilités horaires', () => {
    const result = normalize(internship);
    assert.deepEqual(result, { ...base, communication: internship });
    for (const change of [{ profile: '' }, { profile: 'other' }, { internship_duration: '' }, { school: '' },
        { study_program: '' }, { portfolio_url: '' }, { portfolio_url: undefined }, { video_urls: [] }, { video_urls: videos.slice(0, 3) },
        { video_urls: [videos[0], videos[0], videos[0], videos[0]] },
        { video_urls: [videos[0] + '#1', videos[0] + '#2', videos[0] + '#3', videos[0] + '#4'] },
        { internship_duration: 'x'.repeat(121) }, { school: 'x'.repeat(201) }, { study_program: 'x'.repeat(201) }]) {
        assert.throws(() => normalize({ ...internship, ...change }), /INVALID_RECRUITMENT_DETAILS/);
    }
    assert.throws(() => normalize(undefined), /INVALID_RECRUITMENT_DETAILS/);
});

test('un profil diplômé n’impose ni stage ni quatre vidéos et élimine les réponses de stage devenues cachées', () => {
    const graduate = normalize({ ...internship, profile: 'graduate', video_urls: [], portfolio_url: 'https://portfolio.example.invalid/' });
    assert.deepEqual(graduate.communication, { profile: 'graduate', portfolio_url: 'https://portfolio.example.invalid/', video_urls: [] });
    for (const key of ['school', 'study_program', 'internship_duration']) assert.equal(graduate.communication[key], undefined);
    assert.doesNotMatch(JSON.stringify(details.fields(graduate, position)), /École Exemple|BTS Communication|3 mois/);
    assert.equal(normalize({ profile: 'graduate', portfolio_url: internship.portfolio_url }).communication.video_urls.length, 0);
    assert.throws(() => normalize({ profile: 'graduate' }), /INVALID_RECRUITMENT_DETAILS/);
    assert.throws(() => normalize({ profile: 'graduate', portfolio_url: '' }), /INVALID_RECRUITMENT_DETAILS/);
    // A hidden communication section must never leak into the other roles either.
    assert.equal(details.normalize({ ...base, workload: 'full_time', weekdays: ['monday'], periods: ['morning'], saturday: false,
        communication: internship }, 'Accueil').communication, undefined);
});

test('les anciennes disponibilités cachées sont éliminées et les autres postes gardent leurs réponses obligatoires', () => {
    const stale = { workload: 'invalid', saturday: 'invalid', weekdays: 'invalid', periods: null, hours_note: 'Ancienne réponse masquée' };
    const result = details.normalize({ ...base, ...stale, communication: internship }, position);
    assert.deepEqual(result, { ...base, communication: internship });
    assert.throws(() => details.normalize({ ...base, ...stale }, 'Accueil'), /INVALID_RECRUITMENT_DETAILS/);
    for (const start_date of ['', '2026-02-30', undefined]) {
        assert.throws(() => details.normalize({ ...base, start_date, communication: internship }, position), /INVALID_RECRUITMENT_DETAILS/);
    }
});

test('les liens de portfolio et de vidéos refusent protocoles dangereux, identifiants et caractères de contrôle sans les visiter', () => {
    const invalid = ['javascript:alert(1)', 'data:text/html,test', 'ftp://video.example.invalid/a', '//video.example.invalid/a',
        'https://user:password@video.example.invalid/a', 'https://user@video.example.invalid/a',
        'https://video.example.invalid/a\nb', 'https://video.example.invalid/a b', 'https:\\video.example.invalid/a',
        'https://', 'not a url', 42, 'https://video.example.invalid/' + 'a'.repeat(1200)];
    for (const value of invalid) {
        assert.throws(() => normalize({ ...internship, portfolio_url: value }), /INVALID_RECRUITMENT_DETAILS/);
        assert.throws(() => normalize({ ...internship, video_urls: [...videos.slice(0, 3), value] }), /INVALID_RECRUITMENT_DETAILS/);
    }
    assert.throws(() => normalize({ ...internship, video_urls: 'not an array' }), /INVALID_RECRUITMENT_DETAILS/);
    assert.throws(() => normalize({ ...internship, video_urls: Array.from({ length: 13 }, (_, index) => `https://video.example.invalid/${index}`) }), /INVALID_RECRUITMENT_DETAILS/);
    assert.equal(details.safePortfolioUrl(' HTTP://VIDEO.EXAMPLE.INVALID/a#example '), 'http://video.example.invalid/a');
});

test('le dossier reste sous la limite JSONB existante et refuse les liens trop volumineux avant toute sauvegarde', () => {
    assert.ok(Buffer.byteLength(JSON.stringify(normalize(internship), null, 1), 'utf8') <= 6000);
    const tooLarge = { ...internship, video_urls: Array.from({ length: 8 }, (_, index) => `https://video.example.invalid/${index}?q=${'a'.repeat(800)}`) };
    assert.throws(() => normalize(tooLarge), /INVALID_RECRUITMENT_DETAILS/);
    assert.throws(() => normalize({ ...internship, school: '\ud800' }), /INVALID_RECRUITMENT_DETAILS/);
});

test('les informations de stage et chaque vidéo apparaissent dans les champs admin et le mail échappé', () => {
    const result = normalize({ ...internship, school: 'École & cinéma', portfolio_url: 'https://portfolio.example.invalid/?a=1&b=2' });
    const rows = details.fields(result, position);
    assert.deepEqual(rows.find(([key]) => key === 'Profil'), ['Profil', 'Stage']);
    assert.deepEqual(rows.find(([key]) => key === 'Durée du stage'), ['Durée du stage', '3 mois']);
    assert.deepEqual(rows.filter(([key]) => key.startsWith('Vidéo montée')).map(([, value]) => value), videos);
    const email = recruitmentEmail({ ...application, id: 'local-candidate', recruitment_details: result });
    assert.match(email.html, /École &amp; cinéma/);
    assert.match(email.html, /portfolio\.example\.invalid\/\?a=1&amp;b=2/);
    for (const video of videos) assert.ok(email.html.includes(video));
    assert.match(email.html, /Communication et réseaux/);
    assert.doesNotMatch(email.html, /Travail souhaité|Jours disponibles|Horaires souhaités|Les samedis|Précisions horaires/);
});

test('les dossiers communication historiques affichent uniquement les valeurs réellement connues sans disponibilités inventées', () => {
    const oldDetails = { ...base, workload: 'full_time', weekdays: ['monday'], periods: ['morning'], saturday: false,
        hours_note: 'Ancienne réponse masquée', communication: { profile: 'graduate', video_urls: videos.slice(0, 1) } };
    assert.deepEqual(details.fields(oldDetails, position), [['Début possible', '02/11/2026'], ['Profil', 'Diplômé(e)'], ['Vidéo montée 1', videos[0]]]);
    assert.deepEqual(details.fields(base, position), [['Début possible', '02/11/2026']]);
    assert.deepEqual(details.fields({ version: 1, communication: { profile: 'graduate' } }, position), [['Profil', 'Diplômé(e)']]);
});

test('le serveur ne sauvegarde et n’envoie rien pour un stage incomplet ou une tentative de contourner la fiche', async () => {
    for (const payload of [application,
        { ...application, recruitment_details: null },
        { ...application, recruitment_details: { ...base } },
        { ...application, recruitment_details: { ...base, communication: { ...internship, school: '' } } },
        { ...application, recruitment_details: { ...base, communication: { ...internship, video_urls: videos.slice(0, 3) } } },
        { ...application, recruitment_details: { ...base, communication: { ...internship, portfolio_url: '' } } },
        { ...application, recruitment_details: { ...base, communication: { profile: 'graduate', portfolio_url: '' } } },
        { ...application, recruitment_details: { ...base, communication: { ...internship, portfolio_url: 'javascript:alert(1)' } } }]) {
        const h = harness(), response = await h.handler(event(payload));
        assert.equal(response.statusCode, 400);
        assert.equal(JSON.parse(response.body).error, 'INVALID_RECRUITMENT_DETAILS');
        assert.equal(h.saved.length, 0); assert.equal(h.mailed.length, 0);
    }
});

test('le dépôt de stage valide est sauvegardé avec ses vidéos avant les deux mails existants', async () => {
    const h = harness(), response = await h.handler(event({ ...application, recruitment_details: { ...base, communication: internship } }));
    assert.equal(response.statusCode, 200);
    assert.equal(JSON.parse(response.body).notification_email_sent, true);
    assert.equal(JSON.parse(response.body).receipt_email_sent, true);
    assert.equal(h.saved.length, 1); assert.equal(h.mailed.length, 2);
    assert.deepEqual(Object.keys(h.saved[0].recruitment_details).sort(), ['communication', 'start_date', 'version']);
    assert.deepEqual(h.saved[0].recruitment_details.communication.video_urls, videos);
    assert.deepEqual(h.mailed[0][1].recruitment_details.communication, internship);
});

test('un diplômé peut déposer sans métadonnées de stage ou vidéo et conserve le circuit de candidature', async () => {
    const h = harness(), response = await h.handler(event({ ...application,
        recruitment_details: { ...base, communication: { ...internship, profile: 'graduate', video_urls: [] } } }));
    assert.equal(response.statusCode, 200); assert.equal(h.saved.length, 1); assert.equal(h.mailed.length, 2);
    assert.deepEqual(h.saved[0].recruitment_details.communication, { profile: 'graduate', portfolio_url: internship.portfolio_url, video_urls: [] });
});
