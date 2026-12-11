import fs from 'node:fs';
import createQuestPlugin from '../src/plugin.mjs';
import describeQuest from '../src/quest.mjs';
const bundle=`((describeQuest) => (${createQuestPlugin})(unbound, logger, setTimeout, clearTimeout, React))(${describeQuest})\n`;
for (const path of ['index.js','dist/bundle.js']) {
  if(process.argv.includes('--check')) {
    if(fs.readFileSync(path,'utf8')!==bundle) throw new Error(path+' is stale; run npm run build');
  } else { fs.mkdirSync('dist',{recursive:true}); fs.writeFileSync(path,bundle); }
}
