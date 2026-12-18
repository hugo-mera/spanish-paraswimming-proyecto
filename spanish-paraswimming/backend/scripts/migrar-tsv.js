// Migración de una sola vez: datos/tiempos.json -> datos/resultados.tsv + datos/competiciones.json.
// Comprueba que, al volver a leer los archivos nuevos, salen exactamente los mismos datos; si no, no toca nada.
// Al terminar, tiempos.json pasa a llamarse tiempos.antes-tsv.json (copia de seguridad, fuera de git).
// Uso: node backend/scripts/migrar-tsv.js [ruta de tiempos.json]
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { leerTiempos, rutaCompeticiones, serializarTiempos } from '../src/formato.js';

const origen = process.argv[2] || fileURLToPath(new URL('../../datos/tiempos.json', import.meta.url));
const destino = join(dirname(origen), 'resultados.tsv');
const comps = rutaCompeticiones(destino);

if (!existsSync(origen)) throw new Error(`No existe ${origen}.`);
if (existsSync(destino) || existsSync(comps)) throw new Error(`Ya existen ${destino} o ${comps}: no se sobrescriben.`);

const json = JSON.parse(readFileSync(origen, 'utf8'));
const datos = { resumen: json.resumen ?? {}, competiciones: json.competiciones, resultados: json.resultados };
const textos = serializarTiempos(datos);
writeFileSync(destino, textos.tsv);
writeFileSync(comps, textos.competiciones);

if (!isDeepStrictEqual(leerTiempos(destino), datos)) {
  rmSync(destino);
  rmSync(comps);
  throw new Error('Los datos leídos de los archivos nuevos no coinciden con tiempos.json. No se ha cambiado nada.');
}
const copia = join(dirname(origen), 'tiempos.antes-tsv.json');
renameSync(origen, copia);
const mb = (t) => (Buffer.byteLength(t) / 1e6).toFixed(1);
console.log(`${datos.resultados.length} resultados y ${datos.competiciones.length} competiciones migrados.`);
console.log(`resultados.tsv: ${mb(textos.tsv)} MB (antes ${mb(readFileSync(copia))} MB). Copia de seguridad: ${copia}`);
