import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const cli=fileURLToPath(new URL('../scripts/harness-slides.mjs',import.meta.url));
const run=args=>new Promise(resolve=>execFile(process.execPath,[cli,...args],{timeout:30000},(error,stdout,stderr)=>resolve({code:error?error.code:0,stdout,stderr})));
const seeHelp=/See: node scripts\/harness-slides\.mjs --help/;

test('a missing required flag is named in words, not as a Node error',async()=>{
  for(const [args,want] of [[['workspace','status'],/^workspace status needs --project DIR\. /m],[['studio'],/^studio needs --project DIR\. /m],[['workspace','save','--project','x'],/^workspace save needs --file FILE and --expected DIGEST\. /m],[['pptx','inspect'],/^pptx inspect needs --file FILE\. /m]]){
    const r=await run(args);assert.equal(r.code,1,args.join(' '));assert.equal(r.stdout,'');assert.match(r.stderr,want);assert.match(r.stderr,seeHelp);assert.doesNotMatch(r.stderr,/argument must be of type/);
  }
});

test('with --json a missing flag is a JSON refusal a caller can correct',async()=>{
  const r=await run(['design','status','--json']),value=JSON.parse(r.stdout);
  assert.equal(r.code,1);assert.equal(value.status,'blocked');assert.equal(value.problems[0].code,'input-invalid');assert.match(value.problems[0].detail,/design status needs --project DIR/);
});

test('an unknown action lists the command\'s actions; an unknown command lists the commands',async()=>{
  const action=await run(['workspace','bogus']);assert.equal(action.code,1);assert.match(action.stderr,/workspace has no action "bogus"\. Its actions: init, save, restore, build, history, status, repair, quality, critique, apply\./);assert.match(action.stderr,seeHelp);
  const none=await run(['workspace']);assert.match(none.stderr,/workspace needs an action\. Its actions: init, /);
  const command=await run(['bogus']);assert.equal(command.code,1);assert.match(command.stderr,/Unknown command "bogus"\. Commands: version, design, .*workspace.*layouts\./);
  const extra=await run(['workspace','status','one','two']);assert.equal(extra.code,1);assert.match(extra.stderr,/Too many arguments: "one", "two" after workspace status\./);
});

test('a command with every required flag still runs, and one with optional flags only is not refused',async()=>{
  const r=await run(['layouts','--limit','1']);assert.equal(r.code,0);assert.ok(Array.isArray(JSON.parse(r.stdout)));
});

test('help labels the Google and apply helpers as legacy, and keeps them',async()=>{
  const r=await run(['--help']),[main,legacy]=r.stdout.split('Legacy (not used by the guidance):');
  assert.ok(legacy,'legacy group present');
  for(const line of ['google snapshot --file-id ID','google copy --file-id ID','google compile | notes','google verify --file','google previews --file-id','workspace apply --project DIR','doctor --google-check'])assert.ok(legacy.includes(line),line);
  assert.doesNotMatch(main,/google snapshot|workspace apply|--google-check/);assert.match(main,/doctor \[--format pptx\|google-slides\]/);
});
