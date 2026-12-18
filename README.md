# Spanish Paraswimming

- `bswim-scraper/`: lee los PDF de resultados de B-Swim y amplía `spanish-paraswimming/datos/resultados.tsv`.
- `wps_scraper/`: lee los rankings de World Para Swimming y añade a ese mismo `resultados.tsv` los tiempos de nadadores españoles.
- `myps-scraper/`: lee el historial de cada nadador español en MyParaSwim y añade a `resultados.tsv` los tiempos que falten.
- `spanish-paraswimming/`: la web. Lee esos mismos datos.
- `comun/`: código compartido por los scrapers (`tiempos.py`: lectura y escritura de los datos; `alias.py`).

- `comun/alias.py`: alias de nadadores, clubs y competiciones (`datos/alias.json`), creados al fusionar duplicados
  en el panel de la web. Los tres scrapers los aplican antes de guardar resultados nuevos.

Los datos están en `spanish-paraswimming/datos/`: `resultados.tsv` (un resultado por línea, columnas separadas por
tabulador) y `competiciones.json` (resumen y lista de competiciones). Para usar otros, pon la ruta de su
`resultados.tsv` en la variable `DATOS` (el `competiciones.json` va a su lado): la respetan los scrapers y la web.
Los scrapers solo añaden tiempos: antes de añadir uno comprueban que el nadador no tenga ya el mismo tiempo con una fecha a ±2 días.

Cada carpeta tiene su README. Resumen:

    cd bswim-scraper && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/python src/bswim.py --historico
    cd ../wps_scraper && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/python src/wps.py --historico
    cd ../myps-scraper && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/python src/myps.py --historico
    cd ../spanish-paraswimming && npm install && npm start      # http://localhost:3000
