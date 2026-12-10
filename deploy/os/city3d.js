/*
 * Agent City — a real 3D scene.
 *
 * This is not an isometric drawing. Buildings are boxes in a world space with
 * a perspective camera. The camera orbits and zooms, faces are culled by their
 * normal, every object is depth-sorted, and each agent figure is placed from
 * the stored agent status. Only "working" figures move and only "working" or
 * "attention" lamps are lit. The scene never invents activity.
 *
 * No dependency is added: the projection, depth sort and shading are here and
 * stay small enough for a phone. A reduced-motion and a lean-quality mode are
 * built in.
 */
(function () {
  "use strict";

  const VERSION = "1.0.0";
  const TAU = Math.PI * 2;
  const FOV = 0.62;
  const MIN_DIST = 17;
  const MAX_DIST = 52;
  const REDUCED = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;

  const TONES = {
    research: { top: "#7fa293", left: "#59776b", right: "#4a655a" },
    assistant: { top: "#b9a58c", left: "#8c7a63", right: "#77664f" },
    sales: { top: "#c2a074", left: "#93764e", right: "#7e6443" },
    operations: { top: "#9c9b8d", left: "#727269", right: "#62625a" },
    developer: { top: "#8ba1b5", left: "#647c90", right: "#556b7e" },
    support: { top: "#a091b2", left: "#746a85", right: "#645b73" },
    scheduling: { top: "#ab9f8d", left: "#7b7162", right: "#6a6154" },
    custom: { top: "#ab9f8d", left: "#7b7162", right: "#6a6154" },
  };

  /* Fixed plots. A plot is space, not activity: it never changes with status. */
  const PLOTS = {
    assistant: { angle: 0, radius: 0, w: 6.2, d: 6.2, h: 12.4 },
    research: { angle: 150, radius: 11.6, w: 5.4, d: 4.6, h: 8.4 },
    sales: { angle: 210, radius: 11.6, w: 5.4, d: 4.6, h: 6.8 },
    operations: { angle: 270, radius: 11.6, w: 5.4, d: 4.6, h: 7.6 },
    developer: { angle: 330, radius: 11.6, w: 5.4, d: 4.6, h: 8.0 },
    support: { angle: 30, radius: 11.6, w: 5.4, d: 4.6, h: 6.2 },
    scheduling: { angle: 90, radius: 11.6, w: 5.4, d: 4.6, h: 6.6 },
    custom: { angle: 60, radius: 14.4, w: 5.0, d: 4.4, h: 6.0 },
  };

  const STATUS_LAMP = {
    working: "142,214,174",
    attention: "224,170,100",
    idle: "126,118,106",
    paused: "104,96,88",
  };

  const LIGHT = norm({ x: -0.48, y: 0.84, z: 0.34 });

  function rad(degrees) {
    return (degrees * Math.PI) / 180;
  }

  function norm(v) {
    const length = Math.hypot(v.x, v.y, v.z) || 1;
    return { x: v.x / length, y: v.y / length, z: v.z / length };
  }

  function dot(a, b) {
    return a.x * b.x + a.y * b.y + a.z * b.z;
  }

  function sub(a, b) {
    return { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
  }

  function cross(a, b) {
    return {
      x: a.y * b.z - a.z * b.y,
      y: a.z * b.x - a.x * b.z,
      z: a.x * b.y - a.y * b.x,
    };
  }

  function mix(a, b, t) {
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
  }

  function shade(hex, factor) {
    const value = hex.replace("#", "");
    const r = parseInt(value.slice(0, 2), 16);
    const g = parseInt(value.slice(2, 4), 16);
    const b = parseInt(value.slice(4, 6), 16);
    const clamp = (n) => Math.max(0, Math.min(255, Math.round(n * factor)));
    return `rgb(${clamp(r)},${clamp(g)},${clamp(b)})`;
  }

  function plotFor(agent, index) {
    const plot = PLOTS[agent.key] || PLOTS.custom;
    if (PLOTS[agent.key]) return plot;
    const outer = index % 6;
    return { ...plot, angle: 60 + outer * 60, radius: 15.2 };
  }

  function plotCenter(plot) {
    const a = rad(plot.angle);
    return {
      x: Math.sin(a) * plot.radius,
      z: Math.cos(a) * plot.radius,
      angle: a,
    };
  }

  /* The vertical field of view is fixed, so a narrow phone screen sees less of
     the city than a wide one. The fit distance keeps every plot inside the
     frame at any aspect ratio instead of cropping the outer ring. */
  function fitDistance(width, height) {
    const aspect = Math.max(0.55, width / Math.max(1, height));
    /* 42 keeps the near ground and a twelve-unit tower in the vertical frame;
       the horizontal term adds distance on a narrow screen. */
    return Math.max(42, Math.min(52, 18.4 / (Math.tan(FOV / 2) * aspect)));
  }

  function createCamera(width, height) {
    const dist = fitDistance(width, height);
    const camera = { yaw: 0.62, pitch: 0.58, dist };
    return {
      camera,
      target: { yaw: camera.yaw, pitch: camera.pitch, dist },
      viewport: { width, height },
    };
  }

  function buildView(camera, width, height) {
    const cy = Math.cos(camera.yaw);
    const sy = Math.sin(camera.yaw);
    const cp = Math.cos(camera.pitch);
    const sp = Math.sin(camera.pitch);
    const target = { x: 0, y: 2.4, z: 0 };
    const eye = {
      x: target.x + camera.dist * sy * cp,
      y: target.y + camera.dist * sp,
      z: target.z + camera.dist * cy * cp,
    };
    const forward = norm(sub(target, eye));
    const right = norm(cross({ x: 0, y: 1, z: 0 }, forward));
    const up = cross(forward, right);
    return {
      eye,
      forward,
      right,
      up,
      focal: (height * 0.5) / Math.tan(FOV / 2),
      cx: width / 2,
      cy: height * 0.52,
    };
  }

  function project(view, point) {
    const dx = point.x - view.eye.x;
    const dy = point.y - view.eye.y;
    const dz = point.z - view.eye.z;
    const depth = dx * view.forward.x + dy * view.forward.y + dz * view.forward.z;
    if (depth <= 0.15) return null;
    const rx = dx * view.right.x + dy * view.right.y + dz * view.right.z;
    const ux = dx * view.up.x + dy * view.up.y + dz * view.up.z;
    return {
      x: view.cx + (rx * view.focal) / depth,
      y: view.cy - (ux * view.focal) / depth,
      depth,
    };
  }

  function path(ctx, points) {
    if (!points.length) return false;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i].x, points[i].y);
    ctx.closePath();
    return true;
  }

  function roundRect(ctx, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + width - r, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + r);
    ctx.lineTo(x + width, y + height - r);
    ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    ctx.lineTo(x + r, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function circlePoints(center, radius, segments) {
    const points = [];
    for (let i = 0; i < segments; i += 1) {
      const a = (i / segments) * TAU;
      points.push({ x: center.x + Math.cos(a) * radius, y: center.y, z: center.z + Math.sin(a) * radius });
    }
    return points;
  }

  function mount(options) {
    const canvas = options.canvas;
    const stage = options.stage || canvas.parentElement;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return null;
    const agents = Array.isArray(options.agents) ? options.agents.slice() : [];
    const onOpenAgent = typeof options.onOpenAgent === "function" ? options.onOpenAgent : function () {};
    const controller = new AbortController();
    const signal = controller.signal;
    const state = {
      quality: readQuality(),
      motion: !(REDUCED && REDUCED.matches),
      time: 0,
      hits: [],
      selected: null,
      hoverId: null,
      dragging: false,
      moved: 0,
      lastPointer: null,
      raf: 0,
      last: 0,
      width: 0,
      height: 0,
      dpr: 1,
      fit: 33.5,
      userZoomed: false,
      pointers: new Map(),
      pinch: null,
    };
    const { camera, target } = createCamera(1, 1);

    function readQuality() {
      try {
        return window.localStorage.getItem("avenoris.city.quality") === "lean" ? "lean" : "high";
      } catch (error) {
        return "high";
      }
    }

    function saveQuality(value) {
      try {
        window.localStorage.setItem("avenoris.city.quality", value);
      } catch (error) {
        /* A blocked storage call must not break the scene. */
      }
    }

    function resize() {
      const rect = canvas.parentElement.getBoundingClientRect();
      const width = Math.max(280, Math.round(rect.width));
      const aspect = width < 560 ? 0.9 : 0.58;
      const height = Math.round(Math.max(320, Math.min(600, width * aspect)));
      state.dpr = Math.min(window.devicePixelRatio || 1, state.quality === "lean" ? 1 : 1.75);
      canvas.width = Math.round(width * state.dpr);
      canvas.height = Math.round(height * state.dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      state.width = width;
      state.height = height;
      state.fit = fitDistance(width, height);
      if (!state.userZoomed) {
        camera.dist = state.fit;
        target.dist = state.fit;
      }
      draw();
    }

    /* ---------------------------------------------------------------- ground */
    function drawGround(view) {
      const ctx2 = ctx;
      const width = state.width;
      const height = state.height;
      const gradient = ctx2.createLinearGradient(0, 0, 0, height);
      gradient.addColorStop(0, "#100f0d");
      gradient.addColorStop(0.55, "#16130f");
      gradient.addColorStop(1, "#1b1712");
      ctx2.fillStyle = gradient;
      ctx2.fillRect(0, 0, width, height);

      const haze = ctx2.createRadialGradient(width * 0.5, height * 0.5, 10, width * 0.5, height * 0.5, width * 0.8);
      haze.addColorStop(0, "rgba(120, 103, 78, 0.10)");
      haze.addColorStop(1, "rgba(0,0,0,0)");
      ctx2.fillStyle = haze;
      ctx2.fillRect(0, 0, width, height);

      const cell = 4;
      for (let x = -24; x < 24; x += cell) {
        for (let z = -24; z < 24; z += cell) {
          const corners = [
            project(view, { x, y: 0, z }),
            project(view, { x: x + cell, y: 0, z }),
            project(view, { x: x + cell, y: 0, z: z + cell }),
            project(view, { x, y: 0, z: z + cell }),
          ];
          if (corners.some((corner) => !corner)) continue;
          const parity = (Math.floor(x / cell) + Math.floor(z / cell)) % 2 === 0;
          ctx2.fillStyle = parity ? "#1c1814" : "#191612";
          path(ctx2, corners);
          ctx2.fill();
          ctx2.strokeStyle = "rgba(255,255,255,0.022)";
          ctx2.lineWidth = 1;
          ctx2.stroke();
        }
      }

      const plaza = circlePoints({ x: 0, z: 0 }, 7.6, 48)
        .map((point) => project(view, point))
        .filter(Boolean);
      if (plaza.length > 40) {
        ctx2.fillStyle = "#221d18";
        path(ctx2, plaza);
        ctx2.fill();
        ctx2.strokeStyle = "rgba(255,255,255,0.07)";
        ctx2.stroke();
      }

      const ring = circlePoints({ x: 0, z: 0 }, 15.6, 64)
        .map((point) => project(view, point))
        .filter(Boolean);
      if (ring.length > 52) {
        path(ctx2, ring);
        ctx2.strokeStyle = "rgba(190, 160, 120, 0.14)";
        ctx2.lineWidth = 2;
        ctx2.stroke();
      }
    }

    /* -------------------------------------------------------------- geometry */
    function buildingFaces(plot, center) {
      const angle = center.angle;
      const tan = { x: Math.cos(angle), z: -Math.sin(angle) };
      const out = { x: Math.sin(angle), z: Math.cos(angle) };
      const halfW = plot.w / 2;
      const halfD = plot.d / 2;
      const corners = [
        { x: center.x - tan.x * halfW - out.x * halfD, z: center.z - tan.z * halfW - out.z * halfD },
        { x: center.x + tan.x * halfW - out.x * halfD, z: center.z + tan.z * halfW - out.z * halfD },
        { x: center.x + tan.x * halfW + out.x * halfD, z: center.z + tan.z * halfW + out.z * halfD },
        { x: center.x - tan.x * halfW + out.x * halfD, z: center.z - tan.z * halfW + out.z * halfD },
      ];
      const faces = [];
      for (let i = 0; i < 4; i += 1) {
        const a = corners[i];
        const b = corners[(i + 1) % 4];
        const normal = norm({
          x: (a.z - b.z),
          y: 0,
          z: (b.x - a.x),
        });
        const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
        const away = { x: mid.x - center.x, z: mid.z - center.z };
        if (normal.x * away.x + normal.z * away.z < 0) {
          normal.x *= -1;
          normal.z *= -1;
        }
        faces.push({ a, b, normal, mid });
      }
      return { corners, faces, tan, out };
    }

    function drawBuilding(view, agent, plot, index) {
      const center = plotCenter(plot);
      const geometry = buildingFaces(plot, center);
      const tone = agent.tone || TONES[agent.key] || TONES.custom;
      const paused = agent.status === "paused" || agent.enabled === false;
      const status = paused ? "paused" : agent.status || "idle";
      const working = status === "working";
      const attention = status === "attention";
      const lit = working || attention;
      const height = plot.h;
      const base = 0.4;
      const alpha = paused ? 0.55 : 1;

      /* shadow on the ground */
      if (state.quality !== "lean") {
        const shadow = circlePoints(center, Math.max(plot.w, plot.d) * 0.62, 22)
          .map((point) => project(view, point))
          .filter(Boolean);
        if (shadow.length > 18) {
          ctx.fillStyle = "rgba(0,0,0,0.34)";
          path(ctx, shadow);
          ctx.fill();
        }
      }

      ctx.globalAlpha = alpha;

      /* plinth */
      const plinth = [];
      for (const corner of geometry.corners) {
        const outX = (corner.x - center.x) * 0.08;
        const outZ = (corner.z - center.z) * 0.08;
        plinth.push({ x: corner.x + outX, z: corner.z + outZ });
      }
      const plinthTop = plinth.map((corner) => project(view, { x: corner.x, y: 0.42, z: corner.z }));
      if (!plinthTop.some((point) => !point)) {
        ctx.fillStyle = "#29231d";
        path(ctx, plinthTop);
        ctx.fill();
        ctx.strokeStyle = "rgba(0,0,0,0.35)";
        ctx.stroke();
      }

      const sides = [];
      for (const face of geometry.faces) {
        const v0 = project(view, { x: face.a.x, y: base, z: face.a.z });
        const v1 = project(view, { x: face.b.x, y: base, z: face.b.z });
        const v2 = project(view, { x: face.b.x, y: height, z: face.b.z });
        const v3 = project(view, { x: face.a.x, y: height, z: face.a.z });
        if (!v0 || !v1 || !v2 || !v3) continue;
        const facing = face.normal.x * (view.eye.x - face.mid.x) + face.normal.z * (view.eye.z - face.mid.z);
        if (facing <= 0) continue;
        const brightness = 0.66 + 0.34 * Math.max(0, dot(face.normal, LIGHT));
        sides.push({ face, v0, v1, v2, v3, color: shade(tone.right, brightness) });
      }

      /* draw far faces first so near faces can cover their edge */
      sides.sort((a, b) => {
        const da = (a.face.mid.x - view.eye.x) ** 2 + (a.face.mid.z - view.eye.z) ** 2;
        const db = (b.face.mid.x - view.eye.x) ** 2 + (b.face.mid.z - view.eye.z) ** 2;
        return db - da;
      });

      for (const side of sides) {
        ctx.fillStyle = side.color;
        path(ctx, [side.v0, side.v1, side.v2, side.v3]);
        ctx.fill();
        ctx.strokeStyle = "rgba(0,0,0,0.24)";
        ctx.lineWidth = 1;
        ctx.stroke();

        /* Windows sit on the face plane, offset outward a little. The grid is
           geometry, not random lights: every lit cell belongs to this agent. */
        const rows = state.quality === "lean" ? 2 : 4;
        const columns = 3;
        for (let row = 0; row < rows; row += 1) {
          for (let column = 0; column < columns; column += 1) {
            const u0 = 0.16 + (column / columns) * 0.72;
            const u1 = u0 + 0.15;
            const y0 = base + height * (0.16 + (row / rows) * 0.66) - base;
            const y1 = y0 + height * 0.08;
            const offset = { x: side.face.normal.x * 0.05, z: side.face.normal.z * 0.05 };
            const p0 = mix({ x: side.face.a.x + offset.x, y: y0, z: side.face.a.z + offset.z }, { x: side.face.b.x + offset.x, y: y0, z: side.face.b.z + offset.z }, u0);
            const p1 = mix({ x: side.face.a.x + offset.x, y: y0, z: side.face.a.z + offset.z }, { x: side.face.b.x + offset.x, y: y0, z: side.face.b.z + offset.z }, u1);
            const p2 = { ...p1, y: y1 };
            const p3 = { ...p0, y: y1 };
            const quad = [project(view, p0), project(view, p1), project(view, p2), project(view, p3)];
            if (quad.some((point) => !point)) continue;
            ctx.fillStyle = lit
              ? `rgba(${attention ? "226,176,108" : "242,202,148"}, ${0.55 + ((row + column) % 3) * 0.14})`
              : "rgba(32,27,22,0.88)";
            path(ctx, quad);
            ctx.fill();
          }
        }
      }

      /* roof */
      const roof = geometry.corners
        .map((corner) => project(view, { x: corner.x, y: height, z: corner.z }))
        .filter(Boolean);
      if (roof.length === 4) {
        ctx.fillStyle = shade(tone.top, 1.05);
        path(ctx, roof);
        ctx.fill();
        ctx.strokeStyle = "rgba(0,0,0,0.3)";
        ctx.stroke();
        const inset = geometry.corners.map((corner) => ({
          x: corner.x + (center.x - corner.x) * 0.2,
          z: corner.z + (center.z - corner.z) * 0.2,
        }));
        const deck = inset.map((corner) => project(view, { x: corner.x, y: height + 0.16, z: corner.z })).filter(Boolean);
        if (deck.length === 4) {
          ctx.fillStyle = shade(tone.top, 0.82);
          path(ctx, deck);
          ctx.fill();
        }
      }

      /* lamp, lit only by a stored status */
      const lampColor = STATUS_LAMP[status] || STATUS_LAMP.idle;
      const lamp = project(view, { x: center.x, y: height + 1.15, z: center.z });
      if (lamp) {
        const radius = Math.max(2.2, (view.focal * 0.2) / lamp.depth);
        if (lit) {
          const glow = ctx.createRadialGradient(lamp.x, lamp.y, 0, lamp.x, lamp.y, radius * 6);
          glow.addColorStop(0, `rgba(${lampColor},0.55)`);
          glow.addColorStop(1, `rgba(${lampColor},0)`);
          ctx.fillStyle = glow;
          ctx.beginPath();
          ctx.arc(lamp.x, lamp.y, radius * 6, 0, TAU);
          ctx.fill();
        }
        ctx.fillStyle = `rgba(${lampColor},${lit ? 1 : 0.65})`;
        ctx.beginPath();
        ctx.arc(lamp.x, lamp.y, radius, 0, TAU);
        ctx.fill();
      }

      /* agent figure: the only moving part, and only when the backend says
         this agent is working */
      if (!paused) {
        const centerAngle = index * 1.7 + state.time * (working ? 0.55 : 0);
        let px = center.x + Math.sin(centerAngle) * (plot.w * 0.9);
        let pz = center.z + Math.cos(centerAngle) * (plot.w * 0.9);
        if (attention) {
          px = center.x + geometry.out.x * (plot.w * 0.95);
          pz = center.z + geometry.out.z * (plot.w * 0.95);
        }
        if (status === "idle") {
          px = center.x - geometry.out.x * (plot.w * 0.9);
          pz = center.z - geometry.out.z * (plot.w * 0.9);
        }
        drawPerson(view, px, pz, tone);
      }

      ctx.globalAlpha = 1;
      return {
        center,
        height,
        agent,
        status,
      };
    }

    function drawPerson(view, x, z, tone) {
      const segments = 8;
      const radius = 0.3;
      const bottom = 0.45;
      const top = 1.55;
      const coat = shade(tone.left, 0.9);
      const ringBottom = [];
      const ringTop = [];
      for (let i = 0; i < segments; i += 1) {
        const a = (i / segments) * TAU;
        ringBottom.push(project(view, { x: x + Math.cos(a) * radius, y: bottom, z: z + Math.sin(a) * radius }));
        ringTop.push(project(view, { x: x + Math.cos(a) * radius, y: top, z: z + Math.sin(a) * radius }));
      }
      if (ringBottom.some((point) => !point) || ringTop.some((point) => !point)) return;
      ctx.fillStyle = coat;
      for (let i = 0; i < segments; i += 1) {
        const j = (i + 1) % segments;
        path(ctx, [ringBottom[i], ringBottom[j], ringTop[j], ringTop[i]]);
        ctx.fill();
      }
      const head = project(view, { x, y: 1.84, z });
      if (!head) return;
      ctx.fillStyle = "#cbb89f";
      ctx.beginPath();
      ctx.arc(head.x, head.y, Math.max(1.4, (view.focal * 0.24) / head.depth), 0, TAU);
      ctx.fill();
      ctx.fillStyle = shade(tone.top, 1.1);
      ctx.fillRect(head.x - 2, head.y - 2, 4, 2);
    }

    function drawTree(view, x, z, scale) {
      const trunk = project(view, { x, y: 1.05 * scale, z });
      const base = project(view, { x, y: 0.05, z });
      if (!trunk || !base) return;
      ctx.strokeStyle = "#4a4036";
      ctx.lineWidth = Math.max(1, (view.focal * 0.09) / trunk.depth);
      ctx.beginPath();
      ctx.moveTo(base.x, base.y);
      ctx.lineTo(trunk.x, trunk.y);
      ctx.stroke();
      const layers = [
        { y: 1.9 * scale, r: 1.05 },
        { y: 2.5 * scale, r: 0.8 },
        { y: 3.0 * scale, r: 0.52 },
      ];
      for (const layer of layers) {
        const center = project(view, { x, y: layer.y, z });
        if (!center) continue;
        const r = (view.focal * layer.r) / center.depth;
        ctx.fillStyle = "#4e6a54";
        ctx.beginPath();
        ctx.moveTo(center.x, center.y - r * 0.9);
        ctx.lineTo(center.x + r, center.y + r * 0.35);
        ctx.lineTo(center.x - r, center.y + r * 0.35);
        ctx.closePath();
        ctx.fill();
      }
    }

    function drawLabels(view, buildings) {
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      const placed = [];
      for (const building of buildings) {
        const agent = building.agent;
        const compact = state.width < 560;
        /* Seven plates above seven towers collide. A plate appears for an agent
           that is working, waiting for approval or selected, and for the
           building under the pointer. The roster below is the full key. */
        const visiblePlate =
          building.status === "working" ||
          building.status === "attention" ||
          state.selected === agent.id ||
          state.hoverId === agent.id;
        if (!visiblePlate) continue;
        const point = project(view, {
          x: building.center.x,
          y: building.height + 2.5,
          z: building.center.z,
        });
        if (!point) continue;
        if (point.x < -60 || point.x > state.width + 60 || point.y < -30 || point.y > state.height + 30) continue;
        const name = String(agent.name || agent.key || "Agent");
        const statusLabel = statusText(building.status);
        const accent = STATUS_LAMP[building.status] || STATUS_LAMP.idle;
        const task = !compact && agent.currentTask?.title ? String(agent.currentTask.title) : "";
        const width = Math.min(
          compact ? 128 : 190,
          Math.max(compact ? 92 : 110, Math.max(name.length, Math.max(statusLabel.length, Math.min(task.length, 24))) * (compact ? 5.9 : 6.5) + 30),
        );
        const height = task ? 42 : 32;
        const x = Math.max(6, Math.min(state.width - width - 6, point.x - width / 2));
        let y = Math.max(10, Math.min(state.height - height - 8, point.y - height));
        /* Keep plates apart without hiding a status. A colliding plate moves up
           by a step, then a second step, and stays at the last position if the
           screen is very small. */
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const overlaps = placed.some(
            (rect) => x < rect.x + rect.w && x + width > rect.x && y < rect.y + rect.h && y + height > rect.y,
          );
          if (!overlaps) break;
          y -= height + 5;
        }
        y = Math.max(10, Math.min(state.height - height - 8, y));
        placed.push({ x, y, w: width, h: height });
        const selected = state.selected === agent.id;
        roundRect(ctx, x, y, width, height, 6);
        ctx.fillStyle = selected ? "rgba(34,29,24,0.96)" : "rgba(18,16,14,0.88)";
        ctx.fill();
        ctx.strokeStyle = selected ? `rgba(${accent},0.85)` : "rgba(255,255,255,0.09)";
        ctx.lineWidth = selected ? 1.5 : 1;
        ctx.stroke();
        ctx.fillStyle = `rgba(${accent},1)`;
        ctx.beginPath();
        ctx.arc(x + 12, y + 12, 2.4, 0, TAU);
        ctx.fill();
        ctx.fillStyle = "#efe8dd";
        ctx.font = `500 ${compact ? 11 : 12}px Geist, ui-sans-serif, system-ui, sans-serif`;
        ctx.fillText(name.length > 18 ? `${name.slice(0, 17)}…` : name, x + width / 2 + 4, y + 12);
        ctx.fillStyle = "#9a9184";
        ctx.font = `400 ${compact ? 9 : 10}px "Geist Mono", ui-monospace, monospace`;
        ctx.fillText(statusLabel, x + width / 2 + 4, y + 24);
        if (task) {
          const trimmed = task.length > 26 ? `${task.slice(0, 25)}…` : task;
          ctx.fillStyle = "#c6bbaa";
          ctx.fillText(trimmed, x + width / 2, y + 35);
        }
      }
    }

    function statusText(status) {
      if (status === "working") return "Working";
      if (status === "attention") return "Needs approval";
      if (status === "paused") return "Paused";
      return "Idle";
    }

    function draw() {
      if (!state.width || !state.height) return;
      ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
      const view = buildView(camera, state.width, state.height);
      drawGround(view);
      const items = [];
      const buildings = [];

      agents.forEach((agent, index) => {
        const plot = plotFor(agent, index);
        const center = plotCenter(plot);
        const depth = dot(sub({ x: center.x, y: plot.h / 2, z: center.z }, view.eye), view.forward);
        items.push({
          depth,
          draw: () => {
            const info = drawBuilding(view, agent, plot, index);
            buildings.push(info);
          },
        });
      });

      [
        [-8.4, 8.6, 1.0],
        [8.2, 7.4, 0.9],
        [-9.2, -7.8, 1.05],
        [9.4, -8.2, 0.95],
        [0, 18.6, 1.1],
      ].forEach(([x, z, scale]) => {
        items.push({
          depth: dot(sub({ x, y: 1.5, z }, view.eye), view.forward),
          draw: () => drawTree(view, x, z, scale),
        });
      });

      items.sort((a, b) => b.depth - a.depth);
      for (const item of items) item.draw();
      drawLabels(view, buildings);

      state.hits = buildings.map((building) => {
        const base = project(view, { x: building.center.x, y: 0.4, z: building.center.z });
        const top = project(view, { x: building.center.x, y: building.height, z: building.center.z });
        return base && top
          ? { agent: building.agent, x: base.x, y: base.y, top: top.y, height: building.height }
          : null;
      }).filter(Boolean);

      const live = stage.querySelector("[data-city-live]");
      if (live) {
        const working = agents.filter((agent) => agent.status === "working").length;
        live.textContent = `${working} working · drag to orbit · pinch or scroll to zoom`;
      }
    }

    function frame(now) {
      state.raf = window.requestAnimationFrame(frame);
      if (document.hidden) return;
      if (now - state.last < 24) return;
      state.last = now;
      if (state.motion) state.time += 0.024;
      camera.yaw += (target.yaw - camera.yaw) * 0.16;
      camera.pitch += (target.pitch - camera.pitch) * 0.16;
      camera.dist += (target.dist - camera.dist) * 0.16;
      draw();
    }

    /* ------------------------------------------------------------- controls */
    function pick(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      const x = ((clientX - rect.left) / rect.width) * state.width;
      const y = ((clientY - rect.top) / rect.height) * state.height;
      let best = null;
      let bestDistance = Infinity;
      for (const hit of state.hits) {
        const top = hit.top - 30;
        const dx = Math.abs(x - hit.x);
        const insideX = dx < 46;
        const insideY = y >= top && y <= hit.y + 18;
        const distance = Math.hypot(x - hit.x, y - (hit.top + hit.y) / 2);
        if (insideX && insideY && distance < bestDistance) {
          bestDistance = distance;
          best = hit;
        }
      }
      return best ? best.agent : null;
    }

    canvas.addEventListener(
      "pointerdown",
      (event) => {
        canvas.setPointerCapture(event.pointerId);
        state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        state.hoverId = null;
        canvas.classList.remove("is-over");
        if (state.pointers.size === 2) {
          const [a, b] = [...state.pointers.values()];
          state.pinch = {
            distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
            dist: target.dist,
          };
          state.dragging = false;
          state.lastPointer = null;
          canvas.classList.remove("is-dragging");
          return;
        }
        state.lastPointer = { x: event.clientX, y: event.clientY, id: event.pointerId };
        state.dragging = true;
        state.moved = 0;
        canvas.classList.add("is-dragging");
      },
      { signal },
    );

    /* Hover identifies a tower without a permanent plate. */
    canvas.addEventListener(
      "pointermove",
      (event) => {
        if (state.dragging || state.pointers.size > 1) return;
        const hovered = pick(event.clientX, event.clientY);
        const next = hovered ? hovered.id : null;
        if (next !== state.hoverId) {
          state.hoverId = next;
          canvas.classList.toggle("is-over", Boolean(next));
        }
      },
      { signal },
    );

    canvas.addEventListener(
      "pointermove",
      (event) => {
        if (state.pointers.has(event.pointerId)) {
          state.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        }
        if (state.pointers.size >= 2 && state.pinch) {
          const [a, b] = [...state.pointers.values()];
          const distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
          state.userZoomed = true;
          target.dist = Math.max(
            MIN_DIST,
            Math.min(MAX_DIST, state.pinch.dist * (state.pinch.distance / distance)),
          );
          state.moved += 8;
          return;
        }
        if (!state.lastPointer || state.lastPointer.id !== event.pointerId) return;
        const dx = event.clientX - state.lastPointer.x;
        const dy = event.clientY - state.lastPointer.y;
        state.moved += Math.abs(dx) + Math.abs(dy);
        target.yaw -= dx * 0.0075;
        target.pitch = Math.max(0.24, Math.min(0.92, target.pitch + dy * 0.004));
        state.lastPointer = { x: event.clientX, y: event.clientY, id: event.pointerId };
      },
      { signal },
    );

    function endPointer(event) {
      state.pointers.delete(event.pointerId);
      if (state.pointers.size < 2) state.pinch = null;
      if (!state.dragging) return;
      state.dragging = false;
      state.lastPointer = null;
      canvas.classList.remove("is-dragging");
      if (state.moved < 7) {
        const agent = pick(event.clientX, event.clientY);
        if (agent) {
          state.selected = agent.id;
          onOpenAgent(agent.id);
        }
      }
    }

    canvas.addEventListener("pointerup", endPointer, { signal });
    canvas.addEventListener(
      "pointerleave",
      () => {
        state.hoverId = null;
        canvas.classList.remove("is-over");
        draw();
      },
      { signal },
    );
    canvas.addEventListener("pointercancel", endPointer, { signal });

    canvas.addEventListener(
      "wheel",
      (event) => {
        event.preventDefault();
        state.userZoomed = true;
        target.dist = Math.max(MIN_DIST, Math.min(MAX_DIST, target.dist * Math.exp(event.deltaY * 0.0012)));
      },
      { signal, passive: false },
    );

    canvas.addEventListener(
      "keydown",
      (event) => {
        const key = event.key;
        if (key === "ArrowLeft") target.yaw -= 0.12;
        else if (key === "ArrowRight") target.yaw += 0.12;
        else if (key === "ArrowUp") target.pitch = Math.max(0.24, target.pitch - 0.06);
        else if (key === "ArrowDown") target.pitch = Math.min(0.92, target.pitch + 0.06);
        else if (key === "+" || key === "=") {
          state.userZoomed = true;
          target.dist = Math.max(MIN_DIST, target.dist - 3);
        } else if (key === "-" || key === "_") {
          state.userZoomed = true;
          target.dist = Math.min(MAX_DIST, target.dist + 3);
        }
        else if (key === "Enter" || key === " ") {
          const agent = state.hits[0]?.agent;
          if (agent) onOpenAgent(agent.id);
        } else return;
        event.preventDefault();
      },
      { signal },
    );

    stage.addEventListener(
      "click",
      (event) => {
        const button = event.target.closest("[data-city-action]");
        if (!button) return;
        const action = button.dataset.cityAction;
        if (action === "in") {
          state.userZoomed = true;
          target.dist = Math.max(MIN_DIST, target.dist - 4);
        }
        if (action === "out") {
          state.userZoomed = true;
          target.dist = Math.min(MAX_DIST, target.dist + 4);
        }
        if (action === "reset") {
          state.userZoomed = false;
          target.yaw = 0.62;
          target.pitch = 0.58;
          target.dist = state.fit;
        }
        if (action === "quality") {
          state.quality = state.quality === "high" ? "lean" : "high";
          saveQuality(state.quality);
          button.textContent = state.quality === "high" ? "Quality: High" : "Quality: Lean";
          resize();
          return;
        }
        if (action === "motion") {
          state.motion = !state.motion;
          button.textContent = state.motion ? "Motion: On" : "Motion: Still";
          button.setAttribute("aria-pressed", String(!state.motion));
          draw();
        }
      },
      { signal },
    );

    const observer = new ResizeObserver(() => resize());
    observer.observe(canvas.parentElement);

    if (REDUCED && REDUCED.addEventListener) {
      REDUCED.addEventListener(
        "change",
        () => {
          state.motion = !REDUCED.matches;
          const button = stage.querySelector('[data-city-action="motion"]');
          if (button) button.textContent = state.motion ? "Motion: On" : "Motion: Still";
          draw();
        },
        { signal },
      );
    }

    const motionButton = stage.querySelector('[data-city-action="motion"]');
    if (motionButton) {
      motionButton.textContent = state.motion ? "Motion: On" : "Motion: Still";
      motionButton.setAttribute("aria-pressed", String(!state.motion));
    }
    const qualityButton = stage.querySelector('[data-city-action="quality"]');
    if (qualityButton) qualityButton.textContent = state.quality === "high" ? "Quality: High" : "Quality: Lean";

    resize();
    state.raf = window.requestAnimationFrame(frame);

    return {
      version: VERSION,
      destroy() {
        window.cancelAnimationFrame(state.raf);
        observer.disconnect();
        controller.abort();
      },
    };
  }

  window.AvenorisCity = { version: VERSION, mount };
})();
