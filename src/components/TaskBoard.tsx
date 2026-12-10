// O quadro de Tarefas: Pilha · A fazer · Fazendo · Revisão · Feito · Depois.
//
// A pilha da esquerda é um baralho: aparece só a carta do topo, e a pessoa decide se faz
// agora (vai para A fazer) ou depois (vai para a pilha da direita, virada para baixo).
// Quando a esquerda acaba, "Virar a pilha" traz a direita de volta.
//
// Quem faz cada tarefa fica no detalhe dela. Sem agente, é a pessoa, que move o cartão como
// quiser. Com agente, nada acontece até o cartão entrar em Fazendo: aí o agente é acionado,
// o cartão fica preso enquanto ele trabalha e vai sozinho para a Revisão quando ele entrega.
import { useEffect, useRef, useState } from "react";
import { css } from "../css";
import { Svg } from "./Icons";
import {
  areaColorOf,
  cap,
  colorOf,
  dayShort,
  Face,
  FAINT,
  GOLD,
  GREEN,
  isBusy,
  isStuck,
  MUTED,
  NOTE_ICON,
  PANEL,
  plain,
  RED,
  slotLabel,
  SOFT,
  TEXT,
  todayYmd,
  BLUE,
  type Agent,
  type AgentState,
  type Status,
  type Task,
} from "./taskKit";

type Props = {
  tasks: Task[];
  agents: Agent[];
  stateOf: (agent?: Agent) => AgentState | undefined;
  // Sobe a cada clique em "+ Tarefa": abre o campo de nova tarefa na pilha.
  newTick: number;
  onCreate: (title: string, status: Status) => void;
  onMove: (id: string, status: Status) => void;
  onFlip: () => void;
  onDelete: (id: string) => void;
  onReview: (id: string, decision: "approve" | "return", comment?: string) => void;
  onRetry: (id: string) => void;
  onSelect: (id: string) => void;
  onOpenAgent: (agent: Agent) => void;
};

const STAGES: { key: Status; title: string; color: string; empty: string; icon: React.ReactNode }[] = [
  { key: "a-fazer", title: "A fazer", color: "oklch(0.82 0.01 268)", empty: "Nada a fazer. Puxe uma carta da pilha.", icon: <circle cx="12" cy="12" r="7.5"></circle> },
  {
    key: "fazendo",
    title: "Fazendo",
    color: BLUE,
    empty: "Arraste para cá o que você está fazendo. Tarefa com agente começa a rodar na hora.",
    icon: (
      <>
        <circle cx="12" cy="12" r="7.5"></circle>
        <path d="M12 4.5a7.5 7.5 0 0 1 0 15z" fill="currentColor"></path>
      </>
    ),
  },
  {
    key: "revisao",
    title: "Revisão",
    color: GOLD,
    empty: "Nada em revisão.",
    icon: (
      <>
        <circle cx="12" cy="12" r="7.5"></circle>
        <circle cx="12" cy="12" r="3" fill="currentColor"></circle>
      </>
    ),
  },
  { key: "feito", title: "Feito", color: GREEN, empty: "Nada feito hoje ainda.", icon: <path d="M12 4.5a7.5 7.5 0 1 0 0 15 7.5 7.5 0 0 0 0-15zM8.5 12.2l2.4 2.4 4.6-5"></path> },
];
const HATCH = "repeating-linear-gradient(135deg, oklch(1 0 0 / 3.5%) 0 6px, transparent 6px 12px)";
const COL_TITLE = "font-size: 10.5px; font-weight: 650; letter-spacing: 0.18em; text-transform: uppercase";

export function TaskBoard({ tasks, agents, stateOf, newTick, onCreate, onMove, onFlip, onDelete, onReview, onRetry, onSelect, onOpenAgent }: Props) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<Status | null>(null);
  const [creating, setCreating] = useState<Status | null>(null);
  // Um evento de arrastar atrasado não deixa uma coluna acesa depois de soltar.
  useEffect(() => {
    if (!dragging) setOver(null);
  }, [dragging, over]);
  // Só um clique novo abre o campo (voltar do calendário não reabre).
  const seenTick = useRef(newTick);
  useEffect(() => {
    if (newTick === seenTick.current) return;
    seenTick.current = newTick;
    setCreating("pilha");
  }, [newTick]);

  const agentOf = (task: Task) => (task.agent ? agents.find((one) => one.name === task.agent) : undefined);
  const inStatus = (status: Status) => tasks.filter((one) => one.status === status);
  // Feito mostra só o dia de hoje; as de outros dias continuam em "## Concluídos" no to-dos.md.
  const today = todayYmd();
  const done = inStatus("feito").filter((one) => one.doneAt === today);
  const deck = inStatus("pilha");
  const later = inStatus("depois");

  const drop = (status: Status) => {
    const id = dragging;
    setDragging(null);
    setOver(null);
    const task = id ? tasks.find((one) => one.id === id) : null;
    if (task && task.status !== status) onMove(task.id, status);
  };
  const dropProps = (status: Status) => ({
    onDragOver: (event: React.DragEvent) => {
      if (!dragging) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      if (over !== status) setOver(status);
    },
    onDragLeave: (event: React.DragEvent) => {
      if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node)) setOver((was) => (was === status ? null : was));
    },
    onDrop: (event: React.DragEvent) => {
      event.preventDefault();
      drop(status);
    },
  });
  const dragProps = (task: Task) => ({
    draggable: !isBusy(task),
    onDragStart: (event: React.DragEvent) => {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", task.title);
      setDragging(task.id);
    },
    onDragEnd: () => (setDragging(null), setOver(null)),
  });
  const column = (status: Status, color: string, extra = "") =>
    css(
      PANEL +
        `; position: relative; min-height: 0; display: flex; flex-direction: column; overflow: hidden; ${extra} ${
          over === status ? `border: 1px solid color-mix(in oklch, ${color} 60%, transparent); background: color-mix(in oklch, ${color} 6%, oklch(0.165 0.008 268 / 92%))` : ""
        }`,
    );
  const head = (status: Status, title: string, count: number, icon: React.ReactNode, color: string) => (
    <div style={css("flex: none; display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 8px 0 13px")}>
      <span style={css(`display: grid; color: ${color}`)}>
        <Svg size={14}>{icon}</Svg>
      </span>
      <span style={css(COL_TITLE + "; color: oklch(0.9 0.008 268)")}>{title}</span>
      <span style={css(`min-width: 18px; height: 18px; padding: 0 5px; box-sizing: border-box; display: grid; place-items: center; border-radius: 6px; background: oklch(1 0 0 / 6%); font-size: 10.5px; font-weight: 600; color: ${count ? "oklch(0.88 0.008 268)" : MUTED}`)}>{count}</span>
      <button
        className="b-btn c-act"
        aria-label={"Nova tarefa em " + title}
        title={"Nova tarefa em " + title}
        onClick={() => setCreating((was) => (was === status ? null : status))}
        style={css(`margin-left: auto; display: grid; place-items: center; width: 26px; height: 26px; border: 0; border-radius: 7px; background: transparent; color: ${MUTED}; cursor: pointer`)}
      >
        <Svg size={13}>
          <path d="M12 5v14M5 12h14"></path>
        </Svg>
      </button>
    </div>
  );
  const creator = (status: Status) =>
    creating === status && (
      <NewTask
        key={status}
        onCreate={(title) => onCreate(title, status)}
        onClose={() => setCreating(null)}
        hint={status === "fazendo" ? "Sem agente, fica com você" : status === "depois" ? "Vai para baixo da pilha" : ""}
      />
    );
  const card = (task: Task) => (
    <Card
      key={task.id}
      task={task}
      agent={agentOf(task)}
      state={stateOf(agentOf(task))}
      drag={dragProps(task)}
      dragging={dragging === task.id}
      onMove={(status) => onMove(task.id, status)}
      onDelete={() => onDelete(task.id)}
      onReview={(decision, comment) => onReview(task.id, decision, comment)}
      onRetry={() => onRetry(task.id)}
      onSelect={() => onSelect(task.id)}
      onOpenAgent={onOpenAgent}
    />
  );

  return (
    <section style={css("flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(200px, 0.85fr) repeat(4, minmax(0, 1fr)) minmax(180px, 0.7fr); gap: 10px")}>
      {/* A pilha da esquerda: o baralho do que ainda não foi decidido */}
      <div {...dropProps("pilha")} style={column("pilha", GOLD)}>
        {head(
          "pilha",
          "Pilha",
          deck.length,
          <path d="M4 9.5 12 5l8 4.5-8 4.5zM4 14l8 4.5 8-4.5"></path>,
          SOFT,
        )}
        <div className="b-scroll" style={css("flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 0 10px 12px; display: flex; flex-direction: column; gap: 10px")}>
          {creator("pilha")}
          {deck.length ? (
            <Deck
              top={deck[0]}
              under={deck.length - 1}
              agent={agentOf(deck[0])}
              drag={dragProps(deck[0])}
              onNow={() => onMove(deck[0].id, "a-fazer")}
              onLater={() => onMove(deck[0].id, "depois")}
              onSelect={() => onSelect(deck[0].id)}
            />
          ) : (
            <div style={css("padding: 14px 12px; border-radius: 10px; border: 1px dashed oklch(1 0 0 / 12%)")}>
              <div style={css(`font-size: 13.5px; font-weight: 600; color: ${TEXT}`)}>{over === "pilha" ? "Soltar na pilha" : "Pilha vazia"}</div>
              <div style={css(`margin-top: 4px; font-size: 12px; line-height: 1.5; color: ${MUTED}`)}>{later.length ? "Tudo decidido. Vire a pilha direita para recomeçar." : "Tudo decidido. Tarefa nova entra aqui."}</div>
              {later.length > 0 && (
                <button
                  className="b-btn"
                  onClick={onFlip}
                  style={css(`margin-top: 12px; height: 30px; padding: 0 12px; border-radius: 8px; border: 1px solid color-mix(in oklch, ${GOLD} 55%, transparent); background: color-mix(in oklch, ${GOLD} 8%, transparent); font: inherit; font-size: 11px; font-weight: 650; letter-spacing: 0.14em; text-transform: uppercase; color: ${GOLD}; cursor: pointer`)}
                >
                  Virar a pilha direita
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* As quatro etapas */}
      {STAGES.map((stage) => {
        const list = stage.key === "feito" ? done : inStatus(stage.key);
        return (
          <div key={stage.key} {...dropProps(stage.key)} style={column(stage.key, stage.color)}>
            {head(stage.key, stage.title, list.length, stage.icon, stage.color)}
            <div className="b-scroll" style={css("flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 0 10px 12px; display: flex; flex-direction: column; gap: 8px")}>
              {creator(stage.key)}
              {!list.length && creating !== stage.key && (
                <div style={css(`padding: 12px 10px; border-radius: 10px; border: 1px dashed oklch(1 0 0 / ${over === stage.key ? "0%" : "9%"}); font-size: 12px; line-height: 1.5; text-align: center; color: ${over === stage.key ? stage.color : FAINT}`)}>
                  {over === stage.key ? "Soltar aqui" : stage.empty}
                </div>
              )}
              {list.map(card)}
            </div>
          </div>
        );
      })}

      {/* A pilha da direita: viradas para baixo até a próxima virada */}
      <div {...dropProps("depois")} style={column("depois", SOFT)}>
        {head(
          "depois",
          "Depois",
          later.length,
          <path d="M4 9.5 12 5l8 4.5-8 4.5zM4 14l8 4.5 8-4.5M12 14v4.5"></path>,
          SOFT,
        )}
        <div className="b-scroll" style={css("flex: 1; min-height: 0; overflow-y: auto; overflow-x: hidden; padding: 0 10px 12px; display: flex; flex-direction: column; gap: 10px")}>
          {creator("depois")}
          <FaceDown cards={later} drag={dragProps} onSelect={onSelect} hot={over === "depois"} />
          <div style={css(`font-size: 11.5px; line-height: 1.5; color: ${FAINT}`)}>{later.length ? "Viradas para baixo. Passe o cursor para espiar." : "O que não for agora vem para cá."}</div>
          <button
            className="b-btn c-act"
            disabled={!later.length}
            onClick={onFlip}
            title="Trazer todas de volta para a pilha da esquerda"
            style={css(`align-self: flex-start; display: inline-flex; align-items: center; gap: 6px; height: 26px; margin-left: -6px; padding: 0 8px; border: 0; border-radius: 7px; background: transparent; font: inherit; font-size: 10.5px; font-weight: 650; letter-spacing: 0.14em; text-transform: uppercase; color: ${later.length ? SOFT : FAINT}; cursor: ${later.length ? "pointer" : "default"}`)}
          >
            <Svg size={13}>
              <path d="M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4"></path>
            </Svg>
            Virar a pilha
          </button>
        </div>
      </div>
    </section>
  );
}

// O campo de tarefa nova no topo de uma coluna. Enter cria e o campo continua aberto.
function NewTask({ onCreate, onClose, hint }: { onCreate: (title: string) => void; onClose: () => void; hint: string }) {
  const [title, setTitle] = useState("");
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!title.trim()) return;
        onCreate(title.trim());
        setTitle("");
      }}
      style={css("flex: none")}
    >
      <input
        ref={ref}
        className="m-input"
        value={title}
        onChange={(event) => setTitle(event.target.value)}
        onKeyDown={(event) => event.key === "Escape" && (event.stopPropagation(), onClose())}
        onBlur={() => !title.trim() && onClose()}
        placeholder="Nova tarefa"
        style={css(`width: 100%; box-sizing: border-box; height: 36px; padding: 0 11px; border-radius: 9px; border: 1px solid color-mix(in oklch, ${GOLD} 40%, transparent); background: oklch(1 0 0 / 4%); font: inherit; font-size: 13px; color: ${TEXT}; outline: none`)}
      />
      <div style={css(`display: flex; justify-content: space-between; gap: 8px; margin-top: 5px; padding: 0 2px; font-size: 11px; color: ${FAINT}`)}>
        <span>{hint}</span>
        <span>Enter ↵ · Esc</span>
      </div>
    </form>
  );
}

type DragProps = { draggable: boolean; onDragStart: (event: React.DragEvent) => void; onDragEnd: () => void };

// A carta do topo do baralho, com as outras por baixo.
function Deck({ top, under, agent, drag, onNow, onLater, onSelect }: { top: Task; under: number; agent?: Agent; drag: DragProps; onNow: () => void; onLater: () => void; onSelect: () => void }) {
  const layers = Math.min(under, 3);
  return (
    <div style={css("flex: none; display: flex; flex-direction: column; gap: 10px")}>
      <div style={css(`position: relative; isolation: isolate; margin-bottom: ${layers * 5}px`)}>
        {Array.from({ length: layers }, (_, i) => (
          <span
            key={i}
            style={css(
              `position: absolute; left: ${(i + 1) * 5}px; right: ${(i + 1) * 5}px; bottom: ${-(i + 1) * 5}px; height: 40px; border-radius: 11px; border: 1px solid oklch(1 0 0 / ${8 - i * 2}%); background: oklch(0.2 0.008 268 / ${90 - i * 20}%); z-index: ${-i - 1}`,
            )}
          ></span>
        ))}
        <div
          key={top.id}
          {...drag}
          className="m-card"
          onClick={(event) => !(event.target as HTMLElement).closest("button") && onSelect()}
          style={css(`position: relative; display: flex; flex-direction: column; gap: 10px; min-height: 92px; padding: 13px 13px 11px; border-radius: 11px; border: 1px solid oklch(1 0 0 / 13%); background: oklch(0.215 0.009 268); cursor: grab; box-shadow: 0 8px 22px oklch(0 0 0 / 35%); animation: b-rise 0.18s ease-out`)}
        >
          <div style={css(`font-size: 14px; font-weight: 600; line-height: 1.4; color: ${TEXT}; overflow-wrap: anywhere`)}>{top.title}</div>
          <Meta task={top} agent={agent} />
        </div>
      </div>
      <div style={css("display: flex; gap: 6px")}>
        <button
          className="b-btn"
          onClick={onNow}
          title="Vai para A fazer"
          style={css(`flex: 1; height: 32px; border-radius: 9px; border: 0; background: ${GOLD}; font: inherit; font-size: 12px; font-weight: 650; color: oklch(0.2 0.02 85); cursor: pointer`)}
        >
          Agora
        </button>
        <button
          className="b-btn c-act"
          onClick={onLater}
          title="Vai para a pilha da direita"
          style={css(`flex: 1; height: 32px; border-radius: 9px; border: 1px solid oklch(1 0 0 / 12%); background: transparent; font: inherit; font-size: 12px; font-weight: 600; color: oklch(0.9 0.008 268); cursor: pointer`)}
        >
          Depois
        </button>
      </div>
      {under > 0 && <div style={css(`font-size: 11px; color: ${FAINT}; text-align: center`)}>+ {under} por baixo</div>}
    </div>
  );
}

// A pilha da direita: as cartas viradas para baixo. Passar o cursor mostra os títulos.
function FaceDown({ cards, drag, onSelect, hot }: { cards: Task[]; drag: (task: Task) => DragProps; onSelect: (id: string) => void; hot: boolean }) {
  const [peek, setPeek] = useState(false);
  const shown = peek ? cards : cards.slice(0, 8);
  if (!cards.length)
    return (
      <div style={css(`height: 56px; border-radius: 10px; border: 1px dashed oklch(1 0 0 / ${hot ? "30%" : "10%"}); display: grid; place-items: center; font-size: 12px; color: ${hot ? SOFT : FAINT}`)}>{hot ? "Soltar aqui" : "Vazia"}</div>
    );
  return (
    <div onMouseEnter={() => setPeek(true)} onMouseLeave={() => setPeek(false)} style={css("flex: none")}>
      <div style={css(`display: flex; flex-direction: column; border-radius: 10px; border: 1px solid oklch(1 0 0 / ${hot ? "28%" : "10%"}); overflow: hidden`)}>
        {shown.map((task, i) => (
          <div
            key={task.id}
            {...drag(task)}
            onClick={() => onSelect(task.id)}
            title={task.title}
            style={css(
              `height: ${peek ? 30 : 22}px; display: flex; align-items: center; padding: 0 9px; border-top: ${i ? "1px solid oklch(1 0 0 / 7%)" : "0"}; background: ${HATCH}, oklch(0.2 0.008 268); font-size: 11.5px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: ${
                peek ? "oklch(0.8 0.01 268)" : "transparent"
              }; cursor: ${peek ? "grab" : "default"}; transition: height 0.15s ease, color 0.15s ease`,
            )}
          >
            <span style={css("overflow: hidden; text-overflow: ellipsis")}>{task.title}</span>
          </div>
        ))}
      </div>
      {!peek && cards.length > 8 && <div style={css(`margin-top: 6px; font-size: 11px; color: ${FAINT}`)}>+ {cards.length - 8} por baixo</div>}
    </div>
  );
}

// A linha de baixo do cartão: área, quem faz, horário na agenda e prazo.
function Meta({ task, agent }: { task: Task; agent?: Agent }) {
  const late = task.due && task.due < todayYmd() && task.status !== "feito";
  return (
    <div style={css(`display: flex; align-items: center; gap: 8px; min-height: 18px; font-size: 11px; color: ${MUTED}`)}>
      {agent && (
        <span title={task.status === "fazendo" || task.status === "revisao" ? agent.name : agent.name + " faz esta tarefa quando ela entrar em Fazendo"} style={css(`flex: none; display: inline-flex; align-items: center; gap: 5px; color: ${colorOf(agent)}`)}>
          <Face agent={agent} size={16} working={isBusy(task)} />
          <span style={css("max-width: 90px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap")}>{agent.name}</span>
        </span>
      )}
      {!agent && task.agent && <span style={css(`flex: none; color: ${RED}`)}>{task.agent}?</span>}
      {task.area && (
        <span style={css("flex: none; display: inline-flex; align-items: center; gap: 5px; white-space: nowrap")}>
          <span style={css(`width: 6px; height: 6px; border-radius: 99px; background: ${areaColorOf(task.area)}`)}></span>
          {cap(task.area)}
        </span>
      )}
      {task.notes && (
        <span title="Tem notas" style={css(`flex: none; display: grid; color: ${FAINT}`)}>
          <Svg size={12}>
            <path d={NOTE_ICON}></path>
          </Svg>
        </span>
      )}
      <span style={css("flex: 1")}></span>
      {task.start && task.status !== "feito" && (
        <span title="Na agenda" style={css(`flex: none; display: inline-flex; align-items: center; gap: 4px; color: ${SOFT}; white-space: nowrap`)}>
          <Svg size={11}>
            <path d="M12 7v5l3 2M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z"></path>
          </Svg>
          {slotLabel(task.start)}
        </span>
      )}
      {task.status === "feito" && task.doneAt ? (
        <span style={css("flex: none; white-space: nowrap")}>feito {dayShort(task.doneAt)}</span>
      ) : (
        !task.start && <span style={css(`flex: none; white-space: nowrap; color: ${late ? RED : FAINT}`)}>{task.due ? "prazo " + dayShort(task.due) : "sem prazo"}</span>
      )}
    </div>
  );
}

type CardProps = {
  task: Task;
  agent?: Agent;
  state?: AgentState;
  drag: DragProps;
  dragging: boolean;
  onMove: (status: Status) => void;
  onDelete: () => void;
  onReview: (decision: "approve" | "return", comment?: string) => void;
  onRetry: () => void;
  onSelect: () => void;
  onOpenAgent: (agent: Agent) => void;
};

function Card({ task, agent, state, drag, dragging, onMove, onDelete, onReview, onRetry, onSelect, onOpenAgent }: CardProps) {
  const [comment, setComment] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const busy = isBusy(task);
  const stuck = isStuck(task);
  const done = task.status === "feito";
  const color = agent ? colorOf(agent) : SOFT;
  const answer = task.run?.answer ?? "";
  const review = task.status === "revisao" && !!task.agent && !!task.run;
  return (
    <div
      {...drag}
      draggable={drag.draggable && comment === null}
      onClick={(event) => !(event.target as HTMLElement).closest("button, input, form, a") && onSelect()}
      className="m-card"
      title={busy ? "O agente está trabalhando: o cartão volta sozinho na entrega" : undefined}
      style={css(
        `flex: none; position: relative; display: flex; flex-direction: column; gap: 9px; padding: 11px 12px 10px; border-radius: 10px; background: oklch(1 0 0 / 3.5%); border: 1px solid ${
          busy ? `color-mix(in oklch, ${color} 40%, transparent)` : stuck ? `color-mix(in oklch, ${RED} 40%, transparent)` : review ? `color-mix(in oklch, ${GOLD} 38%, transparent)` : "oklch(1 0 0 / 7%)"
        }; cursor: ${busy ? "default" : "grab"}; opacity: ${dragging ? 0.4 : done ? 0.72 : 1}`,
      )}
    >
      <div style={css("display: flex; gap: 8px; align-items: flex-start")}>
        {done && (
          <span style={css(`flex: none; display: grid; place-items: center; width: 15px; height: 15px; margin-top: 2px; border-radius: 99px; background: ${GREEN}; color: oklch(0.2 0.03 155)`)}>
            <Svg size={9} weight={3}>
              <path d="M5 12l5 5 9-10"></path>
            </Svg>
          </span>
        )}
        <div style={css(`flex: 1; min-width: 0; font-size: 13px; font-weight: 500; line-height: 1.4; color: ${TEXT}; overflow-wrap: anywhere; ${done ? "text-decoration: line-through; text-decoration-color: oklch(1 0 0 / 30%)" : ""}`)}>{task.title}</div>
        {!busy && comment === null && (
          <span className="m-hide" style={css("position: absolute; top: 6px; right: 6px; display: flex; gap: 2px; padding: 2px; border-radius: 9px; background: oklch(0.235 0.01 268); box-shadow: 0 2px 10px oklch(0 0 0 / 35%)")}>
            {done ? (
              <IconBtn label="Reabrir" onClick={() => onMove("a-fazer")}>
                <path d="M9 14 4 9l5-5M4 9h11a5 5 0 0 1 0 10h-3"></path>
              </IconBtn>
            ) : (
              <IconBtn label="Marcar como feita" onClick={() => onMove("feito")}>
                <path d="M5 12l5 5 9-10"></path>
              </IconBtn>
            )}
            <IconBtn label="Apagar" onClick={onDelete}>
              <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"></path>
            </IconBtn>
          </span>
        )}
      </div>

      <Meta task={task} agent={agent} />

      {busy && (
        <>
          <div style={css("display: flex; align-items: flex-start; gap: 7px; font-size: 12px; line-height: 1.45; color: oklch(0.8 0.012 268)")}>
            <span className="c-spin" style={css("margin-top: 3px; flex: none")}></span>
            <span style={css("display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden")}>
              {task.run?.status === "queued" ? "Na fila do agente…" : state?.working && state.step ? plain(state.step) : "Trabalhando…"}
            </span>
          </div>
          <div className="m-bar" style={css(`height: 3px; border-radius: 99px; background: oklch(1 0 0 / 6%); --glow: ${color}`)}></div>
        </>
      )}

      {stuck && (
        <div style={css(`display: flex; align-items: center; gap: 8px; font-size: 12px; color: ${RED}`)}>
          <span style={css("flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap")} title={task.run?.error ?? ""}>
            {task.run?.status === "failed" ? "A entrega falhou" : "A entrega parou"}
          </span>
          <button className="b-btn c-act" onClick={onRetry} style={css(`flex: none; height: 24px; padding: 0 8px; border-radius: 7px; border: 1px solid oklch(1 0 0 / 12%); background: transparent; font: inherit; font-size: 11.5px; color: oklch(0.9 0.008 268); cursor: pointer`)}>
            Tentar de novo
          </button>
        </div>
      )}

      {review && (
        <>
          <div
            onClick={() => setFull((was) => !was)}
            title={full ? "Recolher" : "Ler tudo"}
            style={css(
              `padding: 8px 10px; border-radius: 8px; background: oklch(1 0 0 / 3.5%); border-left: 2px solid ${color}; font-size: 12px; line-height: 1.5; color: oklch(0.84 0.01 268); cursor: pointer; ${
                full ? "white-space: pre-wrap; max-height: 260px; overflow-y: auto" : "display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden"
              }`,
            )}
          >
            {full ? answer : plain(answer) || "O agente terminou sem texto."}
          </div>
          {comment === null ? (
            <div style={css("display: flex; gap: 6px")}>
              <ActionBtn tone="green" onClick={() => onReview("approve")}>
                Aprovar
              </ActionBtn>
              <ActionBtn onClick={() => setComment("")}>Devolver</ActionBtn>
              {agent && (
                <button className="b-btn c-act" aria-label={"Abrir a conversa com " + agent.name} title={"Abrir a conversa com " + agent.name} onClick={() => onOpenAgent(agent)} style={css(`flex: none; display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 8px; background: transparent; color: ${MUTED}; cursor: pointer`)}>
                  <Svg size={13}>
                    <path d="M4 5h16v11H8l-4 4z"></path>
                  </Svg>
                </button>
              )}
            </div>
          ) : (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                onReview("return", comment);
                setComment(null);
              }}
              style={css("display: flex; flex-direction: column; gap: 6px")}
            >
              <input
                autoFocus
                className="m-input"
                value={comment}
                onChange={(event) => setComment(event.target.value)}
                onKeyDown={(event) => event.key === "Escape" && (event.stopPropagation(), setComment(null))}
                placeholder="O que ajustar?"
                style={css("height: 30px; padding: 0 9px; border-radius: 8px; border: 1px solid oklch(1 0 0 / 12%); background: oklch(1 0 0 / 4%); font: inherit; font-size: 12px; color: oklch(0.95 0.006 85); outline: none")}
              />
              <div style={css("display: flex; gap: 6px")}>
                <ActionBtn tone="gold" onClick={() => (onReview("return", comment ?? ""), setComment(null))}>
                  Mandar de volta
                </ActionBtn>
                <ActionBtn onClick={() => setComment(null)}>Cancelar</ActionBtn>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
}

function IconBtn({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" className="b-btn c-act" aria-label={label} title={label} onClick={onClick} style={css(`display: grid; place-items: center; width: 24px; height: 24px; border: 0; border-radius: 7px; background: transparent; color: ${MUTED}; cursor: pointer`)}>
      <Svg size={13}>{children}</Svg>
    </button>
  );
}

function ActionBtn({ children, onClick, tone }: { children: React.ReactNode; onClick: () => void; tone?: "gold" | "green" }) {
  const fill = tone === "gold" ? "oklch(0.82 0.15 85)" : tone === "green" ? "oklch(0.76 0.15 155)" : "";
  return (
    <button
      type="button"
      className="b-btn"
      onClick={onClick}
      style={css(
        `flex: 1; height: 28px; padding: 0 10px; border-radius: 8px; font: inherit; font-size: 12px; font-weight: 600; white-space: nowrap; cursor: pointer; border: 1px solid ${fill ? "transparent" : "oklch(1 0 0 / 12%)"}; background: ${fill || "transparent"}; color: ${
          fill ? "oklch(0.2 0.02 85)" : "oklch(0.9 0.008 268)"
        }`,
      )}
    >
      {children}
    </button>
  );
}
