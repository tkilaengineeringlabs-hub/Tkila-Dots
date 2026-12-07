import { RoutineList } from '../routines/RoutineList';
import type { DotRoutine } from '../../shared/routines';
import { DotAbilities } from '../capabilities/DotAbilities';
import { useState, type ReactNode } from 'react';
import { Plus, MessageCircle, ListChecks } from 'lucide-react';
import type { Dot, Task, Settings, Conversation } from '../../shared/types';
import { t, useLanguage } from '../i18n';
import { TaskRow } from '../TaskPresentation';
import { DotAvatar } from '../dots/DotAvatar';
import { TaskView } from './TaskView';
import { taskGroup, taskGroups } from './groups';
import { dotWorkState } from './state';
export function DotWorkPanel({
  dot,
  tasks,
  disabled,
  onCreate,
  selectedTaskId,
  onSelectTask,
  settings,
  onChat,
  onChanged,
  onConfigure,
  routines,
  onSchedule,
  onEditRoutine,
  children,
}: {
  dot: Dot;
  tasks: Task[];
  disabled: boolean;
  onCreate: () => void;
  selectedTaskId?: string;
  threadId?: string;
  onSelectTask: (id?: string) => void;
  settings: Settings;
  onChat: (chat: Conversation) => Promise<void> | void;
  onChanged: () => Promise<void> | void;
  onConfigure: () => void;
  routines: DotRoutine[];
  onSchedule: () => void;
  onEditRoutine: (routine: DotRoutine) => void;
  children: ReactNode;
}) {
  useLanguage();
  const [tab, setTab] = useState<'chat' | 'tasks' | 'abilities'>('chat');
  const ownTasks = tasks.filter((task) => task.dotId === dot.id);
  const showingTasks = !!selectedTaskId || tab === 'tasks';
  return (
    <>
      <nav className="dot-work-nav" aria-label={t('dotTasks.dotActions')}>
        <div>
          <button
            aria-pressed={!showingTasks && tab === 'chat'}
            onClick={() => {
              onSelectTask(undefined);
              setTab('chat');
            }}
          >
            <MessageCircle size={14} />
            {t('dotTasks.talk')}
          </button>
          <button
            aria-pressed={showingTasks}
            onClick={() => {
              onSelectTask(undefined);
              setTab('tasks');
            }}
          >
            <ListChecks size={14} />
            {t('dotTasks.history')}
            {ownTasks.length > 0 && <small>{ownTasks.length}</small>}
          </button>
          <button
            aria-pressed={tab === 'abilities' && !selectedTaskId}
            onClick={() => {
              onSelectTask(undefined);
              setTab('abilities');
            }}
          >
            {t('abilities.title')}
          </button>
        </div>
        <button disabled={disabled} onClick={onCreate}>
          <Plus size={14} />
          {t(showingTasks ? 'dotTasks.newTask' : 'dotTasks.giveTask')}
        </button>
      </nav>
      {tab === 'abilities' && !selectedTaskId ? (
        <DotAbilities key={dot.id} dot={dot} onConfigure={onConfigure} />
      ) : !showingTasks ? (
        children
      ) : selectedTaskId ? (
        <div className="dot-task-history">
          <TaskView
            key={selectedTaskId}
            taskId={selectedTaskId}
            dot={dot}
            settings={settings}
            onBack={() => {
              onSelectTask(undefined);
              setTab('tasks');
            }}
            onChat={(chat) => {
              onSelectTask(undefined);
              setTab('chat');
              return onChat(chat);
            }}
            onChanged={onChanged}
          />
        </div>
      ) : (
        <section className="dot-task-history">
          <DotAvatar
            appearance={dot.appearance}
            size={160}
            state={dotWorkState(ownTasks)}
            animated
          />
          <h2>{dot.name}</h2>
          <p className="muted">{t('dotTasks.recent')}</p>
          <RoutineList
            tasks={ownTasks}
            routines={routines.filter((r) => r.dotId === dot.id)}
            dots={[dot]}
            onCreate={onSchedule}
            onEdit={onEditRoutine}
            onTask={(id) => onSelectTask(id)}
            onChanged={onChanged}
          />
          {ownTasks.length ? (
            <div>
              {taskGroups.map((group) => {
                const rows = ownTasks.filter(
                  (task) => taskGroup(task) === group,
                );
                return rows.length > 0 ? (
                  <section className="task-group" key={group}>
                    <h3>
                      {t(`dotTasks.group.${group}`)}{' '}
                      <small>{rows.length}</small>
                    </h3>
                    <div className="task-list">
                      {rows.map((task) => (
                        <TaskRow
                          key={task.id}
                          task={task}
                          dot={dot}
                          onClick={() => onSelectTask(task.id)}
                        />
                      ))}
                    </div>
                  </section>
                ) : null;
              })}
            </div>
          ) : (
            <p className="muted">{t('dotTasks.empty')}</p>
          )}
        </section>
      )}
    </>
  );
}
