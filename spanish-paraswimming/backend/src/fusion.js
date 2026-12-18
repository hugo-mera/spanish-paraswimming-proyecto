// Fusionar duplicados (nadadores, clubs y competiciones) y guardar alias para que los scrapers los apliquen.
//
// Nunca se fusiona nada automáticamente (especificación: "No fusionar nadadores automáticamente por nombre"):
// aquí solo se proponen posibles duplicados y el administrador decide. Al fusionar, cada resultado cambiado
// guarda su valor original (nombre_original, club_original, competicion_original), y el alias queda en
// datos/alias.json, que leen los tres scrapers (comun/alias.py) antes de añadir resultados nuevos.
import { crearAlmacen } from './almacen.js';
import { claveNadador } from './entradas.js';
import { claveTexto } from './indice.js';

export const alias = crearAlmacen('alias.json', () => ({ nadadores: [], clubs: [], competiciones: [], descartes: [] }),
  (j) => ['nadadores', 'clubs', 'competiciones', 'descartes'].every((k) => Array.isArray(j?.[k])));

export const LISTA = { nadador: 'nadadores', club: 'clubs', competicion: 'competiciones' };
const CLAVE = {
  nadador: /^[a-z0-9ç ]{1,200}$/,
  club: /^[a-z0-9 ]{1,200}$/,
  competicion: /^(t:[a-z0-9 ]{1,200}|[A-Za-z0-9-]{1,60})$/, // id de la lista, o "t:" + nombre si no está en la lista
};
export const claveValida = (tipo, k) => Object.hasOwn(CLAVE, tipo) && typeof k === 'string' && CLAVE[tipo].test(k);
const claveDe = (tipo, nombre) => (tipo === 'nadador' ? claveNadador(nombre) : claveTexto(nombre));
export const clavePar = (tipo, a, b) => [tipo, ...[a, b].sort()].join('|');

/* ---------- entidades ---------- */

const anio4 = (a) => (a ? (Number(a) > new Date().getFullYear() % 100 ? '19' : '20') + a : '');
const SEXO = { M: 'Masculino', F: 'Femenino' };

/** Nadador, club o competición con un texto descriptivo, para mostrarlo al administrador. */
export function entidad(tipo, clave, idx) {
  if (tipo === 'nadador') {
    const n = idx.nadadores.get(clave);
    return n && { clave, nombre: n.nombre, n: n.entradas.length,
      detalle: [anio4(n.anio), SEXO[n.sexo], n.club, [...n.nombres.keys()].length > 1 ? `también «${[...n.nombres.keys()].filter((x) => x !== n.nombre).join('», «')}»` : ''].filter(Boolean).join(' · ') };
  }
  if (tipo === 'club') {
    const c = idx.clubs.get(clave);
    return c && { clave, nombre: c.nombre, n: c.n, detalle: [...c.nombres.keys()].length > 1 ? `también «${[...c.nombres.keys()].filter((x) => x !== c.nombre).join('», «')}»` : '' };
  }
  if (clave.startsWith('t:')) {
    const t = idx.textos.get(clave.slice(2));
    const anios = [...(t?.fechas ?? [])].sort();
    return t && { clave, nombre: t.nombre, n: t.n, lista: false,
      detalle: ['sin competición en la lista (WPS, MyParaSwim o manual)', anios.length ? [...new Set([anios[0], anios.at(-1)])].join('–') : ''].filter(Boolean).join(' · ') };
  }
  const c = idx.comps.get(clave);
  return c && { clave, nombre: c.nombre, n: idx.porComp.get(clave) ?? 0, lista: true,
    detalle: [c.fecha, c.sede, c.piscina_m ? `piscina ${c.piscina_m} m` : 'sin piscina'].filter(Boolean).join(' · ') };
}

/** Búsqueda por nombre (todas las palabras, sin tildes). Máximo 30. */
export function buscar(tipo, q, idx) {
  const palabras = claveTexto(q).split(' ').filter(Boolean);
  if (!palabras.length) return [];
  const claves = tipo === 'nadador' ? [...idx.nadadores.keys()]
    : tipo === 'club' ? [...idx.clubs.keys()]
      : [...idx.comps.keys(), ...[...idx.textos.keys()].map((k) => `t:${k}`)];
  return claves.map((k) => entidad(tipo, k, idx))
    .filter((e) => { const t = claveTexto(`${e.nombre} ${e.detalle}`); return palabras.every((p) => t.includes(p)); })
    .sort((a, b) => b.n - a.n).slice(0, 30);
}

/* ---------- posibles duplicados ---------- */

/** Distancia de edición (Levenshtein) con corte: devuelve max + 1 si la supera. */
function distancia(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const fila = [i];
    let minimo = i;
    for (let j = 1; j <= b.length; j++) {
      fila[j] = Math.min(prev[j] + 1, fila[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      minimo = Math.min(minimo, fila[j]);
    }
    if (minimo > max) return max + 1;
    prev = fila;
  }
  return prev[b.length];
}

const letras = (s) => [...s.split(' ').join('')].sort().join('');

function nombresParecidos(a, b) {
  const [menor, mayor] = a.size <= b.size ? [a, b] : [b, a];
  let comunes = 0;
  for (const p of menor) if (mayor.has(p)) comunes++;
  if (comunes === menor.size && menor.size >= 2 && menor.size < mayor.size) return 'Un nombre contiene al otro';
  if (a.size === b.size && a.size >= 2 && comunes === a.size - 1) {
    const x = [...a].find((p) => !b.has(p)), y = [...b].find((p) => !a.has(p));
    if (distancia(x, y, 2) <= (Math.max(x.length, y.length) >= 6 ? 2 : 1)) return 'Nombres casi iguales (una letra distinta)';
  }
  if (a.size !== b.size && letras([...a].join(' ')) === letras([...b].join(' '))) return 'Mismas letras, separadas de otra forma';
  return null;
}

function candidatosNadadores(idx) {
  const items = [...idx.nadadores.values()].map((n) => ({ n, pal: new Set(n.clave.split(' ')) }));
  const pares = [];
  const comparar = (x, y) => {
    if (x.n.sexo && y.n.sexo && x.n.sexo !== y.n.sexo) return;
    if (x.n.anio && y.n.anio && x.n.anio !== y.n.anio) return;
    for (const c of x.n.comps) if (y.n.comps.has(c)) return; // nadaron en la misma competición: son dos personas
    const motivo = nombresParecidos(x.pal, y.pal);
    if (motivo) pares.push({ a: x.n.clave, b: y.n.clave, motivo });
  };
  const porAnio = new Map();
  for (const it of items) {
    const k = it.n.anio ?? '';
    if (!porAnio.has(k)) porAnio.set(k, []);
    porAnio.get(k).push(it);
  }
  const sinAnio = porAnio.get('') ?? [];
  for (const [k, g] of porAnio) {
    for (let i = 0; i < g.length; i++) {
      for (let j = i + 1; j < g.length; j++) comparar(g[i], g[j]);
      if (k) for (const s of sinAnio) comparar(g[i], s);
    }
  }
  return pares;
}

// Palabras que no distinguen un club de otro: "CN Mijas" y "MIJAS" son el mismo núcleo.
const GENERICAS_CLUB = new Set(('c n cn cd ad a d e s sd cde ue cnp club natacion natacio nat asociacion associacio ' +
  'deportivo deportiva deportiu esportiu esports sociedad grupo fundacion fundacio de del la las los el els y i adaptada adaptado adaptat').split(' '));
const nucleoClub = (k) => k.split(' ').filter((p) => !GENERICAS_CLUB.has(p)).join(' ') || k;

function candidatosClubs(idx) {
  const items = [...idx.clubs.values()].map((c) => ({ c, nucleo: nucleoClub(c.clave) }));
  const pares = [];
  for (let i = 0; i < items.length; i++) {
    for (let j = i + 1; j < items.length; j++) {
      const x = items[i], y = items[j];
      if (x.nucleo === y.nucleo) pares.push({ a: x.c.clave, b: y.c.clave, motivo: 'Mismo nombre sin siglas (CN, Club, CD…)' });
      else if (Math.min(x.nucleo.length, y.nucleo.length) >= 5 && distancia(x.nucleo, y.nucleo, 1) <= 1) {
        pares.push({ a: x.c.clave, b: y.c.clave, motivo: 'Nombres casi iguales (una letra distinta)' });
      }
    }
  }
  return pares;
}

const VACIAS_COMP = new Set('de del la las los el en y e i a'.split(' '));
const palabrasComp = (k) => new Set(k.split(' ').filter((p) => !VACIAS_COMP.has(p)));
const dias = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) / 864e5;

function candidatosCompeticiones(idx) {
  const pares = [];
  const lista = [...idx.comps.values()].filter((c) => c.fecha).map((c) => ({ c, pal: palabrasComp(claveTexto(c.nombre)), sede: claveTexto(c.sede ?? '') }));
  for (let i = 0; i < lista.length; i++) {
    for (let j = i + 1; j < lista.length; j++) {
      const x = lista[i], y = lista[j];
      const d = dias(x.c.fecha, y.c.fecha);
      if (!(d <= 3)) continue;
      const comunes = [...x.pal].filter((p) => y.pal.has(p)).length;
      const jaccard = comunes / (x.pal.size + y.pal.size - comunes || 1);
      if (jaccard >= 0.5) pares.push({ a: x.c.id, b: y.c.id, motivo: 'Fechas cercanas y nombre parecido' });
      else if (x.sede && x.sede === y.sede && d <= 1) pares.push({ a: x.c.id, b: y.c.id, motivo: 'Misma sede y misma fecha' });
    }
  }
  const textos = [...idx.textos.values()].map((t) => ({ t, pal: palabrasComp(t.clave) }));
  for (let i = 0; i < textos.length; i++) {
    for (let j = i + 1; j < textos.length; j++) {
      const x = textos[i], y = textos[j];
      const [menor, mayor] = x.pal.size <= y.pal.size ? [x, y] : [y, x];
      const contenido = menor.pal.size >= 1 && [...menor.pal].every((p) => mayor.pal.has(p)) && [...menor.pal].join('').length >= 4;
      // En nombres cortos (ciudades) dos letras ya son otra ciudad: "Berlin" / "Bergen".
      const corto = Math.min(x.t.clave.length, y.t.clave.length);
      const casi = corto >= 6 && distancia(x.t.clave, y.t.clave, 2) <= (corto >= 10 ? 2 : 1);
      if (contenido || casi) {
        pares.push({ a: `t:${x.t.clave}`, b: `t:${y.t.clave}`, motivo: contenido ? 'Un nombre contiene al otro' : 'Nombres casi iguales' });
      }
    }
  }
  return pares;
}

const memo = { nadador: new WeakMap(), club: new WeakMap(), competicion: new WeakMap() };
const CALCULAR = { nadador: candidatosNadadores, club: candidatosClubs, competicion: candidatosCompeticiones };

/** Posibles duplicados sin los que el administrador ya ha descartado. Destino sugerido: el que tiene más resultados. */
export function candidatos(tipo, idx, descartes) {
  let pares = memo[tipo].get(idx);
  if (!pares) memo[tipo].set(idx, (pares = CALCULAR[tipo](idx)));
  const fuera = new Set(descartes);
  return pares
    .filter((p) => !fuera.has(clavePar(tipo, p.a, p.b)))
    .map((p) => {
      const a = entidad(tipo, p.a, idx), b = entidad(tipo, p.b, idx);
      return a.n >= b.n ? { a, b, motivo: p.motivo } : { a: b, b: a, motivo: p.motivo };
    })
    .sort((x, y) => (y.a.n + y.b.n) - (x.a.n + x.b.n))
    .slice(0, 200);
}

/* ---------- fusionar ---------- */

const repetido = (r) => [r.nombre, r.anio_nacimiento, r.relevo, r.distancia, r.estilo, r.tiempo, r.estado, r.fecha_prueba, r.num_prueba].join('|');

/**
 * Aplica la fusión a resultados.tsv (`json`, ya leído del disco): `origen` desaparece y pasa a ser `destino`.
 * Devuelve { cambiados, repetidos, alias: { clave, de, a, id? } } con el alias que hay que guardar.
 * Lanza un Error con mensaje para el administrador si la fusión no tiene sentido.
 */
export function fusionar(json, tipo, origen, destino, idx) {
  const destE = entidad(tipo, destino, idx), origE = entidad(tipo, origen, idx);
  if (!destE || !origE) throw new Error('Alguno de los dos ya no existe. Vuelve a cargar la lista.');
  let cambiados = 0, repetidos = 0;

  if (tipo === 'nadador') {
    for (const r of json.resultados) {
      if (r.relevo === 'sí' || !r.nombre || claveNadador(r.nombre) !== origen) continue;
      r.nombre_original ??= r.nombre;
      r.nombre = destE.nombre;
      cambiados++;
    }
    return { cambiados, repetidos, alias: { clave: origen, de: origE.nombre, a: destE.nombre } };
  }

  if (tipo === 'club') {
    for (const r of json.resultados) {
      if (!r.club || claveTexto(r.club) !== origen) continue;
      r.club_original ??= r.club;
      r.club = destE.nombre;
      cambiados++;
    }
    return { cambiados, repetidos, alias: { clave: origen, de: origE.nombre, a: destE.nombre } };
  }

  // Competiciones
  const ids = new Set(json.competiciones.map((c) => c.id));
  const esTextoDe = (r, k) => !ids.has(r.competicion) && r.competicion && claveTexto(r.competicion) === k;
  if (!destE.lista) {
    if (origE.lista) throw new Error('Una competición de la lista solo se puede fusionar con otra de la lista (elígela como la que se conserva).');
    for (const r of json.resultados) {
      if (!esTextoDe(r, origen.slice(2))) continue;
      r.competicion_original ??= r.competicion;
      r.competicion = destE.nombre;
      cambiados++;
    }
    return { cambiados, repetidos, alias: { clave: origen.slice(2), de: origE.nombre, a: destE.nombre } };
  }

  const dest = json.competiciones.find((c) => c.id === destino);
  if (!dest) throw new Error('La competición ya no existe. Vuelve a cargar la lista.');
  if (!origE.lista) {
    // Tiempos de WPS / MyParaSwim / manuales que en realidad son de esta competición.
    for (const r of json.resultados) {
      if (!esTextoDe(r, origen.slice(2))) continue;
      r.competicion_original ??= r.competicion;
      r.competicion = dest.id;
      delete r.sede; // la sede va en la competición
      cambiados++;
    }
    return { cambiados, repetidos, alias: { clave: origen.slice(2), de: origE.nombre, a: dest.nombre, id: dest.id } };
  }

  // Dos competiciones de la lista: los resultados pasan a la que se conserva, con sus documentos y huellas
  // (así el scraper de B-Swim reconoce los PDF de la otra y no la vuelve a crear).
  const orig = json.competiciones.find((c) => c.id === origen);
  if (!orig) throw new Error('La competición ya no existe. Vuelve a cargar la lista.');
  const docs = (dest.documentos ??= []);
  const desfase = docs.length;
  docs.push(...(orig.documentos ?? []));
  const unir = (k) => { const v = [...new Set([...(dest[k] ?? []), ...(orig[k] ?? [])])]; if (v.length) dest[k] = v; };
  unir('huellas');
  // La dirección de la absorbida pasa a "duplicados" de la que se conserva: B-Swim reconoce así la competición.
  orig.duplicados = [...(orig.duplicados ?? []), ...(orig.url && orig.url !== dest.url ? [orig.url] : [])];
  unir('duplicados');
  const yaEstan = new Set(json.resultados.filter((r) => r.competicion === dest.id).map(repetido));
  json.resultados = json.resultados.filter((r) => {
    if (r.competicion !== orig.id) return true;
    if (yaEstan.has(repetido(r))) { repetidos++; return false; } // el mismo resultado en las dos: sobra uno
    r.competicion_original ??= r.competicion;
    r.competicion = dest.id;
    if (typeof r.doc === 'number') r.doc += desfase;
    cambiados++;
    return true;
  });
  if (typeof dest.resultados === 'number') dest.resultados += cambiados;
  if (!dest.piscina_m && orig.piscina_m) dest.piscina_m = orig.piscina_m;
  if (!dest.sede && orig.sede) dest.sede = orig.sede;
  json.competiciones = json.competiciones.filter((c) => c.id !== orig.id);
  return { cambiados, repetidos, alias: { clave: claveTexto(orig.nombre), de: orig.nombre, a: dest.nombre, id: dest.id } };
}

/** Guarda un alias en alias.json: lo que apuntaba al origen apunta ahora al destino, y nunca hay ciclos. */
export function guardarAlias(j, tipo, { clave, de, a, id }) {
  const lista = j[LISTA[tipo]];
  const claveA = claveDe(tipo, a);
  for (const x of lista) {
    if (claveDe(tipo, x.a) === clave) { x.a = a; if (id) x.id = id; else delete x.id; }
  }
  j[LISTA[tipo]] = lista.filter((x) => x.clave !== claveA && x.clave !== clave);
  if (clave !== claveA) j[LISTA[tipo]].push({ clave, de, a, ...(id ? { id } : {}), fecha: new Date().toISOString() });
}
