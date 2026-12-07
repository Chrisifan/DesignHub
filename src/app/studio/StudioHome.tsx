import type { DrawingImageCount } from '../../features/agent/drawing-count';
import { useEffect, useState } from 'react';

import type { ConversationImageAttachment } from '../../features/agent/task-service';
import type { Locale } from '../i18n';
import { HomeConversationComposer } from './HomeConversationComposer';
import { HomeDesignerRail } from './HomeDesignerRail';
import { HomeProjectActivity } from './ProjectActivity';
import type { ProjectActivities } from './use-project-activity';
import type { Project } from './types';
import { Drawer } from './Drawer';
import { PersonaInspector } from './PersonaInspector';
import type { PersonaProfile } from './personas';
import type { HomeConversationRequest } from './types';
import { t } from './ui';
import './studio-home.css';

type StudioHomeProps = {
  projects?: Project[];
  projectActivity?: { activities: ProjectActivities; loadFailed: boolean };
  onOpenProject?: (project: Project) => void;
  defaultImageCount?: DrawingImageCount;
  onDefaultImageCountChange?: (count: DrawingImageCount) => void;
  libraryId?: string;
  locale: Locale;
  profiles: PersonaProfile[];
  designersLoading?: boolean;
  transitionDirection?: 'forward' | 'backward';
  readOnly: boolean;
  conversationConnected: boolean;
  onNewProject?: (input: { designerId?: string; generationRatio: HomeConversationRequest['generationRatio'] }) => void;
  onSubmit: (input: HomeConversationRequest) => Promise<boolean>;
  notify: (message: string) => void;
};

export const StudioHome = ({
  projects = [],
  projectActivity,
  onOpenProject,
  libraryId,
  defaultImageCount = 1,
  onDefaultImageCountChange,
  locale,
  profiles,
  designersLoading = false,
  transitionDirection = 'forward',
  readOnly,
  conversationConnected,
  onNewProject,
  onSubmit,
  notify,
}: StudioHomeProps) => {
  const [selectedDesignerId, setSelectedDesignerId] = useState('');
  const [inspectedDesignerId, setInspectedDesignerId] = useState<string | null>(null);
  useEffect(() => setSelectedDesignerId(''), [libraryId]);
  useEffect(() => {
    if (selectedDesignerId && !profiles.some((profile) => profile.id === selectedDesignerId && profile.status !== 'archived')) {
      setSelectedDesignerId('');
    }
  }, [profiles, selectedDesignerId]);
  const selectedDesigner = profiles.find(
    (profile) => profile.id === selectedDesignerId && profile.status !== 'archived',
  ) ?? null;
  const hasDesigners = profiles.some((profile) => profile.status !== 'archived');
  const inspectedDesigner = profiles.find((profile) => profile.id === inspectedDesignerId && profile.status !== 'archived') ?? null;
  const submit = async (input: { message: string; attachments: ConversationImageAttachment[]; generationRatio: HomeConversationRequest['generationRatio']; defaultImageCount?: DrawingImageCount }): Promise<boolean> => {
    const succeeded = await onSubmit({
      ...input,
      ...(selectedDesignerId ? { designerId: selectedDesignerId } : {}),
    });
    if (succeeded) setSelectedDesignerId('');
    return succeeded;
  };

  return (
    <main className={`studio-home studio-view-enter studio-view-enter-${transitionDirection}`}>
      <div className="studio-home__brand" aria-label="Design Hub">
        <picture>
          <img className="studio-home__brand-mark studio-home__brand-mark--light" src="./designhub-logo-light.png" alt="Design Hub" />
          <img className="studio-home__brand-mark studio-home__brand-mark--dark" src="./designhub-logo-dark.png" alt="" aria-hidden="true" />
        </picture>
        <strong>Design Hub</strong>
      </div>
      <section className="studio-home-create" aria-label={t(locale, '创建项目', 'Create project')}>
        <header className="studio-home-create__hero">
          <h1>{t(locale, '欢迎使用 Design Hub', 'Welcome to Design Hub')}</h1>
        </header>
        <HomeConversationComposer
          defaultImageCount={defaultImageCount}
          onDefaultImageCountChange={onDefaultImageCountChange}
          locale={locale}
          readOnly={readOnly}
          conversationConnected={conversationConnected}
          designer={selectedDesigner}
          designerOptions={profiles}
          onDesignerChange={setSelectedDesignerId}
          onNewProject={(input) => onNewProject?.({ ...input, ...(selectedDesignerId ? { designerId: selectedDesignerId } : {}) })}
          onSubmit={submit}
          notify={notify}
        />
        {hasDesigners || designersLoading ? (
          <HomeDesignerRail
            locale={locale}
            profiles={profiles}
            loading={designersLoading}
            selectedId={selectedDesignerId}
            onInspect={(profile) => setInspectedDesignerId(profile.id)}
          />
        ) : null}
      </section>
      {projectActivity && onOpenProject && <HomeProjectActivity locale={locale} projects={projects} activities={projectActivity.activities} loadFailed={projectActivity.loadFailed} onOpenProject={onOpenProject} />}
      <Drawer
        open={Boolean(inspectedDesigner)}
        title={t(locale, '设计师信息', 'Designer profile')}
        locale={locale}
        onClose={() => setInspectedDesignerId(null)}
      >
        <PersonaInspector
          locale={locale}
          profile={inspectedDesigner ?? undefined}
          libraryId={libraryId}
          readOnly={readOnly}
          showActions={false}
        />
      </Drawer>
    </main>
  );
};
