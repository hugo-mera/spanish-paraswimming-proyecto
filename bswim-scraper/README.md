# Scraper de B-Swim

Lee los PDF de resultados (Splash Meet Manager) de https://www.b-swim.com/resultados/ y amplía
`../spanish-paraswimming/datos/resultados.tsv`.

Necesita Python 3.10 o superior. Desde esta carpeta:

    python3 -m venv .venv
    .venv/bin/pip install -r requirements.txt

    .venv/bin/python src/bswim.py --historico     # todo el índice de resultados
    .venv/bin/python src/bswim.py --update        # actualización: solo lo más reciente
    .venv/bin/python src/bswim.py --carpeta pdf_res   # PDF ya descargados, sin internet

## Modos
- `--historico`: recorre **todo** el índice y procesa todas las competiciones que falten en `resultados.tsv`. No se
  detiene aunque las primeras ya estén guardadas; esas se saltan sin volver a leer sus PDF.
- `--update` (también sin opciones): recorre el índice desde el principio (lo más reciente) y se **detiene** en cuanto
  encuentra seguidas 3 competiciones que ya estaban guardadas (`--parar-tras N` para cambiarlo). Solo descarga las
  páginas que necesita.
- `--url <dirección> [...]`: una o varias competiciones (su `index.html`) o PDF concretos.
- `--carpeta <ruta>`: PDF descargados a mano. Los de una misma subcarpeta son una competición; los sueltos, una cada uno.

Las competiciones se procesan en el orden del índice de B-Swim (de la más reciente a la más antigua).

Otras opciones (`--help` las muestra todas):
- `--max N`: procesa como mucho N competiciones pendientes (para probar).
- `--simular`: no toca `resultados.tsv`; solo escribe los informes.
- `--datos <archivo>` o la variable `DATOS`: otro `resultados.tsv` (la web también la respeta).
- `--salida <ruta>`: carpeta de informes (`salida/`). `--cache <ruta>`: PDF descargados (`cache/`).
- `--pausa 1`: segundos mínimos entre peticiones. `--refrescar`: vuelve a descargar los PDF de la caché.
- `--desde-cero`: ignora lo de B-Swim en `resultados.tsv` y lo rehace (útil tras mejorar el lector). Conserva los
  tiempos de WPS y MyParaSwim.

También se puede lanzar desde el panel de administración de la web (Actualizar / Histórico completo).

## Sin duplicados
Antes de añadir un tiempo se comprueba si `resultados.tsv` ya tiene una entrada **del mismo nadador, con el mismo tiempo
y con una fecha a ±2 días**, venga de los rankings WPS, de MyParaSwim o de otra competición de B-Swim. Si la hay, el
tiempo no se añade y queda en `salida/duplicados.csv` junto a la entrada con la que coincide. Es el mismo criterio
que usan `wps.py` y `myps.py`:
- mismo nombre aunque falte un apellido o un segundo nombre, o al menos dos palabras del nombre en común;
- mismo año de nacimiento (si las dos entradas lo tienen).

Los relevos y los resultados sin tiempo válido (DSQ, WDR…) se guardan siempre. Los tiempos de una misma competición
no se bloquean entre sí (una serie y una final con el mismo tiempo son dos resultados).

## Qué genera
- `resultados.tsv` + `competiciones.json` (formato abajo). Se escriben de forma atómica tras
  cada competición: una interrupción (Ctrl+C o "Detener" en el panel) no deja el archivo a medias.
- En `salida/`:
  - `competiciones.txt`: nombre de cada competición de B-Swim en resultados.tsv.
  - `incidencias.csv`: documentos fallidos y líneas no reconocidas (separador `;`). **Revisar siempre.**
  - `duplicados.csv`: tiempos no añadidos porque ya estaban.

### Formato de los datos (`datos/resultados.tsv` + `datos/competiciones.json`)
Lectura y escritura en `../comun/tiempos.py` (los tres scrapers) y `backend/src/formato.js` (la web): mismo formato.

`competiciones.json`:

    {
    "resumen":       { generado, competiciones, incompletas, nadadores, resultados, fechas, por_estado, incidencias },
    "competiciones": [ { id, nombre, fecha, sede, piscina_m, url, documentos[], resultados, completa, incompleta?, huellas[], duplicados? } ]
    }

`resultados.tsv`: un resultado por línea, columnas separadas por tabulador y nombres de columna en la primera línea
(`competicion, doc, fecha_prueba, prueba, posicion, nombre, clase, club, tiempo, tiempo_ms, estado, ...`). Un campo nuevo
se añade como columna al final. Ningún valor puede llevar tabuladores ni saltos de línea (si no, no se guarda nada).
- `competicion` es el `id` de la lista de competiciones y `doc` la posición en su lista `documentos`.
- `resultados` de una competición cuenta los que se han guardado (sin los que ya estaban).
- Los campos vacíos se omiten (celda vacía). `doc`, `posicion`, `tiempo_ms`, `puntos`, `puntos_club` y `pagina` son números; el resto, texto
  (`anio_nacimiento` siempre texto: "01" no es 1).
- Los DSQ, WDR, etc. llevan `estado` y nunca `tiempo_ms`.
- Los resultados individuales de nadadores **sin clase** (p. ej. nadadores sin discapacidad en competiciones abiertas)
  no se guardan; cada uno queda en `incidencias.csv` como `descartado: nadador sin clase`. Los relevos se guardan siempre.
- Las pruebas individuales de 25 m (promoción) no se guardan.

## Ejecuciones sucesivas (no se repite trabajo)
`resultados.tsv` no se rehace desde cero: se lee el existente y solo se procesan las competiciones que faltan.
- **Ya guardada y completa → se salta.** En modo web se reconoce por su dirección (con o sin `www.`); en modo
  `--carpeta`, por la huella (SHA-1) del contenido de cada PDF, porque los nombres de archivo se repiten entre
  competiciones ("Resultados_v1.pdf").
- **Documentos nuevos** en una competición ya guardada (p. ej. el PDF del segundo día) → se vuelve a leer entera y se sustituye.
- **Misma competición desde otra dirección** (mismo nombre y fecha, ≥ 90 % de resultados iguales) → no se guarda otra vez;
  se apunta en `duplicados`/`huellas` de la original para no volver a leerla. En `--update` cuenta como "ya estaba".
- **Competición entera:** si un documento falla (descarga, PDF dañado, sin texto, sin resultados) se guarda lo leído con
  `"completa": false` y el motivo en `incompleta`, y se reintenta en la próxima ejecución (la nueva lectura sustituye
  a la anterior salvo que sea incompleta y con menos resultados). Si no se lee ningún documento, no se guarda.
- Al terminar (también con Ctrl+C) se muestra un **informe**. Código de salida 3 si alguna quedó incompleta o sin guardar.
- Si `resultados.tsv` existe pero está dañado, el scraper se detiene sin tocarlo.
- `incidencias.csv` y `duplicados.csv` son solo de la última ejecución.

## Piscina sin detectar
Si un documento no indica la longitud de la piscina, el scraper **se para y pregunta** (25 o 50) antes de guardar la
competición. La respuesta se guarda en `piscina_m` con `"piscina_origen": "usuario"` y no se vuelve a preguntar.
Sin terminal (panel de la web, tarea programada) o con `--simular` no se pregunta: se guarda vacía, se apunta en
`incidencias.csv` y se preguntará en la próxima ejecución desde una terminal.

## robots.txt
La descarga respeta `robots.txt`. **El de b-swim.com prohíbe el acceso a cualquier robot** (`User-agent: *` /
`Disallow: /`), así que hoy los modos `--update`, `--historico` y `--url` terminan con "bloqueado por robots.txt".
El modo `--carpeta` no se ve afectado.

## Cómo lee los PDF
Con `pdfplumber` se reconstruyen las líneas visibles a partir de la posición de cada carácter, igual que hacía la
versión en JavaScript con pdfjs. Comprobado con los 29 PDF de `pdf_res/`: las 13 904 filas extraídas y el
`resultados.tsv` reconstruido son idénticos a los de la versión en JavaScript (`src/*.js`, que ya no se usa).

## Alias (duplicados fusionados en la web)
Antes de comparar y guardar cada resultado se aplican los alias de `datos/alias.json` (junto a `resultados.tsv`),
que crea el panel de administración al fusionar nadadores, clubs o competiciones: así un duplicado ya fusionado no
vuelve a aparecer. El código está en `../comun/alias.py`, compartido por los tres scrapers. Al terminar se indica
cuántos alias se han aplicado. Si `alias.json` está dañado, el scraper se detiene sin tocar nada.
