// 震盪束離線預覽：直接跑 AzrShock.ush（HLSL 轉 GLSL，雲端瀏覽器畫），鏡頭離光束約 125 公尺。色調照 Unreal 的 ACES 近似（太亮的藍會洗白，1/1 跟遊戲電腦的影片對過），定案前一定要進遊戲看。底圖用遊戲雷雨天的停格
// 用法：node shock_preview.mjs <AzrShock.ush> <輸出.png> [只看哪幾個鏡頭，逗號隔開] [晴天底圖.png]。改了畫法一定要全部鏡頭都看：只看晴天，漏掉雷雨天的扇形（1/1）
import {createRequire} from 'module'; import fs from 'fs'; const {chromium}=createRequire('/')('playwright');
const [,,src,out,pick='',back='']=process.argv; let s=fs.readFileSync(src,'utf8');
s=s.replace(/\/\/[^\n]*/g,'').replace(/#include[^\n]*|#pragma[^\n]*/g,''); s=s.slice(0,s.indexOf('float4 AzrShock_Charge('));
s=s.replace(/static const/g,'SC').replace(/\bconst /g,'').replace(/SC/g,'const').replace(/\[(loop|branch|unroll|flatten)\]/g,'').replace(/float([234])/g,'vec$1').replace(/\blerp\b/g,'mix').replace(/\bfrac\b/g,'fract').replace(/\bsaturate\(/g,'sat(').replace(/\batan2\b/g,'atan');
s=s.replace(/\(int (\w) = 0; \1 < ([A-Z_]+|\d+); \1\+\+\)/g,'(float $1 = 0.0; $1 < float($2); $1 += 1.0)').replace(/\b([ik]) == (\d)\b/g,'$1 == $2.0').replace(/\b([ik]) == \1/g,'$1');
s=s.replace(/dot\(b\.rgb, 1\.0\)/g,'(b.r+b.g+b.b)');
s=s.replace(/vec([234]) (\w+) = 0\.0;/g,'vec$1 $2 = vec$1(0.0);').replace(/return 0\.0;/g,'return vec4(0.0);').replace(/bool\b/g,'bool');
const fs_=`#version 300 es
precision highp float; precision highp int; out vec4 o_; uniform vec2 Rz; uniform float Ag,Kk; uniform vec3 Cam; uniform vec2 Apex; uniform sampler2D Bg;
float sat(float x){return clamp(x,0.,1.);} vec2 sat(vec2 x){return clamp(x,0.,1.);} vec3 sat(vec3 x){return clamp(x,0.,1.);} float smoothstep_(float a,float b,float x){return smoothstep(a,b,x);}
#define smoothstep(a,b,x) ss_(a,b,x)
float ss_(float a,float b,float x){float t=clamp((x-(a))/((b)-(a)),0.,1.);return t*t*(3.-2.*t);}
#define step(a,b) ((b)>=(a)?1.0:0.0)
${s}
vec3 inv(vec3 c){vec3 y=min(pow(c/.80,vec3(2.2)),vec3(.97));vec3 A=1.-.983729*y,B=.0245786-.432951*y,C=-.000090537-.238081*y;return (-B+sqrt(B*B-4.*A*C))/(2.*A)/1.05;}
vec3 tone(vec3 c){c*=1.05;c=vec3(dot(c,vec3(.59719,.35458,.04823)),dot(c,vec3(.07600,.90834,.01566)),dot(c,vec3(.02840,.13383,.83777)));c=(c*(c+.0245786)-.000090537)/(c*(.983729*c+.432951)+.238081);c=vec3(dot(c,vec3(1.60475,-.53108,-.07367)),dot(c,vec3(-.10208,1.10813,-.00605)),dot(c,vec3(-.00327,-.07276,1.07602)));return pow(clamp(c,0.,1.),vec3(1./2.2))*.80;}
void main(){ vec2 uv=gl_FragCoord.xy/Rz; float T=tan(radians(27.0)), as=Rz.y/Rz.x; vec2 n=(uv*2.-1.)*vec2(T,T*as), ap=(Apex*2.-1.)*vec2(T,T*as);
 // 鏡頭：讓砲口（原點）落在畫面 Apex 的位置
 vec3 f0=normalize(-Cam), up0=vec3(0,0,1), r0=normalize(cross(f0,up0)), u0=cross(r0,f0); vec3 a=normalize(vec3(ap,1.)); // 相機座標裡砲口的方向
 vec3 z=vec3(0,0,1); vec3 v=cross(a,z); float c=dot(a,z); vec3 p=normalize(vec3(n,1.)); vec3 q=p*c+cross(v,p)+v*dot(v,p)/(1.+c); vec3 D=normalize(r0*q.x+u0*q.y+f0*q.z);
 vec3 X=vec3(1,0,0),Y=vec3(0,1,0),Zz=vec3(0,0,1); float At,Px=2.*T/Rz.x; vec3 col=inv(texture(Bg,vec2(uv.x,1.-uv.y)).rgb);
 vec4 b=AzrShock_Beam(Cam,D,X,Y,Zz,91.44,30480.,0.,Kk,Ag,1e6,.5,Px,At); col=col*(1.-b.a)+b.rgb; vec4 r=AzrShock_Fronts(Cam,D,X,Y,Zz,91.44,Kk,Ag,1e6,Px,At); col=col*(1.-r.a)+r.rgb; o_=vec4(tone(col),1.); }`;
const W=640,H=360;
// 鏡頭：[名稱, 哪張底, 射出後幾秒, 離砲口, 往右, 往上, 砲口在畫面哪裡]；光束在鏡頭左邊＝往右是正的、在上面＝往上是負的
const ALL=[['sun',1,.7,5535,-95,-101,.82,.60],['r170',0,.1,4700,170,0,.578,.456],['r150',0,.75,4700,145,10,.578,.456],['r110',0,1.75,4400,110,10,.578,.456],['r70',0,2.8,4000,70,10,.578,.456],['r50',0,2.0,4000,48,12,.55,.456],['in25',0,2.0,4000,22,10,.52,.48],
 ['above',0,.9,4700,20,-150,.5,.42],['below',0,.9,4700,30,150,.5,.62],['s450',0,.9,4700,450,40,.55,.5],['s700',0,.9,4700,700,60,.5,.5],
 ['s700b',0,2.3,4300,700,60,.5,.5],['s1000',0,.9,4700,1000,80,.45,.5],['s1400',0,.9,5500,1400,80,.45,.5],['s2400',0,.9,6500,2400,80,.45,.5],['s3500',0,1.5,7500,3500,80,.45,.5],['fade',0,4.5,3900,150,0,.55,.48]];
const T=ALL.filter(v=>!pick||pick.split(',').includes(v[0])).map(v=>({n:v[0],b:v[1],t:v[2],cam:[v[3],v[4],v[5]],ap:[v[6],v[7]],k:v[2]<3?1:Math.max(0,1-(v[2]-3)/8)}));
const bg=back?'data:image/png;base64,'+fs.readFileSync(back).toString('base64'):'';
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}); const p=await b.newPage({viewport:{width:W*3,height:H*Math.ceil(T.length/3)}}); await p.setContent('<body style="margin:0;display:flex;flex-wrap:wrap;background:#000">');
const e=await p.evaluate(async({fs_,bg,V,W,H})=>{const sky=q=>{const d=document.createElement('canvas');d.width=64;d.height=H;const x=d.getContext('2d'),r=x.createLinearGradient(0,0,0,H);q.forEach((v,i)=>r.addColorStop(i/(q.length-1),v));x.fillStyle=r;x.fillRect(0,0,64,H);return d};const ims=[sky(['#9298a0','#888f98','#7c838b','#80868e','#8e939a']),sky(['#3d5688','#5d7cae','#8fb0d4','#6f93bd'])];if(bg){const im=new Image();im.src=bg;await im.decode();ims[1]=im}const c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('webgl2',{preserveDrawingBuffer:true});const S=(t,x)=>{const h=g.createShader(t);g.shaderSource(h,x);g.compileShader(h);if(!g.getShaderParameter(h,g.COMPILE_STATUS))throw new Error(g.getShaderInfoLog(h)+'\n'+x.split('\n').map((l,i)=>(i+1)+': '+l).filter((l,i)=>(g.getShaderInfoLog(h).match(/0:(\d+)/g)||[]).slice(0,4).some(m=>+m.slice(2)==i+1)).join('\n').slice(0,3000));return h};const P=g.createProgram();
 try{g.attachShader(P,S(g.VERTEX_SHADER,'#version 300 es\nvoid main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(p,0,1);}'));g.attachShader(P,S(g.FRAGMENT_SHADER,fs_));}catch(e){return e.message} g.linkProgram(P);if(!g.getProgramParameter(P,g.LINK_STATUS))return g.getProgramInfoLog(P);g.useProgram(P);
 g.bindTexture(g.TEXTURE_2D,g.createTexture());g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR);const u=n=>g.getUniformLocation(P,n);g.uniform2f(u('Rz'),W,H);
 for(const v of V){g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,ims[v.b]);g.uniform1f(u('Ag'),v.t);g.uniform1f(u('Kk'),v.k);g.uniform3f(u('Cam'),...v.cam);g.uniform2f(u('Apex'),...v.ap);g.drawArrays(g.TRIANGLES,0,3);const d=document.createElement('canvas');d.width=W;d.height=H;d.getContext('2d').drawImage(c,0,0);{const q=d.getContext('2d');q.fillStyle='#ff0';q.font='16px sans-serif';q.fillText(v.n+' '+v.t+'s',6,H-8)}document.body.append(d)}return ''},{fs_,bg,V:T,W,H});
if(e)console.log(e);else await p.screenshot({path:out}); await b.close();
