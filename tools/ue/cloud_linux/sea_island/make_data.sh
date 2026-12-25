#!/bin/bash
# 用聰明且真正有效的方式去工作。
# 產生海、島、岩面、樹要的貼圖與網格資料（輸出 /data；/data/src 先放好 islands.bin 等線上素材）
R=/opt/azr/proj; T=$R/tools/ue; L=/data/log; cd $R
r(){ n=$1; shift; s=$(date +%s); "$@" > $L/$n.log 2>&1; echo "$n rc=$? $(( $(date +%s)-s ))s" >> $L/status; }
isl(){ r soften python3 $T/soften_islands.py /data/src/islands.bin /data/src/islands_soft.bin
  r rock python3 $T/island_rock.py /data/rock /data/src/islands_soft.bin
  r grove python3 $T/make_grove_meshes.py /data/grove; r near python3 $T/make_island_detail.py /data/src /data/import/island_near; }
sea(){ r slopes python3 $T/make_ocean_slopes.py /data/import/clouds_real; r shore python3 $T/make_shore_map.py /data/src/islands.bin /data/import/clouds_real
  r ocean python3 -I $T/ocean_v2_bake.py /data/import/ocean_v2
  r real python3 $T/make_real_cloud_textures.py /data/import/clouds_real
  (cd /data/src && npm pack @takram/three-clouds@0.7.6 >/dev/null 2>&1 && mkdir -p takram && tar xzf takram-three-clouds-0.7.6.tgz -C takram)
  r clouds python3 -I $T/convert_cloud_textures.py /data/import/clouds /data/src/takram/package/assets
  r night python3 -I $T/convert_night_texture.py /data/src/milky-way-eso-2MCKDOGT.webp /data/import/sky
  r kit python3 $T/make_sky_kit.py /data/import/skykit; r fog python3 $T/cumulus_field/fog_ground.py /data/src/islands_soft.bin /data/import/skykit; }
isl & sea & wait; echo ALLDATA >> $L/status
