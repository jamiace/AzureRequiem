// 震盪束離線預覽：直接跑 AzrShock.ush（HLSL 轉 GLSL，雲端瀏覽器畫），鏡頭離光束約 125 公尺。色調是近似的，定案前一定要進遊戲看
// 用法：node shock_preview.mjs <AzrShock.ush> <輸出.png> [射出後幾秒，例 .5,.7,1.2] [背景圖.png，抬頭顯示照樣留著]
import {createRequire} from 'module'; import fs from 'fs'; const {chromium}=createRequire('/')('playwright');
const [,,src,out,ts='0.45,0.70,0.95,1.20,1.8,2.6',back='/tmp/pvw/bg.png']=process.argv; let s=fs.readFileSync(src,'utf8');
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
vec3 inv(vec3 c){c=pow(c/.80,vec3(2.2));return -log(max(1.-min(c,vec3(.97)),.02))/2.3;} vec3 tone(vec3 c){c=mix(c,vec3(dot(c,vec3(.3,.5,.2))),.10);return pow(1.-exp(-2.3*c),vec3(1./2.2))*.80;}
void main(){ vec2 uv=gl_FragCoord.xy/Rz; float T=tan(radians(25.5)), as=Rz.y/Rz.x; vec2 n=(uv*2.-1.)*vec2(T,T*as), ap=(Apex*2.-1.)*vec2(T,T*as);
 // 鏡頭：讓砲口（原點）落在畫面 Apex 的位置
 vec3 f0=normalize(-Cam), up0=vec3(0,0,1), r0=normalize(cross(f0,up0)), u0=cross(r0,f0); vec3 a=normalize(vec3(ap,1.)); // 相機座標裡砲口的方向
 vec3 z=vec3(0,0,1); vec3 v=cross(a,z); float c=dot(a,z); vec3 p=normalize(vec3(n,1.)); vec3 q=p*c+cross(v,p)+v*dot(v,p)/(1.+c); vec3 D=normalize(r0*q.x+u0*q.y+f0*q.z);
 vec3 X=vec3(1,0,0),Y=vec3(0,1,0),Zz=vec3(0,0,1); float At,Px=2.*T/Rz.x; vec3 col=inv(texture(Bg,vec2(uv.x,1.-uv.y)).rgb);
 vec4 b=AzrShock_Beam(Cam,D,X,Y,Zz,91.44,30480.,0.,Kk,Ag,1e6,.5,Px,At); col=col*(1.-b.a)+b.rgb; vec4 r=AzrShock_Fronts(Cam,D,X,Y,Zz,91.44,Kk,Ag,1e6,Px,At); col=col*(1.-r.a)+r.rgb; o_=vec4(tone(col),1.); }`;
const T=ts.split(',').map(Number), W=960,H=540, V=t=>({cam:[5700-235*t,-88-10*t,-86-22*t],ap:t<.6?[.80,.55]:t<.85?[.82,.60]:t<1.1?[.80,.70]:[.76,.73],k:t<3?1:Math.max(0,1-(t-3)/8)});
const bg='data:image/png;base64,'+fs.readFileSync(back).toString('base64');
const b=await chromium.launch({args:['--use-gl=angle','--use-angle=swiftshader','--enable-unsafe-swiftshader']}); const p=await b.newPage({viewport:{width:W*2,height:H*Math.ceil(T.length/2)}}); await p.setContent('<body style="margin:0;display:flex;flex-wrap:wrap;background:#000">');
const e=await p.evaluate(async({fs_,bg,V,W,H})=>{const im=new Image();im.src=bg;await im.decode();const c=document.createElement('canvas');c.width=W;c.height=H;const g=c.getContext('webgl2',{preserveDrawingBuffer:true});const S=(t,x)=>{const h=g.createShader(t);g.shaderSource(h,x);g.compileShader(h);if(!g.getShaderParameter(h,g.COMPILE_STATUS))throw new Error(g.getShaderInfoLog(h)+'\n'+x.split('\n').map((l,i)=>(i+1)+': '+l).filter((l,i)=>(g.getShaderInfoLog(h).match(/0:(\d+)/g)||[]).slice(0,4).some(m=>+m.slice(2)==i+1)).join('\n').slice(0,3000));return h};const P=g.createProgram();
 try{g.attachShader(P,S(g.VERTEX_SHADER,'#version 300 es\nvoid main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(p,0,1);}'));g.attachShader(P,S(g.FRAGMENT_SHADER,fs_));}catch(e){return e.message} g.linkProgram(P);if(!g.getProgramParameter(P,g.LINK_STATUS))return g.getProgramInfoLog(P);g.useProgram(P);
 g.bindTexture(g.TEXTURE_2D,g.createTexture());g.texImage2D(g.TEXTURE_2D,0,g.RGBA,g.RGBA,g.UNSIGNED_BYTE,im);g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR);const u=n=>g.getUniformLocation(P,n);g.uniform2f(u('Rz'),W,H);
 for(const v of V){g.uniform1f(u('Ag'),v.t);g.uniform1f(u('Kk'),v.k);g.uniform3f(u('Cam'),...v.cam);g.uniform2f(u('Apex'),...v.ap);g.drawArrays(g.TRIANGLES,0,3);const d=document.createElement('canvas');d.width=W;d.height=H;d.getContext('2d').drawImage(c,0,0);document.body.append(d)}return ''},{fs_,bg,V:T.map(t=>({t,...V(t)})),W,H});
if(e)console.log(e);else await p.screenshot({path:out}); await b.close();
