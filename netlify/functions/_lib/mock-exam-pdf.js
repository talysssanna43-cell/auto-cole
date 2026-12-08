const PDFDocument = require('pdfkit');
const { CRITERIA, AUTONOMY_CRITERIA, computeMockExamScore } = require('./pack-finish');

const COLORS = { ink: '#202335', grey: '#697181', line: '#D9DEE8', pink: '#ED267D', pale: '#FFF0F6',
    green: '#12814A', orange: '#E66A12', red: '#C82B35', white: '#FFFFFF', disabled: '#EEF0F4' };
const date = value => {
    const parsed = new Date(value || '');
    return Number.isFinite(parsed.getTime()) ? parsed.toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' }) : '';
};
const time = value => {
    const parsed = new Date(value || '');
    return Number.isFinite(parsed.getTime()) ? parsed.toLocaleTimeString('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }) : '';
};
function clean(value) { return String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ''); }

function recordedSessions(snapshot) {
    if (!Array.isArray(snapshot.sessions) || !snapshot.sessions.length) return [];
    if (snapshot.sessions.length > 2) throw new Error('INVALID_MOCK_SESSIONS');
    const sessions = snapshot.sessions.map(session => {
        const start = new Date(session?.start_at || ''), end = new Date(session?.end_at || '');
        if (!Number.isFinite(start.getTime()) || !Number.isFinite(end.getTime()) || end <= start) throw new Error('INVALID_MOCK_SESSIONS');
        return { ...session, start_at:start.toISOString(), end_at:end.toISOString() };
    });
    return sessions.sort((a,b) => new Date(a.start_at) - new Date(b.start_at));
}

function buildMockExamPdf(snapshot) {
    if (!snapshot || typeof snapshot !== 'object') return Promise.reject(new Error('MOCK_REPORT_REQUIRED'));
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ size: 'A4', margins: { top: 32, bottom: 32, left: 32, right: 32 },
            info: { Title: 'Examen blanc - Auto-Ecole Breteuil', Author: 'Auto-Ecole Breteuil', Subject: 'Bilan pedagogique de preparation au permis' },
            bufferPages: true, compress: true });
        const chunks = [];
        doc.on('data', chunk => chunks.push(chunk));
        doc.on('end', () => resolve(Buffer.concat(chunks)));
        doc.on('error', reject);
        try {
            const data = snapshot.report || snapshot;
            const score = computeMockExamScore(data);
            const width = doc.page.width - 64;
            const text = (value, x, y, w, size = 10, bold = false, color = COLORS.ink, options = {}) => {
                doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor(color)
                    .text(clean(value), x, y, { width: w, lineGap: 1, ...options });
            };
            const box = (x, y, w, h, fill, border = COLORS.line) => {
                doc.lineWidth(.5).rect(x, y, w, h).fillAndStroke(fill, border);
            };
            const check = (x, y, size = 11) => {
                doc.lineWidth(1.5).strokeColor(COLORS.ink).moveTo(x + 2, y + 2).lineTo(x + size - 2, y + size - 2).stroke();
                doc.moveTo(x + size - 2, y + 2).lineTo(x + 2, y + size - 2).stroke();
            };
            const choiceCell = (value, selected, x, y, w, h, enabled = true, fill = '#FFFFFF') => {
                box(x, y, w, h, enabled ? fill : COLORS.disabled);
                if (enabled) {
                    if (selected) {
                        doc.lineWidth(1.8).strokeColor(COLORS.ink).rect(x + 3, y + 3, w - 6, h - 6).stroke();
                        check(x + 6, y + (h - 11) / 2);
                    }
                    text(value, x + (selected ? 15 : 0), y + (h - 10) / 2, w - (selected ? 15 : 0), 10, selected, COLORS.ink, { align: 'center', lineBreak: false });
                } else text('-', x, y + (h - 10) / 2, w, 10, false, COLORS.grey, { align: 'center', lineBreak: false });
            };

            text('AUTO-ECOLE BRETEUIL', 32, 29, width, 11, true, COLORS.ink);
            text('EXAMEN BLANC', 32, 50, width, 25, true, COLORS.pink);
            text('Bilan des competences - preparation au permis de conduire', 32, 82, width, 10, false, COLORS.grey);
            const studentName = snapshot.student_name || [snapshot.student_prenom, snapshot.student_nom].filter(Boolean).join(' ') || snapshot.student_email || '';
            const sessions = recordedSessions(snapshot);
            const instructorNames = [...new Set(sessions.map(session => clean(session.instructor_name).trim()).filter(Boolean))];
            const instructorLine = instructorNames.length > 1
                ? `Moniteurs : ${instructorNames.join(', ')}`
                : `Moniteur : ${snapshot.instructor_name || instructorNames[0] || ''}`;
            const split = sessions.length > 1 && sessions.some((session,index) => index > 0 && session.start_at !== sessions[index - 1].end_at);
            const lessonDate = sessions[0]?.start_at || snapshot.lesson_date || snapshot.start_at;
            const startAt = sessions[0]?.start_at || snapshot.start_at, endAt = sessions.at(-1)?.end_at || snapshot.end_at;
            const schedule = time(startAt) && time(endAt) ? `${time(startAt)} - ${time(endAt)}` : '';
            const sessionOffset = split ? 18 : 0;
            text(`Eleve : ${studentName}`, 32, 107, width, 11, true);
            if (split) sessions.forEach((session,index) => {
                const endDate = date(session.start_at) !== date(session.end_at) ? `${date(session.end_at)} ` : '';
                text(`Seance ${index + 1} : ${date(session.start_at)}     ${time(session.start_at)} - ${endDate}${time(session.end_at)}`, 32, 127 + index * 16, width, 10);
            });
            else text(`Date : ${date(lessonDate)}${schedule ? '     Horaires : ' + schedule : ''}`, 32, 127, width, 10);
            text(instructorLine, 32, 146 + sessionOffset, width, 10);
            text(`Centre / parcours : ${data.centre || snapshot.centre || 'Non renseigne'}     Categorie : ${snapshot.category || 'B'}`, 32, 165 + sessionOffset, width, 10);

            const result = data.not_completed ? 'EXAMEN NON MENE A SON TERME' : score.result === 'favourable' ? 'FAVORABLE'
                : score.result === 'insufficient' ? 'INSUFFISANT' : 'EVALUATION INCOMPLETE';
            const resultColor = score.result === 'favourable' ? COLORS.green : score.eliminatory ? COLORS.red : COLORS.orange;
            box(32, 187 + sessionOffset, width, 47, '#F7F8FB');
            text('Resultat indicatif de l’examen blanc', 44, 194 + sessionOffset, width - 100, 8, false, COLORS.grey);
            text(result, 44, 208 + sessionOffset, width - 145, 12, true, resultColor);
            text(score.complete && !score.eliminatory && !data.not_completed ? `${score.total} / 31` : '- / 31', 32 + width - 115, 201 + sessionOffset, 103, 19, true, resultColor, { align: 'right' });
            if (score.eliminatory) text('Erreur eliminatoire relevee', 44, 223 + sessionOffset, width - 50, 7, false, COLORS.red);

            const labelWidth = width - 175, cellWidth = 35;
            let y = 249 + sessionOffset;
            box(32, y, labelWidth, 27, COLORS.disabled);
            text('Bilan des competences', 40, y + 8, labelWidth - 16, 10, true);
            ['E', '0', '1', '2', '3'].forEach((value, i) => {
                box(32 + labelWidth + i * cellWidth, y, cellWidth, 27, COLORS.disabled);
                text(value, 32 + labelWidth + i * cellWidth, y + 8, cellWidth, 10, true, COLORS.ink, { align: 'center' });
            });
            y += 27;
            const sections = { 0: 'Connaitre et maitriser son vehicule', 3: 'Apprehender la route', 6: 'Partager la route avec les autres usagers' };
            const cellColors = ['#FFCCD0', '#FFD6AD', '#FFE7A3', '#FFF3A3', '#BFECCB'];
            CRITERIA.forEach((criterion, index) => {
                if (sections[index]) {
                    box(32, y, width, 17, COLORS.pale);
                    text(sections[index], 40, y + 4, width - 16, 8, true, COLORS.ink);
                    y += 17;
                }
                const h = 25;
                box(32, y, labelWidth, h, COLORS.white);
                text(criterion.label, 40, y + 7, labelWidth - 16, 8.5);
                ['E', 0, 1, 2, 3].forEach((value, column) => {
                    const enabled = value === 'E' ? criterion.eliminatory === true : value <= criterion.max;
                    choiceCell(String(value), data.scores?.[criterion.id] === value, 32 + labelWidth + column * cellWidth, y, cellWidth, h, enabled, cellColors[column]);
                });
                y += h;
            });

            y += 13;
            text('AUTONOMIE ET CONSCIENCE DU RISQUE', 32, y, width, 9, true);
            y += 16;
            const autoLabelWidth = width - 150, autoCellWidth = 50;
            AUTONOMY_CRITERIA.forEach(criterion => {
                box(32, y, autoLabelWidth, 23, COLORS.white);
                text(criterion.label, 40, y + 6, autoLabelWidth - 16, 9);
                [0, .5, 1].forEach((value, column) => choiceCell(String(value).replace('.', ','), data.autonomy?.[criterion.id] === value,
                    32 + autoLabelWidth + column * autoCellWidth, y, autoCellWidth, 23));
                y += 23;
            });
            y += 8;
            [['courtesy', 'Courtoisie au volant'], ['eco_driving', 'Conduite economique et respectueuse de l’environnement']].forEach(([key, label]) => {
                box(32, y, width - 100, 23, COLORS.white);
                text(label, 40, y + 6, width - 116, 8.5);
                [0, 1].forEach((value, column) => choiceCell(value ? '+1' : '0', data[key] === value, 32 + width - 100 + column * 50, y, 50, 23));
                y += 23;
            });

            y += 16;
            const observations = clean(data.observations || 'Aucune observation renseignee.');
            text('OBSERVATIONS ET CONSEILS', 32, y, width, 9, true);
            const observationY = y + 17;
            doc.font('Helvetica').fontSize(9);
            const observationHeight = doc.heightOfString(observations, { width: width - 16, lineGap: 2 });
            if (observationY - 3 + Math.max(35, observationHeight + 13) <= 790) {
                box(32, observationY - 3, width, Math.max(35, observationHeight + 13), COLORS.white);
                text(observations, 40, observationY + 4, width - 16, 9, false, COLORS.ink, { lineGap: 2 });
            } else {
                text('Les observations detaillees figurent sur la page suivante.', 32, observationY, width, 9, false, COLORS.grey);
                doc.addPage();
                text('EXAMEN BLANC - OBSERVATIONS', 32, 36, width, 17, true, COLORS.pink);
                text(`${studentName} - ${date(lessonDate)}`, 32, 63, width, 10, true);
                text(observations, 32, 90, width, 10, false, COLORS.ink, { lineGap: 3 });
            }
            const range = doc.bufferedPageRange();
            for (let page = 0; page < range.count; page++) {
                doc.switchToPage(page);
                text('Document pedagogique de l’auto-ecole - ne constitue pas un certificat officiel du permis.', 32, 801, width - 35, 7, false, COLORS.grey);
                text(`${page + 1} / ${range.count}`, 32 + width - 35, 801, 35, 7, false, COLORS.grey, { align: 'right' });
            }
            doc.end();
        } catch (error) { doc.destroy(); reject(error); }
    });
}

module.exports = { buildMockExamPdf };
