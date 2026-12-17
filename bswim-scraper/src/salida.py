"""Formato de salida: tiempos.json = resumen + competiciones + resultados (traducción de salida.js).

Cambio respecto a salida.js: antes de añadir un tiempo se comprueba si tiempos.json ya tiene una entrada del mismo
nadador, con el mismo tiempo y con una fecha a ±2 días (venga de WPS, de MyParaSwim o de otra competición de B-Swim).
Si la hay, el tiempo no se añade. Es el mismo criterio que usan wps.py y myps.py.
"""
from __future__ import annotations

import functools
import hashlib
import json
import re
import unicodedata
from collections import defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

COLUMNAS = ['fecha_prueba', 'hora_prueba', 'num_prueba', 'prueba', 'sexo', 'distancia', 'estilo', 'relevo', 'categoria',
            'clasificacion', 'posicion', 'nombre', 'clase', 'anio_nacimiento', 'club', 'tiempo', 'tiempo_ms', 'estado',
            'puntos', 'puntos_club', 'record', 'parciales', 'relevistas', 'pagina']
ENTEROS = {'posicion', 'tiempo_ms', 'puntos', 'pagina'}
MARGEN_DIAS = 2
FUENTES = {'wps': 'ranking WPS', 'myparaswim': 'MyParaSwim'}


def normalizar(s) -> str:
    s = unicodedata.normalize('NFD', str(s))
    return ''.join(c for c in s if not unicodedata.category(c).startswith('M')).lower().strip()


def _valor(columna: str, v):
    """El año de nacimiento se queda como texto ("01", "2003"): un número perdería el cero inicial."""
    if columna in ENTEROS and re.fullmatch(r'\d+', str(v)):
        return int(v)
    if columna == 'puntos_club' and re.fullmatch(r'\d+([.,]\d+)?', str(v)):
        n = float(str(v).replace(',', '.'))
        return int(n) if n.is_integer() else n  # como Number() en JS: 12,00 -> 12
    return v


def entrada(fila: dict, id_competicion: str, indice_documento: int) -> dict:
    """Una entrada por resultado. Los campos vacíos se omiten; competición y documento van como referencia."""
    e = {'competicion': id_competicion, 'doc': indice_documento}
    for c in COLUMNAS:
        v = fila.get(c)
        if v != '' and v is not None:
            e[c] = _valor(c, v)
    return e


def id_de(c: dict) -> str:
    """Identificador corto y estable (fecha + huella del nombre): se repite en cada resultado."""
    return f"{c.get('fecha') or 'sin-fecha'}-{hashlib.sha1(normalizar(c['nombre']).encode()).hexdigest()[:6]}"


def clave_resultado(f: dict) -> str:
    """Identidad de un resultado, igual para una fila recién leída y para una entrada ya guardada en tiempos.json."""
    campos = ['num_prueba', 'prueba', 'fecha_prueba', 'hora_prueba', 'nombre', 'anio_nacimiento', 'club', 'tiempo', 'estado']
    return '|'.join(str(f.get(c, '') if f.get(c) is not None else '') for c in campos)


def misma_competicion(a: dict, b: dict) -> bool:
    """Misma competición (mismo nombre y fecha), aunque venga de otra dirección o de otro archivo."""
    return bool(a.get('fecha')) and a.get('fecha') == b.get('fecha') and normalizar(a.get('nombre', '')) == normalizar(b.get('nombre', ''))


def vacio() -> dict:
    return {'competiciones': [], 'resultados': []}


# ---------------------------------------------------------------- duplicados (mismo criterio que wps.py y myps.py)

def palabras(nombre: str) -> frozenset[str]:
    return frozenset(p for p in re.split(r'[^a-z0-9]+', normalizar(nombre)) if p)


def anio2(r: dict) -> str:
    return str(r.get('anio_nacimiento') or '')[-2:]


def mismo_nadador(pa: frozenset, pb: frozenset) -> bool:
    """Mismo nombre aunque falte un apellido o un segundo nombre, o con dos palabras en común (ya coinciden tiempo y
    fecha). Es el criterio "flexible" de myps.py."""
    if not pa or not pb:
        return False
    return pa == pb or (len(pa) >= 2 and len(pb) >= 2 and (pa <= pb or pb <= pa)) or len(pa & pb) >= 2


def dias_entre(a: str, b: str) -> int | None:
    try:
        return abs((date.fromisoformat(str(a)[:10]) - date.fromisoformat(str(b)[:10])).days)
    except ValueError:
        return None


def con_tiempo(r: dict) -> bool:
    """Solo cuentan los tiempos válidos individuales: los relevos y los DSQ, WDR, etc. se guardan siempre."""
    return r.get('relevo') != 'sí' and bool(r.get('nombre')) and bool(r.get('tiempo_ms')) \
        and str(r.get('estado', 'OK')).upper() == 'OK'


class Indice:
    """Tiempos ya guardados, por tiempo_ms, para buscar duplicados deprisa."""

    def __init__(self, resultados: list[dict]):
        self.por_tiempo: dict[int, list] = defaultdict(list)
        for r in resultados:
            self.anadir(r)

    def anadir(self, r: dict):
        if con_tiempo(r):
            self.por_tiempo[int(r['tiempo_ms'])].append((palabras(r['nombre']), anio2(r), r.get('fecha_prueba', ''), r))

    def duplicado(self, fila: dict) -> dict | None:
        """Una entrada del mismo nadador, con el mismo tiempo y una fecha a ±2 días."""
        if not con_tiempo(fila):
            return None
        p, a = palabras(fila['nombre']), anio2(fila)
        for pe, ae, fecha, r in self.por_tiempo.get(int(fila['tiempo_ms']), []):
            dias = dias_entre(fecha, fila.get('fecha_prueba', ''))
            if dias is None or dias > MARGEN_DIAS or (ae and a and ae != a):
                continue
            if mismo_nadador(pe, p):
                return r
        return None


def origen(r: dict, nombres: dict[str, str]) -> str:
    """De dónde viene una entrada, para el informe."""
    if r.get('fuente'):
        return f"{FUENTES.get(r['fuente'], r['fuente'])}: {r.get('competicion', '')}"
    return f"B-Swim: {nombres.get(r.get('competicion'), r.get('competicion', ''))}"


# ---------------------------------------------------------------- construir tiempos.json

def _ahora_iso(ahora: datetime) -> str:
    return ahora.astimezone(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')


def construir(previo: dict, nuevas: list[dict], incidencias: list, ahora: datetime | None = None) -> dict:
    """Une lo que ya había en tiempos.json (`previo`, ya en formato de salida) con las competiciones leídas ahora
    (`nuevas`: { nombre, fecha, sede, piscina_m, piscina_origen?, url, documentos, filas[], completa, motivos[], huellas[],
    duplicados?, reemplaza? }). Una competición con `reemplaza` sustituye a la guardada con ese id y conserva su id.

    Los tiempos que ya estaban (mismo nadador y tiempo, fecha ±2 días) no se añaden: se devuelven en `omitidos`
    (fila, entrada con la que coincide) y no cuentan en `resultados` de su competición.
    """
    ahora = ahora or datetime.now(timezone.utc)
    quitar = {c['reemplaza'] for c in nuevas if c.get('reemplaza')}
    lista = [c for c in previo['competiciones'] if c.get('id') not in quitar]
    resultados = [r for r in previo['resultados'] if r.get('competicion') not in quitar]
    usados = {c.get('id') for c in lista}
    indice = Indice(resultados)
    omitidos = []

    for c in (x for x in nuevas if x.get('leidos')):
        id_ = c.get('reemplaza') or id_de(c)
        base, n = id_, 2
        while id_ in usados:
            id_ = f'{base}-{n}'
            n += 1
        usados.add(id_)
        documentos = list(c['documentos'])
        propias = []
        for f in c['filas']:
            if f['documento'] not in documentos:
                documentos.append(f['documento'])
            e = entrada(f, id_, documentos.index(f['documento']))
            previa = indice.duplicado(e)  # se compara con lo anterior, no con la propia competición
            if previa:
                omitidos.append((e, previa))
            else:
                propias.append(e)
        for e in propias:
            indice.anadir(e)
        resultados.extend(propias)
        comp = {'id': id_, 'nombre': c['nombre'], 'fecha': c['fecha'], 'sede': c['sede'], 'piscina_m': c['piscina_m']}
        if c.get('piscina_origen'):
            comp['piscina_origen'] = c['piscina_origen']  # "usuario": respondida a mano
        comp.update({'url': c['url'], 'documentos': documentos, 'resultados': len(propias), 'completa': c['completa']})
        if not c['completa']:
            comp['incompleta'] = c['motivos']
        if c.get('duplicados'):
            comp['duplicados'] = c['duplicados']
        comp['huellas'] = c['huellas']
        lista.append(comp)

    # Más recientes primero; los resultados, agrupados en el mismo orden que sus competiciones.
    # Los de fuentes externas (sin competición en la lista) van al final, del más reciente al más antiguo.
    lista.sort(key=lambda c: c.get('fecha') or '', reverse=True)
    orden = {c['id']: i for i, c in enumerate(lista)}
    fuera = len(lista)
    pos = lambda r: orden.get(r.get('competicion'), fuera)

    def comparar(a, b):
        pa, pb = pos(a), pos(b)
        if pa != pb:
            return pa - pb
        if pa == fuera:
            fa, fb = a.get('fecha_prueba') or '', b.get('fecha_prueba') or ''
            return (fb > fa) - (fb < fa)
        return 0
    resultados.sort(key=functools.cmp_to_key(comparar))

    nadadores, estados = set(), {}
    for r in resultados:
        estados[r.get('estado')] = estados.get(r.get('estado'), 0) + 1
        # Mismo criterio que la web: nombre + año de nacimiento (2 cifras); los relevos no cuentan.
        if r.get('relevo') != 'sí' and r.get('nombre'):
            nadadores.add(f"{normalizar(r['nombre'])}|{anio2(r)}")
    fechas = sorted(c['fecha'] for c in lista if c.get('fecha'))
    resumen = {
        'generado': _ahora_iso(ahora),
        'competiciones': len(lista),
        'incompletas': sum(1 for c in lista if c.get('completa') is False),
        'nadadores': len(nadadores),
        'resultados': len(resultados),
        'fechas': {'desde': fechas[0] if fechas else None, 'hasta': fechas[-1] if fechas else None},
        'por_estado': estados,
        'incidencias': len(incidencias),
    }
    return {'resumen': resumen, 'competiciones': lista, 'resultados': resultados, 'omitidos': omitidos}


def leer_previo(ruta: Path) -> dict:
    """Lee el tiempos.json anterior. Si existe pero está dañado, se detiene: nunca se sobrescribe lo que no se ha
    podido leer."""
    try:
        texto = ruta.read_text(encoding='utf-8')
    except FileNotFoundError:
        return vacio()
    try:
        datos = json.loads(texto)
    except json.JSONDecodeError as e:
        raise RuntimeError(f'{ruta} existe pero no es un JSON válido ({e}). No se toca: arréglalo o usa --desde-cero.')
    if not isinstance(datos, dict) or not isinstance(datos.get('competiciones'), list) or not isinstance(datos.get('resultados'), list):
        raise RuntimeError(f'{ruta} no tiene el formato esperado (faltan "competiciones" o "resultados"). No se toca: usa --desde-cero.')
    return {'competiciones': datos['competiciones'], 'resultados': datos['resultados']}


def serializar(datos: dict) -> str:
    """JSON válido, con una competición o un resultado por línea (legible y sin sangrías que engorden el archivo)."""
    linea = lambda x: json.dumps(x, ensure_ascii=False, separators=(',', ':'))
    return ('{\n"resumen": ' + json.dumps(datos['resumen'], ensure_ascii=False, indent=2)
            + ',\n"competiciones": [\n' + ',\n'.join(map(linea, datos['competiciones']))
            + '\n],\n"resultados": [\n' + ',\n'.join(map(linea, datos['resultados'])) + '\n]\n}\n')


def guardar_json(ruta: Path, datos: dict):
    """Se escribe a un archivo temporal y se renombra: una interrupción nunca deja el JSON a medias."""
    tmp = ruta.with_name(ruta.name + '.tmp')
    tmp.write_text(serializar(datos), encoding='utf-8')
    tmp.replace(ruta)
