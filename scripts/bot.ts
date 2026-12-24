// npm run bot -- <days> <seed,seed> [nodc]
import { Builder, newGame, run, summary } from './botlib';
const days = +(process.argv[2] ?? 40);
for (const seed of (process.argv[3] ?? '1').split(',').map(Number)) {
  const t0 = Date.now();
  const sim = newGame(seed);
  const b = new Builder(sim, true);
  b.centres = process.argv[4] !== 'nodc';
  for (let d = 0; d < days; d += 5) {
    run(sim, Math.min(5, days - d), () => b.act());
    console.log(JSON.stringify(summary(sim)));
  }
  console.log(`seed ${seed}: ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}
