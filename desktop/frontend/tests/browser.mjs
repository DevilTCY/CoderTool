import {chromium} from '@playwright/test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH||undefined,headless:true,args:['--no-sandbox','--disable-dev-shm-usage']});
const page=await browser.newPage({viewport:{width:1440,height:900}});
await page.clock.install();
const errors=[];page.on('pageerror',e=>errors.push(e.message));
const base=path.resolve('dist');
await page.route('https://logstool.test/**',async route=>{const name=new URL(route.request().url()).pathname;const file=path.resolve(base,'.'+(name==='/'?'/index.html':name));if(!file.startsWith(base+path.sep))return route.abort();try{await route.fulfill({body:await fs.readFile(file),contentType:file.endsWith('.js')?'application/javascript':file.endsWith('.css')?'text/css':'text/html'})}catch{await route.fulfill({status:404,body:''})}});
await page.addInitScript(()=>{
 const nodes=Array.from({length:5},(_,i)=>({alias:'node-'+i,host:'192.0.2.'+(10+i),port:22,user:'root',device:'edge-a',timezone:'Asia/Shanghai',logs:['ipplus','ipplus_dhcp','ipplus_dhcp_worker'].map(type=>({type,directory:'/var/log',patterns:['*.log'],timestampRegex:'',timestampLayout:''}))}));
 const view={name:'lab.logger.yaml',path:'C:\\logsTool\\lab.logger.yaml',execDir:'C:\\logsTool',defaultName:'lab.logger.yaml',files:[{name:'lab.logger.yaml',isDefault:true,active:true}],config:{remoteLogDir:'/var/log',outputDir:'C:\\logs',nodes},outputPaths:[]};
 const initialConfig=structuredClone(view.config);
 const savedConfigs={'lab.logger.yaml':structuredClone(initialConfig)};
 const profiles={'release.builder.yaml':{device:'edge-a',projectPath:'/project',branch:'main',files:[{name:'app',path:'bin/app',command:'go build -o bin/app .'}]},'merged.build.yaml':{builder:{device:'edge-a',projectPath:'/project',branch:'main',files:[{name:'app',path:'bin/app',command:'go build -o bin/app .'}]},server:{nodes:[{device:'edge-b',files:[{name:'app',stage:'部署',path:'/opt/app',backupPath:'/backup'}]}]}}};
 view.files.push(...['release.builder.yaml','merged.build.yaml','sync.sync.yaml','packet.dhcp.yaml',...Array.from({length:30},(_,i)=>`extra-${i}.log.yaml`)].map(name=>({name,isDefault:false,active:false})));
 const storedDevices=localStorage.getItem('test.devices');
 const devices=storedDevices?JSON.parse(storedDevices):[{id:'edge-a',host:'192.0.2.10',port:22,user:'root',fingerprint:'SHA256:edge-a-fingerprint'},{id:'edge-b',host:'192.0.2.11',port:22,user:'root',fingerprint:'SHA256:edge-b-fingerprint'}];let events=[];
 window.testCalls=[];window.failNextSave=false;
 const ok=data=>JSON.stringify({ok:true,data});
 window.go={main:{Desktop:{
  Bootstrap:async()=>ok({view,execDir:view.execDir,sshDataDir:'test SSH directory',capabilities:{backendVersion:'test fixture',features:{logCollection:true,configWrite:true,buildDeploy:true}}}),
  PollEvents:async()=>{const r=events.length?events:null;events=[];return JSON.stringify({events:r,hasMore:false})},
  ChooseDirectory:async()=> 'C:\\logs',ChooseConfig:async()=>'',
  Call:async raw=>{
   const req=JSON.parse(raw);window.testCalls.push(req);
   const {method,params}=req;
   if(window.failNextSave&&['config.create','config.save','profiles.save'].includes(method)){window.failNextSave=false;return JSON.stringify({ok:false,error:{message:'测试保存失败\n测试保存失败\n请检查配置'}});}
   switch(method){
    case 'devices.list':return ok({devices});
    case 'devices.save':devices.splice(0,devices.length,...params.devices.map(device=>({...device})));localStorage.setItem('test.devices',JSON.stringify(devices));return ok({devices});
    case 'devices.check':return ok([{state:'ready',message:'连接正常'}]);
    case 'devices.installKey':return ok({state:'ready',message:'公钥安装成功',fingerprint:'SHA256:example-fingerprint'});
    case 'profiles.list':return ok({names:Object.keys(profiles).filter(n=>params.role==='builder'?/\.(build|builder)\.yaml$/.test(n):(/\.server\.yaml$/.test(n)||profiles[n].server?.nodes?.length))});
    case 'profiles.read':return ok({profile:profiles[params.name]});
    case 'profiles.save':profiles[params.name]=params.profile;return ok({name:params.name});
    case 'ssh.check':return ok(nodes.map(n=>({alias:n.alias,state:'ready',message:'SSH 正常'})));
    case 'logs.startDownload':return ok({taskId:'actual-task'});
    case 'logs.cancelDownload':events.push({eventId:1,taskId:'actual-task',type:'log.terminal',timestamp:new Date().toISOString(),payload:{status:'cancelled',message:'已取消'}});return ok({});
    case 'config.template':return ok(params.role==='logger'?{config:structuredClone(initialConfig)}:{profile:params.role==='build'?{builder:{device:'',projectPath:'',branch:'main',files:[]},server:{nodes:[]}}:{}});
    case 'config.create':{
     const suffix={logger:'log',build:'build',sync:'sync',dhcp:'dhcp'}[params.role];
     const name=`${params.prefix}.${suffix}.yaml`;
     if(!params.prefix||view.files.some(file=>file.name===name))return JSON.stringify({ok:false,error:{message:'配置名称无效或同名配置已存在'}});
     if(params.role==='build'&&(!params.profile?.builder?.device||!params.profile?.builder?.projectPath||!params.profile?.builder?.files?.length))return JSON.stringify({ok:false,error:{message:'请填写编译参数'}});
     view.files.push({name,isDefault:false,active:false});
     if(params.role==='logger'){view.name=name;view.config=structuredClone(params.config);savedConfigs[name]=structuredClone(params.config);}
     if(params.role==='build')profiles[name]=structuredClone(params.profile);
     return ok({name,view});
    }
    case 'config.delete':{
     view.files=view.files.filter(file=>file.name!==params.name);
     delete savedConfigs[params.name];delete profiles[params.name];
     if(view.name===params.name){view.name='lab.logger.yaml';view.config=structuredClone(initialConfig);}
     return ok({view});
    }
    case 'config.open':view.name=params.name;view.config=structuredClone(savedConfigs[params.name]||initialConfig);return ok({view});
    case 'config.rename':{
     const old=params.name;const suffix=old.endsWith('.logger.yaml')?'log.yaml':old.split('.').slice(-2).join('.');
     const name=`${params.prefix}.${suffix}`;
     if(view.files.some(f=>f.name===name))return JSON.stringify({ok:false,error:{message:'同名配置已存在'}});
     view.files.find(f=>f.name===old).name=name;
     if(view.name===old)view.name=name;
     if(view.defaultName===old)view.defaultName=name;
     if(savedConfigs[old]){savedConfigs[name]=savedConfigs[old];delete savedConfigs[old];}
     if(profiles[old]){profiles[name]=profiles[old];delete profiles[old];}
     return ok({name,view});
    }
    case 'config.save':view.config=params.config;savedConfigs[view.name]=structuredClone(params.config);return ok({view});
    case 'dhcp.interfaces':return ok({interfaces:[{name:'以太网',index:3,mac:'aa:bb:cc:00:00:01',up:true,v4:['192.0.2.50/24'],v6:['fe80::a8bb:ccff:fe00:1/64']}]});
    case 'dhcp.start':window.dhcpPlan=params;return ok({taskId:'dhcp-run',warnings:['服务端 192.0.2.21 不在本机网卡的网段内。']});
    case 'dhcp.status':{const p=window.dhcpPlan;const results=p.clients.flatMap((c,ci)=>c.steps.map((s,si)=>({seq:ci*10+si+1,client:ci,step:si,ip:c.ip,mac:c.mac,msg:s.msg,expect:s.expect,status:ci===1&&si===0?'timeout':ci===1?'skipped':'pass',actual:ci===1&&si===0?'无响应':s.expect,detail:ci===1&&si===0?'设备抓包没有看到这包请求':'本机收到',dest:'广播 255.255.255.255:67',xid:'0x0a0b0c0d',attempts:1,rttMs:3,at:'10:00:00.000',reply:ci===1?undefined:{kind:s.expect,summary:'yiaddr 192.0.2.1',from:'192.0.2.21:67',via:si===1?'capture':'local',opts:[{code:53,name:'消息类型',text:s.expect,hex:'02'}]}})));return ok({taskId:'dhcp-run',status:'succeeded',message:'完成',seq:999,results,logs:[{seq:1,at:'10:00:00.000',level:'info',text:'本机绑定 0.0.0.0:68'}],summary:{total:results.length,pass:0,fail:0,timeout:1,skipped:1,error:0,cancelled:0,hints:['开启设备抓包可以区分']},elapsed:1200});}
    default:return ok({view});
   }
  }
 }}};
});
// Design-system regressions use the existing isolated Wails fixture above.
async function verifyDesignSystem(){
 await page.clock.resume();
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.goto('https://logstool.test/#/settings');
 const scale=page.getByRole('radiogroup',{name:'界面文字大小'});
 const readType=()=>page.evaluate(()=>{
  const font=selector=>parseFloat(getComputedStyle(document.querySelector(selector)).fontSize);
  return {body:font('body'),title:font('h1'),section:font('h2'),table:font('table'),caption:font('small'),button:font('.nav-link')};
 });
 const setScale=async value=>{
  await page.goto('https://logstool.test/#/settings');
  await scale.getByRole('radio',{name:`${value}%`,exact:true}).click();
  await page.waitForFunction(value=>document.querySelector('[aria-label="界面文字大小"] [aria-checked="true"]')?.textContent===`${value}%`&&Math.abs(parseFloat(getComputedStyle(document.querySelector('h1')).fontSize)-28*value/100)<.05,value);
 };
 await setScale(100);
 const baseType=await readType();
 const baseInputHeight=await page.locator('.search input').evaluate(el=>el.getBoundingClientRect().height);
 for(const value of [90,125]){
  await setScale(value);
  const measured=await readType();
  for(const key of Object.keys(baseType))assert.ok(Math.abs(measured[key]-baseType[key]*value/100)<.05,`${key} must scale to ${value}%`);
 }
 assert.ok(await page.locator('.search input').evaluate(el=>el.getBoundingClientRect().height)>baseInputHeight,'input must grow with its text');
 await page.reload();
 await scale.getByRole('radio',{name:'125%',exact:true}).waitFor();
 assert.equal(await scale.getByRole('radio',{name:'125%',exact:true}).getAttribute('aria-checked'),'true','text scale persists across reload');
 assert.ok(Math.abs((await readType()).title-35)<.05);
 for(const theme of ['浅色','深色']){
  await page.getByRole('radio',{name:theme,exact:true}).first().click();
  for(const size of [{width:1024,height:680},{width:1150,height:768},{width:1151,height:768},{width:1440,height:900}]){
   await page.setViewportSize(size);
   for(const route of ['dashboard','collect','configs','devices','build','settings']){
    await page.goto('https://logstool.test/#/'+route);
    await page.getByRole('heading',{level:1}).waitFor();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${theme} ${route} at ${size.width},125% must not overflow window`);
    const heading=await page.locator('.page-heading').evaluate(el=>({height:el.clientHeight,scroll:el.scrollHeight}));
    assert.ok(heading.scroll<=heading.height+1,`${route} title must fit`);
    if(['devices','configs'].includes(route)){
     const save=page.getByRole('button',{name:route==='devices'?'保存设备':'保存配置',exact:true});
     if(await save.count()){
      await save.scrollIntoViewIfNeeded();
      const bounds=await save.boundingBox();
      assert.ok(bounds&&bounds.y>=0&&bounds.y+bounds.height<=size.height,'save action must remain reachable');
     }
    }
   }
   if(size.width===1024)await page.screenshot({path:path.join(os.tmpdir(),`logstool-design-${theme==='浅色'?'light':'dark'}-125.png`),fullPage:true});
  }
 }
 await page.goto('https://logstool.test/#/build');
 const menu=page.getByRole('button',{name:'收起导航',exact:true});
 assert.equal(await menu.locator('svg').count(),1);
 await menu.click();
 assert.equal(await page.getByRole('button',{name:'展开导航',exact:true}).getAttribute('aria-expanded'),'false');
 await page.getByRole('button',{name:'展开导航',exact:true}).click();
 // A reduced-motion preference takes effect without reloading the application.
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.getByRole('button',{name:'编译文件',exact:true}).click();
 await page.emulateMedia({reducedMotion:'reduce'});
 await page.getByRole('button',{name:'发布目标',exact:true}).click();
 assert.equal(await page.getByRole('button',{name:'发布目标',exact:true}).getAttribute('aria-pressed'),'true');
 const tabMotion=await page.locator('.tabs .thumb').first().evaluate(el=>({transform:el.style.transform,animations:el.getAnimations().length}));
 assert.ok(!tabMotion.transform||tabMotion.transform==='none','reduced tabs must have no sliding transform');
 assert.equal(tabMotion.animations,0);
 const openHeight=await page.evaluate(async()=>{
  document.querySelector('.console-toggle').click();
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  return document.querySelector('.console-body').getBoundingClientRect().height;
 });
 assert.equal(openHeight,200,'reduced console must immediately render the full content');
 await page.locator('.console-toggle').click();
 assert.equal(await page.locator('.console-body').count(),0,'reduced console closes without an exit animation');
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.locator('.console-toggle').click();
 await page.waitForFunction(()=>Math.abs(document.querySelector('.console-body').getBoundingClientRect().height-200)<.1);
 await page.emulateMedia({reducedMotion:'reduce'});
 assert.equal(await page.locator('.console-body').evaluate(el=>el.style.height),'','switching preference replaces animated console with static content');
 await page.locator('.console-toggle').click();
 // Sanitize obsolete or corrupt persisted scale values on the next startup.
 for(const [stored,expected] of [['invalid','100'],['','100'],['200','125'],['20','90']]){
  await page.evaluate(value=>localStorage.setItem('logsTool.scale',value),stored);
  await page.goto('https://logstool.test/#/settings');
  await page.reload();
  await scale.getByRole('radio',{name:`${expected}%`,exact:true}).waitFor();
  assert.equal(await scale.getByRole('radio',{name:`${expected}%`,exact:true}).getAttribute('aria-checked'),'true');
 }
 await setScale(100);
 await page.setViewportSize({width:1440,height:900});
 await page.emulateMedia({reducedMotion:'no-preference'});
 await page.goto('https://logstool.test/#/dashboard');
 console.log('Design system: scale, layout, SVG navigation and reduced motion assertions passed');
}
// Node grouping uses the same isolated Wails fixture; no SSH or user YAML is touched.
async function verifyConfigNodeCards(){
 await page.clock.resume();
 await page.goto('https://logstool.test/#/configs');
 const configs=page.locator('.configs-grid');
 await configs.getByRole('heading',{name:'lab',exact:true}).waitFor();
 const cards=configs.locator('.config-node-card');
 const save=configs.getByRole('button',{name:'保存配置',exact:true});
 assert.equal(await cards.count(),5);
 assert.equal(await configs.locator('.config-node-card[open]').count(),1,'only the first existing node starts expanded');
 assert.equal(await save.isEnabled(),false);
 assert.equal(await cards.first().getByLabel('时区',{exact:true}).isVisible(),false,'secondary settings start folded');
 const finder=configs.getByLabel('快速定位节点',{exact:true});
 await finder.fill('192.0.2.13');
 const links=configs.getByRole('navigation',{name:'节点快速定位'});
 assert.equal(await links.getByRole('button').count(),1);
 await links.getByRole('button',{name:'node-3',exact:true}).click();
 assert.equal(await cards.nth(3).getAttribute('open'),'');
 assert.equal(await cards.first().getAttribute('open'),'','locating another node keeps the first open');
 assert.equal(await save.isEnabled(),false,'searching and folding never mark the config dirty');
 await cards.nth(3).getByLabel('远端日志路径',{exact:true}).fill('/edited/node-3');
 await cards.nth(3).locator(':scope > summary').focus();
 await cards.nth(3).locator(':scope > summary').press('Enter');
 await page.waitForFunction(()=>!document.querySelectorAll('.config-node-card')[3].open);
 await cards.nth(3).locator(':scope > summary').press('Space');
 await cards.nth(3).getByLabel('远端日志路径',{exact:true}).waitFor({state:'visible'});
 assert.equal(await cards.nth(3).getByLabel('远端日志路径',{exact:true}).inputValue(),'/edited/node-3','keyboard collapse preserves edits');
 await finder.fill('not-a-node');
 assert.equal(await cards.count(),5,'search filters shortcuts, never the editable cards');
 await finder.fill('');
 // Invalid rules in a folded node must be revealed, and failed validation must not save.
 const rules=cards.nth(3).getByLabel('文件匹配规则（每行一条）',{exact:true}).first();
 await rules.fill('');
 await cards.nth(3).locator(':scope > summary').click();
 const savesBefore=await page.evaluate(()=>window.testCalls.filter(c=>c.method==='config.save').length);
 await save.click();
 const error=page.getByRole('dialog',{name:'操作失败',exact:true});
 await error.waitFor();
 await error.getByRole('button',{name:'关闭',exact:true}).click();
 assert.equal(await cards.nth(3).getAttribute('open'),'');
 assert.equal(await rules.evaluate(el=>document.activeElement===el),true,'closing validation feedback restores the offending field');
 assert.equal(await page.evaluate(()=>window.testCalls.filter(c=>c.method==='config.save').length),savesBefore);
 await rules.fill('*.audit.log');
 // Removing an earlier node preserves the identity and edits of later nodes.
 const retainedId=await cards.nth(3).getAttribute('id');
 await cards.first().getByRole('button',{name:'删除节点',exact:true}).click();
 await page.getByRole('dialog',{name:'删除节点？',exact:true}).getByRole('button',{name:'删除节点',exact:true}).click();
 assert.equal(await cards.count(),4);
 assert.equal(await cards.nth(2).getAttribute('id'),retainedId);
 assert.equal(await cards.nth(2).getByLabel('远端日志路径',{exact:true}).inputValue(),'/edited/node-3');
 await configs.getByRole('button',{name:'＋ 添加节点',exact:true}).click();
 assert.equal(await cards.count(),5);
 assert.equal(await cards.last().getAttribute('open'),'','new nodes start expanded');
 await cards.last().getByLabel('节点别名',{exact:true}).fill('new-edge');
 await save.click();
 await page.waitForFunction(()=>window.testCalls.some(c=>c.method==='config.save'));
 const saved=await page.evaluate(()=>window.testCalls.filter(c=>c.method==='config.save').at(-1).params.config);
 assert.equal(saved.nodes[2].remoteLogDir,'/edited/node-3');
 assert.deepEqual(saved.nodes[2].logs[0].patterns,['*.audit.log']);
 assert.equal(saved.nodes[4].alias,'new-edge');
 assert.deepEqual(Object.keys(saved.nodes[2]).sort(),['alias','host','port','user','device','timezone','logs','remoteLogDir'].sort(),'presentation IDs never enter the saved config');
 // Publish nodes use identical cards and preserve folded optional settings in save payloads.
 await configs.getByRole('button',{name:'merged',exact:true}).click();
 assert.equal(await cards.count(),1);
 const backup=cards.first().getByLabel('备份路径（选填）',{exact:true});
 assert.equal(await backup.isVisible(),false);
 assert.match(await cards.first().locator('.config-more > summary').innerText(),/\/backup/,'folded optional values remain discoverable');
 await cards.first().locator('.config-more > summary').click();
 await backup.fill('/backup/changed');
 await configs.getByRole('button',{name:'添加发布目标',exact:true}).click();
 await cards.last().getByRole('button',{name:'添加发布文件',exact:true}).click();
 await cards.last().getByLabel('发布路径',{exact:true}).fill('/opt/second');
 const secondId=await cards.last().getAttribute('id');
 await cards.first().getByRole('button',{name:'删除发布目标',exact:true}).click();
 assert.equal(await cards.first().getAttribute('id'),secondId);
 assert.equal(await cards.first().getByLabel('发布路径',{exact:true}).inputValue(),'/opt/second');
 await cards.first().locator('.config-more > summary').click();
 await cards.first().getByLabel('备份路径（选填）',{exact:true}).fill('/backup/second');
 await cards.first().locator('.config-more > summary').click();
 for(const theme of ['浅色','深色']){
  await page.getByRole('radio',{name:theme,exact:true}).first().click();
  for(const width of [1024,1440]){
   await page.setViewportSize({width,height:width===1024?680:900});
   await cards.first().getByLabel('发布路径',{exact:true}).focus();
   const bounds=await cards.first().getByLabel('发布路径',{exact:true}).boundingBox();
   const header=await cards.first().locator(':scope > summary').boundingBox();
   assert.ok(bounds&&header&&bounds.y>=header.y+header.height-1,'sticky headers must not hide the focused input');
   const metrics=await cards.first().evaluate(el=>({radius:getComputedStyle(el).borderRadius,padding:getComputedStyle(el.querySelector('.config-node-body')).paddingTop}));
   assert.deepEqual(metrics,{radius:'12px',padding:'16px'});
   await save.scrollIntoViewIfNeeded();
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   await page.screenshot({path:path.join(os.tmpdir(),`logstool-node-cards-${theme==='浅色'?'light':'dark'}-${width}.png`)});
  }
 }
 await save.click();
 await page.waitForFunction(()=>window.testCalls.some(c=>c.method==='profiles.save'&&c.params.name==='merged.build.yaml'));
 const published=await page.evaluate(()=>window.testCalls.filter(c=>c.method==='profiles.save').at(-1).params.profile);
 assert.equal(published.server.nodes.length,1);
 assert.equal(published.server.nodes[0].files[0].path,'/opt/second');
 assert.equal(published.server.nodes[0].files[0].backupPath,'/backup/second');
 assert.equal(published.builder.branch,'main');
 // Reload restores the mock source for the existing regression scenarios below.
 await page.reload();
 await page.getByText('后端已连接',{exact:true}).waitFor();
 await page.goto('https://logstool.test/#/dashboard');
 console.log('Config node cards: grouping, keyboard, location, draft retention, validation and save payload assertions passed');
}
try{
 await page.goto('https://logstool.test/');await page.getByText('后端已连接',{exact:true}).waitFor();
 await verifyDesignSystem();
 await verifyConfigNodeCards();
 assert.equal(await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'服务器管理',exact:true}).count(),0);
 await page.getByRole('textbox',{name:'搜索页面、节点'}).fill('服务器');
 assert.equal(await page.locator('.search-results button').count(),0);
 await page.getByRole('textbox',{name:'搜索页面、节点'}).fill('node-0');
 await page.locator('.search-results').getByRole('button',{name:'node-0 192.0.2.10'}).click();
 await page.getByRole('heading',{level:1,name:'配置管理',exact:true}).waitFor();
 assert.equal(new URL(page.url()).hash,'#/configs');
 await page.goto('https://logstool.test/#/servers');
 await page.waitForURL('https://logstool.test/#/dashboard');
 await page.getByRole('heading',{level:1,name:'工作台',exact:true}).waitFor();
 assert.equal(await page.getByText('已配置服务器',{exact:true}).count(),0);
 assert.equal(await page.getByRole('button',{name:'浏览目录',exact:true}).count(),0);
 assert.equal(await page.evaluate(()=>window.testCalls.some(c=>c.method==='ssh.check')),false);
 for(const theme of ['浅色','深色']){
  await page.getByRole('radio',{name:theme,exact:true}).first().click();
  for(const [url,label] of [['dashboard','工作台'],['collect','日志采集'],['sync','文件同步'],['build','编译与发布'],['dhcp','DHCP 报文模拟'],['devices','设备管理'],['tasks','任务中心'],['configs','配置管理'],['settings','系统设置'],['files','远端目录']]){
   await page.goto('https://logstool.test/#/'+url);await page.getByRole('heading',{level:1,name:label,exact:true}).waitFor();
   await page.screenshot({path:path.join(os.tmpdir(),`logstool-react-${theme==='浅色'?'light':'dark'}-${url}.png`),fullPage:true});
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${url} horizontal overflow`);
  }
 }
 await page.goto('https://logstool.test/#/configs');
 const configs=page.locator('.configs-grid');
 await configs.getByRole('heading',{name:'lab',exact:true}).waitFor();
 assert.equal(await page.locator('.page-heading .eyebrow').count(),0);
 assert.deepEqual(await configs.locator('.config-group-toggle span').allTextContents(),['日志收集','文件同步','编译与发布','DHCP报文模拟']);
 assert.equal(await configs.getByText('完整配置与高级选项',{exact:true}).count(),0);
 assert.equal(await configs.locator('.config-node-card').count(),5);
 assert.equal(await configs.getByRole('button',{name:'lab.logger.yaml',exact:true}).count(),0);
 const rules=configs.getByRole('textbox',{name:'文件匹配规则（每行一条）'}).first();
 assert.equal(await rules.inputValue(),'*.log');
 await rules.fill('*.log\n*.log.*.gz');
 await configs.getByRole('button',{name:'重命名 lab',exact:true}).click();
 await configs.getByRole('textbox',{name:'配置文件名称',exact:true}).fill('测试日志');
 await configs.getByRole('textbox',{name:'配置文件名称',exact:true}).blur();
 await configs.getByRole('heading',{name:'测试日志',exact:true}).waitFor();
 assert.equal(await rules.inputValue(),'*.log\n*.log.*.gz','rename must preserve unsaved fields');
 assert.equal(await configs.getByRole('button',{name:'保存配置',exact:true}).isEnabled(),true);
 await configs.getByRole('button',{name:'保存配置',exact:true}).click();
 await page.waitForFunction(()=>window.testCalls.some(c=>c.method==='config.save'));
 await page.locator('.toast').waitFor();
 await page.clock.fastForward(5100);
 assert.equal(await page.locator('.toast').count(),0,'notice expires after five seconds');
 await page.clock.resume();
 const saved=await page.evaluate(()=>window.testCalls.find(c=>c.method==='config.save'));
 assert.deepEqual(saved.params.config.nodes[0].logs[0].patterns,['*.log','*.log.*.gz']);
 await configs.getByRole('button',{name:'重命名 测试日志',exact:true}).click();
 await configs.getByRole('textbox',{name:'配置文件名称',exact:true}).fill('取消重命名');
 await configs.getByRole('textbox',{name:'配置文件名称',exact:true}).press('Escape');
 assert.equal(await configs.getByRole('heading',{name:'测试日志',exact:true}).count(),1);
 let nativeDialogs=0;
 const rejectNative=async dialog=>{nativeDialogs++;await dialog.dismiss()};page.on('dialog',rejectNative);
 const rail=configs.locator('.config-rail');
 const countBefore=await rail.locator('.config-file-name').count();
 const createCallsBefore=await page.evaluate(()=>window.testCalls.filter(c=>c.method==='config.create').length);
 const logToggle=rail.getByRole('button',{name:/日志收集/});
 await logToggle.click();
 assert.equal(await logToggle.getAttribute('aria-expanded'),'false');
 assert.equal(await rail.getByRole('button',{name:'测试日志',exact:true}).isVisible(),false);
 await logToggle.click();
 assert.equal(await rail.getByRole('button',{name:'测试日志',exact:true}).isVisible(),true);
 assert.equal(await rail.getByLabel('新建配置类型').count(),0);
 for(const [id,field] of [['log','默认日志目录'],['sync',null],['build','项目路径'],['dhcp',null]]){
  await configs.getByRole('button',{name:'新建',exact:true}).click();
  await configs.getByLabel('新建配置类型').waitFor();
  if(id!=='log')await configs.getByLabel('新建配置类型').selectOption(id);
  await configs.getByLabel('配置名称',{exact:true}).fill('new-'+id);
  if(field)await configs.getByLabel(field,{exact:true}).waitFor({state:'visible'});
  else await configs.getByText('配置格式待补充',{exact:true}).waitFor({state:'visible'});
  assert.equal(await rail.locator('.config-file-name').count(),countBefore+(['log','sync','build','dhcp'].indexOf(id)),'draft must not enter the rail');
  assert.equal(await rail.getByRole('button',{name:'new-'+id,exact:true}).count(),0);
  assert.equal(await page.locator('.app-dialog:visible').count(),0,'new draft must open inline');
  if(id==='log')await configs.getByLabel('默认输出目录',{exact:true}).fill('C:\\edited-draft');
  if(id==='build'){
   await configs.getByLabel('编译设备',{exact:true}).selectOption('edge-a');
   await configs.getByLabel('项目路径',{exact:true}).fill('/project/draft');
   await configs.getByRole('button',{name:'添加编译命令',exact:true}).click();
   const fileDialog=page.locator('dialog.config-node-dialog');
   await fileDialog.getByRole('heading',{name:'未命名编译命令 1',exact:true}).waitFor();
   await fileDialog.getByLabel('文件名称(编译结果文件名称)',{exact:true}).fill('app');
   await fileDialog.getByLabel('编译目录',{exact:true}).fill('bin/app');
   await fileDialog.getByLabel('命令执行目录',{exact:true}).fill('services/app');
   await fileDialog.getByLabel('编译命令',{exact:true}).fill('go build -o ../../bin/app .');
   await fileDialog.getByRole('button',{name:'保存',exact:true}).click();
   const saveDialog=page.getByRole('dialog',{name:'确认保存编译命令',exact:true});
   await saveDialog.getByRole('button',{name:'确认保存',exact:true}).click();
   await fileDialog.waitFor({state:'hidden'});
   await configs.getByRole('button',{name:'配置 services/app',exact:true}).waitFor();
  }
  await configs.getByRole('button',{name:'保存配置',exact:true}).click();
  await configs.getByRole('heading',{name:'new-'+id,exact:true}).waitFor();
  assert.equal(await rail.getByRole('button',{name:'new-'+id,exact:true}).isVisible(),true);
 }
 assert.equal(await page.evaluate(()=>window.testCalls.filter(c=>c.method==='config.create').length),createCallsBefore+4);
 const createdLog=await page.evaluate(()=>window.testCalls.find(c=>c.method==='config.create'&&c.params.prefix==='new-log'));
 assert.equal(createdLog.params.config.outputDir,'C:\\edited-draft');
 const createdBuild=await page.evaluate(()=>window.testCalls.find(c=>c.method==='config.create'&&c.params.prefix==='new-build'));
 assert.equal(createdBuild.params.profile.builder.files[0].workDir,'services/app');
 const nav=page.getByRole('navigation',{name:'主导航'});
 const dialog=page.getByRole('dialog',{name:'保存配置修改？',exact:true});
 // New drafts protect changes and never write files when discarded.
 await configs.getByRole('button',{name:'新建',exact:true}).click();
 await configs.getByLabel('配置名称',{exact:true}).fill('discard-me');
 await nav.getByRole('button',{name:'设备管理',exact:true}).click();
 await dialog.waitFor();
 assert.equal(await dialog.getByRole('button',{name:'继续编辑',exact:true}).evaluate(el=>document.activeElement===el),true);
 const modalBox=await dialog.boundingBox();assert.ok(modalBox&&Math.abs(modalBox.x+modalBox.width/2-720)<2&&Math.abs(modalBox.y+modalBox.height/2-450)<2,'save dialog should be centered');
 await dialog.press('Escape');
 assert.equal(new URL(page.url()).hash,'#/configs');
 assert.equal(await configs.getByLabel('配置名称',{exact:true}).inputValue(),'discard-me');
 await nav.getByRole('button',{name:'设备管理',exact:true}).click();
 await dialog.getByRole('button',{name:'不保存',exact:true}).click();
 await page.getByRole('heading',{level:1,name:'设备管理',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.testCalls.some(c=>c.method==='config.create'&&c.params.prefix==='discard-me')),false);
 await nav.getByRole('button',{name:'配置管理',exact:true}).click();
 await configs.getByRole('button',{name:'测试日志',exact:true}).click();
 const defaultDirectory=configs.getByLabel('默认日志目录',{exact:true});
 const priorDirectory=await defaultDirectory.inputValue();
 await defaultDirectory.fill('/edited-and-saved');
 await nav.getByRole('button',{name:'任务中心',exact:true}).click();
 await dialog.getByRole('button',{name:'保存并继续',exact:true}).click();
 await page.getByRole('heading',{level:1,name:'任务中心',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.testCalls.filter(c=>c.method==='config.save').at(-1).params.config.remoteLogDir),'/edited-and-saved');
 await nav.getByRole('button',{name:'配置管理',exact:true}).click();
 await defaultDirectory.fill('/failed-save');
 await page.evaluate(()=>window.failNextSave=true);
 await nav.getByRole('button',{name:'文件同步',exact:true}).click();
 await dialog.getByRole('button',{name:'保存并继续',exact:true}).click();
 await page.getByRole('alert').filter({hasText:'测试保存失败'}).waitFor();
 assert.equal(new URL(page.url()).hash,'#/configs','save failure must stop navigation');
 assert.equal(await defaultDirectory.inputValue(),'/failed-save');
 const errorDialog=page.getByRole('dialog',{name:'操作失败',exact:true});
 await errorDialog.waitFor();
 assert.equal(await errorDialog.getByRole('alert').innerText(),'测试保存失败\n请检查配置','errors are merged and deduplicated');
 await page.clock.fastForward(5100);
 assert.equal(await errorDialog.isVisible(),true,'errors never auto-dismiss');
 await errorDialog.press('Escape');
 assert.equal(await errorDialog.isVisible(),true,'error requires explicit dismissal');
 await errorDialog.getByRole('button',{name:'关闭',exact:true}).click();
 await nav.getByRole('button',{name:'文件同步',exact:true}).click();
 await dialog.getByRole('button',{name:'不保存',exact:true}).click();
 await page.getByRole('heading',{level:1,name:'文件同步',exact:true}).waitFor();
 await nav.getByRole('button',{name:'配置管理',exact:true}).click();
 assert.equal(await defaultDirectory.inputValue(),'/edited-and-saved','discard must restore the saved value');
 // Saving a new draft from the navigation dialog publishes exactly once.
 await configs.getByRole('button',{name:'新建',exact:true}).click();
 await configs.getByLabel('配置名称',{exact:true}).fill('save-before-navigation');
 await nav.getByRole('button',{name:'任务中心',exact:true}).click();
 await dialog.getByRole('button',{name:'保存并继续',exact:true}).click();
 await page.getByRole('heading',{level:1,name:'任务中心',exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.testCalls.filter(c=>c.method==='config.create'&&c.params.prefix==='save-before-navigation').length),1);
 await nav.getByRole('button',{name:'配置管理',exact:true}).click();
 await configs.getByRole('button',{name:'new-sync',exact:true}).click();
 const deleteDialog=page.getByRole('dialog',{name:'删除配置？',exact:true});
 await configs.getByRole('button',{name:'删除配置',exact:true}).click();
 await deleteDialog.waitFor();
 await deleteDialog.getByRole('button',{name:'取消',exact:true}).click();
 assert.equal(await rail.getByRole('button',{name:'new-sync',exact:true}).count(),1);
 await configs.getByRole('button',{name:'删除配置',exact:true}).click();
 await deleteDialog.getByRole('button',{name:'删除配置',exact:true}).click();
 await rail.getByRole('button',{name:'new-sync',exact:true}).waitFor({state:'detached'});
 assert.equal(nativeDialogs,0,'configuration flow must use themed dialogs');
 page.off('dialog',rejectNative);
 await configs.getByRole('button',{name:'merged',exact:true}).click();
 await configs.getByRole('heading',{name:'编译参数',exact:true}).waitFor();
 await configs.getByRole('heading',{name:'发布目标',exact:true}).waitFor();
 await configs.getByLabel('代码分支',{exact:true}).fill('release');
 await configs.getByRole('button',{name:'配置 edge-b · 节点 1',exact:true}).click();
 const targetDialog=page.getByRole('dialog',{name:'edge-b · 节点 1',exact:true});
 await targetDialog.getByRole('heading',{name:'edge-b · 节点 1',exact:true}).waitFor();
 assert.equal(await targetDialog.getByLabel('发布设备',{exact:true}).inputValue(),'edge-b');
 await targetDialog.getByRole('button',{name:'配置 app',exact:true}).click();
 const publishFileDialog=page.getByRole('dialog',{name:'app',exact:true});
 await publishFileDialog.getByRole('heading',{name:'app',exact:true}).waitFor();
 assert.equal(await publishFileDialog.getByLabel('备份路径（选填）',{exact:true}).inputValue(),'/backup');
 await publishFileDialog.getByLabel('发布路径',{exact:true}).fill('/opt/release/app');
 await publishFileDialog.getByRole('button',{name:'完成',exact:true}).click();
 await publishFileDialog.waitFor({state:'hidden'});
 await targetDialog.getByRole('button',{name:'完成',exact:true}).click();
 await targetDialog.waitFor({state:'hidden'});
 await configs.getByRole('button',{name:'保存配置',exact:true}).click();
 await page.waitForFunction(()=>window.testCalls.some(c=>c.method==='profiles.save'&&c.params.name==='merged.build.yaml'));
 const merged=await page.evaluate(()=>window.testCalls.find(c=>c.method==='profiles.save'&&c.params.name==='merged.build.yaml'));
 assert.equal(merged.params.profile.builder.branch,'release');
 assert.equal(merged.params.profile.server.nodes[0].files[0].path,'/opt/release/app');
 assert.equal(merged.params.profile.server.nodes[0].files[0].backupPath,'/backup');
 await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'编译与发布',exact:true}).click();
 await page.getByLabel('选择编译配置').selectOption('merged.build.yaml');
 await page.getByRole('checkbox',{name:'app bin/app · go build -o bin/app .'}).waitFor();
 assert.equal(await page.getByRole('checkbox',{name:'merged.build.yaml',exact:true}).isChecked(),true);
 await page.getByRole('navigation',{name:'主导航'}).getByRole('button',{name:'配置管理',exact:true}).click();
 await configs.getByRole('button',{name:'release',exact:true}).click();
 assert.equal(await configs.getByLabel('代码分支',{exact:true}).inputValue(),'main');
 await configs.getByLabel('代码分支',{exact:true}).fill('develop');
 await configs.getByRole('button',{name:'保存配置',exact:true}).click();
 await page.waitForFunction(()=>window.testCalls.some(c=>c.method==='profiles.save'&&c.params.name==='release.builder.yaml'));
 await configs.getByRole('button',{name:'测试日志',exact:true}).click();
 for(const size of [{width:1024,height:680},{width:1440,height:900}]){
  await page.setViewportSize(size);
  assert.equal(await page.locator('main').evaluate(el=>el.scrollHeight>el.clientHeight),false,'config page must not scroll');
  assert.equal(await configs.locator('.config-list-scroll').evaluate(el=>el.scrollHeight>el.clientHeight),true,'long file list should scroll independently');
  assert.equal(await configs.locator('.config-detail-scroll').evaluate(el=>el.scrollHeight>el.clientHeight),true,'log details should scroll independently');
  const positions=await configs.evaluate(el=>{const r=el.getBoundingClientRect();return [r.bottom,innerHeight]});
  assert.ok(positions[0]<positions[1],'config panels should stay within the window');
 }
 const detailScrollBefore=await configs.locator('.config-detail-scroll').evaluate(el=>el.scrollTop);
 await configs.locator('.config-list-scroll').evaluate(el=>el.scrollTop=100);
 assert.equal(await page.locator('main').evaluate(el=>el.scrollTop),0);
 assert.equal(await configs.locator('.config-detail-scroll').evaluate(el=>el.scrollTop),detailScrollBefore);
 await page.setViewportSize({width:1440,height:900});
 await page.screenshot({path:path.join(os.tmpdir(),'logstool-config-management.png')});
 await page.goto('https://logstool.test/#/devices');
 assert.equal(await page.locator('.page-heading .eyebrow').count(),0);
 assert.equal(await page.locator('.devices-grid .rail-list').first().locator('button').count(),2);
 await page.getByRole('button',{name:'edge-b 192.0.2.11'}).dragTo(page.getByRole('button',{name:'edge-a 192.0.2.10'}));
 assert.match(await page.locator('.devices-grid .rail-list').first().locator('button').first().innerText(),/edge-b/);
 await page.getByRole('button',{name:'新建分组'}).click();
 await page.getByRole('textbox',{name:'设备组名称'}).fill('测试设备组');
 await page.getByRole('textbox',{name:'设备组名称'}).blur();
 const group=page.locator('.device-group').first();
 await page.getByRole('button',{name:'edge-a 192.0.2.10'}).dragTo(group.locator('summary'));
 assert.equal(await group.locator('button').count(),1);
 await group.locator('summary').click();
 assert.equal(await group.locator('button').first().isVisible(),false);
 await page.getByRole('button',{name:'向 测试设备组 添加设备'}).click();
 assert.equal(await group.locator('button').count(),2);
 assert.equal(await group.locator('button').last().isVisible(),true);
 await page.getByRole('button',{name:'edge-a 192.0.2.10'}).click({button:'right'});
 await page.getByRole('menuitem',{name:'复制设备配置'}).click();
 await page.locator('.device-root-drop').click({button:'right'});
 await page.getByRole('menuitem',{name:'粘贴设备配置'}).click();
 assert.equal(await page.getByLabel('设备名称').inputValue(),'edge-a-copy-1');
 assert.equal(await page.getByLabel('主机地址').inputValue(),'192.0.2.10');
 await group.locator('summary').click({button:'right'});
 await page.getByRole('menuitem',{name:'粘贴设备配置'}).click();
 assert.equal(await page.getByLabel('设备名称').inputValue(),'edge-a-copy-2');
 assert.equal(await page.getByLabel('所属分组').locator('option:checked').innerText(),'测试设备组');
 assert.equal(await page.locator('.device-form').evaluate(el=>getComputedStyle(el).gridTemplateColumns.split(' ').length),1);
 assert.match(await group.locator('summary').innerText(),/测试设备组/);
 await page.getByRole('button',{name:'安装公钥',exact:true}).click();
 const passwordDialog=page.locator('.password-dialog');
 await passwordDialog.waitFor();
 const box=await passwordDialog.boundingBox();
 assert.ok(box && Math.abs(box.x+box.width/2-720)<2 && Math.abs(box.y+box.height/2-450)<2,'密码弹窗应居中');
 await passwordDialog.getByRole('button',{name:'取消'}).click();
 await page.reload();
 await page.getByRole('heading',{name:'设备管理',exact:true}).waitFor();
 assert.match(await group.locator('summary').innerText(),/测试设备组/);
 assert.equal(await group.locator('button').count(),1);
 await page.getByRole('button',{name:'edge-b 192.0.2.11'}).dragTo(group.locator('summary'));
 assert.deepEqual(await group.locator('.rail-list button').evaluateAll(buttons=>buttons.map(button=>button.textContent?.split('192.')[0])),['edge-a','edge-b']);
 await group.getByRole('button',{name:'edge-b 192.0.2.11'}).dragTo(page.locator('.device-root-drop'));
 await page.setViewportSize({width:1024,height:680});
 await page.getByRole('button',{name:'安装公钥',exact:true}).click();
 await page.locator('.password-dialog input').fill('test-password');
 await page.locator('.password-dialog').getByRole('button',{name:'安装公钥'}).click();
 await page.getByText('公钥安装成功').waitFor();
 assert.equal(await page.locator('main').evaluate(el=>el.scrollHeight>el.clientHeight),false,'安装公钥后页面不应滚动');
 assert.equal(await page.locator('.devices-grid > .panel').last().evaluate(el=>el.scrollHeight>el.clientHeight),false,'安装公钥后连接信息面板不应滚动');
 await page.setViewportSize({width:1440,height:900});
 await group.locator('button').first().dragTo(page.locator('.device-root-drop'));
 assert.equal(await group.locator('button').count(),0);
 await page.getByRole('button',{name:'添加设备'}).click();
 assert.equal(await page.locator('.devices-grid .rail-list').first().locator('button').count(),3);
 const panelBottom=await page.locator('.devices-grid > .panel').first().evaluate(el=>el.getBoundingClientRect().bottom);
 const mainBottom=await page.locator('main').evaluate(el=>el.getBoundingClientRect().bottom);
 assert.ok(mainBottom-panelBottom<60,'设备列表面板应延伸到页面底部');
 await page.goto('https://logstool.test/#/collect');
 await page.getByRole('checkbox',{name:'选择 node-0',exact:true}).check();
 await page.getByRole('button',{name:'开始采集',exact:true}).click();
 await page.waitForFunction(()=>window.testCalls.some(c=>c.method==='logs.startDownload'));
 const call=await page.evaluate(()=>window.testCalls.find(c=>c.method==='logs.startDownload'));
 assert.deepEqual(call.params.picks,[{alias:'node-0',types:['ipplus','ipplus_dhcp','ipplus_dhcp_worker']}]);assert.equal(call.params.start,'');assert.equal(call.params.end,'');
 await page.goto('https://logstool.test/#/tasks');await page.getByRole('button',{name:'取消',exact:true}).click();await page.getByText('已取消',{exact:true}).first().waitFor();
 await page.goto('https://logstool.test/#/dhcp');assert.equal(await page.locator('#page-actions .tag').textContent(),'直连发送 · 中继仅预览');
 assert.equal(await page.locator('#dhcp-pv .dh-route').textContent().then(t=>t.includes('255.255.255.255:67')),true);
 await page.getByLabel('发送接口').selectOption('以太网');
 await page.getByRole('button',{name:/^发送 8 步/}).click();
 await page.locator('#dhcp-run').getByText('已完成').waitFor();
 const dhcpPlan=await page.evaluate(()=>window.dhcpPlan);
 assert.equal(dhcpPlan.protocol,'ipv4');assert.equal(dhcpPlan.iface,'以太网');assert.equal(dhcpPlan.clients.length,4);assert.equal(dhcpPlan.server,'192.0.2.10');
 assert.deepEqual(dhcpPlan.clients[0].steps[1].packet.opts.find(o=>o.code===50),{code:50,ph:'OFFER.yiaddr'});
 assert.equal(await page.locator('#dhcp-run .tag.warn',{hasText:'超时 1'}).count(),1);assert.equal(await page.locator('#dhcp-run .tag',{hasText:'跳过 1'}).count(),1);
 assert.ok(await page.locator('#dhcp-run').getByText('不在本机网卡的网段内').count()>0,'preflight warning shown');
 assert.equal(await page.locator('#dhcp-run table.dh-run .tag.info',{hasText:'抓包'}).count(),3);
 await page.locator('#dhcp-run table.dh-run tr',{hasText:'无响应'}).first().click();await page.locator('#dhcp-run .dh-ov').getByText('设备抓包没有看到这包请求').waitFor();
 await page.locator('#dhcp-run').getByLabel('只看异常').check();assert.equal(await page.locator('#dhcp-run table.dh-run tbody tr').count(),2);
 await page.getByRole('tab',{name:'报文预览'}).click();
 await page.getByRole('button',{name:'IPv6',exact:true}).click();await page.getByRole('button',{name:'中继',exact:true}).click();await page.getByRole('heading',{name:/中继层/}).waitFor();
 assert.match(await page.locator('#dhcp-pv .dh-route').textContent(),/:547/);assert.equal(await page.locator('#dhcp-pv .dh-layer-pv').count(),1);
 await page.locator('#dhcp-ct').getByRole('button',{name:'单独设置'}).first().click();await page.locator('#dhcp-ov').getByLabel('MAC',{exact:true}).fill('02:11:22:00:00:01');
 assert.ok(await page.locator('#dhcp-pv .dh-warn li.danger').count()>0,'private MAC must be flagged when 79 carries it');assert.equal(await page.locator('#dhcp-ct .dh-bad').count(),1);
 await page.goto('https://logstool.test/#/settings');
 assert.equal(await page.getByText('连接与任务安全').count(),0);
 await page.getByRole('heading',{name:'设置',exact:true}).waitFor();
 await page.getByRole('heading',{name:'外观',exact:true}).waitFor();
 await page.getByRole('heading',{name:'本机路径',exact:true}).waitFor();
 await page.getByText('test SSH directory').waitFor();
 await page.getByText('test fixture').waitFor();
 assert.equal(await page.getByRole('heading',{name:'密钥管理',exact:true}).count(),0);
 assert.equal(await page.getByRole('list',{name:'主机指纹'}).count(),0);
 await page.getByRole('button',{name:'深色',exact:true}).click();
 await page.getByRole('button',{name:'110%',exact:true}).click();
 await page.reload();
 await page.getByRole('heading',{name:'设置',exact:true}).waitFor();
 assert.equal(await page.getByRole('button',{name:'深色',exact:true}).getAttribute('aria-pressed'),'true');
 assert.equal(await page.evaluate(()=>localStorage.getItem('logsTool.theme')),'dark');
 assert.equal(await page.getByRole('button',{name:'110%',exact:true}).getAttribute('aria-pressed'),'true');
 assert.equal(await page.evaluate(()=>localStorage.getItem('logsTool.scale')),'110');
 for(const size of [{width:1024,height:680},{width:1440,height:900}]){await page.setViewportSize(size);for(const url of ['dashboard','collect','sync','build','devices','configs','dhcp','settings']){await page.goto('https://logstool.test/#/'+url);await page.locator('h1').waitFor();assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,`${url} @ ${size.width}`)}}
 assert.deepEqual(errors,[]);console.log('PASS: save-only draft publication, collapsible config groups, themed save/discard/delete dialogs, failed-save navigation protection, inline rename and draft retention, matching-rule save payload, independent scroll regions, server menu removal, themed previews, request payloads, task cancellation and DHCP no-send');
}finally{await browser.close()}
