# -*- coding: utf-8 -*-
"""把 ue/Shaders/AzrHorizon.ush 原文用 clang 編成 C++，畫海平線的小樣，跟導演照片並排看形狀和明暗。沒有用 Unreal 編過；天空是照片拆解出來的簡單漸層，顏色只看相對關係。
  python far_view.py <T_AzrHorizon.png> <輸出資料夾> [機位 …]"""
import numpy as np, subprocess, sys, os
from PIL import Image
HERE = os.path.dirname(os.path.abspath(__file__))
# 朝向、俯仰、垂直視角、高度 m、鏡頭東北 m、太陽方位、仰角、霧、天空（貼海、最亮帶、中段、上面；太陽側與遠側）
CLEAR = (((1., .47, .10), (1., .62, .16), (.62, .56, .42), (.16, .24, .42)), ((.36, .22, .17), (.52, .36, .28), (.34, .36, .42), (.10, .17, .34)))
AFTER = (((.62, .17, .03), (.80, .36, .08), (.34, .33, .36), (.05, .10, .28)), ((.16, .09, .10), (.24, .15, .16), (.13, .16, .27), (.03, .07, .21)))
PINK = (((.30, .10, .08), (.80, .27, .10), (.42, .25, .28), (.12, .13, .27)), ((.15, .10, .13), (.30, .18, .21), (.22, .18, .28), (.08, .10, .22)))
DAY = (((.62, .70, .74), (.55, .66, .76), (.25, .42, .66), (.06, .17, .42)),) * 2
V = {'日落正對': (276, 4, 24, 122, (0, 0), 270, 3, 1., CLEAR), '日落左邊': (232, 4, 24, 122, (0, 0), 270, 3, 1., CLEAR), '太陽剛下山': (272, 4, 24, 122, (0, 0), 268, -2.5, 1., AFTER), '霧濃': (285, 4, 24, 122, (0, 0), 270, 2, 3., PINK),
     '背對太陽': (100, 4, 24, 122, (0, 0), 270, 4, 1., CLEAR), '側面': (0, 4, 24, 122, (0, 0), 270, 5, 1., CLEAR), '下午': (290, 4, 24, 122, (0, 0), 250, 25, 1., DAY), '高空1500m': (276, 0, 24, 1500, (-20000, 5000), 270, 3, 1., CLEAR), '整圈': (270, 6, 60, 122, (0, 0), 270, 3, 1., CLEAR)}

CPP = r'''
struct Texture2D { std::vector<unsigned char> M; int W, H; float4 SampleLevel(SamplerState, float2 u, float l) const { float x = u.x * W - .5f, y = u.y * H - .5f; int i = floorf(x), j = floorf(y); float a = x - i, b = y - j; float4 s = mk4(0, 0, 0, 0);
	for (int n = 0; n < 4; n++) { int X = (((i + (n & 1)) % W) + W) % W, Y = std::min(std::max(j + (n >> 1), 0), H - 1); const unsigned char* q = &M[((size_t)Y * W + X) * 4]; s += mk4(q[0], q[1], q[2], q[3]) * ((n & 1 ? a : 1 - a) * (n >> 1 ? b : 1 - b) / 255.f); } return s; } };
FN(float, sq_, x * x)
static float3 exp3(float3 v) { return v; }
#define float2(...) mk2(__VA_ARGS__)
#define float3(...) mk3(__VA_ARGS__)
#define float4(...) mk4(__VA_ARGS__)
#define min smin
#define max smax
#define Texture2D const Texture2D&
#include "hz.inc"
#undef Texture2D
#undef min
#undef max
int main(int argc, char** v)
{
	static Texture2D T; T.W = 8192; T.H = 512; T.M.resize((size_t)T.W * T.H * 4); FILE* f = fopen(v[1], "rb"); if (fread(T.M.data(), 1, T.M.size(), f) != T.M.size()) return 1; fclose(f); int W = atoi(v[3]), H = atoi(v[4]); float a[40]; for (int i = 5; i < argc; i++) a[i - 5] = atof(v[i]);
	std::vector<float> out((size_t)W * H * 3); float yaw = radians(a[0]), pit = radians(a[1]), tv = tanf(radians(a[2] / 2)); float3 cam = mk3(a[4], a[5], a[3]); float sa = radians(a[6]), se = radians(a[7]); float3 sun = mk3(cosf(sa) * cosf(se), sinf(sa) * cosf(se), sinf(se));
	auto C = [&](int i) { return mk3(a[9 + 3 * i], a[10 + 3 * i], a[11 + 3 * i]); };
	auto sky = [&](float3 d) { float e = asinf(d.z) * 57.29578f, w = .5f + .5f * (d.x * cosf(sa) + d.y * sinf(sa)) / std::max(1e-4f, sqrtf(d.x * d.x + d.y * d.y)); w = powf(w, 5.f); float3 r[2]; for (int s = 0; s < 2; s++) { const int o = s * 4; e = std::max(e, 0.f); float3 q = lerp(C(o), C(o + 1), smoothstep(0, 4, e)); q = lerp(q, C(o + 2), smoothstep(3, 14, e)); r[s] = lerp(q, C(o + 3), smoothstep(10, 45, e)); } return lerp(r[1], r[0], w); };
	float3 F = mk3(cosf(yaw) * cosf(pit), sinf(yaw) * cosf(pit), sinf(pit)), R = mk3(-sinf(yaw), cosf(yaw), 0), U = mk3(-cosf(yaw) * sinf(pit), -sinf(yaw) * sinf(pit), cosf(pit)); float3 gd = mk3(cosf(sa) * cosf(.07f), sinf(sa) * cosf(.07f), sinf(.07f)), glow = sky(gd) * a[9 + 24];
	par(H, [&](int y) { for (int x = 0; x < W; x++) { float px = (2 * (x + .5f) / W - 1) * tv * W / H, py = (1 - 2 * (y + .5f) / H) * tv; float3 d = normalize(F + R * px + U * py), ds = d; float zk = std::max(0.f, cam.z), Rk = (65.f + 25.f * zk * .001f) * 1000.f, ek = std::max(sqrtf(2 * zk / 6.36e6f), zk / Rk + Rk / 12.72e6f); bool sea = d.z < -sinf(ek); if (sea) { ds.z = -d.z * .5f + .06f; ds = normalize(ds); }
		float3 s = sky(ds), n = s; float an = acosf(std::min(1.f, dot(d, sun))) * 57.29578f; if (!sea) { s += mk3(12, 10, 6) * smoothstep(.29f, .25f, an) + glow * (.8f * expf(-an / 1.6f) + .25f * expf(-an / 6)); n += glow * (.25f * expf(-an / 6)); }
		float3 u = normalize(mk3(d.x, d.y, .7f)); float3 c = sea ? s * mk3(.30f, .30f, .36f) : AzrHorizon_Over(T, SamplerState(), d, cam, sun, s, n, glow, sky(u), 1, a[8], 0); for (int k = 0; k < 3; k++) out[((size_t)y * W + x) * 3 + k] = c[k]; } });
	f = fopen(v[2], "wb"); fwrite(out.data(), 4, out.size(), f); fclose(f);
}
'''


def build(d):
    s = open(HERE + '/shader_view.cpp', encoding='utf-8').read(); head = s[:s.index('struct Texture2D')]; open(d + '/hz.inc', 'w', encoding='utf-8').write(open(HERE + '/../../../ue/Shaders/AzrHorizon.ush', encoding='utf-8').read().replace('#pragma once', '')); open(d + '/hz.cpp', 'w', encoding='utf-8').write(head + CPP)
    subprocess.check_call(['clang++', '-std=c++17', '-O2', '-march=native', '-pthread', '-w', '-Xclang', '-cl-single-precision-constant', d + '/hz.cpp', '-o', d + '/hz'])


def view(d, L, W=1800, H=640):
    yaw, pit, fov, z, (e, n), sa, se, haze, sky = V[L]; subprocess.check_call([d + '/hz', d + '/t.bin', d + '/o.bin', str(W), str(H)] + ['%g' % q for q in [yaw, pit, fov, z, e, n, sa, se, haze] + [c for s in sky for q in s for c in q] + [1.]])
    a = np.fromfile(d + '/o.bin', np.float32).reshape(H, W, 3) * .62; return (np.clip(a * (2.51 * a + .03) / (a * (2.43 * a + .59) + .14), 0, 1) ** (1 / 2.2) * 255).astype(np.uint8)


if __name__ == '__main__':
    Image.MAX_IMAGE_PIXELS = None; fn, out = sys.argv[1:3]; d = out + '/tmp'; os.makedirs(d, exist_ok=True); np.asarray(Image.open(fn)).tofile(d + '/t.bin'); build(d)
    for L in sys.argv[3:] or V: Image.fromarray(view(d, L)).save('%s/%s.png' % (out, L))
