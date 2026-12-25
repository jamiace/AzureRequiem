#!/bin/bash
# round.sh <第幾份> <步驟…>：build S V M shots watch noon，依序跑，一次一個 Unreal
P=/opt/azr/proj/ue/AzureRequiem.uproject; V=$1; shift; L=/opt/azr/out/log$V; O=/opt/azr/out/v$V; mkdir -p $L $O; export AZR_SCRIPTS=/opt/azr/proj/ue/Scripts AZR_VOL_DIR=/opt/azr/import/cloud_vol$V
s(){ echo "$(date +%T) $*" >> $L/chain.txt; }
for t in "$@"; do s $t; case $t in
 build) /opt/azr/build.sh $P > $L/build.log 2>&1 || { s 編譯失敗; exit 1; };;
 S|V|M) N=1; [ $t = M ] && N=; AZR_NULLRHI=$N AZR_STEP=$t timeout 400 /opt/azr/py.sh $P /opt/azr/vol_steps.py > $L/$t.log 2>&1; grep -aq "vol_steps\] $t 完成" $L/$t.log || { s $t 失敗; exit 1; };;
 shots) timeout 900 /opt/azr/shoot.sh $P /opt/azr/shots_m.json $O/shots > $L/shots.log 2>&1;;
 *) timeout 1800 /opt/azr/fly.sh $P /opt/azr/$t.csv $O/$t 4 -AzrFlySettle=48 '-ExecCmds=azr.CloudVol 1' > $L/$t.log 2>&1;;
esac; done; s 完
