// app 的聊天室：功能沿用網站的訊息頁，樣子在 app.css 改成對話泡泡
import { useState, type MouseEvent } from 'react';
import { FilesPage } from '../../features/docs';
import { useParticipants } from '../../shared/api/queries';
import type { Me } from '../../shared/api/types';
import { L, t } from '../../shared/i18n';
import type { MyProjects } from '../../shared/permissions/projects';
import { ProjectIcon } from '../../shared/ui/project-icon';
import { MessagesScreen } from '../messages-screen';
import { MyCardsScreen } from '../mobile/my-cards-screen';

type Tab = 'chat' | 'cards' | 'files';

/** 點一下訊息才出現「回覆／建卡」，平常是乾淨的泡泡 */
function toggleActions(e: MouseEvent<HTMLDivElement>) {
  const target = e.target as HTMLElement;
  if (target.closest('button, a, input, textarea, summary, label, .msg-foot')) return;
  const msg = target.closest('.msg');
  if (!msg) return;
  const open = msg.hasAttribute('data-actions');
  e.currentTarget.querySelectorAll('.msg[data-actions]').forEach(m => m.removeAttribute('data-actions'));
  if (!open) msg.setAttribute('data-actions', '');
}

export function ChatRoom({
  me,
  view,
  projects,
  onBack,
  openCard,
}: {
  me: Me;
  view: string;
  projects: MyProjects;
  onBack: () => void;
  openCard: (cardId: string | null, step?: string | null) => void;
}) {
  const people = useParticipants().data ?? [];
  const [tab, setTab] = useState<Tab>('chat');
  const [tools, setTools] = useState(false);
  const project = view === 'cross' ? null : view;
  const members = project ? people.filter(p => p.projects?.includes(project)).length : 0;
  const name = project ? projects.name(project) : t('跨專案頻道');
  const tabs: Array<[Tab, string]> = [
    ['chat', L('對話', 'Chat')],
    ['cards', L('卡片', 'Cards')],
    ['files', L('文件', 'Files')],
  ];
  return (
    <div className="ax-chat" data-testid="app-chat" data-tools={tools ? '' : undefined}>
      <header className="ax-head">
        <button type="button" className="ax-round ax-back" aria-label={L('返回', 'Back')} onClick={onBack}>
          ‹
        </button>
        <ProjectIcon id={view} projects={projects} />
        <h1>
          {name}
          {!!members && <span className="muted small">{L(`${members} 位成員`, `${members} members`)}</span>}
        </h1>
        {project && (
          <div className="ax-tabs" role="tablist">
            {tabs.map(([key, label]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        <button
          type="button"
          className="ax-round"
          aria-label={L('搜尋與篩選', 'Search and filter')}
          aria-pressed={tools}
          onClick={() => setTools(!tools)}
        >
          ⓘ
        </button>
      </header>
      {tab === 'chat' && (
        <div className="ax-chat-body" onClick={toggleActions}>
          <MessagesScreen me={me} view={view} onOpenCard={openCard} />
        </div>
      )}
      {tab === 'cards' && project && (
        <div className="ax-scroll">
          <MyCardsScreen me={me} openCard={openCard} project={project} />
        </div>
      )}
      {tab === 'files' && project && (
        <div className="ax-scroll">
          <FilesPage
            me={me}
            projectId={project}
            onOpenCard={id => openCard(id)}
            onGoAdminAudit={() => location.assign('/?app=0')}
            onGoKbSettings={() => location.assign('/?app=0')}
          />
        </div>
      )}
    </div>
  );
}
