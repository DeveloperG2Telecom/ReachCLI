/**
 * Aguarda as portas 8000 e 5173 ficarem disponíveis.
 * Uso: node wait-ports.js
 */
const net = require('net');

function wait(port, label, timeout = 30000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const tryConnect = () => {
      const s = net.createConnection(port, '127.0.0.1', () => {
        s.end();
        resolve();
      });
      s.on('error', () => {
        s.destroy();
        if (Date.now() - start > timeout) {
          reject(new Error(`Porta ${port} (${label}) não respondeu em ${timeout/1000}s`));
        } else {
          setTimeout(tryConnect, 200);
        }
      });
    };
    tryConnect();
  });
}

(async () => {
  try {
    process.stdout.write('  Verificando portas 8000 e 5173... ');
    await Promise.all([
      wait(8000, 'Backend'),
      wait(5173, 'Frontend')
    ]);
    console.log('OK');
  } catch (e) {
    console.error('\n' + e.message);
    process.exit(1);
  }
})();
