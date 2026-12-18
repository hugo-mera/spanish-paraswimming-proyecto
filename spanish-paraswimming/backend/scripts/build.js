// Genera la web estática en dist/ para publicarla en Cloudflare (npm run build).
// - Copia el frontend público (sin el panel de administración, que solo funciona en local).
// - Guarda en dist/api/*.json lo mismo que devolvería el servidor Express con los datos actuales.
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { detalleCompeticion, listaCompeticiones } from '../src/competiciones.js';
import { datos } from '../src/data.js';
import { resultadosPublicos } from '../src/publico.js';

const raiz = (ruta) => fileURLToPath(new URL(`../../${ruta}`, import.meta.url));
const DIST = raiz('dist');
const PRIVADOS = ['pages/admin.html', 'js/pages/admin.js', 'css/admin.css'];

rmSync(DIST, { recursive: true, force: true });
cpSync(raiz('frontend'), DIST, {
  recursive: true,
  filter: (origen) => !PRIVADOS.some((p) => origen.endsWith(`/frontend/${p}`)),
});

// Sin panel de administración publicado, el enlace del pie sobra.
const portada = `${DIST}/index.html`;
writeFileSync(portada, readFileSync(portada, 'utf8').replace(/\s*<a class="acceso-admin"[^>]*>[^<]*<\/a>/, ''));

const guarda = (ruta, valor) => writeFileSync(`${DIST}/api/${ruta}.json`, JSON.stringify(valor));
mkdirSync(`${DIST}/api/competiciones`, { recursive: true });

const resumen = datos();
guarda('summary', resumen.totales);
guarda('competitions', resumen.competiciones.slice(0, 200));
guarda('results', resultadosPublicos()); // formato compacto por columnas (publico.js)

const lista = listaCompeticiones();
guarda('competiciones', lista);
for (const c of lista) guarda(`competiciones/${c.id}`, detalleCompeticion(c.id));

console.log(`Web estática en dist/: ${resumen.totales.resultados} resultados, ${lista.length} competiciones.`);
