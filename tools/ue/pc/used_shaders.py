# 把 -AzrShaderList= 記下來的名單合併進 AzrUsedShaders.inl（只加不減、照名字排）。做法見 AzrPsoPlan.h
#   python -X utf8 -I used_shaders.py <AzrUsedShaders.inl> <名單檔…>      印出加了幾個
import re, sys
def read(p): return {(n, int(i)) for n, i in re.findall(r'\{TEXT\("(\w+)"\), (\d+)\}', open(p, encoding="utf-8-sig").read())}
dst = sys.argv[1]; old = read(dst); new = set(old)
for p in sys.argv[2:]:
    got = read(p); print(p, len(got), "個，新的", len(got - new)); new |= got
head = open(dst, encoding="utf-8").read().split("\n")[0]
open(dst, "w", encoding="utf-8", newline="\n").write(head + "\n" + "".join('{TEXT("%s"), %d},\n' % x for x in sorted(new)))
print("合計", len(new), "個，加了", len(new - old), "個")
