// Arranque de la app instalada: servidor local + ventana propia (Edge en modo app).
// Al cerrar la ventana se cierra tambien el servidor.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const PUERTO = 3210;
const DIRECCION = `http://127.0.0.1:${PUERTO}/`;
const DATOS = path.join(process.env.LOCALAPPDATA || process.env.TEMP || '.', 'Stundenkontrolle');
fs.mkdirSync(DATOS, { recursive: true });
const anotar = (e) => {
  try { fs.appendFileSync(path.join(DATOS, 'log.txt'), `${new Date().toISOString()} ${e?.stack || e}\n`); } catch {}
};
process.on('uncaughtException', anotar);
process.on('unhandledRejection', anotar);

const responde = () => new Promise((ok) => {
  const p = http.get(DIRECCION, { timeout: 1500 }, (r) => { r.resume(); ok(true); });
  p.on('error', () => ok(false));
  p.on('timeout', () => { p.destroy(); ok(false); });
});
const esperar = (ms) => new Promise((ok) => setTimeout(ok, ms));

function edge() {
  const bases = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  for (const b of bases) {
    const exe = path.join(b, 'Microsoft', 'Edge', 'Application', 'msedge.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return null;
}

// Si ya hay una instancia abierta, solo se abre otra ventana.
const yaAbierta = await responde();
if (!yaAbierta) {
  // Antes de arrancar: traer la ultima version del repositorio. Un fallo no impide abrir la app.
  try {
    const { actualizar } = await import('./actualizar.js');
    const u = await actualizar({ app: import.meta.dirname, datos: DATOS });
    if (u.estado !== 'aktuell') anotar(`Update: ${u.estado} ${u.hash.slice(0, 7)}`);
  } catch (e) {
    anotar(`Update nicht moeglich: ${e?.message || e}`);
  }
  await import('./server.js');
  for (let i = 0; i < 40 && !(await responde()); i++) await esperar(250);
}

const exe = edge();
if (!exe) {
  // Sin Edge: navegador por defecto; el servidor sigue abierto.
  spawn('cmd', ['/c', 'start', '', DIRECCION], { detached: true, stdio: 'ignore' }).unref();
  if (yaAbierta) process.exit(0);
} else {
  const inicio = Date.now();
  const ventana = spawn(exe, [
    `--app=${DIRECCION}`,
    `--user-data-dir=${path.join(DATOS, 'fenster')}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1180,900',
  ], { stdio: 'ignore' });
  ventana.on('error', anotar);
  ventana.on('exit', () => {
    // Una salida inmediata significa que Edge paso la ventana a otro proceso: se deja el servidor abierto.
    if (yaAbierta || Date.now() - inicio > 5000) process.exit(0);
  });
}
