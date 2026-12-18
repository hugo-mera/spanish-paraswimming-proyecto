# Scraper de los rankings de World Para Swimming

Añade a `../spanish-paraswimming/datos/resultados.tsv` los tiempos individuales de los **nadadores españoles**
(NPC = ESP) que aparecen en los rankings oficiales de WPS: todas las pruebas, todas las clases, piscina de 50 y de 25 m.

Necesita Python 3.10 o superior. Desde esta carpeta:

    python3 -m venv .venv
    .venv/bin/pip install -r requirements.txt

    .venv/bin/python src/wps.py --historico     # carga inicial: desde el año actual hasta el primer ranking (2009)
    .venv/bin/python src/wps.py --update        # actualización: ranking del año en curso

`--update` descarga siempre de nuevo el ranking del año en curso (sin usar la caché), en las dos piscinas.
Solo **añade**: si un tiempo del ranking ya está en `resultados.tsv`, no se toca, y si no está, se añade como entrada
nueva. Nunca borra ni modifica las entradas existentes ni las competiciones; solo se recalcula el `resumen`. Si no
hay tiempos nuevos, el archivo no se reescribe. Ejecutarlo sin opciones hace lo mismo que `--update`.
`--update`, `--historico` y `--anios` no se pueden combinar.

Otras opciones (`--help` las muestra todas):

- `--anios 2024 2025`: solo esos años.
- `--piscina 50` / `--piscina 25`: solo una piscina (por defecto, ambas).
- `--simular`: no toca `resultados.tsv`; solo genera el informe.
- `--datos <archivo>` o la variable `DATOS`: otro `resultados.tsv`, igual que el scraper de B-Swim y la web.
- `--refrescar`: vuelve a descargar los años ya guardados en caché.
- `--pausa 4`: segundos mínimos entre peticiones a la web.
- `--navegador`: descarga siempre con un navegador real (Playwright).

## De dónde salen los datos
El formulario de https://www.ipc-services.org/sdms/web/rankings/swm (el que enlaza paralympic.org) tiene una
exportación XML. Con una sola descarga por año y piscina llegan todas las pruebas y clases. El histórico completo
son 36 descargas (2009–2026). No hace falta rellenar el formulario.

Para no ser bloqueado:
- Se descarga con `requests`, con cabeceras de navegador y una pausa aleatoria de 4–6 s entre peticiones.
- Ante errores 429 o 5xx, reintenta con esperas crecientes (5, 15, 45 y 90 s) y respeta `Retry-After`.
- Los rankings de años cerrados se guardan en `cache/` y no se vuelven a pedir. El del año en curso se descarga siempre.
- Si la web rechaza las peticiones directas (403, o responde con una página en vez del XML), repite la descarga con
  Chromium mediante Playwright. Para eso hay que instalarlo antes: `.venv/bin/pip install playwright && .venv/bin/playwright install chromium`.

## Qué se guarda
Un resultado por tiempo, con el mismo formato que los de B-Swim y estas diferencias:

    {"competicion":"Lignano Sabbiadoro","fecha_prueba":"2026-03-12","prueba":"Masc., 100m Libre (ranking WPS)","sexo":"M",
     "distancia":"100","estilo":"libre","relevo":"no","nombre":"Adrián, GONZALEZ LÓPEZ","clase":"S13","anio_nacimiento":"08",
     "tiempo":"1:01.98","tiempo_ms":61980,"estado":"OK","piscina_m":"50","fuente":"wps","wps_id":"61637","pais_sede":"ITA"}

- `competicion` es **solo el lugar**. No se crea ninguna competición en la lista `competiciones`: estos tiempos
  aparecen únicamente en los rankings y en las fichas de los nadadores.
- `piscina_m` va en el propio resultado, porque no hay competición que la lleve. `fuente: "wps"` identifica estos tiempos.
- No llevan club, posición ni parciales, porque el ranking no los da. Los relevos no se guardan.
- Nombre: si el nadador ya está en los datos de B-Swim, se usa el mismo nombre para que la web no lo muestre dos
  veces. Por ejemplo, "Miguel, LUQUE" pasa a "Miguel, LUQUE AVILA". Para emparejarlo hacen falta las mismas palabras
  del nombre, o que uno contenga al otro, además del mismo año de nacimiento, el mismo sexo y que solo haya un candidato.
  Si no, se guarda el nombre de WPS.

## Sin duplicados
No se añade un tiempo si `resultados.tsv` ya tiene uno **del mismo nadador, con el mismo tiempo y con una fecha a ±2
días**, venga de B-Swim, de MyParaSwim o de una ejecución anterior. Por eso se puede repetir la ejecución sin problema.

El scraper de B-Swim aplica el mismo criterio en sentido contrario. Si una competición nueva de B-Swim trae un tiempo
que ya había entrado desde WPS (o MyParaSwim), se queda con el de B-Swim, que tiene más datos, y quita el otro. Con
`--desde-cero`, B-Swim conserva los tiempos de WPS y MyParaSwim.

## Informe
`salida/wps_informe.csv` (separador `;`) recoge cada tiempo leído y qué se hizo con él: `añadido` o `ya estaba`, en
este caso con la entrada con la que coincide. Para comprobar los emparejamientos de nombre, compara las columnas
`nombre_wps` y `nombre`. Los nadadores que no se han podido emparejar llevan la nota "revisar el nombre".

`resultados.tsv` se guarda tras cada ranking leído, escribiendo primero un archivo temporal. Si la ejecución se
interrumpe, se conserva lo leído hasta ese momento y el archivo nunca queda a medias.

## Alias (duplicados fusionados en la web)
Antes de comparar y guardar cada resultado se aplican los alias de `datos/alias.json` (junto a `resultados.tsv`),
que crea el panel de administración al fusionar nadadores, clubs o competiciones: así un duplicado ya fusionado no
vuelve a aparecer. El código está en `../comun/alias.py`, compartido por los tres scrapers. Al terminar se indica
cuántos alias se han aplicado. Si `alias.json` está dañado, el scraper se detiene sin tocar nada.
