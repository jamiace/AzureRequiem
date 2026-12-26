import math
# 位置＝高 2,300 m、離大雲塔約 1 km（東 -16089.6、北 12161.99）。先停著拍收斂，再直飛 12 格，停住收斂；再右轉 15 格（每秒 18 度、側傾 60），停住收斂
FPS=30; rows=[]; x,y,z=12161.99,-16089.6,2300.; yaw=178.; roll=0.; V=230.; k=0
def put(): 
    global k; rows.append((k/FPS,x,y,z,yaw,-14.,roll,15.8,62.)); k+=1
def fwd(turn):
    global x,y,yaw,roll
    yaw+=turn/FPS; a=math.radians(yaw); x+=math.cos(a)*V/FPS; y+=math.sin(a)*V/FPS
for i in range(3): put()
for i in range(12): fwd(0); put()
for i in range(12): put()
for i in range(15): roll=min(60.,roll+15); fwd(18); put()
for i in range(12): put()
rows.append((k/FPS,)+rows[-1][1:])
open('/opt/azr/edge.csv','w').write('t,x_m,y_m,z_m,yaw,pitch,roll,hour,vfov\n'+'\n'.join(','.join('%.5f'%v for v in r) for r in rows)+'\n'); print(len(rows))
