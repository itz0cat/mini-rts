/**
 * Interactive pixel-art minimap showing terrain, resources, buildings, units, and camera box.
 */
(function () {
  const { MAP_WIDTH, MAP_HEIGHT, TILE_SIZE, WORLD_WIDTH, WORLD_HEIGHT, BUILDINGS, PLAYER_COLORS } = window.MiniRTSConfig;

  class Minimap {
    constructor(canvas, onJump) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.onJump = onJump;
      this.map = null;
      this.slotColors = { 1: '#3b7dd8', 2: '#c94038' };
      this.scaleX = canvas.width / MAP_WIDTH;
      this.scaleY = canvas.height / MAP_HEIGHT;
      this.dragging = false;

      const handlePointer = (e) => {
        if (!this.map) return;
        const rect = this.canvas.getBoundingClientRect();
        const nx = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const ny = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
        this.onJump(nx * WORLD_WIDTH, ny * WORLD_HEIGHT);
      };

      canvas.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        this.dragging = true;
        canvas.setPointerCapture(e.pointerId);
        handlePointer(e);
      });
      canvas.addEventListener('pointermove', (e) => {
        if (!this.dragging) return;
        e.stopPropagation();
        handlePointer(e);
      });
      canvas.addEventListener('pointerup', () => {
        this.dragging = false;
      });
    }

    setMap(map) {
      this.map = map;
    }

    setColors(slot1Hex, slot2Hex) {
      this.slotColors = {
        1: slot1Hex || '#3b7dd8',
        2: slot2Hex || '#c94038',
      };
    }

    render(snapshot, cameraRect) {
      const ctx = this.ctx;
      const w = this.canvas.width;
      const h = this.canvas.height;
      const sx = w / MAP_WIDTH;
      const sy = h / MAP_HEIGHT;

      ctx.fillStyle = '#3d5c32';
      ctx.fillRect(0, 0, w, h);

      if (this.map) {
        const t = this.map.terrain;
        for (let y = 0; y < MAP_HEIGHT; y++) {
          for (let x = 0; x < MAP_WIDTH; x++) {
            const v = t[y][x];
            if (v === 1) ctx.fillStyle = '#4e7340';
            else if (v === 2) ctx.fillStyle = '#8b6d49';
            else if (v === 3) ctx.fillStyle = '#757775';
            else continue;
            ctx.fillRect(Math.floor(x * sx), Math.floor(y * sy), Math.ceil(sx), Math.ceil(sy));
          }
        }
      }

      if (snapshot) {
        // Resources
        for (const r of snapshot.r || []) {
          const type = r[1];
          const tx = r[2];
          const ty = r[3];
          ctx.fillStyle = type === 'gold_vein' ? '#f0c84b' : type === 'stone_rock' ? '#b0b3b0' : '#24401d';
          ctx.fillRect(Math.floor(tx * sx), Math.floor(ty * sy), Math.ceil(sx), Math.ceil(sy));
        }

        // Buildings
        for (const b of snapshot.b || []) {
          const size = BUILDINGS[b.t].size;
          ctx.fillStyle = this.slotColors[b.o] || PLAYER_COLORS[b.o].hex;
          ctx.fillRect(Math.floor(b.tx * sx), Math.floor(b.ty * sy), Math.ceil(size * sx), Math.ceil(size * sy));
        }

        // Units
        for (const u of snapshot.u || []) {
          const ux = (u.x / WORLD_WIDTH) * w;
          const uy = (u.y / WORLD_HEIGHT) * h;
          ctx.fillStyle = this.slotColors[u.o] || (u.o === 1 ? '#8ec5ff' : '#ff948c');
          ctx.fillRect(Math.floor(ux) - 1, Math.floor(uy) - 1, 3, 3);
        }
      }

      if (cameraRect) {
        const rx = (cameraRect.x / WORLD_WIDTH) * w;
        const ry = (cameraRect.y / WORLD_HEIGHT) * h;
        const rw = (cameraRect.w / WORLD_WIDTH) * w;
        const rh = (cameraRect.h / WORLD_HEIGHT) * h;
        ctx.strokeStyle = '#f5e4b2';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(rx, ry, rw, rh);
      }
    }
  }

  window.Minimap = Minimap;
})();
