#!/usr/bin/env python3
"""Scraper de B-Swim (https://www.b-swim.com/resultados/): lee los PDF de resultados de Splash Meet Manager y amplía
resultados.tsv (traducción a Python del scraper en JavaScript, con dos cambios):

- Modos: --historico recorre todo el índice de resultados y procesa todas las competiciones que falten, aunque las
  primeras ya estén guardadas. --update (también sin opciones) recorre el índice desde el principio (lo más reciente)
  y se detiene en cuanto encuentra seguidas varias competiciones que ya están en resultados.tsv (--parar-tras, 3).
- Duplicados: antes de añadir un tiempo se comprueba si ya hay en resultados.tsv una entrada del mismo nadador, con el
  mismo tiempo y con una fecha a ±2 días (de WPS, de MyParaSwim o de otra competición de B-Swim). Si la hay, no se
  añade; queda en salida/duplicados.csv.
"""
from __future__ import annotations

import argparse
import hashlib
import os
import re
import signal
import sys
from contextlib import contextmanager
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from descarga import Cliente, clave_url, competicion_desde_url, descubrir  # noqa: E402
from lector import analizar, lineas_de_pdf  # noqa: E402
from salida import (clave_resultado, construir, guardar_datos, leer_previo, misma_competicion, origen,  # noqa: E402
                    vacio)

# Alias de la web (fusiones de duplicados): módulo compartido por los tres scrapers.
sys.path.insert(0, str(Path(__file__).resolve().parent.parent.parent / 'comun'))
from alias import Alias  # noqa: E402

RAIZ = Path(__file__).resolve().parent.parent
DATOS_DEFECTO = RAIZ.parent / 'spanish-paraswimming' / 'datos' / 'resultados.tsv'
INDICE = 'https://www.b-swim.com/resultados/'


def argumentos():
    p = argparse.ArgumentParser(description='Lee los PDF de resultados de B-Swim y amplía resultados.tsv.')
    modo = p.add_mutually_exclusive_group()
    modo.add_argument('--update', action='store_true',
                      help='actualización (es lo que se hace si no se indica modo): recorre el índice desde lo más '
                           'reciente y se detiene al encontrar seguidas varias competiciones ya guardadas')
    modo.add_argument('--historico', action='store_true',
                      help='recorre todo el índice y procesa todas las competiciones que falten')
    modo.add_argument('--url', nargs='+', metavar='DIRECCIÓN', help='una competición (index.html) o un PDF concreto')
    modo.add_argument('--carpeta', help='analiza PDF ya descargados, sin conectarse a internet')
    p.add_argument('--parar-tras', type=int, default=3, metavar='N',
                   help='--update: se detiene tras N competiciones seguidas ya guardadas (por defecto 3)')
    p.add_argument('--max', type=int, help='procesa como mucho N competiciones pendientes (para probar)')
    p.add_argument('--indice', default=INDICE, help=f'índice de resultados (por defecto {INDICE})')
    p.add_argument('--datos', default=os.environ.get('DATOS') or str(DATOS_DEFECTO), help='resultados.tsv (o variable DATOS)')
    p.add_argument('--salida', default=str(RAIZ / 'salida'), help='carpeta de informes (por defecto salida/)')
    p.add_argument('--cache', default=str(RAIZ / 'cache'), help='carpeta de los PDF descargados (por defecto cache/)')
    p.add_argument('--pausa', type=float, default=1.0, help='segundos mínimos entre peticiones (por defecto 1)')
    p.add_argument('--refrescar', action='store_true', help='vuelve a descargar los PDF guardados en caché')
    p.add_argument('--desde-cero', action='store_true',
                   help='ignora lo de B-Swim en resultados.tsv y lo rehace (conserva los tiempos de WPS y MyParaSwim)')
    p.add_argument('--simular', action='store_true', help='no escribe resultados.tsv: solo los informes')
    return p.parse_args()


def huella(datos: bytes) -> str:
    """Huella del contenido de un PDF: identifica el documento aunque cambie de nombre."""
    return hashlib.sha1(datos).hexdigest()


def celda(v) -> str:
    """incidencias.csv: separador ";" y BOM para que Excel en español lo abra bien; se neutralizan las fórmulas."""
    s = '' if v is None else str(v)
    if re.match(r'^[=+\-@\t\r]', s):
        s = "'" + s
    return '"' + s.replace('"', '""') + '"' if re.search(r'[";\r\n]', s) else s


def csv(columnas: list[str], filas: list[dict]) -> str:
    lineas = [columnas] + [[f.get(c, '') for c in columnas] for f in filas]
    return '﻿' + '\r\n'.join(';'.join(celda(x) for x in l) for l in lineas) + '\r\n'


@contextmanager
def sin_interrupciones():
    """Ctrl+C mientras se escribe resultados.tsv: se termina de escribir y luego se interrumpe."""
    pendiente = []
    anterior = signal.signal(signal.SIGINT, lambda *_: pendiente.append(True))
    try:
        yield
    finally:
        signal.signal(signal.SIGINT, anterior)
        if pendiente:
            raise KeyboardInterrupt


class Scraper:
    def __init__(self, op):
        self.op = op
        self.incidencias: list[dict] = []
        self.informe = {'ya_estaban': 0, 'guardadas': [], 'incompletas': [], 'no_guardadas': [], 'duplicadas': [],
                        'revisar': [], 'sin_piscina': [], 'en_curso': None, 'detectadas': 0, 'parada': '',
                        'omitidos': 0, 'error': ''}
        self.interactivo = sys.stdin.isatty() and sys.stdout.isatty() and not op.simular
        self.cliente = None if op.carpeta else Cliente(op.cache, op.pausa, op.refrescar)
        self.salida = Path(op.salida)
        self.alias = Alias(op.datos)

    def avisar(self, tipo, origen_, detalle, pagina=''):
        self.incidencias.append({'tipo': tipo, 'origen': origen_, 'pagina': pagina, 'detalle': detalle})

    # ---------- Piscina: si el PDF no la indica, se pregunta (nunca se deja vacía sin avisar)

    def preguntar_piscina(self, c) -> str:
        donde = ', '.join(x for x in (c.get('sede'), c.get('fecha')) if x)
        print(f"\n? No se ha detectado la piscina de \"{c['nombre']}\"{f' ({donde})' if donde else ''}.")
        while True:
            r = re.sub(r'\s*m$', '', input('  ¿Es de 25 o de 50 m? ').strip(), flags=re.I)
            if r in ('25', '50'):
                return r
            print('  Responde 25 o 50.')

    def completar_piscina(self, c) -> bool:
        """Rellena `piscina_m` preguntando al usuario. Devuelve True si la ha cambiado."""
        if c.get('piscina_m'):
            return False
        if not self.interactivo:
            # Sin terminal (tarea programada, panel de la web) no se puede preguntar: se pregunta en la próxima ejecución.
            self.avisar('sin piscina', c['url'], 'no se ha detectado la longitud de la piscina; '
                                                 'ejecuta el scraper en una terminal para indicarla')
            self.informe['sin_piscina'].append(c)
            return False
        c['piscina_m'] = self.preguntar_piscina(c)
        c['piscina_origen'] = 'usuario'
        return True

    # ---------- Competiciones a procesar

    def competiciones(self):
        op = self.op
        if op.carpeta:
            base = Path(op.carpeta)
            nombres = sorted(p.relative_to(base).as_posix() for p in base.rglob('*') if p.is_file() and p.suffix.lower() == '.pdf')
            # Los PDF de una misma subcarpeta son de la misma competición; los de la raíz, una cada uno.
            grupos: dict[str, list[str]] = {}
            for f in nombres:
                carpeta = os.path.dirname(f)
                grupos.setdefault(carpeta or f, []).append(f)
            for nombre, fs in grupos.items():
                documentos = [os.path.normpath(os.path.join(op.carpeta, f)) for f in fs]
                huellas = []
                for d in documentos:
                    try:
                        huellas.append(huella(Path(d).read_bytes()))
                    except OSError:
                        pass  # se avisará al procesarlo
                yield {'nombre': '', 'alternativo': nombre, 'url': nombre, 'documentos': documentos, 'huellas': huellas}
            return
        if op.url:
            for u in op.url:
                try:
                    yield competicion_desde_url(self.cliente, u)
                except RuntimeError as e:
                    self.avisar('competición', u, str(e))
                    self.informe['no_guardadas'].append({'nombre': u, 'url': u, 'motivos': [str(e)]})
            return
        yield from descubrir(self.cliente, op.indice, self.avisar)

    def procesar(self, c) -> dict:
        """Lee todos los documentos de una competición. `motivos` recoge todo lo que impide darla por completa."""
        filas, vistas, motivos, huellas = [], {}, [], []
        meta = {'nombre': '', 'sede': '', 'fecha': '', 'piscina': ''}
        leidos = perdidas = sin_clase = 0

        def fallo(doc, detalle):
            self.avisar('documento', doc, detalle)
            motivos.append(f'{os.path.basename(doc)}: {detalle}')

        if not c['documentos']:
            self.avisar('competición', c['url'], 'sin documentos de resultados')
            motivos.append('sin documentos de resultados')
        for doc in c['documentos']:
            try:
                datos = Path(doc).read_bytes() if self.op.carpeta else self.cliente.descargar(doc, usar_cache=True)
                huellas.append(huella(datos))
                try:
                    lineas, paginas = lineas_de_pdf(datos)
                except Exception as e:  # PDF dañado o que pdfplumber no sabe leer
                    fallo(doc, f'PDF no legible ({type(e).__name__}: {e})')
                    continue
                if not lineas:
                    fallo(doc, f'sin texto ({paginas} páginas, posible escaneo)')
                    continue
                r = analizar(lineas)
                leidos += 1
                for k in meta:
                    meta[k] = meta[k] or r['meta'][k]
                for d in r['dudosas']:
                    self.avisar(d['motivo'], doc, d['texto'], d['pagina'])
                perdidas += sum(1 for d in r['dudosas'] if d['motivo'].startswith('posible resultado perdido'))
                if not r['filas']:
                    fallo(doc, 'no se ha extraído ningún resultado')
                for f in r['filas']:
                    self.alias.aplicar(f)  # duplicados ya fusionados en la web (nadador y club)
                    # Un nadador sin clase no se guarda (los relevos no tienen clase: el "nombre" es el equipo).
                    if f['relevo'] != 'sí' and not f['clase']:
                        sin_clase += 1
                        self.avisar('descartado: nadador sin clase', doc,
                                    f"{f['prueba']} · {f['nombre']} ({f['anio_nacimiento']}) {f['club']} {f['tiempo'] or ''} {f['estado']}".strip(),
                                    f['pagina'])
                        continue
                    # El mismo resultado puede salir en varias clasificaciones o documentos.
                    clave = clave_resultado(f)
                    previa = vistas.get(clave)
                    if not previa:
                        fila = {**f, 'documento': doc}
                        vistas[clave] = fila
                        filas.append(fila)
                    else:
                        if f['clasificacion'] and f['clasificacion'] not in previa['clasificacion'].split(' + '):
                            previa['clasificacion'] = ' + '.join(x for x in (previa['clasificacion'], f['clasificacion']) if x)
                        previa['parciales'] = previa['parciales'] or f['parciales']
            except (OSError, RuntimeError) as e:
                fallo(doc, str(e))
        nombre = c.get('nombre') or meta['nombre'] or c.get('alternativo') or os.path.basename(c['url'])
        nombre = self.alias.nombre_competicion(nombre)
        return {'nombre': nombre, 'fecha': meta['fecha'], 'sede': meta['sede'], 'piscina_m': meta['piscina'], 'url': c['url'],
                'leidos': leidos, 'documentos': c['documentos'], 'filas': filas, 'completa': not motivos, 'motivos': motivos,
                'perdidas': perdidas, 'huellas': huellas, 'sin_clase': sin_clase}

    # ---------- Informe final

    def mostrar_informe(self):
        i = self.informe
        print(self.alias.informe())

        def lista(titulo, xs, detalle=None):
            if not xs:
                return
            print(f'\n⚠ {titulo} ({len(xs)}):')
            for x in xs:
                print(f"  - {x['nombre']} [{x['url']}]" + (f'\n      {detalle(x)}' if detalle else ''))

        print('\n──────── Informe de la ejecución ────────')
        print(f"Competiciones vistas en el índice: {i['detectadas']}{i['parada']}")
        print(f"Ya estaban en resultados.tsv (saltadas): {i['ya_estaban']}")
        print(f"Guardadas en esta ejecución: {len(i['guardadas'])} "
              f"({sum(len(c['filas']) for c in i['guardadas']) - i['omitidos']} resultados nuevos)")
        if i['omitidos']:
            print(f"Tiempos no añadidos porque ya estaban (mismo nadador y tiempo, fecha ±2 días): {i['omitidos']} "
                  f"(ver duplicados.csv)")
        lista('Guardadas INCOMPLETAS: se reintentarán en la próxima ejecución', i['incompletas'], lambda x: '\n      '.join(x['motivos']))
        lista('NO guardadas: se reintentarán en la próxima ejecución', i['no_guardadas'], lambda x: '\n      '.join(x['motivos']))
        lista('Duplicadas: no se han guardado otra vez', i['duplicadas'], lambda x: x['detalle'])
        lista('Guardadas, pero con posibles resultados perdidos (revisar incidencias.csv)', i['revisar'], lambda x: x['detalle'])
        lista('SIN PISCINA: no se ha podido preguntar (no hay terminal); se preguntará en la próxima ejecución', i['sin_piscina'])
        if i['error']:
            print(f"\n✖ La ejecución ha terminado con un error: {i['error']}")
            return
        if i['en_curso']:
            print(f"\n⚠ Interrumpido mientras se procesaba \"{i['en_curso']}\": no se ha guardado; se hará en la próxima ejecución.")
        if not i['incompletas'] and not i['no_guardadas'] and not i['en_curso']:
            print('\nTodas las competiciones procesadas se han guardado completas.')

    # ---------- ¿Pendiente o ya guardada?

    def pendiente(self, c, por_url, por_huella) -> dict | None:
        """None si la competición ya está guardada y completa; si no, la competición, con `previa` (lo guardado
        que hay que sustituir) cuando estaba incompleta o tiene documentos nuevos."""
        if self.op.carpeta:
            # Por el contenido de los PDF: los nombres de archivo se repiten entre competiciones.
            conocidas = {id(por_huella[h]): por_huella[h] for h in c['huellas'] if h in por_huella}
            if len(conocidas) != 1:
                return c  # nueva (o mezcla rara: se comprobará al leerla)
            ya = next(iter(conocidas.values()))
            nuevos = sum(1 for h in c['huellas'] if h not in por_huella) + len(c['documentos']) - len(c['huellas'])
        else:
            # Por la dirección (con o sin "www.").
            ya = por_url.get(clave_url(c['url']))
            if not ya:
                return c
            if clave_url(ya['url']) != clave_url(c['url']):
                return None  # copia conocida de otra competición
            nuevos = sum(1 for d in c['documentos'] if d not in (ya.get('documentos') or []))
        if ya.get('completa') is False:
            return {**c, 'previa': ya, 'porque': 'estaba incompleta'}
        if nuevos:
            return {**c, 'previa': ya, 'porque': f'{nuevos} documento(s) nuevo(s)'}
        return None

    def parar(self, seguidas: int) -> bool:
        """Modo actualización: se detiene tras `--parar-tras` competiciones seguidas que ya estaban."""
        op = self.op
        if op.historico or op.carpeta or op.url or seguidas < op.parar_tras:
            return False
        self.informe['parada'] = f' (actualización detenida: las {seguidas} últimas vistas ya estaban guardadas)'
        return True

    # ---------- Programa

    def ejecutar(self) -> int:
        op, informe = self.op, self.informe
        self.salida.mkdir(parents=True, exist_ok=True)
        ruta = Path(op.datos).resolve()
        ruta.parent.mkdir(parents=True, exist_ok=True)
        print(f'Datos: {ruta}' + (' (simulación: no se escribe)' if op.simular else ''))
        if op.carpeta:
            print(f'Modo: carpeta {op.carpeta}')
        elif op.url:
            print('Modo: direcciones concretas')
        elif op.historico:
            print(f'Modo: histórico, todo el índice {op.indice}')
        else:
            print(f'Modo: actualización, {op.indice} desde lo más reciente '
                  f'(se detiene tras {op.parar_tras} competiciones seguidas ya guardadas)')

        # Piscinas ya conocidas (detectadas o respondidas). Con --desde-cero se toman del archivo anterior si se puede.
        if op.desde_cero:
            try:
                anterior = leer_previo(ruta)
            except RuntimeError:
                anterior = vacio()
            # --desde-cero rehace lo de B-Swim, pero conserva los tiempos de fuentes externas (WPS y MyParaSwim).
            previo = {'competiciones': [], 'resultados': [r for r in anterior['resultados'] if r.get('fuente')]}
        else:
            anterior = previo = leer_previo(ruta)
        direcciones = lambda c: [c.get('url'), *(c.get('duplicados') or [])]
        piscina_por_url = {clave_url(u): c for c in anterior['competiciones'] for u in direcciones(c) if u}
        piscina_por_huella = {h: c for c in anterior['competiciones'] for h in (c.get('huellas') or [])}
        if previo['competiciones']:
            print(f"resultados.tsv existente: {len(previo['competiciones'])} competiciones, {len(previo['resultados'])} resultados")

        # Resultados ya guardados por competición, para reconocer la misma competición publicada en otra dirección.
        claves_previas: dict[str, set] = {}
        for r in previo['resultados']:
            claves_previas.setdefault(r.get('competicion'), set()).add(clave_resultado(r))
        guardadas = [{'ref': c, 'claves': claves_previas.get(c.get('id'), set())} for c in previo['competiciones']]
        # Web: una competición es su dirección (más las que ya se vieron como copias suyas).
        por_url = {clave_url(u): c for c in previo['competiciones'] for u in direcciones(c) if u}
        # Carpeta: los nombres de archivo se repiten entre competiciones ("Resultados_v1.pdf"): se usa el contenido.
        por_huella = {h: c for c in previo['competiciones'] for h in (c.get('huellas') or [])}

        nuevas: list[dict] = []
        cambios = False

        def guardar_incidencias():
            (self.salida / 'incidencias.csv').write_text(csv(['tipo', 'origen', 'pagina', 'detalle'], self.incidencias), encoding='utf-8')

        def guardar():
            datos = construir(previo, nuevas, self.incidencias)
            informe['omitidos'] = len(datos['omitidos'])
            with sin_interrupciones():
                if not op.simular:
                    guardar_datos(ruta, datos)
                nombres = {c['id']: c['nombre'] for c in datos['competiciones']}
                (self.salida / 'competiciones.txt').write_text(
                    ''.join(c['nombre'] + '\n' for c in datos['competiciones']), encoding='utf-8')
                dups = [{'competicion': nombres.get(e['competicion'], ''), 'fecha': e.get('fecha_prueba', ''),
                         'prueba': e.get('prueba', ''), 'nombre': e.get('nombre', ''), 'clase': e.get('clase', ''),
                         'tiempo': e.get('tiempo', ''), 'ya_estaba': f"{p.get('nombre')} · {p.get('fecha_prueba')} · {origen(p, nombres)}"}
                        for e, p in datos['omitidos']]
                (self.salida / 'duplicados.csv').write_text(
                    csv(['competicion', 'fecha', 'prueba', 'nombre', 'clase', 'tiempo', 'ya_estaba'], dups), encoding='utf-8')
                guardar_incidencias()
            return datos

        # Competiciones ya guardadas sin piscina (de ejecuciones anteriores): se pregunta ahora.
        for g in previo['competiciones']:
            if self.completar_piscina(g):
                cambios = True
        if cambios:
            guardar()

        procesadas = seguidas = 0
        for c in self.competiciones():
            informe['detectadas'] += 1
            c = self.pendiente(c, por_url, por_huella)
            if c is None:  # ya estaba guardada y completa
                informe['ya_estaban'] += 1
                seguidas += 1
                if self.parar(seguidas):
                    break
                continue

            if op.max is not None and procesadas >= op.max:
                informe['parada'] = f' (detenido: --max {op.max})'
                break
            procesadas += 1
            informe['en_curso'] = c['url']
            r = self.procesar(c)
            etiqueta = f"[{procesadas}] {r['nombre']}"
            informe['en_curso'] = None

            if not r['leidos']:
                informe['no_guardadas'].append(r)
                print(f'{etiqueta}: NO guardada, no se ha podido leer ningún documento')
                seguidas = 0
                continue

            if not r['piscina_m']:
                # Si ya se sabía (otra lectura de la misma competición), se reutiliza; si no, se pregunta.
                candidatas = [piscina_por_url.get(clave_url(c['url'])), *(piscina_por_huella.get(h) for h in r['huellas'])]
                conocida = next((x for x in candidatas if x and x.get('piscina_m')), None)
                if conocida:
                    r['piscina_m'] = conocida['piscina_m']
                    if conocida.get('piscina_origen'):
                        r['piscina_origen'] = conocida['piscina_origen']
                else:
                    informe['en_curso'] = c['url']  # Ctrl+C durante la pregunta: no se ha guardado
                    self.completar_piscina(r)
                    informe['en_curso'] = None

            previa = c.get('previa')
            if previa:
                # Solo se sustituye lo guardado si la nueva lectura no es peor.
                if not r['completa'] and len(r['filas']) < (previa.get('resultados') or 0):
                    self.avisar('competición', c['url'], f"nueva lectura incompleta y con menos resultados "
                                                         f"({len(r['filas'])} < {previa['resultados']}): se mantiene la anterior")
                    informe['incompletas'].append(r)
                    print(f'{etiqueta}: nueva lectura incompleta, se mantiene la guardada')
                    seguidas = 0
                    continue
                r['reemplaza'] = previa['id']
                r['huellas'] = list(dict.fromkeys([*(previa.get('huellas') or []), *r['huellas']]))
                if previa.get('duplicados'):
                    r['duplicados'] = previa['duplicados']
            else:
                # ¿La misma competición ya guardada desde otra dirección o con otro nombre de archivo?
                claves = [clave_resultado(f) for f in r['filas']]
                gemela = next((g for g in guardadas if g['ref'].get('completa') is not False and misma_competicion(g['ref'], r)), None)
                if gemela:
                    comunes = sum(1 for k in claves if k in gemela['claves'])
                    if comunes >= 0.9 * len(claves):
                        detalle = f"ya guardada desde {gemela['ref']['url']} ({comunes}/{len(claves)} resultados iguales)"
                        self.avisar('competición duplicada', c['url'], detalle)
                        informe['duplicadas'].append({**r, 'detalle': detalle})
                        print(f'{etiqueta}: duplicada, no se guarda ({detalle})')
                        # Se apunta la dirección en la original para no volver a leerla en las próximas ejecuciones.
                        ref = gemela['ref']
                        ref['huellas'] = list(dict.fromkeys([*(ref.get('huellas') or []), *r['huellas']]))
                        if not op.carpeta:
                            ref['duplicados'] = list(dict.fromkeys([*(ref.get('duplicados') or []), c['url']]))
                            por_url[clave_url(c['url'])] = ref
                        for h in r['huellas']:
                            por_huella.setdefault(h, ref)
                        cambios = True
                        seguidas += 1  # ya estaba guardada (desde otra dirección)
                        if self.parar(seguidas):
                            break
                        continue
                    self.avisar('posible duplicado', c['url'], f"mismo nombre y fecha que {gemela['ref']['url']}, "
                                                               'pero con resultados distintos: se guarda aparte, revisar')

            seguidas = 0
            antes = informe['omitidos']
            nuevas.append(r)
            guardadas.append({'ref': r, 'claves': {clave_resultado(f) for f in r['filas']}})
            guardar()  # se guarda tras cada competición por si se interrumpe
            # Solo cuenta como guardada cuando ya está escrita en resultados.tsv.
            informe['guardadas'].append(r)
            if not r['completa']:
                informe['incompletas'].append(r)
            if r['perdidas']:
                informe['revisar'].append({**r, 'detalle': f"{r['perdidas']} salto(s) en los puestos"})
            ya_estaban = informe['omitidos'] - antes
            print(f"{etiqueta}: {len(r['filas'])} resultados"
                  + (f' ({ya_estaban} ya estaban, no se añaden)' if ya_estaban else '')
                  + f", {r['leidos']}/{len(r['documentos'])} documentos"
                  + (f" ({r['sin_clase']} sin clase descartados)" if r['sin_clase'] else '')
                  + ('' if r['completa'] else ' — INCOMPLETA')
                  + (f" ({c['porque']})" if c.get('porque') else ''))

        if nuevas or cambios or op.desde_cero:
            guardar()
        else:
            guardar_incidencias()
        print(f'\nDatos: {ruta}' + (' (simulación: no se ha tocado)' if op.simular else '')
              + f'\nInformes: {self.salida.resolve()} · {len(self.incidencias)} incidencias en esta ejecución')
        return 3 if informe['incompletas'] or informe['no_guardadas'] else 0


def main():
    scraper = Scraper(argumentos())
    codigo = 1
    try:
        codigo = scraper.ejecutar()
    except KeyboardInterrupt:
        print('\nInterrumpido.')
        codigo = 130
    except RuntimeError as e:
        print(f'Error: {e}')
        scraper.informe['error'] = str(e)
    finally:
        scraper.mostrar_informe()
    sys.exit(codigo)


if __name__ == '__main__':
    main()
