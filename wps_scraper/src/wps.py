#!/usr/bin/env python3
"""Scraper de los rankings oficiales de World Para Swimming (IPC SDMS).

Lee los rankings (todas las pruebas y clases, piscina de 50 y de 25) y añade a tiempos.json
los tiempos individuales de los nadadores españoles (NPC = ESP).

- --update (también sin opciones): solo el ranking del año en curso, descargado siempre de nuevo.
  Solo añade los tiempos que no estén; no borra ni modifica ninguna entrada existente.
- --historico: todos los años desde el actual hasta el primer ranking publicado.
- No se añade un tiempo si ya hay en tiempos.json una entrada del mismo nadador, con el mismo
  tiempo y una fecha a ±2 días (venga de B-Swim o de una ejecución anterior).
- No se crean competiciones: el campo `competicion` lleva solo el lugar (p. ej. "Funchal").

Fuente: la exportación XML del formulario de https://www.ipc-services.org/sdms/web/rankings/swm,
una sola descarga por año y piscina. Se usa `requests` con pausas, reintentos y caché; si la web
bloquea las peticiones directas, se repite con un navegador real (Playwright), si está instalado.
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
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from datetime import date, datetime, timezone
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
DATOS_DEFECTO = RAIZ.parent / 'spanish-paraswimming' / 'datos' / 'tiempos.json'
# Alias de la web (fusiones de duplicados): módulo compartido por los tres scrapers.
sys.path.insert(0, str(RAIZ.parent / 'comun'))
from alias import Alias  # noqa: E402

WEB = 'https://www.ipc-services.org/sdms/web'
PORTADA = f'{WEB}/rankings/swm'
URL_LISTAS = WEB + '/list-rankings/SWM?id={tipo}&prompt='
URL_XML = WEB + '/rankings/swm/xml/type/{tipo}/list/{lista}/course/{curso}'
CURSOS = {'lc': '50', 'sc': '25'}  # long course / short course -> metros de piscina
NPC = 'ESP'
MARGEN_DIAS = 2

ESTILOS = {'FR': 'libre', 'BA': 'espalda', 'BR': 'braza', 'BF': 'mariposa', 'IM': 'estilos'}
UA = ('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) '
      'Chrome/131.0.0.0 Safari/537.36')


class Bloqueado(Exception):
    """La web ha rechazado la petición directa (403, captcha, página en lugar de XML...)."""


# ---------------------------------------------------------------- descarga

class Cliente:
    """Descargas con pausas entre peticiones, reintentos y, si hace falta, un navegador real."""

    def __init__(self, pausa: float, navegador: bool):
        import requests
        self.requests = requests
        self.pausa = pausa
        self.usar_navegador = navegador
        self.sesion = requests.Session()
        self.sesion.headers.update({
            'User-Agent': UA,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
            'Referer': PORTADA,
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

    def get(self, url: str, xml: bool) -> bytes:
        if not self.usar_navegador:
            try:
                return self._get_requests(url, xml)
            except Bloqueado as e:
                print(f'  La web bloquea las peticiones directas ({e}); se prueba con navegador.')
                self.usar_navegador = True
        return self._get_navegador(url, xml)

    def _get_requests(self, url: str, xml: bool) -> bytes:
        if not self.portada_visitada:  # como un visitante: primero la página del formulario (cookies)
            self._esperar()
            try:
                self.sesion.get(PORTADA, timeout=60)
            except self.requests.RequestException:
                pass
            self.portada_visitada = True
        espera = [5, 15, 45, 90]
        for intento in range(len(espera) + 1):
            self._esperar()
            try:
                r = self.sesion.get(url, timeout=180)
            except self.requests.RequestException as e:
                motivo = str(e)
            else:
                if r.status_code == 200:
                    if xml and not r.content.lstrip().startswith(b'<?xml'):
                        raise Bloqueado('la respuesta no es XML')
                    return r.content
                if r.status_code in (401, 403):
                    raise Bloqueado(f'HTTP {r.status_code}')
                if r.status_code not in (429, 500, 502, 503, 504):
                    raise RuntimeError(f'HTTP {r.status_code} en {url}')
                motivo = f'HTTP {r.status_code}'
                if r.headers.get('Retry-After', '').isdigit():
                    espera[min(intento, len(espera) - 1)] = int(r.headers['Retry-After'])
            if intento == len(espera):
                raise RuntimeError(f'{motivo} en {url} (tras {intento + 1} intentos)')
            print(f'  {motivo}: se reintenta en {espera[intento]} s')
            time.sleep(espera[intento])
        raise AssertionError

    def _get_navegador(self, url: str, xml: bool) -> bytes:
        if self.contexto is None:
            try:
                from playwright.sync_api import sync_playwright
            except ImportError:
                raise SystemExit('Hace falta Playwright: pip install playwright && playwright install chromium')
            self.pw = sync_playwright().start()
            navegador = self.pw.chromium.launch(headless=True)
            self.contexto = navegador.new_context(user_agent=UA, locale='es-ES')
            pagina = self.contexto.new_page()
            pagina.goto(PORTADA, wait_until='networkidle', timeout=120_000)  # resuelve comprobaciones JS y cookies
            pagina.close()
        for intento in range(4):
            self._esperar()
            r = self.contexto.request.get(url, timeout=300_000, headers={'Referer': PORTADA})
            cuerpo = r.body()
            if r.ok and (not xml or cuerpo.lstrip().startswith(b'<?xml')):
                return cuerpo
            print(f'  Navegador: HTTP {r.status}; se reintenta en {20 * (intento + 1)} s')
            time.sleep(20 * (intento + 1))
        raise RuntimeError(f'No se pudo descargar {url} ni con navegador')

    def cerrar(self):
        if self.pw:
            self.pw.stop()


def listas_ranking(cliente: Cliente, tipo: str) -> list[tuple[int, str]]:
    """[(año, id de la lista)] de los rankings publicados, del más reciente al más antiguo."""
    html = cliente.get(URL_LISTAS.format(tipo=tipo), xml=False).decode('utf-8', 'replace')
    listas = [(int(a), i) for i, a in re.findall(r'<option value="(\d+)"[^>]*>\s*(\d{4})\s*</option>', html)]
    if not listas:
        raise RuntimeError('No se encontró ningún ranking en la web (¿ha cambiado el formulario?)')
    return sorted(listas, reverse=True)


def descargar_xml(cliente: Cliente, cache: Path, tipo: str, anio: int, lista: str, curso: str,
                  actual: int, refrescar: bool) -> bytes:
    """Los rankings de años cerrados no cambian: se guardan en caché. El del año en curso se descarga siempre."""
    archivo = cache / f'{tipo}_{anio}_{lista}_{curso}.xml'
    if archivo.exists() and anio < actual and not refrescar:
        return archivo.read_bytes()
    datos = cliente.get(URL_XML.format(tipo=tipo, lista=lista, curso=curso), xml=True)
    cache.mkdir(parents=True, exist_ok=True)
    tmp = archivo.with_suffix('.tmp')
    tmp.write_bytes(datos)
    tmp.replace(archivo)
    return datos


# ---------------------------------------------------------------- lectura del XML

def tiempo_ms(valor: str) -> int | None:
    m = re.fullmatch(r'(?:(?:(\d+):)?(\d+):)?(\d{1,2})[.,](\d{1,3})', valor.strip())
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


def limpiar_lugar(lugar: str, pais: str) -> str:
    """"Murcia, Spain" -> "Murcia" (algunos rankings antiguos añaden el país al lugar)."""
    lugar = re.sub(r'\s+', ' ', lugar or '').strip()
    partes = [p.strip() for p in lugar.split(',')]
    if len(partes) > 1 and normalizar(partes[-1]) in {normalizar(pais), 'spain', 'espana'}:
        lugar = ', '.join(partes[:-1])
    return lugar


def leer_ranking(xml: bytes, piscina: str) -> list[dict]:
    """Tiempos individuales de nadadores españoles. Los relevos se descartan."""
    raiz = ET.fromstring(xml)
    filas = []
    for rk in raiz.iter('Rankings'):
        # Código: SWM + sexo (M/W) + S si es piscina corta + prueba ("50MFR---", "4X100MFR"...) + clase...
        m = re.match(r'SWM([MW])S?(\d+)M(FR|BA|BR|BF|IM)', rk.get('Code', ''))
        if not m:
            continue  # relevos (4X...) u otros
        sexo_prueba, distancia, estilo = m.group(1), m.group(2), ESTILOS[m.group(3)]
        info = rk.find('ExtendedInfos')
        clase = next((e.get('Value') for e in (info if info is not None else [])
                      if e.get('Type') == 'CLASSES' and e.get('Code') == 'LABEL'), '')
        if not re.fullmatch(r'S[BM]?\d{1,2}', clase or ''):
            continue
        for r in rk.findall('Ranking'):
            comp = r.find('Competitor')
            if comp is None or comp.get('Type') != 'A':
                continue
            d = comp.find('Composition/Athlete/Description')
            if d is None or (comp.get('Organisation') or d.get('Organisation')) != NPC:
                continue
            ms = tiempo_ms(r.get('Value', ''))
            if not ms or r.get('ValueType', 'TIME') != 'TIME':
                continue
            pais = (r.find('ExtRank') if r.find('ExtRank') is not None else ET.Element('x')).get('Value', '')
            sexo = 'F' if (d.get('Gender') or sexo_prueba) in ('W', 'F') else 'M'
            nacimiento = (d.get('BirthYear') or '')[-2:]
            fila = {
                'competicion': limpiar_lugar(r.get('Place', ''), pais) or 'Lugar no indicado',
                'fecha_prueba': r.get('Date', ''),
                'prueba': f"{'Masc.' if sexo == 'M' else 'Fem.'}, {distancia}m {estilo.capitalize()} (ranking WPS)",
                'sexo': sexo,
                'distancia': distancia,
                'estilo': estilo,
                'relevo': 'no',
                'nombre': f"{(d.get('GivenName') or '').strip()}, {(d.get('FamilyName') or '').strip().upper()}".strip(', '),
                'clase': clase,
                'anio_nacimiento': nacimiento,
                'tiempo': tiempo_texto(ms),
                'tiempo_ms': ms,
                'estado': 'OK',
                'piscina_m': piscina,
                'fuente': 'wps',
                'wps_id': d.get('IFId') or comp.get('Code') or '',
                'pais_sede': r.get('Country', ''),
            }
            filas.append({k: v for k, v in fila.items() if v not in ('', None)})
    return filas


# ---------------------------------------------------------------- identidad y duplicados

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
        self.nombres = defaultdict(Counter)  # clave (palabras, año) -> formas del nombre
        self.sexos = defaultdict(set)
        self.wps_nombre = {}                 # wps_id -> nombre ya usado en ejecuciones anteriores
        self.wps_nombre_otro = {}            # wps_id -> nombre usado por MyParaSwim
        for r in resultados:
            self.anadir(r)

    def anadir(self, r: dict):
        if r.get('relevo') == 'sí' or not r.get('nombre'):
            return
        p, a = palabras(r['nombre']), anio2(r)
        if not r.get('fuente'):  # B-Swim (WPS y MyParaSwim llevan `fuente`)
            self.nombres[(p, a)][r['nombre']] += 1
            if r.get('sexo'):
                self.sexos[(p, a)].add(r['sexo'])
        if r.get('wps_id'):  # MyParaSwim guarda el mismo id de SDMS; el nombre de WPS tiene prioridad
            if r.get('fuente') == 'wps':
                self.wps_nombre.setdefault(r['wps_id'], r['nombre'])
            else:
                self.wps_nombre_otro.setdefault(r['wps_id'], r['nombre'])
        if r.get('tiempo_ms') and str(r.get('estado', 'OK')).upper() == 'OK':
            self.por_tiempo[int(r['tiempo_ms'])].append((p, a, r.get('fecha_prueba', ''), r))

    def nombre_para(self, fila: dict) -> tuple[str, bool]:
        """Nombre con el que ya aparece el nadador en la web, para que no salga dos veces.
        Solo si el candidato es único (mismas palabras o un nombre que contiene al otro, mismo año y sexo)."""
        for conocidos in (self.wps_nombre, self.wps_nombre_otro):
            if fila.get('wps_id') in conocidos:
                return conocidos[fila['wps_id']], True
        p, a = palabras(fila['nombre']), anio2(fila)
        candidatos = [k for k in self.nombres
                      if compatibles(k[1], a) and mismo_nadador(k[0], p, flexible=False)
                      and (not self.sexos[k] or fila['sexo'] in self.sexos[k])]
        exactos = [k for k in candidatos if k[0] == p]
        elegidos = exactos or candidatos
        if len({k[0] for k in elegidos}) != 1:
            return fila['nombre'], False
        formas = Counter()
        for k in elegidos:
            formas.update(self.nombres[k])
        # El más repetido; a igualdad, el que lleva tildes (como la web).
        tildes = lambda t: sum(1 for c in unicodedata.normalize('NFD', t) if unicodedata.category(c) == 'Mn')
        return max(formas, key=lambda f: (formas[f], tildes(f), f)), True

    def duplicado(self, fila: dict) -> dict | None:
        p, a = palabras(fila['nombre']), anio2(fila)
        for pe, ae, fecha, r in self.por_tiempo.get(fila['tiempo_ms'], []):
            dias = dias_entre(fecha, fila['fecha_prueba'])
            if dias is None or dias > MARGEN_DIAS or not compatibles(ae, a):
                continue
            if (fila.get('wps_id') and r.get('wps_id') == fila['wps_id']) or mismo_nadador(pe, p, flexible=True):
                return r
        return None


# ---------------------------------------------------------------- tiempos.json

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
    """Mismos campos y criterios que el scraper de B-Swim (salida.js)."""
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
    """Mismo formato que salida.js (un elemento por línea) y escritura atómica."""
    linea = lambda x: json.dumps(x, ensure_ascii=False, separators=(',', ':'))
    texto = ('{\n"resumen": ' + json.dumps(datos['resumen'], ensure_ascii=False, indent=2)
             + ',\n"competiciones": [\n' + ',\n'.join(map(linea, datos['competiciones']))
             + '\n],\n"resultados": [\n' + ',\n'.join(map(linea, datos['resultados'])) + '\n]\n}\n')
    tmp = ruta.with_name(ruta.name + '.tmp')
    tmp.write_text(texto, encoding='utf-8')
    tmp.replace(ruta)


# ---------------------------------------------------------------- programa

def argumentos():
    p = argparse.ArgumentParser(description='Añade a tiempos.json los tiempos de nadadores españoles de los rankings de World Para Swimming.')
    modo = p.add_mutually_exclusive_group()
    modo.add_argument('--update', action='store_true',
                      help='actualizar con el ranking del año en curso (es lo que se hace si no se indica modo): '
                           'añade los tiempos nuevos; los que ya están no se tocan y no se borra nada')
    modo.add_argument('--historico', action='store_true', help='todos los rankings, desde el año actual hasta el primero publicado')
    modo.add_argument('--anios', nargs='+', type=int, metavar='AÑO', help='solo estos años (p. ej. --anios 2024 2025)')
    p.add_argument('--piscina', choices=['25', '50', 'ambas'], default='ambas', help='por defecto, ambas')
    p.add_argument('--tipo', default='world', help='tipo de ranking de SDMS (por defecto world: Official World Rankings)')
    p.add_argument('--datos', default=os.environ.get('DATOS') or str(DATOS_DEFECTO), help='tiempos.json (o variable DATOS)')
    p.add_argument('--salida', default=str(RAIZ / 'salida'), help='carpeta del informe (por defecto salida/)')
    p.add_argument('--cache', default=str(RAIZ / 'cache'), help='carpeta de los XML descargados (por defecto cache/)')
    p.add_argument('--refrescar', action='store_true', help='descargar de nuevo aunque el XML esté en caché')
    p.add_argument('--pausa', type=float, default=4.0, help='segundos mínimos entre peticiones (por defecto 4)')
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

    cliente = Cliente(op.pausa, op.navegador)
    informe, totales = [], Counter()
    try:
        listas = listas_ranking(cliente, op.tipo)
        actual = date.today().year
        if op.anios:
            listas = [x for x in listas if x[0] in op.anios]
        elif op.historico:
            listas = [x for x in listas if x[0] <= actual]
        else:  # --update
            listas = [x for x in listas if x[0] == actual]
            if not listas:
                raise SystemExit(f'Aún no hay ranking publicado de {actual}.')
            print(f'Actualización: ranking {actual} (se descarga de nuevo; solo se añaden tiempos que no estén)')
        if not listas:
            raise SystemExit('No hay rankings para los años pedidos.')
        cursos = [c for c, m in CURSOS.items() if op.piscina in ('ambas', m)]
        print(f'Rankings a leer: {", ".join(str(a) for a, _ in listas)} · piscina {" y ".join(CURSOS[c] for c in cursos)} m')

        for anio, lista in listas:
            for curso in cursos:
                etiqueta = f'{anio} piscina {CURSOS[curso]} m'
                try:
                    xml = descargar_xml(cliente, Path(op.cache), op.tipo, anio, lista, curso, actual, op.refrescar)
                    filas = leer_ranking(xml, CURSOS[curso])
                except (RuntimeError, ET.ParseError) as e:
                    print(f'{etiqueta}: ERROR {e}')
                    informe.append({'ranking': etiqueta, 'accion': 'error', 'detalle': str(e)})
                    totales['errores'] += 1
                    continue
                nuevas = 0
                for f in sorted(filas, key=lambda x: (x['fecha_prueba'], x['nombre'])):
                    original = f['nombre']
                    alias.aplicar(f)  # duplicados ya fusionados en la web
                    f['competicion'] = alias.ref_competicion(f['competicion'])
                    f['nombre'], emparejado = base.nombre_para(f)
                    previa = base.duplicado(f)
                    fila_inf = {'ranking': etiqueta, 'nombre_wps': original, 'nombre': f['nombre'],
                                'prueba': f"{f['distancia']}m {f['estilo']}", 'clase': f['clase'],
                                'tiempo': f['tiempo'], 'fecha': f['fecha_prueba'], 'lugar': f['competicion']}
                    if previa:
                        totales['duplicados'] += 1
                        origen = 'ranking WPS' if previa.get('fuente') == 'wps' else previa.get('competicion', '')
                        informe.append({**fila_inf, 'accion': 'ya estaba',
                                        'detalle': f"{previa.get('nombre')} · {previa.get('fecha_prueba')} · {origen}"})
                        continue
                    datos['resultados'].append(f)
                    base.anadir(f)
                    nuevas += 1
                    informe.append({**fila_inf, 'accion': 'añadido',
                                    'detalle': '' if emparejado else 'nadador nuevo o sin emparejar: revisar el nombre'})
                totales['leidos'] += len(filas)
                totales['nuevos'] += nuevas
                print(f'{etiqueta}: {len(filas)} tiempos de españoles, {nuevas} nuevos')
                if nuevas and not op.simular:  # se guarda tras cada ranking: una interrupción no pierde lo leído
                    datos['resumen'] = resumen(datos)
                    guardar(ruta, datos)
    except KeyboardInterrupt:
        print('\nInterrumpido: lo guardado hasta ahora se conserva.')
    finally:
        cliente.cerrar()
        Path(op.salida).mkdir(parents=True, exist_ok=True)
        archivo = Path(op.salida) / 'wps_informe.csv'
        campos = ['ranking', 'accion', 'nombre_wps', 'nombre', 'prueba', 'clase', 'tiempo', 'fecha', 'lugar', 'detalle']
        with archivo.open('w', newline='', encoding='utf-8') as fh:
            w = csv.DictWriter(fh, fieldnames=campos, delimiter=';')
            w.writeheader()
            w.writerows(informe)
        sin_emparejar = len({x['nombre'] for x in informe if x.get('detalle', '').startswith('nadador nuevo')})
        print(f"\nLeídos: {totales['leidos']} · añadidos: {totales['nuevos']} · ya estaban: {totales['duplicados']}"
              f" · errores: {totales['errores']} · nadadores sin emparejar con B-Swim: {sin_emparejar}")
        print(alias.informe())
        print(f'Informe: {archivo}' + (' (simulación: tiempos.json no se ha tocado)' if op.simular else ''))
    if totales['errores']:
        sys.exit(3)


if __name__ == '__main__':
    main()
