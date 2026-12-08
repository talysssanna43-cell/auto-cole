(function () {
    'use strict';

    const initialMessage = 'La photo est lue sur cet appareil pour proposer des champs à vérifier.';
    const imageLimit = 880000;

    async function preparePhoto(file) {
        if (file.type === 'image/svg+xml') throw new Error('INVALID_PHOTO');
        if (file.size > 25000000) throw new Error('PHOTO_TOO_LARGE');
        const url = URL.createObjectURL(file);
        try {
            const image = new Image();
            await new Promise((resolve, reject) => {
                image.onload = resolve;
                image.onerror = reject;
                image.src = url;
            });
            const canvas = document.createElement('canvas');
            const context = canvas.getContext('2d');
            let scale = Math.min(1, 2200 / Math.max(image.naturalWidth, image.naturalHeight));
            for (const quality of [0.88, 0.76, 0.66]) {
                canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
                canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
                context.fillStyle = '#fff';
                context.fillRect(0, 0, canvas.width, canvas.height);
                context.drawImage(image, 0, 0, canvas.width, canvas.height);
                const jpeg = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
                if (jpeg?.type === 'image/jpeg' && jpeg.size <= imageLimit) return jpeg;
                scale *= 0.8;
            }
            throw new Error('PHOTO_TOO_LARGE');
        } finally {
            URL.revokeObjectURL(url);
        }
    }

    function connect(form, defaultDate) {
        const camera = form.querySelector('#expenseCamera');
        const attachment = form.querySelector('#expenseAttachment');
        const status = form.querySelector('#expenseReceiptStatus');
        const previewPanel = form.querySelector('#expenseReceiptPreviewPanel');
        const preview = form.querySelector('#expenseReceiptPreview');
        const actions = form.querySelector('#expenseReceiptActions');
        const remove = form.querySelector('#expenseReceiptRemove');
        const submit = form.querySelector('button[type="submit"]');
        if (!camera || !attachment || !status || !previewPanel || !preview || !actions || !remove || !submit) return null;

        const fields = {
            amount: form.querySelector('#expenseAmount'), date: form.querySelector('#expenseDate'),
            reference: form.querySelector('#expenseReference'), vendor: form.querySelector('#expenseVendor'),
            label: form.querySelector('#expenseLabel'), category: form.querySelector('#expenseCategory')
        };
        const editable = new Set(Object.values(fields));
        const changed = new Set();
        const filled = new Map();
        let request, previewUrl, file = null, pending = false, blocked = false;

        function clearPreview() {
            previewPanel.hidden = true;
            previewPanel.open = false;
            preview.removeAttribute('src');
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            previewUrl = null;
        }

        function clearSuggestions() {
            for (const [input, previous] of filled) {
                if (!changed.has(input)) input.value = previous;
            }
            filled.clear();
        }

        function setBusy(value) {
            pending = value;
            submit.disabled = pending || blocked;
        }

        function applySuggestions(values) {
            for (const [name, input] of Object.entries(fields)) {
                const value = values[name];
                if (!input || !value || changed.has(input)) continue;
                if (input.value && (name !== 'date' || input.value !== defaultDate())) continue;
                const previous = input.value;
                input.value = value;
                if (input.value === value) filled.set(input, previous);
            }
        }

        async function selectFile(selected) {
            request?.abort();
            clearPreview();
            clearSuggestions();
            file = null;
            blocked = false;
            actions.hidden = !selected;
            if (!selected || selected.type === 'application/pdf') {
                file = selected;
                setBusy(false);
                status.textContent = selected ? 'PDF joint. Renseigne les champs avant d’enregistrer.' : initialMessage;
                return;
            }

            const controller = new AbortController();
            request = controller;
            setBusy(true);
            status.textContent = 'Préparation de la photo…';
            try {
                const photo = await preparePhoto(selected);
                if (controller.signal.aborted) return;
                file = photo;
                previewUrl = URL.createObjectURL(photo);
                preview.src = previewUrl;
                previewPanel.hidden = false;
                status.textContent = 'Lecture du ticket…';
                const { text } = await window.ExpenseReceiptOcr.recognize(photo, null, controller.signal);
                if (controller.signal.aborted) return;
                const values = window.ExpenseReceiptParser.parse(text);
                applySuggestions(values);
                status.textContent = filled.size
                    ? 'Champs proposés. Vérifie-les avec la photo avant d’enregistrer.'
                    : Object.values(values).some(Boolean)
                        ? 'Les champs déjà saisis sont conservés. Vérifie la fiche avant d’enregistrer.'
                        : 'Aucun champ n’a pu être proposé. La photo est jointe pour la saisie manuelle.';
            } catch (error) {
                if (controller.signal.aborted) return;
                if (!file && selected.type === 'image/jpeg' && selected.size <= imageLimit) file = selected;
                blocked = !file;
                status.textContent = file
                    ? 'Lecture indisponible. La photo est jointe pour la saisie manuelle.'
                    : 'Impossible de préparer la photo. Reprends-la ou retire la pièce jointe.';
            } finally {
                if (!controller.signal.aborted) setBusy(false);
            }
        }

        function markEdited(event) {
            if (editable.has(event.target)) changed.add(event.target);
        }

        form.addEventListener('input', markEdited);
        form.addEventListener('change', markEdited);
        camera.addEventListener('change', () => {
            attachment.value = '';
            selectFile(camera.files[0] || null);
        });
        attachment.addEventListener('change', () => {
            camera.value = '';
            selectFile(attachment.files[0] || null);
        });
        remove.addEventListener('click', () => {
            camera.value = '';
            attachment.value = '';
            selectFile(null);
        });
        form.addEventListener('reset', () => {
            selectFile(null);
            changed.clear();
        });

        async function readDataUrl() {
            if (!file) return '';
            if (!['image/jpeg', 'application/pdf'].includes(file.type)) throw new Error('INVALID_FILE_TYPE');
            if (file.size > 900000) throw new Error('FILE_TOO_LARGE');
            return new Promise((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => {
                    const value = String(reader.result || '');
                    if (value.length > 1200000) reject(new Error('FILE_TOO_LARGE'));
                    else resolve(value);
                };
                reader.onerror = () => reject(new Error('FILE_READ_FAILED'));
                reader.readAsDataURL(file);
            });
        }

        return { getFile: () => file, readDataUrl, isBusy: () => pending, isBlocked: () => blocked };
    }

    window.AdminExpenseReceipt = { connect };
})();
