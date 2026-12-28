# 用法：在這個資料夾 A="鏡頭高km 距離km 太陽高 太陽方位 俯仰 視角" TS="九個或三個秒數" WH="960 540" sh go.sh
sed "s/inout int n/int\& n/; s/\[loop\]//" ${V:-../../../ue/Shaders/AzrNukeVol.ush} > x.ush; g++ -std=c++20 -Ofast -fsingle-precision-constant -march=native prev.cpp -o prev -lpthread 2>&1 | grep -E "error" | head -20
TS="${TS:-0.5 1.5 3 6 12 20 28 36 45}"; A="${A:-1.5 15 25 -70 12 75}"; I=""; rm -f t*.png log; for t in $TS; do ./prev t$t.ppm $t ${WH:-480 270} $A 2>>log; ffmpeg -y -v error -i t$t.ppm t$t.png; rm t$t.ppm; I="$I -i t$t.png"; done
n=$(echo $TS|wc -w); [ $n = 9 ] && ffmpeg -y -v error $I -filter_complex "[0][1][2]hstack=3[a];[3][4][5]hstack=3[b];[6][7][8]hstack=3[c];[a][b][c]vstack=3" sheet.png; [ $n = 3 ] && ffmpeg -y -v error $I -filter_complex hstack=3,scale=2000:-1 s3.png; cat log
