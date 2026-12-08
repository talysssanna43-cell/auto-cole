let studentPdfLibraryPromise = null;
function ensureStudentPdfLibrary() {
    if (window.jspdf?.jsPDF) return Promise.resolve(window.jspdf.jsPDF);
    if (studentPdfLibraryPromise) return studentPdfLibraryPromise;
    const script = document.createElement('script');
    script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js';
    script.async = true;
    let timeout;
    const loading = new Promise((resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('PDF_LIBRARY_TIMEOUT')), 15000);
        script.onload = () => {
            clearTimeout(timeout);
            if (window.jspdf?.jsPDF) resolve(window.jspdf.jsPDF);
            else reject(new Error('PDF_LIBRARY_UNAVAILABLE'));
        };
        script.onerror = () => {
            clearTimeout(timeout);
            reject(new Error('PDF_LIBRARY_UNAVAILABLE'));
        };
    });
    studentPdfLibraryPromise = loading.catch(error => {
        clearTimeout(timeout);
        script.remove();
        studentPdfLibraryPromise = null;
        throw error;
    });
    document.head.appendChild(script);
    return studentPdfLibraryPromise;
}

async function loadStudentPdfData(studentReference) {
    const token = window.authSession?.getToken() || '';
    if (!token) throw new Error('AUTH_REQUIRED');
    const supplied = typeof studentReference === 'object' && studentReference !== null ? studentReference : { email: studentReference };
    const email = String(supplied.email || '').trim().toLowerCase();
    const params = new URLSearchParams({ type: 'student-details', purpose: 'profile' });
    const id = supplied.id == null ? '' : String(supplied.id);
    if (id && !/^[1-9][0-9]*$/.test(id)) throw new Error('INVALID_STUDENT_ID');
    if (!id && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('INVALID_STUDENT_EMAIL');
    if (id) params.set('student_id', id);
    if (email) params.set('email', email);
    const reply = await fetch('/.netlify/functions/admin-planning-data?' + params.toString(), {
        headers: { Authorization: 'Bearer ' + token }, cache: 'no-store'
    });
    let details;
    try { details = await reply.json(); } catch { throw new Error('STUDENT_PDF_DATA_UNAVAILABLE'); }
    if (window.authSession?.getToken() !== token) throw new Error('SESSION_CHANGED');
    if (!reply.ok || !details.ok) throw new Error(details.error || 'STUDENT_PDF_DATA_UNAVAILABLE');
    const student = details.confirmed_profile;
    if (!student || !Array.isArray(details.reservations) || !Array.isArray(details.cancellations)) {
        throw new Error('STUDENT_PDF_DATA_UNAVAILABLE');
    }
    const actualEmail = String(student.email || '').trim().toLowerCase();
    if (!actualEmail || (id ? String(student.id) !== id : actualEmail !== email)) throw new Error('STUDENT_IDENTITY_MISMATCH');
    return { student, reservations: details.reservations, cancellations: details.cancellations, token };
}

function studentPdfStatistics(details, now = new Date()) {
    const completedSessions = details.reservations.filter(row => {
        const absent = row.attendance?.status === 'absent' || row.attendance_status === 'absent';
        if (absent || !['done', 'completed', 'upcoming', 'booked'].includes(row.status)) return false;
        const end = Date.parse(row.slots?.end_at);
        return ['done', 'completed'].includes(row.status) || Number.isFinite(end) && end <= now.getTime();
    }).sort((left, right) => (Date.parse(right.slots?.start_at) || 0) - (Date.parse(left.slots?.start_at) || 0));
    const upcomingSessions = details.reservations.filter(row => ['upcoming', 'booked', 'pending'].includes(row.status)
        && Date.parse(row.slots?.start_at) >= now.getTime());
    const minutes = completedSessions.map(row => {
        const length = (Date.parse(row.slots?.end_at) - Date.parse(row.slots?.start_at)) / 60000;
        return Number.isFinite(length) && length > 0 ? length : null;
    });
    const totalHours = minutes.includes(null) ? null : minutes.reduce((sum, length) => sum + length, 0) / 60;
    const totalCancellations = details.cancellations.filter(row => ['accepted', 'approved'].includes(row.status)).length;
    return { completedSessions, upcomingSessions, totalHours, totalCancellations };
}

function studentPdfFailure(error) {
    const messages = {
        AUTH_REQUIRED: 'Reconnecte-toi pour préparer la fiche PDF.',
        SESSION_CHANGED: 'Le compte connecté a changé. Ouvre à nouveau la fiche élève.',
        STUDENT_NOT_FOUND: 'Le dossier élève est introuvable.',
        STUDENT_IDENTITY_MISMATCH: 'Le dossier sélectionné a changé. Ouvre à nouveau la fiche élève.',
        PDF_LIBRARY_TIMEOUT: 'Le chargement du générateur PDF a expiré. Réessaie.',
        PDF_LIBRARY_UNAVAILABLE: 'Le générateur PDF ne peut pas être chargé. Réessaie.'
    };
    return messages[error.message] || 'Les données de la fiche ne peuvent pas être chargées. Réessaie avant de générer le PDF.';
}

async function prepareStudentPdf(studentReference) {
    const [details, PdfDocument] = await Promise.all([loadStudentPdfData(studentReference), ensureStudentPdfLibrary()]);
    const now = new Date();
    const statistics = studentPdfStatistics(details, now);
    const doc = new PdfDocument();
    await generatePDFContent(doc, details.student, statistics.completedSessions, statistics.upcomingSessions,
        statistics.totalHours, statistics.totalCancellations, now);
    if (window.authSession?.getToken() !== details.token) throw new Error('SESSION_CHANGED');
    return { doc, student: details.student, token: details.token };
}

function studentPdfProgress(message) {
    const progress = document.createElement('div');
    progress.setAttribute('role', 'status');
    progress.textContent = message;
    progress.style.cssText = 'position:fixed;bottom:24px;left:50%;transform:translateX(-50%);padding:16px 24px;background:#f00078;color:white;border-radius:12px;z-index:10000';
    document.body.appendChild(progress);
    return progress;
}

window.downloadStudentPDF = async function (studentReference) {
    const progress = studentPdfProgress('Préparation de la fiche PDF…');
    try {
        const { doc, student } = await prepareStudentPdf(studentReference);
        const name = [student.prenom, student.nom].filter(Boolean).join('_').normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_-]/g, '_') || 'eleve';
        doc.save('Fiche_' + name + '.pdf');
    } catch (error) {
        alert(studentPdfFailure(error));
    } finally {
        progress.remove();
    }
};

window.sendStudentPDFByEmail = async function (studentReference) {
    const progress = studentPdfProgress('Préparation et envoi de la fiche PDF…');
    try {
        const { doc, student, token } = await prepareStudentPdf(studentReference);
        const reply = await fetch('/.netlify/functions/send-student-pdf', {
            method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
            body: JSON.stringify({ studentId: student.id, studentEmail: student.email,
                pdfBase64: doc.output('datauristring').split(',')[1] })
        });
        let result;
        try { result = await reply.json(); } catch { throw new Error('EMAIL_FAILED'); }
        if (window.authSession?.getToken() !== token) throw new Error('SESSION_CHANGED');
        if (!reply.ok || !result.ok) throw new Error('EMAIL_FAILED');
        alert('Fiche envoyée à ' + student.email);
    } catch (error) {
        alert(error.message === 'EMAIL_FAILED' ? 'L’envoi du PDF n’a pas été confirmé. Vérifie son statut avant de réessayer.' : studentPdfFailure(error));
    } finally {
        progress.remove();
    }
};

// Fonction commune pour generer le contenu du PDF
async function generatePDFContent(doc, student, completedSessions, upcomingSessions, totalHours, totalCancellations, now) {
    // Couleurs de l'auto-ecole
    const blackColor = [0, 0, 0];
    const fuchsiaColor = [236, 72, 153];
    const darkGray = [55, 65, 81];
    const lightGray = [243, 244, 246];
    const whiteColor = [255, 255, 255];
    const greenColor = [34, 197, 94];
    const redColor = [239, 68, 68];
    
    let yPos = 15;
    
    // En-tete
    doc.setFillColor(...blackColor);
    doc.rect(0, 0, 210, 28, 'F');
    doc.setTextColor(...fuchsiaColor);
    doc.setFontSize(20);
    doc.setFont('helvetica', 'bold');
    doc.text('AUTO ECOLE BRETEUIL', 15, 13);
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(...whiteColor);
    doc.text('1A Rue Edouard Delanglade, 13006 Marseille', 15, 20);
    doc.text('04 91 53 36 98   breteuilautoecole@gmail.com', 15, 25);
    
    yPos = 38;
    
    // Titre
    doc.setFillColor(...lightGray);
    doc.rect(10, yPos, 190, 10, 'F');
    doc.setTextColor(...blackColor);
    doc.setFontSize(13);
    doc.setFont('helvetica', 'bold');
    doc.text('FICHE RECAPITULATIVE ELEVE', 105, yPos + 7, { align: 'center' });
    
    yPos += 18;
    
    // Informations personnelles
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...fuchsiaColor);
    doc.text('Informations personnelles', 15, yPos);
    yPos += 8;
    
    doc.setFontSize(9);
    doc.setFont('helvetica', 'normal');
    
    const infoData = [
        ['NOM COMPLET', [student.prenom, student.nom].filter(Boolean).join(' ') || 'Non renseigné'],
        ['EMAIL', student.email || 'Non renseigné'],
        ['TELEPHONE', student.telephone || 'Non renseigné'],
        ['NUMERO NEPH', student.numero_neph || 'Non renseigné']
    ];
    
    infoData.forEach(([label, value]) => {
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...darkGray);
        doc.text(label, 15, yPos);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(...blackColor);
        doc.text(value, 80, yPos);
        yPos += 6;
    });
    
    yPos += 5;
    
    // Forfait et Statistiques
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...fuchsiaColor);
    doc.text('Forfait & Statistiques', 15, yPos);
    yPos += 8;
    
    const stats = [
        { label: 'FORFAIT', value: student.forfait || 'Non renseigné', color: fuchsiaColor },
        { label: 'HEURES EFFECTUEES', value: totalHours === null ? 'Non renseigné' : `${totalHours.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} h`, color: greenColor },
        { label: 'SEANCES REALISEES', value: completedSessions.length.toString(), color: blackColor }
    ];
    
    const stats2 = [
        { label: 'SEANCES A VENIR', value: upcomingSessions.length.toString(), color: blackColor },
        { label: 'ANNULATIONS', value: totalCancellations.toString(), color: redColor },
        { label: 'DATE D\'INSCRIPTION', value: student.created_at ? new Date(student.created_at).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' }) : 'Non renseigné', color: blackColor }
    ];
    
    doc.setFontSize(9);
    let xPos = 15;
    
    stats.forEach(stat => {
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...darkGray);
        doc.text(stat.label, xPos, yPos);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...stat.color);
        doc.setFontSize(14);
        doc.text(stat.value, xPos, yPos + 7);
        doc.setFontSize(9);
        xPos += 63;
    });
    
    yPos += 15;
    xPos = 15;
    
    stats2.forEach(stat => {
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...darkGray);
        doc.text(stat.label, xPos, yPos);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(...stat.color);
        doc.setFontSize(14);
        doc.text(stat.value, xPos, yPos + 7);
        doc.setFontSize(9);
        xPos += 63;
    });
    
    yPos += 18;
    
    // Historique
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(...fuchsiaColor);
    doc.text('Historique des seances', 15, yPos);
    yPos += 8;
    
    if (completedSessions.length === 0) {
        doc.setFontSize(9);
        doc.setFont('helvetica', 'italic');
        doc.setTextColor(...darkGray);
        doc.text('Aucune seance enregistree.', 15, yPos);
    } else {
        doc.setFillColor(...blackColor);
        doc.rect(15, yPos - 5, 180, 8, 'F');
        doc.setTextColor(...fuchsiaColor);
        doc.setFontSize(9);
        doc.setFont('helvetica', 'bold');
        doc.text('DATE', 20, yPos);
        doc.text('HORAIRE', 70, yPos);
        doc.text('MONITEUR', 110, yPos);
        doc.text('STATUT', 160, yPos);
        
        yPos += 8;
        doc.setTextColor(...blackColor);
        doc.setFont('helvetica', 'normal');
        
        const sessionsToShow = completedSessions.slice(0, 15);
        
        sessionsToShow.forEach((res, index) => {
            if (yPos > 270) {
                doc.addPage();
                yPos = 20;
            }
            
            if (index % 2 === 0) {
                doc.setFillColor(...lightGray);
                doc.rect(15, yPos - 5, 180, 7, 'F');
            }
            
            const slotDate = res.slots?.start_at ? new Date(res.slots.start_at) : null;
            const dateStr = slotDate ? slotDate.toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Europe/Paris' }) : '-';
            const timeStr = slotDate ? slotDate.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }) : '-';
            const instructor = res.slots?.instructor || '-';
            
            let statusStr = 'A venir';
            let statusColor = blackColor;
            const isPast = slotDate && slotDate < now;
            
            if (res.status === 'completed' || res.status === 'done' || (isPast && res.status === 'upcoming')) {
                statusStr = 'Effectue';
                statusColor = greenColor;
            }
            
            doc.setTextColor(...blackColor);
            doc.text(dateStr, 20, yPos);
            doc.text(timeStr, 70, yPos);
            doc.text(instructor, 110, yPos);
            doc.setTextColor(...statusColor);
            doc.setFont('helvetica', 'bold');
            doc.text(statusStr, 160, yPos);
            doc.setFont('helvetica', 'normal');
            
            yPos += 7;
        });
    }
    
    // Pied de page
    const pageCount = doc.internal.getNumberOfPages();
    for (let i = 1; i <= pageCount; i++) {
        doc.setPage(i);
        doc.setFontSize(8);
        doc.setTextColor(...darkGray);
        doc.setFont('helvetica', 'italic');
        doc.text(
            `Document genere le ${new Date().toLocaleDateString('fr-FR')}   Auto Ecole Breteuil   1A Rue Edouard Delanglade, 13006 Marseille`,
            105,
            290,
            { align: 'center' }
        );
    }
}

