// Único punto de contacto con el backend.
async function pedir(ruta, opciones) {
  const r = await fetch(`/api/${ruta}`, opciones);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export const api = {
  resumen: () => pedir('summary'),
  competiciones: (limite) => pedir(`competitions?limit=${limite}`),
};
