// Perfil de cada nadador (datos/perfiles.json): nacionalidad e historial de clases deportivas.
// No cambia ningún resultado: cada resultado conserva la clase con la que nadó (especificación).
// El historial solo se usa en la ficha (clase actual y anteriores); la nacionalidad, para filtrar extranjeros.
import { crearAlmacen } from './almacen.js';
import { fechaValida } from './entradas.js';

export const perfiles = crearAlmacen('perfiles.json', () => ({ perfiles: {} }),
  (j) => j && typeof j.perfiles === 'object' && j.perfiles !== null && !Array.isArray(j.perfiles));

export const CLAVE_NADADOR = /^[a-z0-9ç ]{1,200}$/;
const CLASE = /^(S|SB|SM)([1-9]|1[0-6])$/;
const MAX_CLASES = 30;

/** Cuerpo: { nacionalidad: "ESP" | "", clases: [{ clase, desde, hasta }] }. Fechas opcionales (AAAA-MM-DD). */
export function validarPerfil(cuerpo) {
  if (!cuerpo || typeof cuerpo !== 'object' || Array.isArray(cuerpo)) return { error: 'Datos no válidos.' };
  if (Object.keys(cuerpo).some((k) => !['nacionalidad', 'clases'].includes(k))) return { error: 'Datos no válidos.' };
  const { nacionalidad = '', clases = [] } = cuerpo;
  if (typeof nacionalidad !== 'string' || !/^([A-Z]{3})?$/.test(nacionalidad.trim().toUpperCase())) {
    return { error: 'Nacionalidad: código de 3 letras (ESP, ITA, FRA…) o vacío.' };
  }
  if (!Array.isArray(clases) || clases.length > MAX_CLASES) return { error: `Como máximo ${MAX_CLASES} clases.` };
  const limpias = [];
  for (const [i, c] of clases.entries()) {
    const fila = `Fila ${i + 1}`;
    if (!c || typeof c !== 'object' || Array.isArray(c) || Object.keys(c).some((k) => !['clase', 'desde', 'hasta'].includes(k))) {
      return { error: `${fila}: datos no válidos.` };
    }
    const { clase = '', desde = '', hasta = '' } = c;
    if ([clase, desde, hasta].some((v) => typeof v !== 'string')) return { error: `${fila}: datos no válidos.` };
    const k = clase.toUpperCase().replace(/\s/g, '');
    if (!CLASE.test(k)) return { error: `${fila}: clase del tipo S8, SB7 o SM10.` };
    if ((desde && !fechaValida(desde)) || (hasta && !fechaValida(hasta))) return { error: `${fila}: fecha no válida.` };
    if (desde && hasta && desde > hasta) return { error: `${fila}: «desde» es posterior a «hasta».` };
    limpias.push({ clase: k, ...(desde ? { desde } : {}), ...(hasta ? { hasta } : {}) });
  }
  limpias.sort((a, b) => (a.desde ?? '').localeCompare(b.desde ?? ''));
  return { perfil: { nacionalidad: nacionalidad.trim().toUpperCase(), clases: limpias } };
}

/** Lo que ve la web pública: solo nacionalidad e historial de clases, de los perfiles que tienen algo. */
export function perfilesPublicos() {
  let datos;
  try { datos = perfiles.leer().perfiles; } catch (e) { console.error('Perfiles:', e.message); return {}; }
  const salida = {};
  for (const [clave, p] of Object.entries(datos)) {
    if (!CLAVE_NADADOR.test(clave)) continue;
    const v = {};
    if (p.nacionalidad) v.nacionalidad = p.nacionalidad;
    if (p.clases?.length) v.clases = p.clases;
    if (Object.keys(v).length) salida[clave] = v;
  }
  return salida;
}
