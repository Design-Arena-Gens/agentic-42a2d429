"use client";
import { useEffect, useRef, useState } from "react";

const CELL_SIZE = 8; // pixels per grid cell
const TICK_MS = 28; // game speed, lower is faster

const DIRECTIONS = {
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  w: { x: 0, y: -1 },
  s: { x: 0, y: 1 },
  a: { x: -1, y: 0 },
  d: { x: 1, y: 0 },
};

function keyToDir(key) {
  return DIRECTIONS[key] || null;
}

function sameDir(d1, d2) {
  return d1 && d2 && d1.x === d2.x && d1.y === d2.y;
}

function isOpposite(d1, d2) {
  return d1 && d2 && d1.x === -d2.x && d1.y === -d2.y;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function makeGrid(width, height) {
  const cols = Math.floor(width / CELL_SIZE);
  const rows = Math.floor(height / CELL_SIZE);
  return { cols, rows };
}

function cellKey(x, y) {
  return `${x},${y}`;
}

function randomSpawn(grid, margin = 6) {
  const x = Math.floor(margin + Math.random() * (grid.cols - margin * 2));
  const y = Math.floor(margin + Math.random() * (grid.rows - margin * 2));
  return { x, y };
}

function chooseAiTurn({ grid, player, opponent, occupied }) {
  // Simple AI: favor continuing straight; else choose turn that avoids collision.
  const candidates = [];
  const dirs = [player.dir, { x: player.dir.y, y: -player.dir.x }, { x: -player.dir.y, y: player.dir.x }];
  for (const d of dirs) {
    const nx = player.x + d.x;
    const ny = player.y + d.y;
    const out = nx < 0 || ny < 0 || nx >= grid.cols || ny >= grid.rows;
    const hit = occupied.has(cellKey(nx, ny));
    if (!out && !hit) {
      // Score by distance to opponent (keep some spacing) and open space ahead
      let open = 0;
      let tx = nx;
      let ty = ny;
      for (let i = 0; i < 12; i++) {
        tx += d.x;
        ty += d.y;
        const oob = tx < 0 || ty < 0 || tx >= grid.cols || ty >= grid.rows;
        if (oob || occupied.has(cellKey(tx, ty))) break;
        open++;
      }
      const dx = opponent.x - nx;
      const dy = opponent.y - ny;
      const dist = Math.hypot(dx, dy);
      const score = open + dist * 0.05 + (sameDir(d, player.dir) ? 0.2 : 0);
      candidates.push({ d, score });
    }
  }
  if (candidates.length === 0) return player.dir; // doomed
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].d;
}

function drawGlowRect(ctx, x, y, w, h, color) {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = 16;
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

function drawBackground(ctx, width, height) {
  const grd = ctx.createLinearGradient(0, 0, width, height);
  grd.addColorStop(0, "#0b0f1a");
  grd.addColorStop(1, "#111829");
  ctx.fillStyle = grd;
  ctx.fillRect(0, 0, width, height);

  // Subtle grid
  ctx.strokeStyle = "rgba(255,255,255,0.05)";
  ctx.lineWidth = 1;
  for (let x = 0; x <= width; x += CELL_SIZE) {
    ctx.beginPath();
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, height);
    ctx.stroke();
  }
  for (let y = 0; y <= height; y += CELL_SIZE) {
    ctx.beginPath();
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(width, y + 0.5);
    ctx.stroke();
  }
}

export default function Page() {
  const canvasRef = useRef(null);
  const rafRef = useRef(0);
  const [mode, setMode] = useState("1P"); // "1P" or "2P"
  const [running, setRunning] = useState(true);
  const [score, setScore] = useState({ p1: 0, p2: 0 });
  const [dims, setDims] = useState({ width: 960, height: 640 });

  const stateRef = useRef(null);

  useEffect(() => {
    function handleResize() {
      const maxW = clamp(window.innerWidth - 24, 640, 1280);
      const maxH = clamp(window.innerHeight - 170, 400, 900);
      const cols = Math.floor(maxW / CELL_SIZE);
      const rows = Math.floor(maxH / CELL_SIZE);
      const width = cols * CELL_SIZE;
      const height = rows * CELL_SIZE;
      setDims({ width, height });
    }
    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  function resetGame(hard = false) {
    const grid = makeGrid(dims.width, dims.height);
    const occupied = new Set();
    const p1 = {
      x: Math.floor(grid.cols * 0.25),
      y: Math.floor(grid.rows * 0.5),
      dir: { x: 1, y: 0 },
      color: "#33e1ff",
      alive: true,
    };
    const p2 = mode === "2P"
      ? {
          x: Math.floor(grid.cols * 0.75),
          y: Math.floor(grid.rows * 0.5),
          dir: { x: -1, y: 0 },
          color: "#ff3b6b",
          alive: true,
          isHuman: true,
        }
      : {
          x: Math.floor(grid.cols * 0.75),
          y: Math.floor(grid.rows * 0.5),
          dir: { x: -1, y: 0 },
          color: "#ff3b6b",
          alive: true,
          isHuman: false,
        };

    // Seed initial cells
    occupied.add(cellKey(p1.x, p1.y));
    occupied.add(cellKey(p2.x, p2.y));

    stateRef.current = { grid, occupied, p1, p2, tick: 0, over: false };

    if (hard) setScore({ p1: 0, p2: 0 });
    setRunning(true);
  }

  // Input handling
  useEffect(() => {
    function onKey(e) {
      const key = e.key;
      const dir = keyToDir(key);
      if (key === " ") {
        resetGame();
        return;
      }
      if (!stateRef.current) return;
      const { p1, p2 } = stateRef.current;
      if (dir) {
        if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(key)) {
          if (!isOpposite(p1.dir, dir)) p1.dir = dir;
        } else if (["w", "a", "s", "d"].includes(key) && mode === "2P") {
          if (!isOpposite(p2.dir, dir)) p2.dir = dir;
        }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode]);

  // Initialize on mount or when dims/mode changes
  useEffect(() => {
    resetGame(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dims.width, dims.height, mode]);

  // Main game loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");

    let last = performance.now();
    let acc = 0;

    const loop = (now) => {
      const st = stateRef.current;
      if (!st) {
        rafRef.current = requestAnimationFrame(loop);
        return;
      }
      const { grid, occupied, p1, p2 } = st;

      acc += now - last;
      last = now;
      const step = TICK_MS;

      while (acc >= step && !st.over && running) {
        acc -= step;
        st.tick++;
        // AI decision
        if (!p2.isHuman) {
          p2.dir = chooseAiTurn({ grid, player: p2, opponent: p1, occupied });
        }
        // Advance players
        const players = [p1, p2];
        for (const pl of players) {
          if (!pl.alive) continue;
          const nx = pl.x + pl.dir.x;
          const ny = pl.y + pl.dir.y;
          const out = nx < 0 || ny < 0 || nx >= grid.cols || ny >= grid.rows;
          const hit = occupied.has(cellKey(nx, ny));
          if (out || hit) {
            pl.alive = false;
          } else {
            pl.x = nx;
            pl.y = ny;
            occupied.add(cellKey(nx, ny));
          }
        }
        if (!p1.alive || !p2.alive) {
          st.over = true;
          setRunning(false);
          setScore((sc) => ({
            p1: sc.p1 + (p1.alive ? 1 : 0),
            p2: sc.p2 + (p2.alive ? 1 : 0),
          }));
        }
      }

      // Render
      const width = grid.cols * CELL_SIZE;
      const height = grid.rows * CELL_SIZE;
      ctx.clearRect(0, 0, width, height);
      drawBackground(ctx, width, height);

      // Draw filled trails (fill graphics)
      ctx.save();
      for (const key of st.occupied) {
        const [cx, cy] = key.split(",").map((v) => parseInt(v, 10));
        // Color blend based on distance to players to create a neon field feel
        const d1 = Math.hypot(cx - st.p1.x, cy - st.p1.y);
        const d2 = Math.hypot(cx - st.p2.x, cy - st.p2.y);
        const t = d1 / (d1 + d2 + 0.0001);
        const r = Math.floor(0xff * (1 - t) + 0x33 * t);
        const g = Math.floor(0x3b * (1 - t) + 0xe1 * t);
        const b = Math.floor(0x6b * (1 - t) + 0xff * t);
        ctx.fillStyle = `rgba(${r},${g},${b},0.18)`;
        ctx.fillRect(cx * CELL_SIZE, cy * CELL_SIZE, CELL_SIZE, CELL_SIZE);
      }
      ctx.restore();

      // Draw player heads with glow
      drawGlowRect(
        ctx,
        p1.x * CELL_SIZE,
        p1.y * CELL_SIZE,
        CELL_SIZE,
        CELL_SIZE,
        "#33e1ff"
      );
      drawGlowRect(
        ctx,
        p2.x * CELL_SIZE,
        p2.y * CELL_SIZE,
        CELL_SIZE,
        CELL_SIZE,
        "#ff3b6b"
      );

      // HUD overlay
      ctx.save();
      ctx.fillStyle = "rgba(0,0,0,0.3)";
      ctx.fillRect(0, 0, width, 28);
      ctx.fillStyle = "#cfe7ff";
      ctx.font = "bold 14px ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto";
      ctx.fillText(`P1: ${score.p1}`, 10, 18);
      ctx.fillText(`P2: ${score.p2}${p2.isHuman ? "" : " (AI)"}`, 80, 18);
      ctx.fillText(`Mode: ${mode}`, width - 160, 18);
      ctx.fillText(`Speed: ${(1000 / TICK_MS).toFixed(0)} tps`, width - 80, 18);
      ctx.restore();

      if (st.over) {
        ctx.save();
        ctx.fillStyle = "rgba(0,0,0,0.5)";
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.font = "bold 32px ui-sans-serif, system-ui";
        const msg = st.p1.alive && !st.p2.alive ? "P1 Wins" : (!st.p1.alive && st.p2.alive ? "P2 Wins" : "Draw");
        ctx.fillText(msg, width / 2, height / 2 - 20);
        ctx.font = "14px ui-sans-serif, system-ui";
        ctx.fillText("Press Space to restart", width / 2, height / 2 + 16);
        ctx.restore();
      }

      rafRef.current = requestAnimationFrame(loop);
    };

    rafRef.current = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafRef.current);
  }, [running, mode, score.p1, score.p2]);

  return (
    <main className="container">
      <header className="topbar">
        <div className="brand">
          <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden>
            <path d="M12 2l3.09 6.26L22 9.27l-5 4.91L18.18 22 12 18.77 5.82 22 7 14.18l-5-4.91 6.91-1.01z" fill="#33e1ff"/>
          </svg>
          <span>TRON Fills</span>
        </div>
        <div className="controls">
          <button
            className={mode === "1P" ? "active" : ""}
            onClick={() => setMode("1P")}
            aria-pressed={mode === "1P"}
          >
            1 Player
          </button>
          <button
            className={mode === "2P" ? "active" : ""}
            onClick={() => setMode("2P")}
            aria-pressed={mode === "2P"}
          >
            2 Players
          </button>
          <button onClick={() => resetGame(true)}>Reset Match</button>
        </div>
      </header>
      <div className="canvasWrap" style={{ width: dims.width, height: dims.height }}>
        <canvas
          ref={canvasRef}
          width={dims.width}
          height={dims.height}
          role="img"
          aria-label="Tron-like light cycles game canvas"
        />
      </div>
      <footer className="help">
        <div>
          <strong>P1</strong>: Arrow Keys
        </div>
        <div>
          <strong>{mode === "2P" ? "P2" : "AI"}</strong>: {mode === "2P" ? "WASD" : "Computer"}
        </div>
        <div>Space: Restart round</div>
      </footer>
    </main>
  );
}
