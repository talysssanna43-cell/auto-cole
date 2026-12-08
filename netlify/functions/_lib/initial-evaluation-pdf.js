const PDFDocument = require('pdfkit');
const initial = require('../../../assets/js/evaluation-initial');
const { QUESTIONNAIRE_VERSION, validQuestionnaireDetails, validDigitalExercises, digitalEvaluationContent } = require('./digital-evaluation-pdf-data');

function buildDigitalAssessmentPdf({ studentEmail, studentName, snapshot }) {
    const recommendedHours = Number(snapshot?.recommended_hours);
    const submittedAt = new Date(snapshot?.submitted_at);
    const { exercises, rubric_version: rubricVersion } = snapshot || {};
    const questionnaire = snapshot?.version === QUESTIONNAIRE_VERSION;
    const score = questionnaire ? snapshot.estimate.score : exercises?.score;
    if (!Number.isFinite(recommendedHours) || recommendedHours <= 0 || !Number.isFinite(submittedAt.getTime())
        || !rubricVersion || !snapshot.method || !(questionnaire ? validQuestionnaireDetails(score, snapshot.details) : validDigitalExercises(exercises))) {
        throw new Error('DIGITAL_EVALUATION_SNAPSHOT_INVALID');
    }
    const presentation = digitalEvaluationContent({ method: snapshot.method, score_total: score, score_max: exercises?.total });

    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', margins: { top: 48, right: 48, bottom: 48, left: 48 }, bufferPages: true,
            info: { Title: 'Fiche d’évaluation préalable en ligne', Author: 'Auto-École Breteuil' } });
        const chunks = [];
        doc.on('data', chunk => chunks.push(chunk));
        doc.on('error', reject);
        doc.on('end', () => resolve(Buffer.concat(chunks)));

        const width = doc.page.width - 96;
        function paragraph(value, { bold = false, size = 11, color = '#27263a' } = {}) {
            doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color).text(value, { width, lineGap: 3 });
        }
        paragraph('Fiche d’évaluation préalable en ligne', { bold: true, size: 20, color: '#e50070' });
        doc.moveDown(0.8);
        paragraph(studentName || studentEmail, { bold: true, size: 14 });
        if (studentEmail && studentName) paragraph(studentEmail, { size: 10 });
        const day = submittedAt.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' });
        paragraph(`Évaluation réalisée le ${day}`, { size: 10 });
        paragraph(`Moyen utilisé : ${snapshot.method}`);
        paragraph('Organisme : Auto-École Breteuil');
        doc.moveDown();
        paragraph(`${presentation.scoreLabel} : ${presentation.score}`, { bold: true, size: 13 });
        paragraph(`Volume prévisionnel de formation pratique : ${recommendedHours} h`, { bold: true });
        paragraph(`Version du barème : ${rubricVersion}`, { size: 9 });
        paragraph(presentation.note, { size: 10 });
        doc.moveDown();

        for (const [index, result] of (questionnaire ? snapshot.details : exercises.results).entries()) {
            const title = `${index + 1}. ${result.question}`;
            const lines = presentation.rows(result).map(([label, value]) => `${label} : ${value}`);
            const paragraphHeight = (line, bold) => doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 10)
                .heightOfString(line, { width, lineGap: 3 });
            const height = paragraphHeight(title, true) + lines.reduce((sum, line) => sum + paragraphHeight(line, false), 0) + 26;
            if (doc.y + height > doc.page.height - 60) doc.addPage();
            paragraph(title, { bold: true });
            for (const line of lines) paragraph(line, { size: 10 });
            doc.moveDown(0.8);
        }

        const pages = doc.bufferedPageRange();
        for (let page = pages.start; page < pages.start + pages.count; page++) {
            doc.switchToPage(page);
            const bottom = doc.page.margins.bottom;
            doc.page.margins.bottom = 0;
            doc.font('Helvetica').fontSize(8).fillColor('#666666').text(`Auto-École Breteuil · Évaluation préalable en ligne · ${page + 1} / ${pages.count}`,
                48, doc.page.height - 35, { width, lineBreak: false, align: 'center' });
            doc.page.margins.bottom = bottom;
        }
        doc.end();
    });
}

function buildInitialEvaluationPdf({ id, studentEmail, studentName, snapshot }) {
    if (!snapshot?.estimate?.ranges || !Array.isArray(snapshot.details) || snapshot.details.length !== 18) throw new Error('EVALUATION_SNAPSHOT_INVALID');
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', margins: { top: 48, right: 48, bottom: 48, left: 48 }, bufferPages: true,
            info: { Title: 'Questionnaire provisoire - Auto-École Breteuil', Author: 'Auto-École Breteuil', Subject: 'Réponses et barème de l’évaluation initiale' } });
        const chunks = [];
        doc.on('data', chunk => chunks.push(chunk)); doc.on('error', reject); doc.on('end', () => resolve(Buffer.concat(chunks)));
        const width = doc.page.width - 96;
        const text = (value, size = 11, options = {}) => { doc.font('Helvetica').fontSize(size).fillColor('#27263a').text(String(value), { width, lineGap: 3, ...options }); };
        const heading = value => { doc.font('Helvetica-Bold').fontSize(18).fillColor('#e50070').text(value, { width }); doc.moveDown(0.6); };
        heading('Questionnaire initial provisoire');
        text('Ce questionnaire donne une première estimation. Une évaluation préalable complète est nécessaire avant la signature du contrat.', 10); doc.moveDown(0.5);
        text('AUTO-ÉCOLE BRETEUIL', 11); doc.moveDown(0.5);
        text(studentName || studentEmail, 14); text(studentEmail, 10);
        text(`Transmise le ${new Date(snapshot.submitted_at).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })}`, 10);
        text(`Référence : ${id}`, 9); doc.moveDown();
        heading('Ton estimation de formation');
        text(initial.summary(snapshot.estimate), 14);
        text(`Note du questionnaire : ${snapshot.estimate.score} points.`, 11); doc.moveDown(0.5);
        text('L’estimation est calculée à partir de tes réponses avec le barème ci-dessous. Les cours durent 45 minutes. L’équivalent en cours est arrondi au cours supérieur ; ce n’est pas le nombre de cours acheté dans ton forfait.', 10);
        text(`Barème : ${snapshot.rubric_version}.`, 9); doc.moveDown();
        for (const [index, row] of snapshot.details.entries()) {
            const content = [`${index + 1}. ${row.question}`, `Ta réponse : ${row.response}`, `Points attribués : ${row.score > 0 ? '+' : ''}${row.score}`, `Barème : ${row.scoring_rule}`];
            const height = content.reduce((total, value, i) => total + doc.font(i === 0 ? 'Helvetica-Bold' : 'Helvetica').fontSize(i === 0 ? 11 : 10).heightOfString(value, { width, lineGap: 3 }), 0) + 28;
            if (doc.y + height > doc.page.height - 68) doc.addPage();
            doc.font('Helvetica-Bold').fontSize(11).fillColor('#27263a').text(content[0], { width, lineGap: 3 });
            text(content[1], 10); text(content[2], 10); text(content[3], 10);
            doc.moveDown(0.8);
        }
        if (snapshot.answers.note) { if (doc.y > doc.page.height - 150) doc.addPage(); heading('Précision de l’élève'); text(snapshot.answers.note); }
        const range = doc.bufferedPageRange();
        for (let page = range.start; page < range.start + range.count; page++) {
            doc.switchToPage(page);
            const bottom = doc.page.margins.bottom;
            doc.page.margins.bottom = 0;
            doc.font('Helvetica').fontSize(8).fillColor('#666666').text(`Auto-École Breteuil · Questionnaire provisoire · ${page + 1} / ${range.count}`, 48, doc.page.height - 35, { width, lineBreak: false, align: 'center' });
            doc.page.margins.bottom = bottom;
        }
        doc.end();
    });
}
module.exports = { buildInitialEvaluationPdf, buildDigitalAssessmentPdf };
