// API del panel: fusionar duplicados, editar competiciones y perfiles de nadador.
// Se monta dentro de /api/admin, después de exigir sesión (ver admin.js).
import express from 'express';
import { mismoOrigen } from './auth.js';
import { TEXTO, fechaValida, texto } from './entradas.js';
import { Conflicto, escribir } from './escritura.js';
import { LISTA, alias, buscar, candidatos, clavePar, claveValida, entidad, fusionar, guardarAlias } from './fusion.js';
import { claveTexto, indice } from './indice.js';
import { CLAVE_NADADOR, perfiles, validarPerfil } from './perfiles.js';

const router = express.Router();

const tipoValido = (t) => typeof t === 'string' && Object.hasOwn(LISTA, t);
const errorLectura = (res, e) => { console.error('Panel:', e); res.status(500).json({ error: 'No se han podido leer los datos.' }); };

/* ---------- fusionar ---------- */

router.get('/fusion/candidatos', async (req, res) => {
  const { tipo } = req.query;
  if (!tipoValido(tipo)) return res.status(400).json({ error: 'Tipo no válido.' });
  try {
    const { descartes } = await alias.leerEnCola();
    res.json(candidatos(tipo, indice(), descartes));
  } catch (e) { errorLectura(res, e); }
});

router.get('/fusion/buscar', (req, res) => {
  const { tipo, q } = req.query;
  if (!tipoValido(tipo) || typeof q !== 'string' || q.length > 100) return res.status(400).json({ error: 'Búsqueda no válida.' });
  res.json(buscar(tipo, q, indice()));
});

/** Fusiona `origen` en `destino` (se conserva el destino) y guarda el alias para los scrapers. */
router.post('/fusion', mismoOrigen, (req, res) => {
  const { tipo, origen, destino } = req.body ?? {};
  if (!tipoValido(tipo) || !claveValida(tipo, origen) || !claveValida(tipo, destino)) return res.status(400).json({ error: 'Datos no válidos.' });
  if (origen === destino) return res.status(422).json({ error: 'Elige dos distintos.' });
  const idx = indice();
  if (!entidad(tipo, origen, idx) || !entidad(tipo, destino, idx)) return res.status(409).json({ error: 'Alguno de los dos ya no existe. Vuelve a cargar la lista.' });
  escribir(res, (json) => {
    let r;
    try { r = fusionar(json, tipo, origen, destino, idx); } catch (e) { throw new Conflicto(e.message); }
    if (!r.cambiados && !r.repetidos) throw new Conflicto('No hay resultados que fusionar: quizá ya se fusionaron. Vuelve a cargar la lista.');
    return {
      respuesta: { cambiados: r.cambiados, repetidos: r.repetidos, alias: r.alias },
      registro: { accion: 'fusion', tipo, origen, destino, cambiados: r.cambiados, repetidos: r.repetidos, alias: r.alias },
    };
  }, async ({ alias: a }) => {
    await alias.modificar((j) => guardarAlias(j, tipo, a));
    if (tipo === 'nadador') {
      // El perfil (nacionalidad, clases) pasa al nadador que se conserva, si este no tiene uno propio.
      await perfiles.modificar((j) => {
        const p = j.perfiles[origen];
        if (!p) return;
        if (!j.perfiles[destino]) j.perfiles[destino] = p;
        delete j.perfiles[origen];
      });
    }
  });
});

/** "No son el mismo": el par deja de proponerse. */
router.post('/fusion/descartar', mismoOrigen, async (req, res) => {
  const { tipo, a, b } = req.body ?? {};
  if (!tipoValido(tipo) || !claveValida(tipo, a) || !claveValida(tipo, b) || a === b) return res.status(400).json({ error: 'Datos no válidos.' });
  try {
    await alias.modificar((j) => { const k = clavePar(tipo, a, b); if (!j.descartes.includes(k)) j.descartes.push(k); });
    res.json({ ok: true });
  } catch (e) { errorLectura(res, e); }
});

router.get('/fusion/alias', async (_req, res) => {
  try {
    const j = await alias.leerEnCola();
    res.json({ nadador: j.nadadores, club: j.clubs, competicion: j.competiciones, descartes: j.descartes.length });
  } catch (e) { errorLectura(res, e); }
});

/** Quita un alias: los scrapers dejan de aplicarlo. No deshace la fusión ya hecha en los resultados. */
router.post('/fusion/alias/quitar', mismoOrigen, async (req, res) => {
  const { tipo, clave } = req.body ?? {};
  if (!tipoValido(tipo) || typeof clave !== 'string' || !/^[a-z0-9ç ]{1,200}$/.test(clave)) return res.status(400).json({ error: 'Datos no válidos.' });
  try {
    await alias.modificar((j) => { j[LISTA[tipo]] = j[LISTA[tipo]].filter((x) => x.clave !== clave); });
    res.json({ ok: true });
  } catch (e) { errorLectura(res, e); }
});

/* ---------- editar competiciones ---------- */

router.put('/competiciones/:id', mismoOrigen, (req, res) => {
  const { id } = req.params;
  if (!/^[A-Za-z0-9-]{1,60}$/.test(id)) return res.status(400).json({ error: 'Competición no válida.' });
  const c = req.body ?? {};
  if (typeof c !== 'object' || Array.isArray(c) || Object.keys(c).some((k) => !['nombre', 'fecha', 'sede', 'piscina_m'].includes(k))
    || ['nombre', 'fecha', 'sede', 'piscina_m'].some((k) => typeof c[k] !== 'string')) {
    return res.status(400).json({ error: 'Datos no válidos.' });
  }
  const v = Object.fromEntries(Object.entries(c).map(([k, x]) => [k, x.trim().replace(/\s+/g, ' ')]));
  const errores = {};
  if (!texto(v.nombre, 150, TEXTO) || v.nombre.length < 3) errores.nombre = 'Nombre obligatorio (sin < > ; = { }).';
  if (!fechaValida(v.fecha)) errores.fecha = 'Fecha no válida.';
  if (!texto(v.sede, 80, TEXTO)) errores.sede = 'Sede no válida.';
  if (!['', '25', '50'].includes(v.piscina_m)) errores.piscina_m = 'Piscina de 25 o 50 m.';
  if (Object.keys(errores).length) return res.status(422).json({ error: 'Revisa los campos marcados.', campos: errores });

  escribir(res, (json) => {
    const comp = json.competiciones.find((x) => x.id === id);
    if (!comp) throw new Conflicto('La competición ya no existe.');
    const antes = { nombre: comp.nombre, fecha: comp.fecha, sede: comp.sede, piscina_m: comp.piscina_m };
    if (String(comp.piscina_m ?? '') !== v.piscina_m) comp.piscina_origen = 'admin';
    Object.assign(comp, { nombre: v.nombre, fecha: v.fecha, sede: v.sede, piscina_m: v.piscina_m, editada_admin: new Date().toISOString() });
    // Orden de la lista: más recientes primero, como la dejan los scrapers.
    json.competiciones.sort((a, b) => (b.fecha ?? '').localeCompare(a.fecha ?? ''));
    return { respuesta: { antes, despues: v }, registro: { accion: 'competicion', id, antes, despues: v } };
  }, async ({ antes }) => {
    // Si cambia el nombre, el scraper de B-Swim debe usar el nuevo al volver a leer sus PDF.
    if (claveTexto(antes.nombre ?? '') !== claveTexto(v.nombre)) {
      await alias.modificar((j) => guardarAlias(j, 'competicion', { clave: claveTexto(antes.nombre ?? ''), de: antes.nombre, a: v.nombre, id }));
    }
  });
});

/* ---------- perfiles de nadador ---------- */

/** Perfil guardado y, como ayuda, las clases que aparecen en sus resultados con sus fechas. */
router.get('/perfiles/:clave', async (req, res) => {
  const { clave } = req.params;
  if (!CLAVE_NADADOR.test(clave)) return res.status(400).json({ error: 'Nadador no válido.' });
  const idx = indice();
  const n = idx.nadadores.get(clave);
  if (!n) return res.status(404).json({ error: 'El nadador no existe.' });
  let p;
  try { p = (await perfiles.leerEnCola()).perfiles[clave] ?? {}; } catch (e) { return errorLectura(res, e); }
  const porClase = new Map();
  for (const r of n.entradas) {
    if (!r.clase) continue;
    const f = r.fecha_prueba ?? idx.comps.get(r.competicion)?.fecha ?? '';
    const x = porClase.get(r.clase) ?? { clase: r.clase, desde: f, hasta: f, n: 0 };
    if (f && (!x.desde || f < x.desde)) x.desde = f;
    if (f > x.hasta) x.hasta = f;
    x.n++;
    porClase.set(r.clase, x);
  }
  const e = entidad('nadador', clave, idx);
  res.json({
    clave, nombre: n.nombre, detalle: e.detalle,
    nacionalidad: p.nacionalidad ?? '', clases: p.clases ?? [],
    deResultados: [...porClase.values()].sort((a, b) => a.desde.localeCompare(b.desde)),
  });
});

router.put('/perfiles/:clave', mismoOrigen, async (req, res) => {
  const { clave } = req.params;
  if (!CLAVE_NADADOR.test(clave)) return res.status(400).json({ error: 'Nadador no válido.' });
  const n = indice().nadadores.get(clave);
  if (!n) return res.status(404).json({ error: 'El nadador no existe.' });
  const { error, perfil } = validarPerfil(req.body);
  if (error) return res.status(422).json({ error });
  try {
    await perfiles.modificar((j) => {
      if (!perfil.nacionalidad && !perfil.clases.length) delete j.perfiles[clave];
      else j.perfiles[clave] = { nombre: n.nombre, ...perfil, actualizado: new Date().toISOString() };
    });
    res.json({ ok: true });
  } catch (e) { errorLectura(res, e); }
});

export default router;
