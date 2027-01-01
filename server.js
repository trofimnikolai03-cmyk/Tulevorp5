// Сервер «Город RP» (TULEVO RP). Запуск: node server.js (библиотеки не нужны)
const http=require('http'),crypto=require('crypto'),fs=require('fs'),path=require('path');
const PORT=process.env.PORT||3000,MAX=32;
const DMG={fist:[20,400,3.5],deagle:[25,400,80],ak:[10,100,80],m4:[10,80,80],rpg:[220,1500,200]}; // урон, пауза мс, дальность
// ===== аккаунты: Upstash Redis (если заданы переменные), иначе файл =====
const UP=process.env.UPSTASH_REDIS_REST_URL,TK=process.env.UPSTASH_REDIS_REST_TOKEN,FILE=path.join(__dirname,'accounts.json');
let mem={};try{mem=JSON.parse(fs.readFileSync(FILE))}catch(e){}
async function redis(cmd){const r=await fetch(UP,{method:'POST',headers:{authorization:'Bearer '+TK},body:JSON.stringify(cmd)});const j=await r.json();if(j.error)throw Error(j.error);return j.result}
const dbGet=async k=>UP?JSON.parse(await redis(['GET','acc:'+k])):mem[k];
const dbSet=async(k,v,nx)=>{if(UP)return redis(['SET','acc:'+k,JSON.stringify(v),...(nx?['NX']:[])]);if(nx&&mem[k])return null;mem[k]=v;fs.writeFile(FILE,JSON.stringify(mem),()=>{});return 'OK'};
const hash=(p,salt)=>crypto.scryptSync(p,salt,32).toString('hex'),tries={};
async function api(b){const nick=String(b.nick||'').replace(/[<>]/g,'').trim().slice(0,25),key=nick.toLowerCase(),pass=String(b.pass||'').slice(0,40);
 if(nick.length<3||pass.length<4)return{err:'Заполни всё, пароль от 4 знаков'};
 const t=tries[key]=tries[key]&&Date.now()-tries[key].at<60000?tries[key]:{n:0,at:Date.now()};if(t.n>=8)return{err:'Много попыток, подожди минуту'};
 const data=b.data&&JSON.stringify(b.data).length<2000?b.data:null;let a=await dbGet(key);
 if(b.act=='reg'){const salt=crypto.randomBytes(16).toString('hex');a={salt,hash:hash(pass,salt),data};
  return data&&await dbSet(key,a,true)?{data}:{err:'Такой игрок уже есть, нажми «Войти»'}}
 if(!a)return{err:'Нет такого игрока',none:1};
 if(hash(pass,a.salt)!==a.hash){t.n++;return{err:'Неверный пароль'}}
 if(b.act=='bank'||b.act=='org'){const run=lock.then(async()=>game(b,await dbGet(key),key));lock=run.catch(()=>{});return run}
 if(b.act=='save'&&data){a.data=data;await dbSet(key,a)}
 return{data:a.data}}
function post(req,res){let body='';req.on('data',d=>{body+=d;if(body.length>4000)req.destroy()});req.on('end',async()=>{let out;try{out=await api(JSON.parse(body))}catch(e){console.log('api',e.message);out={err:'Ошибка сервера'}}res.writeHead(200,{'content-type':'application/json','access-control-allow-origin':'*'});res.end(JSON.stringify(out))})}
// ===== банк и организации =====
let lock=Promise.resolve(),orgs={};
const rec=async k=>await dbGet(k),put=(k,v)=>dbSet(k,v);
dbGet('#org').then(o=>orgs=o||{}).catch(()=>{});
const nextCard=async()=>{let n;if(UP)n=await redis(['INCR','cardseq']);else n=mem['#seq']=(mem['#seq']||0)+1;return String(n).padStart(4,'0')};
const view=(no,c)=>({card:no,bal:c.bal,log:c.log});
async function game(b,a,key){const me=String(b.nick).trim();
 if(b.act=='org'){const dir=(process.env.DIRECTOR||'').trim().toLowerCase();
  if(b.sub=='set'){if(key!==dir)return{err:'Только директор может назначать'};const t=String(b.target||'').trim(),r=+b.rank;if(!await dbGet(t.toLowerCase()))return{err:'Нет такого игрока'};
   const old=Object.keys(orgs).find(n=>n.toLowerCase()==t.toLowerCase());if(r&&!old&&!naryad())return{err:'Принимать можно только во время набора'};
   if(r&&orgs[old]!==r&&Object.values(orgs).filter(x=>x==r).length>=({2:2,3:4}[r]||99))return{err:'Мест на это звание нет'};
   const k=Object.keys(orgs).find(n=>n.toLowerCase()==t.toLowerCase())||t;if(r>=2&&r<=4)orgs[k]=r;else delete orgs[k];await put('#org',orgs)}
  return{orgs,director:process.env.DIRECTOR||'',boss:key===dir}}
 const pin=String(b.pin||'');let no=a.card;
 if(b.sub=='has')return{card:no||null};
 if(!/^\d{4}$/.test(pin))return{err:'Пин-код это 4 цифры'};
 if(b.sub=='new'){if(no)return{err:'Карта уже есть: '+no};no=await nextCard();const salt=crypto.randomBytes(8).toString('hex'),c={owner:me,salt,pin:hash(pin,salt),bal:0,log:[]};await put('#'+no,c);a.card=no;await put(key,a);return view(no,c)}
 const c=no&&await rec('#'+no);if(!c)return{err:'Нет карты'};
 const t=tries['pin'+no]=tries['pin'+no]&&Date.now()-tries['pin'+no].at<60000?tries['pin'+no]:{n:0,at:Date.now()};
 if(t.n>=5)return{err:'Карта заблокирована на минуту'};if(hash(pin,c.salt)!==c.pin){t.n++;return{err:'Неверный пин-код'}}
 const sum=Math.floor(+b.sum||0),got=sum-Math.round(sum*.03),add=(x,e)=>{x.log.unshift(e);x.log.length=Math.min(x.log.length,15)};
 if(b.sub=='dep'){if(sum<1000||sum>1e7)return{err:'Минимум $1000'};c.bal+=got;add(c,{t:'dep',sum:got});await put('#'+no,c)}
 if(b.sub=='send'){const to=String(b.to||'').padStart(4,'0'),d=to!==no&&await rec('#'+to);if(!d)return{err:'Нет такой карты'};if(sum<1||sum>c.bal)return{err:'Не хватает денег на счёте'};
  c.bal-=sum;d.bal+=got;add(c,{t:'out',sum,who:to+' '+d.owner});add(d,{t:'in',sum:got,who:no+' '+c.owner});await put('#'+no,c);await put('#'+to,d)}
 return view(no,c)}
const players=new Map();let nextId=1;
const srv=http.createServer((req,res)=>{
 if(req.method=='POST'&&req.url=='/api')return post(req,res);
 fs.readFile(path.join(__dirname,'index.html'),(err,data)=>{
  res.writeHead(200,{'content-type':(err?'text/plain':'text/html')+'; charset=utf-8'});
  res.end(err?'Сервер работает. Положи игру рядом под именем index.html':data)})});
function frame(op,data){const b=Buffer.from(data),n=b.length;let h;
 if(n<126)h=Buffer.from([128|op,n]);else if(n<65536){h=Buffer.from([128|op,126,0,0]);h.writeUInt16BE(n,2)}
 else{h=Buffer.alloc(10);h[0]=128|op;h[1]=127;h.writeBigUInt64BE(BigInt(n),2)}
 return Buffer.concat([h,b])}
const send=(p,o)=>{if(!p.sock.destroyed)p.sock.write(frame(1,JSON.stringify(o)))};
const all=(o,skip)=>{for(const p of players.values())if(p!==skip)send(p,o)};
const num=(v,a,b)=>Number.isFinite(+v)?Math.max(a,Math.min(b,+v)):0;
const pub=p=>({id:p.id,n:p.n,look:p.look});
const hp=(p,dead)=>send(p,{t:'hp',hp:Math.round(p.hp),ar:Math.round(p.ar),dead});
function look(l={}){const col=v=>/^#[0-9a-f]{6}$/i.test(v)?v:Number.isInteger(v)?v&0xffffff:0x2b4575;
 return{shirt:col(l.shirt),pants:col(l.pants),skin:col(l.skin),hair:+l.hair||0,fem:+l.fem||0}}
// розыгрыши: админ пишет в чат /розыгрыш 50000, игроки отвечают +
let raffle=null;
function chat(p,s){const admin=p.auth&&p.auth.toLowerCase()===(process.env.ADMIN||process.env.DIRECTOR||'').trim().toLowerCase();
 if(s.startsWith('/розыгрыш')){if(!admin){send(p,{t:'c',m:'Розыгрыш может запускать только админ'});return true}const sum=Math.floor(+s.split(' ')[1]);
  if(raffle||!(sum>0&&sum<=10000000)){send(p,{t:'c',m:raffle?'Розыгрыш уже идёт':'Пиши так: /розыгрыш 50000'});return true}
  raffle={sum,ids:new Set(),by:p.id};all({t:'ev',m:'РОЗЫГРЫШ $'+sum+'! Напиши + в чат за 60 секунд',at:0});
  setTimeout(()=>{const list=[...raffle.ids].map(i=>players.get(i)).filter(Boolean),w=list[Math.random()*list.length|0];
   if(!w)all({t:'ev',m:'Розыгрыш: участников нет',at:0});else for(const q of players.values())send(q,{t:'ev',m:'Победил '+w.n+': $'+sum,at:0,pay:q===w?sum:0});raffle=null},60000);return true}
 if(s==='+'&&raffle&&p.id!==raffle.by)raffle.ids.add(p.id);return false}
function onMsg(p,m){
 if(m.t=='j'&&!p.checked){p.checked=1;const nick=String(m.n||'').trim();dbGet(nick.toLowerCase()).then(a=>{if(a&&hash(String(m.k||''),a.salt)===a.hash)p.auth=nick}).catch(()=>{}).then(()=>{if(!p.sock.destroyed)onMsg(p,m)});return}
 if(m.t=='j'){if(p.id||players.size>=MAX)return p.sock.end();p.id=nextId++;p.n=String(m.n||'').replace(/[<>\[\]]/g,'').slice(0,25)||'Игрок '+p.id;if(p.auth&&(isDir(p.auth)||Object.keys(orgs).some(n=>n.toLowerCase()==p.auth.toLowerCase())))p.n='[GOS] '+p.n;const nx=(Math.floor(Date.now()/NAR)+1)*NAR;send(p,{t:'ev',m:naryad()?'Сейчас идёт набор в LAPD':'Следующий набор в LAPD',at:naryad()?0:nx});p.look=look(m.look);
  send(p,{t:'hi',id:p.id,players:[...players.values()].map(pub)});all({t:'in',p:pub(p)});players.set(p.id,p);return}
 if(!p.id)return;
 if(m.t=='s'){p.x=num(m.x,-130,200);p.z=num(m.z,-160,240);p.r=num(m.r,-1e4,1e4);p.w=DMG[m.w]?m.w:'fist';
  p.c=typeof m.c=='number'||m.c=='cop'?m.c:0}
 if(m.t=='f'&&Array.isArray(m.v)&&m.v.length==6)all({t:'f',v:m.v.map(v=>num(v,-500,500))},p);
 if(m.t=='c'){const s=String(m.m||'').trim().slice(0,120);if(chat(p,s))return;if(s)all({t:'c',m:p.n+': '+s})}
 if(m.t=='heal'){if(m.a==1)p.ar=Math.min(100,p.ar+50);else p.hp=m.a==2?100:Math.min(100,p.hp+50);hp(p)}
 if(m.t=='h'){const q=players.get(+m.id),[d,cd,range]=DMG[p.w],now=Date.now();
  if(!q||q===p||Math.hypot(p.x-q.x,p.z-q.z)>range)return;
  // гранатомёт задевает нескольких одним взрывом, поэтому пауза считается отдельно для каждой цели
  const key=p.w=='rpg'?q.id:0;if(now-(p.last[key]||0)<cd*.8)return;p.last[key]=now;
  const a=Math.min(q.ar,d);q.ar-=a;q.hp-=d-a;const dead=q.hp<=0;
  if(dead){q.hp=100;q.ar=0;q.x=0;q.z=-25;all({t:'c',m:p.n+' убил '+q.n})}
  hp(q,dead)}}
srv.on('upgrade',(req,sock)=>{const key=req.headers['sec-websocket-key'];if(!key)return sock.destroy();
 sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+
  crypto.createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')+'\r\n\r\n');
 const p={sock,id:0,x:0,z:-25,r:0,c:0,w:'fist',hp:100,ar:0,last:{},seen:Date.now()};let buf=Buffer.alloc(0);
 sock.on('data',d=>{buf=Buffer.concat([buf,d]);p.seen=Date.now();
  while(buf.length>=2){const op=buf[0]&15;let n=buf[1]&127,o=2;
   if(n==126){if(buf.length<4)return;n=buf.readUInt16BE(2);o=4}
   if(n==127||n>8192||!(buf[1]&128))return sock.destroy();
   if(buf.length<o+4+n)return;
   const mask=buf.subarray(o,o+4),data=Buffer.from(buf.subarray(o+4,o+4+n));for(let i=0;i<n;i++)data[i]^=mask[i%4];
   buf=buf.subarray(o+4+n);
   if(op==8)return sock.end(frame(8,''));
   if(op==9)sock.write(frame(10,data));
   if(op==1){try{onMsg(p,JSON.parse(data))}catch(e){}}}});
 p.bye=()=>{clearTimeout(p.t);if(p.id&&players.delete(p.id))all({t:'out',id:p.id})};
 sock.on('close',p.bye);sock.on('end',()=>{p.bye();sock.end()});sock.on('error',()=>sock.destroy())});
setInterval(()=>{for(const p of players.values()){if(Date.now()-p.seen>30000){p.sock.destroy();continue}
 send(p,{t:'w',p:[...players.values()].filter(q=>q!==p).map(q=>[q.id,q.x,q.z,q.r,q.c])})}},100);
// ===== PayDay каждые 40 минут, набор в LAPD каждые 2 часа =====
const PAY=2400000,NAR=7200000,OPEN=900000,isDir=n=>!!n&&n.toLowerCase()===(process.env.DIRECTOR||'').trim().toLowerCase();
const naryad=()=>Date.now()%NAR<OPEN;
let lastPay=Math.floor(Date.now()/PAY),lastNar=Math.floor(Date.now()/NAR),warned=0;
setInterval(()=>{const now=Date.now(),pp=Math.floor(now/PAY),nn=Math.floor(now/NAR),next=(nn+1)*NAR;
 if(pp!==lastPay){lastPay=pp;for(const p of players.values()){const sum=p.auth&&isDir(p.auth)?100000:0;send(p,{t:'ev',m:sum?'PayDay! Зарплата директора $'+sum:'PayDay!',pay:sum,at:now})}}
 if(next-now<=600000&&warned!==nn){warned=nn;all({t:'ev',m:'Скоро набор в LAPD, приходи в департамент к',at:next})}
 if(nn!==lastNar){lastNar=nn;all({t:'ev',m:'Набор в LAPD открыт на 15 минут',at:now})}},10000);
srv.listen(PORT,()=>console.log('Город RP: порт '+PORT));
