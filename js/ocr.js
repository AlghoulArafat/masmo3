// OCR عربي على الجهاز عبر Tesseract.js — كل الملفات محلية داخل التطبيق
let workerP = null;
let onLog = () => {};

export function setOcrLogger(fn) { onLog = fn || (() => {}); }

export async function getWorker() {
  if (workerP) return workerP;
  workerP = (async () => {
    const w = await Tesseract.createWorker('ara', 1, {
      workerPath: 'vendor/tesseract/worker.min.js',
      corePath: 'vendor/tesseract/core',
      langPath: 'vendor/tesseract/lang',
      cacheMethod: 'none',
      logger: m => { try { onLog(m); } catch (e) {} },
      errorHandler: e => console.warn('[ocr]', e),
    });
    await w.setParameters({
      tessedit_pageseg_mode: '3',
      preserve_interword_spaces: '1',
      user_defined_dpi: '300',
    });
    return w;
  })();
  return workerP;
}

// يعيد {text, lines:[{text, conf, y, x, h}], conf}
export async function ocrImage(source) {
  const w = await getWorker();
  const { data } = await w.recognize(source);
  const lines = (data.lines || []).map(l => ({
    text: (l.text || '').replace(/\s+/g, ' ').trim(),
    conf: l.confidence || 0,
    y: l.bbox ? l.bbox.y0 : 0,
    x: l.bbox ? l.bbox.x0 : 0,
    x1: l.bbox ? l.bbox.x1 : 0,
    h: l.bbox ? l.bbox.y1 - l.bbox.y0 : 0,
  })).filter(l => l.text);
  return { text: (data.text || '').trim(), lines, conf: data.confidence || 0 };
}

export async function terminateOcr() {
  if (!workerP) return;
  try { const w = await workerP; await w.terminate(); } catch (e) {}
  workerP = null;
}
