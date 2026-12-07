import { build } from 'esbuild';

await build({
  entryPoints: ['src/player/player.ts'],
  outfile: 'public/player/qml-player.js',
  bundle: true,
  format: 'esm',
  minify: true,
  target: 'es2020',
  platform: 'browser',
});
