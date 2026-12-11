// Convierte un archivo (PDF, Excel/CSV, imagen) en filas de celdas de texto.
// Todo se procesa en este equipo; el OCR usa Tesseract en local.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { createWorker } from 'tesseract.js';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { leerMatriz } from './matriz.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PDFJS_DIR = path.join(ROOT, 'node_modules', 'pdfjs-dist');
const OCR_CACHE = path.join(ROOT, '.ocr-cache');
const OCR_LANGS = ['deu', 'spa', 'eng'];
// pdf.js exige rutas con barra normal y barra final, tambien en Windows.
const dirPdfjs = (n) => path.join(PDFJS_DIR, n).replace(/\\/g, '/') + '/';

// Una pagina de PDF con menos caracteres que esto se trata como escaneada.
const MIN_CHARS_PAGINA = 20;
const MAX_PAGINAS = 60;

const IMG_EXT = new Set(['.png', '.jpg', '.jpeg', '.bmp', '.webp', '.gif', '.tif', '.tiff']);
const HOJA_EXT = new Set(['.xlsx', '.xlsm', '.xls', '.csv', '.ods', '.tsv']);

export function tipoDeArchivo(nombre, mime = '') {
  const ext = path.extname(nombre || '').toLowerCase();
  if (ext === '.pdf' || mime === 'application/pdf') return 'pdf';
  if (HOJA_EXT.has(ext)) return 'hoja';
  if (IMG_EXT.has(ext) || mime.startsWith('image/')) return 'imagen';
  return null;
}

export async function extraer(buffer, nombre, mime) {
  const tipo = tipoDeArchivo(nombre, mime);
  if (!tipo) {
    const err = new Error('Format nicht unterstützt. Bitte PDF, Excel/CSV oder ein Bild verwenden.');
    err.status = 415;
    throw err;
  }
  let res;
  if (tipo === 'hoja') res = extraerHoja(buffer, nombre);
  else if (tipo === 'pdf') res = await extraerPdf(buffer);
  else res = await extraerImagen(buffer);
  return { nombre, tipo, ...res };
}

// ---------- Excel / CSV ----------

function celdaATexto(v) {
  if (v == null) return '';
  if (v instanceof Date) {
    if (Number.isNaN(v.getTime())) return '';
    const p = (n) => String(n).padStart(2, '0');
    return `${p(v.getUTCDate())}.${p(v.getUTCMonth() + 1)}.${v.getUTCFullYear()}`;
  }
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '';
    return String(Math.round(v * 1e6) / 1e6);
  }
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v).replace(/\s+/g, ' ').trim();
}

function extraerHoja(buffer, nombre) {
  const esTexto = /\.(csv|tsv)$/i.test(nombre);
  let wb;
  try {
    wb = esTexto
      ? XLSX.read(buffer.toString('utf8').replace(/^﻿/, ''), { type: 'string', raw: true })
      : XLSX.read(buffer, { type: 'buffer', cellDates: true });
  } catch {
    const err = new Error('Die Tabelle konnte nicht gelesen werden.');
    err.status = 400;
    throw err;
  }
  const filas = [];
  const origen = [];
  for (const nombreHoja of wb.SheetNames) {
    const ws = wb.Sheets[nombreHoja];
    if (!ws || !ws['!ref']) continue;
    const primera = XLSX.utils.decode_range(ws['!ref']).s.r;
    const datos = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '', blankrows: true });
    datos.forEach((fila, i) => {
      const celdas = fila.map(celdaATexto);
      while (celdas.length && celdas[celdas.length - 1] === '') celdas.pop();
      if (!celdas.some((c) => c !== '')) return;
      filas.push(celdas);
      origen.push(`Blatt «${nombreHoja}» · Zeile ${primera + i + 1}`);
    });
  }
  const avisos = filas.length ? [] : ['Die Tabelle ist leer.'];
  // En una hoja de calculo la posicion de la celda es su numero de columna.
  const xs = filas.map((f) => f.map((_, c) => [c, c + 1]));
  // Stundenliste con una hoja por mes y los dias en columnas.
  const matriz = leerMatriz(wb);
  return { filas, xs, origen, ocr: false, paginas: wb.SheetNames.length, avisos, ...(matriz ? { matriz } : {}) };
}

// ---------- Texto con posicion -> filas y celdas ----------

// items: { x, y, w, h, s }  con y = centro vertical, creciente hacia abajo.
export function itemsAFilas(items, { factorHueco = 0.8 } = {}) {
  const limpios = items.filter((i) => i.s && i.s.trim() && i.h > 0);
  limpios.sort((a, b) => a.y - b.y || a.x - b.x);
  const lineas = [];
  for (const it of limpios) {
    const ult = lineas[lineas.length - 1];
    if (ult && Math.abs(it.y - ult.y) <= Math.min(ult.h, it.h) * 0.6) {
      ult.items.push(it);
      const n = ult.items.length;
      ult.y = (ult.y * (n - 1) + it.y) / n;
      ult.h = Math.max(ult.h, it.h);
    } else {
      lineas.push({ y: it.y, h: it.h, items: [it] });
    }
  }
  const filas = [];
  const xs = []; // posicion horizontal [x0, x1] de cada celda
  for (const linea of lineas) {
    linea.items.sort((a, b) => a.x - b.x);
    const celdas = [];
    let actual = '';
    let inicio = 0;
    let finPrev = null;
    const cerrar = () => {
      const s = actual.trim().replace(/\s+/g, ' ');
      if (s) celdas.push({ s, x0: inicio, x1: finPrev });
    };
    for (const it of linea.items) {
      const hueco = finPrev == null ? 0 : it.x - finPrev;
      if (finPrev == null) inicio = it.x;
      if (finPrev != null && hueco > linea.h * factorHueco) {
        cerrar();
        actual = it.s;
        inicio = it.x;
      } else if (finPrev != null && hueco > linea.h * 0.12 && !actual.endsWith(' ') && !it.s.startsWith(' ')) {
        actual += ' ' + it.s;
      } else {
        actual += it.s;
      }
      finPrev = Math.max(finPrev ?? -Infinity, it.x + it.w);
    }
    cerrar();
    if (celdas.length) {
      filas.push(celdas.map((c) => c.s));
      xs.push(celdas.map((c) => [Math.round(c.x0 * 10) / 10, Math.round(c.x1 * 10) / 10]));
    }
  }
  return { filas, xs };
}

// ---------- OCR ----------

let workerPromesa = null;
let cola = Promise.resolve();

async function obtenerWorker() {
  if (!workerPromesa) {
    workerPromesa = (async () => {
      await fs.promises.mkdir(OCR_CACHE, { recursive: true }).catch(() => {}); // sin la carpeta no se guarda nada
      const w = await createWorker(OCR_LANGS, 1, { cachePath: OCR_CACHE });
      await w.setParameters({ tessedit_pageseg_mode: '6', preserve_interword_spaces: '1' });
      return w;
    })();
    workerPromesa.catch(() => { workerPromesa = null; });
  }
  return workerPromesa;
}

// Tesseract procesa de una en una; encadenamos los trabajos.
function enCola(fn) {
  const p = cola.then(fn, fn);
  cola = p.catch(() => {});
  return p;
}

const SOLO_LINEAS = /^[|\[\]_¦!\\/—–\-=:.,;'"`~]+$/;

async function ocrDeImagen(pngBuffer) {
  return enCola(async () => {
    let worker;
    try {
      worker = await obtenerWorker();
    } catch (e) {
      const err = new Error(
        'Die Texterkennung (OCR) konnte nicht gestartet werden. Beim ersten Mal werden die Sprachdaten heruntergeladen, dafür braucht es eine Internetverbindung. Detail: ' + (e?.message || e)
      );
      err.status = 503;
      throw err;
    }
    const { data } = await worker.recognize(pngBuffer, {}, { blocks: true, text: false });
    const items = [];
    let suma = 0;
    let n = 0;
    for (const bloque of data.blocks || []) {
      for (const par of bloque.paragraphs || []) {
        for (const linea of par.lines || []) {
          const hLinea = linea.bbox.y1 - linea.bbox.y0;
          for (const pal of linea.words || []) {
            const s = (pal.text || '').trim().replace(/^[|\[\]¦]+|[|\[\]¦]+$/g, '');
            if (!s || pal.confidence < 25) continue;
            if (SOLO_LINEAS.test(s) && s !== '-' && s !== '.') continue;
            const b = pal.bbox;
            items.push({ x: b.x0, y: (linea.bbox.y0 + linea.bbox.y1) / 2, w: b.x1 - b.x0, h: hLinea, s });
            suma += pal.confidence;
            n++;
          }
        }
      }
    }
    return { items, confianza: n ? suma / n : 0 };
  });
}

async function extraerImagen(buffer) {
  let img;
  try {
    img = await loadImage(buffer);
  } catch {
    const err = new Error('Das Bild konnte nicht gelesen werden.');
    err.status = 400;
    throw err;
  }
  // Las capturas de pantalla tienen poca resolucion: ampliarlas mejora el OCR.
  const escala = img.width < 1400 ? 2.5 : img.width < 2400 ? 1.5 : 1;
  const canvas = createCanvas(Math.round(img.width * escala), Math.round(img.height * escala));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  const { items, confianza } = await ocrDeImagen(canvas.toBuffer('image/png'));
  const { filas, xs } = itemsAFilas(items, { factorHueco: 0.9 });
  const avisos = [];
  if (!filas.length) avisos.push('Die Texterkennung hat im Bild keinen Text gefunden.');
  else if (confianza < 70) avisos.push(`Tiefe OCR-Sicherheit (${Math.round(confianza)} %). Bitte die erkannten Daten prüfen.`);
  return { filas, xs, origen: filas.map((_, i) => `Bild · Zeile ${i + 1} (OCR)`), ocr: true, paginas: 1, confianza: Math.round(confianza), avisos };
}

// ---------- PDF ----------

async function extraerPdf(buffer) {
  let pdf;
  let tarea;
  try {
    tarea = getDocument({
      data: new Uint8Array(buffer),
      standardFontDataUrl: dirPdfjs('standard_fonts'),
      cMapUrl: dirPdfjs('cmaps'),
      cMapPacked: true,
      wasmUrl: dirPdfjs('wasm'),
      iccUrl: dirPdfjs('iccs'),
      isEvalSupported: false,
      verbosity: 0,
    });
    pdf = await tarea.promise;
  } catch (e) {
    if (e?.name !== 'PasswordException') console.error('pdf.js:', e?.message || e);
    const err = new Error(
      e?.name === 'PasswordException' ? 'Das PDF ist mit einem Passwort geschützt.' : 'Das PDF konnte nicht gelesen werden.'
    );
    err.status = 400;
    throw err;
  }
  const filas = [];
  const origen = [];
  const avisos = [];
  const xs = [];
  let usoOcr = false;
  let sumaConf = 0;
  let pagOcr = 0;
  const total = Math.min(pdf.numPages, MAX_PAGINAS);
  if (pdf.numPages > MAX_PAGINAS) avisos.push(`Das PDF hat ${pdf.numPages} Seiten; es werden nur die ersten ${MAX_PAGINAS} gelesen.`);
  try {
    for (let n = 1; n <= total; n++) {
      const pagina = await pdf.getPage(n);
      const vista = pagina.getViewport({ scale: 1 });
      const contenido = await pagina.getTextContent();
      const items = [];
      let caracteres = 0;
      for (const it of contenido.items) {
        if (!it.str || !it.str.trim()) continue;
        const [px, py] = vista.convertToViewportPoint(it.transform[4], it.transform[5]);
        const h = it.height || Math.hypot(it.transform[2], it.transform[3]) || 10;
        items.push({ x: px, y: py - h / 2, w: it.width, h, s: it.str });
        caracteres += it.str.trim().length;
      }
      let filasPagina;
      const conOcr = caracteres < MIN_CHARS_PAGINA;
      if (conOcr) {
        // Pagina escaneada: se dibuja y se pasa por OCR.
        const v2 = pagina.getViewport({ scale: 2.5 });
        const canvas = createCanvas(Math.ceil(v2.width), Math.ceil(v2.height));
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        await pagina.render({ canvasContext: ctx, canvas, viewport: v2 }).promise;
        const r = await ocrDeImagen(canvas.toBuffer('image/png'));
        filasPagina = itemsAFilas(r.items, { factorHueco: 0.9 });
        usoOcr = true;
        sumaConf += r.confianza;
        pagOcr++;
      } else {
        filasPagina = itemsAFilas(items);
      }
      filasPagina.filas.forEach((f, i) => {
        filas.push(f);
        xs.push(filasPagina.xs[i]);
        origen.push(`Seite ${n} · Zeile ${i + 1}${conOcr ? ' (OCR)' : ''}`);
      });
      pagina.cleanup();
    }
  } finally {
    await tarea.destroy().catch(() => {});
  }
  const confianza = pagOcr ? Math.round(sumaConf / pagOcr) : undefined;
  if (usoOcr) avisos.push(`${pagOcr} Seite(n) ohne Text: mit OCR gelesen. Bitte die erkannten Daten prüfen.`);
  if (usoOcr && confianza < 70) avisos.push(`Tiefe OCR-Sicherheit (${confianza} %).`);
  if (!filas.length) avisos.push('Im PDF wurde kein Text gefunden.');
  return { filas, xs, origen, ocr: usoOcr, paginas: pdf.numPages, confianza, avisos };
}

export async function cerrarOcr() {
  if (!workerPromesa) return;
  const w = await workerPromesa.catch(() => null);
  workerPromesa = null;
  if (w) await w.terminate();
}
