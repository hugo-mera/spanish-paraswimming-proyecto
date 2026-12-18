// Archivos JSON pequeños junto a resultados.tsv (solicitudes, alias, perfiles): lectura, cola de cambios
// y escritura atómica (temporal + renombrar), igual que los datos de tiempos.
import { existsSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ARCHIVO } from './data.js';

/**
 * `nombre`: archivo dentro de la carpeta de datos. `vacio()`: contenido si no existe.
 * `valido(json)`: comprueba el formato; si falla, no se toca el archivo.
 */
export function crearAlmacen(nombre, vacio, valido) {
  const ruta = join(dirname(ARCHIVO), nombre);
  let cache = { clave: null, json: null };

  function leer() {
    if (!existsSync(ruta)) return vacio();
    const { mtimeMs, size } = statSync(ruta);
    const clave = `${mtimeMs}|${size}`;
    if (cache.clave !== clave) {
      const json = JSON.parse(readFileSync(ruta, 'utf8'));
      if (!valido(json)) throw new Error(`${ruta} no tiene el formato esperado.`);
      cache = { clave, json };
    }
    return structuredClone(cache.json); // quien lo lee puede modificarlo sin estropear la caché
  }

  let cola = Promise.resolve();
  /** Lee, aplica `cambio(json)` y guarda, de uno en uno. Si `cambio` lanza un error no se escribe nada. */
  function modificar(cambio) {
    const tarea = cola.then(() => {
      const json = leer();
      const respuesta = cambio(json);
      const tmp = `${ruta}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(json, null, 1)}\n`);
      renameSync(tmp, ruta);
      return respuesta;
    });
    cola = tarea.catch(() => {});
    return tarea;
  }

  return { ruta, leer, modificar, leerEnCola: () => cola.then(leer) };
}
