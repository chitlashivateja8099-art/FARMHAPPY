import { useEffect, useRef, useState } from "react";
import { Cloud, CloudRain, Pause, Play, RotateCcw, Sun, Sunset, ZoomIn, ZoomOut } from "lucide-react";
import type { AgroTwinZone } from "../types";

export type WeatherMode = "sunny" | "golden" | "overcast" | "rain";

interface AgroTwin3DCanvasProps {
  zones: AgroTwinZone[];
  waterLevel: number; // 0-100
  fertilizerLevel: number; // 0-100
  weather: WeatherMode;
  onWeatherChange: (w: WeatherMode) => void;
  selectedZoneId: string | null;
  onSelectZone: (zoneId: string) => void;
}

export function computeAdjustedZone(
  zone: AgroTwinZone,
  waterLevel: number,
  fertilizerLevel: number
): AgroTwinZone {
  // Baseline sliders are 65/65. Adjusting sliders dynamically updates moisture, fertility & health.
  const waterDelta = (waterLevel - 65) * 0.42;
  const fertDelta = (fertilizerLevel - 65) * 0.36;
  // Over-watering slightly penalizes already very wet plots
  const overWaterPenalty = waterLevel > 90 && zone.moistureScore > 82 ? -6 : 0;

  const moisture = Math.max(18, Math.min(99, Math.round(zone.moistureScore + waterDelta)));
  const fertility = Math.max(20, Math.min(99, Math.round(zone.fertilityScore + fertDelta)));
  const health = Math.max(
    20,
    Math.min(
      99,
      Math.round(zone.healthScore + waterDelta * 0.55 + fertDelta * 0.48 + overWaterPenalty)
    )
  );
  const status: AgroTwinZone["status"] =
    health >= 80 ? "optimal" : health >= 60 ? "moderate" : "needs_water";

  return {
    ...zone,
    healthScore: health,
    moistureScore: moisture,
    fertilityScore: fertility,
    status,
  };
}

function zoneColors(score: number): { top: string; left: string; right: string; crop: string; cropTip: string } {
  if (score >= 80) {
    return {
      top: "#22C55E",
      left: "#15803D",
      right: "#166534",
      crop: "#14532D",
      cropTip: "#4ADE80",
    };
  }
  if (score >= 60) {
    return {
      top: "#EAB308",
      left: "#CA8A04",
      right: "#A16207",
      crop: "#713F12",
      cropTip: "#FDE047",
    };
  }
  return {
    top: "#EA580C",
    left: "#C2410C",
    right: "#9A3412",
    crop: "#7C2D12",
    cropTip: "#FDBA74",
  };
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function shadeColor(hex: string, factor: number): string {
  const [r, g, b] = hexToRgb(hex);
  const rr = Math.max(0, Math.min(255, Math.round(r * factor)));
  const gg = Math.max(0, Math.min(255, Math.round(g * factor)));
  const bb = Math.max(0, Math.min(255, Math.round(b * factor)));
  return `rgb(${rr},${gg},${bb})`;
}

interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export function AgroTwin3DCanvas({
  zones,
  waterLevel,
  fertilizerLevel,
  weather,
  onWeatherChange,
  selectedZoneId,
  onSelectZone,
}: AgroTwin3DCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const yawRef = useRef(0.68);
  const pitchRef = useRef(0.56);
  const zoomRef = useRef(1.0);
  const draggingRef = useRef<{ x: number; y: number } | null>(null);
  const hitPolysRef = useRef<Array<{ zoneId: string; cx: number; cy: number; r: number }>>([]);
  const [autoRotate, setAutoRotate] = useState(true);

  const weatherRef = useRef(weather);
  weatherRef.current = weather;
  const waterRef = useRef(waterLevel);
  waterRef.current = waterLevel;
  const fertRef = useRef(fertilizerLevel);
  fertRef.current = fertilizerLevel;
  const zonesRef = useRef(zones);
  zonesRef.current = zones;
  const selectedRef = useRef(selectedZoneId);
  selectedRef.current = selectedZoneId;
  const autoRotateRef = useRef(autoRotate);
  autoRotateRef.current = autoRotate;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const rainDrops = Array.from({ length: 70 }, () => ({
      x: Math.random(),
      y: Math.random(),
      speed: 0.35 + Math.random() * 0.45,
      len: 10 + Math.random() * 14,
    }));

    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const render = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      elapsed += dt;

      if (autoRotateRef.current && !draggingRef.current) {
        yawRef.current += dt * 0.18;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = canvas.getBoundingClientRect();
      const width = Math.max(300, Math.round(rect.width));
      const height = Math.max(260, Math.round(rect.height));

      if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
        canvas.width = width * dpr;
        canvas.height = height * dpr;
      }

      ctx.save();
      ctx.scale(dpr, dpr);

      const wMode = weatherRef.current;
      const wLevel = waterRef.current;
      const fLevel = fertRef.current;

      // Sky gradient based on weather simulation
      const sky = ctx.createLinearGradient(0, 0, 0, height);
      if (wMode === "sunny") {
        sky.addColorStop(0, "#BAE6FD");
        sky.addColorStop(0.55, "#E0F2FE");
        sky.addColorStop(1, "#FEF3C7");
      } else if (wMode === "golden") {
        sky.addColorStop(0, "#7C2D12");
        sky.addColorStop(0.42, "#EA580C");
        sky.addColorStop(0.75, "#FBBF24");
        sky.addColorStop(1, "#FEF3C7");
      } else if (wMode === "overcast") {
        sky.addColorStop(0, "#64748B");
        sky.addColorStop(0.55, "#CBD5E1");
        sky.addColorStop(1, "#E2E8F0");
      } else {
        sky.addColorStop(0, "#1E293B");
        sky.addColorStop(0.55, "#334155");
        sky.addColorStop(1, "#475569");
      }
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, width, height);

      // Sun / Clouds indicator
      if (wMode === "sunny" || wMode === "golden") {
        const sunX = width * 0.82;
        const sunY = wMode === "golden" ? height * 0.28 : height * 0.16;
        const sunR = wMode === "golden" ? 30 : 24;
        const glow = ctx.createRadialGradient(sunX, sunY, sunR * 0.3, sunX, sunY, sunR * 3.4);
        glow.addColorStop(0, wMode === "golden" ? "rgba(254,240,138,0.95)" : "rgba(254,249,195,0.95)");
        glow.addColorStop(0.4, wMode === "golden" ? "rgba(251,146,60,0.35)" : "rgba(253,224,71,0.28)");
        glow.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(sunX, sunY, sunR * 3.4, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = wMode === "golden" ? "#FEF08A" : "#FFFBEB";
        ctx.beginPath();
        ctx.arc(sunX, sunY, sunR, 0, Math.PI * 2);
        ctx.fill();
      } else {
        // Stylized drifting clouds
        ctx.fillStyle = wMode === "rain" ? "rgba(15,23,42,0.45)" : "rgba(255,255,255,0.65)";
        for (let i = 0; i < 3; i++) {
          const cx = ((width * (0.2 + i * 0.32) + elapsed * (8 + i * 3)) % (width + 140)) - 70;
          const cy = 34 + (i % 2) * 20;
          ctx.beginPath();
          ctx.ellipse(cx, cy, 46, 16, 0, 0, Math.PI * 2);
          ctx.ellipse(cx - 24, cy + 5, 28, 12, 0, 0, Math.PI * 2);
          ctx.ellipse(cx + 26, cy + 4, 30, 12, 0, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Projection helper
      const yaw = yawRef.current;
      const pitch = pitchRef.current;
      const zoom = zoomRef.current;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const cosP = Math.cos(pitch);
      const sinP = Math.sin(pitch);
      const baseScale = Math.min(width, height) * 0.22 * zoom;
      const centerX = width * 0.5;
      const centerY = height * 0.57;

      const project = (v: Vec3) => {
        const rx = v.x * cosY - v.z * sinY;
        const rz = v.x * sinY + v.z * cosY;
        const ry = v.y * cosP - rz * sinP;
        const depth = v.y * sinP + rz * cosP + 6.5;
        const persp = 5.4 / Math.max(1.5, depth);
        return {
          x: centerX + rx * baseScale * persp,
          y: centerY - ry * baseScale * persp,
          depth,
          persp,
        };
      };

      const drawQuad = (pts: Vec3[], fill: string, stroke?: string, lineWidth = 1) => {
        const p = pts.map(project);
        ctx.beginPath();
        ctx.moveTo(p[0].x, p[0].y);
        for (let i = 1; i < p.length; i++) ctx.lineTo(p[i].x, p[i].y);
        ctx.closePath();
        ctx.fillStyle = fill;
        ctx.fill();
        if (stroke) {
          ctx.strokeStyle = stroke;
          ctx.lineWidth = lineWidth;
          ctx.stroke();
        }
        return p;
      };

      // Lighting tint
      const lightMult =
        wMode === "sunny" ? 1.05 : wMode === "golden" ? 0.96 : wMode === "overcast" ? 0.88 : 0.78;

      // Ground earth slab beneath the 3x3 farm plots
      const slabH = 0.24;
      const slabR = 2.02;
      const basePts: Vec3[] = [
        { x: -slabR, y: -slabH, z: -slabR },
        { x: slabR, y: -slabH, z: -slabR },
        { x: slabR, y: -slabH, z: slabR },
        { x: -slabR, y: -slabH, z: slabR },
      ];
      // Soft ground shadow
      drawQuad(
        basePts.map((pt) => ({ x: pt.x * 1.06, y: -slabH - 0.05, z: pt.z * 1.06 })),
        "rgba(20, 42, 24, 0.22)"
      );
      drawQuad(
        basePts.map((pt) => ({ x: pt.x, y: 0, z: pt.z })),
        shadeColor("#5C4033", lightMult),
        "#3E2723",
        1
      );
      // Draw side skirts of base slab
      const slabSides = [
        [0, 1],
        [1, 2],
        [2, 3],
        [3, 0],
      ];
      slabSides
        .map(([a, b]) => {
          const mid = {
            x: (basePts[a].x + basePts[b].x) / 2,
            y: -slabH / 2,
            z: (basePts[a].z + basePts[b].z) / 2,
          };
          return { a, b, depth: project(mid).depth };
        })
        .sort((s1, s2) => s2.depth - s1.depth)
        .forEach(({ a, b }) => {
          drawQuad(
            [
              { x: basePts[a].x, y: 0, z: basePts[a].z },
              { x: basePts[b].x, y: 0, z: basePts[b].z },
              basePts[b],
              basePts[a],
            ],
            shadeColor(a % 2 === 0 ? "#4E342E" : "#3E2723", lightMult)
          );
        });

      // Compute adjusted zones and sort back-to-front (painter's algorithm)
      const adjusted = zonesRef.current.map((z) => computeAdjustedZone(z, wLevel, fLevel));
      const tileSize = 1.16;
      const gap = 1.28;

      const sortedTiles = adjusted
        .map((z) => {
          const wx = (z.col - 1) * gap;
          const wz = (z.row - 1) * gap;
          const tileH = 0.08 + (z.healthScore / 100) * 0.28;
          const c = project({ x: wx, y: tileH * 0.5, z: wz });
          return { z, wx, wz, tileH, depth: c.depth };
        })
        .sort((a, b) => b.depth - a.depth);

      const newHitPolys: Array<{ zoneId: string; cx: number; cy: number; r: number }> = [];

      for (const { z, wx, wz, tileH } of sortedTiles) {
        const half = tileSize / 2;
        const colors = zoneColors(z.healthScore);
        const isSelected = selectedRef.current === z.zoneId;

        const topCorners: Vec3[] = [
          { x: wx - half, y: tileH, z: wz - half },
          { x: wx + half, y: tileH, z: wz - half },
          { x: wx + half, y: tileH, z: wz + half },
          { x: wx - half, y: tileH, z: wz + half },
        ];
        const botCorners: Vec3[] = topCorners.map((pt) => ({ x: pt.x, y: 0, z: pt.z }));

        // Draw visible sides back-to-front
        const sides = [
          { pts: [topCorners[0], topCorners[1], botCorners[1], botCorners[0]], col: colors.left },
          { pts: [topCorners[1], topCorners[2], botCorners[2], botCorners[1]], col: colors.right },
          { pts: [topCorners[2], topCorners[3], botCorners[3], botCorners[2]], col: colors.left },
          { pts: [topCorners[3], topCorners[0], botCorners[0], botCorners[3]], col: colors.right },
        ]
          .map((s) => ({
            ...s,
            depth:
              s.pts.reduce((sum, pt) => sum + project(pt).depth, 0) / s.pts.length,
          }))
          .sort((a, b) => b.depth - a.depth);

        sides.forEach((s) => {
          drawQuad(s.pts, shadeColor(s.col, lightMult), "rgba(0,0,0,0.12)", 0.7);
        });

        // Top terrain tile
        const topProj = drawQuad(
          topCorners,
          shadeColor(colors.top, lightMult),
          isSelected ? "#FEF3C7" : "rgba(255,255,255,0.28)",
          isSelected ? 2.5 : 1
        );

        // Animated irrigation drip line pulses when water level > 30
        if (wLevel > 30) {
          for (let r = -1; r <= 1; r++) {
            const pA = project({ x: wx - half * 0.82, y: tileH + 0.012, z: wz + r * 0.32 });
            const pB = project({ x: wx + half * 0.82, y: tileH + 0.012, z: wz + r * 0.32 });
            ctx.strokeStyle =
              wLevel >= 65 ? "rgba(56, 189, 248, 0.8)" : "rgba(125, 211, 252, 0.45)";
            ctx.lineWidth = Math.max(1, 1.8 * pA.persp);
            ctx.beginPath();
            ctx.moveTo(pA.x, pA.y);
            ctx.lineTo(pB.x, pB.y);
            ctx.stroke();

            // Moving droplet pulse
            const t = (elapsed * (0.4 + wLevel / 140) + (r + 1) * 0.33 + z.col * 0.2) % 1;
            const dx = pA.x + (pB.x - pA.x) * t;
            const dy = pA.y + (pB.y - pA.y) * t;
            ctx.fillStyle = "rgba(224,242,254,0.9)";
            ctx.beginPath();
            ctx.arc(dx, dy, 1.8 * pA.persp, 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // 3D swaying crop rows inside every plot
        const cropGrowth = Math.max(0.28, (z.healthScore / 100) * (0.75 + fLevel / 260));
        const swayAmp = wMode === "rain" ? 0.08 : 0.032;

        for (let rr = -1; rr <= 1; rr++) {
          for (let cc = -1; cc <= 1; cc++) {
            const px = wx + cc * 0.31;
            const pz = wz + rr * 0.31;
            const sway = Math.sin(elapsed * 2.6 + px * 2.3 + pz * 1.9) * swayAmp;
            const base = project({ x: px, y: tileH, z: pz });
            const stemH = 0.16 + cropGrowth * 0.24;
            const tip = project({ x: px + sway, y: tileH + stemH, z: pz + sway * 0.5 });

            // Stalk
            ctx.strokeStyle = colors.crop;
            ctx.lineWidth = Math.max(1.2, 2.2 * base.persp);
            ctx.beginPath();
            ctx.moveTo(base.x, base.y);
            ctx.lineTo(tip.x, tip.y);
            ctx.stroke();

            // Leaf canopy puff
            const leafR = (0.045 + cropGrowth * 0.042) * baseScale * tip.persp * 0.85;
            ctx.fillStyle = shadeColor(colors.cropTip, lightMult);
            ctx.beginPath();
            ctx.arc(tip.x, tip.y, Math.max(2.5, leafR), 0, Math.PI * 2);
            ctx.fill();

            // Tiny highlight speck
            ctx.fillStyle = "rgba(255,255,255,0.28)";
            ctx.beginPath();
            ctx.arc(tip.x - leafR * 0.25, tip.y - leafR * 0.25, Math.max(1, leafR * 0.3), 0, Math.PI * 2);
            ctx.fill();
          }
        }

        // Zone floating label badge
        const labelPos = project({ x: wx, y: tileH + 0.42 + cropGrowth * 0.16, z: wz });
        const plotLetter = z.zoneId.replace("plot-", "").toUpperCase();
        const badgeText = `${plotLetter} · ${z.healthScore}`;
        ctx.font = `700 ${Math.max(10, Math.round(10.5 * labelPos.persp))}px system-ui, -apple-system, sans-serif`;
        const tw = ctx.measureText(badgeText).width;
        const bw = tw + 12;
        const bh = 18;
        ctx.fillStyle = isSelected ? "#1B5E20" : "rgba(23, 38, 26, 0.82)";
        ctx.beginPath();
        ctx.roundRect(labelPos.x - bw / 2, labelPos.y - bh / 2, bw, bh, 9);
        ctx.fill();
        if (isSelected) {
          ctx.strokeStyle = "#F59E0B";
          ctx.lineWidth = 1.6;
          ctx.stroke();
        }
        ctx.fillStyle = "#FFFFFF";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(badgeText, labelPos.x, labelPos.y + 0.5);

        const cx = topProj.reduce((s, p) => s + p.x, 0) / 4;
        const cy = topProj.reduce((s, p) => s + p.y, 0) / 4;
        newHitPolys.push({
          zoneId: z.zoneId,
          cx,
          cy,
          r: Math.max(24, baseScale * 0.48),
        });
      }

      hitPolysRef.current = newHitPolys;

      // Rain droplets overlay when weather === rain
      if (wMode === "rain") {
        ctx.strokeStyle = "rgba(186, 230, 253, 0.58)";
        ctx.lineWidth = 1.2;
        for (const d of rainDrops) {
          d.y += d.speed * dt * 2.1;
          d.x -= d.speed * dt * 0.35;
          if (d.y > 1) {
            d.y = -0.05;
            d.x = Math.random();
          }
          if (d.x < 0) d.x = 1;
          const x1 = d.x * width;
          const y1 = d.y * height;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x1 - 4, y1 + d.len);
          ctx.stroke();
        }
      }

      // Corner HUD legend inside canvas
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(23, 38, 26, 0.72)";
      ctx.beginPath();
      ctx.roundRect(12, height - 34, 242, 24, 12);
      ctx.fill();
      ctx.font = "600 10px system-ui, -apple-system, sans-serif";
      const items = [
        { color: "#22C55E", label: "Optimal ≥80" },
        { color: "#EAB308", label: "Moderate" },
        { color: "#EA580C", label: "Dry / Needs Water" },
      ];
      let lx = 22;
      items.forEach((it) => {
        ctx.fillStyle = it.color;
        ctx.beginPath();
        ctx.arc(lx + 4, height - 22, 4, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = "#FFFFFF";
        ctx.fillText(it.label, lx + 12, height - 22);
        lx += ctx.measureText(it.label).width + 24;
      });

      ctx.restore();
      rafId = window.requestAnimationFrame(render);
    };

    rafId = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    draggingRef.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!draggingRef.current) return;
    const dx = e.clientX - draggingRef.current.x;
    const dy = e.clientY - draggingRef.current.y;
    draggingRef.current = { x: e.clientX, y: e.clientY };
    yawRef.current += dx * 0.009;
    pitchRef.current = Math.max(0.22, Math.min(1.12, pitchRef.current + dy * 0.007));
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    draggingRef.current = null;
    e.currentTarget.releasePointerCapture(e.pointerId);
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    let best: { zoneId: string; dist: number } | null = null;
    for (const h of hitPolysRef.current) {
      const dist = Math.hypot(x - h.cx, y - h.cy);
      if (dist <= h.r && (!best || dist < best.dist)) {
        best = { zoneId: h.zoneId, dist };
      }
    }
    if (best) onSelectZone(best.zoneId);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    zoomRef.current = Math.max(0.7, Math.min(1.5, zoomRef.current - e.deltaY * 0.0008));
  };

  return (
    <div className="relative rounded-2xl overflow-hidden border border-[#1B5E20]/25 bg-[#17261A] shadow-inner">
      <canvas
        ref={canvasRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onClick={handleClick}
        onWheel={handleWheel}
        className="w-full h-[320px] sm:h-[380px] block cursor-grab active:cursor-grabbing touch-none"
        aria-label="Interactive 3D AgroTwin Digital Twin Farm Visualization"
      />

      {/* Top-left Weather Simulator pills */}
      <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5 bg-[#17261A]/75 backdrop-blur-sm p-1 rounded-xl border border-white/15">
        {(
          [
            ["sunny", Sun, "Sun"],
            ["golden", Sunset, "Golden"],
            ["overcast", Cloud, "Cloudy"],
            ["rain", CloudRain, "Rain"],
          ] as Array<[WeatherMode, typeof Sun, string]>
        ).map(([mode, Icon, label]) => (
          <button
            key={mode}
            type="button"
            onClick={() => onWeatherChange(mode)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer ${
              weather === mode
                ? "bg-[#F59E0B] text-[#17261A]"
                : "text-white/85 hover:bg-white/15"
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{label}</span>
          </button>
        ))}
      </div>

      {/* Top-right 3D Camera Controls */}
      <div className="absolute top-3 right-3 flex items-center gap-1 bg-[#17261A]/75 backdrop-blur-sm p-1 rounded-xl border border-white/15">
        <button
          type="button"
          onClick={() => setAutoRotate((v) => !v)}
          title={autoRotate ? "Pause rotation" : "Auto-rotate"}
          className="p-1.5 rounded-lg text-white/90 hover:bg-white/15 cursor-pointer"
        >
          {autoRotate ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        </button>
        <button
          type="button"
          onClick={() => {
            zoomRef.current = Math.min(1.5, zoomRef.current + 0.14);
          }}
          title="Zoom in"
          className="p-1.5 rounded-lg text-white/90 hover:bg-white/15 cursor-pointer"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            zoomRef.current = Math.max(0.7, zoomRef.current - 0.14);
          }}
          title="Zoom out"
          className="p-1.5 rounded-lg text-white/90 hover:bg-white/15 cursor-pointer"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => {
            yawRef.current = 0.68;
            pitchRef.current = 0.56;
            zoomRef.current = 1.0;
          }}
          title="Reset 3D camera"
          className="p-1.5 rounded-lg text-white/90 hover:bg-white/15 cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Drag hint */}
      <div className="absolute bottom-3 right-3 hidden sm:block px-2.5 py-1 rounded-full bg-[#17261A]/70 text-[10px] font-medium text-white/90 pointer-events-none">
        Drag to orbit · Scroll to zoom · Click plot
      </div>
    </div>
  );
}
