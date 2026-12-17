# Spanish Paraswimming

- `bswim-scraper/`: lee los PDF de resultados de B-Swim y amplía `spanish-paraswimming/datos/tiempos.json`.
- `wps_scraper/`: lee los rankings de World Para Swimming y añade a ese mismo `tiempos.json` los tiempos de nadadores españoles.
- `myps-scraper/`: lee el historial de cada nadador español en MyParaSwim y añade a `tiempos.json` los tiempos que falten.
- `spanish-paraswimming/`: la web. Lee ese mismo `datos/tiempos.json`.

- `comun/alias.py`: alias de nadadores, clubs y competiciones (`datos/alias.json`), creados al fusionar duplicados
  en el panel de la web. Los tres scrapers los aplican antes de guardar resultados nuevos.

Hay un único `tiempos.json`. Para usar otro, pon su ruta en la variable `DATOS`: la respetan los scrapers y la web.
Los scrapers solo añaden tiempos: antes de añadir uno comprueban que el nadador no tenga ya el mismo tiempo con una fecha a ±2 días.

Cada carpeta tiene su README. Resumen:

    cd bswim-scraper && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/python src/bswim.py --historico
    cd ../wps_scraper && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/python src/wps.py --historico
    cd ../myps-scraper && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/python src/myps.py --historico
    cd ../spanish-paraswimming && npm install && npm start      # http://localhost:3000
