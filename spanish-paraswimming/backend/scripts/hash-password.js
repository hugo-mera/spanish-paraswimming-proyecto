// Genera el hash de una contraseña para el panel de administración.
// Uso: npm run hash-password -- 'nueva contraseña'   → pega el resultado en HASH_PASSWORD (backend/src/auth.js).
import { hashPassword } from '../src/auth.js';

const password = process.argv[2];
if (!password) {
  console.error("Uso: npm run hash-password -- 'nueva contraseña'");
  process.exit(1);
}
console.log(hashPassword(password));
