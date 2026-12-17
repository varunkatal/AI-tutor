// Builds chalk-style SVG diagrams from the tutor's "draw" data:
// triangle, number line, graph, circle, or a custom SVG (cleaned with DOMPurify first).

const SVG_NS = "http://www.w3.org/2000/svg";
const WIDTH = 320;
const HEIGHT = 240;
const PADDING = 40;
const NUMBER_LINE_HEIGHT = 90; // a number line needs much less height than other drawings

// Main entry: returns an <svg> element for this drawing, or null if there is nothing to draw.
export function renderDiagram(draw) {
  if (!draw || !draw.type || draw.type === "none") return null;
  const data = draw.data || {};

  try {
    if (draw.type === "triangle") return drawTriangle(data);
    if (draw.type === "number_line") return drawNumberLine(data);
    if (draw.type === "graph") return drawGraph(data);
    if (draw.type === "circle") return drawCircle(data);
    if (draw.type === "custom_svg") return drawCustomSvg(data);
  } catch (error) {
    console.error("Could not draw diagram:", error);
  }
  return null;
}

// ---------- Small helpers ----------

// Creates an SVG element with the given attributes (and optional text inside).
function svgElement(tag, attributes = {}, text = "") {
  const element = document.createElementNS(SVG_NS, tag);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  if (text) element.textContent = text;
  return element;
}

// Creates the empty <svg> canvas that every diagram is drawn on.
function createCanvas(label, height = HEIGHT) {
  return svgElement("svg", {
    viewBox: `0 0 ${WIDTH} ${height}`,
    class: "diagram",
    role: "img",
    "aria-label": label
  });
}

// Adds a text label at the point (x, y). anchor is "middle" (centred on the point),
// "start" (text goes to the right of it) or "end" (text ends at it).
function addLabel(svg, x, y, text, className = "diagram-label", anchor = "middle") {
  if (!text) return;
  svg.appendChild(svgElement("text", {
    x: x.toFixed(1),
    y: y.toFixed(1),
    class: className,
    "text-anchor": anchor,
    "dominant-baseline": "middle"
  }, text));
}

// Adds a straight line from (x1, y1) to (x2, y2).
function addLine(svg, x1, y1, x2, y2, className = "diagram-stroke") {
  svg.appendChild(svgElement("line", {
    x1: x1.toFixed(1), y1: y1.toFixed(1), x2: x2.toFixed(1), y2: y2.toFixed(1), class: className
  }));
}

// Adds a small filled dot at (x, y).
function addDot(svg, x, y) {
  svg.appendChild(svgElement("circle", { cx: x.toFixed(1), cy: y.toFixed(1), r: 4, class: "diagram-dot" }));
}

// Returns the vector from point a to point b, shortened to length 1.
function unitVector(a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  return { x: dx / length, y: dy / length };
}

// Chooses how to line up a label that is pushed away from a shape in direction `out`,
// so long labels like "6 cm" grow away from the shape instead of covering it.
function anchorFor(out) {
  if (out.x < -0.4) return "end";
  if (out.x > 0.4) return "start";
  return "middle";
}

// True if the value is a usable positive number.
function isPositive(value) {
  return typeof value === "number" && value > 0 && Number.isFinite(value);
}

// Picks a tidy tick spacing (1, 2, 5, 10, 20, ...) so about 10 ticks fit in the range.
function niceStep(range) {
  const rough = range / 10;
  const power = Math.pow(10, Math.floor(Math.log10(rough)));
  for (const multiple of [1, 2, 5, 10]) {
    if (multiple * power >= rough) return multiple * power;
  }
  return 10 * power;
}

// ---------- Triangle ----------

// Draws a triangle with labelled vertices, sides, angles and a right-angle mark.
function drawTriangle(data) {
  const names = Array.isArray(data.vertices) && data.vertices.length === 3 ? data.vertices : ["A", "B", "C"];
  const sideLabels = data.side_labels || [];
  const angleLabels = data.angle_labels || [];
  const rightIndex = names.indexOf(data.right_angle_at);

  const shape = triangleShape(data.side_lengths || [], rightIndex);
  const points = fitToCanvas(shape);
  const centre = {
    x: (points[0].x + points[1].x + points[2].x) / 3,
    y: (points[0].y + points[1].y + points[2].y) / 3
  };

  const svg = createCanvas("Triangle " + names.join(""));
  svg.appendChild(svgElement("polygon", {
    points: points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" "),
    class: "diagram-stroke diagram-shape"
  }));

  if (rightIndex >= 0) {
    addRightAngleMark(svg, points, rightIndex);
  }

  for (let i = 0; i < 3; i++) {
    // Vertex name, pushed outwards away from the middle of the triangle.
    const out = unitVector(centre, points[i]);
    addLabel(svg, points[i].x + out.x * 14, points[i].y + out.y * 14, names[i], "diagram-label diagram-vertex", anchorFor(out));

    // Side label at the middle of side i (AB, BC, CA), also pushed outwards.
    const next = points[(i + 1) % 3];
    const middle = { x: (points[i].x + next.x) / 2, y: (points[i].y + next.y) / 2 };
    const sideOut = unitVector(centre, middle);
    addLabel(svg, middle.x + sideOut.x * 10, middle.y + sideOut.y * 16, sideLabels[i], "diagram-label", anchorFor(sideOut));

    // Angle label just inside the vertex (skip "90°" when the square mark already shows it).
    const angleText = angleLabels[i];
    if (angleText && !(i === rightIndex && angleText.startsWith("90"))) {
      const inward = unitVector(points[i], centre);
      addLabel(svg, points[i].x + inward.x * 30, points[i].y + inward.y * 30, angleText, "diagram-label diagram-angle");
    }
  }
  return svg;
}

// Works out the corner positions of the triangle in "real" units (before scaling).
// Uses the real side lengths when we know enough of them, otherwise a nice default shape.
function triangleShape(lengths, rightIndex) {
  const side = (i) => (isPositive(lengths[i]) ? lengths[i] : 0);

  if (rightIndex >= 0) {
    // Right angle at vertex r: one leg goes along the bottom, the other goes straight up.
    const r = rightIndex;
    const bottomSide = r; // side from vertex r to the next vertex
    const upSide = (r + 2) % 3; // side from the previous vertex to vertex r
    const hypotenuse = side((r + 1) % 3);
    let bottom = side(bottomSide);
    let up = side(upSide);
    if (!bottom && up && hypotenuse > up) bottom = Math.sqrt(hypotenuse ** 2 - up ** 2);
    if (!up && bottom && hypotenuse > bottom) up = Math.sqrt(hypotenuse ** 2 - bottom ** 2);
    if (!bottom) bottom = 4;
    if (!up) up = 3;

    const points = [];
    points[r] = { x: 0, y: 0 };
    points[(r + 1) % 3] = { x: bottom, y: 0 };
    points[(r + 2) % 3] = { x: 0, y: up };
    return points;
  }

  const ab = side(0);
  const bc = side(1);
  const ca = side(2);
  const isRealTriangle = ab && bc && ca && ab + bc > ca && bc + ca > ab && ca + ab > bc;
  if (isRealTriangle) {
    // Law of cosines: place A at the origin, B on the bottom line, then find C.
    const cx = (ab ** 2 + ca ** 2 - bc ** 2) / (2 * ab);
    const cy = Math.sqrt(Math.max(ca ** 2 - cx ** 2, 0));
    return [{ x: 0, y: 0 }, { x: ab, y: 0 }, { x: cx, y: cy }];
  }

  return [{ x: 0, y: 0 }, { x: 4, y: 0 }, { x: 1.5, y: 3 }];
}

// Scales real-unit points to fit the canvas (and flips y, because SVG y grows downwards).
function fitToCanvas(points) {
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const spanX = Math.max(...xs) - minX || 1;
  const spanY = Math.max(...ys) - minY || 1;
  const scale = Math.min((WIDTH - 2 * PADDING) / spanX, (HEIGHT - 2 * PADDING) / spanY);
  const offsetX = (WIDTH - spanX * scale) / 2;
  const offsetY = (HEIGHT - spanY * scale) / 2;

  return points.map((p) => ({
    x: offsetX + (p.x - minX) * scale,
    y: HEIGHT - offsetY - (p.y - minY) * scale
  }));
}

// Draws the small square that marks a 90° angle at vertex number `index`.
function addRightAngleMark(svg, points, index) {
  const corner = points[index];
  const toNext = unitVector(corner, points[(index + 1) % 3]);
  const toPrevious = unitVector(corner, points[(index + 2) % 3]);
  const size = 14;
  const a = { x: corner.x + toNext.x * size, y: corner.y + toNext.y * size };
  const b = { x: a.x + toPrevious.x * size, y: a.y + toPrevious.y * size };
  const c = { x: corner.x + toPrevious.x * size, y: corner.y + toPrevious.y * size };
  svg.appendChild(svgElement("polyline", {
    points: `${a.x.toFixed(1)},${a.y.toFixed(1)} ${b.x.toFixed(1)},${b.y.toFixed(1)} ${c.x.toFixed(1)},${c.y.toFixed(1)}`,
    class: "diagram-stroke diagram-thin"
  }));
}

// ---------- Number line ----------

// Draws a number line with ticks, numbers, and marked points.
function drawNumberLine(data) {
  let min = typeof data.min === "number" ? data.min : -5;
  let max = typeof data.max === "number" ? data.max : 5;
  if (max <= min) {
    max = min + 10;
  }
  let step = isPositive(data.step) ? data.step : 1;
  if ((max - min) / step > 20) {
    step = niceStep(max - min);
  }

  const svg = createCanvas(`Number line from ${min} to ${max}`, NUMBER_LINE_HEIGHT);
  const left = PADDING / 2;
  const right = WIDTH - PADDING / 2;
  const y = NUMBER_LINE_HEIGHT / 2;
  const toX = (value) => left + 10 + ((value - min) / (max - min)) * (right - left - 20);

  addLine(svg, left, y, right, y);
  addArrowHead(svg, right, y, 1);
  addArrowHead(svg, left, y, -1);

  for (let value = min; value <= max + step / 1000; value += step) {
    const x = toX(value);
    addLine(svg, x, y - 7, x, y + 7, "diagram-stroke diagram-thin");
    addLabel(svg, x, y + 22, formatNumber(value), "diagram-label diagram-small");
  }

  for (const point of data.points || []) {
    if (typeof point.x !== "number") continue;
    const x = toX(point.x);
    addDot(svg, x, y);
    addLabel(svg, x, y - 22, point.label || formatNumber(point.x));
  }
  return svg;
}

// Draws a small arrow head at (x, y) pointing right (direction 1) or left (direction -1).
function addArrowHead(svg, x, y, direction) {
  const back = x - direction * 10;
  svg.appendChild(svgElement("polyline", {
    points: `${back},${y - 6} ${x},${y} ${back},${y + 6}`,
    class: "diagram-stroke diagram-thin"
  }));
}

// Shows whole numbers without decimals and others with at most 2 decimals.
function formatNumber(value) {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 100) / 100);
}

// ---------- Graph ----------

// Draws x and y axes with a light grid, then the given points and line segments.
function drawGraph(data) {
  const points = (data.points || []).filter((p) => typeof p.x === "number" && typeof p.y === "number");
  const lines = (data.lines || []).filter((l) => [l.x1, l.y1, l.x2, l.y2].every((v) => typeof v === "number"));
  const range = graphRange(data, points, lines);

  const svg = createCanvas("Graph");
  const plotLeft = 30;
  const plotRight = WIDTH - 20;
  const plotTop = 20;
  const plotBottom = HEIGHT - 30;
  const toX = (x) => plotLeft + ((x - range.xMin) / (range.xMax - range.xMin)) * (plotRight - plotLeft);
  const toY = (y) => plotBottom - ((y - range.yMin) / (range.yMax - range.yMin)) * (plotBottom - plotTop);

  drawGrid(svg, range, toX, toY, plotLeft, plotRight, plotTop, plotBottom);

  for (const line of lines) {
    addLine(svg, toX(line.x1), toY(line.y1), toX(line.x2), toY(line.y2), "diagram-stroke diagram-graph-line");
    if (line.label) {
      addLabel(svg, toX(line.x2), toY(line.y2) - 12, line.label);
    }
  }

  for (const point of points) {
    addDot(svg, toX(point.x), toY(point.y));
    addLabel(svg, toX(point.x) + 4, toY(point.y) - 14, point.label || `(${point.x}, ${point.y})`);
  }
  return svg;
}

// Works out what part of the x-y plane to show: the given range, or one that fits
// every point and line, always including the origin (0, 0).
function graphRange(data, points, lines) {
  const xs = [0, ...points.map((p) => p.x), ...lines.flatMap((l) => [l.x1, l.x2])];
  const ys = [0, ...points.map((p) => p.y), ...lines.flatMap((l) => [l.y1, l.y2])];
  let xMin = typeof data.x_min === "number" ? data.x_min : Math.min(...xs) - 1;
  let xMax = typeof data.x_max === "number" ? data.x_max : Math.max(...xs) + 1;
  let yMin = typeof data.y_min === "number" ? data.y_min : Math.min(...ys) - 1;
  let yMax = typeof data.y_max === "number" ? data.y_max : Math.max(...ys) + 1;
  if (xMax <= xMin) xMax = xMin + 10;
  if (yMax <= yMin) yMax = yMin + 10;
  return { xMin, xMax, yMin, yMax };
}

// Draws the grid lines, the two axes and their numbers.
function drawGrid(svg, range, toX, toY, plotLeft, plotRight, plotTop, plotBottom) {
  const xStep = niceStep(range.xMax - range.xMin);
  const yStep = niceStep(range.yMax - range.yMin);

  for (let x = Math.ceil(range.xMin / xStep) * xStep; x <= range.xMax; x += xStep) {
    addLine(svg, toX(x), plotTop, toX(x), plotBottom, "diagram-grid");
    if (x !== 0) addLabel(svg, toX(x), toY(0) + 12, formatNumber(x), "diagram-label diagram-tiny");
  }
  for (let y = Math.ceil(range.yMin / yStep) * yStep; y <= range.yMax; y += yStep) {
    addLine(svg, plotLeft, toY(y), plotRight, toY(y), "diagram-grid");
    if (y !== 0) addLabel(svg, toX(0) - 12, toY(y), formatNumber(y), "diagram-label diagram-tiny");
  }

  // Axes through the origin (clamped to the edge if the origin is off-screen).
  const axisY = Math.min(Math.max(toY(0), plotTop), plotBottom);
  const axisX = Math.min(Math.max(toX(0), plotLeft), plotRight);
  addLine(svg, plotLeft, axisY, plotRight, axisY);
  addLine(svg, axisX, plotTop, axisX, plotBottom);
  addLabel(svg, plotRight + 8, axisY, "x", "diagram-label diagram-small");
  addLabel(svg, axisX, plotTop - 10, "y", "diagram-label diagram-small");
  addLabel(svg, axisX - 10, axisY + 12, "O", "diagram-label diagram-tiny");
}

// ---------- Circle ----------

// Draws a circle with its centre, a labelled radius and optional named points on it.
function drawCircle(data) {
  const svg = createCanvas("Circle");
  const cx = WIDTH / 2;
  const cy = HEIGHT / 2;
  const radius = 85;

  svg.appendChild(svgElement("circle", { cx, cy, r: radius, class: "diagram-stroke diagram-shape" }));
  addDot(svg, cx, cy);
  addLabel(svg, cx - 4, cy + 18, data.center_label || "O", "diagram-label diagram-vertex");

  if (data.radius_label) {
    addLine(svg, cx, cy, cx + radius, cy);
    addLabel(svg, cx + radius / 2, cy - 14, data.radius_label);
  }

  const names = data.points_on_circle || [];
  names.forEach((name, i) => {
    // Spread the points around the top of the circle so they don't sit on the radius.
    const angle = Math.PI * (0.25 + (1.5 * (i + 1)) / (names.length + 1));
    const x = cx + radius * Math.cos(angle);
    const y = cy - radius * Math.sin(angle);
    addDot(svg, x, y);
    addLabel(svg, cx + (radius + 16) * Math.cos(angle), cy - (radius + 16) * Math.sin(angle), name, "diagram-label diagram-vertex");
  });
  return svg;
}

// ---------- Custom SVG ----------

// Uses an SVG written by the AI, after DOMPurify removes anything unsafe (scripts, links, events).
function drawCustomSvg(data) {
  if (typeof data.svg !== "string" || !window.DOMPurify) return null;

  const clean = window.DOMPurify.sanitize(data.svg, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["a", "foreignObject", "image", "use"]
  });
  const holder = document.createElement("div");
  holder.innerHTML = clean;
  const svg = holder.querySelector("svg");
  if (!svg) return null;
  svg.classList.add("diagram", "diagram-custom");
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  return svg;
}
