// Monta el paquete instalable para Windows: dist/Stundenkontrolle-Setup.zip
// Uso: node instalador/construir.mjs
// El paquete lleva su propio node.exe; se instala en %LOCALAPPDATA%\Programs sin permisos de administrador.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createCanvas } from '@napi-rs/canvas';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(os.tmpdir(), 'stundenkontrolle-build');
const PAQ = path.join(TMP, 'Stundenkontrolle Setup');
const PROG = path.join(PAQ, 'programm');
const APP = path.join(PROG, 'app');
const ZIP = path.join(RAIZ, 'dist', 'Stundenkontrolle-Setup.zip');
const CRLF = (t) => t.trim().replace(/\r?\n/g, '\r\n') + '\r\n';

fs.rmSync(TMP, { recursive: true, force: true });
fs.mkdirSync(APP, { recursive: true });
fs.mkdirSync(path.join(PROG, 'runtime'), { recursive: true });

// 1. Programa
for (const f of ['server.js', 'package.json']) fs.copyFileSync(path.join(RAIZ, f), path.join(APP, f));
for (const d of ['lib', 'public', 'node_modules']) fs.cpSync(path.join(RAIZ, d), path.join(APP, d), { recursive: true });
for (const f of ['launcher.js', 'actualizar.js']) fs.copyFileSync(path.join(RAIZ, 'instalador', f), path.join(APP, f));
// Version del paquete = commit actual; el actualizador la compara con el repositorio.
const head = spawnSync('git', ['-C', RAIZ, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
if (head.status === 0) fs.writeFileSync(path.join(APP, 'version.txt'), head.stdout.trim() + '\n');
fs.copyFileSync(process.execPath, path.join(PROG, 'runtime', 'node.exe'));

// 2. Datos de idioma del OCR, para que funcione sin internet
fs.mkdirSync(path.join(APP, '.ocr-cache'), { recursive: true }); // tesseract solo guarda si la carpeta existe
const ocr = spawnSync(path.join(PROG, 'runtime', 'node.exe'), ['--input-type=module', '-e', `
  import { createWorker } from 'tesseract.js';
  const w = await createWorker('deu+spa+eng', 1, { cachePath: '.ocr-cache' });
  await w.terminate();
`], { cwd: APP, encoding: 'utf8', timeout: 180000 });
fs.mkdirSync(path.join(APP, '.ocr-cache'), { recursive: true });
const idiomas = fs.readdirSync(path.join(APP, '.ocr-cache'));
console.log(idiomas.length ? `OCR: ${idiomas.join(', ')}` : `AVISO: sin datos de OCR en el paquete (${(ocr.stderr || '').trim().slice(0, 200)})`);

// 3. Icono (ICO con un PNG de 256 px dentro)
const c = createCanvas(256, 256);
const g = c.getContext('2d');
g.fillStyle = '#0b0b0c';
g.beginPath();
g.roundRect(8, 8, 240, 240, 48);
g.fill();
g.fillStyle = '#ff6b35';
g.font = 'bold 150px Arial';
g.textAlign = 'center';
g.textBaseline = 'middle';
g.fillText('h', 128, 104);
g.strokeStyle = '#ffffff';
g.lineWidth = 16;
g.lineCap = 'round';
g.lineJoin = 'round';
g.beginPath();
g.moveTo(72, 196);
g.lineTo(108, 224);
g.lineTo(188, 176);
g.stroke();
const png = c.toBuffer('image/png');
const cab = Buffer.alloc(22);
cab.writeUInt16LE(1, 2); // tipo: icono
cab.writeUInt16LE(1, 4); // una imagen
cab.writeUInt16LE(1, 10); // planos
cab.writeUInt16LE(32, 12); // bits por pixel
cab.writeUInt32LE(png.length, 14);
cab.writeUInt32LE(22, 18);
fs.writeFileSync(path.join(PROG, 'app.ico'), Buffer.concat([cab, png]));
fs.writeFileSync(path.join(APP, 'public', 'favicon.ico'), Buffer.concat([cab, png]));

// 4. Lanzador, accesos directos, instalador y desinstalador
fs.writeFileSync(path.join(PROG, 'Stundenkontrolle.vbs'), CRLF(`
Set sh = CreateObject("WScript.Shell")
d = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = d & "\\app"
sh.Run """" & d & "\\runtime\\node.exe"" """ & d & "\\app\\launcher.js""", 0, False
`));

fs.writeFileSync(path.join(PROG, 'verknuepfung.vbs'), CRLF(`
Set sh = CreateObject("WScript.Shell")
d = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
For Each ort In Array(sh.SpecialFolders("Desktop"), sh.SpecialFolders("Programs"))
  Set k = sh.CreateShortcut(ort & "\\Stundenkontrolle.lnk")
  k.TargetPath = sh.ExpandEnvironmentStrings("%SystemRoot%") & "\\System32\\wscript.exe"
  k.Arguments = """" & d & "\\Stundenkontrolle.vbs"""
  k.WorkingDirectory = d
  k.IconLocation = d & "\\app.ico"
  k.Description = "Stundenkontrolle Subunternehmer"
  k.Save
Next
`));

fs.writeFileSync(path.join(PROG, 'Deinstallieren.cmd'), CRLF(`
@echo off
chcp 65001 >nul
set "ZIEL=%LOCALAPPDATA%\\Programs\\Stundenkontrolle"
echo Stundenkontrolle wird entfernt. Bitte das Programm vorher schliessen.
pause
del "%USERPROFILE%\\Desktop\\Stundenkontrolle.lnk" 2>nul
for /f "usebackq delims=" %%D in (\`powershell -NoProfile -Command "[Environment]::GetFolderPath('Desktop')"\`) do del "%%D\\Stundenkontrolle.lnk" 2>nul
del "%APPDATA%\\Microsoft\\Windows\\Start Menu\\Programs\\Stundenkontrolle.lnk" 2>nul
rmdir /s /q "%LOCALAPPDATA%\\Stundenkontrolle" 2>nul
cd /d "%TEMP%"
start "" /min cmd /c "timeout /t 2 >nul & rmdir /s /q "%ZIEL%""
`));

fs.writeFileSync(path.join(PAQ, 'Installieren.cmd'), CRLF(`
@echo off
chcp 65001 >nul
setlocal
set "ZIEL=%LOCALAPPDATA%\\Programs\\Stundenkontrolle"
if not exist "%~dp0programm\\runtime\\node.exe" (
  echo Bitte zuerst die ZIP-Datei ganz entpacken ^(Rechtsklick, "Alle extrahieren"^) und dann Installieren.cmd starten.
  pause
  exit /b 1
)
echo Stundenkontrolle wird installiert nach:
echo   %ZIEL%
echo Das dauert etwa eine Minute...
robocopy "%~dp0programm" "%ZIEL%" /MIR /R:1 /W:1 /NFL /NDL /NJH /NJS /NP >nul
if errorlevel 8 (
  echo.
  echo Fehler beim Kopieren. Ist das Programm noch offen? Bitte schliessen und nochmals starten.
  pause
  exit /b 1
)
cscript //nologo "%ZIEL%\\verknuepfung.vbs"
echo.
echo Fertig. Das Symbol "Stundenkontrolle" liegt auf dem Desktop und im Startmenue.
start "" wscript.exe "%ZIEL%\\Stundenkontrolle.vbs"
pause
`));

fs.writeFileSync(path.join(PAQ, 'LIESMICH.txt'), CRLF(`
Stundenkontrolle - Stundenkontrolle Subunternehmer

Installieren
  1. ZIP-Datei ganz entpacken (Rechtsklick, "Alle extrahieren").
  2. Doppelklick auf "Installieren.cmd".
  3. Das Programm startet ueber das Symbol "Stundenkontrolle" (Desktop oder Startmenue).

Es braucht keine Administratorrechte.
Alle Dokumente bleiben auf diesem Computer.
Beim Start holt das Programm, wenn Internet da ist, die neuste Version von GitHub
(nur Programmcode wird heruntergeladen, es wird nichts hochgeladen).
Installiert wird nach %LOCALAPPDATA%\\Programs\\Stundenkontrolle.

Entfernen
  Im Installationsordner "Deinstallieren.cmd" starten.
`));

// 5. ZIP
fs.mkdirSync(path.dirname(ZIP), { recursive: true });
fs.rmSync(ZIP, { force: true });
const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
const r = spawnSync(tar, ['-a', '-cf', ZIP, '-C', TMP, path.basename(PAQ)], { stdio: 'inherit' });
if (r.status !== 0) throw new Error('ZIP konnte nicht erstellt werden.');
console.log(`Paket: ${ZIP} (${Math.round(fs.statSync(ZIP).size / 1048576)} MB)`);
console.log(`Entpackt: ${PAQ}`);
