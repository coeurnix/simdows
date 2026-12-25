"""Compile the HLSL used by the Direct3D test into bytecode with the host's d3dcompiler (test fixture only)."""
import ctypes, sys
dll = ctypes.WinDLL('d3dcompiler_47.dll')
VS = b'''float4x4 wvp : register(c0); float4x4 wld : register(c4); float4 k0 : register(c8); float4 k1 : register(c9);
struct O { float4 p : POSITION; float4 c : COLOR0; float2 t : TEXCOORD0; float3 n : TEXCOORD1; };
O main(float3 p : POSITION, float3 n : NORMAL, float4 c : COLOR, float2 t : TEXCOORD) { O o; o.p = mul(wvp, float4(p, 1)); o.n = mul((float3x3)wld, n); float d = max(dot(o.n, normalize(k0.xyz)), 0); o.c = lerp(c, k1, 0.3) * (0.3 + d); o.c.a = 1; o.t = t * 0.5; return o; }'''
PS = b'''float4 k0 : register(c0); float4 k1 : register(c1); sampler s : register(s0);
float4 main(float4 c : COLOR0, float2 t : TEXCOORD0, float3 n : TEXCOORD1) : COLOR { float3 N = normalize(n); float e = pow(saturate(1 + N.z), 2); float4 x = tex2D(s, t); return float4(x.rgb * c.rgb * 1.5 + k1.rgb * e + frac(t.x * 4) * 0.1, 1); }'''
PS3 = b'''float4 k0 : register(c0); float4 k1 : register(c1); sampler s : register(s0);
float4 main(float4 c : COLOR0, float2 t : TEXCOORD0, float3 n : TEXCOORD1, float2 vp : VPOS) : COLOR { float3 a = 0; for (int i = 0; i < 4; i++) { a += tex2Dlod(s, float4(t + i * 0.125, 0, 0)).rgb * 0.25; if (a.r > 0.8) break; } if (vp.x > 128) a = a.bgr; return float4(a * c.rgb + (n.y > 0 ? 0.2 : 0), 1); }'''
def comp(src, target):
    blob = ctypes.c_void_p(); err = ctypes.c_void_p()
    hr = dll.D3DCompile(src, len(src), None, None, None, b'main', target, 0, 0, ctypes.byref(blob), ctypes.byref(err))
    v = lambda b, i, r: ctypes.WINFUNCTYPE(r, ctypes.c_void_p)(ctypes.cast(ctypes.cast(b, ctypes.POINTER(ctypes.c_void_p))[0], ctypes.POINTER(ctypes.c_void_p))[i])(b)
    if hr: raise SystemExit(ctypes.string_at(v(err, 3, ctypes.c_void_p)).decode())
    return ctypes.string_at(v(blob, 3, ctypes.c_void_p), v(blob, 4, ctypes.c_size_t))
with open(sys.argv[1], 'w') as f:
    for n, s, t in [('vs11', VS, b'vs_1_1'), ('vs20', VS, b'vs_2_0'), ('vs30', VS, b'vs_3_0'), ('ps20', PS, b'ps_2_0'), ('ps30', PS3, b'ps_3_0')]:
        b = comp(s, t); f.write('static const DWORD %s[] = {%s};\n' % (n, ','.join('0x%08x' % int.from_bytes(b[i:i+4], 'little') for i in range(0, len(b), 4))))
