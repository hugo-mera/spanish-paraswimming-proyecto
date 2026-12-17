// Único punto de contacto con los datos. Son archivos .json: en la web publicada los genera
// "npm run build" y en local los sirve el servidor Express.
async function pedir(ruta, opciones) {
  const r = await fetch(`/api/${ruta}.json`, opciones);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export const api = {
  resumen: () => pedir('summary'),
  competiciones: async (limite) => (await pedir('competitions')).slice(0, limite),
};
