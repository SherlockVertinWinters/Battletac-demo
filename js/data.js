// ============================================================
// js/data.js — 全局常量、弹道、载具、DMR、类别、DLC 注册表
// ============================================================

// ============ 比例尺：唯一来源（勿在别处硬编码格数）============
// 一格 = 15 米。所有按米给的武器参数一律走 hexesForMeters()，
// 避免再出现"某个常量还停在旧尺子（5m/格）"的问题。
const M_PER_HEX = 15;
const hexesForMeters = (m) => Math.max(1, Math.round(m / M_PER_HEX));

// ============ 七部位受伤模型 ============
const BODY_PARTS = ['head', 'thorax', 'abdomen', 'armL', 'armR', 'legL', 'legR'];
const BODY_PART_LABEL = { head: '头', thorax: '胸', abdomen: '下腹', armL: '左臂', armR: '右臂', legL: '左腿', legR: '右腿' };
// AB 原版为 440（头35/胸85/腹70/臂60/腿65）。本作一次射击结算是一串点射的聚合伤害，
// 若照搬会让击倒所需命中约翻倍；按 80% 微调为 352，保持部位比例。
const BODY_PART_MAX = { head: 28, thorax: 68, abdomen: 56, armL: 48, armR: 48, legL: 52, legR: 52 };
const BODY_HIT_WEIGHTS = { head: 5, thorax: 22, abdomen: 15, armL: 15, armR: 15, legL: 14, legR: 14 };
const BODY_LETHAL_PARTS = ['head', 'thorax', 'abdomen'];
const BODY_BLEED_PER_ROUND = { head: 2, thorax: 3, abdomen: 3, armL: 2, armR: 2, legL: 2, legR: 2 };
const BODY_OVERFLOW_PARENT = { armL: 'thorax', armR: 'thorax', legL: 'abdomen', legR: 'abdomen' };
const BODY_ARM_SINGLE_ACC_MOD = 0.85;
const BODY_ARM_BOTH_ACC_MOD = 0.70;
const BODY_ARM_DISABLED_ACC_MOD = 0.80;
const BODY_ABDOMEN_ACC_MOD = 0.90;
const BODY_ABDOMEN_SEVERE_ACC_MOD = 0.80;
const BODY_ABDOMEN_SEVERE_RATIO = 0.5;
const PNEUMOTHORAX_BASE_CHANCE = 0.10;
const PNEUMOTHORAX_LOSS_CHANCE = 0.40;
const PNEUMOTHORAX_MAX_CHANCE = 0.50;
const PNEUMOTHORAX_DAMAGE = 3;
const PNEUMOTHORAX_ACC_MOD = 0.80;
const BODY_TREAT_HEAL = 10;
const BODY_PISTOL_BALLISTICS = ['9x19', '9×19', '9mm', '.45', '.45ACP'];
const BLIND_FIRE_RANGE = hexesForMeters(120);   // 8 格
const HEAVY_MG_THRESHOLD = 7;
const HEAVY_MG_PENETRATE_RANGE = 2;
const HEAVY_MG_PENETRATE_DMG = 0.6;
const AUTO_DMR_SUSTAINED_SUPPRESS = 55;
// 手雷（按 15m/格 校正）：真实可靠投掷 30m、杀伤半径不足 1 格、震爆区 30m
const GRENADE_THROW_RANGE = hexesForMeters(30);   // 2 格
const GRENADE_KILL_RADIUS = 0;                    // 只有落点格吃全额伤害
const GRENADE_SPLASH_RADIUS = 1;                  // 相邻格吃破片外溢
const GRENADE_SPLASH_MULT = 0.35;
const GRENADE_SHOCK_RADIUS = hexesForMeters(30);  // 2 格
const PF97_MAX_RANGE = 8;
const AT4_MAX_RANGE = 7;
const ROCKET_MAX_RANGE = 12;
const CONCEALED_HIT_MOD = 0.40;
const MARK_RANGE = 10;
const MARK_DURATION = 2;
const MARK_MAX_PER_OBSERVER = 3;
const MGS_CONE_MAX_RANGE = 6;
const MGS_VOLLEY = 2;
const BROKEN_THRESHOLD = 0.35;
const BROKEN_RECOVER_FRIEND = 2;
const BROKEN_RECOVER_MEDIC = 4;
const DMR_LOCK_CONCEAL_MULT = 0.3;
const ARMOR_DELAY = 1;
const ARMOR_COOLDOWN = 2;
const SUPPRESSED_HIT_BONUS = 0.15;

// ============ 军衔等级（跨军队对应表）============
// 各国军衔体系不同，不按中文名硬合并；这里把各国军衔映射到统一等级 1–5，
// SAN 只由等级决定。等级也用于判断"是否为士官/指挥岗"。
const RANK_GRADE = {
  // 1 = 兵（最低）
  '一等兵': 1, '一等兵 E-2': 1,
  // 2 = 上等兵 / E-3 一等兵 / USMC Lance Corporal
  '上等兵': 2, '上等兵 E-3': 2, '陆军上等兵': 2, '海军上等水手': 2,
  '上等水手': 2, '一等兵 E-3': 2,
  // 3 = 下士 / 专业军士（E-4 及对应军士）
  '下士': 3, '下士 E-4': 3, '专业军士': 3, '专业军士 E-4': 3,
  '陆军下士': 3, '海军下士': 3,
  // 4 = 中士
  '中士': 4, '陆军中士': 4, '海军中士': 4,
  // 5 = 上士 / 高级军士
  '上士': 5, '上士 E-6': 5, '陆军上士': 5, '海军上士': 5, '二级上士': 5,
};
const SAN_BY_RANK_GRADE = { 1: 55, 2: 60, 3: 65, 4: 70, 5: 75 };
function getRankGrade(rank) { return RANK_GRADE[rank] || 0; }

// ============ 侦察 / 隐蔽（Rcs / Cnc）============
// Rcs：固有侦察值；Cnc：动态隐蔽值（基础 + 掩体 − 本回合移动损失）
const RECON_BASE = {
  observer: 0.85, marksman: 0.80, leader: 0.65, deputy: 0.65,
  rifle: 0.55, mg: 0.45, assist: 0.45, ammo: 0.45, medic: 0.50,
};
const CNC_MOVE_LOSS = {
  observer: 0.10, marksman: 0.10, leader: 0.15, deputy: 0.15,
  rifle: 0.15, mg: 0.20, assist: 0.15, ammo: 0.15, medic: 0.15,
};
const CNC_COVER_WALL = 0.25;   // 矮墙
const CNC_COVER_ROAD = 0.05;   // 道路
const CNC_FLOOR = 0.05;
const RECON_SCALE = 0.80;      // 侦察压力校准系数
const EXPOSURE_SLOPE = 1.0;    // 暴露概率的整体增益：P = clamp(SLOPE * D * (1-Cnc))
const EXPOSURE_FLOOR = 0.02;
const EXPOSURE_CEIL = 0.95;
const SUSPECT_MIN_P = 0.10;    // 概率高于此但没掷中 → 被怀疑

// ============ 静态地形 ============
// 地面格类型。矮墙是"格边"地形（EDGE_WALL），不占地面类型。
const TERRAIN_OPEN = 0;
const TERRAIN_ROAD = 1;
const TERRAIN_GRASS = 2;
const TERRAIN_RUINS = 3;
const TERRAIN_MUD = 4;
const TERRAIN_SHALLOW_WATER = 5;
const TERRAIN_DEEP_WATER = 6;
const TERRAIN_TYPES = {
  [TERRAIN_OPEN]: {
    name: '空地', cncBonus: 0, coverMult: 1.00, movePenalty: 0, moveBonus: 0,
    passable: true, fill: '#887a58', stroke: '#665a42'
  },
  [TERRAIN_ROAD]: {
    name: '道路', cncBonus: CNC_COVER_ROAD, coverMult: 0.90, movePenalty: 0, moveBonus: 1,
    passable: true, fill: '#7a6a52', stroke: '#a89776'
  },
  [TERRAIN_GRASS]: {
    name: '草地', cncBonus: 0.10, coverMult: 1.00, movePenalty: 0, moveBonus: 0,
    passable: true, fill: '#938358', stroke: '#6e6242'
  },
  [TERRAIN_RUINS]: {
    name: '废墟', cncBonus: 0.20, coverMult: 0.75, movePenalty: 1, moveBonus: 0,
    passable: true, fill: '#5f5040', stroke: '#bcae94'
  },
  [TERRAIN_MUD]: {
    name: '泥地', cncBonus: 0, coverMult: 1.00, movePenalty: 1, moveBonus: 0,
    passable: true, fill: '#574a3b', stroke: '#7b6a53'
  },
  [TERRAIN_SHALLOW_WATER]: {
    name: '浅水域', cncBonus: 0, coverMult: 1.00, movePenalty: 1, moveBonus: 0,
    passable: true, fill: '#5b6660', stroke: '#8f9990'
  },
  [TERRAIN_DEEP_WATER]: {
    name: '深水域', cncBonus: 0, coverMult: 1.00, movePenalty: 0, moveBonus: 0,
    passable: false, fill: '#3a4b50', stroke: '#788b8f'
  }
};

// 硬性目视距离：≤2 格（30m）无论掩体一律识别。
// 贴脸还看不见人是反直觉的，这里给一个不参与掷骰的保底。
const DETECT_HARD_RANGE = 2;
// 近距多面包围：3 格（45m）内同时有至少 2 名敌人，不再靠概率掷骰决定是否看见。
const DETECT_SURROUND_RANGE = 3;
const DETECT_SURROUND_MIN = 2;

// 火箭弹未命中：继续飞行 1~N 格后落地爆炸（不再是"滚木"）
const ROCKET_MISS_DRIFT = 2;
const ROCKET_MISS_BLAST_RADIUS = 1;
const ROCKET_MISS_DIRECT_MULT = 0.40;
const ROCKET_MISS_SPLASH_MULT = 0.20;

// 云爆弹燃烧区（PF97）：无论是否命中都会爆
// 半径 1 格（15m）、只烧 1 回合——云爆剂是瞬燃/超压，不是营火
const FIRE_ZONE_RADIUS = 1;
const FIRE_ZONE_ROUNDS = 1;
const FIRE_DAMAGE_PER_ROUND = 10;   // 站在火里的当回合伤害
// 但人身上会烧很久：着火若干回合才熄灭
const FIRE_BURN_ROUNDS = 3;
const FIRE_BURN_DPS = 5;            // 着火每回合伤害
const FIRE_BURN_SAN = 2;            // 着火每回合掉 SAN
const FIRE_BURN_SUPPRESSION = 10;   // 着火每回合额外压制
const FIRE_ALLY_HELP_ROUNDS = 2;    // 友军花一个行动帮扑，直接减 2 回合

const COLS_NORMAL = 30, ROWS_NORMAL = 20;
const COLS_TUTORIAL = 18, ROWS_TUTORIAL = 14;

const BALLISTICS = {
  '5.8x42':   { close: 1.0,  mid: 0.8,  far: 0.6,  extreme: 0.4, hitBonus: { close: 0, mid: 0, far: 0, extreme: 0 } },
  '5.56x45':  { close: 1.1,  mid: 0.8,  far: 0.5,  extreme: 0.3, hitBonus: { close: 0, mid: 0, far: 0, extreme: 0 } },
  '5.45x39':  { close: 0.95, mid: 0.85, far: 0.55, extreme: 0.35, hitBonus: { close: 0.05, mid: 0.08, far: 0.03, extreme: 0 } },
  '7.62x54R': { close: 0.95, mid: 0.90, far: 0.80, extreme: 0.65, hitBonus: { close: 0, mid: 0, far: 0, extreme: 0 } },
  '7.62x51':  { close: 0.95, mid: 0.88, far: 0.78, extreme: 0.62, hitBonus: { close: 0, mid: 0, far: 0, extreme: 0 } },
  '6.8x51':   { close: 0.95, mid: 0.82, far: 0.65, extreme: 0.45, hitBonus: { close: 0, mid: 0, far: 0, extreme: 0 } },
  '6.5CM':    { close: 0.95, mid: 0.92, far: 0.85, extreme: 0.72, hitBonus: { close: 0, mid: 0, far: 0, extreme: 0 } }
};

const ARMOR_SUPPORT = {
  'BTR-82A': {
    name: 'BTR-82A', weapon: '2A72 30mm 机炮',
    shots: 10, hitChance: 0.22, dmgPerHit: 68,
    suppressionKill: 60, suppressionShock: 20,
    applyShock: true, callMax: 2, blastRadius: 1, shockRadius: 2
  },
  'MT-LBVM': {
    name: 'MT-LBVM', weapon: 'NSVK 12.7mm 重机枪',
    shots: 12, hitChance: 0.23, dmgPerHit: 64,
    suppressionKill: 80, suppressionPenetrate: 40,
    applyShock: false, callMax: 3, isPenetrating: true,
    penetrateRange: 2, penetrateDamageMult: 0.6
  },
  'Stryker RV': {
    name: 'Stryker RV', weapon: 'M2HB 12.7mm 重机枪',
    shots: 12, hitChance: 0.25, dmgPerHit: 65,
    suppressionKill: 50, suppressionPenetrate: 25,
    applyShock: false, callMax: 3, isPenetrating: true,
    penetrateRange: 2, penetrateDamageMult: 0.6
  },
  'Stryker MGS': {
    name: 'Stryker MGS', weapon: 'M68A2 105mm M1040 榴霰弹',
    isMGS: true, coneMaxRange: MGS_CONE_MAX_RANGE, volley: MGS_VOLLEY,
    dmgByRing: [40, 28, 18], variance: 0.15, ignoreCover: true, callMax: 2
  },
  'ZSL-92': {
    name: 'ZSL-92', weapon: 'ZPT-90 25mm 机炮',
    shots: 12, hitChance: 0.23, dmgPerHit: 66,
    suppressionKill: 55, suppressionShock: 20,
    applyShock: true, callMax: 3, blastRadius: 1, shockRadius: 2
  }
};

const VEHICLE_CONFIGS = {
  'Stryker RV': {
    label: 'Stryker RV 武器站',
    options: {
      'M2HB': {
        label: 'M2HB 12.7mm 重机枪',
        weapon: 'M2HB 12.7mm 重机枪',
        shots: 12, hitChance: 0.25, dmgPerHit: 65,
        suppressionKill: 50, suppressionPenetrate: 25,
        applyShock: false, callMax: 3, isPenetrating: true,
        penetrateRange: 2, penetrateDamageMult: 0.6
      },
      'Mk19': {
        label: 'Mk19 40mm 自动榴弹发射器',
        weapon: 'Mk19 40mm 自动榴弹发射器',
        shots: 10, hitChance: 0.20, dmgPerHit: 66,
        suppressionKill: 60, suppressionShock: 25,
        applyShock: true, callMax: 3, blastRadius: 2, shockRadius: 3,
        isPenetrating: false
      }
    }
  }
};

const DMR_CONFIGS = {
  dmr: {
    label: '精确射手武器选择',
    options: {
      'spear': {
        label: 'SPEAR DMR（6.5 Creedmoor）',
        weapon: 'SPEAR DMR', weaponClass: '半自动精确射手步枪',
        ammo: '6.5mm', ammoBallistics: '6.5CM',
        accuracy: 0.85, damage: 34,
        magSize: 20, spareMags: 5,
        marksmanSpec: 2, suppressValue: 5,
        shotCostSnipe: 1, shotCostSuppress: 2
      },
      'm110a1': {
        label: 'M110A1 SDM-R（7.62 NATO）',
        weapon: 'M110A1', weaponClass: '半自动精确射手步枪',
        ammo: '7.62mm', ammoBallistics: '7.62x51',
        accuracy: 0.80, damage: 58,
        magSize: 20, spareMags: 5,
        marksmanSpec: 2, suppressValue: 5,
        shotCostSnipe: 1, shotCostSuppress: 2
      }
    }
  }
};

const CATEGORIES = {
  regular: { name: '常规步兵班' },
  marine:  { name: '海军陆战队' },
  armored: { name: '装甲步兵班' }
};

// 医疗兵后备模板（正常流程用 buildMedicTemplate 按班组动态生成）
const MEDIC_TEMPLATES = {
  blue: { name: '卫生员', rank: '下士', role: 'medic', weapon: 'QBZ95-1', weaponClass: '突击步枪', ammo: '5.8mm', ammoBallistics: '5.8x42', accuracy: 0.50, moveRange: 3, magSize: 30, spareMags: 3, medSupplies: 5, damage: 30, grenades: 2 },
  red:  { name: '医护兵', rank: '专业军士 E-4', role: 'medic', weapon: 'M4A1', weaponClass: '卡宾枪', ammo: '5.56mm', ammoBallistics: '5.56x45', accuracy: 0.50, moveRange: 3, magSize: 30, spareMags: 5, medSupplies: 7, damage: 26, grenades: 2 }
};

// ============ DLC 注册表 ============
// 每个 dlc/*.js 文件把自己注册到这里，但不会自动合并到 SQUADS
// 密码正确时 unlockAllDLCs() 才把它们合并进 SQUADS
const DLC_REGISTRY = {};
let DLC_UNLOCKED = false;
const DLC_PASSWORD = 'battletac2026';
