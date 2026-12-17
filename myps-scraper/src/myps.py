#!/usr/bin/env python3
"""Scraper de MyParaSwim (https://myparaswim.com).

Añade a tiempos.json los tiempos individuales de los nadadores españoles que tiene MyParaSwim:
todas sus marcas (no solo la mejor de cada año, como el ranking WPS), piscina de 50 y de 25 m.

- --update (también sin opciones): tiempos del año en curso de los nadadores que han nadado este año.
  Solo añade los que no estén; no borra ni modifica ninguna entrada existente.
- --historico: todos los tiempos de todos los nadadores españoles.
- No se añade un tiempo si ya hay en tiempos.json una entrada del mismo nadador, con el mismo
  tiempo y una fecha a ±2 días (venga de B-Swim, de WPS o de una ejecución anterior).
- No se crean competiciones: `competicion` lleva el nombre de la competición o, si no lo hay, la ciudad.

Fuente: la API JSON que usa la propia web (/api/countries/ESP para la lista de nadadores y
/api/swimmers/<id> para el historial de cada uno). Se usa `requests` con pausas, reintentos y caché;
si la web bloquea las peticiones directas, se repite con un navegador real (Playwright), igual que wps.py.
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import random
import re
import sys
import time
import unicodedata
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
DATOS_DEFECTO = RAIZ.parent / 'spanish-paraswimming' / 'datos' / 'tiempos.json'
# Alias de la web (fusiones de duplicados): módulo compartido por los tres scrapers.
sys.path.insert(0, str(RAIZ.parent / 'comun'))
from alias import Alias  # noqa: E402

WEB = 'https://myparaswim.com'
API = f'{WEB}/api'
URL_PAIS = API + '/countries/{pais}'
URL_NADADOR = API + '/swimmers/{id}'
PAGINA = 500  # máximo que admite la API (log_limit)
PAIS = 'ESP'
FUENTE = 'myparaswim'
MARGEN_DIAS = 2

ESTILOS = {'free': 'libre', 'back': 'espalda', 'breast': 'braza', 'fly': 'mariposa', 'im': 'estilos'}
CURSOS = {'lc': '50', 'sc': '25'}
UA = ('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) '
      'Chrome/131.0.0.0 Safari/537.36')


class Bloqueado(Exception):
    """La web ha rechazado la petición directa (403, captcha, página en lugar de JSON...)."""


# ---------------------------------------------------------------- descarga

class Cliente:
    """Peticiones JSON con pausas, reintentos y, si hace falta, un navegador real."""

    def __init__(self, pausa: float, navegador: bool):
        import requests
        self.requests = requests
        self.pausa = pausa
        self.usar_navegador = navegador
        self.sesion = requests.Session()
        self.sesion.headers.update({
            'User-Agent': UA,
            'Accept': 'application/json, text/plain, */*',
            'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
            'Referer': WEB + '/',
        })
        self.ultima = 0.0
        self.pw = None
        self.contexto = None
        self.portada_visitada = False

    def _esperar(self):
        falta = self.ultima + self.pausa * random.uniform(1, 1.5) - time.monotonic()
        if falta > 0:
            time.sleep(falta)
        self.ultima = time.monotonic()

    def json(self, url: str, params: dict | None = None):
        if not self.usar_navegador:
            try:
                return self._json_requests(url, params)
            except Bloqueado as e:
                print(f'  La web bloquea las peticiones directas ({e}); se prueba con navegador.')
                self.usar_navegador = True
        return self._json_navegador(url, params)

    def _json_requests(self, url: str, params: dict | None):
        if not self.portada_visitada:  # como un visitante: primero la portada
            self._esperar()
            try:
                self.sesion.get(WEB + '/', timeout=60, headers={'Accept': 'text/html,*/*;q=0.8'})
            except self.requests.RequestException:
                pass
            self.portada_visitada = True
        espera = [5, 15, 45, 90]
        for intento in range(len(espera) + 1):
            self._esperar()
            try:
                r = self.sesion.get(url, params=params, timeout=120)
            except self.requests.RequestException as e:
                motivo = str(e)
            else:
                if r.status_code == 200:
                    try:
                        return r.json()
                    except ValueError:
                        raise Bloqueado('la respuesta no es JSON')
                if r.status_code in (401, 403):
                    raise Bloqueado(f'HTTP {r.status_code}')
                if r.status_code == 404:
                    return None
                if r.status_code not in (429, 500, 502, 503, 504):
                    raise RuntimeError(f'HTTP {r.status_code} en {r.url}: {r.text[:200]}')
                motivo = f'HTTP {r.status_code}'
                if r.headers.get('Retry-After', '').isdigit():
                    espera[min(intento, len(espera) - 1)] = int(r.headers['Retry-After'])
            if intento == len(espera):
                raise RuntimeError(f'{motivo} en {url} (tras {intento + 1} intentos)')
            print(f'  {motivo}: se reintenta en {espera[intento]} s')
            time.sleep(espera[intento])
        raise AssertionError

    def _json_navegador(self, url: str, params: dict | None):
        if self.contexto is None:
            try:
                from playwright.sync_api import sync_playwright
            except ImportError:
                raise SystemExit('Hace falta Playwright: pip install playwright && playwright install chromium')
            self.pw = sync_playwright().start()
            navegador = self.pw.chromium.launch(headless=True)
            self.contexto = navegador.new_context(user_agent=UA, locale='es-ES')
            pagina = self.contexto.new_page()
            pagina.goto(WEB + '/', wait_until='networkidle', timeout=120_000)  # comprobaciones JS y cookies
            pagina.close()
        for intento in range(4):
            self._esperar()
            r = self.contexto.request.get(url, params=params, timeout=180_000, headers={'Referer': WEB + '/'})
            if r.status == 404:
                return None
            if r.ok:
                try:
                    return r.json()
                except ValueError:
                    pass
            print(f'  Navegador: HTTP {r.status}; se reintenta en {20 * (intento + 1)} s')
            time.sleep(20 * (intento + 1))
        raise RuntimeError(f'No se pudo descargar {url} ni con navegador')

    def cerrar(self):
        if self.pw:
            self.pw.stop()


def nadadores_pais(cliente: Cliente) -> list[dict]:
    """Nadadores del país. Los históricos sin tiempos (solo medallero, source "hira") se descartan."""
    datos = cliente.json(URL_PAIS.format(pais=PAIS))
    lista = (datos or {}).get('roster')
    if not lista:
        raise RuntimeError('La web no devuelve la lista de nadadores españoles (¿ha cambiado la API?)')
    return [n for n in lista if n.get('last_swim_date')]


def historial(cliente: Cliente, id_: int, desde: str = '') -> list[dict]:
    """Marcas del nadador, de la más reciente a la más antigua. Con `desde`, deja de pedir páginas
    en cuanto llega a fechas anteriores."""
    marcas, offset = [], 0
    while True:
        d = cliente.json(URL_NADADOR.format(id=id_), {'log_limit': PAGINA, 'log_offset': offset})
        log = (d or {}).get('swim_log') or {}
        pagina = log.get('results') or []
        marcas += pagina
        offset += len(pagina)
        if not pagina or offset >= int(log.get('total') or 0):
            return marcas
        if desde and min(m.get('swim_date') or '9' for m in pagina) < desde:
            return marcas


def historial_cache(cliente: Cliente, cache: Path, nadador: dict, refrescar: bool) -> tuple[list[dict], bool]:
    """Historial completo. Se reutiliza el de la caché si el nadador no ha nadado desde que se guardó."""
    archivo = cache / f"nadador_{nadador['sdms_id']}.json"
    if archivo.exists() and not refrescar:
        try:
            guardado = json.loads(archivo.read_text(encoding='utf-8'))
            if guardado.get('last_swim_date') == nadador.get('last_swim_date'):
                return guardado['marcas'], True
        except (ValueError, KeyError):
            pass
    marcas = historial(cliente, nadador['sdms_id'])
    cache.mkdir(parents=True, exist_ok=True)
    tmp = archivo.with_suffix('.tmp')
    tmp.write_text(json.dumps({'last_swim_date': nadador.get('last_swim_date'), 'marcas': marcas},
                              ensure_ascii=False), encoding='utf-8')
    tmp.replace(archivo)
    return marcas, False


# ---------------------------------------------------------------- conversión

def tiempo_ms(valor: str) -> int | None:
    m = re.fullmatch(r'(?:(?:(\d+):)?(\d+):)?(\d{1,2})[.,](\d{1,3})', (valor or '').strip())
    if not m:
        return None
    h, mi, s, frac = m.groups()
    return ((int(h or 0) * 60 + int(mi or 0)) * 60 + int(s)) * 1000 + int((frac + '00')[:3])


def tiempo_texto(ms: int) -> str:
    """Mismo formato que B-Swim: "28.66", "4:37.64"."""
    cs = round(ms / 10)
    mi, resto = divmod(cs, 6000)
    s, c = divmod(resto, 100)
    return f'{mi}:{s:02d}.{c:02d}' if mi else f'{s}.{c:02d}'


def nombre_myps(n: dict) -> str:
    return f"{(n.get('given_name') or '').strip()}, {(n.get('family_name') or '').strip().upper()}".strip(', ')


def convertir(m: dict, n: dict) -> tuple[dict | None, str]:
    """Marca de MyParaSwim -> resultado de tiempos.json. Devuelve (fila, motivo si se descarta)."""
    estilo = ESTILOS.get(m.get('stroke'))
    piscina = CURSOS.get(m.get('course'))
    if not estilo or not piscina or not m.get('distance_m'):
        return None, f"prueba no reconocida: {m.get('distance_m')} {m.get('stroke')} {m.get('course')}"
    ms = tiempo_ms(m.get('time_raw') or '')
    if not ms and m.get('time_seconds'):
        ms = round(float(m['time_seconds']) * 1000)
    if not ms:
        return None, f"tiempo no válido: {m.get('time_raw')}"
    fecha = (m.get('swim_date') or '')[:10]
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', fecha):
        return None, 'sin fecha'
    clase = (m.get('classification') or '').upper().replace(' ', '')
    sexo = 'F' if n.get('gender') in ('W', 'F') else 'M'
    distancia = str(m['distance_m'])
    competicion = m.get('canonical_meet_name') or m.get('meet_name') or m.get('city') or 'Competición no indicada'
    fila = {
        'competicion': competicion,
        'sede': m.get('city') or '',
        'fecha_prueba': fecha,
        'prueba': f"{'Masc.' if sexo == 'M' else 'Fem.'}, {distancia}m {estilo.capitalize()} (MyParaSwim)",
        'sexo': sexo,
        'distancia': distancia,
        'estilo': estilo,
        'relevo': 'no',
        'nombre': nombre_myps(n),
        'clase': clase if re.fullmatch(r'S[BM]?\d{1,2}', clase) else '',
        'anio_nacimiento': str(n.get('birth_year') or '')[-2:],
        'tiempo': tiempo_texto(ms),
        'tiempo_ms': ms,
        'estado': 'OK',
        'piscina_m': piscina,
        'fuente': FUENTE,
        'wps_id': str(n['sdms_id']),  # el id de SDMS: el mismo que guarda wps.py
        'myps_tipo': m.get('source') or '',  # international (resultados oficiales) o live (resultados en directo)
    }
    return {k: v for k, v in fila.items() if v not in ('', None)}, ''


# ---------------------------------------------------------------- identidad y duplicados (mismo criterio que wps.py)

def normalizar(s: str) -> str:
    s = unicodedata.normalize('NFD', str(s))
    return ''.join(c for c in s if not unicodedata.category(c).startswith('M')).lower().strip()


def palabras(nombre: str) -> frozenset[str]:
    return frozenset(p for p in re.split(r'[^a-z0-9]+', normalizar(nombre)) if p)


def anio2(r: dict) -> str:
    return str(r.get('anio_nacimiento') or '')[-2:]


def compatibles(a: str, b: str) -> bool:
    return not a or not b or a == b


def mismo_nadador(pa: frozenset, pb: frozenset, flexible: bool) -> bool:
    """Mismo nombre aunque falte un apellido o un segundo nombre (p. ej. "Miguel Luque" / "Miguel Luque Ávila").
    `flexible` (cuando ya coinciden tiempo y fecha): basta con dos palabras en común."""
    if not pa or not pb:
        return False
    if pa == pb or (len(pa) >= 2 and len(pb) >= 2 and (pa <= pb or pb <= pa)):
        return True
    return flexible and len(pa & pb) >= 2


def dias_entre(a: str, b: str) -> int | None:
    try:
        return abs((date.fromisoformat(a[:10]) - date.fromisoformat(b[:10])).days)
    except ValueError:
        return None


class Base:
    """Lo que ya hay en tiempos.json, indexado para buscar duplicados y nombres."""

    def __init__(self, resultados: list[dict]):
        self.por_tiempo = defaultdict(list)
        self.nombres = defaultdict(Counter)  # clave (palabras, año) -> formas del nombre (solo B-Swim)
        self.sexos = defaultdict(set)
        self.por_id = {}                     # wps_id (id de SDMS) -> nombre ya usado por wps.py o por este scraper
        for r in resultados:
            self.anadir(r)

    def anadir(self, r: dict):
        if r.get('relevo') == 'sí' or not r.get('nombre'):
            return
        p, a = palabras(r['nombre']), anio2(r)
        if not r.get('fuente'):  # B-Swim
            self.nombres[(p, a)][r['nombre']] += 1
            if r.get('sexo'):
                self.sexos[(p, a)].add(r['sexo'])
        if r.get('wps_id'):
            # El nombre que ya usa WPS manda (wps.py lo empareja con B-Swim); si no, el primero visto.
            if r.get('fuente') == 'wps' or r['wps_id'] not in self.por_id:
                self.por_id[r['wps_id']] = r['nombre']
        if r.get('tiempo_ms') and str(r.get('estado', 'OK')).upper() == 'OK':
            self.por_tiempo[int(r['tiempo_ms'])].append((p, a, r.get('fecha_prueba', ''), r))

    def nombre_para(self, fila: dict) -> tuple[str, str]:
        """Nombre con el que ya aparece el nadador en la web, para que no salga dos veces.
        Primero por id de SDMS (el mismo que usa WPS); si no, por nombre, con el criterio de wps.py.
        Devuelve (nombre, cómo se ha emparejado: 'id', 'nombre' o '')."""
        if fila.get('wps_id') in self.por_id:
            return self.por_id[fila['wps_id']], 'id'
        p, a = palabras(fila['nombre']), anio2(fila)
        candidatos = [k for k in self.nombres
                      if compatibles(k[1], a) and mismo_nadador(k[0], p, flexible=False)
                      and (not self.sexos[k] or fila['sexo'] in self.sexos[k])]
        exactos = [k for k in candidatos if k[0] == p]
        elegidos = exactos or candidatos
        if len({k[0] for k in elegidos}) != 1:
            return fila['nombre'], ''
        formas = Counter()
        for k in elegidos:
            formas.update(self.nombres[k])
        tildes = lambda t: sum(1 for c in unicodedata.normalize('NFD', t) if unicodedata.category(c) == 'Mn')
        return max(formas, key=lambda f: (formas[f], tildes(f), f)), 'nombre'

    def duplicado(self, fila: dict) -> dict | None:
        """Una entrada del mismo nadador, con el mismo tiempo y una fecha a ±2 días."""
        p, a = palabras(fila['nombre']), anio2(fila)
        for pe, ae, fecha, r in self.por_tiempo.get(fila['tiempo_ms'], []):
            dias = dias_entre(fecha, fila['fecha_prueba'])
            if dias is None or dias > MARGEN_DIAS or not compatibles(ae, a):
                continue
            if (fila.get('wps_id') and r.get('wps_id') == fila['wps_id']) or mismo_nadador(pe, p, flexible=True):
                return r
        return None


# ---------------------------------------------------------------- tiempos.json (mismo formato que salida.js y wps.py)

def leer_datos(ruta: Path) -> dict:
    if not ruta.exists():
        return {'resumen': {}, 'competiciones': [], 'resultados': []}
    try:
        datos = json.loads(ruta.read_text(encoding='utf-8'))
    except json.JSONDecodeError as e:
        raise SystemExit(f'{ruta} existe pero no es un JSON válido ({e}). No se toca.')
    if not isinstance(datos.get('competiciones'), list) or not isinstance(datos.get('resultados'), list):
        raise SystemExit(f'{ruta} no tiene el formato esperado (faltan "competiciones" o "resultados"). No se toca.')
    return datos


def resumen(datos: dict) -> dict:
    comps, res = datos['competiciones'], datos['resultados']
    nadadores, estados = set(), Counter()
    for r in res:
        estados[r.get('estado')] += 1
        if r.get('relevo') != 'sí' and r.get('nombre'):
            nadadores.add(f"{normalizar(r['nombre'])}|{anio2(r)}")
    fechas = sorted(c['fecha'] for c in comps if c.get('fecha'))
    previo = datos.get('resumen') or {}
    ahora = datetime.now(timezone.utc).isoformat(timespec='milliseconds').replace('+00:00', 'Z')
    return {
        'generado': ahora,
        'competiciones': len(comps),
        'incompletas': sum(1 for c in comps if c.get('completa') is False),
        'nadadores': len(nadadores),
        'resultados': len(res),
        'fechas': {'desde': fechas[0] if fechas else None, 'hasta': fechas[-1] if fechas else None},
        'por_estado': dict(estados),
        'incidencias': previo.get('incidencias', 0),
    }


def guardar(ruta: Path, datos: dict):
    """Un elemento por línea y escritura atómica."""
    datos['resumen'] = resumen(datos)
    linea = lambda x: json.dumps(x, ensure_ascii=False, separators=(',', ':'))
    texto = ('{\n"resumen": ' + json.dumps(datos['resumen'], ensure_ascii=False, indent=2)
             + ',\n"competiciones": [\n' + ',\n'.join(map(linea, datos['competiciones']))
             + '\n],\n"resultados": [\n' + ',\n'.join(map(linea, datos['resultados'])) + '\n]\n}\n')
    tmp = ruta.with_name(ruta.name + '.tmp')
    tmp.write_text(texto, encoding='utf-8')
    tmp.replace(ruta)


# ---------------------------------------------------------------- programa

def argumentos():
    p = argparse.ArgumentParser(description='Añade a tiempos.json los tiempos de nadadores españoles de MyParaSwim.')
    modo = p.add_mutually_exclusive_group()
    modo.add_argument('--update', action='store_true',
                      help='tiempos del año en curso (es lo que se hace si no se indica modo): añade los nuevos; '
                           'los que ya están no se tocan y no se borra nada')
    modo.add_argument('--historico', action='store_true', help='todos los tiempos de todos los nadadores')
    modo.add_argument('--anios', nargs='+', type=int, metavar='AÑO', help='solo tiempos de estos años (p. ej. --anios 2024 2025)')
    p.add_argument('--nadador', nargs='+', type=int, metavar='ID', help='solo estos nadadores (id de MyParaSwim/SDMS)')
    p.add_argument('--sin-live', action='store_true', help='descartar los resultados "live" (en directo, no oficiales)')
    p.add_argument('--datos', default=os.environ.get('DATOS') or str(DATOS_DEFECTO), help='tiempos.json (o variable DATOS)')
    p.add_argument('--salida', default=str(RAIZ / 'salida'), help='carpeta del informe (por defecto salida/)')
    p.add_argument('--cache', default=str(RAIZ / 'cache'), help='carpeta de los historiales descargados (por defecto cache/)')
    p.add_argument('--refrescar', action='store_true', help='descargar de nuevo aunque el historial esté en caché')
    p.add_argument('--pausa', type=float, default=3.0, help='segundos mínimos entre peticiones (por defecto 3)')
    p.add_argument('--navegador', action='store_true', help='descargar siempre con Playwright (navegador real)')
    p.add_argument('--simular', action='store_true', help='no escribir tiempos.json: solo el informe')
    return p.parse_args()


def main():
    op = argumentos()
    ruta = Path(op.datos).resolve()
    datos = leer_datos(ruta)
    base = Base(datos['resultados'])
    alias = Alias(ruta)
    print(f'Datos: {ruta} ({len(datos["resultados"])} resultados)')

    actual = date.today().year
    if op.anios:
        anios = set(op.anios)
        desde = f'{min(anios)}-01-01'
        print(f'Años: {", ".join(map(str, sorted(anios)))}')
    elif op.historico:
        anios, desde = None, ''
        print('Histórico: todos los tiempos')
    else:  # --update
        anios, desde = {actual}, f'{actual}-01-01'
        print(f'Actualización: tiempos de {actual} (se descargan de nuevo; solo se añaden los que no estén)')

    cliente = Cliente(op.pausa, op.navegador)
    informe, totales = [], Counter()
    pendientes = 0  # tiempos añadidos y aún no guardados
    try:
        nadadores = nadadores_pais(cliente)
        if op.nadador:
            nadadores = [n for n in nadadores if n['sdms_id'] in set(op.nadador)]
        if desde:
            nadadores = [n for n in nadadores if n['last_swim_date'] >= desde]
        nadadores.sort(key=lambda n: (n.get('family_name') or '', n.get('given_name') or ''))
        print(f'Nadadores españoles a leer: {len(nadadores)}')

        for i, n in enumerate(nadadores, 1):
            etiqueta = f"[{i}/{len(nadadores)}] {n.get('given_name')} {n.get('family_name')} ({n['sdms_id']})"
            try:
                if op.historico:
                    marcas, de_cache = historial_cache(cliente, Path(op.cache), n, op.refrescar)
                else:
                    marcas, de_cache = historial(cliente, n['sdms_id'], desde), False
            except RuntimeError as e:
                print(f'{etiqueta}: ERROR {e}')
                informe.append({'nadador_id': n['sdms_id'], 'nombre_myps': nombre_myps(n), 'accion': 'error', 'detalle': str(e)})
                totales['errores'] += 1
                continue
            if anios:
                marcas = [m for m in marcas if (m.get('swim_date') or '')[:4].isdigit() and int(m['swim_date'][:4]) in anios]
            if op.sin_live:
                marcas = [m for m in marcas if m.get('source') != 'live']

            nuevas = 0
            for m in sorted(marcas, key=lambda x: (x.get('swim_date') or '', x.get('distance_m') or 0, x.get('stroke') or '')):
                f, motivo = convertir(m, n)
                base_inf = {'nadador_id': n['sdms_id'], 'nombre_myps': nombre_myps(n), 'tipo': m.get('source', ''),
                            'fecha': m.get('swim_date', ''), 'tiempo': m.get('time_raw', ''),
                            'competicion': m.get('canonical_meet_name') or m.get('meet_name') or m.get('city') or ''}
                if not f:
                    totales['descartados'] += 1
                    informe.append({**base_inf, 'accion': 'descartado', 'detalle': motivo})
                    continue
                original = f['nombre']
                alias.aplicar(f)  # duplicados ya fusionados en la web
                f['competicion'] = alias.ref_competicion(f['competicion'])
                f['nombre'], como = base.nombre_para(f)
                fila_inf = {**base_inf, 'nombre': f['nombre'], 'prueba': f"{f['distancia']}m {f['estilo']}",
                            'clase': f.get('clase', ''), 'piscina': f['piscina_m'], 'tiempo': f['tiempo']}
                previa = base.duplicado(f)
                if previa:
                    totales['duplicados'] += 1
                    origen = {'wps': 'ranking WPS', FUENTE: 'MyParaSwim'}.get(previa.get('fuente'), 'B-Swim')
                    informe.append({**fila_inf, 'accion': 'ya estaba',
                                    'detalle': f"{previa.get('nombre')} · {previa.get('fecha_prueba')} · "
                                               f"{previa.get('competicion', '')} ({origen})"})
                    continue
                datos['resultados'].append(f)
                base.anadir(f)
                nuevas += 1
                informe.append({**fila_inf, 'accion': 'añadido',
                                'detalle': '' if como else f'nadador sin emparejar: revisar el nombre ({original})'})
            totales['leidos'] += len(marcas)
            totales['nuevos'] += nuevas
            pendientes += nuevas
            print(f"{etiqueta}: {len(marcas)} tiempos, {nuevas} nuevos{' (caché)' if de_cache else ''}")
            if pendientes >= 200 and not op.simular:  # guardado periódico: una interrupción no pierde lo leído
                guardar(ruta, datos)
                pendientes = 0
    except KeyboardInterrupt:
        print('\nInterrumpido: se guarda lo leído hasta ahora.')
    finally:
        cliente.cerrar()
        if pendientes and not op.simular:
            guardar(ruta, datos)
        Path(op.salida).mkdir(parents=True, exist_ok=True)
        archivo = Path(op.salida) / 'myps_informe.csv'
        campos = ['nadador_id', 'accion', 'nombre_myps', 'nombre', 'prueba', 'clase', 'piscina', 'tiempo', 'fecha',
                  'competicion', 'tipo', 'detalle']
        with archivo.open('w', newline='', encoding='utf-8') as fh:
            w = csv.DictWriter(fh, fieldnames=campos, delimiter=';')
            w.writeheader()
            w.writerows(informe)
        sin_emparejar = len({x['nadador_id'] for x in informe if x.get('detalle', '').startswith('nadador sin emparejar')})
        print(f"\nLeídos: {totales['leidos']} · añadidos: {totales['nuevos']} · ya estaban: {totales['duplicados']}"
              f" · descartados: {totales['descartados']} · errores: {totales['errores']}"
              f" · nadadores sin emparejar: {sin_emparejar}")
        print(alias.informe())
        print(f'Informe: {archivo}' + (' (simulación: tiempos.json no se ha tocado)' if op.simular else ''))
    if totales['errores']:
        sys.exit(3)


if __name__ == '__main__':
    main()
