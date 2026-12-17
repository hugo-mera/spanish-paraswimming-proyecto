// Lee el tiempos.json del scraper y lo resume. Cuando haya base de datos, solo cambia este archivo.
import { appendFileSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Un único archivo: el que escribe el scraper (o la variable DATOS, que el scraper también respeta).
export const ARCHIVO = process.env.DATOS || fileURLToPath(new URL('../../datos/tiempos.json', import.meta.url));

export const normalizar = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const VACIO = { totales: { competiciones: 0, nadadores: 0, resultados: 0 }, competiciones: [], nadadores: [] };

function resumir({ competiciones = [], resultados = [] }) {
  const porId = new Map(competiciones.map((c) => [c.id, { ...c, resultados: 0 }]));
  const nadadores = new Map();

  for (const f of resultados) {
    const comp = porId.get(f.competicion);
    if (comp) comp.resultados++;

    if (f.relevo === 'sí' || !f.nombre) continue; // en los relevos, "nombre" es el equipo
    // Nombre + año de nacimiento: no se fusiona solo por nombre.
    const clave = `${normalizar(f.nombre)}|${String(f.anio_nacimiento ?? '').slice(-2)}`;
    let n = nadadores.get(clave);
    if (!n) nadadores.set(clave, (n = { nombre: f.nombre, clases: new Set(), club: '', ultima: '', resultados: 0 }));
    n.resultados++;
    if (f.clase) n.clases.add(f.clase);
    const fecha = comp?.fecha ?? f.fecha_prueba ?? ''; // los tiempos WPS no tienen competición
    if (fecha >= n.ultima) { n.ultima = fecha; n.club = f.club ?? ''; }
  }
  return {
    totales: { competiciones: porId.size, nadadores: nadadores.size, resultados: resultados.length },
    competiciones: [...porId.values()]
      .map(({ id, nombre, sede, fecha, resultados }) => ({ id, nombre, sede: sede ?? '', fecha: fecha ?? '', resultados }))
      .sort((a, b) => b.fecha.localeCompare(a.fecha)),
    nadadores: [...nadadores.values()]
      .map(({ clases, ultima, ...n }) => ({ ...n, clases: [...clases].sort() }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
  };
}

const BRUTOS_VACIO = { competiciones: [], resultados: [] };
let cache = { clave: null, datos: VACIO, brutos: BRUTOS_VACIO };

/** Se vuelve a leer el JSON solo si ha cambiado: no hace falta reiniciar el servidor. */
function cargar() {
  const archivo = ARCHIVO;
  if (!existsSync(archivo)) return { datos: VACIO, brutos: BRUTOS_VACIO };
  const { mtimeMs, size } = statSync(archivo);
  const clave = `${archivo}|${mtimeMs}|${size}`;
  if (clave !== cache.clave) {
    try {
      const json = JSON.parse(readFileSync(archivo, 'utf8'));
      const brutos = { competiciones: json.competiciones ?? [], resultados: json.resultados ?? [] };
      cache = { clave, datos: resumir(json), brutos };
    } catch (e) {
      // Un JSON a medias o corrupto no tumba la web: se conservan los últimos datos buenos.
      console.error(`No se puede leer ${archivo}: ${e.message}`);
      cache = { ...cache, clave };
    }
  }
  return cache;
}

/** Totales, competiciones y nadadores ya resumidos (home). */
export const datos = () => cargar().datos;

/** Competiciones y resultados tal como los genera el scraper (rankings). */
export const brutos = () => cargar().brutos;

/* ---------- escritura (panel de administración) ---------- */

// Registro de cada cambio del panel (antes / después): permite recuperar una entrada editada o eliminada.
const REGISTRO = join(dirname(ARCHIVO), 'cambios-admin.jsonl');

/** Mismos campos y criterios que los scrapers (salida.js, wps.py, myps.py). */
function resumen({ resumen: previo = {}, competiciones, resultados }) {
  const nadadores = new Set(), estados = {};
  for (const r of resultados) {
    estados[r.estado] = (estados[r.estado] ?? 0) + 1;
    if (r.relevo !== 'sí' && r.nombre) nadadores.add(`${normalizar(r.nombre)}|${String(r.anio_nacimiento ?? '').slice(-2)}`);
  }
  const fechas = competiciones.map((c) => c.fecha).filter(Boolean).sort();
  return {
    generado: new Date().toISOString(),
    competiciones: competiciones.length,
    incompletas: competiciones.filter((c) => c.completa === false).length,
    nadadores: nadadores.size,
    resultados: resultados.length,
    fechas: { desde: fechas[0] ?? null, hasta: fechas.at(-1) ?? null },
    por_estado: estados,
    incidencias: previo.incidencias ?? 0,
  };
}

/** Mismo formato que los scrapers: un elemento por línea. */
function serializar({ resumen, competiciones, resultados }) {
  const lineas = (a) => a.map((x) => JSON.stringify(x)).join(',\n');
  return `{\n"resumen": ${JSON.stringify(resumen, null, 2)},\n"competiciones": [\n${lineas(competiciones)}\n],\n"resultados": [\n${lineas(resultados)}\n]\n}\n`;
}

let cola = Promise.resolve();

/**
 * Cambia tiempos.json de forma segura: lee siempre la versión del disco (no la caché), aplica `cambio`,
 * escribe a un temporal y renombra (nunca queda a medias) y anota el cambio en el registro.
 * Los cambios se aplican de uno en uno. `cambio(json)` modifica json.resultados y devuelve
 * { respuesta, registro }; si lanza un error, no se escribe nada.
 */
export function modificar(cambio) {
  const tarea = cola.then(() => {
    let json = { resumen: {}, competiciones: [], resultados: [] };
    if (existsSync(ARCHIVO)) {
      json = JSON.parse(readFileSync(ARCHIVO, 'utf8')); // si está dañado, se lanza y no se toca
      if (!Array.isArray(json?.competiciones) || !Array.isArray(json?.resultados)) throw new Error(`${ARCHIVO} no tiene el formato esperado.`);
    }
    const { respuesta, registro } = cambio(json);
    json.resumen = resumen(json);
    const tmp = `${ARCHIVO}.admin.tmp`;
    writeFileSync(tmp, serializar(json));
    renameSync(tmp, ARCHIVO);
    appendFileSync(REGISTRO, `${JSON.stringify({ fecha: new Date().toISOString(), ...registro })}\n`);
    return respuesta;
  });
  cola = tarea.catch(() => {});
  return tarea;
}
