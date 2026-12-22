"use client";

import { OrbitControls } from "@react-three/drei";
import { Canvas, useFrame } from "@react-three/fiber";
import gsap from "gsap";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";

/** Procedural river-valley terrain (illustrative, not real elevation data) with a GSAP-driven rising flood plane. */
function hash(x: number, y: number) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function noise(x: number, y: number) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const xf = x - xi, yf = y - yi;
  const u = xf * xf * (3 - 2 * xf), v = yf * yf * (3 - 2 * yf);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function height(x: number, z: number) {
  let h = 0, amp = 1, f = 0.18;
  for (let o = 0; o < 5; o++) { h += noise(x * f, z * f) * amp; amp *= 0.5; f *= 2.1; }
  const river = Math.exp(-Math.pow((z - Math.sin(x * 0.25) * 2.2) / 2.4, 2)); // meandering channel
  return h * 2.4 - river * 2.2 - 0.9;
}

function Terrain() {
  const geom = useMemo(() => {
    const g = new THREE.PlaneGeometry(40, 40, 180, 180);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position as THREE.BufferAttribute;
    const colors: number[] = [];
    const low = new THREE.Color("#1d3b2a"), mid = new THREE.Color("#3f6b3a"), high = new THREE.Color("#b9a77a");
    for (let i = 0; i < pos.count; i++) {
      const y = height(pos.getX(i), pos.getZ(i));
      pos.setY(i, y);
      const t = THREE.MathUtils.clamp((y + 1.5) / 4, 0, 1);
      const c = t < 0.5 ? low.clone().lerp(mid, t * 2) : mid.clone().lerp(high, (t - 0.5) * 2);
      colors.push(c.r, c.g, c.b);
    }
    g.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
    g.computeVertexNormals();
    return g;
  }, []);
  return (
    <mesh geometry={geom} receiveShadow>
      <meshStandardMaterial vertexColors roughness={0.95} metalness={0} flatShading />
    </mesh>
  );
}

function Water({ level }: { level: { y: number } }) {
  const ref = useRef<THREE.Mesh>(null);
  const mat = useRef<THREE.MeshPhysicalMaterial>(null);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    ref.current.position.y = level.y + Math.sin(clock.elapsedTime * 0.8) * 0.03;
    if (mat.current) mat.current.opacity = 0.62 + Math.sin(clock.elapsedTime * 0.5) * 0.04;
  });
  return (
    <mesh ref={ref} rotation-x={-Math.PI / 2}>
      <planeGeometry args={[40, 40, 1, 1]} />
      <meshPhysicalMaterial ref={mat} color="#2b8a9a" transparent opacity={0.62} roughness={0.15} metalness={0.1}
        transmission={0.2} clearcoat={1} />
    </mesh>
  );
}

function ScanRing() {
  const ref = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (!ref.current) return;
    const t = (clock.elapsedTime * 0.25) % 1;
    ref.current.scale.setScalar(1 + t * 18);
    (ref.current.material as THREE.MeshBasicMaterial).opacity = 0.25 * (1 - t);
  });
  return (
    <mesh ref={ref} rotation-x={-Math.PI / 2} position={[0, 2.2, 0]}>
      <ringGeometry args={[0.95, 1, 96]} />
      <meshBasicMaterial color="#ffffff" transparent opacity={0.25} side={THREE.DoubleSide} />
    </mesh>
  );
}

function Pins() {
  const pins = useMemo(() => [[-6, -3, "#ef4b3f"], [3, 2.5, "#f59a2f"], [9, -1, "#e9c23d"], [-11, 4, "#3ecf8e"]] as const, []);
  const group = useRef<THREE.Group>(null);
  useFrame(({ clock }) => {
    group.current?.children.forEach((c, i) => { c.position.y = 3 + Math.sin(clock.elapsedTime * 1.6 + i) * 0.25; });
  });
  return (
    <group ref={group}>
      {pins.map(([x, z, color], i) => (
        <mesh key={i} position={[x, 3, z]}>
          <octahedronGeometry args={[0.35]} />
          <meshStandardMaterial color={color} emissive={color} emissiveIntensity={0.9} />
        </mesh>
      ))}
    </group>
  );
}

export default function FloodScene({ className }: { className?: string }) {
  const level = useMemo(() => ({ y: -2.6 }), []);
  useEffect(() => {
    const tl = gsap.timeline({ repeat: -1, yoyo: true, repeatDelay: 1.2 });
    tl.to(level, { y: -0.35, duration: 6, ease: "sine.inOut" });
    return () => { tl.kill(); };
  }, [level]);
  return (
    <div className={className}>
      <Canvas camera={{ position: [18, 14, 22], fov: 42 }} dpr={[1, 1.75]} gl={{ antialias: true, alpha: true }}>
        <fog attach="fog" args={["#15181b", 30, 72]} />
        <ambientLight intensity={0.35} />
        <directionalLight position={[10, 18, 6]} intensity={1.6} color="#fff6e8" />
        <pointLight position={[-12, 6, -8]} intensity={22} color="#e9b85a" />
        <Terrain />
        <Water level={level} />
        <ScanRing />
        <Pins />
        <OrbitControls enablePan={false} enableZoom={false} autoRotate autoRotateSpeed={0.35} maxPolarAngle={1.2} minPolarAngle={0.6} />
      </Canvas>
    </div>
  );
}
