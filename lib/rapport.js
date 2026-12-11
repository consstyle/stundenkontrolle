// Genera el Regie-Rapport semanal de un Unternehmer a partir de la Stundenliste mensual (ver matriz.js).
// Un rapport por semana (lunes a sabado, cortado en los limites del mes): una fila por trabajador,
// una columna por dia, totales por fila, por dia y de la semana.
const r2 = (v) => Math.round(v * 100) / 100;
const iso = (d) => d.toISOString().slice(0, 10);
const fechaUTC = (s) => new Date(s + 'T00:00:00Z');
const DIAS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

/** Firmas y meses disponibles, para los desplegables. */
export function opcionesRapport(M) {
  const porGrupo = new Map();
  for (const r of M.registros) {
    if (!porGrupo.has(r[2])) porGrupo.set(r[2], new Set());
    porGrupo.get(r[2]).add(r[3].slice(0, 7));
  }
  return [...porGrupo.entries()]
    .map(([g, meses]) => ({ firma: M.grupos[g], meses: [...meses].sort() }))
    .sort((a, b) => a.firma.localeCompare(b.firma, 'de'));
}

/**
 * @param M      matriz de leerMatriz()
 * @param firma  etiqueta del grupo en la Stundenliste ("Sami Armierung")
 * @param mes    "AAAA-MM"; si falta, el ultimo mes con horas de esa firma
 */
export function generarRapport(M, { firma, mes } = {}) {
  const g = M.grupos.indexOf(firma);
  if (g < 0) return null;
  const deFirma = M.registros.filter((r) => r[2] === g);
  if (!mes) mes = deFirma.map((r) => r[3].slice(0, 7)).sort().pop();
  const reg = deFirma.filter((r) => r[3].startsWith(mes));
  if (!reg.length) return { firma, mes, obra: '', hoja: null, semanas: [], total: 0, ilegibles: [] };

  const iHoja = reg[0][0];
  const hoja = M.hojas[iHoja];
  const [anio, nMes] = mes.split('-').map(Number);
  const ultimo = new Date(Date.UTC(anio, nMes, 0)).getUTCDate();

  // Semanas del mes: de lunes a domingo, cortadas en el primer y el ultimo dia del mes.
  const semanas = [];
  let actual = null;
  for (let d = 1; d <= ultimo; d++) {
    const f = new Date(Date.UTC(anio, nMes - 1, d));
    if (!actual || f.getUTCDay() === 1) { actual = []; semanas.push(actual); }
    actual.push(iso(f));
  }

  const nombreDe = (fila) => (M.personas && M.personas[`${iHoja}:${fila}`]) || '';
  const salida = [];
  for (const fechas of semanas) {
    const rs = reg.filter((r) => r[3] >= fechas[0] && r[3] <= fechas[fechas.length - 1]);
    if (!rs.length) continue;
    // Se muestran lunes a sabado; el domingo solo si tiene horas.
    const dias = fechas.filter((f) => fechaUTC(f).getUTCDay() !== 0 || rs.some((r) => r[3] === f));
    const porFila = new Map();
    for (const r of rs) {
      if (!porFila.has(r[1])) porFila.set(r[1], new Array(dias.length).fill(0));
      porFila.get(r[1])[dias.indexOf(r[3])] += r[4];
    }
    const filas = [...porFila.entries()].sort((a, b) => a[0] - b[0]).map(([fila, horas]) => ({
      fila,
      nombre: nombreDe(fila),
      horas: horas.map((h) => (h ? r2(h) : null)),
      total: r2(horas.reduce((s, h) => s + h, 0)),
    }));
    const totalDias = dias.map((_, i) => r2(filas.reduce((s, f) => s + (f.horas[i] || 0), 0)));
    salida.push({
      desde: dias[0],
      hasta: dias[dias.length - 1],
      dias: dias.map((f) => ({ fecha: f, dia: DIAS[fechaUTC(f).getUTCDay()] })),
      filas,
      totalDias,
      total: r2(totalDias.reduce((s, h) => s + h, 0)),
      origen: `Blatt «${hoja.nombre}», Zeilen ${filas[0].fila}–${filas[filas.length - 1].fila}`,
    });
  }

  const ilegibles = (M.ilegibles || [])
    .filter((x) => x[2] === g && x[3].startsWith(mes))
    .map((x) => ({ hoja: M.hojas[x[0]].nombre, celda: x[5] + x[1], texto: x[4], fecha: x[3], leido: x[6] ?? null }));

  return {
    firma,
    mes,
    obra: hoja.obra || '',
    hoja: hoja.nombre,
    semanas: salida,
    total: r2(salida.reduce((s, x) => s + x.total, 0)),
    ilegibles,
  };
}
