"use client";

/**
 * „Sfera cunoașterii” — scenă WebGL (three.js):
 *  - o rețea de ~1400 de noduri pe o sferă, conectate între vecini (documentele și legăturile dintre ele);
 *  - impulsuri de date care circulă pe conexiuni (căutarea), inele orbitale cu „sateliți”;
 *  - se orientează după mouse, respiră lent; `activity` (0..1) o accelerează cât timp asistentul lucrează;
 *  - se adaptează temei (luminoasă/întunecată), se oprește când nu e vizibilă, respectă „reduce motion”.
 */
import { useEffect, useRef } from "react";
import * as THREE from "three";

const PALETTE = ["#3b82f6", "#22d3ee", "#8b5cf6", "#60a5fa"];

const VERT = /* glsl */ `
  attribute float aSize; attribute float aPhase; attribute vec3 color;
  uniform float uTime; uniform float uPixel; uniform float uActivity;
  varying vec3 vColor; varying float vAlpha;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float tw = 0.55 + 0.45 * sin(uTime * (1.2 + uActivity * 3.0) + aPhase);
    vAlpha = tw;
    vColor = color;
    gl_PointSize = aSize * uPixel * (1.0 + uActivity * 0.35) * (3.2 / -mv.z);
    gl_Position = projectionMatrix * mv;
  }`;
const FRAG = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vColor; varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.0, d);
    a = a * a;
    gl_FragColor = vec4(vColor, a * vAlpha * uOpacity);
  }`;

function fibonacciSphere(n: number, r: number) {
  const pts: THREE.Vector3[] = [];
  const g = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (i / (n - 1)) * 2;
    const rad = Math.sqrt(1 - y * y);
    const th = g * i;
    const jitter = r * (1 + (Math.random() - 0.5) * 0.06);
    pts.push(new THREE.Vector3(Math.cos(th) * rad * jitter, y * jitter, Math.sin(th) * rad * jitter));
  }
  return pts;
}

function glowTexture() {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.25, "rgba(160,190,255,0.55)");
  grd.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export default function KnowledgeOrb({ activity = 0, className = "", density = 1 }: { activity?: number; className?: string; density?: number }) {
  const host = useRef<HTMLDivElement>(null);
  const act = useRef(activity);
  useEffect(() => { act.current = activity; }, [activity]);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "high-performance" });
    } catch {
      return; // fără WebGL: fundalul CSS rămâne
    }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(dpr);
    renderer.setClearColor(0x000000, 0);
    el.appendChild(renderer.domElement);
    renderer.domElement.style.cssText = "width:100%;height:100%;display:block";

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
    camera.position.set(0, 0, 5.6);   // încape și inelele orbitale
    const orb = new THREE.Group();
    scene.add(orb);
    const disposables: { dispose(): void }[] = [];

    // ---- noduri ----
    const N = Math.round(1400 * density);
    const pts = fibonacciSphere(N, 1);
    const pos = new Float32Array(N * 3), col = new Float32Array(N * 3), size = new Float32Array(N), phase = new Float32Array(N);
    const palette = PALETTE.map((h) => new THREE.Color(h));
    const tmp = new THREE.Color();
    pts.forEach((p, i) => {
      pos.set([p.x, p.y, p.z], i * 3);
      const t = (Math.atan2(p.z, p.x) / Math.PI + 1) / 2;
      const a = palette[Math.floor(t * 3) % 3], b = palette[(Math.floor(t * 3) + 1) % 3];
      tmp.copy(a).lerp(b, (t * 3) % 1).lerp(palette[3], Math.max(0, p.y) * 0.35);
      col.set([tmp.r, tmp.g, tmp.b], i * 3);
      size[i] = Math.random() < 0.06 ? 7 + Math.random() * 5 : 2.2 + Math.random() * 2.2;
      phase[i] = Math.random() * Math.PI * 2;
    });
    const nodeGeo = new THREE.BufferGeometry();
    nodeGeo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    nodeGeo.setAttribute("color", new THREE.BufferAttribute(col, 3));
    nodeGeo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
    nodeGeo.setAttribute("aPhase", new THREE.BufferAttribute(phase, 1));
    const uniforms = { uTime: { value: 0 }, uPixel: { value: dpr }, uActivity: { value: 0 }, uOpacity: { value: 1 } };
    const nodeMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms, transparent: true, depthWrite: false });
    orb.add(new THREE.Points(nodeGeo, nodeMat));
    disposables.push(nodeGeo, nodeMat);

    // ---- miez interior ----
    const M = Math.round(380 * density);
    const ipos = new Float32Array(M * 3), icol = new Float32Array(M * 3), isz = new Float32Array(M), iph = new Float32Array(M);
    for (let i = 0; i < M; i++) {
      const v = new THREE.Vector3().randomDirection().multiplyScalar(0.2 + Math.random() * 0.55);
      ipos.set([v.x, v.y, v.z], i * 3);
      const c = palette[i % 3];
      icol.set([c.r, c.g, c.b], i * 3);
      isz[i] = 1.6 + Math.random() * 2;
      iph[i] = Math.random() * 6.28;
    }
    const innerGeo = new THREE.BufferGeometry();
    innerGeo.setAttribute("position", new THREE.BufferAttribute(ipos, 3));
    innerGeo.setAttribute("color", new THREE.BufferAttribute(icol, 3));
    innerGeo.setAttribute("aSize", new THREE.BufferAttribute(isz, 1));
    innerGeo.setAttribute("aPhase", new THREE.BufferAttribute(iph, 1));
    const innerUniforms = { ...uniforms, uOpacity: { value: 0.55 } };
    const innerMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: innerUniforms, transparent: true, depthWrite: false });
    const inner = new THREE.Points(innerGeo, innerMat);
    orb.add(inner);
    disposables.push(innerGeo, innerMat);

    // ---- conexiuni între vecini ----
    const pairs: [number, number][] = [];
    const maxD2 = Math.pow(0.16 / Math.sqrt(density), 2);
    for (let i = 0; i < N; i++) {
      let found = 0;
      for (let j = i + 1; j < N && found < 3; j++) {
        if (pts[i].distanceToSquared(pts[j]) < maxD2) { pairs.push([i, j]); found++; }
      }
    }
    const lpos = new Float32Array(pairs.length * 6), lcol = new Float32Array(pairs.length * 6);
    pairs.forEach(([a, b], k) => {
      lpos.set([pts[a].x, pts[a].y, pts[a].z, pts[b].x, pts[b].y, pts[b].z], k * 6);
      lcol.set([col[a * 3], col[a * 3 + 1], col[a * 3 + 2], col[b * 3], col[b * 3 + 1], col[b * 3 + 2]], k * 6);
    });
    const lineGeo = new THREE.BufferGeometry();
    lineGeo.setAttribute("position", new THREE.BufferAttribute(lpos, 3));
    lineGeo.setAttribute("color", new THREE.BufferAttribute(lcol, 3));
    const lineMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.2, depthWrite: false });
    orb.add(new THREE.LineSegments(lineGeo, lineMat));
    disposables.push(lineGeo, lineMat);

    // ---- impulsuri de date pe conexiuni ----
    const P = 70;
    const pulses = Array.from({ length: P }, () => ({ k: Math.floor(Math.random() * pairs.length), t: Math.random(), v: 0.4 + Math.random() * 0.8 }));
    const ppos = new Float32Array(P * 3), pcol = new Float32Array(P * 3), psz = new Float32Array(P).fill(5.5), pph = new Float32Array(P);
    for (let i = 0; i < P; i++) { const c = new THREE.Color("#e0f2fe"); pcol.set([c.r, c.g, c.b], i * 3); pph[i] = Math.random() * 6.28; }
    const pulseGeo = new THREE.BufferGeometry();
    const pulseAttr = new THREE.BufferAttribute(ppos, 3);
    pulseGeo.setAttribute("position", pulseAttr);
    pulseGeo.setAttribute("color", new THREE.BufferAttribute(pcol, 3));
    pulseGeo.setAttribute("aSize", new THREE.BufferAttribute(psz, 1));
    pulseGeo.setAttribute("aPhase", new THREE.BufferAttribute(pph, 1));
    const pulseUniforms = { ...uniforms, uOpacity: { value: 0.9 } };
    const pulseMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: pulseUniforms, transparent: true, depthWrite: false });
    orb.add(new THREE.Points(pulseGeo, pulseMat));
    disposables.push(pulseGeo, pulseMat);

    // ---- inele orbitale + sateliți ----
    const rings: { line: THREE.LineLoop; sat: THREE.Sprite; r: number; speed: number; off: number }[] = [];
    const glow = glowTexture();
    disposables.push(glow);
    [[1.38, 0.35, 0.2], [1.55, -0.5, 1.1], [1.72, 0.9, 2.2]].forEach(([r, tilt, rot], i) => {
      const g = new THREE.BufferGeometry().setFromPoints(Array.from({ length: 160 }, (_, k) => {
        const a = (k / 160) * Math.PI * 2;
        return new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r);
      }));
      const m = new THREE.LineBasicMaterial({ color: palette[i], transparent: true, opacity: 0.22, depthWrite: false });
      const line = new THREE.LineLoop(g, m);
      line.rotation.set(tilt, rot, tilt * 0.5);
      const sm = new THREE.SpriteMaterial({ map: glow, color: palette[i], transparent: true, depthWrite: false });
      const sat = new THREE.Sprite(sm);
      sat.scale.setScalar(0.16);
      line.add(sat);
      scene.add(line);
      rings.push({ line, sat, r, speed: 0.25 + i * 0.12, off: i * 2.1 });
      disposables.push(g, m, sm);
    });

    // ---- halo central ----
    const haloMat = new THREE.SpriteMaterial({ map: glow, color: new THREE.Color("#3b82f6"), transparent: true, opacity: 0.35, depthWrite: false });
    const halo = new THREE.Sprite(haloMat);
    halo.scale.setScalar(2.4);
    scene.add(halo);
    disposables.push(haloMat);

    // ---- temă: aditiv pe întunecat, normal (mai saturat) pe luminos ----
    const additive = [nodeMat, innerMat, pulseMat, lineMat, haloMat, ...rings.map((r) => r.line.material as THREE.Material), ...rings.map((r) => r.sat.material)];
    const applyTheme = () => {
      const dark = document.documentElement.classList.contains("dark");
      additive.forEach((m) => { m.blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending; m.needsUpdate = true; });
      lineMat.opacity = dark ? 0.2 : 0.28;
      haloMat.opacity = dark ? 0.35 : 0.12;
      uniforms.uOpacity.value = dark ? 1 : 0.95;
    };
    applyTheme();
    const mo = new MutationObserver(applyTheme);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });

    // ---- dimensiune ----
    const resize = () => {
      const w = el.clientWidth || 1, h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(el);

    // ---- interacțiune: orientare după mouse ----
    const target = { x: 0, y: 0 }, cur = { x: 0, y: 0 };
    const onMove = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      target.x = ((e.clientX - (r.left + r.width / 2)) / window.innerWidth) * 1.2;
      target.y = ((e.clientY - (r.top + r.height / 2)) / window.innerHeight) * 0.8;
    };
    window.addEventListener("pointermove", onMove);

    // ---- buclă: rulează doar când e vizibilă ----
    let visible = true, raf = 0, last = performance.now(), t = 0, spin = 0, a = 0;
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !reduce) loop(); });
    io.observe(el);
    const loop = () => {
      cancelAnimationFrame(raf);
      if (!visible || document.hidden) return;
      raf = requestAnimationFrame(loop);
      const now = performance.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      a += (act.current - a) * Math.min(1, dt * 3);          // tranziție lină a activității
      t += dt;
      spin += dt * (0.08 + a * 0.55);
      uniforms.uTime.value = t;
      uniforms.uActivity.value = a;
      cur.x += (target.x - cur.x) * Math.min(1, dt * 2.5);
      cur.y += (target.y - cur.y) * Math.min(1, dt * 2.5);
      orb.rotation.y = spin + cur.x * 0.6;
      orb.rotation.x = 0.25 + cur.y * 0.45;
      const breathe = 1 + Math.sin(t * 0.9) * 0.012 + a * 0.03 * Math.sin(t * 7);
      orb.scale.setScalar(breathe);
      inner.rotation.y = -spin * 1.6;
      halo.material.opacity = (document.documentElement.classList.contains("dark") ? 0.3 : 0.1) + a * 0.25 + Math.sin(t * 1.3) * 0.04;
      for (let i = 0; i < P; i++) {
        const p = pulses[i];
        p.t += dt * p.v * (0.6 + a * 2.4);
        if (p.t >= 1) { p.t = 0; p.k = Math.floor(Math.random() * pairs.length); }
        const [ia, ib] = pairs[p.k];
        ppos[i * 3] = pts[ia].x + (pts[ib].x - pts[ia].x) * p.t;
        ppos[i * 3 + 1] = pts[ia].y + (pts[ib].y - pts[ia].y) * p.t;
        ppos[i * 3 + 2] = pts[ia].z + (pts[ib].z - pts[ia].z) * p.t;
      }
      pulseAttr.needsUpdate = true;
      rings.forEach((r) => {
        const ang = t * r.speed * (1 + a * 1.5) + r.off;
        r.sat.position.set(Math.cos(ang) * r.r, 0, Math.sin(ang) * r.r);
        r.line.rotation.y += dt * 0.05;
      });
      renderer.render(scene, camera);
    };
    const onVis = () => { if (!document.hidden && !reduce) { last = performance.now(); loop(); } };
    document.addEventListener("visibilitychange", onVis);
    if (reduce) { renderer.render(scene, camera); } else loop();

    return () => {
      cancelAnimationFrame(raf);
      io.disconnect(); ro.disconnect(); mo.disconnect();
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("visibilitychange", onVis);
      disposables.forEach((d) => d.dispose());
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [density]);

  return <div ref={host} className={className} aria-hidden="true" />;
}
