import { isFinishedMatch } from './summary.js';
import type { Player, RoundResult, EventDef } from '../types.js';
import { validateAiEvents } from '../validation/guard.js';
import { derivePlayerTeamIdentities } from '../engine/teamIdentity.js';

export interface AiEventGenInput {
  player: Player;
  recentHistory: RoundResult[];
  gaps: EventGap[];
  worldStorylines?: string[];
}

export interface EventGap {
  category: string;
  reason: string;
  urgency: 1 | 2 | 3;
  suggestedTone: string;
}

export function analyzeEventGaps(player: Player, recentHistory: RoundResult[]): EventGap[] {
  const gaps: EventGap[] = [];
  const recentTypes = new Set(recentHistory.slice(-5).map((r) => r.eventType as string));

  if (player.stress > 80 && !recentTypes.has('stress')) {
    gaps.push({ category: 'stress', reason: '压力连续高位但近期无压力事件', urgency: 3, suggestedTone: '崩溃边缘的抉择' });
  }

  if (player.team && player.teamTrust < 30 && !recentTypes.has('team')) {
    gaps.push({ category: 'team', reason: '队内信任度极低但无团队事件', urgency: 2, suggestedTone: '裂痕与修补' });
  }

  if (player.fame > 50 && !recentTypes.has('media')) {
    gaps.push({ category: 'media', reason: '高名气但无媒体关注事件', urgency: 1, suggestedTone: '聚光灯下的压力' });
  }

  const lastMatch = [...recentHistory].reverse().find(isFinishedMatch);
  if (lastMatch && !lastMatch.success && !recentTypes.has('life')) {
    gaps.push({ category: 'life', reason: '赛事失利后缺乏生活/心理恢复事件', urgency: 2, suggestedTone: '低谷中的转机' });
  }

  if (player.volatile.fatigue > 80 && !recentTypes.has('life')) {
    gaps.push({ category: 'life', reason: '极度疲劳但无休养相关事件', urgency: 2, suggestedTone: '身体发出的警告' });
  }

  if (player.rivals.some(r => r.clubId) && !recentTypes.has('rival')) {
    gaps.push({ category: 'rival', reason: '有宿敌但近期无对抗事件', urgency: 1, suggestedTone: '暗流涌动的对手' });
  }

  return gaps.sort((a, b) => b.urgency - a.urgency);
}

export function buildEventGenPrompt(input: AiEventGenInput): string {
  const { player, recentHistory, gaps, worldStorylines = [] } = input;
  const topGap = gaps[0];

  const recentSummary = recentHistory.slice(-3).map((r) => {
    const preview = r.narrative.length > 20 ? r.narrative.slice(0, 20) + '…' : r.narrative;
    return `[${r.success ? '顺利' : '遇阻'}] ${r.eventTitle} — ${preview}`;
  }).join('\n') || '暂无近期战绩';
  const playerIdentities = player.roster ? derivePlayerTeamIdentities(player, player.roster) : [];
  const playerIdentityLabel = player.visibleTeamIdentity ?? (playerIdentities.join('/') || 'ordinary');
  const teammateIdentities = (player.roster ?? [])
    .map((tm) => `${tm.name}:${tm.visibleIdentity ?? 'unknown'}`)
    .join('、') || '无';

  return [
    '你是 CS2 电竞生涯的事件设计师。根据玩家当前状态，设计 2-3 个贴合的随机事件。',
    '',
    '【当前缺口分析】',
    ...(topGap ? [
      `最紧急：${topGap.category} — ${topGap.reason}`,
      `建议基调：${topGap.suggestedTone}`,
    ] : ['当前状态平衡，生成日常向事件即可。']),
    '',
    '【玩家状态】',
    `阶段：${player.stage}，回合：${player.round}`,
    `压力：${player.stress}，名气：${player.fame}`,
    `手感：${player.volatile.feel}，心态波动：${player.volatile.tilt}，疲劳：${player.volatile.fatigue}`,
    `生活状态：${player.stats.money < 10 ? '手头紧张' : player.stats.money < 200 ? '日常开支有保障' : '有一定积蓄'}`,
    ...(player.investment?.news ? [`本周行业信息：${player.investment.news}`] : []),
    ...(player.team ? [`战队：${player.team.name}（信任度 ${player.teamTrust}）`] : ['当前无战队']),
    ...(player.team ? [
      `队内定位：${player.team.teamStatus ?? 'starter'}`,
      `玩家队内身份：${playerIdentityLabel}`,
      `队友可见身份：${teammateIdentities}`,
    ] : []),
    '',
    ...(player.pendingMatch?.rivalry ? [`本场真实交锋背景：${player.pendingMatch.rivalry}`] : []),
    '- 只有本场提供了交锋背景才能写双方的旧事。不得编造结怨原因、恶意行为、球员动机或未结算的赛果。',
    '【最近事件】',
    recentSummary,
    ...(worldStorylines.length > 0 ? [
      '',
      '【世界战队故事线】',
      ...worldStorylines.slice(0, 6),
      '媒体爆料暂未获证实，不能提前确认撤资或解散。不得编造财务数字、经营状态或俱乐部公告。',
      '官号互动和评选争论只是观点。不得改写年度排名，虚构选手私生活，或把约战当成已经安排或打完的比赛。',
      '这些故事线只能作为背景和事件氛围，不允许直接改写世界战队状态。',
    ] : []),
    '',
    '【设计要求】',
    '- 只生成 1 个简短的单步事件，恰好两种选择。必须包含：id, type, title, narrative, stages, difficulty, choices(2个)',
    `- type 必须是以下之一：life / media / stress / rival / team / tournament-context`,
    '- 如果玩家有 pendingMatch，优先生成 tournament-context；必须包含 contextPhase:["pre-match"] 或 ["post-match"]，并包含 triggerReason',
    '- tournament-context 只能写赛前准备、赛后复盘、媒体、更衣室和个人压力；禁止写正在比赛中的内容',
    '- stages 必须包含当前阶段',
    '- difficulty 范围 0-10',
    '- narrative 使用第二人称"你"，20-120字',
    '- 每个 choice 必须包含：id, label, description, check, success, failure',
    '- choices 的 description 是按钮说明，5-80字，必须使用第二人称"你"',
    '- success / failure 的 narrative 使用第二人称"你"，5-80字',
    '- 每个 choice 必须包含 check 字段，格式为 {"primary": "属性名", "dc": 数字}',
    '- primary 可选属性：intelligence / agility / experience / money / mentality / constitution',
    '- dc 范围 4-16',
    '- 不写 coreGrowth，训练和比赛才结算能力成长',
    '- stateDelta 可包含 stress(-10 到 10), fatigue(-20 到 20), feel(-2 到 2), tilt(-2 到 2)',
    '- 不写 resourceDelta，不得发钱、扣钱、改声望或承诺奖励，只写情境和状态变化。不要虚构伤病、签约、赛果或真实人名',
    '- 禁止修改 stage、tags 等元数据',
    '- 队内政治事件必须尊重身份：普通选手只能站队/调停/沉默，不能决定训练方向、换人、转会、合同或预算',
    '- 明星选手只能表达资源倾斜、自由度或阵容分工建议；不能直接点名签人或踢人',
    '- 队内指挥只能影响战术、默认配合和沟通；不能生成经理权限',
    '- trial/rotation 队内定位下，事件语气要体现试训或轮换的不确定性',
    '- id 必须以 ai- 开头，后面接小写字母和连字符',
    '- 如果生成多步骤 AI 事件，只允许 sequenceType 为 family-crisis / team-conflict / tournament-context',
    '- 多步骤 AI 事件必须包含 maxSteps(1-4) 和 steps 数组；steps 中每步包含 title、narrative、choices',
    '- 多步骤 AI 事件不能代替比赛结算，不能包含 tournament-* 比赛结果，不能修改 stage',
    '',
    '严格输出 JSON 数组，不加任何其他内容：',
    '[{"id":"ai-example","type":"life","title":"...","narrative":"...","stages":["rookie"],"difficulty":3,"choices":[{"id":"c1","label":"...","description":"...","check":{"primary":"mentality","dc":8},"success":{"narrative":"...","stateDelta":{"stress":-2}},"failure":{"narrative":"...","stateDelta":{"stress":2}}}]}]',
    '[{"id":"ai-tournament-example","type":"tournament-context","contextPhase":["pre-match"],"triggerReason":"当前有报名赛事且压力偏高","title":"...","narrative":"...","stages":["youth"],"difficulty":3,"choices":[{"id":"c1","label":"...","description":"...","check":{"primary":"mentality","dc":8},"success":{"narrative":"...","stateDelta":{"stress":-3}},"failure":{"narrative":"...","stateDelta":{"stress":4}}}]}]',
  ].join('\n');
}

export function extractJsonArray(text: string | null): unknown[] | null {
  if (!text) return null;
  const clean = stripCodeFence(text.trim());
  return parseJsonArrayCandidate(clean) ??
    parseEmbeddedJson(clean, '[') ??
    parseEmbeddedJson(clean, '{');
}

function stripCodeFence(text: string): string {
  return text
    .replace(/^```(?:json|javascript|js)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
}

function parseJsonArrayCandidate(text: string, depth = 0): unknown[] | null {
  if (depth > 2) return null;
  try {
    const raw = JSON.parse(text) as unknown;
    if (isEventLikeArray(raw)) return raw;
    if (typeof raw === 'string') return parseJsonArrayCandidate(stripCodeFence(raw.trim()), depth + 1);
    if (raw && typeof raw === 'object') {
      const obj = raw as Record<string, unknown>;
      const arr = obj.events ?? obj.items ?? obj.data ?? obj.result;
      if (isEventLikeArray(arr)) return arr;
      if (typeof arr === 'string') return parseJsonArrayCandidate(stripCodeFence(arr.trim()), depth + 1);
      if (isEventLikeObject(obj)) return [obj];
    }
    return null;
  } catch {
    return null;
  }
}

function isEventLikeArray(v: unknown): v is unknown[] {
  return Array.isArray(v) && v.length > 0 && v.every(isEventLikeObject);
}

function isEventLikeObject(v: unknown): v is Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const obj = v as Record<string, unknown>;
  return typeof obj.id === 'string' &&
    typeof obj.type === 'string' &&
    typeof obj.title === 'string' &&
    typeof obj.narrative === 'string' &&
    Array.isArray(obj.stages) &&
    Array.isArray(obj.choices);
}

function parseEmbeddedJson(text: string, opener: '[' | '{'): unknown[] | null {
  const closer = opener === '[' ? ']' : '}';
  for (let start = text.indexOf(opener); start >= 0; start = text.indexOf(opener, start + 1)) {
    const candidate = readBalancedJson(text, start, opener, closer);
    if (!candidate) continue;
    const parsed = parseJsonArrayCandidate(candidate);
    if (parsed) return parsed;
  }
  return null;
}

function readBalancedJson(text: string, start: number, opener: '[' | '{', closer: ']' | '}'): string | null {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i]!;
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      continue;
    }
    if (ch === opener) depth += 1;
    if (ch === closer) {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

export function parseAiEvents(text: string | null): { valid: EventDef[]; invalid: unknown[] } {
  const raw = extractJsonArray(text);
  if (!raw) return { valid: [], invalid: [] };
  const patched = raw.map((item) => {
    if (item && typeof item === 'object' && Array.isArray((item as Record<string, unknown>).choices)) {
      const patchedItem = { ...(item as Record<string, unknown>) };
      patchedItem.choices = ((item as Record<string, unknown>).choices as unknown[]).map((c) => {
        if (!c || typeof c !== 'object') return c;
        const patchedChoice = { ...(c as Record<string, unknown>) };
        if (!patchedChoice.check) {
          patchedChoice.check = { primary: 'mentality', dc: 8 };
        }
        if (typeof patchedChoice.description !== 'string' && typeof patchedChoice.label === 'string') {
          patchedChoice.description = patchedChoice.label;
        }
        patchedChoice.success = normalizeOutcome(patchedChoice.success);
        patchedChoice.failure = normalizeOutcome(patchedChoice.failure);
        return patchedChoice;
      });
      return patchedItem;
    }
    return item;
  });
  return validateAiEvents(patched);
}

function normalizeOutcome(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const outcome = { ...(value as Record<string, unknown>) };
  const coreGrowth = objectCopy(outcome.coreGrowth);
  const stateDelta = objectCopy(outcome.stateDelta);
  const resourceDelta = objectCopy(outcome.resourceDelta);
  const rawStatChanges = outcome.statChanges;

  moveOutcomeNumeric(outcome, stateDelta, 'stressDelta', 'stress');
  moveOutcomeNumeric(outcome, stateDelta, 'fatigueDelta', 'fatigue');
  moveOutcomeNumeric(outcome, stateDelta, 'feelDelta', 'feel');
  moveOutcomeNumeric(outcome, stateDelta, 'tiltDelta', 'tilt');
  moveOutcomeNumeric(outcome, resourceDelta, 'fameDelta', 'fame');
  moveOutcomeNumeric(outcome, resourceDelta, 'moneyDelta', 'money');

  if (rawStatChanges && typeof rawStatChanges === 'object' && !Array.isArray(rawStatChanges)) {
    const statChanges = { ...(rawStatChanges as Record<string, unknown>) };
    moveOutcomeNumeric(statChanges, stateDelta, 'stressDelta', 'stress');
    moveOutcomeNumeric(statChanges, stateDelta, 'fatigueDelta', 'fatigue');
    moveOutcomeNumeric(statChanges, stateDelta, 'feelDelta', 'feel');
    moveOutcomeNumeric(statChanges, stateDelta, 'tiltDelta', 'tilt');
    moveOutcomeNumeric(statChanges, resourceDelta, 'fameDelta', 'fame');
    moveOutcomeNumeric(statChanges, resourceDelta, 'moneyDelta', 'money');
    moveOutcomeNumeric(statChanges, resourceDelta, 'money', 'money');

    for (const key of ['intelligence', 'agility', 'experience', 'mentality', 'constitution']) {
      if (typeof statChanges[key] === 'number' && coreGrowth[key] === undefined) {
        coreGrowth[key] = statChanges[key];
        delete statChanges[key];
      }
    }

    if (Object.keys(statChanges).length > 0) {
      outcome.statChanges = statChanges;
    } else {
      delete outcome.statChanges;
    }
  }

  if (Object.keys(coreGrowth).length > 0) outcome.coreGrowth = coreGrowth;
  else delete outcome.coreGrowth;
  if (Object.keys(stateDelta).length > 0) outcome.stateDelta = stateDelta;
  else delete outcome.stateDelta;
  if (Object.keys(resourceDelta).length > 0) outcome.resourceDelta = resourceDelta;
  else delete outcome.resourceDelta;
  return outcome;
}

function objectCopy(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? { ...(value as Record<string, unknown>) }
    : {};
}

function moveOutcomeNumeric(
  from: Record<string, unknown>,
  to: Record<string, unknown>,
  fromKey: string,
  toKey: string,
): void {
  if (typeof from[fromKey] === 'number' && to[toKey] === undefined) {
    to[toKey] = from[fromKey];
    delete from[fromKey];
  }
}
