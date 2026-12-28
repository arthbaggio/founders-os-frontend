// O Mission Control: o segundo cérebro inteiro numa tela, sobre o mapa.
//
// Três páginas: Tarefas, Espaço e Time.
// · Tarefas: o quadro (Pilha · A fazer · Fazendo · Revisão · Feito · Depois) e o
//   calendário da semana, lendo memory/to-dos.md (o mesmo arquivo da skill /todo).
//   O agente de cada tarefa é escolhido no detalhe dela e só é acionado em Fazendo.
// · Time: cada agente com o mascote do OpenBot e o que está fazendo agora, o
//   organograma e, ao lado, o que espera a pessoa, as prioridades, as rotinas, as
//   pendências do wiki e a atividade recente.
import { useCallback, useEffect, useMemo, useState } from "react";
import { css } from "../css";
import { Svg } from "./Icons";
import { Space } from "./Space";
import { TaskBoard } from "./TaskBoard";
import { TaskCalendar } from "./TaskCalendar";
import {
  areaColorOf,
  cap,
  colorOf,
  dayShort,
  dueLabel,
  Face,
  GOLD,
  GREEN,
  isBusy,
  isStuck,
  LABEL,
  MUTED,
  PANEL,
  plain,
  post,
  RED,
  slotLabel,
  startMs,
  startText,
  STATUS_INFO,
  todayYmd,
  type Agent,
  type AgentState,
  type Status,
  type Task,
  type TaskPatch,
} from "./taskKit";

type State = AgentState;
type Data = {
  openbot: { connected: boolean; reason: string | null };
  history: boolean;
  agents: Agent[];
  mission: { agents: Record<string, AgentState>; activity: { agentId: string; text: string; at: string }[] } | null;
  pending: Record<string, { prompts?: any[]; approvals?: any[] } | null>;
  setup: { installed: boolean; running: boolean; localScripts: boolean; connector: { connectedAt: string | null; lastUse: string | null } } | null;
  team: string;
  priorities: { updated: string; items: { title: string; detail: string }[] };
  brainPending: { page: string; area: string; text: string }[];
  org?: OrgData;
};
type Page = "tarefas" | "espaco" | "time";
type TaskView = "quadro" | "calendario";
const TASK_VIEWS: [TaskView, string, string][] = [
  ["quadro", "Quadro", "M4 4h4v16H4zM10 4h4v10h-4zM16 4h4v13h-4z"],
  ["calendario", "Calendário", "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4"],
];
const hour = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const ago = (iso: string) => {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (minutes < 1) return "agora";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  return `há ${Math.round(hours / 24)} d`;
};
const when = (iso: string) => {
  const date = new Date(iso);
  const today = new Date();
  if (date.toDateString() === today.toDateString()) return "Hoje " + hour(iso);
  if (date.toDateString() === new Date(today.getTime() + 86400000).toDateString()) return "Amanhã " + hour(iso);
  return date.toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" }) + " " + hour(iso);
};
const RUN: Record<string, [string, string]> = {
  succeeded: ["Deu certo", GREEN],
  failed: ["Falhou", RED],
  interrupted: ["Interrompida", RED],
  "needs-attention": ["Pede atenção", GOLD],
  running: ["Rodando", GOLD],
  queued: ["Na fila", GOLD],
  cancelled: ["Cancelada", MUTED],
};

type Props = { close: () => void; openAgent: (area: string) => void; setup: () => void; openPage: (path: string) => void };

export function MissionControl({ close, openAgent, setup, openPage }: Props) {
  const [data, setData] = useState<Data | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [failed, setFailed] = useState(false);
  const [error, setError] = useState("");
  const [tab, setTab] = useState<"agenda" | "pendencias" | "atividade">("pendencias");
  const [newTick, setNewTick] = useState(0);
  const [view, setView] = useState<TaskView>(() => {
    try {
      return localStorage.getItem("fos-tasks-view") === "calendario" ? "calendario" : "quadro";
    } catch {
      return "quadro";
    }
  });
  const [selected, setSelected] = useState<string | null>(null);
  const [page, setPage] = useState<Page>(() => {
    try {
      const saved = localStorage.getItem("fos-mission-page");
      return saved === "time" || saved === "espaco" ? saved : "tarefas";
    } catch {
      return "tarefas";
    }
  });
  const pickPage = (next: Page) => {
    setPage(next);
    try {
      localStorage.setItem("fos-mission-page", next);
    } catch {}
  };
  const pickView = (next: TaskView) => {
    setView(next);
    try {
      localStorage.setItem("fos-tasks-view", next);
    } catch {}
  };

  const load = useCallback(() => {
    fetch("/api/mission", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : Promise.reject()))
      .then((next: Data) => {
        setData(next);
        setFailed(false);
      })
      .catch(() => setFailed(true));
    fetch("/api/tasks", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((next) => next && setTasks(next.tasks))
      .catch(() => null);
  }, []);
  useEffect(() => {
    load();
    const timer = window.setInterval(load, 4000);
    return () => window.clearInterval(timer);
  }, [load]);

  const run = async (url: string, body: unknown) => {
    setError("");
    try {
      const out = await post(url, body);
      if (out.tasks) setTasks(out.tasks);
      if (out.warning) setError(out.warning);
    } catch (err) {
      const tasksBack = (err as { data?: { tasks?: Task[] } }).data?.tasks;
      if (tasksBack) setTasks(tasksBack);
      setError(err instanceof Error ? err.message : "Não deu certo");
    }
    load();
  };

  const agents = data?.agents ?? [];
  const live = agents.filter((one) => one.openbot);
  const stateOf = (agent?: Agent) => (agent?.openbot ? data?.mission?.agents[agent.openbot.id] : undefined);
  const agentById = (id: string) => agents.find((one) => one.openbot?.id === id);
  const open = (agent: Agent) => openAgent(agent.owns?.[0] ?? agent.name);
  const areas = useMemo(() => [...new Set(agents.flatMap((one) => one.owns ?? []))], [agents]);

  const waits = live.flatMap((agent) => {
    const pending = data?.pending[agent.openbot!.id];
    return [...(pending?.approvals ?? []).map((one) => ({ agent, kind: "approval" as const, one })), ...(pending?.prompts ?? []).map((one) => ({ agent, kind: "prompt" as const, one }))];
  });
  const routines = live
    .flatMap((agent) => (stateOf(agent)?.routines ?? []).map((routine) => ({ agent, routine })))
    .filter((item) => item.routine.active && item.routine.next)
    .sort((a, b) => a.routine.next!.localeCompare(b.routine.next!));
  const openCount = tasks.filter((one) => one.status !== "feito").length;
  const review = tasks.filter((one) => one.status === "revisao").length;
  const working = live.filter((one) => stateOf(one)?.working).length;
  const tasksWith = (agent: Agent) => tasks.filter((one) => isBusy(one) && one.run?.agentKey === agent.key).length;
  // O resumo do quadro: a pilha e o dia ("0 de 3 feitas hoje" conta o que saiu da pilha).
  const day = todayYmd();
  const deckCount = tasks.filter((one) => one.status === "pilha").length;
  const doneToday = tasks.filter((one) => one.status === "feito" && one.doneAt === day).length;
  const planned = doneToday + tasks.filter((one) => one.status === "a-fazer" || one.status === "fazendo" || one.status === "revisao").length;
  const loose = tasks.filter((one) => !one.start && one.status !== "feito" && one.status !== "depois" && one.status !== "revisao").length;
  const taskSummary =
    view === "calendario"
      ? `${loose} sem horário · ${tasks.filter((one) => one.start && one.status !== "feito" && one.start.slice(0, 10) === day).length} na agenda hoje`
      : `${deckCount ? `${deckCount} na pilha` : "Pilha vazia"} · ${doneToday} de ${planned} ${planned === 1 ? "feita" : "feitas"} hoje`;

  const problems = data?.setup
    ? [
        !data.openbot.connected && "OpenBot desconectado",
        !data.setup.localScripts && "Local scripts desligado",
        data.team !== "pronto" && "Time não montado",
        !data.setup.connector.connectedAt && "Conector desligado",
      ].filter(Boolean)
    : [];
  const healthTip = data?.setup
    ? [
        data.openbot.connected ? "OpenBot conectado" : "OpenBot desconectado",
        data.setup.localScripts ? "Local scripts ligado" : "Local scripts desligado",
        data.team === "pronto" ? "Time montado" : "Time não montado",
        data.setup.connector.lastUse ? "Conector usado " + ago(data.setup.connector.lastUse) : data.setup.connector.connectedAt ? "Conector ligado" : "Conector desligado",
      ].join("\n")
    : "";

  // Mover no quadro, com a lista mudando na hora (o servidor confirma ou desfaz).
  const move = (id: string, status: Status) => {
    setTasks((list) => {
      const task = list.find((one) => one.id === id);
      if (!task || isBusy(task)) return list;
      const moved = { ...task, status, doneAt: status === "feito" ? task.doneAt || day : "" };
      const rest = list.filter((one) => one.id !== id);
      return status === "pilha" || status === "depois" ? [...rest, moved] : list.map((one) => (one.id === id ? moved : one));
    });
    run("/api/tasks/move", { id, status });
  };
  const agentKeyOf = (task?: Task) => agents.find((one) => one.name === task?.agent)?.key;

  return (
    <div
      role="dialog"
      aria-label="Mission Control"
      style={css("position: absolute; inset: 0; z-index: 30; box-sizing: border-box; display: flex; flex-direction: column; gap: 12px; padding: 16px 20px 18px; background-color: oklch(0.135 0.006 268); background-image: radial-gradient(oklch(1 0 0 / 7%) 1px, transparent 1.2px); background-size: 15px 15px; animation: b-rise 0.2s ease-out")}
      onMouseDown={(event) => event.target === event.currentTarget && close()}
    >
      {/* O topo, no jeito do mapa: a chave das páginas à esquerda, o título no centro e o status à direita */}
      <header style={css("position: relative; z-index: 5; flex: none; display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; min-height: 52px")}>
        <div role="tablist" aria-label="Página" style={css(PANEL + "; display: flex; gap: 2px; padding: 3px; border-radius: 12px")}>
          {(
            [
              ["tarefas", "Tarefas"],
              ["espaco", "Espaço"],
              ["time", "Time"],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              role="tab"
              aria-selected={page === key}
              className="b-btn b-ghost"
              onClick={() => pickPage(key)}
              style={css(`height: 28px; padding: 0 12px; border: 0; border-radius: 9px; font: inherit; font-size: 12.5px; font-weight: 500; cursor: pointer; background: ${page === key ? "oklch(1 0 0 / 10%)" : "transparent"}; color: ${page === key ? "oklch(0.95 0.006 85)" : "oklch(0.74 0.012 268)"}`)}
            >
              {label}
            </button>
          ))}
        </div>
        <div style={css("position: absolute; left: 50%; top: 4px; transform: translateX(-50%); text-align: center; pointer-events: none; white-space: nowrap")}>
          <h2 style={css("margin: 0; font-size: 15px; font-weight: 600; letter-spacing: 0.34em; text-indent: 0.34em; text-transform: uppercase")}>{page === "tarefas" ? "Tarefas" : page === "espaco" ? "Espaço" : "Time"}</h2>
          <div style={css("margin-top: 6px; font-size: 12px; color: oklch(0.68 0.012 268)")}>
            {page === "espaco"
              ? "Peça um app na barra e arrume os cartões como quiser"
              : page === "tarefas"
              ? new Date().toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" })
              : [`${openCount} ${openCount === 1 ? "tarefa aberta" : "tarefas abertas"}`, `${working} trabalhando`, review ? `${review} para revisar` : "", waits.length ? `${waits.length} esperando você` : ""].filter(Boolean).join(" · ")}
          </div>
        </div>
        <div style={css("display: flex; align-items: center; gap: 6px")}>
          {data?.setup && (
            <button
              className="b-btn b-ghost"
              title={healthTip}
              onClick={setup}
              style={css(PANEL + `; display: inline-flex; align-items: center; gap: 7px; height: 34px; padding: 0 12px; border-radius: 11px; font: inherit; font-size: 12px; color: oklch(0.8 0.012 268); cursor: pointer; white-space: nowrap`)}
            >
              <span style={css(`width: 6px; height: 6px; border-radius: 99px; background: ${problems.length ? RED : GREEN}`)}></span>
              {problems.length ? problems[0] : "OpenBot"}
            </button>
          )}
          <button className="b-btn b-ghost" aria-label="Fechar" title="Fechar (Esc)" onClick={close} style={css(PANEL + "; display: grid; place-items: center; width: 34px; height: 34px; border-radius: 11px; color: oklch(0.8 0.012 268); cursor: pointer")}>
            <Svg size={15}>
              <path d="M6 6l12 12M18 6 6 18"></path>
            </Svg>
          </button>
        </div>
      </header>

      {failed && !data && <div style={css(PANEL + "; padding: 16px; font-size: 13px; color: oklch(0.8 0.09 25)")}>Não consegui ler o cérebro. Confira se o servidor do app está de pé.</div>}

      {page === "espaco" && <Space openTask={setSelected} changed={load} />}

      {page === "tarefas" && (
        <>
          {/* A chave Quadro | Calendário, o resumo e o "+ Tarefa" */}
          <div style={css("flex: none; display: flex; align-items: center; gap: 12px")}>
            <div role="tablist" aria-label="Visão" style={css("display: flex; gap: 2px; padding: 3px; border-radius: 11px; border: 1px solid oklch(1 0 0 / 8%); background: oklch(0.165 0.008 268 / 90%)")}>
              {TASK_VIEWS.map(([key, label, icon]) => (
                <button
                  key={key}
                  role="tab"
                  aria-selected={view === key}
                  className="b-btn"
                  onClick={() => pickView(key)}
                  style={css(
                    `display: inline-flex; align-items: center; gap: 6px; height: 28px; padding: 0 12px; border: 0; border-radius: 8px; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; background: ${
                      view === key ? "oklch(1 0 0 / 10%)" : "transparent"
                    }; color: ${view === key ? "oklch(0.95 0.006 85)" : MUTED}`,
                  )}
                >
                  <Svg size={13}>
                    <path d={icon}></path>
                  </Svg>
                  {label}
                </button>
              ))}
            </div>
            <span style={css(`font-size: 10.5px; font-weight: 600; letter-spacing: 0.16em; text-transform: uppercase; color: ${MUTED}`)}>{taskSummary}</span>
            <button
              className="b-btn"
              onClick={() => (view === "calendario" && pickView("quadro"), setNewTick((n) => n + 1))}
              title="Nova tarefa na pilha"
              style={css(`margin-left: auto; display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 13px; border-radius: 10px; border: 1px solid oklch(1 0 0 / 12%); background: oklch(1 0 0 / 4%); font: inherit; font-size: 10.5px; font-weight: 650; letter-spacing: 0.14em; text-transform: uppercase; color: oklch(0.92 0.008 268); cursor: pointer`)}
            >
              <Svg size={13}>
                <path d="M12 5v14M5 12h14"></path>
              </Svg>
              Tarefa
            </button>
          </div>
          {view === "quadro" ? (
            <TaskBoard
              tasks={tasks}
              agents={agents}
              stateOf={stateOf}
              newTick={newTick}
              onCreate={(title, status) => run("/api/tasks", { title, status })}
              onMove={move}
              onFlip={() => run("/api/tasks/flip", {})}
              onDelete={(id) => run("/api/tasks/delete", { id })}
              onReview={(id, decision, comment) => run("/api/tasks/review", { id, decision, comment })}
              onRetry={(id) => {
                const key = agentKeyOf(tasks.find((one) => one.id === id));
                if (key) run("/api/tasks/assign", { id, agent: key });
              }}
              onSelect={setSelected}
              onOpenAgent={open}
            />
          ) : (
            <TaskCalendar
              tasks={tasks}
              agents={agents}
              onSchedule={(id, start, minutes) => {
                setTasks((list) => list.map((one) => (one.id === id ? { ...one, start, minutes: minutes ?? one.minutes } : one)));
                run("/api/tasks/edit", { id, start, ...(minutes ? { minutes } : {}) });
              }}
              onUnschedule={(id) => {
                setTasks((list) => list.map((one) => (one.id === id ? { ...one, start: "" } : one)));
                run("/api/tasks/edit", { id, start: "" });
              }}
              onMove={move}
              onSelect={setSelected}
            />
          )}
        </>
      )}

      {/* O time: um mascote por agente. Clique abre a conversa. */}
      {page === "time" && agents.length > 0 && (
        <section style={css(PANEL + "; flex: none; display: flex; align-items: stretch; gap: 6px; padding: 8px")}>
          {agents.map((agent) => {
            const state = stateOf(agent);
            const busy = Boolean(state?.working);
            const asks = waits.filter((one) => one.agent.key === agent.key).length;
            const holding = tasksWith(agent);
            const hot = false;
            const color = colorOf(agent);
            return (
              <button
                key={agent.key}
                className="b-btn m-tile"
                onClick={() => open(agent)}
                title={agent.openbot ? "Abrir a conversa com " + agent.name : agent.name + " ainda não está no OpenBot"}
                style={css(
                  `position: relative; flex: 1 1 0; min-width: 0; display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 12px; text-align: left; font: inherit; color: inherit; cursor: pointer; border: 1px ${hot ? "dashed" : "solid"} ${
                    hot ? GOLD : busy ? `color-mix(in oklch, ${color} 35%, transparent)` : "transparent"
                  }; background: ${hot ? `color-mix(in oklch, ${GOLD} 10%, transparent)` : busy ? `color-mix(in oklch, ${color} 7%, transparent)` : "transparent"}; opacity: ${agent.openbot ? 1 : 0.55}`,
                )}
              >
                <span className={busy ? "m-ring" : undefined} style={css(`flex: none; display: grid; place-items: center; border-radius: 99px; --glow: ${color}`)}>
                  <Face agent={agent} size={38} working={busy} />
                </span>
                <span style={css("flex: 1; min-width: 0")}>
                  <span style={css(`display: block; font-size: 10.5px; font-weight: 650; letter-spacing: 0.18em; text-transform: uppercase; color: ${color}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis`)}>{agent.name}</span>
                  <span style={css(`display: flex; align-items: center; gap: 5px; margin-top: 3px; font-size: 11.5px; color: ${busy ? "oklch(0.88 0.008 268)" : MUTED}; white-space: nowrap; overflow: hidden`)}>
                    {busy && <span className="c-spin" style={css("flex: none; width: 9px; height: 9px")}></span>}
                    <span style={css("overflow: hidden; text-overflow: ellipsis")}>
                      {!agent.openbot ? "Fora do OpenBot" : busy ? (state?.step ? plain(state.step) : "Trabalhando…") : holding ? `${holding} na fila` : state?.answer ? "Entregou " + ago(state.answer.at) : "Disponível"}
                    </span>
                  </span>
                </span>
                {(asks > 0 || (state?.broken ?? 0) > 0) && (
                  <span
                    title={asks ? "Esperando você" : "Turnos que não terminaram (7 dias)"}
                    style={css(`position: absolute; top: 5px; right: 6px; min-width: 16px; height: 16px; padding: 0 4px; box-sizing: border-box; display: grid; place-items: center; border-radius: 99px; font-size: 10px; font-weight: 700; background: ${asks ? GOLD : RED}; color: oklch(0.18 0.02 85)`)}
                  >
                    {asks || state!.broken}
                  </span>
                )}
              </button>
            );
          })}
        </section>
      )}

      {error && (
        <div style={css(`flex: none; display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 12px; border-radius: 10px; border: 1px solid color-mix(in oklch, ${RED} 35%, transparent); background: color-mix(in oklch, ${RED} 9%, transparent); font-size: 12.5px; color: oklch(0.88 0.06 25)`)}>
          {error}
          <button className="b-btn" onClick={() => setError("")} style={css("border: 0; background: none; color: inherit; font: inherit; font-size: 12px; cursor: pointer")}>
            Fechar
          </button>
        </div>
      )}

      {page === "time" && (
      <div style={css("flex: 1; min-height: 0; display: flex; gap: 12px")}>
        <div style={css("flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 10px")}>
          <OrgChart agents={agents} org={data?.org ?? null} stateOf={stateOf} onOpen={open} changed={load} />
        </div>

        {/* Ao lado: o que espera a pessoa, o foco do cérebro e o resto */}
        <aside style={css("flex: none; width: 320px; display: flex; flex-direction: column; gap: 10px; min-height: 0")}>
          {waits.length > 0 && (
            <section className="b-scroll" style={css(PANEL + `; flex: none; max-height: 38%; overflow-y: auto; padding: 12px; border-color: color-mix(in oklch, ${GOLD} 35%, transparent)`)}>
              <div style={css(LABEL + `; color: ${GOLD}; margin-bottom: 8px`)}>Precisa de você · {waits.length}</div>
              {waits.map(({ agent, kind, one }) => (
                <div key={one.requestId} style={css("display: flex; gap: 10px; margin-bottom: 10px; font-size: 12.5px; line-height: 1.5")}>
                  <Face agent={agent} size={26} />
                  <div style={css("flex: 1; min-width: 0")}>
                    <div style={css(`font-size: 10.5px; font-weight: 650; letter-spacing: 0.18em; text-transform: uppercase; color: ${colorOf(agent)}`)}>{agent.name}</div>
                    {kind === "approval" ? (
                      <>
                        <div style={css("margin-top: 2px; color: oklch(0.86 0.008 268)")}>{one.reason || one.kind}</div>
                        <div style={css("display: flex; gap: 6px; margin-top: 7px")}>
                          <Pill tone="gold" onClick={() => run("/api/chat/approve", { agent: agent.key, requestId: one.requestId, decision: "accept" })}>
                            Aprovar
                          </Pill>
                          <Pill onClick={() => run("/api/chat/approve", { agent: agent.key, requestId: one.requestId, decision: "decline" })}>Recusar</Pill>
                        </div>
                      </>
                    ) : (
                      (one.questions ?? []).map((q: any) => (
                        <div key={q.id} style={css("margin-top: 2px; color: oklch(0.86 0.008 268)")}>
                          {q.question}
                          <div style={css("display: flex; flex-wrap: wrap; gap: 6px; margin-top: 7px")}>
                            {(q.options ?? []).map((opt: any) => (
                              <Pill key={opt.label} onClick={() => run("/api/chat/answer", { agent: agent.key, requestId: one.requestId, answers: { [q.id]: [opt.label] } })}>
                                {opt.label}
                              </Pill>
                            ))}
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              ))}
            </section>
          )}

          {(data?.priorities.items.length ?? 0) > 0 && (
            <section style={css(PANEL + "; flex: none; padding: 12px 14px")}>
              <div style={css("display: flex; justify-content: space-between; align-items: baseline; margin-bottom: 8px")}>
                <span style={css(LABEL)}>Foco da quinzena</span>
                {data!.priorities.updated && <span style={css(`font-size: 10.5px; color: ${MUTED}`)}>{dayShort(data!.priorities.updated)}</span>}
              </div>
              {data!.priorities.items.slice(0, 4).map((one, i) => (
                <div key={one.title} title={one.detail} style={css("display: flex; gap: 10px; align-items: flex-start; padding: 5px 0")}>
                  <span style={css(`flex: none; display: grid; place-items: center; width: 19px; height: 19px; margin-top: 1px; border-radius: 6px; font-size: 10.5px; font-weight: 700; color: oklch(0.2 0.02 85); background: ${GOLD}; opacity: ${1 - i * 0.18}`)}>{i + 1}</span>
                  <span style={css("display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-size: 12.5px; line-height: 1.4; color: oklch(0.9 0.008 268)")}>{one.title}</span>
                </div>
              ))}
            </section>
          )}

          <section style={css(PANEL + "; flex: 1; min-height: 140px; display: flex; flex-direction: column; overflow: hidden")}>
            <div style={css("flex: none; display: flex; gap: 2px; margin: 8px 8px 0; padding: 3px; border-radius: 10px; background: oklch(1 0 0 / 4%)")}>
              {(
                [
                  ["pendencias", "Pendências", data?.brainPending.length ?? 0],
                  ["agenda", "Agenda", routines.length],
                  ["atividade", "Atividade", 0],
                ] as const
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  className="b-btn"
                  onClick={() => setTab(key)}
                  style={css(
                    `flex: 1; display: inline-flex; align-items: center; justify-content: center; gap: 5px; height: 28px; border: 0; border-radius: 8px; font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; background: ${
                      tab === key ? "oklch(1 0 0 / 10%)" : "transparent"
                    }; color: ${tab === key ? "oklch(0.95 0.006 85)" : MUTED}`,
                  )}
                >
                  {label}
                  {count > 0 && <span style={css("font-size: 10.5px; font-weight: 500; opacity: 0.7")}>{count}</span>}
                </button>
              ))}
            </div>
            <div className="b-scroll" style={css("flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 6px 8px 10px")}>
              {tab === "agenda" && (
                <>
                  {!routines.length && <Empty>Nenhuma rotina agendada.</Empty>}
                  {routines.map(({ agent, routine }) => {
                    const last = routine.last ? RUN[routine.last.status] : null;
                    return (
                      <div key={agent.key + routine.name} style={css("display: flex; align-items: center; gap: 10px; padding: 8px 6px; border-radius: 9px")}>
                        <Face agent={agent} size={24} />
                        <span style={css("flex: 1; min-width: 0")}>
                          <span style={css("display: block; font-size: 12.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis")}>{routine.name}</span>
                          <span style={css(`font-size: 11px; color: ${MUTED}`)}>
                            {when(routine.next!)}
                            {last && <span style={css(`color: ${last[1]}`)}> · {last[0]}</span>}
                          </span>
                        </span>
                      </div>
                    );
                  })}
                </>
              )}
              {tab === "pendencias" && (
                <>
                  {!data?.brainPending.length && <Empty>Nada pendente no cérebro.</Empty>}
                  {data?.brainPending.map((one, i) => (
                    <div key={one.page + i} className="m-card" style={css("display: flex; gap: 9px; align-items: flex-start; padding: 8px 6px; border-radius: 9px; border: 1px solid transparent")}>
                      <span style={css(`flex: none; width: 3px; align-self: stretch; border-radius: 3px; background: var(--area-${one.area}, oklch(0.6 0.01 268))`)}></span>
                      <span style={css("flex: 1; min-width: 0")}>
                        <span style={css("display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-size: 12.5px; line-height: 1.45; color: oklch(0.86 0.008 268)")}>{one.text}</span>
                        <button className="b-btn" onClick={() => openPage(one.page)} title={one.page} style={css(`display: block; max-width: 100%; margin-top: 2px; border: 0; padding: 0; background: none; font: inherit; font-size: 11px; color: ${MUTED}; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis`)}>
                          {one.page.replace(/\.md$/, "")}
                        </button>
                      </span>
                      <button
                        className="b-btn m-hide"
                        title="Virar tarefa"
                        onClick={() => run("/api/tasks", { title: "Resolver: " + one.text, area: one.area })}
                        style={css(`flex: none; display: inline-flex; align-items: center; gap: 3px; height: 24px; padding: 0 8px; border-radius: 7px; border: 1px solid color-mix(in oklch, ${GOLD} 40%, transparent); background: color-mix(in oklch, ${GOLD} 10%, transparent); font: inherit; font-size: 11px; font-weight: 600; color: ${GOLD}; cursor: pointer`)}
                      >
                        + Tarefa
                      </button>
                    </div>
                  ))}
                </>
              )}
              {tab === "atividade" && (
                <>
                  {!data?.history && <Empty>A atividade aparece com o Node 22.5 ou mais novo.</Empty>}
                  {data?.history && !data.mission?.activity.length && <Empty>Nenhuma entrega ainda.</Empty>}
                  {data?.mission?.activity.map((item) => {
                    const agent = agentById(item.agentId);
                    if (!agent) return null;
                    return (
                      <button
                        key={item.agentId + item.at}
                        className="b-btn c-row"
                        onClick={() => open(agent)}
                        style={css("display: flex; gap: 10px; width: 100%; padding: 8px 6px; border: 0; border-radius: 9px; background: transparent; text-align: left; font: inherit; color: inherit; cursor: pointer")}
                      >
                        <Face agent={agent} size={24} />
                        <span style={css("flex: 1; min-width: 0")}>
                          <span style={css("display: flex; justify-content: space-between; gap: 8px")}>
                            <span style={css(`font-size: 10.5px; font-weight: 650; letter-spacing: 0.18em; text-transform: uppercase; color: ${colorOf(agent)}`)}>{agent.name}</span>
                            <span style={css(`font-size: 11px; color: ${MUTED}`)}>{ago(item.at)}</span>
                          </span>
                          <span style={css("display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; margin-top: 2px; font-size: 12.5px; line-height: 1.45; color: oklch(0.76 0.01 268)")}>{plain(item.text)}</span>
                        </span>
                      </button>
                    );
                  })}
                </>
              )}
            </div>
          </section>
        </aside>
      </div>
      )}

      {selected && tasks.find((one) => one.id === selected) && (
        <TaskDetail
          key={selected}
          task={tasks.find((one) => one.id === selected)!}
          areas={areas}
          agents={agents}
          state={stateOf(agents.find((one) => one.name === tasks.find((t) => t.id === selected)?.agent))}
          close={() => setSelected(null)}
          onSave={(patch) => run("/api/tasks/edit", { id: selected, ...patch })}
          onRetry={() => {
            const key = agentKeyOf(tasks.find((one) => one.id === selected));
            if (key) run("/api/tasks/assign", { id: selected, agent: key });
          }}
          onMove={(status) => move(selected, status)}
          onReview={(decision, comment) => run("/api/tasks/review", { id: selected, decision, comment })}
          onDelete={() => (run("/api/tasks/delete", { id: selected }), setSelected(null))}
          onOpen={open}
        />
      )}
    </div>
  );
}

function Pill({ children, onClick, tone, grow }: { children: React.ReactNode; onClick: () => void; tone?: "gold" | "green"; grow?: boolean }) {
  const fill = tone === "gold" ? "oklch(0.82 0.15 85)" : tone === "green" ? "oklch(0.76 0.15 155)" : "";
  return (
    <button
      type="button"
      className="b-btn"
      onClick={onClick}
      style={css(
        `${grow ? "flex: 1;" : ""} height: 28px; padding: 0 11px; border-radius: 8px; font: inherit; font-size: 12px; font-weight: 600; white-space: nowrap; cursor: pointer; border: 1px solid ${fill ? "transparent" : "oklch(1 0 0 / 12%)"}; background: ${
          fill || "transparent"
        }; color: ${fill ? "oklch(0.2 0.02 85)" : "oklch(0.9 0.008 268)"}`,
      )}
    >
      {children}
    </button>
  );
}


function Empty({ children }: { children: React.ReactNode }) {
  return <div style={css(`padding: 14px 6px; font-size: 12.5px; color: ${MUTED}`)}>{children}</div>;
}

const FIELD = "box-sizing: border-box; height: 32px; padding: 0 10px; border-radius: 9px; border: 1px solid oklch(1 0 0 / 10%); background: oklch(1 0 0 / 3.5%); font: inherit; font-size: 12.5px; color: oklch(0.95 0.006 85); outline: none; color-scheme: dark";

function AreaChips({ areas, value, onChange }: { areas: string[]; value: string; onChange: (area: string) => void }) {
  return (
    <div style={css("display: flex; flex-wrap: wrap; gap: 5px")}>
      {areas.map((one) => (
        <button
          type="button"
          key={one}
          className="b-btn"
          onClick={() => onChange(value === one ? "" : one)}
          style={css(
            `display: inline-flex; align-items: center; gap: 5px; height: 24px; padding: 0 9px; border-radius: 99px; font: inherit; font-size: 11.5px; cursor: pointer; border: 1px solid ${value === one ? areaColorOf(one) : "oklch(1 0 0 / 10%)"}; background: ${
              value === one ? `color-mix(in oklch, ${areaColorOf(one)} 16%, transparent)` : "transparent"
            }; color: ${value === one ? "oklch(0.95 0.006 85)" : MUTED}`,
          )}
        >
          <span style={css(`width: 6px; height: 6px; border-radius: 99px; background: ${areaColorOf(one)}`)}></span>
          {cap(one)}
        </button>
      ))}
    </div>
  );
}


// ---------- O detalhe de uma tarefa: tudo editável, salvo direto no cérebro ----------
// "Quem faz" liga a tarefa a um agente (ou à própria pessoa). O agente só é acionado
// quando a tarefa entra em Fazendo. "Agenda" põe a tarefa num bloco do calendário,
// que vira um evento no Google Agenda.
type DetailProps = {
  task: Task;
  areas: string[];
  agents: Agent[];
  state?: AgentState;
  close: () => void;
  onSave: (patch: TaskPatch) => void;
  onRetry: () => void;
  onMove: (status: Status) => void;
  onReview: (decision: "approve" | "return", comment?: string) => void;
  onDelete: () => void;
  onOpen: (agent: Agent) => void;
};
const MOVES: Status[] = ["pilha", "a-fazer", "fazendo", "revisao", "feito", "depois"];
const DURATIONS = [15, 30, 45, 60, 90, 120, 180];

function TaskDetail({ task, areas, agents, state, close, onSave, onRetry, onMove, onReview, onDelete, onOpen }: DetailProps) {
  const [title, setTitle] = useState(task.title);
  const [project, setProject] = useState(task.project);
  const [notes, setNotes] = useState(task.notes);
  const [saved, setSaved] = useState(false);
  const [comment, setComment] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const agent = task.agent ? agents.find((one) => one.name === task.agent) : undefined;
  const busy = isBusy(task);
  const stuck = isStuck(task);
  const save = (patch: TaskPatch) => {
    onSave(patch);
    setSaved(true);
    window.setTimeout(() => setSaved(false), 1500);
  };
  const flush = () => {
    const patch: TaskPatch = {};
    if (title.trim() && title !== task.title) patch.title = title;
    if (project !== task.project) patch.project = project;
    if (notes !== task.notes) patch.notes = notes;
    if (Object.keys(patch).length) save(patch);
  };
  const shut = () => {
    flush();
    close();
  };
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      shut();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  const [label, color] = STATUS_INFO[task.status];
  const answer = task.run?.answer ?? "";
  const date = task.start.slice(0, 10);
  const time = task.start.slice(11);
  const field = (name: string, child: React.ReactNode) => (
    <div style={css("display: grid; grid-template-columns: 76px 1fr; align-items: center; gap: 10px; min-height: 32px")}>
      <span style={css(`font-size: 12px; color: ${MUTED}`)}>{name}</span>
      <div style={css("min-width: 0")}>{child}</div>
    </div>
  );
  const who = (key: string, name: string, on: boolean, onClick: () => void, face?: React.ReactNode, tone = "oklch(0.9 0.008 268)") => (
    <button
      key={key}
      type="button"
      className="b-btn c-act"
      disabled={busy}
      onClick={onClick}
      style={css(
        `display: inline-flex; align-items: center; gap: 5px; height: 28px; padding: 0 10px 0 ${face ? 3 : 10}px; border-radius: 99px; font: inherit; font-size: 12px; cursor: ${busy ? "default" : "pointer"}; border: 1px solid ${on ? `color-mix(in oklch, ${tone} 60%, transparent)` : "oklch(1 0 0 / 10%)"}; background: ${
          on ? `color-mix(in oklch, ${tone} 14%, transparent)` : "transparent"
        }; color: ${on ? tone : MUTED}; opacity: ${busy && !on ? 0.5 : 1}`,
      )}
    >
      {face}
      {name}
    </button>
  );
  return (
    <div onMouseDown={(event) => event.target === event.currentTarget && shut()} style={css("position: absolute; inset: 0; z-index: 40; background: oklch(0.08 0.006 268 / 45%); animation: b-fade 0.15s ease-out")}>
      <section
        role="dialog"
        aria-label={"Tarefa: " + task.title}
        style={css(PANEL + "; position: absolute; top: 16px; right: 20px; bottom: 18px; width: min(460px, calc(100% - 40px)); display: flex; flex-direction: column; overflow: hidden; background: oklch(0.175 0.008 268 / 97%); animation: b-slide 0.2s ease-out")}
      >
        <header style={css("flex: none; display: flex; align-items: center; gap: 8px; padding: 14px 16px 0")}>
          <span style={css(`display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px; border-radius: 99px; background: color-mix(in oklch, ${color} 14%, transparent); font-size: 11.5px; font-weight: 600; color: ${color}`)}>
            <span style={css(`width: 6px; height: 6px; border-radius: 99px; background: ${color}`)}></span>
            {label}
          </span>
          <span style={css(`font-size: 11px; color: ${saved ? GREEN : MUTED}; transition: color 0.2s`)}>{saved ? "Salvo no cérebro" : "memory/to-dos.md"}</span>
          <button className="b-btn b-ghost" aria-label="Fechar" onClick={shut} style={css(`margin-left: auto; display: grid; place-items: center; width: 30px; height: 30px; border: 0; border-radius: 8px; background: transparent; color: ${MUTED}; cursor: pointer`)}>
            <Svg size={15}>
              <path d="M6 6l12 12M18 6 6 18"></path>
            </Svg>
          </button>
        </header>

        <div className="b-scroll" style={css("flex: 1; min-height: 0; overflow-y: auto; padding: 10px 18px 16px; display: flex; flex-direction: column; gap: 16px")}>
          <textarea
            value={title}
            onChange={(event) => setTitle(event.target.value.replace(/\n/g, " "))}
            onBlur={flush}
            rows={2}
            aria-label="Título"
            style={css("flex: none; width: 100%; min-height: 52px; box-sizing: border-box; resize: none; border: 0; padding: 2px 0; background: transparent; font: inherit; font-size: 18px; font-weight: 600; line-height: 1.35; color: oklch(0.96 0.006 85); outline: none")}
          />

          <div>
            <div style={css(LABEL + "; margin-bottom: 8px")}>Quem faz</div>
            <div style={css("display: flex; flex-wrap: wrap; gap: 6px")}>
              {who("eu", "Eu", !task.agent, () => task.agent && save({ agent: "" }))}
              {agents.map((one) =>
                who(one.key, one.name, task.agent === one.name, () => task.agent !== one.name && save({ agent: one.name }), <Face agent={one} size={22} working={busy && task.agent === one.name} />, colorOf(one)),
              )}
              {task.agent && !agent && <span style={css(`align-self: center; font-size: 12px; color: ${RED}`)}>“{task.agent}” não está no time</span>}
            </div>
            <div style={css(`margin-top: 8px; font-size: 12px; line-height: 1.5; color: ${MUTED}`)}>
              {busy
                ? (task.run?.status === "queued" ? "Na fila do agente…" : state?.working && state.step ? plain(state.step) : "O agente está trabalhando nisso.") + " A tarefa volta sozinha para a Revisão."
                : agent
                ? task.status === "fazendo"
                  ? stuck
                    ? "A última entrega não terminou."
                    : "Em Fazendo com " + agent.name + "."
                  : agent.name + " começa quando a tarefa entrar em Fazendo." + (agent.openbot ? "" : " Ele ainda não está no OpenBot.")
                : "Sem agente, a tarefa é sua: mova pelo quadro como quiser."}
            </div>
            {(stuck || (agent && !busy && task.status !== "fazendo" && task.status !== "feito")) && (
              <div style={css("display: flex; gap: 6px; margin-top: 8px")}>
                {stuck ? <Pill tone="gold" onClick={onRetry}>Tentar de novo</Pill> : <Pill tone="gold" onClick={() => (flush(), onMove("fazendo"))}>Mover para Fazendo</Pill>}
                {agent && (
                  <Pill onClick={() => onOpen(agent)}>Abrir conversa</Pill>
                )}
              </div>
            )}
          </div>

          <div style={css("display: flex; flex-direction: column; gap: 6px")}>
            {field(
              "Etapa",
              <select className="m-input" value={task.status} disabled={busy} onChange={(event) => onMove(event.target.value as Status)} style={css(FIELD + "; width: 170px")}>
                {MOVES.map((one) => (
                  <option key={one} value={one}>
                    {STATUS_INFO[one][0]}
                  </option>
                ))}
              </select>,
            )}
            {field("Área", <AreaChips areas={areas} value={task.area} onChange={(area) => save({ area })} />)}
            {field(
              "Agenda",
              <div style={css("display: flex; flex-wrap: wrap; align-items: center; gap: 6px")}>
                <input
                  className="m-input"
                  type="date"
                  value={date}
                  onChange={(event) => event.target.value && save({ start: `${event.target.value} ${time || "09:00"}` })}
                  style={css(FIELD + "; width: 138px")}
                />
                <input
                  className="m-input"
                  type="time"
                  step={900}
                  value={time}
                  onChange={(event) => event.target.value && save({ start: `${date || todayYmd()} ${event.target.value}` })}
                  style={css(FIELD + "; width: 92px")}
                />
                {task.start && (
                  <>
                    <select className="m-input" value={task.minutes} onChange={(event) => save({ minutes: Number(event.target.value) })} style={css(FIELD + "; width: 80px")}>
                      {[...new Set([...DURATIONS, task.minutes])].sort((a, b) => a - b).map((one) => (
                        <option key={one} value={one}>
                          {one < 60 ? one + " min" : one % 60 ? `${Math.floor(one / 60)}h${one % 60}` : one / 60 + "h"}
                        </option>
                      ))}
                    </select>
                    <button className="b-btn" onClick={() => save({ start: "" })} title="Tirar da agenda (apaga o evento no Google)" style={css(`border: 0; padding: 0 4px; background: none; font: inherit; font-size: 12px; color: ${MUTED}; cursor: pointer`)}>
                      Tirar
                    </button>
                  </>
                )}
                {!task.start && (
                  <button
                    className="b-btn"
                    onClick={() => {
                      const at = Math.ceil(Date.now() / (15 * 60000)) * 15 * 60000;
                      save({ start: startText(at), minutes: 30 });
                    }}
                    style={css(`border: 0; padding: 0 4px; background: none; font: inherit; font-size: 12px; color: ${GOLD}; cursor: pointer`)}
                  >
                    Agora, 30 min
                  </button>
                )}
              </div>,
            )}
            {task.start && field("", <span style={css(`font-size: 11.5px; color: ${MUTED}`)}>{slotLabel(task.start)} até {new Date(startMs(task.start) + task.minutes * 60000).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })} · vira evento no Google Agenda</span>)}
            {field(
              "Prazo",
              <div style={css("display: flex; align-items: center; gap: 8px")}>
                <input className="m-input" type="date" value={task.due} onChange={(event) => save({ due: event.target.value })} style={css(FIELD + "; width: 150px")} />
                {task.due && <span style={css(`font-size: 12px; color: ${task.due < todayYmd() && task.status !== "feito" ? RED : MUTED}`)}>{dueLabel(task.due)}</span>}
              </div>,
            )}
            {field("Projeto", <input className="m-input" value={project} onChange={(event) => setProject(event.target.value)} onBlur={flush} placeholder="Ex.: Turma 2" style={css(FIELD + "; width: 100%")} />)}
            {field(
              "Criada",
              <span style={css(`font-size: 12px; color: ${MUTED}`)}>
                {task.created ? dueLabel(task.created) : "—"}
                {task.doneAt ? " · feita " + dueLabel(task.doneAt).toLowerCase() : ""}
              </span>,
            )}
          </div>

          <div>
            <div style={css(LABEL + "; margin-bottom: 6px")}>Notas</div>
            <textarea
              className="m-input"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              onBlur={flush}
              placeholder="Contexto, links, o que precisa ser entregue… O agente recebe estas notas junto com a tarefa."
              style={css("width: 100%; box-sizing: border-box; min-height: 140px; resize: vertical; padding: 10px 12px; border-radius: 10px; border: 1px solid oklch(1 0 0 / 10%); background: oklch(1 0 0 / 3%); font: inherit; font-size: 13px; line-height: 1.55; color: oklch(0.92 0.008 268); outline: none")}
            />
          </div>

          {answer && (
            <div>
              <div style={css(LABEL + "; margin-bottom: 6px")}>Entrega do agente</div>
              <div style={css(`white-space: pre-wrap; padding: 10px 12px; border-radius: 10px; background: oklch(1 0 0 / 3%); border-left: 2px solid ${agent ? colorOf(agent) : GOLD}; font-size: 12.5px; line-height: 1.55; color: oklch(0.86 0.01 268)`)}>{answer}</div>
            </div>
          )}

          {task.status === "revisao" &&
            task.agent &&
            task.run &&
            (comment === null ? (
              <div style={css("display: flex; gap: 6px")}>
                <Pill tone="green" grow onClick={() => onReview("approve")}>
                  Aprovar
                </Pill>
                <Pill grow onClick={() => setComment("")}>
                  Devolver com ajuste
                </Pill>
              </div>
            ) : (
              <div style={css("display: flex; flex-direction: column; gap: 6px")}>
                <textarea autoFocus className="m-input" value={comment} onChange={(event) => setComment(event.target.value)} placeholder="O que ajustar?" style={css(FIELD + "; height: 70px; padding: 8px 10px; resize: vertical")} />
                <div style={css("display: flex; gap: 6px")}>
                  <Pill tone="gold" grow onClick={() => (onReview("return", comment ?? ""), setComment(null))}>
                    Mandar de volta
                  </Pill>
                  <Pill onClick={() => setComment(null)}>Cancelar</Pill>
                </div>
              </div>
            ))}
        </div>

        <footer style={css("flex: none; display: flex; align-items: center; gap: 8px; padding: 12px 16px; border-top: 1px solid oklch(1 0 0 / 7%)")}>
          {task.status === "feito" ? (
            <Pill onClick={() => onMove("a-fazer")}>Reabrir</Pill>
          ) : (
            !busy && (
              <Pill tone="green" onClick={() => (flush(), onMove("feito"))}>
                Marcar como feita
              </Pill>
            )
          )}
          <button
            className="b-btn"
            disabled={busy}
            onClick={() => (confirm ? onDelete() : setConfirm(true))}
            onBlur={() => setConfirm(false)}
            style={css(`margin-left: auto; height: 28px; padding: 0 10px; border-radius: 8px; border: 1px solid ${confirm ? RED : "transparent"}; background: ${confirm ? `color-mix(in oklch, ${RED} 14%, transparent)` : "transparent"}; font: inherit; font-size: 12px; color: ${RED}; cursor: ${busy ? "default" : "pointer"}; opacity: ${busy ? 0.4 : 1}`)}
          >
            {confirm ? "Clique de novo para apagar" : "Apagar"}
          </button>
        </footer>
      </section>
    </div>
  );
}

// Um botão de ícone pequeno (usado na ficha do agente).
function IconPill({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className="b-btn c-act" aria-label={label} title={label} onClick={onClick} style={css(`display: grid; place-items: center; width: 24px; height: 24px; border: 0; border-radius: 7px; background: transparent; color: ${MUTED}; cursor: pointer`)}>
      <Svg size={13}>{children}</Svg>
    </button>
  );
}

// O organograma: quem coordena quem. Arraste um agente para cima de outro para ele
// responder a esse; solte na faixa "Você" para ele responder direto a você. Os
// chefes que não são uma área (Chief of Staff, Head de…) são criados aqui; "Avisar
// os chefes" manda a cada chefe quem ele coordena (e pede ao Dr. Eggbot os que faltam).
type OrgHeadView = { key: string; name: string; title: string; mission: string; openbot: Agent["openbot"] };
type OrgResult = { at: string; sent: string[]; askedEggbot: string[]; missing: string[]; failed: string[] };
type OrgData = { heads: OrgHeadView[]; parents: Record<string, string | null>; applied: OrgResult | null };
type OrgNodeView = Agent & { title?: string; head?: boolean };
type OrgProps = { agents: Agent[]; org: OrgData | null; stateOf: (agent?: Agent) => State | undefined; onOpen: (agent: Agent) => void; changed: () => void };

function OrgChart({ agents, org, stateOf, onOpen, changed }: OrgProps) {
  const [moving, setMoving] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [form, setForm] = useState({ name: "", title: "", mission: "" });
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [confirm, setConfirm] = useState<string | null>(null);
  const [ficha, setFicha] = useState<Agent | null>(null);

  const heads: OrgNodeView[] = (org?.heads ?? []).map((one) => ({ key: one.key, name: one.name, mission: one.mission, openbot: one.openbot, title: one.title, head: true }));
  const nodes: OrgNodeView[] = [...heads, ...agents];
  const parents = org?.parents ?? {};
  const childrenOf = (key: string | null) => nodes.filter((one) => (parents[one.key] ?? null) === key);
  const isBelow = (key: string, maybe: string) => {
    let at: string | null = maybe;
    for (let i = 0; at && i < 50; i++) {
      if (at === key) return true;
      at = parents[at] ?? null;
    }
    return false;
  };
  const call = async (name: string, url: string, body: unknown) => {
    setBusy(name);
    setError("");
    try {
      await post(url, body);
      changed();
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não deu certo");
      return false;
    } finally {
      setBusy("");
    }
  };
  const drop = (to: string | null) => {
    const key = moving;
    setMoving(null);
    setTarget(null);
    if (!key || key === to || (parents[key] ?? null) === to) return;
    call("move", "/api/org/move", { key, to });
  };
  const canDrop = (to: string | null) => Boolean(moving) && moving !== to && !(to && isBelow(moving!, to));
  const leads = nodes.filter((one) => childrenOf(one.key).length > 0);
  const applied = org?.applied;

  const branch = (node: OrgNodeView): React.ReactNode => {
    const kids = childrenOf(node.key);
    const color = node.head ? GOLD : colorOf(node);
    const hot = target === node.key;
    const sure = confirm === node.key;
    return (
      <li key={node.key}>
        <div
          draggable
          onDragStart={(event) => {
            event.dataTransfer.effectAllowed = "move";
            setMoving(node.key);
          }}
          onDragEnd={() => (setMoving(null), setTarget(null))}
          onDragOver={(event) => {
            if (!canDrop(node.key)) return;
            event.preventDefault();
            event.stopPropagation();
            if (target !== node.key) setTarget(node.key);
          }}
          onDrop={(event) => {
            event.stopPropagation();
            drop(node.key);
          }}
          onClick={() => !node.head && node.openbot && onOpen(node)}
          title={node.head ? node.mission || node.name : node.openbot ? "Abrir a conversa com " + node.name : node.name + " ainda não está no OpenBot"}
          className="m-tile"
          style={css(
            `position: relative; width: 150px; box-sizing: border-box; padding: 12px 10px 10px; border-radius: 12px; text-align: center; cursor: ${node.head || !node.openbot ? "grab" : "pointer"}; border: 1px ${hot ? "dashed" : "solid"} ${
              hot ? GOLD : "oklch(1 0 0 / 10%)"
            }; background: ${hot ? `color-mix(in oklch, ${GOLD} 10%, oklch(0.185 0.008 268))` : "oklch(0.185 0.008 268 / 94%)"}; opacity: ${moving === node.key ? 0.45 : node.openbot ? 1 : 0.75}`,
          )}
        >
          <span style={css("display: grid; place-items: center")}>
            {node.head && !node.openbot ? (
              <span style={css(`display: grid; place-items: center; width: 34px; height: 34px; border-radius: 99px; border: 1px dashed color-mix(in oklch, ${GOLD} 55%, transparent); color: ${GOLD}`)}>
                <Svg size={15}>
                  <path d="M12 3l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 15.4l-4.8 2.5.9-5.4-3.9-3.8 5.4-.8z"></path>
                </Svg>
              </span>
            ) : (
              <Face agent={node} size={34} working={Boolean(stateOf(node)?.working)} />
            )}
          </span>
          <span style={css(`display: block; margin-top: 8px; font-size: 10.5px; font-weight: 650; letter-spacing: 0.16em; text-transform: uppercase; color: ${color}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis`)}>{node.name}</span>
          <span style={css(`display: block; margin-top: 3px; font-size: 11px; color: ${MUTED}; white-space: nowrap; overflow: hidden; text-overflow: ellipsis`)}>
            {node.head ? node.title || "Chefe" : kids.length ? `Coordena ${kids.length}` : "Departamento"}
            {!node.openbot && " · fora do OpenBot"}
          </span>
          {!node.head && (
            <button
              className="b-btn"
              aria-label={"Ficha de " + node.name}
              title="Ficha: skills, conectores e regras"
              onClick={(event) => {
                event.stopPropagation();
                setFicha(node);
              }}
              style={css(`position: absolute; top: 5px; right: 5px; display: grid; place-items: center; width: 22px; height: 22px; border: 0; border-radius: 6px; background: transparent; color: ${MUTED}; cursor: pointer`)}
            >
              <Svg size={13}>
                <path d="M4 6h16M4 12h10M4 18h7M17 15l2 2 3-4"></path>
              </Svg>
            </button>
          )}
          {node.head && (
            <button
              className="b-btn"
              aria-label={sure ? "Clique de novo para tirar" : "Tirar " + node.name}
              title={sure ? "Clique de novo para tirar" : "Tirar do organograma"}
              onClick={(event) => {
                event.stopPropagation();
                if (sure) {
                  setConfirm(null);
                  call("remove", "/api/org/head/delete", { key: node.key });
                } else setConfirm(node.key);
              }}
              onBlur={() => setConfirm(null)}
              style={css(`position: absolute; top: 5px; right: 5px; display: grid; place-items: center; width: 22px; height: 22px; border: 0; border-radius: 6px; background: transparent; color: ${sure ? RED : MUTED}; cursor: pointer`)}
            >
              <Svg size={12}>
                <path d={sure ? "M5 12l5 5 9-10" : "M6 6l12 12M18 6 6 18"}></path>
              </Svg>
            </button>
          )}
        </div>
        {kids.length > 0 && <ul>{kids.map(branch)}</ul>}
      </li>
    );
  };

  return (
    <section style={css(PANEL + "; position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden")}>
      {ficha && <FichaPanel agent={ficha} close={() => (setFicha(null), changed())} />}
      <div style={css("flex: none; display: flex; align-items: center; gap: 8px; padding: 12px 14px; border-bottom: 1px solid oklch(1 0 0 / 6%)")}>
        <div style={css("flex: 1; min-width: 0")}>
          <div style={css("font-size: 13px; font-weight: 600")}>Organograma do time</div>
          <div style={css(`margin-top: 2px; font-size: 12px; color: ${MUTED}`)}>Arraste um agente para cima de outro para ele responder a esse. O ícone no canto abre a ficha dele.</div>
        </div>
        <Pill onClick={() => setAdding((was) => !was)}>{adding ? "Cancelar" : "+ Novo chefe"}</Pill>
        <Pill tone="gold" onClick={() => leads.length > 0 && busy !== "apply" && call("apply", "/api/org/apply", {})}>
          {busy === "apply" ? "Avisando…" : "Avisar os chefes"}
        </Pill>
      </div>

      {adding && (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (await call("add", "/api/org/head", form)) {
              setForm({ name: "", title: "", mission: "" });
              setAdding(false);
            }
          }}
          style={css("flex: none; display: flex; flex-wrap: wrap; gap: 8px; padding: 12px 14px; border-bottom: 1px solid oklch(1 0 0 / 6%)")}
        >
          <input autoFocus className="m-input" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Nome (ex.: Chief of Staff)" style={css(FIELD + "; flex: 1 1 180px")} />
          <input className="m-input" value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="Cargo (opcional)" style={css(FIELD + "; flex: 1 1 140px")} />
          <input className="m-input" value={form.mission} onChange={(event) => setForm({ ...form, mission: event.target.value })} placeholder="O que ele faz (opcional)" style={css(FIELD + "; flex: 3 1 260px")} />
          <button
            className="b-btn"
            disabled={busy === "add" || !form.name.trim()}
            style={css(`height: 32px; padding: 0 14px; border: 0; border-radius: 9px; background: ${GOLD}; color: oklch(0.2 0.02 85); font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; opacity: ${form.name.trim() ? 1 : 0.5}`)}
          >
            Criar
          </button>
        </form>
      )}

      {error && <div style={css(`flex: none; padding: 8px 14px; font-size: 12.5px; color: ${RED}`)}>{error}</div>}
      {applied && (
        <div style={css(`flex: none; padding: 8px 14px; font-size: 12px; line-height: 1.5; color: ${MUTED}; border-bottom: 1px solid oklch(1 0 0 / 6%)`)}>
          Avisados {ago(applied.at)}: {applied.sent.length ? applied.sent.join(", ") : "nenhum"}.
          {applied.askedEggbot.length > 0 && ` Pedido ao Dr. Eggbot criar: ${applied.askedEggbot.join(", ")}.`}
          {applied.missing.length > 0 && <span style={css(`color: ${GOLD}`)}> Fora do OpenBot e sem o Dr. Eggbot para criar: {applied.missing.join(", ")}.</span>}
          {applied.failed.length > 0 && <span style={css(`color: ${RED}`)}> Não consegui avisar: {applied.failed.join(", ")}.</span>}
        </div>
      )}

      <div className="b-scroll" style={css("flex: 1; min-height: 0; overflow: auto; padding: 18px 16px 24px")}>
        <div
          onDragOver={(event) => {
            if (!canDrop(null)) return;
            event.preventDefault();
            if (target !== "") setTarget("");
          }}
          onDragLeave={() => target === "" && setTarget(null)}
          onDrop={() => drop(null)}
          style={css(`margin: 0 auto; width: fit-content; padding: 6px 16px; border-radius: 99px; font-size: 11.5px; font-weight: 600; letter-spacing: 0.16em; text-transform: uppercase; color: ${target === "" ? GOLD : "oklch(0.86 0.008 268)"}; border: 1px ${target === "" ? "dashed " + GOLD : "solid oklch(1 0 0 / 12%)"}`)}
        >
          {moving ? "Solte aqui: responde a você" : "Você"}
        </div>
        {nodes.length > 0 ? (
          <ul className="org" style={css("width: max-content; min-width: 100%; margin: 0 auto")}>
            {childrenOf(null).map(branch)}
          </ul>
        ) : (
          <div style={css(`margin-top: 30px; text-align: center; font-size: 12.5px; color: ${MUTED}`)}>Desenhe o time em Agentes › Configurar para ver o organograma.</div>
        )}
      </div>
    </section>
  );
}

// A ficha de um agente: as skills que ele usa (as da área vêm marcadas), os
// conectores e as regras próprias. Salvar muda o plano (o Configurar tudo e o arquivo
// de importação já saem com a ficha); "Aplicar no OpenBot" manda a ficha ao agente.
type FichaData = {
  ficha: { skillsAdd: string[]; skillsRemove: string[]; connectors: string[]; rules: string[]; appliedAt: string | null };
  base: { skills: string[]; limits: string[]; tools: string[] };
  skills: { slug: string; label: string; area: string; routine: boolean }[];
  apps: string[];
};
function FichaPanel({ agent, close }: { agent: Agent; close: () => void }) {
  const [data, setData] = useState<FichaData | null>(null);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [connectors, setConnectors] = useState<string[]>([]);
  const [rules, setRules] = useState("");
  const [query, setQuery] = useState("");
  const [extra, setExtra] = useState("");
  const [busy, setBusy] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    fetch("/api/agents/ficha?key=" + encodeURIComponent(agent.key), { cache: "no-store" })
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || "Não consegui ler a ficha");
        return body as FichaData;
      })
      .then((next) => {
        setData(next);
        setChosen(new Set([...next.base.skills.filter((one) => !next.ficha.skillsRemove.includes(one)), ...next.ficha.skillsAdd]));
        setConnectors(next.ficha.connectors);
        setRules(next.ficha.rules.join("\n"));
      })
      .catch((err) => setError(err.message));
  }, [agent.key]);

  const save = async (apply: boolean) => {
    if (!data) return;
    setBusy(apply ? "apply" : "save");
    setError("");
    setNote("");
    try {
      const base = new Set(data.base.skills);
      await post("/api/agents/ficha", {
        key: agent.key,
        skillsAdd: [...chosen].filter((one) => !base.has(one)),
        skillsRemove: data.base.skills.filter((one) => !chosen.has(one)),
        connectors,
        rules: rules.split("\n").map((one) => one.trim()).filter(Boolean),
      });
      if (apply) await post("/api/agents/ficha/apply", { key: agent.key });
      setNote(apply ? `Ficha enviada ao ${agent.name} no OpenBot.` : "Ficha salva. O Configurar tudo e o arquivo de importação já saem com ela.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Não deu certo");
    } finally {
      setBusy("");
    }
  };

  const term = query.trim().toLowerCase();
  const visible = (data?.skills ?? []).filter((one) => !term || (one.label + " " + one.slug + " " + one.area).toLowerCase().includes(term));
  const own = visible.filter((one) => data?.base.skills.includes(one.slug));
  const others = visible.filter((one) => !data?.base.skills.includes(one.slug));
  const toggle = (slug: string) =>
    setChosen((was) => {
      const next = new Set(was);
      next.has(slug) ? next.delete(slug) : next.add(slug);
      return next;
    });
  const addConnector = (name: string) => {
    const clean = name.trim();
    if (clean && !connectors.includes(clean)) setConnectors([...connectors, clean]);
    setExtra("");
  };
  const suggestions = ["Segundo Cérebro", ...(data?.apps ?? [])].filter((one) => !connectors.includes(one));
  const row = (one: FichaData["skills"][number]) => (
    <label key={one.slug} className="c-row" style={css("display: flex; align-items: center; gap: 9px; padding: 5px 8px; border-radius: 8px; font-size: 12.5px; cursor: pointer")}>
      <input type="checkbox" checked={chosen.has(one.slug)} onChange={() => toggle(one.slug)} style={css("accent-color: oklch(0.86 0.12 85)")} />
      <span style={css("flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis")}>{one.label}</span>
      <span style={css(`flex: none; font-size: 11px; color: ${MUTED}`)}>{one.routine ? "rotina · " : ""}{one.area || "empresa"}</span>
    </label>
  );

  return (
    <div style={css("position: absolute; inset: 0; z-index: 3; display: flex; justify-content: flex-end; background: oklch(0.1 0.006 268 / 45%)")} onClick={close}>
      <aside onClick={(event) => event.stopPropagation()} style={css(PANEL + "; width: min(440px, 100%); height: 100%; display: flex; flex-direction: column; overflow: hidden; border-radius: 14px 0 0 14px")}>
        <div style={css("flex: none; display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-bottom: 1px solid oklch(1 0 0 / 6%)")}>
          <Face agent={agent} size={30} />
          <div style={css("flex: 1; min-width: 0")}>
            <div style={css(`font-size: 11px; font-weight: 650; letter-spacing: 0.16em; text-transform: uppercase; color: ${colorOf(agent)}`)}>{agent.name}</div>
            <div style={css(`margin-top: 2px; font-size: 12px; color: ${MUTED}`)}>Ficha do agente{data?.ficha.appliedAt ? " · enviada " + ago(data.ficha.appliedAt) : ""}</div>
          </div>
          <IconPill label="Fechar" onClick={close}>
            <path d="M6 6l12 12M18 6 6 18"></path>
          </IconPill>
        </div>

        <div className="b-scroll" style={css("flex: 1; min-height: 0; overflow-y: auto; padding: 12px 14px; display: flex; flex-direction: column; gap: 16px")}>
          {!data && !error && <div style={css(`font-size: 12.5px; color: ${MUTED}`)}>Lendo a ficha…</div>}
          {data && (
            <>
              {agent.mission && <div style={css("font-size: 12.5px; line-height: 1.5; color: oklch(0.8 0.01 268)")}>{agent.mission}</div>}

              <section style={css("display: flex; flex-direction: column; gap: 6px")}>
                <div style={css("display: flex; align-items: center; gap: 8px")}>
                  <span style={css("font-size: 13px; font-weight: 600")}>Skills</span>
                  <span style={css(`font-size: 12px; color: ${MUTED}`)}>{chosen.size} marcadas</span>
                </div>
                <input className="m-input" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Procurar skill" style={css(FIELD)} />
                {own.length > 0 && <div style={css(`padding: 4px 8px 0; font-size: 11.5px; color: ${MUTED}`)}>Da área dele</div>}
                {own.map(row)}
                {others.length > 0 && <div style={css(`padding: 6px 8px 0; font-size: 11.5px; color: ${MUTED}`)}>Outras do cérebro</div>}
                {others.map(row)}
              </section>

              <section style={css("display: flex; flex-direction: column; gap: 8px")}>
                <div>
                  <div style={css("font-size: 13px; font-weight: 600")}>Conectores</div>
                  <div style={css(`margin-top: 2px; font-size: 12px; color: ${MUTED}`)}>{connectors.length ? "Ele usa só estes; para outro, pede antes." : "Sem escolha, ele usa os que o OpenBot tiver."}</div>
                </div>
                <div style={css("display: flex; flex-wrap: wrap; gap: 6px")}>
                  {connectors.map((one) => (
                    <button key={one} className="b-btn" onClick={() => setConnectors(connectors.filter((c) => c !== one))} title="Tirar" style={css(`height: 26px; padding: 0 10px; border-radius: 99px; border: 1px solid ${GOLD}; background: oklch(0.86 0.12 85 / 10%); font: inherit; font-size: 12px; color: ${GOLD}; cursor: pointer`)}>
                      {one} ×
                    </button>
                  ))}
                  {suggestions.slice(0, 8).map((one) => (
                    <button key={one} className="b-btn" onClick={() => addConnector(one)} style={css(`height: 26px; padding: 0 10px; border-radius: 99px; border: 1px dashed oklch(1 0 0 / 16%); background: transparent; font: inherit; font-size: 12px; color: ${MUTED}; cursor: pointer`)}>
                      + {one}
                    </button>
                  ))}
                </div>
                <form
                  onSubmit={(event) => {
                    event.preventDefault();
                    addConnector(extra);
                  }}
                >
                  <input className="m-input" value={extra} onChange={(event) => setExtra(event.target.value)} placeholder="Outro conector (ex.: Pipedrive) e Enter" style={css(FIELD + "; width: 100%")} />
                </form>
              </section>

              <section style={css("display: flex; flex-direction: column; gap: 8px")}>
                <div>
                  <div style={css("font-size: 13px; font-weight: 600")}>Regras</div>
                  <div style={css(`margin-top: 2px; font-size: 12px; color: ${MUTED}`)}>Uma por linha. Entram nas instruções dele, junto das regras de sempre.</div>
                </div>
                <textarea
                  value={rules}
                  onChange={(event) => setRules(event.target.value)}
                  rows={4}
                  placeholder={"Ex.: Nunca enviar proposta sem minha aprovação\nResponder em até 3 linhas"}
                  style={css("box-sizing: border-box; width: 100%; resize: vertical; padding: 9px 10px; border-radius: 9px; border: 1px solid oklch(1 0 0 / 10%); background: oklch(1 0 0 / 3.5%); font: inherit; font-size: 12.5px; line-height: 1.5; color: oklch(0.95 0.006 85); outline: none; color-scheme: dark")}
                />
              </section>
            </>
          )}
          {error && <div style={css(`font-size: 12.5px; color: ${RED}`)}>{error}</div>}
          {note && <div style={css(`font-size: 12.5px; color: ${GREEN}`)}>{note}</div>}
        </div>

        {data && (
          <div style={css("flex: none; display: flex; gap: 8px; padding: 12px 14px; border-top: 1px solid oklch(1 0 0 / 6%)")}>
            <Pill grow onClick={() => !busy && save(false)}>{busy === "save" ? "Salvando…" : "Salvar"}</Pill>
            <Pill grow tone="gold" onClick={() => !busy && save(true)}>{busy === "apply" ? "Enviando…" : "Salvar e aplicar no OpenBot"}</Pill>
          </div>
        )}
      </aside>
    </div>
  );
}
