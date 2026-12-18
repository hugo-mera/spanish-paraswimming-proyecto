# Spanish Paraswimming

Necesita Node.js 20 o superior.

    npm install
    npm start

Abre http://localhost:3000

## Datos
La web lee `datos/resultados.tsv` (un resultado por línea, columnas separadas por tabulador) y
`datos/competiciones.json` (resumen y competiciones), que son los archivos que escriben los scrapers.
Si existe la variable de entorno `DATOS`, lee el `resultados.tsv` de esa ruta y el `competiciones.json` de
su misma carpeta (los scrapers también la respetan). El formato está en `backend/src/formato.js`, igual que
en `../comun/tiempos.py` (scrapers): si cambia uno, hay que cambiar el otro.

Antes, los datos estaban en `datos/tiempos.json`. `npm run migrar-tsv` lo convierte (y comprueba que no se pierde
nada) y lo renombra a `tiempos.antes-tsv.json`.

Para actualizar: ejecuta el scraper. Solo añade las competiciones nuevas a `datos/resultados.tsv`
(no hace falta conservar los PDF anteriores). La web recoge los cambios sin reiniciar: basta con recargar la página.

## Competiciones
`pages/competiciones.html`: competiciones de B-Swim (las de `datos/competiciones.json`) de la más reciente
a la más antigua, con buscador (nombre o sede), año e intervalo de fechas. Los filtros van en la URL y cada
competición se abre con `?id=`. Los tiempos sueltos de WPS y MyParaSwim no aparecen en esta página.

Cada prueba (`doc` + `num_prueba`) se ordena por posición; si no hay, por puntos (de mayor a menor) y si tampoco,
por tiempo. Los DSQ, BAJA, etc. van al final. Cuando la posición vuelve a empezar dentro de una prueba
(por edades, sexo…), se muestra como otra clasificación.

El cálculo está en `backend/src/competiciones.js` (API: `/api/competiciones` y `/api/competiciones/:id`).

## Panel de administración
Enlace discreto al pie de la portada (`pages/admin.html`). Usuario estático `admin`; la contraseña solo
se guarda como hash scrypt en `backend/src/auth.js`. Para cambiarla: `npm run hash-password -- 'nueva'`
y pega el resultado en `HASH_PASSWORD`. Sesión de 2 h (cookie HttpOnly, se pierde al reiniciar el servidor);
tras 5 intentos fallidos el acceso se bloquea 15 minutos.

- **Importar tiempos** (pestaña inicial): ejecuta los scrapers de WPS y MyParaSwim (`--update` o `--historico`,
  con la opción de simular) y muestra su salida en directo, con un botón para detenerlos (equivale a Ctrl+C:
  guardan lo leído). Usan el Python de su `.venv` (o `python3` si no existe) y los mismos datos que la web.
  Se ejecuta uno cada vez y, mientras tanto, no se pueden guardar cambios manuales. B-Swim tiene el botón,
  pero aún no se puede lanzar desde aquí. Los comandos están fijos en `backend/src/scrapers.js`.
- **Solicitudes**: las que quedaron en `datos/solicitudes.json` se pueden seguir aceptando o denegando.
  El formulario público "¿No ves tu tiempo?" se quitó al publicar la web como estática, así que no llegan nuevas.
- **Añadir tiempo manual**: crea un resultado individual con `fuente: "manual"`.
- **Fusionar**: bandeja de posibles duplicados de nadadores, clubs y competiciones (nombres parecidos; en nadadores,
  además, mismo sexo y año y sin coincidir en ninguna competición) y fusión a mano con un buscador. Nunca se fusiona
  nada automáticamente. Cada resultado cambiado guarda su valor anterior (`nombre_original`, `club_original`,
  `competicion_original`) y el alias queda en `datos/alias.json`, que los tres scrapers aplican a lo que importen
  después (`../comun/alias.py`). "No son el mismo" guarda el par para no volver a proponerlo.
- **Competiciones**: edita nombre, fecha, sede y piscina (p. ej. una competición sin piscina no sale en los rankings
  al filtrar por 25 o 50 m). Si cambia el nombre, se guarda un alias para que B-Swim use el nuevo.
- **Perfiles**: nacionalidad (código de 3 letras) e historial de clases de cada nadador, en `datos/perfiles.json`.
  Los resultados no cambian (cada uno conserva la clase con la que se nadó): el historial se ve en la ficha y la
  nacionalidad alimenta el filtro de rankings (sin indicar = española).
- **Editar entrada**: busca un nadador, elige una de sus entradas y modifícala o elimínala.

Cada cambio se escribe en `resultados.tsv` y `competiciones.json` (mismo formato y escritura atómica que los scrapers) y se anota,
con el antes y el después, en `datos/cambios-admin.jsonl`: así se puede recuperar lo editado o eliminado.
No edites mientras se ejecuta un scraper desde la terminal: al terminar guardaría su copia y se perderían los
cambios. Si lo lanzas desde el panel, la web ya bloquea las ediciones hasta que termine.

## Publicar en Cloudflare
La web publicada es estática: no tiene servidor, ni panel de administración, ni scrapers.
`npm run build` (`backend/scripts/build.js`) copia el frontend público en `dist/` y guarda los datos de
`datos/` como archivos en `dist/api/*.json`. `wrangler.jsonc` publica esa carpeta.

- En Cloudflare: directorio raíz `spanish-paraswimming`, comando de build `npm run build` y
  comando de deploy `npx wrangler deploy`.
- Para actualizar los datos publicados: usa el panel en local (`npm start`), haz commit de `datos/` y
  sube los cambios a GitHub. Cloudflare vuelve a generar la web solo.
- Límite de Cloudflare: 25 MiB por archivo. `dist/api/results.json` (rankings y nadadores) va en un formato
  compacto por columnas (`backend/src/publico.js`, lo descomprime `frontend/js/datos-compactos.js`) con solo
  los campos que usan esas páginas: unos 1,9 MB con 41.000 resultados (~45 B por resultado).

## Estructura
- `frontend/`: `css/main.css` (colores), `js/api.js`, `js/datos-compactos.js` (descomprime `results.json`),
  `js/components/`, `js/pages/` (un archivo por página).
- `backend/src/`: `server.js` (API), `data.js` (acceso a datos; aquí entrará la base de datos),
  `formato.js` (lectura y escritura de `resultados.tsv` + `competiciones.json`), `publico.js` (`results.json` compacto),
  `auth.js` (acceso al panel), `admin.js` (API del panel), `entradas.js` (validación de entradas),
  `scrapers.js` (ejecución de los scrapers desde el panel), `solicitudes.js` (revisión de solicitudes antiguas) y
  `competiciones.js` (lista y resultados prueba por prueba).
