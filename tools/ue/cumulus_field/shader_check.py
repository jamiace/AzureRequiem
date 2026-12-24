# -*- coding: utf-8 -*-
"""把 AzrCumulusField.ush 原文用 C++ 編譯，讀真正的交付檔，和 Python 小樣的讀法逐點比對。用法：python shader_check.py <資料夾> scatter|sea"""
import os, subprocess, sys, tempfile
import numpy as np
from PIL import Image
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_field as B
from preview3d import field
out, name = sys.argv[1:3]; here = os.path.dirname(os.path.abspath(__file__)); T = np.asarray(Image.open(os.path.join(out, 'T_AzrField_%s.png' % name)))
Image.MAX_IMAGE_PIXELS = None; A = np.asarray(Image.open(os.path.join(out, 'T_AzrFieldCumWide_Atlas.png')))[:, :, 0]
W = np.zeros((512, 512, 1024), np.uint8)
for q in range(512): W[q] = A[q // 16 * 512:(q // 16 + 1) * 512, q % 16 * 1024:(q % 16 + 1) * 1024]
SRC = r'''
#include <cstdio>
#include <vector>
#include <cmath>
#include "ground_hlsl_shim.h"
#undef const
struct int2 { int x, y; int2(int a, int b) : x(a), y(b) {} explicit int2(float2 f) : x((int)f.x), y((int)f.y) {} int2 operator&(int m) const { return int2(x & m, y & m); } };
struct int3 { int x, y, z; int3(int a, int b, int c) : x(a), y(b), z(c) {} int3 operator+(int3 o) const { return int3(x + o.x, y + o.y, z + o.z); } };
static float2 frac2(float2 v) { return v - floor(v); }
static float rnd(float v) { return std::nearbyint(v); } static float2 rnd(float2 v) { return float2(rnd(v.x), rnd(v.y)); } static float4 rnd(float4 v) { return float4(rnd(v.x), rnd(v.y), rnd(v.z), rnd(v.w)); }
static float2 clamp(float2 v, float a, float b) { return float2(clamp(v.x, a, b), clamp(v.y, a, b)); } static float stepf(float a, float b) { return b >= a ? 1.f : 0.f; }
static float4 mul4(float4 a, float b) { return float4(a.x * b, a.y * b, a.z * b, a.w * b); }
static void sincosf_(float t, float& s, float& c) { s = std::sin(t); c = std::cos(t); }
struct SamplerState {}; std::vector<unsigned char> P, V;
struct F4 { float x, y, z, w; }; static float4 operator*(float4 a, float b) { return mul4(a, b); }
struct Texture2D { float4 Load(int3 c) { const unsigned char* q = &P[(c.y * 512 + c.x) * 4]; return float4(q[0] / 255.f, q[1] / 255.f, q[2] / 255.f, q[3] / 255.f); } };
struct Texture3D { float at(int x, int y, int z) { auto k = [](int v, int n) { return v < 0 ? 0 : v >= n ? n - 1 : v; }; return V[((size_t)k(z, 512) * 512 + k(y, 512)) * 1024 + k(x, 1024)] / 255.f; }
  float4 SampleLevel(SamplerState, float3 t, float) { float x = t.x * 1024 - .5f, y = t.y * 512 - .5f, z = t.z * 512 - .5f; int i = std::floor(x), j = std::floor(y), k = std::floor(z); float a = x - i, b = y - j, c = z - k, s = 0;
    for (int n = 0; n < 8; n++) s += at(i + (n & 1), j + (n >> 1 & 1), k + (n >> 2)) * (n & 1 ? a : 1 - a) * (n >> 1 & 1 ? b : 1 - b) * (n >> 2 ? c : 1 - c); return float4(s, 0, 0, 0); } };
#define frac frac2
#define round rnd
#define step stepf
#define sincos sincosf_
#include "shader.inc"
int main(int c, char** v) { P.resize(512 * 256 * 4); V.resize((size_t)512 * 512 * 1024); FILE* f = fopen(v[1], "rb"); fread(P.data(), 1, P.size(), f); fclose(f); f = fopen(v[2], "rb"); fread(V.data(), 1, V.size(), f); fclose(f);
  float q[3]; f = fopen(v[3], "rb"); FILE* o = fopen(v[4], "wb"); Texture2D a; Texture3D b; SamplerState s; while (fread(q, 4, 3, f) == 3) { float4 T(0, 0, 0, 0); float H; float e = AzrField_Bake(a, b, s, float2(q[0], q[1]), q[2], 0.f, T, H); fwrite(&e, 4, 1, o); } fclose(o); }
'''
d = tempfile.mkdtemp(); j = lambda f: os.path.join(d, f)
s = open(os.path.join(here, '../../../ue/Shaders/AzrCumulusField.ush'), encoding='utf-8').read().replace('#pragma once', '').replace('[loop]', '').replace('out float4', 'float4&').replace('out float H', 'float& H').replace('S.r', 'S.x')
open(j('shader.inc'), 'w').write(s); open(j('t.cpp'), 'w').write(SRC); subprocess.check_call(['g++', '-std=c++17', '-O2', '-w', '-I', os.path.join(here, '..'), '-I', d, j('t.cpp'), '-o', j('t')])
T.tofile(j('p')); W.tofile(j('v')); r = np.random.default_rng(1); Q = (r.random((400000, 3)) * [128000, 128000, 1500] - [32000, 32000, 0]).astype(np.float32); Q.tofile(j('q')); subprocess.check_call([j('t'), j('p'), j('v'), j('q'), j('o')])
a = np.fromfile(j('o'), np.float32); V = np.zeros((6, 170, 512, 512), np.float32)
for c in range(6): V[c] = W[c % 3 * 170:c % 3 * 170 + 170, :, c // 3 * 512:c // 3 * 512 + 512]
M, C = B.decode(T, 512); z = (V - 128) / 127; z = z * 12.7 * np.where(z > 0, 1 + 2 * z * z, 1)
b = np.array([field(z, M, C, 64000., *map(float, q))[0] for q in Q[:60000]])
near = (a[:60000] > 0); same = near == (b > 0); print('取樣 60000 點；在雲裡 %.1f%%；雲裡雲外判斷一致 %.3f%%' % (near.mean() * 100, same.mean() * 100)); d = np.abs(a[:60000] - b); print('距離差：中位 %.3f m、99.9%% %.2f m、最大 %.2f m' % (np.median(d), np.quantile(d, .999), d.max()))
