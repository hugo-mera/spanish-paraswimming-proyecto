// Solicitudes de tiempos ("¿No ves tu tiempo?"): las envía cualquier visitante y las revisa el administrador.
// Se guardan en datos/solicitudes.json, separadas de resultados.tsv (los scrapers no las ven).
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import express from 'express';
import { mismoOrigen } from './auth.js';
import { ARCHIVO } from './data.js';
import { validar } from './entradas.js';

const ARCHIVO_SOLICITUDES = join(dirname(ARCHIVO), 'solicitudes.json');
const MAX_PENDIENTES = 500;             // tope de solicitudes sin revisar (protege el disco ante abusos)
const MAX_POR_IP = 5;                   // solicitudes por IP…
const VENTANA_IP_MS = 60 * 60 * 1000;   // …cada hora

export const ID_SOLICITUD = /^[0-9a-f]{16}$/;
export const ESTADOS_SOLICITUD = ['pendiente', 'aceptada', 'denegada'];

const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/; // se permiten saltos de línea en el comentario
const CORREO = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9.-]{1,180}\.[A-Za-z]{2,}$/;

/* ---------- archivo ---------- */

function leer() {
  if (!existsSync(ARCHIVO_SOLICITUDES)) return [];
  const json = JSON.parse(readFileSync(ARCHIVO_SOLICITUDES, 'utf8'));
  if (!Array.isArray(json?.solicitudes)) throw new Error(`${ARCHIVO_SOLICITUDES} no tiene el formato esperado.`);
  return json.solicitudes;
}

function guardar(solicitudes) {
  const tmp = `${ARCHIVO_SOLICITUDES}.tmp`;
  writeFileSync(tmp, `{\n"solicitudes": [\n${solicitudes.map((s) => JSON.stringify(s)).join(',\n')}\n]\n}\n`);
  renameSync(tmp, ARCHIVO_SOLICITUDES);
}

let cola = Promise.resolve();
/** Lee, aplica `cambio(lista)` y guarda, de uno en uno. Si `cambio` lanza un error no se escribe nada. */
export function modificarSolicitudes(cambio) {
  const tarea = cola.then(() => {
    const lista = leer();
    const respuesta = cambio(lista);
    guardar(lista);
    return respuesta;
  });
  cola = tarea.catch(() => {});
  return tarea;
}

export const listarSolicitudes = () => cola.then(leer);

/* ---------- validación ---------- */

/** Enlace a los resultados: solo http(s), sin usuario ni contraseña y con un dominio de verdad. */
export function urlValida(u) {
  if (typeof u !== 'string' || u.length > 500 || CONTROL.test(u) || /\s/.test(u)) return null;
  let url;
  try { url = new URL(u); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname)) return null;
  return url.href;
}

/** Campos del formulario público. El resto de los que pide validar() se fijan aquí. */
const CAMPOS_PUBLICOS = ['nombre', 'sexo', 'anio_nacimiento', 'club', 'clase', 'distancia', 'estilo', 'piscina_m', 'tiempo',
  'fecha_prueba', 'competicion_nombre', 'sede', 'url', 'contacto', 'comentario', 'crono', 'web'];

function validarSolicitud(cuerpo) {
  if (!cuerpo || typeof cuerpo !== 'object' || Array.isArray(cuerpo)) return { errores: { _: 'Datos no válidos.' } };
  if (Object.keys(cuerpo).some((k) => !CAMPOS_PUBLICOS.includes(k))) return { errores: { _: 'Datos no válidos.' } };
  for (const k of CAMPOS_PUBLICOS) {
    if (k === 'crono' ? cuerpo[k] !== undefined && typeof cuerpo[k] !== 'boolean' : cuerpo[k] !== undefined && typeof cuerpo[k] !== 'string') {
      return { errores: { _: 'Datos no válidos.' } };
    }
  }
  const { url, contacto = '', comentario = '', crono, web: _trampa, ...resto } = cuerpo;
  // Un tiempo solicitado es siempre un tiempo válido (estado OK) y en una competición que no está en la lista.
  const { errores = {}, campos } = validar({ ...resto, estado: 'OK', competicion: '', categoria: '', posicion: '', puntos: '' }, []);
  if (!resto.anio_nacimiento) errores.anio_nacimiento = 'Año de 4 cifras.';
  const enlace = urlValida(url);
  if (!enlace) errores.url = 'Enlace http:// o https:// a los resultados.';
  const correo = contacto.trim();
  if (correo && (correo.length > 120 || !CORREO.test(correo))) errores.contacto = 'Correo no válido.';
  const texto = comentario.trim();
  if (texto.length > 500 || CONTROL.test(texto)) errores.comentario = 'Máximo 500 caracteres.';
  if (crono !== true) errores.crono = 'Solo se aceptan tiempos con cronometraje electrónico.';
  if (Object.keys(errores).length) return { errores };
  return {
    solicitud: {
      // Mismo formato que el formulario del panel: el administrador lo revisa y lo acepta tal cual o corregido.
      datos: {
        nombre: campos.nombre, sexo: campos.sexo, anio_nacimiento: resto.anio_nacimiento.trim(), club: campos.club,
        clase: campos.clase, distancia: campos.distancia, estilo: campos.estilo, piscina_m: campos.piscina_m,
        tiempo: campos.tiempo, estado: 'OK', fecha_prueba: campos.fecha_prueba, competicion: '',
        competicion_nombre: campos.competicion_nombre, sede: campos.sede, categoria: '', posicion: '', puntos: '',
      },
      url: enlace,
      contacto: correo,
      comentario: texto,
    },
  };
}

/* ---------- API pública: POST /api/solicitudes ---------- */

const envios = new Map(); // ip -> [instantes]

export const rutasPublicas = express.Router();
rutasPublicas.use(express.json({ limit: '8kb', strict: true }));

rutasPublicas.post('/', mismoOrigen, async (req, res) => {
  const ip = req.ip ?? '';
  const ahora = Date.now();
  const recientes = (envios.get(ip) ?? []).filter((t) => t > ahora - VENTANA_IP_MS);
  if (recientes.length >= MAX_POR_IP) {
    return res.status(429).json({ error: 'Has enviado varias solicitudes seguidas. Inténtalo de nuevo dentro de un rato.' });
  }
  // Campo trampa: invisible para las personas; si viene relleno es un robot. Se responde como si nada.
  if (req.body?.web) return res.status(201).json({ ok: true });

  const { errores, solicitud } = validarSolicitud(req.body);
  if (errores) return res.status(422).json({ error: 'Revisa los campos marcados.', campos: errores });

  try {
    await modificarSolicitudes((lista) => {
      if (lista.filter((s) => s.estado === 'pendiente').length >= MAX_PENDIENTES) {
        throw Object.assign(new Error('lleno'), { lleno: true });
      }
      lista.push({ id: randomBytes(8).toString('hex'), recibida: new Date().toISOString(), estado: 'pendiente', ...solicitud });
    });
  } catch (e) {
    if (e.lleno) return res.status(503).json({ error: 'Ahora mismo no se admiten más solicitudes. Inténtalo más adelante.' });
    console.error('Solicitudes:', e);
    return res.status(500).json({ error: 'No se ha podido guardar la solicitud.' });
  }
  recientes.push(ahora);
  envios.set(ip, recientes);
  res.status(201).json({ ok: true });
});

rutasPublicas.use((err, _req, res, _next) => {
  const estado = err.status ?? err.statusCode ?? 500;
  res.status(estado >= 400 && estado < 500 ? estado : 500).json({ error: estado === 413 ? 'Datos demasiado grandes.' : 'Petición no válida.' });
});
