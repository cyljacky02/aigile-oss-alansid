import { L, t } from '../../shared/i18n';
import type { Page } from './logic';

const NAMES: Record<Exclude<Page, 'help' | 'perm'>, string> = {
  hub: '總覽',
  overview: '概觀',
  messages: '訊息',
  inbox: '要你處理',
  work: '看板',
  team: '團隊',
  files: '文件',
  myai: '我的 AI',
  settings: '專案設定',
  releases: '版本紀錄',
  chats: '訊息',
  mine: '卡片',
  activity: '活動',
  me: '我',
};
export const pageName = (page: Page) =>
  page === 'help' ? L('說明', 'Help') : page === 'perm' ? L('管理員設定', 'Admin settings') : t(NAMES[page]);
