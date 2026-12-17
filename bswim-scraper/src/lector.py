"""Extrae los resultados de los PDF de Splash Meet Manager (traducción de parser.js).

Se usa el módulo `regex` (no `re`) porque las expresiones necesitan \\p{L}, \\p{Lu} y lookbehind de longitud variable,
igual que las de JavaScript. \\b se sustituye por `B`, el límite de palabra ASCII de JavaScript.
"""
from __future__ import annotations

import io
import logging

import regex as re

logging.getLogger('pdfminer').setLevel(logging.ERROR)  # avisos de fuentes de pdfminer: ruido


def lineas_de_pdf(datos: bytes) -> tuple[list[dict], int]:
    """Reconstruye las líneas visibles de cada página a partir de la posición de cada carácter.

    Igual que pdfjs: los caracteres seguidos forman un fragmento (se corta cuando la x retrocede o salta), los
    fragmentos de la misma altura (±2,5) forman una fila y se ordenan por su x inicial; entre dos fragmentos se pone un
    espacio si están separados más de 1 punto. Así un nombre largo que invade la columna de la clase da
    "GARCIAS14 98" y no las letras mezcladas.
    """
    import pdfplumber
    lineas = []
    with pdfplumber.open(io.BytesIO(datos)) as pdf:
        paginas = len(pdf.pages)
        for n, pagina in enumerate(pdf.pages, 1):
            fragmentos, f = [], None
            for c in pagina.chars:
                x, y, fin = c['matrix'][4], c['matrix'][5], c['x1']
                if f and abs(y - f['y']) < 0.5 and f['fin'] - 0.5 <= x <= f['fin'] + 1:
                    f['str'] += c['text']
                    f['fin'] = max(f['fin'], fin)
                else:
                    f = {'x': x, 'y': y, 'fin': fin, 'str': c['text']}
                    fragmentos.append(f)
            filas = []
            for f in fragmentos:
                if not f['str'].strip():
                    continue
                fila = next((x for x in filas if abs(x['y'] - f['y']) < 2.5), None)
                if fila is None:
                    fila = {'y': f['y'], 'trozos': []}
                    filas.append(fila)
                fila['trozos'].append(f)
            for fila in sorted(filas, key=lambda x: -x['y']):
                texto, fin = '', None
                for t in sorted(fila['trozos'], key=lambda t: t['x']):
                    texto += (' ' if fin is not None and t['x'] - fin > 1 else '') + t['str']
                    fin = t['fin']
                texto = re.sub(r'\s+', ' ', texto).strip()
                if texto:
                    lineas.append({'pagina': n, 'texto': texto})
    return lineas, paginas


# Límite de palabra ASCII, como \b en JavaScript (en Python \b también cuenta las letras con tilde).
_W = '[A-Za-z0-9_]'
B = f'(?:(?<={_W})(?!{_W})|(?<!{_W})(?={_W}))'

# Catalán / valenciano → español. Se aplica a los títulos de prueba antes de interpretarlos.
_TRADUCCIONES = [
    ('Prova', 'Prueba'),
    ('Masculí|Masculi', 'Masc.'), ('Femení|Femeni', 'Fem.'), ('Homes', 'Hombres'), ('Dones', 'Mujeres'),
    ('Mixte|Mixt', 'Mixto'), ('Tots|Totes', 'Todos'),
    ('Lliures?', 'Libre'), ('Esquena', 'Espalda'), ('Braça|Braca', 'Braza'), ('Papallona', 'Mariposa'),
    ('Estils(?: individuals?)?', 'Estilos'),
    ('Promoció|Promocio', 'Promoción'), ('Absolut', 'Absoluto'), ('Aleví|Alevi', 'Alevín'), ('Benjamí|Benjami', 'Benjamín'),
    ('Classe', 'Clase'), ('anys', 'años'), ('punts', 'puntos'), ('i més joves|i mes joves', 'y más jóvenes'),
    ('i més grans|i mes grans', 'y mayores'), ('i', 'y'),
]
TRADUCCIONES = [(re.compile(rf'(?<!\p{{L}})(?:{ca})(?!\p{{L}})', re.I), es) for ca, es in _TRADUCCIONES]


def traducir(texto: str) -> str:
    for patron, es in TRADUCCIONES:
        texto = patron.sub(lambda _m, es=es: es, texto)
    return texto


PRUEBA = re.compile(
    r'^(?:Prueba|Event|Prova)\s+(\d+)\s*,?\s*(Masc\.?|Fem\.?|Mixto|Mixed|Men|Women|Hombres|Mujeres|Todos)?\s*,?\s*'
    r'(?:(\d)\s*x\s*)?(\d{2,4})\s*m\s+(Libres?|Espalda|Braza|Mariposa|Estilos|Freestyle|Backstroke|Breaststroke|Butterfly|'
    rf'(?:Individual )?Medley){B}\s*(.*)$', re.I)
ESTILOS = {'libre': 'libre', 'libres': 'libre', 'freestyle': 'libre', 'espalda': 'espalda', 'backstroke': 'espalda',
           'braza': 'braza', 'breaststroke': 'braza', 'mariposa': 'mariposa', 'butterfly': 'mariposa',
           'estilos': 'estilos', 'medley': 'estilos', 'individual medley': 'estilos'}
ESTADO = re.compile(r'^(DSQ|DNS|DNF|DQ|WDR|DESC|NP|N\.P\.|BAJA|BX|Baixa(?: enf\.?)?|EXH)\.?(?=\s|$)', re.I)


def nombre_estado(e: str) -> str:
    """"BX" / "Baixa (enf.)" = baja, en catalán."""
    return 'BAJA' if re.match(r'^(BX|Baixa)', e, re.I) else e.upper()


TIEMPO = re.compile(r'(?<![\d:.,])(?:(\d{1,2}):)?(\d{1,2})\.(\d{2})(?![\d.,])')
PARCIAL = re.compile(r'(\d{2,4})m:\s*((?:\d{1,2}:)?\d{1,2}\.\d{2})')
# La clase puede venir pegada al año ("SB1398" = SB13, año 98) o al apellido ("VIGOSM14"), y el año puede faltar.
ANIO = r'(?:(?:19|20)\d\d|\d ?\d)(?![\d:.,])'
# También pegada al nombre de pila ("PatriciaSM1402", "Miguel AngelS3 84", "Maria Del PilarS 14 04"): ahí la clase
# puede llevar un espacio dentro.
CON_CLASE = re.compile(rf'^(.+?)\s*(?:(?:{B}|(?<=\p{{Lu}}))((?:SB|SM|S)(?:1[0-6]|[1-9]))|(?<=,[\s\p{{L}}]*\p{{Ll}})((?:SB|SM|S) ?(?:1[0-6]|[1-9])))'
                       rf'(?:\s*({ANIO}))?(?:\s+(.*))?$')
SIN_CLASE = re.compile(rf'^(.+?)(?:\s+|(?<=\p{{Lu}}))({ANIO})(?:\s+(.*))?$')
# Otro formato: la clase va al final, tras el tiempo y los puntos, y detrás los parciales de cada tramo:
# "Marco, OBESO MUÑIZ 85 CD Mareastur 4:15.02 260 S7 56.96 1:04.02 1:07.82 1:06.22".
_T = r'(?:\d{1,2}:)?\d{1,2}\.\d{2}'
CLASE_FINAL = re.compile(
    rf'^([^,\d]+,[^,\d]+?)\s+((?:19|20)?\d\d)\s+(.+?)(?:\s+({_T}))?(?:\s+(\d{{1,4}}))?(?:\s+(ESP|WR|ER))?'
    rf'\s+((?:SB|SM|S)(?:1[0-6]|[1-9]))((?:\s+{_T})*)$')
# Formato con columnas "AN Tiempo RFEN Relevo N.I.": "1.COLOMER ROURA Berta 08 CATALUÑA 1:06.50 S10 - 645,00 46,00 645".
# Sin coma entre apellidos y nombre, sin espacio tras el puesto, y la selección a veces pegada al tiempo
# ("COMUNIDAD VALENCIANA1:14.57"); los estados también van pegados ("EXHAGUILAR SEBASTIAN Rafael 09 …").
CABECERA_RFEN = re.compile(r'(?<!\S)RFEN\s+Relevo(?!\S)')
PUESTO_PEGADO = re.compile(r'^(\d{1,3})\.(?=\p{Lu})')
ESTADO_PEGADO = re.compile(r'^(DSQ|DNS|DNF|WDR|EXH|BAJA)(?=\p{Lu}{2})')
CLASE_RFEN = re.compile(
    rf'^([^\d,]+?)\s+(\d\d)\s+([^\d]+?)\s*({_T})?\s+((?:SB|SM|S)(?:1[0-6]|[1-9]))\s+-(?:\s+(.*))?$')
SOLO_TIEMPOS = re.compile(rf'^{_T}(?:\s+{_T})*$')


def apellidos_nombre(t: str) -> str:
    """"COLOMER ROURA Berta" -> "COLOMER ROURA, Berta" (apellidos en mayúsculas, nombre después)."""
    palabras = t.split()
    i = next((k for k, w in enumerate(palabras) if re.search(r'\p{Ll}', w)), None)
    return f"{' '.join(palabras[:i])}, {' '.join(palabras[i:])}" if i else t


# Línea de récord: "R. Open Natación Adaptada CyL S5 5:19.58 Antoni, PONCE BELTRAN Valladolid 29/04/2023".
RECORD = re.compile(r'\s\d{1,2}/\d{1,2}/\d{4}$')


def ms_a_texto(ms: int) -> str:
    m, s = divmod(ms, 60000)
    return f'{m}:{s // 1000:02d}.{s % 1000 // 10:02d}' if m else f'{s // 1000}.{s % 1000 // 10:02d}'


def parciales_de_tramos(tramos: list[str], distancias: list[str], final: str) -> str:
    """Parciales en columnas (el tiempo de cada tramo) → acumulados "50m=56.96 | 100m=2:00.98…". Solo si cuadran con
    las distancias de la cabecera y suman el tiempo final; si no, mejor no guardarlos."""
    if not tramos or len(tramos) != len(distancias):
        return ''
    acumulado, salida = 0, []
    for t, d in zip(tramos, distancias):
        acumulado += a_ms(t)
        salida.append(f'{d}m={ms_a_texto(acumulado)}')
    return ' | '.join(salida) if final and abs(acumulado - a_ms(final)) <= 20 else ''


BLOQUE = re.compile(
    r'^(?:Absolut[ao]|Abs\.?|(?:.*\s)?Open(?:\s.*)?|'
    rf'(?:J[uú]nior|Infantil|Alev[ií]n|Benjam[ií]n|Clase){B}.*|(?:SB|SM|S)\d{{1,2}}(?:\s*-\s*(?:SB|SM|S)\d{{1,2}})?|'
    rf'.*{B}(?:puntos|años){B}.*|F[A-Z]{{2,6}}(?:\s*-\s*F[A-Z]{{2,6}})*)$')
MAYUSCULA_TRAS_COMA = re.compile(r',\s*\p{Lu}')


def es_bloque(t: str) -> bool:
    return len(t) <= 50 and not TIEMPO.search(t) and not MAYUSCULA_TRAS_COMA.search(t) and bool(BLOQUE.search(t))


# Un integrante de relevo: "APELLIDOS, Nombre" + año, parcial y acumulado (todos opcionales).
RELEVISTA = re.compile(
    r'\s*([^,\d]+,\s*[^,\d]+?)(?:\s+(?:SB|SM|S)\d{1,2})?(?:\s*(\d ?\d)(?![\d:.,]))?'
    r'(?:\s+((?:\d{1,2}:)?\d{1,2}\.\d\d))?(?:\s+((?:\d{1,2}:)?\d{1,2}\.\d\d))?(?=\s*$|\s+[^\d\s,][^,\d]*,)')


def relevistas(texto: str) -> list[str] | None:
    # Lista sin años ni tiempos (equipos descalificados): "Nombre, APELLIDOS, Nombre, APELLIDOS".
    partes = re.split(r'\s*,\s*', texto)
    if not re.search(r'\d', texto) and len(partes) >= 4 and len(partes) % 2 == 0:
        return [f'{partes[i]}, {partes[i + 1]}' for i in range(0, len(partes), 2)]
    hallados = list(RELEVISTA.finditer(texto))
    if ''.join(m.group(0) for m in hallados).strip() != texto.strip():
        return None  # sobra texto: no fiarse
    salida = []
    for m in hallados:
        nombre, anio, parcial, total = m.groups()
        trozos = [nombre.strip(), anio and f"({anio.replace(' ', '', 1)})", parcial, total]
        salida.append(' '.join(t for t in trozos if t))
    return salida


CABECERA_TABLA = re.compile(r'^(Clasificaci[oó]n|Classificaci[oó]|Clas\.|Puesto|Lloc|Rank|Place)(?!\p{L})', re.I)


def a_ms(t: str):
    m = TIEMPO.search(t)
    return ((int(m.group(1) or 0) * 60 + int(m.group(2))) * 1000 + int(m.group(3)) * 10) if m else ''


def iso(d: str, m: str, a: str) -> str:
    return f'{a}-{m.zfill(2)}-{d.zfill(2)}'


INICIO_PRUEBA = re.compile(r'^(Prueba|Event|Prova)\s+\d+', re.I)
PISCINA = re.compile(rf'(?:piscina|pool|LCM|SCM)\D{{0,8}}{B}(25|50)\s*m{B}', re.I)
DIA_SEMANA = re.compile(
    rf'{B}(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo|dilluns|dimarts|dimecres|dijous|divendres|'
    rf'dissabte|diumenge|dilluns|monday|tuesday|wednesday|thursday|friday|saturday|sunday){B}', re.I)
PIE = re.compile(r'Splash Meet Manager|Powered by', re.I)
FECHA_INICIO = re.compile(r'^\d{1,2}[./]\d{1,2}[./]\d{4}')
CUANDO = re.compile(r'^(\d{1,2})[./](\d{1,2})[./](\d{4})(?:\s*-\s*(\d{1,2}[:.]\d{2}))?')


def fecha_de(texto: str) -> dict | None:
    """Primera fecha de un texto, en ISO. Admite "16/5/2026", "16 - 17/5/2026" y "30/5 - 1/6/2026"
    (se queda con el primer día)."""
    m = (re.search(r'(\d{1,2})[./](\d{1,2})\s*[-–]\s*\d{1,2}[./]\d{1,2}[./](\d{4})', texto)
         or re.search(r'(\d{1,2})(?:\s*[-–]\s*\d{1,2})?[./](\d{1,2})[./](\d{4})', texto))
    return {'iso': iso(m.group(1), m.group(2), m.group(3)), 'indice': m.start(), 'largo': len(m.group(0))} if m else None


def es_sede(t: str) -> bool:
    """Una sede válida: texto corto, sin cifras ni días de la semana ("Sábado, 30 Mayo de 2026" no lo es)."""
    return 2 <= len(t) <= 50 and not re.search(r'\d', t) and not DIA_SEMANA.search(t)


def cabecera(lineas: list[dict]) -> tuple[dict, set]:
    """Datos de la competición a partir de la cabecera (lo que hay en la primera página antes de la primera prueba)
    y del pie de página. Formatos vistos:
      "Nombre" + "Sede, 16 - 17/5/2026"
      "Nombre" + "1 - Jornada 1 - Mataró 15/11/2026 - 15:00"
      "Nombre" + "1 - Sábado, 30 Mayo de 2026 30/5/2026 - 16:30"   (sede solo en el pie: "Terrassa" / "Piscina 25m…")
      pie: "Cáceres - Piscina de 25m - Cronometraje manual"
    """
    meta = {'nombre': '', 'sede': '', 'fecha': '', 'piscina': ''}
    primera = next((i for i, l in enumerate(lineas) if INICIO_PRUEBA.search(l['texto'])), -1)
    cab = [l['texto'] for l in lineas[:max(primera, 0)]
           if l['pagina'] == lineas[primera]['pagina'] and not PIE.search(l['texto']) and not PISCINA.search(l['texto'])]

    con_fecha = next((t for t in cab if fecha_de(t)), None)
    meta['nombre'] = next((t for t in cab if t != con_fecha and not CABECERA_TABLA.search(t)), '')
    if con_fecha:
        f = fecha_de(con_fecha)
        meta['fecha'] = f['iso']
        # "Sede, fecha" o "… - Sede fecha - hora": lo que va justo antes de la fecha, hasta una coma o un guion.
        antes = re.sub(r'[\s,–-]+$', '', con_fecha[:f['indice']], count=1)
        sede = re.split(r'\s+[-–]\s+', antes)[-1].strip()
        if es_sede(sede):
            meta['sede'] = sede

    # Pie de página: "Sede - Piscina…" o la sede sola en la línea anterior a "Piscina…".
    votos: dict[str, int] = {}
    for i, l in enumerate(lineas):
        texto, pagina = l['texto'], l['pagina']
        piscina = PISCINA.search(texto)
        if not piscina:
            continue
        meta['piscina'] = meta['piscina'] or piscina.group(1)
        m = re.search(r'^(.+?)\s+[-–]\s+(?:piscina|pool)', texto, re.I)
        if m:
            delante = m.group(1)
        else:
            anterior = lineas[i - 1] if i > 0 else None
            delante = anterior['texto'] if anterior and anterior['pagina'] == pagina and not re.search(r'[,:]', anterior['texto']) else ''
        if delante and es_sede(delante):
            votos[delante] = votos.get(delante, 0) + 1
    if not meta['sede'] and votos:
        meta['sede'] = max(votos.items(), key=lambda kv: kv[1])[0]  # empate: la primera vista

    # Sin fecha en la cabecera: la de la primera prueba.
    if not meta['fecha']:
        fechas = sorted(f['iso'] for l in lineas if FECHA_INICIO.search(l['texto']) and (f := fecha_de(l['texto'])))
        meta['fecha'] = fechas[0] if fechas else ''

    # Las líneas de cabecera se repiten en cada página: no son resultados.
    repetidas = {t for t in [*cab, meta['sede']] if t}
    return meta, repetidas


def puntos_de(texto: str) -> str:
    m = re.search(r'(?<![\d,.:])\d{1,4}(?![\d,.:])', texto)
    return m.group(0) if m else ''


def sexo_de(s: str | None) -> str:
    s = s or ''
    if re.match(r'^(masc|men|hombres)', s, re.I):
        return 'M'
    if re.match(r'^(fem|women|mujeres)', s, re.I):
        return 'F'
    return 'X' if s else ''


COLA_EQUIPO = re.compile(r'(\s+(-\*?|\d+(,\d+)?|ESP))+$|[\s-]+$')
COLA_CLUB = re.compile(r'(\s+(-\*?|\d+(,\d+)?|ESP))+$|^-\*?$')


def analizar(lineas: list[dict]) -> dict:
    """Devuelve las filas, los datos de la competición y las líneas que no se han sabido interpretar."""
    meta, repetidas = cabecera(lineas)
    filas: list[dict] = []
    dudosas: list[dict] = []
    prueba: dict | None = None
    bloque = ''
    ultima: dict | None = None
    rfen = False  # tabla con columnas "Tiempo RFEN Relevo N.I." (ver CLASE_RFEN)
    distancias: list[str] = []  # columnas de parciales de la cabecera de la tabla ("… Pts 50m 100m 150m 200m")

    # Red de seguridad: nada que parezca un resultado o un nadador se descarta en silencio.
    def sobrante(texto, pagina, motivo):
        if texto != meta['nombre'] and (re.search(r'^\d{1,3}\.\s', texto) or ESTADO.search(texto) or TIEMPO.search(texto)
                                        or MAYUSCULA_TRAS_COMA.search(texto)):
            dudosas.append({'pagina': pagina, 'motivo': motivo, 'texto': texto})

    # Los empatados (mismo tiempo o mismos puntos) se imprimen sin número: heredan el puesto anterior.
    def empate(t, despues, estado):
        if (estado or not t or not ultima or not ultima['posicion'] or ultima['prueba'] != prueba['titulo']
                or ultima['clasificacion'] != bloque):
            return ''
        if ultima['tiempo'] == t.group(0) or (puntos_de(despues) and ultima['puntos'] == puntos_de(despues)):
            return ultima['posicion']
        return ''

    def anadir(puesto, estado, resto, pagina, **datos):
        t = TIEMPO.search(resto)
        despues = resto[t.end():] if t else ''
        pc = re.search(r'(?<![\d.:])\d{1,3},\d\d', despues)
        rec = re.search(r'(?:ESP|WR|ER)(?![A-Za-z])', despues)
        fila = {
            'fecha_prueba': prueba['fecha'], 'hora_prueba': prueba['hora'], 'num_prueba': prueba['numero'],
            'prueba': prueba['titulo'], 'sexo': prueba['sexo'], 'distancia': prueba['distancia'], 'estilo': prueba['estilo'],
            'relevo': prueba['relevo'], 'categoria': prueba['categoria'], 'clasificacion': bloque,
            'posicion': puesto.group(1) if puesto else empate(t, despues, estado),
            'nombre': '', 'clase': '', 'anio_nacimiento': '', 'club': '', **datos,
            # Un descalificado puede tener crono impreso: se conserva como texto, nunca como marca numérica.
            'tiempo': t.group(0) if t else '', 'tiempo_ms': a_ms(t.group(0)) if t and not estado else '',
            'estado': nombre_estado(estado.group(1)) if estado else 'OK',
            'puntos': puntos_de(despues),
            'puntos_club': pc.group(0) if pc else '',
            'record': rec.group(0) if rec else '',
            'parciales': '', 'relevistas': '', 'pagina': pagina,
        }
        filas.append(fila)
        return fila

    for linea in lineas:
        texto, pagina = linea['texto'], linea['pagina']
        if CABECERA_TABLA.search(texto):
            distancias = re.findall(r'(?<!\S)(\d{2,4})m(?!\S)', texto)
            rfen = bool(CABECERA_RFEN.search(texto))
            continue
        if PIE.search(texto) or texto in repetidas:
            continue

        if INICIO_PRUEBA.search(texto):
            texto = traducir(texto)
            m = PRUEBA.search(texto)
            titulo = re.sub(r'^(\S+\s+\d+)\s*,', r'\1', texto, count=1)
            numero = re.search(r'\d+', texto).group(0)
            # En las páginas de continuación el título se repite (a veces escrito de otra forma): es la misma prueba.
            if not prueba or prueba['numero'] != numero:
                if m:
                    prueba = {'numero': m.group(1), 'titulo': titulo, 'sexo': sexo_de(m.group(2)), 'relevo': 'sí' if m.group(3) else 'no',
                              'distancia': f'{m.group(3)}x{m.group(4)}' if m.group(3) else m.group(4),
                              'estilo': ESTILOS.get(m.group(5).lower(), ''), 'categoria': m.group(6) or '', 'fecha': '', 'hora': ''}
                    # Las pruebas individuales de 25 m (promoción) no se guardan.
                    prueba['ignorar'] = not m.group(3) and m.group(4) == '25'
                else:
                    prueba = {'numero': numero, 'titulo': titulo, 'sexo': '', 'relevo': 'sí' if re.search(r'\d\s*x\s*\d', texto) else 'no',
                              'distancia': '', 'estilo': '', 'categoria': '', 'fecha': '', 'hora': ''}
                    prueba['ignorar'] = bool(re.search(rf'(?<![\dx]\s*){B}25\s*m{B}', texto, re.I))
                if not m and not prueba['ignorar']:
                    dudosas.append({'pagina': pagina, 'motivo': 'título de prueba no reconocido', 'texto': texto})
                bloque = ''
                ultima = None
            continue

        cuando = CUANDO.search(texto)
        if cuando:
            if prueba:
                prueba['fecha'] = iso(cuando.group(1), cuando.group(2), cuando.group(3))
                prueba['hora'] = cuando.group(4) or ''
            continue
        if not prueba or prueba['ignorar']:
            continue

        parciales = list(PARCIAL.finditer(texto))
        if parciales and re.search(r'^\d{2,4}m:', texto):
            if ultima:
                ultima['parciales'] = ' | '.join(x for x in [ultima['parciales'], *(f'{p.group(1)}m={p.group(2)}' for p in parciales)] if x)
            continue

        if re.match(r'^MMN\s', texto):
            continue  # marca mínima de la prueba, no un resultado
        puesto = re.search(r'^(\d{1,3})\.\s+', texto) or (rfen and PUESTO_PEGADO.search(texto)) or None
        estado = None if puesto else (ESTADO.search(texto) or (rfen and ESTADO_PEGADO.search(texto)) or None)
        corte = (puesto or estado).end() if (puesto or estado) else 0
        resto = re.sub(r'^\*', '', texto[corte:].strip(), count=1)
        if not puesto and not estado and RECORD.search(texto):
            continue  # récord de la competición, no un resultado

        if rfen and not puesto and not estado and SOLO_TIEMPOS.search(texto):
            continue  # parciales de los relevistas (sus nombres no vienen en el texto del PDF)

        if prueba['relevo'] == 'sí':
            if puesto or estado:
                # "CN Pozuelo 1 CN Pozuelo": nombre del equipo (con su número) y club.
                equipo = COLA_EQUIPO.sub('', TIEMPO.split(resto)[0])
                doble = re.search(r'^(.+?) (\d+) \1$', equipo)
                ultima = anadir(puesto, estado, resto, pagina,
                                nombre=f'{doble.group(1)} {doble.group(2)}' if doble else equipo,
                                club=doble.group(1) if doble else equipo)
            elif es_bloque(texto):
                bloque = texto
            elif ultima and (miembros := relevistas(resto)):
                ultima['relevistas'] = ' / '.join(x for x in [ultima['relevistas'], *miembros] if x)
            else:
                sobrante(texto, pagina, 'línea de relevo no reconocida')
            continue

        if rfen and (f := CLASE_RFEN.search(resto)) and (f.group(4) or estado):
            nombre, nac, club, tiempo, clase, cola = f.groups()
            # Columnas tras la clase: "- 645,00 46,00 645" = RFEN, puntos para la selección (Relevo) y N.I.
            cols = (cola or '').split()
            ni = cols[-1] if cols and re.fullmatch(r'\d{1,4}', cols[-1]) else ''
            seleccion = cols[1] if len(cols) >= 2 and re.fullmatch(r'\d{1,3},\d\d', cols[1]) else ''
            ultima = anadir(puesto, estado, ' '.join(x for x in (tiempo, ni, seleccion) if x), pagina,
                            nombre=apellidos_nombre(nombre.strip()), clase=clase.upper(), anio_nacimiento=nac,
                            club=club.strip())
            continue
        if prueba['relevo'] != 'sí' and (f := CLASE_FINAL.search(resto)) and (f.group(4) or estado):
            nombre, nac, club, tiempo, puntos, record, clase, tramos = f.groups()
            ultima = anadir(puesto, estado, ' '.join(x for x in (tiempo, puntos, record) if x), pagina,
                            nombre=nombre.strip(), clase=clase.upper(), anio_nacimiento=nac, club=club.strip())
            ultima['parciales'] = parciales_de_tramos(tramos.split(), distancias, tiempo)
            continue
        c = CON_CLASE.search(resto)
        p = c or SIN_CLASE.search(resto)
        if p:
            if c:
                nombre, clase, nac, cola = c.group(1), (c.group(2) or c.group(3)).replace(' ', ''), c.group(4) or '', c.group(5) or ''
            else:
                nombre, clase, nac, cola = p.group(1), '', p.group(2) or '', p.group(3) or ''
            t = TIEMPO.search(cola)
            if t or estado:
                club = re.sub(r'[\s-]+$', '', cola[:t.start()] if t else COLA_CLUB.sub('', cola), count=1)
                ultima = anadir(puesto, estado, cola[t.start():] if t else '', pagina,
                                nombre=re.sub(r'^\*', '', nombre, count=1), clase=clase.upper(),
                                anio_nacimiento=nac.replace(' ', '', 1), club=club)
                continue
        if es_bloque(texto):
            bloque = texto
        else:
            if puesto or estado:
                ultima = None
            sobrante(texto, pagina, 'línea con aspecto de resultado no reconocida')

    def entero(s):
        m = re.match(r'\d+', s)
        return int(m.group(0)) if m else 0

    for f in filas:
        f['parciales'] = ' | '.join(sorted(f['parciales'].split(' | '), key=entero))

    # Si tras el puesto n (compartido por k) no viene el n+k, falta alguna fila.
    grupos: dict[str, list[int]] = {}
    for f in filas:
        if f['posicion']:
            grupos.setdefault(f"{f['prueba']}|{f['clasificacion']}", []).append(int(f['posicion']))
    for clave, puestos in grupos.items():
        puestos.sort()
        falta = next((i for i, n in enumerate(puestos) if n != i + 1 and (i == 0 or n != puestos[i - 1])), -1)
        if falta >= 0:
            dudosas.append({'pagina': '', 'motivo': 'posible resultado perdido (salto en los puestos)',
                            'texto': f"{clave.replace('|', ' ', 1)}: antes del puesto {puestos[falta]}"})
    return {'meta': meta, 'filas': filas, 'dudosas': dudosas}
