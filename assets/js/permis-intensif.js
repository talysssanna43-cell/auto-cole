(() => {
  const travelPacks = [
    { courses: 5, days: 1, nights: 0, manual: 999, auto: 1099, schedule: ['Jour 1 : 5 cours, puis examen'] },
    { courses: 8, days: 2, nights: 1, manual: 1199, auto: 1299, schedule: ['Jour 1 : 5 cours', 'Jour 2 : 3 cours, puis examen'] },
    { courses: 10, days: 2, nights: 1, manual: 1299, auto: 1399, schedule: ['Jour 1 : 5 cours', 'Jour 2 : 5 cours, puis examen'] },
    { courses: 13, days: 3, nights: 2, manual: 1499, auto: 1599, schedule: ['Jour 1 : 5 cours', 'Jour 2 : 5 cours', 'Jour 3 : 3 cours, puis examen'] },
    { courses: 20, days: 4, nights: 3, manual: 1999, auto: 2099, schedule: ['Jour 1 : 5 cours', 'Jour 2 : 5 cours', 'Jour 3 : 5 cours', 'Jour 4 : 5 cours, puis examen'] }
  ];
  const localPacks = [
    { courses: 5, days: 1, nights: 0, manual: 699, auto: 799, schedule: ['Jour 1 : 5 cours, puis examen'] },
    { courses: 8, days: 2, nights: 0, manual: 999, auto: 1099, schedule: ['Jour 1 : 5 cours', 'Jour 2 : 3 cours, puis examen'] },
    { courses: 10, days: 2, nights: 0, manual: 1199, auto: 1299, schedule: ['Jour 1 : 5 cours', 'Jour 2 : 5 cours, puis examen'] },
    { courses: 13, days: 3, nights: 0, manual: 1299, auto: 1399, schedule: ['Jour 1 : 5 cours', 'Jour 2 : 5 cours', 'Jour 3 : 3 cours, puis examen'] },
    { courses: 20, days: 7, nights: 0, manual: 1799, auto: null, schedule: ['20 cours répartis sur une semaine', 'Passage à l’examen en fin de programme'] }
  ];
  let packs = localPacks;
  let cards = [];
  const money = new Intl.NumberFormat('fr-FR');
  const grid = document.getElementById('intensive-packs');
  const packSelect = document.getElementById('pack');
  const mode = () => document.querySelector('input[name="transmission"]:checked').value;
  // The stay packages are retained for 2027, but are not offered on this page.
  const withStay = () => false;
  const check = '<i class="fas fa-check-circle" aria-hidden="true"></i>';

  function card(pack) {
    const courseButtons = packs.map((item) => `<button class="hour-option${item.courses === pack.courses ? ' selected' : ''}" type="button" data-go-to="${item.courses}" aria-label="Voir le pack de ${item.courses} cours" ${item.courses === pack.courses ? 'aria-current="true"' : ''}><span class="hour-number">${item.courses}</span><span class="hour-label">cours</span></button>`).join('');
    const hotel = pack.nights
      ? `<li><i class="fas fa-hotel" aria-hidden="true"></i><span>${pack.nights} nuit${pack.nights > 1 ? 's' : ''} d'hôtel comprise${pack.nights > 1 ? 's' : ''}</span></li>`
      : pack.days === 1 ? `<li>${check}<span>Examen du permis le jour même</span></li>` : '';
    const days = pack.schedule.map((day) => `<li>${check}<span>${day}</span></li>`).join('');
    return `<article class="pricing-card${pack.courses === 10 ? ' popular' : ''}" data-courses="${pack.courses}" data-manual="${pack.manual}" data-auto="${pack.auto}">
      <div class="card-header"><h3>Permis Express</h3><div class="pricing-vehicle"><img src="assets/performance/acceuil-hero-480-b3021412535f.webp" width="480" height="269" alt="Citroën C3 Auto-École Breteuil" loading="lazy" decoding="async"></div><p class="card-subtitle">${pack.days === 7 ? '1 semaine de formation' : `${pack.days} jour${pack.days > 1 ? 's' : ''} de formation`}</p><p class="card-highlight">${pack.days === 7 ? 'Examen en fin de programme' : `Examen le jour ${pack.days}`}</p></div>
      <div class="hours-selector" role="group" aria-label="Choisir le nombre de cours">${courseButtons}</div>
      <div class="price-display"><div class="price-top-row"><div class="price-promo-copy"><span class="price-label">Super Promo <button type="button" class="info-tooltip course-info" aria-label="Information sur le tarif promotionnel" aria-expanded="false">i<span class="tooltip-text" role="tooltip">Prix promotionnel affiché pour l'agence Auto-École Breteuil.</span></button></span><span class="price-prefix">à partir de</span></div><div class="price-right"><span class="old-price">${money.format(pack[mode()] + 100)}€</span><p class="price-note">prix public</p></div></div><div class="price"><span class="price-amount">${money.format(pack[mode()])}</span><span class="price-asterisk">€</span></div></div>
      <p class="features-title">Contenu du pack :</p><ul class="features-list">
        <li>${check}<span>${pack.courses} cours de conduite</span><button type="button" class="info-tooltip course-info" aria-label="Composition d'un cours" aria-expanded="false">i<span class="tooltip-text" role="tooltip">Chaque cours comprend 45 minutes de conduite effective et 15 minutes en ligne pour l’enseignement théorique et le bilan.</span></button></li>
        ${days}
        ${hotel}
        ${withStay() ? '<li><i class="fas fa-train" aria-hidden="true"></i><span>Billet de train aller-retour</span></li>' : ''}
        <li>${check}<span>Présentation à l'examen comprise</span></li>
        <li>${check}<span>Accompagnement à l'examen</span></li>
        <li>${check}<span>Contrôles théoriques et accès e-learning</span></li>
      </ul>
      <a class="card-cta ask" href="#demande">Demander ce pack</a>
    </article>`;
  }

  function renderPacks() {
    packs = (withStay() ? travelPacks : localPacks).filter((pack) => Number.isFinite(pack[mode()]));
    grid.setAttribute('aria-label', `${packs.length} packs Permis Express ${withStay() ? 'avec séjour' : 'sans séjour'}`);
    grid.innerHTML = packs.map(card).join('');
    cards = [...grid.querySelectorAll('.pricing-card')];
    const selectedPack = packSelect.value;
    packSelect.innerHTML = packs.map((pack) => `<option value="${pack.courses}">${pack.courses} cours · ${pack.days === 7 ? '1 semaine' : `${pack.days} jour${pack.days > 1 ? 's' : ''}`}</option>`).join('');
    packSelect.value = packs.some((pack) => String(pack.courses) === selectedPack) ? selectedPack : String(packs[packs.length - 1].courses);
    document.getElementById('stay-summary').hidden = !withStay();
    document.getElementById('stay-summary').textContent = withStay() ? 'Train aller-retour et hôtel selon le pack.' : '';
    document.querySelector('.offer-note').innerHTML = `${withStay() ? 'Chaque formule comprend le <strong>billet de train aller-retour</strong> depuis une gare définie selon votre lieu de vie. Les <strong>nuits d’hôtel</strong> sont incluses selon le pack. ' : 'Ces formules sont destinées aux personnes sur place, notamment pour un <strong>besoin professionnel urgent</strong>. '}Tous les packs comprennent la <strong>présentation et l’accompagnement à l’examen</strong>, les <strong>contrôles théoriques</strong> et l’<strong>accès e-learning</strong>. <strong>L’examen est prévu en fin de programme.</strong> La formation au code n’est pas comprise : le <strong>code doit déjà être obtenu</strong>. Un pack court suppose des acquis de conduite antérieurs. Inscription après validation du dossier et du calendrier.`;
    const process = document.querySelector('.process');
    process.querySelector('.eyebrow').textContent = withStay() ? 'Avant le départ' : 'Votre calendrier';
    process.querySelector('h2').textContent = withStay() ? 'Un séjour calé sur votre examen' : 'Un programme calé sur votre examen';
    process.querySelector('.steps > div:last-child h3').textContent = withStay() ? 'Valider le séjour' : 'Valider le programme';
    process.querySelector('.steps > div:last-child p').textContent = withStay() ? 'Le trajet, les nuits d’hôtel prévues et le planning sont confirmés avant toute inscription ou paiement.' : 'Le planning de conduite et la date d’examen sont confirmés avant toute inscription ou paiement.';
    document.querySelector('.enquiry > div > p:not(.eyebrow)').textContent = 'Précisez votre formule, votre boîte de vitesses et vos disponibilités. L’équipe vérifiera votre niveau et la faisabilité du programme avant de confirmer le planning.';
    document.querySelector('.enquiry .small-note').textContent = withStay() ? 'Train aller-retour et hôtel selon le pack. La gare de départ est déterminée selon votre lieu de vie.' : 'La présentation et l’accompagnement à l’examen sont compris dans chaque pack.';
    document.querySelector('label[for="departure"]').textContent = withStay() ? 'Ville et code postal de départ' : 'Ville et code postal';
    document.getElementById('departure').placeholder = withStay() ? 'Par exemple : Lyon 69003' : 'Par exemple : Marseille 13006';
    updatePrices();
  }

  function updatePrices() {
    const selectedMode = mode();
    cards.forEach((element, index) => {
      const price = packs[index][selectedMode];
      const knownPrice = Number.isFinite(price);
      const amount = element.querySelector('.price-amount');
      amount.textContent = knownPrice ? money.format(price) : 'Tarif à confirmer';
      amount.classList.toggle('price-pending', !knownPrice);
      element.querySelector('.price-asterisk').hidden = !knownPrice;
      element.querySelector('.price-prefix').hidden = !knownPrice;
      element.querySelector('.price-right').hidden = !withStay() || !knownPrice;
      element.querySelector('.price-label').firstChild.textContent = withStay() ? 'Super Promo ' : 'Tarif du pack ';
      element.querySelector('.price-label .course-info').hidden = !withStay();
      element.querySelector('.old-price').textContent = knownPrice ? `${money.format(price + 100)}€` : '';
    });
  }

  function showPack(courses) {
    const index = packs.findIndex((pack) => pack.courses === Number(courses));
    if (index < 0) return;
    cards[index].scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'start' });
    packSelect.value = String(courses);
  }

  document.querySelectorAll('input[name="transmission"]').forEach((input) => input.addEventListener('change', renderPacks));
  renderPacks();
  grid.addEventListener('click', (event) => {
    const info = event.target.closest('.course-info');
    if (info) {
      const open = info.getAttribute('aria-expanded') !== 'true';
      grid.querySelectorAll('.course-info[aria-expanded="true"]').forEach((button) => button.setAttribute('aria-expanded', 'false'));
      info.setAttribute('aria-expanded', String(open));
      return;
    }
    const courseButton = event.target.closest('[data-go-to]');
    if (courseButton) showPack(courseButton.dataset.goTo);
    const ask = event.target.closest('.ask');
    if (ask) packSelect.value = ask.closest('.pricing-card').dataset.courses;
  });
  document.addEventListener('click', (event) => {
    if (!event.target.closest('.course-info')) grid.querySelectorAll('.course-info[aria-expanded="true"]').forEach((button) => button.setAttribute('aria-expanded', 'false'));
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') grid.querySelectorAll('.course-info[aria-expanded="true"]').forEach((button) => button.setAttribute('aria-expanded', 'false'));
  });

  const enquiry = document.getElementById('intensive-enquiry');
  enquiry.insertAdjacentHTML('afterbegin', `<label for="prenom">Prénom</label><input id="prenom" autocomplete="given-name" required maxlength="100"><label for="nom">Nom</label><input id="nom" autocomplete="family-name" required maxlength="100"><label for="email">E-mail</label><input id="email" type="email" autocomplete="email" required maxlength="254"><label for="telephone">Téléphone</label><input id="telephone" type="tel" autocomplete="tel" required maxlength="30"><label for="birthdate">Date de naissance</label><input id="birthdate" type="date" autocomplete="bday" required><label for="examWish">Quand souhaitez-vous passer le permis ?</label><input id="examWish" placeholder="Date ou période souhaitée" required maxlength="200">`);
  enquiry.querySelector('.eligibility').insertAdjacentHTML('afterend', `<label class="eligibility"><input id="codeObtained" type="checkbox" required> J’ai déjà obtenu le code de la route.</label><label class="eligibility"><input id="requestConsent" type="checkbox" required> J’accepte d’être recontacté pour l’étude de ma demande. <a href="confidentialite.html">Confidentialité</a></label>`);
  enquiry.querySelector('button[type="submit"]').textContent = 'Envoyer ma demande';
  const feedback = enquiry.querySelector('.form-help');
  feedback.setAttribute('role', 'status');
  feedback.textContent = 'L’agence vous recontacte et accepte ou refuse votre demande. Aucun paiement ni compte créé avant acceptation. Après acceptation, vous recevez un lien pour vous inscrire et payer.';
  enquiry.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = enquiry.querySelector('button[type="submit"]');
    if (button.disabled) return;
    button.disabled = true;
    const value = id => document.getElementById(id).value.trim();
    try {
      const result = await fetch('/.netlify/functions/express-request', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        packId: `tarif-express${mode() === 'auto' ? '-auto' : ''}-${packSelect.value}`,
        prenom: value('prenom'), nom: value('nom'), email: value('email'), telephone: value('telephone'), birthdate: value('birthdate'),
        departure: value('departure'), dates: value('dates'), experience: value('experience'), examWish: value('examWish'),
        codeObtained: document.getElementById('codeObtained').checked, consent: document.getElementById('requestConsent').checked
      }) });
      const data = await result.json();
      if (!result.ok) throw new Error(data.message || 'Envoi impossible. Réessayez.');
      feedback.textContent = `Demande reçue (référence ${data.reference}). L’agence vous recontactera avant toute inscription ou paiement.`;
      button.textContent = 'Demande envoyée';
    } catch (error) { feedback.textContent = error.message; button.disabled = false; }
  });
})();
