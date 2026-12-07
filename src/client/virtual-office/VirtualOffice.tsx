import { useEffect, useRef, useState } from 'react';
import type { Dot, State, WorkspaceState } from '../../shared/types';
import { characters, offices, type Office } from './world';
import type { OfficeScene } from './OfficeScene';
import './office.css';
const storageKey = 'tkila.virtual-office.v1';
function read<T>(key: string, fallback: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback;
  } catch {
    return fallback;
  }
}
function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Storage may be disabled. */
  }
}
export function VirtualOffice({
  workspace,
  state,
  onChat,
  onTask,
}: {
  workspace: WorkspaceState;
  state: State;
  onChat: (dot: Dot, thread?: string) => void;
  onTask: (dot: Dot) => void;
}) {
  const [office, setOffice] = useState<Office>(
    () =>
      offices.find((o) => o.id === read<string>(storageKey, '')) ?? offices[0],
  );
  const [choosing, setChoosing] = useState(true);
  const [selected, setSelected] = useState(0);
  const [bindings, setBindings] = useState<Record<string, string>>(() =>
    read(`${storageKey}.agents`, {}),
  );
  const [failure, setFailure] = useState('');
  const host = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLElement>(null);
  const scene = useRef<OfficeScene>(undefined);
  const latest = useRef({ office, states: [] as string[] });
  const agents = characters.map((name) =>
    Object.hasOwn(bindings, name)
      ? workspace.dots.find((d) => d.id === bindings[name])
      : workspace.dots.find((d) => d.name.toUpperCase() === name),
  );
  const states = agents.map((d) => {
    if (!d || state.settings.paused) return 'stand';
    const tasks = state.tasks.filter((t) => t.dotId === d.id);
    if (tasks.some((t) => t.phase === 'waiting_approval')) return 'talk';
    if (tasks.some((t) => t.status === 'running')) return 'work';
    return 'sit';
  });
  latest.current = { office, states };
  useEffect(() => {
    let disposed = false;
    let game: import('phaser').Game | undefined;
    let observer: ResizeObserver | undefined;
    void Promise.all([import('phaser'), import('./OfficeScene')])
      .then(([{ default: Phaser }, { OfficeScene }]) => {
        if (disposed || !host.current) return;
        const next = new OfficeScene(
          latest.current.office,
          setSelected,
          latest.current.states,
        );
        scene.current = next;
        game = new Phaser.Game({
          type: Phaser.AUTO,
          parent: host.current,
          width: host.current.clientWidth,
          height: host.current.clientHeight,
          pixelArt: true,
          roundPixels: true,
          antialias: false,
          scene: next,
          scale: { mode: Phaser.Scale.RESIZE },
        });
        observer = new ResizeObserver(() => {
          if (host.current)
            game?.scale.resize(
              host.current.clientWidth,
              host.current.clientHeight,
            );
        });
        observer.observe(host.current);
      })
      .catch((e) => setFailure(String(e)));
    return () => {
      disposed = true;
      observer?.disconnect();
      game?.destroy(true);
      scene.current = undefined;
    };
  }, []);
  useEffect(() => {
    if (scene.current?.sys.isActive()) scene.current.build(office);
    save(storageKey, office.id);
  }, [office]);
  useEffect(() => {
    if (scene.current?.sys.isActive()) scene.current.sync(states);
  }, [states.join(',')]);
  useEffect(() => {
    if (scene.current?.sys.isActive()) scene.current.select(selected);
  }, [selected, office]);
  const agent = agents[selected];
  const tasks = state.tasks
    .filter((t) => t.dotId === agent?.id)
    .sort((a, b) => b.updatedAt - a.updatedAt);
  const conversations = workspace.conversations.filter(
    (c) => c.dotId === agent?.id,
  );
  return (
    <section className="virtual-office" ref={root}>
      <header className="office-toolbar">
        <div>
          <span className="eyebrow">TKILA DOTS · VIRTUAL OFFICE</span>
          <h2>{office.name}</h2>
        </div>
        <div className="office-controls">
          <button onClick={() => setChoosing(true)}>Cambiar oficina</button>
          <button
            aria-label="Alejar"
            onClick={() => scene.current?.zoom(-0.15)}
          >
            −
          </button>
          <button
            aria-label="Acercar"
            onClick={() => scene.current?.zoom(0.15)}
          >
            +
          </button>
          <button
            onClick={() => {
              void (
                document.fullscreenElement
                  ? document.exitFullscreen()
                  : root.current?.requestFullscreen()
              )?.catch(() =>
                setFailure(
                  'Pantalla completa no disponible en este navegador.',
                ),
              );
            }}
          >
            Pantalla completa
          </button>
        </div>
      </header>
      <div className="office-body">
        <div className="office-stage">
          <div
            ref={host}
            className="office-canvas"
            role="application"
            aria-label="Oficina isométrica. Selecciona personajes o usa la lista de agentes."
          />
          <p className="office-hint">
            Arrastra para explorar · Rueda para zoom · Selecciona un personaje y
            pulsa el piso para caminar
          </p>
          {failure && <p role="alert">{failure}</p>}
        </div>
        <aside className="office-panel">
          <h3>Agentes</h3>
          <div className="office-roster">
            {characters.map((name, i) => (
              <button
                key={name}
                aria-pressed={selected === i}
                onClick={() => setSelected(i)}
              >
                <span
                  className="office-avatar"
                  style={{
                    backgroundImage: `url(/virtual-office/${name.toLowerCase()}.png)`,
                  }}
                />
                {name}
                <small>{agents[i]?.name ?? 'Sin vincular'}</small>
              </button>
            ))}
          </div>
          <h3>{characters[selected]}</h3>
          <label>
            Agente vinculado
            <select
              value={agent?.id ?? ''}
              onChange={(e) => {
                const next = {
                  ...bindings,
                  [characters[selected]]: e.target.value,
                };
                setBindings(next);
                save(`${storageKey}.agents`, next);
              }}
            >
              <option value="">Sin vincular</option>
              {workspace.dots.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          {agent ? (
            <>
              <p>
                <strong>{agent.name}</strong> ·{' '}
                {state.settings.paused
                  ? 'Pausado'
                  : (tasks.find(
                      (t) =>
                        t.status === 'running' ||
                        t.phase === 'waiting_approval',
                    )?.phase ?? 'Disponible')}
              </p>
              <p className="muted">Modelo IA: no informado por la API actual</p>
              <button
                disabled={!state.configured || state.settings.paused}
                onClick={() => onTask(agent)}
              >
                Asignar tarea
              </button>
              <h4>Conversaciones</h4>
              {conversations.map((c) => (
                <button
                  className="office-conversation"
                  key={c.id}
                  onClick={() => onChat(agent, c.id)}
                >
                  {c.title}
                </button>
              ))}
              <button onClick={() => onChat(agent)}>Abrir chat</button>
              <h4>Tareas activas</h4>
              {tasks
                .filter((t) =>
                  ['running', 'queued', 'paused'].includes(t.status),
                )
                .map((t) => (
                  <p key={t.id}>
                    {t.prompt} · {t.phase ?? t.status}
                  </p>
                ))}
              <h4>Actividad reciente</h4>
              {tasks.slice(0, 5).map((t) => (
                <p key={t.id}>
                  {t.prompt}
                  <br />
                  <small>
                    {t.status} · {new Date(t.updatedAt).toLocaleString()}
                  </small>
                </p>
              ))}
              {!tasks.length && <p>Sin actividad registrada.</p>}
            </>
          ) : (
            <p>
              Vincula este personaje a un agente existente para acceder a sus
              tareas y conversaciones.
            </p>
          )}
        </aside>
      </div>
      {choosing && (
        <div
          className="office-picker"
          role="dialog"
          aria-modal="true"
          aria-label="Seleccionar oficina"
        >
          <div>
            <h2>Tu espacio de trabajo</h2>
            <p>Seis ambientes. Los mismos agentes, conversaciones y tareas.</p>
            <div className="office-cards">
              {offices.map((o) => (
                <button
                  key={o.id}
                  onClick={() => {
                    setOffice(o);
                    setChoosing(false);
                  }}
                >
                  <OfficePreview office={o} />
                  <strong>{o.name}</strong>
                  <small>
                    {office.id === o.id
                      ? 'Seleccionada · Entrar'
                      : 'Entrar a la oficina'}
                  </small>
                </button>
              ))}
            </div>
            <button onClick={() => setChoosing(false)}>
              Continuar en {office.name}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
function OfficePreview({ office }: { office: Office }) {
  return (
    <div className="office-preview" style={{ background: office.color }}>
      <img
        src={`/virtual-office/previews/${office.id}.png`}
        alt={`Vista previa de ${office.name}`}
      />
    </div>
  );
}
