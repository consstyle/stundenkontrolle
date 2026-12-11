// Comparador de documentos: servidor local.
// Solo escucha en 127.0.0.1; los documentos no salen de este equipo.
import express from 'express';
import multer from 'multer';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as XLSX from 'xlsx';
import { extraer, cerrarOcr } from './lib/extract.js';
import { comparar } from './lib/compare.js';
import { generarRapport, opcionesRapport } from './lib/rapport.js';
import { extraerHoras, resumenHoras, resumenMatriz } from './lib/horas.js';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const PUERTO = Number(process.env.PORT) || 3210;
const MAX_MB = 60;

const app = express();
const subida = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MB * 1024 * 1024, files: 1 } });

app.use(express.json({ limit: '50mb' }));
app.use(express.static(path.join(DIR, 'public')));

app.post('/api/extraer', subida.single('archivo'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Datei fehlt.' });
    // multer entrega el nombre en latin1.
    const nombre = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    const inicio = Date.now();
    const datos = await extraer(req.file.buffer, nombre, req.file.mimetype);
    res.json({ ...datos, ms: Date.now() - inicio });
  } catch (e) {
    next(e);
  }
});

function esMatriz(x) {
  return Array.isArray(x) && x.every((f) => Array.isArray(f) && f.every((c) => typeof c === 'string'));
}

app.post('/api/comparar', (req, res, next) => {
  try {
    const { filasA, filasB, xsA, xsB, tipoA, tipoB } = req.body || {};
    const opciones = req.body?.opciones || {};
    if (!esMatriz(filasA) || !esMatriz(filasB)) return res.status(400).json({ error: 'Ungültige Daten.' });
    const col = (v) => (Number.isInteger(v) && v >= 0 ? v : null);
    const hA = extraerHoras(filasA, Array.isArray(xsA) ? xsA : null, { col: col(opciones.colA), exacto: tipoA === 'hoja' });
    // Stundenliste mensual (una hoja por mes, dias en columnas).
    const M = req.body.matrizB;
    if (M && Array.isArray(M.hojas) && Array.isArray(M.grupos) && Array.isArray(M.registros) && Array.isArray(M.ilegibles)) {
      return res.json({
        horas: resumenMatriz(filasA, hA, M, {
          tolerancia: opciones.tolerancia ?? 0.01,
          firma: typeof opciones.firma === 'string' ? opciones.firma : null,
        }),
      });
    }
    const resultado = comparar(filasA, filasB, opciones);
    const hB = extraerHoras(filasB, Array.isArray(xsB) ? xsB : null, { col: col(opciones.colB), exacto: tipoB === 'hoja' });
    const horas = resumenHoras(resultado, filasA, hA, hB, {
      tolerancia: opciones.tolerancia ?? 0.01,
      firma: typeof opciones.firma === 'string' ? opciones.firma : null,
    });
    // La salida es solo la comprobacion de horas.
    res.json({ horas });
  } catch (e) {
    next(e);
  }
});

// Regie-Rapport semanal de un Unternehmer, generado desde la Stundenliste.
app.post('/api/rapport', (req, res) => {
  const M = req.body?.matriz;
  if (!M || !Array.isArray(M.hojas) || !Array.isArray(M.grupos) || !Array.isArray(M.registros)) {
    return res.status(400).json({ error: 'Keine Stundenliste geladen.' });
  }
  const opciones = opcionesRapport(M);
  const { firma, mes } = req.body;
  const rapport = typeof firma === 'string' && firma
    ? generarRapport(M, { firma, mes: /^\d{4}-\d{2}$/.test(mes) ? mes : undefined })
    : null;
  res.json({ opciones, rapport });
});

app.post('/api/exportar', (req, res, next) => {
  try {
    const { cabecera, filas } = req.body || {};
    if (!Array.isArray(cabecera) || !Array.isArray(filas)) return res.status(400).json({ error: 'Ungültige Daten.' });
    const ws = XLSX.utils.aoa_to_sheet([cabecera, ...filas]);
    ws['!cols'] = [{ wch: 20 }, { wch: 28 }, { wch: 60 }, { wch: 28 }, { wch: 60 }, { wch: 40 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Vergleich');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="vergleich.xlsx"');
    res.send(buf);
  } catch (e) {
    next(e);
  }
});

app.use((err, _req, res, _next) => {
  if (err?.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: `Die Datei ist grösser als ${MAX_MB} MB.` });
  const status = err?.status || (err?.type === 'entity.too.large' ? 413 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err?.message || 'Interner Fehler.' });
});

const servidor = app.listen(PUERTO, '127.0.0.1', () => {
  console.log(`Stundenkontrolle bereit: http://localhost:${PUERTO}`);
});

async function salir() {
  servidor.close();
  await cerrarOcr().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', salir);
process.on('SIGTERM', salir);
