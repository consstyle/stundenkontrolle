// Localiza la columna de horas (y la de firma) de un documento y suma las horas.
// Metodo 1: cabecera de columna ("Std.", "Stunden", "h"...) y posicion horizontal de las celdas.
// Metodo 2 (sin cabecera): numero seguido de la unidad "h" / "Std." en la misma fila.
import { aNumero } from './compare.js';

const NO_HORAS = /ansatz|satz|preis|tarif|lohn|chf|fr\.|betrag|kosten|€|eur/i;
const FUERTE = /(^|[^\p{L}])(std|stdn|stunden\p{L}*|hours?|hrs|horas|arbeitszeit|arbeitsstunden|regiestunden)([^\p{L}]|$)/iu;
const SOLO_H = /^\[?h\]?\.?$/i;
const DEBIL = /^(menge|anzahl|anz|dauer|zeit|quantity|qty|cantidad)\.?$/i;
const FIRMA = /firma|subunternehmer|unternehmer|unternehmen|lieferant|kreditor|company|empresa/i;
const TOTAL = /(^|[^\p{L}])(total|summe|zwischentotal|zwischensumme|übertrag|uebertrag|subtotal|gesamt\p{L}*|netto|brutto|mwst|rabatt|skonto)([^\p{L}]|$)/iu;
const CELDA_NUM = /^[-+−]?\d[\d'’ .,]*(?::[0-5]\d)?\s*(h|std\.?|stunden)?$/i;
const CON_UNIDAD = /(?<![\p{L}\d.,:])(\d[\d'’.,]*(?::[0-5]\d)?)\s*(h|std\.?|stdn\.?|stunden)(?![\p{L}\d])/iu;
const UNIDAD_H = /\d\s*(h|std\.?|stdn\.?|stunden)$/i;
const FORMAS = new Set(['ag', 'gmbh', 'sa', 'sarl', 'kg', 'co', 'cie', 'und', 'sl', 'ltd', 'inc']);

function fuerza(celda) {
  const c = celda.trim();
  if (!c || NO_HORAS.test(c)) return 0;
  if (FUERTE.test(c) || SOLO_H.test(c)) return 2;
  if (DEBIL.test(c)) return 1;
  return 0;
}

export function aHoras(texto) {
  const s = texto.trim().replace(/\s*(h|std\.?|stdn\.?|stunden)$/i, '').trim();
  const m = /^([-+−]?)(\d{1,4}):([0-5]\d)$/.exec(s);
  if (m) {
    const v = Number(m[2]) + Number(m[3]) / 60;
    return m[1] === '-' || m[1] === '−' ? -v : v;
  }
  if (!/^[-+−]?\d[\d'’ .,]*$/.test(s)) return null;
  return aNumero(s);
}

const esCabecera = (fila) => fila.filter((c) => c.trim()).length >= 2 && !fila.some((c) => CELDA_NUM.test(c.trim()));

function buscarCabecera(filas) {
  let debil = null;
  const limite = Math.min(filas.length, 80);
  for (let i = 0; i < limite; i++) {
    if (!esCabecera(filas[i])) continue;
    for (let c = 0; c < filas[i].length; c++) {
      const f = fuerza(filas[i][c]);
      if (f === 2) return { fila: i, celda: c };
      if (f === 1 && !debil) debil = { fila: i, celda: c };
    }
  }
  return debil;
}

const redondear = (v) => Math.round(v * 1e4) / 1e4;

const FECHA_DMA = /(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](\d{4}|\d{2})(?!\d)/;
const FECHA_ISO = /(?<!\d)(\d{4})-(\d{2})-(\d{2})(?!\d)/;

// Todas las fechas de una fila, como "AAAA-MM-DD" (asi se pueden ordenar y comparar).
export function todasLasFechas(fila) {
  const salida = [];
  const anotar = (a, m, d) => {
    if (m < 1 || m > 12 || d < 1 || d > 31 || a < 1990 || a > 2100) return;
    salida.push(`${a}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
  };
  for (const celda of fila) {
    for (const r of celda.matchAll(new RegExp(FECHA_ISO, 'g'))) anotar(Number(r[1]), Number(r[2]), Number(r[3]));
    for (const r of celda.replace(new RegExp(FECHA_ISO, 'g'), ' ').matchAll(new RegExp(FECHA_DMA, 'g'))) {
      anotar(Number(r[3]) < 100 ? Number(r[3]) + 2000 : Number(r[3]), Number(r[2]), Number(r[1]));
    }
  }
  return salida;
}

export const primeraFecha = (fila) => todasLasFechas(fila)[0] ?? null;

function norm(s) {
  return ' ' + s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim() + ' ';
}

/**
 * @param {string[][]} filas
 * @param {number[][][]|null} xs   posicion [x0, x1] de cada celda
 * @param {{col?: number|null, exacto?: boolean}} opciones  exacto = columnas fijas (Excel)
 */
export function extraerHoras(filas, xs, { col = null, exacto = false } = {}) {
  const auto = buscarCabecera(filas);
  let filaCab = auto ? auto.fila : filas.slice(0, 80).findIndex((f) => f.filter((c) => c.trim()).length >= 3 && esCabecera(f));
  if (filaCab < 0) filaCab = null;
  const opciones = filaCab == null ? [] : filas[filaCab].map((texto, i) => ({ i, texto })).filter((o) => o.texto.trim());
  let sel = null;
  if (col != null && opciones.some((o) => o.i === col)) sel = col;
  else if (auto) sel = auto.celda;

  const porFila = {};
  const firmaPorFila = {};
  let declarado = null;
  let n = 0;
  let suma = 0;
  let metodo = null;
  let colFirma = null;
  const anotar = (i, v) => { porFila[i] = redondear(v); suma += v; n++; };
  const esTotal = (fila) => TOTAL.test(fila.join(' '));

  if (sel != null && xs && xs[filaCab]?.[sel]) {
    const cab = xs[filaCab];
    const dist = (p, q) =>
      exacto ? (p[0] === q[0] ? 0 : Infinity) : Math.min(Math.abs(p[1] - q[1]), Math.abs((p[0] + p[1]) / 2 - (q[0] + q[1]) / 2), Math.abs(p[0] - q[0]));
    let ancho = 0;
    for (const f of xs) for (const p of f) if (p[1] > ancho) ancho = p[1];
    // Celda de la fila i que cae bajo la cabecera k (y no bajo otra cabecera mas cercana).
    const celdaEn = (i, k, soloNumeros) => {
      const h = cab[k];
      const margen = exacto ? 0 : Math.max((h[1] - h[0]) * 0.75, ancho * 0.03);
      let mejor = -1;
      let mejorD = Infinity;
      for (let c = 0; c < filas[i].length; c++) {
        const t = filas[i][c].trim();
        if (!t || !xs[i]?.[c] || CELDA_NUM.test(t) !== soloNumeros) continue;
        const d = dist(xs[i][c], h);
        if (d > margen || d >= mejorD) continue;
        let otraMasCerca = false;
        for (let j = 0; j < cab.length; j++) {
          if (j !== k && filas[filaCab][j].trim() && dist(xs[i][c], cab[j]) < d) { otraMasCerca = true; break; }
        }
        if (otraMasCerca) continue;
        mejor = c;
        mejorD = d;
      }
      return mejor;
    };
    const iFirma = filas[filaCab].findIndex((c, k) => k !== sel && FIRMA.test(c));
    if (iFirma >= 0) colFirma = iFirma;
    const soloConUnidad = col == null && fuerza(filas[filaCab][sel]) === 1 &&
      filas.some((f, i) => i > filaCab && f.some((c) => UNIDAD_H.test(c.trim()) && CELDA_NUM.test(c.trim())));
    let firmaActual = null; // la firma suele escribirse una vez y valer para las filas siguientes
    for (let i = filaCab + 1; i < filas.length; i++) {
      const fila = filas[i];
      if (colFirma != null) {
        const cf = celdaEn(i, colFirma, false);
        if (cf >= 0 && !esTotal(fila)) firmaActual = fila[cf].trim();
      }
      const ch = celdaEn(i, sel, true);
      if (ch < 0) continue;
      // Bajo una cabecera generica ("Menge") solo valen las cantidades con unidad de horas.
      if (soloConUnidad && !UNIDAD_H.test(fila[ch].trim())) continue;
      const v = aHoras(fila[ch]);
      if (v == null) continue;
      if (esTotal(fila)) declarado = redondear(v);
      else {
        anotar(i, v);
        if (firmaActual) firmaPorFila[i] = firmaActual;
      }
    }
    if (n) metodo = 'columna';
  }

  if (!n && col == null) {
    declarado = null;
    for (let i = 0; i < filas.length; i++) {
      const m = CON_UNIDAD.exec(filas[i].join(' '));
      if (!m) continue;
      const v = aHoras(m[1]);
      if (v == null) continue;
      if (esTotal(filas[i])) declarado = redondear(v);
      else anotar(i, v);
    }
    if (n) metodo = 'unidad';
  }

  // Fecha de cada fila con horas. En una tabla, la fecha suele escribirse una vez y valer para las filas siguientes.
  const fechaPorFila = {};
  if (metodo === 'columna') {
    let ultima = null;
    for (let i = filaCab + 1; i < filas.length; i++) {
      const f = primeraFecha(filas[i]);
      if (f) ultima = f;
      if (porFila[i] !== undefined && ultima) fechaPorFila[i] = ultima;
    }
  } else if (metodo === 'unidad') {
    for (const i of Object.keys(porFila)) {
      const f = primeraFecha(filas[i]);
      if (f) fechaPorFila[i] = f;
    }
  }
  // Periodo de cada fila: una fila puede traer un rango ("01.09.26-04.09.26") o un solo dia.
  const periodoPorFila = {};
  for (const i of Object.keys(porFila)) {
    const todas = todasLasFechas(filas[i]).sort();
    if (todas.length >= 2) periodoPorFila[i] = { desde: todas[0], hasta: todas[todas.length - 1] };
    else if (fechaPorFila[i]) periodoPorFila[i] = { desde: fechaPorFila[i], hasta: fechaPorFila[i] };
  }
  // Fecha del documento (fecha de la factura): se busca encima de la tabla.
  let fechaDoc = null;
  const tope = filaCab != null ? filaCab : Math.min(filas.length, 15);
  for (let i = 0; i < tope; i++) {
    const f = primeraFecha(filas[i]);
    if (!f) continue;
    if (/rechnungsdatum|datum|date|fecha|vom/i.test(filas[i].join(' '))) { fechaDoc = { fecha: f, fila: i }; break; }
    if (!fechaDoc) fechaDoc = { fecha: f, fila: i };
  }

  return {
    fechaPorFila,
    periodoPorFila,
    fechaDoc,
    encontrado: n > 0,
    total: redondear(suma),
    n,
    metodo,
    cabecera: metodo === 'columna' ? { fila: filaCab, texto: filas[filaCab][sel] } : null,
    declarado,
    opciones,
    sel: metodo === 'columna' ? sel : null,
    porFila,
    firmaPorFila: metodo === 'columna' ? firmaPorFila : {},
  };
}

// Busca en el texto de la factura el nombre de una de las firmas de la lista.
function firmaEnTexto(nombres, texto) {
  let mejor = null;
  let mejorLargo = 0;
  for (const nombre of nombres) {
    const completo = norm(nombre);
    const nucleo = ' ' + completo.trim().split(' ').filter((p) => !FORMAS.has(p)).join(' ') + ' ';
    const largo = texto.includes(completo) ? completo.length : nucleo.trim().length >= 4 && texto.includes(nucleo) ? nucleo.length : 0;
    if (largo > mejorLargo) { mejor = nombre; mejorLargo = largo; }
  }
  return mejor;
}

const publico = ({ porFila, firmaPorFila, fechaPorFila, periodoPorFila, ...resto }) => resto;
const GENERICAS = new Set(['armierung', 'generalbau', 'akkord', 'polier', 'regie', 'baumeister', 'produktion', 'gruppe', 'groupe', 'team']);

// Si el nombre completo no aparece, vale una palabra propia del nombre ("Sami" en "Sami Armierung").
function firmaPorPalabras(nombres, textoNorm) {
  let mejor = null;
  let mejorP = 0;
  let empate = false;
  for (const nombre of nombres) {
    const palabras = norm(nombre).trim().split(' ').filter((p) => p.length >= 4 && !FORMAS.has(p) && !GENERICAS.has(p));
    let p = 0;
    for (const w of palabras) if (textoNorm.includes(' ' + w + ' ')) p++;
    if (p > mejorP) { mejor = nombre; mejorP = p; empate = false; } else if (p && p === mejorP) empate = true;
  }
  return empate ? null : mejor;
}

/**
 * Comprobacion contra una Stundenliste mensual (dias en columnas, ver matriz.js).
 * Para cada periodo facturado suma en la lista las horas del Unternehmer en esos dias.
 */
export function resumenMatriz(filasA, hA, M, { tolerancia = 0.01, firma = null } = {}) {
  const tol = Math.max(0, Number(tolerancia) || 0) + 1e-9;
  const suma = (rs) => redondear(rs.reduce((s, r) => s + r[4], 0));

  const totalGrupo = new Array(M.grupos.length).fill(0);
  for (const r of M.registros) totalGrupo[r[2]] += r[4];
  const lista = M.grupos
    .map((nombre, g) => ({ nombre, total: redondear(totalGrupo[g]) }))
    .filter((f) => f.total > 0)
    .sort((x, y) => x.nombre.localeCompare(y.nombre, 'de'));
  let elegida = null;
  let automatica = false;
  if (firma && M.grupos.includes(firma)) elegida = firma;
  else {
    const t = norm(filasA.map((f) => f.join(' ')).join(' '));
    const nombres = lista.map((f) => f.nombre);
    elegida = firmaEnTexto(nombres, t) || firmaPorPalabras(nombres, t);
    automatica = elegida != null;
  }
  const g = elegida == null ? -1 : M.grupos.indexOf(elegida);
  const reg = M.registros.filter((r) => r[2] === g);

  // Periodos facturados.
  const periodos = [];
  const sinFecha = [];
  for (const i of Object.keys(hA.porFila).map(Number).sort((x, y) => x - y)) {
    const p = hA.periodoPorFila[i];
    if (p) periodos.push({ i, desde: p.desde, hasta: p.hasta, ha: hA.porFila[i] });
    else sinFecha.push(i);
  }
  periodos.sort((x, y) => x.desde.localeCompare(y.desde) || x.i - y.i);
  const span = periodos.length
    ? { desde: periodos[0].desde, hasta: periodos.reduce((m, p) => (p.hasta > m ? p.hasta : m), periodos[0].hasta) }
    : null;

  const porHoja = (rs) => {
    const mapa = new Map();
    for (const r of rs) {
      const x = mapa.get(r[0]) || { hoja: M.hojas[r[0]].nombre, min: r[1], max: r[1], n: 0 };
      x.min = Math.min(x.min, r[1]);
      x.max = Math.max(x.max, r[1]);
      x.n++;
      mapa.set(r[0], x);
    }
    return [...mapa.values()];
  };
  const refDe = (rs) => porHoja(rs).map((x) => `Blatt «${x.hoja}», Zeilen ${x.min}–${x.max}`).join('; ');

  const lineas = [];
  let lineasOk = 0;
  for (const p of periodos) {
    const rs = reg.filter((r) => r[3] >= p.desde && r[3] <= p.hasta);
    const hb = suma(rs);
    const dif = redondear(p.ha - hb);
    const ok = rs.length > 0 && Math.abs(dif) <= tol;
    if (ok) lineasOk++;
    lineas.push({
      desde: p.desde, hasta: p.hasta, as: [p.i], bs: [], refB: rs.length ? refDe(rs) : null,
      ha: p.ha, hb: rs.length ? hb : null, dif, estado: ok ? 'ok' : rs.length ? 'dif' : 'soloA',
    });
  }
  // Dias con horas en la lista, dentro del tramo facturado, que ningun periodo de la factura cubre.
  const enTramo = span ? reg.filter((r) => r[3] >= span.desde && r[3] <= span.hasta) : [];
  const cubierto = (f) => periodos.some((p) => f >= p.desde && f <= p.hasta);
  const huecos = new Map();
  for (const r of enTramo) {
    if (cubierto(r[3])) continue;
    if (!huecos.has(r[3])) huecos.set(r[3], []);
    huecos.get(r[3]).push(r);
  }
  for (const [f, rs] of huecos) {
    const hb = suma(rs);
    lineas.push({ desde: f, hasta: f, as: [], bs: [], refB: refDe(rs), ha: null, hb, dif: redondear(-hb), estado: 'soloB' });
  }
  lineas.sort((x, y) => x.desde.localeCompare(y.desde));
  for (const i of sinFecha) {
    lineas.push({ desde: null, hasta: null, as: [i], bs: [], refB: null, ha: hA.porFila[i], hb: null, dif: hA.porFila[i], estado: 'sinFecha' });
  }

  // Periodos de la misma factura que se pisan: esas horas estarian facturadas dos veces.
  const solapes = [];
  let tope = null;
  for (const p of periodos) {
    if (tope && p.desde <= tope.hasta) solapes.push({ a: tope.i, b: p.i });
    if (!tope || p.hasta > tope.hasta) tope = p;
  }

  // Meses del tramo facturado sin hoja en la lista.
  const faltanHojas = [];
  if (span) {
    let [a, m] = span.desde.split('-').map(Number);
    const [af, mf] = span.hasta.split('-').map(Number);
    while (a < af || (a === af && m <= mf)) {
      if (!M.hojas.some((h) => h.anio === a && h.mes === m)) faltanHojas.push(`${String(m).padStart(2, '0')}.${a}`);
      if (++m > 12) { m = 1; a++; }
    }
  }

  const ilegibles = M.ilegibles
    .filter((x) => x[2] === g && span && x[3] >= span.desde && x[3] <= span.hasta)
    .map((x) => ({ hoja: M.hojas[x[0]].nombre, celda: x[5] + x[1], texto: x[4], fecha: x[3], leido: x[6] ?? null }));

  const fechaFactura = hA.fechaDoc ? hA.fechaDoc.fecha : null;
  const posteriores = fechaFactura ? periodos.filter((p) => p.hasta > fechaFactura).length : 0;
  const totalB = suma(enTramo);
  const dif = redondear(hA.total - totalB);
  return {
    modo: 'matriz',
    A: publico(hA),
    B: { encontrado: enTramo.length > 0, total: totalB, n: enTramo.length, metodo: 'matriz', cabecera: null, opciones: [], sel: null, declarado: null, hojas: porHoja(enTramo) },
    firma: { nombre: elegida, automatica, lista, hayColumna: true },
    porFecha: true,
    periodo: span,
    fuera: { n: 0, total: 0 },
    fechaFactura,
    posteriores,
    dif,
    coincide: hA.encontrado && enTramo.length > 0 && Math.abs(dif) <= tol,
    lineas,
    lineasOk,
    ilegibles,
    solapes,
    faltanHojas,
  };
}

/**
 * Une el resultado de comparar() con las horas de cada documento.
 * A = factura / Rapport, B = lista de Excel.
 */
export function resumenHoras(resultado, filasA, hA, hB, { tolerancia = 0.01, firma = null } = {}) {
  const tol = Math.max(0, Number(tolerancia) || 0) + 1e-9;

  // Firmas de la lista, con sus horas.
  const porFirma = new Map();
  for (const [i, v] of Object.entries(hB.porFila)) {
    const f = hB.firmaPorFila[i];
    if (f) porFirma.set(f, (porFirma.get(f) || 0) + v);
  }
  const lista = [...porFirma].map(([nombre, total]) => ({ nombre, total: redondear(total) })).sort((x, y) => x.nombre.localeCompare(y.nombre, 'de'));
  let elegida = null;
  let automatica = false;
  if (firma && porFirma.has(firma)) elegida = firma;
  else if (firma !== '*' && lista.length) {
    elegida = firmaEnTexto(lista.map((f) => f.nombre), norm(filasA.map((f) => f.join(' ')).join(' ')));
    automatica = elegida != null;
  }
  const enFirma = (i) => elegida == null || hB.firmaPorFila[i] === elegida;

  // Con fechas en los dos documentos se compara dia por dia, y de la lista solo cuenta el periodo de la factura.
  const conFecha = (h, filtro) => {
    const idx = Object.keys(h.porFila).filter(filtro);
    return idx.length > 0 && idx.filter((i) => h.fechaPorFila[i]).length >= idx.length * 0.8;
  };
  const porFecha = conFecha(hA, () => true) && conFecha(hB, enFirma);
  let periodo = null;
  let fuera = { n: 0, total: 0 };
  if (porFecha) {
    const fechasA = Object.values(hA.fechaPorFila).sort();
    periodo = { desde: fechasA[0], hasta: fechasA[fechasA.length - 1] };
  }
  const enPeriodo = (i) => {
    if (!periodo) return true;
    const f = hB.fechaPorFila[i];
    return !f || (f >= periodo.desde && f <= periodo.hasta);
  };

  let totalB = 0;
  let nB = 0;
  for (const [i, v] of Object.entries(hB.porFila)) {
    if (!enFirma(i)) continue;
    if (!enPeriodo(i)) { fuera.n++; fuera.total += v; continue; }
    totalB += v;
    nB++;
  }
  totalB = redondear(totalB);
  fuera.total = redondear(fuera.total);

  const lineas = [];
  let lineasOk = 0;
  if (porFecha) {
    const dias = new Map();
    const dia = (f) => {
      if (!dias.has(f)) dias.set(f, { fecha: f, as: [], bs: [], ha: null, hb: null });
      return dias.get(f);
    };
    for (const [i, v] of Object.entries(hA.porFila)) {
      const d = dia(hA.fechaPorFila[i] || '');
      d.as.push(Number(i));
      d.ha = (d.ha || 0) + v;
    }
    for (const [i, v] of Object.entries(hB.porFila)) {
      if (!enFirma(i) || !enPeriodo(i)) continue;
      const d = dia(hB.fechaPorFila[i] || '');
      d.bs.push(Number(i));
      d.hb = (d.hb || 0) + v;
    }
    for (const d of [...dias.values()].sort((x, y) => x.fecha.localeCompare(y.fecha))) {
      const ha = d.ha == null ? null : redondear(d.ha);
      const hb = d.hb == null ? null : redondear(d.hb);
      if (ha != null && hb != null && Math.abs(ha - hb) <= tol) { lineasOk++; continue; }
      lineas.push({
        fecha: d.fecha || null, as: d.as, bs: d.bs, ha, hb,
        dif: redondear((ha || 0) - (hb || 0)),
        estado: ha == null ? 'soloB' : hb == null ? 'soloA' : 'dif',
      });
    }
  } else {
    for (const f of resultado.filas) {
      const ha = f.a != null ? hA.porFila[f.a] : undefined;
      const hb = f.b != null && enFirma(f.b) ? hB.porFila[f.b] : undefined;
      if (ha === undefined && hb === undefined) continue;
      if (ha !== undefined && hb !== undefined) {
        if (Math.abs(ha - hb) <= tol) { lineasOk++; continue; }
        lineas.push({ fecha: null, as: [f.a], bs: [f.b], ha, hb, dif: redondear(ha - hb), estado: 'dif' });
      } else if (ha !== undefined) {
        lineas.push({ fecha: null, as: [f.a], bs: [], ha, hb: null, dif: redondear(ha), estado: 'soloA' });
      } else {
        lineas.push({ fecha: null, as: [], bs: [f.b], ha: null, hb, dif: redondear(-hb), estado: 'soloB' });
      }
    }
  }

  // Horas con fecha posterior a la fecha de la factura: no pueden estar bien.
  const fechaFactura = hA.fechaDoc ? hA.fechaDoc.fecha : null;
  let posteriores = 0;
  if (fechaFactura) for (const f of Object.values(hA.fechaPorFila)) if (f > fechaFactura) posteriores++;

  const ambos = hA.encontrado && nB > 0;
  const dif = redondear(hA.total - totalB);
  return {
    A: publico(hA),
    B: { ...publico(hB), total: totalB, n: nB, totalLista: hB.total },
    firma: { nombre: elegida, automatica, lista, hayColumna: lista.length > 0 },
    porFecha,
    periodo,
    fuera,
    fechaFactura,
    posteriores,
    dif,
    coincide: ambos && Math.abs(dif) <= tol,
    lineas,
    lineasOk,
  };
}
