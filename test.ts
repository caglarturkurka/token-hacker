import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {analyze,compact} from './src/core.ts';
const run=(...args:string[])=>spawnSync(process.execPath,['src/cli.ts',...args],{encoding:'utf8'});
test('demo dedup, read repeats, no content',()=>{
 const r=run('demo','--json');
 assert.equal(r.status,0);
 assert.ok(!r.stdout.includes('PRIVATE_FIXTURE'));
 const x=JSON.parse(r.stdout);
 assert.equal(x.usage.total.total,640);
 assert.equal(x.stats.duplicates,1);
 assert.equal(x.repeatReadSignals,1);
 assert.equal(x.synthetic,true);
});
test('malformed, incomplete, conflicting snapshots and negative values',async t=>{
 const dir=mkdtempSync(join(tmpdir(),'th-'));
 t.after(()=>rmSync(dir,{recursive:true,force:true}));
 const path=join(dir,'sample.jsonl');
 const line=(n:number,id?:string)=>JSON.stringify({type:'assistant',message:{id,usage:{input_tokens:10,output_tokens:n}}});
 writeFileSync(path,['{',line(-1,'a'),line(1),line(4,'b'),line(7,'b')].join('\r\n'));
 const x=await analyze([{path,project:'P0'}]);
 assert.equal(x.stats.malformed,1);
 assert.equal(x.stats.invalidOrMissing,1);
 assert.equal(x.stats.missingId,1);
 assert.equal(x.stats.conflicts,1);
 assert.equal(x.usage.total?.total,17);
 const res=run('report','--path',dir,'--json');
 assert.equal(JSON.parse(res.stdout).requests,1);
 assert.ok(!res.stdout.includes(dir));
});
test('preserves errors and arbitrary lines',()=>{
 const s='Error: fail\n'.repeat(20)+'PASS warning\n'.repeat(10)+'plain\n'.repeat(10);
 assert.equal(compact(s),s);
});
test('compacts consecutive successes only',()=>{
 const s='PASS same.test.ts\n'.repeat(20)+'FAIL different\n';
 assert.equal(compact(s),'PASS same.test.ts\n[repeated 19 more times]\nFAIL different\n');
});
test('unknown command and missing file fail',()=>{
 assert.equal(run('unknown').status,1);
 assert.equal(run('report','--path','missing.jsonl').status,1);
});
test('empty selection returns 2',()=>assert.equal(run('report','--path','src').status,2));
