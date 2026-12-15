/**
 * The headers of the Studio pages, shared by the real screens (Studio chunk) and by the frame a route shows while it
 * waits for that chunk or for the owner check (lazy-studio.tsx), so the header is at its loaded height from the first
 * frame and does not move when the page arrives. First-screen module: plain data, no Studio imports.
 *
 * `trailing` is the title row's right side on the real screen ('always', or only on non-compact 'wide' layouts). It
 * shows owner-dependent numbers, so while waiting the frame draws a blank placeholder of the same box, sized by
 * `sample` (a typical label; never shown).
 */
export type StudioCopy = { zh: string; en: string };

export type StudioPageHeader = {
  title: StudioCopy;
  description?: StudioCopy;
  trailing?: { when: 'always' | 'wide'; sample: StudioCopy };
};

export const STUDIO_PAGE_HEADERS = {
  studio: { title: { zh: '工作室', en: 'Studio' } },
  ledger: {
    title: { zh: '日常收支与预算账本', en: 'Daily Cashflow & Budget' },
    description: {
      zh: '支持一句话智能记账、一键高频闪记、分类算式键盘与 14 日消费脉搏，自动同步至全量备份。',
      en: '1-second natural language logging, 1-tap presets, category calculator pad, and 14-day spend pulse.',
    },
    trailing: { when: 'wide', sample: { zh: '今日可花 ¥0 · 本月已支 ¥0', en: 'Safe ¥0/d · Spent ¥0' } },
  },
  study: {
    title: { zh: '《AI 从零到架构师 · 交互式插图读本》', en: 'The Illustrated Interactive Book of AI' },
    description: {
      zh: '像翻开一本带有活动插图的精装书：一页开篇故事、一页可拨动的书中插图、一页划线旁批、一页掩卷手札。',
      en: 'Read like an illustrated hardcover book: Narrative intro, interactive figure, margin notes, and reflection.',
    },
    trailing: { when: 'always', sample: { zh: '📖 今日已读 0m · 累计 00.0h ▼', en: '📖 Today 0m · 00.0h ▼' } },
  },
  browser: {
    title: {
      zh: '🌐 独立探索浏览器 · ArXiv / GitHub / Google / 百科聚合直搜',
      en: '🌐 Research Browser · ArXiv, GitHub, Google & Wiki',
    },
    description: {
      zh: '支持 ArXiv 论文、GitHub 开源仓库、Google / Bing 网页、维基百科、HackerNews 与本地知识库一键聚合直搜；支持「纸书净读模式」与「网页原貌窗口」自由切换。',
      en: 'Direct search across ArXiv, GitHub, Google/Bing, Wikipedia, HackerNews, and local knowledge base with Reader Mode & Web View.',
    },
    trailing: { when: 'wide', sample: { zh: '7 大引擎直连 · 纸书净读', en: '7 Engines · Reader Mode' } },
  },
  fitness: {
    title: {
      zh: '💪 健身中心 · 分化训练、肌群热力与 1RM 负荷追踪',
      en: '💪 Fitness Studio · Splits, Volume & 1RM Tracker',
    },
    description: {
      zh: '涵盖推/拉/腿/心肺四大分化训练模板、Epley 1RM 极限力量估算、全身肌群激活度追踪与组间休息倒计时。',
      en: 'Push/Pull/Legs/Cardio workout splits, Epley 1RM estimation, muscle activation heatmap, and rest timer.',
    },
    trailing: { when: 'wide', sample: { zh: '今日已完成 0 组', en: 'Today 0 sets' } },
  },
} as const satisfies Record<string, StudioPageHeader>;
