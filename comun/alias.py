"""Alias de nadadores, clubs y competiciones (datos/alias.json), compartidos por los tres scrapers.

Los crea el panel de administración de la web al fusionar duplicados ("MIJAS" -> "CN Mijas"). Cada scraper los
aplica a los resultados nuevos antes de compararlos y guardarlos, para que un duplicado ya fusionado no vuelva a
aparecer. alias.json está junto a resultados.tsv (misma carpeta que --datos / DATOS).

Las claves se calculan igual que en la web (backend/src/indice.js y entradas.js):
- nadador: palabras del nombre sin tildes, en minúsculas y ordenadas ("LUQUE, Miguel" == "Miguel LUQUE");
- club y competición: palabras sin tildes y en minúsculas, en su orden ("C.N. Mijas" -> "c n mijas").
"""
from __future__ import annotations

import json
import re
import unicodedata
from collections import Counter
from pathlib import Path


def _sin_tildes(t) -> str:
    t = unicodedata.normalize('NFD', str(t))
    return ''.join(c for c in t if not unicodedata.category(c).startswith('M')).lower()


def clave_nadador(nombre) -> str:
    return ' '.join(sorted(p for p in re.split(r'[^a-zñç0-9]+', _sin_tildes(nombre)) if p))


def clave_texto(t) -> str:
    return ' '.join(p for p in re.split(r'[^a-z0-9]+', _sin_tildes(t)) if p)


class Alias:
    def __init__(self, ruta_datos):
        ruta = Path(ruta_datos).resolve().parent / 'alias.json'
        datos = {}
        if ruta.exists():
            try:
                datos = json.loads(ruta.read_text(encoding='utf-8'))
            except ValueError as e:
                # Mejor parar que importar sin alias y volver a crear duplicados ya fusionados.
                raise SystemExit(f'{ruta} no es un JSON válido ({e}). Arréglalo o bórralo para continuar.')
        self.ruta = ruta
        self.nadadores = {a['clave']: a['a'] for a in datos.get('nadadores', []) if a.get('clave') and a.get('a')}
        self.clubs = {a['clave']: a['a'] for a in datos.get('clubs', []) if a.get('clave') and a.get('a')}
        self.competiciones = {a['clave']: a for a in datos.get('competiciones', []) if a.get('clave') and a.get('a')}
        self.usados = Counter()

    def __len__(self):
        return len(self.nadadores) + len(self.clubs) + len(self.competiciones)

    def nadador(self, nombre: str) -> str:
        a = self.nadadores.get(clave_nadador(nombre)) if nombre else None
        if a and a != nombre:
            self.usados['nadadores'] += 1
            return a
        return nombre

    def club(self, club: str) -> str:
        a = self.clubs.get(clave_texto(club)) if club else None
        if a and a != club:
            self.usados['clubs'] += 1
            return a
        return club

    def nombre_competicion(self, nombre: str) -> str:
        """Nombre de una competición de la lista (B-Swim)."""
        a = self.competiciones.get(clave_texto(nombre)) if nombre else None
        if a and a['a'] != nombre:
            self.usados['competiciones'] += 1
            return a['a']
        return nombre

    def ref_competicion(self, texto: str) -> str:
        """Campo `competicion` de un tiempo sin competición en la lista (WPS, MyParaSwim): el id si se fusionó con
        una competición de la lista; si no, el nombre que se conserva."""
        a = self.competiciones.get(clave_texto(texto)) if texto else None
        if not a:
            return texto
        self.usados['competiciones'] += 1
        return a.get('id') or a['a']

    def aplicar(self, fila: dict) -> dict:
        """Nombre (no en relevos: ahí es el equipo) y club de un resultado. Modifica y devuelve la fila."""
        if fila.get('relevo') != 'sí' and fila.get('nombre'):
            fila['nombre'] = self.nadador(fila['nombre'])
        if fila.get('club'):
            fila['club'] = self.club(fila['club'])
        return fila

    def informe(self) -> str:
        if not len(self):
            return 'Alias: ninguno'
        usados = ', '.join(f'{k}: {v}' for k, v in self.usados.items()) or 'ninguno'
        return f'Alias: {len(self)} definidos · aplicados a {usados}'
