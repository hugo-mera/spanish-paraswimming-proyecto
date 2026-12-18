// Índices de resultados.tsv para el panel: nadadores, clubs y competiciones.
// Se recalculan solo cuando cambia el archivo (brutos() devuelve entonces otro objeto).
import { brutos } from './data.js';
import { claveNadador, sinTildes } from './entradas.js';

/** Clave de un club o una competición: sin tildes, minúsculas, solo letras y números. "C.N. Mijas" -> "c n mijas". */
export const claveTexto = (t) => sinTildes(t).split(/[^a-z0-9]+/).filter(Boolean).join(' ');

const masRepetido = (m) => [...m].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0][0];
const contar = (m, k) => m.set(k, (m.get(k) ?? 0) + 1);

const indices = new WeakMap();

export function indice() {
  const b = brutos();
  let i = indices.get(b);
  if (i) return i;
  const comps = new Map(b.competiciones.map((c) => [c.id, c]));
  const nadadores = new Map();
  const clubs = new Map();
  const textos = new Map(); // competiciones que no están en la lista (WPS, MyParaSwim, manuales): solo su nombre
  const porComp = new Map(); // id -> nº de resultados

  for (const r of b.resultados) {
    const comp = comps.get(r.competicion);
    if (comp) contar(porComp, comp.id);
    else if (r.competicion) {
      const k = claveTexto(r.competicion);
      if (k) {
        let t = textos.get(k);
        if (!t) textos.set(k, (t = { clave: k, nombres: new Map(), n: 0, fechas: new Set() }));
        contar(t.nombres, String(r.competicion));
        t.n++;
        if (r.fecha_prueba) t.fechas.add(r.fecha_prueba.slice(0, 4));
      }
    }
    if (r.club) {
      const k = claveTexto(r.club);
      if (k) {
        let c = clubs.get(k);
        if (!c) clubs.set(k, (c = { clave: k, nombres: new Map(), n: 0 }));
        contar(c.nombres, r.club);
        c.n++;
      }
    }
    if (r.relevo === 'sí' || !r.nombre) continue; // en los relevos, "nombre" es el equipo
    const clave = claveNadador(r.nombre);
    let n = nadadores.get(clave);
    if (!n) {
      nadadores.set(clave, (n = { clave, nombres: new Map(), entradas: [], ultima: '', sexos: new Map(), anios: new Map(), comps: new Set(), clubs: new Map() }));
    }
    contar(n.nombres, r.nombre);
    n.entradas.push(r);
    if (r.sexo === 'M' || r.sexo === 'F') contar(n.sexos, r.sexo);
    if (r.anio_nacimiento) contar(n.anios, String(r.anio_nacimiento).slice(-2));
    if (comp) n.comps.add(comp.id);
    if (r.club) contar(n.clubs, r.club);
    const fecha = r.fecha_prueba ?? comp?.fecha ?? '';
    if (fecha >= n.ultima) Object.assign(n, { ultima: fecha, reciente: r });
  }
  for (const n of nadadores.values()) {
    n.nombre = masRepetido(n.nombres); // el nombre más repetido
    n.busqueda = claveNadador(n.nombre);
    n.sexo = n.sexos.size === 1 ? [...n.sexos.keys()][0] : null; // si hay contradicción, no se adivina
    n.anio = n.anios.size ? masRepetido(n.anios) : null;
    n.club = n.clubs.size ? masRepetido(n.clubs) : '';
  }
  for (const x of [...clubs.values(), ...textos.values()]) x.nombre = masRepetido(x.nombres);

  i = { comps, nadadores, clubs, textos, porComp };
  indices.set(b, i);
  return i;
}
