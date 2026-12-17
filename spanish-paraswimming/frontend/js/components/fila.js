// Fila reutilizable. Usa textContent: los datos nunca se interpretan como HTML.
// Con `enlace`, la fila entera es un enlace (li > a.fila).
export function fila(titulo, detalle, etiqueta, enlace) {
  const li = document.createElement('li');
  const caja = enlace ? li.appendChild(Object.assign(document.createElement('a'), { href: enlace })) : li;
  caja.className = 'fila';
  const bloque = document.createElement('div');
  for (const [tag, texto] of [['strong', titulo], ['small', detalle]]) {
    bloque.append(Object.assign(document.createElement(tag), { textContent: texto }));
  }
  caja.append(bloque, Object.assign(document.createElement('span'), { className: 'etiqueta', textContent: etiqueta }));
  return li;
}
