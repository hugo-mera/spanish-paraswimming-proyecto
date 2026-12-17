import express from 'express';
import { fileURLToPath } from 'node:url';
import admin from './admin.js';
import { detalleCompeticion, listaCompeticiones } from './competiciones.js';
import { brutos, datos } from './data.js';
import { perfilesPublicos } from './perfiles.js';

const app = express();
const PUERTO = process.env.PORT ?? 3000;

app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin' });
  // Panel de administración: solo scripts y estilos propios (sin inline) y nunca dentro de un iframe.
  if (req.path === '/pages/admin.html') {
    res.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; " +
      "connect-src 'self'; form-action 'self'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'");
  }
  next();
});

// Las páginas piden /api/<ruta>.json, igual que en la web estática publicada (npm run build).
app.use('/api', (req, _res, next) => {
  if (req.method === 'GET' && !req.path.startsWith('/admin/')) req.url = req.url.replace(/\.json(?=\?|$)/, '');
  next();
});

app.use('/api/admin', admin);
app.get('/api/summary', (_req, res) => res.json(datos().totales));

app.get('/api/competitions', (req, res) => {
  const limite = Math.min(Number(req.query.limit) || 50, 200);
  res.json(datos().competiciones.slice(0, limite));
});

// Página de competiciones: lista completa (el filtrado se hace en el navegador) y detalle prueba por prueba.
app.get('/api/competiciones', (_req, res) => res.json(listaCompeticiones()));
app.get('/api/competiciones/:id', (req, res) => {
  const c = detalleCompeticion(req.params.id);
  if (!c) return res.status(404).json({ error: 'Competición no encontrada' });
  res.json(c);
});

// Resultados completos para la página de rankings (el filtrado se hace en el navegador).
// Con los perfiles públicos (nacionalidad e historial de clases) para la ficha y el filtro de nacionalidad.
app.get('/api/results', (_req, res) => res.json({ ...brutos(), perfiles: perfilesPublicos() }));

app.use(express.static(fileURLToPath(new URL('../../frontend', import.meta.url))));

// Solo accesible desde tu propio ordenador mientras no esté publicada.
app.listen(PUERTO, '127.0.0.1', () => console.log(`Web disponible en http://localhost:${PUERTO}`));
