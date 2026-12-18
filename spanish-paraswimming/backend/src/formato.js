// Formato de los datos de tiempos: resultados.tsv + competiciones.json (en la misma carpeta).
// - resultados.tsv: un resultado por línea, columnas separadas por tabulador y nombres en la primera línea.
//   Celda vacía = campo ausente. Las columnas de NUMEROS se leen como número; el resto, como texto.
// - competiciones.json: resumen + competiciones, una por línea.
// Mismo formato que comun/tiempos.py (lo usan los scrapers): si se cambia aquí, hay que cambiarlo allí.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const ORDEN = ['competicion', 'doc', 'fecha_prueba', 'hora_prueba', 'num_prueba', 'prueba', 'sexo', 'distancia', 'estilo',
  'relevo', 'categoria', 'clasificacion', 'posicion', 'nombre', 'nombre_original', 'clase', 'anio_nacimiento',
  'club', 'tiempo', 'tiempo_ms', 'estado', 'puntos', 'puntos_club', 'record', 'parciales', 'relevistas',
  'pagina', 'piscina_m', 'sede', 'pais_sede', 'fuente', 'wps_id', 'myps_tipo', 'editado_admin'];
const NUMEROS = new Set(['doc', 'posicion', 'tiempo_ms', 'puntos', 'puntos_club', 'pagina']);
const NUMERO = /^-?\d+(\.\d+)?$/;
const PROHIBIDOS = /[\t\n\r]/;

export const rutaCompeticiones = (ruta) => join(dirname(ruta), 'competiciones.json');

/** Cambia si cambia cualquiera de los dos archivos (para cachés). null si no hay datos. */
export function huella(ruta) {
  const partes = [ruta, rutaCompeticiones(ruta)].filter(existsSync).map((r) => {
    const { mtimeMs, size } = statSync(r);
    return `${r}|${mtimeMs}|${size}`;
  });
  return partes.length ? partes.join('|') : null;
}

/** { resumen, competiciones, resultados }. Si los archivos existen pero están dañados, lanza un error. */
export function leerTiempos(ruta) {
  const comps = rutaCompeticiones(ruta);
  const hay = existsSync(ruta), hayComps = existsSync(comps);
  if (!hay && !hayComps) return { resumen: {}, competiciones: [], resultados: [] };
  if (!hay || !hayComps) throw new Error(`Falta ${hay ? comps : ruta} (el otro archivo de datos sí existe).`);

  const cabecera = JSON.parse(readFileSync(comps, 'utf8'));
  if (!Array.isArray(cabecera?.competiciones)) throw new Error(`${comps} no tiene el formato esperado.`);

  const lineas = readFileSync(ruta, 'utf8').split('\n');
  if (lineas.at(-1) === '') lineas.pop();
  if (!lineas.length) throw new Error(`${ruta} está vacío (falta la línea de columnas).`);
  const columnas = lineas[0].split('\t');
  const resultados = new Array(lineas.length - 1);
  for (let n = 1; n < lineas.length; n++) {
    const celdas = lineas[n].split('\t');
    if (celdas.length !== columnas.length) {
      throw new Error(`${ruta}, línea ${n + 1}: ${celdas.length} columnas en vez de ${columnas.length}.`);
    }
    const r = {};
    for (let i = 0; i < columnas.length; i++) {
      const v = celdas[i];
      if (v === '') continue;
      r[columnas[i]] = NUMEROS.has(columnas[i]) && NUMERO.test(v) ? Number(v) : v;
    }
    resultados[n - 1] = r;
  }
  return { resumen: cabecera.resumen ?? {}, competiciones: cabecera.competiciones, resultados };
}

function aTexto(columna, v) {
  if (v === undefined || v === null) return '';
  if (typeof v !== 'string' && typeof v !== 'number') {
    throw new Error(`"${columna}" = ${JSON.stringify(v)}: en resultados.tsv solo caben textos y números.`);
  }
  const texto = String(v);
  if (PROHIBIDOS.test(texto)) throw new Error(`"${columna}" = ${JSON.stringify(texto)}: no puede llevar tabuladores ni saltos de línea.`);
  return texto;
}

/** Texto de los dos archivos: { tsv, competiciones }. Lanza un error si algún valor no cabe en el TSV. */
export function serializarTiempos({ resumen = {}, competiciones, resultados }) {
  const presentes = new Set(resultados.flatMap(Object.keys));
  const columnas = [...ORDEN.filter((c) => presentes.has(c)), ...[...presentes].filter((c) => !ORDEN.includes(c)).sort()];
  const filas = resultados.map((r) => columnas.map((c) => aTexto(c, r[c])).join('\t'));
  const tsv = `${[columnas.join('\t'), ...filas].join('\n')}\n`;
  const linea = (x) => JSON.stringify(x);
  const comps = `{\n"resumen": ${JSON.stringify(resumen, null, 2)},\n"competiciones": [\n${competiciones.map(linea).join(',\n')}\n]\n}\n`;
  return { tsv, competiciones: comps };
}
