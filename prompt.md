Build a Complete Multiplayer Mini RTS Browser Game

Act as a senior game developer, full-stack engineer, UI/UX designer and QA engineer.

Your task is to DESIGN, DEVELOP, TEST and RUN a complete playable real-time multiplayer strategy game directly in this project.

Do not just create a prototype, mockup, or planning document. Build the actual working game.

1. First: Inspect the environment and skills

Before coding:

1. Inspect the current project directory and existing files.
2. Check available development tools, Node.js version and installed dependencies.
3. Inspect the existing Pixelcore skill and read its complete instructions.
4. Use Pixelcore for pixel-art assets, visual direction, sprite design and game aesthetics wherever applicable.
5. If another skill would materially improve the project, check whether it is already installed.
6. If necessary, install the additional skill using the supported agy skill installation workflow. Verify its instructions before using it.
7. Do not reinstall existing skills or overwrite unrelated project files.

Do not stop at planning. Continue with implementation.

2. Game overview

Game name: Mini RTS

Genre: Real-Time Strategy

Visual style: High-quality pixel art.

Camera: 2D top-down.

Theme: Medieval fantasy.

Main game mode: 1v1 multiplayer.

Platform:

- Desktop browsers.
- Android browsers.
- iOS browsers.
- Responsive layouts.

The game should feel like a small-scale Age of Empires-style strategy game.

Two players start on opposite sides of a shared battlefield. They gather resources, construct buildings, train armies, defend their territory and attack their opponent.

The objective is to destroy the enemy Headquarters.

3. Technology

Choose a suitable, lightweight architecture.

Preferred stack:

- Frontend: HTML, CSS, JavaScript or TypeScript.
- Rendering: Phaser 3.
- Backend: Node.js.
- Multiplayer: Socket.IO.
- Game communication: WebSockets.
- Asset format: PNG sprite sheets.
- Data persistence: Lightweight JSON or SQLite where appropriate.

Avoid unnecessary frameworks and dependencies.

The game must work without cloud hosting or external paid services.

4. Multiplayer system

Implement functional real-time multiplayer.

Required features:

- Create private room.
- Join room using room code.
- Two-player room capacity.
- Player 1 and Player 2 identification.
- Ready system.
- Match start countdown.
- Real-time player synchronization.
- Synchronize units, buildings, resources and combat.
- Player disconnection handling.
- Reconnection support where possible.
- Match result synchronization.
- Rematch functionality.
- Leave room functionality.
- Proper handling of duplicate room joins.
- Prevent players from joining an already full or running room.

Use a server-authoritative architecture.

The server must validate resource spending, construction, unit production, movement commands and combat results.

Never trust client-submitted game state.

5. Gameplay and economy

Each player starts with:

- One Headquarters.
- A limited amount of gold.
- A limited amount of wood.
- A limited amount of stone.
- A small amount of starting population capacity.

Resources

Implement:

1. Gold
2. Wood
3. Stone
4. Population

Resources should have meaningful uses.

Add resource gathering, production rates, storage and spending.

Prevent negative resources and invalid transactions.

Buildings

Implement the following functional buildings:

Headquarters

- Main base.
- Provides starting population capacity.
- Can produce basic workers.
- Destruction means defeat.

Barracks

- Produces melee soldiers.

Archery Range

- Produces archers.

Stable

- Produces knights.

Workshop

- Produces siege units.

Gold Mine

- Generates or enables gold gathering.

Lumber Mill

- Supports wood production.

Stone Quarry

- Supports stone production.

Watchtower

- Automatically attacks nearby enemy units.

Every building needs:

- Construction cost.
- Construction time.
- Health.
- Placement validation.
- Visual representation.
- Selection interaction.
- Destruction handling.

Military units

Implement:

Worker

- Collects resources.
- Builds structures.
- Has low combat capability.

Soldier

- Melee attacker.
- Affordable and balanced.

Archer

- Ranged attacker.
- Lower health.

Knight

- Expensive, fast melee unit.

Catapult

- Slow siege unit.
- Effective against buildings.

Every unit should have:

- Health.
- Damage.
- Movement speed.
- Attack range.
- Attack cooldown.
- Production cost.
- Population cost.
- Basic AI behaviour.

Implement automatic combat and player-issued movement/attack commands.

6. Battlefield

Create a beautiful pixel-art battlefield.

Requirements:

- Procedurally generated or predefined maps.
- Two balanced starting locations.
- Trees, rocks, resource deposits and open terrain.
- Collision detection.
- Building placement restrictions.
- Unit pathfinding.
- Camera movement.
- Camera zoom.
- Map boundaries.
- Minimap.
- Clear player territory indicators.

Make sure units cannot move through buildings or become permanently stuck.

Both players must have fair starting conditions.

7. Controls

Desktop

- Left click: Select unit/building.
- Right click: Move selected units or issue contextual commands.
- Drag: Select multiple units.
- Keyboard shortcuts for common actions.
- Mouse wheel: Zoom camera.
- Camera edge scrolling where appropriate.

Mobile

Mobile controls are mandatory, not optional.

Implement:

- Tap to select.
- Tap destination to move.
- Touch-based building placement.
- Touch-friendly action buttons.
- Multi-unit selection.
- Camera dragging.
- Pinch-to-zoom where supported.
- Responsive build and training menus.
- No reliance on hover.
- No tiny buttons.
- Prevent accidental browser scrolling while interacting with the battlefield.

Make controls comfortable on narrow Android screens.

8. UI and visual design

Use Pixelcore skill instructions as the primary visual reference.

Create a polished pixel-art interface.

Required screens:

1. Main menu.
2. Create/join room screen.
3. Multiplayer lobby.
4. Main battlefield.
5. Pause menu.
6. Settings.
7. Match victory screen.
8. Match defeat screen.

Battlefield interface

Top:

- Gold.
- Wood.
- Stone.
- Population.
- Match timer.

Center:

- Battlefield.

Bottom:

- Building menu.
- Unit production menu.
- Selected unit/building information.

Corner:

- Minimap.

Additional:

- Player identification.
- Enemy status.
- Notifications.
- Action feedback.
- Match controls.

Use coherent pixel-art typography, icons, panels, borders and animations.

Avoid generic modern dashboard styling.

Do not use random emoji as substitutes for actual game assets.

9. Audio and animations

Implement:

- Unit movement animations.
- Attack animations.
- Building construction animations.
- Building destruction animations.
- Resource collection animations.
- Selection indicators.
- Health bars.
- Basic sound effects.
- UI interaction sounds.

Provide volume controls and mute options.

If original assets are required, generate or create them using the available tools and Pixelcore skill.

Do not depend on copyrighted game assets.

10. Game balancing

Create configurable game constants.

Keep costs, health, damage, production times, population limits and gathering rates in centralized configuration files.

Avoid hardcoding game balance throughout the codebase.

Make sure:

- Units have meaningful strengths and weaknesses.
- Buildings are worth constructing.
- Resource gathering matters.
- Matches do not end immediately.
- Defensive and offensive strategies are both viable.

11. Quality assurance and mandatory checks

Do not consider the project complete just because it compiles.

Run actual checks and fix discovered issues.

A. Project checks

- Verify dependencies.
- Verify project structure.
- Check for missing imports.
- Check for missing assets.
- Run build/type checks where applicable.
- Check for JavaScript errors.
- Check for unhandled promise rejections.
- Check for server startup errors.

B. Multiplayer checks

Test at least two separate browser clients.

Verify:

- Both players can join the same room.
- Both players see the same battlefield.
- Player identities are correct.
- Units synchronize.
- Buildings synchronize.
- Resources synchronize.
- Combat synchronizes.
- Disconnects are handled.
- Invalid commands are rejected.
- Room capacity is enforced.
- Victory and defeat appear correctly.

C. Gameplay checks

Test:

- Resource gathering.
- Building construction.
- Invalid building placement.
- Unit training.
- Population limits.
- Unit movement.
- Unit selection.
- Combat.
- Building destruction.
- Headquarters destruction.
- Victory conditions.
- Rematches.

D. Mobile checks

Test responsive layouts at these viewport sizes:

- 360 × 800
- 390 × 844
- 412 × 915
- 768 × 1024
- 1366 × 768

Verify:

- No horizontal overflow.
- No clipped menus.
- No overlapping buttons.
- Touch input works.
- Camera controls work.
- Game remains playable in portrait and landscape.
- No essential feature depends on a keyboard or mouse.

E. Performance checks

Target:

- Smooth gameplay on ordinary Android phones.
- Efficient rendering.
- Reasonable memory consumption.
- Limited unnecessary network traffic.
- Efficient multiplayer updates.

Avoid sending the entire game state on every frame.

Use interpolation and appropriate update intervals.

F. Security checks

- Validate all multiplayer commands on the server.
- Validate room codes.
- Prevent resource manipulation.
- Prevent invalid unit creation.
- Prevent unauthorized player actions.
- Handle malformed socket messages.
- Add reasonable event rate limits.

12. Localhost execution

The finished project must run locally.

Configure the development server to bind to:

0.0.0.0

Requirements:

- Start the backend and frontend using a simple command.
- Prefer one command to start the complete application.
- Use a configurable port.
- Display the local URL.
- Display the LAN URL or instructions for finding it.
- Make sure another device on the same Wi-Fi/network can access the game using the host machine's LAN IP.
- Ensure Socket.IO connects using the correct host rather than hardcoded localhost.
- Handle server errors gracefully.

Important: A phone cannot access another device's localhost directly. Provide the correct LAN access instructions.

The game must not require deployment to play locally.

13. Project structure

Keep the project organized.

Suggested structure:

- client/
  - scenes/
  - entities/
  - systems/
  - multiplayer/
  - ui/
  - assets/
  - styles/
- server/
  - rooms/
  - game/
  - networking/
  - validation/
- shared/
  - constants/
  - game-config/
  - types/
- tests/
- package.json
- README.md

Adjust this structure if a better architecture is appropriate.

14. Development workflow

Implement in stages:

Stage 1: Project setup and rendering.

Stage 2: Battlefield, camera and map.

Stage 3: Resources and economy.

Stage 4: Buildings and construction.

Stage 5: Units, movement and combat.

Stage 6: Multiplayer networking.

Stage 7: UI and mobile controls.

Stage 8: Audio, animations and polish.

Stage 9: Automated and manual testing.

Stage 10: Final bug fixes and localhost launch.

At the end of every stage:

- Run relevant checks.
- Fix errors before continuing.
- Keep the project runnable.

Do not leave essential features as TODOs or fake implementations.

15. Final delivery

When finished:

1. Start the game server.
2. Verify that the frontend loads.
3. Verify multiplayer with two clients.
4. Run the complete available test suite.
5. Fix all critical and major discovered bugs.
6. Confirm desktop and mobile layouts.
7. Keep the server running if the environment permits.
8. Provide a README containing setup, controls and multiplayer instructions.

Give me a final report containing:

- Features implemented.
- Technologies used.
- Files created.
- Tests performed.
- Tests passed and failed.
- Known limitations.
- Localhost URL.
- LAN access instructions for my phone.
- Commands to start and stop the server.

IMPORTANT INSTRUCTIONS

- Prioritize a genuinely playable game over unnecessary complexity.
- Do not build fake multiplayer using local player duplication.
- Do not substitute static images for interactive gameplay.
- Do not skip mobile implementation.
- Do not claim a test passed unless it was actually executed.
- Do not stop after generating the initial files.
- Make reasonable development decisions independently.
- If something fails, investigate and fix it rather than silently ignoring it.

Start by inspecting the project and Pixelcore skill, then proceed with development.
