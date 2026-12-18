"""Lectura y escritura de los datos de tiempos, compartidas por los tres scrapers.

Los datos están en dos archivos de la misma carpeta:
- resultados.tsv: un resultado por línea, columnas separadas por tabulador y nombres de columna en la primera línea.
  Celda vacía = campo ausente. Las columnas numéricas (NUMEROS) se leen como número; el resto, como texto
  (el año de nacimiento "01" conserva el cero). Ningún valor puede llevar tabuladores ni saltos de línea.
- competiciones.json: resumen + competiciones (pocas y con campos anidados), una competición por línea.

`ruta` (--datos / DATOS) es la de resultados.tsv; competiciones.json, alias.json, etc. están a su lado.
Mismo formato que backend/src/formato.js: si se cambia aquí, hay que cambiarlo allí.
"""
from __future__ import annotations

import json
import re
from pathlib import Path

# Orden de las columnas conocidas; un campo nuevo se añade al final (orden alfabético).
ORDEN = ['competicion', 'doc', 'fecha_prueba', 'hora_prueba', 'num_prueba', 'prueba', 'sexo', 'distancia', 'estilo',
         'relevo', 'categoria', 'clasificacion', 'posicion', 'nombre', 'nombre_original', 'clase', 'anio_nacimiento',
         'club', 'tiempo', 'tiempo_ms', 'estado', 'puntos', 'puntos_club', 'record', 'parciales', 'relevistas',
         'pagina', 'piscina_m', 'sede', 'pais_sede', 'fuente', 'wps_id', 'myps_tipo', 'editado_admin']
NUMEROS = {'doc', 'posicion', 'tiempo_ms', 'puntos', 'puntos_club', 'pagina'}
_NUMERO = re.compile(r'-?\d+(\.\d+)?')
_PROHIBIDOS = re.compile(r'[\t\n\r]')


def ruta_competiciones(ruta) -> Path:
    return Path(ruta).with_name('competiciones.json')


def vacio() -> dict:
    return {'resumen': {}, 'competiciones': [], 'resultados': []}


def _a_valor(columna: str, texto: str):
    if columna in NUMEROS and _NUMERO.fullmatch(texto):
        n = float(texto)
        return int(n) if '.' not in texto else n
    return texto


def leer(ruta) -> dict:
    """{resumen, competiciones, resultados}. Si los archivos existen pero están dañados, lanza RuntimeError:
    nunca se sobrescribe lo que no se ha podido leer."""
    ruta = Path(ruta)
    if ruta.suffix == '.json':
        raise RuntimeError(f'{ruta}: los datos ahora están en resultados.tsv (ejecuta backend/scripts/migrar-tsv.js).')
    comps = ruta_competiciones(ruta)
    if not ruta.exists() and not comps.exists():
        return vacio()
    if not ruta.exists() or not comps.exists():
        falta = ruta if not ruta.exists() else comps
        raise RuntimeError(f'Falta {falta} (el otro archivo de datos sí existe). No se toca nada.')
    try:
        cabecera = json.loads(comps.read_text(encoding='utf-8'))
    except json.JSONDecodeError as e:
        raise RuntimeError(f'{comps} existe pero no es un JSON válido ({e}). No se toca.')
    if not isinstance(cabecera, dict) or not isinstance(cabecera.get('competiciones'), list):
        raise RuntimeError(f'{comps} no tiene el formato esperado (falta "competiciones"). No se toca.')

    lineas = ruta.read_text(encoding='utf-8').split('\n')
    if lineas and lineas[-1] == '':
        lineas.pop()
    if not lineas:
        raise RuntimeError(f'{ruta} está vacío (falta la línea de columnas). No se toca.')
    columnas = lineas[0].split('\t')
    resultados = []
    for n, linea in enumerate(lineas[1:], start=2):
        celdas = linea.split('\t')
        if len(celdas) != len(columnas):
            raise RuntimeError(f'{ruta}, línea {n}: {len(celdas)} columnas en vez de {len(columnas)}. No se toca.')
        resultados.append({c: _a_valor(c, v) for c, v in zip(columnas, celdas) if v != ''})
    return {'resumen': cabecera.get('resumen') or {}, 'competiciones': cabecera['competiciones'], 'resultados': resultados}


def _a_texto(columna: str, v) -> str:
    if v is None:
        return ''
    if isinstance(v, bool) or isinstance(v, (list, dict)):
        raise ValueError(f'"{columna}" = {v!r}: en resultados.tsv solo caben textos y números.')
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    texto = str(v)
    if _PROHIBIDOS.search(texto):
        raise ValueError(f'"{columna}" = {texto!r}: no puede llevar tabuladores ni saltos de línea.')
    return texto


def columnas_de(resultados: list) -> list:
    presentes = {k for r in resultados for k in r}
    return [c for c in ORDEN if c in presentes] + sorted(presentes - set(ORDEN))


def serializar(datos: dict) -> tuple[str, str]:
    """Texto de resultados.tsv y de competiciones.json."""
    columnas = columnas_de(datos['resultados'])
    filas = ['\t'.join(_a_texto(c, r.get(c)) for c in columnas) for r in datos['resultados']]
    tsv = '\n'.join(['\t'.join(columnas)] + filas) + '\n'
    linea = lambda x: json.dumps(x, ensure_ascii=False, separators=(',', ':'))
    cabecera = ('{\n"resumen": ' + json.dumps(datos.get('resumen') or {}, ensure_ascii=False, indent=2)
                + ',\n"competiciones": [\n' + ',\n'.join(map(linea, datos['competiciones'])) + '\n]\n}\n')
    return tsv, cabecera


def guardar(ruta, datos: dict):
    """Se escribe a temporales y se renombran: una interrupción nunca deja un archivo a medias.
    Si algún valor no cabe en el TSV, se lanza el error antes de tocar nada."""
    ruta = Path(ruta)
    tsv, cabecera = serializar(datos)
    for destino, texto in ((ruta, tsv), (ruta_competiciones(ruta), cabecera)):
        tmp = destino.with_name(destino.name + '.tmp')
        tmp.write_text(texto, encoding='utf-8')
        tmp.replace(destino)
