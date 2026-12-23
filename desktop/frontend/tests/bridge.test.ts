import {test} from 'node:test';
import assert from 'node:assert/strict';
import {unwrap,validateRange,timeValue,reduceTask,poll} from '../src/bridge.ts';
test('backend failures remain failures',()=>{assert.throws(()=>unwrap('{"ok":false,"error":{"message":"CONFIG_BUSY"}}'),/CONFIG_BUSY/);assert.deepEqual(unwrap('{"ok":true,"data":{"taskId":"t"}}'),{taskId:'t'})});
test('empty time ranges are preserved and reversed ranges rejected',()=>{assert.equal(timeValue(''),'');assert.throws(()=>validateRange('2026-11-06T13:00','2026-11-06T12:00'),/开始时间/);assert.throws(()=>timeValue('bad'),/无效/)});
test('terminal events affect only their real task',()=>{const tasks=[{id:'a',kind:'日志采集',status:'running',started:'',message:''},{id:'b',kind:'编译',status:'running',started:'',message:''}];const next=reduceTask(tasks,{eventId:1,taskId:'a',type:'log.terminal',timestamp:'',payload:{status:'failed',message:'SSH failed'}});assert.equal(next[0].status,'failed');assert.equal(next[1].status,'running');assert.equal(tasks[0].status,'running')});

test('poll reads the real backend event envelope, including empty queues',async()=>{
  const event={eventId:1,taskId:'a',type:'log.terminal',timestamp:'',payload:{status:'cancelled'}};
  let raw=JSON.stringify({events:null,hasMore:false});
  Object.defineProperty(globalThis,'window',{configurable:true,value:{go:{main:{Desktop:{PollEvents:async()=>raw}}}}});
  try {
    assert.deepEqual(await poll(),[]);
    raw=JSON.stringify({events:[event],hasMore:false});
    assert.deepEqual(await poll(),[event]);
    raw=JSON.stringify({events:{},hasMore:false});
    await assert.rejects(poll(),/事件格式无效/);
  } finally { Reflect.deleteProperty(globalThis,'window'); }
});
