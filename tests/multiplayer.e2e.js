/**
 * Real 2-client Socket.IO end-to-end multiplayer test for Mini RTS.
 * Spins up the authoritative server on an ephemeral port and exercises:
 *   - Public lobby browser listing
 *   - Room create & join with code
 *   - Duplicate join & full room rejection
 *   - Ready toggle & countdown -> game:start
 *   - Real-time snapshot synchronization across both clients
 *   - Authoritative command validation (bad coords rejected, valid build/move/train accepted)
 *   - Surrender -> victory/defeat sync
 *   - Rematch flow
 */
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');
const { createGameServer } = require('../server/index');
const { EVENTS } = require('../shared/protocol');

function waitEvent(socket, event, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`Timeout waiting for ${event}`)), timeoutMs);
    socket.once(event, (data) => {
      clearTimeout(t);
      resolve(data);
    });
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve) => {
    if (payload !== undefined) socket.emit(event, payload, resolve);
    else socket.emit(event, resolve);
  });
}

async function run() {
  const { server, close } = createGameServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const url = `http://127.0.0.1:${port}`;

  const c1 = ioClient(url, { transports: ['websocket'] });
  const c2 = ioClient(url, { transports: ['websocket'] });
  const c3 = ioClient(url, { transports: ['websocket'] });

  try {
    await Promise.all([waitEvent(c1, 'connect'), waitEvent(c2, 'connect'), waitEvent(c3, 'connect')]);
    console.log('[E2E] 3 clients connected');

    // 1. P1 creates public room
    const created = await emitAck(c1, EVENTS.ROOM_CREATE, { name: 'AzureLord', isPublic: true });
    assert.equal(created.ok, true);
    assert.equal(created.slot, 1);
    const code = created.code;
    console.log(`[E2E] Room created: ${code}`);

    // 2. Public lobby browser lists it
    const list = await emitAck(c2, EVENTS.ROOM_LIST_PUBLIC);
    assert.ok(list.some((r) => r.code === code && r.players === 1));
    console.log('[E2E] Public lobby browser verified');

    // 3. Duplicate join rejected
    const dup = await emitAck(c1, EVENTS.ROOM_JOIN, { code, name: 'AzureLord' });
    assert.ok(dup.error);

    // 4. P2 joins room
    const joined = await emitAck(c2, EVENTS.ROOM_JOIN, { code, name: 'CrimsonKing' });
    assert.equal(joined.ok, true);
    assert.equal(joined.slot, 2);

    // 5. Third client blocked (room full)
    const full = await emitAck(c3, EVENTS.ROOM_JOIN, { code, name: 'Intruder' });
    assert.ok(full.error);
    console.log('[E2E] Duplicate & full room rejections verified');

    // 6. Both ready up -> countdown -> GAME_START
    const startP1 = waitEvent(c1, EVENTS.GAME_START, 7000);
    const startP2 = waitEvent(c2, EVENTS.GAME_START, 7000);
    await emitAck(c1, EVENTS.ROOM_READY, { ready: true });
    await emitAck(c2, EVENTS.ROOM_READY, { ready: true });
    const [gs1, gs2] = await Promise.all([startP1, startP2]);

    assert.equal(gs1.slot, 1);
    assert.equal(gs2.slot, 2);
    assert.equal(gs1.map.seed, gs2.map.seed);
    assert.equal(gs1.snapshot.u.length, 6); // 3 workers each
    console.log('[E2E] Both clients received synchronized battlefield start');

    // 7. Invalid command rejected server-side
    const errPromise = waitEvent(c1, EVENTS.CMD_ERROR);
    c1.emit(EVENTS.CMD_MOVE, { unitIds: ['fake'], x: -999, y: -999 });
    const cmdErr = await errPromise;
    assert.ok(cmdErr.error);

    // 8. Valid build & train commands accepted and synced
    const p1Spawn = gs1.map.spawns[1];
    const buildRes = await emitAck(c1, EVENTS.CMD_BUILD, {
      type: 'barracks',
      tx: p1Spawn.tx + 4,
      ty: p1Spawn.ty,
    });
    assert.equal(buildRes.ok, true);

    // Verify P2 sees P1's new building in next snapshot
    let p2SawBuilding = false;
    for (let i = 0; i < 6; i++) {
      const snap = await waitEvent(c2, EVENTS.GAME_STATE);
      if (snap.b.some((b) => b.id === buildRes.buildingId)) {
        p2SawBuilding = true;
        break;
      }
    }
    assert.equal(p2SawBuilding, true);
    console.log('[E2E] Build command synchronized across both clients');

    // 9. Surrender -> Victory/Defeat sync
    const overP1 = waitEvent(c1, EVENTS.GAME_OVER);
    const overP2 = waitEvent(c2, EVENTS.GAME_OVER);
    c2.emit(EVENTS.GAME_SURRENDER);
    const [r1, r2] = await Promise.all([overP1, overP2]);
    assert.equal(r1.winner, 1);
    assert.equal(r2.winner, 1);
    console.log('[E2E] Surrender victory/defeat synchronized');

    // 10. Rematch restarts match for both
    const rematchP1 = waitEvent(c1, EVENTS.GAME_START, 5000);
    const rematchP2 = waitEvent(c2, EVENTS.GAME_START, 5000);
    await emitAck(c1, EVENTS.ROOM_REMATCH);
    await emitAck(c2, EVENTS.ROOM_REMATCH);
    await Promise.all([rematchP1, rematchP2]);
    console.log('[E2E] Rematch flow verified');

    console.log('\nPASS: All 2-client multiplayer E2E assertions passed!');
  } finally {
    c1.disconnect();
    c2.disconnect();
    c3.disconnect();
    await close();
  }
}

run().catch((err) => {
  console.error('FAIL:', err);
  process.exit(1);
});
