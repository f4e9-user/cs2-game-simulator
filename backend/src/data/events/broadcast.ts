import type { EventDef } from '../../types.js';

// Broadcast events fire when the Major resolves (weeks 23/47) but the player
// didn't participate. They use the synthetic tag 'major-broadcast' which is
// injected by engine/events.ts based on player state.
export const BROADCAST_EVENTS: EventDef[] = [
  {
    id: 'broadcast-major-result',
    type: 'media',
    title: 'Major 赛后热议',
    narrative:
      '决赛录像下，观众们还在争论最后几回合的选择。你把录像加入了收藏。',
    stages: ['rookie', 'youth', 'second', 'pro'],
    difficulty: 1,
    weight: 1.5,
    requireTags: ['major-broadcast'],
    choices: [
      {
        id: 'congrats',
        label: '发条祝贺动态',
        description: '正能量。',
        check: {
          primary: 'mentality',
          dc: 6,
          traitBonuses: { steady: 1, selfless: 1 },
        },
        success: {
          narrative: '冠军队的官号回了你一个握手 emoji，粉丝觉得你大气。',
          stateDelta: {
            stress: -5,
          },
          resourceDelta: {
            fame: 1,
          },
        },
        failure: {
          narrative: '动态没人看，反而有酸民截图说你在蹭流量。',
          stateDelta: {
            feel: -0.5,
            stress: 10,
          },
          resourceDelta: {
            fame: -1,
          },
        },
      },
      {
        id: 'study-vod',
        label: '反复看决赛 demo 学习',
        description: '务实派。',
        check: {
          primary: 'intelligence',
          dc: 8,
          traitBonuses: { tactical: 2, steady: 1 },
        },
        success: {
          narrative: '你从冠军队的录像里学了两种配合，下次训练准备试一试。',
          stateDelta: {
            feel: 0.4,
            stress: -5,
          },
        },
        failure: {
          narrative: '看了三个小时，记住的没几条，时间没了。',
          stateDelta: {
            stress: 5,
          },
        },
      },
      {
        id: 'sour-grapes',
        label: '关掉手机，假装没看见',
        description: '逃避一下。',
        check: {
          primary: 'mentality',
          dc: 7,
          traitBonuses: { ego: 2, volatile: 1 },
        },
        success: {
          narrative: '你睡了一觉，醒来心态平了。下次轮到自己。',
          stateDelta: {
            feel: 0.5,
            stress: -5,
          },
        },
        failure: {
          narrative: '越逃避越不爽，半夜还在脑补"我上我也行"。',
          stateDelta: {
            feel: -0.5,
            stress: 15,
          },
        },
      },
    ],
  },
];
