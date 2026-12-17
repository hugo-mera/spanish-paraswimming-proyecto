import { api } from '../api.js';
import { fila } from '../components/fila.js';

const $ = (id) => document.getElementById(id);
const numero = new Intl.NumberFormat('es-ES');
const fecha = (iso) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Sin fecha');

async function cargar() {
  try {
    const [resumen, competiciones] = await Promise.all([api.resumen(), api.competiciones(6)]);
    for (const [clave, valor] of Object.entries(resumen)) $(`n-${clave}`).textContent = numero.format(valor);
    $('competiciones').replaceChildren(
      ...competiciones.map((c) => fila(c.nombre, [c.sede, fecha(c.fecha)].filter(Boolean).join(' · '), `${numero.format(c.resultados)} resultados`,
        `pages/competiciones.html?id=${encodeURIComponent(c.id)}`)),
    );
    if (!competiciones.length) $('competiciones').replaceChildren(fila('Todavía no hay datos', 'Ejecuta el scraper o copia tiempos.json en la carpeta datos.', ''));
  } catch {
    $('competiciones').replaceChildren(fila('No se han podido cargar los datos', 'Comprueba que el servidor está en marcha.', ''));
  }
}

cargar();
