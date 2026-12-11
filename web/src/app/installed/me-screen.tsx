// app 的「我」：個人設定、這台裝置的通知、登出
import { useState } from 'react';
import { NotifySection } from '../../features/settings/components/personal/notify-section';
import { PersonalSettingsModal } from '../../features/settings';
import { useParticipants, useProjects } from '../../shared/api/queries';
import type { Me } from '../../shared/api/types';
import { logout } from '../../shared/auth/session';
import { L, t } from '../../shared/i18n';
import { Avatar } from '../../shared/ui/avatar';
import { useAskAi } from '../ask-ai';
import { useMyProjects } from '../../shared/permissions/projects';
import type { ShellRoute } from '../shell/use-route';

export function MeScreen({ me, route }: { me: Me; route: ShellRoute }) {
  const projects = useMyProjects(me);
  const list = useProjects().data?.items ?? [];
  const person = (useParticipants().data ?? []).find(p => p.participantId === me.participantId) ?? me;
  const askAi = useAskAi(me, route, projects);
  const [settings, setSettings] = useState(false);
  return (
    <div className="ax-screen" data-testid="app-me">
      <header className="ax-head">
        <h1>{L('我', 'Me')}</h1>
      </header>
      <div className="ax-me">
        <Avatar of={person} />
        <b>{person.name}</b>
      </div>
      <ul className="ax-menu">
        <li>
          <button type="button" onClick={() => setSettings(true)}>
            {L('個人設定', 'Settings')} <span aria-hidden="true">›</span>
          </button>
        </li>
      </ul>
      <h2 className="m-group">{L('通知與安裝', 'Notifications and install')}</h2>
      <div className="ax-notify">
        <NotifySection />
      </div>
      <ul className="ax-menu">
        <li>
          <a href="/?app=0">{L('改用完整網站畫面', 'Switch to the full website')}</a>
        </li>
        <li>
          <button type="button" className="ax-out" onClick={() => void logout(true)}>
            {t('登出')}
          </button>
        </li>
      </ul>
      {settings && (
        <PersonalSettingsModal
          me={me}
          projects={list}
          onClose={() => setSettings(false)}
          onAskAvatar={() => askAi.ask({ kind: 'my-avatar' })}
          onAskRole={project => askAi.ask({ kind: 'role', projects: [project] })}
        />
      )}
      {askAi.dialogs}
    </div>
  );
}
