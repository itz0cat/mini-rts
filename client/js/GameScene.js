/**
 * Phaser 3 Top-Down Pixel-Art Battlefield Scene for Mini RTS.
 * Handles rendering, snapshot interpolation, animations, projectiles,
 * desktop controls (left select, box drag, right contextual act, wheel zoom, edge scroll),
 * and mobile touch controls (tap select/act, drag pan, pinch zoom, box-select toggle).
 */
(function () {
  const {
    TILE_SIZE,
    MAP_WIDTH,
    MAP_HEIGHT,
    WORLD_WIDTH,
    WORLD_HEIGHT,
    BUILDINGS,
    UNITS,
    BANNER_COLORS,
    PLAYER_COLORS,
  } = window.MiniRTSConfig;

  // Base source palette RGBs used in generated PNGs for runtime team recoloring
  const SRC_TEAM_RGB = {
    1: [
      [0x3b, 0x7d, 0xd8], // main
      [0x76, 0xb1, 0xf7], // light
      [0x1e, 0x43, 0x7a], // dark
      [0x2e, 0x58, 0x96], // roof
    ],
    2: [
      [0xc9, 0x40, 0x38],
      [0xef, 0x7d, 0x75],
      [0x70, 0x1c, 0x17],
      [0x94, 0x2a, 0x24],
    ],
  };

  function hexToRgbTuple(hex) {
    return [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
  }

  class GameScene extends Phaser.Scene {
    constructor(callbacks) {
      super({ key: 'GameScene' });
      this.cb = callbacks || {};
      this.mapData = null;
      this.mySlot = 1;
      this.snapshot = null;

      // Visual sprite registries
      this.resSprites = new Map();
      this.bldSprites = new Map();
      this.unitSprites = new Map();
      this.unitTargets = new Map(); // id -> { x, y, hp, mhp, s, f, ct, o, t }

      // Selection & interaction state
      this.selectedUnitIds = new Set();
      this.selectedBuildingId = null;
      this.buildModeType = null; // building type being placed
      this.boxSelectMode = false; // mobile toggle
      this.showGrid = localStorage.getItem('minirts_grid') === '1';
      this.slotColors = { 1: 'azure', 2: 'crimson' };

      // Gesture tracking (strict pinch isolation to eliminate zoom glitches)
      this.dragStart = null;
      this.isDraggingBox = false;
      this.isPanning = false;
      this.isPinching = false;
      this.panStart = null;
      this.pinchDist = null;
      this.pinchZoomStart = 1;
      this.activePointers = new Map();
    }

    preload() {
      const sprites = [
        'tile_grass', 'tile_meadow', 'tile_dirt', 'tile_stone',
        'res_tree', 'res_gold', 'res_stone',
      ];
      for (const s of [1, 2]) {
        for (const b of Object.keys(BUILDINGS)) sprites.push(`b_${b}_${s}`);
        for (const u of Object.keys(UNITS)) sprites.push(`u_${u}_${s}`);
      }
      for (const key of sprites) {
        this.load.image(key, `/assets/sprites/${key}.png`);
      }
    }

    create() {
      this.cameras.main.setBounds(0, 0, WORLD_WIDTH, WORLD_HEIGHT);
      this.cameras.main.setRoundPixels(true);
      this.cameras.main.setBackgroundColor('#2e4526');

      this.terrainLayer = this.add.layer();
      this.gridGraphics = this.add.graphics().setDepth(2);
      this.selectionGraphics = this.add.graphics().setDepth(4);
      this.entityLayer = this.add.layer().setDepth(5);
      this.hpGraphics = this.add.graphics().setDepth(2000);
      this.ghostGraphics = this.add.graphics().setDepth(2100);
      this.boxGraphics = this.add.graphics().setDepth(2200).setScrollFactor(0);
      this.fxLayer = this.add.layer().setDepth(2300);

      // Disable browser context menu on right-click
      this.input.mouse.disableContextMenu();
      this.input.addPointer(2); // enable multi-touch pinch

      this._setupInput();
      this._setupKeyboard();

      if (this.mapData) {
        this._buildTerrain(this.mapData);
        this.centerOnBase();
      }
      if (this.snapshot) {
        this.applySnapshot(this.snapshot);
      }

      if (this.cb.onReady) this.cb.onReady();
    }

    setMatchData(mapData, mySlot, initialSnapshot, colorMap = null) {
      this.mapData = mapData;
      this.mySlot = mySlot;
      if (colorMap) {
        this.slotColors = {
          1: colorMap[1] || 'azure',
          2: colorMap[2] || 'crimson',
        };
      }
      this._buildRecoloredTextures();
      this.selectedUnitIds.clear();
      this.selectedBuildingId = null;
      this.buildModeType = null;
      this.boxSelectMode = false;

      // Clear previous entities
      for (const sp of this.resSprites.values()) sp.destroy();
      for (const sp of this.bldSprites.values()) sp.sprite.destroy();
      for (const sp of this.unitSprites.values()) sp.destroy();
      this.resSprites.clear();
      this.bldSprites.clear();
      this.unitSprites.clear();
      this.unitTargets.clear();

      if (this.terrainLayer) {
        this.terrainLayer.removeAll(true);
        this._buildTerrain(mapData);
        this.centerOnBase();
      }
      if (initialSnapshot) {
        this.applySnapshot(initialSnapshot);
      }
    }

    _textureKey(baseKey, slot) {
      const targetColor = this.slotColors[slot] || (slot === 1 ? 'azure' : 'crimson');
      const isDefault = (slot === 1 && targetColor === 'azure') || (slot === 2 && targetColor === 'crimson');
      if (isDefault) return `${baseKey}_${slot}`;
      const alt = `${baseKey}_${slot}_${targetColor}`;
      return this.textures.exists(alt) ? alt : `${baseKey}_${slot}`;
    }

    _buildRecoloredTextures() {
      if (!this.textures) return;
      for (const slot of [1, 2]) {
        const targetColor = this.slotColors[slot] || (slot === 1 ? 'azure' : 'crimson');
        const isDefault = (slot === 1 && targetColor === 'azure') || (slot === 2 && targetColor === 'crimson');
        if (isDefault) continue;
        const cfg = BANNER_COLORS[targetColor];
        if (!cfg) continue;

        const src = SRC_TEAM_RGB[slot];
        const dst = [
          hexToRgbTuple(cfg.primary),
          hexToRgbTuple(cfg.light),
          hexToRgbTuple(cfg.dark),
          hexToRgbTuple(cfg.roof),
        ];

        const baseKeys = [
          ...Object.keys(BUILDINGS).map((b) => `b_${b}`),
          ...Object.keys(UNITS).map((u) => `u_${u}`),
        ];
        for (const base of baseKeys) {
          const srcKey = `${base}_${slot}`;
          const dstKey = `${base}_${slot}_${targetColor}`;
          if (this.textures.exists(dstKey) || !this.textures.exists(srcKey)) continue;
          const img = this.textures.get(srcKey).getSourceImage();
          const canvas = document.createElement('canvas');
          canvas.width = img.width;
          canvas.height = img.height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0);
          const data = ctx.getImageData(0, 0, img.width, img.height);
          const px = data.data;
          for (let i = 0; i < px.length; i += 4) {
            if (px[i + 3] === 0) continue;
            for (let k = 0; k < src.length; k++) {
              if (
                Math.abs(px[i] - src[k][0]) <= 3 &&
                Math.abs(px[i + 1] - src[k][1]) <= 3 &&
                Math.abs(px[i + 2] - src[k][2]) <= 3
              ) {
                px[i] = dst[k][0];
                px[i + 1] = dst[k][1];
                px[i + 2] = dst[k][2];
                break;
              }
            }
          }
          ctx.putImageData(data, 0, 0);
          this.textures.addCanvas(dstKey, canvas);
        }
      }
    }

    _getMinZoom() {
      const zw = window.innerWidth / WORLD_WIDTH;
      const zh = window.innerHeight / WORLD_HEIGHT;
      return Math.max(0.55, Math.min(1.0, Math.max(zw, zh)));
    }

    zoomBy(factor) {
      if (!this.cameras?.main) return;
      const cam = this.cameras.main;
      const next = Phaser.Math.Clamp(cam.zoom * factor, this._getMinZoom(), 2.0);
      cam.setZoom(next);
      this._clampCamera();
    }

    _clampCamera() {
      const cam = this.cameras.main;
      if (!cam) return;
      const viewW = cam.width / cam.zoom;
      const viewH = cam.height / cam.zoom;
      const maxX = Math.max(0, WORLD_WIDTH - viewW);
      const maxY = Math.max(0, WORLD_HEIGHT - viewH);
      cam.scrollX = Phaser.Math.Clamp(cam.scrollX, 0, maxX);
      cam.scrollY = Phaser.Math.Clamp(cam.scrollY, 0, maxY);
    }

    centerOnBase() {
      if (!this.mapData || !this.cameras?.main) return;
      const sp = this.mapData.spawns[this.mySlot];
      const cx = (sp.tx + 1.5) * TILE_SIZE;
      // Offset upward slightly so the HQ sits clearly above the mobile command bar
      const cy = (sp.ty + 1.5) * TILE_SIZE + 56;
      const zoom = Math.max(this._getMinZoom(), window.innerWidth <= 720 ? 0.95 : 1.0);
      this.cameras.main.setZoom(zoom);
      this.cameras.main.centerOn(cx, cy);
      this._clampCamera();
    }

    jumpCamera(worldX, worldY) {
      if (!this.cameras?.main) return;
      this.cameras.main.centerOn(worldX, worldY);
    }

    setBuildMode(type) {
      this.buildModeType = type || null;
      if (type) this.boxSelectMode = false;
    }

    setBoxSelectMode(enabled) {
      this.boxSelectMode = Boolean(enabled);
      if (enabled) this.buildModeType = null;
    }

    setShowGrid(show) {
      this.showGrid = Boolean(show);
      this._drawGrid();
    }

    setEdgeScroll(enabled) {
      this.edgeScroll = Boolean(enabled);
    }

    selectAllArmy() {
      this.selectedUnitIds.clear();
      this.selectedBuildingId = null;
      for (const [id, data] of this.unitTargets.entries()) {
        if (data.o === this.mySlot && data.t !== 'worker') {
          this.selectedUnitIds.add(id);
        }
      }
      this._notifySelection();
    }

    getSelectedUnitIds() {
      return Array.from(this.selectedUnitIds).filter((id) => this.unitTargets.has(id));
    }

    getSelectedBuilding() {
      if (!this.selectedBuildingId || !this.snapshot) return null;
      return (this.snapshot.b || []).find((b) => b.id === this.selectedBuildingId) || null;
    }

    getCameraWorldRect() {
      if (!this.cameras?.main) return null;
      const v = this.cameras.main.worldView;
      return { x: v.x, y: v.y, w: v.width, h: v.height };
    }

    _buildTerrain(map) {
      const tileKeys = ['tile_grass', 'tile_meadow', 'tile_dirt', 'tile_stone'];
      for (let y = 0; y < map.height; y++) {
        for (let x = 0; x < map.width; x++) {
          const t = map.terrain[y][x] || 0;
          const img = this.add.image(x * TILE_SIZE + TILE_SIZE / 2, y * TILE_SIZE + TILE_SIZE / 2, tileKeys[t] || 'tile_grass');
          img.setDepth(0);
          this.terrainLayer.add(img);
        }
      }
      this._drawGrid();
    }

    _drawGrid() {
      if (!this.gridGraphics) return;
      this.gridGraphics.clear();
      if (!this.showGrid) return;
      this.gridGraphics.lineStyle(1, 0x000000, 0.14);
      for (let x = 0; x <= MAP_WIDTH; x++) {
        this.gridGraphics.moveTo(x * TILE_SIZE, 0);
        this.gridGraphics.lineTo(x * TILE_SIZE, WORLD_HEIGHT);
      }
      for (let y = 0; y <= MAP_HEIGHT; y++) {
        this.gridGraphics.moveTo(0, y * TILE_SIZE);
        this.gridGraphics.lineTo(WORLD_WIDTH, y * TILE_SIZE);
      }
      this.gridGraphics.strokePath();
    }

    applySnapshot(snap) {
      this.snapshot = snap;
      if (!this.entityLayer) return;

      // 1. Resources
      const seenRes = new Set();
      for (const r of snap.r || []) {
        const [id, type, tx, ty, amount] = r;
        seenRes.add(id);
        let sp = this.resSprites.get(id);
        if (!sp) {
          const key = type === 'gold_vein' ? 'res_gold' : type === 'stone_rock' ? 'res_stone' : 'res_tree';
          sp = this.add.image((tx + 0.5) * TILE_SIZE, (ty + 0.5) * TILE_SIZE, key);
          sp.setDepth(ty * TILE_SIZE + 12);
          sp.setData('resId', id);
          sp.setData('resType', type);
          sp.setData('amount', amount);
          this.entityLayer.add(sp);
          this.resSprites.set(id, sp);
        } else {
          sp.setData('amount', amount);
        }
      }
      for (const [id, sp] of this.resSprites.entries()) {
        if (!seenRes.has(id)) {
          sp.destroy();
          this.resSprites.delete(id);
        }
      }

      // 2. Buildings
      const seenBld = new Set();
      for (const b of snap.b || []) {
        seenBld.add(b.id);
        const cfg = BUILDINGS[b.t];
        const cx = (b.tx + cfg.size / 2) * TILE_SIZE;
        const cy = (b.ty + cfg.size / 2) * TILE_SIZE;
        let entry = this.bldSprites.get(b.id);
        if (!entry) {
          const sprite = this.add.image(cx, cy, this._textureKey(`b_${b.t}`, b.o));
          sprite.setDepth((b.ty + cfg.size) * TILE_SIZE);
          this.entityLayer.add(sprite);
          entry = { sprite, data: b };
          this.bldSprites.set(b.id, entry);
        } else {
          entry.data = b;
        }
        entry.sprite.setAlpha(b.c ? 1 : 0.45 + 0.5 * b.bp);
        entry.sprite.setTint(b.c ? 0xffffff : 0xd0c4a0);
      }
      for (const [id, entry] of this.bldSprites.entries()) {
        if (!seenBld.has(id)) {
          entry.sprite.destroy();
          this.bldSprites.delete(id);
          if (this.selectedBuildingId === id) this.selectedBuildingId = null;
        }
      }

      // 3. Units
      const seenUnits = new Set();
      for (const u of snap.u || []) {
        seenUnits.add(u.id);
        this.unitTargets.set(u.id, u);
        let sp = this.unitSprites.get(u.id);
        if (!sp) {
          sp = this.add.image(u.x, u.y, this._textureKey(`u_${u.t}`, u.o));
          sp.setDepth(u.y + 10);
          this.entityLayer.add(sp);
          this.unitSprites.set(u.id, sp);
        }
      }
      for (const [id, sp] of this.unitSprites.entries()) {
        if (!seenUnits.has(id)) {
          sp.destroy();
          this.unitSprites.delete(id);
          this.unitTargets.delete(id);
          this.selectedUnitIds.delete(id);
        }
      }

      // 4. Visual/Audio Events
      for (const ev of snap.ev || []) {
        this._handleEvent(ev);
      }

      this._notifySelection();
    }

    _handleEvent(ev) {
      if (ev.type === 'projectile') {
        const isBoulder = ev.projectile === 'boulder';
        const color = isBoulder ? 0x999992 : 0xf0d58c;
        const radius = isBoulder ? 5 : 2.5;
        const p = this.add.circle(ev.fromX, ev.fromY, radius, color).setDepth(2300);
        this.tweens.add({
          targets: p,
          x: ev.toX,
          y: ev.toY,
          duration: isBoulder ? 420 : 220,
          ease: 'Linear',
          onUpdate: (_tw, target) => {
            if (isBoulder) {
              const prog = _tw.progress;
              target.setScale(1 + Math.sin(prog * Math.PI) * 0.7);
            }
          },
          onComplete: () => {
            if (isBoulder) this._spawnBurst(ev.toX, ev.toY, 0xd8b272, 6);
            p.destroy();
          },
        });
        if (this.cb.onSfx) this.cb.onSfx(isBoulder ? 'boulder' : 'arrow');
      } else if (ev.type === 'hit') {
        this._spawnBurst(ev.toX, ev.toY, 0xf5d76e, 3);
        if (this.cb.onSfx) this.cb.onSfx('sword');
      } else if (ev.type === 'unit_died') {
        this._spawnBurst(ev.x, ev.y, ev.owner === 1 ? 0x7cb4f5 : 0xf08078, 8);
      } else if (ev.type === 'building_destroyed') {
        this._spawnBurst(ev.x, ev.y, 0xd9a04c, 16);
        this.cameras.main.shake(160, 0.005);
        if (this.cb.onSfx) this.cb.onSfx('boulder');
      } else if (ev.type === 'build_complete' && ev.owner === this.mySlot) {
        this._spawnFloatingText(ev.x, ev.y - 24, 'Built!', '#f0cf7b');
        if (this.cb.onSfx) this.cb.onSfx('complete');
      } else if (ev.type === 'unit_trained' && ev.owner === this.mySlot) {
        this._spawnFloatingText(ev.x, ev.y - 16, `+${UNITS[ev.unitType].label}`, '#9ad67e');
        if (this.cb.onSfx) this.cb.onSfx('train');
      } else if (ev.type === 'resource_deposit' && ev.owner === this.mySlot) {
        const colors = { gold: '#ffe06b', wood: '#c99762', stone: '#c8cccf' };
        this._spawnFloatingText(ev.x, ev.y - 16, `+${ev.amount}`, colors[ev.resource] || '#fff');
        if (this.cb.onSfx) this.cb.onSfx('coin');
      }
    }

    _spawnBurst(x, y, color, count = 5) {
      for (let i = 0; i < count; i++) {
        const ang = (Math.PI * 2 * i) / count + Math.random() * 0.5;
        const dist = 10 + Math.random() * 18;
        const dot = this.add.rectangle(x, y, 4, 4, color).setDepth(2310);
        this.tweens.add({
          targets: dot,
          x: x + Math.cos(ang) * dist,
          y: y + Math.sin(ang) * dist,
          alpha: 0,
          duration: 280 + Math.random() * 160,
          onComplete: () => dot.destroy(),
        });
      }
    }

    _spawnFloatingText(x, y, text, color) {
      const t = this.add.text(x, y, text, {
        fontFamily: 'Courier New, monospace',
        fontSize: '12px',
        fontStyle: 'bold',
        color,
        stroke: '#000',
        strokeThickness: 3,
      }).setOrigin(0.5).setDepth(2400);
      this.tweens.add({
        targets: t,
        y: y - 22,
        alpha: 0,
        duration: 900,
        onComplete: () => t.destroy(),
      });
    }

    _setupInput() {
      this.input.on('pointerdown', (pointer) => {
        this.activePointers.set(pointer.id, { x: pointer.x, y: pointer.y });

        // Two-finger pinch zoom start (locks out single-finger tap/pan until all fingers lift)
        if (this.activePointers.size >= 2) {
          const pts = Array.from(this.activePointers.values());
          this.pinchDist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          this.pinchZoomStart = this.cameras.main.zoom;
          this.isPinching = true;
          this.isPanning = false;
          this.isDraggingBox = false;
          this.dragStart = null;
          this.panStart = null;
          this.boxGraphics.clear();
          return;
        }

        if (this.isPinching) return;

        // Right-click on desktop issues contextual command directly
        if (pointer.rightButtonDown()) {
          this._issueContextCommand(pointer.worldX, pointer.worldY);
          return;
        }

        this.dragStart = { x: pointer.x, y: pointer.y, wx: pointer.worldX, wy: pointer.worldY, moved: false };
        if (this.boxSelectMode) {
          this.isDraggingBox = true;
        } else {
          this.panStart = {
            x: pointer.x,
            y: pointer.y,
            camX: this.cameras.main.scrollX,
            camY: this.cameras.main.scrollY,
          };
        }
      });

      this.input.on('pointermove', (pointer) => {
        if (this.activePointers.has(pointer.id)) {
          this.activePointers.set(pointer.id, { x: pointer.x, y: pointer.y });
        }

        // Smooth anchored pinch zoom (uses starting pinch distance + starting zoom -> zero jitter!)
        if (this.isPinching && this.activePointers.size >= 2 && this.pinchDist > 12) {
          const pts = Array.from(this.activePointers.values());
          const d = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
          if (d > 12) {
            const z = Phaser.Math.Clamp(this.pinchZoomStart * (d / this.pinchDist), this._getMinZoom(), 2.0);
            this.cameras.main.setZoom(z);
            this._clampCamera();
          }
          return;
        }

        if (this.isPinching || !pointer.isDown || !this.dragStart) return;
        const distPx = Math.hypot(pointer.x - this.dragStart.x, pointer.y - this.dragStart.y);
        if (distPx > 10) this.dragStart.moved = true;

        // Box select mode
        const isDesktopMouse = pointer.event && pointer.event.pointerType === 'mouse';
        if (this.boxSelectMode || (isDesktopMouse && !this.buildModeType && this.dragStart.moved && pointer.leftButtonDown())) {
          this.isDraggingBox = true;
          this.isPanning = false;
          this.boxGraphics.clear();
          const rx = Math.min(this.dragStart.x, pointer.x);
          const ry = Math.min(this.dragStart.y, pointer.y);
          const rw = Math.abs(pointer.x - this.dragStart.x);
          const rh = Math.abs(pointer.y - this.dragStart.y);
          this.boxGraphics.fillStyle(0x7cb4f5, 0.18);
          this.boxGraphics.fillRect(rx, ry, rw, rh);
          this.boxGraphics.lineStyle(2, 0x7cb4f5, 0.9);
          this.boxGraphics.strokeRect(rx, ry, rw, rh);
          return;
        }

        // Camera pan
        if (this.panStart && this.dragStart.moved && !this.buildModeType) {
          this.isPanning = true;
          const zoom = this.cameras.main.zoom;
          this.cameras.main.scrollX = this.panStart.camX - (pointer.x - this.panStart.x) / zoom;
          this.cameras.main.scrollY = this.panStart.camY - (pointer.y - this.panStart.y) / zoom;
          this._clampCamera();
        }
      });

      this.input.on('pointerup', (pointer) => {
        this.activePointers.delete(pointer.id);
        if (this.isPinching) {
          if (this.activePointers.size === 0) {
            this.isPinching = false;
            this.pinchDist = null;
          }
          return;
        }

        if (pointer.rightButtonReleased()) return;

        if (this.isDraggingBox && this.dragStart && this.dragStart.moved) {
          this._finishBoxSelect(this.dragStart.wx, this.dragStart.wy, pointer.worldX, pointer.worldY);
        } else if (this.dragStart && !this.dragStart.moved) {
          this._handleTap(pointer.worldX, pointer.worldY);
        }

        this.boxGraphics.clear();
        this.dragStart = null;
        this.panStart = null;
        this.isDraggingBox = false;
        this.isPanning = false;
      });

      this.input.on('pointercancel', (pointer) => {
        this.activePointers.delete(pointer.id);
        if (this.activePointers.size === 0) {
          this.isPinching = false;
          this.pinchDist = null;
          this.dragStart = null;
          this.panStart = null;
          this.isDraggingBox = false;
          this.isPanning = false;
          this.boxGraphics.clear();
        }
      });

      this.input.on('wheel', (_pointer, _objs, _dx, dy) => {
        this.zoomBy(dy > 0 ? 0.9 : 1.1);
      });
    }

    _setupKeyboard() {
      this.keys = this.input.keyboard.addKeys({
        up: Phaser.Input.Keyboard.KeyCodes.W,
        down: Phaser.Input.Keyboard.KeyCodes.S,
        left: Phaser.Input.Keyboard.KeyCodes.A,
        right: Phaser.Input.Keyboard.KeyCodes.D,
        arrowUp: Phaser.Input.Keyboard.KeyCodes.UP,
        arrowDown: Phaser.Input.Keyboard.KeyCodes.DOWN,
        arrowLeft: Phaser.Input.Keyboard.KeyCodes.LEFT,
        arrowRight: Phaser.Input.Keyboard.KeyCodes.RIGHT,
        esc: Phaser.Input.Keyboard.KeyCodes.ESC,
        space: Phaser.Input.Keyboard.KeyCodes.SPACE,
      });
      this.keys.esc.on('down', () => {
        if (this.buildModeType) {
          this.setBuildMode(null);
          if (this.cb.onBuildCancelled) this.cb.onBuildCancelled();
        } else if (this.cb.onEscape) {
          this.cb.onEscape();
        }
      });
      this.keys.space.on('down', () => this.centerOnBase());
    }

    _handleTap(wx, wy) {
      // 1. Building placement mode
      if (this.buildModeType) {
        const tx = Math.floor(wx / TILE_SIZE);
        const ty = Math.floor(wy / TILE_SIZE);
        if (this.cb.onPlaceBuilding) {
          this.cb.onPlaceBuilding(this.buildModeType, tx, ty, this.getSelectedUnitIds());
        }
        return;
      }

      const hit = this._pickEntity(wx, wy);

      // 2. If friendly unit/building tapped -> select it
      if (hit && hit.owner === this.mySlot) {
        this.selectedUnitIds.clear();
        this.selectedBuildingId = null;
        if (hit.kind === 'unit') {
          this.selectedUnitIds.add(hit.id);
        } else {
          this.selectedBuildingId = hit.id;
        }
        this._notifySelection();
        if (this.cb.onSfx) this.cb.onSfx('click');
        return;
      }

      // 3. If we already have friendly units selected -> contextual tap (attack/gather/move)!
      if (this.selectedUnitIds.size > 0) {
        this._issueContextCommand(wx, wy);
        return;
      }

      // 4. Empty tap clears selection
      this.selectedUnitIds.clear();
      this.selectedBuildingId = null;
      this._notifySelection();
    }

    _issueContextCommand(wx, wy) {
      const ids = this.getSelectedUnitIds();
      if (ids.length === 0) return;

      const hit = this._pickEntity(wx, wy);
      if (hit && hit.kind === 'resource') {
        if (this.cb.onGather) this.cb.onGather(ids, hit.id);
        this._spawnTapRing(wx, wy, 0xffe06b);
      } else if (hit && hit.owner && hit.owner !== this.mySlot) {
        if (this.cb.onAttack) this.cb.onAttack(ids, hit.id);
        this._spawnTapRing(wx, wy, 0xf08078);
      } else {
        if (this.cb.onMove) this.cb.onMove(ids, wx, wy);
        this._spawnTapRing(wx, wy, 0x74a65e);
      }
      if (this.cb.onSfx) this.cb.onSfx('click');
    }

    _spawnTapRing(wx, wy, color) {
      const ring = this.add.circle(wx, wy, 6, color, 0).setStrokeStyle(2, color, 0.95).setDepth(2200);
      this.tweens.add({
        targets: ring,
        radius: 18,
        alpha: 0,
        duration: 280,
        onComplete: () => ring.destroy(),
      });
    }

    _finishBoxSelect(x1, y1, x2, y2) {
      const minX = Math.min(x1, x2);
      const maxX = Math.max(x1, x2);
      const minY = Math.min(y1, y2);
      const maxY = Math.max(y1, y2);

      this.selectedUnitIds.clear();
      this.selectedBuildingId = null;
      for (const [id, data] of this.unitTargets.entries()) {
        if (data.o !== this.mySlot) continue;
        if (data.x >= minX && data.x <= maxX && data.y >= minY && data.y <= maxY) {
          this.selectedUnitIds.add(id);
        }
      }
      this._notifySelection();
      if (this.boxSelectMode && this.cb.onBoxSelectFinished) {
        this.boxSelectMode = false;
        this.cb.onBoxSelectFinished();
      }
    }

    _pickEntity(wx, wy) {
      // Units first (smallest click target)
      let bestUnit = null;
      let bestDist = 20;
      for (const [id, sp] of this.unitSprites.entries()) {
        const data = this.unitTargets.get(id);
        if (!data) continue;
        const d = Math.hypot(wx - sp.x, wy - sp.y);
        if (d < bestDist) {
          bestDist = d;
          bestUnit = { kind: 'unit', id, owner: data.o };
        }
      }
      if (bestUnit) return bestUnit;

      // Buildings
      for (const [id, entry] of this.bldSprites.entries()) {
        const b = entry.data;
        const cfg = BUILDINGS[b.t];
        const minX = b.tx * TILE_SIZE;
        const minY = b.ty * TILE_SIZE;
        const maxX = minX + cfg.size * TILE_SIZE;
        const maxY = minY + cfg.size * TILE_SIZE;
        if (wx >= minX && wx <= maxX && wy >= minY && wy <= maxY) {
          return { kind: 'building', id, owner: b.o };
        }
      }

      // Resources
      for (const [id, sp] of this.resSprites.entries()) {
        if (Math.hypot(wx - sp.x, wy - sp.y) <= 20) {
          return { kind: 'resource', id, owner: null };
        }
      }

      return null;
    }

    _notifySelection() {
      if (!this.cb.onSelectionChange) return;
      const unitIds = this.getSelectedUnitIds();
      const bld = this.getSelectedBuilding();
      if (unitIds.length > 0) {
        const units = unitIds.map((id) => this.unitTargets.get(id)).filter(Boolean);
        this.cb.onSelectionChange({ kind: 'units', units });
      } else if (bld) {
        this.cb.onSelectionChange({ kind: 'building', building: bld });
      } else {
        this.cb.onSelectionChange({ kind: 'none' });
      }
    }

    update(time, delta) {
      const dt = Math.min(0.05, delta / 1000);

      // Smooth keyboard camera movement
      const cam = this.cameras.main;
      const panSpeed = 420 / cam.zoom;
      if (this.keys) {
        if (this.keys.left.isDown || this.keys.arrowLeft.isDown) cam.scrollX -= panSpeed * dt;
        if (this.keys.right.isDown || this.keys.arrowRight.isDown) cam.scrollX += panSpeed * dt;
        if (this.keys.up.isDown || this.keys.arrowUp.isDown) cam.scrollY -= panSpeed * dt;
        if (this.keys.down.isDown || this.keys.arrowDown.isDown) cam.scrollY += panSpeed * dt;
      }
      this._clampCamera();

      // Interpolate units smoothly toward authoritative server snapshot
      const lerpAmt = Math.min(1, dt * 11);
      for (const [id, sp] of this.unitSprites.entries()) {
        const target = this.unitTargets.get(id);
        if (!target) continue;
        sp.x = Phaser.Math.Linear(sp.x, target.x, lerpAmt);
        sp.y = Phaser.Math.Linear(sp.y, target.y, lerpAmt);
        sp.setFlipX(target.f < 0);
        sp.setDepth(sp.y + 10);

        // Subtle pixel-art walk/work bobbing animation
        const moving = target.s === 'move' || target.s === 'gather_move' || target.s === 'return' || target.s === 'build_move';
        const working = target.s === 'gather' || target.s === 'build' || target.s === 'attack';
        if (moving) {
          sp.y += Math.sin(time * 0.016 + id.charCodeAt(1)) * 1.1;
          sp.setAngle(Math.sin(time * 0.014) * 3);
        } else if (working) {
          sp.setAngle(Math.sin(time * 0.022) * 7);
        } else {
          sp.setAngle(0);
        }
      }

      // Render selection rings & health bars
      this.selectionGraphics.clear();
      this.hpGraphics.clear();

      for (const [id, sp] of this.unitSprites.entries()) {
        const u = this.unitTargets.get(id);
        if (!u) continue;
        const selected = this.selectedUnitIds.has(id);
        if (selected) {
          this.selectionGraphics.lineStyle(2, 0x9ad67e, 0.95);
          this.selectionGraphics.strokeEllipse(sp.x, sp.y + 8, 22, 11);
        }
        // Carrying resource dot indicator on workers
        if (u.ct) {
          const cc = u.ct === 'gold' ? 0xffe06b : u.ct === 'wood' ? 0xb8844c : 0xc0c4c8;
          this.hpGraphics.fillStyle(cc, 1);
          this.hpGraphics.fillRect(sp.x + 5, sp.y - 6, 5, 5);
        }
        if (selected || u.hp < u.mhp) {
          const pct = Math.max(0, u.hp / u.mhp);
          this.hpGraphics.fillStyle(0x111111, 0.85);
          this.hpGraphics.fillRect(sp.x - 11, sp.y - 20, 22, 4);
          this.hpGraphics.fillStyle(u.o === this.mySlot ? 0x74a65e : 0xe0554d, 1);
          this.hpGraphics.fillRect(sp.x - 10, sp.y - 19, Math.round(20 * pct), 2);
        }
      }

      for (const [id, entry] of this.bldSprites.entries()) {
        const b = entry.data;
        const cfg = BUILDINGS[b.t];
        const x = b.tx * TILE_SIZE;
        const y = b.ty * TILE_SIZE;
        const w = cfg.size * TILE_SIZE;
        const selected = this.selectedBuildingId === id;

      // Territory tint border using player's chosen banner color
        const colorKey = this.slotColors[b.o] || (b.o === 1 ? 'azure' : 'crimson');
        const bColor = (BANNER_COLORS[colorKey] || PLAYER_COLORS[b.o]).primary;
        this.selectionGraphics.lineStyle(selected ? 3 : 1.5, selected ? 0xf0cf7b : bColor, selected ? 0.95 : 0.5);
        this.selectionGraphics.strokeRect(x + 1, y + 1, w - 2, w - 2);

        if (selected || b.hp < b.mhp || !b.c) {
          const pct = Math.max(0, b.hp / b.mhp);
          this.hpGraphics.fillStyle(0x111111, 0.85);
          this.hpGraphics.fillRect(x + 4, y - 8, w - 8, 5);
          this.hpGraphics.fillStyle(b.o === this.mySlot ? 0x74a65e : 0xe0554d, 1);
          this.hpGraphics.fillRect(x + 5, y - 7, Math.round((w - 10) * pct), 3);
        }
        if (!b.c) {
          this.hpGraphics.fillStyle(0x111111, 0.85);
          this.hpGraphics.fillRect(x + 4, y + w - 8, w - 8, 5);
          this.hpGraphics.fillStyle(0xf0cf7b, 1);
          this.hpGraphics.fillRect(x + 5, y + w - 7, Math.round((w - 10) * b.bp), 3);
        }
      }

      // Ghost building placement preview
      this.ghostGraphics.clear();
      if (this.buildModeType) {
        const cfg = BUILDINGS[this.buildModeType];
        const p = this.input.activePointer;
        const tx = Math.floor(p.worldX / TILE_SIZE);
        const ty = Math.floor(p.worldY / TILE_SIZE);
        const valid = this._canPlaceLocal(cfg.size, tx, ty);
        this.ghostGraphics.fillStyle(valid ? 0x74a65e : 0xe0554d, 0.35);
        this.ghostGraphics.fillRect(tx * TILE_SIZE, ty * TILE_SIZE, cfg.size * TILE_SIZE, cfg.size * TILE_SIZE);
        this.ghostGraphics.lineStyle(2, valid ? 0x9ad67e : 0xff8078, 0.95);
        this.ghostGraphics.strokeRect(tx * TILE_SIZE, ty * TILE_SIZE, cfg.size * TILE_SIZE, cfg.size * TILE_SIZE);
      }

      // Update minimap at ~20 fps (lightweight)
      if (this.cb.onFrame) this.cb.onFrame(time);
    }

    _canPlaceLocal(size, tx, ty) {
      if (tx < 1 || ty < 1 || tx + size > MAP_WIDTH - 1 || ty + size > MAP_HEIGHT - 1) return false;
      for (const r of this.snapshot?.r || []) {
        if (r[2] >= tx && r[2] < tx + size && r[3] >= ty && r[3] < ty + size) return false;
      }
      for (const b of this.snapshot?.b || []) {
        const bs = BUILDINGS[b.t].size;
        const overlap = tx < b.tx + bs && tx + size > b.tx && ty < b.ty + bs && ty + size > b.ty;
        if (overlap) return false;
      }
      return true;
    }
  }

  window.GameScene = GameScene;
})();
