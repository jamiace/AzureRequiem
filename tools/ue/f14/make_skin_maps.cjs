// 機身的拉絲法線和斑駁粗糙度：直接執行網頁版 GltfModels.ts 的 brushedNormal、smudgeRough，存成 T_F14_FX_Brushed.png、T_F14_FX_Smudge.png
//   node tools/ue/f14/make_skin_maps.cjs <main 分支的 src/render/GltfModels.ts> <輸出資料夾>（要 playwright）
const {chromium}=require('playwright');const fs=require('fs');
const src=fs.readFileSync(process.argv[2],'utf8');
function body(n){const i=src.indexOf('function '+n);const j=src.indexOf('\n}',i);return src.slice(i,j+2).replace(/: THREE\.Texture/,'').replace(/\)!/g,')').replace(/const t = new THREE[\s\S]*$/,'return cv.toDataURL("image/png");}').replace(/if \(_\w+\) return _\w+;/,'')}
(async()=>{const b=await chromium.launch();const p=await b.newPage();for(const [n,f] of [['brushedNormal','Brushed'],['smudgeRough','Smudge']]){const u=await p.evaluate('('+body(n)+')()');fs.writeFileSync(process.argv[3]+'/T_F14_FX_'+f+'.png',Buffer.from(u.split(',')[1],'base64'))}await b.close()})()
