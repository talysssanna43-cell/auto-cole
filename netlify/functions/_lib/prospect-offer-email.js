'use strict';

const campaignCalendar = require('../../../assets/js/home-campaign');
const { getOffer } = require('../../../assets/js/seasonal-pack-offer');
const { getPackDefinition, getPurchaseBaseAmount, TARIF_PACK_PRICES_CENTS } = require('./catalog');
const { escapeHtml } = require('./exam-email');
const template = require('./prospect-offer-email-template');

const SITE = 'https://autoecolebreteuil.com';
const TARIFS = SITE + '/tarifs.html#permis-b';
const MASCOT = SITE + '/assets/campaigns/prospects/mascotte-breteuil.png';
const UNSUBSCRIBE = 'mailto:breteuilautoecole@gmail.com?subject=STOP%20Breteuil';
const DAY = 86400000;
const DEFAULT_PACKS = ['tarif-chill-auto-13', 'tarif-chill-20'];

// Approved copy and palettes from the prospect email preview.
const palettes = {
    standard: {
        outer: '#eeedeb', paper: '#fffdf9', panel: '#f2efec', rule: '#ddd7d4',
        ink: '#241a21', copy: '#574952', accent: '#f00078', onAccent: '#101010',
    },
    noel: {
        outer: '#d7ebfa', paper: '#f4fbff', panel: '#e7f2fb', rule: '#bfd5e5',
        ink: '#21384b', copy: '#445b70', accent: '#e60021', onAccent: '#ffffff',
    },
    'nouvel-an': {
        outer: '#ffe7a3', paper: '#fff9e5', panel: '#fff0c5', rule: '#edcc77',
        ink: '#34244b', copy: '#544860', accent: '#692bf4', onAccent: '#ffffff',
    },
    'saint-valentin': {
        outer: '#ffd0e7', paper: '#fff3f9', panel: '#ffe4f0', rule: '#f2b7d5',
        ink: '#570c37', copy: '#5f3148', accent: '#f00078', onAccent: '#101010',
    },
    paques: {
        outer: '#d9f4ae', paper: '#f7fff0', panel: '#e7f8cc', rule: '#bfdf9a',
        ink: '#164438', copy: '#315443', accent: '#00a447', onAccent: '#102716',
    },
    halloween: {
        outer: '#000000', paper: '#000000', panel: '#18120e', rule: '#422710',
        ink: '#fff9f2', copy: '#f5e5d5', accent: '#ff7900', onAccent: '#080808',
    },
};
const easter = {
    label: 'Pâques', stamp: ['JOYEUSES', 'PÂQUES'], headline: ['Un permis', 'à croquer !'],
    line: 'À Pâques, prends la route avec Breteuil.',
    art: 'paques-2027/paques-v3-1280.webp',
};
const campaigns = {
    standard: {
        label: 'Breteuil · hors fête', headline: ['Ton permis B.', 'À ton rythme.'],
        line: 'Prépare ton permis à Marseille avec l’équipe Breteuil.', badge: 'PERMIS B',
        subject: 'Suite à ton appel, découvre les packs permis B chez Breteuil',
    },
    'black-friday': {
        label: 'Black Friday', stamp: ['BLACK', 'FRIDAY'], headline: ['Ton permis.', 'Ta liberté.'],
        line: 'Le Black Friday chez Breteuil à Marseille !',
    },
    noel: {
        label: 'Noël', stamp: ['JOYEUX', 'NOËL'], headline: ['À Noël, passe', 'ton permis !'],
        line: 'Pour Noël, fais le premier pas vers ton permis à Marseille.',
        art: 'noel-2026/noel-paysage-neige-v2-1280.webp',
    },
    'nouvel-an': {
        label: 'Nouvel An', stamp: ['BONNE', 'ANNÉE'], headline: ['Il est temps de', 'passer ton permis !'],
        line: (year) => `Et si ton permis était ton premier projet de ${year} ?`,
        art: 'nouvel-an/nouvel-an-annuel-1280.webp',
    },
    'saint-valentin': {
        label: 'Saint-Valentin', stamp: ['SAINT', 'VALENTIN'], headline: ['Et si tu offrais', 'le permis ?'],
        line: 'Pour la Saint-Valentin, offre un premier pas vers le permis.',
        art: 'saint-valentin-2027/saint-valentin-v1-1280.webp',
    },
    paques: easter,
    'paques-printemps': {
        ...easter, option: 'Pâques · vacances de printemps',
        line: 'Profite des vacances de printemps pour préparer ton permis.',
    },
    halloween: {
        label: 'Halloween', stamp: ['HALLOWEEN', ''], headline: ['Même pas peur', 'de passer ton permis !'],
        line: 'Pour Halloween, lance-toi sur la route à Marseille.',
        art: 'halloween/halloween-v3-1280.webp',
    },
};
const offers = {
    chill: {
        label: 'Chill',
        tagline: 'Le pack permis le plus économique',
        intro: 'notre formule la plus économique pour apprendre à ton rythme',
        benefit: 'à ton rythme',
        feature: 'Cours à organiser à ton rythme',
    },
    premium: {
        label: 'Premium',
        tagline: 'Un planning souple pour préparer ton passage à l’examen',
        intro: 'une formule pour garder un planning souple et préparer ton passage à l’examen avec ton moniteur',
        benefit: 'au planning souple',
        feature: 'Prépare ton passage à l’examen avec ton moniteur',
    },
    accelere: {
        label: 'Accéléré',
        tagline: 'Tes cours regroupés sur un mois',
        intro: 'une formule qui regroupe tes cours sur un mois planifié avec l’équipe',
        benefit: 'sur un mois',
        feature: 'Créneaux le samedi selon les disponibilités',
    },
};

const PROSPECT_OFFER_CATEGORIES = Object.freeze({
    accelere: {
        label: 'Permis accéléré',
        tagline: 'Tes cours regroupés sur un mois, en boîte manuelle ou automatique.',
        featuredTagline: 'Tes cours rapprochés, ton planning sur un mois.',
        featuredBenefits: [
            { label: 'Formation en 30 jours', emphasis: true },
            {
                label: 'Convocation à l’examen sous 30 jours',
                emphasis: true,
                note: 'sous réserve du niveau validé par le moniteur et des places disponibles',
            },
            { label: 'Évaluation initiale et formation au code incluses' },
        ],
        benefit: 'sur un mois',
        bases: ['accelere', 'accelere-auto'],
        featuredPackIds: ['tarif-accelere-auto-13', 'tarif-accelere-20'],
        path: '/tarifs.html?formation=accelere#permis-b',
    },
    manuelle: {
        label: 'Permis B en boîte manuelle',
        tagline: 'Compare les formules Chill, Premium et Accéléré.',
        benefit: 'en boîte manuelle',
        bases: ['chill', 'premium', 'accelere'],
        path: '/tarifs.html?formation=permis&transmission=manual#permis-b',
    },
    automatique: {
        label: 'Permis B en boîte automatique',
        tagline: 'Compare les formules Chill, Premium et Accéléré.',
        benefit: 'en boîte automatique',
        bases: ['chill-auto', 'premium-auto', 'accelere-auto'],
        path: '/tarifs.html?formation=permis&transmission=auto#permis-b',
    },
    accompagnee: {
        label: 'Conduite accompagnée',
        tagline: 'Formation dès 15 ans, avec le rendez-vous préalable inclus.',
        featuredTagline: 'Prépare ton permis avec ton accompagnateur.',
        featuredBenefits: [
            { label: 'Formation dès 15 ans', emphasis: true },
            { label: 'Rendez-vous préalable avec ton accompagnateur inclus', emphasis: true },
            { label: 'Évaluation initiale et préparation au code incluses' },
        ],
        benefit: 'dès 15 ans',
        packIds: ['tarif-aac-20', 'tarif-aac-auto-13'],
        featuredPackIds: ['tarif-aac-auto-13', 'tarif-aac-20'],
        path: '/conduite-accompagnee.html',
    },
    supervisee: {
        label: 'Conduite supervisée',
        tagline: 'Entraîne-toi avec ton accompagnateur après la formation initiale.',
        featuredBenefits: [
            { label: 'Formation dès 18 ans', emphasis: true },
            { label: 'Rendez-vous préalable avec ton accompagnateur inclus', emphasis: true },
            { label: 'Évaluation initiale et préparation au code incluses' },
        ],
        benefit: 'dès 18 ans',
        featuredPackIds: ['tarif-supervisee-auto-13', 'tarif-supervisee-20'],
        path: '/tarifs.html?formation=aac#conduite-accompagnee',
    },
    'sans-permis': {
        label: 'Voiture sans permis (AM)',
        tagline: 'Permis Young avec la formation au code et la pratique.',
        benefit: 'Permis AM',
        packIds: ['am'],
        path: '/inscription.html?pack=am',
        action: 'S’inscrire au permis AM',
    },
    intensif: {
        label: 'Permis intensif (Express)',
        tagline: 'Formation de 1 à 7 jours, avec présentation et accompagnement à l’examen.',
        benefit: 'de 1 à 7 jours',
        bases: ['express', 'express-auto'],
        path: '/permis-intensif.html#demande',
        action: 'Demander des dates',
        requiresApproval: true,
        packLabel: 'Pack Express',
    },
});

const PROSPECT_OFFER_COURSE_COUNTS = Object.freeze({
    manuelle: Object.freeze({ defaultCount: 20, counts: Object.freeze([5, 10, 20]) }),
    automatique: Object.freeze({ defaultCount: 13, counts: Object.freeze([5, 10, 13]) }),
});

const blackFridayPalette = {
    outer: '#111111', paper: '#1e1e1e', panel: '#2b2b2b', rule: '#262626',
    ink: '#ffffff', copy: '#e0e0e0', accent: '#f00078', onAccent: '#101010',
};

const transmissionBadges = {
    automatique: { background: '#2563eb', ink: '#ffffff' },
    manuelle: { background: '#38bdf8', ink: '#082f49' },
};

function campaignAt(now) {
    const offer = getOffer(now);
    if (!offer) return { id: 'standard' };

    const day = campaignCalendar.parisDate(now);
    let firstDay = Date.parse(`${day}T12:00:00Z`);
    while (campaignCalendar.resolve({ now: new Date(firstDay - DAY) }) === offer.id) firstDay -= DAY;
    const { year } = campaignCalendar.select({ now });
    const start = campaignCalendar.parisDate(new Date(firstDay));
    const end = campaignCalendar.parisDate(new Date(offer.endsAt - 1));
    const spring = offer.id === 'paques' && Date.parse(`${day}T12:00:00Z`)
        > Date.parse(`${campaignCalendar.easterSunday(Number(day.slice(0, 4)))}T12:00:00Z`) + 2 * DAY;
    return { id: offer.id, year, start, end, spring };
}

function formatDate(day, options) {
    return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', timeZone: 'UTC', ...options })
        .format(new Date(`${day}T12:00:00Z`)).replace(/^1(?= |$)/, '1er');
}

function formatConditions({ start, end }) {
    if (!end) return 'Prix TTC pour le pack indiqué.';
    const until = formatDate(end, { month: 'long', year: 'numeric' });
    if (start === end) return `Tarif TTC valable le ${until}.`;
    const firstOptions = start.slice(0, 7) === end.slice(0, 7) ? {} : { month: 'long' };
    if (start.slice(0, 4) !== end.slice(0, 4)) firstOptions.year = 'numeric';
    return `Tarif TTC valable du ${formatDate(start, firstOptions)} au ${until} inclus.`;
}

function packFor(id, now) {
    const match = /^tarif-(chill|premium|accelere)(-auto)?-\d+$/.exec(typeof id === 'string' ? id.trim() : '');
    if (!match) return null;
    const definition = getPackDefinition(match[0]);
    if (!definition) return null;
    const cents = getPurchaseBaseAmount({}, definition.id, { offerAt: now });
    const auto = Boolean(match[2]);
    return {
        family: match[1],
        courses: definition.hours,
        gearbox: auto ? 'automatique' : 'manuelle',
        transmission: auto ? 'BOÎTE AUTO' : 'BOÎTE MANUELLE',
        cents,
        url: `${SITE}/inscription.html?pack=${definition.id}`,
    };
}

function priceLabel(cents) {
    return new Intl.NumberFormat('fr-FR', {
        style: 'currency', currency: 'EUR', minimumFractionDigits: cents % 100 === 0 ? 0 : 2,
    }).format(cents / 100);
}

function categoryPacks(group, now, courseCount, useFeaturedPacks) {
    const fixedPackIds = useFeaturedPacks ? group.featuredPackIds : group.packIds;
    const ids = fixedPackIds ?? group.bases?.flatMap(base => {
        const counts = courseCount == null ? Object.keys(TARIF_PACK_PRICES_CENTS[base]) : [courseCount];
        return counts.map(courses => `tarif-${base}-${courses}`);
    }) ?? group.featuredPackIds;
    return ids.map(id => {
        const definition = getPackDefinition(id);
        const price = getPurchaseBaseAmount({}, id, { offerAt: now });
        const originalPrice = definition.amounts[0];
        const gearbox = definition.transmissions[0] === 'auto' ? 'automatique' : 'manuelle';
        const family = offers[definition.basePack?.replace(/-auto$/, '')];
        const regularName = id === 'am' ? 'Permis Young' : family ? `Pack ${family.label}` : group.packLabel ?? group.label;
        const regularDetail = id === 'am' ? `${definition.hours} cours` : `${definition.hours} cours · boîte ${gearbox}`;
        return {
            name: useFeaturedPacks ? `Boîte ${gearbox}` : regularName,
            detail: useFeaturedPacks ? `${definition.hours} cours de conduite` : regularDetail,
            badge: useFeaturedPacks ? transmissionBadges[gearbox] : null,
            price,
            reduced: price < originalPrice,
            url: group.requiresApproval ? '' : `${SITE}/inscription.html?pack=${encodeURIComponent(id)}`,
        };
    });
}

function preferencesUrl(value) {
    try {
        const url = new URL(value);
        if (url.origin === SITE && url.pathname === '/.netlify/functions/prospect-email-preferences' && url.searchParams.get('token')) {
            return url.href;
        }
    } catch {
        // Use the direct address for messages without a saved prospect record.
    }
    return UNSUBSCRIBE;
}

function fill(source, values, fragments = {}) {
    return source.replace(/{{([a-zA-Z]+)}}/g, (_placeholder, key) => {
        if (Object.hasOwn(fragments, key)) return fragments[key];
        if (!Object.hasOwn(values, key)) throw new Error(`Missing prospect email template value: ${key}`);
        return escapeHtml(values[key]);
    });
}

function stampHtml(current, colors) {
    if (!current.stamp) return '';
    const firstStyle = 'padding:0 6px;font-size:32px;line-height:35px;transform:rotate(3deg);';
    const first = `<span class="stamp" style="display:inline-block;${firstStyle}background-color:${colors.accent};color:${colors.onAccent};">${escapeHtml(current.stamp[0])}</span>`;
    const second = current.stamp[1]
        ? `<br><span class="stamp" style="display:inline-block;margin-left:12px;padding:0 6px;border:2px solid ${colors.accent};color:${colors.accent};font-size:32px;line-height:35px;transform:rotate(-3deg);">${escapeHtml(current.stamp[1])}</span>`
        : '';
    return `<div style="margin:0 0 20px;font-weight:900;letter-spacing:-0.025em;">
          ${first}${second}
        </div>`;
}

function heroStyle(current, background) {
    if (!current.art) return `background-color:${background};`;
    const rgb = background.slice(1).match(/../g).map(value => parseInt(value, 16)).join(',');
    return `background-color:${background};background-image:linear-gradient(90deg, ${background} 0%, rgba(${rgb},.98) 25%, rgba(${rgb},.9) 44%, rgba(${rgb},.08) 77%), url('${SITE}/assets/campaigns/${current.art}');background-size:cover;background-position:center;background-repeat:no-repeat;`;
}

function categoryButton(url, label, ariaLabel, colors) {
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
        <td align="center" bgcolor="${colors.accent}" style="background-color:${colors.accent};border-radius:99px;">
          <a href="${escapeHtml(url)}" aria-label="${escapeHtml(ariaLabel)}" style="display:block;padding:12px 7px;color:${colors.onAccent};font-size:15px;line-height:20px;font-weight:900;text-decoration:none;border-radius:99px;">${escapeHtml(label)}</a>
        </td>
      </tr></table>`;
}

function renderCategoryCards(packs, values, colors, campaign, group) {
    const cardRows = [];
    for (let index = 0; index < packs.length; index += 3) {
        const row = packs.slice(index, index + 3);
        const cells = row.map(pack => {
            const button = pack.url
                ? categoryButton(pack.url, 'Je m’inscris →', `S’inscrire · ${pack.name} · ${pack.detail}`, colors)
                : '';
            return fill(template.categoryPriceCard, {
                ...values, cardWidth: `${100 / row.length}%`, packName: pack.name,
                offerDetail: pack.detail, price: priceLabel(pack.price),
                badgeBackground: pack.badge?.background ?? colors.accent,
                badgeInk: pack.badge?.ink ?? colors.onAccent,
            }, {
                // A seasonal rate alone does not establish the actual prior reference price.
                comparison: pack.reduced
                    ? `<p style="margin:0 0 3px;color:${colors.ink};font-size:11px;line-height:15px;">Offre ${escapeHtml(campaign.label)}</p>`
                    : '',
                cardAction: button
                    ? `<tr><td align="center" class="category-card-action" style="padding:3px 8px 12px;">${button}</td></tr>`
                    : '',
            });
        }).join('');
        cardRows.push(fill(template.categoryCardRow, {}, { cells }));
    }
    return fill(template.categoryCardSection, values, {
        cards: cardRows.join(''),
        categoryBenefits: group.featuredBenefits
            ? fill(template.categoryBenefits, values, {
                items: group.featuredBenefits.map(({ label, emphasis, note }) => {
                    const title = emphasis
                        ? `<strong style="color:${values.benefitGreen};font-weight:800;">${escapeHtml(label)}</strong>`
                        : escapeHtml(label);
                    return fill(template.categoryBenefit, values, {
                        featureText: note ? `${title}, ${escapeHtml(note)}` : title,
                    });
                }).join(''),
            })
            : '',
        categoryAction: group.requiresApproval
            ? categoryButton(values.heroUrl, group.action ?? 'Demander des dates', 'Demander des dates pour le permis Express', colors)
            : '',
    });
}

function buildProspectOfferEmail({ firstName, packId, category, courseCount, now = new Date(), source, unsubscribeUrl, partner, legacyCategoryLayout = false } = {}) {
    if (category != null && !Object.hasOwn(PROSPECT_OFFER_CATEGORIES, category)) throw new Error('INVALID_OFFER_CATEGORY');
    if (courseCount != null && !PROSPECT_OFFER_COURSE_COUNTS[category]?.counts.includes(courseCount)) {
        throw new Error('INVALID_OFFER_COURSE_COUNT');
    }
    const group = PROSPECT_OFFER_CATEGORIES[category];
    const useFeaturedPacks = Boolean(group?.featuredPackIds && !legacyCategoryLayout);
    const groupPacks = group ? categoryPacks(group, now, courseCount, useFeaturedPacks) : [];
    const period = campaignAt(now);
    const standard = period.id === 'standard';
    const current = campaigns[period.spring ? 'paques-printemps' : period.id];
    const colors = palettes[period.id] ?? blackFridayPalette;
    const darkTheme = period.id === 'black-friday' || period.id === 'halloween';
    const style = {
        ...colors,
        benefitGreen: darkTheme ? '#86efac' : '#11633a',
        benefitCheckInk: darkTheme ? '#0d2115' : '#ffffff',
        bodyCopy: colors.copy,
        softCopy: period.id === 'black-friday' ? '#d6d6d6' : colors.copy,
        mutedCopy: period.id === 'black-friday' ? '#c8c8c8' : colors.copy,
        footerCopy: period.id === 'black-friday' ? '#b3b3b3' : colors.copy,
    };
    const chosenPack = group ? null : packFor(packId, now);
    const needsGearbox = Boolean(partner && !chosenPack);
    const offer = offers[chosenPack?.family ?? 'chill'];
    const pack = needsGearbox ? 'Permis B' : `Pack ${offer.label}`;
    const cards = group || needsGearbox ? [] : chosenPack ? [chosenPack] : DEFAULT_PACKS.map(id => packFor(id, now));
    const phone = ['admin', 'phone', 'manual', 'after-call'].includes(source);
    const codeCustomer = source === 'code-customer';
    const defaultSubject = standard
        ? (codeCustomer ? 'Du code à la conduite avec Breteuil' : phone ? current.subject : 'Ton projet permis B avec l’Auto-École Breteuil')
        : `Ton offre ${current.label} chez Breteuil${phone ? ' après notre appel' : ''}`;
    const subject = partner?.subject ?? defaultSubject;
    const name = String(firstName ?? '').trim().replace(/\s+/g, ' ').slice(0, 100);
    const salutation = partner || codeCustomer ? 'Bonjour' : 'Hello';
    const greeting = name ? `${salutation} ${name},` : `${salutation},`;
    const thanks = partner?.message ?? (codeCustomer
        ? 'Tu prépares déjà le code chez Breteuil. Découvre nos formules pour poursuivre avec la conduite.'
        : phone ? 'Merci pour ton appel\u00a0!' : 'Merci pour ton intérêt pour l’Auto-École Breteuil\u00a0!');
    const intro = needsGearbox ? 'Dis-nous quelle boîte t’intéresse ou compare les deux formules.' : `Voici le ${pack}, ${offer.intro}.`;
    const hasOfferPrice = group
        ? groupPacks.some(card => card.reduced)
        : !partner || (chosenPack && chosenPack.cents < getPurchaseBaseAmount({}, packId));
    const deadline = period.end && hasOfferPrice ? `Jusqu’au ${formatDate(period.end, { month: 'long' })}` : '';
    const conditions = needsGearbox ? '' : formatConditions(deadline ? period : {});
    const heroBackground = standard ? colors.outer : colors.paper;
    const unsubscribe = preferencesUrl(unsubscribeUrl);
    const unsubscribeLabel = partner ? 'Arrêter les relances par e-mail' : 'Se désinscrire de nos e-mails';
    const lessonDuration = partner ? ' de 45 min' : '';
    const terms = cards.length === 0 ? '' : chosenPack
        ? `${pack} avec préparation au code et ${chosenPack.courses} cours${lessonDuration} en boîte ${chosenPack.gearbox}.`
        : `${pack} avec préparation au code et ${cards[0].courses} cours en auto ou ${cards[1].courses} cours en manuelle.`;
    const evaluation = partner && chosenPack ? 'Le nombre total de cours dépend de ton évaluation de départ.' : '';

    const values = {
        ...style,
        subject,
        preheader: needsGearbox ? 'Choisis la formule qui te convient pour préparer ton permis à Marseille.' : !deadline
            ? `Retrouve le tarif TTC, les cours et le lien d’inscription pour ton ${pack}.`
            : `Ton ${pack} chez Breteuil · ${current.label}, ${deadline.toLowerCase()}.`,
        heroClass: standard ? 'hero-standard' : (current.art ? 'hero-seasonal' : ''),
        heroBackground,
        heroStyle: heroStyle(current, heroBackground),
        headlineSize: standard ? 36 : 27,
        headlineLineHeight: standard ? 40 : 30,
        headlineFirst: current.headline[0],
        headlineSecond: current.headline[1],
        pack,
        heroDetail: chosenPack ? `boîte ${chosenPack.gearbox}` : 'auto ou manuelle',
        heroPrefix: chosenPack ? 'TTC' : 'Dès',
        heroPrice: cards.length ? priceLabel(Math.min(...cards.map(card => card.cents))) : '',
        campaignLine: typeof current.line === 'function' ? current.line(period.year) : current.line,
        heroUrl: chosenPack?.url ?? TARIFS,
        heroLink: chosenPack ? `Choisir mon ${pack}\u00a0→` : needsGearbox ? 'Comparer auto et manuelle\u00a0→' : `Voir les packs ${offer.label}\u00a0→`,
        terms,
        conditions,
        greeting,
        thanks,
        intro,
        validity: [deadline ? `Ces tarifs sont valables ${deadline.toLowerCase()}.` : '', evaluation].filter(Boolean).join(' '),
        benefit: offer.benefit,
        tagline: offer.tagline,
        feature: offer.feature,
        unsubscribeUrl: unsubscribe,
        unsubscribeLabel,
        learningSummary: 'Tu suis tes progrès dans ton espace élève et l’équipe t’aide à préparer la suite à chaque étape.',
        codeBenefitFirst: 'Préparation',
        codeBenefitSecond: 'au code',
    };
    const packCards = cards.map(card => fill(template.card, {
        ...style,
        cardWidth: chosenPack ? '100%' : '48.5%',
        transmission: card.transmission,
        courses: card.courses,
        lessonDuration,
        badge: current.badge ?? current.label.toLocaleUpperCase('fr'),
        price: priceLabel(card.cents),
        packUrl: card.url,
        packAction: `Choisir le ${pack} boîte ${card.gearbox}`,
    })).join('<td width="3%" style="font-size:0;">&nbsp;</td>');
    const groupConditions = group?.requiresApproval
        ? 'À partir de 18 ans et avec le code déjà obtenu. L’agence valide le dossier et le calendrier avant inscription.'
        : '';
    const categoryCards = group && !legacyCategoryLayout;
    const reductionTerms = group && deadline
        ? formatConditions(period).replace('Tarif TTC valable', categoryCards ? 'Tarifs de fête valables' : 'Remises signalées valables')
        : '';
    if (group) {
        const groupTitle = courseCount == null ? group.label : `${group.label} · ${courseCount} cours`;
        Object.assign(values, {
            subject: deadline
                ? `${groupTitle} · nos offres ${current.label} chez Breteuil`
                : codeCustomer ? `${groupTitle} · du code à la conduite chez Breteuil`
                    : `${groupTitle} · suite à ton appel chez Breteuil`,
            preheader: `Retrouve les tarifs TTC et les démarches pour la formation « ${groupTitle} ».`,
            headlineFirst: deadline ? current.headline[0] : 'Nos formules',
            headlineSecond: deadline ? current.headline[1] : 'de conduite',
            pack: group.label,
            heroDetail: courseCount == null ? '' : `${courseCount} cours`,
            heroPrefix: groupPacks.length === 1 ? 'TTC' : 'Dès',
            heroPrice: priceLabel(Math.min(...groupPacks.map(card => card.price))),
            campaignLine: deadline ? values.campaignLine : 'Auto-École Breteuil à Marseille',
            heroUrl: SITE + group.path,
            heroLink: group.action ?? 'Voir les formules',
            intro: 'Voici les formules correspondant à ton projet.',
            terms: groupConditions,
            conditions: reductionTerms,
            validity: '',
            benefit: group.benefit,
            tagline: courseCount == null
                ? (useFeaturedPacks ? (group.featuredTagline ?? group.tagline) : group.tagline)
                : `Compare les formules Chill, Premium et Accéléré pour ${courseCount} cours.`,
            learningSummary: group.requiresApproval ? '' : values.learningSummary,
            codeBenefitFirst: group.requiresApproval ? 'Code de la route' : values.codeBenefitFirst,
            codeBenefitSecond: group.requiresApproval ? 'déjà obtenu' : values.codeBenefitSecond,
        });
    }

    const rows = legacyCategoryLayout ? groupPacks.map(card => fill(template.categoryRow, {
        ...style,
        offerDetail: card.detail,
        price: priceLabel(card.price),
    }, {
        offerName: card.url
            ? `<a href="${escapeHtml(card.url)}" aria-label="Inscription · ${escapeHtml(card.name)} · ${escapeHtml(card.detail)}" style="color:${colors.ink};font-weight:700;text-decoration:underline;">${escapeHtml(card.name)}</a>`
            : `<strong>${escapeHtml(card.name)}</strong>`,
        reduction: card.reduced
            ? `<br><span style="color:${style.softCopy};font-size:11px;">Offre ${escapeHtml(current.label)}</span>`
            : '',
    })).join('') : '';
    const stamp = group && !deadline ? campaigns.standard : current;
    const html = fill(categoryCards ? template.categoryCardDocument : template.document, values, {
        stamp: stampHtml(stamp, colors),
        mascot: current.art ? '' : `<img src="${MASCOT}" alt="Mascotte de l’Auto-École Breteuil" width="184" style="display:block;width:100%;max-width:184px;height:auto;border:0;filter:drop-shadow(${standard ? '0 8px 12px rgba(36,26,33,.2)' : '0 8px 16px #101010'});">`,
        deadlineRow: deadline ? `<p style="margin:14px 0 8px;color:${colors.ink};font-size:17px;line-height:22px;font-weight:700;">${escapeHtml(deadline)}</p>` : '',
        heroPriceCell: needsGearbox ? '' : fill(template.heroPriceCell, values),
        packSection: categoryCards ? renderCategoryCards(groupPacks, values, colors, current, group)
            : group ? fill(template.categoryOffers, values, { rows })
            : needsGearbox ? '' : fill(template.packSection, values, { cards: packCards }),
    });

    if (group) {
        const text = [
            greeting,
            `${thanks} ${values.intro}`,
            group.label,
            values.tagline,
            ...(useFeaturedPacks ? group.featuredBenefits.map(({ label, note }) => note ? `${label}, ${note}` : label) : []),
            ...groupPacks.map(card => [
                `${card.name} · ${card.detail} · ${priceLabel(card.price)} TTC${card.reduced ? ` · Offre ${current.label}` : ''}`,
                card.url,
            ].filter(Boolean).join('\n')),
            groupConditions,
            reductionTerms,
            `${values.heroLink} : ${values.heroUrl}`,
            `Une question ? ${SITE}/contact.html`,
            'Auto-École Breteuil · 1A rue Édouard Delanglade, 13006 Marseille',
            `${unsubscribeLabel} : ${unsubscribe}`,
        ].filter(Boolean).join('\n\n');
        return { subject: values.subject, html, text, campaign: period.id };
    }

    const text = [
        greeting,
        `${thanks} ${intro}`,
        terms,
        ...cards.map(card => `Boîte ${card.gearbox} · ${card.courses} cours${partner ? ` de conduite${lessonDuration}` : ''} · ${priceLabel(card.cents)} TTC\n${card.url}`),
        ...(needsGearbox ? [`Comparer les packs : ${TARIFS}`] : []),
        conditions,
        ...(evaluation ? [evaluation] : []),
        `Une question ? ${SITE}/contact.html`,
        'Auto-École Breteuil · 1A rue Édouard Delanglade, 13006 Marseille',
        `${unsubscribeLabel} : ${unsubscribe}`,
    ].filter(Boolean).join('\n\n');
    return { subject, html, text, campaign: period.id };
}

module.exports = { buildProspectOfferEmail, PROSPECT_OFFER_CATEGORIES, PROSPECT_OFFER_COURSE_COUNTS };
