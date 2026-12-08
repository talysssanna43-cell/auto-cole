(function (window) {
    'use strict';

    const scriptUrl = document.currentScript.src;
    const assets = new URL('../vendor/expense-ocr/', scriptUrl).href;
    let runtimeRequest;

    function loadRuntime() {
        if (!runtimeRequest) {
            runtimeRequest = new Promise((resolve, reject) => {
                const script = document.createElement('script');
                const fail = () => {
                    script.remove();
                    reject(new Error('OCR_UNAVAILABLE'));
                };
                script.src = assets + 'tesseract.min.js';
                script.onload = () => {
                    if (typeof window.Tesseract?.createWorker === 'function') resolve(window.Tesseract);
                    else fail();
                };
                script.onerror = fail;
                document.head.appendChild(script);
            }).catch(error => {
                runtimeRequest = null;
                throw error;
            });
        }
        return runtimeRequest;
    }

    async function recognize(file, onProgress, signal) {
        if (!(file instanceof Blob) || !file.size || !/^image\/(jpeg|png|webp|bmp)$/i.test(file.type)) {
            throw new Error('OCR_INVALID_IMAGE');
        }
        if (typeof window.Worker !== 'function' || typeof window.WebAssembly !== 'object') throw new Error('OCR_UNAVAILABLE');
        const aborted = () => new DOMException('Lecture du ticket annulée.', 'AbortError');
        if (signal?.aborted) throw aborted();

        let stop;
        const stopped = new Promise((_, reject) => { stop = reject; });
        const cancel = () => stop(aborted());
        const timeout = window.setTimeout(() => stop(new Error('OCR_TIMEOUT')), 60000);
        signal?.addEventListener('abort', cancel, { once: true });

        let starting;
        let worker;
        try {
            const tesseract = await Promise.race([loadRuntime(), stopped]);
            starting = tesseract.createWorker('fra', tesseract.OEM.LSTM_ONLY, {
                workerPath: assets + 'worker.min.js',
                workerBlobURL: false,
                corePath: assets,
                langPath: assets,
                gzip: true,
                cacheMethod: 'none',
                logger: ({ status, progress }) => {
                    if (!signal?.aborted && typeof onProgress === 'function') onProgress({ status, progress });
                },
                errorHandler: () => stop(new Error('OCR_FAILED'))
            });
            worker = await Promise.race([starting, stopped]);
            await Promise.race([worker.setParameters({ tessedit_pageseg_mode: tesseract.PSM.AUTO }), stopped]);
            const { data } = await Promise.race([worker.recognize(file), stopped]);
            return { text: data.text, confidence: data.confidence };
        } finally {
            window.clearTimeout(timeout);
            signal?.removeEventListener('abort', cancel);
            if (worker) await worker.terminate();
            else if (starting) starting.then(lateWorker => lateWorker.terminate()).catch(() => {});
        }
    }

    window.ExpenseReceiptOcr = Object.freeze({ recognize });
})(window);
