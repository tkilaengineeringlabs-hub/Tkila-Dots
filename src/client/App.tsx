import { VirtualOffice } from './virtual-office/VirtualOffice';
import { RoutineEditor } from './routines/RoutineEditor';
import { WorkActivity } from './routines/WorkActivity';
import type { DotRoutine } from '../shared/routines';
import { TaskComposer } from './tasks/TaskComposer';
import { TaskView } from './tasks/TaskView';
import { DotWorkPanel } from './tasks/DotWorkPanel';
import { dotWorkState } from './tasks/state';
import { DotCreator } from './dots/DotCreator';
import { DotMenu } from './dots/DotMenu';
import { DeleteDot } from './dots/DeleteDot';
import { ThemeToggle } from './theme/ThemeToggle';
import { localizeNotice, localizedStatus, t, useLanguage } from './i18n';
import { LanguageSelector } from './i18n/LanguageSelector';
import { openPageLink } from './page-navigation';
import { SpaceNav } from './SpaceNav';
import { SpaceWorkspace } from './SpaceWorkspace';
import { useCallback, useEffect, useState, useRef } from 'react';
import { CopilotKitProvider } from '@copilotkit/react-core/v2';
import {
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Clock3,
  Code2,
  Folder,
  Menu,
  MessageCircle,
  Monitor,
  MoreHorizontal,
  Pause,
  PanelLeft,
  Play,
  Plus,
  Search,
  Settings2,
  Trash2,
  X,
} from 'lucide-react';
import type {
  Conversation,
  Detail,
  Dot,
  Result,
  State,
  WorkspaceState,
} from '../shared/types';
import { api, ApiError, authHeaders, setToken } from './api';
import { Mascot } from './Mascot';
import { Chat } from './Chat';
import { ThreadList } from './ThreadList';
import { ResultPane } from './ResultPane';
import { WorkspaceDialog, type Dialog } from './WorkspaceDialog';

export function App() {
  useLanguage();
  const [state, setState] = useState<State>();
  const [workspace, setWorkspace] = useState<WorkspaceState>();
  const [selectedDot, setSelectedDot] = useState('');
  const [selectedThread, setSelectedThread] = useState<string>();
  const [view, rawSetView] = useState<'chat' | 'tasks' | 'memories' | 'space' | 'office'>(
    () => (/^\/approvals(?:\/|$)/.test(location.pathname) ? 'tasks' : 'chat'),
  );
  const dirtyPage = useRef(false);
  const [spaceId, setSpaceId] = useState('');
  const [pageId, setPageId] = useState<string>();
  const setDirtyPage = useCallback((value: boolean) => {
    dirtyPage.current = value;
  }, []);
  const setView = (next: typeof view) => {
    if (dirtyPage.current && !window.confirm(t('workspace.leaveDraft'))) return;
    dirtyPage.current = false;
    if (next !== 'space')
      history.replaceState(null, '', location.pathname + location.search);
    rawSetView(next);
  };
  useEffect(() => {
    let acceptedHash = location.hash;
    const navigate = () => {
      const match = location.hash.match(
        /^#\/spaces\/([^/]+)(?:\/pages\/([^/]+))?$/,
      );
      if (!match) return;
      if (dirtyPage.current && location.hash === acceptedHash) return;
      if (dirtyPage.current && !window.confirm(t('workspace.leaveDraft'))) {
        history.replaceState(null, '', acceptedHash || location.pathname);
        return;
      }
      acceptedHash = location.hash;
      dirtyPage.current = false;
      setSpaceId(match[1]);
      setPageId(match[2]);
      rawSetView('space');
      setMobile(false);
    };
    navigate();
    window.addEventListener('hashchange', navigate);
    return () => window.removeEventListener('hashchange', navigate);
  }, []);
  const openPage = (space: string, page?: string) => {
    openPageLink(`#/spaces/${space}${page ? `/pages/${page}` : ''}`);
  };

  const [error, setError] = useState('');
  const [auth, setAuth] = useState('');
  const [needsAuth, setNeedsAuth] = useState(false);
  const [dialog, setDialog] = useState<Dialog>();
  const [deletingDot, setDeletingDot] = useState<Dot>();
  const pendingDeletion = useRef<Dot | undefined>(undefined);
  const [mobile, setMobile] = useState(false);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [pane, setPane] = useState(false);
  const [capture, setCapture] = useState<Result>();
  const [prompt, setPrompt] = useState('');
  const [pendingPrompt, setPendingPrompt] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [taskDetail, setTaskDetail] = useState<Detail>();
  const [routineEditor, setRoutineEditor] = useState<{
    dot: Dot;
    routine?: DotRoutine;
  }>();
  const [taskComposerDot, setTaskComposerDot] = useState<Dot>();
  const [selectedDotTaskId, setSelectedDotTaskId] = useState<string>();
  const refresh = useCallback(async () => {
    try {
      const [s, w] = await Promise.all([
        api<State>('/state'),
        api<WorkspaceState>('/workspace'),
      ]);
      setState(s);
      const pending = pendingDeletion.current;
      setWorkspace(
        pending && !w.dots.some((item) => item.id === pending.id)
          ? { ...w, dots: [...w.dots, pending] }
          : w,
      );
      setNeedsAuth(false);
      setSelectedDot((previous) => previous || w.dots[0]?.id || '');
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) setNeedsAuth(true);
      else setError(e instanceof Error ? e.message : t('errors.connection'));
    }
  }, []);
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 3000);
    return () => clearInterval(timer);
  }, [refresh]);
  useEffect(() => {
    setCapture(undefined);
    if (!selectedThread) return;
    let active = true;
    const load = () =>
      void api<Result | null>(`/conversations/${selectedThread}/capture`)
        .then((result) => {
          if (active) setCapture(result ?? undefined);
        })
        .catch((e) => {
          if (active) setError(e.message);
        });
    load();
    const timer = setInterval(load, 3000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [selectedThread]);
  const mutate = async (path: string, method: string, body?: unknown) => {
    setError('');
    try {
      await api(path, method, body);
      await refresh();
      if (taskDetail)
        setTaskDetail(await api<Detail>(`/tasks/${taskDetail.task.id}`));
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errors.save'));
      return false;
    }
  };
  const dot =
    workspace?.dots.find((item) => item.id === selectedDot) ??
    workspace?.dots[0];
  const thread = workspace?.conversations.find(
    (item) => item.id === selectedThread && item.dotId === dot?.id,
  );
  const configured = !!workspace && workspace.setup.missing.length === 0;
  const chooseDot = (next: Dot) => {
    setSelectedDotTaskId(undefined);
    setSelectedDot(next.id);
    setSelectedThread(
      workspace?.conversations.find((item) => item.dotId === next.id)?.id,
    );
    setView('chat');
    setMobile(false);
    setPendingPrompt(undefined);
  };
  const newConversation = async (text?: string) => {
    if (!dot || !configured || busy) return;
    setBusy(true);
    setError('');
    try {
      const next = await api<Conversation>('/conversations', 'POST', {
        dotId: dot.id,
        title: text?.slice(0, 80) || t('chat.defaultTitle'),
      });
      await refresh();
      setSelectedThread(next.id);
      setPendingPrompt(text);
      setPrompt('');
      setView('chat');
      setMobile(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : t('errors.createConversation'));
    } finally {
      setBusy(false);
    }
  };
  if (needsAuth)
    return (
      <main className="unlock">
        <Mascot />
        <h1>{t('auth.title')}</h1>
        <LanguageSelector compact />
        <p>{t('auth.instructions')}</p>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setToken(auth);
            try {
              await api('/state');
              setError('');
              await refresh();
            } catch (err) {
              setError(err instanceof Error ? err.message : t('auth.rejected'));
            }
          }}
        >
          <input
            type="password"
            aria-label={t('auth.token')}
            autoComplete="current-password"
            value={auth}
            onChange={(e) => setAuth(e.target.value)}
            required
          />
          <button className="primary">{t('auth.unlock')}</button>
        </form>
        {error && (
          <p className="chat-error" role="alert">
            {localizeNotice(error)}
          </p>
        )}
        <p className="muted">{t('auth.storage')}</p>
      </main>
    );
  if (!state || !workspace)
    return (
      <main className="unlock">
        <Mascot state="working" />
        <h1>{t('workspace.loading')}</h1>
        {error && (
          <>
            <p className="chat-error">{localizeNotice(error)}</p>
            <button onClick={() => void refresh()}>{t('common.retry')}</button>
          </>
        )}
      </main>
    );
  if (!dot)
    return (
      <main className="unlock">
        <Mascot state="idle" />
        <h1>{t('navigation.dots')}</h1>
        <button
          className="primary"
          onClick={() =>
            setDialog({ type: 'dot', spaceId: workspace.spaces[0].id })
          }
        >
          {t('creator.create')}
        </button>
        {dialog?.type === 'dot' && (
          <DotCreator
            spaceId={dialog.spaceId}
            workspace={workspace}
            onClose={() => setDialog(undefined)}
            onSaved={(saved) => {
              setWorkspace((current) =>
                current
                  ? { ...current, dots: [...current.dots, saved] }
                  : current,
              );
              setDialog(undefined);
              setSelectedDot(saved.id);
              void refresh();
            }}
          />
        )}
      </main>
    );
  const content = (
    <div className={`app template-app ${navCollapsed ? 'nav-collapsed' : ''}`}>
      <nav className="icon-rail" aria-label={t('navigation.workspace')}>
        <button
          className="rail-brand"
          aria-label={t('navigation.home')}
          onClick={() => {
            setView('chat');
            setSelectedThread(undefined);
          }}
        >
          o<span>·</span>
        </button>
        <button
          aria-label={
            navCollapsed ? t('navigation.expand') : t('navigation.collapse')
          }
          onClick={() => setNavCollapsed(!navCollapsed)}
        >
          <PanelLeft size={18} />
        </button>
        <button
          aria-label={t('navigation.newChat')}
          disabled={!configured}
          onClick={() => void newConversation()}
        >
          <Plus size={19} />
        </button>
        <button
          aria-label={t('navigation.openSpaces')}
          onClick={() => {
            if (workspace.spaces[0]) openPage(workspace.spaces[0].id);
          }}
        >
          <Folder size={18} />
        </button>
        <button
          aria-label={t('navigation.openActivity')}
          onClick={() => setView('tasks')}
        >
          <Clock3 size={18} />
        </button>
        <button
          className="rail-settings"
          aria-label={t('navigation.openSettings')}
          onClick={() => setDialog({ type: 'settings' })}
        >
          <Settings2 size={18} />
        </button>
      </nav>
      <button
        className="mobile-menu icon-button"
        aria-label={t('navigation.open')}
        aria-expanded={mobile}
        aria-controls="workspace-sidebar"
        onClick={() => setMobile(true)}
      >
        <Menu size={21} />
      </button>
      {mobile && (
        <button
          className="nav-scrim"
          aria-label={t('navigation.close')}
          onClick={() => setMobile(false)}
        />
      )}
      <aside
        id="workspace-sidebar"
        className={`sidebar ${mobile ? 'open' : ''}`}
      >
        <button
          className="wordmark"
          onClick={() => {
            setView('chat');
            setSelectedThread(undefined);
          }}
        >
          <span className="dotted-logo">
            <i />
            <i />
            <i />
            <i />
          </span>
          OpenDots<span className="wordmark-dot">•</span>
        </button>
        <button
          className="new-chat nav-item"
          disabled={!configured}
          onClick={() => void newConversation()}
        >
          <Plus size={17} />
          <span>{t('navigation.newChat')}</span>
        </button>
        <div className="spaces-heading nav-label">
          {t('navigation.dotHeading')}
          <button
            className="icon-button"
            aria-label={t('navigation.createDot')}
            onClick={() =>
              setDialog({ type: 'dot', spaceId: workspace.spaces[0].id })
            }
          >
            <Plus size={14} />
          </button>
        </div>
        <nav className="dots-nav" aria-label={t('navigation.dots')}>
          {workspace.dots.map((item) => (
            <div className="dot-nav-row" key={item.id}>
              <button
                className={`dot-nav ${dot.id === item.id && view === 'chat' ? 'active' : ''}`}
                aria-current={
                  dot.id === item.id && view === 'chat' ? 'page' : undefined
                }
                onClick={() => chooseDot(item)}
              >
                <Mascot
                  identity={item.id}
                  appearance={item.appearance}
                  state={dotWorkState(
                    state.tasks.filter((task) => task.dotId === item.id),
                  )}
                  name={item.name}
                  small
                  decorative
                />
                <span>{item.name}</span>
              </button>
              <DotMenu
                dot={item}
                onEdit={() =>
                  setDialog({ type: 'dot', dot: item, spaceId: item.spaceId })
                }
                onDelete={() => {
                  pendingDeletion.current = item;
                  setDeletingDot(item);
                }}
              />
            </div>
          ))}
        </nav>
        <div className="spaces-heading nav-label">
          {t('navigation.spaceHeading')}
          <button
            className="icon-button"
            aria-label={t('navigation.createSpace')}
            onClick={() => setDialog({ type: 'space' })}
          >
            <Plus size={14} />
          </button>
        </div>
        <nav className="spaces-nav" aria-label={t('navigation.spaces')}>
          {workspace.spaces.map((space) => (
            <SpaceNav
              key={space.id}
              space={space}
              active={view === 'space' && spaceId === space.id}
              pageId={pageId}
              onOpen={(id) => openPage(space.id, id)}
            />
          ))}
        </nav>
        {configured ? (
          <ThreadList
            dotId={dot.id}
            dots={workspace.dots}
            local={workspace.conversations}
            selected={view === 'chat' ? selectedThread : undefined}
            onSelect={(id) => {
              const conversation = workspace.conversations.find(
                (item) => item.id === id,
              );
              if (conversation) setSelectedDot(conversation.dotId);
              setSelectedThread(id);
              setView('chat');
              setMobile(false);
            }}
            onNew={() => void newConversation()}
          />
        ) : (
          <div className="sidebar-empty">{t('chat.setupRequired')}</div>
        )}
        <div className="sidebar-bottom">
          <button className={`nav-item ${view === 'office' ? 'active' : ''}`} onClick={() => { setView('office'); setMobile(false); }}><Monitor size={17}/><span>Virtual Office</span></button>
          <button
            className={`nav-item ${view === 'tasks' ? 'active' : ''}`}
            onClick={() => {
              setView('tasks');
              setMobile(false);
            }}
          >
            <Clock3 size={17} />
            <span>
              {t('navigation.activity')}
              {((state.notifications ?? []).some((n) => !n.readAt) ||
                (state.approvalPendingCount ?? 0) > 0) && (
                <i className="work-badge">
                  {state.approvalPendingCount ||
                    (state.notifications ?? []).filter((n) => !n.readAt).length}
                </i>
              )}
            </span>
            <small>{state.tasks.length}</small>
          </button>
          <button
            className={`nav-item ${view === 'memories' ? 'active' : ''}`}
            onClick={() => {
              setView('memories');
              setMobile(false);
            }}
          >
            <BookOpen size={17} />
            <span>{t('navigation.memories')}</span>
            <small>{state.memories.length}</small>
          </button>
          <button
            className="nav-item"
            onClick={() => setDialog({ type: 'settings' })}
          >
            <Settings2 size={17} />
            <span>{t('navigation.settings')}</span>
          </button>
          <a
            className="nav-item"
            href="https://github.com/CopilotKit/OpenDots"
            target="_blank"
            rel="noreferrer"
          >
            <Code2 size={17} />
            <span>{t('navigation.customize')}</span>
            <ArrowUpRight size={13} />
          </a>
          <div className="sidebar-preferences">
            <LanguageSelector compact />
            <ThemeToggle />
          </div>
          <div className="version">
            {t('navigation.template')} <span>v0.1</span>
          </div>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <button
            className="desktop-nav-toggle document-icon"
            aria-label={
              navCollapsed ? t('navigation.show') : t('navigation.hide')
            }
            onClick={() => setNavCollapsed(!navCollapsed)}
          >
            <PanelLeft size={18} />
          </button>
          <div className="breadcrumbs">
            <span>
              {view === 'space'
                ? workspace.spaces.find((space) => space.id === spaceId)?.name
                : t('navigation.dots')}
            </span>
            <span>/</span>
            <strong>
              {view === 'chat'
                ? dot.name
                : view === 'tasks'
                  ? t('navigation.activityTitle')
                  : view === 'space'
                    ? t('navigation.pages')
                    : view === 'office' ? 'Virtual Office' : t('navigation.memories')}
            </strong>
          </div>
          <div className="top-actions">
            <span className="mode-badge">
              {configured
                ? t('navigation.selfHosted')
                : t('navigation.setupRequired')}
            </span>
            <button
              className="pause-button"
              aria-label={
                state.settings.paused
                  ? t('navigation.resumeAll')
                  : t('navigation.pauseAll')
              }
              onClick={() =>
                void mutate('/settings', 'PATCH', {
                  paused: !state.settings.paused,
                })
              }
            >
              {state.settings.paused ? <Play size={14} /> : <Pause size={14} />}
              <span>
                {state.settings.paused ? t('common.resume') : t('common.pause')}
              </span>
            </button>
            <button
              className="icon-button"
              aria-label={
                pane
                  ? t('navigation.hideComputer')
                  : t('navigation.showComputer')
              }
              aria-expanded={pane}
              onClick={() => setPane(!pane)}
            >
              <Monitor size={18} />
            </button>
          </div>
        </header>
        {error && (
          <div className="error-banner" role="alert">
            <span>{localizeNotice(error)}</span>
            <button
              className="icon-button"
              aria-label={t('navigation.dismissError')}
              onClick={() => setError('')}
            >
              <X size={16} />
            </button>
          </div>
        )}
        {state.settings.paused && (
          <div className="notice">{t('workspace.paused')}</div>
        )}
        {view === 'office' ? (
          <VirtualOffice workspace={workspace} state={state} onTask={setTaskComposerDot} onChat={(target, threadId) => { chooseDot(target); setSelectedThread(threadId); }} />
        ) : view === 'space' ? (
          <SpaceWorkspace
            key={spaceId}
            space={
              workspace.spaces.find((s) => s.id === spaceId) ??
              workspace.spaces[0]
            }
            pageId={pageId}
            workspace={workspace}
            paused={state.settings.paused}
            onPage={(id) => openPage(spaceId, id)}
            onSettings={() => setDialog({ type: 'settings' })}
            onCreateDot={() => setDialog({ type: 'dot', spaceId })}
            onDirty={setDirtyPage}
            onRefresh={refresh}
            onSchedule={(threadId) => setDialog({ type: 'schedule', threadId })}
            onThread={(id) => {
              const target = workspace.conversations.find((t) => t.id === id);
              if (target) {
                setView('chat');
                setSelectedDot(target.dotId);
                setSelectedThread(id);
              }
            }}
          />
        ) : view === 'chat' ? (
          <div className={`chat-workspace ${pane ? 'split' : ''}`}>
            <div className="chat-column">
              <DotWorkPanel
                key={dot.id}
                dot={dot}
                threadId={thread?.id}
                tasks={state.tasks.filter((task) => task.dotId === dot.id)}
                disabled={!configured || state.settings.paused}
                routines={state.routines ?? []}
                onSchedule={() => setRoutineEditor({ dot })}
                onEditRoutine={(routine) => setRoutineEditor({ dot, routine })}
                onCreate={() => setTaskComposerDot(dot)}
                onConfigure={() => setDialog({ type: 'settings' })}
                selectedTaskId={
                  state.tasks.some(
                    (task) =>
                      task.id === selectedDotTaskId && task.dotId === dot.id,
                  )
                    ? selectedDotTaskId
                    : undefined
                }
                onSelectTask={setSelectedDotTaskId}
                settings={state.settings}
                onChanged={refresh}
                onChat={async (conversation) => {
                  await refresh();
                  setSelectedDot(conversation.dotId);
                  setSelectedThread(conversation.id);
                  setPendingPrompt(undefined);
                  setSelectedDotTaskId(undefined);
                  setView('chat');
                }}
              >
                {thread && configured ? (
                  <Chat
                    agentRuns={(state.agentRuns ?? []).filter(
                      (r) => r.threadId === thread.id,
                    )}
                    key={thread.id}
                    thread={thread}
                    dot={dot}
                    initialPrompt={pendingPrompt}
                    onConsumed={() => setPendingPrompt(undefined)}
                    voiceReady={workspace.setup.voice}
                    calls={workspace.calls.filter(
                      (call) => call.threadId === thread.id,
                    )}
                    paused={
                      state.settings.paused ||
                      state.tasks.some(
                        (task) =>
                          task.kind === 'dot' &&
                          task.threadId === thread.id &&
                          (['running', 'queued'].includes(task.status) ||
                            task.phase === 'waiting_approval'),
                      )
                    }
                    onSaved={refresh}
                    onComputer={() => setPane(true)}
                    onSchedule={() =>
                      setDialog({ type: 'schedule', threadId: thread.id })
                    }
                  />
                ) : (
                  <div className="new-conversation">
                    <div className="empty-chat-persona">
                      <Mascot
                        identity={dot.id}
                        appearance={dot.appearance}
                        name={dot.name}
                        state={
                          state.settings.paused
                            ? 'paused'
                            : dotWorkState(
                                state.tasks.filter(
                                  (task) => task.dotId === dot.id,
                                ),
                              )
                        }
                      />
                      <h2>{dot.name}</h2>
                      <p>{dot.instructions}</p>
                      <button
                        className="text-button"
                        onClick={() =>
                          setDialog({ type: 'dot', dot, spaceId: dot.spaceId })
                        }
                      >
                        {t('dots.edit')} <MoreHorizontal size={14} />
                      </button>
                    </div>
                    {!configured && (
                      <div className="setup-card">
                        <span className="setup-icon">
                          <Settings2 size={20} />
                        </span>
                        <div>
                          <strong>{t('chat.connectTitle')}</strong>
                          <p>{t('chat.connectInstructions')}</p>
                          <a
                            href="https://github.com/CopilotKit/OpenDots/blob/main/docs/SETUP.md"
                            target="_blank"
                            rel="noreferrer"
                          >
                            {t('settings.setupGuide')}{' '}
                            <ArrowUpRight size={12} />
                          </a>
                        </div>
                      </div>
                    )}
                    <form
                      className="composer"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void newConversation(prompt);
                      }}
                    >
                      <textarea
                        aria-label={t('chat.start')}
                        placeholder={
                          configured
                            ? t('chat.placeholder', { name: dot.name })
                            : t('chat.startAfterSetup')
                        }
                        value={prompt}
                        maxLength={4000}
                        onChange={(e) => setPrompt(e.target.value)}
                        disabled={!configured}
                      />
                      <div className="composer-bottom">
                        <span>
                          <MessageCircle size={14} />
                          {t('chat.continuity')}
                        </span>
                        <button
                          className="send-button"
                          aria-label={t('chat.startAction')}
                          disabled={!configured || busy || !prompt.trim()}
                        >
                          <ArrowUp size={19} />
                        </button>
                      </div>
                    </form>
                    <div className="starter-suggestions">
                      {[
                        t('chat.suggestionReflect'),
                        t('chat.suggestionResearch'),
                        t('chat.suggestionPlan'),
                      ].map((text) => (
                        <button
                          key={text}
                          disabled={!configured}
                          onClick={() => setPrompt(text)}
                        >
                          {text}
                          <ArrowUpRight size={12} />
                        </button>
                      ))}
                    </div>
                    <div className="connection-note">
                      <span
                        className={`online-dot ${workspace.setup.slack === 'online' ? '' : 'off'}`}
                      />
                      Slack · {localizedStatus(workspace.setup.slack)}
                      <button
                        className="text-button"
                        onClick={() => setDialog({ type: 'settings' })}
                      >
                        {t('settings.details')}
                      </button>
                    </div>
                  </div>
                )}
              </DotWorkPanel>
            </div>
            {pane && (
              <ResultPane
                key={dot.id}
                dots={workspace.dots}
                defaultDotId={dot.id}
                latest={capture}
                dotState="idle"
                onClose={() => setPane(false)}
              />
            )}
          </div>
        ) : (
          <main className="main-content">
            <div className="page-heading">
              <div>
                <span className="eyebrow">{t('workspace.heading')}</span>
                <h1>
                  {view === 'memories'
                    ? t('navigation.memories')
                    : t('tasks.title')}
                </h1>
                <p>
                  {view === 'memories'
                    ? t('memories.description')
                    : t('tasks.description')}
                </p>
              </div>
              {view === 'memories' && (
                <button
                  className="primary"
                  onClick={() => setDialog({ type: 'memory' })}
                >
                  <Plus size={15} />
                  {t('memories.add')}
                </button>
              )}
            </div>
            {view === 'memories' ? (
              <>
                <div className="memory-grid">
                  {state.memories.map((memory) => (
                    <article className="memory-card" key={memory.id}>
                      <BookOpen size={18} />
                      <p>{memory.text}</p>
                      <div>
                        <small>
                          {state.settings.memoryAllowed
                            ? t('memories.available')
                            : t('memories.disabled')}
                        </small>
                        <button
                          className="icon-button"
                          aria-label={t('memories.edit')}
                          onClick={() => setDialog({ type: 'memory', memory })}
                        >
                          <MoreHorizontal size={17} />
                        </button>
                        <button
                          className="icon-button"
                          aria-label={t('memories.delete')}
                          onClick={() =>
                            void mutate(`/memories/${memory.id}`, 'DELETE', {})
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
                {!state.memories.length && (
                  <div className="large-empty">
                    <Mascot />
                    <h2>{t('memories.emptyTitle')}</h2>
                    <p>{t('memories.emptyDescription')}</p>
                  </div>
                )}
              </>
            ) : (
              <>
                {!taskDetail && (
                  <>
                    <label className="search-box">
                      <Search size={16} />
                      <input
                        aria-label={t('tasks.search')}
                        placeholder={t('tasks.searchPlaceholder')}
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                      />
                    </label>
                    <WorkActivity
                      onConversation={(dotId, threadId) => {
                        const dot = workspace.dots.find((d) => d.id === dotId);
                        if (dot) {
                          chooseDot(dot);
                          setSelectedThread(threadId);
                        }
                      }}
                      state={state}
                      dots={workspace.dots}
                      search={search}
                      onChanged={refresh}
                      onConnector={(dotId, approvalId) => {
                        const responsible = workspace.dots.find(
                          (d) => d.id === dotId,
                        );
                        if (!responsible) return;
                        void api<import('../shared/connectors').ConnectorHub>(
                          `/dots/${dotId}/connectors`,
                        )
                          .then((hub) => {
                            chooseDot(responsible);
                            const proposal = hub.approvals.find(
                              (a) => a.id === approvalId,
                            );
                            if (proposal?.threadId)
                              setSelectedThread(proposal.threadId);
                          })
                          .catch((e) => setError(e.message));
                      }}
                      onEdit={(routine) => {
                        const responsible = workspace.dots.find(
                          (dot) => dot.id === routine.dotId,
                        );
                        if (responsible)
                          setRoutineEditor({ dot: responsible, routine });
                      }}
                      onTask={(id) => {
                        void api<Detail>(`/tasks/${id}`)
                          .then(setTaskDetail)
                          .catch((error) => setError(error.message));
                      }}
                    />
                    {!state.tasks.length &&
                      !state.routines?.length &&
                      !state.connectorExecutions?.length && (
                        <div className="large-empty">
                          <Clock3 size={32} />
                          <h2>{t('tasks.emptyTitle')}</h2>
                          <p>{t('tasks.emptyDescription')}</p>
                        </div>
                      )}
                  </>
                )}
                {taskDetail && (
                  <TaskView
                    taskId={taskDetail.task.id}
                    dot={workspace.dots.find(
                      (item) => item.id === taskDetail.task.dotId,
                    )}
                    settings={state.settings}
                    onBack={() => setTaskDetail(undefined)}
                    onChanged={refresh}
                    onChat={async (conversation) => {
                      await refresh();
                      setSelectedDot(conversation.dotId);
                      setSelectedThread(conversation.id);
                      setPendingPrompt(undefined);
                      setSelectedDotTaskId(undefined);
                      setTaskDetail(undefined);
                      setView('chat');
                    }}
                  />
                )}
              </>
            )}
          </main>
        )}
        {pane && view !== 'chat' && (
          <div className="computer-overlay">
            <ResultPane
              key={view === 'space' ? spaceId : dot.id}
              dots={workspace.dots}
              defaultDotId={
                view === 'space'
                  ? (workspace.dots.find((candidate) =>
                      candidate.spaceIds.includes(spaceId),
                    )?.id ?? dot.id)
                  : dot.id
              }
              dotState="idle"
              onClose={() => setPane(false)}
            />
          </div>
        )}
      </div>
      {routineEditor && (
        <RoutineEditor
          dot={routineEditor.dot}
          routine={routineEditor.routine}
          onClose={() => setRoutineEditor(undefined)}
          onSaved={refresh}
        />
      )}
      {taskComposerDot && (
        <TaskComposer
          dot={taskComposerDot}
          settings={state.settings}
          onClose={() => setTaskComposerDot(undefined)}
          onCreated={(task) => {
            setTaskComposerDot(undefined);
            setSelectedDot(task.dotId!);
            setSelectedDotTaskId(task.id);
            if (view !== 'office') setView('chat');
            void refresh();
          }}
        />
      )}
      {deletingDot && (
        <DeleteDot
          dot={deletingDot}
          onClose={() => setDeletingDot(undefined)}
          onDeleted={() => {
            pendingDeletion.current = undefined;
            setWorkspace((current) =>
              current
                ? {
                    ...current,
                    dots: current.dots.filter(
                      (item) => item.id !== deletingDot.id,
                    ),
                  }
                : current,
            );
            if (dot.id === deletingDot.id) {
              setSelectedDot('');
              setSelectedThread(undefined);
              setSelectedDotTaskId(undefined);
              setView('chat');
            }
            setDeletingDot(undefined);
            void refresh();
          }}
        />
      )}
      {dialog?.type === 'dot' ? (
        <DotCreator
          dot={dialog.dot}
          spaceId={dialog.spaceId}
          workspace={workspace}
          onClose={() => setDialog(undefined)}
          onSaved={(saved) => {
            setWorkspace((current) =>
              current
                ? {
                    ...current,
                    dots: current.dots.some((d) => d.id === saved.id)
                      ? current.dots.map((d) => (d.id === saved.id ? saved : d))
                      : [...current.dots, saved],
                  }
                : current,
            );
            setDialog(undefined);
            if (!dialog.dot) chooseDot(saved);
            void refresh();
          }}
        />
      ) : (
        dialog && (
          <WorkspaceDialog
            dialog={dialog}
            state={state}
            workspace={workspace}
            onClose={() => setDialog(undefined)}
            mutate={mutate}
          />
        )
      )}
    </div>
  );
  return configured ? (
    <CopilotKitProvider
      runtimeUrl="/api/copilotkit"
      headers={authHeaders()}
      enableInspector={false}
    >
      {content}
    </CopilotKitProvider>
  ) : (
    content
  );
}
