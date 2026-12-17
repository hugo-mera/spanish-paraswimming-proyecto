// API del panel de administración: /api/admin/…
// Todas las rutas, salvo login y estado de sesión, exigen haber iniciado sesión.
import express from 'express';
import { estadoSesion, login, logout, mismoOrigen, requiereSesion } from './auth.js';
import { brutos } from './data.js';
import { ID_ENTRADA, claveNadador, construir, idEntrada, leerTiempo, paraFormulario, validar } from './entradas.js';
import { Conflicto, escribir } from './escritura.js';
import { indice } from './indice.js';
import rutasDatos from './admin-datos.js';
import { detener, ejecutar, estado as estadoScrapers } from './scrapers.js';
import { ESTADOS_SOLICITUD, ID_SOLICITUD, listarSolicitudes, modificarSolicitudes } from './solicitudes.js';

const router = express.Router();

router.use((_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
// Solo JSON y pequeño: un formulario no necesita más de unos cientos de bytes.
router.use(express.json({ limit: '8kb', strict: true }));

router.post('/login', mismoOrigen, login);
router.post('/logout', mismoOrigen, logout);
router.get('/sesion', estadoSesion);

router.use(requiereSesion);

/* ---------- lectura ---------- */

router.get('/competiciones', (_req, res) => {
  const { porComp } = indice();
  res.json(brutos().competiciones
    .map(({ id, nombre, fecha, sede, piscina_m, piscina_origen }) => ({
      id, nombre, fecha: fecha ?? '', sede: sede ?? '', piscina_m: String(piscina_m ?? ''),
      piscina_origen: piscina_origen ?? '', resultados: porComp.get(id) ?? 0,
    }))
    .sort((a, b) => b.fecha.localeCompare(a.fecha)));
});

/** Nadadores cuyo nombre contiene todas las palabras buscadas (sin tildes). Máximo 30. */
router.get('/nadadores', (req, res) => {
  const q = req.query.q;
  if (typeof q !== 'string' || q.length > 100) return res.status(400).json({ error: 'Búsqueda no válida.' });
  const palabras = claveNadador(q).split(' ').filter(Boolean);
  if (!palabras.length) return res.json([]);
  const hallados = [...indice().nadadores.values()]
    .filter((n) => palabras.every((p) => n.busqueda.includes(p)))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    .slice(0, 30)
    .map((n) => {
      const r = n.reciente;
      const f = paraFormulario(r, indice().comps);
      return { clave: n.clave, nombre: n.nombre, entradas: n.entradas.length, sexo: f.sexo, anio_nacimiento: f.anio_nacimiento, club: f.club, clase: f.clase };
    });
  res.json(hallados);
});

/** Todas las entradas individuales de un nadador, de la más reciente a la más antigua. */
router.get('/entradas', (req, res) => {
  const clave = req.query.nadador;
  if (typeof clave !== 'string' || clave.length > 200 || !/^[a-z0-9ç ]+$/.test(clave)) return res.status(400).json({ error: 'Nadador no válido.' });
  const { comps, nadadores } = indice();
  const n = nadadores.get(clave);
  if (!n) return res.json({ nombre: '', entradas: [] });
  const entradas = n.entradas.map((r) => paraFormulario(r, comps)).sort((a, b) => b.fecha_prueba.localeCompare(a.fecha_prueba));
  res.json({ nombre: n.nombre, entradas });
});

/* ---------- escritura ---------- */

const errorValidacion = (res, errores) => res.status(422).json({ error: 'Revisa los campos marcados.', campos: errores });

/** Busca la entrada por su huella en la versión actual del archivo (no en la caché). */
function posicion(json, id) {
  const i = json.resultados.findIndex((r) => r.relevo !== 'sí' && idEntrada(r) === id);
  if (i < 0) throw new Conflicto('La entrada ya no existe o ha cambiado (quizá la ha modificado un scraper). Vuelve a buscarla.');
  return i;
}

router.post('/entradas', mismoOrigen, (req, res) => {
  const { errores, campos } = validar(req.body, brutos().competiciones);
  if (errores) return errorValidacion(res, errores);
  escribir(res, (json) => {
    // La competición se vuelve a buscar en el archivo actual.
    if (campos.comp) campos.comp = json.competiciones.find((c) => c.id === campos.comp.id) ?? campos.comp;
    const nueva = construir(campos);
    json.resultados.push(nueva);
    return { respuesta: { id: idEntrada(nueva) }, registro: { accion: 'alta', despues: nueva } };
  });
});

router.put('/entradas/:id', mismoOrigen, (req, res) => {
  const id = req.params.id;
  if (!ID_ENTRADA.test(id)) return res.status(400).json({ error: 'Entrada no válida.' });
  const { errores, campos } = validar(req.body, brutos().competiciones, { nueva: false });
  if (errores) return errorValidacion(res, errores);
  escribir(res, (json) => {
    const i = posicion(json, id);
    const antes = json.resultados[i];
    if (campos.comp) campos.comp = json.competiciones.find((c) => c.id === campos.comp.id) ?? campos.comp;
    const despues = construir(campos, antes);
    json.resultados[i] = despues;
    return { respuesta: { id: idEntrada(despues) }, registro: { accion: 'edicion', antes, despues } };
  });
});

router.delete('/entradas/:id', mismoOrigen, (req, res) => {
  const id = req.params.id;
  if (!ID_ENTRADA.test(id)) return res.status(400).json({ error: 'Entrada no válida.' });
  escribir(res, (json) => {
    const i = posicion(json, id);
    const [antes] = json.resultados.splice(i, 1);
    return { respuesta: { ok: true }, registro: { accion: 'eliminacion', antes } };
  });
});

/* ---------- solicitudes de tiempos ---------- */

/** ¿Tiene ya el nadador ese tiempo en esa prueba? Para avisar al revisar una solicitud. */
function yaExiste(d) {
  const { comps, nadadores } = indice();
  const n = nadadores.get(claveNadador(d.nombre));
  const ms = leerTiempo(d.tiempo)?.ms;
  const r = n && ms && n.entradas.find((x) => Number(x.tiempo_ms) === ms && String(x.distancia) === d.distancia && x.estilo === d.estilo);
  if (!r) return null;
  const comp = comps.get(r.competicion);
  return { fecha: r.fecha_prueba ?? comp?.fecha ?? '', competicion: comp?.nombre ?? String(r.competicion ?? '') };
}

router.get('/solicitudes', async (req, res) => {
  const filtro = req.query.estado ?? 'pendiente';
  if (typeof filtro !== 'string' || ![...ESTADOS_SOLICITUD, 'todas'].includes(filtro)) return res.status(400).json({ error: 'Estado no válido.' });
  let lista;
  try { lista = await listarSolicitudes(); }
  catch (e) { console.error('Solicitudes:', e); return res.status(500).json({ error: 'No se han podido leer las solicitudes.' }); }
  const cuentas = Object.fromEntries(ESTADOS_SOLICITUD.map((e) => [e, 0]));
  for (const s of lista) cuentas[s.estado] = (cuentas[s.estado] ?? 0) + 1;
  const solicitudes = lista
    .filter((s) => filtro === 'todas' || s.estado === filtro)
    .sort((a, b) => b.recibida.localeCompare(a.recibida))
    .map((s) => ({ ...s, existe: s.estado === 'pendiente' ? yaExiste(s.datos) : null }));
  res.json({ cuentas, solicitudes });
});

/** Busca la solicitud y comprueba que sigue pendiente. */
async function pendiente(id) {
  const s = (await listarSolicitudes()).find((x) => x.id === id);
  if (!s) throw new Conflicto('La solicitud no existe.');
  if (s.estado !== 'pendiente') throw new Conflicto(`La solicitud ya está ${s.estado}.`);
  return s;
}

const marcar = (id, cambios) => modificarSolicitudes((lista) => {
  const s = lista.find((x) => x.id === id);
  if (!s || s.estado !== 'pendiente') throw new Conflicto('La solicitud ya se ha revisado.');
  Object.assign(s, cambios, { revisada: new Date().toISOString() });
});

/** Aceptar: el cuerpo es el formulario de entrada (los datos de la solicitud, quizá corregidos por el administrador). */
router.post('/solicitudes/:id/aceptar', mismoOrigen, async (req, res) => {
  const id = req.params.id;
  if (!ID_SOLICITUD.test(id)) return res.status(400).json({ error: 'Solicitud no válida.' });
  const { errores, campos } = validar(req.body, brutos().competiciones);
  if (errores) return errorValidacion(res, errores);
  let sol;
  try { sol = await pendiente(id); } catch (e) { return res.status(409).json({ error: e.message }); }
  escribir(res, (json) => {
    if (json.resultados.some((r) => r.solicitud === id)) throw new Conflicto('Esta solicitud ya se había añadido.');
    if (campos.comp) campos.comp = json.competiciones.find((c) => c.id === campos.comp.id) ?? campos.comp;
    const base = construir(campos);
    const nueva = { ...base, prueba: base.prueba.replace(' (manual)', ' (solicitud)'), fuente: 'solicitud', url_resultados: sol.url, solicitud: id };
    json.resultados.push(nueva);
    return { respuesta: { id: idEntrada(nueva) }, registro: { accion: 'alta', solicitud: id, despues: nueva } };
  }, (r) => marcar(id, { estado: 'aceptada', entrada: r.id }));
});

router.post('/solicitudes/:id/denegar', mismoOrigen, async (req, res) => {
  const id = req.params.id;
  const motivo = req.body?.motivo ?? '';
  if (!ID_SOLICITUD.test(id)) return res.status(400).json({ error: 'Solicitud no válida.' });
  if (typeof motivo !== 'string' || motivo.length > 300 || /[\u0000-\u001f\u007f]/.test(motivo)) {
    return res.status(422).json({ error: 'Motivo no válido (máximo 300 caracteres).' });
  }
  try {
    await marcar(id, { estado: 'denegada', motivo: motivo.trim() });
    res.json({ ok: true });
  } catch (e) {
    if (e instanceof Conflicto) return res.status(409).json({ error: e.message });
    console.error('Solicitudes:', e);
    res.status(500).json({ error: 'No se ha podido guardar.' });
  }
});

/* ---------- fusionar, competiciones y perfiles ---------- */

router.use(rutasDatos);

/* ---------- importar tiempos (scrapers) ---------- */

router.get('/scrapers', (_req, res) => res.json(estadoScrapers()));

router.post('/scrapers/:id/ejecutar', mismoOrigen, (req, res) => {
  const { modo, simular } = req.body ?? {};
  if (typeof modo !== 'string' || (simular !== undefined && typeof simular !== 'boolean')) {
    return res.status(400).json({ error: 'Petición no válida.' });
  }
  const error = ejecutar(req.params.id, modo, simular === true);
  if (error) return res.status(409).json({ error });
  res.status(202).json(estadoScrapers());
});

router.post('/scrapers/detener', mismoOrigen, (_req, res) => {
  const error = detener();
  if (error) return res.status(409).json({ error });
  res.json(estadoScrapers());
});

// JSON mal formado, demasiado grande, etc.: nunca se devuelve la traza.
router.use((err, _req, res, _next) => {
  const estado = err.status ?? err.statusCode ?? 500;
  res.status(estado >= 400 && estado < 500 ? estado : 500).json({ error: estado === 413 ? 'Datos demasiado grandes.' : 'Petición no válida.' });
});

export default router;
