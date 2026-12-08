'use strict';

const { parisDate } = require('./contract-workflow-common');

function confirmedTeacherEvaluation(record, now = new Date()) {
    return Boolean(record?.id && (!record.source || record.source === 'teacher_assessment')
        && /^\d{4}-\d{2}-\d{2}$/.test(record.evaluated_at || '') && record.evaluated_at <= parisDate(now)
        && String(record.evaluator_name || '').trim() && String(record.method || '').trim()
        && String(record.authorization_number || '').trim()
        && /^\d{4}-\d{2}-\d{2}$/.test(record.authorization_date || '') && record.authorization_date <= record.evaluated_at
        && Number(record.recommended_hours) > 0 && Array.isArray(record.answers) && record.answers.length);
}

function buildTeacherEvaluationPdf(record, student) {
    if (!confirmedTeacherEvaluation(record) || record.student_email?.toLowerCase() !== student.email?.toLowerCase()) {
        throw new Error('EVALUATION_PDF_UNAVAILABLE');
    }
    const PDFDocument = require('pdfkit');
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', margins: { top: 48, right: 48, bottom: 48, left: 48 }, bufferPages: true,
            info: { Title: 'Évaluation préalable - Auto-École Breteuil', Author: 'Auto-École Breteuil' } });
        const chunks = [];
        doc.on('data', chunk => chunks.push(chunk));
        doc.on('error', reject);
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        const width = doc.page.width - 96;
        const value = input => input == null || input === '' ? 'Non renseigné' : String(input);
        const text = input => doc.font('Helvetica').fontSize(10).fillColor('#27263a').text(value(input), { width, lineGap: 3 });
        const title = input => {
            doc.font('Helvetica-Bold').fontSize(17).fillColor('#e50070').text(input, { width });
            doc.moveDown(0.7);
        };
        title('Évaluation préalable');
        text('AUTO-ÉCOLE BRETEUIL');
        doc.moveDown();
        text([student.prenom, student.nom].filter(Boolean).join(' ') || 'Non renseigné');
        text(student.email);
        text(`Évaluation réalisée le ${record.evaluated_at.split('-').reverse().join('/')}`);
        text(`Évaluateur : ${record.evaluator_name}`);
        text(`Méthode : ${record.method}`);
        text(`Autorisation d’enseigner : ${value(record.authorization_number)}`);
        text(`Référence de la fiche enregistrée : ${record.id}`);
        doc.moveDown();
        title('Préconisation enregistrée');
        const hours = Number(record.recommended_hours);
        text(`${hours.toLocaleString('fr-FR')} heures préconisées, soit ${Math.ceil(hours * 60 / 45)} cours de 45 minutes.`);
        text('Le nombre de cours acheté figure dans le forfait de l’élève.');
        if (record.score_total != null) text(`Score enregistré : ${record.score_total}${record.score_max != null ? ` / ${record.score_max}` : ''}`);
        doc.moveDown();
        title('Observations de l’évaluation');
        for (const [index, answer] of record.answers.entries()) {
            if (doc.y > doc.page.height - 125) doc.addPage();
            doc.font('Helvetica-Bold').fontSize(10).fillColor('#27263a').text(`${index + 1}. ${value(answer.question || answer.label || answer.id)}`, { width });
            text(`Résultat enregistré : ${value(answer.response ?? answer.answer ?? answer.score)}`);
            if (answer.scoring_rule) text(`Barème : ${answer.scoring_rule}`);
            doc.moveDown(0.5);
        }
        if (record.notes) {
            if (doc.y > doc.page.height - 140) doc.addPage();
            title('Commentaire du moniteur');
            text(record.notes);
        }
        const range = doc.bufferedPageRange();
        for (let page = range.start; page < range.start + range.count; page++) {
            doc.switchToPage(page);
            const bottom = doc.page.margins.bottom;
            doc.page.margins.bottom = 0;
            doc.font('Helvetica').fontSize(8).fillColor('#666666').text(`Auto-École Breteuil · Évaluation enregistrée · ${page + 1} / ${range.count}`,
                48, doc.page.height - 35, { width, lineBreak: false, align: 'center' });
            doc.page.margins.bottom = bottom;
        }
        doc.end();
    });
}

module.exports = { buildTeacherEvaluationPdf, confirmedTeacherEvaluation };
