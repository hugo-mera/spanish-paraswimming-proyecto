// Competiciones de B-Swim: lista y resultados prueba por prueba.
// Los tiempos de WPS y MyParaSwim (sin competición en la lista) no se muestran aquí.
// Se calcula a partir de brutos() y se guarda en caché mientras resultados.tsv no cambie.
import { brutos, normalizar } from './data.js';

const esSi = (v) => /^s[ií]$/i.test(String(v ?? ''));
const num = (v) => (v === undefined || v === null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const masFrecuente = (valores) => {
  const cuenta = new Map();
  for (const v of valores) if (v) cuenta.set(v, (cuenta.get(v) ?? 0) + 1);
  return [...cuenta].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
};

/* Lo que se envía al navegador de cada resultado. */
function fila(r) {
  const ok = String(r.estado ?? 'OK').toUpperCase() === 'OK';
  return {
    nombre: r.nombre ?? '',
    clase: r.clase ?? '',
    nacimiento: r.anio_nacimiento ?? '',
    club: r.club ?? '',
    tiempo: ok ? (r.tiempo ?? '') : '',
    ms: ok ? num(r.tiempo_ms) : null,
    estado: r.estado ?? '',
    posicion: num(r.posicion),
    puntos: num(r.puntos),
    record: r.record ?? '',
    relevistas: r.relevistas ?? '',
  };
}

/* Orden pedido: posición (si existe), si no puntuación (de mayor a menor), si no tiempo;
   al final los que no tienen marca (DSQ, BAJA…), en el orden del documento. */
function nivel(f) {
  if (f.posicion != null) return 0;
  if (f.puntos != null) return 1;
  if (f.ms != null) return 2;
  return 3;
}
function comparaFilas(a, b) {
  const na = nivel(a), nb = nivel(b);
  if (na !== nb) return na - nb;
  if (na === 0) return a.posicion - b.posicion || (a.ms ?? Infinity) - (b.ms ?? Infinity);
  if (na === 1) return b.puntos - a.puntos;
  if (na === 2) return a.ms - b.ms;
  return a.orden - b.orden;
}
const ordena = (filas) => filas.map((f, orden) => ({ ...f, orden })).sort(comparaFilas).map(({ orden, ...f }) => f);

const SEXO = { M: 'Masculino', F: 'Femenino', X: 'Mixto' };

/* Una prueba de B-Swim puede traer varias clasificaciones (por edades, sexo…) en las que la posición
   vuelve a empezar: se separan en bloques cuando la posición baja respecto a la anterior. */
function bloques(filas) {
  const lista = [];
  let actual = null, ultima = 0, msUltima = null;
  for (const r of filas) {
    const pos = num(r.posicion), ms = num(r.tiempo_ms);
    // Baja la posición, o se repite con otro tiempo (un empate tiene el mismo tiempo): empieza otra clasificación.
    if (!actual || (pos != null && (pos < ultima || (pos === ultima && ms !== msUltima)))) {
      actual = { filas: [] };
      lista.push(actual);
      ultima = 0;
    }
    if (pos != null) { ultima = pos; msUltima = ms; }
    actual.filas.push(r);
  }
  if (lista.length < 2) return lista.map((b) => ({ titulo: '', filas: ordena(b.filas.map(fila)) }));

  // Título de cada bloque: solo lo que los distingue (clasificación, sexo) o un número.
  const comun = (b, k) => {
    const v = new Set(b.filas.map((r) => r[k]).filter(Boolean));
    return v.size === 1 ? [...v][0] : '';
  };
  const datos = lista.map((b) => ({ clasif: comun(b, 'clasificacion'), sexo: comun(b, 'sexo') }));
  const distinto = (k) => new Set(datos.map((d) => d[k])).size > 1;
  const titulos = datos.map((d) => [
    distinto('clasif') ? d.clasif : '',
    distinto('sexo') && d.sexo ? SEXO[d.sexo] ?? d.sexo : '',
  ].filter(Boolean).join(' · '));
  // Sin nada que los distinga (o con el mismo título que otro bloque): "Clasificación n".
  return lista.map((b, i) => ({
    titulo: titulos[i] && titulos.indexOf(titulos[i]) === titulos.lastIndexOf(titulos[i]) ? titulos[i] : `Clasificación ${i + 1}`,
    filas: ordena(b.filas.map(fila)),
  }));
}

/* "Prueba 3 Masc., 50m Espalda Open" -> "Masc., 50m Espalda Open" (el número va aparte). */
const limpiaPrueba = (t) => String(t ?? '').replace(/^(prueba|event)\s+\d+\s*/i, '').replace(/\s*,\s*(?=[A-Z])/g, ', ').trim();

function pruebas(resultados) {
  const grupos = new Map();
  for (const r of resultados) {
    const k = `${r.doc ?? 0}|${r.num_prueba ?? limpiaPrueba(r.prueba)}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push(r);
  }
  return [...grupos.values()]
    .map((rs) => {
      const r0 = rs[0];
      return {
        numero: r0.num_prueba ?? '',
        doc: r0.doc ?? 0,
        nombre: masFrecuente(rs.map((r) => limpiaPrueba(r.prueba))) || 'Prueba no indicada',
        fecha: masFrecuente(rs.map((r) => r.fecha_prueba)),
        hora: masFrecuente(rs.map((r) => r.hora_prueba)),
        relevo: rs.some((r) => esSi(r.relevo)),
        resultados: rs.length,
        bloques: bloques(rs),
      };
    })
    .sort((a, b) => a.doc - b.doc || (Number(a.numero) || 0) - (Number(b.numero) || 0) ||
      `${a.fecha} ${a.hora}`.localeCompare(`${b.fecha} ${b.hora}`));
}

/* ---------- índice ---------- */

let cache = { fuente: null, lista: [], porId: new Map() };

function indexar() {
  const b = brutos();
  if (cache.fuente === b) return cache;

  const porId = new Map();
  for (const c of b.competiciones) {
    porId.set(c.id, {
      id: c.id, nombre: c.nombre ?? 'Sin nombre', sede: c.sede ?? '', fecha: c.fecha ?? '', fecha_fin: c.fecha ?? '',
      piscina: num(c.piscina_m), resultados: [],
    });
  }
  for (const r of b.resultados) porId.get(r.competicion)?.resultados.push(r);

  for (const c of porId.values()) {
    const nadadores = new Set(c.resultados.filter((r) => !esSi(r.relevo) && r.nombre).map((r) => normalizar(r.nombre)));
    c.n_resultados = c.resultados.length;
    c.n_nadadores = nadadores.size;
    const fechas = c.resultados.map((r) => r.fecha_prueba).filter(Boolean).sort();
    if (fechas.length) { c.fecha = c.fecha && c.fecha < fechas[0] ? c.fecha : fechas[0]; c.fecha_fin = fechas.at(-1); }
  }
  const lista = [...porId.values()]
    .map(({ resultados, ...c }) => c)
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || a.nombre.localeCompare(b.nombre, 'es'));
  cache = { fuente: b, lista, porId };
  return cache;
}

/** Todas las competiciones de B-Swim, de la más reciente a la más antigua (sin resultados). */
export const listaCompeticiones = () => indexar().lista;

/** Una competición con sus resultados prueba por prueba; null si no existe. */
export function detalleCompeticion(id) {
  const c = indexar().porId.get(id);
  if (!c) return null;
  const { resultados, ...datos } = c;
  return { ...datos, pruebas: pruebas(resultados) };
}
