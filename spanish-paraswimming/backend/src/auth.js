// Acceso al panel de administración: un único usuario estático (por ahora) y sesiones en memoria.
// La contraseña nunca se guarda en claro: solo su hash scrypt con sal aleatoria.
// Para cambiarla: `npm run hash-password -- 'nueva contraseña'` y pega el resultado en HASH_PASSWORD.
import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';

const USUARIO = 'admin';
const HASH_PASSWORD =
  'scrypt$16384$8$1$6akbh95zwg8pydSiScD+sQ==$qTQE7E1mDK1q7jlK0+9S281iSplIVZqUq6XZ5bWez2XDZr30IGZ3U+G+N0APJdqiDqNLw4aqb/4XLLiobh/2GQ==';

const COOKIE = 'sp_admin';
const DURACION_MS = 2 * 60 * 60 * 1000; // la sesión caduca a las 2 horas
const MAX_FALLOS = 5;                    // intentos fallidos permitidos…
const VENTANA_FALLOS_MS = 15 * 60 * 1000; // …cada 15 minutos

const CONTROL = /[\u0000-\u001f\u007f]/;

/** Hash scrypt en formato `scrypt$N$r$p$sal$hash` (base64). Lo usa también scripts/hash-password.js. */
export function hashPassword(password, sal = randomBytes(16)) {
  const N = 16384, r = 8, p = 1;
  const hash = scryptSync(password, sal, 64, { N, r, p });
  return ['scrypt', N, r, p, sal.toString('base64'), hash.toString('base64')].join('$');
}

function passwordCorrecta(password) {
  const [tipo, N, r, p, sal, hash] = HASH_PASSWORD.split('$');
  if (tipo !== 'scrypt') return false;
  const esperado = Buffer.from(hash, 'base64');
  const calculado = scryptSync(password, Buffer.from(sal, 'base64'), esperado.length, { N: +N, r: +r, p: +p });
  return timingSafeEqual(calculado, esperado);
}

// Comparación en tiempo constante también para el usuario (se comparan sus hashes, de igual longitud).
const sha256 = (s) => createHash('sha256').update(s).digest();
const usuarioCorrecto = (u) => timingSafeEqual(sha256(u), sha256(USUARIO));

/** Solo se aceptan cadenas de longitud razonable y sin caracteres de control. */
const credencialValida = (v, max) => typeof v === 'string' && v.length > 0 && v.length <= max && !CONTROL.test(v);

/* ---------- sesiones (en memoria: se pierden al reiniciar el servidor) ---------- */

// Se guarda el hash del token, no el token: ni siquiera un volcado de memoria da una cookie válida.
const sesiones = new Map(); // sha256(token) -> caduca (ms)

function leerCookie(req) {
  for (const parte of String(req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return null;
}

function sesionActiva(req) {
  const token = leerCookie(req);
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const clave = sha256(token).toString('hex');
  const caduca = sesiones.get(clave);
  if (!caduca) return null;
  if (caduca < Date.now()) { sesiones.delete(clave); return null; }
  return clave;
}

function cookie(req, valor, maxAge) {
  const segura = req.secure ? '; Secure' : '';
  return `${COOKIE}=${valor}; HttpOnly; SameSite=Strict; Path=/api/admin; Max-Age=${maxAge}${segura}`;
}

/* ---------- límite de intentos ---------- */

const fallos = new Map(); // ip -> { n, desde }

function bloqueado(ip) {
  const f = fallos.get(ip);
  if (!f) return 0;
  const resta = f.desde + VENTANA_FALLOS_MS - Date.now();
  if (resta <= 0) { fallos.delete(ip); return 0; }
  return f.n >= MAX_FALLOS ? Math.ceil(resta / 1000) : 0;
}

function anotarFallo(ip) {
  const f = fallos.get(ip);
  if (f && f.desde + VENTANA_FALLOS_MS > Date.now()) f.n++;
  else fallos.set(ip, { n: 1, desde: Date.now() });
}

/* ---------- manejadores y middlewares ---------- */

export function login(req, res) {
  const ip = req.ip ?? '';
  const espera = bloqueado(ip);
  if (espera) {
    res.set('Retry-After', String(espera));
    return res.status(429).json({ error: `Demasiados intentos. Vuelve a probar en ${Math.ceil(espera / 60)} min.` });
  }
  const { usuario, password } = req.body ?? {};
  if (!credencialValida(usuario, 64) || !credencialValida(password, 256)) {
    anotarFallo(ip);
    return res.status(400).json({ error: 'Usuario o contraseña incorrectos.' });
  }
  // Se calculan las dos comprobaciones siempre: el tiempo de respuesta no revela si el usuario existe.
  const okUsuario = usuarioCorrecto(usuario);
  const okPassword = passwordCorrecta(password);
  if (!okUsuario || !okPassword) {
    anotarFallo(ip);
    return res.status(401).json({ error: 'Usuario o contraseña incorrectos.' });
  }
  fallos.delete(ip);
  for (const [k, caduca] of sesiones) if (caduca < Date.now()) sesiones.delete(k);
  const token = randomBytes(32).toString('base64url');
  sesiones.set(sha256(token).toString('hex'), Date.now() + DURACION_MS);
  res.set('Set-Cookie', cookie(req, token, DURACION_MS / 1000));
  res.json({ usuario: USUARIO });
}

export function logout(req, res) {
  const clave = sesionActiva(req);
  if (clave) sesiones.delete(clave);
  res.set('Set-Cookie', cookie(req, '', 0));
  res.json({ ok: true });
}

export function estadoSesion(req, res) {
  res.json(sesionActiva(req) ? { usuario: USUARIO } : { usuario: null });
}

export function requiereSesion(req, res, next) {
  if (sesionActiva(req)) return next();
  res.status(401).json({ error: 'Sesión caducada. Vuelve a entrar.' });
}

/**
 * Peticiones que cambian algo: solo desde la propia web (además de la cookie SameSite=Strict)
 * y solo con cuerpo JSON. Impide que otra página envíe formularios en nombre del administrador.
 */
export function mismoOrigen(req, res, next) {
  const origen = req.headers.origin;
  const sitio = req.headers['sec-fetch-site'];
  if (!origen || origen !== `${req.protocol}://${req.headers.host}` || (sitio && sitio !== 'same-origin')) {
    return res.status(403).json({ error: 'Origen no permitido.' });
  }
  if (req.method !== 'DELETE' && !req.is('application/json')) {
    return res.status(415).json({ error: 'Se esperaba JSON.' });
  }
  next();
}
