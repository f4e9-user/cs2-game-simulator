import type { Buff, Stage } from '../types.js';

export type ShopCategory = 'consumable' | 'service' | 'equipment' | 'social';

export interface ShopEffect {
  fatigueDelta?: number;
  stressDelta?: number;    // raw value, will be applied directly (not ×5)
  feelReset?: boolean;     // reset feel to 0
  moneyDelta?: number;     // negative = costs (already paid separately)
  constitutionDelta?: number;
  mentalityDelta?: number;
  fameDelta?: number;
  buffAdd?: Buff;
  buffRemoveId?: string;
  tagRemove?: string;
  tagRemoveAny?: string[];
  tagAdd?: string;
}

export interface ShopNegativeEvent {
  chance: number;      // 触发概率 0-1
  effect: ShopEffect;
  narrative: string;   // 展示给玩家的文字
}

export interface ShopItem {
  id: string;
  name: string;
  description: string;
  category: ShopCategory;
  priceMoney: number;      // cost in money (1 = 1K)
  cooldownRounds: number;  // legacy cooldown for equipment/social long-cycle gates
  effect: ShopEffect;
  requireFame?: number;
  requireStage?: Stage[];
  negativeEvents?: ShopNegativeEvent[];
}

export const SHOP_ITEMS: ShopItem[] = [
  // ── 消耗品（每周合计限购 2 次，由购买入口统一限制）──────────────
  {
    id: 'energy-drink',
    name: '训练周能量补给箱',
    description: '给五人训练组备一周的能量饮料和加餐。你的疲劳 −8，可能影响睡眠或增加压力。',
    category: 'consumable',
    priceMoney: 2,
    cooldownRounds: 0,
    effect: { fatigueDelta: -8 },
    negativeEvents: [
      {
        chance: 0.2,
        effect: {
          buffAdd: {
            id: 'caffeine-rebound',
            label: '体感反弹',
            actionTag: 'all',
            stressGainMultiplier: 1.2,
            remainingUses: 1,
            consumeOn: 'stress',
          },
        },
        narrative: '咖啡因把疲劳压下去了，但身体还在兴奋边缘，下一次压力上升会更明显。',
      },
      {
        chance: 0.15,
        effect: {
          buffAdd: {
            id: 'sleep-disrupted',
            label: '睡眠紊乱',
            actionTag: 'all',
            fatigueGainMultiplier: 1.15,
            remainingUses: 1,
            consumeOn: 'fatigue',
          },
        },
        narrative: '这罐饮料来得太晚，短期顶住了困意，但接下来一次疲劳累积会更重。',
      },
    ],
  },
  {
    id: 'meal-kit',
    name: '训练周营养配餐',
    description: '为五人训练组配送一周的午晚餐。你的疲劳 −7、压力 −4，临时加餐另计。',
    category: 'consumable',
    priceMoney: 3,
    cooldownRounds: 0,
    effect: { fatigueDelta: -7, stressDelta: -4 },
    negativeEvents: [
      {
        chance: 0.15,
        effect: { moneyDelta: -1 },
        narrative: '训练比预计结束得晚，这周又给大家加订了几次夜宵。',
      },
      {
        chance: 0.15,
        effect: {
          buffAdd: {
            id: 'stomach-load',
            label: '胃口负担',
            actionTag: 'all',
            fatigueGainMultiplier: 1.1,
            remainingUses: 1,
            consumeOn: 'fatigue',
          },
        },
        narrative: '吃得有点顶，恢复是恢复了，但下一次身体负荷会更容易累上来。',
      },
    ],
  },
  {
    id: 'painkiller',
    name: '止痛药',
    description: '疲劳 −12，下次疲劳增加量降低 15%。可能影响训练。',
    category: 'consumable',
    priceMoney: 6, // 6K
    cooldownRounds: 0,
    effect: {
      fatigueDelta: -12,
      buffAdd: {
        id: 'painkiller-cover',
        label: '止痛维持',
        actionTag: 'all',
        fatigueGainMultiplier: 0.85,
        remainingUses: 1,
        consumeOn: 'fatigue',
      },
    },
    negativeEvents: [
      {
        chance: 0.25,
        effect: {
          buffAdd: {
            id: 'painkiller-overdraw',
            label: '手感透支',
            actionTag: 'all',
            growthMultiplier: 0.85,
            remainingUses: 1,
            consumeOn: 'growth',
          },
        },
        narrative: '药效压住了不适，但你对身体反馈的判断变钝了，下一次成长收益会被透支。',
      },
      {
        chance: 0.15,
        effect: { tagAdd: 'painkiller-dependence-risk' },
        narrative: '你开始觉得不吃药就没法安心训练，这种依赖感短期内会留在脑子里。',
      },
    ],
  },

  // ── 服务类（每周合计限购 1 次；深度恢复服务另有 4-8 回合冷却）───────
  {
    id: 'psych-session',
    name: '心理咨询',
    description: '压力 −25，接下来 3 次压力增加量降低 15%。',
    category: 'service',
    priceMoney: 15, // 15K
    cooldownRounds: 6,
    effect: {
      stressDelta: -25,
      buffAdd: {
        id: 'psych-calm',
        label: '心理稳定',
        actionTag: 'all',
        stressGainMultiplier: 0.85,
        remainingUses: 3,
        consumeOn: 'stress',
      },
    },
  },
  {
    id: 'aim-coach',
    name: '枪法私教',
    description: '接下来 4 次天梯训练的敏捷收益 +18%，练法不合拍可能打乱手感。',
    category: 'service',
    priceMoney: 30,
    cooldownRounds: 0,
    effect: {
      buffAdd: {
        id: 'aim-coached',
        label: '枪法私教',
        actionTag: 'ranked',
        growthKey: 'agility',
        growthMultiplier: 1.18,
        remainingUses: 4,
        consumeOn: 'growth',
      },
    },
    negativeEvents: [
      {
        chance: 0.2,
        effect: { feelReset: true, stressDelta: 8 },
        narrative: '你试着硬改发力习惯，结果原本的节奏被打散了，今天的手感一下子冷了下来。',
      },
    ],
  },
  {
    id: 'tactical-review',
    name: '战术复盘',
    description: '压力 −8，接下来 4 次系统训练的智力收益 +15%。',
    category: 'service',
    priceMoney: 25,
    cooldownRounds: 0,
    effect: {
      stressDelta: -8,
      buffAdd: {
        id: 'tactical-review',
        label: '战术复盘',
        actionTag: 'training',
        growthKey: 'intelligence',
        growthMultiplier: 1.15,
        remainingUses: 4,
        consumeOn: 'growth',
      },
    },
    negativeEvents: [
      {
        chance: 0.2,
        effect: { stressDelta: 10 },
        narrative: '信息量一下子灌得太多，越复盘越乱，脑子里全是没解开的细节。',
      },
    ],
  },
  {
    id: 'mental-rehearsal',
    name: '赛前情境演练',
    description: '压力 −6，下一场正式对阵的结算压力降低 25%。',
    category: 'service',
    priceMoney: 18,
    cooldownRounds: 2,
    effect: {
      stressDelta: -6,
      buffAdd: {
        id: 'series-preparation', label: '情境演练', actionTag: 'match',
        matchStressMultiplier: 0.75, matchScope: 'series', remainingUses: 1, consumeOn: 'match',
      },
    },
  },
  {
    id: 'series-recovery',
    name: '长赛体能准备',
    description: '下一场正式对阵的比赛疲劳降低 20%，包括系列赛的每张地图。',
    category: 'service',
    priceMoney: 24,
    cooldownRounds: 2,
    effect: {
      buffAdd: {
        id: 'series-preparation', label: '体能准备', actionTag: 'match',
        matchFatigueMultiplier: 0.8, matchScope: 'series', remainingUses: 1, consumeOn: 'match',
      },
    },
  },
  {
    id: 'match-analysis',
    name: '对手录像研究',
    description: '投入精力研究对局，疲劳 +6，下一场正式对阵经验收益 +30%。',
    category: 'service',
    priceMoney: 16,
    cooldownRounds: 2,
    effect: {
      fatigueDelta: 6,
      buffAdd: {
        id: 'series-preparation', label: '录像研究', actionTag: 'match', growthKey: 'experience',
        growthMultiplier: 1.3, matchScope: 'series', remainingUses: 1, consumeOn: 'match',
      },
    },
  },
  {
    id: 'short-trip',
    name: '短途旅行',
    description: '压力 −35、疲劳 −30。需要停训，手感归零。',
    category: 'service',
    priceMoney: 30, // 30K
    cooldownRounds: 8,
    effect: {
      stressDelta: -35,
      fatigueDelta: -30,
      feelReset: true,
    },
  },
  {
    id: 'massage-therapy',
    name: '理疗按摩',
    description: '疲劳 −20、压力 −15。偶尔会因不适而少恢复一些。',
    category: 'service',
    priceMoney: 35,
    cooldownRounds: 4,
    effect: {
      fatigueDelta: -20,
      stressDelta: -15,
    },
    negativeEvents: [
      {
        chance: 0.15,
        effect: { fatigueDelta: 4, stressDelta: 6 },
        narrative: '这次手法有点重，刚按完是松了，但过一会儿反而有种隐隐发酸的迟滞感。',
      },
    ],
  },
  {
    id: 'foundation-rehab',
    name: '基础矫正计划',
    description: '花一段时间请教练、理疗师和心理师重建入门短板，提前移除开局负面溢出带来的恢复标签。',
    category: 'service',
    priceMoney: 18,
    cooldownRounds: 0,
    effect: {
      stressDelta: -8,
      fatigueDelta: -8,
      tagRemoveAny: [
        'opening-mental-scar',
        'opening-physical-debt',
        'opening-tactical-gap',
        'opening-mechanical-gap',
      ],
    },
  },

  // ── 装备类（外设升级，特殊分支，price 由 peripheralTier 动态决定）──────
  {
    id: 'pro-peripherals',
    name: '游戏外设升级',
    description: '每级提高手感上限 0.5。每周可升级一次，满级后有 12 次天梯敏捷收益加成。',
    category: 'equipment',
    priceMoney: 0,     // 占位，实际由 PERIPHERAL_PRICES[peripheralTier] 决定
    cooldownRounds: 1,
    effect: {},        // 效果由 applyShopPurchase 特殊分支处理
  },
  {
    id: 'ergo-chair',
    name: '人体工学椅',
    description: '接下来 24 次疲劳增加量降低 15%，不改变基础体能。',
    category: 'equipment',
    priceMoney: 35, // 35K
    cooldownRounds: 20,
    effect: {
      buffAdd: {
        id: 'ergo-recovery',
        label: '人体工学',
        actionTag: 'all',
        fatigueGainMultiplier: 0.85,
        remainingUses: 24,
        consumeOn: 'fatigue',
      },
    },
  },
  {
    id: 'wrist-brace',
    name: '护腕支撑套',
    description: '疲劳 −8，接下来 5 次疲劳增加量降低 10%。',
    category: 'service',
    priceMoney: 18, // 30K
    cooldownRounds: 6,
    effect: {
      fatigueDelta: -8,
      buffAdd: {
        id: 'wrist-support',
        label: '腕部支撑',
        actionTag: 'all',
        fatigueGainMultiplier: 0.9,
        remainingUses: 5,
        consumeOn: 'fatigue',
      },
    },
    negativeEvents: [
      {
        chance: 0.25,
        effect: { fatigueDelta: 10, stressDelta: 8 },
        narrative: '护腕的支撑角度和你平时的发力习惯不太合拍，刚戴上时反而有些别扭，训练后比预想更累。',
      },
      {
        chance: 0.12,
        effect: { stressDelta: 15 },
        narrative: '材质有些发硬，手腕被勒得不太舒服，你一整天都在调整姿势，心情也跟着烦躁起来。',
      },
    ],
  },

  // ── 社交类（冷却 3 回合）─────────────────────────────────────────
  {
    id: 'team-dinner',
    name: '请队友吃饭',
    description: '压力 −10，尝试化解队内矛盾。聚餐也可能引发争执。',
    category: 'social',
    priceMoney: 10, // 10K
    cooldownRounds: 3,
    requireStage: ['youth', 'second', 'pro'],
    effect: {
      stressDelta: -10,
      tagRemove: 'locker-tension',
    },
    negativeEvents: [
      {
        chance: 0.30,
        effect: { stressDelta: 15, tagAdd: 'locker-tension' },
        narrative: '饭桌上队友当场起了争执，气氛比之前更糟，衣柜里的阴云又回来了。',
      },
      {
        chance: 0.20,
        effect: { stressDelta: 8 },
        narrative: '结账时账单比预想贵了不少，这顿饭吃得有些肉痛。',
      },
    ],
  },
  {
    id: 'fan-meetup',
    name: '粉丝见面会',
    description: '近期热度最多 +10、压力 +8。不影响竞技声望。',
    category: 'social',
    priceMoney: 15, // 15K
    cooldownRounds: 3,
    requireFame: 20,
    effect: {
      fameDelta: 10,
      stressDelta: 8,
    },
    negativeEvents: [
      {
        chance: 0.30,
        effect: { stressDelta: 20, fatigueDelta: 15 },
        narrative: '现场失控，粉丝蜂拥而上，保安手忙脚乱——你筋疲力尽地回到酒店。',
      },
      {
        chance: 0.20,
        effect: { fameDelta: -5, stressDelta: 10 },
        narrative: '活动提前结束，关注度低于预期。',
      },
    ],
  },
  {
    id: 'pr-interview',
    name: '媒体专访',
    description: '近期热度最多 +8、压力 +5。不影响竞技声望。',
    category: 'social',
    priceMoney: 25,
    cooldownRounds: 4,
    requireStage: ['second', 'pro'],
    effect: {
      fameDelta: 8,
      stressDelta: 5,
    },
    negativeEvents: [
      {
        chance: 0.25,
        effect: { fameDelta: -6, stressDelta: 12 },
        narrative: '采访中的一句话被单独拎了出来，舆论直接拐了个方向，热度有了，但全是压力。',
      },
    ],
  },
  {
    id: 'hire-agent',
    name: '签约商务代理',
    description: '品牌报价 +10%。代理帮你分担接下来 12 次压力，随后合约到期。',
    category: 'social',
    priceMoney: 60,
    cooldownRounds: 0,
    requireStage: ['second', 'pro'],
    effect: {
      tagAdd: 'has-agent',
      buffAdd: {
        id: 'agent-support',
        label: '商务代理',
        actionTag: 'all',
        stressGainMultiplier: 0.92,
        remainingUses: 12,
        consumeOn: 'stress',
      },
    },
  },
  {
    id: 'fire-agent',
    name: '结束商务代理',
    description: '结束这段合作，暂时少掉外部安排，也失去经纪团队带来的长期帮助。',
    category: 'social',
    priceMoney: 0,
    cooldownRounds: 0,
    effect: {
      tagRemove: 'has-agent',
      buffRemoveId: 'agent-support',
    },
  },
];

export function getShopItem(id: string): ShopItem | undefined {
  return SHOP_ITEMS.find((i) => i.id === id);
}
