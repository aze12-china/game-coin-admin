const STORAGE_KEY = "coin-admin-project-v1";
const CHANNELS = ["P通道", "马通道", "咖通道", "微通道", "宝通道", "卡通道"];
const DEFAULT_CHANNELS = ["微通道", "宝通道", "卡通道"];
const SLOT_CONFIG = [
  { key: "morning", name: "上午", start: 8, end: 12, className: "morning" },
  { key: "noon", name: "中午", start: 14, end: 17, className: "noon" },
  { key: "evening", name: "晚上", start: 19, end: 21, className: "evening" }
];

const $ = (selector) => document.querySelector(selector);
const fmt = (value) => Math.round(value).toLocaleString("zh-CN");
const dateKey = (date) => date.toISOString().slice(0, 10);

let project = null;

function mulberry32(seed) {
  return function random() {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(random, min, max) {
  return Math.floor(random() * (max - min + 1)) + min;
}

function pick(random, items) {
  return items[Math.floor(random() * items.length)];
}

function roundNatural(value, random) {
  const mode = random();
  if (mode < 0.25) return Math.max(100, Math.round(value / 1000) * 1000);
  if (mode < 0.62) return Math.max(100, Math.round(value / 100) * 100);
  return Math.max(100, Math.round(value / 10) * 10 + randInt(random, 0, 8));
}

function looseAmount(random, min = 280, max = 880) {
  let amount = randInt(random, min, max);
  if (amount % 10 === 0) amount += randInt(random, 1, 8);
  if (amount % 100 === 0) amount += randInt(random, 11, 88);
  return amount;
}

function normalizeAccountId(value, fallbackNumber) {
  const raw = String(value || "").trim().toUpperCase();
  if (raw) return raw.startsWith("A") ? raw : `A${raw}`;
  return `A${String(fallbackNumber).padStart(3, "0")}`;
}

function beijingNow() {
  return new Date(new Date().toLocaleString("en-US", { timeZone: "Asia/Shanghai" }));
}

function addDays(base, days) {
  const next = new Date(base);
  next.setDate(next.getDate() + days);
  return next;
}

function monthIndex(start, current) {
  return (current.getFullYear() - start.getFullYear()) * 12 + current.getMonth() - start.getMonth();
}

function buildDates(startDate, months) {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(start);
  end.setMonth(end.getMonth() + months);
  const dates = [];
  for (let cursor = new Date(start); cursor < end; cursor = addDays(cursor, 1)) {
    dates.push(dateKey(cursor));
  }
  return dates;
}

function generateInitialBalances(accountCount, avgInitial, minRetain, random) {
  const raw = Array.from({ length: accountCount }, () => avgInitial * (0.82 + random() * 0.36));
  const totalTarget = avgInitial * accountCount;
  const scale = totalTarget / raw.reduce((sum, value) => sum + value, 0);
  const balances = raw.map((value) => Math.max(minRetain * 6, Math.round((value * scale) / 100) * 100));
  balances[balances.length - 1] += totalTarget - balances.reduce((sum, value) => sum + value, 0);
  return balances;
}

function makeAccounts(settings, random) {
  const configs =
    settings.accountConfigs?.length > 0
      ? settings.accountConfigs
      : Array.from({ length: settings.teamSize }, (_, index) => ({
          id: `A${String(index + 1).padStart(3, "0")}`,
          ownerId: `P${String(index + 1).padStart(3, "0")}`,
          weight: 10,
          channels: [...DEFAULT_CHANNELS]
        }));
  const balances = generateInitialBalances(configs.length, settings.avgInitial, settings.minRetain, random);
  return configs.map((config, index) => ({
    id: config.id || `A${String(index + 1).padStart(3, "0")}`,
    ownerId: config.ownerId || `P${String(index + 1).padStart(3, "0")}`,
    initialBalance: balances[index],
    balance: balances[index],
    weight: Number(config.weight || 10),
    channels: config.channels?.length ? [...config.channels] : [...DEFAULT_CHANNELS]
  }));
}

function ownerIdsFromAccounts(accounts) {
  return [...new Set(accounts.map((account) => account.ownerId))].sort();
}

function accountsByOwner(accounts) {
  return accounts.reduce((groups, account) => {
    if (!groups[account.ownerId]) groups[account.ownerId] = [];
    groups[account.ownerId].push(account);
    return groups;
  }, {});
}

function splitTargetByWeights(total, ownerAccounts) {
  if (ownerAccounts.length === 1) return [total];
  const weights = ownerAccounts.map((account) => Math.max(0, Math.min(10, Number(account.weight || 0))));
  const weightSum = weights.reduce((sum, value) => sum + value, 0);
  const denominator = weightSum > 10 ? weightSum : 10;
  const values = weights.map((weight) => Math.floor((total * weight) / denominator));
  values[values.length - 1] += total - values.reduce((sum, value) => sum + value, 0);
  return values;
}

function monthlyTargets(totalTarget, months, monthlyMin, random) {
  const extra = totalTarget - monthlyMin * months;
  if (extra < 0) {
    throw new Error("三个月总量必须不低于 单月最低 x 周期月数。");
  }
  const weights = Array.from({ length: months }, () => 0.75 + random() * 0.9);
  const weightSum = weights.reduce((sum, value) => sum + value, 0);
  const targets = weights.map((weight) => monthlyMin + Math.floor((extra * weight) / weightSum));
  targets[targets.length - 1] += totalTarget - targets.reduce((sum, value) => sum + value, 0);
  return targets;
}

function sharedMonthlyTargets(settings, random) {
  const targets = monthlyTargets(settings.totalTarget, settings.months, settings.monthlyMin, random);
  if (settings.teamSize % 2 !== 0) {
    for (let i = 0; i < targets.length - 1; i += 1) {
      if (targets[i] % 2 !== 0) {
        targets[i] += 1;
        targets[targets.length - 1] -= 1;
      }
    }
    if (targets[targets.length - 1] % 2 !== 0) {
      targets[0] += 1;
      targets[targets.length - 1] -= 1;
    }
  }
  return targets;
}

function eligiblePayers(accounts, minRetain, amount) {
  return accounts.filter((account) => account.balance - amount >= minRetain);
}

function shuffled(random, items) {
  return [...items].sort(() => random() - 0.5);
}

function allPairs(accounts) {
  const pairs = [];
  for (let i = 0; i < accounts.length; i += 1) {
    for (let j = i + 1; j < accounts.length; j += 1) {
      if (accounts[i].ownerId !== accounts[j].ownerId) {
        pairs.push([accounts[i].id, accounts[j].id]);
      }
    }
  }
  return pairs;
}

function chooseDailyPairs(accounts, random, targetCount) {
  const accountMap = Object.fromEntries(accounts.map((account) => [account.id, account]));
  const counts = Object.fromEntries([...new Set(accounts.map((account) => account.ownerId))].map((ownerId) => [ownerId, 0]));
  const ownerTargets = Object.fromEntries([...new Set(accounts.map((account) => account.ownerId))].map((ownerId) => [ownerId, new Set()]));
  const available = shuffled(random, allPairs(accounts));
  const selected = [];
  const usedKeys = new Set();

  while (selected.length < targetCount && available.length) {
    available.sort((a, b) => {
      const aOwners = [accountMap[a[0]].ownerId, accountMap[a[1]].ownerId];
      const bOwners = [accountMap[b[0]].ownerId, accountMap[b[1]].ownerId];
      const aKey = aOwners.slice().sort().join("-");
      const bKey = bOwners.slice().sort().join("-");
      const aScore = counts[aOwners[0]] + counts[aOwners[1]] + (usedKeys.has(aKey) ? 3 : 0);
      const bScore = counts[bOwners[0]] + counts[bOwners[1]] + (usedKeys.has(bKey) ? 3 : 0);
      if (aScore !== bScore) return aScore - bScore;
      return random() - 0.5;
    });
    const pair = available.shift();
    const owners = [accountMap[pair[0]].ownerId, accountMap[pair[1]].ownerId];
    const ownerKey = owners.slice().sort().join("-");
    selected.push(pair);
    usedKeys.add(ownerKey);
    counts[owners[0]] += 1;
    counts[owners[1]] += 1;
    ownerTargets[owners[0]].add(owners[1]);
    ownerTargets[owners[1]].add(owners[0]);
  }

  return shuffled(random, selected);
}

function dailyPairCountSchedule(dayCount, teamSize, random) {
  const maxPairs = Math.max(1, (teamSize * (teamSize - 1)) / 2);
  const targetAvgPairs = (teamSize * Math.max(1, teamSize - 2)) / 2;
  const low = Math.max(1, Math.floor(targetAvgPairs * 0.82));
  const high = Math.min(maxPairs, Math.ceil(targetAvgPairs * 1.18));
  const targetTotal = Math.round(targetAvgPairs * dayCount);
  const counts = Array.from({ length: dayCount }, () => randInt(random, low, high));

  let diff = targetTotal - counts.reduce((sum, value) => sum + value, 0);
  let guard = 0;
  while (diff !== 0 && guard < dayCount * 20) {
    guard += 1;
    const idx = randInt(random, 0, counts.length - 1);
    if (diff > 0 && counts[idx] < high) {
      counts[idx] += 1;
      diff -= 1;
    } else if (diff < 0 && counts[idx] > low) {
      counts[idx] -= 1;
      diff += 1;
    }
  }

  if (new Set(counts).size === 1 && counts.length > 1) {
    counts[0] = Math.max(low, counts[0] - 1);
    counts[1] = Math.min(high, counts[1] + 1);
  }

  return shuffled(random, counts);
}

function chooseDirection(random, accountMap, aId, bId, amount, minRetain) {
  const a = accountMap[aId];
  const b = accountMap[bId];
  if (a.ownerId === b.ownerId) return [a, b];
  const aCanPay = a.balance - amount >= minRetain;
  const bCanPay = b.balance - amount >= minRetain;

  if (aCanPay && bCanPay) {
    if (Math.abs(a.balance - b.balance) > amount * 2) {
      return a.balance > b.balance ? [a, b] : [b, a];
    }
    return random() > 0.5 ? [a, b] : [b, a];
  }
  if (aCanPay) return [a, b];
  if (bCanPay) return [b, a];
  return a.balance > b.balance ? [a, b] : [b, a];
}

function pickChannel(random, from, to, channelUse) {
  const fromChannels = from.channels?.length ? from.channels : DEFAULT_CHANNELS;
  const toChannels = to.channels?.length ? to.channels : DEFAULT_CHANNELS;
  const shared = fromChannels.filter((channel) => toChannels.includes(channel));
  const pool = shared.length ? shared : fromChannels;
  return [...pool].sort((a, b) => {
    const scoreA = (channelUse[from.id]?.[a] || 0) + (channelUse[to.id]?.[a] || 0);
    const scoreB = (channelUse[from.id]?.[b] || 0) + (channelUse[to.id]?.[b] || 0);
    if (scoreA !== scoreB) return scoreA - scoreB;
    return random() - 0.5;
  })[0];
}

function ensureChannelUse(channelUseByDay, dayKey, accountIds) {
  if (!channelUseByDay[dayKey]) {
    channelUseByDay[dayKey] = Object.fromEntries(
      accountIds.map((id) => [id, Object.fromEntries(CHANNELS.map((channel) => [channel, 0]))])
    );
  }
  return channelUseByDay[dayKey];
}

function slotTime(random, index) {
  const slot = SLOT_CONFIG[index % SLOT_CONFIG.length];
  return {
    slot,
    time: `${String(randInt(random, slot.start, Math.max(slot.start, slot.end - 1))).padStart(2, "0")}:${String(randInt(random, 0, 59)).padStart(2, "0")}`
  };
}

function addTransaction({ random, transactions, plans, accountMap, dayKey, mIdx, pair, amount, minRetain, index, channelUseByDay }) {
  const [aId, bId] = pair;
  const [from, to] = chooseDirection(random, accountMap, aId, bId, amount, minRetain);
  const safeAmount = Math.min(amount, Math.max(0, from.balance - minRetain));
  if (safeAmount < 1) return 0;

  const { slot, time } = slotTime(random, index);
  const channelUse = ensureChannelUse(channelUseByDay || {}, dayKey, Object.keys(accountMap));
  const channel = pickChannel(random, from, to, channelUse);
  from.balance -= safeAmount;
  to.balance += safeAmount;
  channelUse[from.id][channel] += 1;
  channelUse[to.id][channel] += 1;
  [from.id, to.id].forEach((id) => {
    plans[id].totalVolume += safeAmount;
    plans[id].monthlyVolume[mIdx] += safeAmount;
  });
  transactions.push({
    id: `${dayKey}-${String(transactions.length + 1).padStart(5, "0")}`,
    date: dayKey,
    slot: slot.key,
    slotName: slot.name,
    slotClass: slot.className,
    time,
    from: from.id,
    to: to.id,
    amount: safeAmount,
    channel
  });
  return safeAmount;
}

function reconcileMonth({ random, accounts, accountMap, transactions, plans, settings, dayKey, mIdx }) {
  const deficits = Object.fromEntries(
    accounts.map((account) => [
      account.id,
      Math.max(0, plans[account.id].monthly[mIdx] - plans[account.id].monthlyVolume[mIdx])
    ])
  );
  let guard = 0;

  while (Object.values(deficits).some((value) => value > 0) && guard < accounts.length * accounts.length * 4) {
    guard += 1;
    const needers = accounts
      .map((account) => ({ id: account.id, deficit: deficits[account.id] }))
      .filter((item) => item.deficit > 0)
      .sort((a, b) => b.deficit - a.deficit);
    if (needers.length < 2) break;

    const a = needers[0];
    const b = pick(random, needers.slice(1, Math.min(5, needers.length)));
    const amount = Math.min(a.deficit, b.deficit);
    const paid = addTransaction({
      random,
      transactions,
      plans,
      accountMap,
      dayKey,
      mIdx,
      pair: [a.id, b.id],
      amount,
      minRetain: settings.minRetain,
      index: guard
    });
    if (paid <= 0) break;
    deficits[a.id] = Math.max(0, deficits[a.id] - paid);
    deficits[b.id] = Math.max(0, deficits[b.id] - paid);
  }
}

function generateProject(settings) {
  const random = mulberry32(Date.now() % 2147483647);
  const accounts = makeAccounts(settings, random);
  const accountMap = Object.fromEntries(accounts.map((account) => [account.id, account]));
  const ownerIds = ownerIdsFromAccounts(accounts);
  const ownerGroups = accountsByOwner(accounts);
  const dates = buildDates(settings.startDate, settings.months);
  const avgDailyParticipation = Math.max(1, ownerIds.length - 2);
  const transactions = [];
  const channelUseByDay = {};
  const sharedMonthly = sharedMonthlyTargets(settings, random);
  const plans = Object.fromEntries(accounts.map((account) => [account.id, { monthly: [], totalVolume: 0, monthlyVolume: [] }]));

  for (let mIdx = 0; mIdx < settings.months; mIdx += 1) {
    ownerIds.forEach((ownerId) => {
      const ownerAccounts = ownerGroups[ownerId];
      const splits = splitTargetByWeights(sharedMonthly[mIdx], ownerAccounts);
      ownerAccounts.forEach((account, index) => {
        plans[account.id].monthly[mIdx] = splits[index];
        plans[account.id].monthlyVolume[mIdx] = 0;
      });
    });
  }

  for (let mIdx = 0; mIdx < settings.months; mIdx += 1) {
    const monthDates = dates.filter((key) => {
      const start = new Date(`${settings.startDate}T00:00:00`);
      return monthIndex(start, new Date(`${key}T00:00:00`)) === mIdx;
    });
    const remaining = Object.fromEntries(accounts.map((account) => [account.id, plans[account.id].monthly[mIdx]]));
    const dailyCounts = dailyPairCountSchedule(monthDates.length, ownerIds.length, random);
    const monthlyBaseNeed = Math.max(...dailyCounts) * 10;
    if (settings.monthlyMin < monthlyBaseNeed) {
      throw new Error(`当前人数下，每月最低至少需要 ${fmt(monthlyBaseNeed)} 游戏币才能满足每日笔数。`);
    }
    const drafts = [];
    const edgeMap = new Map();

    monthDates.forEach((dayKey, dayIndex) => {
      const pairs = chooseDailyPairs(accounts, random, dailyCounts[dayIndex]);
      pairs.forEach((pair, index) => {
        const [aId, bId] = pair;
        const amount = Math.min(remaining[aId], remaining[bId], looseAmount(random, 286, 728));
        if (amount < 120) return;
        if (remaining[aId] < amount || remaining[bId] < amount) return;
        const { slot, time } = slotTime(random, index);
        const draft = {
          date: dayKey,
          slot: slot.key,
          slotName: slot.name,
          slotClass: slot.className,
          time,
          pair,
          amount
        };
        drafts.push(draft);
        const key = pair.slice().sort().join("-");
        if (!edgeMap.has(key)) edgeMap.set(key, []);
        edgeMap.get(key).push(draft);
        remaining[aId] -= amount;
        remaining[bId] -= amount;
      });
    });

    let guard = 0;
    while (Object.values(remaining).some((value) => value > 0) && guard < accounts.length * 1000) {
      guard += 1;
      const needers = accounts
        .map((account) => ({ id: account.id, value: remaining[account.id] }))
        .filter((item) => item.value > 0)
        .sort((a, b) => b.value - a.value);
      if (needers.length < 2) break;

      const a = needers[0];
      const b =
        needers.find((item) => accountMap[item.id].ownerId !== accountMap[a.id].ownerId && edgeMap.has([a.id, item.id].sort().join("-"))) ||
        needers.find((item) => accountMap[item.id].ownerId !== accountMap[a.id].ownerId);
      if (!b) break;
      const key = [a.id, b.id].sort().join("-");
      if (!edgeMap.has(key)) {
        const dayKey = pick(random, monthDates);
        const { slot, time } = slotTime(random, drafts.length);
        const draft = {
          date: dayKey,
          slot: slot.key,
          slotName: slot.name,
          slotClass: slot.className,
          time,
          pair: [a.id, b.id],
          amount: 0
        };
        drafts.push(draft);
        edgeMap.set(key, [draft]);
      }
      const bucket = edgeMap.get(key);
      const draft = pick(random, bucket);
      const pairNeed = Math.min(a.value, b.value);
      let addAmount = pairNeed < 280 ? pairNeed : Math.min(pairNeed, looseAmount(random, 356, 7688));
      if (needers.length > 2 && b.value > 500 && a.value > b.value && addAmount >= b.value) {
        addAmount = Math.max(0, b.value - looseAmount(random, 131, 688));
      }
      if (addAmount <= 0) addAmount = Math.min(a.value, b.value);
      draft.amount += addAmount;
      remaining[a.id] -= addAmount;
      remaining[b.id] -= addAmount;
    }

    drafts.forEach((draft, index) => {
      const [aId, bId] = draft.pair;
      const [from, to] = chooseDirection(random, accountMap, aId, bId, draft.amount, settings.minRetain);
      const channelUse = ensureChannelUse(channelUseByDay, draft.date, accounts.map((account) => account.id));
      const channel = pickChannel(random, from, to, channelUse);
      from.balance -= draft.amount;
      to.balance += draft.amount;
      channelUse[from.id][channel] += 1;
      channelUse[to.id][channel] += 1;
      [from.id, to.id].forEach((id) => {
        plans[id].totalVolume += draft.amount;
        plans[id].monthlyVolume[mIdx] += draft.amount;
      });
      transactions.push({
        id: `${draft.date}-${String(transactions.length + index + 1).padStart(5, "0")}`,
        date: draft.date,
        slot: draft.slot,
        slotName: draft.slotName,
        slotClass: draft.slotClass,
        time: draft.time,
        from: from.id,
        to: to.id,
        amount: draft.amount,
        channel,
        executedAt: "",
        pendingConfirmAt: ""
      });
    });
  }

  const ownerVolumes = Object.fromEntries(ownerIds.map((ownerId) => [ownerId, 0]));
  Object.entries(plans).forEach(([accountId, plan]) => {
    ownerVolumes[accountMap[accountId].ownerId] += plan.totalVolume;
  });
  const minVolume = Math.min(...Object.values(ownerVolumes));
  const maxVolume = Math.max(...Object.values(ownerVolumes));
  accounts.forEach((account) => {
    account.balance = account.initialBalance;
  });

  return {
    settings,
    accounts,
    transactions: transactions.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`)),
    plans,
    dates,
    avgDailyParticipation,
    audit: {
      totalFunds: accounts.reduce((sum, account) => sum + account.initialBalance, 0),
      initialFunds: accounts.reduce((sum, account) => sum + account.initialBalance, 0),
      minVolume,
      maxVolume,
      ownerVolumes,
      exact: minVolume === maxVolume && minVolume === settings.totalTarget
    }
  };
}

function transactionsForDate(dayKey) {
  return project ? project.transactions.filter((tx) => tx.date === dayKey) : [];
}

function executedTransactionsThrough(dayKey) {
  if (!project) return [];
  return project.transactions.filter((tx) => tx.executedAt && tx.date <= dayKey);
}

function realtimeBalances(dayKey) {
  const balances = Object.fromEntries(project.accounts.map((account) => [account.id, account.initialBalance]));
  executedTransactionsThrough(dayKey).forEach((tx) => {
    balances[tx.from] = Math.max(0, balances[tx.from] - tx.amount);
    balances[tx.to] += tx.amount;
  });
  return balances;
}

function startTransaction(txId) {
  const tx = project.transactions.find((item) => item.id === txId);
  if (!tx || tx.executedAt || tx.pendingConfirmAt) return;
  tx.pendingConfirmAt = new Date().toISOString();
  renderAll();
}

function confirmTransaction(txId) {
  const tx = project.transactions.find((item) => item.id === txId);
  if (!tx || tx.executedAt) return;
  const balances = realtimeBalances(tx.date);
  if ((balances[tx.from] || 0) < tx.amount) {
    alert(`${tx.from} 当前余额不足，不能确认完成这笔交易，余额最低必须为 0。`);
    return;
  }
  tx.executedAt = new Date().toISOString();
  renderAll();
}

function accountCode(id) {
  return id.replace(/^A/, "");
}

function formatInstruction(tx) {
  return `${accountCode(tx.from)} ${tx.slotName}${tx.time}往${accountCode(tx.to)}交易${fmt(tx.amount)}游戏币，选择${tx.channel || "微通道"}`;
}

function projectAccountConfigs() {
  return project.accounts.map((account) => ({
    id: account.id,
    ownerId: account.ownerId,
    weight: Number(account.weight || 10),
    channels: account.channels?.length ? account.channels : [...DEFAULT_CHANNELS]
  }));
}

function nextAccountId(accountConfigs) {
  const nextNumber = Math.max(0, ...accountConfigs.map((account) => Number(String(account.id).replace(/\D/g, "")) || 0)) + 1;
  return `A${String(nextNumber).padStart(3, "0")}`;
}

function nextOwnerId(accountConfigs) {
  const nextNumber = Math.max(0, ...ownerIdsFromAccounts(accountConfigs).map((ownerId) => Number(String(ownerId).replace(/\D/g, "")) || 0)) + 1;
  return `P${String(nextNumber).padStart(3, "0")}`;
}

function uniqueAccountId(accountConfigs, desired, currentId = "") {
  const normalized = normalizeAccountId(desired, Number(String(currentId).replace(/\D/g, "")) || 1);
  const used = new Set(accountConfigs.filter((account) => account.id !== currentId).map((account) => account.id));
  if (!used.has(normalized)) return normalized;
  let index = 2;
  while (used.has(`${normalized}-${index}`)) index += 1;
  return `${normalized}-${index}`;
}

function regenerateWithAccounts(accountConfigs) {
  const settings = {
    ...project.settings,
    teamSize: ownerIdsFromAccounts(accountConfigs).length,
    accountConfigs
  };
  project = generateProject(settings);
  renderDateOptions();
  renderAll();
}

function reassignChannels() {
  if (!project) return;
  const random = mulberry32(Date.now() % 2147483647);
  const accountMap = Object.fromEntries(project.accounts.map((account) => [account.id, account]));
  const channelUseByDay = {};
  project.transactions.forEach((tx) => {
    const channelUse = ensureChannelUse(channelUseByDay, tx.date, project.accounts.map((account) => account.id));
    const from = accountMap[tx.from];
    const to = accountMap[tx.to];
    const channel = pickChannel(random, from, to, channelUse);
    tx.channel = channel;
    channelUse[tx.from][channel] += 1;
    channelUse[tx.to][channel] += 1;
  });
}

function statsForDate(dayKey) {
  const balances = realtimeBalances(dayKey);
  const stats = Object.fromEntries(
    project.accounts.map((account) => [
      account.id,
      {
        count: 0,
        in: 0,
        out: 0,
        balance: balances[account.id] ?? account.initialBalance,
        channels: Object.fromEntries(CHANNELS.map((channel) => [channel, 0]))
      }
    ])
  );
  project.transactions
    .filter((tx) => tx.executedAt && tx.date === dayKey)
    .forEach((tx) => {
      stats[tx.from].count += 1;
      stats[tx.to].count += 1;
      stats[tx.from].out += tx.amount;
      stats[tx.to].in += tx.amount;
      stats[tx.from].channels[tx.channel || "微通道"] += 1;
      stats[tx.to].channels[tx.channel || "微通道"] += 1;
    });
  return stats;
}

function transactionStatus(tx) {
  if (tx.executedAt) return "done";
  if (tx.pendingConfirmAt) return "confirming";
  const now = beijingNow();
  const today = dateKey(now);
  if (tx.date < today) return "expired";
  if (tx.date > today) return "pending";
  const [hour, minute] = tx.time.split(":").map(Number);
  const due = new Date(now);
  due.setHours(hour, minute, 0, 0);
  if (now >= due) return "due";
  return "pending";
}

function renderDateOptions() {
  const picker = $("#datePicker");
  picker.innerHTML = "";
  if (!project) return;
  const today = dateKey(beijingNow());
  project.dates.forEach((key) => {
    const option = document.createElement("option");
    option.value = key;
    option.textContent = key;
    picker.appendChild(option);
  });
  picker.value = project.dates.includes(today) ? today : project.dates[0];
}

function renderSchedule() {
  if (!project) return;
  const dayKey = $("#datePicker").value;
  const rows = transactionsForDate(dayKey);
  const body = $("#scheduleBody");
  $("#scheduleTitle").textContent = `${dayKey} 指令，共 ${rows.length} 笔`;
  body.innerHTML = rows
    .map((tx) => {
      const status = transactionStatus(tx);
      const statusText =
        status === "done"
          ? "已完成"
          : status === "confirming"
            ? "待确认"
            : status === "expired"
              ? "已过时段"
              : status === "due"
                ? "应执行"
                : "待执行";
      const action =
        status === "due"
          ? `<button class="execute-btn" type="button" data-start="${tx.id}">应执行</button>`
          : status === "confirming"
            ? `<span class="status due">待确认</span><button class="execute-btn confirm-btn" type="button" data-confirm="${tx.id}">确认完成</button>`
            : `<span class="status ${status === "expired" ? "" : status}">${statusText}</span>`;
      return `<tr>
        <td><i class="dot ${tx.slotClass}"></i>${tx.slotName} ${tx.time}</td>
        <td>${tx.from}</td>
        <td>${tx.to}</td>
        <td class="amount">${fmt(tx.amount)}</td>
        <td><span class="channel-pill">${tx.channel || "微通道"}</span></td>
        <td>${action}</td>
      </tr>`;
    })
    .join("");
  renderAccountCards(dayKey);
}

function renderAccountCards(dayKey) {
  const stats = statsForDate(dayKey);
  $("#accountCards").innerHTML = project.accounts
    .map((account) => {
      const item = stats[account.id];
      const avgTarget = project.avgDailyParticipation || project.minDailyParticipation || Math.max(1, project.settings.teamSize - 2);
      const isBusyDay = item.count > avgTarget;
      const isQuietDay = item.count < avgTarget;
      return `<article class="account-card">
        <header>
          <strong>${account.id}</strong>
          <span class="status ${isBusyDay ? "due" : isQuietDay ? "" : "done"}">今日 ${item.count} 笔</span>
        </header>
        <div class="mini-row">
          <span>余额<b>${fmt(item.balance)}</b></span>
          <span>今日进入<b>${fmt(item.in)}</b></span>
          <span>今日出去<b>${fmt(item.out)}</b></span>
        </div>
        <div class="channel-line">今日已执行 ${item.count} 笔</div>
        <div class="channel-line">${Object.entries(item.channels)
          .filter(([, count]) => count > 0)
          .map(([channel, count]) => `${channel} ${count}`)
          .join(" · ")}</div>
      </article>`;
    })
    .join("");
}

function renderAccounts() {
  if (!project) return;
  const selectedDate = $("#datePicker").value || project.dates[0];
  const stats = statsForDate(selectedDate);
  $("#accountBody").innerHTML = project.accounts
    .map((account) => {
      const plan = project.plans[account.id];
      const currentMonth = monthIndex(
        new Date(`${project.settings.startDate}T00:00:00`),
        new Date(`${selectedDate}T00:00:00`)
      );
      const avgCount =
        project.dates.reduce((sum, key) => {
          const daily = statsForDate(key)[account.id];
          return sum + daily.count;
        }, 0) / project.dates.length;
      return `<tr>
        <td>${account.id}</td>
        <td>${account.ownerId}</td>
        <td>${fmt(account.initialBalance)}</td>
        <td>${fmt(stats[account.id].balance)}</td>
        <td>${Number(account.weight || 10)} 成</td>
        <td>${(account.channels || DEFAULT_CHANNELS).join(" / ")}</td>
        <td>${fmt(plan.monthlyVolume[currentMonth] || 0)}</td>
        <td>${fmt(plan.totalVolume)}</td>
        <td>${avgCount.toFixed(1)} 笔</td>
      </tr>`;
    })
    .join("");
  const spread = project.audit.maxVolume - project.audit.minVolume;
  const exactText = project.audit.exact ? "单人周期总额完全一致" : `单人周期总额差 ${fmt(spread)}`;
  const avgTarget = project.avgDailyParticipation || project.minDailyParticipation || Math.max(1, project.settings.teamSize - 2);
  $("#auditText").textContent = `单人日均参与目标 ${avgTarget} 笔；每天笔数有多有少；${exactText}；总资金守恒 ${fmt(project.audit.totalFunds)}。`;
}

function renderKpis() {
  if (!project) return;
  const dayKey = $("#datePicker").value || project.dates[0];
  const dailyVolume = transactionsForDate(dayKey)
    .filter((tx) => tx.executedAt)
    .reduce((sum, tx) => sum + tx.amount, 0);
  const spread = project.audit.maxVolume - project.audit.minVolume;
  const consistency = project.audit.exact ? 100 : Math.max(0, 100 - (spread / Math.max(1, project.settings.totalTarget)) * 100);
  $("#kpiAccounts").textContent = project.accounts.length;
  $("#kpiFunds").textContent = fmt(Object.values(realtimeBalances(dayKey)).reduce((sum, value) => sum + value, 0));
  $("#kpiDailyVolume").textContent = fmt(dailyVolume);
  $("#kpiConsistency").textContent = `${consistency.toFixed(1)}%`;
}

function renderNotice() {
  if (!project) return;
  const now = beijingNow();
  const today = dateKey(now);
  const todayRows = transactionsForDate(today);
  const dueRows = todayRows.filter((tx) => transactionStatus(tx) === "due");
  const nextRows = todayRows.filter((tx) => transactionStatus(tx) === "pending");
  const noticeBand = $("#noticeBand");
  if (dueRows.length) {
    const latest = dueRows[dueRows.length - 1];
    noticeBand.classList.add("active");
    $("#noticeTitle").textContent = `现在应执行 ${latest.slotName} 指令`;
    $("#noticeDetail").textContent = `${formatInstruction(latest)}；今日待执行 ${dueRows.length} 笔，点击应执行后进入待确认，确认完成后才计入实时账户数据。`;
    return;
  }
  noticeBand.classList.remove("active");
  if (nextRows.length) {
    const next = nextRows[0];
    $("#noticeTitle").textContent = `下一笔 ${next.slotName} ${next.time}`;
    $("#noticeDetail").textContent = formatInstruction(next);
  } else {
    $("#noticeTitle").textContent = "今日指令已全部过时段";
    $("#noticeDetail").textContent = "请选择其他日期查看计划，或重新生成项目。";
  }
}

function renderAll() {
  if (!project) return;
  window.__coinProject = project;
  renderChannelEditor();
  renderSystemSummary();
  renderSchedule();
  renderAccounts();
  renderKpis();
  renderNotice();
  localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
}

function renderSystemSummary() {
  const ownerCount = ownerIdsFromAccounts(project.accounts).length;
  const accountCount = project.accounts.length;
  const avgTarget = project.avgDailyParticipation || Math.max(1, ownerCount - 2);
  $("#systemSummary").textContent =
    `这是一个游戏币项目后台管理系统，可按真实人员建立归属关系，并为每个人名下增加多个账号；每个账号支持设置通道和权重，权重按 10 成分配该人员名下账号交易额，例如权重 8 表示占该人员总交易额的 80%。系统会自动生成北京时间上午、中午、晚上分布的随机交易计划，交易金额有大有小、每天笔数有多有少，单人日均参与目标为总人数减 2；同一归属账号之间禁止互转，并尽量错开同归属账号的交易时间和对象。系统同时保证每个人在周期内所有账号合计交易总额与其他人一致、每月至少达到设置的最低交易量，持续计算账号余额、项目总资金、每日通知指令，并在到点时提示类似“001 上午08:30往003交易xxxx游戏币，选择微通道”的执行信息。当前项目共有 ${ownerCount} 人、${accountCount} 个账号，日均目标 ${avgTarget} 笔/人。`;
}

function renderChannelEditor() {
  const editor = $("#channelEditor");
  if (!project) {
    editor.innerHTML = `<p class="empty-note">生成项目后可调整每个账号通道。</p>`;
    return;
  }
  const accounts = [...project.accounts].sort((a, b) => `${a.ownerId}-${a.id}`.localeCompare(`${b.ownerId}-${b.id}`));
  editor.innerHTML = accounts
    .reduce((html, account, index, list) => {
      const isFirst = index === 0 || list[index - 1].ownerId !== account.ownerId;
      const ownerHeader = isFirst
        ? `<div class="owner-block">
            <div class="owner-head">
              <strong>${account.ownerId}</strong>
              <span class="empty-note">权重合计 ${list
                .filter((item) => item.ownerId === account.ownerId)
                .reduce((sum, item) => sum + Number(item.weight || 0), 0)} / 10；不提供删除</span>
            </div>
            <div class="owner-actions">
              <input class="new-account-code" data-owner="${account.ownerId}" placeholder="新增账号代号，如 A019" />
              <button class="secondary add-account" type="button" data-owner="${account.ownerId}">增加账号</button>
            </div>`
        : "";
      const isLast = index === list.length - 1 || list[index + 1].ownerId !== account.ownerId;
      const row = `<div class="channel-row" data-account="${account.id}">
          <header><span>${account.id}</span><small>${(account.channels || DEFAULT_CHANNELS).length} 个通道</small></header>
          <div class="weight-row">
            <span>代号</span>
            <input class="account-code-input" value="${account.id}" />
            <span>权重</span>
            <input class="weight-input" type="number" min="0" max="10" step="0.5" value="${Number(account.weight || 10)}" />
          </div>
          <div class="channel-checks">
            ${CHANNELS.map(
              (channel) => `<label><input type="checkbox" value="${channel}" ${
                (account.channels || DEFAULT_CHANNELS).includes(channel) ? "checked" : ""
              } />${channel.replace("通道", "")}</label>`
            ).join("")}
          </div>
        </div>`;
      return `${html}${ownerHeader}${row}${isLast ? "</div>" : ""}`;
    }, "");
}

function initForm() {
  const form = $("#settingsForm");
  const today = dateKey(beijingNow());
  form.startDate.value = today;
  const updateDailyRule = () => {
    $("#dailyRule").value = `自动：单人日均 ${Math.max(1, Number(form.teamSize.value) - 2)} 笔`;
  };
  form.teamSize.addEventListener("input", updateDailyRule);
  updateDailyRule();
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const settings = {
      projectName: data.get("projectName").trim() || "未命名项目",
      teamSize: Number(data.get("teamSize")),
      months: Number(data.get("months")),
      avgInitial: Number(data.get("avgInitial")),
      minRetain: Number(data.get("minRetain")),
      monthlyMin: Number(data.get("monthlyMin")),
      totalTarget: Number(data.get("totalTarget")),
      startDate: data.get("startDate")
    };
    try {
      project = generateProject(settings);
      renderDateOptions();
      renderAll();
    } catch (error) {
      alert(error.message);
    }
  });
}

function initActions() {
  $("#datePicker").addEventListener("change", renderAll);
  $("#scheduleBody").addEventListener("click", (event) => {
    const startButton = event.target.closest("[data-start]");
    if (startButton) {
      startTransaction(startButton.dataset.start);
      return;
    }
    const confirmButton = event.target.closest("[data-confirm]");
    if (confirmButton) {
      confirmTransaction(confirmButton.dataset.confirm);
    }
  });
  $("#addOwnerButton").addEventListener("click", () => {
    if (!project) {
      alert("请先生成项目，再增加人员。");
      return;
    }
    const accountConfigs = projectAccountConfigs();
    const ownerId = nextOwnerId(accountConfigs);
    accountConfigs.push({
      id: nextAccountId(accountConfigs),
      ownerId,
      weight: 10,
      channels: [...DEFAULT_CHANNELS]
    });
    regenerateWithAccounts(accountConfigs);
  });
  $("#channelEditor").addEventListener("change", (event) => {
    if (!project) return;
    const row = event.target.closest(".channel-row");
    if (!row) return;
    const account = project.accounts.find((item) => item.id === row.dataset.account);
    if (!account) return;

    if (event.target.type === "checkbox") {
      const checked = [...row.querySelectorAll('.channel-checks input:checked')].map((input) => input.value);
      account.channels = checked.length ? checked : [...DEFAULT_CHANNELS];
      reassignChannels();
      renderAll();
      return;
    }

    const accountConfigs = projectAccountConfigs();
    const config = accountConfigs.find((item) => item.id === account.id);
    if (event.target.classList.contains("weight-input")) {
      config.weight = Math.max(0, Math.min(10, Number(event.target.value || 0)));
      regenerateWithAccounts(accountConfigs);
      return;
    }
    if (event.target.classList.contains("account-code-input")) {
      config.id = uniqueAccountId(accountConfigs, event.target.value, account.id);
      regenerateWithAccounts(accountConfigs);
    }
  });
  $("#channelEditor").addEventListener("click", (event) => {
    const button = event.target.closest(".add-account");
    if (!project || !button) return;
    const accountConfigs = projectAccountConfigs();
    const ownerBlock = button.closest(".owner-block");
    const codeInput = ownerBlock?.querySelector(".new-account-code");
    const desiredId = codeInput?.value || nextAccountId(accountConfigs);
    accountConfigs.push({
      id: uniqueAccountId(accountConfigs, desiredId),
      ownerId: button.dataset.owner,
      weight: 0,
      channels: [...DEFAULT_CHANNELS]
    });
    regenerateWithAccounts(accountConfigs);
  });
  $("#exportButton").addEventListener("click", () => {
    if (!project) return;
    const blob = new Blob([JSON.stringify(project, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${project.settings.projectName}-交易计划.json`;
    link.click();
    URL.revokeObjectURL(url);
  });
  $("#notifyButton").addEventListener("click", async () => {
    if (!("Notification" in window)) {
      alert("当前浏览器不支持桌面通知，页面内通知仍可使用。");
      return;
    }
    const permission = await Notification.requestPermission();
    $("#notifyButton").textContent = permission === "granted" ? "通知已开启" : "开启通知";
  });
}

function tick() {
  const now = beijingNow();
  $("#beijingClock").textContent = now.toLocaleTimeString("zh-CN", { hour12: false });
  if (project) {
    renderNotice();
    renderSchedule();
    if ("Notification" in window && Notification.permission === "granted") {
      const due = transactionsForDate(dateKey(now)).find((tx) => transactionStatus(tx) === "due" && !tx.notified);
      if (due) {
        due.notified = true;
        new Notification("游戏币交易指令", {
          body: formatInstruction(due)
        });
        localStorage.setItem(STORAGE_KEY, JSON.stringify(project));
      }
    }
  }
}

function restore() {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return;
  try {
    project = JSON.parse(raw);
    project.accounts.forEach((account) => {
      account.ownerId = account.ownerId || account.id;
      account.weight = Number(account.weight || 10);
      account.channels = account.channels?.length ? account.channels : [...DEFAULT_CHANNELS];
    });
    project.transactions.forEach((tx) => {
      tx.channel = tx.channel || "微通道";
      tx.executedAt = tx.executedAt || "";
      tx.pendingConfirmAt = tx.pendingConfirmAt || "";
    });
    project.avgDailyParticipation =
      project.avgDailyParticipation || project.minDailyParticipation || Math.max(1, project.settings.teamSize - 2);
    renderDateOptions();
    renderAll();
  } catch {
    localStorage.removeItem(STORAGE_KEY);
  }
}

initForm();
initActions();
restore();
tick();
setInterval(tick, 1000);
