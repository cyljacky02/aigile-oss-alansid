// 網址 <-> 目前所在（總覽／專案／跨專案頻道）與頁面。網址跟舊版一個字不差
export type Page =
  | 'hub'
  | 'overview'
  | 'messages'
  | 'inbox'
  | 'work'
  | 'team'
  | 'files'
  | 'myai'
  | 'settings'
  | 'perm'
  | 'releases'
  | 'help'
  | 'chats' // app 的「訊息」：對話列表
  | 'mine' // app 的「卡片」：跟我有關的卡
  | 'activity' // app 的「活動」
  | 'me'; // app 的「我」
export interface Route {
  view: string; // 'hub'、'cross' 或專案 id
  page: Page;
  section?: string;
}
interface ProjectRef {
  id: string;
  name: string;
  slug?: string;
}
const PROJECT_PAGES = ['overview', 'messages', 'inbox', 'work', 'team', 'files'] as const;
const projectPage = (x: string | undefined): Page | null =>
  x === 'my-ai' ? 'myai' : (PROJECT_PAGES.find(p => p === x) ?? null);

const decode = (x: string) => {
  try {
    return decodeURIComponent(x);
  } catch {
    return x;
  }
};

export function parseRoute(pathname: string, projects: ProjectRef[], mine: string[]): Route {
  const seg = pathname.split('/').filter(Boolean).map(decode);
  if (seg[0] === 'p' && seg[1]) {
    const found =
      projects.find(x => x.slug === seg[1]) ??
      projects.find(x => x.id === seg[1]) ??
      projects.find(x => x.name === seg[1]);
    if (found && mine.includes(found.id)) {
      if (seg[2] === 'settings') return { view: found.id, page: 'settings', section: seg[3] || '' };
      return { view: found.id, page: projectPage(seg[2]) ?? 'messages' };
    }
  }
  if (seg[0] === 'cross') return { view: 'cross', page: projectPage(seg[1]) ?? 'messages' };
  if (seg[0] === 'my-ai') return { view: 'hub', page: 'myai' };
  if (['members', 'projects', 'admin'].includes(seg[0] ?? '')) {
    return { view: 'hub', page: 'perm', section: seg[0] === 'admin' ? seg[1] || '' : seg[0] };
  }
  if (seg[0] === 'releases') return { view: 'hub', page: 'releases' };
  if (seg[0] === 'chats') return { view: 'hub', page: 'chats' };
  if (seg[0] === 'cards') return { view: 'hub', page: 'mine' };
  if (seg[0] === 'activity') return { view: 'hub', page: 'activity' };
  if (seg[0] === 'me') return { view: 'hub', page: 'me' };
  if (seg[0] === 'help') return { view: 'hub', page: 'help', section: seg[1] || '' };
  return { view: 'hub', page: 'hub' };
}

export function routePath({ view, page, section }: Route, projects: ProjectRef[]): string {
  const slug = () => encodeURIComponent(projects.find(p => p.id === view)?.slug || view);
  if (page === 'settings') return `/p/${slug()}/settings${section ? '/' + encodeURIComponent(section) : ''}`;
  if (page === 'myai') return view === 'hub' || view === 'cross' ? '/my-ai' : `/p/${slug()}/my-ai`;
  if (page === 'perm') return section ? `/admin/${encodeURIComponent(section)}` : '/admin';
  if (page === 'releases') return '/releases';
  if (page === 'chats') return '/chats';
  if (page === 'mine') return '/cards';
  if (page === 'activity') return '/activity';
  if (page === 'me') return '/me';
  if (page === 'help') return section ? `/help/${encodeURIComponent(section)}` : '/help';
  if (view === 'hub') return '/';
  return `${view === 'cross' ? '/cross' : '/p/' + slug()}/${page === 'hub' ? 'messages' : page}`;
}
