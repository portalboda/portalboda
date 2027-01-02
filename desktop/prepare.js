/* Copia las pantallas web dentro de la app antes de empaquetar (sin logo ni marca de terceros). */
const fs = require('fs'), path = require('path');
const out = path.join(__dirname, 'app', 'clips');
fs.rmSync(path.join(__dirname, 'app'), { recursive: true, force: true });
fs.cpSync(path.join(__dirname, '..', 'clips'), out, { recursive: true });
fs.mkdirSync(path.join(__dirname, 'bin'), { recursive: true });
