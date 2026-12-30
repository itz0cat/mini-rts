/**
 * Mini RTS — Mobile-First UI Controller.
 * Features:
 *   - Custom pixel-art sunset landscape backdrop with gentle floating embers
 *   - Banner color picker (synced live in lobby & rendered on sprites/minimap)
 *   - Inline public lobby drawer right on the Main Menu
 *   - Collapsible HUD & Minimap for maximum battlefield visibility on phones
 *   - Contextual actions only (Train, Stop, Army appear ONLY when usable)
 *   - Show only affordable buildings by default (with "All" toggle)
 */
(function () {
  const { EVENTS } = window.MiniRTSProtocol;
  const { BUILDINGS, UNITS, BUILD_ORDER, BANNER_COLORS } = window.MiniRTSConfig;

  const $ = (id) => document.getElementById(id);

  const screens = {
    menu: $('screen-menu'),
    room: $('screen-room'),
    lobby: $('screen-lobby'),
    hud: $('hud'),
    pause: $('screen-pause'),
    settings: $('screen-settings'),
    result: $('screen-result'),
  };

  const audio = new window.AudioEngine();
  const net = new window.NetworkClient();
  let minimap = null;
  let phaserGame = null;
  let gameScene = null;
  let currentRoom = null;
  let currentSlot = 1;
  let lastSnapshot = null;
  let activeTab = 'build';
  let showAllBuild = false;
  let lastResultWinner = null;
  let lastMapRenderTime = 0;
  let settingsReturnTo = 'menu';
  let preferredColor = localStorage.getItem('minirts_color') || 'azure';
  if (!BANNER_COLORS[preferredColor]) preferredColor = 'azure';

  // Restore player name
  const nameInput = $('input-name');
  nameInput.value = localStorage.getItem('minirts_name') || '';
  nameInput.addEventListener('input', () => {
    localStorage.setItem('minirts_name', nameInput.value.trim());
  });
  function getPlayerName() {
    return nameInput.value.trim() || 'Commander';
  }

  // Gentle drifting embers layered over our custom landscape pixel-art backdrop
  (function initBackdropEmbers() {
    const canvas = $('backdrop-canvas');
    const ctx = canvas.getContext('2d');
    let t = 0;
    function resize() {
      canvas.width = Math.max(160, Math.floor(window.innerWidth / 4));
      canvas.height = Math.max(120, Math.floor(window.innerHeight / 4));
    }
    resize();
    window.addEventListener('resize', resize);

    function draw() {
      if (!$('menu-backdrop').classList.contains('hidden')) {
        t += 0.015;
        const w = canvas.width;
        const h = canvas.height;
        ctx.clearRect(0, 0, w, h);
        for (let i = 0; i < 14; i++) {
          const px = Math.floor(((i * 47 + t * 5 * (i % 2 === 0 ? 1 : -0.6)) % w + w) % w);
          const py = Math.floor(((i * 31 - t * 10) % h + h) % h);
          ctx.fillStyle = i % 3 === 0 ? 'rgba(255, 224, 130, 0.65)' : 'rgba(255, 160, 80, 0.4)';
          ctx.fillRect(px, py, 2, 2);
        }
      }
      requestAnimationFrame(draw);
    }
    draw();
  })();

  function renderColorPicker(containerId, selectedId, disabledIds, onPick) {
    const el = $(containerId);
    el.innerHTML = '';
    for (const c of Object.values(BANNER_COLORS)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `color-swatch${c.id === selectedId ? ' selected' : ''}`;
      btn.style.background = c.hex;
      btn.title = c.name;
      btn.ariaLabel = c.name;
      btn.disabled = disabledIds.includes(c.id);
      btn.addEventListener('click', () => {
        audio.click();
        onPick(c.id);
      });
      el.appendChild(btn);
    }
  }

  function refreshMenuColorPicker() {
    renderColorPicker('menu-color-picker', preferredColor, [], (colorId) => {
      preferredColor = colorId;
      localStorage.setItem('minirts_color', colorId);
      refreshMenuColorPicker();
    });
  }
  refreshMenuColorPicker();

  function showToast(msg, isError = false) {
    const area = $('toast-area');
    const el = document.createElement('div');
    el.className = `toast${isError ? ' error' : ''}`;
    el.textContent = msg;
    area.appendChild(el);
    if (isError) audio.error();
    setTimeout(() => el.remove(), 2200);
  }

  function formatTime(sec) {
    const total = Math.max(0, Math.floor(sec));
    return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
  }

  function setActiveScreen(name) {
    Object.entries(screens).forEach(([k, el]) => {
      if (k === 'pause' || k === 'settings' || k === 'result') el.classList.add('hidden');
      else el.classList.toggle('hidden', k !== name);
    });
    const inGame = name === 'hud';
    $('menu-backdrop').classList.toggle('hidden', inGame);
    $('game-container').classList.toggle('hidden', !inGame);
  }

  function showRoomError(msg) {
    const el = $('room-error');
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }

  function openRoomPanel(mode) {
    audio.click();
    showRoomError('');
    setActiveScreen('room');
    $('panel-create').classList.toggle('hidden', mode !== 'create');
    $('panel-join').classList.toggle('hidden', mode !== 'join');
    $('room-dialog-title').textContent = mode === 'create' ? 'Host Match' : 'Join by Code';
    if (mode === 'join') setTimeout(() => $('input-room-code').focus(), 50);
  }

  function renderPublicLobbies(list) {
    const container = $('menu-lobby-list');
    container.innerHTML = '';
    if (!Array.isArray(list) || list.length === 0) {
      const empty = document.createElement('div');
      empty.style.cssText = 'text-align:center;color:var(--text-dim);font-size:12px;padding:10px;';
      empty.textContent = 'No public lobbies open.';
      container.appendChild(empty);
      return;
    }
    for (const room of list) {
      const row = document.createElement('div');
      row.className = 'public-room-row';
      const meta = document.createElement('div');
      meta.className = 'public-room-meta';
      const host = document.createElement('span');
      host.className = 'public-room-host';
      host.textContent = room.hostName;
      const code = document.createElement('span');
      code.className = 'public-room-code';
      code.textContent = `${room.code} · ${room.players}/${room.maxPlayers}`;
      meta.appendChild(host);
      meta.appendChild(code);

      const btn = document.createElement('button');
      btn.className = 'btn btn-primary btn-sm';
      btn.textContent = 'Join';
      btn.addEventListener('click', () => {
        audio.click();
        net.joinRoom(room.code, getPlayerName(), preferredColor, (res) => {
          if (res?.error) showToast(res.error, true);
          else enterLobby(res);
        });
      });
      row.appendChild(meta);
      row.appendChild(btn);
      container.appendChild(row);
    }
  }

  function enterLobby(res) {
    currentSlot = res.slot;
    currentRoom = res.room;
    setActiveScreen('lobby');
    renderLobby(res.room);
  }

  function renderLobby(room) {
    currentRoom = room;
    $('lobby-code').textContent = room.code;
    $('lobby-error').classList.add('hidden');

    for (const s of [1, 2]) {
      const p = room.players[s];
      const card = $(`slot-card-${s}`);
      const cCfg = BANNER_COLORS[p?.color || (s === 1 ? 'azure' : 'crimson')];
      card.style.borderTop = `4px solid ${cCfg.hex}`;
      $(`lobby-p${s}-name`).textContent = p
        ? `${p.name}${s === currentSlot ? ' (You)' : ''}${p.connected ? '' : ' [Off]'}`
        : 'Waiting...';
      const rEl = $(`lobby-p${s}-ready`);
      rEl.textContent = p ? (p.ready ? 'READY' : 'Not ready') : 'Empty';
      rEl.classList.toggle('is-ready', Boolean(p?.ready));
    }

    const otherSlot = currentSlot === 1 ? 2 : 1;
    const otherColor = room.players[otherSlot]?.color;
    const myColor = room.players[currentSlot]?.color || preferredColor;
    renderColorPicker('lobby-color-picker', myColor, otherColor ? [otherColor] : [], (colorId) => {
      net.setColor(colorId, (res) => {
        if (res?.error) {
          $('lobby-error').textContent = res.error;
          $('lobby-error').classList.remove('hidden');
        } else {
          preferredColor = colorId;
          localStorage.setItem('minirts_color', colorId);
        }
      });
    });

    const me = room.players[currentSlot];
    const readyBtn = $('btn-lobby-ready');
    readyBtn.textContent = me?.ready ? 'Cancel Ready' : 'Ready Up';
    readyBtn.classList.toggle('btn-green', !me?.ready);
    readyBtn.disabled = !(room.players[1] && room.players[2]);

    const cd = $('lobby-countdown');
    if (room.status === 'countdown' && room.countdownLeft > 0) {
      cd.textContent = `Starting in ${room.countdownLeft}...`;
      cd.classList.remove('hidden');
    } else {
      cd.classList.add('hidden');
    }
  }

  function getRoomColorMap(room) {
    return {
      1: room?.players?.[1]?.color || 'azure',
      2: room?.players?.[2]?.color || 'crimson',
    };
  }

  function ensurePhaser(mapData, slot, snapshot, colorMap) {
    if (!minimap) {
      minimap = new window.Minimap($('minimap-canvas'), (wx, wy) => {
        if (gameScene) gameScene.jumpCamera(wx, wy);
      });
    }
    minimap.setMap(mapData);
    minimap.setColors(
      BANNER_COLORS[colorMap[1]]?.hex || '#3b7dd8',
      BANNER_COLORS[colorMap[2]]?.hex || '#c94038'
    );

    if (!phaserGame) {
      gameScene = new window.GameScene({
        onReady: () => {
          gameScene.setMatchData(mapData, slot, snapshot, colorMap);
        },
        onSfx: (kind) => audio[kind] && audio[kind](),
        onMove: (ids, x, y) => net.moveUnits(ids, x, y),
        onAttack: (ids, targetId) => net.attackTarget(ids, targetId),
        onGather: (ids, resourceId) => net.gatherResource(ids, resourceId),
        onPlaceBuilding: (type, tx, ty, workerIds) => {
          net.build(type, tx, ty, workerIds, (res) => {
            if (res?.ok) {
              audio.build();
              gameScene.setBuildMode(null);
              $('place-bar').classList.add('hidden');
              renderCommandGrid();
            } else if (res?.error) {
              showToast(res.error, true);
            }
          });
        },
        onBuildCancelled: () => {
          $('place-bar').classList.add('hidden');
          renderCommandGrid();
        },
        onBoxSelectFinished: () => {
          $('btn-select-mode').classList.remove('btn-gold');
        },
        onSelectionChange: (sel) => renderSelection(sel),
        onEscape: () => screens.pause.classList.toggle('hidden'),
        onFrame: (time) => {
          if (!$('minimap-wrap').classList.contains('hidden') && time - lastMapRenderTime > 70 && minimap && lastSnapshot) {
            lastMapRenderTime = time;
            minimap.render(lastSnapshot, gameScene.getCameraWorldRect());
          }
        },
      });

      phaserGame = new Phaser.Game({
        type: Phaser.AUTO,
        parent: 'game-container',
        width: window.innerWidth,
        height: window.innerHeight,
        pixelArt: true,
        roundPixels: true,
        backgroundColor: '#2e4526',
        scale: {
          mode: Phaser.Scale.RESIZE,
          autoCenter: Phaser.Scale.CENTER_BOTH,
        },
        scene: [gameScene],
      });
    } else {
      gameScene.setMatchData(mapData, slot, snapshot, colorMap);
    }
  }

  function startBattlefield(payload) {
    currentSlot = payload.slot;
    currentRoom = payload.room || currentRoom;
    lastSnapshot = payload.snapshot;
    lastResultWinner = null;
    activeTab = 'build';
    showAllBuild = false;

    setActiveScreen('hud');
    $('hud-bottom').classList.remove('hidden');
    $('btn-show-hud').classList.add('hidden');
    $('minimap-wrap').classList.add('hidden');
    $('btn-toggle-map').classList.remove('btn-gold');

    const colorMap = getRoomColorMap(currentRoom);
    ensurePhaser(payload.map, currentSlot, payload.snapshot, colorMap);
    updateHud(payload.snapshot);
    updateActionVisibility();
    renderCommandGrid();
    showToast('Match started!');
  }

  function updateHud(snap) {
    lastSnapshot = snap;
    const me = snap.p?.[currentSlot];
    if (me) {
      $('hud-gold').textContent = String(me.gold);
      $('hud-wood').textContent = String(me.wood);
      $('hud-stone').textContent = String(me.stone);
      $('hud-pop').textContent = `${me.popUsed}${me.popQueued ? '+' + me.popQueued : ''}/${me.popCap}`;
    }
    $('hud-timer').textContent = formatTime(snap.t || 0);
  }

  function updateActionVisibility() {
    const unitIds = gameScene?.getSelectedUnitIds() || [];
    const selBld = gameScene?.getSelectedBuilding();
    const canTrain = Boolean(selBld && selBld.o === currentSlot && selBld.c && BUILDINGS[selBld.t].trainable.length > 0);
    const hasArmy = Boolean(lastSnapshot?.u?.some((u) => u.o === currentSlot && u.t !== 'worker'));

    // Only show buttons/tabs that are actually usable right now!
    $('tab-train').classList.toggle('hidden', !canTrain);
    $('btn-stop-units').classList.toggle('hidden', unitIds.length === 0);
    $('btn-select-army').classList.toggle('hidden', !hasArmy);
    $('btn-toggle-all-build').classList.toggle('hidden', activeTab !== 'build');
    $('btn-toggle-all-build').classList.toggle('btn-gold', showAllBuild);
    $('btn-toggle-all-build').textContent = showAllBuild ? 'All ✓' : 'All';

    if (!canTrain && activeTab === 'train') {
      activeTab = 'build';
    }
  }

  function renderSelection(sel) {
    const title = $('sel-title');
    const meta = $('sel-meta');
    const qRow = $('sel-queue');
    qRow.innerHTML = '';
    qRow.classList.add('hidden');

    if (sel.kind === 'units') {
      if (sel.units.length === 1) {
        const u = sel.units[0];
        const cfg = UNITS[u.t];
        title.textContent = cfg.label;
        meta.textContent = `${u.hp}/${u.mhp} HP · ${u.s}`;
      } else {
        title.textContent = `${sel.units.length} Units`;
        const counts = {};
        sel.units.forEach((u) => { counts[u.t] = (counts[u.t] || 0) + 1; });
        meta.textContent = Object.entries(counts).map(([k, v]) => `${v} ${UNITS[k].label}`).join(', ');
      }
    } else if (sel.kind === 'building') {
      const b = sel.building;
      const cfg = BUILDINGS[b.t];
      title.textContent = cfg.label;
      meta.textContent = b.c ? `${b.hp}/${b.mhp} HP` : `Building ${Math.round(b.bp * 100)}%`;

      if (b.o === currentSlot && b.q && b.q.length > 0) {
        qRow.classList.remove('hidden');
        b.q.forEach((unitType, idx) => {
          const chip = document.createElement('span');
          chip.className = 'queue-chip';
          chip.textContent = `${UNITS[unitType].label}${idx === 0 ? ` ${Math.round((b.tp || 0) * 100)}%` : ''} ×`;
          chip.addEventListener('click', () => net.cancelQueue(b.id, idx));
          qRow.appendChild(chip);
        });
      }

      if (b.o === currentSlot && b.c && cfg.trainable.length > 0) {
        activeTab = 'train';
      }
    } else {
      title.textContent = 'Ready';
      meta.textContent = 'Tap unit or building';
    }

    updateActionVisibility();
    renderCommandGrid();
  }

  function renderCommandGrid() {
    $('tab-build').classList.toggle('btn-gold', activeTab === 'build');
    $('tab-train').classList.toggle('btn-gold', activeTab === 'train');
    const grid = $('cmd-grid');
    grid.innerHTML = '';

    const me = lastSnapshot?.p?.[currentSlot];
    const myColorHex = BANNER_COLORS[currentRoom?.players?.[currentSlot]?.color || preferredColor]?.hex || '#3b7dd8';

    if (activeTab === 'build') {
      const items = BUILD_ORDER.filter((id) => {
        if (showAllBuild) return true;
        const cfg = BUILDINGS[id];
        return me && me.gold >= cfg.cost.gold && me.wood >= cfg.cost.wood && me.stone >= cfg.cost.stone;
      });

      if (items.length === 0) {
        const msg = document.createElement('div');
        msg.style.cssText = 'color:var(--text-dim);font-size:12px;padding:12px 6px;';
        msg.textContent = 'Gathering resources… tap "All" to view costs.';
        grid.appendChild(msg);
        return;
      }

      for (const id of items) {
        const cfg = BUILDINGS[id];
        const canAfford = me && me.gold >= cfg.cost.gold && me.wood >= cfg.cost.wood && me.stone >= cfg.cost.stone;
        const btn = document.createElement('button');
        btn.className = `cmd-btn${gameScene?.buildModeType === id ? ' active' : ''}`;
        btn.style.borderTopColor = myColorHex;
        btn.disabled = !canAfford;

        const img = document.createElement('img');
        img.className = 'pixel-icon';
        img.src = `/assets/sprites/b_${id}_${currentSlot}.png`;
        img.alt = cfg.label;

        const name = document.createElement('span');
        name.className = 'cmd-name';
        name.textContent = cfg.shortLabel;

        const cost = document.createElement('span');
        cost.className = 'cmd-cost';
        cost.textContent = `${cfg.cost.gold}g ${cfg.cost.wood}w${cfg.cost.stone ? ` ${cfg.cost.stone}s` : ''}`;

        btn.appendChild(img);
        btn.appendChild(name);
        btn.appendChild(cost);
        btn.addEventListener('click', () => {
          audio.click();
          if (!gameScene) return;
          if (gameScene.buildModeType === id) {
            gameScene.setBuildMode(null);
            $('place-bar').classList.add('hidden');
          } else {
            gameScene.setBuildMode(id);
            $('place-label').textContent = `Tap map: ${cfg.label}`;
            $('place-bar').classList.remove('hidden');
          }
          renderCommandGrid();
        });
        grid.appendChild(btn);
      }
    } else {
      const selBld = gameScene?.getSelectedBuilding();
      const trainable = selBld && selBld.o === currentSlot && selBld.c ? BUILDINGS[selBld.t].trainable : [];

      for (const unitId of trainable) {
        const cfg = UNITS[unitId];
        const canAfford = me && me.gold >= cfg.cost.gold && me.wood >= cfg.cost.wood && me.stone >= cfg.cost.stone;
        const hasPop = me && me.popUsed + me.popQueued + cfg.popCost <= me.popCap;

        const btn = document.createElement('button');
        btn.className = 'cmd-btn';
        btn.style.borderTopColor = myColorHex;
        btn.disabled = !canAfford || !hasPop;

        const img = document.createElement('img');
        img.className = 'pixel-icon';
        img.src = `/assets/sprites/u_${unitId}_${currentSlot}.png`;
        img.alt = cfg.label;

        const name = document.createElement('span');
        name.className = 'cmd-name';
        name.textContent = cfg.label;

        const cost = document.createElement('span');
        cost.className = 'cmd-cost';
        cost.textContent = !hasPop ? 'Pop full' : `${cfg.cost.gold}g${cfg.cost.wood ? ` ${cfg.cost.wood}w` : ''}`;

        btn.appendChild(img);
        btn.appendChild(name);
        btn.appendChild(cost);
        btn.addEventListener('click', () => {
          audio.click();
          net.train(selBld.id, unitId, (res) => {
            if (res?.error) showToast(res.error, true);
          });
        });
        grid.appendChild(btn);
      }
    }
  }

  function showMatchResult(payload) {
    lastResultWinner = payload.winner;
    const isWin = payload.winner === currentSlot;
    $('result-title').textContent = isWin ? 'VICTORY' : 'DEFEAT';
    $('result-title').style.color = isWin ? 'var(--brass-hi)' : '#ff8a80';
    $('result-reason').textContent = payload.reason || '';

    const statsEl = $('result-stats');
    statsEl.innerHTML = '';
    for (const s of [1, 2]) {
      const p = payload.snapshot?.p?.[s];
      const cCfg = BANNER_COLORS[currentRoom?.players?.[s]?.color || (s === 1 ? 'azure' : 'crimson')];
      const col = document.createElement('div');
      col.className = 'stats-col';
      const h = document.createElement('h4');
      h.style.color = cCfg.hex;
      h.textContent = `Player ${s}${s === currentSlot ? ' (You)' : ''}`;
      col.appendChild(h);
      if (p?.stats) {
        [
          `Trained: ${p.stats.unitsTrained}`,
          `Buildings: ${p.stats.buildingsBuilt}`,
          `K/D: ${p.stats.kills}/${p.stats.losses}`,
          `Gold: ${p.stats.gathered.gold}`,
        ].forEach((line) => {
          const d = document.createElement('div');
          d.textContent = line;
          col.appendChild(d);
        });
      }
      statsEl.appendChild(col);
    }

    $('btn-rematch').disabled = false;
    $('btn-rematch').textContent = 'Rematch';
    screens.pause.classList.add('hidden');
    screens.result.classList.remove('hidden');
    if (isWin) audio.victory();
    else audio.defeat();
  }

  // --- Wire UI Events ---
  $('btn-open-create').addEventListener('click', () => openRoomPanel('create'));
  $('btn-open-join').addEventListener('click', () => openRoomPanel('join'));
  $('btn-room-back').addEventListener('click', () => { audio.click(); setActiveScreen('menu'); });

  $('btn-toggle-lobbies').addEventListener('click', () => {
    audio.click();
    const box = $('menu-lobbies-box');
    const opening = box.classList.contains('hidden');
    box.classList.toggle('hidden', !opening);
    $('btn-toggle-lobbies').classList.toggle('btn-gold', opening);
    if (opening) net.listPublicRooms(renderPublicLobbies);
  });
  $('btn-refresh-menu-lobbies').addEventListener('click', () => {
    audio.click();
    net.listPublicRooms(renderPublicLobbies);
  });

  $('btn-create-confirm').addEventListener('click', () => {
    audio.click();
    net.createRoom(getPlayerName(), $('chk-public').checked, preferredColor, (res) => {
      if (res?.error) showRoomError(res.error);
      else enterLobby(res);
    });
  });

  $('btn-join-confirm').addEventListener('click', () => {
    audio.click();
    const code = $('input-room-code').value.trim().toUpperCase();
    net.joinRoom(code, getPlayerName(), preferredColor, (res) => {
      if (res?.error) showRoomError(res.error);
      else enterLobby(res);
    });
  });

  $('input-room-code').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btn-join-confirm').click();
  });

  $('btn-copy-code').addEventListener('click', () => {
    if (!currentRoom) return;
    navigator.clipboard?.writeText(currentRoom.code).catch(() => {});
    audio.click();
    $('btn-copy-code').textContent = 'Copied';
    setTimeout(() => { $('btn-copy-code').textContent = 'Copy'; }, 1200);
  });

  $('btn-lobby-ready').addEventListener('click', () => {
    audio.click();
    const me = currentRoom?.players?.[currentSlot];
    net.setReady(!me?.ready);
  });

  $('btn-lobby-leave').addEventListener('click', () => {
    audio.click();
    net.leaveRoom(() => {
      currentRoom = null;
      setActiveScreen('menu');
    });
  });

  // Hide / Show HUD & Minimap toggles
  $('btn-hide-hud').addEventListener('click', () => {
    audio.click();
    $('hud-bottom').classList.add('hidden');
    $('btn-show-hud').classList.remove('hidden');
  });
  $('btn-show-hud').addEventListener('click', () => {
    audio.click();
    $('hud-bottom').classList.remove('hidden');
    $('btn-show-hud').classList.add('hidden');
  });
  $('btn-toggle-map').addEventListener('click', () => {
    audio.click();
    const hidden = $('minimap-wrap').classList.toggle('hidden');
    $('btn-toggle-map').classList.toggle('btn-gold', !hidden);
    if (!hidden && minimap && lastSnapshot && gameScene) {
      minimap.render(lastSnapshot, gameScene.getCameraWorldRect());
    }
  });

  // Zoom buttons (reliable on all phones)
  $('btn-zoom-in').addEventListener('click', () => { if (gameScene) gameScene.zoomBy(1.2); });
  $('btn-zoom-out').addEventListener('click', () => { if (gameScene) gameScene.zoomBy(0.82); });
  $('btn-zoom-base').addEventListener('click', () => { if (gameScene) gameScene.centerOnBase(); });

  $('tab-build').addEventListener('click', () => { audio.click(); activeTab = 'build'; updateActionVisibility(); renderCommandGrid(); });
  $('tab-train').addEventListener('click', () => { audio.click(); activeTab = 'train'; updateActionVisibility(); renderCommandGrid(); });
  $('btn-toggle-all-build').addEventListener('click', () => {
    audio.click();
    showAllBuild = !showAllBuild;
    updateActionVisibility();
    renderCommandGrid();
  });
  $('btn-place-cancel').addEventListener('click', () => {
    audio.click();
    if (gameScene) gameScene.setBuildMode(null);
    $('place-bar').classList.add('hidden');
    renderCommandGrid();
  });

  $('btn-select-mode').addEventListener('click', () => {
    audio.click();
    if (!gameScene) return;
    const next = !gameScene.boxSelectMode;
    gameScene.setBoxSelectMode(next);
    $('btn-select-mode').classList.toggle('btn-gold', next);
    if (next) showToast('Drag to box-select units');
  });

  $('btn-select-army').addEventListener('click', () => {
    audio.click();
    if (gameScene) gameScene.selectAllArmy();
  });

  $('btn-stop-units').addEventListener('click', () => {
    audio.click();
    const ids = gameScene?.getSelectedUnitIds() || [];
    if (ids.length > 0) net.stopUnits(ids);
  });

  // Pause & Settings
  $('btn-hud-pause').addEventListener('click', () => { audio.click(); screens.pause.classList.remove('hidden'); });
  $('btn-pause-resume').addEventListener('click', () => { audio.click(); screens.pause.classList.add('hidden'); });
  $('btn-pause-surrender').addEventListener('click', () => {
    audio.click();
    screens.pause.classList.add('hidden');
    net.surrender();
  });
  $('btn-pause-leave').addEventListener('click', () => {
    audio.click();
    screens.pause.classList.add('hidden');
    net.leaveRoom(() => {
      currentRoom = null;
      setActiveScreen('menu');
    });
  });

  function openSettings(returnTo) {
    settingsReturnTo = returnTo;
    $('chk-mute').checked = audio.muted;
    $('rng-volume').value = Math.round(audio.volume * 100);
    $('chk-grid').checked = localStorage.getItem('minirts_grid') === '1';
    screens.settings.classList.remove('hidden');
  }
  $('btn-open-settings-menu').addEventListener('click', () => { audio.click(); openSettings('menu'); });
  $('btn-pause-settings').addEventListener('click', () => { audio.click(); openSettings('pause'); });
  $('btn-settings-close').addEventListener('click', () => {
    audio.click();
    screens.settings.classList.add('hidden');
    if (settingsReturnTo === 'pause') screens.pause.classList.remove('hidden');
  });
  $('chk-mute').addEventListener('change', (e) => audio.setMuted(e.target.checked));
  $('rng-volume').addEventListener('input', (e) => audio.setVolume(Number(e.target.value) / 100));
  $('chk-grid').addEventListener('change', (e) => {
    localStorage.setItem('minirts_grid', e.target.checked ? '1' : '0');
    if (gameScene) gameScene.setShowGrid(e.target.checked);
  });

  // Result actions
  $('btn-rematch').addEventListener('click', () => {
    audio.click();
    net.requestRematch((res) => {
      if (res?.ok) {
        $('btn-rematch').disabled = true;
        $('btn-rematch').textContent = 'Waiting…';
      }
    });
  });
  $('btn-result-menu').addEventListener('click', () => {
    audio.click();
    screens.result.classList.add('hidden');
    net.leaveRoom(() => {
      currentRoom = null;
      setActiveScreen('menu');
    });
  });

  // --- Wire Network Events ---
  net.on('connection', (online) => {
    $('conn-dot').classList.toggle('offline', !online);
    $('conn-label').textContent = online ? 'Connected' : 'Reconnecting…';
  });

  net.on('reconnected', (res) => {
    currentSlot = res.slot;
    currentRoom = res.room;
    if (res.room.status === 'playing' && res.map && res.snapshot) {
      startBattlefield(res);
      showToast('Reconnected');
    } else if (res.room.status === 'waiting' || res.room.status === 'countdown') {
      enterLobby(res);
    }
  });

  net.on(EVENTS.ROOM_LIST_PUBLIC, (list) => {
    if (!$('menu-lobbies-box').classList.contains('hidden')) renderPublicLobbies(list);
  });

  net.on(EVENTS.ROOM_STATE, (room) => {
    currentRoom = room;
    if (!screens.lobby.classList.contains('hidden')) renderLobby(room);
    if (!screens.result.classList.contains('hidden') && room.status === 'finished') {
      const other = currentSlot === 1 ? room.players[2] : room.players[1];
      if (other?.rematch) $('btn-rematch').textContent = 'Accept Rematch';
    }
  });

  net.on(EVENTS.ROOM_COUNTDOWN, ({ seconds }) => {
    if (currentRoom) {
      currentRoom.status = 'countdown';
      currentRoom.countdownLeft = seconds;
      renderLobby(currentRoom);
    }
    audio.click();
  });

  net.on(EVENTS.GAME_START, (payload) => startBattlefield(payload));

  net.on(EVENTS.GAME_STATE, (snap) => {
    if (screens.hud.classList.contains('hidden')) return;
    updateHud(snap);
    if (gameScene) gameScene.applySnapshot(snap);
    if (Math.round((snap.t || 0) * 10) % 5 === 0) {
      updateActionVisibility();
      renderCommandGrid();
    }
  });

  net.on(EVENTS.GAME_OVER, (payload) => {
    if (lastResultWinner !== null) return;
    showMatchResult(payload);
  });

  net.on(EVENTS.CMD_ERROR, (data) => {
    if (data?.error) showToast(data.error, true);
  });

  net.connect();
})();
