// Actualizacion automatica de la app instalada desde el repositorio publico de GitHub.
// Se ejecuta al arrancar, antes del servidor. Si algo falla (sin red, GitHub bloqueado), la app arranca igual.
// Solo descarga codigo: no se envia ningun documento ni dato del usuario.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const REPO = 'consstyle/stundenkontrolle';
const RAMA = 'main';
const CAB = { 'User-Agent': 'stundenkontrolle', 'X-GitHub-Api-Version': '2022-11-28' };

const dependencias = (f) => {
  try { return JSON.stringify(JSON.parse(fs.readFileSync(f, 'utf8')).dependencies || {}); } catch { return ''; }
};

// Devuelve { estado: 'aktuell' | 'aktualisiert' | 'setup', hash }
export async function actualizar({ app, datos }) {
  const fVersion = path.join(app, 'version.txt');
  const instalada = fs.existsSync(fVersion) ? fs.readFileSync(fVersion, 'utf8').trim() : '';

  // Con If-None-Match, GitHub contesta 304 si no hay cambios (y no cuenta para el limite de consultas).
  const cab = { ...CAB, Accept: 'application/vnd.github.sha' };
  if (/^[0-9a-f]{40}$/.test(instalada)) cab['If-None-Match'] = `"${instalada}"`;
  const r = await fetch(`https://api.github.com/repos/${REPO}/commits/${RAMA}`, { headers: cab, signal: AbortSignal.timeout(6000) });
  if (r.status === 304) return { estado: 'aktuell', hash: instalada };
  if (!r.ok) throw new Error(`GitHub antwortet ${r.status}`);
  const hash = (await r.text()).trim();
  if (!/^[0-9a-f]{40}$/.test(hash)) throw new Error('Kein Stand gefunden');
  if (hash === instalada) return { estado: 'aktuell', hash };

  const tmp = path.join(datos, `update-${Date.now()}`);
  try {
    const z = await fetch(`https://codeload.github.com/${REPO}/zip/${hash}`, { headers: CAB, signal: AbortSignal.timeout(60000) });
    if (!z.ok) throw new Error(`Download ${z.status}`);
    fs.mkdirSync(tmp, { recursive: true });
    const zip = path.join(tmp, 'repo.zip');
    fs.writeFileSync(zip, Buffer.from(await z.arrayBuffer()));
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    const x = spawnSync(tar, ['-xf', zip, '-C', tmp], { timeout: 60000, windowsHide: true });
    if (x.status !== 0) throw new Error('Entpacken fehlgeschlagen');
    const dir = fs.readdirSync(tmp, { withFileTypes: true }).find((e) => e.isDirectory());
    if (!dir) throw new Error('Leeres Archiv');
    const src = path.join(tmp, dir.name);

    for (const f of ['server.js', 'package.json', 'lib', 'public', path.join('instalador', 'launcher.js')]) {
      if (!fs.existsSync(path.join(src, f))) throw new Error(`Im Repository fehlt ${f}`);
    }
    // Si cambian las librerias hace falta el paquete de instalacion completo.
    if (dependencias(path.join(src, 'package.json')) !== dependencias(path.join(app, 'package.json'))) {
      return { estado: 'setup', hash };
    }
    for (const d of ['lib', 'public']) fs.cpSync(path.join(src, d), path.join(app, d), { recursive: true, force: true });
    for (const f of ['server.js', 'package.json']) fs.copyFileSync(path.join(src, f), path.join(app, f));
    for (const f of ['launcher.js', 'actualizar.js']) {
      const o = path.join(src, 'instalador', f);
      if (fs.existsSync(o)) fs.copyFileSync(o, path.join(app, f));
    }
    fs.writeFileSync(fVersion, hash + '\n');
    return { estado: 'aktualisiert', hash };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}
