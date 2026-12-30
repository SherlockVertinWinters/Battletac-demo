// ============================================================
// js/core.js — 游戏状态、单位类、六角数学、墙、地形、隐蔽、
//              崩溃、医疗、平台接管、胜负判定
// ============================================================

const game = {
  units: [], selected: null, turn: 'blue',
  round: 1, log: [], highlights: [], busy: false, over: false,
  playerSquadName: '', aiSquadName: '', playerCategory: '',
  playerSquad: null, aiSquad: null,
  initialCounts: { blue: 0, red: 0 },
  pendingAction: null,
  throwMode: false,
  callArmorMode: false,
  callArmorVehicle: null,
  groundFireMode: false,
  markMode: false,
  playerFactionColor: '#1e40af',
  aiFactionColor: '#991b1b',
  medicCall: { blue: { pending: false, turnsLeft: 0, done: false }, red: { pending: false, turnsLeft: 0, done: false } },
  sniperDetected: { blue: false, red: false },
  sniperInfo: { blue: { col: null, row: null }, red: { col: null, row: null } },
  droppedWeapons: [],
  marks: [],
  fireZones: [],
  decoyTrust: { red: 1.0 },
  isTutorial: false,
  tutorialChapterId: null,
  tutorialVictory: null,
  tutorialVictoryAchieved: false,
  tutorialAllowBroken: false,
  mapCols: COLS_NORMAL, mapRows: ROWS_NORMAL,
  playerRvKey: 'M2HB',
  aiRvKey: 'M2HB',
  pendingStrikes: [],
  vehicleCooldowns: {
    blue: { 'BTR-82A': 0, 'MT-LBVM': 0, 'Stryker RV': 0, 'Stryker MGS': 0, 'ZSL-92': 0, 'ZSL-92A': 0, 'AAV7A1 (Mk19)': 0, 'AAV7A1 (M2HB)': 0 },
    red:  { 'BTR-82A': 0, 'MT-LBVM': 0, 'Stryker RV': 0, 'Stryker MGS': 0, 'ZSL-92': 0, 'ZSL-92A': 0, 'AAV7A1 (Mk19)': 0, 'AAV7A1 (M2HB)': 0 }
  }
};

const HEX_DIRS = [[1,0],[1,-1],[0,-1],[-1,0],[-1,1],[0,1]];

function offsetToAxial(col, row) { return { q: col, r: row - (col - (col & 1)) / 2 }; }
function axialToOffset(q, r) { return { col: q, row: r + (q - (q & 1)) / 2 }; }

function hexDistance(a, b) {
  const A = offsetToAxial(a.col, a.row);
  const B = offsetToAxial(b.col, b.row);
  return (Math.abs(A.q - B.q) + Math.abs(A.q + A.r - B.q - B.r) + Math.abs(A.r - B.r)) / 2;
}

function getAttackDir(target, attacker) {
  const A = offsetToAxial(target.col, target.row);
  const B = offsetToAxial(attacker.col, attacker.row);
  const dq = B.q - A.q, dr = B.r - A.r;
  let best = 0, bestDot = -Infinity;
  for (let i = 0; i < 6; i++) {
    const [dq0, dr0] = HEX_DIRS[i];
    const dot = dq * dq0 + dr * dr0;
    if (dot > bestDot) { bestDot = dot; best = i; }
  }
  return best;
}

function getHexDirection(from, to) {
  const A = offsetToAxial(from.col, from.row);
  const B = offsetToAxial(to.col, to.row);
  const dq = B.q - A.q, dr = B.r - A.r;
  let best = HEX_DIRS[0], bestDot = -Infinity;
  for (const [dq0, dr0] of HEX_DIRS) {
    const dot = dq * dq0 + dr * dr0;
    if (dot > bestDot) { bestDot = dot; best = [dq0, dr0]; }
  }
  return best;
}

const EDGE_WALL = new Set();
function addWall(col, row, dirIdx) {
  EDGE_WALL.add(`${col},${row},${dirIdx}`);
  const A = offsetToAxial(col, row);
  const [dq, dr] = HEX_DIRS[dirIdx];
  const nb = axialToOffset(A.q + dq, A.r + dr);
  if (nb.col >= 0 && nb.col < game.mapCols && nb.row >= 0 && nb.row < game.mapRows) {
    EDGE_WALL.add(`${nb.col},${nb.row},${(dirIdx + 3) % 6}`);
  }
}
function hasWallAt(col, row, dirIdx) { return EDGE_WALL.has(`${col},${row},${dirIdx}`); }
function unitHasAnyWall(u) {
  for (let i = 0; i < 6; i++) if (hasWallAt(u.col, u.row, i)) return true;
  return false;
}
function isExplosionBlocked(centerHex, targetUnit) {
  if (!targetUnit || !targetUnit.alive) return false;
  const dir = getAttackDir(targetUnit, centerHex);
  return hasWallAt(targetUnit.col, targetUnit.row, dir);
}
function clearWalls() { EDGE_WALL.clear(); }
function addWallDirs(col, row, dirs) { for (const d of dirs) addWall(col, row, d); }

const TERRAIN = [];
for (let c = 0; c < COLS_NORMAL; c++) {
  TERRAIN[c] = [];
  for (let r = 0; r < ROWS_NORMAL; r++) TERRAIN[c][r] = TERRAIN_OPEN;
}

function terrainAt(col, row) {
  if (col < 0 || col >= TERRAIN.length || row < 0 || row >= TERRAIN[0].length) return TERRAIN_OPEN;
  return TERRAIN[col][row];
}
function terrainDef(t) { return TERRAIN_TYPES[t] || TERRAIN_TYPES[TERRAIN_OPEN]; }
function terrainDefAt(col, row) { return terrainDef(terrainAt(col, row)); }
function terrainName(t) { return terrainDef(t).name; }
function isTerrainPassable(col, row) { return terrainDefAt(col, row).passable; }
function terrainMovePenaltyAt(col, row) { return terrainDefAt(col, row).movePenalty || 0; }
function clearTerrain() {
  for (let c = 0; c < TERRAIN.length; c++) {
    for (let r = 0; r < TERRAIN[c].length; r++) TERRAIN[c][r] = TERRAIN_OPEN;
  }
}
// 主干道沿画面里那条土路走：每列选最贴近路心的六角格。30 格相邻成链。
const NORMAL_ROAD_CELLS = [
  [0,9],[1,9],[2,9],[3,9],[4,9],[5,9],[6,10],[7,9],[8,10],[9,9],
  [10,10],[11,9],[12,10],[13,9],[14,9],[15,9],[16,9],[17,9],[18,9],[19,9],
  [20,9],[21,9],[22,10],[23,9],[24,10],[25,9],[26,10],[27,9],[28,10],[29,9]
];
// 废墟格 = setupNormalWalls 里录入的墙格。瓦砾堆和残墙共用同一批格子。
const NORMAL_RUIN_CELLS = [
  [4,14],[4,15],[5,3],[5,4],[7,11],[9,8],[9,9],[10,8],[12,5],[14,16],
  [14,17],[17,12],[23,4],[23,12],[23,13],[24,4],[24,12]
];
function setupTutorialTerrain() {
  clearTerrain();
  for (const [c, r] of NORMAL_ROAD_CELLS) {
    if (c < COLS_TUTORIAL && r < ROWS_TUTORIAL) TERRAIN[c][r] = TERRAIN_ROAD;
  }
}
function canUnitMoveToHex(u, hex) {
  if (!u || !u.alive || !hex) return false;
  if (hex.col < 0 || hex.col >= game.mapCols || hex.row < 0 || hex.row >= game.mapRows) return false;
  if (!isTerrainPassable(hex.col, hex.row)) return false;
  const d = hexDistance({ col: u.col, row: u.row }, hex);
  if (d <= 0 || d > u.effectiveMoveRange) return false;
  // 泥地 / 浅水要额外消耗 1 点移动力；废墟与残墙一格共用，不加移动惩罚，方便进到墙后
  if (d + terrainMovePenaltyAt(hex.col, hex.row) > u.effectiveMoveRange) return false;
  return true;
}
function setupNormalTerrain() {
  clearTerrain();
  // 枯草原上只有一条横贯的土路和散落废墟；其余都是开阔枯草原。
  for (const [c, r] of NORMAL_ROAD_CELLS) TERRAIN[c][r] = TERRAIN_ROAD;
  // 废墟最后落格：中央那处废墟压在路边，所以 (9,9) 归废墟，不再算道路。
  for (const [c, r] of NORMAL_RUIN_CELLS) TERRAIN[c][r] = TERRAIN_RUINS;
}

function setupNormalWalls() {
  clearWalls();
  addWallDirs(5, 3, [0, 1, 2]);
  addWallDirs(5, 4, [0, 1, 5]);
  addWallDirs(23, 4, [0, 1, 2]);
  addWallDirs(24, 4, [1, 2, 3]);
  addWallDirs(9, 8, [0, 1, 2, 3]);
  addWallDirs(9, 9, [0, 1, 5]);
  addWallDirs(10, 8, [1, 2]);
  addWallDirs(4, 14, [0, 1, 2]);
  addWallDirs(4, 15, [0, 1, 5]);
  addWallDirs(14, 16, [1, 2, 3]);
  addWallDirs(14, 17, [0, 1, 5]);
  addWallDirs(23, 12, [0, 1, 2]);
  addWallDirs(24, 12, [1, 2, 3]);
  addWallDirs(23, 13, [0, 1, 5]);
  addWallDirs(12, 5, [0, 1]);
  addWallDirs(17, 12, [4, 5]);
  addWallDirs(7, 11, [0, 1]);
}

function getCncBase(u) {
  if (u.isObserver) return 0.85;
  if (u.role === 'marksman') return 0.85;
  if (u.isMG || u.role === 'mg') return 0.35;
  if (u.isRocket || u.team === 'rpg') return 0.50;
  return 0.60;
}
function getMGSConeCells(vertexCol, vertexRow, side) {
  const A = offsetToAxial(vertexCol, vertexRow);
  const cells = [];
  const dir = side === 'blue' ? 1 : -1;
  for (let k = 0; k <= 2; k++) {
    for (let j = 0; j <= k; j++) {
      const aq = A.q + k * dir;
      const ar = A.r - j;
      const off = axialToOffset(aq, ar);
      if (off.col >= 0 && off.col < game.mapCols && off.row >= 0 && off.row < game.mapRows) {
        cells.push({ col: off.col, row: off.row, ring: k });
      }
    }
  }
  return cells;
}

class Unit {
  constructor(name, side, col, row, opts = {}) {
    this.name = name; this.side = side;
    this.col = col; this.row = row;
    const bodyScale = opts.hp ? opts.hp / 100 : 1;
    this.bodyMax = {}; this.bodyHP = {}; this.bodyBleeding = {};
    for (const part of BODY_PARTS) {
      this.bodyMax[part] = BODY_PART_MAX[part] * bodyScale;
      this.bodyHP[part] = this.bodyMax[part];
      this.bodyBleeding[part] = false;
    }
    this.pneumothorax = false;
    this.hemostasis = 0;
    this.hemostasisAnchor = null;
    this.rank = opts.rank || '';
    this.rankGrade = getRankGrade(this.rank);
    this.sanMax = this.rankGrade ? SAN_BY_RANK_GRADE[this.rankGrade] : (opts.sanMax || 60);
    this.san = this.sanMax;
    this.suppression = 0;
    this.moveRange = opts.moveRange || 3;
    this.accuracy = opts.accuracy || 0.55;
    this.damage = opts.damage || 30;
    this.isMG = opts.isMG || false;
    this.mgSpec = opts.mgSpec || 0;
    this.mgBase = opts.mgBase || 5;
    this.role = opts.role || 'rifle';
    this.team = opts.team || '';
    this.weapon = opts.weapon || '';
    this.weaponClass = opts.weaponClass || '';
    this.ammoType = opts.ammo || '';
    this.magSize = opts.magSize || 30;
    this.magAmmo = this.magSize;
    this.spareMags = opts.spareMags !== undefined ? opts.spareMags : 5;
    this.fireMode = 'normal';
    if (this.role === 'marksman') this.fireMode = 'suppress';
    this.hasMoved = false;
    this.hasFired = false;
    this.alive = true;
    this.supplyBoxes = opts.supplyBoxes || 0;
    this.supplyBoxSize = opts.supplyBoxSize || 0;
    this.supplyBoxType = opts.supplyBoxType || '';
    this.supplyRange = opts.supplyRange || 1;
    this.supplyType = opts.supplyType || '';
    this.medSupplies = opts.medSupplies || 0;
    this.medRange = 1;
    this.hasTreated = false;
    this.firstAidKit = 1;
    this.isReinforcement = opts.isReinforcement || false;
    this.crewRequired = opts.crewRequired || 1;
    this.suppressValue = opts.suppressValue || (this.isMG ? 5 : 3);
    this.marksmanSpec = opts.marksmanSpec || 0;
    this.hasPF89A = opts.hasPF89A || false;
    this.isAutoDMR = opts.isAutoDMR || false;
    this.isObserver = opts.isObserver || false;
    this.interruptedUntilRound = 0;
    this.grenades = opts.grenades || 0;
    this.shockRounds = 0;
    this.shockLevel = 0;
    this.isQJY88Operator = opts.isQJY88Operator || false;
    this.isOperatingQJY88 = false;
    this.isOperatingHeavy = false;
    this.usingTakenWeapon = false;
    this.loadoutOriginal = null;
    this.loadoutTaken = null;
    this.ammoBallistics = opts.ammoBallistics || (
      this.ammoType.startsWith('5.8') ? '5.8x42' :
      this.ammoType.startsWith('5.56') ? '5.56x45' :
      this.ammoType.startsWith('5.45') ? '5.45x39' :
      this.ammoType.startsWith('7.62') ? '7.62x54R' :
      this.ammoType.startsWith('6.8') ? '6.8x51' :
      this.ammoType.startsWith('6.5') ? '6.5CM' :
      '5.8x42'
    );
    this.hasSecondaryWeapon = opts.hasSecondaryWeapon || false;
    this.secondaryWeapon = opts.secondaryWeapon || '';
    this.secondaryClass = opts.secondaryClass || '';
    this.secondaryDamage = opts.secondaryDamage || 0;
    this.secondaryMagSize = opts.secondaryMagSize || 0;
    this.secondaryMagAmmo = opts.secondaryMagAmmo || 0;
    this.secondarySpareMags = opts.secondarySpareMags || 0;
    this.secondaryAmmoType = opts.secondaryAmmoType || '';
    this.secondaryBallistics = opts.secondaryBallistics || '';
    this.currentWeapon = 'primary';
    this.isRocket = opts.isRocket || false;
    this.rocketAmmo = opts.rocketAmmo || 0;
    this.rpgCooldown = 0;
    this.carriesRPG = opts.carriesRPG || 0;
    this.carriesRPGTypes = opts.carriesRPGTypes || null;
    this.pf89aAmmo = opts.pf89aAmmo || (opts.hasPF89A ? 1 : 0);
    this.hasAT4CS = opts.hasAT4CS || false;
    this.at4csAmmo = opts.at4csAmmo || (opts.hasAT4CS ? 1 : 0);
    this.currentRocketType = opts.currentRocketType || null;
    this.rocketPool = opts.rocketPool || null;
    this.reloadingRocketType = opts.reloadingRocketType || null;
    this.armorVehicles = opts.armorVehicles || (opts.armorVehicle ? [opts.armorVehicle] : []);
    this.armorCalls = opts.armorCalls || {};
    this.armorCallMax = {};
    this.armorCallCount = {};
    for (const v of this.armorVehicles) {
      const defMax = ARMOR_SUPPORT[v] ? ARMOR_SUPPORT[v].callMax : 2;
      this.armorCallMax[v] = this.armorCalls[v] !== undefined ? this.armorCalls[v] : defMax;
      this.armorCallCount[v] = 0;
    }
    this.armorVehicle = this.armorVehicles[0] || 'BTR-82A';
    this.canCallArmor = this.armorVehicles.length > 0;
    this.resolvedArmorSupport = {};
    this.isConcealed = true;
    this.detectState = 'hidden';             // hidden | suspected | identified
    this.turnStart = { col: col, row: row }; // 本回合起点，用于计算机动损失
    this.burnRounds = 0;                     // 着火剩余回合
    this.lastFiredAt = null;
    this.lastSeenAt = null;
    this.restConcealRounds = 0;
    this.moveHistory = [];
    this.markCharges = this.isObserver ? MARK_MAX_PER_OBSERVER : 0;
    this.isBroken = false;
    this.brokenAction = null;
    this.tutorialRole = opts.tutorialRole || null;
    this.attackMultiplier = opts.attackMultiplier || null;
    this.isDummy = this.tutorialRole === 'dummy';
    this.dmrLocked = false;
    this.dmrCooldown = 0;
    this.boltAction = opts.boltAction || false;
    this.boltCooldown = 0;
    if (this.role === 'marksman') {
      this.fireMode = this.boltAction ? 'snipe' : 'suppress';
    }
    this.shotCostNormal = opts.shotCostNormal !== undefined ? opts.shotCostNormal : (this.isMG ? 5 : 3);
    this.shotCostSuppress = opts.shotCostSuppress !== undefined ? opts.shotCostSuppress : (this.isMG ? 10 : 6);
    this.isConfigurable = opts.isConfigurable || false;
    this.configKey = opts.configKey || null;
  }
  get woundedBodyParts() { return BODY_PARTS.filter(p => this.bodyHP[p] < this.bodyMax[p] - 1e-9); }
  get bleedingBodyParts() { return BODY_PARTS.filter(p => this.bodyBleeding[p]); }
  get hasBleeding() { return this.bleedingBodyParts.length > 0; }
  get bodyTotalHP() { return BODY_PARTS.reduce((s, p) => s + Math.max(0, this.bodyHP[p]), 0); }
  get bodyTotalMaxHP() { return BODY_PARTS.reduce((s, p) => s + this.bodyMax[p], 0); }
  get vitality() { return this.bodyTotalMaxHP > 0 ? Math.max(0, this.bodyTotalHP / this.bodyTotalMaxHP) : 0; }
  get isWounded() { return this.woundedBodyParts.length > 0; }
  get isDeadByWounds() { return BODY_LETHAL_PARTS.some(p => this.bodyHP[p] <= 0); }
  get woundAccuracyMod() {
    let mod = 1;
    const injuredArms = ['armL', 'armR'].filter(p => this.bodyHP[p] < this.bodyMax[p]);
    if (injuredArms.length === 1) mod *= BODY_ARM_SINGLE_ACC_MOD;
    else if (injuredArms.length === 2) mod *= BODY_ARM_BOTH_ACC_MOD;
    for (const p of injuredArms) if (this.bodyHP[p] <= 0) mod *= BODY_ARM_DISABLED_ACC_MOD;
    if (this.bodyHP.abdomen < this.bodyMax.abdomen) {
      mod *= (this.bodyHP.abdomen / this.bodyMax.abdomen < BODY_ABDOMEN_SEVERE_RATIO)
        ? BODY_ABDOMEN_SEVERE_ACC_MOD : BODY_ABDOMEN_ACC_MOD;
    }
    if (this.pneumothorax) mod *= PNEUMOTHORAX_ACC_MOD;
    return mod;
  }
  get isHeavyMG() { return this.isMG && this.mgBase >= HEAVY_MG_THRESHOLD; }
  get suppressionLevel() {
    const s = this.suppression;
    if (s < 10) return { level: 0, name: '无', accMod: 0, canFire: true, sanDrain: 0 };
    if (s < 25) return { level: 1, name: 'I', accMod: -0.10, canFire: true, sanDrain: 0 };
    if (s < 50) return { level: 2, name: 'II', accMod: -0.25, canFire: true, sanDrain: 0 };
    if (s < 80) return { level: 3, name: 'III', accMod: -0.50, canFire: false, sanDrain: 1 };
    if (s < 120) return { level: 4, name: 'IV', accMod: -0.70, canFire: false, sanDrain: 3 };
    return { level: 5, name: 'V', accMod: -0.90, canFire: false, sanDrain: 5 };
  }
  getCoverBonus(attacker) {
    let best = 1.0;
    if (attacker) {
      const dir = getAttackDir(this, attacker);
      if (hasWallAt(this.col, this.row, dir)) best = Math.min(best, 0.65);
    }
    best = Math.min(best, terrainDefAt(this.col, this.row).coverMult);
    return best;
  }
  get effectiveMoveRange() {
    const def = terrainDefAt(this.col, this.row);
    let base = Math.max(1, this.moveRange + (def.moveBonus || 0) - (def.movePenalty || 0));
    for (const p of ['legL', 'legR']) {
      if (this.bodyHP[p] < this.bodyMax[p]) base -= 1;
      if (this.bodyHP[p] <= 0) base -= 1;
    }
    const abdomenRatio = this.bodyHP.abdomen / this.bodyMax.abdomen;
    if (abdomenRatio < 1) base -= 1;
    if (abdomenRatio < BODY_ABDOMEN_SEVERE_RATIO) base -= 1;
    if (this.pneumothorax) base -= 1;
    if (this.shockLevel === 1) base = Math.max(1, Math.floor(base / 2));
    else if (this.shockLevel === 2) base = Math.max(1, Math.floor(base * 0.7));
    return Math.max(1, base);
  }
  get shotCost() {
    if (this.role === 'marksman') {
      if (this.isAutoDMR) {
        if (this.fireMode === 'snipe') return 5;
        return 15;
      }
      if (this.fireMode === 'snipe') return 1;
      return 2;
    }
    if (this.fireMode === 'suppress') return this.shotCostSuppress;
    return this.shotCostNormal;
  }
  get activeWeaponData() {
    if (this.currentWeapon === 'secondary' && this.hasSecondaryWeapon) {
      return {
        name: this.secondaryWeapon, damage: this.secondaryDamage,
        magSize: this.secondaryMagSize, magAmmo: this.secondaryMagAmmo,
        spareMags: this.secondarySpareMags, ammoType: this.secondaryAmmoType,
        ballistics: this.secondaryBallistics || this.ammoBallistics, isSecondary: true
      };
    }
    return {
      name: this.weapon, damage: this.damage,
      magSize: this.magSize, magAmmo: this.magAmmo,
      spareMags: this.spareMags, ammoType: this.ammoType,
      ballistics: this.ammoBallistics, isSecondary: false
    };
  }
  get isOutOfAmmo() {
    if (this.currentWeapon === 'secondary' && this.hasSecondaryWeapon) {
      if (this.secondaryWeapon === 'PF89A') return this.pf89aAmmo <= 0;
      if (this.secondaryWeapon === 'PF97') return this.secondaryMagAmmo <= 0;
      if (this.secondaryWeapon === 'AT4CS HE') return this.at4csAmmo <= 0;
      return this.secondaryMagAmmo === 0 && this.secondarySpareMags === 0;
    }
    if (this.isRocket && this.currentWeapon === 'primary') {
      if (this.rocketAmmo > 0) return false;
      if (this.hasSecondaryWeapon && (this.secondaryMagAmmo > 0 || this.secondarySpareMags > 0)) return false;
      return true;
    }
    return this.magAmmo === 0 && this.spareMags === 0;
  }
  get canAct() { return true; }
  get canFire() {
    if (this.shockLevel === 1) return false;
    if (this.isBroken) return false;
    if (this.role === 'marksman' && !this.isAutoDMR) {
      if (this.dmrLocked) return false;
      if (this.dmrCooldown > 0) return false;
    }
    if (this.boltAction && this.boltCooldown > 0) return false;
    return this.suppressionLevel.canFire;
  }
  get isCrewed() {
    if (this.crewRequired <= 1) return true;
    const crewCount = game.units.filter(o =>
      o.alive && o.side === this.side && o !== this &&
      (o.role === 'assist' || o.role === 'ammo') && o.team === 'mg' &&
      hexDistance({col:this.col, row:this.row}, {col:o.col, row:o.row}) <= 1
    ).length;
    return crewCount >= this.crewRequired - 1;
  }

  // ---- 侦察 / 隐蔽（Rcs 固有，Cnc 动态）----
  get rcs() {
    let v = RECON_BASE[this.role] !== undefined ? RECON_BASE[this.role] : 0.55;
    if (this.isObserver) v = Math.max(v, RECON_BASE.observer);
    const w = String(this.weapon || '');
    if (w.indexOf('热成像') >= 0 || w.indexOf('热像') >= 0) v += 0.25;
    else if (w.indexOf('4×') >= 0) v += 0.10;
    else if (w.indexOf('3×') >= 0) v += 0.08;
    return Math.min(1, v);
  }
  get cncBase() { return getCncBase(this); }
  get cncCover() {
    let cover = terrainDefAt(this.col, this.row).cncBonus || 0;
    if (unitHasAnyWall(this)) cover = Math.max(cover, CNC_COVER_WALL);
    return cover;
  }
  get movedHexes() {
    if (!this.turnStart) return 0;
    return hexDistance(this.turnStart, { col: this.col, row: this.row });
  }
  get cncMove() {
    const loss = CNC_MOVE_LOSS[this.role] !== undefined ? CNC_MOVE_LOSS[this.role] : 0.15;
    return loss * Math.min(this.movedHexes, 3);
  }
  get cnc() {
    return Math.max(CNC_FLOOR, Math.min(1, this.cncBase + this.cncCover - this.cncMove));
  }
  get isBurning() { return this.burnRounds > 0; }
}

function exposeUnit(u, recordLast) {
  if (!u || !u.alive) return;
  if (u.isDummy) return;
  if (recordLast !== false && u.hasFired) u.lastFiredAt = { col: u.col, row: u.row };
  u.detectState = 'identified';
  u.isConcealed = false;
  u.lastSeenAt = { col: u.col, row: u.row };
  u.restConcealRounds = 0;
}

// ============ 侦察 / 隐蔽结算（Rcs vs Cnc）============
function distFactorFor(d) {
  if (d <= 2) return 1.6;
  if (d <= 3) return 1.2;
  if (d <= 5) return 0.85;
  if (d <= 8) return 0.5;
  if (d <= 12) return 0.25;
  return 0.1;
}
function nearestEnemyDistance(u) {
  let best = Infinity;
  for (const e of game.units) {
    if (!e.alive || e.side === u.side) continue;
    const d = hexDistance({ col: u.col, row: u.row }, { col: e.col, row: e.row });
    if (d < best) best = d;
  }
  return best;
}
function countEnemiesWithin(u, maxDistance) {
  let count = 0;
  for (const e of game.units) {
    if (!e.alive || e.isDummy || e.side === u.side) continue;
    if (hexDistance({ col: u.col, row: u.row }, { col: e.col, row: e.row }) <= maxDistance) count++;
  }
  return count;
}
// 侦察压力：只取最强的那个观察者。逐人叠乘会让"一个班看你"接近必暴露，
// 这正是先手方吃亏的根因之一，所以这里取 max。
function exposurePressure(u) {
  let best = 0;
  for (const e of game.units) {
    if (!e.alive || e.side === u.side) continue;
    const p = e.rcs * RECON_SCALE * distFactorFor(hexDistance({ col: u.col, row: u.row }, { col: e.col, row: e.row }));
    if (p > best) best = p;
  }
  return best;
}
function exposureChance(u) {
  const D = exposurePressure(u);
  const H = u.cnc;
  // 乘法式：侦察压力 × 未被隐蔽抵消的部分。比"差值式"在小距离上衰减更缓，
  // 数值量级与旧版接近。
  const P = Math.max(EXPOSURE_FLOOR, Math.min(EXPOSURE_CEIL, EXPOSURE_SLOPE * D * (1 - H)));
  return { D, H, P };
}
function snapshotTurnStart(side) {
  for (const u of game.units) {
    if (side === 'both' || u.side === side) u.turnStart = { col: u.col, row: u.row };
  }
}
// 在该方回合结束时结算，决定对手下一回合能看到什么：
//   hidden     → 只看到假目标（lastFiredAt）
//   suspected  → 假目标 + "?"，可被强制攻击（命中 ×CONCEALED_HIT_MOD）
//   identified → 正常绘制、正常射击
function settleDetection(side) {
  for (const u of game.units) {
    if (!u.alive || u.side !== side) continue;
    if (u.isDummy) { u.detectState = 'identified'; u.isConcealed = false; continue; }
    const { D, H, P } = exposureChance(u);
    let state;
    if (u.hasFired) state = 'identified';                                        // 开火必定暴露
    else if (nearestEnemyDistance(u) <= DETECT_HARD_RANGE) state = 'identified'; // 贴脸硬识别
    else if (countEnemiesWithin(u, DETECT_SURROUND_RANGE) >= DETECT_SURROUND_MIN) state = 'identified'; // 近距被多面包围
    else if (Math.random() < P) state = 'identified';
    else if (P > SUSPECT_MIN_P) state = 'suspected';                             // 有概率被看见但没掷中
    else state = 'hidden';
    // 崩溃、被压制到 III 级以上、身上着火，都藏不住
    if (u.isBroken || u.suppressionLevel.level >= 3 || u.isBurning) state = 'identified';
    u.detectState = state;
    u.isConcealed = state !== 'identified';
    u.lastSeenAt = state === 'hidden' ? null : { col: u.col, row: u.row };
    u.restConcealRounds = 0;
  }
}

// 燃烧区查询
function isInFireZone(col, row) {
  for (const z of game.fireZones) {
    if (z.expiresRound < game.round) continue;
    if (hexDistance({ col: col, row: row }, { col: z.col, row: z.row }) <= z.radius) return true;
  }
  return false;
}
// 从火场里冲出去：优先相邻的安全格；全在火里时，往"更靠近火区边缘"的方向挪
function findFireEscapeHex(u) {
  const A = offsetToAxial(u.col, u.row);
  let best = null, bestScore = -Infinity;
  for (const [dq, dr] of HEX_DIRS) {
    const nb = axialToOffset(A.q + dq, A.r + dr);
    if (nb.col < 0 || nb.col >= game.mapCols || nb.row < 0 || nb.row >= game.mapRows) continue;
    if (game.units.some(o => o.alive && o.col === nb.col && o.row === nb.row)) continue;
    if (!isTerrainPassable(nb.col, nb.row)) continue;
    let score = isInFireZone(nb.col, nb.row) ? 0 : 100;   // 能一步出火最优
    const B = offsetToAxial(nb.col, nb.row);
    for (const [dq2, dr2] of HEX_DIRS) {                   // 周围有几个安全格，越靠边越好
      const n2 = axialToOffset(B.q + dq2, B.r + dr2);
      if (n2.col < 0 || n2.col >= game.mapCols || n2.row < 0 || n2.row >= game.mapRows) continue;
      if (!isInFireZone(n2.col, n2.row)) score += 1;
    }
    for (const e of game.units) {                          // 顺带远离敌人
      if (!e.alive || e.side === u.side) continue;
      score += hexDistance({ col: nb.col, row: nb.row }, { col: e.col, row: e.row }) * 0.01;
    }
    if (score > bestScore) { bestScore = score; best = nb; }
  }
  return best;
}

// 燃烧区结算。
// 设计：火区只烧 1 回合（瞬燃），但"着火"会持续好几回合——人不是火堆。
// 着火 = 失控（isBroken）：在地上打滚、无法行动、无法还击；友军可以帮忙更快扑灭。
function processFireZones() {
  for (const u of game.units) {
    if (!u.alive) continue;
    let inZone = false;
    for (const z of game.fireZones) {
      if (z.expiresRound < game.round) continue;
      if (hexDistance({ col: u.col, row: u.row }, { col: z.col, row: z.row }) <= z.radius) { inZone = true; break; }
    }
    if (inZone) {
      const fireRes = applyBodyDamage(u, FIRE_DAMAGE_PER_ROUND, { cause: 'fire', noHead: true });
      u.suppression = Math.min(150, u.suppression + 8);
      u.burnRounds = FIRE_BURN_ROUNDS;
      exposeUnit(u, false);
      log(`<span style="color:#f97316;">🔥 ${u.name} 被火舌吞没 -${FIRE_DAMAGE_PER_ROUND}HP【${fireRes.label}】，身上着火（${FIRE_BURN_ROUNDS} 回合）</span>${fireRes.dead ? ' 阵亡！' : ''}`);
      if (fireRes.dead) continue;
      continue;   // 当回合只结算火区，着火从下一回合开始跳
    }
    if (u.burnRounds > 0) {
      const burnRes = applyBodyDamage(u, FIRE_BURN_DPS, { cause: 'fire', noHead: true });
      u.san = Math.max(0, u.san - FIRE_BURN_SAN);
      u.suppression = Math.min(150, u.suppression + FIRE_BURN_SUPPRESSION);
      u.burnRounds--;                                  // 自己打滚灭火
      // 旁边有还没倒下的战友，会顺手帮着拍
      const helped = game.units.some(o =>
        o.alive && o.side === u.side && o !== u && !o.isBroken && hexDistance({ col: u.col, row: u.row }, { col: o.col, row: o.row }) <= 1);
      if (helped && u.burnRounds > 0) u.burnRounds--;
      exposeUnit(u, false);
      log(`<span style="color:#f97316;">🔥 ${u.name} 在地上打滚 -${FIRE_BURN_DPS}HP【${burnRes.label}】 / SAN-${FIRE_BURN_SAN}${helped ? '（战友帮忙拍打）' : ''}，剩 ${u.burnRounds} 回合</span>`);
      if (burnRes.dead) continue;
      if (u.burnRounds === 0) log(`<span style="color:#94a3b8;">${u.name} 身上的火终于灭了</span>`);
    }
  }
  game.fireZones = game.fireZones.filter(z => z.expiresRound >= game.round);
}

// 友军花一个行动帮同伴扑火
function helpExtinguish(helper, target) {
  if (!helper || !target || !helper.alive || !target.alive) return false;
  if (target.burnRounds <= 0) return false;
  if (helper.isBroken || helper.hasFired) return false;
  if (hexDistance({ col: helper.col, row: helper.row }, { col: target.col, row: target.row }) > 1) return false;
  helper.hasFired = true;
  target.burnRounds = Math.max(0, target.burnRounds - FIRE_ALLY_HELP_ROUNDS);
  log(`<span style="color:#22c55e;">${helper.name} 扑上去帮 ${target.name} 灭火${target.burnRounds > 0 ? `（还剩 ${target.burnRounds} 回合）` : '——火灭了'}</span>`);
  return true;
}
function checkDMRLock() {
  for (const u of game.units) {
    if (!u.alive) continue;
    if (u.role !== 'marksman' || u.isAutoDMR) continue;
    if (u.dmrCooldown > 0) u.dmrCooldown--;
    if (!u.dmrLocked) continue;
    const effConceal = u.cnc * DMR_LOCK_CONCEAL_MULT;
    let maxDetect = 0;
    for (const e of game.units) {
      if (!e.alive || e.side === u.side) continue;
      const d = hexDistance({col:u.col,row:u.row}, {col:e.col,row:e.row});
      if (d > 12) continue;
      let distFactor;
      if (d <= 2) distFactor = 1.0;
      else if (d <= 5) distFactor = 0.75;
      else if (d <= 8) distFactor = 0.45;
      else if (d <= 12) distFactor = 0.2;
      else distFactor = 0.05;
      const dc = e.rcs * RECON_SCALE * (1 - effConceal) * distFactor;
      if (dc > maxDetect) maxDetect = dc;
    }
    if (Math.random() >= maxDetect) {
      u.dmrLocked = false;
      const sideLabel = u.side === 'blue' ? '蓝方' : '红方';
      log(`<span style="color:#22c55e;">◈ ${sideLabel} ${u.name} 已脱离锁定</span>`);
    }
  }
}

function resolvePendingStrikes(side) {
  // 仅在呼叫方下个回合开始时落地：
  // 蓝方在 endRound 末尾（红方行动完）、红方在蓝方结束回合后、AI 开始前调用。
  const landing = game.pendingStrikes.filter(s => s.landRound <= game.round && (!side || s.side === side));
  game.pendingStrikes = game.pendingStrikes.filter(s => !landing.includes(s));
  for (const s of landing) {
    log(`<span style="color:#a16207;font-weight:700;">【${s.vehicleName}】火力抵达 (${s.targetHex.col},${s.targetHex.row})</span>`);
    applyStrikeDamage(s);
    const cd = (s.payload && s.payload.cooldownOverride) || ARMOR_COOLDOWN;
    game.vehicleCooldowns[s.side][s.vehicleName] = cd;
  }
}

function applyStrikeDamage(strike) {
  const cfg = strike.payload;
  const targetHex = strike.targetHex;
  const callerSide = strike.side;
  const isPenetrating = cfg.isPenetrating === true;
  if (cfg.isMGS) {
    const coneCells = strike.coneCells || getMGSConeCells(targetHex.col, targetHex.row, callerSide);
    for (let v = 0; v < cfg.volley; v++) {
      for (const cell of coneCells) {
        const targets = game.units.filter(u => u.alive && u.side !== callerSide && u.col === cell.col && u.row === cell.row);
        for (const t of targets) {
          let dmg = cfg.dmgByRing[cell.ring];
          dmg *= 1 + (Math.random() * 2 - 1) * cfg.variance;
          const hitRes = applyBodyDamage(t, dmg, { cause: 'explosion', noHead: true });
          exposeUnit(t, false);
          let sub = `<span style="color:#fca5a5;">${t.name} 被榴霰弹覆盖 -${Math.round(dmg)}HP【${hitRes.label}】</span>`;
          if (hitRes.pneumothorax) sub += ` 🫁 创伤性气胸！`;
          if (hitRes.dead) sub += ` 阵亡！`;
          log(sub);
        }
      }
    }
    return;
  }
  if (isPenetrating) {
    const dir = getHexDirection({col: strike.callerCol || targetHex.col, row: strike.callerRow || targetHex.row}, targetHex);
    let hits = 0;
    for (let i = 0; i < cfg.shots; i++) if (Math.random() < cfg.hitChance) hits++;
    const cells = [{ col: targetHex.col, row: targetHex.row, mult: 1.0, sup: cfg.suppressionKill }];
    const A = offsetToAxial(targetHex.col, targetHex.row);
    for (let step = 1; step <= (cfg.penetrateRange || 2); step++) {
      const nb = axialToOffset(A.q + dir[0] * step, A.r + dir[1] * step);
      if (nb.col < 0 || nb.col >= game.mapCols || nb.row < 0 || nb.row >= game.mapRows) break;
      cells.push({ col: nb.col, row: nb.row, mult: cfg.penetrateDamageMult, sup: cfg.suppressionPenetrate || cfg.suppressionKill });
    }
    for (const cell of cells) {
      const targets = game.units.filter(u => u.alive && u.side !== callerSide && u.col === cell.col && u.row === cell.row);
      for (const t of targets) {
        const dmg = hits * cfg.dmgPerHit * cell.mult;
        const hitRes = applyBodyDamage(t, dmg, { cause: 'explosion', noHead: true });
        exposeUnit(t, false);
        t.suppression = Math.min(150, t.suppression + cell.sup);
        const newLv = t.suppressionLevel;
        if (newLv.level >= 3) t.san = Math.max(0, t.san - newLv.sanDrain);
        let sub = `<span style="color:#fca5a5;">${t.name} 被${cell.mult < 1 ? '贯穿' : '命中'} -${Math.round(dmg)}HP【${hitRes.label}】</span>`;
        if (hitRes.pneumothorax) sub += ` 🫁 创伤性气胸！`;
        if (hitRes.dead) sub += ` 阵亡！`;
        log(sub);
      }
    }
    return;
  }
  const blastR = cfg.blastRadius !== undefined ? cfg.blastRadius : 1;
  const shockR = cfg.shockRadius !== undefined ? cfg.shockRadius : 2;
  const killZone = [], shockZone = [];
  for (let c = 0; c < game.mapCols; c++) for (let r = 0; r < game.mapRows; r++) {
    const d = hexDistance({ col: c, row: r }, targetHex);
    if (d <= blastR) killZone.push({ col: c, row: r });
    else if (d === shockR) shockZone.push({ col: c, row: r });
  }
  const killTargets = game.units.filter(u => u.alive && u.side !== callerSide && killZone.some(h => h.col === u.col && h.row === u.row));
  const shockTargets = game.units.filter(u => u.alive && u.side !== callerSide && shockZone.some(h => h.col === u.col && h.row === u.row));
  let hits = 0;
  for (let i = 0; i < cfg.shots; i++) if (Math.random() < cfg.hitChance) hits++;
  if (killTargets.length > 0) {
    for (const t of killTargets) {
      t.suppression = Math.min(150, t.suppression + cfg.suppressionKill);
      exposeUnit(t, false);
      const newLv = t.suppressionLevel;
      if (newLv.level >= 3) t.san = Math.max(0, t.san - newLv.sanDrain);
    }
    const totalDmg = hits * cfg.dmgPerHit;
    const dmgPerTarget = totalDmg / killTargets.length;
    for (const t of killTargets) {
      const hitRes = applyBodyDamage(t, dmgPerTarget, { cause: 'explosion', noHead: true });
      if (hitRes && hitRes.pneumothorax) log(`<span style="color:#fca5a5;">🫁 ${t.name} 创伤性气胸！</span>`);
      if (hitRes && hitRes.dead) log(`<span style="color:#fca5a5;">${t.name} 阵亡！</span>`);
    }
    log(`<span style="color:#a16207;">▢ 命中区：火力覆盖，区域内敌人受创</span>`);
  } else {
    log(`<span style="color:#a16207;">▢ 命中区：无敌人，火力落空</span>`);
  }
  if (shockTargets.length > 0) {
    for (const t of shockTargets) {
      const blocked = isExplosionBlocked(targetHex, t);
      let supMult = blocked ? 0.7 : 1.0;
      t.suppression = Math.min(150, t.suppression + cfg.suppressionShock * supMult);
      exposeUnit(t, false);
      if (cfg.applyShock) { t.shockRounds = 2; t.shockLevel = 1; t.san = Math.max(0, t.san - 5); }
      const newLv = t.suppressionLevel;
      if (newLv.level >= 3) t.san = Math.max(0, t.san - newLv.sanDrain);
    }
    log(`<span style="color:#fca5a5;">▢ ${cfg.applyShock ? '弹震区' : '贯穿区'}：${shockTargets.map(t => t.name).join('、')}</span>`);
  }
  checkVictory();
}

function tickVehicleCooldowns() {
  for (const side of ['blue', 'red']) {
    for (const v in game.vehicleCooldowns[side]) {
      if (game.vehicleCooldowns[side][v] > 0) game.vehicleCooldowns[side][v]--;
    }
  }
}

function checkBroken() {
  for (const u of game.units) {
    if (!u.alive) continue;
    if (game.isTutorial && u.side === 'blue' && !game.tutorialAllowBroken) { u.isBroken = false; continue; }
    const wasBroken = u.isBroken;
    const ratio = u.san / u.sanMax;
    u.isBroken = ratio < BROKEN_THRESHOLD || u.isBurning;   // 身上着火 = 失控，无法还击
    if (u.isBroken && !wasBroken) {
      log(`<span style="color:#dc2626;font-weight:700;">${u.name}：陷入崩溃！</span>`);
      u.isConcealed = false;
    }
  }
}

function processBrokenTurn(side) {
  for (const u of game.units) {
    if (!u.alive || u.side !== side || !u.isBroken) continue;
    if (u.hasMoved && u.hasFired) continue;
    if (u.burnRounds > 0) {          // 着火的人只顾打滚，不会溃逃也不会僵住
      u.hasMoved = true; u.hasFired = true;
      log(`<span style="color:#f97316;">🔥 ${u.name} 只顾在地上打滚扑火，无法行动</span>`);
      continue;
    }
    const roll = Math.random();
    if (roll < 0.5) {
      const enemies = game.units.filter(e => e.alive && e.side !== u.side);
      if (enemies.length === 0) continue;
      let nearest = enemies[0], bestD = hexDistance({col:u.col,row:u.row}, {col:enemies[0].col,row:enemies[0].row});
      for (const e of enemies) {
        const d = hexDistance({col:u.col,row:u.row}, {col:e.col,row:e.row});
        if (d < bestD) { bestD = d; nearest = e; }
      }
      const awayGoal = { col: Math.max(0, Math.min(game.mapCols-1, u.col + Math.sign(u.col - nearest.col))), row: Math.max(0, Math.min(game.mapRows-1, u.row + Math.sign(u.row - nearest.row))) };
      let fled = false;
      for (let step = 0; step < 2; step++) {
        const st = findBestAdjacentStep(u, awayGoal);
        if (st) { u.col = st.col; u.row = st.row; fled = true; }
      }
      if (fled) onUnitMoved(u);
      u.hasMoved = true; u.hasFired = true; exposeUnit(u, false);
      log(`<span style="color:#dc2626;">${u.name} 溃逃</span>`);
    } else {
      u.hasMoved = true; u.hasFired = true;
      log(`<span style="color:#dc2626;">${u.name} 僵住</span>`);
    }
  }
}

function isCommandNCO(u) {
  if (!u || !u.alive) return false;
  const commandRole = u.role === 'leader' || u.role === 'deputy';
  return commandRole && (u.rankGrade || getRankGrade(u.rank)) >= 3;
}

function recoverBrokenUnits() {
  for (const u of game.units) {
    if (!u.alive || !u.isBroken) continue;
    if (u.isBurning) continue;   // 火没灭就不算恢复
    const friends = game.units.filter(o => o.alive && o.side === u.side && o !== u && hexDistance({col:u.col,row:u.row}, {col:o.col,row:o.row}) <= BROKEN_RECOVER_FRIEND);
    if (friends.length === 0) continue;
    const hasMedic = friends.some(o => o.role === 'medic');
    const hasCommand = friends.some(o => isCommandNCO(o));
    if (hasMedic || hasCommand) { u.san = Math.max(u.san, u.sanMax * BROKEN_THRESHOLD + 1); u.isBroken = false; }
    else u.san = Math.min(u.sanMax, u.san + 2);
  }
  for (const u of game.units) {
    if (!u.alive || u.isBroken) continue;
    const hasCommand = game.units.some(o => o.alive && o.side === u.side && o !== u && isCommandNCO(o) && hexDistance({col:u.col,row:u.row}, {col:o.col,row:o.row}) <= BROKEN_RECOVER_FRIEND);
    const hasMedic = game.units.some(o => o.alive && o.side === u.side && o !== u && o.role === 'medic' && hexDistance({col:u.col,row:u.row}, {col:o.col,row:o.row}) <= BROKEN_RECOVER_FRIEND);
    if (hasCommand || hasMedic) u.san = Math.min(u.sanMax, u.san + BROKEN_RECOVER_MEDIC);
  }
}

function markTarget(observer, targetUnit) {
  if (!observer.alive || !observer.isObserver) return false;
  if (observer.markCharges <= 0) return false;
  if (observer.hasFired) return false;
  if (observer.shockRounds > 0) return false;
  if (!targetUnit || !targetUnit.alive) return false;
  if (targetUnit.side === observer.side) return false;
  if (targetUnit.isConcealed && !targetUnit.isDummy) return false;
  const d = hexDistance({col:observer.col,row:observer.row}, {col:targetUnit.col,row:targetUnit.row});
  if (d > MARK_RANGE) return false;
  observer.markCharges--; observer.hasFired = true; exposeUnit(observer);
  game.marks.push({ col: targetUnit.col, row: targetUnit.row, side: observer.side, expiresRound: game.round + MARK_DURATION, targetName: targetUnit.name });
  const sideLabel = observer.side === 'blue' ? '蓝方' : '红方';
  log(`<span style="color:#0891b2;">◎ 【标记】</span>${sideLabel} ${observer.name} 标记了 ${targetUnit.name} 所在区域`);
  return true;
}
function isInAnyMark(col, row, side) {
  for (const m of game.marks) {
    if (m.side !== side) continue;
    if (m.expiresRound < game.round) continue;
    const d = hexDistance({col,row}, {col:m.col,row:m.row});
    if (d <= 1) return m;
  }
  return null;
}

function buildMedicTemplate(squad, side) {
  if (!squad) return MEDIC_TEMPLATES[side];
  const candidates = squad.units.filter(u => {
    if (u.isRocket || u.isMG) return false;
    if (u.role !== 'rifle' && u.role !== 'deputy' && u.role !== 'leader') return false;
    if ((u.magSize || 30) < 20) return false;
    return true;
  });
  const base =
    candidates.find(u => u.role === 'rifle') ||
    candidates.find(u => u.role === 'deputy') ||
    candidates.find(u => u.role === 'leader') ||
    squad.units[0];
  const magSize = base.magSize || 30;
  const spareAmmo = (base.spareMags || 0) * magSize;
  const newSpareMags = Math.floor(Math.max(0, spareAmmo - 60) / magSize);
  return {
    name: side === 'blue' ? '卫生员' : '医护兵',
    rank: side === 'blue' ? '下士' : '专业军士 E-4',
    role: 'medic',
    weapon: base.weapon, weaponClass: base.weaponClass,
    ammo: base.ammo, ammoBallistics: base.ammoBallistics,
    accuracy: base.accuracy || 0.55,
    moveRange: base.moveRange || 3,
    magSize: magSize, spareMags: newSpareMags,
    medSupplies: 5, damage: base.damage || 28, grenades: 2,
    shotCostNormal: base.shotCostNormal, shotCostSuppress: base.shotCostSuppress
  };
}

function findSpawnHex(side) {
  const edgeCols = side === 'blue' ? [0, 1, 2] : [game.mapCols-1, game.mapCols-2, game.mapCols-3];
  // 优先选非道路的可通行格；实在没有才退到道路格。深水永远不能作为增援出生点
  for (const avoidRoad of [true, false]) {
    for (const c of edgeCols) for (let r = 0; r < game.mapRows; r++) {
      if (game.units.some(u => u.alive && u.col === c && u.row === r)) continue;
      if (!isTerrainPassable(c, r)) continue;
      if (avoidRoad && terrainAt(c, r) === TERRAIN_ROAD) continue;
      return { col: c, row: r };
    }
  }
  for (let c = 0; c < game.mapCols; c++) for (let r = 0; r < game.mapRows; r++) {
    if (!game.units.some(u => u.alive && u.col === c && u.row === r) && isTerrainPassable(c, r)) return { col: c, row: r };
  }
  return { col: side === 'blue' ? 0 : game.mapCols - 1, row: 10 };
}
function spawnMedic(side) {
  const squad = side === 'blue' ? game.playerSquad : game.aiSquad;
  const data = buildMedicTemplate(squad, side);
  const pos = findSpawnHex(side);
  game.units.push(new Unit(data.name, side, pos.col, pos.row, { ...data, isReinforcement: true }));
  log(`<span style="color:#22c55e;">【${side === 'blue' ? '蓝方' : '红方'}】${data.name} 已抵达战场！</span>`);
}
function checkMedicCall(side) {
  if (game.isTutorial) return;
  const call = game.medicCall[side];
  if (call.done) return;
  if (call.pending) {
    call.turnsLeft--;
    if (call.turnsLeft <= 0) { spawnMedic(side); call.pending = false; call.done = true; }
    return;
  }
  const hasCritical = game.units.some(u => u.alive && u.side === side && u.role !== 'medic' &&
    (u.hasBleeding || u.pneumothorax || u.vitality < 0.65));
  if (hasCritical) { call.pending = true; call.turnsLeft = 1; }
}
function removeExhaustedMedics() {
  game.units = game.units.filter(u => {
    if (u.alive && u.role === 'medic' && u.medSupplies <= 0) {
      if (game.selected === u) { game.selected = null; game.highlights = []; game.pendingAction = null; }
      return false;
    }
    return true;
  });
}

function getPairBonus(unit) {
  if (!unit || !unit.alive) return 0;
  if (unit.role === 'mg' && unit.mgSpec > 0) {
    const assist = game.units.find(o => o.alive && o.side === unit.side && o.role === 'assist' && o.team === 'mg' && hexDistance({col:unit.col, row:unit.row}, {col:o.col, row:o.row}) <= 1);
    return assist ? 0.10 : 0;
  }
  if (unit.role === 'assist' && unit.team === 'mg') {
    const mg = game.units.find(o => o.alive && o.side === unit.side && o.role === 'mg' && hexDistance({col:unit.col, row:unit.row}, {col:o.col, row:o.row}) <= 1);
    return mg ? 0.10 : 0;
  }
  return 0;
}
function getCrewPenalty(unit) {
  if (!unit || !unit.alive) return 0;
  if (unit.crewRequired <= 1) return 0;
  if (unit.isCrewed) return 0;
  return -0.30;
}
function findNearestCover(from) {
  let best = null, bestD = Infinity;
  for (let c = 0; c < game.mapCols; c++) for (let r = 0; r < game.mapRows; r++) {
    let hasAny = false;
    for (let i = 0; i < 6; i++) if (hasWallAt(c, r, i)) { hasAny = true; break; }
    if (!hasAny && terrainDefAt(c, r).coverMult < 1) hasAny = true;
    if (!hasAny) continue;
    const d = hexDistance({col:from.col, row:from.row}, {col:c, row:r});
    if (d < bestD) {
      const occ = game.units.some(o => o.alive && o.col === c && o.row === r);
      if (!occ || (c === from.col && r === from.row)) { bestD = d; best = { col: c, row: r }; }
    }
  }
  return best;
}
function findBestAdjacentStep(u, goal) {
  const A = offsetToAxial(u.col, u.row);
  let best = null;
  let bestD = hexDistance({ col: u.col, row: u.row }, goal);
  let fallback = null, fallbackD = bestD;
  for (const [dq, dr] of HEX_DIRS) {
    const nb = axialToOffset(A.q + dq, A.r + dr);
    if (nb.col < 0 || nb.col >= game.mapCols || nb.row < 0 || nb.row >= game.mapRows) continue;
    if (game.units.some(o => o.alive && o.col === nb.col && o.row === nb.row)) continue;
    if (!isTerrainPassable(nb.col, nb.row)) continue;   // 深水不可通行
    const d = hexDistance({ col: nb.col, row: nb.row }, goal);
    if (isInFireZone(nb.col, nb.row)) {           // 宁可绕路，也别踩进火里
      if (d < fallbackD) { fallbackD = d; fallback = nb; }
      continue;
    }
    if (d < bestD) { bestD = d; best = nb; }
  }
  return best || fallback;
}
function predictTargetHex(targetUnit) {
  if (!targetUnit || !targetUnit.moveHistory || targetUnit.moveHistory.length < 2) return { col: targetUnit.col, row: targetUnit.row };
  const prev = targetUnit.moveHistory[0];
  const cur = targetUnit.moveHistory[1];
  const dx = cur.col - prev.col;
  const dy = cur.row - prev.row;
  if (dx === 0 && dy === 0) return { col: targetUnit.col, row: targetUnit.row };
  const px = targetUnit.col + dx;
  const py = targetUnit.row + dy;
  return { col: Math.max(0, Math.min(game.mapCols-1, px)), row: Math.max(0, Math.min(game.mapRows-1, py)) };
}
function aiBlindFireAtSniper(u) {
  if (!u.alive || !u.canFire || u.hasFired || u.isOutOfAmmo) return false;
  if (!game.sniperDetected.red) return false;
  if (game.round <= u.interruptedUntilRound) return false;
  const sniper = game.sniperInfo.red;
  if (sniper.col === null || sniper.row === null) return false;
  const d = hexDistance({col:u.col, row:u.row}, {col:sniper.col, row:sniper.row});
  if (d > BLIND_FIRE_RANGE) return false;
  const cost = u.isMG ? 5 : 3;
  if (u.magAmmo < cost) { if (u.spareMags > 0) { u.spareMags--; u.magAmmo = u.magSize; } else return false; }
  u.magAmmo -= cost; u.hasFired = true; exposeUnit(u);
  const hit = Math.random() < 0.05;
  if (hit) {
    const sniperUnit = game.units.find(o => o.alive && o.side === 'blue' && o.role === 'marksman' && o.col === sniper.col && o.row === sniper.row);
    if (sniperUnit) {
      let dmg = u.damage * 0.5;
      if (u.attackMultiplier) dmg *= u.attackMultiplier.dmg;
      const blindRes = applyBodyDamage(sniperUnit, dmg, { cause: 'bullet', ballistics: u.ammoBallistics });
      exposeUnit(sniperUnit, false);
      if (blindRes && blindRes.dead) log(`<span style="color:#f87171;">盲射击毙狙击手！</span>`);
    }
  }
  return true;
}

// ============ 七部位受伤 / 流血 / 止血 ============
function bodyPartLabel(part) { return BODY_PART_LABEL[part] || part; }
function rollBodyPart(noHead) {
  let total = 0;
  for (const p of BODY_PARTS) if (!(noHead && p === 'head')) total += BODY_HIT_WEIGHTS[p];
  let r = Math.random() * total;
  for (const p of BODY_PARTS) {
    if (noHead && p === 'head') continue;
    r -= BODY_HIT_WEIGHTS[p];
    if (r < 0) return p;
  }
  return noHead ? 'thorax' : 'head';
}
function isPistolBallistic(ballistics) {
  const s = String(ballistics || '').toLowerCase();
  return BODY_PISTOL_BALLISTICS.some(x => s === x.toLowerCase());
}
function cancelHemostasis(u, reason) {
  if (!u || u.hemostasis <= 0) return false;
  u.hemostasis = 0; u.hemostasisAnchor = null;
  log(`<span style="color:#f87171;">【止血中断】</span>${u.name}${reason || '在止血完成前移动，伤口崩开，继续流血'}`);
  return true;
}
function beginHemostasis(u) {
  if (!u || !u.alive || !u.hasBleeding || u.hemostasis > 0) return false;
  u.hemostasis = 1;
  u.hemostasisAnchor = { col: u.col, row: u.row };
  return true;
}
function onUnitMoved(u) {
  if (!u || !u.alive || u.hemostasis <= 0) return false;
  return cancelHemostasis(u);
}
function pneumothoraxChance(target) {
  const loss = 1 - Math.max(0, target.bodyHP.thorax) / target.bodyMax.thorax;
  return Math.min(PNEUMOTHORAX_MAX_CHANCE,
    PNEUMOTHORAX_BASE_CHANCE + PNEUMOTHORAX_LOSS_CHANCE * Math.max(0, loss));
}
function applyBodyDamage(target, amount, opts = {}) {
  if (!target || !target.alive || amount <= 0) return null;
  const cause = opts.cause || 'bullet';
  const part = opts.part || rollBodyPart(!!opts.noHead);
  const before = target.bodyHP[part];
  let applied = amount;
  let headshot = false;
  // 步枪弹及以上口径直击头部：直接击毙。手枪弹按普通部位伤害计算，有机会存活。
  if (part === 'head' && cause === 'bullet' && !opts.noHead && !isPistolBallistic(opts.ballistics)) {
    applied = Math.max(applied, before);
    headshot = true;
  }
  const primary = Math.min(applied, before);
  if (primary > 0) {
    target.bodyHP[part] = Math.max(0, before - primary);
    target.bodyBleeding[part] = true;
    if (target.hemostasis > 0 && !opts.keepHemostasis) cancelHemostasis(target, '再次中弹，止血中断');
  }
  const result = {
    part, label: bodyPartLabel(part), applied, primary, before,
    after: target.bodyHP[part], headshot, pneumothorax: false,
    overflow: null, dead: false
  };
  if (part === 'thorax' && primary > 0 && !target.pneumothorax &&
      opts.triggerPneumothorax !== false && cause !== 'bleed' && cause !== 'pneumothorax') {
    const chance = pneumothoraxChance(target);
    if (Math.random() < chance) {
      target.pneumothorax = true;
      result.pneumothorax = true;
    }
  }
  // 四肢已被打空时，后续伤害溢出到对应的躯干部位。
  const overflowParent = BODY_OVERFLOW_PARENT[part];
  if (overflowParent && target.alive) {
    const excess = applied - primary;
    if (excess > 0.001) {
      result.overflow = applyBodyDamage(target, excess, { ...opts, part: overflowParent });
    }
  }
  if (target.isDeadByWounds && target.alive) {
    if (game.isTutorial && target.side === 'blue') {
      // 教程沿用“己方不会真正死亡”的规则
      for (const p of BODY_PARTS) if (target.bodyHP[p] < 1) target.bodyHP[p] = 1;
    } else {
      onUnitDeath(target);
    }
  }
  result.after = target.bodyHP[part];
  result.dead = !target.alive;
  return result;
}
function tickBodyWounds() {
  for (const u of game.units) {
    if (!u.alive) continue;
    const bleeding = u.bleedingBodyParts;
    for (const p of bleeding) {
      if (!u.alive) break;
      const res = applyBodyDamage(u, BODY_BLEED_PER_ROUND[p], {
        part: p, cause: 'bleed', triggerPneumothorax: false, keepHemostasis: true
      });
      if (!res) continue;
      log(`<span style="color:#f87171;">🩸 ${u.name} ${res.label}流血 -${Math.round(res.primary)}HP</span>${res.dead ? ' 阵亡！' : ''}`);
    }
    if (!u.alive) continue;
    if (u.pneumothorax) {
      const res = applyBodyDamage(u, PNEUMOTHORAX_DAMAGE, {
        part: 'thorax', cause: 'pneumothorax', triggerPneumothorax: false, keepHemostasis: true
      });
      if (res) log(`<span style="color:#f87171;">🫁 ${u.name} 气胸恶化，胸部 -${Math.round(res.primary)}HP</span>${res.dead ? ' 阵亡！' : ''}`);
    }
    if (!u.alive) continue;
    // 止血中：静止满一回合才完成；期间移动/再次中弹都会中断。
    if (u.hemostasis > 0) {
      if (u.hemostasisAnchor && (u.hemostasisAnchor.col !== u.col || u.hemostasisAnchor.row !== u.row)) {
        cancelHemostasis(u);
      } else {
        u.hemostasis = 0; u.hemostasisAnchor = null;
        for (const p of BODY_PARTS) u.bodyBleeding[p] = false;
        log(`<span style="color:#22c55e;">【止血完成】</span>${u.name} 已停止流血`);
      }
    }
    // 没有医护兵时，单兵急救包会在回合末自动开始止血，但仍要静止一回合。
    if (u.alive && u.hasBleeding && u.hemostasis <= 0 && u.firstAidKit > 0) {
      u.firstAidKit--;
      beginHemostasis(u);
      log(`<span style="color:#22c55e;">【止血中】</span>${u.name} 使用单兵急救包；需保持不动到回合结束`);
    }
  }
}

function onUnitDeath(u) {
  if (!u.alive) return;
  if (game.isTutorial && u.side === 'blue') {
    for (const p of BODY_PARTS) if (u.bodyHP[p] < 1) u.bodyHP[p] = 1;
    return;
  }
  // 若已接管重武器但手里切回了原枪，阵亡时仍应掉落那把重武器（用它自己的弹药/属性）。
  const dropSrc = (u.loadoutTaken && !u.usingTakenWeapon) ? u.loadoutTaken : u;
  if (dropSrc.isQJY88Operator || dropSrc.weapon === 'QJY-88') {
    game.droppedWeapons.push({
      col: u.col, row: u.row, side: u.side, available: true,
      weapon: dropSrc.weapon, weaponClass: dropSrc.weaponClass, ammoType: dropSrc.ammoType,
      damage: dropSrc.damage, magSize: dropSrc.magSize, magAmmo: dropSrc.magAmmo, spareMags: dropSrc.spareMags,
      ammoBallistics: dropSrc.ammoBallistics,
      isMG: true, mgSpec: dropSrc.mgSpec, mgBase: dropSrc.mgBase,
      shotCostNormal: dropSrc.shotCostNormal, shotCostSuppress: dropSrc.shotCostSuppress,
      crewRequired: dropSrc.crewRequired, operatorRole: dropSrc.role,
      type: 'qjy88'
    });
    log(`<span style="color:#f59e0b;font-weight:700;">▢ ${u.name} 阵亡，${dropSrc.weapon} 留在原地</span>`);
  } else if (dropSrc.isMG && dropSrc.magSize >= 50) {
    game.droppedWeapons.push({
      col: u.col, row: u.row, side: u.side, available: true,
      weapon: dropSrc.weapon, weaponClass: dropSrc.weaponClass, ammoType: dropSrc.ammoType,
      damage: dropSrc.damage, magSize: dropSrc.magSize, magAmmo: dropSrc.magAmmo, spareMags: dropSrc.spareMags,
      ammoBallistics: dropSrc.ammoBallistics,
      isMG: true, mgSpec: dropSrc.mgSpec, mgBase: dropSrc.mgBase,
      shotCostNormal: dropSrc.shotCostNormal, shotCostSuppress: dropSrc.shotCostSuppress,
      crewRequired: dropSrc.crewRequired, operatorRole: dropSrc.role,
      type: 'mg'
    });
    log(`<span style="color:#f59e0b;font-weight:700;">▢ ${u.name} 阵亡，${dropSrc.weapon} 留在原地</span>`);
  } else if (dropSrc.isRocket) {
    game.droppedWeapons.push({
      col: u.col, row: u.row, side: u.side, available: true,
      weapon: dropSrc.weapon, weaponClass: dropSrc.weaponClass, ammoType: dropSrc.ammoType,
      damage: dropSrc.damage, magSize: dropSrc.magSize, magAmmo: dropSrc.magAmmo, spareMags: dropSrc.spareMags,
      ammoBallistics: dropSrc.ammoBallistics,
      isRocket: true, rocketAmmo: dropSrc.rocketAmmo,
      currentRocketType: dropSrc.currentRocketType,
      rocketPool: dropSrc.rocketPool ? JSON.parse(JSON.stringify(dropSrc.rocketPool)) : null,
      operatorRole: dropSrc.role,
      type: 'rocket'
    });
    log(`<span style="color:#f59e0b;font-weight:700;">▢ ${u.name} 阵亡，${dropSrc.weapon} 留在原地</span>`);
  }
  u.alive = false;
  for (const p of BODY_PARTS) u.bodyHP[p] = 0;
  u.hasMoved = true; u.hasFired = true;
  u.suppression = 0; u.fireMode = 'normal';
  if (game.selected === u) { game.selected = null; game.highlights = []; game.pendingAction = null; game.throwMode = false; game.callArmorMode = false; game.groundFireMode = false; game.markMode = false; }
}

function canOperatePlatform(unit, platform) {
  if (!unit || !platform || !unit.alive || !platform.available) return false;
  if (unit.side !== platform.side) return false;
  if (unit.isBroken || unit.isOperatingHeavy) return false;
  const d = hexDistance({col:unit.col,row:unit.row}, {col:platform.col,row:platform.row});
  if (d > 1) return false;
  if (platform.type === 'qjy88' || platform.type === 'mg') {
    return unit.team === 'mg' && (unit.role === 'assist' || unit.role === 'ammo');
  }
  if (platform.type === 'rocket') {
    return unit.team === 'rpg' && (unit.role === 'assist' || unit.role === 'ammo');
  }
  return false;
}
function canTakeOverPlatform(unit, platform) {
  if (!canOperatePlatform(unit, platform)) return false;
  if (unit.hasFired) return false;   // 已经开过火就不能再接管；可以先移动到相邻格再接管
  return true;
}
// 接管武器后有两个主武器配置：原配武器 + 接管武器。当前使用的配置被镜像到
// unit 的主武器字段上，切换时先把动态值（弹匣、冷却等）写回旧配置，再载入另一份。
const PRIMARY_LOADOUT_FIELDS = [
  'weapon', 'weaponClass', 'ammoType', 'damage', 'ammoBallistics',
  'magSize', 'magAmmo', 'spareMags', 'role', 'isMG', 'mgSpec', 'mgBase',
  'shotCostNormal', 'shotCostSuppress', 'crewRequired', 'isQJY88Operator',
  'isOperatingQJY88', 'isRocket', 'rocketAmmo', 'currentRocketType',
  'rocketPool', 'rpgCooldown', 'reloadingRocketType'
];
function cloneRocketPool(pool) { return pool ? JSON.parse(JSON.stringify(pool)) : pool; }
function capturePrimaryLoadout(u) {
  const out = {};
  for (const k of PRIMARY_LOADOUT_FIELDS) out[k] = k === 'rocketPool' ? cloneRocketPool(u[k]) : u[k];
  return out;
}
function applyPrimaryLoadout(u, loadout) {
  for (const k of PRIMARY_LOADOUT_FIELDS) u[k] = k === 'rocketPool' ? cloneRocketPool(loadout[k]) : loadout[k];
}
function makeTakenLoadout(platform) {
  const isQJY = platform.type === 'qjy88';
  return {
    weapon: platform.weapon, weaponClass: platform.weaponClass,
    ammoType: platform.ammoType, damage: platform.damage,
    ammoBallistics: platform.ammoBallistics,
    magSize: platform.magSize, magAmmo: platform.magAmmo, spareMags: platform.spareMags,
    role: platform.operatorRole || (platform.isMG ? 'mg' : 'rifle'),
    isMG: !!platform.isMG, mgSpec: platform.mgSpec || 0, mgBase: platform.mgBase !== undefined ? platform.mgBase : 5,
    shotCostNormal: platform.shotCostNormal !== undefined ? platform.shotCostNormal : (platform.isMG ? 5 : 3),
    shotCostSuppress: platform.shotCostSuppress !== undefined ? platform.shotCostSuppress : (platform.isMG ? 10 : 6),
    crewRequired: isQJY ? (platform.crewRequired || 2) : 1,
    isQJY88Operator: isQJY, isOperatingQJY88: isQJY,
    isRocket: !!platform.isRocket, rocketAmmo: platform.rocketAmmo || 0,
    currentRocketType: platform.currentRocketType || null,
    rocketPool: cloneRocketPool(platform.rocketPool), rpgCooldown: platform.isRocket ? 4 : 0,
    reloadingRocketType: null
  };
}
function switchPrimaryLoadout(unit) {
  if (!unit || !unit.alive || !unit.loadoutTaken || !unit.loadoutOriginal) return false;
  if (unit.usingTakenWeapon) {
    unit.loadoutTaken = capturePrimaryLoadout(unit);
    applyPrimaryLoadout(unit, unit.loadoutOriginal);
    unit.usingTakenWeapon = false;
  } else {
    unit.loadoutOriginal = capturePrimaryLoadout(unit);
    applyPrimaryLoadout(unit, unit.loadoutTaken);
    unit.usingTakenWeapon = true;
  }
  unit.currentWeapon = 'primary';
  log(`<span style="color:#38bdf8;">↔ ${unit.name} 切换主武器：${unit.weapon}</span>`);
  return true;
}
function takeOverPlatform(unit, platform) {
  if (!canTakeOverPlatform(unit, platform)) return false;
  if (!unit.loadoutOriginal) unit.loadoutOriginal = capturePrimaryLoadout(unit);
  unit.loadoutTaken = makeTakenLoadout(platform);
  applyPrimaryLoadout(unit, unit.loadoutTaken);
  unit.usingTakenWeapon = true;
  unit.currentWeapon = 'primary';
  unit.isOperatingHeavy = true;
  unit.hasMoved = true; unit.hasFired = true;
  platform.available = false; exposeUnit(unit);
  log(`<span style="color:#f59e0b;font-weight:700;">▢ ${unit.name} 接管 ${platform.weapon}（原武器保留）</span>`);
  return true;
}

function onSniperKill(targetSide, sniperUnit) {
  if (targetSide === 'blue') game.sniperInfo.blue = { col: sniperUnit.col, row: sniperUnit.row };
  else game.sniperInfo.red = { col: sniperUnit.col, row: sniperUnit.row };
  if (game.sniperDetected[targetSide]) return;
  game.sniperDetected[targetSide] = true;
  if (targetSide === 'blue') log(`<span style="color:#f87171;font-weight:700;">⚠ 发现敌人狙击手！</span>`);
  else log(`<span style="color:#fbbf24;">红方已察觉我方狙击手</span>`);
}

function endGame(winner, reason) {
  log(`=== ${winner}！${reason} ===`);
  game.over = true; game.busy = true;
  game.selected = null; game.highlights = [];
  document.getElementById('endTurn').disabled = true;
}
function calcAttrition(side) {
  const initial = game.initialCounts[side];
  if (initial === 0) return 0;
  const alive = game.units.filter(u => u.alive && u.side === side && u.role !== 'medic').length;
  return (initial - alive) / initial;
}
function isSideExhausted(side) {
  const alive = game.units.filter(u => u.alive && u.side === side && u.role !== 'medic');
  if (alive.length === 0) return false;
  return alive.every(u => u.isOutOfAmmo);
}
function checkVictory() {
  if (game.over) return true;
  if (game.isTutorial) { checkTutorialVictory(); return game.over; }
  const blues = game.units.filter(u => u.alive && u.side === 'blue' && u.role !== 'medic');
  const reds = game.units.filter(u => u.alive && u.side === 'red' && u.role !== 'medic');
  if (reds.length === 0 && blues.length > 0) { endGame('蓝方获胜', '红方全灭'); return true; }
  if (blues.length === 0 && reds.length > 0) { endGame('红方获胜', '蓝方全灭'); return true; }
  if (blues.length === 0 && reds.length === 0) { endGame('平局', '双方全灭'); return true; }
  const blueExhausted = isSideExhausted('blue');
  const redExhausted = isSideExhausted('red');
  if (blueExhausted || redExhausted) {
    const blueRate = calcAttrition('blue');
    const redRate = calcAttrition('red');
    if (blueRate > redRate) endGame('红方获胜', '蓝方被击溃');
    else if (redRate > blueRate) endGame('蓝方获胜', '红方被击溃');
    else endGame('平局', '双方阵亡率相同');
    return true;
  }
  return false;
}
function checkTutorialVictory() {
  if (game.tutorialVictoryAchieved) return;
  if (!game.tutorialChapterId) return;
  let achieved = false;
  let msg = '你已完成本课目标。';
  const blues = game.units.filter(u => u.alive && u.side === 'blue');
  const reds = game.units.filter(u => u.alive && u.side === 'red');
  switch (game.tutorialVictory) {
    case 'eliminateAll': achieved = reds.length === 0; break;
    case 'suppressLevel3': achieved = reds.some(r => r.suppressionLevel.level >= 3); msg = '成功压制敌人到 III 级。'; break;
    case 'grenadeKill': achieved = reds.length < game._tutInitRedCount; msg = '已成功用投掷物击杀敌人。'; break;
    case 'crashAndRecover': achieved = game._tutSawBroken && blues.some(b => !b.isBroken && b.san > b.sanMax * BROKEN_THRESHOLD); msg = '崩溃单位已恢复。'; break;
    case 'snipeKill': achieved = reds.length < game._tutInitRedCount; msg = '狙击击杀成功。'; break;
    case 'armorHit2': achieved = game._tutArmorHits >= 2 || reds.some(r => r.isWounded || !r.alive); msg = '载具支援命中目标。'; break;
    case 'stealthKill': achieved = reds.length < game._tutInitRedCount; msg = '隐蔽击杀成功。'; break;
    case 'destroyWallKill': achieved = reds.length === 0; msg = '矮墙已被摧毁，敌人已消灭。'; break;
    case 'mgKill2': achieved = (game._tutInitRedCount - reds.length) >= 2; msg = '机枪协作击杀 2 人完成。'; break;
    case 'penetrateHit2': achieved = game._tutPenetrateHits >= 2; msg = '贯穿命中 2 人完成。'; break;
    case 'snipeAndSurvive': achieved = game._tutSnipeKillDone && game.round >= game._tutSnipeKillRound + 2; msg = '狙击击杀并存活 2 回合完成。'; break;
  }
  if (achieved) {
    game.tutorialVictoryAchieved = true;
    document.getElementById('victoryMsg').textContent = msg;
    document.getElementById('victoryModal').classList.remove('hidden');
  }
}

function tryResupply(mg) {
  if (!mg.alive || !mg.isMG || !mg.isOutOfAmmo) return false;
  const handlers = game.units.filter(u => u.alive && u.side === mg.side && u.role === 'ammo' && u.team === 'mg' && u.supplyBoxes > 0 && !u.isOperatingQJY88);
  for (const h of handlers) {
    const d = hexDistance({ col: mg.col, row: mg.row }, { col: h.col, row: h.row });
    if (d <= h.supplyRange) {
      h.supplyBoxes--; mg.spareMags += 1; mg.magAmmo = mg.magSize;
      log(`<span style="color:#22c55e;">${h.name} 为 ${mg.name} 补充弹药</span>`);
      return true;
    }
  }
  return false;
}

function canTreat(medic, target) {
  if (!medic.alive || medic.role !== 'medic' || medic.medSupplies <= 0) return false;
  if (!target.alive || target.side !== medic.side || target === medic) return false;
  if (!target.isWounded && !target.hasBleeding && !target.pneumothorax) return false;
  return hexDistance({ col: medic.col, row: medic.row }, { col: target.col, row: target.row }) <= medic.medRange;
}
function performTreat(medic, target) {
  if (!medic.alive || !target.alive) return false;
  let msg = `${medic.name} 治疗 ${target.name}：`;
  let did = false;
  if (target.pneumothorax) {
    target.pneumothorax = false;
    msg += `胸腔减压，解除气胸`;
    did = true;
  }
  if (target.hasBleeding && target.hemostasis <= 0 && beginHemostasis(target)) {
    msg += did ? `；并开始止血（需静止一回合）` : `开始止血（需静止一回合）`;
    did = true;
  }
  if (!did) {
    // 止血完成/正在止血时，仍可包扎残余部位伤（如下腹）：取伤得最重的部位恢复少量生命值。
    let worst = null;
    for (const p of BODY_PARTS) {
      if (target.bodyHP[p] >= target.bodyMax[p] - 1e-9) continue;
      if (!worst || target.bodyHP[p] / target.bodyMax[p] < target.bodyHP[worst] / target.bodyMax[worst]) worst = p;
    }
    if (worst) {
      const before = target.bodyHP[worst];
      target.bodyHP[worst] = Math.min(target.bodyMax[worst], before + BODY_TREAT_HEAL);
      msg += `包扎${bodyPartLabel(worst)}，生命值 ${Math.round(before)} → ${Math.round(target.bodyHP[worst])}`;
      did = true;
    }
  }
  if (!did) return false;
  medic.medSupplies = Math.max(0, medic.medSupplies - 1);
  medic.hasTreated = true; medic.hasFired = true;
  log(`<span style="color:#22c55e;">${msg}</span>`);
  return true;
}

function log(msg) {
  game.log.push(`[R${game.round}] ${msg}`);
  if (game.log.length > 150) game.log.shift();
  document.getElementById('logContent').innerHTML = game.log.slice().reverse().map(m => `<div>${m}</div>`).join('');
}
