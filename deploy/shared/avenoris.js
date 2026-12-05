/* ==========================================================================
   Avenoris interface engine (vanilla, no dependencies)
   --------------------------------------------------------------------------
   Techniques adapted from the libraries named in the brief, without adding
   their runtime weight to a plain-script, strict-CSP application:

     motiondivision/motion  inView + stagger + animate + spring-free easing
     greensock/GSAP         timeline sequencing for one purposeful entrance
     magicuidesign/magicui  number ticker, animated beam path, border beam
     DavidHDev/react-bits   count-up and click-spark restraint (press only)
     ibelick/motion-primitives  text/panel reveal, dialog motion

   All animation is transform/opacity/stroke-dashoffset. Live paths are driven
   exclusively by backend state, never by a random timer.
   ========================================================================== */

(function () {
  "use strict";

  const reduceQuery =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(prefers-reduced-motion: reduce)")
      : null;
  const reduce = () => Boolean(reduceQuery && reduceQuery.matches);
  const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
  const isFinePointer =
    typeof window.matchMedia === "function"
      ? window.matchMedia("(hover: hover) and (pointer: fine)")
      : null;

  const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

  /* ---------------------------------------------------------------- reveal */

  let revealObserver = null;

  function markIn(element) {
    element.classList.add("av-in");
    if (revealObserver) revealObserver.unobserve(element);
  }

  function prepareGroup(element) {
    const children = Array.from(element.children);
    children.forEach((child, index) => {
      child.style.setProperty("--av-i", String(Math.min(index, 6)));
    });
  }

  function observeReveals(root) {
    if (!revealObserver) return;
    root.querySelectorAll("[data-reveal], [data-reveal-group]").forEach((element) => {
      if (element.classList.contains("av-in")) return;
      if (element.hasAttribute("data-reveal-group")) prepareGroup(element);
      const delay = Number(element.getAttribute("data-reveal-delay") || 0);
      if (delay) element.style.setProperty("--av-delay", `${delay}ms`);
      revealObserver.observe(element);
    });
  }

  function initReveals() {
    if (reduce() || !("IntersectionObserver" in window)) {
      document
        .querySelectorAll("[data-reveal], [data-reveal-group]")
        .forEach((element) => element.classList.add("av-in"));
      return;
    }
    revealObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) markIn(entry.target);
        });
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
    observeReveals(document);
  }

  /* -------------------------------------------------------------- count-up */

  function countUp(element, value, options = {}) {
    const target = Number(value);
    if (!Number.isFinite(target)) return;
    const format =
      options.format || ((number) => Math.round(number).toLocaleString("nl-NL"));
    if (reduce() || !isFinePointer) {
      element.textContent = format(target);
      return;
    }
    const start = performance.now();
    const duration = options.duration || 720;
    const from = Number(element.dataset.from || 0);
    let frame = 0;
    const tick = (now) => {
      const progress = clamp((now - start) / duration, 0, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      element.textContent = format(from + (target - from) * eased);
      if (progress < 1) frame = requestAnimationFrame(tick);
      else element.dataset.from = String(target);
    };
    cancelAnimationFrame(Number(element.dataset.frame || 0));
    frame = requestAnimationFrame(tick);
    element.dataset.frame = String(frame);
  }

  /* -------------------------------------------------------- view transition */

  function transition(render) {
    if (typeof document.startViewTransition !== "function" || reduce()) {
      render();
      return null;
    }
    try {
      return document.startViewTransition(render);
    } catch {
      render();
      return null;
    }
  }

  /* ------------------------------------------------------------------ poll */

  function poll(task, intervalMs) {
    let timer = null;
    let stopped = false;
    let running = false;
    const run = async () => {
      if (stopped || running) return;
      if (document.visibilityState === "hidden") {
        schedule();
        return;
      }
      running = true;
      try {
        await task();
      } finally {
        running = false;
        schedule();
      }
    };
    const schedule = () => {
      if (stopped) return;
      timer = window.setTimeout(run, intervalMs);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && !stopped) {
        window.clearTimeout(timer);
        run();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    schedule();
    return function stop() {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }

  /* ----------------------------------------------------------- agent network */

  const SVG_NS = "http://www.w3.org/2000/svg";

  function svgEl(name, attributes = {}) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) {
      node.setAttribute(key, String(value));
    }
    return node;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function statusClass(status) {
    if (status === "working") return "working";
    if (status === "attention") return "attention";
    if (status === "paused") return "paused";
    return "idle";
  }

  function agentInitials(agent) {
    const key = String(agent.key || agent.name || "?").replace(/[^a-z0-9]/gi, "");
    return key.slice(0, 2).toUpperCase();
  }

  function network(container, initialData, options = {}) {
    const data = { agents: [], departments: [], systems: [], core: {}, ...initialData };
    const onSelect = typeof options.onSelect === "function" ? options.onSelect : null;
    let selectedId = options.selectedId || null;
    let nodes = [];
    let departmentLabels = [];
    let layout = null;
    let resizeFrame = 0;

    container.classList.add("av-net");
    container.innerHTML = "";

    const canvas = el("div", "av-net-canvas");
    const svg = svgEl("svg", {
      class: "av-net-edges",
      "aria-hidden": "true",
      preserveAspectRatio: "none",
    });
    const core = el("div", "av-net-core");
    const rail = el("div", "av-net-rail");
    canvas.append(svg, core);
    container.append(canvas, rail);

    function orderedAgents() {
      const order = new Map(
        (data.departments || []).map((department, index) => [department.id, index]),
      );
      return [...(data.agents || [])].sort((a, b) => {
        const departmentDelta =
          (order.get(a.departmentId) ?? 99) - (order.get(b.departmentId) ?? 99);
        if (departmentDelta !== 0) return departmentDelta;
        return String(a.name || "").localeCompare(String(b.name || ""));
      });
    }

    function renderCore() {
      core.innerHTML = "";
      core.append(el("span", "av-core-mark", "A"));
      core.append(el("strong", "av-core-name", data.core?.name || "Workspace"));
      core.append(
        el(
          "span",
          "av-core-meta",
          data.core?.meta || `${(data.agents || []).length} agents · tenant isolated`,
        ),
      );
      const state = el("span", "av-core-state");
      const dot = el("i", `av-dot ${data.core?.state || "idle"}`);
      state.append(dot, document.createTextNode(data.core?.stateLabel || "stored projection"));
      core.append(state);
    }

    function renderRail() {
      rail.innerHTML = "";
      const order = new Map(
        (data.departments || []).map((department, index) => [department.id, index]),
      );
      const departments = [...(data.departments || [])].sort(
        (a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
      );
      departments.forEach((department) => {
        const members = (data.agents || []).filter(
          (agent) => agent.departmentId === department.id,
        );
        const group = el("section", "av-net-rail-group");
        const head = el("header", "av-net-rail-head");
        head.append(
          el("strong", null, department.name),
          el("span", null, members.length ? `${members.length} agent${members.length === 1 ? "" : "s"}` : "unstaffed"),
        );
        group.append(head);
        if (!members.length) {
          group.append(el("p", "av-net-rail-empty", "No agent provisioned for this department."));
        }
        members.forEach((agent) => {
          const button = el("button", "av-net-rail-item");
          button.type = "button";
          button.dataset.networkAgent = String(agent.id);
          button.setAttribute(
            "aria-label",
            `${agent.name}, ${agent.role || "agent"}, ${agent.statusLabel || agent.status}${
              agent.task ? `, ${agent.task}` : ""
            }`,
          );
          const glyph = el("span", "av-node-glyph", agentInitials(agent));
          const copy = el("span", "av-node-copy");
          copy.append(
            el("strong", null, agent.name),
            el("span", null, agent.task || agent.statusLabel || agent.status),
          );
          const dot = el("span", "av-node-state");
          dot.append(el("i", `av-dot ${statusClass(agent.status)}`));
          button.append(glyph, copy, dot);
          button.addEventListener("click", () => selectAgent(agent.id));
          group.append(button);
        });
        rail.append(group);
      });
    }

    function buildNodes() {
      canvas.querySelectorAll(".av-node, .av-dept, .av-system, .av-net-empty").forEach((node) =>
        node.remove(),
      );
      nodes = [];
      departmentLabels = [];

      orderedAgents().forEach((agent) => {
        const button = el("button", `av-node ${statusClass(agent.status)}`);
        button.type = "button";
        button.dataset.networkAgent = String(agent.id);
        button.setAttribute("aria-pressed", String(agent.id === selectedId));
        const description = `${agent.name}, ${agent.statusLabel || agent.status}${
          agent.task ? `, ${agent.task}` : ""
        }`;
        button.setAttribute("aria-label", description);
        button.title = description;

        const glyph = el("span", "av-node-glyph", agentInitials(agent));
        const copy = el("span", "av-node-copy");
        const name = el("strong", null, agent.name);
        const task = el("span", `av-node-task`, agent.task || agent.statusLabel || agent.status);
        copy.append(name, task);
        const state = el("span", "av-node-state");
        state.append(el("i", null));
        button.append(glyph, copy, state);
        button.addEventListener("click", () => selectAgent(agent.id));
        canvas.append(button);
        nodes.push({ agent, element: button, task });
      });

      // One station label per department, placed between its agents' angles.
      const agentAngles = new Map();
      nodes.forEach((node, index) => {
        agentAngles.set(node.agent.id, (index / Math.max(nodes.length, 1)) * Math.PI * 2 - Math.PI / 2);
      });
      (data.departments || []).forEach((department) => {
        const members = nodes.filter((node) => node.agent.departmentId === department.id);
        // Unstaffed departments stay in the mobile rail and the footnote; a
        // ring label with no agent would collide with real nodes.
        if (!members.length) return;
        const first = agentAngles.get(members[0].agent.id);
        const last = agentAngles.get(members[members.length - 1].agent.id);
        const angle = members.length === 1 ? first : (first + last) / 2;
        const label = el("div", "av-dept");
        const name = el("b", null, department.name);
        const count = document.createTextNode(`${members.length}`);
        label.append(name, count);
        label.dataset.department = department.id;
        canvas.append(label);
        departmentLabels.push({ department, element: label, angle, members: members.length });
      });

      // Systems that the tenant really owns, drawn as satellites of the core.
      (data.systems || []).forEach((system, index) => {
        const box = el("div", `av-system${system.connected ? " is-connected" : ""}`);
        box.append(el("b", null, system.label));
        box.append(
          document.createTextNode(`${system.value}${system.meta ? ` · ${system.meta}` : ""}`),
        );
        box.dataset.system = system.id;
        box.dataset.index = String(index);
        canvas.append(box);
      });

      if (!nodes.length) {
        canvas.append(
          el("p", "av-net-empty", "The tenant has no agent rows. Nothing is drawn as live."),
        );
      }

      rail.querySelectorAll("[data-network-agent]").forEach((item) => {
        item.classList.toggle("is-selected", item.dataset.networkAgent === selectedId);
      });
    }

    function bezier(fromX, fromY, toX, toY, bend) {
      const midX = (fromX + toX) / 2;
      const midY = (fromY + toY) / 2;
      const dx = toX - fromX;
      const dy = toY - fromY;
      const length = Math.hypot(dx, dy) || 1;
      const controlX = midX + (-dy / length) * bend;
      const controlY = midY + (dx / length) * bend;
      return `M${fromX.toFixed(2)} ${fromY.toFixed(2)} Q${controlX.toFixed(2)} ${controlY.toFixed(
        2,
      )} ${toX.toFixed(2)} ${toY.toFixed(2)}`;
    }

    function drawEdges() {
      if (!layout) return;
      svg.innerHTML = "";
      const { width, height, centerX, centerY, radius, systemPositions, labelPositions } = layout;
      svg.setAttribute("viewBox", `0 0 ${width} ${height}`);

      // Department arcs sit outside the useful geometry, quiet until staffed.
      departmentLabels.forEach((label, index) => {
        const position = labelPositions[index];
        if (!position) return;
        label.element.style.left = `${position.x}px`;
        label.element.style.top = `${position.y}px`;
        label.element.classList.toggle("is-lit", label.members > 0);
      });

      canvas.querySelectorAll(".av-system").forEach((box) => {
        const position = systemPositions[Number(box.dataset.index) || 0];
        if (!position) return;
        box.style.left = `${position.x}px`;
        box.style.top = `${position.y}px`;
      });

      const active = [];
      nodes.forEach((node, index) => {
        const angle = (index / Math.max(nodes.length, 1)) * Math.PI * 2 - Math.PI / 2;
        const x = centerX + Math.cos(angle) * radius;
        const y = centerY + Math.sin(angle) * radius;
        node.element.style.left = `${x}px`;
        node.element.style.top = `${y}px`;
        node.element.classList.toggle("is-selected", node.agent.id === selectedId);
        node.element.classList.toggle(
          "is-dimmed",
          Boolean(selectedId) && node.agent.id !== selectedId,
        );

        const path = svgEl("path", {
          class: "av-edge",
          d: bezier(centerX, centerY, x, y, 10 + (index % 3) * 4),
        });
        const state = statusClass(node.agent.status);
        if (node.agent.id === selectedId) path.classList.add("is-selected");
        else if (selectedId) path.classList.add("is-dim");
        else if (state === "working") path.classList.add("is-active");
        else if (state === "attention") path.classList.add("is-attention");
        else if (state === "paused") path.classList.add("is-paused");
        svg.append(path);

        if (
          !selectedId &&
          (state === "working" || state === "attention") &&
          !reduce()
        ) {
          active.push({ path: path.getAttribute("d"), state, index });
        }
      });

      // Systems connect to the core only; no agent mapping is invented.
      (data.systems || []).forEach((system, index) => {
        const position = systemPositions[index];
        if (!position) return;
        const path = svgEl("path", {
          class: `av-edge${system.connected ? " is-active" : ""}`,
          d: bezier(centerX, centerY, position.x, position.y, 14),
        });
        svg.append(path);
      });

      active.forEach((item) => {
        const dot = svgEl("circle", {
          class: `av-pulse${item.state === "attention" ? " is-attention" : ""}`,
          r: 2,
        });
        const motion = svgEl("animateMotion", {
          dur: item.state === "attention" ? "4.2s" : "3.1s",
          repeatCount: "indefinite",
          path: item.path,
          begin: `${-(item.index * 0.37).toFixed(2)}s`,
        });
        dot.append(motion);
        svg.append(dot);
      });
    }

    function measure() {
      const width = container.clientWidth;
      const height = Math.max(container.clientHeight, 520);
      if (!width) return null;
      const centerX = width / 2;
      const centerY = height / 2 + 4;
      const radius = clamp(Math.min(width * 0.335, height * 0.385), 156, 296);
      const systemOffset = clamp(width * 0.17, 136, 172);
      const systemPositions = [
        { x: centerX - systemOffset, y: centerY + 108 },
        { x: centerX + systemOffset, y: centerY + 108 },
      ];
      const labelPositions = departmentLabels.map((label) => {
        const labelRadius = radius + 48;
        return {
          x: centerX + Math.cos(label.angle) * labelRadius,
          y: centerY + Math.sin(label.angle) * labelRadius,
        };
      });
      return { width, height, centerX, centerY, radius, systemPositions, labelPositions };
    }

    function reflow() {
      layout = measure();
      if (!layout) return;
      container.style.minHeight = `${layout.height}px`;
      drawEdges();
    }

    function selectAgent(id) {
      selectedId = selectedId === id ? null : id;
      nodes.forEach((node) => {
        const isSelected = node.agent.id === selectedId;
        node.element.classList.toggle("is-selected", isSelected);
        node.element.setAttribute("aria-pressed", String(isSelected));
        node.element.classList.toggle("is-dimmed", Boolean(selectedId) && !isSelected);
      });
      rail.querySelectorAll("[data-network-agent]").forEach((item) => {
        item.classList.toggle("is-selected", item.dataset.networkAgent === selectedId);
      });
      drawEdges();
      if (onSelect) onSelect(selectedId);
    }

    function update(next) {
      Object.assign(data, next);
      renderCore();
      renderRail();
      buildNodes();
      reflow();
    }

    function onResize() {
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(reflow);
    }

    renderCore();
    renderRail();
    buildNodes();
    reflow();

    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(onResize) : null;
    observer?.observe(container);
    window.addEventListener("resize", onResize, { passive: true });

    return {
      update,
      select: selectAgent,
      refresh: reflow,
      get selected() {
        return selectedId;
      },
      destroy() {
        observer?.disconnect();
        window.removeEventListener("resize", onResize);
      },
    };
  }

  /* ------------------------------------------------------------------ chart */

  function niceMax(value) {
    if (value <= 0) return 1;
    const power = Math.pow(10, Math.floor(Math.log10(value)));
    const scaled = value / power;
    const step = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10;
    return step * power;
  }

  function smoothPath(points) {
    if (!points.length) return "";
    if (points.length === 1) return `M${points[0].x} ${points[0].y}`;
    let d = `M${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`;
    for (let index = 0; index < points.length - 1; index += 1) {
      const p0 = points[index - 1] || points[index];
      const p1 = points[index];
      const p2 = points[index + 1];
      const p3 = points[index + 2] || p2;
      const c1x = p1.x + (p2.x - p0.x) / 6;
      const c1y = p1.y + (p2.y - p0.y) / 6;
      const c2x = p2.x - (p3.x - p1.x) / 6;
      const c2y = p2.y - (p3.y - p1.y) / 6;
      d += ` C${c1x.toFixed(2)} ${c1y.toFixed(2)} ${c2x.toFixed(2)} ${c2y.toFixed(
        2,
      )} ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
    }
    return d;
  }

  function lineChart(container, config = {}) {
    const points = Array.isArray(config.points) ? config.points : [];
    const format =
      config.format || ((value) => Math.round(value).toLocaleString("nl-NL"));
    let destroy = () => {};

    function draw() {
      destroy();
      container.innerHTML = "";
      container.classList.add("av-chart");
      const width = Math.max(container.clientWidth, 300);
      const height = config.height || 236;
      const padding = { top: 18, right: 12, bottom: 26, left: 46 };
      const plotWidth = width - padding.left - padding.right;
      const plotHeight = height - padding.top - padding.bottom;
      const svg = svgEl("svg", {
        viewBox: `0 0 ${width} ${height}`,
        width,
        height,
        role: "img",
        "aria-label": config.label || "Usage trace",
      });
      const maxValue = niceMax(Math.max(...points.map((point) => Number(point.value) || 0), 1));
      const stepX = points.length > 1 ? plotWidth / (points.length - 1) : 0;
      const coords = points.map((point, index) => ({
        x: padding.left + (points.length > 1 ? index * stepX : plotWidth / 2),
        y: padding.top + plotHeight - (Number(point.value) / maxValue) * plotHeight,
      }));

      // Muted grid and mono labels, three ticks is enough.
      for (let tick = 0; tick <= 3; tick += 1) {
        const y = padding.top + (plotHeight / 3) * tick;
        svg.append(
          svgEl("line", {
            class: "grid-line",
            x1: padding.left,
            x2: width - padding.right,
            y1: y,
            y2: y,
          }),
        );
        const label = svgEl("text", {
          class: "axis-label",
          x: padding.left - 8,
          y: y + 3,
          "text-anchor": "end",
        });
        label.textContent = format(maxValue - (maxValue / 3) * tick);
        svg.append(label);
      }

      if (points.length && coords.length) {
        const linePath = smoothPath(coords);
        const areaPath = `${linePath} L${coords[coords.length - 1].x.toFixed(2)} ${(
          padding.top + plotHeight
        ).toFixed(2)} L${coords[0].x.toFixed(2)} ${(padding.top + plotHeight).toFixed(2)} Z`;
        const area = svgEl("path", { class: "trace-area", d: areaPath });
        const line = svgEl("path", { class: "trace-line", d: linePath });
        svg.append(area, line);

        coords.forEach((point, index) => {
          const dot = svgEl("circle", {
            class: `trace-dot${index === coords.length - 1 ? " is-last" : ""}`,
            cx: point.x,
            cy: point.y,
            r: index === coords.length - 1 ? 2.6 : 0,
          });
          svg.append(dot);
        });

        if (!reduce() && typeof line.animate === "function") {
          const length = line.getTotalLength();
          line.style.strokeDasharray = String(length);
          line.style.strokeDashoffset = String(length);
          area.style.opacity = "0";
          line
            .animate(
              [{ strokeDashoffset: length }, { strokeDashoffset: 0 }],
              { duration: 880, easing: EASE, fill: "forwards" },
            )
            .finished.catch(() => {});
          area.animate([{ opacity: 0 }, { opacity: 1 }], {
            duration: 700,
            delay: 180,
            easing: EASE,
            fill: "forwards",
          });
        }

        if (points.length > 1) {
          const crosshair = svgEl("line", {
            class: "crosshair",
            y1: padding.top,
            y2: padding.top + plotHeight,
            x1: 0,
            x2: 0,
            opacity: 0,
          });
          const hoverDot = svgEl("circle", {
            class: "trace-dot is-last",
            r: 3.2,
            opacity: 0,
          });
          const hit = svgEl("rect", {
            class: "hit",
            x: padding.left,
            y: padding.top,
            width: plotWidth,
            height: plotHeight,
          });
          svg.append(crosshair, hoverDot, hit);
          const tip = el("div", "av-tip");
          tip.hidden = true;
          container.append(tip);
          let activeIndex = -1;

          const move = (event) => {
            const box = svg.getBoundingClientRect();
            const relativeX = ((event.clientX - box.left) / box.width) * width;
            const index = clamp(
              Math.round((relativeX - padding.left) / (stepX || 1)),
              0,
              coords.length - 1,
            );
            if (index === activeIndex) return;
            activeIndex = index;
            const point = coords[index];
            crosshair.setAttribute("x1", point.x);
            crosshair.setAttribute("x2", point.x);
            crosshair.setAttribute("opacity", "1");
            hoverDot.setAttribute("cx", point.x);
            hoverDot.setAttribute("cy", point.y);
            hoverDot.setAttribute("opacity", "1");
            const source = points[index];
            tip.innerHTML = "";
            tip.append(
              el("strong", null, format(source.value)),
              document.createElement("br"),
              el("span", null, source.label || ""),
            );
            const scale = box.width / width;
            tip.style.left = `${clamp(point.x * scale, 56, box.width - 56)}px`;
            tip.style.top = `${point.y * scale - 8}px`;
            tip.hidden = false;
          };
          const leave = () => {
            activeIndex = -1;
            crosshair.setAttribute("opacity", "0");
            hoverDot.setAttribute("opacity", "0");
            tip.hidden = true;
          };
          hit.addEventListener("pointermove", move);
          hit.addEventListener("pointerleave", leave);
          destroy = () => {
            hit.removeEventListener("pointermove", move);
            hit.removeEventListener("pointerleave", leave);
          };
        }
      }

      container.append(svg);
      const footer = el("p", "av-chart-foot");
      footer.style.cssText =
        "display:flex;justify-content:space-between;gap:12px;margin:8px 0 0;color:var(--av-muted);font-family:var(--av-mono);font-size:9px;line-height:1.5";
      footer.append(
        el("span", null, points[0]?.label || ""),
        el("span", null, points[points.length - 1]?.label || ""),
      );
      container.append(footer);
    }

    let frame = 0;
    const onResize = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    draw();
    window.addEventListener("resize", onResize, { passive: true });
    return {
      refresh: draw,
      destroy() {
        window.removeEventListener("resize", onResize);
        destroy();
      },
    };
  }

  function barChart(container, config = {}) {
    const items = Array.isArray(config.items) ? config.items : [];
    const format =
      config.format || ((value) => Math.round(value).toLocaleString("nl-NL"));
    container.classList.add("av-chart");
    let raf = 0;
    let lastWidth = 0;
    const render = () => {
    const width = Math.max(container.clientWidth, 280);
    lastWidth = width;
    container.innerHTML = "";
    const height = config.height || 168;
    const padding = { top: 12, right: 8, bottom: 30, left: 8 };
    const plotWidth = width - padding.left - padding.right;
    const plotHeight = height - padding.top - padding.bottom;
    const svg = svgEl("svg", {
      viewBox: `0 0 ${width} ${height}`,
      width,
      height,
      role: "img",
      "aria-label": config.label || "Distribution",
    });
    const maxValue = Math.max(...items.map((item) => Number(item.value) || 0), 1);
    // A single request should still read as a bar, not fill the whole frame.
    const scaleMax = Math.max(maxValue, Number(config.minScale) || 4);
    const gap = 10;
    const barWidth = Math.max(
      12,
      (plotWidth - gap * Math.max(items.length - 1, 0)) / Math.max(items.length, 1),
    );
    const bars = [];
    items.forEach((item, index) => {
      const value = Number(item.value) || 0;
      const barHeight = (value / scaleMax) * plotHeight;
      const x = padding.left + index * (barWidth + gap);
      const y = padding.top + plotHeight - barHeight;
      const bar = svgEl("rect", {
        class: `av-bar${item.accent ? " is-accent" : ""}`,
        x,
        y,
        width: barWidth,
        height: Math.max(barHeight, 1),
        rx: 2,
      });
      const title = svgEl("title");
      title.textContent = `${item.label}: ${format(value)}`;
      bar.append(title);
      svg.append(bar);
      bars.push(bar);
      const label = svgEl("text", {
        class: "bar-label",
        x: x + barWidth / 2,
        y: height - 10,
        "text-anchor": "middle",
      });
      label.textContent = item.short || item.label;
      svg.append(label);
      if (item.value > 0) {
        const figure = svgEl("text", {
          class: "bar-label",
          x: x + barWidth / 2,
          y: Math.max(y - 6, 10),
          "text-anchor": "middle",
        });
        figure.textContent = format(value);
        svg.append(figure);
      }
    });
    if (!reduce()) {
      bars.forEach((bar, index) => {
        if (typeof bar.animate !== "function") return;
        bar.style.transformOrigin = "bottom";
        bar.animate([{ transform: "scaleY(0)" }, { transform: "scaleY(1)" }], {
          duration: 520,
          delay: index * 45,
          easing: EASE,
          fill: "backwards",
        });
      });
    }
    container.append(svg);
    };
    const onResize = () => {
      const next = Math.max(container.clientWidth, 280);
      if (Math.abs(next - lastWidth) < 2) return;
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(render);
    };
    const observer =
      typeof ResizeObserver === "function" ? new ResizeObserver(onResize) : null;
    observer?.observe(container);
    window.addEventListener("resize", onResize, { passive: true });
    render();
    return {
      destroy() {
        cancelAnimationFrame(raf);
        observer?.disconnect();
        window.removeEventListener("resize", onResize);
        container.innerHTML = "";
      },
    };
  }

  /* ------------------------------------------------------------- bootstraps */

  function ready(callback) {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", callback, { once: true });
    } else {
      callback();
    }
  }

  function start() {
    document.documentElement.classList.add("av-motion-ready");
    initReveals();
    document.querySelectorAll("[data-count]").forEach((element) => {
      countUp(element, element.getAttribute("data-count"), {
        format: (value) =>
          String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, "."),
      });
    });
  }

  ready(start);

  window.Avenoris = {
    reduceMotion: reduce,
    isFinePointer: () => Boolean(isFinePointer && isFinePointer.matches),
    reveal: () => observeReveals(document),
    countUp,
    transition,
    poll,
    network,
    lineChart,
    barChart,
    statusClass,
    ready,
  };
})();
