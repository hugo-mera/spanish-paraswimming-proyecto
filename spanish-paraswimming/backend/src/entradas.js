// Validación y construcción de entradas (resultados individuales) desde el panel de administración.
// Todo lo que llega del navegador se trata como no fiable: solo se aceptan los campos de CAMPOS,
// cada uno con su formato, y la entrada se construye campo a campo (nunca se copia el objeto recibido).
import { createHash } from 'node:crypto';

export const ESTILOS = ['libre', 'espalda', 'braza', 'mariposa', 'estilos'];
export const DISTANCIAS = ['25', '50', '75', '100', '150', '200', '400', '800', '1500'];
export const ESTADOS = ['OK', 'DSQ', 'DNS', 'DNF', 'WDR', 'NP', 'BAJA', 'EXH'];
const NOMBRE_ESTILO = { libre: 'Libre', espalda: 'Espalda', braza: 'Braza', mariposa: 'Mariposa', estilos: 'Estilos' };
const NOMBRE_SEXO = { M: 'Masc.', F: 'Fem.' };

// Letras (con tildes), números, espacios y la puntuación que aparece en los datos reales.
// Quedan fuera <, >, `, ;, =, {, }, \ y los caracteres de control.
export const TEXTO = /^[\p{L}\p{M}\p{N} .,'’“”"()&/:*#ºª+_-]*$/u;
const NOMBRE = /^[\p{L}\p{M} .,'’*-]+$/u;
const ID_COMPETICION = /^[A-Za-z0-9-]{1,60}$/;

/** Campos que puede enviar el formulario. Cualquier otro se rechaza. */
const CAMPOS = ['nombre', 'sexo', 'anio_nacimiento', 'club', 'clase', 'distancia', 'estilo', 'piscina_m', 'tiempo',
  'estado', 'fecha_prueba', 'competicion', 'competicion_nombre', 'sede', 'categoria', 'posicion', 'puntos'];

/** Identificador de una entrada: huella de su contenido (los resultados del JSON no tienen id propio). */
export const idEntrada = (r) => createHash('sha1').update(JSON.stringify(r)).digest('hex').slice(0, 24);
export const ID_ENTRADA = /^[0-9a-f]{24}$/;

export const sinTildes = (t) => String(t).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
/** Misma identidad de nadador que la web (nadadores.js / rankings.js): palabras del nombre, ordenadas. */
export const claveNadador = (nombre) => sinTildes(nombre).split(/[^a-zñç0-9]+/).filter(Boolean).sort().join(' ');

/** "1:05.3" no; "1:05.32", "65.32" o "28,40" sí. Devuelve { tiempo normalizado, ms } o null. */
export function leerTiempo(t) {
  const m = /^(?:(\d{1,2}):)?(\d{1,2})[.,](\d{2})$/.exec(t);
  if (!m) return null;
  const min = Number(m[1] ?? 0), seg = Number(m[2]), cs = Number(m[3]);
  if (m[1] !== undefined && seg > 59) return null;
  const ms = (min * 60 + seg) * 1000 + cs * 10;
  if (ms <= 0) return null;
  const s = min ? `${min}:${String(seg).padStart(2, '0')}` : String(seg);
  return { tiempo: `${s}.${String(cs).padStart(2, '0')}`, ms };
}

export function fechaValida(f) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f)) return false;
  const d = new Date(`${f}T12:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== f) return false; // descarta 2025-02-30
  return f >= '1960-01-01' && d.getTime() <= Date.now() + 864e5;
}

export const texto = (v, max, re = TEXTO) => typeof v === 'string' && v.length <= max && re.test(v);

/**
 * Comprueba el cuerpo recibido. Devuelve { errores: { campo: mensaje } } o { campos } ya limpios.
 * `competiciones` sirve para comprobar que la competición elegida existe; `nueva`: alta (true) o edición.
 */
export function validar(cuerpo, competiciones, { nueva = true } = {}) {
  if (!cuerpo || typeof cuerpo !== 'object' || Array.isArray(cuerpo)) return { errores: { _: 'Datos no válidos.' } };
  const errores = {};
  const extra = Object.keys(cuerpo).filter((k) => !CAMPOS.includes(k));
  if (extra.length) return { errores: { _: 'Datos no válidos.' } };
  // Solo cadenas: un número, un objeto o un array en cualquier campo se rechaza.
  for (const k of CAMPOS) {
    if (cuerpo[k] !== undefined && typeof cuerpo[k] !== 'string') return { errores: { _: 'Datos no válidos.' } };
  }
  const v = Object.fromEntries(CAMPOS.map((k) => [k, (cuerpo[k] ?? '').trim().replace(/\s+/g, ' ')]));
  const c = {};

  if (!texto(v.nombre, 80, NOMBRE) || v.nombre.length < 3) errores.nombre = 'Nombre obligatorio: solo letras, espacios y , . \' -';
  else c.nombre = v.nombre;

  if (!['M', 'F'].includes(v.sexo)) errores.sexo = 'Elige el sexo.';
  else c.sexo = v.sexo;

  if (v.anio_nacimiento) {
    const a = Number(v.anio_nacimiento);
    if (!/^\d{4}$/.test(v.anio_nacimiento) || a < 1920 || a > new Date().getFullYear()) errores.anio_nacimiento = 'Año de 4 cifras.';
    else c.anio_nacimiento = v.anio_nacimiento.slice(-2); // como en el resto de los datos: "98", "05"
  }

  if (!texto(v.club, 80)) errores.club = 'Club no válido.';
  else c.club = v.club;

  // Obligatoria al dar de alta; al editar se permite dejarla vacía (hay resultados antiguos sin clase).
  const clase = v.clase.toUpperCase().replace(/\s/g, '');
  if ((clase || nueva) && !/^(S|SB|SM)([1-9]|1[0-6])$/.test(clase)) errores.clase = 'Clase del tipo S8, SB7 o SM10.';
  else c.clase = clase;

  if (!DISTANCIAS.includes(v.distancia)) errores.distancia = 'Elige la distancia.';
  else c.distancia = v.distancia;

  if (!ESTILOS.includes(v.estilo)) errores.estilo = 'Elige el estilo.';
  else c.estilo = v.estilo;

  if (!['25', '50'].includes(v.piscina_m)) errores.piscina_m = 'Elige la piscina.';
  else c.piscina_m = v.piscina_m;

  if (!ESTADOS.includes(v.estado)) errores.estado = 'Elige el estado.';
  else c.estado = v.estado;

  if (v.tiempo) {
    const t = leerTiempo(v.tiempo);
    if (!t) errores.tiempo = 'Formato 1:05.32 o 28.40.';
    else Object.assign(c, { tiempo: t.tiempo, tiempo_ms: t.ms });
  } else if (c.estado === 'OK') errores.tiempo = 'Obligatorio si el estado es OK.';

  if (!fechaValida(v.fecha_prueba)) errores.fecha_prueba = 'Fecha no válida.';
  else c.fecha_prueba = v.fecha_prueba;

  if (v.competicion) {
    const comp = ID_COMPETICION.test(v.competicion) && competiciones.find((x) => x.id === v.competicion);
    if (!comp) errores.competicion = 'La competición no existe.';
    else c.comp = comp;
  } else {
    if (!texto(v.competicion_nombre, 120) || v.competicion_nombre.length < 2) errores.competicion_nombre = 'Indica la competición o el lugar.';
    else c.competicion_nombre = v.competicion_nombre;
    if (!texto(v.sede, 80)) errores.sede = 'Sede no válida.';
    else c.sede = v.sede;
  }

  if (!texto(v.categoria, 40)) errores.categoria = 'Categoría no válida.';
  else c.categoria = v.categoria;

  for (const [k, max] of [['posicion', 999], ['puntos', 2000]]) {
    if (!v[k]) continue;
    if (!/^\d{1,4}$/.test(v[k]) || Number(v[k]) > max || (k === 'posicion' && Number(v[k]) < 1)) errores[k] = `Número entre ${k === 'posicion' ? 1 : 0} y ${max}.`;
    else c[k] = Number(v[k]);
  }

  return Object.keys(errores).length ? { errores } : { campos: c };
}

const textoPrueba = (c) => `${NOMBRE_SEXO[c.sexo]}, ${c.distancia}m ${NOMBRE_ESTILO[c.estilo]}`;

/**
 * Entrada nueva o editada a partir de los campos validados. Al editar se parte de la original:
 * se conservan los campos que el formulario no muestra (parciales, página, ids de WPS…).
 */
export function construir(c, original = null) {
  const ahora = new Date().toISOString();
  const e = original ? { ...original } : {};
  const poner = (k, valor) => { if (valor === '' || valor == null) delete e[k]; else e[k] = valor; };

  if (c.comp) {
    e.competicion = c.comp.id;
    delete e.sede; // la sede va en la competición
  } else {
    e.competicion = c.competicion_nombre;
    poner('sede', c.sede);
  }
  e.fecha_prueba = c.fecha_prueba;
  // El texto de la prueba solo se rehace si cambia la prueba: así se conserva el original del PDF.
  const cambiaPrueba = !original || original.sexo !== c.sexo || original.distancia !== c.distancia || original.estilo !== c.estilo;
  if (cambiaPrueba) e.prueba = `${textoPrueba(c)}${original ? '' : ' (manual)'}`;
  e.sexo = c.sexo;
  e.distancia = c.distancia;
  e.estilo = c.estilo;
  e.relevo = 'no';
  poner('categoria', c.categoria);
  poner('posicion', c.posicion);
  e.nombre = c.nombre;
  poner('clase', c.clase);
  poner('anio_nacimiento', c.anio_nacimiento);
  poner('club', c.club);
  poner('tiempo', c.tiempo);
  poner('tiempo_ms', c.tiempo_ms);
  e.estado = c.estado;
  poner('puntos', c.puntos);
  // Si la competición ya indica esa piscina, no se repite en el resultado.
  poner('piscina_m', c.comp && String(c.comp.piscina_m) === c.piscina_m ? '' : c.piscina_m);
  if (original) e.editado_admin = ahora;
  else Object.assign(e, { fuente: 'manual', alta_admin: ahora });
  return e;
}

/** Entrada en el formato del formulario (lo que devuelve la API al buscar). */
export function paraFormulario(r, comps) {
  const comp = comps.get(r.competicion);
  const anio = String(r.anio_nacimiento ?? '');
  const siglo = Number(anio) > new Date().getFullYear() % 100 ? '19' : '20';
  return {
    id: idEntrada(r),
    nombre: r.nombre ?? '',
    sexo: r.sexo ?? '',
    anio_nacimiento: anio.length === 2 ? siglo + anio : anio,
    club: r.club ?? '',
    clase: r.clase ?? '',
    distancia: String(r.distancia ?? ''),
    estilo: r.estilo ?? '',
    piscina_m: String(r.piscina_m ?? comp?.piscina_m ?? ''),
    tiempo: r.tiempo ?? '',
    estado: r.estado ?? '',
    fecha_prueba: r.fecha_prueba ?? comp?.fecha ?? '',
    competicion: comp ? comp.id : '',
    competicion_nombre: comp ? comp.nombre : String(r.competicion ?? ''),
    sede: comp ? comp.sede ?? '' : r.sede ?? '',
    categoria: r.categoria ?? '',
    posicion: r.posicion != null ? String(r.posicion) : '',
    puntos: r.puntos != null ? String(r.puntos) : '',
    fuente: r.fuente ?? 'B-Swim',
  };
}
