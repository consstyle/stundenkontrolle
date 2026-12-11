// Empareja las filas de dos documentos y marca las diferencias.
// No depende de que las columnas coincidan: compara los numeros y el texto de cada fila.

const FECHA = /\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/g;
// Numeros con separador de miles (' ’ espacio . ,) y decimales (. ,).
const HORA = /(?<![\d:.,])(\d{1,3}):([0-5]\d)(?![\d:])/g;
const NUMERO = /(?<![\p{L}\d.,])[-+−]?(?:\d{1,3}(?:['’ ]\d{3})+|\d+(?:[.,]\d{3})*)(?:[.,]\d+)?(?!\d)/gu;

export function aNumero(crudo) {
  let s = crudo.replace(/−/g, '-').replace(/['’ ]/g, '');
  const punto = s.includes('.');
  const coma = s.includes(',');
  if (punto && coma) {
    const dec = s.lastIndexOf('.') > s.lastIndexOf(',') ? '.' : ',';
    const miles = dec === '.' ? ',' : '.';
    s = s.split(miles).join('');
    if (dec === ',') s = s.replace(',', '.');
  } else if (coma) {
    if (/^[-+]?\d{1,3}(,\d{3})+$/.test(s)) s = s.split(',').join('');
    else {
      const i = s.lastIndexOf(',');
      s = s.slice(0, i).split(',').join('') + '.' + s.slice(i + 1);
    }
  } else if (punto) {
    if ((s.match(/\./g) || []).length > 1) s = s.split('.').join('');
  }
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

function normTexto(s) {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function normClave(s) {
  return s.toLowerCase().replace(/\s+/g, '').replace(/[.:)]+$/, '');
}

export function modelar(celdas) {
  const nums = [];
  const partesTexto = [];
  for (const celda of celdas) {
    const fechas = celda.match(FECHA) || [];
    let resto = celda.replace(FECHA, ' ');
    // Horas en formato 8:30 -> 8.5 (para comparar con horas decimales).
    resto = resto.replace(HORA, (m, hh, mm) => {
      nums.push({ v: Math.round((Number(hh) + Number(mm) / 60) * 1e4) / 1e4, crudo: m });
      return ' ';
    });
    resto = resto.replace(NUMERO, (m) => {
      const v = aNumero(m);
      if (v == null) return m;
      nums.push({ v, crudo: m.trim() });
      return ' ';
    });
    partesTexto.push(resto, ...fechas.map((f) => f.replace(/[/-]/g, '.')));
  }
  const texto = normTexto(partesTexto.join(' '));
  const palabras = new Set(texto.split(' ').filter((p) => p.length >= 2));
  const primera = (celdas.find((c) => c.trim()) || '').trim().split(/\s+/)[0] || '';
  const clave = /\d/.test(primera) && primera.length <= 24 ? normClave(primera) : null;
  return { nums, texto, palabras, clave };
}

function claveNum(v) {
  return (Math.round(v * 100) / 100).toFixed(2);
}

function dice(a, b) {
  if (!a.size || !b.size) return 0;
  let comun = 0;
  for (const x of a) if (b.has(x)) comun++;
  return (2 * comun) / (a.size + b.size);
}

function emparejarNumeros(na, nb, tol) {
  const usadoB = new Array(nb.length).fill(false);
  const sobraA = [];
  for (const a of na) {
    let mejor = -1;
    let mejorD = Infinity;
    for (let j = 0; j < nb.length; j++) {
      if (usadoB[j]) continue;
      const d = Math.abs(a.v - nb[j].v);
      if (d <= tol && d < mejorD) { mejor = j; mejorD = d; }
    }
    if (mejor >= 0) usadoB[mejor] = true;
    else sobraA.push(a);
  }
  const sobraB = nb.filter((_, j) => !usadoB[j]);
  return { sobraA, sobraB, iguales: na.length - sobraA.length };
}

function similitud(ma, mb, tol) {
  const t = dice(ma.palabras, mb.palabras);
  const totalNums = ma.nums.length + mb.nums.length;
  const n = totalNums ? (2 * emparejarNumeros(ma.nums, mb.nums, tol).iguales) / totalNums : 0;
  const hayTexto = ma.palabras.size && mb.palabras.size;
  if (!hayTexto && !totalNums) return 0;
  if (!hayTexto) return ma.palabras.size || mb.palabras.size ? n * 0.6 : n;
  if (!totalNums) return t;
  return 0.6 * t + 0.4 * n;
}

function levenshteinRatio(a, b) {
  if (a === b) return 1;
  a = a.slice(0, 400);
  b = b.slice(0, 400);
  const la = a.length;
  const lb = b.length;
  if (!la || !lb) return 0;
  let prev = Array.from({ length: lb + 1 }, (_, i) => i);
  for (let i = 1; i <= la; i++) {
    const cur = [i];
    for (let j = 1; j <= lb; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return 1 - prev[lb] / Math.max(la, lb);
}

function usarClaves(A, B) {
  const estad = (M) => {
    const claves = M.map((m) => m.clave).filter(Boolean);
    const unicas = new Set(claves);
    return { cobertura: M.length ? claves.length / M.length : 0, unicidad: claves.length ? unicas.size / claves.length : 0, unicas };
  };
  const a = estad(A);
  const b = estad(B);
  if (a.cobertura < 0.5 || b.cobertura < 0.5 || a.unicidad < 0.8 || b.unicidad < 0.8) return false;
  let comun = 0;
  for (const k of a.unicas) if (b.unicas.has(k)) comun++;
  return comun >= 0.3 * Math.min(a.unicas.size, b.unicas.size) && comun >= 2;
}

/**
 * @param {string[][]} filasA
 * @param {string[][]} filasB
 * @param {{tolerancia?:number, modo?:'auto'|'clave'|'parecido', umbralTexto?:number, ignorarTexto?:boolean}} opciones
 */
export function comparar(filasA, filasB, opciones = {}) {
  const tol = Math.max(0, Number(opciones.tolerancia ?? 0.005)) + 1e-9;
  const umbralTexto = opciones.umbralTexto ?? 0.9;
  const modo = opciones.modo || 'auto';
  const A = filasA.map(modelar);
  const B = filasB.map(modelar);
  const parejaA = new Array(A.length).fill(-1);
  const parejaB = new Array(B.length).fill(-1);
  const porClave = new Array(A.length).fill(false);

  const conClaves = modo === 'clave' || (modo === 'auto' && usarClaves(A, B));
  if (conClaves) {
    const indice = new Map();
    B.forEach((m, j) => {
      if (!m.clave) return;
      if (!indice.has(m.clave)) indice.set(m.clave, []);
      indice.get(m.clave).push(j);
    });
    A.forEach((m, i) => {
      const lista = m.clave && indice.get(m.clave);
      if (lista && lista.length) {
        const j = lista.shift();
        parejaA[i] = j;
        parejaB[j] = i;
        porClave[i] = true;
      }
    });
  }

  // Resto: emparejar por parecido (texto + numeros), de mejor a peor.
  const umbral = conClaves ? 0.6 : 0.5;
  const tokens = (m) => [...m.palabras, ...m.nums.map((n) => '#' + claveNum(n.v))];
  const indiceTok = new Map();
  B.forEach((m, j) => {
    if (parejaB[j] >= 0) return;
    for (const t of tokens(m)) {
      if (!indiceTok.has(t)) indiceTok.set(t, []);
      indiceTok.get(t).push(j);
    }
  });
  const candidatos = [];
  A.forEach((m, i) => {
    if (parejaA[i] >= 0) return;
    const vistos = new Set();
    for (const t of tokens(m)) {
      const lista = indiceTok.get(t);
      if (!lista || lista.length > 2000) continue;
      for (const j of lista) vistos.add(j);
    }
    for (const j of vistos) {
      const s = similitud(m, B[j], tol);
      if (s >= umbral) {
        const pos = Math.abs(i / Math.max(1, A.length) - j / Math.max(1, B.length));
        candidatos.push([s, pos, i, j]);
      }
    }
  });
  candidatos.sort((x, y) => y[0] - x[0] || x[1] - y[1]);
  for (const [, , i, j] of candidatos) {
    if (parejaA[i] >= 0 || parejaB[j] >= 0) continue;
    parejaA[i] = j;
    parejaB[j] = i;
  }

  const filas = [];
  const resumen = { igual: 0, numero: 0, texto: 0, soloA: 0, soloB: 0 };
  A.forEach((ma, i) => {
    const j = parejaA[i];
    if (j < 0) {
      filas.push({ orden: i, estado: 'soloA', a: i, b: null, difs: [] });
      resumen.soloA++;
      return;
    }
    const mb = B[j];
    const { sobraA, sobraB } = emparejarNumeros(ma.nums, mb.nums, tol);
    const difs = [];
    for (let k = 0; k < Math.max(sobraA.length, sobraB.length); k++) {
      const a = sobraA[k];
      const b = sobraB[k];
      difs.push({ a: a ? a.crudo : null, b: b ? b.crudo : null, delta: a && b ? Math.round((b.v - a.v) * 1e6) / 1e6 : null });
    }
    const simTexto = levenshteinRatio(ma.texto, mb.texto);
    const textoDistinto = !opciones.ignorarTexto && simTexto < umbralTexto;
    const estado = difs.length ? 'numero' : textoDistinto ? 'texto' : 'igual';
    resumen[estado]++;
    filas.push({ orden: i, estado, a: i, b: j, difs, textoDistinto, simTexto: Math.round(simTexto * 100), porClave: porClave[i] });
  });
  // Las filas que solo estan en B se colocan tras la fila emparejada anterior.
  const emparejadas = filas.filter((f) => f.b != null).sort((x, y) => x.b - y.b);
  B.forEach((_, j) => {
    if (parejaB[j] >= 0) return;
    let ancla = -1;
    for (const f of emparejadas) {
      if (f.b < j) ancla = f.orden;
      else break;
    }
    filas.push({ orden: ancla + 0.5 + j * 1e-6, estado: 'soloB', a: null, b: j, difs: [] });
    resumen.soloB++;
  });
  filas.sort((x, y) => x.orden - y.orden);
  filas.forEach((f) => delete f.orden);
  return { filas, resumen, metodo: conClaves ? 'clave' : 'parecido', total: filas.length };
}
