'use strict';

// Inline mail layout from the approved prospect preview.
const document = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>{{subject}}</title>
<style>
@media screen and (max-width: 540px) {
  .hero-seasonal { background-position: 63% center !important; }
  .section-pad { padding-left: 16px !important; padding-right: 16px !important; }
  .hero-content { padding: 20px 12px 20px 18px !important; }
  .hero-art { padding-right: 10px !important; }
  .stamp { font-size: 24px !important; line-height: 27px !important; }
  .hero-standard .stamp { font-size: 11px !important; line-height: 16px !important; }
  .hero-title { font-size: 20px !important; line-height: 23px !important; }
  .hero-price { font-size: 39px !important; line-height: 42px !important; }
  .hero-price small { font-size: 12px !important; line-height: 15px !important; }
  .benefit { padding: 11px 3px !important; font-size: 12px !important; line-height: 16px !important; }
  .benefit-icon { width: 62px !important; height: 62px !important; line-height: 62px !important; font-size: 32px !important; }
  .offer-pad { padding-left: 7px !important; padding-right: 7px !important; }
  .pack-pad { padding-left: 5px !important; padding-right: 5px !important; }
  .pack-button { padding-left: 4px !important; padding-right: 4px !important; font-size: 14px !important; }
  .pack-label { padding-left: 5px !important; padding-right: 5px !important; }
}
@media screen and (max-width: 360px) {
  .hero-pack { font-size: 12px !important; line-height: 15px !important; }
  .hero-price { font-size: 33px !important; line-height: 37px !important; }
  .pack-label { font-size: 10px !important; }
  .pack-lessons { font-size: 12px !important; }
}
</style>
</head>
<body style="margin:0;padding:0;background-color:{{outer}};color:{{ink}};font-family:'StychCircular','Circular Std',Arial,Helvetica,sans-serif;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">{{preheader}}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{{outer}}" style="background-color:{{outer}};">
<tr><td align="center">
  <!--[if mso]><table role="presentation" width="600" align="center" cellpadding="0" cellspacing="0"><tr><td><![endif]-->
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{{paper}}" style="max-width:600px;margin:0 auto;background-color:{{paper}};color:{{ink}};font-family:'StychCircular','Circular Std',Arial,Helvetica,sans-serif;">

    <tr><td class="{{heroClass}}" bgcolor="{{heroBackground}}" style="{{heroStyle}}">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;">
      <tr><td width="60%" height="370" valign="middle" class="hero-content" style="height:370px;box-sizing:border-box;padding:20px 8px 20px 32px;">
        <p style="margin:0 0 18px;font-size:14px;line-height:20px;font-weight:700;color:{{ink}};">
          <img src="https://autoecolebreteuil.com/assets/favicon.png" alt="" width="22" height="22" style="vertical-align:middle;border:0;border-radius:5px;margin-right:5px;">
          Auto-École <strong>Breteuil</strong>
        </p>
        {{stamp}}
        <p class="hero-title" style="margin:0 0 13px;color:{{ink}};font-size:{{headlineSize}}px;line-height:{{headlineLineHeight}}px;font-weight:900;">
          <span>{{headlineFirst}}</span><br><span style="color:{{accent}};">{{headlineSecond}}</span>
        </p>
        <table role="presentation" cellpadding="0" cellspacing="0"><tr>
          <td class="hero-pack" style="padding-right:10px;color:{{ink}};font-size:14px;line-height:17px;font-weight:700;"><span>{{pack}}</span><br><span>{{heroDetail}}</span></td>
          {{heroPriceCell}}
        </tr></table>
      </td><td width="40%" align="right" valign="middle" class="hero-art" style="padding-right:20px;">
        {{mascot}}
      </td></tr></table>
    </td></tr>

    <tr><td align="center" class="section-pad" style="padding:4px 30px 24px;border-bottom:2px solid {{rule}};">
      <p style="margin:0 0 16px;color:{{ink}};font-size:18px;line-height:24px;font-weight:700;">{{campaignLine}}</p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="{{accent}}" style="background-color:{{accent}};border-radius:99px;">
        <a href="{{heroUrl}}" style="display:block;padding:18px 24px;border-radius:99px;color:{{onAccent}};font-family:'StychCircular','Circular Std',Arial,Helvetica,sans-serif;font-size:22px;line-height:26px;font-weight:900;text-align:center;text-decoration:none;">{{heroLink}}</a>
      </td></tr></table>
      {{deadlineRow}}
      <p style="margin:12px 0 0;color:{{mutedCopy}};font-size:12px;line-height:17px;"><span>{{terms}}</span> <span>{{conditions}}</span></p>
    </td></tr>

    <tr><td class="section-pad" style="padding:27px 30px 28px;">
      <p style="margin:0 0 12px;color:{{ink}};font-size:22px;line-height:28px;font-weight:700;">{{greeting}}</p>
      <p style="margin:0 0 28px;color:{{bodyCopy}};font-size:16px;line-height:24px;">
        {{thanks}} <span>{{intro}}</span> {{learningSummary}} {{validity}}
      </p>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;"><tr>
        <td width="33%" align="center" valign="top" bgcolor="{{panel}}" class="benefit" style="padding:15px 5px 16px;border-radius:18px;color:{{ink}};font-size:15px;line-height:19px;font-weight:700;">
          <span aria-hidden="true" class="benefit-icon" style="display:block;width:104px;height:104px;margin:0 auto 10px;border-radius:50%;background-color:{{accent}};color:{{onAccent}};font-family:'Segoe UI Symbol',Arial,sans-serif;font-size:52px;line-height:104px;">◷</span>
          Formation<br><span style="color:{{softCopy}};">{{benefit}}</span>
        </td>
        <td width="33%" align="center" valign="top" bgcolor="{{panel}}" class="benefit" style="padding:15px 5px 16px;border-radius:18px;color:{{ink}};font-size:15px;line-height:19px;font-weight:700;">
          <span aria-hidden="true" class="benefit-icon" style="display:block;width:104px;height:104px;margin:0 auto 10px;border-radius:50%;background-color:{{accent}};color:{{onAccent}};font-family:'Segoe UI Symbol',Arial,sans-serif;font-size:52px;line-height:104px;">✓</span>
          {{codeBenefitFirst}}<br><span style="color:{{softCopy}};">{{codeBenefitSecond}}</span>
        </td>
        <td width="33%" align="center" valign="top" bgcolor="{{panel}}" class="benefit" style="padding:15px 5px 16px;border-radius:18px;color:{{ink}};font-size:15px;line-height:19px;font-weight:700;">
          <span aria-hidden="true" class="benefit-icon" style="display:block;width:104px;height:104px;margin:0 auto 10px;border-radius:50%;background-color:{{accent}};color:{{onAccent}};font-family:'Segoe UI Symbol',Arial,sans-serif;font-size:52px;line-height:104px;">↗</span>
          Suivi de<br><span style="color:{{softCopy}};">ta progression</span>
        </td>
      </tr></table>
    </td></tr>

    {{packSection}}

    <tr><td align="center" style="padding:32px 20px 34px;">
      <p style="margin:0 0 12px;color:{{ink}};font-size:16px;line-height:22px;">Une question avant de te lancer&nbsp;?</p>
      <table role="presentation" align="center" width="260" cellpadding="0" cellspacing="0" style="max-width:100%;"><tr><td align="center" style="border:2px solid {{ink}};border-radius:99px;">
        <a href="https://autoecolebreteuil.com/contact.html" style="display:block;padding:12px 20px;border-radius:99px;color:{{ink}};font-family:'StychCircular','Circular Std',Arial,Helvetica,sans-serif;font-size:17px;line-height:21px;font-weight:700;text-decoration:none;">On te rappelle</a>
      </td></tr></table>
    </td></tr>

    <tr><td align="center" style="padding:8px 20px 22px;">
      <a href="https://autoecolebreteuil.com/" style="display:inline-block;color:{{ink}};font-size:23px;line-height:30px;font-weight:900;text-decoration:none;">
        <img src="https://autoecolebreteuil.com/assets/favicon.png" alt="" width="32" height="32" style="vertical-align:middle;border:0;border-radius:6px;margin-right:6px;">
        Auto-École <span style="color:{{accent}};">Breteuil</span>
      </a>
      <table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin-top:17px;"><tr>
        <td style="padding:0 5px;"><a href="https://www.facebook.com/profile.php?id=61595774856787" aria-label="Facebook" style="display:block;width:32px;height:32px;background-color:{{ink}};color:{{paper}};border-radius:50%;font-family:Arial,sans-serif;font-size:20px;line-height:32px;font-weight:700;text-align:center;text-decoration:none;">f</a></td>
        <td style="padding:0 5px;"><a href="https://www.instagram.com/autoecolebreteuil/" aria-label="Instagram" style="display:block;width:32px;height:32px;background-color:{{ink}};color:{{paper}};border-radius:50%;font-family:Arial,sans-serif;font-size:22px;line-height:32px;font-weight:700;text-align:center;text-decoration:none;">◎</a></td>
        <td style="padding:0 5px;"><a href="https://www.linkedin.com/in/auto-ecole-breteuil-b33120447" aria-label="LinkedIn" style="display:block;width:32px;height:32px;background-color:{{ink}};color:{{paper}};border-radius:50%;font-family:Arial,sans-serif;font-size:16px;line-height:32px;font-weight:700;text-align:center;text-decoration:none;">in</a></td>
      </tr></table>
    </td></tr>

    <tr><td align="center" bgcolor="{{outer}}" style="padding:16px 20px 24px;background-color:{{outer}};color:{{footerCopy}};font-size:10px;line-height:15px;">
      <p style="margin:0;">Auto-École Breteuil · 1A rue Édouard Delanglade, 13006 Marseille</p>
      <p style="margin:0;"><a href="https://autoecolebreteuil.com/cgv.html" style="color:{{footerCopy}};text-decoration:underline;">Conditions générales</a></p>
      <p style="margin:8px 0 0;"><a href="{{unsubscribeUrl}}" style="color:{{footerCopy}};text-decoration:underline;">{{unsubscribeLabel}}</a></p>
    </td></tr>
  </table>
  <!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body>
</html>`;

const heroPriceCell = `<td class="hero-price" nowrap style="color:{{accent}};font-size:56px;line-height:60px;font-weight:900;white-space:nowrap;"><small style="display:block;font-size:14px;line-height:16px;color:{{ink}};">{{heroPrefix}}</small><span>{{heroPrice}}</span></td>`;

const packSection = `<tr><td class="section-pad" style="padding:2px 30px 0;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{{panel}}" style="background-color:{{panel}};border:2px solid {{accent}};border-radius:22px;">
      <tr><td align="center" class="offer-pad" style="padding:22px 15px 15px;">
        <h1 style="margin:0;color:{{ink}};font-size:28px;line-height:32px;font-weight:900;">{{pack}}</h1>
        <p style="margin:4px 0 14px;color:{{ink}};font-size:16px;line-height:20px;font-weight:700;">{{tagline}}</p>
        <table role="presentation" align="center" cellpadding="0" cellspacing="0" style="color:{{ink}};font-size:16px;line-height:22px;">
          <tr><td valign="top" style="padding:3px 8px 3px 0;"><span style="display:block;width:20px;height:20px;background-color:{{accent}};color:{{onAccent}};text-align:center;border-radius:50%;font-size:13px;line-height:20px;font-weight:700;">✓</span></td><td align="left" style="padding:3px 0;">{{feature}}</td></tr>
          <tr><td valign="top" style="padding:3px 8px 3px 0;"><span style="display:block;width:20px;height:20px;background-color:{{accent}};color:{{onAccent}};text-align:center;border-radius:50%;font-size:13px;line-height:20px;font-weight:700;">✓</span></td><td align="left" style="padding:3px 0;">Évaluation et préparation au code</td></tr>
          <tr><td valign="top" style="padding:3px 8px 3px 0;"><span style="display:block;width:20px;height:20px;background-color:{{accent}};color:{{onAccent}};text-align:center;border-radius:50%;font-size:13px;line-height:20px;font-weight:700;">✓</span></td><td align="left" style="padding:3px 0;">Suivi dans ton espace élève</td></tr>
        </table>
        <p style="margin:12px 0 14px;color:{{mutedCopy}};font-size:12px;line-height:16px;">Paiement en deux fois possible en ligne</p>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;"><tr>
          {{cards}}
        </tr></table>
      </td></tr></table>
    </td></tr>`;

const card = `<td width="{{cardWidth}}" valign="top">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{{paper}}" style="background-color:{{paper}};border-radius:16px;">
            <tr><td align="center" class="pack-pad" style="padding:0 8px 16px;">
              <span class="pack-label" style="display:inline-block;padding:6px 10px;border-radius:0 0 8px 8px;background-color:{{accent}};color:{{onAccent}};font-size:12px;line-height:16px;font-weight:700;letter-spacing:0.02em;">{{transmission}}</span>
              <p class="pack-lessons" style="margin:11px 0 10px;color:{{ink}};font-size:14px;line-height:18px;">{{courses}} cours de conduite{{lessonDuration}}</p>
              <span style="display:inline-block;padding:3px 8px;border:2px solid {{ink}};border-radius:20px;color:{{ink}};font-size:11px;line-height:17px;font-weight:700;">{{badge}}</span>
              <p style="margin:10px 0 0;color:{{accent}};font-size:36px;line-height:40px;font-weight:900;">{{price}}</p>
              <p style="margin:2px 0 14px;color:{{ink}};font-size:13px;line-height:18px;">TTC par pack</p>
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" bgcolor="{{accent}}" style="background-color:{{accent}};border-radius:99px;">
                <a class="pack-button" href="{{packUrl}}" aria-label="{{packAction}}" style="display:block;padding:12px 16px;border-radius:99px;color:{{onAccent}};font-family:'StychCircular','Circular Std',Arial,Helvetica,sans-serif;font-size:16px;line-height:20px;font-weight:900;text-decoration:none;white-space:nowrap;">Je fonce&nbsp;→</a>
              </td></tr></table>
            </td></tr></table>
          </td>`;

const categoryOffers = `<tr><td class="section-pad" style="padding:2px 30px 0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{{panel}}" style="border:2px solid {{accent}};border-radius:22px;background-color:{{panel}};">
    <tr><td class="offer-pad" style="padding:18px 14px;">
      <h1 style="margin:0 0 5px;color:{{ink}};font-size:23px;line-height:27px;">{{pack}}</h1>
      <p style="margin:0 0 12px;color:{{ink}};font-size:14px;line-height:20px;">{{tagline}}</p>
      <table width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;color:{{ink}};font-size:14px;line-height:20px;">
        <thead><tr><th scope="col" align="left" style="padding:5px 4px;">Forfait</th><th scope="col" align="right" style="padding:5px 4px;">Prix TTC</th></tr></thead>
        <tbody>{{rows}}</tbody>
      </table>
    </td></tr>
  </table>
</td></tr>`;

const categoryRow = `<tr>
  <td style="padding:9px 4px;border-top:1px solid {{rule}};">
    {{offerName}}<br><span style="color:{{softCopy}};font-size:12px;">{{offerDetail}}</span>
  </td>
  <td align="right" valign="top" style="padding:9px 4px;border-top:1px solid {{rule}};">
    <strong style="white-space:nowrap;">{{price}}</strong>{{reduction}}
  </td>
</tr>`;

const categoryCardStyles = `
@media screen and (max-width: 540px) {
  .category-card-grid, .category-card-grid > tbody, .category-card-row {
    display: block !important; width: 100% !important;
  }
  .category-card-cell {
    display: block !important; width: 100% !important; box-sizing: border-box !important;
    padding: 0 0 12px !important;
  }
  .category-card-head, .category-card-detail, .category-card-amount, .category-card-action {
    height: auto !important;
  }
  .category-card-head { padding-top: 16px !important; }
  .category-card-detail { padding-bottom: 12px !important; }
}
`;

const categoryCardDocument = document.replace('</style>', categoryCardStyles + '</style>');

const categoryCardSection = `<tr><td class="section-pad" style="padding:2px 30px 0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="category-card-panel" bgcolor="{{panel}}" style="background-color:{{panel}};border:2px solid {{accent}};border-radius:22px;">
    <tr><td align="center" class="offer-pad" style="padding:22px 12px 12px;">
      <h1 style="margin:0;color:{{ink}};font-size:24px;line-height:29px;font-weight:900;">{{pack}}</h1>
      <p style="margin:7px 0 15px;color:{{ink}};font-size:15px;line-height:21px;">{{tagline}}</p>
      {{categoryBenefits}}
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="category-card-grid" style="table-layout:fixed;">{{cards}}</table>
      {{categoryAction}}
    </td></tr>
  </table>
</td></tr>`;

const categoryBenefits = `<table role="presentation" align="center" cellpadding="0" cellspacing="0" class="category-benefits" style="color:{{ink}};font-size:16px;line-height:22px;margin:0 auto 14px;">
  {{items}}
</table>`;

const categoryBenefit = `<tr>
  <td valign="top" style="padding:3px 8px 3px 0;"><span aria-hidden="true" style="display:block;width:20px;height:20px;background-color:{{benefitGreen}};color:{{benefitCheckInk}};text-align:center;border-radius:50%;font-size:13px;line-height:20px;font-weight:700;">✓</span></td>
  <td align="left" valign="top" style="padding:3px 0;">{{featureText}}</td>
</tr>`;

const categoryCardRow = `<tr class="category-card-row">{{cells}}</tr>`;

const categoryPriceCard = `<td width="{{cardWidth}}" align="center" valign="top" class="category-card-cell" style="padding:0 4px 10px;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="{{paper}}" style="table-layout:fixed;background-color:{{paper}};border:1px solid {{rule}};border-radius:15px;">
    <tr><td align="center" height="42" valign="middle" class="category-card-head" style="height:42px;padding:9px 6px 0;">
      <span style="display:inline-block;padding:5px 8px;background-color:{{badgeBackground}};color:{{badgeInk}};border-radius:99px;font-size:12px;line-height:16px;font-weight:800;">{{packName}}</span>
    </td></tr>
    <tr><td align="center" height="46" valign="middle" class="category-card-detail" style="height:46px;padding:5px 6px;color:{{ink}};font-size:13px;line-height:18px;">{{offerDetail}}</td></tr>
    <tr><td align="center" height="68" valign="bottom" class="category-card-amount" style="height:68px;padding:0 5px 8px;">
      {{comparison}}
      <p style="margin:0;color:{{accent}};font-size:29px;line-height:33px;font-weight:900;">{{price}}</p>
      <p style="margin:0;color:{{ink}};font-size:12px;line-height:17px;">TTC par forfait</p>
    </td></tr>
    {{cardAction}}
  </table>
</td>`;

module.exports = {
    document, heroPriceCell, packSection, card, categoryOffers, categoryRow,
    categoryCardDocument, categoryCardStyles, categoryCardSection, categoryBenefits, categoryBenefit,
    categoryCardRow, categoryPriceCard,
};
