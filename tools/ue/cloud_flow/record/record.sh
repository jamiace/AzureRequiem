P=/opt/azr/proj/ue/AzureRequiem.uproject; X=/opt/azr/proj/ue/Scripts
r(){ n=$1; shift; s=$(date +%s); su ue -c "$*" > /tmp/ue_$n.log 2>&1; c=$?; echo "$n rc=$c $(( $(date +%s)-s ))s" >> /tmp/ue_status; [ $c = 0 ] || exit 1; }


C="azr.CloudVol 1,azr.CloudPass 1,azr.CloudPass.Stride 2,azr.CloudPass.SunFirst 21,azr.CloudPass.LightFrames 8,r.ScreenPercentage 100"
r rt "/opt/azr/fly.sh $P /opt/azr/rt.csv /opt/azr/out/rt 24 -AzrFlySettle=24 '-ExecCmds=$C,azr.CloudFlow 1,azr.CloudFlow.HoldMin 10' '-AzrFlyExec=azr.CloudFlow.HoldMin -1'"
