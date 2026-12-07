import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';

const packageJson=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
const bunLock=await readFile(new URL('../bun.lock',import.meta.url),'utf8');
const workspace=bunLock.slice(bunLock.indexOf('"workspaces"'),bunLock.indexOf('"packages"'));
function readLockSection(section){
  const match=workspace.match(new RegExp('"'+section+'"\\s*:\\s*\\{([^}]*)\\}'));
  if(!match)return {};
  return Object.fromEntries([...match[1].matchAll(/"([^"]+)"\s*:\s*"([^"]+)"/g)].map(([,name,version])=>[name,version]));
}

test('Bun lock root dependencies and devDependencies exactly match package.json',()=>{
  for(const section of ['dependencies','devDependencies'])
    assert.deepEqual(readLockSection(section),packageJson[section]??{},'bun.lock '+section+' must match package.json');
});
