"""Descarga educada (pausas, reintentos, robots.txt, caché) y descubrimiento de competiciones (traducción de discovery.js)."""
from __future__ import annotations

import hashlib
import posixpath
import re
import time
from html.parser import HTMLParser
from pathlib import Path
from typing import Callable, Iterator
from urllib.parse import urldefrag, urljoin, urlsplit

AGENTE = 'SpanishParaswimmingBot/0.1'
NO_SON_RESULTADOS = re.compile(
    r'start.?list|salidas?(?![A-Za-z0-9_])|series|inscri|entry|entries|normativa|convocatoria|reglament|circular|horario|programa',
    re.I)
NO_SEGUIR = re.compile(r'\.(pdf|jpe?g|png|gif|zip|docx?|xlsx?|lxf|css|js)$', re.I)
MAX_BYTES = 50 * 1024 * 1024


class Cliente:
    """Peticiones con pausa mínima entre ellas, 3 intentos, robots.txt y caché de los PDF."""

    def __init__(self, cache: str | Path, pausa: float = 1.0, refrescar: bool = False):
        import requests
        self.requests = requests
        self.sesion = requests.Session()
        self.sesion.headers['User-Agent'] = AGENTE
        self.cache = Path(cache)
        self.pausa = pausa
        self.refrescar = refrescar
        self.ultima = 0.0
        self.robots: dict[str, list[tuple[bool, int, re.Pattern]]] = {}

    def _pedir(self, url: str):
        error = None
        for intento in range(1, 4):
            falta = self.ultima + self.pausa - time.monotonic()
            if falta > 0:
                time.sleep(falta)
            self.ultima = time.monotonic()
            try:
                r = self.sesion.get(url, timeout=30)
                if r.status_code < 500 and r.status_code != 429:
                    return r
                error = f'HTTP {r.status_code}'
            except self.requests.RequestException as e:
                error = type(e).__name__
            time.sleep(intento * 2)
        raise RuntimeError(error)

    def _permitido(self, url: str) -> bool:
        p = urlsplit(url)
        origen = f'{p.scheme}://{p.netloc}'
        if origen not in self.robots:
            try:
                r = self._pedir(f'{origen}/robots.txt')
            except RuntimeError as e:
                raise RuntimeError(f'no se pudo leer {origen}/robots.txt ({e})')
            reglas = []
            if r.ok:
                aplica = en_agentes = False
                for linea in r.text.splitlines():
                    m = re.match(r'^\s*([\w-]+)\s*:\s*(.*?)\s*$', re.sub(r'#.*', '', linea))
                    if not m:
                        continue
                    clave, valor = m.groups()
                    if clave.lower() == 'user-agent':
                        aplica = (en_agentes and aplica) or valor == '*'
                        en_agentes = True
                        continue
                    en_agentes = False
                    if aplica and valor and clave.lower() in ('allow', 'disallow'):
                        # Como en discovery.js: "*" comodín y "$" fin de ruta.
                        patron = re.sub(r'[.+?^{}()|[\]\\]', lambda x: '\\' + x.group(0), valor).replace('*', '.*')
                        reglas.append((clave.lower() == 'allow', len(valor), re.compile('^' + patron)))
            self.robots[origen] = reglas
        coinciden = sorted((x for x in self.robots[origen] if x[2].search(p.path or '/')), key=lambda x: -x[1])
        return not coinciden or coinciden[0][0]

    def descargar(self, url: str, usar_cache: bool = False) -> bytes:
        """`usar_cache` solo para los PDF: los índices HTML se releen siempre."""
        fichero = self.cache / (hashlib.sha1(url.encode()).hexdigest() + '.pdf')
        if usar_cache and not self.refrescar and fichero.exists():
            return fichero.read_bytes()
        if not self._permitido(url):
            raise RuntimeError('bloqueado por robots.txt')
        r = self._pedir(url)
        if not r.ok:
            raise RuntimeError(f'HTTP {r.status_code}')
        datos = r.content
        if len(datos) > MAX_BYTES:
            raise RuntimeError('documento de más de 50 MB')
        if usar_cache and datos[:5] == b'%PDF-':
            self.cache.mkdir(parents=True, exist_ok=True)
            tmp = fichero.with_suffix('.tmp')
            tmp.write_bytes(datos)
            tmp.replace(fichero)
        return datos


def decodificar(datos: bytes) -> str:
    m = re.search(r'charset=["\']?([\w-]+)', datos[:2048].decode('latin-1'), re.I)
    try:
        return datos.decode(m.group(1) if m else 'utf-8')
    except (LookupError, UnicodeDecodeError):
        return datos.decode('utf-8', errors='replace')


class _Enlaces(HTMLParser):
    """a[href] (con su texto), frame[src], iframe[src] y <title>."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.enlaces: list[list[str]] = []   # [destino, texto]
        self.abiertos: list[list[str]] = []  # <a> sin cerrar: su texto se va acumulando
        self.titulo, self.en_titulo = '', False

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        if tag == 'a' and a.get('href') is not None:
            e = [a['href'], '']
            self.enlaces.append(e)
            self.abiertos.append(e)
        elif tag in ('frame', 'iframe') and a.get('src') is not None:
            self.enlaces.append([a['src'], ''])
        elif tag == 'title':
            self.en_titulo = True

    def handle_endtag(self, tag):
        if tag == 'a' and self.abiertos:
            self.abiertos.pop()
        elif tag == 'title':
            self.en_titulo = False

    def handle_data(self, data):
        for e in self.abiertos:
            e[1] += data
        if self.en_titulo:
            self.titulo += data


def sin_www(host: str) -> str:
    return re.sub(r'^www\.', '', host or '')


def clave_url(url: str) -> str:
    """La misma dirección con y sin "www." (el índice de B-Swim enlaza de las dos formas)."""
    p = urlsplit(url)
    return p._replace(netloc=sin_www(p.netloc)).geturl()


def nombre_archivo(url: str) -> str:
    return posixpath.basename(urlsplit(url).path)


def leer_pagina(cliente: Cliente, url: str) -> dict:
    import requests
    html = _Enlaces()
    html.feed(decodificar(cliente.descargar(url)))
    enlaces = []
    for destino, texto in html.enlaces:
        try:
            u = urldefrag(urljoin(url, destino.strip())).url
        except ValueError:
            continue  # enlace mal formado
        if urlsplit(u).scheme in ('http', 'https'):
            enlaces.append({'url': requests.utils.requote_uri(u), 'texto': re.sub(r'\s+', ' ', texto).strip()})
    titulo = re.sub(r'\s+', ' ', re.sub(r'\s*-\s*SPLASH Meet Manager.*$', '', html.titulo, flags=re.I | re.S)).strip()
    return {'titulo': titulo, 'enlaces': enlaces}


def descubrir(cliente: Cliente, inicio: str, avisar: Callable) -> Iterator[dict]:
    """Recorre el índice y va dando competiciones { nombre, url, documentos[] } en el mismo orden en que aparecen
    sus enlaces (en B-Swim, de la más reciente a la más antigua), tanto páginas de competición como PDF sueltos.
    Es un generador: cada página se descarga cuando se pide la siguiente competición, así que quien deja de pedir
    (modo actualización) no descarga el resto."""
    raiz = sin_www(urlsplit(inicio).hostname)
    vistas = {clave_url(inicio)}
    sueltos: set[str] = set()

    def recorrer(url: str, nivel: int) -> Iterator[dict]:
        try:
            pagina = leer_pagina(cliente, url)
        except RuntimeError as e:
            if nivel == 0:
                raise RuntimeError(f'No se puede abrir el índice {url}: {e}')
            avisar('pagina', url, str(e))
            return
        es_pdf = lambda e: urlsplit(e['url']).path.lower().endswith('.pdf')
        pdfs = [e for e in pagina['enlaces']
                if es_pdf(e) and not NO_SON_RESULTADOS.search(f"{nombre_archivo(e['url'])} {e['texto']}")]
        splash = [e for e in pdfs if 'result' in nombre_archivo(e['url']).lower()]
        if splash and nivel > 0:
            yield {'nombre': pagina['titulo'], 'url': url, 'documentos': list(dict.fromkeys(e['url'] for e in splash))}
            return
        resultados = {id(e) for e in pdfs}
        for e in pagina['enlaces']:
            clave, partes = clave_url(e['url']), urlsplit(e['url'])
            if id(e) in resultados:
                # PDF suelto en un índice: se trata como una competición.
                if clave not in sueltos:
                    sueltos.add(clave)
                    yield {'nombre': '', 'url': e['url'], 'documentos': [e['url']]}
                continue
            if clave in vistas or NO_SEGUIR.search(partes.path):
                continue
            if not re.search('result', partes.path + ('?' + partes.query if partes.query else ''), re.I):
                continue
            vistas.add(clave)
            if sin_www(partes.hostname) != raiz:
                avisar('enlace externo no seguido', e['url'], e['texto'])
                continue
            if nivel < 3:
                yield from recorrer(e['url'], nivel + 1)

    yield from recorrer(inicio, 0)


def competicion_desde_url(cliente: Cliente, url: str) -> dict:
    if urlsplit(url).path.lower().endswith('.pdf'):
        return {'nombre': '', 'url': url, 'documentos': [url]}
    pagina = leer_pagina(cliente, url)
    documentos = [e['url'] for e in pagina['enlaces']
                  if urlsplit(e['url']).path.lower().endswith('.pdf') and 'result' in nombre_archivo(e['url']).lower()]
    return {'nombre': pagina['titulo'], 'url': url, 'documentos': list(dict.fromkeys(documentos))}
