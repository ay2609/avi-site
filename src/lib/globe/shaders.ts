/**
 * Every shader the globe draws with, as strings: shared chunks (the frame block, sphere and ray maths, line
 * antialiasing, the overlays' projection), then the engraved surface, the network and the towers. Ported from
 * the lab's kernel2 and hybrid (lab/hybrid/NOTES.md) for the one configuration the site draws: relief on, the
 * blend between 0 (perspective) and 1 (orthographic), no unfolding past it, no lamp, no rings.
 */

export const SEG = 48; // segments per link

const VERSION = "#version 300 es\nprecision highp float;\nprecision highp int;\n";

// One upload per frame at binding 0 (stage.ts writes it). uSun.w carries world units per device px at the limb.
const FRAME = `
layout(std140) uniform Frame {
  mat4 uViewProj;
  mat4 uInvViewProj;
  vec4 uViewport;   // width, height (device px), 1/width, 1/height
  vec4 uTimes;      // shader clock (s), 0, dt, frame count
  vec4 uSun;        // unit vector to the sun (world), world units per device px at the limb
  vec4 uTheme;      // light (0 dark … 1 paper), blend, px ratio, 1
  vec4 uPointer;    // unused
  vec4 uPointerDir; // unused
};
#define uTime uTimes.x
#define uLight uTheme.x
float hairPx() { return uTheme.z > 1.25 ? 1.25 : 1.0; } // 1 px at DPR 1, 1.25 device px on dense screens
vec3 ink(vec3 dark, vec3 paper) { return mix(dark, paper, uLight); }
`;

const SPHERE = `
const float PI = 3.14159265359;
vec2 latLonFromDir(vec3 d) { return vec2(asin(clamp(d.y, -1.0, 1.0)), atan(-d.z, d.x)); }
vec2 equirectUv(vec3 d) { vec2 ll = latLonFromDir(d); return vec2(ll.y / (2.0 * PI) + 0.5, ll.x / PI + 0.5); }
`;

// Clip w depends on view z alone for this camera family, so near/far points are affine in ndc.
const RAY = `
void pixelRay(vec2 ndc, out vec3 o, out vec3 d) {
  vec4 a = uInvViewProj * vec4(ndc, -1.0, 1.0), b = uInvViewProj * vec4(ndc, 1.0, 1.0);
  o = a.xyz / a.w;
  d = normalize(b.xyz / b.w - o);
}
`;

const OCCLUDE = `
// 1 in front of or outside the sphere, 0 behind it, easing over ~2 px inside the limb so nothing pops.
float visibility(vec3 p, vec4 clip) {
  if (clip.w <= 0.0) return 0.0;
  vec3 o, d;
  pixelRay(clip.xy / clip.w, o, d);
  float b = dot(o, d), rho = length(o - d * b), tNear = -b - sqrt(max(0.0, 1.0 - rho * rho));
  return 1.0 - step(tNear + 1e-4, dot(p - o, d)) * (1.0 - smoothstep(1.0 - 2.0 * uSun.w, 1.0, rho));
}
// On the surface: by the angle to the pixel ray. Near the limb cos θ ≈ √(2δρ), so √(4 px) is ~2 px.
float facing(vec3 n, vec4 clip) {
  vec3 o, d;
  pixelRay(clip.xy / clip.w, o, d);
  return smoothstep(0.0, 2.0 * sqrt(uSun.w), -dot(n, d));
}
`;

const DITHER = `
float ign(vec2 fc) { return fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715)))); }
float dither() { return (ign(gl_FragCoord.xy) - 0.5) / 255.0; } // breaks 8-bit banding in dark gradients
`;

const AA = `
// A field's step per pixel: gradient length, not |dx|+|dy|, so diagonals weigh the same as verticals.
float pxw(float x) { return max(length(vec2(dFdx(x), dFdy(x))), 1e-8); }
// A line of half-width hw seen through a one-pixel box filter at distance d px: exact for thin lines too.
float lineMask(float d, float hw) { return clamp(min(d + 0.5, hw) - max(d - 0.5, -hw), 0.0, 1.0); }
`;

// The overlays' projection. dir: unit vector on the sphere; alt: Earth radii above it; vis: 0 hidden … 1 seen.
const PROJECT = `
vec3 ufEye() { vec3 o, d; pixelRay(vec2(0.0), o, d); return -d; }
vec4 auraProject(vec3 dir, float alt, out float vis) {
  vec3 p = dir * (1.0 + alt);
  vec4 clip = uViewProj * vec4(p, 1.0);
  vis = alt > 0.0 ? visibility(p, clip) : facing(dir, clip);
  return clip;
}
// Foreshortened ink piles up toward the limb: fade by the cosine to the pixel ray (lo..hi).
float limbFade(vec3 dir, vec4 clip, vec2 range) {
  vec3 o, d;
  pixelRay(clip.xy / clip.w, o, d);
  return smoothstep(range.x, range.y, -dot(dir, d));
}
`;

const overlayVertex = VERSION + FRAME + SPHERE + RAY + OCCLUDE + PROJECT;
const overlayFragment = VERSION + FRAME + AA + DITHER;

// ---- The globe: one full-canvas triangle, a ray per pixel, the unit sphere hit analytically -----------------

export const GLOBE_VS = VERSION + FRAME + `
out vec3 vNear, vFar;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  vec4 a = uInvViewProj * vec4(p, -1.0, 1.0), b = uInvViewProj * vec4(p, 1.0, 1.0);
  vNear = a.xyz / a.w;
  vFar = b.xyz / b.w;
  gl_Position = vec4(p, 0.0, 1.0);
}`;

// The engraving with the relief raised in the same ink (lab/hybrid/surface.js, which copies Press Time's plate):
// contours, a sun-driven stipple and shade on the heavy side of a range, a whole-globe hatch, sea floor, water
// lining, coast, graticule and the dashed parallels. Colours are [dark, paper] pairs; the constants are the
// lab's tuned values (PLATE, ENG, REL), named as the lab's uniforms were so the two can be read side by side.
const ENGRAVING = `
uniform sampler2D uField;  // relief: R companded height (v = ±1 at 8 850 m / -11 000 m), G coast distance
uniform float uFieldIn;    // 0 until the field has arrived
uniform vec4 uHs;          // line scale (1 on the full view, less on a small globe), relief weight, hatch strength
const vec3 uBg[2] = vec3[2](vec3(0.026, 0.029, 0.036), vec3(0.931, 0.923, 0.904));
const vec3 uLine[2] = vec3[2](vec3(1.0), vec3(0.08, 0.08, 0.1));
const vec3 uGrid[2] = vec3[2](vec3(0.78), vec3(0.15, 0.15, 0.16));
const vec4 uB = vec4(0.0, 0.0, 0.0, 1.8);                   // light gain
const vec4 uC = vec4(220.0, 0.0, 0.0, 0.0);                 // slope exaggeration
const vec4 uE = vec4(0.0, 0.0, 0.0, 0.1);                   // twilight band
const vec4 uF = vec4(1.25, 0.0, 0.6981317, 0.7330383);      // gradient reach (texels), NW light 40°, sun cap 42°
const vec4 uG = vec4(0.0, 0.13, 0.0, 0.0);                  // parallels strength
const vec4 uEa = vec4(1.25, 0.9, 0.55, 0.35);  // coast width, contour width (heavy side), (light side), night alpha
const vec4 uEb = vec4(0.95, 0.3, 0.22, 0.055); // contour alpha, sea-floor alpha, water-lining alpha, graticule alpha
const vec4 uEc = vec4(250.0, 3.4, 250.0, 4.5); // land contour interval (m), min gap, lowest contour (m), smoothing
const vec4 uEd = vec4(200.0, 3000.0, 3.0, 8.0);  // shelf depth (m), deep depth (m), flat slope lo, hi (m per km)
const vec4 uEd2 = vec4(3.0, 0.22, 0.0, 0.0);     // feature-size probe radius (CSS px), min land fraction
const vec4 uHy = vec4(1.0, 0.55, 0.9, 0.07);     // relief on, stipple strength, contour boost on high ground, shade
const vec4 uHr = vec4(600.0, 3000.0, 3.0, 14.0); // relief: height lo, hi (m), slope lo, hi (m per km)

float gMu = 1.0; // cos of the angle to the eye (0 at the limb), set by main before the surface

// Cubic B-spline of the relief texture from four bilinear taps: C2, so contours are smooth curves.
vec4 bspline(sampler2D T, vec2 uv, float lod) {
  vec2 sz = vec2(textureSize(T, int(lod)));
  vec2 p = uv * sz - 0.5, i = floor(p), f = p - i, f2 = f * f, f3 = f2 * f, om = 1.0 - f;
  vec2 w0 = om * om * om / 6.0, w1 = (3.0 * f3 - 6.0 * f2 + 4.0) / 6.0;
  vec2 w2 = (-3.0 * f3 + 3.0 * f2 + 3.0 * f + 1.0) / 6.0, w3 = f3 / 6.0;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 h0 = (i + w1 / g0 - 0.5) / sz, h1 = (i + w3 / g1 + 1.5) / sz;
  return g0.y * (g0.x * textureLod(T, vec2(h0.x, h0.y), lod) + g1.x * textureLod(T, vec2(h1.x, h0.y), lod))
       + g1.y * (g0.x * textureLod(T, vec2(h0.x, h1.y), lod) + g1.x * textureLod(T, vec2(h1.x, h1.y), lod));
}
float vOf(vec4 c) { return (c.r * 255.0 - 128.0) / 127.0; } // the companded height
float vAt(vec2 uv, float lod) { return vOf(textureLod(uField, uv, lod)); }
// Distance (px) to the nearest multiple of step along a coordinate with screen gradient g (rad/px).
float periodicPx(float c, float step, float g) { float f = c / step; return abs(f - floor(f + 0.5)) * step / g; }

// Lines at the integers of c, nested by octaves of the screen gap so the spacing stays above minGap at any zoom.
float almNested(float c, float perPx, float minGap, float halfW, float invN, float vmin) {
  float need = log2(max(minGap * perPx, 1e-9));
  float o = clamp(need, -1.0, 7.0), k = floor(o), s = exp2(k);
  float x = c / s, m = floor(x + 0.5);
  float amp = 1.0 - abs(mod(m, 2.0)) * smoothstep(0.0, 1.0, o - k);
  amp *= smoothstep(0.7 * vmin, vmin, abs(m) * s * invN) * step(0.5, abs(m));
  float d = abs(x - m) * s / max(perPx, s / (12.0 * minGap));
  return lineMask(d, min(halfW, 0.3 * s / perPx)) * amp * (1.0 - smoothstep(6.0, 7.5, need));
}

// Must be called in uniform control flow (it takes derivatives).
vec3 engraving(vec3 n, float pixelAngle) {
  vec3 dx = dFdx(n), dy = dFdy(n);
  vec2 ll = latLonFromDir(n);
  float r2 = max(n.x * n.x + n.z * n.z, 1e-6), cosLat = max(sqrt(r2), 0.04);
  vec3 jLon = vec3(n.z, 0.0, -n.x) / r2;
  float gLon = max(length(vec2(dot(jLon, dx), dot(jLon, dy))), 1e-7);
  float gLat = max(length(vec2(dx.y, dy.y)) / sqrt(r2), 1e-7);
  vec3 east = vec3(n.z, 0.0, -n.x) / sqrt(r2), north = cross(n, east);
  float pr = uTheme.z, hair = 0.5 * hairPx();
  float sunDot = dot(n, uSun.xyz), tw = clamp((sunDot + uE.w) / (5.0 * uE.w), 0.0, 1.0);
  float day = tw * tw * tw * (tw * (tw * 6.0 - 15.0) + 10.0);
  vec3 line = ink(uLine[0], uLine[1]), col = ink(uBg[0], uBg[1]);
  float dim = mix(uEa.w, 1.0, day) * uFieldIn;
  float css = pixelAngle * pr, texel = 2.0 * PI / float(textureSize(uField, 0).x);
  float lod0 = max(0.0, log2(pixelAngle / texel));
  float lod = max(lod0, log2(max(uEc.w * css / texel, 1e-6)));
  vec2 uv = equirectUv(n);
  vec4 s = bspline(uField, uv, lod0);
  float v = vOf(bspline(uField, uv, lod));
  vec2 o = max(uF.x / vec2(1024.0, 512.0), 1.0 / vec2(textureSize(uField, int(lod))));
  float rE = vAt(uv + vec2(o.x, 0.0), lod), rW = vAt(uv - vec2(o.x, 0.0), lod);
  float rN = vAt(uv + vec2(0.0, o.y), lod), rS = vAt(uv - vec2(0.0, o.y), lod);
  vec2 gv = vec2((rE - rW) / (2.0 * o.x) / (2.0 * PI) / cosLat, (rN - rS) / (2.0 * o.y) / PI);
  float land = step(0.0, v);
  float mpk = 2.0 * 8850.0 * max(v, 0.0) * length(gv) / 6371.0; // slope, m per km
  float clean = smoothstep(uEd.z, uEd.w, mpk);
  float lf = smoothstep(0.02, 0.16, gMu);
  vec3 S = vec3(dot(uSun.xyz, east), dot(uSun.xyz, north), dot(uSun.xyz, n));
  float hz = length(S.xy), ec = clamp(asin(clamp(S.z, -1.0, 1.0)), 0.16, uF.w);
  vec3 Lsun = vec3(S.xy / max(hz, 1e-4) * cos(ec), sin(ec));
  vec3 Lnw = vec3(-0.7071 * cos(uF.z), 0.7071 * cos(uF.z), sin(uF.z));
  vec3 L = normalize(mix(Lnw, normalize(mix(Lnw, Lsun, smoothstep(0.04, 0.4, hz))), smoothstep(-0.06, 0.1, S.z)));
  vec2 slope = gv * 2.0 * 8850.0 * abs(v) / 6371000.0 * uC.x;
  float lit = clamp(0.5 + uB.w * dot(normalize(vec3(-slope, 1.0)).xy, L.xy), 0.0, 1.0);
  float heavy = smoothstep(0.1, 0.9, mix(1.0 - lit, lit, 1.0 - uLight)); // the lit side on dark, the shade on paper
  vec2 fo = css * uEd2.x * vec2(0.15915494 / cosLat, 0.31830989);
  float fl = smoothstep(0.45, 0.55, textureLod(uField, uv + vec2(fo.x, 0.0), lod0).g)
    + smoothstep(0.45, 0.55, textureLod(uField, uv - vec2(fo.x, 0.0), lod0).g)
    + smoothstep(0.45, 0.55, textureLod(uField, uv + vec2(0.0, fo.y), lod0).g)
    + smoothstep(0.45, 0.55, textureLod(uField, uv - vec2(0.0, fo.y), lod0).g);
  fl *= 0.25;
  float isle = smoothstep(uEd2.y, uEd2.y + 0.18, fl);
  float big = isle * (1.0 - smoothstep(0.85, 1.0, fl));
  // relief: how much of a range this is (high ground, or a real slope at middling height), 0 on the plains
  float hM = 8850.0 * max(v, 0.0) * max(v, 0.0);
  // zoomed out, ranges are smoothed away: lower the bar and add a coarse hatch
  float zo = smoothstep(0.0013, 0.0030, css) * uHs.y;
  float steep = smoothstep(uHr.z * (1.0 - 0.3 * zo), uHr.w * (1.0 - 0.35 * zo), mpk);
  float rel = steep * smoothstep(0.5 * uHr.x, uHr.x, hM)
    + 0.4 * smoothstep(uHr.x, uHr.y, hM) * smoothstep(0.3 * uHr.z, uHr.z, mpk);
  rel = min(rel * (1.0 + 1.1 * zo), 1.0);
  rel *= land * isle * uHy.x;
  // the tonal shade first, under every line: the heavy side of a range carries a breath of ink
  col = mix(col, line, rel * heavy * uHy.w * (1.0 + 1.6 * zo) * dim * lf);
  // land contours, heavier on high ground
  float Nn = 8850.0 / uEc.x, vp = max(v, 0.0), c = vp * vp * Nn;
  vec3 gc = (east * gv.x + north * gv.y) * (2.0 * vp * Nn);
  float perPx = max(max(length(vec2(dot(gc, dx), dot(gc, dy))), pxw(c)), 1e-6);
  float vmin = uEc.z / 8850.0;
  float boost = 1.0 + uHy.z * rel;
  float wpx = pr * uHs.x * mix(uEa.z, uEa.y, heavy) * mix(0.5, 1.0, lf) * mix(1.0, boost, heavy);
  float contour = almNested(c, perPx, uEc.y * pr, 0.5 * wpx, 1.0 / Nn, vmin) * land * isle * clean * lf * uEb.x;
  col = mix(col, line, min(1.0, contour * mix(0.8, 1.0, 1.0 - uHy.x * (1.0 - rel))) * dim);
  // the stipple: one dot per CSS px cell, its density the range's weight on the heavy side, by the sun
  float cell = ign(floor(gl_FragCoord.xy / max(1.0, floor(pr + 0.5))));
  float dens = rel * mix(0.12, 1.0, heavy * heavy) * uHy.y * mix(0.35, 1.0, day);
  col = mix(col, line, step(cell + 0.02, dens) * 0.5 * lf * uFieldIn);
  // the whole-globe hatch: diagonal engraver's lines, thick on the shade side of a range, thin on the lit side
  float pitch = mix(2.0, 3.4, zo) * pr, hu = (gl_FragCoord.x + gl_FragCoord.y) * 0.70710678 / pitch;
  float hd = abs(fract(hu) - 0.5) * pitch;
  float hw = pr * uHs.z * zo * mix(0.18, 0.95, heavy) * smoothstep(0.08, 0.5, rel);
  col = mix(col, line, clamp(hw - hd + 0.5, 0.0, 1.0) * step(0.001, hw) * lf * uFieldIn * dim * 0.75);
  // sea floor
  float av = abs(v), pv = pxw(v);
  float shelf = lineMask(abs(av - sqrt(uEd.x / 11000.0)) / pv, hair * 0.8);
  float deep = lineMask(abs(av - sqrt(uEd.y / 11000.0)) / pv, hair * 0.7) * 0.7;
  col = mix(col, line, max(shelf, deep) * (1.0 - land) * uEb.y * lf * dim * smoothstep(0.5, 0.52, 1.0 - s.g));
  // water lining
  float sd = (0.5 - s.g) * 4.0, sdPx = pxw(s.g) * 4.0, lin = 0.0;
  for (int k = 0; k < 3; k++) {
    float fk = float(k), at = 0.16 + 0.22 * fk + 0.06 * fk * fk, gap = 0.26 + 0.12 * fk;
    lin = max(lin, lineMask(abs(sd - at) / sdPx, hair * 0.6) * smoothstep(3.0 * pr, 6.0 * pr, gap / sdPx)
      * (1.0 - 0.25 * fk));
  }
  col = mix(col, line, lin * uEb.z * lf * (1.0 - smoothstep(0.0, 0.03, s.g - 0.5)) * dim);
  // the coast
  float coast = lineMask(abs(s.g - 0.5) / pxw(s.g), 0.5 * uEa.x * pr * uHs.x * mix(0.5, 1.0, lf)) * uFieldIn
    * mix(0.3, 1.0, lf) * big;
  col = mix(col, line, coast * mix(min(1.0, uEa.w + 0.1), 1.0, day));
  // graticule, dashed equator, tropics and polar circles
  float v0 = ll.x / PI + 0.5, pole = smoothstep(0.01, 0.08, v0) * (1.0 - smoothstep(0.92, 0.99, v0));
  float grid = max(lineMask(periodicPx(ll.y, 0.17453293, gLon), hair),
                   lineMask(periodicPx(ll.x, 0.17453293, gLat), hair));
  col = mix(col, ink(uGrid[0], uGrid[1]), grid * pole * uEb.w * mix(uEa.w, 1.0, day));
  float al = abs(ll.x);
  float special = max(lineMask(al / gLat, hair),
                      max(lineMask(abs(al - 0.40910) / gLat, hair), lineMask(abs(al - 1.16170) / gLat, hair)));
  float dash = ll.y / (2.0 * PI) * 240.0;
  special *= clamp((abs(fract(dash) - 0.5) - 0.25) / (gLon * 240.0 / (2.0 * PI)) + 0.5, 0.0, 1.0);
  col = mix(col, line, special * uG.y * mix(uEa.w, 1.0, day));
  return col;
}
`;

// The pass: a pixel ray, the sphere hit, the surface, a faint rim, the limb.
export const GLOBE_FS = VERSION + FRAME + SPHERE + AA + DITHER + ENGRAVING + `
const float LIMB = 0.5, LIMB_W = 1.0, RIM = 0.03, RIM_PAPER = 0.0;
in vec3 vNear, vFar;
out vec4 frag;
void main() {
  vec3 o = vNear, d = normalize(vFar - vNear);
  float b = dot(o, d);
  vec3 c = o - d * b;            // the ray's closest approach to the centre
  float rho = length(c), rw = pxw(rho);
  vec3 line = ink(uLine[0], uLine[1]);
  float limb = lineMask(abs(rho - 1.0) / rw, 0.5 * hairPx() * LIMB_W) * LIMB;
  if (rho > 1.0 + 3.0 * rw) {
    frag = vec4(0.0);
    return;
  }
  vec3 n = normalize(o + d * (-b - sqrt(max(0.0, 1.0 - rho * rho))));
  float pixelAngle = max(length(dFdx(n)), length(dFdy(n)));
  gMu = clamp(-dot(n, d), 0.0, 1.0);
  vec3 col = engraving(n, pixelAngle);
  // Rim: the line colour gathering toward the limb (on dark only), dithered.
  col = mix(col, line, RIM * mix(1.0, RIM_PAPER, uLight) * pow(1.0 - gMu, 3.0)) + dither();
  float cover = clamp((1.0 - rho) / rw + 0.5, 0.0, 1.0);
  frag = vec4(col * cover, cover) * (1.0 - limb) + vec4(line, 1.0) * limb;
}`;

// ---- The network: links as great circles lifted off the surface, packets run in the fragment shader ---------

export const LINK_VS = overlayVertex + `
in vec4 aA; // dir a, lift
in vec4 aB; // dir b, hash 0..1
in vec4 aC; // kind (0 regional, 1 long-haul), path start (s, -1 off the path), 0, direction (+1 a->b, -1)
in vec4 aD; // node a, node b, packet period (s), 0
uniform vec4 uNet; // line width (CSS px), packet width (CSS px), hover node, 0
out float vAcross, vHalf, vPk, vT, vVis;
flat out vec4 vInfo; // angle, kind, hot, direction
flat out vec4 vRun;  // hash, path start, period, 0
vec4 at(float t, float w, out float vis) {
  vec3 p = w < 1e-4 ? aA.xyz : (sin((1.0 - t) * w) * aA.xyz + sin(t * w) * aB.xyz) / sin(w);
  float alt = aA.w * sin(PI * t);
  vec4 c = auraProject(p, alt, vis);
  vis *= smoothstep(0.0, 0.08, dot(p, ufEye())) * limbFade(p, c, vec2(0.12, 0.4));
  // flat (light): an arch whose lifted points would stand outside the globe's disc thins out, so arcs hug the globe
  vis *= 1.0 - clamp(uTheme.y, 0.0, 1.0)
    * smoothstep(1.0, 1.02, sqrt(max(0.0, 1.0 - dot(p, ufEye()) * dot(p, ufEye()))) * (1.0 + alt));
  return c;
}
void main() {
  float w = acos(clamp(dot(aA.xyz, aB.xyz), -1.0, 1.0)), t = float(gl_VertexID >> 1) / ${SEG}.0, vis2;
  float t2 = t < 1.0 ? t + 1.0 / ${SEG}.0 : t - 1.0 / ${SEG}.0;
  vec4 c = at(t, w, vVis), c2 = at(t2, w, vis2);
  vec2 d = (c2.xy / c2.w - c.xy / c.w) * uViewport.xy * sign(t2 - t);
  d = dot(d, d) > 1e-12 ? normalize(d) : vec2(1.0, 0.0);
  // the ends sit on the ground: fade them where the surface itself turns away; both ends behind: not drawn
  vec3 pa = mix(aA.xyz, aB.xyz, step(0.5, t));
  vVis *= max(smoothstep(-0.02, 0.06, dot(aA.xyz, ufEye())), smoothstep(-0.02, 0.06, dot(aB.xyz, ufEye())));
  vVis *= mix(1.0, limbFade(normalize(pa), c, vec2(0.0, 0.25)), 1.0 - sin(PI * t));
  vHalf = 0.5 * uNet.x * hairPx();
  vPk = 0.5 * uNet.y * uTheme.z;
  vAcross = ((gl_VertexID & 1) == 0 ? -1.0 : 1.0) * (max(vHalf, vPk) + 0.75);
  vT = t;
  float hot = (abs(aD.x - uNet.z) < 0.5 || abs(aD.y - uNet.z) < 0.5) ? 1.0 : 0.0;
  vInfo = vec4(w, aC.x, hot, aC.w);
  vRun = vec4(aB.w, aC.y, aD.z, 0.0);
  c.xy += vec2(-d.y, d.x) * vAcross * 2.0 * uViewport.zw * c.w;
  // the regional hops are not drawn (the towers are the ground texture); one that carries the violet path is
  if (aC.x < 0.5 && aC.y < -0.5) vVis = 0.0;
  gl_Position = vVis < 0.003 ? vec4(2.0, 2.0, 2.0, 1.0) : c;
}`;

export const LINK_FS = overlayFragment + `
uniform vec3 uColor[4]; // ink dark, ink paper, violet dark, violet paper
uniform vec4 uInk;      // line alpha, long-haul alpha, hot alpha, packets on (0 when motion is reduced)
uniform vec4 uPk;       // clock (s), speed (rad/s), packet length cap (rad), path period (s)
in float vAcross, vHalf, vPk, vT, vVis;
flat in vec4 vInfo;
flat in vec4 vRun;
out vec4 frag;
void main() {
  float w = vInfo.x, onPath = step(-0.5, vRun.y);
  float s = (vInfo.w > 0.0 ? vT : 1.0 - vT) * w;            // rad from the packet's start end
  float a = lineMask(abs(vAcross), vHalf) * mix(uInk.x, uInk.y, vInfo.y);
  a = mix(a, lineMask(abs(vAcross), vHalf * 1.25) * uInk.z, vInfo.z);
  a = mix(a, lineMask(abs(vAcross), vHalf * 1.3) * 0.75, onPath);
  // packets: the head runs 0 -> w in w/speed s, then a hashed rest; the path's run in sequence
  float len = min(uPk.z, 0.14 * w), pk = 0.0;
  if (uInk.w > 0.5) {
    float head = onPath > 0.5
      ? (mod(uPk.x, uPk.w) - vRun.y) * uPk.y
      : mod(uPk.x + vRun.x * vRun.z, vRun.z) * uPk.y;
    float x = (head - s) / len;                              // 0 at the head, 1 at the tail
    pk = step(0.0, x) * (1.0 - smoothstep(0.0, 1.0, x)) * step(s, w) * step(head, w + len);
    pk *= lineMask(abs(vAcross), vPk * mix(0.55, 1.0, 1.0 - x));
  }
  vec3 inkC = ink(uColor[0], uColor[1]), vio = ink(uColor[2], uColor[3]);
  vec3 lineC = mix(inkC, vio, onPath);
  float pa = pk * mix(0.85, 1.0, onPath);
  vec3 c = lineC * a * (1.0 - pa) + mix(inkC, vio, onPath) * pa;
  float al = a * (1.0 - pa) + pa;
  frag = vec4(c, al) * vVis;
}`;

export const NODE_VS = overlayVertex + `
in vec4 aP; // dir, tier (0 small, 1 major, 2 violet)
in vec4 aQ; // index, ping period (s), ping phase (0..1), bits: 1 labelled, 2 among the ~12 biggest
uniform vec4 uNode; // hover index, quad half-size (CSS px), 0, marker scale (0 = 1)
uniform float uTile; // the tile view: only the biggest dozen and the violet two
out vec2 vLocal;
flat out vec4 vInfo; // tier, hot, ping period, ping phase
flat out float vLab;
out float vVis;
void main() {
  vec2 corner = vec2((gl_VertexID & 1) == 0 ? -1.0 : 1.0, (gl_VertexID & 2) == 0 ? -1.0 : 1.0);
  float vis;
  vec4 c = auraProject(aP.xyz, 0.0, vis);
  vVis = vis * limbFade(aP.xyz, c, vec2(0.04, 0.3));
  float hs = uNode.y * uTheme.z;
  vLocal = corner * uNode.y / (uNode.w > 0.0 ? uNode.w : 1.0); // a smaller marker: the same drawing, scaled
  vInfo = vec4(aP.w, abs(aQ.x - uNode.x) < 0.5 ? 1.0 : 0.0, aQ.y, aQ.z);
  vLab = mod(aQ.w, 2.0);
  c.xy += corner * hs * 2.0 * uViewport.zw * c.w;
  if (uTile > 0.5 && aP.w < 1.5 && aQ.w < 1.5) vVis = 0.0;
  gl_Position = vVis < 0.003 ? vec4(2.0, 2.0, 2.0, 1.0) : c;
}`;

export const NODE_FS = overlayFragment + `
uniform vec3 uColor[6]; // ink dark/paper, violet dark/paper, bg dark/paper
uniform vec4 uPing;     // clock (s), pings on, ring alpha, 0
in vec2 vLocal;
flat in vec4 vInfo;
flat in float vLab;
in float vVis;
out vec4 frag;
float ringAt(float r, float R, float hw) { return lineMask(abs(r - R) * uTheme.z, hw); }
void main() {
  float pr = uTheme.z, r = length(vLocal);                    // CSS px from the centre
  float tier = vInfo.x, hot = vInfo.y, vio = step(1.5, tier);
  float k = vio > 0.5 ? 1.3 : (tier > 0.5 || hot > 0.5 ? 1.0 : 0.74);
  float ringR = 4.75 * k * (vio > 0.5 || hot > 0.5 || vLab > 0.5 ? 1.0 : 0.8), dotR = 1.5 * k;
  float hw = 0.5 * hairPx() * (vio > 0.5 ? 1.2 : 1.0);
  float strength = vio > 0.5 ? 1.0 : (hot > 0.5 ? 1.0 : (tier > 0.5 ? 0.82 : 0.55));
  vec3 inkC = mix(ink(uColor[0], uColor[1]), ink(uColor[2], uColor[3]), vio), bg = ink(uColor[4], uColor[5]);
  // the halo: a knockout disc a hair wider than the ring, so the ring reads off any line under it
  float knock = clamp((ringR + 1.6 - r) * pr + 0.5, 0.0, 1.0) * 0.9;
  float ring = ringAt(r, ringR, hw) * strength;
  float dot_ = clamp((dotR - r) * pr + 0.5, 0.0, 1.0) * strength;
  // the tower ping: a ring growing out of the marker once in a while, fading as it goes
  float ping = 0.0;
  if (uPing.y > 0.5) {
    float p = mod(uPing.x / vInfo.z + vInfo.w, 1.0) * vInfo.z / 1.8;
    if (p < 1.0) ping = ringAt(r, ringR + p * 11.0 * k, 0.5 * hairPx()) * (1.0 - p) * (1.0 - p) * uPing.z * strength;
  }
  vec3 c = bg * knock;
  float a = knock;
  float ink_ = max(max(ring, dot_), 0.0);
  c = inkC * ink_ + c * (1.0 - ink_);
  a = ink_ + a * (1.0 - ink_);
  c += inkC * ping * (1.0 - a);
  a += ping * (1.0 - a);
  frag = vec4(c, a) * vVis;
}`;

// ---- The towers: 60 000 points, one gl.POINTS draw from a static buffer ----------------------------------------

export const TOWER_VS = overlayVertex + `
in vec2 aLL;  // lon, lat, 0..1 over the full range
in vec2 aDR;  // density, radio (0..1)
uniform vec4 uA; // size (CSS px), zoom growth, zoom 0..1, pings on (the clock is the frame's uTime)
uniform vec4 uB; // alpha floor, alpha ceiling, fade-in, size cap (CSS px)
out float vA, vSize;
float h11(float x) { return fract(sin(x * 12.9898 + 4.1414) * 43758.5453); }
void main() {
  float lon = (aLL.x * 360.0 - 180.0) * 0.017453292519943295, lat = (aLL.y * 180.0 - 90.0) * 0.017453292519943295;
  float cl = cos(lat);
  vec3 dir = vec3(cl * cos(lon), sin(lat), -cl * sin(lon));
  float vis;
  vec4 c = auraProject(dir, 0.0, vis);
  vis *= limbFade(dir, c, vec2(0.12, 0.5)); // foreshortened towers pile up at the limb
  float d = aDR.x;                                          // 0 lone ... 1 the densest cell
  float zk = uA.z;                                          // 0 at zoom 1 ... 1 from zoom 2.5
  float aHi = mix(uB.x, uB.y, smoothstep(0.0, 1.0, d));
  float aLo = mix(0.08, 0.03, d) * (uB.x / 0.08);          // whole globe: dense points overlap, so they get the least
  float a = mix(aLo, aHi, zk) * mix(1.0, 0.42, uLight);     // dark ink on paper piles up faster
  a *= mix(mix(1.0, 0.72, uLight), 1.0, zk);                // paper a little lighter still at zoom 1
  a *= mix(pow(smoothstep(0.05, 0.95, clamp(dot(dir, ufEye()), 0.0, 1.0)), 1.3), 1.0, zk);
  float sz = uA.x * uA.y * mix(0.85, 1.0, d);
  float ping = 0.0;
  if (uA.w > 0.5) {                                         // about 0.9 s in every 30..70 s
    float id = float(gl_VertexID), per = 30.0 + 40.0 * h11(id + 0.5);
    float u = fract(uTime / per + h11(id)) * per / 0.9;
    ping = u < 1.0 ? 1.0 - abs(2.0 * u - 1.0) : 0.0;
    ping *= ping * (3.0 - 2.0 * ping);
  }
  a = mix(a, 0.95, ping);
  sz *= 1.0 + 1.1 * ping;
  sz = min(sz, uB.w * (1.0 + 0.9 * ping));
  float px = max(sz * uTheme.z, 1.4);                       // device px
  vA = a * vis * uB.z;
  gl_PointSize = px + 1.0;
  gl_Position = vis < 0.003 ? vec4(2.0, 2.0, 2.0, 1.0) : c;
  vSize = px;
}`;

export const TOWER_FS = overlayFragment + `
uniform vec3 uColor[2]; // ink dark, ink paper
in float vA;
in float vSize;
out vec4 frag;
void main() {
  float r = length(gl_PointCoord - 0.5) * (vSize + 1.0);
  float cov = clamp(vSize * 0.5 - r + 0.5, 0.0, 1.0);
  float a = vA * cov;
  frag = vec4(ink(uColor[0], uColor[1]) * a, a);
}`;

// ---- The guestbook's marks: one gl.POINTS draw, a small × where each signature was made ------------------------

export const MARK_VS = overlayVertex + `
in vec4 aM; // lat, lon (degrees), whose (1 the reader's own), born (s on uM.x's clock)
in vec2 aO; // its turn's offset from the place (CSS px, y down)
uniform vec4 uM; // clock (s), the index being looked at, arm (CSS px), alpha
flat out vec4 vInfo; // whose, looked at, age (s), 0
out float vVis;
flat out float vSize;
void main() {
  float lat = aM.x * 0.017453292519943295, lon = aM.y * 0.017453292519943295, cl = cos(lat);
  vec3 dir = vec3(cl * cos(lon), sin(lat), -cl * sin(lon));
  float vis;
  vec4 c = auraProject(dir, 0.0, vis);
  vVis = vis * limbFade(dir, c, vec2(0.04, 0.3)) * uM.w;
  c.xy += vec2(aO.x, -aO.y) * uTheme.z * 2.0 * uViewport.zw * c.w;
  float hot = abs(float(gl_VertexID) - uM.y) < 0.5 ? 1.0 : 0.0, age = uM.x - aM.w;
  // the sprite holds the dot alone, or the ring going out from it too while it is still wet
  float half_ = hot > 0.5 || age < 2.0 ? uM.z + 12.0 : uM.z + 2.5;
  vInfo = vec4(aM.z, hot, age, 0.0);
  vSize = 2.0 * half_ * uTheme.z;
  gl_PointSize = vSize;
  gl_Position = vVis < 0.003 ? vec4(2.0, 2.0, 2.0, 1.0) : c;
}`;

export const MARK_FS = overlayFragment + `
uniform vec3 uColor[6]; // ink dark/paper, violet dark/paper, bg dark/paper
uniform vec4 uM;
flat in vec4 vInfo;
in float vVis;
flat in float vSize;
out vec4 frag;
void main() {
  float pr = uTheme.z;
  vec2 p = (gl_PointCoord - 0.5) * vSize / pr;                // CSS px from the centre
  float r = length(p), hot = vInfo.y, age = vInfo.z;
  // a dot, a little larger while it is read out; it grows in over the first third of a second
  float rad = (hot > 0.5 ? 3.4 : 2.4) * clamp(age / 0.3, 0.0, 1.0);
  float dot_ = clamp((rad - r) * pr + 0.5, 0.0, 1.0);
  vec3 inkC = ink(uColor[0], uColor[1]), bg = ink(uColor[4], uColor[5]);
  // a knockout round it, so the dot reads off the engraving's lines
  float knock = clamp((rad + 1.6 - r) * pr + 0.5, 0.0, 1.0) * 0.8 * step(0.0, age);
  // and a ring goes out from a new one, once
  float t = (age - 0.25) / 1.5, ring = 0.0;
  if (t > 0.0 && t < 1.0) ring = lineMask(abs(r - (rad + 1.0 + t * 10.0)) * pr, 0.5 * hairPx()) * (1.0 - t) * (1.0 - t);
  vec3 c = inkC * dot_ + bg * knock * (1.0 - dot_);
  float a = dot_ + knock * (1.0 - dot_);
  c += inkC * ring * (1.0 - a);
  a += ring * (1.0 - a);
  frag = vec4(c, a) * vVis;
}`;
