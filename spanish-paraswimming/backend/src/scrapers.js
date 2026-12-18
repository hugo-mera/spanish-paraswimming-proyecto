// Ejecución de los scrapers desde el panel de administración.
// Los comandos están fijos aquí: el navegador solo elige un scraper y un modo de una lista cerrada,
// y se lanzan con spawn sin shell (los argumentos nunca pasan por un intérprete de órdenes).
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ARCHIVO } from './data.js';

const PROYECTO = fileURLToPath(new URL('../../../', import.meta.url)); // carpeta que contiene la web y los scrapers
const MAX_LINEAS = 400; // líneas de salida que se guardan de la última ejecución

/** Python del entorno virtual del scraper si existe (como indica su README); si no, el del sistema. */
const python = (carpeta) => {
  const venv = join(PROYECTO, carpeta, '.venv', 'bin', 'python');
  return existsSync(venv) ? venv : 'python3';
};

const MODOS_PYTHON = {
  update: { nombre: 'Actualizar (año en curso)', args: ['--update'] },
  historico: { nombre: 'Histórico completo', args: ['--historico'] },
};

export const SCRAPERS = {
  bswim: {
    nombre: 'B-Swim',
    descripcion: 'Resultados de las competiciones nacionales a partir de los PDF de B-Swim.',
    disponible: true,
    carpeta: 'bswim-scraper',
    script: 'src/bswim.py',
    modos: {
      update: { nombre: 'Actualizar (competiciones nuevas)', args: ['--update'] },
      historico: { nombre: 'Histórico completo (todo el índice)', args: ['--historico'] },
    },
  },
  wps: {
    nombre: 'World Para Swimming',
    descripcion: 'Tiempos de nadadores españoles en los rankings oficiales de WPS.',
    disponible: true,
    carpeta: 'wps_scraper',
    script: 'src/wps.py',
    modos: MODOS_PYTHON,
  },
  myps: {
    nombre: 'MyParaSwim',
    descripcion: 'Historial completo de cada nadador español en MyParaSwim.',
    disponible: true,
    carpeta: 'myps-scraper',
    script: 'src/myps.py',
    modos: MODOS_PYTHON,
  },
};

const CODIGOS = { 0: 'Terminado correctamente.', 3: 'Terminado, pero alguna descarga ha fallado (revisa la salida).' };

// Una sola ejecución a la vez: todos escriben el mismo resultados.tsv.
let actual = null;   // { id, modo, simular, inicio, proceso, lineas, deteniendo }
let ultima = null;   // la última ejecución terminada (sin el proceso)

export const enMarcha = () => Boolean(actual);

function anotar(ejecucion, texto) {
  // Las barras de progreso usan \r: cada fragmento cuenta como línea.
  for (const linea of texto.split(/\r?\n|\r/)) {
    if (!linea) continue;
    ejecucion.lineas.push(linea);
    if (ejecucion.lineas.length > MAX_LINEAS) ejecucion.lineas.splice(0, ejecucion.lineas.length - MAX_LINEAS);
  }
}

/** Lanza un scraper. Devuelve un mensaje de error o null si ha arrancado. */
export function ejecutar(id, modo, simular) {
  const s = Object.hasOwn(SCRAPERS, id) ? SCRAPERS[id] : null;
  if (!s) return 'Scraper desconocido.';
  if (!s.disponible) return `${s.nombre} todavía no se puede ejecutar desde el panel.`;
  if (!Object.hasOwn(s.modos, modo)) return 'Modo no válido.';
  if (actual) return `Ya se está ejecutando ${SCRAPERS[actual.id].nombre}. Espera a que termine.`;

  const args = ['-u', s.script, ...s.modos[modo].args, ...(simular ? ['--simular'] : [])];
  const ejecucion = { id, modo, simular, inicio: Date.now(), lineas: [`$ ${s.carpeta}/${args.slice(1).join(' ')}`], deteniendo: false };
  const proceso = spawn(python(s.carpeta), args, {
    cwd: join(PROYECTO, s.carpeta),
    shell: false,
    stdio: ['ignore', 'pipe', 'pipe'],
    // Mismo resultados.tsv que lee la web (respeta la variable DATOS).
    env: { ...process.env, DATOS: resolve(ARCHIVO), PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' },
  });
  ejecucion.proceso = proceso;
  actual = ejecucion;

  proceso.stdout.setEncoding('utf8').on('data', (t) => anotar(ejecucion, t));
  proceso.stderr.setEncoding('utf8').on('data', (t) => anotar(ejecucion, t));
  const terminar = (codigo, error) => {
    if (actual !== ejecucion) return; // 'error' y 'close' pueden llegar los dos
    if (error) anotar(ejecucion, `No se ha podido ejecutar: ${error.message}`);
    const { proceso: _p, ...resto } = ejecucion;
    ultima = { ...resto, fin: Date.now(), codigo,
      resultado: error ? 'No se ha podido ejecutar.' : ejecucion.deteniendo ? 'Detenido: se conserva lo guardado hasta ese momento.'
        : CODIGOS[codigo] ?? `Ha terminado con error (código ${codigo}).` };
    actual = null;
  };
  proceso.on('error', (e) => terminar(null, e));
  proceso.on('close', (codigo) => terminar(codigo));
  return null;
}

/** Interrumpe el scraper como Ctrl+C: guarda lo leído y escribe su informe antes de salir. */
export function detener() {
  if (!actual) return 'No hay ningún scraper en marcha.';
  actual.deteniendo = true;
  actual.proceso.kill('SIGINT');
  const p = actual.proceso;
  setTimeout(() => { if (p.exitCode === null && p.signalCode === null) p.kill('SIGTERM'); }, 60_000); // por si no responde
  return null;
}

/** Estado para el panel: lista de scrapers, la ejecución en curso y la última terminada. */
export function estado() {
  const vista = (e) => e && {
    id: e.id, nombre: SCRAPERS[e.id].nombre, modo: SCRAPERS[e.id].modos[e.modo]?.nombre ?? e.modo, simular: e.simular,
    inicio: new Date(e.inicio).toISOString(), fin: e.fin ? new Date(e.fin).toISOString() : null,
    codigo: e.codigo ?? null, resultado: e.resultado ?? null, deteniendo: e.deteniendo, salida: e.lineas.join('\n'),
  };
  return {
    scrapers: Object.entries(SCRAPERS).map(([id, s]) => ({
      id, nombre: s.nombre, descripcion: s.descripcion, disponible: s.disponible,
      modos: Object.entries(s.modos).map(([valor, m]) => ({ valor, nombre: m.nombre })),
    })),
    enCurso: vista(actual),
    ultima: vista(ultima),
  };
}
