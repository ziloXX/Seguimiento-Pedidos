import { spawn } from 'node:child_process';
import { createServer } from 'vite';
import { build as buildElectron } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdirSync } from 'node:fs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const outDir = path.join(rootDir, 'dist-electron');

mkdirSync(outDir, { recursive: true });

await Promise.all([
  buildElectron({
    entryPoints: [path.join(rootDir, 'electron', 'main.ts')],
    outfile: path.join(outDir, 'main.mjs'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    sourcemap: true,
    external: ['electron', 'pdfjs-dist', 'pdfjs-dist/*']
  }),
  buildElectron({
    entryPoints: [path.join(rootDir, 'electron', 'preload.ts')],
    outfile: path.join(outDir, 'preload.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: true,
    external: ['electron']
  })
]);

const server = await createServer({
  root: rootDir,
  server: { port: 5173 }
});
await server.listen();

const addr = server.httpServer?.address();
const port = typeof addr === 'object' && addr ? addr.port : 5173;
const devUrl = `http://localhost:${port}`;

const electronExe = path.join(
  rootDir,
  'node_modules',
  'electron',
  'dist',
  process.platform === 'win32' ? 'electron.exe' : 'electron'
);

const cleanEnv = {
  ...process.env,
  VITE_DEV_SERVER_URL: devUrl
};
delete cleanEnv.ELECTRON_RUN_AS_NODE;

const child = spawn(electronExe, ['.'], {
  cwd: rootDir,
  stdio: 'inherit',
  env: cleanEnv
});

child.on('close', async (code) => {
  await server.close();
  process.exit(code ?? 0);
});
