// ============================================================
// js/combat.js — 手雷、火箭筒、载具呼叫、射击结算
// ============================================================

function throwGrenade(thrower, targetHex) {
  if (thrower.grenades <= 0) return;
  if (thrower.hasFired) return;
  thrower.grenades--; thrower.hasFired = true; exposeUnit(thrower);
  const roll = Math.random();
  let offset = 0;
  if (roll < 0.50) offset = 0;
  else if (roll < 0.80) offset = 1;
  else if (roll < 0.95) offset = 2;
  else offset = 3;
  let actualHex = { col: targetHex.col, row: targetHex.row };
  if (offset > 0) {
    const dir = HEX_DIRS[Math.floor(Math.random() * HEX_DIRS.length)];
    const A = offsetToAxial(targetHex.col, targetHex.row);
    const newPos = axialToOffset(A.q + dir[0] * offset, A.r + dir[1] * offset);
    if (newPos.col >= 0 && newPos.col < game.mapCols && newPos.row >= 0 && newPos.row < game.mapRows) actualHex = newPos;
  }
  const offsetTxt = offset === 0 ? '正中目标' : `偏离 ${offset} 格`;
  log(`<span style="color:#ef4444;">【手雷】</span>${thrower.name} 投掷手雷 → (${actualHex.col},${actualHex.row}) [${offsetTxt}]`);
  for (const u of game.units) {
    if (!u.alive) continue;
    const d = hexDistance({col:u.col, row:u.row}, actualHex);
    if (d > GRENADE_SHOCK_RADIUS) continue;
    const isFriendly = u.side === thrower.side;
    const blocked = isExplosionBlocked(actualHex, u);
    if (d <= GRENADE_SPLASH_RADIUS) {
      let baseDmg;
      if (d === 0) baseDmg = 65 + Math.random() * 30;                        // 落点格：全额
      else baseDmg = (65 + Math.random() * 30) * GRENADE_SPLASH_MULT;        // 相邻格：破片外溢
      const dmg = baseDmg * (blocked ? 0.6 : 1.0);
      const hitRes = applyBodyDamage(u, dmg, { cause: 'explosion', noHead: true });
      exposeUnit(u, false);
      let dmgMsg = isFriendly ? `<span style="color:#ef4444;font-weight:700;">⚠ 友军 ${u.name} 被炸 -${Math.round(dmg)}HP【${hitRes.label}】` : `<span style="color:#f87171;">${u.name} 被炸 -${Math.round(dmg)}HP【${hitRes.label}】`;
      if (blocked) dmgMsg += `（矮墙削伤）`;
      if (hitRes.pneumothorax) dmgMsg += ` 🫁 创伤性气胸！`;
      if (hitRes.overflow) dmgMsg += `（溢出至${hitRes.overflow.label}）`;
      if (hitRes.dead) {
        dmgMsg += `，阵亡！`;
        if (isFriendly && thrower.alive) {
          let sanPenalty = 10;
          if (u.role === 'leader' || u.role === 'deputy') sanPenalty += 10;
          thrower.san = Math.max(0, thrower.san - sanPenalty);
          dmgMsg += `<br>${thrower.name} 误杀战友，SAN-${sanPenalty}`;
        }
      } else {
        if (isFriendly && thrower.alive) { thrower.san = Math.max(0, thrower.san - 5); dmgMsg += `<br>${thrower.name} 误伤战友，SAN-5`; }
      }
      dmgMsg += `</span>`; log(dmgMsg);
    } else {
      u.shockRounds = 2; u.shockLevel = 1; u.san = Math.max(0, u.san - 5); exposeUnit(u, false);
      log(`${u.name} 被弹震（2回合，SAN-5）`);
    }
  }
  checkVictory();
}

// 未命中的火箭弹继续飞行、落地爆炸的位置
function rocketDriftHex(from, to) {
  const base = getHexDirection(from, to);
  const idx = HEX_DIRS.findIndex(([q, r]) => q === base[0] && r === base[1]);
  const jitter = [0, 1, -1][Math.floor(Math.random() * 3)];
  const dir = HEX_DIRS[((idx < 0 ? 0 : idx) + jitter + 6) % 6];
  const A = offsetToAxial(to.col, to.row);
  const steps = 1 + Math.floor(Math.random() * ROCKET_MISS_DRIFT);
  for (let s = steps; s >= 1; s--) {
    const nb = axialToOffset(A.q + dir[0] * s, A.r + dir[1] * s);
    if (nb.col >= 0 && nb.col < game.mapCols && nb.row >= 0 && nb.row < game.mapRows) return nb;
  }
  return { col: to.col, row: to.row };
}

// 通用爆炸：半径内直伤 + 弹震 + 压制（友军按 friendlyMult 吃一部分）
function blastAt(impact, side, opts) {
  const radius = opts.radius !== undefined ? opts.radius : 1;
  const friendlyMult = opts.friendlyMult !== undefined ? opts.friendlyMult : 0.5;
  for (const u of game.units) {
    if (!u.alive) continue;
    const d = hexDistance({ col: u.col, row: u.row }, impact);
    if (d > radius) continue;
    const isFriendly = u.side === side;
    let dmg = (d === 0 ? opts.direct : opts.splash) * (isFriendly ? friendlyMult : 1);
    if (dmg <= 0) continue;
    dmg *= 0.7 + Math.random() * 0.6;
    const hitRes = applyBodyDamage(u, dmg, { cause: 'explosion', noHead: true });
    exposeUnit(u, false);
    if (opts.shock) { u.shockRounds = 2; u.shockLevel = 1; u.san = Math.max(0, u.san - 5); }
    if (opts.suppress) u.suppression = Math.min(150, u.suppression + (d === 0 ? opts.suppress : opts.suppress * 0.6));
    let sub = `<span style="color:${isFriendly ? '#fca5a5' : '#f87171'};">${isFriendly ? '⚠ 友军 ' + u.name : u.name} 被爆炸${d === 0 ? '直击' : '波及'} -${Math.round(dmg)}HP【${hitRes.label}】</span>`;
    if (hitRes.pneumothorax) sub += ` 🫁 创伤性气胸！`;
    if (hitRes.overflow) sub += `（溢出至${hitRes.overflow.label}）`;
    if (hitRes.dead) sub += ` 阵亡！`;
    log(sub);
  }
}

function addFireZone(hex, radius, rounds, side) {
  // rounds 表示"参与几次回合末结算"：创建当回合就结算一次，所以是 +rounds-1
  game.fireZones.push({ col: hex.col, row: hex.row, radius: radius, expiresRound: game.round + rounds - 1, side: side });
}

function firePF97(attacker, target) {
  if (!attacker || !target || !attacker.alive || !target.alive) return;
  if (attacker.currentWeapon !== 'secondary' || attacker.secondaryWeapon !== 'PF97') return;
  if (attacker.secondaryMagAmmo <= 0) { attacker.hasSecondaryWeapon = false; attacker.currentWeapon = 'primary'; return; }
  const dist = hexDistance({ col: attacker.col, row: attacker.row }, { col: target.col, row: target.row });
  if (dist > PF97_MAX_RANGE) { log(`${attacker.name} 距目标过远，PF97 无法发射`); return; }
  attacker.secondaryMagAmmo--; attacker.hasFired = true; exposeUnit(attacker);
  const distMod = dist <= 4 ? 1.0 : 0.75;
  let acc = 0.60 * distMod * (1 + attacker.suppressionLevel.accMod);
  acc *= attacker.woundAccuracyMod;
  if (attacker.shockLevel === 2) acc *= 0.6;
  acc = Math.max(0.05, Math.min(0.95, acc));
  const hit = Math.random() < acc;
  const impact = hit ? { col: target.col, row: target.row } : rocketDriftHex(attacker, target);
  let msg = `<span style="color:#f97316;">【PF97 云爆弹】</span>${attacker.name} → ${target.name} `;
  msg += hit ? `直击！` : `未命中，弹体继续飞向 (${impact.col},${impact.row}) 引爆`;
  log(msg);
  // 云爆弹无论是否命中都会炸：落点小范围爆炸 + 周围燃烧区
  blastAt(impact, attacker.side, {
    direct: hit ? 55 : 40, splash: hit ? 25 : 18,
    radius: 1, shock: true, suppress: 30, friendlyMult: 0.5,
  });
  addFireZone(impact, FIRE_ZONE_RADIUS, FIRE_ZONE_ROUNDS, attacker.side);
  log(`<span style="color:#f97316;">🔥 云爆剂在 (${impact.col},${impact.row}) 扩散：半径 ${FIRE_ZONE_RADIUS} 格燃烧 ${FIRE_ZONE_ROUNDS} 回合</span>`);
  if (attacker.secondaryMagAmmo <= 0) { attacker.hasSecondaryWeapon = false; attacker.currentWeapon = 'primary'; }
  checkVictory();
}

function fireAT4CS(attacker, target) {
  if (!attacker || !target || !attacker.alive || !target.alive) return;
  if (attacker.currentWeapon !== 'secondary' || attacker.secondaryWeapon !== 'AT4CS HE') return;
  if (attacker.at4csAmmo <= 0) { attacker.hasSecondaryWeapon = false; attacker.currentWeapon = 'primary'; return; }
  const dist = hexDistance({ col: attacker.col, row: attacker.row }, { col: target.col, row: target.row });
  if (dist > AT4_MAX_RANGE) { log(`${attacker.name} 距目标过远，AT4CS 无法发射`); return; }
  attacker.at4csAmmo--; attacker.hasFired = true; exposeUnit(attacker);
  const distMod = dist <= 3 ? 1.0 : 0.8;
  let acc = 0.55 * distMod * (1 + attacker.suppressionLevel.accMod);
  acc *= attacker.woundAccuracyMod;
  if (attacker.shockLevel === 2) acc *= 0.6;
  acc = Math.max(0.05, Math.min(0.95, acc));
  const hit = Math.random() < acc;
  let msg = `<span style="color:#d97706;">【AT4CS HE】</span>${attacker.name} → ${target.name} `;
  if (!hit) {
    const impact = rocketDriftHex(attacker, target);
    msg += `未命中，弹体飞向 (${impact.col},${impact.row}) 后爆炸`; log(msg);
    blastAt(impact, attacker.side, {
      direct: 65 * ROCKET_MISS_DIRECT_MULT, splash: 65 * ROCKET_MISS_SPLASH_MULT,
      radius: ROCKET_MISS_BLAST_RADIUS, shock: true, suppress: 20,
    });
    if (attacker.at4csAmmo <= 0) { attacker.hasSecondaryWeapon = false; attacker.currentWeapon = 'primary'; }
    checkVictory(); return;
  }
  const hitRes = applyBodyDamage(target, 65, { cause: 'explosion', noHead: true });
  exposeUnit(target, false);
  target.shockRounds = 2; target.shockLevel = 1; target.san = Math.max(0, target.san - 5);
  target.suppression = Math.min(150, target.suppression + 20);
  msg += `直击 -65HP【${hitRes.label}】｜弹震 2 回合｜压制+20`;
  if (hitRes.pneumothorax) msg += ` 🫁 创伤性气胸！`;
  if (hitRes.overflow) msg += `（溢出至${hitRes.overflow.label}）`;
  if (hitRes.dead) msg += ` 阵亡！`;
  log(msg);
  const A = offsetToAxial(target.col, target.row);
  for (const [dq, dr] of HEX_DIRS) {
    const nb = axialToOffset(A.q + dq, A.r + dr);
    if (nb.col < 0 || nb.col >= game.mapCols || nb.row < 0 || nb.row >= game.mapRows) continue;
    const splash = game.units.find(o => o.alive && o.side !== attacker.side && o.col === nb.col && o.row === nb.row);
    if (!splash) continue;
    splash.shockRounds = 2; splash.shockLevel = 1; splash.san = Math.max(0, splash.san - 5);
    splash.suppression = Math.min(150, splash.suppression + 20);
    exposeUnit(splash, false);
  }
  if (attacker.at4csAmmo <= 0) { attacker.hasSecondaryWeapon = false; attacker.currentWeapon = 'primary'; }
  checkVictory();
}

function fireRocket(attacker, target) {
  if (!attacker || !target || !attacker.alive || !target.alive) return;
  if (attacker.rpgCooldown > 0) { log(`${attacker.name} 火箭筒装填中（剩余 ${attacker.rpgCooldown} 回合）`); return; }
  let rocketName, rocketDamage, isHE;
  if (attacker.currentWeapon === 'secondary' && attacker.secondaryWeapon === 'PF89A') {
    if (attacker.pf89aAmmo <= 0) { attacker.currentWeapon = 'primary'; return; }
    attacker.pf89aAmmo--; rocketName = 'PF89A'; rocketDamage = attacker.secondaryDamage; isHE = false;
  } else {
    if (attacker.rocketAmmo <= 0) { attacker.currentWeapon = 'primary'; return; }
    attacker.rocketAmmo--;
    rocketName = attacker.currentRocketType || attacker.weapon;
    rocketDamage = attacker.damage;
    isHE = true;
  }
  const dist = hexDistance({ col: attacker.col, row: attacker.row }, { col: target.col, row: target.row });
  const distMod = dist <= 5 ? 1.0 : dist <= 10 ? 0.85 : 0.7;
  let acc = attacker.accuracy * distMod * (1 + attacker.suppressionLevel.accMod);
  acc *= attacker.woundAccuracyMod;
  acc = Math.max(0.10, Math.min(0.85, acc));
  const hit = Math.random() < acc;
  const is69F = rocketName === '69-1F';
  let msg = `<span style="color:#a16207;">【${rocketName}】</span>${attacker.name} → ${target.name} (距离${dist}) `;
  if (hit) {
    const hitRes = applyBodyDamage(target, rocketDamage, { cause: 'explosion', noHead: true });
    exposeUnit(target, false);
    if (hitRes.dead) msg += `直击【${hitRes.label}】，击毙！`;
    else msg += `直击 -${rocketDamage}HP【${hitRes.label}】`;
    if (hitRes.pneumothorax) msg += ` 🫁 创伤性气胸！`;
    if (hitRes.overflow) msg += `（溢出至${hitRes.overflow.label}）`;
    if (!is69F) {
      const dir = getAttackDir(target, attacker);
      const wallKey = `${target.col},${target.row},${dir}`;
      if (EDGE_WALL.has(wallKey)) {
        EDGE_WALL.delete(wallKey);
        const A = offsetToAxial(target.col, target.row);
        const [dq, dr] = HEX_DIRS[dir];
        const nb = axialToOffset(A.q + dq, A.r + dr);
        if (nb.col >= 0 && nb.col < game.mapCols && nb.row >= 0 && nb.row < game.mapRows) EDGE_WALL.delete(`${nb.col},${nb.row},${(dir + 3) % 6}`);
        msg += ` · 掩体被摧毁`;
      }
    }
  } else msg += `未命中`;
  log(msg);
  if (!hit) {
    // 未命中也要落地爆炸：弹体继续飞一段再引爆
    const impact = rocketDriftHex(attacker, target);
    log(`<span style="color:#a16207;">▸ ${rocketName} 未命中，弹体飞向 (${impact.col},${impact.row}) 后爆炸</span>`);
    blastAt(impact, attacker.side, {
      direct: rocketDamage * ROCKET_MISS_DIRECT_MULT,
      splash: rocketDamage * ROCKET_MISS_SPLASH_MULT,
      radius: ROCKET_MISS_BLAST_RADIUS, shock: true, suppress: 20,
    });
  }
  if (is69F && hit) {
    const A = offsetToAxial(target.col, target.row);
    for (const [dq, dr] of HEX_DIRS) {
      const nb = axialToOffset(A.q + dq, A.r + dr);
      if (nb.col < 0 || nb.col >= game.mapCols || nb.row < 0 || nb.row >= game.mapRows) continue;
      const splash = game.units.find(o => o.alive && o.side !== attacker.side && o.col === nb.col && o.row === nb.row);
      if (!splash) continue;
      const dmg = 30 * (1 + (Math.random() * 2 - 1) * 0.15);
      const splashRes = applyBodyDamage(splash, dmg, { cause: 'explosion', noHead: true });
      exposeUnit(splash, false);
      let sub = `<span style="color:#fca5a5;">${splash.name} 被空爆波及 -${Math.round(dmg)}HP【${splashRes.label}】</span>`;
      if (splashRes.pneumothorax) sub += ` 🫁 创伤性气胸！`;
      if (splashRes.dead) sub += ` 阵亡！`;
      log(sub);
    }
  } else if (isHE && hit) {
    const A = offsetToAxial(target.col, target.row);
    for (const [dq, dr] of HEX_DIRS) {
      const nb = axialToOffset(A.q + dq, A.r + dr);
      if (nb.col < 0 || nb.col >= game.mapCols || nb.row < 0 || nb.row >= game.mapRows) continue;
      const splash = game.units.find(o => o.alive && o.side !== attacker.side && o.col === nb.col && o.row === nb.row);
      if (!splash) continue;
      const blocked = isExplosionBlocked({col:target.col,row:target.row}, splash);
      const splashRes = applyBodyDamage(splash, 15, { cause: 'explosion', noHead: true });
      splash.shockRounds = 2; splash.shockLevel = 1; splash.san = Math.max(0, splash.san - 5);
      splash.suppression = Math.min(150, splash.suppression + (blocked ? 14 : 20));
      exposeUnit(splash, false);
      if (splashRes) {
        log(`<span style="color:#fca5a5;">${splash.name} 被爆炸波及 -15HP【${splashRes.label}】${splashRes.pneumothorax ? ' 🫁 创伤性气胸！' : ''}${splashRes.dead ? ' 阵亡！' : ''}</span>`);
      }
    }
  }
  if (rocketName === 'PF89A') {
    attacker.hasSecondaryWeapon = false; attacker.currentWeapon = 'primary';
  } else {
    const hasAssistant = game.units.some(o => o.alive && o.side === attacker.side && o.team === 'rpg' && o !== attacker && (o.carriesRPG > 0 || o.carriesRPGTypes) && hexDistance({ col: attacker.col, row: attacker.row }, { col: o.col, row: o.row }) <= 1);
    attacker.rpgCooldown = hasAssistant ? 3 : 4;
    attacker.rocketAmmo = 0;
  }
  attacker.hasFired = true; exposeUnit(attacker);
  checkVictory();
}

function callArmorSupport(caller, vehicleName, targetHex) {
  if (!caller.alive) return false;
  if (!caller.armorVehicles.includes(vehicleName)) return false;
  if (caller.armorCallCount[vehicleName] >= caller.armorCallMax[vehicleName]) return false;
  if (game.vehicleCooldowns[caller.side][vehicleName] > 0) return false;
  if (game.pendingStrikes.some(s => s.side === caller.side && s.vehicleName === vehicleName)) {
    log(`<span style="color:#f87171;">${vehicleName} 火力已在途，无法重复呼叫</span>`);
    return false;
  }
  if (vehicleName.startsWith('AAV7A1')) {
    const aavInFlight = game.pendingStrikes.filter(s => s.side === caller.side && s.vehicleName.startsWith('AAV7A1')).length;
    if (aavInFlight >= 2) {
      log(`<span style="color:#f87171;">AAV7A1 火力已在途（${aavInFlight}/2），无法重复呼叫</span>`);
      return false;
    }
  }
  const cfg = (caller.resolvedArmorSupport && caller.resolvedArmorSupport[vehicleName]) || ARMOR_SUPPORT[vehicleName] || ARMOR_SUPPORT['BTR-82A'];
  caller.armorCallCount[vehicleName]++; caller.hasFired = true; exposeUnit(caller);
  const strike = {
    side: caller.side, vehicleName,
    targetHex: { col: targetHex.col, row: targetHex.row },
    callerName: caller.name, callerCol: caller.col, callerRow: caller.row,
    landRound: game.round + ARMOR_DELAY,
    payload: JSON.parse(JSON.stringify(cfg))
  };
  if (cfg.isMGS) {
    const vertexDist = hexDistance({col:caller.col,row:caller.row}, targetHex);
    if (vertexDist > MGS_CONE_MAX_RANGE) {
      caller.armorCallCount[vehicleName]--; caller.hasFired = false; return false;
    }
    strike.coneCells = getMGSConeCells(targetHex.col, targetHex.row, caller.side);
  }
  game.pendingStrikes.push(strike);
  const sideLabel = caller.side === 'blue' ? '蓝方' : '红方';
  log(`<span style="color:#a16207;">【呼叫】</span>${sideLabel} ${caller.name} 请求 ${vehicleName} 火力 → (${targetHex.col},${targetHex.row})，将于呼叫方下回合开始时抵达`);
  checkVictory();
  return true;
}

function tryRocketResupply(shooter) {
  if (!shooter.alive || !shooter.isRocket) return false;
  if (shooter.rocketAmmo > 0) return false;
  const helpers = game.units.filter(u =>
    u.alive && u.side === shooter.side && u.team === 'rpg' && u !== shooter &&
    (u.carriesRPG > 0 || u.carriesRPGTypes) &&
    hexDistance({col:u.col,row:u.row}, {col:shooter.col,row:shooter.row}) <= 1
  );
  for (const h of helpers) {
    if (h.carriesRPGTypes) {
      const wantType = shooter.reloadingRocketType || 'OG-7V';
      if (h.carriesRPGTypes[wantType] > 0) {
        h.carriesRPGTypes[wantType]--;
        shooter.rocketAmmo += 1;
        shooter.currentRocketType = wantType;
        if (shooter.rocketPool && typeof shooter.rocketPool === 'object') {
          shooter.rocketPool[wantType] = (shooter.rocketPool[wantType] || 0) + 1;
        }
        log(`<span style="color:#22c55e;">${h.name} 为 ${shooter.name} 补充 ${wantType}</span>`);
        return true;
      } else if (h.carriesRPGTypes['OG-7V'] > 0) {
        h.carriesRPGTypes['OG-7V']--;
        shooter.rocketAmmo += 1;
        shooter.currentRocketType = 'OG-7V';
        if (shooter.rocketPool && typeof shooter.rocketPool === 'object') {
          shooter.rocketPool['OG-7V'] = (shooter.rocketPool['OG-7V'] || 0) + 1;
        }
        log(`<span style="color:#22c55e;">${h.name} 无 ${wantType}，补给 OG-7V</span>`);
        return true;
      }
    } else if (h.carriesRPG > 0) {
      h.carriesRPG--; shooter.rocketAmmo += 1;
      log(`<span style="color:#22c55e;">${h.name} 为 ${shooter.name} 补充火箭弹</span>`);
      return true;
    }
  }
  return false;
}

function resolveGroundFire(attacker, targetHex) {
  if (!attacker || !attacker.alive) return;
  if (attacker.isRocket && attacker.currentWeapon === 'primary') { log(`${attacker.name} 的火箭筒无法强制攻击空地`); return; }
  if (attacker.hasSecondaryWeapon && attacker.currentWeapon === 'secondary' && (attacker.secondaryWeapon === 'PF97' || attacker.secondaryWeapon === 'AT4CS HE')) { log(`${attacker.name} 的 ${attacker.secondaryWeapon} 无法强制攻击空地`); return; }
  const wd = attacker.activeWeaponData;
  const isSecondary = wd.isSecondary;
  const cost = attacker.shotCost;
  if (wd.magAmmo < cost) {
    if (wd.spareMags > 0) {
      if (isSecondary) { attacker.secondarySpareMags--; attacker.secondaryMagAmmo = wd.magSize; }
      else { attacker.spareMags--; attacker.magAmmo = wd.magSize; }
    } else {
      log(`${attacker.name} 弹药耗尽`); attacker.hasFired = true; exposeUnit(attacker); return;
    }
  } else {
    if (isSecondary) attacker.secondaryMagAmmo -= cost;
    else attacker.magAmmo -= cost;
  }
  attacker.hasFired = true; exposeUnit(attacker);
  const targetInHex = game.units.find(u => u.alive && u.col === targetHex.col && u.row === targetHex.row && u.side !== attacker.side);
  if (!targetInHex) {
    log(`<span style="color:#7c3aed;">【强制攻击】</span>${attacker.name} → (${targetHex.col},${targetHex.row})（空地，弹药-${cost}）`);
    checkVictory(); return;
  }
  let concealMod = (targetInHex.isConcealed && !targetInHex.isDummy) ? CONCEALED_HIT_MOD : 1.0;
  const dist = hexDistance({ col: attacker.col, row: attacker.row }, { col: targetInHex.col, row: targetInHex.row });
  const attSup = attacker.suppressionLevel;
  const ammoKey = wd.ballistics || '5.8x42';
  const bal = BALLISTICS[ammoKey] || BALLISTICS['5.8x42'];
  let distMod;
  if (dist <= 3) distMod = bal.close;
  else if (dist <= 6) distMod = bal.mid;
  else if (dist <= 10) distMod = bal.far;
  else distMod = bal.extreme;
  let acc = attacker.accuracy * distMod * (1 + attSup.accMod);
  acc *= attacker.woundAccuracyMod;
  if (attacker.shockLevel === 2) acc *= 0.6;
  acc += getPairBonus(attacker);
  acc += getCrewPenalty(attacker);
  acc = Math.max(0.05, Math.min(0.95, acc));
  acc *= concealMod;
  const hit = Math.random() < acc;
  let msg = `<span style="color:#7c3aed;">【强制攻击】</span>${attacker.name} → (${targetHex.col},${targetHex.row}) `;
  if (targetInHex.isConcealed && !targetInHex.isDummy) msg += `[隐蔽目标] `;
  if (hit) {
    let dmg = wd.damage * (0.7 + Math.random() * 0.6);
    const hitRes = applyBodyDamage(targetInHex, dmg, { cause: 'bullet', ballistics: ammoKey });
    exposeUnit(targetInHex, false);
    if (hitRes.dead) msg += `命中${hitRes.label}，击毙！`;
    else {
      msg += `命中 -${Math.round(dmg)}HP【${hitRes.label}】`;
      if (hitRes.pneumothorax) msg += ` 🫁 创伤性气胸！`;
      if (hitRes.overflow) msg += `（溢出至${hitRes.overflow.label}）`;
    }
  } else msg += `未命中`;
  log(msg);
  if (targetInHex.alive && (!targetInHex.isConcealed || targetInHex.isDummy)) targetInHex.interruptedUntilRound = game.round + 1;
  checkVictory();
}

function resolveShoot(attacker, target) {
  if (!attacker || !target || !attacker.alive || !target.alive) return;
  if (attacker.isRocket && attacker.currentWeapon === 'primary') return fireRocket(attacker, target);
  if (attacker.hasSecondaryWeapon && attacker.secondaryWeapon === 'PF89A' && attacker.currentWeapon === 'secondary') return fireRocket(attacker, target);
  if (attacker.hasSecondaryWeapon && attacker.secondaryWeapon === 'PF97' && attacker.currentWeapon === 'secondary') return firePF97(attacker, target);
  if (attacker.hasSecondaryWeapon && attacker.secondaryWeapon === 'AT4CS HE' && attacker.currentWeapon === 'secondary') return fireAT4CS(attacker, target);
  const wd = attacker.activeWeaponData;
  const isSecondary = wd.isSecondary;
  const cost = attacker.shotCost;
  if (wd.magAmmo < cost) {
    if (wd.spareMags > 0) {
      if (isSecondary) { attacker.secondarySpareMags--; attacker.secondaryMagAmmo = wd.magSize; }
      else { attacker.spareMags--; attacker.magAmmo = wd.magSize; }
      log(`${attacker.name} 换弹`); attacker.hasFired = true; exposeUnit(attacker); return;
    } else {
      if (tryResupply(attacker)) { attacker.hasFired = true; exposeUnit(attacker); return; }
      log(`${attacker.name} 弹药耗尽`); attacker.hasFired = true; exposeUnit(attacker); return;
    }
  }
  if (isSecondary) attacker.secondaryMagAmmo -= cost;
  else attacker.magAmmo -= cost;
  attacker.hasFired = true; exposeUnit(attacker);

  const isSnipe = attacker.fireMode === 'snipe';
  const isSuppress = attacker.fireMode === 'suppress';
  const isAutoDMR = attacker.isAutoDMR;
  const dist = hexDistance({ col: attacker.col, row: attacker.row }, { col: target.col, row: target.row });
  const attSup = attacker.suppressionLevel;
  const ammoKey = wd.ballistics || '5.8x42';
  const bal = BALLISTICS[ammoKey] || BALLISTICS['5.8x42'];
  let distMod, hitBonus;
  if (dist <= 3) { distMod = bal.close; hitBonus = bal.hitBonus.close; }
  else if (dist <= 6) { distMod = bal.mid; hitBonus = bal.hitBonus.mid; }
  else if (dist <= 10) { distMod = bal.far; hitBonus = bal.hitBonus.far; }
  else { distMod = bal.extreme; hitBonus = bal.hitBonus.extreme; }

  let acc;
  if (isSnipe) {
    if (isAutoDMR) acc = 0.88;
    else if (ammoKey === '7.62x54R' || ammoKey === '7.62x51') acc = 0.92;
    else acc = 0.9;
    if (ammoKey === '7.62x54R' || ammoKey === '7.62x51') {
      if (dist > 10) acc *= 0.9;
      else if (dist > 6) acc *= 0.95;
    }
    if (!isAutoDMR) {
      if (dist <= 3) acc *= 0.65;
      else if (dist <= 6) acc *= 0.85;
    }
    acc *= attacker.woundAccuracyMod;
  } else {
    acc = attacker.accuracy * distMod * (1 + attSup.accMod);
    if (isSuppress) acc *= 0.6;
    if (isSuppress && wd.name === 'SVDM') acc *= 0.75;
    acc *= attacker.woundAccuracyMod;
    if (attacker.shockLevel === 2) acc *= 0.6;
    acc += getPairBonus(attacker);
    acc += getCrewPenalty(attacker);
    if (attacker.marksmanSpec > 0) acc += attacker.marksmanSpec * 0.06;
    acc += hitBonus;
  }
  acc = Math.max(0.05, Math.min(0.95, acc));
  let targetCover = target.getCoverBonus(attacker);
  if (ammoKey === '5.56x45' && targetCover === 0.65) targetCover = 0.75;
  acc *= targetCover;
  if (target.suppressionLevel.level >= 3) acc += SUPPRESSED_HIT_BONUS;
  acc = Math.min(0.95, acc);
  const hit = Math.random() < acc;

  let modeTag;
  if (isSnipe) modeTag = isAutoDMR ? '【精确打击】' : '【狙击】';
  else if (isSuppress) modeTag = isAutoDMR ? '【持续压制】' : '【压制】';
  else modeTag = '【短点射】';
  if (attacker.shockLevel === 2) modeTag += '（弹震）';
  const pairTag = (!isSnipe && getPairBonus(attacker) > 0) ? ' [协作]' : '';
  const crewTag = (!isSnipe && getCrewPenalty(attacker) < 0) ? ' [缺员]' : '';
  const secTag = isSecondary ? ` [${wd.name}]` : '';

  let msg = `${modeTag}${attacker.name}${secTag}${pairTag}${crewTag} → ${target.name} (距离${dist}) `;
  if (hit) {
    let dmg = wd.damage * (0.7 + Math.random() * 0.6);
    if (isSnipe) dmg *= isAutoDMR ? 1.2 : 1.25;
    if (attacker.marksmanSpec > 0) dmg *= (1 + attacker.marksmanSpec * 0.08);
    const hitRes = applyBodyDamage(target, dmg, { cause: 'bullet', ballistics: ammoKey });
    exposeUnit(target, false);
    if (hitRes.dead) msg += hitRes.headshot ? `爆头【${hitRes.label}】，击毙！` : `命中【${hitRes.label}】，击毙！`;
    else {
      msg += `命中 -${Math.round(dmg)}HP【${hitRes.label}】`;
      if (hitRes.pneumothorax) msg += ` 🫁 创伤性气胸！`;
      if (hitRes.overflow) msg += `（溢出至${hitRes.overflow.label}）`;
    }
  } else msg += `未命中`;
  if (targetCover < 1) msg += targetCover <= 0.7 ? ` [矮墙]` : ` [道路]`;

  if (target.alive) {
    let supVal = 0;
    if (!isSnipe) {
      if (isAutoDMR && isSuppress) supVal = AUTO_DMR_SUSTAINED_SUPPRESS;
      else if (attacker.isMG) {
        const mult = [0.3, 0.6, 1.0, 1.5][attacker.mgSpec] || 0.3;
        supVal = (isSuppress ? attacker.mgBase * 2 : attacker.mgBase) * mult;
      } else {
        const base = attacker.suppressValue;
        supVal = isSuppress ? base * 2 : base;
      }
      if (attacker.shockLevel === 2) supVal *= 0.5;
      if (attacker.attackMultiplier && attacker.attackMultiplier.suppress !== undefined) supVal *= attacker.attackMultiplier.suppress;
    }
    if (supVal > 0) {
      const oldLv2 = target.suppressionLevel.level;
      target.suppression = Math.min(150, target.suppression + supVal);
      const newLv = target.suppressionLevel;
      msg += ` | 压制+${supVal.toFixed(1)}`;
      if (newLv.level > oldLv2) msg += ` → ${newLv.name}级`;
      if (newLv.level >= 3) { target.san = Math.max(0, target.san - newLv.sanDrain); exposeUnit(target, false); msg += ` | SAN-${newLv.sanDrain}`; }
    }
  }
  log(msg);

  if (attacker.isHeavyMG && !isSnipe) {
    const dir = getHexDirection(attacker, target);
    const T = offsetToAxial(target.col, target.row);
    const mult = [0.3, 0.6, 1.0, 1.5][attacker.mgSpec] || 0.3;
    const penetrateSupVal = (isSuppress ? attacker.mgBase * 2 : attacker.mgBase) * mult;
    let penetrateHits = 0;
    for (let step = 1; step <= HEAVY_MG_PENETRATE_RANGE; step++) {
      const pos = axialToOffset(T.q + dir[0] * step, T.r + dir[1] * step);
      if (pos.col < 0 || pos.col >= game.mapCols || pos.row < 0 || pos.row >= game.mapRows) break;
      const splash = game.units.find(o => o.alive && o.side !== attacker.side && o.col === pos.col && o.row === pos.row);
      if (!splash) continue;
      let splashMsg = `【贯穿】${splash.name}`;
      const splashHit = Math.random() < acc * 0.6;
      if (splashHit) {
        const splashDmg = wd.damage * HEAVY_MG_PENETRATE_DMG * (0.7 + Math.random() * 0.6);
        const splashRes = applyBodyDamage(splash, splashDmg, { cause: 'bullet', ballistics: ammoKey });
        exposeUnit(splash, false);
        penetrateHits++;
        if (splashRes.dead) splashMsg += ` 被贯穿【${splashRes.label}】击毙！`;
        else {
          splashMsg += ` 被贯穿 -${Math.round(splashDmg)}HP【${splashRes.label}】`;
          if (splashRes.pneumothorax) splashMsg += ` 🫁 创伤性气胸！`;
        }
      } else splashMsg += ` 被贯穿射击擦过，未命中`;
      if (splash.alive && penetrateSupVal > 0) {
        splash.suppression = Math.min(150, splash.suppression + penetrateSupVal);
        const newLv = splash.suppressionLevel;
        if (newLv.level >= 3) { splash.san = Math.max(0, splash.san - newLv.sanDrain); exposeUnit(splash, false); }
      }
      log(splashMsg);
    }
    if (penetrateHits > 0) game._tutPenetrateHits = (game._tutPenetrateHits || 0) + penetrateHits;
  }

  if (hit && attacker.role === 'marksman' && target.isWounded) onSniperKill(target.side, attacker);
  if (target.alive && target.side === 'red' && attacker.role !== 'marksman') target.interruptedUntilRound = game.round + 1;
  if (hit && attacker.role === 'marksman' && !attacker.isAutoDMR) {
    if (target.isWounded) {
      attacker.dmrLocked = true;
      const sideLabel = attacker.side === 'blue' ? '蓝方' : '红方';
      log(`<span style="color:#f87171;font-weight:700;">⚠ ${sideLabel} ${attacker.name} 被锁定！</span>`);
    }
  }
  if (hit && attacker.role === 'marksman' && !game._tutSnipeKillDone) {
    game._tutSnipeKillDone = true;
    game._tutSnipeKillRound = game.round;
  }

  if (attacker.role === 'marksman' && !attacker.isAutoDMR) {
    if (attacker.boltAction) {
      attacker.boltCooldown = 2;
    } else {
      attacker.dmrCooldown = 1;
    }
  }

  checkVictory();
}
