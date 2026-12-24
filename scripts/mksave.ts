// Writes a saved game played by the bot, for looking at a busy network.  npx tsx scripts/mksave.ts <days> <seed> <file>
import { writeFileSync } from 'node:fs';
import { serialize } from '../src/sim/save';
import { Builder, newGame, run, summary } from './botlib';
const sim = newGame(+(process.argv[3] ?? 1));
const b = new Builder(sim);
run(sim, +(process.argv[2] ?? 12), () => b.act());
writeFileSync(process.argv[4] ?? 'shots/save.json', serialize(sim));
console.log(JSON.stringify(summary(sim)));
