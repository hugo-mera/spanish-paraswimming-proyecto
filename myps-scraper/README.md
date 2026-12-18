# Scraper de MyParaSwim

Añade a `../spanish-paraswimming/datos/resultados.tsv` los tiempos individuales de los **nadadores españoles**
que tiene https://myparaswim.com: todas sus marcas, no solo la mejor de cada año como el ranking de WPS
(eliminatorias, finales, piscina de 50 y de 25 m).

Necesita Python 3.10 o superior. Desde esta carpeta:

    python3 -m venv .venv
    .venv/bin/pip install -r requirements.txt

    .venv/bin/python src/myps.py --historico    # carga inicial: todos los tiempos de todos los nadadores
    .venv/bin/python src/myps.py --update       # actualización: tiempos del año en curso

`--update` lee de nuevo, sin caché, los tiempos del año en curso de los nadadores que han nadado este año.
Solo **añade**: si un tiempo ya está en `resultados.tsv`, no se toca, y si no está, se añade como entrada nueva.
Nunca borra ni modifica las entradas existentes ni las competiciones; solo se recalcula el `resumen`. Ejecutarlo
sin opciones hace lo mismo que `--update`. `--update`, `--historico` y `--anios` no se pueden combinar.

Otras opciones (`--help` las muestra todas):

- `--anios 2024 2025`: solo tiempos de esos años.
- `--nadador 53790 3847`: solo esos nadadores (id de MyParaSwim, el mismo que el `wps_id` de WPS).
- `--sin-live`: descarta los resultados "live" (ver abajo).
- `--simular`: no toca `resultados.tsv`; solo genera el informe.
- `--datos <archivo>` o la variable `DATOS`: otro `resultados.tsv`, igual que los otros scrapers y la web.
- `--refrescar`: vuelve a descargar los historiales guardados en caché.
- `--pausa 3`: segundos mínimos entre peticiones a la web.
- `--navegador`: descarga siempre con un navegador real (Playwright).

## De dónde salen los datos
La web es una aplicación que pide los datos a su propia API JSON. Se usan dos llamadas:

- `/api/countries/ESP`: la lista de nadadores españoles con la fecha de su última marca. Los históricos que solo
  aparecen en el medallero (sin tiempos) se descartan.
- `/api/swimmers/<id>?log_limit=500&log_offset=0`: el historial de cada nadador, de 500 en 500.

Son unas 190 peticiones en total. robots.txt permite el acceso.

Para no ser bloqueado, igual que el scraper de WPS:
- Se descarga con `requests`, con cabeceras de navegador y una pausa aleatoria de 3–4,5 s entre peticiones.
- Ante errores 429 o 5xx, reintenta con esperas crecientes (5, 15, 45 y 90 s) y respeta `Retry-After`.
- Con `--historico`, cada historial se guarda en `cache/` y no se vuelve a pedir mientras el nadador no tenga
  marcas nuevas (lo dice la fecha de su última marca en la lista de nadadores).
- Si la web rechaza las peticiones directas (403, o responde con una página en vez de JSON), repite la descarga con
  Chromium mediante Playwright. `requirements.txt` no lo instala; para tenerlo:
  `.venv/bin/pip install playwright && .venv/bin/playwright install chromium`.

## Qué se guarda
Un resultado por tiempo, con el mismo formato que los de WPS y estas diferencias:

    {"competicion":"Nordic Championships 2026","sede":"Vilnius","fecha_prueba":"2026-12-06","prueba":"Masc., 50m Mariposa (MyParaSwim)",
     "sexo":"M","distancia":"50","estilo":"mariposa","relevo":"no","nombre":"Jian wang, ESCANILLA CANDIAL","clase":"S9",
     "anio_nacimiento":"07","tiempo":"28.40","tiempo_ms":28400,"estado":"OK","piscina_m":"25","fuente":"myparaswim",
     "wps_id":"53790","myps_tipo":"international"}

- `competicion` es el nombre de la competición si MyParaSwim lo da y, si no, la ciudad; `sede` es la ciudad. No se
  crea ninguna competición en la lista `competiciones`: estos tiempos aparecen en los rankings y en las fichas.
- `fuente: "myparaswim"` identifica estos tiempos. `wps_id` es el id de SDMS, el mismo que guarda el scraper de WPS.
- `myps_tipo`: `international` son los resultados oficiales de SDMS; `live`, los recogidos en directo durante algunas
  competiciones (por ahora, Kocaeli 2026). Suelen ser eliminatorias que no están en los oficiales.
  `--sin-live` los descarta.
- No llevan club, posición ni parciales. Los relevos no se guardan.
- Nombre: si el nadador ya está en `resultados.tsv` con ese `wps_id`, se usa el mismo nombre (el que eligió el scraper
  de WPS, emparejado con B-Swim). Si no, se busca por nombre con el mismo criterio que WPS, y si tampoco, se guarda
  el de MyParaSwim (que va sin tildes).

## Sin duplicados
No se añade un tiempo si `resultados.tsv` ya tiene uno **del mismo nadador, con el mismo tiempo y con una fecha a ±2
días**, venga de B-Swim, de WPS o de una ejecución anterior. El mismo nadador es el mismo `wps_id` o un nombre
compatible (el mismo criterio que el scraper de WPS). Por eso se puede repetir la ejecución sin problema.

El scraper de B-Swim aplica el mismo criterio en sentido contrario: si una competición nueva de B-Swim trae un tiempo
que ya había entrado desde WPS o MyParaSwim, se queda con el de B-Swim y quita el otro. Con `--desde-cero`, B-Swim
conserva los tiempos de las dos fuentes.

## Informe
`salida/myps_informe.csv` (separador `;`) recoge cada tiempo leído y qué se hizo con él: `añadido`, `ya estaba` (con
la entrada con la que coincide y su fuente) o `descartado` (prueba o tiempo que no se ha podido interpretar). Los
nadadores que no se han podido emparejar llevan la nota "revisar el nombre".

`resultados.tsv` se guarda cada 200 tiempos nuevos y al terminar, escribiendo primero un archivo temporal. Si la
ejecución se interrumpe (Ctrl+C), se guarda lo leído hasta ese momento y el archivo nunca queda a medias.

## Alias (duplicados fusionados en la web)
Antes de comparar y guardar cada resultado se aplican los alias de `datos/alias.json` (junto a `resultados.tsv`),
que crea el panel de administración al fusionar nadadores, clubs o competiciones: así un duplicado ya fusionado no
vuelve a aparecer. El código está en `../comun/alias.py`, compartido por los tres scrapers. Al terminar se indica
cuántos alias se han aplicado. Si `alias.json` está dañado, el scraper se detiene sin tocar nada.
