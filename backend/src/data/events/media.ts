import type { EventDef } from '../../types.js';

export const MEDIA_EVENTS: EventDef[] = [
  {
    id: 'media-abandoned-family',
    type: 'media',
    title: '陈年旧事被翻出来了',
    narrative:
      '有人把当年你家人病危时的事发上了论坛。帖子被转了几千次，几位记者发来私信，想听你讲讲当时的情况。',
    stages: ['pro'],
    difficulty: 1,
    weight: 0.4,
    requireTags: ['abandoned-family'],
    forbidTags: ['media-abandoned-handled'],
    choices: [
      {
        id: 'stay-silent',
        label: '选择沉默，等风头过去',
        description: '不回应，赌舆论自己降温。',
        check: {
          primary: 'mentality',
          secondary: 'experience',
          dc: 13,
          traitBonuses: { steady: 2, solo: 1 },
          traitPenalties: { flashy: 2, media: 1 },
        },
        success: {
          narrative: '你没有发声明。三天后，讨论慢慢少了，但有些老粉丝还是取关了你。',
          stateDelta: {
            stress: 25,
          },
          resourceDelta: {
            fame: -10,
          },
          tags: {
            add: ['media-abandoned-handled'],
          },
        },
        failure: {
          narrative: '沉默被解读成默认。话题热度不降反升，开始有记者联系你的前队友，连以前的采访也被人翻了出来。',
          stateDelta: {
            stress: 60,
            feel: -1.0,
          },
          resourceDelta: {
            fame: -28,
          },
          tags: {
            add: ['bad-rep', 'media-abandoned-handled'],
          },
        },
      },
      {
        id: 'public-apology',
        label: '公开道歉，正面回应',
        description: '承认错误，接受舆论的审判——但可能换来和解的机会。',
        check: {
          primary: 'mentality',
          secondary: 'intelligence',
          dc: 10,
          traitBonuses: { support: 2, selfless: 2, steady: 1 },
          traitPenalties: { ego: 3, solo: 2 },
        },
        success: {
          narrative: '你发了一段文字，没有辩解，只是如实说了当年的处境。评论区有人选择接受，但有更多人说「说出来又怎样」。名气受损，但话题比沉默收得更快一些。',
          stateDelta: {
            stress: -15,
            feel: -0.5,
          },
          resourceDelta: {
            fame: -15,
          },
          tags: {
            add: ['media-abandoned-handled'],
          },
        },
        failure: {
          narrative: '道歉被当成了公关稿。有人把你几年前的采访和这次的声明放在一起，逐句对照。争论一直持续到深夜。',
          stateDelta: {
            stress: 50,
            feel: -1.5,
          },
          resourceDelta: {
            fame: -30,
          },
          tags: {
            add: ['bad-rep', 'media-abandoned-handled'],
          },
        },
      },
    ],
  },

  {
    id: 'media-post-game-interview',
    type: 'media',
    title: '赛后采访',
    narrative:
      '赛后，记者约你复盘最后一个关键回合。「当时是谁先提出要换节奏的？」',
    stages: ['second', 'pro'],
    difficulty: 1,
    requireTags: ['has-team'],
    choices: [
      {
        id: 'credit-team',
        label: '把功劳给队友',
        description: '谈谈队友在关键回合的配合。',
        check: {
          primary: 'mentality',
          dc: 8,
          traitBonuses: { support: 2, steady: 2 },
        },
        success: {
          narrative: '你讲了队友的报点和补位。采访播出后，赞助商联系了俱乐部。',
          stateDelta: {
            feel: 0.5,
          },
          resourceDelta: {
            money: 20,
          },
          tags: {
            add: ['team-trust'],
          },
        },
        failure: {
          narrative: '你说得过于客套，反而被粉丝解读成虚伪。',
          stateDelta: {
            feel: -0.5,
          },
        },
      },
      {
        id: 'hype-personal',
        label: '炫一下：我状态来了',
        description: '镜头感十足。',
        check: {
          primary: 'mentality',
          dc: 9,
          traitBonuses: { streamer: 3, media: 2 },
          traitPenalties: { support: 1 },
        },
        success: {
          narrative: '你在镜头前自信满满，直播间大量新粉丝涌入你的频道。',
          stateDelta: {
            feel: 0.5,
          },
          resourceDelta: {
            money: 30,
          },
          tags: {
            add: ['fan-favorite'],
          },
        },
        failure: {
          narrative: '你越说越自负，社交媒体随后开始刷屏嘲讽。',
          stateDelta: {
            feel: -1.5,
            tilt: 1,
          },
          tags: {
            add: ['media-backlash'],
          },
        },
      },
      {
        id: 'short-answer',
        label: '我不太擅长说话',
        description: '低调。',
        check: {
          primary: 'intelligence',
          dc: 6,
          traitBonuses: { shy: 1 },
          traitPenalties: { streamer: 1 },
        },
        success: {
          narrative: '你礼貌带过，粉丝觉得你谦逊务实。',
          stateDelta: {
            feel: 0.5,
          },
        },
        failure: {
          narrative: '记者追问下你越答越别扭，视频被剪成尴尬合集。',
          stateDelta: {
            feel: -1,
            tilt: 1,
          },
          tags: {
            add: ['media-backlash'],
          },
        },
      },
    ],
  },
];
