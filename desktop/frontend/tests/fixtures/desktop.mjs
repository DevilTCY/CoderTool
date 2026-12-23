// Test-only Wails fixture. Never imported by production code.
export const fixture=()=>{
 const nodes=Array.from({length:5},(_,i)=>({alias:'node-'+i,host:'192.0.2.'+(10+i),port:22,user:'root',device:'edge-a',timezone:'Asia/Shanghai',logs:['ipplus','ipplus_dhcp','ipplus_dhcp_worker'].map(type=>({type,directory:'/var/log',patterns:['*.log'],timestampRegex:'',timestampLayout:''}))}));
 const view={name:'lab.logger.yaml',path:'C:\\logsTool\\lab.logger.yaml',execDir:'C:\\logsTool',defaultName:'lab.logger.yaml',files:[{name:'lab.logger.yaml',isDefault:true,active:true}],config:{remoteLogDir:'/var/log',outputDir:'C:\\logs',nodes},outputPaths:[]};
 const initialConfig=structuredClone(view.config);
 const savedConfigs={'lab.logger.yaml':structuredClone(initialConfig),'extra-0.log.yaml':{...structuredClone(initialConfig),outputDir:'C:\\alt-output',nodes:[{...structuredClone(nodes[0]),alias:'alternate-node',device:'edge-b',logs:[{...structuredClone(nodes[0].logs[0]),type:'audit'}]}]}};
 const profiles={'release.builder.yaml':{device:'edge-a',projectPath:'/project',branch:'main',files:[{name:'app',path:'bin/app',command:'go build -o bin/app .'}]},'merged.build.yaml':{builder:{device:'edge-a',projectPath:'/project',branch:'main',files:[{name:'app',path:'bin/app',command:'go build -o bin/app .'}]},server:{nodes:[{device:'edge-b',files:[{name:'app',stage:'部署',path:'/opt/app',backupPath:'/backup'}]}]}}};
 view.files.push(...['release.builder.yaml','merged.build.yaml','sync.sync.yaml','packet.dhcp.yaml',...Array.from({length:30},(_,i)=>`extra-${i}.log.yaml`)].map(name=>({name,isDefault:false,active:false})));
 const devices=[{id:'edge-a',host:'192.0.2.10',port:22,user:'root'},{id:'edge-b',host:'192.0.2.11',port:22,user:'root'}];let events=[];
 const persisted=sessionStorage.getItem('persistTestBackend')&&sessionStorage.getItem('testBackend');
 if(persisted){const prior=JSON.parse(persisted);Object.assign(view,prior.view);Object.assign(savedConfigs,prior.savedConfigs);Object.assign(profiles,prior.profiles);devices.splice(0,devices.length,...prior.devices);}
 window.testCalls=[];window.previewRequests=[];window.failNextSave=false;
 const ok=data=>{if(sessionStorage.getItem('persistTestBackend'))sessionStorage.setItem('testBackend',JSON.stringify({view,savedConfigs,profiles,devices}));return JSON.stringify({ok:true,data});};
 window.go={main:{Desktop:{
  Bootstrap:async()=>ok({view,execDir:view.execDir,sshDataDir:'test SSH directory',capabilities:{backendVersion:'test fixture',features:{logCollection:true,configWrite:true,buildDeploy:true}}}),
  PollEvents:async()=>{const r=events.length?events:null;events=[];return JSON.stringify({events:r,hasMore:false})},
  ChooseDirectory:async()=> 'C:\\logs',ChooseConfig:async()=>'',
  PreviewDirectory:async(path,recursive)=>{window.previewRequests.push({path,recursive});return [{name:'from-real-preview.log',path:path+'\\from-real-preview.log',size:42,modified:'2026-11-09'}];},
  Call:async raw=>{
   const req=JSON.parse(raw);window.testCalls.push(req);
   const {method,params}=req;
   if(window.failNextSave&&['config.create','config.save','profiles.save','devices.save'].includes(method)){window.failNextSave=false;return JSON.stringify({ok:false,error:{message:'测试保存失败\n测试保存失败\n请检查配置'}});}
   switch(method){
    case 'devices.list':return ok({devices});
    case 'devices.save':devices.splice(0,devices.length,...structuredClone(params.devices));return ok({devices});
    case 'devices.check':return ok(params.ids.map(id=>({alias:id,state:'ready',message:'连接正常'})));
    case 'devices.installKey':return ok({state:'ready',message:'公钥安装成功',fingerprint:'SHA256:example-fingerprint'});
    case 'profiles.list':return ok({names:Object.keys(profiles).filter(n=>params.role==='builder'?/\.(build|builder)\.yaml$/.test(n):(/\.server\.yaml$/.test(n)||profiles[n].server?.nodes?.length))});
    case 'profiles.read':return ok({profile:profiles[params.name]});
    case 'profiles.save':profiles[params.name]=params.profile;return ok({name:params.name});
    case 'ssh.check':return ok(nodes.map(n=>({alias:n.alias,state:'ready',message:'SSH 正常'})));
    case 'logs.startDownload':return ok({taskId:'actual-task'});
    case 'build.start':return ok({taskId:'build-task'});
    case 'build.cancel':case 'logs.cancelDownload':events.push({eventId:1,taskId:params.taskId,type:'log.terminal',timestamp:new Date().toISOString(),payload:{status:'cancelled',message:'已取消'}});return ok({});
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
    case 'config.setDefault':view.defaultName=params.name;view.files.forEach(file=>file.isDefault=file.name===params.name);return ok({view});
    case 'config.delete':{
     view.files=view.files.filter(file=>file.name!==params.name);
     if(view.defaultName===params.name)view.defaultName='';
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
    default:return ok({view});
   }
  }
 }}};
};