// Lee una Stundenliste con una hoja por mes: trabajadores en filas, dias en columnas.
//   - nombre de la hoja ("Sept-26", "Okt-26", "März-26") -> mes y anio
//   - fila de cabecera con los dias 1..31 (cada dia puede ocupar varias columnas combinadas)
//   - columna a la izquierda de "Name" = etiqueta del grupo / Unternehmer (vale para las filas siguientes)
//   - celdas de dia: horas, o codigos como K, F, ab (se ignoran)
import * as XLSX from 'xlsx';

const MESES = {
  jan: 1, ene: 1, feb: 2, mar: 3, mrz: 3, apr: 4, abr: 4, mai: 5, may: 5, jun: 6, jul: 7,
  aug: 8, ago: 8, sep: 9, okt: 10, oct: 10, nov: 11, dez: 12, dec: 12, dic: 12,
};

function mesDe(texto) {
  const t = String(texto).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '');
  const m = /([a-z]{3})[a-z]*\.?[\s\-_./]*(\d{4}|\d{2})(?!\d)/.exec(t);
  if (!m || !MESES[m[1]]) return null;
  let anio = Number(m[2]);
  if (anio < 100) anio += 2000;
  return { mes: MESES[m[1]], anio };
}

const texto = (c) => (c && c.v != null && !(c.v instanceof Date) ? String(c.v).replace(/\s+/g, ' ').trim() : '');
const dosCifras = (n) => String(n).padStart(2, '0');

/** @returns {null | {hojas, grupos, registros, ilegibles}} null si el libro no tiene este formato */
export function leerMatriz(wb) {
  const hojas = [];
  const grupos = [];
  const idGrupo = new Map();
  const registros = []; // [hoja, fila, grupo, fecha, horas, columna]
  const personas = {}; // "hoja:fila" -> nombre del trabajador
  const ilegibles = []; // [hoja, fila, grupo, fecha, texto, columna]

  for (const nombre of wb.SheetNames) {
    const ws = wb.Sheets[nombre];
    if (!ws || !ws['!ref']) continue;
    const rango = XLSX.utils.decode_range(ws['!ref']);
    const celda = (r, c) => ws[XLSX.utils.encode_cell({ r, c })];

    // Mes y anio: del nombre de la hoja o, si no, de un titulo en las primeras filas.
    let ma = mesDe(nombre);
    for (let r = rango.s.r; !ma && r <= Math.min(rango.e.r, rango.s.r + 3); r++) {
      for (let c = rango.s.c; !ma && c <= Math.min(rango.e.c, rango.s.c + 6); c++) ma = mesDe(texto(celda(r, c)));
    }
    if (!ma) continue;

    // Fila de cabecera: la que tiene muchos numeros de dia.
    let filaCab = -1;
    for (let r = rango.s.r; r <= Math.min(rango.e.r, rango.s.r + 12) && filaCab < 0; r++) {
      let dias = 0;
      for (let c = rango.s.c; c <= rango.e.c; c++) {
        const x = celda(r, c);
        if (x && typeof x.v === 'number' && Number.isInteger(x.v) && x.v >= 1 && x.v <= 31) dias++;
      }
      if (dias >= 20) filaCab = r;
    }
    if (filaCab < 0) continue;
    let colNombre = -1;
    for (let c = rango.s.c; c <= rango.e.c && colNombre < 0; c++) if (/^name$/i.test(texto(celda(filaCab, c)))) colNombre = c;
    if (colNombre < 0) continue;
    const colGrupo = colNombre - 1;

    // Celdas combinadas en la cabecera: todas sus columnas son del mismo dia.
    const inicio = new Map();
    for (const m of ws['!merges'] || []) {
      if (m.s.r <= filaCab && filaCab <= m.e.r) for (let c = m.s.c; c <= m.e.c; c++) inicio.set(c, m.s.c);
    }
    const ultimoDia = new Date(Date.UTC(ma.anio, ma.mes, 0)).getUTCDate();
    const colsDia = []; // [columna, fecha]
    for (let c = colNombre + 1; c <= rango.e.c; c++) {
      const x = celda(filaCab, inicio.has(c) ? inicio.get(c) : c);
      if (!x || typeof x.v !== 'number' || !Number.isInteger(x.v) || x.v < 1 || x.v > ultimoDia) continue;
      colsDia.push([c, `${ma.anio}-${dosCifras(ma.mes)}-${dosCifras(x.v)}`]);
    }
    if (colsDia.length < 20) continue;

    const iHoja = hojas.length;
    hojas.push({ nombre, mes: ma.mes, anio: ma.anio, obra: filaCab > 0 ? texto(celda(filaCab - 1, colNombre)) : '' });
    let grupo = null;
    for (let r = filaCab + 1; r <= rango.e.r; r++) {
      // Las filas de sumas ("Baumeister", "Produktion") cierran la tabla.
      if (/^(baumeister|produktion)$/i.test(texto(celda(r, colNombre)))) break;
      const etiqueta = colGrupo >= 0 ? texto(celda(r, colGrupo)) : '';
      if (etiqueta) {
        const clave = etiqueta.toLowerCase();
        if (!idGrupo.has(clave)) { idGrupo.set(clave, grupos.length); grupos.push(etiqueta); }
        grupo = idGrupo.get(clave);
      }
      if (grupo == null) continue;
      const persona = [texto(celda(r, colNombre)), texto(celda(r, colNombre + 1))].filter(Boolean).join(' ');
      if (persona && persona.toLowerCase() !== etiqueta.toLowerCase()) personas[`${iHoja}:${r + 1}`] = persona;
      for (const [c, fecha] of colsDia) {
        const x = celda(r, c);
        if (!x || x.v == null || x.v === '') continue;
        const col = XLSX.utils.encode_col(c);
        if (typeof x.v === 'number') {
          if (x.v !== 0) registros.push([iHoja, r + 1, grupo, fecha, Math.round(x.v * 1e4) / 1e4, col]);
          continue;
        }
        const t = texto(x);
        if (/^\d+([.,]\d+)?$/.test(t)) registros.push([iHoja, r + 1, grupo, fecha, Number(t.replace(',', '.')), col]);
        else if (/^\d+[.,]{2,}\d+$/.test(t)) {
          // Errata clara de tecleo ("8..5"): se lee como 8.5 y se avisa.
          const v = Number(t.replace(/[.,]+/, '.'));
          registros.push([iHoja, r + 1, grupo, fecha, v, col]);
          ilegibles.push([iHoja, r + 1, grupo, fecha, t, col, v]);
        } else if (/\d/.test(t)) ilegibles.push([iHoja, r + 1, grupo, fecha, t, col, null]);
      }
    }
  }
  return hojas.length ? { hojas, grupos, registros, ilegibles, personas } : null;
}
