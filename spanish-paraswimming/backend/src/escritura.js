// Escritura de resultados.tsv desde el panel, compartida por todas las rutas que cambian datos.
import { modificar } from './data.js';
import { enMarcha } from './scrapers.js';

export class NoEncontrada extends Error {}
export class Conflicto extends Error {} // el mensaje se muestra tal cual al administrador

/** Aplica `cambio` a resultados.tsv y, si sale bien, `despues(respuesta)` (p. ej., guardar un alias). */
export async function escribir(res, cambio, despues) {
  // El scraper guardaría al terminar su copia del archivo y se perdería este cambio.
  if (enMarcha()) return res.status(409).json({ error: 'Hay un scraper en marcha. Espera a que termine para guardar cambios.' });
  try {
    const respuesta = await modificar(cambio);
    if (despues) await despues(respuesta);
    res.json(respuesta);
  } catch (e) {
    if (e instanceof NoEncontrada) {
      return res.status(409).json({ error: 'Los datos han cambiado (quizá por un scraper). Vuelve a cargarlos e inténtalo de nuevo.' });
    }
    if (e instanceof Conflicto) return res.status(409).json({ error: e.message });
    console.error('Panel de administración:', e);
    res.status(500).json({ error: 'No se ha podido guardar el cambio.' });
  }
}
