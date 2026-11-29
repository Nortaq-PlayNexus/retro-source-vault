/* Retro Source Vault — GLSL ES 3.00 shaders for the original and enhanced renderers. */
(function () {
  'use strict';
  const RSV = (globalThis.RSV = globalThis.RSV || {});
  const H = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
`;
  const COMMON = `
float hash12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * .1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p){ vec2 i=floor(p), f=fract(p); vec2 u=f*f*(3.-2.*f);
  return mix(mix(hash12(i),hash12(i+vec2(1,0)),u.x), mix(hash12(i+vec2(0,1)),hash12(i+vec2(1,1)),u.x), u.y); }
float fbm(vec2 p){ float a=.5, s=0.; for(int i=0;i<4;i++){ s+=a*vnoise(p); p=p*2.03+17.1; a*=.5; } return s; }
float luma(vec3 c){ return dot(c, vec3(.2126,.7152,.0722)); }
// Perceived brightness of a vanilla sector light level at a typical viewing distance (~300 units),
// derived from the COLORMAP light-diminishing tables, then converted to linear light.
float doomLight(float L){ float sm = (15. - floor(clamp(L, 0., 255.) / 16.)) * 4.; return pow(clamp(1. - (sm - 4.3) / 32., .02, 1.), 2.2); }
uniform highp sampler2D uSectors;
vec4 sectorRow(int s, int row){ return texelFetch(uSectors, ivec2(s % 1024, (s/1024)*2 + row), 0); }
`;

  const WORLD_VS = H + `
layout(location=0) in vec3 aPos; layout(location=1) in vec2 aUV; layout(location=2) in vec3 aNrm;
layout(location=3) in float aSector; layout(location=4) in float aKind;
uniform mat4 uViewProj; uniform mat4 uView;
out vec3 vWorld; out vec2 vUV; out vec3 vNrm; flat out int vSector; flat out int vKind; out float vViewZ;
void main(){
  vWorld = aPos; vUV = aUV; vNrm = aNrm; vSector = int(aSector + .5); vKind = int(aKind + .5);
  vec4 vp = uView * vec4(aPos, 1.); vViewZ = -vp.z;
  gl_Position = uViewProj * vec4(aPos, 1.);
}`;

  /* ---------------- ORIGINAL (palette + COLORMAP light diminishing, nearest filtering) ---------------- */
  const ORIG_FS = H + COMMON + `
in vec3 vWorld; in vec2 vUV; in vec3 vNrm; flat in int vSector; flat in int vKind; in float vViewZ;
uniform highp sampler2D uIdx; uniform highp sampler2D uCmap; uniform highp sampler2D uSkyIdx;
uniform vec2 uTexSize; uniform vec2 uSkySize; uniform vec3 uCamPos; uniform float uTime;
out vec4 o;
vec3 cm(int idx, int row){ return texelFetch(uCmap, ivec2(idx, row), 0).rgb; }
void main(){
  if (vKind == 4) {
    vec3 d = normalize(vWorld - uCamPos);
    float ang = atan(-d.z, d.x);
    float u = -ang / 6.2831853 * 1024.0;
    float v = clamp(100.0 - d.y / max(length(d.xz), 1e-3) * 160.0, 0.0, uSkySize.y - 1.0);
    vec2 t = texture(uSkyIdx, vec2(u / uSkySize.x, (v + .5) / uSkySize.y)).rg;
    o = vec4(cm(int(t.r * 255. + .5), 0), 1.); return;
  }
  vec2 t = texture(uIdx, vUV / uTexSize).rg;
  if (t.g < .5) discard;
  int idx = int(t.r * 255. + .5);
  float L = sectorRow(vSector, 0).z;
  int lightnum = int(L) / 16;
  if (vKind == 0 || vKind == 3) { if (abs(vNrm.z) > .999) lightnum -= 1; else if (abs(vNrm.x) > .999) lightnum += 1; }
  lightnum = clamp(lightnum, 0, 15);
  float startmap = float((15 - lightnum) * 4);
  float dist = max(vViewZ, 1.);
  int row = int(clamp(startmap - min(1280. / dist, 23.5), 0., 31.));
  if (vKind == 8) row = 0; // fullbright sprite frames
  if (vKind == 9) { // spectre fuzz: darkened, shimmering
    if (hash12(floor(gl_FragCoord.xy) + floor(uTime * 35.)) < .45) discard;
    o = vec4(cm(idx, 29) * .25, 1.); return;
  }
  o = vec4(cm(idx, row), 1.);
}`;

  /* ---------------- ENHANCED scene pass (MRT) ---------------- */
  const ENH_FS = H + COMMON + `
in vec3 vWorld; in vec2 vUV; in vec3 vNrm; flat in int vSector; flat in int vKind; in float vViewZ;
layout(location=0) out vec4 oColor; layout(location=1) out vec4 oNormal; layout(location=2) out vec4 oMat;
uniform sampler2D uTex; uniform vec2 uTexSize;
uniform sampler2D uLM; uniform vec4 uLMParams;
uniform sampler2D uSkyTex; uniform vec2 uSkySize;
uniform int uMatKind; uniform vec3 uTint; uniform vec2 uTile; uniform float uKeep; uniform float uEmissive;
uniform int uLiquid; uniform float uRough; uniform float uAvgLum;
uniform float uStrength; uniform float uTime; uniform vec3 uCamPos; uniform mat4 uView; uniform float uDetail;
uniform float uColorScale; uniform float uWet; uniform float uCaustics; uniform vec2 uAtlasSize; uniform float uSpriteMinLight;
uniform int uBake; uniform float uSpecAmt;
vec3 toSRGB(vec3 c){ c = clamp(c, 0., 1.); return mix(c * 12.92, 1.055 * pow(c, vec3(1. / 2.4)) - .055, step(.0031308, c)); }

float tileH(vec2 p, vec2 size, float bond, float gw, float bev, out vec2 cell){
  vec2 g = p / size;
  g.x += bond * .5 * mod(floor(g.y), 2.);
  cell = floor(g);
  vec2 e = min(fract(g), 1. - fract(g)) * size;
  return smoothstep(gw, gw + bev, min(e.x, e.y));
}
float caustic(vec2 p, float t){
  vec2 q = p * .045; float c = 0.;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    q += vec2(sin(q.y * 1.3 + t * .7 + fi * 1.7), cos(q.x * 1.1 - t * .6 + fi * 2.3)) * .55;
    c += pow(1. - abs(sin(q.x * 2.1) * cos(q.y * 2.3)), 6.);
  }
  return c / 3.;
}
float waveH(vec2 p, float t){
  return vnoise(p * .045 + t * vec2(.21, .14)) * .6 + vnoise(p * .11 - t * vec2(.17, .29)) * .3 + vnoise(p * .26 + t * .35) * .1;
}
vec4 lightAt(vec2 dxy){ return texture(uLM, (dxy - uLMParams.xy) * uLMParams.zw); }

void main(){
  vec3 N = normalize(vNrm);
  vec3 dp = vec3(vWorld.x, -vWorld.z, vWorld.y);
  vec3 V = normalize(uCamPos - vWorld);
  vec4 sec0 = sectorRow(vSector, 0), sec1 = sectorRow(vSector, 1);
  float ratio = sec0.z / max(sec1.x, 1.);
  float S = uStrength;

  /* ---------- sky ---------- */
  if (vKind == 4) {
    vec3 d = -V;
    float up = max(d.y, 0.);
    vec3 col = mix(vec3(.80, .84, .82), vec3(.52, .62, .68), pow(up, .55));
    vec2 cp = d.xz / (d.y + .18) * 1.6 + uTime * vec2(.004, .002);
    float cl = smoothstep(.35, .85, fbm(cp));
    col = mix(col, vec3(.88, .9, .88), cl * .6);
    float ang = atan(-d.z, d.x);
    float u = -ang / 6.2831853 * 1024.0;
    float v = clamp(100.0 - d.y / max(length(d.xz), 1e-3) * 160.0, 0.0, uSkySize.y - 1.0);
    vec3 orig = texture(uSkyTex, vec2(u / uSkySize.x, (v + .5) / uSkySize.y)).rgb;
    float k = pow(max(sec0.z, 96.) / 255., 1.2) * .95;
    oColor = vec4(mix(orig * 1.2, col * k, S) * uColorScale, 1.);
    oNormal = vec4(.5, .5, 1., 1.); oMat = vec4(1., 0., 0., 1.);
    return;
  }

  /* ---------- sprites & shadows ---------- */
  if (vKind == 5 || vKind == 8 || vKind == 9) {
    vec2 px = vUV * uAtlasSize;
    vec2 seam = floor(px + .5); vec2 dd = max(fwidth(px), vec2(1e-4));
    px = seam + clamp((px - seam) / dd, -.5, .5);
    vec4 tc = textureGrad(uTex, px / uAtlasSize, dFdx(vUV), dFdy(vUV));
    if (tc.a < .5) discard;
    if (vKind == 9 && hash12(floor(gl_FragCoord.xy) + floor(uTime * 35.)) < .5) discard;
    vec4 lm = lightAt(dp.xy);
    float amb = doomLight(lm.a * 255. * ratio);
    vec3 light = vec3(.66, .72, .70) * amb * 1.05 + lm.rgb * ratio * .8;
    light = max(light, vec3(uSpriteMinLight));
    if (vKind == 8) light = max(light, vec3(.95));
    vec3 c = tc.rgb * light * (vKind == 9 ? .25 : 1.);
    oColor = vec4(c * uColorScale, 1.);
    vec3 nv = normalize((uView * vec4(N, 0.)).xyz);
    oNormal = vec4(nv * .5 + .5, 1.); oMat = vec4(.7, 0., 1., vKind == 8 ? .5 : 0.);
    return;
  }

  /* ---------- light fixture panels (render-only) ---------- */
  if (vKind == 6) {
    vec2 e = min(vUV, 1. - vUV);
    float frame = 1. - smoothstep(.05, .09, min(e.x * 4., e.y));
    float diff = .85 + .15 * smoothstep(0., .5, e.y);
    vec3 em = vec3(1., 1.04, .98) * uEmissive * ratio * diff;
    vec3 c = mix(em, vec3(.12), frame);
    oColor = vec4(c * uColorScale, 1.);
    oNormal = vec4(normalize((uView * vec4(N, 0.)).xyz) * .5 + .5, 1.);
    oMat = vec4(.4, 0., 0., 1. - frame);
    return;
  }

  vec4 orig = texture(uTex, vUV / uTexSize);
  if (vKind == 3 && orig.a < .5) discard;
  vec3 oc = orig.rgb;
  float ol = luma(oc);
  float floorZ = sec0.x, ceilZ = sec0.y;

  // tangent frame + procedural surface coordinates (world-aligned so tiles run continuously)
  vec2 sp; vec3 T, B;
  bool isFlat = (vKind == 1 || vKind == 2);
  if (isFlat) { sp = dp.xy; T = vec3(1,0,0); B = vec3(0,0,-1); }
  else { if (abs(N.x) > abs(N.z)) { sp = vec2(dp.y, dp.z); T = vec3(0,0,-1); } else { sp = vec2(dp.x, dp.z); T = vec3(1,0,0); } B = vec3(0,1,0); }

  vec3 albedo = oc; float rough = uRough; float refl = .05; vec2 grad = vec2(0.); float nStrength = 0.;
  vec3 emis = vec3(0.); float emisMask = 0.; float cavity = 1.;
  float fw = length(fwidth(sp));
  float detail = clamp(ol / max(uAvgLum, .02), .35, 1.9);
  vec4 lm = lightAt(dp.xy + vec2(N.x, -N.z) * 6.);
  float ambL = doomLight(lm.a * 255. * ratio);
  vec3 ambient = vec3(.60, .68, .66) * ambL * .95 + .002;
  vec3 direct = lm.rgb * ratio;

  /* ---------- liquids: pool water / hazards ---------- */
  if (uMatKind == 5 && vKind == 1 && uBake == 1) {
    oColor = vec4(toSRGB(oc), 1.); oNormal = vec4(.5, .5, 1., 1.); oMat = vec4(.85, .05, uLiquid >= 2 ? .45 : 0., 1.);
    return;
  }
  if (uMatKind == 5 && vKind == 1) {
    float t = uTime;
    float e = .6;
    float h0 = waveH(sp, t), hx = waveH(sp + vec2(e, 0.), t), hy = waveH(sp + vec2(0., e), t);
    vec2 g = vec2(hx - h0, hy - h0) / e * (uLiquid == 3 ? .6 : 2.2);
    vec3 Nw = normalize(vec3(-g.x, 1., g.y));
    vec3 col;
    if (uLiquid == 3) { // lava: hazard must stay obvious
      float f = fbm(sp * .03 + t * .05);
      vec3 hot = oc * 2.2 + vec3(.9, .25, .02) * (.6 + .8 * f);
      col = mix(hot * .15, hot, smoothstep(.3, .7, f));
      emis = hot * 1.6 * mix(1., ratio, .5); emisMask = .8; rough = .55; refl = .06;
      albedo = vec3(0.);
    } else {
      vec3 R = refract(-V, Nw, .75);
      float depth = uLiquid == 1 ? 56. : 26.;
      float pl = depth / max(-R.y, .18);
      vec3 bp = vWorld + R * pl;
      vec2 bd = vec2(bp.x, -bp.z);
      vec2 cell; float th = tileH(bd, vec2(8.), 0., .3, .5, cell);
      vec3 floorAlb = mix(vec3(.30, .42, .42), vec3(.62, .82, .82) * (.95 + .1 * hash12(cell)), th);
      float lane = 1. - smoothstep(3., 4., abs(mod(bd.x, 160.) - 80.));
      floorAlb = mix(floorAlb, vec3(.08, .16, .28), lane * .8);
      vec4 lb = lightAt(bd);
      vec3 inLight = vec3(.6, .68, .66) * doomLight(lb.a * 255. * ratio) + lb.rgb * ratio;
      float ca = caustic(bd + Nw.xz * 8., t * 1.3) * uCaustics;
      vec3 bottom = floorAlb * inLight * (1. + ca * 2.2);
      vec3 k = vec3(.016, .0055, .0048);
      vec3 scatter = vec3(.02, .09, .09);
      if (uLiquid == 2) { k = vec3(.05, .012, .05); scatter = vec3(.05, .25, .04); }
      if (uLiquid == 4) { k = vec3(.012, .08, .08); scatter = vec3(.18, .01, .01); }
      vec3 tr = exp(-k * pl);
      col = bottom * tr + scatter * (ambient + direct) * (1. - tr) * 2.;
      // keep the original liquid's identity visible (hazards especially)
      col = mix(col, oc * (ambient + direct) * 1.4, uLiquid == 1 ? .12 * S + (1. - S) : .3 * S + (1. - S));
      if (uLiquid == 2) { emis = vec3(.12, .5, .08) * (.6 + .4 * vnoise(sp * .05 + t)) * .35; emisMask = .3; }
      rough = .03; refl = 1.;
    }
    oColor = vec4((col + emis) * uColorScale, 1.);
    vec3 nv = normalize((uView * vec4(Nw, 0.)).xyz);
    oNormal = vec4(nv * .5 + .5, 1.);
    oMat = vec4(rough, refl, uLiquid >= 2 ? .6 : 0., emisMask);
    return;
  }

  /* ---------- procedural materials ---------- */
  int mk = uMatKind;
  if (mk == 0 || mk == 1 || mk == 2) {
    vec2 size = uTile;
    float gw = max(size.x * .022, .12), bev = max(size.x * .06, .3) + fw * 1.5;
    vec2 cell, c2;
    float bond = mk == 1 ? 1. : 0.;
    float h = tileH(sp, size, bond, gw, bev, cell);
    float ex = .12 + fw * .5;
    float hx = tileH(sp + vec2(ex, 0.), size, bond, gw, bev, c2), hy = tileH(sp + vec2(0., ex), size, bond, gw, bev, c2);
    float vis = 1. - smoothstep(gw * .6, gw * 5., fw);
    grad = vec2(hx - h, hy - h) / ex * .55 * vis;
    float r = hash12(cell);
    vec3 tileCol = uTint * (.93 + .14 * r);
    if (r > .985) tileCol *= vec3(.86, .95, .97);
    vec3 groutCol = uTint * .68 * (.88 + .24 * fbm(sp * .2));
    float hv = mix(1., h, vis);
    albedo = mix(groutCol, tileCol, hv);
    albedo *= mix(1., detail, .40 * (1. - S * .55));
    rough = mix(.8, uRough + r * .06, hv);
    refl = mix(.03, isFlat ? .4 : .18, hv);
    cavity = mix(.82, 1., hv);
    nStrength = 1.;
  } else if (mk == 4) { // drop-ceiling panels
    vec2 cell, c2;
    float h = tileH(sp, uTile, 0., .6, .3 + fw, cell);
    float r = hash12(cell);
    float stain = smoothstep(.62, .8, fbm(sp * .02 + r * 4.)) * (r > .7 ? 1. : .35);
    vec3 panel = vec3(.80, .79, .74) * (.9 + .12 * vnoise(sp * 1.7)) * mix(1., detail, .25);
    panel = mix(panel, panel * vec3(.85, .75, .55), stain);
    albedo = mix(vec3(.66, .67, .66), panel, h);
    rough = mix(.35, .92, h); refl = mix(.25, .02, h);
    float hx = tileH(sp + vec2(.25, 0.), uTile, 0., .6, .3 + fw, c2), hy = tileH(sp + vec2(0., .25), uTile, 0., .6, .3 + fw, c2);
    grad = vec2(hx - h, hy - h) / .25 * .25; nStrength = 1.;
    cavity = mix(.9, 1., h);
  } else if (mk == 3) { // concrete / plaster
    float n = fbm(sp * .045), n2 = fbm(sp * .35);
    albedo = uTint * .85 * (.82 + .3 * n) * mix(1., detail, .45);
    rough = .55 + .2 * n2; refl = .08;
    nStrength = .4;
    float n3 = fbm(sp * .35 + vec2(.2, 0.)), n4 = fbm(sp * .35 + vec2(0., .2));
    grad = vec2(n3 - n2, n4 - n2) * 1.2;
  } else if (mk == 8) { // metal
    float br = vnoise(vec2(sp.x * 6., sp.y * .1));
    albedo = mix(oc, uTint * .9, S * .45) * (.9 + .15 * br);
    rough = .28 + .15 * br; refl = .4;
  } else if (mk == 7) { // keep original (gameplay-critical): smooth original + derived relief
    vec2 tx = 1. / uTexSize;
    float lx = luma(texture(uTex, (vUV + vec2(1., 0.)) / uTexSize).rgb), ly = luma(texture(uTex, (vUV + vec2(0., 1.)) / uTexSize).rgb);
    grad = vec2(lx - ol, -(ly - ol)) * 2.5; nStrength = 1.;
    albedo = oc * 1.05;
    rough = mix(.65, .3, ol); refl = .12;
    if (uEmissive > 0.) { float m = uKeep >= 1. ? .85 : smoothstep(.25, .6, ol); emis = oc * uEmissive * m * mix(1., ratio, .6); emisMask = m; }
  } else if (mk == 6) { // emissive fixtures → fluorescent diffusers
    float m = smoothstep(.12, .45, ol);
    vec3 cool = vec3(1., 1.04, .98) * (.85 + .3 * ol);
    emis = mix(oc * 2.2, cool * 2.4, S) * m * uEmissive * pow(max(sec0.z, 64.) / 255., 1.5);
    albedo = mix(oc, vec3(.85), S * .5); rough = .3; refl = .1; emisMask = m;
  }

  if (mk != 7 && mk != 6) albedo = mix(oc, albedo, S);
  grad *= S * uDetail;

  // institutional dampness & wear (render-only, world-space: not baked into exported textures)
  if (uBake == 1) {
  } else if (!isFlat) {
    float hf = dp.z - floorZ;
    float damp = (1. - smoothstep(0., 30., hf)) * (.55 + .45 * fbm(sp * .045)) * S;
    albedo *= 1. - .22 * damp; rough = mix(rough, .07, damp * .7); refl += damp * .2;
    float streak = smoothstep(.6, .88, fbm(vec2(sp.x * .07, sp.y * .006 + 3.))) * S;
    albedo *= 1. - .1 * streak;
  } else if (vKind == 1) {
    float puddle = smoothstep(.52, .70, fbm(sp * .011 + 3.1)) * uWet * S;
    rough = mix(rough, .02, puddle); refl = mix(refl, .95, puddle); albedo *= 1. - .18 * puddle;
    refl = max(refl, .2 * uWet * S);
  } else {
    float stain = smoothstep(.6, .85, fbm(sp * .015 + 7.)) * S;
    albedo *= mix(vec3(1.), vec3(.88, .8, .62), stain * .6);
  }

  // micro-surface detail (fine pitting / trowel marks), faded out before it can alias
  float microFade = (1. - smoothstep(.12, .55, fw)) * S * uDetail * (mk == 7 || mk == 6 ? .35 : 1.);
  vec2 micro = vec2(0.);
  if (microFade > .001) {
    float m0 = vnoise(sp * 2.7), mx = vnoise(sp * 2.7 + vec2(.21, 0.)), my = vnoise(sp * 2.7 + vec2(0., .21));
    float n0 = vnoise(sp * 9.1 + 5.), nx = vnoise(sp * 9.1 + vec2(5.07, 5.)), ny = vnoise(sp * 9.1 + vec2(5., 5.07));
    micro = (vec2(mx - m0, my - m0) / .21 * .035 + vec2(nx - n0, ny - n0) / .07 * .012) * microFade * mix(1., .45, 1. - rough);
    rough = clamp(rough + (m0 - .5) * .12 * microFade, .02, 1.);
  }
  vec3 Np = normalize(N - (grad.x * T + grad.y * B) * nStrength - (micro.x * T + micro.y * B));
  if (uBake == 1) {
    vec3 tn = normalize(vec3(dot(Np, T), dot(Np, B), dot(Np, N)));
    float specI = clamp((1. - rough) * (.35 + .65 * refl), 0., 1.);
    oColor = vec4(toSRGB(albedo * cavity), orig.a);
    oNormal = vec4(tn * .5 + .5, 1.);
    oMat = vec4(specI, rough, clamp(emisMask, 0., 1.), 1.);
    return;
  }
  // caustics reflected from nearby pool water onto walls & ceilings of liquid sectors
  float ca = 0.;
  if (sec1.y > .5 && sec1.y < 2.5 && vKind != 1) {
    float hf = dp.z - floorZ;
    ca = caustic(sp + vec2(0., uTime * 2.), uTime) * exp(-hf / 70.) * uCaustics * S;
  }

  float kf = vKind == 2 ? .45 : (vKind == 1 ? 1. : .85);
  if (!isFlat) kf *= mix(.8, 1.15, clamp((dp.z - floorZ) / max(ceilZ - floorZ, 1.), 0., 1.));
  vec3 Ld = normalize(vec3(0., 1., 0.) + N * .8);
  float dl = .55 + .45 * max(dot(Np, Ld), 0.);
  float al = .8 + .2 * dot(Np, N);
  vec3 col = albedo * (ambient * al + direct * kf * dl) * cavity;
  col += albedo * direct * ca * .9 + vec3(.6, .85, .85) * ca * ambL * .25;
  // glazed specular from ceiling fixtures
  // physically based specular (GGX / Smith / Schlick) for the baked fixture light
  vec3 Hh = normalize(Ld + V);
  float a = max(rough * rough, .003), a2 = a * a;
  float NdH = max(dot(Np, Hh), 0.), NdL = max(dot(Np, Ld), 0.), NdV = max(dot(Np, V), 1e-3);
  float Dd = NdH * NdH * (a2 - 1.) + 1.; float D = a2 / (3.14159 * Dd * Dd);
  float kg = (rough + 1.) * (rough + 1.) / 8.;
  float G = NdL / (NdL * (1. - kg) + kg) * NdV / (NdV * (1. - kg) + kg);
  float Fs = .04 + .96 * pow(1. - max(dot(Hh, V), 0.), 5.);
  float spec = min(D * G * Fs / (4. * NdV * max(NdL, .05)) * NdL, 6.) * uSpecAmt;
  col *= 1. - Fs * .5;
  col += direct * spec * .5 * (vKind == 2 ? .2 : 1.) + ambient * spec * .04;
  col += emis;

  oColor = vec4(col * uColorScale, 1.);
  vec3 nv = normalize((uView * vec4(Np, 0.)).xyz);
  oNormal = vec4(nv * .5 + .5, 1.);
  oMat = vec4(rough, clamp(refl, 0., 1.), 0., clamp(emisMask, 0., 1.));
}`;

  const SHADOW_FS = H + `
in vec3 vWorld; in vec2 vUV; in vec3 vNrm; flat in int vSector; flat in int vKind; in float vViewZ;
layout(location=0) out vec4 oColor;
uniform float uShadowStrength;
void main(){
  float r = length(vUV);
  float a = (1. - smoothstep(.25, 1., r)) * uShadowStrength;
  oColor = vec4(vec3(1. - a), 1.);
}`;

  /* ---------------- fullscreen passes ---------------- */
  const FS_VS = H + `
out vec2 vUv;
void main(){ vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); vUv = p; gl_Position = vec4(p * 2. - 1., 0., 1.); }`;

  const VIEWPOS = `
uniform mat4 uInvProj;
vec3 viewPos(vec2 uv, float d){ vec4 p = uInvProj * vec4(uv * 2. - 1., d * 2. - 1., 1.); return p.xyz / p.w; }
`;

  const SSAO_FS = H + COMMON + VIEWPOS + `
in vec2 vUv; out vec4 o;
uniform sampler2D uDepth; uniform sampler2D uNormal; uniform mat4 uProj; uniform float uRadius; uniform float uAOStrength; uniform vec2 uRes; uniform float uNoise; uniform int uAOSamples;
void main(){
  float d = texture(uDepth, vUv).r;
  if (d >= 1.) { o = vec4(1.); return; }
  vec3 P = viewPos(vUv, d);
  vec3 N = normalize(texture(uNormal, vUv).xyz * 2. - 1.);
  float ang = hash12(gl_FragCoord.xy + uNoise) * 6.2831853;
  vec3 rv = vec3(cos(ang), sin(ang), 0.);
  vec3 T = normalize(rv - N * dot(rv, N)); vec3 Bt = cross(N, T);
  float occ = 0.;
  int NS = uAOSamples;
  for (int i = 0; i < 32; i++) {
    if (i >= NS) break;
    float fi = float(i);
    float a = fi * 2.399963; float z = (fi + .5) / float(NS);
    float rr = sqrt(1. - z * z);
    vec3 s = vec3(cos(a) * rr, sin(a) * rr, z);
    float sc = mix(.15, 1., pow((fi + 1.) / float(NS), 2.));
    vec3 sp = P + (T * s.x + Bt * s.y + N * s.z) * uRadius * sc;
    vec4 cp = uProj * vec4(sp, 1.); vec2 suv = cp.xy / cp.w * .5 + .5;
    if (suv.x < 0. || suv.x > 1. || suv.y < 0. || suv.y > 1.) continue;
    float sd = viewPos(suv, texture(uDepth, suv).r).z;
    float range = smoothstep(0., 1., uRadius / max(abs(P.z - sd), 1e-3));
    occ += (sd >= sp.z + 1.5 ? 1. : 0.) * range;
  }
  float ao = clamp(1. - occ / float(NS) * uAOStrength, 0., 1.);
  o = vec4(ao, ao, ao, 1.);
}`;

  const BLUR4_FS = H + `
in vec2 vUv; out vec4 o; uniform sampler2D uSrc; uniform vec2 uTexel;
void main(){ vec4 s = vec4(0.); for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) s += texture(uSrc, vUv + (vec2(x, y) - .5) * uTexel); o = s / 16.; }`;

  const SSR_FS = H + COMMON + VIEWPOS + `
in vec2 vUv; out vec4 o;
uniform sampler2D uDepth; uniform sampler2D uNormal; uniform sampler2D uMat; uniform sampler2D uColor;
uniform mat4 uProj; uniform int uSteps; uniform float uMaxDist; uniform float uNoise;
void main(){
  vec4 m = texture(uMat, vUv);
  float d = texture(uDepth, vUv).r;
  if (m.g < .02 || d >= 1. || m.r > .7) { o = vec4(0.); return; }
  vec3 P = viewPos(vUv, d);
  vec3 N = normalize(texture(uNormal, vUv).xyz * 2. - 1.);
  vec3 Vd = normalize(P);
  vec3 R = normalize(reflect(Vd, N));
  if (R.z > .2) { o = vec4(0.); return; }
  // grazing reflections on walls are unstable in screen space: fade them out
  float graze = smoothstep(.02, .18, abs(dot(N, -Vd)));
  float jitter = hash12(gl_FragCoord.xy + uNoise);
  float t = 2. + jitter * 4.;
  vec2 hitUV = vec2(-1.); float hitT = 0.;
  vec3 prev = P;
  for (int i = 0; i < 64; i++) {
    if (i >= uSteps) break;
    vec3 q = P + R * t;
    vec4 cp = uProj * vec4(q, 1.);
    vec2 uv = cp.xy / cp.w * .5 + .5;
    if (uv.x < 0. || uv.x > 1. || uv.y < 0. || uv.y > 1. || cp.w < 0.) break;
    float sd = viewPos(uv, texture(uDepth, uv).r).z;
    float diff = sd - q.z; // >0 → ray is behind the surface
    float thick = max(6., t * .05);
    if (diff > 0. && diff < thick) {
      // binary refine
      float a = t * .5, b = t;
      for (int k = 0; k < 6; k++) {
        float mid = (a + b) * .5; vec3 qm = P + R * mid; vec4 cm = uProj * vec4(qm, 1.); vec2 um = cm.xy / cm.w * .5 + .5;
        float smd = viewPos(um, texture(uDepth, um).r).z;
        if (smd - qm.z > 0.) b = mid; else a = mid;
        uv = um;
      }
      hitUV = uv; hitT = t; break;
    }
    t = t * 1.13 + 3.;
    if (t > uMaxDist) break;
  }
  if (hitUV.x < 0.) { o = vec4(0.); return; }
  // reject false hits: the surface we hit must face the incoming ray, and must not be sky/void
  vec3 Nh = normalize(texture(uNormal, hitUV).xyz * 2. - 1.);
  if (dot(Nh, R) > .05 || texture(uDepth, hitUV).r >= 1.) { o = vec4(0.); return; }
  vec2 e = smoothstep(0., .08, hitUV) * (1. - smoothstep(.92, 1., hitUV));
  float conf = e.x * e.y * (1. - smoothstep(uMaxDist * .6, uMaxDist, hitT)) * (1. - m.r) * graze;
  o = vec4(texture(uColor, hitUV).rgb, conf);
}`;

  const COMPOSITE_FS = H + COMMON + VIEWPOS + `
in vec2 vUv; out vec4 o;
uniform sampler2D uColor; uniform sampler2D uNormal; uniform sampler2D uMat; uniform sampler2D uDepth;
uniform sampler2D uAO; uniform sampler2D uSSR; uniform sampler2D uLM;
uniform mat4 uInvView; uniform vec4 uLMParams; uniform vec3 uCamPos;
uniform int uAOOn; uniform int uSSROn; uniform int uFogSteps; uniform float uFogDensity; uniform float uFogMax;
uniform float uTime; uniform float uColorScale;
vec4 lightAt(vec2 dxy){ return texture(uLM, (dxy - uLMParams.xy) * uLMParams.zw); }
void main(){
  vec3 c = texture(uColor, vUv).rgb / uColorScale;
  vec4 m = texture(uMat, vUv);
  float d = texture(uDepth, vUv).r;
  if (d >= 1.) { // hairline crack between polygons: reconstruct from surrounding pixels
    vec2 px = 1. / vec2(textureSize(uDepth, 0));
    vec3 acc = vec3(0.); float n = 0., dacc = 0.;
    for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
      if (i == 0 && j == 0) continue;
      vec2 uv = vUv + vec2(i, j) * px;
      float dn = texture(uDepth, uv).r;
      if (dn < 1.) { acc += texture(uColor, uv).rgb; dacc += dn; n += 1.; }
    }
    if (n >= 3.) { c = acc / n / uColorScale; d = dacc / n; }
  }
  vec3 Pv = viewPos(vUv, min(d, .99999));
  vec3 wp = (uInvView * vec4(Pv, 1.)).xyz;
  if (uAOOn == 1) { float ao = texture(uAO, vUv).r; c *= mix(ao, 1., clamp(m.b * .8 + m.a, 0., 1.)); }
  if (uSSROn == 1 && m.g > .02 && d < 1.) {
    vec3 N = normalize(texture(uNormal, vUv).xyz * 2. - 1.);
    float cosT = clamp(dot(N, -normalize(Pv)), 0., 1.);
    float F = .04 + .96 * pow(1. - cosT, 5.);
    vec4 r = texture(uSSR, vUv);
    vec4 l = lightAt(vec2(wp.x, -wp.z));
    vec3 env = l.rgb * .3 + vec3(.5, .56, .55) * doomLight(l.a * 255.) * .35;
    vec3 refl = mix(env, r.rgb / uColorScale, r.a);
    float w = F * m.g * (1. - m.r) * (1. - m.r);
    c = mix(c, refl, clamp(w, 0., .95));
  }
  // volumetric fog / light shafts sampled through the baked light field
  vec3 dir = normalize(wp - uCamPos);
  float dist = d >= 1. ? uFogMax : length(wp - uCamPos);
  float maxD = min(dist, uFogMax);
  vec3 scat = vec3(0.); float trans = 1.;
  if (uFogSteps > 0) {
    float jit = hash12(gl_FragCoord.xy + fract(uTime * 7.31) * 113.);
    float stepL = maxD / float(uFogSteps);
    for (int i = 0; i < 48; i++) {
      if (i >= uFogSteps) break;
      float t = (float(i) + jit) * stepL;
      vec3 p = uCamPos + dir * t;
      vec4 l = lightAt(vec2(p.x, -p.z));
      float dens = uFogDensity;
      vec3 Li = l.rgb * .4 + vec3(.55, .63, .61) * doomLight(l.a * 255.) * .14;
      scat += Li * dens * stepL * trans;
      trans *= exp(-dens * stepL);
    }
  } else if (uFogDensity > 0.) {
    trans = exp(-uFogDensity * maxD);
    vec4 l = lightAt(vec2(uCamPos.x, -uCamPos.z));
    scat = (vec3(.55, .63, .61) * doomLight(l.a * 255.) * .14 + l.rgb * .25) * (1. - trans);
  }
  float keep = max(m.b * .75, 0.); // never let haze hide sprites / hazards
  float tr = mix(trans, 1., keep);
  c = c * tr + scat * mix(1., .35, keep);
  o = vec4(c, 1.);
}`;

  const LUM_FS = H + `
in vec2 vUv; out vec4 o; uniform sampler2D uSrc;
void main(){ vec3 c = texture(uSrc, vUv).rgb; float l = dot(c, vec3(.2126, .7152, .0722)); o = vec4(log(max(l, 1e-4)), 0., 0., 1.); }`;

  const ADAPT_FS = H + `
in vec2 vUv; out vec4 o; uniform sampler2D uLum; uniform sampler2D uPrev; uniform float uDt; uniform float uLumLod;
uniform float uExpMin; uniform float uExpMax; uniform float uKey; uniform int uReset;
void main(){
  float avg = exp(textureLod(uLum, vec2(.5), uLumLod).r);
  float target = clamp(uKey / max(avg, 1e-4), uExpMin, uExpMax);
  float prev = texture(uPrev, vec2(.5)).r;
  float e = uReset == 1 ? target : mix(prev, target, 1. - exp(-uDt * 1.6));
  o = vec4(e, avg, 0., 1.);
}`;

  const DOWN_FS = H + `
in vec2 vUv; out vec4 o; uniform sampler2D uSrc; uniform vec2 uTexel; uniform int uPrefilter; uniform sampler2D uExposure; uniform float uThreshold;
void main(){
  vec3 c = texture(uSrc, vUv + uTexel * vec2(-1, -1)).rgb + texture(uSrc, vUv + uTexel * vec2(1, -1)).rgb
         + texture(uSrc, vUv + uTexel * vec2(-1, 1)).rgb + texture(uSrc, vUv + uTexel * vec2(1, 1)).rgb;
  c *= .25;
  if (uPrefilter == 1) {
    c *= texture(uExposure, vec2(.5)).r;
    float br = max(c.r, max(c.g, c.b));
    float soft = clamp(br - uThreshold + .5, 0., 1.); soft = soft * soft * .5;
    float contrib = max(soft, br - uThreshold) / max(br, 1e-4);
    c *= max(contrib, 0.);
  }
  o = vec4(c, 1.);
}`;

  const UP_FS = H + `
in vec2 vUv; out vec4 o; uniform sampler2D uSrc; uniform vec2 uTexel;
void main(){
  vec3 c = texture(uSrc, vUv + uTexel * vec2(-1, 0)).rgb * 2. + texture(uSrc, vUv + uTexel * vec2(1, 0)).rgb * 2.
         + texture(uSrc, vUv + uTexel * vec2(0, -1)).rgb * 2. + texture(uSrc, vUv + uTexel * vec2(0, 1)).rgb * 2.
         + texture(uSrc, vUv + uTexel * vec2(-1, -1)).rgb + texture(uSrc, vUv + uTexel * vec2(1, -1)).rgb
         + texture(uSrc, vUv + uTexel * vec2(-1, 1)).rgb + texture(uSrc, vUv + uTexel * vec2(1, 1)).rgb;
  o = vec4(c / 12., 1.);
}`;

  const TONEMAP_FS = H + COMMON + `
in vec2 vUv; out vec4 o;
uniform sampler2D uHDR; uniform sampler2D uBloom; uniform sampler2D uExposure;
uniform float uBloomAmt; uniform int uBloomOn; uniform float uVignette; uniform float uExpBias; uniform int uAutoExp; uniform int uTonemap; uniform float uSat;
vec3 agx(vec3 c){ // AgX (Troy Sobotka) — minimal fitted version
  const mat3 inM = mat3(.842479062253094, .0423282422610123, .0423756549057051, .0784335999999992, .878468636469772, .0784336, .0792237451477643, .0791661274605434, .879142973793104);
  const mat3 outM = mat3(1.19687900512017, -.0528968517574562, -.0529716355144438, -.0980208811401368, 1.15190312990417, -.0980434501171241, -.0990297440797205, -.0989611768448433, 1.15107367264116);
  c = inM * c; c = clamp(log2(max(c, 1e-10)), -12.47393, 4.026069); c = (c + 12.47393) / 16.49999;
  vec3 x2 = c * c, x4 = x2 * x2;
  c = 15.5 * x4 * x2 - 40.14 * x4 * c + 31.96 * x4 - 6.868 * x2 * c + .4298 * x2 + .1191 * c - .00232;
  c = outM * c; return pow(max(c, 0.), vec3(2.2));
}
vec3 pbrNeutral(vec3 c){ // Khronos PBR Neutral
  const float startC = .8 - .04, desat = .15; float x = min(c.r, min(c.g, c.b)); float off = x < .08 ? x - 6.25 * x * x : .04; c -= off;
  float peak = max(c.r, max(c.g, c.b)); if (peak < startC) return c;
  const float d = 1. - startC; float np = 1. - d * d / (peak + d - startC); c *= np / peak;
  float g = 1. - 1. / (desat * (peak - np) + 1.); return mix(c, np * vec3(1.), g);
}
vec3 aces(vec3 x){ const float a=2.51, b=.03, c=2.43, d=.59, e=.14; return clamp((x*(a*x+b))/(x*(c*x+d)+e), 0., 1.); }
void main(){
  vec3 c = texture(uHDR, vUv).rgb;
  float ex = (uAutoExp == 1 ? texture(uExposure, vec2(.5)).r : 1.) * 1.25;
  c *= ex * uExpBias;
  if (uBloomOn == 1) c += texture(uBloom, vUv).rgb * uBloomAmt;
  if (uTonemap == 1) c = clamp(agx(c * 1.1), 0., 1.); else if (uTonemap == 2) c = clamp(pbrNeutral(c * .85), 0., 1.); else c = aces(c * .9);
  // liminal pool grade: slightly cool-green shadows, pale-yellow highlights, gentle desaturation
  float l = luma(c);
  c = mix(c, c * vec3(.95, 1.02, 1.01), 1. - smoothstep(0., .45, l));
  c = mix(c, c * vec3(1.03, 1.01, .95), smoothstep(.5, 1., l));
  c = mix(vec3(l), c, .86 * uSat);
  c = c * .975 + .012;
  vec2 q = vUv - .5; c *= 1. - uVignette * dot(q, q) * 2.2;
  c = pow(clamp(c, 0., 1.), vec3(1. / 2.2));
  o = vec4(c, luma(c));
}`;


  const TAA_FS = H + `
in vec2 vUv; out vec4 o;
uniform sampler2D uCur; uniform sampler2D uHist; uniform sampler2D uDepth;
uniform mat4 uInvViewProj; uniform mat4 uPrevViewProj; uniform vec2 uJitterUV; uniform int uReset; uniform float uFeedback;
vec3 rgb2ycocg(vec3 c){ return vec3(.25*c.r+.5*c.g+.25*c.b, .5*c.r-.5*c.b, -.25*c.r+.5*c.g-.25*c.b); }
vec3 ycocg2rgb(vec3 c){ return vec3(c.x+c.y-c.z, c.x+c.z, c.x-c.y-c.z); }
vec3 sampleHist(vec2 uv){ // 5-tap Catmull-Rom (keeps the image sharp under reprojection)
  vec2 sz = vec2(textureSize(uHist, 0)); vec2 p = uv * sz; vec2 tc = floor(p - .5) + .5; vec2 f = p - tc;
  vec2 w0 = f*(-.5+f*(1.-.5*f)), w1 = 1.+f*f*(-2.5+1.5*f), w2 = f*(.5+f*(2.-1.5*f)), w3 = f*f*(-.5+.5*f);
  vec2 w12 = w1 + w2; vec2 t12 = (tc + w2 / w12) / sz, t0 = (tc - 1.) / sz, t3 = (tc + 2.) / sz;
  vec3 r = texture(uHist, vec2(t12.x, t0.y)).rgb * w12.x * w0.y
         + texture(uHist, vec2(t0.x, t12.y)).rgb * w0.x * w12.y + texture(uHist, t12).rgb * w12.x * w12.y + texture(uHist, vec2(t3.x, t12.y)).rgb * w3.x * w12.y
         + texture(uHist, vec2(t12.x, t3.y)).rgb * w12.x * w3.y;
  float wsum = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(r / wsum, 0.);
}
void main(){
  vec2 px = 1. / vec2(textureSize(uCur, 0));
  vec3 cur = texture(uCur, vUv - uJitterUV).rgb;
  if (uReset == 1) { o = vec4(cur, 1.); return; }
  // closest depth in 3x3 (stable edges)
  float d = 1.; vec2 duv = vUv;
  vec3 m1 = vec3(0.), m2 = vec3(0.), mn = vec3(1e9), mx = vec3(-1e9);
  for (int j = -1; j <= 1; j++) for (int i = -1; i <= 1; i++) {
    vec2 uv = vUv + vec2(i, j) * px;
    float dd = texture(uDepth, uv).r; if (dd < d) { d = dd; duv = uv; }
    vec3 s = rgb2ycocg(texture(uCur, uv - uJitterUV).rgb); m1 += s; m2 += s * s; mn = min(mn, s); mx = max(mx, s);
  }
  vec4 clip = vec4(vUv * 2. - 1., d * 2. - 1., 1.);
  vec4 wp = uInvViewProj * clip; wp /= wp.w;
  vec4 pc = uPrevViewProj * wp; vec2 prevUV = pc.xy / pc.w * .5 + .5;
  if (pc.w <= 0. || any(lessThan(prevUV, vec2(0.))) || any(greaterThan(prevUV, vec2(1.)))) { o = vec4(cur, 1.); return; }
  vec3 hist = rgb2ycocg(sampleHist(prevUV));
  // variance clipping
  vec3 mu = m1 / 9., sig = sqrt(max(m2 / 9. - mu * mu, 0.));
  vec3 lo = max(mn, mu - 1.25 * sig), hi = min(mx, mu + 1.25 * sig);
  vec3 cc = rgb2ycocg(cur);
  vec3 dir = hist - cc; vec3 ext = (hi - lo) * .5 + 1e-4; vec3 cen = (hi + lo) * .5;
  vec3 rel = abs((hist - cen) / ext); float mxr = max(rel.x, max(rel.y, rel.z));
  if (mxr > 1.) hist = cen + (hist - cen) / mxr;
  float motion = length((prevUV - vUv) / px);
  float fb = mix(uFeedback, .6, clamp(motion / 40., 0., 1.));
  vec3 res = mix(cc, hist, fb);
  o = vec4(max(ycocg2rgb(res), 0.), 1.);
}`;

  const FINAL_FS = H + COMMON + `
in vec2 vUv; out vec4 o;
uniform sampler2D uEnh; uniform sampler2D uOrig; uniform int uMode; uniform float uSplit; uniform vec2 uRes;
uniform int uFXAA; uniform float uGrain; uniform float uCA; uniform float uTime;
uniform float uBrightness; uniform float uContrast; uniform float uGamma; uniform int uCB; uniform float uSharpen;
vec3 cas(sampler2D t, vec2 uv, vec2 px, float sharp){ // AMD FidelityFX CAS-style contrast-adaptive sharpening
  vec3 c = texture(t, uv).rgb, n = texture(t, uv + vec2(0., -px.y)).rgb, s = texture(t, uv + vec2(0., px.y)).rgb, e = texture(t, uv + vec2(px.x, 0.)).rgb, w = texture(t, uv - vec2(px.x, 0.)).rgb;
  vec3 mn = min(c, min(min(n, s), min(e, w))), mx = max(c, max(max(n, s), max(e, w)));
  vec3 amp = sqrt(clamp(min(mn, 2. - mx) / max(mx, 1e-4), 0., 1.));
  vec3 wgt = -amp / mix(8., 4.6, sharp);
  return clamp((c + (n + s + e + w) * wgt) / (1. + 4. * wgt), 0., 1.);
}
vec3 fxaa(sampler2D t, vec2 uv, vec2 px){
  vec3 rgbNW = texture(t, uv + vec2(-1,-1)*px).rgb, rgbNE = texture(t, uv + vec2(1,-1)*px).rgb;
  vec3 rgbSW = texture(t, uv + vec2(-1,1)*px).rgb, rgbSE = texture(t, uv + vec2(1,1)*px).rgb, rgbM = texture(t, uv).rgb;
  vec3 L = vec3(.299,.587,.114);
  float lNW = dot(rgbNW,L), lNE = dot(rgbNE,L), lSW = dot(rgbSW,L), lSE = dot(rgbSE,L), lM = dot(rgbM,L);
  float lMin = min(lM, min(min(lNW,lNE), min(lSW,lSE))), lMax = max(lM, max(max(lNW,lNE), max(lSW,lSE)));
  vec2 dir = vec2(-((lNW + lNE) - (lSW + lSE)), ((lNW + lSW) - (lNE + lSE)));
  float red = max((lNW + lNE + lSW + lSE) * .03125, 1./128.);
  float rcp = 1. / (min(abs(dir.x), abs(dir.y)) + red);
  dir = clamp(dir * rcp, -8., 8.) * px;
  vec3 a = .5 * (texture(t, uv + dir * (1./3. - .5)).rgb + texture(t, uv + dir * (2./3. - .5)).rgb);
  vec3 b = a * .5 + .25 * (texture(t, uv + dir * -.5).rgb + texture(t, uv + dir * .5).rgb);
  float lb = dot(b, L);
  return (lb < lMin || lb > lMax) ? a : b;
}
vec3 daltonize(vec3 c, int m){
  mat3 sim;
  if (m == 1) sim = mat3(.0, .0, .0, 2.02344, 1., 0., -2.52581, 0., 1.); // protan (LMS)
  else if (m == 2) sim = mat3(1., .494207, 0., 0., 0., 0., 0., 1.24827, 1.); // deutan
  else sim = mat3(1., 0., -.395913, 0., 1., .801109, 0., 0., 0.); // tritan
  mat3 rgb2lms = mat3(17.8824, 3.45565, .0299566, 43.5161, 27.1554, .184309, 4.11935, 3.86714, 1.46709);
  mat3 lms2rgb = inverse(rgb2lms);
  vec3 lms = rgb2lms * c;
  vec3 simc = lms2rgb * (sim * lms);
  vec3 err = c - simc;
  vec3 corr = vec3(0., err.r * .7 + err.g, err.r * .7 + err.b);
  return clamp(c + corr, 0., 1.);
}
void main(){
  vec2 px = 1. / uRes;
  bool showOrig = uMode == 0 || (uMode == 2 && vUv.x < uSplit);
  vec3 c;
  if (showOrig) c = texture(uOrig, vUv).rgb;
  else {
    if (uCA > 0.) { vec2 dd = (vUv - .5) * uCA * .006; c = vec3(texture(uEnh, vUv + dd).r, texture(uEnh, vUv).g, texture(uEnh, vUv - dd).b); }
    else if (uSharpen > 0.) c = cas(uEnh, vUv, px, uSharpen);
    else c = uFXAA == 1 ? fxaa(uEnh, vUv, px) : texture(uEnh, vUv).rgb;
    c += (hash12(gl_FragCoord.xy + fract(uTime) * 517.) - .5) * uGrain;
  }
  c = pow(max(c, 0.), vec3(1. / uGamma));
  c = (c - .5) * uContrast + .5 + uBrightness;
  if (uCB > 0) c = daltonize(clamp(c, 0., 1.), uCB);
  if (uMode == 2 && abs(vUv.x - uSplit) < px.x * 1.5) c = vec3(1., .3, .55);
  o = vec4(clamp(c, 0., 1.), 1.);
}`;

  RSV.SHADERS = { WORLD_VS, ORIG_FS, ENH_FS, SHADOW_FS, FS_VS, SSAO_FS, BLUR4_FS, SSR_FS, COMPOSITE_FS, LUM_FS, ADAPT_FS, DOWN_FS, UP_FS, TONEMAP_FS, TAA_FS, FINAL_FS };
  if (typeof module !== 'undefined') module.exports = RSV;
})();
