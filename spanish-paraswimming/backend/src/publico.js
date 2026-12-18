// Resultados para las páginas de rankings y nadadores (/api/results.json), en formato compacto por columnas.
// Lo usan el servidor local y "npm run build", así que en local se ve lo mismo que en Cloudflare.
// Lo descomprime frontend/js/datos-compactos.js. Formato:
//   { formato: 'columnas', n, columnas: { campo: [valor, ...] | { d: [valores distintos], i: [índice, ...] } },
//     competiciones: [...], perfiles }
// En cada columna, null = campo ausente en ese resultado.
import { brutos } from './data.js';
import { perfilesPublicos } from './perfiles.js';

// Solo lo que leen rankings.js y nadadores.js. Si una página empieza a usar otro campo, hay que añadirlo aquí.
const CAMPOS = ['competicion', 'fecha_prueba', 'distancia', 'estilo', 'piscina_m', 'nombre', 'club', 'clase', 'sexo',
  'anio_nacimiento', 'tiempo_ms', 'estado', 'sede', 'fuente', 'prueba', 'tiempo'];
const CAMPOS_COMPETICION = ['id', 'nombre', 'fecha', 'sede', 'piscina_m'];

// Campos que las páginas solo usan como respaldo: se omiten cuando no hacen falta.
const SOBRA = {
  prueba: (r) => r.distancia && r.estilo, // la prueba se construye con distancia + estilo
  tiempo: (r) => r.tiempo_ms != null, // solo se usa si falta tiempo_ms
};

/** Diccionario si hay muchos valores repetidos (menos distintos que un tercio); si no, lista simple. */
function columna(valores) {
  const indice = new Map();
  for (const v of valores) if (!indice.has(v)) indice.set(v, indice.size);
  if (indice.size >= valores.length / 3) return valores;
  return { d: [...indice.keys()], i: valores.map((v) => indice.get(v)) };
}

export function resultadosPublicos() {
  const { competiciones, resultados } = brutos();
  // Ninguna de las dos páginas usa los relevos (su "nombre" es el equipo) ni los resultados sin nombre.
  const filas = resultados.filter((r) => r.nombre && r.relevo !== 'sí');
  const columnas = {};
  for (const c of CAMPOS) {
    columnas[c] = columna(filas.map((r) => (r[c] == null || SOBRA[c]?.(r) ? null : r[c])));
  }
  return {
    formato: 'columnas',
    n: filas.length,
    columnas,
    competiciones: competiciones.map((c) => Object.fromEntries(CAMPOS_COMPETICION.filter((k) => c[k] != null).map((k) => [k, c[k]]))),
    perfiles: perfilesPublicos(),
  };
}
