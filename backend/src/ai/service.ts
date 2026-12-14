import { playerDate } from '../../../shared/calendar.js';
import { localWorldEvent, selectedPlan, worldEventPrompt } from './localWorldEvent.js';
import type { DirectorOption, DirectorProposal } from '../engine/worldDirector.js';
import type { Background, Env, EventDef, GameEventPublic, LeaderboardTeam, Player, RoundResult, Trait, WeeklyNewsItem } from '../types.js';
import { formatEnding } from '../../../shared/endings.js';
import { careerSummaryFacts, isFinishedMatch, withRetirementTimeout } from './summary.js';
import { EPILOGUE_SYSTEM_PROMPT } from './epilogue.js';
import { LlmLogger } from './logger.js';
import { fetchWithRetry } from './fetchWithRetry.js';
import {
  buildCustomActionJudgePrompt,
  buildIntroPrompt,
  buildJudgmentValidationPrompt,
  buildNarrativePrompt,
  buildShopNarrativePrompt,
  buildSocialFeedPrompt,
  buildSummaryPrompt,
  type CustomActionJudgment,
  type JudgmentValidation,
  type NarrativePromptInput,
  type ShopNarrativeInput,
  type SocialFeedPost,
} from './prompts.js';
import { analyzeEventGaps, buildEventGenPrompt, extractJsonArray, parseAiEvents } from './eventGenerator.js';
import {
  buildTraitRulesForPlayer,
  loadTraitNarrativeConfig,
  type TraitNarrativeConfig,
} from './narrativeConfig.js';
import {
  buildContentGuardPrompt,
  CONTENT_GUARD_SYSTEM_PROMPT,
  parseContentGuardVerdict,
  personalScope,
  quickCheck,
  safeProse,
  type ContentGuardVerdict,
} from './contentGuard.js';

export interface AiService {
  readonly active: boolean;
  narrate(input: NarrativePromptInput): Promise<string>;
  narrateStream(input: NarrativePromptInput): AsyncIterable<string>;
  narrateShopPurchase(input: ShopNarrativeInput): Promise<string>;
  summarize(player: Player, history: RoundResult[], ending?: string): Promise<string>;
  writeEpilogue?(prompt: string): Promise<string | null>;
  intro(player: Player, traits: Trait[], background: Background): Promise<string>;
  judgeCustomAction(playerInput: string, event: GameEventPublic, player: Player): Promise<CustomActionJudgment | null>;
  validateJudgment(playerInput: string, event: GameEventPublic, judgment: CustomActionJudgment): Promise<JudgmentValidation>;
  simulateSocialFeed(player: Player, recentHistory: RoundResult[], leaderboard: LeaderboardTeam[], weeklyNews?: WeeklyNewsItem[]): Promise<SocialFeedPost[]>;
  generateEvents(player: Player, history: RoundResult[], worldStorylines?: string[]): Promise<EventDef[] | null>;
  generateWorldTurn?(player: Player, history: RoundResult[], stories: string[], options: DirectorOption[]):
    Promise<{ events: EventDef[] | null; proposal?: DirectorProposal }>;
  simulateLeaderboardTick?(
    teams: LeaderboardTeam[],
    player: Player,
  ): Promise<LeaderboardTeam[]>;
}

const NARRATIVE_SYSTEM_PROMPT =
  '你是一个 CS2 电竞小说的叙事引擎。全程使用第二人称"你"叙述，禁止出现"他""她"或选手姓名作主语。只输出正文，不要解释，不要加引号。\n' +
  '\n' +
  '你收到的【人物特质上下文】用于让叙事更贴合人物性格，但不要写成心理分析报告。\n' +
  '禁止凭特质名称自由联想——以收到的上下文为准。';

const SUMMARY_SYSTEM_PROMPT =
  '你是一个 CS2 电竞生涯传记作者。只输出小结正文，不要标题，不要解释。只描述给定履历，禁止推测天赋、潜力和能力上限。';

// Both retirement stories have a deterministic fallback. Don't start more
// paid attempts after the summary page has already switched to it.
function chatRetryOptions(method: string) {
  return method === 'summarize' || method === 'writeEpilogue'
    ? { timeoutMs: 9_000, maxRetries: 0 }
    : undefined;
}

const INTRO_SYSTEM_PROMPT =
  '你是一个 CS2 电竞小说的开篇作者。只输出开篇正文，不要标题，不要解释。\n' +
  '\n' +
  '你收到的【特质叙事指令】用于让主角的第一次亮相就带有其性格特质。\n' +
  '禁止凭特质名称自由联想——以收到的指令为准。';

const PERSONALIZE_SYSTEM_PROMPT =
  '你是 CS2 电竞小说的叙事引擎。你的任务是根据选手特质和事件语境，精准改写叙事文案。\n' +
  '\n' +
  '全程使用第二人称"你"，禁止出现"我""他""她"或选手姓名作主语。\n' +
  '\n' +
  '【特质理解准则】你收到的【特质叙事词典】是权威定义。禁止凭特质名称自由联想。\n' +
  '例如"背锅侠"的内核是"习惯性承担责任与内疚"，不是"抱怨他人"。\n' +
  '你必须严格遵循词典中的 behaviorPatterns、forbiddenMisreads 和 emotionalCore。\n' +
  '\n' +
  '【事件语境准则】你收到的【事件元数据】定义了该事件的情感基调、玩家立场和冲突类型。\n' +
  '叙事必须贴合这些信息，不能偏离。\n' +
  '\n' +
  '严格按要求输出 JSON，不要输出任何其他内容。';

const SOCIAL_SYSTEM_PROMPT =
  '你是 CS2 职业电竞世界的社交媒体模拟引擎。\n' +
  '你收到的【主角特质映射到社媒】定义了每个特质在第三方帖子中的间接体现方式。\n' +
  '禁止凭特质名称自由联想——以收到的映射说明为准。\n' +
  '严格输出 JSON 数组，不加任何其他内容。';

interface OpenAIChatResponse {
  choices?: Array<{ message?: { content?: string } }>;
}

type LlmLogPayload = Parameters<LlmLogger['log']>[0] & { error?: string };

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function logLlmEvent(logger: LlmLogger | undefined, entry: LlmLogPayload): Promise<void> | undefined {
  return logger?.log(entry as Parameters<LlmLogger['log']>[0]);
}

function parseJudgmentValidation(text: string | null): { value: JudgmentValidation; parsed: boolean } {
  if (!text) return { value: { valid: true }, parsed: false }; // LLM 无响应时宽松放行
  try {
    const clean = text.replace(/^```json\s*/i, '').replace(/\s*```$/, '').trim();
    const parsed = JSON.parse(clean) as JudgmentValidation;
    if (typeof parsed.valid !== 'boolean') return { value: { valid: true }, parsed: false };
    return { value: parsed, parsed: true };
  } catch {
    return { value: { valid: true }, parsed: false };
  }
}

function parseCustomActionJudgment(text: string | null): { value: CustomActionJudgment | null; parsed: boolean } {
  if (!text) return { value: null, parsed: false };
  try {
    const clean = text.replace(/^```json\s*/i, '').replace(/\s*```$/, '').trim();
    const parsed = JSON.parse(clean) as CustomActionJudgment;
    const validQualities = new Set(['poor', 'ok', 'good', 'excellent']);
    if (!validQualities.has(parsed.quality) || typeof parsed.narrative !== 'string') return { value: null, parsed: false };
    return { value: parsed, parsed: true };
  } catch {
    return { value: null, parsed: false };
  }
}

function parseSocialFeed(text: string | null): { value: SocialFeedPost[]; parsed: boolean } {
  if (!text) return { value: [], parsed: false };
  try {
    const clean = text.replace(/^```json\s*/i, '').replace(/\s*```$/, '').trim();
    const raw = JSON.parse(clean) as unknown;
    // Handle both bare array [...] and object-wrapped {"posts":[...]} (OpenAI json_object mode)
    const arr: unknown = Array.isArray(raw)
      ? raw
      : (raw as Record<string, unknown>).posts ?? (raw as Record<string, unknown>).items ?? null;
    if (!Array.isArray(arr)) return { value: [], parsed: false };
    const validTypes = new Set(['teammate', 'club', 'rival', 'media', 'star', 'industry', 'fan']);
    return {
      value: (arr as SocialFeedPost[]).filter(
        (p) =>
          typeof p.author === 'string' &&
          typeof p.content === 'string' &&
          typeof p.handle === 'string' &&
          validTypes.has(p.authorType),
      ).slice(0, 6),
      parsed: true,
    };
  } catch {
    return { value: [], parsed: false };
  }
}

function templateSocialFeed(player: Player, history: RoundResult[], weeklyNews?: WeeklyNewsItem[]): SocialFeedPost[] {
  const posts: SocialFeedPost[] = [];
  const match = history.slice(-5).reverse().find(isFinishedMatch);
  if (match) {
    posts.push({ author: '赛后观察', authorType: 'media', handle: '@roundup',
      content: `${match.teamSnapshot?.name ?? player.name}在「${match.eventTitle}」${match.success ? '获胜' : '落败'}。` +
        (match.opponentSnapshot ? `这次对手是${match.opponentSnapshot.name}。` : '') });
  }
  const story = weeklyNews?.at(-1);
  if (story?.report?.champion) posts.push({
    author:'看台边', authorType:'fan', handle:'@onemore',
    content:`想看看${story.report.champion}在下一站能不能延续这样的表现。`
  });
  if (player.investment?.news) posts.push({author:'产业观察', authorType:'industry', handle:'@circuit', content:player.investment.news});
  if (!posts.length) posts.push({author:'看台边',authorType:'fan',handle:'@onemore',
    content:`${playerDate(player)}，想看看今天有没有新人打出来。`});
  return posts;
}

// ── Shared SSE stream reader ─────────────────────────────────────

async function* readSseStream(
  res: Response,
  onError?: (err: unknown) => Promise<void> | void,
): AsyncGenerator<Record<string, unknown>> {
  if (!res.body) return;
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split('\n');
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data: ')) continue;
      const data = line.slice(6).trim();
      if (data === '[DONE]') return;
      try {
        yield JSON.parse(data) as Record<string, unknown>;
      } catch (err) {
        await onError?.(err);
      }
    }
  }
}

// ── Template fallback (no LLM) ──────────────────────────────────

class TemplateNarrator implements AiService {
  readonly active = false;

  async narrate(input: NarrativePromptInput): Promise<string> {
    return input.baseNarrative;
  }

  async *narrateStream(input: NarrativePromptInput): AsyncGenerator<string> {
    yield input.baseNarrative;
  }

  async narrateShopPurchase(input: ShopNarrativeInput): Promise<string> {
    return input.baseNarrative;
  }

  async summarize(player: Player, history: RoundResult[], ending?: string): Promise<string> {
    const facts = careerSummaryFacts(player, history);
    const events = facts.eventCount
      ? `事件成功率 ${facts.eventSuccessRate}%（${facts.eventSuccesses}/${facts.eventCount}）`
      : '尚无事件记录';
    const matches = facts.matchCount
      ? `比赛 ${facts.matchWins} 胜 ${facts.matchLosses} 负，胜率 ${facts.matchWinRate}%（按完整场次/系列赛统计）`
      : '暂无已完成的比赛';
    const legacy = player.life?.legacy.slice(-2).join('、');
    const memory = player.director?.memories.find(m => m.milestone === 'kept' || m.kind === 'person')?.text;
    return `${player.name} 完成了 ${facts.rounds} 回合生涯。${events}。${matches}。结局：${formatEnding(ending)}。` +
      (legacy ? `留下的印记有${legacy}。` : '') + (memory ?? '');
  }

  async intro(player: Player, _traits: Trait[], background: Background): Promise<string> {
    const life = player.lifeStory;
    if (life) return `${player.name}，${life.firstCsAge} 岁开始打 CS 时，你和${life.friend}大概都没想到，你会认真考虑走职业这条路。今天，你的第一季从${life.birthplace.split(' · ').at(-1)}开始。`;
    return `${player.name}，${background.description}这条路，没有人能替你走。`;
  }

  async judgeCustomAction(_playerInput: string, _event: GameEventPublic, _player: Player): Promise<CustomActionJudgment | null> {
    return null;
  }

  async validateJudgment(_playerInput: string, _event: GameEventPublic, _judgment: CustomActionJudgment): Promise<JudgmentValidation> {
    return { valid: true };
  }

  async simulateSocialFeed(player: Player, recentHistory: RoundResult[], _leaderboard: LeaderboardTeam[], weeklyNews?: WeeklyNewsItem[]): Promise<SocialFeedPost[]> {
    return templateSocialFeed(player, recentHistory, weeklyNews);
  }

  async generateEvents(): Promise<EventDef[] | null> {
    return null;
  }
}

// ── Shared LLM base ──────────────────────────────────────────────

abstract class BaseLlmNarrator implements AiService {
  readonly active = true;
  private traitConfigPromise?: Promise<TraitNarrativeConfig>;

  constructor(protected logger?: LlmLogger, protected ctx?: WaitUntilCtx) {}

  protected async getTraitConfig(): Promise<TraitNarrativeConfig> {
    if (!this.traitConfigPromise) {
      this.traitConfigPromise = loadTraitNarrativeConfig();
    }
    return this.traitConfigPromise;
  }

  protected async buildTraitRules(player: Player): Promise<ReturnType<typeof buildTraitRulesForPlayer>> {
    const traitConfig = await this.getTraitConfig();
    return player.traits ? buildTraitRulesForPlayer(player.traits, traitConfig) : [];
  }

  protected abstract getProviderName(): string;
  protected abstract getModel(): string;
  protected abstract doChat(systemPrompt: string, userPrompt: string, maxTokens: number, jsonMode: boolean, method: string): Promise<string | null>;
  protected abstract doChatStream(systemPrompt: string, userPrompt: string, maxTokens: number, method: string): AsyncGenerator<string>;

  /**
   * ContentGuard Agent — two-tier content validation.
   *
   * Tier 1 (always): zero-cost regex against mechanic variable leaks.
   * Tier 2 (custom-action paths only): LLM worldview + injection check.
   *
   * Fails open: any LLM/parse error returns ok:true to avoid blocking legit content.
   */
  protected async guardContent(
    text: string,
    playerName: string,
    hasCustomInput: boolean,
  ): Promise<ContentGuardVerdict> {
    const quick = quickCheck(text);
    if (!quick.ok) return quick;

    if (!hasCustomInput) return { ok: true };

    const userPrompt = buildContentGuardPrompt(text, playerName, true);
    const raw = await this.doChat(CONTENT_GUARD_SYSTEM_PROMPT, userPrompt, 80, true, 'contentGuard');
    return parseContentGuardVerdict(raw);
  }

  async narrate(input: NarrativePromptInput): Promise<string> {
    const traitRules = await this.buildTraitRules(input.player);
    const text = await this.doChat(NARRATIVE_SYSTEM_PROMPT, buildNarrativePrompt(input, traitRules), 1200, false, 'narrate');
    if (!text || !safeProse(text, input.player) || !personalScope(text, input.player)) return input.baseNarrative;
    // ContentGuard: synchronous — blocks bad content before it reaches the caller.
    // Custom actions get full Tier-1 + Tier-2 check; standard paths get Tier-1 only.
    const verdict = await this.guardContent(text, input.player.name, !!input.customAction);
    return verdict.ok ? text : input.baseNarrative;
  }

  async *narrateStream(input: NarrativePromptInput): AsyncGenerator<string> {
    const traitRules = await this.buildTraitRules(input.player);
    const chunks: string[] = [];
    for await (const chunk of this.doChatStream(NARRATIVE_SYSTEM_PROMPT, buildNarrativePrompt(input, traitRules), 1200, 'narrateStream')) {
      chunks.push(chunk);
    }
    // A score may be split over several SSE chunks. Never publish the first
    // half of an unchecked claim. The deterministic choice is already visible.
    const text = chunks.join('');
    if (!safeProse(text, input.player) || !personalScope(text, input.player) ||
        !(await this.guardContent(text, input.player.name, !!input.customAction)).ok) {
      yield input.baseNarrative;
      return;
    }
    yield* chunks;
  }

  async narrateShopPurchase(input: ShopNarrativeInput): Promise<string> {
    const traitRules = await this.buildTraitRules(input.player);
    const text = await this.doChat(NARRATIVE_SYSTEM_PROMPT, buildShopNarrativePrompt(input, traitRules), 300, false, 'narrateShopPurchase');
    if (!text || text.length === 0) return input.baseNarrative;
    return safeProse(text, input.player) ? text : input.baseNarrative;
  }

  async summarize(player: Player, history: RoundResult[], ending?: string): Promise<string> {
    const text = await withRetirementTimeout(() =>
      this.doChat(SUMMARY_SYSTEM_PROMPT, buildSummaryPrompt(player, history, ending), 300, false, 'summarize'));
    if (!text?.trim() || !safeProse(text, player) ||
        /潜力|天赋|上限|potential|ceiling|签约|解约|转会|封神/i.test(text)) {
      return new TemplateNarrator().summarize(player, history, ending);
    }
    return text;
  }

  writeEpilogue(prompt: string): Promise<string | null> {
    return this.doChat(EPILOGUE_SYSTEM_PROMPT, prompt, 650, false, 'writeEpilogue');
  }

  async intro(player: Player, traits: Trait[], background: Background): Promise<string> {
    const traitConfig = await this.getTraitConfig();
    const traitRules = buildTraitRulesForPlayer(traits.map((t) => t.id), traitConfig);
    const text = await this.doChat(INTRO_SYSTEM_PROMPT, buildIntroPrompt(player, traits, background, traitRules), 1200, false, 'intro');
    return text && safeProse(text, player) && personalScope(text, player)
      ? text : new TemplateNarrator().intro(player, traits, background);
  }

  async judgeCustomAction(playerInput: string, event: GameEventPublic, player: Player): Promise<CustomActionJudgment | null> {
    const userPrompt = buildCustomActionJudgePrompt(playerInput, event, player);
    const text = await this.doChat(PERSONALIZE_SYSTEM_PROMPT, userPrompt, 150, true, 'judgeCustomAction');
    const parsed = parseCustomActionJudgment(text);
    if (text && !parsed.parsed) {
      await logLlmEvent(this.logger, {
        method: 'judgeCustomAction',
        provider: this.getProviderName(),
        model: this.getModel(),
        systemPrompt: PERSONALIZE_SYSTEM_PROMPT,
        userPrompt,
        response: text,
        error: 'parse failed',
        latencyMs: 0,
        stream: false,
      });
    }
    return parsed.value;
  }

  async validateJudgment(playerInput: string, event: GameEventPublic, judgment: CustomActionJudgment): Promise<JudgmentValidation> {
    const userPrompt = buildJudgmentValidationPrompt(playerInput, event, judgment);
    const text = await this.doChat(PERSONALIZE_SYSTEM_PROMPT, userPrompt, 80, true, 'validateJudgment');
    const parsed = parseJudgmentValidation(text);
    if (text && !parsed.parsed) {
      await logLlmEvent(this.logger, {
        method: 'validateJudgment',
        provider: this.getProviderName(),
        model: this.getModel(),
        systemPrompt: PERSONALIZE_SYSTEM_PROMPT,
        userPrompt,
        response: text,
        error: 'parse failed',
        latencyMs: 0,
        stream: false,
      });
    }
    return parsed.value;
  }

  async simulateSocialFeed(player: Player, recentHistory: RoundResult[], leaderboard: LeaderboardTeam[], weeklyNews?: WeeklyNewsItem[]): Promise<SocialFeedPost[]> {
    const traitRules = await this.buildTraitRules(player);
    const userPrompt = buildSocialFeedPrompt(player, recentHistory, leaderboard, traitRules, weeklyNews);
    const text = await this.doChat(SOCIAL_SYSTEM_PROMPT, userPrompt, 1500, false, 'simulateSocialFeed');
    const posts = parseSocialFeed(text);
    if (text && !posts.parsed) {
      await logLlmEvent(this.logger, {
        method: 'simulateSocialFeed',
        provider: this.getProviderName(),
        model: this.getModel(),
        systemPrompt: SOCIAL_SYSTEM_PROMPT,
        userPrompt,
        response: text,
        error: 'parse failed',
        latencyMs: 0,
        stream: false,
      });
    }
    // PostFilter Agent: remove posts that contain mechanic variable leaks.
    // Social posts can use third-person ("他/她") legitimately, so persona check is skipped here.
    const filtered = posts.value.filter(p =>
      ['fan','media','industry'].includes(p.authorType) && p.content.length <= 120 &&
      !/官宣|据传|爆料|签约|加盟|离队|转会|禁赛|\d+\s*[:：比-]\s*\d+/.test(p.content) &&
      !(weeklyNews ?? []).slice(-4).some(n => p.content.includes(n.title) || p.content.includes(n.narrative)) &&
      safeProse(p.content, player) && quickCheck(p.author).ok && quickCheck(p.handle).ok
    ).slice(0,3);
    return filtered.length > 0 ? filtered : templateSocialFeed(player, recentHistory, weeklyNews);
  }

  async generateEvents(player: Player, history: RoundResult[], worldStorylines: string[] = []): Promise<EventDef[] | null> {
    const gaps = analyzeEventGaps(player, history);
    const prompt = buildEventGenPrompt({ player, recentHistory: history, gaps, worldStorylines });
    const text = await this.doChat(
      '你是一个 CS2 电竞生涯的事件设计师。只输出 JSON 数组，不加任何其他内容。',
      prompt,
      1200,
      false,
      'generateEvents',
    );
    const jsonArrayFound = extractJsonArray(text) !== null;
    const { valid, invalid } = parseAiEvents(text);
    if (this.logger) {
      await this.logger.log({
        method: 'generateEventsParsed',
        provider: this.getProviderName(),
        model: this.getModel(),
        systemPrompt: '',
        userPrompt: prompt,
        response: JSON.stringify({
          jsonArrayFound,
          validCount: valid.length,
          invalidCount: invalid.length,
          validIds: valid.map((e) => e.id),
        }),
        error: valid.length === 0 ? 'no valid AI events after parsing/validation' : undefined,
        latencyMs: 0,
        stream: false,
      });
    }
    if (invalid.length > 0 && this.logger) {
      await this.logger.log({
        method: 'generateEventsInvalid',
        provider: this.getProviderName(),
        model: this.getModel(),
        systemPrompt: '',
        userPrompt: prompt,
        response: JSON.stringify(invalid),
        error: `invalid count: ${invalid.length}`,
        latencyMs: 0,
        stream: false,
      });
    }
    return valid.length > 0 ? valid : null;
  }
}

// ── Anthropic ────────────────────────────────────────────────────

class AnthropicNarrator extends BaseLlmNarrator {
  constructor(private apiKey: string, private model: string, logger?: LlmLogger, ctx?: WaitUntilCtx) {
    super(logger, ctx);
  }

  protected getProviderName(): string { return 'anthropic'; }
  protected getModel(): string { return this.model; }

  private buildBody(system: string, user: string, maxTokens: number, stream = false) {
    return JSON.stringify({
      model: this.model,
      max_tokens: maxTokens,
      stream,
      system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
      messages: [{ role: 'user', content: user }],
    });
  }

  private getHeaders() {
    return {
      'content-type': 'application/json',
      'x-api-key': this.apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-beta': 'prompt-caching-2024-07-31',
    };
  }

  protected async doChat(systemPrompt: string, userPrompt: string, maxTokens: number, _jsonMode: boolean, method: string): Promise<string | null> {
    const t0 = Date.now();
    try {
      const res = await fetchWithRetry('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: this.getHeaders(),
        body: this.buildBody(systemPrompt, userPrompt, maxTokens),
      }, chatRetryOptions(method));
      if (!res.ok) {
        const errorBody = await res.text().catch(() => `HTTP ${res.status}`);
        await logLlmEvent(this.logger, { method, provider: 'anthropic', model: this.model, systemPrompt, userPrompt, response: null, error: errorBody, latencyMs: Date.now() - t0, stream: false });
        return null;
      }
      const data = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
      const response = data.content?.find((c) => c.type === 'text')?.text?.trim() ?? null;
      await logLlmEvent(this.logger, { method, provider: 'anthropic', model: this.model, systemPrompt, userPrompt, response, latencyMs: Date.now() - t0, stream: false });
      return response;
    } catch (err) {
      await logLlmEvent(this.logger, { method, provider: 'anthropic', model: this.model, systemPrompt, userPrompt, response: null, error: getErrorMessage(err), latencyMs: Date.now() - t0, stream: false });
      return null;
    }
  }

  protected async *doChatStream(systemPrompt: string, userPrompt: string, maxTokens: number, method: string): AsyncGenerator<string> {
    const t0 = Date.now();
    const chunks: string[] = [];
    let streamError: string | undefined;
    try {
      const res = await fetchWithRetry('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: this.getHeaders(),
        body: this.buildBody(systemPrompt, userPrompt, maxTokens, true),
      });
      if (!res.ok) {
        streamError = await res.text().catch(() => `HTTP ${res.status}`);
        return;
      }
      for await (const ev of readSseStream(res, async (err) => { streamError = getErrorMessage(err); })) {
        const e = ev as { type: string; delta?: { type: string; text?: string } };
        if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta' && e.delta.text) {
          chunks.push(e.delta.text);
          yield e.delta.text;
        }
      }
    } catch (err) {
      streamError = getErrorMessage(err);
    } finally {
      await logLlmEvent(this.logger, { method, provider: 'anthropic', model: this.model, systemPrompt, userPrompt, response: chunks.join(''), error: streamError, latencyMs: Date.now() - t0, stream: true });
    }
  }
}

// ── OpenAI-compatible ────────────────────────────────────────────

const LOCAL_MODEL = 'qwen4-35b-a3b-1202';
const LOCAL_ENDPOINT = 'http://192.168.8.3:4000/v1';

function localChatOptions(method: string) {
  // Background tasks share the Worker's waitUntil deadline. Foreground
  // narrative requests can be skipped while the player continues.
  const prose = ['intro', 'simulateSocialFeed', 'narrateShopPurchase', 'narrateStream'].includes(method);
  const timeoutMs = method === 'generateEvents' ? 28_000 : prose ? 30_000 : 9_000;
  return { timeoutMs, maxRetries: 0 };
}

class OpenAINarrator extends BaseLlmNarrator {
  constructor(private apiKey: string, private model: string, private baseUrl: string, logger?: LlmLogger, ctx?: WaitUntilCtx) {
    super(logger, ctx);
  }

  protected getProviderName(): string { return 'openai'; }
  protected getModel(): string { return this.model; }

  protected async doChat(systemPrompt: string, userPrompt: string, maxTokens: number, jsonMode: boolean, method: string): Promise<string | null> {
    const t0 = Date.now();
    try {
      const body: Record<string, unknown> = {
        model: this.model,
        ...(this.model === LOCAL_MODEL ? { chat_template_kwargs: { enable_thinking: false } } : {}),
        max_tokens: maxTokens,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      };
      if (jsonMode) body.response_format = { type: 'json_object' };
      const res = await fetchWithRetry(`${this.baseUrl}/chat/completions`, {
        method: 'POST', redirect: 'manual',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify(body),
      }, this.model === LOCAL_MODEL ? localChatOptions(method) : chatRetryOptions(method));
      if (!res.ok) {
        const errorBody = await res.text().catch(() => `HTTP ${res.status}`);
        await logLlmEvent(this.logger, { method, provider: 'openai', model: this.model, systemPrompt, userPrompt, response: null, error: errorBody, latencyMs: Date.now() - t0, stream: false });
        return null;
      }
      const data = (await res.json()) as OpenAIChatResponse;
      const response = data.choices?.[0]?.message?.content?.trim() ?? null;
      await logLlmEvent(this.logger, { method, provider: 'openai', model: this.model, systemPrompt, userPrompt, response, latencyMs: Date.now() - t0, stream: false });
      return response;
    } catch (err) {
      await logLlmEvent(this.logger, { method, provider: 'openai', model: this.model, systemPrompt, userPrompt, response: null, error: getErrorMessage(err), latencyMs: Date.now() - t0, stream: false });
      return null;
    }
  }

  protected async *doChatStream(systemPrompt: string, userPrompt: string, maxTokens: number, method: string): AsyncGenerator<string> {
    const t0 = Date.now();
    const chunks: string[] = [];
    let streamError: string | undefined;
    try {
      const res = await fetchWithRetry(`${this.baseUrl}/chat/completions`, {
        method: 'POST', redirect: 'manual',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({
          model: this.model,
          ...(this.model === LOCAL_MODEL ? { chat_template_kwargs: { enable_thinking: false } } : {}),
          max_tokens: maxTokens,
          stream: true,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      }, this.model === LOCAL_MODEL ? localChatOptions(method) : undefined);
      if (!res.ok) {
        streamError = await res.text().catch(() => `HTTP ${res.status}`);
        return;
      }
      for await (const ev of readSseStream(res, async (err) => { streamError = getErrorMessage(err); })) {
        const text = (ev as { choices?: Array<{ delta?: { content?: string } }> }).choices?.[0]?.delta?.content;
        if (typeof text === 'string' && text) {
          chunks.push(text);
          yield text;
        }
      }
    } catch (err) {
      streamError = getErrorMessage(err);
    } finally {
      await logLlmEvent(this.logger, { method, provider: 'openai', model: this.model, systemPrompt, userPrompt, response: chunks.join(''), error: streamError, latencyMs: Date.now() - t0, stream: true });
    }
  }
}

class LocalQwenNarrator extends OpenAINarrator {
  async generateWorldTurn(player: Player, history: RoundResult[], stories: string[], options: DirectorOption[]) {
    const text = await this.doChat('你在模拟虚构电竞世界，负责俱乐部的长期规划和选手日常。',
      worldEventPrompt(player, history, stories, options), 520, true, 'generateEvents');
    // These are deliberately independent. Bad prose cannot change the
    // decision, and a bad index cannot give the model additional powers.
    return { events: localWorldEvent(text, player), proposal: selectedPlan(text, options) };
  }

  override async generateEvents(player: Player, history: RoundResult[], stories: string[] = []) {
    return (await this.generateWorldTurn(player, history, stories, [])).events;
  }
}

// ── Factory ──────────────────────────────────────────────────────

type WaitUntilCtx = { waitUntil(p: Promise<unknown>): void };

export function makeAiService(env: Env, ctx?: WaitUntilCtx): AiService {
  const provider = (env.AI_PROVIDER ?? 'none').toLowerCase();
  const logger = env.KV ? new LlmLogger(env.KV, ctx) : undefined;

  // Pin this credential to the approved LAN deployment. Never send it to a
  // configurable URL or fall back to another provider when it is unavailable.
  if (provider === 'qwen-local') {
    return env.LOCAL_QWEN_KEY
      ? new LocalQwenNarrator(env.LOCAL_QWEN_KEY, LOCAL_MODEL, LOCAL_ENDPOINT, logger, ctx)
      : new TemplateNarrator();
  }

  if (provider === 'anthropic' && env.ANTHROPIC_API_KEY) {
    const model = env.AI_MODEL ?? 'claude-haiku-4-5-20251001';
    return new AnthropicNarrator(env.ANTHROPIC_API_KEY, model, logger, ctx);
  }

  if (provider === 'openai' && env.OPENAI_API_KEY) {
    const model = env.AI_MODEL ?? 'gpt-4o-mini';
    const baseUrl = (env.AI_BASE_URL ?? 'https://api.openai.com/v1').replace(/\/$/, '');
    return new OpenAINarrator(env.OPENAI_API_KEY, model, baseUrl, logger, ctx);
  }

  return new TemplateNarrator();
}

export { LlmLogger };
